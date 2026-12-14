import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { activeBackgroundTaskCount, reduceBackgroundTasks } from '../../src/lib/background-tasks'
import type { BackgroundTask, PrimeEventEnvelope } from '../../src/types/api'

/**
 * Replays one recorded OMP download. The shell returned while the curl stayed
 * behind it, the harness reported that job on the tool result, and the row has
 * to stay visible until a later `wait` snapshot closes it — the user's report
 * was exactly the opposite: the row vanished between turns and came back on the
 * next `wait`.
 */
interface Recorded {
  id: string
  timestamp: string
  message: {
    role: string
    toolName?: string
    content: Array<{ type: string; id?: string; name?: string; arguments?: Record<string, unknown> }> | string
  }
  details?: Record<string, unknown>
}

const SESSION = join(__dirname, '..', 'fixtures', 'regressions', 'omp-background-download', 'session.jsonl')
const RUNTIME = 'rt-replay'
const SESSION_FILE = 'D:/a/recorded.jsonl'
const records = readFileSync(SESSION, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as Recorded)

function envelopes(): PrimeEventEnvelope[] {
  const events: PrimeEventEnvelope[] = []
  let toolCallId = ''
  let toolName = ''
  for (const record of records) {
    const parts = Array.isArray(record.message.content) ? record.message.content : []
    const call = parts.find((part) => part.type === 'toolCall')
    if (record.message.role === 'assistant' && call) {
      toolCallId = call.id ?? ''
      toolName = call.name ?? ''
      events.push({
        runtimeId: RUNTIME,
        sessionFile: SESSION_FILE,
        event: { type: 'tool_execution_start', toolName, toolCallId, args: call.arguments ?? {}, timestamp: Date.parse(record.timestamp) },
      })
      continue
    }
    if (record.message.role !== 'toolResult') continue
    events.push({
      runtimeId: RUNTIME,
      sessionFile: SESSION_FILE,
      event: {
        type: 'tool_execution_end',
        toolName: record.message.toolName ?? toolName,
        toolCallId,
        isError: false,
        result: { details: record.details ?? {} },
        timestamp: Date.parse(record.timestamp),
      },
    })
    // The turn ends right here: this is where the row used to be marked stopped
    // while the download was still running.
    events.push({ runtimeId: RUNTIME, sessionFile: SESSION_FILE, event: { type: 'agent_end', timestamp: Date.parse(record.timestamp) + 1 } })
  }
  return events
}

function replay(): BackgroundTask[] {
  return envelopes().reduce<BackgroundTask[]>((tasks, envelope) => reduceBackgroundTasks(tasks, envelope, SESSION_FILE), [])
}

function live(tasks: BackgroundTask[]): BackgroundTask[] {
  return tasks.filter((task) => task.status === 'running' || task.status === 'stopping')
}

describe('replay: a recorded background download', () => {
  it('reports the download as a live job the moment the shell hands it back', () => {
    const events = envelopes()
    const afterShell = reduceBackgroundTasks([], events[0], SESSION_FILE)
    const afterHandback = reduceBackgroundTasks(afterShell, events[1], SESSION_FILE)
    const running = live(afterHandback)
    expect(running).toHaveLength(1)
    expect(running[0].id).toBe(`${RUNTIME}:job:mkdir-3`)
    expect(running[0].detached).toBe(true)
    // The finished shell row must not sit beside the job it left running.
    expect(afterHandback).toHaveLength(1)
    expect(afterHandback.some((task) => !task.id.includes(':job:'))).toBe(false)
    expect(activeBackgroundTaskCount(afterHandback)).toBe(1)
  })

  it('keeps the download visible across every turn end until the wait snapshot closes it', () => {
    const events = envelopes()
    let tasks: BackgroundTask[] = []
    const visibility: number[] = []
    for (const envelope of events) {
      tasks = reduceBackgroundTasks(tasks, envelope, SESSION_FILE)
      if (envelope.event.type === 'agent_end') visibility.push(activeBackgroundTaskCount(tasks))
    }
    // One entry per turn end: the download is alive at each of them.
    expect(visibility.slice(0, -1).every((count) => count === 1)).toBe(true)
    const job = tasks.find((task) => task.id === `${RUNTIME}:job:mkdir-3`)
    expect(job?.status).toBe('completed')
    expect(job?.output).toContain('exit 0')
    expect(live(tasks)).toHaveLength(0)
  })

  it('still closes an ordinary foreground row when its turn ends', () => {
    let tasks = reduceBackgroundTasks([], {
      runtimeId: RUNTIME,
      sessionFile: SESSION_FILE,
      event: { type: 'tool_execution_start', toolName: 'bash', toolCallId: 'call-fg', args: { command: 'npm run build' }, timestamp: 1 },
    }, SESSION_FILE)
    tasks = reduceBackgroundTasks(tasks, {
      runtimeId: RUNTIME,
      sessionFile: SESSION_FILE,
      event: { type: 'tool_execution_end', toolName: 'bash', toolCallId: 'call-fg', isError: false, result: { details: {} }, timestamp: 2 },
    }, SESSION_FILE)
    tasks = reduceBackgroundTasks(tasks, { runtimeId: RUNTIME, sessionFile: SESSION_FILE, event: { type: 'agent_end', timestamp: 3 } }, SESSION_FILE)
    expect(tasks).toHaveLength(1)
    expect(tasks[0].status).toBe('completed')
    expect(activeBackgroundTaskCount(tasks)).toBe(0)
  })

  it('drops the job only when the runtime exits', () => {
    let tasks = reduceBackgroundTasks([], {
      runtimeId: RUNTIME,
      sessionFile: SESSION_FILE,
      event: { type: 'tool_execution_end', toolName: 'bash', toolCallId: 'call-dl', isError: false, result: { details: { backgroundJobs: [{ id: 'dl-1', label: 'curl -o file', status: 'running' }] } }, timestamp: 1 },
    }, SESSION_FILE)
    expect(live(tasks)).toHaveLength(1)
    tasks = reduceBackgroundTasks(tasks, { runtimeId: RUNTIME, sessionFile: SESSION_FILE, event: { type: 'agent_end', timestamp: 2 } }, SESSION_FILE)
    expect(live(tasks)).toHaveLength(1)
    tasks = reduceBackgroundTasks(tasks, { runtimeId: RUNTIME, sessionFile: SESSION_FILE, event: { type: 'runtime_exit', timestamp: 3 } }, SESSION_FILE)
    expect(live(tasks)).toHaveLength(0)
  })
})