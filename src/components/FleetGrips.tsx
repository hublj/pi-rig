import { useEffect, useRef } from 'react'
import { resetFleetInset, setFleetInset, useFleetInset } from '@/hooks/useFleetInset'
import { useI18n } from '@/lib/i18n'

/**
 * The column edges are grab handles for the whole conversation, not just the
 * part that happens to hold child agents: whichever side you pull, the reading
 * column contracts or opens like a pair of gears.
 *
 * Listeners are attached natively and the drag tracks the window rather than
 * capturing the pointer on the handle, so a grab survives the layout shifting
 * beneath it while the column narrows.
 */
export function FleetGrips() {
  const { t } = useI18n()
  const inset = useFleetInset()
  const insetRef = useRef(inset)
  insetRef.current = inset
  const leftRef = useRef<HTMLDivElement>(null)
  const rightRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const nodes: Array<[HTMLDivElement | null, 'left' | 'right']> = [[leftRef.current, 'left'], [rightRef.current, 'right']]
    const teardown: Array<() => void> = []
    for (const [node, side] of nodes) {
      if (!node) continue
      const down = (event: PointerEvent) => {
        if (event.button > 0) return
        event.preventDefault()
        event.stopPropagation()
        const from = insetRef.current
        const origin = event.clientX
        const move = (moveEvent: PointerEvent | MouseEvent) => {
          const delta = moveEvent.clientX - origin
          setFleetInset(from + (side === 'left' ? delta : -delta))
        }
        const end = () => {
          window.removeEventListener('pointermove', move)
          window.removeEventListener('mousemove', move)
          window.removeEventListener('pointerup', end)
          window.removeEventListener('mouseup', end)
          window.removeEventListener('pointercancel', end)
        }
        window.addEventListener('pointermove', move)
        window.addEventListener('mousemove', move)
        window.addEventListener('pointerup', end)
        window.addEventListener('mouseup', end)
        window.addEventListener('pointercancel', end)
      }
      const dbl = () => resetFleetInset()
      node.addEventListener('pointerdown', down)
      node.addEventListener('dblclick', dbl)
      teardown.push(() => {
        node.removeEventListener('pointerdown', down)
        node.removeEventListener('dblclick', dbl)
      })
    }
    return () => { for (const fn of teardown) fn() }
  }, [])

  const label = t('children.columnWidth')
  return <>
    <div ref={leftRef} className="fleet-grip fleet-grip--left" role="separator" aria-orientation="vertical" aria-label={label} title={label} />
    <div ref={rightRef} className="fleet-grip fleet-grip--right" role="separator" aria-orientation="vertical" aria-label={label} title={label} />
  </>
}
