import type { MessagePart, PromptPrefixSection, TranscriptMessage } from '../types/api'

/**
 * How many characters one token holds in the estimate used everywhere in the
 * desktop. The runtime's live context projection already divides by this, so a
 * per-row estimate and the dial agree by construction.
 */
export const CHARS_PER_TOKEN = 4

/** One row of the context breakdown: what filled the window, and how much. */
export interface ContextRow {
  /** Stable key for React and for the test surface. */
  key: string
  /** Row class: the prompt prefix, one tool, or one conversation turn. */
  kind: 'prefix' | 'prefix-prompt' | 'prefix-tools' | 'prefix-skills' | 'prefix-instructions' | 'tool' | 'message' | 'thinking' | 'image' | 'compaction' | 'free' | 'unattributed'
  /** Display name; tool rows carry the tool name, message rows carry the turn index. */
  label: string
  /** Estimated tokens this row holds. */
  tokens: number
}

export interface ContextBreakdown {
  rows: ContextRow[]
  /** Tokens the harness reports for the whole window; null when it reports none. */
  usedTokens: number | null
  /** The model's window; null when the harness does not publish one. */
  contextWindow: number | null
  /** Sum of every row except free and unattributed. */
  attributedTokens: number
  /**
   * What the harness counts but the transcript cannot explain: the prompt
   * prefix and tool definitions the harness builds internally. Null when the
   * rows already account for the whole reading, or when no reading exists.
   */
  unattributedTokens: number | null
  /** Window minus used, when both are known. */
  freeTokens: number | null
}

function partChars(part: MessagePart): number {
  switch (part.type) {
    case 'text': return part.text.length
    case 'thinking': return part.text.length
    case 'toolResult': return part.text.length + (part.name?.length ?? 0)
    case 'toolCall': {
      const args = part.args === undefined ? 0 : safeJsonLength(part.args)
      return args + part.name.length
    }
    case 'agentMessage': return part.text.length
    case 'image': return part.data?.length ?? 0
    case 'compaction': return (part.summary?.length ?? 0) + (part.customInstructions?.length ?? 0)
    default: return 0
  }
}

function safeJsonLength(value: unknown): number {
  try {
    const serialized = typeof value === 'string' ? value : JSON.stringify(value)
    return typeof serialized === 'string' ? serialized.length : 0
  } catch {
    return 0
  }
}

const toTokens = (chars: number): number => Math.round(chars / CHARS_PER_TOKEN)

/**
 * Rows for one transcript, in the order a reader thinks about them: the tool
 * totals first (which tool ate the window), then the conversation turn by turn
 * (where it grew). Tool rows aggregate every call of that tool by name, so a
 * long session still fits on one screen.
 *
 * `usedTokens` and `contextWindow` come from the harness. The rows are an
 * estimate over the same transcript, so their sum can fall short of the
 * harness reading: the difference is what the harness builds itself (system
 * prompt, tool definitions, skills) and is reported as one unattributed row
 * rather than silently dropped.
 */
export function contextBreakdown(
  messages: readonly TranscriptMessage[],
  usage?: { tokens: number | null; contextWindow: number } | null,
  /** The selected model's window, for a session the harness reports no reading for. */
  fallbackContextWindow?: number,
  /** Prefix pieces the harness reported at runtime; they win over session-file records. */
  runtimePrefix?: readonly PromptPrefixSection[] | null,
): ContextBreakdown {
  const prefixChars = new Map<PromptPrefixSection['kind'], number>()
  const rows: ContextRow[] = []
  let attributedChars = 0
  const tools = new Map<string, number>()
  // A runtime reading is the wire truth; session-file records are the fallback
  // for harnesses that do not report one.
  const declaredPrefix = runtimePrefix && runtimePrefix.length > 0 ? runtimePrefix : null
  for (const section of declaredPrefix ?? []) {
    if (section.chars <= 0) continue
    prefixChars.set(section.kind, (prefixChars.get(section.kind) ?? 0) + section.chars)
    attributedChars += section.chars
  }

  messages.forEach((message, index) => {
    let messageChars = 0
    let thinkingChars = 0
    if (!declaredPrefix) {
      for (const section of message.promptPrefix ?? []) {
        if (section.chars <= 0) continue
        prefixChars.set(section.kind, (prefixChars.get(section.kind) ?? 0) + section.chars)
        attributedChars += section.chars
      }
    }
    let imageChars = 0
    let compactionChars = 0
    for (const part of message.parts) {
      const chars = partChars(part)
      if (chars === 0) continue
      if (part.type === 'toolCall' || part.type === 'toolResult') {
        const name = part.name?.trim() || 'tool'
        tools.set(name, (tools.get(name) ?? 0) + chars)
      } else if (part.type === 'thinking') {
        thinkingChars += chars
      } else if (part.type === 'image') {
        imageChars += chars
      } else if (part.type === 'compaction') {
        compactionChars += chars
      } else {
        messageChars += chars
      }
      attributedChars += chars
    }
    const tokens = toTokens(messageChars)
    if (tokens > 0) {
      const role = message.role === 'user' ? 'user' : message.role === 'assistant' ? 'assistant' : message.role
      rows.push({ key: `message:${message.id}:${index}`, kind: 'message', label: `${role} #${index + 1}`, tokens })
    }
    const thinkingTokens = toTokens(thinkingChars)
    if (thinkingTokens > 0) {
      rows.push({ key: `thinking:${message.id}:${index}`, kind: 'thinking', label: `thinking #${index + 1}`, tokens: thinkingTokens })
    }
    const imageTokens = toTokens(imageChars)
    if (imageTokens > 0) {
      rows.push({ key: `image:${message.id}:${index}`, kind: 'image', label: `image #${index + 1}`, tokens: imageTokens })
    }
    const compactionTokens = toTokens(compactionChars)
    if (compactionTokens > 0) {
      rows.push({ key: `compaction:${message.id}:${index}`, kind: 'compaction', label: `compaction #${index + 1}`, tokens: compactionTokens })
    }
  })

  const toolRows: ContextRow[] = [...tools.entries()]
    .map(([name, chars]) => ({ key: `tool:${name}`, kind: 'tool' as const, label: name, tokens: toTokens(chars) }))
    .filter((row) => row.tokens > 0)
    .sort((left, right) => right.tokens - left.tokens)

  // The harness reading wins when it exists. Without a live runtime — an old
  // session opened from the sidebar — the estimate over the same transcript is
  // the only reading there is, so it becomes the total instead of showing
  // nothing. `fallbackContextWindow` lets such a session still measure against
  // the selected model's capacity.
  const measuredTokens = usage?.tokens ?? null
  const measuredWindow = usage?.contextWindow ?? fallbackContextWindow ?? null
  const attributedTokens = toTokens(attributedChars)
  const usedTokens = measuredTokens ?? (attributedTokens > 0 ? attributedTokens : null)
  const contextWindow = measuredWindow
  // Only a measured reading can exceed the rows; an estimated total is the rows.
  const unattributedTokens = measuredTokens === null ? null : Math.max(0, measuredTokens - attributedTokens)
  const freeTokens = usedTokens !== null && contextWindow !== null ? Math.max(0, contextWindow - usedTokens) : null

  // One row per prefix piece the harness declared, in a stable reading order,
  // then whatever the harness counts that no record explains (the legacy kernel records no
  // prefix at all, so its whole prefix lands here).
  const prefixRows: ContextRow[] = (['prompt', 'tools', 'skills', 'instructions'] as const)
    .map((kind) => ({ key: `prefix:${kind}`, kind: `prefix-${kind}` as ContextRow['kind'], label: kind, tokens: toTokens(prefixChars.get(kind) ?? 0) }))
    .filter((row) => row.tokens > 0)

  const ordered = [
    ...prefixRows,
    ...(unattributedTokens ? [{ key: 'unattributed', kind: 'unattributed' as const, label: 'prefix', tokens: unattributedTokens }] : []),
    ...toolRows,
    ...rows,
    ...(freeTokens ? [{ key: 'free', kind: 'free' as const, label: 'free', tokens: freeTokens }] : []),
  ]
  return { rows: ordered, usedTokens, contextWindow, attributedTokens, unattributedTokens, freeTokens }
}
