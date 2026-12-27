# Homer Linux 桌面支持方案

状态：2026-12-27，首版实施已获批准，构建候选已通过独立代码审查。独立候选以 `a931f89e7867330b9e9b84e0a8ef85d386ca7d89` 为基线。

## 1. 首发范围

长期目标是复用同一套 Linux x86_64 运行时代码。首发支持范围为 **Ubuntu 24.04 LTS x86_64 GNOME 桌面**，原生 Wayland 为主验环境，同机 Xorg 会话做回归。交付一个 **amd64 .deb**，支持图形启动、用户态运行、保留数据的手动升级和回退。远程 Web、移动配对、自动更新、其他发行版、架构和包格式留待后续。

用户可以登录或配置模型，运行主对话和 Worker，处理审批、附件、项目文件、预览、定时和已配置渠道。Linux 专属未支持操作应按能力隐藏或说明。内建桌面采集和桌面控制先保持关闭，验证手动上传截图及网页预览。首版关闭移动配对的启动分支与界面入口，避免加载未验的 RTC 原生模块。Linux 首版通过现有发行页下载并手动更新。

Rocky Linux 9.8 x86_64 + Docker + Debian 12 仅作为可选的共用运行时验证环境。使用隔离容器，在容器内通过回环验证 Main → Worker → 交付、正常退出、独立数据卷重启。现有 [Web 开发入口](../scripts/dev.mjs)会监视源码并换版，[HTTP 服务](../src/web-server.ts)限制回环、Host 和 Origin。正式远程 Web 交付需要另验固定构建启动、访问鉴权与数据卷交接，首发无需增加服务端入口。

## 2. 现状和改动点

| 层 | 现状 | 最小改动 |
| --- | --- | --- |
| 构建入口 | [构建矩阵](../scripts/github-build-plan.mjs)已有 linux-x64 runner 映射，但桌面会过滤；[桌面构建脚本](../scripts/build-desktop.mjs)也拒绝 Linux | 显式选择 Actions 的 desktop / linux-x64 构建 Ubuntu 24.04 候选。关闭草稿上传才接受此目标；desktop-three 仍覆盖两种 macOS 和 Windows。 |
| 桌面包 | [Forge 配置](../packaging/electron/forge.config.mjs)的资源路径、签名和 makers 偏向 macOS/Windows | Forge 组装同一份 Electron payload，已锁定的 electron-builder 26.18.0 生成 .deb、桌面入口、图标与 AppArmor 配置。在 FPM 构建前钩子中封存注入配置后的资源清单，再从 .deb 读取清单与实际文件比对。 |
| 随包依赖 | [依赖准备](../scripts/prepare-desktop-dependencies.mjs)限制 macOS/Windows，[运行时定位](../scripts/desktop-runtime.mjs)按现有 vendor 三元组找 Codex | 扩展现有锁文件的 Linux 目标项，Codex 0.180.0 的 Linux x64 发行归档使用 `x86_64-unknown-linux-musl`。独立复审核对了完整性、ELF 架构和随包语音资源摘要。固定并验证 Node、Codex、Electron 与所需原生依赖的版本、架构、完整性和许可；连同有效载荷内的可执行权限校验。Linux 不进入平台专用 helper 构建分支。保留 Codex voice 清单校验，并检查宿主的资源校验和平台 helper 分支。静态 Codex 的可运行性与 Node、Electron、语音宿主及 sharp 的动态依赖分别验证。图片处理复用 sharp，验证随包 Linux 架构和 SSE4.2 要求。 |
| 运行和 IPC | [Electron 主进程](../packaging/electron/main.mjs)目前拒绝 Linux 包，部分非 macOS 分支直接使用 Windows 实现；默认 profile 也会落入 macOS 路径 | 加明确的 Linux 分支，复用窗口、宿主握手、preload/IPC 和权限契约。检查启动、关闭、窗口托盘行为、文件打开、通知和电源分支。能力通过现有状态送到 UI，避免出现可点击但无实现的入口。 |
| 发行 | [更新逻辑](../packaging/electron/desktop-update.mjs)和现行发行合同面向 macOS/Windows | 首个候选仅构建 amd64 .deb 与 SHA-256 摘要。通过安装验收后再接入公开发行；按显式启用的目标核验草稿资产，保留现有 updater feed 和文件名约定。 |

## 3. 数据与权限

- 复用现有 profile、Codex home、运行锁、数据库和迁移逻辑，Linux 默认以 Electron 用户数据目录为锚点，使用 `$XDG_CONFIG_HOME/Homer Desktop`，默认 `~/.config/Homer Desktop`，保留现有 profile 子目录语义。新 Linux profile 默认使用「代为审批」。实测 XDG 自定义路径、含空格及中文目录。候选测试使用全新 profile。应用退出后升级并回退，校验任务、设置、媒体索引与规则仍在。跨操作系统迁移暂缓。
- 运行应用和宿主均用当前桌面用户身份，检查 profile 所有权、权限、单实例和宿主退出。分别验证 Chromium 渲染器沙箱和 Codex 命令沙箱，保留 Ubuntu 默认 AppArmor，并复用 IPC 发送方校验和回环绑定。不得通过 `--no-sandbox`、以 root 运行或放宽宿主策略来过验收。
- 自定义模型凭据继续使用既有加密入口。先验证 Electron 在 GNOME 会话下取得可用的用户密钥存储；读写共用可用性检查，并要求 Electron 选择 `gnome_libsecret`。未解锁或无可用密钥服务时保留原记录并给出反馈。验正常保存及重启、不可用、恢复解锁。Codex 登录和 MCP OAuth 单独核对各自私有文件权限。
- 发行包升级前需要确认版本兼容。数据格式不可向后读时，先用隔离备份验证恢复，再说明回退步骤和新数据的处置。

## 4. 实施顺序和验收门槛

| 阶段 | 工作 | 通过条件 |
| --- | --- | --- |
| A. 受限运行探针 | 在 Ubuntu 24.04 普通用户桌面会话验证锁定的 Codex app-server、原生依赖和命令沙箱 | 以用户为审批者，验工作区内写入、区外写入受限，以及批准、拒绝各一次。记录实际 Linux 运行结果。 |
| B. 同一安装包验收 | 构建 .deb，从应用菜单用独立系统用户启动真实包，完成 Wayland 全链路和 Xorg 基本回归 | 核对产物来源、资源清单、Chromium 沙箱、密钥存储、Main/Worker、审批、文件、附件、预览、定时和退出。覆盖双开拒绝、安全退出、升级保留数据、卸载重装及回退。旧版数据格式不兼容时，在独立目录验备份恢复。 |
| C. 试发与公开发行 | 先交付 Actions 候选，验收通过后沿现有 Release 草稿流程 | 核对 .deb 下载和摘要。Linux 仅新增安装包及对应校验，维持 macOS 和 Windows 原资产及更新 feed 合同，验证完整后切 Latest。 |

定向测试沿用 [项目测试边界](testing.md)。复用既有构建、Electron、profile 与安装包测试的场景和断言，命令登记到现有测试索引。无头 CI 和替换 Codex 的测试 profile 只提供冒烟证据。涉及真实模型时使用获准测试账号和最小样例。Wayland 的屏幕采集、全局快捷键和输入控制后续按桌面会话能力另做探针；验证系统许可、取消授权和跨显示器行为后才开放。

首个里程碑是 **一台干净的 Ubuntu 机器可安装、启动、完成一项真实工作并保留数据升级**。原生 Ubuntu GNOME 验收是公开发行门槛。隔离容器或仿真用户态结果须记录实际内核、架构、会话和凭据后端。

## 5. 构建候选

在 Ubuntu 24.04 amd64 用项目锁定的 Node 和 npm 依赖构建。精简构建环境需安装 `binutils` 和 `xz-utils`，供 FPM 组装安装包。Linux 候选没有移动 RTC，安装构建依赖时可跳过 npm 安装脚本，再用锁定的 Electron 安装脚本下载运行时。Actions 也沿用此顺序。

```sh
npm ci --ignore-scripts --no-audit --no-fund
node node_modules/electron/install.js
node scripts/build-desktop.mjs --source-sha "$(git rev-parse HEAD)" \
  --maintenance "$PWD" --scratch "$PWD/.codex/scratch/linux-candidate" \
  --website-origin https://super-tree.com --gateway-origin https://models.super-tree.com
```

候选脚本在 `deb/` 输出 .deb 和 SHA-256 文件。安装路径为 `/opt/Homer`，入口为 `homer-desktop`。正常包包含构建来源、资源清单和依赖记录。先在专用环境核对安装包；发布与 Linux 自动更新均未接入。

Ubuntu 24.04 若提示 bwrap 无法建立 namespace，需在原生系统核对发行版提供的 AppArmor profile。验收保持 Ubuntu 默认限制。[Codex 沙箱前置条件](https://learn.chatgpt.com/docs/sandboxing#prerequisites)。

## 6. 候选实测

在 OrbStack 的 Ubuntu 24.04 amd64 隔离机器中，完整解包与 Forge 应用目录一致。用 `dpkg` 安装后核对了 4221 个资源和 2 个可执行文件的 SHA-256。随包 Node、Codex、Electron 和 sharp 实测可用。AppArmor 配置通过语法解析，当前内核无法验证加载生效。

普通用户在 Xvfb 会话中启动安装包。Chromium 渲染进程启用了 seccomp 过滤，中文含空格的 XDG 路径可用。合成模型目录和账号支撑了 Main → Worker → Markdown 交付与预览。第二实例按单实例退出，正常退出释放运行锁。同版本重装保留数据库与原会话。该 Xvfb 环境缺少中文字形，截图以预览布局为证据，中文正文由渲染进程的文本断言验证。

真实 Codex 的批准与拒绝分支通过回环测试。OrbStack 中工作区内外的受限命令均在 seccomp 初始化返回 `EINVAL`，因此工作区写入边界未验证。公开发行前需在原生 Ubuntu 24.04 保持 AppArmor 默认限制，验证系统 `bwrap` 所需的 profile 及受限命令。真实 GNOME 密钥链、在线模型、原生 Wayland/Xorg、默认 AppArmor、版本升级与回退仍待验证。SILK 附件上传成功并随合成会话保存，`?preview=voice` 仍返回 SILK 原始格式。此附件读取路径与基线一致。Linux 定向离线测试 7 项通过，5 项既有锁恢复测试的失败在干净基线中复现。
