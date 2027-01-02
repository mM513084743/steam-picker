# 团队换会话交接

2027-01-02（香港时间） · C066 完整模式验收 · [当前进度](CURRENT.md) · [任务板](../TASKS.md) · [协作规范](TEAM.md) · [四份开场指令](#四份开场指令)

先读主开发树的文档，再核对实际工作树。以下是整理时的快照。后续提交查 Git，功能是否发布查[版本档案](versions/README.md)，旧任务查[历史记录](TASK_HISTORY.md)。只交接时保留原分支和未提交工作。

## C066 复核范围

首轮基线 `c04993c..9075a10`。[四组 DeepSeek 专项复测](ACCEPTANCE_C066.md#deepseek-并行复测)已完成，修复至 `c0e2614`。[MCP 提案](ACCEPTANCE_C066.md#助手高级操作)增量从 `3f7280d` 开始，代码 `2c9bb8c`，补测 `8568def`。视觉、中文与安全复核已完成，见 [多人复核记录](ACCEPTANCE_C066.md#2027-01-03--多人复核与修复)。统一使用模拟游戏库，勿传真实密钥、助手配置、存档或账号。沿用各自工作树，先核对当前提交。

- **Gemini**　核对完整模式侧栏、推荐插件、AI 单款授权与教程、估值时长弹窗。重点看 1080×680 与 1280×760 的六套主题、焦点返回和危险操作区分。以双端实测截图为参照。
- **Minmax M4**　逐项核对单款与全库、授予与复制、逐次启动确认、外部搜索、Steam 单店与跨店、低于与等于、缺价与免费。保留发送清单和密码提示。
- **大肥鱼**　只读复核 `src/main/assistant`、`src/main/priceIpc.ts`、`src/core/value.ts` 及桌面测试。着重检查确认前后权限变更、安装和路径约束、撤销、过期、密钥清理、重算旧范围和禁止自动联网。报告命中位置、复现和遗漏用例。

## 谁从哪里接手

| 角色 | WSL 工作树与分支 | 已交付范围与下一步 |
|---|---|---|
| Codex | `steam-picker` · `develop` | [C049 正式版](versions/v0.6.1.md#c049-发布核验) 为 `194c980`。[C050 测试入口](ENGINEERING.md#c050-按改动选检查)至 `ce497c2`。C051 整理至 `6be849d`。[C052 升级验收](ENGINEERING.md#c052-升级与恢复验收)脚本至 `d9f3447`，演练用测试包不作为发布附件。[C054–C060 本地集成](ENGINEERING.md#c054-至-c060-集成验收)验收代码为 `4551bd2`。[C061 完整模式体验](ENGINEERING.md#c061-完整模式体验验收)验收至 `3b691b8`。[C062 安全与隐私](SECURITY_REVIEW_C062.md)验收至 `70e603f`。[C063 大库复测](PERFORMANCE_C063.md)脚本至 `cd6ff78`。先看最新 HEAD，保留原有本机文档差异。 |
| Gemini | `steam-picker-ui` · `ui/integration` | 海报墙 `8063ca1` 已合入 `a71ee90`，主线修复至 `635407a`。C061 提供交互方案并复看 Windows 截图。[卡池后续](POOL_HANDOFF.md#开发版五连与换卡池) `d51c725` 已合入，主线修复至 `a405b10`。保留两份未跟踪旧原型，先对照主线后来改动，再确定新任务基线。 |
| 大肥鱼（DeepSeek） | `steam-picker-review` · 分离 HEAD `be16ff7` | [C061](ENGINEERING.md#c061-完整模式体验验收)四项已回查。[C062](SECURITY_REVIEW_C062.md)初审 `4b04e5a`，在 `70e603f` 回查确认两项均已解决。C064 独立复核范围见下方分支记录。审查前比对指定提交，未提交工作到指定来源工作树只读核对。 |
| Minmax M4 | `steam-picker-zh` · `copy/zh-review` | `2b528a2`，目录干净。保留六笔独有提交。C061 对照工具界面与小队确认框审校。C062 按四组失败场景审校提示，修订纳入主线。新审校对照实际主线页面，分别确认已采用、可采用与已取代的用语。 |

## 分支与基线

- **正式版**　WSL 本地 `main` 原为 `df1bd8d`，无独有提交、无工作树占用。本次快进至 `194c980` 并跟踪 `origin/main`。该提交与标签 `v0.6.1` 一致。今后核对某次发布用对应标签和公开附件。
- **开发版**　C053 通过 [PR #8](https://github.com/mM513084743/steam-picker/pull/8) 合入 `c8419dc`。Windows 检查通过，两端 `develop` 当时已对齐。完整保留 `5392630..780c742` 的 11 笔提交，另附本次交接。范围覆盖 C049 验证修正、C050 日常测试、C051 整理和 C052 升级验收。已核对提交祖先与合入前后的文件树。
- **C054–C060 同步**　[PR #9](https://github.com/mM513084743/steam-picker/pull/9) 仅面向 `develop`，保留 [`c8419dc..95ad73c` 的 13 笔提交](https://github.com/mM513084743/steam-picker/compare/c8419dc...95ad73c)，另附交接说明及 Windows 临时目录回归测试。验收代码为 `4551bd2`，两端的[实测与限制](ENGINEERING.md#c054-至-c060-集成验收)见 `95ad73c`。已合入 `c3cca22`，Windows 检查记录见该请求。`main`、正式标签和官网不变。Steam Deck 按林的要求暂缓。各工作树仍需分别核对本地差异。
- **C061**　从 `c3cca22` 开始，在 `develop` 本地完成[体验验收](ENGINEERING.md#c061-完整模式体验验收)，代码到 `3b691b8`。该阶段仅本地开发，后续随 C064 同步。恢复、估值和联机草稿行为见 [D28](DECISIONS.md#d28--2027-01-02--完整模式的探索和工具箱)。
- **C062**　从 `2f26486` 开始，开发代码验收到 `70e603f`。见[安全与隐私复核](SECURITY_REVIEW_C062.md)。跨端验收逐一比对 640 个受版本控制的文件。窗口与档案授权、助手、密钥和清单有新增回归，主进程、预加载和页面要一起更新。正式版、官网与 Steam Deck 安排不变。
- **C034 卡池后续**　主线以 C062 的 `c894c09` 为起点，合入 `fb9e1c5`，保留双方对桌面脚本的修改。按 [D29](DECISIONS.md#d29--2027-01-02--五连与换卡池) 验收至 `a405b10`。新改动先对照主线的像素低性能样式、状态提示与桌面脚本，避免从旧 UI 提交覆盖。
- **C063**　从 `8923807` 起，`ff26333` 缩小详情、存档和历史的查询范围，`ed8ccfb` 优化列表。`8b4b962` 增加大库和固定主题显存专项，`cd6ff78` 复用离屏截图恢复。两端逐文件核对 642 项。见[性能记录](PERFORMANCE_C063.md)，继续保留 192 MiB 告警线。独立低配机待补。
- **C064 开发分支同步**　[PR #10](https://github.com/mM513084743/steam-picker/pull/10) 以 `c3cca22` 为基线，保留 [C061 至 C063 含卡池后续的 20 笔提交](https://github.com/mM513084743/steam-picker/compare/c3cca22...be16ff7)。本机未提交的文档差异不在范围内。`main`、v0.6.1 与官网不变。[Windows 检查](https://github.com/mM513084743/steam-picker/actions/runs/53265844303/job/164955022255)通过后合入 `7a52f4e`。已逐笔核实原 20 笔提交都在合并历史内，合并树与 PR 末端 `60a0aac` 一致。
  - 大肥鱼静态复核了 `c3cca22..be16ff7`，未发现阻断或重要问题。指出[存档契约](contracts/storage.md#边界和检查)仍称每次确认加载全库。已对照 `ff26333` 和[存档测试](../tests/saveLocal.test.ts)改为仅查已授权目录涉及的游戏及本次指定的游戏。
  - WSL 重跑本次改动涉及的 7 个测试文件，183 项通过。`cd6ff78` 之后仅修改文档。双端完整回归和实机限制见 [C063](PERFORMANCE_C063.md)。GitHub 的 Windows 合并检查见 PR。
- **C065 发布准备**　从 `7a52f4e` 起，`300d213` 启用 0.7.0 开发版号，补入依赖许可检查和 v0.6.1 双档案备份往返。新增 [v0.7.0 记录](versions/v0.7.0.md)。复核以实际检出为准。旧 0.6.1 开发包和正式版均不能代替本次源码。公开下载、标签和官网未变，联网报价的适用范围见[第三方服务](versions/v0.7.0.md#第三方服务和未决项)。
- **C066 开发验收**　以 `c04993c` 为起点，代码和测试至 `c0e2614`。新增左侧工具箱和 AI 助手、Steam 单店估值、未玩上限及回归测试，参见[综合验收](ACCEPTANCE_C066.md)与[决策 D30–D32](DECISIONS.md#d30--2027-01-02--工具箱独立入口)。公开版和远端未变。核对实际检出后再接手，勿覆盖本机文档差异。
- **历史基线**　C051 整理时，`origin/develop` 的 `5392630` 和 `main` 的 `194c980` 文件树相同。三笔仅在 `main` 上的历史合并不代表开发分支漏了功能。
- **协作工作树**　`ui/integration` 的提交已被主线包含，未跟踪文件仍只在原树。`steam-picker-gemini` 的 `feature/fx-holo-pack` 是历史原型，含未提交素材。两者分开保存。`copy/zh-review` 与主线有分叉，逐项核对，避免整分支覆盖。
- **保留的历史分支**　`archive/name-probe-20261227`、`ci/windows-build-provenance`、`release/v0.5.5` 的最新提交均已在开发和正式历史内。`local/c027-integration` 的 `9c1033e`、`9bdecf6` 是本地试合并和说明，保留供追溯。正式构建来源见 [C027](RELEASE.md#verify-provenance) 与 [C049](versions/v0.6.1.md#c049-发布核验)。
- **Windows 与官网**　Windows 是独立检出。`steam-picker-v040` 仍停在 `634504b` 并有本地改动。C050 实测使用独立验收检出 `ce497c2`。C060 使用 `4551bd2` 的 Git 归档和独立 Windows 依赖，比对 635 个源文件及成包后的 136 个文件。C061 逐一比对 638 个受版本控制的文件，在独立 Windows 目录运行开发版。任务开始先[比对两端](ENGINEERING.md#日常怎么验收)。[官网](WEBSITE.md)独立提交与部署。

在 WSL 主开发树查看下列信息。`origin/*` 是本机缓存，需与 GitHub 现场比较时先运行 `git fetch origin`。左右计数分别属于左、右两端。最后一条只检查当前目录，其他工作树分别运行。

```sh
git worktree list
git branch -vv
git rev-list --left-right --count origin/develop...develop
git rev-list --left-right --count main...develop
git diff --stat main develop
git status --short -uall
```

### 交接中容易漏掉的差异

- [C034 卡池](POOL_HANDOFF.md) 的 UI 首版见 `0089612..df35b52`，定稿见 `9c6b773..e7d44d0`，v0.6.0 四档调整至 `7cf7e0c`。开发版次序与切池位置按 [D29](DECISIONS.md#d29--2027-01-02--五连与换卡池)。`c5cbe69`、`b346b76`、`0089612` 的 Git 文件树相同。日课 `f957b6c` 与海报墙 `8063ca1` 另经主线集成和复核。
- 大肥鱼的 C025、C026 复核分别止于 `c79436e`、`36c00f3`。[C038](ENGINEERING.md#c038-复核修复) 初审 `596f0e9`，回查 `491abff`、`fc8658d`。C042 回查至 `10f655a`，C043 至 `635407a`。C046 从 `8852e2a` 至 `da1818d`，C047 从 `98470a5` 至 `1bf2abb`。C054–C060 的审查和验收范围见[工程记录](ENGINEERING.md#c054-至-c060-集成验收)。中文审校的后一轮针对 `1dcc245`，主开发自测单列，不能扩大独立审查范围。
- Minmax M4 的 C042 复核至 `0f67d50`，C046 至 `aa27869`，C047 对照 `da94e31..88c674e`。后续措辞修正见 `1bf2abb`。C048 由 Minmax M4 核对欢迎页短句，Gemini 复看新旧截图。
- 中文审校树与 `develop` 的共同祖先是 `f4f8c77`。`3d5772d`、`ac76d87`、`6b5c124` 包含用语规范、省略号、量词与玩家习惯。审校树的 `docs/COPY.md` 可供对照，主线没有这份文件。`6a4e12c` 的「明珠蒙尘」已被后续「吃灰游戏」取代。`80b8c8e`、`2b528a2` 涉及标题、寄语和排版。已按标题和顺序逐项对照审校树 `docs/SCENES.md` 与主线 `src/renderer/lib/sceneCopy.ts`，15 组标题、副标题与 105 句全部一致。规则说明和其他界面文字仍需分别判断，避免整分支合入。

## 接手与回执

1. 新会话先报角色、后端、所在目录、分支、短 SHA、已跟踪及新增改动、任务编号、允许写入的范围和下一步。只接手时不改代码。需要读新文档时从主开发目录读取，或使用 `git show develop:docs/CURRENT.md` 和 `git show develop:TASKS.md` 查看已提交内容。
2. 由 Codex 核对现有联系人和新会话的项目、角色、最近任务、后端与工作树。收到新会话回执后再切换收件人。若没有回执，标记待确认，避免双发派工。私有会话入口和本机备份位置仅放本机。
3. 交付按[模板](../HANDOFF.md)标明提交、未包含文件、验证与风险。未提交工作须能从来源工作树或包含新增文件的完整差异恢复。旧记录可在交接完成后归档，保留可追溯性。

## 四份开场指令

每次只复制对应角色的一段。请在其后补充本轮任务，未指定时先报告现场。

### Codex · 主开发和集成

```text
接手 Steam 游戏抽选器的主开发和集成。先在 Ubuntu-24.04 的 /home/lin/src/steam-picker 核对 develop、HEAD、远端差异和 git status --short -uall。读 PROJECT.md、AGENTS.md、docs/CURRENT.md、docs/PROJECT_MEMORY.md、docs/DECISIONS.md、TASKS.md、docs/TEAM_HANDOFF.md 与当前任务。按实际文件区分正式发布、已合入 develop、其他工作树未提交和仅有实验四种状态。按 docs/TEAM_HANDOFF.md 区分正式版、开发分支和实际验收提交。保护本机运维记录，Windows 独立验收须核对目标。请先回报任务范围、阻塞和建议的下一步，等本轮指示再动手。不要自行发布、切换他人的分支或清理其改动。
```

### Gemini · 正式 UI 与交互

```text
接手 Steam 游戏抽选器的正式 UI。先读 Ubuntu-24.04 的 /home/lin/src/steam-picker 下 PROJECT.md、AGENTS.md、docs/CURRENT.md、docs/PROJECT_MEMORY.md、docs/DECISIONS.md、TASKS.md、GEMINI.md 和 docs/POOL_HANDOFF.md。再到 /home/lin/src/steam-picker-ui 核对 ui/integration、HEAD、git status --short -uall 和已有差异。涉及卡池时对照 D21、D24、D25，保留正常、快速、单次沉浸和「就玩这款」。先看本地 develop 在最近一次 UI 交付后的修复。请先回报已交付与未交付的范围、最新审查意见和待确认项。保留旧原型及生成物现场。未明确开工前不要修改。交付时分开列 UI 与测试，提供六主题、键盘、矮屏与低性能证据。抽选规则、数据库、IPC 和极简范围如需变更先与 Codex 对齐。
```

### 大肥鱼 · 独立只读审查

```text
接手 Steam 游戏抽选器的独立只读审查。先读 Ubuntu-24.04 的 /home/lin/src/steam-picker 下 PROJECT.md、AGENTS.md、docs/CURRENT.md、docs/PROJECT_MEMORY.md、docs/DECISIONS.md、TASKS.md 和 docs/REVIEW.md。再到 /home/lin/src/steam-picker-review 核对 HEAD、状态、审查基线与目标 SHA。缺目标时先列缺口，不能用旧审查树的干净状态代表最新代码。未提交改动只读指定来源，包含未跟踪文件。按本次差异选择 docs/KNOWN_ISSUES.md 中的回归项，卡池工作另查 docs/POOL_HANDOFF.md。按影响、文件位置、复现、证据和缺失测试报告，区分已证实与待验证。同轮回归逐条标通过、未通过或未覆盖。不编辑文件、不切分支、不替产品验收。
```

### Minmax M4 · 中文文案与语言逻辑

```text
接手 Steam 游戏抽选器简体中文审校。先读 Ubuntu-24.04 的 /home/lin/src/steam-picker 下 PROJECT.md、AGENTS.md、docs/CURRENT.md、docs/PROJECT_MEMORY.md、docs/DECISIONS.md、TASKS.md 和 docs/TEAM_HANDOFF.md。再到 /home/lin/src/steam-picker-zh 核对 copy/zh-review 与最新 develop 的差异。先区分已吸收、仍可采用和已被取代的文案。沿用「吃灰游戏」及经核对的 15 组寄语。按本地 develop 的实际界面和当前任务审校。注意自有与共享、当前剩余与下轮可抽、卡面概率与游戏权重、趣味规则与真实记录。先交场景、原句、建议与理由。未指定修改范围前只读，不整批覆盖旧文案，不与 Gemini 同改文件。
```
