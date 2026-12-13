// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BackgroundTasksButton } from '../../src/components/BackgroundTasks'
import { I18nProvider } from '../../src/lib/i18n'
import type { BackgroundTask } from '../../src/types/api'

let root: Root
let container: HTMLDivElement

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.restoreAllMocks()
})

function task(overrides: Partial<BackgroundTask>): BackgroundTask {
  return {
    id: 'runtime-1:call-1',
    runtimeId: 'runtime-1',
    toolName: 'bash',
    kind: 'download',
    title: 'cua-driver download',
    command: 'curl -L https://example.com/app.exe',
    status: 'running',
    startedAt: Date.now() - 42_000,
    updatedAt: Date.now(),
    output: '',
    ...overrides,
  }
}

describe('BackgroundTasksButton', () => {
  it('stays hidden with no tasks and opens a status-colored popover from the title bar', async () => {
    await act(async () => {
      root.render(
        <I18nProvider preference="en">
          <BackgroundTasksButton tasks={[]} onStop={vi.fn()} onStopAll={vi.fn()} />
        </I18nProvider>,
      )
    })
    expect(container.querySelector('.background-tasks__trigger')).toBeNull()

    const onStop = vi.fn(async () => true)
    await act(async () => {
      root.render(
        <I18nProvider preference="en">
          <BackgroundTasksButton
            tasks={[task({ id: 'run', status: 'running', title: 'Download cua-driver', processId: 4321 }), task({ id: 'fail', status: 'failed', title: 'Build renderer', kind: 'build' })]}
            onStop={onStop}
            onStopAll={vi.fn()}
          />
        </I18nProvider>,
      )
    })

    const trigger = container.querySelector('.background-tasks__trigger') as HTMLButtonElement
    expect(trigger.textContent).toContain('Tasks')
    expect(trigger.textContent).toContain('1')
    expect(trigger.querySelector('.background-tasks__trigger-dot.is-running')).not.toBeNull()

    await act(async () => {
      trigger.click()
    })
    expect(container.querySelector('.background-tasks__popover')).not.toBeNull()
    expect(container.querySelectorAll('.background-task')).toHaveLength(2)
    expect(container.querySelector('.background-task__dot.is-running')).not.toBeNull()
    expect(container.querySelector('.background-task__dot.is-failed')).not.toBeNull()
    expect(container.textContent).toContain('Running')
    expect(container.textContent).toContain('Failed')
    expect(container.textContent).toContain('PID 4321')

    const stop = container.querySelector('.background-task__stop') as HTMLButtonElement
    await act(async () => {
      stop.click()
    })
    expect(onStop).toHaveBeenCalledWith('run')
  })

  it('hides when only finished history remains', async () => {
    await act(async () => {
      root.render(
        <I18nProvider preference="en">
          <BackgroundTasksButton
            tasks={[task({ id: 'done', status: 'completed' }), task({ id: 'bad', status: 'failed', kind: 'build' })]}
            onStop={vi.fn()}
            onStopAll={vi.fn()}
          />
        </I18nProvider>,
      )
    })

    expect(container.querySelector('.background-tasks__trigger')).toBeNull()
  })
})
