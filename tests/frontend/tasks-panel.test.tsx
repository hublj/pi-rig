// @vitest-environment jsdom

import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { TasksPanel } from '../../src/components/inspector/TasksPanel'
import type { AgentTodoPhase } from '../../src/types/api'

const todos: AgentTodoPhase[] = [
  {
    name: 'Setup',
    tasks: [
      { content: 'Install dependencies', status: 'completed' },
      { content: 'Configure the workspace', status: 'in_progress' },
      { content: 'Abandoned experiment', status: 'abandoned' },
    ],
  },
  {
    name: 'Build',
    tasks: [
      { content: 'Write the feature', status: 'pending' },
      { content: 'Run the tests', status: 'pending' },
    ],
  },
]

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

describe('inspector task list', () => {
  it('shows the phase counts, remaining steps and current step', () => {
    act(() => root.render(createElement(TasksPanel, { todos, shortName: 'OMP' })))
    expect(container.querySelector('.tasks-ratio')?.textContent).toBe('1/4')
    expect(container.querySelector('.tasks-hero h2')?.textContent).toBe('3 steps left')
    expect(container.querySelector('.tasks-now')?.textContent).toContain('Configure the workspace')
    const items = [...container.querySelectorAll('.tasks-item')]
    expect(items.find((item) => item.textContent?.includes('Install dependencies'))?.className).toContain('is-completed')
    expect(items.find((item) => item.textContent?.includes('Abandoned experiment'))?.className).toContain('is-abandoned')
    expect(items.find((item) => item.textContent?.includes('Write the feature'))?.className).toContain('is-pending')
    expect(items.find((item) => item.textContent?.includes('Configure the workspace'))?.className).toContain('is-active')
    expect(container.querySelectorAll('.tasks-phase')).toHaveLength(2)
  })

  it('falls back to the next pending step when nothing is active', () => {
    act(() => root.render(createElement(TasksPanel, {
      shortName: 'OMP',
      todos: [{ name: 'Build', tasks: [{ content: 'Write the feature', status: 'pending' }] }],
    })))
    expect(container.querySelector('.tasks-now')?.textContent).toContain('Write the feature')
    expect(container.querySelector('.tasks-hero h2')?.textContent).toBe('1 step left')
  })

  it('shows the all-complete state and keeps abandoned steps separate', () => {
    act(() => root.render(createElement(TasksPanel, {
      shortName: 'OMP',
      todos: [{ name: 'Done', tasks: [
        { content: 'Ship it', status: 'completed' },
        { content: 'Dropped idea', status: 'abandoned' },
      ] }],
    })))
    expect(container.querySelector('.tasks-hero h2')?.textContent).toBe('All steps complete')
    expect(container.querySelector('.tasks-abandoned')?.textContent).toBe('1 step abandoned')
  })

  it('explains the empty state for each harness', () => {
    act(() => root.render(createElement(TasksPanel, { shortName: 'OMP' })))
    expect(container.textContent).toContain('No task list yet')
    expect(container.textContent).toContain('OMP')
    act(() => root.render(createElement(TasksPanel, { shortName: 'Pi' })))
    expect(container.textContent).toContain('Pi does not report a task list yet.')
  })
})
