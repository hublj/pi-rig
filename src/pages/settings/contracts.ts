import type { AppMeta, AppSettings } from '@/types/api'

export type SettingsSection = 'general' | 'appearance' | 'agent' | 'kernel' | 'voice' | 'providers' | 'browser' | 'terminal' | 'archived' | 'privacy' | 'about'

export type SettingsUpdate = (patch: Partial<AppSettings>) => Promise<boolean | void> | void

export interface SettingsSectionProps {
  settings: AppSettings
  onUpdate: SettingsUpdate
  /** Data URL used only for the Appearance preview; never persisted. */
  customSkinPreview?: string
  onChooseCustomSkin?(): Promise<void>
}

export interface SettingsMetaSectionProps extends SettingsSectionProps {
  meta?: AppMeta | null
  onRefreshHarnesses(): Promise<void>
}

export const SETTINGS_FIELD_SECTIONS = {
  theme: 'appearance',
  customSkinPath: 'appearance',
  locale: 'appearance',
  interfaceFontScale: 'appearance',
  surfaceOpacity: 'appearance',
  projectSortMode: 'general',
  sidebarOpen: 'general',
  inspectorOpen: 'general',
  showFileChangesPopup: 'general',
  turnNotifications: 'general',
  checkoutStrategy: 'general',
  keepRunningInBackground: 'general',
  launchAtLogin: 'general',
  terminalOpen: 'terminal',
  defaultInspectorTab: 'general',
  browserHome: 'browser',
  browserAskForDownloads: 'browser',
  terminalShell: 'terminal',
  agentShellPath: 'agent',
  reduceMotion: 'appearance',
  showReasoningSummaries: 'agent',
  showToolCalls: 'agent',
  messageEnterAction: 'agent',
  childCardShape: 'agent',
  piSubagentMode: 'agent',
  ompSubagentsEnabled: 'agent',
  ompSubagentMinimalPrompt: 'agent',
  ompSubagentPrompt: 'agent',
  modelRouting: 'agent',
  runtimePaths: 'agent',
  askUserEnabled: 'agent',
  askUserTimeoutMs: 'agent',
  browserEnabled: 'agent',
  computerUseEnabled: 'agent',
  mediaEndpoints: 'agent',
  mediaImage: 'agent',
  tts: 'voice',
  ttsEndpoints: 'voice',  disabledProviders: 'providers',
  disabledModels: 'providers',
  ompDisabledProviders: 'providers',
  ompDisabledModels: 'providers',
  piDisabledProviders: 'providers',
  piDisabledModels: 'providers',
  lastSelectedModels: 'providers',
  activeHarness: 'agent',
  ompApprovalMode: 'agent',
  residentSessions: 'general',
  releaseInactiveHarness: 'general',
  prewarmRuntimes: 'general',
  warmedHarnesses: 'general',
  compactThreshold: 'general',
  compactKeepTurns: 'general',
  compactTokenCap: 'general',
} as const satisfies Record<keyof AppSettings, SettingsSection>
