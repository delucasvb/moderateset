import type { PointerEvent as ReactPointerEvent } from 'react'

// Heights of resizable panels, remembered per machine. Undefined means the panel's default size.
export function loadSize(key: string): number | undefined {
  try {
    const v = Number(localStorage.getItem(key))
    return v > 0 ? v : undefined
  } catch {
    return undefined
  }
}

export function saveSize(key: string, h: number | undefined): number | undefined {
  try {
    if (h) localStorage.setItem(key, String(Math.round(h)))
    else localStorage.removeItem(key)
  } catch {
    // storage unavailable: the size just isn't remembered
  }
  return h
}

/**
 * Drag a divider: the panel below it gets the height between the pointer and the container's bottom.
 * Saved under `key` on release.
 */
export function startResize(e: ReactPointerEvent<HTMLElement>, container: HTMLElement | null, key: string, set: (h: number | undefined) => void) {
  if (!container || e.button !== 0) return
  const el = e.currentTarget
  el.setPointerCapture(e.pointerId)
  const bottom = container.getBoundingClientRect().bottom
  let h: number | undefined
  const move = (ev: PointerEvent) => set((h = Math.max(80, bottom - ev.clientY)))
  const up = () => {
    el.removeEventListener('pointermove', move)
    el.removeEventListener('pointerup', up)
    if (h) saveSize(key, h)
  }
  el.addEventListener('pointermove', move)
  el.addEventListener('pointerup', up)
}
