import type { CodexOptions } from './types'

/** Single-quote for POSIX shells: 'it'\''s' */
export const shellQuote = (s: string): string => `'${s.replaceAll("'", `'\\''`)}'`

const claudeWaiting = {
  type: 'command',
  command: `printf '%s' ${shellQuote(JSON.stringify({ terminalSequence: '\x1b]9;moderateset:waiting\x07' }))}`,
}
const claudeNotifications = shellQuote(JSON.stringify({
  hooks: {
    Stop: [{ hooks: [claudeWaiting] }],
    PreToolUse: [{ matcher: 'AskUserQuestion|ExitPlanMode', hooks: [claudeWaiting] }],
    Notification: [{ matcher: 'permission_prompt|elicitation_dialog|elicitation_url_dialog', hooks: [claudeWaiting] }],
  },
}))
const codexNotifications = [
  'tui.notifications=["agent-turn-complete","approval-requested","plan-mode-prompt"]',
  'tui.notification_method="osc9"',
  'tui.notification_condition="always"',
].map((value) => ` -c ${shellQuote(value)}`).join('')

/** snitcher's launchers for Claude Code and Codex; install.sh always links them here. */
export const SNITCHER_CLAUDE = '~/.local/bin/snitcher-claude'
export const SNITCHER_CODEX = '~/.local/bin/snitcher-codex'

/**
 * The command prefixes (`codexCommand`, `claudeBin`) are trusted configuration; prompt and id are always shell-quoted.
 * For a sealed session they are snitcher's launchers.
 */
export function sessionCommand(id: string, isNew = false, prompt?: string, codexCommand = 'codex', terminalNotifications = false, codex?: CodexOptions, claudeBin = 'claude'): string {
  const opening = prompt ? ` -- ${shellQuote(prompt)}` : ''
  if (id.startsWith('vibe:')) return `vibe --workdir .${isNew ? opening : ` --resume ${shellQuote(id.slice(5))}`}`
  // A shared daemon uses its own originator, losing the new terminal's history identity.
  if (id.startsWith('codex:')) {
    const model = isNew && codex?.model ? ` --model ${shellQuote(codex.model)}` : ''
    const effort = isNew && codex?.effort ? ` -c ${shellQuote(`model_reasoning_effort=${JSON.stringify(codex.effort)}`)}` : ''
    return `${codexCommand} --no-daemon${terminalNotifications ? codexNotifications : ''}${model}${effort}${isNew ? opening : ` resume ${shellQuote(id.slice(6))}`}`
  }
  return `${claudeBin}${terminalNotifications ? ` --settings ${claudeNotifications}` : ''} ${isNew ? '--session-id' : '--resume'} ${shellQuote(id)}${isNew ? opening : ''}`
}

/** A sealed session resumes through snitcher, so the configured Codex command doesn't apply (snitcher runs its own codex). */
export const resumeCommand = (cwd: string, id: string, codexCommand = 'codex', sealed = false): string =>
  `cd ${shellQuote(cwd)} && ${sessionCommand(id, false, undefined, sealed ? SNITCHER_CODEX : codexCommand, false, undefined, sealed ? SNITCHER_CLAUDE : 'claude')}`
