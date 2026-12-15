# 三个内核的协议差异（实测）

> **历史记录**：本文在 2026-12 之前实测，当时接入的是 OMP、Pi 和第三个内核。
> 第三个内核已于 2026-12 从产品和源码中移除，下面关于它的章节只作实测史料保留，
> 不再描述现行契约；现行契约见 [`kernel-contract.md`](kernel-contract.md)。

这份文档只记**实测过的**差异，目的是：换智能体、换内核、或者从零写一个新桌面端时，不用再重新摸索一遍。

壳实际消费的归一化接口见 [`kernel-contract.md`](kernel-contract.md)；本文只记原生协议差异，不做契约定义。

每一条都注明验证方式。没有验证过的不写。

## 一句话结论

三个内核都支持 `--mode rpc`，都用 JSONL over stdio。**但命令名、状态字段、前缀来源三处不一致**，这就是所有适配工作的来源。

## 启动参数

| | OMP | Pi | Prime |
|---|---|---|---|
| 协议模式 | `--mode rpc` | `--mode rpc` | `--mode rpc` |
| 工作目录 | `--cwd <path>` | 无（用 spawn 的 cwd） | `--cwd <path>` |
| 恢复会话 | `--resume <path>` | `--session <path>` | `--resume <path>` |
| 模型 | `--model <provider/model>` | `--provider <p> --model <m>` | `--model <key>` |
| 思考级别 | 无 | `--thinking <level>` | 无 |
| 扩展注入 | `--extension <path>` | `--extension <path>` | `--extension <path>` |
| 技能注入 | 无 `--skill` | `--skill <path>` | `--skill <path>` |

验证：`<exe> --help` 逐项对照；`pi --help` 与 `omp --help` 输出不同。

## 命令字段名

**这是最容易踩的坑。**

```jsonc
// OMP 和 Prime：字段叫 type
{"id":"r1","type":"get_state"}

// Pi 早期尝试用 command 会失败
{"id":"r1","command":"get_state"}
// → {"success":false,"error":"Unknown command: undefined"}

// Pi 正确写法也是 type
{"id":"r1","type":"get_state"}
// → {"success":true,"data":{...}}
```

验证：对 `D:\OMP\pi-app\pi.exe --mode rpc` 分别发两种字段，只有 `type` 成功。

## 状态与前缀来源

**这是今天花时间最多的部分。**

| 能力 | OMP | Pi | Prime |
|---|---|---|---|
| `get_state` | ✅ | ✅ | ✅ |
| 状态里带 `systemPrompt` | ✅（string[]，5 段） | ❌ | ❌ |
| 状态里带工具清单 | ✅ `dumpTools`（11）+ `getAllTools`（23） | ❌ | ❌ |
| `get_system_prompt` 命令 | ❌ | ❌ `Unknown command` | ❌ `Unknown command`（0.7.0/0.10.8 都没有） |
| `get_session_stats` | ✅ | ✅ | ✅ |

验证：

```bash
printf '{"id":"r1","type":"get_system_prompt"}\n' | pi.exe --mode rpc
# → {"success":false,"error":"Unknown command: get_system_prompt"}

printf '{"id":"r1","type":"get_system_prompt"}\n' | prime-agent --mode rpc
# → Unknown command
```

**结论：前缀拆分不能靠 RPC 命令，只能靠扩展钩子。**

## 唯一三家通用的前缀来源

`before_agent_start` 扩展钩子，`event.systemPrompt`（string 或 string[]）。

三家都调，且给的是**即将发出去的原文**。这是唯一不依赖内核新增命令的办法。

实测样本：

| | 结构 | 长度 |
|---|---|---|
| OMP | 5 段数组，`<skills>` 在 30987–32121，`<project-context>` 在 34007–38818 | 39,165 字符 |
| Prime | 单字符串，`# Project Context` 在 30847，`<available_skills>` 35800–47228，`Current date:` 47248 | 49,821 字符 |

切分规则（实现在 `assets/extensions/omp-work-context-prefix.ts`）：

- skills：`<skills>…</skills>` 或 `<available_skills>…</available_skills>`
- instructions：`<project-context>…</project-context>`，否则 `# Project Context` 到 `Current date:` 之间
- 余量归 prompt
- tools：`name + description + JSON.stringify(parameters)` 累加

**自校验：四段相加必须等于 systemPrompt 总长。**
- OMP：33193 + 1143 + 4829 = 39,165 ✅
- Prime：21973 + 709 + 11447 + 16401 = 49,821 ✅

不相等说明切分有遗漏，必须重查。

## 扩展 API

三家同源（OMP 的 API 是 Pi 的祖先），但有两处差异：

| | OMP | Pi |
|---|---|---|
| `pi.typebox` 注入 | ✅ 有 | ❌ 无（要 try/catch import `typebox`） |
| `@earendil-works/pi-ai` 解析 | 视安装而定 | 可能 `ERR_PACKAGE_PATH_NOT_EXPORTED` |

所以扩展里所有宿主模块 import 必须包 try/catch，不能硬失败。

`appendEntry(customType, data)` 三家都支持，且**只写 `data`、不写 `content`/`display`**，因此不进模型上下文，零 token 成本。这是上报测量结果的最佳通道。

## 不支持的命令

OMP 和 Pi 都拒绝 Prime 独有的 13 个命令：

```
send_message, clone, set_heartbeat, update_heartbeat, manage_heartbeat,
observe, unobserve, list_heartbeats, get_heartbeat,
agent_messages_status, agent_messages_pause, agent_messages_resume, agent_messages_clear
```

Prime 全支持。所以涉及这些功能的代码必须按内核分支。

## daemon 与子代理

**这是最大的能力缺口，不是 bug。**

`electron/main/agent-daemon.ts` 里只有 `queueDaemonFollowUp`，它做三件事：

1. `lstat(socketPath)` 看 socket 在不在
2. 不在就抛 `Prime Agent daemon socket is unavailable`
3. 在就 `createConnection` 写一行 JSON

**全文没有 `spawn`、没有 `execFile`、没有 `--daemon`。**

也就是说：这个壳只会连一个「别人已经起好的」 daemon，自己从不启动。所以 Prime 会话必然是 `RLM_DAEMONLESS=1`，连带失效：

| 能力 | 依赖 | 现状 |
|---|---|---|
| 子代理 `rlm.spawn` | daemon | ❌ |
| 心跳 | daemon 调度 | ❌ |
| 消息收件箱 `rlm.inbox.*` | daemon | ❌ |
| factory 持久化 | daemon | ❌ |

要让这些能用，壳必须自己托管 daemon 生命周期（启动、健康检查、退出清理）。

## 可执行文件发现

Windows 上容易踩的坑：npm shim 的入口路径。

- 全局安装：`%APPDATA%\npm\prime-agent.cmd` → 入口在同级 `node_modules\prime-agent\dist\bundle\cli.js`
- 项目本地安装：`<repo>\node_modules\.bin\prime-agent.cmd` → 入口在**上一级** `node_modules\prime-agent\dist\bundle\cli.js`

只硬拼第一种会得到 `<repo>\node_modules\.bin\node_modules\...`，路径不存在，抛错后被兜成 `spawn error UNKNOWN`，内核被判不可用并从菜单消失。

正确做法：两种布局都试，取存在的那个。

## 会话文件位置

| | 路径 |
|---|---|
| OMP | `~/.omp/agent/sessions/<项目编码>/*.jsonl` |
| Pi | `~/.pi/agent/sessions/<项目编码>/*.jsonl` |
| Prime | `~/.prime/agent/sessions/` |

三者格式不同，`PREFIX_SECTION_KINDS` 那类映射就是为此存在。

## 从零写桌面端时可以直接抄的

1. `--mode rpc` + JSONL over stdio，三家通用
2. 命令字段一律用 `type`
3. 前缀只能从 `before_agent_start` 拿
4. `appendEntry` 是零成本上报通道
5. 扩展里所有 import 包 try/catch
6. 可执行文件发现要兼容两种 npm 布局
7. 不要指望 `get_system_prompt`，三家都没有
