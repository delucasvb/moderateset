import type { Space } from './Workspace'

// Tab groups, like VS Code's editor groups: one, or two side by side. Each has its own tabs and active tab.
// A session is open in at most one group (one Claude Code process per session).

export interface Group {
  tabs: string[]
  /** The tab it shows. */
  active?: string
}

export const groupOf = (gs: Group[], id?: string) => (id ? gs.findIndex((g) => g.tabs.includes(id)) : -1)

/** Groups that are left empty are dropped, but there is always one. */
const tidy = (gs: Group[]): Group[] => {
  const kept = gs.filter((g) => g.tabs.length)
  return kept.length ? kept : [{ tabs: [] }]
}

/** Open `id` as the active tab of group `g` (g = gs.length adds a group on the right). No-op if it's open already. */
export function openIn(gs: Group[], id: string, g: number): Group[] {
  if (groupOf(gs, id) >= 0) return gs
  const next = g < gs.length ? [...gs] : [...gs, { tabs: [] }]
  next[g] = { tabs: [...next[g].tabs, id], active: id }
  return tidy(next)
}

/** Without `id`. Its group shows its last tab instead; an emptied group goes. */
export function closeIn(gs: Group[], id: string): Group[] {
  return tidy(
    gs.map((g) => {
      if (!g.tabs.includes(id)) return g
      const tabs = g.tabs.filter((t) => t !== id)
      return { tabs, active: g.active === id ? tabs.at(-1) : g.active }
    }),
  )
}

/** Move `id` to the other group, creating it on the right if there's one group. An emptied group goes. */
export function moveToOther(gs: Group[], id: string): Group[] {
  const from = groupOf(gs, id)
  if (from < 0) return gs
  const to = from === 0 ? 1 : 0
  const next = gs.length === 1 ? [...gs, { tabs: [] }] : [...gs]
  const rest = next[from].tabs.filter((t) => t !== id)
  next[from] = { tabs: rest, active: next[from].active === id ? rest.at(-1) : next[from].active }
  next[to] = { tabs: [...next[to].tabs, id], active: id }
  return tidy(next)
}

export const withActive = (gs: Group[], id: string) => gs.map((g) => (g.tabs.includes(id) ? { ...g, active: id } : g))

/** Rename tabs, e.g. when Claude Code continues a session under a new id. */
export const renameIn = (gs: Group[], to: (id: string) => string) =>
  gs.map((g) => ({ tabs: [...new Set(g.tabs.map(to))], active: g.active && to(g.active) }))

/** Place a new fork directly after its original, in the same group. */
export function forkIn(gs: Group[], from: string, to: string): Group[] {
  if (groupOf(gs, to) >= 0) return gs
  return gs.map((g) => {
    const index = g.tabs.indexOf(from)
    if (index < 0) return g
    const tabs = [...g.tabs]
    tabs.splice(index + 1, 0, to)
    return { tabs, active: g.active === from ? to : g.active }
  })
}

/** Keep the running terminal with the fork and reopen the original in its own terminal. */
export function forkSpaces(spaces: Record<string, Space>, from: string, to: string, originalTerm: string): Record<string, Space> {
  if (!spaces[from] || spaces[to]) return spaces
  return {
    ...spaces,
    [from]: { term: originalTerm, claude: true, shells: [], panelOpen: true },
    [to]: spaces[from],
  }
}
