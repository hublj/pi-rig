import type { TranscriptMessage } from '@/types/api'

/**
 * Consecutive assistant messages read as one turn, and the group keeps the id of
 * its first message. That stability is what lets anything anchored to a turn —
 * a dispatched child, a scroll mark — survive later messages joining it, so
 * callers that anchor by message id must group first.
 */
export function coalesceAssistantTurns(messages: TranscriptMessage[]): TranscriptMessage[] {
  let changed = false
  const grouped: TranscriptMessage[] = []
  for (const message of messages) {
    const previous = grouped.at(-1)
    if (message.role !== 'assistant' || previous?.role !== 'assistant') {
      grouped.push(message)
      continue
    }
    changed = true
    const streaming = Boolean(previous.streaming || message.streaming)
    grouped[grouped.length - 1] = {
      ...previous,
      completedAt: streaming ? undefined : message.completedAt ?? previous.completedAt,
      streaming,
      parts: [...previous.parts, ...message.parts],
    }
  }
  return changed ? grouped : messages
}
