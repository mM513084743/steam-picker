# Steam 游戏抽选器 · 项目导航

一款本地优先的 Windows 桌面应用，帮助玩家整理大型 Steam 游戏库，选出今天想玩的游戏。

## 新对话从这里接手

换会话时可直接用[四个角色的开场指令](docs/TEAM_HANDOFF.md)。先从主开发工作树读取最新交接，审查和文案分支上的同名文档可能较旧。

1. 先确认工作树。运行 `git worktree list`、`git status -sb` 和 `git log -1 --oneline --decorate`。开发基线用 develop，目录名可能沿用早期版本号。
2. 读 [协作规范](AGENTS.md)、[当前进度](docs/CURRENT.md)、[长期记忆](docs/PROJECT_MEMORY.md) 和 [任务板](TASKS.md)。按任务再看下表。
3. 查[现行约定与旧方案对照](docs/DECISIONS.md#改动前先对照)，说清本次要改什么、保留什么、如何验收。讨论阶段只整理建议。发现工作树有其他人的改动时保留现场并确认边界。

各工作树对应的分支和进度见[交接基线](docs/TEAM_HANDOFF.md#分支与基线)。历史交付按[任务编号](docs/TASK_HISTORY.md)或[版本](docs/versions/README.md)查阅。

## 按问题找资料

| 要查什么 | 入口 |
|---|---|
| 怎么使用、哪些数据会联网 | [使用说明](README.md) · [安全与隐私](SECURITY.md) |
| 给谁做、统计怎么定义 | [产品说明](docs/PRODUCT.md) · [决策记录](docs/DECISIONS.md) |
| 代码、数据和测试入口 | [架构索引](docs/ARCHITECTURE.md) · [日常测试](docs/ENGINEERING.md#c050-按改动选检查) · [工程验收与回归](docs/ENGINEERING.md) · [已知限制与回归清单](docs/KNOWN_ISSUES.md) |
| 接下来做什么 | [路线图](ROADMAP.md) · [尚待评估的想法](docs/IDEAS.md) · [版本索引](docs/versions/README.md) |
| 怎么分工和交接 | [团队协作](docs/TEAM.md) · [Gemini 入口](GEMINI.md) · [交接模板](HANDOFF.md) · [接口契约](docs/contracts/README.md) · [独立审查](docs/REVIEW.md) |
| 如何处理视觉和交互 | [界面](DESIGN.md) · [主题](THEMES.md) · [开包](EFFECTS.md) · [海报](POSTERS.md) |
| 如何读取 Steam 分组 | [收藏夹导入与单向同步](STEAM-COLLECTIONS.md) |
| 哪些功能已发布 | [变更记录](CHANGELOG.md) · [发布流程](docs/RELEASE.md) · [GitHub Releases](https://github.com/mM513084743/steam-picker/releases) |

## 可复制的新对话开场

> 继续 Steam 游戏抽选器。先核对工作树、分支和未提交改动，再读 PROJECT.md 指向的当前进度、现行约定、长期记忆和任务板。用几句话说明当前已发布版本、未决问题与建议下一步。以我这次指定的任务为准，未经确认的候选先保持讨论状态。
