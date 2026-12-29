# 安全与隐私说明

Steam 游戏抽选器（以下简称“本软件”）需要读取你的 Steam 游戏库，部分方式还要登录 Steam。本文说明它会碰到哪些数据、存在哪里、发往哪里，以及你可以怎样随时收回授权。

> 本软件是个人开发的非官方工具，与 Valve / Steam 没有任何关联。

## 一句话总结

- **账号密码和 Steam 令牌验证码只交给 Steam 官方页面。** 本软件不读取，也不保存。
- **所有数据都只存在你自己的电脑上。** 本软件没有自己的服务器，不上传任何数据，也不收集使用统计。
- **只读不写。** 本软件只读取游戏库信息，不会购买、改资料、发消息、加好友，也不会改动家庭组或 Steam 客户端的任何设置。
- **随时可以撤销。** 软件里能一键清除登录数据和 API Key，Steam 官网也可以注销所有设备。

---

## 库存概览与历史

从 v0.5.10 开始，每次读取当前档案的完整库存时，软件会更新当天的本地记录。同一天只保留最后一次观察到的 AppID、游玩分钟数、上次游玩时间和手动完成标记。记录只保存在本地 SQLite 中，按档案分隔。下次记录时清理超过 365 天的记录，删除档案也会删除对应历史。软件不会在后台监控游戏进程。

抽卡历史按档案保存在本地。报告会区分新抽到的卡、确认选择和发给 Steam 的启动请求，记录操作的当地日期与时间。新卡还会关联批次、情景和卡面等级。查看历史、保留锁定卡不会增加新卡数。删除档案会一并删除这些记录。启动请求无法证明游戏成功运行，也不能用来估算游玩时长。游戏黄历在本机计算，不发送库存或日期。

点击游戏详情中的 ProtonDB 链接后，系统浏览器会打开包含该游戏 AppID 的社区页面。概览不会批量向 ProtonDB 发送库存。

## 五种获取游戏库的方式

不想登录也能用。按需要的权限从少到多排列：

| 方式 | 需要提供 | 本软件读取的内容 | 本地保存的内容 |
|---|---|---|---|
| 浏览器导入个人库存 | SteamID64 和 Steam 官方数据文件 | 自有应用编号（rgOwnedApps） | 目标档案及合并后的库存，不保存原文件 |
| 本机免登录快启 | 无 | 本机 Steam 目录下的几个配置文件（见下文） | 游戏库数据 |
| 导入快照 / 浏览器导出脚本 | 一个 JSON 文件 | 你导入的 JSON | 游戏库数据 |
| Steam Web API 直连 | SteamID64 + API Key | Steam 官方 Web API 返回的游戏列表与时长 | 游戏库数据；勾选“记住”时另存加密后的 Key |
| 内嵌 Steam 登录 | 在 Steam 官方登录页登录 | 家庭组与游戏库信息 | 游戏库数据，以及 Steam 登录 Cookie |

最在意安全的话，优先用 **本机免登录快启** 或 **导入快照**。

---

## 内嵌 Steam 登录

### 登录过程

- 登录窗口打开的是 Steam 官方页面（`store.steampowered.com`、`login.steampowered.com`），账号、密码、令牌验证码都由你直接提交给 Steam。
- 本软件**不会在登录页面注入任何脚本**。只有登录完成、跳回商店页面后，才会运行同步脚本读取游戏库。
- 登录窗口只允许打开以下 Steam 官方域名，其他链接一律交给你的系统浏览器打开：
  `store.steampowered.com`、`login.steampowered.com`、`help.steampowered.com`、`steamcommunity.com`
- 登录窗口禁止弹出新窗口；摄像头、麦克风、定位、通知等网页权限请求一律拒绝。
- 登录窗口在沙箱中运行，网页无法访问你电脑上的文件或系统功能。

### 读取哪些数据

登录后，本软件以你的身份调用 Steam 商店的接口，**只读取**以下信息：

- 你的 SteamID 和商店地区
- 家庭组成员的 SteamID、角色和加入时间（仅在你加入了家庭组时）
- 你自己的游戏和家庭共享游戏：AppID、名称、所有者、游玩时长等

### 登录状态怎么保存

- Steam 返回的登录 Cookie 保存在本软件**独立的浏览器分区**里，与 Chrome、Edge 等浏览器和 Steam 客户端都不共用。保存位置：
  `%APPDATA%\steam-picker\Partitions\steam-login`
- 保存登录状态是为了“后台静默同步”：下次同步不用再登录。这期间会调用 Steam 官方的会话续期接口，Steam 网页本身也是这样续期的。
- 这份 Cookie 等同于你在浏览器里“保持登录”。**请不要把这个目录复制、分享给别人。**

### 退出与撤销

- **在软件里：** 打开「同步与设置」，在 Steam 登录面板点 **「退出并清除登录数据」**。即使尚未打开窗口也能清理。程序分别清理登录分区的 Cookie、本地存储和网页缓存。失败时会提示未清除的项目，暂停复用登录状态。请点击「重试清除登录数据」直至完成。
- **在 Steam 官网：** 打开「账户明细 → 管理 Steam 令牌 → 取消所有其他设备的授权」，这会让所有已保存的登录状态失效，包括本软件的。

---

## Steam Web API Key

- Key 只会通过 HTTPS 发送到 Steam 官方的 `api.steampowered.com`，不会发往其他地方。
- **不勾选“记住”**：Key 只保存在本次运行的内存里，关闭软件后就不在了。
- **勾选“记住”**：Key 会用 Windows 系统自带的加密功能加密后，存进本地数据库。其他 Windows 用户和其他电脑都无法解密。如果系统加密功能不可用，软件会拒绝保存，只让你在本次运行中使用。
- 临时和已保存的 Key 都绑定授权时的档案。切换账号不会沿用另一档案的授权。旧版保存的 Key 缺少账号归属，需要重新输入。
- 在「同步与设置」里可以随时 **清除所有 API Key**，同时移除临时授权和本机保存的授权。删除档案也会清除该档案关联的授权。
- 也可以在 Steam 官网的 <https://steamcommunity.com/dev/apikey> 页面直接注销这个 Key，注销后立即失效。

---

## 本机免登录快启

本软件只**读取**本机 Steam 目录下的以下文件，不会修改它们：

| 文件 | 用途 |
|---|---|
| `config/loginusers.vdf` | 发现这台电脑上登录过哪些 Steam 账号 |
| `userdata/<账号>/config/localconfig.vdf` | 游玩记录与最近游玩时间 |
| `userdata/<账号>/config/cloudstorage/cloud-storage-namespace-1.json` | Steam 收藏夹与隐藏游戏 |
| `steamapps/libraryfolders.vdf`、`appmanifest_*.acf` | 安装位置与已安装游戏 |
| Steam 图片缓存目录 | 复用已下载的游戏封面，省流量 |

这些文件不包含你的密码。本软件也不读取 Steam 客户端保存登录凭证的文件。

安装或启动游戏时，本软件通过 `steam://` 链接交给 Steam 客户端处理，不会直接改动游戏文件。

---

## 浏览器导入个人库存

- 只在自己的浏览器登录 [Steam 商店](https://store.steampowered.com/)，再打开[官方数据页](https://store.steampowered.com/dynamicstore/userdata/)。无需把密码、验证码、Cookie 或 Web API Key 交给本软件，无需运行导出脚本。
- 数据文件可能还含有愿望单、关注列表等私人信息。请勿分享或提交到仓库，导入后可删除下载的文件。软件在本机解析 JSON，只取 `rgOwnedApps` 中的应用编号。
- 文件不能可靠地证明所属账号。请在[账户明细](https://store.steampowered.com/account/)核对 SteamID64，预览后确认。导入只合并，保留已有家庭共享记录，无法自动识别退款或账号不匹配。
- 默认不联网补全名称。勾选后，按现有商店同步流程向 Steam 请求应用信息，发送应用编号、语言及地区。封面加载遵循现有缓存设置。

## 浏览器导出脚本

- 脚本在你**自己浏览器里已登录的 Steam 页面**上运行，结果只会下载成本地的 JSON 文件，不会发往任何服务器。
- 请只使用本软件里提供的脚本，**不要运行来历不明的“Steam 脚本”**，网上有不少盗号脚本伪装成同类工具。
- 导出的 JSON 里有你的 SteamID 和游戏列表，请不要公开分享。

---

## 本软件会连接哪些网站

本软件没有自己的服务器，只会连接以下网站：

| 网站 | 用途 | 发送的内容 | 什么时候连接 |
|---|---|---|---|
| `store.steampowered.com`、`login.steampowered.com`、`steamcommunity.com` | 登录、读取家庭库、游戏详情与评价 | Steam 登录 Cookie（仅限 Steam 自家域名） | 登录或同步时 |
| `api.steampowered.com` | Web API 建库、标签与商店信息 | API Key、SteamID64、AppID | Web API 同步时 |
| `*.steamstatic.com` 等 Steam 图片 CDN | 下载游戏封面 | 图片地址 | 下载缺失图片时 |
| `api.xiaoheihe.cn`（小黑盒） | 补全中文名 | 仅 AppID | 你在「中文名补全」中主动运行时 |
| `query.wikidata.org`（维基数据） | 补全中文名 | 仅 AppID | 同上 |
| `api.bgm.tv`（Bangumi） | 补全中文名 | 游戏名称 | 同上 |
| `api.github.com` | 查询最新正式版 | 公开仓库路径，不附带 Steam 账号或游戏库数据 | 点击左下角版本号时 |

- 第三方网站**收不到**你的 SteamID、Cookie 或 API Key。
- 本软件不内置自动更新，也不包含广告或统计代码。
- 如果你在「网络代理」里设置了自定义代理，上述请求会经过你的代理。HTTPS 内容仍然是加密的，但请只使用你信任的代理。

---

## 本地数据存在哪里

| 位置 | 内容 |
|---|---|
| `%APPDATA%\steam-picker\data` | 游戏库、分组、抽选历史、中文名、设置、加密后的 API Key |
| `%APPDATA%\steam-picker\covers` | 本软件下载的游戏图片缓存 |
| `%APPDATA%\steam-picker\Partitions\steam-login` | 内嵌登录的 Steam Cookie |

**彻底删除：** 先在软件里点「退出并清除登录数据」并清除 API Key，然后退出软件，删除整个 `%APPDATA%\steam-picker` 文件夹。

清理图片缓存时，只会删除本软件自己的缓存目录，不会动 Steam 客户端的文件。

---

## 程序本身的安全措施

写给想了解技术细节的用户：

- 主窗口和登录窗口都开启了 Electron 的 `sandbox`、`contextIsolation` 和 `webSecurity`，并关闭了 `nodeIntegration`，网页内容无法调用 Node.js 或访问本地文件。
- 主窗口不允许跳转到任何外部网页；登录窗口只允许访问上文列出的 Steam 官方域名白名单。
- 网页权限请求一律拒绝，正式版关闭开发者工具。
- 源码全部公开，欢迎自行审查：<https://github.com/mM513084743/steam-picker>

---

## 需要你知道的风险

- **读取家庭库用的是 Steam 网页自己使用的接口，Steam 并未公开这些接口。** Steam 改版时同步可能失效，但不会影响你的账号。
- **程序暂时没有代码签名**，Windows 会提示“未知发布者”。请只从 [GitHub Releases](https://github.com/mM513084743/steam-picker/releases) 下载，并用 `SHA256SUMS.txt` 核对文件：

  ~~~powershell
  Get-FileHash -Algorithm SHA256 .\Steam-Picker-<版本>-win-x64-Setup.exe
  ~~~

  从网盘、群文件等其他渠道转发来的安装包，无法保证没有被篡改。
- **公共电脑或别人的电脑**：用完请点「退出并清除登录数据」，或直接只用导入快照的方式。

## 给你的安全建议

1. 为 Steam 账号开启 **Steam 令牌（手机验证器）**。
2. 截图、发帖或反馈问题时，**遮住 SteamID、账号名和 API Key**。
3. 不要分享 `%APPDATA%\steam-picker` 目录、快照 JSON、数据库或日志文件。
4. 如果怀疑账号异常：修改 Steam 密码，到 Steam 官网取消所有其他设备的授权，并注销 Web API Key。

## 反馈安全问题

如果发现安全漏洞，请在 GitHub 仓库通过 **Security → Report a vulnerability** 私下报告。如果该入口未开启，可以提交 Issue，但**不要在 Issue 里贴出任何账号信息、Cookie、Key 或数据库文件**。
