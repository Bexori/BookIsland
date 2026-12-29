# 书屿发版流程

发版需用户明确授权。普通修复默认不升版本、不构建应用安装包、不创建或公开 Release；等用户明确说发版后再执行下列步骤。

当前默认方式是本地制作 Windows x64 安装包，上传 GitHub 草稿后手动验证、发布。不再要求凑齐所有平台，也不连接原作者的 Mac 签名机器、GitCode 镜像或网站部署环境。

独立身份改动以 docs/independent-identity.md 为准。下次正式发版必须使用新版本号和新身份全新安装验证；当前 0.1.1 源码版本暂不改动，不覆盖已发布的 0.1.1 资产。未来同身份升级保持应用 ID、签名及安装记录一致。

## 自动化入口

| Actions 工作流 | 何时运行 | 做什么 |
| --- | --- | --- |
| BookIsland source checks | PR 或手动启动 | 检查版本一致性、TypeScript、发布规则、更新器和个人仓库入口；不打包、不发布 |
| BookIsland verify or publish Windows release | 仅手动启动 | 核对指定 tag 的源码版本、草稿文件清单和 SHA256SUMS；publish 默认关闭 |
| BookIsland Windows build (manual) | 仅手动启动 | 为指定 tag 构建 Windows x64；结果保存为 Actions Artifact，不直接发布 |
| BookIsland deep format tests (manual) | 手动或明确的工作流调用 | 按需执行较重的格式语料回归，不作为每次小改动的自动步骤 |

推送 main、推送 tag、提交 Issue 都不会自动启动安装包构建或发布。旧流程保存在 .github/workflows-legacy，仅供参考。此前设置的 RELEASE_BUILD_MODE 仓库变量不再是新流程的开关。

## 1. 修改版本号

以下使用 0.1.2 演示下一次桌面发版；实际版本需高于当前配置，请先预览再执行。

先预览，再执行：

    npm run version:desktop -- 0.1.2 --dry-run
    npm run version:desktop -- 0.1.2

命令统一更新 package.json、package-lock.json 根版本、Tauri 配置，以及 Cargo.toml / Cargo.lock 中主程序版本。其他依赖版本不随之变更，应用标识、书库路径与安装卸载配置也不会由该命令修改。版本必须递增；现有配置不一致时先报错，不自动覆盖差异。

移动端独立发版时：

    npm run version:app -- 0.1.2 --dry-run
    npm run version:app -- 0.1.2

它更新 Android / iOS 显示版本，并将 Android 内部 versionCode 加一。确需指定内部版本码时可传 --android-code，但必须高于上次的值。移动端暂不自动构建或发布，Android 签名与 APK 校验仍需按现有构建脚本单独完成。

## 2. 验证并固定源码

    npm run test:release-process
    npm run test:updater
    node scripts/check-release.mjs --tag v0.1.2

按实际改动补充阅读、听书等验证。版本号与功能代码应先提交，再创建版本标签；已经发布的标签不要重新指向其他代码。

    git add <本次确认要发布的文件>
    git commit -m "Prepare BookIsland 0.1.2"
    git tag -a v0.1.2 -m "BookIsland 0.1.2"
    git push origin HEAD:main
    git push origin v0.1.2

tag 只是记录对应源码，不会自动打包或公开 Release。

## 3. 构建并实际安装验证

    npm run tauri -- build --bundles nsis

Windows 本机构建仍需 Rust、MSVC、CMake、LLVM/libclang 等依赖。若本机安装了旧环境变量，使用已验证的构建环境。也可以手动启动 Windows build 工作流，输入已有 tag；下载其 Artifact 后继续下列步骤。

至少检查启动、版本信息、书库、阅读、听书和关于页。文件哈希及源码版本检查不能替代安装运行验证，也不能单独证明任意外来安装包确实由声明的源码构建。

## 4. 准备发布文件

源码应保持干净，tag 应指向当前 HEAD，然后运行：

    npm run release:prepare -- --tag v0.1.2 --file src-tauri/target/release/bundle/nsis/BookIsland_0.1.2_x64-setup.exe

默认输出目录是 src-tauri/target/release-assets/v0.1.2，包含：

- BookIsland_0.1.2_x64-setup.exe
- SHA256SUMS
- RELEASE-MANIFEST.json

清单记录 tag、准备发布时对应的源码提交与安装包哈希。命令不编译、不提交、不上传；相同输出目录已有不同安装包时会停止。

可以再次校验：

    npm run release:verify -- --tag v0.1.2 --dir src-tauri/target/release-assets/v0.1.2

## 5. 上传草稿并发布

在本仓库 Releases 创建 Draft，选择已经推送的 v0.1.2，写明变化、提供的平台与已知限制，上传上面三个文件。不要把没有构建验证的平台写成可下载。

在 Actions 中手动运行 verify or publish Windows release：

- tag 填 v0.1.2，publish 保持 false：只验证草稿。
- 验证通过且确认发布后，再运行一次并选择 publish=true：公开版本。

这个流程只接受草稿，不会替换已公开版本的安装包；校验失败时不会执行发布步骤。只有通过校验的现有文件会被发布，它不会补建缺失平台。

现有 0.1.0 只附安装包和 SHA256SUMS，也可通过文件校验；新准备的版本额外提供 RELEASE-MANIFEST.json。应用更新器会忽略 GitHub 标记为 Pre-release 的版本，测试版如需保留预发布状态，用户应手动下载。正式桌面发布使用 vX.Y.Z，App 使用 app-vX.Y.Z。
