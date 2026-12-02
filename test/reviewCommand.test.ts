import { expect, test } from 'vitest'
import { cleanSetup, reviewCommand } from '../src/shared/review'

test('setup keeps a safe base and known model and effort', () => {
  expect(cleanSetup({ base: ' origin/ABC-1-x ', model: 'opus', effort: 'high' })).toEqual({ base: 'origin/ABC-1-x', model: 'opus', effort: 'high' })
  expect(cleanSetup({ base: 'https://gitlab.com/g/p/-/merge_requests/12', model: 'gpt', effort: 'huge' })).toEqual({ base: 'https://gitlab.com/g/p/-/merge_requests/12' })
  expect(cleanSetup({ base: 'main; rm -rf /' })).toBeUndefined()
  expect(cleanSetup({ base: '' })).toBeUndefined()
  expect(cleanSetup({ base: 'main', started: 5 })).toEqual({ base: 'main', started: 5 })
  expect(cleanSetup({ base: 'main', started: -1 })).toEqual({ base: 'main' })
})

test('commands for start, round and full review', () => {
  expect(reviewCommand({ base: 'origin/main' }, 'start')).toBe('/review-mr origin/main --no-server')
  expect(reviewCommand({ base: 'origin/main', model: 'sonnet', effort: 'max' }, 'round')).toBe('/review-mr --round --no-server --model sonnet --effort max')
  expect(reviewCommand({ base: 'origin/main', effort: 'low' }, 'full')).toBe('/review-mr --full --no-server --effort low')
})
