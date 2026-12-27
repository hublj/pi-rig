import type { PreviewLocationStore } from '@/hooks/useBrowserPreviewState'
import { memo } from 'react'
import { PanelRightClose } from 'lucide-react'
import type { BrowserAnnotationsApi } from '@/hooks/useBrowserAnnotations'
import type { StampedPointerEvent } from '@/hooks/useAgentBrowserTabs'
import { useI18n, type MessageKey } from '@/lib/i18n'
import { summarizeAgentTodos } from '@/lib/agent-todos'
import type { PiRigApi, AgentBrowserTabRecord, AgentTodoPhase, AutomationScheduleRecord, GitStatus, InspectorTab, ProjectRecord, RuntimeInfo, TranscriptMessage } from '@/types/api'
import type { AgentSlotRect } from './AgentBrowserLayer'
import { BrowserPanel } from './inspector/BrowserPanel'
import { ChangesPanel } from './inspector/ChangesPanel'
import { FilesPanel } from './inspector/FilesPanel'
import { GalleryPanel } from './inspector/GalleryPanel'
import { SummaryPanel } from './inspector/SummaryPanel'
import { TasksPanel } from './inspector/TasksPanel'
import { IconButton, useFocusTrap } from './ui'

export interface InspectorProps {
  platform?: NodeJS.Platform
  activeTab: InspectorTab
  onTabChange(tab: InspectorTab): void
  onClose(): void
  /** Active harness agent name ("Pi Agent" / "OMP"). */
  agentName?: string
  /** Short harness name for working copy ("Pi" / "OMP"). */
  shortName?: string
  project?: ProjectRecord
  cwd?: string
  runtime?: RuntimeInfo | null
  /** Latest task list, passed outside runtime so the tab badge stays current when another tab is open. */
  todos?: AgentTodoPhase[]
  messages: TranscriptMessage[]
  /** Changes when the active session changes so per-session panels reset their view. */
  workspaceKey?: string
  git: GitStatus
  automations: AutomationScheduleRecord[]
  onOpenAutomation(id: string): void
  previewLocation?: PreviewLocationStore
  browserHome: string
  browserNavigationRequest?: { id: number; url: string }
  onBrowserNavigationRequestHandled?(id: number): void
  browserAnnotations: BrowserAnnotationsApi
  agentBrowserTabs: AgentBrowserTabRecord[]
  activeAgentTabId: string | null
  agentPreviewSelected: boolean
  onSelectAgentTab(tabId: string): void
  onCloseAgentTab(tabId: string): void
  onShowBrowserPreview(): void
  onAgentSlotRect(rect: AgentSlotRect | null): void
  agentSessionKey?: string
  onPreviewContext(webContentsId: number | null, sessionFile: string | null): void
  previewPointerEvent: StampedPointerEvent | null
  onNavigateAgentTab: (...args: Parameters<PiRigApi['browser']['navigateTab']>) => void
  onRefreshGit(): Promise<void> | void
  onOpenExternal(url: string): void
  onRevealPath(path: string): void
  onGrantProject(): Promise<void> | void
  overlay?: boolean
}

const tabs: Array<{ id: InspectorTab; label: MessageKey }> = [{ id: 'summary', label: 'inspector.tab.summary' }, { id: 'tasks', label: 'inspector.tab.tasks' }, { id: 'changes', label: 'inspector.tab.changes' }, { id: 'browser', label: 'inspector.tab.browser' }, { id: 'files', label: 'inspector.tab.files' }, { id: 'images', label: 'inspector.tab.images' }]

/** Memoized so streaming transcript updates (which this component no longer consumes outside the Summary tab) do not re-render the inspector shell. */
export const Inspector = memo(function Inspector({ activeTab, onTabChange, onClose, agentName, shortName, project, cwd, runtime, todos, messages, workspaceKey, git, automations, onOpenAutomation, previewLocation, browserHome, browserNavigationRequest, onBrowserNavigationRequestHandled, browserAnnotations, agentBrowserTabs, activeAgentTabId, agentPreviewSelected, onSelectAgentTab, onCloseAgentTab, onShowBrowserPreview, onAgentSlotRect, agentSessionKey, onPreviewContext, previewPointerEvent, onNavigateAgentTab, onRefreshGit, onOpenExternal, onRevealPath, onGrantProject, overlay = false, platform = 'darwin' }: InspectorProps) {
  const { t } = useI18n()
  const inspectorRef = useFocusTrap<HTMLElement>(overlay, onClose)
  const todoSummary = summarizeAgentTodos(todos)
  const moveTab = (current: number, key: string) => {
    let next = current
    if (key === 'ArrowRight') next = (current + 1) % tabs.length
    else if (key === 'ArrowLeft') next = (current - 1 + tabs.length) % tabs.length
    else if (key === 'Home') next = 0
    else if (key === 'End') next = tabs.length - 1
    else return
    const tab = tabs[next]
    onTabChange(tab.id)
    requestAnimationFrame(() => document.getElementById(`inspector-tab-${tab.id}`)?.focus())
  }
  return <aside ref={inspectorRef} className="inspector" aria-label={t('inspector.aria')} tabIndex={overlay ? -1 : undefined}>
    <div className="inspector__tabs" role="tablist" aria-label={t('inspector.views')}>
      {tabs.map((tab, index) => <button id={`inspector-tab-${tab.id}`} type="button" role="tab" aria-selected={activeTab === tab.id} aria-controls={`inspector-panel-${tab.id}`} tabIndex={activeTab === tab.id ? 0 : -1} className={activeTab === tab.id ? 'is-active' : ''} key={tab.id} onKeyDown={(event) => { if (['ArrowRight','ArrowLeft','Home','End'].includes(event.key)) { event.preventDefault(); moveTab(index, event.key) } }} onClick={() => onTabChange(tab.id)}>{t(tab.label)}{tab.id === 'changes' && git.files.length ? <span>{git.files.length}</span> : null}{tab.id === 'tasks' && todoSummary.total ? <span>{todoSummary.completed}/{todoSummary.total}</span> : null}</button>)}
      <span className="inspector__tab-spacer"/>
      <IconButton label={t('inspector.close')} onClick={onClose}><PanelRightClose size={15}/></IconButton>
    </div>
    <div id={`inspector-panel-${activeTab}`} className="inspector__body" role="tabpanel" aria-labelledby={`inspector-tab-${activeTab}`} tabIndex={0}>
      {activeTab === 'summary' ? <SummaryPanel agentName={agentName} shortName={shortName} project={project} runtime={runtime} messages={messages} git={git} automations={automations} onOpenAutomation={onOpenAutomation}/> : null}
      {activeTab === 'tasks' ? <TasksPanel todos={todos} shortName={shortName}/> : null}
      {activeTab === 'changes' ? <ChangesPanel key={cwd ?? 'no-workspace'} cwd={cwd} git={git} readOnly={project?.readOnly === true} onGrantProject={onGrantProject} onRefreshGit={onRefreshGit}/> : null}
      {activeTab === 'browser' ? <BrowserPanel previewLocation={previewLocation} platform={platform} home={browserHome} navigationRequest={browserNavigationRequest} onNavigationRequestHandled={onBrowserNavigationRequestHandled} onOpenExternal={onOpenExternal} annotations={browserAnnotations} agentTabs={agentBrowserTabs} activeAgentTabId={activeAgentTabId} previewSelected={agentPreviewSelected} onSelectAgentTab={onSelectAgentTab} onCloseAgentTab={onCloseAgentTab} onShowPreview={onShowBrowserPreview} onAgentSlotRect={onAgentSlotRect} agentSessionKey={agentSessionKey} onPreviewContext={onPreviewContext} previewPointerEvent={previewPointerEvent} onNavigateAgentTab={onNavigateAgentTab}/> : null}
      {activeTab === 'files' ? <FilesPanel project={project} git={git} onReveal={onRevealPath}/> : null}
      {activeTab === 'images' ? <GalleryPanel key={workspaceKey ?? cwd ?? 'images'} messages={messages} onRevealPath={onRevealPath}/> : null}
    </div>
  </aside>
})
