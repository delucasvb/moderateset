import type { TranscriptEntry } from '../shared/types'

export interface FindOptions {
  caseSensitive: boolean
  wholeWord: boolean
  regex: boolean
}

/** The query as a global RegExp; undefined for an empty query, 'invalid' for a broken regex. */
export function buildPattern(query: string, o: FindOptions): RegExp | undefined | 'invalid' {
  if (!query) return undefined
  let src = o.regex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  if (o.wholeWord) src = `\\b(?:${src})\\b`
  try {
    const re = new RegExp(src, o.caseSensitive ? 'g' : 'gi')
    return re.test('') ? 'invalid' : re // a pattern that matches nothing-at-all would match everywhere
  } catch {
    return 'invalid'
  }
}

export interface Hit {
  /** Index in the transcript. */
  index: number
  entry: TranscriptEntry
  matches: number
  /** Around the first match, on one line. */
  before: string
  match: string
  after: string
}

/** Messages that match, in transcript order, with a one-line snippet around the first match. */
export function findInTranscript(entries: TranscriptEntry[], re: RegExp): Hit[] {
  const hits: Hit[] = []
  entries.forEach((entry, index) => {
    const all = [...entry.text.matchAll(re)]
    if (!all.length) return
    const m = all[0]
    const flat = (s: string) => s.replace(/\s+/g, ' ')
    const start = Math.max(0, m.index - 50)
    hits.push({
      index,
      entry,
      matches: all.length,
      before: (start > 0 ? '…' : '') + flat(entry.text.slice(start, m.index)),
      match: flat(m[0]),
      after: flat(entry.text.slice(m.index + m[0].length, m.index + m[0].length + 120)),
    })
  })
  return hits
}

/** Text split into plain and matching parts, for highlighting. */
export function splitMatches(text: string, re: RegExp): { text: string; hit: boolean }[] {
  const parts: { text: string; hit: boolean }[] = []
  let at = 0
  for (const m of text.matchAll(re)) {
    if (m.index > at) parts.push({ text: text.slice(at, m.index), hit: false })
    parts.push({ text: m[0], hit: true })
    at = m.index + m[0].length
  }
  if (at < text.length) parts.push({ text: text.slice(at), hit: false })
  return parts
}
