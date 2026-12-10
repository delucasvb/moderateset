import { useEffect, useRef, useState } from 'react'
import { PROVIDERS, providerName, type Provider, type QuickStart, type Settings, type SnitcherStatus } from '../shared/types'
import { api, keyHint, tildify } from './format'
import { CloseIcon } from './icons'
import { PromptField } from './PromptField'
import { FolderField } from './FolderField'
import { placeholders } from '../shared/quickstart'

interface Props {
  settings: Settings
  /** Folders of existing sessions, most recent first: suggestions for quick-start folders. */
  recentFolders: string[]
  onChange: (patch: Partial<Settings>) => void
  onClose: () => void
}

const dirOf = (file: string) => file.slice(0, file.lastIndexOf('/')) || '/'

/** Changes apply and save at once, like the details panel. */
export function SettingsDialog({ settings: s, recentFolders, onChange, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    ref.current?.showModal()
  }, [])

  const pickHistory = async () => {
    const dir = await api.pickFolder('Claude Code history folder', s.historyDir)
    if (dir) onChange({ historyDir: dir })
  }
  const pickMeta = async () => {
    const dir = await api.pickFolder('Folder for sessions.json', dirOf(s.metaFile))
    if (dir) onChange({ metaFile: `${dir}/sessions.json` })
  }

  return (
    <dialog ref={ref} className="settings" onClose={onClose}>
      <div className="details-head">
        <span>Settings</span>
      </div>
      <div className="details-body">
        <label className="field">
          <span>Default agent for new sessions</span>
          <select value={s.defaultProvider} onChange={(e) => onChange({ defaultProvider: e.target.value as Provider })}>
            {PROVIDERS.map((p) => <option key={p} value={p}>{providerName(p)}</option>)}
          </select>
        </label>
        <label className="field">
          <span>Codex command</span>
          <input className="mono" type="text" defaultValue={s.codexCommand} placeholder="codex" onBlur={(e) => {
            onChange({ codexCommand: e.target.value })
            e.target.value = e.target.value.trim() || 'codex'
          }} />
          <div className="hint">For example: caveman codex. Used for new sessions, resume, and copied commands. Runs in your login shell; quote executable paths containing spaces.</div>
        </label>
        <div className="field">
          <span>Claude Code history folder</span>
          <div className="path-row">
            <span className="mono">{tildify(s.historyDir)}</span>
            <button type="button" className="btn-secondary" onClick={pickHistory}>Choose…</button>
          </div>
        </div>
        <div className="field">
          <span>Codex history folder</span>
          <div className="path-row">
            <span className="mono">{tildify(s.codexHistoryDir)}</span>
            <button type="button" className="btn-secondary" onClick={async () => {
              const dir = await api.pickFolder('Codex history folder', s.codexHistoryDir)
              if (dir) onChange({ codexHistoryDir: dir })
            }}>Choose…</button>
          </div>
        </div>
        <div className="field">
          <span>Metadata file</span>
          <div className="path-row">
            <span className="mono">{tildify(s.metaFile)}</span>
            <button type="button" className="btn-secondary" onClick={pickMeta}>Choose folder…</button>
          </div>
          <div className="hint">If the new folder already has a sessions.json (e.g. synced from another Mac), that file is used. Otherwise your current data is copied there.</div>
        </div>
        <div className="field-row">
          <label className="field" style={{ flexGrow: 1 }}>
            <span>Terminal font</span>
            <input type="text" defaultValue={s.terminalFont} onChange={(e) => e.target.value.trim() && onChange({ terminalFont: e.target.value })} />
          </label>
          <label className="field" style={{ width: 80 }}>
            <span>Size</span>
            <input type="number" min={8} max={32} defaultValue={s.terminalFontSize} onChange={(e) => e.target.valueAsNumber >= 8 && e.target.valueAsNumber <= 32 && onChange({ terminalFontSize: e.target.valueAsNumber })} />
          </label>
        </div>
        <label className="check">
          <input type="checkbox" checked={s.hideDone} onChange={(e) => onChange({ hideDone: e.target.checked })} />
          <span>Hide sessions marked Done</span>
        </label>
        <div className="hint">Search and the Done filter still show them.</div>
        <label className="check">
          <input type="checkbox" checked={s.askDoneOnClose} onChange={(e) => onChange({ askDoneOnClose: e.target.checked })} />
          <span>Ask to mark a session Done when closing its tab</span>
        </label>

        <Snitcher sealedByDefault={s.sealedByDefault} onChange={onChange} />

        <QuickStarts list={s.quickStarts} sealedByDefault={s.sealedByDefault} recentFolders={recentFolders} onChange={(quickStarts) => onChange({ quickStarts })} />

        <div className="actions">
          <button type="button" className="btn-primary" onClick={() => ref.current?.close()}>Done</button>
        </div>
      </div>
    </dialog>
  )
}

/** Sealed sessions: the default, and where snitcher's clone lives (kept up to date daily). */
function Snitcher({ sealedByDefault, onChange }: { sealedByDefault: boolean; onChange: (patch: Partial<Settings>) => void }) {
  const [st, setSt] = useState<SnitcherStatus>()
  const [busy, setBusy] = useState(false)
  const [token, setToken] = useState('')
  useEffect(() => void api.snitcher.status().then(setSt), [])
  const saveToken = (value: string) =>
    void run(() => api.snitcher.setToken(value)).then(() => setToken(''))
  const run = async (f: () => Promise<SnitcherStatus>) => {
    setBusy(true)
    setSt(await f())
    setBusy(false)
  }
  return (
    <div className="field">
      <span>Snitcher</span>
      <label className="check">
        <input type="checkbox" checked={sealedByDefault} onChange={(e) => onChange({ sealedByDefault: e.target.checked })} />
        <span>Start new sessions sealed</span>
      </label>
      <div className="path-row">
        <span className="mono">{st?.dir ? tildify(st.dir) : st?.dir === null ? 'Skipped: not kept up to date' : 'Not set: asked at the first sealed start'}</span>
        <button type="button" className="btn-secondary" disabled={busy} onClick={() => void run(api.snitcher.chooseDir)}>Choose…</button>
        {st?.dir && <button type="button" className="btn-secondary" disabled={busy} onClick={() => void run(api.snitcher.checkNow)}>Check now</button>}
      </div>
      {api.mac && (
        <div className="path-row">
          <input
            type="password"
            value={token}
            placeholder={st?.hasToken ? 'Login token saved' : 'Paste the token from claude setup-token'}
            aria-label="Login token for sealed sessions"
            autoComplete="off"
            onChange={(e) => setToken(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && token.trim()) {
                e.preventDefault()
                saveToken(token)
              }
            }}
          />
          <button type="button" className="btn-secondary" disabled={busy || !token.trim()} onClick={() => saveToken(token)}>Save token</button>
          {st?.hasToken && <button type="button" className="btn-secondary" disabled={busy} onClick={() => saveToken('')}>Remove</button>}
        </div>
      )}
      <div className="hint">
        {busy ? 'Working…' : [st?.message, st?.checkedAt && `Checked ${new Date(st.checkedAt).toLocaleString()}`].filter(Boolean).join(' · ') || 'The folder of snitcher’s git clone. Once a day Moderateset pulls it and runs install.sh.'}
      </div>
      <div className="hint">
        {api.mac ? <>The container can’t read your Mac’s login (it’s in the Keychain), so sealed Claude Code sessions log in with a long-lived token from <code>claude setup-token</code>. Without a valid one, a sealed start gets one for you. </> : 'Sealed Claude Code sessions use Claude Code’s own login. '}Sealed Codex sessions use Codex’s own login file (<code>~/.codex/auth.json</code>).
        {api.mac && st?.tokenSavedAt && ` Token saved ${new Date(st.tokenSavedAt).toLocaleDateString()}; it lasts a year.`}
      </div>
    </div>
  )
}

/** Quick starts: one-click new sessions (the ▾ next to New session, and ⌥⌘1–9). */
function QuickStarts({ list, sealedByDefault, recentFolders, onChange }: { list: QuickStart[]; sealedByDefault: boolean; recentFolders: string[]; onChange: (l: QuickStart[]) => void }) {
  const update = (id: string, patch: Partial<QuickStart>) => onChange(list.map((q) => (q.id === id ? { ...q, ...patch } : q)))
  const move = (i: number, by: number) => {
    const l = [...list]
    ;[l[i], l[i + by]] = [l[i + by], l[i]]
    onChange(l)
  }
  return (
    <div className="field quick-starts">
      <span>Quick starts</span>
      {list.length === 0 && <div className="hint">None yet. Add one here, or use “Save as quick start” in the New session dialog.</div>}
      <div className="hint">Use {'{{name}}'} in a prompt for a value you give when starting it, e.g. /review-mr {'{{MR link}}'}.</div>
      {list.map((q, i) => (
        <QuickStartRow
          key={q.id}
          q={q}
          sealedByDefault={sealedByDefault}
          recentFolders={recentFolders}
          shortcut={i < 9 ? `${keyHint("⌥⌘", "Ctrl+Shift+Alt+")}${i + 1}` : undefined}
          onChange={(p) => update(q.id, p)}
          onUp={i > 0 ? () => move(i, -1) : undefined}
          onDown={i < list.length - 1 ? () => move(i, 1) : undefined}
          onRemove={() => onChange(list.filter((x) => x.id !== q.id))}
        />
      ))}
      <button
        type="button"
        className="btn-secondary add-quick"
        onClick={() => onChange([...list, { id: crypto.randomUUID(), name: 'New quick start', prompt: '', folder: '~' }])}
      >
        + Add quick start
      </button>
    </div>
  )
}

interface RowProps {
  q: QuickStart
  sealedByDefault: boolean
  recentFolders: string[]
  shortcut?: string
  onChange: (p: Partial<QuickStart>) => void
  onUp?: () => void
  onDown?: () => void
  onRemove: () => void
}

/** Edits keep local state, so typing isn't disturbed while settings round-trip through main. */
function QuickStartRow({ q, sealedByDefault, recentFolders, shortcut, onChange, onUp, onDown, onRemove }: RowProps) {
  const [name, setName] = useState(q.name)
  const [folder, setFolder] = useState(q.folder)
  const [prompt, setPrompt] = useState(q.prompt)
  return (
    <div className="quick-row">
      <div className="quick-head">
        <input type="text" value={name} placeholder="Name" aria-label="Name" onChange={(e) => {
            setName(e.target.value)
            onChange({ name: e.target.value })
          }}
        />
        {shortcut && <span className="quick-key">{shortcut}</span>}
        <button type="button" className="find-toggle" onClick={onUp} disabled={!onUp} aria-label="Move up" title="Move up">↑</button>
        <button type="button" className="find-toggle" onClick={onDown} disabled={!onDown} aria-label="Move down" title="Move down">↓</button>
        <button type="button" className="find-toggle" onClick={onRemove} aria-label="Remove" title="Remove">
          <CloseIcon />
        </button>
      </div>
      <label className="field">
        <span>Agent</span>
        <select value={q.provider ?? 'claude'} onChange={(e) => onChange({ provider: e.target.value as Provider })}>
          {PROVIDERS.map((p) => <option key={p} value={p}>{providerName(p)}</option>)}
        </select>
      </label>
      <FolderField
        value={folder}
        placeholder="Folder, e.g. ~/repos/app"
        aria-label="Folder"
        recentFolders={recentFolders}
        onChange={(v) => {
          setFolder(v)
          if (/^[/~]/.test(v.trim())) onChange({ folder: v.trim().replace(/(.)\/+$/, '$1') })
        }}
      />
      {q.provider === 'codex' && q.codex && <div className="hint">Model: {q.codex.model ?? 'Codex default'} · Effort: {q.codex.effort ?? 'Codex default'}</div>}
      <PromptField
        value={prompt}
        onChange={(v) => {
          setPrompt(v)
          onChange({ prompt: v })
        }}
        folder={folder}
        provider={q.provider}
        rows={2}
        placeholder="Opening prompt or /command (optional)"
      />
      {placeholders(prompt).length > 0 && <div className="hint">Asks for: {placeholders(prompt).join(', ')}</div>}
      {q.provider !== 'vibe' && <label className="check">
        <input type="checkbox" checked={q.sealed ?? sealedByDefault} onChange={(e) => onChange({ sealed: e.target.checked })} />
        <span>Sealed with snitcher</span>
      </label>}
    </div>
  )
}

