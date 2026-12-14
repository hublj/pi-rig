import { useMemo, useRef } from 'react'
import { coalesceAssistantTurns } from '@/lib/assistant-turns'
import type { ChildRosterView } from '@/components/ChildSessionRows'
import type { MessagePart, TranscriptMessage } from '@/types/api'
import type { ChildSession } from '@/types/subagents'

export interface ChildFleet {
  roster: Extract<ChildRosterView, { kind: 'ready' }>
  /** Children grouped under the message that was last in the turn that spawned them. */
  byMessage: Map<string, ChildSession[]>
  /** Children that arrived before any message existed, pinned to the conversation tail. */
  tail: ChildSession[]
}

type ToolCall = Extract<MessagePart, { type: 'toolCall' }>

/** Tool names a harness uses to hand work to a child agent. */
const DELEGATING_TOOL = /^(delegate|sub-?agent|task|spawn(_agent)?)$/i

/**
 * Pi's one subagent tool also answers status, list and wait questions without
 * spawning anything; OMP's task and the delegate aliases have no action field.
 */
const NON_SPAWN_ACTION = /^(status|list|wait|result|results|inspect|logs?|cancel|kill|stop|close|resume)$/i

function isSpawnCall(part: ToolCall): boolean {
  if (!DELEGATING_TOOL.test(part.name)) return false
  const args = part.args
  if (!args || typeof args !== 'object') return true
  const action = (args as Record<string, unknown>).action
  return !(typeof action === 'string' && NON_SPAWN_ACTION.test(action.trim()))
}

interface DispatchSlot {
  id: string
  /** How many children this turn started: one per spawn that came back clean. */
  slots: number
}

/**
 * The turns that actually spawned a child, oldest first. A call only holds a
 * slot once its result arrives without an error: a rejected spawn (subagents
 * disabled) and a status query leave no child behind, and counting them would
 * push every later card onto the wrong turn.
 */
function dispatchAnchors(turns: TranscriptMessage[]): DispatchSlot[] {
  const pending: Array<{ id: string; name: string }> = []
  const order: string[] = []
  const slots = new Map<string, number>()
  for (const turn of turns) {
    for (const part of turn.parts) {
      if (part.type === 'toolCall') {
        if (!isSpawnCall(part)) continue
        pending.push({ id: turn.id, name: part.name })
        if (!order.includes(turn.id)) order.push(turn.id)
      } else if (part.type === 'toolResult') {
        if (!part.name || !DELEGATING_TOOL.test(part.name)) continue
        const index = pending.findIndex((entry) => entry.name === part.name)
        if (index < 0) continue
        const [entry] = pending.splice(index, 1)
        if (!part.isError) slots.set(entry.id, (slots.get(entry.id) ?? 0) + 1)
      }
    }
  }
  return order.map((id) => ({ id, slots: slots.get(id) ?? 0 }))
}

/**
 * A child agent belongs to the turn that dispatched it, not to the session. The
 * roster carries no turn id, so a child is anchored on first sight — by an
 * unmatched spawning tool call when the transcript has one, otherwise by the
 * message that was last at that moment. A turn that spawned several children
 * keeps as many children as it has clean spawns. From then on a child travels
 * with that message when the turn scrolls, instead of hanging under the composer
 * for the rest of the session.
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
    const dispatch = dispatchAnchors(turns)
    const claimed = new Map<string, number>()
    const byMessage = new Map<string, ChildSession[]>()
    const tail: ChildSession[] = []
    roster.children.forEach((child) => {
      let anchor = anchors.get(child.id)
      if (!anchor) {
        const open = dispatch.find((entry) => (claimed.get(entry.id) ?? 0) < entry.slots)
        anchor = open?.id ?? lastId ?? ''
        anchors.set(child.id, anchor)
      }
      if (anchor) claimed.set(anchor, (claimed.get(anchor) ?? 0) + 1)
      if (!anchor) { tail.push(child); return }
      const bucket = byMessage.get(anchor)
      if (bucket) bucket.push(child)
      else byMessage.set(anchor, [child])
    })
    return { roster, byMessage, tail }
  }, [roster, messages, viewKey])
}