// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'
import { ContextBreakdownPanel } from '../../src/components/composer/ContextBreakdownPanel'
import type { TranscriptMessage } from '../../src/types/api'


globalThis.IS_REACT_ACT_ENVIRONMENT = true
const text = (value: string): TranscriptMessage['parts'][number] => ({ type: 'text', text: value })

const session: TranscriptMessage[] = [
  {
    id: 'u1',
    role: 'user',
    parts: [text('x'.repeat(400))],
  },
  {
    id: 'a1',
    role: 'assistant',
    parts: [
      { type: 'toolCall', name: 'bash', args: { command: 'y'.repeat(2_000) } },
      { type: 'toolResult', name: 'bash', text: 'z'.repeat(2_000) },
    ],
  },
]

let root: Root | null = null
let host: HTMLDivElement | null = null

afterEach(() => {
  act(() => root?.unmount())
  host?.remove()
  root = null
  host = null
})
function renderPanel(props: { contextUsage?: { tokens: number | null; contextWindow: number; percent: number | null }; contextWindow?: number }) {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  act(() => {
    root!.render(<ContextBreakdownPanel sessionUsage={undefined} messages={session} {...props} />)
  })
  return host
}

/** The panel portals into document.body, so it is never a child of the test host. */
const panel = (): HTMLElement | null => document.querySelector<HTMLElement>('.context-panel')

describe('ContextBreakdownPanel', () => {
  it('opens a row-by-row breakdown from the composer dial', () => {
    const element = renderPanel({ contextUsage: { tokens: 2_000, contextWindow: 200_000, percent: 1 } })

    const dial = element.querySelector<HTMLElement>('[role="meter"]')
    expect(dial).not.toBeNull()
    expect(panel()).toBeNull()

    act(() => { dial!.click() })

    const dialog = panel()
    expect(dialog).not.toBeNull()
    const labels = [...dialog!.querySelectorAll('.context-panel__label')].map((node) => node.textContent)
    // The tool the transcript names, not a generic "other" bucket.
    expect(labels).toContain('bash')
    expect(labels).toContain('user #1')
  })

  it('lists what the harness counts but the transcript cannot show as one prefix row', () => {
    const element = renderPanel({ contextUsage: { tokens: 10_000, contextWindow: 200_000, percent: 5 } })
    act(() => { element.querySelector<HTMLElement>('[role="meter"]')!.click() })

    const dialog = panel()!
    expect(dialog.querySelector('.context-panel__row.is-unattributed .context-panel__label')?.textContent)
      .toBe('System prompt, tools and skills')
    // 10,000 measured minus the 1,100 the transcript explains.
    expect(dialog.querySelector('.context-panel__row.is-unattributed .context-panel__value')?.textContent).toBe('8.9k')
  })

  it('still reads a session with no live runtime against the model window', () => {
    // An old chat opened from the sidebar: no runtime, but the model is known.
    const element = renderPanel({ contextWindow: 200_000 })
    const dial = element.querySelector<HTMLElement>('[role="meter"]')!
    expect(dial.textContent).toBe('1')

    act(() => { dial.click() })
    const dialog = panel()!
    const labels = [...dialog.querySelectorAll('.context-panel__label')].map((node) => node.textContent)
    expect(labels).toContain('bash')
    // The free row is translated; the test renders the fallback key.
    expect(dialog.querySelector('.context-panel__row.is-free')).not.toBeNull()
    // No measured reading means nothing is unattributed.
    expect(dialog.querySelector('.context-panel__row.is-unattributed')).toBeNull()
  })

  it('closes again on Escape', () => {
    const element = renderPanel({ contextUsage: { tokens: 2_000, contextWindow: 200_000, percent: 1 } })
    act(() => { element.querySelector<HTMLElement>('[role="meter"]')!.click() })
    expect(panel()).not.toBeNull()

    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(panel()).toBeNull()
  })
})
