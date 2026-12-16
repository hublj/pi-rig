// @vitest-environment jsdom

import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AssistantMessage } from '../../src/components/transcript/messages'
import { WorkTimeline } from '../../src/components/transcript/timeline'
import { replayAgentEvents } from '../../src/lib/events'
import type { MessagePart, TranscriptMessage } from '../../src/types/api'

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

function renderTimeline(message: TranscriptMessage): void {
  act(() => {
    root.render(createElement(WorkTimeline, { parts: message.parts, showReasoning: true, showTools: true }))
  })
}

describe('timeline part identity', () => {
  it('copies the promoted final report when reasoning trails it', async () => {
    const writeText = vi.fn(async () => undefined)
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    act(() => {
      root.render(createElement(AssistantMessage, {
        message: {
          id: 'copy-final-report', role: 'assistant', completedAt: 2_000,
          parts: [
            { type: 'thinking', text: 'Earlier reasoning.' },
            { type: 'text', text: 'Primary final report.' },
            { type: 'thinking', text: 'Trailing reasoning.' },
          ],
        },
        showReasoning: true,
        showTools: true,
      }))
    })

    const copy = container.querySelector('[aria-label="Copy assistant message"]') as HTMLButtonElement
    expect(copy).not.toBeNull()
    await act(async () => { copy.click() })
    expect(writeText).toHaveBeenCalledWith('Primary final report.')
  })

  it('folds a finished turn to one summary line and reopens the step log on click', () => {
    act(() => {
      root.render(createElement(AssistantMessage, {
        message: {
          id: 'folded-turn', role: 'assistant', timestamp: 1_000, startedAt: 1_000, completedAt: 4_000,
          parts: [
            { type: 'thinking', text: 'Internal reasoning stays shelved.' },
            { type: 'text', text: 'Final answer.' },
          ],
        },
        showReasoning: true,
        showTools: true,
      }))
    })

    expect(container.querySelector('.work-step__head')).toBeNull()
    expect(container.textContent).toContain('Worked for 3s')
    expect(container.textContent).toContain('Final answer.')

    act(() => { container.querySelector<HTMLButtonElement>('.work-disclosure__button')?.click() })
    expect(container.querySelectorAll('.work-step__head')).toHaveLength(1)
    expect(container.textContent).toContain('Internal reasoning stays shelved.')
  })

  it('defers full argument serialization until a tool is expanded', () => {
    const toJSON = vi.fn(() => ({ payload: 'large input' }))
    const message: TranscriptMessage = { id: 'lazy-tool', role: 'assistant', parts: [{ type: 'toolCall', id: 'tool', name: 'Custom', args: { toJSON } }, { type: 'toolResult', text: 'output' }] }
    renderTimeline(message)
    renderTimeline({ ...message, parts: [...message.parts, { type: 'text', text: 'streaming elsewhere' }] })
    expect(toJSON).not.toHaveBeenCalled()
    act(() => container.querySelector<HTMLButtonElement>('.activity-tool__summary')?.click())
    expect(toJSON).toHaveBeenCalledOnce()
    expect(container.querySelector('.activity-tool__contents')?.textContent).toContain('large input')
  })

  it('only shows the tool copy action after expanding and copies its contents', async () => {
    const writeText = vi.fn(async () => undefined)
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    renderTimeline({
      id: 'copy-tool', role: 'assistant', parts: [
        { type: 'toolCall', id: 'tool-1', name: 'Read', args: { path: 'src/App.tsx' } },
        { type: 'toolResult', name: 'Read', text: 'file contents' },
      ],
    })

    expect(container.querySelector('[aria-label="Copy tool contents"]')).toBeNull()
    const summary = container.querySelector('.activity-tool__summary') as HTMLButtonElement
    act(() => { summary.click() })
    const copy = container.querySelector('[aria-label="Copy tool contents"]') as HTMLButtonElement
    expect(copy).not.toBeNull()

    await act(async () => { copy.click() })
    expect(writeText).toHaveBeenCalledWith('{\n  "path": "src/App.tsx"\n}\n\nfile contents')
    expect(container.querySelector('[aria-label="Copied tool contents"]')).not.toBeNull()
  })

  it('keeps an expanded activity panel attached to its content when a tool result is spliced in', () => {
    const streamed = replayAgentEvents([], [
      { type: 'agent_start' },
      { type: 'tool_execution_start', toolCallId: 'tool-1', toolName: 'Read', args: { path: 'a.ts' } },
      {
        type: 'custom_message', customType: 'agent_message', content: 'fallback',
        details: { message: 'Subagent finished the review.', from: { sessionName: 'reviewer' } },
      },
    ])
    renderTimeline(streamed[0])
    const agentButton = [...container.querySelectorAll('button')].find((button) => button.textContent?.includes('Message from agent'))
    expect(agentButton).toBeDefined()
    act(() => { agentButton!.click() })
    expect(container.querySelector('.activity-agent__details')?.textContent).toContain('Subagent finished the review.')

    // The tool result splices in between the tool call and the agent message.
    const finished = replayAgentEvents(streamed, [
      { type: 'tool_execution_end', toolCallId: 'tool-1', toolName: 'Read', result: 'done' },
    ])
    expect(finished[0].parts.map((part) => part.type)).toEqual(['toolCall', 'toolResult', 'agentMessage'])
    renderTimeline(finished[0])

    expect(container.querySelector('.activity-agent__details')?.textContent).toContain('Subagent finished the review.')
  })

  it('reuses a cached step view when a streaming delta only grows the tail step', () => {
    let firstStepReads = 0
    const firstThinking = new Proxy<MessagePart>(
      { type: 'thinking', partId: 'plan-1', text: 'Plan the edit.' },
      { get(target, key, receiver) { if (key === 'text') firstStepReads += 1; return Reflect.get(target, key, receiver) } },
    )
    const tool: MessagePart = { type: 'toolCall', id: 'tool-1', name: 'Read', args: { path: 'a.ts' }, partId: 'call-1' }
    const result: MessagePart = { type: 'toolResult', name: 'Read', text: 'ok', partId: 'result-1' }
    const render = (tail: MessagePart) => act(() => {
      root.render(createElement(WorkTimeline, {
        parts: [firstThinking, tool, result, tail], showReasoning: true, showTools: true, streaming: true,
      }))
    })

    render({ type: 'thinking', partId: 'plan-2', text: 'Working' })
    expect(firstStepReads).toBe(1)

    // The reducer replaces only the growing tail part; earlier step parts keep identity.
    render({ type: 'thinking', partId: 'plan-2', text: 'Working on it' })
    expect(firstStepReads).toBe(1)
    expect(container.querySelector('.work-step__body')?.textContent).toContain('Working on it')

    // The cached row still toggles open on click.
    act(() => { (container.querySelectorAll('.work-step__head')[0] as HTMLButtonElement).click() })
    expect(container.textContent).toContain('Plan the edit.')
  })

  it('displays reasoning rows without counting or numbering them as steps', () => {
    act(() => {
      root.render(createElement(AssistantMessage, {
        message: {
          id: 'think-not-a-step', role: 'assistant', timestamp: 1_000, startedAt: 1_000, completedAt: 4_000,
          parts: [
            { type: 'thinking', partId: 'plan-1', text: 'First thought.' },
            { type: 'toolCall', id: 'tool-1', name: 'Read', args: { path: 'a.ts' }, partId: 'call-1' },
            { type: 'toolResult', name: 'Read', text: 'ok', partId: 'result-1' },
            { type: 'toolCall', id: 'tool-2', name: 'Bash', args: { command: 'ls' }, partId: 'call-2' },
            { type: 'toolResult', name: 'Bash', text: 'out', partId: 'result-2' },
            { type: 'thinking', partId: 'plan-3', text: 'Second thought.' },
          ],
        },
        showReasoning: true,
        showTools: true,
      }))
    })

    // Two tool actions ran; the trailing reasoning row does not inflate the summary line.
    expect(container.querySelector('.work-disclosure__button')?.textContent).toBe('Worked for 3s · 2 steps')

    act(() => { container.querySelector<HTMLButtonElement>('.work-disclosure__button')?.click() })
    const heads = [...container.querySelectorAll<HTMLButtonElement>('.work-step__head')]
    expect(heads).toHaveLength(3)
    expect(heads.map((head) => head.querySelector('.work-step__index')?.textContent ?? null)).toEqual(['1', '2', null])
    expect(heads[0].getAttribute('aria-label')).toBe('Step 1: Read')
    expect(heads[1].getAttribute('aria-label')).toBe('Step 2: Bash')
    expect(heads[2].getAttribute('aria-label')).toBe('Thinking')

    // The unnumbered reasoning row still expands its own text.
    act(() => { heads[2].click() })
    expect(container.textContent).toContain('Second thought.')
  })

  it('counts tool steps across trailing activity rendered after the final narrative', () => {
    act(() => {
      root.render(createElement(AssistantMessage, {
        message: {
          id: 'split-turn', role: 'assistant', timestamp: 1_000, startedAt: 1_000, completedAt: 4_000,
          parts: [
            { type: 'thinking', partId: 's-plan-1', text: 'Opening thought.' },
            { type: 'text', partId: 's-text-1', text: 'First note before the call.' },
            { type: 'toolCall', id: 's-tool-1', name: 'Read', args: { path: 'a.ts' }, partId: 's-call-1' },
            { type: 'toolResult', name: 'Read', text: 'ok', partId: 's-result-1' },
            { type: 'thinking', partId: 's-plan-2', text: 'Second thought before the final answer.' },
            { type: 'text', partId: 's-text-2', text: 'This final answer run is deliberately the longest narrative in the turn so it anchors the split.' },
            { type: 'toolCall', id: 's-tool-2', name: 'Bash', args: { command: 'ls' }, partId: 's-call-2' },
            { type: 'toolResult', name: 'Bash', text: 'out', partId: 's-result-2' },
            { type: 'thinking', partId: 's-plan-3', text: 'Closing thought.' },
          ],
        },
        showReasoning: true,
        showTools: true,
      }))
    })

    // Both tool actions ran in the turn, even though the second one renders after the final answer.
    expect(container.querySelector('.work-disclosure__button')?.textContent).toBe('Worked for 3s · 2 steps')

    act(() => { container.querySelector<HTMLButtonElement>('.work-disclosure__button')?.click() })
    const heads = [...container.querySelectorAll<HTMLButtonElement>('.work-step__head')]
    const labels = heads.map((head) => head.getAttribute('aria-label'))
    expect(labels).toEqual(['Thinking', 'Step 1: Read', 'Thinking', 'Bash', 'Thinking'])
    expect(heads.map((head) => head.querySelector('.work-step__index')?.textContent ?? null)).toEqual([null, '1', null, null, null])
  })

  it('mints stable ids for reducer-created parts and preserves them across updates', () => {
    const streamed = replayAgentEvents([], [
      { type: 'agent_start' },
      { type: 'message_update', assistantMessageEvent: { type: 'thinking_delta', delta: 'plan' } },
      { type: 'tool_execution_start', toolCallId: 'tool-1', toolName: 'Read', args: { path: 'a.ts' } },
    ])
    const ids = streamed[0].parts.map((part) => part.partId)
    expect(ids.every((id) => typeof id === 'string' && id.length > 0)).toBe(true)
    expect(new Set(ids).size).toBe(ids.length)

    const finished = replayAgentEvents(streamed, [
      { type: 'message_update', assistantMessageEvent: { type: 'thinking_delta', delta: ' more' } },
      { type: 'tool_execution_end', toolCallId: 'tool-1', toolName: 'Read', result: 'done' },
    ])
    expect(finished[0].parts[0].partId).toBe(ids[0])
    expect(finished[0].parts[1].partId).toBe(ids[1])
  })
})
