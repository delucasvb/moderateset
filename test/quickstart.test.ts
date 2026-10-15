import { expect, test } from 'vitest'
import { fillPlaceholders, placeholders } from '../src/shared/quickstart'

test('placeholders: names in order, each once; spaces inside the braces trimmed; single braces ignored', () => {
  expect(placeholders('/review-mr {{MR link}}')).toEqual(['MR link'])
  expect(placeholders('Compare {{ a }} with {{b}}, then {{a}} again. Keep {json} and {{}} as text.')).toEqual(['a', 'b'])
  expect(placeholders('/morning')).toEqual([])
})

test('fillPlaceholders: replaces every use; unknown names stay as typed', () => {
  expect(fillPlaceholders('/review-mr {{MR link}} then {{ MR link }}', { 'MR link': 'https://x/1' })).toBe('/review-mr https://x/1 then https://x/1')
  expect(fillPlaceholders('{{a}} {{b}}', { a: '1' })).toBe('1 {{b}}')
  expect(fillPlaceholders('{{a}}', { a: '$& $1' })).toBe('$& $1') // values are literal, not replacement patterns
})
