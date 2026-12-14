import { isAbsolute } from 'node:path'
import { DEFAULT_SETTINGS } from '../../../src/lib/default-settings'
import { THEME_MODES, CHECKOUT_STRATEGIES, INSPECTOR_TABS, MESSAGE_ENTER_ACTIONS, CHILD_CARD_SHAPES, PI_SUBAGENT_MODES, HARNESS_IDS, OMP_APPROVAL_MODES, INTERFACE_FONT_SCALES, LOCALE_PREFERENCES, PROJECT_SORT_MODES, MEDIA_PROTOCOLS, type AppSettings, type ModelRouting, type MediaEndpoint, type MediaRouting, type HarnessId } from '../../../src/types/api'
import { MAX_CATALOG_PROVIDERS } from '../model-catalog'
import { isProviderId, isModelKey, isOneOf, isRecord } from '../validation'

export function defaultSettings(): AppSettings {
  const defaultShell = process.platform === 'win32'
    ? (process.env.ComSpec && isAbsolute(process.env.ComSpec) ? process.env.ComSpec : 'C:\\Windows\\System32\\cmd.exe')
    : (process.env.SHELL?.startsWith('/') ? process.env.SHELL : '/bin/zsh')
  return { ...structuredClone(DEFAULT_SETTINGS), terminalShell: defaultShell }
}

export function parseSettings(value: unknown, legacyState = false): AppSettings {
  const defaults = defaultSettings()
  if (!isRecord(value)) return defaults
  const parseRuntimePath = (path: unknown, fallback: string): string => (
    typeof path === 'string' && path.length <= 4_096 && (!path || isAbsolute(path)) ? path : fallback
  )
  const runtimePaths = isRecord(value.runtimePaths)
    ? {
        omp: parseRuntimePath(value.runtimePaths.omp, defaults.runtimePaths.omp),
        pi: parseRuntimePath(value.runtimePaths.pi, defaults.runtimePaths.pi),
      }
    : defaults.runtimePaths
  const activeHarness = isOneOf(HARNESS_IDS, value.activeHarness)
    ? value.activeHarness
    : legacyState ? 'omp' : defaults.activeHarness
  const parseLastSelectedModel = (model: unknown, fallback: string): string => (
    typeof model === 'string' && model.length <= 385 && (!model || isModelKey(model))
      ? model
      : fallback
  )
  const lastSelectedModels = isRecord(value.lastSelectedModels)
    ? {
        omp: parseLastSelectedModel(value.lastSelectedModels.omp, defaults.lastSelectedModels.omp),
        pi: parseLastSelectedModel(value.lastSelectedModels.pi, defaults.lastSelectedModels.pi),
      }
    : defaults.lastSelectedModels
  const modelRouting = isRecord(value.modelRouting)
    ? {
        omp: parseModelRouting(value.modelRouting.omp, defaults.modelRouting.omp),
        pi: parseModelRouting(value.modelRouting.pi, defaults.modelRouting.pi),
      }
    : defaults.modelRouting
  const mediaEndpoints = parseMediaEndpoints(value.mediaEndpoints, defaults.mediaEndpoints)
  const mediaImage = parseMediaRouting(value.mediaImage, defaults.mediaImage, mediaEndpoints)
  return {
    theme: isOneOf(THEME_MODES, value.theme) ? value.theme : defaults.theme,
    customSkinPath: typeof value.customSkinPath === 'string' && value.customSkinPath.length <= 4_096 && (!value.customSkinPath || isAbsolute(value.customSkinPath))
      ? value.customSkinPath
      : defaults.customSkinPath,
    // Derived from the shared tuple so a locale the renderer can select is never
    // rewritten to the default when the state file is read back.
    locale: isOneOf(LOCALE_PREFERENCES, value.locale) ? value.locale : defaults.locale,
    interfaceFontScale: isOneOf(INTERFACE_FONT_SCALES, value.interfaceFontScale) ? value.interfaceFontScale : defaults.interfaceFontScale,
    surfaceOpacity: typeof value.surfaceOpacity === 'number' && Number.isInteger(value.surfaceOpacity) && value.surfaceOpacity >= 0 && value.surfaceOpacity <= 100
      ? value.surfaceOpacity
      : defaults.surfaceOpacity,
    projectSortMode: isOneOf(PROJECT_SORT_MODES, value.projectSortMode) ? value.projectSortMode : defaults.projectSortMode,
    sidebarOpen: typeof value.sidebarOpen === 'boolean' ? value.sidebarOpen : defaults.sidebarOpen,
    inspectorOpen: typeof value.inspectorOpen === 'boolean' ? value.inspectorOpen : defaults.inspectorOpen,
    showFileChangesPopup: typeof value.showFileChangesPopup === 'boolean' ? value.showFileChangesPopup : defaults.showFileChangesPopup,
    checkoutStrategy: isOneOf(CHECKOUT_STRATEGIES, value.checkoutStrategy) ? value.checkoutStrategy : defaults.checkoutStrategy,
    keepRunningInBackground: typeof value.keepRunningInBackground === 'boolean' ? value.keepRunningInBackground : defaults.keepRunningInBackground,
    launchAtLogin: typeof value.launchAtLogin === 'boolean' ? value.launchAtLogin : defaults.launchAtLogin,
    terminalOpen: typeof value.terminalOpen === 'boolean' ? value.terminalOpen : defaults.terminalOpen,
    defaultInspectorTab: isOneOf(INSPECTOR_TABS, value.defaultInspectorTab) ? value.defaultInspectorTab : defaults.defaultInspectorTab,
    browserHome: typeof value.browserHome === 'string' && value.browserHome !== 'https://www.google.com/' && value.browserHome !== 'https://www.google.com' ? value.browserHome : defaults.browserHome,
    browserAskForDownloads: typeof value.browserAskForDownloads === 'boolean' ? value.browserAskForDownloads : defaults.browserAskForDownloads,
    terminalShell: typeof value.terminalShell === 'string' ? value.terminalShell : defaults.terminalShell,
    agentShellPath: typeof value.agentShellPath === 'string' && value.agentShellPath.length <= 4_096 && (!value.agentShellPath || isAbsolute(value.agentShellPath))
      ? value.agentShellPath
      : defaults.agentShellPath,
    reduceMotion: typeof value.reduceMotion === 'boolean' ? value.reduceMotion : defaults.reduceMotion,
    showReasoningSummaries: typeof value.showReasoningSummaries === 'boolean' ? value.showReasoningSummaries : defaults.showReasoningSummaries,
    showToolCalls: typeof value.showToolCalls === 'boolean' ? value.showToolCalls : defaults.showToolCalls,
    messageEnterAction: isOneOf(MESSAGE_ENTER_ACTIONS, value.messageEnterAction) ? value.messageEnterAction : defaults.messageEnterAction,
    childCardShape: isOneOf(CHILD_CARD_SHAPES, value.childCardShape) ? value.childCardShape : defaults.childCardShape,
    piSubagentMode: isOneOf(PI_SUBAGENT_MODES, value.piSubagentMode) ? value.piSubagentMode : defaults.piSubagentMode,
    ompSubagentsEnabled: typeof value.ompSubagentsEnabled === 'boolean' ? value.ompSubagentsEnabled : defaults.ompSubagentsEnabled,
    ompSubagentMinimalPrompt: typeof value.ompSubagentMinimalPrompt === 'boolean' ? value.ompSubagentMinimalPrompt : defaults.ompSubagentMinimalPrompt,
    ompSubagentPrompt: typeof value.ompSubagentPrompt === 'string' ? value.ompSubagentPrompt : defaults.ompSubagentPrompt,
    modelRouting,
    mediaEndpoints,
    mediaImage,
    runtimePaths,
    askUserEnabled: typeof value.askUserEnabled === 'boolean' ? value.askUserEnabled : defaults.askUserEnabled,
    askUserTimeoutMs: typeof value.askUserTimeoutMs === 'number' && Number.isInteger(value.askUserTimeoutMs) && value.askUserTimeoutMs >= 0 && value.askUserTimeoutMs <= 1_800_000 ? value.askUserTimeoutMs : defaults.askUserTimeoutMs,
    browserEnabled: typeof value.browserEnabled === 'boolean' ? value.browserEnabled : defaults.browserEnabled,
    computerUseEnabled: typeof value.computerUseEnabled === 'boolean' ? value.computerUseEnabled : defaults.computerUseEnabled,
    disabledProviders: parseDisabledProviders(value.disabledProviders, defaults.disabledProviders),
    disabledModels: parseDisabledModels(value.disabledModels, defaults.disabledModels),
    ompDisabledProviders: parseDisabledProviders(value.ompDisabledProviders, defaults.ompDisabledProviders),
    ompDisabledModels: parseDisabledModels(value.ompDisabledModels, defaults.ompDisabledModels),
    piDisabledProviders: parseDisabledProviders(value.piDisabledProviders, defaults.piDisabledProviders),
    piDisabledModels: parseDisabledModels(value.piDisabledModels, defaults.piDisabledModels),
    lastSelectedModels,
    activeHarness,
    ompApprovalMode: isOneOf(OMP_APPROVAL_MODES, value.ompApprovalMode) ? value.ompApprovalMode : defaults.ompApprovalMode,
    residentSessions: typeof value.residentSessions === 'number' && Number.isInteger(value.residentSessions) && value.residentSessions >= 0 && value.residentSessions <= 8
      ? value.residentSessions
      : defaults.residentSessions,
    releaseInactiveHarness: typeof value.releaseInactiveHarness === 'boolean' ? value.releaseInactiveHarness : defaults.releaseInactiveHarness,
    prewarmRuntimes: typeof value.prewarmRuntimes === 'boolean' ? value.prewarmRuntimes : defaults.prewarmRuntimes,
    warmedHarnesses: Array.isArray(value.warmedHarnesses)
      ? value.warmedHarnesses.filter((harness): harness is HarnessId => isOneOf(HARNESS_IDS, harness))
      : defaults.warmedHarnesses,
    compactThreshold: typeof value.compactThreshold === 'number' && Number.isInteger(value.compactThreshold) && value.compactThreshold >= 0 && value.compactThreshold <= 95
      ? value.compactThreshold
      : defaults.compactThreshold,
    compactKeepTurns: typeof value.compactKeepTurns === 'number' && Number.isInteger(value.compactKeepTurns) && value.compactKeepTurns >= 0 && value.compactKeepTurns <= 10
      ? value.compactKeepTurns
      : defaults.compactKeepTurns,
  }
}

function parseModelRouting(value: unknown, fallback: ModelRouting): ModelRouting {
  if (!isRecord(value)) return fallback
  const parse = (field: string): string => {
    const candidate = value[field]
    return typeof candidate === 'string' && candidate.length <= 385 && (!candidate || isModelKey(candidate))
      ? candidate
      : fallback[field as keyof ModelRouting]
  }
  return {
    main: parse('main'),
    subsession: parse('subsession'),
    subagent: parse('subagent'),
  }
}

function parseDisabledProviders(value: unknown, fallback: string[]): string[] {  if (!Array.isArray(value)) return fallback
  return [...new Set(value.filter((item): item is string => (
    typeof item === 'string' && isProviderId(item)
  )))].slice(0, MAX_CATALOG_PROVIDERS)
}

function parseDisabledModels(value: unknown, fallback: string[]): string[] {
  if (!Array.isArray(value)) return fallback
  return [...new Set(value.filter((item): item is string => (
    typeof item === 'string' && isModelKey(item)
  )))].slice(0, 5_000)
}

const MEDIA_ENDPOINT_ID = /^[a-z0-9][a-z0-9-]{0,39}$/

/** Endpoint metadata only: secrets live in the main process key store, never in settings. */
function parseMediaEndpoints(value: unknown, fallback: MediaEndpoint[]): MediaEndpoint[] {
  if (!Array.isArray(value)) return fallback
  const seen = new Set<string>()
  const endpoints: MediaEndpoint[] = []
  for (const entry of value.slice(0, 12)) {
    if (!isRecord(entry)) continue
    const id = typeof entry.id === 'string' ? entry.id : ''
    if (!MEDIA_ENDPOINT_ID.test(id) || seen.has(id)) continue
    if (!isOneOf(MEDIA_PROTOCOLS, entry.protocol)) continue
    const baseUrl = typeof entry.baseUrl === 'string' ? entry.baseUrl.trim() : ''
    if (!baseUrl || baseUrl.length > 2_048) continue
    try {
      const url = new URL(baseUrl)
      if (url.protocol !== 'http:' && url.protocol !== 'https:') continue
    } catch {
      continue
    }
    const label = typeof entry.label === 'string' && entry.label.trim()
      ? entry.label.trim().slice(0, 60)
      : id
    const models = Array.isArray(entry.models)
      ? [...new Set(entry.models
          .filter((model): model is string => typeof model === 'string' && model.trim().length > 0 && model.length <= 120)
          .map((model) => model.trim()))].slice(0, 24)
      : []
    seen.add(id)
    endpoints.push({ id, label, protocol: entry.protocol, baseUrl, models })
  }
  return endpoints
}

/** A target must point at a configured endpoint and one of that endpoint's models. */
function parseMediaRouting(value: unknown, fallback: MediaRouting, endpoints: MediaEndpoint[]): MediaRouting {
  if (!isRecord(value)) return fallback
  const endpointId = typeof value.endpointId === 'string' ? value.endpointId : ''
  const model = typeof value.model === 'string' ? value.model : ''
  const endpoint = endpoints.find((entry) => entry.id === endpointId)
  if (!endpoint) return { endpointId: '', model: '' }
  if (model && !endpoint.models.includes(model)) return { endpointId: '', model: '' }
  return { endpointId, model }
}
