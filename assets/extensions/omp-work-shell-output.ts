/**
 * Shell output decoding for the Windows harnesses.
 *
 * The built-in `bash` tool decodes every command's stdout as UTF-8. A Windows
 * shell without a console hands back the OEM code page instead — `cmd /c dir`
 * on a CP936 system emits GBK — so a Chinese filename such as
 * `雪儿写的验证文件.txt` reaches the transcript as `ѩ��д����֤�ļ�.txt`. The
 * replacement characters carry no recoverable bytes: the loss happens at
 * decode time, so no renderer can undo it.
 *
 * This extension re-registers the `bash` tool (extension tools shadow built-ins
 * of the same name) with the same contract, but the stream is decoded once per
 * run: UTF-8 when the bytes are UTF-8, the OEM code page when they provably are
 * not. Everything else — cwd, timeout, abort, tail truncation — matches the
 * built-in behavior.
 */

interface SchemaOptions {
  description?: string
  minimum?: number
  maximum?: number
}

interface Typebox {
  Object(properties: Record<string, unknown>, options?: Record<string, unknown>): unknown
  String(options?: SchemaOptions): unknown
  Optional?(schema: unknown): unknown
  Number(options?: SchemaOptions): unknown
}

interface BashParams {
  command: string
  timeout?: number
}

interface ToolResult {
  content: Array<{ type: 'text'; text: string }>
  details: Record<string, unknown>
}

interface ToolDefinition<Params> {
  name: string
  label: string
  description: string
  parameters: unknown
  executionMode?: 'sequential' | 'parallel'
  execute(
    toolCallId: string,
    params: Params,
    signal: AbortSignal | undefined,
    onUpdate: unknown,
    context: unknown,
  ): Promise<ToolResult>
}

interface ExtensionApi {
  typebox?: { Type: Typebox }
  registerTool<Params>(tool: ToolDefinition<Params>): void
}

const MAX_LINES = 2_000
const MAX_BYTES = 50 * 1024
const STREAM_INTERVAL_MS = 100
const OEM_ENCODINGS = ['gb18030', 'gbk']
const SHELL_JOB_URL = process.env.PIRIG_SHELL_JOB_URL
const SHELL_JOB_TOKEN = process.env.PIRIG_SHELL_JOB_TOKEN

/**
 * Report the real process identity to PiRig's main process. This is a
 * best-effort side channel: the command's output never carries these frames,
 * and a missing/closed bridge simply leaves the task untracked.
 */
async function reportShellJob(method: 'start' | 'finish', params: Record<string, unknown>): Promise<void> {
  if (!SHELL_JOB_URL || !SHELL_JOB_TOKEN) return
  try {
    await fetch(SHELL_JOB_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${SHELL_JOB_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ method, params }),
      signal: AbortSignal.timeout(1_000),
    })
  } catch {
    // Job tracking must never fail the user's command.
  }
}

const BASH_PARAMETERS = {
  type: 'object',
  properties: {
    command: { type: 'string', description: 'Bash command to execute' },
    timeout: { type: 'number', description: 'Timeout in seconds (optional, no default timeout)' },
  },
  required: ['command'],
}

const BASH_DESCRIPTION = `Execute a bash command in the current working directory. Returns stdout and stderr. Output is truncated to last ${MAX_LINES} lines or ${MAX_BYTES / 1024}KB (whichever is hit first). Optionally provide a timeout in seconds.`

/**
 * Resolve the shell the same way the built-in tool does: the harness
 * `shellPath` setting first, then the platform defaults.
 */
async function resolveShell(): Promise<string> {
  const [{ existsSync }, { homedir }, { join }] = await Promise.all([
    import('node:fs'),
    import('node:os'),
    import('node:path'),
  ])
  const agentDir = process.env.PI_CODING_AGENT_DIR
    || process.env.PRIME_AGENT_DIR
    || join(homedir(), process.platform === 'win32' ? '.pi' : '.pi', 'agent')
  try {
    const settings = JSON.parse(await (await import('node:fs/promises')).readFile(join(agentDir, 'settings.json'), 'utf8')) as { shellPath?: unknown }
    if (typeof settings.shellPath === 'string' && existsSync(settings.shellPath)) return settings.shellPath
  } catch {
    // No readable settings: fall through to discovery.
  }
  if (process.platform !== 'win32') {
    if (existsSync('/bin/bash')) return '/bin/bash'
    return 'bash'
  }
  const candidates = [
    process.env.ProgramFiles ? join(process.env.ProgramFiles, 'Git', 'bin', 'bash.exe') : undefined,
    process.env['ProgramFiles(x86)'] ? join(process.env['ProgramFiles(x86)'], 'Git', 'bin', 'bash.exe') : undefined,
    process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, 'Programs', 'Git', 'bin', 'bash.exe') : undefined,
  ].filter((candidate): candidate is string => Boolean(candidate))
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate
  }
  return 'bash'
}

type TextDecoderInstance = InstanceType<typeof TextDecoder>

/** One decoder per stream: the bytes pick the encoding, and it never flips back. */
function createDecoder() {
  return {
    encoding: null as 'utf8' | 'oem' | null,
    probe: [] as Buffer[],
    probeBytes: 0,
    text: new TextDecoder(),
    oem: null as TextDecoderInstance | null,
  }
}

type Decoder = ReturnType<typeof createDecoder>

function oemDecoder(): TextDecoderInstance | null {
  if (process.platform !== 'win32') return null
  for (const label of OEM_ENCODINGS) {
    try {
      return new TextDecoder(label)
    } catch {
      // Not in this ICU build: try the next label.
    }
  }
  return null
}

function decide(buffer: Buffer, oem: TextDecoderInstance | null): 'utf8' | 'oem' {
  if (!oem) return 'utf8'
  if (!buffer.some((byte) => byte >= 0x80)) return 'utf8'
  try {
    // Stream mode holds a partial trailing character back instead of throwing,
    // so a throw here means the bytes really are not UTF-8.
    new TextDecoder('utf-8', { fatal: true }).decode(buffer, { stream: true })
    return 'utf8'
  } catch {
    return 'oem'
  }
}

function decode(state: Decoder, chunk: Buffer, final: boolean): string {
  if (state.encoding === null) {
    state.probe.push(chunk)
    state.probeBytes += chunk.length
    // Decide on the head of the stream; a short stream decides at the end.
    if (state.probeBytes < 4096 && !final) return ''
    const buffer = Buffer.concat(state.probe, state.probeBytes)
    state.probe = []
    state.probeBytes = 0
    state.oem = oemDecoder()
    state.encoding = decide(buffer, state.oem)
    const decoder = state.encoding === 'oem' ? state.oem ?? state.text : state.text
    return decoder.decode(buffer, { stream: !final })
  }
  const decoder = state.encoding === 'oem' ? state.oem ?? state.text : state.text
  return decoder.decode(chunk, { stream: !final })
}

function truncateTail(text: string): { content: string; truncated: boolean } {
  let lines = text.split('\n')
  let truncated = false
  if (lines.length > MAX_LINES) {
    lines = lines.slice(lines.length - MAX_LINES)
    truncated = true
  }
  let content = lines.join('\n')
  if (Buffer.byteLength(content, 'utf8') > MAX_BYTES) {
    let start = content.length - MAX_BYTES
    if (start < 0) start = 0
    while (start < content.length && (content.charCodeAt(start) & 0xc0) === 0x80) start += 1
    content = content.slice(start)
    truncated = true
  }
  return { content, truncated }
}

async function killTree(pid: number | undefined): Promise<void> {
  if (!pid) return
  const { spawn } = await import('node:child_process')
  if (process.platform === 'win32') {
    spawn('taskkill', ['/F', '/T', '/PID', String(pid)], { stdio: 'ignore', detached: true }).unref()
    return
  }
  try {
    process.kill(-pid, 'SIGKILL')
  } catch {
    try { process.kill(pid, 'SIGKILL') } catch { /* already gone */ }
  }
}

function registerBash(pi: ExtensionApi): void {
  pi.registerTool<BashParams>({
    name: 'bash',
    label: 'bash',
    description: BASH_DESCRIPTION,
    parameters: BASH_PARAMETERS,
    executionMode: 'sequential',
    async execute(toolCallId, params, signal, onUpdate): Promise<ToolResult> {
      const command = typeof params?.command === 'string' ? params.command : ''
      if (!command.trim()) throw new Error('command is required')
      const { spawn } = await import('node:child_process')
      const shell = await resolveShell()
      const state = createDecoder()
      let output = ''
      let lastEmit = 0
      let timedOut = false
      let timeoutSeconds: number | undefined
      const startedAt = Date.now()

      const child = spawn(shell, ['-c', command], {
        cwd: process.cwd(),
        env: process.env,
        stdio: ['ignore', 'pipe', 'pipe'],
        detached: process.platform !== 'win32',
        windowsHide: true,
      })
      if (child.pid) {
        void reportShellJob('start', {
          toolCallId,
          pid: child.pid,
          command,
          startedAt,
        })
      }

      const push = (chunk: Buffer, final = false): void => {
        const text = decode(state, chunk, final)
        if (!text) return
        output += text
        const now = Date.now()
        if (!final && now - lastEmit >= STREAM_INTERVAL_MS && typeof onUpdate === 'function') {
          lastEmit = now
          const snapshot = truncateTail(output)
          ;(onUpdate as (update: unknown) => void)({
            content: [{ type: 'text', text: snapshot.content }],
            details: {},
          })
        }
      }

      child.stdout?.on('data', (chunk: Buffer) => push(chunk))
      child.stderr?.on('data', (chunk: Buffer) => push(chunk))

      const timeoutHandle = typeof params?.timeout === 'number' && params.timeout > 0
        ? setTimeout(() => {
          timedOut = true
          timeoutSeconds = params.timeout
          void killTree(child.pid)
        }, params.timeout * 1000)
        : undefined

      const onAbort = (): void => { void killTree(child.pid) }
      if (signal) {
        if (signal.aborted) onAbort()
        else signal.addEventListener('abort', onAbort, { once: true })
      }

      const exitCode = await new Promise<number | null>((resolve) => {
        let settled = false
        let drainHandle: NodeJS.Timeout | undefined
        const finish = (code: number | null): void => {
          if (settled) return
          settled = true
          if (drainHandle) clearTimeout(drainHandle)
          resolve(code)
        }
        child.once('error', () => finish(null))
        child.once('close', (code) => finish(code))
        child.once('exit', (code, exitSignal) => {
          // A detached descendant can inherit stdout/stderr and keep `close`
          // pending forever. The shell itself is gone at `exit`, so give the
          // pipes a short drain window and then close them ourselves. This is
          // what lets a killed background task finish its tool call instead of
          // leaving the whole agent run stuck as "streaming".
          drainHandle = setTimeout(() => {
            child.stdout?.destroy()
            child.stderr?.destroy()
            finish(code ?? (exitSignal ? 1 : null))
          }, 1_500)
          drainHandle.unref?.()
        })
        if (child.exitCode !== null) finish(child.exitCode)
      })
      if (timeoutHandle) clearTimeout(timeoutHandle)
      if (signal) signal.removeEventListener('abort', onAbort)
      if (child.pid) {
        void reportShellJob('finish', {
          toolCallId,
          exitCode: exitCode ?? 1,
          aborted: signal?.aborted === true,
          timedOut,
          endedAt: Date.now(),
        })
      }
      // Flush whatever the streaming decoder still holds.
      push(Buffer.alloc(0), true)

      const snapshot = truncateTail(output)
      let text = snapshot.content || '(no output)'
      if (snapshot.truncated) {
        text += `\n\n[Output truncated to the last ${MAX_LINES} lines or ${MAX_BYTES / 1024}KB]`
      }

      if (timedOut) throw new Error(`${text}\n\nCommand timed out after ${timeoutSeconds} seconds`)
      if (signal?.aborted) throw new Error(`${text}\n\nCommand aborted`)
      if (exitCode !== 0 && exitCode !== null) throw new Error(`${text}\n\nCommand exited with code ${exitCode}`)
      return { content: [{ type: 'text', text }], details: {} }
    },
  })
}

export default function shellOutputExtension(pi: ExtensionApi): void {
  registerBash(pi)
}
