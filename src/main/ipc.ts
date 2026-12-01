import { randomUUID } from 'node:crypto'
import { existsSync, statSync } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { clipboard, dialog, ipcMain, Menu, shell, type BrowserWindow } from 'electron'
import { readTranscript, scanHistory, watchHistory, type HistoryCache } from './history'
import { readCodexTranscript, scanCodexHistory, watchCodexHistory } from './history/codex'
import { listSlashCommands } from './commands'
import { listCodexModels } from './codexModels'
import { cleanCodexOptions } from '../shared/codex'
import { closePty, followSession, isRunning, openPty, resizePty, SHELL_TERM, writePty } from './pty'
import { carryMeta, cleanOpenTabs, cleanPatch, continuations, latestOf, patchSettings, loadMeta, loadSettings, merge, saveMeta, writeJsonAtomic, type MetaMap, type NewSession } from './store'
import { resumeCommand } from '../shared/resume'
import { STATUSES, type CodexOptions, type HistoryInfo, type Session, type SessionAction, type Settings } from '../shared/types'

const SAVE_DELAY_MS = 300

const expandHome = (p: string) => (p === '~' || p.startsWith('~/') ? homedir() + p.slice(1) : p)
function isDir(p: string) {
  try {
    return statSync(p).isDirectory()
  } catch {
    return false
  }
}

/** Owns settings and the merged session list, and serves them to the renderer. */
export async function setupIpc(
  settingsFile: string,
  defaults: Settings,
  win: () => BrowserWindow | undefined,
  /** Called with the settings at start and after every change (e.g. to rebuild the menu). */
  onSettings: (s: Settings) => void,
) {
  const send = (channel: string, ...args: unknown[]) => win()?.webContents.send(channel, ...args)
  const claudeDir = join(homedir(), '.claude') // read-only, always
  let settings = await loadSettings(settingsFile, defaults, claudeDir)
  onSettings(settings)
  let history: HistoryInfo[] = []
  let meta: MetaMap = {}
  let cache: HistoryCache = new Map()
  let codexCache: HistoryCache = new Map()
  let stopWatching = () => {}

  // Sessions started here that don't have history yet. Runtime only.
  const fresh = new Map<string, NewSession>()
  const list = (): Session[] => {
    for (const h of history) fresh.delete(h.id) // history arrived
    return merge(history, meta, existsSync, [...fresh.values()])
  }
  const push = () => send('sessions:changed', list())

  /** After every scan: labels and running terminals follow conversations Claude Code continued under a new id. */
  function followContinuations() {
    const next = continuations(history)
    if (carryMeta(meta, next)) scheduleSave()
    for (const old of next.keys()) {
      followSession(old, latestOf(old, next))
      fresh.delete(old)
    }
  }
  /** The newest session of the conversation `id` belongs to. */
  const latest = (id: string) => latestOf(id, continuations(history))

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

  let scanning = Promise.resolve()
  function scan() {
    scanning = scanning.catch(() => {}).then(async () => {
      const [claude, codex] = await Promise.all([scanHistory(settings.historyDir, cache), scanCodexHistory(settings.codexHistoryDir, codexCache)])
      history = [...claude, ...codex]
      followContinuations()
    })
    return scanning
  }

  async function switchHistoryDirs() {
    stopWatching()
    cache = new Map()
    codexCache = new Map()
    await scan()
    // ponytail: whole-list push on every change; fine for hundreds of sessions.
    const changed = () => void scan().then(push).catch((e) => console.error('scanning history failed', e))
    const stops = [watchHistory(settings.historyDir, changed), watchCodexHistory(settings.codexHistoryDir, changed)]
    stopWatching = () => stops.forEach((stop) => stop())
  }

  /** An existing file at the new place wins (e.g. synced from another Mac); otherwise ours moves there. */
  async function switchMetaFile(file: string, carryOver: boolean) {
    await flush()
    if (carryOver && !existsSync(file)) await saveMeta(file, meta)
    meta = await loadMeta(file)
    followContinuations()
  }

  await switchHistoryDirs()
  await switchMetaFile(settings.metaFile, false)

  let savingSettings = Promise.resolve()
  const saveSettings = () => {
    const next = settings
    savingSettings = savingSettings.then(() => writeJsonAtomic(settingsFile, next)).catch((e) => console.error('saving settings failed', e))
    return savingSettings
  }
  ipcMain.handle('settings:get', () => settings)
  ipcMain.handle('settings:set', async (_e, patch: unknown) => {
    const next = patchSettings(settings, patch, defaults, claudeDir)
    const prev = settings
    settings = next
    if (next.metaFile !== prev.metaFile) await switchMetaFile(next.metaFile, true)
    const historyChanged = next.historyDir !== prev.historyDir || next.codexHistoryDir !== prev.codexHistoryDir
    if (historyChanged) await switchHistoryDirs()
    await saveSettings()
    if (next.metaFile !== prev.metaFile || historyChanged) push()
    onSettings(settings)
    return settings
  })
  ipcMain.on('tabs:save', (_e, tabs: unknown, active: unknown) => {
    settings = { ...settings, openTabs: cleanOpenTabs(tabs), activeTab: typeof active === 'string' ? active : undefined }
    void saveSettings()
  })
  ipcMain.handle('commands:list', (_e, folder: unknown) =>
    listSlashCommands(typeof folder === 'string' && folder.trim() ? expandHome(folder.trim()) : undefined),
  )
  ipcMain.handle('dialog:askMarkDone', async (_e, title: unknown) => {
    const w = win()
    const opts = {
      type: 'question' as const,
      buttons: ['Mark as Done', 'Keep Status', 'Cancel'],
      defaultId: 0,
      cancelId: 2,
      message: `Is “${typeof title === 'string' ? title.slice(0, 120) : 'this session'}” done?`,
      detail: 'Closing the tab ends the agent and its shells.',
      checkboxLabel: 'Don’t ask again',
    }
    const r = w ? await dialog.showMessageBox(w, opts) : await dialog.showMessageBox(opts)
    return { choice: (['done', 'keep', 'cancel'] as const)[r.response], dontAskAgain: r.checkboxChecked }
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
  // Read-only: the conversation of one session, for in-session search.
  ipcMain.handle('history:transcript', (_e, id: unknown) => {
    if (typeof id !== 'string') return []
    const current = latest(id)
    return current.startsWith('codex:') ? readCodexTranscript(settings.codexHistoryDir, current) : readTranscript(settings.historyDir, current)
  })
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
    const canStart = !!startable(s.id)
    const canResume = !!resumable(s.id) // Copy needs history: `--resume` fails before the first prompt
    const running = isRunning(s.id)
    const hint = (accelerator: string) => ({ accelerator, registerAccelerator: false }) // shown, not bound
    Menu.buildFromTemplate([
      { label: 'Resume', enabled: canStart && !running, click: act('resume'), ...hint('Enter') },
      { label: 'Open to the Side', enabled: canStart && !running, click: act('side') },
      { label: 'Copy Resume Command', enabled: canResume && !running, click: act('copy'), ...hint('Cmd+Shift+C') },
      { label: 'Open Shell', enabled: canStart, click: act('shell'), ...hint('Cmd+T') },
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

  // Right-click on a tab. The renderer knows the groups, so it says which side the tab is on.
  ipcMain.handle('menu:tab', (_e, id: unknown, onRight: unknown, canMove: unknown) => {
    const w = win()
    if (typeof id !== 'string' || !w) return
    const act = (action: SessionAction) => () => send('session:action', action, id)
    const hint = (accelerator: string) => ({ accelerator, registerAccelerator: false })
    Menu.buildFromTemplate([
      { label: onRight === true ? 'Move to the Left' : 'Split to the Right', enabled: canMove === true, click: act('moveTab'), ...hint('Cmd+D') },
      { type: 'separator' },
      { label: 'Close Tab', click: act('closeTab'), ...hint('Cmd+W') },
    ]).popup({ window: w })
  })

  // Right-click in a terminal. The roles act on the focused terminal, like Cmd+C and Cmd+V.
  ipcMain.handle('menu:terminal', (_e, hasSelection: unknown) => {
    const w = win()
    if (!w) return
    Menu.buildFromTemplate([
      { role: 'copy', enabled: hasSelection === true },
      { role: 'paste' },
    ]).popup({ window: w })
  })
  ipcMain.handle('clipboard:read', () => clipboard.readText())
  ipcMain.on('clipboard:write', (_e, text: unknown) => {
    if (typeof text === 'string' && text.length <= 1_000_000) void clipboard.writeText(text)
  })

  /** Session that can be resumed: known to history and its folder still exists. Always the newest of its conversation. */
  const resumable = (id: unknown) => {
    const h = typeof id === 'string' ? history.find((x) => x.id === latest(id)) : undefined
    return h && existsSync(h.cwd) ? h : undefined
  }
  /** Like resumable, but also a new session without history yet. */
  const startable = (id: unknown) => {
    const h = resumable(id)
    if (h) return { id: h.id, cwd: h.cwd, isNew: false }
    const n = typeof id === 'string' ? fresh.get(latest(id)) : undefined
    return n && existsSync(n.cwd) ? { id: n.id, cwd: n.cwd, isNew: true } : undefined
  }

  // Launch overrides wait until the terminal starts; sent once, never on a resume.
  const pendingStarts = new Map<string, { prompt?: string; codex?: CodexOptions }>()
  ipcMain.handle('codex:models', () => listCodexModels(settings.codexHistoryDir))

  ipcMain.handle('session:new', (_e, cwdIn: unknown, promptIn: unknown, providerIn: unknown, codexIn: unknown) => {
    const provider = providerIn ?? settings.defaultProvider
    if (provider !== 'claude' && provider !== 'codex') return undefined
    const cwd = typeof cwdIn === 'string' ? expandHome(cwdIn.trim()) : ''
    if (!isAbsolute(cwd) || !isDir(cwd)) return undefined
    const prompt = typeof promptIn === 'string' ? promptIn.trim() : ''
    const n: NewSession = { id: `${provider === 'codex' ? 'codex:' : ''}${randomUUID()}`, provider, cwd: resolve(cwd), createdAt: new Date().toISOString() }
    if (prompt) {
      n.firstPrompt = prompt.replace(/\s+/g, ' ').slice(0, 500) // same shape as the history reader's
    }
    pendingStarts.set(n.id, { prompt: prompt || undefined, codex: provider === 'codex' ? cleanCodexOptions(codexIn) : undefined })
    fresh.set(n.id, n)
    meta[n.id] = { ...meta[n.id], status: 'In Progress' } // new work; existing sessions default to Parked
    scheduleSave()
    push()
    return n.id
  })
  const num = (n: unknown) => (typeof n === 'number' && isFinite(n) ? n : 0)

  // Folder autocomplete for the new-session dialog: subfolders of the typed path that start with its last part.
  ipcMain.handle('fs:listDirs', async (_e, partialIn: unknown) => {
    const partial = typeof partialIn === 'string' ? expandHome(partialIn) : ''
    if (!isAbsolute(partial)) return []
    const [dir, stem] = partial.endsWith('/') ? [partial, ''] : [dirname(partial), basename(partial)]
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
    return entries
      .filter((d) => (d.isDirectory() || (d.isSymbolicLink() && isDir(join(dir, d.name)))) && (stem.startsWith('.') || !d.name.startsWith('.')))
      .filter((d) => d.name.toLowerCase().startsWith(stem.toLowerCase()))
      .map((d) => join(dir, d.name))
      .sort((a, b) => a.localeCompare(b))
      .slice(0, 50)
  })

  // A terminal id is a session id (Claude) or `<session id>:shell:<n>`. The session must be known.
  ipcMain.handle('pty:open', (_e, termId: unknown, cols: unknown, rows: unknown) => {
    if (typeof termId !== 'string') return false
    const shell = SHELL_TERM.exec(termId)
    const h = startable(shell ? shell[1] : termId)
    if (!h) return false
    const kind = shell ? 'shell' : h.isNew ? 'new' : 'resume'
    const options = kind === 'new' ? pendingStarts.get(h.id) : undefined
    try {
      const opened = openPty(termId, h.id, kind, h.cwd, Math.max(2, num(cols)) || 80, Math.max(2, num(rows)) || 24, {
        data: (sid, data) => send('pty:data', sid, data),
        exit: (sid, code) => send('pty:exit', sid, code),
      }, options?.prompt, settings.codexCommand, options?.codex)
      if (opened && !shell) pendingStarts.delete(h.id)
      return opened
    } catch (e) {
      send('pty:data', termId, `\r\nCould not start terminal: ${String(e)}\r\n`)
      send('pty:exit', termId, 1)
      return false
    }
  })
  ipcMain.on('pty:write', (_e, id: unknown, data: unknown) => typeof id === 'string' && typeof data === 'string' && writePty(id, data))
  ipcMain.on('pty:resize', (_e, id: unknown, cols: unknown, rows: unknown) => typeof id === 'string' && resizePty(id, num(cols), num(rows)))
  ipcMain.on('pty:close', (_e, id: unknown) => {
    if (typeof id !== 'string') return
    closePty(id)
    if (fresh.has(id)) void dropUnstarted([id]).catch((e) => console.error('checking new session failed', e))
  })

  /**
   * New sessions closed before their first prompt have nothing to resume: drop them.
   * Rescan first, so a prompt written just now isn't lost to the watcher's debounce.
   */
  async function dropUnstarted(ids: string[]) {
    await scan()
    const gone = ids.filter((id) => !history.some((x) => x.id === latest(id)) && fresh.delete(id))
    gone.forEach((id) => {
      delete meta[id]
      pendingStarts.delete(id)
    })
    if (!gone.length) return
    scheduleSave()
    push()
  }

  // By session id, never a raw path from the renderer. Resolves to an error message, or '' on success.
  ipcMain.handle('shell:openFolder', async (_e, id: unknown) => {
    const h = startable(id)
    return h ? shell.openPath(h.cwd) : 'Folder no longer exists'
  })

  // Refused while the session runs in a tab: a second resume would fork the conversation.
  ipcMain.handle('copy:resume', async (_e, id: unknown) => {
    const h = resumable(id)
    if (!h || isRunning(h.id)) return undefined
    const cmd = resumeCommand(h.cwd, h.id, settings.codexCommand)
    await clipboard.writeText(cmd)
    return cmd
  })

  return {
    /** Forget new sessions that never got a prompt. Call before quitting, once their terminals are closed. */
    dropUnstarted: () => dropUnstarted([...fresh.keys()]),
    /** Write pending edits now. Call before quitting. */
    flush: () => Promise.all([flush(), savingSettings]),
    stopWatching: () => stopWatching(),
  }
}

export const defaultSettings = (home: string, userData: string): Settings => ({
  historyDir: join(home, '.claude', 'projects'),
  codexHistoryDir: join(process.env.CODEX_HOME || join(home, '.codex'), 'sessions'),
  codexCommand: 'codex',
  defaultProvider: 'claude',
  metaFile: join(userData, 'sessions.json'),
  terminalFont: '"IBM Plex Mono", Menlo, monospace',
  terminalFontSize: 13,
  hideDone: false,
  askDoneOnClose: true,
  quickStarts: [],
  openTabs: [],
})
