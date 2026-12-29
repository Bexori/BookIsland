# Windows 安装与用户数据

当前采用独立身份 com.bexori.bookisland，不自动兼容早期安装记录或用户数据。默认安装到 %LOCALAPPDATA%/Programs/BookIsland；卸载和安装目录注册表键按应用标识隔离。

后续同身份更新优先读取该身份的 UninstallString、InstallLocation，再读取该身份的发布者目录记录；候选目录必须存在 bookisland.exe。调用旧版卸载器时使用真实程序目录和 /UPDATE /P，保留本身份的用户数据。首次安装保持默认目录。

默认书库位于 %APPDATA%/com.bexori.bookisland（books、covers、bookisland.db），WebView 设置与日志位于 %LOCALAPPDATA%/com.bexori.bookisland。自定义书库除外。

运行 npm run test:windows-upgrade 验证隔离测试；真实安装包和升级流程须在用户授权发版后的打包阶段验证。当前不构建、不替换线上 0.1.1。旧版卸载、备份和数据删除由用户决定，新版不自动操作旧目录。
