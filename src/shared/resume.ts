/** Single-quote for POSIX shells: 'it'\''s' */
export const shellQuote = (s: string): string => `'${s.replaceAll("'", `'\\''`)}'`

/** The command prefix is trusted user configuration; prompt and id are always shell-quoted. */
export function sessionCommand(id: string, isNew = false, prompt?: string, codexCommand = 'codex'): string {
  const opening = prompt ? ` -- ${shellQuote(prompt)}` : ''
  // A shared daemon uses its own originator, losing the new terminal's history identity.
  if (id.startsWith('codex:')) return `${codexCommand} --no-daemon${isNew ? opening : ` resume ${shellQuote(id.slice(6))}`}`
  return `claude ${isNew ? '--session-id' : '--resume'} ${shellQuote(id)}${isNew ? opening : ''}`
}

export const resumeCommand = (cwd: string, id: string, codexCommand = 'codex'): string =>
  `cd ${shellQuote(cwd)} && ${sessionCommand(id, false, undefined, codexCommand)}`
