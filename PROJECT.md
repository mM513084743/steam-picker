# 项目导航

Windows 桌面应用，Electron + React + TypeScript + Vite。已发布基线 v0.5.7。当前开发版变化见 [变更记录](CHANGELOG.md)，候选需求见 [路线图](ROADMAP.md)。

- src/core/batch.ts 管理抽选偏好与规则，src/main/ 管理本地数据和 Steam 交互。
- src/renderer/pages/PickerPage.tsx 负责抽选，PickerSettings.tsx 提供体验设置。PackReveal.tsx 管理展示生命周期，packScene.js 绘制三维卡包。
- 完整仓库开发环境可用 npm ci 安装锁定依赖。运行 npx tsc --noEmit、npm test、npm run build。桌面验证使用 npm run dist:dir 和 scripts/picker-smoke.mjs，参数为打包后的 exe 路径。ZIP 原型无需启动桌面应用。

[分工](AGENTS.md) · [任务](TASKS.md) · [视觉](DESIGN.md) · [皮肤](THEMES.md) · [动画](EFFECTS.md) · [交接](HANDOFF.md)
