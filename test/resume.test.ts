import { execFileSync } from 'node:child_process'
import { expect, test } from 'vitest'
import { resumeCommand, sessionCommand, shellQuote } from '../src/shared/resume'

test('quotes paths with spaces and single quotes', () => {
  expect(resumeCommand('/a b', 'x')).toBe("cd '/a b' && claude --resume 'x'")
  const tricky = "/tmp/it's a $HOME `dir`"
  expect(execFileSync('/bin/sh', ['-c', `printf %s ${shellQuote(tricky)}`]).toString()).toBe(tricky)
})

test('Codex uses the configured command and its own resume syntax', () => {
  expect(resumeCommand('/a b', 'codex:abc', 'caveman codex')).toBe("cd '/a b' && caveman codex --no-daemon resume 'abc'")
  expect(sessionCommand('codex:abc', true, undefined, 'caveman codex')).toBe('caveman codex --no-daemon')
  expect(sessionCommand('claude-id', true, 'hello')).toBe("claude --session-id 'claude-id' -- 'hello'")
})

test('opening prompts stay one literal argument, including leading flags and shell metacharacters', () => {
  const prompt = "--help it's $HOME `echo bad`\nsecond line"
  const command = sessionCommand('codex:abc', true, prompt, 'printf "%s\\n"')
  expect(execFileSync('/bin/sh', ['-c', command]).toString()).toBe(`--no-daemon\n--\n${prompt}\n`)
})
