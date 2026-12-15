import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PrimeEventEnvelope } from '../../src/types/api'
import { AgentShellJobBridge } from '../../electron/main/shell-jobs/agent-bridge'

const bridges: AgentShellJobBridge[] = []

afterEach(async () => {
  vi.unstubAllEnvs()
  vi.resetModules()
  await Promise.all(bridges.splice(0).map((bridge) => bridge.stop()))
})

interface ExecutableTool {
  execute(
    toolCallId: string,
    params: { command: string; timeout?: number },
    signal: AbortSignal | undefined,
    onUpdate: () => void,
    context: unknown,
  ): Promise<{ content: Array<{ type: string; text: string }> }>
}

async function fixture() {
  const events: PrimeEventEnvelope[] = []
  const bridge = new AgentShellJobBridge()
  bridge.setEventSink((envelope) => events.push(envelope))
  bridges.push(bridge)
  await bridge.start()
  const environment = bridge.environmentFor({ cwd: process.cwd(), sessionPath: '/sessions/extension.jsonl' })
  bridge.bindSession(environment.PIRIG_SHELL_JOB_TOKEN, '/sessions/extension.jsonl', 'runtime-extension')
  vi.stubEnv('PIRIG_SHELL_JOB_URL', environment.PIRIG_SHELL_JOB_URL!)
  vi.stubEnv('PIRIG_SHELL_JOB_TOKEN', environment.PIRIG_SHELL_JOB_TOKEN!)
  vi.resetModules()
  let tool: ExecutableTool | undefined
  const extension = await import('../../assets/extensions/omp-work-shell-output')
  extension.default({ registerTool: (definition: unknown) => { tool = definition as ExecutableTool } } as never)
  if (!tool) throw new Error('The shell output extension did not register its bash tool')
  return { bridge, tool, events }
}

function processEvent(event: PrimeEventEnvelope | undefined): Record<string, unknown> | undefined {
  return event && typeof event.event === 'object' && event.event !== null ? event.event as Record<string, unknown> : undefined
}

async function waitForProcessEvent(events: PrimeEventEnvelope[], status: string, timeoutMs = 4_000): Promise<Record<string, unknown>> {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    let found: Record<string, unknown> | undefined
    for (let index = events.length - 1; index >= 0; index -= 1) {
      const candidate = processEvent(events[index])
      if (candidate?.status === status) {
        found = candidate
        break
      }
    }
    if (found) return found
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  throw new Error(`No shell job event reached status ${status}`)
}

describe('shell output extension process reporting', () => {
  it('reports the actual shell PID and completes a real command', async () => {
    const { tool, events } = await fixture()
    const result = await tool.execute('call-complete', { command: 'echo hello', timeout: 10 }, undefined, () => {}, undefined)
    expect(result.content[0].text).toContain('hello')
    const event = await waitForProcessEvent(events, 'completed')
    expect(event).toMatchObject({ type: 'background_task_process', toolCallId: 'call-complete', status: 'completed', exitCode: 0 })
    expect(typeof event.pid).toBe('number')
  })

  it('lets the main process terminate the real process behind a running call', async () => {
    const { bridge, tool, events } = await fixture()
    const running = tool.execute('call-cancel', { command: 'node -e "setTimeout(() => {}, 30000)"', timeout: 30 }, undefined, () => {}, undefined)
      .then(() => undefined, (error: unknown) => error)
    await waitForProcessEvent(events, 'running')
    expect(await bridge.cancel('runtime-extension', 'call-cancel')).toBe(true)
    const outcome = await running
    // POSIX resolves the cancelled call; Windows rejects with the kill outcome.
    if (outcome !== undefined) {
      expect(outcome).toBeInstanceOf(Error)
      expect((outcome as Error).message).toMatch(/Command exited with code|Command aborted|no output/)
    }
    expect(processEvent(events.at(-1))).toMatchObject({ toolCallId: 'call-cancel', status: 'stopped' })
  })

  it('finishes the tool call when a detached descendant keeps the pipes open', async () => {
    const { tool } = await fixture()
    const started = Date.now()
    const command = `node -e "const {spawn}=require('child_process'); const c=spawn(process.execPath,['-e','setTimeout(()=>{}, 10000)'],{detached:true,stdio:'inherit'}); c.unref(); console.log('parent-exit')"`
    const result = await tool.execute('call-detached', { command, timeout: 15 }, undefined, () => {}, undefined)

    expect(result.content[0].text).toContain('parent-exit')
    // Without the drain window this waits for the detached child's inherited
    // pipe handles for its full 10 seconds.
    expect(Date.now() - started).toBeLessThan(7_000)
  }, 20_000)
})
