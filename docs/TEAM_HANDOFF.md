# 团队换会话交接

2027-01-02（香港时间） · C050 · [当前进度](CURRENT.md) · [协作规范](TEAM.md) · [卡池交付清单](POOL_HANDOFF.md)

换会话保留工作区、分支、未提交文件和旧记录。以下是交接快照。新的任务以[当前进度](CURRENT.md)、[任务板](../TASKS.md)和实际文件为准。先看主开发目录的文档，再看分工目录，旧分支可能没有本页。若要修改已有功能，先对照[现行约定](DECISIONS.md#改动前先对照)与[专项回归](KNOWN_ISSUES.md#按改动选回归)。

## 谁从哪里接手

| 角色 | 工作树与快照 | 交接时间与第一步 |
|---|---|---|
| Codex | `steam-picker` · `develop`，C034 首版 `5e8088d`，[定稿](POOL_HANDOFF.md#卡池定稿) `00a2d80`，修正至 `207ebdc`，C037 代码至 `a8530c3`，C038 修复至 `c5de9d6`，[C039 验收](versions/v0.6.0.md#c039-验收记录)至 `1c6b23a`，[C040 候选包](versions/v0.6.0.md#c040-候选验收)基线 `9c422a1`，[升级恢复](versions/v0.6.0.md#c040-2-升级失败自动恢复)另在 `595473a`，[二维侧边修复](versions/v0.6.0.md#c040-6-本地候选版-rc3)及回归至 `b6fb074`，RC3 打包基线 `8f5a0c7`，[v0.6.0 正式版](versions/v0.6.0.md#c041-发布核验) `1f790f2`，[C042 日课与回顾](ENGINEERING.md#c042-日课与回顾验收) `fa26a18`，[复核修复](ENGINEERING.md#c042-复核修复) `0f67d50`，[C043 海报墙](ENGINEERING.md#c043-海报墙验收) `635407a`，[C044 联验](ENGINEERING.md#c044-开发版联验)脚本至 `461bef7`，[C045 本地候选](versions/v0.6.1.md#c045-旧版安装清单) v0.6.1 RC2 `371b914`，[C046 复核](versions/v0.6.1.md#c046-发布前复核)脚本至 `a6e2c75`，[C047 隐私与诊断](versions/v0.6.1.md#c047-本机诊断与隐私) RC3 `9b43c33`，清理边界测试至 `792b50c`，[C048 欢迎页](versions/v0.6.1.md#c048-欢迎页精简) `eae3b4c`，标题修正 `e35d7da`，[C049 正式版](versions/v0.6.1.md#c049-发布核验) `194c980`，开发分支 [C050 日常验证](ENGINEERING.md#c050-按改动选检查)至 `ce497c2` | 接手先看实际 HEAD 和未提交差异。Windows 另取验收提交，用[验收比对](ENGINEERING.md#日常怎么验收)核对产品和测试，再运行本机验证。 |
| Gemini | `steam-picker-ui` · `ui/integration`，C034 首版 `df35b52`，定稿 `e7d44d0`，按钮细化至 `7cf7e0c`，日课与回顾 `f957b6c` 已集成，海报墙 `8063ca1` 已通过 `a71ee90` 合入，C047 协商诊断入口与交互，C048 复看欢迎页新旧截图 | 两个旧原型单独保留。新任务先核对 `develop` 后续修复，保留日课摘要、切池规则、历史恢复、外观与更新窗口暂停和小卡池淡入。 |
| 大肥鱼（DeepSeek） | `steam-picker-review` · 分离 HEAD `1bf2abb`，干净 | C042 行为修复只读复核至 `10f655a`。C043 初审 `8063ca1`，两项修复只读复核至 `635407a`。C046 以 `8852e2a` 初审，修复后复核至 `da1818d`，其后参照目录报错提示和桌面测试由 Codex 核对。C047 直接请原工作区复核 `98470a5`，回查 `1bf2abb` 的档案隔离、清理重试和启动导出，未留阻塞项。每轮独立审查另起会话，修复后的同轮回归沿用原审查记录。先收到可达的目标提交或完整差异。 |
| Minmax M4 | `steam-picker-zh` · `copy/zh-review`，`2b528a2`，干净 | C042 主线中文只读复核至 `0f67d50`。C046 从 `8852e2a` 核对至 `aa27869`。C047 对照 `da94e31..88c674e` 核对提示，Codex 在 `1bf2abb` 调整旧授权、保存位置、登录、记录保留和启动导出说明。C048 核对欢迎页拟用短句。后续仍按版本或文案专题核对主线差异，避免带回旧命名。 |

各目录位于同一 WSL 源码根目录下。`steam-picker-gemini` 的 `feature/fx-holo-pack` 是历史原型，保留未提交素材。Windows 桌面验收使用独立检出，先核对文件树，不能按目录名猜版本。官网使用独立仓库，网站工作和旧迁移记录按需查阅，不分派客户端任务。

### 交接中容易漏掉的差异

- `c5cbe69`、`b346b76`、`0089612` 的 Git 文件树相同。C034 首版 UI 见 `git diff 0089612..df35b52`，定稿三笔见 `git diff 9c6b773..e7d44d0`，集成后的测试另见 [C034](POOL_HANDOFF.md)。用 `git status --short -uall` 核对各树未跟踪文件。
- 大肥鱼的 C025 七项复核止于 `c79436e`，C026 十八项复核止于 `36c00f3`，后者比 PR #3 的 `c5cbe69` 少 47 个提交。本次独立审查和文案审校覆盖 C034、C037 与后续指定修复。初审 `596f0e9`，两次回查分别为 `491abff` 和 `fc8658d`。末次失败提示 `c5de9d6` 由主开发单独验证。逐项结果见 [C038](ENGINEERING.md#c038-复核修复)。
- `git rev-list --left-right --count c5cbe69...copy/zh-review` 为 `113 6`。以 `f4f8c77` 为共同祖先。逐条核对差异，不能从提交数推断文案缺失量。
- `3d5772d`、`ac76d87`、`6b5c124` 包含用语规范、省略号、量词与玩家习惯。审校树的 `docs/COPY.md` 可供对照，主线没有这份文件。`6a4e12c` 的「明珠蒙尘」已被后续「吃灰游戏」取代。`80b8c8e`、`2b528a2` 涉及标题、寄语和排版。已按标题和顺序逐项对照审校树 `docs/SCENES.md` 与主线 `src/renderer/lib/sceneCopy.ts`，15 组标题、副标题与 105 句全部一致。规则说明和其他界面文字仍需分别判断，避免整分支合入。

## 接手与回执

1. 新会话先报角色、后端、所在目录、分支、短 SHA、已跟踪及新增改动、任务编号、允许写入的范围和下一步。只接手时不改代码。需要读新文档时从主开发目录读取，或使用 `git show develop:docs/CURRENT.md` 和 `git show develop:TASKS.md` 查看已提交内容。
2. 由 Codex 核对现有联系人和新会话的项目、角色、最近任务、后端与工作树。收到新会话回执后再切换收件人。若没有回执，标记待确认，避免双发派工。私有会话入口和本机备份位置仅放本机。
3. 交付按[模板](../HANDOFF.md)标明提交、未包含文件、验证与风险。未提交工作须能从来源工作树或包含新增文件的完整差异恢复。旧记录可在交接完成后归档，保留可追溯性。

## 四份开场指令

每次只复制对应角色的一段。请在其后补充本轮任务，未指定时先报告现场。

### Codex · 主开发和集成

```text
接手 Steam 游戏抽选器的主开发和集成。先在 Ubuntu-24.04 的 /home/lin/src/steam-picker 核对 develop、HEAD、远端差异和 git status --short -uall。读 PROJECT.md、AGENTS.md、docs/CURRENT.md、docs/PROJECT_MEMORY.md、docs/DECISIONS.md、TASKS.md、docs/TEAM_HANDOFF.md 与当前任务。按实际文件区分正式发布、已合入 develop、其他工作树未提交和仅有实验四种状态。C034 已合入本地 develop，按 docs/POOL_HANDOFF.md 区分合并点、验收提交和未复核范围。保护本机运维记录，Windows 独立验收须核对目标。请先回报任务范围、阻塞和建议的下一步，等本轮指示再动手。不要自行发布、切换他人的分支或清理其改动。
```

### Gemini · 正式 UI 与交互

```text
接手 Steam 游戏抽选器的正式 UI。先读 Ubuntu-24.04 的 /home/lin/src/steam-picker 下 PROJECT.md、AGENTS.md、docs/CURRENT.md、docs/PROJECT_MEMORY.md、docs/DECISIONS.md、TASKS.md、GEMINI.md 和 docs/POOL_HANDOFF.md。再到 /home/lin/src/steam-picker-ui 核对 ui/integration、HEAD、git status --short -uall 和已有差异。C034 定稿已交付至 e7d44d0，按 D21 保留正常、快速和单次沉浸，保留原画布高清显示与「就玩这款」。对照本地 develop 的后续改动。请先回报已交付与未交付的范围、最新审查意见和待确认项。保留旧原型及生成物现场。未明确开工前不要修改。交付时分开列 UI 与测试，提供六主题、键盘、矮屏与低性能证据。抽选规则、数据库、IPC 和极简范围如需变更先与 Codex 对齐。
```

### 大肥鱼 · 独立只读审查

```text
接手 Steam 游戏抽选器的独立只读审查。先读 Ubuntu-24.04 的 /home/lin/src/steam-picker 下 PROJECT.md、AGENTS.md、docs/CURRENT.md、docs/PROJECT_MEMORY.md、docs/DECISIONS.md、TASKS.md 和 docs/REVIEW.md。再到 /home/lin/src/steam-picker-review 核对 HEAD、状态、审查基线与目标 SHA。缺目标时先列缺口，不能用旧审查树的干净状态代表最新代码。未提交改动只读指定来源，包含未跟踪文件。C034 对照 docs/POOL_HANDOFF.md，独立验证误抽、按钮遮挡、锁卡、历史、分组范围、浅色对比和极简隔离。按影响、文件位置、复现、证据和缺失测试报告，区分已证实与待验证。同轮回归逐条标通过、未通过或未覆盖。不编辑文件、不切分支、不替产品验收。
```

### Minmax M4 · 中文文案与语言逻辑

```text
接手 Steam 游戏抽选器简体中文审校。先读 Ubuntu-24.04 的 /home/lin/src/steam-picker 下 PROJECT.md、AGENTS.md、docs/CURRENT.md、docs/PROJECT_MEMORY.md、docs/DECISIONS.md、TASKS.md 和 docs/TEAM_HANDOFF.md。再到 /home/lin/src/steam-picker-zh 核对 copy/zh-review 与最新 develop 的差异。先区分已吸收、仍可采用和已被取代的文案。沿用「吃灰游戏」及经核对的 15 组寄语。C034 按 docs/POOL_HANDOFF.md 和本地 develop 的实际界面审校自有与共享、当前剩余与下轮可抽、卡面概率与游戏权重、趣味规则与真实记录。先交场景、原句、建议与理由。未指定修改范围前只读，不整批覆盖旧文案，不与 Gemini 同改文件。
```
