# subagent-model-guard

**Give this repo's URL to Claude Code and say: set this up for me.**

A Claude Code hook that keeps your subagents on cheaper models. Every `Agent`/`Task` subagent and every
`agent()` call inside a Workflow script must name Sonnet or Haiku. Opus (or any model you mark as premium)
is only allowed when **your own prompt** asks for it, and that unlock lasts for that session only.

Why: subagents inherit your main session's model unless they say otherwise. If you run Opus as your main model,
every "quickly grep the repo" subagent also runs on Opus. A busy session can launch dozens of them, which burns
through your usage limits or API spend on work that Haiku does just as well.

## What it does

- **Blocks** a subagent call with no `model`, with a premium model, or a `fork` subagent (forks always inherit the
  session model). The block reason tells Claude exactly how to re-issue the call ("haiku" for lookups and
  mechanical edits, "sonnet" for anything needing judgement), so Claude fixes it on its own, with no prompt to you.
- **Checks Workflow scripts** too: every `agent()` call needs a literal allowed model (or a `const` that holds one).
  Nested `workflow()` calls are followed up to two levels deep.
- **Unlocks** a premium model when you type something like "use opus subagents for this review". Text the harness
  injects into your turn (task notifications, system reminders, pasted content) is ignored, so a subagent's own
  report can never unlock anything. A refusal ("don't use opus agents", "no opus subagents") does not unlock either.
  The match is a simple pattern: a premium model name within a few words of "agent", "subagent", "worker" or
  "workflow", or "use/allow <model>". When in doubt, say it plainly: "use opus subagents for X".
- **Stays silent** on everything else: allowed calls and all other tools go through normal permission handling.

## Example

```
You:    Find every place we parse dates and summarise them.
Claude: (launches an Explore subagent without a model)
Hook:   Blocked: no model was set, so it would inherit the session model. Re-issue this exact Agent call with
        model "sonnet" or "haiku". Pick by complexity: "haiku" for mechanical or lookup work ...
Claude: (re-issues it with model: "haiku" and carries on)

You:    Use opus subagents for the security review.
Hook:   (unlocks Opus for subagents in this session only)
```

## Requirements

- Claude Code (any recent version with hooks; the `Agent`/`Task` and `Workflow` tools are matched).
- Node.js 18 or newer on your PATH (`node --version`). No npm packages.
- Windows, macOS or Linux. Tested on Windows 11; macOS and Linux use the same standard-library code paths but have
  not been run yet (see `TESTING.md`).

## What you will be asked

Only two choices, no secrets:

1. **Scope**: all your projects (user settings, `~/.claude/settings.json`, the default) or just the current project
   (`.claude/settings.json` in that repo).
2. **Allowed models**: keep the default Sonnet + Haiku, or change the list (for example Haiku only).

## Manual setup (if you are not using Claude Code to install)

```bash
node --version                     # must be 18+
npm test                           # 11 tests, all must pass
node scripts/install.mjs           # user scope (all projects)
# or, for one project only:
node scripts/install.mjs --scope project --project-dir "/path/to/your/project"
# optional: copy config/subagent-model-guard.example.json to <home>/.claude/subagent-model-guard.json and edit it
# (<home> is %USERPROFILE% on Windows, ~ on macOS/Linux; CLAUDE_CONFIG_DIR replaces <home>/.claude if you set it)
```

Then start a new Claude Code session (`/hooks` lists the entries so you can confirm them). The installer copies the
hook to `<home>/.claude/hooks/` (backing up an older, different copy), backs up your `settings.json` first, and adds:

```json
{
  "hooks": {
    "PreToolUse": [{ "matcher": "Agent|Task|Workflow",
                     "hooks": [{ "type": "command", "command": "node \"<home>/.claude/hooks/subagent-model-guard.mjs\"", "timeout": 10,
                                 "statusMessage": "Checking subagent model" }] }],
    "UserPromptSubmit": [{ "hooks": [{ "type": "command", "command": "node \"<home>/.claude/hooks/subagent-model-guard.mjs\"", "timeout": 10 }] }]
  }
}
```

Remove it with `node scripts/install.mjs --uninstall` (add `--scope project --project-dir "<project>"` if you
installed it there).

**Project scope in a shared repo**: `.claude/settings.json` and `.claude/hooks/` land inside the repo, so everyone
who opens it with Claude Code gets the guard and needs Node 18+. The model config and unlock state still live in each
person's own home folder.

## Configuration

All optional. Copy `config/subagent-model-guard.example.json` to `<home>/.claude/subagent-model-guard.json`:

| Key | Default | Meaning |
|---|---|---|
| `allowed` | `["sonnet","haiku"]` | Models a subagent may always use. Full ids like `claude-haiku-4-5` match their alias. |
| `premium` | `["opus","fable"]` | Models that need your explicit request. Anything not in either list is simply blocked. |
| `blockFork` | `true` | Block `fork` subagents unless a premium model is unlocked. |
| `stateDays` | `14` | How long per-session unlock files are kept. |
| `howToPick` | (text) | The advice Claude gets in the block reason. |
| `agentWords` | subagent, agent, worker, workflow, fan out ... | Words that, near a premium model name, count as asking for subagents. |

Environment overrides: see `.env.example` (use absolute paths, or a leading `~` which the hook expands).

## Troubleshooting

- **Nothing is blocked**: open `/hooks` in Claude Code and check both entries are there; restart the session after
  installing. Run `npm test` to confirm Node can run the hook.
- **`node` not found inside hooks**: Claude Code runs hooks with your login environment. Put Node on the system
  PATH, or edit the hook command in `settings.json` to use the full path to `node`.
- **Project scope on Windows**: the command uses `$CLAUDE_PROJECT_DIR`, which Claude Code expands. If your setup does
  not, install with user scope instead.
- **"settings.json is not valid JSON"**: the installer refuses to touch a broken file. Fix the JSON, then re-run.
- **You really want Opus for one task**: say so in your prompt ("use opus subagents for this"). It stays unlocked
  for that session.
- **A saved/built-in workflow is blocked**: the hook cannot read it, so it cannot verify its models. Write the
  workflow inline with a model on every `agent()` call.

## License

MIT, see `LICENSE`.
