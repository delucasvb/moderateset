import { closestCenter, DndContext, PointerSensor, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core'
import { arrayMove, horizontalListSortingStrategy, SortableContext, useSortable } from '@dnd-kit/sortable'
import type { Session } from '../shared/types'
import { title } from './format'
import { useEffect, useRef } from 'react'
import { CloseIcon, LockIcon } from './icons'

interface Props {
  tabs: string[]
  find: (id: string) => Session | undefined
  activeTab?: string
  isWaiting: (id: string) => boolean
  onSelect: (id: string) => void
  onClose: (id: string) => void
  onMenu: (id: string) => void
  onReorder: (tabs: string[]) => void
}

/** Session tabs in the title bar. Drag a tab sideways to reorder; a click still selects it. Scrolls sideways when they don't fit. */
export function Tabs({ tabs, find, activeTab, isWaiting, onSelect, onClose, onMenu, onReorder }: Props) {
  // ponytail: mouse only; Ctrl+Tab and ⌘⇧[ ] still move between tabs from the keyboard.
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }))
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (over && active.id !== over.id) onReorder(arrayMove(tabs, tabs.indexOf(String(active.id)), tabs.indexOf(String(over.id))))
  }
  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
      {/* A mouse wheel scrolls it too (a trackpad scrolls sideways by itself). */}
      <div className="tabs" onWheel={(e) => !e.deltaX && (e.currentTarget.scrollLeft += e.deltaY)}>
        <SortableContext items={tabs} strategy={horizontalListSortingStrategy}>
          {tabs.map((id) => {
            const s = find(id)
            return s && <Tab key={id} id={id} s={s} active={id === activeTab} waiting={isWaiting(id)} onSelect={onSelect} onClose={onClose} onMenu={onMenu} />
          })}
        </SortableContext>
      </div>
    </DndContext>
  )
}

function Tab({ id, s, active, waiting, onSelect, onClose, onMenu }: { id: string; s: Session; active: boolean; waiting: boolean } & Pick<Props, 'onSelect' | 'onClose' | 'onMenu'>) {
  const { setNodeRef, listeners, transform, transition, isDragging } = useSortable({ id })
  const name = title(s)
  const ref = useRef<HTMLDivElement | null>(null)
  // The active tab is always in view, also when it was scrolled off.
  useEffect(() => {
    if (active) ref.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [active])
  return (
    <div
      ref={(n) => {
        setNodeRef(n)
        ref.current = n
      }}
      className={'tab' + (active ? ' active' : '') + (isDragging ? ' dragging' : '')}
      // Horizontal only: the y offset is dropped on purpose.
      style={{ transform: transform ? `translate3d(${transform.x}px, 0, 0)` : undefined, transition }}
      {...listeners}
      onContextMenu={(e) => {
        e.preventDefault()
        onMenu(id)
      }}
    >
      {waiting && <span className="tab-waiting" title="Waiting for input" aria-hidden="true" />}
      <button type="button" className="tab-title" onClick={() => onSelect(id)} aria-label={waiting ? `${name} (waiting for input)` : undefined}>
        {s.sealed && <span className="sealed" title="Sealed with snitcher"><LockIcon /></span>}
        {name}
      </button>
      <button type="button" className="tab-close" onClick={() => onClose(id)} aria-label="Close tab" title="Close tab (ends the agent and its shells)">
        <CloseIcon />
      </button>
    </div>
  )
}
