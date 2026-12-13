import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import type { BackgroundTask, PiRigApi } from '@/types/api'
import {
  activeBackgroundTaskCount,
  backgroundTaskSessionCounts,
  markBackgroundTaskStopping,
  reduceBackgroundTasks,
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
      setTasks((current) => markBackgroundTaskStopping(current, id))
      const otherLive = tasksRef.current.some((candidate) => candidate.runtimeId === task.runtimeId
        && candidate.id !== task.id
        && (candidate.status === 'running' || candidate.status === 'stopping'))
      if (task.toolCallId) {
        try {
          const cancelled = await bridge?.agent.cancelBackgroundTask(task.runtimeId, task.toolCallId)
          if (cancelled) {
            setTasks((current) => current.map((candidate) => (
              candidate.id === id && (candidate.status === 'stopping' || candidate.status === 'running')
                ? { ...candidate, status: 'stopped', endedAt: Date.now(), updatedAt: Date.now() }
                : candidate
            )))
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
      }
      try {
        await bridge?.agent.command(task.runtimeId, { type: 'abort' })
        return true
      } catch {
        // The abort queue can sit behind a tool that cannot see it. Escalate to a
        // runtime stop, which closes the model stream and kills the process tree.
        try {
          await bridge?.agent.stop(task.runtimeId)
          return true
        } catch (error) {
          reportError?.(new Error(`Could not stop background task: ${errorMessage(error)}`))
          return false
        }
      }
    },
    [bridge, reportError],
  )

  const stopAll = useCallback(async (): Promise<void> => {
    const targets = visibleRef.current.filter((task) => task.status === 'running')
    if (targets.length === 0) return
    const at = Date.now()
    const ids = new Set(targets.map((task) => task.id))
    setTasks((current) => current.map((task) => (ids.has(task.id) ? { ...task, status: 'stopping', updatedAt: at } : task)))
    const runtimes = new Set(targets.map((task) => task.runtimeId))
    await Promise.all(targets.map(async (task) => {
      if (!task.toolCallId) return
      try {
        await bridge?.agent.cancelBackgroundTask(task.runtimeId, task.toolCallId)
      } catch (error) {
        reportError?.(new Error(`Could not stop background task: ${errorMessage(error)}`))
      }
    }))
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
  }, [bridge, reportError])

  return { tasks: visibleTasks, count: activeBackgroundTaskCount(visibleTasks), sessionCounts, stop, stopAll }
}
