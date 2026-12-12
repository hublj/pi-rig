import { useMemo, useRef } from 'react'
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

/**
 * A child agent belongs to the turn that dispatched it, not to the session. The
 * roster carries no turn id, so each child is anchored to the last message the
 * first time it is seen; from then on it travels with that message when the
 * turn scrolls, instead of hanging under the composer for the rest of the
 * session.
 */
export function useChildFleet(roster: ChildRosterView | undefined, messages: TranscriptMessage[], viewKey: string): ChildFleet | undefined {
  const store = useRef<{ key: string; anchors: Map<string, string> }>({ key: '', anchors: new Map() })
  return useMemo(() => {
    if (roster?.kind !== 'ready' || !roster.children.length) return undefined
    if (store.current.key !== viewKey) store.current = { key: viewKey, anchors: new Map() }
    const lastId = messages.at(-1)?.id
    const byMessage = new Map<string, ChildSession[]>()
    const tail: ChildSession[] = []
    for (const child of roster.children) {
      let anchor = store.current.anchors.get(child.id)
      if (!anchor) {
        anchor = lastId ?? ''
        store.current.anchors.set(child.id, anchor)
      }
      if (!anchor) { tail.push(child); continue }
      const bucket = byMessage.get(anchor)
      if (bucket) bucket.push(child)
      else byMessage.set(anchor, [child])
    }
    return { roster, byMessage, tail }
  }, [roster, messages, viewKey])
}
