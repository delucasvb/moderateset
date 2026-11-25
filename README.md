# Moderateset

Personal macOS app to browse, label and resume Claude Code and Codex sessions in built-in terminal tabs.
Scope: `SPEC.md`. Look and behaviour: `design/`.

```sh
npm install        # also fixes the exec bit on node-pty's spawn-helper
npx install-electron # download the Electron runtime if it is not installed yet
npm run dev        # run with hot reload
npm run typecheck && npm run lint && npm test
npm run dist       # unsigned app in dist/mac-arm64/Moderateset.app
```

The app is unsigned. On first launch, right-click the app and choose Open (or run `xattr -dr com.apple.quarantine` on it if you copied it from another Mac).

Open the built app with `open dist/mac-arm64/Moderateset.app`. You can move the app into Applications for everyday use.

In Settings (⌘,), set **Codex command** to `caveman codex`. The default is `codex`; both commands must already be installed and available in your login shell. This command is used for new Codex sessions, resume, and copied resume commands. Quote paths containing spaces, for example `'/path with spaces/codex'`. Arguments from sessions and prompts are shell-quoted separately. Changing the command applies the next time a terminal starts. Codex must support `--no-daemon` (tested with CLI 0.163.0): Moderateset adds this flag so each terminal owns its server and its launch identity reaches history.

Choose Claude Code or Codex in New session (⌘N), or set **Default agent for new sessions** in Settings. Quick starts also remember their agent; existing presets remain Claude Code. Claude slash-command suggestions are shown only for Claude sessions. Codex's own commands remain available inside its terminal.

Data: `~/Library/Application Support/Moderateset/settings.json` and `sessions.json` (metadata location configurable in Settings). Claude history defaults to `~/.claude/projects`; Codex history defaults to `$CODEX_HOME/sessions` or `~/.codex/sessions`, also configurable in Settings. For newer paginated Codex sessions, Moderateset also reads `state_5.sqlite` and `thread_history_1.sqlite` alongside that folder and watches their database/WAL files for changes. Both histories are read-only to Moderateset; the CLIs write their own history normally. Codex metadata uses `codex:<session UUID>` keys to keep it separate from Claude metadata.

Codex launch/resume is based on the [Codex CLI reference](https://developers.openai.com/codex/cli/reference/). History uses Codex's undocumented rollout JSONL format and SQLite schema. New tabs use the CLI's internal originator marker to identify the generated session id; future CLI changes may require updating the history reader. Wrappers must forward Codex arguments/environment and retain history in the configured history folder. Caveman's native launch does this; a wrapper that uses a temporary Codex home may need a different history location.
