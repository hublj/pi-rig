import { describe, expect, it } from 'vitest'
import { cacheHitRate, cacheTurns, sessionCacheTokens } from '../../src/lib/cache-stats'
import type { SessionUsageTokens, TranscriptMessage } from '../../src/types/api'

const first: SessionUsageTokens = { input: 424, output: 859, cacheRead: 24_576, cacheWrite: 0, total: 25_859 }
const second: SessionUsageTokens = { input: 6_000, output: 200, cacheRead: 24_000, cacheWrite: 0, total: 30_200 }
const third: SessionUsageTokens = { input: 100, output: 50, cacheRead: 900, cacheWrite: 0, total: 1_050 }

function turn(id: string, usage?: SessionUsageTokens): TranscriptMessage {
  return { id, role: 'assistant', parts: [{ type: 'text', text: id }], ...(usage ? { usage } : {}) }
}

function user(id: string, text: string): TranscriptMessage {
  return { id, role: 'user', parts: [{ type: 'text', text }] }
}

describe('cache hit rate', () => {
  it('counts cache reads against every prompt token the provider billed', () => {
    expect(cacheHitRate(first)).toBeCloseTo(24_576 / 25_000, 6)
  })
  it('counts cache writes as prompt tokens even when nothing was read', () => {
    expect(cacheHitRate({ input: 100, output: 1, cacheRead: 0, cacheWrite: 300, total: 401 })).toBe(0)
    expect(cacheHitRate({ input: 100, output: 1, cacheRead: 100, cacheWrite: 300, total: 501 })).toBe(0.2)
  })
  it('stays unknown for a turn with no prompt tokens or no usage', () => {
    expect(cacheHitRate({ input: 0, output: 5, cacheRead: 0, cacheWrite: 0, total: 5 })).toBeNull()
    expect(cacheHitRate(undefined)).toBeNull()
  })
})

describe('cache turns', () => {
  it('groups a user turn with every response it drew and labels it with the prompt', () => {
    const turns = cacheTurns([
      user('u1', 'first question'),
      turn('a1', first),
      turn('a2', second),
      user('u2', 'second question'),
      turn('a3', third),
    ])

    expect(turns.map((entry) => [entry.turn, entry.label, entry.responses])).toEqual([
      [2, 'second question', 1],
      [1, 'first question', 2],
    ])
    expect(turns[1].tokens).toEqual({ input: 6_424, output: 1_059, cacheRead: 48_576, cacheWrite: 0, total: 56_059 })
    expect(turns[1].hitRate).toBeCloseTo(48_576 / 55_000, 6)
    expect(turns[0].hitRate).toBeCloseTo(0.9, 6)
  })

  it('numbers the turns that reported usage and lists the newest first', () => {
    const turns = cacheTurns([user('u1', 'one'), turn('a1', first), user('u2', 'two'), turn('a2', second)])
    expect(turns.map((entry) => [entry.id, entry.turn])).toEqual([['a2', 2], ['a1', 1]])
    expect(turns[0].hitRate).toBeCloseTo(0.8, 6)
  })

  it('keeps only the requested number of recent turns', () => {
    const messages = Array.from({ length: 9 }, (_, index) => [user(`u${index}`, `q${index}`), turn(`a${index}`, first)]).flat()
    expect(cacheTurns(messages, 6).map((entry) => entry.turn)).toEqual([9, 8, 7, 6, 5, 4])
  })

  it('shortens a long prompt to one readable line', () => {
    const label = cacheTurns([user('u1', `line one\nline two ${'x'.repeat(80)}`), turn('a1', first)])[0].label
    expect(label).toMatch(/^line one line two x+…$/u)
    expect(label).toHaveLength(49)
  })

  it('returns nothing when no turn recorded usage', () => {
    expect(cacheTurns([turn('u1'), turn('a1')])).toEqual([])
  })
})

describe('session cache totals', () => {
  it('prefers the live harness reading', () => {
    expect(sessionCacheTokens({ cost: 0, tokens: second }, [turn('a1', first)])).toEqual(second)
  })
  it('adds the transcript turns up when there is no live runtime', () => {
    expect(sessionCacheTokens(undefined, [turn('a1', first), turn('a2', second)])).toEqual({
      input: 6_424, output: 1_059, cacheRead: 48_576, cacheWrite: 0, total: 56_059,
    })
  })
  it('reports nothing when neither source has usage', () => {
    expect(sessionCacheTokens({ cost: null }, [turn('a1')])).toBeUndefined()
  })
})
