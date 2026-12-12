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
  /** Completion time when the transcript records one. */
  at?: number
  tokens: SessionUsageTokens
  hitRate: number | null
}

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

/** The most recent turns that reported usage, newest first. */
export function cacheTurns(messages: readonly TranscriptMessage[], limit = 6): CacheTurn[] {
  const turns: CacheTurn[] = []
  for (const message of messages) {
    if (!message.usage) continue
    turns.push({ id: message.id, turn: turns.length + 1, at: timestampOf(message), tokens: message.usage, hitRate: cacheHitRate(message.usage) })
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
