import { AGENT_TODO_STATUSES, type AgentTodoItem, type AgentTodoPhase, type AgentTodoStatus } from '../types/api'

const TODO_STATUSES = new Set<string>(AGENT_TODO_STATUSES)
const MAX_TODO_PHASES = 64
const MAX_TODO_ITEMS_PER_PHASE = 256

function boundedText(value: unknown): string | undefined {
  return typeof value === 'string' ? value.slice(0, 4_096) : undefined
}

function parseTodoItem(value: unknown): AgentTodoItem | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const raw = value as Record<string, unknown>
  const content = boundedText(raw.content)
  if (content === undefined || typeof raw.status !== 'string' || !TODO_STATUSES.has(raw.status)) return null
  const details = boundedText(raw.details)
  const notes = boundedText(raw.notes)
  return {
    content,
    status: raw.status as AgentTodoStatus,
    ...(details !== undefined ? { details } : {}),
    ...(notes !== undefined ? { notes } : {}),
  }
}

/** Parses the OMP `todoPhases` payload; returns undefined when the shape is not a todo list. */
export function parseAgentTodoPhases(value: unknown): AgentTodoPhase[] | undefined {
  if (!Array.isArray(value) || value.length > MAX_TODO_PHASES) return undefined
  const phases: AgentTodoPhase[] = []
  for (const entry of value) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return undefined
    const raw = entry as Record<string, unknown>
    if (typeof raw.name !== 'string' || !Array.isArray(raw.tasks) || raw.tasks.length > MAX_TODO_ITEMS_PER_PHASE) return undefined
    // Drop malformed steps instead of hiding the whole list; a partly valid
    // list is still useful progress.
    const tasks = raw.tasks.map(parseTodoItem).filter((task): task is AgentTodoItem => task !== null)
    phases.push({ name: raw.name, tasks })
  }
  return phases
}

export interface AgentTodoSummary {
  /** Steps that still count toward completion (abandoned steps are excluded). */
  total: number
  completed: number
  abandoned: number
  remaining: number
  /** First in-progress step, or the next pending one. */
  current?: { phase: string; task: AgentTodoItem }
}

export function summarizeAgentTodos(phases: AgentTodoPhase[] | undefined): AgentTodoSummary {
  let total = 0
  let completed = 0
  let abandoned = 0
  let current: AgentTodoSummary['current']
  let firstPending: AgentTodoSummary['current']
  for (const phase of phases ?? []) {
    for (const task of phase.tasks) {
      if (task.status === 'abandoned') {
        abandoned += 1
        continue
      }
      total += 1
      if (task.status === 'completed') completed += 1
      else if (task.status === 'in_progress') current ??= { phase: phase.name, task }
      else firstPending ??= { phase: phase.name, task }
    }
  }
  current ??= firstPending
  return { total, completed, abandoned, remaining: total - completed, ...(current ? { current } : {}) }
}

export function summarizeAgentTodoPhase(phase: AgentTodoPhase): { total: number; completed: number } {
  let total = 0
  let completed = 0
  for (const task of phase.tasks) {
    if (task.status === 'abandoned') continue
    total += 1
    if (task.status === 'completed') completed += 1
  }
  return { total, completed }
}

export function sameAgentTodoPhases(left: AgentTodoPhase[] | undefined, right: AgentTodoPhase[]): boolean {
  if (left === right) return true
  if (!left || left.length !== right.length) return false
  return left.every((phase, phaseIndex) => {
    const other = right[phaseIndex]
    return phase.name === other.name && phase.tasks.length === other.tasks.length && phase.tasks.every((task, taskIndex) => {
      const mirror = other.tasks[taskIndex]
      return task.content === mirror.content && task.status === mirror.status && task.details === mirror.details && task.notes === mirror.notes
    })
  })
}
