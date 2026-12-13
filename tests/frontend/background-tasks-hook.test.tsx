// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useBackgroundTasks, type BackgroundTasksController } from '../../src/hooks/useBackgroundTasks'
import type { PiRigApi, PrimeEventEnvelope } from '../../src/types/api'

let root: Root
let container: HTMLDivElement

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.restoreAllMocks()
})

function startEvent(toolCallId = 'call-1'): PrimeEventEnvelope {
  return {
    runtimeId: 'runtime-1',
    sessionFile: '/sessions/one.jsonl',
    event: { type: 'tool_execution_start', toolCallId, toolName: 'bash', args: { command: 'npm run build' }, timestamp: Date.now() },
  }
}

function fakeBridge(overrides: Partial<{ cancelBackgroundTask: PiRigApi['agent']['cancelBackgroundTask']; command: PiRigApi['agent']['command']; stop: PiRigApi['agent']['stop'] }> = {}) {
  let listener: ((envelope: PrimeEventEnvelope) => void) | undefined
  const cancelBackgroundTask = overrides.cancelBackgroundTask ?? vi.fn(async () => true)
  const command = overrides.command ?? vi.fn(async () => ({}))
  const stop = overrides.stop ?? vi.fn(async () => true)
  const bridge = {
    agent: {
      onEvent: (callback: (envelope: PrimeEventEnvelope) => void) => {
        listener = callback
        return () => { listener = undefined }
      },
      cancelBackgroundTask,
      command,
      stop,
    },
  } as unknown as PiRigApi
  return { bridge, emit: (envelope: PrimeEventEnvelope) => listener?.(envelope), cancelBackgroundTask, command, stop }
}

describe('useBackgroundTasks stop path', () => {
  it('cancels the real shell job and closes the turn when it was the last live row', async () => {
    const fake = fakeBridge()
    let latest: BackgroundTasksController | undefined
    function Harness() {
      latest = useBackgroundTasks(fake.bridge, { activeSessionFile: '/sessions/one.jsonl' })
      return <span>{latest.tasks.length}</span>
    }
    await act(async () => { root.render(<Harness />) })
    await act(async () => { fake.emit(startEvent()) })

    expect(latest?.tasks).toHaveLength(1)
    let stopped = false
    await act(async () => { stopped = await latest!.stop(latest!.tasks[0].id) })

    expect(stopped).toBe(true)
    expect(fake.cancelBackgroundTask).toHaveBeenCalledWith('runtime-1', 'call-1')
    expect(fake.command).toHaveBeenCalledWith('runtime-1', { type: 'abort' })
    expect(latest?.tasks[0].status).toBe('stopped')
  })

  it('does not abort the runtime while another background row is still live', async () => {
    const fake = fakeBridge()
    let latest: BackgroundTasksController | undefined
    function Harness() {
      latest = useBackgroundTasks(fake.bridge, { activeSessionFile: '/sessions/one.jsonl' })
      return null
    }
    await act(async () => { root.render(<Harness />) })
    await act(async () => {
      fake.emit(startEvent('call-1'))
      fake.emit(startEvent('call-2'))
    })
    expect(latest?.tasks).toHaveLength(2)
    await act(async () => { await latest!.stop(latest!.tasks[0].id) })

    expect(fake.cancelBackgroundTask).toHaveBeenCalledWith('runtime-1', 'call-1')
    expect(fake.command).not.toHaveBeenCalled()
  })

  it('falls back to the runtime abort only when no real PID is tracked', async () => {
    const fake = fakeBridge({ cancelBackgroundTask: vi.fn(async () => false) })
    let latest: BackgroundTasksController | undefined
    function Harness() {
      latest = useBackgroundTasks(fake.bridge, { activeSessionFile: '/sessions/one.jsonl' })
      return null
    }
    await act(async () => { root.render(<Harness />) })
    await act(async () => { fake.emit(startEvent()) })
    await act(async () => { await latest!.stop(latest!.tasks[0].id) })

    expect(fake.cancelBackgroundTask).toHaveBeenCalled()
    expect(fake.command).toHaveBeenCalledWith('runtime-1', { type: 'abort' })
  })
})
