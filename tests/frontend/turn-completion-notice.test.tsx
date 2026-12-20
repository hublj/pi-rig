// @vitest-environment jsdom

import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAgentEvents, type TurnCompletionNotice } from '../../src/hooks/useAgentEvents'
import type { AgentEventEnvelope, PiRigApi } from '../../src/types/api'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const ignore = () => undefined
const refreshGit = async () => undefined
let container: HTMLDivElement
let root: Root

function harness(initial: { activeRuntime?: string, visibleSession?: string, activeVisible?: boolean } = {}) {
  let emitEvent: ((envelope: AgentEventEnvelope) => void) | undefined
  const bridge = {
    agent: {
      onEvent: (callback: (envelope: AgentEventEnvelope) => void) => {
        emitEvent = callback
        return () => { emitEvent = undefined }
      },
    },
  } as unknown as PiRigApi
  const runtimeIdRef = { current: initial.activeRuntime ?? 'runtime-a' }
  const runtimeSessionsRef = {
    current: new Map([['runtime-a', '/sessions/a.jsonl'], ['runtime-b', '/sessions/b.jsonl']]),
  }
  const workspaceRef = { current: { sessionFile: initial.visibleSession ?? '/sessions/a.jsonl' } }
  const notices: TurnCompletionNotice[] = []
  const onTurnComplete = (notice: TurnCompletionNotice) => { notices.push(notice) }
  let activeVisible = initial.activeVisible ?? true

  function Probe({ activeSessionVisible }: { activeSessionVisible: boolean }) {
    useAgentEvents({
      bridge,
      runtimeIdRef,
      runtimeSessionsRef: runtimeSessionsRef as never,
      workspaceRef: workspaceRef as never,
      setSessions: ignore,
      setRuntime: ignore,
      dropPendingSteers: ignore,
      detachRuntime: ignore,
      queueAgentEvent: ignore,
      reconcileTranscriptForEvent: ignore,
      showExtensionUi: ignore,
      clearExtensionUi: ignore,
      refreshGit,
      refreshGitOnTerminalEvent: false,
      activeSessionVisible,
      onTurnComplete,
    })
    return null
  }

  async function mount(): Promise<void> {
    await act(async () => {
      root.render(createElement(Probe, { activeSessionVisible: activeVisible }))
    })
  }
  async function setActiveVisible(next: boolean): Promise<void> {
    activeVisible = next
    await act(async () => {
      root.render(createElement(Probe, { activeSessionVisible: activeVisible }))
    })
  }
  function emit(runtimeId: string, event: Record<string, unknown>): void {
    emitEvent?.({ runtimeId, event })
  }
  return { runtimeIdRef, runtimeSessionsRef, workspaceRef, notices, mount, setActiveVisible, emit }
}

beforeEach(() => {
  vi.useFakeTimers()
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => { root.unmount() })
  container.remove()
  vi.useRealTimers()
})

describe('turn completion notices', () => {
  it('announces a finished visible turn once after the retry grace delay', async () => {
    const app = harness()
    await app.mount()
    act(() => { app.emit('runtime-a', { type: 'agent_end' }) })
    act(() => { vi.advanceTimersByTime(799) })
    expect(app.notices).toEqual([])
    act(() => { vi.advanceTimersByTime(1) })
    expect(app.notices).toEqual([{ sessionFile: '/sessions/a.jsonl', visible: true }])
  })

  it('announces a background runtime finishing while another chat is on screen', async () => {
    const app = harness({ activeRuntime: 'runtime-a', visibleSession: '/sessions/a.jsonl' })
    await app.mount()
    act(() => { app.emit('runtime-b', { type: 'agent_end' }) })
    act(() => { vi.advanceTimersByTime(800) })
    expect(app.notices).toEqual([{ sessionFile: '/sessions/b.jsonl', visible: false }])
  })

  it('marks the notice hidden when the user left the chat during the delay', async () => {
    const app = harness()
    await app.mount()
    act(() => { app.emit('runtime-a', { type: 'agent_end' }) })
    await app.setActiveVisible(false)
    act(() => { vi.advanceTimersByTime(800) })
    expect(app.notices).toEqual([{ sessionFile: '/sessions/a.jsonl', visible: false }])
  })

  it('cancels the pending notice when an auto-retry continues the turn', async () => {
    const app = harness()
    await app.mount()
    act(() => { app.emit('runtime-a', { type: 'agent_end' }) })
    act(() => { vi.advanceTimersByTime(500) })
    act(() => { app.emit('runtime-a', { type: 'auto_retry_start', attempt: 1 }) })
    act(() => { vi.advanceTimersByTime(2000) })
    expect(app.notices).toEqual([])

    act(() => {
      app.emit('runtime-a', { type: 'agent_start' })
      app.emit('runtime-a', { type: 'agent_end' })
    })
    act(() => { vi.advanceTimersByTime(800) })
    expect(app.notices).toEqual([{ sessionFile: '/sessions/a.jsonl', visible: true }])
  })

  it.each(['agent_start', 'turn_start', 'runtime_exit'])('cancels a pending notice on %s', async (type) => {
    const app = harness()
    await app.mount()
    act(() => { app.emit('runtime-a', { type: 'agent_end' }) })
    act(() => { vi.advanceTimersByTime(300) })
    act(() => { app.emit('runtime-a', { type }) })
    act(() => { vi.advanceTimersByTime(1000) })
    expect(app.notices).toEqual([])
  })

  it('drops a pending notice when the hook unmounts', async () => {
    const app = harness()
    await app.mount()
    act(() => { app.emit('runtime-a', { type: 'agent_end' }) })
    act(() => { root.unmount() })
    act(() => { vi.advanceTimersByTime(2000) })
    expect(app.notices).toEqual([])
  })
})