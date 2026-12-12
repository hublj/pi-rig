import { mergeTokenUsage } from './usage'
import type { SessionUsage, SessionUsageTokens, TranscriptMessage } from '../types/api'

/**
 * Share of the prompt the provider served from its cache. Every prompt token it
 * accounted for counts: fresh input, cache reads, and tokens written back into
 * the cache. Null when the turn recorded no prompt tokens at all.
 */
export function cacheHitRate(tokens: SessionUsageTokens | undefined | null): number | null {
  if (!tokens) return null
  const prompt = tokens.input + tokens.cacheRead + tokens.cacheWrite
  return prompt > 0 ? tokens.cacheRead / prompt : null
}

export interface CacheTurn {
  id: string
  /** 1-based position among the turns that reported usage. */
  turn: number
  /** What started the turn: the user message, flattened and shortened. */
  label?: string
  /** When the turn's first response landed, when the transcript records it. */
  at?: number
  tokens: SessionUsageTokens
  hitRate: number | null
  /** How many assistant responses the turn's totals add up. */
  responses: number
}

const MAX_TURN_LABEL_CHARS = 48

function timestampOf(message: TranscriptMessage): number | undefined {
  for (const value of [message.completedAt, message.timestamp]) {
    if (typeof value === 'number' && Number.isFinite(value)) return value
    if (typeof value === 'string') {
      const parsed = Date.parse(value)
      if (Number.isFinite(parsed)) return parsed
    }
  }
  return undefined
}

/** The user message that opened a turn, flattened to one readable line. */
function turnLabel(message: TranscriptMessage): string | undefined {
  for (const part of message.parts) {
    if (part.type !== 'text') continue
    const text = part.text.replace(/\s+/gu, ' ').trim()
    if (!text) continue
    return text.length > MAX_TURN_LABEL_CHARS ? `${text.slice(0, MAX_TURN_LABEL_CHARS)}…` : text
  }
  return undefined
}

/**
 * Turns as a person counts them: one user message and every response it drew,
 * with each turn's responses summed into one cache reading. A turn is labelled
 * with what started it so the panel reads as "which turn was that".
 */
export function cacheTurns(messages: readonly TranscriptMessage[], limit = 6): CacheTurn[] {
  const turns: CacheTurn[] = []
  let current: CacheTurn | undefined
  let pendingLabel: string | undefined
  let pendingAt: number | undefined

  for (const message of messages) {
    if (message.role === 'user') {
      current = undefined
      pendingLabel = turnLabel(message)
      pendingAt = timestampOf(message)
      continue
    }
    if (!message.usage) continue
    if (!current) {
      current = {
        id: message.id,
        turn: turns.length + 1,
        label: pendingLabel,
        at: pendingAt ?? timestampOf(message),
        tokens: message.usage,
        hitRate: cacheHitRate(message.usage),
        responses: 1,
      }
      turns.push(current)
      pendingLabel = undefined
      pendingAt = undefined
      continue
    }
    current.tokens = mergeTokenUsage(current.tokens, message.usage)
    current.hitRate = cacheHitRate(current.tokens)
    current.responses += 1
  }

  return turns.slice(-limit).reverse()
}

/**
 * Session totals: the live harness reading wins. A session opened from the
 * sidebar has no runtime, so its own turns are added up instead of showing
 * nothing.
 */
export function sessionCacheTokens(sessionUsage: SessionUsage | undefined, messages: readonly TranscriptMessage[]): SessionUsageTokens | undefined {
  if (sessionUsage?.tokens) return sessionUsage.tokens
  let total: SessionUsageTokens | undefined
  for (const message of messages) {
    if (message.usage) total = mergeTokenUsage(total, message.usage)
  }
  return total
}
