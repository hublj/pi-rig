import { useEffect, useMemo, useRef, useState } from 'react'
import { Activity, Bot, ChevronDown, ChevronRight, Download, Globe2, Hammer, Terminal } from 'lucide-react'
import { useChildHistory } from '@/hooks/useChildHistory'
import { useI18n, type MessageKey } from '@/lib/i18n'
import { backgroundTaskRows } from '@/lib/background-tasks'
import type { BackgroundTask, BackgroundTaskKind, BackgroundTaskStatus, HarnessId, PiRigApi, TranscriptMessage } from '@/types/api'
import type { ChildSession } from '@/types/subagents'

type Tone = 'running' | 'failed' | 'completed' | 'stopped'

const STATUS_KEY: Record<BackgroundTaskStatus, MessageKey> = {
  running: 'backgroundTasks.status.running',
  stopping: 'backgroundTasks.status.stopping',
  completed: 'backgroundTasks.status.completed',
  failed: 'backgroundTasks.status.failed',
  stopped: 'backgroundTasks.status.stopped',
}

export interface SubagentHistoryContext {
  api: PiRigApi['subagents']
  parentFile?: string
  harness: HarnessId
}

interface BackgroundTasksButtonProps {
  tasks: BackgroundTask[]
  /** Running children of the active session, merged into the same live-work entry. */
  subagents?: ChildSession[]
  subagentHistory?: SubagentHistoryContext
  onOpenSubagent?(child: ChildSession, trigger: HTMLButtonElement): void
  onStopSubagent?(child: ChildSession): Promise<boolean> | undefined
  onStop(id: string): Promise<boolean> | undefined
  onStopAll(): Promise<void> | undefined
}

function toneOf(task: BackgroundTask): Tone {
  if (task.status === 'running' || task.status === 'stopping') return 'running'
  if (task.status === 'failed') return 'failed'
  if (task.status === 'completed') return 'completed'
  return 'stopped'
}

function kindIcon(kind: BackgroundTaskKind) {
  if (kind === 'download') return Download
  if (kind === 'build') return Hammer
  if (kind === 'browser') return Globe2
  return Terminal
}

function elapsed(task: BackgroundTask, now: number): string {
  const end = task.endedAt ?? now
  const seconds = Math.max(0, Math.floor((end - task.startedAt) / 1000))
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  const rest = seconds % 60
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}` : `${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}`
}

function statusLabel(status: BackgroundTaskStatus, t: ReturnType<typeof useI18n>['t']): string {
  return t(STATUS_KEY[status])
}

const DETAIL_KEYS = ['command', 'cmd', 'path', 'file_path', 'pattern', 'query', 'url']

function detailOf(args: unknown): string | undefined {
  if (!args || typeof args !== 'object') return undefined
  const record = args as Record<string, unknown>
  for (const key of DETAIL_KEYS) {
    const value = record[key]
    if (typeof value === 'string' && value.trim()) return value.trim().replace(/\s+/g, ' ').slice(0, 120)
  }
  return undefined
}

function briefOf(task: string | undefined): string | undefined {
  if (!task) return undefined
  const first = task.split('\n').find((line) => line.trim())
  if (!first) return undefined
  return first.replace(/^\s*(task|任务)\s*[:：]\s*/i, '').trim().slice(0, 72)
}

interface ChildActivityStep { key: string; name: string; detail?: string; done: boolean }

/** Mirrors ChildHistoryPane's step track, keeping the tool argument summary for the popover. */
function childSteps(messages: TranscriptMessage[]): ChildActivityStep[] {
  const steps: ChildActivityStep[] = []
  messages.forEach((message, messageIndex) => {
    message.parts.forEach((part, partIndex) => {
      if (part.type === 'toolCall') {
        steps.push({
          key: part.partId ?? `${message.id}-${messageIndex}-${partIndex}`,
          name: part.name,
          detail: detailOf(part.args),
          done: false,
        })
      } else if (part.type === 'toolResult') {
        const open = [...steps].reverse().find((step) => !step.done && step.name === part.name)
        if (open) open.done = true
      }
    })
  })
  return steps
}

function stepLabel(step: ChildActivityStep): string {
  return step.detail ? `${step.name} · ${step.detail}` : step.name
}

function SubagentTaskRow({ child, history, onOpen, onStop }: { child: ChildSession; history?: SubagentHistoryContext; onOpen?(child: ChildSession, trigger: HTMLButtonElement): void; onStop?(child: ChildSession): Promise<boolean> | undefined }) {
  const { t } = useI18n()
  const { state } = useChildHistory(history?.api, history?.parentFile, child.id, history?.harness ?? 'omp')
  const [expanded, setExpanded] = useState(false)
  const [stopping, setStopping] = useState(false)
  const steps = useMemo(() => childSteps(state.messages), [state.messages])
  const activeStep = [...steps].reverse().find((step) => !step.done)
  const brief = briefOf(child.task)
  const recent = steps.slice(-6)
  const stop = async () => {
    if (stopping || !onStop) return
    setStopping(true)
    let stopped = false
    try { stopped = Boolean(await onStop(child)) } catch { stopped = false }
    if (!stopped) setStopping(false)
  }
  return (
    <article className="background-task background-task--subagent is-running">
      <div className="background-task__row background-task__row--subagent">
        <span className="background-task__dot is-running" aria-hidden="true" />
        <Bot className="background-task__kind" size={14} aria-hidden="true" />
        <button type="button" className="background-task__main" aria-expanded={expanded} title={child.task} onClick={() => setExpanded((value) => !value)}>
          <span className="background-task__title">{child.title}</span>
          <span className="background-task__meta">{t('children.working')}{activeStep ? ` · ${stepLabel(activeStep)}` : ''}</span>
          {brief ? <span className="background-task__hint">{brief}</span> : null}
        </button>
        <div className="background-task__actions">
          {onStop && child.runId ? (
            <button type="button" className="background-task__stop" disabled={stopping} onClick={(event) => { event.stopPropagation(); void stop() }}>
              {stopping ? t('backgroundTasks.stopping') : t('backgroundTasks.stop')}
            </button>
          ) : null}
          <button type="button" className="background-task__view" disabled={!onOpen} onClick={(event) => onOpen?.(child, event.currentTarget)}>
            {t('backgroundTasks.view')}
          </button>
        </div>
        <span className="background-task__chevron" aria-hidden="true">
          {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        </span>
      </div>
      {expanded ? (
        <div className="background-task__detail background-task__detail--subagent">
          {child.task ? (
            <>
              <div className="background-task__detail-label">{t('children.task')}</div>
              <p className="background-task__subagent-task">{child.task}</p>
            </>
          ) : null}
          <div className="background-task__detail-label">{t('backgroundTasks.steps')}</div>
          {recent.length > 0 ? (
            <ol className="background-task__steps">
              {recent.map((step, index) => (
                <li key={step.key} className={step.done ? 'is-done' : 'is-live'}>
                  <span>{String(Math.max(1, steps.length - recent.length + index + 1)).padStart(2, '0')}</span>
                  <strong>{step.name}</strong>
                  {step.detail ? <em>{step.detail}</em> : null}
                </li>
              ))}
            </ol>
          ) : (
            <p className="background-task__subagent-empty">{t('children.empty')}</p>
          )}
        </div>
      ) : null}
    </article>
  )
}

export function BackgroundTasksButton({ tasks, subagents, subagentHistory, onOpenSubagent, onStopSubagent, onStop, onStopAll }: BackgroundTasksButtonProps) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const [expanded, setExpanded] = useState<string | null>(null)
  const [now, setNow] = useState(Date.now())
  const rootRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onPointer = (event: MouseEvent): void => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onPointer)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onPointer)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  useEffect(() => {
    if (!open || !tasks.some((task) => task.status === 'running' || task.status === 'stopping')) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [open, tasks])

  const rows = useMemo(() => backgroundTaskRows(tasks), [tasks])
  const runningSubagents = useMemo(() => (subagents ?? []).filter((child) => child.status === 'running'), [subagents])
  const liveTaskCount = rows.filter((task) => task.status === 'running' || task.status === 'stopping').length
  const liveCount = liveTaskCount + runningSubagents.length
  if (liveCount === 0) return null

  const tone: Tone = 'running'
  const total = rows.length + runningSubagents.length

  return (
    <div className="background-tasks" ref={rootRef}>
      <button
        type="button"
        className={`background-tasks__trigger is-${tone}`}
        aria-label={t('backgroundTasks.tooltip', { count: liveCount })}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen((value) => !value)}
      >
        <span className={`background-tasks__trigger-dot is-${tone}`} aria-hidden="true" />
        <Activity size={14} />
        <span className="background-tasks__trigger-label">{t('backgroundTasks.button')}</span>
        <span className="background-tasks__trigger-count">{liveCount}</span>
      </button>
      {open ? (
        <section className="background-tasks__popover" role="dialog" aria-label={t('backgroundTasks.title')}>
          <header className="background-tasks__header">
            <div>
              <strong>{t('backgroundTasks.title')}</strong>
              <span>{t('backgroundTasks.summary', { count: liveCount, total })}</span>
            </div>
            {liveTaskCount > 0 ? (
              <button type="button" className="background-tasks__stop-all" onClick={() => void onStopAll()}>
                {t('backgroundTasks.stopAll')}
              </button>
            ) : null}
          </header>
          <div className="background-tasks__list">
            {runningSubagents.length > 0 ? (
              <section className="background-tasks__group" aria-label={t('backgroundTasks.subagents')}>
                <div className="background-tasks__group-title">{t('backgroundTasks.subagents')}</div>
                {runningSubagents.map((child) => (
                  <SubagentTaskRow
                    key={child.id}
                    child={child}
                    history={subagentHistory}
                    onOpen={onOpenSubagent ? (selected, trigger) => { setOpen(false); onOpenSubagent(selected, trigger) } : undefined}
                    onStop={onStopSubagent}
                  />
                ))}
              </section>
            ) : null}
            {rows.length > 0 ? (
              <section className="background-tasks__group" aria-label={t('backgroundTasks.tasks')}>
                {runningSubagents.length > 0 ? <div className="background-tasks__group-title">{t('backgroundTasks.tasks')}</div> : null}
                {rows.map((task) => {
                  const taskTone = toneOf(task)
                  const Icon = kindIcon(task.kind)
                  const isExpanded = expanded === task.id
                  const isStopping = task.status === 'stopping'
                  return (
                    <article className={`background-task is-${taskTone}`} key={task.id}>
                      <div className="background-task__row">
                        <span className={`background-task__dot is-${taskTone}`} aria-hidden="true" />
                        <Icon className="background-task__kind" size={14} aria-hidden="true" />
                        <button type="button" className="background-task__main" aria-expanded={isExpanded} onClick={() => setExpanded((value) => (value === task.id ? null : task.id))}>
                          <span className="background-task__title">{task.title}</span>
                          <span className="background-task__meta">
                            {statusLabel(task.status, t)} · {elapsed(task, now)}
                            {task.processId !== undefined ? ` · PID ${task.processId}` : ''}
                            {task.progress !== undefined ? ` · ${Math.round(task.progress)}%` : ''}
                          </span>
                          {task.progressLabel && task.status === 'running' ? <span className="background-task__hint">{task.progressLabel}</span> : null}
                          {task.progress !== undefined && task.status === 'running' ? (
                            <span className="background-task__bar" aria-hidden="true">
                              <span style={{ width: `${Math.round(task.progress)}%` }} />
                            </span>
                          ) : null}
                        </button>
                        {task.status === 'running' || task.status === 'stopping' ? (
                          <button type="button" className="background-task__stop" disabled={isStopping} onClick={() => void onStop(task.id)}>
                            {isStopping ? t('backgroundTasks.stopping') : t('backgroundTasks.stop')}
                          </button>
                        ) : null}
                        <span className="background-task__chevron" aria-hidden="true">
                          {isExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                        </span>
                      </div>
                      {isExpanded ? (
                        <div className="background-task__detail">
                          <div className="background-task__detail-label">{t('backgroundTasks.command')}</div>
                          <pre className="background-task__command">{task.command}</pre>
                          <div className="background-task__detail-label">{t('backgroundTasks.output')}</div>
                          <pre className="background-task__output">{task.output || t('backgroundTasks.noOutput')}</pre>
                        </div>
                      ) : null}
                    </article>
                  )
                })}
              </section>
            ) : null}
          </div>
        </section>
      ) : null}
    </div>
  )
}
