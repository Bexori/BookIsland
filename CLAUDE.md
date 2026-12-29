# 书屿开发说明

本仓库由 Bexori 维护，基于 LightRead 二次开发。原作者与第三方组件的版权、许可和来源说明保留在 README、LICENSE、THIRD_PARTY_NOTICES.md 及相应组件中。

## 工作约定

- 普通改动只修改源码并运行相关检查。用户明确说发版后，才升版本、构建安装包、创建标签或发布 Release。
- 不操作原作者账号、服务器、签名机器、云资源或仓库。scripts/issue-iteration、scripts/feedback-review 与 .github/workflows-legacy 仅为停用的历史参考。
- 不自动迁移或删除旧版书库、设置与用户数据。独立身份从全新数据开始。
- 不将密钥、签名私钥、账号令牌提交到仓库或输出到日志。

## 应用身份

- 中文名：书屿；英文名：BookIsland；维护者与发布者：Bexori。
- Tauri / iOS 标识：com.bexori.bookisland；Android 开发包：com.bexori.bookisland.debug。
- npm / Rust 包：bookisland；原生库：bookisland_lib；默认数据库：bookisland.db。
- Windows 默认安装目录：%LOCALAPPDATA%/Programs/BookIsland；安装记录以应用标识隔离。
- 默认数据目录：%APPDATA%/com.bexori.bookisland 和 %LOCALAPPDATA%/com.bexori.bookisland。自定义书库除外。
- 独立身份确定后，后续更新保持应用标识与签名稳定。

## 在线服务

默认不提供公共账号、取件码、AI 试用、匿名统计或托管录音包，不回退到原项目服务。用户自行配置的 AI、TTS、WebDAV 与本地模型保留。

服务配置、部署条件和功能边界见 docs/independent-identity.md。没有实际部署和验证的服务不得在界面中宣称可用。不要直接执行继承的部署命令；云资源、域名和签名均须使用自己的配置。

## 验证与发布

常用检查：npx vue-tsc -b、npm run check:i18n-keys、npm run test:independent-identity、npm run test:windows-upgrade、npm run test:release-process。原生改动按需运行 cargo check，移动端和实际安装包需在对应平台另行验证。

发版流程见 docs/releasing.md；隐私与数据流见 docs/bookisland-privacy.md。

自动云备份使用用户单独配置的 WebDAV，默认关闭；不应复用配置保存操作开启多设备同步。功能和验证边界见 docs/cloud-backup.md。
