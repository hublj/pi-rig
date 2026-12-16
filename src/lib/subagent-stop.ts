import { errorMessage } from './errors'
import type { PiRigApi } from '@/types/api'

/** pi-subagents run ids are UUID-like path segments; anything else never reaches a slash command. */
export const SUBAGENT_RUN_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/

export function subagentStopPrompt(runId: string | undefined): string | undefined {
  return runId && SUBAGENT_RUN_ID.test(runId) ? `/subagents-stop ${runId}` : undefined
}

function responseField(value: unknown, key: string): unknown {
  return value && typeof value === 'object' ? (value as Record<string, unknown>)[key] : undefined
}

/**
 * Ask the resident parent Pi kernel to stop one async child through
 * pi-subagents' own in-process slash command. The command must not reach the
 * model: `agentInvoked: true` means this kernel ignored it as a slash command,
 * so the phantom turn is aborted and the caller receives a failure.
 */
export async function stopPiSubagent(bridge: PiRigApi, runtimeId: string, runId: string | undefined): Promise<{ ok: true } | { ok: false; error: string }> {
  const prompt = subagentStopPrompt(runId)
  if (!prompt) return { ok: false, error: 'this child is not a stoppable Pi run' }
  try {
    const response = await bridge.agent.command(runtimeId, { type: 'prompt', message: prompt })
    if (responseField(responseField(response, 'data'), 'agentInvoked') === true) {
      try { await bridge.agent.command(runtimeId, { type: 'abort' }) } catch { /* the phantom turn ends on its own */ }
      return { ok: false, error: 'this kernel cannot stop a single subagent' }
    }
    if (responseField(response, 'success') === false) return { ok: false, error: 'the harness rejected the stop' }
    return { ok: true }
  } catch (error) {
    return { ok: false, error: errorMessage(error) }
  }
}