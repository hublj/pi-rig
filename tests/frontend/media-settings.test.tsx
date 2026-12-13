// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS } from '../../src/lib/data'
import { MediaSettings } from '../../src/pages/settings/MediaSettings'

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
  delete (window as { pirig?: unknown }).pirig
  vi.restoreAllMocks()
})

const endpoint = { id: 'sensenova', label: '日日新 SenseNova', protocol: 'openai-images' as const, baseUrl: 'https://token.sensenova.cn/v1', models: ['sensenova-u1-fast'] }

describe('MediaSettings', () => {
  it('adds a provider preset and points the target picker at a model', async () => {
    const setKey = vi.fn(async () => ({ hasKey: true }))
    Object.defineProperty(window, 'pirig', { configurable: true, value: { media: { keys: async () => ({ sensenova: true }), setKey } } })
    const onUpdate = vi.fn(async () => true)

    await act(async () => {
      root.render(<MediaSettings settings={{ ...DEFAULT_SETTINGS }} onUpdate={onUpdate} />)
    })
    await act(async () => { await Promise.resolve() })

    expect(container.textContent).toContain('Image generation')
    expect(container.textContent).toContain('No image endpoint yet')

    const addSensenova = [...container.querySelectorAll('button')].find((button) => button.textContent?.includes('日日新')) as HTMLButtonElement
    await act(async () => { addSensenova.click() })
    expect(onUpdate).toHaveBeenCalledWith({
      mediaEndpoints: [{ id: 'sensenova', label: '日日新 SenseNova', protocol: 'openai-images', baseUrl: 'https://token.sensenova.cn/v1', models: ['sensenova-u1.6-lite', 'sensenova-u1.5-lite', 'sensenova-u1-fast', 'sensenova-u1-pro'] }],
    })
  })

  it('adds a blank endpoint from a protocol template so nothing is tied to a vendor', async () => {
    Object.defineProperty(window, 'pirig', { configurable: true, value: { media: { keys: async () => ({}), setKey: vi.fn() } } })
    const onUpdate = vi.fn(async () => true)

    await act(async () => {
      root.render(<MediaSettings settings={{ ...DEFAULT_SETTINGS }} onUpdate={onUpdate} />)
    })
    await act(async () => { await Promise.resolve() })

    const template = [...container.querySelectorAll('button')].find((button) => button.textContent?.trim() === 'Custom · OpenAI-compatible') as HTMLButtonElement
    expect(template).toBeTruthy()
    await act(async () => { template.click() })
    expect(onUpdate).toHaveBeenCalledWith({
      mediaEndpoints: [{ id: 'custom-openai', label: 'Custom · OpenAI-compatible', protocol: 'openai-images', baseUrl: '', models: [] }],
    })
  })

  it('shows stored-key state and saves a replacement without echoing the old secret', async () => {
    const setKey = vi.fn(async () => ({ hasKey: true }))
    Object.defineProperty(window, 'pirig', { configurable: true, value: { media: { keys: async () => ({ sensenova: true }), setKey } } })
    const onUpdate = vi.fn(async () => true)

    await act(async () => {
      root.render(<MediaSettings settings={{ ...DEFAULT_SETTINGS, mediaEndpoints: [endpoint], mediaImage: { endpointId: 'sensenova', model: 'sensenova-u1-fast' } }} onUpdate={onUpdate} />)
    })
    await act(async () => { await Promise.resolve() })

    const select = container.querySelector('select[aria-label="Image model for agents"]') as HTMLSelectElement
    expect(select.value).toBe('sensenova\tsensenova-u1-fast')
    await act(async () => {
      select.value = ''
      select.dispatchEvent(new Event('change', { bubbles: true }))
    })
    expect(onUpdate).toHaveBeenCalledWith({ mediaImage: { endpointId: '', model: '' } })

    expect(container.textContent).toContain('Stored on this device')
    const keyInput = container.querySelector('input[type="password"]') as HTMLInputElement
    expect(keyInput.value).toBe('')
    await act(async () => {
      // React tracks the DOM value, so set it through the native setter first.
      const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
      setValue?.call(keyInput, 'sk-new')
      keyInput.dispatchEvent(new Event('input', { bubbles: true }))
    })
    const save = [...container.querySelectorAll('button')].find((button) => button.textContent === 'Save key') as HTMLButtonElement
    await act(async () => { save.click() })
    expect(setKey).toHaveBeenCalledWith('sensenova', 'sk-new')
  })

  it('tests an endpoint and reports the returned model', async () => {
    const test = vi.fn(async () => ({ endpoint: '日日新 SenseNova', model: 'sensenova-u1-fast', protocol: 'openai-images', bytes: 2048, elapsedMs: 1200 }))
    Object.defineProperty(window, 'pirig', { configurable: true, value: { media: { keys: async () => ({ sensenova: true }), setKey: vi.fn(), test } } })
    const onUpdate = vi.fn(async () => true)

    await act(async () => {
      root.render(<MediaSettings settings={{ ...DEFAULT_SETTINGS, mediaEndpoints: [endpoint], mediaImage: { endpointId: 'sensenova', model: 'sensenova-u1-fast' } }} onUpdate={onUpdate} />)
    })
    await act(async () => { await Promise.resolve() })

    const testButton = [...container.querySelectorAll('button')].find((button) => button.textContent?.trim() === 'Test') as HTMLButtonElement
    expect(testButton).toBeTruthy()
    await act(async () => {
      testButton.click()
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(test).toHaveBeenCalledWith('sensenova', 'sensenova-u1-fast')
    expect(container.textContent).toContain('sensenova-u1-fast returned an image (2.0 KB in 1.2s).')
  })
})
