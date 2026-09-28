import { existsSync } from 'node:fs'
import { clipboard, ipcMain, type WebContents } from 'electron'
import { scanHistory, watchHistory, type HistoryCache } from './history'
import { closePty, isRunning, openPty, resizePty, writePty } from './pty'
import { cleanPatch, loadMeta, merge, saveMeta, type MetaMap } from './store'
import { resumeCommand } from '../shared/resume'
import type { HistoryInfo, Session } from '../shared/types'

const SAVE_DELAY_MS = 300

/** Owns the merged session list and serves it to the renderer. */
export async function setupIpc(historyDir: string, metaFile: string, target: () => WebContents | undefined) {
  const cache: HistoryCache = new Map()
  let history: HistoryInfo[] = await scanHistory(historyDir, cache)
  const meta: MetaMap = await loadMeta(metaFile)

  // Edits land in `meta` at once; the disk write is debounced and serialised.
  let timer: ReturnType<typeof setTimeout> | undefined
  let saving = Promise.resolve()
  const save = () => {
    clearTimeout(timer)
    timer = undefined
    saving = saving.then(() => saveMeta(metaFile, meta)).catch((e) => console.error('saving sessions.json failed', e))
    return saving
  }
  const scheduleSave = () => {
    clearTimeout(timer)
    timer = setTimeout(save, SAVE_DELAY_MS)
  }

  const list = (): Session[] => merge(history, meta, existsSync)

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

  /** Session that can be resumed: known to history and its folder still exists. */
  const resumable = (id: unknown) => {
    const h = typeof id === 'string' ? history.find((x) => x.id === id) : undefined
    return h && existsSync(h.cwd) ? h : undefined
  }
  const num = (n: unknown) => (typeof n === 'number' && isFinite(n) ? n : 0)

  ipcMain.handle('pty:open', (_e, id: unknown, cols: unknown, rows: unknown) => {
    const h = resumable(id)
    if (!h) return false
    openPty(h.id, h.cwd, Math.max(2, num(cols)) || 80, Math.max(2, num(rows)) || 24, {
      data: (sid, data) => target()?.send('pty:data', sid, data),
      exit: (sid, code) => target()?.send('pty:exit', sid, code),
    })
    return true
  })
  ipcMain.on('pty:write', (_e, id: unknown, data: unknown) => typeof id === 'string' && typeof data === 'string' && writePty(id, data))
  ipcMain.on('pty:resize', (_e, id: unknown, cols: unknown, rows: unknown) => typeof id === 'string' && resizePty(id, num(cols), num(rows)))
  ipcMain.on('pty:close', (_e, id: unknown) => typeof id === 'string' && closePty(id))

  // Refused while the session runs in a tab: a second resume would fork the conversation.
  ipcMain.handle('copy:resume', (_e, id: unknown) => {
    const h = resumable(id)
    if (!h || isRunning(h.id)) return undefined
    const cmd = resumeCommand(h.cwd, h.id)
    clipboard.writeText(cmd)
    return cmd
  })

  // ponytail: whole-list push on every change; fine for hundreds of sessions.
  const stopWatching = watchHistory(historyDir, async () => {
    history = await scanHistory(historyDir, cache)
    target()?.send('sessions:changed', list())
  })

  return {
    /** Write pending edits now. Call before quitting. */
    flush: () => (timer ? save() : saving),
    stopWatching,
  }
}
