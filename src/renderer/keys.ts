type Key = Pick<KeyboardEvent, 'key' | 'shiftKey' | 'altKey' | 'metaKey' | 'ctrlKey'>

/** Bytes to send instead of xterm's own for a key, or undefined to leave it to xterm. */
export function remapKey(e: Key, claude: boolean): string | undefined {
  const only = (mod: 'shiftKey' | 'altKey') => e[mod] && !(['shiftKey', 'altKey', 'metaKey', 'ctrlKey'] as const).some((m) => m !== mod && e[m])
  // Shift+Enter inserts a newline in Claude Code instead of sending the prompt (same as its /terminal-setup).
  if (claude && e.key === 'Enter' && only('shiftKey')) return '\x1b\r'
  // Option+←/→ moves by word in shells, as in Terminal.app. xterm's own ESC[1;3D/C isn't bound in zsh or bash; Claude Code reads it fine.
  if (!claude && only('altKey')) return ({ ArrowLeft: '\x1bb', ArrowRight: '\x1bf' } as Record<string, string>)[e.key]
}
