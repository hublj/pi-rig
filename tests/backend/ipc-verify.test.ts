import { harnessStub, serviceStub } from '../helpers/ipc-harness'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const electronMocks = vi.hoisted(() => ({
  app: {},
  ipcMain: {
    removeHandler: vi.fn(),
    handle: vi.fn(),
    on: vi.fn(),
    removeAllListeners: vi.fn(),
  },
  shell: { openExternal: vi.fn(), showItemInFolder: vi.fn() },
}))

vi.mock('electron', () => electronMocks)

import { registerIpc, type IpcRegistration } from '../../electron/main/ipc'

const EXPECTED_URL = 'pirig://app/'

// reconcileSettings reads these unconditionally; every settings fixture must
// carry them or the settings:update path dies on undefined media/routing state.
const BASE_SETTINGS = {
  mediaImage: { endpointId: '', model: '' },
  mediaEndpoints: [],
  modelRouting: {
    omp: { main: '', subsession: '', subagent: '' },
    pi: { main: '', subsession: '', subagent: '' },
  },
}





function services(): Record<string, unknown> {
  return {
    meta: { version: '0.0.0-test' },
    projects: serviceStub(),
    sessions: { ...serviceStub(), onDidChange: vi.fn(() => () => undefined) },
    agents: serviceStub(),
    terminals: { ...serviceStub(), input: vi.fn(), killOwner: vi.fn(async () => undefined) },
    git: serviceStub(),
    plugins: serviceStub(),
    providers: serviceStub(),
    settings: serviceStub(),
    heartbeats: serviceStub(),
    schedules: { ...serviceStub(), onDidChange: vi.fn(() => () => undefined) },
    browser: { ...serviceStub(), onDidChange: vi.fn(() => vi.fn()), onPointer: vi.fn(() => vi.fn()), onActivity: vi.fn(() => vi.fn()) },
    media: { credentials: serviceStub(), service: serviceStub() },
    omp: harnessStub(),
    pi: harnessStub(),
    applyInterfaceZoom: vi.fn(),
  }
}

interface FakeSenderOptions {
  id?: number
  url?: string
  frameUrl?: string
  destroyed?: boolean
  subFrame?: boolean
}

function fakeEvent(options: FakeSenderOptions = {}) {
  const mainFrame = { url: options.frameUrl ?? EXPECTED_URL }
  const sender = {
    id: options.id ?? 1,
    isDestroyed: () => options.destroyed === true,
    getURL: () => options.url ?? EXPECTED_URL,
    setZoomFactor: vi.fn(),
    mainFrame,
  }
  // A sub-frame sender presents a senderFrame that is not the main frame,
  // even when that frame reports the trusted URL.
  const senderFrame = options.subFrame ? { url: options.frameUrl ?? EXPECTED_URL } : mainFrame
  return { sender, senderFrame }
}

describe('registerIpc verify gate', () => {
  let handlers: Map<string, (event: unknown, ...args: unknown[]) => unknown>
  let listeners: Map<string, (event: unknown, ...args: unknown[]) => void>
  let registration: IpcRegistration
  let stubs: Record<string, unknown>

  beforeEach(() => {
    handlers = new Map()
    listeners = new Map()
    electronMocks.ipcMain.handle.mockReset()
    electronMocks.ipcMain.on.mockReset()
    electronMocks.ipcMain.handle.mockImplementation((channel: string, listener: (event: unknown, ...args: unknown[]) => unknown) => {
      handlers.set(channel, listener)
    })
    electronMocks.ipcMain.on.mockImplementation((channel: string, listener: (event: unknown, ...args: unknown[]) => void) => {
      listeners.set(channel, listener)
    })
    stubs = services()
    registration = registerIpc(stubs as never, EXPECTED_URL)
  })

  it('allows an authorized main-frame sender at the trusted URL', async () => {
    const event = fakeEvent()
    registration.authorize(event.sender as never)
    await expect(handlers.get('app:get-meta')!(event)).resolves.toEqual({ version: '0.0.0-test' })
    registration.dispose()
  })

  it('rejects untrusted and revoked child-observer senders before loading history', async () => {
    const event = fakeEvent()
    for (const channel of ['subagents:list', 'subagents:history']) {
      await expect(handlers.get(channel)!(event, '/parent.jsonl', 'omp')).rejects.toThrow('not authorized')
    }
    await expect(handlers.get('subagents:running-counts')!(event, [{ parent: '/parent.jsonl', harness: 'omp' }])).rejects.toThrow('not authorized')
    registration.authorize(event.sender as never)
    registration.revoke(event.sender.id)
    await expect(handlers.get('subagents:list')!(event, '/parent.jsonl', 'omp')).rejects.toThrow('not authorized')
    registration.dispose()
  })

  it('applies a validated interface scale to every renderer only after the settings update succeeds', async () => {
    const event = fakeEvent()
    const update = vi.fn(async () => ({ ...BASE_SETTINGS, interfaceFontScale: 115, askUserEnabled: true }))
    const applyInterfaceZoom = stubs.applyInterfaceZoom as ReturnType<typeof vi.fn>
    stubs.settings = { get: () => ({ ...BASE_SETTINGS, interfaceFontScale: 110, askUserEnabled: true }), update }
    registration.authorize(event.sender as never)

    await expect(handlers.get('settings:update')!(event, { interfaceFontScale: 115 })).resolves.toMatchObject({ interfaceFontScale: 115, askUserEnabled: true })
    expect(update).toHaveBeenCalledWith({ interfaceFontScale: 115 })
    expect(applyInterfaceZoom).toHaveBeenCalledWith(115)
    expect(event.sender.setZoomFactor).not.toHaveBeenCalled()

    applyInterfaceZoom.mockClear()
    update.mockRejectedValueOnce(new TypeError('Invalid interface font scale'))
    await expect(handlers.get('settings:update')!(event, { interfaceFontScale: 125 })).rejects.toThrow('Invalid interface font scale')
    expect(applyInterfaceZoom).not.toHaveBeenCalled()
    registration.dispose()
  })

  it('leaves renderer zoom untouched for settings patches that do not change the scale', async () => {
    const event = fakeEvent()
    const applyInterfaceZoom = stubs.applyInterfaceZoom as ReturnType<typeof vi.fn>
    stubs.settings = {
      get: () => ({ ...BASE_SETTINGS, interfaceFontScale: 110, askUserEnabled: true }),
      update: vi.fn(async () => ({ ...BASE_SETTINGS, interfaceFontScale: 110, askUserEnabled: true })),
    }
    registration.authorize(event.sender as never)

    await handlers.get('settings:update')!(event, { theme: 'dark' })

    expect(applyInterfaceZoom).not.toHaveBeenCalled()
    registration.dispose()
  })

  it('recycles all harness runtimes when the universal ask_user toggle changes', async () => {
    const event = fakeEvent()
    const refreshOmp = vi.fn(async () => undefined)
    const refreshPi = vi.fn(async () => undefined)
    stubs.settings = {
      get: () => ({ ...BASE_SETTINGS, askUserEnabled: true }),
      update: vi.fn(async () => ({ ...BASE_SETTINGS, interfaceFontScale: 110, askUserEnabled: false })),
    }
    ;(stubs.omp as { agents: unknown }).agents = { ...serviceStub(), requestRuntimeEnvironmentRefresh: refreshOmp }
    ;(stubs.pi as { agents: unknown }).agents = { ...serviceStub(), requestRuntimeEnvironmentRefresh: refreshPi }
    registration.authorize(event.sender as never)

    await handlers.get('settings:update')!(event, { askUserEnabled: false })

    expect(refreshOmp).toHaveBeenCalledOnce()
    expect(refreshPi).toHaveBeenCalledOnce()
    registration.dispose()
  })

  it('recycles all harness runtimes when compaction retained turns change', async () => {
    const event = fakeEvent()
    const refreshOmp = vi.fn(async () => undefined)
    const refreshPi = vi.fn(async () => undefined)
    const current = { ...BASE_SETTINGS, askUserEnabled: true, browserEnabled: true, computerUseEnabled: true, compactKeepTurns: 2 }
    stubs.settings = {
      get: () => current,
      update: vi.fn(async () => ({ ...current, compactKeepTurns: 1 })),
    }
    ;(stubs.omp as { agents: unknown }).agents = { ...serviceStub(), requestRuntimeEnvironmentRefresh: refreshOmp }
    ;(stubs.pi as { agents: unknown }).agents = { ...serviceStub(), requestRuntimeEnvironmentRefresh: refreshPi }
    registration.authorize(event.sender as never)

    await handlers.get('settings:update')!(event, { compactKeepTurns: 1 })

    expect(refreshOmp).toHaveBeenCalledOnce()
    expect(refreshPi).toHaveBeenCalledOnce()
    registration.dispose()
  })

  it('recycles all harness runtimes when the compaction token cap changes', async () => {
    const event = fakeEvent()
    const refreshOmp = vi.fn(async () => undefined)
    const refreshPi = vi.fn(async () => undefined)
    const current = { ...BASE_SETTINGS, askUserEnabled: true, browserEnabled: true, computerUseEnabled: true, compactTokenCap: 20_000 }
    stubs.settings = {
      get: () => current,
      update: vi.fn(async () => ({ ...current, compactTokenCap: 30_000 })),
    }
    ;(stubs.omp as { agents: unknown }).agents = { ...serviceStub(), requestRuntimeEnvironmentRefresh: refreshOmp }
    ;(stubs.pi as { agents: unknown }).agents = { ...serviceStub(), requestRuntimeEnvironmentRefresh: refreshPi }
    registration.authorize(event.sender as never)

    await handlers.get('settings:update')!(event, { compactTokenCap: 30_000 })

    expect(refreshOmp).toHaveBeenCalledOnce()
    expect(refreshPi).toHaveBeenCalledOnce()
    registration.dispose()
  })

  it('rejects a sub-frame sender even when its URL is trusted', async () => {
    const event = fakeEvent({ subFrame: true })
    registration.authorize(event.sender as never)
    await expect(handlers.get('app:get-meta')!(event)).rejects.toThrow('IPC sender is not authorized')
    registration.dispose()
  })

  it('reports renderer readiness once the trusted renderer completes its bootstrap invoke', async () => {
    const event = fakeEvent()
    let ready = false
    void registration.whenRendererReady.then(() => { ready = true })

    registration.authorize(event.sender as never)
    handlers.get('app:get-meta')!(event)
    await registration.whenRendererReady

    expect(ready).toBe(true)
    registration.dispose()
  })

  it('never reports renderer readiness for a rejected sender', async () => {
    const untrusted = fakeEvent({ subFrame: true })
    registration.authorize(untrusted.sender as never)
    await expect(handlers.get('app:get-meta')!(untrusted)).rejects.toThrow('IPC sender is not authorized')

    const unauthorized = fakeEvent({ id: 42 })
    await expect(handlers.get('app:get-meta')!(unauthorized)).rejects.toThrow('IPC sender is not authorized')

    await expect(Promise.race([registration.whenRendererReady, Promise.resolve('pending')])).resolves.toBe('pending')
    registration.dispose()
  })

  it('rejects a destroyed sender that is still in the authorized set', async () => {
    const event = fakeEvent({ destroyed: true })
    registration.authorize(event.sender as never)
    await expect(handlers.get('app:get-meta')!(event)).rejects.toThrow('IPC sender is not authorized')
    registration.dispose()
  })

  it('rejects every call after dispose, including previously authorized senders', async () => {
    const event = fakeEvent()
    registration.authorize(event.sender as never)
    registration.dispose()
    await expect(handlers.get('app:get-meta')!(event)).rejects.toThrow('IPC sender is not authorized')
  })

  it('rejects a sender id that was never authorized', async () => {
    const event = fakeEvent({ id: 99 })
    await expect(handlers.get('app:get-meta')!(event)).rejects.toThrow('IPC sender is not authorized')
    registration.dispose()
  })

  it('rejects a sender revoked after authorization', async () => {
    const event = fakeEvent()
    registration.authorize(event.sender as never)
    registration.revoke(event.sender.id)
    await expect(handlers.get('app:get-meta')!(event)).rejects.toThrow('IPC sender is not authorized')
    registration.dispose()
  })

  it('rejects a frame navigated away from the renderer URL', async () => {
    const event = fakeEvent({ frameUrl: 'https://attacker.example/' , url: 'https://attacker.example/' })
    registration.authorize(event.sender as never)
    await expect(handlers.get('app:get-meta')!(event)).rejects.toThrow('IPC sender is not authorized')
    registration.dispose()
  })

  it('rejects when the frame URL and the WebContents URL disagree', async () => {
    // Frame URL trusted, sender.getURL() not: both must match the renderer URL.
    const mismatchedContents = fakeEvent({ url: 'https://attacker.example/' })
    registration.authorize(mismatchedContents.sender as never)
    await expect(handlers.get('app:get-meta')!(mismatchedContents)).rejects.toThrow('IPC sender is not authorized')

    const mismatchedFrame = fakeEvent({ id: 2, frameUrl: 'https://attacker.example/' })
    registration.authorize(mismatchedFrame.sender as never)
    await expect(handlers.get('app:get-meta')!(mismatchedFrame)).rejects.toThrow('IPC sender is not authorized')
    registration.dispose()
  })

  it('drops unauthorized fire-and-forget events without invoking the service', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const input = (stubs.terminals as { input: ReturnType<typeof vi.fn> }).input
    const event = fakeEvent({ id: 7 })
    listeners.get('terminal:input')!(event, 'terminal-1', 'ls\r')
    expect(input).not.toHaveBeenCalled()
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('terminal:input'), 'IPC sender is not authorized')
    warn.mockRestore()
    registration.dispose()
  })
})
