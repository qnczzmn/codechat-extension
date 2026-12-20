# CodeChat 聊天能力接入需求

> PickCat Android 公共频道与私聊的接口缺口、验收标准与演进路线
>
> 本文档由《CodeChat-API-需求清单.xlsx》转换为 Markdown，内容一一对应。

- **对接对象**：CodeChat
- **客户端**：PickCat Android
- **客户端版本**：v0.1.46
- **文档版本**：2026-11-22 / v1
- **范围**：仅聊天：公共频道、私聊、图片、身份映射

## 结论

现有能力足以做可用版本。要达到长期运营，还需要补齐历史归属、私聊分页、消息序号、发送幂等、未读同步和身份关联状态。

### 需求分布

| 优先级 | P0 | P1 | P2 | 基础 |
|---|---|---|---|---|
| 数量 | 10 | 9 | 9 | 6 |
| 含义 | 必须补齐 | 建议完善 | 规划预留 | 已具备 |

### 六项优先协调事项

1. 历史消息必须带逐用户的 `fromMe`
2. 私聊历史必须能按 `peerUid` 分页
3. 消息增加 `seq`，支持游标和断线补齐
4. 发送增加 `clientMessageId` 与 `message_ack`
5. `dm-sessions` 增加未读数和已读位置
6. `resolve` 明确返回 `pcUuid`、`linked`、`pcUsername`

### 已具备的基础能力

| 状态 | 能力 | 接口 |
|---|---|---|
| 已有 | 登录与自动注册 | `POST /api/cc/assert/pickcat` |
| 已有 | 身份与能力查询 | `GET /api/cc/me` |
| 已有 | 公共频道 WebSocket | `wss://codechat.com.cn/codemao-ws` |
| 已有 | 私聊会话列表 | `GET /api/cc/dm-sessions` |
| 已有 | 图片上传 | `POST /api/codemao/chat/upload` |
| 已有 | 身份解析 | `GET /api/cc/resolve/{id}` |

### 阅读说明

- **P0**：阻塞核心聊天体验，建议优先协调
- **P1**：生产稳定性、安全与体验完善
- **P2**：后续产品演进预留，不阻塞当前版本

---

## ✅ 已提供接口参考（PickCat 直接对接）

> 以下接口已在线上实现并验证，合作方可直接对接。所有接口均支持 `Authorization: Bearer <token>` 认证（token 来自 `POST /api/cc/assert/pickcat`）。Base URL：`https://codechat.com.cn`

### 1. 历史消息（含 fromMe / seq / 分页 / 私聊过滤）

```
GET /api/codemao/messages?userId=<ccUid>&scope=<public|dm|all>&peerUid=<对方ccUid>&before=<seq>&afterSeq=<seq>&limit=<1-200>
```

- `scope`：不传=全部；`public`=公共频道；`dm`=私聊
- `peerUid`：私聊时指定对话对象（配合 `scope=dm`）
- `before`：取更早的消息（seq < 该值）；`afterSeq`：断线补齐（seq > 该值）
- `limit`：每页条数，最大 200，默认 50

响应：
```json
{
  "messages": [
    {
      "id": "1795352349382_abc123",
      "seq": 1795352349382179,
      "clientMessageId": "android_abc",
      "senderId": "9000000001",
      "senderIdRaw": "9000000001",
      "senderProvider": "pickcat",
      "senderPcUuid": "01a1b435-...",
      "senderPcLinked": true,
      "senderName": "用户名",
      "senderAvatar": "https://...",
      "to": "9000000002",
      "fromMe": true,
      "toMe": false,
      "text": "消息内容",
      "time": 1795352349382,
      "read": true,
      "readAt": 1795352350000
    }
  ],
  "hasMore": true,
  "nextCursor": 1795352349000000,
  "scope": "all",
  "limit": 50,
  "total": 146
}
```

关键点：
- **`fromMe` 是服务端权威归属标记**，客户端一律用它判断左右对齐，不要用 senderId 和本地 ccUid 比较
- **`seq` 单调递增**，用 seq 排序和游标，不要用 `time`
- 拉更早：把上一页的 `nextCursor` 作为 `before` 传入

### 2. 发送幂等 + 回执（WebSocket）

连接：`wss://codechat.com.cn/codemao-ws`

发送时带 `clientMessageId`：
```json
{
  "type": "chat_message",
  "text": "消息内容",
  "to": "对方ccUid",
  "senderProvider": "pickcat",
  "clientMessageId": "android_abc_001"
}
```

服务端回执：
```json
{
  "type": "message_ack",
  "clientMessageId": "android_abc_001",
  "messageId": "1795352349382_abc123",
  "seq": 1795352349382179,
  "status": "ok"
}
```

- 同一个 `clientMessageId` 在 5 分钟内重复发送只落一条，回执带 `duplicate: true`
- 重试用同一个 `clientMessageId`，不要生成新的

### 3. 私聊会话列表（含未读）

```
GET /api/cc/dm-sessions?userId=<ccUid>
```

响应：
```json
{
  "success": true,
  "sessions": [
    {
      "peerUid": "9000000002",
      "unreadCount": 3,
      "lastMessageId": "1795352349382_abc123",
      "lastReadMessageId": "1795352300000_xyz",
      "lastTime": 1795352349382,
      "readAt": 1795352350000,
      "count": 42
    }
  ]
}
```

### 4. 标记私聊已读

```
POST /api/cc/dm/{peerUid}/read
```

请求体（可选）：`{"userId": "<ccUid>"}`

响应：
```json
{
  "success": true,
  "marked": 3,
  "lastReadMessageId": "1795352349382_abc123",
  "readAt": 1795352350000
}
```

### 5. 身份反向解析（resolve）

```
GET /api/cc/resolve/{ccUid}
```

响应（已关联 PickCat）：
```json
{
  "success": true,
  "ccUid": "9000000001",
  "bcmId": "1198872864",
  "pcUuid": "01a1b435-1984-7396-a2b4-3c81bb401564",
  "linked": true,
  "changed": false
}
```

响应（未关联 PickCat）：
```json
{
  "success": true,
  "ccUid": "9000000002",
  "bcmId": null,
  "pcUuid": null,
  "linked": false,
  "changed": false
}
```

- `linked=false` 明确表示未关联，客户端应提示"该用户未关联 PickCat"，不要伪造主页
- 消息对象里已直接带 `senderPcUuid` / `senderPcLinked`，点头像无需再逐个调 resolve

### 6. 认证说明

- 所有私聊相关接口（dm-sessions / read / scope=dm）**必须有认证**：`Authorization: Bearer <token>` 或 `codechat_token` cookie
- token 通过 `POST /api/cc/assert/pickcat` 用 PICKCAT 身份断言换取，有效期 30 天
- 无认证时私聊数据一律不返回（隐私保护），公共频道可匿名读取

---

## 接口需求清单

> 可直接作为与 CodeChat 对齐、拆分和验收的工作表。筛选优先级或能力模块；所有"待 CodeChat"行都需要对方确认或新增接口。

| 优先级 | 能力模块 | 使用场景 | 当前问题 / 现状 | 需要 CodeChat 提供 | 建议接口 / 字段 | 客户端影响 | 验收标准 | 我方状态 |
|---|---|---|---|---|---|---|---|---|
| P0 | 消息归属 | 历史消息里本人消息显示在左侧 | 历史接口没有 `fromMe`，也没有说明 `senderId` 是否按请求者归一化。 | 在历史消息中返回逐用户的 `fromMe`，或保证本人消息的 `senderId` 等于当前请求者的 `ccUid`。 | `messages[].fromMe`；`messages[].senderProvider`；`messages[].senderId` | 客户端无法稳定区分本人消息，旧消息左右错位。 | 同一账号拉取历史后，本人消息 `fromMe` 全部为 true；换账号后结果随账号变化。 | ✅ 已提供（dev338） |
| P0 | 私聊历史 | 进入某个私聊后查看完整往来消息 | 现在只有全局最近 100 条私聊，无法按对话对象过滤。 | 提供按 `peerUid` 拉取私聊历史的接口，支持游标分页。 | `GET /api/cc/dm/{peerUid}/messages?before=&limit=` | 私聊消息一多就丢历史，无法做完整会话。 | 翻页无重复、无遗漏；返回 `hasMore` 和 `nextCursor`。 | ✅ 已提供（dev341，走 messages 的 scope/peerUid/before/limit） |
| P0 | 历史分页 | 公共频道和私聊上滑加载更早消息 | 固定公共 200 条、私聊 100 条，没有游标和 `hasMore`。 | 统一增加 `before`、`limit`、`hasMore`、`nextCursor`。 | `GET /api/codemao/messages?scope=&peerUid=&before=&limit=` | 无法加载更早消息，也无法定位首次未读。 | 连续分页结果稳定，重复请求返回同一游标区间。 | ✅ 已提供（dev341） |
| P0 | 消息顺序 | 同毫秒消息排序、断线补发、跨端同步 | 目前只能依赖 `time` 字段，缺少单调递增序号。 | 每条消息增加 `seq`，支持 `afterSeq` 和 `beforeSeq`。 | `message.seq`；`history.afterSeq`；`history.beforeSeq` | 高并发时消息顺序不稳定，断线窗口超过 10 分钟后无法补齐。 | 任意时刻按 `seq` 排序稳定；断线后按 `afterSeq` 可补齐缺失消息。 | ✅ 已提供（dev341） |
| P0 | 发送幂等 | 网络抖动时重试发送不产生重复消息 | 当前 `chat_message` 没有客户端消息 ID 和服务端回执。 | 接收 `clientMessageId`，并返回 `message_ack`。 | `chat_message.clientMessageId`；`message_ack{clientMessageId,messageId,seq,status}` | 重复点击或重连重发会产生重复消息。 | 同一个 `clientMessageId` 重复发送只落一条消息。 | ✅ 已提供（dev341） |
| P0 | 私聊未读 | 私聊列表显示未读角标、进入后清零 | `dm-sessions` 没有明确的 `unreadCount` 和已读位置。 | 会话增加 `unreadCount`、`lastMessageId`、`lastReadMessageId`。 | `dm-sessions[].unreadCount`；`lastReadMessageId`；`readAt` | 无法显示未读数量，已读状态也不可靠。 | 新消息到达后未读数递增；读取后服务端与多端同步清零。 | ✅ 已提供（dev341，`GET /api/cc/dm-sessions`） |
| P0 | 会话创建 | 从公共频道陌生用户发第一条私聊 | 目前只能在已有会话中进入，或发消息后靠广播补会话。 | 提供明确创建或获取私聊会话的接口。 | `POST /api/cc/dm/{peerUid}/open` 或 `POST /api/cc/dm-sessions` | 新会话不稳定，列表可能出现空会话或延迟出现。 | 同一对用户重复调用只返回一个会话；返回 peer 资料。 | 待 CodeChat |
| P0 | 身份映射 | 点击头像打开对方 PickCat 主页 | 需要确认 `resolve` 是否稳定支持 `ccUid` 反向解析 `pcUuid`。 | 明确返回 `pcUuid`、`linked`、`pcUsername`；未关联时 `linked=false`。 | `GET /api/cc/resolve/{ccUid}`；或 `messages[].senderPcUuid`；`senderPcLinked` | 无法判断对方是否关联 PickCat，提示只能靠请求失败猜。 | 已关联返回 `pcUuid`；未关联返回 null 和 `linked=false`。 | ✅ 已提供（dev338，`linked` 字段；`pcUsername` 未提供） |
| P0 | 阅读状态 | 标记私聊已读、跨设备同步阅读位置 | 没有聊天阅读游标，现有通知已读接口不等同于会话已读。 | 提供会话已读写入接口，并广播阅读状态。 | `POST /api/cc/dm/{peerUid}/read`；或 WS `read_receipt` 持久化 | 进入会话后未读数不消失，多端之间不同步。 | 已读位置写入后 `dm-sessions` 的 `unreadCount` 同步为 0。 | ✅ 已提供（dev341，`POST /api/cc/dm/{peerUid}/read`） |
| P0 | Token 生命周期 | 长时间在线和续签 | token 30 天有效，客户端目前缺少续签流程。 | 确认 PICKCAT 身份可滑动续签；增加失效关闭码。 | `POST /api/codemao/auth/session`；WS close 4001/4003 | token 失效后只能重新登录，长连接无法优雅恢复。 | 续签返回新 token；失效时客户端能区分断网与登录失效。 | 待 CodeChat 确认 |
| P1 | 发送状态 | 显示发送中、已送达、已读 | 只有广播，没有发送回执和送达回执。 | 增加 `message_ack`、`delivery_receipt`、`read_receipt`。 | WS `message_ack`；`delivery_receipt`；`read_receipt` | 用户不知道消息是否发出，失败也没有明确重试入口。 | 每条消息状态可从 `sending` 迁移到 `sent`、`delivered`、`read`。 | 待 CodeChat |
| P1 | 消息撤回 | 撤回本人消息 | 文档中 WS `recall_message` 明确不校验归属。 | 提供校验归属的撤回接口，或修正现有接口。 | `POST /api/cc/messages/{messageId}/recall` | 任何人都能撤回别人的消息，不能直接用于正式产品。 | 只有发送者或管理员可撤回；其他人返回 403。 | 待 CodeChat |
| P1 | 拉黑与举报 | 屏蔽骚扰用户、举报消息 | 有基础举报接口，没有用户拉黑和举报状态回查。 | 增加 block、unblock、blocked-list；举报返回处理状态。 | `POST /api/cc/users/{ccUid}/block`；`GET /api/cc/blocks`；举报状态查询 | 用户无法阻止骚扰，举报后也无法知道结果。 | 拉黑后双方消息不可达；举报可查询 pending 或 resolved。 | 待 CodeChat |
| P1 | 审核状态 | 敏感词打码、撤回、处罚提示 | 目前只有瞬时 WS 事件，消息对象没有持久状态。 | 消息增加 `moderated`、`moderationReason`、`recalled`、`recalledAt`。 | `message.moderated`；`moderationReason`；`recalled`；`recalledAt` | 重新进入会话后看不到消息被处理的原因。 | 重新拉取历史仍能显示消息的最终审核状态。 | 待 CodeChat |
| P1 | 图片元数据 | 图片消息加载前占位、缩略图 | 上传只返回 url，没有尺寸和缩略图。 | 上传结果和聊天消息增加 `width`、`height`、`mime`、`size`、`thumbnailUrl`。 | `upload{width,height,mime,size,thumbnailUrl}`；`message.imageMeta` | 图片加载时列表高度跳动，流量消耗大。 | 客户端可在加载前按比例占位，并提供缩略图。 | 待 CodeChat |
| P1 | 公共频道分页 | 查看更早的公共消息 | 当前固定最近 200 条，不支持分页。 | 公共频道增加 `before`、`limit`、`hasMore`。 | `GET /api/codemao/messages?scope=public&before=&limit=` | 公共频道无法回溯，运营内容容易被窗口截断。 | 分页边界清晰，不重复不遗漏。 | 待 CodeChat |
| P1 | 在线状态 | 私聊列表显示对方在线 | `dm-sessions` 有 `online`，但缺少稳定的增量更新语义。 | 明确 `online` 的实时性、更新事件和过期时间。 | `online_users` 增量；presence 过期时间；`dm-sessions.online` | 在线状态可能长时间不刷新或误显示。 | 上线、下线、断线后状态在一个心跳周期内更新。 | 待确认 |
| P1 | 错误结构 | 限流、权限、登录失效、内容过长 | 不同接口错误字段不统一，部分只有 `msg`。 | 统一 `code`、`message`、`retryAfterMs`、`requestId`、`caps`。 | `error{code,message,retryAfterMs,requestId,caps}` | 客户端无法准确处理错误，只能统一提示失败。 | 常见错误可按 code 做不同 UI 和重试策略。 | 待 CodeChat |
| P1 | 多端同步 | 手机与平板同时登录 | 阅读位置、撤回、未读状态没有统一的跨端游标。 | 提供 per-user `syncCursor` 和设备标识；广播阅读与撤回。 | `syncCursor`；`deviceId`；多端事件广播 | 多端未读数不一致，旧设备仍显示已撤回消息。 | 任一端已读后其他端未读数同步；撤回在所有端生效。 | 待 CodeChat |
| P2 | 统一会话模型 | 公共频道、私聊、未来群聊共用列表 | 目前公共场所和私聊是两套数据语义。 | 提供 `conversationId`、`kind`、`peer`、`lastMessage`、`unreadCount`。 | `conversation{id,kind,peer,lastMessage,unreadCount,readCursor}` | 未来加群聊或频道时需要重构客户端数据结构。 | 公共频道和私聊可以通过同一套会话模型渲染。 | 规划 |
| P2 | 输入中状态 | 私聊对方正在输入 | 没有 typing 事件。 | 增加 `typing` 事件，带会话标识和自动过期。 | WS `typing{conversationId,userId,expiresAt}` | 聊天体验缺少实时反馈。 | typing 状态在 3 秒内自动消失。 | 规划 |
| P2 | 群聊与频道 | 多个官方群、频道订阅 | 当前只有单一公共频道。 | 设计会话、成员、频道列表和权限模型。 | conversations CRUD；members；channels | 后续无法扩展到多群运营。 | 普通成员可加入、退出、读取频道；管理操作有权限校验。 | 规划 |
| P2 | 消息类型 | 文件、作品卡片、系统消息 | 目前支持 text 和 image，block 未形成稳定客户端协议。 | 定义 file、block、card、system 的统一 schema。 | `message.kind`；`payload`；`fallbackText` | 未来增加内容类型时需要不断改协议。 | 未知类型能降级显示 `fallbackText`，不导致崩溃。 | 规划 |
| P2 | 引用与回应 | 回复某条消息、表情回应 | `quote` 字段存在但没有完整展示和回应协议。 | 定义 `replyTo`、`quote` 摘要、reactions 增删查。 | `replyToMessageId`；`quote`；`reactions` | 上下文表达弱，互动能力不足。 | 引用消息可跳转；回应变更可实时同步。 | 规划 |
| P2 | 搜索 | 搜索公共和私聊消息 | 现有搜索接口没有按会话和游标分页。 | 增加 `peerUid`、`before`、`limit`、`cursor` 和结果高亮。 | `GET /api/codemao/search?q=&scope=&peerUid=&cursor=` | 私聊内容无法有效检索。 | 结果可分页，权限严格限制在本人会话内。 | 规划 |
| P2 | 推送与未读摘要 | 后台收到私聊提醒 | 没有推送未读摘要和静默时段。 | 提供 push 订阅、未读摘要、静默时段和免打扰。 | push token；unread summary；quiet hours | 退到后台后私聊无法及时触达。 | 前台/后台未读一致，用户可关闭通知。 | 规划 |
| P2 | 接口版本化 | 未来协议演进不破坏旧客户端 | 目前没有明确版本标识和兼容策略。 | 增加 API 版本头或版本化路径，并维护弃用周期。 | `X-CodeChat-Api-Version`；deprecation；sunset | 服务端改动可能直接导致旧版本客户端异常。 | 新旧客户端可在过渡期并存。 | 规划 |
| P2 | 数据与隐私 | 导出、删除、保留期限 | 未说明聊天记录保留策略和用户导出能力。 | 提供数据保留说明、导出接口和删除请求状态。 | export；delete-request；retention policy | 无法满足隐私合规和用户数据请求。 | 用户可查询、导出并删除自己的聊天数据。 | 规划 |

---

## 统一消息模型

> 一次定好字段，公共频道、私聊和未来群聊共用同一套渲染逻辑。

### 核心字段

| 字段 | 类型 | 必填 | 说明 | 客户端用途 |
|---|---|---|---|---|
| `id` | string | 是 | 服务端消息唯一 ID | 去重、撤回、引用 |
| `clientMessageId` | string | 是 | 客户端生成的发送 ID | 发送幂等 |
| `seq` | long | 是 | 单调递增序号 | 排序、断线补齐 |
| `conversationId` | string | 是 | `public` 或 `dm:{peerUid}` | 路由和分页 |
| `kind` | string | 是 | public / dm / system | 选择会话样式 |
| `sender.ccUid` | string | 是 | CodeChat 身份 | 作者信息 |
| `sender.pcUuid` | string? | 否 | PickCat UUID | 跳转 PickCat 主页 |
| `sender.pcLinked` | bool | 是 | 是否关联 PickCat | 未关联提示 |
| `sender.name` | string | 是 | 显示名 | 消息头部 |
| `sender.avatar` | string? | 否 | 头像 URL | 头像渲染 |
| `to` | string | 是 | 私聊对方 ccUid；公共频道为空 | 会话归属 |
| `fromMe` | bool | 是 | 按当前请求者计算 | 消息左右对齐 |
| `text` | string | 否 | 审核后的文本 | 文本气泡 |
| `image` | string? | 否 | 图片 URL | 图片消息 |
| `time` | long | 是 | 毫秒时间戳 | 时间显示 |
| `status` | string | 是 | sending / sent / delivered / read / failed | 状态展示 |
| `moderated` | bool | 是 | 是否被审核处理 | 审核提示 |
| `recalled` | bool | 是 | 是否已撤回 | 撤回占位 |

### 示例消息

```json
{
  "id": "msg_123",
  "clientMessageId": "android_abc",
  "seq": 123456,
  "conversationId": "dm:9000000002",
  "kind": "dm",
  "sender": {
    "ccUid": "9000000001",
    "pcUuid": "pickcat-user-id",
    "pcLinked": true,
    "name": "用户名",
    "avatar": "https://..."
  },
  "to": "9000000002",
  "fromMe": true,
  "text": "消息内容",
  "image": "",
  "time": 1730000000000,
  "status": "sent",
  "moderated": false,
  "recalled": false
}
```

### 设计原则

- **归属只认 `fromMe`**：客户端不要用 `senderId` 与自己的 `ccUid` 比较，避免多身份、多端和服务端视角差异。
- **顺序只认 `seq`**：时间戳只用于显示，不用于排序或去重边界。
- **发送必须幂等**：重试沿用同一个 `clientMessageId`，服务端只落一条消息。
- **资料随消息下发**：`sender` 内直接带 `pcUuid`、`pcLinked`，减少每个头像的额外请求。

---

## 优先级路线

> 建议分三批推进，先让聊天稳定，再补齐安全体验，最后做扩展。

| 阶段 | 优先级 | 目标 | 范围 | 完成标准 |
|---|---|---|---|---|
| 第一批 | P0 | 聊天可用且不丢消息 | 历史归属、私聊分页、seq、发送幂等、未读、身份映射 | 同一账号看到的历史归属正确；私聊可翻页；断线可补齐；发送不重复。 |
| 第二批 | P1 | 生产级稳定性与安全 | 发送回执、已读同步、撤回校验、拉黑举报、审核状态、图片元数据、错误结构 | 消息状态可追踪；多端未读一致；违规内容可处理；异常可恢复。 |
| 第三批 | P2 | 扩展与运营 | 统一会话模型、群聊频道、消息类型、搜索、推送、接口版本化 | 公共频道、私聊、未来群聊共用一套会话导航。 |

---

## 对接验收清单

> 接口到位后按这张表逐项验证，避免只看文档不看结果。

| 检查项 | 预期 | 验证方法 |
|---|---|---|
| 历史消息 | 同一账号的历史消息 `fromMe` 正确 | 逐条对比本人消息 |
| 私聊分页 | 进入会话能加载更早消息 | 翻页无重复、无遗漏 |
| 消息序号 | 断线后能按 `seq` 补齐 | 模拟断网 5 分钟后重连 |
| 发送幂等 | 同一 `clientMessageId` 重试不重复 | 弱网重复点击 |
| 未读同步 | 进入会话后多端未读清零 | 手机和平板同时登录 |
| 身份链接 | 已关联可打开主页，未关联有提示 | 两种账号各测一次 |
| 图片消息 | 上传成功并正确展示 | 公共频道和私聊各测一次 |
| 权限错误 | 403 显示具体原因而不是网络错误 | 使用无能力账号调用 |

---

## 风险与边界

> 明确什么事情必须由 CodeChat 保证，避免把服务端风险转嫁给客户端。

| 风险项 | 问题 | 要求 |
|---|---|---|
| 身份归属 | 不能以 `senderId` 与本地 `ccUid` 比较来判定本人消息。 | 所有归属以服务端 `fromMe` 为准；历史消息也必须补。 |
| 消息顺序 | 同毫秒消息用时间排序会抖动。 | 以 `seq` 排序；时间只用于展示。 |
| 撤回权限 | 文档中 `recall_message` 不校验归属。 | 正式上线前必须改为服务端校验发送者或管理员。 |
| 敏感内容 | 审核事件是瞬时推送，重新进入会话会丢状态。 | 把 `moderated` / `recalled` 落到消息持久状态。 |
| 未关联账号 | 未通过 PickCat 注册的 CodeChat 用户没有 PickCat 主页。 | 服务端返回 `pcLinked=false`；客户端明确提示，不伪造主页。 |
| 登录态 | token 失效和网络断开在客户端看来都像连接失败。 | 用关闭码区分 token 失效，避免无限重连。 |
| 限流 | 重试没有退避会放大服务端压力。 | 错误返回 `retryAfterMs`；客户端按窗口退避。 |
| 纯聊天边界 | 不把 CodeChat 的论坛、评审、协作等高级功能塞进首版。 | 首版只做公共频道、私聊、图片和身份映射。 |
