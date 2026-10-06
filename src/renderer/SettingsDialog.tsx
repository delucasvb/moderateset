import { useEffect, useRef } from 'react'
import type { Settings } from '../shared/types'
import { api, tildify } from './format'

interface Props {
  settings: Settings
  onChange: (patch: Partial<Settings>) => void
  onClose: () => void
}

const dirOf = (file: string) => file.slice(0, file.lastIndexOf('/')) || '/'

/** Changes apply and save at once, like the details panel. */
export function SettingsDialog({ settings: s, onChange, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    ref.current?.showModal()
  }, [])

  const pickHistory = async () => {
    const dir = await api.pickFolder('Claude Code history folder', s.historyDir)
    if (dir) onChange({ historyDir: dir })
  }
  const pickMeta = async () => {
    const dir = await api.pickFolder('Folder for sessions.json', dirOf(s.metaFile))
    if (dir) onChange({ metaFile: `${dir}/sessions.json` })
  }

  return (
    <dialog ref={ref} className="settings" onClose={onClose}>
      <div className="details-head">
        <span>Settings</span>
      </div>
      <div className="details-body">
        <div className="field">
          <span>Claude Code history folder</span>
          <div className="path-row">
            <span className="mono">{tildify(s.historyDir)}</span>
            <button type="button" className="btn-secondary" onClick={pickHistory}>Choose…</button>
          </div>
        </div>
        <div className="field">
          <span>Metadata file</span>
          <div className="path-row">
            <span className="mono">{tildify(s.metaFile)}</span>
            <button type="button" className="btn-secondary" onClick={pickMeta}>Choose folder…</button>
          </div>
          <div className="hint">If the new folder already has a sessions.json (e.g. synced from another Mac), that file is used. Otherwise your current data is copied there.</div>
        </div>
        <div className="field-row">
          <label className="field" style={{ flexGrow: 1 }}>
            <span>Terminal font</span>
            <input type="text" defaultValue={s.terminalFont} onChange={(e) => e.target.value.trim() && onChange({ terminalFont: e.target.value })} />
          </label>
          <label className="field" style={{ width: 80 }}>
            <span>Size</span>
            <input type="number" min={8} max={32} defaultValue={s.terminalFontSize} onChange={(e) => e.target.valueAsNumber >= 8 && e.target.valueAsNumber <= 32 && onChange({ terminalFontSize: e.target.valueAsNumber })} />
          </label>
        </div>
        <label className="check">
          <input type="checkbox" checked={s.hideDone} onChange={(e) => onChange({ hideDone: e.target.checked })} />
          <span>Hide sessions marked Done</span>
        </label>
        <div className="hint">Search and the Done filter still show them.</div>
        <div className="actions">
          <button type="button" className="btn-primary" onClick={() => ref.current?.close()}>Done</button>
        </div>
      </div>
    </dialog>
  )
}
