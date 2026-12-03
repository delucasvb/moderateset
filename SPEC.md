# Moderateset — MVP spec

Sep 24, 2026 · @Luke

## Codex support (Oct 21, 2026)

The app also browses and resumes Codex sessions. New sessions and quick starts choose Claude Code or Codex; existing installations and presets keep Claude Code as their default. Settings adds a default agent, a Codex history folder (normally `~/.codex/sessions`, respecting `CODEX_HOME` when present), and a Codex command (default `codex`, supporting `caveman codex`). The configured command applies to new sessions, resume, and copied commands.

Codex rollout files under dated folders are read-only, with their parsing confined to `src/main/history/`. Real prompts and assistant text are indexed without injected instructions or duplicate events, and subagents are hidden. Codex ids are namespaced as `codex:<UUID>` in app data. Codex assigns new session ids itself; the app uses its per-launch originator marker to move the pending tab and metadata to the real id. The app adds `--no-daemon` so the terminal owns its server and the launch marker is preserved (verified with Codex CLI 0.163.0). The existing tab/continuation mechanism handles this without restarting the process. All existing process-uniqueness, copy-while-running, atomic metadata storage, shell quoting, and renderer-isolation rules also apply to Codex. Claude-only slash-command suggestions stay scoped to Claude.

## Purpose and scope

Moderateset is a small Mac app that lists every Claude Code session on this machine, lets me label and find them, and resumes one in a built-in terminal tab with a single click.

**Must have (MVP)**

- Browse all sessions from Claude Code history, across all repos
- Add my own metadata per session: name, description, status, notes
- Search across sessions (my metadata + what Claude Code already stores)
- Reorder sessions: pin to top and drag to sort
- Built-in terminal: sessions run in tabs inside the app, next to the session list
- Play: resume a session in an app tab, or focus its tab if already open
- Copy: put the resume command on the clipboard, for use in an external terminal

**Nice to have (later)**

- Waiting / done status via Claude Code hooks ("running" comes for free, see Actions)
- Task list from Obsidian or Jira, linked to sessions
- Keeping sessions alive after the app closes (e.g. via tmux)

**Out of scope**

- Worktree management, setup scripts, a general diff viewer (Review Desk shows only the files a review comments on)
- Open in IDE, remote control, automations, Slack/Linear, injected skills
- Launching external terminal windows
- Writing to Claude Code's own files

## Stack

Electron + TypeScript end to end: one language for backend and UI, and Node already does everything the app needs.

| Part | Choice | Why |
| --- | --- | --- |
| Shell | Electron (macOS; Linux as AppImage) | Mature, no Rust, easy packaging |
| Main process | Node + TypeScript | Reads session files, writes metadata, runs terminal processes |
| UI | React + TypeScript (Vite) | Lists, search, drag and drop are well covered |
| Terminal screen | xterm.js | Same terminal renderer as VS Code |
| Terminal process | node-pty | Runs `claude --resume` in a real shell per tab |
| Drag and drop | dnd-kit | Small, maintained |
| Search | MiniSearch (in memory) | Enough for hundreds of sessions, no database |
| Storage | One JSON file | Human-readable, easy to back up or sync |

Trade-offs: the app bundle is \~150 MB, and node-pty is a native module that must be rebuilt for Electron (`electron-rebuild`). Both are acceptable for a personal tool.

## Data

Two sources, merged by session ID: Claude Code's history (read-only) and my own metadata file (read-write).

**Source 1 — Claude Code history (read-only)**

- Location: `~/.claude/projects/<encoded-path>/<session-id>.jsonl`
- Read only what's needed: session ID, working directory, git branch, first user prompt, Claude Code's auto title (`ai-title`), timestamps, message count
- Only top-level `*.jsonl` files are sessions; subfolders (`subagents/`, `memory/`, …) are ignored
- Sessions with no real user prompt (e.g. only local commands) are hidden
- Watch the folder for changes so new sessions appear live
- The format is undocumented: keep all parsing in one module so a format change is a one-file fix
- Claude Code sometimes continues a conversation under a new session id: it copies the history into a new file and marks the old one with a `continued-in` line (seen on resume, e.g. with a subagent still running). The app treats the chain as one session, always the newest: the older ids are hidden, their metadata moves to the newest one (what it already has wins), Resume, Copy and the reopened tabs use the newest id, and an open tab follows to the new id without restarting its terminal. Subagent transcripts (in `<session>/subagents/`) are never listed

**Source 2 — my metadata (read-write)**

- Location: `~/Library/Application Support/Moderateset/sessions.json` (configurable, e.g. into a synced folder)
- Sessions without metadata still show, with defaults (status Parked)
- Metadata for a session whose history was deleted is kept and shown as "history missing"

**Session record (merged view)**

| Field | Source | Notes |
| --- | --- | --- |
| `id` | Claude | Key for everything |
| `cwd` | Claude | Needed to resume. First `cwd` in the file (it can change mid-session) |
| `gitBranch` | Claude | Shown in list. Last value in the file; `HEAD` (not a git repo) is hidden |
| `firstPrompt` | Claude | Fallback title. Skips meta lines, tool results and command wrappers |
| `aiTitle` | Claude | Latest auto title; fallback title before `firstPrompt` |
| `createdAt` / `lastActiveAt` | Claude | Sort and "recent" hint. Min / max timestamp (lines are not in time order) |
| `messageCount` | Claude | Size hint. Real user prompts + assistant replies (deduplicated by message ID) |
| `name` | Me | Falls back to `aiTitle`, then first prompt |
| `description` | Me | One or two lines |
| `status` | Me | In Progress (blue) / Parked (orange) / Done (green). Default Parked |
| `pinned` | Me | Pinned sessions float to the top |
| `order` | Me | Manual sort position |
| `notes` | Me | Markdown: where we are, what to ask next |
| `links` | Me | Empty for now; reserved for tasks (see Future-proofing) |
| `sealed` | Me | Runs sealed with snitcher (see Sealed sessions). Set at the start. For Claude Code it can be changed in the details panel and applies from the next resume; for Codex it stays as it started (see Sealed sessions → Codex history) |
| `review` | Me | Set while the session is under review: the base to review against, and the model and effort of the review subagents (see Review Desk). Set by the app |

Whether a session is running is runtime state only. The open tabs are saved in settings.json (each tab's session, whether Claude Code ran in it, its number of shells, whether the shell panel was open, and the selected tab), so they reopen at the next launch.

**Settings**

- Location: `~/Library/Application Support/Moderateset/settings.json`, separate from `sessions.json` (it holds the metadata file location)
- Also holds snitcher's state, written by the app only: the folder of its git clone (`null` when the user skipped), the time of the last update check, the commit `install.sh` last installed, and the encrypted login token and when it was saved

## Sealed sessions (snitcher)

[snitcher](https://github.com/mlippens/snitcher) runs Claude Code or Codex in a podman container. The container sees only the session's folder (for a git repo, the folder that holds the main checkout) and reaches only the hosts on snitcher's allowlist. Moderateset manages it in the background:

- **Start:** a sealed session runs `~/.local/bin/snitcher-claude` instead of `claude`, or `~/.local/bin/snitcher-codex` instead of the Codex command, with the same arguments. snitcher runs its own `codex` in the container, so the configured Codex command does not apply. snitcher runs Codex without Codex's own sandbox, which cannot start in the container: the container is the sandbox. Before the start, the app makes sure that snitcher is installed, that a bash 4.4 or newer is available (snitcher needs it; macOS ships 3.2), and that the default podman machine exists and runs (it creates and starts it when needed; on Linux, which runs podman without a machine, only that podman is installed). Progress shows in the tab. When something is missing, the tab shows what to fix (e.g. `brew install podman`) and exits. Closing the tab before the start cancels it. Shells next to a sealed session run on the Mac, not in the container
- **First sealed start:** when the location of snitcher's clone is not known, the app asks once. If snitcher is installed: "Where is snitcher's git clone?" (Choose Folder… / Skip; Skip turns off updates). If not: it asks for a folder, clones the repo there (into a `snitcher` subfolder, unless the folder already is a clone) and runs `install.sh`. A folder counts as a clone when its `origin` is github.com/mlippens/snitcher
- **Updates:** at launch and then every hour, if the last check is more than a day old: `git fetch`, then `git pull --ff-only` when there are new commits. `install.sh` runs when the clone's commit differs from the installed one, but only while no sealed session runs (it replaces the scripts they run); otherwise at a later check. Failures (offline, local changes, no upstream) never interrupt; they show in Settings
- **Login:** on Linux, Claude Code keeps its login in `~/.claude/.credentials.json`, which snitcher mounts read-write, so the container shares it and needs no token; the token below and its Settings field are macOS only. On macOS, Claude Code keeps its login in the Keychain, which the container can't read. Copying it in is not safe: refresh tokens work only once, so a refresh in the container would log the Mac out. Sealed sessions log in with a long-lived token from `claude setup-token` instead, stored encrypted with the Keychain (Electron safeStorage) in settings.json. The app passes it to sealed terminals only, as `CLAUDE_CODE_OAUTH_TOKEN` in the environment (never on a command line); snitcher forwards it into the container. When a sealed start has no token, or its token is a year old (they last a year), it asks "Get Token": it runs `claude setup-token` in that tab (the user logs in in the browser), takes the token from its output and saves it. Cancel, or no token in the output, ends the start with a hint. A token can also be pasted in Settings
- **Codex login:** sealed Codex needs no token. The container shares `~/.codex` read-write, so it uses Codex's own login (`~/.codex/auth.json`), and a refresh in the container also updates the Mac's login. Before a sealed Codex start the app checks that snitcher has `snitcher-codex`, that `auth.json` exists (Codex must store its login in a file: `cli_auth_credentials_store = "file"`), and that snitcher's allowlist (`~/.config/snitcher/tinyproxy-filter`) lets `api.openai.com`, `chatgpt.com` and `auth.openai.com` through. When one is missing, the tab says what to fix. The app never changes the allowlist
- **Codex history:** SQLite's locks and WAL index don't work between the Mac and the podman VM, so the container never writes the Mac's Codex databases. snitcher sets `CODEX_SQLITE_HOME` to `~/.codex/snitcher` in the container. Newer Codex keeps the conversation itself in those databases, so a sealed Codex session is in the sealed databases only, and the Mac's `codex resume` doesn't find it (and the reverse). That is why Sealed can't be changed on an existing Codex session. Moderateset reads both: the Mac's databases directly, and a copy of the sealed ones (in a temporary folder, copied again when one of their files changed). It never opens the sealed files themselves, because its WAL index next to the VM's could disturb the writer. A copy taken during a write can be incomplete; it then shows the last complete state, or the next change copies again
- **Per-project config:** snitcher's own `.snitcher.toml` in the project folder (sidecar services, environment). Moderateset doesn't read it

## Screens

One window: session list on the left, terminal tabs filling the centre, and a collapsible details panel on the right. No system title bar: the top row of each panel is the title bar (window buttons, then search, on the left; the terminal tabs in the centre); its empty parts drag the window. Plus a small settings dialog. Dark theme only, with the terminal a shade darker than the side panels. Clickable prototype: [Moderateset prototype](https://claude.ai/artifact/2udhCgENsi4g2KK2YcDo5Q).

**Main window**

```
+----------------------+----------------------------------------+-------------------+
| [ Search...        ] | [Refactor infer x] [Retro prep 42 x]   | Details       [>] |
| [All][InProg][Park]..+----------------------------------------+                   |
|                      |                                        | Refactor inference|
| PINNED               |  > claude --resume 3f2a...             | ~/repos/acme      |
| :: * Refactor infer  |                                        | feat/infer-cfg    |
|      acme  (o)    [>]|  Claude Code session output ...        | In Progress       |
|                      |                                        |                   |
| ALL SESSIONS         |                                        |                   |
| ::   Retro prep 42   |                                        | Description       |
|      notes (o)    [>]|                                        | [ ...           ] |
| ::   Sprint metrics  |                                        |                   |
|      metrics      [>]|                                        | Notes             |
| ::   "Fix the ..."   |                                        | [ Where we are:   |
|      acme         [>]|                                        | [ Still to ask:   |
+----------------------+----------------------------------------+-------------------+
  ::  drag handle   *  pinned   (o)  running in a tab   [>] play
```

- **Left — session list:** pinned group on top, then one flat list of all sessions in manual order. Sessions with status Done move to a "Done" section docked at the bottom of the pane, always in view; its rows scroll inside it. Status wins over pin. Every group header (Pinned, All sessions, Done) is sticky and shows a count. The divider above Done can be dragged to resize it (double-click resets). Scrollbars auto-hide, as in Mac apps. No grouping by project; search and the status filter do that job. Each row shows name (or first prompt), project folder, a running indicator, and the Pin and Play buttons. Copy is in the row menu, the details panel and Cmd+Shift+C. Clicking a row selects it and shows its details. Collapsible like the details panel (its button next to the search field, or Cmd+B), so the terminals can take the width; Cmd+F outside a terminal brings it back with the search field focused.
- **Centre — terminal tabs:** one tab per open session (drag a tab sideways to reorder; the order is kept when tabs reopen; tabs that don't fit scroll sideways, by trackpad or mouse wheel, and the active tab always scrolls into view), running Claude Code, optionally with shells: a resizable, collapsible panel below Claude (always there: collapsed to its bar, with a "+ zsh" button, until a shell opens) holds plain shells (the user's login shell) in the session's folder, one sub-tab each. If Claude Code moved into another git worktree of the same repo, new shells start in that worktree's root instead; never in a subfolder Claude Code went into. Closing a shell (its ×, `exit`, or Cmd+W while it has focus) ends only that shell; closing the session tab ends Claude and its shells. New shells get focus. Closing a tab ends that process; the session stays in the list and can be resumed. If Claude Code exits by itself, the tab stays open with an "exited" line until closed, and the session no longer counts as running. The active tab joins the terminal below it; inactive tabs are slightly shorter, with a lighter fill and a dimmer label.
- **Waiting for input:** an amber dot marks an agent tab after a turn or when the agent requests input or approval. It clears on terminal submission, cancellation or agent exit. Moderateset receives terminal notifications from Codex and Claude Code hooks.
- **Split (like VS Code's editor groups):** the centre can show two tab groups side by side, each with its own tabs and active tab; the divider runs through the tab bar and can be dragged (double-click resets to 50/50). Cmd+D moves the current tab to the other side (creating the right side, which hides the details panel for room); a side whose last tab leaves or closes goes away. A session is open on one side only. Clicking into a side, or Cmd+Option+←/→, focuses it: the focused side's tab is the list selection, and drives the details panel and all shortcuts. Ctrl+Tab and Cmd+Shift+] / [ cycle within the focused side. Moving a tab never restarts its terminals. The split and each side's tabs are kept when tabs reopen.
- **Right — details panel:** editable name, description, status and notes, saved automatically, plus read-only facts from Claude Code (folder, worktree when Claude Code works in another one, branch, first prompt, created, message count). Collapsible, so the terminal can take the full width. The selected session drives all three panes: selecting a row shows its tab if it is open, or a "not open" placeholder with Resume in the centre; selecting a tab selects its row.
- **Empty state:** "No sessions found in \~/.claude/projects" with a button to pick another location. With no tabs open, the centre shows "Press Play on a session to start".
- **Quitting** is seamless: the open tabs reopen at the next launch, Claude Code sessions resume (`--resume`), and each tab gets back its shells (fresh, in the session's folder) and its selected state. A tab whose Claude Code had exited comes back only for its shells. The app asks for confirmation only when quitting would interrupt work: a Claude Code session that printed output in the last 3 seconds (likely working), or a shell that runs a command (its foreground process isn't the shell). New sessions that never got a prompt are dropped at quit.

**Settings dialog**

- Claude Code history folder (default `~/.claude/projects`)
- Metadata file location
- Terminal font and size
- Hide sessions marked Done: on/off (hides the Done section; search and the Done filter still show them)
- Snitcher: Start new sessions sealed (default on); the folder of snitcher's clone (Choose…), Check now, and the result of the last check; the login token for sealed sessions (Save token / Remove)

## Actions

Every action works from both the list row and the detail pane, and from the keyboard.

| Action | Behaviour | Shortcut |
| --- | --- | --- |
| New session | "+ New session" at the top of All sessions, sticky with its header so it stays in view. Opens a dialog: a one-line Folder field with autocomplete (subfolders as you type, recent session folders; Tab completes, ↑↓ chooses), an optional multi-line First prompt, and "Sealed with snitcher" (ticked by default, see Settings). Start (Enter, or ⌘↩ in the prompt) runs `claude --session-id <new uuid> ['<prompt>']` (or `snitcher-claude …` when sealed) in a new tab; the prompt is sent once, never on a restart. The row shows the prompt (or "New session"), status In Progress, until Claude Code writes its history. Closed before any prompt, it disappears. Copy is available after the first prompt | Cmd+N |
| Quick starts | Saved new-session presets (name, opening prompt or /command, fixed folder, sealed or not), like bookmarks. Started from the ▾ next to New session or Session › Quick Starts; the first nine with ⌥⌘1–9. Created with "Save as quick start" in the New session dialog; edited, reordered and removed in Settings (the folder field has the same autocomplete as in the New session dialog). Stored in settings.json. A prompt may ask for values: `{{name}}` placeholders (e.g. `/review-mr {{MR link}}`; a name used twice is asked once). Such a quick start shows with "…" in menus and opens a small sheet with one field per value and a live preview of the prompt; Start is enabled once all are filled. A link on the clipboard prefills the first field, selected | ⌥⌘1–9 |
| Command palette | Like VS Code's. Type to filter the quick starts (every word must appear in the name or prompt); five rows in view, ↑↓ move and scroll (wrapping), Enter starts it (asking for its values first if it has any), Esc closes. "Manage quick starts…" is always the last option and opens Settings | Cmd+P, Cmd+Shift+P |
| Prompt autocomplete | In prompt fields, "/" at the start suggests slash commands: Claude Code built-ins, your own commands and skills (~/.claude) and the folder's (.claude/commands, .claude/skills). Read-only | — |
| Play | Opens a terminal tab in the app and resumes the session. Disabled while the session runs (selecting its row already shows its tab) | Enter, or double-click the row |
| Copy | Copies the resume command to the clipboard, shows "Copied". Disabled while the session is open in a tab, to avoid a duplicate resume | Cmd+Shift+C |
| Copy / paste in a terminal | Cmd+C / Cmd+V, or right-click › Copy / Paste. In Claude tabs a plain drag selects in the terminal (Claude Code's fullscreen mode would take it for its own selection, which Cmd+C can't copy); the wheel still scrolls Claude Code. Elsewhere, when a program takes the mouse, Option-drag selects. A program can also put text on the clipboard itself (OSC 52, e.g. Claude Code copying its own selection); reading the clipboard that way is refused | Cmd+C, Cmd+V |
| Word left / right in a shell | Option+← / Option+→ send ESC b / ESC f, as Terminal.app does; Claude Code gets xterm's own codes, which it reads | Option+←/→ |
| Open link | ⌘-click a URL in a terminal (plain text or a program's own hyperlink) opens it in the default browser; http and https only | ⌘-click |
| Close tab | Ends that Claude Code process and its shells; the session stays in the list. First asks "Is it done?" (Mark as Done / Keep Status / Cancel, with Don't ask again; also a Settings option) unless it's already Done or brand new. With focus in a shell, closes only that shell | Cmd+W |
| New shell | Opens a shell in the selected session's folder (or the worktree Claude Code works in, at its root), in the panel below Claude. Each tab always shows that panel's bar; without shells it is just a "+ zsh" button | Cmd+T |
| Toggle shell panel | Shows or hides the shell panel (opens a shell if there is none) | Ctrl+` |
| Switch shell | Next / previous shell | Cmd+Option+] / [ |
| Switch tab | Next / previous terminal tab of the focused side | Cmd+Shift+\] / \[, or Ctrl+Tab (next only) |
| Toggle details | Shows or hides the right panel | Cmd+I |
| Search | Filters the list as you type; fuzzy match. With focus in a terminal, Cmd+F instead opens that terminal's find bar | Cmd+F |
| Find in session | Find bar over the focused terminal: match case, whole word and regex toggles; Enter/⇧Enter or ⌘G/⇧⌘G for next/previous; Esc closes. Scope **Screen**: the terminal's screen and scrollback, matches highlighted. Scope **Transcript** (Claude terminals only): the whole conversation from Claude Code's history, your prompts and its replies (no tool calls), listed with snippets; a result opens the full message with Copy | Cmd+F |
| Pin / unpin | Moves the session to or from the pinned group | — |
| Reorder | Drag by the handle; order is saved immediately | — |
| Split | Move Tab to Other Side; Focus Left / Right Side. Right-click a tab: Split to the Right (Move to the Left on the right side; unavailable for a lone tab), Close Tab | Cmd+D; Cmd+Option+← / → |
| Row menu | Right-click a row: Resume (disabled while running), Open to the Side, Copy Resume Command, Pin/Unpin; then a separate Status group: Mark as In Progress / Parked / Done (current one checked) | — |

Copy moves off Cmd+C, because inside a terminal Cmd+C must keep copying selected text.

**Resume command**

```
cd '<cwd>' && claude --resume <session-id>
```

A sealed session uses `~/.local/bin/snitcher-claude` in place of `claude`, and `~/.local/bin/snitcher-codex` in place of the Codex command.

Claude Code runs with its fullscreen renderer (`CLAUDE_CODE_NO_FLICKER=1`, whatever the user's `tui` setting): its prompt stays at the bottom while the conversation scrolls. Its mouse clicks are off (`CLAUDE_CODE_DISABLE_MOUSE_CLICKS=1`): it keeps the wheel, and a drag selects in the terminal. With clicks on, it asks for every mouse move, and each report clears the terminal's selection. Shells don't get these variables.

- Paths are shell-quoted so folders with spaces work
- If `cwd` no longer exists, Play and Copy are disabled with a tooltip

**Search**

- Searches name, auto title, description, notes, first prompt and folder
- Ranking: name and auto title weigh most, then description, then the rest
- The status filter combines with the search text
- Covers all sessions, including Done ones hidden by the setting
- A × in the field (shown while it has text) clears it; so does Esc

**Ordering**

- Default: pinned first, then manual order
- New sessions land at the top of "All sessions" until moved

## Review Desk

Review an agent's work in its own session, decide per comment, and hand the kept comments back to the agent. The review itself is done by subagents of the `review-mr` skill: they start with no context from the session, so the agent does not review its own work. A "verify and write" subagent filters their findings, not the agent.

**Start:** Review… (details panel, row menu) opens the Review dialog. When the session's folder has a review already (`review.json`), the dialog shows it (round, comments decided, age, and whether the branch has new commits since) and its main action is Continue review: the Desk opens it, nothing is typed. "Start over with a new review" switches the dialog to a new review; Start new review then deletes `review.json`, `review-state.json`, `COMMENTS.md` and `REPLIES.md` first. Without an earlier review the dialog starts a new one:

- Review against: a branch, commit, MR number or MR link. Prefilled with the target branch of the current branch's MR (`glab mr view`), else the remote's default branch (`origin/HEAD`)
- A warning when files are not committed: the review sees commits only
- Model and effort (new reviews only; continuing keeps those of the review): one choice for all review subagents. "As the session" leaves them unset. The last choice is remembered, per agent. Claude Code sessions choose from Opus, Sonnet, Haiku and Fable. Codex sessions choose as in the New session dialog: a model id (suggestions from Codex's model cache) and Codex's efforts

Start review sets `review` on the session and types `/review-mr <base> --no-server [--model <m>] [--effort <e>]` into its agent (resumed first if needed). Codex calls skills with `$`, so a Codex session gets `$review-mr …`. The `review-mr` skill must be installed for that agent. Close review (on the Desk) clears `review`; the files stay.

**Files:** the skill writes `review.json` (comments, the code they are on, which lines the branch added, syntax highlighting, results of earlier rounds) and `REVIEW.md` in the session's folder. The app watches `review.json` and reloads the Desk when it changes. The app writes `review-state.json` (your decisions and your own comments, for the reviewed head SHA) and `COMMENTS.md` (the comments you kept, for the agent), atomically. None of these files are committed.

**Desk:** the tab of a session under review shows the Desk on top and its agent terminal (Claude Code or Codex) below. Until `review.json` exists, the terminal fills the tab.

- One list of comments, open ones first (worst severity first, then by file and line), fixed ones last. Each comment shows its severity, the reviewers that raised it (Correctness, Standards, Spec, or You), and its state: pending, confirmed, edited, dismissed, fixed
- Line comments show in the code of their file, below their line. Lines the branch added are green with a `+`. General comments show on their own
- Per comment: Confirm, Edit (then Save and confirm), Dismiss, Reset, and Ask <agent> (puts "Ask the reviewer subagent (SendMessage) about <id> (<file>:<line>): " in the prompt; without "(SendMessage)" for Codex, so the reviewer answers, not the agent). "Next comment after a decision" (on by default) moves on after Confirm, Save and confirm or Dismiss
- Your own comments: click a line number, or + Comment for a general one. They count as kept, with Edit and Delete
- ← → step through the list

**Rounds:** Hand back to agent types a prompt into the session: fix the comments in `COMMENTS.md`, and write a reason in `REPLIES.md` for each one it does not fix. When the agent is done (it printed nothing for 5 seconds), the app types `/review-mr --round --no-server` (`$review-mr` for Codex) (with the same model and effort) into the same session: new subagents review only the commits since the last round, and mark each sent comment fixed, not fixed, or answered (with the reason). Dismissed comments are not raised again. Full review types `/review-mr --full --no-server`: the whole branch again, e.g. before merging. Both are disabled while a round runs.

**Prototype:** `npm run proto` runs the app with dummy sessions, fake terminals and a dummy review. It reads, starts and writes nothing real.

## Future-proofing

**Task sources (Obsidian, Jira)**

- A `TaskSource` interface: `listTasks()`, `getTask(id)`, `openTask(id)`
- Adapters later: Obsidian (markdown checkboxes in a vault folder) and Jira (REST API)
- Sessions link to tasks through the reserved `links` field, e.g. `{ source: "jira", id: "ABC-123" }`
- MVP ships the interface and the field, no adapters and no UI

**Architecture**

```mermaid
flowchart LR
  H[Claude Code history<br/>read-only] --> R[History reader]
  M[sessions.json<br/>read-write] --> S[Session store]
  R --> S
  S --> UI[React UI]
  UI --> P[Terminal tabs<br/>xterm.js + node-pty]
  T[TaskSource adapters<br/>later] -.-> S
  K[Status hooks<br/>later] -.-> S
```

Dashed lines are not in the MVP.

## Decisions

| Topic | Decision |
| --- | --- |
| Name | Moderateset |
| Notes storage | `sessions.json` for the MVP; Obsidian export is a later option |
| Where sessions run | In terminal tabs inside the app |
| External terminal | Via Copy only; no launching of Terminal windows |
| Status values | In Progress / Parked / Done |
| List layout | One flat list, organised with search and status |
| Tags | Dropped: search and status are enough |
| Review | By subagents of the session (Review Desk), not by the agent that wrote the code |
