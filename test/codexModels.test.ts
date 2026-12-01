import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, test } from 'vitest'
import { listCodexModels } from '../src/main/codexModels'
import { cleanCodexOptions } from '../src/shared/codex'

let dir: string | undefined
afterEach(() => dir && rmSync(dir, { recursive: true, force: true }))

test('empty choices leave model and effort to Codex; IPC and saved settings discard invalid fields', () => {
  for (const value of [undefined, null, [], {}, { model: '  ', effort: '' }, { model: 4, effort: 'unsupported' }, { model: 'x\n-c bad' }, { model: 'x\0bad' }, { model: 'a'.repeat(201) }])
    expect(cleanCodexOptions(value)).toBeUndefined()
  expect(cleanCodexOptions({ model: ' a-custom-model ', effort: 'ultra', other: true })).toEqual({ model: 'a-custom-model', effort: 'ultra' })
  expect(cleanCodexOptions({ effort: 'high' })).toEqual({ effort: 'high' })
})

test('model suggestions use the configured Codex home, visible models and supported efforts only', async () => {
  mkdirSync(join(import.meta.dirname, '.tmp'), { recursive: true })
  dir = mkdtempSync(join(import.meta.dirname, '.tmp/codex-models-'))
  const historyDir = join(dir, 'sessions')
  const cache = join(dir, 'models_cache.json')
  expect(await listCodexModels(historyDir)).toEqual([])
  writeFileSync(cache, JSON.stringify({ models: [
    { slug: 'chosen-model', display_name: 'Chosen model', visibility: 'list', supported_reasoning_levels: [{ effort: 'low' }, { effort: 'high' }, { effort: 'high' }, null, { effort: 'unsupported' }] },
    { slug: 'hidden-model', visibility: 'hide' },
    { slug: 'manual-model', visibility: 'list' },
    { slug: 'bad\nmodel', visibility: 'list' }, null, 123, {},
  ] }))
  expect(await listCodexModels(historyDir)).toEqual([
    { id: 'chosen-model', name: 'Chosen model', efforts: ['low', 'high'] },
    { id: 'manual-model', name: 'manual-model', efforts: [] },
  ])
  for (const text of ['not json', 'null', '{}', '{"models":{}}']) {
    writeFileSync(cache, text)
    expect(await listCodexModels(historyDir)).toEqual([])
  }
})
