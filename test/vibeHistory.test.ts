import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { scanVibeHistory, vibeTerminalKey } from '../src/main/history/vibe'
import { resumeCommand, sessionCommand } from '../src/shared/resume'

test('reads unified Vibe sessions and associates only the matching terminal', async () => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'moderateset-vibe-')))
  try {
    const uuid = '11111111-2222-4333-8444-555555555555'
    const child = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'
    const pending = 'vibe:00000000-1111-4222-8333-444444444444'
    const start = '2026-12-01T10:00:00Z'
    for (const id of [uuid, child]) {
      const session = join(dir, 'unified', id)
      await mkdir(session, { recursive: true })
      await writeFile(join(session, 'meta.json'), JSON.stringify({
        session_id: id, title: 'Vibe history', start_time: start,
        environment: { working_directory: dir }, parent_session_id: id === child ? uuid : null,
      }))
    }
    await writeFile(join(dir, 'unified', uuid, 'listing-summary.json'), JSON.stringify({
      entry: { session: { id: uuid, preview: 'A sample prompt', updatedAt: Date.parse('2026-12-01T11:00:00Z') } },
    }))
    const pointers = join(dir, 'continue-pointers')
    await mkdir(pointers)
    const digest = createHash('sha256').update(`${vibeTerminalKey(pending)}\0${dir}`).digest('hex')
    await writeFile(join(pointers, digest), `${uuid}\n`)

    expect(await scanVibeHistory(dir, new Map([[pending, dir], ['vibe:other', dir]]))).toEqual([
      expect.objectContaining({
        provider: 'vibe', id: `vibe:${uuid}`, startedAs: pending, cwd: dir,
        firstPrompt: 'A sample prompt', aiTitle: 'Vibe history', lastActiveAt: '2026-12-01T11:00:00.000Z',
      }),
    ])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('launches and resumes Vibe interactively and quotes prompts', () => {
  expect(sessionCommand('vibe:id', true)).toBe('vibe --workdir .')
  expect(sessionCommand('vibe:id', true, "--let's start")).toBe("vibe --workdir . -- '--let'\\''s start'")
  expect(resumeCommand('/my folder', 'vibe:id')).toBe("cd '/my folder' && vibe --workdir . --resume 'id'")
})
