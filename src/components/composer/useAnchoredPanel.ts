import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from 'react'

export interface PanelAnchor {
  left: number
  width: number
  top?: number
  bottom?: number
}

interface AnchoredPanelOptions {
  /** Preferred panel width before the viewport clamps it. */
  width: number
  /** Below this much room above the trigger the panel opens downwards instead. */
  estimatedHeight: number
  /** Smallest gap kept from the viewport edge. */
  edge?: number
}

export interface AnchoredPanel<T extends HTMLElement> {
  open: boolean
  anchor: PanelAnchor | null
  style: CSSProperties | undefined
  triggerRef: RefObject<T | null>
  panelRef: RefObject<HTMLDivElement | null>
  reveal(): void
  dismiss(): void
  cancelClose(): void
  scheduleClose(): void
}

/**
 * Shared placement for composer popovers: anchored to the trigger, right-aligned
 * into the viewport, opening upwards when the composer sits low on the screen,
 * and kept in place while the window scrolls or resizes.
 */
export function useAnchoredPanel<T extends HTMLElement = HTMLElement>({
  width: preferredWidth,
  estimatedHeight,
  edge = 12,
}: AnchoredPanelOptions): AnchoredPanel<T> {
  const [open, setOpen] = useState(false)
  const [anchor, setAnchor] = useState<PanelAnchor | null>(null)
  const triggerRef = useRef<T | null>(null)
  const panelRef = useRef<HTMLDivElement | null>(null)
  const closeTimer = useRef<number | undefined>(undefined)

  const updateAnchor = useCallback(() => {
    const rect = triggerRef.current?.getBoundingClientRect()
    if (!rect) return
    const viewportWidth = Number.isFinite(window.innerWidth) && window.innerWidth > 0 ? window.innerWidth : 1024
    const viewportHeight = Number.isFinite(window.innerHeight) && window.innerHeight > 0 ? window.innerHeight : 768
    const width = Math.min(preferredWidth, viewportWidth - edge * 2)
    const left = Math.max(edge, Math.min(rect.right - width, viewportWidth - width - edge))
    if (rect.top >= estimatedHeight + edge) {
      setAnchor({ bottom: viewportHeight - rect.top + 8, left, width })
      return
    }
    setAnchor({ left, top: rect.bottom + 8, width })
  }, [edge, estimatedHeight, preferredWidth])

  const cancelClose = useCallback(() => {
    if (closeTimer.current !== undefined) {
      window.clearTimeout(closeTimer.current)
      closeTimer.current = undefined
    }
  }, [])

  const reveal = useCallback(() => {
    cancelClose()
    updateAnchor()
    setOpen(true)
  }, [cancelClose, updateAnchor])

  const dismiss = useCallback(() => {
    cancelClose()
    setOpen(false)
  }, [cancelClose])

  const scheduleClose = useCallback(() => {
    cancelClose()
    closeTimer.current = window.setTimeout(() => setOpen(false), 120)
  }, [cancelClose])

  useEffect(() => () => cancelClose(), [cancelClose])

  useLayoutEffect(() => {
    if (!open) return
    const reposition = () => updateAnchor()
    window.addEventListener('resize', reposition)
    window.addEventListener('scroll', reposition, true)
    return () => {
      window.removeEventListener('resize', reposition)
      window.removeEventListener('scroll', reposition, true)
    }
  }, [open, updateAnchor])

  const style = anchor
    ? { left: anchor.left, width: anchor.width, ...(anchor.top === undefined ? {} : { top: anchor.top }), ...(anchor.bottom === undefined ? {} : { bottom: anchor.bottom }) }
    : undefined

  return { open, anchor, style, triggerRef, panelRef, reveal, dismiss, cancelClose, scheduleClose }
}
