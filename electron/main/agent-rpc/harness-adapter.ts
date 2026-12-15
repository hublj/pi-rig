import { parseContextUsage } from '../../../src/lib/usage'
export { parseContextUsage, parseSessionUsage } from '../../../src/lib/usage'
import type { AgentTodoPhase, HarnessId, AgentContextUsage, RuntimeInfo, SessionActionSnapshot } from '../../../src/types/api'
import { parseAgentTodoPhases } from '../../../src/lib/agent-todos'
import { MAX_QUEUED_ACTIONS } from '../../../src/lib/session-actions'
import { extensionInjections } from '../extension-manifest'
import { HARNESSES } from '../harness'
import { isRecord } from '../validation'
import type { RpcObject } from './types'
import type { ValidatedRpcCommand } from './command-schema'

/** Normalized start inputs the manager resolves before the harness turns them into argv. */
export interface HarnessStartArgsInput {
  cwd: string
  sessionPath?: string
  /** Provider from the resolved catalog descriptor; absent when no catalog resolved the model. */
  providerId?: string
  /** Catalog model id, or the raw renderer-provided model string when no catalog resolved it. */
  modelId?: string
  thinking?: string
  /** OMP-only approval override; ignored by harnesses without the flag. */
  approvalMode?: string
  environment: NodeJS.ProcessEnv
}

/** One piece of the prompt prefix a harness reports at runtime. */
export interface PromptPrefixReading {
  kind: 'prompt' | 'tools' | 'skills' | 'instructions'
  chars: number
}

/** Harness-specific fields read from get_state data, normalized to legacy harness vocabulary. */
export interface HarnessStateReading {
  serviceTier?: 'default' | 'priority'
  contextUsage?: AgentContextUsage
  sessionActions?: SessionActionSnapshot
  /** Task list the harness reports in get_state; absent when it reports none. */
  todoPhases?: AgentTodoPhase[]
  /** Prefix pieces the harness reports in get_state; absent when it reports none. */
  promptPrefix?: PromptPrefixReading[]
}

/**
 * Per-harness strategy for the shared RPC runtime: argv construction,
 * handshake shape, command/event vocabulary translation, and fast-mode
 * mapping. Transport framing, correlation, limits, and the compaction
 * watchdog stay shared and unchanged.
 */
export interface HarnessRpcAdapter {
  readonly id: HarnessId
  /** Product-facing agent name used in error messages. */
  readonly agentName: string
  /** Protocol version to negotiate before the first get_state; undefined skips negotiation. */
  readonly negotiateProtocolVersion?: number
  /** Whether v2 base64 rpc_chunk frames may arrive and must be reassembled. */
  readonly chunkedFrames: boolean
  /**
   * False when the harness never emits session_action_update: the runtime
   * then forwards each queue change it reads from get_state as a synthetic
   * update and refreshes get_state when a run ends. Absent means true.
   */
  readonly sessionActionEvents?: boolean
  /**
   * The errors the harness fails a compact command with when there is
   * nothing to compact yet: the session is too short, or already ends in a
   * compaction. Pi, OMP and the Rust harness tell such a refusal from a failure
   * nowhere else.
   */
  readonly compactRefusal: RegExp
  buildStartArgs(input: HarnessStartArgsInput): string[]
  /** Renderer command vocabulary → harness wire vocabulary. Throws for commands the harness does not support. */
  translateCommand(command: ValidatedRpcCommand): RpcObject
  /**
   * Harness event → legacy harness event vocabulary, given the runtime state before the
   * event. One harness event may expand into several, which the runtime
   * handles in order; null swallows the event entirely.
   */
  normalizeEvent(event: RpcObject, state: Readonly<RuntimeInfo>): RpcObject | readonly RpcObject[] | null
  /** The wire command that applies a service-tier preference; absent when the harness has no service tier, which the runtime reports as unsupported. */
  buildServiceTierCommand?(serviceTier: 'default' | 'priority'): RpcObject
  /** Reads harness-specific state fields out of get_state data. */
  readState(data: RpcObject): HarnessStateReading
  /**
   * The command that asks the harness for the prompt prefix it sends, when it
   * reports one on request instead of inside get_state. Absent for a harness
   * that reports it in get_state or not at all.
   */
  prefixCommand?: { type: string }
  /** Turns that command's answer into prefix pieces; pairs with prefixCommand. */
  readPrefix?(data: RpcObject): PromptPrefixReading[] | undefined
}

const unsafeArgValue = (value: string): boolean => value.startsWith('-') || /[\r\n]/.test(value)

function queuePreviews(value: unknown): string[] | null {
  return Array.isArray(value) && value.every((entry) => typeof entry === 'string') ? value : null
}

function liveSteeredCount(value: unknown, steeringLength: number): number {
  return typeof value === 'number' && Number.isSafeInteger(value)
    ? Math.min(Math.max(value, 0), steeringLength)
    : 0
}

/** The legacy-harness-vocabulary queue view of one steering/follow-up snapshot. */
function queueSnapshot(
  steering: string[],
  followUps: string[],
  liveSteered: number,
  streaming: boolean,
): SessionActionSnapshot {
  // OMP keeps a steer in its steering list after injecting it live into the
  // streaming response; those leading entries are already delivered, so only
  // the rest still wait in the tray. Pi omits the field and has none.
  const pendingSteering = steering.slice(liveSteered)
  return {
    queuedCount: Math.min(MAX_QUEUED_ACTIONS, pendingSteering.length + followUps.length),
    steering: pendingSteering.slice(0, MAX_QUEUED_ACTIONS),
    followUps: followUps.slice(0, MAX_QUEUED_ACTIONS),
    // Delivery removes a steer from the queue while its run is still active;
    // the renderer uses this marker to tell a pickup from a cancelled queue.
    ...(streaming ? { active: { kind: 'turn', phase: 'running' } } : {}),
  }
}

/**
 * Pi and OMP report their whole steering/follow-up queue on every change as
 * `queue_update`. The shared runtime and renderer track that queue through the
 * legacy-harness-vocabulary `session_action_update`, so translate here instead of
 * letting a queue change reach the renderer as an unknown event: without this
 * mapping a picked-up steer stays in the composer tray forever.
 */
function queueUpdateEvent(event: RpcObject, state: Readonly<RuntimeInfo>): RpcObject | null {
  const steering = queuePreviews(event.steering)
  const followUps = queuePreviews(event.followUp)
  if (!steering || !followUps) return null
  return {
    type: 'session_action_update',
    actions: queueSnapshot(steering, followUps, liveSteeredCount(event.liveSteered, steering.length), state.isStreaming),
  }
}

const stripStreamingBehavior = (command: RpcObject): RpcObject => {
  if (command.type !== 'prompt' || command.streamingBehavior === undefined) return command
  // Pi and OMP drop streamingBehavior pending compatibility verification.
  const { streamingBehavior: _, ...rest } = command
  return rest
}

/** Thrown for a renderer command the harness cannot run; callers may fall back to another path. */
export class UnsupportedRpcCommandError extends Error {
  constructor(readonly command: string, harnessLabel: string) {
    super(`RPC command ${command} is not supported by the ${harnessLabel} harness`)
    this.name = 'UnsupportedRpcCommandError'
  }
}

/** A command translator that refuses the `unsupported` commands and passes every other command through. */
function rejectCommands(unsupported: ReadonlySet<string>, harnessLabel: string): (command: ValidatedRpcCommand) => ValidatedRpcCommand {
  return (command) => {
    const type = command.type
    if (unsupported.has(type)) throw new UnsupportedRpcCommandError(type, harnessLabel)
    return command
  }
}

/**
 * Called once when a start fails, with the adapter that start used. True
 * means the cause was repaired and the start is worth one more attempt.
 */
export type StartRecovery = (error: unknown, adapter: HarnessRpcAdapter) => Promise<boolean>

// Commands from the original legacy RPC vocabulary that neither shipped harness
// implements: the daemon/heartbeat and inter-agent messaging families.
const UNSUPPORTED_HARNESS_COMMANDS = new Set([
  'send_message', 'clone', 'set_heartbeat', 'update_heartbeat', 'manage_heartbeat', 'observe', 'unobserve',
  'list_heartbeats', 'get_heartbeat', 'agent_messages_status', 'agent_messages_pause', 'agent_messages_resume',
  'agent_messages_clear',
])

const rejectOmpCommands = rejectCommands(UNSUPPORTED_HARNESS_COMMANDS, 'OMP')
// pi keeps the legacy RPC vocabulary (fork/get_fork_messages pass through
// untranslated) but lacks the daemon/heartbeat family OMP rejects, clone
// included.
const rejectPiCommands = rejectCommands(UNSUPPORTED_HARNESS_COMMANDS, 'Pi')

const RUNTIME_APPROVAL_MODES = new Set(['always-ask', 'write', 'yolo'])

/**
 * OMP's get_state reports the prompt it sends as `systemPrompt` (an ordered list
 * of strings) and the loadout as `dumpTools` (name, description, wire schema).
 * Both are the real wire payload, so the prefix splits exactly instead of being
 * inferred from a session file.
 */
function promptPrefixFromOmpState(data: RpcObject): PromptPrefixReading[] | undefined {
  const readings: PromptPrefixReading[] = []
  const promptChars = Array.isArray(data.systemPrompt)
    ? data.systemPrompt.reduce<number>((total, part) => total + (typeof part === 'string' ? part.length : 0), 0)
    : 0
  if (promptChars > 0) readings.push({ kind: 'prompt', chars: promptChars })
  if (Array.isArray(data.dumpTools)) {
    const toolChars = data.dumpTools.reduce<number>((total, tool) => {
      if (!isRecord(tool)) return total
      const name = typeof tool.name === 'string' ? tool.name.length : 0
      const description = typeof tool.description === 'string' ? tool.description.length : 0
      return total + name + description + jsonChars(tool.parameters)
    }, 0)
    if (toolChars > 0) readings.push({ kind: 'tools', chars: toolChars })
  }
  return readings.length > 0 ? readings : undefined
}

function jsonChars(value: unknown): number {
  try {
    const serialized = JSON.stringify(value)
    return typeof serialized === 'string' ? serialized.length : 0
  } catch {
    return 0
  }
}

export const OMP_RPC_ADAPTER: HarnessRpcAdapter = {
  id: 'omp',
  agentName: HARNESSES.omp.agentName,
  negotiateProtocolVersion: 2,
  chunkedFrames: true,
  // OMP's ManualCompactionNoOpError messages.
  compactRefusal: /^(?:Already compacted|Nothing to compact \(session too small(?: or already rolled over)?\))$/,
  buildStartArgs: (input) => {
    const args = ['--mode', 'rpc', '--cwd', input.cwd]
    if (input.sessionPath) args.push('--resume', input.sessionPath)
    if (input.modelId !== undefined) {
      // OMP takes a single provider/id selector; a raw model string with no
      // resolved provider descriptor is passed through as-is.
      const model = input.providerId ? `${input.providerId}/${input.modelId}` : input.modelId
      if (unsafeArgValue(model)) throw new TypeError('Invalid model')
      args.push('--model', model)
    }
    if (input.thinking) args.push('--thinking', input.thinking)
    if (input.approvalMode !== undefined) {
      if (!RUNTIME_APPROVAL_MODES.has(input.approvalMode)) throw new TypeError('Invalid approval mode')
      args.push('--approval-mode', input.approvalMode)
    }
    const computerUseSkillPath = input.environment.PIRIG_COMPUTER_USE_SKILL_PATH
    if (computerUseSkillPath && !unsafeArgValue(computerUseSkillPath)) args.push('--append-system-prompt', computerUseSkillPath)
    // OMP has no --skill flag: app capabilities are injected as explicit,
    // self-contained extensions while normal OMP skills remain discovery-based.
    for (const injection of extensionInjections('omp')) {
      const extensionPath = input.environment[injection.environmentVariable]
      if (extensionPath && !unsafeArgValue(extensionPath)) args.push('--extension', extensionPath)
    }
    return args
  },
  translateCommand: (raw) => {
    const command = rejectOmpCommands(raw)
    if (command.type === 'fork') return { ...command, type: 'branch' }
    if (command.type === 'get_fork_messages') return { ...command, type: 'get_branch_messages' }
    return stripStreamingBehavior(command)
  },
  normalizeEvent: (event, state) => {
    if (event.type === 'queue_update') return queueUpdateEvent(event, state)
    if (event.type === 'auto_compaction_start') return { ...event, type: 'compaction_start' }
    if (event.type === 'auto_compaction_end') {
      // OMP flags a benign no-op with skipped, which the legacy harness reports as a
      // warning, and ends a shake pass that rewrote history in place without
      // a result, which would otherwise read as a failure.
      const end = { ...event, type: 'compaction_end' }
      if (event.skipped === true) return { ...end, errorSeverity: 'warning' }
      const completedInPlace = !isRecord(event.result) && event.aborted !== true && event.errorMessage === undefined
      return completedInPlace ? { ...end, completed: true } : end
    }
    // A non-terminal agent_end is a turn boundary inside a continuing run; it
    // must not finalize streaming rows in the renderer.
    if (event.type === 'agent_end' && event.isTerminal === false) return null
    return event
  },
  buildServiceTierCommand: (serviceTier) => ({ type: 'set_fast_mode', enabled: serviceTier === 'priority' }),
  readState: (data) => {
    const reading: HarnessStateReading = {}
    if (typeof data.fastModeEnabled === 'boolean') reading.serviceTier = data.fastModeEnabled ? 'priority' : 'default'
    const usage = parseContextUsage(data.contextUsage)
    if (usage) reading.contextUsage = usage
    const queued = isRecord(data.queuedMessages) ? data.queuedMessages : undefined
    const steering = queued ? queuePreviews(queued.steering) : null
    const followUps = queued ? queuePreviews(queued.followUp) : null
    if (steering && followUps) {
      // OMP 19 reports the full queue, including live-injected steers, so a
      // get_state refresh can stand in for a lost queue_update event.
      reading.sessionActions = queueSnapshot(
        steering,
        followUps,
        liveSteeredCount(queued?.liveSteered, steering.length),
        data.isStreaming === true,
      )
    } else if (Number.isSafeInteger(data.queuedMessageCount) && Number(data.queuedMessageCount) >= 0 && Number(data.queuedMessageCount) <= MAX_QUEUED_ACTIONS) {
      // Older OMP reports only the count, so the queue holds no previews to
      // reconcile against; the count still drives the idle and holding rows.
      reading.sessionActions = {
        queuedCount: Number(data.queuedMessageCount),
        steering: [],
        followUps: [],
      }
    }
    const todoPhases = parseAgentTodoPhases(data.todoPhases)
    if (todoPhases) reading.todoPhases = todoPhases
    // OMP reports what it puts ahead of the conversation, so the breakdown can
    // split the prefix instead of estimating it.
    const prefix = promptPrefixFromOmpState(data)
    if (prefix) reading.promptPrefix = prefix
    return reading
  },
}

/**
 * Base pi speaks the legacy harness's request/response envelope, command vocabulary, and
 * event names with no handshake extras: no ready frame, no protocol
 * negotiation, no chunked frames. The legacy-only daemon/heartbeat family is
 * missing; fast mode is supplied by PiRig's bundled compatibility extension.
 */
export const PI_RPC_ADAPTER: HarnessRpcAdapter = {
  id: 'pi',
  agentName: HARNESSES.pi.agentName,
  chunkedFrames: false,
  compactRefusal: /^(?:Already compacted|Nothing to compact \(session too small\))$/,
  buildStartArgs: (input) => {
    const args = ['--mode', 'rpc']
    // pi's --resume is an interactive selector; an exact session file rides --session.
    if (input.sessionPath) args.push('--session', input.sessionPath)
    if (input.modelId !== undefined) {
      if (unsafeArgValue(input.modelId)) throw new TypeError('Invalid model')
      if (input.providerId) args.push('--provider', input.providerId)
      args.push('--model', input.modelId)
    }
    if (input.thinking) args.push('--thinking', input.thinking)
    const computerUseSkillPath = input.environment.PIRIG_COMPUTER_USE_SKILL_PATH
    if (computerUseSkillPath && !unsafeArgValue(computerUseSkillPath)) args.push('--skill', computerUseSkillPath)
    // App capabilities are injected as explicit, self-contained extensions
    // (the same decision as OMP); pi's --skill flag stays unused.
    for (const injection of extensionInjections('pi')) {
      const extensionPath = input.environment[injection.environmentVariable]
      if (extensionPath && !unsafeArgValue(extensionPath)) args.push('--extension', extensionPath)
    }
    return args
  },
  translateCommand: (command) => stripStreamingBehavior(rejectPiCommands(command)),
  normalizeEvent: (event, state) => event.type === 'queue_update' ? queueUpdateEvent(event, state) : event,
  // Pi has no native tier command. Its prompt RPC invokes the bundled private
  // slash command, whose provider hook applies service_tier to supported models.
  buildServiceTierCommand: (serviceTier) => ({ type: 'prompt', message: `/pirig-fast-mode ${serviceTier}` }),
  // pi's get_state carries no serviceTier, fastModeEnabled, or contextUsage;
  // context usage flows through the shared get_session_stats path.
  readState: () => ({}),
  // Pi 1.8 rejects get_system_prompt; the shipped context-prefix extension
  // reports the same split through its custom entry instead.
}
