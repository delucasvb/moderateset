// Slash commands for prompt autocomplete. Read-only: never writes anywhere.
import { readdir, readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import type { SlashCommand } from '../shared/types'

// ponytail: fixed list of Claude Code built-ins (seen in its /help); new ones still work, they just aren't suggested.
const BUILT_IN = [
  'add-dir', 'agents', 'branch', 'btw', 'bug', 'clear', 'compact', 'config', 'context', 'copy', 'cost', 'doctor',
  'effort', 'exit', 'export', 'fast', 'feedback', 'fork', 'help', 'hooks', 'init', 'keybindings', 'login', 'logout',
  'mcp', 'memory', 'model', 'permissions', 'pr-comments', 'release-notes', 'resume', 'review', 'security-review',
  'status', 'terminal-setup', 'todos', 'upgrade', 'vim',
]

/** The `description:` line of a Markdown file's frontmatter, if any. */
async function description(file: string): Promise<string | undefined> {
  const head = (await readFile(file, 'utf8').catch(() => '')).slice(0, 4000)
  const m = /^---\n[\s\S]*?^description:\s*(.+)$[\s\S]*?^---/m.exec(head)
  return m?.[1].trim().replace(/^["']|["']$/g, '')
}

/** `*.md` files in dir and one level of subfolders. Each is a command named after the file. */
async function commandFiles(dir: string, source: SlashCommand['source']): Promise<SlashCommand[]> {
  const out: SlashCommand[] = []
  for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    if (e.isFile() && e.name.endsWith('.md')) out.push({ name: basename(e.name, '.md'), description: await description(join(dir, e.name)), source })
    else if (e.isDirectory())
      for (const f of await readdir(join(dir, e.name)).catch(() => []))
        if (f.endsWith('.md')) out.push({ name: basename(f, '.md'), description: await description(join(dir, e.name, f)), source })
  }
  return out
}

/** Skills: `<dir>/<name>/SKILL.md`, invoked as /<name>. */
async function skills(dir: string): Promise<SlashCommand[]> {
  const out: SlashCommand[] = []
  for (const e of await readdir(dir, { withFileTypes: true }).catch(() => []))
    if (e.isDirectory()) {
      const file = join(dir, e.name, 'SKILL.md')
      const text = await readFile(file, 'utf8').catch(() => undefined)
      if (text !== undefined) out.push({ name: e.name, description: await description(file), source: 'skill' })
    }
  return out
}

/** Built-ins, then your own commands and skills, then the folder's. Later sources win on equal names. */
export async function listSlashCommands(folder?: string): Promise<SlashCommand[]> {
  const home = join(homedir(), '.claude')
  const found = [
    ...BUILT_IN.map((name): SlashCommand => ({ name, source: 'built-in' })),
    ...(await commandFiles(join(home, 'commands'), 'user')),
    ...(await skills(join(home, 'skills'))),
    ...(folder ? await commandFiles(join(folder, '.claude', 'commands'), 'project') : []),
    ...(folder ? await skills(join(folder, '.claude', 'skills')) : []),
  ]
  const byName = new Map(found.map((c) => [c.name, c]))
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name))
}
