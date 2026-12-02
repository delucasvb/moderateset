// The only module that knows Claude Code's undocumented .jsonl session format.
// Layout: <historyDir>/<encoded-cwd>/<session-id>.jsonl, one JSON object per line.
import { existsSync, watch } from 'node:fs'
import { readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { HistoryInfo, TranscriptEntry } from '../../shared/types'

// The id goes into a shell command unquoted, so only accept real UUIDs.
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
const SESSION_FILE = new RegExp(`^(${UUID})\\.jsonl$`, 'i')
const SESSION_ID = new RegExp(`^${UUID}$`, 'i')
// Text Claude Code injects as a "user" message that the user did not type.
const WRAPPER = /^<(command-[a-z]+|local-command-[a-z]+|task-notification|system-reminder|bash-[a-z]+|user-memory-input)\b/
const MAX_PROMPT = 500

interface Line {
  type?: string
  isMeta?: boolean
  isSidechain?: boolean
  origin?: { kind?: string }
  timestamp?: string
  cwd?: string
  gitBranch?: string
  aiTitle?: string
  continuedInSessionId?: string
  uuid?: string
  message?: { id?: string; content?: unknown }
}

/** Text the user typed in this line, in full, or undefined for meta lines, tool results and command wrappers. */
function typedFull(o: Line): string | undefined {
  if (o.isMeta || (o.origin?.kind && o.origin.kind !== 'human')) return
  const blocks = contentBlocks(o)
  if (blocks.some((b) => b?.type === 'tool_result')) return
  return joinText(blocks.filter((b) => !(typeof b.text === 'string' && WRAPPER.test(b.text.trim()))))
}

/** Typed text on one line, capped: for titles and search. */
function typedText(o: Line): string | undefined {
  return typedFull(o)?.replace(/\s+/g, ' ').slice(0, MAX_PROMPT)
}

function contentBlocks(o: Line): { type?: string; text?: unknown }[] {
  const c = o.message?.content
  return typeof c === 'string' ? [{ type: 'text', text: c }] : Array.isArray(c) ? c : []
}

/** The text blocks only (no images, tool calls or thinking), joined by blank lines. */
function joinText(blocks: { type?: string; text?: unknown }[]): string | undefined {
  const text = blocks
    .map((b) => (b?.type === 'text' && typeof b.text === 'string' ? b.text.trim() : ''))
    .filter(Boolean)
    .join('\n\n')
  return text || undefined
}

/** Parse one session file. Returns undefined for sessions without a typed prompt. */
export function parseSession(id: string, text: string): HistoryInfo | undefined {
  let cwd: string | undefined, lastCwd: string | undefined, gitBranch: string | undefined, firstPrompt: string | undefined, aiTitle: string | undefined
  let continuedIn: string | undefined
  let min = Infinity, max = -Infinity, prompts = 0
  const replies = new Set<string>()

  for (const raw of text.split('\n')) {
    let o: Line
    try {
      o = JSON.parse(raw)
    } catch {
      continue // blank or half-written last line
    }
    if (!o || typeof o !== 'object') continue
    if (o.type === 'ai-title' && o.aiTitle) aiTitle = o.aiTitle
    // Claude Code copied this conversation into a new session (seen on resume) and carries on there.
    if (o.type === 'continued-in' && SESSION_ID.test(o.continuedInSessionId ?? '') && o.continuedInSessionId !== id) continuedIn = o.continuedInSessionId
    if (o.isSidechain) continue
    const t = o.timestamp ? Date.parse(o.timestamp) : NaN
    if (t < min) min = t
    if (t > max) max = t
    // First cwd: the file lives under it, and `claude --resume` looks it up from there.
    cwd ??= o.cwd || undefined
    // Last cwd: where Claude Code works now, e.g. a git worktree it moved into. Shells start there.
    if (o.cwd) lastCwd = o.cwd
    if (typeof o.gitBranch === 'string') gitBranch = o.gitBranch
    if (o.type === 'user') {
      const typed = typedText(o)
      if (typed) {
        prompts++
        firstPrompt ??= typed
      }
    } else if (o.type === 'assistant') {
      // One reply is split over several lines that share message.id.
      replies.add(o.message?.id ?? o.uuid ?? String(replies.size))
    }
  }

  if (!cwd || !firstPrompt || !isFinite(min)) return
  return {
    id,
    provider: 'claude',
    cwd,
    gitBranch: gitBranch && gitBranch !== 'HEAD' ? gitBranch : undefined,
    firstPrompt,
    aiTitle,
    createdAt: new Date(min).toISOString(),
    lastActiveAt: new Date(max).toISOString(),
    messageCount: prompts + replies.size,
    ...(lastCwd && lastCwd !== cwd && { lastCwd }),
    ...(continuedIn && { continuedIn }),
  }
}

/**
 * The conversation in one session file: your prompts and Claude's replies, in file order.
 * Tool calls, tool results, thinking and injected text are left out.
 */
export function parseTranscript(text: string): TranscriptEntry[] {
  const out: TranscriptEntry[] = []
  let lastReply: string | undefined // message.id of the reply the previous entry belongs to
  for (const raw of text.split('\n')) {
    let o: Line
    try {
      o = JSON.parse(raw)
    } catch {
      continue
    }
    if (!o || typeof o !== 'object' || o.isSidechain) continue
    if (o.type === 'user') {
      const t = typedFull(o)
      if (!t) continue
      out.push({ role: 'user', text: t, timestamp: o.timestamp })
      lastReply = undefined
    } else if (o.type === 'assistant') {
      const t = joinText(contentBlocks(o))
      if (!t) continue
      // One reply is split over several lines that share message.id: merge their text.
      const id = o.message?.id
      const prev = out.at(-1)
      if (id && id === lastReply && prev?.role === 'assistant') prev.text += '\n\n' + t
      else out.push({ role: 'assistant', text: t, timestamp: o.timestamp })
      lastReply = id
    }
  }
  return out
}

/** The transcript of one session, by id. Empty if the id isn't a session file under dir. */
export async function readTranscript(dir: string, id: string): Promise<TranscriptEntry[]> {
  if (!SESSION_FILE.test(`${id}.jsonl`)) return []
  for (const p of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    if (!p.isDirectory()) continue
    const text = await readFile(join(dir, p.name, `${id}.jsonl`), 'utf8').catch(() => undefined)
    if (text !== undefined) return parseTranscript(text)
  }
  return []
}

export type HistoryCache = Map<string, { mtimeMs: number; size: number; info?: HistoryInfo }>

/** Read all sessions under dir. Unchanged files (same mtime and size) come from cache. */
export async function scanHistory(dir: string, cache: HistoryCache = new Map()): Promise<HistoryInfo[]> {
  const byId = new Map<string, HistoryInfo>()
  const seen = new Set<string>()
  const projects = await readdir(dir, { withFileTypes: true }).catch(() => [])
  for (const p of projects) {
    if (!p.isDirectory()) continue
    const files = await readdir(join(dir, p.name)).catch(() => [])
    for (const f of files) {
      const id = SESSION_FILE.exec(f)?.[1]
      if (!id) continue
      const path = join(dir, p.name, f)
      try {
        const st = await stat(path)
        let hit = cache.get(path)
        if (!hit || hit.mtimeMs !== st.mtimeMs || hit.size !== st.size) {
          hit = { mtimeMs: st.mtimeMs, size: st.size, info: parseSession(id, await readFile(path, 'utf8')) }
          cache.set(path, hit)
        }
        seen.add(path)
        const prev = byId.get(id)
        if (hit.info && (!prev || hit.info.lastActiveAt > prev.lastActiveAt)) byId.set(id, hit.info)
      } catch {
        // file removed between readdir and read
      }
    }
  }
  for (const k of cache.keys()) if (!seen.has(k)) cache.delete(k)
  return [...byId.values()]
}

/** Call onChange (debounced) when anything under dir changes. Returns a stop function. */
export function watchHistory(dir: string, onChange: () => void, delayMs = 300): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const w = watch(dir, { recursive: true }, () => {
      clearTimeout(timer)
      timer = setTimeout(onChange, delayMs)
    })
    return () => {
      clearTimeout(timer)
      w.close()
    }
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') {
      // A first-ever CLI session creates the history folder after the app starts.
      let stop = () => {}
      const retry = setInterval(() => {
        if (!existsSync(dir)) return
        clearInterval(retry)
        stop = watchHistory(dir, onChange, delayMs)
        onChange()
      }, 1000)
      return () => {
        clearInterval(retry)
        stop()
      }
    }
    return () => {}
  }
}
