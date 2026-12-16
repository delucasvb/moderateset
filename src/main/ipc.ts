import { randomUUID } from 'node:crypto'
import { existsSync, statSync, watch, type FSWatcher } from 'node:fs'
import { mkdir, readdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { clipboard, dialog, ipcMain, Menu, shell, type BrowserWindow } from 'electron'
import { readTranscript, scanHistory, watchHistory, type HistoryCache } from './history'
import { readCodexTranscript, scanCodexHistory, watchCodexHistory } from './history/codex'
import { readVibeTranscript, scanVibeHistory, vibeHome } from './history/vibe'
import { listSlashCommands } from './commands'
import { listCodexModels } from './codexModels'
import { cleanCodexOptions } from '../shared/codex'
import { shellFolder } from './worktree'
import { closePty, followSession, isRunning, terminalSession, openPty, openSealedPty, resizePty, sealedRunning, SHELL_TERM, writePty } from './pty'
import { setupSnitcher } from './snitcher'
import { key } from './platform'
import { carryMeta, cleanOpenTabs, cleanPatch, continuations, latestOf, patchSettings, loadMeta, loadSettings, merge, saveMeta, writeJsonAtomic, type MetaMap, type NewSession } from './store'
import { resumeCommand } from '../shared/resume'
import { cleanDecision, clearReview, ownComment, readReview, REVIEW_FILE, reviewDefaults, saveState } from './review'
import { cleanSetup } from '../shared/review'
import { isProvider, sessionId, sessionProvider, STATUSES, type CodexOptions, type HistoryInfo, type Provider, type ReviewState, type ReviewView, type Session, type SessionAction, type Settings } from '../shared/types'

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
  const vibeDir = join(vibeHome(homedir()), 'logs', 'session')
  let settings = await loadSettings(settingsFile, defaults, claudeDir)
  onSettings(settings)
  let history: HistoryInfo[] = []
  let meta: MetaMap = {}
  let cache: HistoryCache = new Map()
  let codexCache: HistoryCache = new Map()
  let stopWatching = () => {}

  // Sessions started here that don't have history yet. Runtime only.
  const fresh = new Map<string, NewSession>()
  const vibeStarts = new Map<string, string>()
  const list = (): Session[] => {
    for (const h of history) fresh.delete(h.id) // history arrived
    return merge(history, meta, existsSync, [...fresh.values()]).map((s) => {
      const w = s.cwd && shellFolder(s.cwd, s.lastCwd)
      return w && w !== s.cwd ? { ...s, worktree: w } : s
    })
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
      const [claude, codex, vibe] = await Promise.all([
        scanHistory(settings.historyDir, cache), scanCodexHistory(settings.codexHistoryDir, codexCache), scanVibeHistory(vibeDir, vibeStarts),
      ])
      history = [...claude, ...codex, ...vibe]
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
    const stops = [watchHistory(settings.historyDir, changed), watchCodexHistory(settings.codexHistoryDir, changed), watchHistory(vibeDir, changed)]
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
  const snitcher = setupSnitcher({
    settings: () => settings,
    save: (patch) => {
      settings = { ...settings, ...patch }
      void saveSettings()
    },
    win,
    sealedRunning,
  })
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
    if (sessionProvider(current) === 'vibe') return history.some((h) => h.id === current) ? readVibeTranscript(current) : []
    return current.startsWith('codex:') ? readCodexTranscript(settings.codexHistoryDir, current) : readTranscript(settings.historyDir, current)
  })
  ipcMain.handle('meta:update', (_e, id: unknown, patch: unknown) => {
    if (typeof id !== 'string') return
    const clean = cleanPatch(patch)
    // A sealed Codex session's conversation is only in the sealed databases (and the reverse): fixed at the start.
    if (sessionProvider(id) !== 'claude') delete clean.sealed
    meta[id] = { ...meta[id], ...clean }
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
      { label: 'Copy Resume Command', enabled: canResume && !running, click: act('copy'), ...hint(key('Cmd+Shift+C', 'Ctrl+Shift+Alt+C')) },
      { label: 'Open Shell', enabled: canStart, click: act('shell'), ...hint(key('Cmd+T')) },
      ...(s.provider === 'vibe' ? [] : [{ label: s.review ? 'Review Again…' : 'Review…', enabled: canResume, click: act('review') }]),
      { label: s.pinned ? 'Unpin' : 'Pin', click: act('pin'), ...hint(key('Cmd+P')) },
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
      { label: onRight === true ? 'Move to the Left' : 'Split to the Right', enabled: canMove === true, click: act('moveTab'), ...hint(key('Cmd+D')) },
      { type: 'separator' },
      { label: 'Close Tab', click: act('closeTab'), ...hint(key('Cmd+W')) },
    ]).popup({ window: w })
  })

  // Right-click in a terminal. The roles act on the focused terminal, like Cmd+C and Cmd+V.
  ipcMain.handle('menu:terminal', (_e, hasSelection: unknown) => {
    const w = win()
    if (!w) return
    Menu.buildFromTemplate([
      { role: 'copy', enabled: hasSelection === true, accelerator: key('Cmd+C') },
      { role: 'paste', accelerator: key('Cmd+V') },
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
    if (h) return { id: h.id, cwd: h.cwd, lastCwd: h.lastCwd, isNew: false }
    const n = typeof id === 'string' ? fresh.get(latest(id)) : undefined
    return n && existsSync(n.cwd) ? { id: n.id, cwd: n.cwd, isNew: true } : undefined
  }

  // Launch overrides wait until the terminal starts; sent once, never on a resume.
  const pendingStarts = new Map<string, { prompt?: string; codex?: CodexOptions }>()
  ipcMain.handle('codex:models', () => listCodexModels(settings.codexHistoryDir))

  /** A new session in an existing folder, started by its terminal (with the opening prompt, if any). */
  function createSession(cwd: string, prompt: string, provider: Provider, codex: CodexOptions | undefined, sealed: boolean): string {
    const n: NewSession = { id: sessionId(provider, randomUUID()), provider, cwd: resolve(cwd), createdAt: new Date().toISOString() }
    if (prompt) {
      n.firstPrompt = prompt.replace(/\s+/g, ' ').slice(0, 500) // same shape as the history reader's
    }
    pendingStarts.set(n.id, { prompt: prompt || undefined, codex })
    if (provider === 'vibe') vibeStarts.set(n.id, n.cwd)
    fresh.set(n.id, n)
    meta[n.id] = { ...meta[n.id], status: 'In Progress', ...(sealed && { sealed: true }) } // new work; existing sessions default to Parked
    scheduleSave()
    push()
    return n.id
  }
  ipcMain.handle('session:new', async (_e, cwdIn: unknown, promptIn: unknown, providerIn: unknown, codexIn: unknown, sealed: unknown, askCreate: unknown) => {
    const provider = providerIn ?? settings.defaultProvider
    if (!isProvider(provider) || (provider === 'vibe' && sealed === true)) return undefined
    const cwd = typeof cwdIn === 'string' ? expandHome(cwdIn.trim()) : ''
    if (!isAbsolute(cwd)) return undefined
    if (!isDir(cwd) && askCreate === true) {
      try {
        statSync(cwd)
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
        const opts = { type: 'question' as const, buttons: ['Create folder', 'Cancel'], defaultId: 0, cancelId: 1, message: 'Folder does not exist. Create it?', detail: cwd }
        const w = win()
        const answer = w ? await dialog.showMessageBox(w, opts) : await dialog.showMessageBox(opts)
        if (answer.response !== 0) return undefined
        await mkdir(cwd, { recursive: true })
      }
    }
    if (!isDir(cwd)) return undefined
    const codex = provider === 'codex' ? cleanCodexOptions(codexIn) : undefined
    return createSession(cwd, typeof promptIn === 'string' ? promptIn.trim() : '', provider, codex, sealed === true)
  })

  // Review Desk (SPEC.md → Review Desk). A session under review runs the review-mr skill on its own work.
  // Its review files are in the folder its Claude Code started in; the renderer only names the session.
  const reviewDir = (sessionId: unknown) => {
    const h = startable(sessionId)
    return h && meta[h.id]?.review ? h.cwd : undefined
  }
  ipcMain.handle('review:defaults', (_e, sessionId: unknown) => {
    const h = startable(sessionId)
    return h && sessionProvider(h.id) !== 'vibe' ? reviewDefaults(h.cwd) : undefined
  })
  ipcMain.handle('review:start', async (_e, sessionId: unknown, setup: unknown, fresh: unknown) => {
    const h = startable(sessionId)
    const s = cleanSetup(setup)
    if (!h || sessionProvider(h.id) === 'vibe' || !s) return false
    if (fresh === true) {
      try {
        await clearReview(h.cwd)
      } catch (e) {
        console.error('clearing the earlier review failed', e)
        return false
      }
    }
    const started = fresh === true ? Date.now() : meta[h.id]?.review?.started
    meta[h.id] = { ...meta[h.id], review: { ...s, ...(started && { started }) } }
    scheduleSave()
    push()
    return true
  })
  ipcMain.handle('review:stop', (_e, sessionId: unknown) => {
    const h = startable(sessionId)
    if (!h || !meta[h.id]?.review) return
    delete meta[h.id].review
    scheduleSave()
    push()
  })
  // ponytail: one watcher per review folder, for the app's lifetime; a handful of reviews at most.
  const reviewWatchers = new Map<string, FSWatcher>()
  const watchReview = (reviewId: string, dir: string) => {
    if (reviewWatchers.has(dir)) return
    let t: ReturnType<typeof setTimeout> | undefined
    try {
      const w = watch(dir, (_ev, name) => {
        if (name !== REVIEW_FILE) return
        clearTimeout(t)
        t = setTimeout(() => send('review:changed', reviewId), 300) // the skill may write it in more than one go
      })
      // Without a listener, a watcher error (folder gone, too many open files) is uncaught and kills the main process.
      w.on('error', (e) => {
        console.error('watching', dir, 'failed', e)
        w.close()
        reviewWatchers.delete(dir)
      })
      reviewWatchers.set(dir, w)
    } catch (e) {
      console.error('watching', dir, 'failed', e)
    }
  }
  // Writes per folder run one after the other, so a fast click can't overtake a slower one.
  const reviewWrites = new Map<string, Promise<unknown>>()
  const changeReview = (reviewId: unknown, f: (v: ReviewView & { state: ReviewState }) => boolean): Promise<ReviewView | undefined> => {
    const dir = reviewDir(reviewId)
    if (!dir) return Promise.resolve(undefined)
    const next = (reviewWrites.get(dir) ?? Promise.resolve()).then(async () => {
      const v = await readReview(dir)
      if (!v.review || !f(v)) return v
      await saveState(dir, v.review, v.state)
      return v
    })
    reviewWrites.set(dir, next.catch(() => undefined))
    return next.catch((e) => {
      console.error('saving the review state failed', e)
      return undefined
    })
  }
  const known = (v: ReviewView, id: unknown): id is string =>
    typeof id === 'string' && [...(v.review?.comments ?? []), ...v.state.mine].some((c) => c.id === id)
  ipcMain.handle('review:get', async (_e, reviewId: unknown) => {
    const dir = reviewDir(reviewId)
    if (!dir || typeof reviewId !== 'string') return undefined
    watchReview(reviewId, dir)
    return readReview(dir)
  })
  ipcMain.handle('review:decide', (_e, reviewId: unknown, commentId: unknown, decision: unknown) =>
    changeReview(reviewId, (v) => {
      if (!known(v, commentId)) return false
      const d = decision === null ? undefined : cleanDecision(decision)
      if (decision !== null && !d) return false
      if (d) v.state.decisions[commentId] = d
      else delete v.state.decisions[commentId]
      return true
    }),
  )
  ipcMain.handle('review:addComment', (_e, reviewId: unknown, file: unknown, lineNo: unknown, body: unknown) =>
    changeReview(reviewId, (v) => {
      if (typeof body !== 'string' || !body.trim()) return false
      const path = typeof file === 'string' && file in v.review!.sources ? file : null
      const c = ownComment(path, typeof lineNo === 'number' ? lineNo : null, body.trim())
      v.state.mine.push(c)
      v.state.decisions[c.id] = { status: 'confirmed' }
      return true
    }),
  )
  ipcMain.handle('review:removeComment', (_e, reviewId: unknown, commentId: unknown) =>
    changeReview(reviewId, (v) => {
      if (typeof commentId !== 'string' || !v.state.mine.some((c) => c.id === commentId)) return false
      v.state.mine = v.state.mine.filter((c) => c.id !== commentId)
      delete v.state.decisions[commentId]
      return true
    }),
  )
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

  const pendingForks = new Map<string, { from: string; known: Set<string>; started: number; timer: ReturnType<typeof setTimeout> }>()
  const forkError = (termId: string) => send('session:forkError', termId,
    'Moderateset could not identify the new Codex fork. Restart Moderateset before opening these sessions to avoid opening the same conversation twice.')
  const clearPendingFork = (termId: string) => {
    const pending = pendingForks.get(termId)
    if (pending) clearTimeout(pending.timer)
    pendingForks.delete(termId)
  }

  // Codex confirms a fork in its TUI before its rollout and SQLite row may be visible.
  async function resolveFork(termId: string, from: string) {
    const pending = pendingForks.get(termId)
    if (!pending || pending.from !== from) {
      forkError(termId)
      return
    }
    clearTimeout(pending.timer)
    try {
      for (let attempt = 0; attempt < 10; attempt++) {
        await scan()
        if (terminalSession(termId) !== from || pendingForks.get(termId) !== pending) return
        const candidates = history.filter((h) => h.forkedFrom === from && !pending.known.has(h.id)
          && Date.parse(h.createdAt) >= pending.started - 2000)
        if (candidates.length > 1) break
        if (candidates.length === 1) {
          const to = candidates[0].id
          if (isRunning(to) || settings.openTabs.some((tab) => tab.id === to)) break
          followSession(from, to)
          pendingForks.delete(termId)
          push()
          send('session:fork', from, to)
          return
        }
        await new Promise((resolve) => setTimeout(resolve, 500))
      }
    } catch (error) {
      console.error('Finding Codex fork failed', error)
    }
    if (pendingForks.get(termId) === pending && terminalSession(termId) === from) {
      clearPendingFork(termId)
      forkError(termId)
    }
  }

  // A terminal id is a session id (Claude) or `<session id>:shell:<n>`. The session must be known.
  ipcMain.handle('pty:open', (_e, termId: unknown, cols: unknown, rows: unknown, sessionIn: unknown) => {
    if (typeof termId !== 'string') return false
    const shell = SHELL_TERM.exec(termId)
    const h = startable(shell ? shell[1] : typeof sessionIn === 'string' ? sessionIn : termId)
    if (!h) return false
    const kind = shell ? 'shell' : h.isNew ? 'new' : 'resume'
    const options = kind === 'new' ? pendingStarts.get(h.id) : undefined
    const cwd = kind === 'shell' ? shellFolder(h.cwd, h.lastCwd) : h.cwd
    const size = [Math.max(2, num(cols)) || 80, Math.max(2, num(rows)) || 24] as const
    const on = {
      data: (sid: string, data: string) => send('pty:data', sid, data),
      exit: (sid: string, code: number) => { clearPendingFork(sid); send('pty:exit', sid, code) },
      forkStarted: (sid: string, from: string) => {
        clearPendingFork(sid)
        const timer = setTimeout(() => {
          clearPendingFork(sid)
          if (terminalSession(sid) === from) forkError(sid)
        }, 30000)
        pendingForks.set(sid, { from, known: new Set(history.map((h) => h.id)), started: Date.now(), timer })
      },
      forkCreated: (sid: string, from: string) => void resolveFork(sid, from),
    }
    // Shells always run on the Mac; only the agent is sealed.
    const provider = sessionProvider(h.id)
    if (kind !== 'shell' && provider !== 'vibe' && meta[h.id]?.sealed) {
      pendingStarts.delete(h.id)
      void openSealedPty(termId, h.id, kind, cwd, ...size, on, options?.prompt, options?.codex, (t) => snitcher.ready(t, provider))
      return true
    }
    try {
      const opened = openPty(termId, h.id, kind, cwd, ...size, on, options?.prompt, settings.codexCommand, options?.codex)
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
    clearPendingFork(id)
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
      vibeStarts.delete(id)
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
    const cmd = resumeCommand(h.cwd, h.id, settings.codexCommand, meta[h.id]?.sealed === true)
    await clipboard.writeText(cmd)
    return cmd
  })

  return {
    /** Forget new sessions that never got a prompt. Call before quitting, once their terminals are closed. */
    dropUnstarted: () => dropUnstarted([...fresh.keys()]),
    /** Write pending edits now. Call before quitting. */
    flush: () => Promise.all([flush(), savingSettings]),
    stopWatching: () => {
      stopWatching()
      reviewWatchers.forEach((w) => w.close())
    },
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
  sealedByDefault: true,
})
