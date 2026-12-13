import { afterEach, describe, expect, it, vi } from 'vitest'
import ompWorkSubagentGuard from '../../assets/extensions/omp-work-subagent-guard'

type Handler = (event: { toolName?: unknown }, context: { agent?: { kind?: unknown } }) => unknown

function guard(): Handler {
  let handler: Handler | undefined
  ompWorkSubagentGuard({
    on: (_event, next) => { handler = next },
  })
  if (!handler) throw new Error('Missing tool_call handler')
  return handler
}

afterEach(() => { vi.unstubAllEnvs() })

describe('OMP subagent guard', () => {
  it('blocks main-session task calls only when the environment disables subagents', () => {
    const call = guard()
    vi.stubEnv('PIRIG_OMP_SUBAGENTS_ENABLED', '0')
    expect(call({ toolName: 'task' }, { agent: { kind: 'main' } })).toMatchObject({ block: true })
    expect(call({ toolName: 'task' }, { agent: { kind: 'sub' } })).toBeUndefined()
    expect(call({ toolName: 'bash' }, { agent: { kind: 'main' } })).toBeUndefined()

    vi.stubEnv('PIRIG_OMP_SUBAGENTS_ENABLED', '1')
    expect(call({ toolName: 'task' }, { agent: { kind: 'main' } })).toBeUndefined()
  })
})
