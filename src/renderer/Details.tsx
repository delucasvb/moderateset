import type { Meta, Session, Status } from '../shared/types'
import { STATUSES } from '../shared/types'
import { day } from './format'
import { PanelIcon } from './icons'

interface Props {
  session?: Session
  running: boolean
  onChange: (patch: Partial<Meta>) => void
  onPlay: () => void
  onCopy: () => void
  onHide: () => void
}

export function Details({ session: s, running, onChange, onPlay, onCopy, onHide }: Props) {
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
          <div className="field-row">
            <label className="field" style={{ width: 140 }}>
              <span>Status</span>
              <select value={s.status} onChange={(e) => onChange({ status: e.target.value as Status })}>
                {STATUSES.map((st) => (
                  <option key={st}>{st}</option>
                ))}
              </select>
            </label>
            <label className="field" style={{ flexGrow: 1 }}>
              <span>Tags</span>
              {/* Uncontrolled so a trailing space survives while typing; key resets it per session. */}
              <input key={s.id} type="text" defaultValue={s.tags.join(' ')} placeholder="space separated" onChange={(e) => onChange({ tags: e.target.value.split(/\s+/).filter(Boolean) })} />
            </label>
          </div>
          <label className="field">
            <span>Description</span>
            <textarea rows={2} value={s.description} onChange={(e) => onChange({ description: e.target.value })} />
          </label>
          <label className="field">
            <span>Notes</span>
            <textarea className="mono" rows={7} value={s.notes} placeholder="Where we are / still to ask" onChange={(e) => onChange({ notes: e.target.value })} />
          </label>
          <div className="hint">Saved automatically</div>

          <div className="facts">
            <div className="section">FROM CLAUDE CODE</div>
            <div className="fact"><span>Folder</span><span className="mono">{s.cwd}</span></div>
            <div className="fact"><span>Branch</span><span className="mono">{s.gitBranch}</span></div>
            <div className="fact"><span>Created</span><span>{day(s.createdAt)}</span></div>
            <div className="fact"><span>Messages</span><span>{s.messageCount}</span></div>
            <div className="fact stacked"><span>First prompt</span><span>{s.firstPrompt && `"${s.firstPrompt}"`}</span></div>
          </div>

          <div className="actions">
            <button type="button" className="btn-primary" onClick={onPlay}>{running ? 'Go to tab' : 'Resume'}</button>
            <button type="button" className="btn-secondary" onClick={onCopy} disabled={running} title={running ? 'Already running in a tab' : 'Copy resume command'}>
              Copy command
            </button>
          </div>
        </div>
      )}
    </aside>
  )
}
