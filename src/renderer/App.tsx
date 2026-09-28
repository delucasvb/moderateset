import { useEffect, useMemo, useRef, useState } from 'react'
import type { Meta, Session } from '../shared/types'
import { sortSessions } from '../shared/order'
import { resumeCommand } from '../shared/resume'
import { Details } from './Details'
import { api, cannotResume, title } from './format'
import { CloseIcon } from './icons'
import { buildSearch } from './search'
import { SessionList, type Filter } from './SessionList'

export function App() {
  const [sessions, setSessions] = useState<Session[]>([])
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('All')
  const [selectedId, setSelectedId] = useState<string>()
  const [tabs, setTabs] = useState<string[]>([])
  const [activeTab, setActiveTab] = useState<string>()
  const [detailsOpen, setDetailsOpen] = useState(true)
  const [toast, setToast] = useState<string>()
  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(toastTimer.current), [])

  useEffect(() => {
    void api.listSessions().then(setSessions)
    return api.onSessions(setSessions)
  }, [])

  const find = (id?: string) => sessions.find((s) => s.id === id)
  const isRunning = (id: string) => tabs.includes(id)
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
  const visible = (q ? search(q).map((id) => byId.get(id)!) : sessions).filter((s) => filter === 'All' || s.status === filter)

  const play = (id: string) => {
    const s = find(id)
    if (!s || cannotResume(s)) return
    if (!tabs.includes(id)) setTabs([...tabs, id])
    setActiveTab(id)
    setSelectedId(id)
  }
  const copy = (id: string) => {
    const s = find(id)
    if (!s?.cwd || isRunning(id) || cannotResume(s)) return
    const cmd = resumeCommand(s.cwd, s.id)
    void navigator.clipboard?.writeText(cmd).catch(() => {})
    setToast(cmd)
    clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToast(undefined), 2200)
  }
  const close = (id: string) => {
    const rest = tabs.filter((t) => t !== id)
    setTabs(rest)
    if (activeTab === id) {
      setActiveTab(rest.at(-1))
      if (rest.length) setSelectedId(rest.at(-1))
    }
  }

  const active = find(activeTab)
  const selected = find(selectedId)

  return (
    <div className="app">
      <SessionList
        sessions={visible}
        total={sessions.length}
        historyDir={api.historyDir}
        query={query}
        onQuery={setQuery}
        filter={filter}
        onFilter={setFilter}
        selectedId={selectedId}
        isRunning={isRunning}
        onSelect={(id) => {
          setSelectedId(id)
          if (isRunning(id)) setActiveTab(id)
        }}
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
                  onClick={() => {
                    setActiveTab(id)
                    setSelectedId(id)
                  }}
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

        {active ? (
          <FakeTerminal s={active} />
        ) : (
          <div className="no-tabs">
            <strong>No sessions open</strong>
            <div>Press Play on a session to resume it here.</div>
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
    </div>
  )
}

// ponytail: static stand-in; xterm.js + node-pty replace it in milestone 4.
function FakeTerminal({ s }: { s: Session }) {
  const lines: [string, string][] = [
    ['$ ' + resumeCommand(s.cwd ?? '', s.id), '#8C887F'],
    [`Resumed session · ${s.messageCount} messages · ${s.gitBranch}`, '#8FB8CC'],
    ['', ''],
    ['> ' + s.firstPrompt, '#F2F0EB'],
    ['', ''],
    ['  … earlier conversation …', '#7A766F'],
    ['', ''],
    ['● Claude Code is ready. What would you like to do next?', '#E3B98A'],
    ['', ''],
    ['> ▍', '#F2F0EB'],
  ]
  return (
    <div className="terminal">
      {lines.map(([t, c], i) => (
        <div key={i} style={{ color: c }}>
          {t}
        </div>
      ))}
    </div>
  )
}
