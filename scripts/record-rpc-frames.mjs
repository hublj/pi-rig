#!/usr/bin/env node
// 录制内核 RPC 帧的「事件词表」，和基线比对，抓内核升级带来的新增/改名/删除。
// 用法：
//   npm run record:frames            # 录制并比对（不发模型请求，不花钱）
//   npm run record:frames -- --update # 复核无误后刷新基线
// 退出码 1 = 词表和基线不一致，需要人来看一眼。
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const argv = process.argv.slice(2)
function argValue(flag, fallback) {
  const index = argv.indexOf(flag)
  return index >= 0 && argv[index + 1] ? argv[index + 1] : fallback
}
const UPDATE = argv.includes('--update')
// 可选：发一句真实提问，把消息/工具的事件类型也录进词表（会产生极少量模型消耗）。
const PROMPT = argValue('--prompt', '')
const MODEL = argValue('--model', '')
const BASELINE_PATH = join(process.cwd(), 'tests', 'fixtures', 'rpc-vocabulary.json')
const WAIT_MS = PROMPT ? 120_000 : 15_000

const HARNESSES = [
  {
    id: 'omp',
    exe: argValue('--omp', process.env.OMP_BINARY ?? 'D:\\OMP\\omp.exe'),
    args: (cwd) => ['--mode', 'rpc', '--cwd', cwd, '--no-session'],
    // OMP 必须先协商协议，之后的应答才可信。
    commands: [{ type: 'negotiate_protocol', protocolVersion: 2 }, { type: 'get_state' }],
  },
  {
    id: 'pi',
    exe: argValue('--pi', process.env.PI_BINARY ?? 'D:\\OMP\\pi-app\\pi.exe'),
    args: () => ['--mode', 'rpc', '--no-session'],
    commands: [{ type: 'get_state' }],
  },
]

/** 拉起内核，发一串控制面命令，收齐应答后返回收到过的所有帧类型。 */
function recordTypes(harness) {
  return new Promise((resolve) => {
    const scratch = mkdtempSync(join(tmpdir(), `pirig-vocab-${harness.id}-`))
    const types = new Set()
    const pending = new Set()
    const child = spawn(harness.exe, harness.args(scratch), { cwd: scratch, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
    let buffer = ''
    let stderr = ''
    let settled = false
    let prompted = false
    const finish = (failure) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      child.kill()
      try { rmSync(scratch, { recursive: true, force: true }) } catch { /* Windows 可能还占着目录 */ }
      resolve({ types: [...types].sort(), failure, stderr })
    }
    const timer = setTimeout(() => finish(pending.size ? `等待 ${[...pending].join(', ')} 的应答超时` : undefined), WAIT_MS)
    child.on('error', (error) => finish(error.message))
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-400) })
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk) => {
      buffer += chunk
      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''
      for (const line of lines) {
        if (!line.trim()) continue
        let frame
        try { frame = JSON.parse(line) } catch { continue }
        if (typeof frame?.type === 'string') types.add(frame.type)
        if (frame?.type === 'response' && pending.delete(frame.id) && pending.size === 0) {
          if (!PROMPT) finish()
          else if (!prompted) {
            prompted = true
            const id = `prompt-${Math.random().toString(16).slice(2, 10)}`
            pending.add(id)
            child.stdin.write(`${JSON.stringify({ type: 'prompt', message: PROMPT, ...(MODEL ? { model: MODEL } : {}), id })}\n`)
          }
        }
        // 一句提问收尾：看到 agent_end 就算这一轮结束。
        if (prompted && (frame?.type === 'agent_end' || frame?.type === 'turn_end')) finish()
      }
    })
    child.on('close', (code) => finish(`内核提前退出（code ${code}）${stderr ? `：${stderr.trim().slice(-160)}` : ''}`))
    for (const command of harness.commands) {
      const id = `${command.type}-${Math.random().toString(16).slice(2, 10)}`
      pending.add(id)
      child.stdin.write(`${JSON.stringify({ ...command, id })}\n`)
    }
  })
}

const baseline = existsSync(BASELINE_PATH) ? JSON.parse(readFileSync(BASELINE_PATH, 'utf8')) : {}
const next = { ...baseline }
let drift = false

for (const harness of HARNESSES) {
  if (!existsSync(harness.exe)) {
    console.log(`SKIP  ${harness.id}：找不到 ${harness.exe}（用 --${harness.id} <路径> 指定）`)
    continue
  }
  const { types, failure } = await recordTypes(harness)
  if (failure) {
    console.log(`FAIL  ${harness.id}：${failure}`)
    drift = true
    continue
  }
  const known = baseline[harness.id]?.types ?? []
  const added = types.filter((type) => !known.includes(type))
  const removed = known.filter((type) => !types.includes(type))
  console.log(`${added.length || removed.length ? 'DRIFT' : 'OK   '}  ${harness.id}  ${types.length} 种帧类型`)
  if (added.length) { console.log(`      新增：${added.join(', ')}`); drift = true }
  if (removed.length) { console.log(`      缺失：${removed.join(', ')}`); drift = true }
  next[harness.id] = { types, updatedAt: new Date().toISOString().slice(0, 10) }
}

if (!existsSync(BASELINE_PATH) || UPDATE) {
  writeFileSync(BASELINE_PATH, `${JSON.stringify(next, null, 2)}\n`)
  console.log(`\n基线已写入：${BASELINE_PATH}`)
  process.exit(0)
}
console.log(drift
  ? '\n词表有变化：确认壳能处理新类型后，用 --update 刷新基线。'
  : '\n词表与基线一致。')
process.exit(drift ? 1 : 0)
