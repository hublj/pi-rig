import { Check, ChevronDown, ChevronRight, Copy, FileText, GitBranch, Pencil, Quote, RefreshCw, Square, Target, Undo2, Volume2 } from 'lucide-react'
import { Fragment, memo, type MouseEvent as ReactMouseEvent, type ReactNode, useId, useMemo, useState, useSyncExternalStore } from 'react'
import { useCopyFeedback } from '@/hooks/useCopyFeedback'
import { scanAtMentions } from '@/lib/at-mentions'
import { splitAnnotationBlock } from '@/lib/browser-annotations'
import { splitCapabilityRouting } from '@/lib/capability-mentions'
import { requestComposerInsert } from '@/lib/composer-insert'
import { splitFileAttachmentBlock, type TextFileAttachment } from '@/lib/file-attachments'
import { HARNESS_SHORT_NAMES } from '@/lib/harness'
import { useI18n } from '@/lib/i18n'
import { quoteBlock } from '@/lib/quote'
import { boundText } from '@/lib/render-bounds'
import { type RoutedSessionReference, routedSessionReferences, splitSessionRouting } from '@/lib/session-mentions'
import { isSystemReport } from '@/lib/system-rows'
import { splitTerminalContextBlock } from '@/lib/terminal-context'
import { transcriptText } from '@/lib/transcript-notes'
import { speakingSnapshot, subscribeSpeaking } from '@/lib/tts-player'
import { speakMessage } from '@/lib/tts-speak'
import type { HarnessId, MessagePart, TranscriptMessage } from '@/types/api'
import { HarnessMark } from '../HarnessMark'
import { MarkdownText } from '../MarkdownText'
import { InlineText } from './syntax'
import { TranscriptImage } from './TranscriptImage'
import { TurnArtifacts } from './TurnArtifacts'
import { WorkDisclosure, WorkTimeline } from './timeline'

function imageSource(part: Extract<MessagePart, { type: 'image' }>): string | undefined {
  if (part.dataTruncated || !part.data || !part.mimeType || !/^image\/(png|jpeg|gif|webp)$/i.test(part.mimeType) || !/^[a-z\d+/=\s]+$/i.test(part.data)) return undefined
  return `data:${part.mimeType};base64,${part.data.replace(/\s/g, '')}`
}

// Attachment rendering lives in a component so the visible alt text and
// unavailable notice can be localised through the hook.
function ImageAttachment({ part }: { part: Extract<MessagePart, { type: 'image' }> }) {
  const { t } = useI18n()
  const source = useMemo(() => imageSource(part), [part.data, part.dataTruncated, part.mimeType])
  return source ? <TranscriptImage source={source} alt={t('transcript.userAttachment')} /> : <div className="image-part image-part--unavailable">{t('transcript.imageUnavailable')}</div>
}

function NarrativeText({ part, streaming }: { part: Extract<MessagePart, { type: 'text' }>; streaming: boolean }) {
  const { t } = useI18n()
  return <MarkdownText text={transcriptText(part, t)} streaming={streaming} />
}

function renderNarrative(parts: MessagePart[], keyPrefix: string, streaming = false) {
  return parts.map((part, index) => {
    if (part.type === 'text') return <NarrativeText key={`${keyPrefix}-${index}`} part={part} streaming={streaming} />
    if (part.type === 'image') return <ImageAttachment key={`${keyPrefix}-${index}`} part={part} />
    return null
  })
}

function renderNarrativeWithActivity(parts: MessagePart[], keyPrefix: string, showReasoning: boolean, showTools: boolean, streaming = false) {
  const groups: Array<{ activity: boolean; parts: MessagePart[] }> = []
  for (const part of parts) {
    const activity = part.type !== 'text' && part.type !== 'image'
    const current = groups.at(-1)
    if (current?.activity === activity) current.parts.push(part)
    else groups.push({ activity, parts: [part] })
  }
  return groups.map((group, index) =>
    group.activity ? (
      <WorkTimeline key={`${keyPrefix}-activity-${index}`} parts={group.parts} showReasoning={showReasoning} showTools={showTools} streaming={streaming} />
    ) : (
      <div key={`${keyPrefix}-narrative-${index}`}>{renderNarrative(group.parts, `${keyPrefix}-${index}`, streaming)}</div>
    ),
  )
}

function isNarrative(part: MessagePart): part is Extract<MessagePart, { type: 'text' | 'image' }> {
  return part.type === 'text' || part.type === 'image'
}

/**
 * Completed turns can receive lightweight activity after their final answer.
 * Anchor the visible tail at the most substantial narrative run, preferring
 * the later run on ties, so everything after that anchor remains in order and
 * a short trailing note cannot bury a longer deliverable in the work rail.
 */
function primaryNarrativeStart(parts: MessagePart[], start: number): number {
  let bestStart = -1
  let bestScore = 0
  for (let index = start; index < parts.length; ) {
    if (!isNarrative(parts[index])) {
      index += 1
      continue
    }
    const runStart = index
    let score = 0
    while (index < parts.length && isNarrative(parts[index])) {
      const part = parts[index]
      score += part.type === 'text' ? part.text.trim().length : 1
      index += 1
    }
    if (score > 0 && score >= bestScore) {
      bestStart = runStart
      bestScore = score
    }
  }
  return bestStart
}

function messageText(message: TranscriptMessage): string {
  return message.parts
    .filter((part) => part.type === 'text')
    .map((part) => part.text)
    .join('\n')
}

import type { ForkRequest } from '@/lib/fork-targets'
import { formatFullStamp, formatMessageStamp, timestampMs } from '@/lib/time-format'

function MessageActions({
  message,
  text: suppliedText,
  onFork,
  forkEntryId,
  forkPrompt,
  branchEntryId,
  stamp,
}: {
  message: TranscriptMessage
  text?: string
  onFork?(request: ForkRequest): void
  forkEntryId?: string
  forkPrompt?: string
  branchEntryId?: string
  /** Display-only send/receive time; never touches prompt or session content. */
  stamp?: string | number
}) {
  const { t, locale } = useI18n()
  const { copied, copy } = useCopyFeedback()
  const speaking = useSyncExternalStore(subscribeSpeaking, speakingSnapshot, speakingSnapshot)
  const [speakError, setSpeakError] = useState('')
  const isSpeaking = speaking.speaking && speaking.messageId === message.id
  const text = suppliedText ?? messageText(message)
  const canSpeak = (message.role === 'assistant' || message.role === 'agent') && Boolean(text.trim())
  const roleKey = message.role === 'assistant' ? 'transcript.role.assistant' : message.role === 'agent' ? 'transcript.role.agent' : 'transcript.role.user'
  const stampText = formatMessageStamp(stamp, locale)
  const stampMs = timestampMs(stamp)

  if (!text && !stampText) return null

  // A selection inside this message wins; with nothing selected the whole
  // message is quoted so the button always does something useful.
  const quote = (event: ReactMouseEvent<HTMLButtonElement>): void => {
    const messageElement = event.currentTarget.closest('.message')
    const selection = window.getSelection()
    const selected = selection && !selection.isCollapsed && messageElement && selection.anchorNode && messageElement.contains(selection.anchorNode) ? selection.toString() : ''
    const block = quoteBlock(selected || text)
    if (block) requestComposerInsert(block)
  }

  return (
    <div className="message-meta">
      {stampText && stampMs !== undefined ? (
        <time className="message__stamp" dateTime={new Date(stampMs).toISOString()} title={formatFullStamp(stamp, locale)}>
          {stampText}
        </time>
      ) : null}
      {text ? (
        <div className="message-actions">
          {canSpeak ? (
            <button
              type="button"
              className={isSpeaking ? 'is-speaking' : undefined}
              aria-label={t(isSpeaking ? 'transcript.action.stopSpeaking' : 'transcript.action.speak')}
              title={t(isSpeaking ? 'transcript.action.stopSpeaking' : 'transcript.action.speak')}
              onClick={() => {
                setSpeakError('')
                void speakMessage(message).catch((cause: unknown) => {
                  setSpeakError(cause instanceof Error ? cause.message : String(cause))
                })
              }}
            >
              {isSpeaking ? <Square size={12} /> : <Volume2 size={12} />} {t(isSpeaking ? 'transcript.action.stopSpeaking' : 'transcript.action.speak')}
            </button>
          ) : null}
          {speakError ? (
            <span className="message-actions__error" role="alert" title={speakError}>
              {t('transcript.action.speakFailed')}
            </span>
          ) : null}
          <button
            type="button"
            disabled={!text}
            aria-label={t('transcript.copyMessage', { action: t(copied ? 'transcript.copyAction.copied' : 'transcript.copyAction.copy'), role: t(roleKey) })}
            onClick={() => void copy(text)}
          >
            {copied ? <Check size={12} /> : <Copy size={12} />} {t(copied ? 'transcript.copyAction.copied' : 'transcript.copyAction.copy')}
          </button>
          <button type="button" aria-label={t('transcript.quoteMessage', { role: t(roleKey) })} title={t('transcript.quoteMessage', { role: t(roleKey) })} onClick={quote}>
            <Quote size={12} /> {t('transcript.quote')}
          </button>
          {onFork && message.role === 'user' && forkEntryId ? (
            <>
              {forkPrompt ? (
                <button type="button" title={t('transcript.action.editHint')} onClick={() => onFork({ mode: 'edit', entryId: forkEntryId, prompt: forkPrompt })}>
                  <Pencil size={12} /> {t('transcript.action.edit')}
                </button>
              ) : null}
              <button type="button" title={t('transcript.action.rewindHint')} onClick={() => onFork({ mode: 'rewind', entryId: forkEntryId })}>
                <Undo2 size={12} /> {t('transcript.action.rewind')}
              </button>
            </>
          ) : null}
          {onFork && message.role === 'assistant' && forkEntryId && forkPrompt ? (
            <button type="button" title={t('transcript.action.regenerateHint')} onClick={() => onFork({ mode: 'regenerate', entryId: forkEntryId, prompt: forkPrompt })}>
              <RefreshCw size={12} /> {t('transcript.action.regenerate')}
            </button>
          ) : null}
          {onFork && message.role === 'assistant' && branchEntryId ? (
            <button type="button" title={t('transcript.action.branchHint')} onClick={() => onFork({ mode: 'branch', entryId: branchEntryId })}>
              <GitBranch size={12} /> {t('transcript.action.branch')}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

export const AssistantMessage = memo(
  function AssistantMessage({
    message,
    harness = 'pi',
    showReasoning,
    showTools,
    onFork,
    forkEntryId,
    forkPrompt,
    branchEntryId,
  }: {
    message: TranscriptMessage
    harness?: HarnessId
    showReasoning: boolean
    showTools: boolean
    onFork?(request: ForkRequest): void
    forkEntryId?: string
    forkPrompt?: string
    branchEntryId?: string
  }) {
    const isActivity = (part: MessagePart) => part.type === 'thinking' || part.type === 'toolCall' || part.type === 'toolResult' || part.type === 'agentMessage' || part.type === 'compaction'
    const firstActivity = message.parts.findIndex(isActivity)
    let lastActivity = -1
    for (let index = message.parts.length - 1; index >= 0; index -= 1) {
      if (isActivity(message.parts[index])) {
        lastActivity = index
        break
      }
    }
    const finalNarrative = firstActivity < 0 ? -1 : primaryNarrativeStart(message.parts, firstActivity + 1)
    const workEnd = finalNarrative >= 0 ? finalNarrative : lastActivity + 1
    const before = firstActivity < 0 ? message.parts : message.parts.slice(0, firstActivity)
    const work = firstActivity < 0 ? [] : message.parts.slice(firstActivity, workEnd)
    const after = firstActivity < 0 ? [] : message.parts.slice(workEnd)
    const hasVisibleActivity = work.some(
      (part) => part.type === 'agentMessage' || part.type === 'compaction' || (part.type === 'thinking' && showReasoning) || ((part.type === 'toolCall' || part.type === 'toolResult') && showTools),
    )
    const hiddenMiddleNarrative = !hasVisibleActivity ? work.filter((part) => part.type === 'text' || part.type === 'image') : []
    const copyableNarrative = hasVisibleActivity ? [...before, ...after] : [...before, ...hiddenMiddleNarrative, ...after]
    const copyableText = copyableNarrative.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('\n')
    const hasNarrative = message.parts.some((part) => part.type === 'text' || part.type === 'image')
    return (
      <article className="message message--assistant">
        <div className="assistant-mark">
          <HarnessMark harness={harness} />
        </div>
        <div className={`message__content${hasNarrative ? ' has-narrative' : ''}`}>
          {renderNarrative(before, 'before', message.streaming)}
          {hasVisibleActivity ? (
            <WorkDisclosure message={message} parts={work} showReasoning={showReasoning} showTools={showTools} />
          ) : (
            renderNarrative(hiddenMiddleNarrative, 'middle', message.streaming)
          )}
          {renderNarrativeWithActivity(after, 'after', showReasoning, showTools, message.streaming)}
          <TurnArtifacts parts={message.parts} streaming={message.streaming} />
          {!message.streaming ? (
            <MessageActions
              message={message}
              text={copyableText}
              onFork={onFork}
              forkEntryId={forkEntryId}
              forkPrompt={forkPrompt}
              branchEntryId={branchEntryId}
              stamp={message.completedAt ?? message.timestamp}
            />
          ) : null}
        </div>
      </article>
    )
  },
  (previous, next) =>
    previous.message === next.message &&
    previous.harness === next.harness &&
    previous.showReasoning === next.showReasoning &&
    previous.showTools === next.showTools &&
    previous.onFork === next.onFork &&
    previous.forkEntryId === next.forkEntryId &&
    previous.forkPrompt === next.forkPrompt &&
    previous.branchEntryId === next.branchEntryId,
)

function SessionReferenceText({ text, references, onOpen }: { text: string; references: RoutedSessionReference[]; onOpen?(sessionId: string, harness: HarnessId): void }) {
  const { t } = useI18n()
  if (!references.length) return <InlineText text={text} />
  const ordered = [...references].sort((left, right) => right.label.length - left.label.length)
  const lines = text.split('\n')
  return (
    <>
      {lines.map((line, lineIndex) => {
        const parts: ReactNode[] = []
        let cursor = 0
        for (const mention of scanAtMentions(line, ordered, (reference) => reference.label.slice(1), { caseSensitive: true })) {
          if (mention.start > cursor) parts.push(line.slice(cursor, mention.start))
          const reference = mention.candidate
          parts.push(
            <button
              type="button"
              key={`${reference.harness}:${reference.sessionId}:${mention.start}`}
              className="session-reference"
              aria-label={t('transcript.openSession', { label: reference.label.slice(1) })}
              onClick={() => onOpen?.(reference.sessionId, reference.harness)}
            >
              {mention.text}
            </button>,
          )
          cursor = mention.end
        }
        if (cursor < line.length) parts.push(line.slice(cursor))
        return (
          <Fragment key={`${lineIndex}-${line.slice(0, 12)}`}>
            {parts}
            {lineIndex < lines.length - 1 ? <br /> : null}
          </Fragment>
        )
      })}
    </>
  )
}

function parseUserPrompt(text: string) {
  // Attached files split first: their verbatim contents may hold other blocks' markers.
  const files = splitFileAttachmentBlock(text)
  const terminal = splitTerminalContextBlock(files.text)
  const annotations = splitAnnotationBlock(terminal.text)
  const capability = splitCapabilityRouting(annotations.text)
  const sessions = splitSessionRouting(capability.text)
  return { files, terminal, annotations, capability, sessions, references: routedSessionReferences(sessions.block) }
}

const ATTACHMENT_PLACEHOLDERS = new Set(['[Page annotations]', '[Terminal selection]', '[Attached file]', '[Attached files]'])

/** Files can be large, so their contents mount only while the disclosure is open. */
function AttachedFile({ file }: { file: TextFileAttachment }) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  return (
    <details className="user-annotations user-file-attachment" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>
        <FileText size={11} aria-hidden="true" />
        {t('transcript.attachedFile', { name: file.name })}
      </summary>
      {open ? <pre>{file.text}</pre> : null}
    </details>
  )
}

function UserText({ text, onOpenSessionReference }: { text: string; onOpenSessionReference?(sessionId: string, harness: HarnessId): void }) {
  const { t } = useI18n()
  // Sent prompts can carry verbose model-facing context blocks. Keep both
  // attachments collapsed and capability routing hidden while preserving the
  // user's own message.
  const { files, terminal, annotations, capability, sessions, references } = useMemo(() => parseUserPrompt(text), [text])
  if (!sessions.block && !capability.block && !annotations.block && !terminal.block && !files.block) return <InlineText text={text} />
  return (
    <>
      {sessions.text && !ATTACHMENT_PLACEHOLDERS.has(sessions.text) ? <SessionReferenceText text={sessions.text} references={references} onOpen={onOpenSessionReference} /> : null}
      {files.files.map((file, index) => (
        <AttachedFile key={`${index}-${file.name}`} file={file} />
      ))}
      {annotations.block ? (
        <details className="user-annotations">
          <summary>{annotations.count > 0 ? t('transcript.pageAnnotations', { count: annotations.count }) : t('transcript.pageAnnotations.title')}</summary>
          <pre>{annotations.block}</pre>
        </details>
      ) : null}
      {terminal.selection ? (
        <details className="user-annotations user-terminal-context">
          <summary>{t('transcript.selectedTextFrom', { source: terminal.label ?? t('transcript.terminalSource') })}</summary>
          <pre>{terminal.selection}</pre>
        </details>
      ) : null}
    </>
  )
}

export const UserMessage = memo(function UserMessage({
  message,
  onOpenSessionReference,
  onFork,
}: {
  message: TranscriptMessage
  onOpenSessionReference?(sessionId: string, harness: HarnessId): void
  onFork?(request: ForkRequest): void
}) {
  const { t } = useI18n()
  const copyableText = message.parts
    .filter((part) => part.type === 'text')
    .map((part) => parseUserPrompt(part.text).sessions.text)
    .filter(Boolean)
    .join('\n')
  const promptText = messageText(message).trim()
  return (
    <article className="message message--user" data-turn-id={message.id}>
      <div className="user-bubble">
        {message.parts.map((part, index) =>
          part.type === 'text' ? (
            <UserText key={index} text={part.text} onOpenSessionReference={onOpenSessionReference} />
          ) : part.type === 'image' ? (
            <ImageAttachment key={`user-${index}`} part={part} />
          ) : null,
        )}
      </div>
      {message.steerState ? (
        <div className={`message__steer-state is-${message.steerState}`} role="status">
          {message.steerState === 'accepted' ? t('transcript.steer.accepted') : t('transcript.steer.read')}
        </div>
      ) : null}
      <MessageActions message={message} text={copyableText} onFork={onFork} forkEntryId={message.id} forkPrompt={promptText} stamp={message.timestamp} />
    </article>
  )
})

export const SteerReadMarker = memo(function SteerReadMarker({ message }: { message: TranscriptMessage }) {
  const { t } = useI18n()
  return (
    <div className="message message--steer-read" role="status">
      <span>{message.parts.flatMap((part) => (part.type === 'text' ? [transcriptText(part, t)] : [])).join('\n')}</span>
    </div>
  )
})

export const ActivityMessage = memo(function ActivityMessage({ message, harness = 'pi' }: { message: TranscriptMessage; harness?: HarnessId }) {
  const { t } = useI18n()
  const activityLabel = t('transcript.harnessMessage', { harness: HARNESS_SHORT_NAMES[harness] })
  const noticePart = message.role === 'system' && message.parts.length === 1 ? message.parts[0] : undefined
  const notice = noticePart?.type === 'text' && noticePart.notice ? transcriptText(noticePart, t) : null
  if (notice !== null)
    return (
      <div className="message message--activity" role="note">
        <div className="activity-line activity-line--note">
          <MarkdownText text={notice} />
        </div>
      </div>
    )

  // A report other than a compaction row is an error. A notice keeps its text, which renders as a neutral note.
  const sourceParts: MessagePart[] =
    isSystemReport(message) && !message.parts.some((part) => part.type === 'compaction')
      ? [
          { type: 'toolCall', id: message.id, name: activityLabel },
          { type: 'toolResult', name: activityLabel, text: messageText(message), isError: true },
        ]
      : message.parts
  const parts = sourceParts.flatMap((part, index) =>
    part.type === 'toolResult' && sourceParts[index - 1]?.type !== 'toolCall'
      ? [{ type: 'toolCall' as const, id: `${message.id}-${index}`, name: part.name ?? t('transcript.toolFallback') }, part]
      : [part],
  )
  const timeline = <WorkTimeline parts={parts} showReasoning showTools noticeMode={message.kind === 'notice'} />
  if (message.notice?.kind === 'branch-summary') {
    return (
      <div className="message message--activity" role="note">
        <details className="branch-summary">
          <summary>{t('transcript.branchSummary')}</summary>
          {timeline}
        </details>
      </div>
    )
  }
  // An article cannot take the note role, so a notice renders as a div, like the steer-read marker.
  return message.kind === 'notice' ? (
    <div className="message message--activity" role="note">
      {timeline}
    </div>
  ) : (
    <article className="message message--activity">{timeline}</article>
  )
})

export const AgentMessage = memo(function AgentMessage({ message, harness = 'pi' }: { message: TranscriptMessage; harness?: HarnessId }) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const contentId = useId()
  const text = messageText(message)
  const label = message.agentName ? t('transcript.agentMessage.named', { name: message.agentName }) : t('transcript.agentMessage')
  return (
    <article className={`message message--agent ${open ? 'is-open' : ''}`}>
      <button type="button" className="agent-message__summary" aria-expanded={open} aria-controls={contentId} aria-label={label} onClick={() => setOpen((value) => !value)}>
        <HarnessMark harness={harness} size={18} />
        <span className="agent-message__label">{t('transcript.agentMessage')}</span>
        {message.agentName ? <span className="agent-message__name">{message.agentName}</span> : null}
        {open ? <ChevronDown className="agent-message__chevron" size={13} /> : <ChevronRight className="agent-message__chevron" size={13} />}
      </button>
      {open ? (
        <div className="agent-message__content" id={contentId}>
          <MarkdownText text={boundText(text, 40_000, `\n${t('transcript.truncatedAgentMessage')}`)} />
          <MessageActions message={message} />
        </div>
      ) : null}
    </article>
  )
})

export const GoalMessage = memo(function GoalMessage({ message }: { message: TranscriptMessage }) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const contentId = useId()
  const text = messageText(message)
  return (
    <article className={`message message--goal ${open ? 'is-open' : ''}`}>
      <button type="button" className="goal-message__summary" aria-expanded={open} aria-controls={contentId} aria-label={t('transcript.goalSummary')} onClick={() => setOpen((value) => !value)}>
        <span className="goal-message__icon">
          <Target size={15} />
        </span>
        <span className="goal-message__label">{t('transcript.goalSummary')}</span>
        {open ? <ChevronDown className="goal-message__chevron" size={13} /> : <ChevronRight className="goal-message__chevron" size={13} />}
      </button>
      {open ? (
        <div className="goal-message__content" id={contentId}>
          <MarkdownText text={boundText(text, 40_000, `\n${t('transcript.truncatedGoalSummary')}`)} />
        </div>
      ) : null}
    </article>
  )
})
