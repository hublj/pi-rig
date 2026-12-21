import type { AppSettings, TtsEndpoint } from '../types/api'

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

/**
 * The three providers worth shipping as presets, each with the protocol its
 * official docs actually describe. Voices and models are suggestions only: the
 * boxes stay editable because every provider keeps adding both.
 *
 * These live in settings like any other endpoint so one code path renders and
 * saves them; `builtin` only stops the settings page from deleting them.
 */
export const BUILTIN_TTS_ENDPOINTS: TtsEndpoint[] = [
  {
    id: 'mimo',
    label: '小米 MiMo',
    protocol: 'mimo-chat',
    baseUrl: 'https://api.xiaomimimo.com/v1',
    voice: '冰糖',
    model: 'mimo-v2.5-tts',
    voices: ['mimo_default', '冰糖', '茉莉', '苏打', '白桦', 'Mia', 'Chloe', 'Milo', 'Dean'],
    models: ['mimo-v2.5-tts', 'mimo-v2.5-tts-voicedesign', 'mimo-v2.5-tts-voiceclone'],
    needsKey: true,
    builtin: true,
  },
  {
    id: 'dashscope',
    label: '阿里百炼 CosyVoice',
    protocol: 'dashscope-tts',
    baseUrl: 'https://dashscope.aliyuncs.com/api/v1',
    voice: 'longanyang',
    model: 'cosyvoice-v3-flash',
    voices: [
      'longanyang', 'longxiaochun', 'longxiaoxia', 'longxiaocheng', 'longxiaobai',
      'longlaotie', 'longshu', 'longshuo', 'longjing', 'longmiao',
      'longyue', 'longyuan', 'longfei', 'longtong', 'longxiang',
    ],
    models: ['cosyvoice-v3-flash', 'cosyvoice-v3-plus', 'cosyvoice-v2'],
    needsKey: true,
    builtin: true,
  },
  {
    id: 'volc',
    label: '火山引擎（豆包语音）',
    protocol: 'volc-tts',
    baseUrl: 'https://openspeech.bytedance.com',
    voice: 'BV001_streaming',
    model: '',
    voices: [
      'BV001_streaming', 'BV002_streaming', 'BV700_streaming',
      'zh_female_wanwanxiaohe_moon_bigtts', 'zh_male_M392_conversation_wvae_bigtts',
    ],
    models: [],
    needsKey: true,
    builtin: true,
  },
]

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
  turnNotifications: true,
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
  tts: {
    autoRead: false,
    engine: 'edge',
    edgeVoice: 'zh-CN-XiaoxiaoNeural',
    rate: 0,
    pitch: 0,
    endpointId: '',
  },
  ttsEndpoints: BUILTIN_TTS_ENDPOINTS.map((entry) => ({ ...entry })),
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
  compactTokenCap: 20_000,
}
