import type { Api, Session, Status } from '../shared/types'

export const api = (window as unknown as { api: Api }).api

export const statusColor: Record<Status, string> = {
  'In Progress': 'var(--status-in-progress)',
  Parked: 'var(--status-parked)',
  Done: 'var(--status-done)',
}

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n) + '…' : s)

/** Name, else Claude Code's auto title, else the quoted first prompt. */
export const title = (s: Session): string =>
  s.name || s.aiTitle || (s.firstPrompt ? `"${clip(s.firstPrompt, 30)}"` : s.id.slice(0, 8))

export const folderName = (cwd = ''): string => cwd.split('/').pop() || cwd

/** /Users/me/repos/x → ~/repos/x */
export const tildify = (p = ''): string => (api.home && (p === api.home || p.startsWith(api.home + '/')) ? '~' + p.slice(api.home.length) : p)

/** Why Play and Copy are unavailable, or undefined when they work. */
export const cannotResume = (s: Session): string | undefined =>
  s.historyMissing ? 'Claude Code history for this session is missing' : !s.cwdExists ? 'Folder no longer exists' : undefined

export function ago(iso?: string): string {
  if (!iso) return ''
  const min = Math.max(0, (Date.now() - Date.parse(iso)) / 60000)
  if (min < 1) return 'now'
  if (min < 60) return `${Math.floor(min)}m ago`
  if (min < 60 * 24) return `${Math.floor(min / 60)}h ago`
  return `${Math.floor(min / 60 / 24)}d ago`
}

export function day(iso?: string): string {
  if (!iso) return ''
  const d = new Date(iso)
  return `${d.getDate()} ${d.toLocaleString('en-US', { month: 'short' })} ${d.getFullYear()}`
}
