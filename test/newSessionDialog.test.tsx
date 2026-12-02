import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test, vi } from 'vitest'

test('model and effort are optional Codex-only fields with native defaults', async () => {
  vi.stubGlobal('window', { api: { home: '/Users/example' } })
  try {
    const { NewSessionDialog } = await import('../src/renderer/NewSessionDialog')
    const render = (initialProvider: 'codex' | 'claude') => renderToStaticMarkup(createElement(NewSessionDialog, {
      initialProvider, sealedByDefault: true, initialFolder: '/repo', recentFolders: [], onStart: vi.fn(), onSaveQuickStart: vi.fn(), onClose: vi.fn(),
    }))
    const codex = render('codex')
    expect(codex).toContain('<span>Model</span>')
    expect(codex).toContain('placeholder="Codex default"')
    expect(codex).toContain('<span>Effort</span>')
    expect(codex).toContain('<option value="" selected="">Codex default</option>')
    expect(render('claude')).not.toContain('<span>Model</span>')
    expect(render('claude')).not.toContain('<span>Effort</span>')
    expect(render('claude')).toContain('Sealed with snitcher')
    expect(codex).toContain('Sealed with snitcher')
    expect(codex).toContain('Codex runs in a podman container')
  } finally { vi.unstubAllGlobals() }
})
