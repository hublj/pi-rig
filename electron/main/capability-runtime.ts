import type { RuntimeEnvironmentScope } from './agent-rpc'
import type { AppSettings, HarnessId, RuntimeInfo, SkillRecord } from '../../src/types/api'
import type { CuaDriverStatus } from './cua-driver'
import { HARNESSES } from './harness'
import type { CapabilityScope } from './lib/capability-bridge'

export interface RuntimeCapabilityBridge {
  environmentFor(scope: CapabilityScope): NodeJS.ProcessEnv
  revoke(token: string | undefined): boolean
}

export interface RuntimeCapabilityBridges {
  scheduleBridge: RuntimeCapabilityBridge
  browserBridge: RuntimeCapabilityBridge
  collaborationBridge: RuntimeCapabilityBridge
  mediaBridge: RuntimeCapabilityBridge
  shellJobs: RuntimeCapabilityBridge
}

const TOKEN_KEYS = {
  scheduleBridge: 'PIRIG_SCHEDULE_TOKEN',
  browserBridge: 'PIRIG_BROWSER_TOKEN',
  collaborationBridge: 'PIRIG_COLLABORATION_TOKEN',
  mediaBridge: 'PIRIG_MEDIA_TOKEN',
  shellJobs: 'PIRIG_SHELL_JOB_TOKEN',
} as const

type BridgeName = keyof RuntimeCapabilityBridges

/** A failed environment build must release every claim it already minted. */
export function buildCapabilityEnvironment(
  bridges: RuntimeCapabilityBridges,
  build: (mint: (name: BridgeName, scope: CapabilityScope) => NodeJS.ProcessEnv) => NodeJS.ProcessEnv,
): NodeJS.ProcessEnv {
  const minted: Array<{ bridge: RuntimeCapabilityBridge; token: string | undefined }> = []
  try {
    return build((name, scope) => {
      const bridge = bridges[name]
      const environment = bridge.environmentFor(scope)
      minted.push({ bridge, token: environment[TOKEN_KEYS[name]] })
      return environment
    })
  } catch (error) {
    for (const { bridge, token } of minted) {
      try { bridge.revoke(token) } catch { /* Preserve the construction failure while attempting every cleanup. */ }
    }
    throw error
  }
}

/** Filesystem locations of the three shared capability extensions injected into extension-based harnesses. */
export interface CapabilityExtensionPaths {
  schedule: string
  browser: string
  askUser: string
  subagentGuard: string
  subagentRoute: string
  /** Rewrites a task child's inherited system prompt; loaded only when trimming is on. */
  subagentPrompt: string
  image: string
  compaction: string
}

/**
 * Runtime environment for the extension-injected harnesses (OMP and pi, which
 * share pi's ancestral extension API): the capability-broker variables from
 * the schedule bridge and lazily enabled browser bridge minus the legacy-only
 * --skill paths, plus the three PIRIG_*_EXTENSION_PATH variables the harness adapters turn
 * into --extension argv. Both harnesses must receive the identical surface.
 */
export function extensionRuntimeEnvironment(
  scheduleBridgeEnvironment: NodeJS.ProcessEnv,
  browserBridgeEnvironment: () => NodeJS.ProcessEnv,
  extensionPaths: CapabilityExtensionPaths,
  askUserEnabled = true,
  browserEnabled = true,
  mediaBridgeEnvironment: () => NodeJS.ProcessEnv = () => ({}),
): NodeJS.ProcessEnv {
  const { PIRIG_SCHEDULE_SKILL_PATH: _scheduleSkill, ...scheduleEnvironment } = scheduleBridgeEnvironment
  const browserEnvironment = browserEnabled ? browserBridgeEnvironment() : {}
  const { PIRIG_BROWSER_SKILL_PATH: _browserSkill, ...runtimeBrowserEnvironment } = browserEnvironment
  const mediaEnvironment = mediaBridgeEnvironment()
  return {
    ...scheduleEnvironment,
    ...runtimeBrowserEnvironment,
    ...mediaEnvironment,
    PIRIG_SCHEDULE_EXTENSION_PATH: extensionPaths.schedule,
    PIRIG_BROWSER_EXTENSION_PATH: browserEnabled ? extensionPaths.browser : undefined,
    PIRIG_ASK_USER_EXTENSION_PATH: askUserEnabled ? extensionPaths.askUser : undefined,
    // No broker claim means image generation is off: the extension stays unloaded
    // rather than registering a tool that can only fail.
    PIRIG_MEDIA_EXTENSION_PATH: mediaEnvironment.PIRIG_MEDIA_URL ? extensionPaths.image : undefined,
    PIRIG_COMPACTION_EXTENSION_PATH: extensionPaths.compaction,
    PIRIG_MANAGES_ASK_USER: '1',
  }
}

export interface ExtensionHarnessEnvironmentDependencies extends RuntimeCapabilityBridges {
  harness: 'omp' | 'pi'
  settings: Pick<AppSettings, 'browserEnabled' | 'askUserEnabled' | 'computerUseEnabled' | 'ompSubagentsEnabled' | 'ompSubagentMinimalPrompt' | 'mediaImage' | 'compactKeepTurns' | 'compactTokenCap'>
  extensionPaths: CapabilityExtensionPaths
  cuaDriver: { executable(): string | null }
  computerUseSkillPath: string
  piFastModeExtensionPath?: string
  /** Re-registers the bash tool with OEM-aware stream decoding. */
  shellOutputExtensionPath?: string
  contextPrefixExtensionPath: string
  subagentGuardExtensionPath: string
  subagentRouteExtensionPath: string
  /** Pinned OMP child model; blank keeps OMP's native parent-model inheritance. */
  ompSubagentModel?: string
  /** Editable copy of the trimmed prompt; the extension re-reads it on every launch. */
  ompSubagentPromptFile?: string
}

export function extensionHarnessRuntimeEnvironment(scope: RuntimeEnvironmentScope, dependencies: ExtensionHarnessEnvironmentDependencies): NodeJS.ProcessEnv {
  const { settings, harness } = dependencies
  const cuaDriverPath = settings.computerUseEnabled ? dependencies.cuaDriver.executable() : null
  return buildCapabilityEnvironment(dependencies, (mint) => ({
    ...extensionRuntimeEnvironment(mint('scheduleBridge', scope), () => mint('browserBridge', scope), dependencies.extensionPaths, settings.askUserEnabled && scope.interactive, settings.browserEnabled,
      () => (settings.mediaImage.endpointId && settings.mediaImage.model ? mint('mediaBridge', scope) : {})),
    ...mint('collaborationBridge', { ...scope, harness }),
    ...mint('shellJobs', { ...scope, harness }),
    ...(harness === 'pi' ? { PIRIG_PI_FAST_MODE_EXTENSION_PATH: dependencies.piFastModeExtensionPath } : {}),
    ...(harness === 'omp' ? {
      PIRIG_OMP_SUBAGENTS_ENABLED: settings.ompSubagentsEnabled ? '1' : '0',
      PIRIG_OMP_SUBAGENT_MODEL: dependencies.ompSubagentModel || undefined,
      PIRIG_SUBAGENT_GUARD_EXTENSION_PATH: dependencies.subagentGuardExtensionPath,
      PIRIG_SUBAGENT_ROUTE_EXTENSION_PATH: dependencies.subagentRouteExtensionPath,
      // OMP always inherits the parent's full prompt into `task` children. When
      // trimming is on the extension is loaded and swaps in a short prompt; when
      // off the path is dropped so the extension never registers at all.
      PIRIG_SUBAGENT_PROMPT_EXTENSION_PATH: settings.ompSubagentMinimalPrompt ? dependencies.extensionPaths.subagentPrompt : undefined,
      PIRIG_OMP_SUBAGENT_MINIMAL_PROMPT: settings.ompSubagentMinimalPrompt ? '1' : undefined,
      PIRIG_OMP_SUBAGENT_PROMPT_FILE: settings.ompSubagentMinimalPrompt ? dependencies.ompSubagentPromptFile : undefined,
    } : {}),
    PIRIG_SHELL_OUTPUT_EXTENSION_PATH: dependencies.shellOutputExtensionPath,
    // The compaction extension reads these when a kernel-triggered compaction
    // has no PiRig /compact instruction carrying the turn count.
    PIRIG_COMPACT_KEEP_TURNS: String(settings.compactKeepTurns),
    PIRIG_COMPACT_TOKEN_CAP: String(settings.compactTokenCap),
    PIRIG_CUA_DRIVER_PATH: cuaDriverPath ?? undefined,
    PIRIG_COMPUTER_USE_SKILL_PATH: cuaDriverPath ? dependencies.computerUseSkillPath : undefined,
    PIRIG_CONTEXT_PREFIX_EXTENSION_PATH: dependencies.contextPrefixExtensionPath,
  }))

}

interface RuntimeCapabilityBinding {
  bindSession(token: string | undefined, sessionFile: string | undefined, runtimeId?: string): void
}

/** Bind the first session discovered by a newly started runtime on every broker. */
export function bindRuntimeCapabilities(environment: NodeJS.ProcessEnv, info: RuntimeInfo, bridges: Record<BridgeName, RuntimeCapabilityBinding>): void {
  for (const name of ['scheduleBridge', 'browserBridge', 'collaborationBridge', 'mediaBridge', 'shellJobs'] as const) {
    bridges[name].bindSession(environment[TOKEN_KEYS[name]], info.sessionFile, info.runtimeId)
  }
}


export interface BundledCapabilityPaths {
  scheduleSkill: string
  scheduleExtension: string
  browserSkill: string
  browserExtension: string
  askUserExtension: string
  computerUseSkill: string
}

/** The fixed capabilities shown in each harness's plugin catalog. */
export function builtInCapabilities(harness: HarnessId, options: {
  paths: BundledCapabilityPaths
  settings: Pick<AppSettings, 'browserEnabled' | 'askUserEnabled' | 'computerUseEnabled'>
  driverStatus?: CuaDriverStatus
}): SkillRecord[] {
  const { paths, settings, driverStatus } = options
  const schedule: SkillRecord = {
    id: 'omp-work-schedules', name: 'Scheduled tasks',
    description: 'Create and manage durable project and thread schedules from an agent.',
    kind: 'extension', location: 'system', path: paths.scheduleExtension, enabled: true,
  }
  const askUser: SkillRecord = {
    id: 'pirig-ask-user', name: 'Ask user',
    description: `Ask focused multiple-choice questions in the PiRig app with ${HARNESSES[harness].productName}.`,
    kind: 'extension', location: 'system', path: paths.askUserExtension, enabled: settings.askUserEnabled,
  }
  const browser: SkillRecord = {
    id: 'omp-work-browser', name: 'Browser',
    description: 'Drive this thread’s in-app browser and read its terminal output with terminal_read.',
    kind: 'extension', location: 'system', path: paths.browserExtension, enabled: settings.browserEnabled,
  }
  const computerUse: SkillRecord = {
    id: 'pirig-computer-use', name: 'Computer Use | TryCUA',
    description: 'Drive native apps through a separately installed TryCUA driver. Install the driver before enabling.',
    kind: 'extension', location: 'system', path: paths.computerUseSkill, enabled: settings.computerUseEnabled,
    availability: settings.computerUseEnabled && driverStatus ? { available: driverStatus.available, detail: driverStatus.detail, actionUrl: driverStatus.available ? undefined : driverStatus.installUrl } : undefined,
  }
  return [schedule, browser, askUser, computerUse]
}
