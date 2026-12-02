import { expect, test } from 'vitest'
import { cleanSetup, reviewCommand } from '../src/shared/review'

test('setup keeps a safe base and known model and effort', () => {
  expect(cleanSetup({ base: ' origin/ABC-1-x ', model: 'opus', effort: 'high' })).toEqual({ base: 'origin/ABC-1-x', model: 'opus', effort: 'high' })
  expect(cleanSetup({ base: 'https://gitlab.com/g/p/-/merge_requests/12', model: 'gpt 5', effort: 'huge' })).toEqual({ base: 'https://gitlab.com/g/p/-/merge_requests/12' })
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

test('Codex reviews call the skill with $ and take Codex models and efforts', () => {
  const setup = cleanSetup({ base: 'origin/main', model: 'gpt-5.5-codex', effort: 'ultra' })
  expect(setup).toEqual({ base: 'origin/main', model: 'gpt-5.5-codex', effort: 'ultra' })
  expect(reviewCommand(setup!, 'start', 'codex')).toBe('$review-mr origin/main --no-server --model gpt-5.5-codex --effort ultra')
  expect(reviewCommand({ base: 'origin/main' }, 'round', 'codex')).toBe('$review-mr --round --no-server')
  expect(cleanSetup({ base: 'main', model: 'gpt-5; rm -rf /' })).toEqual({ base: 'main' })
})
