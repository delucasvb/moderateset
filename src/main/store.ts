// sessions.json: the user's own metadata, keyed by session id. Only edited fields are stored.
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { HistoryInfo, Meta, Session } from '../shared/types'
import { STATUSES } from '../shared/types'

export type MetaMap = Record<string, Partial<Meta>>

export const DEFAULT_META: Meta = { name: '', description: '', status: 'Parked', pinned: false, notes: '', links: [] }

/** Missing file → empty. Unreadable JSON is moved aside (never deleted) and we start empty. */
export async function loadMeta(file: string): Promise<MetaMap> {
  let text: string
  try {
    text = await readFile(file, 'utf8')
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return {}
    throw e
  }
  try {
    const data = JSON.parse(text)
    if (data && typeof data.sessions === 'object' && !Array.isArray(data.sessions))
      return Object.fromEntries(Object.entries(data.sessions).map(([id, m]) => [id, cleanPatch(m)]))
  } catch {
    // fall through
  }
  await rename(file, `${file}.corrupt-${Date.now()}`)
  return {}
}

/** Atomic: write a temp file next to the target, then rename over it. */
export async function saveMeta(file: string, sessions: MetaMap): Promise<void> {
  await mkdir(dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  await writeFile(tmp, JSON.stringify({ sessions }, null, 2) + '\n')
  await rename(tmp, file)
}

/** Keep only known fields with the right types. The renderer is not trusted to send clean data. */
export function cleanPatch(p: unknown): Partial<Meta> {
  const o = (p && typeof p === 'object' ? p : {}) as Record<string, unknown>
  const out: Partial<Meta> = {}
  for (const k of ['name', 'description', 'notes'] as const) if (typeof o[k] === 'string') out[k] = o[k]
  if (STATUSES.includes(o.status as Meta['status'])) out.status = o.status as Meta['status']
  if (typeof o.pinned === 'boolean') out.pinned = o.pinned
  if (typeof o.order === 'number' && isFinite(o.order)) out.order = o.order
  return out
}

/**
 * One list, sorted: pinned first; inside each group, sessions never reordered
 * (no `order`) on top, newest first, then the rest by `order`.
 */
export function merge(history: HistoryInfo[], meta: MetaMap, exists: (path: string) => boolean): Session[] {
  const out: Session[] = history.map((h) => ({ ...DEFAULT_META, ...meta[h.id], ...h, historyMissing: false, cwdExists: exists(h.cwd) }))
  const known = new Set(history.map((h) => h.id))
  for (const [id, m] of Object.entries(meta))
    if (!known.has(id)) out.push({ ...DEFAULT_META, ...m, id, historyMissing: true, cwdExists: false })

  const rank = (s: Session) => (s.order === undefined ? -Infinity : s.order)
  return out.sort(
    (a, b) =>
      Number(b.pinned) - Number(a.pinned) ||
      rank(a) - rank(b) ||
      (b.createdAt ?? '').localeCompare(a.createdAt ?? ''),
  )
}
