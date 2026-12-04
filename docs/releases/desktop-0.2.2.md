# Homer 桌面 v0.2.2 发行记录

2026-12-04。候选为桌面 0.2.2、build 320。上一公开桌面版 v0.2.1 为 build 317，本机安装版核对到 build 319。

发行合流保留本地产品提交 `2f6cec5abc71a572204a75d03ae2d728c8699abf` 和 v0.2.1 发行提交 `ee67c1bfd7427b4d5563d734e783125584394644`。远端独有提交只更新版本元数据。候选沿用本地已提交产品内容，此次合流更新根包及锁文件版本，加入本记录。

| 平台 | 最低系统 | 目标签名 |
| --- | --- | --- |
| Apple 芯片 Mac | macOS 27 | Developer ID 签名及公证 |
| Intel Mac | macOS 14 | Developer ID 签名及公证 |
| Windows x64 | Windows 11 | 未签名 NSIS |

工作流使用官网 `https://super-tree.com` 和网关 `https://models.super-tree.com`。三平台直传同一草稿，由云端完整下载并比对摘要。本机隔离验收覆盖 Apple 芯片 Mac。固定标签和 Latest 分别核验，Latest 继续指向通过现行更新条件的版本。
