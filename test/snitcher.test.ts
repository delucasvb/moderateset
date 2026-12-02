import { expect, test, vi } from 'vitest'

vi.mock('electron', () => ({}))
const { findToken, isDue, isSnitcherRemote, missingHosts, sh, tokenExpired } = await import('../src/main/snitcher')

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

test('tokenExpired: a year after saving; unknown save time still works', () => {
  const now = Date.parse('2026-11-26T00:00:00Z')
  expect(tokenExpired(undefined, now)).toBe(false)
  expect(tokenExpired('2026-01-01T00:00:00Z', now)).toBe(false)
  expect(tokenExpired('2025-11-26T00:00:00Z', now)).toBe(true)
  expect(tokenExpired('garbage', now)).toBe(true)
})

test('findToken: the token in colored terminal output', () => {
  const tok = 'sk-ant-oat01-' + 'Ab3_-'.repeat(20)
  expect(findToken(`\x1b[32m✓ Token created\x1b[0m\r\n\x1b[1m${tok}\x1b[22m\r\nStore it securely`)).toBe(tok)
  expect(findToken('Opening browser…\r\nPaste code here:')).toBeUndefined()
})

test('missingHosts: the Codex hosts the allowlist does not let through', () => {
  expect(missingHosts('^api\\.anthropic\\.com$\n^platform\\.claude\\.com$\n')).toEqual(['api.openai.com', 'chatgpt.com', 'auth.openai.com'])
  expect(missingHosts('^API\\.openai\\.com$\n# ^chatgpt\\.com$\n[broken\n^chatgpt\\.com$\n')).toEqual(['auth.openai.com'])
  expect(missingHosts('openai\\.com$\nchatgpt')).toEqual([])
})
