# C066 · 完整模式与工具箱验收

2027-01-02 · Codex · [Windows v0.7.0 开发版](versions/v0.7.0.md) · 起点 `c04993c`。公开版仍为 [v0.6.1](versions/v0.6.1.md)。这里记录开发源码、合成档案和一次单独授权的公开样本复测。未制作或发布安装包。

## 没玩过的时长上限

在完整模式打开「工具箱 → 库存估值」，点「没玩过 · 仅 0 分钟」。输入 `2.5` 后先看分钟范围和款数，按 Enter 或点「应用」。再点同一处可以恢复默认。按本机档案保存，切换地区无需重设。仅估值使用这一条件，其他页面和抽卡权重沿用原规则。见[估值契约](contracts/prices.md#没玩过的时长上限)和[决策 D32](DECISIONS.md#d32--2027-01-02--steam-史低与跨店价格)。

用五款模拟自有游戏验证，时长分别为 0、149、150、151 分钟和未知。选择「仅没玩过的自有游戏」。

| 操作 | 预期与核验结果 |
|---|---|
| 打开、输入、按 Esc | 默认只有 0 分钟的游戏。输入 2.5 时预览 0 至 149 分钟。取消不改清单。空值、负数、零和精度超限不能作为自定义上限。 |
| 应用 2.5 并确认一次查询 | 清单、系统确认、模拟请求和报价明细只有前两款。主进程拒绝错项、漏项、重复项，确认期间从 149 变为 150 分钟时终止请求。 |
| 改成 3 再改回 2.5 | 先变为四款，两款有价、两款缺价。仍标明上次查询的是低于 2.5 小时。改回后只有原两款。调整时未再请求，明细筛选保留。 |
| 本地文件、切换档案和重载 | 本地文件可重算未玩金额，全部自有合计不变。重载后上限保留，另一档案仍只认 0 分钟。恢复默认再重载，仍只认 0 分钟。原始时长和来源未变。 |

## ITAD 真实样本

仅在隔离的 Windows 档案中，由林在本机输入自有的 IsThereAnyDeal 应用 API Key。只查中国大陆 CNY 的三个公开 AppID，未导入玩家库。没有在仓库、截图或验收记录保留凭据。

第一次跨店查询的编号映射返回 200，报价返回 403，原因未确定。映射接口允许匿名调用。第二次用「仅 Steam 现价与史低」查询，编号映射、Steam 现价和 Steam 史低均返回 200。日期和价格只代表测试时服务方的数据。

| 游戏 | AppID | Steam 现价 | Steam 历史低价 |
|---|---:|---:|---:|
| Half-Life 2 | 220 | ¥7 | ¥3 |
| Terraria | 105600 | ¥21 | ¥18 |
| Dota 2 | 570 | 免费 | 无记录 |

[报价实现](../src/main/pricing.ts)区分 Steam 单店与跨店。自动化另用模拟响应核对店号 61、地区、币种、冲突、过期、史低日期、差额、拒绝访问、限流、取消和缺价。真实试用不代表其他地区、跨店或项目分发均获授权。参见[服务条件](versions/v0.7.0.md#第三方服务和未决项)。

## 工具入口和安全边界

- **存档。** Windows 临时目录下取消不生成 ZIP。确认后核对 ZIP 实际字节、索引、收据和校验值，测试恢复、回滚、取消、释放目录权限与同档案重建。没有使用玩家存档。WSL 不执行 Windows 专用的存档写入。
- **工具箱。** 从左侧进入，返回游戏库保留筛选。保存小队、联机抽选和未保存草稿的离开确认可用。推荐插件三项均仅在点击后请求打开原站，测试拦截跳转。Family Next 和 Game Cheats Manager 指向 GitHub，Steamcommunity 302 指向作者博客，没有安装或运行。未确认 302 的开源许可。
- **AI 助手（实验性）。** 用 MCP SDK 接入本机 stdio，核对 1,024 款、21 页，单款和全库授权、五项可选权限、越权拒绝、撤销、重建、换档和窗口退出。模拟抽选不写历史。四个教程仅复制固定例句。测试拦截剪贴板，拒绝写入时验证弹窗内备用选择和键盘焦点还原。
- **启动。** 无授权、范围外、未安装、取消和过期授权都不提交。仅模拟确认成功时拦截一次指定游戏的 Steam URI。没有真实启动游戏。评价与攻略需外部客户端自己支持联网，未用真实聊天账号测试。详见[助手契约](contracts/assistant.md)。

## 工程记录

Windows x64 与 Ubuntu 24.04 WSLg 各自安装依赖，使用 Node 26.15.0。开发代码至 `9075a10`，两端以 Git 文件树比对 652 个文件和 SHA-256 后执行 `npm run verify`。两端各 77 个测试文件，WSL 823 项通过，Windows 814 项通过、9 项跳过。构建、完整模式、极简、关键抽选和诊断桌面回归全部通过。Windows 跳过 7 项 Linux 安装扫描、1 项 Linux 密钥存储和 1 项存档符号链接测试，均在 WSL 执行。单项复测与整套回归有重叠，不累加。

| 检查 | 结果与限制 |
|---|---|
| 定向测试 | [估值](../tests/valueLab.test.ts)、[接口](../tests/desktopIpc.test.ts)、[来源](../tests/pricing.test.ts)与[概览](../tests/libraryOverview.test.ts)。WSL 共 104 项。另外核对 4.15 小时不含 249 分钟，以及 0.01 小时只包含 0 分钟。 |
| 六套主题 | 1080×680、1280×720、1280×760、1920×1080。Windows 17 个界面状态，WSL 16 个，分别 408 和 384 组布局检查。Windows 多一项存档恢复。1080 宽度抽查的按钮或文字对比度最低 4.64。修正了像素主题「授权客户端」和「应用」原有的 4.26。 |
| 升级与恢复 | `e417b1e` 阶段用 `npm run test:upgrade -- --journal --toolbox` 验证三个旧正式版的合成数据。Windows 另带 `--desktop` 运行 8 轮，重启后核对 9 批记录，无重复。两端运行 `node scripts/lab.mjs restart` 覆盖六个模拟中断点。此轮未测安装器覆盖升级。 |
| 两万款低内存测试 | `2d6160d` 阶段关闭硬件加速，查询末端游戏，再为单款授权并撤销两次。Windows 两次搜索约 80 和 63 毫秒，授权往返约 92 和 109 毫秒。WSL 两次搜索约 79 和 80 毫秒。渲染进程工作集不代表显存。未测独立低配机。 |
| 可重复性 | `4b3e513` 修复图片暂停测试的时序。等四份文件持久化后再模拟重启，避免把尚未提交的下载当成完成。`81838cf` 修复剪贴板受限时在原生对话框外选不中例句的问题，验证焦点返回和临时输入框移除。 |

## 独立复测入口

[交接范围](TEAM_HANDOFF.md#c066-复核范围)中列出三方各自关注点。复核目标为只在库存估值里改变「没玩过」的时长上限，2.5 小时是一个可选示例。在已准备好依赖、提交匹配的独立测试目录执行。代码范围 `c04993c..9075a10`，估值单项 `81838cf..9075a10`。不要使用真实档案、Steam 或 ITAD 凭据。首轮仅需前两条命令，后续只跑受影响的专项。

```sh
git diff --stat 81838cf 9075a10
npm test -- --maxWorkers=2 tests/valueLab.test.ts tests/desktopIpc.test.ts tests/pricing.test.ts tests/libraryOverview.test.ts
npm run build
PICKER_HEADLESS=1 PICKER_OVERVIEW_ONLY=1 PICKER_TOOLS_LAYOUT=1 node scripts/picker-smoke.mjs
PICKER_HEADLESS=1 PICKER_ASSISTANT_LAYOUT=1 npm run test:assistant
```

命令使用 Bash，桌面脚本需要图形会话、Electron 系统库和项目测试依赖，助手另用 [MCP SDK 测试依赖](contracts/assistant.md)。复测前检查当前提交和工作区，勿把只读审查树切到其他提交。核对报告应列运行环境、通过和跳过数量、独立发现及未验证范围。启动请求用模拟并拦截 URI。新增的估值测试见[桌面用例](../scripts/picker-tools.mjs)。

## 参考和取舍

按 [ITAD 接口定义](https://github.com/IsThereAnyDeal/API/blob/master/dist/openapi.yaml)独立实现请求和校验。对照 [Steam Buff 的数据来源](https://github.com/SuCaiJun/Steam_Buff/blob/f572f9e5f7aa5116be4771c222f64d6e6d52daae/store/api/third-party-data.js#L659-L707)和[单店价格实现](https://github.com/SuCaiJun/Steam_Buff/blob/f572f9e5f7aa5116be4771c222f64d6e6d52daae/store/api/providers/isthereanydeal.js#L844-L955)，保留来源和日期，缺少单店记录时不填跨店史低。未引入对方的代码、密钥、代理或依赖。

[搜索建议](https://github.com/SuCaiJun/Steam_Buff/blob/f572f9e5f7aa5116be4771c222f64d6e6d52daae/store/features/search/search-suggestions.js#L718-L789)和[评价筛选](https://github.com/SuCaiJun/Steam_Buff/blob/f572f9e5f7aa5116be4771c222f64d6e6d52daae/store/features/review/review-filter-core.js#L88-L106)另记在[想法池](IDEAS.md)。教程提示区分写评价时和累计的游玩时长，不抓取评价。
