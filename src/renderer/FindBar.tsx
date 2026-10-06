import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import type { TranscriptEntry } from '../shared/types'
import { api } from './format'
import { buildPattern, findInTranscript, splitMatches, type FindOptions } from './findText'
import { CloseIcon } from './icons'
import { clearFind, findInTerm, onFindResults } from './Terminal'

type Scope = 'screen' | 'transcript'

interface Props {
  /** Terminal to search on screen. */
  termId: string
  /** Session whose transcript to search; undefined for shells (screen only). */
  sessionId?: string
  onClose: () => void
}

const when = (iso?: string) =>
  iso ? new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : ''

/** Cmd+F inside a terminal: find on screen, or in the session's whole conversation. */
export function FindBar({ termId, sessionId, onClose }: Props) {
  const input = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState('')
  const [opts, setOpts] = useState<FindOptions>({ caseSensitive: false, wholeWord: false, regex: false })
  const [scope, setScope] = useState<Scope>('screen')
  const [screen, setScreen] = useState({ index: -1, count: 0 })
  const [transcript, setTranscript] = useState<TranscriptEntry[]>()
  const [sel, setSel] = useState(0)
  const [reading, setReading] = useState<TranscriptEntry>()

  useEffect(() => {
    input.current?.focus()
  }, [])
  // Read the conversation each time Transcript is chosen, so it includes the latest messages.
  useEffect(() => {
    if (scope !== 'transcript' || !sessionId) return
    let live = true
    void api.transcript(sessionId).then((t) => live && setTranscript(t))
    return () => {
      live = false
    }
  }, [scope, sessionId])

  useEffect(() => {
    const sub = onFindResults(termId, (index, count) => setScreen({ index, count }))
    return () => sub?.dispose()
  }, [termId])
  const pattern = buildPattern(query, opts)
  // Screen: search as you type; clear highlights when leaving the screen scope or closing.
  useEffect(() => {
    if (scope !== 'screen' || pattern === 'invalid') return clearFind(termId)
    findInTerm(termId, query, { ...opts, incremental: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- pattern follows query and opts
  }, [termId, scope, query, opts])
  useEffect(() => () => clearFind(termId), [termId])

  const hits = scope === 'transcript' && transcript && pattern && pattern !== 'invalid' ? findInTranscript(transcript, pattern) : []
  const cur = Math.min(sel, hits.length - 1) // sel resets to 0 whenever the query, options or scope change

  const step = (back: boolean) => {
    if (scope === 'screen') findInTerm(termId, query, opts, back)
    else if (hits.length) setSel((cur + (back ? -1 : 1) + hits.length) % hits.length)
  }

  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      return onClose()
    }
    if ((e.key === 'g' || e.key === 'G') && e.metaKey) {
      e.preventDefault()
      return step(e.shiftKey)
    }
    if (e.key === 'f' && e.metaKey) {
      e.preventDefault()
      return input.current?.select()
    }
    if (scope === 'screen' && e.key === 'Enter') {
      e.preventDefault()
      return step(e.shiftKey)
    }
    if (scope === 'transcript') {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        step(e.key === 'ArrowUp')
      } else if (e.key === 'Enter' && hits[cur]) {
        e.preventDefault()
        setReading(hits[cur].entry)
      }
    }
  }

  // Keep the selected transcript hit in view.
  const list = useRef<HTMLUListElement>(null)
  // Braces matter: scrollIntoView returns a Promise in current Chromium, which React would call as a cleanup.
  useEffect(() => {
    list.current?.children[cur]?.scrollIntoView({ block: 'nearest' })
  }, [cur])

  const toggle = (k: keyof FindOptions, label: string, title: string) => (
    <button type="button" className="find-toggle" aria-pressed={opts[k]} title={title} onClick={() => {
        setOpts((o) => ({ ...o, [k]: !o[k] }))
        setSel(0)
      }}>
      {label}
    </button>
  )

  const status =
    pattern === 'invalid'
      ? 'Invalid regex'
      : !query
        ? ''
        : scope === 'screen'
          ? screen.count === 0
            ? 'No results'
            : screen.index < 0
              ? `${screen.count}+ matches`
              : `${screen.index + 1} of ${screen.count}`
          : !transcript
            ? 'Loading…'
            : hits.length === 0
              ? 'No results'
              : `${hits.reduce((n, h) => n + h.matches, 0)} in ${hits.length} message${hits.length === 1 ? '' : 's'}`

  return (
    <div className="find-bar" role="search" onKeyDown={onKey}>
      <div className="find-row">
        <input
          ref={input}
          type="text"
          className="mono"
          placeholder={scope === 'screen' ? 'Find on screen' : 'Find in conversation'}
          value={query}
          spellCheck={false}
          aria-invalid={pattern === 'invalid'}
          onChange={(e) => {
            setQuery(e.target.value)
            setSel(0)
          }}
        />
        <span className="find-status" aria-live="polite">
          {status}
        </span>
        <button type="button" className="find-toggle" title={scope === 'screen' ? 'Previous (⇧↩)' : 'Previous (↑)'} onClick={() => step(true)} aria-label="Previous match">
          ↑
        </button>
        <button type="button" className="find-toggle" title={scope === 'screen' ? 'Next (↩)' : 'Next (↓)'} onClick={() => step(false)} aria-label="Next match">
          ↓
        </button>
        {toggle('caseSensitive', 'Aa', 'Match case')}
        {toggle('wholeWord', 'ab', 'Whole word')}
        {toggle('regex', '.*', 'Regular expression')}
        <button type="button" className="find-toggle" title="Close (Esc)" aria-label="Close find" onClick={onClose}>
          <CloseIcon />
        </button>
      </div>
      {sessionId && (
        <div className="find-scope" role="tablist">
          {(['screen', 'transcript'] as Scope[]).map((s) => (
            <button
              key={s}
              type="button"
              role="tab"
              aria-selected={scope === s}
              onClick={() => {
                setScope(s)
                setSel(0)
                input.current?.focus()
              }}
              title={s === 'screen' ? 'What the terminal shows, with its scrollback' : 'The whole conversation from Claude Code’s history: your prompts and its replies'}
            >
              {s === 'screen' ? 'Screen' : 'Transcript'}
            </button>
          ))}
        </div>
      )}

      {scope === 'transcript' && hits.length > 0 && pattern instanceof RegExp && (
        <ul className="find-hits" ref={list} role="listbox">
          {hits.map((h, i) => (
            <li key={h.index} role="option" aria-selected={i === cur} className={i === cur ? 'hi' : ''} onMouseEnter={() => setSel(i)} onClick={() => setReading(h.entry)}>
              <span className="find-who">
                {h.entry.role === 'user' ? 'You' : 'Claude'} · {when(h.entry.timestamp)}
                {h.matches > 1 ? ` · ${h.matches}×` : ''}
              </span>
              <span className="find-snippet">
                {h.before}
                <mark>{h.match}</mark>
                {h.after}
              </span>
            </li>
          ))}
        </ul>
      )}
      {scope === 'transcript' && transcript?.length === 0 && <div className="find-empty">No conversation saved yet: Claude Code writes it after the first prompt.</div>}

      {reading && pattern instanceof RegExp && <Reader
          entry={reading}
          pattern={pattern}
          onClose={() => {
            setReading(undefined)
            input.current?.focus()
          }}
        />}
    </div>
  )
}

/** One message in full, matches highlighted, with Copy. */
function Reader({ entry, pattern, onClose }: { entry: TranscriptEntry; pattern: RegExp; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    ref.current?.showModal()
    ref.current?.querySelector('mark')?.scrollIntoView({ block: 'center' })
  }, [])
  return (
    <dialog ref={ref} className="settings reader" onClose={onClose} onKeyDown={(e) => e.stopPropagation()}>
      <div className="details-head">
        <span>
          {entry.role === 'user' ? 'You' : 'Claude'} · {when(entry.timestamp)}
        </span>
        <button type="button" className="icon-btn" onClick={() => ref.current?.close()} aria-label="Close" title="Close (Esc)">
          <CloseIcon />
        </button>
      </div>
      <div className="reader-text">
        {splitMatches(entry.text, pattern).map((p, i) => (p.hit ? <mark key={i}>{p.text}</mark> : p.text))}
      </div>
      <div className="actions reader-actions">
        <button
          type="button"
          className="btn-secondary"
          onClick={() => void navigator.clipboard.writeText(entry.text).then(() => setCopied(true), () => setCopied(false))}
        >
          {copied ? 'Copied' : 'Copy message'}
        </button>
      </div>
    </dialog>
  )
}
