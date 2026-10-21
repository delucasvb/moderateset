import { expect, test } from 'vitest'
import { buildSearch } from '../src/renderer/search'
import { DEFAULT_META } from '../src/main/store'
import type { Session } from '../src/shared/types'

const s = (id: string, f: Partial<Session>): Session => ({ ...DEFAULT_META, id, provider: 'claude', historyMissing: false, cwdExists: true, ...f })
const all = [
  s('a', { name: 'Refactor inference config', cwd: '/Users/me/repos/acme' }),
  s('b', { notes: 'check the inference speed later', cwd: '/Users/me/notes' }),
  s('c', { aiTitle: 'Retro format for four teams', firstPrompt: 'Suggest a retro format', cwd: '/Users/me/notes/retros' }),
  s('d', { description: 'Pull cycle time from Jira', cwd: '/Users/me/repos/sprint-metrics' }),
]
const search = buildSearch(all, '/Users/me')

test('name weighs more than notes', () => {
  expect(search('inference')).toEqual(['a', 'b'])
})

test('prefix, fuzzy and AND across words', () => {
  expect(search('retr')).toEqual(['c'])
  expect(search('infrence')).toEqual(['a', 'b']) // one typo
  expect(search('retro teams')).toEqual(['c'])
  expect(search('retro jira')).toEqual([])
})

test('folder is searchable but the home folder is not', () => {
  expect(search('acme')).toEqual(['a'])
  expect(search('users')).toEqual([])
})
