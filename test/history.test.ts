import { cpSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, test, vi } from 'vitest'
import { parseSession, parseTranscript, readTranscript, scanHistory, watchHistory, type HistoryCache } from '../src/main/history'

const FIX = join(import.meta.dirname, 'fixtures/projects')
const DEMO = join(FIX, '-Users-alex-repos-demo')
const NOTES = join(FIX, '-Users-alex-notes')
const read = (dir: string, id: string) => parseSession(id, readFileSync(join(dir, `${id}.jsonl`), 'utf8'))
const ID1 = '11111111-1111-4111-8111-111111111111'
const ID2 = '22222222-2222-4222-8222-222222222222'
const ID3 = '33333333-3333-4333-8333-333333333333'
const ID4 = '44444444-4444-4444-8444-444444444444'

test('normal session: skips meta, commands and tool results; min/max timestamps; dedupes replies', () => {
  expect(read(DEMO, ID1)).toEqual({
    id: ID1,
    provider: 'claude',
    cwd: '/Users/alex/repos/demo',
    gitBranch: 'feat/config',
    firstPrompt: 'Split config/app.yaml into one file per service',
    aiTitle: 'Split app config and add tests',
    createdAt: '2026-09-20T10:00:01.000Z',
    lastActiveAt: '2026-09-21T08:30:05.000Z',
    messageCount: 3, // 2 prompts + 1 reply split over 2 lines
  })
})

test('array prompt with image; first cwd, last branch', () => {
  const s = read(DEMO, ID2)!
  expect(s.firstPrompt).toBe('What is wrong in this screenshot?')
  expect(s.cwd).toBe('/Users/alex/repos/demo')
  expect(s.gitBranch).toBe('fix/login')
  expect(s.aiTitle).toBeUndefined()
  expect(s.messageCount).toBe(2)
})

test('session with only local commands is hidden', () => {
  expect(read(NOTES, ID3)).toBeUndefined()
})

test('half-written last line is ignored', () => {
  expect(read(NOTES, ID4)).toMatchObject({ firstPrompt: 'Draft retro questions', messageCount: 1 })
})

test('branch HEAD (not a git repo) is dropped', () => {
  const line = { type: 'user', cwd: '/x', gitBranch: 'HEAD', timestamp: '2026-01-01T00:00:00Z', message: { content: 'hi' } }
  expect(parseSession('id', JSON.stringify(line))?.gitBranch).toBeUndefined()
})

test('scan: top-level session files only, cache reused for unchanged files', async () => {
  const cache: HistoryCache = new Map()
  const first = await scanHistory(FIX, cache)
  expect(first.map((s) => s.id).sort()).toEqual([ID1, ID2, ID4])
  const second = await scanHistory(FIX, cache)
  expect(second.find((s) => s.id === ID1)).toBe(first.find((s) => s.id === ID1))
})

test('scan: missing folder gives an empty list', async () => {
  expect(await scanHistory(join(FIX, 'nope'))).toEqual([])
})

mkdirSync(join(import.meta.dirname, '.tmp'), { recursive: true })
let tmp: string | undefined
afterEach(() => tmp && rmSync(tmp, { recursive: true, force: true }))

test('watch: a new session file triggers a change', async () => {
  tmp = mkdtempSync(join(import.meta.dirname, '.tmp/watch-'))
  cpSync(FIX, tmp, { recursive: true })
  const changed = new Promise<void>((resolve) => {
    const stop = watchHistory(tmp!, () => (stop(), resolve()), 50)
  })
  await new Promise((r) => setTimeout(r, 100)) // let FSEvents start
  writeFileSync(join(tmp, '-Users-alex-notes', '55555555-5555-4555-8555-555555555555.jsonl'), '{}\n')
  await changed
})

test('watch: starts watching a history folder created by the first CLI session', async () => {
  tmp = mkdtempSync(join(import.meta.dirname, '.tmp/first-history-'))
  const dir = join(tmp, 'sessions')
  const changed = vi.fn()
  const stop = watchHistory(dir, changed, 20)
  try {
    mkdirSync(dir)
    writeFileSync(join(dir, 'first.jsonl'), '{}\n')
    await vi.waitFor(() => expect(changed).toHaveBeenCalled(), { timeout: 2500 })
    changed.mockClear()
    await new Promise((r) => setTimeout(r, 100))
    writeFileSync(join(dir, 'second.jsonl'), '{}\n')
    await vi.waitFor(() => expect(changed).toHaveBeenCalled(), { timeout: 1500 })
  } finally {
    stop()
  }
})

test('transcript: prompts and reply text only, reply lines merged, tool calls left out', () => {
  const t = parseTranscript(readFileSync(join(DEMO, `${ID1}.jsonl`), 'utf8'))
  expect(t.map((e) => [e.role, e.text])).toEqual([
    ['user', 'Split config/app.yaml into one file per service'],
    ['assistant', 'Sure.'], // its tool_use line is dropped
    ['user', 'Now add tests'],
  ])
  expect(t[0].timestamp).toBe('2026-09-20T10:00:05.000Z')
})

test('transcript: keeps newlines, skips images, merges multi-line replies', () => {
  const lines = [
    { type: 'user', message: { content: [{ type: 'text', text: 'line one\nline two' }, { type: 'image' }] } },
    { type: 'assistant', message: { id: 'm1', content: [{ type: 'thinking', thinking: 'hmm' }] } },
    { type: 'assistant', message: { id: 'm1', content: [{ type: 'text', text: 'Part A' }] } },
    { type: 'assistant', message: { id: 'm1', content: [{ type: 'text', text: 'Part B' }] } },
    { type: 'assistant', message: { id: 'm2', content: [{ type: 'text', text: 'Next reply' }] } },
    { type: 'user', isSidechain: true, message: { content: 'subagent' } },
  ]
  expect(parseTranscript(lines.map((l) => JSON.stringify(l)).join('\n')).map((e) => e.text)).toEqual(['line one\nline two', 'Part A\n\nPart B', 'Next reply'])
})

test('transcript by id: found across project folders; unknown or unsafe ids give nothing', async () => {
  expect((await readTranscript(FIX, ID2)).map((e) => e.role)).toEqual(['user', 'assistant'])
  expect(await readTranscript(FIX, '55555555-5555-4555-8555-555555555555')).toEqual([])
  expect(await readTranscript(FIX, '../../etc/passwd')).toEqual([])
})

test('continued-in: the session Claude Code carries the conversation on in', () => {
  const line = (o: object) => JSON.stringify(o)
  const base = [
    line({ type: 'user', cwd: '/Users/alex/repos/demo', timestamp: '2026-10-01T09:00:00.000Z', message: { content: 'Plan the report' } }),
    line({ type: 'assistant', timestamp: '2026-10-01T09:00:05.000Z', message: { id: 'm1', content: [{ type: 'text', text: 'Sure' }] } }),
  ]
  const marker = (to: string) => line({ type: 'continued-in', timestamp: '2026-10-01T10:00:00.000Z', sessionId: ID1, continuedInSessionId: to })
  expect(parseSession(ID1, [...base, marker(ID2)].join('\n'))?.continuedIn).toBe(ID2)
  expect(parseSession(ID1, base.join('\n'))).not.toHaveProperty('continuedIn')
  // Not a session id, or itself: ignored.
  expect(parseSession(ID1, [...base, marker('../x; rm -rf ~')].join('\n'))).not.toHaveProperty('continuedIn')
  expect(parseSession(ID1, [...base, marker(ID1)].join('\n'))).not.toHaveProperty('continuedIn')
})

test('lastCwd: only when Claude Code moved away from its first cwd', () => {
  const at = (cwd: string, t: string) => JSON.stringify({ type: 'user', cwd, timestamp: `2026-10-01T09:0${t}:00.000Z`, message: { content: 'go' } })
  expect(parseSession(ID1, [at('/r', '0'), at('/r/.claude/worktrees/x', '1')].join('\n'))).toMatchObject({ cwd: '/r', lastCwd: '/r/.claude/worktrees/x' })
  expect(parseSession(ID1, [at('/r', '0'), at('/r/.claude/worktrees/x', '1'), at('/r', '2')].join('\n'))).not.toHaveProperty('lastCwd')
})
