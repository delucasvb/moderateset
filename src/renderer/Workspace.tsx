import { useRef, useState, type ReactNode } from 'react'
import type { Session } from '../shared/types'
import { api, cannotResume, keyHint, title } from './format'
import { CloseIcon } from './icons'
import { loadSize, saveSize, startResize } from './resize'
import { FindBar } from './FindBar'
import { TerminalView } from './Terminal'

const SHELL_HEIGHT = 'shellHeight'

/** Terminals open for one session: its Claude Code process and any shells in its folder. */
export interface Space {
  /** Id of the Claude Code terminal: the session id when the tab opened. It stays when Claude Code continues the conversation under a new id. */
  term: string
  claude: boolean
  shells: string[]
  activeShell?: string
  panelOpen: boolean
}

interface Props {
  /** Group it belongs to, and its column in the centre grid. */
  group: number
  column: number
  session: Session
  space: Space
  visible: boolean
  font: string
  fontSize: number
  forkError?: string
  onPlay: () => void
  onWaiting: (id: string, waiting: boolean) => void
  onNewShell: () => void
  onSelectShell: (id: string) => void
  onCloseShell: (id: string) => void
  onTogglePanel: () => void
  /** Terminal with its find bar open, if any. */
  find?: string
  onCloseFind: () => void
  /** Shown above the Claude Code terminal: the Review Desk of a session under review. */
  desk?: ReactNode
}

/** Claude Code on top; below it a resizable, collapsible panel with one sub-tab per shell (just its bar until one opens). */
export function Workspace(p: Props) {
  const ref = useRef<HTMLDivElement>(null)
  const [height, setHeight] = useState(() => loadSize(SHELL_HEIGHT))
  const { claude, shells, activeShell, panelOpen } = p.space
  const open = panelOpen && shells.length > 0

  return (
    <div className="workspace" ref={ref} hidden={!p.visible} data-group={p.group} style={{ gridColumn: p.column }}>
      <div className="claude-area">
        {p.forkError && <div role="alert" className="fork-error">{p.forkError}</div>}
        {claude ? (
          <>
            {/* The Desk takes the first slot, also when empty: the terminal stays in place and never remounts. */}
            <div className="review-split">
              {p.desk ?? null}
              <div className="desk-term">
                <TerminalView id={p.space.term} sessionId={p.session.id} active={p.visible} font={p.font} fontSize={p.fontSize} provider={p.session.provider} onWaiting={p.onWaiting} />
              </div>
            </div>
            {p.find === p.space.term && <FindBar key={p.find} termId={p.find} sessionId={p.session.id} onClose={p.onCloseFind} />}
          </>
        ) : (
          <NotOpen session={p.session} onPlay={p.onPlay} />
        )}
      </div>

      {/* Always there, collapsed to its bar until a shell opens: shells for this tab start here. */}
      {open && (
        <div
          className="split"
          role="separator"
          aria-orientation="horizontal"
          title="Drag to resize. Double-click to reset."
          onPointerDown={(e) => startResize(e, ref.current, SHELL_HEIGHT, setHeight)}
          onDoubleClick={() => setHeight(saveSize(SHELL_HEIGHT, undefined))}
        />
      )}
      <div className={'shell-panel' + (open ? '' : ' collapsed')} style={open ? { height: height ?? 260 } : undefined}>
        <div className="shell-bar">
          {shells.map((id, i) => (
            <div key={id} className={'shell-tab' + (id === activeShell && open ? ' active' : '')}>
              <button type="button" className="tab-title" onClick={() => p.onSelectShell(id)}>
                {api.shellName || 'shell'}
                {i > 0 ? ` ${i + 1}` : ''}
              </button>
              <button type="button" className="tab-close" onClick={() => p.onCloseShell(id)} aria-label="Close shell" title="Close shell (ends the process)">
                <CloseIcon />
              </button>
            </div>
          ))}
          {/* Without shells yet, the bar is just this button, labelled. */}
          <button type="button" className={'shell-add' + (shells.length ? '' : ' labelled')} onClick={p.onNewShell} aria-label="New shell" title={keyHint('New shell in this folder (⌘T)', 'New shell in this folder (Ctrl+Shift+T)')}>
            {shells.length ? '+' : `+ ${api.shellName || 'shell'}`}
          </button>
          <div className="spacer" />
          {shells.length > 0 && (
            <button type="button" className="shell-toggle" onClick={p.onTogglePanel} title={open ? 'Hide shells (⌃`)' : 'Show shells (⌃`)'} aria-expanded={open}>
              {open ? '▾' : '▴'}
            </button>
          )}
        </div>
        {/* Always mounted, hidden when collapsed: keeps each shell's scrollback. */}
        <div className="shell-body" hidden={!open}>
          {shells.map((id) => (
            <TerminalView key={id} id={id} active={p.visible && open && id === activeShell} font={p.font} fontSize={p.fontSize} provider="shell" />
          ))}
          {p.find && shells.includes(p.find) && <FindBar key={p.find} termId={p.find} onClose={p.onCloseFind} />}
        </div>
      </div>
    </div>
  )
}

/** Centre placeholder for a session whose Claude Code process isn't open. */
export function NotOpen({ session, onPlay }: { session?: Session; onPlay: () => void }) {
  if (!session)
    return (
      <div className="no-tabs">
        <strong>No session selected</strong>
        <div>Select a session on the left, or press Play to resume one here.</div>
      </div>
    )
  const blocked = cannotResume(session)
  return (
    <div className="no-tabs">
      <strong>{title(session)}</strong>
      <div>{blocked ?? 'Not open in a tab. Press Play or Enter to resume it here.'}</div>
      {!blocked && (
        <button type="button" className="btn-primary no-tabs-play" onClick={onPlay}>
          Resume
        </button>
      )}
    </div>
  )
}
