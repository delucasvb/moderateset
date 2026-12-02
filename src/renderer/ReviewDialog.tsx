import { useEffect, useRef, useState } from 'react'
import { cleanSetup } from '../shared/review'
import { REVIEW_EFFORTS, REVIEW_MODELS, type ReviewDefaults, type ReviewSetup, type Session } from '../shared/types'
import { api, title } from './format'

interface Props {
  session: Session
  onStart: (setup: ReviewSetup) => void
  onClose: () => void
}

const MODEL_LABEL: Record<(typeof REVIEW_MODELS)[number], string> = { opus: 'Opus', sonnet: 'Sonnet', haiku: 'Haiku', fable: 'Fable' }

// The last model and effort, per machine: most reviews use the same.
const remembered = (key: string) => {
  try {
    return localStorage.getItem(key) ?? ''
  } catch {
    return ''
  }
}
const remember = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value)
  } catch {
    // not remembered; the dialog starts with "As the session" next time
  }
}

/** Review: what to review against, and the model and effort of the review subagents. Enter starts it. */
export function ReviewDialog({ session, onStart, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null)
  const baseRef = useRef<HTMLInputElement>(null)
  const [defaults, setDefaults] = useState<ReviewDefaults>()
  const [base, setBase] = useState('')
  const [model, setModel] = useState<string>(session.review?.model ?? remembered('reviewModel'))
  const [effort, setEffort] = useState<string>(session.review?.effort ?? remembered('reviewEffort'))
  const setup = cleanSetup({ base, model, effort })

  useEffect(() => {
    ref.current?.showModal()
    void api.review.defaults(session.id).then((d) => {
      if (!d) return
      setDefaults(d)
      setBase((b) => b || d.base)
      requestAnimationFrame(() => baseRef.current?.select())
    })
  }, [session.id])

  const start = () => {
    if (!setup) return
    remember('reviewModel', model)
    remember('reviewEffort', effort)
    onStart(setup)
    ref.current?.close()
  }

  return (
    <dialog ref={ref} className="settings new-dialog" onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          start()
        }}
      >
        <div className="details-head">
          <span>Review “{title(session)}”</span>
        </div>
        <div className="details-body">
          <label className="field">
            <span>Review against</span>
            <input
              ref={baseRef}
              type="text"
              autoFocus
              spellCheck={false}
              value={base}
              placeholder={defaults ? '' : 'Looking for the MR…'}
              onChange={(e) => setBase(e.target.value)}
            />
            <div className="hint">
              {defaults ? `From the ${defaults.from}. A branch, commit, MR number or MR link.` : 'A branch, commit, MR number or MR link.'}
              {defaults && defaults.uncommitted > 0 && (
                <div className="hint error">
                  {defaults.uncommitted} changed {defaults.uncommitted === 1 ? 'file is' : 'files are'} not committed. The review sees commits only.
                </div>
              )}
            </div>
          </label>
          <div className="field-row">
            <label className="field">
              <span>Model of the reviewers</span>
              <select value={model} onChange={(e) => setModel(e.target.value)}>
                <option value="">As the session</option>
                {REVIEW_MODELS.map((m) => (
                  <option key={m} value={m}>{MODEL_LABEL[m]}</option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Effort</span>
              <select value={effort} onChange={(e) => setEffort(e.target.value)}>
                <option value="">As the session</option>
                {REVIEW_EFFORTS.map((x) => (
                  <option key={x} value={x}>{x}</option>
                ))}
              </select>
            </label>
          </div>
          <div className="hint">For all review subagents. The session itself only starts them and passes their review on.</div>
          <div className="actions">
            <span className="spacer" />
            <button type="button" className="btn-secondary" onClick={() => ref.current?.close()}>
              Cancel
            </button>
            <button type="submit" className="btn-primary" disabled={!setup}>
              Start review
            </button>
          </div>
        </div>
      </form>
    </dialog>
  )
}
