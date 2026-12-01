// Review Desk: the tab of a review session. The review on top, the review session's Claude Code terminal below.
// See SPEC.md → Review Desk.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { ReviewAxis, ReviewComment, ReviewDecision, ReviewView, Session, Severity } from '../shared/types'
import { api, title } from './format'
import { focusTerm } from './Terminal'

type State = 'pending' | 'confirmed' | 'edited' | 'dismissed' | 'fixed'
/** review: you decide; waiting: the author fixes; reviewing: the reviewer runs a round or a full review. */
type Phase = 'review' | 'waiting' | 'reviewing'

const AXIS_LABEL: Record<ReviewAxis, string> = { correctness: 'Correctness', standards: 'Standards', spec: 'Spec', you: 'You' }
const SYM: Record<Severity, string> = { High: '!', Medium: '▲', Low: '•', Nit: '·' }
const SEV_RANK: Record<Severity, number> = { High: 0, Medium: 1, Low: 2, Nit: 3 }
/** The author counts as done when its Claude Code printed nothing this long (its spinner redraws while it works). */
const QUIET_MS = 5000

const ROUND_PROMPT = '/review-mr --round --no-server'
const FULL_PROMPT = '/review-mr --full --no-server'
const handBackPrompt = (dir: string) =>
  `Fix the review comments in COMMENTS.md, in ${dir}. For each comment you do not fix, add a "## <comment id>" section with the reason to REPLIES.md in that folder (replace the file if it exists). Do not commit COMMENTS.md, REPLIES.md, REVIEW.md, review.json or review-state.json.`

/**
 * Pygments HTML of one line → HTML with only text and `<span class>`. review.json is written by an agent:
 * nothing else from it may reach the page, which can type into terminals.
 */
function safeLine(html: string): string {
  const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  const walk = (n: Node): string => {
    if (n.nodeType === Node.TEXT_NODE) return esc(n.textContent ?? '')
    if (!(n instanceof HTMLElement)) return ''
    const inner = [...n.childNodes].map(walk).join('')
    const cls = n.tagName === 'SPAN' ? (n.getAttribute('class') ?? '') : ''
    return /^[a-z0-9 ]+$/.test(cls) ? `<span class="${cls}">${inner}</span>` : inner
  }
  return [...new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html').body.childNodes].map(walk).join('')
}
const toLines = (t: string) => {
  const a = t.split('\n')
  if (a.length > 1 && a.at(-1) === '') a.pop()
  return a
}

interface Props {
  /** The review session: its folder holds the review files. */
  review: Session
  /** Its Claude Code terminal, shown below the Desk (or alone, before the first review is written). */
  terminal: ReactNode
  reviewTerm: string
  /** The session it reviews, when known. */
  author?: Session
  /** Type text into a terminal; `submit` also presses Enter. */
  type: (termId: string, text: string, submit: boolean) => void
  /** Type the prompt into the author's Claude Code (resumed first if needed). Returns its terminal id. */
  onHandBack: (prompt: string) => string | undefined
  /** When a terminal last printed something (ms), 0 if never. */
  lastOutput: (termId: string) => number
}

export function ReviewDesk({ review: session, terminal, reviewTerm, author, type, onHandBack, lastOutput }: Props) {
  const [view, setView] = useState<ReviewView>()
  // Bumped on every change of review.json: ends a running round.
  const [version, setVersion] = useState(0)
  const [curId, setCurId] = useState<string>()
  const [autoNext, setAutoNext] = useState(true)
  const [editing, setEditing] = useState<Record<string, string>>({})
  const [adding, setAdding] = useState<{ file: string | null; line: number | null; text: string }>()
  const [phase, setPhase] = useState<Phase>('review')
  const [full, setFull] = useState(false)
  const [error, setError] = useState<string>()
  const curRef = useRef<HTMLDivElement>(null)
  // The review.json version when a round started: a newer one ends it.
  const [since, setSince] = useState(0)
  const startedAt = useRef({ time: 0, authorTerm: '' })

  // A half-written review.json reads as no review: keep the last good one meanwhile.
  const load = useCallback(
    () => api.review.get(session.id).then((v) => v && setView((prev) => (v.review || !prev?.review ? v : prev))),
    [session.id],
  )
  useEffect(() => {
    void load()
    return api.review.onChanged((id) => {
      if (id !== session.id) return
      setVersion((n) => n + 1)
      void load()
    })
  }, [session.id, load])

  // A round ends when the reviewer writes review.json again.
  if (phase === 'reviewing' && version > since) setPhase('review')
  // Waiting: once the author is quiet after the hand-back, the next round starts.
  useEffect(() => {
    if (phase !== 'waiting') return
    const t = setInterval(() => {
      const { time, authorTerm } = startedAt.current
      const last = lastOutput(authorTerm)
      if (last <= time || Date.now() - last < QUIET_MS) return
      setSince(version)
      type(reviewTerm, ROUND_PROMPT, true)
      setFull(false)
      setPhase('reviewing')
    }, 1000)
    return () => clearInterval(t)
  }, [phase, version, lastOutput, type, reviewTerm])

  const r = view?.review
  const st = view?.state
  const stateOf = (id: string): State => {
    if (r?.results[id]?.kind === 'fixed') return 'fixed'
    const d = st?.decisions[id]
    if (!d) return 'pending'
    if (d.status === 'dismissed') return 'dismissed'
    return d.body ? 'edited' : 'confirmed'
  }
  const own = (id: string) => !!st?.mine.some((c) => c.id === id)
  const all = useMemo(() => [...(r?.comments ?? []), ...(st?.mine ?? [])], [r, st])
  // Open ones first (worst first, then by file and line), fixed ones last.
  const list = [...all].sort(
    (a, b) =>
      Number(stateOf(a.id) === 'fixed') - Number(stateOf(b.id) === 'fixed') ||
      SEV_RANK[a.sev ?? 'Low'] - SEV_RANK[b.sev ?? 'Low'] ||
      (a.file ?? '~').localeCompare(b.file ?? '~') ||
      (a.line ?? 0) - (b.line ?? 0),
  )
  const at = Math.max(0, list.findIndex((c) => c.id === curId))
  const current = list[at]
  const toSend = all.filter((c) => ['confirmed', 'edited'].includes(stateOf(c.id)))
  const busy = phase !== 'review'
  useEffect(() => curRef.current?.scrollIntoView({ block: 'center' }), [current?.id])

  const apply = (p: Promise<ReviewView | undefined>) =>
    p.then((v) => {
      if (!v) return setError('Could not save. Is the review folder still there?')
      setError(undefined)
      setView(v)
    })
  const decide = (id: string, d: ReviewDecision | null) => {
    const i = list.findIndex((c) => c.id === id)
    if (d && autoNext && !own(id) && list[i + 1]) setCurId(list[i + 1].id)
    setEditing((e) => {
      const n = { ...e }
      delete n[id]
      return n
    })
    void apply(api.review.decide(session.id, id, d))
  }
  const addMine = () => {
    const text = adding?.text.trim()
    if (!adding || !text) return
    const before = new Set(st?.mine.map((c) => c.id))
    void api.review.addComment(session.id, adding.file, adding.line, text).then((v) => {
      if (!v) return setError('Could not save. Is the review folder still there?')
      setError(undefined)
      setView(v)
      setAdding(undefined)
      setCurId(v.state.mine.find((c) => !before.has(c.id))?.id)
    })
  }
  const handBack = () => {
    const authorTerm = onHandBack(handBackPrompt(session.cwd ?? 'the review folder'))
    if (!authorTerm) return setError('The reviewed session is not available.')
    startedAt.current = { time: Date.now(), authorTerm }
    setPhase('waiting')
  }
  const fullReview = () => {
    setSince(version)
    type(reviewTerm, FULL_PROMPT, true)
    setFull(true)
    setPhase('reviewing')
  }
  const askClaude = (c: ReviewComment) => {
    type(reviewTerm, `About ${c.id} (${c.file ? `${c.file}:${c.line}` : 'general'}): `, false)
    focusTerm(reviewTerm)
  }

  // Highlighted lines per file, cleaned once per review; only files whose lines line up with the plain text.
  const highlighted = useMemo(() => {
    const out: Record<string, string[]> = {}
    for (const [file, html] of Object.entries(r?.highlighted ?? {})) {
      const h = toLines(html)
      if (h.length === toLines(r?.sources[file] ?? '').length) out[file] = h.map(safeLine)
    }
    return out
  }, [r])

  const editor = () =>
    adding && (
      <div className="desk-card current">
        <div className="desk-card-head">
          <span className="desk-card-title">New comment</span>
          <span className="desk-label">You</span>
        </div>
        <textarea
          className="desk-edit"
          value={adding.text}
          placeholder={adding.file ? 'Your comment on this line…' : 'Your general comment…'}
          onChange={(e) => setAdding({ ...adding, text: e.target.value })}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && e.metaKey) addMine()
            if (e.key === 'Escape') setAdding(undefined)
          }}
          autoFocus
        />
        <div className="desk-actions">
          <button type="button" className="desk-btn primary" disabled={!adding.text.trim()} onClick={addMine}>Add comment</button>
          <button type="button" className="desk-btn" onClick={() => setAdding(undefined)}>Cancel</button>
        </div>
      </div>
    )

  const card = (c: ReviewComment, isCur: boolean) => {
    const s = stateOf(c.id)
    const text = st?.decisions[c.id]?.body ?? c.body
    const result = r?.results[c.id]
    return (
      <div key={c.id} className={'desk-card' + (isCur ? ' current' : '') + (s === 'dismissed' || s === 'fixed' ? ' dismissed' : '')}>
        <div className="desk-card-head">
          {c.sev && <span className={'desk-sev ' + c.sev}>{SYM[c.sev]} {c.sev}</span>}
          <span className="desk-card-title">{c.title}</span>
          {c.axes.map((a) => (
            <span key={a} className="desk-label" title={c.axes.length > 1 ? 'Raised by more than one reviewer: merged into one comment' : undefined}>{AXIS_LABEL[a]}</span>
          ))}
          {c.round && <span className="desk-label new">New in round {c.round}</span>}
          <span className={'desk-state ' + s}>{s !== 'fixed' && own(c.id) ? 'yours' : s}</span>
        </div>
        {result?.kind === 'fixed' && <div className="desk-result fixed">✓ Fixed in round {result.round}</div>}
        {result?.kind === 'notfixed' && <div className="desk-result notfixed">✕ Not fixed in round {result.round}. Confirm to send it again, or dismiss it.</div>}
        {result?.kind === 'answered' && (
          <div className="desk-result answered">
            <div>↩ {author ? title(author) : 'The author'} answered in round {result.round}:</div>
            <div className="desk-answer">{result.note}</div>
            <div>Dismiss to accept the answer, or confirm to send the comment again.</div>
          </div>
        )}
        {s === 'fixed' ? null : (
          <>
            {(c.evidence || c.fix) && (
              <dl>
                {c.evidence && (<><dt>Evidence</dt><dd>{c.evidence}</dd></>)}
                {c.fix && (<><dt>Fix</dt><dd>{c.fix}</dd></>)}
              </dl>
            )}
            {editing[c.id] !== undefined ? (
              <>
                <textarea className="desk-edit" value={editing[c.id]} onChange={(e) => setEditing((x) => ({ ...x, [c.id]: e.target.value }))} autoFocus />
                <div className="desk-actions">
                  <button type="button" className="desk-btn primary" onClick={() => decide(c.id, { status: 'confirmed', body: editing[c.id] })}>{own(c.id) ? 'Save' : 'Save and confirm'}</button>
                  <button type="button" className="desk-btn" onClick={() => setEditing((x) => { const n = { ...x }; delete n[c.id]; return n })}>Cancel</button>
                </div>
              </>
            ) : (
              <>
                <div className="desk-body">{text}</div>
                {own(c.id) ? (
                  <div className="desk-actions">
                    <button type="button" className="desk-btn" onClick={() => setEditing((x) => ({ ...x, [c.id]: text }))}>Edit</button>
                    <button type="button" className="desk-btn" onClick={() => void apply(api.review.removeComment(session.id, c.id))}>Delete</button>
                  </div>
                ) : (
                  <div className="desk-actions">
                    <button type="button" className="desk-btn primary" onClick={() => decide(c.id, { status: 'confirmed' })}>Confirm</button>
                    <button type="button" className="desk-btn" onClick={() => setEditing((x) => ({ ...x, [c.id]: text }))}>Edit</button>
                    <button type="button" className="desk-btn" onClick={() => decide(c.id, { status: 'dismissed' })}>Dismiss</button>
                    <button type="button" className="desk-btn" onClick={() => decide(c.id, null)} disabled={s === 'pending'}>Reset</button>
                    <span className="spacer" />
                    <button type="button" className="desk-btn ask" onClick={() => askClaude(c)} title="Ask the review session about this comment">Ask Claude</button>
                  </div>
                )}
              </>
            )}
          </>
        )}
      </div>
    )
  }

  const code = () => {
    if (adding && !adding.file) return <div className="desk-solo">{editor()}</div>
    if (!current) return <div className="desk-empty">No comments. Nothing to hand back.</div>
    const file = current.file
    if (!file || !r || !(file in r.sources)) return <div className="desk-solo">{card(current, true)}</div>
    const lines = toLines(r.sources[file])
    const shown = all.filter((c) => c.file === file)
    const added = new Set(r.added[file] ?? [])
    const hlLines = highlighted[file]
    return lines.map((t, i) => (
      <div key={i}>
        <div className={'desk-ln' + (added.has(i + 1) ? ' add' : '') + (i + 1 === current.line ? ' hl' : '')}>
          <button type="button" className="n" title="Add your own comment on this line" onClick={() => setAdding({ file, line: i + 1, text: '' })}>
            {i + 1}
          </button>
          <span className="mk" aria-label={added.has(i + 1) ? 'added' : undefined}>{added.has(i + 1) ? '+' : ''}</span>
          {/* safeLine keeps only text and <span class>. */}
          {hlLines ? <pre dangerouslySetInnerHTML={{ __html: hlLines[i] }} /> : <pre>{t}</pre>}
        </div>
        {shown.filter((c) => c.line === i + 1).map((c) => (
          <div key={c.id} className="desk-inline" ref={c.id === current.id ? curRef : undefined}>
            {card(c, c.id === current.id)}
          </div>
        ))}
        {adding?.file === file && adding.line === i + 1 && <div className="desk-inline">{editor()}</div>}
      </div>
    ))
  }

  return (
    <div className={'review-split' + (r ? ' has-review' : '')}>
      {/* Always mounted, in the same place: the terminal below must never remount. */}
      <section className="desk" hidden={!r} aria-label="Review Desk">
        <div className="desk-head">
          <label className="desk-next">
            <input type="checkbox" checked={autoNext} onChange={(e) => setAutoNext(e.target.checked)} />
            Next comment after a decision
          </label>
          <button type="button" className="desk-btn" onClick={() => setAdding({ file: null, line: null, text: '' })} title="Or click a line number to comment on that line">
            + Comment
          </button>
          <span className="spacer" />
          <button type="button" className="desk-btn" disabled={at <= 0} onClick={() => setCurId(list[at - 1].id)}>←</button>
          <span className="desk-pos">{list.length ? `${at + 1} / ${list.length}` : '0 / 0'}</span>
          <button type="button" className="desk-btn" disabled={at >= list.length - 1} onClick={() => setCurId(list[at + 1].id)}>→</button>
        </div>
        {busy && (
          <div className="desk-banner" role="status">
            <span className="desk-spin" aria-hidden />
            {phase === 'waiting'
              ? `Waiting for “${author ? title(author) : 'the author'}” to fix the comments…`
              : full
                ? 'Full review: the reviewer checks the whole branch again…'
                : `Round ${(r?.round ?? 1) + 1}: the reviewer checks the new commits…`}
            <span className="spacer" />
            <button type="button" className="desk-link" onClick={() => setPhase('review')} title="Stop waiting. Nothing is sent or stopped.">
              Stop waiting
            </button>
          </div>
        )}
        {error && <div className="desk-banner error" role="alert">{error}</div>}
        <div className="desk-file mono">
          {adding && !adding.file ? 'New general comment' : current ? (current.file ?? 'General comment') : ''}
          <span className="desk-round">Round {r?.round ?? 1} · head {r?.sha.slice(0, 8)}</span>
        </div>
        <div className="desk-code">{code()}</div>
        <div className="desk-foot">
          <button type="button" className="desk-btn big" disabled={busy} onClick={fullReview} title="Review the whole branch again, not only the new commits. Use it before you merge.">
            Full review
          </button>
          <span className="spacer" />
          <button
            type="button"
            className="desk-btn primary big"
            disabled={!toSend.length || busy || !author}
            onClick={handBack}
            title={
              !author
                ? 'The reviewed session is not available'
                : toSend.length
                  ? `Send the ${toSend.length} comments you kept (confirmed, edited or your own) to “${title(author)}” to fix. Then the reviewer checks the fixes.`
                  : 'Confirm a comment first'
            }
          >
            Hand back to agent ▸
          </button>
        </div>
      </section>
      <div className="desk-term">{terminal}</div>
    </div>
  )
}
