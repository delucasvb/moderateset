import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import { expect, test, vi } from 'vitest'
import type { HistoryInfo } from '../src/shared/types'
import { defaultSettings, setupIpc } from '../src/main/ipc'
import { openPty } from '../src/main/pty'
import { scanCodexHistory } from '../src/main/history/codex'

const runtime = vi.hoisted(() => ({ current: '' }))
vi.mock('electron', () => ({ ipcMain: { handle: vi.fn(), on: vi.fn() } }))
vi.mock('../src/main/pty', () => ({
  SHELL_TERM: /^(.+):shell:\d+$/, openPty: vi.fn(() => true),
  followSession: vi.fn((from: string, to: string) => { if (runtime.current === from) runtime.current = to }),
  terminalSession: vi.fn(() => runtime.current),
  isRunning: vi.fn((id: string) => runtime.current === id),
  openSealedPty: vi.fn(), sealedRunning: vi.fn(() => false),
}))
vi.mock('../src/main/history/codex', async (importOriginal) => ({
  ...await importOriginal<typeof import('../src/main/history/codex')>(),
  scanCodexHistory: vi.fn(async () => []),
  watchCodexHistory: vi.fn(() => () => {}),
}))

test.each(['single', 'ambiguous', 'missing'] as const)('live Codex fork handling when history is %s', async (outcome) => {
  vi.clearAllMocks()
  mkdirSync(join(import.meta.dirname, '.tmp'), { recursive: true })
  const dir = mkdtempSync(join(import.meta.dirname, '.tmp/live-fork-'))
  const from = 'codex:11111111-1111-4111-8111-111111111111'
  const to = 'codex:22222222-2222-4222-8222-222222222222'
  const parent: HistoryInfo = { id: from, provider: 'codex', cwd: dir, firstPrompt: 'Original',
    createdAt: new Date().toISOString(), lastActiveAt: new Date().toISOString(), messageCount: 1 }
  const fork = { ...parent, id: to, forkedFrom: from, createdAt: new Date().toISOString() }
  vi.mocked(scanCodexHistory).mockResolvedValue([parent])
  const send = vi.fn()
  const defaults = { ...defaultSettings(dir, dir), historyDir: join(dir, 'claude'), codexHistoryDir: join(dir, 'codex/sessions') }
  mkdirSync(defaults.historyDir)
  mkdirSync(defaults.codexHistoryDir, { recursive: true })
  const ipc = await setupIpc(join(dir, 'settings.json'), defaults, () => ({ webContents: { send } }) as never, () => {})
  const handler = vi.mocked(ipcMain.handle).mock.calls.find(([channel]) => channel === 'pty:open')?.[1]
  if (!handler) throw new Error('Missing pty:open handler')
  try {
    runtime.current = from
    expect(await handler({} as IpcMainInvokeEvent, from, 80, 24)).toBe(true)
    const events = vi.mocked(openPty).mock.lastCall?.[6]
    if (!events?.forkStarted || !events.forkCreated) throw new Error('Missing fork callbacks')
    events.forkStarted(from, from)
    vi.mocked(scanCodexHistory).mockResolvedValue(outcome === 'single' ? [parent, fork] : outcome === 'missing' ? [parent] : [
      parent, fork, { ...fork, id: 'codex:33333333-3333-4333-8333-333333333333' },
    ])
    events.forkCreated(from, from)
    if (outcome === 'single') {
      await vi.waitFor(() => expect(send).toHaveBeenCalledWith('session:fork', from, to))
      expect(runtime.current).toBe(to)
      expect(send).not.toHaveBeenCalledWith('session:forkError', expect.anything(), expect.anything())
    } else {
      await vi.waitFor(() => expect(send).toHaveBeenCalledWith('session:forkError', from, expect.stringContaining('Restart Moderateset')), { timeout: 8000 })
      expect(runtime.current).toBe(from)
      expect(send).not.toHaveBeenCalledWith('session:fork', expect.anything(), expect.anything())
    }
  } finally {
    ipc.stopWatching()
    await ipc.flush()
    rmSync(dir, { recursive: true, force: true })
  }
}, 10000)
