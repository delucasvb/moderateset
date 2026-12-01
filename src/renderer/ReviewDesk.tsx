// ponytail: clickable prototype only. Dummy review data and rounds on timers; no server, no files, no real Claude Code.
import { useEffect, useRef, useState } from 'react'
import type { Session } from '../shared/types'
import { title } from './format'
import { CloseIcon } from './icons'

type Sev = 'High' | 'Medium' | 'Low' | 'Nit'
/** Who raised a comment: one of the reviewers, or you. */
type Axis = 'correctness' | 'standards' | 'spec' | 'you'
type State = 'pending' | 'confirmed' | 'edited' | 'dismissed' | 'fixed'
/** review: you decide; waiting: the session on the left fixes; reviewing: the reviewer checks the new commits. */
type Phase = 'review' | 'waiting' | 'reviewing'

interface Comment {
  id: string
  /** The reviewers that raised it. More than one: their duplicate comments were merged into this one. */
  axes: Axis[]
  /** Unset for your own comments. */
  sev?: Sev
  title: string
  file: string | null
  line: number | null
  evidence: string
  fix: string
  body: string
  /** The round that raised it, when after round 1. */
  round?: number
}

/** What the reviewer found when it checked a sent comment in the next round. */
interface Result {
  kind: 'fixed' | 'notfixed' | 'answered'
  round: number
  /** The implementation session's answer, when it did not fix it. */
  note?: string
}

const AXIS_LABEL: Record<Axis, string> = { correctness: 'Correctness', standards: 'Standards', spec: 'Spec', you: 'You' }
const SYM: Record<Sev, string> = { High: '!', Medium: '▲', Low: '•', Nit: '·' }
const SEV_RANK: Record<Sev, number> = { High: 0, Medium: 1, Low: 2, Nit: 3 }
const HEADS = ['4f6f28b', 'a91c3e2', 'c07d5b1', 'e33f9a0', '5b2d7c4']
const CONFTEST = 'tests/container_install/conftest.py'

const SOURCES: Record<string, string> = {
  [CONFTEST]: `import subprocess
from pathlib import Path

import pytest

IMAGES = ["triton", "agent", "gateway"]


@pytest.fixture(scope="session")
def image_dir():
    out = Path(subprocess.check_output(["mktemp", "-d"], text=True).strip())
    for name in IMAGES:
        subprocess.run(
            f"dpkg-deb --fsys-tarfile {name}.deb | tar -x -C {out}",
            shell=True,
            check=True,
        )
    return out


def run(cmd):
    return subprocess.run(cmd, shell=True, capture_output=True, text=True)
`,
  'tests/container_install/test_install.py': `from conftest import run


def test_service_starts(image_dir):
    result = run("systemctl start indurion-agent")
    assert result.returncode == 0


def test_gpu_visible(image_dir):
    out = run("nvidia-smi --query-compute-apps=name --format=csv").stdout
    assert "tritonserver" in out
`,
}

/** Lines this MR adds, per file (in the real app: from git diff -U0). The other lines were there before. */
const ADDED: Record<string, Set<number>> = {
  [CONFTEST]: new Set([9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 21, 22]),
  'tests/container_install/test_install.py': new Set([8, 9, 10, 11]),
}

const COMMENTS: Comment[] = [
  {
    id: 'c1', axes: ['correctness'], sev: 'Medium', title: 'Image archives extract into a possible tmpfs /tmp',
    file: CONFTEST, line: 11,
    evidence: 'mktemp -d uses /tmp. The unpacked archives are about 6.5 GiB. Debian 13 can mount /tmp as a tmpfs of 50% of RAM.',
    fix: 'Use mktemp -d -p /var/tmp.',
    body: 'The image archives extract into `/tmp` (about 6.5 GiB). On Debian 13, `/tmp` can be a tmpfs of half the RAM. Use `mktemp -d -p /var/tmp`.',
  },
  {
    id: 'c2', axes: ['correctness', 'standards'], sev: 'Low', title: 'Shell pipe hides dpkg-deb failures',
    file: CONFTEST, line: 14,
    evidence: 'Correctness: without pipefail, only the exit code of tar counts. Standards: shell=True with an f-string, where the repo uses argument lists.',
    fix: 'Run dpkg-deb and tar as two piped subprocess calls, without a shell.',
    body: 'If `dpkg-deb` fails, `tar` can still exit with 0, so the fixture does not see the failure. Also, the repo uses argument lists, not `shell=True`. Run `dpkg-deb` and `tar` as two piped `subprocess` calls without a shell. This fixes both.',
  },
  {
    id: 's1', axes: ['standards'], sev: 'Low', title: 'Duplicated nvidia-smi parse',
    file: 'tests/container_install/test_install.py', line: 10,
    evidence: 'Same call and parse as tests/lifecycle/test_services.py:163-171.',
    fix: 'Extract one helper into tests/lifecycle/utils.py.',
    body: 'This `nvidia-smi` call and parse is also in `tests/lifecycle/test_services.py`. Move it to one helper in `tests/lifecycle/utils.py`.',
  },
  {
    id: 's2', axes: ['standards'], sev: 'Nit', title: 'Mysterious name: run',
    file: CONFTEST, line: 22,
    evidence: 'run() runs a shell command and captures output; the name does not say so.',
    fix: 'Rename to sh_capture().',
    body: 'Rename `run` to `sh_capture`, so the name tells that it uses a shell and captures the output.',
  },
  {
    id: 'p1', axes: ['spec'], sev: 'Medium', title: 'Page image references are never checked',
    file: null, line: null,
    evidence: 'Test case TC-1001 asks to check the images on the install page. The tests replace them with local :ci tags.',
    fix: 'Check the page images with skopeo inspect when credentials exist.',
    body: 'Test case TC-1001 asks to check the image references on the install page. The tests replace them with local `:ci` tags, so this check never runs. Add a check with `skopeo inspect` when credentials exist.',
  },
]

/** Round 2 outcome per sent comment (any other sent comment: fixed). Later rounds fix everything. */
const OUTCOMES: Record<string, { kind: Result['kind']; note?: string; patch?: { line: number; text: string } }> = {
  c1: { kind: 'fixed', patch: { line: 11, text: '    out = Path(subprocess.check_output(["mktemp", "-d", "-p", "/var/tmp"], text=True).strip())' } },
  c2: {
    kind: 'answered',
    note: 'I kept the shell: the pipe is simpler that way. I added `set -o pipefail;` so a dpkg-deb failure now fails the fixture.',
    patch: { line: 14, text: '            f"set -o pipefail; dpkg-deb --fsys-tarfile {name}.deb | tar -x -C {out}",' },
  },
  s1: { kind: 'notfixed' },
  p1: { kind: 'answered', note: 'Out of scope for this MR: CI has no registry credentials for that check. I created ABC-105 for it.' },
}

/** A comment the reviewer raises on the new commits in round 2. */
const NEW_IN_ROUND_2: Comment = {
  id: 'r2-1', axes: ['correctness'], sev: 'Low', title: '/var/tmp can be on a small root disk', round: 2,
  file: CONFTEST, line: 11,
  evidence: 'The new -p /var/tmp puts 6.5 GiB on the root file system. The CI VMs have a 20 GiB root disk.',
  fix: 'Check the free space first, and skip with a clear message when it is too small.',
  body: 'The archives now go to `/var/tmp`, which is on the root disk (20 GiB on the CI VMs). Check the free space before the extract, and skip the test with a clear message when there is not enough.',
}

interface Decision {
  status: 'confirmed' | 'dismissed'
  body?: string
}
interface ChatLine {
  who: 'you' | 'claude'
  text: string
}

interface Props {
  /** The implementation session this review is for. */
  session: Session
  onClose: () => void
  /** Type the prompt into the implementation session. */
  onSend: (prompt: string) => void
}

/** Review Desk next to the implementation session: comments on top, the review session's Claude Code below. */
export function ReviewDesk({ session, onClose, onSend }: Props) {
  const [decisions, setDecisions] = useState<Record<string, Decision>>({})
  // The current comment, by id, so it stays put when the list changes.
  const [curId, setCurId] = useState<string>()
  // After Confirm, Save and confirm or Dismiss, go to the next comment.
  const [autoNext, setAutoNext] = useState(true)
  const [editing, setEditing] = useState<Record<string, string>>({})
  // Your own comments, and the one you are writing (on a line, or general when file is null).
  const [mine, setMine] = useState<Comment[]>([])
  const [adding, setAdding] = useState<{ file: string | null; line: number | null; text: string }>()
  // Rounds: each Send lets the session on the left fix, then the reviewer checks the new commits.
  const [round, setRound] = useState(1)
  const [phase, setPhase] = useState<Phase>('review')
  // The reviewer checks the whole MR again (not only the new commits), e.g. before merging.
  const [full, setFull] = useState(false)
  const [results, setResults] = useState<Record<string, Result>>({})
  const [extra, setExtra] = useState<Comment[]>([])
  // Comments you dismissed in an earlier round: the reviewer does not raise them again.
  const [gone, setGone] = useState<Set<string>>(new Set())
  const [src, setSrc] = useState(SOURCES)
  const [chatOpen, setChatOpen] = useState(true)
  const [chat, setChat] = useState<ChatLine[]>([
    { who: 'claude', text: 'Review done: 5 comments. One of them merges a Correctness and a Standards comment on the same line. The Review Desk is open on the right.' },
  ])
  const [input, setInput] = useState('')
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const chatEnd = useRef<HTMLDivElement>(null)
  const curRef = useRef<HTMLDivElement>(null)
  const timers = useRef<ReturnType<typeof setTimeout>[]>([])
  useEffect(() => () => timers.current.forEach(clearTimeout), [])
  const later = (ms: number, f: () => void) => void timers.current.push(setTimeout(f, ms))

  const stateOf = (id: string): State => {
    if (results[id]?.kind === 'fixed') return 'fixed'
    const d = decisions[id]
    if (!d) return 'pending'
    if (d.status === 'dismissed') return 'dismissed'
    return d.body ? 'edited' : 'confirmed'
  }
  const all = [...COMMENTS, ...extra, ...mine].filter((c) => !gone.has(c.id))
  // One list for all reviewers: open ones first (worst first, then by file and line), fixed ones last.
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
  // Bring the current comment into view when it changes (not on every render: typing in the chat re-renders).
  useEffect(() => curRef.current?.scrollIntoView({ block: 'center' }), [current?.id])

  const say = (who: ChatLine['who'], text: string) => {
    setChat((c) => [...c, { who, text }])
    requestAnimationFrame(() => chatEnd.current?.scrollIntoView({ block: 'end' }))
  }
  const own = (id: string) => mine.some((c) => c.id === id)
  const decide = (id: string, d: Decision | null) => {
    const i = list.findIndex((c) => c.id === id)
    if (d && autoNext && !own(id) && i >= 0 && list[i + 1]) setCurId(list[i + 1].id)
    setDecisions((all) => {
      const next = { ...all }
      if (d) next[id] = d
      else delete next[id]
      return next
    })
    setEditing((e) => {
      const next = { ...e }
      delete next[id]
      return next
    })
  }

  /** Send the confirmed comments to the session on the left. When it is done, the reviewer checks the new commits. */
  const send = () => {
    const sent = toSend.map((c) => c.id)
    const dismissed = all.filter((c) => stateOf(c.id) === 'dismissed').map((c) => c.id)
    const r = round
    onSend(`Address the ${sent.length} review comments in COMMENTS.md. Fix each one, or tell me why not.`)
    setPhase('waiting')
    // Prototype: in the app, a Claude Code hook tells when the session on the left finished its turn.
    later(4000, () => {
      setPhase('reviewing')
      say('you', `Round ${r + 1}: review only the changes since ${HEADS[r - 1]}, and check that each comment you sent is fixed.`)
      later(2500, () => finishRound(sent, dismissed, r))
    })
  }
  const finishRound = (sent: string[], dismissed: string[], r: number) => {
    const res: Record<string, Result> = {}
    for (const id of sent) {
      const o = r === 1 ? OUTCOMES[id] : undefined
      res[id] = { kind: o?.kind ?? 'fixed', round: r + 1, note: o?.note }
    }
    const patches = r === 1 ? sent.flatMap((id) => (OUTCOMES[id]?.patch ? [OUTCOMES[id].patch] : [])) : []
    if (patches.length)
      setSrc((s) => {
        const lines = s[CONFTEST].split('\n')
        for (const p of patches) lines[p.line - 1] = p.text
        return { ...s, [CONFTEST]: lines.join('\n') }
      })
    setResults((x) => ({ ...x, ...res }))
    // Not fixed or answered: back to pending, for a new decision. Fixed ones keep theirs.
    setDecisions((d) => {
      const n = { ...d }
      for (const id of sent) if (res[id].kind !== 'fixed') delete n[id]
      return n
    })
    setGone((g) => new Set([...g, ...dismissed]))
    const fresh = r === 1 ? [NEW_IN_ROUND_2] : []
    setExtra((e) => [...e, ...fresh])
    setRound(r + 1)
    setPhase('review')
    const n = (k: Result['kind']) => sent.filter((id) => res[id].kind === k).length
    say('claude', `Round ${r + 1} done: ${n('fixed')} fixed, ${n('notfixed')} not fixed, ${n('answered')} answered, ${fresh.length} new. Dismissed comments are not raised again.`)
    const open = fresh[0]?.id ?? sent.find((id) => res[id].kind !== 'fixed')
    if (open) setCurId(open)
  }

  /** Review the whole MR again against the base branch, in the same review session: dismissed comments stay gone. */
  const fullReview = () => {
    const dismissed = all.filter((c) => stateOf(c.id) === 'dismissed').map((c) => c.id)
    setFull(true)
    setPhase('reviewing')
    say('you', 'Full review: review the whole MR against master again. Do not raise the comments I dismissed.')
    later(3500, () => {
      setGone((g) => new Set([...g, ...dismissed]))
      setFull(false)
      setPhase('review')
      say('claude', 'Full review done: no new comments. Nothing blocks the merge.')
    })
  }

  /** Your comment counts as confirmed: it goes to the session on the left with the others. */
  const addMine = () => {
    const text = adding?.text.trim()
    if (!adding || !text) return
    const id = `you-${Date.now()}`
    setMine((m) => [...m, { id, axes: ['you'], title: text.split('\n')[0].slice(0, 70), file: adding.file, line: adding.line, evidence: '', fix: '', body: text }])
    setDecisions((d) => ({ ...d, [id]: { status: 'confirmed' } }))
    setAdding(undefined)
    setCurId(id)
  }
  const removeMine = (id: string) => {
    setMine((m) => m.filter((c) => c.id !== id))
    decide(id, null)
  }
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
  const askClaude = (c: Comment) => {
    setChatOpen(true)
    setInput(`About ${c.id} (${c.file ? `${c.file.split('/').pop()}:${c.line}` : 'general'}): `)
    requestAnimationFrame(() => {
      const el = inputRef.current
      if (!el) return
      el.focus()
      el.setSelectionRange(el.value.length, el.value.length)
    })
  }
  const sendChat = () => {
    const text = input.trim()
    if (!text) return
    say('you', text)
    setInput('')
    later(500, () => say('claude', 'Prototype: here the review session answers in its own terminal. It can re-check the code, rewrite or drop a comment, and the Desk reloads.'))
  }

  const resultLine = (r: Result) =>
    r.kind === 'fixed' ? (
      <div className="desk-result fixed">✓ Fixed in round {r.round}</div>
    ) : r.kind === 'notfixed' ? (
      <div className="desk-result notfixed">✕ Not fixed in round {r.round}. Confirm to send it again, or dismiss it.</div>
    ) : (
      <div className="desk-result answered">
        <div>↩ {title(session)} answered in round {r.round}:</div>
        <div className="desk-answer">{r.note}</div>
        <div>Dismiss to accept the answer, or confirm to send the comment again.</div>
      </div>
    )

  const card = (c: Comment, isCur: boolean) => {
    const st = stateOf(c.id)
    const text = decisions[c.id]?.body ?? c.body
    const result = results[c.id]
    return (
      <div key={c.id} className={'desk-card' + (isCur ? ' current' : '') + (st === 'dismissed' || st === 'fixed' ? ' dismissed' : '')}>
        <div className="desk-card-head">
          {c.sev && <span className={'desk-sev ' + c.sev}>{SYM[c.sev]} {c.sev}</span>}
          <span className="desk-card-title">{c.title}</span>
          {c.axes.map((a) => (
            <span key={a} className="desk-label" title={c.axes.length > 1 ? 'Raised by more than one reviewer: merged into one comment' : undefined}>{AXIS_LABEL[a]}</span>
          ))}
          {c.round && <span className="desk-label new">New in round {c.round}</span>}
          <span className={'desk-state ' + st}>{st !== 'fixed' && own(c.id) ? 'yours' : st}</span>
        </div>
        {result && resultLine(result)}
        {st === 'fixed' ? null : (
          <>
            {c.evidence && (
              <dl>
                {c.file && (<><dt>Where</dt><dd className="mono">{c.file.split('/').pop()}:{c.line}</dd></>)}
                <dt>Evidence</dt><dd>{c.evidence}</dd>
                <dt>Fix</dt><dd>{c.fix}</dd>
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
                    <button type="button" className="desk-btn" onClick={() => removeMine(c.id)}>Delete</button>
                  </div>
                ) : (
                  <div className="desk-actions">
                    <button type="button" className="desk-btn primary" onClick={() => decide(c.id, { status: 'confirmed' })}>Confirm</button>
                    <button type="button" className="desk-btn" onClick={() => setEditing((x) => ({ ...x, [c.id]: text }))}>Edit</button>
                    <button type="button" className="desk-btn" onClick={() => decide(c.id, { status: 'dismissed' })}>Dismiss</button>
                    <button type="button" className="desk-btn" onClick={() => decide(c.id, null)} disabled={st === 'pending'}>Reset</button>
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
    if (!current) return <div className="desk-empty">No comments.</div>
    if (!current.file) return <div className="desk-solo">{card(current, true)}</div>
    const lines = src[current.file].replace(/\n$/, '').split('\n')
    const shown = all.filter((c) => c.file === current.file)
    const added = ADDED[current.file] ?? new Set<number>()
    return lines.map((t, i) => (
      <div key={i}>
        <div className={'desk-ln' + (added.has(i + 1) ? ' add' : '') + (i + 1 === current.line ? ' hl' : '')}>
          <button type="button" className="n" title="Add your own comment on this line" onClick={() => setAdding({ file: current.file, line: i + 1, text: '' })}>
            {i + 1}
          </button>
          <span className="mk" aria-label={added.has(i + 1) ? 'added' : undefined}>{added.has(i + 1) ? '+' : ''}</span>
          <pre>{t}</pre>
        </div>
        {shown.filter((c) => c.line === i + 1).map((c) => (
          <div key={c.id} className="desk-inline" ref={c.id === current.id ? curRef : undefined}>
            {card(c, c.id === current.id)}
          </div>
        ))}
        {adding?.file === current.file && adding.line === i + 1 && <div className="desk-inline">{editor()}</div>}
      </div>
    ))
  }

  return (
    <>
      <div className="tabbar desk-tabbar" style={{ gridColumn: 3 }}>
        <div className="tabs">
          <div className="tab active">
            <span className="tab-title">Review · {title(session)}</span>
            <button type="button" className="tab-close" onClick={onClose} aria-label="Close Review Desk" title="Close Review Desk (ends the review session)">
              <CloseIcon />
            </button>
          </div>
        </div>
        <div className="spacer" />
        <span className="desk-proto" title="Dummy data, nothing is saved">PROTOTYPE</span>
      </div>

      <section className="desk" style={{ gridColumn: 3 }} aria-label="Review Desk">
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
              ? `Waiting for “${title(session)}” to fix the comments…`
              : full
                ? 'Full review: the reviewer checks the whole MR again…'
                : `Round ${round + 1}: the reviewer checks the new commits…`}
          </div>
        )}
        <div className="desk-file mono">
          {adding && !adding.file ? 'New general comment' : current ? (current.file ?? 'General comment') : ''}
          <span className="desk-round">Round {round} · head {HEADS[round - 1] ?? HEADS.at(-1)}</span>
        </div>
        <div className="desk-code">{code()}</div>

        <div className={'desk-claude' + (chatOpen ? '' : ' collapsed')}>
          <div className="shell-bar">
            <div className="shell-tab active">
              <button type="button" className="tab-title" onClick={() => setChatOpen(true)}>Claude · review session</button>
            </div>
            <div className="spacer" />
            <button type="button" className="shell-toggle" onClick={() => setChatOpen((o) => !o)} aria-expanded={chatOpen}>
              {chatOpen ? '▾' : '▴'}
            </button>
          </div>
          {chatOpen && (
            <div className="desk-chat">
              <div className="desk-chat-log">
                <div className="desk-chat-note">Prototype: in the app, this is the review session's Claude Code terminal.</div>
                {chat.map((l, i) => (
                  <div key={i} className={'desk-chat-line ' + l.who}>
                    <span className="who">{l.who === 'you' ? '>' : '●'}</span>
                    <span>{l.text}</span>
                  </div>
                ))}
                <div ref={chatEnd} />
              </div>
              <textarea
                ref={inputRef}
                className="desk-chat-input"
                rows={2}
                value={input}
                placeholder="Talk to the reviewer: re-check a comment, add one, change the tone…"
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault()
                    sendChat()
                  }
                }}
              />
            </div>
          )}
        </div>

        <div className="desk-foot">
          <button type="button" className="desk-btn big" disabled={busy} onClick={fullReview} title="Review the whole MR again, not only the new commits. Use it before you merge.">
            Full review
          </button>
          <span className="spacer" />
          <button
            type="button"
            className="desk-btn primary big"
            disabled={!toSend.length || busy}
            onClick={send}
            title={toSend.length ? `Send the ${toSend.length} comments you kept (confirmed, edited or your own) to “${title(session)}” to fix. Then the reviewer checks the fixes.` : 'Confirm a comment first'}
          >
            Hand back to agent ▸
          </button>
        </div>
      </section>
    </>
  )
}
