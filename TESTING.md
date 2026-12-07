# Testing

Date: 2026-12-01. Machine: Windows 11, Node 24.22, Claude Code current release. macOS/Linux: not run on a real
machine; the code uses only `node:fs/os/path/url/child_process` and forward-slash paths, and the tests build all
paths with `path.join`, so they are expected to pass unchanged.

## 1. Unit + smoke suite (`npm test`)

11 tests, all pass (about 1.2 s; 10 before the cold-read fixes): allowed aliases and full ids; missing model and Opus blocked; fork blocked;
prompt unlock is per session; task-notification / system-reminder text never unlocks; ordinary prompts do not unlock;
Workflow scripts (missing model, premium literal, `const` model); config file changes the allowed list; other tools
and events pass silently; installer is idempotent, keeps unrelated hooks, uninstalls cleanly.

## 2. Fresh-folder battle test (as a new user's Claude would)

- Copied the kit to a new temp folder outside the repo; ran with a **fake empty home folder** (`HOME`/`USERPROFILE`
  pointed at a temp dir, `CLAUDE_CONFIG_DIR` unset), so no existing config was visible.
- Followed `CLAUDE.md`: `node --version` (v24) → `npm test` (10/10) → `node scripts/install.mjs` → settings file and
  hook copy created in the fake home → manual payload with `model: "opus"` returned `permissionDecision: deny`;
  `model: "haiku"` returned nothing (allowed) → `--uninstall` left `{}`.
- First attempt used `env -i` for a fully empty environment; Node on Windows then aborts (`ncrypto::CSPRNG`) because
  `SystemRoot` is missing. Not a kit bug; the test was re-run with only the home/config variables replaced.

## 3. Real Claude Code end-to-end

- New temp project, `node scripts/install.mjs --scope project --project-dir .`, config `{"allowed":["haiku"]}`.
- `claude -p --model haiku "Launch exactly one subagent ... model sonnet ..."` → Claude reported the Agent call was
  blocked with the hook's reason ("every subagent runs on \"haiku\" ... Re-issue this exact Agent call with model
  \"haiku\""). This proves the project-scope command (`$CLAUDE_PROJECT_DIR`) expands on Windows and that Claude Code
  honours the deny.
- Found and fixed: with a non-default allowed list the advice text still mentioned Sonnet; it now lists the allowed
  models instead.

## Also run on Linux (2026-12-07)

Ubuntu, Python 3.13, Node 22: `npm test` 11/11.
