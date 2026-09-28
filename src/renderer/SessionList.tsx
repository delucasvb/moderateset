import type { Session, Status } from '../shared/types'
import { STATUSES } from '../shared/types'
import { ago, cannotResume, folderName, statusColor, title, tildify } from './format'
import { CopyIcon, HandleIcon, PinIcon, PlayIcon, SearchIcon } from './icons'

export type Filter = 'All' | Status

interface Props {
  sessions: Session[]
  /** Count before search and filter, to tell "no history" from "no match". */
  total: number
  historyDir: string
  query: string
  onQuery: (q: string) => void
  filter: Filter
  onFilter: (f: Filter) => void
  selectedId?: string
  isRunning: (id: string) => boolean
  onSelect: (id: string) => void
  onPlay: (id: string) => void
  onCopy: (id: string) => void
  onPin: (id: string) => void
  toast?: string
}

export function SessionList(p: Props) {
  const pinned = p.sessions.filter((s) => s.pinned)
  const rest = p.sessions.filter((s) => !s.pinned)

  const row = (s: Session) => {
    const running = p.isRunning(s.id)
    const blocked = cannotResume(s)
    const copyTitle = blocked ?? (running ? 'Already running in a tab' : 'Copy resume command')
    return (
      <div key={s.id} className={'row' + (s.id === p.selectedId ? ' selected' : '')}>
        <span className="handle" title="Drag to reorder" aria-hidden="true">
          <HandleIcon />
        </span>
        <button type="button" className="row-main" onClick={() => p.onSelect(s.id)}>
          <span className="row-name">{title(s)}</span>
          <span className="row-meta">
            <span className="dot" style={{ background: statusColor[s.status] }} />
            <span>
              {s.historyMissing ? 'history missing' : `${folderName(s.cwd)} · ${ago(s.lastActiveAt)}`}
            </span>
            {running && <span className="running">· running</span>}
          </span>
        </button>
        <button type="button" className="icon-btn" onClick={() => p.onPin(s.id)} aria-label={s.pinned ? 'Unpin session' : 'Pin session'} title={s.pinned ? 'Unpin' : 'Pin'}>
          <PinIcon on={s.pinned} />
        </button>
        <button type="button" className="icon-btn" onClick={() => p.onCopy(s.id)} disabled={running || !!blocked} aria-label={copyTitle} title={copyTitle}>
          <CopyIcon />
        </button>
        <button type="button" className="icon-btn play-btn" onClick={() => p.onPlay(s.id)} disabled={!!blocked} aria-label="Resume session" title={blocked ?? 'Resume'}>
          <PlayIcon />
        </button>
      </div>
    )
  }

  return (
    <aside className="sidebar">
      <div className="sidebar-head">
        <div className="app-title">Moderateset</div>
        <label className="search">
          <SearchIcon />
          <span className="sr-only">Search sessions</span>
          <input type="text" placeholder="Search sessions" value={p.query} onChange={(e) => p.onQuery(e.target.value)} />
        </label>
        <div className="chips">
          {(['All', ...STATUSES] as Filter[]).map((f) => (
            <button key={f} type="button" className="chip" aria-pressed={p.filter === f} onClick={() => p.onFilter(f)}>
              {f}
            </button>
          ))}
        </div>
      </div>

      <div className="list">
        {pinned.length > 0 && <div className="section">PINNED</div>}
        {pinned.map(row)}
        <div className="section">ALL SESSIONS</div>
        {rest.map(row)}
        {p.sessions.length === 0 && (
          <div className="empty">{p.total === 0 ? `No sessions found in ${tildify(p.historyDir)}` : 'No sessions match your search.'}</div>
        )}
      </div>

      {p.toast && (
        <div className="toast" role="status">
          <strong>Copied resume command</strong>
          <span>{p.toast}</span>
        </div>
      )}
    </aside>
  )
}
