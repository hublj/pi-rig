import type { CheckoutStrategy } from './git'
import type { HarnessId } from './harness'
import type { MediaEndpoint, MediaRouting } from './media'
import type { TtsEndpoint, TtsSettings } from './tts'
export const THEME_MODES = ['system', 'light', 'dark'] as const
export type ThemeMode = (typeof THEME_MODES)[number]
/** One image chosen for the custom skin. The data URL is renderer-only and is never persisted in settings. */
export interface CustomSkinImage {
  path: string
  name: string
  dataUrl: string
  width: number
  height: number
}
export type WorkspaceView = 'session' | 'projects' | 'activity' | 'scheduled' | 'plugins' | 'settings'
export const INSPECTOR_TABS = ['summary', 'tasks', 'changes', 'browser', 'files', 'images'] as const
export type InspectorTab = (typeof INSPECTOR_TABS)[number]
/**
 * OMP tool-approval preference. 'inherit' defers to OMP's own
 * `~/.omp/agent/config.yml`; the other values are passed to the omp CLI as
 * `--approval-mode` when starting an OMP runtime.
 */
export const OMP_APPROVAL_MODES = ['inherit', 'always-ask', 'write', 'yolo'] as const
export type OmpApprovalMode = (typeof OMP_APPROVAL_MODES)[number]
export const MESSAGE_ENTER_ACTIONS = ['queue', 'steer'] as const
export type MessageEnterAction = (typeof MESSAGE_ENTER_ACTIONS)[number]
/** How a dispatched child agent announces itself in the transcript. */
export const CHILD_CARD_SHAPES = ['card', 'badge'] as const
export type ChildCardShape = (typeof CHILD_CARD_SHAPES)[number]
/**
 * Pi subagent prompt policy. Economy strips the parent system prompt from the
 * one-shot `delegate` agent, Full keeps it for children that must behave like
 * the parent, and Disabled turns every built-in subagent off at discovery.
 */
export const PI_SUBAGENT_MODES = ['economy', 'full', 'disabled'] as const
export type PiSubagentMode = (typeof PI_SUBAGENT_MODES)[number]
/** Model-routing targets. Blank means automatic for `main`, inherit for the two children. */
export const MODEL_ROUTE_FIELDS = ['main', 'subsession', 'subagent'] as const
export type ModelRouteField = (typeof MODEL_ROUTE_FIELDS)[number]
export interface ModelRouting {
  /** Main-session model; blank keeps the session's own/automatic model. */
  main: string
  /** Model for a chat-capable session created by an agent; blank inherits the main model. */
  subsession: string
  /** Model for one-shot task/subagent children; blank inherits the parent model. */
  subagent: string
}
export type AgentShellKind = 'git-bash' | 'powershell' | 'pwsh' | 'cmd' | 'sh'
/** One shell found on this machine, offerable to the agent as its command shell. */
export interface AgentShellCandidate {
  kind: AgentShellKind
  /** Product name shown in the picker, e.g. "Git Bash". */
  label: string
  /** Absolute executable path. */
  path: string
}
export const INTERFACE_FONT_SCALES = [105, 110, 115] as const
export type InterfaceFontScale = typeof INTERFACE_FONT_SCALES[number]
export const LOCALE_PREFERENCES = ['system', 'en', 'zh-CN', 'ja'] as const
export type LocalePreference = typeof LOCALE_PREFERENCES[number]
export const PROJECT_SORT_MODES = ['recent', 'alphabetical'] as const
export type ProjectSortMode = typeof PROJECT_SORT_MODES[number]
export const COMPACT_TOKEN_CAP_OPTIONS = [10_000, 20_000, 30_000] as const

export interface AppSettings {
  theme: ThemeMode
  /** Absolute image path for the custom skin; blank keeps the native theme. */
  customSkinPath: string
  locale: LocalePreference
  /** Bounded interface text scale; 110 is the designed default. */
  interfaceFontScale: InterfaceFontScale
  /** Alpha for chat bubbles and the composer, 0–100; 100 keeps today's solid surfaces. */
  surfaceOpacity: number
  /** Order the renderer derives for project lists; 'recent' keeps launch behaviour unchanged. */
  projectSortMode: ProjectSortMode
  sidebarOpen: boolean
  inspectorOpen: boolean
  showFileChangesPopup: boolean
  /** Play a chime, show a system notification and count finished chats on the taskbar badge when a reply finishes elsewhere. */
  turnNotifications: boolean
  checkoutStrategy: CheckoutStrategy
  /** Keep the desktop process available for scheduled work after its window closes. */
  keepRunningInBackground: boolean
  /** Ask the operating system to launch PiRig when the user signs in. */
  launchAtLogin: boolean
  terminalOpen: boolean
  defaultInspectorTab: InspectorTab
  browserHome: string
  browserAskForDownloads: boolean
  terminalShell: string
  /** Absolute shell executable the agent's command tool runs; blank keeps the harness's own discovery. */
  agentShellPath: string
  reduceMotion: boolean
  showReasoningSummaries: boolean
  showToolCalls: boolean
  messageEnterAction: MessageEnterAction
  /** Child agents rest as full cards or as compact round badges. */
  childCardShape: ChildCardShape
  /** Pi subagent prompt policy; disabled turns every built-in subagent off. */
  piSubagentMode: PiSubagentMode
  /** OMP task subagents; disabled blocks the task tool at the extension boundary. */
  ompSubagentsEnabled: boolean
  /**
   * Replace every OMP task child's inherited system prompt with a short one.
   * OMP always appends the parent's full prompt and offers no switch, so this is
   * the only way to stop paying for that prefix on every child launch.
   */
  ompSubagentMinimalPrompt: boolean
  /**
   * The text that replaces a task child's inherited prompt. Mirrored into
   * `omp-subagent-prompt.md` under the user data directory, which the extension
   * reads on every launch, so editing either side takes effect immediately.
   */
  ompSubagentPrompt: string
  /** Per-harness model routing for main sessions, chat-capable subsessions, and one-shot subagents. */
  modelRouting: Record<HarnessId, ModelRouting>
  /** Image-generation endpoints the user added; secrets are held by the main process only. */
  mediaEndpoints: MediaEndpoint[]
  /** Endpoint and model the injected image tool uses; blank ids keep image generation off. */
  mediaImage: MediaRouting
  /** Read-aloud engine, voice, and rate; the main process does the speaking. */
  tts: TtsSettings
  /** Speech endpoints the user added for the OpenAI-compatible engine. */
  ttsEndpoints: TtsEndpoint[]
  /** Optional absolute executable overrides; blank keeps automatic discovery. */
  runtimePaths: Record<HarnessId, string>
  /** PiRig-managed ask_user tool, shared by every interactive harness. */
  askUserEnabled: boolean
  /** Visible time allowed for app-owned questionnaires; 0 waits until answered. Harness deadlines are unchanged. */
  askUserTimeoutMs: number
  /** Expose PiRig's thread-scoped in-app browser controls to new sessions. */
  browserEnabled: boolean
  /** Expose the separately installed TryCUA driver to new sessions through its official CLI. */
  computerUseEnabled: boolean
  /** Providers hidden from PiRig's model picker. */
  disabledProviders: string[]
  /** Models hidden from PiRig's model picker, stored as provider/model keys. */
  disabledModels: string[]
  /** Providers hidden from PiRig's OMP model picker; OMP config is untouched. */
  ompDisabledProviders: string[]
  /** Models hidden from PiRig's OMP model picker; OMP config is untouched. */
  ompDisabledModels: string[]
  /** Providers hidden from PiRig's pi model picker; pi config is untouched. */
  piDisabledProviders: string[]
  /** Models hidden from PiRig's pi model picker; pi config is untouched. */
  piDisabledModels: string[]
  /** Last usable model selected in each harness; blank falls back to the first usable catalog model. */
  lastSelectedModels: Record<HarnessId, string>
  /** Harness whose workspace the renderer shows; new installs default to 'omp'. */
  activeHarness: HarnessId
  /** OMP tool-approval override; 'inherit' leaves OMP's own config in charge. */
  ompApprovalMode: OmpApprovalMode
  /** Idle session children kept resident per harness so returning to a dialog reattaches instead of cold-starting. 0 releases every idle child. */
  residentSessions: number
  /** Release the other harness's idle children when the active harness changes, trading faster return for memory. */
  releaseInactiveHarness: boolean
  /** Spawn the harness runtimes as soon as the window is ready instead of waiting for the first prompt. */
  prewarmRuntimes: boolean
  /** Harnesses that were running when the app last closed; the prewarm pass restores exactly these. */
  warmedHarnesses: HarnessId[]
  /** Compact automatically once context usage reaches this percentage; 0 turns automatic compaction off. */
  compactThreshold: number
  /** Recent turns requested verbatim when compacting. The harness is instructed, not forced. */
  compactKeepTurns: number
  /** Hard token cap for raw context retained after compaction. Ignored when compactKeepTurns is 0. */
  compactTokenCap: number
}
