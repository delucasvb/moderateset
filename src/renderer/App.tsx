import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import type { CodexOptions, Command, Meta, OpenTab, Provider, QuickStart, ReviewSetup, Session, Settings } from '../shared/types'
import { placeholders } from '../shared/quickstart'
import { QuickStartDialog } from './QuickStartDialog'
import { CommandPalette } from './CommandPalette'
import { sortSessions } from '../shared/order'
import { Details } from './Details'
import { api, cannotCopy, cannotResume, keyHint, title } from './format'
import { buildSearch } from './search'
import { focusTerm, restart, writeNote } from './Terminal'
import { SessionList, type Filter } from './SessionList'
import { NewSessionDialog } from './NewSessionDialog'
import { SettingsDialog } from './SettingsDialog'
import { NotOpen, Workspace, type Space } from './Workspace'
import { Tabs } from './Tabs'
import { ReviewDesk } from './ReviewDesk'
import { ReviewDialog } from './ReviewDialog'
import { reviewCommand } from '../shared/review'
import { PanelIcon } from './icons'
import { closeIn, groupOf, moveToOther, openIn, renameIn, withActive, type Group } from './groups'
import { loadSize, saveSize } from './resize'

const SPLIT_LEFT = 'splitLeft'

const isShell = (termId: string) => termId.includes(':shell:')

/** Call `then` once a just-started Claude Code is ready: it printed something, then nothing for 2 s. Gives up after a minute. */
function whenStarted(termId: string, lastOutput: (id: string) => number, then: () => void) {
  const started = Date.now()
  const t = setInterval(() => {
    const last = lastOutput(termId)
    if (Date.now() - started > 60_000) clearInterval(t)
    else if (last > started && Date.now() - last > 2000) {
      clearInterval(t)
      then()
    }
  }, 500)
}

/** Maps a session id to the newest id of its conversation (see Session.continuedFrom). */
function newestIds(sessions: Session[]): (id: string) => string {
  const to = new Map(sessions.flatMap((s) => (s.continuedFrom ?? []).map((old) => [old, s.id] as const)))
  return (id) => to.get(id) ?? id
}

// Folder of the last new session, remembered per machine as the picker's starting point.
const lastFolder = () => {
  try {
    return localStorage.getItem('lastNewSessionFolder') ?? undefined
  } catch {
    return undefined
  }
}
const rememberFolder = (dir: string) => {
  try {
    localStorage.setItem('lastNewSessionFolder', dir)
  } catch {
    // not remembered; the picker starts at home next time
  }
}

/** Spaces without one shell; the active shell moves to the last one left. */
function withoutShell(all: Record<string, Space>, termId: string): Record<string, Space> {
  const sessionId = Object.keys(all).find((k) => all[k].shells.includes(termId))
  const sp = sessionId && all[sessionId]
  if (!sp) return all
  const shells = sp.shells.filter((t) => t !== termId)
  return { ...all, [sessionId]: { ...sp, shells, activeShell: sp.activeShell === termId ? shells.at(-1) : sp.activeShell } }
}

export function App() {
  const [sessions, setSessions] = useState<Session[]>([])
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('All')
  const [selectedId, setSelectedId] = useState<string>()
  // One tab per session with open terminals (Claude Code and/or shells), in one group or two side by side.
  const [groups, setGroups] = useState<Group[]>([{ tabs: [] }])
  // The group the keyboard, the list selection and the details belong to (while the selection is open in a tab, its group).
  const [focused, setFocused] = useState(0)
  const [splitLeft, setSplitLeft] = useState(() => loadSize(SPLIT_LEFT))
  const tabs = groups.flatMap((g) => g.tabs)
  const [spaces, setSpaces] = useState<Record<string, Space>>({})
  // Claude Code terminals whose process ended by itself. The tab stays, but no longer counts as running.
  const [forkErrors, setForkErrors] = useState<Record<string, string>>({})
  const [exited, setExited] = useState<Set<string>>(new Set())
  const [waitingTerms, setWaitingTerms] = useState<Set<string>>(new Set())
  const setWaiting = useCallback((termId: string, waiting: boolean) => {
    setWaitingTerms((all) => {
      if (all.has(termId) === waiting) return all
      const next = new Set(all)
      if (waiting) next.add(termId)
      else next.delete(termId)
      return next
    })
  }, [])
  const [detailsOpen, setDetailsOpen] = useState(true)
  const [listOpen, setListOpen] = useState(true)
  const [toast, setToast] = useState<{ title: string; detail?: string }>()
  const [settings, setSettings] = useState<Settings>()
  const [settingsOpen, setSettingsOpen] = useState(false)
  const searchRef = useRef<HTMLInputElement>(null)
  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const shellCounter = useRef(0)
  const agentCounter = useRef(0)
  useEffect(() => () => clearTimeout(toastTimer.current), [])

  // Tabs open at the last quit reopen once, at launch. Until then nothing is saved over them.
  const [restored, setRestored] = useState(false)
  useEffect(() => {
    void Promise.all([api.listSessions(), api.getSettings()]).then(([all, st]) => {
      setSessions(all)
      setSettings(st)
      const to = newestIds(all)
      const open = st.openTabs
        .map((t) => ({ ...t, id: to(t.id) }))
        .filter((t, i, list) => {
          const s = all.find((x) => x.id === t.id)
          return s && !cannotResume(s) && list.findIndex((x) => x.id === t.id) === i
        })
      const gs = [0, 1].map((g) => {
        const ts = open.filter((t) => t.group === g)
        return { tabs: ts.map((t) => t.id), active: (ts.find((t) => t.active) ?? ts.at(-1))?.id }
      })
      setGroups(gs[0].tabs.length ? (gs[1].tabs.length ? gs : [gs[0]]) : gs[1].tabs.length ? [gs[1]] : [{ tabs: [] }])
      if (gs[0].tabs.length && gs[1].tabs.length) setDetailsOpen(false) // as when splitting: two terminals need the room
      const restoredSpaces: Record<string, Space> = Object.fromEntries(
        open.map((t) => {
          const shells = Array.from({ length: t.shells }, () => `${t.id}:shell:${++shellCounter.current}`)
          return [t.id, { term: t.id, claude: t.claude, shells, activeShell: shells.at(-1), panelOpen: t.panelOpen }]
        }),
      )
      setSpaces(restoredSpaces)
      const front = st.activeTab && restoredSpaces[to(st.activeTab)]
      if (front) {
        setSelectedId(front.term)
        focusTerm(front.claude ? front.term : (front.activeShell ?? front.term))
      }
      setRestored(true)
    })
    // Claude Code may continue a conversation under a new session id: its tab, terminals and selection follow.
    const stopSessions = api.onSessions((all) => {
      setSessions(all)
      const to = newestIds(all)
      setGroups((gs) => renameIn(gs, to))
      setSpaces((sp) => Object.fromEntries(Object.entries(sp).map(([k, v]) => [to(k), v])))
      setSelectedId((id) => id && to(id))
    })
    const stopFork = api.onFork((from, to) => {
      setGroups((gs) => renameIn(gs, (id) => id === from ? to : id))
      setSpaces((all) => {
        if (!all[from] || all[to]) return all
        const next = { ...all, [to]: all[from] }
        delete next[from]
        return next
      })
      setSelectedId((id) => id === from ? to : id)
    })
    const stopForkError = api.onForkError((id, message) => setForkErrors((all) => ({ ...all, [id]: message })))
    return () => { stopSessions(); stopFork(); stopForkError() }
  }, [])
  const changeSettings = (p: Partial<Settings>) => void api.setSettings(p).then(setSettings)

  const updateSpace = (id: string, f: (s: Space) => Space) =>
    setSpaces((all) => ({ ...all, [id]: f(all[id] ?? { term: id, claude: false, shells: [], panelOpen: true }) }))
  // Current state for the one-time pty exit listener.
  const spacesRef = useRef(spaces)
  const activeRef = useRef<string>(undefined)

  useEffect(
    () =>
      api.pty.onExit((termId, code) => {
        // A shell that exits (e.g. `exit`) closes its sub-tab. Claude Code keeps its tab with a note.
        if (isShell(termId)) {
          const owner = Object.values(spacesRef.current).find((sp) => sp.shells.includes(termId))
          setSpaces((all) => withoutShell(all, termId))
          if (owner?.claude && owner.term === (activeRef.current && spacesRef.current[activeRef.current]?.term)) focusTerm(owner.term)
          return
        }
        writeNote(termId, `Agent exited${code ? ` (code ${code})` : ''}. Press Play to resume again.`)
        setWaiting(termId, false)
        setExited((x) => new Set(x).add(termId))
      }),
    [setWaiting],
  )
  const clearExited = (id: string) =>
    setExited((x) => {
      const n = new Set(x)
      n.delete(id)
      return n
    })

  const find = (id?: string) => sessions.find((s) => s.id === id)
  const isRunning = (id: string) => !!spaces[id]?.claude && !exited.has(spaces[id].term)
  // Optimistic: update and re-sort locally, persist in main. Main only pushes on history changes.
  const patch = (id: string, p: Partial<Meta>) => {
    setSessions((all) => sortSessions(all.map((s) => (s.id === id ? { ...s, ...p } : s))))
    void api.updateMeta(id, p)
  }
  const reorder = (ids: string[]) => {
    const order = new Map(ids.map((id, i) => [id, i]))
    setSessions((all) => sortSessions(all.map((s) => (order.has(s.id) ? { ...s, order: order.get(s.id) } : s))))
    void api.reorder(ids)
  }

  // Search ranks by relevance; without a query the list keeps its manual order.
  const search = useMemo(() => buildSearch(sessions, api.home), [sessions])
  const q = query.trim()
  const byId = new Map(sessions.map((s) => [s.id, s]))
  // "Hide Done" only applies to the plain list: search and the Done filter still find them.
  const hideDone = !!settings?.hideDone && !q && filter === 'All'
  const visible = (q ? search(q).map((id) => byId.get(id)!) : sessions).filter(
    (s) => (filter === 'All' || s.status === filter) && !(hideDone && s.status === 'Done'),
  )

  const selOpen = groupOf(groups, selectedId)
  const focusedGroup = selOpen >= 0 ? selOpen : Math.min(focused, groups.length - 1)
  if (selOpen >= 0 && focused !== selOpen) setFocused(selOpen)
  /** Open a tab in the focused group, or in the other one (`side`), which is created on the right if needed. */
  const openTab = (id: string, side = false) =>
    setGroups((gs) => openIn(gs, id, side ? (gs.length === 2 ? 1 - focusedGroup : 1) : Math.min(focusedGroup, gs.length - 1)))
  /** Select a session in the list. If it's open in a tab, that tab comes to the front and its group gets focus. */
  /**
   * `keyboard`: also put the keyboard in its Claude Code terminal (or its shell when Claude isn't open). Callers that
   * focus something else (a new shell; a click, which focuses what it lands on) pass false.
   */
  const select = (id?: string, keyboard = true) => {
    setSelectedId(id)
    if (!id) return
    setGroups((gs) => (groupOf(gs, id) >= 0 ? withActive(gs, id) : gs))
    const sp = spaces[id]
    const target = sp?.claude ? sp.term : sp?.activeShell
    if (keyboard && target) focusTerm(target)
  }
  /** Focus a group: its tab becomes the selection. `keyboard`: also put the keyboard in it (a click puts it where it lands). */
  const focusGroup = (g: number, keyboard = true) => {
    const id = groups[g]?.active
    if (g === focusedGroup || !id) return
    select(id, keyboard)
  }

  const play = (id: string, side = false) => {
    const s = find(id)
    if (!s || cannotResume(s)) return
    openTab(id, side)
    const term = spaces[id]?.term ?? (Object.values(spaces).some((sp) => sp.term === id) ? `${id}:agent:${++agentCounter.current}` : id)
    if (!spaces[id]?.claude) updateSpace(id, (sp) => ({ ...sp, term, claude: true })) // the new TerminalView starts it
    else if (exited.has(term)) {
      clearExited(term)
      setWaiting(term, false)
      restart(term, id)
    }
    select(id)
    focusTerm(term)
  }
  /** New shell in the session's folder, with keyboard focus. */
  const newShell = (id: string) => {
    const s = find(id)
    if (!s || cannotResume(s)) return
    const termId = `${id}:shell:${++shellCounter.current}`
    openTab(id)
    updateSpace(id, (sp) => ({ ...sp, shells: [...sp.shells, termId], activeShell: termId, panelOpen: true }))
    select(id, false)
    focusTerm(termId)
  }
  const selectShell = (id: string, termId: string) => {
    updateSpace(id, (sp) => ({ ...sp, activeShell: termId, panelOpen: true }))
    focusTerm(termId)
  }
  const closeShell = (id: string, termId: string) => {
    api.pty.close(termId)
    setSpaces((all) => withoutShell(all, termId))
    focusTerm(spaces[id]?.term ?? id)
  }
  const copy = (id: string) => {
    const s = find(id)
    if (!s || isRunning(id) || cannotCopy(s)) return
    void api.copyResume(id).then((cmd) => cmd && showToast('Copied resume command', cmd))
  }
  const showToast = (title: string, detail?: string) => {
    setToast({ title, detail })
    clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToast(undefined), 2600)
  }
  /** Close a session's tab: ends Claude Code and all its shells. Asks first whether the session is Done. */
  const close = async (id: string) => {
    const s = find(id)
    if (s && settings?.askDoneOnClose && s.status !== 'Done' && !s.isNew) {
      const { choice, dontAskAgain } = await api.askMarkDone(title(s).replace(/^"(.*)"$/s, '$1')) // the dialog adds its own quotes
      if (dontAskAgain) changeSettings({ askDoneOnClose: false })
      if (choice === 'cancel') return
      if (choice === 'done') patch(id, { status: 'Done' })
    }
    const term = spaces[id]?.term ?? id
    api.pty.close(term)
    setWaiting(term, false)
    spaces[id]?.shells.forEach((t) => api.pty.close(t))
    clearExited(term)
    setSpaces((all) => {
      const next = { ...all }
      delete next[id]
      return next
    })
    const gi = groupOf(groups, id)
    const next = closeIn(groups, id)
    setGroups(next)
    // The closed tab's group shows its next tab; if the group went, the other group takes over.
    const after = next[groups[gi]?.tabs.length > 1 ? gi : 0]?.active
    if (selectedId === id && after) select(after)
  }

  const selected = find(selectedId)
  // The selection drives all three panes: its tab (if open) is the active one of the focused group.
  const activeTab = selOpen >= 0 ? selectedId : undefined
  /** The tab a group shows: the selection in the focused group (none if it isn't open), else the group's own active tab. */
  const shown = (g: number) => (g === focusedGroup ? activeTab : groups[g]?.active)
  useEffect(() => {
    spacesRef.current = spaces
    activeRef.current = activeTab
  })
  const activeSpace = activeTab ? spaces[activeTab] : undefined
  // Remember the open tabs for the next launch. A tab whose Claude Code exited and has no shells isn't kept.
  const openTabs = JSON.stringify(
    groups
      .flatMap((g, group) =>
        g.tabs.map((id) => ({ id, claude: isRunning(id), shells: spaces[id]?.shells.length ?? 0, panelOpen: spaces[id]?.panelOpen ?? true, group, active: id === shown(group) })),
      )
      .filter((t) => t.claude || t.shells),
  )
  useEffect(() => {
    if (restored) api.saveOpenTabs(JSON.parse(openTabs) as OpenTab[], activeTab)
  }, [restored, openTabs, activeTab])

  const split = groups.length === 2
  // Grid columns: left group, divider, right group.
  const col = (g: number) => (g === 1 ? 3 : 1)
  const centreRef = useRef<HTMLElement>(null)
  const groupAt = (t: EventTarget) => Number((t as HTMLElement).closest?.('[data-group]')?.getAttribute('data-group') ?? focusedGroup)
  /** Drag the divider between the groups; the left group keeps at least 320 px, and so does the right one. */
  const startSplitResize = (e: ReactPointerEvent<HTMLElement>) => {
    const box = centreRef.current?.getBoundingClientRect()
    if (!box || e.button !== 0) return
    e.stopPropagation()
    const el = e.currentTarget
    el.setPointerCapture(e.pointerId)
    let w: number | undefined
    const move = (ev: PointerEvent) => setSplitLeft((w = Math.min(box.width - 320, Math.max(320, ev.clientX - box.left))))
    const up = () => {
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', up)
      if (w) saveSize(SPLIT_LEFT, w)
    }
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
  }

  const cycleShell = (step: number) => {
    const sp = activeSpace
    if (!activeTab || !sp?.shells.length) return
    const i = sp.activeShell ? sp.shells.indexOf(sp.activeShell) : -1
    selectShell(activeTab, sp.shells[(i + step + sp.shells.length) % sp.shells.length])
  }
  /** Start a fresh session in a new tab. False if the folder doesn't exist. */
  const startSession = async (folder: string, prompt: string, provider: Provider = 'claude', codex: CodexOptions | undefined, sealed: boolean, askCreate = false) => {
    const id = await api.newSession(folder, prompt, provider, codex, provider !== 'vibe' && sealed, askCreate)
    if (!id) return false
    rememberFolder(folder)
    setSessions(await api.listSessions()) // includes the new row, so play() can find it
    openTab(id)
    updateSpace(id, (sp) => ({ ...sp, claude: true }))
    select(id)
    focusTerm(id)
    setQuery('')
    setFilter('All')
    return true
  }
  const [newOpen, setNewOpen] = useState(false)
  // Quick start whose values are being asked for.
  const [asking, setAsking] = useState<QuickStart>()
  const [paletteOpen, setPaletteOpen] = useState(false)
  const runQuickStart = (q: QuickStart) => {
    if (placeholders(q.prompt).length) return setAsking(q) // asks for its values first
    void startSession(q.folder, q.prompt, q.provider, q.codex, q.sealed ?? settings?.sealedByDefault ?? true).then((ok) => ok || showToast(`Folder not found for “${q.name}”`, q.folder))
  }
  // Terminal whose find bar is open (Cmd+F with focus in a terminal).
  const [findTerm, setFindTerm] = useState<string>()
  // A find bar belongs to one terminal: switching sessions closes it.
  const [findTab, setFindTab] = useState(activeTab)
  if (findTab !== activeTab) {
    setFindTab(activeTab)
    if (findTerm) setFindTerm(undefined)
  }
  const closeFind = () => {
    if (findTerm) focusTerm(findTerm)
    setFindTerm(undefined)
  }
  /** Cmd+F: find in the focused terminal, else focus the sessions search. */
  const openFind = () => {
    const el = document.activeElement
    if (el?.closest('.find-bar')) return // the bar handles Cmd+F itself (selects its text)
    const termId = (el?.closest('[data-term-id]') as HTMLElement | null)?.dataset.termId
    if (termId && activeTab && (termId === spaces[activeTab]?.term || spaces[activeTab]?.shells.includes(termId))) setFindTerm(termId)
    else {
      setListOpen(true)
      requestAnimationFrame(() => searchRef.current?.select()) // after the list shows
    }
  }
  // Folders of existing sessions, most recently active first: suggestions in the new-session dialog.
  const recentFolders = [...new Set([...sessions].sort((a, b) => (b.lastActiveAt ?? '').localeCompare(a.lastActiveAt ?? '')).flatMap((s) => (s.cwd ? [s.cwd] : [])))]
  const commands: Record<Command, () => void> = {
    newSession: () => setNewOpen(true),
    copy: () => selected && copy(selected.id),
    pin: () => selected && patch(selected.id, { pinned: !selected.pinned }),
    // Close what has focus: a shell closes alone; anywhere else the whole session tab closes.
    closeTab: () => {
      const termId = (document.activeElement?.closest('[data-term-id]') as HTMLElement | null)?.dataset.termId
      if (activeTab && termId && isShell(termId)) closeShell(activeTab, termId)
      else if (activeTab) close(activeTab)
    },
    nextTab: () => cycleTab(1),
    prevTab: () => cycleTab(-1),
    toggleDetails: () => setDetailsOpen((o) => !o),
    toggleSessions: () => setListOpen((o) => !o),
    search: openFind,
    settings: () => setSettingsOpen(true),
    palette: () => setPaletteOpen(true),
    newShell: () => selected && newShell(selected.id),
    // Like VS Code: with no shells yet, this opens one.
    toggleShells: () => {
      if (!selected) return
      if (!spaces[selected.id]?.shells.length) return newShell(selected.id)
      const open = !spaces[selected.id].panelOpen
      updateSpace(selected.id, (sp) => ({ ...sp, panelOpen: open }))
      focusTerm(open ? spaces[selected.id].activeShell! : spaces[selected.id].term)
    },
    nextShell: () => cycleShell(1),
    prevShell: () => cycleShell(-1),
    // Like VS Code's "move editor into next group": a second group opens on the right; an emptied one closes.
    moveToOtherSide: () => activeTab && moveTab(activeTab),
    focusLeft: () => focusGroup(0),
    focusRight: () => focusGroup(1),
  }
  /** Move a tab to the other side (creating the right side if needed); it gets focus there. */
  const moveTab = (id: string) => {
    const next = moveToOther(groups, id)
    if (next.length > groups.length) setDetailsOpen(false) // two terminals need the room
    setGroups(next)
    select(id)
    const sp = spaces[id]
    focusTerm(sp?.claude ? sp.term : (sp?.activeShell ?? id))
  }
  /** Next or previous tab within the focused group, wrapping around. */
  const cycleTab = (step: number) => {
    const ts = groups[focusedGroup]?.tabs ?? []
    if (!ts.length) return
    const i = activeTab ? ts.indexOf(activeTab) : -1
    select(ts[(i + step + ts.length) % ts.length])
  }
  // Review Desk (SPEC.md → Review Desk). When each terminal last printed something: tells when Claude Code is done.
  const lastOut = useRef(new Map<string, number>())
  useEffect(() => api.pty.onData((id) => void lastOut.current.set(id, Date.now())), [])
  const lastOutputOf = useCallback((id: string) => lastOut.current.get(id) ?? 0, [])
  /** Type into a terminal as if typed; `submit` presses Enter a moment later (at once, Claude Code takes it as part of a paste). */
  const typeInto = useCallback((termId: string, text: string, submit: boolean) => {
    api.pty.write(termId, text)
    if (submit) setTimeout(() => api.pty.write(termId, '\r'), 200)
  }, [])
  // The session whose Review dialog is open.
  const [reviewFor, setReviewFor] = useState<Session>()
  const askReview = (id: string) => {
    const s = find(id)
    if (s?.provider === 'vibe') return
    if (!s || cannotResume(s)) return showToast('Cannot review this session', 'It needs its folder and at least one prompt.')
    setReviewFor(s)
  }
  /**
   * The session reviews its own work: its agent runs the review-mr skill, whose subagents do the review.
   * Not `fresh`: continue the review already in its folder; nothing is typed.
   */
  const startReview = async (id: string, setup: ReviewSetup, fresh: boolean) => {
    if (!(await api.review.start(id, setup, fresh))) return showToast('Cannot start a review', 'The session needs its folder.')
    setSessions(await api.listSessions())
    const term = spaces[id]?.term ?? id
    const command = reviewCommand(setup, 'start', find(id)?.provider)
    select(id)
    if (isRunning(id)) {
      if (fresh) typeInto(term, command, true)
      return focusTerm(term)
    }
    play(id)
    if (fresh) whenStarted(term, lastOutputOf, () => typeInto(term, command, true))
  }

  // Re-subscribed each render so handlers see current state.
  useEffect(() => api.onCommand((c) => commands[c]?.()))
  useEffect(() =>
    api.onQuickStart((i) => {
      const q = settings?.quickStarts[i]
      if (q) runQuickStart(q)
    }),
  )
  useEffect(() =>
    api.onSessionAction((action, id) => {
      if (action === 'resume') play(id)
      else if (action === 'side') play(id, true)
      else if (action === 'copy') copy(id)
      else if (action === 'pin') patch(id, { pinned: !find(id)?.pinned })
      else if (action === 'shell') newShell(id)
      else if (action === 'moveTab') moveTab(id)
      else if (action === 'closeTab') void close(id)
      else if (action === 'review') askReview(id)
    }),
  )
  // Ctrl+Tab: next session tab, wrapping around. Capture phase, because a focused terminal would swallow it.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Tab' || !e.ctrlKey || e.shiftKey || e.metaKey || e.altKey) return
      e.preventDefault()
      e.stopPropagation()
      cycleTab(1)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  })
  // Enter plays the focused row (or the selected one when nothing has focus). Buttons and inputs keep their own Enter.
  // Cmd+N is handled here too, not only by the menu, so it works wherever focus is (terminal included).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (api.mac && e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'n') {
        e.preventDefault()
        return setNewOpen(true)
      }
      if (api.mac && e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'f') {
        if (document.activeElement?.closest('.find-bar')) return
        e.preventDefault()
        return openFind()
      }
      if (e.key !== 'Enter' || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.isComposing) return
      const el = document.activeElement as HTMLElement | null
      const id = el?.classList.contains('row-main') ? el.dataset.id : el === document.body ? selectedId : undefined
      if (!id) return
      e.preventDefault()
      play(id)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  return (
    <div className={'app' + (listOpen ? '' : ' list-hidden')}>
      <SessionList
        hidden={!listOpen}
        onHide={() => setListOpen(false)}
        sessions={visible}
        total={sessions.length}
        historyDir={settings?.historyDir ?? ''}
        onPickHistory={() => setSettingsOpen(true)}
        searchRef={searchRef}
        query={query}
        onQuery={setQuery}
        filter={filter}
        onFilter={setFilter}
        selectedId={selectedId}
        isRunning={isRunning}
        onSelect={select}
        onPlay={play}
        onPin={(id) => patch(id, { pinned: !find(id)?.pinned })}
        onReorder={reorder}
        onNewSession={() => setNewOpen(true)}
        toast={toast}
      />

      {/* One grid for both groups: each terminal stays mounted when its tab moves to the other side. */}
      <main
        className="centre"
        ref={centreRef}
        // The right group keeps at least 320 px, also when the window or the details panel takes room later.
        style={{ gridTemplateColumns: split ? `${splitLeft ? `minmax(0, min(${splitLeft}px, calc(100% - 321px)))` : 'minmax(0, 1fr)'} 1px minmax(0, 1fr)` : 'minmax(0, 1fr)' }}
        // Clicking into a group focuses it. (Not on focus events: terminals focus themselves as they start.)
        onPointerDown={(e) => focusGroup(groupAt(e.target), false)}
      >
        {groups.map((g, gi) => (
          <div key={`bar${gi}`} className="tabbar" data-group={gi} style={{ gridColumn: col(gi) }}>
            {!listOpen && gi === 0 && (
              <button type="button" className="icon-btn show-list" onClick={() => setListOpen(true)} aria-label="Show sessions" title={keyHint('Show sessions (⌘B)', 'Show sessions (Ctrl+Shift+B)')}>
                <PanelIcon left />
              </button>
            )}
            <Tabs
              tabs={g.tabs}
              find={find}
              activeTab={shown(gi)}
              isWaiting={(id) => isRunning(id) && waitingTerms.has(spaces[id].term)}
              onSelect={select}
              onClose={close}
              // A lone tab has nothing to sit beside, so it can't split.
              onMenu={(id) => api.showTabMenu(id, gi === 1, groups.length === 2 || g.tabs.length > 1)}
              onReorder={(ts) => setGroups((all) => all.map((x, i) => (i === gi ? { ...x, tabs: ts } : x)))}
            />
            <div className="spacer" />
            {!detailsOpen && gi === groups.length - 1 && (
              <button type="button" className="btn-secondary" onClick={() => setDetailsOpen(true)}>
                Show details
              </button>
            )}
          </div>
        ))}
        {split && (
          <div
            className="vsplit"
            role="separator"
            aria-orientation="vertical"
            title="Drag to resize. Double-click to reset."
            onPointerDown={startSplitResize}
            onDoubleClick={() => setSplitLeft(saveSize(SPLIT_LEFT, undefined))}
          />
        )}

        {settings &&
          tabs.map((id) => {
            const s = find(id)
            const sp = spaces[id]
            const gi = groupOf(groups, id)
            if (!s || !sp) return null
            return (
              <Workspace
                key={sp.term}
                group={gi}
                column={col(gi)}
                session={s}
                space={sp}
                visible={id === shown(gi)}
                font={settings.terminalFont}
                fontSize={settings.terminalFontSize}
                forkError={forkErrors[sp.term]}
                onPlay={() => play(id)}
                onWaiting={setWaiting}
                onNewShell={() => newShell(id)}
                onSelectShell={(t) => selectShell(id, t)}
                onCloseShell={(t) => closeShell(id, t)}
                find={findTerm}
                onCloseFind={closeFind}
                desk={
                  s.review && (
                    <ReviewDesk session={s} setup={s.review} term={sp.term} type={typeInto} lastOutput={lastOutputOf} onClose={() => void api.review.stop(id)} />
                  )
                }
                onTogglePanel={() => {
                  const open = !sp.panelOpen
                  updateSpace(id, (x) => ({ ...x, panelOpen: open }))
                  focusTerm(open && sp.activeShell ? sp.activeShell : sp.term)
                }}
              />
            )
          })}
        {!activeTab && (
          <div className="pane-empty" data-group={focusedGroup} style={{ gridColumn: col(focusedGroup) }}>
            <NotOpen session={selected} onPlay={() => selected && play(selected.id)} />
          </div>
        )}
      </main>

      {detailsOpen && (
        <Details
          session={selected}
          running={!!selected && isRunning(selected.id)}
          onChange={(p) => selected && patch(selected.id, p)}
          onPlay={() => selected && play(selected.id)}
          onCopy={() => selected && copy(selected.id)}
          onReview={selected && selected.provider !== 'vibe' ? () => askReview(selected.id) : undefined}
          onHide={() => setDetailsOpen(false)}
        />
      )}
      {newOpen && (
        <NewSessionDialog
          initialFolder={lastFolder() ?? api.home}
          initialProvider={settings?.defaultProvider ?? 'claude'}
          sealedByDefault={settings?.sealedByDefault ?? true}
          recentFolders={recentFolders}
          onStart={(folder, prompt, provider, codex, sealed) => startSession(folder, prompt, provider, codex, sealed, true)}
          onSaveQuickStart={(name, folder, prompt, provider, codex, sealed) =>
            settings && changeSettings({ quickStarts: [...settings.quickStarts, { id: crypto.randomUUID(), name, folder, prompt, provider, ...(codex && { codex }), sealed }] })
          }
          onClose={() => setNewOpen(false)}
        />
      )}
      {reviewFor && (
        <ReviewDialog key={reviewFor.id} session={reviewFor} onStart={(setup, fresh) => void startReview(reviewFor.id, setup, fresh)} onClose={() => setReviewFor(undefined)} />
      )}
      {paletteOpen && settings && (
        <CommandPalette quickStarts={settings.quickStarts} onRun={runQuickStart} onManage={() => setSettingsOpen(true)} onClose={() => setPaletteOpen(false)} />
      )}
      {asking && (
        <QuickStartDialog
          key={asking.id}
          quickStart={asking}
          onStart={(prompt) => startSession(asking.folder, prompt, asking.provider, asking.codex, asking.sealed ?? settings?.sealedByDefault ?? true)}
          onClose={() => setAsking(undefined)}
        />
      )}
      {settingsOpen && settings && <SettingsDialog settings={settings} recentFolders={recentFolders} onChange={changeSettings} onClose={() => setSettingsOpen(false)} />}
    </div>
  )
}
