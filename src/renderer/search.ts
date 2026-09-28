import MiniSearch from 'minisearch'
import type { Session } from '../shared/types'

const FIELDS = ['name', 'aiTitle', 'description', 'notes', 'firstPrompt', 'cwd'] as const

/** Build an index over sessions. `home` is stripped from paths so "Users" doesn't match everything. */
export function buildSearch(sessions: Session[], home = '') {
  const ms = new MiniSearch<Session>({
    fields: [...FIELDS],
    extractField: (s, f) => {
      const v = s[f as keyof Session]
      if (f === 'cwd' && home && typeof v === 'string' && v.startsWith(home)) return v.slice(home.length)
      return typeof v === 'string' ? v : f === 'id' ? s.id : ''
    },
    searchOptions: {
      boost: { name: 3, aiTitle: 3, description: 2 },
      prefix: true,
      fuzzy: 0.2,
      combineWith: 'AND',
    },
  })
  ms.addAll(sessions)
  /** Matching ids, best first. */
  return (query: string): string[] => ms.search(query).map((r) => r.id as string)
}
