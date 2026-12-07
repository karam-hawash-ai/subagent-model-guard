# Installing subagent-model-guard (instructions for Claude Code)

You are installing a Claude Code hook for the user. Follow these steps in order. Do not skip the smoke test. Never
edit the user's `settings.json` by hand when the installer can do it.

## 1. Check prerequisites

- Run `node --version`. It must be v18 or newer. If Node is missing or older, tell the user and point them to
  https://nodejs.org (LTS). Stop until it is installed.
- Confirm you are inside this kit's folder (it contains `hooks/subagent-model-guard.mjs` and `scripts/install.mjs`).
  If the user only gave you the URL, clone it first: `git clone <url>` and `cd` into the folder that holds
  `scripts/install.mjs` (the repo root, or the kit's subfolder if the kit sits inside a larger repo).

## 2. Install dependencies

None. The hook and installer use only Node's standard library. Do not run `npm install`.

## 3. Ask the user (one message, two questions)

1. "Install for **all your projects** (user settings) or **only this project**?" Default: all projects.
2. "Subagents will be limited to **Sonnet and Haiku**, and **Opus/Fable** only when you ask for them in a prompt.
   Keep that, or change the lists?" Default: keep.

There are no API keys, accounts or secrets in this kit. Do not ask for any.

## 4. Run the smoke test before installing

```
npm test
```

All 11 tests must pass. They use a temporary folder and never touch the user's real `~/.claude`. If a test fails,
read the failure, fix the cause, and re-run; do not install a failing hook.

## 5. Install

- All projects: `node scripts/install.mjs`
- This project only: `node scripts/install.mjs --scope project --project-dir "<the user's project folder>"`

If the user changed the model lists, write their choice to `<home>/.claude/subagent-model-guard.json` (`<home>` is
`%USERPROFILE%` on Windows and `~` on macOS/Linux; if `CLAUDE_CONFIG_DIR` is set, use that folder instead of
`<home>/.claude`) using
`config/subagent-model-guard.example.json` as the template (only change `allowed` / `premium`).

The installer prints the settings path, the hook path and a backup path. Keep those for the report.

## 6. Verify

- Read the settings file the installer printed and confirm it has one `PreToolUse` entry with matcher
  `Agent|Task|Workflow` and one `UserPromptSubmit` entry, both running `subagent-model-guard.mjs`, and that the
  user's other hooks are still there.
- Run the hook once by hand with a fake payload to prove the installed copy works. Write the payload to a file first
  so shell quoting cannot break it, and use the hook path the installer printed:
  `{"hook_event_name":"PreToolUse","tool_name":"Agent","session_id":"check","tool_input":{"model":"opus"}}`
  then `node "<installed hook path>" < payload.json` (bash/zsh/cmd) or
  `Get-Content payload.json -Raw | node "<installed hook path>"` (PowerShell). Expected output: a JSON object with
  `"permissionDecision":"deny"`. Delete the payload file afterwards.

## 7. Report back

Tell the user, briefly:
- where the hook was installed and which settings file changed (and the backup path),
- the allowed and premium model lists in effect,
- that the change takes effect in **new** Claude Code sessions (restart the current one),
- how to unlock Opus for one session ("use opus subagents for ...") and how to uninstall
  (`node scripts/install.mjs --uninstall`).
