#!/usr/bin/env node
// Installs (or removes) the subagent-model-guard hook into a Claude Code settings.json.
//
//   node scripts/install.mjs                       # user scope: ~/.claude/settings.json
//   node scripts/install.mjs --scope project       # this project: ./.claude/settings.json
//   node scripts/install.mjs --settings <file>     # any settings file (tests use this)
//   node scripts/install.mjs --uninstall           # remove the hook entries (keeps the file copy)
//   node scripts/install.mjs --dry-run             # print what would change, write nothing
//
// It copies hooks/subagent-model-guard.mjs next to the settings file (<dir>/hooks/), backs up the
// settings file before every write, and is idempotent: old guard entries are replaced, other hooks
// are left alone. Node 18+, no dependencies.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC_HOOK = path.resolve(HERE, '..', 'hooks', 'subagent-model-guard.mjs');
const MARK = 'subagent-model-guard';

function parseArgs(argv) {
  const a = { scope: 'user', uninstall: false, dryRun: false, settings: null, projectDir: process.cwd() };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--scope') a.scope = argv[++i];
    else if (k === '--settings') a.settings = argv[++i];
    else if (k === '--project-dir') a.projectDir = argv[++i];
    else if (k === '--uninstall') a.uninstall = true;
    else if (k === '--dry-run') a.dryRun = true;
    else if (k === '-h' || k === '--help') { console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1, 12).join('\n')); process.exit(0); }
    else { console.error(`unknown argument: ${k}`); process.exit(2); }
  }
  if (!['user', 'project'].includes(a.scope)) { console.error('--scope must be user or project'); process.exit(2); }
  return a;
}

function resolveTargets(a) {
  let settings;
  if (a.settings) settings = path.resolve(a.settings);
  else if (a.scope === 'project') settings = path.join(path.resolve(a.projectDir), '.claude', 'settings.json');
  else settings = path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'settings.json');
  const hookDest = path.join(path.dirname(settings), 'hooks', 'subagent-model-guard.mjs');
  // Project scope uses $CLAUDE_PROJECT_DIR so the settings file stays portable inside a repo.
  const command = a.scope === 'project' && !a.settings
    ? 'node "$CLAUDE_PROJECT_DIR/.claude/hooks/subagent-model-guard.mjs"'
    : `node "${hookDest.replace(/\\/g, '/')}"`;
  return { settings, hookDest, command };
}

function stripGuard(groups) {
  if (!Array.isArray(groups)) return [];
  return groups
    .map((g) => ({ ...g, hooks: (g.hooks || []).filter((h) => !String(h.command || '').includes(MARK)) }))
    .filter((g) => g.hooks.length);
}

export function applyToSettings(settings, command, uninstall) {
  const s = JSON.parse(JSON.stringify(settings || {}));
  s.hooks = s.hooks || {};
  s.hooks.PreToolUse = stripGuard(s.hooks.PreToolUse);
  s.hooks.UserPromptSubmit = stripGuard(s.hooks.UserPromptSubmit);
  if (!uninstall) {
    s.hooks.PreToolUse.push({
      matcher: 'Agent|Task|Workflow',
      hooks: [{ type: 'command', command, timeout: 10, statusMessage: 'Checking subagent model' }],
    });
    s.hooks.UserPromptSubmit.push({ hooks: [{ type: 'command', command, timeout: 10 }] });
  }
  for (const k of ['PreToolUse', 'UserPromptSubmit']) if (!s.hooks[k].length) delete s.hooks[k];
  if (!Object.keys(s.hooks).length) delete s.hooks;
  return s;
}

function main() {
  const a = parseArgs(process.argv.slice(2));
  const t = resolveTargets(a);
  const kitRoot = path.resolve(HERE, '..');
  if (a.scope === 'project' && !a.settings && path.resolve(a.projectDir) === kitRoot) {
    console.error('ERROR: --scope project needs --project-dir "<your project folder>" (it currently points at this kit).');
    process.exit(2);
  }
  let current = {};
  if (fs.existsSync(t.settings)) {
    const raw = fs.readFileSync(t.settings, 'utf8');
    try { current = raw.trim() ? JSON.parse(raw) : {}; } catch (e) {
      console.error(`ERROR: ${t.settings} is not valid JSON (${e.message}). Fix it first; nothing was changed.`);
      process.exit(1);
    }
  }
  const next = applyToSettings(current, t.command, a.uninstall);
  const out = JSON.stringify(next, null, 2) + '\n';
  console.log(`${a.uninstall ? 'Uninstall' : 'Install'} subagent-model-guard`);
  console.log(`  settings: ${t.settings}`);
  if (!a.uninstall) console.log(`  hook:     ${t.hookDest}\n  command:  ${t.command}`);
  if (a.dryRun) { console.log('\n--dry-run: settings would become:\n' + out); return; }

  fs.mkdirSync(path.dirname(t.settings), { recursive: true });
  if (fs.existsSync(t.settings)) {
    const bak = `${t.settings}.bak-${new Date().toISOString().replace(/[:.]/g, '-')}`;
    fs.copyFileSync(t.settings, bak);
    console.log(`  backup:   ${bak}`);
  }
  if (!a.uninstall) {
    fs.mkdirSync(path.dirname(t.hookDest), { recursive: true });
    if (fs.existsSync(t.hookDest) && !fs.readFileSync(t.hookDest).equals(fs.readFileSync(SRC_HOOK))) {
      const hb = `${t.hookDest}.bak-${new Date().toISOString().replace(/[:.]/g, '-')}`;
      fs.copyFileSync(t.hookDest, hb);
      console.log(`  old hook: ${hb}`);
    }
    fs.copyFileSync(SRC_HOOK, t.hookDest);
  }
  fs.writeFileSync(t.settings, out);
  console.log('Done. Restart Claude Code (or open /hooks) so it picks up the change.');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
