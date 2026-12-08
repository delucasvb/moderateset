import type { Provider } from '../shared/types'

type Key = Pick<KeyboardEvent, 'key' | 'shiftKey' | 'altKey' | 'metaKey' | 'ctrlKey'>

/** Bytes to send instead of xterm's own for a key, or undefined to leave it to xterm. */
export function remapKey(e: Key, provider: Provider | 'shell'): string | undefined {
  const only = (mod: 'shiftKey' | 'altKey') => e[mod] && !(['shiftKey', 'altKey', 'metaKey', 'ctrlKey'] as const).some((m) => m !== mod && e[m])
  // Shift+Enter sends Alt+Enter (newline) in both agents instead of sending the prompt.
  if (provider !== 'shell' && e.key === 'Enter' && only('shiftKey')) return '\x1b\r'
  // Option+←/→ moves by word in shells, as in Terminal.app. xterm's own ESC[1;3D/C isn't bound in zsh or bash; Claude Code reads it fine.
  if (provider === 'shell' && only('altKey')) return ({ ArrowLeft: '\x1bb', ArrowRight: '\x1bf' } as Record<string, string>)[e.key]
}

/** Linux: keys the app menu owns (Ctrl+Shift+letter or symbol, Ctrl+Shift+Alt+…, Ctrl+Shift+PageUp/Down, Ctrl+`). xterm must skip them, or it cancels them before the menu sees them. Ctrl+_, Ctrl+@ and Ctrl+^ stay with the terminal. */
export const isLinuxMenuKey = (e: Key) =>
  e.ctrlKey && (e.key === '`' || (e.shiftKey && (e.altKey || e.key === 'PageUp' || e.key === 'PageDown' || (e.key.length === 1 && e.key !== '_' && e.key !== '@' && e.key !== '^'))))
