import { useRef, useState } from 'react'
import type { Session } from '../shared/types'
import { api, cannotResume, title } from './format'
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
  onPlay: () => void
  onNewShell: () => void
  onSelectShell: (id: string) => void
  onCloseShell: (id: string) => void
  onTogglePanel: () => void
  /** Terminal with its find bar open, if any. */
  find?: string
  onCloseFind: () => void
}

/** Claude Code on top; below it, when shells exist, a resizable panel with one sub-tab per shell. */
export function Workspace(p: Props) {
  const ref = useRef<HTMLDivElement>(null)
  const [height, setHeight] = useState(() => loadSize(SHELL_HEIGHT))
  const { claude, shells, activeShell, panelOpen } = p.space

  return (
    <div className="workspace" ref={ref} hidden={!p.visible} data-group={p.group} style={{ gridColumn: p.column }}>
      <div className="claude-area">
        {claude ? (
          <>
            <TerminalView id={p.space.term} active={p.visible} font={p.font} fontSize={p.fontSize} claude />
            {p.find === p.space.term && <FindBar key={p.find} termId={p.find} sessionId={p.session.id} onClose={p.onCloseFind} />}
          </>
        ) : (
          <NotOpen session={p.session} onPlay={p.onPlay} />
        )}
      </div>

      {shells.length > 0 && (
        <>
          {panelOpen && (
            <div
              className="split"
              role="separator"
              aria-orientation="horizontal"
              title="Drag to resize. Double-click to reset."
              onPointerDown={(e) => startResize(e, ref.current, SHELL_HEIGHT, setHeight)}
              onDoubleClick={() => setHeight(saveSize(SHELL_HEIGHT, undefined))}
            />
          )}
          <div className={'shell-panel' + (panelOpen ? '' : ' collapsed')} style={panelOpen ? { height: height ?? 260 } : undefined}>
            <div className="shell-bar">
              {shells.map((id, i) => (
                <div key={id} className={'shell-tab' + (id === activeShell && panelOpen ? ' active' : '')}>
                  <button type="button" className="tab-title" onClick={() => p.onSelectShell(id)}>
                    {api.shellName || 'shell'}
                    {i > 0 ? ` ${i + 1}` : ''}
                  </button>
                  <button type="button" className="tab-close" onClick={() => p.onCloseShell(id)} aria-label="Close shell" title="Close shell (ends the process)">
                    <CloseIcon />
                  </button>
                </div>
              ))}
              <button type="button" className="shell-add" onClick={p.onNewShell} aria-label="New shell" title="New shell in this folder (⌘T)">
                +
              </button>
              <div className="spacer" />
              <button type="button" className="shell-toggle" onClick={p.onTogglePanel} title={panelOpen ? 'Hide shells (⌃`)' : 'Show shells (⌃`)'} aria-expanded={panelOpen}>
                {panelOpen ? '▾' : '▴'}
              </button>
            </div>
            {/* Always mounted, hidden when collapsed: keeps each shell's scrollback. */}
            <div className="shell-body" hidden={!panelOpen}>
              {shells.map((id) => (
                <TerminalView key={id} id={id} active={p.visible && panelOpen && id === activeShell} font={p.font} fontSize={p.fontSize} claude={false} />
              ))}
              {p.find && shells.includes(p.find) && <FindBar key={p.find} termId={p.find} onClose={p.onCloseFind} />}
            </div>
          </div>
        </>
      )}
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
