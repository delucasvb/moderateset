import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile, readdir, realpath } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import type { HistoryInfo, TranscriptEntry } from '../../shared/types'
import { loginShell } from '../platform'

const UUID = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i
export const vibeHome = (home: string) => resolve(process.env.VIBE_HOME || join(home, '.vibe'))
export const vibeTerminalKey = (id: string) => `moderateset-${id}`

async function json(path: string) {
  try { return JSON.parse(await readFile(path, 'utf8')) } catch { return undefined }
}

function iso(value: unknown): string | undefined {
  const date = new Date(typeof value === 'string' || typeof value === 'number' ? value : NaN)
  return Number.isFinite(date.getTime()) ? date.toISOString() : undefined
}

/** Match only this terminal's new session, even when two Vibe sessions start in the same folder. */
async function launchId(dir: string, id: string, cwd: string) {
  const canonical = await realpath(cwd).catch(() => cwd)
  const key = createHash('sha256').update(`${vibeTerminalKey(id)}\0${canonical}`).digest('hex')
  const pointed = (await readFile(join(dir, 'continue-pointers', key), 'utf8').catch(() => '')).trim()
  return UUID.test(pointed) ? pointed : undefined
}

/** Vibe 3 stores one unified session directory per UUID. The summary supplies the search preview. */
// shortcut: the catalog and terminal pointers use Vibe 3's private disk layout, use its public API if that layout changes.
export async function scanVibeHistory(dir: string, pending: ReadonlyMap<string, string> = new Map()): Promise<HistoryInfo[]> {
  const aliases = new Map(await Promise.all([...pending].map(async ([id, cwd]) => [await launchId(dir, id, cwd), id] as const)))
  const root = join(dir, 'unified')
  const folders = (await readdir(root, { withFileTypes: true }).catch(() => [])).filter((entry) => entry.isDirectory() && UUID.test(entry.name))
  const sessions: HistoryInfo[] = []
  for (const { name } of folders) {
    const meta = await json(join(root, name, 'meta.json'))
    if (meta?.session_id !== name || meta.parent_session_id) continue
    const summary = await json(join(root, name, 'listing-summary.json'))
    const session = summary?.entry?.session?.id === name ? summary.entry.session : undefined
    const cwd = meta.environment?.working_directory
    const createdAt = iso(session?.createdAt) ?? iso(meta.start_time)
    if (typeof cwd !== 'string' || !isAbsolute(cwd) || !createdAt) continue
    const startedAs = aliases.get(name)
    sessions.push({
      id: `vibe:${name}`, provider: 'vibe', cwd, createdAt,
      lastActiveAt: iso(session?.updatedAt) ?? iso(meta.end_time) ?? createdAt,
      firstPrompt: typeof session?.preview === 'string' ? session.preview.replace(/\s+/g, ' ').slice(0, 500) : '',
      aiTitle: typeof meta.title === 'string' ? meta.title : undefined,
      gitBranch: typeof meta.git_branch === 'string' ? meta.git_branch : undefined,
      ...(startedAs && { startedAs }),
    })
  }
  return sessions
}

/** Use Vibe's protocol for transcripts, which can span checkpoints and a live journal. */
export async function readVibeTranscript(id: string): Promise<TranscriptEntry[]> {
  const sessionId = id.slice(5)
  if (!id.startsWith('vibe:') || !UUID.test(sessionId)) return []
  const login = loginShell('exec vibe-app-server')
  const local = join(homedir(), '.local', 'bin', 'vibe-app-server')
  const env = { ...process.env, ...login.env }
  const child = existsSync(local)
    ? spawn(local, [], { stdio: ['pipe', 'pipe', 'ignore'], env })
    : spawn(login.file, login.args, { stdio: ['pipe', 'pipe', 'ignore'], env })
  const lines = createInterface({ input: child.stdout })
  const abort = () => { lines.close(); child.kill() }
  child.on('error', abort)
  child.stdin.on('error', abort)
  const timeout = setTimeout(abort, 10_000)
  const send = (method: string, params: object, id?: number) => {
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params, ...(id !== undefined && { id }) }) + '\n')
  }
  const out: TranscriptEntry[] = []
  let request = 1
  let cursor: string | undefined
  try {
    send('initialize', { clientInfo: { name: 'Moderateset', version: '1' } }, request)
    for await (const line of lines) {
      let response
      try { response = JSON.parse(line) } catch { continue }
      if (response?.id !== request) continue
      if (!response.result) break
      if (request === 1) send('initialized', {})
      else {
        if (!Array.isArray(response.result.items)) break
        for (const entry of response.result.items) {
          if (entry?.type !== 'message' || (entry.role !== 'user' && entry.role !== 'assistant') || !Array.isArray(entry.content)) continue
          const text = entry.content.flatMap((part: { type?: string; text?: unknown } | null) =>
            part?.type === 'text' && typeof part.text === 'string' ? [part.text] : []).join('\n\n')
          if (text.trim()) out.push({ role: entry.role, text, timestamp: iso(entry.createdAt) })
        }
        const next = response.result.nextCursor
        if (typeof next !== 'string' || !next || next === cursor) break
        cursor = next
      }
      send('session/history/list', { sessionId, page: { direction: 'forward', limit: 200, cursor } }, ++request)
    }
    return out
  } finally {
    clearTimeout(timeout)
    abort()
  }
}
