import { useEffect, useRef, useState } from 'react'
import { fillPlaceholders, placeholders } from '../shared/quickstart'
import type { QuickStart } from '../shared/types'
import { api } from './format'

interface Props {
  quickStart: QuickStart
  onStart: (prompt: string) => Promise<boolean>
  onClose: () => void
}

/** Asks for a quick start's values (its `{{name}}` placeholders), then starts it. */
export function QuickStartDialog({ quickStart: q, onStart, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null)
  const firstRef = useRef<HTMLInputElement>(null)
  const names = placeholders(q.prompt)
  const [values, setValues] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const filled = names.every((n) => values[n]?.trim())
  const prompt = fillPlaceholders(q.prompt, Object.fromEntries(names.map((n) => [n, values[n]?.trim() ?? ''])))

  useEffect(() => {
    ref.current?.showModal()
    // A link on the clipboard goes into the first field, selected, so typing replaces it.
    void api.readClipboard().then((text) => {
      const t = text.trim()
      if (!/^https?:\/\/\S+$/.test(t)) return
      setValues((v) => (v[names[0]] ? v : { ...v, [names[0]]: t }))
      requestAnimationFrame(() => firstRef.current?.select())
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when opened
  }, [])

  const start = async () => {
    if (!filled || busy) return
    setBusy(true)
    const ok = await onStart(prompt)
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
          <span>{q.name}</span>
        </div>
        <div className="details-body">
          {names.map((n, i) => (
            <label key={n} className="field">
              <span>{n}</span>
              <input
                ref={i === 0 ? firstRef : undefined}
                type="text"
                autoFocus={i === 0}
                spellCheck={false}
                value={values[n] ?? ''}
                onChange={(e) => setValues((v) => ({ ...v, [n]: e.target.value }))}
              />
            </label>
          ))}
          <div className="field">
            <span>Prompt</span>
            <div className="quick-preview mono">{prompt}</div>
            {error ? <div className="hint error">{error}</div> : <div className="hint">in {q.folder}</div>}
          </div>
          <div className="actions">
            <span className="spacer" />
            <button type="button" className="btn-secondary" onClick={() => ref.current?.close()}>
              Cancel
            </button>
            <button type="submit" className="btn-primary" disabled={!filled || busy}>
              Start session
            </button>
          </div>
        </div>
      </form>
    </dialog>
  )
}
