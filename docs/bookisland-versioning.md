# 书屿版本规则

书屿从 0.1.0 开始独立编号。原项目 LightRead 的版本仅作为来源记录，不决定书屿的下一个版本号。

| 版本线 | 更新命令 | 标签 |
| --- | --- | --- |
| 桌面 | npm run version:desktop -- X.Y.Z | vX.Y.Z |
| 移动端 | npm run version:app -- X.Y.Z | app-vX.Y.Z |

两条线可独立演进；修复通常递增末位，新增一批功能可递增中间位。版本命令支持 --dry-run 预览，并要求版本高于当前值。当前桌面与移动端版本分别以对应配置为准。

桌面命令同步 package.json、package-lock.json 根版本、src-tauri/tauri.conf.json、Cargo.toml 和 Cargo.lock 中 lightread 主包的版本。移动端命令同步 tauri.android.conf.json / tauri.ios.conf.json，并递增主配置中的 bundle.android.versionCode；目前内部码为 2013001，不随显示版本回到小数字。

安装标识、书库位置、签名与安装卸载信息不由版本命令修改。不要覆盖已发布的 tag 或用同一版本号发布不同内容；合并上游时保留书屿自己的版本配置。

具体步骤、构建和校验范围见 [发版流程](releasing.md)。
