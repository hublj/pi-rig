#!/usr/bin/env node
// 内核升级体检：确认 OMP / Pi 两个内核升级后，PiRig 依赖的参数面与 RPC 握手仍然成立。
// 只读，不发模型请求，不写项目会话（握手在临时目录里跑）。退出码非 0 表示有检查项失败。
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'

const HANDSHAKE_TIMEOUT_MS = 30_000
const COMMAND_TIMEOUT_MS = 20_000

const HARNESSES = [
  {
    id: 'omp',
    name: 'OMP',
    envVar: 'OMP_BINARY',
    exeName: 'omp.exe',
    // 参数全部来自 electron/main/agent-rpc/harness-adapter.ts 的 OMP_RPC_ADAPTER.buildStartArgs。
    flags: ['--mode', '--cwd', '--resume', '--model', '--thinking', '--approval-mode', '--append-system-prompt', '--extension'],
    handshake: { type: 'negotiate_protocol', protocolVersion: 2 },
    handshakeArgs: (cwd) => ['--mode', 'rpc', '--cwd', cwd],
    handshakeLabel: 'RPC v2 negotiate_protocol',
  },
  {
    id: 'pi',
    name: 'Pi',
    envVar: 'PI_BINARY',
    exeName: 'pi.exe',
    // 参数全部来自 PI_RPC_ADAPTER.buildStartArgs。
    flags: ['--mode', '--session', '--provider', '--model', '--thinking', '--skill', '--extension'],
    handshake: { type: 'get_state' },
    handshakeArgs: () => ['--mode', 'rpc'],
    handshakeLabel: 'RPC get_state',
  },
]

const argv = process.argv.slice(2)
const overrides = new Map()
for (let index = 0; index < argv.length; index += 1) {
  const arg = argv[index]
  if ((arg === '--omp' || arg === '--pi') && argv[index + 1]) overrides.set(arg.slice(2), argv[index + 1])
}

function resolveExecutable(harness) {
  const explicit = overrides.get(harness.id) ?? process.env[harness.envVar]
  if (explicit) return existsSync(explicit) ? explicit : undefined
  for (const dir of (process.env.PATH ?? '').split(delimiter)) {
    if (!dir) continue
    const candidate = join(dir, harness.exeName)
    if (existsSync(candidate)) return candidate
  }
  const fallbackDirs = [join(process.env.LOCALAPPDATA ?? '', 'Programs', 'omp'), join(process.env.LOCALAPPDATA ?? '', 'Programs', 'pi'), 'D:\\OMP', 'D:\\OMP\\pi-app']
  for (const dir of fallbackDirs) {
    const candidate = join(dir, harness.exeName)
    if (existsSync(candidate)) return candidate
  }
  return undefined
}

/**
 * @param {string} file
 * @param {string[]} args
 * @param {{ cwd?: string, timeoutMs: number }} options
 */
function run(file, args, { cwd, timeoutMs }) {
  return new Promise((resolve) => {
    const child = spawn(file, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    let stdout = ''
    let stderr = ''
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      child.kill()
    }, timeoutMs)
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk) => { stdout += chunk })
    child.stderr.on('data', (chunk) => { stderr += chunk })
    child.on('error', (error) => {
      clearTimeout(timer)
      resolve({ code: null, stdout, stderr: `${stderr}${error.message}`, timedOut })
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({ code, stdout, stderr, timedOut })
    })
  })
}

/** 拉起 --mode rpc，发一帧握手，收到同 id 的应答就算传输层通。 */
function rpcHandshake(file, args, command, cwd) {
  return new Promise((resolve) => {
    const child = spawn(file, args, { cwd, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
    const id = 'pirig-preflight'
    let stdout = ''
    let stderr = ''
    let settled = false
    const finish = (result) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      child.kill()
      resolve(result)
    }
    const timer = setTimeout(() => finish({ ok: false, detail: `no response within ${HANDSHAKE_TIMEOUT_MS / 1000}s` }), HANDSHAKE_TIMEOUT_MS)
    child.on('error', (error) => finish({ ok: false, detail: error.message }))
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-400) })
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk) => {
      stdout += chunk
      for (const line of stdout.split('\n').slice(0, -1)) {
        if (!line.trim()) continue
        try {
          const frame = JSON.parse(line)
          if (frame && frame.id === id) finish({ ok: frame.error === undefined, detail: frame.error ? JSON.stringify(frame.error).slice(0, 200) : 'response frame received' })
        } catch { /* 非 JSON 行忽略，可能是内核日志 */ }
      }
      stdout = stdout.slice(stdout.lastIndexOf('\n') + 1)
    })
    child.on('close', (code) => finish({ ok: false, detail: `exited early (code ${code})${stderr ? `: ${stderr.trim().slice(0, 160)}` : ''}` }))
    child.stdin.write(`${JSON.stringify({ ...command, id })}\n`)
  })
}

const results = []
function record(harness, check, ok, detail) {
  results.push({ harness: harness.name, check, ok, detail })
}

// 探针扩展：被内核真实 import，成功则写 loaded，注册成功再写 registered。
// 内核扩展 API 一改签名，这里就会停在 loaded 或直接没有文件——正是要抓的漂移。
const PROBE_SOURCE = `import { writeFileSync } from 'node:fs'

const marker = process.env.PIRIG_PREFLIGHT_MARKER ?? ''
const note = (line) => {
  try { if (marker) writeFileSync(marker, line + '\\n', { flag: 'a' }) } catch { /* 探针不吞内核错误 */ }
}

note('loaded')

export default function (pi) {
  try {
    if (typeof pi?.registerCommand !== 'function') { note('no-registerCommand'); return }
    pi.registerCommand('pirig-preflight', { description: 'PiRig preflight probe', handler() {} })
    note('registered')
  } catch (error) {
    note('register-failed: ' + (error instanceof Error ? error.message : String(error)))
  }
}
`

/** 让内核真的加载一个扩展文件，用标记文件确认「import 成功 + registerCommand 可用」。 */
function probeExtension(file, buildArgs, cwd) {
  const marker = join(cwd, 'probe.log')
  const probePath = join(cwd, 'pirig-preflight-probe.ts')
  writeFileSync(probePath, PROBE_SOURCE)
  return new Promise((resolve) => {
    const child = spawn(file, [...buildArgs(cwd), '--extension', probePath], {
      cwd,
      env: { ...process.env, PIRIG_PREFLIGHT_MARKER: marker },
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    })
    let stderr = ''
    let settled = false
    let poll
    let deadline
    const finish = (result) => {
      if (settled) return
      settled = true
      clearInterval(poll)
      clearTimeout(deadline)
      child.kill()
      resolve(result)
    }
    poll = setInterval(() => {
      let text = ''
      try { text = readFileSync(marker, 'utf8') } catch { return }
      if (text.includes('registered')) finish({ ok: true, detail: '扩展被加载，registerCommand 可用' })
      else if (text.includes('no-registerCommand')) finish({ ok: false, detail: '扩展能加载，但 api.registerCommand 不在了（扩展 API 已变）' })
      else if (text.includes('register-failed')) finish({ ok: false, detail: text.trim().split('\n').pop() })
    }, 250)
    deadline = setTimeout(() => {
      let text = ''
      try { text = readFileSync(marker, 'utf8') } catch { /* 完全没加载 */ }
      finish({ ok: false, detail: text.includes('loaded') ? '扩展能 import，但内核没有调用它的默认导出' : `20s 内扩展没有被加载${stderr ? `：${stderr.trim().slice(-160)}` : ''}` })
    }, 20_000)
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk) => { stderr += chunk })
    child.on('error', (error) => finish({ ok: false, detail: error.message }))
    child.on('close', (code) => finish({ ok: false, detail: `内核提前退出（code ${code}）${stderr ? `：${stderr.trim().slice(-160)}` : ''}` }))
    // 有的内核要等第一次请求才初始化扩展。
    setTimeout(() => { try { child.stdin.write(`${JSON.stringify({ id: 'probe', type: 'get_state' })}\n`) } catch { /* 已退出 */ } }, 1_500)
  })
}

for (const harness of HARNESSES) {
  const executable = resolveExecutable(harness)
  if (!executable) {
    record(harness, '可执行文件', false, `未找到 ${harness.exeName}（用 --${harness.id} <路径> 或 ${harness.envVar} 指定）`)
    continue
  }
  record(harness, '可执行文件', true, executable)

  const version = await run(executable, ['--version'], { timeoutMs: COMMAND_TIMEOUT_MS })
  const versionText = (version.stdout || version.stderr).trim().split('\n')[0] || '(无输出)'
  record(harness, '版本号', version.code === 0 && !version.timedOut, versionText.slice(0, 80))

  const help = await run(executable, ['--help'], { timeoutMs: COMMAND_TIMEOUT_MS })
  const helpText = `${help.stdout}\n${help.stderr}`
  const missing = harness.flags.filter((flag) => !helpText.includes(flag))
  record(harness, '参数面', help.code === 0 && missing.length === 0, missing.length ? `缺少 ${missing.join(' ')}` : `${harness.flags.length} 个依赖参数都在`)

  const scratch = mkdtempSync(join(tmpdir(), `pirig-preflight-${harness.id}-`))
  try {
    const handshake = await rpcHandshake(executable, harness.handshakeArgs(scratch), harness.handshake, scratch)
    record(harness, harness.handshakeLabel, handshake.ok, handshake.detail)
    const extension = await probeExtension(executable, harness.handshakeArgs, scratch)
    record(harness, '扩展加载（真内核）', extension.ok, extension.detail)
  } finally {
    // 内核刚被 kill 时可能还占着工作目录；清不掉就留给系统临时目录回收，不影响结论。
    try { rmSync(scratch, { recursive: true, force: true }) } catch { /* EBUSY on Windows */ }
  }
}

const width = Math.max(...results.map((row) => row.check.length))
for (const row of results) {
  console.log(`${row.ok ? 'PASS' : 'FAIL'}  ${row.harness.padEnd(4)}  ${row.check.padEnd(width)}  ${row.detail}`)
}
const failed = results.filter((row) => !row.ok)
console.log(`\n${results.length - failed.length}/${results.length} 项通过`)
process.exit(failed.length === 0 ? 0 : 1)
