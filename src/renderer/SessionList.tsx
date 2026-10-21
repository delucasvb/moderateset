import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core'
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { useRef, useState, type RefObject } from 'react'
import type { Session, Status } from '../shared/types'
import { providerName, STATUSES } from '../shared/types'
import { ago, api, cannotCopy, cannotResume, folderName, statusColor, tildify, title, tooltipIfTruncated } from './format'
import { CloseIcon, CopyIcon, HandleIcon, PinIcon, PlayIcon, SearchIcon } from './icons'
import { loadSize, saveSize, startResize } from './resize'

const DONE_HEIGHT = 'doneHeight'

export type Filter = 'All' | Status

interface Props {
  sessions: Session[]
  /** Count before search and filter, to tell "no history" from "no match". */
  total: number
  historyDir: string
  onPickHistory: () => void
  searchRef: RefObject<HTMLInputElement | null>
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
  /** New top-to-bottom order of one group. */
  onReorder: (ids: string[]) => void
  onNewSession: () => void
  toast?: { title: string; detail?: string }
}

export function SessionList({ searchRef, ...p }: Props) {
  // Status wins over pin: a Done session sits in Done, and returns to Pinned if reopened.
  const done = p.sessions.filter((s) => s.status === 'Done')
  const pinned = p.sessions.filter((s) => s.pinned && s.status !== 'Done')
  const rest = p.sessions.filter((s) => !s.pinned && s.status !== 'Done')
  const asideRef = useRef<HTMLElement>(null)
  const [doneHeight, setDoneHeight] = useState(() => loadSize(DONE_HEIGHT))
  // ponytail: reorder only the full list; dropping into a filtered subset has no clear meaning.
  const canDrag = !p.query.trim() && p.filter === 'All'
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return
    const group = [pinned, rest, done].map((g) => g.map((s) => s.id)).find((ids) => ids.includes(String(active.id)))
    if (!group?.includes(String(over.id))) return // no dragging between groups
    p.onReorder(arrayMove(group, group.indexOf(String(active.id)), group.indexOf(String(over.id))))
  }

  const rows = (list: Session[]) => (
    <SortableContext items={list.map((s) => s.id)} strategy={verticalListSortingStrategy}>
      {list.map((s) => (
        <Row key={s.id} s={s} p={p} canDrag={canDrag} />
      ))}
    </SortableContext>
  )

  return (
    <aside className="sidebar" ref={asideRef}>
      {/* Title-bar row: window buttons on the left, then search. */}
      <div className="sidebar-top">
        <label className="search">
          <SearchIcon />
          <span className="sr-only">Search sessions</span>
          <input
            ref={searchRef}
            type="text"
            placeholder="Search sessions"
            value={p.query}
            onChange={(e) => p.onQuery(e.target.value)}
            // Esc clears, as in macOS search fields.
            onKeyDown={(e) => e.key === 'Escape' && p.query && p.onQuery('')}
          />
          {p.query && (
            <button
              type="button"
              className="search-clear"
              aria-label="Clear search"
              title="Clear search (Esc)"
              onMouseDown={(e) => e.preventDefault()} // keep focus in the field
              onClick={() => {
                p.onQuery('')
                searchRef.current?.focus()
              }}
            >
              <CloseIcon />
            </button>
          )}
        </label>
      </div>
      <div className="sidebar-head">
        <div className="chips">
          {(['All', ...STATUSES] as Filter[]).map((f) => (
            <button key={f} type="button" className="chip" aria-pressed={p.filter === f} onClick={() => p.onFilter(f)}>
              {f}
            </button>
          ))}
        </div>
      </div>

      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
        <div className="list">
          {/* One wrapper per group, so each sticky header gets pushed out by the next. */}
          {pinned.length > 0 && (
            <div className="group">
              <div className="section">PINNED · {pinned.length}</div>
              {rows(pinned)}
            </div>
          )}
          <div className="group">
            {/* Header and New session stick together, so the button stays in view. */}
            <div className="group-head">
              <div className="section">ALL SESSIONS · {rest.length}</div>
              <div className="new-split">
                <button type="button" className="new-session" onClick={p.onNewSession} title="Start a new session (⌘N)">
                  <span aria-hidden="true">+</span> New session
                </button>
                <button
                  type="button"
                  className="new-session new-more"
                  aria-label="Quick starts"
                  title="Quick starts (⌥⌘1–9)"
                  onClick={(e) => {
                    const r = e.currentTarget.getBoundingClientRect()
                    api.showQuickStartMenu(r.left, r.bottom + 4)
                  }}
                >
                  ▾
                </button>
              </div>
            </div>
            {rows(rest)}
            {p.sessions.length === 0 &&
          (p.total === 0 ? (
            <div className="empty">
              No Claude Code or Codex sessions found. Claude Code folder: {tildify(p.historyDir)}
              <button type="button" className="btn-secondary" style={{ marginTop: 12 }} onClick={p.onPickHistory}>
                Choose another location…
              </button>
            </div>
          ) : (
            <div className="empty">No sessions match your search.</div>
          ))}
          </div>
        </div>

        {/* Docked below the scrolling list, so it is always in view. Its rows scroll inside it. */}
        {done.length > 0 && (
          <>
            <div
              className="split"
              role="separator"
              aria-orientation="horizontal"
              title="Drag to resize. Double-click to reset."
              onPointerDown={(e) => startResize(e, asideRef.current, DONE_HEIGHT, setDoneHeight)}
              onDoubleClick={() => setDoneHeight(saveSize(DONE_HEIGHT, undefined))}
            />
            <div className="done-section" style={doneHeight ? { height: doneHeight, maxHeight: 'calc(100% - 220px)' } : undefined}>
              <div className="section">DONE · {done.length}</div>
              <div className="done-rows">{rows(done)}</div>
            </div>
          </>
        )}
      </DndContext>

      {p.toast && (
        <div className="toast" role="status">
          <strong>{p.toast.title}</strong>
          {p.toast.detail && <span>{p.toast.detail}</span>}
        </div>
      )}
    </aside>
  )
}

function Row({ s, p, canDrag }: { s: Session; p: Omit<Props, 'searchRef'>; canDrag: boolean }) {
  const { setNodeRef, setActivatorNodeRef, attributes, listeners, transform, transition, isDragging } = useSortable({ id: s.id, disabled: !canDrag })
  const running = p.isRunning(s.id)
  const blocked = cannotResume(s)
  const noCopy = cannotCopy(s)
  const copyTitle = noCopy ?? (running ? 'Already running in a tab' : 'Copy resume command')
  return (
    <div
      ref={setNodeRef}
      className={'row' + (s.id === p.selectedId ? ' selected' : '') + (isDragging ? ' dragging' : '')}
      onContextMenu={(e) => {
        e.preventDefault()
        api.showSessionMenu(s.id)
      }}
      // Vertical only: the x offset is dropped on purpose.
      style={{ transform: transform ? `translate3d(0, ${transform.y}px, 0)` : undefined, transition }}
    >
      <button
        type="button"
        ref={setActivatorNodeRef}
        className="handle"
        disabled={!canDrag}
        title={canDrag ? 'Drag to reorder' : 'Clear search and filter to reorder'}
        {...attributes}
        {...listeners}
        aria-label="Drag to reorder"
      >
        <HandleIcon />
      </button>
      <button type="button" className="row-main" data-id={s.id} onClick={() => p.onSelect(s.id)} onDoubleClick={() => p.onPlay(s.id)}>
        <span className="row-name" onMouseEnter={tooltipIfTruncated}>
          {title(s)}
        </span>
        <span className="row-meta">
          <span className="dot" style={{ background: statusColor[s.status] }} />
          <span onMouseEnter={tooltipIfTruncated}>{providerName(s.provider)} · {s.historyMissing ? 'history missing' : `${folderName(s.cwd)} · ${s.isNew ? 'new' : ago(s.lastActiveAt)}`}</span>
          {running && <span className="running">· running</span>}
        </span>
      </button>
      <button type="button" className="icon-btn" onClick={() => p.onPin(s.id)} aria-label={s.pinned ? 'Unpin session' : 'Pin session'} title={s.pinned ? 'Unpin' : 'Pin'}>
        <PinIcon on={s.pinned} />
      </button>
      <button type="button" className="icon-btn" onClick={() => p.onCopy(s.id)} disabled={running || !!noCopy} aria-label={copyTitle} title={copyTitle}>
        <CopyIcon />
      </button>
      <button type="button" className="icon-btn play-btn" onClick={() => p.onPlay(s.id)} disabled={!!blocked || running} aria-label="Resume session" title={blocked ?? (running ? 'Already running' : 'Resume')}>
        <PlayIcon />
      </button>
    </div>
  )
}
