// One live Claude Code process per session, each in a real login shell.
import { spawn, type IPty } from 'node-pty'

const ptys = new Map<string, IPty>()

// Set by a parent Claude Code session (e.g. when this app is started from one); would confuse the child.
const DROP_ENV = /^(ELECTRON_|CLAUDECODE$|CLAUDE_CODE_ENTRYPOINT$)/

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
 * Start `claude --resume <id>` in cwd. No-op if already running.
 * `id` must be a validated session id: it is part of a shell command.
 */
export function openPty(id: string, cwd: string, cols: number, rows: number, on: PtyEvents): void {
  if (ptys.has(id)) return
  // Login + interactive shell so PATH matches the user's terminal, even when launched from Finder.
  const shell = process.env.SHELL || '/bin/zsh'
  const p = spawn(shell, ['-l', '-i', '-c', `exec claude --resume ${id}`], { name: 'xterm-256color', cwd, cols, rows, env: env() })
  ptys.set(id, p)
  p.onData((d) => on.data(id, d))
  p.onExit(({ exitCode }) => {
    if (ptys.get(id) !== p) return // closed by us; a new one may already run
    ptys.delete(id)
    on.exit(id, exitCode)
  })
}

export const writePty = (id: string, data: string) => ptys.get(id)?.write(data)

export function resizePty(id: string, cols: number, rows: number) {
  if (cols > 0 && rows > 0) ptys.get(id)?.resize(Math.floor(cols), Math.floor(rows))
}

/** End the process. It stops counting as running at once. */
export function closePty(id: string) {
  const p = ptys.get(id)
  ptys.delete(id)
  p?.kill()
}

export const isRunning = (id: string) => ptys.has(id)
export const runningCount = () => ptys.size
export const closeAll = () => [...ptys.keys()].forEach(closePty)
