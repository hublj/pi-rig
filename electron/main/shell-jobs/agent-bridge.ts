import type { BackgroundTaskStatus, AgentEventEnvelope } from '../../../src/types/api'
import { CapabilityBridge, type CapabilityClaim } from '../lib/capability-bridge'
import { logEvent } from '../lib/app-log'
import { killProcessTree } from '../process-utils'
import { boundedErrorMessage, requireString } from '../validation'

/**
 * One shell process the PiRig shell extension actually started. Keeping this
 * record in the main process means the renderer can show the real PID and stop
 * the process tree even when the agent turn is still blocked on the tool call.
 */
export interface ShellJobRecord {
  token: string
  runtimeId?: string
  sessionFile?: string
  toolCallId: string
  command: string
  pid: number
  startedAt: number
  status: BackgroundTaskStatus
  endedAt?: number
  exitCode?: number
}

interface FinishParams {
  exitCode?: number
  aborted?: boolean
  timedOut?: boolean
  endedAt?: number
}

export interface AgentShellJobBridgeOptions {
  now?: () => number
  /** Test seam; defaults to the bounded `taskkill /T` / process-group terminator. */
  kill?: (pid: number) => Promise<void>
}

function requirePid(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0 || value > 2_147_483_647) {
    throw new TypeError('pid must be a positive 32-bit integer')
  }
  return value
}

function optionalNumber(value: unknown, label: string): number | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new TypeError(`${label} must be a finite number`)
  return value
}

function optionalBoolean(value: unknown, label: string): boolean | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'boolean') throw new TypeError(`${label} must be a boolean`)
  return value
}

/**
 * Capability-scoped bridge between the bundled Pi shell extension and the
 * desktop main process. The extension owns `child.pid`, so this is not a
 * best-effort process scan: every tracked row has the exact process the agent
 * spawned, and `cancel()` terminates that tree without aborting the model turn.
 */
export class AgentShellJobBridge extends CapabilityBridge {
  protected readonly rateLimit = 240
  protected readonly rateLimitError = 'Shell job API rate limit exceeded'

  private readonly jobs = new Map<string, ShellJobRecord>()
  private readonly runtimeByToken = new Map<string, string>()
  private readonly pendingFinishes = new Map<string, FinishParams>()
  private eventSink: ((envelope: AgentEventEnvelope) => void) | undefined

  constructor(private readonly options: AgentShellJobBridgeOptions = {}) {
    super()
  }

  setEventSink(sink: (envelope: AgentEventEnvelope) => void): void {
    this.eventSink = sink
  }

  protected environmentEntries(url: string, token: string): NodeJS.ProcessEnv {
    return {
      PIRIG_SHELL_JOB_URL: url,
      PIRIG_SHELL_JOB_TOKEN: token,
    }
  }

  /**
   * A runtime learns its session and id only after it starts, so the shell
   * capability is bound on the runtime-start listener. Jobs that raced ahead
   * are flushed once the runtime id arrives.
   */
  override bindSession(token: string | undefined, sessionFile: string | undefined, runtimeId?: string): void {
    super.bindSession(token, sessionFile)
    if (!token || !runtimeId) return
    this.runtimeByToken.set(token, runtimeId)
    for (const job of this.jobs.values()) {
      if (job.token !== token || job.runtimeId) continue
      job.runtimeId = runtimeId
      job.sessionFile ??= sessionFile
      this.emit(job, 'started')
    }
  }

  /** Stop one tracked job tree. Returns false when this bridge has no live record. */
  async cancel(runtimeId: string, toolCallId: string): Promise<boolean> {
    const job = this.jobs.get(this.key(runtimeId, toolCallId))
    if (!job || (job.status !== 'running' && job.status !== 'stopping')) return false
    if (job.status === 'stopping') return true
    this.setStatus(job, 'stopping')
    try {
      await (this.options.kill ?? defaultKill)(job.pid)
      this.setStatus(job, 'stopped')
      return true
    } catch (error) {
      this.setStatus(job, 'failed')
      logEvent('shell-jobs', 'cancel-failed', { toolCallId, pid: job.pid, message: boundedErrorMessage(error) })
      return false
    }
  }

  protected async dispatch(method: string, params: Record<string, unknown>, claim: CapabilityClaim): Promise<unknown> {
    const runtimeId = this.runtimeByToken.get(claim.token)
    if (!runtimeId) throw new Error('Shell job capability is not bound to a runtime')
    if (method === 'start') return this.startJob(params, claim, runtimeId)
    if (method === 'finish') return this.finishJob(params, claim, runtimeId)
    throw new TypeError(`Unsupported shell job method ${method}`)
  }

  protected override onClaimRevoked(claim: CapabilityClaim): void {
    this.runtimeByToken.delete(claim.token)
    for (const [key, job] of this.jobs) {
      if (job.token !== claim.token) continue
      if (job.status === 'running' || job.status === 'stopping') {
        this.setStatus(job, 'stopped')
        this.terminate(job)
      }
      this.jobs.delete(key)
    }
  }

  private startJob(params: Record<string, unknown>, claim: CapabilityClaim, runtimeId: string): { tracked: boolean } {
    const toolCallId = requireString(params.toolCallId, 'toolCallId', { min: 1, max: 256, trim: true })
    const command = requireString(params.command, 'command', { min: 1, max: 4_000 })
    const pid = requirePid(params.pid)
    const startedAt = optionalNumber(params.startedAt, 'startedAt') ?? this.now()
    const key = this.key(runtimeId, toolCallId)
    const existing = this.jobs.get(key)
    const job: ShellJobRecord = {
      token: claim.token,
      runtimeId,
      sessionFile: claim.sessionPath,
      toolCallId,
      command,
      pid,
      startedAt: existing?.startedAt ?? startedAt,
      status: 'running',
    }
    this.jobs.set(key, job)
    this.emit(job, 'started')
    const pending = this.pendingFinishes.get(key)
    if (pending) {
      this.pendingFinishes.delete(key)
      this.applyFinish(job, pending)
    }
    this.prune()
    return { tracked: true }
  }

  private finishJob(params: Record<string, unknown>, _claim: CapabilityClaim, runtimeId: string): { tracked: boolean } {
    const toolCallId = requireString(params.toolCallId, 'toolCallId', { min: 1, max: 256, trim: true })
    const key = this.key(runtimeId, toolCallId)
    const job = this.jobs.get(key)
    if (!job) {
      // HTTP delivery is fire-and-forget; a finish can beat its start over the
      // loopback server. Keep it briefly so the start can resolve immediately.
      this.pendingFinishes.set(key, {
        exitCode: optionalNumber(params.exitCode, 'exitCode'),
        aborted: optionalBoolean(params.aborted, 'aborted'),
        timedOut: optionalBoolean(params.timedOut, 'timedOut'),
        endedAt: optionalNumber(params.endedAt, 'endedAt'),
      })
      this.trimPendingFinishes()
      return { tracked: false }
    }
    this.applyFinish(job, {
      exitCode: optionalNumber(params.exitCode, 'exitCode'),
      aborted: optionalBoolean(params.aborted, 'aborted'),
      timedOut: optionalBoolean(params.timedOut, 'timedOut'),
      endedAt: optionalNumber(params.endedAt, 'endedAt'),
    })
    return { tracked: true }
  }

  private applyFinish(job: ShellJobRecord, finish: FinishParams): void {
    if (job.status === 'stopped' || job.status === 'completed' || job.status === 'failed') return
    const status: BackgroundTaskStatus = job.status === 'stopping' || finish.aborted
      ? 'stopped'
      : finish.timedOut || (finish.exitCode !== undefined && finish.exitCode !== 0)
        ? 'failed'
        : 'completed'
    job.status = status
    job.exitCode = finish.exitCode
    job.endedAt = finish.endedAt ?? this.now()
    this.emit(job, 'exit')
    this.prune()
  }

  private setStatus(job: ShellJobRecord, status: BackgroundTaskStatus): void {
    job.status = status
    if (status === 'stopped' || status === 'completed' || status === 'failed') job.endedAt ??= this.now()
    this.emit(job, status === 'stopping' ? 'update' : 'exit')
  }

  private terminate(job: ShellJobRecord): void {
    void (this.options.kill ?? defaultKill)(job.pid).catch((error) => {
      logEvent('shell-jobs', 'terminate-failed', { toolCallId: job.toolCallId, pid: job.pid, message: boundedErrorMessage(error) })
    })
  }

  private emit(job: ShellJobRecord, state: 'started' | 'update' | 'exit'): void {
    if (!job.runtimeId || !this.eventSink) return
    const event: Record<string, unknown> = {
      type: 'background_task_process',
      toolCallId: job.toolCallId,
      pid: job.pid,
      state,
      status: job.status,
      timestamp: this.now(),
    }
    if (job.exitCode !== undefined) event.exitCode = job.exitCode
    try {
      this.eventSink({
        runtimeId: job.runtimeId,
        ...(job.sessionFile ? { sessionFile: job.sessionFile } : {}),
        event,
      })
    } catch (error) {
      logEvent('shell-jobs', 'emit-failed', { toolCallId: job.toolCallId, message: boundedErrorMessage(error) })
    }
  }

  private prune(): void {
    // Completed rows are only useful until the renderer has their PID; keep a
    // small history so a late tool event can still reconcile, then drop the
    // oldest finished records.
    const finished = [...this.jobs.values()].filter((job) => job.status !== 'running' && job.status !== 'stopping')
    if (finished.length <= 64) return
    finished.sort((left, right) => (left.endedAt ?? left.startedAt) - (right.endedAt ?? right.startedAt))
    for (const job of finished.slice(0, finished.length - 64)) {
      for (const [key, candidate] of this.jobs) if (candidate === job) this.jobs.delete(key)
    }
  }

  private trimPendingFinishes(): void {
    while (this.pendingFinishes.size > 32) {
      const oldest = this.pendingFinishes.keys().next().value
      if (oldest === undefined) return
      this.pendingFinishes.delete(oldest)
    }
  }

  private key(runtimeId: string, toolCallId: string): string {
    return `${runtimeId}\u0000${toolCallId}`
  }

  private now(): number {
    return this.options.now?.() ?? Date.now()
  }
}

async function defaultKill(pid: number): Promise<void> {
  await killProcessTree(pid, {
    ladder: [
      { signal: 'SIGTERM', waitMs: 100 },
      { signal: 'SIGKILL', waitMs: 100 },
    ],
    hasExited: () => {
      try {
        process.kill(pid, 0)
        return false
      } catch {
        return true
      }
    },
    waitForExit: (timeoutMs) => new Promise<boolean>((resolveWait) => {
      const started = Date.now()
      const poll = (): void => {
        try {
          process.kill(pid, 0)
        } catch {
          resolveWait(true)
          return
        }
        if (Date.now() - started >= timeoutMs) {
          resolveWait(false)
          return
        }
        setTimeout(poll, Math.min(50, timeoutMs))
      }
      poll()
    }),
  })
}
