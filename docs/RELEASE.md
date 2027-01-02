# Windows x64 验证与发布

本地迭代可用[按改动选检查](ENGINEERING.md#c050-按改动选检查)。持续集成使用 [Verify](../.github/workflows/verify.yml)，发行准备使用 [Prepare Windows release](../.github/workflows/release.yml)。前者只读，后者默认只生成附件。证明签发与草稿创建各自使用独立权限。

## 1. 开发与集成

在项目根目录核对分支与提交。使用 [.node-version](../.node-version) 对应的 Node.js 和 Windows x64。以下命令用于新的干净工作树。

~~~powershell
npm ci
npm run doctor
npm run verify
~~~

- 在没有 Visual Studio 编译工具的 Windows x64 开发机，若 npm 对锁定的 better-sqlite3 13.2.0 误触发 node-gyp，可在新的验收目录执行 `npm.cmd ci --ignore-scripts`，再运行 `node .\node_modules\electron\install.js`。该版 SQLite 模块已附带预编译文件。此方法跳过依赖的安装脚本，仅用于本地验证。仍需用 doctor 和 verify 实测原生模块、构建与桌面功能，发布沿用上面的标准流程。
- doctor 检查本地分支、依赖、Electron 运行库、SQLite 加载和资料一致性。新环境第一次加载 Electron 时可能需要下载运行文件。常规验证和正式打包都在单测前执行 doctor，避免把下载时间计入桌面路径测试。工作树落后数按已有引用计算，必要时先运行 `git fetch origin`。
- verify 顺序检查文档链接、包和锁文件版本、更新日志及下载地址、类型、单元测试、构建和 Electron 合成档案。可单独运行 `npm run docs:check`，构建后可重跑 `npm run test:desktop`、`npm run test:minimal`、`npm run test:picker` 和 [`npm run test:diagnostics`](contracts/diagnostics.md#回归)。打包时也在实际目录版复测预览、取消、另存、重启、清空与问号说明。跨端核对和独立脚本导出见[工程验收](ENGINEERING.md#日常怎么验收)。
- [桌面脚本](../scripts/picker-smoke.mjs)使用独立临时用户目录。分组、音效和布局专项可按需设置 `$env:PICKER_GROUPS='1'`、`$env:PICKER_AUDIO='1'` 或 `$env:PICKER_LAYOUT='1'`。额外的隐藏窗口、掌机尺寸与开包内存复测命令见[核心专项](CORE_LAB.md)。常规 CI 不上传个人库、不使用真实 Steam 登录或个人快照。
- [v0.6.0 跨版验收](versions/v0.6.0.md#复测旧版升级)用 `npm run test:upgrade` 从实际 v0.5.9 源码创建合成档案，构建后可加 `-- --desktop` 验证窗口、重启与批次日历。涉及日课或回顾时用 `npm run test:upgrade -- --journal --desktop` 加测 [v0.6.0 读写与跨时区恢复](ENGINEERING.md#c044-开发版联验)。基础验证需要本地提交 `648c25e`，`--journal` 还需要 `1f790f2`，常规浅检出的 `verify` 不包含它们。安装器升级仍需在隔离的 Windows 环境实测。
- 从 v0.6.1 验证工具箱数据时运行 `npm run test:upgrade -- --journal --toolbox`。额外需要本地提交 `194c980`。新增选项只用合成库，检查同款游戏的跨档案云标记、单档案小队、备份恢复与旧版编辑后的再次读取。`--desktop` 仍使用原有桌面测试档案。数据库演练不涵盖安装器和真实游戏文件，见 [C065](versions/v0.7.0.md#c065-工程核验)。
- 功能分支向 develop 提 PR，发布前由 develop 向 main 提 PR。检查名为 Windows verification。变更涉及跨端接口时使用[协作步骤](TEAM.md)。

## 2. 准备版本与本地验证

1. 正式发版时确认目标版本与授权。本地候选版按下方单独步骤保留现有公开下载。使用 `npm version X.Y.Z --no-git-tag-version` 同步更新两个包文件，修改 [README](../README.md) 下载链接和 [CHANGELOG](../CHANGELOG.md) 最上方的二级标题与说明。核对[项目许可](../LICENSE)和[第三方声明](../THIRD-PARTY-NOTICES.txt)。
2. 在干净环境依次运行 `npm ci`、`npm run doctor`、`npm run release:prepare`。最后一条命令先执行 verify，再用[打包脚本](../scripts/release.mjs)生成独立 release-auto 目录。脚本优先使用本地 release 目录的 StdUtils 1.14 源码包，否则从声明所列上游下载。SHA256 不匹配时停止，升级插件时重新核实许可与摘要。
3. 两个安装载荷均需核对程序、app.asar、许可、第三方声明和附带源码包。目录版再用合成档案分别验证完整模式和极简模式，启动和重启都核对实际程序路径、打包状态、版本及临时数据目录。通过后 deliver 目录中只有安装版、便携版和 SHA256SUMS.txt。勿上传整个工作目录。
4. 在目标 Windows 环境分别体验安装、升级、便携启动、SQLite、主题和音效。目录版测试不能证明安装及升级路径已验证。两种包默认共用个人数据，使用隔离的测试账号。
5. 准备流程不会推送标签或公开发布。试打包时不要覆盖已有版本。

### 第三方服务与随包许可

- 确认本版实际启用的服务、授权范围、必要的署名及发送字段。核对新应用注册、接口状态、限流与取消。仅凭模拟响应或一次公开调用，不能确认可对外提供服务。v0.7.0 见[报价服务复核](versions/v0.7.0.md#第三方服务和未决项)。
- `npm test -- tests/releaseNotices.test.ts` 检查已列出的程序包版本和上游许可原文，已纳入常规单测。增加依赖时也要更新测试清单。候选包另查 `resources/app.asar` 内的 `resources/save-archive-LICENSE.txt`、拼音、历法及主题许可，核实应用目录内的第三方声明与 StdUtils 对应源码。源码测试通过不能替代成品验收。

### 本地候选版

`npm run dist:dir` 和 `npm run dist` 仅用于本机调试。它们直接读取项目的默认打包配置，可能带入仓库推断的更新配置和本机构建残留。不要拿它们的输出验收升级或分发。候选版和正式版统一走 `npm run release:prepare`，用同一构建的目录版比对两个实际包。

用三段版本号制作本地包，在最上方的更新标题中保留「开发中」和本次候选编号（如「开发中，RC2」），并注明尚未发布。README 的公开下载仍指向上一个正式版。本机运行 `npm run release:prepare`，不要设置 `PICKER_RELEASE_TAG`。输出目录名和验收记录应能区分不同候选批次。启用正式工作流前，去掉标题的开发标记和候选编号，将「尚未发布」的首段换成正式说明。同步更新 README 的版本介绍、三个下载地址、哈希命令、快速上手、版本表与复现标签。即使已填新地址和正确标签，检查脚本也会拒绝标题仍含「开发中」或正文第一行仍含「尚未发布」的正式打包。[更新检查](../src/main/checkUpdate.ts)只比较三段数字。候选版与正式版同号时不会收到同版更新提示，试用者须按正式版的校验清单确认换包。

Windows x64 脚本分别解开安装包和便携包，逐文件比对目录版的路径、大小和 SHA-256。每个包使用独立的临时目录，校验通过或抛错后随即清理。目录版、安装包和原始测试记录保留。打包前后的核对范围包括图形运行库、SQLite 原生模块、应用与资源、项目许可、Electron 和 Chromium 声明及 StdUtils 源码。Vite 已将主界面与收藏架所用的两个 Three.js 版本编入渲染文件。第三方声明要保留两份上游许可。目录版和正式安装结果都应能在没有工程依赖的情况下独立运行。

全新安装和从上一正式版覆盖升级都要验证桌面与开始菜单快捷方式、注册版本、安装文件和卸载结果。同一安装包可能在首次运行与之后复测时给出不同结果。按[已知问题 C040-1](KNOWN_ISSUES.md#问题登记)保留每次的安装包摘要、系统版本、时间、安装方式、耗时、退出码和实际缺失项。后续重试成功不抵消首次失败。只看安装器的成功退出码会漏掉部分文件未写入的情况。确认当前用户测试目录中没有其他文件，逐个核对已安装文件。和同一次构建的目录版相比，只应多出本程序的卸载器。

覆盖升级以正式发布的安装包为起点。先核对来源、摘要和实际文件清单，再比对新包，特别留意仅出现在旧包里的文件与目录。只用同一台电脑重打两版会漏掉构建环境的差异。开发版安装器另按[升级失败与恢复](#升级失败与恢复)复测。

在隔离的测试环境中新开一个 PowerShell 窗口，用以下命令复测**已安装的程序**。输入本次打包的目录版路径和已安装的应用 EXE 路径。脚本创建临时档案，不调用真实游戏。便携启动器还需要单独核对解压、启动与回收。

~~~powershell
$reference = (Resolve-Path -LiteralPath (Read-Host '输入本次构建的 win-unpacked 路径')).Path
$exe = (Resolve-Path -LiteralPath (Read-Host '输入待验收的应用 EXE 路径')).Path
node.exe scripts/check-windows-payload.mjs --installed $reference (Split-Path -Parent $exe)
if ($LASTEXITCODE) { throw '安装文件不完整或和本次打包有差异' }
$env:PICKER_UPGRADE_EXE = $exe
$env:PICKER_HEADLESS = '1'
$env:PICKER_UPGRADE_DRAWS = '252'
try {
  npm.cmd run test:upgrade -- --journal --desktop
  if ($LASTEXITCODE) { throw '升级或重启验证未通过' }
  node.exe scripts/minimal-smoke.mjs $exe
  if ($LASTEXITCODE) { throw '已安装程序的极简模式验证未通过' }
  $env:PICKER_LOW_MEMORY = '1'
  $env:PICKER_NO_GPU = '1'
  $env:PICKER_AUDIT = 'print,backs'
  node.exe scripts/picker-smoke.mjs $exe
  if ($LASTEXITCODE) { throw '软件渲染验证未通过' }
} finally {
  Remove-Item Env:PICKER_UPGRADE_EXE, Env:PICKER_HEADLESS, Env:PICKER_UPGRADE_DRAWS, Env:PICKER_LOW_MEMORY, Env:PICKER_NO_GPU, Env:PICKER_AUDIT -ErrorAction SilentlyContinue
}
~~~

在离线沙盒里单独复测上面的二维开包时，复制同一打包提交的 `package.json`，保留 `scripts/picker-smoke.mjs`、`scripts/picker-target.mjs`、`scripts/picker-graphics.mjs`、`scripts/picker-regressions.mjs` 的相对位置。只测极简时保留 `scripts/minimal-smoke.mjs`、`scripts/picker-target.mjs` 和 `scripts/picker-graphics.mjs`。另备 Node.js 和锁文件指定版本的 `node_modules/playwright-core`。脚本从上一级的 `package.json` 读取期望版本。缺文件导致测试中断时保留日志，补齐测试目录后用同一摘要的安装包在新沙盒重测。不要把这些测试文件放进程序安装目录或交付包。

用调试端口核对便携版时，在原超时内等待本次启动生成的 `DevToolsActivePort` 可读且内容完整。临时占用、文件尚未出现、读到上次端口或写入未完成时继续等，其他读取错误保留现场。以实际读回的档案和写入结果判断迁移是否通过。

### 安装缺件时保留证据

1. 先记录准确时间和时区、包摘要、安装方式、退出码、具体提示和缺件清单。不要启动残缺程序。遇到恢复目录按下节处理。保持防护设置不变。
2. 将旧版移出、临时解压、写入目标、检查和清理分开。v0.6.0 RC1 看 `7z-out` 与安装目录，后续开发包看相邻的 `.sp-txn\new`、原目录和 `old`。对照同包成功记录及前后相邻文件，留意文件已存在但为空或摘要不符的情况。
3. 如获准做文件跟踪，在独立测试环境中先配置 [Process Monitor](https://learn.microsoft.com/en-us/sysinternals/downloads/procmon) 再复现。只保留测试目录、相邻事务目录和本轮解压位置的文件操作。记录时间、进程、操作、结果、耗时及必要的调用栈。保留成功和失败事件，兼顾其他进程的改名或删除。结束后停止采集，原始跟踪不入库。
4. 将操作结果与同一时刻的防护记录核对。仅凭 [NTFS 变更记录](https://learn.microsoft.com/en-us/windows/win32/fileio/change-journal-records)无法判断是谁拒绝写入。不要从等待时长、已安装的防护软件或稍后重试成功推断拦截来源。参见 [C040-3 原机对照](versions/v0.6.0.md#c040-3-原机缺件排查)。

### 升级失败与恢复

C040-2 开发版的 [Windows 脚本](../build/windows-installer.nsh)适用于 electron-builder 26.18.0 的 x64 内嵌 7z 安装包。保留目录选择和同目录升级的快捷方式选择。v0.6.0 RC1 不含这项修复。

1. [编译时](../scripts/installer-manifest.mjs)从将要嵌入的压缩包和卸载器生成文件名与 SHA-256 清单。用户电脑无需安装 Node.js。更新打包工具、压缩方式、程序名、安装范围或原生依赖时，核对[模板接入点](../build/nsis/hooks.nsh)、[登记字段](../build/nsis/registration.nsh)和旧版特有文件。
2. [安装时](../build/nsis/upgrade.nsh)先保留原程序，在目标目录旁新建 `<目标>.sp-txn\new`。磁盘须能同时容纳原程序、新程序和安装临时文件。按清单[验证目录与文件](../build/nsis/payload.nsh)，缺件或内容不符时仅重试一次。另一个安装范围已有程序、目录含未知文件或链接、临时目录已存在时停止，避免误删或覆盖。
3. 同目录升级先把原目录改名到 `<目标>.sp-txn\old`，再把已验证的新版移入原位置。更换目录时保留原目录。检查系统登记与安装后的文件，通过后才清理旧程序并更新安装包缓存。程序启动前就应完成检查。用户库、登录状态和存档不在安装器的恢复范围内。

[C045](versions/v0.6.1.md#c045-旧版安装清单) 从 v0.6.0 正式版升级时，仅在系统登记版本与原安装目录都匹配时识别这版的 [11 个可选文件](../build/nsis/legacy-0.6.0.json)。文件缺少时允许继续，存在时须逐个核对原始 SHA-256。旧目录检查包括安装前、切换前和清理前。新包与暂存目录不接受这些额外文件。新版打包排除 SQLite 工程文件和自动生成的 `app-update.yml`，保留 Windows x64 原生组件与应用内的更新检查。

[安装清单测试](../tests/windowsInstaller.test.ts)另存了这 11 项的合并摘要。复核时先对照[正式附件](versions/v0.6.0.md#正式附件和验收结果)验证安装包，解出原包中独有的 11 项。取相对于安装目录、以 `/` 分隔的路径和小写 SHA-256，按原始路径用 JavaScript 默认 `Array.prototype.sort()` 排序（区分大小写，按 UTF-16 码元顺序），组成二元数组列表。对 `JSON.stringify` 生成的 UTF-8 内容计算 SHA-256，不带换行。若与测试不符，回查正式包和路径，勿用待检查的清单本身更新预期值。

| 现场 | 处理 |
|---|---|
| 返回 0 | 仍须核对文件、快捷方式、卸载项、启动和重启。 |
| 受保护的升级返回 2 | 升级未完成。核对目标目录、登记版本、旧版快捷方式、安装包缓存和卸载器。确认文件完整后用原版读取合成档案，不先手工重装。 |
| 返回 3、意外中断或遗留恢复目录 | 不启动残缺程序，不删除或覆盖 `.sp-txn`。保留原目录、`old`、`new` 和登记信息，区分哪份是完整旧版。先解除文件占用并核对记录，再决定手工恢复。脚本不接管已有恢复目录。 |

#### 在新沙盒复测恢复

C052 按**旧版正式安装器的 SHA-256** 选择场景。版本号相同的本地重打包不能代替正式附件。先核对来源和[正式版记录](versions/README.md)，再用[恢复脚本](../scripts/check-installer-recovery.mjs)实测。每行的文件数均另加卸载器。

| 旧版 Windows x64 安装器 | 文件数 | 可用场景 |
|---|---:|---|
| [v0.6.1](versions/v0.6.1.md#正式附件) | 138 | 本轮升级起点。失败恢复、同路径、改路径和缺件修复 |
| [v0.6.0](versions/v0.6.0.md#正式附件和验收结果) | 149 | 同上，另含 11 个旧版专有文件。复现 C049 时用它升级至 v0.6.1 |
| [v0.5.9](versions/v0.5.9.md) | 140 | 仅失败恢复 |

v0.6.0、v0.6.1 全新安装后还会核对整份文件清单的摘要。增加基线时，先解开已核验的正式安装器内的 `app-64.7z`。按上面 11 项清单的算法对**全部解出文件**的相对路径和 SHA-256 排序并计算摘要，不计 NSIS 另写的卸载器。对照新旧文件差异，确认旧版独有文件的处理、额外文件保护、缺件修复与故障注入仍适用。更新脚本和[专项测试](../tests/windowsInstaller.test.ts)，再用新沙盒验证。

每项使用全新的 Windows Sandbox x64，默认账户，关闭联网。只读映射准备好的输入目录，复制到沙盒本地后执行。准备 Node.js 26 x64、`scripts/check-installer-recovery.mjs`、旧版正式安装器和不同的新版安装器。以下示例将新版副本命名为 `candidate.exe`，用独立核实的新版 SHA-256 替换占位符。

~~~powershell
.\node.exe .\scripts\check-installer-recovery.mjs .\Steam-Picker-0.6.1-win-x64-Setup.exe .\candidate.exe '本轮安装包的SHA256'
~~~

脚本先在中文路径安装旧版，再分别模拟暂存时连续两次缺件、目录切换后缺件。两版的 `d3dcompiler_47.dll` 和 `vulkan-1.dll` 必须各自摘要相同，更新 Electron 后先重新核实。两次失败均应返回 2，移走次数分别为每份 DLL 两次、一次。未命中故障不能算通过。确认原文件、卸载器、注册项、快捷方式及缓存与升级前一致，最后卸载测试副本。保留输出后关闭沙盒。

#### 在新沙盒复测成功升级

每个场景重新开一个离线沙盒。除上面的输入，另按仓库相对路径放入 `package.json` 和[文件核对脚本](../scripts/check-windows-payload.mjs)。`package.json` 取自新版打包提交，两份脚本取自同一验收提交。准备同一次构建的 `win-unpacked`。若只有正式附件，从已核对来源及摘要的新版安装器解出 `app-64.7z`，再完整解到空的 `win-unpacked` 目录。

~~~powershell
.\node.exe .\scripts\check-installer-recovery.mjs .\Steam-Picker-0.6.1-win-x64-Setup.exe .\candidate.exe '本轮安装包的SHA256' --upgrade same --reference .\win-unpacked
~~~

| `--upgrade` | 各用一个新沙盒 |
|---|---|
| `same` | v0.6.1 临时放入与 v0.6.0 完全一致的更新配置，v0.6.0 则改写原配置。再分别加入额外文件和目录链接。每次应返回 2 且保留现场。撤回测试改动后同目录升级应成功。 |
| `move` | 改到另一个中文目录，核对原目录已清理，登记、卸载和快捷方式均指向新位置。 |
| `repair` | 两版均移走两份图形 DLL。仅 v0.6.0 另移走原更新配置。升级后两份 DLL 应补齐。 |

新版必须与参考目录逐文件一致，另有卸载器。检查 v0.6.0 独有的更新配置和 SQLite 构建目录没有残留，核对新旧路径旁的 `.sp-txn`、系统登记、两个快捷方式、安装包缓存和卸载结果。此脚本不启动应用。恢复后的启动、档案和旧批次读取另用合成库核对。

## 3. GitHub 手动工作流

在 Actions 中选择 Prepare Windows release，输入与包版本一致的 `vX.Y.Z`。日常验证和发布准备使用不同工作流。选项决定是否生成公开证明以及是否写入草稿。

| 目的 | 分支 | `attest_preview` | `create_draft` | 结果 |
| --- | --- | --- | --- | --- |
| 只检查打包 | main | 关闭 | 关闭 | 保留 7 天的 `verified-packages` |
| 公开试验来源证明 | main 或 ci/ 开头的分支 | 开启 | 关闭 | 同一组附件和公开证明，不创建标签或 Release |
| 准备正式版草稿 | main | 无需开启 | 开启 | 已有标签必须指向本次提交，三项证明验证成功后才创建草稿 |

1. 试验前确认可以公开工作流、提交与文件摘要。公开仓库的证明使用 Sigstore 透明日志。即使删除构建附件或草稿，已经写入的公开记录仍会保留。试验生成的文件只用于验证。不把旧版附件下载回来重新声明生成来源。
2. Windows 任务执行完整测试和打包，仅有读取代码的权限。独立的 Linux 任务通过本次上传返回的唯一 ID 下载同一份产物，校验压缩包摘要、三项文件名及完整校验清单。只有该任务拥有生成证明的 OIDC 与证明写权限，不安装项目依赖或运行 EXE。
3. [官方 attest 操作](https://github.com/actions/attest)在一份 SLSA 构建证明中记录安装版、便携版和 `SHA256SUMS.txt` 的摘要。工作流逐个验证签名、仓库、工作流、GitHub 托管环境、来源分支和提交。Actions 摘要可打开证明详情。失败时不要改用本地同名文件。
4. 仅在获得发布授权后，为验收过的 main 提交创建并推送标签，再从同一提交手动准备草稿。创建草稿的任务单独取得仓库写权限，重新下载同一产物并校验已证明的清单、两个 EXE、标签及现有发布。附件仍是三项。若上传中断，请先核对现有草稿，勿覆盖附件。
5. 在草稿中检查文件和证明链接，按下方命令复核实际下载的文件。不同运行可能生成不同字节，试验记录不能代替草稿的验证。由维护者决定是否公开发布，工作流不会自动发布。发布后核对 [Latest](https://github.com/mM513084743/steam-picker/releases/latest)、下载内容和应用内检查更新，回填[版本档案](versions/README.md)、[当前进度](CURRENT.md)与[任务板](../TASKS.md)。

### 正式发布后的检测通知

C067 · 从 v0.7.0 开始，维护者公开正式版后，已有发行工作流通过 GitHub 的 `released` 事件通知官网。标签推送、草稿、预发布、开发版和手动打包不送检。预发布转为正式版后才可处理。原有的打包、证明和人工发布步骤不变。

- 公开仓库的 `release-notify` 环境只允许版本标签。它只向官网传递发布编号、标签和提交号。令牌只需官网仓库的 Actions 写入权限。不要放入客户端密钥、送检密钥或部署令牌。
- 官网从 GitHub 独立核对公开发布、版本、来源证明和校验清单。只允许将该版 Windows x64 安装版和便携版两个原始 EXE 交给 VirusTotal 公开分析。已有报告直接复用。清单、安装包解出的文件、源码、日志和用户数据均不送检。公开样本可能由安全厂商和研究人员共享。
- 通知成功只说明请求已送达。查看官网仓库的检查记录，核对报告、预览和正式站。文件被替换、报告不完整或有告警时暂停自动上线。恢复前先复核原因，重跑原工作流即可重新查重，勿重新发版或替换附件。

<a id="verify-provenance"></a>

## 4. 验证下载文件的构建来源

适用于发布说明中提供「GitHub 构建来源证明」的版本。原有 v0.5.9 发布早于这项功能，继续按 [SHA-256 说明](../README.md#下载与安装)核对。即使后来用相同版本号进行了试验，那份证明也只对应试验时构建的文件。

在下载目录用 PowerShell 运行以下命令。先安装新版 [GitHub CLI](https://cli.github.com/)，按提示完成 GitHub 登录。这里无需 Steam 登录或 API Key。输入实际版本标签和文件名，安装版、便携版、校验清单可分别验证。

~~~powershell
$repo = 'mM513084743/steam-picker'
$tag = Read-Host '输入发布页上的版本号，含开头的 v'
if ($tag -cnotmatch '^v[0-9]+\.[0-9]+\.[0-9]+$') { throw '版本号格式不正确' }
$file = Read-Host '输入当前目录中下载文件的完整名称，含扩展名'
$names = "Steam-Picker-$($tag.Substring(1))-win-x64-Setup.exe", "Steam-Picker-$($tag.Substring(1))-win-x64-Portable.exe", 'SHA256SUMS.txt'
if ($file -cnotin $names -or !(Test-Path -LiteralPath $file -PathType Leaf)) { throw '请检查版本和文件名' }
$commit = gh api "repos/$repo/commits/refs/tags/$tag" --jq .sha
if ($LASTEXITCODE -ne 0 -or $commit -notmatch '^[0-9a-f]{40}$') { throw '无法确认发布标签' }
gh attestation verify $file --repo $repo --deny-self-hosted-runners `
  --signer-workflow "$repo/.github/workflows/release.yml" `
  --source-ref refs/heads/main --source-digest $commit `
  --predicate-type https://slsa.dev/provenance/v1
if ($LASTEXITCODE -ne 0) { throw '未能核实文件来源，请先暂停运行' }
~~~

验证会读取本机文件并用其摘要查询 GitHub，不上传 EXE。请确认结果来自本仓库的 `release.yml`、`main` 与对应版本提交。网络故障、文件被改动或该版没有证明都可能导致验证失败。请先检查下载地址、版本和校验清单，保持系统防护开启。

[构建来源证明](https://docs.github.com/en/actions/concepts/security/artifact-attestations)帮助核对文件由哪个工作流和提交生成。它不等同于 Windows 发布者代码签名，也不能保证程序没有安全问题。
