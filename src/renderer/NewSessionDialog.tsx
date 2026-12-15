import { useEffect, useId, useRef, useState } from 'react'
import { api, keyHint, tildify } from './format'
import { FolderField } from './FolderField'
import { PromptField } from './PromptField'
import { cleanCodexOptions } from '../shared/codex'
import { CODEX_EFFORTS, PROVIDERS, providerName, type CodexEffort, type CodexModel, type CodexOptions, type Provider } from '../shared/types'

interface Props {
  /** Folder to start with, e.g. the last one used. */
  initialFolder: string
  initialProvider: Provider
  /** Whether "Sealed" starts ticked. */
  sealedByDefault: boolean
  /** Folders of existing sessions, most recent first; suggested when they match what's typed. */
  recentFolders: string[]
  onStart: (folder: string, prompt: string, provider: Provider, codex: CodexOptions | undefined, sealed: boolean) => Promise<boolean>
  /** Save the folder, prompt, agent and sealed choice as a quick start under `name`. */
  onSaveQuickStart: (name: string, folder: string, prompt: string, provider: Provider, codex: CodexOptions | undefined, sealed: boolean) => void
  onClose: () => void
}

/** Default quick-start name: the slash command or first words of the prompt, else the folder's name. */
const suggestName = (folder: string, prompt: string) =>
  prompt.trim().split(/\s+/).slice(0, 4).join(' ').slice(0, 40) || folder.replace(/\/+$/, '').split('/').pop() || folder

/** Agent, folder (with autocomplete) and optional opening prompt for a new session. */
export function NewSessionDialog({ initialFolder, initialProvider, sealedByDefault, recentFolders, onStart, onSaveQuickStart, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null)
  const folderRef = useRef<HTMLInputElement>(null)
  const [folder, setFolder] = useState(tildify(initialFolder))
  const [prompt, setPrompt] = useState('')
  const [provider, setProvider] = useState(initialProvider)
  const [codex, setCodex] = useState<CodexOptions>({})
  const [models, setModels] = useState<CodexModel[]>([])
  const modelListId = useId()
  const efforts = models.find((m) => m.id === codex.model?.trim())?.efforts ?? CODEX_EFFORTS
  const effort = codex.effort && efforts.includes(codex.effort) ? codex.effort : undefined
  const options = provider === 'codex' ? cleanCodexOptions({ model: codex.model, effort }) : undefined
  const [sealed, setSealed] = useState(sealedByDefault)
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [quickName, setQuickName] = useState<string>() // shown while naming a new quick start
  const [savedQuick, setSavedQuick] = useState(false)
  const saveQuick = () => {
    if (!quickName?.trim() || !folder.trim()) return
    onSaveQuickStart(quickName.trim(), folder.trim().replace(/(.)\/+$/, '$1'), prompt, provider, options, provider !== 'vibe' && sealed)
    setQuickName(undefined)
    setSavedQuick(true)
  }

  useEffect(() => {
    ref.current?.showModal()
    folderRef.current?.select()
  }, [])

  useEffect(() => {
    if (provider === 'codex') void api.listCodexModels().then(setModels).catch(() => setModels([]))
  }, [provider])

  const start = async () => {
    if (!folder.trim() || busy) return
    setBusy(true)
    try {
      const ok = await onStart(folder.trim(), prompt, provider, options, provider !== 'vibe' && sealed)
      if (ok) ref.current?.close()
      else setError('Folder not found')
    } catch {
      setError('Could not create or open folder')
    } finally {
      setBusy(false)
    }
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
              {PROVIDERS.map((p) => <option key={p} value={p}>{providerName(p)}</option>)}
            </select>
          </label>
          {provider === 'codex' && (
            <div className="field">
              <div className="field-row codex-options">
                <label className="field">
                  <span>Model</span>
                  <input
                    type="text"
                    list={modelListId}
                    value={codex.model ?? ''}
                    placeholder="Codex default"
                    spellCheck={false}
                    autoComplete="off"
                    maxLength={200}
                    onChange={(e) => setCodex({ model: e.target.value })}
                  />
                  <datalist id={modelListId}>
                    {models.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                  </datalist>
                </label>
                <label className="field">
                  <span>Effort</span>
                  <select value={effort ?? ''} onChange={(e) => setCodex({ ...codex, effort: e.target.value as CodexEffort || undefined })}>
                    <option value="">Codex default</option>
                    {efforts.map((effort) => <option key={effort} value={effort}>{effort === 'xhigh' ? 'Extra high' : effort[0].toUpperCase() + effort.slice(1)}</option>)}
                  </select>
                </label>
              </div>
              <div className="hint">Leave the model empty and effort on Codex default to use Codex’s own settings.</div>
            </div>
          )}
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
            <div className="hint">{keyHint('⌘↩', 'Ctrl+↩')} to start.{provider === 'claude' && ' / at the start suggests commands.'}</div>
          </div>
          {provider === 'vibe' ? <div className="hint">Vibe runs locally with its own approval settings.</div> : (
            <>
              <label className="check">
                <input type="checkbox" checked={sealed} onChange={(e) => setSealed(e.target.checked)} />
                <span>Sealed with snitcher</span>
              </label>
              <div className="hint">{providerName(provider)} runs in a podman container that sees only this folder and reaches only allowed hosts.</div>
            </>
          )}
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
              <span className="hint saved-quick">Saved as quick start ({keyHint('⌥⌘', 'Ctrl+Shift+Alt')} / ▾ next to New session)</span>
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
