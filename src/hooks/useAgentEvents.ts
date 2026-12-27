import { useEffect, useLayoutEffect, useRef } from 'react'
import { contextUsageFromEvent, promptPrefixFromEvent, sessionUsageFromEvent } from '@/app/agent-events'
import { applySessionLifecycleEvent, sessionLifecycleChange } from '@/app/session-attention'
import { fallbackModelFromRecord } from '@/lib/events/model-fallback'
import { parseSessionActionSnapshot } from '@/lib/session-actions'
import { parseAgentTodoPhases } from '@/lib/agent-todos'
import { eventGeneratedImagePaths } from '@/lib/generated-images'
import type { WorkspaceSnapshot } from '@/app/workspace'
import type { PiRigApi, RuntimeInfo, SessionActionSnapshot, SessionRecord } from '@/types/api'

const NOOP = () => undefined
/** Give a retry-continuation event time to arrive before announcing that the turn finished. */
const TURN_COMPLETE_NOTIFICATION_DELAY_MS = 800

export interface TurnCompletionNotice {
  sessionFile: string
  /** The finished chat is the one on screen; the main process still checks window focus. */
  visible: boolean
}

interface UseAgentEventsOptions {
  bridge: PiRigApi | null
  runtimeIdRef: React.RefObject<string | null>
  runtimeSessionsRef: React.RefObject<Map<string, string>>
  workspaceRef: React.RefObject<WorkspaceSnapshot>
  setSessions: React.Dispatch<React.SetStateAction<SessionRecord[]>>
  setRuntime: React.Dispatch<React.SetStateAction<RuntimeInfo | null>>
  reconcileQueuedPrompts?(snapshot: SessionActionSnapshot): void
  clearQueuedPromptFlushFailures?(): void
  dropPendingSteers(runtimeId?: string): void
  detachRuntime(runtimeId: string): void
  queueAgentEvent(event: Record<string, unknown>): void
  reconcileTranscriptForEvent(runtimeId: string, event: Record<string, unknown>): void
  showExtensionUi(runtimeId: string, event: Record<string, unknown>): void
  clearExtensionUi(runtimeId?: string): void
  refreshGit(): Promise<void>
  refreshGitOnTerminalEvent: boolean
  activeSessionVisible: boolean
  onTurnComplete?(notice: TurnCompletionNotice): void
  /** Called when the active runtime finishes an image-generation tool with saved files. */
  onImageGenerated?(): void
}

export function useAgentEvents({
  bridge,
  runtimeIdRef,
  runtimeSessionsRef,
  workspaceRef,
  setSessions,
  setRuntime,
  reconcileQueuedPrompts = NOOP,
  clearQueuedPromptFlushFailures = NOOP,
  dropPendingSteers,
  detachRuntime,
  queueAgentEvent,
  reconcileTranscriptForEvent,
  showExtensionUi,
  clearExtensionUi,
  refreshGit,
  refreshGitOnTerminalEvent,
  activeSessionVisible,
  onTurnComplete,
  onImageGenerated,
}: UseAgentEventsOptions) {
  const activeSessionVisibleRef = useRef(activeSessionVisible)
  useLayoutEffect(() => { activeSessionVisibleRef.current = activeSessionVisible }, [activeSessionVisible])
  const onTurnCompleteRef = useRef(onTurnComplete)
  useLayoutEffect(() => { onTurnCompleteRef.current = onTurnComplete }, [onTurnComplete])
  const onImageGeneratedRef = useRef(onImageGenerated)
  useLayoutEffect(() => { onImageGeneratedRef.current = onImageGenerated }, [onImageGenerated])
  useEffect(() => {
    if (!bridge) return
    let gitRefreshTimer: number | null = null
    const completionTimers = new Map<string, number>()
    const cancelCompletion = (runtimeId: string) => {
      const timer = completionTimers.get(runtimeId)
      if (timer === undefined) return
      window.clearTimeout(timer)
      completionTimers.delete(runtimeId)
    }
    const scheduleCompletion = (runtimeId: string, sessionFile: string) => {
      cancelCompletion(runtimeId)
      const timer = window.setTimeout(() => {
        completionTimers.delete(runtimeId)
        const shownFile = workspaceRef.current.sessionFile ?? (runtimeIdRef.current === runtimeId ? sessionFile : undefined)
        onTurnCompleteRef.current?.({
          sessionFile,
          visible: activeSessionVisibleRef.current && shownFile === sessionFile,
        })
      }, TURN_COMPLETE_NOTIFICATION_DELAY_MS)
      completionTimers.set(runtimeId, timer)
    }
    const scheduleGitRefresh = () => {
      if (gitRefreshTimer !== null) return
      gitRefreshTimer = window.setTimeout(() => {
        gitRefreshTimer = null
        void refreshGit()
      }, 160)
    }
    const unsubscribe = bridge.agent.onEvent(({ runtimeId, event }) => {
      const type = typeof event.type === 'string' ? event.type : ''
      const sessionFile = runtimeSessionsRef.current.get(runtimeId)
        ?? (runtimeIdRef.current === runtimeId ? workspaceRef.current.sessionFile : undefined)
      // Completion reminders belong to the turn, not the focused runtime, so
      // they are scheduled and cancelled before the non-active early return.
      if (type === 'agent_end' && sessionFile) scheduleCompletion(runtimeId, sessionFile)
      else if (type === 'agent_start' || type === 'turn_start' || type === 'auto_retry_start' || type === 'runtime_exit') cancelCompletion(runtimeId)
      if (sessionFile) {
        runtimeSessionsRef.current.set(runtimeId, sessionFile)
        if (sessionLifecycleChange(event)) {
          // A new chat shows its own runtime's session before it adopts it.
          const shownFile = workspaceRef.current.sessionFile ?? (runtimeIdRef.current === runtimeId ? sessionFile : undefined)
          const visible = activeSessionVisibleRef.current && shownFile === sessionFile
          setSessions((items) => items.map((session) => session.filePath === sessionFile
            ? applySessionLifecycleEvent(session, event, visible)
            : session))
        }
      }
      showExtensionUi(runtimeId, event)
      if (type === 'runtime_exit') clearExtensionUi(runtimeId)
      if (runtimeIdRef.current !== runtimeId) {
        if (type === 'runtime_exit') { dropPendingSteers(runtimeId); detachRuntime(runtimeId) }
        return
      }
      if (type === 'context_usage') {
        const contextUsage = contextUsageFromEvent(event)
        if (contextUsage) setRuntime((current) => current?.runtimeId === runtimeId ? { ...current, contextUsage } : current)
        return
      }
      if (type === 'session_usage') {
        const sessionUsage = sessionUsageFromEvent(event)
        if (sessionUsage) setRuntime((current) => current?.runtimeId === runtimeId ? { ...current, sessionUsage } : current)
        return
      }
      if (type === 'prompt_prefix') {
        const promptPrefix = promptPrefixFromEvent(event)
        if (promptPrefix) setRuntime((current) => current?.runtimeId === runtimeId ? { ...current, promptPrefix } : current)
        return
      }
      if (type === 'session_action_update') {
        const sessionActions = parseSessionActionSnapshot(event.actions)
        if (sessionActions) {
          setRuntime((current) => current?.runtimeId === runtimeId ? { ...current, sessionActions } : current)
          reconcileQueuedPrompts(sessionActions)
        }
      }
      if (type === 'session_todos') {
        const todoPhases = parseAgentTodoPhases(event.todoPhases)
        if (todoPhases) setRuntime((current) => current?.runtimeId === runtimeId ? { ...current, todoPhases } : current)
        return
      }

      if (type === 'tool_execution_end' && eventGeneratedImagePaths(event).length) onImageGeneratedRef.current?.()
      queueAgentEvent(event)
      reconcileTranscriptForEvent(runtimeId, event)
      if (type === 'agent_start') {
        setRuntime((current) => current?.runtimeId === runtimeId
          ? { ...current, isStreaming: true, isCompacting: false, executingModel: null }
          : current)
      }
      if (type === 'retry_fallback_applied' || type === 'retry_fallback_succeeded') {
        const fallback = fallbackModelFromRecord(event)
        if (fallback) {
          setRuntime((current) => current?.runtimeId === runtimeId
            ? { ...current, executingModel: { provider: fallback.provider, id: fallback.id, label: fallback.label, isFallback: true } }
            : current)
        }
      }
      if (type === 'compaction_start') {
        setRuntime((current) => current?.runtimeId === runtimeId ? { ...current, isCompacting: true } : current)
      }
      if (type === 'compaction_end') {
        setRuntime((current) => current?.runtimeId === runtimeId
          ? { ...current, isCompacting: false, isStreaming: event.willRetry === true || current.isStreaming }
          : current)
      }
      // A provider auto-retry continues the same turn after a backoff delay:
      // the agent_end that preceded auto_retry_start was not the end of the
      // turn, so the runtime stays busy until the retry resolves.
      if (type === 'auto_retry_start') {
        setRuntime((current) => current?.runtimeId === runtimeId ? { ...current, isStreaming: true } : current)
      }
      if (type === 'auto_retry_end' && event.success !== true) {
        setRuntime((current) => current?.runtimeId === runtimeId ? { ...current, isStreaming: false } : current)
      }
      if (type === 'runtime_exit') {
        clearExtensionUi(runtimeId)
        dropPendingSteers(runtimeId)
        detachRuntime(runtimeId)
      } else if (type === 'agent_end' || type === 'extension_error' || type === 'error' || type === 'transport_error') {
        clearQueuedPromptFlushFailures()
        setRuntime((current) => current?.runtimeId === runtimeId ? { ...current, isStreaming: false, isCompacting: false } : current)
        if (refreshGitOnTerminalEvent) scheduleGitRefresh()
      }
    })
    return () => {
      unsubscribe()
      for (const timer of completionTimers.values()) window.clearTimeout(timer)
      completionTimers.clear()
      if (gitRefreshTimer !== null) window.clearTimeout(gitRefreshTimer)
    }
  }, [
    bridge,
    clearExtensionUi,
    clearQueuedPromptFlushFailures,
    dropPendingSteers,
    detachRuntime,
    reconcileQueuedPrompts,
    workspaceRef,
    queueAgentEvent,
    reconcileTranscriptForEvent,
    refreshGit,
    refreshGitOnTerminalEvent,
    runtimeIdRef,
      runtimeSessionsRef,
    setRuntime,
    setSessions,
    showExtensionUi,
  ])
}
