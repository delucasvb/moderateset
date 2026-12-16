// Terminal processes, keyed by terminal id: the session id for its Claude Code process,
// `<session id>:shell:<n>` for a plain shell in the session's folder. A terminal keeps its id for life,
// even when Claude Code continues the conversation under a new session id (see followSession).
import { opendirSync } from 'node:fs'
import { spawn, type IPty } from 'node-pty'
import { basename } from 'node:path'
import { stripVTControlCharacters } from 'node:util'
import { sessionCommand, shellQuote } from '../shared/resume'
import { sessionProvider, type CodexOptions } from '../shared/types'
import { vibeTerminalKey } from './history/vibe'
import type { Sealed, Terminal } from './snitcher'
import { loginShell, USER_SHELL } from './platform'

const ptys = new Map<string, IPty>()
/** Session each Claude Code terminal runs. */
const sessionOf = new Map<string, string>()
/** When each terminal last printed something. */
const lastOutput = new Map<string, number>()
/** Claude Code terminals that run sealed with snitcher. */
const sealed = new Set<string>()
/** Sealed terminals waiting for their checks (podman machine, install), with their latest size. Closing one cancels its start. */
const waiting = new Map<string, { cols: number; rows: number }>()
/** Commands a waiting terminal runs for its checks (e.g. `claude setup-token`). They get its input. */
const helpers = new Map<string, IPty>()

/** Matches a shell terminal id and captures its session id. */
export const SHELL_TERM = /^(.+):shell:\d+$/

// Set by a parent Claude Code session (e.g. when this app is started from one); would confuse the child.
// CLAUDE_CODE_CHILD_SESSION in particular turns off transcript saving, so the session wouldn't reach history.
const DROP_ENV = /^(ELECTRON_|CLAUDECODE$|CLAUDE_CODE_ENTRYPOINT$|CLAUDE_CODE_CHILD_SESSION$|CODEX_THREAD_ID$|CODEX_INTERNAL_ORIGINATOR_OVERRIDE$|VIBE_TERMINAL_KEY$)/

function env(): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !DROP_ENV.test(k)) out[k] = v
  return { ...out, TERM: 'xterm-256color', COLORTERM: 'truecolor' }
}

export interface PtyEvents {
  data: (id: string, data: string) => void
  exit: (id: string, code: number) => void
  forkStarted?: (id: string, sessionId: string) => void
  forkCreated?: (id: string, sessionId: string) => void
}

/**
 * Start a terminal in cwd: Claude Code (`--resume <sessionId>`, or `--session-id <sessionId>` for a
 * session without history yet, optionally with an opening `prompt`), or an interactive login shell.
 * No-op if that terminal already runs. `sessionId` must be validated: it is part of a shell command.
 */
export function openPty(
  termId: string,
  sessionId: string,
  kind: 'resume' | 'new' | 'shell',
  cwd: string,
  cols: number,
  rows: number,
  on: PtyEvents,
  prompt?: string,
  codexCommand = 'codex',
  codex?: CodexOptions,
  /** Run sealed with snitcher's launcher for the agent. The token goes in through the environment, never the command line. */
  snitcher?: Sealed,
): boolean {
  if (ptys.has(termId)) return true
  if (kind !== 'shell' && isRunning(sessionId) && sessionOf.get(termId) !== sessionId) return false
  // macOS can allow stat and chdir on protected folders while denying reads and getcwd.
  try {
    opendirSync(cwd).closeSync()
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code !== 'EPERM' && code !== 'EACCES') throw error
    throw new Error(`Cannot read ${JSON.stringify(cwd)}. Check the folder's permissions. For protected folders, allow access in macOS System Settings → Privacy & Security → Files & Folders.`, { cause: error })
  }
  // Login (+ interactive) shell so PATH matches the user's terminal, even when launched from Finder or a desktop launcher.
  const provider = sessionProvider(sessionId)
  const sealedWith = kind === 'shell' ? undefined : snitcher
  const path = sealedWith ? `export PATH=${shellQuote(sealedWith.bashDir)}:"$PATH"; ` : ''
  // Sealed: snitcher runs the agent in its container (its own codex, not the configured command).
  const launcher = sealedWith && shellQuote(sealedWith.launcher)
  const command = sessionCommand(sessionId, kind === 'new', prompt, launcher ?? codexCommand, true, codex, launcher ?? 'claude')
  const login = kind === 'shell' ? undefined : loginShell(`${path}exec ${command}`, true)
  const childEnv: Record<string, string> = { ...env(), ...login?.env }
  // shortcut: Codex has no --session-id; use its originator marker until it offers a public launch id.
  if (kind === 'new' && provider === 'codex') childEnv.CODEX_INTERNAL_ORIGINATOR_OVERRIDE = `moderateset-${sessionId.slice(6)}`
  if (kind === 'new' && provider === 'vibe') childEnv.VIBE_TERMINAL_KEY = vibeTerminalKey(sessionId)
  // Claude Code's fullscreen renderer: its prompt stays at the bottom while the conversation scrolls. Overrides the user's `tui` setting for this terminal only.
  // Mouse clicks off: Claude Code keeps the wheel, and a drag selects in the terminal (Cmd+C copies). With them on, it also
  // asks for every mouse move, and each report clears xterm's selection.
  if (kind !== 'shell' && provider === 'claude') Object.assign(childEnv, { CLAUDE_CODE_NO_FLICKER: '1', CLAUDE_CODE_DISABLE_MOUSE_CLICKS: '1' })
  if (sealedWith?.oauthToken) childEnv.CLAUDE_CODE_OAUTH_TOKEN = sealedWith.oauthToken
  const p = spawn(USER_SHELL, login?.args ?? ['-l'], { name: 'xterm-256color', cwd, cols, rows, env: childEnv })
  ptys.set(termId, p)
  if (kind !== 'shell') sessionOf.set(termId, sessionId)
  if (sealedWith) sealed.add(termId)
  let forkOutput = ''
  let forking = false
  let forkReported = false
  p.onData((d) => {
    if (provider === 'codex' && kind !== 'shell') {
      forkOutput += d
      const plain = stripVTControlCharacters(forkOutput)
      const current = sessionOf.get(termId)
      // shortcut: Codex's English TUI messages are private, update these markers if Codex changes them.
      if (!forking && current && plain.includes('Forking conversation')) {
        forking = true
        forkReported = false
        forkOutput = plain.slice(plain.indexOf('Forking conversation') + 'Forking conversation'.length)
        on.forkStarted?.(termId, current)
      }
      if (!forkReported && current && stripVTControlCharacters(forkOutput).includes('Fork created. You can continue here.')) {
        forking = false
        forkReported = true
        forkOutput = ''
        on.forkCreated?.(termId, current)
      }
      forkOutput = forkOutput.slice(-4096)
    }
    lastOutput.set(termId, Date.now())
    on.data(termId, d)
  })
  p.onExit(({ exitCode }) => {
    if (ptys.get(termId) !== p) return // closed by us; a new one may already run
    ptys.delete(termId)
    sessionOf.delete(termId)
    sealed.delete(termId)
    on.exit(termId, exitCode)
  })
  return true
}

/**
 * Start a sealed Claude Code terminal once `ready` (the snitcher checks) resolves. Progress and
 * a failure show in the terminal; after a failure it exits. Closing it before then cancels the start.
 */
export async function openSealedPty(
  termId: string,
  sessionId: string,
  kind: 'resume' | 'new',
  cwd: string,
  cols: number,
  rows: number,
  on: PtyEvents,
  prompt: string | undefined,
  codex: CodexOptions | undefined,
  ready: (term: Terminal) => Promise<Sealed>,
): Promise<void> {
  if (ptys.has(termId) || waiting.has(termId)) return
  const size = { cols, rows }
  waiting.set(termId, size)
  sessionOf.set(termId, sessionId) // counts as running: no second resume meanwhile
  const say = (text: string) => waiting.get(termId) === size && on.data(termId, text.replace(/\r?\n/g, '\r\n'))
  const run = (script: string, stop: (out: string) => boolean) =>
    new Promise<string>((resolve) => {
      if (waiting.get(termId) !== size) return resolve('')
      // ponytail: at least 200 columns, so a long token prints on one line (Ink wraps at the width it is given).
      const login = loginShell(script, true)
      const p = spawn(login.file, login.args, { name: 'xterm-256color', cwd, cols: Math.max(size.cols, 200), rows: size.rows, env: { ...env(), ...login.env } })
      helpers.set(termId, p)
      let out = ''
      let stopping = false
      p.onData((d) => {
        out += d
        if (waiting.get(termId) === size) on.data(termId, d)
        if (!stopping && stop(out)) {
          stopping = true
          setTimeout(() => p.kill(), 1500) // let the user see it
        }
      })
      p.onExit(() => {
        if (helpers.get(termId) === p) helpers.delete(termId)
        resolve(out)
      })
    })
  try {
    const sealedWith = await ready({ say, run })
    if (waiting.get(termId) !== size) return
    waiting.delete(termId)
    openPty(termId, sessionId, kind, cwd, size.cols, size.rows, on, prompt, undefined, codex, sealedWith)
  } catch (e) {
    say(`\n\x1b[31m${e instanceof Error ? e.message : String(e)}\x1b[0m\n`)
    if (waiting.get(termId) !== size) return
    waiting.delete(termId)
    sessionOf.delete(termId)
    on.exit(termId, 1)
  }
}

/** Whether a sealed Claude Code session runs (or is about to start). */
export const sealedRunning = () => sealed.size > 0 || waiting.size > 0

export const writePty = (id: string, data: string) => (ptys.get(id) ?? helpers.get(id))?.write(data)

export function resizePty(id: string, cols: number, rows: number) {
  if (!(cols > 0 && rows > 0)) return
  ptys.get(id)?.resize(Math.floor(cols), Math.floor(rows))
  const w = waiting.get(id)
  if (w) Object.assign(w, { cols: Math.floor(cols), rows: Math.floor(rows) })
}

// Killed processes that haven't reported their exit yet.
const dying = new Set<Promise<void>>()

/** End the process. It stops counting as running at once. */
export function closePty(id: string) {
  waiting.delete(id)
  helpers.get(id)?.kill()
  const p = ptys.get(id)
  if (!p) return
  ptys.delete(id)
  sessionOf.delete(id)
  sealed.delete(id)
  lastOutput.delete(id)
  const done = new Promise<void>((resolve) => p.onExit(() => resolve()))
  dying.add(done)
  void done.then(() => dying.delete(done))
  p.kill()
}

/** Whether the session's Claude Code process runs. Shells don't count. */
export const isRunning = (sessionId: string) => [...sessionOf.values()].includes(sessionId)
export const terminalSession = (termId: string) => sessionOf.get(termId)

/** Claude Code continued `from` in session `to`: its running terminal now counts for `to`. */
export function followSession(from: string, to: string) {
  for (const [termId, s] of sessionOf) if (s === from) sessionOf.set(termId, to)
}

/** Claude Code redraws its spinner and timer at least every second while it works. */
const QUIET_MS = 3000
/** A shell at its prompt: the foreground process is the shell itself. */
const SHELLS = /^-?(zsh|bash|sh|fish|dash|ksh|tcsh|csh|nu)$/
export const isIdleShell = (foreground: string, shellPath = '/bin/zsh') => {
  // Linux reports argv[0], often a full path (/usr/bin/zsh); macOS reports the name.
  const name = basename(foreground).replace(/^-/, '')
  return SHELLS.test(name) || name === basename(shellPath)
}

/**
 * Terminals that quitting would interrupt: Claude Code sessions that printed something just now
 * (so are likely working), and shells running a command (shown by its name, e.g. "npm").
 */
export function busy() {
  const sessions = [...ptys.keys()].filter((id) => !SHELL_TERM.test(id) && Date.now() - (lastOutput.get(id) ?? 0) < QUIET_MS).length
  // ponytail: foreground process name; a shell's own background jobs don't count.
  const commands = [...ptys].filter(([id, p]) => SHELL_TERM.test(id) && !isIdleShell(p.process, USER_SHELL)).map(([, p]) => p.process)
  return { sessions, commands }
}

/**
 * End every process and wait until they have exited (at most `timeoutMs`).
 * Exiting the app while node-pty still delivers exit events crashes it natively.
 */
export async function closeAll(timeoutMs = 2000): Promise<void> {
  ;[...ptys.keys()].forEach(closePty)
  await Promise.race([Promise.all(dying), new Promise((r) => setTimeout(r, timeoutMs))])
}
