import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { parseWindowGeometry, restoreWindowGeometry, WindowStateStore, type WindowGeometry } from '../../electron/main/window-state'

const primary = { x: 0, y: 0, width: 1920, height: 1040 }
const secondary = { x: 1920, y: 0, width: 1280, height: 1024 }

const geometry = (patch: Partial<WindowGeometry> = {}): WindowGeometry => ({ x: 100, y: 60, width: 1200, height: 800, maximized: false, ...patch })

describe('window geometry persistence', () => {
  const directories: string[] = []
  const directory = () => {
    const path = mkdtempSync(join(tmpdir(), 'pirig-window-state-'))
    directories.push(path)
    return path
  }
  afterEach(() => { while (directories.length) rmSync(directories.pop()!, { recursive: true, force: true }) })

  it('starts at the fresh centered bounds when nothing was saved', () => {
    expect(restoreWindowGeometry(null, [primary], primary)).toEqual({ x: 240, y: 60, width: 1440, height: 920, maximized: false })
  })

  it('restores the remembered size, position and maximized state', () => {
    expect(restoreWindowGeometry(geometry({ maximized: true }), [primary], primary)).toEqual(geometry({ maximized: true }))
  })

  it('keeps a window opened on a second display', () => {
    const saved = geometry({ x: 2100, y: 100 })
    expect(restoreWindowGeometry(saved, [primary, secondary], primary)).toEqual(saved)
  })

  it('falls back to centered bounds when the saved display is gone', () => {
    const saved = geometry({ x: 2600, y: 100 })
    expect(restoreWindowGeometry(saved, [primary], primary)).toEqual({ x: 240, y: 60, width: 1440, height: 920, maximized: false })
  })

  it('keeps a window that still shows enough of itself for the title bar', () => {
    const saved = geometry({ x: 1800 })
    expect(restoreWindowGeometry(saved, [primary], primary)).toEqual(saved)
  })

  it('rejects malformed and unusable geometry', () => {
    expect(parseWindowGeometry(null)).toBeNull()
    expect(parseWindowGeometry({ x: 0, y: 0, width: 1200 })).toBeNull()
    expect(parseWindowGeometry({ x: 0, y: 0, width: Number.NaN, height: 800 })).toBeNull()
    expect(parseWindowGeometry({ x: 0, y: 0, width: 1200, height: 800, maximized: 'yes' })).toMatchObject({ maximized: false })
    expect(parseWindowGeometry({ x: 0, y: 0, width: 200, height: 200 })).toBeNull()
    expect(parseWindowGeometry({ x: 10.4, y: 20.6, width: 1200.2, height: 800.8 })).toEqual({ x: 10, y: 21, width: 1200, height: 801, maximized: false })
  })

  it('round-trips through the user data directory and ignores a corrupt file', () => {
    const path = directory()
    const store = new WindowStateStore(path)
    expect(store.read()).toBeNull()
    store.write(geometry({ maximized: true }))
    expect(new WindowStateStore(path).read()).toEqual(geometry({ maximized: true }))
    writeFileSync(join(path, 'window-state.json'), '{ not json')
    expect(new WindowStateStore(path).read()).toBeNull()
  })
})
