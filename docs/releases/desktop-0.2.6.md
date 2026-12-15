# Homer 桌面 v0.2.6 发行准备

2026-12-07。候选为 0.2.6、build 332。上一公开桌面版为 v0.2.5、build 331。本机安装清单为 build 330。

候选合流本地 `fee2ea65777d16edd3763296ce2ec14dc4974a40` 与远端 `d2090e5c0c8d63a3ba8527ac99969fc1115181f5`，纳入经复审的 Ventura 提交 `70a1be86a4cecc89ad6480e0edf0ac3367c1f357`。Apple 芯片 Mac 适用 macOS 27，Intel Mac 目标为 macOS 13，Windows x64 为 Windows 11。Mac 包采用 Developer ID 签名和公证，Windows 使用未签名 NSIS。官网和账户网关沿用既有地址。

组合源码定向回归 9/9 通过，较广离线回归 572/577，五项失败在原基线复现。Intel Swift helper 与 RTC 静态检查覆盖 x86_64、minOS 13.0。Intel Ventura 实际安装、启动、截图、配对和升级待目标系统验证。
