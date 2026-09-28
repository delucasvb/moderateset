import { app, BrowserWindow, dialog, Menu, shell, type MenuItemConstructorOptions } from 'electron'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { defaultSettings, setupIpc } from './ipc'
import { closeAll, runningCount } from './pty'

import type { Command } from '../shared/types'

let win: BrowserWindow | undefined

const send = (cmd: Command) => () => win?.webContents.send('command', cmd)

// Shortcuts live in the menu so they work while the terminal has focus.
// Enter (Play) is handled in the renderer: as a menu key it would break typing.
function buildMenu() {
  const template: MenuItemConstructorOptions[] = [
    {
      role: 'appMenu',
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        { label: 'Settings…', accelerator: 'Cmd+,', click: send('settings') },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' },
      ],
    },
    { role: 'editMenu' },
    {
      label: 'Session',
      submenu: [
        { label: 'Copy Resume Command', accelerator: 'Cmd+Shift+C', click: send('copy') },
        { label: 'Pin / Unpin', accelerator: 'Cmd+P', click: send('pin') },
        { type: 'separator' },
        { label: 'Close Tab', accelerator: 'Cmd+W', click: send('closeTab') },
        { label: 'Next Tab', accelerator: 'Cmd+Shift+]', click: send('nextTab') },
        { label: 'Previous Tab', accelerator: 'Cmd+Shift+[', click: send('prevTab') },
      ],
    },
    {
      label: 'View',
      submenu: [
        { label: 'Search', accelerator: 'Cmd+F', click: send('search') },
        { label: 'Toggle Details', accelerator: 'Cmd+I', click: send('toggleDetails') },
        { type: 'separator' },
        ...(app.isPackaged ? [] : ([{ role: 'reload' }, { role: 'toggleDevTools' }] as MenuItemConstructorOptions[])),
        { role: 'togglefullscreen' },
      ],
    },
    { role: 'windowMenu' },
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

function createWindow(): void {
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 900,
    minHeight: 500,
    title: 'Moderateset',
    backgroundColor: '#141413',
    show: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      additionalArguments: [`--home=${homedir()}`],
    },
  })
  win.once('ready-to-show', () => win?.show())
  win.on('closed', () => (win = undefined))

  // Every way out (Cmd+Q, red button, Window › Close) closes this window first, so ask here.
  // Preventing the close also cancels a pending quit.
  let confirmed = false
  win.on('close', (e) => {
    const n = runningCount()
    if (confirmed || n === 0) return
    e.preventDefault()
    const answer = dialog.showMessageBoxSync(win!, {
      type: 'warning',
      buttons: ['Quit', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      message: n === 1 ? '1 session is running' : `${n} sessions are running`,
      detail: 'Quitting stops them. You can resume them later.',
    })
    if (answer !== 0) return
    confirmed = true
    closeAll()
    app.quit()
  })
  // Links open in the default browser, never inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https:')) void shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (e) => e.preventDefault())

  if (process.env.ELECTRON_RENDERER_URL) void win.loadURL(process.env.ELECTRON_RENDERER_URL)
  else void win.loadFile(join(__dirname, '../renderer/index.html'))
}

void app.whenReady().then(async () => {
  const userData = app.getPath('userData')
  const ipc = await setupIpc(join(userData, 'settings.json'), defaultSettings(homedir(), userData), () => win)
  buildMenu()
  createWindow()

  // Hold the quit until the last debounced edit is on disk, then exit.
  // app.exit, not app.quit: after will-quit was prevented, Electron ignores a second app.quit().
  app.on('will-quit', (e) => {
    e.preventDefault()
    ipc.stopWatching()
    closeAll()
    void ipc.flush().finally(() => app.exit(0))
  })
})
app.on('window-all-closed', () => app.quit())
