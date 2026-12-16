export type Status = 'In Progress' | 'Parked' | 'Done'
export const STATUSES: Status[] = ['In Progress', 'Parked', 'Done']

export const PROVIDERS = ['claude', 'codex', 'vibe'] as const
export type Provider = typeof PROVIDERS[number]
export const isProvider = (value: unknown): value is Provider => PROVIDERS.some((provider) => provider === value)
export const providerName = (provider: Provider = 'claude') => ({ claude: 'Claude Code', codex: 'Codex', vibe: 'Vibe' })[provider]
export const sessionProvider = (id: string): Provider => id.startsWith('vibe:') ? 'vibe' : id.startsWith('codex:') ? 'codex' : 'claude'
export const sessionId = (provider: Provider, id: string) => provider === 'claude' ? id : `${provider}:${id}`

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
  /** Runs sealed in a podman container with snitcher (new, resume and Copy). */
  sealed?: boolean
  /** Under review: the session runs the review-mr skill on its own work, and its tab shows the Review Desk. */
  review?: ReviewSetup
}

export const REVIEW_MODELS = ['opus', 'sonnet', 'haiku', 'fable'] as const
export const REVIEW_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const
/** How a session reviews its work: against what, and the model and effort of the review subagents (unset: as the session). */
export interface ReviewSetup {
  base: string
  /** Claude Code: one of REVIEW_MODELS. Codex: a model id, as in the New session dialog. */
  model?: string
  /** Claude Code: one of REVIEW_EFFORTS. Codex: one of CODEX_EFFORTS. */
  effort?: string
  /** When this review started (ms), set by the app: a new review clears the Desk. */
  started?: number
}

/** Prefill of the Review dialog. */
export interface ReviewDefaults {
  /** The MR's target branch when the branch has an MR, else the remote's default branch. */
  base: string
  /** Where the base comes from, e.g. "MR !12819" or "default branch". */
  from: string
  /** Changed files that are not committed: the review sees commits only. */
  uncommitted: number
  /** The review already in the session's folder, if any. */
  existing?: ExistingReview
}

export interface ExistingReview {
  round: number
  comments: number
  /** Comments you decided on (or wrote). */
  decided: number
  /** When review.json was last written (ms). */
  at: number
  /** The branch has commits after the reviewed head. */
  outdated: boolean
}

/** Facts read from an agent's session history. */
export interface HistoryInfo {
  id: string
  provider: Provider
  /** Temporary app id used before the CLI assigned its own session id. */
  startedAs?: string
  /** Parent of a Codex fork, when its rollout is available. */
  forkedFrom?: string
  cwd: string
  /** Where Claude Code works now, when it moved away from cwd (into a worktree or a subfolder). */
  lastCwd?: string
  gitBranch?: string
  firstPrompt: string
  aiTitle?: string
  createdAt: string
  lastActiveAt: string
  messageCount?: number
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
  /** Root of the other git worktree of the same repo that Claude Code moved into. Shells start there. */
  worktree?: string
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
  /** Run sealed with snitcher. Unset: the default from Settings. */
  sealed?: boolean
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
export type SessionAction = 'resume' | 'side' | 'copy' | 'pin' | 'shell' | 'moveTab' | 'closeTab' | 'review'

/** Who raised a review comment: one of the three reviewers, or you. */
export type ReviewAxis = 'correctness' | 'standards' | 'spec' | 'you'
export type Severity = 'High' | 'Medium' | 'Low' | 'Nit'

/** One comment of a review (review.json, written by the review-mr skill), or one of your own. */
export interface ReviewComment {
  id: string
  /** More than one: duplicate comments of several reviewers, merged into this one. */
  axes: ReviewAxis[]
  /** Unset for your own comments. */
  sev?: Severity
  title: string
  /** Repo path, or null for a general comment. */
  file: string | null
  /** Line in the file at the reviewed head, or null. */
  line: number | null
  body: string
  /** The reviewers' evidence and fix, from the findings that refer to it. */
  evidence?: string
  fix?: string
  /** The round that raised it, from round 2 on. */
  round?: number
}

/** What a round found for a comment you sent to the author. */
export interface ReviewResult {
  kind: 'fixed' | 'notfixed' | 'answered'
  round: number
  /** The author's reason, when it did not fix it. */
  note?: string
}

/** review.json, checked and cleaned by main. */
export interface Review {
  sha: string
  mrUrl?: string
  title?: string
  /** 1 for the first review, then one more per round. */
  round: number
  comments: ReviewComment[]
  results: Record<string, ReviewResult>
  /** File text at `sha`, per repo path. */
  sources: Record<string, string>
  /** Lines the branch added, per repo path. */
  added: Record<string, number[]>
  /** Pygments HTML per repo path (untrusted: the renderer keeps only plain spans). */
  highlighted: Record<string, string>
}

export interface ReviewDecision {
  status: 'confirmed' | 'dismissed'
  /** Your edited text. */
  body?: string
}

/** review-state.json: your decisions and own comments for one reviewed head. */
export interface ReviewState {
  sha: string
  decisions: Record<string, ReviewDecision>
  mine: ReviewComment[]
}

/** The review of a session under review: the last review.json (if any) and your state for it. */
export interface ReviewView {
  review?: Review
  state: ReviewState
}

/** Menu and shortcut commands sent from main. */
export type Command =
  | 'newSession'
  | 'copy' | 'pin' | 'closeTab' | 'nextTab' | 'prevTab' | 'toggleDetails' | 'toggleSessions' | 'palette' | 'search' | 'settings'
  | 'newShell' | 'toggleShells' | 'nextShell' | 'prevShell'
  | 'moveToOtherSide' | 'focusLeft' | 'focusRight'

/** Exposed by the preload script as `window.api`. */
export interface Api {
  home: string
  /** macOS; elsewhere (Linux) ⌘ shortcuts become Ctrl+Shift, or Ctrl in text fields and on links. */
  mac: boolean
  /** Name of the user's shell, e.g. "zsh". */
  shellName: string
  listSessions(): Promise<Session[]>
  /** Called with the full list whenever history changes. Returns an unsubscribe function. */
  onSessions(cb: (sessions: Session[]) => void): () => void
  onFork(cb: (from: string, to: string) => void): () => void
  onForkError(cb: (termId: string, message: string) => void): () => void
  /** Merged into the store at once, written to disk shortly after. */
  updateMeta(id: string, patch: Partial<Meta>): Promise<void>
  /** New order of one group (pinned or not), top to bottom. */
  reorder(ids: string[]): Promise<void>
  /**
   * Start a session in `cwd` (may start with ~), optionally with a prompt; provider defaults to settings.
   * Returns its id, or undefined if the folder doesn't exist.
   */
  newSession(cwd: string, prompt?: string, provider?: Provider, codex?: CodexOptions, sealed?: boolean, askCreate?: boolean): Promise<string | undefined>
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
  review: {
    /** Prefill of the Review dialog for a session. Undefined if the session has no folder. */
    defaults(sessionId: string): Promise<ReviewDefaults | undefined>
    /**
     * Put the session under review. `fresh`: delete the review files of an earlier review first (the renderer then
     * types the review command); else the Desk opens the review in the folder. False if it cannot.
     */
    start(sessionId: string, setup: ReviewSetup, fresh: boolean): Promise<boolean>
    /** End the review: the tab shows Claude Code alone again. The review files stay. */
    stop(sessionId: string): Promise<void>
    /** The review of a session under review, and your state for it. Starts watching its review.json. */
    get(reviewId: string): Promise<ReviewView | undefined>
    /** Confirm, edit or dismiss a comment (null: back to pending). Rewrites COMMENTS.md. */
    decide(reviewId: string, commentId: string, decision: ReviewDecision | null): Promise<ReviewView | undefined>
    /** Add your own comment, on a line or general (file null). It counts as kept. */
    addComment(reviewId: string, file: string | null, line: number | null, body: string): Promise<ReviewView | undefined>
    removeComment(reviewId: string, commentId: string): Promise<ReviewView | undefined>
    /** review.json of that session changed. */
    onChanged(cb: (reviewId: string) => void): () => void
  }
  pty: {
    /**
     * Start a terminal; no-op if it runs already. False if the session cannot be resumed.
     * `termId` is a session id (Claude Code) or `<session id>:shell:<n>` (a shell in its folder).
     */
    open(termId: string, cols: number, rows: number, sessionId?: string): Promise<boolean>
    write(id: string, data: string): void
    resize(id: string, cols: number, rows: number): void
    /** Ends the process. */
    close(id: string): void
    onData(cb: (id: string, data: string) => void): () => void
    /** The process ended by itself (not via close). */
    onExit(cb: (id: string, code: number) => void): () => void
  }
}
