# 应用主题与卡包

实际取值见 [themeBundles.ts](src/renderer/fx/themeBundles.ts)。应用按档案恢复主题。开包设置还支持 `off`，关闭演出后仍应能正常抽选。

| 偏好值 | 显示名 | 检查重点 |
|---|---|---|
| forest | 暮色森林 | 暖金压纹、松林剪影与琥珀色撕口 |
| prism | 棱镜极光 | 银蓝镀膜与青紫偏光，避免高光遮字 |
| balatro | 小丑牌 | 像素边缘与小字号可读性 |
| endfield | 终末地 | 浅色按钮、选中状态与深色详情 |
| rhine | 莱茵生命 | 浅色面板、外链与收藏架焦点 |
| apple | 苹果流体 | 滚动时固定栏遮挡与文字对比度 |

暮色和极光共用林提供的[罗盘](src/renderer/public/fx-assets/card-back-compass.webp)与[皇帝](src/renderer/public/fx-assets/card-back-emperor.webp)两张卡背。两张均为 600 × 900 的不透明 WebP，按 2∶3 铺满原牌框。仅这两套主题的 UR 使用皇帝，加载失败时保留罗盘。普通动画读取批次中的 `UR`，沉浸动画对应 `secret`。换肤时保留稀有度，其他主题始终使用各自的卡背。详见 [C030](docs/versions/v0.5.11.md#c030-罗盘与皇帝卡背)。

新增图层注明用途、尺寸、透明度、色值和许可。兼顾低性能、减少动态效果、无 WebGL、静音与离线状态。卡包生命周期见[开包行为](EFFECTS.md)。
