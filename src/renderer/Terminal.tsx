import { FitAddon } from '@xterm/addon-fit'
import { Terminal as XTerm } from '@xterm/xterm'
import '@xterm/xterm/css/xterm.css'
import { useEffect, useRef } from 'react'
import { api } from './format'

const terms = new Map<string, { term: XTerm; fit: FitAddon }>()

// One subscription for all tabs; output goes to the matching terminal.
api.pty.onData((id, data) => terms.get(id)?.term.write(data))

/** Print a dim status line, e.g. when Claude Code exits. */
export const writeNote = (id: string, text: string) => terms.get(id)?.term.write(`\r\n\x1b[2m${text}\x1b[0m\r\n`)

/** Give a terminal keyboard focus (after it becomes visible). */
export const focusTerm = (id: string) => requestAnimationFrame(() => terms.get(id)?.term.focus())

/** Resume again in an existing tab after the process ended. */
export function restart(id: string) {
  const t = terms.get(id)
  if (t) void api.pty.open(id, t.term.cols, t.term.rows)
}

interface Props {
  /** Terminal id: a session id (Claude Code) or `<session id>:shell:<n>`. */
  id: string
  active: boolean
  font: string
  fontSize: number
  /** Claude Code key mappings (Shift+Enter inserts a newline). Off for plain shells. */
  claude: boolean
}

/** One terminal. Stays mounted while hidden so scrollback survives switching. Focuses itself when it starts. */
export function TerminalView({ id, active, font, fontSize, claude }: Props) {
  const ref = useRef<HTMLDivElement>(null)
  // Options at creation time; font changes later go through the effect below.
  const initial = useRef({ font, fontSize, claude })

  useEffect(() => {
    const el = ref.current!
    const { font, fontSize, claude } = initial.current
    const term = new XTerm({
      fontFamily: font,
      fontSize,
      lineHeight: 1.2,
      cursorBlink: true,
      scrollback: 10000,
      theme: { background: '#0E0E0D', foreground: '#ECEAE4', cursor: '#ECEAE4', selectionBackground: '#3A3935' },
    })
    const fit = new FitAddon()
    term.loadAddon(fit)
    // Shift+Enter inserts a newline in Claude Code instead of sending the prompt (same as its /terminal-setup).
    term.attachCustomKeyEventHandler((e) => {
      if (claude && e.key === 'Enter' && e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) {
        if (e.type === 'keydown') api.pty.write(id, '\x1b\r')
        return false
      }
      return true
    })
    term.onData((d) => api.pty.write(id, d))
    term.onResize(({ cols, rows }) => api.pty.resize(id, cols, rows))

    let disposed = false
    // Measure cells with the real font, not the fallback.
    void document.fonts.load(`${fontSize}px ${font}`).finally(() => {
      if (disposed) return
      term.open(el)
      fit.fit()
      terms.set(id, { term, fit })
      term.focus()
      void api.pty.open(id, term.cols, term.rows) // no-op if already running (e.g. React StrictMode remount)
    })
    const ro = new ResizeObserver(() => el.offsetParent && terms.has(id) && fit.fit()) // skip while hidden
    ro.observe(el)
    return () => {
      disposed = true
      ro.disconnect()
      if (terms.get(id)?.term === term) terms.delete(id)
      term.dispose()
    }
  }, [id])

  useEffect(() => {
    const t = terms.get(id)
    if (!t || (t.term.options.fontFamily === font && t.term.options.fontSize === fontSize)) return
    void document.fonts.load(`${fontSize}px ${font}`).finally(() => {
      t.term.options.fontFamily = font
      t.term.options.fontSize = fontSize
      if (ref.current?.offsetParent) t.fit.fit()
    })
  }, [id, font, fontSize])

  useEffect(() => {
    const t = terms.get(id)
    if (active && t) t.fit.fit() // focus is the caller's choice: see focusTerm
  }, [active, id])

  return (
    <div className="term-pane" data-term-id={id} hidden={!active}>
      <div ref={ref} className="terminal-screen" />
    </div>
  )
}
