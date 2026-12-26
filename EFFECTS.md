# 开包行为与接口

抽选产生结果，演出负责展示。普通换批与沉浸开包均可发起新批次，遵守相同的候选、锁定、历史与排除规则。单换、回看、从已有牌决选各自保持原有语义。任何动画结束或失败路径都不能重复抽取。

- [PickerPage](src/renderer/pages/PickerPage.tsx) 组织抽选操作。[PackReveal](src/renderer/pages/PackReveal.tsx) 管理主题场景、计时、手势、跳过、声音与清理。[ImmersivePackModal](src/renderer/pages/ImmersivePackModal.tsx) 管理沉浸界面。
- 暮色森林和棱镜极光共用 [packScene.js](src/renderer/pages/packScene.js) 的 `createPack`。其余主题由对应模块创建场景。具体延迟、速度与手动开包等待条件以组件为准。
- 场景通过 `frame` 更新，`ptr` 与 `pull` 处理交互，`dispose` 回收资源。演出代码不读取 Steam、不写数据库。
- 验证自动与手动撕包、键盘和按钮跳过、连续触发、窗口缩放、离线、无 WebGL、减少动态效果。确认音效和静音偏好、动画帧、纹理、监听器与计时器的释放。
