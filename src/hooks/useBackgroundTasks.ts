import { useCallback, useEffect, useRef, useState } from 'react'
import type { BackgroundTask, PiRigApi } from '@/types/api'
import { activeBackgroundTaskCount, markBackgroundTaskStopping, reduceBackgroundTasks } from '@/lib/background-tasks'
import { errorMessage } from '@/lib/errors'

export interface BackgroundTasksController {
  tasks: BackgroundTask[]
  count: number
  stop(id: string): Promise<boolean>
  stopAll(): Promise<void>
}

/** Watches every runtime's tool events, so the title-bar task list survives session switches. */
export function useBackgroundTasks(bridge: PiRigApi | null, reportError?: (error: unknown) => void): BackgroundTasksController {
  const [tasks, setTasks] = useState<BackgroundTask[]>([])
  const tasksRef = useRef(tasks)
  tasksRef.current = tasks

  useEffect(() => {
    if (!bridge) return
    return bridge.agent.onEvent((envelope) => {
      setTasks((current) => {
        const next = reduceBackgroundTasks(current, envelope)
        return next === current ? current : next
      })
    })
  }, [bridge])

  const stop = useCallback(
    async (id: string): Promise<boolean> => {
      const task = tasksRef.current.find((candidate) => candidate.id === id)
      if (task?.status !== 'running') return false
      setTasks((current) => markBackgroundTaskStopping(current, id))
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
    const runtimeIds = new Set(tasksRef.current.filter((task) => task.status === 'running').map((task) => task.runtimeId))
    if (runtimeIds.size === 0) return
    const at = Date.now()
    setTasks((current) => current.map((task) => (task.status === 'running' ? { ...task, status: 'stopping', updatedAt: at } : task)))
    await Promise.all(
      [...runtimeIds].map(async (runtimeId) => {
        try {
          await bridge?.agent.command(runtimeId, { type: 'abort' })
        } catch {
          try {
            await bridge?.agent.stop(runtimeId)
          } catch (error) {
            reportError?.(new Error(`Could not stop background tasks: ${errorMessage(error)}`))
          }
        }
      }),
    )
  }, [bridge, reportError])

  return { tasks, count: activeBackgroundTaskCount(tasks), stop, stopAll }
}
