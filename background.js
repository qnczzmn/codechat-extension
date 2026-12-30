importScripts('config.js');
/* ★ dev299 版本指纹：确认加载的是哪一版
   注意：background.js 是 MV3 Service Worker —— 【没有 window】！
   用 self（Service Worker 的全局对象）才能注册成功，
   写 window 会直接抛 "window is not defined" ⇒ Service worker 注册失败
   （Status code 15）⇒ 整个扩展的后台全废。
   这里用 typeof 兜底，两种环境都安全。 */
try { (typeof self !== 'undefined' ? self : (typeof window !== 'undefined' ? window : globalThis)).__CC_BUILD__ = 'dev299-cspfix'; } catch (e) {}
// CodeChat - 编程猫聊天扩展 - 后台脚本 v2.0
let ws = null;
let currentUser = null;
let heartbeatTimer = null;
let _ccWsTokenWait = false;

// ★ 2026-11-01 CC 身份层：pickcat 断言令牌与 cc 资料（pickcat-panel.js 断言成功后写入）
let _ccPAssert = '';   // 12h HMAC 短期令牌：WS user_online / 消息发送随身携带，服务端验签挂载 pickcat 身份
let _ccMe = null;      // { ccUid, identity, shequBound, providers }
let _ccWsToken = '';   /* ★ 2026-12-19：WS 握手显式凭据（与 REST 的 Authorization: Bearer 同源，服务端严格验签）。不再允许无 token 连接。 */
// ★ 2026-11-02：pickcat 断言结果缓存（5 分钟），防止每个标签页反复断言把服务器限流打满
let _pickcatAssertCache = null;   // { at, cookieVal, payload }
let _ccLastProviders = null;      /* ★ 2026-11-08：WS 推送的最新 providers（双身份资料），供 cc_me fallback 用 */
let _osbGetInflight = {};         /* ★ 2026-11-09 双写锁：postId -> [sendResponse...] */
// ★ MV3 SW 冷启动恢复：内存变量会被杀丢——断言令牌必须从 storage 恢复，
//   否则 pickcat 页发消息带不上令牌 → 服务器判成 shequ 脸（图标错、双份的又一根因）
try {
    chrome.storage.local.get(['cc_passert', 'pc_identity', 'cc_token'], function (r) {
        if (r && r.cc_passert) _ccPAssert = String(r.cc_passert);
        if (r && r.cc_pc_bind_secret) _ccPcBindSecret = String(r.cc_pc_bind_secret);
        if (r && r.pc_identity && r.pc_identity.ccUid) _ccMe = r.pc_identity;
        if (r && r.cc_token) _ccWsToken = String(r.cc_token);
    });
} catch (e) {}

const WS_URL = CC_WS + '/codemao-ws';
const EXT_VERSION = (chrome.runtime.getManifest && chrome.runtime.getManifest().version) || '2.7.1';
const VERSION_URL = CC_SERVER + '/version.json';

/* ══════════════════════════════════════════════════════════════
 * ★ 设备指纹（2026-12-10）
 *
 * 为什么 background.js 需要自己的指纹：
 *   content.js 里的 fetch 被 twofa-bundle 的注入器包过 → 自动带 X-CC-Fp。
 *   但 background.js 是 MV3 Service Worker，**不在那个页面上下文里**，
 *   注入器管不到它的 fetch → 请求不带指纹
 *   → 服务端 registerDevice(uid, fp) 拿不到 fp
 *   → 设备永远登记不上 → needTwofa 每次都判 new_device
 *   → 用户「刷新页面就要 2FA」。
 *
 * 指纹来源（与内容脚本的两处指纹保持一致）：
 *   UA + 语言 + 平台 + CPU 核数 + 屏幕分辨率 + 色深 + 时区
 *   —— 这些在「同一台机器同一浏览器」下是稳定的。
 *
 * 持久化：存 chrome.storage.local 的 cc_device_fp，
 *   避免每次 SW 冷启动都重算（重算结果其实一样，但缓存更省）。
 * ══════════════════════════════════════════════════════════════ */
let _ccDeviceFp = '';
let _ccDeviceFpReady = false;

function _ccComputeDeviceFingerprint() {
    try {
        const parts = [];
        const nav = (typeof navigator !== 'undefined') ? navigator : null;
        if (nav) {
            parts.push(String(nav.userAgent || ''));
            parts.push(String(nav.language || ''));
            parts.push(String(nav.languages ? nav.languages.join(',') : ''));
            parts.push(String(nav.platform || ''));
            parts.push(String(nav.hardwareConcurrency || ''));
        }
        const scr = (typeof screen !== 'undefined') ? screen : null;
        if (scr) {
            parts.push(String(scr.width || '') + 'x' + String(scr.height || ''));
            parts.push(String(scr.colorDepth || ''));
        }
        parts.push(String(new Date().getTimezoneOffset()));
        if (!parts.length) parts = ['sw-env'];

        /* Service Worker 里没有 crypto.subtle 的同步 sha256，
           ���用简单确定性哈希（FNV-1a 64bit，输出 16 位十六进制）。
           稳定性要求 > 抗碰撞要求：同一台机必须每次一样。 */
        const s = parts.join('|');
        let h1 = 0x811c9dc5, h2 = 0x01000193;
        for (let i = 0; i < s.length; i++) {
            const c = s.charCodeAt(i);
            h1 = (h1 ^ c) >>> 0; h1 = Math.imul(h1, 0x01000193) >>> 0;
            h2 = (h2 + c * (i + 1)) >>> 0; h2 = Math.imul(h2 ^ h2, 0x85ebca6b) >>> 0;
        }
        const hex = (n) => ('00000000' + (n >>> 0).toString(16)).slice(-8);
        return (hex(h1) + hex(h2)).slice(0, 16);
    } catch (e) {
        return '';
    }
}

/**
 * 取设备指纹（同步返回）。
 * MV3 SW 没有 window.screen 的完整信息，但 navigator 有 UA/平台/语言 ——
 * 这些已经足够稳定。
 */
function _ccGetDeviceFingerprint() {
    if (_ccDeviceFp) return _ccDeviceFp;
    /* 同步读缓存（chrome.storage.local.get 是异步的，所以用同步的 fallback） */
    try {
        const r = chrome.storage.local.get('cc_device_fp');
        if (r && r.cc_device_fp) {
            _ccDeviceFp = String(r.cc_device_fp);
            _ccDeviceFpReady = true;
            return _ccDeviceFp;
        }
    } catch (e) {}
    const fp = _ccComputeDeviceFingerprint();
    if (fp) {
        _ccDeviceFp = fp;
        _ccDeviceFpReady = true;
        try { chrome.storage.local.set({ cc_device_fp: fp }); } catch (e2) {}
    }
    return _ccDeviceFp;
}

/* 预热：异步读一次 storage，命中就直接用 */
try {
    chrome.storage.local.get(['cc_device_fp'], function (r) {
        if (r && r.cc_device_fp) { _ccDeviceFp = String(r.cc_device_fp); _ccDeviceFpReady = true; }
    });
} catch (e3) {}

let _sendQueue = [];
let _k4Projects = []; // 已订阅的 Kitten4 项目列表（用于断开后重连）
// ★ 2026-09-20：标签页 → 作品 映射。用来实现「关掉某作品的 K4 页面 = 离开协作」。
//   （之前是靠 WS 连接断开来猜，刷新/断线/后台 SW 都会误判，用户明确要求改成页面生命周期判定）
let _k4TabMap = {};
let _reconnectTimer = null;
let _reconnectAttempts = 0;

// ===== ★ 2026-09-13 浏览器端诊断日志（bg 单写者：统一收集并持久化，面板里可查看/导出） =====
var _CC_LOGBUF = [];
var _ccLogSid = Math.random().toString(36).slice(2, 6);
var _ccLogDirty = false;
/* ★ dev316：cc_log 节流表（同事件同类内容 5 秒内只记 1 条） */
var _ccLogThrottle = {};
var _lastLogOnlineSig = '';
var _lastStateLogKey = ''; var _lastStateLogAt = 0;
function _slog(evt, detail) {
    try {
        _CC_LOGBUF.push({ t: Date.now(), s: 'bg', e: String(evt || ''), d: String(detail == null ? '' : detail).slice(0, 240) });
        if (_CC_LOGBUF.length > 1000) _CC_LOGBUF.splice(0, _CC_LOGBUF.length - 1000);
        if (!_ccLogDirty) {
            _ccLogDirty = true;
            setTimeout(function() {
                _ccLogDirty = false;
                try { chrome.storage.local.set({ cc_dbg_log: _CC_LOGBUF }); } catch(e) {}
            }, 1200);
        }
    } catch(e) {}
}
try { chrome.storage.local.get('cc_dbg_log', function(r) { if (r && Array.isArray(r.cc_dbg_log) && r.cc_dbg_log.length) { _CC_LOGBUF = r.cc_dbg_log.slice(-1000).concat(_CC_LOGBUF); if (_CC_LOGBUF.length > 1000) _CC_LOGBUF.splice(0, _CC_LOGBUF.length - 1000); } }); } catch(e) {}
_slog('boot', 'sid=' + _ccLogSid);

// ===== 假死检测 & 连接状态 =====
let _lastServerMsgTime = 0;   // 最近一次收到任何服务器消息（含 heartbeat_ack）的时间
let _lastStatusSent = null;   // 状态防抖：{ status, projectId, at }（同状态+同作品 5s 内不重发）
let _lastSyncAt = 0;          // sync_online 防抖：1.5s 内多个页面同时请求只发一次
/* ★★★★★ 2026-12-13【实时消息断线丢失】
   用户反馈：不刷新页面就收不到新消息，刷新后才一次性全出来。

   根因：服务端 /api/codemao/messages **早就支持 afterSeq 断线补齐**
   （codemao-server.js:2090 注释「afterSeq=断线补齐（返回 seq>afterSeq 的消息）」），
   但客户端从头到尾没用过 —— 每次都是打开面板时才全量拉一次。
   于是 WS 断开期间（后台标签休眠、网络抖动、扩展被回收唤醒）收到的消息，
   在这条连接上永久丢失，只能等下次打开面板全量拉才补回来。

   现在：记住处理过的最大 seq，重连成功后按 afterSeq 增量补齐，
   把漏掉的消息补推给页面。老消息没有 seq 的用 time 兜底（与服务端一致）。*/
let _lastMsgSeq = 0;          // 已处理的最大消息 seq（断线补齐游标）
/* ★ 2026-12-13：游标持久化。
   MV3 的后台脚本会被浏览器回收，重启后内存变量全部归零。
   游标归零 ⇒ 补齐逻辑无法判断新旧 ⇒ 要么漏补，要么把旧消息当新的重推。
   存到 storage.local，重启后接着用。

   存的是「每个用户一条」，因为 seq 是全站递增的，
   不同账号混用同一个游标会让小 seq 的账号收到大 seq 的过滤结果。 */
const _CC_SEQ_KEY = 'cc_last_msg_seq';
let _lastMsgSeqByUid = {};    // uid -> seq

function _ccSeqSave(uid, seq) {
    try {
        if (!uid || !seq) return;
        _lastMsgSeqByUid[uid] = seq;
        chrome.storage.local.set({ [_CC_SEQ_KEY]: _lastMsgSeqByUid });
    } catch (e) {}
}

function _ccSeqLoad(uid) {
    try {
        var v = _lastMsgSeqByUid[uid];
        return v ? Number(v) || 0 : 0;
    } catch (e) { return 0; }
}

/* 后台脚本启动时恢复游标 */
try {
    chrome.storage.local.get([_CC_SEQ_KEY], function (r) {
        if (r && r[_CC_SEQ_KEY] && typeof r[_CC_SEQ_KEY] === 'object') {
            _lastMsgSeqByUid = r[_CC_SEQ_KEY];
        }
    });
} catch (e) {}
let _tabStatuses = {};        // tabId -> { status, at, projectId }：各 tab 的最近上报，仅用于补 projectId；权威状态由活动标签页推导
let _deadCheckTimer = null;   // 死连接检测定时器
const DEAD_TIMEOUT = 30000;   // 30 秒无任何服务器消息 → 判定假死，主动断开重连
let _wsStatus = 'disconnected'; // connected | connecting | disconnected
let _lastNotifyKey = '';       // 通知去重：上次通知的 title::message
let _lastNotifyTime = 0;       // 通知去重：上次发送时间戳
var _cssCache = {};            // ★ 2026-09-23：fetch_css 的样式表内存缓存（url -> css 文本）
// ★ 2026-09-21：带按钮的系统通知——记下「这个通知上的按钮点了要干什么」
let _notifActions = {};        // nid -> { buttons:[{title,action,...}], primary:{...} }
// 广播 WS 状态给所有前端页面（社区 + Kitten4），供 UI 显示连接指示
function _broadcastWsStatus(status) {
    if (status === _wsStatus) return;
    _wsStatus = status;
    var payload = { type: 'ws_status', status: status };
    notifyContent(payload);
    notifyK4(payload);
    updateBadge(status);
}

// ★ 2026-09-22：工具栏角标改版 —— 不再闪烁「已连接/断开」状态，改成「未读消息 + 待处理协作申请」的闪烁角标。
//   连接状态仍然在 popup 里显示（连接状态：已连接），角标只负责提醒「有事要处理」。
var _badgeBlinkTimer = null;
var _badgeBlinkOn = false;
var _badgeLoopStarted = false;
var _badgeRefreshing = false;
var _badgeStat = { msg: 0, apps: 0, total: 0, ts: 0 };

function _badgeStartLoop() {
    if (_badgeLoopStarted) return;
    _badgeLoopStarted = true;
    setInterval(refreshUnreadBadge, 30000);
}
function _badgeKick() {
    try {
        _badgeStartLoop();
        if (Date.now() - (_badgeStat.ts || 0) > 5000) refreshUnreadBadge();
    } catch (e) {}
}

function _badgePaint() {
    try {
        var total = _badgeStat.total || 0;
        if (_badgeBlinkTimer) { clearTimeout(_badgeBlinkTimer); _badgeBlinkTimer = null; }
        _badgeBlinkOn = false;
        if (!total) { chrome.action.setBadgeText({ text: '' }); return; }
        chrome.action.setBadgeBackgroundColor({ color: _badgeStat.apps > 0 ? '#f0803c' : '#3b82f6' });
        try {
            chrome.action.setTitle({ title: 'CodeChat · ' + _badgeStat.msg + ' 条未读消息' + (_badgeStat.apps ? (' · ' + _badgeStat.apps + ' 个待处理协作申请') : '') });
        } catch (e) {}
        var txt = total > 99 ? '99+' : String(total);
        function tick() {
            _badgeBlinkOn = !_badgeBlinkOn;
            try { chrome.action.setBadgeText({ text: _badgeBlinkOn ? txt : '' }); } catch (e) {}
            _badgeBlinkTimer = setTimeout(tick, 1600);
        }
        _badgeBlinkOn = true;
        chrome.action.setBadgeText({ text: txt });
        _badgeBlinkTimer = setTimeout(tick, 1600);
    } catch (e) {}
}

function refreshUnreadBadge() {
    if (_badgeRefreshing) return;
    _badgeRefreshing = true;
    var finish = function () { _badgeRefreshing = false; _badgePaint(); };
    var _uid = (currentUser && currentUser.id) ? String(currentUser.id) : '';
    if (!_uid) { _badgeStat = { msg: 0, apps: 0, total: 0, ts: Date.now() }; finish(); return; }
    fetch(CC_API + '/codemao/notifications?userId=' + encodeURIComponent(_uid), { credentials: 'include' })
        .then(function (r) { return r.json(); })
        .then(function (d) { _badgeStat.msg = (d && d.unread) || 0; })
        .catch(function () {})
        .then(function () {
            return fetch(CC_API + '/kitten4/recruitment/my-applications?authorId=' + encodeURIComponent(_uid), { credentials: 'include' })
                .then(function (r) { return r.json(); })
                .then(function (d) {
                    var apps = (d && d.applications) || [];
                    _badgeStat.apps = apps.filter(function (a) { return a && a.status === 'pending'; }).length;
                })
                .catch(function () {});
        })
        .then(function () {
            _badgeStat.total = (_badgeStat.msg || 0) + (_badgeStat.apps || 0);
            _badgeStat.ts = Date.now();
            finish();
        });
}

// 兼容旧调用点（WS 状态变化时调用）：状态不再改角标，只顺带保证未读轮询在跑
function updateBadge(status) { _badgeKick(); }

// ===== 安全修复（H2）：撤销「编程猫会话 cookie 降级为 SameSite=None」=====
//   旧版本（upgradeCodemaoCookies）会把编程猫的关键会话 cookie 改写成 SameSite=None，
//   让官网里跨站嵌入的播放器 iframe 带上登录态。代价是：任何第三方网站对 codemao.cn
//   发起的跨站请求都会带上用户登录态，等于关掉了编程猫依赖的 SameSite=Lax CSRF 防护。
//   播放器登录态已由 syncPlayerCookieRule（DNR 规则）处理，这里不再降级 cookie。
//
//   对已被旧版本改写过的用户：扩展安装/更新后执行一次回滚，把这些 cookie 恢复为
//   SameSite=Lax（编程猫自己种下时的取值）。编程猫下次续期/重新登录时会再按自己的设置重种。
var CC_SAMESITE_REVERT_KEY = 'cc_samesite_reverted_v1';
var CC_SESSION_COOKIE_RE = /^(Authorization|authorization|session|sessionId|sessionid|token|jwt|kid|phpalchemyGUID|kuaikanweb|ctt|kt_captch)|(_uid|uid|login|sid)$/i;
function revertCodemaoCookieDowngrade() {
    try {
        chrome.storage.local.get([CC_SAMESITE_REVERT_KEY], function (r) {
            if (r && r[CC_SAMESITE_REVERT_KEY]) return;
            chrome.cookies.getAll({ domain: 'codemao.cn' }, function (cks) {
                var targets = (cks || []).filter(function (c) {
                    return c && c.sameSite === 'no_restriction' &&
                        (CC_SESSION_COOKIE_RE.test(c.name) || /Authorization/i.test(c.name));
                });
                var left = targets.length, fixed = 0;
                function done() {
                    console.log('[BG][CookieRevert] SameSite 回滚完成 ' + fixed + '/' + targets.length);
                    var o = {}; o[CC_SAMESITE_REVERT_KEY] = Date.now();
                    try { chrome.storage.local.set(o); } catch (e) {}
                }
                if (!left) { done(); return; }
                targets.forEach(function (c) {
                    var host = String(c.domain || '').replace(/^\./, '') || 'codemao.cn';
                    var d = {
                        url: 'https://' + host + (c.path || '/'),
                        name: c.name, value: c.value,
                        path: c.path || '/',
                        secure: !!c.secure, httpOnly: !!c.httpOnly,
                        sameSite: 'lax',
                        storeId: c.storeId
                    };
                    if (!c.hostOnly) d.domain = c.domain;           // host-only cookie 不能带 domain，否则会变成域 cookie
                    if (!c.session && c.expirationDate) d.expirationDate = c.expirationDate;
                    try {
                        chrome.cookies.set(d, function () {
                            if (!chrome.runtime.lastError) fixed++;
                            if (--left <= 0) done();
                        });
                    } catch (e) { if (--left <= 0) done(); }
                });
            });
        });
    } catch (e) {}
}
try { revertCodemaoCookieDowngrade(); } catch (e) {}

// ===== ★ 2026-10-17：播放器 iframe 登录态修复（DNR 网络层注入 authorization）=====
// 【根因】官网详情页把 player.codemao.cn 嵌成**跨站 iframe**（顶层是 64mowan.top）。
//   播放器向 api.codemao.cn 发 withCredentials 请求时，"site for cookies" = 顶层站点
//   64mowan.top ≠ codemao.cn ⇒ 编程猫自己种的会话 cookie（含 authorization）一律不带
//   ⇒ 播放器判定未登录，显示「你还未登录，登录后体验更棒哦～」。
// 【为什么只升级 SameSite 不够】编程猫的 cookie 是 Lax；即使改成 None+Secure，
//   Chrome 淘汰三方 cookie / 用户手动关闭后照样失效。旧代码还漏了 `*.codemao.cn`
//   主机权限，连 set 都写不进去 —— 这就是「一直修不好」的真正原因。
// 【正解】用 declarativeNetRequest 在**网络层**给编程猫自己发起的请求补 authorization 头，
//   完全绕开 SameSite / 三方 cookie；并用 initiatorDomains 限定只有 codemao 页面发起才生效，
//   绝不把用户 token 泄露给任意第三方站点。
var PLAYER_COOKIE_RULE_ID = 9001;
var PLAYER_TOKEN_RULE_ID = 9002;
var _playerRuleBusy = false;
function syncPlayerCookieRule(reason) {
    if (_playerRuleBusy) return;
    _playerRuleBusy = true;
    var _done = function () { _playerRuleBusy = false; };
    try {
        var DNR = chrome.declarativeNetRequest;
        if (!DNR) { _done(); return; }
        /* ★ 2026-10-17 修正（实测 KittenN 播放器的登录探测走 api-**creation**.codao.cn，
           旧 urlFilter '||api.codemao.cn/' 匹配不到 → 注入从未生效）：
           ① 用 regexFilter 同时覆盖 api.codemao.cn 与 api-creation.codemao.cn；
           ② cookie 改用 getAll({domain:'codemao.cn'}) 全域找 authorization
              （真实登录态的 Domain 可能是 .codemao.cn / kn.codemao.cn 等，按单一子域读会漏）。
           ★★ 2026-10-18 重大修正：kn 播放器（kn.codemao.cn/player）压根不认 Cookie 注入！
           bundle 里所有 axios 实例都是 headers:{authorization:new URL(location).searchParams.get('token')}
           + withCredentials —— 登录态来自 **URL 上的 token 参数**（编程猫官方嵌播放器就这么带）。
           headless CDP 实测：无 token → GET /tiger/v3/web/accounts/profile 403（播放器显示未登录）；
           带 token → 0 个失败请求。所以规则 9001（补 Cookie 头）对 kn 永远无效，
           必须再用 DNR redirect 规则 9002 把 token 拼进播放器 URL。 */
        chrome.cookies.getAll({ domain: 'codemao.cn' }, function (cks) {
            var val = '';
            try {
                for (var i = 0; i < (cks || []).length; i++) {
                    if (cks[i] && cks[i].name === 'authorization' && cks[i].value) { val = String(cks[i].value); break; }
                }
            } catch (e2) {}
            if (!val) {
                // 没登录态 → 撤掉规则，别残留
                try { DNR.updateDynamicRules({ removeRuleIds: [PLAYER_COOKIE_RULE_ID, PLAYER_TOKEN_RULE_ID] }, function () { void chrome.runtime.lastError; _done(); }); }
                catch (e) { _done(); }
                return;
            }
            var rule = {
                id: PLAYER_COOKIE_RULE_ID,
                priority: 1,
                action: {
                    type: 'modifyHeaders',
                    requestHeaders: [
                        { header: 'Cookie', operation: 'append', value: 'authorization=' + val }
                    ]
                },
                condition: {
                    /* ★ 2026-10-17 修正②：不能加 domainType:'thirdParty' —— DNR 按 eTLD+1
                       判站点，kn.codemao.cn → api-creation.codemao.cn 同属 codemao.cn 是
                       **firstParty**，加 thirdParty 会导致规则永不匹配（实测注入全落空）。
                       安全性由 initiatorDomains 保证：只有编程猫自己的页面发起才注入。 */
                    regexFilter: '^https?://api(-creation)?\\.codemao\\.cn/',
                    resourceTypes: ['xmlhttprequest'],
                    /* ★ 2026-11-05 严重 bug 修复：原来这里列了 shequ / www / kitten4 / kn
                       （编程猫自己的页面）。它们与 api.codemao.cn 同属 codemao.cn = first-party，
                       浏览器本来就带了真 authorization cookie，规则再 append 一个同名
                       ⇒ 后端取到插件补的那个 ⇒ /web/users/details 401
                       ⇒ 用户实拍的「已登录却被跳成未登录；关掉插件刷新就正常」。
                       只保留真正需要的：被我们站点跨站嵌入的播放器 + 我们自己的站点。 */
                    /* 安全修复（M2）：initiatorDomains 会连子域一起匹配，旧列表里的 '64mowan.top'
                       等于放行 *.64mowan.top 下任何页面以用户身份调用编程猫 API。只留确实需要的精确主机。 */
                    initiatorDomains: ['player.codemao.cn', CC_HOST + '']
                }
            };
            /* ★ 2026-10-18：kn 播放器登录态 = URL 上的 token 参数（axios 直接读 searchParams）。
               用 DNR redirect 把 authorization 拼到 iframe URL 后面（?type=2&workId=x → ...&token=JWT）。
               ★★ regexFilter 必须**排除已带 token= 的 URL**：DNR 会对重定向后的新 URL 再次匹配规则，
               若用 (.*) 通吃，会在同一 URL 上反复追加 token → Chrome 20 跳重定向上限 → 播放器直接崩
               （实测 20+ 次 Document 请求全挂）。RE2 无负向先行断言，用字符类交替手工排除 "token=" 子串：
               (?:[^t]|t[^o]|to[^k]|tok[^e]|toke[^n]|token[^=])*  =  任何不含 "token=" 的串。
               副作用仅限 query 以 "token" 结尾或含 "xtoken=" 之类的 URL 不拼 token——播放器不会遇到。 */
            var tokenRule = {
                id: PLAYER_TOKEN_RULE_ID,
                priority: 1,
                action: {
                    type: 'redirect',
                    redirect: { regexSubstitution: 'https://kn.codemao.cn/player?\\1&token=' + val }
                },
                condition: {
                    regexFilter: '^https://kn\\.codemao\\.cn/player\\?((?:[^t]|t[^o]|to[^k]|tok[^e]|toke[^n]|token[^=])*)$',
                    /* 安全修复（M2）：以前不限发起方 —— 任意网站嵌一个 kn 播放器 iframe 或跳转过去，
                       用户的 authorization JWT 就会被拼进 URL（进历史、日志、Referer）。
                       现在只对 CodeChat 官网嵌入的播放器 iframe 生效；不再改写顶层导航。 */
                    initiatorDomains: [CC_HOST + ''],
                    resourceTypes: ['sub_frame']
                }
            };
            try {
                DNR.updateDynamicRules({ removeRuleIds: [PLAYER_COOKIE_RULE_ID, PLAYER_TOKEN_RULE_ID], addRules: [rule, tokenRule] }, function () {
                    void chrome.runtime.lastError;
                    if (reason !== 'silent') console.log('[BG][PlayerCookie] authorization 注入/token 拼接规则已更新 (' + (reason || '') + ')');
                    _done();
                });
            } catch (e) { _done(); }
        });
    } catch (e) { _done(); }
}
// 触发点：SW 启动 / 登录 / 定期 / authorization cookie 变化
try { syncPlayerCookieRule('sw-start'); } catch (e) {}
try {
    chrome.cookies.onChanged.addListener(function (info) {
        try {
            var c = info && info.cookie;
            if (c && c.name === 'authorization' && /codemao\.cn$/i.test(String(c.domain || '').replace(/^\./, ''))) {
                syncPlayerCookieRule('cookie-change');
                /* ★ 重新登录（authorization 被写入/更新）→ 解除退登标记 */
                if (!info.removed && c.value) { try { _ccSetSqLoggedOut(false); } catch (e) {} }
            }
            /* ★ 2026-11-05（用户实拍「我退出了 pickcat 登录！还显示我有关联 pickcat！？」）：
               pickcat_session 被移除 = 用户退出 pickcat。这是最可靠的信号
               —— 不依赖有没有开着编程猫页面（sendOnline 只在有 shequ 身份时才发）。 */
            /* ★★ 2026-11-07 根治「退出编程猫还能发」的洞：以前只监听 pickcat_session，
               编程猫登出（authorization cookie 被移除）没人知道 → 服务端 presence 仍然 alive。 */
            if (c && c.name === 'authorization' && info && info.removed && /codemao\.cn$/i.test(String(c.domain || '').replace(/^\./, ''))) {
                _ccSetSqLoggedOut(true);
                if (ws && ws.readyState === WebSocket.OPEN) {
                    /* ★★★ 2026-11-08：页面侧实测确认未登录（连续两次 users/details 无 id）
           → probeState=nologin，服务端据此落账号级退登标记（不再盲信客户端的「我退登了」）。 */
        try { _send({ type: 'cc_sq_logout', probeState: 'nologin' }); } catch (e) {}
                    console.log('[BG][CC] authorization 被移除（编程猫登出）→ cc_sq_logout');
                }
            }
            if (c && c.name === 'pickcat_session' && /pickcat\.(dao3\.fun|com)$/i.test(String(c.domain || '').replace(/^\./, ''))) {
                if (info && info.removed) {
                    _ccPcKnown = false;
                    if (ws && ws.readyState === WebSocket.OPEN) {
                        try { _send({ type: 'cc_pc_logout' }); } catch (e) {}
                        console.log('[BG][CC] pickcat_session 被移除 → cc_pc_logout');
                    }
                } else {
                    _ccPcKnown = true;
                    // 专用消息：不依赖有没有编程猫身份（user_online 只在有 shequ 身份时才发得出）
                    if (ws && ws.readyState === WebSocket.OPEN) {
                        try { _send({ type: 'cc_pc_login' }); } catch (e) {}
                    }
                }
            }
        } catch (e) {}
    });
} catch (e) {}

// ===== MV3 Service Worker 保活 =====
// Chrome MV3 的 Service Worker 空闲 ~5 分钟会被系统终止，导致 WS 断开
// 用 chrome.alarms 每 3 分钟唤醒一次，保持 SW 存活
const SW_KEEPALIVE_ALARM = 'cm_sw_keepalive';
function setupKeepalive() {
    try {
        // MV3 alarms 最小周期为 1 分钟，缩到最小以尽快发现并恢复断线
        chrome.alarms.create(SW_KEEPALIVE_ALARM, { periodInMinutes: 1 });
    } catch(e) {
        console.warn('[CM] alarms API 不可用，回退到 setInterval 保活');
        setInterval(function() { if (currentUser && (!ws || ws.readyState !== WebSocket.OPEN)) connectWS(); }, 60000);
    }
}
// 是否还有编程猫相关页面开着（用于按需连接 WS，省资源）
function hasCodemaoTab(cb) {
    chrome.tabs.query({ url: [
        'https://shequ.codemao.cn/*',
        'https://kitten4.codemao.cn/*',
        'https://kn.codemao.cn/*',
        'https://creation.codemao.cn/*',
        'https://create.codemao.cn/*',
        'https://www.codemao.cn/*',
        'https://shequ.pickcat.com/*', 'https://pickcat.dao3.fun/*',    /* ★ dev364：PICKCAT 也是 CodeChat 界面，
                                            只开 pickcat 时同样要建立/保持 WS 连接 */
        CC_SERVER + '/*'
    ] }, function(tabs) { try { cb(!!(tabs && tabs.length > 0)); } catch(e) { cb(false); } });
}

// ===== ★ 2026-09-19：常驻在线（默认开） =====
// 用户要求：不管有没有打开编程猫页面，扩展都要保持 WS 连接，能收到私聊/举报/协作通知。
// 关掉时恢复旧行为（只在有编程猫页面时连接，省资源）。
var _alwaysOnline = true;
try { chrome.storage.local.get('cm_always_online', function(r) { _alwaysOnline = !(r && r.cm_always_online === false); }); } catch(e) {}
try {
    chrome.storage.onChanged.addListener(function(ch, area) {
        if (area !== 'local' || !ch.cm_always_online) return;
        _alwaysOnline = !(ch.cm_always_online.newValue === false);
        if (_alwaysOnline) { ensureBackgroundLogin(function(ok) { if (ok && (!ws || ws.readyState !== WebSocket.OPEN)) connectWS(); }); }
        else { checkAndOffline(); }
    });
} catch(e) {}
// 没有编程猫页面时，background 自己用 cookie 确认一次登录态（不再依赖页面注入）
var _bgLoginBusy = false;
/* ★★★ 2026-11-29【严重·换账号串号】
   现象：登录账号 A 并绑定后，退出改登账号 B，
        仍以 A 的身份发消息、以 A 的身份进官网。
   根因（两层）：
     ① 服务端 auth/session 只要票据有效就无条件续签，完全不看 cookie 是谁
     ② 扩展侧 ensureBackgroundLogin 在有 currentUser 时直接短路续签，不校验账号是否已变
   服务端已改为「带 cookie 时必须核对票据与 cookie 一致，否则 409 identity_changed」。
   扩展这一侧要做的：
     · 实时取当前编程猫 uid（_fetchCurrentUser 用 credentials:'include'，可信）
     · 与本地 last_sq_uid 比对，不一致 → 清掉旧票据，再强制走完整核验
   这样新旧账号切换时不会沿用旧票据。 */
function _ccSqUidChanged(realUid, cb) {
    try {
        chrome.storage.local.get(['cc_last_sq_uid', 'cc_uid_map', 'cc_state'], function (r) {
            var last = r && r.cc_last_sq_uid ? String(r.cc_last_sq_uid) : '';
            var now = realUid ? String(realUid) : '';
            var map = (r && r.cc_uid_map) || {};
            var state = (r && r.cc_state) || {};
            /* ★ 2026-12-19：双身份同一人 —— cc_last_sq_uid 存的是社区号(1198872864)，
               _fetchCurrentUser 也可能返回 CC 号(9205157858)，二者经 cc_uid_map 互为别名。
               过去直接比字符串把它当「换账号」→ 清掉有效票据 → 面板反复显示未登录。
               只要两号在同一账号的别名表里，就绝不算换号。
               ★ 冷启动时内存 _ccUidToBcm 尚未异步加载完成，故直接从 storage 取表。 */
            var _sameAccount = false;
            if (last && now && last !== now) {
                try {
                    if (map[now] === last || map[last] === now) _sameAccount = true;
                    if (!_sameAccount && (_ccUidToBcm[now] === last || _ccUidToBcm[last] === now)) _sameAccount = true;
                    if (!_sameAccount && state.legacy && state.ccUid) {
                        if ((String(state.legacy) === last && String(state.ccUid) === now) ||
                            (String(state.legacy) === now && String(state.ccUid) === last)) _sameAccount = true;
                    }
                    if (!_sameAccount && _ccNormalizeUid && String(_ccNormalizeUid(now)) === String(_ccNormalizeUid(last))) _sameAccount = true;
                } catch (eEq) {}
            }
            var changed = !!(last && now && last !== now && !_sameAccount);
            if (changed) console.log('[BG][AUTH] 检测到编程猫账号切换 ' + last + ' → ' + now + '，将清除旧票据');
            /* 同一人的别名不算切换，保留原记录（不要把它改成 CC 号，否则下次又和社区号不相等）。 */
            try { if (!_sameAccount) chrome.storage.local.set({ cc_last_sq_uid: now }); } catch (e) {}
            try { cb(changed); } catch (e) {}
        });
    } catch (e) { try { cb(false); } catch (e2) {} }
}

/* 清掉本地 CodeChat 票据（host-only 与旧域级都清），强制下次走完整核验 */
function _ccClearAuthCookies(cb) {
    var left = 4;
    function done() { if (--left <= 0) { try { cb(); } catch (e) {} } }
    _ccWsToken = '';
    try { chrome.storage.local.remove(['cc_token'], function () { void chrome.runtime.lastError; }); } catch (eT) {}
    try {
        chrome.cookies.remove({ url: CC_SERVER + '/', name: 'codechat_token' }, function () { void chrome.runtime.lastError; done(); });
        chrome.cookies.remove({ url: CC_SERVER + '/', name: 'codechat_uid' }, function () { void chrome.runtime.lastError; done(); });
        chrome.cookies.remove({ url: 'https://64mowan.top/', name: 'codechat_token' }, function () { void chrome.runtime.lastError; done(); });
        chrome.cookies.remove({ url: 'https://64mowan.top/', name: 'codechat_uid' }, function () { void chrome.runtime.lastError; done(); });
    } catch (e) { try { cb(); } catch (e2) {} }
}

/* ★ 2026-12-19：把服务端签发的会话写入域级 cookie（.codechat.com.cn）。
   API 在 api.codechat.com.cn、页面在 codechat.com.cn，必须域级才能两边都带上。 */
function _ccWriteAuthCookies(token, uid) {
    if (!token) return;
    _ccWsToken = String(token);
    try { chrome.storage.local.set({ cc_token: String(token), ccUid: String(uid || '') }, function () { void chrome.runtime.lastError; }); } catch (eSt) {}
    var exp = Math.floor(Date.now() / 1000) + 30 * 24 * 3600;
    try {
        chrome.cookies.set({ url: 'https://codechat.com.cn/', domain: '.codechat.com.cn', name: 'codechat_token', value: String(token),
            path: '/', secure: true, httpOnly: true, sameSite: 'no_restriction', expirationDate: exp }, function () { void chrome.runtime.lastError; });
        chrome.cookies.set({ url: 'https://codechat.com.cn/', domain: '.codechat.com.cn', name: 'codechat_uid', value: String(uid || ''),
            path: '/', secure: true, httpOnly: false, sameSite: 'no_restriction', expirationDate: exp }, function () { void chrome.runtime.lastError; });
    } catch (e) {}
}

function ensureBackgroundLogin(cb) {
    if (currentUser && currentUser.id) {
        /* ★ 2026-11-29：不能直接短路续签 —— 用户可能已经换了账号，但 currentUser 还是旧的。
           先实时问一次编程猫「现在登录的是谁」，与上次记录比对。 */
        _fetchCurrentUser().then(function (uNow) {
            var realId = (uNow && uNow.id) ? String(uNow.id) : '';
            _ccSqUidChanged(realId, function (changed) {
                if (changed) {
                    _ccClearAuthCookies(function () {
                        currentUser = uNow;
                        try { saveUserToStorage(); } catch (e) {}
                        try { ensureServerSession(true); } catch (e) {}
                        if (cb) cb(true);
                    });
                    return;
                }
                try { ensureServerSession(false); } catch(e) {}
                if (cb) cb(true);
            });
        }).catch(function () {
            try { ensureServerSession(false); } catch(e) {}
            if (cb) cb(true);
        });
        return;
    }
    if (_bgLoginBusy) return;
    _bgLoginBusy = true;
    _fetchCurrentUser().then(function(u) {
        _bgLoginBusy = false;
        if (u && u.id) {
            var _prevId = (currentUser && currentUser.id) ? String(currentUser.id) : '';
            currentUser = u;
            saveUserToStorage();
            try { syncPlayerCookieRule('login'); } catch (e) {}
            _ccSqUidChanged(String(u.id), function (changed) {
                /* ★ 2026-12-19：只有「真正换号」才清票据。
                   冷启动时 currentUser 尚未从 storage 恢复，_prevId 为空；
                   过去 `|| !_prevId` 把每次冷启动都当首次登录 → 清掉有效票据
                   → 面板反复显示未登录。换号已由 changed 覆盖；首次登录本就无票据可清。 */
                if (changed) {
                    _ccClearAuthCookies(function () { try { ensureServerSession(true); } catch(e) {} });
                } else {
                    try { ensureServerSession(true); } catch(e) {}
                }
                void _prevId;
            });
            updateBadge(_wsStatus);
            if (!ws || ws.readyState !== WebSocket.OPEN) connectWS();
            if (cb) cb(true);
        } else {
            if (cb) cb(false);
        }
    }).catch(function() { _bgLoginBusy = false; if (cb) cb(false); });
}

chrome.alarms.onAlarm.addListener(function(alarm) {
    if (alarm.name === SW_KEEPALIVE_ALARM) {
        // 播放器登录态由 DNR 规则处理（安全修复 H2：不再把会话 cookie 降级为 SameSite=None）
        try { syncPlayerCookieRule('alarm'); } catch (e) {}
        /* ★ 2026-11-05：每分钟校准一次 pickcat 登录态。
           这是唯一不依赖「有没有开着编程猫页面」的检测路径 ——
           sendOnline 只在有 shequ 身份时才会发出，pickcat-only 用户必须靠这里。
           内部只在状态真的变化时才发消息，常态开销是一次 cookie 读取。 */
        try { _ccCheckPcLogin(); } catch (e) {}
        // ★ 2026-09-19：常驻在线模式——不再要求「有编程猫页面开着」。
        //   没登录就自己静默补一次登录（background 有 cookie 权限），然后无条件保持 WS。
        if (_alwaysOnline) {
            ensureBackgroundLogin(function(ok) { if (ok && (!ws || ws.readyState !== WebSocket.OPEN)) connectWS(); });
            if (Date.now() - _bgNotifLastPoll > 60000) { _bgNotifLastPoll = Date.now(); try { _pollBgNotifications(); } catch(e) {} }
            return;
        }
        // 仅当已登录「且」当前有编程猫页面开着时才保活重连，避免无谓连接浪费资源
        if (!currentUser) return;
        hasCodemaoTab(function(open) {
            if (open && (!ws || ws.readyState !== WebSocket.OPEN)) {
                console.log('[CM] SW保活检测到WS断开且存在编程猫页面，尝试重连');
                connectWS();
            }
        });
    }
});

// ===== Badge 持久化缓存（跨 SW 重启存活，chrome.storage.local）=====
// 缓存结构：{ [userId]: { level: number, ts: number } }
var _badgeMemCache = {};      // 内存快照，减少 storage 读取
var BADGE_TTL = 30 * 60 * 1000; // 30 分钟有效期
function _saveBadgeCache(userId, level) {
    if (level == null) return;
    _badgeMemCache[String(userId)] = { level: level, ts: Date.now() };
    try {
        chrome.storage.local.get('cm_badge_cache', function(r) {
            var cache = (r && r.cm_badge_cache) || {};
            cache[String(userId)] = { level: level, ts: Date.now() };
            try { chrome.storage.local.set({ cm_badge_cache: cache }); } catch(e) {}
        });
    } catch(e) {}
}
function _getBadgeCache(userId, cb) {
    var id = String(userId);
    // 内存优先
    if (_badgeMemCache[id]) { cb(_badgeMemCache[id]); return; }
    try {
        chrome.storage.local.get('cm_badge_cache', function(r) {
            var cache = (r && r.cm_badge_cache) || {};
            if (cache[id]) { _badgeMemCache[id] = cache[id]; cb(cache[id]); }
            else cb(null);
        });
    } catch(e) { cb(null); }
}

function _saveSendQueue() {
    try { chrome.storage.session.set({ cm_send_queue: _sendQueue }); } catch(e) {}
}
function _restoreSendQueue() {
    return new Promise(function(resolve) {
        try {
            chrome.storage.session.get('cm_send_queue', function(r) {
                if (r && Array.isArray(r.cm_send_queue)) {
                    r.cm_send_queue.forEach(function(item) { _qPush(item); }); // 走统一过滤：去重 + 剔除状态类消息
                }
                resolve(_sendQueue);
            });
        } catch(e) { resolve(_sendQueue); }
    });
}

// ★ 2026-09-12 修「重连时旧消息重放」（用户看到的“状态回跳/延迟/两边对不上”根因）：
//   旧逻辑在“>15秒没收到服务器消息”时把每条外发消息额外压一份进队列（所谓 HTTP 兜底，实际并不存在），
//   每次 WS 重连 _flushQueue 把积压整队重发 → 旧状态/旧消息被重放回服务器（例：早已切回社区，
//   队列里几十分钟前的“在官网”user_online 被重放，服务端状态被回写），并形成 sync_online 风暴。
//   现在：只有「真正没发出去」的消息才入队；做去重和上限；状态类消息一律不入队（重连后自动重发最新状态）。
var _QUEUE_SKIP_RE = /"type"\s*:\s*"(sync_online|user_online|heartbeat)"/;
function _qPush(data) {
    try {
        if (typeof data !== 'string') data = JSON.stringify(data);
        if (_QUEUE_SKIP_RE.test(data)) return; // 状态类消息永不入队（防旧状态重放）
        if (_sendQueue.indexOf(data) !== -1) return;   // 去重：同一条消息不重复入队
        if (_sendQueue.length >= 200) _sendQueue.shift(); // 上限保护
        _sendQueue.push(data);
        _saveSendQueue();
    } catch(e) {}
}

function _scheduleReconnect(immediate) {
    if (_reconnectTimer) return;
    var delay = immediate ? 0 : Math.min(3000 * Math.pow(2, _reconnectAttempts), 30000);
    // 随机抖动，避免重连风暴
    if (!immediate) delay += Math.floor(Math.random() * 1000);
    _slog('wsretry', immediate ? 'immediate' : ('in ' + delay + 'ms'));
    _reconnectTimer = setTimeout(function() {
        _reconnectTimer = null;
        _reconnectAttempts++;
        // ★ 2026-09-19：常驻在线模式不受「必须有编程猫页面」限制
        if (_alwaysOnline) { ensureBackgroundLogin(function(ok) { if (ok) connectWS(); }); return; }
        // 重连前先确认仍有编程猫页面开着，否则放弃本次重连（省资源）
        hasCodemaoTab(function(open) {
            if (open && currentUser) connectWS();
        });
    }, delay);
}
/* ★★ 2026-12-27 转发参数白名单提取（send_chat / send_dm / kitten4_send_message / kitten4_send_dm 共用）。
   只认这些字段：messageId（单条）、messageIds（合并数组）、scope、projectId、convKey、id（旧包别名）。
   其它任何字段（text/image/blocks/file/quote…）一律丢弃，正文只由服务端按 id 取原消息生成。 */
function _ccPickForwardOf(fo) {
    if (!fo || typeof fo !== 'object') return null;
    var out = null;
    var mid = String(fo.messageId || fo.id || '').slice(0, 120);
    if (mid) { out = out || {}; out.messageId = mid; }
    if (Array.isArray(fo.messageIds)) {
        var ids = [];
        for (var i = 0; i < fo.messageIds.length && ids.length < 64; i++) {
            var s = String(fo.messageIds[i] == null ? '' : fo.messageIds[i]).slice(0, 120);
            if (s) ids.push(s);
        }
        if (ids.length) { out = out || {}; out.messageIds = ids; }
    }
    if (!out) return null;
    out.scope = String(fo.scope || 'chat');
    var pid = String(fo.projectId || '').slice(0, 64);
    if (pid) out.projectId = pid;
    var ck = String(fo.convKey || '').slice(0, 200);
    if (ck) out.convKey = ck;
    return out;
}
function _send(payload) {
    var data = typeof payload === 'string' ? payload : JSON.stringify(payload);
    if (ws && ws.readyState === WebSocket.OPEN) {
        try {
            ws.send(data);
            // 注意：这里不再对“>15s 无服务器响应”的疑似假死连接额外压队一份。
            // 那份副本没有真正的 HTTP 兜底，只会在下次重连时被重放，产生重复消息与旧状态回写。
        } catch(e) {
            console.warn('[CM] ws.send 异常:', e.message || e);
            _qPush(data);
            // 不主动 close WS —— 让死连接检测（30s）或服务端 ping 超时自然断开
            // 主动 close 会导致 send 异常时反复 close+重连风暴
        }
    } else {
        _qPush(data);
    }
}
function _flushQueue() {
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    while (_sendQueue.length) {
        ws.send(_sendQueue.shift());
    }
    _saveSendQueue();
}

// ===== 在线状态：唯一权威来源 = 「聚焦窗口里的活动标签页」 =====
// ★ 2026-09-12 修「状态横跳」：以前 set_status 取“最近一次上报的 tab”为权威，
//   同时开 kitten4 + 社区 + 官网时，各 tab 都会在加载/可见/定时心跳时上报自己的状态
//   （官网 30s 心跳、kitten4 的 focusin/visibilitychange），于是服务端 status 被轮流覆盖
//   → 在线 / 创作中 / 在官网 不停横跳。现在：各 tab 的上报只更新 _tabStatuses 记录，
//   真实状态一律由「活动标签页」推导，非活动标签页的报告不改变状态。
function _pickProjectId(tabId, url) {
    try { var rec = _tabStatuses[String(tabId)]; if (rec && rec.projectId) return rec.projectId; } catch(e) {}
    var m = (url || '').match(/#(\d{4,})/);
    return m ? m[1] : '';
}
function _resolveTabStatus(tab) {
    if (!tab || !tab.url) return null;
    var url = tab.url;
    /* ★★★★★ dev364：一律按【hostname】判定，不做整串 URL 匹配。
       旧写法 /pickcat\.dao3\.fun/.test(url) 会把
         https://evil.com/x/pickcat.dao3.fun
       这种「域名不是 pickcat、只是路径里带了字样」的页面也判成在 PICKCAT。
       （原有的 shequ / kitten4 判定有同样的宽松问题，一并收严，对正常页面行为不变。） */
    var host = '';
    try { host = String(new URL(url).hostname || '').toLowerCase(); } catch (e) { host = ''; }
    if (!host) {                       /* URL 解析失败（极少见）→ 回退到旧的宽松匹配 */
        host = url.toLowerCase();
    }
    if (/(^|\.)kitten4\.codemao\.cn$|(^|\.)kn\.codemao\.cn$/.test(host)) return { status: 'creating', projectId: _pickProjectId(tab.id, url) };
    /* ★★★★★ dev364 修「人明明在 pickcat，状态却显示在线 / 不在社区」：
       pickcat 也是用户界面，必须有独立状态 on_pickcat；旧代码没有这一支，
       聚焦在 pickcat 时这里返回 null → 兜底逻辑把状态判成 online 或 off_community。 */
    if (/(^|\.)pickcat\.(dao3\.fun|com)$/.test(host)) return { status: 'on_pickcat', projectId: '' };
    if (/(^|\.)shequ\.codemao\.cn$/.test(host)) return { status: 'online', projectId: '' };
    if (CC_HOST_RE.test(host)) return { status: 'on_site', projectId: '' };
    return null;
}
// 统一出口：同状态+同作品 1.5 秒内不重发（缩短防抖，降低状态延迟），避免无意义广播
// ★ 2026-09-12：隐私开关「允许他人查看详细状态」终于接上了（以前只存不用，纯装饰）：
//   关闭后他人只能看到 在线 / 离线 / 创作中 —— 「在官网」→「在线」，且不带具体作品 ID。
let _allowDetailedStatus = true;
try {
    chrome.storage.local.get('cm_allow_detailed_status', function(r) {
        if (r && r.cm_allow_detailed_status === false) _allowDetailedStatus = false;
    });
    chrome.storage.onChanged.addListener(function(changes, area) {
        if (area !== 'local' || !changes.cm_allow_detailed_status) return;
        _allowDetailedStatus = changes.cm_allow_detailed_status.newValue !== false;
        _lastStatusSent = null;   // 强制重发一次
        try { _updateStatusByFocus('priv'); } catch(e) {}
    });
} catch(e) {}
function _applyStatus(status, projectId) {
    if (!status) return;
    var pid = projectId || '';
    if (!_allowDetailedStatus) {
        /* 关闭「允许他人查看详细状态」时，在官网 / 在 PICKCAT 都降级为普通在线 */
        if (status === 'on_site' || status === 'on_pickcat') status = 'online';
        pid = '';
    }
    var _now3 = Date.now();
    if (_lastStatusSent && _lastStatusSent.status === status && _lastStatusSent.projectId === pid && _now3 - _lastStatusSent.at < 1500) return;
    if (!currentUser || !ws || ws.readyState !== WebSocket.OPEN) {
        _slog('state-drop', status + ' ws=' + (ws ? ws.readyState : 'null') + ' [' + (_dbgReason || '-') + ']');
        return;
    }
    _lastStatusSent = { status: status, projectId: pid, at: _now3 };
    var _stKey2 = status + '#' + pid;
    if (_stKey2 !== _lastStateLogKey || _now3 - _lastStateLogAt > 60000) {
        _lastStateLogKey = _stKey2; _lastStateLogAt = _now3;
        _slog('state', '→ ' + status + (pid ? (' #' + pid) : '') + ' [' + (_dbgReason || '-') + ']');
    }
    sendOnline(status, pid);
    // ★ 2026-09-13：本浏览器内立即推送状态提示——同浏览器的所有面板毫秒级更新（不等服务端广播往返）
    try {
        var _hint = { type: 'status_hint', userId: currentUser.id, status: status, projectId: pid || '' };
        notifyContent(_hint);
        notifyK4(_hint);
    } catch(e) {}
}
// ★ 2026-09-12 v2：记住「最近一个活跃的 codemao 页面」——焦点落在扩展页/新标签/其它网站时，
//   沿用它的状态（例：刚从官网页点去看别的东西，状态保持“在官网”），而不是按固定优先级乱取
//   （旧兜底会取到还开着的社区页 → 把“在官网”刷成“在线” → 用户看到的「跳一下在官网又跳到在线」）。
var _lastCodemaoTab = null; // {status, projectId, at}
function _rememberCodemaoTab(tab, r) {
    try {
        if (tab && r) {
            _lastCodemaoTab = { status: r.status, projectId: r.projectId || '', at: Date.now() };
            // ★ 2026-09-13：持久化到 session 存储——SW 重启会清空内存，导致兜底误判回“在线/在官网”（“跳一下又跳回去”的来源之一）
            try { chrome.storage.session.set({ cm_last_tab: _lastCodemaoTab }); } catch(e) {}
        }
    } catch(e) {}
}
// 启动时恢复“最近活跃页”记忆（30 分钟内有效）
var _lastTabRestoreDone = false;
try {
    chrome.storage.session.get('cm_last_tab', function(r) {
        _lastTabRestoreDone = true;
        if (r && r.cm_last_tab && (Date.now() - (r.cm_last_tab.at || 0)) < 30 * 60 * 1000) {
            _lastCodemaoTab = r.cm_last_tab;
            _slog('restore', 'lastTab=' + r.cm_last_tab.status);
        }
    });
} catch(e) { _lastTabRestoreDone = true; }
// ★ wr59 2026-10-16（用户：「只是浏览器打开、codechat/k4/社区都没打开，状态就算不在社区」）：
//   在线状态的唯一事实来源 = 「开着哪个 CodeChat 界面」。三大界面（K4 编辑器 kitten4/kn、
//   编程猫社区 shequ、官网）一个都没开 ⇒ off_community，而不是像以前那样什么都不发、
//   靠 15s 心跳把陈旧状态一直续命成「在线」。
//   注意：这里只管「状态」，「常驻在线」的 WS 连接照旧（私聊/通知还是要收）。
var _CC_SURFACE_URLS = [
    'https://kitten4.codemao.cn/*', 'https://kn.codemao.cn/*',
    'https://shequ.codemao.cn/*',
    'https://shequ.pickcat.com/*', 'https://pickcat.dao3.fun/*',          /* ★ dev364：pickcat 也是用户界面（状态「在 PICKCAT」） */
    CC_SERVER + '/*'
];
// 开着三大界面的标签页（排除浏览器启动时静默开的「邀请码检测页」——那不是用户打开社区）
function _ccSurfaceTabs(cb) {
    chrome.tabs.query({ url: _CC_SURFACE_URLS }, function(tabs) {
        var list = (tabs || []).filter(function(x) {
            if (_inviteAutoOpenedTabId != null && x.id === _inviteAutoOpenedTabId) return false;
            return true;
        });
        try { cb(list); } catch(e) {}
    });
}
function _updateStatusByFocus(trigger) {
    chrome.tabs.query({ active: true, lastFocusedWindow: true }, function(tabs) {
        var t = tabs && tabs[0];
        var r = _resolveTabStatus(t);
        if (r) { _rememberCodemaoTab(t, r); _dbgReason = (trigger||'?') + '|tab:' + ((t && t.url) || 'nil') + '|w' + ((t && t.windowId) || '-'); _applyStatus(r.status, r.projectId); return; }
        // ★ 2026-09-13：SW 刚启动时记忆尚未从 storage 恢复完——等 600ms 重试一次再决定，
        //   避免这一拍兜底误判（“跳一下在官网又跳回在线”的来源之一）
        if (!_lastCodemaoTab && !_lastTabRestoreDone && String(trigger || '').indexOf('retry') === -1) {
            setTimeout(function() { try { _updateStatusByFocus(String(trigger || '?') + '|retry'); } catch(e) {} }, 600);
            return;
        }
        // ★ wr59：焦点不在三大界面 → 以「还有没有开着的界面」为准：
        //   开着 ⇒ 沿用最近活跃界面状态（防横跳，原 30 分钟记忆逻辑保留）；
        //   一个都没开 ⇒ 不在社区（含 sticky 记忆过期/丢失的全部路径）。
        _ccSurfaceTabs(function(list) {
            if (!list.length) {
                _dbgReason = (trigger||'?') + '|none';
                _applyStatus('off_community', '');
                return;
            }
            if (_lastCodemaoTab && Date.now() - _lastCodemaoTab.at < 30 * 60 * 1000) {
                _dbgReason = (trigger||'?') + '|sticky:' + _lastCodemaoTab.status;
                _applyStatus(_lastCodemaoTab.status, _lastCodemaoTab.projectId);
                return;
            }
            // 没有新鲜记忆 → 按 k4 > PICKCAT > 社区 > 官网 从开着的界面里挑一个（旧兜底逻辑）
            var k4 = null, pc = null, com = null, site = null;
            list.forEach(function(x) {
                /* ★ dev364：复用 _resolveTabStatus（按 hostname 判定），避免这里
                   再维护一份正则——两份正则迟早走样。 */
                var rr = _resolveTabStatus(x);
                if (!rr) return;
                if (!k4 && rr.status === 'creating') k4 = { tab: x, rr: rr };
                else if (!pc && rr.status === 'on_pickcat') pc = { tab: x, rr: rr };
                else if (!com && rr.status === 'online') com = { tab: x, rr: rr };
                else if (!site && rr.status === 'on_site') site = { tab: x, rr: rr };
            });
            if (k4) { _dbgReason = (trigger||'?') + '|fb:k4'; _applyStatus('creating', k4.rr.projectId); return; }
            if (pc) { _dbgReason = (trigger||'?') + '|fb:pickcat'; _applyStatus('on_pickcat', ''); return; }
            if (com) { _dbgReason = (trigger||'?') + '|fb:shequ'; _applyStatus('online', ''); return; }
            if (site) { _dbgReason = (trigger||'?') + '|fb:site'; _applyStatus('on_site', ''); return; }
        });
    });
}

// ★ 2026-09-12：每 25 秒重申一次当前权威状态（同状态服务端会去重，不会刷屏；漏事件也能自愈）
setInterval(function () { try { _updateStatusByFocus('i25'); } catch (e) {} }, 25000);

// ===== WebSocket =====

/* ★★★★★ 2026-12-12【身份登记补发器 —— 治「必须刷新页面才显示新消息」】
   服务端只给「已登记身份」的连接投递消息（user_online 里带 userId）。
   而 currentUser 是从 chrome.storage.session 异步恢复的，与建连/onopen 有竞态：
   onopen 先跑时 currentUser 还是 null，那次身份登记就被永久丢掉了 ——
   连接活着、心跳也通，但服务端始终不知道这条连接属于谁。

   _ensureOnlineSent() 的契约：
     · 身份已就绪 → 立刻发一次完整的 user_online（不等 25s 的周期重申）
     · 身份未就绪 → 置 _onlinePending 挂起，等 restoreUserFromStorage 完成后补发
   幂等：短时间内重复调用只发一次。 */
var _onlinePending = false;
var _onlineSentAt = 0;
function _ensureOnlineSent(trigger) {
    if (!ws || ws.readyState !== WebSocket.OPEN) { _onlinePending = true; return false; }
    if (!currentUser) { _onlinePending = true; _slog('online-pending', 'no currentUser [' + (trigger || '-') + ']'); return false; }
    _onlinePending = false;
    /* _lastStatusSent 的去重会让 onopen 的补发被吃掉，
       这里直接清掉，确保重连后一定重发一次身份登记 */
    _lastStatusSent = null;
    try { _updateStatusByFocus(trigger || 'ensure'); } catch (e) {}
    /* ★ 兜底：_updateStatusByFocus 内部还要过一遍 ws/currentUser 与去重判断，
       任何一环把它挡掉，身份就还是没登记。这里再用 _send 直发一次 user_online，
       确保服务端一定拿到 userId（重复登记服务端会去重，代价可忽略）。 */
    try {
        var _pl = {
            type: 'user_online',
            userId: currentUser.id,
            nickname: currentUser.nickname || '',
            avatar: currentUser.avatar || '',
            status: 'online',
            projectId: '',
            dbg: trigger || 'ensure',
            v: (typeof _CC_BUILD !== 'undefined' ? _CC_BUILD : '')
        };
        if (!_ccSqLoggedOut && currentUser.__via !== 'pickcat' && _ccSqFresh()) _pl.sqAlive = true;
        if (_ccPcKnown === true) _pl.pcAlive = true;
        else if (_ccPcKnown === false) _pl.pcAlive = false;
        if (_ccPAssert) _pl.pcAssertion = _ccPAssert;
        _send(_pl);
    } catch (eSend) {}
    _onlineSentAt = Date.now();
    _slog('online-sent', 'user=' + currentUser.id + ' [' + (trigger || '-') + ']');
    return true;
}
/* restoreUserFromStorage 完成后由调用方调用：把挂起的身份登记补上并建连 */
function _kickOnlineAfterRestore(trigger) {
    try {
        if (!ws || ws.readyState !== WebSocket.OPEN) {
            /* 连上以后 onopen 会自己调 _ensureOnlineSent，不用这里抢跑 */
            connectWS();
            if (!ws || ws.readyState !== WebSocket.OPEN) return;
        }
        _ensureOnlineSent(trigger || 'restore');
        try { _lastSyncAt = Date.now(); _send({ type: 'sync_online' }); } catch (e) {}
    } catch (e) {}
}

/* 2026-12-19 修复：异步取 WS 握手令牌。只读本机已有凭据（内存 / 新域 Cookie / 本地存储 / 旧域 Cookie），
   不发网络请求、不上传任何社区 Cookie。必须保证任何异常/超时都回调，避免重连永久卡死。 */
function _ccGetWsToken(cb) {
    var finished = false;
    var guard = setTimeout(function () { finish(''); }, 2800);
    function finish(t) {
        if (finished) return;
        finished = true;
        try { clearTimeout(guard); } catch (e0) {}
        try { cb(t ? String(t) : ''); } catch (e1) {}
    }
    if (_ccWsToken) { finish(_ccWsToken); return; }
    try {
        chrome.cookies.get({ url: CC_SERVER + '/', name: 'codechat_token' }, function (ck) {
            if (!finished && !chrome.runtime.lastError && ck && ck.value) {
                _ccWsToken = String(ck.value);
                try { chrome.storage.local.set({ cc_token: _ccWsToken }); } catch (eS) {}
                finish(_ccWsToken); return;
            }
            try {
                chrome.storage.local.get(['cc_token'], function (r) {
                    var t = (r && r.cc_token) ? String(r.cc_token) : '';
                    if (t) { _ccWsToken = t; finish(t); return; }
                    try {
                        chrome.cookies.get({ url: 'https://64mowan.top/', name: 'codechat_token' }, function (ckOld) {
                            if (!finished && !chrome.runtime.lastError && ckOld && ckOld.value) {
                                _ccWsToken = String(ckOld.value);
                                try { chrome.storage.local.set({ cc_token: _ccWsToken }); } catch (eS2) {}
                                finish(_ccWsToken); return;
                            }
                            finish('');
                        });
                    } catch (eOld) { finish(''); }
                });
            } catch (eSt) { finish(''); }
        });
    } catch (eCk) { finish(''); }
}

function connectWS() {
    // 关键修复：ws 已 OPEN 或 CONNECTING 时直接 return，绝不 close+重建！
    // 之前任何调用者（onConnect/set_status/alarm）在 ws OPEN 时都会触发 close+重连，
    // 导致每秒断开的循环。ws 只能由 onclose → _scheduleReconnect 主动重建。
    if (ws && (ws.readyState === WebSocket.CONNECTING || ws.readyState === WebSocket.OPEN)) return;
    if (ws && ws.readyState === WebSocket.CLOSING) return; // 正在关闭中，等 onclose 触发 _scheduleReconnect
    if (ws) { try { ws.close(); } catch(e) {} ws = null; }
    if (!currentUser) return;
    /* ★ 2026-12-19：先确保手里有有效会话 token 再握手。SW 的 WebSocket 不会自动带 cookie；
       读新域/旧域 cookie 或 storage；都没有则触发一次续签/恢复，不让无凭证连接反复撞服务端。 */
    if (!_ccWsToken) {
        if (_ccWsTokenWait) return;
        _ccWsTokenWait = true;
        try {
            _ccGetWsToken(function (tok) {
                _ccWsTokenWait = false;
                if (tok) { _ccWsToken = String(tok); connectWS(); return; }
                try { ensureServerSession(true); } catch (eRn) {}
                _scheduleReconnect();
            });
        } catch (eGate) {
            _ccWsTokenWait = false;
            console.error('[CM] 读取 WS 会话令牌异常:', eGate && eGate.message || eGate);
            try { ensureServerSession(true); } catch (eRn2) {}
            _scheduleReconnect();
        }
        return;
    }
    _broadcastWsStatus('connecting');
    try {
    /* ★ 2026-12-19：握手 URL 显式携带有效会话 token；SW 的 WebSocket 不能再指望浏览器自动带 cookie，
       服务端也不再接受「无 token 自报 userId」。 */
    var _wsOpenUrl = WS_URL + ((_ccWsToken && WS_URL.indexOf('?') < 0 ? '?' : (_ccWsToken ? '&' : '')) + (_ccWsToken ? 'token=' + encodeURIComponent(_ccWsToken) : ''));
    ws = new WebSocket(_wsOpenUrl);
    } catch(e) {
        _scheduleReconnect();
        return;
    }
    ws.onopen = function() {
        _reconnectAttempts = 0;
        _lastServerMsgTime = Date.now();
        _broadcastWsStatus('connected');
        _slog('wsopen', 'user=' + (currentUser ? currentUser.id : '-'));
        /* ★★★★★ 2026-12-12【根治「必须刷新页面才显示新消息」】
           服务端日志的铁证：
             [CM_WS] ping 超时 terminate: 127.0.0.1 (code=1006)   ← 反复重连
             [CM_WS] heartbeat 到达但 currentUserId 为空（客户端未完成 user_online）

           连接是活的、心跳也到了，但**从未登记身份**，
           服务端不知道怎么把消息投给它 ⇒ 一条新消息都推不过来。

           根因：currentUser 由 restoreUserFromStorage 从 chrome.storage.session
           异步恢复，与建连存在竞态。onopen 先跑时 currentUser 还是 null，
           而这里原来只有 `if (currentUser) {...}` —— 为 null 就什么都不做，
           之后再没有人补发 user_online。这条连接就永久停在「未认证」。

           修法：无论 currentUser 在不在，都走 _ensureOnlineSent()。
           它会在身份就绪后立刻补发；未就绪则挂起，等 restoreUserFromStorage
           完成后由 _kickOnlineAfterRestore() 触发。 */
        _ensureOnlineSent('wsOpen');
        _flushQueue();
        // ★ 2026-09-12：重连后立即要一份最新在线列表，各端面板马上校准（治“两边显示不一致/延迟”）
        if (currentUser) { try { _lastSyncAt = Date.now(); _send({ type: 'sync_online' }); _slog('send', 'sync_online (wsOpen)'); } catch(e) {} }
        /* ★★ 2026-11-08：登录信号若在 WS 未连上时发出，连上后补发（否则服务端不知道你重新登录了） */
        if (_ccReloginPending) {
            try { _send({ type: 'cc_sq_relogin', probeState: 'ok' }); _ccReloginPending = false; _slog('send', 'cc_sq_relogin (pending)'); } catch (e) {}
        }
        // WS 重连后重新订阅所有 Kitten4 项目
        if (currentUser) {
            // ★ 2026-09-21：只重订阅「当前真的开着 K4 页面」的作品。
            //   原来把 session 里记的所有历史项目全重订阅一遍 → 早就关掉页面的作品还会一直推消息、弹通知。
            _openK4Tabs(function(openIds) {
                try { _k4Projects = openIds.slice(); saveK4Projects(); } catch(e) {}
                openIds.forEach(function(pid) {
                    _send({ type: 'k4_join', projectId: pid, userId: currentUser.id, nickname: currentUser.nickname, avatar: currentUser.avatar });
                });
            });
        }
        /* ★★★★★ 2026-12-13【断线补齐】重连成功后按 afterSeq 增量拉取漏掉的消息
           服务端支持 afterSeq（codemao-server.js:2090），客户端此前从未使用，
           导致 WS 断开期间的消息在本连接上永久丢失，只能靠刷新页面全量拉回。
           这里在每次 onopen 后补一次，把断线期间的消息补推给页面。
           注意：用 setTimeout 稍等，避开与 sync_online 等首屏消息的拥塞。 */
        if (currentUser) {
            setTimeout(function () { try { _backfillMessagesOnReconnect(); } catch (e) {} }, 600);
        }
        if (heartbeatTimer) clearInterval(heartbeatTimer);
        heartbeatTimer = setInterval(function() {
            if (ws && ws.readyState === WebSocket.OPEN) {
                /* ★★ 2026-11-07 R1/R2：心跳随身携带 pickcat 登录证据。
                   _ccPcKnown 由 cookie 监听/定期检测维护；服务端据此刷新或降级 presence，
                   退出 pickcat 后最迟 15s 全链路失效（之前要等“明确上报」才降级，会漏）。 */
                var _hb = { type: 'heartbeat' };
                if (_ccPcKnown === true) { _hb.pcAlive = true; if (_ccPAssert) _hb.pcAssertion = _ccPAssert; }
                else if (_ccPcKnown === false) { _hb.pcAlive = false; }
                /* ★ 2026-11-07 根治 B：心跳同样携带 shequ 证据（pickcat 页 = false） */
                if (currentUser && currentUser.__via !== 'pickcat') {
                    if (!_ccSqLoggedOut && _ccSqFresh()) _hb.sqAlive = true;   /* ★ 退登标记 + 时间戳双重前提 */
                    _ccVerifySqNow(function () {});
                }
                try { ws.send(JSON.stringify(_hb)); } catch (e) {}
            }
        }, 15000);
        // 假死检测：每 5 秒检查一次距上次收到服务器消息的间隔
        if (_deadCheckTimer) clearInterval(_deadCheckTimer);
        _deadCheckTimer = setInterval(function() {
            if (!ws || ws.readyState !== WebSocket.OPEN) return;
            if (Date.now() - _lastServerMsgTime > DEAD_TIMEOUT) {
                console.warn('[CM] 检测到假死连接（' + DEAD_TIMEOUT/1000 + 's 无响应），主动断开重连');
                try { ws.close(); } catch(e) {} // 触发 onclose → 重连
            }
        }, 5000);
    };
    ws.onmessage = function(e) {
        _lastServerMsgTime = Date.now(); // 任何服务器消息都刷新存活时间
        try {
            var msg = JSON.parse(e.data);
            // 心跳 ACK 仅用于存活检测，不向前端转发
            if (msg.type === 'heartbeat_ack') return;
            /* ★★ 2026-11-07：shequ 脸被拒 → 透传原因 + 撤回本地先显示的消息 */
            /* ★★★ 2026-11-08：缓存服务端下发的 caps（含 loginState）→
               前端发送前先问一句「你还能不能发」，避免「提示未登录但仍能发」。 */
            if (msg.type === 'cc_caps') {
                try { chrome.storage.local.set({ cc_caps: msg.caps || {}, cc_providers: msg.providers || null }); } catch (e) {}
                /* ★★★ 2026-11-08：缓存最新 providers —— cc_me fallback 时用它补 shequ 资料 */
                if (msg.providers && (msg.providers.shequ || msg.providers.pickcat)) {
                    _ccLastProviders = msg.providers;
                    try { chrome.storage.local.set({ cc_me_cache: { ccUid: currentUser && currentUser.id || '', providers: msg.providers, loginState: (msg.caps || {}).loginState || '', cached: true } }); } catch (e4) {}
                }
                /* ★ 2026-11-08：同步通知页面（登录态 + 身份资料，身份卡直接用） */
                try { notifyContent({ type: 'cc_caps_update', caps: msg.caps || {}, providers: msg.providers || null }); } catch (e) {}
            }
            if (msg.type === 'cc_caps_denied') {
                _slog('cc', 'cc_caps_denied ' + (msg.reason || ''));
                try {
                    var _cd = (msg.caps || {});
                    _cd.loginState = 'none';
                    chrome.storage.local.set({ cc_caps: _cd });
                } catch (e) {}
                notifyContent({ type: 'cc_caps_denied_toast', msg: msg.msg || '已退出编程猫社区，无法以社区身份发言', text: _ccLastSentText });
                return;
            }
            // ★ 2026-11-01 CC 层：pickcat 身份挂载回执（调试可见；失败时提示身份失效需重新断言）
            if (msg.type === 'pc_ack') {
                if (!msg.ok) { _ccPAssert = ''; try { chrome.storage.local.set({ cc_passert: '' }); } catch(e) {} }
                _slog('cc', 'pc_ack ok=' + !!msg.ok);
                return;
            }
            if (msg.type === 'k4_msg_denied') {
                _slog('cc', 'k4_msg_denied ' + (msg.reason || ''));
                notifyK4({ type: 'k4_msg_denied', msg: msg.msg || '无法发言' });
                return;
            }
            if (msg.type === 'pc_denied') {
                _ccPAssert = '';
                try { chrome.storage.local.set({ cc_passert: '' }); } catch(e) {}
                _slog('cc', 'pc_denied ' + (msg.reason || ''));
                /* ★ 2026-11-07：把拒发原因透传到页面 toast，用户不再看到“莫名发不出去” */
                notifyContent({ type: 'cc_pc_denied_toast', msg: msg.msg || '已退出 PICKCAT，无法以该身份发言', text: _ccLastSentText });
                return;
            }
            // 转发给社区页面
            notifyContent({ type: 'ws_message', data: msg });
            /* ★★ 2026-12-27：表情互动 / 批量删除的 WS 下行此前只包成 ws_message 发给社区页，
               K4 页面监听的是原始类型，收不到 → 乐观更新后广播覆盖不了、被拒无法回滚、
               删除回执也到不了 K4。这里只挑白名单字段转给 K4 页面（不转发整个信封）。 */
            if (msg.type === 'msg_reaction_update') {
                notifyK4({ type: 'msg_reaction_update', scope: msg.scope, projectId: msg.projectId, convKey: msg.convKey, messageId: msg.messageId, reactions: msg.reactions || {} });
            } else if (msg.type === 'reaction_rejected') {
                notifyK4({ type: 'reaction_rejected', code: msg.code, msg: msg.msg, messageId: msg.messageId });
            } else if (msg.type === 'message_deleted') {
                notifyK4({ type: 'message_deleted', scope: msg.scope, messageIds: msg.messageIds || [], failed: msg.failed || [] });
            } else if (msg.type === 'delete_rejected') {
                notifyK4({ type: 'delete_rejected', scope: msg.scope, code: msg.code, msg: msg.msg });
            }
            // 敏感词打码提醒：社区页 + K4 页都 toast
            if (msg.type === 'msg_moderated') {
                notifyK4({ type: 'msg_moderated' });
            }
            // 作品卡片补发：转发到 K4 页面（协作聊天室 + 社区频道 + DM）
            if (msg.type === 'workcard_update') {
                notifyK4({ type: msg.type, msgId: msg.msgId, card: msg.card, scope: msg.scope });
            }
            // 转发Kitten4事件到Kitten4页面（唤回事件也转发到社区页面，因为接收者可能在社区页面）
            if (msg.type === 'k4_new_message' || msg.type === 'k4_new_dm' || msg.type === 'k4_msg_recalled' || msg.type === 'k4_dm_recalled' || msg.type === 'k4_todo_created' || msg.type === 'k4_todo_updated' || msg.type === 'k4_todo_deleted' || msg.type === 'k4_notice_updated' || msg.type === 'k4_user_joined' || msg.type === 'k4_user_left' || msg.type === 'k4_messages_cleared' || msg.type === 'k4_settings_updated' || msg.type === 'k4_recall_request' || msg.type === 'k4_recall_response') {
                if (msg.type === 'k4_recall_request' || msg.type === 'k4_recall_response') {
                    notifyK4({ type: msg.type, projectId: msg.projectId, fromId: msg.fromId, fromName: msg.fromName, toId: msg.toId, accepted: msg.accepted, url: msg.url, workName: msg.workName });
                    notifyContent({ type: msg.type, projectId: msg.projectId, fromId: msg.fromId, fromName: msg.fromName, toId: msg.toId, accepted: msg.accepted, url: msg.url, workName: msg.workName });
                } else {
                    notifyK4({ type: msg.type, projectId: msg.projectId, message: msg.message, msgId: msg.msgId, todo: msg.todo, updatedBy: msg.updatedBy, todoId: msg.todoId, user: msg.user, clearedBy: msg.clearedBy, content: msg.content, settings: msg.settings });
                }
            }
            // 协作聊天 / 协作私聊：用户未在看协作界面时弹系统通知
            if (msg.type === 'k4_new_message' || msg.type === 'k4_new_dm') {
                _maybeNotifyK4Chat(msg);
            }
            // 转发社区公共消息到K4页面（用于社区频道）
            if (msg.type === 'new_message' || msg.type === 'message_recalled') {
                notifyK4({ type: msg.type, projectId: null, message: msg.message || msg, msgId: msg.messageId || null });
            }
            /* ★ 2026-12-13【断线补齐游标】推进已处理的最大 seq。
               WS 正常在线时靠这里前进，重连后 _backfillMessagesOnReconnect()
               从该游标之后补拉，避免重复也避免漏。

               ★ message_recalled（撤回）也要推进游标 ——
                 撤回事件发生在某条消息之后，若不推进，
                 游标会停在撤回之前，重连补齐时会把「已被撤回的那条消息」
                 当成新消息重新推出来 —— 用户会看到一条本该消失的消息复活。 */
            if ((msg.type === 'new_message' || msg.type === 'message_recalled') && msg.message) {
                try {
                    var _sq = Number(msg.message.seq || 0) || (Number(msg.message.time || 0) * 1000);
                    if (_sq > _lastMsgSeq) {
                        _lastMsgSeq = _sq;
                        _ccSeqSave((currentUser && currentUser.id) || '', _sq);
                    }
                } catch (eSeq) {}
            }
            // ★ 社区私聊：收到别人发给我的 DM 时弹系统通知（正在看社区则跳过）
            if (msg.type === 'new_message' && msg.message && msg.message.to) {
                _maybeNotifyDM(msg.message);
            }
            // 转发在线用户列表到K4页面（用于协作者状态）
            if (msg.type === 'online_users') {
                var _oluSig = (msg.users || []).map(function(u) { return String(u.id) + ':' + (u.status || ''); }).join(',');
                if (_oluSig !== _lastLogOnlineSig) {
                    _lastLogOnlineSig = _oluSig;
                    _slog('recv', 'online_users n=' + ((msg.users || []).length) + ' [' + _oluSig.slice(0, 160) + ']');
                }
                /* ★ 缓存最新在线名单：新开/刷新的页面 get_online 能秒回，
                   不必再等一次服务器往返（原先首屏要 2 个 HTTP 才见到人）。 */
                try {
                    _ccOnlineCache = { users: msg.users || [], count: msg.count || (msg.users || []).length, at: Date.now() };
                } catch (eOC) {}
                notifyK4({ type: 'online_users', users: msg.users, count: msg.count });
            }
        } catch(err) {}
    };
    ws.onclose = function(event) {
        var _closeCode = event && event.code;
        console.log('[CM] WS关闭 code=' + _closeCode + ' reason=' + (event && event.reason || ''));
        _slog('wsclose', 'code=' + _closeCode + ' reason=' + ((event && event.reason) || ''));
        try { if (ws === this) ws = null; } catch (eWs) {}
        if (heartbeatTimer) { clearInterval(heartbeatTimer); heartbeatTimer = null; }
        if (_deadCheckTimer) { clearInterval(_deadCheckTimer); _deadCheckTimer = null; }
        if (_closeCode === 4001) {
            /* 服务端明确拒绝会话（无效/过期）。清掉坏票据，立即用本机保留的新/旧域自有 token 走续签。 */
            _ccWsToken = '';
            try { chrome.storage.local.remove(['cc_token'], function () { void chrome.runtime.lastError; }); } catch (eT) {}
            setTimeout(function () { try { ensureServerSession(true); } catch (eR) {} }, 60);
        }
        _broadcastWsStatus('disconnected');
        _scheduleReconnect();
    };
    ws.onerror = function(err) {
        console.error('[CM] WS错误:', err);
        // onerror 后通常紧接着触发 onclose，但某些情况下可能不触发，这里主动关闭并重连
        try { ws.close(); } catch(e) {}
    };
}

/* ★ 2026-11-05：ccUid -> 真实编程猫 uid 的同步映射表。
   编程猫社区 API 只认真实 uid（传 ccUid -> 422「用户不存在」），
   而 CC 层之后各处传来的基本都是 ccUid。
   用同步查表而非异步解析：这些调用点都嵌在 Promise 链 / sendResponse 分支里，
   异步包装会改变控制流（回归风险大）。
   查不到就原样返回（旧客户端传来的本来就是真实 uid，行为不变）。 */
var _ccUidToBcm = {};
function _ccRealUidSync(rawId) {
    var k = String(rawId || "");
    if (!k) return "";
    if (_ccUidToBcm[k]) return _ccUidToBcm[k];
    return k;
}
function _ccLoadUidMap(cb) {
    try {
        fetch(CC_API + "/cc/aliases", { credentials: "include" })
            .then(function (r) { return r.ok ? r.json() : null; })
            .then(function (d) {
                /* ★★★★★ dev308【反查表必须只用 bcmMap —— 不能用混在一起的 aliases】
                   这个表的用途：拿【编程猫 uid】去查官方 API
                   （/creation-tools/v1/user/center/honor 等级徽章接口）。
                   dev304 把 sq: / pc: / cc: 三种前缀全塞进 aliases，
                   构建反查表时 pc:（pickcat uuid）和 cc:（旧 ccUid）
                   会【覆盖】掉正确的 sq:（编程猫 uid）
                   ⇒ 18 个 ccUid 的反查值全错
                   ⇒ 官网 / pickcat 端查等级徽章传了错的 uid ⇒ 徽章查不到。
                   现在服务端【分字段】下发 bcmMap（编程猫 uid → ccUid），
                   这里只用它。 */
                if (d && d.bcmMap && typeof d.bcmMap === "object") {
                    Object.keys(d.bcmMap).forEach(function (legacy) {
                        var cc = String(d.bcmMap[legacy] || "");
                        if (/^9\d{9}$/.test(cc)) _ccUidToBcm[cc] = String(legacy);
                    });
                    try { chrome.storage.local.set({ cc_uid_map: _ccUidToBcm }); } catch (e) {}
                } else if (d && d.aliases && typeof d.aliases === "object") {
                    /* 兼容老服务端（没有 bcmMap）：只取【纯数字 10 位】的编程猫 uid */
                    Object.keys(d.aliases).forEach(function (legacy) {
                        var cc = String(d.aliases[legacy] || "");
                        if (!/^9\d{9}$/.test(cc)) return;
                        if (!/^\d{10}$/.test(String(legacy))) return;
                        _ccUidToBcm[cc] = String(legacy);
                    });
                    try { chrome.storage.local.set({ cc_uid_map: _ccUidToBcm }); } catch (e) {}
                }
                /* ★ 2026-12-19：映射就绪后清掉之前因「ccUid 查不到等级」留下的 0/1 级无效缓存，让徽章重新拉取 */
                try {
                    var _ccMappedKeys = Object.keys(_ccUidToBcm);
                    chrome.storage.local.get('cm_badge_cache', function (rBc) {
                        var cBc = (rBc && rBc.cm_badge_cache) || {}; var dirtyBc = false;
                        _ccMappedKeys.forEach(function (cc) {
                            if (cBc[cc] && !(cBc[cc].level > 1)) { delete cBc[cc]; dirtyBc = true; }
                            if (_badgeMemCache[cc] && !(_badgeMemCache[cc].level > 1)) delete _badgeMemCache[cc];
                        });
                        if (dirtyBc) { try { chrome.storage.local.set({ cm_badge_cache: cBc }); } catch (eBc) {} }
                    });
                } catch (eBc2) {}
                if (cb) cb();
            })
            .catch(function () { if (cb) cb(); });
    } catch (e) { if (cb) cb(); }
}
// SW 冷启动先恢复上次缓存（同步查表要求启动即可用），再后台刷新
try {
    chrome.storage.local.get("cc_uid_map", function (r) {
        if (r && r.cc_uid_map) _ccUidToBcm = r.cc_uid_map;
        _ccLoadUidMap();
    });
} catch (e) {}

function fetchOwnLevel(callback) {
    if (!currentUser) { callback(0); return; }
    var levelDomains = ['https://api.codemao.cn', 'https://api-creation.codemao.cn', 'https://shequ.codemao.cn', 'https://www.codemao.cn'];
    var levelCookies = [], levelCompleted = 0;
    var gotLevelCookies = function() {
        var cookieStr = levelCookies.map(function(c){ return c.name+'='+c.value; }).join('; ');
        fetch('https://api.codemao.cn/creation-tools/v1/user/center/honor?user_id=' + _ccRealUidSync(currentUser.id), {
            headers: {
                'Cookie': cookieStr,
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
                'Referer': 'https://shequ.codemao.cn/',
                'Accept': 'application/json'
            }
        })
        .then(function(r) { if (r.ok) return r.json(); throw new Error('status=' + r.status); })
        .then(function(data) {
            var level = (data && typeof data.author_level === 'number') ? data.author_level : 0;
            callback(level);
        })
        .catch(function() { callback(0); });
    };
    levelDomains.forEach(function(url) {
        chrome.cookies.getAll({ url: url }, function(cookies) {
            if (cookies) cookies.forEach(function(c) {
                if (!levelCookies.some(function(x){return x.name===c.name&&x.value===c.value;})) levelCookies.push(c);
            });
            levelCompleted++;
            if (levelCompleted === levelDomains.length) gotLevelCookies();
        });
    });
}

var _dbgReason = ''; // ★ 诊断：记录本次状态上报的触发来源（会随 user_online 带给服务器，日志里就能看到每次状态变化到底是谁触发的）
var _CC_BUILD = 'cc363'; // ★ 诊断：构建标记——服务端日志里出现它即证明扩展已重载为新版
var _selfLevelFetching = false;
/* ★ 2026-11-05：pickcat 登录态跟踪（与 shequ 的 sqAlive/cc_sq_logout 对称）。
   _ccPcKnown: true=上次读到 pickcat_session / false=上次读不到 / null=还没查过。
   只在「有 → 无」这种真实退登跳变时才发 cc_pc_logout，避免首次未查就误报。 */
var _ccPcKnown = null;
var _ccLastSentText = '';   /* ★ 2026-11-07：被拒时撤回本地消息用 */
var _ccPcChecking = false;
function _ccCheckPcLogin() {
    if (_ccPcChecking) return;
    _ccPcChecking = true;
    _ccGetPickcatSession(function (val) {
        _ccPcChecking = false;
        var alive = !!val;
        var prev = _ccPcKnown;
        _ccPcKnown = alive;
        /* ★ 2026-11-05 补：不能只在「true → false」跳变时上报。
           用户可能在我加上这套逻辑之前就已经退出 pickcat，
           首次检测 prev=null ⇒ 永远不发信号，服务端只能保守当作"仍在线"。
           所以：只要读到「没有 pickcat 登录态」而服务端还没被明确告知过，就补发一次。
           （没有 pickcat 身份的人收到这条也无害：_ccPcAvailable 本来就要求已绑定。） */
        /* ★★ 2026-11-07 修「明明登录了却说身份已失效」：
           Tabbit/SW 读 HttpOnly cookie 常偶发失败，旧代码首次 null→false 也会上报 cc_pc_logout
           → 服务端把真在登录的人降级。现在只有「确实看到过登录（prev===true）后变没了」
           才认为真退出；首次读不到不上报，交由服务端保守判定。 */
        if (!alive && prev === true && ws && ws.readyState === WebSocket.OPEN) {
            try { _send({ type: 'cc_pc_logout' }); } catch (e) {}
            console.log('[BG][CC] pickcat_session 真实跳变 true→false → cc_pc_logout');
        }
    });
}

/* ★★ 2026-11-07 修复回归：权威方式现场重新断言拿 pickcat 令牌。
   读 cookie 失败 / 断言失败 → 只返回 false，绝不清空现有 _ccPAssert、不上报退登
   （上轮的错：发送时一读不到 cookie 就当成退出登录并清令牌，Tabbit SW 读 HttpOnly
   cookie 本就不稳 → 正常登录也被误杀）。服务端才是退登的权威判定。 */
/* ★★★★★ dev356【止血】_ccMintAssert 硬节流：
   根因 —— pickcat 判定「同一 session 被不同 IP 使用」⇒ 作废用户 session（踢登录）。
   服务端每直连一次 pickcat 就多一次作废风险，而这里以前是**每次发送/每次断言都打**，
   用户消息发不出去就反复点发送 ⇒ 反复打 pickcat ⇒ 越打越登不上（死循环）。
   现在：10 分钟内最多发起 1 次；窗口内再来一律直接失败（不联网），
   让用户看到明确提示「请重新登录 pickcat」，而不是在外面疯狂触发风控。 */
var _ccMintAt = 0;
var _ccMintBusy = false;
var _ccPcBindSecret = '';          /* dev361：pickcat 绑定密钥（防冒充，服务端下发） */
var _pickcatLocalBusy = false;   /* dev358：同源断言并发去重 */
var _ccAssertLastAt = 0;      /* ★ dev356：最后一次真实 assert/pickcat 请求时间（全局节流） */
function _ccIsPickcatUrl(u) {
    try {
        var h = new URL(String(u || '')).hostname.toLowerCase();
        return /(^|\.)pickcat\.(dao3\.fun|com)$/.test(h);
    } catch (e) { return false; }
}

function _ccMintAssert(cb) {
/* ★ 2026-12-19：优先读取挑战码登录时服务端签发的 pAssert（12h）。
   若服务端重启/旧版登录导致本地没有或快过期：只带【已有的 CodeChat 会话 token】调用 /cc/pickcat/mint，
   服务端按已绑定的 pickcat 记录补签 pAssert。全程不读取、不上传任何 pickcat cookie，也不让服务端直连 pickcat。 */
try {
chrome.storage.local.get(['cc_passert', 'cc_passert_at', 'cc_token'], function (r) {
var t = (r && r.cc_passert) ? String(r.cc_passert) : '';
var at = (r && r.cc_passert_at) ? Number(r.cc_passert_at) : 0;
if (t && (Date.now() - at) < 11 * 3600 * 1000) { _ccPAssert = t; try { cb(true); } catch (e) {} return; }
function finish(ok) { _ccMintBusy = false; try { cb(!!ok); } catch (eCb) {} }
function mintWith(token) {
if (!token) { console.log('[CC][mint] 没有有效 pAssert，也没有 CodeChat 会话 token，请重新登录'); finish(false); return; }
fetch(CC_API + '/cc/pickcat/mint', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + String(token) }, body: '{}' })
.then(function (resp) { return resp.json().catch(function () { return null; }); })
.then(function (d) {
if (d && d.success && d.pAssert) {
_ccPAssert = String(d.pAssert);
try { chrome.storage.local.set({ cc_passert: _ccPAssert, cc_passert_at: Date.now() }); } catch (eSet) {}
console.log('[CC][mint] 已用现有 CodeChat 会话续签 pickcat pAssert（零 cookie 上传）');
finish(true); return;
}
console.log('[CC][mint] 服务端未签发 pAssert: ' + ((d && d.code) || (d && d.msg) || 'unknown'));
finish(false);
}).catch(function (e) { console.log('[CC][mint] 续签网络异常: ' + (e && e.message)); finish(false); });
}
if (_ccMintBusy) return;
_ccMintBusy = true;
var memTok = _ccWsToken || (r && r.cc_token ? String(r.cc_token) : '');
if (memTok) { mintWith(memTok); return; }
try {
chrome.cookies.get({ url: CC_SERVER + '/', name: 'codechat_token' }, function (ck) {
if (!chrome.runtime.lastError && ck && ck.value) { mintWith(ck.value); return; }
mintWith('');
});
} catch (eCk) { mintWith(''); }
});
} catch (e) { _ccMintBusy = false; try { cb(false); } catch (e3) {} }
}

/* ★★ 2026-11-07 根治「没登编程猫却能以编程猫身份发」的最后一段：
   旧链路：官方 API 失败 → _afterCache 拿本地缓存冒充「已登录」→ sendOnline
   硬编码 sqAlive:true → 服务端被骗。现在 sqAlive 只认「实时验证」：
   只有 10 分钟内被编程猫官方 API（或官网会话票据）实测确认过登录，才算 shequ 在线。 */
var _ccSqVerifiedAt = 0;   /* ★ 2026-11-07 实时登录证据时间戳（var 提升安全，监听器可提前引用） */
function _ccMarkSqVerified() { _ccSqVerifiedAt = Date.now(); }
/* ★★ 2026-11-07 退登必须同时作废两处证据：旧代码只清时间戳，
   _ccSqLive.ok 的陈旧 true 被心跳拿去重新刷活 presence → 退出后仍显示双身份。 */
/* ★★★ 2026-11-07 粘性退登标记：用户退出编程猫社区后，
   API cookie 可能仍有效（社区 UI 退登 ≠ API 失效），任何「实时探测」都可能把人拉回在线。
   所以直接记住「用户已退登」这个事实，在此期间所有在线上报全部短路。 */
var _ccSqLoggedOut = false;
var _ccReloginPending = false;   /* ★ 2026-11-08：登录时 WS 未连上时缓存信号，连上后补发 */
/* ★ 2026-11-21：换 shequ 账号时触发双身份断言的节流状态 */
var _ccLastSqUidForDual = '';
var _ccLastDualAt = 0;
try {
    chrome.storage.local.get(['cc_sq_logged_out'], function (r) {
        if (r && r.cc_sq_logged_out && r.cc_sq_logged_out.at && (Date.now() - r.cc_sq_logged_out.at) < 7 * 86400000) {
            _ccSqLoggedOut = true;
            _ccSqVerifiedAt = 0;
        }
    });
} catch (e) {}
function _ccSetSqLoggedOut(on) {
    _ccSqLoggedOut = !!on;
    if (on) _ccInvalidateSq();
    try {
        if (on) chrome.storage.local.set({ cc_sq_logged_out: { at: Date.now() } });
        else chrome.storage.local.remove('cc_sq_logged_out');
    } catch (e) {}
    console.log('[BG][CC] sq_logged_out =', _ccSqLoggedOut);
}
function _ccInvalidateSq() {
    _ccSqVerifiedAt = 0;
    try { _ccSqLive.at = Date.now(); _ccSqLive.ok = false; } catch (e) {}
}
/* ★★★ 2026-11-07 不依赖 API 的硬事实：编程猫登录凭证 authorization cookie
   是否存在。用户点「退出登录」后它会被删；存在则必定已登录。
   这比探测可靠（不受风控/缓存/会话残留影响），不受页面是否打开影响。 */
function _ccCookieHasSqLogin(cb) {
    var doms = ['codemao.cn', 'api.codemao.cn', 'shequ.codemao.cn', 'www.codemao.cn', 'api-creation.codemao.cn'];
    var found = false, left = doms.length, done = false;
    function fin() { if (!done) { done = true; cb(found); } }
    var guard = setTimeout(fin, 3000);
    try {
        doms.forEach(function (d) {
            chrome.cookies.getAll({ domain: d }, function (list) {
                (list || []).forEach(function (c) {
                    if (!c || !c.name || !c.value) return;
                    /* ★ 只认 authorization（API 鉴权 JWT）：它是退登会被删除的硬事实。
                       kid/session 之类退登后可能残留，不能当登录证据。 */
                    if (/^authorization$/i.test(c.name)) found = true;
                });
                if (--left <= 0) { clearTimeout(guard); fin(); }
            });
        });
    } catch (e) { clearTimeout(guard); fin(); }
}
function _ccSyncSqByCookie() {
    /* ★★★ 2026-11-08：cookie 存在**不得撤销退登标记**。
       社区 UI 退登后 authorization cookie 并未被删（或被其他流程重写），
       若按「cookie 在就解除退登」做，退登会被无度撤销。
       故：cookie 存在只能「确认已退登」，不能「解除退登」；
       解除只能来自用户真的重新登录（cookie 被重新写入的 onChanged 事件 / user_login）。 */
    _ccCookieHasSqLogin(function (has) {
        if (!has && !_ccSqLoggedOut) _ccSetSqLoggedOut(true);
    });
}
try { setTimeout(_ccSyncSqByCookie, 2500); } catch (e) {}
/* ★★ 2026-11-08：加强巡视频率——5 分钟 → 30 秒（cookie 事实检查） */
try { setInterval(_ccSyncSqByCookie, 30 * 1000); } catch (e) {}
/* ★★ 2026-11-08：双身份巡视——20s 一次真实探测（不仅靠 cookie 事实），
   发现变化立即上报（退登 → cc_sq_logout，登录 → cc_sq_relogin）。 */
try {
    setInterval(function () {
        /* ★★★ 2026-11-08 最终架构：巡视**只用 cookie 事实**，不用 SW 自探测判退登。
           真正的「我在线」由页面侧 content 实测（cc_sq_verified）与「我退登」由 cookie 消失事件（cc_sq_logout）决定。
           SW 自探测因缺 Referer/风控会误报，只用于「从未退登时刷新在线证据」。 */
        _ccCookieHasSqLogin(function (has) {
            if (!has && !_ccSqLoggedOut) {
                _ccSetSqLoggedOut(true);
                try {
            if (ws && ws.readyState === WebSocket.OPEN) _send({ type: 'cc_sq_logout', probeState: _ccProbeState });
        } catch (e) {}
            }
        });
    }, 20000);
} catch (e) {}
function _ccSqFresh() { return Date.now() - _ccSqVerifiedAt < 30 * 60000; }
/* ★★ 2026-11-07 根治「有时候能发有时候不能」：时间戳会过期（只开 K4 页时
   没人刷新）→ 登录着也被判成退出。改为发送前实测，结果缓存 60s。 */
var _ccSqLive = { at: 0, ok: null, inflight: [] };
/* ★★★ 2026-11-08：记住最近一次实测结果（ok/nologin/net），
   退登/重登信号带上它 → 服务端可以判断「是真退登还是误报」。 */
var _ccProbeState = 'net';
/* ★★ 2026-11-07 根治「莫名说没登录」：_fetchCurrentUser 失败返回 null，
   旧逻辑把「网络抖动/超时」也当成退登，还缓存 60s 推给服务端 → 登录着被降级、
   私聊被拒、消息被撤。现在三态：登录有效 / 明确未登录(4xx) / 网络未知(保持旧值)。 */
/* ★★ 2026-11-07 根治回归：SW 侧探测只能证明「在线」，永远没资格判「未登录」。
   官方 API 对没有页面上下文（Referer/风控）的 SW 请求经常返回 4xx，
   旧代码把它当成「明确未登录」→ 登录着被降级、消息被拒、弹「没登录」。
   真正的退登信号来自页面侧 content script（它才有完整上下文）。 */
/* ★★ 2026-11-07 三态探测：ok=登录有效；nologin=明确未登录（干净响应：200无id 或 401/403）；
   net=未知（超时/5xx/解析失败，绝不降级）。
   nologin 是可靠信号 → 允许上报 cc_sq_logout（与 pickcat 侧对称）；
   之前把两者都归 net，导致 shequ 退登永远不被发现。 */
function _ccProbeSq(cb) {
    var done = false;
    function fin(v, user) {
        if (!done) {
            done = true;
            try { _ccProbeState = v; } catch (e) {}   /* ★ 2026-11-08 记住实测结果，供退登/重登信号携带 */
            cb({ state: v, user: user || null });
        }
    }
    var guard = setTimeout(function () { fin('net'); }, 8000);
    try {
        fetch('https://api.codemao.cn/web/users/details', { credentials: 'include', headers: { 'User-Agent': 'Mozilla/5.0', 'Referer': 'https://shequ.codemao.cn/', 'Accept': 'application/json' } })
            .then(function (r) {
                /* ★★ 2026-11-07 架构定调：SW 探测只能证明「在线」，永远不能证明「退登」。
                   Tabbit 的 SW 可能带不上编程猫 cookie，200 无 id / 4xx 都可能是错觉；
                   退登判定权在页面侧（content 实测）和 cookie 移除事件。 */
                if (r.ok) {
                    return r.json().then(function (d) {
                        clearTimeout(guard);
                        if (d && d.id) fin('ok', { id: String(d.id), nickname: d.nickname || '', avatar: d.avatar_url || '', level: d.author_level || 0 });
                        else fin('net');
                    }).catch(function () { clearTimeout(guard); fin('net'); });
                }
                clearTimeout(guard);
                fin('net');
            })
            .catch(function () { clearTimeout(guard); fin('net'); });
    } catch (e) { clearTimeout(guard); fin('net'); }
}
function _ccProbeSqStatus(cb) {
    _ccProbeSq(function (r) { cb(r.state === 'ok' ? true : (r.state === 'nologin' ? false : 'net')); });
}
function _ccVerifySqNow(cb) {
    if (_ccSqLoggedOut) { try { cb(false); } catch (e) {} return; }
    var _now = Date.now();
    /* ★★ 2026-11-08：频率加强——探测缓存 60s → 20s，登录态变化快一个周期内被看见。
       用户要求「加强巡视频率」——双身份登录态必须快速感知。 */
    if (_ccSqLive.ok !== null && _now - _ccSqLive.at < 20000) return cb(_ccSqLive.ok);
    if (_ccSqLive.inflight.length) { _ccSqLive.inflight.push(cb); return; }
    _ccSqLive.inflight.push(cb);
    _ccProbeSqStatus(function (res) {
        var out;
        if (res === true) {
            out = true;
            _ccSqLive.at = Date.now();
            _ccSqLive.ok = true;
            /* ★★★ 2026-11-08 修死循环：探测到在线 → 解除退登标记并向服务端报告「我已重新登录」。
               上一版把这个解除去掉了，导致：标记置上 → 探测被短路 → 永远不能恢复。
               正确语义：探测到在线就是「这个账号能用」的最强证据。
               真正退登（cookie 被删）时探测失败 → 标记置上 → 拒发。 */
            if (_ccSqLoggedOut) {
                _ccSetSqLoggedOut(false);
                try {
                    if (ws && ws.readyState === WebSocket.OPEN) _send({ type: 'cc_sq_relogin', probeState: 'ok' });
                    else _ccReloginPending = true;
                } catch (e) { _ccReloginPending = true; }
            }
            /* ★★★ 2026-11-08 根修：探测到在线**不得撤销退登标记**。
               用户主动退登是事实，优先于任何自动探测；
               社区 UI 退登后 API cookie 仍有效，探测会一直报「在线」 → 旧逻辑把退登无故撤销
               → presence 永远 alive → 退登后仍可发消息。
               退登标记只由「用户重新登录」解除。 */
            _ccMarkSqVerified();
        } else if (res === false) {
            /* 明确未登录（干净响应）→ 清证据 + 上报降级（与 pickcat 侧对称） */
            _ccInvalidateSq();
            try {
            if (ws && ws.readyState === WebSocket.OPEN) _send({ type: 'cc_sq_logout', probeState: _ccProbeState });
        } catch (e) {}
            var q0 = _ccSqLive.inflight; _ccSqLive.inflight = [];
            q0.forEach(function (f) { try { f(false); } catch (e) {} });
            return;
        } else {
            /* 未知（含 SW 侧 4xx）：保持旧值，从未查过则保守在线；缓存只算 5 秒 */
            out = (_ccSqLive.ok === null || _ccSqLive.ok === true) ? true : _ccSqLive.ok;
            _ccSqLive.at = Date.now() - 55000;
        }
        var q = _ccSqLive.inflight; _ccSqLive.inflight = [];
        q.forEach(function (f) { try { f(out); } catch (e) {} });
    });
}

var _ccLastSqLogoutSent = 0;
function sendOnline(status, projectId) {
    if (!ws || ws.readyState !== WebSocket.OPEN || !currentUser) return;
    /* ★ 2026-11-07：处于退登标记时，主动把服务端 presence 拉下来（防断网/重连后残留 alive:true） */
    if (_ccSqLoggedOut && Date.now() - _ccLastSqLogoutSent > 60000) {
        _ccLastSqLogoutSent = Date.now();
        try { _send({ type: 'cc_sq_logout' }); } catch (e) {}
    }
    var _dbgInfo = _dbgReason || '-';
    // ★ 2026-09-13 修「切标签后要等几秒状态才更新」的真正根因：状态上报绝不等待等级查询。
    //   旧逻辑在等级未知时先 fetchOwnLevel（cookie + 编程猫 honor API 往返 0.6~3.5s）再发 user_online，
    //   这段时间服务端仍是旧状态（还会把旧状态广播回来 → 面板“跳一下又跳回去”）。
    //   现在：状态先发；等级未知就不带 level 字段（服务端保留已有值，不会被打成 0）；等级后台补查、拿到后重申一次。
    var _lv = (typeof currentUser.badgeLevel === 'number' && currentUser.badgeLevel > 0) ? currentUser.badgeLevel : 0;
    var payload = { type: 'user_online', userId: currentUser.id, nickname: currentUser.nickname, avatar: currentUser.avatar, status: status || 'online', projectId: projectId || '', dbg: _dbgInfo, v: _CC_BUILD };
    /* ★★ 2026-11-07 根治「没登编程猫却能以编程猫身份发」：
       sqAlive 不能硬编码 true。pickcat 页也会走 sendOnline，旧代码把它的 shequ
       登录态也刷成「在线」→ 服务端 _ccSqAvailable 永远为真 → shequ 守卫形同虚设。
       现在按真实来源 __via（content 登录时携带）判定。 */
    /* ★★ 2026-11-07 根治「莫名说没登录」：SW 探测没有降级权力。
       确认在线才带 sqAlive:true；其余情况**不带该字段**（=未知=保守放行）。
       真正的退登信号只来自页面侧（content 实测 401 / authorization cookie 被移除）。 */
    if (!_ccSqLoggedOut && currentUser.__via !== 'pickcat' && _ccSqFresh()) payload.sqAlive = true;
    /* ★ 2026-11-07：异步实测结果覆盖（既往靠时间戳，只开 K4 页会过期误杀） */
    if (currentUser.__via !== 'pickcat') {
        (function () {
            var _myAt = Date.now();
            /* ★ 2026-11-07：只在实测确认在线时补推 true；失败/未知一律不推（绝不降级） */
            _ccVerifySqNow(function (ok) {
                if (!_ccSqLoggedOut && ok === true && ws && ws.readyState === WebSocket.OPEN && (Date.now() - _myAt) < 15000) {
                    try { ws.send(JSON.stringify({ type: 'cc_sq_state', alive: true })); } catch (e) {}
                }
            });
        })();
    }
    /* ★ 2026-11-05：带上最近一次已知的 pickcat 登录态（null 时不带，服务端保持保守）。
       随后异步刷新，真正的退登跳变由 _ccCheckPcLogin 发 cc_pc_logout。 */
    if (_ccPcKnown === true) payload.pcAlive = true;
    else if (_ccPcKnown === false) payload.pcAlive = false;
    try { _ccCheckPcLogin(); } catch (e) {}
    if (_lv > 0) payload.level = _lv;
    // ★ 2026-11-01 CC 层：有 pickcat 断言令牌就随身上报（服务端验签挂载双身份；pc_ack 回执见 onmessage）
    if (_ccPAssert) payload.pcAssertion = _ccPAssert;
    _send(payload);
    if (_lv > 0) {
        fetch(CC_API + '/codemao/user', {
            method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: currentUser.id, nickname: currentUser.nickname, avatar: currentUser.avatar, level: _lv })
        }).catch(function(){});
        return;
    }
    // 等级未知：后台补查一次（不阻塞上报）；拿到后更新缓存，并重申一次状态让服务端补上等级。
    if (_selfLevelFetching) return;
    _selfLevelFetching = true;
    fetchOwnLevel(function(level) {
        _selfLevelFetching = false;
        try {
            if (!currentUser || !(level > 0)) return;
            currentUser.badgeLevel = level;
            _slog('level', 'self level=' + level);
            fetch(CC_API + '/codemao/user', {
                method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ id: currentUser.id, nickname: currentUser.nickname, avatar: currentUser.avatar, level: level })
            }).catch(function(){});
            try { _updateStatusByFocus('lvl'); } catch(e) {}
        } catch(e) {}
    });
}
function sendOffline() {
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    _send({ type: 'user_offline' });
}

// 统一的系统通知入口（带去重）：title::message 10 秒内相同则跳过
// ★ 2026-09-12 用户要求的分级自动消失：普通通知 2 秒；重要通知（私聊/审批通过/上架/处罚等）5 秒；
//   可用第 5 个参数 durationMs 单独指定。调用 chrome.notifications.clear 强制收起，不留在通知中心。
/* ══════ 通知按「消息身份」去重 ══════
   与标题、调用路径无关：同一条消息只弹一次。 */
var _notifMidSeen = {};
/* 最新在线名单缓存（WS 推送时写入） */
var _ccOnlineCache = null;
function _notifMidOnce(idParam) {
    var m = String(idParam || '').match(/^cm-(?:k4dm|k4msg|dm|notif|notify)-(.+)$/);
    if (!m) return true;
    var mid = m[1];
    /* 纯 13 位时间戳 = 调用方没拿到消息 id，无法跨路径归并，放行 */
    if (/^\d{13}$/.test(mid)) return true;
    if (_notifMidSeen[mid]) return false;
    _notifMidSeen[mid] = 1;
    var ks = Object.keys(_notifMidSeen);
    if (ks.length > 400) ks.slice(0, 200).forEach(function (k) { delete _notifMidSeen[k]; });
    return true;
}

function _fireNotify(id, title, message, requireInteraction, durationMs, opts) {
    try { _badgeKick(); } catch (e) {}
    /* 同一条消息从不同路径弹两次 → 这里拦下第二次 */
    if (!_notifMidOnce(id)) return;
    var dedupKey = (title || '') + '::' + (message || '');
    var now = Date.now();
    if (_lastNotifyKey === dedupKey && now - _lastNotifyTime < 10000) return;
    _lastNotifyKey = dedupKey;
    _lastNotifyTime = now;
    var _nid = id || ('cm-notify-' + now);
    // ★ 2026-09-21：通知上加按钮（chrome.notifications 最多支持 2 个）。
    //   opts.buttons = [{title:'立即查看', action:'open_dm', user:{...}}]，点了走 _runNotifAction。
    var _buttons = (opts && opts.buttons && opts.buttons.length) ? opts.buttons.slice(0, 2) : null;
    var _payload = {
        type: 'basic',
        iconUrl: 'icon128.png',
        title: title || 'CodeChat',
        message: message || '',
        priority: requireInteraction ? 2 : 0,
        requireInteraction: requireInteraction || false
    };
    if (_buttons) {
        _payload.buttons = _buttons.map(function (b) { return { title: String((b && b.title) || '').slice(0, 28) }; });
        try {
            _notifActions[_nid] = { buttons: _buttons, primary: (opts && opts.primary) || _buttons[0] };
            var _keys = Object.keys(_notifActions);
            if (_keys.length > 40) _keys.slice(0, _keys.length - 40).forEach(function (k) { delete _notifActions[k]; });
        } catch (e) {}
    }
    try {
        chrome.notifications.create(_nid, _payload);
    } catch (e) {}
    var _ms = (durationMs != null) ? durationMs : (requireInteraction ? 5000 : 2000);
    if (_ms > 0) {
        try {
            setTimeout(function() { try { chrome.notifications.clear(_nid); } catch(e) {} }, _ms);
        } catch(e) {}
    }
}

// ★ 2026-09-21：从标签页 URL 里认作品 ID（K4 页地址形如 .../#123456 或 /123456）
function _k4ProjectIdOfUrl(u) {
    var s2 = String(u || '');
    var m = s2.match(/#(\d{4,})/);
    if (m) return m[1];
    m = s2.match(/\/(\d{4,})(?:$|[?#\/])/);
    if (m) return m[1];
    return '';
}
// 当前真的开着页面的 K4 作品列表
function _openK4Tabs(cb) {
    try {
        chrome.tabs.query({ url: ['https://kitten4.codemao.cn/*', 'https://kn.codemao.cn/*'] }, function(tabs) {
            var ids = [], list = tabs || [];
            list.forEach(function(t) {
                var p = _k4ProjectIdOfUrl(t.url);
                if (p && ids.indexOf(p) < 0) ids.push(p);
            });
            try { cb(ids, list); } catch(e) {}
        });
    } catch(e) { try { cb([], []); } catch(e2) {} }
}

// 协作聊天 / 协作私聊：仅当用户未在看 kitten4 协作界面时才弹系统通知
function _maybeNotifyK4Chat(msg) {
    if (msg.type !== 'k4_new_message' && msg.type !== 'k4_new_dm') return;
    if (!msg.message) return;
    var mm = msg.message;
    // 跳过自己发的消息
    try {
        if (currentUser) {
            if (mm.senderId != null && String(mm.senderId) === String(currentUser.id)) return;
            if (mm.fromId != null && String(mm.fromId) === String(currentUser.id)) return;
        }
    } catch (e) {}
    var senderName = mm.senderName || mm.fromName || mm.nickname || '协作者';
    var preview = (mm.text || '').toString().slice(0, 40);
    if (!preview && (mm.image || mm.images)) preview = '[图片]';
    if (!preview && (mm.video || mm.voice)) preview = '[媒体]';
    if (!preview) preview = '[新消息]';
    var isDm = msg.type === 'k4_new_dm';
    var title = isDm ? 'CodeChat 协作私聊' : 'CodeChat 协作聊天';
    var nid = (isDm ? 'cm-k4dm-' : 'cm-k4msg-') + (mm.id || Date.now());
    var pid = String(msg.projectId || '');
    // 先读总开关
    chrome.storage.local.get('cm_enable_notify', function(r) {
        if (r && r.cm_enable_notify === false) return;
        // ★ 2026-09-21 修「没打开作品还收到协作公共聊天通知」：
        //   先看「这个作品的 K4 页面到底开没开」。没开（或从没打开过）→ 根本不该提示，
        //   更不该给非协作者推消息。开着页面才继续往下判断要不要弹。
        _openK4Tabs(function(openIds, k4Tabs) {
            if (!pid || openIds.indexOf(pid) < 0) return;
            // 页面开着，但用户此刻正在看协作界面（活动标签 + 焦点窗口）→ 不弹，页面内已有提示
            chrome.windows.getLastFocused(function(win) {
                var focusedWinId = win ? win.id : null;
                var winVisible = !!(win && win.focused === true && win.state && win.state !== 'minimized');
                var viewing = winVisible && (k4Tabs || []).some(function(t) {
                    return t.active && t.windowId === focusedWinId;
                });
                if (viewing) return;
                _fireNotify(nid, title, senderName + ': ' + preview, true, 30000, {
                    buttons: [
                        { title: '立即查看', action: 'focus_k4', projectId: pid },
                        { title: '知道了', action: 'dismiss' }
                    ],
                    primary: { title: '立即查看', action: 'focus_k4', projectId: pid }
                });
            });
        });
    });
}

// ★ 2026-09-19：社区私聊——不在社区/官网页面时弹系统通知
// （常驻在线模式下，没开编程猫页也能收到「你收到了 xx 的消息」）
function _maybeNotifyDM(mm) {
    if (!mm || !mm.to || !currentUser) return;

    /* ★★★★★ 2026-12-12【自己发私聊却收到通知】
       用户投诉：「私聊别人自己还收到通知！？？！？！」
       截图里通知正文正是他刚发出去的那句话。

       根因：这里原来只有两条字面比对 ——
         String(mm.to)         !== String(currentUser.id) → return
         String(mm.senderId)   === String(currentUser.id) → return
       但 to 存的是归一后的 ccUid，senderId 在广播时可能被改写成该连接认识的
       legacy uid（服务端 15944-15946 就干这事）。两边形态对不上时，
       发信人自己会被判成收信人 ⇒ 自己发的消息给自己弹通知。

       服务端其实早就给了**权威归属**（15936-15937、15948-15949）：
         view.toMe   = 收件人是不是这条连接的身份
         view.fromMe = 发件人是不是这条连接的身份
       注释写得明明白白「客户端不该再靠 ID 比对去猜身份」。
       现在优先用这两个布尔值；只有老服务端不下发时才回退到 ID 比对。 */
    var _hasFlags = (typeof mm.toMe === 'boolean') && (typeof mm.fromMe === 'boolean');
    if (_hasFlags) {
        if (mm.fromMe) return;          // 自己发的，永远不通知自己
        if (!mm.toMe) return;           // 不是发给我的（公共频道 / 别人的私聊）
    } else {
        /* 旧版服务端兼容：只能靠 ID 比对，但要比得宽一点 */
        if (String(mm.to) !== String(currentUser.id)) return;
        if (String(mm.senderId) === String(currentUser.id)) return;
        if (mm.fromId != null && String(mm.fromId) === String(currentUser.id)) return;
    }

    var nid = 'cm-dm-' + (mm.id || Date.now());
    var senderName = mm.senderName || mm.nickname || '有人';
    var preview = (mm.text || '').toString().slice(0, 40);
    if (!preview && (mm.image || mm.images)) preview = '[图片]';
    if (!preview && (mm.video || mm.voice)) preview = '[媒体]';
    if (!preview) preview = '[新消息]';
    chrome.storage.local.get(['cm_enable_notify', 'cm_dm_prefs'], function(r) {
        if (r && r.cm_enable_notify === false) return;
        // ★ 2026-09-19：该联系人被设为「免打扰」→ 不弹系统通知（未读小红点仍然记）
        try {
            var _pf = (r && r.cm_dm_prefs) || {};
            if (_pf[String(mm.senderId)] && _pf[String(mm.senderId)].mute) return;
        } catch (e) {}
        chrome.tabs.query({ url: ['https://shequ.codemao.cn/*', CC_SERVER + '/*'] }, function(tabs) {
            chrome.windows.getLastFocused(function(win) {
                var focusedWinId = win ? win.id : null;
                var winVisible = !!(win && win.focused === true && win.state && win.state !== 'minimized');
                var viewing = winVisible && (tabs || []).some(function(t) { return t.active && t.windowId === focusedWinId; });
                if (viewing) return; // 正在看社区/官网 → 页面内已提示
                _fireNotify(nid, 'CodeChat 私聊', senderName + ': ' + preview, true, 30000, {
                    buttons: [
                        { title: '立即查看', action: 'open_dm', user: { id: String(mm.senderId || ''), nickname: senderName, avatar: mm.senderAvatar || mm.avatar || '' } },
                        { title: '知道了', action: 'dismiss' }
                    ],
                    primary: { title: '立即查看', action: 'open_dm', user: { id: String(mm.senderId || ''), nickname: senderName, avatar: mm.senderAvatar || mm.avatar || '' } }
                });
            });
        });
    });
}

// ===== ★ 2026-09-19：后台通知轮询（举报处理结果 / 账号处罚 / 审批结果）=====
// 常驻在线模式下，没开社区页也能收到系统通知。用非破坏性的 GET 接口（不会把页面的通知偷走）。
var _bgNotifSeen = {};
var _bgNotifLoaded = false;
var _bgNotifLastPoll = 0;
try { chrome.storage.session.get('cm_bg_notif_seen', function(r) { if (r && r.cm_bg_notif_seen) _bgNotifSeen = r.cm_bg_notif_seen; }); } catch(e) {}
function _saveBgNotifSeen() {
    try {
        var keys = Object.keys(_bgNotifSeen);
        if (keys.length > 400) { keys.slice(0, keys.length - 400).forEach(function(k) { delete _bgNotifSeen[k]; }); }
        chrome.storage.session.set({ cm_bg_notif_seen: _bgNotifSeen });
    } catch(e) {}
}
function _bgNotifTitle(n) {
    var map = {
        report_result: '举报处理结果',
        report_warn: '社区警告',
        punish_muted: '账号禁言',
        punish_banned: '账号封禁',
        punish_lifted: '处罚已解除',
        recruit_apply: '新的加入申请',
        recruit_approved: '申请已通过',
        recruit_rejected: '申请未通过',
        // ★ 2026-09-21：补全类型标题（原来这几类只显示「CodeChat 通知」）
        application_received: '新的加入申请',
        share_join: '有人通过分享链接加入',
        home_sub_approved: '首页投稿已通过',
        home_sub_rejected: '首页投稿未通过',
        report_appeal: '新的申诉',
        report_appeal_result: '申诉处理结果',
        collab_leave: '有协作者退出',
        invite_code_missing: '有人想加入你的协作',
        myb_share_used: '积木分享码被使用',
        myb_share_expiring: '积木分享码即将过期'
    };
    return map[n && n.type] || (n && n.title) || 'CodeChat 通知';
}
// ★ 2026-10-15 wr58：通知 → 绝对 URL（与 collab-shared.js 的 notifLink 同一映射表）。
//   SW 里没有 window、collab-shared.js 顶层直接访问 window.CCShared ⇒ 无法 importScripts
//   共用，只能复制一份；**改动务必与 collab-shared.js notifLink 同步**。
//   背景：服务器侧 link/postLink 多为 '/forum/xxx' 相对路径，chrome.tabs.create
//   对相对 URL 会失败；消息中心 window.open 在 shequ/K4 页会解析到宿主域名 404。
function _bgNotifUrl(n) {
    n = n || {};
    var SITE = CC_SERVER + '';
    var t = String(n.type || '');
    function abs(u, fb) {
        if (!u) return fb || '';
        u = String(u);
        if (/^https?:\/\//i.test(u) || u.indexOf('#') === 0) return u;
        return u.indexOf('/') === 0 ? (SITE + u) : (SITE + '/' + u);
    }
    if (t === 'myb_share_used' || t === 'myb_share_expiring') return '';   // SW 无面板，页面侧用 #myb-share
    if (t === 'report_result' || t === 'report_warn' || t === 'punish_muted' || t === 'punish_banned'
        || t === 'punish_lifted' || t === 'report_appeal' || t === 'report_appeal_result') return SITE + '/reports/';
    if (t === 'recruit_approved') return abs(n.inviteUrl, SITE + '/recruit/mine');
    if (t === 'recruit_rejected') return SITE + '/recruit/mine';
    if (t === 'application_received') return SITE + '/recruit/apps';
    if (t === 'invite_code_missing') return abs(n.postLink || n.link || '', SITE + '/recruit/apps');
    // ★ wr58b：账号/管理类（线上服务器新类型，不映射会空 URL）
    if (t === 'admin_security' || t === 'storage_apply') return SITE + '/admin';
    if (t === 'storage_ok' || t === 'storage_no') return SITE + '/profile/settings';
    var route = {
        forum_mod_ok: '/forum', forum_mod_reject: '/forum', forum_mod_down: '/forum',
        forum_like: '/forum', forum_fav: '/forum', forum_comment: '/forum',
        review_like: '/work-review', review_comment: '/work-review',
        recruit_comment: '/recruit', recruit_like: '/recruit',
        osb_like: '/osb', osb_comment: '/osb', osb_get: '/osb',
        home_sub_approved: '/work-review', home_sub_rejected: '/work-review', reply: '/work-review'
    }[t];
    var pu = n.postLink || n.link || '';
    // ★ wr58b：论坛帖路由是 /forum/p/{id}，服务器历史通知 link 是 /forum/{id}（缺 /p）⇒ 规范化
    if (t.indexOf('forum_') === 0 && pu) {
        pu = pu.replace(/(https?:\/\/[^\/]+)?\/forum\/(?!p\/)(?=[^\/]+)/, function (m, origin) { return (origin || '') + '/forum/p/'; });
    }
    if (t === 'collab_leave') return abs(pu, SITE + '/recruit/apps');
    if (t === 'share_join') return abs(pu, SITE + '/recruit/apps');
    if (route) {
        if (pu) return abs(pu, '');
        if (n.postId) return SITE + route + '/' + n.postId;
    }
    return '';
}
// ★ 2026-09-21：按通知类型配「有用按钮」（chrome.notifications 最多 2 个）+ 标题/正文/停留时长
//   例：协作申请通过 → 「立即加入」直接走 email-join；举报结果 → 「查看详情」。
function _bgNotifMeta(n) {
    var SITE = CC_SERVER + '';
    var t = String((n && n.type) || '');
    var title = _bgNotifTitle(n);
    var body = String((n && (n.body || n.title)) || '');
    var _pu = (n && n.postLink) || ((n && n.postId) ? (SITE + '/recruit/' + n.postId) : '');
    // ★ wr58：postLink 可能是 '/forum/xxx' 相对路径，chrome.tabs.create 相对 URL 会失败 ⇒ 绝对化
    var postUrl = (_pu && String(_pu).indexOf('http') !== 0 && String(_pu).indexOf('#') !== 0) ? (SITE + _pu) : _pu;
    var reportsUrl = SITE + '/reports/';
    var msgsUrl = SITE + '/messages/';
    var appsUrl = SITE + '/recruit/apps';
    var B = function (label, action, extra) {
        var o = { title: label, action: action };
        if (extra) { for (var k in extra) { if (Object.prototype.hasOwnProperty.call(extra, k)) o[k] = extra[k]; } }
        return o;
    };
    var btns = [], primary = null, ms = 6000;
    if (t === 'recruit_approved') {
        // 「立即加入」= 直接打开 email-join 链接（本站过渡页会带着邀请码真正加入协作）
        if (n && n.inviteUrl) btns.push(B('立即加入', 'open_url', { url: n.inviteUrl }));
        if (postUrl) btns.push(B('查看招募帖', 'open_url', { url: postUrl }));
        primary = btns[0] || null;
    } else if (t === 'recruit_rejected') {
        if (postUrl) btns.push(B('查看招募帖', 'open_url', { url: postUrl }));
        btns.push(B('知道了', 'dismiss'));
        primary = btns[0];
    } else if (t === 'application_received') {
        btns.push(B('去看申请', 'open_url', { url: appsUrl }));
        if (postUrl) btns.push(B('查看招募帖', 'open_url', { url: postUrl }));
        primary = btns[0];
    } else if (t === 'share_join') {
        if (postUrl) btns.push(B('查看招募帖', 'open_url', { url: postUrl }));
        btns.push(B('知道了', 'dismiss'));
        primary = btns[0];
    } else if (t === 'report_appeal') {
        var ap = reportsUrl;
        if (n && n.link) ap = (String(n.link).indexOf('http') === 0) ? String(n.link) : (SITE + String(n.link));
        btns.push(B('去处理', 'open_url', { url: ap }));
        btns.push(B('知道了', 'dismiss'));
        primary = btns[0];
    } else if (t === 'myb_share_used') {
        btns.push(B('打开我的积木', 'open_myblocks', { hash: '#share' }));
        btns.push(B('知道了', 'dismiss'));
        primary = btns[0];
    } else if (t === 'myb_share_expiring') {
        btns.push(B('去处理', 'open_myblocks', { hash: '#share' }));
        btns.push(B('知道了', 'dismiss'));
        primary = btns[0];
    } else if (t === 'invite_code_missing') {
        if (postUrl) btns.push(B('查看招募帖', 'open_url', { url: postUrl }));
        btns.push(B('知道了', 'dismiss'));
        primary = btns[0] || null;
    } else if (t === 'punish_lifted') {
        btns.push(B('知道了', 'dismiss'));
        primary = null;
    } else {
        // 举报处理结果 / 警告 / 禁言 / 封禁 / 申诉结果 / 首页投稿结果 / 退出协作 /
        // 论坛·点评·招募帖·开源积木互动（wr58 起按类型算落地页）：去看详情
        var detail = _bgNotifUrl(n) || ((/^home_sub/.test(t) || t === 'collab_leave') ? (postUrl || msgsUrl) : reportsUrl);
        btns.push(B('查看详情', 'open_url', { url: detail }));
        btns.push(B('知道了', 'dismiss'));
        primary = btns[0];
    }
    if (btns.length) ms = 12000;   // 带按钮的通知多留一会儿，不然点不到
    return { title: title, body: body, durationMs: ms, buttons: btns, primary: primary };
}
// 页面上/后台轮询拿到同一条通知都走这里，保证行为一致
function _bgFireNotifFor(n) {
    if (!n || !n.id) return;
    var m = _bgNotifMeta(n);
    _fireNotify('cm-notif-' + n.id, m.title, m.body, true, m.durationMs,
        m.buttons.length ? { buttons: m.buttons, primary: m.primary } : null);
}
function _pollBgNotifications() {
    if (!currentUser || !currentUser.id) return;
    fetch(CC_API + '/codemao/notifications?userId=' + encodeURIComponent(currentUser.id), { credentials: 'include' })
        .then(function(r) { return r.json(); })
        .then(function(d) {
            if (!d || !d.success) return;
            var list = d.notifications || [];
            if (!_bgNotifLoaded) {
                // 首次只做基线，不补弹历史通知
                list.forEach(function(n) { _bgNotifSeen[n.id] = 1; });
                _bgNotifLoaded = true;
                _saveBgNotifSeen();
                return;
            }
            var fresh = [];
            list.forEach(function(n) {
                if (!n || _bgNotifSeen[n.id]) return;
                _bgNotifSeen[n.id] = 1;
                if (!n.read && String(n.toUserId) === String(currentUser.id)) fresh.push(n);
            });
            _saveBgNotifSeen();
            fresh.forEach(function(n) {
                _bgFireNotifFor(n);
                // ★ 2026-09-22：有人因为「你的邀请码还没取到」进不来 → 作者这边立刻重新取码
                if (n && n.type === 'invite_code_missing') { try { _kickInviteRefresh(); } catch (e) {} }
            });
        })
        .catch(function() {});
}

// ★ 2026-09-19：把「打开私聊」投递到社区页。
//   一把梭 sendMessage 不够：页面可能刚新开、还没加载完、窗口不在焦点、
//   或者「扩展重载后页面里的旧脚本变孤儿」→ 静默失败（用户反馈“毫无响应”）。
//   这里：重试 + 回执 + 孤儿自愈，并且把最终结果回给 popup。
function _deliverOpenDm(tabId, user, tries, cb, noReload) {
    tries = tries || 0;
    var done = function (ok, m) { try { if (cb) cb(ok, m); } catch(e) {} };
    if (tries >= (noReload ? 30 : 20)) {
        try { _slog('open_dm', 'give up tab=' + tabId + ' user=' + user.id); } catch(e) {}
        done(false, '社区页面没有响应，请刷新该页后重试');
        return;
    }
    try {
        chrome.tabs.sendMessage(tabId, { type: 'open_dm', user: user }, function (resp) {
            if (!chrome.runtime.lastError && resp && resp.ok) {
                try { _slog('open_dm', 'ok tab=' + tabId + ' user=' + user.id + ' try=' + tries); } catch(e) {}
                done(true, '');
                return;
            }
            // 好几次都没人应答 → 十有八九是「扩展重载后页面脚本已变孤儿」，刷新该页（只刷「已加载完」的页）
            // ★ 2026-09-21：刚由我们新建的社区页不刷（它还在加载，刷了反而更慢，表现为「第一次点了没反应」）
            if (!noReload && (tries === 4 || tries === 10)) {
                try {
                    chrome.tabs.get(tabId, function (tb) {
                        if (chrome.runtime.lastError || !tb) return;
                        if (tb.status !== 'complete') return; // 刚新建/还在加载的不刷，靠重试等它
                        try { _slog('open_dm', 'reload orphan tab=' + tabId); } catch(e) {}
                        try { chrome.tabs.reload(tabId); } catch(e) {}
                    });
                } catch (e) {}
            }
            setTimeout(function () { _deliverOpenDm(tabId, user, tries + 1, cb, noReload); }, 700);
        });
    } catch (e) {
        setTimeout(function () { _deliverOpenDm(tabId, user, tries + 1, cb, noReload); }, 700);
    }
}
function openDmInCommunity(user, cb) {
    if (!user || !user.id) { try { cb && cb(false, '缺少用户信息'); } catch(e) {} return; }
    // ★ 2026-09-19：只认社区页（www/site 页即使有脚本也不一定有聊天面板）；
    //   没有社区页就直接新开一个——不能“因为官网页开着就抽它去干活”，那样看起来就是“没自动打开”。
    chrome.tabs.query({ url: ['https://shequ.codemao.cn/*'] }, function (tabs) {
        var t = (tabs || [])[0];
        if (t && t.id != null) {
            try { chrome.tabs.update(t.id, { active: true }); if (t.windowId != null) chrome.windows.update(t.windowId, { focused: true }); } catch(e) {}
            _deliverOpenDm(t.id, user, 0, cb);
            return;
        }
        chrome.tabs.create({ url: 'https://shequ.codemao.cn/', active: true }, function (nt) {
            if (chrome.runtime.lastError || !nt || nt.id == null) { try { cb && cb(false, '无法打开社区页面'); } catch(e) {} return; }
            _deliverOpenDm(nt.id, user, 0, cb, true);
        });
    });
}

// ★ 2026-09-19：全局搜索点了「社区私聊 / 公共频道」→ 打开（或聚焦）社区页并滚到那条消息。
//   复用 open_dm 那套：重试 + 回执 + 孤儿页自愈。
function _deliverJump(tabId, payload, tries, cb) {
    tries = tries || 0;
    var done = function (ok, m) { try { if (cb) cb(ok, m); } catch(e) {} };
    if (tries >= 20) { done(false, '社区页面没有响应，请刷新该页后重试'); return; }
    try {
        chrome.tabs.sendMessage(tabId, { type: 'cm_jump_message', payload: payload }, function (resp) {
            if (!chrome.runtime.lastError && resp && resp.ok) { done(true, ''); return; }
            if (tries === 4 || tries === 10) {
                try {
                    chrome.tabs.get(tabId, function (tb) {
                        if (chrome.runtime.lastError || !tb) return;
                        if (tb.status !== 'complete') return;
                        try { chrome.tabs.reload(tabId); } catch(e) {}
                    });
                } catch (e) {}
            }
            setTimeout(function () { _deliverJump(tabId, payload, tries + 1, cb); }, 700);
        });
    } catch (e) {
        setTimeout(function () { _deliverJump(tabId, payload, tries + 1, cb); }, 700);
    }
}
function openSearchTargetInCommunity(payload, cb) {
    if (!payload || !payload.msgId) { try { cb && cb(false, '缺少消息'); } catch(e) {} return; }
    chrome.tabs.query({ url: ['https://shequ.codemao.cn/*'] }, function (tabs) {
        var t = (tabs || [])[0];
        if (t && t.id != null) {
            try { chrome.tabs.update(t.id, { active: true }); if (t.windowId != null) chrome.windows.update(t.windowId, { focused: true }); } catch(e) {}
            _deliverJump(t.id, payload, 0, cb);
            return;
        }
        chrome.tabs.create({ url: 'https://shequ.codemao.cn/', active: true }, function (nt) {
            if (chrome.runtime.lastError || !nt || nt.id == null) { try { cb && cb(false, '无法打开社区页面'); } catch(e) {} return; }
            _deliverJump(nt.id, payload, 0, cb);
        });
    });
}

// ★ 2026-09-25：让某个 codemao 页面把面板的「积木」栏打开（没页面就开一个社区页再转）
function openMybPanel(view) {
    var v = (view === 'share') ? 'share' : 'blocks';
    var urls = ['https://kitten4.codemao.cn/*', 'https://kn.codemao.cn/*', 'https://shequ.codemao.cn/*', CC_SERVER + '/*'];
    chrome.tabs.query({ url: urls }, function (tabs) {
        var list = tabs || [];
        var target = list.filter(function (t) { return t.active; })[0] || list[0];
        if (target && target.id != null) {
            try { chrome.tabs.update(target.id, { active: true }); } catch (e) { }
            if (target.windowId != null) { try { chrome.windows.update(target.windowId, { focused: true }); } catch (e) { } }
            chrome.tabs.sendMessage(target.id, { type: 'cc_open_myb', view: v }).catch(function () { });
            return;
        }
        // 一个 codemao 页都没有 → 开社区页，等它加载完再转
        chrome.tabs.create({ url: 'https://shequ.codemao.cn/' }, function (tab) {
            if (!tab || tab.id == null) return;
            var tries = 0;
            var iv = setInterval(function () {
                tries++;
                chrome.tabs.sendMessage(tab.id, { type: 'cc_open_myb', view: v }, function () {
                    try {
                        if (chrome.runtime.lastError) { if (tries > 20) clearInterval(iv); return; }
                        clearInterval(iv);
                    } catch (e) { clearInterval(iv); }
                });
                if (tries > 20) clearInterval(iv);
            }, 700);
        });
    });
}

function notifyContent(msg) {
    // ★ 2026-09-12：原来只发给 shequ，官网页（codechat.com.cn）也有 content.js，
    //   漏发 → 官网侧面板永远收不到 WS 广播（状态/消息一直停在旧值）。
    // ★ 2026-11-01：加 pickcat.dao3.fun（cc 身份层）。
    // ★★★ 2026-12-12【用户实测：必须刷新页面才显示新消息】
    //   chrome.tabs.query 的 url 是**精确前缀白名单**：页面一旦跳到别的子域/路径、
    //   或处于 iframe、或标签页刚导航还没匹配上，tabs.sendMessage 一条都发不出去，
    //   而面板侧对此毫无感知 —— 用户看到的就是「刷新一下才出来」。
    //
    //   这里补一条**不依赖 URL 匹配**的落地：写进 storage.local 的 cc_msg_bus。
    //   content.js 的 storage.onChanged 是浏览器级广播，页面活着就能收到，
    //   与页面在哪个域名无关。
    //
    //   ★ 2026-12-12 修正：原来这里判断的是 msg.data.type，但所有调用方
    //   传进来的是**信封本身**（notifyContent({ type:'new_message', message })），
    //   信封上没有 .data，条件恒假 ⇒ 一次都没写进去过。
    //   改成判断 msg.type（即信封的 type），这才是真实形状。
    try {
        var _busEnv = (msg && msg.type) ? msg : (msg && msg.data && msg.data.type ? msg.data : null);
        if (_busEnv && _busEnv.type) {
            var _busAt = Date.now();
            chrome.storage.local.set({
                cc_msg_bus: { seq: _busAt, at: _busAt, msg: _busEnv }
            });
        }
    } catch (eBus) {}
    chrome.tabs.query({ url: ['https://shequ.codemao.cn/*', CC_SERVER + '/*', 'https://shequ.pickcat.com/*', 'https://pickcat.dao3.fun/*'] }, function(tabs) {
        if (!tabs || !tabs.length) return;
        if (msg && msg.type === 'online_users') { try { _slog('relay', 'online_users -> ' + tabs.length + ' content tab(s)'); } catch(e) {} }
        tabs.forEach(function(tab) {
            if (!tab.id) return;
            chrome.tabs.sendMessage(tab.id, msg).catch(function(){});
        });
    });
}

/* ★★★★★ 2026-12-13【断线补齐】重连后增量拉取漏掉的消息
 * 背景：WS 断开期间（后台标签休眠、网络抖动、扩展被回收唤醒、标签页跨域导航）
 *       服务端推的消息收不到。客户端原来只在打开面板时全量拉一次，
 *       所以表现为「必须刷新页面才显示新消息」。
 *       服务端 /api/codemao/messages 早就支持 afterSeq 增量补齐，客户端一直没用。
 *
 * 做法：记住已处理的最大 seq（_lastMsgSeq），重连后带 afterSeq 拉一次，
 *       把 seq 更大的消息按原有 WS 通道格式（{type:'new_message', message}）
 *       补推给页面，复用页面里现成的去重逻辑 —— 不会重复渲染已存在的消息。
 *
 * 失败不重试、不打扰用户：这只是一条尽力而为的补偿路径，
 * 拉不到就等下次打开面板全量拉，行为不比原来更差。
 */
function _backfillMessagesOnReconnect() {
    if (!currentUser) return;

    /* ★ 后台脚本被浏览器回收重启后，内存里的游标是 0，
       从持久化里恢复（按 uid）。 */
    try {
        var _cuid = (currentUser && currentUser.id) || '';
        var _restored = _ccSeqLoad(_cuid);
        if (_restored > _lastMsgSeq) _lastMsgSeq = _restored;
    } catch (eR) {}

    /* ★★★★★ 2026-12-13【三道闸，防止「闲置后重推旧消息」】
     *
     * 实测故障：扩展闲置一会儿后，WS 重连会推来**以前**的消息。
     * 根因是补齐逻辑在游标无效时退化成「全量拉最近 100 条」，
     * 而这 100 条对用户来说是旧消息 —— 于是被当成断线期间漏掉的，全部重推。
     *
     * 三道闸：
     *   ① 游标必须有效 —— _lastMsgSeq === 0 说明「还没建立过基线」，
     *      此时无法判断哪些是新的，直接放弃补齐。
     *      （打开面板时的全量拉取会建立基线，见 get_messages 里的游标推进）
     *   ② 条数上限 —— 断线期间的漏消息通常只有几条；
     *      一次补出几十上百条 ⇒ 一定是基线错了，不是漏消息，直接放弃。
     *   ③ 时间窗口 —— 只补最近 10 分钟内的。
     *      扩展闲置超过 10 分钟，用户回来时看到的是全新会话，不是「补历史」。
     */
    if (!_lastMsgSeq || _lastMsgSeq <= 0) {
        try { _slog('backfill', '跳过：游标未建立，无法判断新旧'); } catch (e) {}
        return;
    }

    var url = CC_API + '/codemao/messages?limit=50&afterSeq=' + encodeURIComponent(_lastMsgSeq);
    fetch(url, { credentials: 'include' })
        .then(function (r) { return r.json(); })
        .then(function (data) {
            var msgs = Array.isArray(data) ? data : ((data && data.messages) || []);
            if (!msgs.length) return;

            /* 闸②：条数上限 —— 一次补出太多说明基线不可信，宁可放弃 */
            if (msgs.length > 30) {
                try { _slog('backfill', '跳过：一次返回 ' + msgs.length + ' 条，超过上限'); } catch (e) {}
                return;
            }

            /* 按 seq 升序处理，保证页面收到的顺序与真实发生顺序一致 */
            msgs.sort(function (a, b) {
                var sa = Number(a.seq || 0) || (Number(a.time || 0) * 1000);
                var sb = Number(b.seq || 0) || (Number(b.time || 0) * 1000);
                return sa - sb;
            });

            /* 闸③：时间窗口 —— 只补最近 10 分钟内的。
               ★ 用 seq 判断而不是 time：实测 seq 与 time*1000 只差 <1ms，
                 seq 本身就是毫秒级时间戳（服务端 seq 生成方式决定的）。
                 好处是「消息没有 time 字段」时也能判断新旧 ——
                 而恰恰是这种老消息最容易被误当成新消息。 */
            var _now = Date.now();
            var _win = 10 * 60 * 1000;

            var _pushed = 0;
            msgs.forEach(function (m) {
                if (!m) return;
                var s = Number(m.seq || 0) || (Number(m.time || 0) * 1000);
                /* 只补比游标新的，避免重复 */
                if (s <= _lastMsgSeq) return;
                /* 超出时间窗口的不补。time 优先，没有就用 seq 兜底。 */
                var _mt = Number(m.time || 0) * 1000;
                if (!_mt) _mt = s;             /* seq 已是毫秒时间戳 */
                if (_mt && (_now - _mt) > _win) return;

                try {
                    /* replay:true —— content.js:6830 据此走「静默补齐」：
                       照常插入会话、刷新未读，但不重复响铃、不重复弹通知。
                       这些消息在断线期间本该弹出过，用户已经错过；
                       补拉阶段静默补上即可，吵第二遍反而烦。 */
                    notifyContent({ type: 'new_message', message: m, replay: true });
                    _pushed++;
                } catch (e) {}
                if (s > _lastMsgSeq) {
                    _lastMsgSeq = s;
                    _ccSeqSave((currentUser && currentUser.id) || '', s);
                }
            });
            if (_pushed) { try { _slog('backfill', '重连补齐 ' + _pushed + ' 条, seq=' + _lastMsgSeq); } catch (e) {} }
        })
        .catch(function () { /* 补拉失败静默 */ });
}

/* ★★★★★ 2026-12-12【把 storage 总线做成主通路，不再依赖 URL 白名单】
   上面 tabs.query 的白名单是「精确前缀匹配」，这些情况一律漏发：
     · 页面在 iframe（她社区/官网都有内嵌）—— content script 在 iframe 里
       有独立实例，但 tabs.query 只按顶层 URL 匹配，拿不到 iframe
     · 标签页刚导航、URL 还没落定
     · 用户在用别的子域（比如 pickcat 换域名）
   这些正是「必须刷新页面才显示新消息」的成因。

   storage.local 的 onChanged 是浏览器级广播：只要 content script 活着
   就一定收得到，与页面 URL、顶层/iframe 无关。
   所以 bus 不是兜底，而是**主通路**；tabs.sendMessage 保留作为快速路径。 */

function notifyK4(msg) {
    chrome.tabs.query({ url: 'https://kitten4.codemao.cn/*' }, function(tabs) {
        if (!tabs || !tabs.length) return;
        tabs.forEach(function(tab) {
            if (!tab.id) return;
            chrome.tabs.sendMessage(tab.id, msg).catch(function(){});
        });
    });
    // kn.codemao.cn 也是 Kitten4
    chrome.tabs.query({ url: 'https://kn.codemao.cn/*' }, function(tabs) {
        if (!tabs || !tabs.length) return;
        tabs.forEach(function(tab) {
            if (!tab.id) return;
            chrome.tabs.sendMessage(tab.id, msg).catch(function(){});
        });
    });
}

function saveUserToStorage() {
    if (!currentUser) return;
    try { chrome.storage.session.set({ cm_current_user: currentUser }); } catch(e) {}
}
// 把登录态写到官网域（.64mowan.top）的子域可读 cookie，
// 使 codechat.com.cn 官网能用 document.cookie 读到用户ID
// ★ 2026-09-16 签名会话：拿「自己的编程猫 cookie」跟服务端换一张签名票据（HttpOnly）。
//   票据只是本请求内存中转给服务端做身份确认，服务端不落盘；之后所有接口认票据，不再认可随手改的明文 uid。
var _serverSessionAt = 0, _serverSessionBusy = false;
// ★ 2026-09-17：探针——把每一步状态打到服务端日志，方便远程定位「领不到票据」卡在哪
function _authProbe(stage, extra) {
    try {
        var q = '?stage=' + encodeURIComponent(stage) + '&b=' + encodeURIComponent(_CC_BUILD) + '&u=' + encodeURIComponent(currentUser ? currentUser.id : '-');
        if (extra != null) q += '&e=' + encodeURIComponent(String(extra).slice(0, 160));
        fetch(CC_API + '/codemao/auth/probe' + q, { credentials: 'include' }).catch(function(){});
    } catch (e) {}
}
/* ★★★ 2026-11-29【服务端安全修复配套】
   服务端 /api/cc/assert/auto 不再采信「无凭证的 identity」
   （旧实现允许任何人 POST 别人的 uid 直接拿到该用户票据，已实测复现）。
   发送前补齐可验证凭证：
     · PICKCAT 已在册 → bindSecret + pAssert
     · 编程猫 → 已有票据时不带 cookie；无票据（首次登录）时带 cookie 供服务端核验
   cookie 仅在这一次请求的内存中使用，服务端不落盘、不入库。 */
/* ══ 2FA 等待队列 ══
 * 签发接口返回 twofa_required 时暂存请求，通知页面弹验证框；
 * 用户填完密码后用暂存的 payload 重发。
 */
var _ccPending2fa = null;

function _ccAskTwofaPassword(kind) {
    try {
        chrome.tabs.query({ active: true, currentWindow: true }, function (tabs) {
            var t = tabs && tabs[0];
            if (!t || !t.id) return;
            try {
                chrome.tabs.sendMessage(t.id, { type: 'cc_need_twofa_pwd', kind: kind || 'session' },
                    function () { void chrome.runtime.lastError; });
            } catch (e) {}
        });
    } catch (e) {}
}

/** 页面回传密码 → 带 twofaPwd 重发 */
function _ccSubmitTwofaPassword(pwd) {
    var pend = _ccPending2fa;
    if (!pend) return;
    _ccPending2fa = null;
    var payload = Object.assign({}, pend.payload || {}, { twofaPwd: String(pwd || '') });
    if (pend.kind === 'auto') {
        try { _ccPostAutoAssert(payload); } catch (e) {}
    } else if (pend.retry && typeof pend.retry === 'function') {
        try { pend.retry(payload); } catch (e) {}
    }
}

function _ccPostAutoAssert(payload) {
    /* 账号冲突期间禁止任何断言请求 */
    if (_ccConflictHalt) { return Promise.resolve({ success: false, code: 'account_conflict', halted: true }); }
    return new Promise(function (resolve) {
        function _send() {
            try {
                /* ★ 带设备指纹（2026-12-10）
                 * 服务端靠它 registerDevice → 之后刷新不再要 2FA。
                 *
                 * ⚠️ 绝对不要在这里加 X-CC-2FA / X-CC-Channel！
                 *   那两个头会让服务端的「签发 token 门禁」认为
                 *   本客户端支持 2FA → 强制要求 2FA 密码或票据。
                 *   但票据只在页面上下文（content.js）里，
                 *   background 拿不到 → 403 → token 签不出来
                 *   → 全部接口 401。（2026-12-10 事故）
                 */
                var _fp = '';
                try { _fp = _ccGetDeviceFingerprint(); } catch (eFp) {}
                var _body = Object.assign({}, payload || {});
                if (_fp && !_body.deviceFp) _body.deviceFp = _fp;
                fetch(CC_API + '/cc/assert/auto', {
                    method: 'POST', credentials: 'include',
                    headers: {
                        'Content-Type': 'application/json',
                        'X-CC-Fp': _fp || ''
                    },
                    body: JSON.stringify(_body)
                }).then(function (r) { return r.json().catch(function () { return null; }); })
                  .then(function (d) {
                      /* ★ 服务端要求 2FA 密码 → 暂存请求并通知页面弹框 */
                      if (d && d.need2fa) {
                          _ccPending2fa = { kind: 'auto', payload: payload, at: Date.now() };
                          _ccAskTwofaPassword('auto');
                      }
                      resolve(d);
                  })
                  .catch(function () { resolve(null); });
            } catch (e) { resolve(null); }
        }
        if (payload && payload.pcIdentity && payload.pcIdentity.uuid) {
            if (_ccPcBindSecret) payload.bindSecret = String(_ccPcBindSecret);
            if (_ccPAssert) payload.pAssert = String(_ccPAssert);
        }
        /* ★ 2026-12-19 全面挑战码：不再读取/上传任何社区 cookie（已废除）。
           这里只发已持有的会话票据（credentials 自动带 codechat_token）。 */
        _send();
    });
}

/* ★ 2026-11-29：失败退避。旧版失败时不更新 _serverSessionAt，
   导致 cookie 已过期的用户被各个触发点反复调用 → 打到服务端限流（30次/10分钟）。
   现在失败后按指数退避（5min → 15min → 60min 封顶），避免无意义的重复请求。 */
var _serverSessionFailAt = 0;
var _serverSessionFailN = 0;
function _ccSessionBackoffMs() {
    if (!_serverSessionFailN) return 0;
    var steps = [5 * 60 * 1000, 15 * 60 * 1000, 60 * 60 * 1000];
    return steps[Math.min(_serverSessionFailN - 1, steps.length - 1)];
}
function _ccSessionFail() {
    _serverSessionFailN = Math.min(_serverSessionFailN + 1, 3);
    _serverSessionFailAt = Date.now();
}
function _ccSessionOk() { _serverSessionFailN = 0; _serverSessionFailAt = 0; }

/* ★★★ 2026-11-29【PR 质疑第 2 条：上传前征得同意】
   首次安装会打开官网 /welcome/，用户必须显式勾选三项才写入 cc_consent 标记。
   没有标记 → 【一次都不上传】编程猫 cookie（连首次登录也不上传）。 */
var CC_CONSENT_KEY = 'cc_consent';
function _ccHasConsent(cb) {
    try {
        chrome.storage.local.get([CC_CONSENT_KEY], function (r) {
            var v = r && r[CC_CONSENT_KEY];
            cb(!!(v && v.cookies));
        });
    } catch (e) { cb(false); }
}

/* ★★★ 2026-11-29【Cookie 授权闸门 —— 扩展侧第二道闸】
   来源：站点 welcome 引导页的 consent-gate.js 通过 codechat-site.js 桥转发。
   未授权时：不连 WS、不上传 cookie、不登录、不拉任何数据。
   授权后：立即补一次完整登录 + 重连。 */
var _ccConsentCache = null;
/* ★★★ 2026-12-27 表情素材「服务器 + 本地缓存」（用户要求）：
   素材放官网 https://codechat.com.cn/assets/emoji-qq/<n>.webp；SW 用 Cache API（cc-emoji-qq-v1）
   做持久本地缓存：取过的落盘，离线 / 429 / 服务器抖动时直接命中本地缓存。
   · cc_emoji_get { id:'q76' } → { ok, dataUrl }（cache-first；miss 时回源并写缓存）
   · cc_emoji_warm { ids:[...] } → 后台低并发把全集写进缓存（每个 SW 生命周期只跑一轮，已缓存的跳过）
   注意：sendResponse 不能传 Response / ArrayBuffer，统一回 base64 data URL。 */
var CC_EMOJI_CACHE = 'cc-emoji-qq-v1';
var CC_EMOJI_BASE = 'https://codechat.com.cn/assets/emoji-qq/';
var _ccEmojiWarmRunning = false;
var _ccEmojiWarmDone = false;
function _ccEmojiUrl(qq) { return CC_EMOJI_BASE + String(qq || '').replace(/^q/, '') + '.webp'; }
function _ccEmojiBufToDataUrl(buf) {
    try {
        var bytes = new Uint8Array(buf), len = bytes.length, bin = '';
        for (var i = 0; i < len; i += 0x8000) {
            bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
        }
        return 'data:image/webp;base64,' + btoa(bin);
    } catch (e) { return ''; }
}
function _ccEmojiCacheOpen() {
    try { if (typeof caches === 'undefined' || !caches.open) return Promise.reject(new Error('no_cache_api')); return caches.open(CC_EMOJI_CACHE); }
    catch (e) { return Promise.reject(e); }
}
/* cache-first：命中返回 { ok:true, dataUrl, from:'cache' }；未命中返回 null */
function _ccEmojiCacheRead(qq) {
    return _ccEmojiCacheOpen().then(function (c) { return c.match(_ccEmojiUrl(qq)); }).then(function (r) {
        if (!r) return null;
        return r.arrayBuffer().then(function (buf) {
            var du = _ccEmojiBufToDataUrl(buf);
            return du ? { ok: true, dataUrl: du, from: 'cache' } : null;
        });
    })['catch'](function () { return null; });
}
/* 取一张：本地缓存 → 服务器 → 写缓存。结果 { ok, dataUrl } 或 { ok:false, error } */
function _ccEmojiGet(qq) {
    qq = String(qq || '');
    if (!/^q\d{1,4}$/.test(qq)) return Promise.resolve({ ok: false, error: 'bad_id' });
    return _ccEmojiCacheRead(qq).then(function (hit) {
        if (hit) return hit;
        /* 素材内容不变（按文件名寻址的静态 webp），用默认 HTTP 缓存策略：
           Cache API 未命中时还能吃浏览器 HTTP 缓存，不再每次强制回源。 */
        return fetch(_ccEmojiUrl(qq), { credentials: 'omit', cache: 'default' }).then(function (r) {
            if (!r || !r.ok) return { ok: false, error: 'http_' + ((r && r.status) || 0) };
            return r.arrayBuffer().then(function (buf) {
                var du = _ccEmojiBufToDataUrl(buf);
                if (!du) return { ok: false, error: 'empty' };
                /* 写缓存失败（配额/隐私模式）不影响本次返回 */
                return _ccEmojiCacheOpen().then(function (c) {
                    return c.put(_ccEmojiUrl(qq), new Response(buf, { headers: { 'Content-Type': 'image/webp' } }));
                })['catch'](function () {}).then(function () { return { ok: true, dataUrl: du, from: 'net' }; });
            });
        });
    })['catch'](function (e) { return { ok: false, error: String((e && e.message) || e) }; });
}
/* 预热：串行 + 间隔（约 12 张/秒，低于 nginx 25r/s 且远低于 burst 200），已缓存的跳过；
   单张失败（429/断网）不重试、不阻塞后面的；整轮结束前不再重入。 */
function _ccEmojiWarm(ids) {
    if (_ccEmojiWarmRunning || _ccEmojiWarmDone) return;
    var list = [], seen = {};
    try {
        (ids || []).forEach(function (x) {
            var q = String(x || '');
            if (!/^q\d{1,4}$/.test(q) || seen[q]) return;
            seen[q] = 1; list.push(q);
        });
    } catch (e) {}
    if (!list.length) return;
    _ccEmojiWarmRunning = true;
    var i = 0;
    var step = function () {
        if (i >= list.length) { _ccEmojiWarmRunning = false; _ccEmojiWarmDone = true; return; }
        var q = list[i++];
        _ccEmojiCacheRead(q).then(function (hit) {
            if (hit) return null;
            return _ccEmojiGet(q);
        })['catch'](function () {}).then(function () {
            if (i >= list.length) { _ccEmojiWarmRunning = false; _ccEmojiWarmDone = true; return; }
            setTimeout(step, 80);
        });
    };
    setTimeout(step, 50);
}
chrome.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
    if (!msg) return;
    if (msg.type === 'cc_emoji_get') {
        _ccEmojiGet(msg.id).then(function (r) { try { sendResponse(r); } catch (e) {} });
        return true;
    }
    if (msg.type === 'cc_emoji_warm') {
        try { _ccEmojiWarm(msg.ids || []); } catch (e) {}
        try { sendResponse({ ok: true }); } catch (e2) {}
        return true;
    }
    /* 冲突遮罩被渲染 → 确认进入停止态 */
    if (msg.type === 'cc_conflict_halt') {
        _ccEnterConflictMode(msg.detail || {});
        try { sendResponse({ ok: true }); } catch (e) {}
        return true;
    }
    /* ★ 页面回传 2FA 密码 → 重发暂存请求 */
    if (msg.type === 'cc_twofa_pwd') {
        try { _ccSubmitTwofaPassword(msg.pwd); } catch (e) {}
        try { sendResponse({ ok: true }); } catch (e2) {}
        return true;
    }

    if (msg.type === 'cc_consent_state') {
        try {
            chrome.storage.local.get([CC_CONSENT_KEY], function (r) {
                var v = r && r[CC_CONSENT_KEY];
                var granted = !!(v && v.cookies);
                _ccConsentCache = granted;
                try {
                    sendResponse({
                        ok: true,
                        granted: granted,
                        version: chrome.runtime.getManifest().version
                    });
                } catch (e) {}
            });
        } catch (e) {
            try { sendResponse({ ok: false, granted: false }); } catch (e2) {}
        }
        return true;
    }
    /* ★ 2026-12-19：面板遮罩/常驻入口的「重新打开引导」——走 background 的 tabs 权限，
       比 content 的 window.open 可靠（后者在部分内核会被拦、且不留可记录标签）。 */
    if (msg.type === 'cc_open_onboarding') {
        try { _ccOpenOnboardingManual(); } catch (e) {}
        try { sendResponse({ ok: true }); } catch (e2) {}
        return;
    }
    if (msg.type === 'cc_consent_set') {
        try {
            var c = msg.consent || {};
            var payload = {};
            payload[CC_CONSENT_KEY] = {
                v: Number(c.v) || 1,
                at: Date.now(),
                cookies: true,
                policy: String(c.policy || 'privacy.html'),
                risk: !!c.risk
            };
            chrome.storage.local.set(payload, function () {
                _ccConsentCache = true;
                console.log('[BG][CONSENT] 用户已授权，开始启用功能');
                try { checkLogin(); } catch (e) {}
                try { ensureServerSession(true); } catch (e) {}
                try { if (!ws || ws.readyState !== WebSocket.OPEN) connectWS(); } catch (e) {}
                /* ★ 2026-12-19：授权完成后通知社区页重新初始化（用户不必手动刷新） */
                try { _ccBroadcastSessionReady('consent'); } catch (eB) {}
                try { sendResponse({ ok: true, granted: true }); } catch (e) {}
            });
        } catch (e) {
            try { sendResponse({ ok: false, msg: e.message }); } catch (e2) {}
        }
        return true;
    }
});

/* ★★★ 2026-12-02【账号冲突全站停止】
   服务端 assert/auto 返回 409 + blockAll 时：
     1. 立即关闭 WS
     2. 清掉本地 token
     3. 广播给所有 tab，让 conflict-overlay.js 显示玻璃遮罩
     4. 设置 _ccConflictHalt，之后所有 API 调用直接拒绝
   这个状态不会自动恢复 —— 必须用户退出冲突账号后刷新页面。 */
var _ccConflictHalt = false;
function _ccEnterConflictMode(detail) {
    if (_ccConflictHalt) return;
    _ccConflictHalt = true;
    console.warn('[BG][CONFLICT] 账号冲突，全站停止', detail);
    try { if (ws && ws.readyState === WebSocket.OPEN) ws.close(4003, 'account_conflict'); } catch (e) {}
    try { ws = null; } catch (e) {}
    _ccClearAuthCookies(function () {});
    try {
        chrome.tabs.query({}, function (tabs) {
            (tabs || []).forEach(function (t) {
                if (!t || !t.id) return;
                try {
                    chrome.tabs.sendMessage(t.id, { type: 'cc_account_conflict', detail: detail || {} }, function () {
                        void chrome.runtime.lastError;
                    });
                } catch (e) {}
            });
        });
    } catch (e) {}
}

function ensureServerSession(force) {
    _authProbe('enter', 'renew busy=' + _serverSessionBusy + ' at=' + _serverSessionAt);
    if (_serverSessionBusy) return;
    /* 失败退避：非强制调用在退避期内直接跳过，避免把服务端打到限流 */
    if (!force && _serverSessionFailN > 0 && Date.now() - _serverSessionFailAt < _ccSessionBackoffMs()) {
        _authProbe('backoff', 'n=' + _serverSessionFailN);
        return;
    }
    if (!force && Date.now() - _serverSessionAt < 6 * 3600 * 1000) return;
    /* ★ 2026-12-19 全面挑战码：这里只做「用已有有效 token 续签」——不弹人机验证、不改签名、不上传 cookie。
       ★★ 关键修复：Tabbit 的 Service Worker fetch 不会自动携带 cookie（实测 /v1/cc/session/renew 始终 401，
          随后误清 cookie → 面板又显示未登录）。所以这里先用 chrome.cookies 读取既有 codechat_token，
          显式带 Authorization: Bearer 给服务端；服务端 _readAuthToken 支持 Bearer。 */
    _serverSessionBusy = true;
    var _fpR = '';
    try { _fpR = _ccGetDeviceFingerprint(); } catch (eFpR) {}
    var _renewFinished = false;
    function _renewDone() { _renewFinished = true; _serverSessionBusy = false; }
    function _renewFail(code, msg) {
        _renewDone();
        var _code = String(code || '');
        _authProbe('renew-none', _code || msg || 'no token');
        if (_code === 'logged_out' || _code === 'no_session') {
            /* 服务端明确判定 token 无效才清；等用户在引导页/面板走挑战码登录 */
            try { _ccClearAuthCookies(function () {}); } catch (e) {}
        }
        _ccSessionFail();
    }
function _sendRenew(tok) {
if (_renewFinished) return;
if (!tok) return _renewFail('no_token', 'no local token');
_ccWsToken = String(tok);
        fetch(CC_API + '/cc/session/renew', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-CC-Build': _CC_BUILD, 'X-Cc-Fp': _fpR || '', 'Authorization': 'Bearer ' + tok },
            credentials: 'include',
            body: '{}'
        }).then(function (r) { return r.json().catch(function () { return null; }); })
        .then(function (d) {
            if (d && d.success && d.token) {
                _renewDone();
                _serverSessionAt = Date.now();
                _ccSessionOk();
                _ccWriteAuthCookies(d.token, d.ccUid);
                try { _ccLoadUidMap(); } catch (eMap) {}
                try { chrome.storage.local.set({ cc_token: d.token, ccUid: String(d.ccUid || '') }, function () {}); } catch (e) {}
                _authProbe('renew-ok', 'ccUid=' + d.ccUid);
                console.log('[BG][AUTH] 已续签会话 ccUid=' + d.ccUid);
                try { if (!ws || ws.readyState === WebSocket.CLOSED || ws.readyState === WebSocket.CLOSING) connectWS(); } catch (eCn) {}
                return;
            }
            _renewFail((d && d.code) || '', (d && d.msg) || 'renew failed');
        }).catch(function (e) {
            /* 网络异常只退避，绝不清已有 cookie */
            _renewDone();
            _authProbe('renew-err', (e && e.message) || 'err');
            _ccSessionFail();
        });
    }
    try {
        chrome.cookies.get({ url: CC_SERVER + '/', name: 'codechat_token' }, function (ck) {
            if (ck && ck.value) return _sendRenew(ck.value);
            try {
                chrome.storage.local.get(['cc_token'], function (r) {
                    var t = r && r.cc_token ? String(r.cc_token) : '';
                    if (t) return _sendRenew(t);
                    /* ★ 2026-12-19：旧扩展域 codechat.com.cn 的有效会话也要能迁移到新域（否则升级后 SW 拿不到 token）。 */
                    try {
                        chrome.cookies.get({ url: 'https://64mowan.top/', name: 'codechat_token' }, function (ckOld) {
                            if (ckOld && ckOld.value) return _sendRenew(ckOld.value);
                            _renewFail('no_token', 'no local token');
                        });
                    } catch (eOld) { _renewFail('no_token', 'old cookie error'); }
                });
            } catch (eSt) { _renewFail('no_token', 'storage error'); }
        });
    } catch (eCk) { _renewFail('no_token', 'cookie error'); }
}

/* 安全修复（低危）：codechat_token / codechat_uid 以前写在 Domain=.64mowan.top 上，
   *.64mowan.top 下所有子域都会收到 CodeChat 会话令牌。现在一律写成只属于官网主机（CC_HOST）的 host-only cookie。
   一次性迁移：把旧的域 cookie 原值搬到 host-only，再删掉旧的。 */
function _ccMigrateSiteCookies() {
    try {
        chrome.storage.local.get(['cc_site_cookie_scoped_v1'], function (r) {
            if (r && r.cc_site_cookie_scoped_v1) return;
            chrome.cookies.getAll({ domain: '64mowan.top' }, function (list) {
                var olds = (list || []).filter(function (c) {
                    return c && !c.hostOnly && String(c.domain).replace(/^\./, '') === '64mowan.top' &&
                        (c.name === 'codechat_token' || c.name === 'codechat_uid');
                });
                var left = olds.length;
                function done() { try { chrome.storage.local.set({ cc_site_cookie_scoped_v1: Date.now() }); } catch (e) {} }
                if (!left) { done(); return; }
                olds.forEach(function (c) {
                    var d = { url: CC_SERVER + '/', name: c.name, value: c.value, path: '/', secure: true,
                              httpOnly: !!c.httpOnly, sameSite: c.sameSite || 'no_restriction' };
                    if (!c.session && c.expirationDate) d.expirationDate = c.expirationDate;
                    try {
                        chrome.cookies.set(d, function () {
                            void chrome.runtime.lastError;
                            chrome.cookies.remove({ url: 'https://64mowan.top' + (c.path || '/'), name: c.name }, function () {
                                void chrome.runtime.lastError;
                                if (--left <= 0) done();
                            });
                        });
                    } catch (e) { if (--left <= 0) done(); }
                });
            });
        });
    } catch (e) {}
}
try { _ccMigrateSiteCookies(); } catch (e) {}

function syncUserCookieToSite() {
    if (!currentUser || !currentUser.id) return;
    // 仅当用户已显式授权官网同步身份时才写 uid cookie
    chrome.storage.local.get('codechat_site_sync', function(r) {
        if (!(r && r.codechat_site_sync)) return;
        try {
            chrome.cookies.set({
                url: CC_SERVER + '',
                name: 'codechat_uid',
                value: String(currentUser.id),
                path: '/',
                secure: true,
                sameSite: 'no_restriction',
                expirationDate: Math.floor(Date.now() / 1000) + 86400 * 30
            }, function() {});
        } catch(e) {}
    });
}
function clearUserCookieOnSite() {
    try {
        chrome.cookies.remove({ url: CC_SERVER + '', name: 'codechat_uid' }, function() {});
    } catch(e) {}
}
// 通知所有官网页面：编程猫已退出，请撤回授权态
function _notifySiteLogout() {
    try {
        chrome.tabs.query({ url: CC_SERVER + '/*' }, function(tabs) {
            if (!tabs) return;
            tabs.forEach(function(tab) {
                try { chrome.tabs.sendMessage(tab.id, { type: 'SITE_USER_LOGOUT' }).catch(function(){}); } catch(e){}
            });
        });
    } catch(e) {}
}
function saveK4Projects() {
    try { chrome.storage.session.set({ cm_k4_projects: _k4Projects }); } catch(e) {}
}
function restoreK4Projects() {
    return new Promise(function(resolve) {
        try {
            chrome.storage.session.get('cm_k4_projects', function(r) {
                if (r && Array.isArray(r.cm_k4_projects)) { _k4Projects = r.cm_k4_projects; }
                resolve(_k4Projects);
            });
        } catch(e) { resolve([]); }
    });
}
function restoreUserFromStorage() {
    return new Promise(function(resolve) {
        try {
            chrome.storage.session.get('cm_current_user', function(r) {
                if (r && r.cm_current_user) { currentUser = r.cm_current_user; }
                resolve(!!currentUser);
            });
        } catch(e) { resolve(false); }
    });
}
function clearUserFromStorage() {
    try { chrome.storage.session.remove('cm_current_user'); } catch(e) {}
}
// 实时确认编程猫当前登录态（不依赖 currentUser 缓存，避免退登后仍登旧号）
function _fetchCurrentUser() {
    /* ★ 2026-10-20：单次失败不再直接认定「没登录」——重试一次（间隔 600ms），
       两次都失败才交回 null。减少「登录抽风」的误判。 */
    var _once = function() {
        return fetch('https://api.codemao.cn/web/users/details', {
            credentials: 'include',
            headers: { 'User-Agent': 'Mozilla/5.0' }
        })
        .then(function(r) { if (r.ok) return r.json(); throw new Error('status ' + r.status); })
        .then(function(data) {
            if (data && data.id) {
                return { id: String(data.id), nickname: data.nickname || '', avatar: data.avatar_url || '', level: data.author_level || 0 };
            }
            return null;
        })
        .catch(function() { return null; });
    };
    return _once().then(function(u) {
        if (u) return u;
        return new Promise(function(res) { setTimeout(function() { _once().then(function(u2) { res(u2); }); }, 600); });
    }).catch(function() { return null; });
}

// 监听标签页焦点变化，实时更新在线/创作中状态（仅当有编程猫页面时才连 WS）
chrome.tabs.onActivated.addListener(function() { _updateStatusByFocus('tabOn'); });
chrome.windows.onFocusChanged.addListener(function(winId) {
    // ★ v2：切去其它软件/窗口（失去浏览器焦点）时跳过重算——重算会掉进兜底分支把“在官网”刷成“在线”，
    //   用户切回来又刷回去 → 状态横跳。（只在获得焦点时校准）
    if (winId === chrome.windows.WINDOW_ID_NONE) return;
    _updateStatusByFocus('focusOn');
});
chrome.tabs.onUpdated.addListener(function(_, info) {
    if (info.url) {
        // 新开了编程猫页面 → 立即按需连接 WS
        if (/codemao\.cn/.test(info.url)) {
            hasCodemaoTab(function(open) { if (open && currentUser && (!ws || ws.readyState !== WebSocket.OPEN)) connectWS(); });
        }
        _updateStatusByFocus('tabUpd');
    }
});
// 标签页/窗口关闭时检查是否还有相关页面，没有则下线并断开 WS（省资源）
chrome.tabs.onRemoved.addListener(function() { checkAndOffline(); });
chrome.windows.onRemoved.addListener(function() { checkAndOffline(); });

function checkAndOffline() {
    // ★ 2026-09-19 常驻在线：关标签页不下线、不断连（状态由「活动标签页」推导逻辑自己处理，
    //   这里再发一次 online 反而会把「创作中」冲掉）
    if (_alwaysOnline) {
        ensureBackgroundLogin(function(ok) { if (ok && (!ws || ws.readyState !== WebSocket.OPEN)) connectWS(); });
        // ★ wr59：任何标签页关闭后立刻重算——关掉的若是最后一个 CodeChat 界面，
        //   当场切成「不在社区」，不用等 25s 轮询
        try { _updateStatusByFocus('tabClosed'); } catch(e) {}
        return;
    }
    chrome.tabs.query({ url: ['https://shequ.codemao.cn/*', 'https://kitten4.codemao.cn/*', 'https://kn.codemao.cn/*', 'https://creation.codemao.cn/*', 'https://create.codemao.cn/*', 'https://www.codemao.cn/*', 'https://shequ.pickcat.com/*', 'https://pickcat.dao3.fun/*', CC_SERVER + '/*'] }, function(tabs) {
        if (!tabs || tabs.length === 0) {
            sendOffline();
            // 没有相关页面了 → 主动断开 WS，避免无谓占用
            if (ws) { try { ws.close(); } catch(e) {} ws = null; }
        }
    });
}

// ★ 2026-09-12：自动修复「扩展重载后已打开页面里的脚本变孤儿」。
//   扩展一重载，老页面里的 content script 就废了（chrome.runtime 全部报错）→ 面板按钮点了没反应、
//   数据全部“加载失败”、状态卡在旧值。这里在 SW 启动时 ping 每个相关标签页，收不到回应就自动刷新它。
//   自带冷却（同一 tab 60 秒内只刷一次）+ 跳过正在加载的页，避免刷新风暴。
function _healOrphanTabs(reason) {
    // ★ 2026-09-17：自愈也不再刷 Kitten4（避免吃掉未保存的编辑内容）；k4 面板失效时用户自己 F5
    var _hosts = ['*://shequ.codemao.cn/*', '*://' + CC_HOST + '/*'];
    // ★ 2026-09-25【全局节流】browser-start / onInstalled / alarm / sw-start 可能并发触发多次 heal，
    //   per-tab 冷却是异步读写的，并发时互相看不到 → 冷却被绕过 → 同一批 tab 被连环 reload
    //   （表现为官网/社区页无限刷新、请求风暴、页面资源耗尽）。加一道全局冷却：180 秒内
    //   只允许一轮 heal。
    try {
        var _nowG = Date.now();
        if (_healOrphanTabs._globalAt && (_nowG - _healOrphanTabs._globalAt) < 180000) return;
        _healOrphanTabs._globalAt = _nowG;
    } catch (e) {}
    try {
        chrome.tabs.query({ url: _hosts }, function(tabs) {
            if (!tabs || !tabs.length) return;
            chrome.storage.local.get(['cm_heal_at'], function(r) {
                var map = (r && r.cm_heal_at) || {};
                var now = Date.now();
                tabs.forEach(function(t) {
                    if (!t || t.id == null) return;
                    if (t.status === 'loading') return;
                    var last = map[String(t.id)] || 0;
                    if (now - last < 60000) return;
                    try {
                        chrome.tabs.sendMessage(t.id, { type: 'cc_ping' }, function(resp) {
                            void chrome.runtime.lastError;
                            if (resp && resp.ok) return;
                            map[String(t.id)] = Date.now();
                            try { chrome.storage.local.set({ cm_heal_at: map }); } catch(e) {}
                            console.warn('[CM-HEAL] 页面脚本已失效，自动刷新 tab ' + t.id + ' (' + reason + ')');
                            try { chrome.tabs.reload(t.id); } catch(e) {}
                        });
                    } catch(e) {}
                });
            });
        });
    } catch(e) {}
}

// ===== 长连接保活：content script 建立 Port 阻止 SW 休眠，SW 休眠会杀掉 WS 连接 =====
chrome.runtime.onConnect.addListener(function(port) {
    if (port.name !== 'cm_keepalive') return;
    console.log('[CM-KA] Port 建立 (ws=' + (ws ? ws.readyState : 'null') + ')');
    // Port 只要保持打开，Chrome 就不会把 SW 置为休眠 → WS 连接稳定
    // 建立连接时顺带检查 WS 是否断开（SW 可能刚被唤醒），断开则立即恢复
    if (currentUser && (!ws || ws.readyState !== WebSocket.OPEN)) {
        connectWS();
    }
    port.onDisconnect.addListener(function() {
        console.warn('[CM-KA] Port 断开 → SW 可能被休眠');
    });
});

// 诊断心跳：每 10 秒打一条状态日志，排查 SW 休眠与 WS 断开的真相
chrome.alarms.create('cm_diag_heartbeat', { periodInMinutes: 0.5 }); // 30 秒，最小值
chrome.alarms.onAlarm.addListener(function(alarm) {
    if (alarm.name === 'cm_diag_heartbeat') {
        var state = ws ? ws.readyState : 'null';
        var stateStr = ['CONNECTING','OPEN','CLOSING','CLOSED'][state] || 'null';
        console.log('[CM-DIAG] ' + new Date().toISOString().slice(11,19) +
            ' ws=' + stateStr + ' user=' + (currentUser ? currentUser.id : 'none') +
            ' code=' + (ws ? (ws.url||'') : ''));
        // ★ 2026-09-12：每 30 秒顺手体检一次“孤儿页面”（有冷却保护），保证页面脚本失效后能自愈
        try { _healOrphanTabs('alarm'); } catch(e) {}
        try { ensureServerSession(false); } catch(e) {}   // ★ 2026-09-16：会话票据自动续签（内部 6 小时节流）
        // ★ 2026-09-12：定期（>45s 才发）向服务端校准一次在线列表：任何端漏收广播/短暂断连后都能自愈
        try {
            if (ws && ws.readyState === WebSocket.OPEN && Date.now() - _lastSyncAt > 45000) {
                _lastSyncAt = Date.now();
                _send({ type: 'sync_online' });
                _slog('send', 'sync_online (45s calib)');
            }
        } catch(e) {}
    }
});

// ===== 官网授权态（用于拒绝“已退出登录”后仍替官网执行动作）=====
// 授权时写 codechat_uid cookie；官网退出登录/撤回授权时清除。这里缓存其状态，供同步判断。
// ★ 2026-09-13：修 “已退出登录仍能关注/生成分享链接”——之前扩展从不校验官网授权态。
var _siteAuthCache = null; // null=未知 / true=已授权 / false=已退出
function _refreshSiteAuth() {
    try {
        chrome.cookies.get({ url: CC_SERVER + '', name: 'codechat_uid' }, function(c) {
            _siteAuthCache = !!(c && c.value);
        });
    } catch(e) { _siteAuthCache = false; }
}
try {
    _refreshSiteAuth();
    chrome.cookies.onChanged.addListener(function(info) {
        if (info && info.cookie && info.cookie.name === 'codechat_uid') _refreshSiteAuth();
    });
} catch(e) {}
// 官网发起的“动作类”请求（会以本人身份写数据）；读取类（作品信息/关注状态等）不拦。
var _SITE_ACTION_TYPES = { user_follow: 1, share_join_generate: 1, share_join_revoke: 1, update_user_doing: 1, recruitment_create: 1, recruitment_join: 1, join_by_code: 1 };
function _fromCodechatSite(sender) {
    try { return !!(sender && sender.url && CC_SITE_RE.test(sender.url)); } catch(e) { return false; }
}

// ★ 2026-11-02 修复：「用 PICKCAT 登录」一直报「未检测到 PICKCAT 登录态」，
//   根因之一是 chrome.cookies.get 带 url 只匹配「该 URL 路径前缀下」的 cookie，
//   pickcat_session 若挂在别的 path（/api、/app…）就永远读不到 → 误判成没登录。
//   这里先用精确 url，再按 domain 全量枚举，最后兜底 .dao3.fun。
function _ccGetPickcatSession(cb) {
    var done = false;
    function fin(v) { if (done) return; done = true; cb(v || ''); }
    var guard = setTimeout(function () { fin(''); }, 4000);
    function ok(v) { clearTimeout(guard); fin(v); }
    /* ★ 2026-12-19：PICKCAT 主域已迁到 shequ.pickcat.com，旧域 pickcat.dao3.fun 仍作兼容。
       两个域都按「精确 URL → 整域枚举」查，不再只认 dao3.fun。这里只用于本地在线状态判断，cookie 值不上传。 */
    try {
        chrome.cookies.get({ url: 'https://shequ.pickcat.com/', name: 'pickcat_session' }, function (ck1) {
            if (!chrome.runtime.lastError && ck1 && ck1.value) return ok(ck1.value);
            var domains = ['shequ.pickcat.com', 'pickcat.com', 'pickcat.dao3.fun', 'dao3.fun'];
            var i = 0;
            function next() {
                if (i >= domains.length) return ok('');
                var dom = domains[i++];
                try {
                    chrome.cookies.getAll({ domain: dom }, function (list) {
                        var hit = (list || []).find(function (c) { return c && c.name === 'pickcat_session' && c.value; });
                        if (hit) return ok(hit.value);
                        next();
                    });
                } catch (e) { next(); }
            }
            next();
        });
    } catch (e) { ok(''); }
}

/* ══════════════════════════════════════════════════════════════════════════
   ★ 2026-11-06 首次安装引导页（/welcome/）后台能力
   - 独立实现，绝不动 GRANT_SITE_AUTO（官网登录依赖它）
   - 双身份扫描：确保两站标签页存在 → 读两侧 cookie → /api/cc/assert/auto
     → 回传「每一侧是否登录」+ 是否匹配成功 + ccUid
   - force：清 5 分钟断言缓存 + reload 两站标签页，否则「重新检测」拿到旧结果
   ══════════════════════════════════════════════════════════════════════════ */
var _OB_THEMES = ['dark-green', 'deep-blue', 'light-blue', 'vibrant-orange', 'girly-pink'];
var _onboardScanCache = { at: 0, payload: null };

function _obReply(sendResponse, payload) { try { sendResponse(payload); } catch (e) {} }

function _obProgress(tabId, reqId, phase, detail) {
    if (tabId == null) return;
    try {
        chrome.tabs.sendMessage(tabId, {
            type: 'CODECHAT_ONBOARD_PROGRESS', reqId: reqId || '', phase: phase, detail: detail || ''
        }, function () { try { void chrome.runtime.lastError; } catch (e) {} });
    } catch (e) {}
}

/* ★ 2026-11-06 用户实拍「我的编程猫登录态一直不显示」根因：
   ① 旧逻辑 `if (!sqCookie)` 只拼接第一个 cookie，acw_tc 之类无关项排前面，真正的登录凭证根本没带上；
   ② 只查 api.codemao.cn 一个域，登录态可能挂在 .codemao.cn 上。
   这里四个域全查、全量拼接，交给服务端去验证；只给引导页用，不动 GRANT_SITE_AUTO。 */
/* ★★★★★ dev354【安全】读取【本地缓存的 pickcat 身份数据】（不含 cookie）。
   由 pickcat 页面内的 content script 本地直连 /api/v1/session 后写入
   （cc_pc_local_identity）。服务端全程不接触 pickcat cookie。 */
function _ccGetLocalPcIdentity(cb) {
    try {
        chrome.storage.local.get(['cc_pc_local_identity'], function (r) {
            var d = (r && r.cc_pc_local_identity);
            if (!d || !d.uuid) { try { cb(null); } catch (e) {} return; }
            /* 超过 1 小时视为过期（用户可能已退出登录） */
            if (Date.now() - (d.at || 0) > 3600000) { try { cb(null); } catch (e2) {} return; }
            try { cb(d); } catch (e3) {}
        });
    } catch (e) { try { cb(null); } catch (e2) {} }
}

/* ★ 2026-12-19 关注状态改为浏览器本地查询：SW 直连 honor 会被 WAF 拦，所以转给编程猫社区页里的 content script（带本地登录态），
   不再把 cookie 交给本站服务器代理。若没有社区页，则后台静默打开一个非活动标签页。 */
function _ccFollowStatusViaTab(tabId, uid, cb, tries) {
    tries = tries || 0;
    try {
        chrome.tabs.sendMessage(tabId, { type: 'cc_follow_status_local', uid: uid }, function (resp) {
            var err = (chrome.runtime && chrome.runtime.lastError) ? chrome.runtime.lastError.message : '';
            if (!err && resp && typeof resp === 'object') { try { cb(resp); } catch (e) {} return; }
            if (tries < 24) { setTimeout(function () { _ccFollowStatusViaTab(tabId, uid, cb, tries + 1); }, 400); return; }
            try { cb({ success: false, msg: '本地查询超时' }); } catch (e2) {}
        });
    } catch (e3) {
        if (tries < 24) { setTimeout(function () { _ccFollowStatusViaTab(tabId, uid, cb, tries + 1); }, 400); return; }
        try { cb({ success: false, msg: '本地查询异常' }); } catch (e4) {}
    }
}
function _ccLocalFollowStatus(uid, cb) {
    var real = String(uid || '').replace(/[^0-9]/g, '');
    if (!real) { try { cb({ success: false, msg: '缺 uid' }); } catch (e) {} return; }
    try {
        chrome.tabs.query({ url: ['https://shequ.codemao.cn/*'] }, function (tabs) {
            var t = tabs && tabs[0];
            if (t && t.id != null) { _ccFollowStatusViaTab(t.id, real, cb, 0); return; }
            try {
                chrome.tabs.create({ url: 'https://shequ.codemao.cn/', active: false }, function (nt) {
                    if (chrome.runtime.lastError || !nt || nt.id == null) { try { cb({ success: false, msg: '请先打开编程猫社区页' }); } catch (e2) {} return; }
                    _ccFollowStatusViaTab(nt.id, real, cb, 0);
                });
            } catch (e3) { try { cb({ success: false, msg: '请先打开编程猫社区页' }); } catch (e4) {} }
        });
    } catch (e) { try { cb({ success: false, msg: '查询失败' }); } catch (e5) {} }
}

function _obGetSqCookie(cb) {
    var domains = ['api.codemao.cn', 'api-creation.codemao.cn', 'codemao.cn', 'shequ.codemao.cn', 'www.codemao.cn'];
    var seen = {}, parts = [], left = domains.length, done = false;
    var guard = setTimeout(function () { finish(); }, 4000);
    function finish() { if (done) return; done = true; clearTimeout(guard); cb(parts.join('; ')); }
    try {
        domains.forEach(function (d) {
            try {
                chrome.cookies.getAll({ domain: d }, function (list) {
                    (list || []).forEach(function (c) {
                        if (!c || !c.name || !c.value) return;
                        if (seen[c.name]) return;
                        seen[c.name] = 1;
                        parts.push(c.name + '=' + c.value);
                    });
                    if (--left <= 0) finish();
                });
            } catch (e) { if (--left <= 0) finish(); }
        });
    } catch (e) { finish(); }
}

function _obEnsureTabs(force, cb) {
    var targets = [
        { key: 'sq', pattern: 'https://shequ.codemao.cn/*', url: 'https://shequ.codemao.cn/' },
        { key: 'pc', pattern: 'https://shequ.pickcat.com/*', url: 'https://shequ.pickcat.com/' }
    ];
    var guard = setTimeout(function () { finish(); }, 2500);
    var done = false;
    function finish() { if (done) return; done = true; clearTimeout(guard); setTimeout(cb, 650); }
    try {
        chrome.tabs.query({ url: targets.map(function (t) { return t.pattern; }) }, function (tabs) {
            var list = tabs || [];
            var left = targets.length;
            targets.forEach(function (t) {
                var host = t.key === 'sq' ? 'shequ.codemao.cn' : 'shequ.pickcat.com';
                var hit = list.find(function (x) { return x && x.url && x.url.indexOf(host) >= 0; });
                if (hit && hit.id != null) {
                    if (force) { try { chrome.tabs.reload(hit.id); } catch (e) {} }
                    if (--left <= 0) finish();
                    return;
                }
                try {
                    chrome.tabs.create({ url: t.url, active: false }, function () {
                        try { void chrome.runtime.lastError; } catch (e) {}
                        if (--left <= 0) finish();
                    });
                } catch (e) { if (--left <= 0) finish(); }
            });
        });
    } catch (e) { finish(); }
}

function _onboardScan(reqId, tabId, force, sendResponse) {
    /* ★ 2026-12-19 全面挑战码：这里只做「状态检测」，不再调用 assert/auto、不上传任何 cookie。
       身份来源：① 本地 _fetchCurrentUser（浏览器直连编程猫官方接口）
                ② 本地 pc_identity（pickcat 页面内直连写入）
                ③ /cc/me（已有有效 token 时返回 ccUid / providers）
       首次登录 / 换账号 / 无 token → ccUid 为空，页面提示用户点「开始匹配」走挑战码 + 人机验证。 */
    var replied = false;
    function reply(p) { if (replied) return; replied = true; _obReply(sendResponse, p); }
    function fail(reason, msg, hasSq, hasPc) {
        reply({
            ok: false, phase: 'error', reason: reason, msg: msg,
            shequ: { loggedIn: !!hasSq }, pickcat: { loggedIn: !!hasPc }, matched: false, ccUid: ''
        });
    }
    if (_onboardScanCache.payload && (Date.now() - _onboardScanCache.at) < 1500) return reply(_onboardScanCache.payload);
    _onboardScanCache.at = Date.now();
    _onboardScanCache.payload = null;

    _obProgress(tabId, reqId, 'opening', '正在核对登录状态');
    function readPcIdentity(cb) {
        try {
            chrome.storage.local.get(['pc_identity', 'cc_pc_local_identity'], function (r) {
                var pi = r && r.pc_identity;
                var idn = (pi && pi.identity) || (r && r.cc_pc_local_identity) || null;
                if (idn && idn.uuid) return cb(idn);
                try { if (_ccMe && _ccMe.identity && _ccMe.identity.uuid) return cb(_ccMe.identity); } catch (e) {}
                cb(null);
            });
        } catch (e) { cb(null); }
    }
    Promise.all([
        new Promise(function (res) { try { _fetchCurrentUser().then(function (u) { res(u || null); }).catch(function () { res(null); }); } catch (e) { res(null); } }),
        new Promise(function (res) { readPcIdentity(res); }),
        fetch(CC_API + '/cc/me', { credentials: 'include', headers: { 'X-CC-Build': _CC_BUILD } })
            .then(function (r) { return r.ok ? r.json().catch(function () { return null; }) : null; })
            .catch(function () { return null; })
    ]).then(function (arr) {
        var localSq = arr[0], pcIdent = arr[1], me = arr[2];
        var sqLive = !!(localSq && localSq.id);
        var pcLive = !!(pcIdent && pcIdent.uuid);
        var pv = (me && me.providers) || {};
        var sqP = pv.shequ || null, pcP = pv.pickcat || null;
        if (sqP && sqP.uid) sqLive = true;
        if (pcP && pcP.uuid) pcLive = true;
        var ccUid = (me && me.ccUid) ? String(me.ccUid) : '';
        var bothBound = !!(sqP && pcP);
        var out = {
            ok: true,
            phase: bothBound ? 'matched' : ((sqLive || pcLive) ? 'partial' : 'none'),
            shequ: {
                loggedIn: sqLive,
                nickname: (localSq && localSq.nickname) || (sqP && sqP.nickname) || '',
                avatar: (localSq && (localSq.avatar || localSq.avatar_url)) || (sqP && sqP.avatar) || '',
                uid: (localSq && localSq.id) || (sqP && sqP.uid) || ''
            },
            pickcat: {
                loggedIn: pcLive,
                nickname: (pcIdent && pcIdent.username) || (pcP && pcP.nickname) || '',
                avatar: (pcIdent && pcIdent.avatar) || (pcP && pcP.avatar) || '',
                uuid: (pcIdent && pcIdent.uuid) || (pcP && pcP.uuid) || ''
            },
            matched: bothBound,
            ccUid: ccUid,
            hasToken: !!ccUid,
            reason: ccUid ? (bothBound ? '' : 'not-merged') : 'need_challenge_login',
            msg: ccUid ? '' : '还没完成 CodeChat 登录：点「开始匹配」做一次挑战码 + 人机验证'
        };
        if (ccUid) {
            _ccMe = { ccUid: ccUid, providers: me.providers, caps: me.caps };
            try {
                chrome.storage.local.get(['pc_identity'], function (rr) {
                    var _prev = (rr && rr.pc_identity) || {};
                    var _idn = _prev.identity || (pcIdent ? {
                        uuid: pcIdent.uuid, username: pcIdent.username, avatar: pcIdent.avatar,
                        level: pcIdent.level, sourceUserId: pcIdent.sourceUserId
                    } : null);
                    var _obj = { ccUid: ccUid, identity: _idn, providers: me.providers, caps: me.caps, fetchedAt: Date.now() };
                    if (_prev.showLink != null) _obj.showLink = _prev.showLink;
                    if (_prev.shequBound != null) _obj.shequBound = _prev.shequBound;
                    chrome.storage.local.set({ pc_identity: _obj }, function () {});
                });
            } catch (e) {}
        }
        _onboardScanCache.payload = out;
        reply(out);
    }).catch(function (e) {
        fail('network', '连不上 CodeChat 服务器：' + (e && e.message ? e.message : '网络错误'), false, false);
    });
}

function _obGetSettings(sendResponse) {
    try {
        chrome.storage.local.get(['cm_theme', 'cm_custom_bg', 'cm_custom_bg_opacity', 'cm_custom_bg_brightness', 'cm_always_online'], function (r) {
            r = r || {};
            _obReply(sendResponse, {
                ok: true, theme: r.cm_theme || 'dark-green', dataUrl: r.cm_custom_bg || '',
                opacity: (r.cm_custom_bg_opacity != null) ? Number(r.cm_custom_bg_opacity) : 70,
                brightness: (r.cm_custom_bg_brightness != null) ? Number(r.cm_custom_bg_brightness) : 100,
                /* 2026-11-07 引导页第 2 步：后台保持连接（true = 关掉页面也维持消息通道） */
                keepAlive: !(r.cm_always_online === false)
            });
        });
    } catch (e) { _obReply(sendResponse, { ok: false, msg: String(e && e.message || e) }); }
}

/* 2026-11-07 引导页第 2 步：开关「后台保持连接」
   语义：只控制 WS 是否在无页面时维持，不影响在线状态推导（那是 _updateStatusByFocus 的职责）。 */
function _obSetKeepAlive(msg, sendResponse) {
    var want = msg.keepAlive !== false;
    var done = false;
    function fin(r) { if (done) return; done = true; _obReply(sendResponse, r); }
    setTimeout(function () { fin({ ok: false, msg: '扩展存储写入超时' }); }, 2000);
    try {
        chrome.storage.local.set({ cm_always_online: want }, function () {
            try {
                _alwaysOnline = want;
                if (want) ensureBackgroundLogin(function (ok) { if (ok && (!ws || ws.readyState !== WebSocket.OPEN)) connectWS(); });
                else checkAndOffline();
            } catch (e) {}
            fin({ ok: true, keepAlive: want });
        });
    } catch (e) { fin({ ok: false, msg: String(e && e.message || e) }); }
}

function _obSetTheme(msg, sendResponse) {
    var t = String(msg.theme || '');
    if (_OB_THEMES.indexOf(t) < 0) return _obReply(sendResponse, { ok: false, msg: '未知主题配色' });
    var done = false;
    function fin(r) { if (done) return; done = true; _obReply(sendResponse, r); }
    setTimeout(function () { fin({ ok: false, msg: '扩展存储写入超时' }); }, 2000);
    try { chrome.storage.local.set({ cm_theme: t }, function () { fin({ ok: true, theme: t }); }); }
    catch (e) { fin({ ok: false, msg: String(e && e.message || e) }); }
}

function _obSetBg(msg, sendResponse) {
    var url = String(msg.dataUrl || '');
    if (url && !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(url)) {
        return _obReply(sendResponse, { ok: false, msg: '只接受 png / jpg / webp 图片' });
    }
    if (url.length > 2200000) return _obReply(sendResponse, { ok: false, msg: '图片太大，请换一张小一点的' });
    var o = Number(msg.opacity), b = Number(msg.brightness);
    o = isFinite(o) ? Math.max(20, Math.min(100, o)) : 70;
    b = isFinite(b) ? Math.max(40, Math.min(140, b)) : 100;
    var done = false;
    function fin(r) { if (done) return; done = true; _obReply(sendResponse, r); }
    setTimeout(function () { fin({ ok: false, msg: '扩展存储写入超时' }); }, 2500);
    try {
        if (!url) {
            chrome.storage.local.remove(['cm_custom_bg', 'cm_custom_bg_opacity', 'cm_custom_bg_brightness'],
                function () { fin({ ok: true, cleared: true }); });
        } else {
            chrome.storage.local.set({ cm_custom_bg: url, cm_custom_bg_opacity: o, cm_custom_bg_brightness: b },
                function () { fin({ ok: true }); });
        }
    } catch (e) { fin({ ok: false, msg: String(e && e.message || e) }); }
}

chrome.runtime.onMessage.addListener(function(msg, sender, sendResponse) {
    // ★ 2026-09-13：官网已退出登录/未授权 → 拒绝替其执行动作
    if (msg && msg.type && _SITE_ACTION_TYPES[msg.type] && _fromCodechatSite(sender) && _siteAuthCache === false) {
        try { sendResponse({ success: false, msg: '你已退出登录，请重新登录后再操作' }); } catch(e) {}
        return true;
    }
    // ★ content script 心跳（2026-09-12）：每次脚本加载都登记一次，relay 只挑“确实活着”的标签页。
    //   解决：扩展重载后，老标签页里的脚本成孤儿（收不到消息也回不了话），relay 却还把消息发给它 → “插件无响应”。
    //   SW 内存一清空（重载扩展 → SW 重启），心跳表就空了 → 老标签页自动不被选中。
    if (msg && msg.type === 'content_ready') {
        try { if (sender && sender.tab && sender.tab.id != null) _liveContentTabs[sender.tab.id] = Date.now(); } catch(e) {}
        try { sendResponse({ ok: true }); } catch(e) {}
        return true;
    }
    // ★ 2026-09-13 诊断日志：内容脚本/面板写入 & 读取（统一由 bg 收集，单写者避免存储竞争）
    if (msg && msg.type === 'cc_log') {
        try {
            /* ★★★★★ dev316 修「ccdiag 日志刷屏」：
               render（每次列表重绘）/ wsdot（每次 WS 状态翻转）/ report（每次状态上报）
               都是无诊断价值的高频噪声 —— 5 秒内同事件同类内容只记 1 条，
               其余丢弃（diag 价值 ≈ 0，但每条都要过一次消息通道 + 触发 storage 写）。 */
            var _lgKey = String(msg.e || '') + '|' + String(msg.d == null ? '' : msg.d).slice(0, 40);
            var _now = Date.now();
            if (_ccLogThrottle[_lgKey] && _now - _ccLogThrottle[_lgKey] < 5000) {
                try { sendResponse({ ok: true, dropped: true }); } catch(e0) {}
                return true;
            }
            _ccLogThrottle[_lgKey] = _now;
            _CC_LOGBUF.push({ t: msg.t || _now, s: msg.s || 'tab', e: String(msg.e || ''), d: String(msg.d == null ? '' : msg.d).slice(0, 240) });
            if (_CC_LOGBUF.length > 1000) _CC_LOGBUF.splice(0, _CC_LOGBUF.length - 1000);
            if (!_ccLogDirty) {
                _ccLogDirty = true;
                setTimeout(function() { _ccLogDirty = false; try { chrome.storage.local.set({ cc_dbg_log: _CC_LOGBUF }); } catch(e) {} }, 1200);
            }
        } catch(e) {}
        try { sendResponse({ ok: true }); } catch(e) {}
        return true;
    }
    if (msg && msg.type === 'cc_get_log') {
        try {
            if (!ws || ws.readyState !== WebSocket.OPEN) { if (currentUser) _scheduleReconnect(true); }
            var _wsSt = (!ws) ? 'none' : (ws.readyState === WebSocket.OPEN ? 'connected' : (ws.readyState === WebSocket.CONNECTING ? 'connecting' : 'disconnected'));
            sendResponse({ build: _CC_BUILD, sid: _ccLogSid, ws: _wsSt, now: Date.now(), entries: _CC_LOGBUF.slice(-600) });
        } catch(e) {}
        return true;
    }
    if (msg && msg.type === 'cc_clear_log') {
        try { _CC_LOGBUF = []; _lastLogOnlineSig = ''; _lastStateLogKey = ''; chrome.storage.local.set({ cc_dbg_log: [] }); sendResponse({ ok: true }); } catch(e) {}
        return true;
    }
    // ★ 2026-09-23：代取样式表文本（跨源 CSS 在内容脚本里读不到 cssRules）。
    //   积木消息走「保留 class + 带编程猫 CSS 规则」的方案，而 Kitten 的样式打包在 creation.codemao.cn 上（跨源）。
    if (msg && msg.type === 'fetch_css') {
        try {
            var _u = String(msg.url || '');
            if (!/^https:\/\/(kitten4|kn|create|creation|cdn-community)\.codemao\.cn\//.test(_u)) {
                try { sendResponse({ ok: false, error: 'host_not_allowed' }); } catch(e) {}
                return true;
            }
            if (_cssCache[_u]) { try { sendResponse({ ok: true, text: _cssCache[_u] }); } catch(e) {} return true; }
            fetch(_u, { credentials: 'omit' })
                .then(function (r) { return r.ok ? r.text() : null; })
                .then(function (t) {
                    if (typeof t !== 'string') { try { sendResponse({ ok: false, error: 'http_error' }); } catch(e) {} return; }
                    if (t.length > 2000000) { try { sendResponse({ ok: false, error: 'too_big' }); } catch(e) {} return; }
                    _cssCache[_u] = t;   // 内存缓存（SW 重启即失效）
                    try { sendResponse({ ok: true, text: t }); } catch(e) {}
                })
                .catch(function () { try { sendResponse({ ok: false, error: 'network' }); } catch(e) {} });
        } catch (e) { try { sendResponse({ ok: false, error: String((e && e.message) || e) }); } catch(e2) {} }
        return true;
    }
    // ★ 2026-09-23 已废弃：captureVisibleTab 方案（需要 <all_urls>/activeTab 权限，用户不要）。
    //   改为「取积木 DOM + 内联计算样式」在聊天里用普通 HTML 渲染，无需任何新权限。
    //   这里保留消息名占位，前端下次发的不会再是这个。
    if (msg.type === 'user_login') {
        /* ★★ 2026-11-07 修「从未登录变成登录后必须刷新网页才能发消息」：
           退登标记只在 cookie 变化时解除，而用户重新登录时 cookie 可能已存在/事件未触发
           → 标记永远在 → 从不上报在线 → 发消息被拒。登录事件就是最强证据，直接解除。 */
        _ccSetSqLoggedOut(false);
        _ccMarkSqVerified();
        /* ★★ 2026-11-08：告诉服务端「用户已重新登录」→ 解除服务端连接级退登标记。
           不发这条信号的话，服务端会以为你仍未登录（WS 连接没断）→ 登录后仍发不出消息。 */
        try {
            if (ws && ws.readyState === WebSocket.OPEN) _send({ type: 'cc_sq_relogin', probeState: 'ok' });
            else _ccReloginPending = true;
        } catch (e) { _ccReloginPending = true; }
        currentUser = msg.user;
        /* ★ 2026-11-07：记录身份来源，供 sendOnline 决定 sqAlive（pickcat 页不再谎报 shequ 在线） */
        try { currentUser.__via = msg.via || 'shequ'; } catch (e) {}
        saveUserToStorage();
        /* ★★★ 2026-11-21 修「换 shequ 账号直接变成单一身份新用户」：
           用户场景——shequ 从 A 换到 B，pickcat 不变，期望 ccUid 不变（pickcat 优先）。
           旧逻辑只在本 SW 启动/扩展安装时跑一次 autoCheckDualIdentity()，
           换账号发生在会话中途 → shequ 页 checkLogin 只注册 sq:B，服务端
           _ccGetOrCreate('sq:B') 直接开新号，从不把 pickcat 一起断言合并
           ⇒ B 变成 only-shequ 的新 ccUid，丢失原 pickcat 绑定。
           修：本条 user_login 带【最新 uid】，若相对上次【变了】且是 shequ 来源，
           立刻触发双身份断言（读两侧 cookie → /api/cc/assert/auto →
           pickcat 在册优先继承 ccUid，sq 新号只被绑定）。
           节流：变了也 20 秒最多一次（防刷 60/10min 限流）。 */
        try {
            var _dualUid = (msg.user && msg.user.id) ? String(msg.user.id) : '';
            var _dualVia = msg.via || 'shequ';
            if (_dualUid && _dualVia !== 'pickcat' && _dualUid !== _ccLastSqUidForDual) {
                var _dualNow = Date.now();
                if (!_ccLastDualAt || (_dualNow - _ccLastDualAt) > 20000) {
                    _ccLastSqUidForDual = _dualUid;
                    _ccLastDualAt = _dualNow;
                    setTimeout(function () { try { autoCheckDualIdentity(); } catch (eAD) {} }, 400);
                }
            }
        } catch (eD) {}
        syncUserCookieToSite();
        ensureServerSession(false);   // ★ 2026-09-16：登录时顺带续期签名会话
        _restoreSendQueue().then(function() {
            connectWS();
            /* ★ 2026-11-07 登录瞬间就把在线状态推上去（不等 25s 轮询），
               否则服务端 presence 还是 false → 刚登录发消息仍被拒。 */
            try { _updateStatusByFocus('login'); } catch (e) {}
        });
        try { sendResponse({ success: true }); } catch(e) {}
        return;
    }
    if (msg.type === 'cc_sq_probe_state') {
        /* ★★★ 2026-11-08：页面侧实测结果（最权威）。
           ok → 记住并解除退登标记（用户真的登录了）并向服务端报告；
           nologin → 记住并置退登标记 + 向服务端报告。 */
        var _ps = String(msg.state || 'net');
        _ccProbeState = _ps;
        if (_ps === 'ok') {
            var _wasOut2 = _ccSqLoggedOut;
            _ccSetSqLoggedOut(false);
            _ccMarkSqVerified();
            if (_wasOut2) {
                try { if (ws && ws.readyState === WebSocket.OPEN) _send({ type: 'cc_sq_relogin', probeState: 'ok' }); else _ccReloginPending = true; } catch (e) { _ccReloginPending = true; }
            }
        } else if (_ps === 'nologin') {
            if (!_ccSqLoggedOut) {
                _ccSetSqLoggedOut(true);
                try { if (ws && ws.readyState === WebSocket.OPEN) _send({ type: 'cc_sq_logout', probeState: 'nologin' }); } catch (e) {}
            }
        }
        try { sendResponse({ ok: true }); } catch (e) {}
        return;
    }
    if (msg.type === 'cc_sq_verified') {
        /* ★★★ 2026-11-08：页面侧实测登录有效 = 最权威的「我在线」证据。
           解除退登标记并向服务端报告重新登录（否则服务端的账号级标记永远解不开）。 */
        var _wasOut = _ccSqLoggedOut;
        _ccSetSqLoggedOut(false);
        _ccMarkSqVerified();
        if (_wasOut) {
            /* ★ 2026-11-08：页面侧实测登录成功 → 最权威的「我在线」证据 → 带 probeState=ok 解除退登标记 */
            try {
                if (ws && ws.readyState === WebSocket.OPEN) _send({ type: 'cc_sq_relogin', probeState: 'ok' });
                else _ccReloginPending = true;
            } catch (e) { _ccReloginPending = true; }
        }
        try { sendResponse({ ok: true }); } catch (e) {}
        return;
    }
    if (msg.type === 'check_login') {
        /* ★★ 2026-11-07 根治「无论登不登都能发」：三态化。
           旧逻辑把「明确未登录」也归进缓存兜底 → 页面永远收到 success:true
           → 从不走退登流程、不上报 cc_sq_logout → 服务端以为还在线。
           ok=正常；nologin=明确未登录（不兜底，立即降级）；net=未知（保留兜底防按钮消失）。 */
        _ccProbeSq(function (probe) {
            if (probe.state === 'ok' && probe.user) {
                /* ★★★ 2026-11-08：SW 探测不得撤销退登标记（社区 UI 退登后 API 仍有效）。
                   只有页面侧的真实登录信号（user_login / cc_sq_verified）才能解除。
                   此处保留连接与身份刷新，但不动退登标记。 */
                _ccMarkSqVerified();
                currentUser = probe.user;
                saveUserToStorage();
                ensureServerSession(false);
                connectWS();
                try { sendResponse({ success: true, user: currentUser }); } catch(e) {}
                return;
            }
            if (probe.state === 'nologin') {
                _ccSetSqLoggedOut(true);
                try { if (ws && ws.readyState === WebSocket.OPEN) _send({ type: 'cc_sq_logout' }); } catch(e) {}
                try { sendResponse({ success: false, loggedOut: true }); } catch(e) {}
                return;
            }
            /* net：保留 2026-10-20 的缓存兜底（防「登录抽风/按钮消失」回归） */
            var _afterCache = function(cached) {
                if (cached && cached.id) {
                    currentUser = cached;
                    saveUserToStorage();
                    try { sendResponse({ success: true, user: currentUser, cached: true }); } catch(e) {}
                } else {
                    try { sendResponse({ success: false }); } catch(e) {}
                }
            };
            if (currentUser && currentUser.id) { _afterCache(currentUser); return; }
            restoreUserFromStorage().then(_afterCache).catch(function() { _afterCache(null); });
        });
        return true;
    }
    if (msg.type === 'check_version') {
        try { sendResponse({ currentVersion: EXT_VERSION }); } catch(e) {}
        checkVersion();
        return;
    }
    /* ★ dev366：设置页「立即检查更新」——同步回报每个源的结果，便于排查 */
    if (msg.type === 'check_version_now') {
        _ccCheckVersionNow(function (r) { try { sendResponse(r || {}); } catch(e) {} });
        return true;
    }
    if (msg.type === 'show_notification') {
        // content.js 请求弹出系统级浏览器通知（去重逻辑在 _fireNotify 内统一处理）
        _fireNotify(msg.id || ('cm-notify-' + Date.now()), msg.title, msg.message, msg.requireInteraction, msg.durationMs);
        try { sendResponse({ ok: true }); } catch(e) {}
        return;
    }
    // ★ 2026-09-21：页面拿到一条站内通知 → 交给 background 发（按类型带按钮）
    if (msg.type === 'notify_notification' && msg.n) {
        _bgFireNotifFor(msg.n);
        try { sendResponse({ ok: true }); } catch(e) {}
        return;
    }
    if (msg.type === 'get_ws_status') {
        // 前端页面加载时主动查询当前连接状态
        var st = (ws && ws.readyState === WebSocket.OPEN) ? 'connected'
               : (ws && ws.readyState === WebSocket.CONNECTING) ? 'connecting' : 'disconnected';
        // 若已登录但未连接，顺便触发一次重连
        if (currentUser && st === 'disconnected') _scheduleReconnect(true);
        try { sendResponse({ status: st }); } catch(e) {}
        return;
    }
    if (msg.type === 'logout') {
        sendOffline();
        currentUser = null;
        clearUserFromStorage();
        clearUserCookieOnSite();
        _notifySiteLogout();
        setTimeout(function() {
            if (ws) { try { ws.close(); } catch(e) {} ws = null; }
        }, 500);
        try { sendResponse({ success: true }); } catch(e) {}
    }
    /* ★ 2026-11-03 用户要求：「在官网登录不需要再选择身份了。只有点击登录，自动使用身份。」
       ⇒ 官网只发这一个请求，扩展自动检测两个站点的登录态并断言（服务器合并到同一 ccUid）。
       有 pickcat 就用 pickcat，没有就用编程猫，两个都有就合并成双身份。 */
    if (msg.type === 'GRANT_SITE_AUTO') {
        /* ★ 2026-12-19 全面挑战码：官网登录不再走 assert/auto、不上传 cookie。
           已有有效会话（/cc/me 有 ccUid）→ 直接放行；没有 → 告诉页面去做挑战码 + 人机验证。 */
        fetch(CC_API + '/cc/me', { credentials: 'include', headers: { 'X-CC-Build': _CC_BUILD } })
            .then(function (r) { return r.ok ? r.json().catch(function () { return null; }) : null; })
            .then(function (d) {
                if (d && d.ccUid) {
                    _ccMe = { ccUid: d.ccUid, providers: d.providers, caps: d.caps };
                    try { sendResponse({ ok: true, loggedIn: true, ccUid: String(d.ccUid), providers: d.providers, caps: d.caps, needChallengeLogin: false }); } catch (e) {}
                } else {
                    try { sendResponse({ ok: true, loggedIn: false, reason: 'need_challenge_login', msg: '还没有完成 CodeChat 登录：请先到引导页完成人机验证 + 挑战码登录。' }); } catch (e) {}
                }
            }).catch(function () {
                try { sendResponse({ ok: true, loggedIn: false, reason: 'network', msg: '连不上 CodeChat 服务器，请检查网络。' }); } catch (e) {}
            });
        return true;
    }
    if (msg.type === 'GRANT_SITE_SYNC') {
        try { chrome.storage.local.set({ codechat_site_sync: true }); } catch(e){}
        // 实时确认编程猫当前登录态（不用 currentUser 缓存，避免退登后仍登旧号）
        _fetchCurrentUser().then(function(user) {
            if (user && user.id) {
                try {
                    chrome.cookies.set({
                        url: CC_SERVER + '', name: 'codechat_uid', value: String(user.id),
                        path: '/', secure: true, sameSite: 'no_restriction',
                        expirationDate: Math.floor(Date.now() / 1000) + 86400 * 30
                    }, function() { try { sendResponse({ ok: true, loggedIn: true }); } catch(e){} });
                } catch(e) { try { sendResponse({ ok: true, loggedIn: false }); } catch(e2){} }
            } else {
                clearUserCookieOnSite(); // 编程猫未登录 → 清 cookie，防空窗
                try { sendResponse({ ok: true, loggedIn: false }); } catch(e){}
            }
        });
        return true;
    }
    if (msg.type === 'REVOKE_SITE_SYNC') {
        try { chrome.storage.local.remove('codechat_site_sync'); } catch(e){}
        clearUserCookieOnSite();
        try { sendResponse({ ok: true }); } catch(e){}
        return;
    }
    // ★ 2026-11-01 CC 层 v3：官网「用 PICKCAT 登录」——读 pickcat_session → 服务器断言
    //   → 自动写 codechat_token（Set-Cookie）+ 本地补 codechat_uid（ccUid）→ 官网 SPA 完成登录
    if (msg.type === 'GRANT_SITE_SYNC_PICKCAT') {
        /* ★ 2026-12-19 全面挑战码：pickcat 断言已废除（不再读 cookie、不再用 assert）。
           已有会话 → /cc/me 直接放行；没有 → 要求走引导页挑战码（改签名证明）。 */
        fetch(CC_API + '/cc/me', { credentials: 'include', headers: { 'X-CC-Build': _CC_BUILD } })
            .then(function (r) { return r.ok ? r.json().catch(function () { return null; }) : null; })
            .then(function (d) {
                if (d && d.ccUid && d.providers && d.providers.pickcat) {
                    try { sendResponse({ ok: true, loggedIn: true, ccUid: String(d.ccUid), via: 'pickcat', identity: d.providers.pickcat }); } catch (e) {}
                } else {
                    try { sendResponse({ ok: true, loggedIn: false, reason: 'need_challenge_login', msg: '请在引导页完成挑战码 + 人机验证登录（用 PICKCAT 签名证明）。' }); } catch (e) {}
                }
            }).catch(function () {
                try { sendResponse({ ok: true, loggedIn: false, reason: 'network', msg: '连不上 CodeChat 服务器，请检查网络。' }); } catch (e) {}
            });
        return true;
    }
    if (msg.type === 'user_offline') {
        sendOffline();
        /* ★ 2026-11-05 用户要求（「我退出了编程猫社区，还能发消息！？还显示我的双重身份！
           ？？！还能在官网用 shequ only 功能？！」）：
           立刻告诉服务端「编程猫登录态已失效」，服务端据此把能力降级为「仅 pickcat」，
           官网 shequ 专属写接口 + WS 发消息同时被拦。 */
        _ccSetSqLoggedOut(true);   /* ★★ 2026-11-07 页面侧退登同样作废全部证据，防心跷刷活 */
        try { _send({ type: 'cc_sq_logout' }); } catch (e) {}
        /* ★ 2026-11-04 修复（用户实拍「退出编程猫后还能发消息 / 登录后被自动退出」）：
           旧逻辑：编程猫一失效就清空**全部** CodeChat 身份（storage + 官网 cookie + 通知撤回授权），
           于是 pickcat 身份被一起炸掉；反过来，只要本地缓存还在，shequ 功能又能继续用。
           正解：编程猫退登只清编程猫侧 currentUser；
                 若 pickcat 断言仍在有效期 → 保留 cc 会话（pickcat 身份继续可用），
                 只有两个身份都没了才真正清全局。 */
        currentUser = null;
        var _pcAlive = false;
        try { _pcAlive = !!_ccPAssert; } catch (e) {}
        try { _ccCheckPcLogin(); } catch (e) {}   // ★ 2026-11-05：顺带校准 pickcat 登录态
        (function () {
            function _finish(keepCc) {
                if (!keepCc) {
                    clearUserFromStorage();
                    clearUserCookieOnSite();
                    _notifySiteLogout();
                    try { chrome.storage.local.remove(['cc_passert', 'pc_identity']); } catch (e) {}
                    setTimeout(function () { if (ws) { try { ws.close(); } catch (e) {} ws = null; } }, 500);
                } else {
                    // 保留 cc 会话：只把编程猫侧状态摘掉，WS 继续以 pickcat 身份在线
                    try { chrome.storage.local.remove(['cm_user']); } catch (e) {}
                    try { _ccMe = null; } catch (e2) {}
                }
            }
            if (!_pcAlive) return _finish(false);
            // 断言令牌可能已过期：向服务器确认一次再决定
            try {
                fetch(CC_API + '/cc/me', { credentials: 'include' })
                    .then(function (r) { return r.ok ? r.json() : null; })
                    .then(function (d) { _finish(!!(d && d.success && d.providers && d.providers.pickcat)); })
                    .catch(function () { _finish(false); });
            } catch (e) { _finish(false); }
        })();
    }
    // ★ 2026-09-20：K4 页面生命周期 → 加入/离开
    //   打开作品 K4 页面 = 加入（走 set_status → k4_join）；关掉该标签页 = 离开（这里发 k4_leave）。
    //   刷新页面不会移除标签页，所以刷新不会记离开，也不会重复记加入。
    if (!globalThis.__ccK4TabWatch) {
        globalThis.__ccK4TabWatch = true;
        try {
            chrome.tabs.onRemoved.addListener(function (tabId) {
                try {
                    var pid = _k4TabMap[String(tabId)];
                    if (!pid) return;
                    delete _k4TabMap[String(tabId)];
                    var stillOpen = Object.keys(_k4TabMap).some(function (k) { return _k4TabMap[k] === pid; });
                    if (stillOpen) return;
                    _send({ type: 'k4_leave', projectId: pid });
                    _k4Projects = _k4Projects.filter(function (p) { return p !== pid; });
                    _slog && _slog('k4leave', 'tab closed -> ' + pid);
                } catch (e) {}
            });
            // 同一标签页跳去别的网址（离开作品页）也算离开
            chrome.tabs.onUpdated.addListener(function (tabId, info) {
                try {
                    if (!info || !info.url) return;
                    var pid = _k4TabMap[String(tabId)];
                    if (!pid) return;
                    var isK4 = /kitten4\.codemao\.cn|kn\.codemao\.cn/.test(info.url);
                    if (isK4) return;
                    delete _k4TabMap[String(tabId)];
                    var stillOpen = Object.keys(_k4TabMap).some(function (k) { return _k4TabMap[k] === pid; });
                    if (stillOpen) return;
                    _send({ type: 'k4_leave', projectId: pid });
                    _k4Projects = _k4Projects.filter(function (p) { return p !== pid; });
                } catch (e) {}
            });
        } catch (e) {}
    }
    if (msg.type === 'cc_open_myb') {
        openMybPanel(msg.view);
        try { sendResponse({ ok: true }); } catch (e) { }
        return true;
    }
    if (msg.type === 'tab_closed') {
        checkAndOffline();
    }
    if (msg.type === 'msg_reaction') {
        /* ══════════════════════════════════════════════════════════
         * ★ 2026-12-26 表情互动转发（此前这里是空的 —— content.js 一直在发
         *   chrome.runtime.sendMessage({type:'msg_reaction'})，但 background
         *   没有任何分支接收，消息到这就断了，后端一行都收不到。
         *   这就是「表情互动纯前端显示」的直接原因：界面靠乐观更新亮起来，
         *   刷新就没了，别人也永远看不到。
         *
         * 需要补齐服务端定位消息所必需的两个字段：
         *   scope=dm  需要 projectId + peerId（content.js 没带）
         *   scope=k4  需要 projectId
         *   scope=chat 不需要
         * ══════════════════════════════════════════════════════════ */
        var _rxScope = String(msg.scope || 'chat');
        var _rxPayload = {
            type: 'msg_reaction',
            scope: _rxScope,
            messageId: String(msg.messageId || ''),
            emoji: String(msg.emoji || ''),
            action: (msg.action === 'remove') ? 'remove' : 'add'
        };
        if (msg.projectId) _rxPayload.projectId = String(msg.projectId);
        if (msg.peerId) _rxPayload.peerId = String(msg.peerId);
        if (msg.convKey) _rxPayload.convKey = String(msg.convKey);

        function _sendRx() {
            /* 未连接就明确回失败 —— 让 content.js 立刻回滚乐观更新，
               而不是让界面停在一个假的「已点上」状态。 */
            if (!(ws && ws.readyState === WebSocket.OPEN)) {
                try { sendResponse({ success: false, msg: '未连接到服务器' }); } catch (e) {}
                return;
            }
            _send(_rxPayload);
            try { sendResponse({ success: true }); } catch (e) {}
        }

        if (_rxScope === 'chat') { _sendRx(); return true; }

        /* dm / k4 都要 projectId。content.js 不带，就从「用户当前所在的
           kitten4 页面」推导：协作聊天与协作私聊都只在那类页面里发生。
           推导不到也不用硬卡 —— 服务端对 dm 有一条 fallback：
           按 convKey 含本人 + 消息 id 回查会话文件。 */
        if (_rxPayload.projectId) { _sendRx(); return true; }
        try {
            _openK4Tabs(function (ids) {
                var pid = (Array.isArray(ids) && ids.length) ? String(ids[0]) : '';
                if (pid) _rxPayload.projectId = pid;
                _sendRx();
            });
        } catch (e) { _sendRx(); }
        return true;
    }
    if (msg.type === 'send_chat') {
        /* ★★★ dev326：面板侧积木改为 JSON 字符串传入（blockJson）——
           避免嵌套大对象在扩展消息通道里序列化失败（失败时客户端只会看到
           一句无信息的「发送失败」）。这里解析失败也回明确原因，不再静默。 */
        var _blk = msg.block || null;
        if (msg.blockJson) {
            try { _blk = JSON.parse(msg.blockJson); }
            catch (eBJ) { try { sendResponse({ success: false, msg: '积木数据解析失败' }); } catch (eR) {} return true; }
        }
        var payload = { type: 'chat_message', text: msg.text || '', image: msg.image || '', quote: msg.quote || null, block: _blk };
        /* ★ 2026-12-19：随消息带上发送者头像。
           背景：senderAvatar 由服务端从 users.json 查，但账号被删除后查不到 →
           PICKCAT 消息气泡旁显示默认占位（用户投诉头像不显示）。
           客户端最清楚自己当前身份（PICKCAT 页用 PICKCAT 头像、社区页用社区头像），
           这里直接带上，服务端优先用它，查不到时也能正常显示。 */
        try {
            if (msg.senderAvatar) payload.senderAvatar = String(msg.senderAvatar);
            else if (currentUser && currentUser.avatar) payload.senderAvatar = String(currentUser.avatar);
            else if (_ccMe && (_ccMe.avatar || (_ccMe.identity && _ccMe.identity.avatar))) payload.senderAvatar = String(_ccMe.avatar || _ccMe.identity.avatar);
            else if (_ccMe && _ccMe.providers && _ccMe.providers.pickcat && _ccMe.providers.pickcat.avatar) payload.senderAvatar = String(_ccMe.providers.pickcat.avatar);
        } catch (eAv) {}
        /* ★ 多图透传（服务端会清洗：≤9 张、仅 http(s)） */
        if (Array.isArray(msg.images) && msg.images.length) payload.images = msg.images.slice(0, 9);
        /* ★ 2026-12-26 文件附件：只透传服务端附件 id，其余字段由服务端权威记录覆盖；
           同时透传 clientMessageId 供服务端幂等去重与 ack 对账。 */
        if (msg.file && msg.file.id) payload.file = { id: String(msg.file.id) };
        if (msg.clientMessageId) payload.clientMessageId = String(msg.clientMessageId);
        /* ★★★ 2026-12-26 转发快照（SPEC-msgsuite §3.2）：这里曾把 forwardOf 整块丢掉，
           导致前端带了 forwardOf 也到不了后端，服务端永远收不到转发请求
           —— 表现就是「转发出去什么都没有、也查不到任何 forward 记录」。
           只透传白名单字段（messageId / messageIds / scope / projectId / convKey）：
           正文一律服务端按 id 从原消息取，绝不允许客户端随转发携带 text/image/blocks 等可伪造内容。
           ★ 2026-12-27：多选合并转发传的是 messageIds 数组（旧白名单只认 messageId，数组被整段丢掉，
           合并转发退化成空转发或逐条发）。数组只取字符串 id、最多 64 个（服务端上限 20，超限由服务端明确拒绝）。 */
        try {
            var _fwdOf = _ccPickForwardOf(msg.forwardOf);
            if (_fwdOf) payload.forwardOf = _fwdOf;
        } catch (eFwd) {}
        // ★ 2026-11-01 CC 层：从 pickcat 页面发起的发送 → 打 pickcat 脸（服务端验签后生效）
        //   令牌丢失（SW 冷启动竞态）时先即时从 storage 补一次，再发送——绝不让 pickcat 消息错挂 shequ 脸
        /* ★★ 2026-11-07 根治「没登编程猫却以编程猫身份发出」：
           pickcat 页发送（fromPickcat）必须带有效 pickcat 令牌；没有就现场重新断言；
           重断言也拿不到 → 明确拒发。绝不允许“不带 senderProvider”混进去被服务端当 shequ 发。 */
        var _senderUrlPc = (sender && ((sender.tab && sender.tab.url) || sender.url)) || '';
        var _fromPickcat = (msg.fromPickcat === true) || _ccIsPickcatUrl(_senderUrlPc);
        function _pcTag(cb) {
            if (!_fromPickcat) return cb();
            function tag() { payload.senderProvider = 'pickcat'; payload.pcAssertion = _ccPAssert; cb(); }
            function refuse() {
                try { sendResponse({ success: false, msg: '未检测到 PICKCAT 登录态，无法发送。请在 shequ.pickcat.com 登录后重试' }); } catch (e) {}
            }
            if (_ccPAssert) return tag();
            try {
                chrome.storage.local.get(['cc_passert'], function (r) {
                    if (r && r.cc_passert) { _ccPAssert = String(r.cc_passert); return tag(); }
                    _ccMintAssert(function (ok) { if (ok && _ccPAssert) tag(); else refuse(); });
                });
            } catch (e) { _ccMintAssert(function (ok) { if (ok && _ccPAssert) tag(); else refuse(); }); }
        }
        _pcTag(function () {
        if (ws && ws.readyState === WebSocket.OPEN) {
            _ccLastSentText = payload.text || '';
            _send(payload);
            try { sendResponse({ success: true, queued: false }); } catch(e) {}
        } else {
            // 未连接：入队 + 立即触发重连
            _qPush(JSON.stringify(payload));
            _scheduleReconnect(true);
            try { sendResponse({ success: true, queued: true }); } catch(e) {}
        }
        });
        return true;
    }
    if (msg.type === 'send_dm') {
        /* ★ dev326：同 send_chat，积木走 blockJson 字符串 */
        var _blkDm = msg.block || null;
        if (msg.blockJson) {
            try { _blkDm = JSON.parse(msg.blockJson); }
            catch (eBJD) { try { sendResponse({ success: false, msg: '积木数据解析失败' }); } catch (eR2) {} return true; }
        }
        var dmPayload = { type: 'chat_message', text: msg.text || '', image: msg.image || '', to: msg.to, quote: msg.quote || null, block: _blkDm };
        /* ★ 2026-12-19：同 send_chat，随消息带发送者头像，避免 PICKCAT 消息气泡旁显示默认占位。 */
        try {
            if (msg.senderAvatar) dmPayload.senderAvatar = String(msg.senderAvatar);
            else if (currentUser && currentUser.avatar) dmPayload.senderAvatar = String(currentUser.avatar);
            else if (_ccMe && (_ccMe.avatar || (_ccMe.identity && _ccMe.identity.avatar))) dmPayload.senderAvatar = String(_ccMe.avatar || _ccMe.identity.avatar);
            else if (_ccMe && _ccMe.providers && _ccMe.providers.pickcat && _ccMe.providers.pickcat.avatar) dmPayload.senderAvatar = String(_ccMe.providers.pickcat.avatar);
        } catch (eAvD) {}
        if (Array.isArray(msg.images) && msg.images.length) dmPayload.images = msg.images.slice(0, 9);
        /* ★ 2026-12-26 文件附件：同 send_chat，只透传 id；clientMessageId 用于幂等对账 */
        if (msg.file && msg.file.id) dmPayload.file = { id: String(msg.file.id) };
        if (msg.clientMessageId) dmPayload.clientMessageId = String(msg.clientMessageId);
        /* ★★★ 2026-12-26 转发快照：同 send_chat，白名单透传（含 messageIds 合并数组 / projectId / convKey） */
        try {
            var _fwdOfDm = _ccPickForwardOf(msg.forwardOf);
            if (_fwdOfDm) dmPayload.forwardOf = _fwdOfDm;
        } catch (eFwdD) {}
        // ★ CC 层 v2：同 send_chat——令牌丢失时即时从 storage 补（SW 冷启动竞态兜底）
        /* ★★ 2026-11-07 同 send_chat：pickcat 页私聊也绝不静默降级成 shequ */
        var _senderUrlPcDm = (sender && ((sender.tab && sender.tab.url) || sender.url)) || '';
        var _fromPickcatDm = (msg.fromPickcat === true) || _ccIsPickcatUrl(_senderUrlPcDm);
        function _pcTagDm(cb) {
            if (!_fromPickcatDm) return cb();
            function tag() { dmPayload.senderProvider = 'pickcat'; dmPayload.pcAssertion = _ccPAssert; cb(); }
            function refuse() {
                try { sendResponse({ success: false, msg: '未检测到 PICKCAT 登录态，无法发送。请在 shequ.pickcat.com 登录后重试' }); } catch (e) {}
            }
            if (_ccPAssert) return tag();
            try {
                chrome.storage.local.get(['cc_passert'], function (r) {
                    if (r && r.cc_passert) { _ccPAssert = String(r.cc_passert); return tag(); }
                    _ccMintAssert(function (ok) { if (ok && _ccPAssert) tag(); else refuse(); });
                });
            } catch (e) { _ccMintAssert(function (ok) { if (ok && _ccPAssert) tag(); else refuse(); }); }
        }
        _pcTagDm(function () {
        if (ws && ws.readyState === WebSocket.OPEN) {
            _ccLastSentText = dmPayload.text || '';
            _send(dmPayload);
            try { sendResponse({ success: true, queued: false }); } catch(e) {}
        } else {
            _qPush(JSON.stringify(dmPayload));
            _scheduleReconnect(true);
            try { sendResponse({ success: true, queued: true }); } catch(e) {}
        }
        });
        return true;
    }
    /* ★ 2026-11-06 引导页（/welcome/）：独立通道，绝不复用 GRANT_SITE_AUTO */
    if (msg && msg.type === 'onboard_scan_identities') {
        var _obTabId = (sender && sender.tab && sender.tab.id != null) ? sender.tab.id : null;
        _onboardScan(String(msg.reqId || ''), _obTabId, !!msg.force, sendResponse);
        return true;
    }
    if (msg && msg.type === 'onboard_get_settings') { _obGetSettings(sendResponse); return true; }
    if (msg && msg.type === 'onboard_set_theme') { _obSetTheme(msg, sendResponse); return true; }
    if (msg && msg.type === 'onboard_set_bg') { _obSetBg(msg, sendResponse); return true; }
    if (msg && msg.type === 'onboard_set_keep_alive') { _obSetKeepAlive(msg, sendResponse); return true; }
    // ===== ★ dev352：pickcat 身份【本地直连后上报】=====
    // 服务端不再直连 pickcat（会作废用户 session）→ 由 pickcat 页面内的 content script
    // 同源 fetch /api/v1/session 拿到身份数据，再经这里上报给服务端登记/建号。
    /* ★★★★★ dev358：pickcat 页面内同源验证结果上报（服务端永久不再直连 pickcat）。
       客户端在 pickcat 页面里 fetch('/api/v1/session')（同浏览器/同 IP/同 cookie = 正常使用），
       把身份交给这里 → 服务端签发 codechat_token + pAssert 令牌（凭证仍是服务端签发）。
       这样既不可能触发 pickcat「违规使用」撤销登录，也保留服务端签发凭证的安全模型。 */
    if (msg.type === 'cc_assert_pickcat_local') {
        var _idnLocal = msg.identity || null;
        if (!_idnLocal || !_idnLocal.uuid) { try { sendResponse({ success: false, code: 'no_identity' }); } catch (e) {} return false; }
        if (_pickcatLocalBusy) { try { sendResponse({ success: false, code: 'busy' }); } catch (e) {} return false; }
        _pickcatLocalBusy = true;
        fetch(CC_API + '/cc/assert/pickcat', {
            method: 'POST', credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ identity: _idnLocal, bindSecret: _ccPcBindSecret || '' })
        }).then(function (r) { return r.json(); }).then(function (d) {
            _pickcatLocalBusy = false;
            if (d && d.success && d.pAssert) {
                _ccPAssert = d.pAssert;
                if (d.bindSecret) { _ccPcBindSecret = String(d.bindSecret); try { chrome.storage.local.set({ cc_pc_bind_secret: _ccPcBindSecret }); } catch (e) {} }
                _ccMe = { ccUid: d.ccUid, identity: d.identity, shequBound: d.shequBound, providers: d.providers };
                try {
                    chrome.storage.local.set({
                        cc_passert: d.pAssert,
                        cc_passert_at: Date.now(),
                        pc_identity: { ccUid: d.ccUid, identity: d.identity, shequBound: d.shequBound, providers: d.providers, showLink: d.showLink, fetchedAt: Date.now() }
                    });
                } catch (e) {}
                _pickcatAssertCache = { at: Date.now(), cookieVal: 'local:' + String(_idnLocal.uuid), payload: d };
                _ccPcKnown = true;
            }
            try { sendResponse(d); } catch (e) {}
        }).catch(function () { _pickcatLocalBusy = false; try { sendResponse({ success: false, msg: 'network' }); } catch (e) {} });
        return true;
    }
    // ===== 2026-11-01 CC 身份层（pickcat cookie 断言）=====
    if (msg.type === 'cc_assert_pickcat') {
        // ★ 2026-11-02：断言结果 5 分钟内复用。以前每个 pickcat 标签页每 15 秒断言一次，
        //   多开几个页面就把服务器 IP 限流打满（30 次/10 分钟）→ 官网「用 PICKCAT 登录」
        //   拿到 429，被误报成「未检测到 PICKCAT 登录态」。这是那个假错误的主因。
        var _nowa = Date.now();
        if (_pickcatAssertCache && (_nowa - _pickcatAssertCache.at) < 300000 &&
            _pickcatAssertCache.cookieVal && _pickcatAssertCache.payload) {
            try { sendResponse(_pickcatAssertCache.payload); } catch (e) {}
            return false;
        }
        /* ★★★★★ dev355【权威 + 防风控】持有 pAssert 令牌时【完全不用 pickcat cookie】。
           令牌由服务器在验证 cookie 时签发（12h 有效），是「CodeChat 侧的身份凭证」。
           只有令牌快过期 / 缺失时，才用 cookie 去服务器换一次（服务器直连 pickcat 验证）。
           ⇒ 直连 pickcat 的频率 = 首次绑定 + 每 12 小时一次 ⇒ 不会触发「异地登录」风控。 */
        if (_ccPAssert && _ccMe && _ccMe.identity && _ccMe.identity.uuid) {
            try {
                chrome.storage.local.get(['cc_passert_at'], function (r) {
                    var _paAt = (r && r.cc_passert_at) ? Number(r.cc_passert_at) : 0;
                    var _age = _nowa - (_paAt || _nowa);
                    /* 令牌剩余不足 1 小时才续期（续期也只需一次直连） */
                    if (_age < 11 * 3600 * 1000) {
                        try { sendResponse({ success: true, ccUid: _ccMe.ccUid, identity: _ccMe.identity, pAssert: _ccPAssert, providers: _ccMe.providers, shequBound: _ccMe.shequBound, fromToken: true }); } catch (e) {}
                        return;
                    }
                    _ccDoAssertPickcat();
                });
                return;
            } catch (e) {}
        }
        _ccDoAssertPickcat();
    }
    /* ★ dev355：真正带 cookie 去服务器换令牌（服务端直连 pickcat 验证 → 签发 codechat_token + pAssert） */
    /* ★★★★★ dev356【止血·核心】真实请求硬节流 + 失败冷却。
       根因：pickcat 判定「同一 session 被不同 IP 使用」⇒ 作废用户 session ⇒ 被踢登录。
       以前这里没有任何节流：每个 pickcat 标签页每 3 秒断言一次 → 服务端每次都直连 pickcat
       → 反复作废 session → 401 死循环（用户看到"发不出消息/频繁退出登录"）。
       现在：① 全局 60 秒最多 1 次真实请求；② 失败后冷却 10 分钟（期间零请求）；
             ③ 用户重新登录（cookie 变了）立刻解除冷却，不用等。 */
    var _ccAssertFailUntil = 0;
    var _ccAssertFailCookie = '';
    function _ccDoAssertPickcat() {
        /* ★★★★★ dev358：改为【pickcat 页面内同源断言】——服务端永久不再碰 pickcat。
           有本地令牌 → 直接返回；否则在已打开的 pickcat 标签页里同源 fetch 身份，
           再让服务端签发 pAssert（凭证仍由服务端签发，安全模型不变）。 */
        if (_ccPAssert && _ccMe && _ccMe.identity) {
            try { sendResponse({ success: true, ccUid: _ccMe.ccUid, identity: _ccMe.identity, pAssert: _ccPAssert, providers: _ccMe.providers, shequBound: _ccMe.shequBound, fromToken: true }); } catch (e) {}
            return;
        }
        _ccMintAssert(function (ok) {
            if (ok && _ccPAssert && _ccMe && _ccMe.identity) {
                try { sendResponse({ success: true, ccUid: _ccMe.ccUid, identity: _ccMe.identity, pAssert: _ccPAssert, providers: _ccMe.providers, shequBound: _ccMe.shequBound, fromToken: true }); } catch (e) {}
            } else {
                try { sendResponse({ success: false, code: 'need_pickcat_tab', msg: '请在 shequ.pickcat.com 页面打开一次以完成身份验证' }); } catch (e) {}
            }
        });
        return true;
    }

    /* ★★★ 2026-11-08（Tabbit 实测修）：SW 冷启动恢复的 _ccMe（pc_identity）可能缺 providers
       （旧格式只有 identity）→ 以前 fallback 返回空 providers → 卡片渲染成「CodeChat 用户 / 当前无在线身份」假卡。
       现在：identity（断言存的真名/真头像/uuid）→ providers.pickcat，卡片永远有真数据。 */
    function _ccMeProvidersCached() {
        /* ★★★ 2026-11-08：优先 WS 推送的最新 providers（shequ+pickcat 齐全） */
        var _p = (_ccLastProviders && (_ccLastProviders.shequ || _ccLastProviders.pickcat)) ? _ccLastProviders : ((_ccMe && _ccMe.providers) || {});
        _p = Object.assign({}, _p);
        if (!_p.pickcat && _ccMe && _ccMe.identity) {
            _p = Object.assign({}, _p, {
                pickcat: {
                    uuid: _ccMe.identity.uuid || '',
                    nickname: _ccMe.identity.username || '',
                    avatar: _ccMe.identity.avatar || '',
                    level: _ccMe.identity.level || 0,
                    profile: _ccMe.identity
                }
            });
        }
        return _p;
    }
    if (msg.type === 'cc_me') {
        /* ★★★ 2026-11-08：HTTP 失败时用本地缓存的身份兜底（不再因为无会话而报「身份服务暂不可达」）。
           来源：旧版断言响应保存的 _ccMe（含 ccUid/providers）。
           ★ ⚠ 修「304 缓存导致 _ccMe 为空」：fetch 默认带缓存 → 服务端回 304（无 body）
             → d.success undefined → 身份卡片降级成「CodeChat 用户 / 当前无在线身份」、头像变占位。
             解法：cache:'no-store' 强制绕过缓存。 */
        /* ★★★ 2026-11-08（Tabbit 实测）：SW fetch 不带 cookie → 401。
           改用 chrome.cookies 拿 codechat_token 后显式带 Authorization: Bearer（服务端已支持）。 */
        chrome.cookies.get({ url: CC_SERVER + '/', name: 'codechat_token' }, function (_ck) {
            var _tok = (_ck && _ck.value) ? _ck.value : '';
        fetch(CC_API + '/cc/me', { credentials: 'include', cache: 'no-store', headers: (_tok ? { 'Authorization': 'Bearer ' + _tok } : {}) })
            .then(function (r) { return r.json(); })
            .then(function (d) {
                /* ★★★ 2026-11-08：/api/cc/me 响应顶层没有 success 字段（直接是 ccUid/providers），
                   判 d.success 永远 undefined → 200 也走 fallback → 卡片永远缓存旧数据（Tabbit 实测实锤）。 */
                if (d && d.ccUid) { try { chrome.storage.local.set({ cc_me_cache: d }); } catch (e3) {} try { sendResponse(d); } catch (e) {} return; }
                var _fb = _ccMe ? { success: true, ccUid: _ccMe.ccUid, providers: _ccMeProvidersCached(), identity: _ccMe.identity || null, shequBound: _ccMe.shequBound, caps: _ccMe.caps || null, cached: true } : { success: false, msg: 'no-session' };
                try { sendResponse(_fb); } catch (e) {}
            })
            .catch(function () {
                var _fb2 = _ccMe ? { success: true, ccUid: _ccMe.ccUid, providers: _ccMeProvidersCached(), identity: _ccMe.identity || null, shequBound: _ccMe.shequBound, caps: _ccMe.caps || null, cached: true } : { success: false, msg: 'network' };
                try { sendResponse(_fb2); } catch (e) {}
            });
        });
        return true;
    }
    if (msg.type === 'cc_show_link') {
        fetch(CC_API + '/cc/show-link', {
            method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ showLink: !!msg.showLink })
        }).then(function (r) { return r.json(); })
          .then(function (d) { try { sendResponse(d); } catch (e) {} })
          .catch(function () { try { sendResponse({ success: false, msg: 'network' }); } catch (e) {} });
        return true;
    }
    // ★ cc 账号合并：目标 shequ 会话票据 + pickcat 身份数据，仅在用户于插件确认后调用
    if (msg.type === 'cc_merge') {
        /* ★ dev354【安全】pickcat 侧用【本地直连取得的身份数据】，不再外传 cookie */
        _ccGetLocalPcIdentity(function (pcIdent) {
            chrome.cookies.get({ url: CC_SERVER + '/', name: 'codechat_token' }, function (ck2) {
                if (!pcIdent || !pcIdent.uuid) { try { sendResponse({ success: false, msg: '未取得 PICKCAT 身份（请先在 pickcat 页面打开一次）' }); } catch (e) {} return; }
                if (!ck2 || !ck2.value) { try { sendResponse({ success: false, msg: '缺少编程猫会话' }); } catch (e) {} return; }
                fetch(CC_API + '/cc/merge', {
                    method: 'POST', credentials: 'include',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        pcIdentity: { uuid: String(pcIdent.uuid), username: String(pcIdent.username || ''), avatar: String(pcIdent.avatar || ''), level: Number(pcIdent.level) || 0, sourceUserId: pcIdent.sourceUserId || '' },
                        otherToken: ck2.value
                    })
                }).then(function (r) { return r.json(); })
                  .then(function (d) {
                      if (d && d.success) {
                          _ccPAssert = '';
                          try { chrome.storage.local.set({ pc_identity: null, cc_passert: '' }); } catch (e) {}
                          try { if (ws) { ws.close(4000, 'relogin-after-merge'); } } catch (e) {}
                          _scheduleReconnect(true);
                      }
                      try { sendResponse(d); } catch (e) {}
                  })
                  .catch(function () { try { sendResponse({ success: false, msg: 'network' }); } catch (e) {} });
            });
        });
        return true;
    }
    if (msg.type === 'recall_message') {
        if (ws && ws.readyState === WebSocket.OPEN) {
            _send({ type: 'recall_message', messageId: msg.messageId });
            try { sendResponse({ success: true }); } catch(e) {}
        } else { try { sendResponse({ success: false, error: '未连接' }); } catch(e) {} }
    }
    /* ★★ 2026-12-27【批量删除「仅自己可见」】此前 background 没有任何 delete_message 分支：
       前端多选删除的 chrome.runtime.sendMessage 到这里就断了，WS 一帧都收不到。
       只把服务端需要的字段发给 WS，只发不广播（结果走 WS 回执 message_deleted / delete_rejected，
       ws.onmessage 的 notifyContent({type:'ws_message'}) 已透传给 content.js / K4 页面）。 */
    if (msg.type === 'delete_message') {
        var _delScope = String(msg.scope || 'chat');
        if (_delScope !== 'chat' && _delScope !== 'dm' && _delScope !== 'k4') {
            try { sendResponse({ success: false, error: '不支持的删除范围' }); } catch (e) {}
            return;
        }
        var _delIdsRaw = msg.messageIds;
        if (!Array.isArray(_delIdsRaw) || !_delIdsRaw.length || _delIdsRaw.length > 100) {
            try { sendResponse({ success: false, error: '消息列表不合法' }); } catch (e) {}
            return;
        }
        var _delIds = [];
        for (var _di = 0; _di < _delIdsRaw.length; _di++) {
            var _dv = _delIdsRaw[_di];
            if (typeof _dv !== 'string' && typeof _dv !== 'number') {
                try { sendResponse({ success: false, error: '消息 id 不合法' }); } catch (e) {}
                return;
            }
            var _ds = String(_dv).trim();
            if (!_ds || _ds.length > 120 || !/^[A-Za-z0-9_.:-]+$/.test(_ds)) {
                try { sendResponse({ success: false, error: '消息 id 不合法' }); } catch (e) {}
                return;
            }
            if (_delIds.indexOf(_ds) < 0) _delIds.push(_ds);
        }
        if (!_delIds.length) {
            try { sendResponse({ success: false, error: '消息列表不合法' }); } catch (e) {}
            return;
        }
        if (!(ws && ws.readyState === WebSocket.OPEN)) {
            try { sendResponse({ success: false, error: '未连接' }); } catch (e) {}
            return;
        }
        var _delPayload = { type: 'delete_message', scope: _delScope, messageIds: _delIds };
        try {
            if (msg.projectId != null && String(msg.projectId).trim() !== '') _delPayload.projectId = String(msg.projectId).trim();
            if (msg.convKey != null && String(msg.convKey).trim() !== '') _delPayload.convKey = String(msg.convKey).trim();
            if (msg.peerId != null && String(msg.peerId).trim() !== '') _delPayload.peerId = String(msg.peerId).trim();
        } catch (eDelOpt) {}
        _send(_delPayload);
        try { sendResponse({ success: true }); } catch (e) {}
        return;
    }
    // ★ 2026-09-12 修复（旧版本就有）：get_my_reports 以前被错误地嵌在 report_message 的 if 里 → 永远不匹配
    //   → 发消息方收不到响应 → MV3 下回调拿到 undefined → 「我的举报」面板一直显示“加载失败”。
    // ★ 2026-09-13 再修：旧实现只认 64mowan.top 的 codechat_uid cookie，
    //   没在官网授权同步过的浏览器（例如只开了 kitten4 的 Tabbit）拿不到 cookie →
    //   直接返回 not_logged_in，**连请求都没发** → k4 侧一直“加载失败”（而 shequ 侧直连能拿到）。
    //   现改为优先用请求里的 userId（kitten4 面板由 get_user_info 拿到编程猫本人 id），cookie 仅作兜底。
    if (msg.type === 'get_my_reports') {
        var _uidFromMsg = String(msg.userId || '').replace(/[^0-9]/g, '');
        chrome.cookies.get({ url: CC_SERVER + '', name: 'codechat_uid' }, function(ck) {
            var uid = _uidFromMsg || String((ck && ck.value) || '').replace(/[^0-9]/g, '');
            if (!uid) { try { sendResponse({ success: false, error: 'not_logged_in' }); } catch(e) {} return; }
            fetch(CC_API + '/codemao/my-reports?userId=' + encodeURIComponent(uid), { credentials: 'include' })
                .then(function(r) { return r.json(); })
                .then(function(d) { try { sendResponse(d); } catch(e) {} })
                .catch(function() { try { sendResponse({ success: false, error: 'network' }); } catch(e2) {} });
        });
        return true;
    }
    if (msg.type === 'report_message') {
        // ★ 2026-09-13：同 get_my_reports，优先用面板传来的本人 id（kitten4 侧可能没有官网 cookie）
        var _repIdFromMsg = String(msg.userId || msg.reporterId || '').replace(/[^0-9]/g, '');
        chrome.cookies.get({ url: CC_SERVER + '', name: 'codechat_uid' }, function(ck) {
            var reporterId = _repIdFromMsg || String((ck && ck.value) || '').replace(/[^0-9]/g, '');
            if (!reporterId) { try { sendResponse({ success: false, error: 'not_logged_in' }); } catch(e) {} return; }
            fetch(CC_API + '/codemao/report', {
                method: 'POST',
                credentials: 'include',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    messageId: msg.messageId,
                    channel: msg.channel || 'chat',
                    reporterId: reporterId,
                    projectId: msg.projectId || '',
                    reason: msg.reason || 'other',
                    note: msg.note || ''
                })
            })
            .then(function(r) { return r.json(); })
            .then(function(d) { try { sendResponse({ success: !!(d && d.success), already: !!(d && d.already), error: (d && d.error) || '' }); } catch(e) {} })
            .catch(function(e) { try { sendResponse({ success: false, error: 'network' }); } catch(e2) {} });
        });
        return true;
    }
    if (msg.type === 'read_receipt') {
        if (ws && ws.readyState === WebSocket.OPEN) {
            _send({ type: 'read_receipt', sessionWith: msg.sessionWith });
            try { sendResponse({ success: true }); } catch(e) {}
        } else { try { sendResponse({ success: false }); } catch(e) {} }
    }
    if (msg.type === 'get_notifications') {
        // ★ 2026-09-12：消息中心改由 SW 代理拉取（内容脚本直接 fetch 可能被页面环境拦，且能统一带上登录态）。
        var _nuid = (currentUser && currentUser.id) || msg.userId || '';
        if (!_nuid) { try { sendResponse({ success: false, error: 'not_logged_in' }); } catch(e) {} return; }
        fetch(CC_API + '/codemao/notifications?userId=' + encodeURIComponent(_nuid), { credentials: 'include' })
            .then(function(r) { return r.json(); })
            .then(function(d) { try { sendResponse(d || { success: false }); } catch(e) {} })
            .catch(function() { try { sendResponse({ success: false, error: 'network' }); } catch(e) {} });
        return true;
    }
    if (msg.type === 'get_messages') {
        // ★ 2026-09-18：带上本人身份（签名票据 cookie）——服务端已加固，私聊只回与本人相关的
        var _gmuid = (currentUser && currentUser.id) || msg.userId || '';
        /* ★★★★★ 2026-12-27 隐私硬边界：透传调用方指定的 scope（public / dm / all）。
           公共频道历史传 scope=public，服务端只回公共消息，私聊不再混进公共频道的响应。
           不传 scope 的旧调用方保持原行为（缺省 all），不影响私聊会话同步。 */
        var _gmq = [];
        if (_gmuid) _gmq.push('userId=' + encodeURIComponent(_gmuid));
        if (msg.scope === 'public' || msg.scope === 'dm' || msg.scope === 'all') _gmq.push('scope=' + msg.scope);
        fetch(CC_API + '/codemao/messages' + (_gmq.length ? ('?' + _gmq.join('&')) : ''), { credentials: 'include' })
            .then(function(r) { return r.json(); })
            .then(function(data) {
                var msgs = Array.isArray(data) ? data : (data.messages || []);
                /* ★★★★★ 2026-12-13【断线补齐游标必须随全量拉取前进】
                   漏了这一步会出这个 bug：
                     ① 打开面板 → 这里全量拉到最近 N 条，但游标没动（仍是 0）
                     ② WS 闲置后重连 → 补齐逻辑发现游标=0，于是不带 afterSeq
                     ③ 服务端返回最近 100 条 → 全部被当成「断线期间漏掉的」
                     ④ 旧消息重新弹一遍
                   实测就是「扩展闲置一会，WS 推来以前的消息」。
                   修法：全量拉取后把游标推到这批消息里最大的 seq。 */
                try {
                    for (var _mi = 0; _mi < msgs.length; _mi++) {
                        var _m = msgs[_mi];
                        if (!_m) continue;
                        var _ms = Number(_m.seq || 0) || (Number(_m.time || 0) * 1000);
                        if (_ms > _lastMsgSeq) {
                            _lastMsgSeq = _ms;
                            _ccSeqSave(_gmuid, _ms);
                        }
                    }
                } catch (eSeq) {}
                try { sendResponse({ messages: msgs }); } catch(e) {}
            })
            .catch(function() { try { sendResponse({ messages: [] }); } catch(e) {} });
        return true;
    }
    if (msg.type === 'request_online_sync') {
        // ★ 2026-09-12：页面回到前台/打开面板时向服务端要一份在线列表，立即校准（不再等下一次广播）
        //   防抖：多个页面同时请求（切标签时所有 codemao 页都触发 visibilitychange）只发一次
        var _nowSync = Date.now();
        if (ws && ws.readyState === WebSocket.OPEN && _nowSync - _lastSyncAt > 1500) {
            _lastSyncAt = _nowSync;
            try { _send({ type: 'sync_online' }); } catch(e) {}
        } else if (!ws || ws.readyState !== WebSocket.OPEN) {
            // WS 未连接时面板请求：立即唤醒重连（连上后 onopen 会自动发一次 sync，面板马上校准）
            _scheduleReconnect(true);
            try { _slog('wake', 'page req but ws down -> reconnect'); } catch(e) {}
        }
        try { sendResponse({ ok: true }); } catch(e) {}
        return;
    }
    if (msg.type === 'get_online') {
        /* ★ 缓存 15 秒内直接回，页面刷新时立刻看到在线名单；
           同时后台静默刷新缓存，下一次调用就是新数据。 */
        try {
            if (_ccOnlineCache && (Date.now() - _ccOnlineCache.at) < 15000) {
                sendResponse({ users: _ccOnlineCache.users, count: _ccOnlineCache.count, cached: true });
                fetch(CC_API + '/codemao/online')
                    .then(function (r) { return r.json(); })
                    .then(function (d) {
                        if (d && d.online) _ccOnlineCache = { users: d.online, count: d.count || d.online.length, at: Date.now() };
                    }).catch(function () {});
                return true;
            }
        } catch (eOC2) {}
        fetch(CC_API + '/codemao/online')
            .then(function(r) { return r.json(); })
            .then(function(data) { try { sendResponse({ users: data.online, count: data.count }); } catch(e) {} })
            .catch(function() { try { sendResponse({ users: [], count: 0 }); } catch(e) {} });
        return true;
    }
    if (msg.type === 'get_all_users') {
        fetch(CC_API + '/codemao/users')
            .then(function(r) { return r.json(); })
            .then(function(data) { try { sendResponse({ users: data.users || [], count: data.count || 0 }); } catch(e) {} })
            .catch(function() { try { sendResponse({ users: [] }); } catch(e) {} });
        return true;
    }
    /* ★ dev328：K4 端要 bcmMap（编程猫uid→ccUid）做 ID 归一 —— 协作者 id 是编程猫 uid，
       而服务器用户表/徽章按 ccUid 存，不对齐就会「明明有扩展却显示无扩展、徽章全空」。 */
    if (msg.type === 'get_cc_aliases') {
        fetch(CC_API + '/cc/aliases')
            .then(function(r) { return r.ok ? r.json() : null; })
            .then(function(d) { try { sendResponse({ bcmMap: (d && d.bcmMap) || {}, pcMap: (d && d.pcMap) || {} }); } catch(e) {} })
            .catch(function() { try { sendResponse({ bcmMap: {}, pcMap: {} }); } catch(e) {} });
        return true;
    }
    /* ★★★★★ dev316 修「按顶部的设置按钮没反应」：
       content.js 的设置按钮发 {type:'open_settings'}，
       但 background 里从来没有这个 handler ⇒ 消息无人接 ⇒ 点了没反应。
       这里补上：打开扩展的独立设置页（与 popup 里的入口同款）。 */
    if (msg.type === 'open_settings') {
        try { chrome.tabs.create({ url: chrome.runtime.getURL('settings.html') }); } catch (e) {
            try { chrome.windows.create({ url: chrome.runtime.getURL('settings.html'), type: 'popup', width: 980, height: 720 }); } catch (e2) {}
        }
        try { sendResponse({ ok: true }); } catch (e3) {}
        return;   // 同步响应，不需要通道保持
    }
    // ★ 2026-09-19：全局消息搜索代理（公共 + 我的私聊 + K4 项目）
    if (msg.type === 'search_messages') {
        var _sq = String(msg.q || '').trim();
        if (!_sq) { try { sendResponse({ success: true, results: [] }); } catch(e) {} return true; }
        var _su = CC_API + '/codemao/search?q=' + encodeURIComponent(_sq)
            + '&limit=' + (msg.limit || 40)
            + '&scope=' + encodeURIComponent(msg.scope || 'all')
            + (msg.projectId ? ('&projectId=' + encodeURIComponent(msg.projectId)) : '');
        fetch(_su, { credentials: 'include' })
            .then(function(r) { return r.json(); })
            .then(function(d) { try { sendResponse(d || { success: false, results: [] }); } catch(e) {} })
            .catch(function() { try { sendResponse({ success: false, results: [] }); } catch(e) {} });
        return true;
    }
    // ★ 2026-09-19：popup 专用——未读通知数（举报/处罚/审批结果）
    if (msg.type === 'get_notif_count') {
        var _doNotifCount = function(_ncUid) {
            if (!_ncUid) { try { sendResponse({ unread: 0 }); } catch(e) {} return; }
            fetch(CC_API + '/codemao/notifications?userId=' + encodeURIComponent(_ncUid), { credentials: 'include' })
                .then(function(r) { return r.json(); })
                .then(function(d) { try { sendResponse({ unread: (d && d.unread) || 0 }); } catch(e) {} })
                .catch(function() { try { sendResponse({ unread: 0 }); } catch(e) {} });
        };
        if (currentUser && currentUser.id) _doNotifCount(currentUser.id);
        else if (msg.userId) _doNotifCount(msg.userId);
        else ensureBackgroundLogin(function(ok) { _doNotifCount(ok && currentUser ? currentUser.id : ''); });
        return true;
    }
    // ★ 2026-09-19：popup 专用——点用户直接打开社区私聊面板
    if (msg.type === 'open_dm') {
        var _dmU = msg.user || {};
        // 异步回复：等真正打开成功/彻底失败再回，popup 才能给出反馈（而不是默默无响应）
        openDmInCommunity(_dmU, function (ok, m) { try { sendResponse({ success: ok, msg: m || '' }); } catch(e) {} });
        return true;
    }
    // ★ 2026-09-19：全局搜索点社区私聊/公共频道 → 打开/聚焦社区页并跳过去
    if (msg.type === 'open_search_target') {
        openSearchTargetInCommunity(msg.payload || {}, function (ok, m) { try { sendResponse({ success: ok, msg: m || '' }); } catch(e) {} });
        return true;
    }
    // ★ 2026-09-19：常驻在线开关（popup 设置项）
    if (msg.type === 'set_always_online') {
        _alwaysOnline = msg.value !== false;
        try { chrome.storage.local.set({ cm_always_online: _alwaysOnline }); } catch(e) {}
        if (_alwaysOnline) ensureBackgroundLogin(function(ok) { if (ok) connectWS(); });
        else checkAndOffline();
        try { sendResponse({ ok: true, alwaysOnline: _alwaysOnline }); } catch(e) {}
        return true;
    }
    if (msg.type === 'get_user_badge') {
        // ===== 防死锁：8 秒总超时 + 单次响应保护 =====
        var _badgeDone = false;
        var _badgeCacheHit = null; // 记录当前缓存值，超时/失败时兜底返回
        var respondBadge = function(level, fromCache) {
            if (_badgeDone) return;
            _badgeDone = true;
            if (_badgeTimeout) { clearTimeout(_badgeTimeout); _badgeTimeout = null; }
            try { sendResponse({ level: level == null ? 0 : level }); } catch(e) {}
            // 成功获取到有效值才写缓存（不用缓存兜底值覆盖）
            if (!fromCache && level != null) _saveBadgeCache(msg.userId, level);
        };
        var _badgeTimeout = setTimeout(function() {
            // 超时：优先返回缓存值，否则 0（避免 message channel closed 报错）
            respondBadge(_badgeCacheHit != null ? _badgeCacheHit : 0, true);
        }, 8000);

        // 先读缓存记录兜底值（不立即返回，仍尝试拉最新）
        _getBadgeCache(msg.userId, function(cached) {
            if (cached && typeof cached.level === 'number') {
                _badgeCacheHit = cached.level;
                // 缓存新鲜（TTL 内）直接返回，避免频繁请求
                if (Date.now() - (cached.ts || 0) < BADGE_TTL) {
                    respondBadge(cached.level, true);
                    return;
                }
            }
            // 缓存过期或无缓存：拉取最新
            var badgeDomains = ['https://api.codemao.cn', 'https://api-creation.codemao.cn', 'https://shequ.codemao.cn', 'https://codemao.cn'];
            var badgeCookies = [], badgeCompleted = 0;
            var badgeGotCookies = function() {
                if (_badgeDone) return;
                var cookieStr = badgeCookies.map(function(c){ return c.name+'='+c.value; }).join('; ');
                fetch('https://api.codemao.cn/creation-tools/v1/user/center/honor?user_id=' + _ccRealUidSync(msg.userId), {
                    headers: {
                        'Cookie': cookieStr,
                        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
                        'Referer': 'https://shequ.codemao.cn/',
                        'Accept': 'application/json'
                    }
                })
                .then(function(r) {
                    if (!r.ok) throw new Error('status=' + r.status);
                    var ct = r.headers.get('content-type') || '';
                    if (!ct.includes('application/json')) throw new Error('not-json');
                    return r.json();
                })
                .then(function(data) {
                    var lv = data && typeof data.author_level === 'number' ? data.author_level : 0;
                    respondBadge(lv, false);
                })
                .catch(function() {
                    // 失败：返回缓存兜底值（若有），否则 0
                    respondBadge(_badgeCacheHit != null ? _badgeCacheHit : 0, true);
                });
            };
            badgeDomains.forEach(function(url) {
                chrome.cookies.getAll({ url: url }, function(cookies) {
                    if (_badgeDone) return;
                    if (cookies) cookies.forEach(function(c) {
                        if (!badgeCookies.some(function(x){return x.name===c.name&&x.value===c.value;})) badgeCookies.push(c);
                    });
                    badgeCompleted++;
                    if (badgeCompleted === badgeDomains.length) badgeGotCookies();
                });
            });
        });
        return true;
    }
    /* ★ 2026-10-19：官网脚本探活。扩展刷新后老页面的 content script 已死（收不到消息），
       site 脚本 3 秒探活用这条判断扩展本体是否存活。必须放在监听器最前面、无条件应答。 */
    if (msg.type === 'cc_force_reload') {
        /* 安全修复（低危）：以前任何内容脚本（含官网页面转发）都能让扩展重载。
           仓库里没有任何发送方，只保留给扩展自己的页面（弹窗/设置页，sender 无 tab）。 */
        if (!sender || sender.tab || sender.id !== chrome.runtime.id) { try { sendResponse({ ok: false }); } catch (e) {} return; }
        try { sendResponse({ ok: true }); } catch (e) {}
        setTimeout(function () { try { chrome.runtime.reload(); } catch (e) {} }, 150);
        return;
    }
    if (msg.type === 'cc_ping') {
        try { sendResponse({ ok: true, t: Date.now() }); } catch (e) {}
        return; // 同步应答，不需要 return true
    }
    if (msg.type === 'get_user_info') {
        /* ★★ 2026-10-20【论坛反馈「界面显示未登录，结果还能正常使用」】
           旧逻辑：只要这一次 fetch 失败（SW 刚被唤醒 / 网络抖动 / 编程猫 429），
           就回 user:null → popup 显示「未登录」，而聊天明明能用（content script 走页面域拿到了用户）。
           现在：失败先回落在内存/会话缓存里的 currentUser，缓存也没有才回 null。 */
        var _replyUser = function(user) {
            if (!currentUser && user && user.id) {
                currentUser = user;
                saveUserToStorage();
                if (!ws || ws.readyState !== WebSocket.OPEN) connectWS();
            }
            try { sendResponse({ user: user || null }); } catch(e) {}
        };
        var _cachedReply = function() {
            if (currentUser && currentUser.id) { _replyUser(currentUser); return; }
            restoreUserFromStorage().then(function() {
                if (currentUser && currentUser.id) _replyUser(currentUser);
                else _replyUser(null);
            }).catch(function() { _replyUser(null); });
        };
        fetch('https://api.codemao.cn/web/users/details', { credentials: 'include', headers: { 'User-Agent': 'Mozilla/5.0' } })
            .then(function(r) { if (r.ok) return r.json(); throw new Error('fail'); })
            .then(function(data) {
                if (!data || !data.id) { _cachedReply(); return; }
                _replyUser({ id: String(data.id), nickname: data.nickname, avatar: data.avatar_url });
            })
            .catch(function() { _cachedReply(); });
        return true;
    }
    if (msg.type === 'get_work_info') {
        // ★ 2026-09-25：加 credentials:'include'（无登录态时官方接口会 422，作者本人才能拿到名字/封面），
        //   并把返回归一化成 { name, preview }，供「我的积木」卡片来源使用。
        fetch('https://api.codemao.cn/creation-tools/v1/works/' + msg.projectId, {
            credentials: 'include',
            headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36', 'Referer': 'https://kitten4.codemao.cn/', 'Accept': 'application/json' }
        })
            .then(function (r) { if (r.ok) return r.json(); throw new Error('fail'); })
            .then(function (data) {
                var d = data && (data.data || data) || {};
                var name = String(d.name || d.work_name || d.title || d.workName || '').slice(0, 60);
                var preview = String(d.preview || d.cover || d.cover_url || d.image || d.preview_url || d.thumb || '');
                if (preview && preview.charAt(0) === '/') preview = 'https://cdn-community.codemao.cn' + preview;
                if (preview && !/^https:\/\//.test(preview)) preview = '';
                try { sendResponse({ work: { name: name, preview: preview }, raw: d }); } catch (e) { }
            })
            .catch(function () { try { sendResponse({ work: null }); } catch (e) { } });
        return true;
    }
    if (msg.type === 'get_attention_status') {
        // 判断「当前登录用户是否已关注 TA」：attention_status 是相对 cookie 用户的，服务端无 cookie 恒为 false。
        // ★ 必须用 credentials:'include'（手动 Cookie 头是 forbidden header，会被浏览器丢弃）。
        var _aUid = String(msg.uid || '');
        if (!_aUid) { try { sendResponse({ ok: false }); } catch(e) {} return true; }
        fetch('https://api.codemao.cn/creation-tools/v1/user/center/honor?user_id=' + encodeURIComponent(_ccRealUidSync(_aUid)), {
            credentials: 'include',
            headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36', 'Referer': 'https://shequ.codemao.cn/', 'Accept': 'application/json' }
        })
        .then(function(r) { if (!r.ok) throw new Error('status=' + r.status); return r.json(); })
        .then(function(d) {
            var dd = (d && d.data) || d || {};
            var v = (dd.attention_status != null) ? dd.attention_status : (d && d.attention_status);
            console.log('[BG] attention_status uid=' + _aUid + ' -> ' + v);
            try { sendResponse({ ok: v != null, attention_status: !!v }); } catch(e) {}
        })
        .catch(function(e) {
            console.log('[BG] attention_status 异常:', e && e.message);
            try { sendResponse({ ok: false }); } catch(e2) {}
        });
        return true;
    }
    // ★ wr13（2026-10-06）资料编辑页「从编程猫获取」—— 带编程猫登录态取个人资料
    if (msg.type === 'get_codemao_profile') {
        var _pUid = String(msg.uid || '');
        if (!_pUid) { try { sendResponse({ ok: false, msg: '缺少 uid' }); } catch(e) {} return true; }
        var _pH = {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
            'Referer': 'https://shequ.codemao.cn/', 'Accept': 'application/json'
        };
        // ★ wr16（2026-10-06）资料来源二选一：从编程猫获取
        /* 用 codemao.lambdark.com 文档里发现的两个端点（比 honor 字段全得多）：
         *   GET /web/users/details?id=X  需要cookies
         *     sex(`FEMALE`/`MALE`) · birthday(时间戳 int) · description(自我描述) · nickname · avatar_url
         *   GET /api/user/info?id=X      需要cookies
         *     sex(`m`/`s`) · age · discription(拼错的字段) · doing
         * ⚠️ 两个都**需要本人 cookie** ⇒ 必须扩展中继，服务端做不了。
         *   实测无 cookie 时分别返回 User-Not-Authentication / code 2002「用户未登录」。
         */
        var _pGet = function(url) {
            return fetch(url, { credentials: 'include', headers: _pH })
                .then(function(r) { if (!r.ok) throw new Error('status=' + r.status); return r.json(); });
        };
        Promise.allSettled([
            _pGet('https://api.codemao.cn/web/users/details?id=' + encodeURIComponent(_ccRealUidSync(_pUid))),
            _pGet('https://api.codemao.cn/api/user/info?id=' + encodeURIComponent(_ccRealUidSync(_pUid))),
            _pGet('https://api.codemao.cn/creation-tools/v1/user/center/honor?user_id=' + encodeURIComponent(_ccRealUidSync(_pUid)))
        ]).then(function(rs) {
            /* rs[0] = /web/users/details（性别/生日/自我描述）
             * rs[1] = /api/user/info（sex m/s、age、doing、discription）
             * rs[2] = center/honor（user_cover 背景图、user_description 签名）
             * ⚠️ 任何一个失败都只影响它自己那一项，用 allSettled 兜住。*/
            function pick(i) {
                return (rs[i].status === 'fulfilled')
                    ? ((rs[i].value && (rs[i].value.data || rs[i].value)) || {}) : {};
            }
            var det = pick(0), inf = pick(1), hon = pick(2);
            if (!det.id && !inf.id && !hon.nickname) {
                try { sendResponse({ ok: false, msg: '未登录编程猫或网络失败' }); } catch(e) {} return;
            }
            /* 性别：details 用 FEMALE/MALE，info 用 s/m，honor 没有 */
            function normSex(v) {
                var s = String(v == null ? '' : v).trim().toUpperCase();
                if (s === 'MALE' || s === 'M' || s === '1' || s === '男') return 'male';
                if (s === 'FEMALE' || s === 'S' || s === '2' || s === '女') return 'female';
                return '';
            }
            /* 生日：details.birthday 是**秒级时间戳**；可能是 0（未设置）*/
            var _bd = '';
            var _bts = Number(det.birthday || inf.birthday || 0);
            if (_bts > 0) {
                var _d = new Date(_bts * 1000);
                if (!isNaN(_d.getTime()) && _d.getFullYear() > 1900 && _d.getFullYear() < 2030) {
                    var _p2 = function (n) { return String(n).padStart(2, '0'); };
                    _bd = _d.getFullYear() + '-' + _p2(_d.getMonth() + 1) + '-' + _p2(_d.getDate());
                }
            }
            var profile = {
                nickname: hon.nickname || det.nickname || inf.nickname || '',
                avatar: hon.avatar_url || det.avatar_url || inf.avatar || '',
                gender: normSex(det.sex || inf.sex || det.gender),
                birthday: _bd,
                age: Number(inf.age || 0) || 0,
                /* 签名：details.description / info.discription（官方拼写错误）/ honor.user_description */
                signature: det.description || inf.discription || inf.description || hon.user_description || '',
                doing: inf.doing || hon.doing || '',
                background_url: hon.user_cover || det.user_cover || det.background_url || ''
            };
            console.log('[BG] get_codemao_profile uid=' + _pUid +
                ' 性别=' + (profile.gender || '空') +
                ' 生日=' + (profile.birthday || '空') +
                ' 签名=' + (profile.signature ? '有' : '无') +
                ' 背景=' + (profile.background_url ? '有' : '无'));
            try { sendResponse({ ok: true, profile: profile }); } catch(e) {}
        }).catch(function(e) {
            console.log('[BG] get_codemao_profile 异常:', e && e.message);
            try { sendResponse({ ok: false, msg: (e && e.message) || '网络错误' }); } catch(e2) {}
        });
        return true;
    }
    if (msg.type === 'get_user_social_stats') {
        // 粉丝/关注数：需编程猫登录 cookie（服务端无 cookie 会 401/406）
        // background 用 cookies 权限收集 shequ.codemao.cn 等域 cookie，带 Cookie 头直连官方 API
        var _uid = String(msg.uid || '');
        if (!_uid) { try { sendResponse({ fans: -1, following: -1 }); } catch(e) {} return true; }
        var _socDomains = ['https://api.codemao.cn', 'https://shequ.codemao.cn', 'https://codemao.cn'];
        var _socCookies = [], _socDone = 0, _socGot = false;
        var _socFinish = function() {
            if (_socGot) return; _socGot = true;
            var cookieStr = _socCookies.map(function(c){ return c.name+'='+c.value; }).join('; ');
            var _h = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36', 'Referer': 'https://shequ.codemao.cn/', 'Accept': 'application/json' };
            if (cookieStr) _h['Cookie'] = cookieStr;
            var _fetchStat = function(url, key) {
                return fetch(url, { headers: _h })
                    .then(function(r) { if (!r.ok) throw new Error('status=' + r.status + ' uid=' + _uid + ' ' + key); return r.json(); })
                    .then(function(d) { return (d.data && d.data.total != null) ? Number(d.data.total) : (d.total != null ? Number(d.total) : 0); })
                    .catch(function(e) { console.error('[BG] social ' + key + ' err:', e.message); return -1; });
            };
            Promise.all([
                _fetchStat('https://api.codemao.cn/creation-tools/v1/user/fans?user_id=' + encodeURIComponent(_ccRealUidSync(_uid)) + '&offset=0&limit=1', 'fans'),
                _fetchStat('https://api.codemao.cn/creation-tools/v1/user/followers?user_id=' + encodeURIComponent(_ccRealUidSync(_uid)) + '&offset=0&limit=1', 'followers')
            ]).then(function(vals) {
                try { sendResponse({ fans: vals[0], following: vals[1] }); } catch(e) {}
            });
        };
        _socDomains.forEach(function(url) {
            chrome.cookies.getAll({ url: url }, function(cookies) {
                if (_socGot) return;
                if (cookies) cookies.forEach(function(c) {
                    if (!_socCookies.some(function(x){return x.name===c.name&&x.value===c.value;})) _socCookies.push(c);
                });
                _socDone++;
                if (_socDone === _socDomains.length) _socFinish();
            });
        });
        return true;
    }
    // Kitten4协作聊天API
    var K4_API = CC_API + '/kitten4';
    if (msg.type === 'kitten4_get_messages') {
        var url = K4_API + '/messages/' + msg.projectId;
        if (msg.since > 0) url += '?since=' + msg.since;
        fetch(url, { credentials: 'include' })
            .then(function(r) { return r.json(); })
            .then(function(data) { try { sendResponse(data); } catch(e) {} })
            .catch(function() { try { sendResponse({ messages: [] }); } catch(e) {} });
        return true;
    }
    if (msg.type === 'kitten4_send_message') {
        // 判断WS是否真正可用（不仅看readyState，还要排除僵尸连接）
        var wsHealthy = ws && ws.readyState === WebSocket.OPEN && (Date.now() - _lastServerMsgTime < DEAD_TIMEOUT / 2);
        if (wsHealthy) {
            var _k4FwdWs = _ccPickForwardOf(msg.forwardOf);
            var _k4MsgWs = { type: 'k4_message', projectId: msg.projectId, senderId: msg.senderId, senderName: msg.senderName, senderAvatar: msg.senderAvatar || '', atAll: !!msg.atAll, text: msg.text, image: msg.image || '', quote: msg.quote || null, block: msg.block || null };
            if (_k4FwdWs) { _k4MsgWs.forwardOf = _k4FwdWs; if (!_k4FwdWs.projectId) _k4FwdWs.projectId = String(msg.projectId || ''); }
            _send(_k4MsgWs);
            try { sendResponse({ success: true }); } catch(e) {}
        } else {
            // WS 不可用 → HTTP 兜底（URL 注意是单数 message 不是 messages）
            var _k4FwdH = _ccPickForwardOf(msg.forwardOf);
            var _k4MsgH = { projectId: msg.projectId, senderId: msg.senderId, senderName: msg.senderName, senderAvatar: msg.senderAvatar || '', atAll: !!msg.atAll, text: msg.text, image: msg.image || '', quote: msg.quote || null, block: msg.block || null };
            if (_k4FwdH) { _k4MsgH.forwardOf = _k4FwdH; if (!_k4FwdH.projectId) _k4FwdH.projectId = String(msg.projectId || ''); }
            fetch(K4_API + '/message/' + encodeURIComponent(msg.projectId), {
                method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(_k4MsgH)
            })
            .then(function(r) { return r.json(); })
            .then(function(data) { try { sendResponse({ success: true, data: data }); } catch(e) {} })
            .catch(function() { try { sendResponse({ success: false, error: '网络错误' }); } catch(e) {} });
            return true;
        }
    }
    if (msg.type === 'user_follow_status') {
        /* ★ 2026-12-19 零 cookie 上传：以前把访问者的编程猫 cookie 收集后 POST 到本站 /cc/follow-status。
           现在改为请已打开的编程猫社区页 content script 在同源上下文用浏览器本地登录态直连官方 honor API，
           只把已判定的 true/false 结果回传；cookie 值不离开浏览器。 */
        var _su = String(msg.uid || '');
        if (!_su) { try { sendResponse({ success: false, msg: '缺 uid' }); } catch (e) {} return true; }
        _ccLocalFollowStatus(_ccRealUidSync(_su), function (resp) { try { sendResponse(resp || { success: false, msg: '查询失败' }); } catch (e) {} });
        return true;
    }
    if (msg.type === 'user_follow') {
        // 关注/取关：POST /nemo/v2/user/<id>/follow 需要 cookie（取关试 DELETE 同路径，或 follow=false 时 POST unfollow）
        var _fUid = String(msg.uid || '');
        var _fDo = !!msg.follow;
        if (!_fUid) { try { sendResponse({ success: false, msg: '缺 uid' }); } catch(e) {} return true; }
        var _h2 = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36', 'Referer': 'https://shequ.codemao.cn/', 'Accept': 'application/json', 'Content-Type': 'application/json' };
        var _url = 'https://api.codemao.cn/nemo/v2/user/' + encodeURIComponent(_ccRealUidSync(_fUid)) + '/follow';
        var _req = _fDo ? fetch(_url, { method: 'POST', credentials: 'include', headers: _h2 })
                       : fetch(_url, { method: 'DELETE', credentials: 'include', headers: _h2 });
        _req.then(function(r) { return r.text().then(function(t){ return { st: r.status, t: t }; }); })
        .then(function(res) {
            console.log('[BG] follow 响应:', res.st, res.t.slice(0, 80));
            if (res.st === 200 || res.st === 204 || res.st === 201) {
                try { sendResponse({ success: true }); } catch(e) {}
            } else {
                try { sendResponse({ success: false, msg: '编程猫返回 ' + res.st }); } catch(e) {}
            }
        })
        .catch(function(err) {
            console.log('[BG] follow 异常:', err && err.message);
            try { sendResponse({ success: false, msg: '网络异常' }); } catch(e) {}
        });
        return true;
    }
    if (msg.type === 'update_user_doing') {
        // 用户主页“正在做什么”同步到编程猫
        // ★ 关键：fetch 手动设置 Cookie 头是 forbidden header，会被浏览器丢弃！
        //   必须用 credentials:'include' 让浏览器自动携带该域 cookie（host_permissions 已含 api.codemao.cn）
        var _did = String(msg.uid || '');
        var _doText = String(msg.text || '').slice(0, 100);
        if (!_did) { try { sendResponse({ success: false, msg: '缺 uid' }); } catch(e) {} return true; }
        var _h = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36', 'Referer': 'https://shequ.codemao.cn/', 'Accept': 'application/json', 'Content-Type': 'application/json' };
        // 真实端点：用户从抓包确认的 PUT nemo/v2/user/basic
        console.log('[BG] doing 同步开始:', _doText.slice(0, 20));
        fetch('https://api.codemao.cn/nemo/v2/user/basic', {
            method: 'PUT',
            credentials: 'include',
            headers: _h,
            body: JSON.stringify({ doing: _doText })
        })
        .then(function(r) { return r.json().then(function(d){ return { st: r.status, d: d }; }).catch(function(){ return { st: r.status, d: null }; }); })
        .then(function(res) {
            console.log('[BG] doing 响应:', res.st, JSON.stringify(res.d || {}).slice(0, 150));
            if (res.st === 200 || (res.d && res.d.success)) {
                try { sendResponse({ success: true }); } catch(e) {}
            } else {
                try { sendResponse({ success: false, msg: '编程猫返回 ' + res.st, detail: res.d }); } catch(e) {}
            }
        })
        .catch(function(err) {
            console.log('[BG] doing fetch 异常:', err && err.message);
            try { sendResponse({ success: false, msg: '网络异常: ' + (err && err.message ? err.message : '') }); } catch(e) {}
        });
        return true;
    }
    if (msg.type === 'kitten4_send_dm') {
        var _wsH1 = ws && ws.readyState === WebSocket.OPEN && (Date.now() - _lastServerMsgTime < DEAD_TIMEOUT / 2);
        if (_wsH1) {
            var _k4DmFwdWs = _ccPickForwardOf(msg.forwardOf);
            var _k4DmWs = { type: 'k4_dm', projectId: msg.projectId, fromName: msg.fromName, fromAvatar: msg.fromAvatar || '', toId: msg.toId, text: msg.text };
            if (_k4DmFwdWs) { _k4DmWs.forwardOf = _k4DmFwdWs; if (!_k4DmFwdWs.projectId) _k4DmFwdWs.projectId = String(msg.projectId || ''); }
            _send(_k4DmWs);
            try { sendResponse({ success: true }); } catch(e) {}
        } else {
            var _k4DmFwdH = _ccPickForwardOf(msg.forwardOf);
            var _k4DmH = { projectId: msg.projectId, fromId: msg.fromId, fromName: msg.fromName, fromAvatar: msg.fromAvatar || '', toId: msg.toId, text: msg.text };
            if (_k4DmFwdH) { _k4DmH.forwardOf = _k4DmFwdH; if (!_k4DmFwdH.projectId) _k4DmFwdH.projectId = String(msg.projectId || ''); }
            fetch(K4_API + '/dm/' + encodeURIComponent(msg.projectId), {
                method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(_k4DmH)
            })
            .then(function(r) { return r.json(); })
            .then(function(data) { try { sendResponse({ success: true, data: data }); } catch(e) {} })
            .catch(function() { try { sendResponse({ success: false, error: '网络错误' }); } catch(e) {} });
            return true;
        }
    }
    if (msg.type === 'kitten4_recall_message') {
        var _wsH2 = ws && ws.readyState === WebSocket.OPEN && (Date.now() - _lastServerMsgTime < DEAD_TIMEOUT / 2);
        if (_wsH2) {
            _send({ type: 'k4_recall', projectId: msg.projectId, msgId: msg.msgId });
            try { sendResponse({ success: true }); } catch(e) {}
        } else {
            fetch(K4_API + '/recall/' + encodeURIComponent(msg.projectId) + '/' + encodeURIComponent(msg.msgId), {
                method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ senderId: msg.senderId })
            })
            .then(function(r) { return r.json(); })
            .then(function(data) { try { sendResponse({ success: true, data: data }); } catch(e) {} })
            .catch(function() { try { sendResponse({ success: false, error: '网络错误' }); } catch(e) {} });
            return true;
        }
    }
    if (msg.type === 'kitten4_set_notice') {
        fetch(K4_API + '/notice/' + msg.projectId, {
            method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ authorId: msg.authorId, authorName: msg.authorName || '', content: msg.content })
        })
        .then(function(r) { if (r.ok) return r.json(); throw new Error('HTTP ' + r.status); })
        .then(function(data) { try { sendResponse({ success: true, data: data }); } catch(e) {} })
        .catch(function() { try { sendResponse({ success: false }); } catch(e) {} });
        return true;
    }
    if (msg.type === 'kitten4_load_notice') {
        fetch(K4_API + '/notice/' + msg.projectId + '?t=' + Date.now(), { credentials: 'include' })
            .then(function(r) { return r.json(); })
            .then(function(data) { try { sendResponse(data); } catch(e) {} })
            .catch(function() { try { sendResponse({ content: '' }); } catch(e) {} });
        return true;
    }
    if (msg.type === 'kitten4_load_settings') {
        fetch(K4_API + '/settings/' + msg.projectId + '?t=' + Date.now(), { credentials: 'include' })
            .then(function(r) { return r.json(); })
            .then(function(data) { try { sendResponse(data); } catch(e) {} })
            // ★ wr58：网络失败兜底也按「待办权限开启」（与插件默认一致）
            .catch(function() { try { sendResponse({ projectId: msg.projectId, allowCollaboratorTodos: true, autoShowNoticeBanner: true, noticeExpanded: false, updatedAt: 0 }); } catch(e) {} });
        return true;
    }
    if (msg.type === 'kitten4_save_settings') {
        fetch(K4_API + '/settings/' + msg.projectId, {
            method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                authorId: msg.authorId,
                authorName: msg.authorName || '',
                allowCollaboratorTodos: msg.allowCollaboratorTodos,
                autoShowNoticeBanner: msg.autoShowNoticeBanner,
                noticeExpanded: msg.noticeExpanded
            })
        })
        .then(function(r) { if (r.ok) return r.json(); throw new Error('HTTP ' + r.status); })
        .then(function(data) { try { sendResponse({ success: true, settings: data.settings }); } catch(e) {} })
        .catch(function() { try { sendResponse({ success: false }); } catch(e) {} });
        return true;
    }
    if (msg.type === 'kitten4_collaborators') {
        fetch(K4_API + '/collaborators/' + msg.projectId, { credentials: 'include' })
            .then(function(r) { return r.json(); })
            .then(function(data) { try { sendResponse(data); } catch(e) {} })
            .catch(function() { try { sendResponse({ collaborators: [] }); } catch(e) {} });
        return true;
    }
    if (msg.type === 'kitten4_add_collaborator') {
        fetch(K4_API + '/collaborator/' + msg.projectId, {
            method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ userId: msg.userId, nickname: msg.nickname, avatar: msg.avatar })
        })
        .then(function(r) { return r.json(); })
        .then(function(data) { try { sendResponse({ success: true }); } catch(e) {} })
        .catch(function() { try { sendResponse({ success: false }); } catch(e) {} });
        return true;
    }
    if (msg.type === 'kitten4_recall_dm') {
        var convKey = [msg.senderId, msg.otherId].sort().join('_');
        fetch(K4_API + '/recall-dm/' + encodeURIComponent(msg.projectId) + '/' + encodeURIComponent(convKey) + '/' + encodeURIComponent(msg.msgId), {
            method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ senderId: msg.senderId })
        })
        .then(function(r) { return r.json(); })
        .then(function(data) { try { sendResponse(data); } catch(e) {} })
        .catch(function() { try { sendResponse({ success: false }); } catch(e) {} });
        return true;
    }
    if (msg.type === 'kitten4_send_recall_request') {
        _send({ type: 'k4_recall_request', projectId: msg.projectId, fromId: msg.fromId, fromName: msg.fromName, toId: msg.toId, url: msg.url, workName: msg.workName });
        try { sendResponse({ success: true }); } catch(e) {}
        return;
    }
    if (msg.type === 'kitten4_send_recall_response') {
        _send({ type: 'k4_recall_response', projectId: msg.projectId, fromId: msg.fromId, fromName: msg.fromName, toId: msg.toId, accepted: msg.accepted });
        try { sendResponse({ success: true }); } catch(e) {}
        return;
    }
    if (msg.type === 'kitten4_navigate_tab') {
        var targetUrl = msg.url;
        // 先查找已有 Kitten4 标签页
        chrome.tabs.query({ url: 'https://kitten4.codemao.cn/*' }, function(tabs) {
            if (tabs && tabs.length > 0) {
                chrome.tabs.update(tabs[0].id, { active: true, url: targetUrl });
                try { sendResponse({ success: true }); } catch(e) {}
            } else {
                // 没有则查找 kn.codemao.cn
                chrome.tabs.query({ url: 'https://kn.codemao.cn/*' }, function(tabs2) {
                    if (tabs2 && tabs2.length > 0) {
                        chrome.tabs.update(tabs2[0].id, { active: true, url: targetUrl });
                        try { sendResponse({ success: true }); } catch(e) {}
                    } else {
                        // 都没有就创建新标签页
                        chrome.tabs.create({ url: targetUrl, active: true });
                        try { sendResponse({ success: true }); } catch(e) {}
                    }
                });
            }
        });
        return true;
    }
    // ★ 2026-09-20：用户在作品里点了保存 → 告诉服务端，协作日志里记一条「xxx 保存了作品」
    if (msg.type === 'k4_save_work') {
        try { _send({ type: 'k4_save_work', projectId: msg.projectId }); } catch (e) {}
        try { sendResponse({ ok: true }); } catch (e) {}
        return true;
    }
    // ★ 2026-09-20：协作者真的离开时告诉服务端 → 广播「xxx 离开协作」（协作日志/聊天流都能看到）
    if (msg.type === 'k4_leave') {
        try { _send({ type: 'k4_leave', projectId: msg.projectId }); } catch (e) {}
        try { sendResponse({ ok: true }); } catch (e) {}
        return true;
    }
    if (msg.type === 'kitten4_clear_messages') {
        fetch(K4_API + '/clear-messages/' + encodeURIComponent(msg.projectId), {
            method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ authorId: msg.authorId, authorName: msg.authorName || '' })
        })
        .then(function(r) { return r.json(); })
        .then(function(data) { try { sendResponse(data); } catch(e) {} })
        .catch(function() { try { sendResponse({ success: false }); } catch(e) {} });
        return true;
    }
    if (msg.type === 'kitten4_todos') {
        fetch(K4_API + '/todos/' + msg.projectId, { credentials: 'include' })
            .then(function(r) { return r.json(); })
            .then(function(data) { try { sendResponse(data); } catch(e) {} })
            .catch(function() { try { sendResponse({ todos: [] }); } catch(e) {} });
        return true;
    }
    if (msg.type === 'kitten4_create_todo' || msg.type === 'kitten4_update_todo' || msg.type === 'kitten4_delete_todo') {
        var isCreate = msg.type === 'kitten4_create_todo';
        var isUpdate = msg.type === 'kitten4_update_todo';
        var isDelete = msg.type === 'kitten4_delete_todo';
        var endpoint = K4_API + '/todos/' + encodeURIComponent(msg.projectId) + (isCreate ? '' : '/' + encodeURIComponent(msg.todoId));
        var method = isDelete ? 'DELETE' : (isUpdate ? 'PUT' : 'POST');
        var body = null;
        if (isCreate) {
            body = JSON.stringify({
                projectId: msg.projectId,
                text: msg.text,
                category: msg.category || '',
                assignee: msg.assignee || null,
                createdBy: msg.createdBy
            });
        } else if (isUpdate) {
            body = JSON.stringify({
                text: msg.text,
                category: msg.category,
                assignee: msg.assignee,
                done: msg.done,
                completedBy: msg.completedBy,
                updatedBy: msg.updatedBy
            });
        } else if (isDelete) {
            body = JSON.stringify({ by: msg.by || '', byName: msg.byName || '' });   // ★ 让日志知道是谁删的
        }
        fetch(endpoint, {
            method: method, credentials: 'include', headers: body ? { 'Content-Type': 'application/json' } : {},
            body: body
        })
        .then(function(r) { return r.json(); })
        .then(function(data) { try { sendResponse({ success: true, data: data }); } catch(e) {} })
        .catch(function() { try { sendResponse({ success: false }); } catch(e) {} });
        return true;
    }
    if (msg.type === 'kitten4_refresh_invite_codes') {
        fetch(K4_API + '/refresh-invite-codes/' + msg.projectId, {
            method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ authorId: msg.authorId })
        })
        .then(function(r) { return r.json(); })
        .then(function(data) { try { sendResponse({ success: true, data: data }); } catch(e) {} })
        .catch(function() { try { sendResponse({ success: false }); } catch(e) {} });
        return true;
    }
    if (msg.type === 'recruitment_list') {
        fetch(CC_API + '/kitten4/recruitment/list')
            .then(function(r) { return r.json(); })
            .then(function(data) { try { sendResponse({ success: true, list: data.list || [] }); } catch(e) {} })
            .catch(function() { try { sendResponse({ success: false }); } catch(e) {} });
        return true;
    }
    if (msg.type === 'recruitment_my_applications') {
        fetch(CC_API + '/kitten4/recruitment/my-applications?authorId=' + encodeURIComponent(msg.authorId), { credentials: 'include' })
            .then(function(r) { return r.json(); })
            .then(function(data) { try { sendResponse({ success: true, applications: data.applications || [] }); } catch(e) {} })
            .catch(function() { try { sendResponse({ success: false, applications: [] }); } catch(e) {} });
        return true;
    }
    if (msg.type === 'recruitment_review') {
        // ★ 2026-10-23（第三期漏洞修复）：服务端已收紧审批鉴权（不再信任 body.authorId，
        //   要求有效会话 cookie）。这里必须带 credentials: 'include'，否则扩展端合法审批会被 403。
        fetch(CC_API + '/kitten4/recruitment/applications/' + encodeURIComponent(msg.postId) + '/' + encodeURIComponent(msg.appId) + '/' + msg.action, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ authorId: msg.authorId }),
            credentials: 'include'
        })
        .then(function(r) { return r.json(); })
        .then(function(data) { try { sendResponse(data); } catch(e) {} try { _badgeKick(); } catch(e) {} })
        .catch(function() { try { sendResponse({ success: false }); } catch(e) {} });
        return true;
    }
    if (msg.type === 'recruitment_my_submissions') {
        fetch(CC_API + '/kitten4/recruitment/my-submissions?applicantId=' + encodeURIComponent(msg.applicantId) + '&status=all', { credentials: 'include' })
            .then(function(r) { return r.json(); })
            .then(function(data) { try { sendResponse({ success: true, submissions: data.submissions || [], counts: data.counts || {} }); } catch(e) {} })
            .catch(function() { try { sendResponse({ success: false, submissions: [], counts: {} }); } catch(e) {} });
        return true;
    }
    if (msg.type === 'recruitment_create') {
        // ★ 2026-09-17：这里原来有一段「扁平字段版」的处理器，是死代码 ——
        //   本站唯一发这条消息的地方（codechat-site.js）传的是 msg.postData，
        //   于是 workId/authorId 全是 undefined，服务端收到空参数直接 400「缺少必要参数」。
        //   这就是「协作招募发布不了」的真凶。现在放行，交给第二个 onMessage 监听器里的 relayRecruitCreate 处理（它认 postData）。
        return;
    }
    // Share-Join 公开分享链接：生成（作者专属）
    // MV3 SW 取不到编程猫 cookie，转发给编程猫页面的 content script 读 document.cookie 直连服务端；
    // 无编程猫页面时自动打开社区页再重试（服务端另有 works API 权威校验兜底，不会卡在空 cookie）
    /* ★ 2026-12-19 零 cookie 上传：Share-Join 生成/作废全部走编程猫示例页里的本地校验 relay。
       旧 sjDirectCall 会把 getCodemaoCookieString() 读到的会话 cookie 放进请求体上传到本站，已彻底删除。
       官方页面不在编程猫域下时，content relay 会自动打开/复用社区页。 */
    if (msg.type === 'share_join_generate') {
        var sjCc = msg.authorId || '';
        chrome.cookies.get({ url: CC_SERVER + '', name: 'codechat_uid' }, function (ck) {
            var ccUid = (ck && ck.value) || (currentUser && currentUser.id) || sjCc;
            relayShareJoin({ action: 'generate', postId: msg.postId, days: msg.days, maxCount: msg.maxCount, codechatUid: ccUid }, sendResponse);
        });
        return true;
    }
    // Share-Join 作者手动作废
    if (msg.type === 'share_join_revoke') {
        var sjCc2 = msg.authorId || '';
        chrome.cookies.get({ url: CC_SERVER + '', name: 'codechat_uid' }, function (ck) {
            var ccUid2 = (ck && ck.value) || (currentUser && currentUser.id) || sjCc2;
            relayShareJoin({ action: 'revoke', token: msg.token, codechatUid: ccUid2 }, sendResponse);
        });
        return true;
    }
    // 过渡页「用本人登录态直接加入」：转发到编程猫页 content script 调 socketcoll（无闪现、绕开 SameSite）
    // ★ 启动自动检测邀请码的结果回报 → 系统通知（2026-09-12）
    if (msg.type === 'invite_refresh_result') {
        var _irN = msg.refreshed || 0;
        var _irNames = (msg.names || []).slice(0, 5).join('、');
        if (_irN > 0) {
            _fireNotify('cm-invite-refreshed', '已刷新 ' + _irN + ' 个作品的邀请码',
                (_irNames ? _irNames + ' ' : '') + '的邀请码已更新，别人现在可以正常加入。不想每次开浏览器都自动检测？可在扩展设置里关闭「邀请码自动维护」。');
        }
        // ★ 2026-09-13：无需刷新时不再弹任何通知（用户：“每次进浏览器都要弹一下烦死了”）
        try { sendResponse({ ok: true }); } catch(e) {}
        // 检测完成 → 关掉启动时自动打开的编程猫页（用户没在用才关）
        if (_inviteAutoOpenedTabId != null) {
            var _invTid = _inviteAutoOpenedTabId;
            _inviteAutoOpenedTabId = null;
            try {
                chrome.tabs.get(_invTid, function(t) {
                    if (chrome.runtime.lastError || !t) return;
                    if (t.active) return;
                    if (!/^https:\/\/shequ\.codemao\.cn\//.test(t.url || '')) return;
                    try { chrome.tabs.remove(_invTid); } catch(e) {}
                });
            } catch(e) {}
        }
        // ★ wr59：检测页关闭（或本就开在别处）→ 立即按「还剩哪些界面」重算状态，别等 25s 轮询
        try { _updateStatusByFocus('probeClosed'); } catch(e) {}
        return true;
    }
    if (msg.type === 'join_by_code') {
        // ⚠️ 2026-09-12 踩过的坑：不要用 SW 里的 chrome.cookies 去判“是否登录编程猫”——
        //   实测 SW 读不到编程猫会话 cookie（Tabbit 里已登录，getCodemaoCookieString 仍返回空），
        //   结果把已登录用户误判成未登录。登录态判定只能交给编程猫页面里的 content script（同源 fetch）。
        relayJoinByCode(msg, sendResponse);
        return true;
    }
    if (msg.type === 'recruitment_join') {
        // SW 无法取到编程猫 cookie（MV3 限制），转发给编程猫页面上的 content script 用本人登录态直连加入
        relayRecruitJoin(msg, sendResponse);
        return true;
    }
    /* ★ 2026-12-19 恢复旧消息入口：不再拒绝旧 UI，也不再上传任何编程猫 cookie。
       · delete / update → 和现代 UI 相同：仅用 CodeChat 自有会话 + authorId 调本站业务接口，由服务端校验会话与作者。
       · refresh_invite_codes → 转给编程猫官方页面里的 content script，在本机带官方登录态直接读取实时邀请码并回写快照。 */
    if (msg.type === 'recruitment_delete' || msg.type === 'recruitment_update') {
        var _recUid = String((currentUser && currentUser.id) || msg.authorId || '');
        var _recPath = msg.type === 'recruitment_delete' ? '/kitten4/recruitment/delete/' : '/kitten4/recruitment/update/';
        var _recBody = { authorId: _recUid };
        if (msg.type === 'recruitment_update') {
            if (msg.description !== undefined) _recBody.description = msg.description;
            if (msg.targetAudience !== undefined) _recBody.targetAudience = msg.targetAudience;
            if (msg.coverImage !== undefined) _recBody.coverImage = msg.coverImage;
            if (msg.introImages !== undefined) _recBody.introImages = msg.introImages;
        }
        try {
            fetch(CC_API + _recPath + encodeURIComponent(msg.postId || msg.id || ''), {
                method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(_recBody)
            }).then(function (r) { return r.json(); })
              .then(function (d) { try { sendResponse(d); } catch (e) {} })
              .catch(function (e) { try { sendResponse({ success: false, msg: (e && e.message) || '网络错误' }); } catch (e2) {} });
        } catch (eR) { try { sendResponse({ success: false, msg: eR.message }); } catch (e2) {} }
        return true;
    }
    if (msg.type === 'recruitment_refresh_invite_codes') {
        (function () {
            var done = false;
            function answer(o) { if (done) return; done = true; try { sendResponse(o); } catch (e) {} }
            function ask(tabId, tries) {
                try {
                    chrome.tabs.sendMessage(tabId, { type: 'cc_refresh_invite_codes_local' }, function (resp) {
                        var err = chrome.runtime && chrome.runtime.lastError ? chrome.runtime.lastError.message : '';
                        if (!err && resp && typeof resp === 'object') { answer(resp); return; }
                        if ((tries || 0) < 20) { setTimeout(function () { ask(tabId, (tries || 0) + 1); }, 400); return; }
                        answer({ success: false, msg: '本地刷新超时，请刷新编程猫社区页后重试' });
                    });
                } catch (e) {
                    if ((tries || 0) < 20) { setTimeout(function () { ask(tabId, (tries || 0) + 1); }, 400); return; }
                    answer({ success: false, msg: '本地刷新异常' });
                }
            }
            chrome.tabs.query({ url: ['https://shequ.codemao.cn/*', 'https://kitten4.codemao.cn/*', 'https://kn.codemao.cn/*', 'https://www.codemao.cn/*'] }, function (tabs) {
                var t = (tabs || []).find(function (x) { return x && x.id != null && !_ccIsPickcatUrl(x.url); });
                if (t) { ask(t.id, 0); return; }
                chrome.tabs.create({ url: 'https://shequ.codemao.cn/', active: false }, function (nt) {
                    if (chrome.runtime.lastError || !nt || nt.id == null) { answer({ success: false, msg: '无法打开编程猫页面进行本地刷新' }); return; }
                    ask(nt.id, 0);
                });
            });
        })();
        return true;
    }
    // ===== 招募帖评论 / 点赞（自有服务器，无需编程猫 cookie）=====
    if (msg.type === 'recruitment_comments') {
        fetch(CC_API + '/kitten4/recruitment/comments/' + encodeURIComponent(msg.postId))
            .then(function(r) { return r.json(); })
            .then(function(data) { try { sendResponse(data); } catch(e) {} })
            .catch(function() { try { sendResponse({ success: false, comments: [], likes: 0, likedUsers: [] }); } catch(e) {} });
        return true;
    }
    if (msg.type === 'recruitment_comment') {
        fetch(CC_API + '/kitten4/recruitment/comment/' + encodeURIComponent(msg.postId), {
            method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ uid: msg.uid, nickname: msg.nickname, avatar: msg.avatar, level: msg.level, levelImage: msg.levelImage, text: msg.text })
        })
            .then(function(r) { return r.json(); })
            .then(function(data) { try { sendResponse(data); } catch(e) {} })
            .catch(function() { try { sendResponse({ success: false }); } catch(e) {} });
        return true;
    }
    if (msg.type === 'recruitment_comment_delete') {
        fetch(CC_API + '/kitten4/recruitment/comment/' + encodeURIComponent(msg.postId) + '/' + encodeURIComponent(msg.commentId), {
            method: 'DELETE', credentials: 'include', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ uid: msg.uid })
        })
            .then(function(r) { return r.json(); })
            .then(function(data) { try { sendResponse(data); } catch(e) {} })
            .catch(function() { try { sendResponse({ success: false }); } catch(e) {} });
        return true;
    }
    if (msg.type === 'recruitment_like') {
        fetch(CC_API + '/kitten4/recruitment/like/' + encodeURIComponent(msg.postId), {
            method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ uid: msg.uid })
        })
            .then(function(r) { return r.json(); })
            .then(function(data) { try { sendResponse(data); } catch(e) {} })
            .catch(function() { try { sendResponse({ success: false }); } catch(e) {} });
        return true;
    }
    if (msg.type === 'kitten4_ws_join') {
        // 记录订阅的项目（用于 WS 重连后重新订阅）
        if (msg.projectId && !_k4Projects.includes(msg.projectId)) _k4Projects.push(msg.projectId);
        saveK4Projects();
        _send({ type: 'k4_join', projectId: msg.projectId, userId: msg.userId, nickname: msg.nickname, avatar: msg.avatar });
        try { sendResponse({ success: true }); } catch(e) {}
        return;
    }
    if (msg.type === 'set_status') {
        // ★ wr59：浏览器启动时静默开的「邀请码检测页」不是用户打开社区——它的上报一律忽略，
        //   否则一开浏览器就被这个隐藏页刷成「在线」（用户要的是：没打开任何界面 ⇒ 不在社区）。
        if (_inviteAutoOpenedTabId != null && sender && sender.tab && sender.tab.id === _inviteAutoOpenedTabId) {
            try { sendResponse({ success: true, skipped: 'probe' }); } catch(e) {}
            return;
        }
        // ★ 2026-09-12：各 tab 的上报只更新记录，真实状态由「聚焦标签页」推导（_updateStatusByFocus）。
        //   旧逻辑取“最近一次上报的 tab”为权威 → 多 tab 定时/可视上报时状态轮流覆盖，用户看到状态横跳。
        var _tabId = (sender && sender.tab && sender.tab.id) ? String(sender.tab.id) : ('_bg_' + (msg.projectId || 'x'));
        // 记下「这个标签页现在停在哪个作品」——关标签页时据此发「离开协作」
        try {
            if (sender && sender.tab && sender.tab.id != null && msg.projectId) {
                _k4TabMap[String(sender.tab.id)] = String(msg.projectId);
            }
        } catch (e) {}
        var _now2 = Date.now();
        if (!_tabStatuses) _tabStatuses = {};
        _tabStatuses[_tabId] = { status: msg.status, at: _now2, projectId: msg.projectId || '' };
        if (!currentUser && msg.userId) {
            currentUser = { id: msg.userId, nickname: msg.nickname || '', avatar: msg.avatar || '' };
            saveUserToStorage();
        }
        // 清理超过 2 分钟未活跃的 tab 记录
        for (var tk2 in _tabStatuses) {
            if (_now2 - _tabStatuses[tk2].at > 120000) delete _tabStatuses[tk2];
        }
        if (!ws || ws.readyState !== WebSocket.OPEN) {
            if (currentUser) connectWS();
        } else {
            _updateStatusByFocus('report');
        }
        try { sendResponse({ success: true }); } catch(e) {}
        return;
    }
    if (msg.type === 'kitten4_fetch_my_works') {
        var allCookies = [];
        var cookieDomains = ['https://api.codemao.cn', 'https://api-creation.codemao.cn', 'https://shequ.codemao.cn', 'https://codemao.cn'];
        var cookieDone = 0;
        cookieDomains.forEach(function(url) {
            chrome.cookies.getAll({ url: url }, function(cookies) {
                if (cookies) cookies.forEach(function(c) {
                    if (!allCookies.some(function(x){return x.name===c.name&&x.value===c.value;})) allCookies.push(c);
                });
                cookieDone++;
                if (cookieDone === cookieDomains.length) {
                    var cookieStr = allCookies.map(function(c){ return c.name+'='+c.value; }).join('; ');
                    fetch('https://api.codemao.cn/creation-tools/v1/user/center/works', {
                        headers: {
                            'Cookie': cookieStr,
                            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
                            'Referer': 'https://shequ.codemao.cn/',
                            'Accept': 'application/json'
                        }
                    })
                    .then(function(r) { if (r.ok) return r.json(); throw new Error('status=' + r.status); })
                    .then(function(data) {
                        try { sendResponse({ success: true, works: (data && data.items) ? data.items : [] }); } catch(e) {}
                    })
                    .catch(function() { try { sendResponse({ success: false, works: [] }); } catch(e) {} });
                }
            });
        });
        return true;
    }
});

// ★ 2026-09-19：更新跳转链接统一到 Edge 商店详情页（用户指定）
/* ★ dev367：默认更新下载页 = CodeChat 镜像（自有服务器）。
   商店安装者会被自动跳到商店页（installType=normal），其余走镜像。
   version.json 里若带了 url，则以它为准。 */
var IMPORTANT_UPDATE_URL = CC_SERVER + '/download.html';

// ★ 2026-09-19：点系统通知 → 打开对应页面
//   重要更新通知 → Edge 商店详情页；私聊 → 社区页；其他通知（举报/处罚/审批）→ 官网消息中心
try {
    chrome.notifications.onClicked.addListener(function (nid) {
        try {
            var _url = null;
            // ★ 2026-09-21：带按钮的通知（私聊 / 协作消息）优先走登记的动作
            if (_notifActions[nid]) {
                var _ent = _notifActions[nid];
                delete _notifActions[nid];
                _runNotifAction(_ent.primary || (_ent.buttons && _ent.buttons[0]));
                try { chrome.notifications.clear(nid); } catch (e) {}
                return;
            }
            if (nid === 'cm-important-update') _url = IMPORTANT_UPDATE_URL;
            else if (/^cm-dm-/.test(nid)) _url = 'https://shequ.codemao.cn/';
            else if (/^cm-(k4msg|k4dm|notif)-/.test(nid)) _url = CC_SERVER + '/messages';
            if (_url) {
                try { chrome.tabs.create({ url: _url }); } catch(e) {}
                try { chrome.notifications.clear(nid); } catch(e) {}
            }
        } catch (e) {}
    });
} catch (e) {}

// ★ 2026-09-21：执行通知上按钮对应的动作
function _runNotifAction(btn) {
    try {
        if (!btn) return;
        // 「立即查看」私聊 → 打开/聚焦社区页并弹出对应私聊面板
        if (btn.action === 'open_dm' && btn.user && btn.user.id) {
            try { openDmInCommunity(btn.user, function () {}); } catch (e) {}
            return;
        }
        // 「立即查看」协作消息 → 把那个作品的 K4 标签页切到前台（没开就打开作品页）
        if (btn.action === 'focus_k4' && btn.projectId) {
            try {
                chrome.tabs.query({ url: ['https://kitten4.codemao.cn/*', 'https://kn.codemao.cn/*'] }, function (tabs) {
                    var hit = (tabs || []).filter(function (t) { return _k4ProjectIdOfUrl(t.url) === String(btn.projectId); })[0];
                    if (hit && hit.id != null) {
                        try { chrome.tabs.update(hit.id, { active: true }); } catch (e) {}
                        if (hit.windowId != null) { try { chrome.windows.update(hit.windowId, { focused: true }); } catch (e) {} }
                        return;
                    }
                    try { chrome.tabs.create({ url: 'https://kitten4.codemao.cn/#' + String(btn.projectId) }); } catch (e) {}
                });
            } catch (e) {}
            return;
        }
        if (btn.action === 'open_url' && btn.url) { try { chrome.tabs.create({ url: btn.url }); } catch (e) {} return; }
        // 「我的积木」相关通知 → 打开 codemao 页面并把面板的「积木」栏切出来（不再有独立页面）
        if (btn.action === 'open_myblocks') { try { openMybPanel('share'); } catch (e) { } return; }
        // action === 'dismiss' → 什么都不做（通知已收起）
    } catch (e) {}
}
// 通知上的按钮被点击
try {
    chrome.notifications.onButtonClicked.addListener(function (nid, idx) {
        try {
            var _ent = _notifActions[nid];
            try { chrome.notifications.clear(nid); } catch (e) {}
            delete _notifActions[nid];
            var _btn = _ent && _ent.buttons && _ent.buttons[idx];
            _runNotifAction(_btn);
        } catch (e) {}
    });
} catch (e) {}
// 通知被系统关掉/超时收起 → 清掉登记
try {
    chrome.notifications.onClosed.addListener(function (nid) { try { delete _notifActions[nid]; } catch (e) {} });
} catch (e) {}

// 重要更新：系统通知 + 写入 storage 供 popup 读取
function notifyImportantUpdate(data) {
    try {
        chrome.notifications.create('cm-important-update', {
            type: 'basic',
            iconUrl: 'icon128.png',
            title: 'CodeChat 重要更新',
            message: (data.title ? data.title + '：' : '') + (data.message || '部分功能已不可用，请立即更新以继续使用'),
            priority: 2,
            requireInteraction: true
        });
    } catch (e) {}
    try {
        chrome.storage.local.set({
            cm_important_update: {
                version: data.version,
                title: data.title || '',
                message: data.message || '',
                url: data.url || IMPORTANT_UPDATE_URL,
                ts: Date.now()
            }
        });
    } catch (e) {}
}

// ★ 2026-09-22：VERSION_URL 在 64mowan.top 的**子域**上，而 manifest 只申请了 64mowan.top 本身 ——
//   Service Worker 的跨域 fetch 必须有 host 权限，子域没覆盖 → 原来自检被 CORS 挡下、被 .catch 静默吞掉。
//   改成先试原地址，失败回落到已授权的 64mowan.top 同一份文件（内容完全一致）。
/* ★★★★★ dev353【开源版·多源更新检查】
   需求：开源版用户要能自动更新，但更新源要【可调】：
     ① 优先 codechat 镜像（你的服务器，国内快）
     ② 失败再试 GitHub（Release，国内慢但稳定）
   实现：按用户设置的顺序依次尝试，第一个【成功且版本更新】的即采用；
        某个源失败（网络/404/超时）自动降级到下一个。
   设置：chrome.storage['cc_update_sources'] = [{name,url,enabled}]，设置页可增删改排序。
   ★ 商店版（Edge 商店安装）不依赖此机制 —— 走 Edge 商店原生更新；
     此机制只对【手动安装的 zip / 开源版】生效，且默认行为与原来完全一致。 */
/* ══════════════════════════════════════════════════════════════════════════
   ★ dev365：线上【两个版本号】，按安装方式自动选对应的那个
   ──────────────────────────────────────────────────────────────────────────
   ① 商店版  CC_VERSION_STORE   → 由服务器 crontab 自动抓 Edge 商店真实版本
   ② 开源版  CC_VERSION_GITHUB  → 对应 GitHub 仓库 / Release 版本
   扩展安装方式（chrome.management.getSelf().installType，无需 management 权限）：
     · 'development'（解压加载 / 开发者模式）→ 看开源版
     · 'normal'（商店安装）                   → 看商店版
     · 'sideload' / 其它                       → 优先开源版，商店版做兜底
   ══════════════════════════════════════════════════════════════════════════ */
var _ccInstallType = 'development';   /* 默认按解压加载来算（开发者场景最常见） */
try {
    if (chrome.management && chrome.management.getSelf) {
        chrome.management.getSelf(function (info) {
            try { if (info && info.installType) _ccInstallType = String(info.installType); } catch (e) {}
        });
    }
} catch (e) {}
function _ccIsStoreInstall() { return _ccInstallType === 'normal'; }

/* ★ dev372：判定「浏览器是否会替我自动更新」。
   背景（用户实测）：CRX 外部安装（installType=external）的扩展，
   Chromium 更新一次后会把 location 从 6(external) 落成 1(已安装)，
   于是 installType 变成 normal → 我们误以为是商店安装 →
   去读商店版 version.json（2.7.1）→ 而本机已是 2.7.1.4 →
   弹出「商店已更新至 2.7.1」这种【降级】提示（版本号彻底乱了）。

   可靠信号：manifest 里的 update_url。
   ① 外部更新通道装上的扩展，Chromium 会把 update_url 注入 manifest
   ② 商店安装的扩展，manifest 里没有 update_url（商店自己管更新）
   ③ 解压加载的扩展，也没有 update_url（浏览器永不查更新）

   所以：
     有 update_url → 浏览器管更新 → 我们【不该】再自己查版本（避免重复提示与降级）
     无 update_url 且 installType=normal → 商店版 → 查商店版版本文件
     无 update_url 且其它 → 开源/解压版 → 查开源版版本文件 */
function _ccHasExternalUpdateUrl() {
    try {
        var m = chrome.runtime.getManifest && chrome.runtime.getManifest();
        return !!(m && m.update_url);
    } catch (e) { return false; }
}
/* 本扩展是否由浏览器自动更新（若是，就不要自己弹更新提示） */
function _ccBrowserManagesUpdate() {
    if (_ccHasExternalUpdateUrl()) return true;
    /* external 装法但 update_url 已丢失时，仍按「浏览器管更新」处理，
       免得弹出降级提示。 */
    if (_ccInstallType === 'external') return true;
    /* ★ dev372：商店安装（normal）也由浏览器/商店管更新 ⇒ 扩展不再弹横幅。
       商店用户看到「商店已更新至 X」这种提示毫无意义（商店自己会提示），
       历史上还因为 forceNotify 导致版本相同时也弹（用户实测）。 */
    if (_ccInstallType === 'normal') return true;
    return false;
}
/* 该查哪个版本文件 */
function _ccChannelVersionFile() {
    if (_ccHasExternalUpdateUrl()) return CC_VERSION_GITHUB;   /* 外部通道 → 开源版 */
    if (_ccInstallType === 'normal') return CC_VERSION_STORE;    /* 商店版 */
    return CC_VERSION_GITHUB;                                    /* 开源/解压版 */
}

function _ccDefaultUpdateSources() {
    /* ★ dev372：按「浏览器管不管更新」决定，而不是猜 installType。
       · 外部更新通道（manifest 里有 update_url）→ 浏览器自己更新，
         我们只查开源版版本文件用于【显示】当前最新版，且不再弹横幅
       · 商店安装 → 商店自己更新 → 默认不查任何源（不弹无意义的提示）
       · 解压 / 开发者 → 查开源版 */
    if (_ccInstallType === 'normal') {
        /* 商店安装：商店自己会提示更新，扩展不再重复弹 */
        return [
            { name: '商店版', url: CC_VERSION_STORE, enabled: false },
            { name: '开源版', url: CC_VERSION_GITHUB, enabled: false },
            { name: 'GitHub', url: CC_VERSION_GITHUB_RAW, enabled: false }
        ];
    }
    /* 解压 / 开发者 / 外部通道安装：以开源版为准，镜像 + raw 双源 */
    return [
        { name: '开源版', url: CC_VERSION_GITHUB, enabled: true },
        { name: 'GitHub', url: CC_VERSION_GITHUB_RAW, enabled: true },
        { name: '商店版', url: CC_VERSION_STORE, enabled: false }
    ];
}
/* 当前该看哪个版本文件（兜底用） */
function _ccVersionUrlForChannel() {
    return _ccChannelVersionFile();
}

/* 语义化版本比较：a>b 返回 1，a<b 返回 -1，相等 0
   支持 2.7.1 / 2.7.1.1 / 2.7.1.1-beta 这类形态（数字段逐级比较，缺省按 0） */
function _ccVerCmp(a, b) {
    function parts(v) {
        return String(v == null ? '' : v).trim().replace(/^v/i, '')
            .split(/[.\-+]/).map(function (x) { var n = parseInt(x, 10); return isNaN(n) ? 0 : n; });
    }
    var A = parts(a), B = parts(b);
    var n = Math.max(A.length, B.length);
    for (var i = 0; i < n; i++) {
        var x = A[i] == null ? 0 : A[i], y = B[i] == null ? 0 : B[i];
        if (x > y) return 1;
        if (x < y) return -1;
    }
    return 0;
}

function _ccUpdateSources(cb) {
    var def = _ccDefaultUpdateSources();
    try {
        chrome.storage.local.get(['cc_update_sources'], function (r) {
            var list = (r && r.cc_update_sources);
            if (!Array.isArray(list) || !list.length) list = def;
            try { cb(list); } catch (e) {}
        });
    } catch (e) { try { cb(def); } catch (e2) {} }
}
/* 安全修复（M4）：版本数据来自网络（官网 / 用户自加的更新源 / GitHub raw），
   以前原样拼进页面与设置页的 innerHTML，url 也不校验协议。这里统一收窄：
   版本号只能是数字点分；文字字段截断为纯文本；下载地址只认 https。 */
function _ccCleanVersionData(d) {
    if (!d || typeof d !== 'object') return null;
    var v = String(d.version == null ? '' : d.version).trim();
    if (!/^\d{1,5}(\.\d{1,5}){0,4}$/.test(v)) return null;
    var out = { version: v, important: d.important === true, forceNotify: d.forceNotify === true };
    if (typeof d.message === 'string') out.message = d.message.slice(0, 300);
    if (typeof d.title === 'string') out.title = d.title.slice(0, 60);
    if (typeof d.url === 'string' && /^https:\/\/[^\s"'<>]+$/i.test(d.url)) out.url = d.url;
    return out;
}
/* 依次尝试各源：第一个成功即用（成功后再判断是否有更新） */
/* 取单个源（8 秒超时，失败回调 null） */
function _ccFetchVersion(url, cb) {
    var called = false;
    function done(v) { if (called) return; called = true; try { cb(v); } catch (e) {} }
    var ctrl = null, timer = 0;
    try {
        ctrl = typeof AbortController === 'function' ? new AbortController() : null;
        if (ctrl) timer = setTimeout(function () { try { ctrl.abort(); } catch (e) {} done(null); }, 8000);
        var opt = { cache: 'no-store' };
        if (ctrl) opt.signal = ctrl.signal;
        fetch(url + '?t=' + Date.now(), opt).then(function (r) {
            if (!r.ok) throw new Error('HTTP ' + r.status);
            return r.json();
        }).then(function (d) {
            if (timer) clearTimeout(timer);
            done(_ccCleanVersionData(d));
        }).catch(function () {
            if (timer) clearTimeout(timer);
            done(null);
        });
    } catch (e) { done(null); }
}

/* ★ dev366：并行查【所有启用源】，取最高版本。
   旧实现是「按顺序试，第一个成功就停」——镜像源只要返回了同版本就终止，
   排在后面的源（比如临时测试源、或备用镜像发布了更高版本）永远不会被请求。
   用户实测：“加了测试源也看不到更新”，根因就在这。 */
function _ccProbeAll(cb) {
    _ccUpdateSources(function (list) {
        var enabled = (list || []).filter(function (s) { return s && s.enabled !== false && s.url; });
        if (!enabled.length) { try { cb(null); } catch (e) {} return; }
        var pending = enabled.length, best = null, results = [], finished = false;
        function finish() {
            if (finished) return; finished = true;
            /* 一个都没查到时 → 按安装渠道兜底 */
            try { cb(best ? { data: best.data, name: best.name, results: results } : null); } catch (e) {}
        }
        enabled.forEach(function (src) {
            _ccFetchVersion(src.url, function (d) {
                results.push({ name: src.name, url: src.url, version: (d && d.version) || '', ok: !!d });
                if (d && (!best || _ccVerCmp(d.version, best.data.version) > 0)) best = { data: d, name: src.name };
                if (--pending === 0) finish();
            });
        });
        /* 总兜底：即便个别源因网络挂住，也不能让检查卡死 */
        setTimeout(function () { pending = 0; finish(); }, 9000);
    });
}

/* 对外：检查并处理（发现更高版本才提示） */
function _ccCheckVersionMulti(cb) {
    _ccProbeAll(function (r) {
        if (r && r.data) _handleVersionData(r.data, r.name);
        else _checkVersionFrom(_ccVersionUrlForChannel(), true);
        try { cb && cb(r); } catch (e) {}
    });
}

/* 对外：只探测并回报结果（设置页「立即检查更新」用，不改 UI 状态） */
function _ccCheckVersionNow(cb) {
    _ccProbeAll(function (r) {
        var best = r && r.data ? String(r.data.version) : '';
        var out = {
            currentVersion: EXT_VERSION,
            installType: _ccInstallType,
            channel: _ccIsStoreInstall() ? 'store' : 'github',
            bestVersion: best,
            bestSource: r ? r.name : '',
            hasUpdate: best ? (_ccVerCmp(best, EXT_VERSION) > 0) : false,
            results: r ? r.results : []
        };
        try { cb && cb(out); } catch (e) {}
    });
}
function checkVersion() { _ccCheckVersionMulti(); }
function _checkVersionFrom(_vurl, _allowFallback) {
    fetch(_vurl + '?t=' + Date.now())
        .then(function(r) { return r.json(); })
        .then(function(data) {
            if (!data || !data.version) return;
            _handleVersionData(data, 'legacy');
        })
        .catch(function() {
            if (_allowFallback) {
                /* ★ dev365：兜底不再写死 /chatcrx/version.json（那是商店版文件），
                   按安装渠道回落到对应版本文件；失败再试另一个渠道。 */
                var other = _ccIsStoreInstall() ? CC_VERSION_GITHUB : CC_VERSION_STORE;
                fetch(other + '?t=' + Date.now())
                    .then(function(r2) { return r2.json(); })
                    .then(function(d2) { if (d2 && d2.version) _handleVersionData(d2, 'fallback'); })
                    .catch(function() {});
            }
        });
}
/* ★ dev353：版本数据处理（多源检查器与旧单源逻辑共用）
   ★★ dev365：判断从「不相等」改成【语义比较】。
   旧写法 String(data.version) !== EXT_VERSION 会把「服务器版本比我旧」也当成有更新，
   于是 2.7.1.1 的用户会被提示去更新到 2.7.1（实际是降级）。
   现在只有【服务器版本更高】才提示。 */
function _handleVersionData(data, srcName) {
    try {
        data = _ccCleanVersionData(data);
        if (!data) return;
        var cmp = _ccVerCmp(data.version, EXT_VERSION);
        var hasUpdate = cmp > 0;
        /* ★ dev365：服务器版本【比本机低】时绝不提示 —— 那是降级，不是更新。
           这一条是「2.7.1.1 用户被提示升级到 2.7.1」的根因修复。 */
        if (cmp < 0) {
            try { chrome.storage.local.remove(['cm_important_update', 'cm_pending_update'], function(){}); } catch(e){}
            return;
        }
        var forceNotify = data.forceNotify === true;
        /* ★ 2026-12-20：forceNotify 只允许「服务器版本确实更高」时生效。
           之前版本相同也强弹，用户已是 2.7.2.2 却被要求更新到 2.7.2.2。 */
        if (!hasUpdate) {
            forceNotify = false;
        }
        if (!hasUpdate && !forceNotify) {
            // 版本已最新，清除残留的更新提示（含 7 天有效期的待提示快照）
            try { chrome.storage.local.remove(['cm_important_update', 'cm_pending_update'], function(){}); } catch(e){}
            return;
        }
        /* ★ dev372：浏览器自己管更新时，扩展【不再弹横幅】。
           场景：① 商店安装 → 商店自己会提示，扩展重复弹是噪音
                 ② 外部更新通道（CRX + update_url）→ 浏览器后台静默升级，
                    扩展再弹「有新版本」是多余的
           只静默记一份「服务器上的最新版」，供设置页显示。 */
        if (_ccBrowserManagesUpdate()) {
            try {
                chrome.storage.local.remove('cm_important_update', function(){});
                chrome.storage.local.set({ cc_latest_version: {
                    version: String(data.version), at: Date.now(),
                    managed: true, source: srcName || ''
                } });
            } catch (e) {}
            console.log('[BG][update] 浏览器自动更新接管（不弹横幅）服务器最新版=' + data.version);
            return;
        }
        var important = data.important === true;
        var latestVersion = hasUpdate ? data.version : EXT_VERSION;
        /* ★ dev367：下载落点按【安装渠道】决定
           · 商店安装 → 商店页（商店自己更新）
           · 解压/开源 → CodeChat 镜像（可配合 Windows 外部更新通道全自动安装）
           version.json 自带 url 时以它为准。 */
        var _dlUrl = data.url || '';
        if (!_dlUrl) {
            _dlUrl = _ccIsStoreInstall()
                ? 'https://microsoftedge.microsoft.com/addons/detail/chcemeffmjfjcmekjdoobbbbhficellf'
                : (CC_DOWNLOAD_CRX || CC_SERVER + '/codechat-latest.crx');
        }
        var msgPayload = {
            type: 'version_update',
            currentVersion: EXT_VERSION,
            latestVersion: latestVersion,
            updateUrl: _dlUrl,
            message: data.message || '新版本可用',
            important: important,
            source: srcName || ''
        };
        if (important) notifyImportantUpdate(data);
        /* ★ dev366：横幅只发给社区页 → 用户在官网/pickcat 上永远看不到更新提示。
           改成所有 CodeChat 界面（社区 / 官网 / pickcat / K4）。 */
        chrome.tabs.query({ url: [
            'https://shequ.codemao.cn/*',
            'https://kitten4.codemao.cn/*',
            'https://kn.codemao.cn/*',
            'https://shequ.pickcat.com/*', 'https://pickcat.dao3.fun/*',
            CC_SERVER + '/*'
        ] }, function(tabs) {
            (tabs || []).forEach(function(tab) {
                if (tab.id) chrome.tabs.sendMessage(tab.id, msgPayload).catch(function(){});
            });
        });
        /* 同时存一份，面板后来才初始化时也能补显示 */
        if (hasUpdate) {
            try {
                chrome.storage.local.set({ cm_pending_update: {
                    version: latestVersion, message: msgPayload.message,
                    url: msgPayload.updateUrl, important: important, at: Date.now()
                } });
            } catch (e) {}
        }
        console.log('[BG][update] 源=' + (srcName || '?') + ' 当前=' + EXT_VERSION + ' 最新=' + latestVersion);
    } catch (e) {}
}

// ===== 启动浏览器时自动检测/刷新协作招募邀请码（2026-09-12）=====
// 背景：邀请码只有作者本人读得到。作者不打开编程猫页 → 插件不会刷新 → 服务器快照过期 → 别人加入失败。
// 做法：浏览器启动时若没有已打开的编程猫页，静默开一个编程猫社区页（内容脚本加载后会立即检测并刷新），
//      并用系统通知汇报进度；用户可在扩展设置关闭（cm_auto_refresh_invite）。
// 只在 onStartup 触发，且同一分钟内不重复。
var _inviteAutoCheckAt = 0;
var _inviteAutoOpenedTabId = null; // 启动时自动打开的编程猫页（检测完后若用户没在用就关掉）

/* ★ 2026-11-03 用户要求（重新定义双身份）：
   「现在每次不是会进入浏览器的时候自动打开编程猫社区检查邀请码更新吗？
     现在也自动打开pickcat，然后同时检查两个网站是否都有有效登录态，如果有就更新身份。」
   ⇒ 启动时并行做两件事：
     ① 打开编程猫社区页（原有邀请码检测）
     ② 打开 pickcat 页 → 两站登录态各自断言 → 合并到同一个 ccUid。
   两侧都用**后台标签页**（active:false），不抢用户焦点。 */
var _ccDualCheckAt = 0;
var _ccDualOpenedTabId = null;
function autoOpenPickcatForDualIdentity() {
    if (Date.now() - _ccDualCheckAt < 60000) return;
    _ccDualCheckAt = Date.now();
    // 已有 pickcat 标签页就不用再开（内容脚本会自己断言）
    chrome.tabs.query({ url: ['https://shequ.pickcat.com/*', 'https://pickcat.dao3.fun/*'] }, function (tabs) {
        if (tabs && tabs.length) {
            console.log('[CC][双身份] 已有 pickcat 页 tab=' + tabs[0].id);
            return;
        }
        chrome.tabs.create({ url: 'https://shequ.pickcat.com/', active: false }, function (tab) {
            if (chrome.runtime.lastError || !tab || !tab.id) return;
            _ccDualOpenedTabId = tab.id;
            console.log('[CC][双身份] 已静默打开 pickcat 页用于登录态检查 tab=' + tab.id);
        });
    });
}
/* ★ 2026-11-03：双站登录态一起检查 —— 后台直接读两个站点的 cookie（不依赖页面打开），
   一次性向服务器断言（/api/cc/assert/auto），服务器把两侧合并到同一个 ccUid 并签发会话。 */
function _ccGetCookieValue(url, name, cb) {
    chrome.cookies.get({ url: url, name: name }, function (ck) {
        if (!chrome.runtime.lastError && ck && ck.value) return cb(ck.value);
        cb('');
    });
}
function autoCheckDualIdentity() {
    /* ★ 2026-12-19 全面挑战码：不再调用 assert/auto、不上传任何 cookie。
       这里只做「已有会话的续签 + 信息同步」：有有效 token → /cc/session/renew；没有 → 静默跳过，
       等用户在引导页/面板主动做挑战码 + 人机验证（换账号/首次登录都必须挑战码）。 */
    try {
        fetch(CC_API + '/cc/session/renew', {
            method: 'POST', credentials: 'include',
            headers: { 'Content-Type': 'application/json', 'X-CC-Build': _CC_BUILD },
            body: '{}'
        }).then(function (r) { return r.json().catch(function () { return null; }); })
        .then(function (d) {
            if (d && d.success && d.token) {
                _ccWriteAuthCookies(d.token, d.ccUid);
                try { _ccLoadUidMap(); } catch (eMap) {}
                try { chrome.storage.local.set({ cc_token: d.token, ccUid: String(d.ccUid || '') }, function () {}); } catch (e) {}
                console.log('[CC][双身份] 会话续签成功 ccUid=' + d.ccUid);
                try {
                    if (typeof ensureBackgroundLogin === 'function') ensureBackgroundLogin(function () {});
                } catch (e3) {}
            } else {
                console.log('[CC][双身份] 无有效会话（code=' + (d && d.code) + '），等待挑战码登录');
            }
        }).catch(function (e) { console.log('[CC][双身份] 续签网络失败: ' + (e && e.message)); });
    } catch (e) {}
}

function autoOpenCodemaoForInviteRefresh() {
    if (Date.now() - _inviteAutoCheckAt < 60000) return;
    _inviteAutoCheckAt = Date.now();
    chrome.storage.local.get('cm_auto_refresh_invite', function(r) {
        if (r && r.cm_auto_refresh_invite === false) { console.log('[BG][邀请码] 已关闭自动维护，跳过启动检测'); return; }
        var urls = ['https://shequ.codemao.cn/*', 'https://kitten4.codemao.cn/*', 'https://kn.codemao.cn/*', 'https://www.codemao.cn/*', 'https://creation.codemao.cn/*', 'https://create.codemao.cn/*'];
        chrome.tabs.query({ url: urls }, function(tabs) {
            // ★ 2026-09-13：不再弹“正在检测”通知（只在真的刷新了才通知，见 invite_refresh_result）
            if (tabs && tabs.length) {
                // ★ 只认注入了 content script 的宿主；别回退 tabs[0]（www/creation 页没有脚本，消息会石沉大海→检测静默失效）
                var target = _pickCodemaoTab(tabs);
                if (target && target.id) {
                    try { chrome.tabs.sendMessage(target.id, { type: 'invite_refresh_now' }).catch(function(){}); } catch(e) {}
                    console.log('[BG][邀请码] 已有编程猫页，触发即时检测 tab=' + target.id);
                    return;
                }
            }
            /* ★ 2026-11-07：没 shequ 页但有其它编程猫页时，不再静默开新页（用户反感）。
               跳过本轮检测，下次用户自己打开社区页时自然会触发。 */
            if (tabs && tabs.length) { console.log('[BG][邀请码] 无社区页但有其它编程猫页，跳过自动开页'); return; }
            chrome.tabs.create({ url: 'https://shequ.codemao.cn/', active: false }, function(tab) {
                if (chrome.runtime.lastError) return;
                if (tab && tab.id) _inviteAutoOpenedTabId = tab.id;
                console.log('[BG][邀请码] 已静默打开编程猫社区页用于检测 tab=' + (tab && tab.id));
            });
        });
    });
}

// ★ 2026-09-22：有人卡在「邀请码还没取到」时立刻取码（绕开 60s 启动节流，但 30s 内不重复）
var _inviteAskKickAt = 0;
function _kickInviteRefresh() {
    if (Date.now() - _inviteAskKickAt < 30000) return;
    _inviteAskKickAt = Date.now();
    _inviteAutoCheckAt = 0;
    try { autoOpenCodemaoForInviteRefresh(); } catch (e) {}
}

// 启动时检查登录和版本
chrome.runtime.onStartup.addListener(function() {
    setupKeepalive();
    checkLogin();
    updateBadge(_wsStatus);
    autoOpenCodemaoForInviteRefresh();
    /* ★ 2026-11-03：同时打开 pickcat 并检查两个站点的登录态 */
    autoOpenPickcatForDualIdentity();
    autoCheckDualIdentity();
    _healOrphanTabs('browser-start');
});
chrome.runtime.onInstalled.addListener(function(details) {
    setupKeepalive();
    checkLogin();
    /* 引导页由 _ccMaybeOpenOnboarding 统一处理（见下方），此处不再重复打开 */
    updateBadge(_wsStatus);
    /* ★ 2026-11-03：扩展更新/重载时也做一次双站登录态检查（否则用户得重启浏览器才生效） */
    try { autoCheckDualIdentity(); } catch (e) {}
    try { autoOpenPickcatForDualIdentity(); } catch (e) {}
    // ★ 2026-09-12：扩展重载后先清掉“自动刷新冷却”，否则连着重载两次时第二次会被冷却挡住，
    //   页面就一直是旧脚本（面板状态不更新 = 用户看到的“状态不匹配”）。
    try { chrome.storage.local.remove('cm_heal_at', function() { _healOrphanTabs('onInstalled'); }); } catch(e) { _healOrphanTabs('onInstalled'); }
    // 扩展更新/重载时,自动刷新所有 CodeChat 相关的标签页,确保新版内容脚本生效
    try {
        // ★ 2026-09-17 用户要求：不再自动刷新 Kitten4/kn 页面——人家可能正在编辑没保存，一刷就炸。
        // ★ 2026-11-01：加 pickcat（CC 层面板需要新 content script 生效）
        var _ccUrls = ['*://shequ.codemao.cn/*', '*://' + CC_HOST + '/*', '*://shequ.pickcat.com/*', '*://pickcat.dao3.fun/*'];
        chrome.tabs.query({ url: _ccUrls }, function(tabs) {
            (tabs || []).forEach(function(t) { if (t && t.id) { try { chrome.tabs.reload(t.id); } catch(_e) {} } });
        });
    } catch(_e) {}
    // ★ 2026-09-21：Chrome 没有「扩展自己固定到工具栏」的接口（浏览器不允许脚本改工具栏），
    //   所以每次装到新版本都提醒一次，用户点一下拼图图标固定即可。
    try {
        var _manifestV = chrome.runtime.getManifest().version;
        chrome.storage.local.get('cm_pin_hint_v', function (r) {
            if (r && r.cm_pin_hint_v === _manifestV) return;
            try { chrome.storage.local.set({ cm_pin_hint_v: _manifestV }); } catch (e) {}
            try {
                chrome.notifications.create('cm-pin-reminder', {
                    type: 'basic',
                    iconUrl: 'icon128.png',
                    title: 'CodeChat 已更新到 ' + _manifestV,
                    message: '点浏览器右上角的拼图图标，把 CodeChat 固定到工具栏，之后点一下就能直接打开面板。',
                    priority: 2,
                    requireInteraction: true
                });
            } catch (e) {}
        });
    } catch (e) {}

    /* ══════════════════════════════════════════════════════════════════
       ★ 2026-11-05 首次安装引导页（/welcome/）
       规则：全新安装弹一次；引导页大改版（版本号 +1）再弹一次；
       老用户从 2.6.7 升级上来 —— 2.6.7 的 background.js 里没有这段逻辑，
       所以他们不会被打扰（cc_onboard_ver 不存在 + reason==='update' ⇒ 判定为「曾装过」）。
       ══════════════════════════════════════════════════════════════════ */
    try { _ccMaybeOpenOnboarding(details); } catch (e) {}

});

/* ══════════════════════════════════════════════════════════════════
   ★ 2026-11-05 引导页触发逻辑
   ══════════════════════════════════════════════════════════════════ */
var CC_ONBOARD_VER = 1;                 /* 引导页内容大改时 +1，老用户会再看一次 */
/* ★ 2026-12-06：引导页已迁移到扩展本地（云端 /welcome/ 已下线为 404）。
   本地页面不依赖网络，且能直接调 chrome.* API。 */
var CC_ONBOARD_URL = chrome.runtime.getURL('welcome/index.html');

function _ccMaybeOpenOnboarding(details) {
    var reason = (details && details.reason) || '';
    if (reason !== 'install' && reason !== 'update') return;
    /* ★ 2026-12-04：改成查三个键，未授权时无视版本号强制弹一次 */
    chrome.storage.local.get(['cc_onboard_ver', 'cc_onboard_seen', 'cc_consent'], function (r) {
        r = r || {};
        var seen = r.cc_onboard_ver;
        var consented = !!(r.cc_consent && r.cc_consent.cookies);

        /* ══════════════════════════════════════════════════════════
         * ★ 不再自动打开 /welcome/ 标签页（2026-12-06）
         *
         * 原因：content.js 现在会在页面内注入授权面板，
         * 如果这里再自动开一个引导页标签，用户会同时看到两个入口
         * —— 「一次性跳出来两个引导页」。
         *
         * 现在分工：
         *   · 授权 → 面板内完成（不跳页、不抢焦点，符合 onboarding.md
         *     「Postpone nonessential setup flows」）
         *   · 完整引导（双身份/主题/主页）→ 用户主动从帮助菜单打开
         * ══════════════════════════════════════════════════════════ */
        /* ★ 授权/安全设置都在**本地引导页**里完成（不是云端）。
           仅首次安装打开；后续更新不弹，
           缺什么在面板内补什么（onboarding.md：延后非必要设置）。 */
        if (!consented) {
            console.log('[BG][onboard] 未授权');
            /* 只有全新安装才自动弹本地引导页 */
            if (reason === 'install') {
                try { chrome.tabs.create({ url: CC_ONBOARD_URL, active: true }); } catch (eT) {}
            }
            try {
                chrome.storage.local.set({ cc_onboard_ver: CC_ONBOARD_VER, cc_onboard_at: Date.now() });
            } catch (e0) {}
            return;
        }

        if (reason === 'install') {
            if (seen === CC_ONBOARD_VER) return;
        } else {
            if (seen === undefined && r.cc_onboard_seen === undefined) return;
            if (seen === CC_ONBOARD_VER) return;
        }
        /* 先写标记再弹 —— 异常时不会反复弹 */
        var patch = { cc_onboard_ver: CC_ONBOARD_VER, cc_onboard_at: Date.now() };
        if (reason === 'install') patch.cc_onboard_seen = 1;
        try { chrome.storage.local.set(patch, function () {
            try { chrome.tabs.create({ url: CC_ONBOARD_URL, active: true }); } catch (e2) {}
        }); } catch (e) {}
    });
}
/* 帮助菜单里手动打开引导页（用户自己找得到入口） */
function _ccOpenOnboardingManual() {
    try { chrome.tabs.create({ url: CC_ONBOARD_URL, active: true }); } catch (e) {}
}

function checkLogin() {
    /* ★ 2026-12-12：身份可能已经从别处恢复过（currentUser 非空）。
       这时也要保证「已登记身份」——早返回会让 onopen 那次被跳过的登记永远补不上。 */
    if (currentUser) { _kickOnlineAfterRestore('checkLogin:cached'); return; }
    Promise.all([restoreUserFromStorage(), restoreK4Projects(), _restoreSendQueue()]).then(function(results) {
        if (results[0] && currentUser) {
            connectWS();
            /* ★ 2026-12-12：身份恢复完成 —— 若 onopen 已经先跑过（当时 currentUser 还是 null，
               那次身份登记被跳过了），这里必须把 user_online 补上。
               不然这条连接会一直停在「未认证」，服务端不投递任何新消息。 */
            _kickOnlineAfterRestore('restore');
        }
    });
}

// 收集编程猫相关域名的 cookie 字符串
function getCodemaoCookieString(callback) {
    var allCookies = [];
    var cookieDomains = ['https://api.codemao.cn', 'https://api-creation.codemao.cn', 'https://shequ.codemao.cn', 'https://codemao.cn', 'https://kitten4.codemao.cn'];
    var cookieDone = 0;
    var domainResults = []; // 诊断：每个域名取到的数量
    var _cbOnce = false;    // ★ 2026-09-16：保证回调只发一次（原来某个域没权限/挂起时回调永远不发，调用方干等）
    var _rawTried = false, _emitted = false;
    function _finish(reason) {
        if (_cbOnce) return;
        _cbOnce = true;
        // ★ 2026-09-17 兜底：逐域 getAll({url}) 没拿到任何 cookie 时，再用 getAll({}) 按域名过滤抓一次
        //   （某些 Chrome 版本/权限状态下 url 过滤会返回空）
        if (!allCookies.length && !_rawTried) {
            _rawTried = true;
            try {
                chrome.cookies.getAll({}, function(all) {
                    try {
                        (all || []).forEach(function(c) {
                            if (!/(^|\.)codemao\.cn$/i.test(String(c.domain || '').replace(/^\./, ''))) return;   // 安全修复：只收编程猫域，别把其它站点 cookie 一起发给服务器
                            if (!allCookies.some(function(x){ return x.name === c.name && x.value === c.value; })) allCookies.push(c);
                        });
                        domainResults.push({ domain: '(getAll-raw)', count: allCookies.length });
                    } catch(e) {}
                    _emit(reason + '+raw');
                });
                return;
            } catch(e) { domainResults.push({ domain: '(getAll-raw)', count: 0, err: 'throw' }); }
        }
        _emit(reason);
    }
    function _emit(reason) {
        if (_emitted) return;
        _emitted = true;
        var cookieStr = allCookies.map(function(c){ return c.name + '=' + c.value; }).join('; ');
        console.log('[BG][Cookie] 逐域统计:', JSON.stringify(domainResults), reason ? ('(' + reason + ')') : '');
        console.log('[BG][Cookie] 总cookie数:', allCookies.length, '总长度:', cookieStr ? cookieStr.length : 0);
        try { callback(cookieStr, domainResults); } catch(e) {}
    }
    cookieDomains.forEach(function(url) {
        function _bump() {
            cookieDone++;
            if (cookieDone === cookieDomains.length) _finish('all');
        }
        try {
            chrome.cookies.getAll({ url: url }, function(cookies) {
                try {
                    if (chrome.runtime.lastError) {
                        domainResults.push({ domain: url, count: 0, err: String((chrome.runtime.lastError && chrome.runtime.lastError.message) || '').slice(0, 80) });
                    } else if (cookies) {
                        cookies.forEach(function(c) {
                            if (!allCookies.some(function(x){ return x.name === c.name && x.value === c.value; })) allCookies.push(c);
                        });
                        domainResults.push({ domain: url, count: cookies.length });
                    } else {
                        domainResults.push({ domain: url, count: 0 });
                    }
                } catch(e) {}
                _bump();
            });
        } catch(e) {
            domainResults.push({ domain: url, count: 0, err: 'throw' });
            _bump();
        }
    });
    // 保险丝：不管哪个域卡住，1.5 秒后一定把已拿到的 cookie 交出去
    setTimeout(function() { _finish('timeout'); }, 1500);
}

// ===== relay 目标页"活着"登记表（content script 心跳）=====
var _liveContentTabs = {};
function _pickCodemaoTab(tabs) {
    /* ★ 2026-10-17 只认编程猫社区页（shequ）：K4/作品页上下文拿不到社区登录态，
       只有 K4 开着时转发过去 = 无响应（招募发布/背包获取都栽过）。没有 shequ 时调用方会自动开页。 */
    var ok = (tabs || []).filter(function(t) { return t && /shequ\.codemao\.cn/.test(t.url || ''); });
    if (!ok.length) return null;
    // 优先心跳过的（脚本确实活着的）；都没有再退回第一个（配合 relay 里的 1.6s 孤儿自愈）
    return ok.filter(function(t) { return _liveContentTabs[t.id]; })[0] || ok[0];
}
try {
    chrome.tabs.onRemoved.addListener(function(tid) { delete _liveContentTabs[tid]; delete _k4ReadyTabs[tid]; });
    chrome.tabs.onUpdated.addListener(function(tid, info) { if (info && info.status === 'loading') { delete _liveContentTabs[tid]; delete _k4ReadyTabs[tid]; } });
} catch(e) {}

// ===== 官网加入协作 relays：转发到编程猫页面的 content script 用本人登录态直连 =====
var _pendingRecruitJoins = {};
var _recruitJoinCbSeq = 0;
function relayRecruitJoin(msg, sendResponse) {
    var cbId = 'rj_' + (++_recruitJoinCbSeq);
    var answered = false;
    function finish(o) { if (answered) return; answered = true; try { sendResponse(o); } catch(e) {} }
    _pendingRecruitJoins[cbId] = finish;
    // 兜底超时（目标页脚本孤儿时给前端明确答复）
    setTimeout(function() {
        if (answered) return;
        delete _pendingRecruitJoins[cbId];
        finish({ success: false, msg: '插件未响应：请刷新一个编程猫页面（shequ.codemao.cn）后重试' });
    }, 14000);
    var urls = ['https://shequ.codemao.cn/*', 'https://kitten4.codemao.cn/*', 'https://www.codemao.cn/*', 'https://creation.codemao.cn/*', 'https://create.codemao.cn/*', 'https://kn.codemao.cn/*'];
    chrome.tabs.query({ url: urls }, function(tabs) {
        function buildMsg() { return { type: 'recruitment_join_browser', inviteCode: msg.inviteCode, workId: msg.workId, userId: msg.userId, _cbId: cbId }; }
        function openFresh() {
            delete _pendingRecruitJoins[cbId];
            _pendingRecruitJoins[cbId] = finish;
            autoOpenCodemaoAndRetry(buildMsg, cbId, _pendingRecruitJoins, '编程猫社区页面已自动打开，加载完成后请重新点击「加入协作」（若长时间无响应请确认已登录编程猫）');
        }
        // 优先 shequ / kitten4（一定注入了招募模块）
        var target = _pickCodemaoTab(tabs);
        if (!target) { openFresh(); return; }
        try {
            chrome.tabs.sendMessage(target.id, buildMsg(), function() {
                // content script 通过 recruitment_join_done 异步回传结果；此处忽略 lastError
                if (chrome.runtime.lastError) { /* 等待 recruitment_join_done；下面有孤儿自愈 */ }
            });
        } catch(e) {
            delete _pendingRecruitJoins[cbId];
            finish({ success: false, msg: '转发失败: ' + e.message });
            return;
        }
        // ★ 孤儿自愈：1.6 秒没回话 → 新开一个社区页继续（不动用户当前页面）
        setTimeout(function() {
            if (answered) return;
            console.log('[BG][官网加入] 目标页 content script 无响应 → 改用新开社区页继续');
            openFresh();
        }, 1600);
    });
}

// ===== 官网「获取我的作品」relays：转发到编程猫页面的 content script 取当前用户ID =====
var _pendingGetMyWorks = {};
var _getMyWorksCbSeq = 0;
function relayGetMyWorks(msg, sendResponse) {
    var cbId = 'gmw_' + (++_getMyWorksCbSeq);
    _pendingGetMyWorks[cbId] = sendResponse;
    var urls = ['https://shequ.codemao.cn/*', 'https://www.codemao.cn/*', 'https://kitten4.codemao.cn/*', 'https://kn.codemao.cn/*', 'https://creation.codemao.cn/*', 'https://create.codemao.cn/*'];
    chrome.tabs.query({ url: urls }, function(tabs) {
        if (!tabs || !tabs.some(function(t){ return /shequ\.codemao\.cn/.test(t.url || ''); })) {
            // 没有编程猫页面 → 自动打开并在加载完成后自动重试
            autoOpenCodemaoAndRetry(function() {
                return { type: 'get_my_works_browser', _cbId: cbId };
            }, cbId, _pendingGetMyWorks, '编程猫社区页面已自动打开，加载完成后请重新点击「获取我的作品」');
            return;
        }
        var target = _pickCodemaoTab(tabs);
        try {
            chrome.tabs.sendMessage(target.id, { type: 'get_my_works_browser', _cbId: cbId }, function() {
                if (chrome.runtime.lastError) { /* 等待 get_my_works_done */ }
            });
        } catch(e) {
            delete _pendingGetMyWorks[cbId];
            try { sendResponse({ success: false, msg: '转发失败: ' + e.message }); } catch(e2) {}
        }
    });
}

// ===== 背包 relays（官网「从我的背包获取」/「获取到背包」）：转发到编程猫页 content script 用本人登录态直连 =====
// ⚠️ 不能在 SW 里直接带 cookie 调 api.codemao.cn —— 实测 SW 读不到编程猫会话 cookie（见 join_by_code 注释），
//    必须落到编程猫页面上下文 fetch credentials:'include'（K4 编辑器自己就是这么调的）。
var _pendingBackpack = {};
var _backpackCbSeq = 0;
// ══════════════════════════════════════════════════════════════════
// ★ 2026-10-17【bcmp 真积木渲染 · 中继】
//   bcmp 里只有积木类型和槽位、没有样式，能画对的只有编程猫编辑器自己的 Blockly。
//   所以：content.js（shequ 页，已拿到 bcmp）→ SW → **kitten4 编辑器页** → {html,css,w,h}
//        → 回传给官网，官网随发布请求一起入库，之后所有人看到的都是真积木。
//   ★ 必须转给 kitten4 页：shequ 页面没有 Blockly，转过去只会得到「渲染器还没就绪」。
//   ★ 没有开着的编辑器页就**如实失败**：官网退回文字脚本，不假装渲染成功。
var _pendingBcmpRender = {};
var _bcmpRenderSeq = 0;
/* ★ 2026-10-18：编辑器就绪表 + 自动开页等待表。
   _k4ReadyTabs[tabId] = ts —— 该编辑器页的 content script 报过「Blockly 就绪」；
   _bcmpAutoOpen[cbId] = {tabId, xmls, bcmp} —— 为它自动开的编辑器页，就绪后转发。 */
var _k4ReadyTabs = {};
var _bcmpAutoOpen = {};

function _forwardBcmpRender(tabId, cbId, xmls, bcmp) {
    try {
        chrome.tabs.sendMessage(tabId, { type: 'osb_render_bcmp', xmls: xmls || [], xml: String((xmls && xmls[0]) || ''), bcmp: bcmp || null, _cbId: cbId }, function () {
            void chrome.runtime.lastError;   /* 回执靠 osb_render_bcmp_done */
        });
        return true;
    } catch (e) {
        return false;
    }
}

function relayBcmpRender(xmls, sendResponse, bcmp) {
    var cbId = 'bcr_' + (++_bcmpRenderSeq);
    _pendingBcmpRender[cbId] = sendResponse;
    // 多段要逐段渲染；没开编辑器页时会**自动开一个**（加载+Blockly 冷启动 10s+），兜底放到 45s
    setTimeout(function () {
        if (!_pendingBcmpRender[cbId]) return;
        delete _pendingBcmpRender[cbId];
        delete _bcmpAutoOpen[cbId];
        try { sendResponse({ ok: false, error: '编辑器渲染超时：刚自动打开了编程猫编辑器页，请等它加载完再试一次' }); } catch (e) {}
    }, 45000);
    chrome.tabs.query({ url: ['https://kitten4.codemao.cn/*', 'https://kn.codemao.cn/*'] }, function (tabs) {
        /* 优先「活着」的编辑器页（content script 已注入、Blockly 已加载） */
        var t = (tabs || []).filter(function (x) { return x && x.id != null; })
            .sort(function (a, b) {
                return (_k4ReadyTabs[b.id] ? 1 : 0) - (_k4ReadyTabs[a.id] ? 1 : 0);
            })[0] || null;
        if (t) {
            if (!_forwardBcmpRender(t.id, cbId, xmls, bcmp)) {
                delete _pendingBcmpRender[cbId];
                try { sendResponse({ ok: false, error: '转发失败' }); } catch (e2) {}
            }
            return;
        }
        /* ★ 2026-10-18（用户要求：「就算不开启，也应该自动打开」）：没有编辑器页就静默开一个。
           kitten4 裸 URL 就会加载编辑器 + Blockly（实测 title=全新源码编辑器、mainWorkspace 就绪），
           开在后台不抢焦点；等 content script 报 k4_editor_ready 再把渲染任务转发过去。 */
        try {
            chrome.tabs.create({ url: 'https://kitten4.codemao.cn/', active: false }, function (tab) {
                if (chrome.runtime.lastError || !tab || !tab.id) {
                    delete _pendingBcmpRender[cbId];
                    try { sendResponse({ ok: false, error: '没找到编程猫代码页，自动打开编辑器页也失败了' }); } catch (e2) {}
                    return;
                }
                _bcmpAutoOpen[cbId] = { tabId: tab.id, xmls: xmls || [], bcmp: bcmp || null };
                console.log('[BG][bcmpRender] 无编辑器页，已自动打开 tab=' + tab.id);
                /* 万一就绪信号来之前页面已经好了（极端情况），晚一秒再补转发一次 */
                setTimeout(function () {
                    if (_bcmpAutoOpen[cbId] && _k4ReadyTabs[tab.id] && _pendingBcmpRender[cbId]) {
                        var job = _bcmpAutoOpen[cbId];
                        delete _bcmpAutoOpen[cbId];
                        _forwardBcmpRender(job.tabId, cbId, job.xmls, job.bcmp);
                    }
                }, 2000);
            });
        } catch (e3) {
            delete _pendingBcmpRender[cbId];
            try { sendResponse({ ok: false, error: '自动打开编辑器页失败: ' + e3.message }); } catch (e4) {}
        }
    });
}

/* ★ 2026-10-19 排查用日志（与官网 __ccOsbLog / codechat-site.js 的 _ccLog 配套）
 *   开关：官网页面 Console 执行 localStorage.setItem('ccosbdebug','1') 即可
 *   （官网与扩展同属一个浏览器 profile，官网页面上设的 localStorage 扩展侧读得到）
 *   ★★ 必须定义在**文件顶层**：relayBackpackBrowser() 是顶层函数，会被 osb_get 链路调用；
 *      之前把它放在 chrome.runtime.onMessage 监听器内部，导致顶层函数访问不到
 *      → ReferenceError: _ccOsbBgLog is not defined → 抛异常 → sendResponse 再也没被调用
 *      → 网页收不到回包，只能干等到超时。这就是「秒完成但一直转圈」的真凶。 */
function _ccOsbBgLog(tag, detail) {
    try {
        var on = false;
        try { on = !!localStorage.getItem('ccosbdebug'); } catch (e) {}
        if (!on) return;
        console.log('[CC-OSB·bg·' + tag + '] ' + detail);
    } catch (e) {}
}
/* ★★★ 关键防呆（2026-10-19 踩坑后加）：
 *   上一轮 `_ccOsbBgLog` 定义错了作用域 → 顶层 relayBackpackBrowser 调用它时
 *   抛 ReferenceError → **sendResponse 再也没执行** → 网页收不到回包，一直转圈到超时。
 *   也就是说「一行日志代码搞挂了整个功能」。所以：
 *     ① 日志函数必须在顶层（本文件已修好）；
 *     ② 调用点一律包一层 try/catch，**日志永远不能影响业务**。
 *   这个包装器专门给扩展用；参数化函数名，以后加日志都用它。 */
function _ccSafeLog(fn) {
    return function () {
        try { fn.apply(null, arguments); } catch (e) { /* 日志失败静默，绝不影响业务 */ }
    };
}
var _ccOsbBgLogSafe = _ccSafeLog(_ccOsbBgLog);
function relayBackpackBrowser(browserType, doneType, extra, sendResponse) {
    var cbId = 'bp_' + (++_backpackCbSeq);
    _pendingBackpack[cbId] = sendResponse;
    var _fallbackDone = false;
    var _fallback = function () {
        if (_fallbackDone) return;
        if (!_pendingBackpack[cbId]) return;
        _fallbackDone = true;
        delete _pendingBackpack[cbId];
        try { sendResponse({ success: false, msg: '扩展没有收到编程猫页面的回应：请确认插件已启用、已登录编程猫，并刷新过编程猫社区页（shequ.codemao.cn）后重试' }); } catch (e) {}
    };
    /* ★ 时序对齐：兜底 12s，必须早于官网遮罩的 15s，真实原因才能显示出来。
       覆盖：正常写入 3~4s；要自动开页时 7~10s。 */
    /* ★★★ 2026-11-09 修「背包角色被添加两遍」：旧兜底 12s，但自动开页+写入实际能要 15~20s
       → 兜底先报错 → 页面显示失败/重试 → 旧 relay 后续真写入成功 + 新 relay 又写一遍 = 双份。
       兜底拉长到 25s，且超时后丢弃旧回调（_pendingBackpack 删除后 *_done 不再落地）。 */
    setTimeout(_fallback, 25000);
    var urls = ['https://shequ.codemao.cn/*', 'https://www.codemao.cn/*', 'https://kitten4.codemao.cn/*', 'https://kn.codemao.cn/*', 'https://creation.codemao.cn/*', 'https://create.codemao.cn/*'];
    chrome.tabs.query({ url: urls }, function (tabs) {
        function buildMsg() {
            var m = { type: browserType, _cbId: cbId };
            if (extra) { for (var k in extra) { if (Object.prototype.hasOwnProperty.call(extra, k)) m[k] = extra[k]; } }
            return m;
        }
        function openFresh(why) {
            if (!_pendingBackpack[cbId]) return;
            delete _pendingBackpack[cbId];
            _pendingBackpack[cbId] = sendResponse;
            _ccOsbBgLogSafe('openfresh', why);
            autoOpenCodemaoAndRetry(function () { return buildMsg(); }, cbId, _pendingBackpack, '编程猫社区页面已自动打开，加载完成后请重试');
        }
        /* ★★ 2026-10-19 决定性修正：绝不因「无心跳」就开新页。
           你明明开着 shequ 页却收到自动开页，根因就是我这段之前按 _liveContentTabs 判孤儿
           但扩展一重载心跳表就清零 —— 健康的老页被误判成孤儿。
           正确做法：直接选一个候选页（_pickCodemaoTab 心跳优先但不强制），发消息；
           只有 sendMessage 真报 lastError（脚本确实死了）才自动开页。 */
        var _cand = _pickCodemaoTab(tabs);
        if (!_cand) {
            /* 一个编程猫页都没有 → 真的要开页 */
            openFresh('没有任何编程猫页 -> 开新页');
            return;
        }
        _ccOsbBgLogSafe('relay', '转发到已开通的页面 tabId=' + _cand.id + ' (url=' + (_cand.url || '').slice(0, 40) + ')');
        try {
            chrome.tabs.sendMessage(_cand.id, buildMsg(), function () {
                if (chrome.runtime.lastError) {
                    /* 脚本确实死了（页可能被丢弃/刷新中/未注入）→ 这时才开新页。
                       lastError 说明消息没送达 ⇒ 不可能重复添加，重发安全。 */
                    openFresh('目标页脚本无响应 -> 自动开新页: ' + chrome.runtime.lastError.message);
                } else {
                    _ccOsbBgLogSafe('ok', '已送达，等待 *_done（写入约 3~4 秒）');
                }
            });
        } catch (e) {
            delete _pendingBackpack[cbId];
            try { sendResponse({ success: false, msg: '转发失败: ' + e.message }); } catch (e2) {}
            return;
        }
        /* ★ 不做定时自动重发：消息已送达时 content script 正在写背包，重发会重复添加。 */
    });
}

/* ===== 2026-10-19 背包添加：后台直连 api.codemao.cn，不再经过任何编程猫页面 =====
 * 用户实测：明明开着编程猫还被自动开新页、或者要等十几秒 —— 全是「转发到标签页」带来的。
 * 实际上这就是 3 个普通 HTTP 调用（列分组、查素材、POST 添加），SW 带 host_permissions
 * 直接 fetch credentials 即可（sjDirectCall 同模式，线上已验证）。1~2 秒完成，
 * 没有页面依赖、没有孤儿问题、没有开页等待。 */
var BP_COOKIE_RULE_ID = 9010;   // 背包直连专用（9001/9002 已被播放器占用）
function _bpEnsureCookieRule(cb) {
    /* 读全部 codemao cookie 拼成 Cookie 串 → DNR 规则注入到 SW 发往 api.codemao.cn 的请求。
       SW 跨站 fetch 不带 SameSite=Lax cookie（Tabbit 实测 401），网络层注入绕开它。 */
    var DNR = chrome.declarativeNetRequest;
    if (!DNR) { cb(); return; }
    chrome.cookies.getAll({ domain: 'codemao.cn' }, function (cks) {
        var parts = [];
        try {
            (cks || []).forEach(function (c) { if (c && c.name && c.value) parts.push(c.name + '=' + c.value); });
        } catch (e) {}
        if (!parts.length) { cb(); return; }
        var rule = {
            id: BP_COOKIE_RULE_ID,
            priority: 1,
            action: {
                type: 'modifyHeaders',
                requestHeaders: [
                    { header: 'Cookie', operation: 'set', value: parts.join('; ') }
                ]
            },
            condition: {
                /* ★ 2026-11-05 严重 bug 修复：原来匹配 **整个 api.codemao.cn**，
                   而本规则用的是 operation:'set'（整体替换 Cookie 头）
                   ⇒ shequ 页面自己发的 /web/users/details、/web/message-record
                     等每一个 XHR 的 cookie 都被换成插件拼的串 ⇒ 401「用户未登录」。
                   本规则只为「SW 直连背包 / 再创作」服务，用到的路径是固定的：
                     GET|POST /web/backpacks/materials
                     POST     /nemo/v2/works/{id}/fork
                   ⇒ 收窄到这两个前缀，编程猫页面用的其它路径一律不再命中。 */
                regexFilter: '^https?://api\\.codemao\\.cn/(web/backpacks/materials|nemo/v2/works/[^/]+/fork)',
                resourceTypes: ['xmlhttprequest'],
                /* 安全修复（M2）：只作用于扩展自己（Service Worker，不属于任何标签页）发出的请求。
                   以前不限来源：规则生效期间，任何网页向这两个路径发 XHR 都会被注入完整 Cookie。
                   tabIds 只能用在 session 规则上，所以本规则改为 session 规则。 */
                tabIds: [chrome.tabs.TAB_ID_NONE]
            }
        };
        try {
            DNR.updateSessionRules({ removeRuleIds: [BP_COOKIE_RULE_ID], addRules: [rule] }, function () { void chrome.runtime.lastError; cb(); });
        } catch (e) { cb(); }
    });
}
/* ★ 2026-11-05：背包/再创作的规则 9010 用完必须撤销，绝不常驻。
   以前挂上后一直留到浏览器重启，期间编程猫自己页面的请求都可能被它改写 cookie。 */
function _bpReleaseCookieRule() {
    try {
        var DNR = chrome.declarativeNetRequest;
        if (!DNR) return;
        DNR.updateSessionRules({ removeRuleIds: [BP_COOKIE_RULE_ID] }, function () { void chrome.runtime.lastError; });
    } catch (e) {}
}
// 启动时清理老用户身上残留的 9010（历史版本用完不删）
try { chrome.declarativeNetRequest && chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds: [BP_COOKIE_RULE_ID] }, function () { void chrome.runtime.lastError; }); } catch (e) {}

function backpackAddDirect(material, sendResponse) {
    var _done = false;
    function finish(o) { if (_done) return; _done = true; try { sendResponse(o); } catch (e) {} _bpReleaseCookieRule(); }
    var _timer = setTimeout(function () { finish({ success: false, msg: "编程猫接口超时，请重试" }); }, 10000);
    var H = { "Accept": "application/json, text/plain, */*" };
    function _toMsg(e) {
        var m = (e && e.message) || String(e || "");
        if (/未登录/.test(m) || /HTTP 40[13]/.test(m)) return "请先在浏览器登录编程猫（codemao.cn），登录后重试";
        return "网络错误: " + m;
    }
    var url = String(material.resourceUrl || "");
    if (!url) { clearTimeout(_timer); finish({ success: false, msg: "素材链接缺失" }); return; }
    /* ★ 2026-10-19 实测修正（Tabbit 真机验证）：
       GET /web/v4/backpacks/groups -> 404 Path-Not-Found（该接口不存在，旧查重从未生效）
       GET /web/backpacks/materials -> 200 全量素材扁平列表（含 group_id / resource_url）
       ⇒ 查重 = 一个请求拿全量，按 resource_url 比对，不再列分组。
       ★★ SW 跨站 fetch 不带 SameSite=Lax cookie（401 铁证）→ 先挂 DNR 规则注入 Cookie 头。 */
    var _already = function () {
        return fetch("https://api.codemao.cn/web/backpacks/materials", { credentials: "include", headers: H })
            .then(function (r) {
                if (r.status === 401 || r.status === 403) throw new Error("未登录编程猫");
                if (!r.ok) throw new Error("HTTP " + r.status);
                return r.json();
            })
            .then(function (j) {
                var items = (j && (j.items || j.list)) || (Array.isArray(j) ? j : []);
                return items.some(function (x) { return x && x.resource_url === url; });
            });
    };
    _bpEnsureCookieRule(function () {
        _already()
            .then(function (already) {
                if (already) return { success: true, already: true };
                return fetch("https://api.codemao.cn/web/backpacks/materials", {
                    method: "POST", credentials: "include",
                    headers: { "Content-Type": "application/json", "Accept": "application/json, text/plain, */*" },
                    body: JSON.stringify({ name: String(material.name || "背包素材").slice(0, 60), resource_url: url, preview_url: String(material.previewUrl || ""), version: String(material.version || "4.11.20") })
                }).then(function (r) {
                    return r.json().catch(function () { return {}; }).then(function (j) {
                        if (r.ok) return { success: true, id: String((j && j.id) || "") };
                        if (r.status === 401 || r.status === 403) throw new Error("未登录编程猫");
                        throw new Error((j && (j.error_message || j.message)) || ("HTTP " + r.status));
                    });
                });
            })
            .then(function (v) { clearTimeout(_timer); finish(v); })
            .catch(function (e) { clearTimeout(_timer); finish({ success: false, msg: _toMsg(e) }); });
    });
}



// 为什么要重写：旧实现在 SW→编程猫标签页 content script 之间 relay。两个问题：
//   1) relay 依赖目标标签页里“已注入”的 content script；扩展一重载，旧标签页里的脚本就成了孤儿，
//      消息有去无回 → 前端表现为「插件无响应 / 生成超时」（且不报错）；
//   2) 没有编程猫标签页时还要自动开页 + 等加载 + 重试，所以又慢。
// 现在：SW 自己能读编程猫 cookie（chrome.cookies）也能跨域 fetch（host_permissions），
//      直接带 cookie + verifiedUid 调服务器（服务端 _verifyShareAuthor 快路径秒过），不依赖任何标签页。
/* sjDirectCall 已删除：它是唯一把 getCodemaoCookieString() 结果作为 body.cookie 上传到本站的函数。 */
// ===== Share-Join 生成/作废 relays（兜底保留）：转发到编程猫页面 content script 读 document.cookie 直连服务端 =====
var _pendingShareJoin = {};
var _shareJoinCbSeq = 0;
function relayShareJoin(msg, sendResponse) {
    var cbId = 'sj_' + (++_shareJoinCbSeq);
    var answered = false;
    function finish(o) { if (answered) return; answered = true; try { sendResponse(o); } catch(e) {} }
    _pendingShareJoin[cbId] = finish;
    // ★ 兜底超时：目标页脚本若已失效（孤儿 content script），也要给前端一个明确答复，不让界面卡死
    setTimeout(function() {
        if (answered) return;
        delete _pendingShareJoin[cbId];
        finish({ success: false, msg: '插件未响应：请刷新一个编程猫页面（shequ.codemao.cn）后重试' });
    }, 10000);
    var urls = ['https://shequ.codemao.cn/*', 'https://www.codemao.cn/*', 'https://kitten4.codemao.cn/*', 'https://kn.codemao.cn/*', 'https://creation.codemao.cn/*', 'https://create.codemao.cn/*'];
    function buildMsg() {
        if (msg.action === 'generate') return { type: 'share_join_generate_browser', _cbId: cbId, postId: msg.postId, days: msg.days, maxCount: msg.maxCount, codechatUid: msg.codechatUid };
        return { type: 'share_join_revoke_browser', _cbId: cbId, token: msg.token, codechatUid: msg.codechatUid };
    }
    chrome.tabs.query({ url: urls }, function(tabs) {
        function openFresh() {
            delete _pendingShareJoin[cbId];
            _pendingShareJoin[cbId] = finish;
            autoOpenCodemaoAndRetry(buildMsg, cbId, _pendingShareJoin, '编程猫社区页面已自动打开，加载完成后请重新点击');
        }
        var target = _pickCodemaoTab(tabs);
        if (!target) { openFresh(); return; }
        try {
            chrome.tabs.sendMessage(target.id, buildMsg(), function() {
                if (chrome.runtime.lastError) { /* 等待 share_join_*_done；下面有孤儿自愈 */ }
            });
        } catch(e) {
            delete _pendingShareJoin[cbId];
            finish({ success: false, msg: '转发失败: ' + e.message });
            return;
        }
        // ★ 孤儿自愈：1.6 秒没回话 → 新开一个社区页继续
        setTimeout(function() {
            if (answered) return;
            console.log('[BG][分享链接] 目标页 content script 无响应 → 改用新开社区页继续');
            openFresh();
        }, 1600);
    });
}

// ===== 过渡页/官网「用本人登录态直接加入」relay：转发到编程猫页 content script 调 socketcoll（无闪现、绕开 SameSite）=====
var _pendingJoinByCode = {};
var _joinByCodeSeq = 0;
// ★ 同一作品的“加入”进行中去重：多次重复请求复用同一次，绝不重复开页（防标签页风暴）
var _joinInFlight = {}; // workId -> { cbs: [], startedAt }
function relayJoinByCode(msg, sendResponse) {
    var _key = 'j_' + String(msg.workId || '');
    var _inf = _joinInFlight[_key];
    if (_inf && Date.now() - _inf.startedAt < 20000) {
        _inf.cbs.push(sendResponse); // 挂上去复用，等那次结束一起回
        return;
    }
    var _entry = { cbs: [sendResponse], startedAt: Date.now() };
    _joinInFlight[_key] = _entry;
    var finished = false;
    function finish(o) {
        if (finished) return;
        finished = true;
        if (_joinInFlight[_key] === _entry) delete _joinInFlight[_key];
        _entry.cbs.forEach(function(cb) { try { cb(o); } catch(e) {} });
    }
    var cbId = 'jbc_' + (++_joinByCodeSeq);
    var answered = false;
    function relayFinish(o) { if (answered) return; answered = true; finish(o); }
    _pendingJoinByCode[cbId] = relayFinish;
    // ★ 兜底超时：目标页脚本若失效（孤儿 content script），也要给前端一个明确答复
    var _relayTimer = setTimeout(function() {
        if (answered) return;
        delete _pendingJoinByCode[cbId];
        relayFinish({ success: false, msg: '插件未响应：请刷新一个编程猫页面（shequ.codemao.cn）后重试' });
    }, 14000);
    var urls = ['https://shequ.codemao.cn/*', 'https://kitten4.codemao.cn/*', 'https://www.codemao.cn/*', 'https://creation.codemao.cn/*', 'https://create.codemao.cn/*', 'https://kn.codemao.cn/*'];
    chrome.tabs.query({ url: urls }, function(tabs) {
        function buildMsg() { return { type: 'join_by_code_browser', inviteCode: msg.inviteCode, workId: msg.workId, _cbId: cbId }; }
        function openFresh() {
            clearTimeout(_relayTimer); // 转交自动开页流程（它自己有 25s 预算），不要被 14s 先截了
            delete _pendingJoinByCode[cbId];
            _pendingJoinByCode[cbId] = relayFinish;
            autoOpenCodemaoAndRetry(buildMsg, cbId, _pendingJoinByCode, '正在打开编程猫页面以完成加入，请稍候...');
        }
        var target = _pickCodemaoTab(tabs);
        if (!target) { openFresh(); return; }
        try {
            chrome.tabs.sendMessage(target.id, buildMsg(), function() {
                if (chrome.runtime.lastError) { /* 等待 join_by_code_done；下面还有孤儿自愈兜底 */ }
            });
        } catch(e) {
            delete _pendingJoinByCode[cbId];
            relayFinish({ success: false, msg: '转发失败: ' + e.message });
            return;
        }
        // ★ 孤儿自愈：1.6 秒没回话 → 该页面的 content script 很可能是扩展重载前的旧脚本（收不到也回不了）。
        //   不刷新用户当前页面（kitten4 编辑器可能有未保存内容），改为静默新开一个社区页继续（新页一定是新脚本）。
        setTimeout(function() {
            if (answered) return;
            console.log('[BG][加入] 目标页 content script 无响应 → 改用新开社区页继续');
            openFresh();
        }, 1600);
    });
}

// ===== 自动打开编程猫社区页面并在加载完成后自动重试（照搬 kitten4_navigate_tab 的自动打开设计）=====
// sendMsgBuilder() 返回要发给该标签页的消息对象；pendingMap 为对应的 _pendingRecruit* 回调表
// _autoOpenedTabs 记录「本次由扩展自动打开」的标签页 id，操作完成后自动关闭（仅关闭我们偷偷开的，不碰用户自己开的）
var _autoOpenedTabs = {};
var _lastAutoOpenAt = 0; // 防风暴：全局节流，两个自动开页之间至少间隔 8 秒
function autoOpenCodemaoAndRetry(sendMsgBuilder, cbId, pendingMap, timeoutMsg) {
    /* ★ 2026-10-19 修正：被节流时**不再直接判失败**。
       原来这里 8 秒内第二次调用就直接返回「请重试」⇒ 用户连续点两次获取，
       第二次必然失败，看到的是莫名其妙的错误。
       改成：排队等节流窗口过去再开页（最多等 8 秒，官网遮罩 15 秒够用）。 */
    if (Date.now() - _lastAutoOpenAt < 8000) {
        var _waitThrottle = 8000 - (Date.now() - _lastAutoOpenAt);
        _ccOsbBgLogSafe('throttle', '自动开页节流中，等待 ' + _waitThrottle + 'ms');
        setTimeout(function () {
            if (!pendingMap[cbId]) return;   // 等待期间已经拿到结果/被兜底答复了
            _ccOsbBgLogSafe('throttle2', '节流结束，继续自动开页');
            autoOpenCodemaoAndRetry(sendMsgBuilder, cbId, pendingMap, timeoutMsg);
        }, _waitThrottle + 200);
        return;
    }
    _lastAutoOpenAt = Date.now();
    /* ★★ 2026-11-07 修复「明明已有社区标签页，扩展还是新开一个」：
       旧逻辑拿到调用就直接 tabs.create 开新页（它们认为调用方已确认没页，
       但节流重试/竞态窗口里用户可能已打开）。现在先查一次：有 shequ 页就直接复用，
       真没有才开新页。 */
    chrome.tabs.query({ url: ['https://shequ.codemao.cn/*'] }, function (existTabs) {
        var _ex = _pickCodemaoTab(existTabs || []);
        if (_ex && _ex.id != null) {
            _ccOsbBgLogSafe('reuse', '复用已有社区页 tab=' + _ex.id);
            var _m = sendMsgBuilder();
            _m._cbId = cbId;
            try {
                chrome.tabs.sendMessage(_ex.id, _m, function () {
                    if (chrome.runtime.lastError) { /* 等 *_done 异步回传；真死了由 12s/25s 兜底处理 */ }
                });
            } catch (e) {
                var cbe = pendingMap[cbId];
                if (cbe) { try { cbe({ success: false, msg: '转发失败: ' + e.message }); } catch (e2) {} delete pendingMap[cbId]; }
            }
            return;
        }
        doOpen();
    });
    function doOpen() {
    try {
        chrome.tabs.create({ url: 'https://shequ.codemao.cn/', active: false }, function(newTab) {
            if (newTab && newTab.id) { _autoOpenedTabs[cbId] = newTab.id; }
            if (chrome.runtime.lastError || !newTab) {
                var cb0 = pendingMap[cbId];
                if (cb0) { try { cb0({ success: false, msg: '无法自动打开编程猫社区页面，请手动打开 shequ.codemao.cn 后再试' }); } catch(e) {} delete pendingMap[cbId]; }
                return;
            }
            var retried = false;
            var onUpd = function(tabId, info) {
                if (tabId !== newTab.id) return;
                if (info.status === 'complete' && !retried) {
                    retried = true;
                    chrome.tabs.onUpdated.removeListener(onUpd);
                    // 等 content script 注入完成再发送
                    setTimeout(function() {
                        try {
                            chrome.tabs.sendMessage(newTab.id, sendMsgBuilder(), function() {
                                if (chrome.runtime.lastError) { /* 等待 *_done 异步回传 */ }
                            });
                        } catch(e) { /* 忽略 */ }
                    }, 1000);
                }
            };
            chrome.tabs.onUpdated.addListener(onUpd);
            // 兜底超时：若长时间未响应，给出友好提示（避免 SPA 一直转圈）
            setTimeout(function() {
                chrome.tabs.onUpdated.removeListener(onUpd);
                var cb = pendingMap[cbId];
                if (cb) { try { cb({ success: false, msg: timeoutMsg || '编程猫社区页面已打开，但加载较慢或未登录，请登录后重试' }); } catch(e) {} delete pendingMap[cbId]; }
                // 超时也顺手关掉我们偷偷打开的标签页，别留个幽灵页
                if (_autoOpenedTabs[cbId]) { try { chrome.tabs.remove(_autoOpenedTabs[cbId]); } catch(e) {} delete _autoOpenedTabs[cbId]; }
            }, 25000);
        });
    } catch(e) {
        var cb = pendingMap[cbId];
        if (cb) { try { cb({ success: false, msg: '无法自动打开编程猫社区页面: ' + e.message }); } catch(e2) {} delete pendingMap[cbId]; }
    }
    }
}

// ===== 官网发布招募 relays：转发到编程猫页面的 content script 用本人登录态直连 =====
var _pendingRecruitCreates = {};
var _recruitCreateCbSeq = 0;
function relayRecruitCreate(msg, sendResponse) {
    var cbId = 'rc_' + (++_recruitCreateCbSeq);
    _pendingRecruitCreates[cbId] = sendResponse;
    var urls = ['https://shequ.codemao.cn/*', 'https://kitten4.codemao.cn/*', 'https://www.codemao.cn/*', 'https://creation.codemao.cn/*', 'https://create.codemao.cn/*', 'https://kn.codemao.cn/*'];
    chrome.tabs.query({ url: urls }, function(tabs) {
        if (!tabs || !tabs.some(function(t){ return /shequ\.codemao\.cn/.test(t.url || ''); })) {
            // 没有编程猫页面 → 自动打开并在加载完成后自动重试本次发布（照搬 kitten4_navigate_tab 的自动打开设计）
            autoOpenCodemaoAndRetry(function() {
                return { type: 'recruitment_create_browser', postData: msg.postData, _cbId: cbId };
            }, cbId, _pendingRecruitCreates, '编程猫社区页面已自动打开，加载完成后请重新点击「发布招募」（若长时间无响应请确认已登录编程猫）');
            return;
        }
        var target = _pickCodemaoTab(tabs);
        try {
            chrome.tabs.sendMessage(target.id, {
                type: 'recruitment_create_browser',
                postData: msg.postData, _cbId: cbId
            }, function() {
                if (chrome.runtime.lastError) { /* 等待 recruitment_create_done */ }
            });
        } catch(e) {
            delete _pendingRecruitCreates[cbId];
            try { sendResponse({ success: false, msg: '转发失败: ' + e.message }); } catch(e2) {}
        }
    });
}

// ===== 官网获取作品信息 relays：转发到编程猫页面的 content script 用本人登录态直连 =====
var _pendingRecruitWorkinfos = {};
var _recruitWorkinfoCbSeq = 0;
function relayRecruitWorkinfo(msg, sendResponse) {
    var cbId = 'rwi_' + (++_recruitWorkinfoCbSeq);
    _pendingRecruitWorkinfos[cbId] = sendResponse;
    var urls = ['https://shequ.codemao.cn/*', 'https://kitten4.codemao.cn/*', 'https://www.codemao.cn/*', 'https://creation.codemao.cn/*', 'https://create.codemao.cn/*', 'https://kn.codemao.cn/*'];
    chrome.tabs.query({ url: urls }, function(tabs) {
        if (!tabs || !tabs.some(function(t){ return /shequ\.codemao\.cn/.test(t.url || ''); })) {
            delete _pendingRecruitWorkinfos[cbId];
            try { sendResponse({ success: false, msg: '请先打开编程猫社区页或作品页，再粘贴作品链接' }); } catch(e) {}
            return;
        }
        var target = _pickCodemaoTab(tabs);
        try {
            chrome.tabs.sendMessage(target.id, { type: 'recruitment_workinfo_browser', workId: msg.workId, _cbId: cbId }, function() {
                if (chrome.runtime.lastError) { /* 等待 recruitment_workinfo_done */ }
            });
        } catch(e) {
            delete _pendingRecruitWorkinfos[cbId];
            try { sendResponse({ success: false, msg: '转发失败: ' + e.message }); } catch(e2) {}
        }
    });
}

/* ══ 2026-12-19 挑战码登录（顶层函数）══
   服务器下发 10 位码 → 页面写进两端签名末尾 → 服务器裸读公开签名验证 → 建会话
   支持 scope: shequ / pickcat / both；2FA 账号 verify 返回 needsTwofa + challengeTicket，
   再走 cc_challenge_twofa（密码 + captcha）完成登录。不再上传任何 cookie。 */
var _ccChallengeIds = [];
function _ccChallengeTabQuery(scope) {
    if (scope === 'pickcat') return ['https://shequ.pickcat.com/*', 'https://pickcat.dao3.fun/*'];
    return ['https://shequ.codemao.cn/*'];
}
function _ccChallengeGatherIds(scope, msg, cb) {
    var needSq = (scope === 'shequ' || scope === 'both');
    var needPc = (scope === 'pickcat' || scope === 'both');
    var out = { sqId: String(msg.sqId || msg.id || ''), pcId: String(msg.pcId || '') };
    var pending = 1;
    function done() {
        if (--pending > 0) return;
        var hasSq = !!(needSq && out.sqId), hasPc = !!(needPc && out.pcId);
        var realScope = (hasSq && hasPc) ? 'both' : (hasSq ? 'shequ' : (hasPc ? 'pickcat' : ''));
        cb(realScope, out);
    }
    if (needSq && !out.sqId) {
        pending++;
        try {
            _fetchCurrentUser().then(function (u) {
                out.sqId = String((u && u.id) || ''); done();
            }).catch(function () { done(); });
        } catch (e) { done(); }
    }
    if (needPc && !out.pcId) {
        pending++;
        try {
            chrome.storage.local.get(['pc_identity', 'cc_pc_local_identity'], function (r) {
                var pi = r && r.pc_identity;
                var u = (pi && pi.identity && pi.identity.uuid) || (r && r.cc_pc_local_identity && r.cc_pc_local_identity.uuid) || '';
                out.pcId = String(u || ''); done();
            });
        } catch (e) { done(); }
    }
    done();
}
function _ccChallengePatch(scope, id, op, payload, cb) {
    chrome.tabs.query({ url: _ccChallengeTabQuery(scope) }, function (tabs) {
        var tab = tabs && tabs[0];
        if (!tab || tab.id == null) return cb({ ok: false, msg: '请先打开' + (scope === 'shequ' ? '编程猫社区' : 'PICKCAT') + '页面' });
        var m = { type: 'cc_patch_signature', op: op, scope: scope, id: id };
        if (op === 'set') { m.code = payload; } else { m.code = payload.code; m.orig = payload.orig; }
        try {
            chrome.tabs.sendMessage(tab.id, m, function (pr) {
                var err = (chrome.runtime && chrome.runtime.lastError) ? chrome.runtime.lastError.message : '';
                if (err) return cb({ ok: false, msg: err });
                cb(pr || { ok: false, msg: '页面无响应' });
            });
        } catch (e) { cb({ ok: false, msg: String(e && e.message || e) }); }
    });
}
/* ★ 2026-12-19：会话就绪广播 —— 通知所有已打开的社区页重新初始化。
   背景：引导页在扩展内（chrome-extension://），社区页是另一个页面。
   引导完成（授权 / 挑战码登录）后，社区页里的 content script 还拿着旧状态
   （没有 token / 没有面板），用户必须手动刷新页面才能用 —— 这是最常见的困惑来源。
   现在：登录成功后立刻广播，各页自行重新拉 token + 重建面板，不用刷新。 */
function _ccBroadcastSessionReady(reason) {
    try {
        chrome.tabs.query({}, function (tabs) {
            (tabs || []).forEach(function (t) {
                if (!t || !t.id) return;
                var u = String(t.url || '');
                if (!/codemao\.cn|pickcat\.(com|dao3\.fun)|codechat\.com\.cn/i.test(u)) return;
                try {
                    chrome.tabs.sendMessage(t.id, { type: 'cc_session_ready', reason: String(reason || '') }, function () {
                        void (chrome.runtime && chrome.runtime.lastError);
                    });
                } catch (e) {}
            });
        });
    } catch (e) {}
}

function _ccChallengeLogin(msg, cb) {
    try {
        var scope = String(msg.scope || 'shequ');
        var token = String(msg.captchaToken || '');
        if (!token) return cb({ success: false, code: 'captcha_required', msg: '请先完成人机验证' });
        _ccChallengeGatherIds(scope, msg, function (realScope, ids) {
            if (!realScope) return cb({ success: false, msg: '未检测到编程猫 / PICKCAT 登录态，请先登录社区' });
            _ccChallengeLoginGo(realScope, token, ids, function (r) {
                /* 登录成功 → 通知社区页刷新会话状态（不必用户手动刷新） */
                if (r && (r.success || r.verified)) {
                    try { _ccBroadcastSessionReady('challenge_login'); } catch (eB) {}
                }
                try { cb(r); } catch (eC) {}
            });
        });
    } catch (e) { cb({ success: false, msg: '异常: ' + (e && e.message) }); }
}
/* ★ 2026-12-19 挑战码改版：整段签名临时替换为 12 位 base64url 随机码，验证后【必须等原签名真正恢复】再回调。
   1) 每个被改写的目标记录 orig；恢复时向对应 tab 发 restore，由 content 写回原值并回读确认（content 内部重试 4 次）。
   2) 后台这里再对 sendMessage 失败/恢复失败重试最多 3 次；恢复完成前不 cb。
   3) 备份写入 chrome.storage.local.cc_sig_pending_restore：哪怕 SW 被杀/页面导航，下次 SW 启动会继续尝试恢复。 */
function _ccSavePendingRestore(records, done) {
    try {
        if (!records || !records.length) chrome.storage.local.remove('cc_sig_pending_restore', function () { if (done) done(); });
        else chrome.storage.local.set({ cc_sig_pending_restore: records }, function () { if (done) done(); });
    } catch (e) { if (done) done(); }
}
function _ccRestorePendingNow() {
    return new Promise(function (resolve) {
        var got = false;
        try {
            chrome.storage.local.get(['cc_sig_pending_restore'], function (r) {
                got = true;
                var list = (r && Array.isArray(r.cc_sig_pending_restore)) ? r.cc_sig_pending_restore : [];
                if (!list.length) return resolve({ ok: true, total: 0 });
                var left = list.length; var failed = [];
                list.forEach(function (rec) {
                    var tries = 0;
                    function attempt() {
                        tries++;
                        function finish(ok) {
                            if (ok) { if (--left === 0) done(); return; }
                            if (tries < 3) { setTimeout(attempt, 400 * tries); return; }
                            failed.push(rec); if (--left === 0) done();
                        }
                        function sendTo(tabId) {
                            var settled = false;
                            function cbk(rr, err) {
                                if (settled) return; settled = true;
                                finish(!err && rr && rr.ok);
                            }
                            try {
                                chrome.tabs.sendMessage(tabId, { type: 'cc_patch_signature', op: 'restore', scope: rec.scope, id: rec.id, code: rec.code || '', orig: rec.orig }, function (rr) {
                                    var err = (chrome.runtime && chrome.runtime.lastError) ? chrome.runtime.lastError.message : '';
                                    cbk(rr, err);
                                });
                            } catch (e) { cbk(null, e.message); }
                        }
                        if (rec.tabId != null) return sendTo(rec.tabId);
                        try {
                            chrome.tabs.query({ url: _ccChallengeTabQuery(rec.scope) }, function (tabs) {
                                if (tabs && tabs[0] && tabs[0].id != null) sendTo(tabs[0].id); else finish(false);
                            });
                        } catch (e2) { finish(false); }
                    }
                    attempt();
                });
                function done() {
                    _ccSavePendingRestore(failed, function () {
                        console.log('[CHALLENGE] 启动恢复原签名：成功 ' + (list.length - failed.length) + '/' + list.length);
                        resolve({ ok: failed.length === 0, total: list.length, failed: failed.length });
                    });
                }
            });
        } catch (e) { if (!got) resolve({ ok: false, total: 0 }); }
    });
}
try { setTimeout(function () { _ccRestorePendingNow(); }, 1500); } catch (eRecover) {}
/* ★ 2026-12-19：签名恢复失败时持续补救。
   旧实现只在 SW 启动时试一次，失败就永久留在 cc_sig_pending_restore，
   用户签名再也回不来。现在定时重试直到清空，确保每次验证后签名一定恢复。 */
try {
    setInterval(function () {
        try {
            chrome.storage.local.get(['cc_sig_pending_restore'], function (r) {
                var list = (r && Array.isArray(r.cc_sig_pending_restore)) ? r.cc_sig_pending_restore : [];
                if (list.length) _ccRestorePendingNow();
            });
        } catch (e) {}
    }, 30000);
} catch (eRecover2) {}

function _ccChallengeLoginGo(scope, token, ids, cb) {
    var targets = [];
    if (scope === 'shequ' || scope === 'both') targets.push({ scope: 'shequ', id: ids.sqId });
    if (scope === 'pickcat' || scope === 'both') targets.push({ scope: 'pickcat', id: ids.pcId });
    fetch(CC_API + '/cc/challenge/create', {
        method: 'POST', credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: token, scope: scope })
    }).then(function (r) { return r.json().catch(function () { return null; }); })
    .then(function (c) {
        if (!c || !c.success || !c.code) return cb({ success: false, msg: (c && c.msg) || '挑战码创建失败' });
        try { _ccChallengeIds.push(c.challengeId); } catch (eId) {}
        var patched = [];
        /* ★ 2026-12-19：自动打开缺失的社区页面。
           挑战码改写签名必须有对应的已登录标签页；以前没开就跳过，
           用户只看到「签名修改失败（没找到可用的社区页面）」却不知道要开哪个。
           现在缺哪端就静默打开哪端（inactive，不抢焦点），等 content 就绪再改写。 */
        var CHALLENGE_URL = {
            shequ: 'https://shequ.codemao.cn/',
            pickcat: 'https://shequ.pickcat.com/'
        };
        function findOrOpen(target, cb2) {
            chrome.tabs.query({ url: _ccChallengeTabQuery(target.scope) }, function (tabs) {
                var tab = tabs && tabs[0];
                if (tab && tab.id != null) return cb2(tab, false);
                var url = CHALLENGE_URL[target.scope];
                if (!url) return cb2(null, false);
                try {
                    chrome.tabs.create({ url: url, active: false }, function (nt) { cb2(nt && nt.id != null ? nt : null, true); });
                } catch (e) { cb2(null, false); }
            });
        }
        /* ★ 2026-12-19：等待策略收紧到【3 秒以内】。
           旧实现：不等标签加载完成，直接发消息 + 20 次×400ms 轮询（最多 8 秒）
           → content script 尚未注入 → 全部失败
           → 用户看到的现象是「等很久还失败，必须手动刷新页面」。
           现在：先等标签 status=complete（页面加载完、content 已注入），再发消息；
           轮询间隔 150ms、总时限 3 秒。 */
        var CHALLENGE_WAIT_MS = 3000;
        var CHALLENGE_POLL_MS = 150;
        function waitTabReady(tab, cb4, deadline) {
            deadline = deadline || (Date.now() + CHALLENGE_WAIT_MS);
            try {
                chrome.tabs.get(tab.id, function (t) {
                    if ((chrome.runtime && chrome.runtime.lastError) || !t) return cb4(false);
                    if (t.status === 'complete') return cb4(true);
                    if (Date.now() >= deadline) return cb4(false);
                    setTimeout(function () { waitTabReady(tab, cb4, deadline); }, 120);
                });
            } catch (e) { cb4(false); }
        }
        /* 页面就绪后再发消息；content script 若仍未注入，用短轮询重试，总时限 3 秒 */
        function sendWithReady(tab, m, cb3, tries) {
            tries = tries || 0;
            var deadline = m.__deadline || (Date.now() + CHALLENGE_WAIT_MS);
            try {
                chrome.tabs.sendMessage(tab.id, m, function (pr) {
                    var err = (chrome.runtime && chrome.runtime.lastError) ? chrome.runtime.lastError.message : '';
                    if (err && Date.now() < deadline) {
                        var mm = { type: m.type, op: m.op, scope: m.scope, id: m.id, code: m.code, orig: m.orig, __deadline: deadline };
                        setTimeout(function () { sendWithReady(tab, mm, cb3, tries + 1); }, CHALLENGE_POLL_MS);
                        return;
                    }
                    cb3(err ? null : pr, err);
                });
            } catch (e) {
                if (Date.now() < deadline) {
                    var mm2 = { type: m.type, op: m.op, scope: m.scope, id: m.id, code: m.code, orig: m.orig, __deadline: deadline };
                    setTimeout(function () { sendWithReady(tab, mm2, cb3, tries + 1); }, CHALLENGE_POLL_MS);
                    return;
                }
                cb3(null, e.message);
            }
        }
        /* ★ 2026-12-19：两端【并行】处理，总耗时 = 最慢的一端（≤3 秒），
           旧实现是串行（编程猫 3 秒 + PICKCAT 3 秒 = 6 秒），用户等太久。 */
        var _patchLeft = 0, _patchStarted = false;
        function patchDone() { if (--_patchLeft <= 0) onAllPatched(); }
        function nextPatch() {
            if (_patchStarted) return;
            _patchStarted = true;
            _patchLeft = targets.length;
            if (!_patchLeft) return onAllPatched();
            targets.forEach(function (target) {
                findOrOpen(target, function (tab, isNew) {
                    if (!tab || tab.id == null) {
                        console.warn('[CHALLENGE] 无法打开 ' + target.scope + ' 标签页，跳过该端');
                        patched.push({ scope: target.scope, id: target.id, skipped: true });
                        patchDone();
                        return;
                    }
                    /* 先等页面加载完成（content script 注入完毕），再改写签名 */
                    waitTabReady(tab, function (ready) {
                        if (!ready) {
                            console.warn('[CHALLENGE] ' + target.scope + ' 页面未在 3 秒内就绪');
                            patched.push({ scope: target.scope, id: target.id, tabId: tab.id, failed: true });
                            patchDone();
                            return;
                        }
                        var msg = { type: 'cc_patch_signature', op: 'set', scope: target.scope, id: target.id, code: c.code };
                        sendWithReady(tab, msg, function (pr, err) {
                            /* ★ 2026-12-20 修「初次按开始匹配死活失败、再按才行」：
                               初次会自动打开社区页（isNew=true），但新页的 content script
                               常常还没注册到扩展 relay → sendMessage 失败。
                               旧代码 `!isNew` 导致新页失败不重试，直接判失败；
                               第二次按时页面已加载好才成功。
                               现在：无论新旧页，第一次失败都自动 reload 重试一次，
                               不用用户手动点两次。总时限仍控制在 3 秒内。 */
                            if ((err || !pr || !pr.ok) && !tab.__reloaded) {
                                tab.__reloaded = true;
                                try {
                                    chrome.tabs.reload(tab.id, {}, function () {
                                        setTimeout(function () {
                                            waitTabReady(tab, function (ready2) {
                                                if (!ready2) {
                                                    patched.push({ scope: target.scope, id: target.id, tabId: tab.id, failed: true });
                                                    patchDone();
                                                    return;
                                                }
                                                sendWithReady(tab, msg, function (pr2, err2) {
                                                    if (err2 || !pr2 || !pr2.ok) {
                                                        console.warn('[CHALLENGE] 刷新后仍写临时签名失败 ' + target.scope + ': ' + (err2 || (pr2 && pr2.msg)));
                                                        patched.push({ scope: target.scope, id: target.id, tabId: tab.id, failed: true });
                                                    } else {
                                                        patched.push({ scope: target.scope, id: target.id, tabId: tab.id, orig: (pr2.orig == null ? '' : String(pr2.orig)), temp: c.code });
                                                    }
                                                    patchDone();
                                                });
                                            }, Date.now() + CHALLENGE_WAIT_MS);
                                        });
                                    });
                                } catch (eRl) {
                                    patched.push({ scope: target.scope, id: target.id, tabId: tab.id, failed: true });
                                    patchDone();
                                }
                                return;
                            }
                            if (err || !pr || !pr.ok) {
                                console.warn('[CHALLENGE] 写临时签名失败 ' + target.scope + ': ' + (err || (pr && pr.msg)));
                                patched.push({ scope: target.scope, id: target.id, tabId: tab.id, failed: true });
                            } else {
                                patched.push({ scope: target.scope, id: target.id, tabId: tab.id, orig: (pr.orig == null ? '' : String(pr.orig)), temp: c.code });
                            }
                            patchDone();
                        });
                    });
                });
            });
        }
        function onAllPatched() {
            var okTargets = patched.filter(function (p) { return !p.failed && !p.skipped && p.tabId != null; });
            if (!okTargets.length) return cb({ success: false, msg: '签名修改失败（没找到可用的社区页面或未登录）' });
            var records = okTargets.map(function (p) { return { tabId: p.tabId, scope: p.scope, id: p.id, orig: p.orig, code: c.code }; });
            /* 先落盘备份原签名，再做任何可能失败的验证请求 */
            _ccSavePendingRestore(records);
            /* 恢复：通知 content 写回 orig 并回读；sendMessage 失败最多重试 3 次。返回 Promise<结果数组> */
            function restoreAll() {
                var jobs = records.map(function (rec) {
                    return new Promise(function (resolve) {
                        var tries = 0;
                        function attempt() {
                            tries++;
                            var settled = false;
                            function done(rr, err) {
                                if (settled) return; settled = true;
                                if (!err && rr && rr.ok) return resolve({ scope: rec.scope, ok: true, verified: !!rr.verified, attempts: tries });
                                if (tries < 3) { setTimeout(attempt, 350 * tries); return; }
                                resolve({ scope: rec.scope, ok: false, msg: err || (rr && rr.msg) || 'restore_failed', attempts: tries });
                            }
                            try {
                                chrome.tabs.sendMessage(rec.tabId, { type: 'cc_patch_signature', op: 'restore', scope: rec.scope, id: rec.id, code: c.code, orig: rec.orig }, function (rr) {
                                    var err = (chrome.runtime && chrome.runtime.lastError) ? chrome.runtime.lastError.message : '';
                                    done(rr, err);
                                });
                            } catch (e) { done(null, e.message); }
                        }
                        attempt();
                    });
                });
                return Promise.all(jobs).then(function (results) {
                    var failed = results.filter(function (x) { return !x.ok; });
                    if (failed.length) {
                        console.error('[CHALLENGE] 原签名恢复未确认，已保留本地待恢复记录，稍后自动重试:', JSON.stringify(failed));
                        _ccSavePendingRestore(records.filter(function (rec) { return failed.some(function (f) { return f.scope === rec.scope; }); }));
                    } else {
                        _ccSavePendingRestore([]);
                    }
                    return results;
                });
            }
            var body = { challengeId: c.challengeId, code: c.code, scope: scope };
            if (ids.sqId) body.sqId = ids.sqId;
            if (ids.pcId) body.pcId = ids.pcId;
            fetch(CC_API + '/cc/challenge/verify', {
                method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(body)
            }).then(function (r) { return r.json().catch(function () { return null; }); })
            .then(function (v) {
                /* 验证响应一到 → 立刻恢复，等恢复结果出来后再回调上层 */
                restoreAll().then(function (rr) {
                    var allRestored = rr.every(function (x) { return x.ok; });
                    if (v && v.success && v.token) {
                        _ccWriteAuthCookies(v.token, v.ccUid);
                        try { _ccLoadUidMap(); } catch (eMap) {}
                        if (v.pAssert) try { chrome.storage.local.set({ cc_passert: v.pAssert, cc_passert_at: Date.now() }, function () {}); } catch (e) {}
                        if (v.ccUid) _ccMaybeRecordChallengeLogin(v);
                        cb({ success: true, verified: true, ccUid: v.ccUid, needsTwofa: false, verifiedScopes: v.verifiedScopes || [], pAssert: v.pAssert || '', restoreOk: allRestored, restore: rr });
                    } else if (v && v.success && v.needsTwofa) {
                        if (v.pAssert) try { chrome.storage.local.set({ cc_passert: v.pAssert, cc_passert_at: Date.now() }, function () {}); } catch (e) {}
                        cb({ success: true, verified: true, needsTwofa: true, ccUid: v.ccUid, challengeTicket: v.challengeTicket, verifiedScopes: v.verifiedScopes || [], pAssert: v.pAssert || '', restoreOk: allRestored, restore: rr });
                    } else {
                        cb({ success: false, msg: (v && v.msg) || '验证失败', restoreOk: allRestored, restore: rr });
                    }
                });
            }).catch(function (e) {
                restoreAll().then(function (rr) {
                    cb({ success: false, msg: '验证异常: ' + (e && e.message), restoreOk: rr.every(function (x) { return x.ok; }), restore: rr });
                });
            });
        }
        nextPatch();
    }).catch(function (e) { cb({ success: false, msg: '请求失败: ' + (e && e.message) }); });
}

/* 挑战码已通过 + 账号设了 2FA → 用密码 + 人机验证完成登录（服务端按 challengeTicket 签发 token） */
function _ccChallengeTwofa(msg, cb) {
    try {
        var password = String(msg.password || '');
        var captchaToken = String(msg.captchaToken || '');
        var challengeTicket = String(msg.challengeTicket || '');
        if (!password || !captchaToken || !challengeTicket) return cb({ success: false, msg: '缺少参数' });
        var fp = '';
        try { fp = _ccGetDeviceFingerprint(); } catch (e) {}
        fetch(CC_API + '/cc/twofa/unlock', {
            method: 'POST', credentials: 'include',
            headers: { 'Content-Type': 'application/json', 'X-CC-Channel': 'beta', 'X-CC-2FA': '1', 'X-Cc-Fp': fp || '' },
            body: JSON.stringify({ uid: String(msg.uid || ''), password: password, captchaToken: captchaToken,
                challengeTicket: challengeTicket, deviceFp: fp, riskReason: 'challenge' })
        }).then(function (r) { return r.json().catch(function () { return null; }); })
        .then(function (d) {
            if (d && d.ok && d.token) {
                _ccWriteAuthCookies(d.token, d.ccUid || msg.uid);
                try { _ccLoadUidMap(); } catch (eMap) {}
                if (d.pAssert) try { chrome.storage.local.set({ cc_passert: d.pAssert, cc_passert_at: Date.now() }, function () {}); } catch (e) {}
                cb({ success: true, ccUid: d.ccUid || msg.uid, pAssert: d.pAssert || '' });
            } else {
                var c = (d && d.code) || '';
                var m = c === 'captcha_invalid' ? '人机验证无效，请重试' :
                    (c === 'bad_password' ? '双重验证密码不正确' :
                    (c === 'too_many' || c === 'ip_banned' ? ((d && d.msg) || '尝试次数过多，请稍后再试') : ((d && d.msg) || '2FA 验证失败')));
                cb({ success: false, code: c, msg: m });
            }
        }).catch(function (e) { cb({ success: false, msg: '请求失败: ' + (e && e.message) }); });
    } catch (e) { cb({ success: false, msg: '异常: ' + (e && e.message) }); }
}
function _ccMaybeRecordChallengeLogin(v) {
    try {
        chrome.storage.local.get(['pc_identity'], function (r) {
            var prev = (r && r.pc_identity) || {};
            var obj = Object.assign({}, prev, { ccUid: String(v.ccUid || ''), fetchedAt: Date.now() });
            chrome.storage.local.set({ pc_identity: obj }, function () {});
        });
    } catch (e) {}
}

chrome.runtime.onMessage.addListener(function(msg, sender, sendResponse) {
        /* ★ 2026-12-19 挑战码登录 */
        if (msg && msg.type === 'cc_challenge_login') { _ccChallengeLogin(msg, function(r){ try{ sendResponse(r); }catch(e){} }); return true; }
        if (msg && msg.type === 'cc_challenge_twofa') { _ccChallengeTwofa(msg, function(r){ try{ sendResponse(r); }catch(e){} }); return true; }
    if (msg.type === 'recruitment_join_done') {
        var cb = _pendingRecruitJoins[msg._cbId];
        if (cb) { try { cb(msg.result || { success: false }); } catch(e) {} delete _pendingRecruitJoins[msg._cbId]; }
        // 操作完成 → 关掉我们自动打开的社区标签页（仅关闭偷偷开的，不影响用户自己开的页）
        if (_autoOpenedTabs[msg._cbId]) { try { chrome.tabs.remove(_autoOpenedTabs[msg._cbId]); } catch(e) {} delete _autoOpenedTabs[msg._cbId]; }
        return;
    }
    if (msg.type === 'get_my_works_done') {
        var cb2 = _pendingGetMyWorks[msg._cbId];
        if (cb2) { try { cb2(msg.result || { success: false }); } catch(e) {} delete _pendingGetMyWorks[msg._cbId]; }
        return;
    }
    if (msg.type === 'recruitment_create_done') {
        var cb3 = _pendingRecruitCreates[msg._cbId];
        if (cb3) { try { cb3(msg.result || { success: false }); } catch(e) {} delete _pendingRecruitCreates[msg._cbId]; }
        // 操作完成 → 关掉我们自动打开的社区标签页（仅关闭偷偷开的，不影响用户自己开的页）
        if (_autoOpenedTabs[msg._cbId]) { try { chrome.tabs.remove(_autoOpenedTabs[msg._cbId]); } catch(e) {} delete _autoOpenedTabs[msg._cbId]; }
        return;
    }
    if (msg.type === 'share_join_generate_done') {
        var cbG = _pendingShareJoin[msg._cbId];
        if (cbG) { try { cbG(msg.result || {}); } catch(e) {} delete _pendingShareJoin[msg._cbId]; }
        if (_autoOpenedTabs[msg._cbId]) { try { chrome.tabs.remove(_autoOpenedTabs[msg._cbId]); } catch(e) {} delete _autoOpenedTabs[msg._cbId]; }
        return;
    }
    if (msg.type === 'share_join_revoke_done') {
        var cbR = _pendingShareJoin[msg._cbId];
        if (cbR) { try { cbR(msg.result || {}); } catch(e) {} delete _pendingShareJoin[msg._cbId]; }
        if (_autoOpenedTabs[msg._cbId]) { try { chrome.tabs.remove(_autoOpenedTabs[msg._cbId]); } catch(e) {} delete _autoOpenedTabs[msg._cbId]; }
        return;
    }
    if (msg.type === 'join_by_code_done') {
        var cbJ = _pendingJoinByCode[msg._cbId];
        if (cbJ) { try { cbJ(msg.result || {}); } catch(e) {} delete _pendingJoinByCode[msg._cbId]; }
        if (_autoOpenedTabs[msg._cbId]) { try { chrome.tabs.remove(_autoOpenedTabs[msg._cbId]); } catch(e) {} delete _autoOpenedTabs[msg._cbId]; }
        return;
    }
    if (msg.type === 'recruitment_workinfo_done') {
        var cbW = _pendingRecruitWorkinfos[msg._cbId];
        if (cbW) { try { cbW(msg.result || { success: false }); } catch(e) {} delete _pendingRecruitWorkinfos[msg._cbId]; }
        return;
    }
    // ★ 2026-10-17：背包 relay 回包
    if (msg.type === 'backpack_list_done' || msg.type === 'backpack_add_done') {
        /* ★ 2026-10-19：本次任务若是后台开的页（_autoOpenedTabs），结果一到就关掉（用后即焚，用户无感） */
        try { if (_autoOpenedTabs[msg._cbId]) { var _t = _autoOpenedTabs[msg._cbId]; delete _autoOpenedTabs[msg._cbId]; chrome.tabs.remove(_t, function () { void chrome.runtime.lastError; }); } } catch (e) {}
        var cbBp = _pendingBackpack[msg._cbId];
        if (cbBp) { try { cbBp(msg.result || { success: false, msg: '空回包' }); } catch(e) {} delete _pendingBackpack[msg._cbId]; }
        return;
    }
    // ★ 2026-10-17：bcmp 真积木渲染 relay 回包（编辑器页 → SW → 官网）
    if (msg.type === 'osb_render_bcmp_done') {
        var cbR = _pendingBcmpRender[msg._cbId];
        if (cbR) {
            delete _pendingBcmpRender[msg._cbId];
            try { cbR(msg.result || { ok: false, error: '空回包' }); } catch (e5) {}
        }
        return;
    }
    // ★ 2026-10-17：发布前把 bcmp 渲染成真积木（由 kitten4 编辑器页画，官方复用同一套 pv 显示）
    // ★ 2026-10-18：新增官网直传 bcmp 原文的通道（msg.bcmp）——编辑器页负责拆段，见 relayBcmpRender。
    //   注意：只有 bcmp 时 xmls 必须传空数组（不能传 [undefined]——编辑器页靠长度判分支，
    //   长度 1 会走进 xml 分支把 "undefined" 当 XML 解析，假报「没有可渲染的积木」）。
    if (msg.type === 'osb_render_bcmp') {
        var _xmls = (msg.xmls && msg.xmls.length) ? msg.xmls : (msg.xml ? [msg.xml] : []);
        relayBcmpRender(_xmls, sendResponse, msg.bcmp || null);
        return true; // 异步 sendResponse
    }
    /* ★ 2026-10-18：编辑器页 content script 报「Blockly 就绪」。
       ① 记进就绪表（relayBcmpRender 优先挑就绪的页）；
       ② 有等着的自动开页渲染任务（_bcmpAutoOpen）就地转发。 */
    if (msg.type === 'k4_editor_ready') {
        try {
            var _tid = sender && sender.tab && sender.tab.id != null ? sender.tab.id : null;
            if (_tid != null) _k4ReadyTabs[_tid] = Date.now();
            if (_tid != null) {
                for (var _cb in _bcmpAutoOpen) {
                    if (!Object.prototype.hasOwnProperty.call(_bcmpAutoOpen, _cb)) continue;
                    var _job = _bcmpAutoOpen[_cb];
                    if (_job && _job.tabId === _tid && _pendingBcmpRender[_cb]) {
                        delete _bcmpAutoOpen[_cb];
                        _forwardBcmpRender(_job.tabId, _cb, _job.xmls, _job.bcmp);
                        console.log('[BG][bcmpRender] 自动开的编辑器页就绪，转发渲染任务 ' + _cb);
                    }
                }
            }
        } catch (e) {}
        return;
    }
    if (msg.type === 'recruitment_workinfo') {
        relayRecruitWorkinfo(msg, sendResponse);
        return true; // 异步 sendResponse
    }
    if (msg.type === 'get_my_works') {
        relayGetMyWorks(msg, sendResponse);
        return true; // 异步 sendResponse
    }
    // ★ 2026-09-25：开源积木「获取」→ 服务端写入获取者「我的积木」云库（来源=帖作者），
    //   成功后顺手把积木放进打开着的 Kitten4 编辑器（若有）。
    // ★ 2026-10-17：官网「从我的背包获取」→ 编程猫页 content script 拉背包分组+素材
    if (msg.type === 'backpack_list') {
        relayBackpackBrowser('backpack_list_browser', 'backpack_list_done', null, sendResponse);
        return true; // 异步 sendResponse
    }
    // ★ 2026-10-21：官网「再创作」→ 在编程猫登录态下真 fork
    //   接口实证：POST https://api.codemao.cn/nemo/v2/works/{id}/fork（空 body）
    //   匿名调用 401 User-Not-Authentication；GET 同路径 → 40103015 请求方式不支持
    //   ⇒ 必须 POST，且必须带 Codemao cookie。
    //   SW 跨站 fetch 带不上 SameSite=Lax cookie（既有 401 铁证）→ 复用背包那条已验证的
    //   DNR 注入（_bpEnsureCookieRule，规则 id 9010，regexFilter 覆盖 api.codemao.cn）。
    //   返回 { success, workId }（官方响应形如 { Work_id: 新作品ID }）。
    if (msg.type === 'osb_fork_work') {
        (function () {
            var wid = String(msg.workId || '').replace(/[^0-9]/g, '').slice(0, 20);
            var _done = false;
            function finish(o) { if (_done) return; _done = true; try { sendResponse(o); } catch (e) {} _bpReleaseCookieRule(); }
            if (!wid) { finish({ success: false, msg: '缺少作品 ID' }); return; }
            var _timer = setTimeout(function () { finish({ success: false, msg: '编程猫接口超时，请重试' }); }, 15000);
            _bpEnsureCookieRule(function () {
                fetch('https://api.codemao.cn/nemo/v2/works/' + wid + '/fork', {
                    method: 'POST',
                    credentials: 'include',
                    headers: {
                        'Content-Type': 'application/json',
                        'Accept': 'application/json, text/plain, */*',
                        'Origin': 'https://shequ.codemao.cn',
                        'Referer': 'https://shequ.codemao.cn/work/' + wid
                    },
                    body: '{}'
                }).then(function (r) {
                    return r.text().then(function (t) {
                        var j = null; try { j = JSON.parse(t); } catch (e) {}
                        clearTimeout(_timer);
                        if (r.status === 401 || r.status === 403) { finish({ success: false, msg: '请先在浏览器登录编程猫（codemao.cn），登录后重试' }); return; }
                        if (!r.ok) { finish({ success: false, msg: (j && (j.error_message || j.message)) || ('HTTP ' + r.status) }); return; }
                        /* 官方成功响应把新作品 ID 放在 Work_id（社区前端 t.data.Work_id 就是这么读的） */
                        var newId = String((j && (j.Work_id || j.work_id || j.id || (j.data && (j.data.Work_id || j.data.work_id || j.data.id)))) || '').replace(/[^0-9]/g, '');
                        if (!newId) { finish({ success: false, msg: '编程猫没有返回新作品 ID，请到作品管理里确认' }); return; }
                        finish({ success: true, workId: newId, sourceWorkId: wid });
                    });
                }).catch(function (e) {
                    clearTimeout(_timer);
                    finish({ success: false, msg: (e && e.message) || '网络错误' });
                });
            });
        })();
        return true; // 异步 sendResponse
    }
    if (msg.type === 'osb_get') {
        var _osbSenderTab = (sender && sender.tab && sender.tab.id) || 0;
        function _osbProgress(postId, data) {
            /* ★★★ 2026-11-09 混发总进度：把「积木 x/y · 背包 a/b」实时推给发起页 */
            try {
                if (_osbSenderTab) chrome.tabs.sendMessage(_osbSenderTab, { type: 'OSB_GET_PROGRESS', postId: postId, progress: data }, function () { void chrome.runtime.lastError; });
            } catch (e) {}
        }
        (function () {
            var _bgT0 = Date.now();
            _ccOsbBgLogSafe('recv', '收到 osb_get postId=' + msg.postId);
            var _bgMs = function () { return (Date.now() - _bgT0) + 'ms'; };
            var postId = String(msg.postId || '').replace(/[^0-9A-Za-z_]/g, '').slice(0, 40);
            if (!postId) { try { sendResponse({ success: false, msg: '缺少帖子 id' }); } catch (e) {} return; }
            /* ★★★ 2026-11-09 双写锁：同一 postId 只允许一个在途流程。
               双击/重试/多标签页同时点 → 两条 relay 并行写同一背包素材
               （页面内查重是写入前读的，并行时都读到“没有”）→ 背包双份。
               第二个请求挂在第一个的结果上，不再发起 relay。 */
            var _lockKey = postId;
            if (_osbGetInflight[_lockKey]) {
                _ccOsbBgLogSafe('lock', '命中在途锁 postId=' + _lockKey);
                _osbGetInflight[_lockKey].push(sendResponse);
                return true;
            }
            _osbGetInflight[_lockKey] = [sendResponse];
            function _releaseLock(j) {
                var waiters = _osbGetInflight[_lockKey] || [];
                delete _osbGetInflight[_lockKey];
                waiters.forEach(function (cb) { try { cb(j); } catch (e) {} });
            }
            // ★ 背包来源帖：① 先查重（confirm 缺省）—— 已获取过就不再往编程猫塞重复素材；
            //   ② 没有才经编程猫登录态入背包（resource_url 直引）；③ 成功后 confirm:true 让服务端计数+通知
            fetch(CC_API + '/opensource/detail/' + encodeURIComponent(postId), { method: 'GET' })
                .then(function (r) { return r.json().catch(function () { return null; }); })
                .then(function (d) {
                    var post = (d && d.post) || null;
                    _ccOsbBgLogSafe('detail', 'detail 返回(' + _bgMs() + ') sourceType=' + (post ? post.sourceType : 'null'));
                    if (post && post.sourceType === 'backpack') {
                        var mat = post.source || {};
                        if (!mat.resourceUrl) return { success: false, msg: '该帖的背包素材数据已失效' };
                        var _bpCall = function (confirm) {
                            return fetch(CC_API + '/opensource/get/' + encodeURIComponent(postId), {
                                method: 'POST', credentials: 'include',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify(confirm === true ? { confirm: true } : {})
                            }).then(function (r) { return r.json().catch(function () { return { success: false, msg: 'HTTP ' + r.status }; }); });
                        };
                        /* ★ 2026-10-19 重排顺序（用户报告：删掉背包里的角色后，再点添加无效）
                         *
                         *   旧顺序：先问服务端 getUids「你获取过吗」→ 命中就直接 return，
                         *           **真正的入背包逻辑根本不会执行**。
                         *   问题：getUids 是永久黑名单（服务端从不清理），用户把素材从
                         *           编程猫背包里删掉后，黑名单还在 ⇒ 再也加不回来。
                         *
                         *   新顺序：**以编程猫背包的真实内容为准** ——
                         *           ① 直接调 backpack_add_browser，content.js 会先查背包里
                         *              有没有同 resource_url 的素材：
         *                 有 → 返回 already:true（不重复塞）
                         *              没有 → 真正写入背包
                         *           ② 再 confirm:true 让服务端计数+通知作者；
                         *              服务端此时只会补记 getUids（幂等），不再当准入条件。
                         *   这样「删了再添加」立刻恢复正常，也天然防狂点重复。 */
                        return new Promise(function (resolve) {
                            /* ★ 2026-10-19 终版：编程猫登录 cookie 是 SameSite=Lax，SW 跨站 fetch 带不上（Tabbit 实测 401），
                               必须由编程猫页面上下文代理 —— relayBackpackBrowser 用现活页，没有就后台开一个用完即关。 */
                            relayBackpackBrowser('backpack_add_browser', 'backpack_add_done', {
                                material: { name: mat.roleName || mat.name || post.title, resourceUrl: mat.resourceUrl, previewUrl: mat.previewUrl || '', version: mat.version || '4.11.20', groupId: mat.groupId || '' },
                                force: !!msg.force
                            }, resolve);
                        }).then(function (addRes) {
                            _ccOsbBgLogSafe('add', '入背包 relay 返回(' + _bgMs() + '): ' + JSON.stringify(addRes || {}).slice(0, 200));
                            if (!addRes || !addRes.success) return addRes || { success: false, msg: '添加到背包失败' };
                            /* ★ 2026-10-20：查重命中（素材真在背包里）→ 不调 confirm、
                               把 askConfirm 原样传回官网弹确认框，由用户决定是否仍要添加一份。
                               （用户确认后 force 重发，届时 already=false 或 m.force=true 走真写入，
                               那次成功后才 confirm 计数。） */
                            if (addRes.already && addRes.askConfirm) return addRes;
                            /* addRes.already=true（非询问场景，如狂点竞态查重命中）
                               —— 也要走 confirm，否则服务端永远补不上计数。 */
                            return _bpCall(true).then(function (fin) {
                                _ccOsbBgLogSafe('done', 'confirm 返回(' + _bgMs() + '): ' + JSON.stringify(fin || {}).slice(0, 200));
                                /* ★ 2026-10-19 duplicated 只按背包真实状态说话：
                                   addRes.already=false ⇒ 这轮真的执行了写入，素材刚刚进背包 ——
                                   就算服务端 getUids 里有历史记录也不算重复（用户删掉后重新获取，
                                   老逻辑会被永久黑名单挡住永远加不回来，就是本轮投诉的根源）。 */
                                if (fin && fin.success) {
                                    fin.duplicated = !!addRes.already;
                                    if (addRes.already) fin.alreadyInBackpack = true;
                                }
                                return fin;
                            });
                        });
                    }
                    /* 非背包帖：普通 myb 帖直接入库；多选帖（multi）若返回 needConfirm
                       → 先把背包段串行写进编程猫背包，再带 confirm:true 回来真正入库。 */
                    var _selIdx = (Array.isArray(msg.partIndexes) && msg.partIndexes.length) ? msg.partIndexes.map(Number) : null;
                        var _dupOnly = (msg.force && typeof msg.dupOnly === 'number') ? Number(msg.dupOnly) : null;
                        var _getCall = function (confirm) {
                        return fetch(CC_API + '/opensource/get/' + encodeURIComponent(postId), {
                            method: 'POST',
                            credentials: 'include',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify(_selIdx ? (confirm === true ? { confirm: true, partIndexes: _selIdx } : { partIndexes: _selIdx }) : (confirm === true ? { confirm: true } : {}))
                        }).then(function (r) {
                            return r.json().catch(function () { return { success: false, msg: 'HTTP ' + r.status }; });
                        });
                    };
                    return _getCall(false).then(function (j0) {
                        if (!(j0 && j0.success && j0.needConfirm && Array.isArray(j0.backpackMaterials) && j0.backpackMaterials.length)) {
                            /* 纯积木帖：阶段1 就是终点，也报一次进度让遮罩文案准确 */
                            _osbProgress(postId, { mybDone: (j0 && j0.items && j0.items.length) || 0, mybTotal: (j0 && j0.items && j0.items.length) || 0, bpDone: 0, bpTotal: 0 });
                            return j0;
                        }
                        _osbProgress(postId, { mybDone: (j0.items && j0.items.length) || 0, mybTotal: (j0.items && j0.items.length) || 0, bpDone: 0, bpTotal: j0.backpackMaterials.length });
                        _ccOsbBgLogSafe('multi', '需先入背包 ' + j0.backpackMaterials.length + ' 个素材(' + _bgMs() + ')');
                        /* 串行逐个 relay（编程猫页面上下文，同时并发会互相打断） */
                        var mats = j0.backpackMaterials.slice(0, 20);
                        var chain = Promise.resolve({ ok: 0, already: 0, failed: 0, skipped: 0, _mybDone: (j0.items && j0.items.length) || 0, _mybTotal: (j0.items && j0.items.length) || 0 });
                        /* ★★★ 2026-11-09 根治「获取失败」：这条链必须 return！
                           旧代码 mats.reduce(...).then(...) 没 return → 外层 .then(j0) 立刻返回 undefined
                           → sendResponse(undefined) → 页面收到空结果 → 直接报「获取失败」。 */
                        return mats.reduce(function (prev, m) {
                            return prev.then(function (acc) {
                                /* ★ 查重确认后的 force 重发：只补写重复段，其他段本轮已处理过 → 跳过 */
                                if (_dupOnly !== null && Number(m.partIndex) !== _dupOnly) { acc.skipped++; return acc; }
                                return new Promise(function (resolve) {
                                    relayBackpackBrowser('backpack_add_browser', 'backpack_add_done', {
                                        material: { name: m.roleName || m.name || '', resourceUrl: m.resourceUrl, previewUrl: m.previewUrl || '', version: m.version || '4.11.20', groupId: m.groupId || '' },
                                        force: !!msg.force
                                    }, function (res) { resolve(res || { success: false }); });
                                }).then(function (res) {
                                    /* ★★★ 2026-11-10 混发也查重（与单发背包一致）：非 force 且已在背包 → 记录首个重复段 */
                                    if (res && res.success && res.already && !msg.force && !acc._dupAsked) {
                                        acc._dupAsked = 1;
                                        acc.dupName = (m && (m.roleName || m.name)) || '';
                                        acc.dupIndex = Number(m.partIndex);
                                    }
                                    if (res && res.success) { if (res.already) acc.already++; else acc.ok++; }
                                    else acc.failed++;
                                    /* 每个背包段写完实时推进度 */
                                    _osbProgress(postId, { mybDone: acc._mybDone || 0, mybTotal: acc._mybTotal || 0, bpDone: acc.ok + acc.already + acc.failed + (acc.skipped || 0), bpTotal: mats.length });
                                    return acc;
                                });
                            })['catch'](function () { acc.failed++; return acc; });
                        }, chain).then(function (acc) {
                            _ccOsbBgLogSafe('multi', '背包完成 ok=' + acc.ok + ' already=' + acc.already + ' failed=' + acc.failed + '(' + _bgMs() + ')');
                            /* ★★★ 2026-11-10 混发查重：命中且未 force → 暂停，页面弹「仍要再添加一份吗？」
                               myb 段已在阶段1 入库，此处带回计数供页面合并展示 */
                            if (acc._dupAsked) {
                                return { success: true, askBackpackDup: 1, dupName: acc.dupName, dupIndex: acc.dupIndex,
                                         mybOk: acc._mybDone || 0, bpOk: acc.ok, bpAlready: acc.already, bpFailed: acc.failed };
                            }
                            /* 全部失败才报错；部分成功照常 confirm（服务端去重幂等） */
                            if (acc.ok + acc.already === 0 && acc.failed > 0) {
                                return { success: false, msg: '背包素材写入失败，请确认编程猫登录后重试' };
                            }
                            return _getCall(true).then(function (fin) {
                                if (fin && fin.success) {
                                    if (acc.failed > 0) fin.partial = acc.failed;
                                    /* 混发汇总：页面 toast 直接用这些数字 */
                                    fin.bpOk = acc.ok + acc.already;
                                    fin.bpFailed = acc.failed;
                                    fin.bpSkipped = acc.skipped || 0;
                                    fin.mybOk = acc._mybDone || ((fin.items && fin.items.length) || 0);
                                }
                                return fin;
                            });
                        });
                    });
                })
                .then(function (j) {
                    _releaseLock(j);
                    if (j && j.success && j.item && j.item.xml) {
                        try {
                            chrome.tabs.query({ url: ['https://kitten4.codemao.cn/*', 'https://kn.codemao.cn/*'] }, function (tabs) {
                                (tabs || []).forEach(function (t) {
                                    if (!t || t.id == null) return;
                                    try { chrome.tabs.sendMessage(t.id, { type: 'osb_insert', xml: j.item.xml, vars: j.item.vars || [] }, function () { void chrome.runtime.lastError; }); } catch (e) {}
                                });
                            });
                        } catch (e) {}
                    }
                })
                .catch(function (e) { _releaseLock({ success: false, msg: String(e && e.message || e) }); });
        })();
        return true; // 异步 sendResponse
    }
    if (msg.type === 'recruitment_create') {
        relayRecruitCreate(msg, sendResponse);
        return true; // 异步 sendResponse
    }
    // ★ 2026-10-18：官网页（codechat.com.cn）跨站直连 socketcoll 不带 codemao cookie
    //   → 422「用户登录态校验失败」（curl 无 cookie 实测复现；接口本身没变， kitten bundle 仍在用同一路径）。
    //   改由 SW 代查：host_permissions 内的 fetch + credentials:'include' 会带上 codemao 登录 cookie
    //   （与 _fetchCurrentUser 探测登录态同一机制，常驻在线已依赖它）。
    if (msg.type === 'cm_socketcoll_code') {
        (function () {
            var wid = String(msg.workId || '').replace(/[^\d]/g, '');
            if (!wid) { try { sendResponse({ ok: false, status: 0, text: '' }); } catch (e) {} return; }
            fetch('https://socketcoll.codemao.cn/coll/kitten/collaborator/code/' + wid, {
                credentials: 'include',
                headers: { 'Accept': 'application/json' }
            })
            .then(function (r) {
                return r.text().then(function (t) {
                    try { sendResponse({ ok: r.ok, status: r.status, text: t }); } catch (e) {}
                });
            })
            .catch(function (e) {
                try { sendResponse({ ok: false, status: 0, text: '', error: String(e && e.message || e) }); } catch (e2) {}
            });
        })();
        return true; // 异步 sendResponse
    }
    if (msg.type === 'check_login') {
        if (currentUser) { try { sendResponse({ success: true, user: currentUser }); } catch(e) {} return; }
        Promise.all([restoreUserFromStorage(), restoreK4Projects()]).then(function(results) {
            if (results[0] && currentUser) {
                connectWS();
                try { sendResponse({ success: true, user: currentUser }); } catch(e) {}
            } else {
                try { sendResponse({ success: false }); } catch(e) {}
            }
        });
        return true;
    }
});

// ★ 2026-09-12：SW 每次启动（含扩展重载）都扫一遍孤儿标签页并自动刷新，避免“重载完页面全废”。
try { _healOrphanTabs('sw-start'); } catch (e) {}

// ★ 2026-09-19：常驻在线——SW 每次启动都自己确认登录态并保持 WS（不依赖任何编程猫页面）。
try {
    // ★ 2026-09-19：SW 启动也自己拉一次版本信息——保证 popup 顶部横幅里的跳转链接是最新的
    try { checkVersion(); } catch(e) {}
    if (_alwaysOnline) {
        ensureBackgroundLogin(function(ok) {
            if (ok) {
                if (!ws || ws.readyState !== WebSocket.OPEN) connectWS();
                if (Date.now() - _bgNotifLastPoll > 60000) { _bgNotifLastPoll = Date.now(); try { _pollBgNotifications(); } catch(e) {} }
            }
        });
    } else {
        checkLogin();
    }
} catch (e) {}

/* ══════════════════════════════════════════════════════════════════════════
 * ★ 2026-12-13【Pickcat adds Union 接入】安装令牌生成与注册
 *
 * 规范：PCP-1 v1.0 · 6. 安装令牌生命周期 / 5.4 L3 注册与校验
 *
 * 生命周期：
 *   生成：扩展首次安装时生成随机令牌（crypto.randomUUID 去连字符）
 *   存储：仅存 chrome.storage.local，键名 union.installToken
 *   绑定：注册时同时提交 chrome.runtime.id，服务端保证一个扩展 ID 只有一个有效令牌
 *   轮换：chrome.runtime.onInstalled 且 reason === 'install' 时生成新令牌
 *   失效：卸载后服务端记录保留；不得写入日志或同步到远端
 *
 * ★ 为什么并入 background.js 而不是单独开一个 service_worker：
 *   MV3 只允许一个 background service worker，manifest 里写第二个会直接报错。
 * ════════════════════════════════════════════════════════════════════════ */
var _UNION_API = 'https://pua.dao5.fun/api/v1';
var _UNION_PLUGIN_ID = 'fun.dao3.pickcat.codechat';
var _UNION_TOKEN_KEY = 'union.installToken';

/* 规范 6：建议 crypto.randomUUID() 并去除连字符 */
function _ccUnionNewToken() {
    try {
        if (typeof crypto !== 'undefined' && crypto.randomUUID) {
            return crypto.randomUUID().replace(/-/g, '');
        }
    } catch (e) { /* 落到兜底 */ }
    try {
        var b = new Uint8Array(16);
        crypto.getRandomValues(b);
        var s = '';
        for (var i = 0; i < b.length; i++) s += ('0' + b[i].toString(16)).slice(-2);
        return s;
    } catch (e2) { return ''; }
}

/* 规范 5.4.1：注册安装令牌 */
function _ccUnionRegister(token) {
    try {
        return fetch(_UNION_API + '/presence/register', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                installToken: token,
                extensionId: chrome.runtime.id,
                pluginId: _UNION_PLUGIN_ID,
                version: chrome.runtime.getManifest().version
            })
        }).then(function (r) { return r.json().catch(function () { return {}; }); });
    } catch (e) { return Promise.resolve(null); }
}

/* 确保有令牌并注册一次 */
function _ccUnionEnsureRegistered() {
    try {
        return new Promise(function (resolve) {
            chrome.storage.local.get(_UNION_TOKEN_KEY, function (r) {
                var t = (r && r[_UNION_TOKEN_KEY]) || '';
                if (t) {
                    _ccUnionRegister(t).then(function (j) { resolve({ token: t, resp: j }); })
                                       .catch(function () { resolve({ token: t, resp: null }); });
                    return;
                }
                var nt = _ccUnionNewToken();
                if (!nt) { resolve({ token: '', resp: null }); return; }
                var o = {}; o[_UNION_TOKEN_KEY] = nt;
                try { chrome.storage.local.set(o); } catch (e) {}
                _ccUnionRegister(nt).then(function (j) { resolve({ token: nt, resp: j }); })
                                    .catch(function () { resolve({ token: nt, resp: null }); });
            });
        });
    } catch (e) { return Promise.resolve({ token: '', resp: null }); }
}

/* 规范 6：轮换 —— 重新安装（reason === 'install'）时生成新令牌 */
try {
    chrome.runtime.onInstalled.addListener(function (details) {
        if (details && details.reason === 'install') {
            var nt = _ccUnionNewToken();
            if (!nt) return;
            var o = {}; o[_UNION_TOKEN_KEY] = nt;
            try { chrome.storage.local.set(o); } catch (e) {}
            _ccUnionRegister(nt).catch(function () { /* 失败不重试，等下次启动 */ });
        }
    });
} catch (e) { /* 忽略 */ }

/* 启动时也确保已注册（覆盖后台脚本被回收后重启的情况） */
try { _ccUnionEnsureRegistered(); } catch (e) { /* 忽略 */ }

/* ===== 2026 年度拾光报告「拾光机」中转 =====
 * 票据申领 / 跨标签交接握手 / 聚焦社区标签。扩展侧不做任何正文统计。 */
var _yrHandoff = null;
chrome.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
    if (!msg || !msg.type) return;
    if (msg.type === 'yr_ticket') {
        fetch(CC_API + '/year-report/2026/ticket', {
            method: 'POST', credentials: 'include',
            headers: { 'Content-Type': 'application/json' }, body: '{}'
        }).then(function (r) { return r.ok ? r.json() : null; })
          .then(function (j) {
              try { sendResponse(j && j.success ? { success: true, ticket: j.ticket, reportUrl: j.reportUrl } : { success: false }); } catch (e) {}
          })
          .catch(function () { try { sendResponse({ success: false }); } catch (e) {} });
        return true;
    }
    if (msg.type === 'yr_handoff_set') {
        _yrHandoff = msg.payload || null;
        try { sendResponse({ ok: true }); } catch (e) {}
        return;
    }
    if (msg.type === 'yr_handoff_get') {
        var p = _yrHandoff; _yrHandoff = null;
        try { sendResponse({ payload: p }); } catch (e) {}
        return;
    }
    if (msg.type === 'yr_ack') {
        chrome.tabs.query({}, function (tabs) {
            (tabs || []).forEach(function (t) {
                try { chrome.tabs.sendMessage(t.id, { type: 'yr_ack' }); } catch (e) {}
            });
        });
        try { sendResponse({ ok: true }); } catch (e) {}
        return;
    }
    if (msg.type === 'yr_focus_chat') {
        chrome.tabs.query({ url: [
            'https://shequ.codemao.cn/*', 'https://kitten4.codemao.cn/*', 'https://kn.codemao.cn/*',
            'https://pickcat.dao3.fun/*', 'https://shequ.pickcat.com/*'
        ] }, function (tabs) {
            if (tabs && tabs.length) {
                try { chrome.tabs.update(tabs[0].id, { active: true }); } catch (e) {}
                try { chrome.windows.update(tabs[0].windowId, { focused: true }); } catch (e) {}
            }
            try { sendResponse({ ok: true, found: !!(tabs && tabs.length) }); } catch (e) {}
        });
        return true;
    }
    if (msg.type === 'yr_badge_get') {
        chrome.storage.local.get('cc_yr_badge', function (o) {
            try { sendResponse({ badge: (o && o.cc_yr_badge) || null }); } catch (e) {}
        });
        return true;
    }
});
