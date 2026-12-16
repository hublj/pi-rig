import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  Check,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  Copy,
  FileCode2,
  GitFork,
  Globe2,
  Info,
  Layers3,
  LoaderCircle,
  MessageCircle,
  MessageCircleQuestion,
  Rows2,
  TerminalSquare,
  Wrench,
} from 'lucide-react'
import type { MessagePart, CompactionReason, TranscriptMessage } from '@/types/api'
import { useCopyFeedback } from '@/hooks/useCopyFeedback'
import { isRequestedCompactionReason } from '@/lib/compaction-reason'
import { formattingLocaleTag, useI18n, type MessageKey } from '@/lib/i18n'
import { boundText } from '@/lib/render-bounds'
import { transcriptText } from '@/lib/transcript-notes'
import { MarkdownText } from '../MarkdownText'
import { SyntaxText } from './syntax'
import { groupWorkSteps, isActionStep } from './steps'

function timestamp(value?: string | number): number | undefined {
  if (value === undefined) return undefined
  const parsed = typeof value === 'number' ? value : Date.parse(value)
  return Number.isFinite(parsed) ? parsed : undefined
}

export function formatWorkedDuration(milliseconds: number): string {
  const totalSeconds = Math.max(0, Math.round(milliseconds / 1_000))
  const seconds = totalSeconds % 60
  const totalMinutes = Math.floor(totalSeconds / 60)
  // Chinese and Japanese read durations in 秒/分/小时 order rather than s/m/h.
  const localized = formattingLocaleTag().startsWith('zh') || formattingLocaleTag().startsWith('ja')
  const sec = String(seconds).padStart(2, '0')
  if (totalMinutes === 0) return localized ? `${seconds}秒` : `${seconds}s`
  const minutes = totalMinutes % 60
  const hours = Math.floor(totalMinutes / 60)
  const twoMinutes = String(minutes).padStart(2, '0')
  if (hours === 0) return localized ? `${minutes}分${sec}秒` : `${minutes}m${sec}s`
  return localized ? `${hours}小时${twoMinutes}分${sec}秒` : `${hours}h${twoMinutes}m${sec}s`
}

export type ToolKind = 'question' | 'terminal' | 'web' | 'git' | 'file' | 'mcp'

export function classifyTool(name: string): ToolKind {
  if (/ask[_\s.-]?user|ask\s+(?:a\s+)?question|ui\.select|request[_\s.-]?input/i.test(name)) return 'question'
  if (/bash|shell|terminal|command|exec|process|python|\beval\b/i.test(name)) return 'terminal'
  if (/github|\bgit(?=[_\s.-]|$)|commit|branch|pull[_\s-]?request/i.test(name)) return 'git'
  if (/browser|web[_\s.-]?search|search[_\s-]?web|fetch|https?|url|globe/i.test(name)) return 'web'
  if (/read|write|edit|file|path|directory|patch/i.test(name)) return 'file'
  return 'mcp'
}

function toolIcon(kind: ToolKind): ReactNode {
  if (kind === 'question') return <MessageCircleQuestion size={14} />
  if (kind === 'terminal') return <TerminalSquare size={14} />
  if (kind === 'web') return <Globe2 size={14} />
  if (kind === 'git') return <GitFork size={14} />
  if (kind === 'file') return <FileCode2 size={14} />
  return <Wrench size={14} />
}

function serialize(value: unknown, pretty = false): string {
  if (value === undefined) return ''
  if (typeof value === 'string') return value
  try { return JSON.stringify(value, null, pretty ? 2 : undefined) } catch { return String(value) }
}

const TOOL_PREVIEW_LIMIT = 180
const QUESTIONNAIRE_PREVIEW_LIMIT = 5

function toolPreview(part: Extract<MessagePart, { type: 'toolCall' }>): string {
  const raw = part.args
  if (raw && typeof raw === 'object') {
    const args = raw as Record<string, unknown>
    const questions = Array.isArray(args.questions) ? args.questions.slice(0, QUESTIONNAIRE_PREVIEW_LIMIT).flatMap((question: unknown) =>
      question && typeof question === 'object' && 'question' in question && typeof question.question === 'string' ? [question.question.slice(0, TOOL_PREVIEW_LIMIT + 1)] : [],
    ) : []
    // Fan-out tools carry their work in a tasks array, so their headline is the
    // label or the first delegated task rather than a bare tool name.
    const delegated = Array.isArray(args.tasks) ? (args.tasks as unknown[]).slice(0, 3).flatMap((task: unknown) =>
      task && typeof task === 'object' && 'task' in task && typeof task.task === 'string' ? [task.task.slice(0, TOOL_PREVIEW_LIMIT + 1)] : [],
    ).join(' · ') : ''
    const preferred = args.question
      ?? (questions.length ? questions.join(' · ') : undefined)
      ?? args.label
      ?? args.description
      ?? args.task
      ?? (delegated || undefined)
      ?? args.command
      ?? args.code
      ?? args.query
      ?? args.url
      ?? args.path
      ?? args.cwd
    if (typeof preferred === 'string') return boundText(preferred.replace(/\s+/g, ' ').trim(), TOOL_PREVIEW_LIMIT, '…')
  }
  return typeof raw === 'string' ? boundText(raw.replace(/\s+/g, ' ').trim(), TOOL_PREVIEW_LIMIT, '…') : ''
}

function ReasoningText({ text, streaming = false }: { text: string; streaming?: boolean }) {
  const { t } = useI18n()
  return <div className="activity-line activity-line--reasoning"><MarkdownText text={boundText(text, 40_000, `\n${t('transcript.truncatedReasoning')}`)} streaming={streaming} /></div>
}

/** Decorative and hidden from assistive technology: render it beside visible status text. */
export function ThinkingDots() {
  return (
    <span className="thinking-dots" aria-hidden="true">
      <span /><span /><span />
    </span>
  )
}

/**
 * Self-ticking elapsed clock for a live work phase. The timer lives inside
 * this leaf component so only the small label re-renders every second, not
 * the whole transcript row. `aria-hidden` keeps the 1-second churn out of
 * screen-reader announcements; the neighbouring state text already carries
 * the semantic (thinking/working), the duration is decorative.
 */
export function LiveElapsed({ since }: { since?: string | number }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    setNow(Date.now())
    const id = setInterval(() => setNow(Date.now()), 1_000)
    return () => clearInterval(id)
  }, [])
  const startedAt = timestamp(since)
  if (startedAt === undefined) return null
  return <span className="live-elapsed" aria-hidden="true">{formatWorkedDuration(Math.max(0, now - startedAt))}</span>
}

function AgentActivityPart({ part }: { part: Extract<MessagePart, { type: 'agentMessage' }> }) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const canExpand = Boolean(part.text)
  return <div className="activity-line activity-line--agent">
    <button type="button" className="activity-tool__summary" disabled={!canExpand} onClick={() => setOpen((value) => !value)} aria-expanded={canExpand ? open : undefined}>
      <span className="activity-line__icon"><MessageCircle size={14} /></span>
      <span className="activity-line__kind">{t('transcript.agentMessage')}</span>
      {part.agentName ? <span className="activity-agent__name">{part.agentName}</span> : null}
      {canExpand ? open ? <ChevronDown size={13} /> : <ChevronRight size={13} /> : null}
    </button>
    {open && part.text ? <div className="activity-agent__details"><MarkdownText text={boundText(part.text, 40_000, `\n${t('transcript.truncatedAgentMessage')}`)} /></div> : null}
  </div>
}

type CompactionPartValue = Extract<MessagePart, { type: 'compaction' }>
type CompactionTone = CompactionPartValue['status'] | 'skipped'

// Keyed by the type, so adding a reason there fails to compile until it has a label here.
const COMPACTION_REASON_KEYS: Record<CompactionReason, MessageKey> = {
  manual: 'transcript.compaction.reason.manual',
  threshold: 'transcript.compaction.reason.threshold',
  overflow: 'transcript.compaction.reason.overflow',
  requested: 'transcript.compaction.reason.requested',
  idle: 'transcript.compaction.reason.idle',
  incomplete: 'transcript.compaction.reason.incomplete',
}

/** A compaction that ended without running because it was skipped is benign: it reads as a notice, never as a failure. */
function compactionTone(part: CompactionPartValue): CompactionTone {
  return part.status === 'failed' && part.outcome === 'skipped' ? 'skipped' : part.status
}

function compactionLabel(part: CompactionPartValue, tone: CompactionTone, t: ReturnType<typeof useI18n>['t']): string {
  if (tone === 'running') return t('transcript.compaction.running')
  if (tone === 'done') return t('transcript.compaction.done')
  if (tone === 'cancelled') return t('transcript.compaction.cancelled')
  if (tone === 'failed') return t('transcript.compaction.failed')
  // A compaction someone asked for is skipped only when the history is too short for one.
  return t(isRequestedCompactionReason(part.reason) ? 'transcript.compaction.nothingYet' : 'transcript.compaction.skipped')
}

function CompactionPart({ part }: { part: CompactionPartValue }) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const canExpand = Boolean(part.summary || part.error)
  const tone = compactionTone(part)
  const state = tone === 'running'
    ? <><LoaderCircle className="spin" size={12} /> {t('transcript.state.running')}</>
    : tone === 'done'
      ? <><Check size={12} /> {t(part.willRetry ? 'transcript.state.continuing' : 'transcript.state.done')}</>
      : tone === 'skipped'
        ? <><Info size={12} /> {t('transcript.state.skipped')}</>
        : <><CircleAlert size={12} /> {t(tone === 'cancelled' ? 'transcript.state.cancelled' : 'transcript.state.needsAttention')}</>
  const details = part.errorKind === 'incomplete' ? t('transcript.compactionIncomplete') : part.error || part.summary
  const tokenLabel = part.tokensBefore === undefined ? '' : t('transcript.compaction.tokensBefore', { count: part.tokensBefore.toLocaleString() })
  // No harness records the trigger with a completed compaction in its session file, so a reloaded row may name none.
  const reasonLabel = part.reason ? t(COMPACTION_REASON_KEYS[part.reason]) : undefined
  return <div className={`activity-line activity-line--compaction is-${tone}`}>
    <button type="button" className="activity-tool__summary" disabled={!canExpand} onClick={() => setOpen((value) => !value)} aria-expanded={canExpand ? open : undefined}>
      <span className="activity-line__icon">{tone === 'running' ? <LoaderCircle className="spin" size={13} /> : tone === 'done' ? <Layers3 size={13} /> : tone === 'skipped' ? <Info size={13} /> : <CircleAlert size={13} />}</span>
      <span className="activity-line__kind">{compactionLabel(part, tone, t)}</span>
      {reasonLabel ? <span className="activity-compaction__reason">{reasonLabel}</span> : null}
      {tokenLabel ? <span className="activity-compaction__tokens">{tokenLabel}</span> : null}
      <span className="activity-tool__state">{state}</span>
      {canExpand ? open ? <ChevronDown size={13} /> : <ChevronRight size={13} /> : null}
    </button>
    {open && details ? <div className={`activity-compaction__details ${tone === 'done' || tone === 'skipped' ? '' : 'is-error'}`}><MarkdownText text={boundText(details, 40_000, '\n… [Compaction details truncated in the desktop view.]')} /></div> : null}
  </div>
}

type StepState = 'running' | 'done' | 'failed' | 'waiting'

interface StepView {
  key: string
  tone: ToolKind | 'reasoning' | 'agent' | 'compaction' | 'note' | 'narrative'
  title: string
  preview: string
  state: StepState
  reasoning: string
  note?: Extract<MessagePart, { type: 'text' }>
  call?: Extract<MessagePart, { type: 'toolCall' }>
  result?: Extract<MessagePart, { type: 'toolResult' }>
  agent?: Extract<MessagePart, { type: 'agentMessage' }>
  compaction?: CompactionPartValue
  expandable: boolean
}

/** Preview copy is plain text: keeping markdown markers would leak raw syntax into the collapsed line. */
function plainPreview(text: string): string {
  return boundText(text.replace(/[*_`#>]+/g, '').replace(/\s+/g, ' ').trim(), TOOL_PREVIEW_LIMIT, '…')
}

/**
 * Reads one group as a single step of work. The step's own copy is what lets a
 * collapsed card say what happened without opening it, which is the whole point
 * of stepping: previous work reads as a one-line log, current work stays open.
 */
function stepView(step: ReturnType<typeof groupWorkSteps>[number], streaming: boolean, isLast: boolean, noticeMode: boolean, t: ReturnType<typeof useI18n>['t']): StepView | null {
  const reasoning = step.parts.filter((part) => part.type === 'thinking').map((part) => part.text).join('\n\n').trim()
  const compaction = step.parts.find((part) => part.type === 'compaction')
  const agent = step.parts.find((part) => part.type === 'agentMessage')
  const note = step.parts.find((part) => part.type === 'text')
  const call = step.parts.find((part) => part.type === 'toolCall')
  const result = step.parts.find((part) => part.type === 'toolResult')
  if (note?.type === 'text') return { key: step.key, tone: note.notice || noticeMode ? 'note' : 'narrative', title: '', preview: '', state: 'done', reasoning: '', note, expandable: false }
  if (compaction) return { key: step.key, tone: 'compaction', title: '', preview: '', state: 'done', reasoning: '', compaction, expandable: false }
  if (agent) return { key: step.key, tone: 'agent', title: t('transcript.agentMessage'), preview: '', state: 'done', reasoning: '', agent, expandable: false }
  if (!call && !result && !reasoning) return null
  const kind = call ? classifyTool(call.name) : result?.name ? classifyTool(result.name) : 'mcp'
  const answered = Boolean(result && !result.streaming)
  const state: StepState = result?.isError
    ? 'failed'
    : answered
      ? 'done'
      : call
        ? kind === 'question' && !streaming ? 'waiting' : streaming ? 'running' : 'done'
        : streaming && isLast ? 'running' : 'done'
  const preview = call ? toolPreview(call) : result ? plainPreview(result.text) : plainPreview(reasoning.split('\n')[0] ?? '')
  return {
    key: step.key,
    tone: call ? kind : 'reasoning',
    title: call ? call.name : result?.name ?? t('transcript.stepThink'),
    preview,
    state,
    reasoning,
    call,
    result,
    expandable: Boolean(reasoning) || Boolean(call?.args) || Boolean(result?.text),
  }
}

function StepBody({ view, streaming }: { view: StepView; streaming: boolean }) {
  const { t } = useI18n()
  const { copied, copy } = useCopyFeedback()
  const output = useMemo(() => {
    const args = view.call ? serialize(view.call.args, true) : ''
    const text = view.result?.text ?? ''
    return boundText(`${args}${args && text ? '\n\n' : ''}${text}`, 200_000, `\n\n${t('transcript.truncatedOutput')}`)
  }, [view.call, view.result, t])
  return <div className="work-step__body">
    {view.reasoning ? <ReasoningText text={view.reasoning} streaming={streaming && view.state === 'running'} /> : null}
    {output ? (
      <div className="activity-tool__details">
        <div className="activity-tool__details-toolbar">
          <button type="button" className="activity-tool__copy" aria-label={t('transcript.copyToolContents', { action: t(copied ? 'transcript.copyAction.copied' : 'transcript.copyAction.copy') })} onClick={() => void copy(output)}>
            {copied ? <Check size={12} /> : <Copy size={12} />} {t(copied ? 'transcript.copyAction.copied' : 'transcript.copyAction.copy')}
          </button>
        </div>
        <pre className="activity-tool__contents"><SyntaxText text={output} /></pre>
      </div>
    ) : null}
  </div>
}

/** Numbered steps are tool actions; a reasoning-only row is displayed but never counted or numbered. */
function isActionView(view: StepView): boolean {
  return Boolean(view.call || view.result)
}

const StepRow = memo(function StepRow({ view, index, open, numbered, streaming, onToggle }: { view: StepView; index: number | undefined; open: boolean; numbered: boolean; streaming: boolean; onToggle(key: string): void }) {
  const { t } = useI18n()
  const icon = view.tone === 'agent' ? <MessageCircle size={14} /> : view.tone === 'reasoning' ? <Rows2 size={14} /> : view.tone === 'compaction' ? <Layers3 size={14} /> : view.tone === 'note' || view.tone === 'narrative' ? <MessageCircle size={14} /> : toolIcon(view.tone)
  const state = view.state === 'failed'
    ? <><CircleAlert size={12} /> {t('transcript.state.failed')}</>
    : view.state === 'running'
      ? <><LoaderCircle className="spin" size={12} /> {t('transcript.state.running')}</>
      : view.state === 'waiting'
        ? t('transcript.state.needsInput')
        : <span title={t('transcript.state.done')}><Check size={12} /></span>
  return <li className={`work-step is-${view.state} activity-line${view.tone === 'reasoning' ? '' : ` activity-line--tool activity-line--${view.tone}`}`} data-tone={view.tone}>
    <span className="work-step__rail" aria-hidden="true" />
    <button
      type="button"
      className="activity-tool__summary work-step__head"
      disabled={!view.expandable}
      aria-expanded={view.expandable ? open : undefined}
      aria-label={index === undefined ? view.title : t('transcript.stepAria', { index: index + 1, title: view.title })}
      onClick={() => onToggle(view.key)}
    >
      {numbered && index !== undefined ? <span className="work-step__index" aria-hidden="true">{index + 1}</span> : null}
      <span className="activity-line__icon">{icon}</span>
      <span className="activity-line__kind">{view.title}</span>
      {view.preview && view.preview !== view.title ? <code className="activity-tool__preview"><SyntaxText text={view.preview} /></code> : null}
      <span className="activity-tool__state">{state}</span>
      {view.expandable ? open ? <ChevronDown size={13} /> : <ChevronRight size={13} /> : null}
    </button>
    {open && view.expandable ? <StepBody view={view} streaming={streaming} /> : null}
  </li>
})

interface WorkStepsProps {
  /** Activity parts only: narrative text keeps its own place in the message. */
  parts: MessagePart[]
  showReasoning: boolean
  showTools: boolean
  streaming?: boolean
  /** Step count and the previous/next strip, for the whole work block. */
  chrome?: boolean
  /** Provider notices keep the neutral note styling even without a part flag. */
  noticeMode?: boolean
  /**
   * Fold every step row into nothing so only the surrounding summary line
   * remains. Notes, compactions, and child-agent messages are content rather
   * than steps and stay in place.
   */
  folded?: boolean
}

/**
 * The stepped activity log. Every step stays in the flow as one summary line —
 * what it decided, what it ran, whether it finished — while only the step still
 * running opens its own body. A long turn therefore reads as a log that
 * advances step by step instead of one block that keeps growing.
 */
interface CachedStepView {
  parts: readonly MessagePart[]
  streaming: boolean
  isLast: boolean
  noticeMode: boolean
  t: ReturnType<typeof useI18n>['t']
  view: StepView
}

/** Part objects keep their identity across streaming frames; only the growing tail is replaced. */
function sameStepParts(left: readonly MessagePart[], right: readonly MessagePart[]): boolean {
  if (left.length !== right.length) return false
  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) return false
  }
  return true
}

export function WorkSteps({ parts, showReasoning, showTools, streaming = false, chrome = false, noticeMode = false, folded = false }: WorkStepsProps) {
  const { t } = useI18n()
  const [manual, setManual] = useState<Record<string, boolean>>({})
  const viewCacheRef = useRef<Map<string, CachedStepView>>(new Map())
  const runningKeyRef = useRef<string | undefined>(undefined)
  const visible = useMemo(() => parts.filter((part) => (
    part.type === 'compaction'
    || part.type === 'agentMessage'
    || part.type === 'text'
    || part.type === 'image'
    || (part.type === 'thinking' && showReasoning)
    || ((part.type === 'toolCall' || part.type === 'toolResult') && showTools)
  )), [parts, showReasoning, showTools])
  const steps = useMemo(() => groupWorkSteps(visible), [visible])
  // Every delta rebuilds the parts array, so regrouping alone hands each step a
  // fresh identity. Reuse the previous view for steps whose parts did not
  // change: the memoized StepRow then skips them at streaming-frame rate and
  // only the step that is actually growing re-renders.
  const views = useMemo(() => {
    const cache = viewCacheRef.current
    const liveKeys = new Set<string>()
    const next: StepView[] = []
    steps.forEach((step, index) => {
      const isLast = index === steps.length - 1
      const cached = cache.get(step.key)
      if (cached && cached.streaming === streaming && cached.isLast === isLast
        && cached.noticeMode === noticeMode && cached.t === t && sameStepParts(cached.parts, step.parts)) {
        liveKeys.add(step.key)
        next.push(cached.view)
        return
      }
      const view = stepView(step, streaming, isLast, noticeMode, t)
      if (!view) {
        cache.delete(step.key)
        return
      }
      cache.set(step.key, { parts: step.parts, streaming, isLast, noticeMode, t, view })
      liveKeys.add(step.key)
      next.push(view)
    })
    for (const key of [...cache.keys()]) if (!liveKeys.has(key)) cache.delete(key)
    return next
  }, [steps, streaming, noticeMode, t])
  const steppable = useMemo(() => views.filter((view) => view.expandable), [views])
  const stepIndexByKey = useMemo(() => {
    const indexes = new Map<string, number>()
    for (const view of views) if (isActionView(view)) indexes.set(view.key, indexes.size)
    return indexes
  }, [views])
  // Only the step still running stays open. A step that hands over to the next
  // one folds back to its single summary line, so a long turn reads as a log
  // that advances step by step instead of one block that keeps growing. A
  // manual open is remembered per step key and wins over the automatic rule.
  const runningKey = streaming ? [...steppable].reverse().find((view) => view.state === 'running')?.key : undefined
  runningKeyRef.current = runningKey
  const isOpen = (key: string) => manual[key] ?? key === runningKey
  // One stable handler keeps the rows' memo intact while the running step moves on.
  const toggleStep = useCallback((key: string) => {
    setManual((current) => ({ ...current, [key]: !(current[key] ?? key === runningKeyRef.current) }))
  }, [])

  return <div className={`work-steps ${chrome ? 'has-chrome' : ''}`}>
    <ol className="work-steps__list">
      {views.map((view) => view.note
        ? <li className={view.tone === 'note' ? 'activity-line activity-line--note' : 'work-step-narrative'} key={view.key}><MarkdownText text={boundText(transcriptText(view.note, t), 40_000, '\n… [Note truncated in the desktop view.]')} streaming={streaming} /></li>
        : view.compaction
          ? <li className="work-steps__plain" key={view.key}><CompactionPart part={view.compaction} /></li>
          : view.agent
            ? <li className="work-steps__plain" key={view.key}><AgentActivityPart part={view.agent} /></li>
            : folded
              ? null
              : <StepRow key={view.key} view={view} index={chrome ? stepIndexByKey.get(view.key) : undefined} open={isOpen(view.key)} numbered={chrome} streaming={streaming} onToggle={toggleStep} />,
      )}
    </ol>
  </div>
}

// Kept as the plain entry point for activity groups inside a message body,
// where a step count and a navigation strip would be chrome for its own sake.
export function WorkTimeline({ parts, showReasoning, showTools, streaming = false, noticeMode = false }: { parts: MessagePart[]; showReasoning: boolean; showTools: boolean; streaming?: boolean; noticeMode?: boolean }) {
  return <WorkSteps parts={parts} showReasoning={showReasoning} showTools={showTools} streaming={streaming} noticeMode={noticeMode} />
}

function liveWorkStatusKey(parts: MessagePart[], showReasoning: boolean, showTools: boolean): MessageKey {
  let status: MessageKey | undefined
  for (let index = parts.length - 1; index >= 0; index -= 1) {
    const part = parts[index]
    const next = parts[index + 1]
    if (part.type === 'toolCall' && (next?.type !== 'toolResult' || next.streaming)) return 'transcript.status.working'
    if (status || part.type === 'image') continue
    if (part.type === 'thinking') status = showReasoning ? 'transcript.status.thinking' : undefined
    else if (showTools || part.type !== 'toolCall' && part.type !== 'toolResult') status = 'transcript.status.working'
  }
  return status ?? 'transcript.status.working'
}

export function WorkDisclosure({ message, parts, showReasoning, showTools, running = message.streaming }: { message: TranscriptMessage; parts: MessagePart[]; showReasoning: boolean; showTools: boolean; running?: boolean }) {
  const { t } = useI18n()
  // A finished turn opens as one summary line. Every step folds under it, and
  // one click brings back the same step-by-step log the turn showed while it
  // ran, so a long conversation reads as answers instead of a work history.
  const [open, setOpen] = useState(false)
  // Count every tool action in the turn: trailing activity rendered after the
  // main work rail belongs to the same turn even though it renders elsewhere.
  const stepCount = useMemo(() => running ? 0 : groupWorkSteps(message.parts).filter(isActionStep).length, [message.parts, running])
  if (running) {
    const status = liveWorkStatusKey(message.parts, showReasoning, showTools)
    return <section className="work-disclosure is-running" aria-label={t('transcript.agentWorkActivity')}>
      <span className="work-disclosure__rail" aria-hidden="true" />
      <div className="work-disclosure__live">
        <div className="work-disclosure__status" role="status"><span>{t(status)}</span><LiveElapsed since={message.startedAt ?? message.timestamp} /><ThinkingDots /></div>
        <WorkSteps parts={parts} showReasoning={showReasoning} showTools={showTools} streaming chrome />
      </div>
    </section>
  }
  const startedAt = timestamp(message.startedAt ?? message.timestamp) ?? 0
  const completedAt = timestamp(message.completedAt) ?? startedAt
  const duration = formatWorkedDuration(Math.max(0, completedAt - startedAt))
  return (
    <section className="work-disclosure">
      <button type="button" className="work-disclosure__button" onClick={() => setOpen((value) => !value)} aria-expanded={open}>
        {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}<span>{stepCount > 0 ? t('transcript.workedForSteps', { duration, count: stepCount }) : t('transcript.workedFor', { duration })}</span>
      </button>
      <WorkSteps parts={parts} showReasoning={showReasoning} showTools={showTools} chrome folded={!open} />
    </section>
  )
}
