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
  tags: string[]
  status: Status
  pinned: boolean
  order?: number
  notes: string
  links: Link[]
}

/** Merged view: user metadata plus facts read from Claude Code history. */
export interface Session extends Meta {
  id: string
  historyMissing: boolean
  cwdExists: boolean
  cwd?: string
  gitBranch?: string
  firstPrompt?: string
  aiTitle?: string
  createdAt?: string
  lastActiveAt?: string
  messageCount?: number
}
