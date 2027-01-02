# 任务板

[当前进度](docs/CURRENT.md) · [分支与分工](docs/TEAM_HANDOFF.md#谁从哪里接手) · [历史任务](docs/TASK_HISTORY.md) · [路线图](ROADMAP.md) · [交接模板](HANDOFF.md)

## 当前状态

最新正式版为 [v0.6.1 · C049](docs/versions/v0.6.1.md#c049-发布核验)。[C054–C060](docs/ENGINEERING.md#c054-至-c060-集成验收) 已通过 [PR #9](https://github.com/mM513084743/steam-picker/pull/9) 合入 `develop` 的 `c3cca22`。C061、[C062](docs/SECURITY_REVIEW_C062.md)、[C034 卡池后续](docs/POOL_HANDOFF.md#开发版五连与换卡池) 和 [C063 大库复测](docs/PERFORMANCE_C063.md) 通过 [C064 同步请求](https://github.com/mM513084743/steam-picker/pulls?q=is%3Apr+base%3Adevelop+head%3Async%2Fc064-develop) 同步到 `develop`，尚未发布。Steam Deck 暂缓。

| 编号 | 负责人 | 范围 | 验收条件 | 状态 |
|---|---|---|---|---|
| [C064 同步开发分支](docs/TEAM_HANDOFF.md#分支与基线) | Codex、大肥鱼 | GitHub `develop`、审查与交接 | 保留原 20 笔提交，Windows 必需检查通过后以合并提交同步，核对文件树与祖先关系 | [提交范围](https://github.com/mM513084743/steam-picker/compare/c3cca22...be16ff7)覆盖 C061、C062、C034 后续和 C063。独立复核与 183 项定向回归见交接。合并和检查结果见 [C064 同步请求](https://github.com/mM513084743/steam-picker/pulls?q=is%3Apr+base%3Adevelop+head%3Async%2Fc064-develop) |
| C063 大型游戏库与低配复测 | Codex | 数据库、抽卡页、游戏库、存档、验收脚本 | 同脚本对照万款和两万款库，核验权限、排序、显存与降级 | [双端与离线沙盒记录](docs/PERFORMANCE_C063.md)。开发代码至 `ed8ccfb`，脚本至 `cd6ff78`。保留 3D 间歇告警，独立低配实机待补 |
| C034 卡池后续 | Gemini、Codex | 完整模式海报、结果页、桌面回归 | 五连位于最右侧，换池入口在卡牌下方居中，像素皮肤适配低性能模式 | [林确认的定稿与双端验收](docs/POOL_HANDOFF.md#开发版五连与换卡池)。合入 `fb9e1c5`，修复与验证至 `a405b10`。极简、抽选规则与数据不变 |
| C062 安全与隐私专项复核 | Codex、大肥鱼、Minmax M4 | 主进程、预加载、完整模式、测试与说明 | 旧确认失效，授权撤销能停止请求，导出与诊断不多带资料 | [开发版复核报告](docs/SECURITY_REVIEW_C062.md)至 `70e603f`。验证存档恢复与回滚、联机清单、Steam 与报价密钥、助手连接和失败提示。使用合成资料 |
| C061 完整模式体验打磨 | Codex、Gemini、Minmax M4、大肥鱼 | 游戏库、工具箱、回归测试 | 易找入口、明确当前操作，危险操作可辨认及取消，跨页保护草稿 | [双端验收](docs/ENGINEERING.md#c061-完整模式体验验收)至 `3b691b8`。覆盖六主题、四档尺寸、键盘导航、存档恢复与回滚、报价地区隔离和联机草稿 |
| C060 本地只读助手 | Codex | 本机服务、授权界面、文档 | 默认关闭，按档案和客户端授权，实测查询、撤销和越权拒绝 | [本机只读助手](docs/contracts/assistant.md)已在 Windows 和 Linux 的开发模式与解压包中通过 SDK 实连。已测 1,024 款分页、权限、撤销、同档案重建、换档、退出和试抽不写入 |
| C059 Linux 桌面 | Codex | 启动、路径、打包、冒烟 | 普通桌面构建与隔离运行，明确未测项，不含 Steam Deck | [Linux x64 开发包](docs/LINUX_DESKTOP.md)在 WSLg 通过完整回归、解压、许可文件、沙盒、重启和旧档案演练。存档写入暂停，独立 Linux 实机待补 |
| C058 联机抽选 | Codex | 清单、交集、抽选界面 | 仅分享自选数据，多人交集、条件筛选、回到小队 | [已接入离线清单和小队抽选](docs/contracts/party.md)。双端通过交集、跨档案隔离、普通与沉浸抽选返回及小队备份往返。未用真实好友数据 |
| C057 库存估值 | Codex | 价格来源、统计、界面 | 区分现价和历史低价、地区和自有样本覆盖，缺价不作零 | [已接入估值](docs/contracts/prices.md)。双端各 46 项专项和桌面通过。Steam 公开样本四区 12 项，IsThereAnyDeal 使用模拟响应 |
| C056 本地存档 | Codex | 文件操作、预览与恢复、界面 | 限定目录、按游戏归档、预览、校验、回滚和故障测试 | [已接入本机备份](docs/contracts/storage.md#本机备份与恢复)。复核后补测中断、空间和授权。WSL 102 项，Windows 101 项通过、1 项按平台跳过，双端 6 个中断点及桌面通过。仅用合成数据 |
| C055 Steam 云存档 | Codex | 商店资料、游戏库和抽选 | 区分支持、确认无和未知，独立说明同步状态 | 89 项专项与 WSL 桌面筛选、标记和撤销通过，见[云存档](docs/contracts/storage.md#云存档标记) |
| C054 探索报告 | Codex | src/、tests/、scripts/ | 按分组查看游玩、抽选和标签，进入列表或按范围抽卡 | WSL 62 项专项与六主题桌面验证通过，见[统计口径](docs/contracts/activity.md#探索报告) |
| [C053 同步开发分支](docs/TEAM_HANDOFF.md#分支与基线) | Codex | GitHub `develop`、验证脚本、工作流与交接文档 | 通过 PR 保留 C049–C052 的 11 笔提交，核对 Windows 检查、两端提交和本地改动 | [PR #8](https://github.com/mM513084743/steam-picker/pull/8) Windows 检查通过，已合入 `c8419dc` 并核对两端一致 |
| [C052 升级验收脚本](docs/ENGINEERING.md#c052-升级与恢复验收) | Codex | scripts/、tests/ 与发布手册 | 支持 v0.6.1 正式旧包，保留旧版保护，在沙盒验证升级和恢复 | `d9f3447` 双端专项与 WSL 全量检查通过。7 个离线沙盒通过，测试包仅供演练 |
| [C051 工程文档与分支整理](docs/TEAM_HANDOFF.md#分支与基线) | Codex | 项目导航、任务档案、协作文档、WSL 本地分支 | 区分正式版和开发版，旧任务与未决项可追溯，核实各工作树和分支边界 | WSL 本地 `main` 快进至 `194c980`。原有 54 条任务记录与 29 项路线图待办已核对。WSL 全量验证通过，含 686 项测试及桌面回归。本轮未重测 Windows 安装包 |
| [C050 日常测试提速](docs/ENGINEERING.md#c050-按改动选检查) | Codex | package.json、scripts/、tests/、验证说明 | 按实际差异选测试，同一轮只构建一次，保留完整验证与发版流程 | `ce497c2` 已在双端验证。文档、单测和欢迎页分流通过，未知改动回到完整验证，见[实测](docs/ENGINEERING.md#c050-双端实测) |

## 待跟进

| 项目 | 何时继续 | 核对范围 |
|---|---|---|
| 独立低配 Windows 实机 | 有合适设备时 | [显存及降级](docs/KNOWN_ISSUES.md#已知限制)。关注固定「莱茵」「像素」「暮色」和连续开关 3D 卡盒，沿用 192 MiB 告警线。现有低内存模式与沙盒结果分别记录 |
| 下载复验 | 夸克客户端可用时 | 两份 EXE 从备用入口下载后逐项对照[正式版摘要](docs/versions/v0.6.1.md#正式附件)。[W7](docs/WEBSITE.md#w7-github-更新公告) 已核验分享范围和下载的清单 |
| C040-1 安装缺件 | 原机再次出现时 | 按[取证步骤](docs/RELEASE.md#安装缺件时保留证据)记录失败操作。旧 RC1 已停用，恢复保护已发布，偶发缺件原因仍未确认 |
| C045 关窗等待超时 | 万款库复现时 | [记录](docs/KNOWN_ISSUES.md#c045--windows-万款库关窗后一次等待超时待观察)窗口关闭、应用与启动进程退出时间及返回码，保留原超时断言 |
| 下一次安装升级检查 | 新的候选包与正式附件就绪时 | 按[发布手册](docs/RELEASE.md#在新沙盒复测恢复)从 v0.6.1 正式版复验升级和恢复，并用隔离档案核对启动与数据 |

## 历史交付

[按编号查 C001–C049](docs/TASK_HISTORY.md)，包含官网、原型、候选包、独立审查与正式版的对应关系。新增任务写清编号、负责人、目录和验收条件。未排期需求保留在[路线图](ROADMAP.md)。

## 文档维护记录

| 编号 | 负责人 | 范围 | 验收条件 | 状态 |
|---|---|---|---|---|
| C016 工程工作流 | Codex | 工作树、scripts/、GitHub 与协作文档 | 备份与版本统一、Windows 验证、打包校验和手动草稿、接口与审查交接 | 已实现，运行结果以 Actions 和仓库保护设置为准 |
| C015 项目文档与长期记忆 | Codex | 根目录协作文档、docs/ | 新对话能定位真实版本、任务、决策与未决事项，旧待办不丢失，内部链接有效，仅改 Markdown | 已完成 |
