// Review Desk files in the folder of a session under review: review.json (written by the review-mr skill, read only here),
// review-state.json and COMMENTS.md (written here). See SPEC.md → Review Desk.
import { execFile } from 'node:child_process'
import { readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ExistingReview, Review, ReviewAxis, ReviewComment, ReviewDecision, ReviewDefaults, ReviewResult, ReviewState, Severity } from '../shared/types'
import { shellQuote } from '../shared/resume'
import { sh } from './snitcher'

export const REVIEW_FILE = 'review.json'
export const STATE_FILE = 'review-state.json'
export const COMMENTS_FILE = 'COMMENTS.md'

const AXES: ReviewAxis[] = ['correctness', 'standards', 'spec', 'you']
const SEVS: Severity[] = ['High', 'Medium', 'Low', 'Nit']
const LABEL: Record<ReviewAxis, string> = { correctness: 'Correctness', standards: 'Standards', spec: 'Spec', you: 'You' }
const MAX_TEXT = 20_000
const MAX_SOURCE = 2_000_000

type Obj = Record<string, unknown>
const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {})
const str = (v: unknown, max = MAX_TEXT) => (typeof v === 'string' ? v.slice(0, max) : undefined)
const line = (v: unknown) => (typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : null)

/** review.json → a clean Review, or undefined when it isn't one (e.g. half written). Unknown fields are dropped. */
export function parseReview(text: string): Review | undefined {
  let data: Obj
  try {
    data = obj(JSON.parse(text))
  } catch {
    return undefined
  }
  const sha = str(data.sha, 64)
  if (!sha || !Array.isArray(data.comments)) return undefined

  // Evidence and fix live on the findings; a merged comment gets those of each reviewer that raised it.
  const notes = new Map<string, { axis: ReviewAxis; evidence?: string; fix?: string }[]>()
  for (const [axis, v] of Object.entries(obj(data.axes))) {
    if (!AXES.includes(axis as ReviewAxis)) continue
    for (const f of Array.isArray(obj(v).findings) ? (obj(v).findings as unknown[]) : []) {
      const o = obj(f)
      for (const id of Array.isArray(o.comments) ? o.comments : [])
        if (typeof id === 'string') notes.set(id, [...(notes.get(id) ?? []), { axis: axis as ReviewAxis, evidence: str(o.evidence), fix: str(o.fix) }])
    }
  }
  const combine = (n: { axis: ReviewAxis; evidence?: string; fix?: string }[], k: 'evidence' | 'fix') => {
    const parts = n.filter((x) => x[k])
    if (!parts.length) return undefined
    return parts.length === 1 ? parts[0][k] : parts.map((x) => `${LABEL[x.axis]}: ${x[k]}`).join('\n')
  }

  const seen = new Set<string>()
  const comments: ReviewComment[] = []
  for (const c of data.comments as unknown[]) {
    const o = obj(c)
    const id = str(o.id, 100)
    const body = str(o.body)
    if (!id || seen.has(id) || body === undefined) continue
    seen.add(id)
    const n = notes.get(id) ?? []
    const axes = (Array.isArray(o.axes) ? o.axes : []).filter((a): a is ReviewAxis => AXES.includes(a as ReviewAxis))
    const sev = SEVS.includes(o.sev as Severity) ? (o.sev as Severity) : undefined
    const file = str(o.file, 1000) ?? null
    comments.push({
      id,
      axes: axes.length ? [...new Set(axes)] : [...new Set(n.map((x) => x.axis))],
      ...(sev && { sev }),
      title: str(o.title, 300) || body.split('\n')[0].slice(0, 80),
      file,
      line: file ? line(o.line) : null,
      body,
      evidence: combine(n, 'evidence'),
      fix: combine(n, 'fix'),
      ...(line(o.round) && { round: line(o.round)! }),
    })
  }

  const results: Record<string, ReviewResult> = {}
  for (const [id, v] of Object.entries(obj(data.results))) {
    const o = obj(v)
    if (!seen.has(id) || !['fixed', 'notfixed', 'answered'].includes(o.kind as string)) continue
    results[id] = { kind: o.kind as ReviewResult['kind'], round: line(o.round) ?? 2, ...(str(o.note) && { note: str(o.note) }) }
  }
  const texts = (v: unknown, max: number) => Object.fromEntries(Object.entries(obj(v)).flatMap(([k, t]) => (typeof t === 'string' ? [[k, t.slice(0, max)]] : [])))
  const added = Object.fromEntries(
    Object.entries(obj(data.added)).map(([k, v]) => [k, (Array.isArray(v) ? v : []).filter((n): n is number => line(n) !== null)]),
  )
  return {
    sha,
    ...(str(data.mr_url, 1000) && { mrUrl: str(data.mr_url, 1000) }),
    ...(str(data.title, 300) && { title: str(data.title, 300) }),
    round: line(data.round) ?? 1,
    comments,
    results,
    sources: texts(data.sources, MAX_SOURCE),
    added,
    highlighted: texts(data.highlighted, MAX_SOURCE * 4),
  }
}

/** review-state.json → state for the reviewed head `sha`. Another head (a new round) starts clean. */
export function cleanState(raw: unknown, sha: string): ReviewState {
  const o = obj(raw)
  if (o.sha !== sha) return { sha, decisions: {}, mine: [] }
  const decisions: Record<string, ReviewDecision> = {}
  for (const [id, v] of Object.entries(obj(o.decisions))) {
    const d = cleanDecision(v)
    if (d) decisions[id] = d
  }
  const mine = (Array.isArray(o.mine) ? o.mine : []).flatMap((c): ReviewComment[] => {
    const m = obj(c)
    const id = str(m.id, 100)
    const body = str(m.body)
    if (!id?.startsWith('you-') || !body) return []
    const file = str(m.file, 1000) ?? null
    return [{ id, axes: ['you'], title: body.split('\n')[0].slice(0, 80), file, line: file ? line(m.line) : null, body }]
  })
  return { sha, decisions, mine }
}

export function cleanDecision(v: unknown): ReviewDecision | undefined {
  const o = obj(v)
  if (o.status !== 'confirmed' && o.status !== 'dismissed') return undefined
  const body = str(o.body)
  return body !== undefined && o.status === 'confirmed' ? { status: o.status, body } : { status: o.status }
}

/** Your own comment. It is kept (confirmed) from the start. */
export function ownComment(file: string | null, lineNo: number | null, body: string, id = `you-${Date.now().toString(36)}`): ReviewComment {
  const text = body.slice(0, MAX_TEXT)
  return { id, axes: ['you'], title: text.split('\n')[0].slice(0, 80), file, line: file ? line(lineNo) : null, body: text }
}

/** The comments you kept: confirmed, edited and your own. Fixed ones are done. */
export function kept(review: Review | undefined, state: ReviewState): ReviewComment[] {
  const all = [...(review?.comments ?? []), ...state.mine]
  return all.filter((c) => state.decisions[c.id]?.status === 'confirmed' && review?.results[c.id]?.kind !== 'fixed')
}

/** COMMENTS.md: the kept comments, for the author and for the next round (format as in the review-mr skill). */
export function commentsMarkdown(review: Review | undefined, state: ReviewState, now = new Date().toISOString()): string {
  const list = kept(review, state)
  const out = ['# Review comments', '', `- MR: ${review?.mrUrl ?? '-'}`, `- Head SHA: ${state.sha}`, `- Comments: ${list.length}`, `- Exported: ${now}`, '']
  list.forEach((c, i) => {
    const sev = c.sev ?? '-'
    out.push(
      `## ${i + 1}. ${c.sev ?? 'You'}: ${c.title}`,
      `<!-- id: ${c.id} | path: ${c.file ?? '-'} | line: ${c.line ?? '-'} | severity: ${sev} | sha: ${state.sha} -->`,
      '',
      state.decisions[c.id]?.body ?? c.body,
      '',
    )
  })
  return out.join('\n')
}

/** Atomic text write: temp file next to it, then rename. */
export async function writeTextAtomic(file: string, text: string): Promise<void> {
  const tmp = `${file}.${process.pid}.tmp`
  await writeFile(tmp, text)
  await rename(tmp, file)
}

export async function readReview(dir: string): Promise<{ review?: Review; state: ReviewState }> {
  const review = parseReview(await readFile(join(dir, REVIEW_FILE), 'utf8').catch(() => ''))
  const raw = await readFile(join(dir, STATE_FILE), 'utf8')
    .then((t) => JSON.parse(t) as unknown)
    .catch(() => undefined)
  return { review, state: cleanState(raw, review?.sha ?? '') }
}

export async function saveState(dir: string, review: Review | undefined, state: ReviewState): Promise<void> {
  await writeTextAtomic(join(dir, STATE_FILE), JSON.stringify(state, null, 2) + '\n')
  await writeTextAtomic(join(dir, COMMENTS_FILE), commentsMarkdown(review, state))
}

const git = (cwd: string, ...args: string[]) =>
  new Promise<string>((resolve) => execFile('git', ['-C', cwd, ...args], { timeout: 5000 }, (err, out) => resolve(err ? '' : out.trim())))

/** The remote's default branch (origin/HEAD), else origin/main or origin/master. */
export async function defaultBranch(cwd: string): Promise<string> {
  const head = await git(cwd, 'symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD')
  if (/^[\w./-]+$/.test(head)) return head
  for (const b of ['origin/main', 'origin/master']) if (await git(cwd, 'rev-parse', '--verify', '--quiet', b)) return b
  return 'origin/main'
}

/** The target branch of the current branch's MR (glab, in a login shell for the user's PATH), or undefined. */
async function mrTarget(cwd: string): Promise<{ base: string; iid: number } | undefined> {
  const run = sh(`cd ${shellQuote(cwd)} && glab mr view -F json`)
  const r = await Promise.race([run, new Promise<undefined>((resolve) => setTimeout(resolve, 8000))])
  if (!r || r.code !== 0) return undefined
  try {
    const mr = JSON.parse(r.out.slice(r.out.indexOf('{'))) as { target_branch?: unknown; iid?: unknown }
    return typeof mr.target_branch === 'string' && /^[\w./-]+$/.test(mr.target_branch) && typeof mr.iid === 'number'
      ? { base: `origin/${mr.target_branch}`, iid: mr.iid }
      : undefined
  } catch {
    return undefined
  }
}

const REVIEW_FILES = new Set([REVIEW_FILE, STATE_FILE, COMMENTS_FILE, 'REVIEW.md', 'REPLIES.md'])

/** The review already in the folder: how far it got, and whether the branch moved on since. */
async function existingReview(cwd: string): Promise<ExistingReview | undefined> {
  const { review, state } = await readReview(cwd)
  if (!review) return undefined
  const [head, at] = await Promise.all([git(cwd, 'rev-parse', 'HEAD'), stat(join(cwd, REVIEW_FILE)).then((s) => s.mtimeMs)])
  return {
    round: review.round,
    comments: review.comments.length + state.mine.length,
    decided: Object.keys(state.decisions).length,
    at,
    outdated: !!head && !head.startsWith(review.sha) && !review.sha.startsWith(head),
  }
}

/** Prefill of the Review dialog: the MR's target, else the default branch; the files the review won't see; an earlier review. */
export async function reviewDefaults(cwd: string): Promise<ReviewDefaults> {
  const [mr, status, existing] = await Promise.all([mrTarget(cwd), git(cwd, 'status', '--porcelain'), existingReview(cwd).catch(() => undefined)])
  const uncommitted = status.split('\n').filter((l) => l.trim() && !REVIEW_FILES.has(l.slice(3).trim())).length
  const base = mr ? { base: mr.base, from: `MR !${mr.iid}` } : { base: await defaultBranch(cwd), from: 'default branch' }
  return { ...base, uncommitted, ...(existing && { existing }) }
}

/** Delete an earlier review, so a new one starts clean. Only the review files; REVIEW.md is overwritten by the skill. */
export async function clearReview(cwd: string): Promise<void> {
  await Promise.all([REVIEW_FILE, STATE_FILE, COMMENTS_FILE, 'REPLIES.md'].map((f) => rm(join(cwd, f), { force: true })))
}
