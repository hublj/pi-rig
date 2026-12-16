// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useSubagentCounts } from '../../src/hooks/useSubagentCounts'
import type { PiRigApi, SessionRecord } from '../../src/types/api'

globalThis.IS_REACT_ACT_ENVIRONMENT = true
const sessions: SessionRecord[] = [
  { id: 'a', harness: 'pi', filePath: '/a.jsonl', projectPath: '/p', title: 'A', status: 'idle', depth: 0, createdAt: '', updatedAt: '' },
  { id: 'b', harness: 'omp', filePath: '/b.jsonl', projectPath: '/p', title: 'B', status: 'idle', depth: 0, createdAt: '', updatedAt: '' },
  { id: 'archived', harness: 'omp', filePath: '/old.jsonl', projectPath: '/p', title: 'Old', status: 'idle', depth: 0, createdAt: '', updatedAt: '', archived: true },
]
let root: Root
let host: HTMLDivElement
let counts: Record<string, number> = {}
beforeEach(() => { host = document.createElement('div'); document.body.append(host); root = createRoot(host); vi.useFakeTimers() })
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.useRealTimers() })

function Probe({ bridge }: { bridge: PiRigApi }) {
  counts = useSubagentCounts(bridge.subagents, sessions)
  return null
}

it('polls running subagent counts for active sessions and refreshes while visible', async () => {
  const runningCounts = vi.fn(async () => ({ '/a.jsonl': 2 }))
  const bridge = { subagents: { runningCounts } } as unknown as PiRigApi
  await act(async () => root.render(<Probe bridge={bridge} />))
  await act(async () => { await vi.advanceTimersByTimeAsync(1) })
  expect(runningCounts).toHaveBeenCalledWith([{ parent: '/a.jsonl', harness: 'pi' }, { parent: '/b.jsonl', harness: 'omp' }])
  expect(counts).toEqual({ '/a.jsonl': 2 })
  await act(async () => { await vi.advanceTimersByTimeAsync(4_000) })
  expect(runningCounts).toHaveBeenCalledTimes(2)
})