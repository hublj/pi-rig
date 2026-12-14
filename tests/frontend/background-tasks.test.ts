import type { BackgroundTask, PrimeEventEnvelope } from '../../src/types/api'
import { activeBackgroundTaskCount, backgroundTaskSessionCounts, markBackgroundTaskStopping, reduceBackgroundTasks, visibleBackgroundTasks } from '../../src/lib/background-tasks'
import { describe, expect, it } from 'vitest'

const runtimeId = 'runtime-1'
const at = 1_700_000_000_000

function envelope(event: Record<string, unknown>): PrimeEventEnvelope {
  return { runtimeId, event } as PrimeEventEnvelope
}

function start(
  toolName = 'bash',
  args: unknown = { command: 'curl -L -o app.exe https://example.com/app.exe' },
  toolCallId = 'call-1',
): PrimeEventEnvelope {
  return envelope({ type: 'tool_execution_start', toolCallId, toolName, args, timestamp: at })
}

describe('background task reducer', () => {
  it('tracks a download from start to completion', () => {
    let tasks: BackgroundTask[] = []
    tasks = reduceBackgroundTasks(tasks, start())
    expect(tasks).toHaveLength(1)
    expect(tasks[0]).toMatchObject({ status: 'running', kind: 'download' })
    expect(tasks[0].title).toContain('curl -L')

    tasks = reduceBackgroundTasks(
      tasks,
      envelope({
        type: 'tool_execution_update',
        toolCallId: 'call-1',
        toolName: 'bash',
        partialResult: 'app.exe  45%  18.2 MB / 40.0 MB  1.8 MB/s',
        timestamp: at + 10_000,
      }),
    )
    expect(tasks[0]).toMatchObject({ progress: 45, status: 'running' })
    expect(activeBackgroundTaskCount(tasks)).toBe(1)

    tasks = reduceBackgroundTasks(
      tasks,
      envelope({
        type: 'tool_execution_end',
        toolCallId: 'call-1',
        toolName: 'bash',
        result: 'app.exe  100%  40.0 MB',
        timestamp: at + 20_000,
      }),
    )
    expect(tasks[0]).toMatchObject({ status: 'completed', progress: 100 })
    expect(tasks[0].endedAt).toBe(at + 20_000)
    expect(activeBackgroundTaskCount(tasks)).toBe(0)
  })

  it('marks a failed tool red and ignores quick inspection tools', () => {
    let tasks = reduceBackgroundTasks([], start())
    tasks = reduceBackgroundTasks(
      tasks,
      envelope({
        type: 'tool_execution_end',
        toolCallId: 'call-1',
        toolName: 'bash',
        result: 'curl: (7) Failed to connect',
        isError: true,
        timestamp: at + 5_000,
      }),
    )
    expect(tasks[0].status).toBe('failed')

    const unchanged = reduceBackgroundTasks(
      tasks,
      envelope({
        type: 'tool_execution_start',
        toolCallId: 'read-1',
        toolName: 'Read',
        args: { path: 'README.md' },
        timestamp: at + 6_000,
      }),
    )
    expect(unchanged).toHaveLength(1)
  })

  it('keeps a stopping state and closes it when the turn ends', () => {
    let tasks = reduceBackgroundTasks([], start('browser_navigate', { url: 'https://example.com' }))
    expect(tasks[0].kind).toBe('browser')
    tasks = markBackgroundTaskStopping(tasks, tasks[0].id)
    expect(tasks[0].status).toBe('stopping')
    tasks = reduceBackgroundTasks(tasks, envelope({ type: 'agent_end', timestamp: at + 1_000 }))
    expect(tasks[0].status).toBe('stopped')
  })

  it('matches an end event that omits the call id to the running row', () => {
    let tasks = reduceBackgroundTasks([], start('bash', { command: 'npm run build' }))
    tasks = reduceBackgroundTasks(
      tasks,
      envelope({
        type: 'tool_execution_end',
        toolName: 'bash',
        result: 'build complete',
        timestamp: at + 30_000,
      }),
    )
    expect(tasks[0]).toMatchObject({ status: 'completed', kind: 'build' })
  })

  it('tags rows with their session and only surfaces that session', () => {
    const first = 'C:/sessions/first.jsonl'
    const second = 'C:/sessions/second.jsonl'
    let tasks = reduceBackgroundTasks([], start(), first)
    tasks = reduceBackgroundTasks(tasks, start('bash', { command: 'npm run build' }, 'call-2'), second)
    expect(tasks.map((task) => task.sessionFile)).toEqual([first, second])

    expect(visibleBackgroundTasks(tasks, first)).toHaveLength(1)
    expect(visibleBackgroundTasks(tasks, second)[0].kind).toBe('build')
    expect(visibleBackgroundTasks(tasks, undefined)).toHaveLength(0)
    expect(backgroundTaskSessionCounts(tasks)).toEqual({ [first]: 1, [second]: 1 })
  })

  it('backfills a session tag when the runtime is resolved late', () => {
    let tasks = reduceBackgroundTasks([], start(), undefined)
    tasks = reduceBackgroundTasks(tasks, envelope({ type: 'agent_end', timestamp: at + 1000 }), 'C:/sessions/late.jsonl')
    expect(tasks[0].sessionFile).toBe('C:/sessions/late.jsonl')
    expect(tasks[0].status).toBe('stopped')
  })

  it('keeps a detached bash job visible after its tool call returns', () => {
    let tasks = reduceBackgroundTasks([], start('bash', { command: 'curl -o a.zip https://example.com/a.zip' }))
    tasks = reduceBackgroundTasks(
      tasks,
      envelope({
        type: 'tool_execution_end',
        toolCallId: 'call-1',
        toolName: 'bash',
        result: {
          content: [{ type: 'text', text: '后台下载已启动' }],
          details: { backgroundJobs: [{ id: 'curl-2', token: 2, label: 'curl -o a.zip https://example.com/a.zip' }] },
        },
        timestamp: at + 500,
      }),
    )
    expect(tasks).toHaveLength(1)
    expect(tasks[0]).toMatchObject({ id: `${runtimeId}:job:curl-2`, status: 'running', kind: 'download' })
    expect(activeBackgroundTaskCount(tasks)).toBe(1)

    tasks = reduceBackgroundTasks(
      tasks,
      envelope({
        type: 'tool_execution_end',
        toolCallId: 'call-2',
        toolName: 'wait',
        result: { content: [{ type: 'text', text: 'Completed (1)' }], details: { jobs: [{ id: 'curl-2', type: 'bash', status: 'completed', resultText: 'exit 0' }] } },
        timestamp: at + 9_000,
      }),
    )
    expect(tasks[0]).toMatchObject({ status: 'completed', endedAt: at + 9_000, progress: 100 })
    expect(activeBackgroundTaskCount(tasks)).toBe(0)
  })

  it('marks a detached job failed with the reason the wait reports', () => {
    let tasks = reduceBackgroundTasks([], start('bash', { command: 'curl -o a.zip https://example.com/a.zip' }))
    tasks = reduceBackgroundTasks(
      tasks,
      envelope({
        type: 'tool_execution_end',
        toolCallId: 'call-1',
        toolName: 'bash',
        result: { details: { backgroundJobs: [{ id: 'curl-2', label: 'curl -o a.zip https://example.com/a.zip' }] } },
        timestamp: at + 500,
      }),
    )
    tasks = reduceBackgroundTasks(
      tasks,
      envelope({
        type: 'tool_execution_end',
        toolCallId: 'call-2',
        toolName: 'wait',
        result: { details: { jobs: [{ id: 'curl-2', status: 'failed', errorText: 'exit 6' }] } },
        timestamp: at + 2_000,
      }),
    )
    expect(tasks[0]).toMatchObject({ status: 'failed', endedAt: at + 2_000 })
    expect(tasks[0].output).toContain('exit 6')
  })

  it('reads detached jobs from the tool result message when the end event omits them', () => {
    let tasks = reduceBackgroundTasks([], start('bash', { command: 'curl -o a.zip https://example.com/a.zip' }))
    tasks = reduceBackgroundTasks(
      tasks,
      envelope({
        type: 'message_end',
        message: {
          role: 'toolResult',
          toolCallId: 'call-1',
          toolName: 'bash',
          content: [{ type: 'text', text: '后台下载已启动' }],
          details: { backgroundJobs: [{ id: 'curl-9', label: 'curl -o a.zip https://example.com/a.zip' }] },
        },
        timestamp: at + 600,
      }),
    )
    expect(tasks).toHaveLength(1)
    expect(tasks[0]).toMatchObject({ id: `${runtimeId}:job:curl-9`, status: 'running' })
  })

  it('keeps a detached job running after its turn ends', () => {
    let tasks = reduceBackgroundTasks([], start('bash', { command: 'curl -o a.zip https://example.com/a.zip' }))
    tasks = reduceBackgroundTasks(
      tasks,
      envelope({
        type: 'tool_execution_end',
        toolCallId: 'call-1',
        toolName: 'bash',
        result: { details: { backgroundJobs: [{ id: 'curl-3', label: 'curl -o a.zip https://example.com/a.zip' }] } },
        timestamp: at + 500,
      }),
    )
    tasks = reduceBackgroundTasks(tasks, envelope({ type: 'agent_end', timestamp: at + 1_000 }))
    expect(tasks[0]).toMatchObject({ status: 'running', detached: true })
    expect(activeBackgroundTaskCount(tasks)).toBe(1)

    tasks = reduceBackgroundTasks(tasks, envelope({ type: 'agent_start', timestamp: at + 2_000 }))
    expect(tasks[0].status).toBe('running')

    tasks = reduceBackgroundTasks(tasks, envelope({ type: 'runtime_exit', timestamp: at + 3_000 }))
    expect(tasks[0].status).toBe('stopped')
  })

  it('attaches the real PID and closes the row when the shell reports a stop', () => {
    let tasks = reduceBackgroundTasks([], start())
    tasks = reduceBackgroundTasks(
      tasks,
      envelope({ type: 'background_task_process', toolCallId: 'call-1', pid: 4321, status: 'running', timestamp: at + 100 }),
    )
    expect(tasks[0]).toMatchObject({ toolCallId: 'call-1', processId: 4321, status: 'running' })

    tasks = reduceBackgroundTasks(
      tasks,
      envelope({ type: 'background_task_process', toolCallId: 'call-1', pid: 4321, status: 'stopped', exitCode: 143, timestamp: at + 2_000 }),
    )
    expect(tasks[0]).toMatchObject({ processId: 4321, exitCode: 143, status: 'stopped', endedAt: at + 2_000 })
    expect(activeBackgroundTaskCount(tasks)).toBe(0)
  })
})
