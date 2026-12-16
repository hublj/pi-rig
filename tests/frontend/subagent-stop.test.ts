import { expect, it, vi } from 'vitest'
import { stopPiSubagent, subagentStopPrompt } from '../../src/lib/subagent-stop'
import type { PiRigApi } from '../../src/types/api'

it('builds a stop slash command only for a safe run id', () => {
  expect(subagentStopPrompt('run-1_abc')).toBe('/subagents-stop run-1_abc')
  expect(subagentStopPrompt('../run')).toBeUndefined()
  expect(subagentStopPrompt('run id')).toBeUndefined()
  expect(subagentStopPrompt(undefined)).toBeUndefined()
})

it('sends the stop prompt to the resident runtime without invoking the model', async () => {
  const command = vi.fn(async () => ({ success: true, data: { agentInvoked: false } }))
  const bridge = { agent: { command } } as unknown as PiRigApi
  await expect(stopPiSubagent(bridge, 'runtime-1', 'run-1')).resolves.toEqual({ ok: true })
  expect(command).toHaveBeenCalledWith('runtime-1', { type: 'prompt', message: '/subagents-stop run-1' })
})

it('aborts a phantom turn and reports failure when the kernel treats the stop as a prompt', async () => {
  const command = vi.fn()
    .mockResolvedValueOnce({ success: true, data: { agentInvoked: true } })
    .mockResolvedValueOnce({ success: true, data: {} })
  const bridge = { agent: { command } } as unknown as PiRigApi
  const result = await stopPiSubagent(bridge, 'runtime-1', 'run-1')
  expect(result.ok).toBe(false)
  expect(command).toHaveBeenNthCalledWith(2, 'runtime-1', { type: 'abort' })
})

it('returns the harness rejection or transport error as a failure', async () => {
  const rejected = { agent: { command: vi.fn(async () => ({ success: false })) } } as unknown as PiRigApi
  expect((await stopPiSubagent(rejected, 'runtime-1', 'run-1')).ok).toBe(false)
  const offline = { agent: { command: vi.fn(async () => { throw new Error('runtime gone') }) } } as unknown as PiRigApi
  expect(await stopPiSubagent(offline, 'runtime-1', 'run-1')).toEqual({ ok: false, error: 'runtime gone' })
})