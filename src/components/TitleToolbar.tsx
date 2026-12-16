import {
  GitBranch,
  PanelLeft,
  PanelRight,
  Terminal,
} from 'lucide-react'
import type { ApplicationMenuName, BackgroundTask, ProjectRecord, WorkspaceView } from '@/types/api'
import type { ChildSession } from '@/types/subagents'
import { useI18n, type MessageKey } from '@/lib/i18n'
import { APP_SHORTCUT_KEYS } from '@/lib/app-shortcuts'
import { shortcutLabel } from '@/lib/platform-shortcuts'
import { BrowserGlobe, IconButton } from './ui'
import { BackgroundTasksButton, type SubagentHistoryContext } from './BackgroundTasks'
import { ProjectRunControl } from './ProjectRunControl'
import type { ProjectScriptKind } from '@/lib/project-scripts'
import type { MouseEvent } from 'react'

const viewTitles: Record<Exclude<WorkspaceView, 'session'>, MessageKey> = {
  projects: 'nav.projects', activity: 'nav.activity', scheduled: 'nav.scheduled', plugins: 'nav.capabilities', settings: 'nav.settings',
}

const windowsMenus: ReadonlyArray<{ name: ApplicationMenuName; label: MessageKey }> = [
  { name: 'file', label: 'toolbar.menuFile' },
  { name: 'edit', label: 'toolbar.menuEdit' },
  { name: 'view', label: 'toolbar.menuView' },
  { name: 'window', label: 'toolbar.menuWindow' },
  { name: 'help', label: 'toolbar.menuHelp' },
]

function openApplicationMenu(menu: ApplicationMenuName, event: MouseEvent<HTMLButtonElement>): void {
  const rect = event.currentTarget.getBoundingClientRect()
  void window.pirig?.app.popupMenu?.(menu, rect.left, rect.bottom).catch(() => undefined)
}

interface TitleToolbarProps {
  project?: ProjectRecord
  gitBranch?: string
  view: WorkspaceView
  /** Active harness product name; the session view's fallback title. */
  productName?: string
  sidebarOpen: boolean
  inspectorOpen: boolean
  terminalOpen: boolean
  onToggleSidebar(): void
  onToggleInspector(): void
  onToggleTerminal(): void
  onOpenBrowser(): void
  backgroundTasks?: BackgroundTask[]
  runningSubagents?: ChildSession[]
  subagentHistory?: SubagentHistoryContext
  onOpenSubagent?(child: ChildSession, trigger: HTMLButtonElement): void
  onStopSubagent?(child: ChildSession): Promise<boolean> | undefined
  onStopBackgroundTask?(id: string): Promise<boolean> | undefined
  onStopAllBackgroundTasks?(): Promise<void> | undefined
  activeProjectScriptKind?: ProjectScriptKind
  onRunProjectScript?(kind: ProjectScriptKind): Promise<void> | void
  onStopProjectScript?(): void
  onSaveProjectScripts?(scripts: { setup: string; run: string }): Promise<void>
  platform?: NodeJS.Platform
}

export function TitleToolbar({ project, gitBranch, view, productName = 'PiRig', sidebarOpen, inspectorOpen, terminalOpen, backgroundTasks, runningSubagents, subagentHistory, onOpenSubagent, onStopSubagent, onStopBackgroundTask, onStopAllBackgroundTasks, activeProjectScriptKind, onToggleSidebar, onToggleInspector, onToggleTerminal, onOpenBrowser, onRunProjectScript, onStopProjectScript, onSaveProjectScripts, platform = 'darwin' }: TitleToolbarProps) {
  const { t } = useI18n()
  const sidebarShortcut = shortcutLabel(platform, APP_SHORTCUT_KEYS['toggle-sidebar'])
  const terminalShortcut = shortcutLabel(platform, APP_SHORTCUT_KEYS['toggle-terminal'])
  const browserShortcut = shortcutLabel(platform, APP_SHORTCUT_KEYS['open-browser'])
  return (
    <header className="title-toolbar drag-region">
      {!sidebarOpen && platform === 'darwin' ? <div className="traffic-light-clearance traffic-light-clearance--toolbar" aria-hidden="true" /> : null}
      {platform === 'win32' ? <nav className="windows-app-menu" aria-label={t('toolbar.applicationMenu')}>
        {windowsMenus.map(({ name, label }) => <button key={name} type="button" className="windows-app-menu__button" onClick={(event) => openApplicationMenu(name, event)}>{t(label)}</button>)}
      </nav> : null}
      <div className="title-toolbar__nav no-drag">
        {!sidebarOpen ? <IconButton label={t('nav.showSidebarShortcut', { shortcut: sidebarShortcut })} onClick={onToggleSidebar}><PanelLeft size={16} /></IconButton> : null}
      </div>
      <div className="title-toolbar__identity">
        <strong>{project?.name ?? (view === 'session' ? productName : t(viewTitles[view]))}</strong>
        {(gitBranch ?? project?.gitBranch) && view === 'session' ? <span className="branch-pill"><GitBranch size={12} />{gitBranch ?? project?.gitBranch}</span> : null}
      </div>
      <div className="title-toolbar__actions no-drag">
        {backgroundTasks?.length || runningSubagents?.length ? <BackgroundTasksButton tasks={backgroundTasks ?? []} subagents={runningSubagents} subagentHistory={subagentHistory} onOpenSubagent={onOpenSubagent} onStopSubagent={onStopSubagent} onStop={onStopBackgroundTask ?? (() => undefined)} onStopAll={onStopAllBackgroundTasks ?? (() => undefined)} /> : null}
        {view === 'session' && project && onRunProjectScript && onStopProjectScript && onSaveProjectScripts
          ? <ProjectRunControl project={project} activeKind={activeProjectScriptKind} onRun={onRunProjectScript} onStop={onStopProjectScript} onSave={onSaveProjectScripts} />
          : null}
        {view === 'session' ? <IconButton className={terminalOpen ? 'is-active' : ''} label={t('toolbar.toggleTerminalShortcut', { shortcut: terminalShortcut })} onClick={onToggleTerminal}><Terminal size={17} /></IconButton> : null}
        {view === 'session' ? <IconButton label={t('toolbar.openBrowserShortcut', { shortcut: browserShortcut })} onClick={onOpenBrowser}><BrowserGlobe size={18} /></IconButton> : null}
        {view === 'session' ? <IconButton className={inspectorOpen ? 'is-active' : ''} label={t('toolbar.toggleInspector')} onClick={onToggleInspector}><PanelRight size={16} /></IconButton> : null}
        {view !== 'session' && sidebarOpen ? <IconButton label={t('nav.hideSidebarShortcut', { shortcut: sidebarShortcut })} onClick={onToggleSidebar}><PanelLeft size={16} /></IconButton> : null}
      </div>
    </header>
  )
}
