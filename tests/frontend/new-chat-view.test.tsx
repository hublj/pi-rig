// @vitest-environment jsdom

import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../../src/App'
import { DEFAULT_SETTINGS } from '../../src/lib/data'
import type { AppMeta, AgentModelCatalog, AgentModelDescriptor, PiRigApi, ProjectRecord, RuntimeInfo, SessionRecord, TranscriptMessage } from '../../src/types/api'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const project: ProjectRecord = {
  id: 'project', harness: 'omp', name: 'Project', path: '/project', folders: ['/project'], primaryFolder: '/project',
  pinned: false, createdAt: '2026-01-01T00:00:00.000Z', lastOpenedAt: '2026-01-01T00:00:00.000Z', sessionCount: 0,
}
const inferred: ProjectRecord = { ...project, id: 'inferred', inferred: true, readOnly: true }
const started: SessionRecord = {
  id: 'started', harness: 'omp', filePath: '/sessions/started.jsonl', projectPath: '/project', title: 'Build the sidebar',
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z', status: 'running', depth: 0, unread: false,
}
const startedRuntime: RuntimeInfo = { runtimeId: 'started-runtime', harness: 'omp', cwd: '/project', sessionFile: started.filePath, isStreaming: false }
const model: AgentModelDescriptor = {
  key: 'provider/model', provider: 'provider', id: 'model', name: 'Model', reasoning: false, input: ['text'],
  contextWindow: 1_000, maxTokens: 1_000, availableThinkingLevels: ['medium'], fastModeSupported: false, available: true,
}
const modelCatalog: AgentModelCatalog = {
  harnessVersion: 'test', refreshedAt: '2026-01-01T00:00:00.000Z', models: [model],
  providers: [{ id: 'provider', name: 'Provider', authMethod: 'api_key', configured: true, modelCount: 1, availableModelCount: 1, enabled: true }],
}
const meta: AppMeta = {
  version: 'test',
  platform: 'linux',
  homeDir: '/home/test',
  harnesses: {
    omp: { path: '/usr/bin/prime', version: 'test' },
    pi: { path: null, version: null },
  },
}

let container: HTMLDivElement
let root: Root

/** A desktop bridge whose harness writes the started session once its runtime runs. */
function installBridge(projects: ProjectRecord[], initialCatalog: SessionRecord[] = []) {
  const settings = { ...DEFAULT_SETTINGS, activeHarness: projects[0]?.harness ?? 'omp' }
  let catalog: SessionRecord[] = initialCatalog
  let resolveStart!: (runtime: RuntimeInfo) => void
  const start = vi.fn(() => new Promise<RuntimeInfo>((resolve) => { resolveStart = resolve }))
  const bridge = {
    app: {
      getMeta: vi.fn(async () => settings.activeHarness === 'omp' ? { ...meta, harnesses: { ...meta.harnesses, omp: { path: '/usr/bin/omp', version: 'test' } } } : meta),
      refreshHarnesses: vi.fn(async () => ({ meta, settings })),
      openExternal: vi.fn(async () => true),
      revealPath: vi.fn(async () => true),
      popupMenu: vi.fn(async () => true),
      setTitleBarTheme: vi.fn(async () => true),
      onOpenSettings: vi.fn(() => () => undefined),
    },
    updates: {
      getState: vi.fn(async () => ({ phase: 'idle' as const })),
      check: vi.fn(async () => ({ phase: 'idle' as const })),
      downloadAndInstall: vi.fn(async () => true),
      onChanged: vi.fn(() => () => undefined),
    },
    projects: {
      list: vi.fn(async () => projects),
      listFiles: vi.fn(async () => ({ entries: [], skipped: 0, truncated: false })),
      listCheckouts: vi.fn(async () => ({ strategy: 'worktree' as const, activePath: '/project', checkouts: [] })),
      touch: vi.fn(async () => true),
      grantInferred: vi.fn(async () => ({ ...project, id: 'granted' })),
    },
    sessions: {
      list: vi.fn(async () => catalog),
      read: vi.fn(async () => []),
      followUp: vi.fn(async () => false),
      rename: vi.fn(async () => true),
      onChanged: vi.fn(() => () => undefined),
    },
    subagents: {
      list: vi.fn().mockResolvedValue({ supported: true, children: [], truncated: false }),
      history: vi.fn().mockResolvedValue({ messages: [] as TranscriptMessage[], newerCursor: 'tail', reset: false, truncated: false }),
    },
    agent: {
      start,
      command: vi.fn(async () => ({})),
      stop: vi.fn(async () => true),
      list: vi.fn(async () => []),
      onEvent: vi.fn(() => () => undefined),
    },
    pets: { list: vi.fn(async () => []), sprite: vi.fn(async () => null) },
    providers: {
      catalog: vi.fn(async () => modelCatalog),
      onAuthEvent: vi.fn(() => () => undefined),
    },
    plugins: { list: vi.fn(async () => ({ skills: [], warnings: [] })) },
    browser: {
      state: vi.fn(async () => ({ tabs: [] })),
      setPreviewContext: vi.fn(async () => true),
      onChanged: vi.fn(() => () => undefined),
      onPointer: vi.fn(() => () => undefined),
      onActivity: vi.fn(() => () => undefined),
    },
    heartbeats: { list: vi.fn(async () => []) },
    schedules: { list: vi.fn(async () => []), onChanged: vi.fn(() => () => undefined) },
    settings: {
      get: vi.fn(async () => settings),
      update: vi.fn(async (patch) => Object.assign(settings, patch)),
    },
    git: { status: vi.fn(async () => ({ isRepo: false, files: [] })) },
  }
  Object.defineProperty(window, 'pirig', { configurable: true, value: bridge as unknown as PiRigApi })
  return {
    bridge,
    /** Starts the runtime, whose session file the catalog then lists. */
    startRuntime() {
      catalog = [started]
      resolveStart(startedRuntime)
    },
  }
}

beforeEach(() => {
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }) })
  Object.defineProperty(globalThis, 'ResizeObserver', { configurable: true, value: class { observe() {} unobserve() {} disconnect() {} } })
  window.sessionStorage.clear()
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  Object.defineProperty(window, 'pirig', { configurable: true, value: undefined })
  vi.restoreAllMocks()
})

async function waitFor<T>(read: () => T | null | undefined, timeoutMs = 4_000): Promise<T> {
  const startedAt = Date.now()
  while (Date.now() - startedAt < timeoutMs) {
    const value = read()
    if (value) return value
    await act(async () => { await new Promise((resolve) => window.setTimeout(resolve, 20)) })
  }
  throw new Error('Timed out waiting for the app')
}

/** Opens App on its new chat and sends the first prompt, returning the mounted transcript and composer input. */
async function sendFirstPrompt(prompt: string) {
  // Resolve the lazy transcript chunk up front so its Suspense boundary settles on mount.
  await import('../../src/components/Transcript')
  await act(async () => root.render(<App />))
  await waitFor(() => container.querySelector(`[aria-label="Model: ${model.name}"]`))
  const textarea = await waitFor(() => container.querySelector<HTMLTextAreaElement>('.conversation-pane textarea'))
  const transcript = await waitFor(() => container.querySelector('.conversation-pane .transcript'))
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(textarea, prompt)
    textarea.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await act(async () => { container.querySelector<HTMLButtonElement>('button[aria-label="Send message"]')?.click() })
  return { textarea, transcript }
}

describe('new chat view in App', () => {
  it('keeps the transcript and composer mounted when the new chat adopts its session', async () => {
    const harness = installBridge([project])
    const { textarea, transcript } = await sendFirstPrompt('Build the sidebar')
    await waitFor(() => harness.bridge.agent.start.mock.calls.length > 0)

    await act(async () => { harness.startRuntime() })
    await waitFor(() => container.querySelector('.session-row-wrap.is-selected'))

    expect(container.querySelector('.conversation-pane .transcript')).toBe(transcript)
    expect(container.querySelector('.conversation-pane textarea')).toBe(textarea)
    expect(transcript.textContent).toContain('Build the sidebar')
  })

  it('keeps the transcript mounted when the first prompt grants an inferred project', async () => {
    const harness = installBridge([inferred])
    const { transcript } = await sendFirstPrompt('Build the sidebar')
    await waitFor(() => harness.bridge.projects.grantInferred.mock.calls.length > 0)

    await act(async () => { harness.startRuntime() })
    await waitFor(() => container.querySelector('.session-row-wrap.is-selected'))

    expect(container.querySelector('.conversation-pane .transcript')).toBe(transcript)
    expect(transcript.textContent).toContain('Build the sidebar')
  })
})


it('opens a child in the history pane without touching the parent composer', async () => {
  const harness = installBridge([{ ...project, harness: 'omp' }], [{ ...started, harness: 'omp' }])
  harness.bridge.subagents.list.mockResolvedValue({ supported: true, children: [{ id: 'child-one', title: 'Review Git', status: 'running', updatedAt: started.updatedAt, task: 'Inspect staging.' }], truncated: false })
  harness.bridge.subagents.history.mockResolvedValue({ messages: [{ id: 'child-message', role: 'assistant', parts: [{ type: 'text', text: 'Child history result.' }] }], newerCursor: 'tail', reset: false, truncated: false })
  await import('../../src/components/Transcript')
  // The pane mounts a lazy chunk on click; warm it so the assertion watches the
  // history load rather than the chunk fetch.
  await import('../../src/components/ChildHistoryPane')
  await act(async () => root.render(<App />))
  const child = await waitFor(() => container.querySelector<HTMLButtonElement>('.child-agent__head'))
  const textarea = await waitFor(() => container.querySelector<HTMLTextAreaElement>('.conversation-pane textarea'))
  const transcript = await waitFor(() => container.querySelector('.conversation-pane .transcript'))
  const parent = container.querySelector('.session-row-wrap.is-selected')
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(textarea, 'Keep this parent draft')
    textarea.dispatchEvent(new Event('input', { bubbles: true }))
  })
  const parentReads = harness.bridge.sessions.read.mock.calls.length
  // Window-open prewarm may already have started runtimes; opening a child
  // must add no start of its own.
  const startsBeforeOpen = harness.bridge.agent.start.mock.calls.length
  // A child rests as one line until someone opens it; opening hands the child to
  // the history pane instead of growing the conversation in place.
  expect(container.querySelector('.child-agent__body')).toBeNull()
  await act(async () => { container.querySelector<HTMLButtonElement>('.child-agent__head')?.click() })
  const pane = await waitFor(() => container.querySelector('.child-history-pane'), 8_000)
  await waitFor(() => (pane.textContent ?? '').includes('Child history result.') ? true : null, 8_000)
  expect(container.querySelector('.child-agent__body')).toBeNull()
  expect(container.querySelector('.conversation-pane .transcript')).toBe(transcript)
  expect(container.querySelector('.conversation-pane textarea')).toBe(textarea)
  expect(textarea.value).toBe('Keep this parent draft')
  expect(container.querySelector('.session-row-wrap.is-selected')).toBe(parent)
  expect(container.querySelectorAll('textarea')).toHaveLength(1)
  expect(harness.bridge.agent.start.mock.calls.length).toBe(startsBeforeOpen)
  expect(harness.bridge.agent.command).not.toHaveBeenCalled()
  expect(harness.bridge.sessions.read).toHaveBeenCalledTimes(parentReads)
  expect(harness.bridge.subagents.history).toHaveBeenCalledWith(started.filePath, 'child-one', undefined, 'omp')
  // Closing the pane returns the transcript to one line and keeps the draft.
  const close = pane.querySelector<HTMLButtonElement>('header button')!
  await act(async () => close.click())
  await waitFor(() => expect(container.querySelector('.child-history-pane')).toBeNull())
  expect(container.querySelector('.child-agent__body')).toBeNull()
  expect(textarea.value).toBe('Keep this parent draft')
})
