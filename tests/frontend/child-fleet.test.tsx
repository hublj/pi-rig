// @vitest-environment jsdom
import { createElement } from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { useChildFleet, type ChildFleet } from '../../src/hooks/useChildFleet'
import type { ChildRosterView } from '../../src/components/ChildSessionRows'
import type { MessagePart, TranscriptMessage } from '../../src/types/api'
import type { ChildSession } from '../../src/types/subagents'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

function child(id: string): ChildSession {
  return { id, title: 'delegate', status: 'complete', updatedAt: '' }
}

function call(name: string, args?: unknown, id?: string): MessagePart {
  return { type: 'toolCall', name, args, id }
}

function result(name: string, isError = false): MessagePart {
  return { type: 'toolResult', name, text: isError ? 'rejected' : 'Async: delegate [run]', isError }
}

function turn(id: string, parts: MessagePart[]): TranscriptMessage {
  return { id, role: 'assistant', parts }
}

function toolRow(id: string, part: MessagePart): TranscriptMessage {
  return { id, role: 'tool', parts: [part] }
}

function roster(children: ChildSession[]): ChildRosterView {
  return { kind: 'ready', parentFile: '/p.jsonl', children, truncated: false, onSelect: () => undefined }
}

let root: Root
let host: HTMLDivElement
let fleet: ChildFleet | undefined
beforeEach(() => { host = document.createElement('div'); document.body.append(host); root = createRoot(host) })
afterEach(async () => { await act(async () => root.unmount()); host.remove() })

function Probe({ rosterView, messages }: { rosterView: ChildRosterView; messages: TranscriptMessage[] }) {
  fleet = useChildFleet(rosterView, messages, 'view')
  return null
}

async function run(rosterView: ChildRosterView, messages: TranscriptMessage[]) {
  await act(async () => root.render(createElement(Probe, { rosterView, messages })))
  return fleet!
}

function idsAt(fleetView: ChildFleet, messageId: string): string[] {
  return (fleetView.byMessage.get(messageId) ?? []).map((entry) => entry.id)
}

describe('useChildFleet anchoring', () => {
  it('skips a status query and anchors the child to the spawn turn', async () => {
    const fleetView = await run(roster([child('c1')]), [
      turn('a1', [call('subagent', { action: 'status', id: 'run' })]),
      toolRow('r1', result('subagent')),
      turn('b1', [call('subagent', { agent: 'delegate', task: 'work' })]),
      toolRow('r2', result('subagent')),
    ])
    expect(idsAt(fleetView, 'a1')).toEqual([])
    expect(idsAt(fleetView, 'b1')).toEqual(['c1'])
    expect(fleetView.tail).toEqual([])
  })

  it('ignores the supervisor tool, which inspects children instead of starting one', async () => {
    const fleetView = await run(roster([child('c1')]), [
      turn('a1', [call('subagent_supervisor', { action: 'list' })]),
      toolRow('r1', result('subagent_supervisor')),
      turn('b1', [call('subagent', { agent: 'delegate', task: 'work' })]),
      toolRow('r2', result('subagent')),
    ])
    expect(idsAt(fleetView, 'a1')).toEqual([])
    expect(idsAt(fleetView, 'b1')).toEqual(['c1'])
  })

  it('does not spend an anchor on a spawn that was rejected', async () => {
    const fleetView = await run(roster([child('c1')]), [
      turn('a1', [call('subagent', { agent: 'delegate', task: 'first' })]),
      toolRow('r1', result('subagent', true)),
      turn('b1', [call('subagent', { agent: 'delegate', task: 'second' })]),
      toolRow('r2', result('subagent')),
    ])
    expect(idsAt(fleetView, 'a1')).toEqual([])
    expect(idsAt(fleetView, 'b1')).toEqual(['c1'])
  })

  it('keeps a parallel fleet on the turn that dispatched all of it', async () => {
    const fleetView = await run(roster([child('c1'), child('c2')]), [
      turn('a1', [call('subagent', { agent: 'delegate', task: 'one' }), call('subagent', { agent: 'delegate', task: 'two' })]),
      toolRow('r1', result('subagent')),
      toolRow('r2', result('subagent')),
    ])
    expect(idsAt(fleetView, 'a1')).toEqual(['c1', 'c2'])
    expect(fleetView.tail).toEqual([])
  })

  it('falls back to the conversation tail when no spawn turn survives', async () => {
    const fleetView = await run(roster([child('c1')]), [
      turn('a1', [call('subagent', { action: 'list' })]),
      toolRow('r1', result('subagent')),
      turn('b1', [{ type: 'text', text: 'done' }]),
    ])
    expect(idsAt(fleetView, 'b1')).toEqual(['c1'])
    expect(fleetView.tail).toEqual([])
  })
})