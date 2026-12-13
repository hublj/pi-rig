// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { Transcript } from '../../src/components/Transcript'
import type { TranscriptMessage } from '../../src/types/api'

it('offers a back-to-latest control only after the reader leaves the bottom', async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  vi.stubGlobal('requestAnimationFrame', () => 1)
  vi.stubGlobal('cancelAnimationFrame', vi.fn())
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const messages: TranscriptMessage[] = [
    { id: 'user', role: 'user', parts: [{ type: 'text', text: 'Hello' }] },
    { id: 'reply', role: 'assistant', parts: [{ type: 'text', text: 'Hi' }] },
  ]
  try {
    act(() => root.render(<Transcript messages={messages} onSuggestion={vi.fn()} />))
    const scroller = host.querySelector<HTMLDivElement>('.transcript')
    if (!scroller) throw new Error('Missing transcript scroller')
    Object.defineProperties(scroller, {
      scrollHeight: { value: 1_000 },
      clientHeight: { value: 500 },
      scrollTo: { value: vi.fn() },
    })
    expect(host.querySelector('.transcript__to-bottom')).toBeNull()

    scroller.scrollTop = 0
    act(() => { scroller.dispatchEvent(new Event('scroll', { bubbles: true })) })
    const button = host.querySelector<HTMLButtonElement>('.transcript__to-bottom')
    expect(button).not.toBeNull()

    act(() => { button?.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
    expect(host.querySelector('.transcript__to-bottom')).toBeNull()
  } finally {
    act(() => root.unmount())
    host.remove()
    vi.unstubAllGlobals()
  }
})
