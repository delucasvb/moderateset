import { existsSync } from 'node:fs'
import { ipcMain, type WebContents } from 'electron'
import { scanHistory, watchHistory, type HistoryCache } from './history'
import { cleanPatch, loadMeta, merge, saveMeta, type MetaMap } from './store'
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
