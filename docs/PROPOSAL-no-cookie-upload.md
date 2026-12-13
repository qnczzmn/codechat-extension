# 提案：编程猫 Cookie 不再离开浏览器

> 状态：草案，供维护者讨论
> 涉及：扩展（本仓库）+ 服务端（私有仓库）
> 目标版本：建议 2.8.x

## 1. 背景

现在社区里最大的顾虑是：**扩展会把编程猫的完整 Cookie（含 HttpOnly 的 `authorization`）发给 CodeChat 服务器。**

README 和 SECURITY.md 里已经如实写明了这一点，并承诺「仅在本次请求内存中使用、不落盘、不入库」。问题在于这个承诺**没有办法被用户验证**：

- 客户端能证明的只有「Cookie 被发到了哪几个接口」；
- 服务器收到之后做了什么，用户看不见；即使服务端开源，也无法证明线上跑的就是那份代码；
- 只要服务器拿得到 Cookie，服务器被入侵、日志误开、运维失误，都等于用户的编程猫账号被接管。

所以再多的说明都只能「让人更愿意相信」，消除不了顾虑。真正的解法是**让服务器根本拿不到 Cookie**——这也和项目已经为 PICKCAT 做过的改造（「凭证永远不离开浏览器」）是同一个方向。

## 2. 目标与非目标

**目标**

- 扩展发往 CodeChat 服务器的任何请求，都不包含编程猫 Cookie 或 `authorization`；
- 服务器只做两件事：读编程猫的**公开**数据（不带任何凭证），签发和校验 CodeChat 自己的令牌；
- 现有功能（登录、招募帖改删、分享链接、邀请码刷新、关注状态）全部保留；
- 用户能自己在开发者工具里验证这一点。

**非目标**

- 不改动 PICKCAT 现有的断言流程（它已经不传 Cookie）；
- 不处理 PICKCAT 首次绑定「先到先得」的残余风险（另行讨论）。

## 3. 现状盘点

扩展里上传 Cookie 的位置共 7 处，按用途分三类：

| 序号 | 位置 | 接口 | 用途 | 类别 |
|---|---|---|---|---|
| 1 | `background.js` `ensureServerSession` | `POST /api/codemao/auth/session` | 校验编程猫身份，签发 `codechat_token` | ① 身份证明 |
| 2 | `content.js`（`fromPage: true`） | `POST /api/codemao/auth/session` | 同上（页面 `document.cookie` 版本） | ① 身份证明 |
| 3 | `background.js` `recruitment_delete` | `POST /api/kitten4/recruitment/delete/{id}` | 确认操作者是帖子作者 | ② 作者校验 |
| 4 | `background.js` `recruitment_update` | `POST /api/kitten4/recruitment/update/{id}` | 同上 | ② 作者校验 |
| 5 | `background.js` `sjDirectCall` | `POST .../share-join/generate`、`.../revoke` | 同上（附带 `verifiedUid`） | ② 作者校验 |
| 6 | `background.js` `user_follow_status` | `POST /api/cc/follow-status` | 服务器带 Cookie 查 honor 接口（浏览器/SW 直连被 WAF 拦） | ③ 代读登录数据 |
| 7 | `background.js` `recruitment_refresh_invite_codes` | `POST /api/kitten4/recruitment/refresh-invite-codes` | 服务器带 Cookie 读作品邀请码（只有作者本人可读） | ③ 代读登录数据 |

第 6 项还有一个额外问题：服务器拿用户 Cookie 从服务器 IP 直连编程猫，正是 PICKCAT 那边因为「跨 IP 使用同一会话」被风控、已经永久废弃的模式。

## 4. 方案

### 4.1 身份证明：挑战码（替代第 1、2 项）

思路和 Keybase 等服务证明账号归属一样：**能在某个账号的公开资料上写下指定内容的人，就是这个账号的主人。** 写入发生在用户自己的浏览器里，用的是用户自己的登录态；服务器只匿名读取公开资料。

```
扩展                                   CodeChat 服务器                 编程猫
 │ 1. 浏览器内 GET /web/users/details（带登录态，拿到自己的 uid）          │
 │──────────────────────────────────────────────────────────────────▶│
 │ 2. POST /api/cc/auth/sq/challenge {uid}                             │
 │────────────────────────────────▶│ 生成 nonce，绑定 uid，2 分钟有效   │
 │◀──── {challengeId, nonce} ───────│                                    │
 │ 3. 浏览器内 PUT /nemo/v2/user/basic {doing: "<原内容> cc:<nonce>"}    │
 │──────────────────────────────────────────────────────────────────▶│
 │ 4. POST /api/cc/auth/sq/verify {challengeId}                        │
 │────────────────────────────────▶│ 5. 匿名读取 uid 的公开资料 ─────▶│
 │                                  │    doing 里包含 nonce？           │
 │◀── Set-Cookie: codechat_token ───│    是 → 签发绑定 uid 的令牌       │
 │ 6. 浏览器内把 doing 恢复为原内容                                       │
 │──────────────────────────────────────────────────────────────────▶│
```

扩展里已经有第 3 步需要的写入逻辑（`update_user_doing` → `PUT https://api.codemao.cn/nemo/v2/user/basic`），不需要新权限。

#### 服务端接口约定

**`POST /api/cc/auth/sq/challenge`**

```json
// 请求
{ "uid": "12345678" }
// 响应
{ "success": true, "challengeId": "c_7f2e…", "nonce": "cc-9d41b7e0a3f25c18", "expiresIn": 120 }
```

- `nonce`：至少 64 位随机数，带固定前缀方便识别；
- 服务端保存 `{challengeId → uid, nonce, expiresAt, used:false}`；
- 按 IP 和 uid 限流（例如每个 uid 每分钟 3 次）。

**`POST /api/cc/auth/sq/verify`**

```json
// 请求
{ "challengeId": "c_7f2e…" }
// 成功响应（同时 Set-Cookie: codechat_token=…; HttpOnly; Secure; 只属于官网主机）
{ "success": true, "ccUid": "…", "uid": "12345678" }
// 失败响应
{ "success": false, "reason": "nonce_not_found" | "expired" | "used" }
```

- 服务器**不带任何凭证**读取 `uid` 的公开资料，检查 `doing` 字段里是否包含 `nonce`；
- 只认 challenge 里绑定的 `uid`，不接受请求里再传 uid；
- challenge 一次性：无论成功失败，校验后立即作废；
- 失败可重试 2～3 次（应对公开接口的缓存延迟），每次间隔 1～2 秒。

> **需要维护者确认**：哪个公开接口能最快读到最新的 `doing`。候选：`/creation-tools/v1/user/center/honor?user_id=`（扩展注释里提到它会被 WAF 拦浏览器直连，但服务器直连正常——匿名读取恰好合适）、`/web/users/details?id=`、`/api/user/info?id=`。

#### 为什么安全

- 攻击者想冒充用户 A，就必须在 A 的公开资料里写入 nonce，而这需要 A 的登录态；
- 服务器全程只读公开数据，即使被攻破，也拿不到任何用户的编程猫凭证；
- 服务器不再「带用户 Cookie 从服务器 IP 访问编程猫」，同时消除了异地登录风控的风险。

#### 体验细节

- 签名档会显示几秒钟 `cc:<nonce>`。扩展先保存原内容，验证结束（无论成败）立即恢复；
- `codechat_token` 有效期内（现在是 30 天）不需要重复验证；
- 恢复失败时（例如网络断开），扩展下次启动时根据本地保存的原内容再恢复一次。

### 4.2 作者校验改为令牌（替代第 3、4、5 项）

有了 4.1 签发的、绑定 uid 的 `codechat_token` 之后：

- 招募帖改删、share-join 生成作废：服务端从令牌里取 uid，再与帖子记录里的 `authorId` 比对（帖子本来就是在已验证的令牌下创建的），必要时用公开作品接口核对作品作者；
- 请求体去掉 `cookie` 和 `verifiedUid` 两个字段。

> **请顺带确认**：`sjDirectCall` 注释里提到服务端 `_verifyShareAuthor` 有一条「`verifiedUid` 快路径秒过」。`verifiedUid` 是客户端自己填的，如果这条快路径在不校验 Cookie 的情况下就放行，任何人都能伪造。改成令牌校验后，这条路径应当删除。

### 4.3 需要登录态的读取搬到浏览器（替代第 6、7 项）

**关注状态（第 6 项）**：结果只用来在本地显示按钮，根本不需要经过服务器。

- 浏览器/SW 直连被 WAF 拦，原因是请求不是从「已经通过 WAF 校验的页面」发出的；
- 改为：扩展用 `chrome.scripting.executeScript({ world: 'MAIN' })` 在已打开的 `shequ.codemao.cn` 标签页里同源 `fetch`，拿到结果直接返回给官网页面；
- 这和 PICKCAT 断言 `_ccMintAssert` 用的是同一个模式，扩展里已有现成代码；
- 没有打开社区页时，显示「打开编程猫社区后可查看关注状态」，或沿用匿名结果。

**邀请码刷新（第 7 项）**：

- 扩展在浏览器内用用户登录态读取自己作品的邀请码（就是服务端现在读取所用的那个编程猫接口）；
- 读取后把**结果**上传：`POST /api/kitten4/recruitment/invite-codes {workId, codes:[…]}`，认证用 `codechat_token`；
- 服务端校验令牌 uid 等于作品作者（公开作品接口可查），然后保存快照。

### 4.4 迁移与兼容

| 阶段 | 服务端 | 扩展 |
|---|---|---|
| 1 | 上线 4.1～4.3 的新接口，旧接口照常可用 | 发布新版，全部改走新接口 |
| 2（新版发布约 2 周后） | 旧接口仍可用，但收到 `cookie` 字段时**不使用、不记录**，并在响应里提示升级 | — |
| 3（约 4～6 周后） | 旧接口对 `cookie` 字段直接返回 `410 Gone` | — |

阶段 3 之后，服务端代码里可以彻底删除所有读取 `cookie` 字段的路径，这一点也可以写进 SECURITY.md 的「安全开发约定」。

### 4.5 让用户能自己验证

这一部分全部在扩展侧完成，改动后任何人都能核对：

1. **CI 检查**：在仓库里加一个检查脚本，发现发往 `CC_SERVER` 的请求体里出现 `cookie` 字段、或调用 `getCodemaoCookieString` / `_obGetSqCookie` 时，CI 直接失败；
2. **运行时拦截**：给扩展里发往 `CC_SERVER` 的 `fetch` 加一层包装，请求体或请求头里只要出现 `authorization=` 或编程猫会话 Cookie 名就拒绝发送，并在控制台报错；
3. **自查说明**：README 增加一段「自行验证」，和现有的 PICKCAT 验证说明并列：打开开发者工具 → 网络 → 筛选 `codechat.codemao.64mowan.top` → 任何请求的载荷中都不会出现编程猫 Cookie；
4. **商店版可核对**：每次发版公布 CRX/ZIP 的 sha256，说明如何解包后与 GitHub 源码 diff，证明商店版和开源版行为一致。

## 5. 改动清单

### 扩展（可由社区提 PR）

- [ ] 新增挑战码登录流程，替换 `ensureServerSession` 和 `content.js` 里的 `fromPage` 会话签发
- [ ] `recruitment_delete` / `recruitment_update` / `sjDirectCall` 去掉 `cookie`、`verifiedUid`
- [ ] `user_follow_status` 改为在社区标签页内同源读取，不再请求 `/api/cc/follow-status`
- [ ] 邀请码在浏览器内读取，只上传结果
- [ ] 删除 `getCodemaoCookieString`、`_obGetSqCookie`
- [ ] CI 检查 + 运行时拦截 + README 自查说明
- [ ] 更新隐私政策与 SECURITY.md：「编程猫 Cookie 不离开浏览器」

### 服务端（需要维护者）

- [ ] `POST /api/cc/auth/sq/challenge`、`POST /api/cc/auth/sq/verify`
- [ ] 招募帖、share-join 的作者校验改为令牌 uid；删除 `verifiedUid` 快路径
- [ ] `POST /api/kitten4/recruitment/invite-codes`（接收结果，校验作者）
- [ ] 按 4.4 分阶段下线 `cookie` 字段
- [ ] 确认 4.1 中用于读取 `doing` 的公开接口及其缓存行为

## 6. 风险与待讨论

| 风险 | 说明 | 缓解 |
|---|---|---|
| 签名档短暂可见 | 验证期间 `doing` 会多出一段 `cc:<nonce>` | 只持续几秒；30 天内只需一次；失败也会恢复 |
| 公开接口有缓存 | 写入后服务器可能读不到最新值 | 服务端重试几次；或换一个实时性更好的公开字段 |
| 平台对自动修改资料的态度 | 理论上存在被平台限制的可能 | 只在用户主动登录时触发、频率极低；如果编程猫开放 OAuth，应优先迁移 |
| WAF 规则变化 | 4.3 在页面内同源请求，依赖页面已通过 WAF 校验 | 与用户在页面上的正常操作没有区别，风险低 |
| 旧版本扩展 | 未升级的用户仍会上传 Cookie | 4.4 分阶段下线，阶段 3 后服务端拒收 |

## 7. 附：本 fork 中已完成的其它安全修复

以下修复都在 `fix/security-high` 分支，细节见 SECURITY.md「已修复的安全问题」：

- 官网桥接脚本校验 `postMessage` 来源（高危：任意网站可冒用用户身份操作）
- 撤销编程猫会话 Cookie 的 `SameSite=None` 降级（高危：削弱编程猫全站 CSRF 防护）
- DNR 规则限定发起方；修正域名正则转义；更新信息清洗；链接协议白名单；会话 Cookie 作用域收窄等
