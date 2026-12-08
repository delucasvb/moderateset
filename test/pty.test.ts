import { expect, test } from 'vitest'
import { isIdleShell } from '../src/main/pty'

test('isIdleShell: a shell at its prompt is idle, a command in front is not', () => {
  expect(isIdleShell('zsh', '/bin/zsh')).toBe(true)
  expect(isIdleShell('-zsh', '/bin/zsh')).toBe(true) // login shell
  expect(isIdleShell('/usr/bin/zsh', '/usr/bin/zsh')).toBe(true) // Linux: full path
  expect(isIdleShell('/usr/bin/npm', '/usr/bin/zsh')).toBe(false)
  expect(isIdleShell('bash', '/opt/homebrew/bin/fish')).toBe(true) // a shell started from the user's shell
  expect(isIdleShell('xonsh', '/usr/local/bin/xonsh')).toBe(true) // the user's own shell, whatever its name
  expect(isIdleShell('npm', '/bin/zsh')).toBe(false)
  expect(isIdleShell('sleep', '/bin/zsh')).toBe(false)
  expect(isIdleShell('zshx', '/bin/zsh')).toBe(false)
})
