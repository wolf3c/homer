# Homer 桌面 v0.2.9 发行准备

2026-12-07。候选为 0.2.9、build 335。上一公开版本为 v0.2.5、build 331。保留 v0.2.6 至 v0.2.8 的草稿。本候选沿用已审 Ventura 合流，并将仅供构建使用的 Mac 临时钥匙串空闲超时设为 3600 秒，保留休眠锁定和任务结束清理，以及正式签名、时间戳、公证和验证。

Intel 延时签名探针实测默认空闲超时为 300 秒，540 秒后钥匙串已锁定。仅重新解锁后，锁定源的 x64 Node 以原签名参数通过 Developer ID、时间戳及严格验签。原正式作业未直接采集锁状态。 [延时探针](https://github.com/wolf3c/homer/actions/runs/47817752094/attempts/1)

Apple 芯片 Mac 目标 macOS 27，Intel Mac 目标 macOS 13，Windows x64 为 Windows 11。正式构建、草稿完整性、云端 ARM 成品验收与发布结果以本版固定运行及签名成品回执为准。Intel Ventura 的目标机安装、启动及功能仍待实测。
