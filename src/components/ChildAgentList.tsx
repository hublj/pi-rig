import { useEffect, useMemo, useRef, useState } from 'react'
import { Bot, ChevronRight, LoaderCircle } from 'lucide-react'
import { ChildHistoryMessage } from '@/components/ChildHistoryMessage'
import { useChildHistory } from '@/hooks/useChildHistory'
import { useI18n } from '@/lib/i18n'
import { HARNESS_SHORT_NAMES } from '@/lib/harness'
import type { HarnessId, MessagePart, PiRigApi, TranscriptMessage } from '@/types/api'
import type { ChildCardShape } from '@/types/api'
import type { ChildSession } from '@/types/subagents'
import type { ChildRosterView } from './ChildSessionRows'

type ToolCall = Extract<MessagePart, { type: 'toolCall' }>

interface Step { label: string; detail?: string; state: 'ok' | 'now' | 'bad' }

const DETAIL_KEYS = ['command', 'cmd', 'path', 'file_path', 'pattern', 'query', 'url']

function detailOf(args: unknown): string | undefined {
  if (!args || typeof args !== 'object') return undefined
  const record = args as Record<string, unknown>
  for (const key of DETAIL_KEYS) {
    const value = record[key]
    if (typeof value === 'string' && value.trim()) return value.trim().replace(/\s+/g, ' ').slice(0, 120)
  }
  return undefined
}

/** One line of the assignment, so a folded card still says what it is doing. */
function briefOf(task: string | undefined): string | undefined {
  if (!task) return undefined
  const first = task.split('\n').find((line) => line.trim())
  if (!first) return undefined
  return first.replace(/^\s*(task|任务)\s*[:：]\s*/i, '').trim().slice(0, 72)
}

/**
 * Reads the tool calls a child already made and pairs each one with the result
 * that follows it, so the card can show a track of work rather than prose.
 */
function stepsOf(messages: TranscriptMessage[], limit = 6): Step[] {
  const steps: Step[] = []
  let pending: number | undefined
  for (const message of messages) {
    for (const part of message.parts) {
      if (part.type === 'toolCall') {
        if (pending !== undefined && steps[pending]) steps[pending].state = 'ok'
        steps.push({ label: part.name, detail: detailOf(part.args), state: 'now' })
        pending = steps.length - 1
      } else if (part.type === 'toolResult' && pending !== undefined && steps[pending]) {
        steps[pending].state = part.isError ? 'bad' : 'ok'
        pending = undefined
      }
    }
  }
  return steps.slice(-limit)
}

function progressOf(steps: Step[]): string {
  if (steps.length < 2) return '0%'
  let index = steps.length - 1
  for (let position = steps.length - 1; position >= 0; position -= 1) {
    if (steps[position].state === 'now') { index = position; break }
  }
  return `${Math.round((index / (steps.length - 1)) * 100)}%`
}

/**
 * Read-only history of one child agent, mounted only while its card is open so
 * a roster of finished agents costs nothing until someone looks inside.
 */
function ChildAgentHistory({ api, parentFile, child, harness }: { api: PiRigApi['subagents']; parentFile: string; child: ChildSession; harness: HarnessId }) {
  const { t } = useI18n()
  const history = useChildHistory(api, parentFile, child.id, harness)
  const { state } = history
  return <div className="child-agent__body">
    {child.task ? <section className="child-agent__task"><h4>{t('children.task')}</h4><p>{child.task}</p></section> : null}
    {state.error ? <div className="child-agent__error" role="status"><p>{t('children.unavailable')}</p><button type="button" className="button button--compact" disabled={state.loading} onClick={history.refresh}>{t('children.retry')}</button></div> : null}
    {state.loading && !state.messages.length ? <p className="child-agent__loading" role="status"><LoaderCircle className="spin" size={14} />{t('children.loading')}</p> : null}
    {!state.loading && !state.error && !state.messages.length ? <p className="child-agent__empty">{t('children.empty')}</p> : null}
    {state.olderCursor ? <button type="button" className="button button--compact" disabled={state.loading} onClick={history.loadEarlier}>{t('children.earlier')}</button> : null}
    {state.messages.map((message) => <ChildHistoryMessage key={message.id} message={message} harness={harness} />)}
    {state.truncated ? <p className="child-agent__empty">{t('children.historyLimited')}</p> : null}
  </div>
}

function ChildAgentCard({ api, parentFile, child, index, harness, onOpen }: { api: PiRigApi['subagents']; parentFile: string; child: ChildSession; index: number; harness: HarnessId; onOpen?: (child: ChildSession, trigger: HTMLButtonElement) => void }) {
  const { t } = useI18n()
  const running = child.status === 'running'
  // Every card rests as one line: a delegated agent only has to announce itself.
  // Where the workspace owns a pane, opening is that pane's job and the card
  // never grows in place; without one it still folds open as a fallback.
  const inline = !onOpen
  const [override, setOverride] = useState<{ status: string; open: boolean }>()
  const open = inline && override && override.status === child.status ? override.open : false
  const brief = briefOf(child.task)
  const history = useChildHistory(api, open ? parentFile : undefined, open ? child.id : undefined, harness)
  const steps = useMemo(() => stepsOf(history.state.messages), [history.state.messages])
  let active: Step | undefined
  for (let position = steps.length - 1; position >= 0; position -= 1) {
    if (steps[position].state === 'now') { active = steps[position]; break }
  }
  return <li className={`child-agent is-${child.status}${open ? ' is-open' : ''}`} data-steps={steps.length} data-open={open ? (override ? 'manual' : 'auto') : undefined}>
    <button type="button" className="child-agent__head" aria-expanded={onOpen ? undefined : open} title={child.task ?? brief} onClick={(event) => { if (onOpen) onOpen(child, event.currentTarget); else setOverride({ status: child.status, open: !open }) }}>
      <span className="child-agent__index">{String(index + 1).padStart(2, '0')}</span>
      <span className="child-agent__ring" aria-hidden="true" />
      <span className="child-agent__title">{child.title}</span>
      {brief ? <span className="child-agent__sub">{brief}</span> : null}
      <span className="child-agent__state">{t(`sidebar.status.${child.status}`)}</span>
      <span className="child-agent__icon" aria-hidden="true"><Bot size={12} /></span>
      <ChevronRight className="child-agent__chev" size={12} aria-hidden="true" />
    </button>
    {steps.length ? <ol className="child-agent__track" aria-hidden="true" style={{ '--n': steps.length, '--progress': progressOf(steps) } as React.CSSProperties}>
      {steps.map((step, position) => <li key={`${step.label}-${position}`} className={`child-agent__step is-${step.state}`} title={step.detail ?? step.label}>
        <i className="child-agent__node" />
        <span>{step.label}</span>
      </li>)}
    </ol> : null}
    {open && running ? <p className="child-agent__live">{active
      ? <>{t('children.working')} <code>{active.detail ?? active.label}</code><span className="child-agent__dots" aria-hidden="true"><i /><i /><i /></span></>
      : <>{t('children.thinkingNow')}<span className="child-agent__dots" aria-hidden="true"><i /><i /><i /></span></>}</p> : null}
    {/* Kept mounted through the fold so opening and closing is a transition
        rather than a jump; the history itself still loads only while open. */}
    <div className="child-agent__fold" data-open={open ? 'true' : 'false'}>
      <div>{open ? <ChildAgentHistory api={api} parentFile={parentFile} child={child} harness={harness} /> : null}</div>
    </div>
  </li>}

const INSET_KEY = 'pirig.childFleet.inset'
const INSET_DEFAULT = 20
// The reading column itself narrows by this amount, so a gutter narrower than
// the grab strip would put the cards on top of their own handle.
const INSET_MIN = 0
const INSET_MAX = 240

const clampInset = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value)
  ? Math.max(INSET_MIN, Math.min(INSET_MAX, Math.round(value)))
  : INSET_DEFAULT)

function readInset(): number {
  try {
    const raw = localStorage.getItem(INSET_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as unknown
      if (typeof parsed === 'number') return clampInset(parsed)
      // Earlier builds stored each side separately; the pair now moves as one.
      if (parsed && typeof parsed === 'object') {
        const pair = parsed as { left?: unknown; right?: unknown }
        return clampInset(((typeof pair.left === 'number' ? pair.left : INSET_DEFAULT)
          + (typeof pair.right === 'number' ? pair.right : INSET_DEFAULT)) / 2)
      }
    }
  } catch { /* storage is optional */ }
  return INSET_DEFAULT
}

/**
 * One gutter for the whole reading column: the transcript, the roster block and
 * the composer all narrow or widen together, so a single edge drag reshapes the
 * conversation rather than one island inside it.
 */
function useFleetInset() {
  const [inset, setInset] = useState(readInset)
  const drag = useRef<{ side: 'left' | 'right'; x: number; from: number } | undefined>(undefined)
  useEffect(() => {
    try { localStorage.setItem(INSET_KEY, JSON.stringify(inset)) } catch { /* storage is optional */ }
    document.documentElement.style.setProperty('--fleet-inset', `${inset}px`)
  }, [inset])
  const down = (side: 'left' | 'right') => (event: React.PointerEvent<HTMLDivElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = { side, x: event.clientX, from: inset }
  }
  const move = (event: React.PointerEvent<HTMLDivElement>) => {
    const state = drag.current
    if (!state) return
    const delta = event.clientX - state.x
    setInset(clampInset(state.from + (state.side === 'left' ? delta : -delta)))
  }
  const up = () => { drag.current = undefined }
  const reset = () => setInset(INSET_DEFAULT)
  return { inset, down, move, up, reset }
}

/**
 * Child agents belong to the turn that spawned them, not to the session list:
 * they have no composer, so their cards live inside the conversation beside the
 * work that dispatched them.
 */
export function ChildAgentList({ roster, api, harness, shape = 'card', onOpen }: { roster?: ChildRosterView; api: PiRigApi['subagents'] | undefined; harness: HarnessId; shape?: ChildCardShape; onOpen?: (child: ChildSession, trigger: HTMLButtonElement) => void }) {
  const { t } = useI18n()
  const { down, move, up, reset } = useFleetInset()
  if (roster?.kind !== 'ready' || !roster.children.length || !api) return null
  const running = roster.children.filter((child) => child.status === 'running').length
  const done = roster.children.length - running
  const stat = <span className="child-agents__stat">
    {running ? <b>{t('children.runningCount', { count: running })}</b> : null}
    {running && done ? ' · ' : null}
    {done ? <s>{t('children.doneCount', { count: done })}</s> : null}
  </span>
  const grips = <>
    <div className="child-agents__grip child-agents__grip--left" role="separator" aria-orientation="vertical" aria-label={t('children.roster')} onPointerDown={down('left')} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onDoubleClick={reset} />
    <div className="child-agents__grip child-agents__grip--right" role="separator" aria-orientation="vertical" aria-label={t('children.roster')} onPointerDown={down('right')} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onDoubleClick={reset} />
  </>
  // Badges are the quiet shape: one ring per child, the same click opens the pane.
  if (shape === 'badge' && onOpen) return <section className={`child-agents is-badges${running ? ' is-live' : ''}`} aria-label={t('children.roster')}>
    {grips}
    <header className="child-agents__head"><span className="child-agents__label">{t('children.roster')}</span>{stat}</header>
    <ol className="child-agents__badges">
      {roster.children.map((child, index) => <li key={child.id}>
        <button type="button" className={`child-agent-badge is-${child.status}`} title={child.task ?? child.title} aria-label={`${String(index + 1).padStart(2, '0')} ${child.title} · ${t(`sidebar.status.${child.status}`)}`} onClick={(event) => onOpen(child, event.currentTarget)}>
          <span>{String(index + 1).padStart(2, '0')}</span>
        </button>
        <span className="child-agent-badge__name">{child.title}</span>
      </li>)}
    </ol>
    {roster.truncated ? <p className="child-agents__note">{t('children.rosterLimited')}</p> : null}
  </section>
  return <section className={`child-agents${running ? ' is-live' : ''}`} aria-label={t('children.roster')}>
    {grips}
    <header className="child-agents__head">
      <span className="child-agents__label">{t('children.roster')}</span>
      {stat}
    </header>
    <div className="child-agents__canvas">
      <div className="child-agents__root">
        <span className="child-agents__root-dot" data-live={running ? '1' : '0'} aria-hidden="true" />
        <strong>{HARNESS_SHORT_NAMES[harness]}</strong>
        <span>{t('children.parallel', { count: roster.children.length })}</span>
      </div>
      <div className="child-agents__link" aria-hidden="true" />
      <ol className="child-agents__list">
        {roster.children.map((child, index) => <ChildAgentCard key={child.id} api={api} parentFile={roster.parentFile} child={child} index={index} harness={harness} onOpen={onOpen} />)}
      </ol>
    </div>
    {roster.truncated ? <p className="child-agents__note">{t('children.rosterLimited')}</p> : null}
  </section>
}
