# 库存概览 · v0.5.10

[C021 版本说明](../versions/v0.5.10.md) · [时长边界样例](library-overview.json)

- 复用当前档案的 LibraryResponse。GameView.sizeOnDisk 是完整安装且有效的本地清单字节数，其余为 null。概览不重新扫描目录，不逐款获取评分。
- overviewOf 接收全库或分组的 GameView 列表、未分组 AppID 集合与当前秒数。返回四项指标、四组面板、推荐列表与每个条件对应的 AppID 集合。点击数字时用同一个集合筛选列表，切换分组后重新计算。
- 卡片仅展示三款。查看全部和直抽都使用完整推荐范围。普通与沉浸分别传入 immersive 的两个取值，使用相同的 LibraryDraw，内含发起档案、限定 AppID、说明。进入抽选后由 PickerPage 发起一次新批次。
- batchCommand 的 preview 分支只读当前档案偏好、反馈、近期事件，省略历史批次与分组。列表与抽选共同使用 libraryPreferences 和 rankPool，初次进入不继承首页的场景、分组和筛选。返回时恢复列表或概览并刷新可抽状态。切换档案按 profile ID 重建。
- 仅将能完整表达的组合交给分组编辑器。支持单标签、归属、安装、确认未玩、已完成、可玩、90% 好评门槛；不将任意搜索词、其他分组或临时宝藏范围固化为规则。
- 合成样例五段计数依次为 1、1、2、2、1。仅 AppID 900002 明确为 0 分钟。自动检查见 tests/libraryOverview.test.ts 和 scripts/picker-smoke.mjs。
