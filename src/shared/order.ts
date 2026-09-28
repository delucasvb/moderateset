import type { Session } from './types'

const rank = (s: Session) => (s.order === undefined ? -Infinity : s.order)

/**
 * Pinned first. Inside each group: never-reordered sessions (no `order`) on top,
 * newest created first, then the rest by `order`.
 */
export const sortSessions = (list: Session[]): Session[] =>
  [...list].sort(
    (a, b) =>
      Number(b.pinned) - Number(a.pinned) ||
      rank(a) - rank(b) || // -Infinity - -Infinity is NaN, which falls through
      (b.createdAt ?? '').localeCompare(a.createdAt ?? ''),
  )
