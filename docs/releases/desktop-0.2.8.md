# Homer 桌面 v0.2.8 发行准备

2026-12-07。候选为 0.2.8、build 334，沿用 v0.2.7 完整合流历史及 Intel Ventura 候选。v0.2.6 和 v0.2.7 草稿保留。v0.2.7 的 Intel RTC 在 445 秒通过原生 ICE 回归，随后 Job 在 Node 签名等待中达到 runner 时限。 [原构建](https://github.com/wolf3c/homer/actions/runs/47797733101/attempts/1)

独立审核的变更为 Node Developer ID 签名设置 180 秒有界超时，并记录签名前后阶段。保留时间戳与公证。独立 Intel runner 对锁定 x64 Node 22.22.0 完成 Developer ID 签名、时间戳和严格验签，签名用时 3818 毫秒。该探针只覆盖 Node 签名，仍须核对正式成品。 [签名探针](https://github.com/wolf3c/homer/actions/runs/47812467896/attempts/1)

Apple 芯片 Mac 目标 macOS 27，Intel Mac 目标 macOS 13，Windows x64 为 Windows 11。Intel Ventura 的实际安装、功能与升级仍待目标机验证。
