---
name: windows-desktop-operator
description: 在 Windows 上真正“打开、点击、验证”一个桌面程序（Electron/Qt 都适用）：找到窗口句柄、把隐藏窗口拉出来、截图、按截图里的像素坐标点击、再截图核对结果。当任务需要操作本地 GUI（比如自己编译的 Electron 应用里点按钮、验证界面改动的效果），而命令行、API 或网页都够不着时使用。
---

# Windows desktop operator

命令行能改代码，改不了界面。这个技能负责“最后一百米”：把改完的东西真的点一遍、看一眼。

## 核心脚本

`scripts/desktop.ps1`，四个动作，全部输出可被下一步直接使用的参数：

```powershell
& scripts/desktop.ps1 -Action find  -Title PiRig
& scripts/desktop.ps1 -Action show  -Title PiRig
& scripts/desktop.ps1 -Action shot  -Title PiRig -Out D:\tmp\shot.png
& scripts/desktop.ps1 -Action click -Title PiRig -X 1266 -Y 637 -Image
```

`-Image` 表示 X/Y 是截图里的像素坐标，脚本自己减去窗口左上角。要按屏幕绝对坐标点就去掉这个开关。

## 必须遵守的循环

1. **find** 确认窗口在（`visible=False` 也算在，Electron 经常一启动就是隐藏的）。
2. **show** 恢复并前置。后台窗口的第一次点击只会获得焦点，不会触发按钮。
3. **shot** 截图，读图看清目标控件在哪个像素上。
4. **click** 用 `-Image` 点截图坐标。目标很小时先裁剪放大确认，别靠目测凑整。
5. **shot** 再截一张，验证界面真的变了。没变就说明点空了，换坐标重试，别宣布成功。

一次只点一个控件。点完就验证，别连着点三下再一起看结果。

## 容易踩的坑

- 坐标偏移：窗口在 `(-8,-8)` 是常见的最大化留边，用 `-Image` 就不用手算。
- 截图里的坐标 = 截图文件坐标，不是屏幕坐标；只有窗口在 (0,0) 时两者才相等。
- 高 DPI：Electron 是 per-monitor aware，`GetWindowRect` 和截图尺寸一致。若换到非 DPI-aware 的老程序，先用 `find` 输出的 `size` 和截图实际尺寸对一下。
- 单实例锁：改了代码重新部署前，先 `Stop-Process -Name <app> -Force`，否则新进程会直接把请求转给旧进程然后退出。
- 点不到就怀疑坐标，不要怀疑“功能没做”。先用裁剪放大确认图标真实位置。

## 配合的命令行验证

GUI 只是最后一环。改动的正确性要先在命令行证明：类型检查、单元测试、真实跑一次（哪怕是本机的临时仓库/临时文件），再进界面点。截图只能证明“界面变了”，不能证明“逻辑对”。

PiRig 这个仓库的具体构建、部署、状态文件位置见 [references/pirig.md](references/pirig.md)。
