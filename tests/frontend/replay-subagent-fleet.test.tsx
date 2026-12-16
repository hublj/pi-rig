// @vitest-environment jsdom
import { createElement, act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { useChildFleet, type ChildFleet } from '../../src/hooks/useChildFleet'
import { coalesceAssistantTurns } from '../../src/lib/assistant-turns'
import type { ChildRosterView } from '../../src/components/ChildSessionRows'
import type { MessagePart, TranscriptMessage } from '../../src/types/api'
import type { ChildSession } from '../../src/types/subagents'
import { renderTranscriptLines } from '../../electron/main/sessions/transcript'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

/**
 * Replays recorded sessions taken from this machine's real harness folders.
 * The fixtures keep the records that decide ownership — the delegation calls,
 * their results and the child task texts — and drop the rest of the prose.
 * When a change breaks how children are grouped, these cases fail first.
 */
const FIXTURES = join(__dirname, '..', 'fixtures', 'regressions')

interface RecordedChild {
  id: string
  title: string
  status: 'complete' | 'failed' | 'running' | 'unknown'
  task: string
  updatedAt: string
}

function fixtureLines(name: string): string[] {
  return readFileSync(join(FIXTURES, name, 'session.jsonl'), 'utf8').split('\n').filter(Boolean)
}

function fixtureChildren(name: string): RecordedChild[] {
  return JSON.parse(readFileSync(join(FIXTURES, name, 'children.json'), 'utf8')) as RecordedChild[]
}

async function renderFixture(name: string): Promise<TranscriptMessage[]> {
  const lines = fixtureLines(name)
  const dialect = { isRenderable: (entry: Record<string, unknown>) => entry.type === 'message' || entry.type === 'compaction' }
  return renderTranscriptLines((async function* () { yield* lines })(), false, dialect)
}

function roster(children: RecordedChild[]): ChildRosterView {
  return {
    kind: 'ready',
    parentFile: '/recorded/session.jsonl',
    children: children.map((child) => ({ ...child }) as ChildSession),
    truncated: false,
    onSelect: () => undefined,
  }
}

let root: Root
let host: HTMLDivElement
let fleet: ChildFleet | undefined
beforeEach(() => { host = document.createElement('div'); document.body.append(host); root = createRoot(host) })
afterEach(async () => { await act(async () => root.unmount()); host.remove() })

function Probe({ rosterView, messages }: { rosterView: ChildRosterView; messages: TranscriptMessage[] }) {
  fleet = useChildFleet(rosterView, messages, 'replay')
  return null
}

async function run(rosterView: ChildRosterView, messages: TranscriptMessage[]): Promise<ChildFleet> {
  await act(async () => root.render(createElement(Probe, { rosterView, messages })))
  return fleet!
}

function keyOf(value: string | undefined): string {
  return (value ?? '')
    .replace(/^\s*(task|任务)\s*[:：]\s*/i, '')
    .replace(/^complete assignment thoroughly\s*:?\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
}

function delegating(part: MessagePart): part is Extract<MessagePart, { type: 'toolCall' }> {
  return part.type === 'toolCall' && /^(subagent|task|delegate)$/i.test(part.name)
}

function isSpawn(part: MessagePart): boolean {
  if (!delegating(part)) return false
  const action = part.args && typeof part.args === 'object' ? (part.args as Record<string, unknown>).action : undefined
  return !(typeof action === 'string' && /^(status|list|wait|result|results|inspect|logs?|cancel|kill|stop|close|resume)$/i.test(action.trim()))
}

function spawnTexts(part: Extract<MessagePart, { type: 'toolCall' }>): string[] {
  const args = part.args && typeof part.args === 'object' ? (part.args as Record<string, unknown>) : {}
  if (Array.isArray(args.tasks)) {
    return args.tasks
      .map((entry) => (entry && typeof entry === 'object' ? (entry as Record<string, unknown>) : {}))
      .map((task) => (typeof task.task === 'string' ? task.task : typeof task.prompt === 'string' ? task.prompt : ''))
      .filter(Boolean)
  }
  for (const key of ['task', 'prompt', 'description', 'instruction']) {
    if (typeof args[key] === 'string' && (args[key] as string).trim()) return [args[key] as string]
  }
  return []
}

interface SpawnTurn { id: string; capacity: number; keys: string[]; rejected: boolean }

/**
 * The dispatch turns of a replay, with the capacity each one really has. A call
 * whose result came back rejected never started a child, so it adds no slot.
 */
function spawnTurns(messages: TranscriptMessage[]): SpawnTurn[] {
  const turns: SpawnTurn[] = []
  for (const turn of coalesceAssistantTurns(messages)) {
    const calls = turn.parts.filter(isSpawn)
    if (!calls.length) continue
    const keys: string[] = []
    let capacity = 0
    let accepted = 0
    let rejected = 0
    const pending: Array<{ texts: string[] }> = []
    for (const part of turn.parts) {
      if (isSpawn(part)) {
        const call = part as Extract<MessagePart, { type: 'toolCall' }>
        pending.push({ texts: spawnTexts(call) })
        continue
      }
      if (part.type !== 'toolResult' || !/^(subagent|task|delegate)$/i.test(part.name ?? '')) continue
      const call = pending.shift()
      if (!call) continue
      if (part.isError) { rejected += 1; continue }
      accepted += 1
      capacity += Math.max(1, call.texts.length)
      keys.push(...call.texts.map(keyOf).filter((key) => key.length >= 4))
    }
    // A call still running has not produced a child yet, but it may: count the
    // slots it asked for so a later arrival is never treated as overflow.
    for (const call of pending) {
      capacity += Math.max(1, call.texts.length)
      keys.push(...call.texts.map(keyOf).filter((key) => key.length >= 4))
    }
    turns.push({ id: turn.id, capacity, keys, rejected: accepted === 0 && rejected > 0 })
  }
  return turns
}

describe('replay: Pi subagent fan-out ownership', () => {
  it('keeps every child of the recorded session on a turn that could have started it', async () => {
    const children = fixtureChildren('pi-subagent-fanout')
    const messages = await renderFixture('pi-subagent-fanout')
    const fleetView = await run(roster(children), messages)
    const turns = spawnTurns(messages)
    const distribution = turns.map((turn) => (fleetView.byMessage.get(turn.id) ?? []).length)

    // Nothing may vanish, and nothing may be parked under the composer.
    expect(fleetView.tail).toEqual([])
    expect(distribution.reduce((total, count) => total + count, 0)).toBe(children.length)

    for (const turn of turns) {
      const bucket = fleetView.byMessage.get(turn.id) ?? []
      // A turn can never hold more children than it asked for: this is the exact
      // failure of 1.0.27, where three children crowded a one-slot turn.
      expect(bucket.length, `turn ${turn.id} capacity`).toBeLessThanOrEqual(turn.capacity)
      if (turn.rejected) expect(bucket.length, `rejected turn ${turn.id}`).toBe(0)
      for (const child of bucket) {
        const key = keyOf(child.task)
        if (!key) continue
        expect(turn.keys.some((entry) => key === entry || key.includes(entry)), `${child.id} under ${turn.id}`).toBe(true)
      }
    }
  })

  it('records the distribution this session actually produced', async () => {
    const children = fixtureChildren('pi-subagent-fanout')
    const messages = await renderFixture('pi-subagent-fanout')
    const fleetView = await run(roster(children), messages)
    const pairs = spawnTurns(messages).map((turn) => [turn.capacity, (fleetView.byMessage.get(turn.id) ?? []).length])
    // Capacity vs. assigned children, turn by turn. Every turn is full and none
    // overflows; a regression that merges or shifts cards changes these numbers.
    expect(pairs).toEqual([[1, 1], [3, 3], [4, 4], [1, 1], [3, 3], [6, 6], [1, 1], [6, 6]])
  })
})

describe('replay: Pi parallel workflow fan-out', () => {
  it('keeps every recorded workflow child on one of the two spawn turns', async () => {
    const children = fixtureChildren('pi-workflow-subagents')
    const messages = await renderFixture('pi-workflow-subagents')
    const fleetView = await run(roster(children), messages)
    const turns = coalesceAssistantTurns(messages)
    const workflowTaskCount = (part: MessagePart): number => {
      if (part.type !== 'toolCall' || !/^subagent$/i.test(part.name)) return 0
      const args = part.args && typeof part.args === 'object' ? (part.args as Record<string, unknown>) : {}
      const nested = args.args && typeof args.args === 'object' ? (args.args as Record<string, unknown>) : undefined
      const tasks = Array.isArray(args.tasks) ? args.tasks : Array.isArray(nested?.tasks) ? nested.tasks : undefined
      return tasks?.length ?? 0
    }
    const spawnTurns = turns.filter((turn) => turn.parts.some((part) => workflowTaskCount(part) > 0))
    expect(spawnTurns).toHaveLength(2)
    expect(spawnTurns.map((turn) => (fleetView.byMessage.get(turn.id) ?? []).length)).toEqual([3, 12])
    expect(fleetView.tail).toEqual([])
    expect([...fleetView.byMessage.values()].flat()).toHaveLength(children.length)

    const managementTurns = turns.filter((turn) => !spawnTurns.includes(turn)
      && turn.parts.some((part) => part.type === 'toolCall' && /^subagent$/i.test(part.name)))
    expect(managementTurns.length).toBeGreaterThan(0)
    for (const turn of managementTurns) {
      expect(fleetView.byMessage.get(turn.id) ?? [], `management turn ${turn.id}`).toEqual([])
    }
  })
})

describe('replay: OMP task fan-out', () => {
  it('keeps a single task call with three tasks in one card', async () => {
    const children = fixtureChildren('omp-subagent-fanout')
    const messages = await renderFixture('omp-subagent-fanout')
    const fleetView = await run(roster(children), messages)
    const turns = spawnTurns(messages)
    expect(turns).toHaveLength(1)
    expect((fleetView.byMessage.get(turns[0].id) ?? []).map((child) => child.id).sort()).toEqual(['QuickA', 'QuickB', 'QuickC'])
    expect(fleetView.tail).toEqual([])
  })
})