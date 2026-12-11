#!/usr/bin/env node
// 会话故障仪表盘：把两个内核最近失败的回合翻成中文结论，指出断在哪个接缝。
// 只读，不改任何会话文件。用法：
//   npm run diagnose:sessions                 # 最近 7 天
//   npm run diagnose:sessions -- --days 30    # 最近 30 天
//   npm run diagnose:sessions -- --limit 50   # 最多看 50 个会话
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const argv = process.argv.slice(2)
function argValue(flag, fallback) {
  const index = argv.indexOf(flag)
  return index >= 0 && argv[index + 1] ? argv[index + 1] : fallback
}
const DAYS = Number(argValue('--days', 7))
const LIMIT = Number(argValue('--limit', 30))
const SINCE = Date.now() - DAYS * 24 * 60 * 60 * 1000

/** 每个接缝的判据：先认症状，再给人话结论和下一步动作。 */
const RULES = [
  {
    seam: '模型网关',
    match: /ECONNREFUSED|Connection error|Couldn't connect|connection refused|ETIMEDOUT|ENOTFOUND|fetch failed|socket hang up/i,
    verdict: '请求根本没发出去：模型服务没启动，或者地址/端口不通',
    action: '先确认本地模型服务（例如 magpie）在运行；远端地址则检查网络和代理',
  },
  {
    seam: '权限与凭据',
    match: /\b40[13]\b|forbidden|Request not allowed|invalid.*(api.?key|token)|unauthorized/i,
    verdict: '网关收到请求但拒绝执行：密钥无效、模型未开通，或所在地区被限制',
    action: '换一个模型试；仍然 401/403 就换密钥或确认该模型是否在你的套餐里',
  },
  {
    seam: '额度与限流',
    match: /\b429\b|rate.?limit|quota|insufficient|余额/i,
    verdict: '被限流或额度用尽，不是配置错',
    action: '等一会儿重试；长期出现就换模型或加额度',
  },
  {
    seam: '模型目录',
    match: /\b404\b|model.*not found|no such model|unknown model|invalid model/i,
    verdict: '这个模型在当前内核或网关里不存在，多半是模型目录过期',
    action: '刷新模型列表；确认 provider 下确实有这个名字',
  },
  {
    seam: '协议',
    match: /negotiate_protocol|protocol v\d|does not support RPC|unknown command|unsupported command/i,
    verdict: '内核的协议或命令词表和壳对不上，典型的内核升级后遗症',
    action: '跑 npm run preflight:harness，按 FAIL 那一行判断是参数还是握手',
  },
  {
    seam: '启动',
    match: /\bENOENT\b|spawn .* ENOENT|command not found/i,
    verdict: '可执行文件没找到，内核路径不对',
    action: '在设置里核对 omp/pi 的可执行文件绝对路径',
  },
  {
    seam: '传输',
    match: /EPIPE|Cannot write to stdin|child exited|exited early|stream closed/i,
    verdict: '内核进程中途退出，传输断了',
    action: '看内核日志；反复出现就是这个版本的内核和壳启动参数不兼容',
  },
]

const CATEGORIES = [
  ...RULES,
  { seam: '未分类', match: null, verdict: '没匹配到已知症状，原样保留给你判断', action: '把这条错误文本发我，我补一条判据' },
]

function classify(text) {
  for (const rule of RULES) if (rule.match.test(text)) return rule
  return CATEGORIES[CATEGORIES.length - 1]
}

function* walkJsonl(dir) {
  if (!existsSync(dir)) return
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) yield* walkJsonl(full)
    else if (entry.name.endsWith('.jsonl') && statSync(full).mtimeMs >= SINCE) yield full
  }
}

function looksLikeSession(path) {
  try {
    const head = readFileSync(path, 'utf8').slice(0, 4_096)
    return head.includes('"type":"session"') || head.includes('"type": "session"')
  } catch {
    return false
  }
}

const findings = []
for (const [kernel, root] of [['Pi', join(homedir(), '.pi', 'agent', 'sessions')], ['OMP', join(homedir(), '.omp', 'agent', 'sessions')]]) {
  const files = [...walkJsonl(root)].filter(looksLikeSession)
  files.sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)
  for (const file of files.slice(0, LIMIT)) {
    let raw
    try { raw = readFileSync(file, 'utf8') } catch { continue }
    for (const line of raw.split('\n')) {
      if (!line.includes('"stopReason":"error"') && !line.includes('"stopReason": "error"')) continue
      let record
      try { record = JSON.parse(line) } catch { continue }
      const message = record.message ?? {}
      const text = typeof message.errorMessage === 'string' ? message.errorMessage : ''
      if (!text) continue
      const rule = classify(text)
      findings.push({
        kernel,
        time: new Date(statSync(file).mtimeMs),
        file,
        model: [record.provider ?? message.provider, record.modelId ?? message.model].filter(Boolean).join('/'),
        text: text.replace(/\s+/g, ' ').slice(0, 180),
        rule,
      })
    }
  }
}

if (findings.length === 0) {
  console.log(`最近 ${DAYS} 天没有失败的模型回合。`)
  process.exit(0)
}

findings.sort((a, b) => b.time - a.time)
console.log(`最近 ${DAYS} 天共 ${findings.length} 个失败回合，按接缝归类：\n`)

const grouped = new Map()
for (const finding of findings) {
  const key = finding.rule.seam
  if (!grouped.has(key)) grouped.set(key, [])
  grouped.get(key).push(finding)
}

for (const [seam, rows] of [...grouped.entries()].sort((a, b) => b[1].length - a[1].length)) {
  const rule = rows[0].rule
  console.log(`【${seam}】${rows.length} 次  ·  最近 ${rows[0].time.toLocaleString('zh-CN', { hour12: false })}`)
  console.log(`  结论：${rule.verdict}`)
  console.log(`  动作：${rule.action}`)
  console.log('  样例：')
  for (const row of rows.slice(0, 3)) {
    console.log(`    ${row.kernel}  ${row.time.toLocaleString('zh-CN', { hour12: false })}  ${row.model || '(模型未记录)'}  ${row.text}`)
  }
  console.log('')
}
