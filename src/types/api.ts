import type { AgentRpcCommand } from './agent-command'
// Domain contracts are re-exported here so existing bridge imports keep one entry point.
import type { HarnessId, HarnessStatus } from './api/harness'
import type { AgentModelDescriptor, AgentThinkingLevel, AgentModelCatalog, ProviderAuthEvent } from './api/models'
import type { CustomModelProbeRequest, CustomModelProbeResult, CustomProvidersSnapshot, CustomProviderSaveInput } from './api/custom-providers'
import type { AppSettings, ThemeMode, AgentShellCandidate, CustomSkinImage } from './api/settings'
import type { ProjectRecord, ProjectFileListing, ProjectScripts } from './api/projects'
import type { CheckoutCatalog, CheckoutAction, CheckoutChangeResult, GitStatus, GitDiff, GitCommitLog, GitStashEntry, GitTag, GitRemote, LocalGitBranch } from './api/git'
import type { SessionRecord, TranscriptMessage, PromptDeliveryIntent, SessionChangeEvent } from './api/sessions'
import type { RuntimeInfo, AgentEventEnvelope } from './api/runtime'
import type { PluginCatalog, ExtensionInstallInput, McpConnectionInput, McpStateInput, CapabilityMutationInput } from './api/plugins'
import type { AgentBrowserState, AgentBrowserPointerEvent, AgentBrowserActivityEvent } from './api/browser'
import type { AutomationScheduleRecord, ScheduleTiming, SchedulePreview, ScheduleInput, SchedulePatch, ScheduleRunRecord, ScheduleChangeEvent } from './api/schedules'
import type { ChildRoster, ChildHistoryOptions, ChildHistoryPage } from './subagents'
import type { MediaImagePreview, MediaTestResult } from './api/media'
import type { TtsKeyPresence, TtsSpeechResult, TtsVoiceOption } from './api/tts'
import type { TurnCompleteNotificationInput, TurnCompleteNotificationResult, TurnSessionOpenEvent } from './api/notifications'
import type { SaveComposerImageInput, SavedComposerImage } from './api/attachments'
export type { ChildSession, ChildRoster, ChildHistoryOptions, ChildHistoryPage } from './subagents'
export type { BackgroundTask, BackgroundTaskKind, BackgroundTaskStatus } from './api/background-tasks'
export type { CustomSkinImage } from './api/settings'
export type {
  CustomModelEntry,
  CustomModelProbeRequest,
  CustomModelProbeResult,
  CustomProviderApi,
  CustomProviderAuth,
  CustomProvidersSnapshot,
  CustomProviderSaveInput,
  CustomProviderView,
} from './api/custom-providers'
export { CUSTOM_PROVIDER_APIS } from './api/custom-providers'
export { MEDIA_PROTOCOLS } from './api/media'
export type { MediaEndpoint, MediaImagePreview, MediaPreset, MediaProtocol, MediaRouting, MediaTestResult } from './api/media'

export interface AppMeta {
  version: string
  platform: NodeJS.Platform
  homeDir: string
  harnesses: Record<HarnessId, HarnessStatus>
}

export const APPLICATION_MENU_NAMES = ['file', 'edit', 'view', 'window', 'help'] as const
export type ApplicationMenuName = (typeof APPLICATION_MENU_NAMES)[number]

export type AppUpdatePhase = 'idle' | 'checking' | 'available' | 'downloading' | 'downloaded' | 'not-available' | 'error' | 'unsupported'

export interface AppUpdateState {
  phase: AppUpdatePhase
  version?: string
  percent?: number
  message?: string
}

/**
 * The one result shape for subprocess-backed operations (git commit, package
 * install, MCP settings updates). `reason` classifies failures: the subprocess
 * timed out, exceeded its output limit, exited non-zero, or the operation was
 * blocked before or instead of running the subprocess.
 */
export type ProcessFailureReason = 'timeout' | 'overflow' | 'exit' | 'blocked'
export interface ProcessOutcome { ok: boolean; output: string; reason?: ProcessFailureReason }

export interface TerminalSpawnOptions { cwd: string; sessionPath?: string; shell?: string; command?: string; cols?: number; rows?: number }
export interface TerminalDataEvent { terminalId: string; data: string }
export interface TerminalExitEvent { terminalId: string; exitCode: number; signal?: number }
export interface TerminalSelectionContext { tabId: string; label: string; text: string; truncated: boolean }
export interface TerminalPromptContext extends TerminalSelectionContext { cwd?: string }
export interface TerminalActiveContext { label: string; content: string; truncated: boolean }




































export type KernelCheckId = 'discovery' | 'version' | 'flags' | 'handshake'

export interface KernelCheck {
  id: KernelCheckId
  ok: boolean
  detail: string
}

/** One read-only kernel report: discovery, version, adapter parameter surface, RPC handshake. */
export interface KernelHealth {
  id: HarnessId
  productName: string
  agentName: string
  found: boolean
  path: string | null
  version: string | null
  checks: KernelCheck[]
  detail: string
}

export interface PiRigApi {
  app: { getMeta(): Promise<AppMeta>; refreshHarnesses(): Promise<{ meta: AppMeta; settings: AppSettings }>; openExternal(url: string): Promise<boolean>; openPath?(path: string): Promise<boolean>; revealPath(path: string): Promise<boolean>; openLogFolder(): Promise<boolean>; popupMenu(menu: ApplicationMenuName, x: number, y: number): Promise<boolean>; setTitleBarTheme(theme: Exclude<ThemeMode, 'system'>, tint?: { color: string; symbolColor: string }): Promise<boolean>; onOpenSettings(callback: () => void): () => void; onHarnessesChanged(callback: () => void): () => void }
  kernel: { health(force?: boolean): Promise<KernelHealth[]> }
  updates: {
    getState(): Promise<AppUpdateState>
    check(): Promise<AppUpdateState>
    downloadAndInstall(): Promise<boolean>
    onChanged(callback: (state: AppUpdateState) => void): () => void
  }
  /** Turn-completion reminders: sound, system toast and the taskbar finished-chat badge. */
  notifications: {
    turnComplete(input: TurnCompleteNotificationInput): Promise<TurnCompleteNotificationResult>
    clear(): Promise<boolean>
    acknowledge(sessionFile: string): Promise<boolean>
    onOpenSession(callback: (event: TurnSessionOpenEvent) => void): () => void
  }
  projects: {
    list(harness?: HarnessId): Promise<ProjectRecord[]>
    listFiles(root: string, harness?: HarnessId, mode?: 'children'): Promise<ProjectFileListing>
    listCheckouts(projectId: string, harness?: HarnessId): Promise<CheckoutCatalog>
    executeCheckout(projectId: string, action: CheckoutAction, harness?: HarnessId): Promise<CheckoutChangeResult>
    add(harness?: HarnessId): Promise<ProjectRecord | null>
    clone(url: string, harness?: HarnessId): Promise<{ outcome: ProcessOutcome; project?: ProjectRecord } | null>
    grantInferred(path: string, harness?: HarnessId): Promise<ProjectRecord>
    remove(id: string, harness?: HarnessId): Promise<boolean>
    touch(id: string, harness?: HarnessId): Promise<boolean>
    setPinned(id: string, pinned: boolean, harness?: HarnessId): Promise<boolean>
    updateScripts(id: string, scripts: Pick<ProjectScripts, 'setup' | 'run'>, harness?: HarnessId): Promise<ProjectScripts>
    markSetupStarted(id: string, setup: string, harness?: HarnessId): Promise<ProjectScripts>
    finishSetup(id: string, setup: string, exitCode: number, harness?: HarnessId): Promise<ProjectScripts | undefined>
  }
  sessions: {
    list(projectPath?: string, includeArchived?: boolean, harness?: HarnessId, force?: boolean): Promise<SessionRecord[]>
    read(filePath: string): Promise<TranscriptMessage[]>
    followUp(filePath: string, message: string, intent?: PromptDeliveryIntent): Promise<boolean>
    rename(filePath: string, title: string): Promise<boolean>
    archive(filePath: string, archived?: boolean): Promise<boolean>
    onChanged(callback: (event: SessionChangeEvent) => void): () => void
  }
  subagents: {
    list(parentSessionFile: string, harness: HarnessId): Promise<ChildRoster>
    history(parentSessionFile: string, childId: string, options?: ChildHistoryOptions, harness?: HarnessId): Promise<ChildHistoryPage>
    runningCounts(parents: ReadonlyArray<{ parent: string; harness: HarnessId }>): Promise<Record<string, number>>
  }
  agent: {
    start(options: { cwd: string; sessionPath?: string; model?: string; thinking?: string; fast?: boolean; harness?: HarnessId }): Promise<RuntimeInfo>
    command(runtimeId: string, command: AgentRpcCommand): Promise<Record<string, unknown>>
    stop(runtimeId: string): Promise<boolean>
    cancelBackgroundTask(runtimeId: string, toolCallId: string): Promise<boolean>
    list(): Promise<RuntimeInfo[]>
    onEvent(callback: (envelope: AgentEventEnvelope) => void): () => void
  }
  providers: {
    catalog(force?: boolean, harness?: HarnessId): Promise<AgentModelCatalog>
    saveApiKey(providerId: string, apiKey: string, harness?: HarnessId): Promise<AgentModelCatalog>
    logout(providerId: string, harness?: HarnessId): Promise<AgentModelCatalog>
    setEnabled(providerId: string, enabled: boolean, harness?: HarnessId): Promise<AgentModelCatalog>
    setDisabled(providerIds: string[], harness?: HarnessId): Promise<AgentModelCatalog>
    setModelEnabled(modelKey: string, enabled: boolean, harness?: HarnessId): Promise<AgentModelCatalog>
    startOAuth(providerId: string, harness?: HarnessId): Promise<{ flowId: string }>
    respondOAuth(flowId: string, promptId: string, value?: string): Promise<boolean>
    cancelOAuth(flowId: string): Promise<boolean>
    onAuthEvent(callback: (event: ProviderAuthEvent) => void): () => void
    /** Providers defined in the harness's own models file, not the CLI's built-ins. */
    customList(harness?: HarnessId): Promise<CustomProvidersSnapshot>
    customSave(input: CustomProviderSaveInput, harness?: HarnessId): Promise<CustomProvidersSnapshot>
    customDelete(providerId: string, harness?: HarnessId): Promise<CustomProvidersSnapshot>
    customProbe(request: CustomModelProbeRequest): Promise<CustomModelProbeResult>
  }
  terminal: {
    create(options: TerminalSpawnOptions): Promise<{ terminalId: string; shell: string }>
    bindSession(terminalId: string, sessionPath: string): Promise<boolean>
    input(terminalId: string, data: string): void
    resize(terminalId: string, cols: number, rows: number): void
    setActiveContext(terminalId: string, context: TerminalActiveContext): void
    clearActiveContext(terminalId: string): void
    kill(terminalId: string): Promise<boolean>
    onData(callback: (event: TerminalDataEvent) => void): () => void
    onExit(callback: (event: TerminalExitEvent) => void): () => void
  }
  git: {
    status(cwd: string): Promise<GitStatus>
    diff(cwd: string, path?: string, staged?: boolean): Promise<GitDiff>
    stage(cwd: string, paths: string[]): Promise<boolean>
    unstage(cwd: string, paths: string[]): Promise<boolean>
    restore(cwd: string, paths: string[]): Promise<boolean>
    commit(cwd: string, message: string): Promise<ProcessOutcome>
    amendCommit(cwd: string, message: string): Promise<ProcessOutcome>
    fetch(cwd: string): Promise<ProcessOutcome>
    pull(cwd: string): Promise<ProcessOutcome>
    push(cwd: string): Promise<ProcessOutcome>
    log(cwd: string): Promise<GitCommitLog>
    showCommit(cwd: string, hash: string): Promise<GitDiff>
    branches(cwd: string): Promise<LocalGitBranch[]>
    createBranch(cwd: string, branch: string): Promise<ProcessOutcome>
    switchBranch(cwd: string, branch: string): Promise<ProcessOutcome>
    mergeBranch(cwd: string, branch: string): Promise<ProcessOutcome>
    deleteBranch(cwd: string, branch: string): Promise<ProcessOutcome>
    abortMerge(cwd: string): Promise<ProcessOutcome>
    stashList(cwd: string): Promise<GitStashEntry[]>
    stashSave(cwd: string, message?: string): Promise<ProcessOutcome>
    stashApply(cwd: string, index: number): Promise<ProcessOutcome>
    stashPop(cwd: string, index: number): Promise<ProcessOutcome>
    stashDrop(cwd: string, index: number): Promise<ProcessOutcome>
    tags(cwd: string): Promise<GitTag[]>
    createTag(cwd: string, name: string, message?: string): Promise<ProcessOutcome>
    deleteTag(cwd: string, name: string): Promise<ProcessOutcome>
    remotes(cwd: string): Promise<GitRemote[]>
    addRemote(cwd: string, name: string, url: string): Promise<ProcessOutcome>
    removeRemote(cwd: string, name: string): Promise<ProcessOutcome>
    stagePatch(cwd: string, patch: string, reverse?: boolean): Promise<ProcessOutcome>
  }
  plugins: {
    list(projectPath?: string, harness?: HarnessId): Promise<PluginCatalog>
    install(source: string, harness?: HarnessId): Promise<ProcessOutcome>
    installExtension(input: ExtensionInstallInput, harness?: HarnessId): Promise<ProcessOutcome>
    setMcpSupport(enabled: boolean, harness?: HarnessId): Promise<ProcessOutcome>
    connectMcp(input: McpConnectionInput, harness?: HarnessId): Promise<ProcessOutcome>
    setMcpEnabled(input: McpStateInput, harness?: HarnessId): Promise<ProcessOutcome>
    mutateCapability(input: CapabilityMutationInput, harness?: HarnessId): Promise<ProcessOutcome>
    setSkillEnabled(path: string, enabled: boolean, harness?: HarnessId): Promise<ProcessOutcome>
    removeSkill(path: string, harness?: HarnessId): Promise<ProcessOutcome>
  }
  settings: { get(): Promise<AppSettings>; update(patch: Partial<AppSettings>): Promise<AppSettings>; agentShells(): Promise<AgentShellCandidate[]>; resetBrowserData(): Promise<boolean>; chooseCustomSkin(): Promise<CustomSkinImage | null>; readCustomSkin(path?: string): Promise<CustomSkinImage | null>; onCustomSkinChanged(callback: () => void): () => void }
  /** Oversized composer images are stored by the main process and referenced by absolute path. */
  attachments: {
    saveImage(input: SaveComposerImageInput): Promise<SavedComposerImage>
  }
  /** Image endpoint secrets stay in the main process: only presence crosses the bridge. */
  media: {
    keys(): Promise<Record<string, boolean>>
    setKey(endpointId: string, key: string): Promise<{ hasKey: boolean }>
    test(endpointId: string, model?: string): Promise<MediaTestResult>
    readImage(path: string): Promise<MediaImagePreview | null>
  }
  /** Read-aloud: text in, MP3 bytes out; engine details never leave the main process. */
  tts: {
    speak(text: string): Promise<TtsSpeechResult>
    voices(): Promise<TtsVoiceOption[]>
    /** Per endpoint, which credential boxes are already filled. */
    keys(): Promise<TtsKeyPresence>
    setKey(endpointId: string, values: Record<string, string>): Promise<{ hasKey: boolean }>
  }
  browser: {
    state(): Promise<AgentBrowserState>
    attachTab(tabId: string, webContentsId: number): Promise<boolean>
    selectTab(tabId: string): Promise<boolean>
    closeTab(tabId: string): Promise<boolean>
    setPreviewContext(webContentsId: number | null, sessionFile: string | null): Promise<boolean>
    navigateTab(tabId: string, action: 'back' | 'forward' | 'reload' | 'url', url?: string): Promise<boolean>
    onChanged(callback: (state: AgentBrowserState) => void): () => void
    onPointer(callback: (event: AgentBrowserPointerEvent) => void): () => void
    onActivity(callback: (event: AgentBrowserActivityEvent) => void): () => void
  }
  schedules: {
    list(harness?: HarnessId): Promise<AutomationScheduleRecord[]>
    preview(timing: ScheduleTiming, count?: number): Promise<SchedulePreview>
    create(input: ScheduleInput, harness?: HarnessId): Promise<AutomationScheduleRecord>
    update(id: string, patch: SchedulePatch): Promise<AutomationScheduleRecord>
    pause(id: string): Promise<AutomationScheduleRecord>
    resume(id: string): Promise<AutomationScheduleRecord>
    delete(id: string): Promise<boolean>
    runNow(id: string): Promise<ScheduleRunRecord>
    onChanged(callback: (event: ScheduleChangeEvent) => void): () => void
  }
}

declare global { interface Window { pirig?: PiRigApi } }

export * from './api/harness'

export * from './api/models'

export * from './api/browser'

export * from './api/plugins'

export * from './api/schedules'

export * from './api/projects'

export * from './api/git'

export * from './api/sessions'

export * from './api/runtime'

export * from './api/settings'

export * from './api/tts'

export * from './api/notifications'

export * from './api/attachments'
