/**
 * PiRig compaction policy.
 *
 * Replaces the kernel's token-only retention cut with PiRig's own rule:
 *   - keep the last N user turns verbatim (N comes from the `/compact`
 *     instruction PiRig sends, otherwise from PIRIG_COMPACT_KEEP_TURNS)
 *   - hard-cap the retained raw context at RETAINED_TOKEN_CAP (20,000 tokens);
 *     whole oldest turns are dropped until the kept suffix fits
 *   - N = 0 keeps only the summary
 *   - the summary covers the whole segment after the last compaction, retained
 *     tail included, and is written by one standalone request on the session
 *     model: summarization system prompt only, <conversation> plus an optional
 *     <previous-summary>, no persona, no tools, cacheRetention "none"
 *
 * Shared by OMP and pi. Both emit `session_before_compact` and accept a
 * replacement `{ compaction: { summary, firstKeptEntryId, tokensBefore } }`;
 * an empty firstKeptEntryId leaves no raw entries after the summary in both
 * projections. The extension stays self-contained: the only host module it
 * loads is pi's bundled pi-ai (OMP aliases the @earendil-works scope), and that
 * happens lazily inside the handler so loading or unit tests never need it.
 */

interface MessagePartLike {
  type?: unknown
  text?: unknown
  thinking?: unknown
  name?: unknown
  arguments?: unknown
}

interface MessageLike {
  role?: unknown
  content?: unknown
}

interface EntryLike {
  id?: unknown
  type?: unknown
  message?: unknown
  summary?: unknown
  content?: unknown
  provider?: unknown
  modelId?: unknown
}

export interface CompactionPlan {
  /** First raw entry kept after compaction; "" means only the summary is kept. */
  firstKeptEntryId: string
  /**
   * Messages covered by the new summary: the whole segment after the latest
   * compaction, including the raw turns that stay retained. Like the reference
   * policy, the summary request size therefore does not depend on N.
   */
  messagesToSummarize: MessageLike[]
  keptEntryIds: string[]
  tokensKept: number
}

export interface CompactionExtensionApi {
  on(event: 'session_before_compact', handler: (event: unknown, context: unknown) => unknown): void
}

export interface CompactionContextLike {
  model?: unknown
  modelRegistry?: {
    find?(provider: string, modelId: string): unknown
    getApiKeyAndHeaders?(model: unknown): Promise<ResolvedAuthLike | undefined>
    getApiKey?(model: unknown): Promise<string | undefined> | string | undefined
  }
}

export interface BeforeCompactEventLike {
  preparation?: { previousSummary?: unknown; tokensBefore?: unknown }
  branchEntries?: unknown
  customInstructions?: unknown
  signal?: AbortSignal
}

interface ResolvedAuthLike {
  ok?: boolean
  apiKey?: string
  headers?: Record<string, string>
  env?: Record<string, string>
  baseUrl?: string
}

interface CompletionResponseLike {
  stopReason?: unknown
  content?: unknown
}

type CompleteSimple = (model: unknown, context: unknown, options: Record<string, unknown>) => Promise<CompletionResponseLike>

export const RETAINED_TOKEN_CAP = 20_000
export const KEEP_TURNS_ENV = 'PIRIG_COMPACT_KEEP_TURNS'
const MAX_KEEP_TURNS = 10
const CHARS_PER_TOKEN = 3.5
const ESTIMATED_IMAGE_CHARS = 4800
const TOOL_RESULT_MAX_CHARS = 2000
const SUMMARY_MAX_TOKENS = 8192

const SUMMARIZATION_SYSTEM_PROMPT = `You are a context summarization assistant. Your task is to read a conversation between a user and an AI assistant, then produce a structured summary following the exact format specified.

Do NOT continue the conversation. Do NOT respond to any questions in the conversation. ONLY output the structured summary.`

const NEW_SUMMARY_PROMPT = `The messages above are a conversation to summarize. Create a structured context checkpoint summary that another LLM will use to continue the work.

Use this EXACT format:

## Goal
[What is the user trying to accomplish? Can be multiple items if the session covers different tasks.]

## Constraints & Preferences
- [Any constraints, preferences, or requirements mentioned by user]
- [Or "(none)" if none were mentioned]

## Progress
### Done
- [x] [Completed tasks/changes]

### In Progress
- [ ] [Current work]

### Blocked
- [Issues preventing progress, if any]

## Key Decisions
- **[Decision]**: [Brief rationale]

## Next Steps
1. [Ordered list of what should happen next]

## Critical Context
- [Any data, examples, or references needed to continue]
- [Or "(none)" if not applicable]

Keep each section concise. Preserve exact file paths, function names, and error messages.`

const UPDATE_SUMMARY_PROMPT = `The messages above are NEW conversation messages to incorporate into the existing summary provided in <previous-summary> tags.

Update the existing structured summary with new information. RULES:
- PRESERVE all existing information from the previous summary
- ADD new progress, decisions, and context from the new messages
- UPDATE the Progress section: move items from "In Progress" to "Done" when completed
- UPDATE "Next Steps" based on what was accomplished
- PRESERVE exact file paths, function names, and error messages
- If something is no longer relevant, you may remove it

Use this EXACT format:

## Goal
[Preserve existing goals, add new ones if the task expanded]

## Constraints & Preferences
- [Preserve existing, add new ones discovered]

## Progress
### Done
- [x] [Include previously done items AND newly completed items]

### In Progress
- [ ] [Current work - update based on progress]

### Blocked
- [Current blockers - remove if resolved]

## Key Decisions
- **[Decision]**: [Brief rationale] (preserve all previous, add new)

## Next Steps
1. [Update based on current state]

## Critical Context
- [Preserve important context, add new if needed]

Keep each section concise. Preserve exact file paths, function names, and error messages.`

export function parseKeepTurns(value: unknown): number | undefined {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : Number.NaN
  return Number.isInteger(parsed) && parsed >= 0 && parsed <= MAX_KEEP_TURNS ? parsed : undefined
}

/** PiRig's fixed turn instruction, plus any other focus text the user typed. */
export function extractTurnDirective(customInstructions: unknown): { keepTurns?: number; instructions?: string } {
  if (typeof customInstructions !== 'string') return {}
  const match = /\bkeep\s+the\s+most\s+recent\s+(\d+)\s+turns?\s+verbatim\.?/i.exec(customInstructions)
  if (!match) {
    const trimmed = customInstructions.trim()
    return trimmed ? { instructions: trimmed } : {}
  }
  const keepTurns = parseKeepTurns(match[1])
  const instructions = `${customInstructions.slice(0, match.index)}${customInstructions.slice(match.index + match[0].length)}`.replace(/\s+/g, ' ').replace(/^[\s,;:]+|[\s,;:]+$/g, '')
  return {
    ...(keepTurns === undefined ? {} : { keepTurns }),
    ...(instructions ? { instructions } : {}),
  }
}

function messageOf(entry: EntryLike): MessageLike | undefined {
  if (entry.type !== 'message' || !entry.message || typeof entry.message !== 'object') return undefined
  return entry.message as MessageLike
}

/** The model-visible messages an entry projects to; mirrors the kernels' entry shapes. */
export function contextMessagesOf(entry: unknown): MessageLike[] {
  if (!entry || typeof entry !== 'object') return []
  const typed = entry as EntryLike
  if (typed.type === 'message') {
    const message = messageOf(typed)
    return message ? [message] : []
  }
  if (typed.type === 'custom_message') return [{ role: 'custom', content: typed.content ?? [] }]
  if (typed.type === 'branch_summary' && typeof typed.summary === 'string' && typed.summary) {
    return [{ role: 'custom', content: [{ type: 'text', text: typed.summary }] }]
  }
  return []
}

function contentText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  const parts: string[] = []
  for (const part of content) {
    if (typeof part === 'string') {
      parts.push(part)
      continue
    }
    if (!part || typeof part !== 'object') continue
    const typed = part as MessagePartLike
    if (typed.type === 'text' && typeof typed.text === 'string') parts.push(typed.text)
  }
  return parts.join('\n')
}

function contentChars(content: unknown): number {
  if (typeof content === 'string') return content.length
  if (!Array.isArray(content)) return 0
  let chars = 0
  for (const part of content) {
    if (typeof part === 'string') {
      chars += part.length
      continue
    }
    if (!part || typeof part !== 'object') continue
    const typed = part as MessagePartLike
    if (typed.type === 'text' && typeof typed.text === 'string') chars += typed.text.length
    else if (typed.type === 'image') chars += ESTIMATED_IMAGE_CHARS
  }
  return chars
}

function safeJson(value: unknown): string {
  try {
    return JSON.stringify(value) ?? 'undefined'
  } catch {
    return '[unserializable]'
  }
}

/** Mirrors pi-ai's estimateMessageTokens heuristic so 20K means what the kernel means. */
export function estimateMessageTokens(message: MessageLike): number {
  const role = message.role
  if (role === 'user' || role === 'toolResult' || role === 'custom') {
    return Math.ceil(contentChars(message.content) / CHARS_PER_TOKEN)
  }
  if (!Array.isArray(message.content)) return Math.ceil(contentChars(message.content) / CHARS_PER_TOKEN)
  let chars = 0
  for (const part of message.content) {
    if (!part || typeof part !== 'object') continue
    const typed = part as MessagePartLike
    if (typed.type === 'text' && typeof typed.text === 'string') chars += typed.text.length
    else if (typed.type === 'thinking' && typeof typed.thinking === 'string') chars += typed.thinking.length
    else if (typed.type === 'toolCall') {
      chars += (typeof typed.name === 'string' ? typed.name.length : 0) + safeJson(typed.arguments).length
    }
  }
  return Math.ceil(chars / CHARS_PER_TOKEN)
}

export function estimateEntryTokens(entry: unknown): number {
  let total = 0
  for (const message of contextMessagesOf(entry)) total += estimateMessageTokens(message)
  return total
}

function isUserEntry(entry: unknown): boolean {
  if (!entry || typeof entry !== 'object') return false
  const typed = entry as EntryLike
  if (typed.type !== 'message') return false
  return messageOf(typed)?.role === 'user'
}

function entryIdOf(entry: unknown): string {
  if (!entry || typeof entry !== 'object') return ''
  const id = (entry as EntryLike).id
  return typeof id === 'string' ? id : ''
}

/**
 * Pick the retained suffix from the entries after the latest compaction:
 * last N user turns, then trimmed by whole oldest turns until the estimated
 * tokens fit `tokenCap`.
 */
export function buildCompactionPlan(branchEntries: unknown, keepTurns: number, tokenCap = RETAINED_TOKEN_CAP): CompactionPlan {
  const entries = Array.isArray(branchEntries) ? branchEntries : []
  let segmentStart = 0
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    if ((entries[index] as EntryLike | undefined)?.type === 'compaction') {
      segmentStart = index + 1
      break
    }
  }
  const segment = entries.slice(segmentStart)
  const contextIndexes: number[] = []
  for (let index = 0; index < segment.length; index += 1) {
    if (contextMessagesOf(segment[index]).length > 0) contextIndexes.push(index)
  }

  let keepStart = segment.length
  if (keepTurns > 0 && contextIndexes.length > 0) {
    const userIndexes = contextIndexes.filter((index) => isUserEntry(segment[index]))
    keepStart = keepTurns >= userIndexes.length ? contextIndexes[0] : userIndexes[userIndexes.length - keepTurns]
  }

  const tokensBetween = (from: number, to: number): number => {
    let tokens = 0
    for (let index = from; index < to; index += 1) tokens += estimateEntryTokens(segment[index])
    return tokens
  }
  let tokensKept = keepStart < segment.length ? tokensBetween(keepStart, segment.length) : 0
  while (keepStart < segment.length && tokensKept > tokenCap) {
    let nextTurn = -1
    for (let index = keepStart + 1; index < segment.length; index += 1) {
      if (isUserEntry(segment[index])) {
        nextTurn = index
        break
      }
    }
    // The oldest kept turn alone exceeds the cap: drop it whole.
    keepStart = nextTurn >= 0 ? nextTurn : segment.length
    tokensKept = keepStart < segment.length ? tokensBetween(keepStart, segment.length) : 0
  }

  const messagesToSummarize: MessageLike[] = []
  for (const entry of segment) messagesToSummarize.push(...contextMessagesOf(entry))
  const keptEntryIds: string[] = []
  for (let index = keepStart; index < segment.length; index += 1) {
    const id = entryIdOf(segment[index])
    if (id) keptEntryIds.push(id)
  }
  return {
    firstKeptEntryId: keepStart < segment.length ? entryIdOf(segment[keepStart]) : '',
    messagesToSummarize,
    keptEntryIds,
    tokensKept,
  }
}

function truncateForSummary(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text
  return `${text.slice(0, maxChars)}\n\n[... ${text.length - maxChars} more characters truncated]`
}

/** Standalone transcript serialization; thinking is omitted like the kernels do. */
export function serializeMessages(messages: readonly MessageLike[]): string {
  const parts: string[] = []
  for (const message of messages) {
    const role = message.role
    if (role === 'user') {
      const text = contentText(message.content)
      if (text) parts.push(`[User]: ${text}`)
    } else if (role === 'assistant') {
      const toolCalls: string[] = []
      let hasText = false
      if (Array.isArray(message.content)) {
        for (const part of message.content) {
          if (!part || typeof part !== 'object') continue
          const typed = part as MessagePartLike
          if (typed.type === 'text' && typeof typed.text === 'string' && typed.text) hasText = true
          else if (typed.type === 'toolCall') {
            const name = typeof typed.name === 'string' ? typed.name : 'tool'
            const args =
              typed.arguments && typeof typed.arguments === 'object'
                ? Object.entries(typed.arguments as Record<string, unknown>)
                    .map(([key, value]) => `${key}=${safeJson(value)}`)
                    .join(', ')
                : ''
            toolCalls.push(`${name}(${args})`)
          }
        }
      } else if (typeof message.content === 'string' && message.content) {
        hasText = true
      }
      if (hasText) parts.push(`[Assistant]: ${contentText(message.content)}`)
      if (toolCalls.length > 0) parts.push(`[Assistant tool calls]: ${toolCalls.join('; ')}`)
    } else if (role === 'toolResult') {
      const text = contentText(message.content)
      if (text) parts.push(`[Tool result]: ${truncateForSummary(text, TOOL_RESULT_MAX_CHARS)}`)
    } else if (role === 'custom') {
      const text = contentText(message.content)
      if (text) parts.push(`[Context note]: ${text}`)
    }
  }
  return parts.join('\n\n')
}

export function buildSummaryPrompt(conversation: string, previousSummary: unknown, customInstructions: unknown): { systemPrompt: string; prompt: string } {
  const hasPrevious = typeof previousSummary === 'string' && previousSummary.trim().length > 0
  let basePrompt = hasPrevious ? UPDATE_SUMMARY_PROMPT : NEW_SUMMARY_PROMPT
  const focus = typeof customInstructions === 'string' ? customInstructions.trim() : ''
  if (focus) basePrompt = `${basePrompt}\n\nAdditional focus: ${focus}`
  let prompt = `<conversation>\n${conversation}\n</conversation>\n\n`
  if (hasPrevious) prompt += `<previous-summary>\n${previousSummary}\n</previous-summary>\n\n`
  prompt += basePrompt
  return { systemPrompt: SUMMARIZATION_SYSTEM_PROMPT, prompt }
}

function resolveModel(context: CompactionContextLike | undefined, entries: unknown): unknown {
  if (context?.model) return context.model
  const registry = context?.modelRegistry
  if (!registry?.find || !Array.isArray(entries)) return undefined
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index] as EntryLike | undefined
    if (entry?.type === 'model_change' && typeof entry.provider === 'string' && typeof entry.modelId === 'string') {
      return registry.find(entry.provider, entry.modelId)
    }
  }
  return undefined
}

async function resolveAuth(registry: CompactionContextLike['modelRegistry'], model: unknown): Promise<ResolvedAuthLike | undefined> {
  if (!registry) return undefined
  if (typeof registry.getApiKeyAndHeaders === 'function') {
    const resolved = await registry.getApiKeyAndHeaders(model)
    if (!resolved || resolved.ok === false) return undefined
    return resolved
  }
  if (typeof registry.getApiKey === 'function') {
    const apiKey = await registry.getApiKey(model)
    return typeof apiKey === 'string' && apiKey ? { ok: true, apiKey } : undefined
  }
  return undefined
}

async function loadCompleteSimple(): Promise<CompleteSimple | undefined> {
  try {
    // Resolved by the extension host: pi maps this specifier to its bundled
    // pi-ai compat entry; OMP aliases the @earendil-works scope to @oh-my-pi.
    // @ts-expect-error — not a dependency of the app workspace itself.
    const host = (await import('@earendil-works/pi-ai')) as Record<string, unknown>
    const complete = host.completeSimple ?? host.complete
    return typeof complete === 'function' ? (complete as CompleteSimple) : undefined
  } catch {
    return undefined
  }
}

export interface CompactionHandlerDeps {
  completeSimple?: CompleteSimple
  loadCompleteSimple?: () => Promise<CompleteSimple | undefined>
  env?: Record<string, string | undefined>
}

/**
 * `session_before_compact` handler. Returns undefined on any failure so the
 * kernel falls back to its own token-based compaction instead of failing the
 * session.
 */
export async function handleBeforeCompact(
  event: BeforeCompactEventLike | undefined,
  context: CompactionContextLike | undefined,
  deps: CompactionHandlerDeps = {},
): Promise<{ compaction: { summary: string; firstKeptEntryId: string; tokensBefore: number } } | undefined> {
  try {
    const directive = extractTurnDirective(event?.customInstructions)
    const env = deps.env ?? (typeof process !== 'undefined' && process.env ? process.env : {})
    const keepTurns = directive.keepTurns ?? parseKeepTurns(env[KEEP_TURNS_ENV])
    if (keepTurns === undefined) return undefined

    const entries = event?.branchEntries
    const plan = buildCompactionPlan(entries, keepTurns)
    if (plan.messagesToSummarize.length === 0) return undefined

    const model = resolveModel(context, entries)
    if (!model) return undefined
    const auth = await resolveAuth(context?.modelRegistry, model)
    if (!auth) return undefined

    const conversation = serializeMessages(plan.messagesToSummarize)
    const { systemPrompt, prompt } = buildSummaryPrompt(conversation, event?.preparation?.previousSummary, directive.instructions)
    const completeSimple = deps.completeSimple ?? (await (deps.loadCompleteSimple ?? loadCompleteSimple)())
    if (!completeSimple) return undefined

    const options: Record<string, unknown> = {
      signal: event?.signal,
      cacheRetention: 'none',
      maxTokens: SUMMARY_MAX_TOKENS,
    }
    if (auth.apiKey !== undefined) options.apiKey = auth.apiKey
    if (auth.headers !== undefined) options.headers = auth.headers
    if (auth.env !== undefined) options.env = auth.env
    if (auth.baseUrl !== undefined) options.baseUrl = auth.baseUrl

    const response = await completeSimple(
      model,
      {
        systemPrompt,
        messages: [{ role: 'user', content: [{ type: 'text', text: prompt }], timestamp: Date.now() }],
      },
      options,
    )

    if (!response || response.stopReason === 'error' || response.stopReason === 'length' || response.stopReason === 'aborted') return undefined
    if (!Array.isArray(response.content)) return undefined
    const summary = response.content
      .filter(
        (block): block is { type: 'text'; text: string } =>
          Boolean(block) && typeof block === 'object' && (block as MessagePartLike).type === 'text' && typeof (block as MessagePartLike).text === 'string',
      )
      .map((block) => block.text)
      .join('\n')
      .trim()
    if (!summary) return undefined
    if (event?.signal?.aborted) return undefined

    const prepared = event?.preparation?.tokensBefore
    return {
      compaction: {
        summary,
        firstKeptEntryId: plan.firstKeptEntryId,
        tokensBefore: typeof prepared === 'number' && Number.isFinite(prepared) ? prepared : plan.tokensKept,
      },
    }
  } catch {
    return undefined
  }
}

export default function ompWorkCompaction(pi: CompactionExtensionApi): void {
  pi.on('session_before_compact', (event, context) => handleBeforeCompact(event as BeforeCompactEventLike | undefined, context as CompactionContextLike | undefined))
}
