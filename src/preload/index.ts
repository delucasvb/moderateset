import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { Api, Session } from '../shared/types'

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? ''

const api: Api = {
  home: arg('home'),
  historyDir: arg('history-dir'),
  listSessions: () => ipcRenderer.invoke('sessions:list'),
  onSessions: (cb) => {
    const h = (_e: IpcRendererEvent, s: Session[]) => cb(s)
    ipcRenderer.on('sessions:changed', h)
    return () => void ipcRenderer.off('sessions:changed', h)
  },
  updateMeta: (id, patch) => ipcRenderer.invoke('meta:update', id, patch),
  reorder: (ids) => ipcRenderer.invoke('sessions:reorder', ids),
}

contextBridge.exposeInMainWorld('api', api)
