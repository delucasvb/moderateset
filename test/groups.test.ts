import { expect, test } from 'vitest'
import { closeIn, forkIn, forkSpaces, groupOf, moveToOther, openIn, renameIn, withActive, type Group } from '../src/renderer/groups'

const one: Group[] = [{ tabs: ['a', 'b'], active: 'b' }]

test('openIn: adds as the active tab; a new index adds a group; already open is a no-op', () => {
  expect(openIn([{ tabs: [] }], 'a', 0)).toEqual([{ tabs: ['a'], active: 'a' }])
  expect(openIn(one, 'c', 1)).toEqual([...one, { tabs: ['c'], active: 'c' }])
  expect(openIn(one, 'a', 1)).toBe(one)
  // Opening to the side of an empty window leaves one group, not an empty one beside it.
  expect(openIn([{ tabs: [] }], 'a', 1)).toEqual([{ tabs: ['a'], active: 'a' }])
})

test('closeIn: the group shows its last tab; an emptied group goes, but one always stays', () => {
  expect(closeIn(one, 'b')).toEqual([{ tabs: ['a'], active: 'a' }])
  expect(closeIn(one, 'a')).toEqual([{ tabs: ['b'], active: 'b' }])
  expect(closeIn([{ tabs: ['a'], active: 'a' }, { tabs: ['c'], active: 'c' }], 'a')).toEqual([{ tabs: ['c'], active: 'c' }])
  expect(closeIn([{ tabs: ['a'], active: 'a' }], 'a')).toEqual([{ tabs: [] }])
})

test('moveToOther: splits off to the right, moves back, and collapses an emptied group', () => {
  const split = moveToOther(one, 'b')
  expect(split).toEqual([{ tabs: ['a'], active: 'a' }, { tabs: ['b'], active: 'b' }])
  expect(groupOf(split, 'b')).toBe(1)
  expect(moveToOther(split, 'b')).toEqual([{ tabs: ['a', 'b'], active: 'b' }])
  expect(moveToOther(split, 'a')).toEqual([{ tabs: ['b', 'a'], active: 'a' }])
  // A lone tab has nothing to sit beside: it stays.
  expect(moveToOther([{ tabs: ['a'], active: 'a' }], 'a')).toEqual([{ tabs: ['a'], active: 'a' }])
})

test('withActive and renameIn', () => {
  expect(withActive(one, 'a')).toEqual([{ tabs: ['a', 'b'], active: 'a' }])
  expect(renameIn(one, (id) => (id === 'b' ? 'B' : id))).toEqual([{ tabs: ['a', 'B'], active: 'B' }])
})

test('forkIn places the fork after its original, keeping group and focus', () => {
  const groups = [{ tabs: ['left'], active: 'left' }, { tabs: ['a', 'b', 'c'], active: 'b' }]
  expect(forkIn(groups, 'b', 'fork')).toEqual([
    groups[0], { tabs: ['a', 'b', 'fork', 'c'], active: 'fork' },
  ])
  expect(forkIn(groups, 'a', 'fork')[1]).toEqual({ tabs: ['a', 'fork', 'b', 'c'], active: 'b' })
  expect(forkIn(groups, 'a', 'left')).toBe(groups)
  expect(forkIn(groups, 'missing', 'fork')).toEqual(groups)
})

test('forkSpaces keeps the running terminal and shells with the fork and starts the original separately', () => {
  const running = { term: 'a', claude: true, shells: ['a:shell:1'], activeShell: 'a:shell:1', panelOpen: true }
  const spaces = { a: running }
  expect(forkSpaces(spaces, 'a', 'fork', 'a:agent:1')).toEqual({
    a: { term: 'a:agent:1', claude: true, shells: [], panelOpen: true },
    fork: running,
  })
  expect(forkSpaces(spaces, 'missing', 'fork', 'new')).toBe(spaces)
  expect(forkSpaces({ ...spaces, fork: running }, 'a', 'fork', 'new').fork).toBe(running)
})
