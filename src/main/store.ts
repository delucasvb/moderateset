// sessions.json: the user's own metadata, keyed by session id. Only edited fields are stored.
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, resolve, sep } from 'node:path'
import { isProvider, sessionProvider, STATUSES, type HistoryInfo, type Meta, type OpenTab, type Provider, type QuickStart, type Session, type Settings } from '../shared/types'
import { sortSessions } from '../shared/order'
import { cleanCodexOptions } from '../shared/codex'
import { cleanSetup } from '../shared/review'
import { vibeHome } from './history/vibe'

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
  const str = (k: 'historyDir' | 'codexHistoryDir' | 'codexCommand' | 'metaFile' | 'terminalFont') => (typeof o[k] === 'string' && o[k].trim() ? o[k].trim() : defaults[k])
  const path = (k: 'historyDir' | 'codexHistoryDir' | 'metaFile') => (isAbsolute(str(k)) ? resolve(str(k)) : defaults[k])
  const metaFile = path('metaFile')
  const protectedDirs = [readOnlyDir, resolve(readOnlyDir, '../.codex'), resolve(readOnlyDir, '../.vibe'),
    vibeHome(dirname(readOnlyDir)), path('historyDir'), path('codexHistoryDir')]
  const size = typeof o.terminalFontSize === 'number' ? Math.round(o.terminalFontSize) : NaN
  return {
    historyDir: path('historyDir'),
    codexHistoryDir: path('codexHistoryDir'),
    codexCommand: /[\r\n\0]/.test(str('codexCommand')) ? defaults.codexCommand : str('codexCommand'),
    defaultProvider: isProvider(o.defaultProvider) ? o.defaultProvider : defaults.defaultProvider,
    metaFile: metaFile.endsWith('.json') && !protectedDirs.some((dir) => inside(metaFile, resolve(dir))) ? metaFile : defaults.metaFile,
    terminalFont: str('terminalFont'),
    terminalFontSize: size >= 8 && size <= 32 ? size : defaults.terminalFontSize,
    hideDone: typeof o.hideDone === 'boolean' ? o.hideDone : defaults.hideDone,
    askDoneOnClose: typeof o.askDoneOnClose === 'boolean' ? o.askDoneOnClose : defaults.askDoneOnClose,
    quickStarts: Array.isArray(o.quickStarts) ? o.quickStarts.flatMap(cleanQuickStart).slice(0, 30) : defaults.quickStarts,
    openTabs: cleanOpenTabs(o.openTabs),
    activeTab: typeof o.activeTab === 'string' ? o.activeTab : undefined,
    sealedByDefault: typeof o.sealedByDefault === 'boolean' ? o.sealedByDefault : defaults.sealedByDefault,
    ...(o.snitcherDir === null || (typeof o.snitcherDir === 'string' && isAbsolute(o.snitcherDir)) ? { snitcherDir: o.snitcherDir } : {}),
    ...(typeof o.snitcherCheckedAt === 'string' ? { snitcherCheckedAt: o.snitcherCheckedAt } : {}),
    ...(typeof o.snitcherInstalled === 'string' ? { snitcherInstalled: o.snitcherInstalled } : {}),
    ...(typeof o.snitcherToken === 'string' ? { snitcherToken: o.snitcherToken } : {}),
    ...(typeof o.snitcherTokenSavedAt === 'string' ? { snitcherTokenSavedAt: o.snitcherTokenSavedAt } : {}),
  }
}

/** Settings after a change from the dialog. Open tabs and snitcher's state are kept by main, so a patch never touches them. */
export function patchSettings(current: Settings, patch: unknown, defaults: Settings, readOnlyDir: string): Settings {
  const { openTabs, activeTab, snitcherDir, snitcherCheckedAt, snitcherInstalled, snitcherToken, snitcherTokenSavedAt } = current
  const kept = { openTabs, activeTab, snitcherDir, snitcherCheckedAt, snitcherInstalled, snitcherToken, snitcherTokenSavedAt }
  return cleanSettings({ ...current, ...(patch && typeof patch === 'object' ? patch : {}), ...kept }, defaults, readOnlyDir)
}

export function cleanOpenTabs(t: unknown): OpenTab[] {
  if (!Array.isArray(t)) return []
  return t.slice(0, 100).flatMap((x: unknown) => {
    const o = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>
    if (typeof o.id !== 'string') return []
    const shells = typeof o.shells === 'number' ? Math.max(0, Math.min(20, Math.floor(o.shells))) : 0
    return [{ id: o.id, claude: o.claude === true, shells, panelOpen: o.panelOpen !== false, group: o.group === 1 ? 1 : 0, active: o.active === true }]
  })
}

function cleanQuickStart(q: unknown): QuickStart[] {
  const o = (q && typeof q === 'object' ? q : {}) as Record<string, unknown>
  const str = (k: string, max: number) => (typeof o[k] === 'string' ? (o[k] as string).slice(0, max) : '')
  const folder = str('folder', 1000).trim()
  if (!folder.startsWith('/') && !folder.startsWith('~')) return []
  const codex = o.provider === 'codex' ? cleanCodexOptions(o.codex) : undefined
  const provider = isProvider(o.provider) && o.provider !== 'claude' ? o.provider : undefined
  const out: QuickStart = { id: str('id', 64) || Math.random().toString(36).slice(2), name: str('name', 80).trim() || folder, prompt: str('prompt', 20000), folder, ...(provider && { provider }), ...(codex && { codex }) }
  if (provider === 'vibe') return [{ ...out, sealed: false }]
  return [typeof o.sealed === 'boolean' ? { ...out, sealed: o.sealed } : out]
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
  if (typeof o.sealed === 'boolean') out.sealed = o.sealed
  const review = o.review === undefined ? undefined : cleanSetup(o.review)
  if (review) out.review = review
  if (typeof o.order === 'number' && isFinite(o.order)) out.order = o.order
  return out
}

/** A session started from the app that has no history yet (Claude Code writes it on the first prompt). */
export interface NewSession {
  id: string
  provider: Provider
  cwd: string
  createdAt: string
  /** Opening prompt typed in the app, if any. Shown as the title until history arrives. */
  firstPrompt?: string
}

/** Old session id → the session Claude Code continued it in, when that one is in history. */
export function continuations(history: HistoryInfo[]): Map<string, string> {
  const known = new Set(history.map((h) => h.id))
  return new Map(history.flatMap((h) => [
    ...(h.continuedIn && known.has(h.continuedIn) ? [[h.id, h.continuedIn] as const] : []),
    ...(h.startedAs && h.startedAs !== h.id ? [[h.startedAs, h.id] as const] : []),
  ]))
}

/** The newest session of a conversation: follow continuations to the end (a cycle stops where it closes). */
export function latestOf(id: string, next: Map<string, string>): string {
  const seen = new Set([id])
  while (next.has(id) && !seen.has(next.get(id)!)) seen.add((id = next.get(id)!))
  return id
}

/**
 * Move the metadata of continued sessions to the newest one: your name, status, pin and notes follow the conversation.
 * What the newest one already has wins. Returns whether anything moved.
 */
export function carryMeta(meta: MetaMap, next: Map<string, string>): boolean {
  let moved = false
  for (const old of next.keys()) {
    const to = latestOf(old, next)
    if (!meta[old] || to === old) continue
    meta[to] = { ...meta[old], ...meta[to] }
    delete meta[old]
    moved = true
  }
  return moved
}

/** Merge history, new sessions and user metadata; sorted, see sortSessions. Continued sessions show as their newest one. */
export function merge(history: HistoryInfo[], meta: MetaMap, exists: (path: string) => boolean, fresh: NewSession[] = []): Session[] {
  const next = continuations(history)
  const from = new Map<string, string[]>()
  for (const old of next.keys()) {
    const to = latestOf(old, next)
    if (to !== old) from.set(to, [...(from.get(to) ?? []), old])
  }
  const out: Session[] = history
    .filter((h) => latestOf(h.id, next) === h.id)
    .map((h) => ({ ...DEFAULT_META, ...meta[h.id], ...h, ...(from.has(h.id) && { continuedFrom: from.get(h.id) }), historyMissing: false, cwdExists: exists(h.cwd) }))
  const known = new Set([...history.map((h) => h.id), ...next.keys()])
  for (const n of fresh) {
    if (known.has(n.id)) continue // history arrived: the real record wins
    out.push({ ...DEFAULT_META, ...meta[n.id], ...n, lastActiveAt: n.createdAt, isNew: true, historyMissing: false, cwdExists: exists(n.cwd) })
    known.add(n.id)
  }
  for (const [id, m] of Object.entries(meta))
    if (!known.has(id)) out.push({ ...DEFAULT_META, ...m, id, provider: sessionProvider(id), historyMissing: true, cwdExists: false })
  return sortSessions(out)
}
