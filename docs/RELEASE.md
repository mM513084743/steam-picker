# Windows x64 验证与发布

适用于安装版和便携版。发布前确认目标版本、基线、变更和授权。此文档只记录操作流程。

## 1. 开发与验证

在目标工作树核对 `git status -sb` 与 `git log -1 --decorate`。干净检出先执行 `npm ci`。按改动范围运行以下 PowerShell 命令并记录真实结果。

~~~powershell
npm run typecheck
npm test
npm run build
npm run smoke:picker
npm run dist:dir
node scripts/picker-smoke.mjs "release/win-unpacked/Steam 游戏抽选器.exe"
~~~

[桌面冒烟脚本](../scripts/picker-smoke.mjs)使用临时用户目录和合成数据。需要时在对应 PowerShell 会话设置 `$env:PICKER_GROUPS='1'`、`$env:PICKER_AUDIO='1'` 或 `$env:PICKER_LAYOUT='1'`，分别验证分组、音效或布局。记录哪些分支实际运行。真实 Steam 登录和个人库导入另列验证范围。

## 2. 制作发行文件

- [ ] 对齐 [package.json](../package.json)、锁文件中的应用版本、[README](../README.md)、[变更记录](../CHANGELOG.md)、标签和附件名。核查项目[许可](../LICENSE)及[第三方声明](../THIRD-PARTY-NOTICES.txt)。
- [ ] 根据当前 build 配置生成本次独立发布配置，设置输出目录、NSIS 与 portable 的 artifactName。通过 extraFiles 随包放入第三方声明和对应许可要求的源文件。使用 NSIS StdUtils 1.14 时按声明准备 `STDUTILS-1.14-SOURCE.tar.bz2`。不要复用旧版本绝对路径。
- [ ] 先构建，再用本地 electron-builder，指定 `--win nsis portable --x64 --config <本次配置文件> --publish never`。默认 `npm run dist` 的输出仍需检查附件命名和附带文件。
- [ ] 检查两种包解出的应用内容与本次已验证的目录版一致，核对 SQLite 原生模块、主题素材和第三方声明。确认无真实档案、日志、密钥或登录态。验证安装、启动、升级和便携版启动，记录未测项。
- [ ] 产出 `Steam-Picker-X.Y.Z-win-x64-Setup.exe` 和 `Steam-Picker-X.Y.Z-win-x64-Portable.exe`。对两份最终文件用 `Get-FileHash -Algorithm SHA256` 生成摘要，写入 `SHA256SUMS.txt` 并逐一复核。

## 3. 正式发布

- [ ] 核对主分支和开发分支差异，确认最终提交与版本标签一致。遇到分叉或重名标签先核查，保留已有发布记录。
- [ ] 经授权后推送指定分支与标签。创建 GitHub Release 草稿，填写玩家可读说明、升级风险和未签名提示，上传并核对三项附件。
- [ ] 发布后确认 [Latest](https://github.com/mM513084743/steam-picker/releases/latest)、下载链接与应用内检查更新。下载两种文件复核 SHA256，记录检验结果。
- [ ] 回填[版本档案](versions/README.md)、[当前进度](CURRENT.md)与[任务板](../TASKS.md)。发现问题先记录影响和回退说明，修订包采用独立版本。
