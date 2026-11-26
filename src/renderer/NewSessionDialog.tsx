import { useEffect, useRef, useState } from 'react'
import { tildify } from './format'
import { FolderField } from './FolderField'
import { PromptField } from './PromptField'

interface Props {
  /** Folder to start with, e.g. the last one used. */
  initialFolder: string
  /** Whether "Sealed" starts ticked. */
  sealedByDefault: boolean
  /** Folders of existing sessions, most recent first; suggested when they match what's typed. */
  recentFolders: string[]
  onStart: (folder: string, prompt: string, sealed: boolean) => Promise<boolean>
  /** Save the folder, prompt and sealed choice as a quick start under `name`. */
  onSaveQuickStart: (name: string, folder: string, prompt: string, sealed: boolean) => void
  onClose: () => void
}

/** Default quick-start name: the slash command or first words of the prompt, else the folder's name. */
const suggestName = (folder: string, prompt: string) =>
  prompt.trim().split(/\s+/).slice(0, 4).join(' ').slice(0, 40) || folder.replace(/\/+$/, '').split('/').pop() || folder

/** Folder (with autocomplete) and an optional opening prompt for a new Claude Code session. */
export function NewSessionDialog({ initialFolder, sealedByDefault, recentFolders, onStart, onSaveQuickStart, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null)
  const folderRef = useRef<HTMLInputElement>(null)
  const [folder, setFolder] = useState(tildify(initialFolder))
  const [prompt, setPrompt] = useState('')
  const [sealed, setSealed] = useState(sealedByDefault)
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [quickName, setQuickName] = useState<string>() // shown while naming a new quick start
  const [savedQuick, setSavedQuick] = useState(false)
  const saveQuick = () => {
    if (!quickName?.trim() || !folder.trim()) return
    onSaveQuickStart(quickName.trim(), folder.trim().replace(/(.)\/+$/, '$1'), prompt, sealed)
    setQuickName(undefined)
    setSavedQuick(true)
  }

  useEffect(() => {
    ref.current?.showModal()
    folderRef.current?.select()
  }, [])

  const start = async () => {
    if (!folder.trim() || busy) return
    setBusy(true)
    const ok = await onStart(folder.trim(), prompt, sealed)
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
            <FolderField
              value={folder}
              onChange={(v) => {
                setFolder(v)
                setError(undefined)
              }}
              recentFolders={recentFolders}
              invalid={!!error}
              inputRef={folderRef}
            />
            {error ? <div className="hint error">{error}</div> : <div className="hint">Tab completes, ↑↓ to choose.</div>}
          </label>
          <div className="field">
            <span>First prompt (optional)</span>
            <PromptField
              value={prompt}
              onChange={setPrompt}
              folder={folder}
              placeholder="Leave empty to type your first prompt in Claude Code. Type / for commands."
              onSubmit={() => void start()}
            />
            <div className="hint">⌘↩ to start. / at the start suggests commands.</div>
          </div>
          <label className="check">
            <input type="checkbox" checked={sealed} onChange={(e) => setSealed(e.target.checked)} />
            <span>Sealed with snitcher</span>
          </label>
          <div className="hint">Claude Code runs in a podman container that sees only this folder and reaches only allowed hosts.</div>
          {quickName !== undefined && (
            <div className="field save-quick">
              <span>Quick start name</span>
              <div className="path-row">
                <input
                  type="text"
                  value={quickName}
                  autoFocus
                  onChange={(e) => setQuickName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      saveQuick()
                    }
                  }}
                />
                <button type="button" className="btn-secondary" onClick={saveQuick} disabled={!quickName.trim()}>
                  Save
                </button>
              </div>
            </div>
          )}
          <div className="actions">
            {savedQuick ? (
              <span className="hint saved-quick">Saved as quick start (⌥⌘ / ▾ next to New session)</span>
            ) : (
              <button
                type="button"
                className="btn-secondary"
                disabled={!folder.trim() || quickName !== undefined}
                onClick={() => setQuickName(suggestName(folder, prompt))}
                title="Keep this folder and prompt for one-click starts"
              >
                Save as quick start
              </button>
            )}
            <span className="spacer" />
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
