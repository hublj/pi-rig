// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AssistantMessage, UserMessage } from '../../src/components/transcript/messages'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const todayAt = (hour: number, minute: number): number => {
  const now = new Date()
  return new Date(now.getFullYear(), now.getMonth(), now.getDate(), hour, minute).getTime()
}

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

describe('message timestamps', () => {
  it('stamps a sent prompt with its local time', () => {
    act(() => root.render(<UserMessage message={{ id: 'u1', role: 'user', parts: [{ type: 'text', text: 'hello' }], timestamp: todayAt(9, 5) }} />))

    const stamp = container.querySelector('.message__stamp')
    expect(stamp?.textContent).toMatch(/09:05|9:05/)
    expect(stamp?.getAttribute('title')).toBeTruthy()
  })

  it('stamps a finished answer with its completion time', () => {
    act(() => root.render(<AssistantMessage message={{ id: 'a1', role: 'assistant', parts: [{ type: 'text', text: 'done' }], timestamp: todayAt(9, 5), completedAt: todayAt(9, 6) }} showReasoning={false} showTools={false} />))

    expect(container.querySelector('.message__stamp')?.textContent).toMatch(/09:06|9:06/)
  })

  it('renders no stamp when the harness recorded no time', () => {
    act(() => root.render(<AssistantMessage message={{ id: 'a1', role: 'assistant', parts: [{ type: 'text', text: 'done' }] }} showReasoning={false} showTools={false} />))

    expect(container.querySelector('.message__stamp')).toBeNull()
    expect(container.querySelector('.message-actions')).not.toBeNull()
  })
})
