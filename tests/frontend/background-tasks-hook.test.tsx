// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useBackgroundTasks, type BackgroundTasksController } from '../../src/hooks/useBackgroundTasks'
import type { PiRigApi, AgentEventEnvelope } from '../../src/types/api'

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

function startEvent(toolCallId = 'call-1'): AgentEventEnvelope {
  return {
    runtimeId: 'runtime-1',
    sessionFile: '/sessions/one.jsonl',
    event: { type: 'tool_execution_start', toolCallId, toolName: 'bash', args: { command: 'npm run build' }, timestamp: Date.now() },
  }
}

function fakeBridge(overrides: Partial<{ cancelBackgroundTask: PiRigApi['agent']['cancelBackgroundTask']; command: PiRigApi['agent']['command']; stop: PiRigApi['agent']['stop'] }> = {}) {
  let listener: ((envelope: AgentEventEnvelope) => void) | undefined
  const cancelBackgroundTask = overrides.cancelBackgroundTask ?? vi.fn(async () => true)
  const command = overrides.command ?? vi.fn(async () => ({ type: 'response', command: 'prompt', success: true, data: { agentInvoked: false } }))
  const stop = overrides.stop ?? vi.fn(async () => true)
  const bridge = {
    agent: {
      onEvent: (callback: (envelope: AgentEventEnvelope) => void) => {
        listener = callback
        return () => { listener = undefined }
      },
      cancelBackgroundTask,
      command,
      stop,
    },
  } as unknown as PiRigApi
  return { bridge, emit: (envelope: AgentEventEnvelope) => listener?.(envelope), cancelBackgroundTask, command, stop }
}

/** A job the harness detached from the tool call: it has an id but no tool call id and no PID. */
function detachedJobEvent(jobId = 'sh-2'): AgentEventEnvelope {
  return {
    runtimeId: 'runtime-1',
    sessionFile: '/sessions/one.jsonl',
    event: {
      type: 'tool_execution_end',
      toolCallId: 'call-dl',
      toolName: 'bash',
      result: { content: [{ type: 'text', text: 'Background jobs from this command' }], details: { backgroundJobs: [{ id: jobId, label: 'curl -L -o a.exe https://example.com/a.exe' }] } },
      timestamp: Date.now(),
    },
  }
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

  it('reports a failed abort and puts the row back without stopping the runtime', async () => {
    const reportError = vi.fn()
    const command = vi.fn(async () => { throw new Error('abort timed out') })
    const fake = fakeBridge({ cancelBackgroundTask: vi.fn(async () => false), command })
    let latest: BackgroundTasksController | undefined
    function Harness() {
      latest = useBackgroundTasks(fake.bridge, { activeSessionFile: '/sessions/one.jsonl', reportError })
      return null
    }
    await act(async () => { root.render(<Harness />) })
    await act(async () => { fake.emit(startEvent()) })

    let stopped = true
    await act(async () => { stopped = await latest!.stop(latest!.tasks[0].id) })

    expect(stopped).toBe(false)
    // A failed turn signal is never answered by killing the kernel.
    expect(fake.stop).not.toHaveBeenCalled()
    expect(latest?.tasks[0].status).toBe('running')
    expect(reportError).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('Could not stop background task') }))
  })

  it('reports a failed abort during stop-all without stopping the runtime', async () => {
    const reportError = vi.fn()
    const command = vi.fn(async () => { throw new Error('abort timed out') })
    const fake = fakeBridge({ command })
    let latest: BackgroundTasksController | undefined
    function Harness() {
      latest = useBackgroundTasks(fake.bridge, { activeSessionFile: '/sessions/one.jsonl', reportError })
      return null
    }
    await act(async () => { root.render(<Harness />) })
    await act(async () => { fake.emit(startEvent()) })

    await act(async () => { await latest!.stopAll() })

    expect(fake.stop).not.toHaveBeenCalled()
    expect(reportError).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('Could not stop background tasks') }))
  })

  it('cancels a harness-detached job through the kernel without touching the runtime', async () => {
    const fake = fakeBridge()
    let latest: BackgroundTasksController | undefined
    function Harness() {
      latest = useBackgroundTasks(fake.bridge, { activeSessionFile: '/sessions/one.jsonl' })
      return null
    }
    await act(async () => { root.render(<Harness />) })
    await act(async () => { fake.emit(detachedJobEvent('sh-2')) })

    expect(latest?.tasks).toHaveLength(1)
    expect(latest?.tasks[0]).toMatchObject({ id: 'runtime-1:job:sh-2', status: 'running', detached: true, jobId: 'sh-2' })
    expect(latest?.tasks[0].toolCallId).toBeUndefined()

    let stopped = false
    await act(async () => { stopped = await latest!.stop(latest!.tasks[0].id) })

    expect(stopped).toBe(true)
    expect(fake.cancelBackgroundTask).not.toHaveBeenCalled()
    // The kernel must stay resident: its prefix cache dies with it, and the job
    // is only a shell command the kernel already supervises.
    expect(fake.stop).not.toHaveBeenCalled()
    expect(fake.command).toHaveBeenCalledWith('runtime-1', { type: 'prompt', message: '/jobs kill sh-2' })
    expect(latest?.tasks[0].status).toBe('stopped')
    expect(latest?.count).toBe(0)
  })

  it('withdraws the turn and puts the row back when the kernel treats the cancel as a prompt', async () => {
    const reportError = vi.fn()
    const command = vi.fn(async () => ({ type: 'response', command: 'prompt', success: true, data: { agentInvoked: true } }))
    const fake = fakeBridge({ command })
    let latest: BackgroundTasksController | undefined
    function Harness() {
      latest = useBackgroundTasks(fake.bridge, { activeSessionFile: '/sessions/one.jsonl', reportError })
      return null
    }
    await act(async () => { root.render(<Harness />) })
    await act(async () => { fake.emit(detachedJobEvent('sh-3')) })

    let stopped = true
    await act(async () => { stopped = await latest!.stop(latest!.tasks[0].id) })

    expect(stopped).toBe(false)
    expect(command).toHaveBeenCalledWith('runtime-1', { type: 'prompt', message: '/jobs kill sh-3' })
    expect(command).toHaveBeenCalledWith('runtime-1', { type: 'abort' })
    expect(fake.stop).not.toHaveBeenCalled()
    expect(latest?.tasks[0].status).toBe('running')
    expect(latest?.count).toBe(1)
    expect(reportError).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('Could not stop background task') }))
  })

  it('cancels every detached job of a stop-all without stopping the kernel', async () => {
    const fake = fakeBridge()
    let latest: BackgroundTasksController | undefined
    function Harness() {
      latest = useBackgroundTasks(fake.bridge, { activeSessionFile: '/sessions/one.jsonl' })
      return null
    }
    await act(async () => { root.render(<Harness />) })
    await act(async () => {
      fake.emit(detachedJobEvent('sh-4'))
      fake.emit(detachedJobEvent('sh-5'))
    })
    expect(latest?.count).toBe(2)

    await act(async () => { await latest!.stopAll() })

    expect(fake.command).toHaveBeenCalledWith('runtime-1', { type: 'prompt', message: '/jobs kill sh-4' })
    expect(fake.command).toHaveBeenCalledWith('runtime-1', { type: 'prompt', message: '/jobs kill sh-5' })
    expect(fake.command).toHaveBeenCalledTimes(2)
    expect(fake.stop).not.toHaveBeenCalled()
    expect(latest?.tasks.every((task) => task.status === 'stopped')).toBe(true)
  })
})
