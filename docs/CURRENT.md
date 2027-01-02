# 当前进度

2027-01-02（香港时间） · [项目导航](../PROJECT.md) · [任务板](../TASKS.md) · [分支与分工](TEAM_HANDOFF.md#谁从哪里接手) · [路线图](../ROADMAP.md)

## 接下来做什么

[C066 完整模式验收](ACCEPTANCE_C066.md)的工具箱、估值时长上限和 AI 助手已在 Windows 与 WSL 用隔离档案验证。[DeepSeek 专项复测](ACCEPTANCE_C066.md#deepseek-并行复测)后修复至 `c0e2614`。[助手高级操作](ACCEPTANCE_C066.md#助手高级操作)新增动态分组与临时卡池提案，见 D33。[单款完全权限](ACCEPTANCE_C066.md#单款完全权限)免确认启动与只读模组资料已通过双端模拟验收，见 D34。[单机模组助手](ACCEPTANCE_C066.md#单机模组助手)首个适配为异星工厂 2.0，见 D35。下一步补[视觉与中文复核](TEAM_HANDOFF.md#c066-复核范围)，确认[联网报价的分发范围](versions/v0.7.0.md#第三方服务和未决项)，再进行 C067 Windows 候选包验收。[独立低配机](PERFORMANCE_C063.md#专用显存)有设备时补测，仍按 192 MiB 告警。Steam Deck 暂缓。

## 版本与交付边界

| 范围 | 当前依据 |
|---|---|
| Windows x64 正式版 | [v0.6.1](https://github.com/mM513084743/steam-picker/releases/tag/v0.6.1) · `194c980`。日课、回顾、海报墙、本机诊断和欢迎页精简均已发布。[C049 核验](versions/v0.6.1.md#c049-发布核验)覆盖公开附件、构建来源、升级恢复、20 个沙盒场景及新旧版更新。EXE 无 Windows 发布者签名。 |
| `develop` | [PR #9](https://github.com/mM513084743/steam-picker/pull/9) 集成 C054–C060 至 `c3cca22`。[PR #10](https://github.com/mM513084743/steam-picker/pull/10) 将 [C061 工具箱](ENGINEERING.md#c061-完整模式体验验收)、[C062 授权修复](SECURITY_REVIEW_C062.md)、[卡池后续](POOL_HANDOFF.md#开发版五连与换卡池)和 [C063 大库优化](PERFORMANCE_C063.md)合入 `7a52f4e`。C065 自 `300d213` 起使用 0.7.0 开发版号，未制作候选包。各端提交与验证范围见[交接记录](TEAM_HANDOFF.md#分支与基线)。 |
| 官网与下载 | [PickDeck](https://pickdeck.online/download/) 独立部署。首页与下载页沿用 GitHub 公告，[W7](WEBSITE.md#w7-github-更新公告) 记录同版夸克链接与复验范围。 |
| 实验与候选 | [离线实验室](LAB_PREVIEW.md)使用合成样本。自动备份、好友在线授权、更多报价服务、助手修改游戏库和保底等按[后续清单](../ROADMAP.md)另行评估。 |

## 证据和未测项

- 日常修改用 [C050](ENGINEERING.md#c050-按改动选检查) 预览并选择检查。已提交改动用 `--base` 指定已验提交。跨端先[比对实际检出](ENGINEERING.md#日常怎么验收)，集成及[正式发布](RELEASE.md)保留完整验证。
- 独立低配机、夸克大文件复验、旧版安装缺件和一次关窗超时分别见[任务板](../TASKS.md#待跟进)。候选包、已解决的问题和当时的限制见[历史任务](TASK_HISTORY.md)及[版本档案](versions/README.md)。
- 换会话按[四份开场指令](TEAM_HANDOFF.md#四份开场指令)核对分支、实际文件与未跟踪改动。个人记录和备份位置仅留本机。更新本页时替换当前结论，把过程与实测留在对应档案。

<details>
<summary>历史对照 · v0.6.0 发布时的基线，以下文字写于当时</summary>

- 上一正式版为 [v0.5.9](versions/v0.5.9.md)，本轮发布目标为 [v0.6.0](versions/v0.6.0.md)，应用版本号 0.6.0。
- 正式标签 `v0.6.0` 与发布时的 `main` 指向 [`1f790f2`](https://github.com/mM513084743/steam-picker/commit/1f790f2934dce2ede855c038627f8b2e88f625bf)。旧版 `v0.5.9` 对应 `648c25e`。后续开发提交与下载包分开核对。

完整过程见 [C041 发布核验](versions/v0.6.0.md#c041-发布核验)。

</details>
