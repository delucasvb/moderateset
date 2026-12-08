import type { Api, Session, Status } from '../shared/types'
import { providerName } from '../shared/types'
import { protoApi } from './protoApi'

const realApi = (window as unknown as { api: Api }).api
/** `npm run proto` swaps in a fake API: dummy sessions and terminals, nothing real is read, started or written. */
export const api = import.meta.env.VITE_PROTO ? protoApi(realApi) : realApi

export const statusColor: Record<Status, string> = {
  'In Progress': 'var(--status-in-progress)',
  Parked: 'var(--status-parked)',
  Done: 'var(--status-done)',
}

/** Name, else Claude Code's auto title, else the quoted first prompt. CSS truncates it where needed. */
export const title = (s: Session): string =>
  s.name || s.aiTitle || (s.firstPrompt ? `"${s.firstPrompt}"` : s.isNew ? 'New session' : s.id.slice(0, 8))

/** Why Copy is unavailable (beyond cannotResume and running), or undefined. */
export const cannotCopy = (s: Session): string | undefined => cannotResume(s) ?? (s.isNew ? 'Available after the first prompt' : undefined)

/** onMouseEnter: native tooltip with the full text, only while CSS cuts it off with an ellipsis. */
export function tooltipIfTruncated(e: { currentTarget: HTMLElement }) {
  const el = e.currentTarget
  el.title = el.scrollWidth > el.clientWidth ? (el.textContent ?? '') : ''
}

export const folderName = (cwd = ''): string => cwd.split('/').pop() || cwd

/** /Users/me/repos/x → ~/repos/x */
export const tildify = (p = ''): string => (api.home && (p === api.home || p.startsWith(api.home + '/')) ? '~' + p.slice(api.home.length) : p)

/** Why Play and Copy are unavailable, or undefined when they work. */
export const cannotResume = (s: Session): string | undefined =>
  s.historyMissing ? `${providerName(s.provider)} history for this session is missing` : !s.cwdExists ? 'Folder no longer exists' : undefined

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

/** Shortcut text for this platform. */
export const keyHint = (mac: string, linux: string) => (api.mac ? mac : linux)
/** ⌘ on macOS, Ctrl on Linux: for keys in text fields and clicks, where Ctrl doesn't clash with a terminal. */
export const cmdKey = (e: { metaKey: boolean; ctrlKey: boolean }) => (api.mac ? e.metaKey : e.ctrlKey)
