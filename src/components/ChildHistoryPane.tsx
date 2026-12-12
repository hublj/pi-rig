import { useEffect, useMemo, useRef } from 'react'
import { LoaderCircle, X } from 'lucide-react'
import { ChildHistoryMessage } from '@/components/ChildHistoryMessage'
import { IconButton } from '@/components/ui'
import type { ChildHistoryState } from '@/hooks/useChildHistory'
import { useI18n } from '@/lib/i18n'
import type { HarnessId } from '@/types/api'
import type { ChildSession } from '@/types/subagents'

interface ChildStep { key: string; name: string; done: boolean }

/** Tool calls in order tell a reader how far the child has walked, without opening a message. */
function stepsOf(state: ChildHistoryState): ChildStep[] {
  const steps: ChildStep[] = []
  state.messages.forEach((message, messageIndex) => {
    message.parts.forEach((part, partIndex) => {
      if (part.type === 'toolCall') steps.push({ key: part.partId ?? `${message.id}-${messageIndex}-${partIndex}`, name: part.name, done: false })
      if (part.type === 'toolResult') {
        const open = [...steps].reverse().find((step) => !step.done && step.name === part.name)
        if (open) open.done = true
      }
    })
  })
  return steps
}

export default function ChildHistoryPane({ child, state, harness, onClose, onLoadEarlier, onRefresh, onLatest }: {
  child: ChildSession
  state: ChildHistoryState
  harness: HarnessId
  onClose(): void
  onLoadEarlier(): void
  onLatest(): void
  onRefresh(): void
}) {
  const { t } = useI18n()
  const scrollRef = useRef<HTMLDivElement>(null)
  const pinned = useRef(true)
  const steps = useMemo(() => stepsOf(state), [state])
  // The task block already shows the brief, so the echoed first user turn would
  // only repeat it above the reply.
  const taskText = (child.task ?? '').trim()
  const messages = useMemo(() => state.messages.filter((message) => !(message.role === 'user' && taskText
    && message.parts.length > 0
    && message.parts.every((part) => part.type === 'text' && part.text.trim() === taskText))), [state.messages, taskText])
  useEffect(() => {
    if (pinned.current && scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight
  }, [state.messages])
  return <aside className="child-history-pane" aria-label={t('children.history')}>
    <header><div><span>{t('children.history')}</span><h2>{child.title}</h2><p>{t(`sidebar.status.${child.status}`)} · {t('children.readOnly')}</p></div><IconButton label={t('children.close')} onClick={onClose}><X size={16} /></IconButton></header>
    {child.task ? <section className="child-history-task" tabIndex={0}><h3>{t('children.task')}</h3><p>{child.task}</p></section> : null}
    {steps.length ? <ol className="child-history-steps" aria-label={t('children.history')}>
      {steps.map((step, index) => <li key={step.key} className={step.done ? 'is-done' : 'is-live'}>
        <span className="child-history-steps__index">{String(index + 1).padStart(2, '0')}</span>
        <span className="child-history-steps__name">{step.name}</span>
        {step.done ? null : <LoaderCircle className="spin" size={11} />}
      </li>)}
    </ol> : null}
    <div className="child-history-scroll scroll-area" ref={scrollRef} onScroll={() => {
      const node = scrollRef.current
      if (node) pinned.current = node.scrollHeight - node.scrollTop - node.clientHeight < 40
    }}>
      {!state.following ? <button type="button" className="button child-history-latest" disabled={state.loading} onClick={() => { pinned.current = true; onLatest() }}>{t('children.latest')}</button> : null}
      {state.olderCursor ? <button type="button" className="button child-history-earlier" disabled={state.loading} onClick={() => { pinned.current = false; onLoadEarlier() }}>{t('children.earlier')}</button> : null}
      {state.error ? <div className="child-history-error" role="status"><p>{t('children.unavailable')}</p><p>{state.error}</p><button type="button" className="button" disabled={state.loading} onClick={onRefresh}>{t('children.retry')}</button></div> : null}
      {state.loading && !messages.length ? <p className="child-history-loading" role="status"><LoaderCircle className="spin" size={15} />{t('children.loading')}</p> : null}
      {!state.loading && !state.error && !messages.length ? <p className="child-history-empty">{t('children.empty')}</p> : null}
      {messages.map((message) => <ChildHistoryMessage key={message.id} message={message} harness={harness} />)}
      {state.truncated ? <p className="child-history-empty">{t('children.historyLimited')}</p> : null}
    </div>
  </aside>
}
