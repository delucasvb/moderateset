import { useEffect, useMemo, useRef, useState } from 'react'
import type { Command, Meta, Session, Settings } from '../shared/types'
import { sortSessions } from '../shared/order'
import { Details } from './Details'
import { api, cannotResume, title } from './format'
import { CloseIcon } from './icons'
import { buildSearch } from './search'
import { restart, TerminalView, writeNote } from './Terminal'
import { SessionList, type Filter } from './SessionList'
import { SettingsDialog } from './SettingsDialog'

export function App() {
  const [sessions, setSessions] = useState<Session[]>([])
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('All')
  const [selectedId, setSelectedId] = useState<string>()
  const [tabs, setTabs] = useState<string[]>([])
  // Tabs whose process ended by itself. They stay open, but no longer count as running.
  const [exited, setExited] = useState<Set<string>>(new Set())
  const [detailsOpen, setDetailsOpen] = useState(true)
  const [toast, setToast] = useState<string>()
  const [settings, setSettings] = useState<Settings>()
  const [settingsOpen, setSettingsOpen] = useState(false)
  const searchRef = useRef<HTMLInputElement>(null)
  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(toastTimer.current), [])

  useEffect(() => {
    void api.listSessions().then(setSessions)
    void api.getSettings().then(setSettings)
    return api.onSessions(setSessions)
  }, [])
  const changeSettings = (p: Partial<Settings>) => void api.setSettings(p).then(setSettings)
  useEffect(
    () =>
      api.pty.onExit((id, code) => {
        writeNote(id, `Claude Code exited${code ? ` (code ${code})` : ''}. Press Play to resume again.`)
        setExited((x) => new Set(x).add(id))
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
  const isRunning = (id: string) => tabs.includes(id) && !exited.has(id)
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

  const play = (id: string) => {
    const s = find(id)
    if (!s || cannotResume(s)) return
    if (!tabs.includes(id)) setTabs([...tabs, id]) // the new TerminalView starts the process
    else if (exited.has(id)) {
      clearExited(id)
      restart(id)
    }
    setSelectedId(id)
  }
  const copy = (id: string) => {
    const s = find(id)
    if (!s || isRunning(id) || cannotResume(s)) return
    void api.copyResume(id).then((cmd) => {
      if (!cmd) return
      setToast(cmd)
      clearTimeout(toastTimer.current)
      toastTimer.current = setTimeout(() => setToast(undefined), 2200)
    })
  }
  const close = (id: string) => {
    api.pty.close(id)
    clearExited(id)
    const rest = tabs.filter((t) => t !== id)
    setTabs(rest)
    if (selectedId === id && rest.length) setSelectedId(rest.at(-1))
  }

  const selected = find(selectedId)
  // The selection drives all three panes: its tab (if open) is the active one.
  const activeTab = selectedId && tabs.includes(selectedId) ? selectedId : undefined
  const blocked = selected && cannotResume(selected)

  const commands: Record<Command, () => void> = {
    copy: () => selected && copy(selected.id),
    pin: () => selected && patch(selected.id, { pinned: !selected.pinned }),
    closeTab: () => activeTab && close(activeTab),
    nextTab: () => cycleTab(1),
    prevTab: () => cycleTab(-1),
    toggleDetails: () => setDetailsOpen((o) => !o),
    search: () => searchRef.current?.select(),
    settings: () => setSettingsOpen(true),
  }
  const cycleTab = (step: number) => {
    if (!tabs.length) return
    const i = activeTab ? tabs.indexOf(activeTab) : -1
    setSelectedId(tabs[(i + step + tabs.length) % tabs.length])
  }
  // Re-subscribed each render so handlers see current state.
  useEffect(() => api.onCommand((c) => commands[c]?.()))
  useEffect(() =>
    api.onSessionAction((action, id) => {
      if (action === 'resume') play(id)
      else if (action === 'copy') copy(id)
      else if (action === 'pin') patch(id, { pinned: !find(id)?.pinned })
    }),
  )
  // Enter plays the focused row (or the selected one when nothing has focus). Buttons and inputs keep their own Enter.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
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
        toast={toast}
      />

      <main className="centre">
        <div className="tabbar">
          {tabs.map((id) => {
            const s = find(id)
            if (!s) return null
            return (
              <div key={id} className={'tab' + (id === activeTab ? ' active' : '')}>
                <button
                  type="button"
                  className="tab-title"
                  onClick={() => setSelectedId(id)}
                >
                  {title(s)}
                </button>
                <button type="button" className="tab-close" onClick={() => close(id)} aria-label="Close tab" title="Close tab (ends the process)">
                  <CloseIcon />
                </button>
              </div>
            )
          })}
          <div className="spacer" />
          {!detailsOpen && (
            <button type="button" className="btn-secondary" onClick={() => setDetailsOpen(true)}>
              Show details
            </button>
          )}
        </div>

        {tabs.map((id) => (
          settings && <TerminalView key={id} id={id} active={id === activeTab} font={settings.terminalFont} fontSize={settings.terminalFontSize} />
        ))}
        {!activeTab && (
          <div className="no-tabs">
            {selected ? (
              <>
                <strong>{title(selected)}</strong>
                <div>{blocked ?? 'Not open in a tab. Press Play or Enter to resume it here.'}</div>
                {!blocked && (
                  <button type="button" className="btn-primary no-tabs-play" onClick={() => play(selected.id)}>
                    Resume
                  </button>
                )}
              </>
            ) : (
              <>
                <strong>No session selected</strong>
                <div>Select a session on the left, or press Play to resume one here.</div>
              </>
            )}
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
          onHide={() => setDetailsOpen(false)}
        />
      )}
      {settingsOpen && settings && <SettingsDialog settings={settings} onChange={changeSettings} onClose={() => setSettingsOpen(false)} />}
    </div>
  )
}
