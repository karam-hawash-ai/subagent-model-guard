# Changelog

## 1.0.0 (2026-12-01)

- First release.
- Configurable allowed and premium model lists (JSON config or env vars); defaults Sonnet/Haiku allowed,
  Opus/Fable premium.
- Fix: text inside `<task-notification>`, `<system-reminder>` and `<pasted_content>` blocks no longer counts as the
  user asking for a premium model (a subagent's report that quoted "use opus subagents" used to unlock Opus).
- Cross-platform installer with backup, idempotent re-install and uninstall.
- Test suite (`npm test`, Node built-in test runner, no dependencies).
