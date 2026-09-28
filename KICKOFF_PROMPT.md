Read CLAUDE.md, SPEC.md and everything in design/ before doing anything else. We're building Moderateset from scratch in this folder.

Before writing any code:
1. Inspect my real Claude Code history, read-only: list a few folders under ~/.claude/projects/ and look at the first and last lines of 2–3 session .jsonl files. Report which fields we can rely on for id, cwd, git branch, first user prompt, timestamps and message count, and anything that differs from SPEC.md. Don't copy real content into the repo; create small anonymised fixtures instead.
2. Propose a plan: folder structure, the typed IPC API between main and renderer, and the milestones below with what "done" means for each. Wait for my OK.

Milestones (stop after each for review):
1. Scaffold: Electron + Vite + React + TypeScript, lint, typecheck, Vitest. The three-panel dark layout from design/prototype.dc.html with hard-coded sample data.
2. Data: history reader (with fixture tests), metadata store for sessions.json, merged session list with live folder watching. Real sessions in the UI.
3. List features: search (MiniSearch), status filters, pin, drag to reorder, editable details panel with autosave.
4. Terminal: xterm.js + node-pty tabs, Play (open or focus), close tab ends the process, Copy with the disabled-while-running rule, quit confirmation when sessions are running.
5. Finish: keyboard shortcuts from SPEC.md, settings dialog, local unsigned .app build with electron-builder.

Start with step 1.
