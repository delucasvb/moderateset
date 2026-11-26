export type Status = 'In Progress' | 'Parked' | 'Done'
export const STATUSES: Status[] = ['In Progress', 'Parked', 'Done']

/** Reserved for task sources (Obsidian, Jira). No adapters in the MVP. */
export interface Link {
  source: string
  id: string
}

export interface TaskSource {
  listTasks(): Promise<{ id: string; title: string }[]>
  getTask(id: string): Promise<{ id: string; title: string } | undefined>
  openTask(id: string): Promise<void>
}

/** Fields the user edits. Stored in sessions.json. */
export interface Meta {
  name: string
  description: string
  status: Status
  pinned: boolean
  order?: number
  notes: string
  links: Link[]
  /** Runs sealed in a podman container with snitcher (new, resume and Copy). */
  sealed?: boolean
}

/** Facts read from one Claude Code session file. */
export interface HistoryInfo {
  id: string
  cwd: string
  /** Where Claude Code works now, when it moved away from cwd (into a worktree or a subfolder). */
  lastCwd?: string
  gitBranch?: string
  firstPrompt: string
  aiTitle?: string
  createdAt: string
  lastActiveAt: string
  messageCount: number
  /** Claude Code carries this conversation on in that session (it copied the history there). */
  continuedIn?: string
}

/** One message of a session's conversation: a prompt you typed or Claude's reply text. */
export interface TranscriptEntry {
  role: 'user' | 'assistant'
  text: string
  timestamp?: string
}

/** Merged view: user metadata plus facts read from Claude Code history. */
export interface Session extends Meta, Partial<Omit<HistoryInfo, 'id'>> {
  id: string
  /** Older ids of this conversation: Claude Code continued them in this session. Those are hidden from the list. */
  continuedFrom?: string[]
  /** Started from the app; Claude Code writes its history on the first prompt. */
  isNew?: boolean
  historyMissing: boolean
  cwdExists: boolean
  /** Root of the other git worktree of the same repo that Claude Code moved into. Shells start there. */
  worktree?: string
}

/** Stored in settings.json in the app's own folder (it says where sessions.json lives). */
/** A saved new-session preset, started with one click (like a bookmark). */
export interface QuickStart {
  id: string
  name: string
  /** Opening prompt; may be a slash command such as /review. Empty: just open Claude Code. */
  prompt: string
  /** Fixed folder; may start with ~. */
  folder: string
  /** Run sealed with snitcher. Unset: the default from Settings. */
  sealed?: boolean
}

export interface Settings {
  historyDir: string
  metaFile: string
  terminalFont: string
  terminalFontSize: number
  hideDone: boolean
  /** Ask "Mark as Done?" when closing a session's tab. */
  askDoneOnClose: boolean
  quickStarts: QuickStart[]
  /** Tabs open at quit, reopened at launch. Saved by the app, not edited in the dialog. */
  openTabs: OpenTab[]
  /** Session of the selected tab at quit. */
  activeTab?: string
  /** New sessions start sealed with snitcher unless unticked. */
  sealedByDefault: boolean
  /** Local git clone of snitcher, kept up to date. null: the user skipped it (no updates). Unset: not asked yet. Set by main. */
  snitcherDir?: string | null
  /** Last update check (ISO time). Set by main. */
  snitcherCheckedAt?: string
  /** Commit of snitcherDir that install.sh last installed. Set by main. */
  snitcherInstalled?: string
  /** Long-lived Claude Code token (`claude setup-token`) for sealed sessions, encrypted with the Keychain (base64). Set by main. */
  snitcherToken?: string
  /** When the token was saved (ISO time): it lasts a year. Set by main. */
  snitcherTokenSavedAt?: string
}

/** Snitcher's state, for the Settings dialog. */
export interface SnitcherStatus {
  dir?: string | null
  checkedAt?: string
  /** Outcome of the last check or install, e.g. "Up to date" or "Update failed: …". */
  message?: string
  /** A login token for sealed sessions is stored. */
  hasToken: boolean
  tokenSavedAt?: string
}

/** A tab to reopen: its session, whether Claude Code ran in it, how many shells it had. */
export interface OpenTab {
  id: string
  claude: boolean
  shells: number
  panelOpen: boolean
  /** 0: left (or the only) group, 1: right. */
  group: number
  /** The tab its group shows. */
  active: boolean
}

/** A slash command for prompt autocomplete. */
export interface SlashCommand {
  name: string
  description?: string
  source: 'built-in' | 'user' | 'project' | 'skill'
}

/** Row and tab actions picked in a right-click menu, carried out by the renderer. */
export type SessionAction = 'resume' | 'side' | 'copy' | 'pin' | 'shell' | 'moveTab' | 'closeTab'

/** Menu and shortcut commands sent from main. */
export type Command =
  | 'newSession'
  | 'copy' | 'pin' | 'closeTab' | 'nextTab' | 'prevTab' | 'toggleDetails' | 'toggleSessions' | 'palette' | 'search' | 'settings'
  | 'newShell' | 'toggleShells' | 'nextShell' | 'prevShell'
  | 'moveToOtherSide' | 'focusLeft' | 'focusRight'

/** Exposed by the preload script as `window.api`. */
export interface Api {
  home: string
  /** Name of the user's shell, e.g. "zsh". */
  shellName: string
  listSessions(): Promise<Session[]>
  /** Called with the full list whenever history changes. Returns an unsubscribe function. */
  onSessions(cb: (sessions: Session[]) => void): () => void
  /** Merged into the store at once, written to disk shortly after. */
  updateMeta(id: string, patch: Partial<Meta>): Promise<void>
  /** New order of one group (pinned or not), top to bottom. */
  reorder(ids: string[]): Promise<void>
  /**
   * Start a new Claude Code session in `cwd` (may start with ~), optionally with an opening prompt.
   * Returns its id, or undefined if the folder doesn't exist.
   */
  newSession(cwd: string, prompt: string, sealed: boolean): Promise<string | undefined>
  /** Subfolders for autocomplete: of `partial` if it ends in /, else siblings starting with its last part. */
  listDirs(partial: string): Promise<string[]>
  /** The session's conversation (prompts and replies, no tool calls). Empty before its first prompt. */
  transcript(id: string): Promise<TranscriptEntry[]>
  /** Show the session's folder in Finder. */
  openFolder(id: string): Promise<void>
  /** Puts the resume command on the clipboard and returns it; undefined if refused (e.g. running). */
  copyResume(id: string): Promise<string | undefined>
  getSettings(): Promise<Settings>
  /** Remember the open tabs, to reopen them at the next launch. */
  saveOpenTabs(tabs: OpenTab[], active?: string): void
  /** Applies at once (rescans history, reloads metadata) and returns the stored result. */
  setSettings(patch: Partial<Settings>): Promise<Settings>
  /** Native folder picker; undefined when cancelled. */
  pickFolder(title: string, defaultPath?: string): Promise<string | undefined>
  snitcher: {
    status(): Promise<SnitcherStatus>
    /** Ask for the folder of snitcher's clone (or where to install it). */
    chooseDir(): Promise<SnitcherStatus>
    /** Look for updates now, and install them when no sealed session runs. */
    checkNow(): Promise<SnitcherStatus>
    /** Store the token from `claude setup-token` (encrypted); empty removes it. */
    setToken(token: string): Promise<SnitcherStatus>
  }
  onCommand(cb: (cmd: Command) => void): () => void
  /** A quick start was picked (dropdown or ⌥⌘1–9), by index in settings.quickStarts. */
  onQuickStart(cb: (index: number) => void): () => void
  /** Native dropdown of quick starts, opened below a point in the window. */
  showQuickStartMenu(x: number, y: number): void
  /** Slash commands for autocomplete: built-ins, your commands and skills, and the folder's own. */
  slashCommands(folder?: string): Promise<SlashCommand[]>
  /** Native "Mark as Done?" question when closing a tab. */
  askMarkDone(title: string): Promise<{ choice: 'done' | 'keep' | 'cancel'; dontAskAgain: boolean }>
  /** The window entered (true) or left (false) full screen. */
  onFullscreen(cb: (on: boolean) => void): () => void
  /** Put text on the clipboard (a terminal program asked, via OSC 52). */
  writeClipboard(text: string): void
  /** Text on the clipboard, e.g. to prefill a quick start's value. */
  readClipboard(): Promise<string>
  /** Native right-click menu in a terminal: Copy (when text is selected) and Paste. */
  showTerminalMenu(hasSelection: boolean): void
  /** Native right-click menu for a session row. Status changes arrive via onSessions, other actions via onSessionAction. */
  showSessionMenu(id: string): void
  onSessionAction(cb: (action: SessionAction, id: string) => void): () => void
  /** Native right-click menu for a tab: split it to the right (or move it back left), close it. Actions arrive via onSessionAction. */
  showTabMenu(id: string, onRight: boolean, canMove: boolean): void
  pty: {
    /**
     * Start a terminal; no-op if it runs already. False if the session cannot be resumed.
     * `termId` is a session id (Claude Code) or `<session id>:shell:<n>` (a shell in its folder).
     */
    open(termId: string, cols: number, rows: number): Promise<boolean>
    write(id: string, data: string): void
    resize(id: string, cols: number, rows: number): void
    /** Ends the process. */
    close(id: string): void
    onData(cb: (id: string, data: string) => void): () => void
    /** The process ended by itself (not via close). */
    onExit(cb: (id: string, code: number) => void): () => void
  }
}
