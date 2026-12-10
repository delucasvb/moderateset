import type { Meta, Session, Status } from '../shared/types'
import { providerName, STATUSES } from '../shared/types'
import { api, cannotCopy, cannotResume, day, tildify } from './format'
import { PanelIcon } from './icons'

interface Props {
  session?: Session
  running: boolean
  onChange: (patch: Partial<Meta>) => void
  onPlay: () => void
  onCopy: () => void
  /** Open the Review dialog for this session. */
  onReview?: () => void
  onHide: () => void
}

export function Details({ session: s, running, onChange, onPlay, onCopy, onReview, onHide }: Props) {
  const blocked = s && cannotResume(s)
  const noCopy = s && cannotCopy(s)
  return (
    <aside className="details">
      <div className="details-head">
        <span>Details</span>
        <button type="button" className="icon-btn" onClick={onHide} aria-label="Hide details" title="Hide details">
          <PanelIcon />
        </button>
      </div>

      {!s ? (
        <div className="empty" style={{ padding: 20 }}>Select a session to see its details.</div>
      ) : (
        <div className="details-body">
          <label className="field">
            <span>Name</span>
            <input type="text" value={s.name} placeholder={s.aiTitle || s.firstPrompt} onChange={(e) => onChange({ name: e.target.value })} />
          </label>
          <label className="field" style={{ width: 140 }}>
            <span>Status</span>
            <select value={s.status} onChange={(e) => onChange({ status: e.target.value as Status })}>
              {STATUSES.map((st) => (
                <option key={st}>{st}</option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Description</span>
            <textarea rows={2} value={s.description} onChange={(e) => onChange({ description: e.target.value })} />
          </label>
          <label className="field">
            <span>Notes</span>
            <textarea className="mono" rows={7} value={s.notes} placeholder="Where we are / still to ask" onChange={(e) => onChange({ notes: e.target.value })} />
          </label>
          {!s.historyMissing && s.provider !== 'vibe' && (
            <label className="check">
              {/* Codex: sealed and unsealed sessions keep their history apart (see SPEC.md → Sealed sessions). */}
              <input type="checkbox" checked={!!s.sealed} disabled={s.provider === 'codex'} onChange={(e) => onChange({ sealed: e.target.checked })} />
              <span>Sealed with snitcher</span>
            </label>
          )}
          <div className="hint">
            Saved automatically
            {s.historyMissing || s.provider === 'vibe' ? '' : s.provider === 'codex' ? '. Sealed is set when a Codex session starts' : '. Sealed applies from the next resume'}
          </div>

          <div className="facts">
            <div className="section">FROM {providerName(s.provider).toUpperCase()}</div>
            {s.historyMissing ? (
              <div className="hint">History missing: {providerName(s.provider)} no longer has this session. Your notes are kept.</div>
            ) : (
              <>
                <div className="fact">
                  <span>Folder</span>
                  {s.cwdExists ? (
                    <button type="button" className="mono link" onClick={() => void api.openFolder(s.id)} title="Open in Finder">
                      {tildify(s.cwd)}
                    </button>
                  ) : (
                    <span className="mono" title="Folder no longer exists">{tildify(s.cwd)}</span>
                  )}
                </div>
                {s.worktree && <div className="fact"><span>Worktree</span><span className="mono" title="Shells start here">{tildify(s.worktree)}</span></div>}
                {s.gitBranch && <div className="fact"><span>Branch</span><span className="mono">{s.gitBranch}</span></div>}
                <div className="fact"><span>Created</span><span>{day(s.createdAt)}</span></div>
                {s.isNew ? (
                  <div className="hint">New session: waiting for {providerName(s.provider)} to save its history.</div>
                ) : (
                  <>
                    {s.messageCount !== undefined && <div className="fact"><span>Messages</span><span>{s.messageCount}</span></div>}
                    {s.firstPrompt && <div className="fact stacked"><span>{s.provider === 'vibe' ? 'Preview' : 'First prompt'}</span><span>"{s.firstPrompt}"</span></div>}
                  </>
                )}
              </>
            )}
          </div>

          <div className="actions">
            <button type="button" className="btn-primary" onClick={onPlay} disabled={!!blocked || running} title={blocked ?? (running ? 'Already running' : undefined)}>
              Resume
            </button>
            <button type="button" className="btn-secondary" onClick={onCopy} disabled={running || !!noCopy} title={noCopy ?? (running ? 'Already running in a tab' : 'Copy resume command')}>
              Copy command
            </button>
            {onReview && <button type="button" className="btn-secondary" onClick={onReview} title="Review this session's work with review subagents, in this session">
              Review
            </button>}
          </div>
        </div>
      )}
    </aside>
  )
}
