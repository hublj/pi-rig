import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import type { BackgroundTask, PiRigApi } from '@/types/api'
import {
  activeBackgroundTaskCount,
  backgroundTaskSessionCounts,
  markBackgroundTaskStopped,
  markBackgroundTaskStopping,
  reduceBackgroundTasks,
  revertBackgroundTaskStopping,
  visibleBackgroundTasks,
} from '@/lib/background-tasks'
import { errorMessage } from '@/lib/errors'

export interface BackgroundTasksOptions {
  /** Only rows from this conversation are exposed to the title bar. */
  activeSessionFile?: string
  /** A live runtime whose events belong to the active conversation before mapping finishes. */
  activeRuntimeId?: string
  runtimeSessionsRef?: RefObject<Map<string, string>>
  reportError?(error: unknown): void
}

export interface BackgroundTasksController {
  tasks: BackgroundTask[]
  count: number
  /** Running counts by session file, for sidebar rows outside the active conversation. */
  sessionCounts: Record<string, number>
  stop(id: string): Promise<boolean>
  stopAll(): Promise<void>
}

/** Watches every runtime's tool events, but only surfaces rows for the active session. */
export function useBackgroundTasks(bridge: PiRigApi | null, options: BackgroundTasksOptions = {}): BackgroundTasksController {
  const { activeSessionFile, activeRuntimeId, runtimeSessionsRef, reportError } = options
  const [tasks, setTasks] = useState<BackgroundTask[]>([])
  const tasksRef = useRef(tasks)
  tasksRef.current = tasks
  // One runtime stop per runtime: sibling rows that share it only wait for it.
  const runtimeStopsRef = useRef<Set<string>>(new Set())

  const activeSessionFileRef = useRef(activeSessionFile)
  const activeRuntimeIdRef = useRef(activeRuntimeId)
  activeSessionFileRef.current = activeSessionFile
  activeRuntimeIdRef.current = activeRuntimeId

  const localSessionsRef = useRef<Map<string, string>>(new Map())
  const sessionFor = useCallback(
    (runtimeId: string): string | undefined => {
      const map = runtimeSessionsRef?.current ?? localSessionsRef.current
      const mapped = map.get(runtimeId)
      if (mapped) return mapped
      return activeRuntimeIdRef.current === runtimeId ? activeSessionFileRef.current : undefined
    },
    [runtimeSessionsRef],
  )

  const visibleTasks = useMemo(() => visibleBackgroundTasks(tasks, activeSessionFile), [tasks, activeSessionFile])
  const visibleRef = useRef(visibleTasks)
  visibleRef.current = visibleTasks
  const sessionCountsRef = useRef<Record<string, number>>({})
  const sessionCounts = useMemo(() => {
    const next = backgroundTaskSessionCounts(tasks)
    const previous = sessionCountsRef.current
    const nextKeys = Object.keys(next)
    const previousKeys = Object.keys(previous)
    const unchanged =
      nextKeys.length === previousKeys.length
      && nextKeys.every((key) => previous[key] === next[key])
    if (unchanged) return previous
    sessionCountsRef.current = next
    return next
  }, [tasks])

  useEffect(() => {
    if (!bridge) return
    return bridge.agent.onEvent((envelope) => {
      if (envelope.sessionFile) (runtimeSessionsRef?.current ?? localSessionsRef.current).set(envelope.runtimeId, envelope.sessionFile)
      const sessionFile = envelope.sessionFile ?? sessionFor(envelope.runtimeId)
      setTasks((current) => {
        const next = reduceBackgroundTasks(current, envelope, sessionFile)
        return next === current ? current : next
      })
    })
  }, [bridge, runtimeSessionsRef, sessionFor])

  const stop = useCallback(
    async (id: string): Promise<boolean> => {
      const task = tasksRef.current.find((candidate) => candidate.id === id)
      if (task?.status !== 'running') return false
      const requestedAt = Date.now()
      setTasks((current) => markBackgroundTaskStopping(current, id, requestedAt))

      // A job the harness detached from its tool call carries neither a tool call
      // id nor a PID: cancelling it and aborting the turn both miss it, because the
      // command outlives the tool call that started it. The runtime's own process
      // tree is the only handle the shell still has, so stopping the runtime is
      // what actually ends the download (and settles every row it owned).
      if (!task.toolCallId) {
        const alreadyStopping = runtimeStopsRef.current.has(task.runtimeId)
        runtimeStopsRef.current.add(task.runtimeId)
        try {
          if (!alreadyStopping) await bridge?.agent.stop(task.runtimeId)
        } catch (error) {
          runtimeStopsRef.current.delete(task.runtimeId)
          reportError?.(new Error(`Could not stop background task: ${errorMessage(error)}`))
          setTasks((current) => revertBackgroundTaskStopping(current, id, requestedAt))
          return false
        }
        setTasks((current) => markBackgroundTaskStopped(current, id))
        return true
      }

      const otherLive = tasksRef.current.some((candidate) => candidate.runtimeId === task.runtimeId
        && candidate.id !== task.id
        && (candidate.status === 'running' || candidate.status === 'stopping'))
      try {
        const cancelled = await bridge?.agent.cancelBackgroundTask(task.runtimeId, task.toolCallId)
        if (cancelled) {
          setTasks((current) => markBackgroundTaskStopped(current, id))
          // Killing the process is not enough: the tool call may still be
          // pending inside the harness. On the last live task of this runtime,
          // close the turn too so the run cannot stay "streaming" forever.
          if (!otherLive) {
            try { await bridge?.agent.command(task.runtimeId, { type: 'abort' }) } catch { /* the process is already gone; the close check reconciles */ }
          }
          return true
        }
      } catch (error) {
        reportError?.(new Error(`Could not stop background task: ${errorMessage(error)}`))
      }
      try {
        await bridge?.agent.command(task.runtimeId, { type: 'abort' })
        return true
      } catch {
        // The abort queue can sit behind a tool that cannot see it. Escalate to a
        // runtime stop, which closes the model stream and kills the process tree.
        try {
          await bridge?.agent.stop(task.runtimeId)
          setTasks((current) => markBackgroundTaskStopped(current, id))
          return true
        } catch (error) {
          reportError?.(new Error(`Could not stop background task: ${errorMessage(error)}`))
          setTasks((current) => revertBackgroundTaskStopping(current, id, requestedAt))
          return false
        }
      }
    },
    [bridge, reportError],
  )

  const stopAll = useCallback(async (): Promise<void> => {
    const targets = visibleRef.current.filter((task) => task.status === 'running')
    if (targets.length === 0) return
    // Rows whose runtime tree is being stopped take their runtime's other rows
    // with them, so those runtimes need no separate abort afterwards.
    const killedByRuntime = [...new Set(targets.filter((task) => !task.toolCallId).map((task) => task.runtimeId))]
    await Promise.all(targets.map((task) => stop(task.id)))
    const runtimes = new Set(targets
      .map((task) => task.runtimeId)
      .filter((runtimeId) => !killedByRuntime.includes(runtimeId)))
    // Every runtime that had a live row also gets its turn closed. Cancelling
    // the process alone can leave the tool call pending and the run streaming.
    await Promise.all([...runtimes].map(async (runtimeId) => {
      try {
        await bridge?.agent.command(runtimeId, { type: 'abort' })
      } catch {
        try {
          await bridge?.agent.stop(runtimeId)
        } catch (error) {
          reportError?.(new Error(`Could not stop background tasks: ${errorMessage(error)}`))
        }
      }
    }))
  }, [bridge, reportError, stop])

  return { tasks: visibleTasks, count: activeBackgroundTaskCount(visibleTasks), sessionCounts, stop, stopAll }
}
