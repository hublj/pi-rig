// @vitest-environment jsdom
import { act, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CustomProviderDialog } from '../../src/pages/settings/CustomProviderDialog'
import type { CustomProviderSaveInput, CustomProviderView } from '../../src/types/api'

vi.mock('../../src/components/ui', () => ({
  Modal: ({ title, children, footer }: { title: string; children: ReactNode; footer?: ReactNode }) => <div role="dialog" aria-label={title}>{children}{footer}</div>,
}))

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

async function render(node: ReactNode) {
  await act(async () => { root.render(node) })
}

function button(label: string): HTMLButtonElement {
  const match = [...container.querySelectorAll('button')].find((item) => item.textContent?.includes(label))
  if (!match) throw new Error(`Button not found: ${label}`)
  return match as HTMLButtonElement
}

async function click(element: HTMLElement) {
  await act(async () => { element.click() })
}

function must<T>(value: T | null | undefined, label: string): T {
  if (!value) throw new Error(`${label} not found`)
  return value
}

const idInput = () => must(container.querySelectorAll<HTMLInputElement>('.custom-provider-grid input')[0], 'provider id input')
const baseUrlInput = () => must(container.querySelector<HTMLInputElement>('input[placeholder="https://api.example.com/v1"]'), 'base URL input')
const apiKeyInput = () => must(container.querySelector<HTMLInputElement>('input[type="password"]'), 'API key input')

async function enter(input: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

const existing: CustomProviderView = {
  id: 'sensenova',
  name: 'SenseNova',
  api: 'openai-completions',
  baseUrl: 'https://token.sensenova.cn/v1',
  hasApiKey: true,
  apiKeyPreview: '\u2022\u2022\u20221234',
  auth: 'apiKey',
  models: [{ id: 'kimi-k3', reasoning: true }],
  sources: ['omp'],
}

const noop = async () => undefined

const common = {
  harness: 'omp' as const,
  agentName: 'OMP',
  modelsPath: '/home/.omp/agent/models.yml',
  targets: ['omp' as const],
  onClose: () => undefined,
}

describe('custom provider dialog', () => {
  it('saves a new provider with the models the user adds', async () => {
    const onSave = vi.fn(async (_input: CustomProviderSaveInput) => undefined)
    await render(<CustomProviderDialog {...common} existing={null} onSave={onSave} onDelete={noop} onProbe={async () => ({ models: [] })} />)

    expect(container.querySelector('[role="dialog"]')?.getAttribute('aria-label')).toBe('Add a model provider')
    await enter(idInput(), 'siliconflow')
    await enter(baseUrlInput(), 'https://api.siliconflow.cn/v1')
    await enter(apiKeyInput(), 'sk-test')
    await enter(must(container.querySelector<HTMLInputElement>('.custom-model-add input'), 'model id input'), 'deepseek-chat')
    await click(button('Add model'))
    expect(container.querySelectorAll('.custom-model-row')).toHaveLength(1)

    await click(button('Save provider'))
    expect(onSave).toHaveBeenCalledWith({ id: 'siliconflow', name: undefined, api: 'openai-completions', baseUrl: 'https://api.siliconflow.cn/v1', apiKey: 'sk-test', auth: 'apiKey', targets: ['omp'], models: [{ id: 'deepseek-chat' }] })
  })

  it('fills model rows from the endpoint', async () => {
    const onProbe = vi.fn(async () => ({ models: [{ id: 'm-1', contextWindow: 32000 }, { id: 'm-2', name: 'Model Two' }] }))
    await render(<CustomProviderDialog {...common} existing={null} onSave={noop} onDelete={noop} onProbe={onProbe} />)

    await enter(idInput(), 'demo')
    await enter(baseUrlInput(), 'https://api.demo.test/v1')
    await click(button('Fetch model list'))

    expect(onProbe).toHaveBeenCalledWith({ api: 'openai-completions', baseUrl: 'https://api.demo.test/v1', apiKey: undefined })
    const rows = [...container.querySelectorAll('.custom-model-row')]
    expect(rows).toHaveLength(2)
    expect(rows[0]?.querySelector<HTMLInputElement>('.custom-model-row__id')?.value).toBe('m-1')
    expect(rows[0]?.querySelector<HTMLInputElement>('.custom-model-row__number')?.value).toBe('32000')
  })

  it('reports a failed probe inline and blocks a bad id', async () => {
    const onProbe = vi.fn(async () => { throw new Error('Could not reach https://api.demo.test/v1') })
    await render(<CustomProviderDialog {...common} existing={null} onSave={noop} onDelete={noop} onProbe={onProbe} />)
    await enter(baseUrlInput(), 'https://api.demo.test/v1')
    await click(button('Fetch model list'))
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('Could not reach')

    await enter(idInput(), 'bad id')
    await click(button('Save provider'))
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('letters, numbers')
  })

  it('requires a key for OMP before saving a provider that lists models', async () => {
    const onSave = vi.fn(async () => undefined)
    await render(<CustomProviderDialog {...common} existing={null} onSave={onSave} onDelete={noop} onProbe={async () => ({ models: [] })} />)
    await enter(idInput(), 'demo')
    await enter(baseUrlInput(), 'https://api.demo.test/v1')
    await enter(must(container.querySelector<HTMLInputElement>('.custom-model-add input'), 'model id input'), 'demo-chat')
    await click(button('Add model'))
    await click(button('Save provider'))
    expect(onSave).not.toHaveBeenCalled()
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('key')
  })

  it('prefills an existing provider and deletes it after a confirmation click', async () => {
    const onDelete = vi.fn(async () => undefined)
    await render(<CustomProviderDialog {...common} existing={existing} onSave={noop} onDelete={onDelete} onProbe={async () => ({ models: [] })} />)

    expect(idInput().value).toBe('sensenova')
    expect(idInput().disabled).toBe(true)
    expect(container.querySelectorAll('.custom-model-row')).toHaveLength(1)
    await click(button('Delete provider'))
    await click(button('Delete for sure?'))
    expect(onDelete).toHaveBeenCalledWith('sensenova')
  })

  it('declares image input per model from the Images checkbox', async () => {
    const onSave = vi.fn(async (_input: CustomProviderSaveInput) => undefined)
    const mixed: CustomProviderView = {
      ...existing,
      models: [{ id: 'kimi-k3', reasoning: true, input: ['text', 'image'] }, { id: 'plain' }],
    }
    await render(<CustomProviderDialog {...common} existing={mixed} onSave={onSave} onDelete={noop} onProbe={async () => ({ models: [] })} />)

    const rows = [...container.querySelectorAll('.custom-model-row')]
    const visionBoxes = [...rows.map((row) => row.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')[1])]
    expect(visionBoxes[0]?.checked).toBe(true)
    expect(visionBoxes[1]?.checked).toBe(false)
    await click(must(visionBoxes[0], 'first Images checkbox'))
    await click(must(visionBoxes[1], 'second Images checkbox'))

    await click(button('Save provider'))
    const saved = onSave.mock.calls[0]?.[0]
    expect(saved?.models[0]?.input).toEqual([])
    expect(saved?.models[1]?.input).toEqual(['text', 'image'])
  })
})
