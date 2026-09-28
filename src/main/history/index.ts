// The only module that knows Claude Code's undocumented .jsonl session format.
// Layout: <historyDir>/<encoded-cwd>/<session-id>.jsonl, one JSON object per line.
import { watch } from 'node:fs'
import { readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { HistoryInfo } from '../../shared/types'

// The id goes into a shell command unquoted, so only accept real UUIDs.
const SESSION_FILE = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/i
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
  uuid?: string
  message?: { id?: string; content?: unknown }
}

/** Text the user typed in this line, or undefined for meta lines, tool results and command wrappers. */
function typedText(o: Line): string | undefined {
  if (o.isMeta || (o.origin?.kind && o.origin.kind !== 'human')) return
  const c = o.message?.content
  const blocks: { type?: string; text?: unknown }[] =
    typeof c === 'string' ? [{ type: 'text', text: c }] : Array.isArray(c) ? c : []
  if (blocks.some((b) => b?.type === 'tool_result')) return
  const text = blocks
    .map((b) => (b?.type === 'text' && typeof b.text === 'string' ? b.text.trim() : ''))
    .filter((t) => t && !WRAPPER.test(t))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
  return text ? text.slice(0, MAX_PROMPT) : undefined
}

/** Parse one session file. Returns undefined for sessions without a typed prompt. */
export function parseSession(id: string, text: string): HistoryInfo | undefined {
  let cwd: string | undefined, gitBranch: string | undefined, firstPrompt: string | undefined, aiTitle: string | undefined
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
    if (o.isSidechain) continue
    const t = o.timestamp ? Date.parse(o.timestamp) : NaN
    if (t < min) min = t
    if (t > max) max = t
    // First cwd: the file lives under it, and `claude --resume` looks it up from there.
    cwd ??= o.cwd || undefined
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
    cwd,
    gitBranch: gitBranch && gitBranch !== 'HEAD' ? gitBranch : undefined,
    firstPrompt,
    aiTitle,
    createdAt: new Date(min).toISOString(),
    lastActiveAt: new Date(max).toISOString(),
    messageCount: prompts + replies.size,
  }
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
  } catch {
    // ponytail: missing folder is not watched; the settings dialog (milestone 5) re-watches after a change.
    return () => {}
  }
}
