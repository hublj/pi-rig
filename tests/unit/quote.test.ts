import { describe, expect, it } from 'vitest'
import { quoteBlock } from '../../src/lib/quote'

describe('quoteBlock', () => {
  it('marks every line as a block quote', () => {
    expect(quoteBlock('first line\nsecond line')).toBe('> first line\n> second line')
  })

  it('keeps a blank line inside one quote block', () => {
    expect(quoteBlock('para one\n\npara two')).toBe('> para one\n>\n> para two')
  })

  it('trims the passage and marks nothing for empty text', () => {
    expect(quoteBlock('  \n  ')).toBe('')
    expect(quoteBlock('  hello  ')).toBe('> hello')
  })

  it('cuts a passage that is longer than the limit', () => {
    const quoted = quoteBlock('x'.repeat(30), 10)
    expect(quoted).toBe(`> ${'x'.repeat(10)}…`)
  })
})
