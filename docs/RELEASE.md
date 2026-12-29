# Windows x64 验证与发布

日常验证使用 [Verify](../.github/workflows/verify.yml)，发行准备使用 [Prepare Windows release](../.github/workflows/release.yml)。前者只读，后者默认只生成附件，只有勾选草稿时独立任务才获取写权限。

## 1. 开发与集成

在项目根目录核对分支与提交。使用 [.node-version](../.node-version) 对应的 Node.js 和 Windows x64。以下命令用于新的干净工作树。

~~~powershell
npm ci
npm run doctor
npm run verify
~~~

- 在没有 Visual Studio 编译工具的 Windows x64 开发机，若 npm 对锁定的 better-sqlite3 13.2.0 误触发 node-gyp，可在新的验收目录执行 `npm.cmd ci --ignore-scripts`，再运行 `node .\node_modules\electron\install.js`。该版 SQLite 模块已附带预编译文件。此方法跳过依赖的安装脚本，仅用于本地验证。仍需用 doctor 和 verify 实测原生模块、构建与桌面功能，发布沿用上面的标准流程。
- doctor 检查本地分支、依赖、SQLite 加载和资料一致性。工作树落后数按已有引用计算，必要时先运行 `git fetch origin`。
- verify 顺序检查文档链接、包和锁文件版本、更新日志及下载地址、类型、单元测试、构建和 Electron 合成档案。单独重跑可用 `npm run docs:check`、`npm run test:desktop`。
- [桌面脚本](../scripts/picker-smoke.mjs)使用独立临时用户目录。分组、音效和布局专项可按需设置 `$env:PICKER_GROUPS='1'`、`$env:PICKER_AUDIO='1'` 或 `$env:PICKER_LAYOUT='1'`。额外的隐藏窗口、掌机尺寸与开包内存复测命令见[核心专项](CORE_LAB.md)。常规 CI 不上传个人库、不使用真实 Steam 登录或个人快照。
- 功能分支向 develop 提 PR，发布前由 develop 向 main 提 PR。检查名为 Windows verification。变更涉及跨端接口时使用[协作步骤](TEAM.md)。

## 2. 准备版本与本地验证

1. 确认目标版本与授权。使用 `npm version X.Y.Z --no-git-tag-version` 同步更新两个包文件，修改 [README](../README.md) 下载链接和 [CHANGELOG](../CHANGELOG.md) 最上方的二级标题与说明。核对[项目许可](../LICENSE)和[第三方声明](../THIRD-PARTY-NOTICES.txt)。
2. 在干净环境运行 `npm run release:prepare`。它先执行 verify，再用[打包脚本](../scripts/release.mjs)生成独立 release-auto 目录。脚本优先使用本地 release 目录的 StdUtils 1.14 源码包，否则从声明所列上游下载。SHA256 不匹配时停止，升级插件时重新核实许可与摘要。
3. 两个安装载荷均需核对程序、app.asar、许可、第三方声明和附带源码包。目录版再跑一次合成档案冒烟。通过后 deliver 目录中只有安装版、便携版和 SHA256SUMS.txt。勿上传整个工作目录。
4. 在目标 Windows 环境分别体验安装、升级、便携启动、SQLite、主题和音效。目录版测试不能证明安装及升级路径已验证。两种包默认共用个人数据，使用隔离的测试账号。
5. 准备流程不会推送标签或公开发布。试打包时不要覆盖已有版本。

## 3. GitHub 手动工作流

- 在 Actions 选择 Prepare Windows release，分支选择 main。输入与包一致的 vX.Y.Z。保持 create_draft 关闭即可在 Actions 下载 verified-packages，保留 7 天。
- 仅在取得发布授权后，为验收过的 main 提交创建并推送对应标签。再次手动触发并勾选 create_draft。已有 Release、标签缺失或指向不同提交都应停止。该流程始终只创建草稿。第二次构建可能产生不同字节，最终以草稿所附文件重新验证。
- 检查草稿中的说明、未签名提示、三项附件及其哈希，通过后由林决定公开发布。若创建或上传中断，先检查草稿内容，不覆盖已有发布。
- 发布后核对 [Latest](https://github.com/mM513084743/steam-picker/releases/latest)、下载内容和应用内检查更新。回填[版本档案](versions/README.md)、[当前进度](CURRENT.md)与[任务板](../TASKS.md)。
