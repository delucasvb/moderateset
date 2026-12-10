# Moderateset

Personal macOS and Linux app to browse, label and resume Claude Code and Codex sessions in built-in terminal tabs.
Scope: `SPEC.md`. Look and behaviour: `design/`.

```sh
npm install        # also fixes the exec bit on node-pty's spawn-helper
npx install-electron # download the Electron runtime if it is not installed yet
npm run dev        # run with hot reload
npm run typecheck && npm run lint && npm test
npm run dist       # ad hoc signed app in dist/mac-arm64/Moderateset.app
```

The app is ad hoc signed under its own bundle identifier (`local.moderateset`), including its Info.plist and resources. It has no Apple Developer ID certificate or notarization, so macOS may still require you to right-click the app and choose Open on first launch. Hardened Runtime stays disabled, as in the previous unsigned build; ad hoc signing cannot validate the native terminal module against an Apple team.

Open the built app with `open dist/mac-arm64/Moderateset.app`. You can move the app into Applications for everyday use.

For projects in `~/Documents`, allow Documents Folder access when macOS asks. If access was denied, enable it for Moderateset under **System Settings → Privacy & Security → Files & Folders**, then reopen the session. When running `npm run dev`, look for the app named in the macOS prompt, which can be your terminal.

For SSH and other connections to local devices, allow Moderateset under **System Settings → Privacy & Security → Local Network**. macOS grants Terminal its own access; that does not grant Moderateset access. The packaged app includes the local-network usage description. Apple-issued code signing is still needed for a reliable identity across rebuilds; ad hoc signing does not provide that guarantee.

In Settings (⌘,), set **Codex command** to `caveman codex`. The default is `codex`; both commands must already be installed and available in your login shell. This command is used for new Codex sessions, resume, and copied resume commands. Quote paths containing spaces, for example `'/path with spaces/codex'`. Arguments from sessions and prompts are shell-quoted separately. Changing the command applies the next time a terminal starts. Codex must support `--no-daemon` (tested with CLI 0.163.0): Moderateset adds this flag so each terminal owns its server and its launch identity reaches history.

Choose Claude Code, Codex or Vibe in New session (⌘N), or set **Default agent for new sessions** in Settings. Quick starts remember their agent. Claude slash-command suggestions are shown only for Claude sessions. Each CLI's commands are available inside its terminal.

Vibe requires Mistral Vibe 3 with `vibe` and `vibe-app-server` installed. Moderateset lists and resumes unified local sessions from `~/.vibe/logs/session` (or from `$VIBE_HOME` when set for the app). Vibe runs locally and uses its own approval settings.

For new Codex sessions, optionally choose a **Model** and **Effort**. Model suggestions and supported effort levels come from Codex's local model cache; you can also type a model id. An empty model and **Codex default** effort pass no overrides, so Codex uses its own settings. These choices apply at launch and are also kept when saving a quick start.

An amber dot marks a tab when its agent finishes a turn or asks for input or approval. It clears when you submit or cancel input in that terminal or when the agent exits. Moderateset uses Codex's TUI notifications and Claude Code's hooks. Claude Code needs a version that supports the `terminalSequence` hook output. Its approval notifications may take a few seconds.

Data: `~/Library/Application Support/Moderateset/settings.json` and `sessions.json` (metadata location configurable in Settings). Claude history defaults to `~/.claude/projects`; Codex history defaults to `$CODEX_HOME/sessions` or `~/.codex/sessions`, also configurable in Settings. For newer paginated Codex sessions, Moderateset also reads `state_5.sqlite` and `thread_history_1.sqlite` alongside that folder and watches their database/WAL files for changes. Both histories are read-only to Moderateset; the CLIs write their own history normally. Codex metadata uses `codex:<session UUID>` keys to keep it separate from Claude metadata.

Codex launch/resume is based on the [Codex CLI reference](https://developers.openai.com/codex/cli/reference/). History uses Codex's undocumented rollout JSONL format and SQLite schema. New tabs use the CLI's internal originator marker to identify the generated session id; future CLI changes may require updating the history reader. Wrappers must forward Codex arguments/environment and retain history in the configured history folder. Caveman's native launch does this; a wrapper that uses a temporary Codex home may need a different history location.

## Linux

```sh
npm install        # node-pty has no Linux prebuild: needs python3, make and g++
just build         # dist/Moderateset.AppImage for this machine's CPU (x64 or arm64)
just install       # build, then install to ~/.local/bin/moderateset with an icon and a .desktop entry
```

Without `just`, run `scripts/build.sh` or `scripts/install.sh`. An AppImage needs `libfuse2`. On Ubuntu 24.04 and newer, AppArmor can stop Electron's sandbox in an AppImage ("SUID sandbox helper"): start `~/.local/bin/moderateset` once from a terminal to see.

Shortcuts: where macOS uses ⌘, Linux uses Ctrl+Shift, so plain Ctrl keys (Ctrl+C, Ctrl+W, …) still reach the terminal. Exceptions:

| Action | macOS | Linux |
|---|---|---|
| Copy / paste in a terminal | ⌘C / ⌘V | Ctrl+Shift+C / Ctrl+Shift+V |
| Copy Resume Command | ⌘⇧C | Ctrl+Shift+Alt+C |
| Focus left / right side | ⌘⌥← / ⌘⌥→ | Ctrl+Shift+PageUp / Ctrl+Shift+PageDown |
| Send prompt, find next | ⌘↩, ⌘G | Ctrl+↩, Ctrl+G |
| Open a link in a terminal | ⌘-click | Ctrl-click |
| Select text while Claude Code takes the mouse | drag (Option is added) | drag (Shift is added) |

Sealed sessions need `podman`; Linux runs it without a podman machine. Claude Code needs no login token there: snitcher mounts `~/.claude`, so the container uses Claude Code's own login file. Data lives in `~/.config/Moderateset/`.

## Sealed Codex sessions

A sealed session runs its agent in a podman container with [snitcher](https://github.com/mlippens/snitcher) (see SPEC.md → Sealed sessions). Codex sessions can be sealed as well as Claude Code sessions.

### Before the first sealed Codex session on a Mac

1. Use a snitcher that can run Codex (it has `~/.local/bin/snitcher-codex`), and let its allowlist through to the Codex hosts. snitcher's README tells how (section Codex).
2. Make Codex keep its login in a file, not in the Keychain: set `cli_auth_credentials_store = "file"` in `~/.codex/config.toml`, then log in again with `codex login`. The container can read `~/.codex/auth.json`, but not the Keychain.
3. Know that new sessions start sealed by default, also Codex sessions (Settings → Snitcher → Start new sessions sealed). Until steps 1 and 2 are done, a sealed Codex start stops and tells what to do. Untick Sealed in New session to start a Codex session on the Mac.

Before each sealed Codex start, Moderateset makes sure that these are done.

A sealed Codex session keeps its history in `~/.codex/snitcher`, apart from the Mac's Codex databases (SQLite can't be shared safely between the Mac and the podman VM). Moderateset shows both. But `codex resume` in a Mac terminal doesn't find a sealed session, so resume it from Moderateset, or with its Copy Resume Command (which runs `snitcher-codex`). For the same reason, Sealed can't be changed on an existing Codex session.

## License

MIT, see `LICENSE`. You can use, change and share the code, also in your own projects, if you keep the copyright notice and the license text. There is no warranty.
