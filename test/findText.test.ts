import { expect, test } from 'vitest'
import { buildPattern, findInTranscript, splitMatches } from '../src/renderer/findText'

const opts = { caseSensitive: false, wholeWord: false, regex: false }
const re = (q: string, o = {}) => buildPattern(q, { ...opts, ...o }) as RegExp

test('pattern: plain text is escaped, toggles apply, broken or empty-matching regex is invalid', () => {
  expect('cost (USD) is $5'.match(re('(USD) is $5'))?.[0]).toBe('(USD) is $5')
  expect('Retry retry'.match(re('retry'))?.length).toBe(2)
  expect('Retry retry'.match(re('retry', { caseSensitive: true }))?.length).toBe(1)
  expect('retrying retry'.match(re('retry', { wholeWord: true }))?.length).toBe(1)
  expect('v1.2 v1x2'.match(re('v1\\.\\d', { regex: true }))?.length).toBe(1)
  expect(buildPattern('(', { ...opts, regex: true })).toBe('invalid')
  expect(buildPattern('a*', { ...opts, regex: true })).toBe('invalid')
  expect(buildPattern('', opts)).toBeUndefined()
})

test('transcript hits: only matching messages, count and one-line snippet', () => {
  const entries = [
    { role: 'user' as const, text: 'Add retry logic' },
    { role: 'assistant' as const, text: 'Nothing here' },
    { role: 'assistant' as const, text: 'x'.repeat(80) + ' retry once,\nthen retry again' },
  ]
  const hits = findInTranscript(entries, re('retry'))
  expect(hits.map((h) => [h.index, h.matches])).toEqual([[0, 1], [2, 2]])
  expect(hits[1].before.startsWith('…')).toBe(true)
  expect(hits[1].after).toBe(' once, then retry again')
})

test('split for highlighting', () => {
  expect(splitMatches('a retry b Retry', re('retry'))).toEqual([
    { text: 'a ', hit: false },
    { text: 'retry', hit: true },
    { text: ' b ', hit: false },
    { text: 'Retry', hit: true },
  ])
})
