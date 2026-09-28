import { existsSync } from 'node:fs'
import { ipcMain, type WebContents } from 'electron'
import { scanHistory, watchHistory, type HistoryCache } from './history'
import { cleanPatch, loadMeta, merge, saveMeta, type MetaMap } from './store'
import type { HistoryInfo, Session } from '../shared/types'

/** Owns the merged session list and serves it to the renderer. */
export async function setupIpc(historyDir: string, metaFile: string, target: () => WebContents | undefined) {
  const cache: HistoryCache = new Map()
  let history: HistoryInfo[] = await scanHistory(historyDir, cache)
  const meta: MetaMap = await loadMeta(metaFile)
  let saving = Promise.resolve()

  const list = (): Session[] => merge(history, meta, existsSync)

  ipcMain.handle('sessions:list', list)
  ipcMain.handle('meta:update', (_e, id: unknown, patch: unknown) => {
    if (typeof id !== 'string') return
    meta[id] = { ...meta[id], ...cleanPatch(patch) }
    // Serialise writes; each one writes the latest state.
    saving = saving.then(() => saveMeta(metaFile, meta)).catch((e) => console.error('saving sessions.json failed', e))
    return saving
  })

  // ponytail: whole-list push on every change; fine for hundreds of sessions.
  const stop = watchHistory(historyDir, async () => {
    history = await scanHistory(historyDir, cache)
    target()?.send('sessions:changed', list())
  })
  return stop
}
