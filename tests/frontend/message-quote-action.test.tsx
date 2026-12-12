// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AssistantMessage, UserMessage } from '../../src/components/transcript/messages'
import { COMPOSER_INSERT_EVENT } from '../../src/lib/composer-insert'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

let container: HTMLDivElement
let root: Root
let inserts: string[]
let listener: (event: Event) => void

beforeEach(() => {
  inserts = []
  listener = (event) => {
    inserts.push((event as CustomEvent<{ text: string }>).detail.text)
  }
  window.addEventListener(COMPOSER_INSERT_EVENT, listener)
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(() => {
  window.removeEventListener(COMPOSER_INSERT_EVENT, listener)
  act(() => root.unmount())
  container.remove()
})

function quoteButton(): HTMLButtonElement {
  const button = [...container.querySelectorAll<HTMLButtonElement>('.message-actions button')].find((candidate) => candidate.textContent?.includes('Quote'))
  if (!button) throw new Error('quote button not rendered')
  return button
}

describe('message quote action', () => {
  it('quotes the whole assistant answer when nothing is selected', () => {
    act(() => root.render(<AssistantMessage message={{ id: 'a1', role: 'assistant', parts: [{ type: 'text', text: 'First line\nSecond line' }] }} showReasoning={false} showTools={false} />))

    act(() => quoteButton().click())

    expect(inserts).toEqual(['> First line\n> Second line'])
  })

  it('quotes a user prompt too', () => {
    act(() => root.render(<UserMessage message={{ id: 'u1', role: 'user', parts: [{ type: 'text', text: 'do the thing' }] }} />))

    act(() => quoteButton().click())

    expect(inserts).toEqual(['> do the thing'])
  })
})
