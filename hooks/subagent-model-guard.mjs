#!/usr/bin/env node
// subagent-model-guard: a Claude Code hook that keeps subagents on cheaper models.
//
// Wired on two events (see scripts/install.mjs):
//
//   UserPromptSubmit  scans what the user typed. If the prompt explicitly asks for a premium model
//                     for subagents ("use opus subagents"), that model is unlocked for the rest of
//                     this session. Text inside <task-notification> and <system-reminder> blocks is
//                     ignored, so a subagent's own report can never unlock anything.
//   PreToolUse        (Agent | Task | Workflow) blocks any subagent whose model is not on the allowed
//                     list, unless its model was unlocked above. The deny reason tells Claude to
//                     re-issue the call with an allowed model picked by complexity.
//
// Allowed calls produce no output, so normal permission handling is untouched.
// Config (all optional): <claude config dir>/subagent-model-guard.json, or the file named in
// SUBAGENT_GUARD_CONFIG. See config/subagent-model-guard.example.json.
// Unlock state lives in <claude config dir>/state/subagent-model-guard/<session_id>.json
// (the config dir is CLAUDE_CONFIG_DIR when set, else ~/.claude).
// Node 18+, no dependencies, works on Windows, macOS and Linux.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// ---------- config ----------

const DEFAULTS = {
  // Models a subagent may always use. Short aliases and full ids that start with "claude-<alias>-".
  allowed: ['sonnet', 'haiku'],
  // Models that need an explicit request in the user's own prompt. Matched as substrings.
  premium: ['opus', 'fable'],
  // Words that, near a premium model name, count as "for subagents".
  agentWords: ['subagent', 'subagents', 'sub-agent', 'sub-agents', 'agent', 'agents', 'worker', 'workers', 'workflow', 'workflows', 'fan out', 'fan-out'],
  // Block "fork" subagents (they always inherit the session model and ignore the model field).
  blockFork: true,
  // Days to keep per-session unlock files.
  stateDays: 14,
  stateDir: null, // default: <claude config dir>/state/subagent-model-guard
  howToPick:
    'Pick by complexity: "haiku" for mechanical or lookup work (file search, grep sweeps, listing, ' +
    'fetching and summarising, formatting, simple edits); "sonnet" for anything that needs judgement ' +
    '(writing or refactoring code, debugging, research synthesis, scripts and prose, review, planning).',
};

// Claude Code's config folder: CLAUDE_CONFIG_DIR when set, else ~/.claude.
const CLAUDE_DIR = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
// Expand a leading "~" in paths that come from env vars or the config file.
const expandHome = (p) => (typeof p === 'string' && /^~(?=$|[\\/])/.test(p) ? path.join(os.homedir(), p.slice(1)) : p);

function loadConfig() {
  const file = expandHome(process.env.SUBAGENT_GUARD_CONFIG) || path.join(CLAUDE_DIR, 'subagent-model-guard.json');
  let user = {};
  try { user = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* no config = defaults */ }
  const cfg = { ...DEFAULTS, ...user };
  if (process.env.SUBAGENT_GUARD_ALLOWED) cfg.allowed = process.env.SUBAGENT_GUARD_ALLOWED.split(',').map((s) => s.trim()).filter(Boolean);
  if (process.env.SUBAGENT_GUARD_PREMIUM) cfg.premium = process.env.SUBAGENT_GUARD_PREMIUM.split(',').map((s) => s.trim()).filter(Boolean);
  if (process.env.SUBAGENT_GUARD_STATE_DIR) cfg.stateDir = process.env.SUBAGENT_GUARD_STATE_DIR;
  cfg.stateDir = expandHome(cfg.stateDir) || path.join(CLAUDE_DIR, 'state', 'subagent-model-guard');
  cfg.allowed = cfg.allowed.map((s) => s.toLowerCase());
  // The default advice names sonnet and haiku; replace it when the allowed list is different.
  if (!user.howToPick && !(cfg.allowed.includes('sonnet') && cfg.allowed.includes('haiku'))) {
    cfg.howToPick = `Use one of: ${cfg.allowed.map((a) => `"${a}"`).join(', ')}.`;
  }
  cfg.premium = cfg.premium.map((s) => s.toLowerCase());
  return cfg;
}

const CFG = loadConfig();
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const ALLOWED = new RegExp(`^(?:${CFG.allowed.map((a) => `${esc(a)}|claude-${esc(a)}-[\\w.-]+`).join('|')})$`, 'i');
const allowedList = CFG.allowed.map((a) => `"${a}"`).join(' or ');
const premiumName = (m) => m.charAt(0).toUpperCase() + m.slice(1);

// ---------- unlock detection (UserPromptSubmit) ----------

// Strip blocks the harness injects into the user turn, so only the user's own words count.
function ownWords(prompt) {
  return String(prompt || '')
    .replace(/<task-notification>[\s\S]*?<\/task-notification>/gi, ' ')
    .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/gi, ' ')
    .replace(/<pasted_content[^>]*>[\s\S]*?<\/pasted_content[^>]*>/gi, ' ');
}

const AGENTISH = `(?:${CFG.agentWords.map((w) => esc(w).replace(/\\? /g, '[\\s-]?')).join('|')})`;
export function unlocksIn(prompt) {
  const text = ownWords(prompt);
  const found = new Set();
  for (const m of CFG.premium) {
    // "don't use opus agents", "no opus subagents", "never opus": a refusal, not a request.
    const negated = new RegExp(String.raw`\b(?:don'?t|do not|never|not|no|without|avoid|instead of)\b[^.\n]{0,20}\b${esc(m)}\b`, 'i');
    if (negated.test(text)) continue;
    const pats = [
      new RegExp(String.raw`\b${esc(m)}\b[^.\n]{0,60}\b${AGENTISH}\b`, 'i'),
      new RegExp(String.raw`\b${AGENTISH}\b[^.\n]{0,60}\b${esc(m)}\b`, 'i'),
      new RegExp(String.raw`\b(?:use|using|allow|allowed|allowing)\s+${esc(m)}\b`, 'i'),
    ];
    if (pats.some((re) => re.test(text))) found.add(m);
  }
  return found;
}

function stateFile(sessionId) {
  return path.join(CFG.stateDir, `${String(sessionId || 'unknown').replace(/[^\w.-]/g, '_')}.json`);
}

function readUnlocked(sessionId) {
  try {
    return new Set(JSON.parse(fs.readFileSync(stateFile(sessionId), 'utf8')).unlocked || []);
  } catch {
    return new Set();
  }
}

function pruneOldState() {
  try {
    const cutoff = Date.now() - CFG.stateDays * 24 * 3600 * 1000;
    for (const f of fs.readdirSync(CFG.stateDir)) {
      const p = path.join(CFG.stateDir, f);
      if (fs.statSync(p).mtimeMs < cutoff) fs.unlinkSync(p);
    }
  } catch { /* best effort */ }
}

function onPrompt(input) {
  const hits = unlocksIn(input.prompt);
  if (!hits.size) return;
  const unlocked = readUnlocked(input.session_id);
  for (const h of hits) unlocked.add(h);
  fs.mkdirSync(CFG.stateDir, { recursive: true });
  fs.writeFileSync(stateFile(input.session_id), JSON.stringify({ unlocked: [...unlocked] }));
  pruneOldState();
  const names = [...unlocked].map(premiumName).join(' and ');
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'UserPromptSubmit',
      additionalContext:
        `Subagent model policy: the user's prompt asked for ${names} subagents, so ${names} is ` +
        'unlocked for subagents in this session. Use it only where the prompt asked for it; ' +
        `everything else still runs on ${allowedList}.`,
    },
  }));
}

// ---------- model checks (PreToolUse) ----------

function premiumOf(model) {
  const m = String(model).toLowerCase();
  return CFG.premium.find((p) => m.includes(p)) || null;
}

// Returns null when the model is fine, else a short problem description.
export function judgeModel(model, unlocked) {
  if (model == null || String(model).trim() === '') return 'no model was set, so it would inherit the session model';
  const m = String(model).trim();
  if (ALLOWED.test(m)) return null;
  const p = premiumOf(m);
  if (p && unlocked.has(p)) return null;
  return `model "${m}" is not allowed for subagents`;
}

function deny(reason) {
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: reason,
    },
  }));
}

function policyLine(unlocked) {
  const extra = unlocked.size ? ` (${[...unlocked].join(' and ')} also unlocked this session by the user's prompt)` : '';
  return `Subagent model policy: every subagent runs on ${allowedList}${extra}; ${CFG.premium.map(premiumName).join(' and ')} only when the user's own prompt asks for them.`;
}

function checkAgent(ti, unlocked) {
  if (ti.subagent_type === 'fork' && CFG.blockFork) {
    if (unlocked.size) return;
    return deny(`${policyLine(unlocked)} A "fork" subagent always inherits the session model and ignores the model field, so it is blocked. Use a normal subagent type (general-purpose, Explore, Plan, ...) with model set to ${allowedList}. ${CFG.howToPick}`);
  }
  const problem = judgeModel(ti.model, unlocked);
  if (problem) deny(`${policyLine(unlocked)} Blocked: ${problem}. Re-issue this exact Agent call with model ${allowedList}. ${CFG.howToPick}`);
}

// Blank out string, template and comment contents so key checks only see code.
export function codeOnly(src) {
  let out = '';
  let i = 0;
  while (i < src.length) {
    const c = src[i], n = src[i + 1];
    if (c === '/' && n === '/') { const j = src.indexOf('\n', i); i = j < 0 ? src.length : j; continue; }
    if (c === '/' && n === '*') { const j = src.indexOf('*/', i + 2); i = j < 0 ? src.length : j + 2; out += ' '; continue; }
    if (c === '"' || c === "'" || c === '`') {
      let j = i + 1;
      while (j < src.length && src[j] !== c) { if (src[j] === '\\') j++; j++; }
      out += c + ' '.repeat(Math.max(0, j - i - 1)) + c;
      i = j + 1;
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

// Arguments text (code only) of every call to fnName(...).
function callArgs(code, fnName) {
  const re = new RegExp(String.raw`(?<![\w.$])${fnName}\s*\(`, 'g');
  const calls = [];
  let m;
  while ((m = re.exec(code))) {
    let depth = 1, j = re.lastIndex;
    while (j < code.length && depth) { if (code[j] === '(') depth++; else if (code[j] === ')') depth--; j++; }
    calls.push({ at: m.index, args: code.slice(re.lastIndex, j - 1) });
  }
  return calls;
}

function lineOf(src, idx) {
  return src.slice(0, idx).split('\n').length;
}

function resolveWorkflowFile(nameOrPath, cwd, isPath) {
  const cands = [];
  if (isPath) cands.push(path.resolve(cwd || '.', nameOrPath));
  else {
    for (const dir of [path.join(cwd || '.', '.claude', 'workflows'), path.join(os.homedir(), '.claude', 'workflows')])
      for (const ext of ['', '.js', '.mjs']) cands.push(path.join(dir, nameOrPath + ext));
  }
  return cands.find((p) => { try { return fs.statSync(p).isFile(); } catch { return false; } }) || null;
}

// Returns a list of problems in a workflow script.
export function checkWorkflowSource(src, unlocked, cwd, depth = 0) {
  const problems = [];
  const code = codeOnly(src);

  for (const { at, args } of callArgs(code, 'agent')) {
    if (!/\bmodel\s*:/.test(args)) problems.push(`agent() call on line ${lineOf(src, at)} has no model option (it would inherit the session model)`);
  }

  // Every literal model value must pass; identifiers are traced to a const/let/var string literal.
  const valRe = /\bmodel\s*:\s*(?:(['"`])([^'"`]*)\1|([A-Za-z_$][\w$]*))/g;
  let m;
  let unresolved = false;
  while ((m = valRe.exec(src))) {
    let value = m[2];
    if (value === undefined) {
      const id = m[3];
      const decl = new RegExp(String.raw`(?:const|let|var)\s+${id.replace(/\$/g, '\\$')}\s*=\s*(['"\`])([^'"\`]*)\1`).exec(src);
      if (decl) value = decl[2];
      else { unresolved = true; continue; }
    }
    const problem = judgeModel(value, unlocked);
    if (problem) problems.push(`line ${lineOf(src, m.index)}: ${problem}`);
  }
  if (unresolved && CFG.premium.length) {
    const premium = new RegExp(`['"\`](?:claude-)?(${CFG.premium.map(esc).join('|')})[\\w.-]*['"\`]`, 'gi');
    let p;
    while ((p = premium.exec(src))) if (!unlocked.has(p[1].toLowerCase())) problems.push(`line ${lineOf(src, p.index)}: "${p[0]}" can reach a model option`);
  }

  // Nested workflow() calls get the same check, when their script can be found.
  for (const { at } of callArgs(code, 'workflow')) {
    const raw = src.slice(at, at + 400);
    const sp = /scriptPath\s*:\s*(['"`])([^'"`]+)\1/.exec(raw);
    const nm = /workflow\s*\(\s*(['"`])([^'"`]+)\1/.exec(raw);
    const file = sp ? resolveWorkflowFile(sp[2], cwd, true) : nm ? resolveWorkflowFile(nm[2], cwd, false) : null;
    if (!file || depth > 1) { problems.push(`nested workflow() on line ${lineOf(src, at)} cannot be checked; inline its agents with explicit models`); continue; }
    for (const q of checkWorkflowSource(fs.readFileSync(file, 'utf8'), unlocked, cwd, depth + 1)) problems.push(`in ${path.basename(file)}: ${q}`);
  }
  return problems;
}

function checkWorkflow(ti, unlocked, cwd) {
  let src = ti.script;
  let where = 'the inline script';
  if (ti.scriptPath) {
    const f = resolveWorkflowFile(ti.scriptPath, cwd, true);
    if (!f) return deny(`${policyLine(unlocked)} Blocked: could not read scriptPath "${ti.scriptPath}" to check its agent models.`);
    src = fs.readFileSync(f, 'utf8');
    where = f;
  } else if (!src && ti.name) {
    const f = resolveWorkflowFile(ti.name, cwd, false);
    if (!f) return deny(`${policyLine(unlocked)} Blocked: saved or built-in workflow "${ti.name}" cannot be inspected, so its agents would inherit the session model. Write the workflow inline instead, with model ${allowedList} on every agent() call.`);
    src = fs.readFileSync(f, 'utf8');
    where = f;
  }
  if (!src) return;
  const problems = checkWorkflowSource(src, unlocked, cwd);
  if (problems.length) {
    deny(`${policyLine(unlocked)} Blocked ${where}:\n- ${problems.slice(0, 12).join('\n- ')}\n` +
      `Fix: give EVERY agent() call an options object with a literal model ${allowedList} ` +
      `(a const holding one of those strings also works). ${CFG.howToPick}`);
  }
}

// ---------- main ----------

function main() {
  let raw = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (d) => (raw += d));
  process.stdin.on('end', () => {
    try {
      const input = JSON.parse(raw || '{}');
      const event = input.hook_event_name;
      if (event === 'UserPromptSubmit') return onPrompt(input);
      if (event !== 'PreToolUse') return;
      const unlocked = readUnlocked(input.session_id);
      const ti = input.tool_input || {};
      if (input.tool_name === 'Agent' || input.tool_name === 'Task') return checkAgent(ti, unlocked);
      if (input.tool_name === 'Workflow') return checkWorkflow(ti, unlocked, input.cwd);
    } catch (err) {
      // Fail open with a visible error: a broken hook must never block all tool use.
      process.stderr.write(`subagent-model-guard: ${err && err.stack ? err.stack : err}\n`);
      process.exit(1);
    }
  });
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) main();
