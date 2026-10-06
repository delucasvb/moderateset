import { join } from 'node:path'
import { expect, test } from 'vitest'
import { listSlashCommands } from '../src/main/commands'

test('slash commands: built-ins plus the folder’s commands (one subfolder deep) and skills', async () => {
  const all = await listSlashCommands(join(import.meta.dirname, 'fixtures/project'))
  const pick = (n: string) => all.find((c) => c.name === n)
  expect(pick('help')).toMatchObject({ source: 'built-in' })
  expect(pick('deploy')).toEqual({ name: 'deploy', description: 'Deploy the current branch', source: 'project' })
  expect(pick('rotate-keys')).toEqual({ name: 'rotate-keys', description: undefined, source: 'project' })
  expect(pick('tidy')).toEqual({ name: 'tidy', description: 'Tidy up imports', source: 'skill' })
  expect(all.map((c) => c.name)).toEqual([...all.map((c) => c.name)].sort((a, b) => a.localeCompare(b)))
})
