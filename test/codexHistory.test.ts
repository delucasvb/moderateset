import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, expect, test, vi } from 'vitest'
import { parseCodexSession, parseCodexTranscript, readCodexTranscript, scanCodexHistory, watchCodexHistory } from '../src/main/history/codex'
import type { HistoryCache } from '../src/main/history'
import { continuations, latestOf, merge } from '../src/main/store'
import { sessionCommand } from '../src/shared/resume'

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

/** Codex databases in the Codex home, or (sealed) in its snitcher subfolder, in WAL mode as Codex keeps them. */
function sqliteHistory(sealed = false) {
  mkdirSync(join(import.meta.dirname, '.tmp'), { recursive: true })
  tmp = mkdtempSync(join(import.meta.dirname, '.tmp/codex-db-'))
  const dir = join(tmp, 'sessions')
  const dbDir = sealed ? join(tmp, 'snitcher') : tmp
  mkdirSync(dbDir, { recursive: true })
  const state = new DatabaseSync(join(dbDir, 'state_5.sqlite'))
  const history = new DatabaseSync(join(dbDir, 'thread_history_1.sqlite'))
  if (sealed) for (const db of [state, history]) db.exec('PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0')
  state.exec(`CREATE TABLE threads (
    id TEXT PRIMARY KEY, history_mode TEXT, source TEXT, cwd TEXT, first_user_message TEXT,
    title TEXT, name TEXT, git_branch TEXT, created_at INTEGER, updated_at INTEGER,
    created_at_ms INTEGER, updated_at_ms INTEGER, originator TEXT
  )`)
  history.exec(`CREATE TABLE thread_items (
    thread_id TEXT, item_type TEXT, item_json TEXT, created_at_ms INTEGER, rollout_ordinal INTEGER
  )`)
  const addThread = (id = ID, source = 'cli', firstPrompt = 'A real prompt\nwith newlines') => state.prepare(`
    INSERT INTO threads (id, history_mode, source, cwd, first_user_message, title, git_branch, created_at, updated_at)
    VALUES (?, 'paginated', ?, '/Users/alex/repos/demo', ?, 'Database title', 'feat/sqlite', 1792573200, 1792573210)
  `).run(id.slice(6), source, firstPrompt)
  const addItem = (ordinal: number, item: object, id = ID) => history.prepare('INSERT INTO thread_items VALUES (?, ?, ?, ?, ?)')
    .run(id.slice(6), (item as { type: string }).type, JSON.stringify(item), 1792573200000 + ordinal * 1000, ordinal)
  return { dir, dbDir, state, history, addThread, addItem, close: () => { history.close(); state.close() } }
}

test('sealed Codex databases are read from a copy: uncheckpointed WAL data shows, later changes too, the originals stay untouched', async () => {
  const db = sqliteHistory(true)
  try {
    db.addThread()
    db.addItem(1, { type: 'agentMessage', text: 'Sealed reply' })
    expect(existsSync(join(db.dbDir, 'state_5.sqlite-wal'))).toBe(true)
    const before = readdirSync(db.dbDir).sort()
    const cache: HistoryCache = new Map()
    expect(await scanCodexHistory(db.dir, cache)).toMatchObject([{ id: ID, messageCount: 1, firstPrompt: 'A real prompt with newlines' }])
    expect((await readCodexTranscript(db.dir, ID)).map((e) => e.text)).toEqual(['Sealed reply'])
    db.addItem(2, { type: 'agentMessage', text: 'Second sealed reply' })
    expect((await scanCodexHistory(db.dir, cache))[0]).toMatchObject({ messageCount: 2 })
    expect(readdirSync(db.dbDir).sort()).toEqual(before) // no -shm or other file of ours next to the VM's
  } finally { db.close() }
})

test('paginated SQLite sessions survive removed rollouts, keep metadata and supply ordered conversation text', async () => {
  const db = sqliteHistory()
  try {
    db.addThread()
    db.addItem(3, { type: 'agentMessage', text: 'The answer\nwith newlines' })
    db.addItem(1, { type: 'userMessage', content: [{ type: 'text', text: 'A real prompt\nwith newlines' }, { type: 'image', url: 'ignored' }, null] })
    db.addItem(2, { type: 'commandExecution', command: 'ignored' })
    db.addItem(4, { type: 'reasoning', text: 'ignored' })
    const sessions = await scanCodexHistory(db.dir)
    expect(sessions).toEqual([{
      id: ID, provider: 'codex', cwd: '/Users/alex/repos/demo', firstPrompt: 'A real prompt with newlines',
      aiTitle: 'Database title', gitBranch: 'feat/sqlite', createdAt: '2026-10-21T09:00:00.000Z',
      lastActiveAt: '2026-10-21T09:00:10.000Z', messageCount: 2,
    }])
    expect(merge(sessions, { [ID]: { name: 'My label', status: 'In Progress', pinned: true } }, () => true)[0])
      .toMatchObject({ name: 'My label', status: 'In Progress', pinned: true, historyMissing: false })
    expect(await readCodexTranscript(db.dir, ID)).toEqual([
      { role: 'user', text: 'A real prompt\nwith newlines', timestamp: '2026-10-21T09:00:01.000Z' },
      { role: 'assistant', text: 'The answer\nwith newlines', timestamp: '2026-10-21T09:00:03.000Z' },
    ])
    expect(await readCodexTranscript(db.dir, '../../etc/passwd')).toEqual([])
  } finally { db.close() }
})

test('SQLite wins over a stale rollout and changes are visible without restarting or clearing the cache', async () => {
  const db = sqliteHistory()
  try {
    mkdirSync(db.dir)
    writeFileSync(join(db.dir, `rollout-date-${ID.slice(6)}.jsonl`), TEXT)
    db.addThread()
    const cache: HistoryCache = new Map()
    expect((await scanCodexHistory(db.dir, cache))).toHaveLength(1)
    expect((await scanCodexHistory(db.dir, cache))[0]).toMatchObject({ firstPrompt: 'A real prompt with newlines', messageCount: 0 })
    expect(await readCodexTranscript(db.dir, ID)).toEqual([])
    db.addItem(1, { type: 'agentMessage', text: 'New database reply' })
    db.state.prepare('UPDATE threads SET updated_at_ms = ?, created_at_ms = ?, name = ?, git_branch = ? WHERE id = ?')
      .run(1792573210123, 1792573200123, 'Renamed in Codex', 'HEAD', ID.slice(6))
    expect((await scanCodexHistory(db.dir, cache))[0]).toMatchObject({
      messageCount: 1, aiTitle: 'Renamed in Codex', gitBranch: undefined,
      createdAt: '2026-10-21T09:00:00.123Z', lastActiveAt: '2026-10-21T09:00:10.123Z',
    })
    expect((await readCodexTranscript(db.dir, ID)).map((e) => e.text)).toEqual(['New database reply'])
  } finally { db.close() }
})

test('SQLite ignores subagents, empty external sessions and unsafe metadata; app launch ids still follow their session', async () => {
  const db = sqliteHistory()
  const appId = 'codex:66666666-6666-4666-8666-666666666666'
  try {
    db.addThread(ID, 'cli', '')
    db.state.prepare('UPDATE threads SET originator = ? WHERE id = ?').run(`moderateset-${appId.slice(6)}`, ID.slice(6))
    db.addThread('codex:11111111-1111-4111-8111-111111111111', '{"subagent":{"thread_spawn":{}}}')
    db.addThread('codex:22222222-2222-4222-8222-222222222222', 'subagent')
    db.addThread('codex:33333333-3333-4333-8333-333333333333', 'cli', '')
    db.addThread('codex:../../unsafe')
    db.addThread('codex:44444444-4444-4444-8444-444444444444')
    db.state.prepare('UPDATE threads SET cwd = ? WHERE id = ?').run('relative/path', '44444444-4444-4444-8444-444444444444')
    const sessions = await scanCodexHistory(db.dir)
    expect(sessions).toHaveLength(1)
    expect(sessions[0]).toMatchObject({ id: ID, firstPrompt: '', startedAs: appId })
    expect(merge(sessions, {}, () => true, [{ id: appId, provider: 'codex', cwd: '/x', createdAt: '2026-10-21' }]).map((s) => s.id)).toEqual([ID])
  } finally { db.close() }
})

test('a fork keeps its own resume id and cannot take over the original launch alias', async () => {
  const db = sqliteHistory()
  const fork = 'codex:77777777-7777-4777-8777-777777777777'
  const launch = 'codex:66666666-6666-4666-8666-666666666666'
  try {
    db.addThread()
    db.addThread(fork)
    db.state.prepare('UPDATE threads SET originator = ?').run(`moderateset-${launch.slice(6)}`)
    db.state.prepare('UPDATE threads SET created_at = created_at + 60 WHERE id = ?').run(fork.slice(6))
    const check = async () => {
      const history = await scanCodexHistory(db.dir)
      const next = continuations(history)
      expect(latestOf(launch, next)).toBe(ID)
      const sessions = merge(history, {}, () => true)
      expect(sessions.map((s) => s.id).sort()).toEqual([ID, fork])
      for (const id of [ID, fork]) {
        expect(sessionCommand(latestOf(id, next))).toBe(`codex --no-daemon resume '${id.slice(6)}'`)
      }
    }
    await check() // SQLite still has both rows after the rollouts are removed.

    mkdirSync(db.dir)
    const forkRollout = TEXT.replace(ID.slice(6), fork.slice(6))
      .replace('"payload":{', `"payload":{"forked_from_id":"${ID.slice(6)}",`)
    expect(parseCodexSession(fork, forkRollout)).toMatchObject({ forkedFrom: ID })
    expect(parseCodexSession(fork, forkRollout)?.startedAs).toBeUndefined()
    writeFileSync(join(db.dir, `rollout-date-${fork.slice(6)}.jsonl`), forkRollout)
    await check()
    expect((await scanCodexHistory(db.dir)).find((session) => session.id === fork)?.forkedFrom).toBe(ID)

    db.state.prepare('DELETE FROM threads WHERE id = ?').run(ID.slice(6))
    const history = await scanCodexHistory(db.dir)
    expect(merge(history, {}, () => true).map((s) => s.id)).toEqual([fork])
    expect(continuations(history).has(launch)).toBe(false)
  } finally { db.close() }
})

test('SQLite transcript skips malformed and nontext messages without dropping valid replies', async () => {
  const db = sqliteHistory()
  try {
    db.addThread()
    for (const raw of ['not json', 'null', '{"type":"agentMessage","text":1}', '{"type":"userMessage","content":[null,{}, {"type":"text","text":1}]}'])
      db.history.prepare('INSERT INTO thread_items VALUES (?, ?, ?, 0, 1)').run(ID.slice(6), 'agentMessage', raw)
    db.addItem(2, { type: 'agentMessage', text: 'Valid reply' })
    expect((await readCodexTranscript(db.dir, ID)).map((e) => e.text)).toEqual(['Valid reply'])
  } finally { db.close() }
})

test('older database schemas continue to use JSONL', async () => {
  const db = sqliteHistory()
  try {
    db.state.exec('DROP TABLE threads; CREATE TABLE threads (id TEXT)')
    mkdirSync(db.dir)
    writeFileSync(join(db.dir, `rollout-date-${ID.slice(6)}.jsonl`), TEXT)
    expect((await scanCodexHistory(db.dir)).map((s) => s.id)).toEqual([ID])
    expect(await readCodexTranscript(db.dir, ID)).toHaveLength(3)
  } finally { db.close() }
})

test('an unreadable SQLite history schema does not block the rollout list or transcript', async () => {
  const db = sqliteHistory()
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  try {
    db.addThread()
    db.history.exec('DROP TABLE thread_items')
    mkdirSync(db.dir)
    writeFileSync(join(db.dir, `rollout-date-${ID.slice(6)}.jsonl`), TEXT)
    expect((await scanCodexHistory(db.dir)).map((s) => s.id)).toEqual([ID])
    expect(await readCodexTranscript(db.dir, ID)).toHaveLength(3)
    expect(warn).toHaveBeenCalledTimes(2)
  } finally {
    warn.mockRestore()
    db.close()
  }
})

test('Codex watches database creation and WAL-only commits, including when the sessions folder is absent', async () => {
  mkdirSync(join(import.meta.dirname, '.tmp'), { recursive: true })
  tmp = mkdtempSync(join(import.meta.dirname, '.tmp/codex-watch-'))
  const changed = vi.fn()
  const stop = watchCodexHistory(join(tmp, 'sessions'), changed)
  let db: DatabaseSync | undefined
  try {
    await new Promise((r) => setTimeout(r, 100))
    db = new DatabaseSync(join(tmp, 'state_5.sqlite'))
    db.exec('PRAGMA journal_mode = WAL; CREATE TABLE test (value TEXT)')
    await vi.waitFor(() => expect(changed).toHaveBeenCalled(), { timeout: 3000 })
    changed.mockClear()
    db.exec("INSERT INTO test VALUES ('a new commit')")
    await vi.waitFor(() => expect(changed).toHaveBeenCalled(), { timeout: 3000 })
    stop()
    changed.mockClear()
    db.exec("INSERT INTO test VALUES ('after stopping')")
    await new Promise((r) => setTimeout(r, 1500))
    expect(changed).not.toHaveBeenCalled()
  } finally {
    stop()
    db?.close()
  }
}, 10000)
