// Where a session's shells start: its folder, or the root of the git worktree Claude Code moved into.
import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

/** Nearest folder at or above `dir` with a `.git` (a folder in the main checkout, a file in a linked worktree). */
function repoRoot(dir: string): string | undefined {
  for (let d = dir; ; d = dirname(d)) {
    if (existsSync(join(d, '.git'))) return d
    if (dirname(d) === d) return
  }
}

/** The repo's shared .git folder, the same for all its worktrees. */
function commonDir(root: string): string | undefined {
  try {
    const git = join(root, '.git')
    if (statSync(git).isDirectory()) return git
    const m = /^gitdir:\s*(.+)$/m.exec(readFileSync(git, 'utf8'))
    if (!m) return
    const gitdir = resolve(root, m[1].trim())
    try {
      return resolve(gitdir, readFileSync(join(gitdir, 'commondir'), 'utf8').trim())
    } catch {
      return gitdir // a submodule: no shared folder
    }
  } catch {
    return
  }
}

/**
 * Shells start in the session's folder, unless Claude Code now works in another worktree of the same repo:
 * then in that worktree's root. Never in a subfolder Claude Code went into.
 */
export function shellFolder(cwd: string, lastCwd?: string): string {
  if (!lastCwd) return cwd
  const root = repoRoot(lastCwd), home = repoRoot(cwd)
  if (!root || !home || root === home) return cwd
  const common = commonDir(root)
  return common && common === commonDir(home) ? root : cwd
}
