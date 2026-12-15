import { ArrowDown, LoaderCircle } from 'lucide-react'
import { Fragment, type MouseEvent as ReactMouseEvent, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { coalesceAssistantTurns } from '@/lib/assistant-turns'
import { type ForkRequest, nextUserEntryId, previousUserPrompt } from '@/lib/fork-targets'
import { HARNESS_SHORT_NAMES } from '@/lib/harness'
import { useI18n } from '@/lib/i18n'
import { speakMessage } from '@/lib/tts-speak'
import type { HarnessId, TranscriptMessage } from '@/types/api'
import { ErrorBoundary } from './ErrorBoundary'
import { HarnessMark } from './HarnessMark'
import { MarkdownText } from './MarkdownText'
import { TranscriptActionsProvider } from './transcript/actions'
import { MessageContextMenu, type MessageMenuRequest } from './transcript/MessageContextMenu'
import { ActivityMessage, AgentMessage, AssistantMessage, GoalMessage, SteerReadMarker, UserMessage } from './transcript/messages'
import { useTranscriptScroll } from './transcript/scroll'
import { TurnRail } from './transcript/TurnRail'
import { LiveElapsed, ThinkingDots, WorkDisclosure } from './transcript/timeline'

export { coalesceAssistantTurns } from '@/lib/assistant-turns'

interface TranscriptProps {
  messages: TranscriptMessage[]
  /** Active harness; brands the assistant marks and working copy. */
  harness?: HarnessId
  loading?: boolean
  active?: boolean
  showReasoning?: boolean
  showTools?: boolean
  onSuggestion(prompt: string): void
  suggestionsDisabled?: boolean
  /** Reserve room for bottom-docked changes and queued-message affordances. */
  bottomDockHasChanges?: boolean
  queuedMessageCount?: number
  onOpenSessionReference?(sessionId: string, harness: HarnessId): void
  /** Native fork actions (edit, rewind, regenerate, branch) for a saved session. */
  onFork?(request: ForkRequest): void
  /** Conversation-scoped extras that belong inside the scroll view, after the messages. */
  trailing?: ReactNode
  /** Per-message extras, keyed by message id: child agents stay in the turn that spawned them. */
  childCards?: Map<string, ReactNode>
  /** Open a web link in the in-app browser instead of the OS browser. */
  onOpenLink?(url: string): void
  /** Open an authorized local file from a path or local Markdown link. */
  onOpenPath?(path: string): void
  /** Read each reply aloud once it finishes streaming; off by default. */
  autoRead?: boolean
}

function ActiveAssistantMessage({ message, harness, showReasoning, showTools }: { message: TranscriptMessage; harness: HarnessId; showReasoning: boolean; showTools: boolean }) {
  const { t } = useI18n()
  const visibleActivity = message.parts.some(
    (part) => (part.type === 'thinking' && showReasoning) || ((part.type === 'toolCall' || part.type === 'toolResult') && showTools) || part.type === 'agentMessage',
  )
  const hasNarrative = message.parts.some((part) => part.type === 'text' || part.type === 'image')
  return (
    <article className="message message--assistant">
      <div className="assistant-mark">
        <HarnessMark harness={harness} />
      </div>
      <div className={`message__content${hasNarrative ? ' has-narrative' : ''}`}>
        {visibleActivity ? (
          <WorkDisclosure message={message} parts={message.parts} showReasoning={showReasoning} showTools={showTools} running />
        ) : (
          <>
            {message.parts.map((part, index) => (part.type === 'text' ? <MarkdownText key={index} text={part.text} streaming={Boolean(message.streaming)} /> : null))}
            <div className="streaming-state" aria-live="polite">
              <ThinkingDots /> {t('transcript.isWorking', { harness: HARNESS_SHORT_NAMES[harness] })} <LiveElapsed since={message.startedAt ?? message.timestamp} />
            </div>
          </>
        )}
      </div>
    </article>
  )
}

/** Message text without the trailing copy/quote row, for the context menu. */
function menuTextFor(messageElement: HTMLElement): string {
  const source = messageElement.querySelector<HTMLElement>('.user-bubble') ?? messageElement.querySelector<HTMLElement>('.message__content') ?? messageElement
  const clone = source.cloneNode(true) as HTMLElement
  for (const extra of clone.querySelectorAll('.message-meta, .message-actions')) extra.remove()
  return clone.innerText.trim()
}

export function Transcript({
  messages,
  harness = 'pi',
  loading,
  active = false,
  showReasoning = true,
  showTools = true,
  onSuggestion,
  suggestionsDisabled,
  bottomDockHasChanges = false,
  queuedMessageCount = 0,
  onOpenSessionReference,
  onFork,
  trailing,
  childCards,
  onOpenLink,
  onOpenPath,
  autoRead = false,
}: TranscriptProps) {
  const { t } = useI18n()
  const streamingIdsRef = useRef<Set<string>>(new Set())
  const spokenIdsRef = useRef<Set<string>>(new Set())
  // Speaking is tied to the streaming→finished edge, never to "the last reply
  // in view": opening an old session must stay silent.
  useEffect(() => {
    const nowStreaming = new Set(messages.filter((message) => message.streaming).map((message) => message.id))
    const finished = [...streamingIdsRef.current].filter((id) => !nowStreaming.has(id))
    streamingIdsRef.current = nowStreaming
    if (!autoRead || finished.length === 0) return
    const reply = [...messages].reverse().find((message) => (message.role === 'assistant' || message.role === 'agent') && !message.streaming && finished.includes(message.id))
    if (!reply || spokenIdsRef.current.has(reply.id)) return
    spokenIdsRef.current.add(reply.id)
    void speakMessage(reply).catch(() => undefined)
  }, [messages, autoRead])
  const groupedMessages = useMemo(() => coalesceAssistantTurns(messages), [messages])
  const { announcement, atBottom, hiddenCount, scrollRef, scrollToBottom, showEarlier, updatePinnedState, visibleMessages } = useTranscriptScroll(groupedMessages, HARNESS_SHORT_NAMES[harness])
  const activeAssistantId = useMemo(() => (active && groupedMessages.at(-1)?.role === 'assistant' ? groupedMessages.at(-1)?.id : undefined), [active, groupedMessages])
  const [messageMenu, setMessageMenu] = useState<MessageMenuRequest | null>(null)
  const closeMessageMenu = useCallback(() => setMessageMenu(null), [])

  // Right-clicking a message opens a small localized menu. Images and editable
  // fields keep Electron's native menu, which already handles clipboard roles.
  const openMessageMenu = (event: ReactMouseEvent<HTMLDivElement>): void => {
    const target = event.target
    if (!(target instanceof HTMLElement) || target.closest('img, input, textarea')) return
    const messageElement = target.closest<HTMLElement>('.message')
    if (!messageElement) return
    const selection = window.getSelection()
    const selected = selection && !selection.isCollapsed && selection.anchorNode && messageElement.contains(selection.anchorNode) ? selection.toString().trim() : ''
    const content = messageElement.querySelector<HTMLElement>('.user-bubble') ?? messageElement.querySelector<HTMLElement>('.message__content') ?? messageElement
    const text = selected || menuTextFor(messageElement)
    if (!text) return
    event.preventDefault()
    setMessageMenu({ x: event.clientX, y: event.clientY, text, content })
  }
  const transcriptClasses = ['transcript', 'scroll-area', bottomDockHasChanges ? 'has-docked-changes' : '', queuedMessageCount > 0 ? 'has-queued-messages' : ''].filter(Boolean).join(' ')

  const transcriptActions = useMemo(() => ({ openLink: onOpenLink, openPath: onOpenPath }), [onOpenLink, onOpenPath])

  return (
    <TranscriptActionsProvider value={transcriptActions}>
      <div ref={scrollRef} className={transcriptClasses} aria-busy={loading} onScroll={updatePinnedState} onContextMenu={openMessageMenu}>
        <div className="sr-only" role="status" aria-live="polite">
          {announcement}
        </div>
        <div className="transcript__inner">
          {loading ? (
            <div className="transcript-loading">
              <LoaderCircle className="spin" size={16} /> {t('transcript.loadingSession')}
            </div>
          ) : null}
          {!loading && messages.length === 0 ? (
            <div className="session-welcome">
              <HarnessMark harness={harness} size={34} />
              <h1>{t('transcript.welcome.title')}</h1>
              <p>{t('transcript.welcome.description', { harness: HARNESS_SHORT_NAMES[harness] })}</p>
              <div className="prompt-suggestions">
                <button type="button" disabled={suggestionsDisabled} onClick={() => onSuggestion(t('transcript.suggestion.summarize'))}>
                  {t('transcript.suggestion.summarize')}
                </button>
                <button type="button" disabled={suggestionsDisabled} onClick={() => onSuggestion(t('transcript.suggestion.nextTask'))}>
                  {t('transcript.suggestion.nextTask')}
                </button>
                <button type="button" disabled={suggestionsDisabled} onClick={() => onSuggestion(t('transcript.suggestion.tests'))}>
                  {t('transcript.suggestion.tests')}
                </button>
              </div>
            </div>
          ) : null}
          {hiddenCount > 0 ? (
            <button type="button" className="transcript__show-earlier" onClick={showEarlier}>
              {t('transcript.showEarlier', { count: Math.min(250, hiddenCount) })}
            </button>
          ) : null}
          {visibleMessages.map((message, index) => {
            const reply = message.role === 'assistant' ? { forkPoint: previousUserPrompt(visibleMessages, index), branchPoint: nextUserEntryId(visibleMessages, index) } : undefined
            return (
              <Fragment key={message.id}>
                <ErrorBoundary
                  fallback={
                    <div className="message message--render-failure" role="note">
                      {t('transcript.renderFailure')}
                    </div>
                  }
                >
                  {message.kind === 'steer-read-marker' ? (
                    <SteerReadMarker message={message} />
                  ) : message.role === 'user' ? (
                    <UserMessage message={message} onOpenSessionReference={onOpenSessionReference} onFork={onFork} />
                  ) : message.role === 'assistant' ? (
                    message.streaming || message.id === activeAssistantId ? (
                      <ActiveAssistantMessage message={message} harness={harness} showReasoning={showReasoning} showTools={showTools} />
                    ) : (
                      <AssistantMessage
                        message={message}
                        harness={harness}
                        showReasoning={showReasoning}
                        showTools={showTools}
                        onFork={onFork}
                        forkEntryId={reply?.forkPoint?.entryId}
                        forkPrompt={reply?.forkPoint?.prompt}
                        branchEntryId={reply?.branchPoint}
                      />
                    )
                  ) : message.role === 'agent' ? (
                    <AgentMessage message={message} harness={harness} />
                  ) : message.role === 'goal' ? (
                    <GoalMessage message={message} />
                  ) : message.role === 'tool' || message.role === 'system' ? (
                    <ActivityMessage message={message} harness={harness} />
                  ) : (
                    <div className={`message message--${message.role}`}>{message.parts.map((part, partIndex) => (part.type === 'text' ? <span key={partIndex}>{part.text}</span> : null))}</div>
                  )}
                </ErrorBoundary>
                {childCards?.get(message.id)}
              </Fragment>
            )
          })}
          {active && !activeAssistantId ? (
            <article className="message message--assistant transcript-active-placeholder" aria-live="polite">
              <div className="assistant-mark">
                <HarnessMark harness={harness} />
              </div>
              <div className="streaming-state">
                <ThinkingDots /> {t('transcript.isWorking', { harness: HARNESS_SHORT_NAMES[harness] })}
              </div>
            </article>
          ) : null}
          {trailing}
          <div />
        </div>
      </div>
      <TurnRail scrollRef={scrollRef} messages={visibleMessages} />
      {messageMenu ? <MessageContextMenu menu={messageMenu} onClose={closeMessageMenu} /> : null}
      {!atBottom ? (
        <button type="button" className="transcript__to-bottom" aria-label={t('transcript.scrollToBottom')} title={t('transcript.scrollToBottom')} onClick={scrollToBottom}>
          <ArrowDown size={16} aria-hidden="true" />
        </button>
      ) : null}
    </TranscriptActionsProvider>
  )
}
