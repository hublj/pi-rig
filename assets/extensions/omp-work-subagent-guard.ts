/**
 * PiRig subagent guard for OMP.
 *
 * OMP's task executor always appends the parent's default prompt to every
 * child, and the core has no setting to turn that off. PiRig therefore owns
 * the hard boundary here: when the user disables OMP subagents in Settings,
 * this extension blocks a main-session `task` call before it spawns anything.
 * It registers unconditionally so the host surface stays stable; the handler
 * is a no-op when the environment still enables subagents.
 */

interface ToolCallEvent {
  toolName?: unknown
}

interface GuardContext {
  agent?: { kind?: unknown }
}

interface GuardApi {
  on(
    event: 'tool_call',
    handler: (event: ToolCallEvent, context: GuardContext) => unknown,
  ): void
}

export default function ompWorkSubagentGuard(pi: GuardApi): void {
  pi.on('tool_call', (event, context) => {
    if (process.env.PIRIG_OMP_SUBAGENTS_ENABLED !== '0') return undefined
    if (context?.agent?.kind !== 'main') return undefined
    if (event?.toolName !== 'task') return undefined
    return { block: true, reason: 'OMP subagents are disabled in PiRig settings.' }
  })
}
