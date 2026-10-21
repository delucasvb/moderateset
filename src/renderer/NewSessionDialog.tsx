import { useEffect, useRef, useState } from 'react'
import { tildify } from './format'
import { FolderField } from './FolderField'
import { PromptField } from './PromptField'
import { providerName, type Provider } from '../shared/types'

interface Props {
  /** Folder to start with, e.g. the last one used. */
  initialFolder: string
  initialProvider: Provider
  /** Folders of existing sessions, most recent first; suggested when they match what's typed. */
  recentFolders: string[]
  onStart: (folder: string, prompt: string, provider: Provider) => Promise<boolean>
  /** Save the folder and prompt as a quick start under `name`. */
  onSaveQuickStart: (name: string, folder: string, prompt: string, provider: Provider) => void
  onClose: () => void
}

/** Default quick-start name: the slash command or first words of the prompt, else the folder's name. */
const suggestName = (folder: string, prompt: string) =>
  prompt.trim().split(/\s+/).slice(0, 4).join(' ').slice(0, 40) || folder.replace(/\/+$/, '').split('/').pop() || folder

/** Agent, folder (with autocomplete) and optional opening prompt for a new session. */
export function NewSessionDialog({ initialFolder, initialProvider, recentFolders, onStart, onSaveQuickStart, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null)
  const folderRef = useRef<HTMLInputElement>(null)
  const [folder, setFolder] = useState(tildify(initialFolder))
  const [prompt, setPrompt] = useState('')
  const [provider, setProvider] = useState(initialProvider)
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [quickName, setQuickName] = useState<string>() // shown while naming a new quick start
  const [savedQuick, setSavedQuick] = useState(false)
  const saveQuick = () => {
    if (!quickName?.trim() || !folder.trim()) return
    onSaveQuickStart(quickName.trim(), folder.trim().replace(/(.)\/+$/, '$1'), prompt, provider)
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
    const ok = await onStart(folder.trim(), prompt, provider)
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
            <span>Agent</span>
            <select value={provider} onChange={(e) => setProvider(e.target.value as Provider)}>
              <option value="claude">Claude Code</option>
              <option value="codex">Codex</option>
            </select>
          </label>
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
              provider={provider}
              placeholder={`Leave empty to type your first prompt in ${providerName(provider)}.`}
              onSubmit={() => void start()}
            />
            <div className="hint">⌘↩ to start.{provider === 'claude' && ' / at the start suggests commands.'}</div>
          </div>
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
