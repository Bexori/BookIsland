# 书屿版本规则

从 0.1.0 开始使用独立版本号，不再跟随原项目版本。当前版本在原项目 LightRead 2.13.0 桌面代码和此前的书屿改造基础上继续开发。

- 桌面版本：package.json、package-lock.json 根版本、src-tauri/tauri.conf.json、Cargo.toml 和 Cargo.lock 中 lightread 包的版本保持一致，发布标签使用 vX.Y.Z。
- 移动端显示版本：tauri.android.conf.json、tauri.ios.conf.json；独立发布标签使用 app-vX.Y.Z。
- Android 内部版本码：tauri.conf.json 的 bundle.android.versionCode 显式指定，目前为 2013001。以后每次发布 Android 包都需递增，不能随显示版本回到小数字。它保留旧安装包的升级顺序，不代表显示版本。
- 开发与后续小修可按 0.1.0、0.1.1、0.2.0 演进。合并原项目代码时保留书屿版本规则，不直接采用上游编号。

## 从旧 2.x 安装包切换

旧客户端不会把 0.1.0 判断为更新版本。这次采用手动安装，不依赖原版自动更新。

安装前导出并验证应用目录外的书库、笔记与进度备份。可以卸载旧版再安装新版，但不要选择删除用户数据；本次保留应用标识和书库路径，以便读取已有数据。不同安装方式可能使用不同数据位置，安装后仍需核对书库。升级 Android 时还需要相同签名；本次只制作 Windows 安装包。
