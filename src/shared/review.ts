// The review-mr commands that Moderateset types into a session under review (SPEC.md → Review Desk).
import { REVIEW_EFFORTS, REVIEW_MODELS, type ReviewSetup } from './types'

/** A branch, ref, MR IID or MR URL: no spaces, quotes or control characters. It is typed into Claude Code. */
const BASE = /^[\w.:/@~^#=?&%+!-]{1,300}$/

export function cleanSetup(v: unknown): ReviewSetup | undefined {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>
  const base = typeof o.base === 'string' ? o.base.trim() : ''
  if (!BASE.test(base)) return undefined
  const model = REVIEW_MODELS.find((m) => m === o.model)
  const effort = REVIEW_EFFORTS.find((e) => e === o.effort)
  const started = typeof o.started === 'number' && Number.isInteger(o.started) && o.started > 0 ? o.started : undefined
  return { base, ...(model && { model }), ...(effort && { effort }), ...(started && { started }) }
}

/** The command for the first review, a next round, or a full review. */
export function reviewCommand(s: ReviewSetup, kind: 'start' | 'round' | 'full'): string {
  const target = kind === 'start' ? `${s.base} ` : kind === 'round' ? '--round ' : '--full '
  return `/review-mr ${target}--no-server${s.model ? ` --model ${s.model}` : ''}${s.effort ? ` --effort ${s.effort}` : ''}`
}
