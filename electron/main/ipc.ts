import { BrowserWindow, ipcMain, shell, type IpcMainEvent, type IpcMainInvokeEvent, type WebContents } from 'electron'
import { homedir } from 'node:os'
import { sanitizeTitleBarTint, type TitleBarTint } from './main-window'
import { APPLICATION_MENU_NAMES, HARNESS_IDS, THEME_MODES, type ApplicationMenuName, type AppMeta, type AppSettings, type HarnessId, type SessionChangeEvent, type ThemeMode, type TtsEndpoint, ttsCredentialFields } from '../../src/types/api'
import type { AgentRpcManager } from './agent-rpc'
import { assertRendererCommand } from './agent-rpc/command-schema'
import type { GitService } from './git'
import type { GitAdvancedService } from './git-advanced'
import type { CuaDriverService } from './cua-driver'
import type { KernelHealthService } from './kernel-health'
import { HARNESS_VISIBILITY_KEYS, harnessVisibility, withModelVisibility } from './model-visibility'
import type { ModelCatalogProvider } from './model-catalog'
import type { PluginService } from './plugins'
import type { ProjectService } from './projects'
import type { CheckoutService } from './checkouts'
import type { SettingsService } from './settings'
import { DEFAULT_AGENT_SHELL_DEPS, detectAgentShells } from './agent-shell'
import { writePiSubagentSettings } from './pi-subagents-settings'
import { writeOmpSubagentPrompt } from './omp-subagent-prompt'
import { HARNESSES } from './harness'
import type { AutomationService } from './schedules/service'
import type { SessionService } from './sessions'
import type { TerminalService } from './terminal'
import type { UpdateService } from './updates'
import type { TurnNotificationService } from './notifications'
import type { AgentBrowserService } from './browser/agent-service'
import type { AgentShellJobBridge } from './shell-jobs/agent-bridge'
import type { MediaCredentials } from './media/credentials'
import { assertUsableMediaKey } from './media/credentials'
import type { MediaService } from './media/service'
import type { TtsService } from './tts/service'
import type { SavedComposerImage } from '../../src/types/api/attachments'
import { EDGE_VOICES } from './tts/voices'
import { createKeyedMutex } from './lib/async'
import { appLogFile, logEvent } from './lib/app-log'
import { deleteCustomProvider, probeCustomModels, readCustomProviders, saveCustomProvider } from './custom-providers'
import { chooseCustomSkin, customSkinReadPath, isApprovedCustomSkinPath, readCustomSkinFile } from './custom-skin'
import type { CustomModelProbeRequest, CustomProviderSaveInput } from '../../src/types/api/custom-providers'
import { boundedErrorMessage, firstAccepted, isOneOf, rejectUnknownKeys, requireBoolean, requireExistingPath, requireRecord, requireString, requireWebUrl } from './validation'

interface Services {
  meta: AppMeta
  refreshHarnesses(): Promise<{ meta: AppMeta; settings: ReturnType<SettingsService['get']> }>
  popupApplicationMenu(sender: WebContents, menu: ApplicationMenuName, x: number, y: number): boolean
  setTitleBarTheme(sender: WebContents, theme: Exclude<ThemeMode, 'system'>, tint?: TitleBarTint): boolean
  checkouts: Record<HarnessId, CheckoutService>
  terminals: TerminalService
  git: GitService
  gitAdvanced: GitAdvancedService
  settings: SettingsService
  updates: UpdateService
  notifications: TurnNotificationService
  cuaDriver: CuaDriverService
  kernelHealth: KernelHealthService
  schedules: AutomationService
  browser: AgentBrowserService
  /** Real shell PIDs reported by the Pi shell extension; cancelled before falling back to a runtime abort. */
  shellJobs?: AgentShellJobBridge
  /** Image endpoints: `service` draws, `credentials` owns the keys the renderer must never see. */
  media: { credentials: MediaCredentials; service: MediaService }
  /** Read-aloud: `service` synthesises, `credentials` owns speech endpoint keys. */
  tts: { credentials: MediaCredentials; service: TtsService }
  /** Oversized composer images are saved by the main process; only their path reaches the harness. */
  composerAttachments: { saveImage(raw: unknown): Promise<SavedComposerImage> }
  /** OMP-harness counterparts; always constructed, even when the omp CLI is absent. */
  omp: HarnessServices
  /** Pi-harness counterparts; always constructed, even when the pi CLI is absent. */
  pi: HarnessServices
  /** Applies the persisted interface scale to every live app renderer. */
  applyInterfaceZoom?(scale: number): void
}

interface HarnessServices {
  projects: ProjectService
  sessions: SessionService
  agents: AgentRpcManager
  catalog: ModelCatalogProvider
  plugins: PluginService
}

/** Strict enum gate for the untrusted optional harness argument; absence means 'omp'. */
/** The credential boxes a stored speech secret already fills, with values. */
async function readStoredSecrets(credentials: MediaCredentials, endpoint: TtsEndpoint): Promise<Record<string, string>> {
  const stored = await credentials.read(endpoint.id)
  if (!stored) return {}
  try {
    const parsed: unknown = JSON.parse(stored)
    if (typeof parsed !== 'object' || parsed === null) return {}
    const record = parsed as Record<string, unknown>
    const values: Record<string, string> = {}
    for (const field of ttsCredentialFields(endpoint.protocol)) {
      const value = record[field.key]
      if (typeof value === 'string' && value) values[field.key] = value
    }
    return values
  } catch {
    return {}
  }
}

function requireHarness(value: unknown): HarnessId {
  if (value === undefined) return 'omp'
  if (isOneOf(HARNESS_IDS, value)) return value
  throw new TypeError('Invalid harness')
}

function requireApplicationMenu(value: unknown): ApplicationMenuName {
  if (isOneOf(APPLICATION_MENU_NAMES, value)) return value
  throw new TypeError('Invalid application menu')
}

function requireMenuCoordinate(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 10_000) throw new TypeError('Invalid menu coordinate')
  return Math.round(value)
}

function requireResolvedTheme(value: unknown): Exclude<ThemeMode, 'system'> {
  if (isOneOf(THEME_MODES, value) && value !== 'system') return value
  throw new TypeError('Invalid resolved theme')
}

type IpcEvent = IpcMainInvokeEvent | IpcMainEvent

export function isTrustedRendererUrl(url: string, expectedRendererUrl: string): boolean {
  try {
    const actual = new URL(url)
    const expected = new URL(expectedRendererUrl)
    // Fragments never cross the document/security boundary; allow in-document anchors only.
    actual.hash = ''
    expected.hash = ''
    return actual.href === expected.href
  } catch { return false }
}

export function isTrustedContents(contents: WebContents, expectedUrl: string): boolean {
  if (contents.isDestroyed()) return false
  try { return isTrustedRendererUrl(contents.getURL(), expectedUrl) && isTrustedRendererUrl(contents.mainFrame.url, expectedUrl) } catch { return false }
}

function sendToTrustedRenderer(contents: WebContents | undefined, expectedUrl: string, channel: string, ...payload: unknown[]): void {
  if (!contents || !isTrustedContents(contents, expectedUrl)) return
  try { contents.send(channel, ...payload) } catch (error) {
    console.warn(`PiRig renderer delivery failed (${channel}): ${boundedErrorMessage(error)}`)
  }
}

export interface IpcRegistration {
  broadcast(channel: string, ...payload: unknown[]): void
  authorize(webContents: WebContents): void
  revoke(webContentsId: number): void
  dispose(): void
  /**
   * Signals that the main process re-detected the harnesses on its own (a
   * legacy-kernel start recovery). The renderer then reloads harness status the way
   * Settings' Refresh does.
   */
  notifyHarnessesChanged(): void
  /**
   * Resolves on the renderer bootstrap's first `app:get-meta` invoke, which
   * only reaches its handler once `verify` has admitted an authorized sender on
   * the trusted main frame. Nothing else observes it, so no verification work
   * is added to the shared invoke path.
   */
  whenRendererReady: Promise<void>
}

let activeIpcRegistration: IpcRegistration | null = null

export function registerIpc(services: Services, expectedRendererUrl: string): IpcRegistration {
  if (activeIpcRegistration) {
    console.warn('registerIpc called while a previous registration was still active; disposing the previous registration')
    activeIpcRegistration.dispose()
  }
  const authorized = new Map<number, WebContents>()
  const invokeChannels: string[] = []
  const eventChannels: string[] = []
  let closed = false
  let announceRendererReady: (() => void) | null = null
  const whenRendererReady = new Promise<void>((resolve) => { announceRendererReady = resolve })

  const verify = (event: IpcEvent): void => {
    if (closed || authorized.get(event.sender.id) !== event.sender || !isTrustedContents(event.sender, expectedRendererUrl)
      || event.senderFrame !== event.sender.mainFrame) throw new Error('IPC sender is not authorized')
  }
  const handle = (channel: string, listener: (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown | Promise<unknown>): void => {
    ipcMain.removeHandler(channel)
    ipcMain.handle(channel, async (event, ...args) => {
      try {
        verify(event)
        return await listener(event, ...args)
      } catch (error) {
        logEvent('ipc', `failed ${channel}`, error)
        throw error
      }
    })
    invokeChannels.push(channel)
  }
  const on = (channel: string, listener: (event: IpcMainEvent, ...args: unknown[]) => void): void => {
    const wrapped = (event: IpcMainEvent, ...args: unknown[]) => {
      try { verify(event); listener(event, ...args) } catch (error) { console.warn(`Rejected ${channel}:`, error instanceof Error ? error.message : error) }
    }
    // Symmetric with handle(): these are private fixed channels, so any prior listener is stale.
    ipcMain.removeAllListeners(channel)
    ipcMain.on(channel, wrapped)
    eventChannels.push(channel)
  }

  const projectServices: Record<HarnessId, ProjectService> = { omp: services.omp.projects, pi: services.pi.projects }
  const sessionServices: Record<HarnessId, SessionService> = { omp: services.omp.sessions, pi: services.pi.sessions }
  const agentManagers: Record<HarnessId, AgentRpcManager> = { omp: services.omp.agents, pi: services.pi.agents }
  const pluginServices: Record<HarnessId, PluginService> = { omp: services.omp.plugins, pi: services.pi.plugins }
  const projectsFor = (harness: HarnessId): ProjectService => projectServices[harness]
  const checkoutsFor = (harness: HarnessId): CheckoutService => services.checkouts[harness]
  const sessionsFor = (harness: HarnessId): SessionService => sessionServices[harness]
  const agentsFor = (harness: HarnessId): AgentRpcManager => agentManagers[harness]
  const pluginsFor = (harness: HarnessId): PluginService => pluginServices[harness]
  // Runtime ids route by ownership; ids no manager owns fall through to the
  // OMP manager so requireRuntime keeps its exact not-found semantics.
  const agentsForRuntime = (runtimeId: unknown): AgentRpcManager => {
    if (typeof runtimeId === 'string') {
      for (const manager of [services.omp.agents, services.pi.agents]) if (manager.has(runtimeId)) return manager
    }
    return services.omp.agents
  }
  /**
   * Routes a session file to the harness whose validated session root contains
   * it, using each service's own canonicalizing path authorization (never
   * substring checks). Paths no root accepts rethrow the legacy error, so
   * rejection shape and text are unchanged.
   */
  const sessionsForPath = (filePath: unknown): Promise<{ harness: HarnessId; service: SessionService }> =>
    firstAccepted((['omp', 'pi'] as const).map((harness) => async () => {
      const service = sessionServices[harness]
      await service.requireSessionPath(filePath)
      return { harness, service }
    }))
  /** OMP and pi credentials stay CLI-owned; desktop-only visibility is routed separately below. */
  const legacyProviderUnavailable = (): never => {
    throw new Error('Provider authentication is managed by the harness CLI')
  }

  handle('app:get-meta', () => {
    announceRendererReady?.()
    announceRendererReady = null
    return services.meta
  })
  handle('app:refresh-harnesses', () => services.refreshHarnesses())
  // Read-only kernel report; anything but an explicit true is a cached read.
  handle('kernel:health', (_event, force) => services.kernelHealth.report(force === true))
  handle('app:popup-menu', (event, menu, x, y) => services.popupApplicationMenu(event.sender, requireApplicationMenu(menu), requireMenuCoordinate(x), requireMenuCoordinate(y)))
  handle('app:set-title-bar-theme', (event, theme, tint) => services.setTitleBarTheme(event.sender, requireResolvedTheme(theme), sanitizeTitleBarTint(tint)))
  handle('app:open-external', async (_event, url) => {
    try { await shell.openExternal(requireWebUrl(url, { mailto: true }), { activate: true }); return true } catch (error) {
      console.warn('Rejected app:open-external:', error instanceof Error ? error.message : error)
      return false
    }
  })
  handle('app:open-log-folder', () => {
    const file = appLogFile()
    if (!file) return false
    try { shell.showItemInFolder(file); return true } catch { return false }
  })
  handle('app:open-path', async (_event, path) => {
    let requested: string
    try { requested = await requireExistingPath(path) } catch (error) {
      console.warn('Rejected app:open-path:', error instanceof Error ? error.message : error)
      return false
    }
    const authorizations: Array<() => Promise<string> | string> = [
      () => services.omp.projects.authorizePath(requested),
      () => services.omp.sessions.requireSessionPath(requested),
      () => services.omp.plugins.authorizeReveal(requested),
      () => services.pi.projects.authorizePath(requested),
      () => services.pi.sessions.requireSessionPath(requested),
      () => services.pi.plugins.authorizeReveal(requested),
    ]
    let authorized: string
    try { authorized = await firstAccepted(authorizations) } catch {
      console.warn('Rejected app:open-path: no authorization domain covers the path')
      return false
    }
    try {
      const failure = await shell.openPath(authorized)
      if (failure) {
        console.warn('Rejected app:open-path:', failure)
        return false
      }
      return true
    } catch (error) {
      console.warn('Rejected app:open-path:', error instanceof Error ? error.message : error)
      return false
    }
  })
  handle('app:reveal-path', async (_event, path) => {
    let requested: string
    try { requested = await requireExistingPath(path) } catch (error) {
      console.warn('Rejected app:reveal-path:', error instanceof Error ? error.message : error)
      return false
    }
    const authorizations: Array<() => Promise<string> | string> = [
      () => services.omp.projects.authorizePath(requested),
      () => services.omp.sessions.requireSessionPath(requested),
      () => services.omp.plugins.authorizeReveal(requested),
      () => services.pi.projects.authorizePath(requested),
      () => services.pi.sessions.requireSessionPath(requested),
      () => services.pi.plugins.authorizeReveal(requested),
    ]
    let authorized: string
    try { authorized = await firstAccepted(authorizations) } catch {
      console.warn('Rejected app:reveal-path: no authorization domain covers the path')
      return false
    }
    try { shell.showItemInFolder(authorized); return true } catch (error) {
      console.warn('Rejected app:reveal-path:', error instanceof Error ? error.message : error)
      return false
    }
  })
  handle('updates:get-state', () => services.updates.getState())
  handle('updates:check', () => services.updates.check())
  handle('updates:download-and-install', () => services.updates.downloadAndInstall())

  handle('notifications:turn-complete', (_event, raw) => {
    const record = requireRecord(raw, 'notification')
    rejectUnknownKeys(record, ['sessionFile', 'title', 'body', 'visible'], 'notification')
    return services.notifications.turnComplete({
      sessionFile: requireString(record.sessionFile, 'sessionFile', { min: 1, max: 4096 }),
      title: requireString(record.title, 'title', { max: 500 }),
      body: requireString(record.body, 'body', { max: 1000 }),
      visible: requireBoolean(record.visible, 'visible'),
    })
  })
  handle('notifications:clear', () => services.notifications.clear())
  handle('notifications:acknowledge', (_event, sessionFile) => services.notifications.acknowledge(requireString(sessionFile, 'sessionFile', { min: 1, max: 4096 })))

  handle('projects:list', (_event, harness) => projectsFor(requireHarness(harness)).list())
  handle('projects:list-files', (_event, root, harness, mode) => projectsFor(requireHarness(harness)).listFiles(root, mode))
  handle('projects:list-checkouts', (_event, projectId, harness) => checkoutsFor(requireHarness(harness)).list(projectId))
  handle('projects:execute-checkout', (_event, projectId, action, harness) => checkoutsFor(requireHarness(harness)).execute(projectId, action))
  handle('projects:add', (_event, harness) => projectsFor(requireHarness(harness)).add())
handle('projects:clone', (_event, url, harness) => projectsFor(requireHarness(harness)).clone(url))
  handle('projects:grant-inferred', (_event, path, harness) => projectsFor(requireHarness(harness)).grantInferred(path))
  handle('projects:remove', (_event, id, harness) => projectsFor(requireHarness(harness)).remove(id))
  handle('projects:touch', (_event, id, harness) => projectsFor(requireHarness(harness)).touch(id))
  handle('projects:pin', (_event, id, pinned, harness) => projectsFor(requireHarness(harness)).setPinned(id, pinned))
  handle('projects:update-scripts', (_event, id, scripts, harness) => projectsFor(requireHarness(harness)).updateScripts(id, scripts))
  handle('projects:mark-setup-started', (_event, id, setup, harness) => projectsFor(requireHarness(harness)).markSetupStarted(id, setup))
  handle('projects:finish-setup', (_event, id, setup, exitCode, harness) => projectsFor(requireHarness(harness)).finishSetup(id, setup, exitCode))

  handle('sessions:list', (_event, projectPath, includeArchived, harness, force) => sessionsFor(requireHarness(harness)).list(projectPath, includeArchived, force))
  handle('sessions:read', async (_event, filePath) => (await sessionsForPath(filePath)).service.read(filePath))
  handle('sessions:follow-up', async (_event, filePath) => {
    await sessionsForPath(filePath)
    return false
  })
  handle('sessions:rename', async (_event, filePath, title) => (await sessionsForPath(filePath)).service.rename(filePath, title))
  handle('sessions:archive', async (_event, filePath, archived) => {
    requireBoolean(archived, 'archived')
    const routed = await sessionsForPath(filePath)
    const result = await routed.service.archive(filePath, archived)
    if (archived === true) {
      services.browser.closeForSession(filePath)
      await services.terminals.killForSession(filePath)
    }
    return result
  })

  handle('agent:start', (_event, rawOptions) => {
    const options = requireRecord(rawOptions, 'options')
    const harness = requireHarness(options.harness)
    // The manager start schema rejects unknown keys; the routing field must
    // not reach it.
    const { harness: _harness, ...startOptions } = options
    return agentsFor(harness).start(startOptions)
  })
  handle('agent:command', (_event, runtimeId, command) => {
    assertRendererCommand(command)
    return agentsForRuntime(runtimeId).command(runtimeId, command)
  })
  handle('agent:stop', (_event, runtimeId) => agentsForRuntime(runtimeId).stop(runtimeId))
  handle('agent:cancel-background-task', (_event, runtimeId, toolCallId) => {
    const id = requireString(runtimeId, 'runtimeId', { min: 1, max: 128, trim: true })
    const call = requireString(toolCallId, 'toolCallId', { min: 1, max: 256, trim: true })
    return services.shellJobs?.cancel(id, call) ?? false
  })
  let childService: Promise<import('./subagents').OmpChildService> | undefined
  let loadedChildService: import('./subagents').OmpChildService | undefined
  const children = (): Promise<import('./subagents').OmpChildService> => childService ??= import('./subagents').then(({ OmpChildService }) => {
    loadedChildService = new OmpChildService({
      authorizeParent: (path, harness) => harness === 'pi' ? services.pi.sessions.requireSessionPath(path) : services.omp.sessions.requireSessionPath(path),
      liveRoster: (path, harness) => harness === 'pi' ? Promise.resolve(undefined) : services.omp.agents.readOmpSubagents(path),
    })
    return loadedChildService
  }).catch((error) => { childService = undefined; throw error })
  handle('subagents:list', async (event, parent, harness) => {
    const harnessId = requireHarness(harness)
    const service = await children()
    verify(event)
    return service.list(event.sender.id, parent, harnessId)
  })
  handle('subagents:history', async (event, parent, childId, options, harness) => {
    const harnessId = requireHarness(harness)
    const service = await children()
    verify(event)
    return service.history(event.sender.id, parent, childId, options, harnessId)
  })
  handle('subagents:running-counts', async (event, parents) => {
    const service = await children()
    verify(event)
    if (!Array.isArray(parents) || parents.length > 200) throw new TypeError('parents must be an array of at most 200 sessions')
    const entries = parents.map((item, index) => {
      const entry = requireRecord(item, `parents[${index}]`)
      return {
        parent: requireString(entry.parent, `parents[${index}].parent`, { min: 1, max: 4096 }),
        harness: requireHarness(entry.harness),
      }
    })
    return service.runningCounts(event.sender.id, entries)
  })
  handle('agent:list', () => [...services.omp.agents.list(), ...services.pi.agents.list()])

  const catalogSources: Record<HarnessId, ModelCatalogProvider> = {
    omp: services.omp.catalog, pi: services.pi.catalog,
  }
  const providerCatalog = async (harness: HarnessId, force = false) => {
    const catalog = await catalogSources[harness].catalog(force)
    const visibility = harnessVisibility(services.settings.get(), harness)
    return withModelVisibility(catalog, visibility.disabledProviders, visibility.disabledModels)
  }
  handle('providers:catalog', (_event, force, harness) => providerCatalog(requireHarness(harness), force === true))
  handle('providers:save-api-key', legacyProviderUnavailable)
  handle('providers:logout', legacyProviderUnavailable)
  const visibilityMutations = createKeyedMutex<'visibility'>()
  handle('providers:set-enabled', (_event, providerId, enabled, harness) => visibilityMutations.run('visibility', async () => {
    const target = requireHarness(harness)
    const id = requireString(providerId, 'providerId', { min: 1, max: 128, trim: true })
    if (typeof enabled !== 'boolean') throw new TypeError('enabled must be a boolean')
    const catalog = await providerCatalog(target)
    if (!catalog.providers.some((provider) => provider.id === id)) throw new Error('Provider was not found')
    const providerSettingsKey = HARNESS_VISIBILITY_KEYS[target].providers
    const modelSettingsKey = HARNESS_VISIBILITY_KEYS[target].models
    const settings = services.settings.get()
    const disabledProviders = new Set(settings[providerSettingsKey])
    const disabledModels = new Set(settings[modelSettingsKey])
    if (enabled) {
      disabledProviders.delete(id)
      for (const model of catalog.models) if (model.provider === id) disabledModels.delete(model.key)
    } else disabledProviders.add(id)
    await services.settings.update({
      [providerSettingsKey]: [...disabledProviders].sort(),
      [modelSettingsKey]: [...disabledModels].sort(),
    })
    return providerCatalog(target)
  }))
  handle('providers:set-disabled', (_event, providerIds, harness) => visibilityMutations.run('visibility', async () => {
    const target = requireHarness(harness)
    if (!Array.isArray(providerIds) || providerIds.length > 256) throw new TypeError('providerIds must be a bounded array')
    const ids = [...new Set(providerIds.map((value, index) => requireString(value, `providerIds[${index}]`, { min: 1, max: 128, trim: true })))].sort()
    const catalog = await providerCatalog(target)
    const known = new Set(catalog.providers.map((provider) => provider.id))
    if (ids.some((id) => !known.has(id))) throw new Error('Provider was not found')
    const providerSettingsKey = HARNESS_VISIBILITY_KEYS[target].providers
    const modelSettingsKey = HARNESS_VISIBILITY_KEYS[target].models
    const disabledModels = ids.length ? services.settings.get()[modelSettingsKey] : []
    await services.settings.update({ [providerSettingsKey]: ids, [modelSettingsKey]: disabledModels })
    return providerCatalog(target)
  }))
  handle('providers:set-model-enabled', (_event, modelKey, enabled, harness) => visibilityMutations.run('visibility', async () => {
    const target = requireHarness(harness)
    const key = requireString(modelKey, 'modelKey', { min: 3, max: 385, trim: true })
    if (typeof enabled !== 'boolean') throw new TypeError('enabled must be a boolean')
    const catalog = await providerCatalog(target)
    const model = catalog.models.find((candidate) => candidate.key === key)
    if (!model) throw new Error('Model was not found')
    const provider = catalog.providers.find((candidate) => candidate.id === model.provider)
    if (!provider) throw new Error('Provider was not found')
    const providerSettingsKey = HARNESS_VISIBILITY_KEYS[target].providers
    const modelSettingsKey = HARNESS_VISIBILITY_KEYS[target].models
    const settings = services.settings.get()
    const disabledProviders = new Set(settings[providerSettingsKey])
    const disabledModels = new Set(settings[modelSettingsKey])
    const siblingKeys = catalog.models.filter((candidate) => candidate.provider === model.provider).map((candidate) => candidate.key)
    if (enabled) {
      if (!provider.enabled) {
        disabledProviders.delete(model.provider)
        for (const siblingKey of siblingKeys) if (siblingKey !== key) disabledModels.add(siblingKey)
      }
      disabledModels.delete(key)
    } else {
      disabledModels.add(key)
      if (!siblingKeys.some((siblingKey) => !disabledModels.has(siblingKey))) disabledProviders.add(model.provider)
    }
    await services.settings.update({
      [providerSettingsKey]: [...disabledProviders].sort(),
      [modelSettingsKey]: [...disabledModels].sort(),
    })
    return providerCatalog(target)
  }))
  handle('providers:start-oauth', legacyProviderUnavailable)
  handle('providers:respond-oauth', legacyProviderUnavailable)
  handle('providers:cancel-oauth', legacyProviderUnavailable)

  // Provider/model definitions the user adds in the app, written to the harness's
  // own models file. Serialized so two saves cannot interleave one file.
  const customProviderMutations = createKeyedMutex<'custom-providers'>()
  handle('providers:custom:list', (_event, harness) => readCustomProviders(requireHarness(harness)))
  handle('providers:custom:save', (_event, input, harness) => customProviderMutations.run('custom-providers', async () => {
    const target = requireHarness(harness)
    if (!input || typeof input !== 'object') throw new TypeError('provider input must be an object')
    return saveCustomProvider(target, input as CustomProviderSaveInput)
  }))
  handle('providers:custom:delete', (_event, providerId, harness) => customProviderMutations.run('custom-providers', async () => {
    const target = requireHarness(harness)
    return deleteCustomProvider(target, providerId)
  }))
  handle('providers:custom:probe', (_event, request) => {
    if (!request || typeof request !== 'object') throw new TypeError('probe request must be an object')
    return probeCustomModels(request as CustomModelProbeRequest)
  })

  handle('terminal:create', (event, options) => services.terminals.create(event.sender, options))
  handle('terminal:bind-session', (event, terminalId, sessionPath) => services.terminals.bindSession(event.sender, terminalId, sessionPath))
  on('terminal:input', (event, terminalId, data) => services.terminals.input(event.sender, terminalId, data))
  on('terminal:resize', (event, terminalId, cols, rows) => services.terminals.resize(event.sender, terminalId, cols, rows))
  on('terminal:set-active-context', (event, terminalId, context) => services.terminals.setActiveContext(event.sender, terminalId, context))
  on('terminal:clear-active-context', (event, terminalId) => services.terminals.clearActiveContext(event.sender, terminalId))
  handle('terminal:kill', (event, terminalId) => services.terminals.kill(event.sender, terminalId))

  handle('git:status', (_event, cwd) => services.git.status(cwd))
  handle('git:diff', (_event, cwd, path, staged) => services.git.diff(cwd, path, staged))
  handle('git:stage', (_event, cwd, paths) => services.git.stage(cwd, paths))
  handle('git:unstage', (_event, cwd, paths) => services.git.unstage(cwd, paths))
  handle('git:restore', (_event, cwd, paths) => services.git.restore(cwd, paths))
  handle('git:commit', (_event, cwd, message) => services.git.commit(cwd, message))
  handle('git:fetch', (_event, cwd) => services.git.fetch(cwd))
  handle('git:pull', (_event, cwd) => services.git.pull(cwd))
  handle('git:push', (_event, cwd) => services.git.push(cwd))
  handle('git:log', (_event, cwd) => services.git.log(cwd))
  handle('git:show-commit', (_event, cwd, hash) => services.git.showCommit(cwd, hash))
  handle('git:delete-branch', (_event, cwd, branch) => services.git.deleteBranch(cwd, branch))
  handle('git:branches', (_event, cwd) => services.gitAdvanced.branches(cwd))
  handle('git:create-branch', (_event, cwd, branch) => services.gitAdvanced.createBranch(cwd, branch))
  handle('git:switch-branch', (_event, cwd, branch) => services.gitAdvanced.switchBranch(cwd, branch))
  handle('git:merge-branch', (_event, cwd, branch) => services.gitAdvanced.mergeBranch(cwd, branch))
  handle('git:abort-merge', (_event, cwd) => services.gitAdvanced.abortMerge(cwd))
  handle('git:stash-list', (_event, cwd) => services.gitAdvanced.stashList(cwd))
  handle('git:stash-save', (_event, cwd, message) => services.gitAdvanced.stashSave(cwd, message))
  handle('git:stash-apply', (_event, cwd, index) => services.gitAdvanced.stashApply(cwd, index))
  handle('git:stash-pop', (_event, cwd, index) => services.gitAdvanced.stashPop(cwd, index))
  handle('git:stash-drop', (_event, cwd, index) => services.gitAdvanced.stashDrop(cwd, index))
  handle('git:tags', (_event, cwd) => services.gitAdvanced.tags(cwd))
  handle('git:create-tag', (_event, cwd, name, message) => services.gitAdvanced.createTag(cwd, name, message))
  handle('git:delete-tag', (_event, cwd, name) => services.gitAdvanced.deleteTag(cwd, name))
  handle('git:remotes', (_event, cwd) => services.gitAdvanced.remotes(cwd))
  handle('git:add-remote', (_event, cwd, name, url) => services.gitAdvanced.addRemote(cwd, name, url))
  handle('git:remove-remote', (_event, cwd, name) => services.gitAdvanced.removeRemote(cwd, name))
  handle('git:amend-commit', (_event, cwd, message) => services.gitAdvanced.amendCommit(cwd, message))
  handle('git:stage-patch', (_event, cwd, patch, reverse) => services.gitAdvanced.stagePatch(cwd, patch, reverse))

  handle('plugins:list', (_event, projectPath, harness) => pluginsFor(requireHarness(harness)).list(projectPath))
  handle('plugins:install', (_event, source, harness) => pluginsFor(requireHarness(harness)).install(source))
  handle('plugins:install-extension', (_event, input, harness) => pluginsFor(requireHarness(harness)).installExtension(input))
  handle('plugins:set-mcp-support', (_event, enabled, harness) => pluginsFor(requireHarness(harness)).setMcpSupport(enabled))
  handle('plugins:connect-mcp', (_event, input, harness) => pluginsFor(requireHarness(harness)).connectMcp(input))
  handle('plugins:set-mcp-enabled', (_event, input, harness) => pluginsFor(requireHarness(harness)).setMcpEnabled(input))
  handle('plugins:mutate-capability', (_event, input, harness) => pluginsFor(requireHarness(harness)).mutateCapability(input))
  handle('plugins:set-skill-enabled', (_event, path, enabled, harness) => pluginsFor(requireHarness(harness)).setSkillEnabled(path, enabled))
  handle('plugins:remove-skill', (_event, path, harness) => pluginsFor(requireHarness(harness)).removeSkill(path))

  handle('settings:get', () => services.settings.get())
  handle('settings:choose-custom-skin', (event) => chooseCustomSkin(BrowserWindow.fromWebContents(event.sender)))
  handle('settings:custom-skin', async (_event, requestedPath) => {
    // The renderer passes the path it just selected so the preview can load
    // before the settings write reaches the store; startup calls without an
    // argument and falls back to the persisted path.
    const path = customSkinReadPath(requestedPath, services.settings.get().customSkinPath)
    if (!path) return null
    if (!isApprovedCustomSkinPath(path)) {
      logEvent('settings', 'custom skin path rejected', { path })
      return null
    }
    try {
      return await readCustomSkinFile(path)
    } catch (error) {
      logEvent('settings', 'custom skin unavailable', { path, error: boundedErrorMessage(error) })
      return null
    }
  })
  handle('settings:agent-shells', () => detectAgentShells(DEFAULT_AGENT_SHELL_DEPS))
  handle('attachments:save-image', (_event, raw) => services.composerAttachments.saveImage(raw))
  // Image keys never travel back to a renderer: settings expose presence only.
  handle('media:key-presence', () => services.media.credentials.presence(services.settings.get().mediaEndpoints.map((entry) => entry.id)))
  handle('media:set-key', async (_event, raw) => {
    const input = requireRecord(raw, 'key request')
    rejectUnknownKeys(input, ['endpointId', 'key'], 'key request')
    const endpointId = requireString(input.endpointId, 'endpointId', { min: 1, max: 40, trim: true })
    const endpoint = services.settings.get().mediaEndpoints.find((entry) => entry.id === endpointId)
    if (!endpoint) throw new TypeError(`Unknown image endpoint ${endpointId}`)
    // A pasted key can carry spaces or a stray newline; trim before storing.
    const key = requireString(input.key, 'key', { max: 2_048, trim: true })
    // A copied console row brings its Chinese label along; reject it now so the
    // settings dialog explains the problem instead of a later ByteString failure.
    if (key) assertUsableMediaKey(key, endpoint.label)
    await services.media.credentials.set(endpointId, key)
    return { hasKey: Boolean(key) }
  })
  handle('media:read-image', async (_event, path) => {
    let requested: string
    try { requested = await requireExistingPath(path) } catch { return null }
    const authorizations: Array<() => Promise<string> | string> = [
      () => services.omp.projects.authorizePath(requested),
      () => services.omp.sessions.requireSessionPath(requested),
      () => services.omp.plugins.authorizeReveal(requested),
      () => services.pi.projects.authorizePath(requested),
      () => services.pi.sessions.requireSessionPath(requested),
      () => services.pi.plugins.authorizeReveal(requested),
    ]
    let authorized: string
    try { authorized = await firstAccepted(authorizations) } catch { return null }
    try {
      const image = await readCustomSkinFile(authorized)
      return { name: image.name, dataUrl: image.dataUrl, width: image.width, height: image.height }
    } catch {
      return null
    }
  })
  handle('media:test', async (_event, raw) => {
    const input = requireRecord(raw, 'test request')
    rejectUnknownKeys(input, ['endpointId', 'model'], 'test request')
    const endpointId = requireString(input.endpointId, 'endpointId', { min: 1, max: 40, trim: true })
    const model = input.model === undefined ? undefined : requireString(input.model, 'model', { max: 256, trim: true })
    return await services.media.service.testEndpoint(endpointId, model)
  })
  // Read-aloud stays in the main process: the renderer sends text and receives
  // MP3 bytes, and a speech endpoint's key never crosses the boundary either.
  handle('tts:speak', async (_event, raw) => {
    const text = requireString(raw, 'speech text', { min: 1, max: 60_000 })
    return await services.tts.service.speak(text)
  })
  handle('tts:voices', () => EDGE_VOICES)
  handle('tts:key-presence', async () => {
    const presence: Record<string, string[]> = {}
    for (const endpoint of services.settings.get().ttsEndpoints) {
      presence[endpoint.id] = Object.keys(await readStoredSecrets(services.tts.credentials, endpoint))
    }
    return presence
  })
  handle('tts:set-key', async (_event, raw) => {
    const input = requireRecord(raw, 'key request')
    rejectUnknownKeys(input, ['endpointId', 'values'], 'key request')
    const endpointId = requireString(input.endpointId, 'endpointId', { min: 1, max: 40, trim: true })
    const endpoint = services.settings.get().ttsEndpoints.find((entry) => entry.id === endpointId)
    if (!endpoint) throw new TypeError(`Unknown speech endpoint ${endpointId}`)
    const incoming = requireRecord(input.values, 'values')
    const fields = ttsCredentialFields(endpoint.protocol)
    rejectUnknownKeys(incoming, fields.map((field) => field.key), 'values')
    // An empty box keeps whatever was stored: Volcengine users often change only
    // the token, and forcing them to retype the APP ID would be pointless.
    const existing = await readStoredSecrets(services.tts.credentials, endpoint)
    const values: Record<string, string> = {}
    for (const field of fields) {
      const typed = requireString(incoming[field.key], field.label, { max: 2_048, trim: true })
      const kept = typed || existing[field.key] || ''
      if (kept) {
        assertUsableMediaKey(kept, `${endpoint.label} ${field.label}`)
        values[field.key] = kept
      }
    }
    const complete = fields.every((field) => values[field.key])
    await services.tts.credentials.set(endpointId, complete ? JSON.stringify(values) : '')
    return { hasKey: complete }
  })
  const settingsTransitions = createKeyedMutex<'settings'>()
  const reconcileSettings = async (previous: AppSettings, settings: AppSettings): Promise<void> => {
    // The settings screen edits the prompt, but the extension reads the file, so
    // the file is rewritten here. A failure only means the file keeps its older
    // text; the saved setting still wins on the next launch.
    if (settings.ompSubagentPrompt !== previous.ompSubagentPrompt) {
      try {
        await writeOmpSubagentPrompt(settings.ompSubagentPrompt)
      } catch (error) {
        logEvent('subagents', 'prompt-file-write-failed', { message: boundedErrorMessage(error) })
      }
    }
    if (settings.interfaceFontScale !== previous.interfaceFontScale) services.applyInterfaceZoom?.(settings.interfaceFontScale)
    // Releasing the harness the user just left frees its resident children; the
    // active harness keeps its own allowance.
    if (settings.activeHarness !== previous.activeHarness && settings.releaseInactiveHarness) {
      await (settings.activeHarness === 'omp' ? services.pi.agents : services.omp.agents).stopIdleRuntimes()
    }
    if (settings.askUserEnabled !== previous.askUserEnabled || settings.browserEnabled !== previous.browserEnabled
      || settings.computerUseEnabled !== previous.computerUseEnabled || settings.compactKeepTurns !== previous.compactKeepTurns
      || settings.compactTokenCap !== previous.compactTokenCap) {
      await Promise.all([
        services.omp.agents.requestRuntimeEnvironmentRefresh(),
        services.pi.agents.requestRuntimeEnvironmentRefresh(),
      ])
    } else if (settings.ompApprovalMode !== previous.ompApprovalMode) {
      await services.omp.agents.requestRuntimeEnvironmentRefresh()
    }
    // The image tool only exists in a child whose env carries a broker claim, so
    // changing the target (or clearing it) needs the same fresh-runtime treatment.
    if (settings.mediaImage.endpointId !== previous.mediaImage.endpointId || settings.mediaImage.model !== previous.mediaImage.model) {
      await Promise.all([
        services.omp.agents.requestRuntimeEnvironmentRefresh(),
        services.pi.agents.requestRuntimeEnvironmentRefresh(),
      ])
    }
    if (settings.mediaEndpoints !== previous.mediaEndpoints) {
      await services.media.credentials.prune(settings.mediaEndpoints.map((entry) => entry.id))
    }
    // A resident child keeps the route it was spawned with, including the
    // subagent model passed through its environment. Retiring only idle
    // children lets a busy one keep spawning subagents on the previous model,
    // which fails outright once that provider is gone. A route change makes the
    // prefix cache worthless anyway, so every child on that harness restarts.
    const routeChanged = (a: AppSettings, b: AppSettings, harness: HarnessId): boolean => {
      const next = a.modelRouting[harness]
      const prior = b.modelRouting[harness]
      return next.main !== prior.main || next.subsession !== prior.subsession || next.subagent !== prior.subagent
    }
    if (routeChanged(settings, previous, 'omp')) await services.omp.agents.stopAllRuntimes()
    if (routeChanged(settings, previous, 'pi')) await services.pi.agents.stopAllRuntimes()
    // Pi reads its subagent policy from its own settings file; OMP gets the
    // guard through the runtime environment. Both need a fresh child to apply.
    const piSubagentModel = settings.modelRouting.pi.subagent || settings.modelRouting.pi.main
    const previousPiSubagentModel = previous.modelRouting.pi.subagent || previous.modelRouting.pi.main
    const ompSubagentModel = settings.modelRouting.omp.subagent || settings.modelRouting.omp.main
    const previousOmpSubagentModel = previous.modelRouting.omp.subagent || previous.modelRouting.omp.main
    if (settings.piSubagentMode !== previous.piSubagentMode || piSubagentModel !== previousPiSubagentModel) {
      try {
        writePiSubagentSettings(HARNESSES.pi.agentDir(homedir()), settings.piSubagentMode, piSubagentModel)
      } catch (error) {
        logEvent('subagents', 'write-failed', { message: boundedErrorMessage(error) })
      }
      await services.pi.agents.stopAllRuntimes()
    }
    // The OMP subagent switch rides in the child's environment, so a resident
    // child that predates the toggle keeps the policy it started with. Retiring
    // only idle children left a busy one enforcing the old value until the user
    // restarted the app by hand.
    if (settings.ompSubagentsEnabled !== previous.ompSubagentsEnabled || ompSubagentModel !== previousOmpSubagentModel
      // Prompt trimming also rides in the environment, so a live child must be
      // replaced for the new policy to take effect on its next launch.
      || settings.ompSubagentMinimalPrompt !== previous.ompSubagentMinimalPrompt) {
      await services.omp.agents.stopAllRuntimes()
    }
    // A new command shell only reaches the harness through its next process.
    if (settings.agentShellPath !== previous.agentShellPath) {
      await services.pi.agents.requestRuntimeEnvironmentRefresh()
    }
  }
  handle('settings:update', (_event, patch) => settingsTransitions.run('settings', async () => {
    const previous = services.settings.get()
    const patchRecord = requireRecord(patch, 'settings patch')
    if (patchRecord.computerUseEnabled === true && !previous.computerUseEnabled) await services.cuaDriver.requireAvailable()
    let settings: AppSettings
    try {
      settings = await services.settings.update(patch)
    } catch (error) {
      // OS login-item refusal retains the other saved fields in a mixed patch.
      try { await reconcileSettings(previous, services.settings.get()) } catch (secondary) {
        console.error(`PiRig could not reconcile saved settings: ${boundedErrorMessage(secondary)}`)
      }
      throw error
    }
    await reconcileSettings(previous, settings)
    logEvent('settings', 'updated', patchRecord)
    return settings
  }))
  handle('settings:reset-browser-data', () => services.settings.resetBrowserData())

  handle('browser:state', () => services.browser.state())
  handle('browser:attach-tab', (_event, tabId, webContentsId) => services.browser.attachTab(tabId, webContentsId))
  handle('browser:select-tab', (_event, tabId) => services.browser.selectTab(tabId))
  handle('browser:close-tab', (_event, tabId) => services.browser.closeTab(tabId))
  handle('browser:set-preview-context', (_event, webContentsId, sessionFile) => services.browser.setPreviewContext(webContentsId, sessionFile))
  handle('browser:navigate-tab', (_event, tabId, action, url) => services.browser.navigateTab(tabId, action, url))

  handle('schedules:list', (_event, harness) => services.schedules.list(requireHarness(harness)))
  handle('schedules:preview', (_event, timing, count) => services.schedules.preview(timing, count))
  handle('schedules:create', (_event, input, harness) => services.schedules.create(input, 'user', requireHarness(harness)))
  handle('schedules:update', (_event, id, patch) => services.schedules.update(id, patch))
  handle('schedules:pause', (_event, id) => services.schedules.pause(id))
  handle('schedules:resume', (_event, id) => services.schedules.resume(id))
  handle('schedules:delete', (_event, id) => services.schedules.delete(id))
  handle('schedules:run-now', (_event, id) => services.schedules.runNow(id))

  /** Sends a main-process event to every authorized renderer still showing the trusted app. */
  const broadcast = (channel: string, ...payload: unknown[]): void => {
    for (const [id, contents] of authorized) {
      if (contents.isDestroyed()) { authorized.delete(id); continue }
      sendToTrustedRenderer(contents, expectedRendererUrl, channel, ...payload)
    }
  }
  const forwardSessionChange = (change: SessionChangeEvent): void => broadcast('sessions:changed', change)
  const unsubscribeOmpSessionChanges = services.omp.sessions.onDidChange(forwardSessionChange)
  const unsubscribePiSessionChanges = services.pi.sessions.onDidChange(forwardSessionChange)
  const unsubscribeScheduleChanges = services.schedules.onDidChange((change) => broadcast('schedules:changed', change))
  const unsubscribeBrowserChanges = services.browser.onDidChange((state) => broadcast('browser:changed', state))
  const unsubscribeBrowserPointer = services.browser.onPointer((event) => broadcast('browser:pointer', event))
  const unsubscribeBrowserActivity = services.browser.onActivity((event) => broadcast('browser:activity', event))

  const registration: IpcRegistration = {
    broadcast,
    whenRendererReady,
    authorize(webContents) { if (!closed) authorized.set(webContents.id, webContents) },
    revoke(webContentsId) { loadedChildService?.revoke(webContentsId); authorized.delete(webContentsId); void services.terminals.killOwner(webContentsId).catch((error: unknown) => console.error(`PiRig terminal cleanup failed: ${boundedErrorMessage(error)}`)) },
    notifyHarnessesChanged() { broadcast('app:harnesses-changed') },
    dispose() {
      if (closed) return
      closed = true
      if (activeIpcRegistration === registration) activeIpcRegistration = null
      for (const owner of authorized.keys()) loadedChildService?.revoke(owner)
      authorized.clear()
      unsubscribeOmpSessionChanges()
      unsubscribePiSessionChanges()
      unsubscribeScheduleChanges()
      unsubscribeBrowserChanges()
      unsubscribeBrowserPointer()
      unsubscribeBrowserActivity()
      for (const channel of invokeChannels) ipcMain.removeHandler(channel)
      // Event listeners are removed wholesale only for our private fixed channels.
      for (const channel of eventChannels) ipcMain.removeAllListeners(channel)
    },
  }
  activeIpcRegistration = registration
  return registration
}
