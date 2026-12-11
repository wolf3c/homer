# Homer 0.2.11 build 337 的 Main 提示词备份

[main.md](main.md) 是正式 Apple 芯片安装包内 `Homer.app/Contents/Resources/homer/prompts/main.md` 的逐字节副本。包内 Info.plist 和桌面清单均确认版本 0.2.11、build 337。该正文与发行提交 `375a451a3315330cb26d5b9517a98fc4ed4957f6` 的 `prompts/main.md` 及本次替换前的工作区正文逐字节一致。

| 校验对象 | SHA-256 |
| --- | --- |
| `Homer-mac-arm64.zip` | `13d41bd62fd70fbe1659e18adf796dbab0e870918d4c60fb2003d659a93dbe73` |
| 包内 `prompts/main.md` | `9d41865939abcebffca156cd3becb45e7cd6c338e6b83e6950ed030891d854b5` |

ZIP 实测摘要与 GitHub 发行资产公布的摘要一致。[发行页](https://github.com/wolf3c/homer/releases/tag/v0.2.11) · [ARM64 发行包](https://github.com/wolf3c/homer/releases/download/v0.2.11/Homer-mac-arm64.zip) · [发行提交正文](https://github.com/wolf3c/homer/blob/375a451a3315330cb26d5b9517a98fc4ed4957f6/prompts/main.md)

回退源码正文时，用此处的 `main.md` 恢复仓库 `prompts/main.md` 并核对上述正文摘要。该文件只保存静态正文。发行包加载时还会追加临时资源生命周期授权、原生工具及实例路径说明、适用的浏览器说明和默认工作目录。旧线程按宿主加载后的提示词摘要决定是否追加当前规则说明；渠道来源、Worker 回报、授权和回执按轮提供。备份不含个人配置、运行路径、历史或凭据。
