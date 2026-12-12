import { describe, expect, it } from 'vitest'
import { assertRendererCommand, validateRpcCommand } from '../../electron/main/agent-rpc/command-schema'
import { OMP_RPC_ADAPTER, PI_RPC_ADAPTER } from '../../electron/main/agent-rpc/harness-adapter'

const validateSessionPath = async (path: string): Promise<string> => path

describe('renderer fork command', () => {
  it('lets the renderer ask for a fork', () => {
    expect(() => assertRendererCommand({ type: 'fork', entryId: 'entry-1' })).not.toThrow()
  })

  it('still keeps daemon-only commands out of the renderer', () => {
    expect(() => assertRendererCommand({ type: 'send_message' })).toThrow(/not exposed/)
    expect(() => assertRendererCommand({ type: 'switch_session' })).toThrow(/not exposed/)
  })

  it('validates the entry id before the command reaches a harness', async () => {
    await expect(validateRpcCommand({ type: 'fork', entryId: 'entry-1' }, validateSessionPath)).resolves.toEqual({ type: 'fork', entryId: 'entry-1' })
    await expect(validateRpcCommand({ type: 'fork', entryId: '' }, validateSessionPath)).rejects.toThrow()
    await expect(validateRpcCommand({ type: 'fork', entryId: 'e', extra: true }, validateSessionPath)).rejects.toThrow(/not supported/)
  })

  it('speaks branch on OMP and leaves fork alone on Pi', () => {
    expect(OMP_RPC_ADAPTER.translateCommand({ type: 'fork', entryId: 'entry-1' })).toEqual({ type: 'branch', entryId: 'entry-1' })
    expect(PI_RPC_ADAPTER.translateCommand({ type: 'fork', entryId: 'entry-1' })).toEqual({ type: 'fork', entryId: 'entry-1' })
  })
})
