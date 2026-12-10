// Pure helpers for terminal text: URL detection and OSC 52 clipboard payloads.
import type { Provider } from '../shared/types'

export function isAttentionNotification(provider: Provider, payload: string): boolean {
  if (provider === 'claude') return payload === 'moderateset:waiting'
  // Codex is launched with only attention events enabled. OSC 9;4 is taskbar progress.
  return provider === 'codex' && !!payload.trim() && !/^4(?:;|$)/.test(payload)
}

const URL_RE = /https?:\/\/[^\s"'<>`]+[^\s"'<>`.,;:!?)\]}]/g

export interface UrlRange {
  url: string
  /** 1-based cells, as xterm's link API wants them. */
  start: { x: number; y: number }
  end: { x: number; y: number }
}

/**
 * URLs in one logical line: `rows` are its buffer rows (a long line wraps over several), each `cols` cells wide,
 * the first at 1-based row `firstRow`.
 * ponytail: offsets assume one cell per character; a wide character (emoji, CJK) before a URL on the same line shifts its range.
 */
export function findUrls(rows: string[], cols: number, firstRow: number): UrlRange[] {
  const text = rows.map((r) => r.padEnd(cols)).join('')
  const at = (i: number) => ({ x: (i % cols) + 1, y: firstRow + Math.floor(i / cols) })
  return [...text.matchAll(URL_RE)].map((m) => ({ url: m[0], start: at(m.index), end: at(m.index + m[0].length - 1) }))
}

/** Text an OSC 52 sequence (`<target>;<base64>`) puts on the clipboard. Undefined for a read request ("?") or bad data. */
export function decodeOsc52(data: string): string | undefined {
  const b64 = data.slice(data.indexOf(';') + 1)
  if (!b64 || b64 === '?') return undefined
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)))
  } catch {
    return undefined
  }
}
