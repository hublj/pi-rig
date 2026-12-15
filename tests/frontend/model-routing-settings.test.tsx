// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS } from '../../src/lib/data'
import { AgentSettings } from '../../src/pages/settings/AgentSettings'
import type { AgentModelDescriptor } from '../../src/types/api'

let root: Root
let container: HTMLDivElement

const model = (key: string, name: string): AgentModelDescriptor => ({
  key,
  provider: 'provider-a',
  id: key.split('/')[1] ?? key,
  name,
  reasoning: true,
  input: ['text'],
  contextWindow: 128_000,
  maxTokens: 8_192,
  availableThinkingLevels: ['low', 'high'],
  fastModeSupported: false,
  available: true,
})

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  delete (window as { pirig?: unknown }).pirig
  vi.restoreAllMocks()
})

describe('AgentSettings model routing', () => {
  it('lists usable models per harness and writes the selected route', async () => {
    const catalog = vi.fn(async () => ({
      harnessVersion: '1',
      refreshedAt: new Date(0).toISOString(),
      models: [model('provider-a/fast', 'Fast'), model('provider-a/deep', 'Deep')],
      providers: [{ id: 'provider-a', name: 'Provider A', authMethod: 'api_key', configured: true, modelCount: 2, availableModelCount: 2, enabled: true }],
    }))
    Object.defineProperty(window, 'pirig', {
      configurable: true,
      value: { settings: { agentShells: async () => [] }, providers: { catalog } },
    })
    const onUpdate = vi.fn()

    await act(async () => {
      root.render(<AgentSettings settings={{ ...DEFAULT_SETTINGS }} onUpdate={onUpdate} onRefreshHarnesses={async () => undefined} />)
    })
    await act(async () => { await Promise.resolve() })

    expect(catalog).toHaveBeenCalledWith(false, 'omp')
    expect(container.textContent).toContain('Model routing')
    const main = container.querySelector('select[aria-label="Main session"]') as HTMLSelectElement
    expect(main.value).toBe('')
    expect(main.textContent).toContain('Fast')

    await act(async () => {
      main.value = 'provider-a/deep'
      main.dispatchEvent(new Event('change', { bubbles: true }))
    })
    expect(onUpdate).toHaveBeenCalledWith({
      modelRouting: { ...DEFAULT_SETTINGS.modelRouting, omp: { ...DEFAULT_SETTINGS.modelRouting.omp, main: 'provider-a/deep' } },
    })

    const piTab = [...container.querySelectorAll('[role="tab"]')].find((tab) => tab.textContent === 'Pi') as HTMLButtonElement
    await act(async () => { piTab.click() })
    await act(async () => { await Promise.resolve() })
    expect(catalog).toHaveBeenCalledWith(false, 'pi')
  })
})
