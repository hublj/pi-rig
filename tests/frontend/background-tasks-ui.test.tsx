// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BackgroundTasksButton } from '../../src/components/BackgroundTasks'
import { I18nProvider } from '../../src/lib/i18n'
import type { BackgroundTask, PiRigApi, TranscriptMessage } from '../../src/types/api'
import type { ChildSession } from '../../src/types/subagents'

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

  it('shows running subagents in the same live counter and opens their read-only history', async () => {
    const child: ChildSession = { id: 'child-1', title: 'Downloader', status: 'running', task: 'Download big file\nwith details', updatedAt: '' }
    const messages: TranscriptMessage[] = [{ id: 'm1', role: 'assistant', parts: [{ type: 'toolCall', name: 'bash', args: { command: 'curl -L https://example.com/app.exe' } }] }]
    const history = vi.fn(async () => ({ messages, newerCursor: 'tail', reset: false, truncated: false }))
    const onOpenSubagent = vi.fn()
    await act(async () => {
      root.render(
        <I18nProvider preference="en">
          <BackgroundTasksButton
            tasks={[]}
            subagents={[child, { ...child, id: 'done', title: 'Finished child', status: 'complete' }]}
            subagentHistory={{ api: { history } as unknown as PiRigApi['subagents'], parentFile: '/parent.jsonl', harness: 'pi' }}
            onOpenSubagent={onOpenSubagent}
            onStop={vi.fn()}
            onStopAll={vi.fn()}
          />
        </I18nProvider>,
      )
    })
    const trigger = container.querySelector('.background-tasks__trigger') as HTMLButtonElement
    expect(trigger.textContent).toContain('1')
    await act(async () => { trigger.click() })
    await act(async () => { await Promise.resolve(); await Promise.resolve() })
    expect(container.querySelectorAll('.background-task--subagent')).toHaveLength(1)
    expect(container.textContent).toContain('Subagents')
    expect(container.textContent).toContain('Downloader')
    expect(container.textContent).toContain('bash · curl -L https://example.com/app.exe')
    expect(history).toHaveBeenCalledWith('/parent.jsonl', 'child-1', undefined, 'pi')
    expect(container.querySelector('.background-tasks__stop-all')).toBeNull()
    await act(async () => { (container.querySelector('.background-task--subagent .background-task__main') as HTMLButtonElement).click() })
    expect(container.textContent).toContain('Steps')
    expect(container.textContent).toContain('Download big file')
    expect(container.querySelector('.background-task__steps li.is-live')?.textContent).toContain('curl -L https://example.com/app.exe')
    const open = container.querySelector('.background-task__view') as HTMLButtonElement
    await act(async () => { open.click() })
    expect(onOpenSubagent).toHaveBeenCalledWith(child, expect.any(HTMLButtonElement))
    expect(container.querySelector('.background-tasks__popover')).toBeNull()
  })

  it('stops a stoppable Pi subagent through its row action', async () => {
    const child: ChildSession = { id: 'child-1', title: 'Downloader', status: 'running', task: 'Download', updatedAt: '', runId: 'run-1' }
    const onStopSubagent = vi.fn(async () => true)
    await act(async () => {
      root.render(
        <I18nProvider preference="en">
          <BackgroundTasksButton
            tasks={[]}
            subagents={[child]}
            onStopSubagent={onStopSubagent}
            onStop={vi.fn()}
            onStopAll={vi.fn()}
          />
        </I18nProvider>,
      )
    })
    await act(async () => { (container.querySelector('.background-tasks__trigger') as HTMLButtonElement).click() })
    const stop = container.querySelector('.background-task__stop') as HTMLButtonElement
    await act(async () => { stop.click(); await Promise.resolve() })
    expect(onStopSubagent).toHaveBeenCalledWith(child)
    expect((container.querySelector('.background-task__stop') as HTMLButtonElement).textContent).toMatch(/Stopping/)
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
