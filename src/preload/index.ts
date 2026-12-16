import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { Api, Command, Session, SessionAction } from '../shared/types'

/** Subscribe to a main → renderer channel; returns an unsubscribe function. */
function listen<A extends unknown[]>(channel: string, cb: (...args: A) => void): () => void {
  const h = (_e: IpcRendererEvent, ...args: unknown[]) => cb(...(args as A))
  ipcRenderer.on(channel, h)
  return () => void ipcRenderer.off(channel, h)
}

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? ''

const api: Api = {
  home: arg('home'),
  mac: process.platform === 'darwin',
  shellName: arg('shell'),
  listSessions: () => ipcRenderer.invoke('sessions:list'),
  onSessions: (cb) => listen<[Session[]]>('sessions:changed', cb),
  onFork: (cb) => listen<[string, string]>('session:fork', cb),
  onForkError: (cb) => listen<[string, string]>('session:forkError', cb),
  updateMeta: (id, patch) => ipcRenderer.invoke('meta:update', id, patch),
  reorder: (ids) => ipcRenderer.invoke('sessions:reorder', ids),
  copyResume: (id) => ipcRenderer.invoke('copy:resume', id),
  openFolder: (id) => ipcRenderer.invoke('shell:openFolder', id),
  transcript: (id) => ipcRenderer.invoke('history:transcript', id),
  newSession: (cwd, prompt, provider, codex, sealed, askCreate) => ipcRenderer.invoke('session:new', cwd, prompt, provider, codex, sealed, askCreate),
  listCodexModels: () => ipcRenderer.invoke('codex:models'),
  listDirs: (partial) => ipcRenderer.invoke('fs:listDirs', partial),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  saveOpenTabs: (tabs, active) => ipcRenderer.send('tabs:save', tabs, active),
  setSettings: (patch) => ipcRenderer.invoke('settings:set', patch),
  pickFolder: (title, defaultPath) => ipcRenderer.invoke('dialog:pickFolder', title, defaultPath),
  snitcher: {
    status: () => ipcRenderer.invoke('snitcher:status'),
    chooseDir: () => ipcRenderer.invoke('snitcher:chooseDir'),
    checkNow: () => ipcRenderer.invoke('snitcher:check'),
    setToken: (token) => ipcRenderer.invoke('snitcher:setToken', token),
  },
  onCommand: (cb) => listen<[Command]>('command', cb),
  onQuickStart: (cb) => listen<[number]>('quickstart:run', cb),
  showQuickStartMenu: (x, y) => void ipcRenderer.invoke('menu:quickStarts', x, y),
  slashCommands: (folder) => ipcRenderer.invoke('commands:list', folder),
  askMarkDone: (title) => ipcRenderer.invoke('dialog:askMarkDone', title),
  onFullscreen: (cb) => listen<[boolean]>('window:fullscreen', cb),
  readClipboard: () => ipcRenderer.invoke('clipboard:read'),
  writeClipboard: (text) => ipcRenderer.send('clipboard:write', text),
  showTerminalMenu: (hasSelection) => void ipcRenderer.invoke('menu:terminal', hasSelection),
  showSessionMenu: (id) => void ipcRenderer.invoke('menu:session', id),
  showTabMenu: (id, onRight, canMove) => void ipcRenderer.invoke('menu:tab', id, onRight, canMove),
  onSessionAction: (cb) => listen<[SessionAction, string]>('session:action', cb),
  review: {
    defaults: (sessionId) => ipcRenderer.invoke('review:defaults', sessionId),
    start: (sessionId, setup, fresh) => ipcRenderer.invoke('review:start', sessionId, setup, fresh),
    stop: (sessionId) => ipcRenderer.invoke('review:stop', sessionId),
    get: (reviewId) => ipcRenderer.invoke('review:get', reviewId),
    decide: (reviewId, commentId, decision) => ipcRenderer.invoke('review:decide', reviewId, commentId, decision),
    addComment: (reviewId, file, line, body) => ipcRenderer.invoke('review:addComment', reviewId, file, line, body),
    removeComment: (reviewId, commentId) => ipcRenderer.invoke('review:removeComment', reviewId, commentId),
    onChanged: (cb) => listen<[string]>('review:changed', cb),
  },
  pty: {
    open: (id, cols, rows, sessionId) => ipcRenderer.invoke('pty:open', id, cols, rows, sessionId),
    write: (id, data) => ipcRenderer.send('pty:write', id, data),
    resize: (id, cols, rows) => ipcRenderer.send('pty:resize', id, cols, rows),
    close: (id) => ipcRenderer.send('pty:close', id),
    onData: (cb) => listen<[string, string]>('pty:data', cb),
    onExit: (cb) => listen<[string, number]>('pty:exit', cb),
  },
}

contextBridge.exposeInMainWorld('api', api)
