import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { api, tildify } from './format'

interface Props {
  /** Folder to start with, e.g. the last one used. */
  initialFolder: string
  /** Folders of existing sessions, most recent first; suggested when they match what's typed. */
  recentFolders: string[]
  onStart: (folder: string, prompt: string) => Promise<boolean>
  onClose: () => void
}

const withSlash = (p: string) => (p.endsWith('/') ? p : p + '/')
function commonPrefix(xs: string[]) {
  let p = xs[0] ?? ''
  for (const x of xs) while (!x.startsWith(p)) p = p.slice(0, -1)
  return p
}

/** Folder (with autocomplete) and an optional opening prompt for a new Claude Code session. */
export function NewSessionDialog({ initialFolder, recentFolders, onStart, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null)
  const folderRef = useRef<HTMLInputElement>(null)
  const [folder, setFolder] = useState(tildify(initialFolder))
  const [prompt, setPrompt] = useState('')
  const [dirs, setDirs] = useState<string[]>([])
  const [hi, setHi] = useState(-1)
  const [open, setOpen] = useState(false)
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    ref.current?.showModal()
    folderRef.current?.select()
  }, [])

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
    setFolder(withSlash(p))
    setHi(-1)
    setError(undefined)
  }

  const onFolderKey = (e: KeyboardEvent<HTMLInputElement>) => {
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
        else setFolder(common)
      }
    } else if (e.key === 'Enter' && showList && hi >= 0 && hi < items.length) {
      e.preventDefault()
      accept(items[hi])
    } else if (e.key === 'Escape' && showList) {
      e.preventDefault() // close the list, not the dialog
      setOpen(false)
    }
  }

  const start = async () => {
    if (!folder.trim() || busy) return
    setBusy(true)
    const ok = await onStart(folder.trim(), prompt)
    setBusy(false)
    if (ok) ref.current?.close()
    else setError('Folder not found')
  }

  return (
    <dialog ref={ref} className="settings new-dialog" onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void start()
        }}
      >
        <div className="details-head">
          <span>New session</span>
        </div>
        <div className="details-body">
          <label className="field">
            <span>Folder</span>
            <div className="combo">
              <input
                ref={folderRef}
                type="text"
                className="mono"
                value={folder}
                spellCheck={false}
                autoComplete="off"
                role="combobox"
                aria-expanded={showList}
                aria-autocomplete="list"
                aria-invalid={!!error}
                onChange={(e) => {
                  setFolder(e.target.value)
                  setHi(-1)
                  setOpen(true)
                  setError(undefined)
                }}
                onFocus={() => setOpen(true)}
                onBlur={() => setOpen(false)}
                onKeyDown={onFolderKey}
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
            {error ? <div className="hint error">{error}</div> : <div className="hint">Tab completes, ↑↓ to choose.</div>}
          </label>
          <label className="field">
            <span>First prompt (optional)</span>
            <textarea
              className="mono"
              rows={9}
              value={prompt}
              placeholder="Leave empty to type your first prompt in Claude Code."
              onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && e.metaKey) {
                  e.preventDefault()
                  void start()
                }
              }}
            />
            <div className="hint">⌘↩ to start.</div>
          </label>
          <div className="actions">
            <button type="button" className="btn-secondary" onClick={() => ref.current?.close()}>
              Cancel
            </button>
            <button type="submit" className="btn-primary" disabled={!folder.trim() || busy}>
              Start session
            </button>
          </div>
        </div>
      </form>
    </dialog>
  )
}
