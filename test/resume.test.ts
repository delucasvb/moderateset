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

test('new Codex sessions override only explicit choices, as literal shell arguments', () => {
  const model = "custom/model's-$HOME-`echo bad`"
  const args = (options?: Parameters<typeof sessionCommand>[5]) => execFileSync('/bin/sh', ['-c',
    sessionCommand('codex:abc', true, 'hello', 'printf "%s\\n"', false, options),
  ]).toString().trim().split('\n')
  expect(args()).toEqual(['--no-daemon', '--', 'hello'])
  expect(args({ model })).toEqual(['--no-daemon', '--model', model, '--', 'hello'])
  expect(args({ effort: 'high' })).toEqual(['--no-daemon', '-c', 'model_reasoning_effort="high"', '--', 'hello'])
  expect(args({ model, effort: 'ultra' })).toEqual(['--no-daemon', '--model', model, '-c', 'model_reasoning_effort="ultra"', '--', 'hello'])
  expect(sessionCommand('codex:abc', false, undefined, 'codex', false, { model, effort: 'high' })).toBe("codex --no-daemon resume 'abc'")
  expect(sessionCommand('claude-id', true, undefined, 'codex', false, { model, effort: 'high' })).toBe("claude --session-id 'claude-id'")
})

test('opening prompts stay one literal argument, including leading flags and shell metacharacters', () => {
  const prompt = "--help it's $HOME `echo bad`\nsecond line"
  const command = sessionCommand('codex:abc', true, prompt, 'printf "%s\\n"')
  expect(execFileSync('/bin/sh', ['-c', command]).toString()).toBe(`--no-daemon\n--\n${prompt}\n`)
})

test('in-app Codex sessions request only turn, approval and plan notifications over OSC 9', () => {
  const command = sessionCommand('codex:abc', false, undefined, 'printf "%s\\n"', true)
  expect(execFileSync('/bin/sh', ['-c', command]).toString().trim().split('\n')).toEqual([
    '--no-daemon', '-c', 'tui.notifications=["agent-turn-complete","approval-requested","plan-mode-prompt"]',
    '-c', 'tui.notification_method="osc9"', '-c', 'tui.notification_condition="always"', 'resume', 'abc',
  ])
})

test('Claude hooks emit the app notification without changing the hook decision', () => {
  const command = sessionCommand('claude-id', false, undefined, undefined, true)
  const output = execFileSync('/bin/sh', ['-c', `claude() { printf '%s' "$2"; }; ${command}`])
  const { hooks } = JSON.parse(output.toString())
  expect(Object.keys(hooks)).toEqual(['Stop', 'PreToolUse', 'Notification'])
  const notice = execFileSync('/bin/sh', ['-c', hooks.Stop[0].hooks[0].command])
  expect(JSON.parse(notice.toString())).toEqual({ terminalSequence: '\x1b]9;moderateset:waiting\x07' })
})

test('a sealed session resumes through snitcher', () => {
  expect(resumeCommand('/a', 'x', 'codex', true)).toBe("cd '/a' && ~/.local/bin/snitcher-claude --resume 'x'")
  expect(resumeCommand('/a', 'codex:x', 'caveman codex', true)).toBe("cd '/a' && ~/.local/bin/snitcher-codex --no-daemon resume 'x'")
})
