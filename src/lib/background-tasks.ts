import type { BackgroundTask, BackgroundTaskKind } from '@/types/api'
import type { AgentEventEnvelope } from '@/types/api'
import { record, resultText, string } from '@/lib/events/parse'

const MAX_OUTPUT_CHARS = 700
const MAX_TASKS = 12
const TRACKED_TOOL = /^(bash|shell|powershell|pwsh|terminal_|browser_|computer_|cua_|download|image_|media_)/i
const DOWNLOAD_COMMAND = /(curl|wget|invoke-webrequest|start-bitstransfer|git clone|\bdownload\b|winget|choco|pip install|npm install|pnpm install|yarn install)/i
const BUILD_COMMAND = /(npm run (build|package|dist|compile)|pnpm (build|package)|yarn (build|package)|tsc\b|vite build|electron-builder|cargo build|go build|cmake|make\b|gradle|mvn\b)/i
const ANSI_ESCAPE = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g')
const BACKGROUND_TASK_STATUSES = ['running', 'stopping', 'completed', 'failed', 'stopped'] as const

function backgroundTaskStatus(value: string | undefined): BackgroundTask['status'] | undefined {
  return value && (BACKGROUND_TASK_STATUSES as readonly string[]).includes(value) ? value as BackgroundTask['status'] : undefined
}

function nowOf(event: Record<string, unknown>): number {
  const value = event.timestamp
  return typeof value === 'number' && Number.isFinite(value) ? value : Date.now()
}

function cleanOutput(value: string): string {
  return value.replace(ANSI_ESCAPE, '').replace(/\r\n/g, '\n').trimEnd()
}

function tail(value: string): string {
  return value.length > MAX_OUTPUT_CHARS ? value.slice(-MAX_OUTPUT_CHARS) : value
}

function firstLine(value: string): string {
  return (
    value
      .split('\n')
      .map((line) => line.trim())
      .find(Boolean) ?? ''
  )
}

function short(value: string, max = 96): string {
  const oneLine = value.replace(/\s+/g, ' ').trim()
  return oneLine.length > max ? `${oneLine.slice(0, max - 1)}…` : oneLine
}

function parseProgress(output: string): Pick<BackgroundTask, 'progress' | 'progressLabel'> {
  const cleaned = cleanOutput(output)
  const lines = cleaned.split('\n').filter((line) => line.trim())
  const progressLabel = lines.length ? short(lines[lines.length - 1], 110) : undefined
  const percents = [...cleaned.matchAll(/(\d{1,3}(?:\.\d+)?)\s*%/g)]
  const percent = percents.length ? Number(percents[percents.length - 1][1]) : undefined
  if (percent !== undefined && Number.isFinite(percent)) return { progress: Math.max(0, Math.min(100, percent)), progressLabel }

  const units: Record<string, number> = { b: 1, kb: 1024, mb: 1024 ** 2, gb: 1024 ** 3 }
  const transfer = [...cleaned.matchAll(/(\d+(?:\.\d+)?)\s*(b|kb|mb|gb)\s*\/\s*(\d+(?:\.\d+)?)\s*(b|kb|mb|gb)/gi)]
  if (!transfer.length) return { progressLabel }
  const match = transfer[transfer.length - 1]
  const done = Number(match[1]) * units[match[2].toLowerCase()]
  const total = Number(match[3]) * units[match[4].toLowerCase()]
  if (!Number.isFinite(done) || !Number.isFinite(total) || total <= 0) return { progressLabel }
  return { progress: Math.max(0, Math.min(100, Math.round((done / total) * 100))), progressLabel }
}

function commandOf(toolName: string, args: unknown): string {
  const value = record(args)
  if (!value) return toolName
  for (const key of ['command', 'cmd', 'url', 'query', 'selector', 'path', 'prompt']) {
    const text = string(value[key])
    if (text?.trim()) return text.trim()
  }
  return toolName
}

function kindOf(toolName: string, command: string): BackgroundTaskKind {
  if (/^(browser_|computer_|cua_)/i.test(toolName)) return 'browser'
  if (DOWNLOAD_COMMAND.test(command)) return 'download'
  if (BUILD_COMMAND.test(command)) return 'build'
  if (/^(bash|shell|powershell|pwsh|terminal_)/i.test(toolName)) return 'shell'
  return 'other'
}

function titleOf(toolName: string, command: string): string {
  if (!/^(bash|shell|powershell|pwsh|terminal_)/i.test(toolName)) {
    return short(command === toolName ? toolName.replace(/[_-]/g, ' ') : command)
  }
  return short(firstLine(command) || toolName)
}

function taskIdOf(runtimeId: string, name: string, toolCallId: string | undefined, now: number): string {
  return `${runtimeId}:${toolCallId || `${name}:${now}`}`
}

function findTask(tasks: BackgroundTask[], runtimeId: string, toolName: string, toolCallId: string | undefined): number {
  if (toolCallId) {
    const exact = tasks.findIndex((task) => task.id === `${runtimeId}:${toolCallId}`)
    if (exact >= 0) return exact
  }
  for (let index = tasks.length - 1; index >= 0; index -= 1) {
    const task = tasks[index]
    if (task.runtimeId === runtimeId && task.toolName === toolName && task.status === 'running') return index
  }
  return -1
}

function capTasks(tasks: BackgroundTask[]): BackgroundTask[] {
  // Keep the cap per session: work in one conversation must never evict the
  // finished rows that belong to another conversation.
  const bySession = new Map<string, BackgroundTask[]>()
  for (const task of tasks) {
    const key = task.sessionFile ?? ''
    const bucket = bySession.get(key)
    if (bucket) bucket.push(task)
    else bySession.set(key, [task])
  }
  const kept: BackgroundTask[] = []
  for (const bucket of bySession.values()) {
    if (bucket.length <= MAX_TASKS) {
      kept.push(...bucket)
      continue
    }
    const active = bucket.filter((task) => task.status === 'running' || task.status === 'stopping')
    const ended = bucket.filter((task) => task.status !== 'running' && task.status !== 'stopping').sort((a, b) => b.startedAt - a.startedAt)
    kept.push(...active, ...ended.slice(0, Math.max(0, MAX_TASKS - active.length)))
  }
  return kept.sort((a, b) => a.startedAt - b.startedAt)
}

interface ReportedJob {
  id: string
  label?: string
  status?: BackgroundTask['status']
  resultText?: string
  errorText?: string
}

/** A harness can hand the shell the jobs a command left running behind it. */
function reportedJobs(value: unknown): ReportedJob[] {
  if (!Array.isArray(value)) return []
  const jobs: ReportedJob[] = []
  for (const item of value) {
    const job = record(item)
    // `wait` and `backgroundJobs` name the field `id`; the async-result notice
    // that OMP pushes when a job settles names it `jobId`.
    const id = string(job?.id) ?? string(job?.jobId)
    if (!job || !id) continue
    jobs.push({
      id,
      label: string(job.label) ?? string(job.command),
      status: backgroundTaskStatus(string(job.status)),
      resultText: string(job.resultText),
      errorText: string(job.errorText),
    })
  }
  return jobs
}

/**
 * `read proc://<job>` is the third way a job's status reaches the shell: OMP
 * answers it with the live job (`proc.job`) or the whole live set (`proc.jobs`)
 * in the same shape `wait` uses, so a job the model never waits on still closes.
 */
function procJobs(details: Record<string, unknown> | undefined): ReportedJob[] {
  const proc = record(details?.proc)
  if (!proc) return []
  const single = record(proc.job)
  return [...(single ? reportedJobs([single]) : []), ...reportedJobs(proc.jobs)]
}

/**
 * OMP's bash returns as soon as it leaves work running in the background and
 * reports those jobs on the tool result; a later `wait` reports their status.
 * The tool row would otherwise turn "completed" the second the shell exits and
 * the download would never appear as a live task.
 */
function applyReportedJobs(tasks: BackgroundTask[], options: {
  runtimeId: string
  toolName: string
  toolCallId: string | undefined
  started: ReportedJob[]
  snapshot: ReportedJob[]
  sessionFile: string | undefined
  now: number
}): BackgroundTask[] {
  const { runtimeId, toolName, toolCallId, started, snapshot, sessionFile, now } = options
  let next = started.length && toolCallId
    ? tasks.filter((task) => task.id !== `${runtimeId}:${toolCallId}`)
    : tasks
  for (const job of started.length ? started : snapshot) {
    const id = `${runtimeId}:job:${job.id}`
    const index = next.findIndex((task) => task.id === id)
    const label = job.label ?? job.id
    if (index < 0) {
      // A status report only ever updates a row the panel already shows: it must
      // not resurrect finished work the shell never saw start, nor turn another
      // process kind (subagents, daemons) into a download row.
      if (!started.length) continue
      next = [...next, {
        id,
        runtimeId,
        sessionFile,
        toolName,
        kind: kindOf(toolName, label),
        title: titleOf(toolName, label),
        command: short(label, 600),
        status: job.status ?? 'running',
        startedAt: now,
        updatedAt: now,
        output: '',
        detached: true,
        jobId: job.id,
        ...(job.status === 'completed' ? { endedAt: now, progress: 100 } : {}),
        ...(job.status === 'failed' || job.status === 'stopped' ? { endedAt: now } : {}),
      }]
      continue
    }
    const current = next[index]
    if (!job.status) {
      next = next.map((task, position) => (position === index ? { ...task, updatedAt: now } : task))
      continue
    }
    if (job.status === 'running') {
      next = next.map((task, position) => (position === index ? { ...task, status: 'running', updatedAt: now } : task))
      continue
    }
    if (current.status === 'completed' || current.status === 'failed' || current.status === 'stopped') continue
    const ended = endingTask({ ...current, status: 'running' }, job.status, now, job.resultText ?? job.errorText)
    next = next.map((task, position) => (position === index ? ended : task))
  }
  return capTasks(next)
}

function endingTask(task: BackgroundTask, status: BackgroundTask['status'], at: number, output?: string): BackgroundTask {
  return {
    ...task,
    status,
    endedAt: at,
    updatedAt: at,
    output: output === undefined ? task.output : tail(cleanOutput(output)),
    ...(status === 'completed' ? { progress: 100 } : {}),
  }
}

/** Replays agent events into the small background-task list shown in the title bar. */
export function reduceBackgroundTasks(tasks: BackgroundTask[], envelope: AgentEventEnvelope, sessionFile?: string): BackgroundTask[] {
  const raw = record(envelope.event)
  if (!raw) return tasks
  const type = string(raw.type)
  const runtimeId = envelope.runtimeId
  const now = nowOf(raw)

  if (type === 'tool_execution_start') {
    const name = string(raw.toolName) || 'Tool'
    if (!TRACKED_TOOL.test(name)) return tasks
    const command = commandOf(name, raw.args)
    const toolCallId = string(raw.toolCallId)
    const id = taskIdOf(runtimeId, name, toolCallId, now)
    const existing = tasks.findIndex((task) => task.id === id)
    const next: BackgroundTask = {
      id,
      runtimeId,
      toolCallId,
      sessionFile: sessionFile ?? (existing >= 0 ? tasks[existing].sessionFile : undefined),
      toolName: name,
      kind: kindOf(name, command),
      title: titleOf(name, command),
      command: short(command, 600),
      status: 'running',
      startedAt: now,
      updatedAt: now,
      output: '',
    }
    if (existing >= 0) {
      const merged = { ...tasks[existing], ...next, startedAt: tasks[existing].startedAt }
      return capTasks(tasks.map((task, index) => (index === existing ? merged : task)))
    }
    return capTasks([...tasks, next])
  }

  // A runtime may only reveal its session file after the first event. Backfill
  // the tag on every event so rows move to the right conversation when it does.
  const tagged = sessionFile
    ? tasks.map((task) => (task.runtimeId === runtimeId && task.sessionFile !== sessionFile ? { ...task, sessionFile } : task))
    : tasks
  const stable = tagged === tasks ? tasks : tagged

  if (type === 'background_task_process') {
    const toolCallId = string(raw.toolCallId)
    if (!toolCallId) return stable
    const index = stable.findIndex((task) => task.runtimeId === runtimeId && task.toolCallId === toolCallId)
    if (index < 0) return stable
    const current = stable[index]
    const pid = typeof raw.pid === 'number' && Number.isFinite(raw.pid) && raw.pid > 0 ? raw.pid : undefined
    const exitCode = typeof raw.exitCode === 'number' && Number.isFinite(raw.exitCode) ? raw.exitCode : undefined
    const reported = backgroundTaskStatus(string(raw.status))
    let updated: BackgroundTask = {
      ...current,
      ...(pid !== undefined ? { processId: pid } : {}),
      ...(exitCode !== undefined ? { exitCode } : {}),
      updatedAt: now,
    }
    if (reported === 'stopping' && (updated.status === 'running' || updated.status === 'stopping')) {
      updated = { ...updated, status: 'stopping' }
    } else if (reported === 'stopped') {
      updated = endingTask(updated, 'stopped', now)
    } else if (reported === 'failed' && (updated.status === 'running' || updated.status === 'stopping')) {
      updated = endingTask(updated, 'failed', now)
    } else if (reported === 'completed' && (updated.status === 'running' || updated.status === 'stopping')) {
      updated = endingTask(updated, 'completed', now)
    }
    return stable.map((task, taskIndex) => (taskIndex === index ? updated : task))
  }

  if (type === 'tool_execution_update') {
    const name = string(raw.toolName) || 'Tool'
    const toolCallId = string(raw.toolCallId)
    const index = findTask(stable, runtimeId, name, toolCallId)
    if (index < 0) return stable
    const output = tail(cleanOutput(resultText(raw.partialResult)))
    const updated: BackgroundTask = { ...stable[index], output, updatedAt: now, ...parseProgress(output) }
    return stable.map((task, taskIndex) => (taskIndex === index ? updated : task))
  }

  if (type === 'tool_execution_end') {
    const name = string(raw.toolName) || 'Tool'
    const toolCallId = string(raw.toolCallId)
    const details = record(record(raw.result)?.details) ?? record(raw.details)
    const started = reportedJobs(details?.backgroundJobs)
    const snapshot = [...reportedJobs(details?.jobs), ...procJobs(details)]
    if (started.length || snapshot.length) {
      return applyReportedJobs(stable, { runtimeId, toolName: name, toolCallId, started, snapshot, sessionFile, now })
    }
    const index = findTask(stable, runtimeId, name, toolCallId)
    if (index < 0) return stable
    const output = resultText(raw.result)
    const failed = raw.isError === true
    const ended = endingTask(stable[index], failed ? 'failed' : 'completed', now, output)
    const progress = parseProgress(cleanOutput(output))
    return capTasks(stable.map((task, taskIndex) => (taskIndex === index ? { ...ended, ...progress, ...(failed ? {} : { progress: 100 }) } : task)))
  }

  if (type === 'message_end') {
    const message = record(raw.message)
    const details = record(message?.details)
    const startedJobs = reportedJobs(details?.backgroundJobs)
    const snapshotJobs = [...reportedJobs(details?.jobs), ...procJobs(details)]
    if (message?.role === 'toolResult' && (startedJobs.length || snapshotJobs.length)) {
      return applyReportedJobs(stable, {
        runtimeId,
        toolName: string(message.toolName) ?? string(message.name) ?? 'Tool',
        toolCallId: string(message.toolCallId),
        started: startedJobs,
        snapshot: snapshotJobs,
        sessionFile,
        now,
      })
    }
    if (message?.role !== 'toolResult' || message.isError !== true) return stable
    const name = string(message.toolName) || string(message.name) || 'Tool'
    const toolCallId = string(message.toolCallId)
    const index = findTask(stable, runtimeId, name, toolCallId)
    if (index < 0 || stable[index].status !== 'running') return stable
    return stable.map((task, taskIndex) => (taskIndex === index ? endingTask(task, 'failed', now) : task))
  }

  if (type === 'custom_message') {
    // OMP pushes an async-result notice when a job settles on its own, with the
    // outcome under `details.jobs[].jobId`. Without it a download the model never
    // waits on keeps a running row until the runtime exits.
    const jobs = reportedJobs(record(raw.details)?.jobs)
    if (!jobs.length) return stable
    return applyReportedJobs(stable, { runtimeId, toolName: 'bash', toolCallId: undefined, started: [], snapshot: jobs, sessionFile, now })
  }

  if (type === 'agent_start') {
    return stable.map((task) => {
      // A detached job does not belong to any one turn: never close it because
      // a new one started or the old one ended, only because its runtime left.
      if (task.runtimeId !== runtimeId || task.detached || (task.status !== 'running' && task.status !== 'stopping')) return task
      return endingTask(task, 'stopped', now)
    })
  }

  if (type === 'agent_end' || type === 'runtime_exit') {
    const exiting = type === 'runtime_exit'
    return stable.map((task) => {
      if (task.runtimeId !== runtimeId || (task.status !== 'running' && task.status !== 'stopping')) return task
      if (task.detached && !exiting) return task
      return endingTask(task, 'stopped', now)
    })
  }

  return stable
}

/** The harness's own job name for a detached row, falling back to the row id suffix. */
export function backgroundTaskJobId(task: BackgroundTask): string | undefined {
  if (task.jobId) return task.jobId
  const marker = ':job:'
  const index = task.id.indexOf(marker)
  return index < 0 ? undefined : task.id.slice(index + marker.length) || undefined
}

/** Turns a running row into the visible "stopping" state before the harness answers. */
export function markBackgroundTaskStopping(tasks: BackgroundTask[], id: string, at = Date.now()): BackgroundTask[] {
  return tasks.map((task) => (task.id === id && task.status === 'running' ? { ...task, status: 'stopping', updatedAt: at } : task))
}

/** Closes the row once the shell itself knows the process is gone. */
export function markBackgroundTaskStopped(tasks: BackgroundTask[], id: string, at = Date.now()): BackgroundTask[] {
  return tasks.map((task) => (
    task.id === id && (task.status === 'running' || task.status === 'stopping') ? endingTask(task, 'stopped', at) : task
  ))
}

/**
 * Puts a row back when the stop attempt killed nothing. `since` guards against
 * reverting a row whose status a real harness event already moved on.
 */
export function revertBackgroundTaskStopping(tasks: BackgroundTask[], id: string, since: number): BackgroundTask[] {
  return tasks.map((task) => (
    task.id === id && task.status === 'stopping' && task.updatedAt === since
      ? { ...task, status: 'running', updatedAt: Date.now() }
      : task
  ))
}

/** All rows for the popover: live work first, then failures, then finished work. */
export function backgroundTaskRows(tasks: BackgroundTask[]): BackgroundTask[] {
  const rank = (task: BackgroundTask): number => {
    if (task.status === 'running' || task.status === 'stopping') return 0
    if (task.status === 'failed') return 1
    if (task.status === 'completed') return 2
    return 3
  }
  return [...tasks].sort((a, b) => {
    const byRank = rank(a) - rank(b)
    if (byRank !== 0) return byRank
    return (b.endedAt ?? b.startedAt) - (a.endedAt ?? a.startedAt)
  })
}

/** The button counts live work; finished rows stay visible for context. */
export function activeBackgroundTaskCount(tasks: BackgroundTask[]): number {
  return tasks.filter((task) => task.status === 'running' || task.status === 'stopping').length
}

/** Rows for one conversation. Untagged rows stay hidden until a runtime maps. */
export function visibleBackgroundTasks(tasks: BackgroundTask[], sessionFile: string | undefined): BackgroundTask[] {
  if (!sessionFile) return []
  return tasks.filter((task) => task.sessionFile === sessionFile)
}

/** Running counts keyed by session file, used by the sidebar badges. */
export function backgroundTaskSessionCounts(tasks: BackgroundTask[]): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const task of tasks) {
    if (!task.sessionFile || (task.status !== 'running' && task.status !== 'stopping')) continue
    counts[task.sessionFile] = (counts[task.sessionFile] ?? 0) + 1
  }
  return counts
}
