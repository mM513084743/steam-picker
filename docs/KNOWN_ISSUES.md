# 已知限制与回归清单

本页区分已知限制、待核实问题和长期测试场景。回归条目不代表当前版本存在对应故障。

## 已知限制

- [C040-1](#问题登记) 本地 v0.6.0 RC1 安装器在 Windows 上多次漏写两份运行库。暂勿用它升级正式版。
- 升级到 v0.5.11 时，旧版未绑定档案的 API Key 需要重新填写。旧备份不会被自动改写，可能仍含旧的代理地址。已开启的共享时长信任也不会被批量重置。详见[安全说明](../SECURITY.md)及[回归记录](diagnostics-v0.5.11-audit.md#修复与回归)。
- 数据库备份的写入保护只协调遵守同一协议、访问同一文件系统的进程。同步盘的离线副本请各用独立文件名。若在最后替换时强制中断，可能留下 `.picker-lock` 目录，应用会停止替换。先确认没有写入者，详见[备份冲突处理](CORE_LAB.md#七项修复与验证)。
- Windows x64 发行文件未签名。下载时核对仓库、版本和 SHA256。安装版与便携版默认共用同一个数据目录，不能靠切换版本隔离测试。
- 浏览器文件导入受玩家保存的页面内容限制。无法确认归属或缺少关键字段时应提示重新导入，不能用家庭共享总量推算个人购买数。
- 清单解析中 `SizeOnDisk` 可能回落为 0。库存洞察接入前应检查如何区分缺失与有效零值。特性列表缺少「云存档」也需先判断数据完整性。
- Linux 虚拟显示环境没有 GPU 合成时，连续进入卡包会使 Chromium 可回收的共享缓存增长，默认配置触发工作集告警。低内存启动与 84 次回归见[核心专项](CORE_LAB.md)。真机 SteamOS 和游戏模式尚未验收。

- WSL 使用 SwiftShader 软件渲染时，收藏架切到特写可能停滞。在 Xvfb 和 WSLg 隐藏窗口均有记录。`207ebdc` 的 1,200 款合成库在 Windows 正常通过，WSL 两次切回列表，详见[卡池定稿验证](POOL_HANDOFF.md#定稿验证)。[C037](ENGINEERING.md#验收证据) 对可见窗口设置 18 秒等待期限。即使计时器如期触发，浏览器移除 3D 子页时可能还要等显卡处理完已提交的绘制。实测缩短了这段等待，仍不能保证 18 秒内完成回退。可在列表里继续浏览、重试 3D，或到「抽卡 → 外观」开启低性能模式。早期现场见 [C031](LAB_PREVIEW.md#桌面验证与限制)。Windows 正常路径与故障恢复分开验收，不据此推断 SteamOS 实机表现。

- 3D 卡盒无法加载时会回退为二维撕包。2026-12-30 在 WSL 隐藏窗口中，莱茵主题回退后曾卡在发牌阶段。[C039](versions/v0.6.0.md) 去掉莱茵和流体降级包装的实时背景模糊，保留渐变。原命令 `PICKER_HEADLESS=1 PICKER_AUDIT=backs npm run test:desktop` 已通过，另测 SwiftShader 和强制关闭 WebGL 的六主题。低端实体机体验仍待确认。[极简模式](MINIMAL_MODE.md)不加载卡包动画。

- Windows 的 3D 卡盒[专用显存检查](versions/v0.6.0.md#c040-候选验收)在 C039 和 C040 都出现过间歇性超限。安装版某轮第 4 次 232 MiB，第 16 次 442 MiB。另一次 60 次试验峰值 557 MiB，闲置后 323 MiB，模拟压力后 121 MiB。WebGL 上下文已释放，部分缓存可以回收，不能据此判定问题已消失。独立低配实体机仍待验证。
- 复测用 `PICKER_FX_MEMORY=3d` 运行 `npm run test:desktop`。每 4 次关闭等待 3 秒，用同一 GPU 进程的专用显存与第 4 次读数比较，增量达到 192 MiB 即告警。用 `3d-diagnose` 连续测 60 次并记录闲置及模拟压力后的数值，仍保留超限结果。低内存对照加 `PICKER_LOW_MEMORY=1`。不要用进程工作集代替显存。

## 按改动选回归

先从[现行约定](DECISIONS.md#改动前先对照)找到受影响的行为。下表使用已有用例，按任务取相关行。命令以 WSL 为例，桌面专项先构建当前提交，使用隔离的合成档案。用例名称见 [picker-regressions.mjs](../scripts/picker-regressions.mjs)。

| 改动 | 已有验证入口 | 还要直接核对 |
|---|---|---|
| 音效与开包 | `npm test -- tests/soundEngine.test.ts`，`PICKER_AUDIO=1 npm run test:desktop` | 三套普通保留旧音，另三套普通保留新音。六套沉浸逐一听，切换静音不补播。声音信号测试不能替代试听。 |
| 稀有度、皮肤和卡背 | `npm test -- tests/cardRarity.test.ts tests/pickerStyles.test.ts`，`PICKER_AUDIT=print,backs,flip npm run test:desktop` | 核对单抽、十连和不足十款的末包。六套皮肤的普通和沉浸都核对 UR 与非 UR。亮底、缺图、禁用、键盘焦点、低性能分别检查。 |
| 归属与同步 | `npm test -- tests/ownership.test.ts tests/localAndApiSync.test.ts tests/syncBoundaries.test.ts tests/databaseBackup.test.ts`，`PICKER_AUDIT=ownership npm run test:desktop` | 三种来源计数和实际抽取一致。仅同步时长不新增游戏。同账号可迁移精确分钟，普通文件和跨账号数据不赋予 API 时长。空分组不占入口，恢复后仍可主动退出。 |
| 完整模式卡池与通行证 | `npm test -- tests/poolBanner.test.ts tests/rendererInteractions.test.ts`，`PICKER_AUDIT=modes,pool,draft,visual npm run test:desktop` | 核对正常开包、快速直出、沉浸单次和旧偏好迁移。十连锁定缩到三连，满锁拦截不写历史。同档重抽核对新批次。带锁卡改偏好时核对历史、沉浸和快速结果。慢图和画布恢复要看窗口实际像素，另用原生窗口验证缩放。 |
| 写入、补卡和撤销 | `npm run test:picker`，`npm test -- tests/pickerStore.test.ts tests/pickerRound.test.ts tests/pickerShortcuts.test.ts` | 模拟写入停顿及失败。失败时原批次仍在，草稿可改，重试只增加一批。确认时不能改选，连续锁卡按顺序生效。跳过补卡失败可撤销，情景排除从筛选恢复。启动请求发出后记账失败不能提示再次启动。 |
| 抽卡、焦点、历史 | `PICKER_AUDIT=immersive,history,undo,focus npm run test:desktop` | 1080 × 680 延迟保存期间连按空格。跳过、回看、切换和撤销均不额外生成批次。新批次标识变化后再读结果。 |
| 分组与范围 | `npm test -- tests/groups.test.ts tests/shelf.test.ts`，`PICKER_AUDIT=group npm run test:desktop` | 用一个有三款游戏的分组搜到一款。收藏架搜索只改变显示，按组抽的范围仍是全组三款，再叠加已有排除条件。 |
| 3D 切换与回退 | `PICKER_SHELF_ONLY=1 npm run test:desktop`，另将 `PICKER_SHELF_RECOVERY` 分别设为 `initial`、`members`、`inspect` 跑 `npm run test:desktop` | 第一项走 1,200 款的正常流程。其余模拟 WebGL 不可用、组内或特写停帧。核对等待提示、组内搜索、当前选择与重试，不能产生新抽卡记录。用 `npm test -- tests/shelf.test.ts` 检查目标帧已提交但尚未画完的情形。 |
| 文案、寄语与极简 | `npm test -- tests/sceneCopy.test.ts tests/minimal.test.ts`，`PICKER_AUDIT=scene npm run test:desktop` 和 `npm run test:minimal` | 对照可见文字及无障碍名称，不能只检查 CSS 选择器能点。极简搜索应只从命中的可推荐游戏中抽，切回保留完整模式现场。 |

[C034](POOL_HANDOFF.md) 已在本地集成。Windows 使用 150% 等缩放比例时，离屏窗口可能跳过偶数高度，精确断点专项为测试进程固定倍率。Electron 离屏窗口调整大小时可能丢失未重画的加速画布图层。先设视口再验收恢复画面，原生窗口另测调整尺寸。

## 后续改动要保留的场景

| 涉及模块 | 检查点 |
|---|---|
| 快照与账号 | 空库、切换档案、不同归属、移除预览、备份失败中止，恢复前提示整库影响 |
| [C026 发布前回归](diagnostics-v0.5.11-audit.md#修复与回归) | 取消停止后续写入、时长独立取样、正文超时、授权归属与撤销、分组并发、同名历史、跨 200 批撤销、慢速翻牌、六套皮肤和键盘焦点 |
| [C025 核心专项](CORE_LAB.md#七项修复与验证) | 拒绝误覆盖、双进程备份、单层游戏存档、Linux 多库判断、旧卡情景缺失、基线损坏和极端日期 |
| 抽选 | 单换、整批、锁定、候选不足、历史返回、连点与跳过。普通和沉浸入口都能取新牌，扣减和历史只记录一次 |
| 主题、音效与分组 | 六主题明暗对比、矮屏、键盘焦点、Esc 逐层返回、3D 失败降级、音效开启与静音、回到原分组 |
| C002 图片清理 | 先预览重复数量和可释放的空间。只比对同一 AppID、同一图种的图片。删除前用完整文件编号和纳秒时间戳复核。文件变化、正在写入或 Steam 图片子目录变成链接时保留副本。只删软件缓存普通文件，不动 Steam。语言、分辨率或图种差异不自动清理 |
| 图片清理后续 | 缓存统计、内存、下载队列、离线回退、重复执行、中途取消、多档案共享。另测文件编号精度、硬链接、预览后换文件或目录。已有用例见 [steamArtwork.test.ts](../tests/steamArtwork.test.ts) |
| 网络与更新 | 断网、超时、限流、缓存过期、版本号比较及官方仓库链接。缺数据时保持库可浏览 |

## 问题登记

新增问题填写编号、发现版本、环境、最短复现步骤、预期与实际表现、影响范围、负责人、修复提交和复测结果。用合成数据复现。未复现项注明线索，不以未验证代替已关闭。

### C040-1 · Windows 安装目录缺两份图形运行库，阻塞发布

- 负责人为 Codex。v0.6.0 RC1，Windows x64，当前用户，隔离合成档案。用同一份安装包全新安装，或先装正式版 v0.5.9，再在同一目录升级。验收包括[安装目录逐文件比对和卸载](RELEASE.md#本地候选版)。
- 预期 138 个文件与目录版一致，另有可用的卸载器。初版曾报告成功却缺少 `d3dcompiler_47.dll` 和 `vulkan-1.dll`，同一安装包后来也完整安装过。短时占用后能重试成功，与持续丢文件分开记录。
- `dcb77d3` 增加完整比对。`9c422a1` 保留同路径升级的快捷方式选择，缺关键文件时重试并在仍缺失时返回 2。同包在 Windows 11 上最初四次均失败，间隔后一次全新安装和两次升级通过。未找到具体写入失败原因。覆盖升级时旧版可能已被移除，错误码不能保证自动恢复。两份文件均在安装包中，现场结果与[恢复边界](versions/v0.6.0.md#c040-候选验收)见版本记录。
- 已准备禁用网络的 Windows 沙盒和独立校验清单，离线预检通过。主机待手动重启，尚无沙盒安装结果。下次用相同摘要的安装包，在独立环境核对正常向导、静默安装、覆盖升级和失败后的恢复。记录安装时段、目标目录写入结果和系统具体提示，不要关闭防护。分别记录首次安装与后续重试。需确认新环境首次安装和升级的可靠性，再评估发布。
