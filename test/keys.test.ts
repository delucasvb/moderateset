import { describe, expect, it } from 'vitest'
import { isLinuxMenuKey, remapKey } from '../src/renderer/keys'
import { linuxAccelerator } from '../src/main/platform'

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

describe('Linux shortcuts', () => {
  it('turn ⌘ into Ctrl+Shift, once', () => {
    expect(linuxAccelerator('Cmd+N')).toBe('Ctrl+Shift+N')
    expect(linuxAccelerator('Cmd+Shift+]')).toBe('Ctrl+Shift+]')
    expect(linuxAccelerator('Cmd+Alt+Left')).toBe('Ctrl+Shift+Alt+Left')
    expect(linuxAccelerator('Alt+Cmd+3')).toBe('Alt+Ctrl+Shift+3')
  })
  it('leave Ctrl+Shift and Ctrl+` to the menu, plain Ctrl to the terminal', () => {
    expect(isLinuxMenuKey(key('T', { ctrlKey: true, shiftKey: true }))).toBe(true)
    expect(isLinuxMenuKey(key('`', { ctrlKey: true }))).toBe(true)
    expect(isLinuxMenuKey(key('c', { ctrlKey: true }))).toBe(false)
    expect(isLinuxMenuKey(key('T', { shiftKey: true }))).toBe(false)
    expect(isLinuxMenuKey(key('PageUp', { ctrlKey: true, shiftKey: true }))).toBe(true)
    expect(isLinuxMenuKey(key('3', { ctrlKey: true, shiftKey: true, altKey: true }))).toBe(true)
    expect(isLinuxMenuKey(key('_', { ctrlKey: true, shiftKey: true }))).toBe(false)
    expect(isLinuxMenuKey(key('@', { ctrlKey: true, shiftKey: true }))).toBe(false)
    expect(isLinuxMenuKey(key('^', { ctrlKey: true, shiftKey: true }))).toBe(false)
    expect(isLinuxMenuKey(key('ArrowLeft', { ctrlKey: true, shiftKey: true }))).toBe(false)
  })
})
