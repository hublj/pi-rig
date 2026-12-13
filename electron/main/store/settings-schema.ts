import { isAbsolute } from 'node:path'
import { DEFAULT_SETTINGS } from '../../../src/lib/default-settings'
import { THEME_MODES, CHECKOUT_STRATEGIES, INSPECTOR_TABS, MESSAGE_ENTER_ACTIONS, CHILD_CARD_SHAPES, PI_SUBAGENT_MODES, HARNESS_IDS, OMP_APPROVAL_MODES, INTERFACE_FONT_SCALES, LOCALE_PREFERENCES, PROJECT_SORT_MODES, type AppSettings, type ModelRouting } from '../../../src/types/api'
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
  return {
    theme: isOneOf(THEME_MODES, value.theme) ? value.theme : defaults.theme,
    customSkinPath: typeof value.customSkinPath === 'string' && value.customSkinPath.length <= 4_096 && (!value.customSkinPath || isAbsolute(value.customSkinPath))
      ? value.customSkinPath
      : defaults.customSkinPath,
    // Derived from the shared tuple so a locale the renderer can select is never
    // rewritten to the default when the state file is read back.
    locale: isOneOf(LOCALE_PREFERENCES, value.locale) ? value.locale : defaults.locale,
    interfaceFontScale: isOneOf(INTERFACE_FONT_SCALES, value.interfaceFontScale) ? value.interfaceFontScale : defaults.interfaceFontScale,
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
    modelRouting,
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
