import { describe, expect, it } from 'vitest'
import { remapKey } from '../src/renderer/keys'

const key = (key: string, mods: Partial<Record<'shiftKey' | 'altKey' | 'metaKey' | 'ctrlKey', boolean>> = {}) => ({ key, shiftKey: false, altKey: false, metaKey: false, ctrlKey: false, ...mods })

describe('remapKey', () => {
  it('Option+←/→ move by word in shells', () => {
    expect(remapKey(key('ArrowLeft', { altKey: true }), 'shell')).toBe('\x1bb')
    expect(remapKey(key('ArrowRight', { altKey: true }), 'shell')).toBe('\x1bf')
  })
  it('leaves Option+arrows to xterm in Claude Code, and other combos everywhere', () => {
    expect(remapKey(key('ArrowLeft', { altKey: true }), 'claude')).toBeUndefined()
    expect(remapKey(key('ArrowLeft', { altKey: true, shiftKey: true }), 'shell')).toBeUndefined()
    expect(remapKey(key('ArrowLeft'), 'shell')).toBeUndefined()
    expect(remapKey(key('ArrowUp', { altKey: true }), 'shell')).toBeUndefined()
  })
  it('Shift+Enter is a newline in Claude Code only', () => {
    expect(remapKey(key('Enter', { shiftKey: true }), 'claude')).toBe('\x1b\r')
    expect(remapKey(key('Enter', { shiftKey: true }), 'shell')).toBeUndefined()
    expect(remapKey(key('Enter', { shiftKey: true, metaKey: true }), 'claude')).toBeUndefined()
  })
  it('Codex gets newline mapping and keeps its own Option+arrow sequences', () => {
    expect(remapKey(key('Enter', { shiftKey: true }), 'codex')).toBe('\x1b\r')
    expect(remapKey(key('ArrowLeft', { altKey: true }), 'codex')).toBeUndefined()
  })
})
