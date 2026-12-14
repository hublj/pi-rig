# PiRig 内核契约

- 状态：草案 v0.1
- 日期：2026-12-14
- 关联：ADR 0001、ADR 0003、ADR 0004、`docs/harness-protocols.md`

> 一句话：契约是**适配层对壳的承诺**，不是内核的原生协议。壳只认契约，不认 OMP、Pi、Prime。

## 1. 契约边界

```text
UI / 壳
   ↕  KernelContract（归一化、版本化）
KernelAdapter
   ↕  OMP / Pi / Prime 原生 RPC、CLI、扩展钩子
内核进程
```

规则：

- 壳不按内核类型写分支，不直接 import 某个内核的内部类型。
- 原生差异只在 adapter 里处理：`type` 字段、状态字段、扩展钩子、会话路径、能力集合。
- 允许改公开配置：CLI 参数、环境变量、公开配置键、`--extension` 注入；不允许改源码、重编译或依赖未公开内部格式。
- 契约不是要求内核新增 API；它是 adapter 对壳的统一接口。
- 验收是壳的事，内核不参与。内核只负责执行回合和上报状态。

## 2. 术语

- **原生协议**：OMP/Pi/Prime 各自的 `--mode rpc`、JSONL over stdio、扩展 API。
- **归一化契约**：本文件定义的、壳实际消费的接口。
- **Adapter**：把某个内核的原生协议翻译成归一化契约的模块。
- **Capability**：有名字的能力开关，例如 `turn.start`、`background.pid`。
- **Turn**：一次 agent 回合。
- **Session**：一段会话。
- **Background task**：壳登记的后台进程，带真实 PID 时才算可停。

## 3. 原则

1. 壳不猜内核支持什么，先读能力清单。
2. 一切版本化；不匹配就明确报错，不静默降级。
3. 事件是事实；UI 的快照只是缓存。
4. 未知能力关闭对应功能，不崩。
5. 三家不共有的能力必须标注可用性，不能伪装成全平台支持。
6. 原生错误保留 `nativeCode` 供排查；UI 只显示人话。
7. 契约变更必须同时改文档、测试和版本号。

## 4. 握手与能力

Adapter 启动时向壳声明：

```json
{
  "contract": "pirig-kernel/1",
  "kernel": {
    "kind": "pi",
    "version": "x.y.z"
  },
  "capabilities": {
    "turn.start": true,
    "turn.abort": true,
    "state.get": true,
    "stats.get": true,
    "events": true,
    "extension.hooks": true,
    "background.pid": true,
    "daemon.subagents": false
  }
}
```

规则：

- 契约大版本不匹配：拒绝启动，提示升级 PiRig 或换内核。
- 小版本不匹配：允许，按能力清单降级。
- 能力为 `false`：UI 隐藏或禁用对应功能，并说明原因。
- 能力未知：按 `false` 处理。
- 握手超时：报错，不静默继续。

能力名先固定语义，具体实现可以按内核不同：

| 能力 | 说明 |
| --- | --- |
| `turn.start` | 能启动一个回合 |
| `turn.abort` | 能中止回合 |
| `state.get` | 能查询回合/会话状态 |
| `stats.get` | 能查询会话统计 |
| `events` | 能持续上报回合事件 |
| `extension.hooks` | 支持扩展钩子；Rust Prime 等不支持 TypeScript 扩展的构建为 `false` |
| `background.pid` | 后台命令能上报真实 PID；目前只有 Pi 的 shell 扩展具备 |
| `daemon.subagents` | 支持 Prime daemon 子代理；壳当前不托管 daemon，默认 `false` |

## 5. 归一化命令

命令名是壳面向 adapter 的接口，不是内核原生命令名。Adapter 负责映射。

| 命令 | 作用 | 关键字段 | 返回 |
| --- | --- | --- | --- |
| `turn.start` | 启动回合 | `sessionId`, `cwd`, `prompt`, `model`, `thinking` | `turnId`, `accepted` |
| `turn.abort` | 中止回合 | `turnId`, `reason` | `accepted` |
| `state.get` | 查状态 | `turnId` 或 `sessionId` | `snapshot` |
| `stats.get` | 查统计 | `sessionId` | `stats` |
| `session.resume` | 恢复会话 | `sessionPath` | `sessionId` |
| `dispose` | 释放 runtime | — | `accepted` |

规则：

- 每条命令带 `id`；响应带同一个 `id`。
- 重复 `turn.start` 必须幂等，不能启动两个回合。
- 命令超时返回 `E_TIMEOUT`，不能永远 pending。
- 未识别命令返回 `E_UNKNOWN_COMMAND`，不能静默忽略。
- Adapter 必须吸收三家字段差异；壳不接触原生 `type`/`command` 字段。

## 6. 归一化事件

| 事件 | 含义 | 关键字段 |
| --- | --- | --- |
| `turn.started` | 回合开始 | `turnId`, `sessionId`, `seq`, `ts` |
| `turn.delta` | 输出增量 | `turnId`, `seq`, `chunk` |
| `turn.tool` | 工具调用/结果 | `turnId`, `seq`, `tool`, `status` |
| `turn.state` | 状态变化 | `turnId`, `seq`, `state` |
| `turn.error` | 错误 | `turnId`, `seq`, `error` |
| `turn.ended` | 回合结束 | `turnId`, `seq`, `status` |
| `background.started` | 后台任务开始 | `taskId`, `pid`, `command` |
| `background.exited` | 后台任务退出 | `taskId`, `pid`, `exitCode` |

统一信封：

```json
{
  "contract": "pirig-kernel/1",
  "id": "msg-123",
  "type": "event.turn.delta",
  "turnId": "turn-456",
  "seq": 12,
  "ts": "2026-12-14T10:00:00+08:00",
  "data": {}
}
```

规则：

- 每个回合 `seq` 单调递增。
- 壳必须容忍重复事件，按 `seq` 去重。
- 未知事件只记录，不崩。
- 大输出分块，不能一条消息塞满。
- Adapter 不把原生事件名直接泄漏给 UI。

## 7. 状态模型

内核回合状态：

```text
idle → running → stopping → completed | failed | aborted
```

壳的交付状态是另一套：

```text
queued → running → verifying → passed | failed | uncertain | delivered
```

两套状态不要混。内核不知道“验收”，验收是壳的闸门。

规则：

- `state.get` 是内核状态的唯一真相；UI 快照是缓存。
- 重连后必须重新查状态，不能假设回合还在。
- 关窗检查、后台任务角标不能只信内存里的 `isStreaming`；以 `state.get` 为准。
- `turn.abort` 是协作式，允许 `stopping` 停留；超时后壳可标记异常。

## 8. 错误

统一错误对象：

```json
{
  "code": "E_TIMEOUT",
  "message": "内核没有在 2 秒内返回状态",
  "retryable": true,
  "nativeCode": "ETIMEDOUT",
  "details": {}
}
```

错误码至少：

- `E_CONTRACT_MISMATCH`
- `E_CAPABILITY_MISSING`
- `E_KERNEL_UNAVAILABLE`
- `E_TURN_NOT_FOUND`
- `E_TURN_BUSY`
- `E_TIMEOUT`
- `E_KERNEL_CRASH`
- `E_PERMISSION`
- `E_UNKNOWN_COMMAND`
- `E_UNKNOWN`

规则：

- 标明 `retryable`。
- 不允许静默吞错。
- 原生错误放 `nativeCode` 和 `details`，供日志排查。
- UI 只展示人话，但保留“查看详情”入口。

## 9. 版本与兼容

- 契约版本：`pirig-kernel/1`。
- 新增字段、增加能力：小版本兼容。
- 删除字段、改语义、改错误码、改事件名：大版本破坏性变更。
- Adapter 至少支持当前契约版本；破坏性变更时同时支持新旧，给 UI 切换窗口。
- 维护版本矩阵：内核类型、内核版本、契约版本、能力、已知问题。
- 升级流程：锁定 → 契约测试 → 灰度 → 发布 → 可回滚。
- 内核升级默认只改 adapter、契约测试、能力表；需要改 UI 时按产品变更处理，不算兼容补丁。
- 未跑契约测试的内核版本，不允许自动升级。

## 10. 契约测试

建议放在 `tests/contract/`，至少在发布门禁里跑：

1. 握手成功，能拿到契约版本和能力清单。
2. 契约大版本不匹配，拒绝启动并给人话错误。
3. 内核缺某个能力，UI 隐藏/禁用，不崩。
4. `turn.start` 成功，收到 `turn.started`。
5. `turn.abort` 后进入 `stopping`，最终 `aborted` 或 `failed`。
6. 事件重复，壳按 `seq` 去重，不重复显示。
7. 事件乱序，壳不崩，能按 `seq` 修正。
8. 未知事件，记录并忽略，不崩。
9. 内核崩溃/断连，壳标记异常；重连后 `state.get` 对得上。
10. 命令超时，返回 `E_TIMEOUT`，不永远转圈。
11. 后台任务上报 PID、输出、退出码；关闭后能查残留。
12. 新内核多一个字段，旧 adapter 不崩。
13. 旧内核少一个字段，adapter 走默认值/降级。
14. 静态检查：壳代码不直接 import 内核内部模块，不按 `kind` 写 UI 分支。
15. 发布前契约测试全过，才允许打包。

## 11. 禁止事项

- 不读内核私有状态文件/数据库；会话文件读取只能走已记录的兼容路径。
- 不 patch 内核源码。
- 不把内核内部类型直接泄漏给 UI。
- 不假设事件顺序而没有 `seq`。
- 不静默忽略未知事件/错误。
- 不在没有契约测试的情况下自动升级内核。
- 不把某个内核独有的能力伪装成全平台能力。

## 12. 已知例外

- **会话文件读取**：历史仍依赖内核会话文件格式；格式变化时由 adapter/会话目录实现兼容读取，不能扩散到 UI。
- **后台真实 PID**：目前只有 Pi 的 shell 扩展上报；OMP/Prime 没有上报点，只能按工具事件显示，停止回退到 abort。
- **Prime daemon 子代理**：壳只连接已存在的 daemon，不负责启动；相关能力默认 `daemon.subagents=false`。
- **Rust Prime**：不支持 TypeScript 扩展，`extension.hooks=false`；Python skill 仍可用。
- **系统提示词读取**：OMP 的 `get_state` 带 `systemPrompt`，Pi/Prime 不带；三家都没有 `get_system_prompt`。需要前缀时只能走 `before_agent_start` 扩展钩子。

## 13. 待定问题

- Adapter 与内核的传输层：stdio JSONL、HTTP 还是本地 socket？
- 会话状态归壳还是归 adapter？
- 后台任务事件由 shell extension 还是 adapter 统一上报？
- 模型/供应商配置算壳、adapter 还是内核？
- 事件最大尺寸、背压、重连语义。
- 多内核同时运行时，契约版本怎么并存。
