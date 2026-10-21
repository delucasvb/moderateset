import { afterEach, expect, test, vi } from 'vitest'
import { spawn } from 'node-pty'
import { closePty, followSession, isRunning, openPty } from '../src/main/pty'

vi.mock('node-pty', () => ({ spawn: vi.fn(() => ({ onData: vi.fn(), onExit: vi.fn(), kill: vi.fn() })) }))

const events = { data: vi.fn(), exit: vi.fn() }
const ID = 'codex:66666666-6666-4666-8666-666666666666'
afterEach(() => {
  closePty(ID)
  closePty('claude-id')
  closePty(`${ID}:shell:1`)
  vi.clearAllMocks()
})

test('new Codex launch uses the wrapper, quotes the prompt and sets an exact history marker', () => {
  expect(openPty(ID, ID, 'new', '/repo', 80, 24, events, 'hello', 'caveman codex')).toBe(true)
  expect(spawn).toHaveBeenCalledWith(expect.any(String), ['-l', '-i', '-c', "exec caveman codex --no-daemon -- 'hello'"], expect.objectContaining({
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
  expect(vi.mocked(spawn).mock.calls[0][1]).toEqual(['-l', '-i', '-c', `exec caveman codex --no-daemon resume '${ID.slice(6)}'`])
  expect(vi.mocked(spawn).mock.calls[0][2]?.env).not.toHaveProperty('CODEX_INTERNAL_ORIGINATOR_OVERRIDE')
  openPty('claude-id', 'claude-id', 'new', '/repo', 80, 24, events, 'hello', 'caveman codex')
  expect(vi.mocked(spawn).mock.calls[1][1]).toEqual(['-l', '-i', '-c', "exec claude --session-id 'claude-id' -- 'hello'"])
  openPty(`${ID}:shell:1`, ID, 'shell', '/repo', 80, 24, events)
  expect(vi.mocked(spawn).mock.calls[2][1]).toEqual(['-l'])
})
