// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ChildSessionRows, childDepth } from '../../src/components/ChildSessionRows'
import { useChildWorkspace } from '../../src/hooks/useChildWorkspace'
import type { HarnessId, PiRigApi, SessionRecord } from '../../src/types/api'
import type { ChildRoster, ChildSession } from '../../src/types/subagents'

globalThis.IS_REACT_ACT_ENVIRONMENT = true
const baseParent: SessionRecord = { id: 'parent', harness: 'omp', filePath: '/parent.jsonl', projectPath: '/project', title: 'Parent', status: 'running', depth: 0, createdAt: '', updatedAt: '' }
const child: ChildSession = { id: 'child', title: 'Check Git', status: 'running', updatedAt: '' }
let root: Root
let host: HTMLDivElement
let state: ReturnType<typeof useChildWorkspace>
beforeEach(() => { host = document.createElement('div'); document.body.append(host); root = createRoot(host); vi.useFakeTimers() })
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.useRealTimers() })
function Probe({ bridge, harness = 'omp', parent = { ...baseParent, harness }, visible = true, rosterVisible = true }: { bridge: PiRigApi; harness?: HarnessId; parent?: SessionRecord; visible?: boolean; rosterVisible?: boolean }) {
  state = useChildWorkspace({ bridge, parent, harness, visible, rosterVisible, compact: false, setSidebarOpen: () => undefined })
  return state.roster ? <ChildSessionRows roster={state.roster} /> : null
}

it.each<HarnessId>(['pi', 'omp'])('requests the child roster for %s while the session is on screen', async (harness) => {
  const list = vi.fn(async () => ({ supported: true, children: [child], truncated: false }) as ChildRoster)
  const bridge = { subagents: { list, history: vi.fn() } } as unknown as PiRigApi
  await act(async () => root.render(<Probe bridge={bridge} harness={harness} />))
  await act(async () => { await vi.advanceTimersByTimeAsync(1) })
  expect(list).toHaveBeenCalledWith(baseParent.filePath, harness)
  expect(state.roster?.kind).toBe('ready')
  expect(host.textContent).toContain('Check Git')
})

it('uses the session harness instead of a mismatched global harness for roster and history', async () => {
  const piParent: SessionRecord = { ...baseParent, harness: 'pi' }
  const list = vi.fn(async () => ({ supported: true, children: [child], truncated: false }) as ChildRoster)
  const history = vi.fn(async () => ({ messages: [], newerCursor: 'tail', reset: false, truncated: false }))
  const bridge = { subagents: { list, history } } as unknown as PiRigApi
  await act(async () => root.render(<Probe bridge={bridge} harness="omp" parent={piParent} />))
  await act(async () => { await vi.advanceTimersByTimeAsync(1) })
  expect(list).toHaveBeenCalledWith(piParent.filePath, 'pi')
  await act(async () => host.querySelector<HTMLButtonElement>('.child-session-row')!.click())
  expect(history).toHaveBeenCalledWith(piParent.filePath, child.id, undefined, 'pi')
})

it('requests nothing without an open session', async () => {
  const list = vi.fn()
  const bridge = { subagents: { list, history: vi.fn() } } as unknown as PiRigApi
  await act(async () => root.render(<Probe bridge={bridge} visible={false} />))
  expect(state.roster).toBeUndefined()
  expect(host.textContent).toBe('')
  expect(list).not.toHaveBeenCalled()
})

it('ignores in-flight roster responses after switching away and stops polling', async () => {
  let resolve!: (roster: ChildRoster) => void
  const list = vi.fn(() => new Promise<ChildRoster>((accept) => { resolve = accept }))
  const bridge = { subagents: { list, history: vi.fn() } } as unknown as PiRigApi
  await act(async () => root.render(<Probe bridge={bridge} />))
  await act(async () => vi.advanceTimersByTime(9_000))
  expect(list).toHaveBeenCalledOnce()
  await act(async () => root.render(<Probe bridge={bridge} visible={false} />))
  await act(async () => resolve({ supported: true, children: [child], truncated: false }))
  await act(async () => vi.advanceTimersByTime(9_000))
  expect(host.textContent).toBe('')
  expect(state.isOpen).toBe(false)
  expect(list).toHaveBeenCalledOnce()
})

it('bounds ancestry even if roster relationships contain a cycle', () => {
  const second = { ...child, id: 'second', parentId: child.id }
  expect(childDepth({ ...child, parentId: second.id }, [{ ...child, parentId: second.id }, second])).toBe(1)
})

it('polls only while the roster or its selected child is visible', async () => {
  const list = vi.fn().mockResolvedValue({ supported: true, children: [child], truncated: false })
  const bridge = { subagents: { list, history: vi.fn().mockResolvedValue({ messages: [], newerCursor: 'tail', reset: false, truncated: false }) } } as unknown as PiRigApi
  await act(async () => root.render(<Probe bridge={bridge} rosterVisible={false} />))
  await act(async () => vi.advanceTimersByTime(9_000))
  expect(list).not.toHaveBeenCalled()
  await act(async () => root.render(<Probe bridge={bridge} />))
  await act(async () => host.querySelector<HTMLButtonElement>('.child-session-row')!.click())
  await act(async () => root.render(<Probe bridge={bridge} rosterVisible={false} />))
  const viewedCalls = list.mock.calls.length
  await act(async () => vi.advanceTimersByTime(3_000))
  expect(list).toHaveBeenCalledTimes(viewedCalls + 1)
})
