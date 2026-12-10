import { describe, expect, it } from 'vitest'
import { mainWindowBounds } from '../../electron/main/window-bounds'

describe('fresh main window bounds', () => {
  it('centers the fixed starting size within a large usable display area', () => {
    expect(mainWindowBounds({ x: 100, y: 40, width: 1920, height: 1080 })).toEqual({
      x: 340, y: 120, width: 1440, height: 920, minWidth: 960, minHeight: 640,
    })
  })

  it('reserves the frameless resize frame on small work areas with negative display origins', () => {
    expect(mainWindowBounds({ x: -800, y: 20, width: 800, height: 600 })).toEqual({
      x: -792, y: 28, width: 784, height: 584, minWidth: 784, minHeight: 584,
    })
  })

  // Observed on Windows: a 1360x728 work area produced a 1376x736 window rect
  // at x=-8, which pushed the composer past the bottom screen edge.
  it('keeps a 1360x728 work area window inside the visible screen', () => {
    const bounds = mainWindowBounds({ x: 0, y: 0, width: 1360, height: 728 })
    expect(bounds).toEqual({ x: 8, y: 8, width: 1344, height: 712, minWidth: 960, minHeight: 640 })
    expect(bounds.y + bounds.height + 8).toBeLessThanOrEqual(728)
  })
})
