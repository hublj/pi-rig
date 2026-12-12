// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AssistantMessage, UserMessage } from '../../src/components/transcript/messages'
import type { ForkRequest } from '../../src/lib/fork-targets'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

let container: HTMLDivElement
let root: Root
let requests: ForkRequest[]

beforeEach(() => {
  requests = []
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

function button(label: string): HTMLButtonElement | undefined {
  return [...container.querySelectorAll<HTMLButtonElement>('.message-actions button')].find((candidate) => candidate.textContent?.includes(label))
}

describe('message fork actions', () => {
  it('regenerates an assistant reply from the prompt above it', () => {
    act(() => root.render(<AssistantMessage message={{ id: 'a1', role: 'assistant', parts: [{ type: 'text', text: 'answer' }] }} showReasoning={false} showTools={false} onFork={(request) => requests.push(request)} forkEntryId="u1" forkPrompt="do the thing" branchEntryId="u2" />))

    act(() => button('Regenerate')?.click())

    expect(requests).toEqual([{ mode: 'regenerate', entryId: 'u1', prompt: 'do the thing' }])
    expect(button('Branch')).toBeDefined()
  })

  it('branches an assistant reply before the next user turn', () => {
    act(() => root.render(<AssistantMessage message={{ id: 'a1', role: 'assistant', parts: [{ type: 'text', text: 'answer' }] }} showReasoning={false} showTools={false} onFork={(request) => requests.push(request)} forkEntryId="u1" forkPrompt="do the thing" branchEntryId="u2" />))

    act(() => button('Branch')?.click())

    expect(requests).toEqual([{ mode: 'branch', entryId: 'u2' }])
  })

  it('offers no branch on the last reply of a session', () => {
    act(() => root.render(<AssistantMessage message={{ id: 'a2', role: 'assistant', parts: [{ type: 'text', text: 'last' }] }} showReasoning={false} showTools={false} onFork={(request) => requests.push(request)} forkEntryId="u2" forkPrompt="again" />))

    expect(button('Regenerate')).toBeDefined()
    expect(button('Branch')).toBeUndefined()
  })

  it('edits and rewinds a user message', () => {
    act(() => root.render(<UserMessage message={{ id: 'u1', role: 'user', parts: [{ type: 'text', text: 'original words' }] }} onFork={(request) => requests.push(request)} />))

    act(() => button('Edit')?.click())
    act(() => button('Rewind')?.click())

    expect(requests).toEqual([
      { mode: 'edit', entryId: 'u1', prompt: 'original words' },
      { mode: 'rewind', entryId: 'u1' },
    ])
  })

  it('renders no fork buttons without a handler', () => {
    act(() => root.render(<UserMessage message={{ id: 'u1', role: 'user', parts: [{ type: 'text', text: 'original words' }] }} />))

    expect(button('Edit')).toBeUndefined()
    expect(button('Rewind')).toBeUndefined()
  })

  it('hides actions while the reply is still streaming', () => {
    act(() => root.render(<AssistantMessage message={{ id: 'a1', role: 'assistant', parts: [{ type: 'text', text: 'partial' }], streaming: true }} showReasoning={false} showTools={false} onFork={(request) => requests.push(request)} forkEntryId="u1" forkPrompt="go" branchEntryId="u2" />))

    expect(button('Regenerate')).toBeUndefined()
  })
})
