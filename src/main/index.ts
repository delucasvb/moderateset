import { app, BrowserWindow, dialog, ipcMain, Menu, shell, type MenuItemConstructorOptions } from 'electron'
import { mkdtempSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { defaultSettings, setupIpc } from './ipc'
import { basename } from 'node:path'
import { busy, closeAll } from './pty'
import { IS_MAC, key, USER_SHELL } from './platform'

import type { Command, QuickStart } from '../shared/types'
import { placeholders } from '../shared/quickstart'

declare const __BUILD_COMMIT__: string

let win: BrowserWindow | undefined

// `npm run proto`: a clickable prototype. No history, terminals, snitcher or settings; the renderer fakes them.
// The app keeps its own data (window sizes, local storage) in a temp folder, away from the real one.
const PROTO = !!process.env.VITE_PROTO
if (PROTO) app.setPath('userData', mkdtempSync(join(tmpdir(), 'moderateset-proto-')))
/** Set once IPC is up: stop processes, save edits, exit. Safe to call twice. */
let shutdown = () => app.exit(0)

const plural = (n: number, word: string) => (n === 0 ? '' : n === 1 ? `1 ${word}` : `${n} ${word}s`)

const send = (cmd: Command) => () => win?.webContents.send('command', cmd)

let quickStarts: QuickStart[] = []
const tilde = (p: string) => (p.startsWith(homedir()) ? '~' + p.slice(homedir().length) : p)

/** Quick starts as menu items; the first nine get ⌥⌘1–9 (bound in the app menu, shown as hints elsewhere). */
function quickStartItems(bind: boolean): MenuItemConstructorOptions[] {
  const items: MenuItemConstructorOptions[] = quickStarts.map((q, i) => ({
    label: q.name + (placeholders(q.prompt).length ? '…' : ''), // "…": asks for values first
    sublabel: q.prompt.split('\n')[0].slice(0, 60) || tilde(q.folder),
    toolTip: `${q.prompt ? q.prompt.slice(0, 200) + '\n' : ''}in ${tilde(q.folder)}`,
    click: () => win?.webContents.send('quickstart:run', i),
    ...(i < 9 ? { accelerator: key(`Alt+Cmd+${i + 1}`), registerAccelerator: bind } : {}),
  }))
  if (!items.length) items.push({ label: 'No quick starts yet', enabled: false })
  return [...items, { type: 'separator' }, { label: 'Manage Quick Starts…', click: send('settings') }]
}

// The ▾ next to New session: the same list, as a popup under the button.
ipcMain.handle('menu:quickStarts', (_e, x: unknown, y: unknown) => {
  if (!win || typeof x !== 'number' || typeof y !== 'number') return
  Menu.buildFromTemplate(quickStartItems(false)).popup({ window: win, x: Math.round(x), y: Math.round(y) })
})

// Shortcuts live in the menu so they work while the terminal has focus.
// Enter (Play) is handled in the renderer: as a menu key it would break typing.
function buildMenu() {
  const template: MenuItemConstructorOptions[] = [
    IS_MAC
      ? {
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
        }
      : { label: 'File', submenu: [{ label: 'Settings…', accelerator: key('Cmd+,'), click: send('settings') }, { type: 'separator' }, { role: 'quit' }] },
    // Linux: plain Ctrl+C/V must reach the terminal; text fields handle them on their own.
    IS_MAC
      ? { role: 'editMenu' }
      : { label: 'Edit', submenu: [{ role: 'copy', accelerator: 'Ctrl+Shift+C' }, { role: 'paste', accelerator: 'Ctrl+Shift+V' }] },
    {
      label: 'Session',
      submenu: [
        { label: 'New Session…', accelerator: key('Cmd+N'), click: send('newSession') },
        { label: 'Quick Starts', submenu: quickStartItems(true) },
        { type: 'separator' },
        { label: 'Copy Resume Command', accelerator: key('Cmd+Shift+C', 'Ctrl+Shift+Alt+C'), click: send('copy') },
        { label: 'Pin / Unpin', click: send('pin') },
        { type: 'separator' },
        { label: 'Close Tab or Shell', accelerator: key('Cmd+W'), click: send('closeTab') },
        { label: 'Move Tab to Other Side', accelerator: key('Cmd+D'), click: send('moveToOtherSide') },
        { label: 'Focus Left Side', accelerator: key('Cmd+Alt+Left', 'Ctrl+Shift+PageUp'), click: send('focusLeft') },
        { label: 'Focus Right Side', accelerator: key('Cmd+Alt+Right', 'Ctrl+Shift+PageDown'), click: send('focusRight') },
        { label: 'Next Tab', accelerator: key('Cmd+Shift+]'), click: send('nextTab') },
        { label: 'Previous Tab', accelerator: key('Cmd+Shift+['), click: send('prevTab') },
        { type: 'separator' },
        { label: 'New Shell', accelerator: key('Cmd+T'), click: send('newShell') },
        { label: 'Toggle Shell Panel', accelerator: 'Ctrl+`', click: send('toggleShells') },
        { label: 'Next Shell', accelerator: key('Cmd+Alt+]'), click: send('nextShell') },
        { label: 'Previous Shell', accelerator: key('Cmd+Alt+['), click: send('prevShell') },
      ],
    },
    {
      label: 'View',
      submenu: [
        { label: 'Search', accelerator: key('Cmd+F'), click: send('search') },
        { label: 'Command Palette…', accelerator: key('Cmd+P'), click: send('palette') },
        // Same, as in VS Code; hidden, a menu item has one shortcut.
        ...(IS_MAC ? ([{ label: 'Command Palette…', accelerator: 'Cmd+Shift+P', click: send('palette'), visible: false, acceleratorWorksWhenHidden: true }] as MenuItemConstructorOptions[]) : []),
        { label: 'Toggle Sessions', accelerator: key('Cmd+B'), click: send('toggleSessions') },
        { label: 'Toggle Details', accelerator: key('Cmd+I'), click: send('toggleDetails') },
        { type: 'separator' },
        ...(app.isPackaged ? [] : ([{ role: 'reload' }, { role: 'toggleDevTools' }] as MenuItemConstructorOptions[])),
        { role: 'togglefullscreen' },
      ],
    },
    // Linux: its Close (Ctrl+W) and Minimize (Ctrl+M) would fire in text fields; the window frame has these buttons.
    ...(IS_MAC ? ([{ role: 'windowMenu' }] as MenuItemConstructorOptions[]) : []),
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

function createWindow(): void {
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 900,
    minHeight: 500,
    title: PROTO ? 'Moderateset (prototype)' : 'Moderateset',
    backgroundColor: '#141413',
    // macOS: our own top row is the title bar, tabs sit next to the window buttons, centred in its 44 px. Linux keeps its frame.
    ...(IS_MAC ? { titleBarStyle: 'hiddenInset' as const, trafficLightPosition: { x: 16, y: 15 } } : { autoHideMenuBar: true }),
    show: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      additionalArguments: [`--home=${homedir()}`, `--shell=${basename(USER_SHELL)}`],
    },
  })
  win.once('ready-to-show', () => win?.show())
  win.on('closed', () => (win = undefined))
  // Full screen hides the window buttons, so the renderer can drop the space it keeps for them.
  win.on('enter-full-screen', () => win?.webContents.send('window:fullscreen', true))
  win.on('leave-full-screen', () => win?.webContents.send('window:fullscreen', false))

  // Every way out (Cmd+Q, red button, Window › Close) closes this window first, so ask here, and only
  // when quitting would interrupt work: open tabs reopen and sessions resume at the next launch anyway.
  // Preventing the close also cancels a pending quit.
  let confirmed = false
  win.on('close', (e) => {
    const { sessions, commands } = busy()
    if (confirmed || sessions + commands.length === 0) return
    e.preventDefault()
    const what = [
      sessions ? `An agent is working in ${plural(sessions, 'session')}` : '',
      commands.length ? `${[...new Set(commands)].join(', ')} ${commands.length === 1 ? 'is' : 'are'} running in ${plural(commands.length, 'shell')}` : '',
    ]
    const answer = dialog.showMessageBoxSync(win!, {
      type: 'warning',
      buttons: ['Quit', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      message: what.filter(Boolean).join(', and '),
      detail: `Quitting interrupts ${sessions + commands.length === 1 ? 'it' : 'them'}. Your tabs reopen next time and sessions resume.`,
    })
    if (answer !== 0) return
    confirmed = true
    // Not app.quit(): when this close was part of a quit, Electron ignores a new quit request.
    shutdown()
  })
  // Links open in the default browser, never inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  // Renderer errors and crashes go to the app's own output too: otherwise a blank window is all you see.
  win.webContents.on('console-message', (e) => {
    if (e.level === 'error') console.error(`[renderer] ${e.message} (${e.sourceId}:${e.lineNumber})`)
  })
  win.webContents.on('render-process-gone', (_e, d) => console.error(`[renderer] gone: ${d.reason} (exit code ${d.exitCode})`))

  if (process.env.ELECTRON_RENDERER_URL) void win.loadURL(process.env.ELECTRON_RENDERER_URL)
  else void win.loadFile(join(__dirname, '../renderer/index.html'))
}

void app.whenReady().then(async () => {
  if (IS_MAC && __BUILD_COMMIT__) {
    app.setAboutPanelOptions({ applicationVersion: app.getVersion(), version: __BUILD_COMMIT__ })
  }
  if (PROTO) {
    buildMenu()
    createWindow()
    return
  }
  const userData = app.getPath('userData')
  // The menu lists the quick starts, so it's rebuilt whenever settings change.
  const ipc = await setupIpc(join(userData, 'settings.json'), defaultSettings(homedir(), userData), () => win, (s) => {
    quickStarts = s.quickStarts
    buildMenu()
  })
  createWindow()

  // Hold the quit until the last debounced edit is on disk, then exit.
  // Every quit ends here. app.exit, not app.quit: Electron ignores a second quit request.
  let exiting: Promise<void> | undefined
  shutdown = () => {
    exiting ??= (async () => {
      ipc.stopWatching()
      await closeAll()
      await ipc.dropUnstarted()
      await ipc.flush()
    })().finally(() => app.exit(0))
  }
  app.on('will-quit', (e) => {
    e.preventDefault()
    shutdown()
  })
})
app.on('window-all-closed', () => app.quit())
