/** A tool execution the shell can show as a background task. */
export type BackgroundTaskStatus = 'running' | 'stopping' | 'completed' | 'failed' | 'stopped'
export type BackgroundTaskKind = 'download' | 'build' | 'browser' | 'shell' | 'other'

export interface BackgroundTask {
  /** Stable across the tool's start/update/end events. */
  id: string
  runtimeId: string
  /** The harness tool call id, used to reconcile real process events. */
  toolCallId?: string
  /** Session that owns this runtime, once the shell can resolve it. */
  sessionFile?: string
  toolName: string
  kind: BackgroundTaskKind
  title: string
  /** The command, URL, or tool label shown in the detail body. */
  command: string
  status: BackgroundTaskStatus
  startedAt: number
  endedAt?: number
  updatedAt: number
  /** Last streamed output, capped by the event reducer. */
  output: string
  /** Actual PID reported by the Pi shell extension, when this task is tracked. */
  processId?: number
  /** Process exit code reported by the shell extension; absent while running or untracked. */
  exitCode?: number
  /** Best-effort percentage parsed from download/build output. */
  progress?: number
  /** One-line progress summary, also derived from output. */
  progressLabel?: string
  /**
   * A job the harness left running behind the tool call. It outlives the turn
   * that started it, so the turn ending must not close the row.
   */
  detached?: boolean
  /**
   * The harness's own name for a detached job (`sh-2`), used to cancel that one
   * job through the harness instead of touching its process.
   */
  jobId?: string
}
