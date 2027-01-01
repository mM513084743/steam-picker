# 工程验收与回归

C037 · 2026-12-31 · Codex · 基于 [C034 集成验收](POOL_HANDOFF.md#集成验证)，整理前产品提交为 `34fa93d`。本轮不增加面向玩家的新入口，不改六套皮肤、概率公示和实际稀有度分布，不动数据库表结构、账号、备份位置和版本号。正式版状态与下一步见[当前进度](CURRENT.md)。

C038 的[复核修复](#c038-复核修复)在 C037 之后，另列归属、数据兼容和桌面实测。

C039 新增[从 v0.5.9 升级与恢复的复测步骤](versions/v0.6.0.md#复测旧版升级)，覆盖旧档、旧版授权隔离、完整模式万款游戏库及日历跨页核对。

## 日常怎么验收

1. 在即将测试的检出运行 `npm run acceptance`。它列出提交、提交中的版本号和未提交文件，单独运行只报告现状。用 `npm run acceptance -- --ref <提交>` 对比本地已知的版本。旧检出缺少工具时，在新检出运行 `node scripts/acceptance.mjs --repo <旧目录>`。
2. Windows 与 WSL 没有共同引用时，在 Windows 验收检出的 PowerShell 运行下方命令。两端各自读本机 Git，只传已提交文件指纹和状态清单。命令会列出未提交文件名，留在本地核对。产品、构建输入和验证代码的差异会返回非零状态，只有文档不同时仍可测代码，文档需另查。未纳入 Git 的依赖和构建产物由下一步验证。
3. 两端分别运行 `npm run doctor` 和 `npm run verify`，各用本机依赖。默认验证已包含合成档案的桌面、极简和抽卡关键操作。只重跑抽卡关键操作时，先 `npm run build`，再 `npm run test:picker`。桌面测试把临时档案与截图分开。`PICKER_OUTPUT` 指定截图目录，未指定时保存在独立临时目录。桌面和抽卡专项在关闭后只清理本次新建的合成档案，调试可设 `SMOKE_KEEP=1` 保留它。更广的桌面专项见[按改动选回归](KNOWN_ISSUES.md#按改动选回归)。
4. `npm run build:page` 默认只写 `dist/page`。完整构建和单独执行 `npm run build:main` 都会先生成所需脚本。桌面和安装目录都从那里读本次生成的脚本。只有单独更新仓库里的三份导出脚本时才用 `npm run build:page -- --export`，完成后检查 `resources` 的差异。

```powershell
$baseline = wsl.exe -d Ubuntu-24.04 -u lin --cd /home/lin/src/steam-picker --exec bash -lc 'npm run --silent acceptance -- --json'
if ($LASTEXITCODE -ne 0) { throw '无法读取 WSL 开发基线' }
$baseline | node.exe scripts/acceptance.mjs --compare
if ($LASTEXITCODE -ne 0) { throw '请先核对两端差异' }
```

[比对工具](../scripts/acceptance.mjs)按 Git 对象、路径和文件模式核对代码，工作区按 Git 配置转换换行符时也能比对。即使同名分支、同一版号或同一提交，也要核对暂存、未暂存和未跟踪的代码。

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

## 验收证据

**复核范围**　C034 的功能和测试先在 `7fe38a6` 收口。C037 的代码范围为 `git diff 7fe38a6..a8530c3`。`eb8c74e` 通过第一轮完整桌面专项，随后 `c701a1e` 调整主进程构建顺序，`04ed195` 和 `d845dca` 隔离测试目录并补齐 Windows 启动失败的检查。`0ca099f` 和 `f24edf5` 处理 3D 回退延迟。Windows 验收又发现图片去重问题，另用两笔提交修复。没有带入 UI 工作树里尚未提交的原型。

| 之前能复现的情况 | 处理和复测 |
|---|---|
| 同名开发分支可能对应不同版本，旧检出尚有未提交文件。 | `1b0152c` 在 Windows 旧目录 `634504b` 识别出版本、产品与测试差异，返回非零状态。临时仓库用例覆盖两端未提交的代码、中文文件名、纯文档提交与独立历史。 |
| 旧构建会改写跟踪的书签脚本。旧目录的 `dist/page` 可能只有页面 API，单独重建主进程后缺少浏览器导出脚本。 | `058d879`、`c701a1e` 将生成物放在 `dist/page`，主进程构建会准备全部文件。以只保留旧 API 的目录复测，三份输出与完整构建一致，只有显式导出才更新独立副本。 |
| 完整模式桌面测试退出后留下合成档案和浏览器缓存。 | `04ed195` 把截图与档案分开保存。Windows 缺可执行文件时 Playwright 会提前退出，`d845dca` 改为启动前先检查。模拟启动失败时只清本次目录，保留先前的目录和指定的输出。另在两端用独立临时目录验收到退出，未留下合成档案。 |
| 模拟「保存并抽」失败，原先偏好已经变更，历史没有新增。 | `9add827` 把原来两次写入并为一次事务。SQLite 触发器故障和重复批次都回滚。Electron 里从三款完全随机改成四款智能加权，故意拒绝写入，旧偏好、历史和最近记录未变。草稿仍可编辑，重试只新增一批。 |
| 跳过后补卡，等待中点确认或恢复历史会丢撤销。确认失败也会丢撤销，保存确认时还能改选。 | `eb8c74e` 在补卡结束后开始 8 秒撤销计时。确认时禁止改选和右键改动，历史可浏览，恢复需等写入结束。桌面验证补卡、恢复、确认分别失败时仍能撤销，连续锁卡按序写入。合成组件另测等待超过 8 秒的失败和连续五次锁定、解锁。 |
| 3D 初始画面已出现，但切到特写后画面迟迟未更新。 | `b1f4a11` 在每次切换后核对阶段和游戏。可见窗口超时回到列表，隐藏时不计，卸载时解除监听。模拟 120 次正常切换、旧帧晚到、前后台与加载中断，未见误报或重复报错。Windows 三次停止绘制均在约 18.3 秒恢复列表，两次模拟图形上下文丢失也能恢复。连续五次重试均保留组内搜索词和选择，历史未新增。回到列表后没有残留的封面 Worker，重试后只有一个。 |
| 计时器已超时，列表还要等约一分钟才出现。 | WSL 用 1,200 款合成游戏复现。从宿主请求移除子页到子页开始清理耗时最久。取消清理的对照试验没有缩短延迟。保留资源清理，[限制积压的绘制](../src/renderer/shelf/frameQueue.ts)，先等一帧完成，能在 100 毫秒内完成时最多排三帧。 |
| 目标帧刚提交，显卡一直没有确认画完，等待却已结束。 | 模拟特写、成员和浏览的目标帧永远未完成。另在 Windows 隔离测试构建里，只让特写目标帧的同步检查持续超时。修复前 22 秒仍误报画面已显示。[改为完成后才确认](../vendor/rhine/entry.ts)，旧帧不能结束新选择的等待。模拟第 17,999 毫秒才完成仍可显示，连续换选、返回同一款和卸载均通过。修复后约 18.3 秒回到列表。重试保留选择，没有新增抽卡。 |
| Windows 的两份相同海报有时未被识别为重复文件。 | `3b92afa` 修复[文件编号比较](../src/main/coverCache.ts)。用临时文件复现 NTFS 的两个独立编号被普通数字舍入成同一个值。改用完整编号和纳秒时间戳复核，仍逐字节比对。Windows 同类实测正确报告一份重复，只清理自有副本。硬链接和比对中更换的文件会保留。 |
| 预览后，Steam 应用或哈希子目录变成指向原图的链接。此时仍能读到原图，却无法在下次扫描中重新找到它。 | `a8530c3` 删除前[检查子目录](../src/main/steamArtwork.ts)。WSL 独立重跑 96 个合成场景均通过，此前失败的 6 例现在保留原图和副本，重扫后仍可离线取图。 |

**拆分对照**　`fed82a1`、`1e36892`、`5772011` 分离[批次规则](../src/core/pickerRound.ts)、[历史列表](../src/renderer/pages/PickerHistory.tsx)和[快捷键](../src/renderer/pages/pickerShortcuts.ts)。基于 `9add827` 的抽选回放两轮各 16 组、283 次操作，包含 224 批长历史与失败重试，结果一致。快捷键新旧实现对照 27,648 组，焦点、弹窗和重复键处理一致。`fbe8c1d` 开始把故障复现放进默认验证。隔离测试入口仅在合成档案下启用。

**整理后的规模**　从 `7fe38a6` 到 `a8530c3`，[抽卡页](../src/renderer/pages/PickerPage.tsx)由 1,680 行降到 1,516 行，[桌面测试入口](../scripts/picker-smoke.mjs)由 1,819 行降到 1,573 行。按 Git 增删行相抵，`src` 和 `vendor` 合计增加 243 行，`tests` 增加 605 行，`scripts` 增加 376 行。没有新增依赖。锁卡、历史和按键的判断现在可以独立测试，桌面测试负责复核它们和界面的连接。

**下一次整理建议**　抽卡页仍同时管理写入顺序、撤销期限和翻卡动画。下次改补卡或锁卡时，可先把写入和撤销的状态变化抽到同一个模块，用已有的延迟与失败测试锁定行为。动画与焦点继续留在页面，避免再把视觉改动和落库逻辑放在同一批提交里。

### 两端结果

2026-12-31，Node 26.15.0，两端独立安装依赖。两端均在 `a8530c3` 复验。所有桌面流程使用合成档案，启动与安装请求由测试拦截。

- Windows 本机缺少所需 C++ 工具链，在独立验收目录执行 `npm.cmd ci --ignore-scripts` 后单独重建 Electron、esbuild 和 electron-winstaller，SQLite 使用锁定版本的预编译模块。WSL 使用临时运行库和字体配置，`PICKER_HEADLESS=1 PICKER_SWIFTSHADER=1`。没有改系统安装或发布流程。
- 两端 `npm run doctor`、`npm run verify` 通过。共 59 个测试文件，WSL 502 项通过，Windows 495 项通过、7 项按平台跳过。跳过项为 Linux 安装扫描 6 项及非 Windows 的存档符号链接检查 1 项。默认验证包含万款游戏的极简搜索与切换。
- 两端 `PICKER_AUDIT=1` 通过。Windows 另跑 `PICKER_LAYOUT=1 PICKER_DECK=1 PICKER_GROUPS=1 PICKER_LOW_MEMORY=1 PICKER_AUDIO=1`，以及 1,200 款正常收藏架与单独的停帧恢复。WSL 和 Windows 独立构建的 161 个文件相对路径及 SHA-256 全部相同。与较早的 `eb8c74e` 构建比较，两端都只有主进程脚本、收藏架脚本和收藏架入口页面发生变化。
- Windows x64 未签名目录包内，161 个构建文件各一份且逐字节一致，包括三种导出脚本和收藏架。许可文件保留，没有合成测试脚本。直接运行目录包通过卡池、偏好、历史和 1,200 款收藏架专项。此项关闭了签名和可执行文件图标、元数据编辑。打包工具提示缺少作者字段。未生成安装版或便携版。Windows 本机只读核对 Steam 客户端、游戏库路径和安装清单，未读取个人档案或启动游戏。
- WSL 软件渲染下用 1,200 款合成游戏复现特写停滞，回退后仍选中原游戏。点击特写到看到列表的耗时从约 80 秒降至 20.5 秒（`f24edf5` 的两次对照为 18.9 和 22.2 秒），详情见[已知限制](KNOWN_ISSUES.md)。
- Windows 另用 1,200 款合成游戏，在 1080 × 680 窗口和实测 1920 × 1081 视口对比 `d845dca` 和 `a8530c3`。切入特写和连续换选均约每秒 60 次绘制。停在特写时分别为 31.1 → 31.1 和 40.8 → 41.2，停在组内列表时为 38.4 → 38.5 和 51.4 → 49.6。统计发出 WebGL 绘制的动画帧，只代表本机短时采样，不能推算显示器实际刷新率。

**未测项**　仍需用真实大库存、长期运行的低配设备和 SteamOS 真机复核。未启动真实游戏，未测试全新安装。

## C038 复核修复

2026-12-31 · Codex · C034 卡池与 C037 整理后的联合复核。原始范围为 `4444228..7fe38a6` 和 `7fe38a6..a8530c3`。初审 `596f0e9` 只比 `a8530c3` 多文档。修复范围为 `596f0e9..c5de9d6`，没有新增依赖、改变五档抽样规则或修改发布版本。

| 发现 | 修复与复现依据 |
|---|---|
| R1、R3 · 暮色禁用主按钮近乎不可读，悬停又高亮。最终页等待 Steam 时也丢失实底。 | `1fddd3b`、`67555bf` 统一设置和确认页禁用外观。[六主题窗口检查](../scripts/picker-visuals.mjs)用真实禁用条件和拦截的启动请求验证文字、底色和悬停。 |
| R2 和中文回查 · 空组占据私藏入口。过滤入口后，已存空组又会被误标为全库。 | `1fddd3b`、`a60ea13` 让目录匹配和原有范围分别判断。Windows 复现切池后仍为零候选。修复后可主动移除范围，目录不选中别组。见[桌面回归](../scripts/picker-ownership.mjs)。 |
| 中文审校 · 归属未知被当作共享，导入预览、筛选和抽选随之失真。 | `40b9503`、`5e8ee58` 统一三种来源，补充明确许可与新旧数据库备份验证。18 款合成游戏各占 6 款，仅家庭共享时抽尽六款无串入。 |
| R4、R5 · 只同步时长漏记已有游戏的明确许可。迁入空档案后 90 分钟变为未知。 | `fc8658d` 在同一事务补证，按[归属与时长约定](DECISIONS.md#d20--2026-12-31--游戏归属和精确时长)保留两份数据。两项先用回归复现，再验证迁移、0 分钟、异账号、旧文件、已有 120 分钟优先和整笔回滚。 |
| R6 和中文审校 · 选「此情景不再抽卡」后补卡失败却提示撤销，另有写入失败只返回底层错误。 | `e9e3878`、`67555bf`、`c5de9d6` 按已生效的操作提示恢复方式。[失败回归](../scripts/picker-critical.mjs)实际恢复排除项，模拟暂停、撤销、批量恢复、启动记录失败。启动已经请求时不引导重复调用。 |
| 中文审校 · 摇包等级与公示不对应，流体角标缺失，下一轮计数和本批张数容易混淆。 | `c945fb9`、`e9e3878` 按保存的等级显示，补足角标，明确本轮可抽、剩余和新一轮可抽，区分权重和概率。六套沉浸卡面逐档核对文字与无障碍名称，切换外观保留批次。 |
| 3D · 旧帧、等待和组内搜索恢复缺少实测，停帧被统称为加载失败。 | `491abff` 每次切换独立确认目标帧，约 1 秒后提示，18 秒未显示时退回列表。Windows 模拟首次无 WebGL、组内和特写停帧，后两项实测分别在 18.252 秒和 18.303 秒后回退，重试保留选择，组内保留搜索词，无额外抽卡。 |

**独立复核范围**　大肥鱼在 `491abff` 通过 517 项单测，核对 R1、R2 和收藏架，提出 R3–R6。在 `fc8658d` 复跑 5 个文件的 64 项单测，逐项确认 R3–R6 已修复。Minmax M4 只读核对中文与操作路径，首轮四项在 `491abff` 解决，回查至 `fc8658d`，剩余个人状态和启动记录提示由 Codex 在 `c5de9d6` 补齐。以下桌面验收由主开发执行，未把它计入两位的独立测试。

**双端实测**　`c5de9d6` 的 `npm run doctor`、`npm run verify` 均通过。共 60 个测试文件，WSL 通过 526 项，Windows 通过 519 项，跳过 6 项 Linux 安装扫描和 1 项符号链接检查。两端均完成构建、默认桌面、极简和抽卡关键回归。Windows 另跑 `PICKER_AUDIT=1`、布局与低内存等扩展专项，以及 `PICKER_SHELF_RECOVERY` 的 `initial`、`members`、`inspect` 三种情况，均通过。

**验证边界**　两端分别安装依赖，以 `npm run acceptance` 比对产品和测试。详见[卡池桌面记录](POOL_HANDOFF.md#c038-桌面复核)。仅用隔离的合成档案、临时数据库、模拟 API 及被拦截的 Steam 请求。没有读取个人备份，未实测在线授权、真实大库存、游戏启动、低配设备长期运行、SteamOS 或新安装包。

## Rhine Lab Dashboard 能借鉴什么

参考 [Rhine Lab Dashboard V2.3.2](https://github.com/Hanamiya-ruruka/Rhine-Lab-Dashboard/tree/2026fef0ecb7443c3a8abc8ffe4434b49c4dbac7)。以下是源码和说明核对，未安装或运行对方客户端。我们的目标仍是整理自己的库、尽快选出今天玩的游戏。

| 对方的做法 | Steam Picker 可以怎么用 |
|---|---|
| [悬停统计定位游戏](https://github.com/Hanamiya-ruruka/Rhine-Lab-Dashboard/blob/2026fef0ecb7443c3a8abc8ffe4434b49c4dbac7/readme_CN.md#L86-L95)，[入账前预览影响](https://github.com/Hanamiya-ruruka/Rhine-Lab-Dashboard/blob/2026fef0ecb7443c3a8abc8ffe4434b49c4dbac7/readme_CN.md#L97-L105) | 最值得先试的界面细节是把数字落到具体游戏。改偏好时，[现有提示](../src/renderer/pages/PickerSettings.tsx)会说几款锁定的游戏不符合新条件。可以让鼠标悬停和键盘聚焦都能查到会保留、会移出的游戏名。预览期间不写入、不抽卡。此项为建议，尚未实现。 |
| [只保存可编辑字段](https://github.com/Hanamiya-ruruka/Rhine-Lab-Dashboard/blob/2026fef0ecb7443c3a8abc8ffe4434b49c4dbac7/web/rhine-settings.js#L3-L19)，[保存失败留住草稿](https://github.com/Hanamiya-ruruka/Rhine-Lab-Dashboard/blob/2026fef0ecb7443c3a8abc8ffe4434b49c4dbac7/web/rhine-settings.js#L126-L152) | 打开偏好后仍可能有锁卡或历史变化。保存时重新核对有效锁卡，失败保留输入，重试只产生一批记录。 |
| [切页时只让可见行入场](https://github.com/Hanamiya-ruruka/Rhine-Lab-Dashboard/blob/2026fef0ecb7443c3a8abc8ffe4434b49c4dbac7/web/rhine-pages.js#L3-L24)，[失去图形上下文原地回退](https://github.com/Hanamiya-ruruka/Rhine-Lab-Dashboard/blob/2026fef0ecb7443c3a8abc8ffe4434b49c4dbac7/web/rhine-pages.js#L173-L205) | 切主题、补封面、恢复图形时保留同一批卡、选中项和键盘焦点。长列表在刷新时保持位置，不重播整页动效。 |
| [把累计时长和逐次观察分开](https://github.com/Hanamiya-ruruka/Rhine-Lab-Dashboard/blob/2026fef0ecb7443c3a8abc8ffe4434b49c4dbac7/readme_CN.md#L144-L157)，[区分未采样、过期和失败](https://github.com/Hanamiya-ruruka/Rhine-Lab-Dashboard/blob/2026fef0ecb7443c3a8abc8ffe4434b49c4dbac7/web/rhine-settings.js#L471-L493) | 统计页写清数据来源和更新时间。累计 300 小时不能推出最近 30 天每天玩多久。点过启动与真正玩过也要分开。 |
| [故障和跨日回归](https://github.com/Hanamiya-ruruka/Rhine-Lab-Dashboard/blob/2026fef0ecb7443c3a8abc8ffe4434b49c4dbac7/tools/check-resilience.cjs#L22-L108)覆盖写入失败与图形丢失，另有[唤醒和跨年用例](https://github.com/Hanamiya-ruruka/Rhine-Lab-Dashboard/blob/2026fef0ecb7443c3a8abc8ffe4434b49c4dbac7/tools/check-resilience.cjs#L145-L224) | 用合成档案控制响应顺序，验证保存中连按、失败重试、休眠后第一次操作以及日历归属。日期按本项目本地日界线。 |
| [恢复到新目录再切换，主动关闭敏感服务](https://github.com/Hanamiya-ruruka/Rhine-Lab-Dashboard/blob/2026fef0ecb7443c3a8abc8ffe4434b49c4dbac7/src/RhineTerminal.Storage.cs#L98-L115) | 以后做存档守护时先验证副本，恢复不能自动打开网络上传、助手或自启动。此项留在实验范围。 |

**取舍**　它用[同一组玻璃片](https://github.com/Hanamiya-ruruka/Rhine-Lab-Dashboard/blob/2026fef0ecb7443c3a8abc8ffe4434b49c4dbac7/readme_CN.md#L15-L21)把日常、账本和时长三页串起来。我们适合让同一款游戏的封面、名称和选中位置贯穿库存、结果和历史。保留本项目的六主题、极简模式和窄屏入口。对方[说明](https://github.com/Hanamiya-ruruka/Rhine-Lab-Dashboard/blob/2026fef0ecb7443c3a8abc8ffe4434b49c4dbac7/readme_CN.md#L5-L10)重点适配 3440 × 1440、125% 缩放，长按时钟这类隐藏入口不适合承载我们的主要动作。自动进程监视、账本和常驻服务没有纳入本轮。对方[代码使用 GPLv3，素材另有权利说明](https://github.com/Hanamiya-ruruka/Rhine-Lab-Dashboard/blob/2026fef0ecb7443c3a8abc8ffe4434b49c4dbac7/readme_CN.md#L357-L363)，本项目采用 PolyForm Noncommercial。本轮没有引入对方代码、图片、字体或音频。
