# Homer 桌面 v0.2.12 发行记录

2026-12-12。产品版本 0.2.12，build 338。上一正式版 v0.2.11 build 337，源码为 `375a451a3315330cb26d5b9517a98fc4ed4957f6`。

发行候选在隔离副本中合并本地已提交 main `93195f558a79780a9e2509ba55b62105df165d39` 和 GitHub main `64b07ea1037d2068a639789988dee125171b2d1b`。定时来源展示 `5c39217d1b0ca15f51ea3e4dcfba69a138d6bc83` 和输入区审批卡均在候选祖先中。发行范围还包含 Worker 投递和跨事项继续、对话与批注操作、渠道授权发送、桌面设置及诊断，以及捆绑 Codex 0.177.3。共享工作区的未提交内容留在原位置。

合流保留本地性能采样和 Worker 投递、用量路径，以及远端原生命令回执与系统版本检查。两项前置已有独立审查和隔离验证回执。Node 22.22.0 下安装锁定依赖后，后端与 UI 类型编译及 Vite 成品构建通过。共享工作树原有两处 Canvas 类型错误未在隔离候选复现。827 项定向检查有 818 项通过。8 项消息显示夹具失败在合流前本地候选复现，RTC 测试夹具缺少 `readDesktopOperationMode` 在已发布基线复现。定时来源与待批卡均通过 1440、390、320 CSS px 隔离 Chrome 回归，待批卡另通过合成配对场景。Chrome 正常退出，未触发 watchdog。

目标为 Apple 芯片 macOS 27、Intel macOS 13、Windows 11 x64。Mac 使用 Developer ID 签名及公证，Windows 使用未签名 NSIS。正式版沿用原生更新源和 `https://super-tree.com`、`https://models.super-tree.com`。
