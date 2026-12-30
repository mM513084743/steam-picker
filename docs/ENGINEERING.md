# 工程验收与回归

C037 · 2026-12-31 · Codex · 基于 [C034 集成验收](POOL_HANDOFF.md#集成验证)，整理前产品提交为 `34fa93d`。本轮不加新入口，不改六套皮肤、概率公示和实际稀有度分布，不动数据库表结构、账号、备份位置和版本号。正式版状态与下一步见[当前进度](CURRENT.md)。

## 为什么先整理这里

从正式版 `648c25e` 到 `34fa93d`，`scripts/picker-smoke.mjs` 和 `PickerPage.tsx` 分别有 35 次和 17 次非合并提交涉及。实际测试暴露出锁卡、临时草稿和验收脚本之间的耦合。用下列操作核对每项整理，不以搬了多少行作为完成条件。

| 范围 | 完成条件 |
|---|---|
| 交接与验收 | 两端可以各自用本机 Git 读出版本、提交和未提交文件。产品或验证代码不同要明确报错，单纯的文档差异要标出。 |
| 构建 | 连续构建不改写已跟踪文件，应用读到本次生成的三种浏览器导出脚本。 |
| 保存与抽卡 | 偏好、批次、展示事件和新卡记录一起提交。写入失败后原批次和配置仍有效，保留草稿，重试只增加一批。 |
| 页面职责 | 候选和锁卡、抽样结果、历史恢复与键盘操作能分别追踪和测试。保持当前快捷键、焦点、原卡等级与本轮进度。 |
| 固定回归 | 默认验证覆盖等待中连按空格、缩档、改偏好、失败重试、回看、换肤与极简隔离。会改行为的故障须有复现和修复后证据。 |

## 修改与交接边界

- `scripts`、`tests` 与 `package.json` 负责本机验收、合成测试和构建。成品界面不依赖测试入口。Windows 和 Linux 只用 Git 交换代码，各自安装依赖和构建。
- `src/core`、`src/main/pickerStore.ts` 与抽卡页用同一条批次命令传递需要同时保存的偏好。原先的独立偏好命令继续可用。只传经过入口范围处理的持久化偏好，不把临时游戏库筛选写回默认设置。
- 视觉与原型工作树保持原样。数据库拆库、同步页大改和全局主题重排不在本轮。回退按提交逆序，恢复到 `7fe38a6` 仍包括 C034 的功能和两项修复。

## Rhine Lab Dashboard 能借鉴什么

参考 [Rhine Lab Dashboard V2.3.2](https://github.com/Hanamiya-ruruka/Rhine-Lab-Dashboard/tree/2026fef0ecb7443c3a8abc8ffe4434b49c4dbac7)。以下是源码和说明核对，未安装或运行对方客户端。我们的目标仍是整理自己的库、尽快选出今天玩的游戏。

| 对方的做法 | Steam Picker 可以怎么用 |
|---|---|
| [只保存可编辑字段](https://github.com/Hanamiya-ruruka/Rhine-Lab-Dashboard/blob/2026fef0ecb7443c3a8abc8ffe4434b49c4dbac7/web/rhine-settings.js#L3-L19)，[保存失败留住草稿](https://github.com/Hanamiya-ruruka/Rhine-Lab-Dashboard/blob/2026fef0ecb7443c3a8abc8ffe4434b49c4dbac7/web/rhine-settings.js#L126-L152) | 打开偏好后仍可能有锁卡或历史变化。保存时重新核对有效锁卡，失败保留输入，重试只产生一批记录。 |
| [切页时只让可见行入场](https://github.com/Hanamiya-ruruka/Rhine-Lab-Dashboard/blob/2026fef0ecb7443c3a8abc8ffe4434b49c4dbac7/web/rhine-pages.js#L3-L24)，[失去图形上下文原地回退](https://github.com/Hanamiya-ruruka/Rhine-Lab-Dashboard/blob/2026fef0ecb7443c3a8abc8ffe4434b49c4dbac7/web/rhine-pages.js#L173-L205) | 切主题、补封面、恢复图形时保留同一批卡、选中项和键盘焦点。长列表在刷新时保持位置，不重播整页动效。 |
| [把累计时长和逐次观察分开](https://github.com/Hanamiya-ruruka/Rhine-Lab-Dashboard/blob/2026fef0ecb7443c3a8abc8ffe4434b49c4dbac7/readme_CN.md#L144-L157)，[区分未采样、过期和失败](https://github.com/Hanamiya-ruruka/Rhine-Lab-Dashboard/blob/2026fef0ecb7443c3a8abc8ffe4434b49c4dbac7/web/rhine-settings.js#L471-L493) | 统计页写清数据来源和更新时间。累计 300 小时不能推出最近 30 天每天玩多久。点过启动与真正玩过也要分开。 |
| [故障和跨日回归](https://github.com/Hanamiya-ruruka/Rhine-Lab-Dashboard/blob/2026fef0ecb7443c3a8abc8ffe4434b49c4dbac7/tools/check-resilience.cjs#L22-L108)覆盖写入失败与图形丢失，另有[唤醒和跨年用例](https://github.com/Hanamiya-ruruka/Rhine-Lab-Dashboard/blob/2026fef0ecb7443c3a8abc8ffe4434b49c4dbac7/tools/check-resilience.cjs#L145-L224) | 用合成档案控制响应顺序，验证保存中连按、失败重试、休眠后第一次操作以及日历归属。日期按本项目本地日界线。 |
| [恢复到新目录再切换，主动关闭敏感服务](https://github.com/Hanamiya-ruruka/Rhine-Lab-Dashboard/blob/2026fef0ecb7443c3a8abc8ffe4434b49c4dbac7/src/RhineTerminal.Storage.cs#L98-L115) | 以后做存档守护时先验证副本，恢复不能自动打开网络上传、助手或自启动。此项留在实验范围。 |

**取舍**　它的三页共用视觉语言，入口和数据状态分得清。可以借鉴信息层级及按需动效。保留本项目的六主题、极简模式和窄屏入口。对方[说明](https://github.com/Hanamiya-ruruka/Rhine-Lab-Dashboard/blob/2026fef0ecb7443c3a8abc8ffe4434b49c4dbac7/readme_CN.md#L5-L10)重点适配 3440 × 1440、125% 缩放，长按时钟这类隐藏入口不适合承载我们的主要动作。自动进程监视、账本和常驻服务没有纳入本轮。对方[代码使用 GPLv3，素材另有权利说明](https://github.com/Hanamiya-ruruka/Rhine-Lab-Dashboard/blob/2026fef0ecb7443c3a8abc8ffe4434b49c4dbac7/readme_CN.md#L357-L363)，本项目采用 PolyForm Noncommercial。本轮没有引入对方代码、图片、字体或音频。
