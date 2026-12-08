# Moderateset

Personal macOS and Linux app to browse, label and resume Claude Code sessions in built-in terminal tabs.
`SPEC.md` is the source of truth for scope; `design/` for look and behaviour.

## Stack

Electron + TypeScript (strict) + React + Vite, xterm.js + node-pty, dnd-kit, MiniSearch. macOS and Linux; platform differences go through `src/main/platform.ts`.
Also approved: electron-vite, electron-builder, ESLint (typescript-eslint, react-hooks), Vitest, @fontsource IBM Plex, @xterm/addon-fit, @xterm/addon-search, just (optional task runner: the Justfile wraps the npm scripts and `scripts/`).
Ask before adding any dependency not in this list.

## Hard rules

- Never write, move or delete anything under `~/.claude/`. Read-only, always.
- All parsing of Claude Code's session files lives in one module (`src/main/history/`). Nothing else touches the `.jsonl` format.
- Our own data lives only in `sessions.json` and `settings.json` (see SPEC.md → Data). Write atomically (temp file + rename).
- Electron security defaults: `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true` for the renderer. The renderer talks to main only through a typed preload API.
- Copy is disabled for sessions that are open in a tab; only one live Claude Code process per session (plain shells next to it are fine).
- Keep it small. No state-management library, no database, no backend. Prefer the simplest thing that meets SPEC.md.

## Conventions

- Structure: `src/main/` (Electron main: history reader, metadata store, pty manager, IPC), `src/preload/`, `src/renderer/` (React UI), `src/shared/` (types shared across processes).
- Theme: CSS variables from `design/THEME.md`, no CSS framework.
- Tests: Vitest for the history parser, the metadata store and search. Parser tests use small fixture `.jsonl` files in `test/fixtures/`, never real history.
- Before finishing any task: `npm run typecheck`, `npm run lint`, `npm test` pass.

## Working agreement

- Work in the milestones from the kickoff prompt. Stop after each one, summarise what changed and how to try it, and wait for my go.
- When SPEC.md is unclear or wrong, ask; don't guess. Propose spec changes explicitly.
