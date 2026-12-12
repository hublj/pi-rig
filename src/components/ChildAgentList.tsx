import { useState } from 'react'
import { Bot, ChevronDown, ChevronRight, LoaderCircle } from 'lucide-react'
import { ChildHistoryMessage } from '@/components/ChildHistoryMessage'
import { useChildHistory } from '@/hooks/useChildHistory'
import { useI18n } from '@/lib/i18n'
import type { PiRigApi } from '@/types/api'
import type { ChildSession } from '@/types/subagents'
import type { ChildRosterView } from './ChildSessionRows'

/**
 * Read-only history of one child agent, mounted only while its card is open so
 * a roster of finished agents costs nothing until someone looks inside.
 */
function ChildAgentHistory({ api, parentFile, child }: { api: PiRigApi['subagents']; parentFile: string; child: ChildSession }) {
  const { t } = useI18n()
  const history = useChildHistory(api, parentFile, child.id)
  const { state } = history
  return <div className="child-agent__body">
    {child.task ? <section className="child-agent__task"><h4>{t('children.task')}</h4><p>{child.task}</p></section> : null}
    {state.error ? <div className="child-agent__error" role="status"><p>{t('children.unavailable')}</p><button type="button" className="button button--compact" disabled={state.loading} onClick={history.refresh}>{t('children.retry')}</button></div> : null}
    {state.loading && !state.messages.length ? <p className="child-agent__loading" role="status"><LoaderCircle className="spin" size={14} />{t('children.loading')}</p> : null}
    {!state.loading && !state.error && !state.messages.length ? <p className="child-agent__empty">{t('children.empty')}</p> : null}
    {state.olderCursor ? <button type="button" className="button button--compact" disabled={state.loading} onClick={history.loadEarlier}>{t('children.earlier')}</button> : null}
    {state.messages.map((message) => <ChildHistoryMessage key={message.id} message={message} />)}
    {state.truncated ? <p className="child-agent__empty">{t('children.historyLimited')}</p> : null}
  </div>
}

function ChildAgentCard({ api, parentFile, child }: { api: PiRigApi['subagents']; parentFile: string; child: ChildSession }) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  return <li className={`child-agent is-${child.status}`}>
    <button type="button" className="child-agent__head" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
      {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
      <span className="child-agent__status" aria-hidden="true" />
      <span className="child-agent__icon"><Bot size={14} /></span>
      <span className="child-agent__title">{child.title}</span>
      <span className="child-agent__state">{t(`sidebar.status.${child.status}`)}</span>
      <span className="child-agent__badge">{t('children.readOnly')}</span>
    </button>
    {child.status === 'running' ? <span className="child-agent__progress" aria-hidden="true" /> : null}
    {open ? <ChildAgentHistory api={api} parentFile={parentFile} child={child} /> : null}
  </li>
}

/**
 * Child agents belong to the turn that spawned them, not to the session list:
 * they have no composer, so their cards live inside the conversation beside the
 * work that dispatched them.
 */
export function ChildAgentList({ roster, api }: { roster?: ChildRosterView; api: PiRigApi['subagents'] | undefined }) {
  const { t } = useI18n()
  if (roster?.kind !== 'ready' || !roster.children.length || !api) return null
  return <section className="child-agents" aria-label={t('children.roster')}>
    <header className="child-agents__head">
      <span>{t('children.roster')}</span>
      <strong>{roster.children.length}</strong>
    </header>
    <ol className="child-agents__list">
      {roster.children.map((child) => <ChildAgentCard key={child.id} api={api} parentFile={roster.parentFile} child={child} />)}
    </ol>
    {roster.truncated ? <p className="child-agents__note">{t('children.rosterLimited')}</p> : null}
  </section>
}
