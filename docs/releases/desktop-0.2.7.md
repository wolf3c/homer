# Homer 桌面 v0.2.7 发行准备

2026-12-07。桌面候选为 0.2.7、build 333。上一公开版本为 v0.2.5、build 331。v0.2.6、build 332 的草稿保留，Intel RTC 子构建在 600 秒超时。该草稿未通过三平台整体验证。 [原构建](https://github.com/wolf3c/homer/actions/runs/47791465065/attempts/1)

本候选在 v0.2.6 的完整合流历史上纳入独立复审的 RTC 构建修正。Intel 子构建上限为 20 分钟，ARM 保持 10 分钟。阶段计时用于定位 OpenSSL、源码获取、配置、链接与 ICE 探针的耗时。Intel 目标最低系统仍为 macOS 13，Apple 芯片 Mac 为 macOS 27，Windows x64 为 Windows 11。

目标 Intel Ventura 的实际安装、启动、截图、配对和原生更新结果待实测。签名包的云端隔离验收和正式分发状态由实际回执确认。
