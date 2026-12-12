import { useLayoutEffect, useMemo, useState, type RefObject } from 'react'
import type { TranscriptMessage } from '@/types/api'
import { useI18n } from '@/lib/i18n'

/**
 * Turn navigator: one clickable tick per user turn down the transcript's left
 * margin. The rail is sticky, so every turn stays reachable without scrolling:
 * in a long session the content column is compressed onto the viewport height,
 * which turns the rail into a minimap. Hovering a tick previews what that turn
 * asked; clicking scrolls the transcript to it.
 */

const EXCERPT_LIMIT = 140
const TICK_HEIGHT = 18

interface TurnTick {
  id: string
  top: number
  excerpt: string
}

function excerptOf(message: TranscriptMessage): string {
  const text = message.parts
    .map((part) => (part.type === 'text' ? part.text : ''))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
  return text.length > EXCERPT_LIMIT ? `${text.slice(0, EXCERPT_LIMIT)}…` : text
}

export function TurnRail({ scrollRef, messages }: { scrollRef: RefObject<HTMLDivElement | null>; messages: readonly TranscriptMessage[] }) {
  const { t } = useI18n()
  const turns = useMemo(() => messages.filter((message) => message.role === 'user'), [messages])
  const [ticks, setTicks] = useState<TurnTick[]>([])
  const [layout, setLayout] = useState({ content: 0, view: 0 })

  useLayoutEffect(() => {
    const scroller = scrollRef.current
    if (!scroller) return
    let frame = 0
    const measure = () => {
      frame = 0
      const next = turns.flatMap((message) => {
        const node = scroller.querySelector<HTMLElement>(`[data-turn-id="${message.id}"]`)
        return node ? [{ id: message.id, top: node.offsetTop, excerpt: excerptOf(message) }] : []
      })
      // Resize churn must not publish an identical tick list: the array identity
      // drives a re-render and the rail would keep waking itself up.
      setTicks((current) => (
        current.length === next.length && current.every((tick, index) => (
          tick.id === next[index].id && tick.top === next[index].top && tick.excerpt === next[index].excerpt
        ))
          ? current
          : next
      ))
      const content = scroller.scrollHeight
      const view = scroller.clientHeight
      setLayout((current) => (current.content === content && current.view === view ? current : { content, view }))
    }
    const schedule = () => { if (!frame) frame = requestAnimationFrame(measure) }
    measure()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedule)
    const inner = scroller.querySelector<HTMLElement>('.transcript__inner')
    if (observer && inner) observer.observe(inner)
    window.addEventListener('resize', schedule)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', schedule)
      if (frame) cancelAnimationFrame(frame)
    }
  }, [scrollRef, turns])

  if (ticks.length === 0) return null

  // Taller than the viewport: squeeze the turns onto the visible rail so all of
  // them are reachable at once. Shorter: the column never scrolls, so content
  // coordinates already are viewport coordinates.
  const compress = layout.view > 0 && layout.content > layout.view + 8
  const trackHeight = Math.max(layout.view, compress ? 0 : layout.content - ticks[0].top + TICK_HEIGHT)
  const positions: number[] = []
  for (const tick of ticks) {
    const raw = compress ? (tick.top / layout.content) * layout.view : tick.top - ticks[0].top
    const floor = positions.length ? positions[positions.length - 1] + TICK_HEIGHT : 0
    const limit = Math.max(0, (compress ? layout.view : trackHeight) - TICK_HEIGHT)
    positions.push(Math.min(limit, Math.max(raw, floor)))
  }

  const jump = (id: string) => {
    const scroller = scrollRef.current
    const node = scroller?.querySelector<HTMLElement>(`[data-turn-id="${id}"]`)
    if (!scroller || !node) return
    scroller.scrollTo({ top: Math.max(0, node.offsetTop - 24), behavior: 'smooth' })
  }

  return <div className="turn-rail" role="navigation" aria-label={t('transcript.turnJump')}>
    <div className="turn-rail__track" style={{ height: trackHeight }}>
      <span className="turn-rail__line" aria-hidden="true" />
      {ticks.map((tick, index) => <button
        key={tick.id}
        type="button"
        className={`turn-rail__tick${index === ticks.length - 1 && positions[index] > trackHeight - 88 ? ' is-low' : ''}`}
        style={{ top: positions[index] }}
        aria-label={t('transcript.turnJump')}
        data-excerpt={tick.excerpt}
        onClick={() => jump(tick.id)}
      />)}
    </div>
  </div>
}
