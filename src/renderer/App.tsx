import { useEffect, useRef, useState } from 'react'
import type { Meta, Session } from '../shared/types'
import { resumeCommand } from '../shared/resume'
import { Details } from './Details'
import { title } from './format'
import { CloseIcon } from './icons'
import { SAMPLE } from './sample'
import { SessionList, type Filter } from './SessionList'

export function App() {
  const [sessions, setSessions] = useState<Session[]>(SAMPLE)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('All')
  const [selectedId, setSelectedId] = useState<string | undefined>(SAMPLE[0].id)
  const [tabs, setTabs] = useState<string[]>([SAMPLE[0].id])
  const [activeTab, setActiveTab] = useState<string | undefined>(SAMPLE[0].id)
  const [detailsOpen, setDetailsOpen] = useState(true)
  const [toast, setToast] = useState<string>()
  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(toastTimer.current), [])

  const find = (id?: string) => sessions.find((s) => s.id === id)
  const isRunning = (id: string) => tabs.includes(id)
  const patch = (id: string, p: Partial<Meta>) => setSessions((all) => all.map((s) => (s.id === id ? { ...s, ...p } : s)))

  // ponytail: substring match like the prototype; MiniSearch replaces it in milestone 3.
  const q = query.trim().toLowerCase()
  const visible = sessions.filter(
    (s) =>
      (filter === 'All' || s.status === filter) &&
      (!q || [s.name, s.aiTitle, s.description, s.tags.join(' '), s.notes, s.firstPrompt, s.cwd].join(' ').toLowerCase().includes(q)),
  )

  const play = (id: string) => {
    if (!tabs.includes(id)) setTabs([...tabs, id])
    setActiveTab(id)
    setSelectedId(id)
  }
  const copy = (id: string) => {
    const s = find(id)
    if (!s?.cwd || isRunning(id)) return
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
        toast={toast}
      />

      <main className="centre">
        <div className="tabbar">
          {tabs.map((id) => {
            const s = find(id)!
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
