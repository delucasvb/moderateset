// Terminal processes, keyed by terminal id: the session id for its Claude Code process,
// `<session id>:shell:<n>` for a plain shell in the session's folder.
import { spawn, type IPty } from 'node-pty'
import { shellQuote } from '../shared/resume'

const ptys = new Map<string, IPty>()

/** Matches a shell terminal id and captures its session id. */
export const SHELL_TERM = /^(.+):shell:\d+$/

// Set by a parent Claude Code session (e.g. when this app is started from one); would confuse the child.
// CLAUDE_CODE_CHILD_SESSION in particular turns off transcript saving, so the session wouldn't reach history.
const DROP_ENV = /^(ELECTRON_|CLAUDECODE$|CLAUDE_CODE_ENTRYPOINT$|CLAUDE_CODE_CHILD_SESSION$)/

function env(): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !DROP_ENV.test(k)) out[k] = v
  return { ...out, TERM: 'xterm-256color', COLORTERM: 'truecolor' }
}

export interface PtyEvents {
  data: (id: string, data: string) => void
  exit: (id: string, code: number) => void
}

/**
 * Start a terminal in cwd: Claude Code (`--resume <sessionId>`, or `--session-id <sessionId>` for a
 * session without history yet, optionally with an opening `prompt`), or an interactive login shell.
 * No-op if that terminal already runs. `sessionId` must be validated: it is part of a shell command.
 */
export function openPty(
  termId: string,
  sessionId: string,
  kind: 'claude' | 'new' | 'shell',
  cwd: string,
  cols: number,
  rows: number,
  on: PtyEvents,
  prompt?: string,
): void {
  if (ptys.has(termId)) return
  // Login (+ interactive) shell so PATH matches the user's terminal, even when launched from Finder.
  const shell = process.env.SHELL || '/bin/zsh'
  const opening = prompt ? ` ${shellQuote(prompt)}` : ''
  const claude = { claude: `--resume ${sessionId}`, new: `--session-id ${sessionId}${opening}`, shell: '' }[kind]
  const args = kind === 'shell' ? ['-l'] : ['-l', '-i', '-c', `exec claude ${claude}`]
  const p = spawn(shell, args, { name: 'xterm-256color', cwd, cols, rows, env: env() })
  ptys.set(termId, p)
  p.onData((d) => on.data(termId, d))
  p.onExit(({ exitCode }) => {
    if (ptys.get(termId) !== p) return // closed by us; a new one may already run
    ptys.delete(termId)
    on.exit(termId, exitCode)
  })
}

export const writePty = (id: string, data: string) => ptys.get(id)?.write(data)

export function resizePty(id: string, cols: number, rows: number) {
  if (cols > 0 && rows > 0) ptys.get(id)?.resize(Math.floor(cols), Math.floor(rows))
}

// Killed processes that haven't reported their exit yet.
const dying = new Set<Promise<void>>()

/** End the process. It stops counting as running at once. */
export function closePty(id: string) {
  const p = ptys.get(id)
  if (!p) return
  ptys.delete(id)
  const done = new Promise<void>((resolve) => p.onExit(() => resolve()))
  dying.add(done)
  void done.then(() => dying.delete(done))
  p.kill()
}

/** Whether the session's Claude Code process runs. Shells don't count. */
export const isRunning = (sessionId: string) => ptys.has(sessionId)

export function runningCounts() {
  const shells = [...ptys.keys()].filter((k) => SHELL_TERM.test(k)).length
  return { sessions: ptys.size - shells, shells }
}

/**
 * End every process and wait until they have exited (at most `timeoutMs`).
 * Exiting the app while node-pty still delivers exit events crashes it natively.
 */
export async function closeAll(timeoutMs = 2000): Promise<void> {
  ;[...ptys.keys()].forEach(closePty)
  await Promise.race([Promise.all(dying), new Promise((r) => setTimeout(r, timeoutMs))])
}
