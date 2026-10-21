import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, test } from 'vitest'
import { parseCodexSession, parseCodexTranscript, readCodexTranscript, scanCodexHistory } from '../src/main/history/codex'
import type { HistoryCache } from '../src/main/history'

const FIX = join(import.meta.dirname, 'fixtures/codex')
const ID = 'codex:55555555-5555-4555-8555-555555555555'
const TEXT = readFileSync(join(FIX, '2026/10/21/rollout-2026-10-21T09-00-00-' + ID.slice(6) + '.jsonl'), 'utf8')

test('Codex history: typed prompts, replies, timestamps, branch and launch id; no double counting', () => {
  expect(parseCodexSession(ID, TEXT)).toEqual({
    id: ID, provider: 'codex', cwd: '/Users/alex/repos/demo', gitBranch: 'feat/codex',
    firstPrompt: 'Add Codex support Keep Claude working',
    createdAt: '2026-10-21T09:00:00.000Z', lastActiveAt: '2026-10-21T09:00:10.000Z', messageCount: 3,
    startedAs: 'codex:66666666-6666-4666-8666-666666666666',
  })
  expect(parseCodexTranscript(TEXT).map((e) => [e.role, e.text])).toEqual([
    ['user', 'Add Codex support\nKeep Claude working'],
    ['assistant', 'Added support.\n\nClaude still works.'],
    ['user', 'Now run tests'],
  ])
})

test('Codex ignores subagents, malformed records, mismatched ids and empty external sessions', () => {
  expect(parseCodexSession(ID, TEXT.replace('"cli"', '{"subagent":{"thread_spawn":{}}}'))).toBeUndefined()
  expect(parseCodexSession('codex:11111111-1111-4111-8111-111111111111', TEXT)).toBeUndefined()
  expect(parseCodexSession(ID, 'null\n{}\n{"payload":null}\n')).toBeUndefined()
  const meta = TEXT.split('\n')[0]
  expect(parseCodexSession(ID, meta)).toMatchObject({ id: ID, firstPrompt: '', messageCount: 0 })
  expect(parseCodexSession(ID, meta.replace(/moderateset-[^"]+/, 'codex-tui'))).toBeUndefined()
  expect(parseCodexSession(ID, TEXT.replace('feat/codex', 'HEAD'))?.gitBranch).toBeUndefined()
})

test('Codex 0.163 completed UserMessage events supply prompts without injected context or duplicate events', () => {
  const meta = TEXT.split('\n')[0].replace(/moderateset-[^"]+/, 'codex-tui')
  const user = { type: 'event_msg', timestamp: '2026-10-21T09:00:01.000Z', payload: {
    type: 'item_completed', turn_id: 'turn-1', item: { type: 'UserMessage', id: 'user-1', content: [{ type: 'text', text: 'A real prompt\nwith newlines' }] },
  } }
  const lines = [meta,
    JSON.stringify({ type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '<environment_context>injected</environment_context>' }] } }),
    JSON.stringify({ type: 'event_msg', payload: { type: 'user_message', turn_id: 'turn-1', message: 'A real prompt\nwith newlines' } }),
    JSON.stringify(user), JSON.stringify(user),
    JSON.stringify({ type: 'event_msg', payload: { type: 'item_completed', item: { type: 'AgentMessage', content: [{ type: 'Text', text: 'Reply' }] } } }),
    JSON.stringify({ type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Reply' }] } }),
  ].join('\n')
  expect(parseCodexSession(ID, lines)).toMatchObject({ firstPrompt: 'A real prompt with newlines', messageCount: 2 })
  expect(parseCodexTranscript(lines).map((e) => e.text)).toEqual(['A real prompt\nwith newlines', 'Reply'])
})

test('Codex scans date folders, caches unchanged files and reads transcripts by safe id', async () => {
  const cache: HistoryCache = new Map()
  const first = await scanCodexHistory(FIX, cache)
  expect(first.map((s) => s.id)).toEqual([ID])
  expect((await scanCodexHistory(FIX, cache))[0]).toBe(first[0])
  expect((await readCodexTranscript(FIX, ID))).toHaveLength(3)
  expect(await readCodexTranscript(FIX, '../../etc/passwd')).toEqual([])
  expect(await scanCodexHistory(join(FIX, 'missing'))).toEqual([])
})

let tmp: string | undefined
afterEach(() => tmp && rmSync(tmp, { recursive: true, force: true }))

test('Codex cache refreshes changed files and drops deleted sessions', async () => {
  mkdirSync(join(import.meta.dirname, '.tmp'), { recursive: true })
  tmp = mkdtempSync(join(import.meta.dirname, '.tmp/codex-'))
  const file = join(tmp, `rollout-date-${ID.slice(6)}.jsonl`)
  const cache: HistoryCache = new Map()
  writeFileSync(file, TEXT)
  expect((await scanCodexHistory(tmp, cache))[0].messageCount).toBe(3)
  writeFileSync(file, TEXT + '\n' + JSON.stringify({ type: 'event_msg', payload: { type: 'user_message', message: 'One more prompt' } }))
  expect((await scanCodexHistory(tmp, cache))[0].messageCount).toBe(4)
  rmSync(file)
  expect(await scanCodexHistory(tmp, cache)).toEqual([])
  expect(cache.size).toBe(0)
})
