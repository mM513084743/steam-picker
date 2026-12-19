# 家庭网关脱敏 fixture

这里保存 `/um/FamilyGroups/...` 请求/响应的**合成** protobuf 样本（base64 文本，单行，使用时去掉首尾空白）。
所有 SteamID、家庭组 ID 均为虚构占位值，不对应任何真实账号；真实探针报告请勿放进仓库。

对应解析代码：`src/core/familyGateway.ts`、`src/core/protobuf.ts`；
回归测试：`tests/familyGateway.test.ts` 的「脱敏 fixture」用例。

合成占位值：

| 含义 | 值 |
| --- | --- |
| 当前账号 `ME` | `76561190000000001` |
| 家庭成员 `OTHER` | `76561190000000002` |
| 家庭成员 `OTHER2` | `76561190000000003` |
| 家庭组 ID | `900001` |

## 文件

| 文件 | 方向 | 内容 |
| --- | --- | --- |
| `get-family-group-for-user.request.b64` | 请求 | 字段 1 varint = `ME`；字段 2 bool = true |
| `get-family-group-for-user.response.b64` | 响应 | 字段 1 varint 家庭组 ID；字段 8 嵌套组信息（字段 2 重复成员：字段 1 SteamID、字段 2 role、字段 3 time_joined）；省略字段 2 表示 `is_not_member = false` |
| `get-shared-library-apps.fixed64.request.b64` | 请求 | 字段 1/8 为 fixed64；字段 2/3/4 = true；字段 5 = `schinese`；字段 6 = 10000；字段 7 = false |
| `get-shared-library-apps.fixed64.response.b64` | 响应 | 字段 1 重复应用；每个应用含字段 1/2/6/7/10/11/12/13/14；所有者字段 2 用 fixed64 |
| `get-shared-library-apps.empty.response.b64` | 响应 | 合法但无应用（仅字段 9 = 0），用于触发编码回退 |

## 预期解析结果

家庭组（`get-family-group-for-user.response.b64`）：

- `familyGroupId = "900001"`、`isNotMember = false`、`rawFieldNumbers = [1, 8]`
- 成员：`{ steamid: ME, role: 1, time_joined: 1700000000 }`、`{ steamid: OTHER, role: 2, time_joined: 1700000001 }`

共享库（`get-shared-library-apps.fixed64.response.b64`，以 `ME` 为当前账号）：

| appid | name | owner_steamids | owned_by_me | exclude_reason | acquired | last_played | playtime_raw | app_type |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 220 | Half-Life 2 | [ME] | true | 0 | 1600000000 | 1700000100 | 1234 | 0 |
| 620 | Portal 2 | [OTHER] | false | 0 | 1600000001 | 1700000101 | 321 | 0 |
| 4000 | Excluded Test App | [OTHER, OTHER2] | false | 3 | 1600000002 | 0 | 0 | 2 |
| 440 | Team Fortress 2 | [ME, OTHER] | true | 0 | 1600000003 | 1700000102 | 42 | 0 |

`sort_as` 与 `name` 相同；未列出的字段在 protobuf 中省略（解析为 0 或空串）。
`get-shared-library-apps.empty.response.b64` 解析为 `[]`。
