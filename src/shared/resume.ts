/** Single-quote for POSIX shells: 'it'\''s' */
export const shellQuote = (s: string): string => `'${s.replaceAll("'", `'\\''`)}'`

/** snitcher's launcher for Claude Code; install.sh always links it here. */
export const SNITCHER_CLAUDE = '~/.local/bin/snitcher-claude'

export const resumeCommand = (cwd: string, id: string, sealed = false): string =>
  `cd ${shellQuote(cwd)} && ${sealed ? SNITCHER_CLAUDE : 'claude'} --resume ${id}`
