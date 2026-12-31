# Steam 游戏抽选器

> [!IMPORTANT]
> **免费开源 · 禁止商用与倒卖声明**
> 本软件完全免费开源（采用 [PolyForm Noncommercial 1.0.0](LICENSE) 非商用协议），**严禁任何形式的商业售卖、付费打包或二手平台倒卖**。
> 如果你是花钱购买的本软件，请立即申请退款并举报卖家！官方唯一免费发布地址：<https://github.com/mM513084743/steam-picker>

Windows 桌面工具，用来浏览 Steam 自有和家庭共享游戏，按标签、场景与偏好加权抽选，也能整理游戏的中文名。

当前开发分支正在验证 [v0.6.0 RC1](docs/versions/v0.6.0.md)，候选包仅供本地验收。正式下载仍为 v0.5.9。抽卡历史支持按月、按日查看，卡牌等级随批次保存。游戏库右上角可切换「游戏列表 / 库存概览」。统计范围取全库或当前分组，点击数字会替换原有搜索和筛选。容量仅汇总完整安装且有有效 Steam 清单大小的条目。抽选会进一步排除黑名单、不可用等游戏。

## 下载与安装

**Windows x64：[查看最新版](https://github.com/mM513084743/steam-picker/releases/latest)**。从 GitHub Releases 选择安装版或便携版。

| v0.5.9 下载 | 怎么选 |
| --- | --- |
| [安装版 · Setup.exe](https://github.com/mM513084743/steam-picker/releases/download/v0.5.9/Steam-Picker-0.5.9-win-x64-Setup.exe) | 想通过开始菜单启动，或选择安装目录。 |
| [便携版 · Portable.exe](https://github.com/mM513084743/steam-picker/releases/download/v0.5.9/Steam-Picker-0.5.9-win-x64-Portable.exe) | 不想安装，直接打开 EXE；它不是数据隔离版。 |

两种版本选一个即可。EXE 未签名，Windows 可能提示发布者未验证。请从本仓库的发布页下载，并使用 [SHA256SUMS.txt](https://github.com/mM513084743/steam-picker/releases/download/v0.5.9/SHA256SUMS.txt) 核对下载文件。安装版和便携版均附带[第三方软件声明](THIRD-PARTY-NOTICES.txt)。GitHub 自动附带的 `Source code` 是源码压缩包，不是安装包。

~~~powershell
Get-FileHash -Algorithm SHA256 .\Steam-Picker-0.5.9-win-x64-Setup.exe
~~~

若下载的是便携版，把命令里的 `Setup.exe` 换成 `Portable.exe`，将输出的哈希与校验文件中同名的一行比对。

发布说明中带有「GitHub 构建来源证明」的版本，还可以[核对生成文件的工作流和源码提交](docs/RELEASE.md#verify-provenance)。原有 v0.5.9 下载文件仅提供 SHA-256 校验，后续试打包的证明不适用于它们。

## 快速上手

开发版 v0.6.0 支持[极简模式](docs/MINIMAL_MODE.md)。新用户首次打开时可直接选择。已有游戏库时，点抽卡页右上角的「极简」。输入游戏名或拼音就能查找和启动，也可以点「帮我选」从当前结果中抽一款。点右上角「完整模式」可切回，软件会记住选择。

1. **导入或同步游戏。** 打开「同步与设置」，可直接点击自动检测到的「本机 Steam 账号免登录快启」，或任选「内嵌 Steam 登录（支持家庭库与单人库，后续免弹窗静默刷新）」、「Steam Web API 直连建库」、「导入快照 JSON（或使用浏览器兜底脚本）」。日常买完新游戏点击顶部「一键全量同步」即可一次完成更新。
2. **抽卡并选一款。** 在完整模式的「抽卡」页左右切换卡池，或打开「卡池目录」选择情景。选好筛选条件后，直接点「单抽」「三连」「五连」「十连」。[RC1 之后的开发版](docs/versions/v0.6.0.md#rc1-之后的开发改动)有两种常用模式。「正常」保留开包动画，「快速」直接出结果。点标题旁的「沉浸开包」可按当前张数抽一次，不改变常用模式。也可在「抽卡偏好」自定义 2–10 款。单击卡面锁定或解锁，换批时保留锁定的游戏。悬停或聚焦后点「就玩这款」确认。筛选和抽卡历史按档案保存。v0.5.9 的对应入口为「抽选」「开始抽选」「就玩这个」。
3. **补齐图片（可选）。** 打开「同步与设置 → 游戏图片缓存」，先点「扫描本地图片」，再点「下载缺失图片」。可以复用 Steam 客户端缓存中已有的横图、竖版海报和背景，无需先安装这些游戏。

4. **整理库存与 3D 收藏架。** 在「分组」建立手动或动态分组，或[导入 Steam 收藏夹](STEAM-COLLECTIONS.md)。在收藏架点分组名或按 `S` 浏览组内游戏。单击、滚轮或上下键选游戏，双击或按 `Enter` 查看详情，按 `Esc` 逐层返回。「从本组抽卡」使用整个分组，组内搜索只影响浏览。

### 浏览器导入个人库存

在欢迎页或「同步与设置 → 同步中心」选择「浏览器导入个人库存」。只在自己的浏览器登录 [Steam 商店](https://store.steampowered.com/)，无需内嵌登录、API Key 或脚本。

1. 打开 [Steam 官方数据页](https://store.steampowered.com/dynamicstore/userdata/)，按 Ctrl + S 保存原始 JSON。文件可能含有愿望单等隐私信息，请勿分享。
2. 在[账户明细](https://store.steampowered.com/account/)核对 17 位 SteamID64，在软件中选择或填写账号并选择文件。文件本身无法证明是哪个账号。
3. 预览新增数量，核对账号后确认合并。只导入自有应用编号，可能包含 DLC 和工具。没有时长的应用显示为时长未知。再次导入会保留以前的条目和家庭共享归属，不自动删除已退款应用。
4. 需要游戏名时可勾选联网补全，或稍后在「数据与标签缓存」增量同步。离线期间新条目以 App 编号显示。

## 版本更新

点击左下角版本号可手动检查更新。发现新版本后，点击「前往 GitHub 发布页」查看说明并选择下载。应用不会自动下载安装。

| 版本 | 主要变化 |
| --- | --- |
| [v0.5.9](CHANGELOG.md) | 优化终末地/莱茵生命浅色主题对比度与苹果流体吸顶/吸底栏，新增免费开源与非商用声明（PolyForm Noncommercial 1.0.0）。 |
| [v0.5.8](CHANGELOG.md) | 新增浏览器个人库存导入、手动检查更新，修复家庭共享归属与开包音效。 |
| [v0.5.7](CHANGELOG.md) | 新增独立「分组」页与六主题 3D 光学收藏架；全面升级同步中心（一键全量同步、本机免登录快启、单人库兜底、Web API 直连建库、静默续期与代理容错）；沉浸撕包适配动态张数并修复多项卡面与主题细节。 |
| [v0.5.6](CHANGELOG.md) | 重做抽选首页，支持六套主题。沉浸撕包与普通抽选共用候选池、筛选、锁定和历史。 |
| [v0.5.5](CHANGELOG.md) | 新增游戏详情、评分角标、候选对比、情景推荐、分组抽选、Steam 收藏夹单向同步与竖版海报。 |
| [v0.4.2](https://github.com/mM513084743/steam-picker/releases/tag/v0.4.2) | 优先复用 Steam 客户端已有图片，只下载本机缺失的图片。 |
| [v0.4.1](https://github.com/mM513084743/steam-picker/releases/tag/v0.4.1) | 新增后台图片下载和本地缓存，支持暂停、继续和重试。 |
| [v0.4.0](https://github.com/mM513084743/steam-picker/releases/tag/v0.4.0) | 新增批量加权抽选、单款锁定、换一批、抽选历史和场景筛选，并统一主要页面的界面。 |
| v0.3.2 | 导入已有档案前预览增删；涉及移除时须确认，备份失败则停止更新；重抽显示实际参与抽选的数量。 |

## 本地数据、升级与备份

- 游戏库、中文名、标记和抽选历史默认保存在 `%APPDATA%\steam-picker\data`，图片缓存位于同一应用目录下的 `covers`。安装版和便携版默认使用同一份档案。
- 升级前请退出旧版，建议先复制整个 `data` 目录。首次迁移至 0.4.x 时，应用会在数据库旁创建 `steam-picker.db.before-v040-*.db`；备份失败不会继续迁移。
- v0.5.10 使用库存条件的动态分组在 v0.5.9 中显示为保存时的手动分组。只查看不会丢失规则。如果在旧版编辑并保存该组，再升级时会保留手动修改，需重新设置动态规则。
- 更新已有档案时，应用按档案保留最近一次涉及移除的 `before-removal-档案ID.db` 和最近一次普通更新的 `before-update-档案ID.db`。恢复备份会一并回退所有档案，请先退出应用并备份当前 `data`。
- 导入已有快照可以离线操作；登录和在线同步、下载图片以及从社区来源补全中文名需要联网。清理图片只删除本应用自己的缓存，不会改动 Steam 客户端文件。
- 发布包不附带账号数据。请勿分享或提交含 SteamID 的快照、API 密钥、数据库、登录会话、日志或个人分析资料。
- 登录与 Cookie、API Key、本机读取的文件、联网清单及漏洞报告方式，见 [SECURITY.md](SECURITY.md)（安全与隐私说明）。

## 本地开发

参与开发请先看[项目导航](PROJECT.md)。开发分支使用 `.node-version` 指定的 Node.js 版本，安装后执行 `npm run doctor` 检查环境、`npm run verify` 验证代码。发行文件制作见[发布流程](docs/RELEASE.md)。

使用 Windows、Node.js 和 npm。要构建当前公开下载对应的版本，请在干净的检出中使用 [v0.5.9 发布标签](https://github.com/mM513084743/steam-picker/tree/v0.5.9)。在项目根目录执行：

~~~powershell
npm ci
npm run typecheck
npx vitest run --pool=threads --maxWorkers=2
npm run build
npm start
~~~

构建后可以运行 npm run smoke:picker，使用合成档案检查抽选功能。npm run dist:dir 生成 Windows 目录版，默认输出到 release。
