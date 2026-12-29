# 书屿

中文 · [English](README.en.md)

书屿是一款基于 [LightRead](https://github.com/yzfly/LightRead) 二次开发的开源阅读器，由 Bexori 维护，主要围绕阅读与听书体验进行调整。

[下载版本](https://github.com/Bexori/BookIsland/releases) · [反馈问题](https://github.com/Bexori/BookIsland/issues) · [使用手册](docs/manual/README.md)

## 关于这个项目

这个项目希望让阅读和听书之间的切换更自然：读累了可以接着听，浏览其他页面时也能控制播放，需要查看正文时可以返回朗读位置。

项目保留了原版的书库、电子书阅读、PDF 和笔记等功能，并在此基础上调整听书流程、语音服务配置及部分界面。不同书籍格式和平台的体验可能有所差异，欢迎反馈实际使用中遇到的问题。

## 主要调整

- **手动迁移**：整库导出／导入支持预览、内容去重、阅读与听书位置选择及通用设置恢复，详见[迁移说明](docs/manual-migration.md)。
- **自配云备份**：可配置自己的 WebDAV，开启定时备份、按设备保留历史，并在预览确认后恢复；应用需保持运行。详见[云备份说明](docs/cloud-backup.md)。
- **跨页面听书**：调整播放会话与阅读页面之间的关系，支持在切换应用内页面时继续听书。
- **阅读与听书位置**：分别记录阅读进度和听书位置，改进继续阅读及返回正文的流程。
- **语音服务**：增加 MiMo 和自定义 TTS 配置，提供配置保存、连接检查与试听入口。自定义服务需要符合当前支持的接口协议。
- **播放操作**：调整主页播放胶囊与阅读页控制面板，减少重复展示。
- **错误提示**：补充语音调用失败和引擎回退的提示，方便了解当前播放状态。

这些调整仍在持续完善，具体内容以各版本发布说明为准。

## 下载与使用

请在本仓库的 [Releases](https://github.com/Bexori/BookIsland/releases) 页面查看可用版本。若暂时没有适合你设备的安装包，可以从源码运行。

目前主要在 Windows 环境开发，也制作过 Android arm64 测试包。其他平台的构建和使用情况仍需进一步验证。

原项目的安装包与本仓库版本可能包含不同功能，请根据需要选择。安装或更换版本前，建议备份书库、笔记与阅读记录。

部分语音、AI 和同步功能需要联网或配置第三方服务，相关服务可能另行收费。

## 从源码运行

```bash
git clone https://github.com/Bexori/BookIsland.git
cd BookIsland
npm install
npm run dev
```

启动桌面开发版：

```bash
npm run tauri dev
```

桌面开发还需要 Rust 和对应平台的 Tauri 构建依赖，部分原生组件需要额外工具链。

## 反馈与参与

欢迎通过 [Issues](https://github.com/Bexori/BookIsland/issues) 提交问题或建议，也欢迎提交 PR。

反馈问题时，尽量附上应用版本、操作系统、书籍格式和复现步骤；提供日志前请移除 API Key 等敏感信息。

维护与发版步骤见[发版说明](docs/releasing.md)，在线功能的数据流见[隐私与在线服务说明](docs/bookisland-privacy.md)。

## 独立应用与在线服务

当前源码采用独立标识 com.bexori.bookisland，从全新数据开始，不自动迁移或删除旧版数据。公共账号、公共 AI 和托管录音包默认未提供；可使用本地功能及自行配置的 AI、TTS、WebDAV。此说明不代表旧安装包已包含改动。详见[独立身份说明](docs/independent-identity.md)。

## 来源与致谢

本项目基于 **江树 / 云中江树** 创建的 [LightRead](https://github.com/yzfly/LightRead) 进行二次开发，由 Bexori 独立维护。

感谢原作者、原项目贡献者及相关开源组件提供的基础工作。原项目与第三方组件的版权声明和许可信息予以保留。菜单图标采用 Lucide，来源与许可见[开源资源说明](THIRD_PARTY_NOTICES.md)。

## 开源许可

本项目沿用 [AGPL-3.0-or-later](LICENSE) 许可证。使用、修改和分发时，请遵守相应许可要求。
