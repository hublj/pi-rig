import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  applyWindowsAppUserModelId,
  badgePng,
  COMPLETION_NOTIFICATION_TIMEOUT_MS,
  TurnNotificationService,
  type TurnNotificationDeps,
} from '../../electron/main/notifications'

const electron = vi.hoisted(() => {
  class MockNotification {
    static isSupported = vi.fn(() => true)
    static instances: MockNotification[] = []
    readonly show = vi.fn()
    readonly close = vi.fn()
    private readonly listeners = new Map<string, Array<() => void>>()

    constructor(readonly options: unknown) {
      MockNotification.instances.push(this)
    }

    on(event: string, listener: () => void): this {
      const current = this.listeners.get(event) ?? []
      current.push(listener)
      this.listeners.set(event, current)
      return this
    }

    emit(event: string): void {
      for (const listener of this.listeners.get(event) ?? []) listener()
    }
  }
  return {
    MockNotification,
    app: { setBadgeCount: vi.fn(), setAppUserModelId: vi.fn() },
    nativeImage: { createFromBuffer: vi.fn((buffer: Buffer) => ({ buffer })) },
  }
})

vi.mock('electron', () => ({
  app: electron.app,
  nativeImage: electron.nativeImage,
  Notification: electron.MockNotification,
}))

function fakeWindow(focused: boolean) {
  const setOverlayIcon = vi.fn()
  return {
    overlay: setOverlayIcon,
    window: { isDestroyed: () => false, isFocused: () => focused, setOverlayIcon },
  }
}

const liveServices: TurnNotificationService[] = []

function createService(overrides: Partial<TurnNotificationDeps> = {}) {
  const win = fakeWindow(false)
  const openSession = vi.fn()
  const deps: TurnNotificationDeps = {
    getWindow: () => win.window as never,
    getSettings: () => ({ turnNotifications: true }),
    openSession,
    platform: 'win32',
    ...overrides,
  }
  const service = new TurnNotificationService(deps)
  liveServices.push(service)
  return { service, win, openSession }
}

const input = (sessionFile: string, visible = false) => ({
  sessionFile,
  title: 'Reply finished',
  body: 'This turn has finished. Click to open the chat.',
  visible,
})

beforeEach(() => {
  electron.MockNotification.instances = []
  electron.MockNotification.isSupported.mockReset().mockReturnValue(true)
  electron.app.setBadgeCount.mockClear()
  electron.app.setAppUserModelId.mockClear()
  electron.nativeImage.createFromBuffer.mockClear()
})

afterEach(() => {
  for (const service of liveServices.splice(0)) service.dispose()
  vi.useRealTimers()
})

describe('turn notification service', () => {
  it('alerts with a silent system toast and taskbar badge for a background chat', () => {
    const { service, win } = createService()
    expect(service.turnComplete(input('/sessions/a.jsonl'))).toEqual({ alert: true })

    expect(electron.MockNotification.instances).toHaveLength(1)
    expect(electron.MockNotification.instances[0]!.show).toHaveBeenCalledOnce()
    expect(electron.MockNotification.instances[0]!.options).toEqual({
      title: 'Reply finished',
      body: 'This turn has finished. Click to open the chat.',
      silent: true,
    })
    expect(win.overlay).toHaveBeenLastCalledWith(expect.objectContaining({ buffer: expect.any(Buffer) }), '1 finished')
    expect(electron.nativeImage.createFromBuffer.mock.calls[0]?.[0].subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  })

  it('stays quiet while the finished chat is on screen in a focused window', () => {
    const { service, win } = createService({ getWindow: () => fakeWindow(true).window as never })
    expect(service.turnComplete(input('/sessions/a.jsonl', true))).toEqual({ alert: false })
    expect(electron.MockNotification.instances).toHaveLength(0)
    expect(win.overlay).not.toHaveBeenCalled()
    expect(service.count).toBe(0)
  })

  it('still alerts for the visible chat when the window is not focused', () => {
    const { service, win } = createService()
    expect(service.turnComplete(input('/sessions/a.jsonl', true))).toEqual({ alert: true })
    expect(win.overlay).toHaveBeenLastCalledWith(expect.anything(), '1 finished')
  })

  it('does nothing when turn notifications are disabled', () => {
    const { service, win } = createService({ getSettings: () => ({ turnNotifications: false }) })
    expect(service.turnComplete(input('/sessions/a.jsonl'))).toEqual({ alert: false })
    expect(electron.MockNotification.instances).toHaveLength(0)
    expect(win.overlay).not.toHaveBeenCalled()
    expect(service.count).toBe(0)
  })

  it('counts distinct finished chats and drops one each time a chat is opened', () => {
    const { service, win } = createService()
    service.turnComplete(input('/sessions/a.jsonl'))
    service.turnComplete(input('/sessions/b.jsonl'))
    service.turnComplete(input('/sessions/c.jsonl'))
    expect(service.count).toBe(3)
    expect(win.overlay).toHaveBeenLastCalledWith(expect.anything(), '3 finished')

    service.turnComplete(input('/sessions/a.jsonl'))
    expect(service.count).toBe(3)

    service.acknowledge('/sessions/b.jsonl')
    expect(service.count).toBe(2)
    expect(win.overlay).toHaveBeenLastCalledWith(expect.anything(), '2 finished')

    service.acknowledge('/sessions/a.jsonl')
    expect(service.count).toBe(1)
    expect(win.overlay).toHaveBeenLastCalledWith(expect.anything(), '1 finished')

    service.clear()
    expect(service.count).toBe(0)
    expect(win.overlay).toHaveBeenLastCalledWith(null, '')
  })

  it('auto-dismisses a toast after 30 seconds unless it was clicked or closed first', () => {
    vi.useFakeTimers()
    const { service, openSession } = createService()
    service.turnComplete(input('/sessions/a.jsonl'))
    const first = electron.MockNotification.instances[0]!
    vi.advanceTimersByTime(COMPLETION_NOTIFICATION_TIMEOUT_MS - 1)
    expect(first.close).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(first.close).toHaveBeenCalledOnce()

    service.turnComplete(input('/sessions/b.jsonl'))
    const second = electron.MockNotification.instances[1]!
    second.emit('click')
    vi.advanceTimersByTime(COMPLETION_NOTIFICATION_TIMEOUT_MS)
    expect(second.close).not.toHaveBeenCalled()
    expect(openSession).toHaveBeenCalledWith('/sessions/b.jsonl')
  })

  it('opens the finished chat when its toast is clicked and drops it from the badge', () => {
    const { service, win, openSession } = createService()
    service.turnComplete(input('/sessions/a.jsonl'))
    service.turnComplete(input('/sessions/b.jsonl'))
    const toast = electron.MockNotification.instances[0]!
    toast.emit('click')

    expect(openSession).toHaveBeenCalledWith('/sessions/a.jsonl')
    expect(service.count).toBe(1)
    expect(win.overlay).toHaveBeenLastCalledWith(expect.anything(), '1 finished')
  })

  it('strips control characters and bounds notification text', () => {
    const { service } = createService()
    service.turnComplete({ sessionFile: '/sessions/a.jsonl', title: '  Done\u0007  ', body: 'x'.repeat(400), visible: false })
    const options = electron.MockNotification.instances[0]!.options as { title: string; body: string }
    expect(options.title).toBe('Done')
    expect(options.body).toHaveLength(240)
  })

  it('uses the dock badge outside Windows', () => {
    const { service, win } = createService({ platform: 'darwin' })
    service.turnComplete(input('/sessions/a.jsonl'))
    service.turnComplete(input('/sessions/b.jsonl'))
    expect(electron.app.setBadgeCount).toHaveBeenLastCalledWith(2)
    service.acknowledge('/sessions/a.jsonl')
    expect(electron.app.setBadgeCount).toHaveBeenLastCalledWith(1)
    service.clear()
    expect(electron.app.setBadgeCount).toHaveBeenLastCalledWith(0)
    expect(win.overlay).not.toHaveBeenCalled()
  })

  it('still reports an alert and badge when the OS cannot show toasts', () => {
    const { service, win } = createService({ notificationSupported: () => false })
    expect(service.turnComplete(input('/sessions/a.jsonl'))).toEqual({ alert: true })
    expect(electron.MockNotification.instances).toHaveLength(0)
    expect(win.overlay).toHaveBeenLastCalledWith(expect.anything(), '1 finished')
  })

  it('sets the Windows app user model id only on Windows', () => {
    applyWindowsAppUserModelId('darwin')
    expect(electron.app.setAppUserModelId).not.toHaveBeenCalled()
    applyWindowsAppUserModelId('win32')
    expect(electron.app.setAppUserModelId).toHaveBeenCalledWith('app.pirig.desktop')
  })
})

describe('taskbar badge PNG', () => {
  function header(png: Buffer) {
    return { width: png.readUInt32BE(16), height: png.readUInt32BE(20), bitDepth: png[24], colorType: png[25] }
  }

  it('encodes a 32×32 RGBA PNG for any finished-chat count', () => {
    for (const count of [1, 2, 9, 12]) {
      const png = badgePng(count)
      expect(png.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
      expect(header(png)).toEqual({ width: 32, height: 32, bitDepth: 8, colorType: 6 })
      expect(png.subarray(-8, -4).toString('ascii')).toBe('IEND')
    }
  })

  it('caps the drawn count at 9+', () => {
    expect(badgePng(10).equals(badgePng(42))).toBe(true)
    expect(badgePng(9).equals(badgePng(10))).toBe(false)
  })
})