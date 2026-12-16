// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CachePanel } from '../../src/components/composer/CachePanel'
import type { SessionUsageTokens, TranscriptMessage } from '../../src/types/api'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const first: SessionUsageTokens = { input: 424, output: 859, cacheRead: 24_576, cacheWrite: 0, total: 25_859 }
const second: SessionUsageTokens = { input: 6_000, output: 200, cacheRead: 24_000, cacheWrite: 0, total: 30_200 }
const session: SessionUsageTokens = { input: 6_424, output: 1_059, cacheRead: 48_576, cacheWrite: 0, total: 56_059 }
const messages: TranscriptMessage[] = [
  { id: 'u1', role: 'user', parts: [{ type: 'text', text: 'first prompt' }] },
  { id: 'a1', role: 'assistant', usage: first, parts: [{ type: 'text', text: 'one' }] },
  { id: 'u2', role: 'user', parts: [{ type: 'text', text: 'second prompt' }] },
  { id: 'a2', role: 'assistant', usage: second, parts: [{ type: 'text', text: 'two' }] },
]

let root: Root | null = null
let host: HTMLDivElement | null = null

afterEach(() => {
  act(() => root?.unmount())
  host?.remove()
  root = null
  host = null
})

function renderPanel({ onCompact }: { onCompact?: () => void } = {}) {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  act(() => {
    root!.render(<CachePanel messages={messages} sessionUsage={{ cost: 0, tokens: session }} onCompact={onCompact} />)
  })
  return host
}

const dialog = (): HTMLElement | null => document.querySelector<HTMLElement>('.cache-panel')
const chip = (element: HTMLElement): HTMLButtonElement => element.querySelector<HTMLButtonElement>('.composer-cache')!

describe('CachePanel', () => {
  it('shows the session cache share on the composer chip', () => {
    const element = renderPanel()
    expect(chip(element).textContent).toContain('Cache')
    expect(chip(element).textContent).toContain('88.3%')
    expect(dialog()).toBeNull()
  })

  it('opens a panel with the whole-session totals and the latest turns', () => {
    const element = renderPanel()
    act(() => { chip(element).click() })

    const panel = dialog()
    expect(panel).not.toBeNull()
    expect(panel!.querySelector('.cache-panel__head')?.textContent).toContain('Whole session')
    expect(panel!.querySelector('.cache-panel__head')?.textContent).toContain('88.3%')
    expect(panel!.querySelector('.cache-panel__head-meta')?.textContent).toContain('48.6k cached / 55.0k total input')

    const rows = [...panel!.querySelectorAll('.cache-panel__turn')].map((row) => row.textContent)
    expect(rows).toHaveLength(2)
    expect(rows[0]).toContain('Turn 2 · 1 call')
    expect(rows[0]).toContain('80.0%')
    expect(rows[0]).toContain('second prompt')
    expect(rows[0]).toContain('24.0k cached / 30.0k total input')
    expect(rows[1]).toContain('Turn 1 · 1 call')
    expect(rows[1]).toContain('98.3%')
    expect(rows[1]).toContain('first prompt')
    expect(rows[1]).toContain('24.6k cached / 25.0k total input')
    expect(panel!.querySelector('.cache-panel__note')?.textContent).toContain('not the context window')
  })

  it('labels per-turn totals as cumulative model calls, not a window', () => {
    const multiCall: TranscriptMessage[] = [
      ...messages,
      { id: 'u3', role: 'user', parts: [{ type: 'text', text: 'third prompt' }] },
      { id: 'a3a', role: 'assistant', usage: { input: 6_000, output: 100, cacheRead: 24_000, cacheWrite: 0, total: 30_100 }, parts: [{ type: 'text', text: 'call one' }] },
      { id: 'a3b', role: 'assistant', usage: { input: 10_000, output: 100, cacheRead: 90_000, cacheWrite: 0, total: 100_100 }, parts: [{ type: 'text', text: 'call two' }] },
    ]
    const container = document.createElement('div')
    host = container
    document.body.append(container)
    root = createRoot(container)
    act(() => {
      root!.render(<CachePanel messages={multiCall} sessionUsage={{ cost: 0, tokens: session }} />)
    })
    act(() => { chip(container).click() })

    const firstRow = dialog()!.querySelector('.cache-panel__turn')!
    expect(firstRow.textContent).toContain('Turn 3 · 2 calls')
    expect(firstRow.textContent).toContain('87.7%')
    expect(firstRow.textContent).toContain('114.0k cached / 130.0k total input')
  })

  it('runs the compaction action from inside the panel and closes it', () => {
    const onCompact = vi.fn()
    const element = renderPanel({ onCompact })
    act(() => { chip(element).click() })

    const compact = dialog()!.querySelector<HTMLButtonElement>('.cache-panel__compact')!
    expect(compact.textContent).toContain('Compact now')
    act(() => { compact.click() })

    expect(onCompact).toHaveBeenCalledTimes(1)
    expect(dialog()).toBeNull()
  })

  it('reads unknown instead of zero when no turn reported usage', () => {
    const container = document.createElement('div')
    host = container
    document.body.append(container)
    root = createRoot(container)
    act(() => { root!.render(<CachePanel messages={messages.slice(0, 1)} sessionUsage={{ cost: null }} />) })

    expect(chip(container).textContent).toContain('—')
    act(() => { chip(container).click() })
    expect(dialog()!.querySelector('.cache-panel__empty')?.textContent).toContain('No response has reported cache usage yet.')
  })
})
