# 发布流程（铁律）

发布只在 GitHub Actions 上做，由 [`.github/workflows/release.yml`](../.github/workflows/release.yml) 执行。流程契约由 [`tests/release-scripts.test.ts`](../tests/release-scripts.test.ts) 锁定；改 workflow 必须同步改测试、[`docs/validation.md`](validation.md) 和本文件。日常验证命令见 [`docs/validation.md`](validation.md)。

## 发哪些平台

| 平台 | 架构 | 是否每次必发 | 说明 |
|---|---|---|---|
| Linux | x64 + arm64 | 是，无需任何配置 | 产物：AppImage、deb、rpm、pacman，加 `latest-linux.yml` / `latest-linux-arm64.yml`。x64 在 `ubuntu-22.04`、arm64 在 `ubuntu-24.04-arm` 各自原生构建（node-pty、ZeroMQ 必须匹配 ABI），先装 `libarchive-tools`（打 pacman 用），打包后恢复 `chrome-sandbox` 权限并跑一次已打包应用的启动烟测。 |
| Windows | x64 | 是，无需任何密钥 | 无签名 beta：`win-x64.exe`、`win-x64.exe.blockmap`、`win-x64.zip`、`latest.yml`。由仓库 Actions 变量 `RELEASE_WINDOWS_UNSIGNED_ENABLED=true` 开启（已配置）。带签名的正式模式需要 Authenticode 证书 secrets，用户不买，不要要求。 |
| macOS | — | 否，永不发布 | macOS 包没有付费 Developer ID 签名装不上。除非用户自己买了签名身份，不得把 macOS 作业加回发布流程；也不得因为发不了 mac 就删别的平台或跳过测试。 |

## 每次发版的步骤（修完 bug / 加完功能后）

1. **改版本号**：`package.json` 的 `version`、`package-lock.json` 的 `version` 和 `packages[""].version` 三处必须一致，格式 `X.Y.Z`。不能带预发布后缀（`-beta` 之类会被 `validate-release-tag` 拒绝）。版本号只增不减。
2. **写更新日志**：在 `CHANGELOG.md` 最上面加一节 `## X.Y.Z — YYYY-MM-DD`，写清这次改了什么。
3. **本地门禁**：正常提交，`.githooks/pre-commit` 会自动跑 typecheck、lint、前端测试（约 30 秒），失败就修，禁止 `--no-verify`。作者/提交者保持 `hublj <76959015+hublj@users.noreply.github.com>`。
4. **推 main**：
   ```
   git push origin main
   ```
5. **打 tag 并推送**（tag 必须和 `version` 完全一致，指向 main 上刚推的提交）：
   ```
   git tag -a vX.Y.Z -m "PiRig X.Y.Z"
   git push origin vX.Y.Z
   ```
6. **等 GitHub 自动编译发布**。推 tag 会触发 `Publish GitHub Release`：
   `validate` → `Production dependency audit` → `quality` → `package-linux (x64)` + `package-linux (arm64)` + `package-windows` → `release-packages` 自动生成 `SHA256SUMS.txt`、做 provenance 证明并发布 Release。**不需要手动上传任何文件，也不需要任何密钥。**
7. **验结果**：等整个 run 变绿，再打开 Release 页面核对资产齐全：Linux 8 个包 + `latest-linux.yml` + `latest-linux-arm64.yml`，Windows `exe` + `blockmap` + `zip` + `latest.yml`，加 `SHA256SUMS.txt`，共 15 个文件。不要只看 run 状态就说发好了。

## 手动触发 / 重发同一版本

在 Actions 页面手动跑 `Publish GitHub Release`（`workflow_dispatch`），或用 API 对 `ref=main` 派发，输入：`tag=vX.Y.Z`、`include_windows_unsigned=true`、`include_windows=false`。`package-linux` 没有开关，只要跑这个 workflow 就会构建。

## 硬禁止

- **已发布的 Release 不可覆盖**：脚本发现已发布会直接 exit 1。想改内容只能升新版本号重新发。
- **永不移动、重打、强推已有 tag**；tag 必须指向 `main` 上的提交。
- **不在本地打包充当正式发布产物**（本地只做 QA 包）；正式产物一律由 GitHub Actions 构建。
- **不得要求用户购买签名证书或配置密钥**：当前 Linux + Windows 无签名 beta 全流程零 secrets。
- **不得为了绕过失败去改/删旧测试断言或门禁**；CI 失败先定位原因，是回归就修代码。
- 需要为同一个 tag 补平台时，先等新流程全部构建成功，再经用户同意删除旧的 Release 记录（tag 不动）并重跑同一 run 的失败 job；这条仅限用户明确同意后使用。

## 已知偶发（不是回归）

- `tests/backend/terminal.test.ts` 的「drains a large burst completely while applying output backpressure」在 Linux CI 偶发少尾部字符（`electron/main/terminal.ts` 在 pause 状态进程退出时可能丢尾部输出）。重跑失败 job（`rerun-failed-jobs`）即可过；要根治需修 `terminal.ts`，不要调低测试断言。
- Linux `quality` 的覆盖率阈值已按 Linux runner 实测值重设（`scripts/release/coverage-inventory.ts`）；降低覆盖的新改动会让 `quality` 变红，这是有意的门禁。
- Windows 本地跑 `npm test` 有约 30 个文件是平台性失败（POSIX git / fs / terminal 等），不代表回归；全量以 GitHub CI 为准，本机门禁只跑 `tests/frontend`。