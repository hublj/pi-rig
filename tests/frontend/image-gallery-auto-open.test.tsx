// @vitest-environment jsdom

import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAgentEvents } from '../../src/hooks/useAgentEvents'
import type { AgentEventEnvelope, PiRigApi } from '../../src/types/api'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const ignore = () => undefined
const refreshGit = async () => undefined
let container: HTMLDivElement
let root: Root

function harness() {
  let emitEvent: ((envelope: AgentEventEnvelope) => void) | undefined
  const bridge = {
    agent: {
      onEvent: (callback: (envelope: AgentEventEnvelope) => void) => {
        emitEvent = callback
        return () => { emitEvent = undefined }
      },
    },
  } as unknown as PiRigApi
  const opened: number[] = []

  function Probe() {
    useAgentEvents({
      bridge,
      runtimeIdRef: { current: 'runtime-a' },
      runtimeSessionsRef: { current: new Map([['runtime-a', '/sessions/a.jsonl']]) } as never,
      workspaceRef: { current: { sessionFile: '/sessions/a.jsonl' } } as never,
      setSessions: ignore,
      setRuntime: ignore,
      dropPendingSteers: ignore,
      detachRuntime: ignore,
      queueAgentEvent: ignore,
      reconcileTranscriptForEvent: ignore,
      showExtensionUi: ignore,
      clearExtensionUi: ignore,
      refreshGit,
      refreshGitOnTerminalEvent: false,
      activeSessionVisible: true,
      onImageGenerated: () => { opened.push(Date.now()) },
    })
    return null
  }

  return {
    opened,
    mount: async () => { await act(async () => { root.render(createElement(Probe)) }) },
    emit: (runtimeId: string, event: Record<string, unknown>) => { emitEvent?.({ runtimeId, event }) },
  }
}

beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => { root.unmount() })
  container.remove()
})

describe('image gallery auto-open wiring', () => {
  it('opens the gallery when the active runtime finishes a successful image tool call', async () => {
    const app = harness()
    await app.mount()
    act(() => {
      app.emit('runtime-a', {
        type: 'tool_execution_end',
        toolName: 'pirig_image_generate',
        result: { content: [{ type: 'text', text: 'Saved 1024x1024 image:\nC:\\work\\pirig-images\\new.png' }] },
      })
    })
    expect(app.opened).toHaveLength(1)
  })

  it('does not open for failures, other tools, or background runtimes', async () => {
    const app = harness()
    await app.mount()
    act(() => {
      app.emit('runtime-a', {
        type: 'tool_execution_end',
        toolName: 'pirig_image_generate',
        isError: true,
        result: { content: [{ type: 'text', text: 'Image generation failed' }] },
      })
      app.emit('runtime-a', { type: 'tool_execution_end', toolName: 'read_files', result: { content: [{ type: 'text', text: 'C:\\work\\pirig-images\\old.png' }] } })
      app.emit('runtime-b', {
        type: 'tool_execution_end',
        toolName: 'pirig_image_generate',
        result: { content: [{ type: 'text', text: 'Saved image:\nC:\\work\\pirig-images\\other.png' }] },
      })
    })
    expect(app.opened).toHaveLength(0)
  })
})