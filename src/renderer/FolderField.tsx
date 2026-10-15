import { useEffect, useState, type KeyboardEvent, type Ref } from 'react'
import { api, tildify } from './format'

interface Props {
  value: string
  onChange: (v: string) => void
  /** Folders of existing sessions, most recent first; suggested when they match what's typed. */
  recentFolders: string[]
  invalid?: boolean
  inputRef?: Ref<HTMLInputElement>
  placeholder?: string
  'aria-label'?: string
}

const withSlash = (p: string) => (p.endsWith('/') ? p : p + '/')
function commonPrefix(xs: string[]) {
  let p = xs[0] ?? ''
  for (const x of xs) while (!x.startsWith(p)) p = p.slice(0, -1)
  return p
}

/** Folder input with shell-style autocomplete: recent session folders and subfolders of what's typed. Tab completes, ↑↓ choose. */
export function FolderField({ value: folder, onChange, recentFolders, invalid, inputRef, placeholder, 'aria-label': label }: Props) {
  const [dirs, setDirs] = useState<string[]>([])
  const [hi, setHi] = useState(-1)
  const [open, setOpen] = useState(false)

  // Subfolders of what's typed, fetched as you type.
  useEffect(() => {
    let live = true
    const t = setTimeout(() => void api.listDirs(folder).then((d) => live && setDirs(d.map(tildify))), 60)
    return () => {
      live = false
      clearTimeout(t)
    }
  }, [folder])

  const typed = folder.trim().toLowerCase()
  const recent = recentFolders.map(tildify).filter((f) => f.toLowerCase().includes(typed) && f !== folder.replace(/\/$/, '')).slice(0, 5)
  const items = [...recent, ...dirs.filter((d) => !recent.includes(d))].slice(0, 8)
  const showList = open && items.length > 0

  const accept = (p: string) => {
    onChange(withSlash(p))
    setHi(-1)
  }

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!items.length) return
      e.preventDefault()
      setOpen(true)
      // -1 is "nothing highlighted"; wraps around past both ends.
      const next = hi + (e.key === 'ArrowDown' ? 1 : -1)
      setHi(next < -1 ? items.length - 1 : next >= items.length ? -1 : next)
    } else if (e.key === 'Tab' && !e.shiftKey && showList) {
      // Shell-style: the highlighted or only match, else the longest common start of all matches.
      const pick = hi >= 0 ? items[hi] : items.length === 1 ? items[0] : undefined
      const common = pick ?? commonPrefix(items)
      if (common.length > folder.length || pick) {
        e.preventDefault()
        if (pick) accept(pick)
        else onChange(common)
      }
    } else if (e.key === 'Enter' && showList && hi >= 0 && hi < items.length) {
      e.preventDefault()
      accept(items[hi])
    } else if (e.key === 'Escape' && showList) {
      e.preventDefault() // close the list, not the dialog
      e.stopPropagation()
      setOpen(false)
    }
  }

  return (
    <div className="combo">
      <input
        ref={inputRef}
        type="text"
        className="mono"
        value={folder}
        placeholder={placeholder}
        aria-label={label}
        spellCheck={false}
        autoComplete="off"
        role="combobox"
        aria-expanded={showList}
        aria-autocomplete="list"
        aria-invalid={invalid}
        onChange={(e) => {
          onChange(e.target.value)
          setHi(-1)
          setOpen(true)
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={onKey}
      />
      {showList && (
        <ul className="combo-list" role="listbox">
          {items.map((p, i) => (
            <li
              key={p}
              role="option"
              aria-selected={i === hi}
              className={i === hi ? 'hi' : ''}
              onMouseDown={(e) => {
                e.preventDefault() // keep focus in the input
                accept(p)
              }}
            >
              <span className="mono">{p}</span>
              {i < recent.length && <span className="combo-tag">recent</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
