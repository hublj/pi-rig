import { useTerminalSessions } from '@/hooks/useTerminalSessions'
import { useProjectScriptRuns } from '@/hooks/useProjectScriptRuns'
import { useAutomations } from '@/hooks/useAutomations'
import { useBackgroundTasks } from '@/hooks/useBackgroundTasks'
import { TerminalDrawerStack } from '@/components/TerminalDrawerStack'
import { composerDraftScope } from '@/lib/composer-draft'
import { compactPromptFor } from '@/lib/prompt-commands'
import { stopPiSubagent } from '@/lib/subagent-stop'
import { useCheckoutCatalog } from '@/hooks/useCheckoutCatalog'
import { useGitStatus } from '@/hooks/useGitStatus'
import { useSessionAttention } from '@/hooks/useSessionAttention'
import { useBrowserPreviewState } from '@/hooks/useBrowserPreviewState'
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Sidebar } from '@/components/Sidebar'
import { TitleToolbar } from '@/components/TitleToolbar'
import { ChangesCard } from '@/components/ChangesCard'
import { Composer } from '@/components/Composer'
import { ResizeHandle } from '@/components/ResizeHandle'
import { NoHarnessPrompt } from '@/components/NoHarnessPrompt'
import { createAppKeydownHandler } from '@/lib/app-shortcuts'
import { detectRendererPlatform } from '@/lib/platform-shortcuts'
import { errorMessage } from '@/lib/errors'
import { playCompletionChime } from '@/lib/completion-chime'
import { LoadingPanel, VIEW_LOADING_KEYS } from '@/app/loading'
import { I18nProvider, useLocaleTranslator } from '@/lib/i18n'
import { openExternalUrl, openLocalPath, revealPath } from '@/lib/desktop-actions'
import { createSingleFlightAdmission, findProjectForSession, workspaceCwd } from '@/lib/workspace'
import { activeProjectScriptKind } from '@/lib/project-scripts'
import type * as DemoWorkspaceData from '@/lib/demo-workspace'
import { HARNESS_PROVIDER_DOCS, HARNESS_AGENT_NAMES, HARNESS_PRODUCT_NAMES, HARNESS_SHORT_NAMES } from '@/lib/harness'
import { AgentBrowserLayer, type AgentSlotRect } from '@/components/AgentBrowserLayer'
import { useAgentBrowserTabs } from '@/hooks/useAgentBrowserTabs'
import { useAgentEvents, type TurnCompletionNotice } from '@/hooks/useAgentEvents'
import { useAppSettings } from '@/hooks/useAppSettings'
import { useCustomSkin } from '@/hooks/useCustomSkin'
import { useAppUpdates } from '@/hooks/useAppUpdates'
import { useBootstrap } from '@/hooks/useBootstrap'
import { useBrowserAnnotations } from '@/hooks/useBrowserAnnotations'
import { ConversationDock, SessionWorkspace } from '@/components/SessionWorkspace'
import { ChildAgentList } from '@/components/ChildAgentList'
import { FleetGrips } from '@/components/FleetGrips'
import { useChildWorkspace } from '@/hooks/useChildWorkspace'
import { useChildFleet } from '@/hooks/useChildFleet'
import { useSubagentCounts } from '@/hooks/useSubagentCounts'
import { useExtensionUi } from '@/hooks/useExtensionUi'
import { useHarnessRefresh } from '@/hooks/useHarnessRefresh'
import { useRuntimePrewarm } from '@/hooks/useRuntimePrewarm'
import { INSPECTOR_DEFAULT, INSPECTOR_MIN, TERMINAL_DEFAULT, TERMINAL_MIN, usePanelLayout } from '@/hooks/usePanelLayout'
import { usePluginSkills } from '@/hooks/usePluginSkills'
import { useProviderCatalog } from '@/hooks/useProviderCatalog'
import { useSidebarActions } from '@/hooks/useSidebarActions'
import { useStableCallback } from '@/hooks/useStableCallback'
import { useToast } from '@/hooks/useToast'
import { useAutoCompaction } from '@/hooks/useAutoCompaction'
import { useWorkspaceActions } from '@/hooks/useWorkspaceActions'
import { useWorkspaceRuntime } from '@/hooks/useWorkspaceRuntime'
import { PREVIEW_TAB_ID, HARNESS_IDS, type CheckoutAction, type HarnessId, type RuntimeInfo, type PiRigApi, type AgentModelDescriptor, type AgentProviderDescriptor, type ProjectRecord, type QueuedPrompt, type ScheduleTiming, type SessionRecord, type TranscriptMessage, type WorkspaceView, type ChildSession } from '@/types/api'

const DemoApp = lazy(() => import('@/app/DemoApp'))
const Transcript = lazy(() => import('@/components/Transcript').then((module) => ({ default: module.Transcript })))
const Inspector = lazy(() => import('@/components/Inspector').then((module) => ({ default: module.Inspector })))
const CommandPalette = lazy(() => import('@/components/CommandPalette').then((module) => ({ default: module.CommandPalette })))
const ExtensionUiModal = lazy(() => import('@/components/ExtensionUiModal').then((module) => ({ default: module.ExtensionUiModal })))
const ProviderAuthModal = lazy(() => import('@/components/ProviderAuthModal').then((module) => ({ default: module.ProviderAuthModal })))
const SettingsPage = lazy(() => import('@/pages/SettingsPage').then((module) => ({ default: module.SettingsPage })))
const ProjectsPage = lazy(() => import('@/pages/ProjectsPage').then((module) => ({ default: module.ProjectsPage })))
const ActivityPage = lazy(() => import('@/pages/ActivityPage').then((module) => ({ default: module.ActivityPage })))
const ScheduledPage = lazy(() => import('@/pages/ScheduledPage').then((module) => ({ default: module.ScheduledPage })))
const PluginsPage = lazy(() => import('@/pages/PluginsPage').then((module) => ({ default: module.PluginsPage })))

const hasBridge = () => typeof window !== 'undefined' && typeof window.pirig !== 'undefined'
// Stable fallback identities keep memoized children from re-rendering while the catalog loads.
const EMPTY_MODELS: AgentModelDescriptor[] = []
const EMPTY_PROVIDERS: AgentProviderDescriptor[] = []
// Stable identity for the Inspector while the Summary tab is inactive: the
// streaming transcript array must not reach the memoized inspector subtree.
const EMPTY_MESSAGES: TranscriptMessage[] = []
export default function App() {
  const bridge = hasBridge() ? window.pirig ?? null : null
  return bridge ? <WorkspaceApp bridge={bridge} /> : <Suspense fallback={<LoadingPanel label="app.loading.conversation" />}><DemoApp /></Suspense>
}

export function WorkspaceApp({ bridge, demo }: { bridge: PiRigApi | null; demo?: typeof DemoWorkspaceData }) {
  const initialProject = demo?.SAMPLE_PROJECTS[0]
  const initialSession = demo?.SAMPLE_SESSIONS[0]
  const [projects, setProjects] = useState<ProjectRecord[]>(() => demo?.SAMPLE_PROJECTS ?? [])
  const [sessions, setSessions] = useState<SessionRecord[]>(() => demo?.SAMPLE_SESSIONS ?? [])
  const { clearedAttention, clearedActivity, clearSessionAttention, clearActivity } = useSessionAttention({ setSessions })
  const [view, setView] = useState<WorkspaceView>('session')
  const [settingsSectionRequest, setSettingsSectionRequest] = useState<{ section: 'general' | 'agent'; id: number }>({ section: 'general', id: 0 })
  const [noHarnessPromptDismissed, setNoHarnessPromptDismissed] = useState(false)
  const [browserNavigationRequest, setBrowserNavigationRequest] = useState<{ id: number; url: string }>()
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const { toast, setToast } = useToast()
  const [changesCardDismissed, setChangesCardDismissed] = useState(false)
  const submissionAdmissionRef = useRef(createSingleFlightAdmission())
  const queuedFlushRef = useRef(false)
  const demoTimerRef = useRef<number[]>([])
  const reportError = useCallback((error: unknown) => {
    setToast(errorMessage(error))
  }, [])
  // The shell handlers answer with false instead of rejecting, so the refusal
  // reaches the user as a toast rather than disappearing into a dropped result.
  const openExternal = useCallback((url: string) => {
    if (!bridge) return
    void openExternalUrl(bridge.app, url).then((failure) => { if (failure) setToast(failure) })
  }, [bridge])
  const revealInFileManager = useCallback((path: string) => {
    if (!bridge) return
    void revealPath(bridge.app, path).then((failure) => { if (failure) setToast(failure) })
  }, [bridge])
  const openLocalFile = useCallback((path: string) => {
    if (!bridge) return
    void openLocalPath(bridge.app, path).then((failure) => { if (failure) setToast(failure) })
  }, [bridge])
  const settingsState = useAppSettings({ bridge, reportError })
  const customSkin = useCustomSkin({
    bridge,
    path: settingsState.settings.customSkinPath,
    theme: settingsState.settings.theme,
    reportError,
  })
  const chooseCustomSkin = useCallback(async () => {
    if (!bridge) {
      reportError(new Error('Custom skin is only available in the desktop app.'))
      return
    }
    try {
      const chosen = await bridge.settings.chooseCustomSkin()
      if (!chosen) return
      await settingsState.updateSettings({ customSkinPath: chosen.path })
    } catch (error) {
      reportError(error)
    }
  }, [bridge, reportError, settingsState.updateSettings])
  const browserPreview = useBrowserPreviewState(settingsState.settings.browserHome)
  const { t } = useLocaleTranslator(settingsState.settings.locale)
  const notifyTurnComplete = useStableCallback(({ sessionFile, visible }: TurnCompletionNotice) => {
    const notifications = bridge?.notifications
    if (!notifications) return
    void notifications.turnComplete({
      sessionFile,
      title: t('notifications.turnComplete.title'),
      body: t('notifications.turnComplete.body'),
      visible,
    }).then((result) => {
      if (result?.alert) playCompletionChime()
    }).catch(() => undefined)
  })
  const appUpdates = useAppUpdates(bridge, reportError, settingsState.settings.locale)
  const activeHarness = settingsState.settings.activeHarness
  const { schedules, setSchedules, scheduleError, setScheduleError, scheduleFocusId, setScheduleFocusId, refreshSchedules } = useAutomations({ bridge, harness: activeHarness, initialSchedules: demo?.SAMPLE_SCHEDULES ?? [], reportError })
  const selectHarness = useCallback((harness: HarnessId) => {
    void settingsState.updateSettings({ activeHarness: harness })
  }, [settingsState.updateSettings])
  const browserAnnotations = useBrowserAnnotations()
  const runtimeSnapshotObserverRef = useRef<((snapshot: RuntimeInfo) => void) | undefined>(undefined)
  const workspace = useWorkspaceRuntime({
    bridge, harness: activeHarness, initialProject, initialSession, sessions,
    initialMessages: demo?.SAMPLE_TRANSCRIPT ?? [], reportError,
    onRuntimeSnapshot: (snapshot) => runtimeSnapshotObserverRef.current?.(snapshot),
  })
  const syncProviderRuntime = useCallback(async (runtimeId: string) => {
    if (!bridge) return
    const generation = workspace.workspaceRef.current.generation
    const next = (await bridge.agent.list()).find((candidate) => candidate.runtimeId === runtimeId)
    if (next && workspace.workspaceRef.current.generation === generation) workspace.attachRuntime(next, generation)
  }, [bridge, workspace.attachRuntime, workspace.workspaceRef])
  const rememberSelectedModel = useCallback((modelKey: string) => {
    void settingsState.updateSettings({
      lastSelectedModels: { ...settingsState.settings.lastSelectedModels, [activeHarness]: modelKey },
    })
  }, [activeHarness, settingsState.settings.lastSelectedModels, settingsState.updateSettings])
  const rememberMainModel = useCallback((modelKey: string) => {
    void settingsState.updateSettings({
      modelRouting: {
        ...settingsState.settings.modelRouting,
        [activeHarness]: { ...settingsState.settings.modelRouting[activeHarness], main: modelKey },
      },
    })
  }, [activeHarness, settingsState.settings.modelRouting, settingsState.updateSettings])
  const activeSession = useMemo(() => sessions.find((session) => session.id === workspace.activeSessionId), [sessions, workspace.activeSessionId])
  const subagentCounts = useSubagentCounts(bridge?.subagents, sessions)
  const backgroundTasks = useBackgroundTasks(bridge, {
    activeSessionFile: activeSession?.filePath,
    activeRuntimeId: workspace.runtime?.runtimeId,
    runtimeSessionsRef: workspace.runtimeSessionsRef,
    reportError,
  })
  const provider = useProviderCatalog({
    bridge,
    ready: settingsState.initialized,
    harness: activeHarness,
    runtime: workspace.runtime,
    activeSession,
    lastSelectedModel: settingsState.settings.lastSelectedModels[activeHarness],
    mainModel: settingsState.settings.modelRouting[activeHarness].main,
    rememberModel: rememberSelectedModel,
    rememberMainModel,
    syncRuntime: syncProviderRuntime,
    reportError,
  })
  const activeProject = useMemo(() => findProjectForSession(projects, activeSession)
    ?? projects.find((project) => project.id === workspace.activeProjectId)
    ?? projects[0], [projects, activeSession, workspace.activeProjectId])
  const activeCwd = workspaceCwd(activeProject, activeSession)
  useRuntimePrewarm({
    bridge,
    ready: settingsState.initialized,
    settings: settingsState.settings,
    cwd: activeCwd,
    onWarmed: (warmedHarnesses) => { void settingsState.updateSettings({ warmedHarnesses }) },
  })
  const { git, setGitSnapshot, gitRequestRef, refreshGit } = useGitStatus({ bridge, cwd: activeCwd, workspaceRef: workspace.workspaceRef, workspaceGeneration: workspace.workspaceGeneration, sessionStatus: activeSession?.status, locallyOwnedSession: Boolean(activeSession && workspace.runtime?.sessionFile === activeSession.filePath), initialSnapshot: demo ? { cwd: demo.SAMPLE_PROJECTS[0]?.primaryFolder, status: demo.SAMPLE_GIT } : undefined, reportError })
  const mentionableSessions = useMemo(() => sessions.filter((session) => !session.archived
    && session.depth === 0
    && session.id !== activeSession?.id
    && session.projectPath === activeCwd), [activeCwd, activeSession?.id, sessions])
  // Views mount per opened workspace, not per session id; the transcript also outlives a project grant.
  const workspaceViewKey = `${activeHarness}:${workspace.viewKey}`
  const activeTerminalSessionPath = workspace.runtime?.sessionFile ?? activeSession?.filePath
  const beforeTerminalClose = useStableCallback((id: string) => scriptRuns.cancelForDrawer(id))
  const terminals = useTerminalSessions({ workspaceKey: workspaceViewKey, cwd: activeCwd, sessionPath: activeTerminalSessionPath, onOpenChange: settingsState.setTerminalOpen, beforeClose: beforeTerminalClose })
  const { terminals: terminalSessions, active: activeTerminalSession, open: terminalOpen, drawerRefs: terminalDrawerRefs, selection: terminalSelection, setSelection: setTerminalSelection, close: closeTerminal, getContext: getTerminalContext, clearSelection: clearTerminalSelection } = terminals
  useEffect(() => { setChangesCardDismissed(false) }, [activeCwd])
  useEffect(() => {
    if (!git.files.length || !settingsState.settings.showFileChangesPopup) setChangesCardDismissed(false)
  }, [git.files.length, settingsState.settings.showFileChangesPopup])
  const closeSmallestPanels = useCallback((patch: { sidebarOpen?: false; inspectorOpen?: false }) => {
    void settingsState.updateSettings(patch)
  }, [settingsState.updateSettings])
  const layout = usePanelLayout({
    sidebarOpen: settingsState.sidebarOpen,
    inspectorOpen: settingsState.inspectorOpen, setInspectorOpen: settingsState.setInspectorOpen,
    closeSmallestPanels,
    terminalOpen, view,
  })
  const sidebarVisible = settingsState.sidebarOpen && !layout.sidebarSuppressed
  const childHarness = activeSession?.harness ?? activeHarness
  const childHistory = useChildWorkspace({ bridge, parent: activeSession, harness: childHarness, visible: view === 'session', rosterVisible: view === 'session', compact: layout.compactLayout, setSidebarOpen: settingsState.setSidebarOpen })
  const activeRunningSubagents = useMemo(
    () => childHistory.roster?.kind === 'ready' ? childHistory.roster.children.filter((child) => child.status === 'running') : [],
    [childHistory.roster],
  )
  const backgroundTaskCounts = useMemo(() => {
    const counts: Record<string, number> = {}
    const activeRosterReady = childHistory.roster?.kind === 'ready'
    for (const session of sessions) {
      const taskCount = session.filePath ? backgroundTasks.sessionCounts[session.filePath] ?? 0 : 0
      const subagentCount = session.id === activeSession?.id && activeRosterReady
        ? activeRunningSubagents.length
        : session.filePath ? subagentCounts[session.filePath] ?? 0 : 0
      const total = taskCount + subagentCount
      if (total) counts[session.id] = total
    }
    return counts
  }, [activeRunningSubagents.length, activeSession?.id, backgroundTasks.sessionCounts, childHistory.roster, sessions, subagentCounts])
  const childFleet = useChildFleet(childHistory.roster, workspace.messages, workspace.viewKey)
  // Each child card rides with the message it was dispatched from, so a finished
  // fleet scrolls away with its turn instead of parking above the composer.
  // Clicking one opens it in the pane, where its prompt and its current step are
  // readable in full instead of unfolded inside the conversation.
  const childCards = useMemo(() => {
    const api = bridge?.subagents
    if (!childFleet || !api) return undefined
    const cards = new Map<string, ReactNode>()
    for (const [messageId, children] of childFleet.byMessage) {
      cards.set(messageId, <ChildAgentList roster={{ ...childFleet.roster, children }} api={api} harness={childHarness} shape={settingsState.settings.childCardShape} onOpen={childHistory.open} />)
    }
    return cards
  }, [bridge?.subagents, childFleet, childHarness, childHistory.open, settingsState.settings.childCardShape])
  const stopSubagent = useCallback(async (child: ChildSession): Promise<boolean> => {
    const runtimeId = workspace.runtime?.runtimeId
    if (!bridge || childHarness !== 'pi' || !runtimeId) {
      reportError(new Error('Could not stop subagent: this session is not running'))
      return false
    }
    const result = await stopPiSubagent(bridge, runtimeId, child.runId)
    if (!result.ok) {
      reportError(new Error(`Could not stop subagent: ${result.error}`))
      return false
    }
    childHistory.refresh()
    return true
  }, [bridge, childHarness, childHistory.refresh, reportError, workspace.runtime?.runtimeId])
  const inspectorVisible = settingsState.inspectorOpen && !layout.inspectorSuppressed && !childHistory.isOpen
  const extension = useExtensionUi({
    bridge, askUserTimeoutMs: settingsState.settings.askUserTimeoutMs, activeRuntimeId: workspace.runtime?.runtimeId, runtimeSessionsRef: workspace.runtimeSessionsRef,
    setSessions, setRuntime: workspace.setRuntime, reportError,
  })
  useLayoutEffect(() => {
    runtimeSnapshotObserverRef.current = extension.rehydrateExtensionUi
    return () => { runtimeSnapshotObserverRef.current = undefined }
  }, [extension.rehydrateExtensionUi])
  // Stable identity: the harness-switch reset lives inside the bootstrap
  // effect, and an unstable callback would re-run the whole bootstrap.
  // Shared views stay in place while their harness-scoped data refreshes.
  const onHarnessSwitch = useCallback(() => {
    setScheduleFocusId(null)
  }, [])
  const { meta, initialized, refreshHarnesses } = useBootstrap({
    bridge, ready: settingsState.initialized, harness: activeHarness, setProjects, setSessions, setSchedules, setScheduleError,
    runtimeSessionsRef: workspace.runtimeSessionsRef, workspaceRef: workspace.workspaceRef,
    activateWorkspace: workspace.activateWorkspace, attachRuntime: workspace.attachRuntime,
    sessionHasOpenExtensionUi: extension.hasOpenRequestForSession, onHarnessSwitch, reportError,
  })
  const platform = meta?.platform ?? detectRendererPlatform()
  const detectedHarnesses = useMemo(
    () => meta ? HARNESS_IDS.filter((harness) => Boolean(meta.harnesses[harness].path)) : [],
    [meta],
  )
  useEffect(() => {
    if (detectedHarnesses.length) setNoHarnessPromptDismissed(false)
  }, [detectedHarnesses.length])
  useEffect(() => {
    if (view !== 'settings') {
      setSettingsSectionRequest((current) => current.section === 'general' ? current : { section: 'general', id: current.id + 1 })
    }
  }, [view])

  const openGeneratedImageGallery = useCallback(() => {
    settingsState.setInspectorOpen(true)
    settingsState.selectInspectorTab('images')
  }, [settingsState.setInspectorOpen, settingsState.selectInspectorTab])
  useAgentEvents({
    bridge, runtimeIdRef: workspace.runtimeIdRef, runtimeSessionsRef: workspace.runtimeSessionsRef,
    workspaceRef: workspace.workspaceRef,
    setSessions, setRuntime: workspace.setRuntime, reconcileQueuedPrompts: workspace.reconcileQueuedPrompts,
    clearQueuedPromptFlushFailures: workspace.clearQueuedPromptFlushFailures,
    dropPendingSteers: workspace.dropPendingSteers, detachRuntime: workspace.detachRuntime, queueAgentEvent: workspace.queueAgentEvent,
    reconcileTranscriptForEvent: workspace.reconcileTranscriptForEvent,
    showExtensionUi: extension.showExtensionUi, clearExtensionUi: extension.clearExtensionUi,
    refreshGit, refreshGitOnTerminalEvent: Boolean(activeCwd),
    activeSessionVisible: view === 'session',
    onTurnComplete: notifyTurnComplete,
    onImageGenerated: openGeneratedImageGallery,
  })

  const { checkoutCatalog, checkoutsLoading } = useCheckoutCatalog({ bridge, project: activeProject, checkoutStrategy: settingsState.settings.checkoutStrategy, reportError })
  const agentBrowser = useAgentBrowserTabs({ bridge, reportError })
  const [agentPreviewSelected, setAgentPreviewSelected] = useState(true)
  const [agentSlotRect, setAgentSlotRect] = useState<AgentSlotRect | null>(null)
  const activeRuntimeSessionFile = workspace.runtime?.sessionFile
  const activeSessionFilePath = activeSession?.filePath
  const activeAgentTabs = useMemo(() => {
    const keys = new Set<string>()
    if (activeRuntimeSessionFile) keys.add(activeRuntimeSessionFile)
    if (activeSessionFilePath) keys.add(activeSessionFilePath)
    return agentBrowser.tabs.filter((tab) => keys.has(tab.sessionFile))
  }, [agentBrowser.tabs, activeRuntimeSessionFile, activeSessionFilePath])
  const activeAgentTabId = activeAgentTabs.find((tab) => tab.active)?.tabId ?? activeAgentTabs[0]?.tabId ?? null
  // Every agent browser action in the active thread surfaces the Browser
  // panel: open the inspector, select the Browser tab, and show the tab being
  // driven (the user's Preview or an agent tab), whatever was showing before.
  useEffect(() => {
    const activity = agentBrowser.activityEvent
    if (!activity) return
    if (activity.sessionFile !== activeRuntimeSessionFile && activity.sessionFile !== activeSessionFilePath) return
    setAgentPreviewSelected(activity.tabId === PREVIEW_TAB_ID)
    settingsState.setInspectorOpen(true)
    settingsState.selectInspectorTab('browser')
  }, [agentBrowser.activityEvent, activeRuntimeSessionFile, activeSessionFilePath, settingsState.setInspectorOpen, settingsState.selectInspectorTab])
  useEffect(() => { if (!activeAgentTabs.length) setAgentPreviewSelected(true) }, [activeAgentTabs.length])
  const agentTabVisible = view === 'session' && !childHistory.isOpen && settingsState.inspectorOpen && settingsState.inspectorTab === 'browser' && !agentPreviewSelected && activeAgentTabId !== null
  const pluginScope = activeProject?.primaryFolder && !activeProject.inferred ? activeProject.primaryFolder : undefined
  const pluginSkills = usePluginSkills({ bridge, harness: activeHarness, scope: pluginScope, generation: workspace.workspaceGeneration, initialSkills: demo?.SAMPLE_SKILLS ?? [], reportError })
  const refreshDetectedHarnesses = useHarnessRefresh({
    bridge, activeHarness, refreshHarnesses, reconcileExternalSettings: settingsState.reconcileExternalSettings, refreshProviders: provider.refresh, refreshCapabilities: pluginSkills.refresh, reportError,
  })
  useEffect(() => () => { demoTimerRef.current.forEach(window.clearTimeout) }, [])

  const patchProjectScripts = useCallback((projectId: string, scripts: NonNullable<ProjectRecord['scripts']>) => {
    setProjects((current) => current.map((project) => project.id === projectId ? { ...project, scripts } : project))
  }, [])
  const {
    toggleSidebar, toggleInspector, grantProject,
    selectProject, selectSession, newSession, navigate, renameSession, setSessionArchived, setSessionsArchived,
    addProject, cloneProject, removeProject, togglePinProject, setProjectSortMode, sendPrompt, stopRuntime, installSkill, installExtension, setMcpSupport, connectMcp, setMcpEnabled, mutateCapability, setSkillEnabled, removeSkill,
    forkMessage,
    createSchedule, updateSchedule, mutateSchedule, openScheduledSession,
    openBrowser, openChanges,
  } = useWorkspaceActions({
    bridge, initialized, projects, sessions, activeProject,
    workspace, settingsState, layout, provider, pluginSkills,
    submissionAdmissionRef, gitRequestRef, demoTimerRef,
    setProjects, setSessions, setGitSnapshot, setView, setPaletteOpen, setToast, setSubmitting,
    refreshSchedules,
    onNewWorkspace: (project, generation) => { if (settingsState.settings.terminalOpen) void mountActiveTerminal(project, `${project.harness}:new:${generation}`, generation).catch(reportError) },
    resetBrowserView: browserPreview.reset,
    closeTerminalForSession: terminals.closeForSession,
    sessionHasOpenExtensionUi: extension.hasOpenRequestForSession, clearSessionAttention, reportError,
  })
  const openTerminalLink = useCallback((url: string, external: boolean) => {
    if (external) {
      openExternal(url)
      return
    }
    setAgentPreviewSelected(true)
    setBrowserNavigationRequest((current) => ({ id: (current?.id ?? 0) + 1, url }))
    openBrowser()
  }, [openBrowser, openExternal])
  const openTranscriptLink = useCallback((url: string) => { openTerminalLink(url, false) }, [openTerminalLink])
  const handleBrowserNavigationRequest = useCallback((id: number) => {
    setBrowserNavigationRequest((current) => current?.id === id ? undefined : current)
  }, [])
  useEffect(() => {
    const onOpenSettings = bridge?.app.onOpenSettings
    if (!onOpenSettings) return
    return onOpenSettings(() => {
      setSettingsSectionRequest((current) => ({ section: 'general', id: current.id + 1 }))
      navigate('settings')
    })
  }, [bridge, navigate])
  const openCompletedSession = useStableCallback((sessionFile: string) => {
    const session = sessions.find((candidate) => candidate.filePath === sessionFile)
    if (session) void selectSession(session)
    else if (workspace.workspaceRef.current.sessionFile === sessionFile) navigate('session')
  })
  useEffect(() => {
    const onOpenSession = bridge?.notifications?.onOpenSession
    if (!onOpenSession) return
    return onOpenSession(({ sessionFile }) => { openCompletedSession(sessionFile) })
  }, [bridge, openCompletedSession])
  const shownSessionFile = activeSession?.filePath ?? workspace.runtime?.sessionFile ?? null
  useEffect(() => {
    const acknowledgeVisibleSession = () => {
      if (view !== 'session' || !shownSessionFile) return
      void bridge?.notifications?.acknowledge(shownSessionFile).catch(() => undefined)
    }
    acknowledgeVisibleSession()
    window.addEventListener('focus', acknowledgeVisibleSession)
    return () => window.removeEventListener('focus', acknowledgeVisibleSession)
  }, [bridge, shownSessionFile, view])
  const addOrReplaceProject = useCallback((project: ProjectRecord) => {
    setProjects((current) => {
      const absorbed = new Set([project.path, project.primaryFolder, ...project.folders])
      const kept = current.filter((item) => item.id === project.id || !absorbed.has(item.path) && !absorbed.has(item.primaryFolder))
      const existing = kept.findIndex((item) => item.id === project.id)
      if (existing < 0) return [...kept, project]
      return kept.map((item, index) => index === existing ? project : item)
    })
  }, [])
  const executeCheckout = useCallback(async (action: CheckoutAction) => {
    if (!bridge || !activeProject) return
      const result = await bridge.projects.executeCheckout(activeProject.id, action, activeProject.harness)
      if (result.kind === 'refused') throw new Error(result.message)
      if (result.kind !== 'applied') return
      addOrReplaceProject(result.project)
      newSession(result.project)
  }, [activeProject, addOrReplaceProject, bridge, newSession])

  const mountActiveTerminal = useStableCallback(async (project: ProjectRecord, workspaceKey: string, generation: number, sessionPath?: string) => {
    const selected = workspace.workspaceRef.current
    if (selected.generation !== generation) return
    const granted = project.inferred ? await grantProject(project) : project
    if (workspace.workspaceRef.current.generation !== generation) return
    const cwd = workspaceCwd(granted, selected.session)
    if (!cwd) return
    const ownerFile = sessionPath ?? workspace.workspaceRef.current.sessionFile
    terminals.openTerminal({ workspaceKey, cwd, sessionPath: ownerFile })
  })
  const toggleTerminal = useStableCallback(async () => {
    if (view !== 'session') { navigate('session'); if (activeTerminalSession) return }
    if (activeTerminalSession) { closeTerminal(activeTerminalSession.id); return }
    if (!activeProject) return
    try { await mountActiveTerminal(activeProject, workspaceViewKey, workspace.workspaceRef.current.generation, activeTerminalSessionPath) }
    catch (error) { reportError(error) }
  })
  // Stable identities keep the memoized Inspector and Composer from
  // re-rendering at streaming-frame rate; useStableCallback always dispatches
  // to the latest render's closures.
  const inspectorAutomations = useMemo(
    () => activeSession ? schedules.filter((task) => task.harness === activeHarness && task.target.kind === 'session' && task.target.sessionId === activeSession.id) : [],
    [activeHarness, activeSession, schedules],
  )
  const openAutomation = useCallback((id: string) => {
    setScheduleFocusId(id)
    setView('scheduled')
  }, [])
  const selectAgentTab = useStableCallback((tabId: string) => { setAgentPreviewSelected(false); agentBrowser.select(tabId) })
  const showBrowserPreview = useCallback(() => setAgentPreviewSelected(true), [])
  const previewContext = useStableCallback((webContentsId: number | null, sessionFile: string | null) => {
    if (bridge) void bridge.browser.setPreviewContext(webContentsId, sessionFile).catch(() => undefined)
  })
  const navigateAgentTab = useStableCallback((...args: Parameters<PiRigApi['browser']['navigateTab']>) => {
    if (bridge) void bridge.browser.navigateTab(...args).catch(reportError)
  })
  const grantActiveProject = useStableCallback(() => activeProject ? grantProject(activeProject).then(() => undefined).catch(reportError) : undefined)
  const removeQueuedMessage = useStableCallback((message: QueuedPrompt) => workspace.removeQueuedPrompt(message.id))
  const scriptRuns = useProjectScriptRuns({ bridge, project: activeProject, cwd: activeCwd, sessionPath: activeTerminalSessionPath, workspaceKey: workspaceViewKey, view, terminals, grantProject, patchProjectScripts, notify: setToast, reportError, t })
  const { activeRun: activeProjectScriptRun, startProjectScript, saveProjectScripts, stopProjectScript } = scriptRuns
  const sidebarActions = useSidebarActions({
    onSelectProject: selectProject,
    onSelectSession: selectSession,
    onNavigate: navigate,
    onNewSession: newSession,
    onAddProject: () => { void addProject() },
    onRemoveProject: (project) => { void removeProject(project) },
    onSetProjectSortMode: setProjectSortMode,
    onTogglePinProject: (project) => { void togglePinProject(project) },
    onClose: toggleSidebar,
    onOpenPalette: () => setPaletteOpen(true),
    onRenameSession: renameSession,
    onArchiveSession: (session) => setSessionArchived(session, true),
  })

  const onAppKeyDown = useStableCallback(createAppKeydownHandler({
    'open-palette': () => setPaletteOpen(true),
    'new-session': () => newSession(),
    'open-browser': () => openBrowser(),
    'toggle-sidebar': () => toggleSidebar(),
    'toggle-terminal': () => { void toggleTerminal() },
    'open-settings': () => navigate('settings'),
    'close-settings': () => navigate('session'),
  }, document, view === 'settings', platform))

  useEffect(() => {
    window.addEventListener('keydown', onAppKeyDown)
    return () => window.removeEventListener('keydown', onAppKeyDown)
  }, [onAppKeyDown])

  const harnessQueuedMessageCount = activeHarness === 'omp'
    ? workspace.runtime?.sessionActions?.queuedCount ?? 0
    : 0
  const busy = Boolean(
    workspace.runtime?.isStreaming
    || workspace.runtime?.isCompacting
    || workspace.messages.some((message) => message.streaming),
  )
  const externalSessionRunning = Boolean(activeSession?.status === 'running' && workspace.runtime?.sessionFile !== activeSession.filePath)
  useAutoCompaction({
    usage: workspace.runtime?.contextUsage,
    threshold: settingsState.settings.compactThreshold,
    busy,
    compacting: Boolean(workspace.runtime?.isCompacting),
    sessionKey: workspace.viewKey,
    compact: () => { void sendPrompt(compactPromptFor(settingsState.settings.compactKeepTurns), [], 'queue').catch(() => undefined) },
  })
  const queuedMessages = useMemo<QueuedPrompt[]>(
    () => workspace.pendingQueuedPrompts.filter((pending) => pending.intent === 'queue'),
    [workspace.pendingQueuedPrompts],
  )
  // The tray shows every prompt that has not reached the transcript yet. Only
  // locally queued ones are flushable, so the idle send below keeps using
  // `queuedMessages`; steers appear here only so a mid-turn message never
  // disappears without a visible row.
  const trayPrompts = workspace.pendingQueuedPrompts
  useEffect(() => {
    if (!bridge || busy || externalSessionRunning || submitting || queuedFlushRef.current || queuedMessages.length === 0) return
    const next = queuedMessages[0]
    if (next.flushAttemptFailed) return
    queuedFlushRef.current = true
    void sendPrompt(next.text, [], 'queue', next.id)
      .catch(() => undefined)
      .finally(() => { queuedFlushRef.current = false })
  }, [bridge, busy, externalSessionRunning, queuedMessages, sendPrompt, submitting])

  const openSessionReference = useStableCallback((sessionId: string, harness: HarnessId) => { const session = sessions.find((candidate) => candidate.id === sessionId && candidate.harness === harness && !candidate.archived && candidate.depth === 0); if (session) void selectSession(session); else setToast(t('error.referencedSessionUnavailable')) })

  const previewSchedule = useStableCallback(async (timing: ScheduleTiming) => bridge ? bridge.schedules.preview(timing, 3) : { timing, occurrences: [] })
  const handleScheduleFocus = useCallback((id: string) => setScheduleFocusId((current) => current === id ? null : current), [])
  const mutateScheduleById = useStableCallback((id: string, action: 'pause' | 'resume' | 'delete' | 'runNow') => {
    const api = bridge?.schedules
    return mutateSchedule(() => {
      if (!api) throw new Error(t('error.schedulesDesktopOnly'))
      return api[action](id)
    })
  })

  const page = useMemo(() => view === 'projects' ? <ProjectsPage harness={activeHarness} projects={projects} sortMode={settingsState.settings.projectSortMode} onAdd={() => void addProject()} onClone={(url) => void cloneProject(url)} onOpen={selectProject} onRemove={(project) => void removeProject(project)} onTogglePin={(project) => void togglePinProject(project)} />
    : view === 'activity' ? <ActivityPage sessions={sessions} projects={projects} clearedActivity={clearedActivity} onOpen={selectSession} onClear={clearActivity} />
    : view === 'scheduled' ? <ScheduledPage harness={activeHarness} schedules={schedules} projects={projects} sessions={sessions} models={provider.catalog?.models ?? EMPTY_MODELS} lastSelectedModel={provider.model} error={scheduleError} initialProjectId={activeProject?.id} initialSessionId={activeSession?.id} selectedScheduleId={scheduleFocusId} onCreate={createSchedule} onUpdate={updateSchedule} onPause={(id: string) => mutateScheduleById(id, 'pause')} onResume={(id: string) => mutateScheduleById(id, 'resume')} onDelete={(id: string) => mutateScheduleById(id, 'delete')} onRunNow={(id: string) => mutateScheduleById(id, 'runNow')} onPreview={previewSchedule} onFocusHandled={handleScheduleFocus} onOpenSession={openScheduledSession} onArchiveSessions={(targets) => setSessionsArchived(targets, true)} />
    : view === 'plugins' ? <PluginsPage harness={activeHarness} skills={pluginSkills.skills} warnings={pluginSkills.warnings} loading={pluginSkills.loading} activeProjectPath={activeProject?.primaryFolder} askUserTimeoutMs={settingsState.settings.askUserTimeoutMs} onSetAskUserTimeoutMs={(askUserTimeoutMs) => settingsState.updateSettings({ askUserTimeoutMs })} askUserEnabled={settingsState.settings.askUserEnabled} onSetAskUserEnabled={(enabled) => settingsState.updateSettings({ askUserEnabled: enabled })} browserEnabled={settingsState.settings.browserEnabled} onSetBrowserEnabled={(enabled) => settingsState.updateSettings({ browserEnabled: enabled })} computerUseEnabled={settingsState.settings.computerUseEnabled} onSetComputerUseEnabled={(enabled) => settingsState.updateSettings({ computerUseEnabled: enabled })} onOpenExternal={openExternal} onRefresh={pluginSkills.refresh} onInstall={installSkill} onInstallExtension={installExtension} onSetMcpSupport={setMcpSupport} onConnectMcp={connectMcp} onSetMcpEnabled={setMcpEnabled} onMutateCapability={mutateCapability} onSetSkillEnabled={setSkillEnabled} onRemoveSkill={removeSkill} />
    : view === 'settings' ? <SettingsPage initialSection={settingsSectionRequest.section} initialSectionRequestId={settingsSectionRequest.id} settings={settingsState.settings} meta={meta} providerCatalog={provider.catalog} onClose={() => navigate('session')} onUpdate={settingsState.updateSettings} onRefreshHarnesses={refreshDetectedHarnesses} onKernelHealth={async (force) => { if (!bridge) throw new Error('Kernel health is only available in the desktop app.'); return bridge.kernel.health(force) }} onRefreshProviders={() => provider.refresh(true)} onSaveProviderApiKey={provider.saveApiKey} onLogoutProvider={provider.logout} onSetProviderEnabled={provider.setEnabled} onSetAllProvidersEnabled={provider.setAllEnabled} onSetAllProvidersDisabled={provider.setAllDisabled} onSetModelEnabled={provider.setModelEnabled} onStartProviderOAuth={provider.startOAuth} onLoadCustomProviders={async () => { if (!bridge) throw new Error('Model providers can only be edited in the desktop app.'); return bridge.providers.customList(activeHarness) }} onSaveCustomProvider={async (input) => { if (!bridge) throw new Error('Model providers can only be edited in the desktop app.'); return bridge.providers.customSave(input, activeHarness) }} onDeleteCustomProvider={async (providerId) => { if (!bridge) throw new Error('Model providers can only be edited in the desktop app.'); return bridge.providers.customDelete(providerId, activeHarness) }} onProbeCustomModels={async (request) => { if (!bridge) throw new Error('Model lists can only be fetched in the desktop app.'); return bridge.providers.customProbe(request) }} customSkinPreview={customSkin.image?.dataUrl} onChooseCustomSkin={chooseCustomSkin} archivedSessions={sessions.filter((session) => session.archived)} projects={projects} onRestoreSession={(session: SessionRecord) => setSessionArchived(session, false)} onResetBrowser={async () => {
        if (!bridge) throw new Error('Browser data can only be cleared in the desktop app.')
        if (!await bridge.settings.resetBrowserData()) { const error = new Error('PiRig could not clear all browser data. Close active downloads and try again.'); reportError(error); throw error }
        browserPreview.reset()
      }} onOpenDocs={() => openExternal(HARNESS_PROVIDER_DOCS[activeHarness])} /> : null, [view, activeHarness, projects, settingsState.settings, settingsState.updateSettings, addProject, cloneProject, selectProject, removeProject, togglePinProject, sessions, clearedActivity, selectSession, clearActivity, meta, schedules, provider.catalog, provider.model, scheduleError, activeProject?.id, activeProject?.primaryFolder, activeSession?.id, scheduleFocusId, createSchedule, updateSchedule, mutateScheduleById, bridge, setSessionsArchived, openScheduledSession, pluginSkills.skills, pluginSkills.warnings, pluginSkills.loading, pluginSkills.refresh, openExternal, installSkill, installExtension, setMcpSupport, connectMcp, setMcpEnabled, mutateCapability, setSkillEnabled, removeSkill, settingsSectionRequest, navigate, refreshDetectedHarnesses, provider.refresh, provider.saveApiKey, provider.logout, provider.setEnabled, provider.setAllEnabled, provider.setAllDisabled, provider.setModelEnabled, provider.startOAuth, setSessionArchived, browserPreview.reset, reportError, previewSchedule, handleScheduleFocus, customSkin.image?.dataUrl, chooseCustomSkin])

  return <I18nProvider preference={settingsState.settings.locale}><div className="app-shell" aria-busy={!initialized} data-platform={platform} data-ready={initialized ? 'true' : 'false'}>
    {customSkin.image ? <div className={`app-skin${customSkin.active ? ' is-active' : ''}`} style={{ backgroundImage: `url("${customSkin.image.dataUrl}")` }} aria-hidden="true" /> : null}
    {sidebarVisible && initialized ? <Sidebar projects={projects} sessions={sessions} backgroundTaskCounts={backgroundTaskCounts} clearedAttention={clearedAttention} activeProjectId={activeProject?.id} activeSessionId={workspace.activeSessionId} activeView={view} activeHarness={activeHarness} harnesses={meta?.harnesses ?? null} updateState={appUpdates.state} onUpdateAction={appUpdates.act} onSelectHarness={selectHarness} projectSortMode={settingsState.settings.projectSortMode} {...sidebarActions} overlay={layout.compactLayout} platform={platform} /> : null}
    {sidebarVisible && initialized ? <button type="button" className="panel-scrim panel-scrim--sidebar" aria-label={t('app.scrim.closeSidebar')} onClick={toggleSidebar} /> : null}
    <div className="workbench" inert={layout.compactLayout && sidebarVisible ? true : undefined}>
      <TitleToolbar project={view === 'session' ? activeProject : undefined} gitBranch={git.branch} view={view} productName={HARNESS_PRODUCT_NAMES[activeHarness]} sidebarOpen={sidebarVisible} inspectorOpen={inspectorVisible} terminalOpen={terminalOpen} backgroundTasks={backgroundTasks.tasks} runningSubagents={activeRunningSubagents} subagentHistory={bridge?.subagents && activeSession?.filePath ? { api: bridge.subagents, parentFile: activeSession.filePath, harness: childHarness } : undefined} onOpenSubagent={childHistory.open} onStopSubagent={childHarness === 'pi' ? stopSubagent : undefined} onStopBackgroundTask={backgroundTasks.stop} onStopAllBackgroundTasks={backgroundTasks.stopAll} activeProjectScriptKind={activeProjectScriptKind(activeProjectScriptRun, activeProject?.id)} onRunProjectScript={startProjectScript} onStopProjectScript={stopProjectScript} onSaveProjectScripts={saveProjectScripts} onToggleSidebar={toggleSidebar} onToggleInspector={toggleInspector} onToggleTerminal={toggleTerminal} onOpenBrowser={openBrowser} platform={platform} />
      <div className="workbench__content"><SessionWorkspace layout={layout} childPane={childHistory.pane} hidden={view !== 'session'}>
        <div ref={layout.sessionWorkspaceRef} className="conversation-column">
          {view === 'session' ? <main className="conversation-pane">
            <FleetGrips />
            <Suspense fallback={<LoadingPanel label="app.loading.conversation" />}><Transcript key={workspace.viewKey} messages={workspace.messages} harness={activeHarness} loading={workspace.loadingSession} active={busy || activeSession?.status === 'running'} showReasoning={settingsState.settings.showReasoningSummaries} showTools={settingsState.settings.showToolCalls} onOpenLink={openTranscriptLink} onOpenPath={openLocalFile} onSuggestion={(prompt) => { void sendPrompt(prompt).catch(() => undefined) }} suggestionsDisabled={!activeProject || workspace.loadingSession || submitting} autoRead={settingsState.settings.tts.autoRead} bottomDockHasChanges={Boolean(git.files.length && settingsState.settings.showFileChangesPopup && !changesCardDismissed)} queuedMessageCount={queuedMessages.length + harnessQueuedMessageCount} onOpenSessionReference={openSessionReference} onFork={forkMessage} childCards={childCards} trailing={<ChildAgentList roster={childFleet?.tail.length ? { ...childFleet.roster, children: childFleet.tail } : undefined} api={bridge?.subagents} harness={childHarness} shape={settingsState.settings.childCardShape} onOpen={childHistory.open} />} /></Suspense>
            <ConversationDock>
              {git.files.length && settingsState.settings.showFileChangesPopup && !changesCardDismissed ? <ChangesCard git={git} onOpenChanges={openChanges} onClose={() => setChangesCardDismissed(true)} /> : null}
              <Composer key={workspaceViewKey} draftKey={composerDraftScope(activeProject?.id, workspace.activeSessionId)} busy={busy} submitting={submitting} starting={submitting && !workspace.runtime} loading={workspace.loadingSession} disabled={!activeProject} messageEnterAction={settingsState.settings.messageEnterAction} model={provider.model} effort={provider.effort} modelsByProvider={provider.modelsByProvider} providers={provider.catalog?.providers ?? EMPTY_PROVIDERS} reasoningLevels={provider.reasoningLevels} fast={provider.fast} fastSupported={Boolean(provider.selectedModel?.fastModeSupported)} fastAvailable={workspace.runtime?.fastModeAvailable !== false} checkoutCatalog={checkoutCatalog} checkoutLabel={git.branch ?? activeProject?.gitBranch ?? activeProject?.name} checkoutsLoading={checkoutsLoading} onExecuteCheckout={bridge && activeProject && !activeProject.inferred && checkoutCatalog ? executeCheckout : undefined} harness={activeHarness} imageInputSupported={Boolean(provider.selectedModel?.input.includes('image'))} contextUsage={workspace.runtime?.contextUsage} sessionUsage={workspace.runtime?.sessionUsage} messages={workspace.messages} promptPrefix={workspace.runtime?.promptPrefix} executingModel={workspace.runtime?.executingModel} skills={pluginSkills.skills} sessions={mentionableSessions} annotations={browserAnnotations.annotations} terminalSelection={terminalSelection} getTerminalContext={getTerminalContext} queuedMessages={trayPrompts} harnessQueuedMessageCount={harnessQueuedMessageCount} onDeleteQueuedMessage={removeQueuedMessage} onEditQueuedMessage={removeQueuedMessage} sendSignal={browserAnnotations.sendSignal} onModelChange={provider.changeModel} onEffortChange={provider.changeEffort} onFastChange={provider.changeFast} onSend={sendPrompt} onStop={stopRuntime} onCompact={() => { void sendPrompt(compactPromptFor(settingsState.settings.compactKeepTurns), [], 'queue').catch(() => undefined) }} compacting={Boolean(workspace.runtime?.isCompacting)} onRemoveAnnotation={browserAnnotations.remove} onClearAnnotations={browserAnnotations.clear} onClearTerminalSelection={clearTerminalSelection} />
            </ConversationDock>
          </main> : null}
          <TerminalDrawerStack terminals={terminalSessions} activeId={activeTerminalSession?.id} visible={view === 'session'} drawerRefs={terminalDrawerRefs} shell={settingsState.settings.terminalShell} height={layout.terminalHeight} minHeight={TERMINAL_MIN} maxHeight={layout.terminalMax} defaultHeight={TERMINAL_DEFAULT} onHeightChange={layout.setTerminalHeight} onClose={closeTerminal} onError={reportError} onInitialCommandConsumed={terminals.consumeInitialCommand} onOpenLink={openTerminalLink} onReady={terminals.onReady} onSelectionChange={setTerminalSelection} />
        </div>
          {view === 'session' && inspectorVisible ? <ResizeHandle orientation="vertical" label={t('app.resize.inspector')} value={layout.inspectorWidth} min={INSPECTOR_MIN} max={layout.inspectorMax} defaultValue={INSPECTOR_DEFAULT} onChange={layout.setInspectorWidth} /> : null}
          {view === 'session' && inspectorVisible ? <Suspense fallback={<LoadingPanel label="app.loading.inspector" />}><Inspector key={`inspector-${browserPreview.generation}`} activeTab={settingsState.inspectorTab} onTabChange={settingsState.selectInspectorTab} onClose={toggleInspector} agentName={HARNESS_AGENT_NAMES[activeHarness]} shortName={HARNESS_SHORT_NAMES[activeHarness]} project={activeProject} cwd={activeCwd} runtime={settingsState.inspectorTab === 'summary' ? workspace.runtime : undefined} todos={workspace.runtime?.todoPhases} messages={(settingsState.inspectorTab === 'summary' || settingsState.inspectorTab === 'images') ? workspace.messages : EMPTY_MESSAGES} workspaceKey={workspace.viewKey} git={git} automations={inspectorAutomations} onOpenAutomation={openAutomation} previewLocation={browserPreview.location} browserHome={settingsState.settings.browserHome} browserNavigationRequest={browserNavigationRequest} onBrowserNavigationRequestHandled={handleBrowserNavigationRequest} browserAnnotations={browserAnnotations} agentBrowserTabs={activeAgentTabs} activeAgentTabId={activeAgentTabId} agentPreviewSelected={agentPreviewSelected} onSelectAgentTab={selectAgentTab} onCloseAgentTab={agentBrowser.close} onShowBrowserPreview={showBrowserPreview} onAgentSlotRect={setAgentSlotRect} agentSessionKey={activeRuntimeSessionFile ?? activeSessionFilePath} onPreviewContext={previewContext} previewPointerEvent={agentBrowser.pointerEvent?.tabId === PREVIEW_TAB_ID ? agentBrowser.pointerEvent : null} onNavigateAgentTab={navigateAgentTab} onRefreshGit={refreshGit} onOpenExternal={openExternal} onRevealPath={revealInFileManager} onGrantProject={grantActiveProject} overlay={layout.compactLayout} platform={platform} /></Suspense> : null}
          {view === 'session' && inspectorVisible ? <button type="button" className="panel-scrim panel-scrim--inspector" aria-label={t('app.scrim.closeInspector')} onClick={toggleInspector} /> : null}
      </SessionWorkspace>{view !== 'session' ? <Suspense fallback={<LoadingPanel label={VIEW_LOADING_KEYS[view]} />}>{page}</Suspense> : null}</div>
    </div>
    {paletteOpen ? <Suspense fallback={null}><CommandPalette onClose={() => setPaletteOpen(false)} onNavigate={navigate} onNewSession={newSession} onToggleSidebar={toggleSidebar} onToggleTerminal={toggleTerminal} onOpenBrowser={openBrowser} platform={platform} /></Suspense> : null}
    {extension.extensionUi ? <Suspense fallback={<LoadingPanel label="app.loading.request" />}><ExtensionUiModal request={extension.extensionUi.request} deadline={extension.extensionUi.deadline} onRespond={(response) => void extension.respondToExtensionUi(response)} platform={platform} /></Suspense> : null}
    {provider.authEvent ? <Suspense fallback={<LoadingPanel label="app.loading.providerLogin" />}><ProviderAuthModal event={provider.authEvent} onOpen={openExternal} onRespond={provider.respondOAuth} onCancel={provider.cancelOAuth} /></Suspense> : null}
    {meta && !detectedHarnesses.length && !noHarnessPromptDismissed ? (
      <NoHarnessPrompt
        onClose={() => setNoHarnessPromptDismissed(true)}
        onOpenHarnessSettings={() => {
          setNoHarnessPromptDismissed(true)
          setSettingsSectionRequest((current) => ({ section: 'agent', id: current.id + 1 }))
          navigate('settings')
        }}
      />
    ) : null}
    {toast ? <div className="toast" role="status">{toast}<button type="button" aria-label={t('common.dismiss')} onClick={() => setToast(null)}>×</button></div> : null}
    {bridge ? <AgentBrowserLayer tabs={agentBrowser.tabs} visibleTabId={agentTabVisible ? activeAgentTabId : null} rect={agentTabVisible ? agentSlotRect : null} pointerEvent={agentBrowser.pointerEvent} onAttach={agentBrowser.attach} /> : null}
  </div></I18nProvider>
}
