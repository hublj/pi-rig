import { memo } from 'react'
import { Check, Circle, ListTodo, LoaderCircle, X } from 'lucide-react'
import { summarizeAgentTodoPhase, summarizeAgentTodos } from '@/lib/agent-todos'
import { HARNESS_SHORT_NAMES } from '@/lib/harness'
import { useI18n, type MessageKey } from '@/lib/i18n'
import type { AgentTodoPhase, AgentTodoStatus } from '@/types/api'

interface TasksPanelProps {
  /** Latest task list reported by the harness; empty or absent when it has none. */
  todos?: AgentTodoPhase[]
  /** Short harness name for the empty-state copy ("Pi" / "OMP"). */
  shortName?: string
}

const STATUS_META: Record<AgentTodoStatus, { icon: typeof Check; className: string; label: MessageKey }> = {
  completed: { icon: Check, className: 'is-completed', label: 'inspector.tasks.status.completed' },
  in_progress: { icon: LoaderCircle, className: 'is-active', label: 'inspector.tasks.status.active' },
  pending: { icon: Circle, className: 'is-pending', label: 'inspector.tasks.status.pending' },
  abandoned: { icon: X, className: 'is-abandoned', label: 'inspector.tasks.status.abandoned' },
}

export const TasksPanel = memo(function TasksPanel({ todos, shortName = HARNESS_SHORT_NAMES.pi }: TasksPanelProps) {
  const { t } = useI18n()
  const summary = summarizeAgentTodos(todos)
  if (!todos?.length || summary.total === 0) {
    return <div className="inspector-scroll scroll-area tasks-panel tasks-panel--empty">
      <span className="tasks-empty-icon"><ListTodo size={20}/></span>
      <strong>{t('inspector.tasks.empty.title')}</strong>
      <p>{shortName === HARNESS_SHORT_NAMES.omp ? t('inspector.tasks.empty.omp') : t('inspector.tasks.empty.other', { name: shortName })}</p>
    </div>
  }
  const percent = summary.total > 0 ? Math.round((summary.completed / summary.total) * 100) : 0
  return <div className="inspector-scroll scroll-area tasks-panel">
    <section className="tasks-hero">
      <div className="tasks-hero__head"><span>{t('inspector.tasks.title')}</span><span className="tasks-ratio">{summary.completed}/{summary.total}</span></div>
      <h2>{summary.remaining > 0 ? t('inspector.tasks.remaining', { count: summary.remaining }) : t('inspector.tasks.complete')}</h2>
      <div className="tasks-meter" role="progressbar" aria-valuemin={0} aria-valuemax={summary.total} aria-valuenow={summary.completed} aria-label={t('inspector.tasks.title')}><span style={{ width: `${percent}%` }}/></div>
      {summary.current ? <p className="tasks-now"><span>{t('inspector.tasks.current')}</span>{summary.current.task.content}<small>{summary.current.phase}</small></p> : null}
    </section>
    {todos.map((phase) => {
      const counts = summarizeAgentTodoPhase(phase)
      return <section className="tasks-phase" key={phase.name}>
        <header><h3>{phase.name}</h3><small>{counts.completed}/{counts.total}</small></header>
        <ol className="tasks-list">
          {phase.tasks.map((task, index) => {
            const meta = STATUS_META[task.status]
            const Icon = meta.icon
            return <li className={`tasks-item ${meta.className}`} key={`${task.content}-${index}`}>
              <span className="tasks-item__icon" title={t(meta.label)} aria-label={t(meta.label)}><Icon size={13} className={task.status === 'in_progress' ? 'spin' : undefined}/></span>
              <span className="tasks-item__text">{task.content}</span>
            </li>
          })}
        </ol>
      </section>
    })}
    {summary.abandoned > 0 ? <p className="tasks-abandoned">{t('inspector.tasks.abandoned', { count: summary.abandoned })}</p> : null}
  </div>
})
