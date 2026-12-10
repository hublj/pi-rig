import type { Rectangle } from 'electron'

/**
 * Fresh windows fit and center inside the primary display's usable area.
 * `titleBarOverlay` windows carry an 8px resize frame outside the client area
 * on Windows, so the client size is reduced to keep the caption and the
 * composer inside the work area instead of hanging past the screen edge.
 */
const FRAMELESS_WINDOW_MARGIN = 16

export function mainWindowBounds(workArea: Rectangle) {
  const usableWidth = Math.max(320, workArea.width - FRAMELESS_WINDOW_MARGIN)
  const usableHeight = Math.max(320, workArea.height - FRAMELESS_WINDOW_MARGIN)
  const width = Math.min(1440, usableWidth)
  const height = Math.min(920, usableHeight)
  return {
    x: workArea.x + Math.floor((workArea.width - width) / 2),
    y: workArea.y + Math.floor((workArea.height - height) / 2),
    width,
    height,
    minWidth: Math.min(960, width),
    minHeight: Math.min(640, height),
  }
}
