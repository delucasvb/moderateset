# Moderateset

Personal macOS app to browse, label and resume Claude Code sessions in built-in terminal tabs.
Scope: `SPEC.md`. Look and behaviour: `design/`.

```sh
npm install        # also fixes the exec bit on node-pty's spawn-helper
npm run dev        # run with hot reload
npm run typecheck && npm run lint && npm test
npm run dist       # unsigned app in dist/mac-arm64/Moderateset.app
```

The app is unsigned. On first launch, right-click the app and choose Open (or run `xattr -dr com.apple.quarantine` on it if you copied it from another Mac).

Data: `~/Library/Application Support/Moderateset/settings.json` and `sessions.json` (location configurable in Settings). Claude Code's `~/.claude/` is only read, never written.
