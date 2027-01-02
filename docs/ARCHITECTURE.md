# 架构与修改入口

Windows 桌面端与 [Linux x64 开发包](LINUX_DESKTOP.md)使用 Electron、React、TypeScript、Vite 和 SQLite。所有路径相对仓库根目录。先从业务入口找调用链，再决定是否需要新接口。

## 进程与数据边界

- 主进程从 [index.ts](../src/main/index.ts) 启动，负责窗口、数据库、Steam 文件、网络与缓存。[db.ts](../src/main/db.ts) 管理 SQLite 和档案数据。个人记录按档案查询，公用游戏元数据与图片可跨档案复用。
- 渲染进程由 [App.tsx](../src/renderer/App.tsx) 组织页面。通过 [预加载桥](../src/preload/index.ts) 调用限定接口。新增操作要对齐 [API](../src/shared/api.ts)、[通道](../src/shared/channels.ts)、[类型](../src/shared/types.ts) 与 [主进程处理](../src/main/ipc.ts)，在主进程校验输入和档案范围。
- 可独立测试的解析与规则优先放在 [core](../src/core/)。保持渲染层与文件、SQL、凭据隔离。调整表结构时检查老档案升级、失败恢复与空值含义。

## 按功能追踪

| 业务 | 先看这些文件 |
|---|---|
| 桌面模式切换 | [App](../src/renderer/App.tsx) 按需加载[完整工作区](../src/renderer/FullWorkspace.tsx)或[极简工作区](../src/renderer/MinimalWorkspace.tsx)。[按设备记忆模式](DECISIONS.md#d14--2026-12-30--极简与完整两种使用方式)，切换档案清掉旧档案的界面现场。首次只挂载已选模式 |
| [极简模式](MINIMAL_MODE.md) | [视图](../src/renderer/components/MinimalView.tsx) · [过滤与抽选](../src/core/minimal.ts) · [本地拼音](../src/renderer/lib/minimalPinyin.ts) · [桌面验收](../scripts/minimal-smoke.mjs) |
| 完整模式卡池与四档直抽 | [海报与操作](../src/renderer/components/PoolBanner.tsx) · [目录与公示](../src/renderer/components/PoolModals.tsx) · [切池和海报](../src/renderer/lib/poolBanner.ts) → [PickerPage](../src/renderer/pages/PickerPage.tsx) |
| 普通与沉浸抽选 | [候选、锁卡与批次计划](../src/core/pickerRound.ts) · [基础权重](../src/core/picker.ts) · [抽样规则](../src/core/batch.ts) → [页面提交](../src/renderer/pages/PickerPage.tsx) → [偏好、批次与事件事务](../src/main/pickerStore.ts) |
| 日课、日历与回顾 | [黄历](../src/core/gameAlmanac.ts) · [活动统计](../src/main/activityReport.ts) · [周期](../src/core/reportPeriod.ts) · [回顾视图](../src/renderer/pages/HistoryReport.tsx) · [归因约定](contracts/activity.md) |
| 抽卡历史和快捷键 | [近期记录与日历分页](../src/renderer/pages/PickerHistory.tsx) · [按键与焦点](../src/renderer/pages/pickerShortcuts.ts) |
| 偏好与演出 | [PickerSettings](../src/renderer/pages/PickerSettings.tsx) · [PackReveal](../src/renderer/pages/PackReveal.tsx) · [ImmersivePackModal](../src/renderer/pages/ImmersivePackModal.tsx) · [主题表](../src/renderer/fx/themeBundles.ts) |
| 主题、声音及模型回退 | [界面与素材对应](../THEMES.md) · [普通与沉浸入口](../EFFECTS.md) · [音效路由](../src/renderer/fx/soundEngine.js) · [卡面规则](../src/core/cardRarity.ts) |
| 库存、搜索、中文名 | [LibraryPage](../src/renderer/pages/LibraryPage.tsx) · [librarySearch](../src/core/librarySearch.ts) · [NameFixPage](../src/renderer/pages/NameFixPage.tsx) |
| 分组与收藏架 | [GroupsPage](../src/renderer/pages/GroupsPage.tsx) · [Showcase](../src/renderer/components/Showcase.tsx) · [分组规则](../src/core/groups.ts) · [Steam 收藏夹](../src/main/steamCollections.ts) |
| 3D 场景与回退 | [窗口通信](../src/renderer/shelf/ShelfFrame.tsx) · [场景适配](../vendor/rhine/entry.ts) · [等待与取消](../src/renderer/shelf/waitForShelfFrame.ts) · [绘制队列](../src/renderer/shelf/frameQueue.ts) · [收藏架验收](../scripts/picker-shelf.mjs) |
| 首次建库 | [欢迎页](../src/renderer/pages/Onboarding.tsx) · [登录](../src/renderer/components/SteamPanel.tsx) · [文件导入](../src/renderer/components/SnapshotImporter.tsx) |
| 本机诊断与隐私 | [预览与另存](../src/renderer/components/DiagnosticReport.tsx) · [IPC](../src/main/diagnosticIpc.ts) · [档案隔离](../src/main/diagnosticProfiles.ts) · [记录](../src/main/diagnostics.ts) · [导出约定](contracts/diagnostics.md) |
| 账号与同步 | [SyncSettingsPage](../src/renderer/pages/SyncSettingsPage.tsx) · [本机读取](../src/main/localSteam.ts) · [会话](../src/main/steamSession.ts) · [个人库同步](../src/main/ownedSync.ts) |
| 免密钥文件导入 | [BrowserLibrary](../src/renderer/components/BrowserLibrary.tsx) · [主进程导入](../src/main/browserLibrary.ts) · [解析](../src/core/browserLibrary.ts) · [快照](../src/core/snapshot.ts) |
| 安装与空间 | [installScanner](../src/main/installScanner.ts) · [VDF 与清单解析](../src/core/vdf.ts) · 数据库写入和读取 |
| 商店、评分、详情 | [商店元数据](../src/main/storeApi.ts) · [批量同步](../src/main/storeSync.ts) · [详情缓存](../src/main/insights.ts) · [详情抽屉](../src/renderer/components/GameDetailDrawer.tsx) |
| 图片与清理 | [Steam 素材](../src/main/steamArtwork.ts) · [缓存与队列](../src/main/coverCache.ts) · [图片管理](../src/renderer/pages/ImageSync.tsx) |
| [探索报告](contracts/activity.md#探索报告) | [游戏维度统计](../src/core/exploration.ts) · [查看和按范围抽选](../src/renderer/pages/ExplorationReport.tsx) |
| [云存档与本机备份](contracts/storage.md) | [云标记](../src/core/cloud.ts) · [工具箱](../src/renderer/pages/LibraryTools.tsx) · [目录授权和确认](../src/main/saves/controller.ts) · [备份与恢复](../src/main/saves/workflow.ts) |
| [库存估值](contracts/prices.md) | [授权和报价](../src/main/priceIpc.ts) · [统计](../src/core/value.ts) · [估值界面](../src/renderer/pages/tools/ValuePanel.tsx) |
| [联机抽选](contracts/party.md) | [清单验证与交集](../src/core/party.ts) · [导入、导出和保存](../src/main/partyIpc.ts) · [小队界面](../src/renderer/pages/tools/PartyPanel.tsx) |
| [AI 助手（实验性）](contracts/assistant.md) | [授权界面](../src/renderer/components/AssistantPanel.tsx) · [临时授权](../src/main/assistant/ipc.ts) · [连接](../src/main/assistant/grant.ts) · [查询和试抽](../src/core/readOnly.ts) · [逐次启动确认](../src/main/assistant/launch.ts) · [教程](../src/renderer/components/AssistantGuide.tsx) · [进程间适配脚本](../scripts/mcp-stdio.cjs) |
| 更新检查 | [版本入口](../src/renderer/components/UpdateCheck.tsx) · [检查逻辑](../src/main/checkUpdate.ts) · [仓库地址](../src/shared/releases.ts) |

## 数据保护与验证

Windows 默认数据目录为 `%APPDATA%\steam-picker\data`，图片在同级 `covers`。安装版与便携版默认共用档案。更新产生的 `before-removal-档案ID.db` 和 `before-update-档案ID.db` 是整库备份，恢复会影响所有档案。操作前退出程序并另存当前数据。细节见[使用说明](../README.md)。

从 [package.json](../package.json) 查看当前脚本，在 [tests](../tests/) 定位规则用例。主进程、IPC 和视图联动还要跑 [Electron 冒烟](../scripts/picker-smoke.mjs)。抽卡故障用[隔离入口](../scripts/picker-fixture.cjs)和[桌面用例](../scripts/picker-critical.mjs)复现。具体命令见[按改动选检查](ENGINEERING.md#c050-按改动选检查)、[工程验收](ENGINEERING.md#日常怎么验收)和[发布与验证](RELEASE.md)。
