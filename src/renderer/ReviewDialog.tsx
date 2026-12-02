import { useEffect, useId, useRef, useState } from 'react'
import { cleanSetup } from '../shared/review'
import { CODEX_EFFORTS, REVIEW_EFFORTS, REVIEW_MODELS, type CodexModel, type ReviewDefaults, type ReviewSetup, type Session } from '../shared/types'
import { ago, api, title } from './format'

interface Props {
  session: Session
  /** `fresh`: a new review (the earlier one is deleted); else continue the review in the folder. */
  onStart: (setup: ReviewSetup, fresh: boolean) => void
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

/**
 * Review: continue the review in the session's folder, or start a new one (what to review against).
 * A new one also sets the model and effort of the review subagents; continuing keeps those of the review. Enter does the main action.
 */
export function ReviewDialog({ session, onStart, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null)
  const baseRef = useRef<HTMLInputElement>(null)
  const goRef = useRef<HTMLButtonElement>(null)
  const [defaults, setDefaults] = useState<ReviewDefaults>()
  const [base, setBase] = useState('')
  const codex = session.provider === 'codex'
  // Remembered per agent: their models and efforts differ.
  const key = codex ? 'codexReview' : 'review'
  const [model, setModel] = useState<string>(session.review?.model ?? remembered(`${key}Model`))
  const [effort, setEffort] = useState<string>(session.review?.effort ?? remembered(`${key}Effort`))
  const [codexModels, setCodexModels] = useState<CodexModel[]>([])
  const modelListId = useId()
  const efforts: readonly string[] = codex ? (codexModels.find((m) => m.id === model.trim())?.efforts ?? CODEX_EFFORTS) : REVIEW_EFFORTS
  // With an earlier review, the dialog offers to continue it; "Start over" switches to a new one.
  const [startOver, setStartOver] = useState(false)
  const existing = defaults?.existing
  const fresh = !existing || startOver
  // Continuing keeps the base of the earlier review (rounds don't use it).
  const setup = cleanSetup({ base: fresh ? base : (session.review?.base ?? base), model: model.trim(), effort: efforts.includes(effort) ? effort : '' })

  useEffect(() => {
    ref.current?.showModal()
    void api.review.defaults(session.id).then((d) => {
      if (!d) return
      setDefaults(d)
      setBase((b) => b || d.base)
    })
  }, [session.id])
  useEffect(() => {
    if (codex) void api.listCodexModels().then(setCodexModels).catch(() => setCodexModels([]))
  }, [codex])
  // A new review: select the base, so typing replaces it. Continuing: Enter continues.
  useEffect(() => {
    if (!defaults) return
    if (fresh) baseRef.current?.select()
    else goRef.current?.focus()
  }, [defaults, fresh])

  const start = () => {
    if (!setup || !defaults) return
    if (fresh) {
      remember(`${key}Model`, model.trim())
      remember(`${key}Effort`, effort)
    }
    onStart(setup, fresh)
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
          {!defaults && <div className="hint">Looking for an earlier review and the MR…</div>}

          {existing && (
            <div className={'review-found' + (startOver ? ' replaced' : '')}>
              <div className="review-found-title">{startOver ? 'The earlier review will be deleted' : 'A review is in progress'}</div>
              <div className="hint">
                Round {existing.round} · {existing.decided} of {existing.comments} comments decided · {ago(new Date(existing.at).toISOString())}
              </div>
              {existing.outdated && !startOver && (
                <div className="hint">The branch has new commits since. Hand back to agent or Full review checks them.</div>
              )}
              <button type="button" className="desk-link" onClick={() => setStartOver(!startOver)}>
                {startOver ? 'Keep it and continue instead' : 'Start over with a new review'}
              </button>
            </div>
          )}

          {defaults && fresh && (
            <label className="field">
              <span>Review against</span>
              <input ref={baseRef} type="text" spellCheck={false} value={base} onChange={(e) => setBase(e.target.value)} />
              <div className="hint">
                From the {defaults.from}. A branch, commit, MR number or MR link.
                {defaults.uncommitted > 0 && (
                  <div className="hint error">
                    {defaults.uncommitted} changed {defaults.uncommitted === 1 ? 'file is' : 'files are'} not committed. The review sees commits only.
                  </div>
                )}
              </div>
            </label>
          )}

          {fresh && (
            <>
              <div className="field-row">
                <label className="field">
                  <span>Model of the reviewers</span>
                  {codex ? (
                    <>
                      <input type="text" list={modelListId} value={model} placeholder="As the session" spellCheck={false} autoComplete="off" maxLength={100} onChange={(e) => setModel(e.target.value)} />
                      <datalist id={modelListId}>
                        {codexModels.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                      </datalist>
                    </>
                  ) : (
                    <select value={model} onChange={(e) => setModel(e.target.value)}>
                      <option value="">As the session</option>
                      {REVIEW_MODELS.map((m) => (
                        <option key={m} value={m}>{MODEL_LABEL[m]}</option>
                      ))}
                    </select>
                  )}
                </label>
                <label className="field">
                  <span>Effort</span>
                  <select value={efforts.includes(effort) ? effort : ''} onChange={(e) => setEffort(e.target.value)}>
                    <option value="">As the session</option>
                    {efforts.map((x) => (
                      <option key={x} value={x}>{x}</option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="hint">For all review subagents. The session itself only starts them and passes their review on.</div>
            </>
          )}
          <div className="actions">
            <span className="spacer" />
            <button type="button" className="btn-secondary" onClick={() => ref.current?.close()}>
              Cancel
            </button>
            <button type="submit" className="btn-primary" disabled={!setup || !defaults} ref={goRef}>
              {!existing ? 'Start review' : startOver ? 'Start new review' : 'Continue review'}
            </button>
          </div>
        </div>
      </form>
    </dialog>
  )
}
