import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Rectangle } from 'electron'
import { mainWindowBounds } from './window-bounds'

/** Where and how big the user left the app window, including whether it was maximized. */
export interface WindowGeometry {
  x: number
  y: number
  width: number
  height: number
  maximized: boolean
}

const FILENAME = 'window-state.json'
/** A window this far inside a display is still findable if that display moves. */
const MIN_VISIBLE = 120
const MIN_EDGE = 320

const isFiniteNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

export function parseWindowGeometry(value: unknown): WindowGeometry | null {
  if (!value || typeof value !== 'object') return null
  const record = value as Record<string, unknown>
  if (!isFiniteNumber(record.x) || !isFiniteNumber(record.y)) return null
  if (!isFiniteNumber(record.width) || !isFiniteNumber(record.height)) return null
  if (record.width < MIN_EDGE || record.height < MIN_EDGE) return null
  return {
    x: Math.round(record.x),
    y: Math.round(record.y),
    width: Math.round(record.width),
    height: Math.round(record.height),
    maximized: record.maximized === true,
  }
}

/**
 * A saved rectangle is only reused while enough of it stays on a connected
 * display; a window left on a monitor that has since been unplugged falls back
 * to the fresh centered bounds instead of opening off-screen.
 */
export function restoreWindowGeometry(saved: WindowGeometry | null, workAreas: Rectangle[], primary: Rectangle): WindowGeometry {
  const fresh = mainWindowBounds(primary)
  const fallback = { x: fresh.x, y: fresh.y, width: fresh.width, height: fresh.height, maximized: false }
  if (!saved) return fallback
  const visible = workAreas.some((area) => {
    const shownWidth = Math.min(saved.x + saved.width, area.x + area.width) - Math.max(saved.x, area.x)
    const shownHeight = Math.min(saved.y + saved.height, area.y + area.height) - Math.max(saved.y, area.y)
    return shownWidth >= MIN_VISIBLE && shownHeight >= MIN_VISIBLE
  })
  return visible ? { ...saved } : fallback
}

/** Best-effort window geometry beside the desktop state; a lost file starts fresh. */
export class WindowStateStore {
  constructor(private readonly directory: string) {}

  read(): WindowGeometry | null {
    try {
      return parseWindowGeometry(JSON.parse(readFileSync(join(this.directory, FILENAME), 'utf8')))
    } catch {
      return null
    }
  }

  write(geometry: WindowGeometry): void {
    try {
      writeFileSync(join(this.directory, FILENAME), `${JSON.stringify(geometry)}\n`, { mode: 0o600 })
    } catch {
      // The window simply reopens at the default size; nothing else depends on this file.
    }
  }
}
