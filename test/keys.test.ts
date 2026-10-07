import { describe, expect, it } from 'vitest'
import { remapKey } from '../src/renderer/keys'

const key = (key: string, mods: Partial<Record<'shiftKey' | 'altKey' | 'metaKey' | 'ctrlKey', boolean>> = {}) => ({ key, shiftKey: false, altKey: false, metaKey: false, ctrlKey: false, ...mods })

describe('remapKey', () => {
  it('Option+←/→ move by word in shells', () => {
    expect(remapKey(key('ArrowLeft', { altKey: true }), false)).toBe('\x1bb')
    expect(remapKey(key('ArrowRight', { altKey: true }), false)).toBe('\x1bf')
  })
  it('leaves Option+arrows to xterm in Claude Code, and other combos everywhere', () => {
    expect(remapKey(key('ArrowLeft', { altKey: true }), true)).toBeUndefined()
    expect(remapKey(key('ArrowLeft', { altKey: true, shiftKey: true }), false)).toBeUndefined()
    expect(remapKey(key('ArrowLeft'), false)).toBeUndefined()
    expect(remapKey(key('ArrowUp', { altKey: true }), false)).toBeUndefined()
  })
  it('Shift+Enter is a newline in Claude Code only', () => {
    expect(remapKey(key('Enter', { shiftKey: true }), true)).toBe('\x1b\r')
    expect(remapKey(key('Enter', { shiftKey: true }), false)).toBeUndefined()
    expect(remapKey(key('Enter', { shiftKey: true, metaKey: true }), true)).toBeUndefined()
  })
})
