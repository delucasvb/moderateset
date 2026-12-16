import { afterEach, expect, test, vi } from 'vitest'
import { opendirSync } from 'node:fs'
import { spawn } from 'node-pty'
import { closePty, followSession, isRunning, openPty } from '../src/main/pty'

vi.mock('node-pty', () => ({ spawn: vi.fn(() => ({ onData: vi.fn(), onExit: vi.fn(), kill: vi.fn() })) }))
vi.mock('node:fs', () => ({ opendirSync: vi.fn(() => ({ closeSync: vi.fn() })) }))

const events = { data: vi.fn(), exit: vi.fn() }
const LOGIN = ['-l', '-i', '-c', 'exec /bin/sh -c "$MODERATESET_SCRIPT"']
/** The sh script a launch runs, from the n-th spawn call (default: the last). */
const script = (n = vi.mocked(spawn).mock.calls.length - 1) => {
  const [, args, opts] = vi.mocked(spawn).mock.calls[n]
  expect(args).toEqual(LOGIN)
  return String(opts.env?.MODERATESET_SCRIPT).replace(/^unset MODERATESET_SCRIPT; /, '')
}
const ID = 'codex:66666666-6666-4666-8666-666666666666'
afterEach(() => {
  closePty(ID)
  closePty('claude-id')
  closePty(`${ID}:shell:1`)
  vi.clearAllMocks()
})

test('a protected directory is reported before starting the shell and can be retried', () => {
  const cwd = '/Users/example/Documents/project'
  vi.mocked(opendirSync).mockImplementationOnce(() => {
    throw Object.assign(new Error('operation not permitted'), { code: 'EPERM' })
  })

  expect(() => openPty(ID, ID, 'new', cwd, 80, 24, events)).toThrow('Privacy & Security → Files & Folders')
  expect(spawn).not.toHaveBeenCalled()
  expect(isRunning(ID)).toBe(false)
  expect(openPty(ID, ID, 'new', cwd, 80, 24, events)).toBe(true)
})

test('new Codex launch uses the wrapper, quotes the prompt and sets an exact history marker', () => {
  expect(openPty(ID, ID, 'new', '/repo', 80, 24, events, 'hello', 'caveman codex')).toBe(true)
  expect(script()).toMatch(/^exec caveman codex --no-daemon -c .+ -- 'hello'$/)
  expect(spawn).toHaveBeenCalledWith(expect.any(String), LOGIN, expect.objectContaining({
    cwd: '/repo', env: expect.objectContaining({ CODEX_INTERNAL_ORIGINATOR_OVERRIDE: `moderateset-${ID.slice(6)}` }),
  }))
  followSession(ID, 'codex:real')
  expect(isRunning('codex:real')).toBe(true)
  expect(isRunning(ID)).toBe(false)
  expect(openPty('another-tab', 'codex:real', 'resume', '/repo', 80, 24, events)).toBe(false)
  expect(spawn).toHaveBeenCalledTimes(1)
  expect(openPty(ID, 'codex:real', 'resume', '/repo', 80, 24, events)).toBe(true)
  expect(spawn).toHaveBeenCalledTimes(1)
})

test('Codex resume and Claude launches keep their own syntax; shells stay plain', () => {
  openPty(ID, ID, 'resume', '/repo', 80, 24, events, undefined, 'caveman codex')
  expect(script(0)).toMatch(new RegExp(`^exec caveman codex --no-daemon -c .+ resume '${ID.slice(6)}'$`))
  expect(vi.mocked(spawn).mock.calls[0][2]?.env).not.toHaveProperty('CODEX_INTERNAL_ORIGINATOR_OVERRIDE')
  openPty('claude-id', 'claude-id', 'new', '/repo', 80, 24, events, 'hello', 'caveman codex')
  expect(script(1)).toMatch(/^exec claude --settings .+ --session-id 'claude-id' -- 'hello'$/)
  openPty(`${ID}:shell:1`, ID, 'shell', '/repo', 80, 24, events)
  expect(vi.mocked(spawn).mock.calls[2][1]).toEqual(['-l'])
})

test('new Codex launch forwards the selected model and effort along with notifications', () => {
  openPty(ID, ID, 'new', '/repo', 80, 24, events, 'hello', 'caveman codex', { model: 'chosen-model', effort: 'xhigh' })
  expect(script(0)).toContain(" --model 'chosen-model' -c 'model_reasoning_effort=\"xhigh\"' -- 'hello'")
})

test('sealed launches go through snitcher: Codex without the configured command or a token, Claude Code with its token', () => {
  const sealed = (oauthToken?: string) => ({ launcher: '/h/.local/bin/snitcher-x', bashDir: '/opt/bash dir', oauthToken })
  openPty(ID, ID, 'new', '/repo', 80, 24, events, 'hi', 'caveman codex', { effort: 'low' }, sealed())
  const [, , opts] = vi.mocked(spawn).mock.lastCall!
  expect(script()).toMatch(/^export PATH='\/opt\/bash dir':"\$PATH"; exec '\/h\/\.local\/bin\/snitcher-x' --no-daemon .*-c 'model_reasoning_effort="low"' -- 'hi'$/)
  expect(opts.env).toMatchObject({ CODEX_INTERNAL_ORIGINATOR_OVERRIDE: `moderateset-${ID.slice(6)}` })
  expect(opts.env).not.toHaveProperty('CLAUDE_CODE_OAUTH_TOKEN')

  openPty('claude-id', 'claude-id', 'resume', '/repo', 80, 24, events, undefined, undefined, undefined, sealed('tok'))
  const [, , claudeOpts] = vi.mocked(spawn).mock.lastCall!
  expect(script()).toMatch(/exec '\/h\/\.local\/bin\/snitcher-x' --settings .* --resume 'claude-id'$/)
  expect(claudeOpts.env).toMatchObject({ CLAUDE_CODE_OAUTH_TOKEN: 'tok' })
})

test('Codex fork markers are detected across terminal writes', () => {
  const started = vi.fn()
  const created = vi.fn()
  openPty(ID, ID, 'resume', '/repo', 80, 24, { ...events, forkStarted: started, forkCreated: created })
  const child = vi.mocked(spawn).mock.results.at(-1)?.value
  const onData = vi.mocked(child!.onData).mock.calls[0][0]
  onData('\x1b[32mForking con')
  onData('versation…\x1b[0m')
  expect(started).toHaveBeenCalledWith(ID, ID)
  onData('Fork created. You can ')
  onData('continue here.')
  expect(created).toHaveBeenCalledWith(ID, ID)
  onData('Forking conversation… Fork created. You can continue here.' + ' '.repeat(5000))
  expect(started).toHaveBeenCalledTimes(2)
  expect(created).toHaveBeenCalledTimes(2)
})
