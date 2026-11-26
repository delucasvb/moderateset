import { expect, test, vi } from 'vitest'

vi.mock('electron', () => ({}))
const { isDue, isSnitcherRemote, sh } = await import('../src/main/snitcher')

test('isSnitcherRemote: https and ssh remotes of mlippens/snitcher only', () => {
  expect(isSnitcherRemote('https://github.com/mlippens/snitcher.git')).toBe(true)
  expect(isSnitcherRemote('git@github.com:mlippens/snitcher\n')).toBe(true)
  expect(isSnitcherRemote('https://github.com/someone/snitcher.git')).toBe(false)
  expect(isSnitcherRemote('https://github.com/mlippens/snitcher-fork.git')).toBe(false)
})

test('isDue: never checked, bad date or a day old', () => {
  const now = Date.parse('2026-11-26T12:00:00Z')
  expect(isDue(undefined, now)).toBe(true)
  expect(isDue('garbage', now)).toBe(true)
  expect(isDue('2026-11-26T01:00:00Z', now)).toBe(false)
  expect(isDue('2026-11-25T11:00:00Z', now)).toBe(true)
})

test('sh: values go in as env vars, never into the script', async () => {
  const r = await sh('printf %s "$X"', { X: "it's $(echo no)" })
  expect(r).toEqual({ code: 0, out: "it's $(echo no)" })
})
