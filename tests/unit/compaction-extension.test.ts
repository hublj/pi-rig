import { describe, expect, it, vi } from 'vitest'
import {
  buildCompactionPlan,
  buildSummaryPrompt,
  type CompactionContextLike,
  type CompactionHandlerDeps,
  extractTurnDirective,
  handleBeforeCompact,
  KEEP_TURNS_ENV,
  parseKeepTurns,
  RETAINED_TOKEN_CAP,
  serializeMessages,
} from '../../assets/extensions/omp-work-compaction'

const user = (id: string, text: string) => ({ id, type: 'message', message: { role: 'user', content: [{ type: 'text', text }] } })
const assistant = (id: string, text: string) => ({ id, type: 'message', message: { role: 'assistant', content: [{ type: 'text', text }] } })
const toolResult = (id: string, text: string) => ({ id, type: 'message', message: { role: 'toolResult', content: [{ type: 'text', text }] } })
const compaction = (id: string) => ({ id, type: 'compaction', summary: 'old summary', firstKeptEntryId: '' })

function twoTurns(prefix: string) {
  return [user(`${prefix}u1`, 'first question'), assistant(`${prefix}a1`, 'first answer'), user(`${prefix}u2`, 'second question'), assistant(`${prefix}a2`, 'second answer')]
}

describe('compaction turn directive', () => {
  it('parses and strips PiRig turn instructions', () => {
    expect(extractTurnDirective('Keep the most recent 2 turns verbatim.')).toEqual({ keepTurns: 2 })
    expect(extractTurnDirective('Keep the most recent 1 turn verbatim. focus on the API')).toEqual({ keepTurns: 1, instructions: 'focus on the API' })
    expect(extractTurnDirective('focus only on decisions')).toEqual({ instructions: 'focus only on decisions' })
    expect(extractTurnDirective(undefined)).toEqual({})
  })

  it('validates the env/config integer range', () => {
    expect(parseKeepTurns('0')).toBe(0)
    expect(parseKeepTurns('3')).toBe(3)
    expect(parseKeepTurns('')).toBeUndefined()
    expect(parseKeepTurns('abc')).toBeUndefined()
    expect(parseKeepTurns('11')).toBeUndefined()
    expect(parseKeepTurns(-1)).toBeUndefined()
  })
})

describe('compaction plan', () => {
  it('keeps the last N user turns verbatim and summarizes everything before them', () => {
    const entries = [compaction('c0'), ...twoTurns('t')]
    const plan = buildCompactionPlan(entries, 1)
    expect(plan.firstKeptEntryId).toBe('tu2')
    expect(plan.keptEntryIds).toEqual(['tu2', 'ta2'])
    expect(plan.messagesToSummarize.map((message) => message.role)).toEqual(['user', 'assistant', 'user', 'assistant'])
  })

  it('keeps all current-segment turns when fewer exist than requested, ignoring history before the last compaction', () => {
    const entries = [user('old-u', 'ancient'), assistant('old-a', 'ancient answer'), compaction('c1'), ...twoTurns('t')]
    const plan = buildCompactionPlan(entries, 3)
    expect(plan.firstKeptEntryId).toBe('tu1')
    expect(plan.keptEntryIds).toEqual(['tu1', 'ta1', 'tu2', 'ta2'])
    expect(plan.messagesToSummarize).toHaveLength(4)
    expect(JSON.stringify(plan.messagesToSummarize)).not.toContain('ancient')
  })

  it('keeps only the summary for 0 turns', () => {
    const plan = buildCompactionPlan([compaction('c0'), ...twoTurns('t')], 0)
    expect(plan.firstKeptEntryId).toBe('')
    expect(plan.keptEntryIds).toEqual([])
    expect(plan.messagesToSummarize).toHaveLength(4)
  })

  it('drops whole oldest turns until the retained text fits the 20,000 token cap', () => {
    const huge = 'x'.repeat(Math.round(10_000 * 3.5))
    const entries = [user('u1', huge), assistant('a1', huge), user('u2', 'small question'), assistant('a2', 'small answer')]
    const plan = buildCompactionPlan(entries, 2)
    expect(plan.firstKeptEntryId).toBe('u2')
    expect(plan.keptEntryIds).toEqual(['u2', 'a2'])
    expect(plan.tokensKept).toBeLessThanOrEqual(RETAINED_TOKEN_CAP)
    expect(plan.messagesToSummarize).toHaveLength(4)
  })

  it('drops a single turn that alone exceeds the cap instead of exceeding it', () => {
    const entries = [user('u1', 'x'.repeat(100_000)), assistant('a1', 'ok')]
    const plan = buildCompactionPlan(entries, 1)
    expect(plan.firstKeptEntryId).toBe('')
    expect(plan.keptEntryIds).toEqual([])
    expect(plan.messagesToSummarize).toHaveLength(2)
  })

  it('counts tool result entries as part of their turn', () => {
    const entries = [
      user('u1', 'old'),
      assistant('a1', 'old answer'),
      user('u2', 'run it'),
      { id: 'call2', type: 'message', message: { role: 'assistant', content: [{ type: 'toolCall', name: 'bash', arguments: { command: 'ls' } }] } },
      toolResult('r2', 'output'),
      assistant('a2', 'done'),
    ]
    const plan = buildCompactionPlan(entries, 1)
    expect(plan.firstKeptEntryId).toBe('u2')
    expect(plan.keptEntryIds).toEqual(['u2', 'call2', 'r2', 'a2'])
  })
})

describe('summary request shape', () => {
  it('serializes visible text, tool calls and truncated tool results without thinking', () => {
    const text = serializeMessages([
      { role: 'user', content: [{ type: 'text', text: 'hello' }] },
      {
        role: 'assistant',
        content: [
          { type: 'thinking', thinking: 'secret chain' },
          { type: 'text', text: 'answer' },
          { type: 'toolCall', name: 'read', arguments: { path: 'a.txt' } },
        ],
      },
      { role: 'toolResult', content: [{ type: 'text', text: 'z'.repeat(5000) }] },
    ])
    expect(text).toContain('[User]: hello')
    expect(text).toContain('[Assistant]: answer')
    expect(text).toContain('[Assistant tool calls]: read(path="a.txt")')
    expect(text).toContain('more characters truncated')
    expect(text).not.toContain('secret chain')
  })

  it('uses the update prompt with a previous summary and clean standalone prompts', () => {
    const fresh = buildSummaryPrompt('transcript', undefined, undefined)
    expect(fresh.systemPrompt).toContain('Do NOT continue the conversation')
    expect(fresh.prompt).toContain('<conversation>\ntranscript\n</conversation>')
    expect(fresh.prompt).not.toContain('<previous-summary>')
    expect(fresh.prompt).not.toContain('Additional focus')

    const update = buildSummaryPrompt('new transcript', 'old summary', 'focus on tests')
    expect(update.prompt).toContain('<previous-summary>\nold summary\n</previous-summary>')
    expect(update.prompt).toContain('Update the existing structured summary')
    expect(update.prompt).toContain('Additional focus: focus on tests')
  })
})

describe('session_before_compact handler', () => {
  const model = { provider: 'test', id: 'model-x' }

  function context(): CompactionContextLike {
    return {
      model,
      modelRegistry: {
        getApiKeyAndHeaders: vi.fn(async () => ({ ok: true, apiKey: 'sk-test', headers: { 'x-test': '1' } })),
      },
    }
  }

  function deps(overrides: Partial<CompactionHandlerDeps> = {}): CompactionHandlerDeps {
    return {
      env: { [KEEP_TURNS_ENV]: '1' },
      completeSimple: vi.fn(async () => ({ stopReason: 'stop', content: [{ type: 'text', text: '## Goal\nship it' }] })),
      ...overrides,
    }
  }

  it('returns a code-selected compaction and sends one clean standalone summary request', async () => {
    const complete = vi.fn(async () => ({ stopReason: 'stop', content: [{ type: 'text', text: '## Goal\nship it' }] }))
    const result = await handleBeforeCompact(
      {
        preparation: { previousSummary: 'earlier summary', tokensBefore: 1234 },
        branchEntries: [compaction('c0'), ...twoTurns('t')],
      },
      context(),
      deps({ completeSimple: complete }),
    )

    expect(result).toEqual({
      compaction: { summary: '## Goal\nship it', firstKeptEntryId: 'tu2', tokensBefore: 1234 },
    })
    expect(complete).toHaveBeenCalledTimes(1)
    const [calledModel, request, options] = complete.mock.calls[0] as unknown as [unknown, { systemPrompt: string; messages: Array<{ content: Array<{ text: string }> }> }, Record<string, unknown>]
    expect(calledModel).toBe(model)
    expect(request.systemPrompt).toContain('context summarization assistant')
    expect(request.messages).toHaveLength(1)
    expect(request.messages[0].content[0].text).toContain('<previous-summary>\nearlier summary\n</previous-summary>')
    expect(request.messages[0].content[0].text).toContain('[User]: first question')
    expect(request.messages[0].content[0].text).toContain('[User]: second question')
    expect(options.cacheRetention).toBe('none')
    expect(options.apiKey).toBe('sk-test')
    expect(options.maxTokens).toBe(8192)
    expect(options.signal).toBeUndefined()
  })

  it('lets the /compact turn instruction override the runtime environment', async () => {
    const complete = vi.fn(async () => ({ stopReason: 'stop', content: [{ type: 'text', text: 'summary' }] }))
    const result = await handleBeforeCompact(
      {
        preparation: { tokensBefore: 99 },
        branchEntries: [compaction('c0'), ...twoTurns('t')],
        customInstructions: 'Keep the most recent 2 turns verbatim.',
      },
      context(),
      deps({ env: { [KEEP_TURNS_ENV]: '1' }, completeSimple: complete }),
    )
    expect(result?.compaction.firstKeptEntryId).toBe('tu1')
  })

  it('falls back to the kernel when unconfigured, unauthorised, invalid or failed', async () => {
    const event = { preparation: { tokensBefore: 10 }, branchEntries: twoTurns('t') }
    expect(await handleBeforeCompact(event, context(), deps({ env: {} }))).toBeUndefined()

    const noAuth = { model, modelRegistry: { getApiKeyAndHeaders: vi.fn(async () => ({ ok: false })) } }
    expect(await handleBeforeCompact(event, noAuth, deps())).toBeUndefined()

    const failing = deps({
      completeSimple: vi.fn(async () => {
        throw new Error('network')
      }),
    })
    expect(await handleBeforeCompact(event, context(), failing)).toBeUndefined()

    const errored = deps({ completeSimple: vi.fn(async () => ({ stopReason: 'error', content: [] })) })
    expect(await handleBeforeCompact(event, context(), errored)).toBeUndefined()

    const empty = deps({ completeSimple: vi.fn(async () => ({ stopReason: 'stop', content: [] })) })
    expect(await handleBeforeCompact(event, context(), empty)).toBeUndefined()
  })

  it('does not return a summary after the request was aborted', async () => {
    const controller = new AbortController()
    const complete = vi.fn(async () => {
      controller.abort()
      return { stopReason: 'stop', content: [{ type: 'text', text: 'late summary' }] }
    })
    const result = await handleBeforeCompact(
      {
        preparation: { tokensBefore: 10 },
        branchEntries: twoTurns('t'),
        signal: controller.signal,
      },
      context(),
      deps({ completeSimple: complete }),
    )
    expect(result).toBeUndefined()
  })
})
