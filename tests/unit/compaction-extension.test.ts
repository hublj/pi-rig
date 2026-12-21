import { describe, expect, it, vi } from 'vitest'
import {
  buildCompactionPlan,
  buildSummaryPrompt,
  type CompactionContextLike,
  type CompactionHandlerDeps,
  estimateMessageTokens,
  extractTurnDirective,
  handleBeforeCompact,
  handleContext,
  KEEP_TURNS_ENV,
  parseKeepTurns,
  parseTokenCap,
  RETAINED_TOKEN_CAP,
  serializeMessages,
  TOKEN_CAP_ENV,
  trimRetainedContext,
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

  it('validates the configurable retained token cap', () => {
    expect(parseTokenCap('10000')).toBe(10_000)
    expect(parseTokenCap('20000')).toBe(20_000)
    expect(parseTokenCap(30_000)).toBe(30_000)
    expect(parseTokenCap('')).toBeUndefined()
    expect(parseTokenCap('abc')).toBeUndefined()
    expect(parseTokenCap(999)).toBeUndefined()
    expect(parseTokenCap(200_001)).toBeUndefined()
    expect(parseTokenCap(15_000.5)).toBeUndefined()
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

  it('keeps the newest turns up to the 20,000 token cap instead of dropping whole turns', () => {
    const huge = 'x'.repeat(Math.round(10_000 * 3.5))
    const entries = [user('u1', huge), assistant('a1', huge), user('u2', 'small question'), assistant('a2', 'small answer')]
    const plan = buildCompactionPlan(entries, 2)
    expect(plan.firstKeptEntryId).toBe('u1')
    expect(plan.keptEntryIds).toEqual(['u1', 'a1', 'u2', 'a2'])
    expect(plan.tokensKept).toBeGreaterThan(RETAINED_TOKEN_CAP)
    expect(plan.needsTailTrim).toBe(true)
    expect(plan.messagesToSummarize).toHaveLength(4)
  })

  it('keeps a single oversized turn so the context hook can trim its tail to 20,000 tokens', () => {
    const entries = [user('u1', 'x'.repeat(100_000)), assistant('a1', 'ok')]
    const plan = buildCompactionPlan(entries, 1)
    expect(plan.firstKeptEntryId).toBe('u1')
    expect(plan.keptEntryIds).toEqual(['u1', 'a1'])
    expect(plan.needsTailTrim).toBe(true)
    expect(plan.messagesToSummarize).toHaveLength(2)
  })

  it('skips cutting at tool results and keeps earlier plain turns only as a partial boundary', () => {
    const huge = 'x'.repeat(120_000)
    const entries = [
      user('u1', huge),
      assistant('a1', 'old answer'),
      user('u2', 'run it'),
      { id: 'call2', type: 'message', message: { role: 'assistant', content: [{ type: 'toolCall', name: 'bash', arguments: { command: 'ls' } }] } },
      toolResult('r2', huge),
      assistant('a2', 'done'),
    ]
    const plan = buildCompactionPlan(entries, 2)
    expect(plan.firstKeptEntryId).toBe('call2')
    expect(plan.keptEntryIds).toEqual(['call2', 'r2', 'a2'])
    expect(plan.needsTailTrim).toBe(true)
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

describe('context tail trimming', () => {
  const summary = () => ({ role: 'compactionSummary', summary: 'summary text', tokensBefore: 999, timestamp: 1 })
  const tokensOf = (messages: unknown[]) =>
    messages.reduce<number>((sum, message) => sum + estimateMessageTokens(message as never), 0)

  it('leaves retained messages untouched when they already fit the cap', () => {
    const messages = [summary(), { role: 'user', content: 'short' }, { role: 'assistant', content: 'answer' }]
    expect(trimRetainedContext(messages, 2)).toBeUndefined()
  })

  it('keeps the tail of an oversized oldest message and fills the remaining budget with newer messages', () => {
    const huge = `BEGINNING-${'x'.repeat(160_000)}-RECENT-TAIL`
    const messages = [summary(), { role: 'user', content: huge }, { role: 'assistant', content: 'recent answer' }]
    const trimmed = trimRetainedContext(messages, 2) as Array<{ role: string; content: unknown }> | undefined
    expect(trimmed).toBeDefined()
    expect(trimmed![2]).toEqual({ role: 'assistant', content: 'recent answer' })
    expect(typeof trimmed![1]!.content).toBe('string')
    expect(trimmed![1]!.content as string).toContain('RECENT-TAIL')
    expect(trimmed![1]!.content as string).not.toContain('BEGINNING-')
    expect(trimmed![1]!.content as string).toContain('earlier content omitted')
    expect(tokensOf(trimmed!.slice(1))).toBeLessThanOrEqual(RETAINED_TOKEN_CAP)
  })

  it('keeps the tail of a single oversized newest message', () => {
    const huge = `OLD-HEAD-${'y'.repeat(160_000)}-NEW-TAIL`
    const messages = [summary(), { role: 'user', content: 'question' }, { role: 'assistant', content: huge }]
    const trimmed = trimRetainedContext(messages, 2) as Array<{ role: string; content: unknown }> | undefined
    expect(trimmed).toBeDefined()
    expect(trimmed).toHaveLength(2)
    expect(trimmed![1]!.role).toBe('assistant')
    expect(trimmed![1]!.content as string).toContain('NEW-TAIL')
    expect(trimmed![1]!.content as string).not.toContain('OLD-HEAD-')
    expect(tokensOf(trimmed!.slice(1))).toBeLessThanOrEqual(RETAINED_TOKEN_CAP)
  })

  it('honours a custom token cap when trimming', () => {
    const huge = `OLD-HEAD-${'y'.repeat(160_000)}-NEW-TAIL`
    const messages = [summary(), { role: 'user', content: huge }]
    const trimmed = trimRetainedContext(messages, 1, 10_000) as Array<{ content: unknown }> | undefined
    expect(trimmed).toBeDefined()
    expect(trimmed![1]!.content as string).toContain('NEW-TAIL')
    expect(tokensOf(trimmed!.slice(1))).toBeLessThanOrEqual(10_000)
  })

  it('shortens an oversized tool result while keeping its tool call paired', () => {
    const huge = `TOOL-OLD-${'z'.repeat(150_000)}-TOOL-TAIL`
    const messages = [
      summary(),
      { role: 'user', content: 'run the command' },
      { role: 'assistant', content: [{ type: 'toolCall', id: 'call-1', name: 'bash', arguments: { command: 'ls' } }] },
      { role: 'toolResult', toolCallId: 'call-1', content: [{ type: 'text', text: huge }] },
    ]
    const trimmed = trimRetainedContext(messages, 3) as Array<{ role: string; toolCallId?: string; content: unknown }> | undefined
    expect(trimmed).toBeDefined()
    const assistant = trimmed!.find((message) => message.role === 'assistant')
    const result = trimmed!.find((message) => message.role === 'toolResult')
    expect(assistant?.content).toEqual([{ type: 'toolCall', id: 'call-1', name: 'bash', arguments: { command: 'ls' } }])
    expect(result?.toolCallId).toBe('call-1')
    expect(JSON.stringify(result?.content)).toContain('TOOL-TAIL')
    expect(JSON.stringify(result?.content)).not.toContain('TOOL-OLD-')
    expect(tokensOf(trimmed!.slice(1))).toBeLessThanOrEqual(RETAINED_TOKEN_CAP)
  })

  it('applies the recorded retention to the context hook and ignores unrelated compactions', () => {
    const huge = 'q'.repeat(160_000)
    const messages = [summary(), { role: 'user', content: huge }, { role: 'assistant', content: 'ok' }]
    const noDetails = handleContext({ messages }, { sessionManager: { getBranch: () => [{ type: 'compaction', details: null }] } })
    expect(noDetails).toBeUndefined()
    const branch = [{
      type: 'compaction',
      details: { piRigCompactionRetention: { version: 1, retainedMessages: 2, tokenCap: RETAINED_TOKEN_CAP } },
    }]
    const result = handleContext({ messages }, { sessionManager: { getBranch: () => branch } })
    expect(result?.messages).toBeDefined()
    expect(tokensOf((result!.messages as unknown[]).slice(1))).toBeLessThanOrEqual(RETAINED_TOKEN_CAP)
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
      compaction: {
        summary: '## Goal\nship it',
        firstKeptEntryId: 'tu2',
        tokensBefore: 1234,
        details: { piRigCompactionRetention: { version: 1, retainedMessages: 2, tokenCap: RETAINED_TOKEN_CAP } },
      },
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

  it('uses the configured token cap for planning and records it', async () => {
    const huge = 'x'.repeat(Math.round(15_000 * 3.5))
    const result = await handleBeforeCompact(
      {
        preparation: { tokensBefore: 50_000 },
        branchEntries: [compaction('c0'), user('u1', huge), assistant('a1', 'done')],
      },
      context(),
      deps({ env: { [KEEP_TURNS_ENV]: '1', [TOKEN_CAP_ENV]: '10000' } }),
    )
    expect(result?.compaction.firstKeptEntryId).toBe('u1')
    expect(result?.compaction.details?.piRigCompactionRetention).toEqual({ version: 1, retainedMessages: 2, tokenCap: 10_000 })
  })

  it('keeps only the summary for 0 turns even when a custom cap is configured', async () => {
    const result = await handleBeforeCompact(
      { preparation: { tokensBefore: 100 }, branchEntries: [compaction('c0'), ...twoTurns('t')] },
      context(),
      deps({ env: { [KEEP_TURNS_ENV]: '0', [TOKEN_CAP_ENV]: '30000' } }),
    )
    expect(result?.compaction.firstKeptEntryId).toBe('')
    expect(result?.compaction.details?.piRigCompactionRetention).toEqual({ version: 1, retainedMessages: 0, tokenCap: 30_000 })
  })

  it('falls back to the default cap when the configured value is invalid', async () => {
    const result = await handleBeforeCompact(
      { preparation: { tokensBefore: 100 }, branchEntries: [compaction('c0'), ...twoTurns('t')] },
      context(),
      deps({ env: { [KEEP_TURNS_ENV]: '1', [TOKEN_CAP_ENV]: 'bogus' } }),
    )
    expect(result?.compaction.details?.piRigCompactionRetention).toEqual({ version: 1, retainedMessages: 2, tokenCap: RETAINED_TOKEN_CAP })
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
