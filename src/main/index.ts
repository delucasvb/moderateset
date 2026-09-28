import { app, BrowserWindow, shell } from 'electron'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { setupIpc } from './ipc'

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
    void ipc.flush().finally(() => {
      flushed = true
      app.quit()
    })
  })
})
app.on('window-all-closed', () => app.quit())
