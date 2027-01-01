# Gemini 工作入口

先看[协作规范](AGENTS.md)、[当前进度](docs/CURRENT.md)和[任务板](TASKS.md)，按本次任务确认分支与文件范围。旧原型和压缩包只代表导出时的状态。先在主开发树核对[分支与基线](docs/TEAM_HANDOFF.md#分支与基线)，再比较实际差异。

1. 先看[接口契约](docs/contracts/README.md)和合成样例。与 Codex 对齐字段、动作和缺数据样例，提供入口位置、页面层级与返回行为。需要改正式接口时写明理由和最小变更。
2. 原型在任务指定的独立目录制作。正式 UI 只改已分配文件。不要提交本地参考资料、个人信息或无授权素材。
3. 参考[视觉](DESIGN.md)、[主题](THEMES.md)、[演出](EFFECTS.md)和[竖版封面](POSTERS.md)。按[模板](HANDOFF.md)附预览、对比图、授权、性能与未测项。发布与上传另行安排。

接手正式 UI 先看主开发目录的[团队接手说明](docs/TEAM_HANDOFF.md)和[现行约定](docs/DECISIONS.md#改动前先对照)。改布局时单独比对已有操作、文案、焦点和音效，尤其留意覆盖整段 JSX 后带回的旧按钮名称。[完整模式卡池](docs/POOL_HANDOFF.md)已经发布。核对 `git status --short -uall` 与已提交差异，区分保留的旧原型和本轮新增文件。极简和完整模式分开验收。

[G001](TASK-G001.md) 与 [G002](TASK-G002.md) 是早期原型委托，保留当时约束以供查阅。
