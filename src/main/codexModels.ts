import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { cleanCodexOptions } from '../shared/codex'
import type { CodexEffort, CodexModel } from '../shared/types'

/** shortcut: Codex's model cache is private; if its format changes, manual model entry still works. */
export async function listCodexModels(historyDir: string): Promise<CodexModel[]> {
  try {
    const data = JSON.parse(await readFile(join(dirname(historyDir), 'models_cache.json'), 'utf8'))
    if (!Array.isArray(data?.models)) return []
    return data.models.flatMap((m: Record<string, unknown> | null): CodexModel[] => {
      const id = cleanCodexOptions({ model: m?.slug })?.model
      if (!id || m?.visibility !== 'list') return []
      const efforts = Array.isArray(m.supported_reasoning_levels) ? m.supported_reasoning_levels.flatMap((level) => {
        const effort = cleanCodexOptions({ effort: level?.effort })?.effort
        return effort ? [effort] : []
      }) : []
      return [{ id, name: typeof m.display_name === 'string' ? m.display_name : id, efforts: [...new Set<CodexEffort>(efforts)] }]
    })
  } catch {
    return [] // Missing, unreadable or outdated cache: the dialog still accepts a model id.
  }
}
