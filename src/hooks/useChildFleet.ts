import { useMemo } from 'react'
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
 * Pi's subagent tool uses any non-empty `action` for management/control and
 * omits it to execute; OMP's task tool never carries an action. Keep explicit
 * spawn verbs working for other delegating tools, but never let calls such as
 * `children.list`, `status` or `resume` spend a turn's capacity.
 */
const SPAWN_ACTION = /^(spawn|run|start|launch|execute|dispatch|delegate|create)$/i

function isSpawnCall(part: ToolCall): boolean {
  if (!DELEGATING_TOOL.test(part.name)) return false
  const args = part.args
  if (!args || typeof args !== 'object') return true
  const action = (args as Record<string, unknown>).action
  if (typeof action !== 'string' || !action.trim()) return true
  return SPAWN_ACTION.test(action.trim())
}

function firstText(...values: unknown[]): string | undefined {
  for (const value of values) if (typeof value === 'string' && value.trim()) return value
  return undefined
}

const NESTED_ARG_KEYS = ['args', 'options', 'params'] as const

function chainEntries(chain: unknown[]): unknown[] {
  const entries: unknown[] = []
  for (const step of chain) {
    if (!step || typeof step !== 'object') continue
    const record = step as Record<string, unknown>
    if (Array.isArray(record.parallel)) entries.push(...record.parallel)
    else entries.push(record)
  }
  return entries
}

/**
 * One child per entry in a parallel `tasks` list or sequential `chain`. Pi's
 * workflow calls wrap those under nested `args` (`{ workflow: "parallel",
 * args: { tasks: [...] } }`), while OMP and structured workflows keep them at
 * the top level, so unwrap the containers a workflow may use.
 */
function childEntries(args: unknown, depth = 0): unknown[] | undefined {
  if (!args || typeof args !== 'object' || Array.isArray(args) || depth > 3) return undefined
  const record = args as Record<string, unknown>
  if (Array.isArray(record.tasks)) return record.tasks
  if (Array.isArray(record.chain)) return chainEntries(record.chain)
  for (const key of NESTED_ARG_KEYS) {
    const nested = record[key]
    if (nested && typeof nested === 'object' && !Array.isArray(nested)) {
      const found = childEntries(nested, depth + 1)
      if (found) return found
    }
  }
  return undefined
}

function singleTaskText(value: unknown, depth = 0): string | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value) || depth > 3) return undefined
  const record = value as Record<string, unknown>
  const direct = firstText(record.task, record.prompt, record.description, record.instruction)
  if (direct) return direct
  for (const key of NESTED_ARG_KEYS) {
    const nested = singleTaskText(record[key], depth + 1)
    if (nested) return nested
  }
  return undefined
}

function entryText(entry: unknown): string | undefined {
  return singleTaskText(entry)
}

/**
 * The task texts one call hands out, plus how many children it can start. OMP
 * fans a single `task` call into a list, every other harness starts one child
 * per call, and Pi's workflow wrapper nests its task list under `args`.
 */
function spawnPlan(args: unknown): { texts: string[]; slots: number } {
  const entries = childEntries(args)
  if (entries) {
    return {
      texts: entries.map(entryText).filter((text): text is string => Boolean(text)),
      slots: Math.max(1, entries.length),
    }
  }
  const text = singleTaskText(args)
  return { texts: text ? [text] : [], slots: 1 }
}

/** Whitespace-free task text, with the framing each harness adds to the roster. */
function taskKey(value: string | undefined): string {
  if (!value) return ''
  return value
    .replace(/^\s*(task|任务)\s*[:：]\s*/i, '')
    .replace(/^complete assignment thoroughly\s*:?\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
}

interface SpawnCall {
  /** Turn that made the call. */
  id: string
  /** One entry per child the call could start, oldest task first. */
  texts: string[]
  /** A fan-out list starts one child per entry; anything else starts one. */
  slots: number
}

interface SpawnText {
  key: string
  turnId: string
  taken: boolean
}

/**
 * The turns that actually spawned a child, oldest first. A call only counts
 * once its result arrives without an error: a rejected spawn (subagents
 * disabled) and a status query leave no child behind, and counting them would
 * push every later card onto the wrong turn.
 */
function dispatchAnchors(turns: TranscriptMessage[]): SpawnCall[] {
  const pending: Array<{ turnId: string; name: string; texts: string[]; slots: number }> = []
  const calls: SpawnCall[] = []
  for (const turn of turns) {
    for (const part of turn.parts) {
      if (part.type === 'toolCall') {
        if (!isSpawnCall(part)) continue
        const plan = spawnPlan(part.args)
        pending.push({ turnId: turn.id, name: part.name, texts: plan.texts, slots: plan.slots })
      } else if (part.type === 'toolResult') {
        if (!part.name || !DELEGATING_TOOL.test(part.name)) continue
        const index = pending.findIndex((entry) => entry.name === part.name)
        if (index < 0) continue
        const [entry] = pending.splice(index, 1)
        if (!part.isError) calls.push({ id: entry.turnId, texts: entry.texts, slots: entry.slots })
      }
    }
  }
  const order = new Map(turns.map((turn, index) => [turn.id, index]))
  return calls.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0))
}

/**
 * A child agent belongs to the turn that dispatched it, not to the session. The
 * roster carries no turn id, and Pi finishes its children out of order, so the
 * task text is what ties a child back to its call; the turn's clean spawns are
 * the fallback budget. A turn that fanned out several children keeps as many as
 * it started. From then on a child travels with that message when the
 * transcript scrolls, instead of hanging under the composer.
 */
export function useChildFleet(roster: ChildRosterView | undefined, messages: TranscriptMessage[], viewKey: string): ChildFleet | undefined {
  return useMemo(() => {
    void viewKey
    if (roster?.kind !== 'ready' || !roster.children.length) return undefined
    // Anchor against turns, not raw messages: a later assistant message joining
    // the same turn disappears into its id, which would strand the card on an id
    // the transcript no longer renders.
    const turns = coalesceAssistantTurns(messages)
    const lastId = turns.at(-1)?.id
    const calls = dispatchAnchors(turns)
    const capacity = new Map<string, number>()
    for (const call of calls) capacity.set(call.id, (capacity.get(call.id) ?? 0) + call.slots)
    const used = new Map<string, number>()
    const anchors = new Map<string, string>()
    const texts: SpawnText[] = []
    for (const call of calls) {
      for (const text of call.texts) {
        const key = taskKey(text)
        if (key.length >= 4) texts.push({ key, turnId: call.id, taken: false })
      }
    }
    // Oldest first, so a late-arriving sibling can never steal the slot that
    // belongs to a child the roster already reported.
    const ordered = [...roster.children].sort((a, b) => (a.updatedAt ?? '').localeCompare(b.updatedAt ?? ''))
    const unresolved: ChildSession[] = []
    for (const child of ordered) {
      const key = taskKey(child.task)
      const hit = key ? texts.find((entry) => !entry.taken && (key === entry.key || key.includes(entry.key))) : undefined
      if (!hit) { unresolved.push(child); continue }
      hit.taken = true
      used.set(hit.turnId, (used.get(hit.turnId) ?? 0) + 1)
      anchors.set(child.id, hit.turnId)
    }
    for (const child of unresolved) {
      const open = calls.find((call) => (used.get(call.id) ?? 0) < (capacity.get(call.id) ?? 0))
      const anchor = open?.id ?? lastId ?? ''
      if (open) used.set(open.id, (used.get(open.id) ?? 0) + 1)
      if (anchor) anchors.set(child.id, anchor)
      else anchors.set(child.id, '')
    }
    const byMessage = new Map<string, ChildSession[]>()
    const tail: ChildSession[] = []
    for (const child of roster.children) {
      const anchor = anchors.get(child.id) ?? ''
      if (!anchor) { tail.push(child); continue }
      const bucket = byMessage.get(anchor)
      if (bucket) bucket.push(child)
      else byMessage.set(anchor, [child])
    }
    return { roster, byMessage, tail }
  }, [roster, messages, viewKey])
}