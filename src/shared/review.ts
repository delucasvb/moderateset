// The review-mr commands that Moderateset types into a session under review (SPEC.md → Review Desk).
import { CODEX_EFFORTS, REVIEW_EFFORTS, REVIEW_MODELS, type Provider, type ReviewSetup } from './types'

/** A branch, ref, MR IID or MR URL: no spaces, quotes or control characters. It is typed into the agent. */
const BASE = /^[\w.:/@~^#=?&%+!-]{1,300}$/
/** A Codex model id, e.g. gpt-5.5-codex: one word, as it is typed into Codex. */
const CODEX_MODEL = /^[\w.:/-]{1,100}$/

export function cleanSetup(v: unknown): ReviewSetup | undefined {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>
  const base = typeof o.base === 'string' ? o.base.trim() : ''
  if (!BASE.test(base)) return undefined
  // ponytail: accepts Claude Code's and Codex's values for any session; the Review dialog offers only the session's own.
  const model = REVIEW_MODELS.find((m) => m === o.model) ?? (typeof o.model === 'string' && CODEX_MODEL.test(o.model) ? o.model : undefined)
  const effort = [...REVIEW_EFFORTS, ...CODEX_EFFORTS].find((e) => e === o.effort)
  const started = typeof o.started === 'number' && Number.isInteger(o.started) && o.started > 0 ? o.started : undefined
  return { base, ...(model && { model }), ...(effort && { effort }), ...(started && { started }) }
}

/** The command for the first review, a next round, or a full review. Codex calls a skill with $, Claude Code with /. */
export function reviewCommand(s: ReviewSetup, kind: 'start' | 'round' | 'full', provider: Provider = 'claude'): string {
  const target = kind === 'start' ? `${s.base} ` : kind === 'round' ? '--round ' : '--full '
  return `${provider === 'codex' ? '$' : '/'}review-mr ${target}--no-server${s.model ? ` --model ${s.model}` : ''}${s.effort ? ` --effort ${s.effort}` : ''}`
}
