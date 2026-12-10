# 书屿 BookIsland 图标资源

本套图标基于用户选定的第三张「书本、岛屿、灯塔」图片制作，保留原图作为 bookisland-original.png。app-icon.png 是经过透明边缘整理的 1024px 母版；android-fg.png 为单独生成的透明前景层，构图与母版略有差异。

- 桌面：父目录的 PNG、ICO、ICNS；蓝色圆角底板内部不透明，外部透明。
- 网页：public/favicon-32.png、favicon-64.png、icon-192.png、icon-512.png；favicon.svg 为兼容入口，内嵌 PNG，并非矢量重绘。
- Android：../android 中保留前景、背景、单色及传统图标。实际前景导出为画布宽度约 60%，重要内容留在中心安全圆内。
- PWA：public/icon-maskable-512.png 使用全幅不透明背景与留有安全边距的前景。
- iOS：ios-icon.svg 使用不透明方形背景，导出 PNG 不带 alpha 通道。系统负责圆角裁切。
- bookisland-preview.png 展示桌面、Android 圆形与 64px、32px 效果。

## 重新导出注意事项

Tauri 可通过以下命令读取源文件：

    npm run tauri -- icon src-tauri/icons/source/icon-manifest.json

本机存在生成的 Android 工程时，Tauri 会将 Android 图标写入 src-tauri/gen/android/app/src/main/res，需核对后同步到入库的 src-tauri/icons/android，否则 Android 打包脚本会重新覆盖为入库资源。

重新生成后，应检查圆形裁切安全区和单色图标；当前导出还对前景进行了尺寸归一化，不应仅修改 manifest 的缩放参数后直接发布。iOS PNG 需再从 ios-icon.svg 导出为无 alpha 的 RGB 图片，可参考 scripts/build-ios-icons.mjs。

这次只更新图标资源与网页图标入口，不修改应用标识、数据目录、签名和版本号。已安装的程序需要重新构建安装后才会采用新图标；操作系统或浏览器也可能缓存旧图标。
