import { useEffect, useLayoutEffect, useMemo, useState, type RefObject } from 'react'
import type { TranscriptMessage } from '@/types/api'
import { useI18n } from '@/lib/i18n'

/**
 * Turn navigator. The left margin carries a hairline axis; every turn owns one
 * band on it, spanning from the moment you asked to the moment the answer
 * stopped. The band is the unit, not a point: hovering previews that turn's
 * prompt, clicking scrolls to where it starts.
 *
 * The rail is sticky, so the whole turn index stays in view. When the column is
 * taller than the viewport the bands are compressed onto the visible height,
 * which keeps every turn reachable without scrolling first.
 */

const EXCERPT_LIMIT = 140
const MIN_BAND = 7
const TICK_SIZE = 12
const TICK_STEP = 13

interface TurnBand {
  id: string
  start: number
  end: number
  excerpt: string
  answer: string
}

function flatten(message: TranscriptMessage, withThinking = false): string {
  return message.parts
    .map((part) => (part.type === 'text' || (withThinking && part.type === 'thinking') ? part.text : ''))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function excerptOf(message: TranscriptMessage): string {
  const text = flatten(message)
  return text.length > EXCERPT_LIMIT ? `${text.slice(0, EXCERPT_LIMIT)}…` : text
}

/** First readable line of each turn's reply, keyed by the turn's user message. */
function answersByTurn(messages: readonly TranscriptMessage[]): Map<string, string> {
  const answers = new Map<string, string>()
  let current: string | null = null
  for (const message of messages) {
    if (message.role === 'user') { current = message.id; continue }
    if (!current || answers.has(current) || message.role !== 'assistant') continue
    const text = flatten(message)
    if (text) answers.set(current, text.length > EXCERPT_LIMIT ? `${text.slice(0, EXCERPT_LIMIT)}…` : text)
  }
  return answers
}

export function TurnRail({ scrollRef, messages }: { scrollRef: RefObject<HTMLDivElement | null>; messages: readonly TranscriptMessage[] }) {
  const { t } = useI18n()
  const turns = useMemo(() => messages.filter((message) => message.role === 'user'), [messages])
  const answers = useMemo(() => answersByTurn(messages), [messages])
  const [bands, setBands] = useState<TurnBand[]>([])
  const [layout, setLayout] = useState({ content: 0, view: 0 })

  useLayoutEffect(() => {
    const scroller = scrollRef.current
    if (!scroller) return
    let frame = 0
    const measure = () => {
      frame = 0
      const inner = scroller.querySelector<HTMLElement>('.transcript__inner')
      let end = 0
      if (inner) for (const node of Array.from(inner.children) as HTMLElement[]) end = Math.max(end, node.offsetTop + node.offsetHeight)
      const nodes = turns.map((message) => scroller.querySelector<HTMLElement>(`[data-turn-id="${message.id}"]`))
      const next = turns.flatMap((message, index) => {
        const node = nodes[index]
        if (!node) return []
        const start = node.offsetTop
        const following = nodes[index + 1]
        const stop = following ? following.offsetTop : Math.max(end, start + MIN_BAND)
        return [{ id: message.id, start, end: Math.max(stop, start + MIN_BAND), excerpt: excerptOf(message), answer: answers.get(message.id) ?? '' }]
      })
      // Resize churn must not publish an identical band list: the array identity
      // drives a re-render and the rail would keep waking itself up.
      setBands((current) => (
        current.length === next.length && current.every((band, index) => (
          band.id === next[index].id && band.start === next[index].start && band.end === next[index].end && band.excerpt === next[index].excerpt && band.answer === next[index].answer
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

  // Follow the reading position: the dashes sit at their turn's real place in
  // the column, so they stay clustered the way the conversation is, instead of
  // being stretched over the whole viewport.
  const [view, setView] = useState({ scrollTop: 0, active: '' })
  useEffect(() => {
    const scroller = scrollRef.current
    if (!scroller || bands.length === 0) return
    let frame = 0
    const read = () => {
      frame = 0
      const scrollTop = scroller.scrollTop
      const anchor = scrollTop + 60
      let id = bands[0].id
      for (const band of bands) if (band.start <= anchor) id = band.id
      setView((current) => (current.scrollTop === scrollTop && current.active === id ? current : { scrollTop, active: id }))
    }
    const schedule = () => { if (!frame) frame = requestAnimationFrame(read) }
    read()
    scroller.addEventListener('scroll', schedule, { passive: true })
    return () => {
      scroller.removeEventListener('scroll', schedule)
      if (frame) cancelAnimationFrame(frame)
    }
  }, [scrollRef, bands])

  if (bands.length === 0) return null

  const trackHeight = Math.max(layout.view, 1)
  const activeId = view.active
  // One short dash per turn, the whole index stacked tight and centred in the
  // viewport as a directory, instead of being spread over the reading height.
  const total = bands.length * TICK_STEP
  const base = Math.max(6, Math.round((trackHeight - total) / 2))
  const marks = bands
    .map((band, index) => ({ band, index, top: base + index * TICK_STEP }))
    .filter((mark) => mark.top < trackHeight - TICK_SIZE)

  const jump = (id: string) => {
    const scroller = scrollRef.current
    const node = scroller?.querySelector<HTMLElement>(`[data-turn-id="${id}"]`)
    if (!scroller || !node) return
    scroller.scrollTo({ top: Math.max(0, node.offsetTop - 24), behavior: 'smooth' })
  }

  return <div className="turn-rail" role="navigation" aria-label={t('transcript.turnJump')}>
    <div className="turn-rail__track" style={{ height: trackHeight }}>
      <span className="turn-rail__line" aria-hidden="true" />
      {marks.map((mark) => <button
        key={mark.band.id}
        type="button"
        className={`turn-rail__tick${mark.band.id === activeId ? ' is-active' : ''}${mark.top > trackHeight - 96 ? ' is-low' : ''}`}
        style={{ top: mark.top }}
        aria-label={`${t('transcript.turnJump')} ${mark.index + 1}/${bands.length}`}
        onClick={() => jump(mark.band.id)}
      >
        <span className="turn-rail__preview">
          <span className="turn-rail__row"><span className="turn-rail__tag">{t('transcript.turnAsk')}</span>{mark.band.excerpt || '—'}</span>
          <span className="turn-rail__row turn-rail__row--answer"><span className="turn-rail__tag">{t('transcript.turnAnswer')}</span>{mark.band.answer || '—'}</span>
        </span>
      </button>)}
    </div>
  </div>
}
