import { FitAddon } from '@xterm/addon-fit'
import { SearchAddon, type ISearchOptions } from '@xterm/addon-search'
import { Terminal as XTerm, type ILink, type ILinkProvider } from '@xterm/xterm'
import '@xterm/xterm/css/xterm.css'
import { useEffect, useRef } from 'react'
import { api } from './format'

const terms = new Map<string, { term: XTerm; fit: FitAddon; search: SearchAddon }>()

// One subscription for all tabs; output goes to the matching terminal.
api.pty.onData((id, data) => terms.get(id)?.term.write(data))

/** Print a dim status line, e.g. when Claude Code exits. */
export const writeNote = (id: string, text: string) => terms.get(id)?.term.write(`\r\n\x1b[2m${text}\x1b[0m\r\n`)

/** Give a terminal keyboard focus (after it becomes visible). */
export const focusTerm = (id: string) => requestAnimationFrame(() => terms.get(id)?.term.focus())

// Find highlights: dim amber for matches, Parked orange for the current one.
const FIND_COLORS = {
  matchBackground: '#4A3B22',
  activeMatchBackground: '#B07A30',
  activeMatchBorder: '#E0A050', // the selection paints over the background; the border stays visible
  matchOverviewRuler: '#8A6A35',
  activeMatchColorOverviewRuler: '#E0A050',
}

/** Find in a terminal's screen and scrollback. Returns whether anything matched. */
export function findInTerm(id: string, query: string, o: Omit<ISearchOptions, 'decorations'>, back = false): boolean {
  const s = terms.get(id)?.search
  if (!s) return false
  if (!query) {
    s.clearDecorations()
    return false
  }
  const opts = { ...o, decorations: FIND_COLORS }
  return back ? s.findPrevious(query, opts) : s.findNext(query, opts)
}

/** Match counts as the search changes. resultIndex is -1 past the highlight limit (1000). */
export const onFindResults = (id: string, cb: (index: number, count: number) => void) =>
  terms.get(id)?.search.onDidChangeResults((r) => cb(r.resultIndex, r.resultCount))

export function clearFind(id: string) {
  const t = terms.get(id)
  t?.search.clearDecorations()
  t?.term.clearSelection()
}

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
const URL_RE = /https?:\/\/[^\s"'<>`]+[^\s"'<>`.,;:!?)\]}]/g

/** ⌘-click opens a link in the default browser (main only lets http(s) through), as in Terminal and iTerm. */
function openLink(e: MouseEvent, uri: string) {
  if (e.metaKey && /^https?:\/\//.test(uri)) window.open(uri)
}

/**
 * Plain URLs in the output, also when wrapped over several rows.
 * ponytail: offsets assume one cell per character; a wide character (emoji, CJK) before a URL on the same line shifts its range.
 */
function urlLinks(term: XTerm, el: HTMLElement): ILinkProvider {
  return {
    provideLinks(y, done) {
      const buf = term.buffer.active
      let first = y - 1
      while (first > 0 && buf.getLine(first)?.isWrapped) first--
      let last = y - 1
      while (buf.getLine(last + 1)?.isWrapped) last++
      let text = ''
      for (let i = first; i <= last; i++) text += buf.getLine(i)?.translateToString(false) ?? ''
      const at = (i: number) => ({ x: (i % term.cols) + 1, y: first + Math.floor(i / term.cols) + 1 })
      const links: ILink[] = [...text.matchAll(URL_RE)]
        .map((m) => ({
          range: { start: at(m.index), end: at(m.index + m[0].length - 1) },
          text: m[0],
          activate: openLink,
          hover: () => (el.title = '⌘-click to open'),
          leave: () => (el.title = ''),
        }))
        .filter((l) => l.range.start.y <= y && l.range.end.y >= y)
      done(links.length ? links : undefined)
    },
  }
}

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
      allowProposedApi: true, // the search add-on's match highlighting uses xterm's decoration API
      theme: { background: '#0E0E0D', foreground: '#ECEAE4', cursor: '#ECEAE4', selectionBackground: '#3A3935' },
      // Links a program marks up itself (OSC 8), e.g. Claude Code's.
      linkHandler: { activate: (e, uri) => openLink(e, uri) },
      // Programs that take the mouse (Claude Code does) get drags; Option-drag still selects, as in Terminal and iTerm.
      macOptionClickForcesSelection: true,
    })
    // OSC 52: a program puts text on the clipboard, e.g. Claude Code copying its own selection. Reading it back ("?") is refused.
    term.parser.registerOscHandler(52, (data) => {
      const b64 = data.slice(data.indexOf(';') + 1)
      if (b64 && b64 !== '?')
        try {
          api.writeClipboard(new TextDecoder().decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))))
        } catch {
          // not base64: ignored
        }
      return true
    })
    el.addEventListener('contextmenu', (e) => {
      e.preventDefault()
      term.focus() // Copy and Paste act on the focused terminal
      api.showTerminalMenu(term.hasSelection())
    })
    term.registerLinkProvider(urlLinks(term, el))
    const fit = new FitAddon()
    term.loadAddon(fit)
    const search = new SearchAddon()
    term.loadAddon(search)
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
      terms.set(id, { term, fit, search })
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
