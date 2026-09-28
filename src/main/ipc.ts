import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { clipboard, dialog, ipcMain, Menu, shell, type BrowserWindow } from 'electron'
import { scanHistory, watchHistory, type HistoryCache } from './history'
import { closePty, isRunning, openPty, resizePty, SHELL_TERM, writePty } from './pty'
import { cleanPatch, cleanSettings, loadMeta, loadSettings, merge, saveMeta, writeJsonAtomic, type MetaMap } from './store'
import { resumeCommand } from '../shared/resume'
import { STATUSES, type HistoryInfo, type Session, type SessionAction, type Settings } from '../shared/types'

const SAVE_DELAY_MS = 300

/** Owns settings and the merged session list, and serves them to the renderer. */
export async function setupIpc(settingsFile: string, defaults: Settings, win: () => BrowserWindow | undefined) {
  const send = (channel: string, ...args: unknown[]) => win()?.webContents.send(channel, ...args)
  const claudeDir = join(homedir(), '.claude') // read-only, always
  let settings = await loadSettings(settingsFile, defaults, claudeDir)
  let history: HistoryInfo[] = []
  let meta: MetaMap = {}
  let cache: HistoryCache = new Map()
  let stopWatching = () => {}

  const list = (): Session[] => merge(history, meta, existsSync)
  const push = () => send('sessions:changed', list())

  // Metadata edits land in `meta` at once; the disk write is debounced and serialised.
  let timer: ReturnType<typeof setTimeout> | undefined
  let saving = Promise.resolve()
  const save = () => {
    clearTimeout(timer)
    timer = undefined
    const file = settings.metaFile // captured now, so a later location change can't redirect this write
    saving = saving.then(() => saveMeta(file, meta)).catch((e) => console.error('saving sessions.json failed', e))
    return saving
  }
  const scheduleSave = () => {
    clearTimeout(timer)
    timer = setTimeout(save, SAVE_DELAY_MS)
  }
  const flush = () => (timer ? save() : saving)

  async function switchHistoryDir(dir: string) {
    stopWatching()
    cache = new Map()
    history = await scanHistory(dir, cache)
    // ponytail: whole-list push on every change; fine for hundreds of sessions.
    stopWatching = watchHistory(dir, async () => {
      history = await scanHistory(dir, cache)
      push()
    })
  }

  /** An existing file at the new place wins (e.g. synced from another Mac); otherwise ours moves there. */
  async function switchMetaFile(file: string, carryOver: boolean) {
    await flush()
    if (carryOver && !existsSync(file)) await saveMeta(file, meta)
    meta = await loadMeta(file)
  }

  await switchHistoryDir(settings.historyDir)
  await switchMetaFile(settings.metaFile, false)

  let savingSettings = Promise.resolve()
  ipcMain.handle('settings:get', () => settings)
  ipcMain.handle('settings:set', async (_e, patch: unknown) => {
    const next = cleanSettings({ ...settings, ...(patch && typeof patch === 'object' ? patch : {}) }, defaults, claudeDir)
    const prev = settings
    settings = next
    if (next.metaFile !== prev.metaFile) await switchMetaFile(next.metaFile, true)
    if (next.historyDir !== prev.historyDir) await switchHistoryDir(next.historyDir)
    savingSettings = savingSettings.then(() => writeJsonAtomic(settingsFile, next)).catch((e) => console.error('saving settings failed', e))
    await savingSettings
    if (next.metaFile !== prev.metaFile || next.historyDir !== prev.historyDir) push()
    return settings
  })
  ipcMain.handle('dialog:pickFolder', async (_e, title: unknown, defaultPath: unknown) => {
    const w = win()
    const opts = {
      title: typeof title === 'string' ? title : 'Choose folder',
      defaultPath: typeof defaultPath === 'string' ? defaultPath : undefined,
      properties: ['openDirectory', 'createDirectory', 'showHiddenFiles'] as ('openDirectory' | 'createDirectory' | 'showHiddenFiles')[],
    }
    const r = w ? await dialog.showOpenDialog(w, opts) : await dialog.showOpenDialog(opts)
    return r.canceled ? undefined : r.filePaths[0]
  })

  ipcMain.handle('sessions:list', list)
  ipcMain.handle('meta:update', (_e, id: unknown, patch: unknown) => {
    if (typeof id !== 'string') return
    meta[id] = { ...meta[id], ...cleanPatch(patch) }
    scheduleSave()
  })
  ipcMain.handle('sessions:reorder', (_e, ids: unknown) => {
    if (!Array.isArray(ids)) return
    ids.forEach((id, i) => {
      if (typeof id === 'string') meta[id] = { ...meta[id], order: i }
    })
    scheduleSave()
  })

  // Right-click on a row: native menu with the row's actions, then its status as a separate group.
  // Resume, copy and pin go back to the renderer so they share the buttons' logic; status is applied here.
  ipcMain.handle('menu:session', (_e, id: unknown) => {
    const s = typeof id === 'string' ? list().find((x) => x.id === id) : undefined
    const w = win()
    if (!s || !w) return
    const act = (action: SessionAction) => () => send('session:action', action, s.id)
    const canResume = !!resumable(s.id)
    const running = isRunning(s.id)
    const hint = (accelerator: string) => ({ accelerator, registerAccelerator: false }) // shown, not bound
    Menu.buildFromTemplate([
      { label: running ? 'Go to Tab' : 'Resume', enabled: canResume, click: act('resume'), ...hint('Enter') },
      { label: 'Copy Resume Command', enabled: canResume && !running, click: act('copy'), ...hint('Cmd+Shift+C') },
      { label: 'Open Shell', enabled: canResume, click: act('shell'), ...hint('Cmd+T') },
      { label: s.pinned ? 'Unpin' : 'Pin', click: act('pin'), ...hint('Cmd+P') },
      { type: 'separator' },
      { type: 'header', label: 'Status' },
      ...STATUSES.map((status) => ({
        label: `Mark as ${status}`,
        type: 'radio' as const,
        checked: s.status === status,
        click: () => {
          if (s.status === status) return
          meta[s.id] = { ...meta[s.id], status }
          scheduleSave()
          push()
        },
      })),
    ]).popup({ window: w })
  })

  /** Session that can be resumed: known to history and its folder still exists. */
  const resumable = (id: unknown) => {
    const h = typeof id === 'string' ? history.find((x) => x.id === id) : undefined
    return h && existsSync(h.cwd) ? h : undefined
  }
  const num = (n: unknown) => (typeof n === 'number' && isFinite(n) ? n : 0)

  // A terminal id is a session id (Claude) or `<session id>:shell:<n>`. The session must be known.
  ipcMain.handle('pty:open', (_e, termId: unknown, cols: unknown, rows: unknown) => {
    if (typeof termId !== 'string') return false
    const shell = SHELL_TERM.exec(termId)
    const h = resumable(shell ? shell[1] : termId)
    if (!h) return false
    openPty(termId, h.id, shell ? 'shell' : 'claude', h.cwd, Math.max(2, num(cols)) || 80, Math.max(2, num(rows)) || 24, {
      data: (sid, data) => send('pty:data', sid, data),
      exit: (sid, code) => send('pty:exit', sid, code),
    })
    return true
  })
  ipcMain.on('pty:write', (_e, id: unknown, data: unknown) => typeof id === 'string' && typeof data === 'string' && writePty(id, data))
  ipcMain.on('pty:resize', (_e, id: unknown, cols: unknown, rows: unknown) => typeof id === 'string' && resizePty(id, num(cols), num(rows)))
  ipcMain.on('pty:close', (_e, id: unknown) => typeof id === 'string' && closePty(id))

  // By session id, never a raw path from the renderer. Resolves to an error message, or '' on success.
  ipcMain.handle('shell:openFolder', async (_e, id: unknown) => {
    const h = resumable(id)
    return h ? shell.openPath(h.cwd) : 'Folder no longer exists'
  })

  // Refused while the session runs in a tab: a second resume would fork the conversation.
  ipcMain.handle('copy:resume', (_e, id: unknown) => {
    const h = resumable(id)
    if (!h || isRunning(h.id)) return undefined
    const cmd = resumeCommand(h.cwd, h.id)
    clipboard.writeText(cmd)
    return cmd
  })

  return {
    /** Write pending edits now. Call before quitting. */
    flush: () => Promise.all([flush(), savingSettings]),
    stopWatching: () => stopWatching(),
  }
}

export const defaultSettings = (home: string, userData: string): Settings => ({
  historyDir: join(home, '.claude', 'projects'),
  metaFile: join(userData, 'sessions.json'),
  terminalFont: '"IBM Plex Mono", Menlo, monospace',
  terminalFontSize: 13,
  hideDone: false,
})
