# 开包行为与接口

抽选产生结果，演出负责展示。普通换批与沉浸开包均可发起新批次，遵守相同的候选、锁定、历史与排除规则。单换、回看、从已有牌决选各自保持原有语义。任何动画结束或失败路径都不能重复抽取。

- [PickerPage](src/renderer/pages/PickerPage.tsx) 组织抽选操作。[PackReveal](src/renderer/pages/PackReveal.tsx) 管理主题场景、计时、手势、跳过、声音与清理。[ImmersivePackModal](src/renderer/pages/ImmersivePackModal.tsx) 管理沉浸界面。
- 普通演出由 `PackReveal.tsx` 中的 `createRevealScene` 依主题选场景。暮色与极光共用 [packSceneRefined.js](src/renderer/fx/packSceneRefined.js)，其余分别走 [像素](src/renderer/fx/balatroReveal.js)、[终末](src/renderer/fx/endfieldReveal.js)、[莱茵](src/renderer/fx/rhineReveal.js)、[流体](src/renderer/fx/appleReveal.js)。旧 `pages/packScene.js` 不在这条调用链中。
- 沉浸演出由 `ImmersivePackModal` 加载[内嵌舞台](src/renderer/public/fx-assets/prism-holo-pack/src/main.js)。像素、莱茵、流体可加载 [3D 模型](src/renderer/public/fx-assets/prism-holo-pack/src/vessel3d.js)。莱茵默认使用 `archive-assembly.glb` 光学档案盒。WebGL 或模型初始化失败时改用同一批次的浅色撕袋。低性能选项本身不等于模型失败。若常规使用时交替出现，先复核上下文和资源加载，保留降级路径。
- [普通音效](src/renderer/fx/soundEngine.js)与[沉浸音效](src/renderer/public/fx-assets/prism-holo-pack/src/sound.js)分开验证。C028 只恢复指定声音，范围见[现行决定 D16](docs/DECISIONS.md#改动前先对照)。
- 普通场景通过 `frame` 更新，`ptr` 与 `pull` 处理交互，`dispose` 回收资源。演出代码不读取 Steam、不写数据库。
- 验证自动与手动撕包、键盘和按钮跳过、连续触发、窗口缩放、离线、无 WebGL、减少动态效果。确认音效和静音偏好、动画帧、纹理、监听器与计时器的释放。
