import { afterEach, describe, expect, it } from 'vitest'
import type { PrimeEventEnvelope } from '../../src/types/api'
import { AgentShellJobBridge } from '../../electron/main/shell-jobs/agent-bridge'

const bridges: AgentShellJobBridge[] = []

afterEach(async () => {
  await Promise.all(bridges.splice(0).map((bridge) => bridge.stop()))
})

async function fixture() {
  const killed: number[] = []
  const events: PrimeEventEnvelope[] = []
  const bridge = new AgentShellJobBridge({ now: () => 1000, kill: async (pid) => { killed.push(pid) } })
  bridge.setEventSink((envelope) => events.push(envelope))
  bridges.push(bridge)
  await bridge.start()
  const environment = bridge.environmentFor({ cwd: '/work', sessionPath: '/sessions/one.jsonl' })
  const token = environment.PIRIG_SHELL_JOB_TOKEN!
  bridge.bindSession(token, '/sessions/one.jsonl', 'runtime-a')
  const call = async (method: string, params: Record<string, unknown>, auth = token) => {
    const response = await fetch(environment.PIRIG_SHELL_JOB_URL!, {
      method: 'POST',
      headers: { Authorization: `Bearer ${auth}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ method, params }),
    })
    return { status: response.status, body: await response.json() as { ok: boolean; result?: unknown; error?: string } }
  }
  return { bridge, environment, token, killed, events, call }
}

function processEvent(event: PrimeEventEnvelope | undefined): Record<string, unknown> | undefined {
  return event && typeof event.event === 'object' && event.event !== null ? event.event as Record<string, unknown> : undefined
}

describe('AgentShellJobBridge', () => {
  it('reports the real PID and cancels only the tracked job tree', async () => {
    const { bridge, killed, events, call } = await fixture()
    expect((await call('start', { toolCallId: 'call-1', command: 'npm run build', pid: 4321, startedAt: 900 })).status).toBe(200)
    expect(processEvent(events.at(-1))).toMatchObject({ type: 'background_task_process', toolCallId: 'call-1', pid: 4321, status: 'running' })
    expect(await bridge.cancel('runtime-a', 'call-1')).toBe(true)
    expect(killed).toEqual([4321])
    expect(processEvent(events.at(-1))).toMatchObject({ toolCallId: 'call-1', pid: 4321, status: 'stopped' })
    expect(await bridge.cancel('runtime-a', 'call-1')).toBe(false)
  })

  it('does not let another runtime cancel a call id it does not own', async () => {
    const { bridge, call } = await fixture()
    await call('start', { toolCallId: 'shared-call', command: 'sleep 1', pid: 3003, startedAt: 900 })
    expect(await bridge.cancel('runtime-b', 'shared-call')).toBe(false)
    expect(await bridge.cancel('runtime-a', 'missing')).toBe(false)
  })

  it('resolves a finish that arrives before its start without leaving a running row', async () => {
    const { call, events } = await fixture()
    expect((await call('finish', { toolCallId: 'late-start', exitCode: 0, endedAt: 1100 })).status).toBe(200)
    expect((await call('start', { toolCallId: 'late-start', command: 'echo ok', pid: 5225, startedAt: 900 })).status).toBe(200)
    expect(processEvent(events.at(-1))).toMatchObject({ toolCallId: 'late-start', status: 'completed', exitCode: 0 })
  })

  it('maps exit codes and aborts to terminal states', async () => {
    const { call, events } = await fixture()
    await call('start', { toolCallId: 'failed', command: 'false', pid: 6001, startedAt: 900 })
    await call('finish', { toolCallId: 'failed', exitCode: 1, endedAt: 1000 })
    expect(processEvent(events.at(-1))).toMatchObject({ toolCallId: 'failed', status: 'failed', exitCode: 1 })

    await call('start', { toolCallId: 'aborted', command: 'sleep 1', pid: 6002, startedAt: 900 })
    await call('finish', { toolCallId: 'aborted', exitCode: 143, aborted: true, endedAt: 1000 })
    expect(processEvent(events.at(-1))).toMatchObject({ toolCallId: 'aborted', status: 'stopped', exitCode: 143 })
  })

  it('closes running rows when its runtime claim is revoked', async () => {
    const { bridge, token, events, killed, call } = await fixture()
    await call('start', { toolCallId: 'revoked', command: 'sleep 1', pid: 7007, startedAt: 900 })
    expect(bridge.revoke(token)).toBe(true)
    expect(processEvent(events.at(-1))).toMatchObject({ toolCallId: 'revoked', status: 'stopped' })
    expect(killed).toEqual([7007])
    expect(await bridge.cancel('runtime-a', 'revoked')).toBe(false)
  })

  it('rejects malformed PIDs and missing runtime binding', async () => {
    const { call } = await fixture()
    expect((await call('start', { toolCallId: 'bad-pid', command: 'x', pid: 0 })).status).toBe(400)
    const unbound = bridges[0].environmentFor({ cwd: '/work' })
    expect((await call('start', { toolCallId: 'unbound', command: 'x', pid: 1 }, unbound.PIRIG_SHELL_JOB_TOKEN)).status).toBeGreaterThanOrEqual(400)
  })
})
