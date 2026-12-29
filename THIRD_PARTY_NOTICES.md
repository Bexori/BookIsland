# 开源来源与资源说明

本文件补充书屿当前使用的来源与新增资源信息，不替代各组件自己的许可证，也不表示列出了所有传递依赖。

## 原项目

书屿基于 [LightRead](https://github.com/yzfly/LightRead) 二次开发。原项目作者为江树 / 云中江树，书屿由 Bexori 维护。项目整体继续采用 [AGPL-3.0-or-later](LICENSE)，原作者、贡献者及第三方组件的版权与许可声明予以保留。

## 菜单图标

侧栏的 book-open-text、scroll-text、book-search、chart-column、send-to-back、settings 图形来自 [Lucide](https://lucide.dev/)，按用户提供的 SVG 接入 NavigationIcon.vue；显示尺寸与颜色由应用控制。

[Lucide 原始许可文件](https://github.com/lucide-icons/lucide/blob/main/LICENSE)已保存为 [lucide-LICENSE.txt](public/licenses/lucide-LICENSE.txt)，包含其附带的来源声明。此文件位于 public/licenses，会随网页资源进入应用构建产物。

## 应用图标

当前「书本、岛屿与灯塔」图标以用户选定图片为输入，经图像工具处理并导出各平台尺寸；原图、处理后母版及说明位于 src-tauri/icons/source。它不是 LightRead 原项目图标，也不是 Lucide 图标。

## 其他组件

阅读、PDF、字体、语音及其他能力继承或使用多个开源组件，例如 foliate-js、MuPDF、PDFium、BabelDOC、jieba 和相关字体。请保留仓库中既有的组件许可证；字体和部分原生组件许可证由现有构建脚本一起分发。各组件的具体许可应以它们随附文件为准。

## Windows 安装模板

Windows 安装模板基于 Tauri CLI 2.11.4 的 NSIS 模板作兼容修改，按其 MIT 许可保留来源及声明，见 [安装模板说明](src-tauri/installer/README.md)与[许可原文](src-tauri/installer/LICENSE-MIT)。
