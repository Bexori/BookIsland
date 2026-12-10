<div align="center">

<img src="public/favicon.svg" width="76" alt="LightRead 轻阅图标" />

# LightRead 轻阅 · Bexori 开源版

**让想读的书，变成读进去的书。**

EPUB / PDF / MOBI / AZW3 / TXT 全格式 · 点睛阅读 · 多种阅读模式 · 听书 · PDF 对照翻译 · 多端同步

[中文](README.md) · [English](README.en.md)

[![Latest release](https://img.shields.io/github/v/release/Bexori/LightRead?display_name=tag&sort=semver)](https://github.com/Bexori/LightRead/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/Bexori/LightRead/total)](https://github.com/Bexori/LightRead/releases)
[![License: AGPL v3+](https://img.shields.io/badge/License-AGPL_v3%2B-blue.svg)](LICENSE)

**[项目仓库](https://github.com/Bexori/LightRead)** · **[下载与发布](https://github.com/Bexori/LightRead/releases)** · [反馈建议](https://github.com/Bexori/LightRead/issues) · [使用手册](docs/manual/README.md) · [原项目](https://github.com/yzfly/LightRead)

当前重点：Windows · Android arm64 测试版 · 网页开发

免费、开源、无广告。本地阅读无需账号、无需联网；藏书、进度与笔记默认留在自己的设备上。

<img src="docs/screenshots/feature-library.png" width="1000" alt="LightRead 轻阅本地电子书书库：封面书架、分类标签、自建书单与每本书的阅读进度" />

</div>

## 项目定位与来源

LightRead 轻阅是由 **Bexori** 独立维护的开源电子书阅读与听书项目，围绕本地书库、跨页面持续听书、朗读位置恢复和自带 API 的语音服务持续改进。目前沿用 LightRead 名称，代码、问题反馈与版本发布统一在 [Bexori/LightRead](https://github.com/Bexori/LightRead) 维护。

本项目基于 **江树 / 云中江树** 创建的 [yzfly/LightRead](https://github.com/yzfly/LightRead) 进行二次开发。阅读引擎、书库、PDF、同步等基础能力来自原项目，保留原作者署名、原许可证及第三方致谢。本仓库独立维护改造，不代表原作者官方发行版。

## 已有改造

下表描述截至 **2026-12-10** 当前源码中的改动；安装包是否包含某项改动，以其对应源码及发布说明为准。

| 方向 | 已实现的改动 | 适用范围与说明 |
| --- | --- | --- |
| 持续听书 | 为 EPUB / TXT 等流式书籍抽离播放会话与正文数据源，退出阅读页后继续播放 | 这条播放链路不再依赖缓存整个阅读页；各格式支持情况仍需分别验证 |
| 返回与定位 | 改进继续阅读和恢复加载流程；从主页胶囊回到当前朗读位置 | 阅读进度与听书书签分别保存，恢复依赖有效书籍结构与书签 |
| 播放控制 | 主页胶囊与阅读页面板操作同一会话，处理切书与过期异步请求 | 阅读页不重复显示额外全局胶囊；实验性的桌面跟读悬浮窗口已移除 |
| 语音 API | 增加 MiMo 与自定义 TTS 接口，支持多套配置、连接检查与试听 | 自定义服务须匹配当前支持的协议；并非任意 API 都能自动读取音色 |
| 失败反馈 | 补充语音错误分类、回退提示与当前服务和音色信息 | 云语音需自备凭据，服务可用性与费用由服务商决定 |
| 构建与更新 | 修复 Windows 环境 Android 构建和移动端模块解析；更新器改用本仓库 | 更新源隔离尚需重新打包安装，此前制作的包仍含旧逻辑 |

目前主要在 Windows 上开发，并制作过 Android arm64 测试包。下文功能介绍与截图主要沿用原项目资料，用于说明基础能力；截图可能与当前界面不同。原项目支持的平台不代表本仓库已经提供对应安装包或完成同等范围的真机验证。


[PDF 翻译](#pdf-翻译外文资料也能读进去) · [点睛阅读](#点睛阅读让重点自己浮出来) · [书单](#书单把想读变成下一本) · [阅读记录](#阅读记录看见每天读过的时间) · [听书与专注](#听书与专注找到自己的阅读节奏)

## 一眼看懂轻阅

| | |
| --- | --- |
| 是什么 | 开源、本地优先的电子书与 PDF 阅读器，读书、读论文、听书都在一个应用里 |
| 支持设备 | Windows（x64 / ARM64）、macOS（Apple 芯片与 Intel）、Linux（deb / rpm / AppImage）、Android（arm64）、网页 PWA |
| 支持格式 | EPUB、PDF、MOBI、AZW、AZW3、FB2、TXT、Markdown、HTML、DjVu、CBZ / CBR 漫画，以及代码、日志等纯文本文件 |
| 阅读模式 | 点睛阅读（重点词 / 要句标记）、打字机、歌词、仿生阅读、自动翻页与匀速滚动、听书跟读；夜读、护眼、墨水屏、大字、沉浸场景 |
| 排版 | 翻页 / 按章滚动 / 跨章连续滚动，单栏 / 双栏，字号、行距、边距、字体、主题随手调；App 支持音量键翻页、PDF 重排 |
| 多端 | 轻阅账号或 WebDAV 同步进度、笔记、书签、书单、阅读记录与设置；藏书包导入导出 |
| 费用与隐私 | 免费，AGPL-3.0 开源；不需要账号即可使用，联网功能按需开启 |
| 不支持 | KFX 与 DRM 加密文件 |

## 手机 App

安卓 App 与桌面版共用同一套阅读引擎，界面按手机重新设计：底部标签栏、单手可达的阅读工具栏、底部抽屉面板。

| 藏书 | 正文 · 点睛阅读 | 阅读模式 | 排版 · 音量键翻页 |
| --- | --- | --- | --- |
| <img src="docs/screenshots/app-library.png" width="200" alt="轻阅安卓 App 藏书页：继续阅读卡片、今日阅读时长、标签筛选与封面书架" /> | <img src="docs/screenshots/app-reader.png" width="200" alt="轻阅安卓 App 阅读页：点睛阅读离线标出中文重点词" /> | <img src="docs/screenshots/app-reading-modes.png" width="200" alt="轻阅安卓 App 阅读模式面板：点睛阅读、夜读、护眼、墨水屏、大字、沉浸与背景音" /> | <img src="docs/screenshots/app-typography.png" width="200" alt="轻阅安卓 App 排版面板：翻页、按章滚动、连续滚动、进度显示与音量键翻页" /> |

| 听书 | 书源 | 阅读记录 |
| --- | --- | --- |
| <img src="docs/screenshots/app-listen.png" width="200" alt="轻阅安卓 App 听书：定时关闭、音色、语速与剩余时长" /> | <img src="docs/screenshots/app-sources.png" width="200" alt="轻阅安卓 App 书源页：统一搜书、古登堡计划、Internet Archive、arXiv 与私人书库" /> | <img src="docs/screenshots/app-stats.png" width="200" alt="轻阅安卓 App 阅读记录：今日目标、连续天数、本周达标与阅读时长趋势" /> |

<sub>App 截图由 App 界面在手机尺寸（390 × 844）的浏览器中渲染，示例书与阅读记录为演示数据；真机上听书默认使用在线语音。[截图复现说明](docs/screenshots/README.md)</sub>

## 本地书库，把散落的好书放在一起

拖入文件，就能开读。用**封面书架、标签、书单和阅读进度**整理藏书；论文有独立入口，读书与研究各得其所。

支持 **EPUB、PDF、MOBI、AZW / AZW3、TXT、Markdown**，以及 FB2、CBZ / CBR 漫画、DjVu、HTML 和代码、日志等纯文本文件；MOBI、AZW3、FB2、TXT 还能一键转成 EPUB。不支持 KFX 和 DRM 加密文件。

## PDF 翻译，外文资料也能读进去

**原文在左，译文在右。** 划词翻译、逐页版式对照，边读边标注；桌面端还可用 **BabelDOC** 生成中文或双语 PDF。

<img src="docs/screenshots/feature-pdf-translation.png" width="1000" alt="LightRead PDF 论文翻译：左侧英文原文与右侧中文译文按版式对照阅读" />

想再读深一点？桌面端的**论文 Agent 与论文十问**帮你追问论点、方法和证据，你写下的答案单独保留。[查看论文阅读指南 →](docs/paper-reading.md)

<details>
<summary>翻译与 AI 的使用条件</summary>

逐页和划词翻译使用配置的 AI 服务。BabelDOC 仅限桌面端，需额外安装运行环境与模型，并配置个人模型服务；可能产生服务商费用。论文 Agent 需安装并配置 Pi、Codex 或 Claude Code 中的一个引擎。扫描 PDF 可显示，但选文与文字分析需要文本层；目前不内置 OCR。

</details>

## 点睛阅读，让重点自己浮出来

**基础版离线标出词语与重点词；智能版用 AI 点出要句、概念和注释。** 读长文时抓住线索，复习时用章节要义、全书脉络和速读找回重点。

<img src="docs/screenshots/feature-dianjing.png" width="1000" alt="轻阅点睛阅读基础版：在电子书原文中着色标记重点词，保留完整正文与原有排版" />

图为基础版。智能版需同意后调用 AI 服务。适用于 EPUB、TXT 等流式电子书，暂不支持 PDF 和固定版式书籍。[了解点睛阅读 →](docs/manual/05-点睛阅读.md)

## 书单，把「想读」变成「下一本」

**读过的、在读的、还没找到的，都能放进同一张书单。** 支持待找清单、自动匹配入库、推荐书单和导出分享，让阅读计划有个落脚点。

<img src="docs/screenshots/feature-booklists.png" width="1000" alt="LightRead 书单：古典名著、教材课本、AI 与智能体三份书单以标签页切换" />

## 阅读记录，看见每天读过的时间

**今天读了多久，这周读了什么，哪本书陪你最久。** 每日目标、连续阅读、周月年趋势与阅读日历，把零散的阅读时间慢慢积累起来。

<img src="docs/screenshots/feature-reading-stats.png" width="1000" alt="轻阅阅读记录与统计：每日阅读目标、连续阅读天数、每周时长趋势、里程碑和书籍进度" />

## 听书与专注，找到自己的阅读节奏

**眼睛累了就听，想专注就换一种读法。** 听书支持调速、定时关闭与断点续听；还有打字机、歌词、自动翻页、背景音，以及夜读、护眼和大字场景。

| 听书：让书读给你听 | 阅读模式：按自己的节奏读 |
| --- | --- |
| [![轻阅听书面板：语音、语速、定时关闭与朗读控制](docs/screenshots/feature-listen.png)](docs/screenshots/feature-listen.png) | [![轻阅阅读模式：点睛阅读、夜读、护眼、墨水屏、大字、沉浸与带读设置](docs/screenshots/feature-reading-modes.png)](docs/screenshots/feature-reading-modes.png) |

桌面端支持在线语音、可下载的离线模型与系统语音；网页版使用系统语音。[听书与背景音 →](docs/manual/03-声音.md)

## 公开书源，从「想读什么」到开始阅读

**搜书、找论文、逛书单，在一个入口完成。** 连接古登堡计划、Internet Archive、arXiv、OPDS / Calibre 或自建书库。

<img src="docs/screenshots/feature-discovery.png" width="1000" alt="LightRead 公开书源与书单推荐：统一搜书、精选书单、OPDS 与自建书库入口" />

推荐书单在「设置 → 功能」中开启。书源的可用性、下载条件与授权范围以来源为准。[自建书库指南 →](docs/self-hosted-library.md)

## 换台设备，也能接着读

| 你想做的事 | 轻阅提供的方式 |
| --- | --- |
| 手机、电脑接着读 | 轻阅账号同步进度、笔记、书签、书单与阅读记录；书籍文件需另行导入 |
| 连书一起同步 | WebDAV 可选同步书籍文件，连接自己的网盘或 NAS |
| 发一段文字、一份文件 | 互传支持账号、WebDAV 与临时取件码通道 |
| 备份或搬家 | 导入 / 导出 `.okf.zip` 藏书包，桌面端可自定义书库位置 |
| 把想法留在书里 | 划线、批注、书签与书内搜索，回到上次读过的位置 |

本地数据默认留在设备上。在线书源、语音、AI 和同步按所用服务联网；远程 AI 会接收相应文本。藏书包不包含应用设置、凭据和 Agent 工作目录。[同步与备份说明 →](docs/manual/04-使用说明.md#8-多端同步)

## 下载与安装

**安装包只从 [Bexori/LightRead Releases](https://github.com/Bexori/LightRead/releases) 获取。** 若没有对应平台的发布包，请使用本仓库源码构建。原作者官网、GitCode 与原仓库发布的安装包不包含这里的新增改造。

当前源码中的桌面端与 Android 更新器仅检查本仓库，不再回退到原作者镜像；旧更新缓存与待安装记录也已隔离。可用更新需要对应平台安装包与 SHA256SUMS，没有合适发布包时不提示更新。桌面版标签使用 vX.Y.Z，App 独立发布使用 app-vX.Y.Z。

> **旧包提醒：** 之前制作的 Windows 安装包和 Android 测试包尚未包含更新源隔离。修改源码不会改变已安装客户端；安装包含该改动的新包前，请不要接受原版更新。这次文档更新不代表已经发布新安装包。

更新隔离只针对应用更新检查和安装包下载，账号、同步等其他在线服务尚未整体迁移。原项目的新代码由维护者评估、合并并验证后，再通过本仓库发布。

<a id="android实验性"></a>
**Android 测试版：** 面向 Android 7.0+ arm64，仍沿用包名 com.yzfly.lightread.debug。覆盖升级需要兼容签名与递增版本号；本项目与原作者安装包可能签名不同。遇到冲突时先导出并验证应用目录外的书库备份，避免直接清除数据。通用操作见[原项目安装说明](docs/installation.md)，其中原作者下载入口不适用于本仓库。

<details>
<summary>开发者：从源码运行</summary>

网页版需要 Node.js；桌面版还需要 Rust 与对应平台的 Tauri 2 构建依赖。

```bash
git clone https://github.com/Bexori/LightRead.git
cd LightRead
npm install
npm run dev          # 网页开发
npm run tauri dev    # 桌面开发
```

构建：`npm run build`（前端）或 `npm run tauri build`（桌面）。技术栈：Vue 3、TypeScript、Tauri 2 / Rust、foliate-js、MuPDF / PDFium。开发约定见 [CLAUDE.md](CLAUDE.md)。

</details>

## 参与项目

使用问题、缺陷和建议请提交到 [Bexori/LightRead Issues](https://github.com/Bexori/LightRead/issues)，代码贡献请向本仓库提交 PR。反馈阅读或听书问题时，请说明系统、安装包版本、书籍格式、复现步骤及相关日志，不要上传 API Key 等凭据。

维护者：**Bexori**。原项目作者：**江树 / 云中江树**。感谢[原项目及其贡献者](https://github.com/yzfly/LightRead)提供的基础能力。

<sub>下文及功能介绍中的截图主要继承自原项目，含演示书籍、阅读记录与译文数据；示例读物与封面不随应用附送。[截图说明](docs/screenshots/README.md)</sub>

## 开源协议

本项目继续采用原项目的 AGPL-3.0-or-later 许可证，保留原作者和第三方组件的版权、许可声明。Bexori 负责本仓库的修改维护；发布修改版时应提供可获取的对应源码和修改说明。

[GNU Affero General Public License v3.0 or later](LICENSE)

LightRead 使用 AGPL 授权的 MuPDF，因此项目整体以 AGPL-3.0-or-later 发布。分发修改版或通过网络向用户提供修改版服务时，须依照协议提供对应源代码。

致谢：[foliate-js](https://github.com/johnfactotum/foliate-js) (MIT) · [MuPDF](https://mupdf.com/) (AGPL-3.0-or-later) · [PDFium](https://pdfium.googlesource.com/pdfium/) (BSD-3-Clause) · [BabelDOC](https://github.com/funstory-ai/BabelDOC) · 中文词表取自 [jieba](https://github.com/fxsjy/jieba) 词典 (MIT) 与 [DeepSeek-R1](https://huggingface.co/deepseek-ai/DeepSeek-R1) 分词器词表 (MIT)
