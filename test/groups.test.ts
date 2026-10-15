import { expect, test } from 'vitest'
import { closeIn, groupOf, moveToOther, openIn, renameIn, withActive, type Group } from '../src/renderer/groups'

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
