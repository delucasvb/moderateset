import { CODEX_EFFORTS, type CodexEffort, type CodexOptions } from './types'

/** Empty or invalid fields leave Codex's own defaults in charge. */
export function cleanCodexOptions(value: unknown): CodexOptions | undefined {
  const o = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>
  const model = typeof o.model === 'string' ? o.model.trim() : ''
  const options: CodexOptions = {}
  if (model && model.length <= 200 && !/[\r\n\0]/.test(model)) options.model = model
  if (CODEX_EFFORTS.includes(o.effort as CodexEffort)) options.effort = o.effort as CodexEffort
  return Object.keys(options).length ? options : undefined
}
