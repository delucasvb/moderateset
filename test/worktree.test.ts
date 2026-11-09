import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, expect, test } from 'vitest'
import { shellFolder } from '../src/main/worktree'

const dir = realpathSync(mkdtempSync(join(tmpdir(), 'worktree-')))
afterAll(() => rmSync(dir, { recursive: true, force: true }))
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, stdio: 'ignore' })

test('shellFolder: the worktree root Claude Code moved into, never a subfolder or another repo', () => {
  const main = join(dir, 'main'), other = join(dir, 'other')
  for (const d of [main, other]) {
    mkdirSync(join(d, 'src'), { recursive: true })
    git(d, 'init', '-q')
    git(d, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'init')
  }
  const wt = join(main, '.claude/worktrees/fix')
  git(main, 'worktree', 'add', '-q', wt)
  mkdirSync(join(wt, 'src'))

  expect(shellFolder(main)).toBe(main)
  expect(shellFolder(main, wt)).toBe(wt)
  expect(shellFolder(main, join(wt, 'src'))).toBe(wt) // the worktree's root, not its subfolder
  expect(shellFolder(main, join(main, 'src'))).toBe(main) // a subfolder of the session's own checkout
  expect(shellFolder(wt, main)).toBe(main) // started in the worktree, back in the main checkout
  expect(shellFolder(main, other)).toBe(main) // another repo
  expect(shellFolder(main, join(main, '.claude/worktrees/gone'))).toBe(main) // removed worktree
})
