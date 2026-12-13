import { describe, expect, it } from 'vitest'
import { parseAgentTodoPhases, sameAgentTodoPhases, summarizeAgentTodoPhase, summarizeAgentTodos } from '../../src/lib/agent-todos'
import type { AgentTodoPhase } from '../../src/types/api'

const phases: AgentTodoPhase[] = [
  { name: 'Setup', tasks: [
    { content: 'Install dependencies', status: 'completed' },
    { content: 'Configure the workspace', status: 'in_progress' },
    { content: 'Dropped idea', status: 'abandoned' },
  ] },
  { name: 'Build', tasks: [{ content: 'Write the feature', status: 'pending' }] },
]

describe('agent todo parsing', () => {
  it('accepts the OMP phase shape and preserves step details', () => {
    expect(parseAgentTodoPhases(phases)).toEqual(phases)
    expect(parseAgentTodoPhases([
      { name: 'Phase', tasks: [{ content: 'Task', status: 'pending', details: 'why', notes: 'note' }] },
    ])).toEqual([{ name: 'Phase', tasks: [{ content: 'Task', status: 'pending', details: 'why', notes: 'note' }] }])
  })

  it('drops malformed steps and rejects a malformed phase list', () => {
    expect(parseAgentTodoPhases([
      { name: 'Phase', tasks: [{ content: 'Keep', status: 'pending' }, { content: 'Bad status', status: 'doing' }, { status: 'pending' }] },
    ])).toEqual([{ name: 'Phase', tasks: [{ content: 'Keep', status: 'pending' }] }])
    expect(parseAgentTodoPhases('nope')).toBeUndefined()
    expect(parseAgentTodoPhases([{ tasks: [] }])).toBeUndefined()
    expect(parseAgentTodoPhases([{ name: 'Phase' }])).toBeUndefined()
  })
})

describe('agent todo summary', () => {
  it('counts completed and abandoned steps separately', () => {
    expect(summarizeAgentTodos(phases)).toEqual({
      total: 3,
      completed: 1,
      abandoned: 1,
      remaining: 2,
      current: { phase: 'Setup', task: { content: 'Configure the workspace', status: 'in_progress' } },
    })
    expect(summarizeAgentTodoPhase(phases[0])).toEqual({ total: 2, completed: 1 })
  })

  it('falls back to the next pending step and detects unchanged lists', () => {
    const pending = [{ name: 'Build', tasks: [{ content: 'Write the feature', status: 'pending' as const }] }]
    expect(summarizeAgentTodos(pending).current?.task.content).toBe('Write the feature')
    expect(summarizeAgentTodos([])).toEqual({ total: 0, completed: 0, abandoned: 0, remaining: 0 })
    expect(sameAgentTodoPhases(pending, structuredClone(pending))).toBe(true)
    expect(sameAgentTodoPhases(pending, [{ name: 'Build', tasks: [{ content: 'Write the feature', status: 'completed' }] }])).toBe(false)
  })
})
