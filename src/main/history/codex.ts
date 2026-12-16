// Codex history is read-only. Keep its undocumented JSONL and SQLite formats confined to history/.
import { copyFileSync, existsSync, mkdtempSync, rmSync, statSync, unwatchFile, watchFile, type Stats } from 'node:fs'
import { readdir, readFile, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { HistoryInfo, TranscriptEntry } from '../../shared/types'
import { watchHistory, type HistoryCache } from './index'

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
const FILE = new RegExp(`^rollout-.*-(${UUID})\\.jsonl$`, 'i')
const ID = new RegExp(`^codex:(${UUID})$`, 'i')
const ORIGIN = new RegExp(`^moderateset-(${UUID})$`, 'i')

const DB_FILES = ['state_5.sqlite', 'thread_history_1.sqlite']
/**
 * Sealed Codex (snitcher) keeps its databases in this subfolder of the Codex home (CODEX_SQLITE_HOME in the
 * container), so the Mac's Codex and the container never write the same database: SQLite's locks and WAL index
 * don't work between the Mac and the podman VM.
 */
export const SEALED_DB_DIR = 'snitcher'
const dbDirs = (dir: string) => [dirname(dir), join(dirname(dir), SEALED_DB_DIR)]

/**
 * A copy of the sealed databases, made again when one of their files changed. The VM writes them: opening them here
 * would put the Mac's WAL index next to the VM's and could disturb its writer. A copy taken during a write may be
 * inconsistent: SQLite then skips the unfinished WAL frames, or reading fails and the next change copies again.
 */
const copies = new Map<string, { dir: string; key?: string }>()
function sealedCopy(dbDir: string): string | undefined {
  const files = DB_FILES.flatMap((f) => [f, `${f}-wal`])
  const stamps = files.map((f) => {
    try {
      const st = statSync(join(dbDir, f))
      return `${st.mtimeMs}:${st.size}`
    } catch {
      return ''
    }
  })
  if (!stamps[0] || !stamps[2]) return undefined
  const key = stamps.join('|')
  let copy = copies.get(dbDir)
  if (copy?.key === key) return copy.dir
  copy ??= { dir: mkdtempSync(join(tmpdir(), 'moderateset-codex-')) }
  copies.set(dbDir, copy)
  copy.key = undefined
  for (const f of files) {
    rmSync(join(copy.dir, f), { force: true })
    rmSync(join(copy.dir, f.replace(/-wal$/, '') + '-shm'), { force: true })
    if (existsSync(join(dbDir, f))) copyFileSync(join(dbDir, f), join(copy.dir, f))
  }
  copy.key = key
  return copy.dir
}
/** Read failed on a copy: copy again next time. */
const dropCopy = (dbDir: string) => {
  const copy = copies.get(dbDir)
  if (copy) copy.key = undefined
}

// shortcut: Codex's SQLite schema is private, update this reader if its versioned database names change.
/** Read the Codex databases in `dbDir` (the Mac's own), or a copy of them (sealed). */
function withDatabases<T>(dbDir: string, read: (state: DatabaseSync, history: DatabaseSync) => T): T | undefined {
  const sealed = dbDir.endsWith(`/${SEALED_DB_DIR}`)
  const at = sealed ? sealedCopy(dbDir) : dbDir
  if (!at) return
  const statePath = join(at, DB_FILES[0])
  const historyPath = join(at, DB_FILES[1])
  if (!existsSync(statePath) || !existsSync(historyPath)) return
  let state: DatabaseSync | undefined
  let history: DatabaseSync | undefined
  try {
    state = new DatabaseSync(statePath, { readOnly: true })
    if (!state.prepare('PRAGMA table_info(threads)').all().some((c) => c.name === 'history_mode')) return
    history = new DatabaseSync(historyPath, { readOnly: true })
    return read(state, history)
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ERR_SQLITE_ERROR') throw e
    if (sealed) return void dropCopy(dbDir)
    console.warn('Could not read Codex SQLite history; falling back to rollout files', e)
  } finally {
    history?.close()
    state?.close()
  }
}

function scanDatabase(dbDir: string, rollouts: ReadonlyMap<string, HistoryInfo>): HistoryInfo[] {
  return withDatabases(dbDir, (state, history) => {
    const counts = new Map(history.prepare(`
      SELECT thread_id, count(*) AS count FROM thread_items
      WHERE item_type IN ('userMessage', 'agentMessage') GROUP BY thread_id
    `).all().map((r) => [r.thread_id, Number(r.count)]))
    return state.prepare("SELECT * FROM threads WHERE history_mode = 'paginated'").all().flatMap((r): HistoryInfo[] => {
      const id = `codex:${r.id}`
      if (!ID.test(id) || typeof r.cwd !== 'string' || !r.cwd.startsWith('/')) return []
      if (typeof r.source !== 'string' || r.source === 'subagent' || r.source.startsWith('{')) return []
      const firstPrompt = typeof r.first_user_message === 'string' ? r.first_user_message.replace(/\s+/g, ' ').slice(0, 500) : ''
      const rollout = rollouts.get(id)
      const launch = typeof r.originator === 'string' ? ORIGIN.exec(r.originator)?.[1] : undefined
      // Only the rollout records fork ancestry. Use its launch alias when available.
      const startedAs = rollout ? rollout.startedAs : launch && `codex:${launch}`
      if (!firstPrompt && !startedAs && !rollout) return []
      const created = Number(r.created_at_ms ?? Number(r.created_at) * 1000)
      const updated = Number(r.updated_at_ms ?? Number(r.updated_at) * 1000)
      if (!Number.isFinite(new Date(created).getTime()) || !Number.isFinite(new Date(updated).getTime())) return []
      return [{
        id, provider: 'codex', cwd: r.cwd, firstPrompt,
        aiTitle: typeof r.name === 'string' && r.name || typeof r.title === 'string' && r.title || undefined,
        gitBranch: typeof r.git_branch === 'string' && r.git_branch !== 'HEAD' ? r.git_branch : undefined,
        createdAt: new Date(created).toISOString(), lastActiveAt: new Date(updated).toISOString(),
        messageCount: counts.get(r.id) ?? 0,
        ...(startedAs && { startedAs }),
        ...(rollout?.forkedFrom && { forkedFrom: rollout.forkedFrom }),
      }]
    })
  }) ?? []
}

function readDatabaseTranscript(dbDir: string, id: string): TranscriptEntry[] | undefined {
  return withDatabases(dbDir, (state, history) => {
    if (!state.prepare("SELECT 1 FROM threads WHERE id = ? AND history_mode = 'paginated'").get(id.slice(6))) return
    return history.prepare(`
      SELECT item_json, created_at_ms FROM thread_items
      WHERE thread_id = ? AND item_type IN ('userMessage', 'agentMessage') ORDER BY rollout_ordinal
    `).all(id.slice(6)).flatMap((r): TranscriptEntry[] => {
      let item
      try { item = JSON.parse(String(r.item_json)) } catch { return [] }
      if (!item || typeof item !== 'object') return []
      const text = item.type === 'agentMessage' ? item.text : item.type === 'userMessage' && Array.isArray(item.content)
        ? item.content.filter((b: { type?: string; text?: unknown } | null) => b?.type === 'text' && typeof b.text === 'string').map((b: { text: string }) => b.text).join('\n\n') : undefined
      if (typeof text !== 'string' || !text.trim()) return []
      const date = new Date(Number(r.created_at_ms))
      return [{ role: item.type === 'userMessage' ? 'user' : 'assistant', text,
        ...(Number(r.created_at_ms) > 0 && Number.isFinite(date.getTime()) && { timestamp: date.toISOString() }),
      }]
    })
  })
}

/** JSONL files and SQLite/WAL commits both change the visible history. */
export function watchCodexHistory(dir: string, onChange: () => void): () => void {
  const stop = watchHistory(dir, onChange)
  let timer: ReturnType<typeof setTimeout> | undefined
  const changed = (current: Stats, previous: Stats) => {
    if (current.mtimeMs === previous.mtimeMs && current.size === previous.size) return
    clearTimeout(timer)
    timer = setTimeout(onChange, 300)
  }
  const paths = dbDirs(dir).flatMap((d) => DB_FILES.flatMap((f) => [join(d, f), join(d, f + '-wal')]))
  // watchFile also notices databases created after startup, without watching all of CODEX_HOME recursively.
  for (const path of paths) watchFile(path, { interval: 1000 }, changed)
  return () => {
    stop()
    clearTimeout(timer)
    for (const path of paths) unwatchFile(path, changed)
  }
}

interface RecordLine {
  type?: string
  timestamp?: string
  payload?: {
    id?: string
    cwd?: string
    timestamp?: string
    originator?: string
    forked_from_id?: string
    source?: unknown
    git?: { branch?: string }
    type?: string
    message?: string
    turn_id?: string
    item?: { type?: string; id?: string; content?: { type?: string; text?: string }[] }
    role?: string
    content?: { type?: string; text?: string }[]
  }
}

function records(text: string): RecordLine[] {
  return text.split('\n').flatMap((line) => {
    try {
      const o = JSON.parse(line)
      return o && typeof o === 'object' && o.payload && typeof o.payload === 'object' ? [o] : []
    } catch {
      return [] // blank or partially written last line
    }
  })
}

function transcript(lines: RecordLine[]): TranscriptEntry[] {
  // User events omit injected developer/environment text also stored as response_item.
  const completedTurns = new Set(lines.filter((o) => o.type === 'event_msg' && o.payload?.type === 'item_completed' && o.payload.item?.type === 'UserMessage').map((o) => o.payload!.turn_id).filter(Boolean))
  const userIds = new Set<string>()
  return lines.flatMap((o): TranscriptEntry[] => {
    const p = o.payload!
    if (o.type === 'event_msg' && p.type === 'user_message' && !completedTurns.has(p.turn_id) && typeof p.message === 'string' && p.message.trim())
      return [{ role: 'user', text: p.message, timestamp: o.timestamp }]
    if (o.type === 'event_msg' && p.type === 'item_completed' && p.item?.type === 'UserMessage') {
      const item = p.item
      if (!Array.isArray(item.content) || (item.id && userIds.has(item.id))) return []
      const text = item.content.filter((b) => b?.type === 'text' && typeof b.text === 'string').map((b) => b.text).join('\n\n')
      if (!text.trim()) return []
      if (item.id) userIds.add(item.id)
      return [{ role: 'user', text, timestamp: o.timestamp }]
    }
    if (o.type !== 'response_item' || p.type !== 'message' || p.role !== 'assistant' || !Array.isArray(p.content)) return []
    const text = p.content.filter((b) => b?.type === 'output_text' && typeof b.text === 'string').map((b) => b.text).join('\n\n')
    return text.trim() ? [{ role: 'assistant', text, timestamp: o.timestamp }] : []
  })
}

export const parseCodexTranscript = (text: string): TranscriptEntry[] => transcript(records(text))

export function parseCodexSession(id: string, text: string): HistoryInfo | undefined {
  const lines = records(text)
  const meta = lines.find((o) => o.type === 'session_meta')?.payload
  if (!ID.test(id) || meta?.id !== id.slice(6) || typeof meta.cwd !== 'string' || !meta.cwd.startsWith('/')) return
  if (meta.source === 'subagent' || (typeof meta.source === 'object' && meta.source !== null && 'subagent' in meta.source)) return
  const entries = transcript(lines)
  const firstPrompt = entries.find((e) => e.role === 'user')?.text.replace(/\s+/g, ' ').slice(0, 500)
  const fork = typeof meta.forked_from_id === 'string' && ID.test(`codex:${meta.forked_from_id}`)
  // Codex copies the originator to forks, but it belongs to the original launch.
  const startedAs = !fork && typeof meta.originator === 'string' ? ORIGIN.exec(meta.originator)?.[1] : undefined
  // Include app launches and forks before their first prompt.
  if (!firstPrompt && !startedAs && !fork) return
  const timestamps = [meta.timestamp, ...lines.map((o) => o.timestamp)].map((t) => typeof t === 'string' ? Date.parse(t) : NaN).filter(Number.isFinite)
  if (!timestamps.length) return
  const branch = meta.git?.branch
  return {
    id, provider: 'codex', cwd: meta.cwd,
    firstPrompt: firstPrompt ?? '',
    gitBranch: typeof branch === 'string' && branch !== 'HEAD' ? branch : undefined,
    createdAt: new Date(timestamps.reduce((a, b) => Math.min(a, b))).toISOString(),
    lastActiveAt: new Date(timestamps.reduce((a, b) => Math.max(a, b))).toISOString(),
    messageCount: entries.length,
    ...(startedAs && { startedAs: `codex:${startedAs}` }),
    ...(fork && { forkedFrom: `codex:${meta.forked_from_id}` }),
  }
}

async function files(dir: string): Promise<{ path: string; id: string }[]> {
  const out: { path: string; id: string }[] = []
  for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...await files(path))
    else if (entry.isFile()) {
      const id = FILE.exec(entry.name)?.[1]
      if (id) out.push({ path, id: `codex:${id}` })
    }
  }
  return out
}

export async function scanCodexHistory(dir: string, cache: HistoryCache = new Map()): Promise<HistoryInfo[]> {
  const byId = new Map<string, HistoryInfo>()
  const seen = new Set<string>()
  for (const { path, id } of await files(dir)) {
    try {
      const st = await stat(path)
      let hit = cache.get(path)
      if (!hit || hit.mtimeMs !== st.mtimeMs || hit.size !== st.size) {
        hit = { mtimeMs: st.mtimeMs, size: st.size, info: parseCodexSession(id, await readFile(path, 'utf8')) }
        cache.set(path, hit)
      }
      seen.add(path)
      const prev = byId.get(id)
      if (hit.info && (!prev || hit.info.lastActiveAt > prev.lastActiveAt)) byId.set(id, hit.info)
    } catch {
      // A session may disappear during a scan.
    }
  }
  for (const path of cache.keys()) if (!seen.has(path)) cache.delete(path)
  // A remaining rollout can be an old snapshot of a migrated conversation: SQLite wins. Then the newest of the
  // Mac's and the sealed databases (a session is in one of them only, unless its sealed setting changed).
  const fromDb = new Map<string, HistoryInfo>()
  for (const session of dbDirs(dir).flatMap((d) => scanDatabase(d, byId))) {
    const prev = fromDb.get(session.id)
    if (!prev || session.lastActiveAt > prev.lastActiveAt) fromDb.set(session.id, session)
  }
  for (const session of fromDb.values()) byId.set(session.id, session)
  // Without rollouts, the oldest thread with a shared marker is the original launch.
  const launches = new Map<string, HistoryInfo>()
  for (const session of byId.values()) {
    if (!session.startedAs) continue
    const owner = launches.get(session.startedAs)
    if (!owner || session.createdAt < owner.createdAt || (session.createdAt === owner.createdAt && session.id < owner.id))
      launches.set(session.startedAs, session)
  }
  return [...byId.values()].map((session) => session.startedAs && launches.get(session.startedAs) !== session
    ? { ...session, startedAs: undefined }
    : session)
}

export async function readCodexTranscript(dir: string, id: string): Promise<TranscriptEntry[]> {
  if (!ID.test(id)) return []
  for (const dbDir of dbDirs(dir)) {
    const stored = readDatabaseTranscript(dbDir, id)
    if (stored !== undefined) return stored
  }
  for (const file of await files(dir)) {
    if (file.id !== id) continue
    const text = await readFile(file.path, 'utf8').catch(() => undefined)
    if (text !== undefined) return parseCodexTranscript(text)
  }
  return []
}
