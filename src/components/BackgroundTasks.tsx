import { useEffect, useMemo, useRef, useState } from 'react'
import { Activity, ChevronDown, ChevronRight, Download, Globe2, Hammer, Terminal } from 'lucide-react'
import { useI18n, type MessageKey } from '@/lib/i18n'
import { backgroundTaskRows } from '@/lib/background-tasks'
import type { BackgroundTask, BackgroundTaskKind, BackgroundTaskStatus } from '@/types/api'

type Tone = 'running' | 'failed' | 'completed' | 'stopped'

const STATUS_KEY: Record<BackgroundTaskStatus, MessageKey> = {
  running: 'backgroundTasks.status.running',
  stopping: 'backgroundTasks.status.stopping',
  completed: 'backgroundTasks.status.completed',
  failed: 'backgroundTasks.status.failed',
  stopped: 'backgroundTasks.status.stopped',
}

interface BackgroundTasksButtonProps {
  tasks: BackgroundTask[]
  onStop(id: string): Promise<boolean> | undefined
  onStopAll(): Promise<void> | undefined
}

function toneOf(task: BackgroundTask): Tone {
  if (task.status === 'running' || task.status === 'stopping') return 'running'
  if (task.status === 'failed') return 'failed'
  if (task.status === 'completed') return 'completed'
  return 'stopped'
}

function aggregateTone(tasks: BackgroundTask[]): Tone {
  if (tasks.some((task) => task.status === 'running' || task.status === 'stopping')) return 'running'
  if (tasks.some((task) => task.status === 'failed')) return 'failed'
  if (tasks.some((task) => task.status === 'completed')) return 'completed'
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

export function BackgroundTasksButton({ tasks, onStop, onStopAll }: BackgroundTasksButtonProps) {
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
  if (rows.length === 0) return null

  const tone = aggregateTone(rows)
  const liveCount = rows.filter((task) => task.status === 'running' || task.status === 'stopping').length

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
        <span className="background-tasks__trigger-count">{rows.length}</span>
      </button>
      {open ? (
        <section className="background-tasks__popover" role="dialog" aria-label={t('backgroundTasks.title')}>
          <header className="background-tasks__header">
            <div>
              <strong>{t('backgroundTasks.title')}</strong>
              <span>{t('backgroundTasks.summary', { count: liveCount, total: rows.length })}</span>
            </div>
            {liveCount > 0 ? (
              <button type="button" className="background-tasks__stop-all" onClick={() => void onStopAll()}>
                {t('backgroundTasks.stopAll')}
              </button>
            ) : null}
          </header>
          <div className="background-tasks__list">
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
          </div>
        </section>
      ) : null}
    </div>
  )
}
