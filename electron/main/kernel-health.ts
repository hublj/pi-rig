import { spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import type { HarnessId } from '../../src/types/api'
import { HARNESSES, type HarnessDescriptor } from './harness'
import { findHarnessExecutable, runProcess, type ProcessResult } from './process-utils'

/**
 * Read-only kernel health: where each harness executable was found, its version,
 * the parameter surface the adapters depend on, and one live RPC handshake.
 * Nothing here writes harness state; the handshake runs in a throwaway directory.
 */
export type KernelCheckId = 'discovery' | 'version' | 'flags' | 'handshake'

export interface KernelCheck {
  id: KernelCheckId
  ok: boolean
  detail: string
}

export interface KernelHealth {
  id: HarnessId
  productName: string
  agentName: string
  found: boolean
  path: string | null
  version: string | null
  checks: KernelCheck[]
  /** One human sentence summarising the report. */
  detail: string
}

export interface KernelHandshakeResult {
  ok: boolean
  detail: string
}

export interface KernelHealthServiceOptions {
  platform?: NodeJS.Platform
  environment?: NodeJS.ProcessEnv
  home?: string
  now?: () => number
  cacheMs?: number
  /** User-configured executable overrides, read at report time so edits apply. */
  configuredPaths?: () => Record<HarnessId, string>
  discover?: (descriptor: HarnessDescriptor, configuredPath: string) => Promise<string | null>
  run?: (file: string, args: readonly string[], options: { cwd?: string; timeoutMs: number; maxBytes: number }) => Promise<ProcessResult>
  handshake?: (file: string, args: readonly string[], command: Record<string, unknown>, cwd: string) => Promise<KernelHandshakeResult>
  makeTempDir?: () => Promise<string>
  removeTempDir?: (dir: string) => Promise<void>
}

const VERSION_PATTERN = /\bv?(\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?)\b/
const HANDSHAKE_TIMEOUT_MS = 30_000

/**
 * The flags each adapter passes when it starts a turn. Kept beside the checks
 * the way scripts/harness-preflight.mjs keeps them: a kernel upgrade that drops
 * one of these must fail the report instead of surfacing mid-turn.
 * Source of truth: electron/main/agent-rpc/harness-adapter.ts buildStartArgs.
 */
const ADAPTER_FLAGS: Record<HarnessId, readonly string[]> = {
  omp: ['--mode', '--cwd', '--resume', '--model', '--thinking', '--approval-mode', '--append-system-prompt', '--extension'],
  pi: ['--mode', '--session', '--provider', '--model', '--thinking', '--skill', '--extension'],
}

const HANDSHAKES: Record<HarnessId, { command: Record<string, unknown>; args: (cwd: string) => string[] }> = {
  omp: { command: { type: 'negotiate_protocol', protocolVersion: 2 }, args: (cwd) => ['--mode', 'rpc', '--cwd', cwd] },
  pi: { command: { type: 'get_state' }, args: () => ['--mode', 'rpc'] },
}

/** Starts `--mode rpc`, sends one frame, and treats a matching reply as transport proof. */
function rpcHandshake(file: string, args: readonly string[], command: Record<string, unknown>, cwd: string): Promise<KernelHandshakeResult> {
  return new Promise((resolve) => {
    const child = spawn(file, [...args], { cwd, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
    const id = 'pirig-kernel-health'
    let stdout = ''
    let stderr = ''
    let settled = false
    const finish = (result: KernelHandshakeResult) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      child.kill()
      resolve(result)
    }
    const timer = setTimeout(() => finish({ ok: false, detail: `no response within ${HANDSHAKE_TIMEOUT_MS / 1000}s` }), HANDSHAKE_TIMEOUT_MS)
    child.on('error', (error) => finish({ ok: false, detail: error.message }))
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk: string) => { stderr = (stderr + chunk).slice(-400) })
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk
      for (const line of stdout.split('\n').slice(0, -1)) {
        if (!line.trim()) continue
        try {
          const frame = JSON.parse(line) as { id?: string; error?: unknown }
          if (frame && frame.id === id) finish({ ok: frame.error === undefined, detail: frame.error ? JSON.stringify(frame.error).slice(0, 200) : 'response frame received' })
        } catch { /* non-JSON lines are kernel logs, not frames */ }
      }
      stdout = stdout.slice(stdout.lastIndexOf('\n') + 1)
    })
    child.on('close', (code) => finish({ ok: false, detail: `exited early (code ${code})${stderr ? `: ${stderr.trim().slice(0, 160)}` : ''}` }))
    child.stdin.write(`${JSON.stringify({ ...command, id })}\n`)
  })
}

function snippet(result: ProcessResult): string {
  const text = `${result.stderr || result.stdout}`.trim().replace(/\s+/g, ' ')
  return text.slice(0, 160) || (result.timedOut ? 'timed out' : `exit code ${result.code}`)
}

export class KernelHealthService {
  private readonly platform: NodeJS.Platform
  private readonly environment: NodeJS.ProcessEnv
  private readonly home: string
  private readonly now: () => number
  private readonly cacheMs: number
  private readonly configuredPaths: () => Record<HarnessId, string>
  private readonly discover: NonNullable<KernelHealthServiceOptions['discover']>
  private readonly run: NonNullable<KernelHealthServiceOptions['run']>
  private readonly handshake: NonNullable<KernelHealthServiceOptions['handshake']>
  private readonly makeTempDir: NonNullable<KernelHealthServiceOptions['makeTempDir']>
  private readonly removeTempDir: NonNullable<KernelHealthServiceOptions['removeTempDir']>
  private cached: { reports: KernelHealth[]; expiresAt: number } | undefined
  private pending: Promise<KernelHealth[]> | undefined

  constructor(options: KernelHealthServiceOptions = {}) {
    this.platform = options.platform ?? process.platform
    this.environment = options.environment ?? process.env
    this.home = options.home ?? homedir()
    this.now = options.now ?? (() => Date.now())
    this.cacheMs = options.cacheMs ?? 30_000
    this.configuredPaths = options.configuredPaths ?? (() => ({ omp: '', pi: '' }))
    this.discover = options.discover ?? ((descriptor, configuredPath) => findHarnessExecutable(descriptor, configuredPath || undefined))
    this.run = options.run ?? ((file, args, opts) => runProcess(file, args, opts))
    this.handshake = options.handshake ?? rpcHandshake
    this.makeTempDir = options.makeTempDir ?? (() => mkdtemp(join(tmpdir(), 'pirig-kernel-')))
    this.removeTempDir = options.removeTempDir ?? ((dir) => rm(dir, { recursive: true, force: true }))
  }

  async report(force = false): Promise<KernelHealth[]> {
    if (!force && this.cached && this.now() < this.cached.expiresAt) return this.cached.reports
    if (this.pending) return this.pending
    const pending = this.discoverAll().then((reports) => {
      this.cached = { reports, expiresAt: this.now() + this.cacheMs }
      this.pending = undefined
      return reports
    }, (error) => {
      this.pending = undefined
      throw error
    })
    this.pending = pending
    return pending
  }

  private async discoverAll(): Promise<KernelHealth[]> {
    return Promise.all(Object.values(HARNESSES).map((descriptor) => this.discoverOne(descriptor)))
  }

  private async discoverOne(descriptor: HarnessDescriptor): Promise<KernelHealth> {
    const base = { id: descriptor.id, productName: descriptor.productName, agentName: descriptor.agentName }
    const configured = this.configuredPaths()[descriptor.id] ?? ''
    const path = await this.discover(descriptor, configured)
    if (!path) {
      const detail = `No runnable ${descriptor.executableName(this.platform)} in the configured path, PATH, or standard install locations.`
      return { ...base, found: false, path: null, version: null, checks: [{ id: 'discovery', ok: false, detail }], detail }
    }
    const checks: KernelCheck[] = [{ id: 'discovery', ok: true, detail: path }]

    const versionResult = await this.run(path, ['--version'], { timeoutMs: 5_000, maxBytes: 16 * 1024 })
    const version = versionResult.code === 0 && !versionResult.timedOut
      ? VERSION_PATTERN.exec(`${versionResult.stdout}\n${versionResult.stderr}`)?.[1] ?? null
      : null
    checks.push({ id: 'version', ok: version !== null, detail: version ?? `--version failed: ${snippet(versionResult)}` })

    const flags = ADAPTER_FLAGS[descriptor.id]
    const help = await this.run(path, ['--help'], { timeoutMs: 10_000, maxBytes: 256 * 1024 })
    const helpText = `${help.stdout}\n${help.stderr}`
    const missing = flags.filter((flag) => !helpText.includes(flag))
    checks.push({
      id: 'flags',
      ok: help.code === 0 && !help.timedOut && missing.length === 0,
      detail: missing.length ? `missing adapter flags: ${missing.join(' ')}` : `${flags.length} adapter flags present`,
    })

    const spec = HANDSHAKES[descriptor.id]
    const dir = await this.makeTempDir()
    let handshake: KernelHandshakeResult
    try {
      handshake = await this.handshake(path, spec.args(dir), spec.command, dir)
    } finally {
      await this.removeTempDir(dir).catch(() => undefined)
    }
    checks.push({ id: 'handshake', ok: handshake.ok, detail: handshake.detail })

    return {
      ...base,
      found: true,
      path,
      version,
      checks,
      detail: `${descriptor.productName} ${version ?? 'version unknown'}; RPC handshake ${handshake.ok ? 'ok' : 'failed'}.`,
    }
  }
}