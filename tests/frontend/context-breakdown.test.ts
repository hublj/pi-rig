import { describe, expect, it } from 'vitest'
import { CHARS_PER_TOKEN, contextBreakdown } from '../../src/lib/context-breakdown'
import type { TranscriptMessage } from '../../src/types/api'

function message(id: string, role: TranscriptMessage['role'], parts: TranscriptMessage['parts']): TranscriptMessage {
  return { id, role, parts }
}

const text = (value: string): TranscriptMessage['parts'][number] => ({ type: 'text', text: value })

describe('contextBreakdown', () => {
  it('divides every part by the shared characters-per-token estimate', () => {
    const breakdown = contextBreakdown([message('a', 'user', [text('x'.repeat(CHARS_PER_TOKEN * 100))])])
    expect(breakdown.rows).toEqual([
      { key: 'message:a:0', kind: 'message', label: 'user #1', tokens: 100 },
    ])
    expect(breakdown.attributedTokens).toBe(100)
  })

  it('aggregates every call of one tool into a single row, largest first', () => {
    const breakdown = contextBreakdown([
      message('a', 'assistant', [
        { type: 'toolCall', name: 'read', args: { path: 'x' } },
        { type: 'toolResult', name: 'read', text: 'y'.repeat(CHARS_PER_TOKEN * 40) },
      ]),
      message('b', 'assistant', [
        { type: 'toolCall', name: 'bash', args: { command: 'z'.repeat(CHARS_PER_TOKEN * 200) } },
        { type: 'toolResult', name: 'bash', text: 'w'.repeat(CHARS_PER_TOKEN * 300) },
      ]),
    ])
    const tools = breakdown.rows.filter((row) => row.kind === 'tool')
    expect(tools.map((row) => row.label)).toEqual(['bash', 'read'])
    expect(tools[0].tokens).toBeGreaterThan(tools[1].tokens)
    // One row per tool name, not one per call.
    expect(tools).toHaveLength(2)
  })

  it('reports what the harness counts but the transcript cannot explain as one prefix row', () => {
    const breakdown = contextBreakdown(
      [message('a', 'user', [text('x'.repeat(CHARS_PER_TOKEN * 100))])],
      { tokens: 500, contextWindow: 1_000 },
    )
    expect(breakdown.attributedTokens).toBe(100)
    expect(breakdown.unattributedTokens).toBe(400)
    expect(breakdown.freeTokens).toBe(500)
    expect(breakdown.rows[0]).toEqual({ key: 'unattributed', kind: 'unattributed', label: 'prefix', tokens: 400 })
    expect(breakdown.rows.at(-1)).toEqual({ key: 'free', kind: 'free', label: 'free', tokens: 500 })
  })

  it('keeps the harness reading when the estimate overshoots it', () => {
    const breakdown = contextBreakdown(
      [message('a', 'user', [text('x'.repeat(CHARS_PER_TOKEN * 900))])],
      { tokens: 100, contextWindow: 1_000 },
    )
    // The estimate can exceed the reading; the prefix row never goes negative.
    expect(breakdown.unattributedTokens).toBe(0)
    expect(breakdown.rows.some((row) => row.kind === 'unattributed')).toBe(false)
  })
  it('itemizes the prefix pieces the harness recorded instead of one remainder', () => {
    const withPrefix: TranscriptMessage = {
      ...message('a', 'user', [text('x'.repeat(CHARS_PER_TOKEN * 100))]),
      promptPrefix: [
        { kind: 'prompt', chars: CHARS_PER_TOKEN * 400 },
        { kind: 'tools', chars: CHARS_PER_TOKEN * 200 },
        { kind: 'skills', chars: CHARS_PER_TOKEN * 50 },
        { kind: 'instructions', chars: CHARS_PER_TOKEN * 25 },
      ],
    }
    const breakdown = contextBreakdown([withPrefix], { tokens: 775, contextWindow: 200_000 })

    const prefixRows = breakdown.rows.filter((row) => row.kind.startsWith('prefix-'))
    expect(prefixRows.map((row) => [row.kind, row.tokens])).toEqual([
      ['prefix-prompt', 400],
      ['prefix-tools', 200],
      ['prefix-skills', 50],
      ['prefix-instructions', 25],
    ])
    // The harness reading equals the rows, so nothing is left unexplained.
    expect(breakdown.unattributedTokens).toBe(0)
    expect(breakdown.rows.some((row) => row.kind === 'unattributed')).toBe(false)
  })

  it('keeps the remainder when the harness records no prefix at all', () => {
    // Prime writes no prompt prefix into the session file: the measured reading
    // then exceeds the rows and the difference stays one unattributed row.
    const breakdown = contextBreakdown(
      [message('a', 'user', [text('x'.repeat(CHARS_PER_TOKEN * 100))])],
      { tokens: 500, contextWindow: 1_000 },
    )
    expect(breakdown.rows.some((row) => row.kind.startsWith('prefix-'))).toBe(false)
    expect(breakdown.unattributedTokens).toBe(400)
  })

  it('falls back to the row estimate when a session has no live harness reading', () => {
    // An old session opened from the sidebar has a transcript but no runtime.
    // The rows are then the only reading, so the total must still appear.
    const breakdown = contextBreakdown([message('a', 'user', [text('abcd')])], { tokens: null, contextWindow: 200_000 })
    expect(breakdown.usedTokens).toBe(1)
    // An estimate is the rows: nothing is left unexplained.
    expect(breakdown.unattributedTokens).toBeNull()
    expect(breakdown.freeTokens).toBe(199_999)
    expect(breakdown.rows.map((row) => row.kind)).toEqual(['message', 'free'])
  })

  it('reports no reading at all for an empty session with no runtime', () => {
    const breakdown = contextBreakdown([], { tokens: null, contextWindow: 200_000 })
    expect(breakdown.usedTokens).toBeNull()
    expect(breakdown.freeTokens).toBeNull()
    expect(breakdown.rows).toEqual([])
  })

  it('drops empty rows so a fresh session lists nothing', () => {
    expect(contextBreakdown([]).rows).toEqual([])
    expect(contextBreakdown([message('a', 'user', [])]).rows).toEqual([])
  })

  it('separates thinking, images and compaction from the message text', () => {
    const breakdown = contextBreakdown([
      message('a', 'assistant', [
        text('x'.repeat(CHARS_PER_TOKEN * 10)),
        { type: 'thinking', text: 'y'.repeat(CHARS_PER_TOKEN * 20) },
        { type: 'image', mimeType: 'image/png', data: 'z'.repeat(CHARS_PER_TOKEN * 30) },
      ]),
    ])
    const kinds = breakdown.rows.map((row) => row.kind)
    expect(kinds).toContain('message')
    expect(kinds).toContain('thinking')
    expect(kinds).toContain('image')
    expect(breakdown.attributedTokens).toBe(60)
  })

  it('survives arguments that cannot be serialized', () => {
    const circular: Record<string, unknown> = {}
    circular.self = circular
    const breakdown = contextBreakdown([
      message('a', 'assistant', [{ type: 'toolCall', name: 'custom', args: circular }]),
    ])
    // The name still counts even when the arguments cannot be measured.
    expect(breakdown.rows.find((row) => row.kind === 'tool')?.label).toBe('custom')
  })
})
