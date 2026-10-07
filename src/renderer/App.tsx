import { useEffect, useMemo, useRef, useState } from 'react'
import type { Command, Meta, OpenTab, Session, Settings } from '../shared/types'
import { sortSessions } from '../shared/order'
import { Details } from './Details'
import { api, cannotCopy, cannotResume, title } from './format'
import { CloseIcon } from './icons'
import { buildSearch } from './search'
import { focusTerm, restart, writeNote } from './Terminal'
import { SessionList, type Filter } from './SessionList'
import { NewSessionDialog } from './NewSessionDialog'
import { SettingsDialog } from './SettingsDialog'
import { NotOpen, Workspace, type Space } from './Workspace'

const isShell = (termId: string) => termId.includes(':shell:')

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
  // One tab per session with open terminals (Claude Code and/or shells), in tab order.
  const [tabs, setTabs] = useState<string[]>([])
  const [spaces, setSpaces] = useState<Record<string, Space>>({})
  // Claude Code terminals whose process ended by itself. The tab stays, but no longer counts as running.
  const [exited, setExited] = useState<Set<string>>(new Set())
  const [detailsOpen, setDetailsOpen] = useState(true)
  const [toast, setToast] = useState<{ title: string; detail?: string }>()
  const [settings, setSettings] = useState<Settings>()
  const [settingsOpen, setSettingsOpen] = useState(false)
  const searchRef = useRef<HTMLInputElement>(null)
  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const shellCounter = useRef(0)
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
      setTabs(open.map((t) => t.id))
      setSpaces(
        Object.fromEntries(
          open.map((t) => {
            const shells = Array.from({ length: t.shells }, () => `${t.id}:shell:${++shellCounter.current}`)
            return [t.id, { term: t.id, claude: t.claude, shells, activeShell: shells.at(-1), panelOpen: t.panelOpen }]
          }),
        ),
      )
      if (st.activeTab && open.some((t) => t.id === to(st.activeTab!))) setSelectedId(to(st.activeTab))
      setRestored(true)
    })
    // Claude Code may continue a conversation under a new session id: its tab, terminals and selection follow.
    return api.onSessions((all) => {
      setSessions(all)
      const to = newestIds(all)
      setTabs((t) => [...new Set(t.map(to))])
      setSpaces((sp) => Object.fromEntries(Object.entries(sp).map(([k, v]) => [to(k), v])))
      setSelectedId((id) => id && to(id))
    })
  }, [])
  const changeSettings = (p: Partial<Settings>) => void api.setSettings(p).then(setSettings)

  const updateSpace = (id: string, f: (s: Space) => Space) =>
    setSpaces((all) => ({ ...all, [id]: f(all[id] ?? { term: id, claude: false, shells: [], panelOpen: true }) }))
  // Current spaces for the one-time pty exit listener.
  const spacesRef = useRef(spaces)
  useEffect(() => {
    spacesRef.current = spaces
  })

  useEffect(
    () =>
      api.pty.onExit((termId, code) => {
        // A shell that exits (e.g. `exit`) closes its sub-tab. Claude Code keeps its tab with a note.
        if (isShell(termId)) {
          const owner = Object.values(spacesRef.current).find((sp) => sp.shells.includes(termId))
          setSpaces((all) => withoutShell(all, termId))
          if (owner?.claude) focusTerm(owner.term)
          return
        }
        writeNote(termId, `Claude Code exited${code ? ` (code ${code})` : ''}. Press Play to resume again.`)
        setExited((x) => new Set(x).add(termId))
      }),
    [],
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

  const openTab = (id: string) => setTabs((t) => (t.includes(id) ? t : [...t, id]))

  const play = (id: string) => {
    const s = find(id)
    if (!s || cannotResume(s)) return
    openTab(id)
    const term = spaces[id]?.term ?? id
    if (!spaces[id]?.claude) updateSpace(id, (sp) => ({ ...sp, claude: true })) // the new TerminalView starts it
    else if (exited.has(term)) {
      clearExited(term)
      restart(term)
    }
    setSelectedId(id)
    focusTerm(term)
  }
  /** New shell in the session's folder. It focuses itself when it starts. */
  const newShell = (id: string) => {
    const s = find(id)
    if (!s || cannotResume(s)) return
    const termId = `${id}:shell:${++shellCounter.current}`
    openTab(id)
    updateSpace(id, (sp) => ({ ...sp, shells: [...sp.shells, termId], activeShell: termId, panelOpen: true }))
    setSelectedId(id)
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
    spaces[id]?.shells.forEach((t) => api.pty.close(t))
    clearExited(term)
    setSpaces((all) => {
      const next = { ...all }
      delete next[id]
      return next
    })
    const rest = tabs.filter((t) => t !== id)
    setTabs(rest)
    if (selectedId === id && rest.length) setSelectedId(rest.at(-1))
  }

  const selected = find(selectedId)
  // The selection drives all three panes: its tab (if open) is the active one.
  const activeTab = selectedId && tabs.includes(selectedId) ? selectedId : undefined
  const activeSpace = activeTab ? spaces[activeTab] : undefined
  // Switching sessions puts the keyboard in its Claude Code terminal (or its shell when Claude isn't open).
  useEffect(() => {
    if (!activeTab) return
    const sp = spaces[activeTab]
    const target = sp?.claude ? sp.term : sp?.activeShell
    if (target) focusTerm(target)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only on switching tabs
  }, [activeTab])

  // Remember the open tabs for the next launch. A tab whose Claude Code exited and has no shells isn't kept.
  const openTabs = JSON.stringify(
    tabs
      .map((id) => ({ id, claude: isRunning(id), shells: spaces[id]?.shells.length ?? 0, panelOpen: spaces[id]?.panelOpen ?? true }))
      .filter((t) => t.claude || t.shells),
  )
  useEffect(() => {
    if (restored) api.saveOpenTabs(JSON.parse(openTabs) as OpenTab[], activeTab)
  }, [restored, openTabs, activeTab])

  const cycleShell = (step: number) => {
    const sp = activeSpace
    if (!activeTab || !sp?.shells.length) return
    const i = sp.activeShell ? sp.shells.indexOf(sp.activeShell) : -1
    selectShell(activeTab, sp.shells[(i + step + sp.shells.length) % sp.shells.length])
  }
  /** Start a fresh Claude Code session in a new tab. False if the folder doesn't exist. */
  const startSession = async (folder: string, prompt: string) => {
    const id = await api.newSession(folder, prompt)
    if (!id) return false
    rememberFolder(folder)
    setSessions(await api.listSessions()) // includes the new row, so play() can find it
    openTab(id)
    updateSpace(id, (sp) => ({ ...sp, claude: true }))
    setSelectedId(id)
    setQuery('')
    setFilter('All')
    return true
  }
  const [newOpen, setNewOpen] = useState(false)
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
    else searchRef.current?.select()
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
    search: openFind,
    settings: () => setSettingsOpen(true),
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
  }
  const cycleTab = (step: number) => {
    if (!tabs.length) return
    const i = activeTab ? tabs.indexOf(activeTab) : -1
    setSelectedId(tabs[(i + step + tabs.length) % tabs.length])
  }
  // Re-subscribed each render so handlers see current state.
  useEffect(() => api.onCommand((c) => commands[c]?.()))
  useEffect(() =>
    api.onQuickStart((i) => {
      const q = settings?.quickStarts[i]
      if (!q) return
      void startSession(q.folder, q.prompt).then((ok) => ok || showToast(`Folder not found for “${q.name}”`, q.folder))
    }),
  )
  useEffect(() =>
    api.onSessionAction((action, id) => {
      if (action === 'resume') play(id)
      else if (action === 'copy') copy(id)
      else if (action === 'pin') patch(id, { pinned: !find(id)?.pinned })
      else if (action === 'shell') newShell(id)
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
      if (e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'n') {
        e.preventDefault()
        return setNewOpen(true)
      }
      if (e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'f') {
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
    <div className="app">
      <SessionList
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
        onSelect={setSelectedId}
        onPlay={play}
        onCopy={copy}
        onPin={(id) => patch(id, { pinned: !find(id)?.pinned })}
        onReorder={reorder}
        onNewSession={() => setNewOpen(true)}
        toast={toast}
      />

      <main className="centre">
        <div className="tabbar">
          {tabs.map((id) => {
            const s = find(id)
            if (!s) return null
            return (
              <div key={id} className={'tab' + (id === activeTab ? ' active' : '')}>
                <button type="button" className="tab-title" onClick={() => setSelectedId(id)}>
                  {title(s)}
                </button>
                <button type="button" className="tab-close" onClick={() => close(id)} aria-label="Close tab" title="Close tab (ends Claude Code and its shells)">
                  <CloseIcon />
                </button>
              </div>
            )
          })}
          <div className="spacer" />
          {selected && !cannotResume(selected) && (
            <button type="button" className="btn-secondary" onClick={() => newShell(selected.id)} title="Open a shell in this session's folder (⌘T)">
              New shell
            </button>
          )}
          {!detailsOpen && (
            <button type="button" className="btn-secondary" onClick={() => setDetailsOpen(true)}>
              Show details
            </button>
          )}
        </div>

        {settings &&
          tabs.map((id) => {
            const s = find(id)
            const sp = spaces[id]
            if (!s || !sp) return null
            return (
              <Workspace
                key={sp.term}
                session={s}
                space={sp}
                visible={id === activeTab}
                font={settings.terminalFont}
                fontSize={settings.terminalFontSize}
                onPlay={() => play(id)}
                onNewShell={() => newShell(id)}
                onSelectShell={(t) => selectShell(id, t)}
                onCloseShell={(t) => closeShell(id, t)}
                find={findTerm}
                onCloseFind={closeFind}
                onTogglePanel={() => {
                  const open = !sp.panelOpen
                  updateSpace(id, (x) => ({ ...x, panelOpen: open }))
                  focusTerm(open && sp.activeShell ? sp.activeShell : sp.term)
                }}
              />
            )
          })}
        {!activeTab && <NotOpen session={selected} onPlay={() => selected && play(selected.id)} />}
      </main>

      {detailsOpen && (
        <Details
          session={selected}
          running={!!selected && isRunning(selected.id)}
          onChange={(p) => selected && patch(selected.id, p)}
          onPlay={() => selected && play(selected.id)}
          onCopy={() => selected && copy(selected.id)}
          onHide={() => setDetailsOpen(false)}
        />
      )}
      {newOpen && (
        <NewSessionDialog
          initialFolder={lastFolder() ?? api.home}
          recentFolders={recentFolders}
          onStart={startSession}
          onSaveQuickStart={(name, folder, prompt) =>
            settings && changeSettings({ quickStarts: [...settings.quickStarts, { id: crypto.randomUUID(), name, folder, prompt }] })
          }
          onClose={() => setNewOpen(false)}
        />
      )}
      {settingsOpen && settings && <SettingsDialog settings={settings} onChange={changeSettings} onClose={() => setSettingsOpen(false)} />}
    </div>
  )
}
