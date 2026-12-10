import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { carryMeta, cleanPatch, cleanSettings, continuations, latestOf, patchSettings, loadMeta, merge, saveMeta } from '../src/main/store'
import type { HistoryInfo } from '../src/shared/types'

let dir: string
beforeEach(() => {
  mkdirSync(join(import.meta.dirname, '.tmp'), { recursive: true })
  dir = mkdtempSync(join(import.meta.dirname, '.tmp/store-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

test('missing file loads as empty', async () => {
  expect(await loadMeta(join(dir, 'sessions.json'))).toEqual({})
})

test('save is atomic and round-trips; creates the folder', async () => {
  const file = join(dir, 'sub', 'sessions.json')
  await saveMeta(file, { a: { name: 'A', pinned: true } })
  expect(await loadMeta(file)).toEqual({ a: { name: 'A', pinned: true } })
  expect(readdirSync(join(dir, 'sub'))).toEqual(['sessions.json']) // no temp file left
})

test('corrupt file is moved aside, not deleted', async () => {
  const file = join(dir, 'sessions.json')
  writeFileSync(file, '{"sessions": {"a": ')
  expect(await loadMeta(file)).toEqual({})
  expect(existsSync(file)).toBe(false)
  const backup = readdirSync(dir).find((f) => f.startsWith('sessions.json.corrupt-'))!
  expect(readFileSync(join(dir, backup), 'utf8')).toBe('{"sessions": {"a": ')
})

test('cleanPatch keeps only known, well-typed fields', () => {
  expect(cleanPatch({ name: 'x', status: 'Done', pinned: 'yes', order: 2, evil: 1, cwd: '/' })).toEqual({ name: 'x', status: 'Done', order: 2 })
  expect(cleanPatch({ status: 'Bogus' })).toEqual({})
  expect(cleanPatch(null)).toEqual({})
})

const h = (id: string, createdAt: string): HistoryInfo => ({
  id, provider: 'claude', cwd: `/r/${id}`, firstPrompt: id, createdAt, lastActiveAt: createdAt, messageCount: 1,
})

test('merge: defaults, history missing, cwd check', () => {
  const [s, gone] = merge([h('a', '2026-01-01')], { gone: { name: 'Old' } }, (p) => p === '/r/a')
  expect(s).toMatchObject({ id: 'a', status: 'Parked', pinned: false, name: '', historyMissing: false, cwdExists: true })
  expect(gone).toMatchObject({ id: 'gone', name: 'Old', historyMissing: true, cwdExists: false })
})

test('load drops unknown fields from a hand-edited file', async () => {
  const file = join(dir, 'sessions.json')
  writeFileSync(file, JSON.stringify({ sessions: { gone: { name: 'Old', cwd: '/evil' } } }))
  expect(await loadMeta(file)).toEqual({ gone: { name: 'Old' } })
})

test('merge: history facts win over stored fields with the same name', () => {
  const [s] = merge([h('a', '2026-01-01')], { a: { cwd: '/evil' } as never }, () => true)
  expect(s.cwd).toBe('/r/a')
})

test('merge order: pinned first; unordered (newest first) above ordered', () => {
  const history = [h('old', '2026-01-01'), h('new', '2026-03-01'), h('mid', '2026-02-01'), h('p', '2025-01-01'), h('o1', '2026-05-01'), h('o2', '2026-05-02')]
  const meta = { p: { pinned: true }, o1: { order: 1 }, o2: { order: 0 } }
  expect(merge(history, meta, () => true).map((s) => s.id)).toEqual(['p', 'new', 'mid', 'old', 'o2', 'o1'])
})

const DEF = { historyDir: '/h/.claude/projects', codexHistoryDir: '/h/.codex/sessions', codexCommand: 'codex', defaultProvider: 'claude' as const, metaFile: '/data/sessions.json', terminalFont: 'Menlo', terminalFontSize: 13, hideDone: false, askDoneOnClose: true, quickStarts: [], openTabs: [], sealedByDefault: true }

test('cleanSettings: keeps valid values, falls back on bad ones', () => {
  expect(cleanSettings({ historyDir: '/x/', terminalFontSize: 15.4, hideDone: true, junk: 1 }, DEF, '/h/.claude')).toEqual({ ...DEF, historyDir: '/x', terminalFontSize: 15, hideDone: true })
  expect(cleanSettings({ historyDir: 'relative', metaFile: '/a/notjson.txt', terminalFontSize: 99, terminalFont: '  ' }, DEF, '/h/.claude')).toEqual(DEF)
})

test('cleanSettings: metadata file may never live in Claude Code\'s folder', () => {
  expect(cleanSettings({ metaFile: '/h/.claude/sessions.json' }, DEF, '/h/.claude').metaFile).toBe(DEF.metaFile)
  expect(cleanSettings({ metaFile: '/h/other/../.claude/x/sessions.json' }, DEF, '/h/.claude').metaFile).toBe(DEF.metaFile)
  expect(cleanSettings({ metaFile: '/h/.claudette/sessions.json' }, DEF, '/h/.claude').metaFile).toBe('/h/.claudette/sessions.json')
})

test('merge: new sessions show until their history arrives', () => {
  const n = { id: 'n1', provider: 'claude' as const, cwd: '/r/n1', createdAt: '2026-09-01' }
  const [s] = merge([], { n1: { status: 'In Progress' } }, () => true, [n])
  expect(s).toMatchObject({ id: 'n1', isNew: true, historyMissing: false, status: 'In Progress', lastActiveAt: '2026-09-01' })
  const merged = merge([h('n1', '2026-09-01')], { n1: { status: 'In Progress' } }, () => true, [n])
  expect(merged).toHaveLength(1)
  expect(merged[0]).toMatchObject({ id: 'n1', firstPrompt: 'n1', status: 'In Progress' })
  expect(merged[0].isNew).toBeUndefined()
})

test('cleanSettings: quick starts keep valid entries only', () => {
  const qs = cleanSettings(
    { quickStarts: [{ id: 'a', name: 'Morning', prompt: '/morning', folder: '~/notes' }, { name: 'bad', folder: 'relative' }, 'junk', { id: 'b', prompt: '', folder: '/repo' }], askDoneOnClose: false },
    DEF,
    '/h/.claude',
  )
  expect(qs.quickStarts).toEqual([
    { id: 'a', name: 'Morning', prompt: '/morning', folder: '~/notes' },
    { id: 'b', name: '/repo', prompt: '', folder: '/repo' }, // nameless: named after its folder
  ])
  expect(qs.askDoneOnClose).toBe(false)
})

test('Codex quick starts keep explicit launch choices; old and Claude presets keep their defaults', () => {
  const quickStarts = [
    { id: 'a', name: 'Selected', folder: '/repo', prompt: 'hello', provider: 'codex', codex: { model: ' chosen-model ', effort: 'high', extra: 'ignored' } },
    { id: 'b', name: 'Default', folder: '/repo', prompt: '', provider: 'codex' },
    { id: 'c', name: 'Claude', folder: '/repo', prompt: '', codex: { model: 'ignored', effort: 'high' } },
  ]
  const settings = cleanSettings({ quickStarts }, DEF, '/h/.claude')
  expect(settings.quickStarts[0].codex).toEqual({ model: 'chosen-model', effort: 'high' })
  expect(settings.quickStarts[1]).not.toHaveProperty('codex')
  expect(settings.quickStarts[2]).not.toHaveProperty('codex')
  expect(cleanSettings(JSON.parse(JSON.stringify(settings)), DEF, '/h/.claude').quickStarts).toEqual(settings.quickStarts)
})

test('cleanSettings: open tabs keep valid entries, with sane shell counts', () => {
  const s = cleanSettings(
    { openTabs: [{ id: 'a', claude: true, shells: 2, panelOpen: false, group: 1, active: true }, { id: 'b', shells: 99.7, group: 7 }, { claude: true }, 'junk', { id: 'c', shells: -3, claude: 'yes' }], activeTab: 'a' },
    DEF,
    '/h/.claude',
  )
  expect(s.openTabs).toEqual([
    { id: 'a', claude: true, shells: 2, panelOpen: false, group: 1, active: true },
    { id: 'b', claude: false, shells: 20, panelOpen: true, group: 0, active: false },
    { id: 'c', claude: false, shells: 0, panelOpen: true, group: 0, active: false },
  ])
  expect(s.activeTab).toBe('a')
  expect(cleanSettings({ openTabs: 'nope', activeTab: 3 }, DEF, '/h/.claude')).toMatchObject({ openTabs: [], activeTab: undefined })
})

test('patchSettings: a change from the dialog never touches the open tabs', () => {
  const cur = { ...DEF, openTabs: [{ id: 'a', claude: true, shells: 1, panelOpen: true, group: 0, active: true }], activeTab: 'a' }
  const next = patchSettings(cur, { hideDone: true, openTabs: [], activeTab: 'x' }, DEF, '/h/.claude')
  expect(next).toEqual({ ...cur, hideDone: true })
})

test('snitcher settings: kept by main, cleaned on load', () => {
  const cur = { ...DEF, snitcherDir: '/repo/snitcher', snitcherCheckedAt: '2026-11-26T10:00:00Z', snitcherInstalled: 'abc', snitcherToken: 'enc', snitcherTokenSavedAt: '2026-11-26T10:00:00Z' }
  expect(patchSettings(cur, { snitcherDir: '/evil', snitcherInstalled: 'x', snitcherToken: 'plain', snitcherTokenSavedAt: 'x', sealedByDefault: false }, DEF, '/h/.claude')).toEqual({ ...cur, sealedByDefault: false })
  expect(cleanSettings({ snitcherDir: null }, DEF, '/h/.claude').snitcherDir).toBeNull() // skipped
  expect(cleanSettings({ snitcherDir: 'relative' }, DEF, '/h/.claude')).not.toHaveProperty('snitcherDir') // asked again
  expect(cleanSettings({ quickStarts: [{ id: 'a', folder: '/r', sealed: false }, { id: 'b', folder: '/r', sealed: 'no' }] }, DEF, '/h/.claude').quickStarts.map((q) => q.sealed)).toEqual([false, undefined])
  expect(cleanPatch({ sealed: true })).toEqual({ sealed: true })
  expect(cleanPatch({ sealed: 'yes' })).toEqual({})
})

test('continuations: only to sessions in history; latestOf follows the chain and stops at a cycle', () => {
  const history = [{ ...h('a', '2026-10-01'), continuedIn: 'b' }, { ...h('b', '2026-10-01'), continuedIn: 'c' }, h('c', '2026-10-01'), { ...h('x', '2026-10-01'), continuedIn: 'gone' }]
  const next = continuations(history)
  expect([...next]).toEqual([['a', 'b'], ['b', 'c']])
  expect(latestOf('a', next)).toBe('c')
  expect(latestOf('x', next)).toBe('x')
  expect(latestOf('p', new Map([['p', 'q'], ['q', 'p']]))).toBe('q')
})

test('merge: a continued session shows as its newest one, which lists the older ids', () => {
  const history = [{ ...h('old', '2026-10-01'), continuedIn: 'mid' }, { ...h('mid', '2026-10-01'), continuedIn: 'new' }, h('new', '2026-10-01'), h('other', '2026-09-01')]
  const list = merge(history, { old: { status: 'In Progress' } }, () => true)
  expect(list.map((s) => s.id)).toEqual(['new', 'other']) // no "history missing" row for old either
  expect(list[0].continuedFrom?.sort()).toEqual(['mid', 'old'])
  expect(list[1]).not.toHaveProperty('continuedFrom')
})

test('carryMeta: labels move to the newest session; what it already has wins', () => {
  const next = new Map([['old', 'mid'], ['mid', 'new']])
  const meta: Record<string, object> = { old: { name: 'Pulse', status: 'In Progress', pinned: true, notes: 'n' }, new: { status: 'Done' } }
  expect(carryMeta(meta, next)).toBe(true)
  expect(meta).toEqual({ new: { name: 'Pulse', status: 'Done', pinned: true, notes: 'n' } })
  expect(carryMeta(meta, next)).toBe(false)
})

test('Codex settings migrate old files, validate inputs, and retain command prefixes', () => {
  expect(cleanSettings({}, DEF, '/h/.claude')).toEqual(DEF)
  expect(cleanSettings({ defaultProvider: 'codex', codexCommand: '  caveman codex  ', codexHistoryDir: '/custom/sessions/' }, DEF, '/h/.claude'))
    .toMatchObject({ defaultProvider: 'codex', codexCommand: 'caveman codex', codexHistoryDir: '/custom/sessions' })
  expect(cleanSettings({ defaultProvider: 'unknown', codexCommand: '\n', codexHistoryDir: 'relative' }, DEF, '/h/.claude')).toEqual(DEF)
  expect(cleanSettings({ codexCommand: 'codex\necho bad' }, DEF, '/h/.claude').codexCommand).toBe('codex')
  for (const metaFile of ['/h/.codex/sessions.json', '/custom/history/sessions.json'])
    expect(cleanSettings({ metaFile, codexHistoryDir: '/custom/history' }, DEF, '/h/.claude').metaFile).toBe(DEF.metaFile)
  expect(cleanSettings({ quickStarts: [{ id: 'c', name: 'Codex', folder: '/repo', prompt: '', provider: 'codex' }] }, DEF, '/h/.claude').quickStarts[0].provider).toBe('codex')
})

test('Vibe can be the default or a quick start and keeps its history read-only', () => {
  const settings = cleanSettings({
    defaultProvider: 'vibe', metaFile: '/h/.vibe/logs/session/sessions.json',
    quickStarts: [{ id: 'm', name: 'Vibe', provider: 'vibe', folder: '/repo', prompt: '', sealed: true }],
  }, DEF, '/h/.claude')
  expect(settings).toMatchObject({
    defaultProvider: 'vibe', metaFile: DEF.metaFile,
    quickStarts: [{ id: 'm', provider: 'vibe', sealed: false }],
  })
})

test('Codex id handoff preserves metadata and tab aliases without duplicating the new session', () => {
  const startedAs = 'codex:temporary'
  const info: HistoryInfo = { ...h('codex:real', '2026-10-01'), provider: 'codex', startedAs }
  const meta = { [startedAs]: { name: 'My task', notes: 'Keep me' } }
  const next = continuations([info])
  expect(latestOf(startedAs, next)).toBe(info.id)
  expect(carryMeta(meta, next)).toBe(true)
  const list = merge([info], meta, () => true, [{ id: startedAs, provider: 'codex', cwd: '/repo', createdAt: info.createdAt }])
  expect(list).toHaveLength(1)
  expect(list[0]).toMatchObject({ id: info.id, provider: 'codex', name: 'My task', notes: 'Keep me', continuedFrom: [startedAs] })
  expect(merge([], meta, () => true)[0]).toMatchObject({ provider: 'codex', historyMissing: true, notes: 'Keep me' })
})
