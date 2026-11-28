# CodeChat

> **清理分支**：保留原版界面和功能代码，移除平台 Cookie 上传、Cookie 改写和搜索遥测。默认关闭聊天联网；从扩展弹窗手动开启，浏览器重启后重新授权。原作者服务器未开源。修改范围、权限用途与兼容性见 [PRIVACY-HARDENING.md](PRIVACY-HARDENING.md)。

<p align="center"><img src="assets/logo.png" width="96" alt="CodeChat"></p>

面向编程猫（Codemao）社区与 PICKCAT 社区的浏览器扩展（Manifest V3）：在社区页、Kitten4 协作页、PICKCAT 页注入聊天与协作面板，提供实时聊天、私聊、在线用户、协作者招募、作品评价、双身份绑定等功能，并配套一个自建官网（登录 / 公告 / 通知中心 / 隐私政策）。

> **本仓库仅包含浏览器扩展（服务端不在本仓库）**：官网、API、WebSocket 服务端为独立私有项目。
>
> **非官方作品**：本项目与编程猫、PICKCAT 官方无隶属关系。是否使用完全由你自主决定；如对安全性、合规性存在任何疑虑，请立即停止使用并卸载——**没有人强迫你使用**。

---

## 目录

- [功能总览](#功能总览)
  - [聊天](#1-聊天)
  - [私聊 DM](#2-私聊-dm)
  - [在线用户](#3-在线用户)
  - [Kitten4 增强（K4）](#4-kitten4-增强k4)
  - [shequ 游玩界面注入结构](#41-shequ-游玩界面注入结构)
  - [协作者招募](#5-协作者招募)
  - [作品评价与积木渲染](#6-作品评价与积木渲染)
  - [账号与身份](#7-账号与身份)
  - [设置](#8-设置)
  - [官网](#9-官网)
- [安装](#安装)
- [安全与隐私（重要）](#安全与隐私重要)
- [关于「同一 Session 跨 IP 使用」](#关于同一-session-跨-ip-使用)
- [开源改造说明（Fork 必读）](#开源改造说明fork-必读)
- [架构与目录](#架构与目录)
- [本地开发](#本地开发)
- [构建与发布](#构建与发布)
- [贡献与许可](#贡献与许可)

---

## 功能总览

### 1. 聊天

在 `shequ.codemao.cn`、`kitten4.codemao.cn`、`pickcat.dao3.fun`、官网页面右下角注入聊天面板。

| 功能 | 说明 |
| --- | --- |
| 公共频道 | 全站实时消息，按身份（编程猫 / PICKCAT）区分头像与昵称 |
| @ 提及 | 输入 `@` 弹出在线用户；最近 @ 记录本地保存 |
| 引用回复 | 引用某条消息回复，展示原文快照 |
| 消息撤回 | 撤回自己的消息（社区侧亦支持由站点管理身份发起的撤回） |
| 图片消息 | 本地选择 → 上传 → 展示（失败可重试） |
| 积木消息 | 发送作品积木片段，接收端用 BCMP 解析并渲染为只读积木图 |
| 消息搜索 | 在历史消息中搜索关键词 |
| 已读回执 | 记录对方是否已读 |
| 消息审核 | 命中审核规则的消息会被拦截/替换（`msg_moderated`），并向发送者提示 |
| 举报 | 举报消息，写入后台待审队列 |
| 未读与红点 | 未读数、通知数、页面标题提示 |

### 2. 私聊 DM

| 功能 | 说明 |
| --- | --- |
| 会话列表 | 按最近活跃排序，展示最后一条消息、未读数 |
| 历史消息 | 分页拉取（`peerUid` + 游标），支持离线消息取回 |
| 未读 / 已读 | 打开会话即标记已读，服务端持久化 |
| 撤回 | 撤回自己的私聊消息，双端同步（`dm_recalled`） |
| 附件 | 图片消息 |
| 引用 | 引用回复 |
| 双头像 | 会话头与列表均显示编程猫 + PICKCAT 双头像 |

### 3. 在线用户

| 功能 | 说明 |
| --- | --- |
| 实时在线列表 | WebSocket 推送，在线 / 离开 / 忙碌状态 |
| 双头像 | 同一人若绑定双身份，同时展示两个头像（`cc-face-small`） |
| 点击私聊 | 点用户直接开私聊面板（点自己不响应） |
| 用户搜索 | 按昵称 / ID 搜索并跳转 |
| 强制在线 | 设置「始终显示在线」 |
| 等级与徽章 | 展示编程猫等级、PICKCAT 等级与徽章 |
| 关注状态 | 展示是否已关注、可一键关注 |

### 4. Kitten4 增强（K4）

目标站点：`kitten4.codemao.cn`、`kn.codemao.cn`（Blockly 积木编辑器 / 作品播放器）。

| 增强项 | 说明 | 实现文件 |
| --- | --- | --- |
| 协作面板 | 页内独立面板，两个页签：**协作** / **待办** | `kitten4-collab.js` |
| 协作者列表 | 实时显示当前协作者与在线状态 | `kitten4-collab.js` |
| 邀请码 | 生成 / 刷新 / 撤销，凭码加入协作 | `kitten4-collab.js` |
| 加入 / 退出 | `kitten4_ws_join` / `k4_leave` | `background.js` |
| 协作消息 | 独立消息流：@ 提及、图片、引用、撤回（含撤回**请求/响应协商**） | `kitten4-collab.js` |
| 待办清单 | 创建 / 更新 / 完成 / 删除（`k4_todo_*`） | `kitten4-collab.js` |
| 作品保存 | 从协作页直接保存作品（`k4_save_work`） | `kitten4-collab.js` |
| 页面公告条 | 顶部公告条（`#k4-page-notice-bar`），可折叠 | `kitten4-collab.js` |
| 画板参考网格 | 给画板叠加可切换的修改网格 | 内联于 `cc-main-bridge.js`（`__ccGrid`） |
| 积木渲染 | 在协作页渲染只读积木图 | `bcmp-render.js` |
| 积木托盘 | 我的积木收藏托盘（`#cc-myb-tray`） | `kitten4-collab.js` |
| 积木调试 | 积木数据调试面板（`#cc-block-debug`） | `kitten4-collab.js` |
| 新手教练 | 首次使用气泡：只教「不说就永远发现不了」的三件事 | `k4-coach.js` |
| 播放器令牌注入 | 给 `kn` 播放器补 `authorization` / `token` 参数（DNR 动态规则） | `background.js` |
| 主世界桥 | 与页面 Blockly 工作区通信、读取积木/选中块 | `cc-main-bridge.js`（MAIN world） |
| 诊断桥 | 页面内诊断上报（`cc-diag-bridge.js`） | 同左 |

**K4 页面 DOM 继承树（扩展注入部分）**

```
document.body
├── #k4-page-notice-bar          页面公告条（fixed，可折叠）
├── #cm-chat-toggle              悬浮球（fixed，可拖拽；位置存 localStorage）
├── #cm-chat-window.k4-chat      协作面板（fixed）
│   ├── header                   成员数 / 邀请码 / 设置 / 关闭
│   ├── tabs                     协作 | 待办
│   ├── 消息列表                 .cm-msg-row（.cm-av-f 双头像、.cm-bubble）
│   └── 输入区                   @ 提及 / 图片 / 积木 / 引用
├── #cc-myb-tray                 我的积木托盘
├── #cc-block-debug              积木调试面板
├── #k4-toast                    轻提示
└── #cc-orphan-banner            身份/连接异常横幅
```

> **注入策略**：所有节点挂在 `document.body` 下、使用 `position: fixed` + 独立 `z-index`，
> **不插入站点自身的 React/Vue 容器**。原因：K4 编辑器重渲染频繁，插入其子树会被
> 虚拟 DOM diff 移除；body 级挂载对站点零侵入，站点升级也不会连带炸掉面板。
> 与页面的数据交互只通过 `cc-main-bridge.js`（MAIN world 桥）读取公开 API（如 Blockly 工作区）。

---

### 4.1 shequ 游玩界面注入结构

目标：`https://shequ.codemao.cn/work/<作品ID>`（作品游玩页）。页面识别：

```js
location.pathname.match(/\/work\/(\d+)/)   // → 作品 ID，用于作品卡/评价/招募挂载
```

**注入继承树**

```
document.body
├── #app                                   ← 站点自身根节点（扩展【不修改、不插入】）
│    ├── 作品播放器 iframe / canvas
│    ├── 作品信息区（作者、点赞、收藏）
│    └── 评论区
│
├── #cm-chat-toggle                        悬浮球（fixed；拖拽位置存 localStorage）
├── #cm-chat-window                        聊天主窗口（fixed）
│   ├── #cm-admin-notice                   公告条（可关闭，ack 存本地）
│   ├── #cm-mute-banner                    禁言/限制提示
│   ├── header                             双头像 + 在线数 + 设置入口
│   ├── tabs                               聊天 | 在线 | 私聊 | 招募
│   ├── 消息列表                           .cm-msg-row / .cm-bubble / .cm-msg-time
│   │                                      .cm-read-status / .cm-msg-recalled
│   ├── #cm-dm-header                      私聊头部（双头像）
│   ├── #cm-dm-messages                    私聊消息容器
│   └── 输入区                             @ 提及 / 图片 / 积木 / 引用 / 举报
│
├── #cm-recruit-detail                     招募详情浮层
├── #cm-recruit-edit-modal                 招募编辑弹窗
├── #cm-image-preview                      图片预览
├── #cm-report-overlay                     举报浮层
├── #cm-user-menu                          用户菜单（私聊/关注/举报）
├── #cm-recall-toast                       撤回提示
├── #cm-iosn-stack                         通知堆栈
├── #cm-myreports-panel                    我的举报
├── #cm-update-about                       更新说明
└── #cm-diag-panel                         诊断面板（仅排障时打开）
```

**为什么这样挂（设计约束）**

| 约束 | 做法 |
| --- | --- |
| 站点是 SPA，路由切换会重渲染 | 面板挂在 `body`，不随站点子树销毁；路由变化只更新「当前作品 ID」 |
| 不能污染站点 DOM（可能触发站点异常/风控） | 只 `appendChild` 到 `body`，不修改 `#app` 内任何节点 |
| 需要响应式与拖拽 | `fixed` 定位 + `localStorage` 保存 `cc_toggle_pos` / `cc_panel_size` |
| 需要读取作品信息 | 只读公开 DOM / 官方公开 API，不改写页面内容 |
| 与站点样式冲突 | 所有类名带 `cm-` / `cc-` 前缀，样式全部内联或独立 `chat.css`，避免影响站点 |

---

### 5. 协作者招募

| 功能 | 说明 |
| --- | --- |
| 发布招募 | 选择作品、填写名额 / 期限 / 要求，落库并在官网展示 |
| 招募列表 | 分页、筛选、排序 |
| 详情与报名 | 查看详情并申请加入 |
| 申请审核 | 作者通过 / 拒绝，带审核意见 |
| 评论 | 招募帖评论、删除自己的评论 |
| 点赞 | 点赞 / 取消点赞 |
| 我的申请 / 我的投稿 | 查询自己发出的申请与收到的投稿 |
| 邀请码 | 为招募生成邀请码、刷新、撤销 |
| 分享加入链接 | 生成一次性/限次加入链接（`share-join`），可撤销 |
| 作品信息卡 | 自动抓取作品封面、作者、简介展示 |

### 6. 作品评价与积木渲染

| 功能 | 说明 |
| --- | --- |
| 作品卡 | 作品封面、作者、统计信息 |
| 作品评价 | 发起评价、查看评价列表、点赞 |
| BCMP 解析 / 渲染 | 解析作品积木 JSON，渲染为可读积木图（只读） |
| 作品 Fork | 从官网一键 fork 作品 |
| 抓取作品信息 | 官方 API 拉取作品元信息 |

### 7. 账号与身份

| 功能 | 说明 |
| --- | --- |
| 编程猫登录 | 浏览器直连官方接口取得身份资料 → 现有身份断言协议；不上传平台 Cookie |
| PICKCAT 登录 | 页面内**同源**请求取得身份 → 服务器签发令牌（凭证不出浏览器） |
| 双身份绑定 | 同一 CodeChat 账号可挂编程猫 + PICKCAT 两个身份 |
| 身份合并 | 双身份合并到一个 `ccUid`（`cc_merge`），避免号段分裂 |
| 防冒充密钥 | 首次绑定下发 `bindSecret`，后续断言必须携带 |
| 别名 | 同一人多账号别名归一（`cc_aliases`） |
| 登录状态探测 | 定时探测登录/退登，退登不再被误拉回在线 |
| 跨站同步 | 官网登录态同步到扩展（需明示授权） |

### 8. 设置

设置页分区：

- **主题配色**：深色 / 浅色 / 跟随系统
- **聊天窗口大小**：面板宽高可调
- **聊天按钮位置**：拖拽定位，持久化
- **浏览器通知**：消息通知开关
- **邮件通知**：绑定邮箱后的邮件提醒（按类别可关）
- **邀请码自动维护**：自动刷新即将过期的邀请码
- **更新来源**：本清理版固定检查 fork 的版本文件，下载入口固定为 fork 源码
- **权限与原理**：逐项说明为何需要该权限

另有：清理本地数据、导出/查看诊断日志、身份卡与解绑。

### 9. 官网

在线服务 `codechat.codemao.64mowan.top` 提供：

- 登录（编程猫 / PICKCAT）、公告、通知中心
- 招募帖列表 / 详情 / 发布 / 报名
- 作品评价
- 隐私政策、儿童隐私规则

> **本仓库只包含扩展**。配套的官网与实时服务为独立私有项目，不随本仓库发布；
> 扩展通过 `config.js` 中配置的地址与之通信。

---

## 安装

### 开发者模式加载（推荐）

1. `Code → Download ZIP` 或 `git clone`
2. 打开 `chrome://extensions`（Edge：`edge://extensions`）→ 开启「开发者模式」
3. 「加载已解压的扩展程序」→ 选择仓库内的 **`extension/`** 目录
4. 打开目标站点，右下角出现聊天入口

> 更新代码后：扩展管理页点「刷新」，目标页面 `Ctrl+F5`。

### 商店

由维护者发布，可能滞后于本仓库；**以本仓库源码为准**。

---

## 安全与隐私（重要）

### PICKCAT：凭证永远不离开浏览器

```
PICKCAT 页面内：fetch('/api/v1/session')      ← 同源，浏览器直接发
        ↓ 只上传公开资料：UUID / 昵称 / 头像 / 等级
CodeChat 服务器：签发会话凭证与身份令牌
        ↓
发消息：WS 携带 pAssert → 验签后挂上 PICKCAT 身份
```

- ✅ 服务器**不接收、不存储** PICKCAT cookie
- ✅ 服务器**不对 PICKCAT 发起携带用户凭证的请求**（历史实现改名 `LEGACY` 永久禁用，可审计）
- ✅ 服务器只接收公开资料、签发并校验自己的令牌

### 编程猫：平台 Cookie 不上传

- 浏览器直接访问官方接口；不拼接 Cookie 请求头、不放宽平台 Cookie 属性。
- CodeChat 仅接收选取的身份资料和您提交的业务数据。
- 需要原始平台 Cookie 的旧端点已删除；服务端拒绝新的请求时不会回退上传凭据。
- 具体兼容性及测试范围见 [清理说明](PRIVACY-HARDENING.md)。

### 防冒充（bindSecret）

- 首次绑定 PICKCAT 身份时，服务端生成 24 字节随机密钥下发，保存在扩展本地存储（页面脚本读不到）
- 此后每次断言必须携带；攻击者即使知道你公开的 PICKCAT UUID 也拿不到令牌
- 已绑定账号迁移需持有该账号的 `codechat_token`（HttpOnly，30 天）

**已知残余风险**：从未在 CodeChat 使用过的 PICKCAT 账号，首次绑定为先到先得；被抢注可联系维护者人工解绑。

### 我们不做什么

- ❌ 不收集账号密码（技术上无法获取）
- ❌ 不存储 PICKCAT cookie
- ❌ 不出售、不出租、不与广告商共享
- ❌ 不在你不知情时以你的名义执行操作

完整条款：[隐私政策](site/privacy.html)（线上 <https://codechat.codemao.64mowan.top/privacy/>）

---

## 关于「同一 Session 跨 IP 使用」

1. **历史上确实存在过**由服务器带用户 cookie 访问 PICKCAT 的实现。该类请求来自服务器出口 IP，与用户浏览器 IP 不同，存在被判定异常（人机验证 / 撤销登录）的可能。
2. 该实现**已于 2026-11-27 永久禁用**；相关函数以 `LEGACY` 命名保留、不再调用，可审计。
3. 现行方案为「凭证不出浏览器」，属安全与合规的架构调整，并非规避平台规则。
4. 若 PICKCAT 提供官方 OAuth，将优先迁移。

**自行验证**：在 PICKCAT 页面发一条消息，打开开发者工具「网络」，过滤 `codechat.codemao.64mowan.top` —— 不会出现任何携带 PICKCAT 凭证的请求。

---

## 开源改造说明（Fork 必读）

本仓库已完成初步开源改造：**所有服务端地址集中在 `extension/config.js`**，其余代码不再硬编码域名。

### 改自己的服务器，只需改一个文件

```js
// extension/config.js
var CC_HOST = 'codechat.example.com';   // ← 改这里
var CC_SERVER = 'https://' + CC_HOST;
var CC_WS = 'wss://' + CC_HOST;
```

自动生效的地方：

| 位置 | 改造方式 |
| --- | --- |
| 全部 JS（原 200+ 处硬编码） | 统一用 `CC_SERVER` / `CC_WS` / `CC_HOST` |
| 域名判断正则 | `CC_HOST_RE` / `CC_SITE_RE`（由 `CC_HOST` 生成） |
| 设置页 / 弹窗里的文档链接 | `data-cc-link="/path"` + `ccApplyLinks()` 运行时补全 |
| `<script>` 加载顺序 | 已在 manifest / HTML 中把 `config.js` 放第一位 |
| Service Worker | `importScripts('config.js')` 位于 `background.js` 第一行 |
| 更新源默认值 | `CC_DEFAULT_UPDATE_SOURCES`（可在设置页覆盖） |

### 仍需你手动处理

1. `extension/manifest.json` 的 `host_permissions`：加入你自己域名
2. `site/privacy.html`、`site/privacy-children.html`：邮箱、官网链接（属于运营方信息）
4. GitHub 更新源里的 `OWNER/REPO` 占位符

### 关于「去硬编码」的边界

- **API 地址**：已完全配置化
- **平台域名**（`shequ.codemao.cn`、`pickcat.dao3.fun`）：属于产品本身依赖的目标站点，保留为常量（未放到 config，避免误改导致注入失败）
- **隐私政策里的联系方式**：运营方信息，按需替换

---

## 架构与目录

```
codechat-extension/
├── config.js               # ★ 配置中心：服务端地址、更新源（fork 只改这里）
├── manifest.json           # MV3 清单
├── background.js           # Service Worker：WS、令牌、DNR、消息路由
├── content.js              # 页面注入：面板、在线列表、消息
├── collab-shared.js        # 共享模块（头像/身份/工具）
├── kitten4-collab.js       # Kitten4 协作页注入
├── cc-main-bridge.js       # 与页面主世界通信（Blockly/画板网格）
├── cc-artboard-grid.js     # 画板网格
├── cc-tips.js / k4-coach.js# 引导提示
├── bcmp-parse.js / bcmp-render.js / myblocks-shared.js
├── moderation.js           # 消息审核规则
├── codechat-site.js        # 官网页面脚本
├── popup.* / settings.*    # 弹窗与设置页
└── privacy.html            # 扩展内隐私政策
```

**服务端不在本仓库**：本项目配套的官网与 WebSocket 服务端是独立维护的私有项目；
本仓库仅保证扩展侧可独立加载、可指向任意兼容服务端（见下方 Fork 说明）。

**身份体系**：扩展持有一个 HttpOnly 会话 Cookie，以及一份有时效的身份令牌；二者均由服务端签发、扩展只负责携带。

---

## 本地开发

### 扩展

```bash
node --check extension/background.js
node --check extension/content.js
```

修改后在 `chrome://extensions` 点「刷新」，页面 `Ctrl+F5`。**无构建步骤**（无打包器）。

### 服务端（不在本仓库）

配套服务端为独立私有项目。本扩展通过 `config.js` 指向的服务端地址通信，
接口契约见 [docs/API.md](docs/API.md)。

---

## 构建与发布

```bash
cd extension
zip -r ../codechat-<version>.zip . -x "*.zip" "*.bak*" "_bak*" "*.txt"
```

要求：**`manifest.json` 必须在 zip 根目录**。

发布：改 `manifest.json` 的 `version` → 改 `version.json` → 打包 → 上传 Releases →（若用 GitHub 作更新源）确认 raw 地址可访问。

---

## 贡献与许可

- 贡献前请读 [CONTRIBUTING.md](CONTRIBUTING.md)
- 安全漏洞请勿公开提 Issue，见 [SECURITY.md](SECURITY.md)
- 许可证：[AGPL-3.0](LICENSE)（如需最大化采用率可改 MIT）
- 本项目为第三方非官方作品；**如你认为使用 CodeChat 存在风险、体验不佳或担心账号安全，请立即停止使用并彻底删除本扩展；没有人强迫你使用。**
