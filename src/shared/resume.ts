/** Single-quote for POSIX shells: 'it'\''s' */
export const shellQuote = (s: string): string => `'${s.replaceAll("'", `'\\''`)}'`

export const resumeCommand = (cwd: string, id: string): string =>
  `cd ${shellQuote(cwd)} && claude --resume ${id}`
