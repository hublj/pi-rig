import { app, BrowserWindow, dialog, protocol, session, shell, webContents } from 'electron'
import { join, resolve } from 'node:path'
import { existsSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { ApplicationRevealQueue, activeShutdownWork, confirmAppClose, finishWindowClose, routeAllWindowsClosed, settleShutdown, shutdownPrompt, startupFailureDialog, type ShutdownPrompt } from './app-lifecycle'
import { boundedErrorMessage, firstAccepted } from './validation'
import { isAllowedBrowserUrl } from '../../src/lib/browser-url'
import { assertNoMcpAuthenticationCommand } from '../../src/lib/mcp-policy'
import { BROWSER_PARTITION, type AppMeta, type AppSettings, type AppUpdateState, type HarnessId, type AgentEventEnvelope, type ProviderAuthEvent } from '../../src/types/api'
import { AgentRpcManager, OMP_RPC_ADAPTER, PI_RPC_ADAPTER } from './agent-rpc'
import { installApplicationMenu, resolveMenuLocale } from './application-menu'
import { MainWindowController, popupApplicationMenu, setTitleBarTheme } from './main-window'
import { MacBackgroundController, shouldStartInBackground } from './background'
import { BrowserDownloadGuard } from './browser-downloads'
import { approveCustomSkinPath, isApprovedCustomSkinPath, watchCustomSkin } from './custom-skin'
import { registerRendererProtocol, resolveRendererUrl, RENDERER_CONTENT_SECURITY_POLICY } from './renderer-security'
import { installCrashGuards, writeCrashLog } from './crash-guard'
import { CuaDriverService } from './cua-driver'
import { KernelHealthService } from './kernel-health'
import { GitService } from './git'
import { GitAdvancedService } from './git-advanced'
import { harnessVisibility } from './model-visibility'
import { CheckoutService } from './checkouts'
import { registerIpc, type IpcRegistration } from './ipc'
import { HarnessDiscoveryService, reconcileActiveHarness } from './harness-discovery'
import { beginProcessShutdown, stopChildProcesses } from './process-utils'
import { PluginService, beginPluginDiscoveryShutdown } from './plugins'
import { bindRuntimeCapabilities, builtInCapabilities, extensionHarnessRuntimeEnvironment } from './capability-runtime'
import { OmpModelCatalogService } from './providers-omp'
import { PiModelCatalogService } from './providers-pi'
import { PACKAGED_SMOKE_READY_EVENT, packagedSmokeMarker, packagedSmokeMarkerPath, serializePackagedSmokeMarker } from './packaged-smoke'
import { ProjectService } from './projects'
import { SettingsService } from './settings'
import { resolveAgentShellPath, writeAgentShellSetting } from './agent-shell'
import { writePiSubagentSettings } from './pi-subagents-settings'
import { HARNESSES } from './harness'
import { ScheduledRunExecutor } from './schedules/executor'
import { AutomationService } from './schedules/service'
import { AgentScheduleBridge, createScheduleScopeResolver } from './schedules/agent-bridge'
import { logEvent, openAppLog } from './lib/app-log'
import { mirrorBundledSkill } from './lib/bundled-skill-mirror'
import { migrateLegacyUserData } from './lib/user-data-migration'
import { AgentBrowserBridge } from './browser/agent-bridge'
import { MediaBridge } from './media/agent-bridge'
import { MediaCredentials } from './media/credentials'
import { MediaService } from './media/service'
import { TtsService } from './tts/service'
import { AgentBrowserService } from './browser/agent-service'
import { stopProjectResources } from './browser/project-cleanup'
import { AgentCollaborationBridge } from './collaboration/agent-bridge'
import { AgentShellJobBridge } from './shell-jobs/agent-bridge'
import { configurePiRigAgentMessageSigning, loadOrCreatePiRigAgentMessageKey } from './collaboration/message-envelope'
import { bundledResourcePath, extensionInjection, resolveExtensionPath, type ExtensionCapability } from './extension-manifest'
import { ompSubagentPromptPath, readOmpSubagentPrompt, writeOmpSubagentPrompt } from './omp-subagent-prompt'
import { SessionService } from './sessions'
import { ompSessionServiceOptions } from './sessions/omp'
import { piSessionServiceOptions } from './sessions/pi'
import { type JsonStateStore, openDesktopStateStore } from './store'
import { WindowStateStore } from './window-state'
import { TerminalService } from './terminal'
import { RepositoryUseGate } from './repository-use-gate'
import { createManualUpdateCheck, getAutoUpdater, UpdateService } from './updates'
import { applyWindowsAppUserModelId, TurnNotificationService } from './notifications'
import { saveComposerImage } from './composer-attachments'

protocol.registerSchemesAsPrivileged([{ scheme: 'pirig', privileges: { standard: true, secure: true, supportFetchAPI: true } }])

let ipc: IpcRegistration | null = null
let ompAgents: AgentRpcManager | null = null
let piAgents: AgentRpcManager | null = null
let terminals: TerminalService | null = null
let downloads: BrowserDownloadGuard | null = null
let updateService: UpdateService | null = null
let turnNotifications: TurnNotificationService | null = null
let store: JsonStateStore | null = null
let automation: AutomationService | null = null
let agentScheduleBridges: AgentScheduleBridge[] = []
let agentBrowser: AgentBrowserService | null = null
let agentBrowserBridge: AgentBrowserBridge | null = null
let agentCollaborationBridge: AgentCollaborationBridge | null = null
let agentShellJobs: AgentShellJobBridge | null = null
let backgroundMode: MacBackgroundController | null = null
let shutdownStarted = false
let shutdownApproved = false
let confirmingShutdown = false
let checkingShutdownWork = false
let trustedRendererUrl = ''
let packagedSmokeMarkerFile: string | null = null
let startInBackground = false
let windowStateStore: WindowStateStore | null = null
const mainWindowState = () => (windowStateStore ??= new WindowStateStore(app.getPath('userData')))
const keepTestWindowsHidden = process.env.PIRIG_E2E_HIDE_WINDOWS === '1'

const windows = new MainWindowController({
  get shuttingDown() { return shutdownStarted },
  get shutdownApproved() { return shutdownApproved },
  get confirmingShutdown() { return confirmingShutdown },
  keepHidden: keepTestWindowsHidden,
  get rendererUrl() { return trustedRendererUrl },
  preloadPath: join(__dirname, '../preload/index.js'),
  get theme() { return store?.getSettings().theme },
  get zoomFactor() { return interfaceZoomFactor() },
  get menuLocale() { return resolveMenuLocale(store?.getSettings().locale, app.getLocale()) },
  get ipc() { return ipc },
  get background() { return backgroundMode },
  iconPath: appIconPath,
  approveGuest: (contents) => agentBrowser?.approveGuest(contents),
  cancelDownloads: (ownerId) => downloads?.cancelOwner(ownerId),
  killTerminals: async (ownerId) => { await terminals?.killOwner(ownerId) },
  requestClose: (window) => { void requestWindowClose(window) },
  windowState: { read: () => mainWindowState().read(), write: (geometry) => mainWindowState().write(geometry) },
  log: (message) => console.error(message),
})

installCrashGuards({
  logPath: () => {
    try { return join(app.getPath('userData'), 'crash.log') } catch { return null }
  },
  cleanupTimeoutMs: 10_000,
  cleanup: async () => {
    ompAgents?.beginShutdown()
    piAgents?.beginShutdown()
    beginProcessShutdown()
    await Promise.allSettled([terminals?.killAll() ?? Promise.resolve(), ompAgents?.stopAll() ?? Promise.resolve(), piAgents?.stopAll() ?? Promise.resolve(), stopChildProcesses()])
  },
})

/**
 * Whether bundled assets must be read from the packaged resources directory.
 * Electron can report `isPackaged: true` for a development launch (the packaged
 * flag follows the executable, while `process.defaultApp` still marks a bare
 * `electron .` run), so a default-app launch or a dev-server renderer URL always
 * counts as unpackaged. Without this, every bundled extension resolves under
 * `node_modules/electron/dist/resources`, where none of them exist.
 */
function isPackagedBuild(): boolean {
  return app.isPackaged && !process.defaultApp && !process.env.ELECTRON_RENDERER_URL
}

function resourcePath(...segments: string[]): string {
  return bundledResourcePath({ isPackaged: isPackagedBuild(), appPath: app.getAppPath(), resourcesPath: process.resourcesPath }, ...segments)
}

function appIconPath(): string { return resourcePath('icon.png') }

async function pendingShutdownPrompt(): Promise<ShutdownPrompt | null> {
  // A stale isStreaming flag is possible after a killed tool call. Ask the
  // harnesses for live state before deciding whether to interrupt the user.
  const [ompRuntimes, piRuntimes] = await Promise.all([
    ompAgents?.refreshLiveStates() ?? Promise.resolve([]),
    piAgents?.refreshLiveStates() ?? Promise.resolve([]),
  ])
  return shutdownPrompt(activeShutdownWork([...ompRuntimes, ...piRuntimes], automation?.hasActiveSchedules() ?? false))
}

/**
 * The one confirmation path for both ✕ and Quit: the dialog is async so agent
 * RPC, IPC, and schedule ticks keep running while it is open, and the approved
 * flag lets the programmatic quit through without re-asking.
 */
function requestShutdown(window: BrowserWindow | null, prompt: ShutdownPrompt): void {
  confirmingShutdown = true
  void confirmAppClose(window, prompt).then((approved) => {
    if (!approved) return
    shutdownApproved = true
    app.quit()
  }).catch((error: unknown) => {
    console.error(`PiRig close confirmation failed: ${boundedErrorMessage(error)}`)
  }).finally(() => { confirmingShutdown = false })
}

/**
 * Window close starts here because the native close event is synchronous.
 * The live-state probe and the dialog are awaited before the window is
 * allowed to go, so a stale streaming flag cannot produce a false prompt.
 */
async function requestWindowClose(window: BrowserWindow): Promise<void> {
  if (shutdownStarted || shutdownApproved || confirmingShutdown || checkingShutdownWork) return
  checkingShutdownWork = true
  try {
    const prompt = await pendingShutdownPrompt()
    if (!prompt) {
      shutdownApproved = true
      finishWindowClose(window, () => app.quit())
      return
    }
    confirmingShutdown = true
    try {
      if (!await confirmAppClose(window, prompt)) return
    } finally {
      confirmingShutdown = false
    }
    shutdownApproved = true
    finishWindowClose(window, () => app.quit())
  } catch (error: unknown) {
    console.error(`PiRig window close check failed: ${boundedErrorMessage(error)}`)
  } finally {
    checkingShutdownWork = false
  }
}

export function interfaceZoomFactor(): number {
  return (store?.getSettings().interfaceFontScale ?? 110) / 100
}

/**
 * App windows only: embedded browser guests and their views keep their own
 * zoom, so the app scale is applied through the window list rather than to
 * every webContents in the process.
 */
function applyInterfaceZoom(scale: number): void {
  for (const window of BrowserWindow.getAllWindows()) {
    if (window.isDestroyed()) continue
    const contents = window.webContents
    if (!contents.isDestroyed()) contents.setZoomFactor(scale / 100)
  }
}

function requestWindow(reason: 'activation' | 'second instance' | 'menu bar' | 'settings' | 'notification', afterOpen?: (window: BrowserWindow) => void): void {
  void windows.ensure().then((window) => {
    if (!window || shutdownStarted || window.isDestroyed()) return
    if (!keepTestWindowsHidden) {
      if (window.isMinimized()) window.restore()
      window.show()
      window.focus()
    }
    afterOpen?.(window)
  }).catch((error: unknown) => {
    if (!shutdownStarted) console.error(`PiRig failed to open a window after ${reason}: ${boundedErrorMessage(error)}`)
  })
}

function revealApplication(reason: 'activation' | 'second instance'): void {
  if (backgroundMode) backgroundMode.open()
  else requestWindow(reason)
}

async function bootstrap(): Promise<void> {
  const userDataPath = app.getPath('userData')
  migrateLegacyUserData(app.getPath('appData'), userDataPath)
  const logFile = openAppLog(join(userDataPath, 'logs'))
  logEvent('app', 'start', { version: app.getVersion(), packaged: isPackagedBuild(), appPath: app.getAppPath(), resourcesPath: process.resourcesPath, logFile })
  configurePiRigAgentMessageSigning(loadOrCreatePiRigAgentMessageKey(join(userDataPath, 'agent-message-signing.key')))
  const stateStore = await openDesktopStateStore(userDataPath)
  store = stateStore
  // The editable subagent prompt lives on disk so it survives kernel upgrades.
  // The file wins at startup: someone who opened it in a text editor meant it,
  // and pushing the saved settings over their edit would silently undo it.
  const subagentPromptOnDisk = await readOmpSubagentPrompt()
  if (subagentPromptOnDisk !== null && subagentPromptOnDisk !== stateStore.getSettings().ompSubagentPrompt) {
    await stateStore.update((state) => { state.settings.ompSubagentPrompt = subagentPromptOnDisk })
  } else if (subagentPromptOnDisk === null) {
    await writeOmpSubagentPrompt(stateStore.getSettings().ompSubagentPrompt)
  }
  backgroundMode = new MacBackgroundController({
    iconPath: appIconPath(),
    getSettings: () => stateStore.getSettings(),
    onOpen: () => requestWindow('menu bar'),
    onSettings: () => requestWindow('settings', () => {
      ipc?.broadcast('app:open-settings')
    }),
    onQuit: () => app.quit(),
    startInBackground,
  })
  const discovery = new HarnessDiscoveryService(() => stateStore.getSettings().runtimePaths)
  const initialHarnesses = await discovery.refresh()
  await reconcileActiveHarness(stateStore, initialHarnesses)
  if (shutdownStarted) return
  const ompExecutable = () => discovery.executable('omp')
  const piExecutable = () => discovery.executable('pi')
  // Both harnesses read sessions straight from JSONL; there is no live-CLI catalog.
  const ompSessions = new SessionService(stateStore, undefined, ompSessionServiceOptions())
  const piSessions = new SessionService(stateStore, undefined, piSessionServiceOptions())
  const ompProjects = new ProjectService(stateStore, () => windows.current, 'omp')
  const piProjects = new ProjectService(stateStore, () => windows.current, 'pi')
  const repositoryUseGate = new RepositoryUseGate()
  const checkouts: Record<HarnessId, CheckoutService> = {
    omp: new CheckoutService(() => stateStore.getSettings().checkoutStrategy, ompProjects, repositoryUseGate),
    pi: new CheckoutService(() => stateStore.getSettings().checkoutStrategy, piProjects, repositoryUseGate),
  }
  // Git and terminals are harness-agnostic: a cwd (or bound session) is valid
  // when any harness's own grants authorize it. The legacy kernel is consulted first so
  // legacy-only setups keep their exact behavior and error text.
  const authorizeEitherCwd = (cwd: string): Promise<string> =>
    firstAccepted([ompProjects, piProjects].map((project) => () => project.authorizeCwd(cwd)))
  const authorizeEitherReadOnlyCwd = (cwd: string): Promise<string> =>
    firstAccepted([ompProjects, piProjects].map((project) => () => project.authorizeReadOnlyCwd(cwd)))
  const requireEitherSessionPath = (path: string): Promise<string> =>
    firstAccepted([ompSessions, piSessions].map((service) => () => service.requireSessionPath(path)))
  const git = new GitService(authorizeEitherCwd, authorizeEitherReadOnlyCwd)
const gitAdvanced = new GitAdvancedService(git)

  const visibility = (harness: HarnessId) => harnessVisibility(stateStore.getSettings(), harness)
  const ompDisabledProviders = () => visibility('omp').disabledProviders
  const ompDisabledModels = () => visibility('omp').disabledModels
  const piDisabledProviders = () => visibility('pi').disabledProviders
  const piDisabledModels = () => visibility('pi').disabledModels
  const ompCatalog = new OmpModelCatalogService(ompExecutable)
  const piCatalog = new PiModelCatalogService(piExecutable)
  // The OMP manager exists whether or not the omp CLI is installed; starting a
  // runtime without it fails with the adapter's per-harness not-found error.
  const ompManager = new AgentRpcManager(
    ompExecutable,
    (cwd) => ompProjects.authorizeCwd(cwd),
    (path) => ompSessions.requireSessionPath(path),
    ompCatalog,
    ompDisabledProviders,
    OMP_RPC_ADAPTER,
    () => {
      const mode = stateStore.getSettings().ompApprovalMode
      return mode === 'inherit' ? undefined : mode
    },
  )
  ompManager.setDisabledModelsProvider(ompDisabledModels)
  ompManager.setWorkspaceUseProvider((cwd, owner, retireIfIdle) => repositoryUseGate.beginWorkspaceUse(cwd, owner, retireIfIdle))
  ompManager.setResidentSessionLimit(() => stateStore.getSettings().residentSessions)
  ompAgents = ompManager
  // Pi mirrors the OMP construction, minus the approval-mode getter: pi has no
  // permission system, so the manager keeps its default (undefined) override.
  const piManager = new AgentRpcManager(
    piExecutable,
    (cwd) => piProjects.authorizeCwd(cwd),
    (path) => piSessions.requireSessionPath(path),
    piCatalog,
    piDisabledProviders,
    PI_RPC_ADAPTER,
  )
  piManager.setDisabledModelsProvider(piDisabledModels)
  piManager.setWorkspaceUseProvider((cwd, owner, retireIfIdle) => repositoryUseGate.beginWorkspaceUse(cwd, owner, retireIfIdle))
  piManager.setResidentSessionLimit(() => stateStore.getSettings().residentSessions)
  piAgents = piManager
  ompSessions.bindRuntimeManager(ompManager)
  piSessions.bindRuntimeManager(piManager)
  terminals = new TerminalService(
    authorizeEitherCwd,
    () => stateStore.getSettings().terminalShell,
    requireEitherSessionPath,
    (cwd, owner) => repositoryUseGate.beginWorkspaceUse(cwd, owner),
  )
  ompProjects.bindProviders({
    sessions: () => ompSessions.list(undefined, true),
    branch: (cwd) => git.branch(cwd),
    stopProjectProcesses: async (roots) => {
      ompPlugins.evictProjects(roots)
      await stopProjectResources({ roots, sessions: () => ompSessions.list(undefined, true), runtimes: ompManager.list(), browser: agentBrowser,
        stopProcesses: () => Promise.all([ompManager.stopForProjectRoots(roots), terminals!.killForProjectRoots(roots)]),
      })
    },
  })
  piProjects.bindProviders({
    sessions: () => piSessions.list(undefined, true),
    branch: (cwd) => git.branch(cwd),
    stopProjectProcesses: async (roots) => {
      piPlugins.evictProjects(roots)
      await stopProjectResources({ roots, sessions: () => piSessions.list(undefined, true), runtimes: piManager.list(), browser: agentBrowser,
        stopProcesses: () => Promise.all([piManager.stopForProjectRoots(roots), terminals!.killForProjectRoots(roots)]),
      })
    },
  })
  downloads = new BrowserDownloadGuard(isAllowedBrowserUrl, app.getPath('downloads'))
  let refreshApplicationMenu: () => void = () => undefined
  // The Pi harness only knows the shells it searches itself; mirror the shell
  // the user picked in Settings into its settings.json before any session starts.
  const syncAgentShell = (value: AppSettings, allowReset: boolean): void => {
    try {
      const shellPath = resolveAgentShellPath(value.agentShellPath)
      // Startup never erases a shellPath the user set outside PiRig.
      if (shellPath === undefined && !allowReset) return
      writeAgentShellSetting(HARNESSES.pi.agentDir(homedir()), shellPath)
    } catch (error) {
      logEvent('agent-shell', 'write-failed', { message: boundedErrorMessage(error) })
    }
  }
  const syncPiSubagents = (value: AppSettings): void => {
    // Full is Pi's own default; leaving it untouched preserves a disableBuiltins
    // choice the user made outside PiRig until they explicitly pick a mode here.
    // A pinned subagent model still needs the write so the scope is enforced.
    const pinnedModel = value.modelRouting.pi.subagent || value.modelRouting.pi.main
    if (value.piSubagentMode === 'full' && !pinnedModel) return
    try {
      writePiSubagentSettings(HARNESSES.pi.agentDir(homedir()), value.piSubagentMode, pinnedModel)
    } catch (error) {
      logEvent('subagents', 'write-failed', { message: boundedErrorMessage(error) })
    }
  }
  const settings = new SettingsService(
    stateStore,
    (shell) => terminals!.validateShell(shell),
    () => downloads?.cancelAll(true),
    (previous, next) => {
      backgroundMode?.applySettings(previous, next)
      // The native menu is built in the main process, so a language change has
      // to rebuild it explicitly — the renderer catalog alone cannot reach it.
      if (previous.locale !== next.locale) refreshApplicationMenu()
      if (previous.agentShellPath !== next.agentShellPath) {
        syncAgentShell(next, true)
      }
      if (previous.customSkinPath !== next.customSkinPath) {
        syncCustomSkinWatch(next.customSkinPath)
      }
      if (previous.turnNotifications && !next.turnNotifications) turnNotifications?.clear()
    },
  )
  syncAgentShell(stateStore.getSettings(), false)
  syncPiSubagents(stateStore.getSettings())
  let stopCustomSkinWatch: (() => void) | null = null
  function syncCustomSkinWatch(path: string): void {
    stopCustomSkinWatch?.()
    stopCustomSkinWatch = path && isApprovedCustomSkinPath(path)
      ? watchCustomSkin(path, () => {
          for (const window of BrowserWindow.getAllWindows()) {
            if (!window.isDestroyed()) window.webContents.send('settings:custom-skin-changed')
          }
        })
      : null
  }
  approveCustomSkinPath(settings.get().customSkinPath)
  syncCustomSkinWatch(settings.get().customSkinPath)
  app.on('before-quit', () => {
    stopCustomSkinWatch?.()
    stopCustomSkinWatch = null
    turnNotifications?.dispose()
  })
  const cuaDriver = new CuaDriverService()
  // Read-only kernel health for the dedicated settings section; probes run only
  // when the panel asks, and honour the user's runtime path overrides.
  const kernelHealth = new KernelHealthService({ configuredPaths: () => stateStore.getSettings().runtimePaths })
  // The disabled-by-default integration probes PATH and may spawn a version
  // command. Defer that work until it is enabled or its settings UI is opened.
  if (stateStore.getSettings().computerUseEnabled) await cuaDriver.status()
  const browserProfile = session.fromPartition(BROWSER_PARTITION)
  browserProfile.on('will-download', (event, item, owner) => downloads?.handle(event, item, owner, settings.get().browserAskForDownloads))
  const scheduleSkillPath = isPackagedBuild()
    ? await mirrorBundledSkill(resourcePath('skills', 'pirig-schedules'), join(userDataPath, 'bundled-skills'))
    : resourcePath('skills', 'pirig-schedules')
  const browserSkillPath = resourcePath('skills', 'pirig-browser')
  const computerUseSkillPath = resourcePath('skills', 'pirig-computer-use', 'SKILL.md')
  const extensionPathContext = {
    isPackaged: isPackagedBuild(),
    appPath: app.getAppPath(),
    resourcesPath: process.resourcesPath,
  }
  const extensionPathFor = (harness: HarnessId, capability: ExtensionCapability): string =>
    resolveExtensionPath(extensionInjection(harness, capability).filename, extensionPathContext)
  const ompBrowserExtensionPath = extensionPathFor('omp', 'browser')
  const ompScheduleExtensionPath = extensionPathFor('omp', 'schedule')
  const ompAskUserExtensionPath = extensionPathFor('omp', 'askUser')
  const collaborationExtensionPath = extensionPathFor('omp', 'collaboration')
  const contextPrefixExtensionPath = extensionPathFor('omp', 'contextPrefix')
  const subagentGuardExtensionPath = extensionPathFor('omp', 'subagentGuard')
  const subagentRouteExtensionPath = extensionPathFor('omp', 'subagentRoute')
  const subagentPromptExtensionPath = extensionPathFor('omp', 'subagentPrompt')
  const mediaExtensionPath = extensionPathFor('omp', 'image')
  const compactionExtensionPath = extensionPathFor('omp', 'compaction')
  const piFastModeExtensionPath = extensionPathFor('pi', 'piFastMode')
  const shellOutputExtensionPath = extensionPathFor('pi', 'shellOutput')
  // Extensions are handed to external harness processes by absolute path, so a
  // wrong resource root surfaces only as "RPC exited". Record the resolved paths.
  logEvent('extensions', 'resolved', { appPath: app.getAppPath(), schedule: ompScheduleExtensionPath, piFastMode: piFastModeExtensionPath })
  const capabilitiesFor = async (harness: HarnessId) => {
    const settings = stateStore.getSettings()
    return builtInCapabilities(harness, {
      settings,
      paths: { scheduleSkill: scheduleSkillPath, scheduleExtension: ompScheduleExtensionPath, browserSkill: browserSkillPath, browserExtension: ompBrowserExtensionPath, askUserExtension: ompAskUserExtensionPath, computerUseSkill: computerUseSkillPath },
      driverStatus: settings.computerUseEnabled ? await cuaDriver.status() : undefined,
    })
  }
  const ompPlugins = new PluginService(ompExecutable, (path) => ompProjects.authorizeProjectRoot(path), {
    harness: 'omp', builtInSkills: () => capabilitiesFor('omp'),
  })
  const piPlugins = new PluginService(piExecutable, (path) => piProjects.authorizeProjectRoot(path), {
    harness: 'pi', builtInSkills: () => capabilitiesFor('pi'),
  })
  const ompScheduledRuns = new ScheduledRunExecutor(
    ompProjects,
    ompSessions,
    ompManager,
    ompCatalog,
    ompDisabledProviders,
    ompDisabledModels,
  )
  const piScheduledRuns = new ScheduledRunExecutor(
    piProjects,
    piSessions,
    piManager,
    piCatalog,
    piDisabledProviders,
    piDisabledModels,
  )
  const scheduledRuns: Record<HarnessId, ScheduledRunExecutor> = { omp: ompScheduledRuns, pi: piScheduledRuns }
  const schedules = new AutomationService(stateStore, {
    validateTarget: (target, harness) => scheduledRuns[harness].validateTarget(target),
    validateExecution: (execution, harness) => scheduledRuns[harness].validateExecution(execution),
    validatePrompt: assertNoMcpAuthenticationCommand,
    run: (task) => scheduledRuns[task.harness].run(task),
  })
  automation = schedules
  const ompScheduleBridge = new AgentScheduleBridge({
    service: schedules,
    harness: 'omp',
    skillPath: scheduleSkillPath,
    resolveScope: createScheduleScopeResolver({ harness: 'omp', projects: ompProjects, sessions: ompSessions }),
  })
  const piScheduleBridge = new AgentScheduleBridge({
    service: schedules,
    harness: 'pi',
    skillPath: scheduleSkillPath,
    resolveScope: createScheduleScopeResolver({ harness: 'pi', projects: piProjects, sessions: piSessions }),
  })
  const browserService = new AgentBrowserService({
    getGuest: (webContentsId) => {
      const contents = webContents.fromId(webContentsId)
      return contents && !contents.isDestroyed() ? contents : undefined
    },
  })
  agentBrowser = browserService
  const browserBridge = new AgentBrowserBridge({ service: browserService, terminals, extensionPath: ompBrowserExtensionPath, skillPath: browserSkillPath })
  // Image keys are deliberately outside settings so they never reach a renderer.
  const mediaCredentials = new MediaCredentials(join(app.getPath('userData'), 'media-keys.json'))
  const mediaService = new MediaService({ credentials: mediaCredentials, settings: () => stateStore.getSettings() })
  const mediaBridge = new MediaBridge({ service: mediaService, extensionPath: mediaExtensionPath })
  // Speech endpoint keys get their own file for the same reason image keys do.
  const ttsCredentials = new MediaCredentials(join(app.getPath('userData'), 'tts-keys.json'))
  const ttsService = new TtsService(settings, ttsCredentials)
  const collaborationBridge = new AgentCollaborationBridge({
    extensionPath: collaborationExtensionPath,
    sessions: { omp: ompSessions, pi: piSessions },
    agents: { omp: ompManager, pi: piManager },
    catalogs: { omp: ompCatalog, pi: piCatalog },
    disabledProviders: { omp: ompDisabledProviders, pi: piDisabledProviders },
    disabledModels: { omp: ompDisabledModels, pi: piDisabledModels },
    lastSelectedModel: {
      omp: () => stateStore.getSettings().lastSelectedModels.omp,
      pi: () => stateStore.getSettings().lastSelectedModels.pi,
    },
    subsessionModel: {
      omp: () => stateStore.getSettings().modelRouting.omp.subsession || stateStore.getSettings().modelRouting.omp.main,
      pi: () => stateStore.getSettings().modelRouting.pi.subsession || stateStore.getSettings().modelRouting.pi.main,
    },
  })
  const shellJobs = new AgentShellJobBridge()
  await Promise.all([
    ompScheduleBridge.start(),
    piScheduleBridge.start(),
    browserBridge.start(),
    collaborationBridge.start(),
    mediaBridge.start(),
    shellJobs.start(),
  ])
  agentScheduleBridges = [ompScheduleBridge, piScheduleBridge]
  agentBrowserBridge = browserBridge
  agentCollaborationBridge = collaborationBridge
  agentShellJobs = shellJobs
  const revokeRuntimeCapabilities = (environment: NodeJS.ProcessEnv, runtimeScheduleBridge: AgentScheduleBridge): void => {
    const claims: Array<[string, { revoke(token: string | undefined): boolean }, string | undefined]> = [
      ['schedule', runtimeScheduleBridge, environment.PIRIG_SCHEDULE_TOKEN],
      ['browser', browserBridge, environment.PIRIG_BROWSER_TOKEN],
      ['collaboration', collaborationBridge, environment.PIRIG_COLLABORATION_TOKEN],
      ['media', mediaBridge, environment.PIRIG_MEDIA_TOKEN],
      ['shellJobs', shellJobs, environment.PIRIG_SHELL_JOB_TOKEN],
    ]
    for (const [name, bridge, token] of claims) {
      try { bridge.revoke(token) } catch (error) {
        console.error(`PiRig failed to revoke ${name} runtime capability: ${boundedErrorMessage(error)}`)
      }
    }
  }
  // OMP runtimes get the same capability-scoped brokers through OMP-flavored
  // extensions. OMP has no --skill flag, so their tool descriptions carry the
  // app-specific usage guidance while OMP's own skills stay discovery-based.
  const capabilityExtensionPaths = {
    schedule: ompScheduleExtensionPath,
    browser: ompBrowserExtensionPath,
    askUser: ompAskUserExtensionPath,
    subagentGuard: subagentGuardExtensionPath,
    subagentRoute: subagentRouteExtensionPath,
    subagentPrompt: subagentPromptExtensionPath,
    image: mediaExtensionPath,
    compaction: compactionExtensionPath,
  }
  ompManager.setRuntimeEnvironmentProvider((scope) => extensionHarnessRuntimeEnvironment(scope, {
    harness: 'omp', settings: stateStore.getSettings(), extensionPaths: capabilityExtensionPaths,
    scheduleBridge: ompScheduleBridge, browserBridge, collaborationBridge, mediaBridge, shellJobs, cuaDriver, computerUseSkillPath, contextPrefixExtensionPath, subagentGuardExtensionPath,
    subagentRouteExtensionPath, ompSubagentModel: stateStore.getSettings().modelRouting.omp.subagent || stateStore.getSettings().modelRouting.omp.main,
    ompSubagentPromptFile: ompSubagentPromptPath(),
  }))
  ompManager.setRuntimeStartListener((environment, info) => bindRuntimeCapabilities(environment, info, {
    scheduleBridge: ompScheduleBridge, browserBridge, collaborationBridge, mediaBridge, shellJobs,
  }))
  ompManager.setRuntimeEndListener((environment) => revokeRuntimeCapabilities(environment, ompScheduleBridge))
  // Pi runtimes receive the identical capability surface: pi's extension API
  // is the ancestor of OMP's, so the omp-work-* files are shared by design.
  piManager.setRuntimeEnvironmentProvider((scope) => extensionHarnessRuntimeEnvironment(scope, {
    harness: 'pi', settings: stateStore.getSettings(), extensionPaths: capabilityExtensionPaths,
    scheduleBridge: piScheduleBridge, browserBridge, collaborationBridge, mediaBridge, shellJobs, cuaDriver, computerUseSkillPath, contextPrefixExtensionPath, subagentGuardExtensionPath,
    subagentRouteExtensionPath,
    piFastModeExtensionPath, shellOutputExtensionPath,
  }))
  piManager.setRuntimeStartListener((environment, info) => bindRuntimeCapabilities(environment, info, {
    scheduleBridge: piScheduleBridge, browserBridge, collaborationBridge, mediaBridge, shellJobs,
  }))
  piManager.setRuntimeEndListener((environment) => revokeRuntimeCapabilities(environment, piScheduleBridge))
  if (shutdownStarted) return
  const meta: AppMeta = {
    version: app.getVersion(),
    platform: process.platform,
    homeDir: homedir(),
    harnesses: initialHarnesses,
  }
  const updates = new UpdateService(getAutoUpdater(), {
    // A packaged build with no app-update.yml has no update feed to talk to;
    // checking anyway only produces a permanent "update failed" banner.
    enabled: app.isPackaged && existsSync(join(process.resourcesPath, 'app-update.yml')),
    confirmInstall: async () => {
      if (shutdownStarted || confirmingShutdown) return false
      confirmingShutdown = true
      try {
        const prompt = await pendingShutdownPrompt()
        const window = windows.current && !windows.current.isDestroyed() && windows.current.isVisible() ? windows.current : null
        if (prompt && !await confirmAppClose(window, prompt)) return false
        if (shutdownStarted) return false
        shutdownApproved = true
        return true
      } finally { confirmingShutdown = false }
    },
    onInstallAborted: () => { shutdownApproved = false },
  })
  updateService = updates
  const refreshHarnesses = async () => {
    const harnesses = await discovery.refresh()
    const currentSettings = await reconcileActiveHarness(stateStore, harnesses)
    meta.harnesses = harnesses
    return { meta: structuredClone(meta), settings: currentSettings }
  }
  trustedRendererUrl = resolveRendererUrl({ isPackaged: app.isPackaged, rendererRoot: resolve(__dirname, '../renderer'), developmentUrl: process.env.ELECTRON_RENDERER_URL })
  turnNotifications = new TurnNotificationService({
    getWindow: () => windows.current,
    getSettings: () => stateStore.getSettings(),
    openSession: (sessionFile) => requestWindow('notification', () => {
      ipc?.broadcast('notifications:open-session', { sessionFile })
    }),
  })
  ipc = registerIpc({
    meta, refreshHarnesses, checkouts, terminals, git, gitAdvanced, settings, updates, notifications: turnNotifications, cuaDriver, kernelHealth, schedules, browser: browserService,
    media: { credentials: mediaCredentials, service: mediaService },
    tts: { credentials: ttsCredentials, service: ttsService },
    composerAttachments: { saveImage: saveComposerImage.bind(null, join(userDataPath, 'attachments')) },
    popupApplicationMenu, setTitleBarTheme,
    omp: { projects: ompProjects, sessions: ompSessions, agents: ompManager, catalog: ompCatalog, plugins: ompPlugins },
    pi: { projects: piProjects, sessions: piSessions, agents: piManager, catalog: piCatalog, plugins: piPlugins },
    shellJobs,
    applyInterfaceZoom,
  }, trustedRendererUrl)
  // Both managers share the one renderer forwarding path: envelopes carry the
  // runtimeId and RuntimeInfo carries the harness, so the renderer can route.
  const forwardAgentEvent = (envelope: AgentEventEnvelope): void => {
    if (!shutdownStarted) ipc?.broadcast('agent:event', envelope)
  }
  ompManager.setEventSink(forwardAgentEvent)
  piManager.setEventSink(forwardAgentEvent)
  shellJobs.setEventSink(forwardAgentEvent)
  updates.setEventSink((state: AppUpdateState) => {
    if (!shutdownStarted) ipc?.broadcast('updates:changed', state)
  })
  const installMenu = (): void => {
    installApplicationMenu({
      appName: 'PiRig',
      updatesEnabled: updates.isEnabled(),
      locale: settings.get().locale,
      closeWindow: () => {
        const window = windows.current
        if (!window || window.isDestroyed()) app.quit()
        else window.close()
      },
      checkForUpdates: createManualUpdateCheck(() => updates.check(), async (notification) => {
        await dialog.showMessageBox({
          type: notification.type,
          title: 'PiRig',
          message: notification.message,
          detail: notification.detail,
        })
      }),
    })
  }
  refreshApplicationMenu = installMenu
  installMenu()
  backgroundMode.start()
  const window = await windows.ensure()
  if (shutdownStarted) return
  if (packagedSmokeMarkerFile) {
    await runPackagedSmoke(window, packagedSmokeMarkerFile)
    return
  }
  updates.start()
  await schedules.start()
}

/**
 * Reports packaged readiness once the trusted renderer has completed an
 * authorized IPC round trip, then quits. The launcher owns the deadline, so
 * nothing here polls or waits on a timer.
 */
async function runPackagedSmoke(window: BrowserWindow | null, markerPath: string): Promise<void> {
  if (!window || window.isDestroyed()) throw new Error('Packaged smoke mode could not open the renderer window')
  if (!ipc) throw new Error('Packaged smoke mode has no registered IPC surface to observe')
  await ipc.whenRendererReady
  const marker = serializePackagedSmokeMarker(packagedSmokeMarker(trustedRendererUrl, app.getVersion()))
  await writeFile(markerPath, marker, { encoding: 'utf8', flag: 'wx', mode: 0o600 })
  console.log(`${PACKAGED_SMOKE_READY_EVENT} ${trustedRendererUrl}`)
  shutdownApproved = true
  app.quit()
}

const revealQueue = new ApplicationRevealQueue(revealApplication, () => shutdownStarted)
const hasSingleInstanceLock = app.requestSingleInstanceLock()
if (!hasSingleInstanceLock) app.quit()
else {
  app.on('second-instance', () => revealQueue.request('second instance'))
  app.on('activate', () => {
    if (!windows.current || windows.current.isDestroyed() || !windows.current.isVisible()) revealQueue.request('activation')
  })
}
if (hasSingleInstanceLock) void app.whenReady().then(async () => {
  // Parsed from the first instance's own argv only: a second-instance command
  // line must never be able to make a running application write a marker and quit.
  const requestedSmokeMarker = packagedSmokeMarkerPath(process.argv)
  if (requestedSmokeMarker) {
    if (!app.isPackaged) throw new Error('Packaged smoke mode is only available in packaged builds')
    packagedSmokeMarkerFile = requestedSmokeMarker
  }
  applyWindowsAppUserModelId()
  if (app.isPackaged) registerRendererProtocol(resolve(__dirname, '../renderer'))
  let wasOpenedAtLogin = false
  if (process.platform === 'darwin' && app.isPackaged) {
    try { wasOpenedAtLogin = app.getLoginItemSettings().wasOpenedAtLogin } catch { /* The explicit flag remains available if the OS lookup fails. */ }
  }
  startInBackground = shouldStartInBackground(process.argv, wasOpenedAtLogin)
  if (process.platform === 'darwin') {
    app.setActivationPolicy(startInBackground ? 'accessory' : 'regular')
    if (!startInBackground) app.dock?.setIcon(appIconPath())
  }
  const browserSession = session.defaultSession
  browserSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
  browserSession.setPermissionCheckHandler(() => false)
  const browserProfile = session.fromPartition(BROWSER_PARTITION)
  browserProfile.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false))
  browserProfile.setPermissionCheckHandler(() => false)
  if (app.isPackaged) {
    browserSession.webRequest.onHeadersReceived((details, callback) => {
      callback({
        responseHeaders: {
          ...details.responseHeaders,
          'Content-Security-Policy': [RENDERER_CONTENT_SECURITY_POLICY],
        },
      })
    })
  }
  await bootstrap()
  revealQueue.startupComplete()
}).catch((error: unknown) => {
  writeCrashLog(() => join(app.getPath('userData'), 'crash.log'), 'startup', error)
  const failureDialog = startupFailureDialog(error)
  if (failureDialog) dialog.showErrorBox(failureDialog.title, failureDialog.detail)
  if (!shutdownStarted) console.error(`PiRig failed to start: ${boundedErrorMessage(error)}`)
  app.quit()
})

app.on('window-all-closed', () => {
  routeAllWindowsClosed(shutdownStarted, backgroundMode, () => app.quit())
})

app.on('before-quit', (event) => {
  if (shutdownStarted) return
  if (!shutdownApproved) {
    event.preventDefault()
    if (confirmingShutdown || checkingShutdownWork) return
    checkingShutdownWork = true
    void pendingShutdownPrompt().then((prompt) => {
      if (shutdownStarted) return
      if (prompt) {
        if (!confirmingShutdown) requestShutdown(windows.current && !windows.current.isDestroyed() && windows.current.isVisible() ? windows.current : null, prompt)
        return
      }
      shutdownApproved = true
      app.quit()
    }).catch((error: unknown) => {
      console.error(`PiRig close check failed: ${boundedErrorMessage(error)}`)
      if (!shutdownStarted) {
        shutdownApproved = true
        app.quit()
      }
    }).finally(() => { checkingShutdownWork = false })
    return
  }
  event.preventDefault()
  shutdownStarted = true

  const registration = ipc
  ipc = null
  registration?.dispose()
  backgroundMode?.dispose()
  updateService?.dispose()
  ompAgents?.beginShutdown()
  piAgents?.beginShutdown()
  beginProcessShutdown()
  beginPluginDiscoveryShutdown()
  downloads?.cancelAll()
  agentBrowser?.beginShutdown()
  void settleShutdown([
    ...agentScheduleBridges.map((bridge) => bridge.stop()),
    agentBrowserBridge?.stop() ?? Promise.resolve(),
    agentCollaborationBridge?.stop() ?? Promise.resolve(),
    agentShellJobs?.stop() ?? Promise.resolve(),
    automation?.stop() ?? Promise.resolve(),
    terminals?.killAll() ?? Promise.resolve(),
    ompAgents?.stopAll() ?? Promise.resolve(),
    piAgents?.stopAll() ?? Promise.resolve(),
    stopChildProcesses(),
  ], { drain: async () => { await store?.beginShutdown() } }).finally(() => app.quit())
})
