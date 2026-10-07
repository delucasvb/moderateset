// sessions.json: the user's own metadata, keyed by session id. Only edited fields are stored.
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, resolve, sep } from 'node:path'
import type { HistoryInfo, Meta, OpenTab, QuickStart, Session, Settings } from '../shared/types'
import { STATUSES } from '../shared/types'
import { sortSessions } from '../shared/order'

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

/** Atomic: write a temp file next to the target, then rename over it. Callers serialise writes per file. */
export async function writeJsonAtomic(file: string, data: unknown): Promise<void> {
  await mkdir(dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  await writeFile(tmp, JSON.stringify(data, null, 2) + '\n')
  await rename(tmp, file)
}

export const saveMeta = (file: string, sessions: MetaMap) => writeJsonAtomic(file, { sessions })

const inside = (p: string, dir: string) => p === dir || p.startsWith(dir + sep)

/**
 * Keep known settings with sane values; anything else falls back to `defaults`.
 * `readOnlyDir` (Claude Code's own folder) may never hold our metadata file.
 */
export function cleanSettings(p: unknown, defaults: Settings, readOnlyDir: string): Settings {
  const o = (p && typeof p === 'object' ? p : {}) as Record<string, unknown>
  const str = (k: 'historyDir' | 'metaFile' | 'terminalFont') => (typeof o[k] === 'string' && o[k].trim() ? o[k].trim() : defaults[k])
  const path = (k: 'historyDir' | 'metaFile') => (isAbsolute(str(k)) ? resolve(str(k)) : defaults[k])
  const metaFile = path('metaFile')
  const size = typeof o.terminalFontSize === 'number' ? Math.round(o.terminalFontSize) : NaN
  return {
    historyDir: path('historyDir'),
    metaFile: metaFile.endsWith('.json') && !inside(metaFile, resolve(readOnlyDir)) ? metaFile : defaults.metaFile,
    terminalFont: str('terminalFont'),
    terminalFontSize: size >= 8 && size <= 32 ? size : defaults.terminalFontSize,
    hideDone: typeof o.hideDone === 'boolean' ? o.hideDone : defaults.hideDone,
    askDoneOnClose: typeof o.askDoneOnClose === 'boolean' ? o.askDoneOnClose : defaults.askDoneOnClose,
    quickStarts: Array.isArray(o.quickStarts) ? o.quickStarts.flatMap(cleanQuickStart).slice(0, 30) : defaults.quickStarts,
    openTabs: cleanOpenTabs(o.openTabs),
    activeTab: typeof o.activeTab === 'string' ? o.activeTab : undefined,
  }
}

/** Settings after a change from the dialog. Open tabs have their own channel, so a patch never touches them. */
export function patchSettings(current: Settings, patch: unknown, defaults: Settings, readOnlyDir: string): Settings {
  const { openTabs, activeTab } = current
  return cleanSettings({ ...current, ...(patch && typeof patch === 'object' ? patch : {}), openTabs, activeTab }, defaults, readOnlyDir)
}

export function cleanOpenTabs(t: unknown): OpenTab[] {
  if (!Array.isArray(t)) return []
  return t.slice(0, 100).flatMap((x: unknown) => {
    const o = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>
    if (typeof o.id !== 'string') return []
    const shells = typeof o.shells === 'number' ? Math.max(0, Math.min(20, Math.floor(o.shells))) : 0
    return [{ id: o.id, claude: o.claude === true, shells, panelOpen: o.panelOpen !== false }]
  })
}

function cleanQuickStart(q: unknown): QuickStart[] {
  const o = (q && typeof q === 'object' ? q : {}) as Record<string, unknown>
  const str = (k: string, max: number) => (typeof o[k] === 'string' ? (o[k] as string).slice(0, max) : '')
  const folder = str('folder', 1000).trim()
  if (!folder.startsWith('/') && !folder.startsWith('~')) return []
  return [{ id: str('id', 64) || Math.random().toString(36).slice(2), name: str('name', 80).trim() || folder, prompt: str('prompt', 20000), folder }]
}

/** Missing or unreadable file → defaults. Settings are easy to redo, so no backup. */
export async function loadSettings(file: string, defaults: Settings, readOnlyDir: string): Promise<Settings> {
  try {
    return cleanSettings(JSON.parse(await readFile(file, 'utf8')), defaults, readOnlyDir)
  } catch {
    return defaults
  }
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

/** A session started from the app that has no history yet (Claude Code writes it on the first prompt). */
export interface NewSession {
  id: string
  cwd: string
  createdAt: string
  /** Opening prompt typed in the app, if any. Shown as the title until history arrives. */
  firstPrompt?: string
}

/** Merge history, new sessions and user metadata; sorted, see sortSessions. */
export function merge(history: HistoryInfo[], meta: MetaMap, exists: (path: string) => boolean, fresh: NewSession[] = []): Session[] {
  const out: Session[] = history.map((h) => ({ ...DEFAULT_META, ...meta[h.id], ...h, historyMissing: false, cwdExists: exists(h.cwd) }))
  const known = new Set(history.map((h) => h.id))
  for (const n of fresh) {
    if (known.has(n.id)) continue // history arrived: the real record wins
    out.push({ ...DEFAULT_META, ...meta[n.id], ...n, lastActiveAt: n.createdAt, isNew: true, historyMissing: false, cwdExists: exists(n.cwd) })
    known.add(n.id)
  }
  for (const [id, m] of Object.entries(meta))
    if (!known.has(id)) out.push({ ...DEFAULT_META, ...m, id, historyMissing: true, cwdExists: false })
  return sortSessions(out)
}
