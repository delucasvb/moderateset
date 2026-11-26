import { execFileSync } from 'node:child_process'
import { expect, test } from 'vitest'
import { resumeCommand, shellQuote } from '../src/shared/resume'

test('quotes paths with spaces and single quotes', () => {
  expect(resumeCommand('/a b', 'x')).toBe("cd '/a b' && claude --resume x")
  const tricky = "/tmp/it's a $HOME `dir`"
  expect(execFileSync('/bin/sh', ['-c', `printf %s ${shellQuote(tricky)}`]).toString()).toBe(tricky)
})

test('a sealed session resumes through snitcher', () => {
  expect(resumeCommand('/a', 'x', true)).toBe("cd '/a' && ~/.local/bin/snitcher-claude --resume x")
})
