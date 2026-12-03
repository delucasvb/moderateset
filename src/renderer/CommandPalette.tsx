import { useEffect, useRef, useState } from 'react'
import { placeholders } from '../shared/quickstart'
import type { QuickStart } from '../shared/types'
import { keyHint, tildify } from './format'

interface Props {
  quickStarts: QuickStart[]
  onRun: (q: QuickStart) => void
  onManage: () => void
  onClose: () => void
}

const MANAGE = 'manage'

/** Like VS Code's: type to filter the quick starts, ↑↓ to choose, Enter to start. "Manage quick starts" is always last. */
export function CommandPalette({ quickStarts, onRun, onManage, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null)
  const listRef = useRef<HTMLUListElement>(null)
  const [query, setQuery] = useState('')
  const [hi, setHi] = useState(0)

  useEffect(() => ref.current?.showModal(), [])

  // Every word typed must appear in the name or the prompt.
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const matches = quickStarts.filter((q) => words.every((w) => `${q.name} ${q.prompt}`.toLowerCase().includes(w)))
  const items: (QuickStart | typeof MANAGE)[] = [...matches, MANAGE]
  const at = Math.min(hi, items.length - 1)

  useEffect(() => {
    listRef.current?.querySelector('.hi')?.scrollIntoView({ block: 'nearest' })
  }, [at, query])

  const run = (item: QuickStart | typeof MANAGE) => {
    ref.current?.close()
    if (item === MANAGE) onManage()
    else onRun(item)
  }

  const row = (item: QuickStart | typeof MANAGE, i: number) => (
    <li key={item === MANAGE ? MANAGE : item.id} role="option" aria-selected={i === at} className={i === at ? 'hi' : ''} onMouseMove={() => setHi(i)} onClick={() => run(item)}>
      {item === MANAGE ? (
        <span>Manage quick starts…</span>
      ) : (
        <>
          <span className="palette-name">
            {item.name}
            {placeholders(item.prompt).length ? '…' : ''}
          </span>
          <span className="palette-folder mono">{tildify(item.folder)}</span>
          {quickStarts.indexOf(item) < 9 && <span className="combo-tag">{keyHint('⌥⌘', 'Ctrl+Shift+Alt+')}{quickStarts.indexOf(item) + 1}</span>}
        </>
      )}
    </li>
  )

  return (
    <dialog ref={ref} className="settings palette" onClose={onClose} onClick={(e) => e.target === ref.current && ref.current.close()}>
      <input
        type="text"
        autoFocus
        spellCheck={false}
        placeholder="Start a quick start…"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value)
          setHi(0)
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault()
            setHi((at + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length)
          } else if (e.key === 'Enter') {
            e.preventDefault()
            run(items[at])
          }
        }}
      />
      {/* The quick starts scroll, five in view; Manage stays below them. */}
      <ul className="palette-list" role="listbox" ref={listRef}>
        {matches.map(row)}
        {!matches.length && <li className="palette-empty">{quickStarts.length ? 'No matching quick starts' : 'No quick starts yet'}</li>}
      </ul>
      <ul className="palette-list palette-manage" role="listbox">
        {row(MANAGE, matches.length)}
      </ul>
    </dialog>
  )
}
