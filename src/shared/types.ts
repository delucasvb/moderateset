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
}

/** Facts read from one Claude Code session file. */
export interface HistoryInfo {
  id: string
  cwd: string
  gitBranch?: string
  firstPrompt: string
  aiTitle?: string
  createdAt: string
  lastActiveAt: string
  messageCount: number
}

/** Merged view: user metadata plus facts read from Claude Code history. */
export interface Session extends Meta, Partial<Omit<HistoryInfo, 'id'>> {
  id: string
  historyMissing: boolean
  cwdExists: boolean
}

/** Exposed by the preload script as `window.api`. */
export interface Api {
  home: string
  historyDir: string
  listSessions(): Promise<Session[]>
  /** Called with the full list whenever history changes. Returns an unsubscribe function. */
  onSessions(cb: (sessions: Session[]) => void): () => void
  /** Merged into the store at once, written to disk shortly after. */
  updateMeta(id: string, patch: Partial<Meta>): Promise<void>
  /** New order of one group (pinned or not), top to bottom. */
  reorder(ids: string[]): Promise<void>
}
