import type { AppSettings } from '../types/api'

/**
 * The text every OMP task child starts from once trimming is on. Kept short on
 * purpose: each line is paid again on every launch, and the assignment plus the
 * tool definitions already carry what the child needs to do the work.
 *
 * Editing this is not the supported path — the value is mirrored into
 * `omp-subagent-prompt.md` under the user data directory, and that file is what
 * users and the settings screen change.
 */
export const DEFAULT_OMP_SUBAGENT_PROMPT = [
  'You are a subagent launched by a parent session.',
  'Complete the task in your assignment using the tools you have, then reply with a short result.',
  'Nobody reads anything except that result: do not ask questions, do not narrate.',
].join(' ')

export const DEFAULT_SETTINGS: AppSettings = {
  theme: 'system',
  customSkinPath: '',
  locale: 'system',
  interfaceFontScale: 110,
  surfaceOpacity: 100,
  projectSortMode: 'recent',
  sidebarOpen: true,
  inspectorOpen: true,
  showFileChangesPopup: true,
  checkoutStrategy: 'worktree',
  keepRunningInBackground: false,
  launchAtLogin: false,
  terminalOpen: false,
  defaultInspectorTab: 'summary',
  browserHome: 'https://www.bing.com/',
  browserAskForDownloads: true,
  terminalShell: '/bin/zsh',
  agentShellPath: '',
  reduceMotion: false,
  showReasoningSummaries: true,
  showToolCalls: true,
  messageEnterAction: 'queue',
  childCardShape: 'card',
  piSubagentMode: 'full',
  ompSubagentsEnabled: true,
  ompSubagentMinimalPrompt: true,
  ompSubagentPrompt: DEFAULT_OMP_SUBAGENT_PROMPT,
  modelRouting: {
    omp: { main: '', subsession: '', subagent: '' },
    pi: { main: '', subsession: '', subagent: '' },
  },
  mediaEndpoints: [],
  mediaImage: { endpointId: '', model: '' },
  runtimePaths: { omp: '', pi: '' },
  askUserEnabled: false,
askUserTimeoutMs: 120_000,
  browserEnabled: true,
  computerUseEnabled: false,
  disabledProviders: [],
  disabledModels: [],
  ompDisabledProviders: [],
  ompDisabledModels: [],
  piDisabledProviders: [],
  piDisabledModels: [],
  lastSelectedModels: { omp: '', pi: '' },
  activeHarness: 'omp',
  ompApprovalMode: 'inherit',
  residentSessions: 3,
  releaseInactiveHarness: false,
  prewarmRuntimes: true,
  warmedHarnesses: [],
  compactThreshold: 80,
  compactKeepTurns: 2,
}
