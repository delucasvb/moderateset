import { describe, expect, it } from 'vitest'
import { decodeOsc52, findUrls } from '../src/renderer/termText'

describe('findUrls', () => {
  it('finds http(s) URLs and leaves out trailing punctuation', () => {
    const urls = findUrls(['see https://example.com/a?q=1. and (http://localhost:3000/x), done'], 80, 5).map((u) => u.url)
    expect(urls).toEqual(['https://example.com/a?q=1', 'http://localhost:3000/x'])
  })
  it('gives 1-based cell ranges', () => {
    expect(findUrls(['go https://a.b now'], 80, 3)).toEqual([{ url: 'https://a.b', start: { x: 4, y: 3 }, end: { x: 14, y: 3 } }])
  })
  it('joins a URL wrapped over several rows', () => {
    // 10 columns: "open https:" | "//a.b/cdef" | "gh end"
    const [u] = findUrls(['open https', '://a.b/cde', 'fgh end'], 10, 1)
    expect(u).toEqual({ url: 'https://a.b/cdefgh', start: { x: 6, y: 1 }, end: { x: 3, y: 3 } })
  })
  it('ignores other schemes', () => {
    expect(findUrls(['file:///etc/passwd ftp://x.y javascript:alert(1)'], 80, 1)).toEqual([])
  })
})

describe('decodeOsc52', () => {
  const b64 = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s)))
  it('decodes the clipboard text, including UTF-8', () => {
    expect(decodeOsc52(`c;${b64('hello')}`)).toBe('hello')
    expect(decodeOsc52(`;${b64('café → ✓')}`)).toBe('café → ✓')
  })
  it('refuses clipboard reads and bad data', () => {
    expect(decodeOsc52('c;?')).toBeUndefined()
    expect(decodeOsc52('c;')).toBeUndefined()
    expect(decodeOsc52('c;not base64!')).toBeUndefined()
    expect(decodeOsc52(`c;${btoa('\xff\xfe')}`)).toBeUndefined() // not UTF-8
  })
})
