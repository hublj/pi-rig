import { useRef } from 'react'
import { resetFleetInset, setFleetInset, useFleetInset } from '@/hooks/useFleetInset'
import { useI18n } from '@/lib/i18n'

/**
 * The column edges are grab handles for the whole conversation, not just the
 * part that happens to hold child agents: whichever side you pull, the reading
 * column contracts or opens like a pair of gears.
 */
export function FleetGrips() {
  const { t } = useI18n()
  const inset = useFleetInset()
  const drag = useRef<{ side: 'left' | 'right'; x: number; from: number } | undefined>(undefined)

  const down = (side: 'left' | 'right') => (event: React.PointerEvent<HTMLDivElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = { side, x: event.clientX, from: inset }
  }
  const move = (event: React.PointerEvent<HTMLDivElement>) => {
    const state = drag.current
    if (!state) return
    const delta = event.clientX - state.x
    setFleetInset(state.from + (state.side === 'left' ? delta : -delta))
  }
  const up = () => { drag.current = undefined }

  const grip = (side: 'left' | 'right') => <div
    className={`fleet-grip fleet-grip--${side}`}
    role="separator"
    aria-orientation="vertical"
    aria-label={t('children.columnWidth')}
    title={t('children.columnWidth')}
    onPointerDown={down(side)}
    onPointerMove={move}
    onPointerUp={up}
    onPointerCancel={up}
    onDoubleClick={resetFleetInset}
  />

  return <>{grip('left')}{grip('right')}</>
}
