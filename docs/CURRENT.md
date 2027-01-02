# 当前进度

2027-01-02（香港时间） · [项目导航](../PROJECT.md) · [任务板](../TASKS.md) · [分支与分工](TEAM_HANDOFF.md#谁从哪里接手) · [路线图](../ROADMAP.md)

## 接下来做什么

[C063 大型游戏库与低配复测](PERFORMANCE_C063.md)已完成本机、WSL 和离线沙盒检查。后续优先在独立低配 Windows 电脑复核卡盒显存，沿用 192 MiB 告警线。[卡池后续](POOL_HANDOFF.md#开发版五连与换卡池)、[C061 草稿保护](ENGINEERING.md#c061-完整模式体验验收)与 [C062 授权边界](SECURITY_REVIEW_C062.md)均需保留。Steam Deck 暂缓，正式版与官网不变。

## 版本与交付边界

| 范围 | 当前依据 |
|---|---|
| Windows x64 正式版 | [v0.6.1](https://github.com/mM513084743/steam-picker/releases/tag/v0.6.1) · `194c980`。日课、回顾、海报墙、本机诊断和欢迎页精简均已发布。[C049 核验](versions/v0.6.1.md#c049-发布核验)覆盖公开附件、构建来源、升级恢复、20 个沙盒场景及新旧版更新。EXE 无 Windows 发布者签名。 |
| `develop` | [C053](TEAM_HANDOFF.md#分支与基线) 合入 `c8419dc`。[C054–C060](ENGINEERING.md#c054-至-c060-集成验收) 含[普通 Linux 桌面](LINUX_DESKTOP.md)和[本机只读助手](contracts/assistant.md)，经 [PR #9](https://github.com/mM513084743/steam-picker/pull/9) 合入 `c3cca22`。C061 验收至 `3b691b8`。C062 从 `2f26486` 开始，代码验收至 `70e603f`。C034 后续合入 `d51c725`，验收代码为 `a405b10`。C063 开发代码至 `ed8ccfb`，验收脚本至 `cd6ff78`。这四组改动对应 [C064 同步请求](https://github.com/mM513084743/steam-picker/pulls?q=is%3Apr+base%3Adevelop+head%3Async%2Fc064-develop)，目标分支为 `develop`，合并与验证记录见[分支交接](TEAM_HANDOFF.md#分支与基线)。客户端版本号仍为 0.6.1。接手先核对实际 HEAD 和本地差异。 |
| 官网与下载 | [PickDeck](https://pickdeck.online/download/) 独立部署。首页与下载页沿用 GitHub 公告，[W7](WEBSITE.md#w7-github-更新公告) 记录同版夸克链接与复验范围。 |
| 实验与候选 | [离线实验室](LAB_PREVIEW.md)使用合成样本。自动备份、好友在线授权、更多报价服务、助手写操作和保底等按[后续清单](../ROADMAP.md)另行评估。 |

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
