import { describe, expect, it, vi } from 'vitest'
import { KernelHealthService } from '../../electron/main/kernel-health'
import type { HarnessDescriptor } from '../../electron/main/harness'
import type { ProcessResult } from '../../electron/main/process-utils'

const okRun = (stdout: string) => async (): Promise<ProcessResult> => ({ code: 0, stdout, stderr: '', timedOut: false, outputExceeded: false, signal: null, stdoutBytes: stdout.length, stderrBytes: 0 })

function service(overrides: {
  discover?: (descriptor: HarnessDescriptor, configured: string) => Promise<string | null>
  run?: (file: string, args: readonly string[]) => Promise<ProcessResult>
  handshake?: (file: string, args: readonly string[], command: Record<string, unknown>, cwd: string) => Promise<{ ok: boolean; detail: string }>
} = {}) {
  const made: string[] = []
  const removed: string[] = []
  const instance = new KernelHealthService({
    platform: 'win32',
    environment: { PATH: '' },
    home: 'C:\\Users\\test',
    now: () => 0,
    discover: overrides.discover ?? (async () => 'C:\\omp\\omp.exe'),
    run: overrides.run ?? okRun('omp 1.2.3\n--mode --cwd --resume --model --thinking --approval-mode --append-system-prompt --extension'),
    handshake: overrides.handshake ?? (async () => ({ ok: true, detail: 'response frame received' })),
    makeTempDir: async () => { const dir = `C:\\temp\\probe-${made.length}`; made.push(dir); return dir },
    removeTempDir: async (dir) => { removed.push(dir) },
  })
  return { instance, made, removed }
}

describe('KernelHealthService', () => {
  it('reports a missing kernel without probing version, flags or handshake', async () => {
    const run = vi.fn(okRun(''))
    const handshake = vi.fn(async () => ({ ok: true, detail: '' }))
    const { instance } = service({ discover: async () => null, run, handshake })
    const reports = await instance.report()
    expect(reports).toHaveLength(2)
    for (const report of reports) {
      expect(report.found).toBe(false)
      expect(report.path).toBeNull()
      expect(report.checks.map((check) => check.id)).toEqual(['discovery'])
    }
    expect(run).not.toHaveBeenCalled()
    expect(handshake).not.toHaveBeenCalled()
  })

  it('collects version, adapter flags and a live handshake for a found kernel', async () => {
    const { instance, made, removed } = service()
    const [omp] = await instance.report()
    expect(omp).toMatchObject({ found: true, path: 'C:\\omp\\omp.exe', version: '1.2.3' })
    expect(omp.checks.map((check) => [check.id, check.ok])).toEqual([
      ['discovery', true], ['version', true], ['flags', true], ['handshake', true],
    ])
    expect(made).toHaveLength(2)
    expect(removed).toEqual(made)
  })

  it('fails the flag check when a kernel upgrade drops an adapter flag', async () => {
    const { instance } = service({ run: okRun('omp 2.0.0\n--mode --cwd --model') })
    const [omp] = await instance.report()
    const flags = omp.checks.find((check) => check.id === 'flags')!
    expect(flags.ok).toBe(false)
    expect(flags.detail).toContain('--resume')
    expect(flags.detail).toContain('--extension')
    expect(omp.checks.find((check) => check.id === 'version')!.ok).toBe(true)
  })

  it('surfaces a failed handshake and still cleans the temp directory', async () => {
    const { instance, removed } = service({ handshake: async () => ({ ok: false, detail: 'exited early (code 1)' }) })
    const [omp] = await instance.report()
    expect(omp.checks.find((check) => check.id === 'handshake')).toMatchObject({ ok: false, detail: 'exited early (code 1)' })
    expect(omp.detail).toContain('handshake failed')
    expect(removed).toHaveLength(2)
  })

  it('honours the configured path override and coalesces concurrent reports', async () => {
    const discover = vi.fn(async (_descriptor: HarnessDescriptor, configured: string) => configured || null)
    const instance = new KernelHealthService({
      platform: 'win32', environment: { PATH: '' }, home: 'C:\\Users\\test', now: () => 0,
      configuredPaths: () => ({ omp: 'D:\\OMP\\omp.exe', pi: '' }),
      discover,
      run: okRun('omp 1.0.0\n--mode --cwd --resume --model --thinking --approval-mode --append-system-prompt --extension'),
      handshake: async () => ({ ok: true, detail: 'ok' }),
      makeTempDir: async () => 'C:\\temp\\x',
      removeTempDir: async () => {},
    })
    const [first, second] = await Promise.all([instance.report(), instance.report()])
    expect(first).toBe(second)
    expect(first[0].path).toBe('D:\\OMP\\omp.exe')
    expect(first[1].found).toBe(false)
    expect(discover).toHaveBeenCalledTimes(2)
  })
})