import { app, BrowserWindow, dialog, shell } from 'electron'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { setupIpc } from './ipc'
import { closeAll, runningCount } from './pty'

// ponytail: fixed paths until the settings dialog in milestone 5.
const HISTORY_DIR = join(homedir(), '.claude', 'projects')
let win: BrowserWindow | undefined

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
      additionalArguments: [`--home=${homedir()}`, `--history-dir=${HISTORY_DIR}`],
    },
  })
  win.once('ready-to-show', () => win?.show())
  win.on('closed', () => (win = undefined))

  // Every way out (Cmd+Q, red button, Cmd+W) closes this window first, so ask here.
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
  const ipc = await setupIpc(HISTORY_DIR, join(app.getPath('userData'), 'sessions.json'), () => win?.webContents)
  createWindow()

  // Hold the quit until the last debounced edit is on disk.
  let flushed = false
  app.on('will-quit', (e) => {
    if (flushed) return
    e.preventDefault()
    ipc.stopWatching()
    closeAll()
    void ipc.flush().finally(() => {
      flushed = true
      app.quit()
    })
  })
})
app.on('window-all-closed', () => app.quit())
