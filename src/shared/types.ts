export type Status = 'In Progress' | 'Parked' | 'Done'
export const STATUSES: Status[] = ['In Progress', 'Parked', 'Done']

export type Provider = 'claude' | 'codex'
export const providerName = (provider?: Provider) => provider === 'codex' ? 'Codex' : 'Claude Code'

export const CODEX_EFFORTS = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'] as const
export type CodexEffort = (typeof CODEX_EFFORTS)[number]
export interface CodexOptions {
  model?: string
  effort?: CodexEffort
}
export interface CodexModel {
  id: string
  name: string
  efforts: CodexEffort[]
}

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
}

/** Facts read from an agent's session history. */
export interface HistoryInfo {
  id: string
  provider: Provider
  /** Temporary app id used before Codex assigned its own session id. */
  startedAs?: string
  cwd: string
  gitBranch?: string
  firstPrompt: string
  aiTitle?: string
  createdAt: string
  lastActiveAt: string
  messageCount: number
  /** Claude Code carries this conversation on in that session (it copied the history there). */
  continuedIn?: string
}

/** A typed prompt or assistant reply, without tool calls. */
export interface TranscriptEntry {
  role: 'user' | 'assistant'
  text: string
  timestamp?: string
}

/** Merged view: user metadata plus facts read from agent history. */
export interface Session extends Meta, Partial<Omit<HistoryInfo, 'id'>> {
  id: string
  provider: Provider
  /** Older conversation or pending-launch ids that now resolve to this session. */
  continuedFrom?: string[]
  /** Started from the app; Claude Code writes its history on the first prompt. */
  isNew?: boolean
  historyMissing: boolean
  cwdExists: boolean
}

/** Stored in settings.json in the app's own folder (it says where sessions.json lives). */
/** A saved new-session preset, started with one click (like a bookmark). */
export interface QuickStart {
  id: string
  /** Missing in older presets: Claude Code. */
  provider?: Provider
  codex?: CodexOptions
  name: string
  /** Opening prompt; empty opens the agent without a prompt. */
  prompt: string
  /** Fixed folder; may start with ~. */
  folder: string
}

export interface Settings {
  historyDir: string
  codexHistoryDir: string
  codexCommand: string
  defaultProvider: Provider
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
}

/** A tab to reopen: its session, agent terminal and shells. */
export interface OpenTab {
  id: string
  /** Agent terminal is open. The persisted name stays `claude` for existing settings. */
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
  | 'copy' | 'pin' | 'closeTab' | 'nextTab' | 'prevTab' | 'toggleDetails' | 'search' | 'settings'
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
   * Start a session in `cwd` (may start with ~), optionally with a prompt; provider defaults to settings.
   * Returns its id, or undefined if the folder doesn't exist.
   */
  newSession(cwd: string, prompt?: string, provider?: Provider, codex?: CodexOptions): Promise<string | undefined>
  /** Suggestions from the configured Codex home's local model cache. */
  listCodexModels(): Promise<CodexModel[]>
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
