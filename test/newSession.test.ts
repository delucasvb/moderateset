import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { dialog, ipcMain, type IpcMainInvokeEvent } from 'electron'
import { expect, test, vi } from 'vitest'
import { defaultSettings, setupIpc } from '../src/main/ipc'
import { openPty, openSealedPty } from '../src/main/pty'

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn(), on: vi.fn() }, dialog: { showMessageBox: vi.fn() } }))
vi.mock('../src/main/pty', () => ({
  SHELL_TERM: /^(.+):shell:\d+$/, openPty: vi.fn(() => true), followSession: vi.fn(), isRunning: vi.fn(() => false),
  openSealedPty: vi.fn(), sealedRunning: vi.fn(() => false),
}))

test('IPC keeps Codex choices through a shell launch and a failed start, then consumes them once; defaults and Claude have no overrides', async () => {
  mkdirSync(join(import.meta.dirname, '.tmp'), { recursive: true })
  const dir = mkdtempSync(join(import.meta.dirname, '.tmp/new-session-'))
  const defaults = { ...defaultSettings(dir, dir), historyDir: join(dir, 'claude'), codexHistoryDir: join(dir, 'codex/sessions'), defaultProvider: 'codex' as const }
  mkdirSync(defaults.historyDir)
  mkdirSync(defaults.codexHistoryDir, { recursive: true })
  const ipc = await setupIpc(join(dir, 'settings.json'), defaults, () => undefined, () => {})
  const invoke = async (name: string, ...args: unknown[]) => {
    const handler = vi.mocked(ipcMain.handle).mock.calls.find(([channel]) => channel === name)?.[1]
    if (!handler) throw new Error(`Missing IPC handler: ${name}`)
    return handler({} as IpcMainInvokeEvent, ...args)
  }
  try {
    expect(await invoke('codex:models')).toEqual([])
    const missing = join(dir, 'new', 'project')
    expect(await invoke('session:new', missing)).toBeUndefined()
    expect(dialog.showMessageBox).not.toHaveBeenCalled()
    vi.mocked(dialog.showMessageBox).mockResolvedValueOnce({ response: 1, checkboxChecked: false })
    expect(await invoke('session:new', missing, '', 'claude', undefined, false, true)).toBeUndefined()
    vi.mocked(dialog.showMessageBox).mockResolvedValueOnce({ response: 0, checkboxChecked: false })
    expect(await invoke('session:new', missing, '', 'claude', undefined, false, true)).toEqual(expect.any(String))
    const file = join(dir, 'existing-file')
    writeFileSync(file, '')
    expect(await invoke('session:new', file, '', 'claude', undefined, false, true)).toBeUndefined()
    expect(dialog.showMessageBox).toHaveBeenCalledTimes(2)
    const id = await invoke('session:new', dir, 'hello', 'codex', { model: ' chosen-model ', effort: 'high', unknown: 'ignored' })
    expect(await invoke('pty:open', `${id}:shell:1`, 80, 24)).toBe(true)
    expect(vi.mocked(openPty).mock.lastCall?.slice(7)).toEqual([undefined, 'codex', undefined])
    vi.mocked(openPty).mockReturnValueOnce(false)
    expect(await invoke('pty:open', id, 80, 24)).toBe(false)
    expect(await invoke('pty:open', id, 80, 24)).toBe(true)
    expect(vi.mocked(openPty).mock.lastCall?.slice(7)).toEqual(['hello', 'codex', { model: 'chosen-model', effort: 'high' }])
    await invoke('pty:open', id, 80, 24)
    expect(vi.mocked(openPty).mock.lastCall?.slice(7)).toEqual([undefined, 'codex', undefined])
    const defaultId = await invoke('session:new', dir, '', undefined)
    await invoke('pty:open', defaultId, 80, 24)
    expect(vi.mocked(openPty).mock.lastCall?.[9]).toBeUndefined()
    const claudeId = await invoke('session:new', dir, '', 'claude', { model: 'ignored', effort: 'ultra' })
    await invoke('pty:open', claudeId, 80, 24)
    expect(vi.mocked(openPty).mock.lastCall?.[9]).toBeUndefined()
    // Both agents run sealed through snitcher, with their own checks; Codex keeps its launch options.
    const sealedCodex = await invoke('session:new', dir, 'hi', 'codex', { effort: 'low' }, true)
    await invoke('pty:open', sealedCodex, 80, 24)
    expect(vi.mocked(openSealedPty).mock.lastCall?.slice(1, 9)).toMatchObject([sealedCodex, 'new', expect.any(String), 80, 24, expect.anything(), 'hi', { effort: 'low' }])
    // Sealed is fixed for Codex: the renderer can't switch it off.
    await invoke('meta:update', sealedCodex, { sealed: false, notes: 'kept' })
    const calls = vi.mocked(openSealedPty).mock.calls.length
    await invoke('pty:open', sealedCodex, 80, 24)
    expect(vi.mocked(openSealedPty).mock.calls).toHaveLength(calls + 1)
    const sealedClaude = await invoke('session:new', dir, '', 'claude', undefined, true)
    await invoke('pty:open', sealedClaude, 80, 24)
    expect(vi.mocked(openSealedPty).mock.lastCall?.[1]).toBe(sealedClaude)
  } finally {
    ipc.stopWatching()
    await ipc.flush()
    rmSync(dir, { recursive: true, force: true })
  }
})
