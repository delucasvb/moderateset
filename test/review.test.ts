import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { cleanState, commentsMarkdown, kept, ownComment, parseReview, readReview, saveState } from '../src/main/review'

let dir: string
beforeEach(() => {
  mkdirSync(join(import.meta.dirname, '.tmp'), { recursive: true })
  dir = mkdtempSync(join(import.meta.dirname, '.tmp/review-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const REVIEW = {
  sha: 'abc123',
  mr_url: 'https://gitlab.example/mr/1',
  comments: [
    { id: 'c1', axes: ['correctness', 'standards'], file: 'a.py', line: 3, sev: 'High', title: 'Bug', body: 'Fix it.' },
    { id: 'c2', file: null, line: null, sev: 'Nit', title: 'Spec', body: 'Hm.' },
    { id: 'c3', file: 'b.py', line: 9, sev: 'Low', title: 'Name', body: 'Rename.' },
    { id: 'c1', file: 'dup.py', line: 1, body: 'duplicate id: dropped' },
    { id: 'bad' }, // no body: dropped
  ],
  axes: {
    correctness: { findings: [{ evidence: 'E1', fix: 'F1', comments: ['c1'] }] },
    standards: { findings: [{ evidence: 'E2', fix: 'F2', comments: ['c1'] }] },
    spec: { findings: [{ evidence: 'E3', fix: 'F3', comments: ['c2'] }] },
  },
  results: { c3: { kind: 'fixed', round: 2 }, nope: { kind: 'fixed' }, c2: { kind: 'maybe' } },
  sources: { 'a.py': 'x\n', 'b.py': 7 },
  added: { 'a.py': [1, 3, -2, 'x'] },
  round: 2,
}

test('parseReview keeps known fields and merges the evidence of merged comments', () => {
  const r = parseReview(JSON.stringify(REVIEW))!
  expect(r.comments.map((c) => c.id)).toEqual(['c1', 'c2', 'c3'])
  expect(r.comments[0]).toMatchObject({ axes: ['correctness', 'standards'], evidence: 'Correctness: E1\nStandards: E2', fix: 'Correctness: F1\nStandards: F2' })
  expect(r.comments[1]).toMatchObject({ axes: ['spec'], evidence: 'E3', fix: 'F3', file: null, line: null }) // axes from its finding
  expect(r.results).toEqual({ c3: { kind: 'fixed', round: 2 } })
  expect(r.sources).toEqual({ 'a.py': 'x\n' })
  expect(r.added).toEqual({ 'a.py': [1, 3] })
  expect(r.round).toBe(2)
})

test('parseReview refuses what is not a review (e.g. half written)', () => {
  expect(parseReview('{"sha": "abc", "comm')).toBeUndefined()
  expect(parseReview('{"comments": []}')).toBeUndefined()
  expect(parseReview('[]')).toBeUndefined()
})

test('state of another head starts clean; own comments need a you- id', () => {
  const raw = { sha: 'abc123', decisions: { c1: { status: 'confirmed', body: 'Edited.' }, c2: { status: 'maybe' } }, mine: [{ id: 'you-1', body: 'Mine.' }, { id: 'x', body: 'no' }] }
  const s = cleanState(raw, 'abc123')
  expect(s.decisions).toEqual({ c1: { status: 'confirmed', body: 'Edited.' } })
  expect(s.mine.map((c) => c.id)).toEqual(['you-1'])
  expect(cleanState(raw, 'def456')).toEqual({ sha: 'def456', decisions: {}, mine: [] })
})

test('COMMENTS.md holds the kept comments: confirmed, edited and your own, not dismissed or fixed', () => {
  const review = parseReview(JSON.stringify(REVIEW))!
  const mine = ownComment(null, null, 'My general comment.', 'you-1')
  const state = {
    sha: 'abc123',
    decisions: { c1: { status: 'confirmed' as const, body: 'Edited.' }, c2: { status: 'dismissed' as const }, c3: { status: 'confirmed' as const }, 'you-1': { status: 'confirmed' as const } },
    mine: [mine],
  }
  expect(kept(review, state).map((c) => c.id)).toEqual(['c1', 'you-1'])
  const md = commentsMarkdown(review, state, 'T')
  expect(md).toContain('- Comments: 2')
  expect(md).toContain('## 1. High: Bug\n<!-- id: c1 | path: a.py | line: 3 | severity: High | sha: abc123 -->\n\nEdited.')
  expect(md).toContain('## 2. You: My general comment.\n<!-- id: you-1 | path: - | line: - | severity: - | sha: abc123 -->\n\nMy general comment.')
  expect(md).not.toContain('Hm.')
  expect(md).not.toContain('Rename.')
})

test('saveState writes state and COMMENTS.md atomically, and readReview reads them back', async () => {
  writeFileSync(join(dir, 'review.json'), JSON.stringify(REVIEW))
  const { review, state } = await readReview(dir)
  state.decisions.c1 = { status: 'confirmed' }
  await saveState(dir, review, state)
  expect(readdirSync(dir).sort()).toEqual(['COMMENTS.md', 'review-state.json', 'review.json']) // no temp files left
  expect(readFileSync(join(dir, 'COMMENTS.md'), 'utf8')).toContain('Fix it.')
  expect((await readReview(dir)).state.decisions).toEqual({ c1: { status: 'confirmed' } })
})
