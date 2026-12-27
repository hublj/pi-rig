import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ipcServiceStubs } from '../helpers/ipc-harness'

const electron = vi.hoisted(() => ({
  ipcMain: { handle: vi.fn(), on: vi.fn(), removeHandler: vi.fn(), removeAllListeners: vi.fn() },
  shell: {},
  dialog: {},
  nativeImage: {
    createFromPath: vi.fn(() => ({ isEmpty: () => false, getSize: () => ({ width: 640, height: 480 }) })),
  },
}))
vi.mock('electron', () => electron)
import { registerIpc, type IpcRegistration } from '../../electron/main/ipc'

type Handler = (event: unknown, ...args: unknown[]) => unknown
const trustedUrl = 'pirig://app/'
let registration: IpcRegistration
let handlers: Map<string, Handler>
let services: ReturnType<typeof ipcServiceStubs>
let workdir: string
let imagePath: string
let textPath: string
let contents: { id: number; getURL: () => string; mainFrame: { url: string }; isDestroyed: () => boolean; send: ReturnType<typeof vi.fn> }

function invoke(channel: string, ...args: unknown[]): unknown {
  const handler = handlers.get(channel)
  if (!handler) throw new Error(`Missing handler: ${channel}`)
  return handler({ sender: contents, senderFrame: contents.mainFrame }, ...args)
}

beforeEach(() => {
  handlers = new Map()
  electron.ipcMain.handle.mockImplementation((channel: string, handler: Handler) => { handlers.set(channel, handler) })
  workdir = mkdtempSync(join(tmpdir(), 'pirig-read-image-'))
  imagePath = join(workdir, 'generated.png')
  textPath = join(workdir, 'notes.txt')
  writeFileSync(imagePath, Buffer.from([0x89, 0x50, 0x4e, 0x47]))
  writeFileSync(textPath, 'not an image')
  services = ipcServiceStubs()
  registration = registerIpc(services as never, trustedUrl)
  contents = { id: 1, getURL: () => trustedUrl, mainFrame: { url: trustedUrl }, isDestroyed: () => false, send: vi.fn() }
  registration.authorize(contents as never)
})

afterEach(() => {
  registration.dispose()
  rmSync(workdir, { recursive: true, force: true })
})

describe('media:read-image bridge', () => {
  const routes: Array<[string, (stubs: ReturnType<typeof ipcServiceStubs>) => ReturnType<typeof vi.fn>]> = [
    ['omp project', (stubs) => (stubs.omp as Record<string, Record<string, ReturnType<typeof vi.fn>>>).projects.authorizePath],
    ['omp session', (stubs) => (stubs.omp as Record<string, Record<string, ReturnType<typeof vi.fn>>>).sessions.requireSessionPath],
    ['omp plugin reveal', (stubs) => (stubs.omp as Record<string, Record<string, ReturnType<typeof vi.fn>>>).plugins.authorizeReveal],
    ['pi project', (stubs) => (stubs.pi as Record<string, Record<string, ReturnType<typeof vi.fn>>>).projects.authorizePath],
    ['pi session', (stubs) => (stubs.pi as Record<string, Record<string, ReturnType<typeof vi.fn>>>).sessions.requireSessionPath],
    ['pi plugin reveal', (stubs) => (stubs.pi as Record<string, Record<string, ReturnType<typeof vi.fn>>>).plugins.authorizeReveal],
  ]

  it.each(routes)('returns a bounded data preview when the %s authorizes the file', async (_label, route) => {
    route(services).mockResolvedValue(imagePath)

    await expect(invoke('media:read-image', imagePath)).resolves.toEqual({
      name: basename(imagePath),
      dataUrl: `data:image/png;base64,${Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString('base64')}`,
      width: 640,
      height: 480,
    })
  })

  it('returns null when the requested path is malformed or missing', async () => {
    await expect(invoke('media:read-image', 42)).resolves.toBeNull()
    await expect(invoke('media:read-image', 'relative/generated.png')).resolves.toBeNull()
    await expect(invoke('media:read-image', join(workdir, 'missing.png'))).resolves.toBeNull()
  })

  it('returns null when no project, session, or plugin authorizes the file', async () => {
    await expect(invoke('media:read-image', imagePath)).resolves.toBeNull()
  })

  it('returns null when the authorized file cannot be decoded as an image', async () => {
    ;(services.omp as Record<string, Record<string, ReturnType<typeof vi.fn>>>).plugins.authorizeReveal.mockResolvedValue(textPath)

    await expect(invoke('media:read-image', textPath)).resolves.toBeNull()
  })
})