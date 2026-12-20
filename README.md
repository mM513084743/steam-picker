# Steam 游戏抽选器

Windows 桌面应用，支持浏览 Steam 自有及家庭共享游戏、按标签筛选、加权随机抽选和中文名管理。

## v0.4.0 试用版

默认一次抽三款，可调整到 1–10 款。悬停查看游戏背景，锁定喜欢的游戏后可重抽其余卡片，也可只换一款。暂时不想玩时可暂停推荐，误操作可在 8 秒内撤销。

场景、筛选条件和单款游戏偏好会影响候选及权重。场景和时长匹配依赖游戏库已有信息，仅供参考。抽选设置和历史按档案保存。

运行目录版前请退出旧版，再双击 run-0.4.0.cmd。新版与旧版共用本地数据。首次升级已有数据库时会在数据库旁生成带 before-v040 的备份，备份失败会中止升级。

## v0.3.2

导入已有档案前可预览新增和移除数量。手动导入与内置同步涉及移除时均需确认，默认取消。自动备份失败会停止更新。重抽计数显示实际参与抽选的游戏数量。

## 本地开发

使用 Windows、Node.js 和 npm。在项目根目录执行以下命令。

~~~powershell
npm ci
npm run typecheck
npx vitest run --pool=threads --maxWorkers=2
npm run build
npm start
~~~

构建后可运行 npm run smoke:picker，以临时档案测试抽选流程。生成对应启动脚本的 Windows 目录版请执行以下命令。

~~~powershell
npx electron-builder --win --dir -c.directories.output=release-0.4.0
~~~

## 数据和备份

本地数据库默认存放在 %APPDATA%\steam-picker\data。已有档案更新前会备份整个数据库。每个档案分别保留最近一次涉及移除的 before-removal-档案ID.db 和最近一次普通更新的 before-update-档案ID.db。恢复副本会回退所有档案，请先退出应用并完整备份当前 data 目录。

请勿提交账号快照、密钥、数据库、日志或个人分析数据。此源码库不含个人调研资料和 Windows 打包产物。
