import { useMemo, useRef } from 'react'
import { coalesceAssistantTurns } from '@/lib/assistant-turns'
import type { ChildRosterView } from '@/components/ChildSessionRows'
import type { TranscriptMessage } from '@/types/api'
import type { ChildSession } from '@/types/subagents'

export interface ChildFleet {
  roster: Extract<ChildRosterView, { kind: 'ready' }>
  /** Children grouped under the message that was last in the turn that spawned them. */
  byMessage: Map<string, ChildSession[]>
  /** Children that arrived before any message existed, pinned to the conversation tail. */
  tail: ChildSession[]
}

/** Tool names a harness uses to hand work to a child agent. */
const DELEGATING_TOOL = /delegate|sub-?agent|spawn|^task$/i

/**
 * The messages that dispatched a child, oldest first. A transcript read back
 * from disk has no live roster to watch, so these calls are the only evidence
 * of which turn a child belongs to.
 */
function dispatchAnchors(messages: TranscriptMessage[]): string[] {
  const anchors: string[] = []
  for (const message of messages) {
    const dispatched = message.parts.some((part) => part.type === 'toolCall' && DELEGATING_TOOL.test(part.name))
    if (dispatched) anchors.push(message.id)
  }
  return anchors
}
/**
 * A child agent belongs to the turn that dispatched it, not to the session. The
 * roster carries no turn id, so a child is anchored on first sight — by an
 * unmatched delegating tool call when the transcript has one, otherwise by the
 * message that was last at that moment. From then on it travels with that
 * message when the turn scrolls, instead of hanging under the composer for the
 * rest of the session.
 */
export function useChildFleet(roster: ChildRosterView | undefined, messages: TranscriptMessage[], viewKey: string): ChildFleet | undefined {
  const store = useRef<{ key: string; anchors: Map<string, string> }>({ key: '', anchors: new Map() })
  return useMemo(() => {
    if (roster?.kind !== 'ready' || !roster.children.length) return undefined
    if (store.current.key !== viewKey) store.current = { key: viewKey, anchors: new Map() }
    // Anchor against turns, not raw messages: a later assistant message joining
    // the same turn disappears into its id, which would strand the card on an id
    // the transcript no longer renders.
    const turns = coalesceAssistantTurns(messages)
    const known = new Set(turns.map((message) => message.id))
    const lastId = turns.at(-1)?.id
    const anchors = store.current.anchors
    for (const [childId, anchor] of anchors) if (anchor && !known.has(anchor)) anchors.delete(childId)
    const claimed = new Set(anchors.values())
    const dispatch = dispatchAnchors(turns)
    const byMessage = new Map<string, ChildSession[]>()
    const tail: ChildSession[] = []
    roster.children.forEach((child, index) => {
      let anchor = anchors.get(child.id)
      if (!anchor) {
        // A delegating call nobody has claimed yet belongs to the next new child.
        const open = dispatch.find((id) => !claimed.has(id))
        anchor = open ?? dispatch[index] ?? lastId ?? ''
        anchors.set(child.id, anchor)
        if (anchor) claimed.add(anchor)
      }
      if (!anchor) { tail.push(child); return }
      const bucket = byMessage.get(anchor)
      if (bucket) bucket.push(child)
      else byMessage.set(anchor, [child])
    })
    return { roster, byMessage, tail }
  }, [roster, messages, viewKey])
}
