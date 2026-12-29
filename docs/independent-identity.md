# 书屿独立应用身份

本次改动采用全新身份，不自动迁移早期 LightRead 或书屿安装的数据；不删除旧目录。当前源码修改不代表已发布，版本号仍为 0.1.1。

| 项目 | 独立配置 |
| --- | --- |
| 中文 / 英文名 | 书屿 / BookIsland |
| 维护者与发布者 | Bexori |
| Tauri / iOS 标识 | com.bexori.bookisland |
| Android 开发包 | com.bexori.bookisland.debug |
| npm / Rust / 原生库 | bookisland / bookisland / bookisland_lib |
| 默认数据库 | bookisland.db |
| Windows 安装目录 | %LOCALAPPDATA%/Programs/BookIsland |
| Windows 书库根目录 | %APPDATA%/com.bexori.bookisland |
| Windows WebView 设置和日志 | %LOCALAPPDATA%/com.bexori.bookisland |

安装器的卸载记录和安装位置记录以应用标识隔离，不采用早期以 BookIsland 产品名或原发布者为键的记录。后续同身份升级仍读取本身份的真实安装目录并保留用户数据。

## 服务状态

- 更新、反馈、文档与推荐书单指向 Bexori/BookIsland；书单保留原始来源信息。
- 公共账号同步、账号互传、取件码和公共 AI 默认未配置。设置页说明不可用；本地阅读不受影响。
- WebDAV 直连、用户自己的 AI/TTS、系统语音与本地模型保留。网页版 WebDAV 仍受服务商 CORS 支持限制；不再使用原项目代理。
- 匿名统计不发送请求。原作者群聊、TestFlight 和资源镜像不再作为服务入口。
- 合成背景音在本机运行；托管录音包和字体包未接管前隐藏下载入口；手动导入字体仍可用。离线语音模型使用模型发布者的官方地址并校验摘要。

## 未来自建

可参考仓库根目录 .env.bookisland.example。构建时可配置 VITE_BOOKISLAND_ACCOUNT_URL、VITE_BOOKISLAND_AI_URL（包括 /v1）、VITE_BOOKISLAND_AMBIENT_URL（录音清单目录）。未配置时不显示对应公共能力，也不自动回退。仅允许 HTTPS，localhost 调试允许 HTTP；不接受内嵌账号密码或原项目托管域名。

sync-server 与 relay 保留可部署源码。Cloudflare 配置已清除原资源 ID 与域名路由；部署前必须建立自己的 D1、R2、服务绑定、发信服务及模型密钥，并完成鉴权、限流、备份、删除和费用验证。仅修改配置不等于服务已经上线。

Android 构建仅使用 BOOKISLAND_ANDROID_KEYSTORE 或 ~/.config/bookisland/signing/bookisland-android.jks，不寻找原项目密钥。当前脚本仍构建带 .debug 的实验包，签名格式保持脚本要求。iOS 分发需要自己的 IOS_TEAM_ID、IOS_PROFILE_NAME 与证书；macOS 签名需要自己的 Apple Team ID 和密钥。这次不生成或替换真实签名材料，不构建移动端安装包。

## 保留内容

LICENSE、原作者贡献、第三方许可、书单来源、协议规范和上游模型来源保留。历史研究文档、停用脚本及测试中的旧地址不代表运行时仍连接原服务。内部协议标识如 OPDS rel URL 也不代表对该 URL 发起请求，不因改名而破坏协议。
