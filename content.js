// CodeChat - 编程猫聊天扩展 - 内容脚本 v5
// 功能: 私聊/图片/撤回/@/持久化/已读/等级头衔
/* ★★★★★ dev299【版本指纹 —— 用户一眼确认加载的是哪一版】
   背景：manifest 版本号长期停在 2.7.0，用户在扩展页看不到变化，
   反复拿旧版代码测新功能，以为「改了没生效」。
   这里在每个扩展文件头部打一个唯一指纹，页面上能直接读到：
     控制台执行  window.__CC_BUILD__
   就能确认当前加载的到底是哪一版。 */
/* 用 typeof 兜底：这个文件可能跑在 content script（有 window），
   万一被当 service worker 加载也不会抛 "window is not defined"。 */
try { (typeof window !== 'undefined' ? window : self).__CC_BUILD__ = 'dev363-onboard-identity-fix'; } catch (e) {}
/* ★ dev301：把诊断接口挂到【最外层】，不依赖后面那个 IIFE 是否执行成功。
   之前 window.__ccDiag 报 "is not a function"，有两种可能：
     ① 页面没刷新（content script 还是旧的）
     ② IIFE 早期抛错，后面的 window.__ccDiag = ... 根本没执行
   现在在最外层就挂一个【极简版】，只要这个文件被加载就一定存在：
     控制台执行  window.__ccDiag()
   能跑 ⇒ 文件是新的；报 not a function ⇒ 页面没刷新 / 加载的不是这份文件。 */
try {
    (typeof window !== 'undefined' ? window : self).__ccDiag = function () {
        return {
            build: (typeof window !== 'undefined' && window.__CC_BUILD__) || null,
            time: new Date().toString(),
            hasFull: typeof (window._ccDiagFull) === 'function',
            note: '这是【隔离世界】的接口；页面控制台（主世界）请用 cc-diag-bridge.js 提供的 window.__ccDiag()'
        };
    };
} catch (e) {}

/* ★★★★★ dev303【跨世界诊断桥 —— 隔离世界 ↔ 主世界】
   content.js 跑在隔离世界，它挂的 window.__ccDiag 在页面主世界里不存在，
   用户在页面控制台执行必然报 "is not a function"。
   cc-diag-bridge.js（MAIN world）会在页面控制台挂 window.__ccDiag()，
   通过 CustomEvent 向这里要数据；这里负责应答，并把结果写到
   document.documentElement.dataset.ccDiag（主世界同步可读）。 */
(function () {
    'use strict';
    var REQ = '__ccDiag:req';
    var RES = '__ccDiag:res';
    var REP = '__ccDiag:repair';
    try {
        document.addEventListener(REQ, function (ev) {
            var action = (ev && ev.detail && ev.detail.action) || 'diag';
            var out = null;
            try {
                if (action === 'repair') {
                    out = (typeof window.__ccRepair === 'function') ? window.__ccRepair()
                        : (typeof window._ccRepairFull === 'function' ? window._ccRepairFull() : { err: 'no repair fn' });
                } else {
                    out = (typeof window._ccDiagFull === 'function') ? window._ccDiagFull()
                        : (typeof window.__ccDiag === 'function' ? window.__ccDiag() : { err: 'no diag fn' });
                }
            } catch (e) { out = { err: String(e && e.message || e) }; }
            try { out.fromIsolatedWorld = true; } catch (e2) {}
            try { document.dispatchEvent(new CustomEvent(RES, { detail: out })); } catch (e3) {}
        }, false);
    } catch (e) {}
})();

/* ★★★★★ 背景预载：脚本一执行就解码背景图。
   等窗口创建时，这张图已在浏览器的解码缓存里，设置 background 是零延迟的。
   这是"立刻显示"和"等一会才显示"的关键差别。 */
(function _ccEarlyBgPreload() {
    try {
        var raw = localStorage.getItem('cm_bg_mirror');
        if (!raw) return;
        var m = JSON.parse(raw);
        if (!m || !m.bg || typeof m.bg !== 'string') return;
        /* 挂到 window，供 _ccApplyBgTo 判断"这张图已经解码好了" */
        window.__ccBgPreloaded = m.bg;
        var im = new Image();
        im.decoding = 'sync';
        try { im.fetchPriority = 'high'; } catch (e0) {}
        im.src = m.bg;
        if (im.decode) { im.decode().catch(function () {}); }
        window.__ccBgPreloadedImg = im;
    } catch (e) {}
})();

(function() {
    'use strict';

    /* ★ 2026-12-19 挑战码改版：不再把码追加在原签名末尾，而是【整段签名临时替换为随机码】，
       原签名只保存在内存里，验证结束（成功/失败/异常）立刻写回并回读确认。
       临时码由服务端下发：12 位 base64url（A-Za-z0-9_-）。 */
    function _ccBuildTempSig(orig, code, maxLen) {
        var c = String(code || ''), lim = Number(maxLen) || 60;
        if (!c || c.length > lim) return '';
        return c;   /* 整段替换：临时签名里不保留任何原签名字符 */
    }
    function _ccPatchSignature(msg, cb) {
        try {
            var id = String(msg.id || ''), code = String(msg.code || '');
            var isPc = /pickcat/.test(location.hostname);
            /* PICKCAT：读写都走同源 /api/v1/users/<id>；编程猫：读 /api/user/info，写 tiger/v3/accounts/info。
               这两个官方接口由浏览器带着本地登录态访问，不经过 CodeChat 服务器。 */
            var readUrl = isPc ? (location.origin + '/api/v1/users/' + encodeURIComponent(id)) : 'https://api.codemao.cn/api/user/info';
            var writeUrl = isPc ? (location.origin + '/api/v1/users/' + encodeURIComponent(id)) : 'https://api.codemao.cn/tiger/v3/web/accounts/info';
            var readSig = function (j) {
                if (isPc) return String((j && j.bio) || '');
                var u = (j && j.data && j.data.userInfo) ? (j.data.userInfo.user || j.data.userInfo) : (j || {});
                return String(u.discription || u.description || u.signature || '');
            };
            var writeBody = function (sig) { return isPc ? JSON.stringify({ bio: sig }) : JSON.stringify({ discription: sig, description: sig }); };
            var hdr = { 'Content-Type': 'application/json', 'Client-Id': 'WEB' };
            function writeSig(sig) {
                return fetch(writeUrl, { method: 'PATCH', credentials: 'include', headers: hdr, body: writeBody(sig) })
                    .then(function (r) { if (!r.ok) throw new Error('write ' + r.status); return r; });
            }
            function readRemote() {
                return fetch(readUrl, { credentials: 'include' })
                    .then(function (r) { if (!r.ok) throw new Error('read ' + r.status); return r.json(); })
                    .then(readSig);
            }
            if (String(msg.op) === 'restore') {
                var orig0 = String(msg.orig || '');
                /* ★ 2026-12-19：官方签名接口有缓存延迟，回读可能滞后；
                   加大重试次数与间隔，确保原签名真正写回（用户投诉「有时不修改回来」）。 */
                var MAX_TRY = 8;
                function attemptRestore(n) {
                    var wrote = false;
                    writeSig(orig0).then(function () {
                        wrote = true;
                        return new Promise(function (res) { setTimeout(res, 160); });
                    }).then(readRemote).then(function (now) {
                        if (String(now) === orig0) return cb({ ok: true, restored: true, verified: true, attempts: n });
                        throw new Error('readback_mismatch');
                    }).catch(function (e) {
                        if (n < MAX_TRY) { setTimeout(function () { attemptRestore(n + 1); }, Math.min(1200, 400 * n)); return; }
                        /* 已经 PATCH 成功过就不能谎报失败丢弃原签名：如实告诉调用方是「已提交但回读未一致」 */
                        if (wrote) return cb({ ok: true, restored: true, verified: false, attempts: n, msg: '已提交恢复，回读暂未一致: ' + e.message });
                        cb({ ok: false, msg: '恢复原签名失败: ' + e.message, attempts: n });
                    });
                }
                attemptRestore(1);
                return;
            }
            if (!code) return cb({ ok: false, msg: '缺少挑战码' });
            readRemote().then(function (orig) {
                var temp = _ccBuildTempSig(orig, code, 60);
                if (!temp) throw new Error('code_invalid');
                return writeSig(temp).then(function () {
                    /* 写完回读确认临时签名已生效；回读有缓存延迟时最多再读 2 次。
                       即使回读未一致也返回 ok+orig：PATCH 已成功，后台必须把 orig 留着并负责恢复。 */
                    function confirm(n) {
                        return new Promise(function (res) { setTimeout(res, 120 * n); }).then(readRemote).then(function (now) {
                            if (String(now) === temp) return true;
                            if (n < 3) return confirm(n + 1);
                            return false;
                        }).catch(function () { if (n < 3) return confirm(n + 1); return false; });
                    }
                    return confirm(1).then(function (matched) { cb({ ok: true, orig: orig, temp: temp, readback: !!matched }); });
                });
            }).catch(function (e) { cb({ ok: false, msg: '签名失败: ' + e.message }); });
        } catch (e) { cb({ ok: false, msg: '异常: ' + e.message }); }
    }


    /* ★ 2026-12-19 关注状态本地查询：仅在编程猫示例页上被后台调用，用页面本地登录态直连官方 honor，
       只把 true/false 回给后台；cookie 不经过任何第三方服务器。 */
    function _ccFollowStatusLocal(msg, cb) {
        var uid = String((msg && msg.uid) || '').replace(/[^0-9]/g, '');
        if (!uid) { try { cb({ success: false, msg: '缺 uid' }); } catch (e0) {} return; }
        var done = false;
        var timer = setTimeout(function () { if (done) return; done = true; try { cb({ success: false, msg: '本地查询超时' }); } catch (e1) {} }, 6000);
        fetch('https://api.codemao.cn/creation-tools/v1/user/center/honor?user_id=' + encodeURIComponent(uid), { credentials: 'include', headers: { 'Accept': 'application/json' } })
            .then(function (r) { return r.text(); })
            .then(function (txt) {
                if (done) return; clearTimeout(timer); done = true;
                var j = null; try { j = JSON.parse(txt); } catch (e2) {}
                var d = (j && j.data) ? j.data : j;
                if (!d || d.error_code) { try { cb({ success: false, msg: 'api-err' }); } catch (e3) {} return; }
                try { cb({ success: true, attention: !!d.attention_status }); } catch (e4) {}
            })
            .catch(function (e) { if (done) return; clearTimeout(timer); done = true; try { cb({ success: false, msg: String(e && e.message || e) }); } catch (e5) {} });
    }

    /* ★ CSP 剥离器（顶层，供全文件所有 innerHTML 赋值使用）：
       页面 script-src 'self' 会拦截内联 on* 事件属性，而 innerHTML 解析会同步触发它们，
       MutationObserver 事后清理来不及 → 控制台刷 CSP 报错。赋值前先从字符串里剥掉。 */
    function ccStripInlineAttrs(html) {
        return String(html).replace(/\s+on[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '');
    }

    /* 统一设置 HTML：先剥掉内联 on* 属性（页面 CSP 会拦截，且 innerHTML 解析时同步触发），再赋值。 */
    function ccSetHtml(el, html) {
        if (!el) return;
        try { el.innerHTML = ccStripInlineAttrs(html); }
        catch (e) { try { el.innerHTML = html; } catch (e2) {} }
    }

    /* 替代内联 onclick 的委托监听（页面 CSP 禁止内联事件属性）。
       data-cc-open-site   → 打开 CodeChat 站点
       data-cc-open-store  → 打开扩展商店页
       data-cc-close-banner→ 隐藏更新横幅
       data-cc-close-about → 隐藏关于区块 */
    function ccBindHookDelegates() {
        if (window._ccHookDeleg) return;
        window._ccHookDeleg = true;
        document.addEventListener('click', function (e) {
            var t = e.target;
            if (!t || !t.closest) return;
            /* ★ 2026-12-26 转发卡片：点开看详情。
               放在最前面，避免被后面别的委托逻辑吃掉点击。 */
            var fwc = t.closest('.cm-fwd-card');
            if (fwc) {
                e.preventDefault(); e.stopPropagation();
                try { _cmOpenForwardDetail(fwc); } catch (eF) {}
                return;
            }
            /* ★★★★★ dev312 修「✕ 点了没反应」：
               旧顺序先判 [data-cc-open-site] 再判 [data-cc-close-banner]，
               而「新版本可用」横幅整条都是 data-cc-open-site="1"、
               它右上角的 ✕ 是 data-cc-close-banner="1" 且【在横幅内部】
               ⇒ t.closest('[data-cc-open-site]') 会先命中横幅
               ⇒ 点横幅的 ✕ 被当成「点横幅」⇒ 打开官网并 return
               ⇒ 关闭横幅的分支永远执行不到 ⇒ 用户以为「✕ 点不了」。
               修法：把【关闭类】的判断放在【打开类】之前
               （关闭的语义永远比打开优先）。 */
            var cb = t.closest('[data-cc-close-banner]');
            if (cb) {
                e.preventDefault(); e.stopPropagation();
                var ban = document.getElementById('cm-update-banner');
                if (ban) ban.style.display = 'none';
                try { chrome.storage.local.remove('cm_pending_update'); } catch (eClr) {}
                return;
            }
            var ca = t.closest('[data-cc-close-about]');
            if (ca) {
                e.preventDefault(); e.stopPropagation();
                var ab = document.getElementById('cm-about-section');
                if (ab) ab.style.display = 'none';
                return;
            }
            var store = t.closest('[data-cc-open-store]');
            if (store) {
                e.preventDefault(); e.stopPropagation();
                /* ★ dev367：更新下载一律指向【CodeChat 镜像】（自有服务器），
                   商店安装者才跳商店页 —— 不再硬编码商店页，也不再跳 GitHub。 */
                var _dlUrl = (typeof CC_DOWNLOAD_URL !== 'undefined' && CC_DOWNLOAD_URL) ? CC_DOWNLOAD_URL : '';
                if (!_dlUrl) {
                    try {
                        var _inst = '';
                        if (chrome.management && chrome.management.getSelf) {
                            /* 同步拿不到 installType 时，默认给开源版镜像地址 */
                            _dlUrl = (typeof CC_DOWNLOAD_GITHUB !== 'undefined' && CC_DOWNLOAD_GITHUB) ? CC_DOWNLOAD_GITHUB : '';
                        }
                    } catch (err) {}
                }
                if (!_dlUrl) _dlUrl = CC_SERVER + '/';
                try { window.open(_dlUrl, '_blank'); } catch (err) {}
                return;
            }
            var site = t.closest('[data-cc-open-site]');
            if (site) {
                e.preventDefault(); e.stopPropagation();
                try { window.open(CC_SERVER + '', '_blank'); } catch (err) {}
                return;
            }
        }, true);
    }
    try { ccBindHookDelegates(); } catch (e) {}

    var currentUser = null;
    var chatVisible = false;
    var chatContainer = null;
    var _wsListenerAttached = false;
    var _prevOnlineIds = {};
    var IS_CODECHAT_SITE = window.location.hostname === CC_HOST + '';
    // ★ 2026-11-01 CC 层：PICKCAT 站点分支——面板/样式/交互与 shequ 完全同源（本文件全部逻辑复用），
    //   差异仅在登录管道：pickcat 域没有编程猫 cookie，改走 cc 断言（background 读 pickcat_session
    //   → /api/cc/assert/pickcat → 返回 pickcat 身份 → onUserFound 同一管道）。
    //   发消息时 background 侧按 IS_PICKCAT 自动打 senderProvider:'pickcat'（服务端验签）。
    /* ★ 2026-12-19：PICKCAT 现在的主域名是 shequ.pickcat.com（旧域名 pickcat.dao3.fun 仍兼容）。
   旧代码只认旧域名 → 新域名下 IS_PICKCAT=false：登录走错编程猫通道、api.codemao.cn 不被短路（满屏 CORS）、
   发送消息 fromPickcat=false（没有 pickcat 标/成就徽章）、邀请码刷新仍去调编程猫接口。统一在此判定。 */
var IS_PICKCAT = /(^|\.)pickcat\.(dao3\.fun|com)$/i.test(window.location.hostname);
    /* ★ dev364：本页面向后台自报的状态。PICKCAT 必须独立成 on_pickcat，
       否则在 pickcat 页会被显示成「在线」甚至「不在社区」。
       权威状态仍由 background 按聚焦标签页推导，这里只做乐观提示与去重键。 */
    function _ccMySurfStatus() {
        if (IS_PICKCAT) return 'on_pickcat';
        return IS_CODECHAT_SITE ? 'on_site' : 'online';
    }
    // ★ CC 层 v2：pickcat 页拦截编程猫 API（协作/登录兜底等路径在 pickcat 域必然 CORS 失败，
    //   与其等它报错刷屏，不如直接短路——这些功能本来就只属于编程猫域）
    if (IS_PICKCAT && typeof window.fetch === 'function') {
        var _origFetch = window.fetch;
        window.fetch = function (input) {
            try {
                var url = typeof input === 'string' ? input : (input && input.url) || '';
                if (url.indexOf('api.codemao.cn') !== -1) return Promise.reject(new Error('blocked-on-pickcat'));
            } catch (e) {}
            return _origFetch.apply(this, arguments);
        };
    }

    // ===== 全局屏蔽 chrome.runtime.sendMessage 失败刷屏 =====
    // 扩展更新/重载后，旧 content script 的 runtime context 失效，
    // 每次 sendMessage 都抛 "Extension context invalidated"，控制台被刷屏。
    // 用全局 patch 拦截失败，静默处理。
    (function _patchRuntimeAPI() {
        if (typeof chrome === 'undefined' || !chrome.runtime || !chrome.runtime.sendMessage) return;
        var origSend = chrome.runtime.sendMessage;
        chrome.runtime.sendMessage = function(msg, cb) {
            try {
                return origSend.call(chrome.runtime, msg, function(resp) {
                    try {
                        if (chrome.runtime.lastError) { try { if (cb) cb(undefined); } catch(e) {} return; }
                        try { if (cb) cb(resp); } catch(e) {}
                    } catch(e) {}
                });
            } catch(e) {
                // 同步抛错（context invalidated），静默
                try { if (cb) cb(undefined); } catch(e2) {}
            }
        };
    })();

    // ===== MV3 Service Worker 保活 =====
    // Chrome MV3 的 SW 空闲 ~30s 会被休眠，休眠会杀掉 background 的 WebSocket 连接，
    // 导致在线列表反复横跳。content script 保持一个长连接 Port，Port 存活期间 SW 不休眠。
    (function _keepAliveSW() {
        function _openPort() {
            try {
                var port = chrome.runtime.connect({ name: 'cm_keepalive' });
                port.onDisconnect.addListener(function() {
                    setTimeout(_openPort, 1000); // SW 重启后自动重连 Port
                });
            } catch(e) {
                setTimeout(_openPort, 3000);
            }
        }
        _openPort();
    })();

    // ===== 等级头衔配置 =====
    /* ★ dev235：CDN 反爬升级 —— badge*.png URL 现在返回 200+JS 挑战页（text/html），
     *   图片解码失败 ⇒ 所有等级徽章空白。真机已用浏览器过挑战抓下 4 张原图，
     *   直接内嵌 data URI（各 ~3KB），彻底不再依赖 CDN。 */
    var BADGE_BASE = '';   /* 兼容旧拼接：留空 ⇒ BADGE_IMAGES[lv] 即完整 URL */
    /* ★ 2026-11-01 CC 层：PICKCAT 来源小图标（12px，内嵌 data URI，规避 CDN 反爬——徽章同款策略）
       源：https://pickcat.dao3.fun/favicon.png 缩至 12×12 */
    var CC_PC_ICON = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAwAAAAMCAYAAABWdVznAAAAAXNSR0IArs4c6QAAAARnQU1BAACxjwv8YQUAAAAJcEhZcwAADsMAAA7DAcdvqGQAAAHRSURBVChTvZHPS5NxAMa/l8BbGASyZjGigxMmBSlhvxarl1ZLy2ZkA5cHX2m+HWZNp65F0WEmignLFhS4KLBDRQw1NJqUzRmJVjhaixkKMTcw0tLc+kQjor+g5/Z84HN4eIT4bxmT9K63hyVvrRBr/+WPdYVS7JhpaNSw+8JfeCtH5M+cU6D3JlNlB8MB3daK4dLSyuCeYuecIkP4GdEGBZ8Q6qzQr9lwKHmtjWRfLzQ7YKQdQh643Miiu5XUyyGS3g4GNqvLs8LzfbusKVsN3+z14GqB7kbodMBFN2lnA6kzNaw02Xm6d4ctK0TNRwNzipV7ei0pRz3p2z7o6iBuNfPQuJ2ZOgu0nOddmXFQtKtU+YnqqtW4pZzRZpnIIz+Tssyn+36mAn4GKg1MVOznp93GfPXJjLhbsKVk2VoFV68A35kdfEBCOkHM87sDsxEyTjsoMivyaURXXt7696YDi0TGSbPMl/gbYje6mX8VJL2a5AdLZCZfgFLLh+OmpewGf1GB5bXH/Tne30dqfJiF6RBfp8dYmAiSCD0heqeHsNHw8XqR9tSfJzblaITQNWk2mjt3lpztkfStPqPhklfSu9qKt9nqVKoja3JzC4Vau+4X0QQL+rMKpSgAAAAASUVORK5CYII=';
    /* ★ 2026-11-01：pickcat 头像统一走官网代理（pickcat 下发 CORP: same-origin，跨站 <img> 全破图） */
    var _CC_SITE = CC_SERVER + '';
    function _ccAvatarUrl(u) {
        var s = String(u || '');
        if (!s) return '';
        /* ★ 2026-12-30：服务端 _fwdSafeAvatar 会把 pickcat 头像规范化成相对路径
           /api/cc/avatar-proxy?url=...，之前落到下方 charAt(0)==='/' 被清空成 '' → 破图。 */
        if (s.indexOf('/api/cc/avatar-proxy') === 0) return CC_API + s.slice('/api'.length);
        if (s.indexOf(_CC_SITE + '/api/cc/avatar-proxy') === 0) return CC_API + s.slice((_CC_SITE + '/api').length);
        if (s.indexOf('https://pickcat.dao3.fun/api/v1/') === 0) {
            return CC_API + '/cc/avatar-proxy?url=' + encodeURIComponent(s.slice('https://pickcat.dao3.fun'.length));
        }
        if (s.indexOf('/api/v1/') === 0) {
            return CC_API + '/cc/avatar-proxy?url=' + encodeURIComponent(s);
        }
        /* ★ 2026-11-08：把 pickcat 裸 uuid 补全为完整代理 URL；
           其余残缺路径（如 /9b80-xxx:1）不再拼进 avatar-proxy（服务端只放 /api/v1/ 前缀，
           其他会 400/404 刷屏）——直接原样返回，落到 onerror 占位。 */
        if (/^[0-9a-f-]{8,}$/i.test(s)) {
            return CC_API + '/cc/avatar-proxy?url=' + encodeURIComponent('/api/v1/avatars/' + s);
        }
        /* ★★★ 2026-11-08 防御：残缺路径（以 / 开头但不是 /api/v1/，如 /9b80-xxx:1）
           一律返回空串 → 调用点落到 onerror 占位，不再发起必败的 proxy 请求（404 刷屏）。 */
        if (s.charAt(0) === '/') return '';
        return s;
    }
    /* ★ 气泡来源小图标：shequ → shequ favicon（内嵌 data URI）；pickcat → pickcat favicon；默认 shequ */
    /* shequ 真实 favicon（ico 内嵌，问题8修正：不再用自绘 SVG） */
    var CC_SQ_ICON = 'data:image/x-icon;base64,AAABAAEAICAAAAEAIACoEAAAFgAAACgAAAAgAAAAQAAAAAEAIAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABJ6LgMgg1gdOZGDNFWip0xtsMNlhL3RdJPG13yby9l9m8vZdpXH12eGv9NNbrHBNVWhmxMwjGgAFHssAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAFHw+KEiZlV55ts+JptL9tNDq/87q+P/f9///6P////H////x////7////+/////v////6////+b+///h+v//xeHx/4qm0fs6VKGxABB6RAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAJdQIBHoJgQF+nv5iy1v/N5/f/5v///+v////k/f//3vf//9/5///P7Pv/t9Tu/63L5/+uy+j/sM7p/7jW7v/F4/f/1/P//9z2///g+f//7v///9z4//+WrtP/HjeQmwAHcxQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAFn1WUmqs0bbR6P/p////6f///9jy/v/R6/v/z+n5/9Ls+//S7vz/psHi/56z1/+0wN3/xM3j/8jR5v/EzuT/vsri/67B3v+ku9z/u9bu/9Xv/f/N5/n/1vD9/+7////Z8vr/Wna04wAJdToAAAAAAAAAAAAAAAAACXUIFy+Ml6C52f/o////6P///9Ps+//M5vj/z+n5/8/p+f/P6fn/1fH9/6a/4P+3vtr/8PD2////////////////////////////+Pf6/9/f7P+dsdX/y+f5/9Tt/P/O6Pn/y+b5/+H6///v////Y3+86wALdi4AAAAAABF5CjtVor/P6vb/7v///9Ls/P/N5/j/z+n5/8/p+f/P6fn/z+n5/9Ls+/+92vH/sL/c/////////////////////////////////////////////////8nQ5f+tyuj/2vT//8/p+f/P6fn/zOf4/9rz/v/q////UHGy1wANeAwAAAAARmes1en////U7/3/0uz6/9Ls+v/Q6/n/z+n5/87o+f/P6fn/0+38/7TR7P+/y+P//////////////////////////////P3/9/X5//Hw9v/y8ff/xMnf/6C73v/Y8///z+n5/8/p+f/P6fn/zej5/+3///+eut3/ABJ7QAAIdRx1l8Hj9////+P////e+/3/4P3+/+T////m////3/v9/9Pt+v/Q6vv/utfw/6m42P///f3/9fT4/9DU5/+2wt7/ssHe/6y+3f+qvt7/qL7e/6nA3/+huNr/u9bt/9Tv/f/P6fn/z+n5/83n+P/Q6fn/8v///5272f8AFXxYIT2RhbfO8/+Nl+n/YGvZ/11n2v9mb9v/eIbg/5qt6v/C2vb/3Pj9/+n////l////tNDm/6m31v+mudr/pL/f/7PQ6/+72vH/zOf2/+H2+//c8/v/y+j5/87q+//T7fz/zuj5/9Dq+f/T7vr/4P3+/+b////Q6Pn/4/r//0dnq7UcPJ7NLCjS/wUAw/8JBsH/CgfC/woGwv8JBcH/CQjC/xgWxf9ZUdT/f33e/6qu6v/N2vb/xeLw/93+/f/w////6f///+3////L5fn/fbLt/6TM8//m+v3/5f///+L////l////5v///9v3/f+zyvL/bnrd/yYi0P9MS+D/QF2v5QAghU4CF5zVICHH/yMiy/8iIsj/ISLI/yEhyP8MCMP/XFHT/2aj6/8PX+X/H0vf/zxK1v9hYtv/eojj/56y6/+xwO//qs/0/ziT5/8AY9v/CXPf/3a47v/I3vn/ssX0/5+y7P9+i+L/TFPU/x0cx/8KBcX/Cw65+wAOlL8AHIBIAAAAAAQljHweIMX/ISDL/yAgyP8hIcj/FRXG/0Iwyv+e2/z/Ld///zeh1f86hMH/Iaj0/3ew7P9nVtT/AAC+/xgOw/8QK8v/C1TX/xld2f8SUtb/DTfS/xsdt/8XE73/ExHU/woGxf8PDMn/HBvQ/yMe0f8LJJrNAAAAAAAAAAAAAAAABiWQlR8gyP8hIMr/ICDI/yIiyP8MCsP/Zl3W/6L0//9Gsun/OEeO/zs9gf8kntr/qv///9zR8v8JBcL/ExPF/xoWxf8hG8f/IBzH/yIax/8gFsz/Eg+5/wQDeP8UE6n/JCTV/yIizP8aGa3/IR3K/wsknrMAAAAAAAAAAAAAAAAEJo6DHiDE/yIgzP8gIMj/IiLI/wUEwf92eN7////////59/9hYZr/KTyH/xmd4/+z////59n1/xYUxv8XGMb/ICDI/yAex/8gH8j/IB/I/yAfx/8kJNX/GRmr/wUFXv8ICGL/BQVT/w8Ng/8jIdP/ByWUlQAAAAAAAAAAAAAAAAEmhlobIb3/IiDO/yAgx/8iIsj/AwPB/39+3///////3vr//zeP0P8KhdL/Qcz///n////Nwu//CAjC/x0dx/8gIcj/IBzH/x4Pw/8eFMT/ICDI/yAhyP8kJNX/Hh7A/xISkv8TE5P/IR/L/yAiyv8CJYhqAAAAAAAAAAAAAAAAACZ8HhMjrPUlH9L/ICDH/yEhyP8ODsT/REPR///////d////ct///4bm///u/////////2Vm2f8HB8L/IiPJ/x0Nwf8fFcb/KWDh/yM40P8dB8D/HxbF/yAiyP8hIc7/JCTX/yMk1/8lINT/FyG1/wAnfi4AAAAAAAAAAAAAAAAAAAAAByaUrSEezf8hH8r/ICDI/x8fx/8LC8P/enne///8/f////////////////+Tk+X/DxDE/xsYxv8dBcD/JTvZ/y2O6f8nl9H/Mbj1/yxw5/8gGMf/HgvC/yAdx/8gIcf/ICDI/yAczv8MIqDVACh8BAAAAAAAAAAAAAAAAAAAAAAAKX0yDBiu9RoUzv8jIsj/ISHI/xwcx/8FBcL/Pj7P/4WC4P+LieH/UFDU/wcJw/8XDsP/HwvC/y1w7P8so+T/Kqbb/xZEnv8pmtn/LKzg/zGu9P8nT9v/Hw7F/x8Uw/8hIM3/Eha8/wAihXAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABHY7HVOjrW/xEPw/8iIsn/IiLI/x8fyP8KCsP/BQXB/wcHwf8ICcL/HBHD/yAPxP8rd+f/LKrd/xRImv8VP53/Hma4/yR/y/8YTKT/I4jH/yun4v8seub/HiDI/xQNx/9medP/HEKNYgAAAAAAAAAAAAAAAAAAAAAAAAAAAAt3HJGyzevB0/r/ExDG/xAPwv8iIsn/ISHI/yEhyP8fH8j/HiDI/x8Xxf8gGcb/Lo/s/zPI9P8ZU6f/HWG0/xEwkP8MGn//EzWU/w0cgf8NHoP/DyeI/zDF6f8Xe+f/OijS/9ns//9CZKOnAAAAAAAAAAAAAAAAAAAAAAAAAAAAEnoig6XK8e7///95d+//GxrH/wwMv/8dHcf/ISHI/yAgyP8gGcb/IBrG/zCm8v845P//HWGz/xIyk/8faLr/F0mi/wgHcf8QKov/ECeL/xIykv8ZW6b/HKvs/y1P2v+Rgvf/2en//1Z2r8kAAAAAAAAAAAAAAAAAAAAAAAAAAAAReBp/ocjp0t///6ek//+Vlfj/R0fY/xERwv8PD8D/HBvG/yEcx/8hIMj/Knvk/zbT//8ec7f/AwBi/yFwwP8ni9P/DBmA/xlMo/8ZWqn/B0id/xiN5P9Haej/l4X0/6ak///M2f//aYm50QAAAAAAAAAAAAAAAAAAAAAAAAAAAAh0DHSUwN3S4v//lpP//6qq//+qqv//dHTq/y8u0f8NCsP/BgXB/xELw/8dBL//JDnS/y2Q5/8fdbr/FUub/yJ5w/8XTqL/GEqh/yBow/8vb9P/Y3Du/52G+/+mpf//lpL//9Li//9nh7jPAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWXiwy9Xp//+bmP//mpr//52d//+koP//rbL//6G17f9zetz/T0nQ/yAhyf8ZBMD/HgzF/ylX4v8kZs3/KpHa/yqQ3/8ILqb1M1jC98TW9//6////vsf//5WU/v+dnv//2vH//0Vmp7UAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA2V6Cn1/L+/6Sm//+Qiv//lJH//6eu/f/T7Pz/+f////f//v+M1fz/Jp/3/yeS8f8pe+f/J2ji/y6N9f8ys///M7z//w5RsNEEBGguN1GZj5a31f/h/P3/5Pn//+bz///E4fL/EC+LcgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA0vjHDD4u7/xtX//5+i/P/A1Pz/5fv7/+z29/++4/r/VsX+/x+3//8twf//M8f//zLK//8yyv//McT//zC8//83z///Io/b+wAdfhwAAAAAAAd0MilHmZl4mMTvyuHu/2GAuu0ADHcSAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA14LImm0f//////6/////L////Q7fr/gM77/zC3/v8YsP//Lbb//zK3//8wtv//MLb//zC2//8wtv//MLb//zbJ//8jj93/ACiHPAAAAAAAAAAAAAAAAAAVfRoFKIdqASWFSgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAHz6Vl5qy1f2RrdH1VWao1SR/zPUcvv//JrL//zK5//8xuv//MLb//zC3//8wt///MLf//zC3//8wt///N8z//xp1xe0AEnQWAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAFnwEABN8OAAOeCQAAGocC2vA5TfM//81wf//Ncf//zG6//8yvP//Mbr//zC2//8wt///MLb//zK///8zwP//CT+aqwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAPdAQadMbdPuD//y2u8/8UW7LzKJ7n/zTE//8zwv//NMT//zC3//8yvf//Odb//xp2x/kAEHUoAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABd5AhNgttsnm+L/Bi+NgQAKcDAPT6bFDEScpxNbsdUvtfX/OM7//zfO//8ijNb/ABp8XgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAASiHTgAfgVAAAAAAAAAAAAAVeAIAAAAAAA1yCgUykYMUYLXLDk+psQAZfUwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA//AB//8AAD/8AAAP8AAAB8AAAAOAAAABgAAAAYAAAAEAAAAAAAAAAIAAAAHAAAADgAAAA4AAAAPAAAAHwAAAB8AAAAfgAAAP4AAAD+AAAAfgAAAH4AAAB+AAAAfgAAAH4AAED/AABw/wAAf/8AAH//8AB///AA///xAf///+P/8=';
    function _ccSrcIconHtml(provider) {
        var isPc = provider === 'pickcat';
        var src = isPc ? CC_PC_ICON : CC_SQ_ICON;
        var tip = isPc ? '来自 PICKCAT' : '来自编程猫社区';
        return ' <img class="cm-src-icon" src="' + src + '" alt="" title="' + tip + '" style="width:12px;height:12px;vertical-align:-2px;margin-left:3px;border-radius:3px;">';
    }
    /* ★ CC 层 v2 根治「双份消息/自己视角错乱/自己和自己聊天」：
       真根因：checkLogin 每 3 秒跑 onUserFound → 重建 currentUser（shequ uid 覆盖回 id，
       挂对象上的 ccUid 被抹掉）→ 服务器回显 senderId=ccUid 时 isMine 判定失败 → 双份+他人视角。
       方案：① ccUid/legacy 持久化到模块级 _ccState + storage（重建抹不掉）
             ② onUserFound 重建后立刻重新应用
             ③ 所有"是不是我"判定走 _ccIsMe（认全部 ID） */
    var _ccState = { ccUid: '', legacy: '' };

    /* ★★★ 同步恢复（关键）：chrome.storage 是异步的，
       消息渲染常常早于它完成 → 那时 _ccState.ccUid 还是空
       → _ccIsMe 把所有消息判成「不是我」→ 自己的消息变他人视角。
       localStorage 是同步 API，页面一加载就能立刻读到。 */
    try {
        var _syncState = JSON.parse(localStorage.getItem('cc_state_sync') || 'null');
        if (_syncState && _syncState.ccUid) {
            _ccState.ccUid = String(_syncState.ccUid);
            _ccState.legacy = String(_syncState.legacy || '');
        }
    } catch (e) {}

    try {
        chrome.storage.local.get(['cc_state'], function (r) {
            if (r && r.cc_state && r.cc_state.ccUid) {
                _ccState.ccUid = String(r.cc_state.ccUid);
                _ccState.legacy = String(r.cc_state.legacy || '');
                /* 同步镜像一份，下次启动可立即读到 */
                try {
                    localStorage.setItem('cc_state_sync', JSON.stringify({
                        ccUid: _ccState.ccUid, legacy: _ccState.legacy
                    }));
                } catch (e2) {}
                _ccApplyState();
            }
        });
    } catch (e) {}
    function _ccApplyState() {
        if (!currentUser || !_ccState.ccUid) return;
        var id = String(currentUser.id);
        if (id === _ccState.ccUid) return;
        /* ★★★★★ dev298 根治「所有公共频道消息都变私聊」：
           旧判定 `id === _ccState.legacy || /^\d+$/.test(id)` 里，
           `/^\d+$/` 这条太宽 —— currentUser.id 在登录切换窗口期可能还是
           【别人的编程猫 uid】（页面缓存/URL 带参/onUserFound 重建竞态），
           于是那个「别人的 id」被写进 currentUser.legacyId
           ⇒ _ccMyIds() 把它当「我」
           ⇒ _ccSamePerson(a,b) 的 `ids[a] && ids[b]` 判同一人
           ⇒ 别人的私聊会话键被合并 ⇒ 私聊消息全都灌进同一个会话
           ⇒ 表现为「公共频道消息全变私聊」。

           修法：只有【明确等于我已知的 legacy id】时才认；
           其它来路不明的数字 id 一律不认（宁可不迁移，也不误认成「我」）。 */
        /* ★★★★★ 治「我的消息变成别人视角」：
           ccUid 是服务端认证过的【本人】标识，只要存在就必须挂上。
           旧逻辑要求 id === _ccState.legacy 才挂，而 onUserFound 每 3 秒
           用 data.id 重建 currentUser 会把 ccUid 冲掉；只要 data.id 与
           legacy 不等（格式不同 / legacy 未就绪 / 页面缓存旧值），
           ccUid 就永远挂不回来 ⇒ _ccIsMe 认不出自己的消息
           ⇒ 自己的消息显示成他人视角（左侧气泡、可举报）。

           legacyId 仍只在确认相等时记录 —— dev298 的防误认逻辑保留。 */
        if (_ccState.ccUid) {
            currentUser.ccUid = _ccState.ccUid;
            /* 只有确认过 identity 才把主 id 换成 ccUid；
               否则保留页面 uid，避免影响依赖 uid 的既有逻辑 */
            if (id === String(_ccState.legacy) ||
                id === String(_ccState.ccUid) ||
                (_ccState.legacy && String(_ccState.legacy) === id)) {
                currentUser.legacyId = id;
                currentUser.id = _ccState.ccUid;
            }
        }
    }
    function _ccMyIds() {
        var ids = {};
        if (currentUser && currentUser.id) ids[String(currentUser.id)] = 1;
        if (currentUser && currentUser.ccUid) ids[String(currentUser.ccUid)] = 1;
        if (currentUser && currentUser.legacyId) ids[String(currentUser.legacyId)] = 1;
        if (_ccState.ccUid) ids[String(_ccState.ccUid)] = 1;
        /* ★★★★★ dev301 关键安全阀：_ccState.legacy（编程猫 uid）必须【服务端
           确认过】确实属于我，才算「我的 ID」。

           背景（用户实测 bug）：legacy 一旦被污染成【别人的编程猫 uid】，
           _ccIsMe 里的别名归一循环
             for (var mine in ids) { if (_ccCanon(mine) === ck) return true; }
           会把【那个别人】判成「我」
           ⇒ _ccMergeSelfSessions 把【别人的私聊会话】当成我的会话处理：
                delete _dmSessions[别人的键]      ← 别人的会话整个消失
                消息被搬到别人自己的键下            ← 公共消息进了私聊
           ⇒ 症状：「公共频道消息全变私聊」。

           修法：legacy 必须在别名表里能归一到【我的 ccUid】才认；
           归一不到 ⇒ 一律不认（宁可漏认，也不误认成「我」）。 */
        var _myCc = String(_ccState.ccUid || (currentUser && currentUser.ccUid) || (currentUser && currentUser.id) || '');
        if (_ccState.legacy && _myCc) {
            try {
                var _lg = String(_ccState.legacy);
                var _lgCanon = _ccCanon(_lg);
                /* 归一到我的 ccUid ⇒ 它确实是我的编程猫 uid */
                if (_lgCanon && _lgCanon === _myCc) ids[_lg] = 1;
            } catch (e) {}
        }
        return ids;
    }
    function _ccIsMe(senderId) {
        var k = String(senderId || '');
        if (!k) return false;

        /* ★ 最先比对：持久化的 ccUid（重建抹不掉，最可靠） */
        try {
            if (typeof _ccState !== 'undefined' && _ccState && _ccState.ccUid &&
                String(_ccState.ccUid) === k) return true;
        } catch (e0) {}

        var ids = _ccMyIds();
        if (ids[k]) return true;
        /* ★★★ 2026-11-13 修实时丢弃：服务端可能下发合并后的新 ccUid，
           而本机身份缓存还是旧 ccUid → 按别名表双向归一后再认一次 */
        try {
            var ck = _ccCanon(k);
            if (ck !== k && ids[ck]) return true;
            for (var mine in ids) { if (_ccCanon(mine) === ck) return true; }
        } catch (e) {}
        return false;
    }
    function _ccSamePerson(a, b) {
        a = String(a || ''); b = String(b || '');
        if (!a || !b) return false;
        if (a === b) return true;
        if (_ccAlias[a] && String(_ccAlias[a]) === b) return true;
        if (_ccAlias[b] && String(_ccAlias[b]) === a) return true;
        var ids = _ccMyIds();
        /* ★★★★★ dev298 第二道保险：a、b 都是「我的 ID」时，只有当它们
           【确实是我同一个人的两个身份】才判同一人。
           旧逻辑 `ids[a] && ids[b]` 太危险 —— 只要「我的 ID 集合」里混进
           了一个别人的 id（identity 切换窗口期 / 缓存污染），
           就会把【任意两个这类 id】判成同一人
           ⇒ 别人的私聊会话被合并 ⇒ 公共频道消息全变私聊。

           现在：只有当 a、b 都能归一到【同一个 ccUid】时才算同一人，
           杜绝「两个不同的人都被当成我」。 */
        if (ids[a] && ids[b]) {
            var ca = null, cb = null;
            try { ca = _ccCanon(a); cb = _ccCanon(b); } catch (e) { ca = a; cb = b; }
            if (ca && cb && ca === cb) return true;
            /* 归一不到同一个 ccUid ⇒ 宁可判「不同人」，也不合并会话 */
            return false;
        }
        return false;
    }
    /* ★★★★★ 2026-12-27 隐私硬边界：频道归属只由消息自身的 to 决定，
       绝不拿 currentUser 是否就绪当开关。
       · _ccMsgIsDM(m)：带非空 to 的一律是私聊消息，永远不许进入公共频道。
       · _ccDMIsMine(m)：私聊归属只认服务端权威标记 toMe===true || fromMe===true；
         两者皆非 true（别人的私聊 / 归属不明）一律丢弃，不渲染到任何面板。 */
    function _ccMsgIsDM(m) {
        if (!m || typeof m !== 'object') return false;
        var t = m.to;
        if (t === undefined || t === null) return false;
        return String(t).trim() !== '';
    }
    function _ccDMIsMine(m) {
        if (!m) return false;
        return m.toMe === true || m.fromMe === true;
    }
    /* 本页刚发出、尚未回显的本地乐观消息（没有服务端标记，只在私聊发送路径由本页自己构造） */
    function _ccIsLocalOptimistic(m) {
        var id = String((m && m.id) || '');
        return id.indexOf('local_') === 0 || id.indexOf('tmp_') === 0;
    }
    /* ★ 2026-11-02 修复（用户反馈「私聊显示全部重复」）：
       服务端 CC 层把所有人的主键从「编程猫 uid」迁到了 ccUid，但客户端 chrome.storage 里
       还留着按旧 uid 存的私聊会话键 / 联系人资料键 → 同一个人在新消息到达后又生成一条新会话，
       「历史私聊」里就变成两条一模一样的。这里从服务端拉别名表，把旧键全部搬到 ccUid 键上。 */
    /* ★★★ 2026-11-08：登录态以【服务端下发的 caps.loginState】为准（与服务端能否放行一致） */
    var _ccCaps = {};
    var _ccMeRetry = false;   /* ★ 2026-11-08：兜底渲染后的 cc_me 补拉，每次打开卡片只一次 */
    try { chrome.storage.local.get(['cc_caps'], function (r) { if (r && r.cc_caps) _ccCaps = r.cc_caps || {}; }); } catch (e) {}
    function _ccLoginState() {
        var st = String((_ccCaps && _ccCaps.loginState) || '');
        if (st) return st;
        return currentUser ? 'shequ' : 'none';
    }
    /* ★★★ 2026-11-08：发送前门禁——以服务端的实时 loginState 为准（提示与能否发完全一致）。
       旧版只看本地 currentUser（有缓存）→ 退登后仍认为在线 → 无提示且仍能发。
       现在：发送时问一次 /api/cc/me（3 秒缓存）拿权威状态，并在后台每 8 秒刷新一次。 */
    var _ccStateCache = { at: 0, state: '' };
    /* ★★★ 2026-11-08：状态数据源改用 background 的 caps（权威、跨域可用）。
       之前只去问 /api/cc/me，而它需要 codechat_token（域名 .64mowan.top）——
       在编程猫社区页（shequ.codemao.cn）没有该 cookie → 拿不到 → 门禁误拦、提示「身份服务暂不可达」。
       现在：先读 background 缓存的 caps（服务端每次 user_online 都推），缺失时再问 HTTP。 */
    function _ccRefreshLoginState(cb) {
        var _now = Date.now();
        if (_now - _ccStateCache.at < 3000 && _ccStateCache.state) return cb(_ccStateCache.state);
        /* ① background 缓存的 caps（最快、最权威） */
        try {
            chrome.storage.local.get(['cc_caps'], function (r) {
                var _st = String((r && r.cc_caps && r.cc_caps.loginState) || '');
                if (_st) {
                    _ccStateCache = { at: Date.now(), state: _st };
                    _ccCaps = r.cc_caps || _ccCaps;
                    return cb(_st);
                }
                /* ② 再问 HTTP（官网域有会话时有效） */
                try {
                    fetch(CC_API + '/cc/me', { credentials: 'include' })
                        .then(function (r) { return r.ok ? r.json() : null; })
                        .then(function (j) {
                            if (j && j.loginState) {
                                _ccStateCache = { at: Date.now(), state: String(j.loginState) };
                                _ccCaps = _ccCaps || {};
                                _ccCaps.loginState = _ccStateCache.state;
                                _ccCaps.canChat = j.canChat !== false;
                            }
                            cb(_ccStateCache.state || _ccLoginState());
                        })
                        ['catch'](function () { cb(_ccStateCache.state || _ccLoginState()); });
                } catch (e) { cb(_ccStateCache.state || _ccLoginState()); }
            });
        } catch (e) { cb(_ccStateCache.state || _ccLoginState()); }
    }
    /* ══ 发送冷却：输入框轮廓进度环 ══
       用户要求「围绕输入框轮廓做一个进度条」。
       实现：SVG 圆角矩形描边叠在输入区上，WAAPI 驱动 dashoffset，
       冷却结束时整圈走完并自动移除。
       颜色 = --theme-accent（跟随面板主题）；pointer-events:none 不挡输入；
       prefers-reduced-motion 时不跑动画，静态轮廓 + 定时消失。 */
    var _cmCooldownUntil = 0;
    var _cmCooldownTotal = 0;
    var _cmCooldownRingTimer = null;
    var _cmCooldownRaf = 0;
    function _cmInCooldown() { return Date.now() < _cmCooldownUntil; }

    function _cmRemoveRing() {
        try {
            var el = document.getElementById('cm-cooldown-ring');
            if (el && el.remove) el.remove();
        } catch (e) {}
        if (_cmCooldownRingTimer) { clearTimeout(_cmCooldownRingTimer); _cmCooldownRingTimer = null; }
        if (_cmCooldownRaf) { try { cancelAnimationFrame(_cmCooldownRaf); } catch (e2) {} _cmCooldownRaf = 0; }
    }

    function _cmStartCooldown(ms) {
        var total = Number(ms) > 0 ? Number(ms) : 2000;
        _cmCooldownTotal = total;
        _cmCooldownUntil = Date.now() + total;
        _cmShowRing(total, 0);
    }

    /* 从无到有：pathLength=100，offset 100（全空）→ 0（整圈），
       用手写 rAF 逐帧改 attribute，不依赖 WAAPI 对 SVG 属性的插值。 */
    function _cmShowRing(total, elapsed) {
        try {
            var input = document.getElementById('cm-chat-input');
            var host = document.getElementById('cm-chat-input-area') ||
                       (input && input.parentNode) ||
                       document.getElementById('cm-chat-input-wrap');
            if (!input || !host) return;

            _cmRemoveRing();
            elapsed = Math.max(0, Math.min(Number(elapsed) || 0, total));
            var remain = Math.max(0, total - elapsed);

            var hs = window.getComputedStyle(host);
            if (hs.position === 'static') host.style.position = 'relative';

            var ir = input.getBoundingClientRect();
            var hr = host.getBoundingClientRect();
            if (!ir.width || !ir.height) return;
            var left = ir.left - hr.left - (host.clientLeft || 0);
            var top = ir.top - hr.top - (host.clientTop || 0);
            var w = ir.width, h = ir.height;

            var reduced = false;
            try { reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e0) {}

            var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
            svg.id = 'cm-cooldown-ring';
            svg.setAttribute('aria-hidden', 'true');
            svg.style.cssText = 'position:absolute;left:' + (left - 1) + 'px;top:' + (top - 1) + 'px;' +
                'width:' + (w + 2) + 'px;height:' + (h + 2) + 'px;' +
                'pointer-events:none;z-index:5;overflow:visible;display:block;';

            var rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
            var _rad = parseFloat(window.getComputedStyle(input).borderRadius);
            if (!isFinite(_rad) || _rad < 0) _rad = 20;
            rect.setAttribute('x', '2');
            rect.setAttribute('y', '2');
            rect.setAttribute('width', Math.max(4, w - 2));
            rect.setAttribute('height', Math.max(4, h - 2));
            rect.setAttribute('rx', String(Math.max(2, _rad - 1)));
            rect.setAttribute('ry', String(Math.max(2, _rad - 1)));
            rect.setAttribute('pathLength', '100');
            rect.setAttribute('fill', 'none');
            rect.setAttribute('stroke', 'var(--theme-accent, #0071e3)');
            rect.setAttribute('stroke-width', '2.5');
            rect.setAttribute('stroke-linecap', 'round');
            rect.setAttribute('stroke-dasharray', '100 100');
            var startOffset = reduced ? 0 : (100 * (1 - elapsed / total));
            rect.setAttribute('stroke-dashoffset', String(startOffset));
            svg.appendChild(rect);
            host.appendChild(svg);

            if (reduced || remain <= 0) {
                rect.setAttribute('stroke-dashoffset', '0');
                _cmCooldownRingTimer = setTimeout(function () { _cmRemoveRing(); }, remain);
                return;
            }

            var startAt = performance.now() - elapsed;
            function tick(now) {
                if (!svg.isConnected) return;
                var p = Math.max(0, Math.min(1, (now - startAt) / total));
                rect.setAttribute('stroke-dashoffset', String(100 * (1 - p)));
                if (p < 1) {
                    _cmCooldownRaf = requestAnimationFrame(tick);
                } else {
                    _cmRemoveRing();
                }
            }
            _cmCooldownRaf = requestAnimationFrame(tick);
            _cmCooldownRingTimer = setTimeout(function () { _cmRemoveRing(); }, remain + 500);
        } catch (e) {
            /* 任何异常都不影响发送本身 */
        }
    }

    /* 冷却中再次按 Enter：只做提示脉冲，不重置冷却、不重画进度 */
    function _cmShowCooldown(retryAfter) {
        if (Number(retryAfter) > 0) {
            var total = Number(retryAfter) * 1000;
            _cmCooldownTotal = total;
            _cmCooldownUntil = Date.now() + total;
        }
        var remain = _cmCooldownUntil - Date.now();
        if (remain <= 0) return;
        if (!document.getElementById('cm-cooldown-ring')) {
            var total2 = _cmCooldownTotal > 0 ? _cmCooldownTotal : 2000;
            _cmShowRing(total2, Math.max(0, total2 - remain));
            return;
        }
        try {
            var ring = document.getElementById('cm-cooldown-ring');
            if (ring && ring.animate) {
                ring.animate([{ opacity: 1 }, { opacity: 0.45 }, { opacity: 1 }], { duration: 260, easing: 'ease' });
            }
        } catch (e) {}
    }

    /* ══ 多图渲染（挂 window，跨 IIFE 可用；见 chat 发送与渲染两处调用）══ */
    window._cmImagesHtml = function (msg) {
        try {
            var esc = window.__cmEscHtml || null;
            /* escHtml 在本 IIFE 内定义；这里直接内联一个安全版，避免依赖顺序问题 */
            function _e(v) {
                return String(v == null ? '' : v)
                    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
                    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
            }
            function _safe(u) {
                var t = String(u || '');
                return /^https?:\/\//i.test(t) ? t : '';
            }
            var list = Array.isArray(msg.images) ? msg.images : [];
            if (!list.length && msg.image) list = [msg.image];
            if (!list.length) return '';
            if (list.length === 1) {
                return '<div class="cm-msg-image-wrap"><img src="' + _e(_safe(list[0])) +
                    '" data-img-url="' + encodeURIComponent(list[0]) +
                    '" class="cm-msg-image" loading="lazy"></div>';
            }
            var h = '<div class="cm-msg-imggrid" data-n="' + Math.min(list.length, 9) + '">';
            for (var i = 0; i < list.length && i < 9; i++) {
                h += '<div class="cm-msg-imgcell"><img src="' + _e(_safe(list[i])) +
                    '" data-img-url="' + encodeURIComponent(list[i]) +
                    '" class="cm-msg-image" loading="lazy"></div>';
            }
            return h + '</div>';
        } catch (e) { return ''; }
    };

    /* 头像占位取昵称首字：中文取第一个字，英文取首字母大写。
       不用 emoji、不引外部图，加载失败也不会留破图。 */
    function _cmInitial(name) {
        var s = String(name || '').trim();
        if (!s) return '?';
        var c = s.charAt(0);
        return /[a-z]/i.test(c) ? c.toUpperCase() : c;
    }

    /* 转发卡片详情层：点卡片打开，展示快照原文 / 图片 / 文件信息。
       只读展示，不提供二次转发入口（避免层层套娃，服务端也只存一层扁平快照）。 */
    function _cmOpenForwardDetail(cardEl) {
        var old = document.getElementById('cm-fwd-detail');
        if (old) { try { old.remove(); } catch (e) {} }
        var fwd = null;
        try { fwd = JSON.parse(cardEl.getAttribute('data-fwd') || 'null'); } catch (e) { fwd = null; }
        if (!fwd) return;

        var wrap = document.createElement('div');
        wrap.id = 'cm-fwd-detail';
        var box = document.createElement('div');
        box.className = 'cm-fwd-dbox';

        var head = document.createElement('div');
        head.className = 'cm-fwd-dhead';
        head.textContent = '转发内容';
        box.appendChild(head);

        /* ★ 2026-12-27 合并转发：items 存在时按多条消息渲染，不存在时退化成单条 */
        var items = (fwd.items && fwd.items.length) ? fwd.items : [fwd];
        var itemCount = items.length;
        var firstItem = items[0] || {};
        var whoName = String(fwd.fromName || firstItem.fromName || firstItem.senderName || '未知');

        /* 头像节点工厂：快照里的头像地址先走同款代理/白名单消毒，加载失败退回昵称首字，
           不留破图。详情顶部发送人（36px）与每条聊天记录（26px）共用这一套逻辑。 */
        function _mkFwdAvatar(rawUrl, name, cls) {
            var el = document.createElement('span');
            el.className = cls;
            var safeUrl = '';
            try {
                var raw = String(rawUrl || '');
                if (raw && typeof _cmSafeImg === 'function') safeUrl = _cmSafeImg(_ccAvatarUrl(raw));
            } catch (eAv0) { safeUrl = ''; }
            if (safeUrl) {
                var img = document.createElement('img');
                img.src = safeUrl;
                img.alt = '';
                img.loading = 'lazy';
                img.referrerPolicy = 'no-referrer';
                img.onerror = function () {
                    try {
                        if (img.parentNode === el) img.parentNode.removeChild(img);
                        el.textContent = _cmInitial(String(name || ''));
                    } catch (eAv1) {}
                };
                el.appendChild(img);
            } else {
                el.textContent = _cmInitial(String(name || ''));
            }
            return el;
        }

        function _fmtFwdSize(n) {
            n = Number(n) || 0;
            if (!n) return '';
            if (n < 1024) return n + ' B';
            if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
            return (n / 1024 / 1024).toFixed(2) + ' MB';
        }

        var who = document.createElement('div');
        who.className = 'cm-fwd-dwho';

        /* 发送人头像：单条时显示该条头像；多条时显示快照来源头像（来自谁转的）。
           旧快照顶层没有 fromAvatar 时回退到第一条的 fromAvatar。 */
        who.appendChild(_mkFwdAvatar(fwd.fromAvatar || firstItem.fromAvatar || firstItem.senderAvatar || '', whoName, 'cm-fwd-dav'));

        var whoTxt = document.createElement('span');
        whoTxt.className = 'cm-fwd-dwhotxt';
        var nameEl = document.createElement('span');
        nameEl.className = 'cm-fwd-dname';
        nameEl.textContent = whoName;
        whoTxt.appendChild(nameEl);
        var ft = Number(fwd.time) || 0;
        if (ft) {
            var timeEl = document.createElement('span');
            timeEl.className = 'cm-fwd-dtime';
            try {
                var d = new Date(ft);
                var p2 = function (n) { return (n < 10 ? '0' : '') + n; };
                timeEl.textContent = (d.getMonth() + 1) + '月' + d.getDate() + '日 ' +
                    p2(d.getHours()) + ':' + p2(d.getMinutes());
            } catch (eT) { timeEl.textContent = ''; }
            whoTxt.appendChild(timeEl);
        }
        who.appendChild(whoTxt);
        box.appendChild(who);

        /* 内容区：逐条渲染，每条一个子卡片（头像+正文+文件），多条合一在一个容器里 */
        var body = document.createElement('div');
        body.className = 'cm-fwd-dbody';
        for (var ii = 0; ii < itemCount; ii++) {
            var it = items[ii] || {};
            var bubble = document.createElement('div');
            bubble.className = 'cm-fwd-dmsg';
            /* ★ 2026-12-27 用户反馈「聊天记录里面看不到下面头像，引用/图片/文件也不会展示」：
               每条聊天记录都按「头像 + 昵称/时间 + 引用 + 正文 + 图片 + 文件」完整渲染。
               旧实现只写了一个纯文本 meta 和 txtNode，CSS 里早备好的 dimg/dfile 类从未被用上。 */
            var senderName = String(it.fromName || it.senderName || it.senderNickname || '未知');
            var itemHead = document.createElement('div');
            itemHead.className = 'cm-fwd-dmsghead';
            itemHead.appendChild(_mkFwdAvatar(it.fromAvatar || it.senderAvatar || it.avatar || '', senderName, 'cm-fwd-dmini'));

            /* 发送人小标题：昵称加粗、时间弱化，与顶部发送人层级一致 */
            var meta = document.createElement('div');
            meta.className = 'cm-fwd-dmeta';
            var senderEl = document.createElement('span');
            senderEl.className = 'cm-fwd-dsender';
            senderEl.textContent = senderName;
            meta.appendChild(senderEl);
            var tt = Number(it.time || 0);
            if (tt) {
                try {
                    var dd = new Date(tt);
                    var pp = function (n) { return (n < 10 ? '0' : '') + n; };
                    var stampEl = document.createElement('span');
                    stampEl.className = 'cm-fwd-dsendtime';
                    stampEl.textContent = ' · ' + (dd.getMonth() + 1) + '月' + dd.getDate() + '日 ' +
                        pp(dd.getHours()) + ':' + pp(dd.getMinutes());
                    meta.appendChild(stampEl);
                } catch (eT) {}
            }
            itemHead.appendChild(meta);
            bubble.appendChild(itemHead);

            /* 引用：服务端补 quote 快照后展示被引用内容；没有 quote 的旧快照自然跳过。 */
            var quote = (it.quote && typeof it.quote === 'object') ? it.quote : null;
            var quoteText = quote ? String(quote.text || '').replace(/\s+/g, ' ').trim() : '';
            var hasQuote = !!(quote && (quoteText || quote.image));
            if (hasQuote) {
                var qNode = document.createElement('div');
                qNode.className = 'cm-fwd-dquote';
                var qName = document.createElement('span');
                qName.className = 'cm-fwd-dqname';
                qName.textContent = String(quote.name || '对方');
                var qTxt = document.createElement('span');
                qTxt.className = 'cm-fwd-dqtext';
                qTxt.textContent = quoteText || '[图片]';
                qNode.appendChild(qName);
                qNode.appendChild(qTxt);
                bubble.appendChild(qNode);
            }

            /* 图片：多图优先用 images（最多 9 张），旧快照/单图回退 image；只渲染 http(s) 且过消毒。 */
            var imgList = [];
            try {
                var rawImgs = Array.isArray(it.images) ? it.images.slice(0) : [];
                if (it.image && rawImgs.indexOf(it.image) < 0) rawImgs.push(it.image);
                for (var im = 0; im < rawImgs.length && imgList.length < 9; im++) {
                    var rawImg = String(rawImgs[im] || '').trim();
                    if (!rawImg) continue;
                    var safeOne = '';
                    try { safeOne = (typeof _cmSafeImg === 'function') ? _cmSafeImg(rawImg) : ''; } catch (eIm0) { safeOne = ''; }
                    if (!/^https?:\/\//i.test(safeOne)) continue;
                    if (imgList.indexOf(safeOne) >= 0) continue;
                    imgList.push(safeOne);
                }
            } catch (eIm) { imgList = []; }

            var file = (it.file && it.file.id) ? it.file : null;
            var hasBlocks = !!(it.blocks && it.blocks.length);
            var txt = String(it.text || '');
            if (txt) {
                var txtNode = document.createElement('div');
                txtNode.className = 'cm-fwd-dtext';
                /* @提及胶囊高亮，DOM 拼接，不碰 innerHTML */
                var re = /@([^\s@]{1,24})/g;
                var last = 0;
                var mAt;
                while ((mAt = re.exec(txt)) !== null) {
                    if (mAt.index > last) {
                        txtNode.appendChild(document.createTextNode(txt.slice(last, mAt.index)));
                    }
                    var chip = document.createElement('span');
                    chip.className = 'cm-mention-highlight';
                    chip.textContent = mAt[0];
                    txtNode.appendChild(chip);
                    last = mAt.index + mAt[0].length;
                }
                if (last < txt.length) {
                    txtNode.appendChild(document.createTextNode(txt.slice(last)));
                }
                bubble.appendChild(txtNode);
            } else if (!hasQuote && !imgList.length && !file && !hasBlocks) {
                var emptyNode = document.createElement('div');
                emptyNode.className = 'cm-fwd-dtext cm-fwd-dempty';
                emptyNode.textContent = '（这条消息没有可显示的正文）';
                bubble.appendChild(emptyNode);
            }

            if (imgList.length === 1) {
                var singleImg = document.createElement('img');
                singleImg.className = 'cm-fwd-dimg';
                singleImg.src = imgList[0];
                singleImg.alt = '转发的图片';
                singleImg.loading = 'lazy';
                singleImg.referrerPolicy = 'no-referrer';
                singleImg.onerror = function () {
                    try {
                        var brokenImg = this;
                        var fb = document.createElement('div');
                        fb.className = 'cm-fwd-dimgfail';
                        fb.textContent = '[图片加载失败]';
                        if (brokenImg.parentNode) brokenImg.parentNode.replaceChild(fb, brokenImg);
                    } catch (eIm1) {}
                };
                bubble.appendChild(singleImg);
            } else if (imgList.length > 1) {
                var grid = document.createElement('div');
                grid.className = 'cm-fwd-dimgrid';
                grid.setAttribute('data-n', String(imgList.length));
                grid.setAttribute('data-cols', (imgList.length === 2 || imgList.length === 4) ? '2' : '3');
                for (var gi = 0; gi < imgList.length; gi++) {
                    var cell = document.createElement('div');
                    cell.className = 'cm-fwd-dimgcell';
                    var gImg = document.createElement('img');
                    gImg.className = 'cm-fwd-dimg';
                    gImg.src = imgList[gi];
                    gImg.alt = '转发的图片';
                    gImg.loading = 'lazy';
                    gImg.referrerPolicy = 'no-referrer';
                    gImg.onerror = function () {
                        try {
                            var c = this.parentNode;
                            if (c) c.style.display = 'none';
                        } catch (eIm2) {}
                    };
                    cell.appendChild(gImg);
                    grid.appendChild(cell);
                }
                bubble.appendChild(grid);
            }

            if (file) {
                var fname = String(file.name || '文件');
                try {
                    if (window._cmFixMojibake) fname = String(window._cmFixMojibake(fname) || fname);
                } catch (eFn) {}
                fname = fname || '文件';
                var fsize = _fmtFwdSize(file.size);
                var fcard = document.createElement('div');
                fcard.className = 'cm-fwd-dfile';
                var fic = document.createElement('span');
                fic.className = 'cm-fwd-dfileic';
                fic.setAttribute('aria-hidden', 'true');
                /* 静态内联 SVG，不拼任何快照内容 */
                fic.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>';
                var ftxt = document.createElement('span');
                ftxt.className = 'cm-fwd-dfiletxt';
                var fnameEl = document.createElement('span');
                fnameEl.className = 'cm-fwd-dfilename';
                fnameEl.textContent = fname;
                fnameEl.title = fname;
                var fsizeEl = document.createElement('span');
                fsizeEl.className = 'cm-fwd-dfilesize';
                fsizeEl.textContent = fsize || '文件';
                ftxt.appendChild(fnameEl);
                ftxt.appendChild(fsizeEl);
                fcard.appendChild(fic);
                fcard.appendChild(ftxt);
                bubble.appendChild(fcard);
            }

            /* 卡片类积木正文不在快照里（只一层扁平），这里保持明确占位，不假装内容丢失。 */
            if (hasBlocks && !txt && !imgList.length && !file && !hasQuote) {
                var blabel = document.createElement('div');
                blabel.className = 'cm-fwd-dtext cm-fwd-dempty';
                blabel.textContent = '[卡片内容]';
                bubble.appendChild(blabel);
            }
            body.appendChild(bubble);
        }
        box.appendChild(body);

        var foot = document.createElement('div');
        foot.className = 'cm-fwd-dfoot';
        var close = document.createElement('button');
        close.type = 'button';
        close.className = 'cm-fwd-dclose';
        close.textContent = '关闭';
        close.onclick = function (ev) { ev.stopPropagation(); try { wrap.remove(); } catch (e2) {} };
        foot.appendChild(close);
        box.appendChild(foot);

        wrap.appendChild(box);
        wrap.addEventListener('click', function (ev) {
            if (ev.target !== wrap) return;
            try { wrap.remove(); } catch (e3) {}
        });
        document.body.appendChild(wrap);
        try { close.focus(); } catch (e4) {}
    }
    /* 转发卡片的键盘可达性：Enter/空格打开详情，Esc 关掉详情层。
       不用内联 onkeydown，统一委托，避免每次渲染重复绑定。 */
    document.addEventListener('keydown', function (e) {
        if (!e || !e.target || !e.target.closest) return;
        var detail = document.getElementById('cm-fwd-detail');
        if (e.key === 'Escape' && detail) {
            try { detail.remove(); } catch (e1) {}
            e.stopPropagation();
            return;
        }
        var card = e.target.closest('.cm-fwd-card');
        if (card && (e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault();
            try { _cmOpenForwardDetail(card); } catch (e2) {}
        }
    }, true);

    /* ★ 2026-12-26 用户要求：「我要的是转发消息卡片！像文件卡片那样！点开查看详情！」
       旧实现只有一行「转发 · 来自 XXX」的淡色文字，正文和图片都没渲染，等于看不到内容。
       现在改成一张可点的卡片：左图标 + 摘要 + 来源，点开弹详情层看原文（含图片/文件）。

       安全：快照全部由服务端生成（forward.fromName 等），客户端不可信；
       这里一律 escHtml，图片走 safeImg，只有 https 才渲染。 */
    window._cmForwardCardHtml = function (msg) {
        try {
            var f = msg && msg.forward;
            if (!f) return '';
            function _e(v) {
                return String(v == null ? '' : v)
                    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
                    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
            }
            var from = String(f.fromName || '未知');
            /* ★ 2026-12-27 合并转发：快照可携带 f.items（多条原始消息），
               兼容旧版单条 f.text / f.image / f.file。渲染时统一按“消息列表”走，
               列表长度为 1 时退化成旧行为。 */
            var items = (f.items && f.items.length) ? f.items : (f.text || f.image || (f.file && f.file.id) || f.blocks ? [f] : []);
            var itemCount = items.length;
            var first = items[0] || {};
            var firstTxt = String(first.text || '');
            var hasImg = /^https?:\/\//i.test(String(first.image || ''));
            var hasFile = !!(first.file && first.file.id);
            var hasBlock = !!(first.blocks && first.blocks.length);

            /* 摘要行：单条时按原逻辑；多条时显示“来自 X 等 N 人 · N 条消息” */
            var summary;
            if (itemCount === 1) {
                summary = firstTxt ? firstTxt.replace(/\s+/g, ' ').slice(0, 60)
                    : (hasImg ? '[图片]' : (hasFile ? ('[文件] ' + String(first.file.name || ''))
                        : (hasBlock ? '[卡片]' : '[空消息]')));
            } else {
                summary = itemCount + ' 条消息';
                if (from && from !== '未知') summary = '来自 ' + _e(from) + ' 等 ' + itemCount + ' 人 · ' + itemCount + ' 条消息';
            }

            /* 缩略图：单条有图时显示；多条时不显示（避免卡片过宽） */
            var thumb = (itemCount === 1 && hasImg)
                ? '<img class="cm-fwd-thumb" src="' + _e(String(first.image)) + '" alt="" loading="lazy" referrerpolicy="no-referrer">'
                : '';
            /* 多张图/有文件的副行说明 */
            var sub = [];
            if (hasFile) sub.push(_e(String(first.file.name || '文件')));
            if (hasBlock) sub.push('卡片内容');
            if (itemCount > 1) sub.push('共 ' + itemCount + ' 条');
            var subHtml = sub.length ? '<span class="cm-fwd-sub">' + sub.join(' · ') + '</span>' : '';

            /* ★ 2026-12-26 卡片左侧：原来是固定一个转发箭头图标，看不出是谁转的。
               改成「来源头像 + 右上角小转发角标」，一眼能认出原发送人；
               头像取不到或加载失败就落到昵称首字，不留破图。 */
            var avSafe = '';
            /* 来源头像：优先 f.fromAvatar，缺失时回退首条 item 的 fromAvatar；
               安全函数优先用 window.CCShared.safeImg（跨 IIFE 暴露），兜底 _cmSafeImg。 */
            var _avRaw = String((f && f.fromAvatar) || (first && (first.fromAvatar || first.fromAvatarAlt || first.senderAvatar || first.senderAvatarAlt || '')) || '');
            try {
                var _safeFn = (window.CCShared && typeof window.CCShared.safeImg === 'function') ? window.CCShared.safeImg : ((typeof _cmSafeImg === 'function') ? _cmSafeImg : null);
                if (_safeFn && _avRaw) avSafe = _safeFn(_ccAvatarUrl(_avRaw));
            } catch (eAv) { avSafe = ''; }
            var avHtml = avSafe
                ? '<img src="' + _e(avSafe) + '" alt="" loading="lazy" referrerpolicy="no-referrer" data-cc-fwdav="1">'
                : '';

            /* 快照直接随卡片带在 data 上：点开详情不依赖消息池回收（切会话/刷新后仍可看），
               也避免为找一条原文去遍历三个消息池。JSON 里的引号由 _e 转义成 &quot;，不会破属性。 */
            var payload = '';
            try { payload = _e(JSON.stringify(f)); } catch (eJ) { payload = ''; }
            return '<div class="cm-fwd-card" data-fwd="' + payload + '" data-fwd-src="' + _e(String(f.srcId || '')) + '" role="button" tabindex="0">' +
                '<span class="cm-fwd-av' + (avHtml ? '' : ' cm-fwd-noav') + '" aria-hidden="true">' +
                    avHtml +
                    '<span class="cm-fwd-badge">' +
                        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">' +
                        '<polyline points="15 17 20 12 15 7"/><path d="M4 18v-2a4 4 0 0 1 4-4h12"/></svg>' +
                    '</span>' +
                    '<span class="cm-fwd-avph" style="display:' + (avHtml ? 'none' : 'block') + ';">' + _e(from.charAt(0).toUpperCase()) + '</span>' +
                '</span>' +
                '<span class="cm-fwd-main">' +
                    '<span class="cm-fwd-title">' + _e(summary) + '</span>' +
                    '<span class="cm-fwd-from">来自 ' + _e(from) + '</span>' +
                    subHtml +
                '</span>' +
                thumb +
                '<span class="cm-fwd-go" aria-hidden="true">' +
                    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
                    '<polyline points="9 18 15 12 9 6"/></svg>' +
                '</span>' +
            '</div>';
        } catch (e) { return ''; }
    };

    /* ★ 2.7.2.3 文件附件卡片：渲染 msg.file，QQ 风格，点击下载。
       接口约定（与后端勾勾对齐）：file = { id, name, size, mime, ext, url, expireAt }
       下载走 GET <url>（带登录 cookie），用 a[href] 触发，不 fetch 拿内容。 */
    window._cmFilesHtml = function (msg) {
        try {
            function _e(v) {
                return String(v == null ? '' : v)
                    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
                    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
            }
            var f = msg.file || null;
            if (!f || !f.id) return '';
            var ext = String(f.ext || '').toLowerCase().replace(/^\./, '');
            /* ★ 后端读 multipart 中文名会 latin1 解码成乱码，这里统一兜底还原 */
            var name = String((window._cmFixMojibake ? window._cmFixMojibake(f.name) : f.name) || '文件');
            var size = Number(f.size) || 0;
            var url = String(f.url || '');
            var expireAt = Number(f.expireAt) || 0;

            /* 文件类型图标：按扩展名区分，全部 SVG，无 emoji */
            var ICONS = {
                doc: '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="13" y2="17"/></svg>',
                docx: '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="13" y2="17"/></svg>',
                mp4: '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="5" width="20" height="14" rx="2"/><polygon points="10 9 16 12 10 15" fill="currentColor" stroke="none"/></svg>',
                mp3: '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l10-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="16" cy="16" r="3"/></svg>',
                md: '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="13" y2="17"/></svg>',
                markdown: '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="13" y2="17"/></svg>',
                txt: '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="13" y2="17"/></svg>',
                bcm: '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8" cy="8" r="1.6"/><circle cx="16" cy="8" r="1.6"/><circle cx="8" cy="16" r="1.6"/><circle cx="16" cy="16" r="1.6"/></svg>',
                bcm4: '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8" cy="8" r="1.6"/><circle cx="16" cy="8" r="1.6"/><circle cx="8" cy="16" r="1.6"/><circle cx="16" cy="16" r="1.6"/></svg>',
                /* ★ 2026-12-26 扩表后新增的类型，每种都有独立轮廓，不靠文字也能分出来 */
                pdf: '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="15" y2="13"/><line x1="8" y1="17" x2="12" y2="17"/></svg>',
                xls: '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><line x1="3" y1="9" x2="21" y2="9"/><line x1="3" y1="15" x2="21" y2="15"/><line x1="9" y1="3" x2="9" y2="21"/><line x1="15" y1="3" x2="15" y2="21"/></svg>',
                xlsx: '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><line x1="3" y1="9" x2="21" y2="9"/><line x1="3" y1="15" x2="21" y2="15"/><line x1="9" y1="3" x2="9" y2="21"/><line x1="15" y1="3" x2="15" y2="21"/></svg>',
                csv: '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><line x1="3" y1="9" x2="21" y2="9"/><line x1="3" y1="15" x2="21" y2="15"/><line x1="9" y1="3" x2="9" y2="21"/><line x1="15" y1="3" x2="15" y2="21"/></svg>',
                ppt: '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="4" width="20" height="13" rx="2"/><line x1="12" y1="17" x2="12" y2="21"/><line x1="8" y1="21" x2="16" y2="21"/><polygon points="10 8 15 10.5 10 13" fill="currentColor" stroke="none"/></svg>',
                pptx: '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="4" width="20" height="13" rx="2"/><line x1="12" y1="17" x2="12" y2="21"/><line x1="8" y1="21" x2="16" y2="21"/><polygon points="10 8 15 10.5 10 13" fill="currentColor" stroke="none"/></svg>',
                code: '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 6 3 12 9 18"/><polyline points="15 6 21 12 15 18"/></svg>',
                html: '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 6 3 12 9 18"/><polyline points="15 6 21 12 15 18"/><line x1="13" y1="5" x2="11" y2="19"/></svg>',
                css: '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 4h16l-1.6 15.2L12 21l-6.4-1.8z"/><line x1="8" y1="9" x2="16" y2="9"/><line x1="8" y1="13" x2="15" y2="13"/></svg>',
                json: '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M9 4H7a2 2 0 0 0-2 2v4a2 2 0 0 1-2 2 2 2 0 0 1 2 2v4a2 2 0 0 0 2 2h2"/><path d="M15 4h2a2 2 0 0 1 2 2v4a2 2 0 0 0 2 2 2 2 0 0 0-2 2v4a2 2 0 0 1-2 2h-2"/></svg>'
            };
            /* 代码类扩展名统一用 code 轮廓，避免为 30 多种语言各画一个 */
            var _CODE_EXT = ['js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'py', 'java', 'c', 'h', 'cpp', 'cc',
                'hpp', 'cs', 'go', 'rs', 'rb', 'php', 'swift', 'kt', 'lua', 'scss', 'less', 'yml',
                'yaml', 'toml', 'xml', 'sql', 'vue', 'svelte'];
            var ic = ICONS[ext] || (_CODE_EXT.indexOf(ext) >= 0 ? ICONS.code : ICONS.txt);

            /* 大小格式化 */
            function _fmtSize(n) {
                if (!n) return '';
                if (n < 1024) return n + ' B';
                if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
                return (n / 1024 / 1024).toFixed(2) + ' MB';
            }

            /* 即将过期提示：距过期不足 1 小时 */
            var expireNote = '';
            if (expireAt && expireAt > 0) {
                var left = expireAt - Date.now();
                if (left > 0 && left < 3600 * 1000) expireNote = '<span class="cm-file-expire">即将过期</span>';
                else if (left <= 0) expireNote = '<span class="cm-file-expire cm-file-expired">已过期</span>';
            }

            var safeUrl = /^https?:\/\//i.test(url) ? _e(url) : '';
            /* ★ 2026-12-26 用户要求「视频要直接渲染，附带下载按钮」：
               mp4/mp3 走原生 <video>/<audio> 内联播放（带 controls，可拖进度条、可全屏），
               下载按钮保留在播放器下面。其它类型仍是文件卡片，行为不变。
               preload="metadata" 只拉头部拿时长，不预下整个文件，避免进聊天就狂占带宽。 */
            var dlBtn = safeUrl ? '<a class="cm-file-dl" href="' + safeUrl + '" download="' + _e(name) + '" target="_blank" rel="noopener noreferrer" title="下载">' +
                '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>' +
                '<span class="cm-file-dl-txt">下载</span></a>' : '';
            if (safeUrl && ext === 'mp4') {
                return '<div class="cm-msg-file cm-msg-video" data-file-id="' + _e(f.id) + '">' +
                    '<video class="cm-video" src="' + safeUrl + '" controls playsinline preload="metadata" controlslist="nodownload"></video>' +
                    '<div class="cm-video-bar">' +
                    '<span class="cm-file-meta"><span class="cm-file-name" title="' + _e(name) + '">' + _e(name) + '</span>' +
                    '<span class="cm-file-size">' + _fmtSize(size) + expireNote + '</span></span>' +
                    dlBtn + '</div></div>';
            }
            if (safeUrl && ext === 'mp3') {
                return '<div class="cm-msg-file cm-msg-audio" data-file-id="' + _e(f.id) + '">' +
                    '<audio class="cm-audio" src="' + safeUrl + '" controls preload="metadata" controlslist="nodownload"></audio>' +
                    '<div class="cm-video-bar">' +
                    '<span class="cm-file-meta"><span class="cm-file-name" title="' + _e(name) + '">' + _e(name) + '</span>' +
                    '<span class="cm-file-size">' + _fmtSize(size) + expireNote + '</span></span>' +
                    dlBtn + '</div></div>';
            }
            return '<div class="cm-msg-file" data-file-id="' + _e(f.id) + '">' +
                '<span class="cm-file-ic" data-ext="' + _e(ext) + '" aria-hidden="true">' + ic + '</span>' +
                '<span class="cm-file-meta">' +
                '<span class="cm-file-name" title="' + _e(name) + '">' + _e(name) + '</span>' +
                '<span class="cm-file-size">' + _fmtSize(size) + expireNote + '</span>' +
                '</span>' +
                dlBtn +
            '</div>';
        } catch (e) { return ''; }
    };

    function _ccCanSend() {
        /* ★★★ 2026-11-08：fail-closed。
           旧逻辑拿不到权威状态时回退到 currentUser?shequ:none → 本地有缓存就判「能发」
           → 未登录也能发。现在：拿不到权威状态时**不允许发送**（保守失败）。 */
        var st = _ccStateCache.state || String((_ccCaps && _ccCaps.loginState) || '');
        if (!st) {
            /* ★ 2026-11-08：还没拿到权威状态（首次连接）——
               服务端会随 user_online 推 caps，几十秒内就有权威值；
               在此之前不要死拒绝（否则刚登录就发不出来）。 */
            _ccRefreshLoginState(function () {});
            if (currentUser && currentUser.id) return true;   // 旧行为：本地有身份先允许，权威状态到位后自动纠正
            try { showToast('正在确认登录态，请稍候…'); } catch (e) {}
            return false;
        }
        if (st === 'none') { try { showToast('请先登录编程猫社区或 PICKCAT'); } catch (e) {} return false; }
        return true;
    }
    /* ★★★ dev327 根治「公共频道发积木 → 发送失败：_ccCanSend is not defined」：
       content.js 由多个独立 IIFE 组成。_ccCanSend 只定义在「主 IIFE」(60~9295)，
       而面板末尾那个 IIFE(9352~末尾) 里的 sendBlock 看不到它 —— 于是
       `if (!_ccCanSend())` 在 sendMessage 之前就抛 ReferenceError，
       被 catch 吞成一句「发送失败」。纯文字发送在主 IIFE 内，所以只有积木失败。
       修法：把 _ccCanSend 挂到最外层，跨 IIFE 可用；调用处加 typeof 兜底。 */
    try { (typeof window !== 'undefined' ? window : self)._ccCanSend = _ccCanSend; } catch (e0) {}
    /* 后台刷新（不阻塞用户）：保证发送时看到的是近期状态 */
    try { setInterval(function () { _ccRefreshLoginState(function () {}); }, 8000); } catch (e) {}
    try {
        chrome.storage.onChanged.addListener(function (ch, ar) {
            if (ar === 'local' && ch && ch.cc_caps) {
                var _v = ch.cc_caps.newValue || {};
                if (_v.loginState) _ccStateCache = { at: Date.now(), state: String(_v.loginState) };
            }
            /* ★★★ 2026-11-17 总线直达：绕开 tabs 投递丢失（通知能弹但面板不刷新的根因）
               storage.onChanged 是浏览器级广播，页面活着就能收到，延迟 <50ms。

               ★ 2026-12-12 修正：这里原来还监听了 cc_bus，但 background.js 里
                 从来没有写入过 cc_bus —— 监听器连着一根没有水源的水管。
                 真正接通的是下面 cc_msg_bus 那个监听器，所以重复的这条删掉，
                 避免「看起来有两层保险，其实俩都是空的」。 */
        });
    } catch (e) {}

    var _ccAlias = {};          // 旧 uid -> ccUid
    var _ccAliasLoaded = false;
    function _ccCanon(uid) {
        var k = String(uid || '');
        if (!k) return '';
        var c = _ccAlias[k];
        return c ? String(c) : k;
    }
    function _ccFetchAliases(cb) {
        if (_ccAliasLoaded) { if (cb) cb(); return; }
        _ccAliasLoaded = true;   // 防并发重入
        try {
            fetch(CC_API + '/cc/aliases', { credentials: 'include' })
                .then(function(r) { return r.json(); })
                .then(function(j) {
                    if (j && j.aliases) { _ccAlias = j.aliases || {}; }
                    if (_ccState.legacy && _ccState.ccUid) _ccAlias[String(_ccState.legacy)] = String(_ccState.ccUid);
                    if (cb) cb();
                })
                .catch(function() {
                    if (_ccState.legacy && _ccState.ccUid) _ccAlias[String(_ccState.legacy)] = String(_ccState.ccUid);
                    if (cb) cb();
                });
        } catch (e) {
            if (_ccState.legacy && _ccState.ccUid) _ccAlias[String(_ccState.legacy)] = String(_ccState.ccUid);
            if (cb) cb();
        }
    }
    /* 把某个以 uid 为键的对象里的旧 uid 键合并到 ccUid 键（会话 messages 合并去重） */
    /* ★ 2026-11-13 启动即拉别名表（以前只在打开私聊面板时才拉 → 首条实时消息必丢） */
    /* 2026-11-17 storage bus: background writes every WS message here;
       panel listens onChanged and renders directly (no tabs.sendMessage dependency)

       ★★★★★ 2026-12-12【致命契约错位：这条总线从上线起就没通过一次电】
       用户投诉：「完全就是不显示新消息！」「必须要刷新页面才显示！」

       background.js 写入的是 { cc_msg_bus: { seq, at, msg: <信封> } }
       而这里读的是 ch.newValue.data —— 写入端字段名叫 msg，读取端却找 data。
       data 永远 undefined ⇒ 每次都直接 return ⇒ 这条「不依赖 URL 匹配」的
       兜底通路全程哑火，只剩 tabs.sendMessage 一条命：页面 URL 一变
       （子域 / 路径 / iframe / 刚导航还没匹配上）就一条都收不到。

       现在按写入端的真实字段名读，并保留 data 兼容。 */
    try {
        chrome.storage.onChanged.addListener(function (changes, area) {
            if (area !== 'local') return;
            var ch = changes && changes.cc_msg_bus;
            if (!ch || !ch.newValue) return;
            var envelope = ch.newValue.msg || ch.newValue.data;
            if (!envelope || !envelope.type) return;
            try { handleWSMessage(envelope); } catch (e) {}
        });
    } catch (e) {}
    try { _ccFetchAliases(); } catch (e) {}
    /* ★★★ 2026-11-16 面板级 HTTP 兜底同步：每 25s 拉增量消息直接喂进面板处理函数
       （与 WS 同一入口，去重由现有逻辑保证，静默不响铃）。
       首次只建基线不重放；页面回到前台立刻补一次。 */
    var _syncBaseline = -1;
    function _ccPanelSyncTick() {
        try {
            if (!currentUser) return;
            chrome.runtime.sendMessage({ type: 'get_messages' }, function (resp) {
                try {
                    var msgs = (resp && resp.messages) || [];
                    var maxT = 0;
                    msgs.forEach(function (x) { var t = x.time || 0; if (t > maxT) maxT = t; });
                    if (_syncBaseline < 0) { _syncBaseline = maxT; return; }   /* 首次：只记基线 */
                    if (maxT <= _syncBaseline) return;
                    var fresh = msgs.filter(function (x) { return (x.time || 0) > _syncBaseline; });
                    _syncBaseline = maxT;
                    fresh.forEach(function (x) { handleWSMessage({ type: 'new_message', message: x }, true); });
                } catch (e) {}
            });
        } catch (e) {}
    }
    setInterval(_ccPanelSyncTick, 25000);
    document.addEventListener('visibilitychange', function () { if (!document.hidden) _ccPanelSyncTick(); });

    /* ★★ 2026-11-16 权威历史会话：启动拉 + 60s 刷新；把后端头像/昵称回填联系人缓存 */
    window.__ccDmSessions = null;
    (function _ccFetchDmSessions() {
        try {
            chrome.runtime.sendMessage({ type: 'get_dm_sessions' }, function (resp) {
                if (!resp || !resp.success || !Array.isArray(resp.sessions)) return;
                window.__ccDmSessions = resp.sessions;
                var dirty = false;
                resp.sessions.forEach(function (g) {
                    if (!g || !g.peerUid) return;
                    var key = String(g.peerUid);
                    var old = _dmProfiles[key] || {};
                    if ((g.nickname && g.nickname !== old.nickname) || (g.avatar && g.avatar !== old.avatar)) {
                        _dmProfiles[key] = { nickname: g.nickname || old.nickname || '', avatar: g.avatar || old.avatar || '' };
                        dirty = true;
                    }
                });
                if (dirty) { try { chrome.storage.local.set({ cm_dm_profiles: _dmProfiles }); } catch (e) {} }
                try { fetchOnlineUsers(); } catch (e) {}
            });
        } catch (e) {}
        setTimeout(_ccFetchDmSessions, 60000);
    })();
    function _ccRemapKeyedSessions() {
        var moved = 0;
        Object.keys(_dmSessions).forEach(function(k) {
            var c = _ccCanon(k);
            if (c === k) return;
            var src = _dmSessions[k]; if (!src) { delete _dmSessions[k]; return; }
            if (!_dmSessions[c]) _dmSessions[c] = { messages: [], unread: 0, readUpTo: '' };
            var dst = _dmSessions[c];
            dst.messages = (dst.messages || []).concat(src.messages || []);
            try { _dedupMessages(dst); } catch(e) {}
            dst.messages.sort(function(a, b) { return (a.time || 0) - (b.time || 0); });
            if (dst.messages.length > 200) dst.messages = dst.messages.slice(-200);
            dst.unread = (dst.unread || 0) + (src.unread || 0);
            if (!dst.readUpTo && src.readUpTo) dst.readUpTo = src.readUpTo;
            delete _dmSessions[k];
            moved++;
        });
        Object.keys(_dmProfiles).forEach(function(k) {
            var c = _ccCanon(k);
            if (c === k) return;
            if (!_dmProfiles[c]) _dmProfiles[c] = _dmProfiles[k];
            delete _dmProfiles[k];
        });
        Object.keys(_dmPrefs || {}).forEach(function(k) {
            var c = _ccCanon(k);
            if (c === k) return;
            if (!_dmPrefs[c]) _dmPrefs[c] = _dmPrefs[k];
            delete _dmPrefs[k];
        });
        if (moved) {
            _ccLog('cc-alias', 'sessions remapped=' + moved);
            try { _saveDMSessions(); } catch(e) {}
            try { chrome.storage.local.set({ cm_dm_profiles: _dmProfiles }); } catch(e) {}
            try { if (typeof _cmSaveDmPrefs === 'function') _cmSaveDmPrefs(); } catch(e) {}
        }
        return moved;
    }
    /* ★★★★★ dev302【启动自愈：把「错位」的消息搬回它该在的会话】
       用户实测症状：「之前能在公共频道显示的消息，全部变成了私聊」。
       成因：旧版本判错归属 ⇒ 把公共消息（to 为空）写进了某个私聊会话，
             这些错位消息已经落在 chrome.storage 的 cm_dm_sessions 里。

       修法（只按消息自身的 to 归位，不做任何身份猜测）：
         · 消息 to 为空（=公共频道）却待在私聊会话里 ⇒ 移出（交回公共渲染）
         · 消息 to 指向 X 却待在 Y 的会话里 ⇒ 搬到 X 的会话
       to 缺失且没有权威标记的老消息保持原样（宁可不搬，也不要搬错）。 */
    function _ccFixMisplacedMessages() {
        var moved = 0, dropped = 0;
        try {
            var myCc = String(_ccState.ccUid || (currentUser && currentUser.ccUid) || '');
            Object.keys(_dmSessions || {}).forEach(function (k) {
                var sess = _dmSessions[k];
                if (!sess || !sess.messages || !sess.messages.length) return;
                var keep = [];
                sess.messages.forEach(function (m) {
                    if (!m) return;
                    /* ★★★★★ 2026-12-27 隐私硬闸门：私聊存储只保留「带 to 且归属已证实」的消息。
                       ① 没有 to（含 fromMe=true 的我自己发的公共消息）→ 公共频道消息，一律移出私聊存储；
                       ② 有服务端权威标记 toMe/fromMe：只有 toMe===true || fromMe===true 才保留，
                          两者皆非 true（别人的私聊）→ 一律丢弃，绝不搬进任何会话、不渲染到任何面板；
                       ③ 有 to 但没有任何权威标记：只保留本页刚发出的本地乐观消息（local_/tmp_），
                          其余归属不明的历史数据按隐私优先丢弃。 */
                    if (!_ccMsgIsDM(m)) { dropped++; return; }
                    if (typeof m.toMe === 'boolean' || typeof m.fromMe === 'boolean') {
                        if (!_ccDMIsMine(m)) { dropped++; return; }
                        keep.push(m);
                        return;
                    }
                    if (!_ccIsLocalOptimistic(m)) { dropped++; return; }
                    /* 本地乐观消息：to 指向对方，按 to 归一归位 */
                    var dest = _ccCanon(m.to) || String(m.to);
                    if (dest && dest !== k) {
                        if (!_dmSessions[dest]) _dmSessions[dest] = { messages: [], unread: 0, readUpTo: '' };
                        _dmSessions[dest].messages.push(m);
                        moved++;
                        return;
                    }
                    keep.push(m);
                });
                sess.messages = keep;
            });
            /* 删掉被清空的会话 */
            Object.keys(_dmSessions || {}).forEach(function (k) {
                var s = _dmSessions[k];
                if (s && (!s.messages || !s.messages.length) && !s.unread) delete _dmSessions[k];
            });
            if (moved || dropped) {
                _ccLog('cc-fix', 'misplaced moved=' + moved + ' dropped=' + dropped);
                try { _saveDMSessions(); } catch (e) {}
                try { console.log('[ccFix] mislocated messages fixed: moved=' + moved + ' dropped=' + dropped); } catch (e) {}
            }
        } catch (e) {}
        return { moved: moved, dropped: dropped };
    }
    var BADGE_DATA = {
        2: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAFMAAAAUCAYAAADx7wHUAAALPUlEQVRYR+VZV2wc1xU9M7M7u7O9srdlFSWSKpasQim25cSygBjIF23lJ3DyHQX5DQIYQZDfGAgQBM6HbaS6yDWxIcmOJKtYjaKaRUqsIrlsS27l9t3ZCd6dndWSK5lOIOcnDxQ55b4y55177n1XHIrt/VPXfpNKy78IxZLZgqJ8wUN5c0VYOfargYEsAO7VP5+t0QmyXc7lk3VSeG5gYEBWFIX73d9OH+YF/BjgDllNRovdKp0RjdKZAhu3QL9RKBSgXqnP2DV7pt6zn4JmSg/oVVkfzVbtotkWx2T9tXnKxi/1L02sLeBx/VViEIQPfzrw1JQ2IqddfHDq+lJHa1NVRlYQCEYQWA4hthqfUwrKVXDcd/R6nUsnCJALBWRzuSSAc4qiNFlMpu7qKjc8LjvsJhFjkzPgdCLAcVAUZd0/PLiHAqXA3oNdPdqOxmCrVFAojcduv+6eOpA91Mtvq6UU4IWfHTn4LzZBCcz3T12Xu9qbeQZAMpNHvqAglcogmUzBbrdCp9ORMVtbQZYRjcXpmc1qpoVaJB14jsP96TnIHA+O41WAWB8GWgmwMkDXgF18/ki7h/VbvxHrbdRNKPvMx3+vKLeP/vDZvjVgHvt8KNPe2ihyRUYl0nnaWb3Ao9ZlgsNsgKjnoRSARCaH5WgawdU0AWwy6CAIPIF6f2YOEHQPwCwCphN4ZHMyAcyuXXYzFlaidK/XCXBYJCwGYyWGMuYxYrE1CDyHKpcNc4FwiZ3qe8ZOlaXs2mW3QK8XMB8IF8cpJ6QCs8mIRDJTfPjYQJaPHjmoWwPmuycH55ub6mp1OoEmkwsKrJIIX40NkXgG4Xga6axMH2aR9PDYJciygsnF6BoXmrzvhyhJRAj1OxUCvH9rG+aXowiEY2isdqHGbcf0QhALKxH46j3wOKyYXQzhzsQcSYkqEWp/kyTi+we24e0Tl2hda+UDMBlF1Hod8DgsaKx249rIfWJgMBxHZ0sNTJIBXqeNNvzdE5eQyeZpzYf3b6V+bLz1jed5fHTqGlYiqxtKxNEjB8nDS27+9snB83XVnn6jUaTOXrsJ1U4zRv0hrKZy9IGFgsKkEGwixtgGjxVehwkjMyvIywXIcgHTs4swWcylD9Z0yyyJ2N7VhOGpebhsZgJ0dGYRy+E4mmtVcCdmAxifDZRpowqcRTLi8P4+vHX8UpnmFuWjyMjejgYwTc/m8jAY9EhncphdDGJXTxsu3RxDLJFCKBJXdbTYGJjBaByzC0EViTJMv7evF5+evfHfgfnW8auvu1y2l60WMyRRh83NHozPhRFJpBFP5WieTQ0uYmIuL0Ov42E3GVDrtsCg1+HebBDpbBaB5TAks1RilcYik0FEIp1BR2MV6rxOGEUdkuksAqEYajwOGoPdXx2eRCiawM4tPjRVu0ofzvMcsbK8DU/4MTQyTQBv7WqCUdTjy5tjONzfh7tT80hlcujf3oVjJy+XdXvg3gxMUa/DaiJVwb7mei/+cXoIK5HYhpp79Miza5n5108u/9bhsP6cBZSuRjcyORnzwVXkcjLSOZlA29zsxUo0iWujCzAZ9NDxHIwGHbqbvbg3s4JAeBWhyCpMJqnk4uxDrSYjdm/x4dbYLIKxBLpbauG2W3BjdAaxeAq7tvjgsJro/dQcY7kMUS9A4FkQA2q9drQ3VuPM4Iga2RUF2ze1ILKawI1707Q5Pe0NpJnzy2E013owuxTC3GIIO3taMT2/Ugo8/qUgeQCj4eH922idoWi8AszNbfX455nrZcx8tMZWuPlfPr103uNy9hsNIvb1NOKrqSWwIOS2SahymuG0ShStWYunMgiEE1gKJ4gVvlonBZeJ+RDmF5dhs9tUHSqmPUweqpxWbGqpwcxiCG0NXtybXkS1y4acLMMqGQlIxsbBO1OlwESxWgG2tNXDZjbi/PXRkpv3b+9EOJrA7fFZ2MwSaS4LPnv6OnDu2l1yZyY7e7d14PboDDpbahGOJTA8MYeF5Qh9B5uPtUQqQ9LFpIZpuKahU/5lpLO5/1wz//TJxakqj6vFLBmws6seQ6NzyGRl7Oisg91irBiQLfTyyCxy+QLq3FayuTWxiKVAEGarBVpWUB5IeB5orffSR2ra5XVYSbeYdDBX9i+Fye204MP6P7OrG/5AmFxXk42nd3ZT1B6Zmgdb8yZfHWUJ3a31uD02S3bs/Z6t7Th28goO9fcRQ9kYFCw4Di8+v4eYzGSFecKObh+ufjVRkpN8Xi7Zfx2iFcx88+Mvpz1uRxNb2O7NjRi86yfNkQx67OtpLqU+2qDDU0uYCURJO+s9NjisEm6MLWB5JQSrzaqaacwssnRvbysGR+6jo7EadquElXCc8k/2w1KfpWAUt8f9a6I108EXntqOT87dIEnQQH5uXy9G7y9gwh+gaN7WWE1r6etsxtDwFLlvdDWBnvZGfHxmqAzMOdLATb5a9HY0UZBijWUxbEOYDjNPYi2bz9NYG+WpFZr5xkcXvrDZLN8xiHocerITl4dnEEtkKIr39/nIzcvbZ1dHibkGvYDOJi/YLt6ZWkIoEoPTaS8DRE1v3HYz+joa8PmVEfS21cNukUhjKUcEyOVZMGLurgHGUN7T20556GnSSy0tAn7wzA5cvDVeyikP7Ogifdu7tZPcOpXJ0riM+aeuDK9hpk7H46XD+wgoFoBYY3Ns7WrG0MhUEUzG7AitqcSMB8nPmuS/gpmvf3Dh1waj/pcmyYgntzRhNZnB5FyQUo39W1vhspnoGWMBc6dPvxwmdyUmb2nG0D0/aVEml4fNZqkAs6+9HlkG+MQ8etrrYZEMpE9EYEVBfZUTwUi8CKaqlb3tDWhvqsbxC7dU1y/a6gUBA4f24L3PryCeTNN6Xnx+L05cuIkXnn6C/rLAk0pn1dx13F/h5tVuOzLZHFrqvY8AE7RRD8B8tKNXgPnH9891Cjw3bDGbBKfVhAPbWnH5zjSiiRS8dgtiyTRFeJa0e+xmLEfiFJDaG73EsrPXx5FIpGEySxBFPbmudpZmu35w1yacvzGGaDxFIHmdVtVti27OojmLwLdGZyHqBOzua4PTasbZobtYLjKYAWCzSGiockEyivjw1CCBvrmtDo01boxMzuO7e7bgzQ/PornOgwNPdOOd4xcp5VqvmSxas8CltYe5OXvHdFbb9EfBWQEmM3ztvXOvizrhZYNBxObWGvhq3bg55sdqKo18Xg0aHDgKFEywG6qc8NW58dnluwQSY6rLVe7iKsOYPXNj/1KI2OWr81BOGIysltjmKYI76V8mF2IRfGx6CUnmrsWzfZ3XAV+9l04wTNvYnIzVbHzJIGJ3bxtF5os3x+lZa0MVxmcWSfN29bSSJs8ssDSJkaAaZpNhw0jN2EmbWWqVKVKFZjLbV9847TBa+CuiXtfBdooByvSNRVJ2bk6kssRMdq5urHaSe50ZGkMkliQ58Lgc4AWhqIPa2bmYIj2sqFGmgd+kclTSzGLKtP5YuRaZx3b23kgzK8/m2kL+8PfTLYrAn9Dr+E7mnhaTAd2+GtR6HGBHQsa+0GqSkutJlmDnC5TWuF126PW6Cq0kkL5pqa2oiap9seJUtgmkCGWlN01v/weltkczmFNuH31pXdWo3Pq1dwbtCpd8taAoP+J5LVdnDv7g+KqxwiCKcDisEAShogCxYT2zrJhRHqkf2m9NzfNhpbYNPfbbMHh4PfNhM/3+rS+6Fa7wEwV4DorSBYBVQWSO46YA5azTYZ2xWSxqFV2rjJdVw0v19fXV9PXV9vJqfKk6r1bgtRJ9qVq//j3NXb56dqOWA9X2bd1/TaV9o2175ZVXeEvbPqnZGE2z/7LYyP7/8f2/AQjw0X7HB79QAAAAAElFTkSuQmCC',
        3: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAFMAAAAUCAYAAADx7wHUAAALXUlEQVRYR+VYa3CU1Rl+zvlue0s22c0VgiGEQCKXAqLIRei0ldpax1pnnDplhNiZ9menf60dxnEw9oe2tWM7jqMVHdsZrYqO1UIFA2IFLEUEgkkIJIEEyG42Cdns5budzjnfZXeTxUun//xmdvbb/c55v/M+53mf9z0vgXvtPjC5azpnPzQ+beuAfZAR8gLD1b89ct9yHWDkoZeSDWqQRJmdz/Rg3sir9xELjJGdryS+R0EfBNh3I0EaqY1Krz+wpepez+7X6Zt4zr7UPXVVqw7UJTPAtWkTRkaHnTdHGPAxAdlMKGKgBGAMzGaQAwps0xbT5bCKYEhBY5TAmMggoYTBCB/rWGeMOffiy7nnf7kPnXvxm/n33rjCWHeeY7Bozpe3X2LTXUex/fLrcN7nDCfc+SQDnlPPx3/9yCPELCaLD+bu7ikrEAtR/sKxNKBbgGVYsA0LsiaDSNSfx8G08iYIJZA0WWBcHwFkSqBPZpCSgrAodQEULhQAdFF0Fl545jjloV+498a5GJaxWTzHddz7+h/tl1uHD3rB5mNdnTW/KgvmC/sn81o8pIIQ2AwYm2GwbCCoAKsaKJqrCCo0Ak7GxAzDZwkb51KOIzUhQJOdfclPZDCpBGGXBdNlaJGzBZBctvnAlzLRI5LD8OINmrUBfjTM3qyCfX+DvOX4zPM23TEydyOL14QrXZ01jWXBfO69idFALNRIOAgATJuhLkJwW7OEi1MMQ5M2ruWYYF99BUFbnCJvMRy6YAHwCY7seBpTwYjzn8u0VQ0EvUmGGd1ZTFMlQUcdwb4+C2ubKPIm8Okol2BAocCN9dRTCExlGC6MW9Bk4K4VKv49aOJ80nKZXgSk5z0Dti7XkJi2cPyCMUdeiqWGT+HvCyhASKOIhiiqIxT1UQndp7NIXeO+efJUFO4MIISkHtsRj5cF89l/ThzWosGNVJHE8yU1BB21BPsHbFxNMxH2nLEcNh7xnLFr5hG0xiTs67eQNSG0NJuaQTpS4TvBbzY3UyyIErx51kQ6D7RUE6xqpNhzxsSmFgk5Azg2bMK0gIgK7LhFRV/CRjxEkEjb2HfWwKZWGfUVFCGV4OWjOTGWA7OojmLrMs13WgAkcWcBvUTRgHdOZDFwxcS6xSo2dWhCnvjF/eKfyykLEzMWrk5Y6B81MJnmOaFY40u0ek9XZ809ZcF8Zt/E82pE7ZQCCqoCBLcvlvDhsIWRKQaelLx84U0OKUBDBFhW5zj4/nlHXzPTOnLhcIE57sQNN1CMTNlojVEsrS3or2dPNxme+Uj3wfzDoTx+uELByRETGZ3hrhUaXjySw3faFQHS3jO60FgOXFAhqAoSxCKuXVcKPNvJaRsTaQuZPBNzKWFQJQLLZjBMhvb5Cm5erGH3gemixFhIbJ7ml2g82M+6OmufLQvmn/aOP6mEtF/KIRWbF0rIGAw9Y7bQzbs6ZITVQihzA59etnDqqo1KDfjWIgndgzbGJgxkZgzoobCrOcUa6dxzK4KZ8yjeOG3ithYJeYPh6LAFy2PmOhV/PpLHfWtU7Dmp40erVBzqN/DZFQsBGbj/5gCGUhYOnNVhOwUFbmqWsbxJwYWES0d3ExfWSui5ZOBIP6/wHFLEIwQL4rLLZoaGagnNtTKO9OZ9Pb6SsjCa4uHmFRoFveR3EsGCXdtrRsqC+cd3U4fVquBGWZVw/0oZ+wdMjGeAlY0UKxuc0C++uKbyMOXhsXoeRdYAjo9YyCRnoEcrXDCBhjCwfoEznz8fnGBoi3PNpHjzjIktiyTkTIYjg44OhlWgc52KY0OmSGoLqilGJ21w5n7Qb6ClhiIeplg2T8bxIQOfXjQFm9YulLG6WcGVKRddl05c/z4Z0nG0nzPZEcCWWhmrW1TfnYoAQVWYYjhZ0IWeYR1nhtwNmFW2AeSTrs746tmY+HR7+p3UBTUeWlgZoLizXcbePhOGDdy7XMbAuI3aMEEsREVofTJqo6Oe4uKkjWOXbAFObYTi/QEL2WQa+YoIF2jBgqDEsz3B2vkE/UkbyxskaJKja2kd4HLBncwaDIf4Bs4wAeYbJ3V8e6kimMnZt329hqf2Z7G+VRHsPNxvwLSciqOhkojkEdFcd/y85LApneNhbuPyhO2XX8U1ZUeTE+Yv7J/2tXdOeeQzVAyZUxbxP30wf//2+FAwHrmhIkjwg3YZ/+gzhbNbWigaKygOnLewqZmKckimjlbuO2chOcNEsqqLUOznYI5Nw4xWzCna72iTMDRhI5UFvtlCcWHCxlCKYdV8KnTszBULqRnHNgfzqYN53LNSQc9lC2PTNn68VsPT3VlscMHcf7YQtttuDYgN4do652JAUCUiIe0+mEZTTMKyJo+VTkLhGbwuKqF3xM3+Tlzh9KCOIS4bXunkmSd0U9eO2IfXZebv3ho/qFUHN/MC/YE1Mt7tNZHKOFlua5uEWIjgg0ELjRGCFY0U752zMDTJEJSBm+bzMglC97KJNFg8Wjj1uCcgDuYgBzPDcPeNMl48biCrM2xplZEznDDn1WNEJT6Y61skBGSC/jFLJJ7nP8xdF8zDfbqoMlYuUEp8PDmkiySzuSMgwKyvpGhtcMe49WptpYSmuIwT57lmeuRkODdqiAxfAiYh4+dCsXpxnJ51+cx88s3xR+Ww+rBSoWHrYgmTOYbTV2zkTCckv7/EAZQzh4Pak2DgdTpPQHcskUU2v5TQkc+aIJUh/9Tj1XV3d0g4l7TRXkfRn7CFVPBFloDJmAhVzsxToxba6yUcHjAQUghiYYK/n9KxYZEi6kKfmQzYtj4ADmZ1mKKxiuIjoY8M61o1jF2zkLxmOWB2p30t94+kAG7kYd7mhnnRScyXgqJDAqH4y2Pba34yNwSKwvyJ1xNLIEs9gZqIVBshuHOpJNg3nmVCC3hxe3ubhIGUjd6EEx4c5BUNVNSDb521kEvNAEEN0LgQesmS4TZeZ1YRUBCcGLUEqDy0bcbEycpiwOiUc+bnQHWu0/Di0bx4bzrPsP1WDe/3GoKhPpg9ugsMw7b1QXzQpyOgENzcUsrMjwfyyOkMm9rngull6uU3KLipdRaYs/oK/kmX0G2P74i9/Llg8oe/2ZN8XgmonWo0gDXzKNprCY4M24KlxqyinZ9IWqr5GIrXzpiYnNShZwzIsUgJK8MKE0ns1VMmwgqwcaEkEpJTWJeWW+/1GhhOWei8VcNT3TmxYbc0S1hQLeG1/+TFb6GZnJk9hezsgTmYcDJ78UbesTKARfWy0L63j2dLGixrWzVsbNegyAQ9F3W8fSzjN2LKN1hg6bre8MTP5yW/EMydb0xUBW3zmFIZbOOdoDWNPAs7WnfpGsN0nkEiPHMDi6opZIng3V4LySkD+ckslHgEROYZv/SMq1EIufA88Z7z4tnVehGWPDPzsrs6RJBM88zrhI5MnWKbO8g3kV+cbV7G5ZXEVNZG3k1Axe+Pio0jItRFHinqUPEN5cdIHhFTGRtMKM/cZosPLMFHXTtqNpQDsiSbewO6/np5IVPlvUpYXRKoCKIySPCNBoKmKBWnE+7weIahb5yhN2FDn8kjey0PNRYBVeVCe6y49fYFjY3rNh6KQ81JsHMSW4FBX62xMZvBwrx3cppdqHvrIHj48R01u740mHzg46+kopDt3zJguxzSqBSQIcnugZcx2JYtWnBmJi+YqFSFAbdBcv3e5XX6mHP6nUX9StfDOY77/dDSc3MxsP46/m/2MU0ZWbbrwfjFrwSmN/jR15MdsNhPGWNbAboUhKlgsKlMTSmgqEpYFf3MclmvuDtTtidZphH8heNKQtCjaoFRhTP07CZ0EeiujdlSNLef6jOdl0AnqE1+sevB+L+uB2TZML/e4J07GY20IngsgFy5GuvzXvJ1efZfivM0fkMD2YMAAAAASUVORK5CYII=',
        4: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAFMAAAAUCAYAAADx7wHUAAAMX0lEQVRYR+2YeZAU133HP697es7d2XthlzNoEQvLLsdKgK9gdFiKbIRsJ8YpR9hRoko5scqOrUqqXIlsl5RDLldcKZcTlZPIFpFvuZAsYwsFWwgQQohTRrC7YIQQx7LAHnNPT3e/1Hvdcy3rFH/kT8/U1Jvu6X7z+vN+51fwu9f/GwFxIzPJQ3+zlHDLDnALzMqdISQE6o0QeFLN4R97ngBXSOkK1Ac1lvzv6uM5AjyBkRCYjQLRJITRKKQkuMYJ7i3f4whPOgLXFRJPCGEKhCEM1GgKMIQw1OifF3o9tpCyIPCK/kfawejPKfCC/1DrVuvy/PNqFOpYBmtXo3RBXkB6+zC974ml+3f9X7xuDObhL/6tbB74Z9w8RIYRCXPGOaX0AAf0Gq4f9doUeaMRjGTwSYC6TzpIz79PBvdKz/HnU+f9GxGY/ijUqNZhIoThf1fzeEWQRX+s/a7XpOZR/6XWqY7VGBwHv4nKORn8rv5YXSPVuBuHPxerXjs1E4Abg3ng8/NkomkPprtAtDvaIGd6+bBmhlkGBCGEWQaZBBENQFbv09d6CmrNpmhHUOAUwCpMQQBSAdX3zQDSs2vgBRDL0MpQpUsdyApABVGB1TDVOIXJRtF3YM90BjcEU90kL39+GBG6GdOaGaT+wzKQMgT/WDol0k/sJ/GxZRgdrQgjiSxGSD2+jcQDmwgt6Ays0UHaNu7YON61CZyzY2DbhHq7cN++qiH6G2lgJGJE3tcfwDV1lJHS1jBzz+4Dr0R847LASktVmIFVlt6apLj3IomPL0KYkvS3hond1om1KPCUCsAakNVzU1j2GrH02EgtjN8Kc+Jz728OG4k/Rhj3IMTq6IMLumXWw95+GWNWFPPmJObSZkTIn0LqXZvBvXGwj18i+9Rhmh7bgDOSpfCrtxAihHPmMkZLI6KlQc+Q2HIn3vgU6a89o+c0OpuwBuYhXZfS0XNYi7s0TPdqGpku0PTIn1QtVc0QuHfm2zsRYUHiYwOBq6twUe/W2R+P4F7JEV3biTuRp/DyZcJLk5gdYcx5cYp7r9LwiTl+aNYbUIYauL/BK6L/4HuvgykPfWEQEVvJlPmU2PAVZ/JP138ay/gHEC3q4tDiBuKfWAymQeZfj+NdLfoPmwwT3bgQa3kb0nUgC0RsCNVDTf/XAcy2KNby2ThnstivnSf6wXcjsCqbkH1yO8kvb8Foa0AWC2T/YwehJbOJ3LaUwk8P413JkHjwDh0j7ddPU9hxhKZH7g9ip3Jxt+Li6X97AbMrQfxDvaCsVXtMNU56k3kmv3qIhs034Y7lcEdzlIamCHXHdD5wzucJL0+SuKfzeogVqAqAvEv0H3qxDFSblXf862PE2jtE6tefuvJPL60xhPhLFaLUfeqV/OsBQvOaEJZJ4cAlsk8PV35T18U/spjo4CIQfWCfgtaxiss7o5Okvrqbhj9bQfbJY1jL5uCcmyL6/sFK0lCxMf/MLpJfuh9vKk3xl0e01YrGCFbfHJ1g7T1DiETUX5DtIBpiNH9pC6Wh8+R+vCuIaX58c6+lEWETIxEOHsJ/kPimm7B6msg8fQL7zXFaH7sFhJ+AJv/x1yTu68YeSuNezJN8cCEi5Pucjpdl66yDyVbRf/CTdTDlsa9slWbo41NPv/jfxWNjDwSpU08Uu2MByfsHkCUHYYX0g03+y6vYb6gYFtAWguaHBgnPWw6xcWjIBjAd8v8zQv75k9o9Qz2dhFctpPDz41j9i/2/kR5SL9Ajdu9avFQW+8gIxR1HCS2ejTW4kNDNc5CpQpB4DH8MhwnN7cQbz+IMnUPqrO8g8zly2w5qmLFNS1W9VsnGoZ4mnDMTZH80oqup2O1zKOy+5D9HwQNLQElCyK+8Epu7CffEZ7DOAJ/gtBg4GDyIqg+Dl3x55ZdLmegjUy9YQgVnEbeIr59P40eXI4wi0pYIKwKihFcIkdr6OvlX30E6LpHl7STvkojkXMxF3XWxUzo23kSWqcdfIfmFO3FOXCO/8wTWkoXTsyTRTWsxWuPYh0+Te/KXiJYEDZ+5k+x39iDHM7qcrX01fvajhObOClxcuXOR4mtDZH+0HxEJ0bC5D2tJS10JVNh7HudcCvv4NZof7sebKCALDrmfXwBPEt/YhQhyrNlpYUTV5tVYps7qFZhFMXAwcJdamM/dci+t9nMy2YVs/QAinACRQlyZgmsO0g2DaADnmq51WdIBsSTYGZh4EefEOxgr1mK0qWxYjZleoUjmiQNgmJhz2hAyROGlN7GWLsIdvUqoZw4yl8d5Z4yGT38QY1Yj6cd/gswV/fiZKxH/1HqdP4ovn8C7miL+R+u1dYa62xGRiM7cOjZ6BVJf3445K4HRFsM+dp7kZ25FGAqAn4BUMnNOjZPeOkzrY4OUTo6Te/68jpWNWxbgTdoU9l0jND9G9JamapioS0JlmLIoBg7NAPOlgbnkwufozKuCDtmwFJK9sGcQOfwGGBFk6yDiyl6ItyDWtULHzxDZk0jHo7BHEt1yB4igOFYFt3Sxj10g85+HMGcnsfrm416Ywr00hTl/Nu6FMazeBXi5HM5bozT8xd3Yx87g/uaiHxZ6Z2P+3my8y1M4w5dwL4wj87beALM1Sfwj64OSSNWWNsXXTpL9/is0PbwBI2ky9bXdRAZnE/vAwmoCwqM05MOM3dZFYfcowjIQEQNZ9JBFl3Bfkui6ZkLdkWkuHtScVcuc2c11+Hp2zRXaCu1E/Y5Dsg5Z/Cxy7CJIE9HYjRx7E9G5ABpBhP4KIYqUTnu4qSSR+24NrLJaZ0pHxTIPmQ/jjnlkntiJtWIJztmLyHQWoy2p47E3maHxc/fqUSTDFJ57nVBvN5Hb+3FGRvEuTFI6fg4vlSf6nj5EQ5zIuuVq25FekdKpc6T//QVity8hdmePzuyl02Okv3WE+L03EX1XVxA7XUrDE2S2DtP89yvAccj+8G1VJBBb347ZFdV1Z2H/OJFVSV1i1RTsdWEGY4YEVImbz675BSF5N505HQBkajG8/i5wPEq3b0S2z8I8uh/zzAh0RGH50+Cmye/yCPXOw3rPzdfBLJ0dJ/fMSdzzKV2ce5MFor8/iJfOUBo6qwtvbyKFffQ0iS0bMOe1oNrI7Dd3EOqdQ/iWm3DOXkV1OvaBUzr+Rv/gVn1sdndgdiQp7j1Kbts+wivnkdi8KiiHVFvpUjxyiewPThBZ10X8ngU6Q5eGx8lsHaHl0VXa/dPf/g1mc5jo+9r8innSJv3kOZofXqQtvL7OrOEpvbvFysM76rJ5Bea2tY8ixd/RloN4YJ1vz4O9vXh9q3BWrsXavRNh2bD6p4joNexTHs4pSfi2ZZiLZwexqdxju7gXJnFGUoRXL6Hwq1MYLR060HupDKXhs0Te20/x5WO4VyZp/OIfYrTFdSWQ/eaLGqaKs/ln9lcivv4StLOxDasRDRGy39lB9K5+YneU60rf7ctxsjR8lcwPh0h8eBHhvhZtmemtI7Q+ulK3kPldo+R3Xq6We6q27omT3DJnBjevwHxVrDj47lpTrUuP8vk191EytmG5MMu3Tu3uo33wxiDeshUYE5eg97uI8GVkSWqrpATRzesQzbE6y/R7dQ+MBr+FpBHhxXBTWXBsjI5Gv93M5vAyGZ28yn25e2UKIxrFaEroQl335UEfXu7P9eK8It7VaxgtVo3AoTK7SkrVQl0WSoiIeiAXmbFxLmawehLVftyr9N41tWlNX67nquxpCuRaMXBo6LfD3L5qAcXwdzFlhPacJCYSWI3LMBNI+x4Y6YaenyCsi3oOZ9TDOatgmUQ+NHidyKHBqJqwohAptUhZnlJ3atShQNjwFaMg3mphIxA0tDLkCxy+2FFWiapdT71SVNv1BG1uRR2qV4yE3vDppc+01rG2UBekEGwS/Qevk+PqLROE80bncSnksunEy9VV+QZ1XG6SDGsuRotqU+sVIw1TRGpgKpXI0pKaryL5n7L0VoWpHlCBDKDVymwVxcgISqKySqQAFnz3VsqRLoWqJdFM8ltVJQp670q3E1jpdLFD8CrIB6Zb5IwxU3vNz+Zvx2N1fdpSQSTciDDicnrlrC5s70LM7/fh6Icow/JAxH2YSnYTjf4WVH4PVCVdRlUtVVtuRbsM9MtaHVN91/EnAFenYSqoKl6WdcuyAFNjoTUapqoGrhcyyjBRWewdcPfhet8rJ5unHnpo1Se/8Y0j0xndsAR3HdzfnbiOwP8CvKkmfl02LHcAAAAASUVORK5CYII=',
        5: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAFMAAAAUCAYAAADx7wHUAAANDklEQVRYR+WYeZRU1Z3HP/e9V2tXb1XVO910s6OILA6KDhMXlDBnRKMSF2D0GBVmMEMSkkkyOk4cY6KTiRo1MSHOcXBcRk1UPBxwNAwIEg5CsymNSDdbN01TvVTXvrx67815r5auohsz/+edeufeuve+u3x/399yf4ILPKdndf2F8CdmyTUxyVYbR66LY/PFkfxx9LiNZMCNetZNKuAmHXAZ6QH7F5fsvWTbheb7c2gXYx3yWEvvD+2+xONpjyrk6iSyL4HiSyJ7EyjVSbS4QnrQiTrgLJQiIjHQ49jXEUgMgzDntV4Dw/wjDIRVmm1mKWSEJISQJCGkXN1ssOqS2W/9snUJIcmSkIRZF0LO9ZvfWnWz3/wjELL5UW4Oq01CyNZC5piR0hxm9VmL5NYszF20ljWXOdjcQ25sYW+FvZ90KeWXjwlmV9PZaFfKWTYcc1pYG3lkJJ3GBcc4u2sielopyMHsdzlSNHsG+aQngWZ9ceEniyZIskCSzBerFLky/z/fJssmiqXjTWSLx5n1UW1ytk0eo2+stQpzyCAJgWSW1jrFe8uum19LlqWEXZKvsj9Xtt8CM3p7/ElhM7YrFfrxaDodCW1OdR+MuEmoskWlPDSVEwIsfmcb2+6bR9+eVgutfL8kDKZ6A3TrIBzglm34vQ4OHxtmOKiWIGsBkwNjLAC+DNhi8K26CVjJwfOCKQa7CJRRQOWBGT2+ZG+570QRwJYwZelez/MVL+WxILYy0q2eksYZaYFwGQwdCLE/bCeekXMgGBaiNkeSyx7ZSPtjf0066c5pc5a7koCLvEEaW2uxoSCV68gtGV5/sZuMVspUixUXlPwI0FlQcwz5E+NHmFYESu7gpQI7XwtGmCbnmFwqsDEYn2OmrEjryn9ZsTLPFIuZsZWRR4XNeCQzIJE5IxM8HqQ9LOGaMMDwcS/V3qNcPPctfBNP4lkzjdiLnQQ76jiy72b6zlyGb1qAoc9rucQXpWF8LWWtIFcbHDkQYffHQyOsFDB7LRz/PaSDglnfzxlQsmqUN6ix04LT70q0LDEtrXl4UIcFZS3gqhuxviYje95QUAelAtOnP56kZ72D5EkZ34IM/htUTjxWVqKaSjnUr0gw+JYbIypRc3cM9YxCbLsLR1sG/8ow/Y/5EFpOMDlzNGJqzD1JeypsFQvEcyJVAqbxgGFLyrENhqIvNnToezfKJ2GDJe9vpvPZYepTryGEjufOKTj/spn0ZwOEXzhoKXlPcikznvDy31/5KjM9Gi3XenFWyvQcT7D1/X60IlaagM17FKbfK9j+d7Dod3DgCZPYgsl3GwR2CSJdgngP9G2RuHKdhv8Kg+BBQfiIIN4t4W4wLAnIdoOWOzS2X+cmE8wyuPoyjZnPJTi9zoGjzsBzkYatwiC0RzHFhXpOYnCDC9ltMO7bMZytGt0/rMQ1TaPuwTA9/+DHvyqMUAXBF6tKBHCeeRmwo891r/OeLrZfWWZ+I3xzJqC02pr065CM6/s2RBx/DKnYm7q58bG1JLuaUVrKKFvYCJrpAnXiO/tIHQnhaD7HtmfWcrZjLnP9Ki1f8REOZzjXmUZzahzcHxplL00w472weANsvQem3g11V0LwU1Cjgn0PycROCTwtcP0HKpvm2BG6wHe5QdvyDAfXOiifYjD/9STbrizLOi5ZMHtdgvhxicghhbIpOvU3pRjebUPtN10+qAGZoU3OrOOSBVXXpEgeseG7NYHi19GDEp5rkiT2OUjscpFqd2adZM75ZZ2Z0ITE4qrfVH14vou1wIw/EFmqpXhTPSkj7BDsGObjUIKYCt94+y6UBgkqL0Z4WjGwWywwYicgdBS1o49X/v5VMoly5vmhvqkOh13GNiHD/oNDfHYgXFjTXQeL3oKdawTJAVjWBXv+GWrnwefrTFWFK57R2bVKYfiwYOJyneYlOu1rbBiqYPxSDd/lOvvXOKhfqDH5myq7l7otFW/6epop30/T+W9OHH4DSYHGFSkCbzvQYtlowHzDOx34lyStevygncyAzLh/CTH8TllhjGt2mswpG5E3y3NeuyjikI2Hveu8j48Vq1hgGjca7kRzpMvQqFfPyAzuD7F9OEpUNfjaoz+m6er9oBhQczWGazxCC0HvexiqQf97ft78+W+s8GO+X6HpYj9lEwRpVeedV86QTOol6878Jsx9SPD+jXDTDhNMwYzVBpETWX/onWWw9VaFUIdg4aYMldMN0KFng4yhZUOLU+ttjLstQ9VMnY6HnaAJ5m+MWeNOvuCgbKKOZ7qG7ILIQSULUs4uD21yULVAxTNXJfGZjchOB43/GKb7QX8h1Kq6M2pFCSaY+fDNZL8s5Peq/6PiZmGGzWM8hTgzfl/oCpxiM4Kq3rejfBwOMZzSWfC3rzNn6SbwpsDVjFFzLWJ4L0SOkP5C59jmefzhje9ik+Eqn5PWG3wYEmzZGCDQV7DN2TDKPJQEvhkCdMGSbQYHfiqYsNTg7NYseyYtN9i+QsHpNfir1zR6P5AY2iuomILFOO/cEeGY7IsckTiw0k3N1RlaV6bp+U8HQx/ZmPFCjESXTLjdlrV9AjKDMskuxVRV6lfFICOIfuyg+YlhMoNSYY9SmUH8IzfRtypKYl9Zlt+r+u3/A8zondGnhRD9okq7/9yHsfGfDA6JnqhK27z9LHr4F6imqJCw1TWjDp4FTUUMxdnx6/s5uvMaqpyCOVVltFzr4/iBBJ4Khe07A6UOKOeZr3tZEOyAyctg292C2nmCySt04j2CczsEvf8jWWDP+pHpQGCoXaJyisGhh2w5G5YNl+oXazTdkuHQapel6nNfjVmePHxAYeq/xi0ErbuYeamYoBHaYefsr0zPLqhfmQUz+EYZ9kaNph8H6X+qirp/GibwuBejX8EIy6MCd0XID1Wsq/jJlzNzVfiPaq88Xw9JRAciHAsPsLcvTlVjL/Nu+T2iwOziMF5wYPNiznVOYpJfYZrHS72/BrlWR61K8+b6npI1TYZUTRbcugcOPQX+2Vge3OaByklYdrLt6zo7liskzwna7jBoWKgTbJcslW5YVGoyTr5oo3yaTsf3XJZty4MZ/MhOxaUZSyCJowq1N6eovS3F8bUV6CHzfggNK2MoVQbxT21kum3UfTdE77f8tKwPcPbBWhSvjn5OQehZW17kzTUZFnsu5IDMEydWRe/RFe0lLSSIdqqEYn0Mzvfg8dko89pxuCVku4QytA3NdzWZtI6a0IkOqUQH07A7QL2jgZop5cjl0L5jmM8Ojjgfcw1zU1c9JSirB8kBQweEpdaffE9i4h0GwU+FFfoYGcHhJxXabte5+AcZ1LAguE/i2LO2ErVrWZ5BKYPOJx3WYee8EuPMyw6GttlpXJai8a4UWgLLGR1bU4E2JBdAafxWlMprUgTfdeGaoZLc7yC8sawApu/bQWLvlpM5mvX+593UBuSMba57nXt0aJSnz8Dq/peNepannIYIDSaYckNjEbMMpIPPIr54DaPlq+jzHgHzbpV79vz2c8rrXZS7bAT2aex5P4Iga4fy9tLphWWdgi13wrWvwJY7BK1fM6ww6KLVBoeflhjcKzH+Fp2On2XBbLtLY7BdwkhB5/N2C5g5v0xhK4eKGTpHHnYyuNV0MiNgmsw0AVDcUHNTmoZlCUK77PQ+7SmA0rQ2QvKoHc/8lHVZCDxZjTAETb8OoEckFL/GwA/qIGIK4Lw7uhXEs8fNGEF7/sA7/mvfpVPbpq43QuLSyMkYzZOrS2PErg+Q9z6PPn0p+swVJX2fbjhJ+UQPSrWDXf9+htBhbRSYJntq5kDwkKByMkRPZkOOmrlQ3gpnP5TQ0yNhiGwTyDYsphYOJIP/Ch2HF2InZBInRm4/tYsyxI7KpHuLAJAFdp+O3W+QOqEUEhemUEwP72zW0AIywsiqs+LTsdVqlr00hrLO60K5AkkW65zPlJdeJ4tQke6/ffWkn9z380PR03FHdYUbPRIjOpTgZFeGTCKBptuQUZFdLhrHS1TXOjB1rfvwAJWTPPzhZ52kOp1ISNZmC8w0Q4svyQzlkxajszQjh8l+P0a2qCiwHjn86HGjQMlfEy+QrTr/jm6GSaPu+UK61/60ZyTRUQzm6f/t/5Fb8jzQdzSw+9CmU6emlEXPTBynPNpxKuXYsUUQDkq4PAZXLFSZMVWhfVMlZ/pkxs2poO36GkIBlb0/7UdmJEWXt5eFzY21qVFAFWWW8qm6QhpurExPPk02opL5m85YzLpg8uO8tODYwilKwUlSQrGLq8QTuRRcEZjid09tbLvtO38zAJhBopk70wPf2TTb3ph+xtkQXxAIp4XPD+f2VbPn1QYGTps5TwPdejM4fWbiwQyiRuxpPlmRPUBpqqukLWuLcmo1VkrsPKDyTB8DgAvnO0uzUH863zl6/Pl5VEmSTkiZzGVjJofHiqHMtuBLr85y+BM3ZELKzorl9+y80Lg/1/b/Az9nxkJdeARNAAAAAElFTkSuQmCC'
    };
    var BADGE_IMAGES = [
        '',                 // Lv0 准创作者（无图标）
        '',                 // Lv1 积木小白（无图标）
        BADGE_DATA[2],      // Lv2 潜力新星（data URI）
        BADGE_DATA[3],      // Lv3 进阶高手
        BADGE_DATA[4],      // Lv4 编程大佬
        BADGE_DATA[5]       // Lv5 源码传说
    ];

    /* ★ 2026-11-01 CC 层：列表双头像（最近私聊/在线/置顶）。
       规则：大头像 = 对方在【当前焦点社区】的身份；小头像 = 另一身份；昵称取大头像身份。
       数据：服务器广播 online_users 带 u.pc（pickcat 资料）；shequ 页焦点=shequ，pickcat 页焦点=pickcat。 */
    var CC_FOCUS = (location.hostname === 'pickcat.dao3.fun') ? 'pickcat' : 'shequ';
    function _ccPairFaces(u) {
        /* ★ 2026-12-20：pcAvatar 单独下发时，即使 u.pc 对象为空也算双身份 */
        var isPc = u && ((u.pc && u.pc.uuid) || u.pcAvatar);
        var faces = { big: null, small: null, nickname: '' };
        if (!isPc) { faces.big = { avatar: (u && u.avatar) || '', nickname: (u && u.nickname) || '' }; return faces; }
        /* ★ 2026-12-20：PICKCAT 头像优先用服务端单独下发的 pcAvatar（权威取 cc_identities），
           users.json 的 u.pc.avatar 在删号重建后常为空 → 在线列表自己没有小头像。 */
        var _pcAv = (u.pcAvatar || (u.pc && u.pc.avatar) || '');
        var pcFace = { avatar: _ccAvatarUrl(_pcAv), nickname: (u.pc && u.pc.nickname) || '' };
        var sqFace = { avatar: _ccAvatarUrl(u.avatar || ''), nickname: u.nickname || '' };
        if (CC_FOCUS === 'pickcat') { faces.big = pcFace; faces.small = sqFace; faces.nickname = pcFace.nickname || sqFace.nickname; }
        else { faces.big = sqFace; faces.small = pcFace; faces.nickname = sqFace.nickname || pcFace.nickname; }
        return faces;
    }
    // ★ 双头像：小头像 = 主头像【右下角】叠加（内联 flex 布局改为相对定位），四端统一样式
    function _ccSmallAvatarHtml(smallFace, size) {
        if (!smallFace || !smallFace.avatar) return '';
        var u2 = _cmSafeImg(smallFace.avatar);
        if (!u2) return '';
        var px = Number(size) || 16;
        /* ★ dev343：小头像尺寸按比例 —— 在线/置顶大头像32px用16px；
           全部用户/历史私聊大头像24px用12px，避免小头像显得过大。 */
        return '<img class="cm-online-avatar cc-face-small" src="' + u2 + '" title="TA 的另一身份" style="position:absolute;right:-3px;bottom:-3px;width:'+px+'px;height:'+px+'px;border-radius:50%;opacity:.95;background:#1f2233;box-shadow:0 0 0 2px #14161f;z-index:2;">';
    }
    /* ★★ 2026-11-07 R4：消息气泡旁的双头像。
       服务器在消息里随身带 senderAvatarAlt/fromAvatarAlt（发言身份之外的
       另一身份头像）；双身份用户在气泡大头像右下角叠加小头像，与列表双头像视觉统一。 */
    function _ccBubblePair(mainHtml, altAvatar) {
        if (!altAvatar) return mainHtml;
        var u2 = _cmSafeImg(_ccAvatarUrl(altAvatar));
        if (!u2) return mainHtml;
        var small = '<img src="' + u2 + '" title="TA 的另一身份" style="position:absolute;right:-3px;bottom:-3px;width:13px;height:13px;border-radius:50%;background:#1f2233;box-shadow:0 0 0 2px rgba(31,34,51,.9);z-index:2;">';
        return '<span style="position:relative;display:inline-flex;flex-shrink:0;">' + mainHtml + small + '</span>';
    }
    var BADGE_NAMES = ['准创作者','积木小白','潜力新星','进阶高手','编程大佬','源码传说'];
    var _badgeCache = {}; // userId -> { level, name, imageUrl }
    var _badgeStyle = 'display:inline-block;width:56px;height:13px;min-width:56px;flex-shrink:0;background-repeat:no-repeat;background-position:center;background-size:contain;vertical-align:middle;margin-left:3px;overflow:hidden;';
    var _showBadge = true; // 默认显示等级
    // 从storage读取设置，读完后刷新在线列表
    try { chrome.storage.local.get(['cm_show_badge'], function(r) { 
        if (r && r.cm_show_badge === false) { 
            _showBadge = false; 
        }
        // 如果在线列表已渲染，按真实设置重刷一次
        if (document.getElementById('cm-online-users')) fetchOnlineUsers();
    }); } catch(e) {}

    // ===== DM 状态 =====
    var _dmSessions = {};      // userId -> { messages: [], unread: 0, readUpTo: '' }
    // ★ 2026-09-16：私聊联系人资料缓存（uid -> {nickname, avatar}）。
    // 以前“历史私聊”里对方没回过消息就显示 '?'（头像空、名字问号）；现在从服务端 users.json 补全并持久化。
    var _dmProfiles = {};
    var _activeDMUserId = null; // 当前打开的DM会话（null=公共聊天）

    // ===== 公共频道未读 =====
    var _publicUnread = 0;
    var _lastOnlineCount = 0;

    // ===== @提及 =====
    var _mentionCandidates = []; // [{id, nickname, avatar}]
    var _mentionOpen = false;
    var _mentionWasOpen = false;   /* ★ dev368：面板是否已打开过（决定是否写入查询词） */

    // ===== 主题系统 =====
    function _applyTheme() {
        /* 同步首帧：先用 localStorage 镜像，避免等 chrome.storage 回调（可达数秒） */
        try {
            var _cached = localStorage.getItem('cm_theme_mirror');
            if (_cached) document.documentElement.setAttribute('data-theme', _cached);
        } catch (e) {}
        try {
            chrome.storage.local.get('cm_theme', function(r) {
                var t = (r && r.cm_theme) || 'dark-green';
                document.documentElement.setAttribute('data-theme', t);
                try { localStorage.setItem('cm_theme_mirror', t); } catch (e) {}
            });
        } catch (e) {}
    }
    _applyTheme();
    if (chrome.storage && chrome.storage.onChanged) {
        chrome.storage.onChanged.addListener(function(changes, area) {
            if (area === 'local' && changes.cm_theme) {
                document.documentElement.setAttribute('data-theme', changes.cm_theme.newValue || 'dark-green');
            }
        });
    }


    // ===== 检测登录 =====
    var _wasLoggedIn = false; // 标记之前是否已登录
    /* ★ dev349：pickcat 身份断言是否已成功 —— 成功后不再每 3 秒重复断言
       （反复断言 ⇒ 服务端高频直连 pickcat session ⇒ pickcat 风控强制登出） */
    var _pcAssertedOk = false;
    /* ★ dev350：pickcat 断言连续失败次数（用于指数退避，防止持续轰炸 pickcat 触发风控） */
    var _pcAssertFail = 0;

    // 登录失败的兜底函数（清理UI）
    var _logoutStrikes = 0;
    var _ccLogoutToastAt = 0;   // ★ 2026-11-05：退登提示节流（3 分钟一次）
    function _onLogoutDetected(hard) {
        /* ★★ 2026-10-20【论坛反馈「登录抽风」「聊天按钮点了没反应、之后再也就打不开」】
           旧逻辑：只要后台一次取不到用户，就把聊天按钮和面板整块 remove 掉。
           后台取用户会偶发失败（SW 冷启动 / 网络抖动 / 编程猫接口 429），
           于是按钮凭空消失，用户只能刷页面 —— 这就是「抽风」和「再也打不开」。
           现在：连续两次确认才认为退登；且**绝不再删按钮**，只清登录态。 */
        if (!hard) {
            _logoutStrikes++;
            if (_logoutStrikes < 2) { setTimeout(checkLogin, 1500); return; }
        }
        var _prevLoggedIn = _wasLoggedIn;   /* ★ 2026-11-07 先抓旧值：从未登录不弹窗 */
        _logoutStrikes = 0;
        _wasLoggedIn = false;
        try { chrome.runtime.sendMessage({ type: 'user_offline' }).catch(function(){}); } catch(e) {}
        currentUser = null;
        _activeDMUserId = null;
        var cmMenu = document.getElementById('cm-user-menu');
        if (cmMenu) cmMenu.remove();
        try { _cmHidePanel(); } catch(e) {}
        try { _updateNotifBadge(); } catch(e) {}
        /* ★ 2026-11-05 用户实拍「没登录编程猫时 toast 就会一直弹！！好烦啊！」
           真因：_onLogoutDetected 每被调用一次就弹一次，而 checkLogin 是 10 秒轮询
                 （content.js 里 401 → _tryBackgroundLogin → 未登录 → 又 10s 后再查）。
           正解：① 同一页面最多每 3 分钟提示一次；
                 ② 还有 CC(pickcat) 身份时不该说「登录失效」—— 那时 CodeChat 仍可用，
                    只是社区身份没了，提示一次「已退出编程猫社区」即可。 */
        try {
            var _lgNow = Date.now();
            /* ★★ 2026-11-07 根治「一直弹请登录编程猫」：从未登录过的会话不弹窗 */
            if (!_prevLoggedIn && !hard) { /* 不弹 */ }
            else if (!_ccLogoutToastAt || _lgNow - _ccLogoutToastAt > 180000) {
                _ccLogoutToastAt = _lgNow;
                var _hasCc = !!(_ccState && _ccState.ccUid);
                showToast(_hasCc
                    ? '已退出编程猫社区，CodeChat 仍以 PICKCAT 身份在线'
                    : '编程猫登录已失效，请刷新页面重新登录');
            }
        } catch(e) {}
    }

    var _cmNoIdStreak = 0;   /* ★ 2026-11-07 页面侧退登连续确认计数 */
    function checkLogin() {
        _loadDMSessions(function() {
            // 官网没有编程猫 cookie，直接走后台兜底
            if (IS_CODECHAT_SITE) { _tryBackgroundLogin(); return; }
            // ★ 2026-11-01 CC 层：PICKCAT 站点——用 cc 断言登录（pickcat cookie → cc 身份），
            //   不走编程猫 api（pickcat 域没有编程猫 cookie，必然 401）。
            if (IS_PICKCAT) { _tryPickcatLogin(); return; }
            // ===== 方式1（主方案）：content script 直连 fetch =====
            // content script 运行在 shequ.codemao.cn 域下，automatic cookie
            // host_permissions 包含 api.codemao.cn，无 CORS 问题
            try {
                fetch('https://api.codemao.cn/web/users/details', {
                    credentials: 'include',
                    headers: { 'User-Agent': 'Mozilla/5.0' }
                })
                .then(function(r) {
                    if (r.ok) return r.json();
                    throw new Error('status ' + r.status);
                })
                .then(function(data) {
                    if (data && data.id) {
                        _cmNoIdStreak = 0;
                        _wasLoggedIn = true;
                        /* ★ 2026-11-07：官方 API 实测登录 → 通知后台 sqAlive 证据刷新 */
                        /* ★ 2026-11-08：页面侧实测登录有效 → 明确告知后台 probeState=ok */
                        try { chrome.runtime.sendMessage({ type: 'cc_sq_probe_state', state: 'ok' }).catch(function(){}); } catch(e) {}
                        try { chrome.runtime.sendMessage({ type: 'cc_sq_verified' }).catch(function(){}); } catch(e) {}
                        onUserFound({
                            id: String(data.id),
                            nickname: data.nickname || '用户'+data.id,
                            avatar: data.avatar_url || '',
                            author_level: data.author_level || 0
                        });
                        return;
                    }
                    /* ★★ 2026-11-07 根治「无论登不登都能发」：
                       页面上下文必带 cookie，实测 200 且无 id = 可靠退登信号。
                       连续两次确认（防官方限流误判）后直接走退登流程
                       （user_offline → cc_sq_logout → presence 降级 → 发言被拒），
                       不再交给 background 缓存兜底冒充登录。 */
                    if (data && !data.id) {
                        _cmNoIdStreak = (_cmNoIdStreak || 0) + 1;
                        if (_cmNoIdStreak >= 2) {
                            _cmNoIdStreak = 0;
                            /* ★ 2026-11-08：页面侧实测未登录 → 明确告知后台 probeState=nologin */
                            try { chrome.runtime.sendMessage({ type: 'cc_sq_probe_state', state: 'nologin' }).catch(function(){}); } catch(e) {}
                            if (currentUser) { _onLogoutDetected(true); }
                            else { _wasLoggedIn = false; }
                            setTimeout(checkLogin, 30000);
                            return;
                        }
                    }
                    // 单次无 id 或异常 → 走兜底
                    _tryBackgroundLogin();
                })
                .catch(function(err) {
                    _tryBackgroundLogin();
                });
            } catch(e) {
                _tryBackgroundLogin();
            }

            // ===== 方式2（兜底）：通过 background.js（SW cookie 收集） =====
            function _tryBackgroundLogin() {
                try {
                    chrome.runtime.sendMessage({ type: 'check_login' }, function(resp) {
                        if (chrome.runtime.lastError) {
                            setTimeout(checkLogin, 3000);
                            return;
                        }
                        if (resp && resp.success && resp.user) {
                            _wasLoggedIn = true;
                            onUserFound(resp.user);
                            return;
                        }
                        /* ★★ 2026-11-07 根治「无论登不登都能发」：
                           loggedOut:true = SW 官方 API 干净响应确认的未登录（不是网络抖动）
                           → 必须走退登流程（含 cc_sq_logout 上报），否则 shequ 身份永远不降级。 */
                        if (resp && resp.loggedOut) {
                            if (currentUser) _onLogoutDetected(true);
                            setTimeout(checkLogin, 15000);
                            return;
                        }
                        // 未登录
                        if (_wasLoggedIn && currentUser) {
                            _onLogoutDetected();
                        }
                        setTimeout(checkLogin, _wasLoggedIn ? 10000 : 30000);   /* ★ 2026-11-07 未登录降频 */
                    });
                } catch(e) {
                    setTimeout(checkLogin, 3000);
                }
            }

            // ===== 方式3（CC 层 · 仅 pickcat 域）：pickcat cookie 断言 =====
            // background 读 pickcat_session → 服务器验证 → 返回 pickcat 身份（uuid/username/avatar/level）
            // → 组装成与编程猫用户同构的 currentUser → onUserFound 同一管道（injectUI 等全部复用）。
            // ccUid（cc_+uuid）作为聊天/DM 身份键；发送时 background 自动打 senderProvider=pickcat。
            function _tryPickcatLogin() {
                try {
                    /* ★★★★★ dev358【最终方案】pickcat 官方判定：「因为违规使用，您的登录状态已经被撤销」
                       —— 原因就是服务端拿着用户 cookie 从服务器 IP 去读 session（异地使用）。
                       所以【服务端永久不再碰 pickcat】（一次都不行）。
                       改由 pickcat 页面内【同源 fetch】（同浏览器、同 IP、同 cookie = 正常使用），
                       拿到身份后交给服务端签发 codechat_token + pAssert 令牌。
                       ⇒ 保住"服务端签发凭证"的安全模型，又不可能触发"违规使用"。 */
                    if (_pcAssertedOk) {
                        setTimeout(checkLogin, 30000);
                        return;
                    }
                    if (IS_PICKCAT && typeof window.fetch === 'function') {
                        window.fetch('/api/v1/session', { credentials: 'include', cache: 'no-store' })
                            .then(function (r) { return r.ok ? r.json() : null; })
                            .then(function (d) {
                                if (!d || !d.user || !d.user.id) { _pcAssertFailed(null); return; }
                                var _av = (d.user.avatar && d.user.avatar.url) ? String(d.user.avatar.url) : '';
                                var _lvl = (d.user.level && Number.isFinite(d.user.level.current)) ? Number(d.user.level.current) : 0;
                                var _idn = {
                                    uuid: String(d.user.id),
                                    username: String(d.user.username || ''),
                                    avatar: _av,
                                    level: _lvl,
                                    sourceUserId: d.user.sourceUserId ? String(d.user.sourceUserId) : ''
                                };
                                /* ★ 2026-12-19 全面挑战码：
                                   ① 这里只做「同源读取 PICKCAT 官方 session」得到本机 PICKCAT 身份，写入本地 storage，
                                      供引导页状态展示与挑战码定位签名目标；不上传服务器、不调用旧 assert/pickcat、不签发 token。
                                   ② 页面显示 PICKCAT 本地登录态（与 shequ 页一致）；CodeChat 会话仍必须由挑战码 + 人机验证取得。 */
                                try {
                                    chrome.storage.local.set({ cc_pc_local_identity: Object.assign({}, _idn, { at: Date.now() }) });
                                } catch (eSt) {}
                                _wasLoggedIn = true; _pcAssertedOk = true; _pcAssertFail = 0;
                                try { if (_ccState) { _ccState.pcNick = _idn.username; _ccState.pcLevel = _lvl; } } catch (e2) {}
                                onUserFound({ id: _idn.uuid, nickname: _idn.username || 'PICKCAT用户', avatar: _av, author_level: 0 });
                                setTimeout(checkLogin, 30000);
                            })
                            .catch(function () { _pcAssertFailed(null); });
                        return;
                    }
                    _pcAssertFailed(null);
                } catch(e) { setTimeout(checkLogin, 5000); }
            }
            /* ★ dev352：断言成功后的统一处理（本地直连 / 后台断言 两条路径共用） */
            function _pcAssertDone(resp) {
                try {
                    if (!resp || !resp.success || !resp.identity) { _pcAssertFailed(resp); return; }
                    /* ★★★ 2026-11-08 修「昵称变成 PICKCAT用户」 */
                    var _pcNick2 = resp.identity.username || '';
                    var _fallbackNick = '';
                    try { _fallbackNick = (currentUser && currentUser.nickname) || ''; } catch (e2) {}
                    if (!_pcNick2 && _ccState && _ccState.pcNick) _pcNick2 = _ccState.pcNick;
                    if (!_pcNick2) _pcNick2 = _fallbackNick || ('用户' + String(resp.ccUid || ''));
                    if (!IS_PICKCAT && currentUser && currentUser.id) {
                        /* 社区页已有编程猫身份 → 不覆盖（只补充 pickcat 资料） */
                        try {
                            if (!_ccState.pcNick) _ccState.pcNick = _pcNick2;
                            _pcLevelSet(String(resp.ccUid), resp.identity.level);
                        } catch (e3) {}
                        _wasLoggedIn = true; _pcAssertedOk = true; _pcAssertFail = 0;
                        return;
                    }
                    _wasLoggedIn = true; _pcAssertedOk = true; _pcAssertFail = 0;
                    onUserFound({
                        id: String(resp.ccUid),
                        nickname: _pcNick2,
                        avatar: resp.identity.avatar || '',
                        author_level: 0
                    });
                    try {
                        _ccState.pcLevel = resp.identity.level;
                        _pcLevelSet(String(resp.ccUid), resp.identity.level);
                    } catch(e) {}
                } catch (eD) { _pcAssertFailed(null); }
            }
            /* ★ dev352：断言失败的统一处理（指数退避，绝不动全局会话） */
            function _pcAssertFailed(resp) {
                try {
                    _pcAssertedOk = false;
                    _pcAssertFail = (_pcAssertFail || 0) + 1;
                    var _fb = Math.min(300000, 15000 * Math.pow(2, Math.min(4, _pcAssertFail - 1)));
                    if (resp && resp.code === 'rate_limited') { setTimeout(checkLogin, 300000); return; }
                    /* ★ 2026-11-04：pickcat 失败只降级本页，绝不动全局会话 */
                    try { _ccState.pcLevel = null; } catch (e) {}
                    setTimeout(checkLogin, _fb);
                } catch (e) { setTimeout(checkLogin, 30000); }
            }
        });
    }

    // 同步用户等级到服务器（确保用真实 badgeLevel，避免竞态写入 0）
    function syncLevelToServer() {
        if (!currentUser) return;
        // 等级未知时不写 0（避免把服务端已知等级打回 0）
        if (!(typeof currentUser.badgeLevel === 'number' && currentUser.badgeLevel > 0)) return;
        try {
            fetch(CC_API + '/codemao/user', {
                method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ id: currentUser.id, nickname: currentUser.nickname, avatar: currentUser.avatar, level: currentUser.badgeLevel })
            }).catch(function(){});
        } catch(e) {}
    }

    // ★ 2026-09-16：昵称占位符判定 + 本人资料自愈
    // 背景：编程猫详情接口偶发返回不带 nickname 的响应（插件更新后多标签批量重拉、被限流时最常见）。
    // 旧代码直接写成 '?' → 自己的名字、消息署名、在线列表全变成问号（用户看到的“更新插件后用户显示错误”），
    // 而且这串 '?' 会被当成真名字缓存下去一直错。
    function _isPlaceholderNick(n) {
        var s = String(n == null ? '' : n).trim();
        return !s || s === '?' || /^用户\d+$/.test(s);
    }
    var _selfFixTries = 0, _selfFixTimer = null;
    function _selfNickOk() {
        return !!(currentUser && !_isPlaceholderNick(currentUser.nickname));
    }
    function _scheduleSelfProfileFix() {
        if (_selfFixTimer || _selfFixTries >= 3) return;
        var delay = [1500, 5000, 15000][_selfFixTries] || 0;
        if (!delay) return;
        _selfFixTimer = setTimeout(function() {
            _selfFixTimer = null;
            _selfFixTries++;
            _fixSelfProfileOnce();
        }, delay);
    }
    function _fixSelfProfileOnce() {
        if (_selfNickOk()) return;
        // ① 先用本人 cookie 重拉一次编程猫详情
        try {
            fetch('https://api.codemao.cn/web/users/details', { credentials: 'include', headers: { 'User-Agent': 'Mozilla/5.0' } })
                .then(function(r) { return r.ok ? r.json() : null; })
                .then(function(d) {
                    if (d && d.id && !_isPlaceholderNick(d.nickname) && _ccSamePerson(d.id, currentUser.id)) {
                        _applySelfProfile(String(d.nickname).trim(), d.avatar_url || d.avatar || '');
                    } else {
                        _fallbackServerSelfProfile();
                    }
                })
                .catch(function() { _fallbackServerSelfProfile(); });
        } catch(e) { _fallbackServerSelfProfile(); }
    }
    // ② 兜底：服务端 users.json 里有昵称/头像（我们自己的库）
    function _fallbackServerSelfProfile() {
        if (_selfNickOk()) return;
        try {
            fetch(CC_API + '/codemao/user/' + encodeURIComponent(currentUser.id), { credentials: 'include' })
                .then(function(r) { return r.ok ? r.json() : null; })
                .then(function(d) {
                    if (d && !_isPlaceholderNick(d.nickname)) { _applySelfProfile(d.nickname, d.avatar || ''); }
                    else { _scheduleSelfProfileFix(); }
                })
                .catch(function() { _scheduleSelfProfileFix(); });
        } catch(e) { _scheduleSelfProfileFix(); }
    }
    function _applySelfProfile(nickname, avatar) {
        if (!currentUser || _isPlaceholderNick(nickname)) return;
        var changed = (currentUser.nickname !== nickname) || (!!avatar && currentUser.avatar !== avatar);
        currentUser.nickname = nickname;
        if (avatar) currentUser.avatar = avatar;
        if (!changed) { _selfFixTries = 3; return; }
        console.log('[CM] 已补全本人昵称:', nickname);
        _ccLog('nick-fixed', nickname);
        try { chrome.runtime.sendMessage({ type: 'user_login', user: currentUser, via: IS_PICKCAT ? 'pickcat' : (IS_CODECHAT_SITE ? 'site' : 'shequ') }).catch(function(){}); } catch(e) {}
        try { _statusReportCache.key = ''; } catch(e) {}   // 让新昵称立即随状态上报出去（否则被 60s 去重挡住）
        try { _reportMyStatus(_ccMySurfStatus()); } catch(e) {}
        try { fetchOnlineUsers(); } catch(e) {}
        _selfFixTries = 3;   // 成功即停
    }

    // ★ 2026-09-17：服务端签名票据——凭证改用「页面 document.cookie」
    // 原因：扩展 SW 里的 chrome.cookies 在部分 Chrome 版本上读不到编程猫 cookie（采到的是空的/只有无关 cookie），
    // 而 content script 就跑在编程猫页面上，document.cookie 是能拿到的。
    var _pageSessionTried = false;
    function _issueSessionFromPage() {
        /* ★ 2026-12-19：页面 document.cookie 上传换票据的旧通道已完全删除（包括不可达代码）。登录只走挑战码。 */
        return;
    }

    function onUserFound(data) {
        var rawLevel = typeof data.author_level === 'number' ? data.author_level : -1;
        var _newNick = _isPlaceholderNick(data && data.nickname) ? '' : String(data.nickname).trim();
        var _prevNick = (currentUser && _ccSamePerson(currentUser.id, data.id) && !_isPlaceholderNick(currentUser.nickname)) ? currentUser.nickname : '';
        /* ★ 2026-12-19：官方 /web/users/details 偶发返回默认头像（v1_user_00x），
           会把已知的真实头像冲掉 → 自己消息气泡头像变默认灰图。
           新头像是默认、旧头像是真实（非默认）时，保留旧头像，不让默认值覆盖。 */
        var _newAv = data.avatar_url || data.avatar || '';
        var _oldAv = (currentUser && String(currentUser.id) === String(data.id) && currentUser.avatar) ? currentUser.avatar : '';
        var _isDefaultAv = function(a){ return /v1_user_00\d|default\/avatar|\/default\//i.test(String(a||'')); };
        if (_isDefaultAv(_newAv) && _oldAv && !_isDefaultAv(_oldAv)) _newAv = _oldAv;
        currentUser = {
            id: String(data.id),
            nickname: _newNick || _prevNick || ('用户' + String(data.id)),
            avatar: _newAv || _oldAv,
            badgeLevel: rawLevel >= 0 ? rawLevel : 0  // 占位，后续会被 fetchBadgeLevel 覆盖
        };
        // ★ CC 层 v2：onUserFound 每 3 秒重建 currentUser → 立刻重新应用 ccUid（否则 isMine 判定失效）
        try { _ccApplyState(); } catch (e) {}
        if (!_newNick) {
            console.warn('[CM] 用户详情缺少 nickname，先用占位并后台补全:', data && data.id);
            _ccLog('nick-miss', 'id=' + ((data && data.id) || '?'));
            _scheduleSelfProfileFix();
        }
        // 缓存自己的等级（没有图标的等级不缓存）
        if (rawLevel >= 0 && rawLevel < BADGE_NAMES.length && BADGE_IMAGES[rawLevel]) {
            var lv = rawLevel;
            _badgeCache[currentUser.id] = {
                level: lv,
                name: BADGE_NAMES[lv],
                imageUrl: BADGE_BASE + BADGE_IMAGES[lv]
            };
            // 已有有效等级 → 立即同步到服务器
            syncLevelToServer();
        } else if (rawLevel < 0 || !BADGE_IMAGES[rawLevel]) {
            // 后台没有返回有效等级，从API获取（异步回调中再同步服务器）
            fetchBadgeLevel(currentUser.id);
        }
        // ★ CC 层 v2：① 一次性清理被污染的联系人缓存（"全是我头像"的存量脏数据）
        //   ② 自己的 pickcat 等级写入 Lv 芯片缓存（在线名单过滤掉自己，不写就永远没徽章）
        try { _ccPurgePollutedProfiles(); } catch(e) {}
        try {
            if (_ccState.ccUid && _ccState.pcLevel != null) _pcLevelSet(_ccState.ccUid, _ccState.pcLevel);
        } catch(e) {}
        try { chrome.runtime.sendMessage({ type: 'user_login', user: currentUser, via: IS_PICKCAT ? 'pickcat' : (IS_CODECHAT_SITE ? 'site' : 'shequ') }).catch(function(){}); } catch(e) {}
        // 登录成功后启动消息中心轮询（审批结果 / 新申请等）——只启动一次
        if (!window._cmNotifStarted) { window._cmNotifStarted = true; startNotifPolling(); }
        // 通知后台：社区页面活跃 → 在线；官网页面 → 在官网
        // ★ 2026-09-12 v2：checkLogin 每 3 秒会重跑本函数——旧实现每次无脑重发 set_status、
        // 还每 3 秒叠注册一个 visibilitychange 监听器（几分钟叠出几十个），多页面叠加上报
        // 把状态刷得到处横跳。现在：走 _reportMyStatus（同状态 60s 去重）；监听器只注册一次。
        _reportMyStatus(_ccMySurfStatus());
        injectUI();
        applyCustomTheme();
        try { _issueSessionFromPage(); } catch(e) {}   // ★ 2026-09-17：登录后用页面 cookie 换签名票据（每页一次）
        try { _updateNotifBadge(); } catch(e) {}
        // 页面重新可见时同步一次状态（移除 focusin：它冒泡触发太频繁，
        // 点任意输入框/按钮都会发一次 set_status → user_online → 全服广播，造成在线列表反复刷新）
        if (!window._cmVisHooked) {
            window._cmVisHooked = true;
            document.addEventListener('visibilitychange', function() {
                if (!document.hidden) {
                    _reportMyStatus(_ccMySurfStatus());
                    _optimisticSelfStatus(_ccMySurfStatus());
                    // ★ 2026-09-12：回到前台立刻要一份最新在线列表，减少“状态延迟/不匹配”
                    try { chrome.runtime.sendMessage({ type: 'request_online_sync' }).catch(function(){}); } catch(e) {}
                }
            });
        }
        setTimeout(checkLogin, 3000); // 缩短到3秒，加速检测到编程猫退登（原30秒延迟太高）
    }

    // ★ 2026-09-12 v2：状态上报去重 —— checkLogin 每 3 秒会重跑一次本页的登录检查，
    // 旧实现每次都重发 set_status（每个页面每 3 秒一条），多页面互相叠加触发后台重算 → 状态横跳。
    // 现在同一状态 60 秒内只上报一次；权威状态由后台按「聚焦标签页」统一推导。
    var _statusReportCache = { key: '', at: 0 };
    function _reportMyStatus(status) {
        try {
            if (!currentUser) return;
            var key = String(status) + '|' + currentUser.id;
            var now = Date.now();
            if (_statusReportCache.key === key && now - _statusReportCache.at < 60000) return;
            _statusReportCache.key = key; _statusReportCache.at = now;
            _ccLog('report', status + ' @' + (IS_CODECHAT_SITE ? 'site' : 'shequ'));
            chrome.runtime.sendMessage({ type: 'set_status', status: status, userId: currentUser.id, nickname: currentUser.nickname, avatar: currentUser.avatar }).catch(function(){});
        } catch(e) {}
    }
    // ★ 2026-09-13 浏览器端诊断日志：条目统一由 background 收集（单写者），面板里可实时查看/导出
    function _ccLog(evt, d) {
        try { chrome.runtime.sendMessage({ type: 'cc_log', s: 'tab', e: evt, d: d == null ? '' : String(d), t: Date.now() }).catch(function(){}); } catch(e2) {}
    }

    // ===== chrome.storage 持久化 =====
    /* ★★★ 2026-11-13 修「超高延迟」：历史回流时每条消息都调
       _saveDMSessions → 全量会话重建 + 写 chrome.storage，数百条消息
       就是数百次写盘（页面冻死）。改成 300ms 合成一次。 */
    var _saveDMTimer = null;
    function _saveDMSessionsNow() {
        try {
            var data = {};
            Object.keys(_dmSessions).forEach(function(uid) {
                /* ★ 2026-12-27 落盘前再过一遍硬闸门：公共消息（无 to）与归属非我的私聊永不写进私聊存储 */
                var _clean = (_dmSessions[uid].messages || []).filter(function(m) {
                    if (!_ccMsgIsDM(m)) return false;
                    if (typeof m.toMe === 'boolean' || typeof m.fromMe === 'boolean') return _ccDMIsMine(m);
                    return _ccIsLocalOptimistic(m) && !_cmLocalDeleted(m);
                });
                data[uid] = { messages: _clean.slice(-100), unread: 0, readUpTo: _dmSessions[uid].readUpTo || '' };
            });
            chrome.storage.local.set({ cm_dm_sessions: data, cm_dm_keys: Object.keys(data) }).catch(function(){});
        } catch(e) {}
    }
    function _saveDMSessions() {
        if (_saveDMTimer) return;
        _saveDMTimer = setTimeout(function () { _saveDMTimer = null; _saveDMSessionsNow(); }, 300);
    }

    function _loadDMSessions(cb) {
        try {
            chrome.storage.local.get(['cm_dm_sessions', 'cm_dm_profiles'], function(result) {
                if (result && result.cm_dm_profiles) { _dmProfiles = result.cm_dm_profiles || {}; }
                if (result && result.cm_dm_sessions) {
                    _dmSessions = result.cm_dm_sessions || {};
                    // ★ 载入即清洗：合并历史遗留的 local_ 乐观消息与服务端回显，顺手去掉重影
                    Object.keys(_dmSessions).forEach(function(uid) { try { _dedupMessages(_dmSessions[uid]); } catch(e) {} });
                }
                // ★ 2026-11-02：先拉「编程猫 uid → ccUid」别名表，把旧键搬到 ccUid（否则历史私聊整列重复）
                _ccFetchAliases(function() {
                    try { _ccRemapKeyedSessions(); } catch(e) {}
                    // ★ CC 层 v2：清理 ccUid 切换窗口期的"自己和自己聊天"脏会话（函数声明提升，可前向调用）
                    try { _ccMergeSelfSessions(); } catch(e) {}
                    /* ★★★★★ dev302【启动自愈：修复历史遗留的错位会话】
                       用户实测「之前的公共频道消息全变成私聊」—— 那是旧版本
                       把公共消息写进了某个私聊会话，已经存在 chrome.storage 里。
                       这里在载入后做一次【按服务端权威归属】的清理：
                         · 消息的 to 为空（=公共频道）却待在私聊会话里 ⇒ 归位到公共频道
                         · 消息的 to 指向「我」却待在别人的会话里 ⇒ 归位到我的会话
                       没有权威标记的历史消息不做猜测，只按 to 归位。 */
                    try { _ccFixMisplacedMessages(); } catch(e) {}
                    /* ★ 已删除：载入完成后自动跑 __ccDiag() 并 console.log。
                       原因：它会在每次开页面时把「全部会话 + 消息分布」整个对象
                       打到控制台，用户反馈日志刷屏。
                       诊断接口仍在（控制台手动执行 window.__ccDiag()），
                       但【绝不自动运行】。 */
                    if (cb) cb();
                });
            });
        } catch(e) { if (cb) cb(); }
    }

    // ===== ★ 2026-09-19：输入草稿本地保存（切会话 / 刷新 / 关闭面板都不丢，另有定时自动保存）=====
    var _cmDrafts = {};
    var _cmDraftsLoaded = false;
    function _cmDraftKey() { return _activeDMUserId ? ('dm:' + _activeDMUserId) : 'public'; }
    function _cmLoadDrafts(cb) {
        try {
            chrome.storage.local.get('cm_drafts', function(r) {
                _cmDrafts = (r && r.cm_drafts) || {};
                _cmDraftsLoaded = true;
                if (cb) cb();
            });
        } catch(e) { _cmDraftsLoaded = true; if (cb) cb(); }
    }
    function _cmSaveDraft(key, text) {
        if (!_cmDraftsLoaded) return;
        key = key || _cmDraftKey();
        if ((_cmDrafts[key] || '') === (text || '')) return;
        if (text) _cmDrafts[key] = text; else delete _cmDrafts[key];
        try {
            var keys = Object.keys(_cmDrafts);
            if (keys.length > 60) { keys.slice(0, keys.length - 60).forEach(function(k) { delete _cmDrafts[k]; }); }
            chrome.storage.local.set({ cm_drafts: _cmDrafts }).catch(function(){});
        } catch(e) {}
    }
    // 把当前输入框内容存成「当前会话」的草稿（切换会话/定时都会调）
    function _cmFlushDraft() {
        var inp = document.getElementById('cm-chat-input');
        if (!inp) return;
        _cmSaveDraft(_cmDraftKey(), inp.value);
    }
    // ★ 2026-09-21：输入框（textarea）随内容自动长高——空着 1 行，最多 6 行。
    //   用户反馈：长消息要改的时候特别难受，输入框只有一行。不是固定放大，是按字数自适应。
    // ★ 2026-09-21：输入框（textarea）随内容自动长高——空着 1 行，最多 6 行。
    //   坑：Chrome 算 scrollHeight 时会把「换行的占位文字」也算进去 → 不特判空值就会默认撑成两行（很丑）。
    /* ★ 2026-12-30：输入框从 <textarea> 升级为 contenteditable 富文本（仅社区/PICKCAT 面板）：
       选中的表情以真图 <img data-cc-emoji> 内联出现在光标处；对外仍伪装成 textarea：
       · el.value 读写 —— 序列化/反序列化为 [[qNN]] 标记文本（草稿、@提及、发送逻辑零改动）
       · el.placeholder / el.disabled —— 映射到 data-placeholder / contenteditable */
    function _ccRichSerialize(el) {
        var out = '';
        if (!el) return out;
        var nodes = el.childNodes;
        for (var i = 0; i < nodes.length; i++) {
            var n = nodes[i];
            if (n.nodeType === 3) {
                out += n.nodeValue || '';
            } else if (n.nodeType === 1) {
                var tag = n.tagName;
                if (tag === 'IMG' && n.getAttribute('data-cc-emoji')) {
                    out += '[[' + n.getAttribute('data-cc-emoji') + ']]';
                } else if (tag === 'BR') {
                    out += '\n';
                } else if (tag === 'DIV' || tag === 'P') {
                    if (out && out.charAt(out.length - 1) !== '\n') out += '\n';
                    out += _ccRichSerialize(n);
                } else {
                    out += _ccRichSerialize(n);
                }
            }
        }
        return out;
    }
    function _ccRichFocusEnd(el) {
        try {
            el.focus();
            var r = document.createRange();
            r.selectNodeContents(el);
            r.collapse(false);
            var s = window.getSelection();
            s.removeAllRanges();
            s.addRange(r);
        } catch (e) {}
    }
    function _ccRichNotify(el) {
        try { el.dispatchEvent(new Event('input', { bubbles: true })); } catch (e) {}
    }
    function _ccRichInsertText(el, txt) {
        txt = String(txt == null ? '' : txt);
        if (!txt) return;
        try {
            el.focus();
            var sel = window.getSelection();
            var range = null;
            if (sel && sel.rangeCount) {
                var r0 = sel.getRangeAt(0);
                if (el.contains(r0.commonAncestorContainer)) range = r0;
            }
            if (!range && el.__ccLastRange && el.contains(el.__ccLastRange.commonAncestorContainer)) {
                range = el.__ccLastRange;
            }
            if (!range) {
                range = document.createRange();
                range.selectNodeContents(el);
                range.collapse(false);
            } else {
                range.deleteContents();
            }
            var node = document.createTextNode(txt);
            range.insertNode(node);
            var after = document.createRange();
            after.setStart(node, node.nodeValue.length);
            after.collapse(true);
            if (sel) { sel.removeAllRanges(); sel.addRange(after); }
            _ccRichNotify(el);
        } catch (e) {}
    }
    function _ccRichSetValue(el, v) {
        var s = String(v == null ? '' : v);
        el.innerHTML = '';
        if (!s) return;
        var re = /\[\[(q\d{1,4})\]\]/g, last = 0, m;
        var frag = document.createDocumentFragment();
        while ((m = re.exec(s))) {
            if (m.index > last) frag.appendChild(document.createTextNode(s.slice(last, m.index)));
            var q = m[1];
            var img = null;
            try {
                if (window.CCShared && typeof window.CCShared.emojiUrl === 'function' && window.CCShared.emojiUrl(q)) {
                    img = document.createElement('img');
                    img.className = 'cm-input-emoji';
                    img.setAttribute('data-cc-emoji', q);
                    img.setAttribute('data-cc-emfb', window.CCShared.emojiUrl(q));
                    img.setAttribute('data-cc-imgfb', 'remove');
                    var lb = (window.CCShared.emojiLabel ? window.CCShared.emojiLabel(q) : q);
                    img.setAttribute('alt', lb);
                    img.setAttribute('title', lb);
                    img.setAttribute('contenteditable', 'false');
                    img.setAttribute('draggable', 'false');
                    img.setAttribute('width', '22');
                    img.setAttribute('height', '22');
                }
            } catch (eI) { img = null; }
            if (img) frag.appendChild(img); else frag.appendChild(document.createTextNode(m[0]));
            last = m.index + m[0].length;
        }
        if (last < s.length) frag.appendChild(document.createTextNode(s.slice(last)));
        el.appendChild(frag);
        try { if (window.CCShared && typeof window.CCShared.emojiHydrate === 'function') window.CCShared.emojiHydrate(el); } catch (eH) {}
    }
    function _ccInitRichInput(el) {
        if (!el || el.getAttribute('data-cc-rich') !== '1' || el.__ccRichReady) return;
        el.__ccRichReady = true;
        try {
            Object.defineProperty(el, 'value', {
                configurable: true,
                get: function () { return _ccRichSerialize(el); },
                set: function (v) { _ccRichSetValue(el, v); }
            });
            Object.defineProperty(el, 'placeholder', {
                configurable: true,
                get: function () { return el.getAttribute('data-placeholder') || ''; },
                set: function (v) { el.setAttribute('data-placeholder', String(v == null ? '' : v)); }
            });
            Object.defineProperty(el, 'disabled', {
                configurable: true,
                get: function () { return el.getAttribute('contenteditable') === 'false'; },
                set: function (v) {
                    el.setAttribute('contenteditable', v ? 'false' : 'true');
                    if (v) el.classList.add('cm-input-disabled'); else el.classList.remove('cm-input-disabled');
                }
            });
        } catch (e) {}
        /* 记住输入框里最后的光标位置：点表情按钮时焦点会挪走，选中表情要插回原光标处 */
        try {
            document.addEventListener('selectionchange', function () {
                var sel = window.getSelection();
                if (!sel || !sel.rangeCount) return;
                var r = sel.getRangeAt(0);
                if (el.contains(r.commonAncestorContainer)) el.__ccLastRange = r.cloneRange();
            });
        } catch (eSC) {}
        /* 清空后浏览器常残留 <br>/<div>，会让 :empty 占位失效 —— 统一清干净 */
        el.addEventListener('input', function () {
            try {
                if (!_ccRichSerialize(el) && el.innerHTML !== '') {
                    el.innerHTML = '';
                    _ccRichFocusEnd(el);
                }
            } catch (e0) {}
        });
        /* 粘贴：只收纯文本，避免把页面富文本样式带进输入框（图片粘贴由输入区捕获处理） */
        el.addEventListener('paste', function (e) {
            if (e.defaultPrevented) return;
            var cb = e.clipboardData || window.clipboardData;
            if (!cb) return;
            var txt = '';
            try { txt = cb.getData('text/plain') || ''; } catch (e1) {}
            e.preventDefault();
            if (txt) _ccRichInsertText(el, txt);
        });
    }
    function _cmGrowInput() {
        try {
            var el = document.getElementById('cm-chat-input');
            if (!el) return;
            if (el.getAttribute && el.getAttribute('data-cc-rich') === '1') {
                var has = _ccRichSerialize(el).length > 0;
                if (!has) {
                    el.style.height = '';
                    el.style.overflowY = 'hidden';
                    return;
                }
                el.style.height = 'auto';
                var hr = Math.min(el.scrollHeight, 132);
                el.style.height = hr + 'px';
                el.style.overflowY = (el.scrollHeight > 132) ? 'auto' : 'hidden';
                return;
            }
            if (el.tagName !== 'TEXTAREA') return;
            if (!el.value) {
                el.style.height = '';
                el.style.overflowY = 'hidden';
                return;
            }
            el.style.height = 'auto';
            var h = Math.min(el.scrollHeight, 132);
            el.style.height = h + 'px';
            el.style.overflowY = (el.scrollHeight > 132) ? 'auto' : 'hidden';
        } catch(e) {}
    }
    window._cmGrowInput = _cmGrowInput;
    function _cmRestoreDraft() {
        var inp = document.getElementById('cm-chat-input');
        if (!inp) return;
        if (!_cmDraftsLoaded) { _cmLoadDrafts(function() { _cmRestoreDraft(); }); return; }
        inp.value = _cmDrafts[_cmDraftKey()] || '';
        _cmGrowInput();
    }

    // ===== ★ 2026-09-19：私聊「置顶 / 免打扰」（存右侧面板与 background 通知共用）=====
    var _dmPrefs = {};
    var _dmPrefsLoaded = false;
    function _cmLoadDmPrefs(cb) {
        try {
            chrome.storage.local.get('cm_dm_prefs', function(r) {
                _dmPrefs = (r && r.cm_dm_prefs) || {};
                _dmPrefsLoaded = true;
                if (cb) cb();
            });
        } catch(e) { _dmPrefsLoaded = true; if (cb) cb(); }
    }
    // ★ 2026-09-19：读-改-写合并保存。直接覆盖写会把别的页面（K4 侧）刚存的改动抹掉 → 置顶/免打扰莫名消失。
    function _cmSaveDmPrefs() {
        try {
            chrome.storage.local.get('cm_dm_prefs', function(r) {
                var cur = (r && r.cm_dm_prefs) || {};
                Object.keys(_dmPrefs).forEach(function(k) {
                    cur[k] = Object.assign({}, cur[k] || {}, _dmPrefs[k] || {});
                });
                _dmPrefs = cur;
                try { chrome.storage.local.set({ cm_dm_prefs: cur }); } catch(e) {}
                try { _ccLog('dmp', 'saved keys=' + Object.keys(cur).length); } catch(e) {}
            });
        } catch(e) {}
    }
    // ★ 2026-09-21：别的页面（K4 / 另一个社区页）改了免打扰/置顶 → 本页立刻同步。
    //   以前各自只读一次快照，谁改的对方都看不见 → 「点了免打扰没用」。
    try {
        chrome.storage.onChanged.addListener(function(changes, area) {
            if (area !== 'local' || !changes.cm_dm_prefs) return;
            _dmPrefs = changes.cm_dm_prefs.newValue || {};
            try { window._cmLastListSig = ''; fetchOnlineUsers(); } catch(e) {}
        });
    } catch(e) {}
    function _dmPref(uid) { return _dmPrefs[String(uid)] || {}; }
    function _dmIsPinned(uid) { return !!_dmPref(uid).pin; }
    function _dmIsMuted(uid) { return !!_dmPref(uid).mute; }
    function _dmTogglePref(uid, key) {
        uid = String(uid);
        var p = _dmPrefs[uid] || (_dmPrefs[uid] = {});
        p[key] = !p[key];
        _cmSaveDmPrefs();
        return !!p[key];
    }

    // ===== ★ 2026-09-19：全局消息搜索（公共 + 本地私聊 + 服务器）=====
    var _cmSearchOpen = false;
    /* 安全修复（低危）：卡片/邀请链接的 href 只放行 http(s) 与相对地址（见 CCShared.safeHref） */
    function _ccSafeHref(u) { try { return window.CCShared.safeHref(u); } catch (e) { return ''; } }
    function _cmEscape(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function(c) { return ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]; }); }
    // ★ 2026-10-31（XSS 修复）：图片/头像 URL 消毒（CCShared 优先，本地兜底同款）
    var _cmSafeImg = (window.CCShared && typeof window.CCShared.safeImg === 'function') ? window.CCShared.safeImg : function (u) {
        if (u == null) return '';
        var s = String(u).trim();
        if (!s) return '';
        if (!/^(https?:\/\/|data:image\/|\/)/i.test(s)) return '';
        if (/["'<>\\`\r\n]/.test(s)) return '';
        return s;
    };

    function _cmFmtTime(t) {
        if (!t) return '';
        var d = new Date(t);
        var p = function(n) { return (n < 10 ? '0' : '') + n; };
        return (d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
    }
    function _cmKindLabel(kind) {
        return ({ public: '公共频道', dm: '社区私聊', k4: '协作聊天', k4dm: '协作私聊' })[kind] || kind;
    }
    function _cmOpenSearch() {
        var ov = document.getElementById('cm-search-overlay');
        if (!ov) return;
        _cmSearchOpen = true;
        ov.style.display = 'flex';
        var inp = document.getElementById('cm-search-input');
        if (inp) { inp.value = ''; setTimeout(function() { try { inp.focus(); } catch(e) {} }, 30); }
        var box = document.getElementById('cm-search-results');
        if (box) box.innerHTML = '<div class="cm-search-empty">输入关键词后回车</div>';
    }
    function _cmCloseSearch() {
        _cmSearchOpen = false;
        var ov = document.getElementById('cm-search-overlay');
        if (ov) ov.style.display = 'none';
    }
    function _cmJumpToMessage(msgId) {
        if (!msgId) return false;
        var box = document.getElementById('cm-chat-messages');
        var el = box && box.querySelector('[data-mid="' + String(msgId).replace(/"/g, '') + '"]');
        if (!el) return false;
        try { el.scrollIntoView({ block: 'center', behavior: 'smooth' }); el.classList.add('cm-quote-flash'); setTimeout(function() { el.classList.remove('cm-quote-flash'); }, 1600); } catch(e) {}
        return true;
    }
    // ★ 2026-09-19：跳到搜索结果（社区私聊 / 公共频道）。消息列表是异步加载的，
    // 一次跳不到就重试几次——不然「点了没反应」。
    function _cmGotoSearchTarget(p) {
        if (!p || !p.msgId) return;
        if (p.kind === 'dm' && p.uid) {
            var info = _getDMContactInfo(p.uid);
            if (activeDMUserId() !== String(p.uid)) {
                openDMPanel({ id: String(p.uid), nickname: (p.nickname || info.nickname || ''), avatar: (p.avatar || info.avatar || '') });
            }
        } else {
            if (_activeDMUserId) closeDMPanel();
            var tb = document.querySelector('#cm-tab-bar .cm-tab[data-tab="chat"]');
            if (tb) tb.click();
        }
        var tries = 0;
        (function attempt() {
            tries++;
            if (_cmJumpToMessage(p.msgId)) return;
            if (tries < 6) setTimeout(attempt, 400);
        })();
    }

    function _cmRunSearch() {
        var inp = document.getElementById('cm-search-input');
        var box = document.getElementById('cm-search-results');
        if (!inp || !box) return;
        var q = (inp.value || '').trim();
        if (!q) return;
        var ql = q.toLowerCase();
        var local = [];
        Object.keys(_dmSessions).forEach(function(uid) {
            (_dmSessions[uid].messages || []).forEach(function(m) {
                if (!m || m.deleted) return;
                if (String(m.text || '').toLowerCase().indexOf(ql) < 0) return;
                var info = _getDMContactInfo(uid);
                local.push({ kind: 'dm', id: m.id, text: m.text, senderId: String(m.senderId || ''), senderName: m.senderName || info.nickname || '', time: m.time || 0, withId: uid, _local: true });
            });
        });
        box.innerHTML = '<div class="cm-search-empty">搜索中…</div>';
        _cmCloseSearch(); // 关掉旧列表前先标记
        var ov = document.getElementById('cm-search-overlay'); if (ov) ov.style.display = 'flex';
        try {
            chrome.runtime.sendMessage({ type: 'search_messages', q: q, scope: 'all', limit: 40 }, function(resp) {
                var all = local.concat((resp && resp.results) || []);
                // 去重（同 id）
                var seen = {};
                all = all.filter(function(r) { var k = r.kind + ':' + (r.id || r.time + ':' + r.text); if (seen[k]) return false; seen[k] = 1; return true; });
                all.sort(function(a, b) { return (b.time || 0) - (a.time || 0); });
                if (!all.length) { box.innerHTML = '<div class="cm-search-empty">没有找到「' + _cmEscape(q) + '」</div>'; return; }
                box.innerHTML = all.slice(0, 60).map(function(r, i) {
                    return '<div class="cm-search-item" data-i="' + i + '">' +
                        '<div class="cm-search-row1"><span class="cm-search-kind">' + _cmKindLabel(r.kind) + '</span>' +
                        '<span class="cm-search-who">' + _cmEscape(r.senderName || r.senderId || '') + '</span>' +
                        '<span class="cm-search-time">' + _cmFmtTime(r.time) + '</span></div>' +
                        '<div class="cm-search-text">' + _cmEscape(r.text || '') + '</div></div>';
                }).join('');
                window._cmSearchResults = all;
            });
        } catch (e) {
            box.innerHTML = local.length ? '' : '<div class="cm-search-empty">搜索失败</div>';
        }
    }
    function _cmOpenSearchResult(r) {
        if (!r) return;
        if (r.kind === 'k4' || r.kind === 'k4dm') {
            showToast('这是协作消息，请到 Kitten4 协作面板里搜索（在那边点结果会直接跳过去）');
            return;
        }
        _cmCloseSearch();
        var onShequ = false;
        try { onShequ = (location.hostname === 'shequ.codemao.cn'); } catch(e) {}
        if (!onShequ) {
            // 不在社区页（例如官网标签）→ 交给 background 打开/聚焦社区页，再滚到那条消息
            try {
                chrome.runtime.sendMessage({ type: 'open_search_target', payload: { kind: r.kind, msgId: r.id, uid: r.withId || '', nickname: '' } }, function(resp) {
                    if (!resp || !resp.success) showToast((resp && resp.msg) || '打开社区页面失败');
                });
            } catch(e) { showToast('打开失败'); }
            return;
        }
        _cmGotoSearchTarget({ kind: r.kind, msgId: r.id, uid: r.withId || '', nickname: '' });
    }
    function activeDMUserId() { return _activeDMUserId ? String(_activeDMUserId) : ''; }

    // ===== 注入UI =====
    /* ══════════════════════════════════════════════════════════════════
     * ★ dev311【面板附加能力】：
     *   ① 缩放把手（左上角，iPhone 分屏式拖动改宽高）
     *   ② 关闭按钮【事件委托】兜底 —— onclick 绑定会因面板重建/liquid-glass
     *      重挂而丢失，委托绑在 document 上永不失效
     *   ③ 窗口位置记忆（配合聊天按钮拖动）
     * ══════════════════════════════════════════════════════════════════ */
    function _ccBindPanelExtras() {
        if (!chatContainer) return;
        /* ★ 2026-12-19：常驻「重新打开引导」入口 —— 关掉未完成引导页后仍可随时找回 */
        /* ★ 2026-12-19：移除左上角常驻「重新打开引导」按钮（用户嫌多余）。
           引导入口保留在「关于」区，未完成引导时面板遮罩仍有明确入口。 */
        var obBtn = document.getElementById('cm-ob-reopen');
        if (obBtn && obBtn.remove) obBtn.remove();
        /* 面板就绪时同步一次未完成引导遮罩 */
        try { _ccObGateSync(chatContainer); } catch (eOb) {}
        /* ① macOS 式隐形缩放边缘（右边缘热区，向左拖加宽/上下拖改高） */
        var h = document.getElementById('cm-resize-edge');
        if (h && !h._ccBound) {
            h._ccBound = true;
            h.addEventListener('pointerdown', function (e) {
                e.preventDefault(); e.stopPropagation();
                var sx = e.clientX, sy = e.clientY;
                var w0 = chatContainer.offsetWidth || 340;
                var h0 = chatContainer.offsetHeight || 520;
                /* ★★★★★ dev320（最终模型，不再改）：
                   面板底边【永远焊死】在按钮上方（贴按钮），
                   抓右边缘上下拖 = 【顶边跟手】：
                     向上拖 → 顶边上移，面板变高；
                     向下拖 → 顶边下移，面板变矮；
                   底边纹丝不动 ⇒ 与按钮的距离恒定。
                   实现：top = 跟随鼠标（dy 直接加到旧 top 上），
                   height = 原底边 - 新 top（由几何关系自动算出），
                   底边 = top + height = 恒定。 */
                var _top0 = chatContainer.getBoundingClientRect().top;
                var _left0 = chatContainer.getBoundingClientRect().left;
                var _bottom0 = chatContainer.getBoundingClientRect().bottom;
                chatContainer._ccUserResized = Date.now();
                try { chatContainer.style.transition = 'none'; } catch (eT0) {}
                h._ccActive = true;
                try { h.setPointerCapture(e.pointerId); } catch (ePC) {}
                function mv(ev) {
                    var nw = Math.max(280, Math.min(720, w0 + (ev.clientX - sx)));
                    /* 顶边跟手：新 top = 旧 top + 鼠标纵向位移 */
                    var nt = _top0 + (ev.clientY - sy);
                    /* 底边焊死：高度 = 原底边 - 新 top（top 下移 ⇒ 高度变矮） */
                    var nh = _bottom0 - nt;
                    if (nh < 360) { nh = 360; nt = _bottom0 - 360; }      /* 最矮 360，再往下拖顶边也不越过底边 */
                    var maxTop = 8;
                    if (nt < maxTop) { nt = maxTop; nh = _bottom0 - maxTop; }  /* 顶边不出屏 */
                    chatContainer.style.width = nw + 'px';
                    chatContainer.style.height = nh + 'px';
                    try {
                        chatContainer.style.top = nt + 'px';
                        chatContainer.style.left = _left0 + 'px';
                        chatContainer.style.right = 'auto';
                        chatContainer.style.bottom = 'auto';
                    } catch (eP) {}
                }
                function up(ev) {
                    document.removeEventListener('pointermove', mv);
                    document.removeEventListener('pointerup', up);
                    document.removeEventListener('pointercancel', up);
                    h._ccActive = false;
                    try { h.releasePointerCapture(ev.pointerId); } catch (eR) {}
                    chatContainer._ccUserResized = Date.now();
                    setTimeout(function () {
                        try { chatContainer.style.transition = ''; } catch (eT1) {}
                    }, 60);
                    var _w = chatContainer.offsetWidth, _h = chatContainer.offsetHeight;
                    /* 底边焊死校验：松手时若面板底边与按钮有偏移（窗口 resize 等），立刻吸附回按钮上方 */
                    try { _ccPlacePanelNearToggle(); } catch (ePL) {}
                    try {
                        localStorage.setItem('cc_panel_size', JSON.stringify({ w: _w, h: _h }));
                        chrome.storage.local.set({ cm_win_size: { w: _w, h: _h, lock: false } }, function () {});
                    } catch (e) {}
                }
                document.addEventListener('pointermove', mv);
                document.addEventListener('pointerup', up);
                document.addEventListener('pointercancel', up);
            });
        }
        /* ② 关闭按钮委托兜底：onclick 若失效，这里仍能关 */
        if (!window._ccCloseDeleg) {
            window._ccCloseDeleg = true;
            document.addEventListener('click', function (e) {
                var t = e.target;
                if (!t || !t.closest) return;
                if (t.closest('#cm-chat-close')) {
                    try {
                        chatVisible = false;
                        _cmClosing = false;
                        if (chatContainer) chatContainer.style.display = 'none';
                        _activeDMUserId = null;
                        _renderMainChat();
                        var _m = document.getElementById('cm-chat-messages');
                        if (_m) _forceScrollBottom(_m);
                    } catch (eC) {}
                    return;
                }
            }, true);
        }
        /* ③ 恢复记忆的窗口大小 */
        try {
            var sz = JSON.parse(localStorage.getItem('cc_panel_size') || 'null');
            if (sz && sz.w >= 280 && sz.h >= 360) {
                chatContainer.style.width = sz.w + 'px';
                chatContainer.style.height = sz.h + 'px';
            }
        } catch (e) {}
        /* ④ 面板位置不再独立记忆 —— 永远从【按钮位置】推导（见 _ccPlacePanelNearToggle）。
           旧逻辑保存/恢复面板 left/top ⇒ 按钮移走后面板留在原地（不跟）
           / 按钮移到屏幕顶 ⇒ 面板按旧 top 直接显示到屏幕外。 */
    }
    /* ★★★★★ dev320【面板位置 = 按钮位置 + 自适应】：
       · 水平：面板与按钮左对齐，右溢出自动收回
       · 垂直：优先【按钮上方】，底边与按钮顶保持 16px 间距；
         上方放不下（按钮在屏幕顶部）自动切到【按钮下方】
       · 高度永远 ≤ 可用空间 ⇒ 任何按钮位置都不会跑到屏幕外
       每次打开面板 + 拖动按钮 + 边缘缩放松手时都调用。 */
    var CC_PANEL_GAP = 16;   /* 面板底边与按钮顶边的间距（px） */
    function _ccPlacePanelNearToggle() {
        if (!chatContainer) return;
        /* ★ 2026-12-11：交给 cc-panel-shared.js 的单一实现。
           之前这里和 kitten4-collab.js 各写一份，算法还不同
           （左对齐 / 上方 / 16px  vs  左侧 / 底部对齐 / 10px），
           同一操作在两端表现永远对不上。现在实现只有一处。 */
        if (window.CCPanel) {
            window.CCPanel.placeNearToggle(chatContainer);
            return;
        }
        try {
            var tg = document.getElementById('cm-chat-toggle');
            if (!tg) return;
            var br = tg.getBoundingClientRect();
            var pw = chatContainer.offsetWidth || 360;
            var ph = chatContainer.offsetHeight || 480;
            /* 水平：与按钮左对齐，右侧溢出收回 */
            var left = br.left;
            if (left + pw > window.innerWidth - 12) left = window.innerWidth - pw - 12;
            if (left < 8) left = 8;
            /* 垂直：优先按钮上方（底边 = 按钮顶 - 16），放不下 → 按钮下方 */
            var spaceAbove = br.top - CC_PANEL_GAP;
            var spaceBelow = window.innerHeight - br.bottom - CC_PANEL_GAP;
            var top;
            if (spaceAbove >= Math.min(ph, 360)) {
                /* 上方放得下：面板底边 = 按钮顶 - 16（保证有间距） */
                top = br.top - ph - CC_PANEL_GAP;
                if (top < 8) top = 8;
            } else if (spaceBelow >= Math.min(ph, 360)) {
                top = br.bottom + CC_PANEL_GAP;
            } else {
                /* 两边都不够：贴边放，高度压缩到可用空间 */
                top = 8;
                var avail = window.innerHeight - 24;
                if (ph > avail) {
                    chatContainer.style.height = avail + 'px';
                }
            }
            chatContainer.style.left = left + 'px';
            chatContainer.style.top = top + 'px';
            chatContainer.style.right = 'auto';
            chatContainer.style.bottom = 'auto';
        } catch (e) {}
    }
    /* ★ dev311【聊天按钮右键/长按拖动】：按钮跟随鼠标移动，
       位置持久化；面板随按钮位置联动打开。左键单击仍是开/关面板。 */
    function _ccBindToggleDrag(toggle) {
        if (!toggle || toggle._ccDragBound) return;
        toggle._ccDragBound = true;
        var _dragging = false;   // 正在拖动
        var _armed = false;      // 已进入拖动模式
        var _startXY = null;
        var _btn = 0;
        /* 右键：屏蔽系统菜单/浏览器手势。
           ★ dev314：必须挂在【document 捕获】—— 拖动移出按钮后，
           contextmenu 在 document 上触发，Edge 的手势从这里来。 */
        document.addEventListener('contextmenu', function (e) {
            try {
                if (e.target && e.target.closest && e.target.closest('#cm-chat-toggle')) {
                    e.preventDefault();
                    e.stopPropagation();
                    return false;
                }
                if (_dragging || _armed) { e.preventDefault(); return false; }
            } catch (eC) {}
        }, true);
        toggle.addEventListener('pointerdown', function (e) {
            /* ★ dev315【只留左键按住拖】（iOS 长按图标移动同款）：
               右键会触发 Edge 浏览器手势，彻底不用。
               左键短按 = 开关面板；按住后移动 = 拖动。 */
            if (e.button !== 0) return;
            _btn = e.button;
            _startXY = { x: e.clientX, y: e.clientY };
            _armed = false;
            _dragging = false;
            try { toggle.setPointerCapture(e.pointerId); } catch (ePC) {}
            setTimeout(function () {
                if (_startXY && !_dragging) { _armed = true; }
            }, 300);
            function mv(ev) {
                if (!_armed || !_startXY) return;
                var dx = ev.clientX - _startXY.x, dy = ev.clientY - _startXY.y;
                if (!_dragging) {
                    /* 移动超过 4px 才算真拖动（避免手抖误触） */
                    if (Math.abs(dx) + Math.abs(dy) < 4) return;
                    _dragging = true;
                    /* 首次：把 bottom 定位换算成 top 定位 */
                    if (toggle._ccPosReady !== true) {
                        var r = toggle.getBoundingClientRect();
                        toggle.style.left = r.left + 'px';
                        toggle.style.top = r.top + 'px';
                        toggle.style.right = 'auto';
                        toggle.style.bottom = 'auto';
                        toggle._ccPosReady = true;
                    }
                    try { toggle.style.transition = 'none'; } catch (eT) {}
                    /* ★★★★★ dev316 修「面板跟着按钮像滚木」：
                       面板 CSS 有 transition: all .5s cubic-bezier(弹性)，
                       拖动时每次 left/top 变化都要 500ms 才追上
                       ⇒ 面板永远滞后于按钮、来回晃 = 滚木。
                       拖动期间把面板的 transition 关掉 ⇒ 1:1 跟手；
                       松手后恢复，开关面板动画照常。 */
                    try {
                        var _wp = document.getElementById('cm-chat-window');
                        if (_wp) { _wp.style.transition = 'none'; _wp._ccTransitionFrozen = true; }
                    } catch (eTP) {}
                }
                var nl = Math.max(0, Math.min(window.innerWidth - 60, toggle.offsetLeft + dx));
                var nt = Math.max(0, Math.min(window.innerHeight - 60, toggle.offsetTop + dy));
                toggle.style.left = nl + 'px';
                toggle.style.top = nt + 'px';
                /* ★★★ dev317：面板跟随 = 从按钮新位置【重新推导】（不是平移旧位置）。
                   这样面板永远贴近按钮、永不溢出屏幕 —— 按钮拖到最顶，
                   面板自动切到按钮下方；拖到最右，面板自动左移。 */
                try {
                    var w = document.getElementById('cm-chat-window');
                    if (w && w.classList.contains('cm-open')) _ccPlacePanelNearToggle();
                } catch (eW) {}
                _startXY = { x: ev.clientX, y: ev.clientY };
            }
            function up(ev) {
                document.removeEventListener('pointermove', mv);
                document.removeEventListener('pointerup', up);
                document.removeEventListener('pointercancel', up);
                try { toggle.releasePointerCapture(ev.pointerId); } catch (eR) {}
                try { toggle.style.transition = ''; } catch (eT2) {}
                /* ★ dev316：松手恢复面板 transition（下一帧再恢复，避免松手瞬间跳动） */
                try {
                    var _wp2 = document.getElementById('cm-chat-window');
                    if (_wp2 && _wp2._ccTransitionFrozen) {
                        setTimeout(function () {
                            try { _wp2.style.transition = ''; } catch (eR2) {}
                            _wp2._ccTransitionFrozen = false;
                        }, 60);
                    }
                } catch (eW3) {}
                if (_dragging) {
                    var _np = { left: toggle.offsetLeft, top: toggle.offsetTop };
                    try { localStorage.setItem('cc_toggle_pos', JSON.stringify(_np)); } catch (e) {}
                    /* ★★★ dev323 修「不同端按钮位置/窗口大小不同步」：
                       旧代码只写 localStorage —— 它按源隔离，shequ 页拖的
                       位置 pickcat 页/官网根本读不到。chrome.storage.local
                       才是跨站公共通道：写这里 ⇒ 其它站的 storage.onChanged
                       监听器（见下方 dev310 块）立刻收到并应用同一坐标。 */
                    try { chrome.storage.local.set({ cc_toggle_pos: _np }); } catch (eCS) {}
                    /* ★ dev317：面板位置不再独立保存 —— 它永远从按钮位置推导。
                       旧代码把面板 left/top 存进 cc_panel_pos ⇒ 按钮挪走后
                       面板留在原地；按钮拖到屏幕顶 ⇒ 面板按旧 top 跑到屏幕外。 */
                    try { localStorage.removeItem('cc_panel_pos'); } catch (e2) {}
                    /* 吞掉这次 click（右键不会触发 click，左键长按拖动会） */
                    toggle._ccSuppressClick = true;
                    setTimeout(function () { toggle._ccSuppressClick = false; }, 300);
                }
                _dragging = false; _armed = false; _startXY = null;
            }
            document.addEventListener('pointermove', mv);
            document.addEventListener('pointerup', up);
            document.addEventListener('pointercancel', up);
        });
        /* 拖动结束后吞掉这次 click，避免拖一下把面板打开 */
        toggle.addEventListener('click', function (e) {
            if (toggle._ccSuppressClick) { e.stopImmediatePropagation(); e.preventDefault(); }
        }, true);
        /* 恢复上次保存的按钮位置 */
        try {
            var p = JSON.parse(localStorage.getItem('cc_toggle_pos') || 'null');
            if (p && typeof p.left === 'number') {
                toggle.style.left = Math.max(0, Math.min(window.innerWidth - 60, p.left)) + 'px';
                toggle.style.top = Math.max(0, Math.min(window.innerHeight - 60, p.top)) + 'px';
                toggle.style.right = 'auto';
                toggle.style.bottom = 'auto';
                toggle._ccPosReady = true;
            }
        } catch (e) {}
        /* ★★★ dev323 修「不同端按钮位置不同步」：
           localStorage 按源隔离 —— 首次打开另一个站时它为空，
           按钮回落到 CSS 默认左下角，跟别的站拖的位置对不上。
           chrome.storage.local 是跨站公共通道：这里补读一次权威坐标，
           有就用它覆盖（localStorage 为空或坐标不同都对齐到同一位置）。 */
        try {
            chrome.storage.local.get(['cc_toggle_pos'], function (r) {
                try {
                    var _cp = r && r.cc_toggle_pos;
                    if (_cp && typeof _cp.left === 'number') {
                        var _tg = document.getElementById('cm-chat-toggle');
                        if (!_tg) return;
                        _tg.style.left = Math.max(0, Math.min(window.innerWidth - 60, _cp.left)) + 'px';
                        _tg.style.top = Math.max(0, Math.min(window.innerHeight - 60, _cp.top)) + 'px';
                        _tg.style.right = 'auto';
                        _tg.style.bottom = 'auto';
                        _tg._ccPosReady = true;
                        try { localStorage.setItem('cc_toggle_pos', JSON.stringify(_cp)); } catch (eLS) {}
                    }
                } catch (eCR) {}
            });
        } catch (eCG) {}
    }

    /* ★ dev310：设置页改了聊天按钮 X/Y 坐标 ⇒ 通过 storage.onChanged 立即应用到本页。
       （设置页与 content.js 不在同一上下文，storage 是双方都能写的公共通道） */
    try {
        chrome.storage.onChanged.addListener(function (changes, area) {
            if (area !== 'local' || !changes || !changes.cc_toggle_pos) return;
            var _p = changes.cc_toggle_pos.newValue;
            var _tg = document.getElementById('cm-chat-toggle');
            if (!_tg) return;
            if (!_p || typeof _p.left !== 'number') {
                _tg.style.left = ''; _tg.style.top = '';
                _tg.style.right = ''; _tg.style.bottom = '';
                _tg._ccPosReady = false;
                try { localStorage.removeItem('cc_toggle_pos'); } catch (eR) {}
                return;
            }
            _tg.style.left = Math.max(0, Math.min(window.innerWidth - 60, _p.left)) + 'px';
            _tg.style.top = Math.max(0, Math.min(window.innerHeight - 60, _p.top)) + 'px';
            _tg.style.right = 'auto';
            _tg.style.bottom = 'auto';
            _tg._ccPosReady = true;
            try { localStorage.setItem('cc_toggle_pos', JSON.stringify(_p)); } catch (eS) {}
        });
    } catch (eTP0) {}
    /* ★★★ 2026-11-29【授权闸门 · content 侧】
       未授权时【完全不注入任何 UI】——不留一个点了没反应的悬浮按钮。
       授权状态由 background 通过 runtime.sendMessage 查询（走 chrome.storage，页面脚本拿不到）。
       缓存 3 秒，避免每次重渲染都问一次。 */
    var _ccConsentCache = { at: 0, ok: false };
    function _ccCheckConsent(cb) {
        var now = Date.now();
        if (now - _ccConsentCache.at < 3000) { try { cb(_ccConsentCache.ok); } catch (e) {} return; }
        try {
            chrome.runtime.sendMessage({ type: 'cc_consent_state' }, function (r) {
                var ok = !!(r && r.granted);
                _ccConsentCache = { at: Date.now(), ok: ok };
                try { cb(ok); } catch (e) {}
            });
        } catch (e) { try { cb(false); } catch (e2) {} }
    }

    /* ══════════════════════════════════════════════════════════════════
     * 未完成引导的面板内遮罩（apple-design / onboarding.md）
     *   · onboarding.md › Best practices：「make sure it's easy for
     *     people to find if they want to view it later」→ 主按钮常驻可重开引导页
     *   · liquid-glass.md：玻璃只在遮罩这一功能层，内容层不用
     *   · modality.md › Best practices：「Always give people an obvious
     *     way to dismiss / an obvious task」→ 一个明确主操作 + 说明
     *   · accessibility.md：正文 ≥13px、对比 ≥4.5:1、点击区 ≥28px、
     *     尊重 prefers-reduced-motion，信息不只靠颜色（有图标+文字）
     *   遮罩是 #cm-chat-window 的后代（position:absolute），不盖整个页面。
     * ══════════════════════════════════════════════════════════════════ */
    /* ★ 2026-12-19：会话就绪广播的处理 —— 引导页（扩展内）完成授权/登录后，
       background 会给所有社区页发这条消息，页面自己重新拉登录态 + 重建面板。
       用户不用再手动刷新页面。 */
    try {
        chrome.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
            if (!msg) return;
            if (msg.type === 'cc_session_ready') {
                try {
                    /* 1) 授权缓存失效，重新判定（否则未授权时不注入 UI） */
                    _ccConsentCache = { at: 0, ok: false };
                    /* 2) 清掉旧的「未完成引导」遮罩，重新探测 */
                    try { _ccObGateUnmount(document.getElementById('cm-chat-window')); } catch (eG) {}
                    /* 3) 重新登录 + 重建面板 */
                    try { checkLogin(); } catch (eL) {}
                    try { injectUI(); } catch (eI) {}
                    try { applyCustomTheme(); } catch (eT) {}
                } catch (e) {}
                try { sendResponse({ ok: true }); } catch (e2) {}
            }
        });
    } catch (eMsg) {}

    /* ★ 2026-12-19：我的头像取值 —— PICKCAT 页面上 currentUser.avatar 常为空
       （PICKCAT 身份的头像在 pc.avatar / pc_identity.avatar 里），
       导致 PICKCAT 发出的消息 senderAvatar 为空 → 气泡旁显示默认占位（用户投诉头像不显示）。
       这里按「社区头像 → PICKCAT 头像」的顺序取第一个非空的。 */
    var _ccMyAvatarCache = { at: 0, url: '' };
    function _ccMyAvatar() {
        try {
            if (currentUser && currentUser.avatar) return String(currentUser.avatar);
            if (currentUser && currentUser.pc && currentUser.pc.avatar) return String(currentUser.pc.avatar);
        } catch (e0) {}
        /* 兜底：读本地缓存的 PICKCAT 身份头像 */
        try {
            if (Date.now() - _ccMyAvatarCache.at < 3000 && _ccMyAvatarCache.url) return _ccMyAvatarCache.url;
        } catch (e1) {}
        try {
            chrome.storage.local.get(['pc_identity'], function (r) {
                var pi = r && r.pc_identity;
                var av = (pi && (pi.avatar || (pi.identity && pi.identity.avatar))) || '';
                _ccMyAvatarCache = { at: Date.now(), url: String(av || '') };
            });
        } catch (e2) {}
        try { if (_ccMyAvatarCache.url) return _ccMyAvatarCache.url; } catch (e3) {}
        return '';
    }
    /* 同步版本（发送时用）：先看内存里的 PICKCAT 身份，再看缓存 */
    function _ccMyAvatarNow() {
        try {
            if (currentUser && currentUser.avatar) return String(currentUser.avatar);
            if (currentUser && currentUser.pc && currentUser.pc.avatar) return String(currentUser.pc.avatar);
        } catch (e0) {}
        try {
            var _pi = window._ccPcIdentityCache;
            if (_pi && _pi.avatar) return String(_pi.avatar);
            if (_pi && _pi.identity && _pi.identity.avatar) return String(_pi.identity.avatar);
        } catch (e1) {}
        try { if (_ccMyAvatarCache.url) return _ccMyAvatarCache.url; } catch (e2) {}
        return '';
    }
    /* ★ 2026-12-26 用户实测「发积木失败：_ccMyAvatarNow is not defined」。
       根因：本函数定义在 L80 这个 IIFE 里，而「我的积木」面板（L12862 的另一个 IIFE）
       调它取头像时跨了作用域，词法上根本看不见 → 抛 ReferenceError，整条发送中断。
       挂到 window 上供其它 IIFE 取用；调用点还要用 typeof 保护，
       防止旧缓存里残留的代码路径继续踩同一个坑。 */
    try { window._ccMyAvatarNow = _ccMyAvatarNow; } catch (eAv) {}

    var _ccObGateId = 'cc-onboard-gate';
    function _ccObGateCss() {
        /* ★ 2026-12-19：改成浅色 2FA 风格 —— 与 twofa-ui.js 令牌一致：
           浅灰蓝玻璃底(#f8f9fb/.82) + 白卡片 + 苹果蓝主色(#0071e3)。
           accessibility.md：正文 #6b7480 on #fff ≈ 4.8:1、标题 #111418 ≈ 18:1（≥4.5:1）；
           控件 46px；reduced-motion 关动画；图标 + 文字双载体。 */
        return '#' + _ccObGateId + '{position:absolute!important;inset:0!important;' +
            'display:flex!important;align-items:center!important;justify-content:center!important;' +
            'z-index:2147483001!important;background:rgba(248,249,251,.82)!important;-webkit-backdrop-filter:blur(22px) saturate(180%)!important;' +
            'backdrop-filter:blur(22px) saturate(180%)!important;padding:18px!important;box-sizing:border-box!important;' +
            'font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif!important;' +
            '-webkit-font-smoothing:antialiased!important;animation:ccObFade .18s ease-out both!important;}' +
            '@keyframes ccObFade{from{opacity:0}to{opacity:1}}' +
            '@keyframes ccObRise{from{opacity:0;transform:translateY(8px) scale(.99)}to{opacity:1;transform:none}}' +
            '@media (prefers-reduced-motion:reduce){#' + _ccObGateId + '{animation:none!important}' +
            '#' + _ccObGateId + ' .obc{animation:none!important}}' +
            '#' + _ccObGateId + ' .obc{width:100%!important;max-width:340px!important;text-align:center!important;' +
            'background:#ffffff!important;border-radius:16px!important;padding:24px 20px!important;box-sizing:border-box!important;' +
            'box-shadow:0 1px 2px rgba(0,0,0,.04),0 12px 32px -8px rgba(0,0,0,.14)!important;' +
            'animation:ccObRise .24s cubic-bezier(.22,.68,0,1) both!important;}' +
            '#' + _ccObGateId + ' .obic{width:50px!important;height:50px!important;margin:0 auto 14px!important;' +
            'display:flex!important;align-items:center!important;justify-content:center!important;border-radius:14px!important;' +
            'background:rgba(0,113,227,.10)!important;color:#0071e3!important;}' +
            '#' + _ccObGateId + ' .obt{font-size:17px!important;font-weight:600!important;line-height:1.35!important;' +
            'margin:0 0 7px!important;letter-spacing:-.014em!important;color:#111418!important;}' +
            '#' + _ccObGateId + ' .obd{font-size:13px!important;line-height:1.5!important;color:#6b7480!important;' +
            'margin:0 0 20px!important;font-weight:400!important;}' +
            '#' + _ccObGateId + ' .obb{display:block!important;width:100%!important;min-height:46px!important;' +
            'padding:11px 16px!important;border:none!important;border-radius:11px!important;background:#0071e3!important;' +
            'color:#ffffff!important;font-size:15px!important;font-weight:600!important;cursor:pointer!important;' +
            'font-family:inherit!important;transition:background .14s ease,transform .16s ease!important;}' +
            '#' + _ccObGateId + ' .obb:hover{background:#0059b3!important;}' +
            '#' + _ccObGateId + ' .obb:active{transform:scale(.982)!important;}' +
            '#' + _ccObGateId + ' .obb:focus-visible{outline:3px solid #0071e3!important;outline-offset:2px!important;}' +
            '#' + _ccObGateId + ' .oblink{display:inline-block!important;margin-top:12px!important;font-size:13px!important;' +
            'color:#0071e3!important;cursor:pointer!important;background:none!important;border:none!important;' +
            'font-family:inherit!important;padding:6px 10px!important;border-radius:8px!important;}' +
            '#' + _ccObGateId + ' .oblink:hover{background:rgba(0,113,227,.07)!important;}';
    }
    function _ccOpenOnboarding() {
        /* 走 background 的 tabs 权限打开；失败再回退 window.open */
        try {
            chrome.runtime.sendMessage({ type: 'cc_open_onboarding' }, function (r) {
                if (!r || !r.ok) window.open(chrome.runtime.getURL('welcome/index.html'), '_blank');
            });
        } catch (e) {
            try { window.open(chrome.runtime.getURL('welcome/index.html'), '_blank'); } catch (e2) {}
        }
    }
    /* "重新看一遍引导"入口（关于区旧入口）也统一走这里 */
    window.__ccOpenOnboarding = _ccOpenOnboarding;
    /* 未完成引导时挂遮罩；reason: 'consent' | 'login' | 'security' */
    function _ccObGateMount(panel, reason) {
        if (!panel) return;
        var old = panel.querySelector('#' + _ccObGateId);
        if (old && old.getAttribute('data-reason') === reason) return; // 同状态不重挂
        if (old && old.remove) old.remove();
        var gate = document.createElement('div');
        gate.id = _ccObGateId;
        gate.setAttribute('data-reason', reason);
        var st = document.createElement('style');
        st.textContent = _ccObGateCss();
        gate.appendChild(st);
        var card = document.createElement('div');
        card.className = 'obc';
        var COPY = {
            consent: ['先完成授权确认', 'CodeChat 需要你确认隐私与签名验证说明后才会启用功能。安装完成后若关闭过引导页，可从这里随时重新打开。'],
            login: ['先登录 CodeChat', '通过挑战码签名验证登录后，即可使用聊天、协作等功能。'],
            security: ['先给账号加一道锁', '设置一个 8 位密码后即可使用。改密码、删作品等操作会先验证。']
        };
        var c = COPY[reason] || COPY.consent;
        card.innerHTML =
            '<div class="obic"><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg></div>' +
            '<div class="obt">' + c[0] + '</div>' +
            '<div class="obd">' + c[1] + '</div>' +
            '<button class="obb" type="button">完成设置，打开引导</button>' +
            '<button class="oblink" type="button">重新看一遍引导</button>';
        gate.appendChild(card);
        panel.appendChild(gate);
        card.querySelector('.obb').addEventListener('click', _ccOpenOnboarding);
        card.querySelector('.oblink').addEventListener('click', _ccOpenOnboarding);
    }
    function _ccObGateUnmount(panel) {
        if (!panel) return;
        var g = panel.querySelector('#' + _ccObGateId);
        if (g && g.remove) g.remove();
    }
    /* 判定未完成引导的原因并同步遮罩：
       未授权 → consent；已授权但未登录 → login；已登录 → 卸掉（2FA 门另行处理）。 */
    function _ccObGateSync(panel) {
        if (!panel) return;
        _ccCheckConsent(function (granted) {
            if (!granted) { _ccObGateMount(panel, 'consent'); return; }
            /* 已授权：以服务端会话 /cc/me 为准判定是否已登录（check_login 有缓存兜底，不可靠）。
               未登录 = 引导的身份匹配那步没做 → 挂遮罩引导用户重开引导页。 */
            try {
                /* ★ 不带自定义头（X-CC-Build 会触发 CORS 预检，在社区域被拦），走简单请求 */
                fetch('https://api.codechat.com.cn/v1/cc/me', { credentials: 'include' })
                    .then(function (r) { return r.ok ? r.json() : null; })
                    .then(function (d) {
                        if (d && d.ccUid) _ccObGateUnmount(panel);
                        else _ccObGateMount(panel, 'login');
                    })
                    .catch(function () { /* 跨域取不到会话：保守视为未完成引导，挂遮罩引导重开引导页 */
                        _ccObGateMount(panel, 'login');
                    });
            } catch (e) { /* 查询失败不误挂：保持现状 */ }
        });
    }

    /* 账号冲突：服务端判定两个平台账号不属于同一用户 → 显示遮罩 */
    try {
        chrome.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
            if (!msg) return;
            if (msg.type === "cc_account_conflict") {
                try {
                    if (window.__ccShowConflict) {
                        window.__ccShowConflict(msg.detail || {});
                    } else {
                        window.postMessage({ type: "CODECHAT_ACCOUNT_CONFLICT", detail: msg.detail || {} }, "*");
                    }
                } catch (e) {}
                try { sendResponse({ ok: true }); } catch (e) {}
                return true;
            }
        });
    } catch (e) {}

    function injectUI() {
        /* 未授权 → 一个节点都不建，并清掉可能残留的旧节点 */
        _ccCheckConsent(function (granted) {
            if (!granted) {
                /* ★★ 未授权：建面板骨架，授权卡片放进面板里 ★★
                 *
                 * 不能挂 document.body（那是全屏遮罩，用户已经明确反对）。
                 * 也不能什么都不建（那样用户只看到扩展没反应）。
                 * 正确做法：面板照常出现，里面只有一张授权卡片。
                 */
                try { _ccBuildConsentShell(); } catch (eC) {}
                return;
            }
            _ccInjectUIActual();
        });
    }

    /**
     * 面板内授权：按 apple-design 的 onboarding 规范
     * （隐私说明就地展示、可跳过、可随时在设置里改）。
     */
    var _ccConsentPanelMounted = false;

    /**
     * 未授权时的轻量面板骨架。
     *
     * 只建最小结构：悬浮按钮 + 空面板。面板内放授权卡片。
     * 不注入任何功能 UI —— 没授权不该有聊天、帖子、设置。
     */
    function _ccBuildConsentShell() {
        /* 已存在就不重复建 */
        if (document.getElementById('cm-chat-window')) {
            _ccShowConsentPanel();
            return;
        }

        /* ★★ 2026-12-12：删掉远古蓝色圆球 ★★
           原来是内联样式写死的 Material 蓝（#1565c0）+ 💬 emoji，
           和正式 UI 的「主题色 + 线性 SVG」完全是两套视觉语言，
           用户一眼就看出来这不是这个产品的东西（原话：「远古代码残留」）。
           现在复用 chat.css 里 #cm-chat-toggle 的设计系统样式，
           图标与正式面板同一个（线性 chat 气泡 SVG），未授权态不再有独立外观。 */
        var toggle = document.createElement('div');
        toggle.id = 'cm-chat-toggle';
        /* 只保留「可移动/层级」这类行为性内联样式，颜色形状一律交给 chat.css */
        toggle.style.zIndex = '2147483000';
        toggle.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path></svg>';
        toggle.title = 'CodeChat';
        document.body.appendChild(toggle);

        var win = document.createElement('div');
        win.id = 'cm-chat-window';
        win.style.cssText = 'position:fixed;right:18px;bottom:82px;' +
            'width:380px;max-width:calc(100vw - 24px);height:600px;max-height:calc(100vh - 110px);' +
            'background:#fff;border-radius:16px;z-index:2147483000;' +
            'box-shadow:0 16px 48px rgba(0,0,0,.18),0 2px 8px rgba(0,0,0,.08);' +
            'display:flex;flex-direction:column;overflow:hidden;' +
            'font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Helvetica Neue",Arial,sans-serif;';

        /* 头部 */
        var head = document.createElement('div');
        head.style.cssText = 'flex:0 0 auto;padding:15px 16px;border-bottom:1px solid #e5e5ea;' +
            'font-size:16px;font-weight:600;color:#1d1d1f;';
        head.textContent = 'CodeChat';
        win.appendChild(head);

        /* 内容区：授权卡片挂这里 */
        var bodyEl = document.createElement('div');
        bodyEl.id = 'cm-chat-body';
        bodyEl.style.cssText = 'flex:1 1 auto;min-height:0;overflow-y:auto;' +
            'display:flex;flex-direction:column;justify-content:center;';
        win.appendChild(bodyEl);

        document.body.appendChild(win);

        /* 点击切换显示 */
        toggle.addEventListener('click', function () {
            var w = document.getElementById('cm-chat-window');
            if (!w) return;
            w.style.display = (w.style.display === 'none') ? 'flex' : 'none';
        });

        _ccShowConsentPanel();
    }

    /**
     * 把授权卡片渲染进面板的 #cm-chat-body。
     * 不碰 document.body，不出全屏遮罩。
     */
    function _ccShowConsentPanel() {
        if (_ccConsentPanelMounted) return;
        var ui = window.__ccSet;
        if (!ui || typeof ui.mount !== 'function') return;

        var host = document.getElementById('cm-chat-body');
        if (!host) {
            /* 面板还没建（比如首次调用顺序问题）→ 先建骨架再回来 */
            _ccBuildConsentShell();
            return;
        }
        _ccConsentPanelMounted = true;
        host.innerHTML = '';

        var inst = ui.mount(host, {
            mode: 'consent',
            canSkip: true,
            canClose: true,
            consent: { cookie: false, storage: false, terms: false },
            onSubmit: function (payload) {
                return new Promise(function (resolve) {
                    try {
                        chrome.runtime.sendMessage({
                            type: 'cc_consent_set',
                            consent: payload.consent
                        }, function (r) {
                            resolve(!!(r && r.ok));
                        });
                    } catch (e) { resolve(false); }
                });
            },
            onSkip: function () {
                _ccConsentCache = { at: 0, ok: false };
            },
            onClose: function () {
                _ccConsentPanelMounted = false;
                try { if (inst) inst.destroy(); } catch (e) {}
            }
        });

        /* 授权成功后：清空骨架，重走正常注入 */
        if (inst) {
            inst._afterConsent = function () {
                _ccConsentPanelMounted = false;
                _ccConsentCache = { at: 0, ok: false };
                try { inst.destroy(); } catch (e) {}
                setTimeout(function () {
                    try {
                        var t0 = document.getElementById('cm-chat-toggle');
                        var w0 = document.getElementById('cm-chat-window');
                        if (t0) t0.remove();
                        if (w0) w0.remove();
                    } catch (e2) {}
                    try { injectUI(); } catch (e3) {}
                }, 120);
            };
        }
    }

    function _ccInjectUIActual() {
        /* ★ 2026-10-20【论坛反馈「点了没反应」】旧守卫只看按钮在不在：
           按钮还在但聊天窗口被页面重渲染/退登清理弄丢时，这里直接 return，
           于是按钮永远拉不起面板。现在要求「按钮 + 窗口」都在才算注入完成，
           否则把残留按钮清掉重建整套。 */
        var _oldToggle = document.getElementById('cm-chat-toggle');
        var _oldWin = document.getElementById('cm-chat-window');
        if (_oldToggle && _oldWin && _oldWin.isConnected) return;
        if (_oldToggle) { try { _oldToggle.remove(); } catch(e) {} }
        if (_oldWin) { try { _oldWin.remove(); } catch(e) {} }

        var toggle = document.createElement('div');
        toggle.id = 'cm-chat-toggle';
        toggle.innerHTML = '<span id="cm-online-count" style="display:none">0</span><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path></svg>';
        toggle.title = 'CodeChat 聊天（点击开关面板 · 按住拖动可移动位置）';
        toggle.onclick = toggleChat;
        _ccBindToggleDrag(toggle);
        document.body.appendChild(toggle);

        chatContainer = document.createElement('div');
        chatContainer.id = 'cm-chat-window';
        /* ★★★ 2026-11-08：版本探针——用于确认页面实际注入的代码版本（Chrome 对 unpacked 扩展的文件缓存排查） */
        try { chatContainer.setAttribute('data-build', 'cc333'); } catch (e0) {}
        // 动态读 manifest 版本号,杜绝硬编码
        var _ccMan = (chrome.runtime && chrome.runtime.getManifest && chrome.runtime.getManifest()) || {};
        var EXT_VERSION_LABEL = 'v' + (_ccMan.version_name || _ccMan.version || '0');
        chatContainer.innerHTML = ccStripInlineAttrs(
            '<div id="cm-chat-header">' +
            ' <span>CodeChat <span id="cm-version-badge" style="font-size:9.6px;opacity:0.4;font-weight:400;">' + EXT_VERSION_LABEL + '</span> <span id="cm-ws-dot" title="连接中…" style="display:inline-block;width:8px;height:8px;border-radius:50%;background:#f0ad4e;margin-left:4px;vertical-align:middle;transition:background .3s;"></span></span>' +
            ' <div id="cm-chat-header-actions">' +
            // ★ 注意：span 内不能有换行/缩进空白——社区页(shequ)的 white-space 规则会保留它，
            // 把图标按钮撑成 110px 宽（图标看起来跑到左边＝“按钮过于靠前”）
            '<span id="cc-me-btn" title="我的 CC 身份" style="display:none;cursor:pointer;margin-right:10px;"><img id="cc-me-avatar" style="width:20px;height:20px;border-radius:50%;object-fit:cover;vertical-align:middle;border:1.5px solid rgba(255,255,255,0.4);"/><span id="cc-me-idmark" style="display:none;vertical-align:middle;margin-left:-6px;width:12px;height:12px;border-radius:50%;border:1.5px solid rgba(255,255,255,0.5);background:#1f2233;overflow:hidden;"><img style="width:100%;height:100%;object-fit:cover;"/></span></span>' +
            '<span id="cm-reports-btn" title="我的举报" style="display:none;cursor:pointer;margin-right:10px;"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="rgba(255,255,255,0.75)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg></span>' +
            '<span id="cm-settings-btn" title="CodeChat 设置" style="display:none;cursor:pointer;margin-right:10px;"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="rgba(255,255,255,0.75)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg></span><span id="cm-notif-bell" title="消息中心" style="display:none;cursor:pointer;"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#cfd2dc" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"></path><path d="M13.73 21a2 2 0 0 1-3.46 0"></path></svg><span id="cm-notif-badge" style="display:none;position:absolute;top:-7px;right:-9px;min-width:15px;height:15px;border-radius:8px;background:#e74c3c;color:#fff;font-size:8.8px;line-height:15px;text-align:center;padding:0 3px;box-sizing:border-box;font-weight:700;">0</span></span>' +
            '<span id="cm-chat-close">✕</span>' +
            ' </div>' +
            /* ★ 2026-12-19：移除左上角常驻「重新打开引导」按钮（用户嫌多余）；
               引导入口保留在「关于」区，未完成引导时面板遮罩仍有明确入口。 */
            '</div>' +
            '<div id="cc-me-card" style="display:none;position:absolute;top:42px;right:8px;width:300px;max-height:60vh;overflow-y:auto;background:rgba(255,255,255,0.96);border:1px solid rgba(15,23,42,0.10);border-radius:12px;box-shadow:0 12px 36px rgba(15,23,42,0.18);z-index:1000000;padding:12px;color:#1b2430;font-size:12.8px;"></div>' +
            '<div id="cm-notif-panel" style="display:none;position:absolute;top:42px;right:8px;width:300px;max-height:60vh;overflow-y:auto;background:rgba(255,255,255,0.96);border:1px solid rgba(15,23,42,0.10);border-radius:12px;box-shadow:0 12px 36px rgba(15,23,42,0.18);z-index:1000000;padding:8px;"></div>' +
            '<div id="cm-update-banner" data-cc-open-site="1" style="display:none;padding:8px 12px;background:linear-gradient(135deg,rgba(45,212,191,0.15),rgba(255,122,89,0.12));border-bottom:1px solid rgba(45,212,191,0.25);font-size:12px;cursor:pointer;user-select:none;flex-shrink:0;">' +
            ' <span style="color:#2dd4bf;font-weight:600;">新版本可用</span>' +
            ' <span id="cm-update-ver" style="color:#ddd;margin-left:4px;"></span>' +
            ' <span id="cm-update-msg" style="color:#999;margin-left:4px;"></span>' +
            ' <span data-cc-close-banner="1" style="float:right;color:#666;font-size:11.2px;padding:2px 6px;cursor:pointer;">✕</span>' +
            '</div>' +
            /* ★ dev332：管理员公告横幅（插件顶端，紧跟更新横幅）*/
            '<div id="cm-admin-notice" style="display:none;padding:8px 12px;border-bottom:1px solid rgba(45,212,191,0.25);font-size:12px;flex-shrink:0;">' +
            ' <span id="cm-admin-notice-title" style="font-weight:600;margin-right:4px;"></span>' +
            ' <span id="cm-admin-notice-text" style="color:#1b2430;font-weight:500;"></span>' +
            ' <span id="cm-admin-notice-link" style="display:none;color:var(--theme-accent);font-weight:700;cursor:pointer;margin-left:4px;">查看 ↗</span>' +
            ' <span id="cm-admin-notice-close" style="float:right;color:var(--theme-accent);font-weight:700;font-size:11.2px;padding:2px 6px;cursor:pointer;">✕</span>' +
            '</div>' +
            '<div id="cm-tab-bar">' +
            ' <span class="cm-tab cm-tab-active" data-tab="chat" style="flex:1;padding:6px 4px;text-align:center;font-size:12px;cursor:pointer;border-bottom:2px solid var(--theme-accent);color:var(--theme-accent);font-weight:500;">聊天</span>' +
            ' <span class="cm-tab" data-tab="recruit" style="flex:1;padding:6px 4px;text-align:center;font-size:12px;cursor:pointer;border-bottom:2px solid transparent;color:#888;position:relative;">协作者招聘<span id="cm-recruit-tab-badge" style="display:none;position:absolute;top:0;right:4px;min-width:14px;height:14px;border-radius:7px;background:#e74c3c;color:#fff;font-size:8px;line-height:14px;text-align:center;padding:0 3px;box-sizing:border-box;"></span></span>' +
            ' <span class="cm-tab" data-tab="reviews" style="flex:1;padding:6px 4px;text-align:center;font-size:12px;cursor:pointer;border-bottom:2px solid transparent;color:#888;position:relative;">大家都来评<span id="cm-reviews-tab-badge" style="display:none;position:absolute;top:0;right:4px;min-width:14px;height:14px;border-radius:7px;background:#e74c3c;color:#fff;font-size:8px;line-height:14px;text-align:center;padding:0 3px;box-sizing:border-box;"></span></span>' +
            ' <span class="cm-tab" data-tab="forum" style="flex:1;padding:6px 4px;text-align:center;font-size:12px;cursor:pointer;border-bottom:2px solid transparent;color:#888;">论坛</span>' +
            ' <span class="cm-tab" data-tab="myb" style="flex:1;padding:6px 4px;text-align:center;font-size:12px;cursor:pointer;border-bottom:2px solid transparent;color:#888;">积木</span>' +
            '</div>' +
            '<div id="cm-recruit-panel" style="display:none;flex-direction:column;flex:1;overflow:hidden;">' +
            ' <div id="cm-recruit-tab-bar" class="cm-glass-bar" style="display:flex;border-bottom:1px solid #e8eaed;flex-shrink:0;">' +
            ' <span class="cm-recruit-tab cm-recruit-tab-active" data-rtab="browse" style="flex:1;padding:5px 4px;text-align:center;font-size:11.52px;cursor:pointer;border-bottom:2px solid var(--theme-accent);color:var(--theme-accent);font-weight:500;">浏览招募</span>' +
            ' <span class="cm-recruit-tab" data-rtab="create" style="flex:1;padding:5px 4px;text-align:center;font-size:11.52px;cursor:pointer;border-bottom:2px solid transparent;color:#888;">发布招募</span>' +
            ' <span class="cm-recruit-tab" data-rtab="apps" style="flex:1;padding:5px 4px;text-align:center;font-size:11.52px;cursor:pointer;border-bottom:2px solid transparent;color:#888;position:relative;">协作申请<span id="cm-recruit-apps-badge" style="display:none;position:absolute;top:-2px;right:2px;min-width:14px;height:14px;border-radius:7px;background:#e74c3c;color:#fff;font-size:8px;line-height:14px;text-align:center;padding:0 3px;box-sizing:border-box;">0</span></span>' +
            ' <span class="cm-recruit-tab" data-rtab="mine" style="flex:1;padding:5px 4px;text-align:center;font-size:11.52px;cursor:pointer;border-bottom:2px solid transparent;color:#888;position:relative;">我的申请<span id="cm-recruit-mine-badge" style="display:none;position:absolute;top:-2px;right:2px;min-width:14px;height:14px;border-radius:7px;background:#e74c3c;color:#fff;font-size:8px;line-height:14px;text-align:center;padding:0 3px;box-sizing:border-box;">0</span></span>' +
            ' </div>' +
            ' <div id="cm-recruit-browse" style="flex:1;overflow-y:auto;padding:10px;"></div>' +
            ' <div id="cm-recruit-create" style="display:none;flex:1;overflow-y:auto;padding:10px;">' +
            ' <div style="font-size:12px;color:#777;line-height:1.45;text-align:center;padding:20px 10px;">发布功能请在官网使用完整体验。</div>' +
            ' <button id="cm-recruit-goto-create" style="width:100%;padding:8px;background:var(--theme-accent);color:#fff;border:none;border-radius:8px;font-size:13.6px;cursor:pointer;font-weight:500;">前往官网发布</button>' +
            ' </div>' +
            ' <div id="cm-recruit-apps" style="display:none;flex:1;overflow-y:auto;padding:10px;"></div>' +
            ' <div id="cm-recruit-mine" style="display:none;flex:1;overflow-y:auto;padding:10px;"></div>' +
            '</div>' +
            '<div id="cm-reviews-panel" style="display:none;flex-direction:column;flex:1;overflow:hidden;">' +
            ' <div id="cm-reviews-tab-bar" class="cm-glass-bar" style="display:flex;border-bottom:1px solid #e8eaed;flex-shrink:0;">' +
            ' <span class="cm-reviews-tab cm-reviews-tab-active" data-wtab="browse" style="flex:1;padding:5px 4px;text-align:center;font-size:11.52px;cursor:pointer;border-bottom:2px solid var(--theme-accent);color:var(--theme-accent);font-weight:500;">浏览作品贴</span>' +
            ' <span class="cm-reviews-tab" data-wtab="create" style="flex:1;padding:5px 4px;text-align:center;font-size:11.52px;cursor:pointer;border-bottom:2px solid transparent;color:#888;">发布帖子</span>' +
            ' </div>' +
            ' <div id="cm-reviews-browse" style="flex:1;overflow-y:auto;overflow-x:hidden;padding:10px;box-sizing:border-box;"></div>' +
            ' <div id="cm-reviews-create" style="display:none;flex:1;overflow-y:auto;padding:10px;">' +
            ' <div style="font-size:12px;color:#777;line-height:1.45;text-align:center;padding:20px 10px;">发布功能请在官网使用完整体验。</div>' +
            ' <button id="cm-reviews-goto-create" style="width:100%;padding:8px;background:var(--theme-accent);color:#fff;border:none;border-radius:8px;font-size:13.6px;cursor:pointer;font-weight:500;">前往官网发布</button>' +
            ' </div>' +
            '</div>' +
            '<div id="cm-forum-panel" style="display:none;flex-direction:column;flex:1;overflow:hidden;"></div>' +
            '<div id="cm-myb-panel" style="display:none;flex-direction:column;flex:1;overflow-y:auto;padding:0;"></div>' +
            '<div id="cm-online-users"></div>' +
            '<div id="cm-chat-messages"><div class="cm-welcome">加载中...</div></div>' +
            '<div id="cm-chat-input-area">' +
            ' <div id="cm-quote-bar"><span class="cm-quote-bar-title">引用</span><span id="cm-quote-bar-text"></span><span id="cm-quote-bar-cancel" title="取消引用">&times;</span></div>' +
            ' <div id="cm-chat-input-wrap">' +
            ' <button id="cm-emoji-btn" type="button" title="表情" aria-haspopup="true" aria-expanded="false"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"></circle><path d="M8 14s1.5 2 4 2 4-2 4-2"></path><line x1="9" y1="9" x2="9.01" y2="9"></line><line x1="15" y1="9" x2="15.01" y2="9"></line></svg></button>' +
             ' <button id="cm-plus-btn" type="button" title="更多功能" aria-haspopup="true" aria-expanded="false"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg></button>' +
            ' <div id="cm-chat-input" class="cm-rich-input" contenteditable="true" role="textbox" aria-multiline="true" spellcheck="false" data-cc-rich="1" data-placeholder="按Enter发送消息（最长2000字）" title="Enter 发送，Shift+Enter 换行（最长 2000 字）"></div>' +
            ' <input type="file" id="cm-image-input" accept="image/*" multiple style="display:none;">' +
            ' <input type="file" id="cm-file-input" style="display:none;">' +
            ' </div>' +
            /* ★ 2026-12-26 用户要求：抽屉必须在输入框下方「上拉」把输入框顶起来，
               不是浮在输入框上方盖住消息区。所以这里去掉遮罩，drawer 改为正常流内元素，
               展开时 #cm-chat-input-area 自然变高，消息区被顶上去。 */
            ' <div id="cm-plus-drawer" class="cm-plus-drawer">' +
            ' <div class="cm-plus-grid">' +
            ' <button type="button" class="cm-plus-item" data-plus="image"><span class="cm-plus-ic" aria-hidden="true"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"></rect><circle cx="8.5" cy="8.5" r="1.5"></circle><polyline points="21 15 16 10 5 21"></polyline></svg></span><span class="cm-plus-label">图片</span></button>' +
            ' <button type="button" class="cm-plus-item" data-plus="file"><span class="cm-plus-ic" aria-hidden="true"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline></svg></span><span class="cm-plus-label">文件</span></button>' +
            ' <button type="button" class="cm-plus-item" data-plus="myblocks"><span class="cm-plus-ic" aria-hidden="true"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 9.5V6.5A3 3 0 0 1 6.5 3.5h11a3 3 0 0 1 3 3v3z"></path><path d="M3.5 12.5h5v2h7v-2h5v5A3 3 0 0 1 17.5 20.5h-11a3 3 0 0 1-3-3z"></path></svg></span><span class="cm-plus-label">积木</span></button>' +
            ' <button type="button" class="cm-plus-item" data-plus="search"><span class="cm-plus-ic" aria-hidden="true"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><circle cx="11" cy="11" r="7"></circle><line x1="16.5" y1="16.5" x2="21" y2="21"></line></svg></span><span class="cm-plus-label">全站搜索</span></button>' +
            ' </div>' +
            ' </div>' +
            ' <div id="cm-mention-panel">' +
            ' <div id="cm-mention-search-wrap"><input id="cm-mention-search" placeholder="搜索用户..."></div>' +
            ' <div id="cm-mention-recent" style="display:none;"></div>' +
            ' <div id="cm-mention-list"></div>' +
            ' </div>' +
            '</div>' +
            '<div id="cm-search-overlay" style="display:none;">' +
            ' <div id="cm-search-head">' +
            ' <input id="cm-search-input" placeholder="搜索消息（公共频道 / 私聊 / K4 协作）" maxlength="60">' +
            ' <span id="cm-search-hint">Enter 搜索</span>' +
            ' <span id="cm-search-close" title="关闭">&times;</span>' +
            ' </div>' +
            ' <div id="cm-search-results"><div class="cm-search-empty">输入关键词后回车</div></div>' +
            '</div>' +
            '<div id="cm-about-section" style="display:none;padding:16px;text-align:center;border-top:1px solid rgba(15,23,42,0.10);font-size:12px;color:#5f6873;background:#ffffff;">' +
            ' <div style="margin-bottom:4px;font-size:14.4px;font-weight:600;color:#ddd;">CodeChat</div>' +
            ' <div>版本 <b style="color:var(--theme-accent);">' + EXT_VERSION_LABEL + '</b></div>' +
            ' <div style="margin-top:3px;color:#999;">为编程猫社区打造的聊天增强扩展</div>' +
            ' <div style="margin-top:8px;">' +
            ' <span data-cc-open-site="1" style="cursor:pointer;color:var(--theme-accent);text-decoration:underline;">下载更新</span>' +
            ' <span style="margin:0 8px;color:#555;">·</span>' +
            ' <span data-cc-close-about="1" style="cursor:pointer;color:#999;">关闭</span>' +
            ' </div>' +
            /* ★ 2026-11-05：引导页入口（用户跳过了也要找得回来） */
            ' <div style="margin-top:8px;">' +
            ' <span id="cm-open-onboarding" style="cursor:pointer;color:var(--theme-accent);text-decoration:underline;">重新看一遍引导</span>' +
            ' </div>' +
            ' <div style="margin-top:6px;font-size:10.4px;color:#666;"></div>' +
            '</div>');
        /* ★★★★★ dev315【macOS 式隐形缩放边缘】：完全不可见的边缘热区。
           macOS 从不画「把手」—— 直接抓窗口边缘拖动。
           右边缘 8px 热区：向左拖加宽、上下拖改高，松手即定。
           没有任何可见元素，视觉零污染。 */
        chatContainer.insertAdjacentHTML('beforeend',
            '<div id="cm-resize-edge" style="position:absolute;top:0;right:0;width:10px;height:100%;cursor:ew-resize;z-index:70;touch-action:none;user-select:none;"></div>');
        chatContainer.style.display = 'none';
        document.body.appendChild(chatContainer);
        /* ★ 窗口刚挂上 DOM：立刻用缓存背景（同步，无闪烁、不等 storage 回调）。
           否则要等下一次 applyCustomTheme，表现为"过一会才渲染"。 */
        try { if (typeof _ccPaintBaseColor === 'function') _ccPaintBaseColor(chatContainer); } catch (eBase) {}
        try { if (typeof _ccBgFromCache === 'function') _ccBgFromCache(); } catch (eBg) {}
        _forceHeaderLayout();
        /* ★ dev311：缩放把手 + 关闭按钮委托 + 面板拖动位置，全部在窗口就绪后绑定 */
        try { _ccBindPanelExtras(); } catch (ePE) {}

        /* ★ dev339：头像破图兜底 —— 在线/全部用户/双头像的 img 一旦加载失败
           （pickcat avatar-proxy 偶发超时/缓存损坏等），替换成首字母圆占位，
           不再显示浏览器默认破图。error 不冒泡，用 capture 捕获。 */
        (function _ccBindAvatarErrorFallback() {
            if (window._ccAvatarErrBound) return;
            window._ccAvatarErrBound = true;
            document.addEventListener('error', function (ev) {
                var el = ev.target;
                if (!el || el.tagName !== 'IMG') return;
                var cls = String(el.className || '');
                /* 只处理列表头像；消息头像 cm-msg-avatar 自带 fallback，排除避免冲突 */
                if (!/cm-online-avatar|cc-face-small|cm-au-avatar|cm-msg-avatar/.test(cls)) return;
                if (el.getAttribute('data-av-fallback') === '1') return;
                el.setAttribute('data-av-fallback', '1');
                /* 从最近的列表项/消息里取昵称首字母 */
                var letter = '';
                var host = el.closest('[data-uname],[data-unick],.cm-online-item,.cm-au-item,.cm-msg-row') || el.parentNode;
                if (host) {
                    var nm = host.getAttribute && (host.getAttribute('data-uname') || host.getAttribute('data-unick'));
                    if (!nm) { var nEl = host.querySelector && host.querySelector('.cm-online-name,.cm-au-name,.cm-msg-nick'); nm = nEl && nEl.textContent; }
                    letter = String(nm || '?').trim().charAt(0) || '?';
                }
                var sp = document.createElement('span');
                sp.className = /cm-msg-avatar/.test(cls) ? 'cm-msg-avatar-fallback' : 'cm-online-avatar-f';
                if (/cc-face-small/.test(cls)) {
                    /* dev343：继承原图实际尺寸，避免全部用户小头像(12px)失败后变回16px */
                    var _w = parseInt(el.style.width, 10) || 16;
                    sp.style.width = _w + 'px'; sp.style.height = _w + 'px'; sp.style.fontSize = Math.max(8, _w/2) + 'px';
                }
                var b = document.createElement('b');
                b.className = 'cm-av-f';
                b.textContent = letter;
                sp.appendChild(b);
                try { if (el.parentNode) el.parentNode.replaceChild(sp, el); } catch (e) {}
            }, true);
        })();

        /* ★ dev334：管理员公告横幅 —— 拉取逻辑挂到 window，每次打开面板都重新拉，
           避免「发布公告前已打开面板 ⇒ 永远拉不到」的时序 bug。 */
        (function _ccInitAdminNotice() {
            var KEY = 'cm_admin_notice_ack';
            /* ★ dev336：公告横幅【跟随当前主题色】（--theme-accent），不用写死的蓝色/绿色。
               浅底深字保证浅色主题下清晰；强调色用主题变量，换主题自动跟着变。
               warn 类型仍用红色系以表达警示，但其余全部走主题色。 */
            var _ACC = 'var(--theme-accent)';
            var _ACC_BG = 'rgba(var(--theme-accent-rgb),0.10)';
            var _ACC_TXT = 'var(--theme-accent)';
            var TYPE_STYLE = {
                update: { bg: _ACC_BG, bd: _ACC, c: _ACC_TXT, txt: '#1b2430' },
                info:   { bg: _ACC_BG, bd: _ACC, c: _ACC_TXT, txt: '#1b2430' },
                warn:   { bg: 'rgba(255,77,79,0.10)', bd: '#ff4d4f', c: '#c92a2a', txt: '#7f1d1d' },
                success:{ bg: _ACC_BG, bd: _ACC, c: _ACC_TXT, txt: '#1b2430' }
            };
            function render(n) {
                var box = document.getElementById('cm-admin-notice');
                if (!box) { console.warn('[ccNotice] 横幅元素不存在'); return; }
                if (!n || !n.enabled || !n.text) { box.style.display = 'none'; return; }
                var ack = ''; try { ack = localStorage.getItem(KEY) || ''; } catch (e) {}
                if (ack && ack === String(n.updatedAt)) { box.style.display = 'none'; return; }
                var st = TYPE_STYLE[n.type] || TYPE_STYLE.update;
                box.style.background = st.bg;
                box.style.borderBottom = '1px solid ' + st.bd;
                box.style.color = st.txt;
                var t = document.getElementById('cm-admin-notice-title');
                var x = document.getElementById('cm-admin-notice-text');
                var l = document.getElementById('cm-admin-notice-link');
                if (t) { t.textContent = n.title || '公告'; t.style.color = st.c; }
                if (x) { x.textContent = n.text; x.style.color = st.txt; x.style.fontWeight = '500'; }
                if (l) {
                    if (n.link) { l.style.display = ''; l.style.color = st.c; l.style.fontWeight = '700'; l.onclick = function () { try { window.open(n.link, '_blank', 'noopener'); } catch (e) {} }; }
                    else l.style.display = 'none';
                }
                var cl = document.getElementById('cm-admin-notice-close');
                if (cl) { cl.style.color = st.c; cl.style.fontWeight = '700'; }
                if (cl) cl.onclick = function (ev) {
                    ev.stopPropagation(); box.style.display = 'none';
                    try { localStorage.setItem(KEY, String(n.updatedAt)); } catch (e) {}
                };
                box.style.display = 'block';
                console.log('[ccNotice] 公告已显示:', n.title, n.text);
            }
            window._ccFetchNotice = function () {
                try {
                    /* dev336：若 var() 在 ISOLATED world 注入的内联样式里解析不到，
                       就从面板自身读取已计算的主题色作为兜底，保证一定跟随主题。 */
                    try {
                        var _cw = document.getElementById('cm-chat-window');
                        if (_cw) {
                            var _cs = getComputedStyle(_cw);
                            var _ac = _cs.getPropertyValue('--theme-accent').trim();
                            var _argb = _cs.getPropertyValue('--theme-accent-rgb').trim();
                            if (_ac) { _ACC = _ac; _ACC_TXT = _ac; TYPE_STYLE.update.c = _ac; TYPE_STYLE.info.c = _ac; TYPE_STYLE.success.c = _ac; TYPE_STYLE.update.bd = _ac; TYPE_STYLE.info.bd = _ac; TYPE_STYLE.success.bd = _ac; }
                            if (_argb) { _ACC_BG = 'rgba(' + _argb + ',0.10)'; TYPE_STYLE.update.bg = _ACC_BG; TYPE_STYLE.info.bg = _ACC_BG; TYPE_STYLE.success.bg = _ACC_BG; }
                        }
                    } catch (eT) {}
                    /* ★ 2026-12-20：去掉 cache:'no-store' —— 它会触发 CORS 预检，
                       在社区页跨域请求 api.codechat.com.cn 时预检可能被拦 →
                       「[ccNotice] fetch失败 TypeError: Failed to fetch」刷屏。
                       公告不需要强制绕过缓存，用默认缓存即可（服务端另有 short ttl）。 */
                    fetch(CC_API + '/home/notice', { credentials: 'include' })
                        .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
                        .then(function (d) { if (d && d.success) render(d); })
                        .catch(function (e) { /* 公告是可选增强，拉取失败静默，不刷控制台 */ });
                } catch (e) { console.warn('[ccNotice] fetch抛错', e); }
            };
            window._ccFetchNotice();   /* 首屏拉一次 */
        })();

        // === 2026-11-01 CC 层：我的身份按钮 + 身份卡（shequ/官网侧） ===
        // 主显 = shequ 脉（currentUser 头像），副显 = pickcat 小圆标（cc_me 有 pickcat 时）。
        // 数据来源：background cc_me（/api/cc/me，401 静默）+ 本地 pc_identity 缓存。
                (function _initSettingsBtn() {
            var sb = document.getElementById('cm-settings-btn');
            if (!sb) return;
            sb.style.display = '';
            sb.addEventListener('click', function (ev) {
                try { ev.stopPropagation(); } catch (e) {}
                try { chrome.runtime.sendMessage({ type: 'open_settings' }, function () {}); } catch (e) {}
            });
        })();



(function _initCcMeButton() {
            var btn = document.getElementById('cc-me-btn');
            var card = document.getElementById('cc-me-card');
            if (!btn || !card) return;
            var _ccMe = null;
            /* ★ 2026-11-02 修复：大头像=编程猫社区脸，小头像=PICKCAT 脸。
               以前在 pickcat 页 currentUser.avatar 就是 pickcat 头像 → 大小头像画成同一张图。
               现在两侧头像分别缓存，渲染时保证「两张不同」才画小头像。 */
            var _ccFaceSq = '';
            var _ccFacePc = '';
            function _ccPaintFaces() {
                var btn0 = document.getElementById('cc-me-btn');
                if (!btn0) return;
                if (!currentUser || !currentUser.id) return;
                btn0.style.display = '';
                /* ★ 2026-11-07：服务端身份可达时只用实时身份脸；离线兜底才允许本地缓存 */
                var big = _ccFaceSq || _ccFacePc || (_ccMe ? '' : ((currentUser && currentUser.avatar) || ''));
                var small = _ccFacePc && _ccFacePc !== big ? _ccFacePc : '';
                var av0 = document.getElementById('cc-me-avatar');
                if (av0) {
                    if (big && _cmSafeImg(big)) {
                        av0.src = _cmSafeImg(_ccAvatarUrl(big));
                        av0.style.background = '';
                        av0.removeAttribute('alt');
                    } else {
                        av0.removeAttribute('src');
                        av0.style.background = '#7fd4c1';
                        av0.alt = ((currentUser && currentUser.nickname) || 'C').charAt(0);
                    }
                }
                var mark = document.getElementById('cc-me-idmark');
                if (mark) {
                    var im = mark.querySelector('img');
                    if (small && im && _cmSafeImg(_ccAvatarUrl(small))) {
                        im.src = _cmSafeImg(_ccAvatarUrl(small));
                        mark.style.display = '';
                        mark.title = 'PICKCAT 身份';
                    } else {
                        mark.style.display = 'none';
                    }
                }
            }
            function _renderLocalAvatar() {
                // ★ 立即渲染：本地 currentUser 有什么就画什么，不等服务器
                _ccPaintFaces();
            }
            function _refresh() {
                _renderLocalAvatar();   // 每次刷新先保证本地头像在位
                chrome.runtime.sendMessage({ type: 'cc_me' }, function (r) {
                    /* ★★★★★ dev305：/api/cc/me 成功时【没有 success 字段】
                       （background.js 原样转发服务端响应：{ ccUid, providers, ... }）
                       旧判定 `!r.success` 永远成立 ⇒ 身份卡片永远拿不到数据。
                       改成只看 ccUid / providers。 */
                    if (chrome.runtime.lastError || !r || (!r.ccUid && !r.providers)) return;
                    _ccMe = r;
                    var _prov = r.providers || {};
                    /* ★★ 2026-11-07 双身份不分主次：卡片只认 providers（实时登录态）。
                       退出编程猫 → providers.shequ=null → 脑袋像/昵称/副标题全部切换到 pickcat。 */
                    var _sq = _prov.shequ || null;
                    var _pc = _prov.pickcat || null;
                    // 编程猫社区脸：优先服务器给的（pickcat 页 currentUser 是 pickcat 头像，不能用）
                    /* ★★ 2026-11-07 用户规则：双身份不分主次；只有 pickcat 时只能显示 pickcat。
                       编程猫脸只认 providers.shequ（在线才有），绝不回退缓存的 currentUser.avatar。 */
                    _ccFaceSq = (_sq && _sq.avatar) || '';
                    _ccFacePc = (_pc && _pc.avatar) || '';
                    if (_ccFacePc && _ccFacePc === _ccFaceSq) _ccFacePc = '';
                    _ccPaintFaces();
                });
            }
            _refresh();
            setInterval(_refresh, 120000);   // 低频刷新（与 badge 缓存同节奏）
            // 登录管道稍晚就绪 → onUserFound 后再补画一次本地头像
            var _ccAvTimer = setInterval(function () {
                if (currentUser && currentUser.id) { _renderLocalAvatar(); clearInterval(_ccAvTimer); }
            }, 1500);
            setTimeout(function () { clearInterval(_ccAvTimer); }, 30000);
            btn.addEventListener('click', function (e) {
                e.stopPropagation();
                if (card.style.display === 'block') { card.style.display = 'none'; return; }
                _ccMeRetry = false;   /* 每次打开重置补拉机会 */
                card.innerHTML = '<div class="cc-me-empty">读取身份中…</div>';
                card.style.display = 'block';
                function _renderMeCard() {
                try { card.setAttribute('data-dbg', JSON.stringify({ hasMe: !!_ccMe, cached: (_ccMe && _ccMe.cached) || null, provKeys: _ccMe ? Object.keys(_ccMe.providers || {}) : null, ls: (_ccMe && _ccMe.loginState) || null, hasIdentity: !!(_ccMe && _ccMe.identity) })); } catch (e0) {}
                if (!_ccMe) {
                    /* ★★★ 2026-11-08：无 cc_me 数据时用【caps 推送的 providers】渲染完整卡片。
                       cc_providers 随每次 user_online 推送（按绑定关系，不会硬造双身份）：
                       双头像 + 真名 + 编程猫 ID / CodeChat ID / PICKCAT 三行。 */
                    try {
                        chrome.storage.local.get(['cc_caps', 'cc_providers', 'pc_identity', 'cc_me_cache'], function (r) {
                            var _cp = (r && r.cc_caps) || {};
                            var _pv = (r && r.cc_providers) || {};
                            var sq = _pv.shequ || null, pc = _pv.pickcat || null;
                            /* ★★★ 2026-11-08（修「pickcat 端有时不是双头像」）：
                               cc_providers 是最近一次 WS 推送的快照，pickcat 端刚打开时推送可能还没带 pickcat。
                               ① pickcat 缺 → 用 pc_identity（本地断言存的真名/头像/uuid）补； ② shequ 缺 → 用 currentUser 补。 */
                            /* ★★★ 2026-11-08 根治：之前这段读 r.pc_identity，但 storage.get 键列表里没有 pc_identity → 永远 undefined → pickcat 永远补不上！
                               现在：① 键列表已补 pc_identity/cc_me_cache；② providers 也从 cc_me_cache 兜底。 */
                            if (!pc && r && r.pc_identity && r.pc_identity.identity) { var _idt = r.pc_identity.identity; pc = { uuid: _idt.uuid || _idt.id || '', nickname: _idt.username || '', avatar: _idt.avatar || '', level: _idt.level || 0, profile: _idt }; }
                            /* ★ 2026-12-19：把 PICKCAT 身份（含头像）缓存到内存，
                               供 _ccMyAvatarNow() 在发送时取用（PICKCAT 页 currentUser.avatar 为空）。 */
                            try { window._ccPcIdentityCache = r && r.pc_identity ? r.pc_identity : (window._ccPcIdentityCache || null); } catch (ePCI) {}
                            if (!pc && r && r.pc_identity && r.pc_identity.providers && r.pc_identity.providers.pickcat) { pc = r.pc_identity.providers.pickcat; }
                            if (!sq && r && r.pc_identity && r.pc_identity.providers && r.pc_identity.providers.shequ) { sq = r.pc_identity.providers.shequ; }
                            if (!sq && currentUser && currentUser.legacyId) { sq = { uid: String(currentUser.legacyId), nickname: currentUser.nickname || '', avatar: currentUser.avatar || '', level: 0 }; }
                            var _nick = (sq && sq.nickname) || (pc && pc.nickname) || (currentUser && currentUser.nickname) || '用户';
                            var _bigAv = (sq && sq.avatar) || (currentUser && currentUser.avatar) || _ccFaceSq || (pc && pc.avatar) || '';
                            var _smallAv = (pc && pc.avatar) ? pc.avatar : '';
                            var _sub = _cp.loginState === 'both' ? '编程猫社区 + PICKCAT 双身份' : (_cp.loginState === 'pickcat' ? 'PICKCAT 账号' : (_cp.loginState === 'shequ' ? '编程猫社区' : '当前无在线身份'));
                            var _idRow2 = function (label, value, cls) {
                                if (!value) return '';
                                return '<span class="cc-me-k">' + label + '</span><span class="cc-me-v ' + (cls || '') + '" title="' + escHtml(value) + '">' + escHtml(value) + '</span><button class="cc-me-cp" data-copy="' + escHtml(value) + '" aria-label="复制' + escHtml(label) + '">复制</button>';
                            };
                            var _rows2 = '<div class="cc-me-rows">' +
                                _idRow2('编程猫 ID', (sq && sq.uid) || _ccState.legacy || (currentUser && currentUser.legacyId) || '') +
                                _idRow2('CodeChat ID', (currentUser && currentUser.id) || _ccState.ccUid || '', 'cc-me-v-id') +
                                _idRow2('PICKCAT', (pc && pc.uuid) || '', 'cc-me-v-uuid') +
                                '</div>';
                            ccSetHtml(card, '<div class="cc-me-head">' +
                                (_bigAv ? '<span style="position:relative;display:inline-block;flex-shrink:0;"><img class="cc-me-av" src="' + _cmSafeImg(_ccAvatarUrl(_bigAv)) + '"/>' +
                                (_smallAv ? '<img src="' + _cmSafeImg(_ccAvatarUrl(_smallAv)) + '" title="TA 的另一个身份" style="position:absolute;right:-4px;bottom:-4px;width:16px;height:16px;border-radius:50%;opacity:.95;background:#1f2233;box-shadow:0 0 0 2px rgba(16,24,40,.85);object-fit:cover;"/>' : '') + '</span>'
                                : '<span class="cc-me-av cc-me-av-fb">' + escHtml((_nick || 'C').charAt(0)) + '</span>') +
                                '<div class="cc-me-who"><div class="cc-me-name">' + escHtml(_nick) + '</div>' +
                                '<div class="cc-me-sub">' + escHtml(_sub) + '</div></div></div>' + _rows2);
                            card.style.display = 'block';
                            /* ★ 2026-11-08：兜底渲染后补拉一次 cc_me（成功即重渲染；每次打开只一次防循环） */
                            if (!_ccMeRetry && !_ccMe) {
                                _ccMeRetry = true;
                                try { chrome.runtime.sendMessage({ type: 'cc_me' }, function (resp) { if (resp && resp.success && resp.ccUid) { _ccMe = resp; try { _renderMeCard(); } catch (e9) {} } }); } catch (e8) {}
                            }
                        });
                    } catch (e) {}
                    return;
                }

                var prov = _ccMe.providers || {};
                var pc = prov.pickcat || null;
                var sq = prov.shequ || null;
                var rows = '';
                /* ── 头部：头像 + 昵称 + 副标题 ── */
                rows += '<div class="cc-me-head">';
                var sqAv = (sq && sq.avatar) || (pc && pc.avatar) || _ccFaceSq || (_ccMe ? '' : ((currentUser && currentUser.avatar) || ''));
                var _headNick = (sq && sq.nickname) || (pc && pc.nickname) || (currentUser && currentUser.nickname) || '';
                /* ★★★ 2026-11-08（用户要求）：卡片头部显示【双头像】——
                   编程猫大头像 + PICKCAT 小头像（与列表双头像同样的叠放样式）。 */
                /* ★ 2026-11-08：大头像多级兑底（providers.shequ 头像缺失时用本地真图），
                   保证双头像两张都真实可见：大=编程猫脸，小=PICKCAT 脸。 */
                var _bigAv2 = (sq && sq.avatar) || _ccFaceSq || (currentUser && currentUser.avatar) || (pc && pc.avatar) || '';
                var _smallAv2 = (pc && pc.avatar) ? pc.avatar : '';
                if (_bigAv2) {
                    rows += '<span style="position:relative;display:inline-block;flex-shrink:0;">' +
                        '<img class="cc-me-av" src="' + _cmSafeImg(_ccAvatarUrl(_bigAv2)) + '"/>' +
                        (_smallAv2 ? '<img src="' + _cmSafeImg(_ccAvatarUrl(_smallAv2)) + '" title="TA 的另一个身份" style="position:absolute;right:-4px;bottom:-4px;width:16px;height:16px;border-radius:50%;opacity:.95;background:#1f2233;box-shadow:0 0 0 2px rgba(16,24,40,.85);object-fit:cover;"/>' : '') +
                        '</span>';
                } else {
                    rows += '<span class="cc-me-av cc-me-av-fb">' + escHtml((_headNick || 'C').charAt(0)) + '</span>';
                }
                /* ★★ 2026-11-07 双身份不分主次：头像始终用在线身份的（sq 在线→编程猫脸；
                   只有 pc → pickcat 脸）；昵称同理；副标题不再出现「已关联」字样。 */
                var _headFace = sq || pc;
                rows += '<div class="cc-me-who"><div class="cc-me-name">' + escHtml((sq && sq.nickname) || (pc && pc.nickname) || (_ccMe ? 'CodeChat 用户' : ((currentUser && currentUser.nickname) || 'CodeChat 用户'))) + '</div>';
                rows += '<div class="cc-me-sub">' + (sq && pc ? '编程猫社区 + PICKCAT 双身份' : (sq ? '编程猫社区' : (pc ? 'PICKCAT 账号' : '当前无在线身份'))) + '</div></div></div>';

                /* ── ID 行：标签列定宽 + 值列自适应 + 复制按钮定宽 ──
                   （旧版 grid-template-columns:auto 1fr auto 会让标签列随内容伸缩，
                     三个值起点参差；uuid 用 break-all 折行还会把「复制」挤出右边缘） */
                rows += '<div class="cc-me-rows">';
                var _sqShow = (sq && sq.uid) || _ccState.legacy || (currentUser && currentUser.legacyId) || '';
                function _ccIdRow(label, value, cls) {
                    if (!value) return '';
                    return '<span class="cc-me-k">' + label + '</span>' +
                        '<span class="cc-me-v ' + (cls || '') + '" title="' + escHtml(value) + '">' + escHtml(value) + '</span>' +
                        '<button class="cc-me-cp" data-copy="' + escHtml(value) + '" aria-label="复制' + escHtml(label) + '">复制</button>';
                }
                if (_sqShow) rows += _ccIdRow('编程猫 ID', _sqShow, '');
                rows += _ccIdRow('CodeChat ID', _ccMe.ccUid || '', 'cc-me-v-id');
                if (pc) rows += _ccIdRow('PICKCAT', pc.uuid || '', 'cc-me-v-uuid');
                rows += '</div>';

                /* ★ 2026-11-05：关联开关（默认开启 = 自动双身份关联照旧）。
                   关闭后服务端会把 providers.pickcat / 第二头像 / pickcat 等级 /
                   pickcat 资料来源 / pickcat 背景 全部隐藏，shequ 只显示编程猫信息。 */
                var _linkOn = _ccMe.linkEnabled !== false;
                var _linkBoth = !!(_ccMe.boundProviders && _ccMe.boundProviders.shequ && _ccMe.boundProviders.pickcat);
                /* ── 状态行：旧版是半透明青色方块 + 灰字，像贴纸 ── */
                if (sq && pc) {
                    rows += '<div class="cc-me-state"><i></i><span>双身份均在线，他人可见「TA 的其他身份」</span></div>';
                } else if (pc) {
                    rows += '<div class="cc-me-state"><i></i><span>PICKCAT 在线；登录编程猫后自动显示双身份</span></div>';
                } else if (sq) {
                    /* ★ 2026-11-05（用户实拍「我退出了 pickcat 登录！还显示我有关联 pickcat！？」）：
                       providers.pickcat 现在跟随【当前登录态】，退登后为 null。
                       但绑定关系还在（boundProviders.pickcat=true），
                       所以文案必须区分两种情况：
                         · 从没绑过 → 引导去关联
                         · 绑过但已退出 → 说明是退登，不是没关联 */
                    var _pcBound = !!(_ccMe && _ccMe.boundProviders && _ccMe.boundProviders.pickcat);
                    rows += '<div class="cc-me-state"><i></i><span>' +
                        (_pcBound
                            ? 'PICKCAT 当前已退出登录，重新登录 pickcat.dao3.fun 即恢复。'
                            : '打开 pickcat.dao3.fun 登录后自动启用 PICKCAT 身份。') +
                        '</span></div>';
                }
                /* ★★ 2026-11-07 用户要求：双身份不分主次，「关联」开关永久移除（不需要）。 */
                card.innerHTML = rows;
                card.querySelectorAll('[data-copy]').forEach(function (b) {
                    b.addEventListener('click', function () {
                        try {
                            navigator.clipboard.writeText(b.getAttribute('data-copy'));
                            b.textContent = '已复制';
                            b.classList.add('cc-me-cp-done');
                            setTimeout(function () { b.textContent = '复制'; b.classList.remove('cc-me-cp-done'); }, 1200);
                        } catch (e2) {}
                    });
                });
                var sl = card.querySelector('#cc-sl-check2');
                if (sl) sl.addEventListener('change', function () { /* showLink 已默认开启（2026-11-01 用户决定），保留空绑定防旧缓存 */ });
                card.style.display = 'block';
                }
                /* ★★★ 2026-11-08（Tabbit 实测修）：用【页面侧 fetch】直连 /api/cc/me，不走 background。
                   SW 的 fetch 因 host_permissions 缺 codechat 域而不带 cookie → 401 → fallback 缺 shequ 资料 → 假卡。
                   页面侧 fetch 实测 200 + providers 双身份齐全（社区端 / 官网端 / pickcat 端均验证）。 */
                /* ★★★ 2026-11-08：走 background cc_me（SW 已改用 chrome.cookies + Authorization，
                   绕开页面 CSP 与 SW cookie 问题）。 */
                /* ★★★ 2026-11-08：页面 fetch 优先（实测 200 + providers 双身份齐全），
                   失败再 sendMessage（background 的 chrome.cookies+Bearer 链路作兑底）。 */
                var _meDone = false;
                function _meAfter(resp) {
                    if (_meDone) return;
                    _meDone = true;
                    if (resp && resp.success) _ccMe = resp;
                    try { _renderMeCard(); } catch (e2) {}
                }
                try {
                    fetch(CC_API + '/cc/me', { credentials: 'include', cache: 'no-store' })
                        .then(function (r) { return r.ok ? r.json() : Promise.reject(new Error('http ' + r.status)); })
                        .then(function (d) { _meAfter(d && d.ccUid ? d : null); })
                        .catch(function () {
                            try {
                                chrome.runtime.sendMessage({ type: 'cc_me' }, function (resp) {
                                    _meAfter(resp);
                                });
                            } catch (e2) { _meAfter(null); }
                        });
                } catch (e3) { try { _renderMeCard(); } catch (e4) {} }
            });
            document.addEventListener('click', function (e) {
                if (card.style.display === 'block' && !card.contains(e.target) && !(e.target.closest && e.target.closest('#cc-me-btn'))) {
                    card.style.display = 'none';
                }
            }, true);
        })();

        // 招募编辑弹窗（全局隐藏）
        var editModal = document.createElement('div');
        editModal.id = 'cm-recruit-edit-modal';
        editModal.style.cssText = 'display:none;position:fixed;top:0;left:0;width:100%;height:100%;background:rgba(0,0,0,0.5);z-index:10000000!important;align-items:center;justify-content:center;';
        document.body.appendChild(editModal);

        document.getElementById('cm-chat-close').onclick = function() {
            chatVisible = false;
            _cmClosing = false;   // wr56：硬关也清动画标志，防 toggle 误判
            chatContainer.style.display = 'none';
            _activeDMUserId = null;
            _renderMainChat();
            _forceScrollBottom(document.getElementById('cm-chat-messages'));
        };

        // === 消息中心铃铛 ===
        var _bell = document.getElementById('cm-notif-bell');
        var _panel = document.getElementById('cm-notif-panel');
        // 把面板挂到 body，避免被聊天窗口 overflow:hidden 裁剪
        if (_panel && _panel.parentElement !== document.body) {
            document.body.appendChild(_panel);
        }
        function _positionNotifPanel() {
            if (!_panel || !_bell) return;
            var rect = _bell.getBoundingClientRect();
            _panel.style.position = 'fixed';
            _panel.style.top = (rect.bottom + 6) + 'px';
            _panel.style.right = (window.innerWidth - rect.right) + 'px';
            _panel.style.left = 'auto';
            _panel.style.bottom = 'auto';
        }
        if (_bell) {
            _bell.onclick = function(e) {
                e.stopPropagation();
                if (!_panel) return;
                if (_panel.style.display === 'block') {
                    _panel.style.display = 'none';
                    return;
                }
                _positionNotifPanel();
                // ★ 2026-09-12：先显示再拉取，并用缓存秒开（否则响应比赋值快时渲染被跳过 → 面板空白）
                _panel.style.display = 'block';
                if (window._cachedNotifications && window._cachedNotifications.length) _renderNotifPanel(window._cachedNotifications);
                pollNotifications(true);
                // 打开即把当前未读标记为已读（UI 上清除红点，服务端稍后同步）
                _notifUnread = 0;
                _updateNotifBadge();
            };
        }
        var _rbtnEl = document.getElementById('cm-reports-btn');
        if (_rbtnEl) {
            _rbtnEl.onclick = function(e) {
                e.stopPropagation();
                _openMyReportsPanel();
            };
        }
        // 点击面板外关闭
        document.addEventListener('click', function(e) {
            if (_panel && _panel.style.display === 'block') {
                if (!_panel.contains(e.target) && e.target !== _bell && !_bell.contains(e.target)) {
                    _panel.style.display = 'none';
                }
            }
        });

        // === 输入框: 发送 + @检测 + 粘贴图片 ===
        var input = document.getElementById('cm-chat-input');
        _ccInitRichInput(input);
        // ★ 2026-09-19：草稿——输入即存（防抖 600ms）+ 每 10 秒自动存一次 + 打开面板时恢复
        (function initDrafts() {
            var _t = null;
            input.addEventListener('input', function() {
                _cmGrowInput();   // ★ 随内容长高
                if (_t) clearTimeout(_t);
                _t = setTimeout(function() { _cmSaveDraft(_cmDraftKey(), input.value); }, 600);
            });
            input.addEventListener('focus', _cmGrowInput);
            _cmGrowInput();
            setInterval(function() { _cmFlushDraft(); }, 10000);
            _cmLoadDrafts(function() { _cmRestoreDraft(); });
            _cmLoadDmPrefs();
        })();
        // ★ 2026-09-19：搜索入口 + 浮层交互
        (function initSearch() {
            var sBtn = document.getElementById('cm-search-btn');
            if (sBtn) sBtn.onclick = _cmOpenSearch;
            var sClose = document.getElementById('cm-search-close');
            if (sClose) sClose.onclick = _cmCloseSearch;
            var sInp = document.getElementById('cm-search-input');
            if (sInp) {
                sInp.onkeydown = function(e) {
                    if (e.key === 'Enter') { e.preventDefault(); _cmRunSearch(); }
                    if (e.key === 'Escape') { _cmCloseSearch(); }
                };
            }
            var sBox = document.getElementById('cm-search-results');
            if (sBox) {
                sBox.onclick = function(e) {
                    var it = e.target.closest ? e.target.closest('.cm-search-item') : null;
                    if (!it) return;
                    var idx = parseInt(it.getAttribute('data-i'), 10);
                    var list = window._cmSearchResults || [];
                    _cmOpenSearchResult(list[idx]);
                };
            }
        })();
        input.onkeydown = function(e) {
            if (_mentionOpen) {
                if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                    e.preventDefault();
                    var items = document.querySelectorAll('#cm-mention-list .cm-mention-item');
                    if (!items.length) return;
                    var cur = document.querySelector('#cm-mention-list .cm-mention-active');
                    var ci = cur ? parseInt(cur.getAttribute('data-index'), 10) : -1;
                    items.forEach(function(x){ x.classList.remove('cm-mention-active'); });
                    var ni = e.key === 'ArrowDown'
                        ? Math.min(items.length - 1, ci + 1)
                        : Math.max(0, ci - 1);
                    items[ni].classList.add('cm-mention-active');
                    items[ni].scrollIntoView({ block: 'nearest' });
                    return;
                }
                if (e.key === 'Escape') { _closeMentionPanel(); return; }
            }
            if (e.key === 'Enter' && e.shiftKey && input && input.getAttribute && input.getAttribute('data-cc-rich') === '1') {
                e.preventDefault();
                _ccRichInsertText(input, '\n');
                return;
            }
            if (e.key === 'Enter' && !e.shiftKey) {
                /* ★ 2026-12-26 修 bug（tabbit 实测 A/B）：抽屉打开时按 Enter 会把消息发出去。
                   原先只挡了 @ 面板（_mentionOpen），完全没判断「+」抽屉是否展开。
                   判定用 data-open（与 _cmTogglePlus 同一权威状态），
                   不能用 display —— 收起动画期间 display 仍是 block，会误判成打开。
                   这里直接查 DOM，不依赖跨作用域的状态变量。 */
                var _plusOpenEl = document.getElementById('cm-plus-drawer');
                if (_plusOpenEl && _plusOpenEl.hasAttribute('data-open')) {
                    e.preventDefault();
                    return;
                }
                e.preventDefault();
                if (_mentionOpen) { _selectMention(); return; }
                /* ★ dev331：消息上限 200 → 2000（客户端与服务端同步放宽）。
                   maxlength 只是 HTML 软约束（粘贴超长/老版本客户端可绕过），
                   真正的保障在这里 + 服务端（两边一致，谁看到的都一样）。 */
                var text = input.value.trim();
                if (text.length > 2000) {
                    text = text.slice(0, 2000).replace(/\[\[(?:q\d{0,3})?$/, '');
                    input.value = text;
                    showToast('消息最长 2000 字，已自动截断');
                }
                /* 待发送托盘的 emoji 以 [[qNN]] 标记附在正文后；空文字也能只发表情 */
                var _emojiMarks = (window.CCShared && typeof window.CCShared.emojiPendingMarkers === 'function') ? window.CCShared.emojiPendingMarkers() : '';
                if (_emojiMarks && text.length + _emojiMarks.length > 2000) {
                    text = text.slice(0, Math.max(0, 2000 - _emojiMarks.length));
                    input.value = text;
                }
                var _sendText = text + _emojiMarks;
                if (!text && !_emojiMarks && !_cmPendingImages.length && !_cmPendingFile) return;
                /* ★ 限流（客户端体验层）：冷却中不发送，显示跑马灯倒计时。
                   服务端同样有 2 秒权威限流，绕过前端也会被拒。 */
                if (_cmInCooldown()) { _cmShowCooldown(); return; }
                if (_cmMutedUntil && (_cmMutedUntil === 0 || _cmMutedUntil > Date.now())) { _cmSetMuted(_cmMutedUntil, _cmMuteReason, _cmMuteType); return; }
                var _selfM = currentUser || { id: '', nickname: '我', avatar: '', level: 0 };
                /* ★ 2026-12-19：PICKCAT 页 currentUser.avatar 为空，改用 _ccMyAvatarNow()
                   取 PICKCAT 头像，否则发送的消息 senderAvatar 为空 → 气泡旁默认占位。 */
                var _myAv = _ccMyAvatarNow();
                var _cmCmid = 'cm_' + Date.now() + '_' + Math.random().toString(36).substr(2,7);
                /* ★ 记下刚发出的内容与时间，供回显时按「时间窗 + 我发的」匹配。
                   脱敏会改写文本（傻逼→***），不能靠 text 精确相等去重。 */
                try {
                    window.__ccLastSent = window.__ccLastSent || [];
                    window.__ccLastSent.push({ at: Date.now(), text: String(text || ''), cid: String(_cmCmid) });
                    if (window.__ccLastSent.length > 8) window.__ccLastSent.shift();
                } catch (eLS) {}
                /* ★ 本地先脱敏：与服务端显示一致，避免「原文 + ***」两条并存 */
                var _maskedText = _ccLocalMask(text) + _emojiMarks;
                var _local = { id: 'local_' + Date.now() + '_' + Math.random().toString(36).substr(2,5), clientMessageId: _cmCmid, senderId: _selfM.id, senderName: _selfM.nickname || '我', senderAvatar: _myAv || _selfM.avatar || '', text: _maskedText, origText: _sendText, time: Date.now(), isMine: true, _localTs: Date.now(), quote: _cmQuote || null };
                /* ★ 纯文件消息允许无文字：把待发送文件挂到乐观气泡上，
                   这样发出去立刻能看到卡片（服务端回传后按 clientMessageId 覆盖）。
                   打 data-pending-file，被 send_rejected(file_*) 时由 handleWSMessage 清掉。 */
                if (_cmPendingFile) _local.file = _cmPendingFile;
                if (_activeDMUserId) {
                    _local.to = _activeDMUserId;
                    _addDMMessage(_local);
                    sendDMMessage(_activeDMUserId, _sendText, '', _cmQuote, _cmPendingFile, _cmCmid);
                    _cmPendingFile = null;
                    _cmRenderPending();
                    if (window.CCShared && typeof window.CCShared.emojiPendingClear === 'function') window.CCShared.emojiPendingClear();
                    input.value = '';
                    _cmGrowInput();
                    _cmSaveDraft(_cmDraftKey(), '');   // ★ 已发送，清掉草稿
                    _cmClearQuote();
                } else {
                    // 立即显示（不等 WS）
                    try { addMessage(_local); } catch(e) {}
                    try {
                        if (!_ccCanSend()) return;
                        chrome.runtime.sendMessage({ type: 'send_chat', text: _sendText, images: _cmPendingImages.slice(), file: _cmPendingFile ? { id: _cmPendingFile.id } : null, quote: _cmQuote, fromPickcat: IS_PICKCAT, clientMessageId: _cmCmid, senderAvatar: _myAv || (currentUser && currentUser.avatar) || '' }, function(resp) {
                            _cmClearQuote();
                            if (resp && resp.success) {
                                input.value = '';
                                _cmPendingImages = [];
                                _cmPendingFile = null;
                                _cmRenderPending();
                                if (window.CCShared && typeof window.CCShared.emojiPendingClear === 'function') window.CCShared.emojiPendingClear();
                                _cmStartCooldown();
                                _cmGrowInput();
                                _cmSaveDraft(_cmDraftKey(), '');   // ★ 已发送，清掉草稿
                                if (resp.queued) {
                                    showToast('网络断开，消息已加入队列，连接恢复后自动发送');
                                }
                            } else {
                                showToast('发送失败: ' + (resp && (resp.msg || resp.error) || '未知原因'));
                            }
                        });
                    } catch(e) {}
                }
            }
        };
        input.oninput = function() { _checkMention(); };

        /* "+" 按钮 = 展开/收起下方抽屉。
           ★ 2026-12-26 用户要求去掉「提某人」那一项：
           在输入框里打 @ 本来就会自动弹出提及面板（见 _checkMention），
           抽屉里再放一个入口纯属重复且让人困惑。 */
        /* 2026-12-28：输入区「＋」旁的 emoji 按钮（用户第 2 条）。
           与「＋」共用同一套 CSS；点开在输入区上方弹「最近 / 全部」表情面板，
           选中把 [[qNN]] 标记插到光标处，发送后由 emojiRichText 渲染成真动图。
           素材只走服务器 + Cache API（见 collab-shared.js）。 */
        var emojiBtn = document.getElementById('cm-emoji-btn');
        if (emojiBtn) emojiBtn.onclick = function (e) {
            if (e) { try { e.preventDefault(); } catch (eX) {} }
            try {
                if (window.CCShared && typeof window.CCShared.emojiInputMenuToggle === 'function') {
                    window.CCShared.emojiInputMenuToggle();
                }
            } catch (eM) {}
        };

        var plusBtn = document.getElementById('cm-plus-btn');
        if (plusBtn) plusBtn.onclick = function (e) {
            if (e) { try { e.preventDefault(); } catch (eX) {} }
            _cmTogglePlus();
        };

        // === 图片：多选 → 上传 → 待发送预览条 → 随文字一起发出 ===
        var imageBtn = document.getElementById('cm-image-btn'); // 已并入抽屉，保留引用做上传态（可能为 null）
        var imageInput = document.getElementById('cm-image-input');
        // 抽屉里「图片」选项 → 触发图片选择
        (function () {
            var imgItem = document.querySelector('.cm-plus-item[data-plus="image"]');
            if (imgItem) imgItem.onclick = function () { _cmClosePlus(); if (imageInput) imageInput.click(); };
        })();
        var _cmPendingImages = [];     /* 已上传待发送的 url */
        /* ★ 2026-12-26 待发送的单个文件附件（与图片分开：一次只能带一个文件，
           因为服务端一条消息只认一个 file 字段）。结构：
           { id, name, size, mime, ext, url, expireAt } —— 全部来自服务端权威返回。 */
        var _cmPendingFile = null;
        /* ★ 2026-12-26 上传中的文件（null = 空闲）。抽屉选完文件会立刻关闭，
           上传态只能靠输入框上方的状态条体现，否则用户以为没反应。 */
        var _cmFileUploading = null;

        /* 待发送预览条 */
        function _cmRenderPending() {
            try {
                var area = document.getElementById('cm-chat-input-area');
                if (!area) return;
                var strip = document.getElementById('cm-pending-strip');
                if (!strip) {
                    strip = document.createElement('div');
                    strip.id = 'cm-pending-strip';
                    strip.style.cssText = 'display:none;flex-wrap:wrap;gap:6px;padding:6px 10px 0;';
                    area.parentNode.insertBefore(strip, area);
                }
                if (!_cmPendingImages.length && !_cmPendingFile && !_cmFileUploading) { strip.style.display = 'none'; strip.innerHTML = ''; return; }
                strip.style.display = 'flex';
                var h = '';
                /* 上传中占位条：抽屉选完会立刻收起，这里必须给出可见进度，
                   否则「选了文件什么都没发生」的观感跟没实现一样。 */
                if (_cmFileUploading) {
                    var _uname = String(_cmFileUploading.name || '文件')
                        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
                        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
                    h += '<span class="cm-pending-file cm-pending-uploading" role="status" aria-live="polite">' +
                        '<svg class="cm-spin" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true">' +
                        '<path d="M12 3a9 9 0 1 0 9 9"/></svg>' +
                        '<span class="cm-pending-file-name">' + _uname + '</span>' +
                        '<span class="cm-pending-file-size">正在上传</span>' +
                        '</span>';
                }
                for (var i = 0; i < _cmPendingImages.length; i++) {
                    var u = _cmPendingImages[i];
                    h += '<span class="cm-pending-cell" style="position:relative;display:inline-block;">' +
                        '<img src="' + u + '" style="width:52px;height:52px;object-fit:cover;border-radius:9px;border:1px solid #8e8e93;display:block;">' +
                        '<button type="button" data-rm="' + i + '" title="移除" style="position:absolute;top:-6px;right:-6px;width:18px;height:18px;' +
                        'border-radius:50%;border:0;background:rgba(0,0,0,.62);color:#fff;font-size:11px;line-height:18px;cursor:pointer;padding:0;">✕</button>' +
                        '</span>';
                }
                /* 待发送文件条：名字 + 大小 + 可移除。不用 emoji，图标沿用卡片里的 SVG。 */
                if (_cmPendingFile) {
                    var _f = _cmPendingFile;
                    var _fname = String((window._cmFixMojibake ? window._cmFixMojibake(_f.name) : _f.name) || '文件')
                        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
                        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
                    var _fsize = Number(_f.size) || 0;
                    var _fszTxt = !_fsize ? '' : (_fsize < 1024 ? _fsize + ' B'
                        : _fsize < 1048576 ? (_fsize / 1024).toFixed(1) + ' KB'
                        : (_fsize / 1048576).toFixed(2) + ' MB');
                    h += '<span class="cm-pending-file">' +
                        '<svg class="cm-pending-file-ic" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" ' +
                        'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
                        '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>' +
                        '<span class="cm-pending-file-name">' + _fname + '</span>' +
                        (_fszTxt ? '<span class="cm-pending-file-size">' + _fszTxt + '</span>' : '') +
                        '<button type="button" class="cm-pending-file-rm" data-rm-file="1" title="移除文件" aria-label="移除文件">' +
                        '<svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true">' +
                        '<line x1="6" y1="6" x2="18" y2="18"/><line x1="18" y1="6" x2="6" y2="18"/></svg>' +
                        '</button>' +
                        '</span>';
                }
                strip.innerHTML = h;
                var _rmf = strip.querySelector('[data-rm-file]');
                if (_rmf) _rmf.onclick = function () { _cmPendingFile = null; _cmRenderPending(); };
                var btns = strip.querySelectorAll('[data-rm]');
                for (var j = 0; j < btns.length; j++) {
                    (function (b) {
                        b.onclick = function () {
                            _cmPendingImages.splice(parseInt(b.getAttribute('data-rm'), 10), 1);
                            _cmRenderPending();
                        };
                    })(btns[j]);
                }
            } catch (e) {}
        }

        /* 上传一张并加入待发送 */
        function _cmUploadOne(file, done) {
            var fd = new FormData();
            fd.append('file', file, file.name || ('pasted_' + Date.now() + '.png'));
            return fetch(CC_API + '/codemao/chat/upload', { method: 'POST', credentials: 'include', body: fd })
                .then(function (r) { return r.json(); })
                .then(function (data) {
                    if (data && (data.success && data.url || (data.file && data.file.url))) {
                        return data.url || data.file.url;
                    }
                    throw new Error((data && data.msg) || '上传失败');
                });
        }

        /* ══ 文件附件（与图片不同：独立接口、单文件、8MB、白名单）══
           ★ 2026-12-26：接口与图片不一样，别混用：
             · 路径是 CC_API + '/chat/upload'（图片是 /codemao/chat/upload）
             · 返回字段在顶层：{ success, id, name, size, mime, ext, url, expireAt }
               （图片才是 data.file.url）
             · 下载域名是 codechat.com.cn，不是 api 子域 */
        /* ★ 2026-12-26 用户要求扩表：pdf / excel / 常见代码文件都要能发。
           分三类便于 UI 分组与图标取色；服务端白名单由勾勾同步放宽。 */
        var _CM_FILE_DOC = ['doc', 'docx', 'pdf', 'xls', 'xlsx', 'csv', 'ppt', 'pptx'];
        /* 代码文件：只收「文本源码」。刻意不含 sh/bat/ps1/cmd 这类能被系统当程序执行的脚本
           —— 用户早前定过硬约束「严禁 exe、ps1 等可执行文件」，这条不放宽。 */
        var _CM_FILE_CODE = ['js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'py', 'java', 'c', 'h', 'cpp',
            'cc', 'hpp', 'cs', 'go', 'rs', 'rb', 'php', 'swift', 'kt', 'lua',
            'html', 'htm', 'css', 'scss', 'less', 'json', 'yml', 'yaml', 'toml', 'xml', 'sql',
            'vue', 'svelte'];
        var _CM_FILE_MEDIA = ['mp4', 'mp3', 'md', 'markdown', 'bcm', 'bcm4', 'txt'];
        var _CM_FILE_EXTS = [].concat(_CM_FILE_DOC, _CM_FILE_CODE, _CM_FILE_MEDIA);
        var _CM_FILE_MAX = 8 * 1024 * 1024;
        /* 文件选择窗口里的类型过滤：让系统对话框直接把不支持的类型灰掉，
           而不是等用户选完再弹「不支持」—— 用户明确要求「在文件窗口内就做限制」。
           注意：accept 只是 UI 提示，用户仍可切「所有文件」，所以 onchange 里的校验必须保留。 */
        function _cmAcceptAttr() {
            var p = [];
            for (var i = 0; i < _CM_FILE_EXTS.length; i++) p.push('.' + _CM_FILE_EXTS[i]);
            return p.join(',');
        }
        /* ★ 2026-12-26 用户实测「文件名直接乱码」：中文名显示成 ç□½é¹èµ…，
           这是 UTF-8 字节被当成 latin1 解码的典型结果（后端读 multipart 文件名时
           用 latin1 解了 Buffer）。前端兜底修复：把 Latin-1 码位序列按字节还原成
           UTF-8 再解码一次；解不出来（非法序列）就原样返回，绝不弄坏本来就正常的名字。 */
        function _cmFixMojibake(name) {
            var s = String(name == null ? '' : name);
            if (!s) return s;
            /* 纯 ASCII 或本来就含中文/正常 Unicode 的直接放过 */
            if (!/[^\x00-\x7F]/.test(s)) return s;
            if (/[\u4e00-\u9fa5\u3040-\u30ff]/.test(s)) return s;
            try {
                /* 只在每个字符都落在 Latin-1 区间时才尝试还原 */
                for (var i = 0; i < s.length; i++) {
                    if (s.charCodeAt(i) > 0xFF) return s;
                }
                var bytes = new Uint8Array(s.length);
                for (var j = 0; j < s.length; j++) bytes[j] = s.charCodeAt(j);
                var fixed = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
                /* 还原后必须真的含非 Latin-1 字符，否则可能只是普通的西欧文件名 */
                return /[^\x00-\xFF]/.test(fixed) ? fixed : s;
            } catch (e) { return s; }
        }
        /* _cmRenderPending / _cmFilesHtml 在别的作用域，挂到 window 上共用 */
        window._cmFixMojibake = _cmFixMojibake;
        function _cmFileExtOf(name) {
            var n = String(name || '');
            var i = n.lastIndexOf('.');
            return i >= 0 ? n.slice(i + 1).toLowerCase() : '';
        }
        /* 后端错误码 → 人话。未知码回落服务端 msg，再回落通用文案。 */
        function _cmFileErrText(code, fallback) {
            var M = {
                file_too_large: '文件超过 8MB 上限',
                file_type_rejected: '不支持这种文件类型',
                file_mime_rejected: '文件类型与内容不符',
                file_content_rejected: '文件内容校验未通过（疑似可执行文件改名）',
                file_invalid: '文件无效',
                rate_limited: '上传太频繁，请稍候再试',
                storage_quota_exceeded: '存储空间不足，请先清理',
                unauthorized: '登录已失效，请重新登录',
                file_already_used: '该文件已被发送过'
            };
            return M[String(code || '')] || fallback || '文件上传失败';
        }
        function _cmUploadFile(file) {
            var fd = new FormData();
            fd.append('file', file, file.name || ('file_' + Date.now()));
            return fetch(CC_API + '/chat/upload', { method: 'POST', credentials: 'include', body: fd })
                .then(function (r) {
                    return r.json().then(
                        function (d) { return { ok: r.ok, status: r.status, d: d || {} }; },
                        function () { return { ok: r.ok, status: r.status, d: {} }; }
                    );
                })
                .then(function (res) {
                    var d = res.d || {};
                    if (res.ok && d && d.success !== false && d.id) return d;
                    /* 413 有时被 nginx 直接拦（无 JSON 体），此时按状态码兜底 */
                    var _code = d.code || (res.status === 413 ? 'file_too_large' : '');
                    var err = new Error(_cmFileErrText(_code, d.msg || d.error));
                    err.code = d.code || '';
                    throw err;
                })
                .catch(function (err) {
                    /* 网络层失败（断网/CORS/超时）没有 code，给一句人话，别让用户看到 TypeError */
                    if (err && err.code === undefined && !/[\u4e00-\u9fa5]/.test(String(err.message || ''))) {
                        var e2 = new Error('网络异常，文件上传失败，请检查网络后重试');
                        e2.code = '';
                        throw e2;
                    }
                    throw err;
                });
        }
        // 统一的图片发送入口（选文件与粘贴图片共用）
        function _sendImageFile(file) {
            if (!file) return;
            if (_cmMutedUntil && (_cmMutedUntil === 0 || _cmMutedUntil > Date.now())) { _cmSetMuted(_cmMutedUntil, _cmMuteReason, _cmMuteType); return; }
            var _okType = /^image\//.test(file.type || '') || /\.(png|jpe?g|gif|webp|bmp)$/i.test(file.name || '');
            if (!_okType) { showToast('请选择图片文件'); return; }
            // 上限改为 8MB(与 server 一致，前端先提示避免 413)
            if (file.size > 8 * 1024 * 1024) { showToast('图片大小不能超过 8MB'); return; }
            // 不修改 textContent（会清掉 SVG），改用 disabled + 透明度表示上传中
            if (imageBtn) {
                imageBtn.disabled = true;
                imageBtn.style.opacity = '0.5';
                imageBtn.style.cursor = 'wait';
            }
            var fd = new FormData();
            fd.append('file', file, file.name || ('pasted_' + Date.now() + '.png')); // multer 字段名(必须用 'file')
            fetch(CC_API + '/codemao/chat/upload', { method: 'POST', credentials: 'include', body: fd })
                .then(function(r) { return r.json(); })
                .then(function(data) {
                    if (data && (data.success && data.url || (data.file && data.file.url))) {
                        var _url = data.url || data.file.url;
                        // 乐观更新：先在本地立即追加图片消息，WS 回来时按 image url 去重/合并
                        var _self = currentUser || { id: '', nickname: '我', avatar: '' };
                        var _myAvImg = _ccMyAvatarNow();
                        var _imgCmid = 'cm_' + Date.now() + '_' + Math.random().toString(36).substr(2,7);
                        var _localMsg = {
                            id: 'local_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5),
                            clientMessageId: _imgCmid,
                            senderId: _self.id,
                            senderName: _self.nickname || '我',
                            senderAvatar: _myAvImg || _self.avatar || '',
                            text: '',
                            image: _url,
                            to: _activeDMUserId || '',
                            time: Date.now(),
                            isMine: true,
                            quote: _cmQuote || null
                        };
                        if (_activeDMUserId) {
                            _addDMMessage(_localMsg);
                        } else {
                            addMessage(_localMsg);
                        }
                        // 实际发送
                        if (_activeDMUserId) {
                            sendDMMessage(_activeDMUserId, '', _url, _cmQuote, null, _imgCmid);
                            _cmClearQuote();
                        } else {
                            try {
                                if (!_ccCanSend()) return;
                                chrome.runtime.sendMessage({ type: 'send_chat', text: '', image: _url, quote: _cmQuote, clientMessageId: _imgCmid, senderAvatar: _ccMyAvatarNow() || (currentUser && currentUser.avatar) || '' }, function(resp) {
                                    if (resp && !resp.success) showToast('发送失败: ' + ((resp && (resp.msg || resp.error)) || '未知原因'));
                                });
                                _cmClearQuote();
                            } catch(err) { showToast('发送失败'); }
                        }
                    } else {
                        showToast('上传失败: ' + ((data && data.msg) || '未知错误'));
                    }
                })
                .catch(function() { showToast('网络错误,图片上传失败'); })
                .finally(function() {
                    // 恢复：只清 disabled / 样式，innerHTML（含 SVG）保持不动
                    if (imageBtn) {
                        imageBtn.disabled = false;
                        imageBtn.style.opacity = '';
                        imageBtn.style.cursor = '';
                    }
                });
        }
        // 图片输入：多选上传（按钮已并入抽屉，onclick 由抽屉项触发）
        if (imageInput) {
            imageInput.onchange = function(e) {
                /* ★ 多选：全部上传进待发送条，随下一条文字消息一起发出 */
                var files = (e.target.files && e.target.files.length) ? Array.prototype.slice.call(e.target.files) : [];
                if (!files.length) { imageInput.value = ''; return; }
                if (_cmPendingImages.length + files.length > 9) { showToast('一次最多 9 张图片'); imageInput.value = ''; return; }
                if (imageBtn) { imageBtn.disabled = true; imageBtn.style.opacity = '0.5'; }
                var ok = 0, done = 0;
                var next = function () {
                    if (done >= files.length) {
                        if (imageBtn) { imageBtn.disabled = false; imageBtn.style.opacity = ''; }
                        imageInput.value = '';
                        _cmRenderPending();
                        if (ok) showToast('已添加 ' + ok + ' 张，输入文字后一起发送');
                        return;
                    }
                    var f = files[done++];
                    var _okType = /^image\//.test(f.type || '') || /\.(png|jpe?g|gif|webp|bmp)$/i.test(f.name || '');
                    if (!_okType || f.size > 8 * 1024 * 1024) { next(); return; }
                    _cmUploadOne(f).then(function (url) {
                        _cmPendingImages.push(url); ok++;
                    })['catch'](function (err) {
                        showToast('上传失败: ' + (err.message || '未知错误'));
                    }).then(next);
                };
                next();
            };
            // ★ 2026-09-12：支持“复制图片 → Ctrl+V 直接发送”（截图 / 网页图片 / 图片文件均可）
            var _pasteHost = document.getElementById('cm-chat-input-area') || document;
            _pasteHost.addEventListener('paste', function(e) {
                var cb = e.clipboardData || window.clipboardData;
                if (!cb) return;
                var f = null;
                try {
                    if (cb.files && cb.files.length) {
                        for (var i = 0; i < cb.files.length; i++) {
                            if (/^image\//.test(cb.files[i].type || '')) { f = cb.files[i]; break; }
                        }
                    }
                    if (!f && cb.items) {
                        for (var j = 0; j < cb.items.length; j++) {
                            if (cb.items[j].kind === 'file' && /^image\//.test(cb.items[j].type || '')) { f = cb.items[j].getAsFile(); break; }
                        }
                    }
                } catch(err) {}
                if (!f) return; // 非图片：保持默认文本粘贴
                e.preventDefault();
                e.stopPropagation();
                _sendImageFile(f);
            }, true);
        }

        /* === "+" 抽屉：微信/QQ 输入栏样式 —— 面板在输入框**下方**展开，
               把输入区整体撑高、消息区被顶上去，而不是浮层盖住消息。
               ★ 2026-12-26 用户明确要求「上拉，把输入框顶起来」，去掉遮罩浮层方案。 === */
        var _CM_PLUS_MS = 260;   /* 抽屉展开动画时长（CSS cmPlusDrawerIn），用于展开后归位 */
        var _CM_PLUS_OUT_MS = 180; /* 收起动画时长（CSS cmPlusDrawerOut），比展开快 */
        var _cmPlusHideTimer = null;   /* 收起动画结束才 display:none；必须能取消，
                                          否则「快速收起又打开」时旧定时器会把刚展开的抽屉关掉 */
        function _cmClosePlus() {
            var drawer = document.getElementById('cm-plus-drawer');
            var btn = document.getElementById('cm-plus-btn');
            if (!drawer) return;
            if (drawer.style.display === 'none' || !drawer.style.display) {
                if (btn) btn.setAttribute('aria-expanded', 'false');
                return;
            }
            /* 先播退出动画再隐藏：否则 display:none 会立刻掐断动画，看着像瞬间消失 */
            drawer.removeAttribute('data-open');
            drawer.setAttribute('data-closing', '1');
            if (btn) btn.setAttribute('aria-expanded', 'false');
            if (_cmPlusHideTimer) { clearTimeout(_cmPlusHideTimer); }
            _cmPlusHideTimer = setTimeout(function () {
                _cmPlusHideTimer = null;
                /* 期间若已被重新打开（data-open 回来了），就不要隐藏 */
                if (drawer.hasAttribute('data-open')) { drawer.removeAttribute('data-closing'); return; }
                drawer.style.display = 'none';
                drawer.removeAttribute('data-closing');
            }, _CM_PLUS_OUT_MS);
            /* 面板收起后消息区可用高度变大，把视图拉回底部，别留一段空白 */
            try {
                var c = document.getElementById('cm-chat-messages');
                if (c) setTimeout(function () { c.scrollTop = c.scrollHeight; }, _CM_PLUS_OUT_MS);
            } catch (eS) {}
        }
        function _cmTogglePlus() {
            var drawer = document.getElementById('cm-plus-drawer');
            var btn = document.getElementById('cm-plus-btn');
            if (!drawer) return;
            /* 判定标准必须是 data-open，不能用 display：
               收起动画播放期间 display 仍是 block（等动画跑完才置 none），
               用 display 判断会把「收起中再点一次」误判成「已打开」而再关一次，
               结果是快速双击永远打不开。 */
            var open = drawer.hasAttribute('data-open');
            if (open) { _cmClosePlus(); return; }
            /* 收起动画还没跑完就重新点开：先撤掉 closing，别让两个动画打架 */
            if (_cmPlusHideTimer) { clearTimeout(_cmPlusHideTimer); _cmPlusHideTimer = null; }
            drawer.removeAttribute('data-closing');
            drawer.style.display = 'block';
            drawer.setAttribute('data-open', '1');
            if (btn) btn.setAttribute('aria-expanded', 'true');
            /* 展开后消息区被压缩，同样拉到底，保证最后一条消息可见。
               要等展开动画跑完再滚，否则 max-height 还在动，滚到的不是最终位置。 */
            try {
                var c = document.getElementById('cm-chat-messages');
                if (c) setTimeout(function () { c.scrollTop = c.scrollHeight; }, _CM_PLUS_MS);
            } catch (eS2) {}
        }
        // Esc 收起抽屉（不再有遮罩，点击外部不关闭，符合微信/QQ 习惯）
        document.addEventListener('keydown', function (e) {
            if (e.key === 'Escape') {
                var drawer = document.getElementById('cm-plus-drawer');
                if (drawer && drawer.style.display && drawer.style.display !== 'none') _cmClosePlus();
            }
        });
        // 抽屉里「文件」选项 → 触发文件选择（允许的文件类型与大小由后端校验，前端先提示）
        (function () {
            var fileItem = document.querySelector('.cm-plus-item[data-plus="file"]');
            var fileInput = document.getElementById('cm-file-input');
            if (fileItem && fileInput) {
                /* ★ 2026-12-26 用户要求「在文件窗口内就要做限制，不要等选完才说不可以选」：
                   给 input 设 accept，系统文件对话框会直接把不支持的类型灰掉。
                   accept 只是 UI 提示（用户仍可切「所有文件」），所以下面 onchange 的校验必须保留。 */
                try { fileInput.setAttribute('accept', _cmAcceptAttr()); } catch (eAcc) {}
                fileItem.onclick = function () {
                    if (_cmFileUploading) { showToast('文件正在上传，请稍候'); return; }
                    _cmClosePlus();
                    fileInput.click();
                };
                /* ★ 2026-12-26 上传链路（此前只有 click()，选了文件什么都不发生）。
                   前端先做白名单 + 8MB 预检，避免白传一趟；真正的拦截仍在服务端。 */
                fileInput.onchange = function (e) {
                    var f = (e.target.files && e.target.files[0]) || null;
                    /* 立刻把 input 值留着直到处理完，但无论走哪条分支最终都要清空，
                       否则同一个文件第二次选不会触发 change。 */
                    if (!f) { fileInput.value = ''; return; }
                    if (_cmFileUploading) { showToast('文件正在上传，请稍候'); fileInput.value = ''; return; }
                    /* ★ 2026-12-26 用户反馈「已插入一个文件后再选一个直接把它替换掉了」。
                       一条消息只允许一个文件 —— 但不能再「静默替换」，
                       必须明确提示并保留原有的那个，让用户自己先移除再选。 */
                    if (_cmPendingFile) {
                        showToast('一条消息只能带 1 个文件，请先移除已选的文件');
                        fileInput.value = '';
                        return;
                    }
                    var _ext = _cmFileExtOf(f.name);
                    if (_CM_FILE_EXTS.indexOf(_ext) < 0) {
                        showToast('不支持这种文件类型，仅支持 doc/docx/mp4/mp3/md/markdown/bcm/bcm4/txt');
                        fileInput.value = '';
                        return;
                    }
                    if (!f.size) {
                        showToast('空文件不能发送');
                        fileInput.value = '';
                        return;
                    }
                    if (f.size > _CM_FILE_MAX) {
                        showToast('文件超过 8MB 上限');
                        fileInput.value = '';
                        return;
                    }
                    if (_cmMutedUntil && (_cmMutedUntil === 0 || _cmMutedUntil > Date.now())) {
                        _cmSetMuted(_cmMutedUntil, _cmMuteReason, _cmMuteType);
                        fileInput.value = '';
                        return;
                    }
                    /* 上传中：只改 disabled + 透明度，绝不动 innerHTML（会清掉 SVG） */
                    var _fi = document.querySelector('.cm-plus-item[data-plus="file"]');
                    if (_fi) { _fi.style.opacity = '0.5'; _fi.style.pointerEvents = 'none'; }
                    _cmFileUploading = { name: f.name || '文件' };
                    _cmRenderPending();
                    _cmUploadFile(f).then(function (d) {
                        _cmPendingFile = {
                            id: String(d.id),
                            name: String(d.name || f.name || '文件'),
                            size: Number(d.size) || f.size || 0,
                            mime: String(d.mime || f.type || ''),
                            ext: String(d.ext || _ext),
                            url: String(d.url || ''),
                            expireAt: Number(d.expireAt) || 0
                        };
                        showToast('已添加文件，输入文字或直接发送');
                    })['catch'](function (err) {
                        var _msg = (err && err.message) ? err.message : '文件上传失败，请重试';
                        showToast(_msg);
                    }).then(function () {
                        if (_fi) { _fi.style.opacity = ''; _fi.style.pointerEvents = ''; }
                        _cmFileUploading = null;
                        _cmRenderPending();
                        fileInput.value = '';
                    });
                };
            }
        })();
        // 抽屉里「全站搜索」选项 → 打开搜索浮层
        (function () {
            var sItem = document.querySelector('.cm-plus-item[data-plus="search"]');
            if (sItem) sItem.onclick = function () { _cmClosePlus(); _cmOpenSearch(); };
        })();
        /* ★★★ 2026-12-26 修「点积木没反应、发不了积木」：
            根因 —— MYB / toast / sendBlock 都定义在文件末尾的 IIFE（约 12830 行）里，
            而这段抽屉代码在面板 IIFE 内，作用域里没有这三个名字。
            onclick 一执行就抛 ReferenceError，被浏览器吞掉，所以点击毫无反应。
            修法：这里只调用末尾 IIFE 暴露的 window._cmPickMyblocks，
            picker / sendBlock 的真实逻辑留在有 MYB 的那个作用域。 */
        (function () {
            var bItem = document.querySelector('.cm-plus-item[data-plus="myblocks"]');
            if (!bItem) return;
            bItem.onclick = function (e) {
                if (e) { try { e.preventDefault(); e.stopPropagation(); } catch (eX) {} }
                _cmClosePlus();
                if (typeof window._cmPickMyblocks === 'function') {
                    try { window._cmPickMyblocks(); } catch (eP) {
                        try { showToast('积木面板打开失败'); } catch (eT2) {}
                    }
                    return;
                }
                /* 末尾 IIFE 尚未执行完（插件首次注入的很短时间内）→ 稍后重试一次 */
                setTimeout(function () {
                    if (typeof window._cmPickMyblocks === 'function') {
                        try { window._cmPickMyblocks(); } catch (eR) {}
                    } else {
                        try { showToast('积木组件还没加载好，请稍后再试'); } catch (eT) {}
                    }
                }, 300);
            };
        })();

        // 面板内搜索框
        var panelSearch = document.getElementById('cm-mention-search');
        if (panelSearch) panelSearch.oninput = function() { _renderMentionPanel(); };

        // 点击面板外部关闭
        document.addEventListener('click', function(e) {
            if (!_mentionOpen) return;
            var panel = document.getElementById('cm-mention-panel');
            if (panel && !panel.contains(e.target) && e.target.id !== 'cm-mention-btn') _closeMentionPanel();
        });

        // === 事件委托 ===
        // 图片点击放大（事件委托，避免内联 onclick 跨 isolated/main world 找不到 showImagePreview）
        chatContainer.addEventListener('click', function(e) {
            var img = e.target.closest && e.target.closest('.cm-msg-image');
            if (img && img.src) {
                e.stopPropagation();
                try { if (typeof showImagePreview === 'function') showImagePreview(img.src); } catch(_) {}
            }
        });

        var onlineUsersEl = document.getElementById('cm-online-users');
        /* ★ dev305：记住用户主动滚动的位置。
           列表重建（WS 推送 / DM 数据变化）后要恢复到用户看到的位置，
           而不是弹回顶部。 */
        try {
            onlineUsersEl.addEventListener('scroll', function () {
                onlineUsersEl._cmUserScrolled = onlineUsersEl.scrollTop || 0;
            }, { passive: true });
            onlineUsersEl.addEventListener('wheel', function () {
                onlineUsersEl._cmUserScrolled = onlineUsersEl.scrollTop || 0;
            }, { passive: true });
            onlineUsersEl.addEventListener('touchmove', function () {
                onlineUsersEl._cmUserScrolled = onlineUsersEl.scrollTop || 0;
            }, { passive: true });
        } catch (e) {}
        onlineUsersEl.addEventListener('click', function(e) {
            var item = e.target.closest('.cm-online-item');
            if (!item) return;
            var uid = item.getAttribute('data-uid');
            var uname = item.getAttribute('data-uname');
            var uavatar = item.getAttribute('data-uavatar');
            var ustatus = item.getAttribute('data-status') || '';
            if (!uid) return;
            /* ★ dev344：点击自己一律忽略 —— 旧代码只做 uid===currentUser.id 严格相等，
               列表 data-uid 是 ccUid、currentUser.id 是 shequ uid 时判不出是自己
               ⇒ 弹出菜单 → 点「打开主页」跳编程猫 + 点「私聊」反复弹「不能和自己私聊」。
               改用 _ccIsMe 认全部身份形态。 */
            try { if (_ccIsMe(uid)) return; } catch (eMe) { if (uid === currentUser.id) return; }
            if (!uname || uname === '?') console.error('[CM] 点击的用户缺少昵称! uid:', uid);
            /* ★★★★★ dev310：把【完整用户对象】传给菜单。
               旧代码只传 { id, nickname, avatar, status } ⇒ 菜单里的
               _ccTripleIds(u) 拿不到 u.bcmId / u.pcUuid
               ⇒ 「编程猫」「pickcat」两行永远是 —，只有 CodeChat 行有值。
               现在从用户列表里查出完整记录（含三 id）一起传进去。 */
            var _full = null;
            try { _full = _ccFindUserById(uid); } catch (eFU2) {}
            var _menuUser = {
                id: uid, nickname: uname || '?', avatar: uavatar || '', status: ustatus
            };
            if (_full) {
                ['bcmId', 'pcUuid', 'ccUid', 'legacyUid', 'level', 'pc'].forEach(function (k) {
                    if (_full[k] !== undefined && _full[k] !== null && _full[k] !== '') _menuUser[k] = _full[k];
                });
            }
            showUserMenu(_menuUser, e);
        });

        // ★ 2026-11-05：关于区里的「重新看一遍引导」入口
        var onboardingBtn = document.getElementById('cm-open-onboarding');
        if (onboardingBtn) {
            onboardingBtn.onclick = function () { _ccOpenOnboarding(); };
        }

        // 版本号点击切换关于
        var verBadge = document.getElementById('cm-version-badge');
        if (verBadge) {
            verBadge.style.cursor = 'pointer';
            verBadge.onclick = function() {
                var about = document.getElementById('cm-about-section');
                if (about) {
                    var show = about.style.display === 'none';
                    about.style.display = show ? 'block' : 'none';
                    if (show) {
                        // 设置已迁移到 popup 弹窗
                    }
                }
            };
        }

        // 等级头衔设置已迁移到 popup 弹窗

        // === 协作者招聘: Tab切换 ===
        initRecruitTabs();

        if (!_wsListenerAttached) {
            chrome.runtime.onMessage.addListener(function(msg, sender, sendResponse) {
                if (msg.type === 'cc_patch_signature') { _ccPatchSignature(msg, sendResponse); return true; }
            if (msg.type === 'cc_follow_status_local') { _ccFollowStatusLocal(msg, sendResponse); return true; }
                /* 旧版 recruitment_refresh_invite_codes 的本地替代：在编程猫官方页内用浏览器自有登录态直连官方接口，
                   cookie 不交给 background、不上传到 CodeChat；PICKCAT / 官网页面不适用时明确跳过。 */
                if (msg.type === 'cc_refresh_invite_codes_local') {
                    try {
                        if (IS_PICKCAT || IS_CODECHAT_SITE) { sendResponse({ success: false, skipped: true, msg: '当前页面不是编程猫社区，已跳过邀请码刷新' }); return true; }
                        if (!currentUser || !currentUser.id) { sendResponse({ success: false, msg: '编程猫未登录，无法本地刷新邀请码' }); return true; }
                        refreshInviteCodes(true, 1);
                        sendResponse({ success: true, started: true, local: true });
                    } catch (eLocal) { try { sendResponse({ success: false, msg: String(eLocal && eLocal.message || eLocal) }); } catch (e2) {} }
                    return true;
                }
                if (msg.type === 'ws_message') handleWSMessage(msg.data);
                /* ★ 2026-11-07 R1：后台拒发原因 → 页面 toast（退出 pickcat 后发消息不再静默失败） */
                if (msg.type === 'cc_pc_denied_toast') { try { showToast(msg.msg || '无法以该身份发言'); } catch (e) {} _ccDropPending(msg.text); }

                /* ★ 后端要求 2FA 密码才能签发 token → 弹验证框
                   这是「登录态失效后重新验证」的正规入口：
                   用户输完密码，background 会带着它重发签发请求。 */
                if (msg.type === 'cc_need_twofa_pwd') {
                    try { _cc2faAskPasswordInline(); } catch (e) {}
                }
                if (msg.type === 'cc_caps_update') {
                    /* ★ 2026-11-08：服务端主动推权威登录态 + 身份资料 → 立即更新门禁与身份卡数据 */
                    try {
                        var _cv = msg.caps || {};
                        if (_cv.loginState) {
                            _ccStateCache = { at: Date.now(), state: String(_cv.loginState) };
                            _ccCaps = _ccCaps || {};
                            _ccCaps.loginState = _cv.loginState;
                            _ccCaps.canChat = _cv.canChat;
                        }
                        if (msg.providers) {
                            try { chrome.storage.local.set({ cc_providers: msg.providers }); } catch (e2) {}
                        }
                    } catch (e) {}
                }
                if (msg.type === 'cc_caps_denied_toast') { try { showToast(msg.msg || '已退出登录，无法以该身份发言'); } catch (e) {} _ccDropPending(msg.text); }
                // ★ 2026-09-25：开源积木「获取」后自动放入编辑器（bg → 此处 → cc-main-bridge op:insert）
                if (msg.type === 'osb_insert') {
                    try {
                        window.postMessage({ __cc: 1, from: 'cc-relay', op: 'insert', xml: String(msg.xml || ''), vars: msg.vars || [] }, '*');
                    } catch (e) {}
                }
                // ★ 2026-09-13：后台推来的“本机状态提示” → 立即更新自己那一行（同浏览器毫秒级）
                if (msg.type === 'status_hint' && currentUser && String(msg.userId) === String(currentUser.id)) {
                    try { _ccLog('hint', msg.status); _optimisticSelfStatus(msg.status); } catch(e) {}
                }
                if (msg.type === 'ws_status') updateWsStatusIndicator(msg.status);
                if (msg.type === 'version_update') handleVersionUpdate(msg);
                /* ★ dev310：设置页改了聊天按钮 X/Y 坐标 ⇒ 立即应用到本页 */
                if (msg.type === 'cc_toggle_pos_changed') {
                    try {
                        var _tg = document.getElementById('cm-chat-toggle');
                        if (!_tg) return;
                        var _p = msg.pos;
                        if (!_p || typeof _p.left !== 'number') {
                            /* null = 恢复默认（左下角） */
                            _tg.style.left = ''; _tg.style.top = '';
                            _tg.style.right = ''; _tg.style.bottom = '';
                            _tg._ccPosReady = false;
                            try { localStorage.removeItem('cc_toggle_pos'); } catch (eR2) {}
                            return;
                        }
                        _tg.style.left = Math.max(0, Math.min(window.innerWidth - 60, _p.left)) + 'px';
                        _tg.style.top = Math.max(0, Math.min(window.innerHeight - 60, _p.top)) + 'px';
                        _tg.style.right = 'auto';
                        _tg.style.bottom = 'auto';
                        _tg._ccPosReady = true;
                        try { localStorage.setItem('cc_toggle_pos', JSON.stringify(_p)); } catch (eS2) {}
                    } catch (eTP) {}
                }
                if (msg.type === 'k4_recall_request') handleK4RecallRequest(msg);
                if (msg.type === 'k4_recall_response') handleK4RecallResponse(msg);
                if (msg.type === 'refresh_badge_setting') {
                    _showBadge = msg.showBadge !== false;
                    if (_activeDMUserId) {
                        var targetUser = { id: _activeDMUserId };
                        var info = _getDMContactInfo(_activeDMUserId);
                        targetUser.nickname = info.nickname;
                        targetUser.avatar = info.avatar;
                        _renderDMPanel(targetUser);
                    } else { _renderMainChat(); }
                    fetchOnlineUsers();
                }
                // ★ 启动自动检测：后台在浏览器启动时请求立刻检测一次（忽略“本会话已跳过”）
                if (msg.type === 'invite_refresh_now') {
                    try { window._cmRefreshing = false; _refreshDoneThisSession = false; } catch(e) {}
                    refreshInviteCodes(false);
                }
                // ★ 2026-09-19：popup 里点用户 → 直接打开对应的私聊面板
                // 回 {ok:true} 给 background，它拿不到回执会重试（页面刚开/没加载完/没焦点都能拖到）
                if (msg.type === 'open_dm' && msg.user && msg.user.id) {
                    try {
                        if (!document.getElementById('cm-chat-toggle')) injectUI();
                        openDMPanel({ id: String(msg.user.id), nickname: msg.user.nickname || '', avatar: msg.user.avatar || '' });
                        // ★ 2026-09-21：只有面板真的显示出来才回 ok，否则让 background 继续重试
                        var _shown = _cmPanelVisible() && chatContainer.classList.contains('cm-open') && String(_activeDMUserId || '') === String(msg.user.id);
                        try { sendResponse({ ok: _shown, msg: _shown ? '' : 'panel not visible' }); } catch(e) {}
                    } catch(e) {
                        try { sendResponse({ ok: false, msg: (e && e.message) || 'open failed' }); } catch(e2) {}
                    }
                    return;
                }
                // ★ 2026-09-19：background 让我们「跳到某条社区消息」（全局搜索点的是社区私聊/公共频道）
                if (msg.type === 'cm_jump_message' && msg.payload) {
                    try {
                        if (!document.getElementById('cm-chat-toggle')) injectUI();
                        _cmGotoSearchTarget(msg.payload);
                        try { sendResponse({ ok: true }); } catch(e) {}
                    } catch(e) {
                        try { sendResponse({ ok: false, msg: (e && e.message) || 'jump failed' }); } catch(e2) {}
                    }
                    return;
                }
                // 官网(无编程猫cookie的页面)请求加入协作 → 由本 content script(在编程猫页面上)用本人登录态直连完成
                if (msg.type === 'recruitment_join_browser') {
                    joinRecruitBrowser(msg.inviteCode, msg.workId, msg.userId).then(function(result) {
                        try { chrome.runtime.sendMessage({ type: 'recruitment_join_done', _cbId: msg._cbId, result: result }); } catch(e) {}
                    });
                }
                // 官网(无编程猫cookie的页面)请求发布招募 → 由本 content script(在编程猫页面上)用本人登录态直连完成
                if (msg.type === 'recruitment_create_browser') {
                    createRecruitPostBrowser(msg.postData).then(function(result) {
                        try { chrome.runtime.sendMessage({ type: 'recruitment_create_done', _cbId: msg._cbId, result: result }); } catch(e) {}
                    });
                }
                // ★ 2026-10-17：官网「从我的背包获取」→ 本页用本人登录态拉背包分组+素材（K4 同款接口）
                if (msg.type === 'backpack_list_browser') {
                    (function () {
                        function _arr(j) { if (Array.isArray(j)) return j; if (!j) return []; return j.items || j.groups || j.list || j.data || []; }
                        function _done(res) { try { chrome.runtime.sendMessage({ type: 'backpack_list_done', _cbId: msg._cbId, result: res }); } catch (e) {} }

                        /* ★ 2026-10-17：从 bcmp 里解析角色名 + 积木摘要（纯数据，无编辑器依赖）。
                           bcmp 是纯 JSON，theatre.entity.name 就是角色名。
                           creation.bcmcdn.com 带 access-control-allow-origin: *，
                           内容脚本在 shequ.codemao.cn 页面里也能直接 fetch。
                           ★ 必须**等解析完再回传**，否则官网列表拿到的是空 roleName。
                           ★★ 真积木渲染已迁到官网纯前端（CCK4Render，积木定义由 Kitten4
                              编辑器 bundle 提取）——本处不再渲染、不再经 SW 找编辑器页。 */
                        function _bpFillRoles(items) {
                            var P = (typeof window !== 'undefined') ? window.CCParseBcmp : null;
                            if (!P || !P.parseUrl) return Promise.resolve();
                            var jobs = [];
                            items.forEach(function (it) {
                                var url = String(it.resourceUrl || '');
                                if (!url || !/\.bcmp(\?|#|$)/i.test(url)) return;
                                jobs.push(P.parseUrl(url, { timeout: 8000, keepRaw: true }).then(function (d) {
                                    if (!d || !d.ok) return;
                                    it.roleName = d.roleName || '';
                                    it.bcmpSummary = d.summary || '';
                                    it.bcmpBlocks = (d.stats && Number(d.stats.real)) || 0;
                                    /* 顺手存下解析结果，稍后统一渲染（渲染要串行，别并发轰编辑器） */
                                    it.__bcmp = d.bcmp || null;
                                })['catch'](function () { }));
                            });
                            if (!jobs.length) return Promise.resolve();
                            /* 最多等 8 秒；慢的别拖住整个列表 */
                            return Promise.race([
                                Promise.all(jobs),
                                new Promise(function (res) { setTimeout(res, 8000); })
                            ]);
                        }

                        /* ★ 2026-10-17：真积木渲染已改**官网纯前端**（CCK4Render，
                           积木定义来自 Kitten4 编辑器 bundle 提取的 cc-k4-blocks.json），
                           不再经扩展/编辑器页渲染 —— 这里只保留纯数据的角色名/摘要解析。 */
                        fetch('https://api.codemao.cn/web/backpacks/groups', { credentials: 'include', headers: { 'Accept': 'application/json, text/plain, */*' } })
                            .then(function (r) { if (r.status === 401) throw new Error('NOLOGIN'); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
                            .then(function (gj) {
                                var groups = _arr(gj).map(function (g) { return { id: String((g && g.id) || ''), name: String((g && g.name) || '默认分组') }; }).filter(function (g) { return g.id; });
                                if (!groups.length) { _done({ success: true, groups: [] }); return; }
                                var out = [], doneN = 0, failN = 0;
                                groups.forEach(function (g) {
                                    fetch('https://api.codemao.cn/web/v4/backpacks/materials/' + encodeURIComponent(g.id) + '/materials?offset=0&limit=100&sort=-updated_at', { credentials: 'include', headers: { 'Accept': 'application/json, text/plain, */*' } })
                                        .then(function (r) { return r.ok ? r.json() : null; })
                                        .then(function (mj) {
                                            var items = _arr(mj).map(function (m) {
                                                return {
                                                    id: String((m && m.id) || ''), name: String((m && m.name) || '未命名'),
                                                    resourceUrl: String((m && m.resource_url) || ''), previewUrl: String((m && m.preview_url) || ''),
                                                    version: String((m && m.version) || '4.11.20'), groupId: g.id, groupName: g.name,
                                                    /* ★ 2026-10-17：默认和 resourceUrl 同名的空位，解析到值后由 _bpFillRole 覆盖 */
                                                    roleName: '', bcmpSummary: '', bcmpBlocks: 0
                                                };
                                            });
                                            /* ★ 从 bcmp 里解析角色名/积木摘要：发布时就能看到「这是哪个角色」，
                                               不用发完再去详情页才发现。
                                               ★ 这里要 await 再 push/回传，否则官网拿到的是空 roleName。
                                               ★ 真积木渲染不在这里做 —— 官网发布时用 CCK4Render 纯前端画。 */
                                            return _bpFillRoles(items).then(function () {
                                                items.forEach(function (it) { delete it.__bcmp; });
                                                out.push({ id: g.id, name: g.name, items: items });
                                            });
                                        })
                                        .catch(function () { failN++; })
                                        .then(function () {
                                            doneN++;
                                            if (doneN === groups.length) {
                                                if (!out.length && failN === groups.length) _done({ success: false, msg: '编程猫登录态失效，请重新登录编程猫后重试' });
                                                else _done({ success: true, groups: out });
                                            }
                                        });
                                });
                            })
                            .catch(function (e) {
                                _done({ success: false, msg: (e && e.message === 'NOLOGIN') ? '编程猫登录态失效，请重新登录编程猫后重试' : ('拉取背包失败: ' + ((e && e.message) || e)) });
                            });
                    })();
                }
                // ★ 2026-10-17：官网「获取到我的背包」→ 本页用本人登录态把素材加进背包（resource_url 直引，无需下载）
                if (msg.type === 'backpack_add_browser') {
                    (function () {
                        var m = msg.material || {};
                        function _done(res) { try { chrome.runtime.sendMessage({ type: 'backpack_add_done', _cbId: msg._cbId, result: res }); } catch (e) {} }
                        /* ★ 入背包前先查重：背包里已有同 resource_url 的素材就直接跳过（狂点/竞态防重复）
                   ★ 2026-10-19 修正去重范围：
                     原来只查 `m.groupId` 这**一个分组**——但用户可以把素材挪到别的分组，
                     一挪就查不到 ⇒ 会重复添加。改成**扫全部背包分组**再比对 resource_url。 */
  /* ★★ 2026-10-20 查重接口修复（无限重复添加的根因）：
     旧接口 GET /web/v4/backpacks/groups 实测 404 Path-Not-Found（不存在），
     .catch 把 404 吞成空列表 ⇒ 查重永远空 ⇒ 每次都直接写入。
     换成 GET /web/backpacks/materials（Tabbit 真机实测 200）：
     一次返回全量素材扁平数组，含 resource_url，直接比对即可。 */
  var _bpListAll = function () {
      return fetch('https://api.codemao.cn/web/backpacks/materials', { credentials: 'include', headers: { 'Accept': 'application/json, text/plain, */*' } })
          .then(function (r) {
              if (!r.ok) throw new Error('HTTP ' + r.status);
              return r.json();
          })
          .then(function (j) {
              return (j && (j.items || j.list)) || (Array.isArray(j) ? j : []);
          })
          .catch(function (e) {
              /* 查重失败绝不能当"背包为空"处理 —— 那会导致重复添加。
                 抛出去让上层走"未知态"，由官网询问用户。 */
              throw e;
          });
  };
  var _preCheck = (m.resourceUrl)
      ? (_bpListAll().then(function (items) {
          return items.some(function (x) { return x && x.resource_url === m.resourceUrl; });
      }))
      : Promise.resolve(false);
                        _preCheck.then(function (already) {
                            /* ★ 2026-10-20：查重命中不再静默跳过 —— 交给官网询问用户。
                               force=true 是用户确认"仍要添加"后的重发，直接写入。 */
                            if (already && !msg.force)   /* force 在消息顶层（msg.force），m 是 msg.material 没有它 */ { _done({ success: true, already: true, askConfirm: true }); return; }
                            return fetch('https://api.codemao.cn/web/backpacks/materials', {
                                method: 'POST', credentials: 'include',
                                headers: { 'Content-Type': 'application/json', 'Accept': 'application/json, text/plain, */*' },
                                /* ★★★ 2026-11-09 回退（Tabbit 实测实锤）：官方接口【必须】带 preview_url 字段
                                   ——缺失时直接 400 Message-Unreadable（请求无法被解析），
                                   之前的“为空就不传”导致添加全部失败。恢复始终携带。 */
                                body: JSON.stringify({ name: String(m.name || '背包素材').slice(0, 60), resource_url: String(m.resourceUrl || ''), preview_url: String(m.previewUrl || ''), version: String(m.version || '4.11.20') })
                            })
                                .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { return { ok: r.ok, status: r.status, j: j }; }); })
                                .then(function (rr) {
                                    if (rr.ok) _done({ success: true, id: String((rr.j && rr.j.id) || '') });
                                    else _done({ success: false, msg: ((rr.j && (rr.j.error_message || rr.j.message)) || ('HTTP ' + rr.status)) });
                                });
                        }).catch(function (e) { _done({ success: false, msg: '添加背包失败: ' + ((e && e.message) || e) }); });
                    })();
                }
                // 官网请求作品信息（名称+封面）→ 由本 content script(在编程猫页面上)用本人登录态直连，未发布作品也能拿到 work_name
                if (msg.type === 'recruitment_workinfo_browser') {
                    fetchWorkInfoBrowser(msg.workId).then(function(result) {
                        try { chrome.runtime.sendMessage({ type: 'recruitment_workinfo_done', _cbId: msg._cbId, result: result }); } catch(e) {}
                    });
                }
                // 官网「获取我的作品」→ 返回当前编程猫用户ID（用本人登录态）
                if (msg.type === 'get_my_works_browser') {                    function _replyMyWorks(uid, nickname, avatar) {
                        try { chrome.runtime.sendMessage({ type: 'get_my_works_done', _cbId: msg._cbId, result: { success: !!uid, id: uid || '', nickname: nickname || '', avatar: avatar || '' } }); } catch(e) {}
                    }
                    if (currentUser && currentUser.id) {
                        _replyMyWorks(currentUser.id, currentUser.nickname, currentUser.avatar);
                    } else {
                        // 登录态尚未就绪，直连 /web/users/details 兜底
                        //  codechat 站点无编程猫 cookie 且有 CORS 限制，必须走 background
                        if (IS_CODECHAT_SITE) {
                            _replyMyWorks(null);
                        } else {
                            try {
                                fetch('https://api.codemao.cn/web/users/details', { credentials: 'include', headers: { 'User-Agent': 'Mozilla/5.0' } })
                                    .then(function(r) { return r.ok ? r.json() : null; })
                                    .then(function(data) {
                                        if (data && data.id) _replyMyWorks(String(data.id), data.nickname || '', data.avatar_url || '');
                                        else _replyMyWorks(null);
                                    })
                                    .catch(function() { _replyMyWorks(null); });
                            } catch(e) { _replyMyWorks(null); }
                        }
                    }
                }
                // 官网生成 Share-Join 分享链接 → 由本 content script（在编程猫页面上）用浏览器登录态确认当前编程猫用户
                /* ★★★★★ dev354【安全】不再把 document.cookie 发给服务器 ——
                   content script 在编程猫页面内【自己】校验身份，只把 uid 传给服务器。
                   （服务器收到 cookie 会用它直连编程猫验证 → 触发编程猫风控 → 用户被踢登录） */
                if (msg.type === 'share_join_generate_browser') {
                    function _doSjGen(verifiedUid) {
                        fetch(CC_API + '/kitten4/recruitment/share-join/generate', {
                            method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ verifiedUid: verifiedUid || '', codechatUid: msg.codechatUid || '', postId: msg.postId, days: msg.days, maxCount: msg.maxCount })
                        })
                        .then(function(r){ return r.json(); })
                        .then(function(data){ try { chrome.runtime.sendMessage({ type: 'share_join_generate_done', _cbId: msg._cbId, result: data }); } catch(e){} })
                        .catch(function(e){ try { chrome.runtime.sendMessage({ type: 'share_join_generate_done', _cbId: msg._cbId, result: { success: false, msg: (e && e.message) || '网络错误，请重试' } }); } catch(e2){} });
                    }
                    if (currentUser && currentUser.id) {
                        _doSjGen(String(currentUser.id));
                    } else {
                        fetch('https://api.codemao.cn/web/users/details', { credentials: 'include', headers: { 'User-Agent': 'Mozilla/5.0' } })
                            .then(function(r){ return r.ok ? r.json() : null; })
                            .then(function(d){ _doSjGen(d && d.id ? String(d.id) : ''); })
                            .catch(function(){ _doSjGen(''); });
                    }
                }
                // 官网作废 Share-Join 分享链接
                if (msg.type === 'share_join_revoke_browser') {
                    /* ★ dev354【安全】不外传 document.cookie（服务器用它直连编程猫 → 风控踢登录） */
                    function _doSjRev(verifiedUid2) {
                        fetch(CC_API + '/kitten4/recruitment/share-join/revoke', {
                            method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ verifiedUid: verifiedUid2 || '', codechatUid: msg.codechatUid || '', token: msg.token })
                        })
                        .then(function(r){ return r.json(); })
                        .then(function(data){ try { chrome.runtime.sendMessage({ type: 'share_join_revoke_done', _cbId: msg._cbId, result: data }); } catch(e){} })
                        .catch(function(e){ try { chrome.runtime.sendMessage({ type: 'share_join_revoke_done', _cbId: msg._cbId, result: { success: false, msg: (e && e.message) || '网络错误，请重试' } }); } catch(e2){} });
                    }
                    if (currentUser && currentUser.id) {
                        _doSjRev(String(currentUser.id));
                    } else {
                        fetch('https://api.codemao.cn/web/users/details', { credentials: 'include', headers: { 'User-Agent': 'Mozilla/5.0' } })
                            .then(function(r){ return r.ok ? r.json() : null; })
                            .then(function(d){ _doSjRev(d && d.id ? String(d.id) : ''); })
                            .catch(function(){ _doSjRev(''); });
                    }
                }
                // 过渡页/官网请求「用本人登录态直接加入协作」：socketcoll add-collaborator（email-join/share-join 共用，无闪现、绕开 SameSite 限制）
                if (msg.type === 'join_by_code_browser') {
                    //  2026-09-12（用户确认）：邀请码只有作者本人（及协作者）能读到，加入者读不到 code/{workId}。
                    // 所以这里只能用服务器下发的那份码；它由「作者端插件实时回写」保持新鲜
                    // （kitten4-collab.js startK4InviteCodeWatch + refreshInviteCodesK4）。
                    function _jbcReport(ok, msgText, extra) {
                        var _res = { success: !!ok, msg: msgText || '' };
                        if (extra) { for (var _k in extra) { if (Object.prototype.hasOwnProperty.call(extra, _k)) _res[_k] = extra[_k]; } }
                        try { chrome.runtime.sendMessage({ type: 'join_by_code_done', _cbId: msg._cbId, result: _res }); } catch(e) {}
                    }
                    // 先确认编程猫登录态：未登录直接明确提示
                    fetch('https://api.codemao.cn/web/users/details', { credentials: 'include', headers: { 'User-Agent': 'Mozilla/5.0' } })
                    .then(function(r) { return r.ok ? r.json() : null; })
                    .then(function(u) {
                        if (!u || !u.id) { _jbcReport(false, '请先登录编程猫账号（codemao.cn）再点击进入协作'); return; }
                        fetch('https://socketcoll.codemao.cn/coll/kitten/collaborator/code/add-collaborator', {
                            method: 'POST', credentials: 'include',
                            headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
                            body: JSON.stringify({ invite_code: msg.inviteCode || '' })
                        })
                        .then(function(r){ return r.text(); })
                        .then(function(txt){
                            var j; try { j = JSON.parse(txt); } catch(e) { j = { raw: txt, code: -1 }; }
                            var ok = !!(j && j.code === 200);
                            _jbcReport(ok, ok ? '' : ((j && j.msg) || String((j && j.raw) || '').substring(0, 80) || '加入失败'),
                                ok ? { uid: String(u.id), nickname: u.nickname || '', avatar: u.avatar_url || '' } : null);
                        })
                        .catch(function(e){ _jbcReport(false, (e && e.message) || '网络错误'); });
                    })
                    .catch(function(e){ _jbcReport(false, (e && e.message) || '请先登录编程猫账号再点击进入协作'); });
                }
            });
            _wsListenerAttached = true;
            // 页面加载后主动查询一次当前连接状态
            try { chrome.runtime.sendMessage({ type: 'get_ws_status' }, function(r) {
                if (!chrome.runtime.lastError && r && r.status) updateWsStatusIndicator(r.status);
            }); } catch(e) {}
        }
        
        // ★ 2026-09-20：面板内切页动画——谁被显示出来就给它一个横向推入（主tab/子tab都覆盖）
        _cmWatchPanes(['cm-chat-messages', 'cm-online-users', 'cm-recruit-panel', 'cm-reviews-panel', 'cm-recruit-browse', 'cm-recruit-create', 'cm-recruit-apps', 'cm-recruit-mine', 'cm-reviews-browse', 'cm-reviews-mine', 'cm-reviews-create']);

        // === 主Tab切换（聊天/招聘） ===
        var cmTabBar = document.getElementById('cm-tab-bar');
        if (cmTabBar) {
            cmTabBar.querySelectorAll('.cm-tab').forEach(function(tab) {
                tab.onclick = function() {
                    var t = tab.getAttribute('data-tab');
                    cmTabBar.querySelectorAll('.cm-tab').forEach(function(el) {
                        el.classList.remove('cm-tab-active');
                        el.style.borderBottomColor = 'transparent';
                        el.style.color = '#888';
                    });
                    tab.classList.add('cm-tab-active');
                    tab.style.borderBottomColor = 'var(--theme-accent)';
                    tab.style.color = 'var(--theme-accent)';
                    
                    var msgPanel = document.getElementById('cm-chat-messages');
                    var onlinePanel = document.getElementById('cm-online-users');
                    var inputArea = document.getElementById('cm-chat-input-area');
                    var recruitPanel = document.getElementById('cm-recruit-panel');
                    var reviewsPanel = document.getElementById('cm-reviews-panel');
                    var mybPanel = document.getElementById('cm-myb-panel');
                    var forumPanel = document.getElementById('cm-forum-panel');

                    if (mybPanel) mybPanel.style.display = 'none';
                    if (forumPanel) forumPanel.style.display = 'none';
                    if (t === 'myb') {
                        if (msgPanel) msgPanel.style.display = 'none';
                        if (onlinePanel) onlinePanel.style.display = 'none';
                        if (inputArea) inputArea.style.display = 'none';
                        if (recruitPanel) recruitPanel.style.display = 'none';
                        if (reviewsPanel) reviewsPanel.style.display = 'none';
                        if (forumPanel) forumPanel.style.display = 'none';
                        if (mybPanel) mybPanel.style.display = 'flex';
                        try { if (window.__ccCMountMyb) window.__ccCMountMyb(); } catch (e) {}
                        return;
                    }

                    if (t === 'chat') {
                        if (msgPanel) msgPanel.style.display = '';
                        if (onlinePanel) onlinePanel.style.display = '';
                        if (inputArea) inputArea.style.display = '';
                        if (recruitPanel) recruitPanel.style.display = 'none';
                        if (reviewsPanel) reviewsPanel.style.display = 'none';
                    } else if (t === 'recruit') {
                        if (msgPanel) msgPanel.style.display = 'none';
                        if (onlinePanel) onlinePanel.style.display = 'none';
                        if (inputArea) inputArea.style.display = 'none';
                        if (reviewsPanel) reviewsPanel.style.display = 'none';
                        if (recruitPanel) { recruitPanel.style.display = 'flex'; _showAppBarPlaceholder(); loadRecruitList(); }
                        // ★ 2026-09-13：作者打开招聘tab时立即同步一次名下帖子的真实协作者名单（剔除已退出者）
                        try { if (typeof syncAuthorCollaborators === 'function') syncAuthorCollaborators(); } catch(e) {}
                        // 进入招聘tab时立即刷新协作申请/我的申请 红点
                        updateRecruitTabBadges();
                        // 点进招聘tab时清除角标
                        var badgeEl = document.getElementById('cm-recruit-tab-badge');
                        if (badgeEl) { badgeEl.style.display = 'none'; badgeEl.textContent = ''; }
                    } else if (t === 'reviews') {
                        if (msgPanel) msgPanel.style.display = 'none';
                        if (onlinePanel) onlinePanel.style.display = 'none';
                        if (inputArea) inputArea.style.display = 'none';
                        if (recruitPanel) recruitPanel.style.display = 'none';
                        if (forumPanel) forumPanel.style.display = 'none';
                        if (reviewsPanel) { reviewsPanel.style.display = 'flex'; loadWorksReviewList(); }
                        // 点进大家都来评tab时清除角标
                        var wBadgeEl = document.getElementById('cm-reviews-tab-badge');
                        if (wBadgeEl) { wBadgeEl.style.display = 'none'; wBadgeEl.textContent = ''; }
                    } else if (t === 'forum') {
                        if (msgPanel) msgPanel.style.display = 'none';
                        if (onlinePanel) onlinePanel.style.display = 'none';
                        if (inputArea) inputArea.style.display = 'none';
                        if (recruitPanel) recruitPanel.style.display = 'none';
                        if (reviewsPanel) reviewsPanel.style.display = 'none';
                        if (forumPanel) { forumPanel.style.display = 'flex'; try { if (window.__ccMountForum) window.__ccMountForum(forumPanel); } catch (e) {} }
                    }
                };
            });
        }

        loadHistory();
        fetchOnlineUsers(); // 首屏拉一次在线 + 所有用户基础信息；之后在线状态由 WS 推送驱动，避免 HTTP 轮询与 WS 双源竞态闪烁
        // ★ 2026-09-13：作者侧每 90 秒把名下招募帖的真实协作者名单同步到服务器（剔除已退出协作者，保持招募贴协作人数准确）
        try { if (typeof syncAuthorCollaborators === 'function') syncAuthorCollaborators(); } catch(e) {}
        setInterval(function() { try { if (typeof syncAuthorCollaborators === 'function') syncAuthorCollaborators(); } catch(e) {} }, 90000);

        // 检查版本
        checkExtensionVersion();
        // ★ dev366：后台可能在本页面板初始化之前就查到了更新（横幅消息收不到），补显示一次
        try {
            chrome.storage.local.get(['cm_pending_update'], function (r) {
                try {
                    var p = r && r.cm_pending_update;
                    if (!p || !p.version) return;
                    if (Date.now() - (p.at || 0) > 7 * 86400000) return;      // 超过 7 天不再补弹
                    var loc = (chrome.runtime && chrome.runtime.getManifest && chrome.runtime.getManifest().version) || '';
                    function _vparts(v) {
                        return String(v == null ? '' : v).trim().replace(/^v/i, '')
                            .split(/[.\-+]/).map(function (x) { var n = parseInt(x, 10); return isNaN(n) ? 0 : n; });
                    }
                    var A = _vparts(p.version), B = _vparts(loc), newer = false;
                    for (var k = 0; k < Math.max(A.length, B.length); k++) {
                        var x = A[k] || 0, y = B[k] || 0;
                        if (x > y) { newer = true; break; }
                        if (x < y) break;
                    }
                    if (!newer) return;
                    handleVersionUpdate({ currentVersion: loc, latestVersion: p.version,
                        updateUrl: p.url || '', message: p.message || '', important: !!p.important });
                } catch (e) {}
            });
        } catch (e) {}

        /* ★★★ 2026-12-12 面板已就绪：把「面板未建好期间到达的消息」补渲染出来。
           否则排队等着的消息永远留在队列里，用户依旧要刷新才能看到。 */
        try {
            if (typeof window.__ccFlushPendingMsgs === 'function') window.__ccFlushPendingMsgs();
        } catch (eFlush) {}
    }

    /* ★★★★★ 2026-12-12【实时消息全灭的根因修复 —— 必须留在 IIFE 顶层】
       这三个函数原先被误放在 _ccInjectUIActual() 的函数体内部（该函数长达 1504 行），
       而 handleWSMessage 在它的外部 ⇒ 每次收到他人消息执行到
         if (... ) _ccNotifySound();
       就抛 ReferenceError: _ccNotifySound is not defined，
       该异常当场中断 handleWSMessage，紧随其后的 addMessage(m) 永远执行不到
       ⇒ 新消息一条都进不了面板，刷新页面走 HTTP 历史加载才看得到。
       现在搬到 IIFE 顶层，与 handleWSMessage 同作用域。
       ★ 不要把它们再挪回任何函数体内。 */
    /* ★★★ 2026-11-12 消息提示音：柔和的双音钟声（正弦+泛音+指数衷减），不是 8-bit 方波 */
    var _ccSoundOn = null;
    function _ccSoundSetting(cb) {
        if (_ccSoundOn !== null) { cb(_ccSoundOn); return; }
        try {
            chrome.storage.local.get('cm_notify_sound', function (r) {
                _ccSoundOn = !(r && r.cm_notify_sound === false);
                cb(_ccSoundOn);
            });
        } catch (e) { _ccSoundOn = true; cb(true); }
    }
    function _ccBell() {
        try {
            var AC = window.AudioContext || window.webkitAudioContext;
            if (!AC) return;
            var ac = window.__ccAC || (window.__ccAC = new AC());
            if (ac.state === 'suspended') { try { ac.resume(); } catch (e) {} }
            var t = ac.currentTime;
            var master = ac.createGain();
            master.gain.value = 0.32;
            /* ★ 温柔的低通：削掉刺耳的高频，听感更"木"更自然 */
            var lp = ac.createBiquadFilter();
            lp.type = 'lowpass'; lp.frequency.value = 3200; lp.Q.value = 0.7;
            master.connect(lp); lp.connect(ac.destination);

            /* ★★ 2026-12-12 音色重做（用户原话：「这个通知的声音太AI了」）
             *
             * 旧实现 = 4 个纯 sine 叠加（D6/D7/G6/G7）。
             * 纯正弦没有任何谐波，听感就是电子合成器 beep —— 这就是"AI 味"。
             *
             * 真实的提示音（iOS 三全音、木琴、玻璃杯）有三个特征：
             *   ① 基音带整数倍谐波 → 用 triangle 代替 sine，三角波含丰富的奇次谐波
             *   ② 起音瞬间有极短的噪声 → 敲击的"质感"，纯振荡器永远做不出来
             *   ③ 指数衰减 + 各分音衰减速度不同 → 高次泛音先消失，余音自然变暖
             *
             * 音高：A5(880) → E6(1318.5) 一个上行纯五度，明亮但不吵。
             * 时长：主音 0.7s，比旧版更长但音量更低（0.32 vs 0.5），
             *       听感是"叮——"而不是"嘀嘀"。
             */

            /* ── ① 噪声瞬态：8ms 的短促气声，模拟敲击起音 ── */
            try {
                var nLen = Math.floor(ac.sampleRate * 0.008);
                var nBuf = ac.createBuffer(1, nLen, ac.sampleRate);
                var nData = nBuf.getChannelData(0);
                for (var i = 0; i < nLen; i++) {
                    /* 前快后慢的包络 + 随机噪声 */
                    var envN = Math.pow(1 - i / nLen, 3);
                    nData[i] = (Math.random() * 2 - 1) * envN;
                }
                var nSrc = ac.createBufferSource();
                nSrc.buffer = nBuf;
                var nHp = ac.createBiquadFilter();
                nHp.type = 'highpass'; nHp.frequency.value = 2400;
                var nG = ac.createGain();
                nG.gain.value = 0.10;
                nSrc.connect(nHp); nHp.connect(nG); nG.connect(master);
                nSrc.start(t);
            } catch (eN) {}

            /* ── ② 谐波堆叠：基音用 triangle，泛音按 1/n 音量递减 ── */
            function note(freq, start, dur, vol, wave) {
                var o = ac.createOscillator(), g = ac.createGain();
                o.type = wave || 'triangle';
                o.frequency.setValueAtTime(freq, t + start);
                g.gain.setValueAtTime(0.0001, t + start);
                /* 3ms 起音，避免咔哒声 */
                g.gain.linearRampToValueAtTime(vol, t + start + 0.003);
                /* 指数衰减到接近 0（不能设 0，指数曲线不允许） */
                g.gain.exponentialRampToValueAtTime(0.0001, t + start + dur);
                o.connect(g); g.connect(master);
                o.start(t + start); o.stop(t + start + dur + 0.02);
            }

            /* 主音：A5，三角波（含奇次谐波，像木琴/玻璃） */
            note(880, 0, 0.70, 0.22, 'triangle');
            /* 二次谐波：纯 sine 补一点圆润（这里是"sine"唯一合理用法） */
            note(1760, 0, 0.35, 0.055, 'sine');
            /* 三次谐波：三角波，快速衰减，给"叮"的亮度 */
            note(2640, 0, 0.16, 0.030, 'triangle');
            /* 五度音：E6 稍晚进入，形成自然的"回声"层次 */
            note(1318.51, 0.075, 0.55, 0.13, 'triangle');
            note(2637.02, 0.075, 0.20, 0.030, 'sine');
        } catch (e) {}
    }
    function _ccNotifySound() { _ccSoundSetting(function (on) { if (on) _ccBell(); }); }

    // 强制铃铛/头部布局：用 JS inline style + important 免疫社区宿主页面 CSS 干扰。
    // 官网正常而社区异常 → 社区页面某些 CSS 覆盖了 header 布局，CSS 文件里加 !important 仍可能输给宿主，
    // 运行时用 setProperty(..., 'important') 优先级最高，任何宿主规则都无法覆盖。
    function _forceHeaderLayout() {
        var header = document.getElementById('cm-chat-header');
        var actions = document.getElementById('cm-chat-header-actions');
        var bell = document.getElementById('cm-notif-bell');
        var close = document.getElementById('cm-chat-close');
        var badge = document.getElementById('cm-notif-badge');
        if (!header || !actions || !bell || !close) return;
        function force(el, k, v) {
            try { el.style.setProperty(k, v, 'important'); } catch(e) { el.style[k] = v; }
        }
        force(header, 'display', 'flex');
        force(header, 'justify-content', 'space-between');
        force(header, 'align-items', 'center');
        force(header, 'padding', '12px 16px');
        force(header, 'gap', '10px');
        force(header, 'min-height', 'auto');
        force(actions, 'display', 'flex');
        force(actions, 'align-items', 'center');
        force(actions, 'justify-content', 'flex-end');
        force(actions, 'gap', '4px');
        force(actions, 'flex-shrink', '0');
        force(actions, 'margin', '0');
        force(actions, 'padding', '0');
        force(actions, 'position', 'static');
        force(bell, 'position', 'relative');
        force(bell, 'flex-shrink', '0');
        force(bell, 'margin', '0 6px 0 0');  // 给 badge 留出空间，避免 badge 突出到 X 区域
        force(bell, 'padding', '0');
        // 严格 16x16 贴合 SVG 本体，避免被宿主 CSS 拉宽或下沉
        force(bell, 'width', '16px');
        force(bell, 'height', '16px');
        force(bell, 'display', 'inline-block');
        force(bell, 'line-height', '0');
        force(bell, 'vertical-align', 'middle');
        force(bell, 'overflow', 'visible');
        // 强制 SVG 居中且尺寸精确
        // 注意：不强制 bell.display（由 JS _updateNotifBadge 控制显隐，未登录隐藏）
        // 强制 SVG 样式：免疫宿主页面 CSS 隐藏铃铛图标（社区页面经常用全局 svg 规则干扰）
        var _svg = bell.querySelector('svg');
        if (_svg) {
            force(_svg, 'display', 'inline-block');
            force(_svg, 'width', '16px');
            force(_svg, 'height', '16px');
            force(_svg, 'color', '#cfd2dc');
            force(_svg, 'stroke', '#cfd2dc');
            force(_svg, 'fill', 'none');
            force(_svg, 'stroke-width', '2');
            force(_svg, 'visibility', 'visible');
            force(_svg, 'opacity', '1');
        }
        force(close, 'flex-shrink', '0');
        force(close, 'margin', '0');
        force(close, 'padding', '2px 6px');
        force(close, 'pointer-events', 'auto');
        force(close, 'cursor', 'pointer');
        force(close, 'z-index', '10');
        force(close, 'position', 'relative');
        // ★ 2026-09-12：头部图标按钮防撑宽。 shequ.codemao.cn 的 white-space 规则会保留 span 内的换行/缩进空白，
        // 把「我的举报」按钮撑到 110px 宽（图标跑到容器左侧 = “消息中心/安全中心按钮过于靠前”）。
        // 这里对动作区所有 span 强制 inline-flex + 零字号（图标尺寸由 SVG 决定）+ 不可换行。
        var rep = document.getElementById('cm-reports-btn');
        [rep, bell].forEach(function(el) {
            if (!el) return;
            force(el, 'white-space', 'nowrap');
            force(el, 'font-size', '0');
            force(el, 'letter-spacing', 'normal');
            force(el, 'display', 'inline-flex');
            force(el, 'align-items', 'center');
            force(el, 'justify-content', 'center');
            force(el, 'width', 'auto');
            force(el, 'min-width', '0');
            force(el, 'flex', '0 0 auto');
            force(el, 'text-align', 'center');
            force(el, 'box-sizing', 'border-box');
        });
        if (rep) force(rep, 'margin-right', '10px');
        force(close, 'display', 'inline-flex');
        force(close, 'align-items', 'center');
        force(close, 'justify-content', 'center');
        force(close, 'font-size', '17.6px');
        force(close, 'white-space', 'nowrap');
        force(close, 'width', 'auto');
        force(close, 'min-width', '0');
        force(close, 'box-sizing', 'border-box');
        if (badge) {
            force(badge, 'position', 'absolute');
            force(badge, 'top', '-7px');
            force(badge, 'right', '0');  // badge 落在 bell 右边缘内（叠在 padding 区域），不突出到 X
            force(badge, 'z-index', '6');
        }
    }

    // ★ 2026-09-19：列表「初次进入」必须定位到最底部（无视当前滚动位置与容器是否可见）
    // 公共频道 / 私聊 都走这个；布局/图片晚到导致 scrollHeight 变化，故多次补滚
    function _forceScrollBottom(el) {
        if (!el) return;
        var _do = function() { try { el.scrollTop = el.scrollHeight; } catch(e) {} };
        _do();
        try { requestAnimationFrame(_do); } catch(e) {}
        setTimeout(_do, 60);
        setTimeout(_do, 260);
    }
    // ★ 2026-09-21：把「显示」「隐藏」拆开，并且用真实 DOM 状态判断。
    //   原因：popup 里点用户打开私聊是直接改 display 的，chatVisible 变量没同步，
    //   于是用户点 💬 第一下「没反应」（其实是把它当成关掉），第二下才弹出来。
    var _cmPanelSeq = 0;   // 每次显示/隐藏都自增：过期的「延时隐藏」不再生效
    // ★ 2026-10-15（wr56 社区侧）：关闭动画进行中标志。
    //   根因：_cmHidePanel 的 display:none 是 500ms 延时执行的，动画期间 _cmPanelVisible()
    //   仍为 true → 快速连点时后续点击全被判定成「关」，面板卡在 display:flex + opacity:0
    //   的幽灵态，且永远打不开（每次点都走隐藏分支）。K4 侧（kitten4-collab.js）同款 bug
    //   已先修，这里是社区/官网侧的同一结构缺陷。
    var _cmClosing = false;
    function _cmPanelVisible() {
        try {
            if (!chatContainer || !chatContainer.isConnected) return false;
            if (chatContainer.style.display === 'none') return false;
            /* ★ 2026-10-20：完全透明（opacity≈0）时对用户就是「没打开」，
               把它当隐藏处理，避免连点把不可见的面板关掉。动画过程中的正常淡入不算。 */
            var op = parseFloat(getComputedStyle(chatContainer).opacity);
            if (isFinite(op) && op < 0.15) return false;
            return true;
        } catch(e) { return false; }
    }
    function _cmShowPanel() {
        if (!chatContainer) return false;
        _cmClosing = false;
        _cmPanelSeq++;
        /* ★ dev334：每次打开面板都重新拉一次公告（发布公告前已开面板也能看到） */
        try { if (window._ccFetchNotice) window._ccFetchNotice(); } catch (eN) {}
        /* ★★★★★ dev321 修「面板压住按钮 / 与按钮没有距离」：
           旧代码在 display='none' 时就推导位置 —— 此时面板的
           offsetWidth/offsetHeight 全是 0 ⇒ 推导用的是兜底 360×480，
           而不是真实尺寸（用户拖过的高面板按 480 算 top ⇒ 底边越过按钮）。
           修法：先 display='flex' 让面板拿到真实尺寸，再推导位置，
           再开始缩放动画（transformOrigin 也因此才准确）。 */
        chatContainer.style.display = 'flex';
        try { _ccPlacePanelNearToggle(); } catch (ePL) {}
        try {
            var toggle = document.getElementById('cm-chat-toggle');
            if (toggle) {
                var btnRect = toggle.getBoundingClientRect();
                var panelRect = chatContainer.getBoundingClientRect();
                chatContainer.style.transformOrigin = (btnRect.left - panelRect.left + 28) + 'px ' + (btnRect.top - panelRect.top + 28) + 'px';
            }
        } catch(e) {}
        chatContainer.style.transform = 'scale(0.16,0.12)';
        chatContainer.style.borderRadius = '50%';
        chatContainer.style.opacity = '0';
        chatContainer.classList.remove('cm-open');
        void chatContainer.offsetWidth;
        chatContainer.classList.add('cm-open');
        chatContainer.style.transform = 'scale(1,1)';
        chatContainer.style.borderRadius = '16px';
        chatContainer.style.opacity = '1';
        if (window.CodeChatLiquidGlass) { CodeChatLiquidGlass.detach(); CodeChatLiquidGlass.attachTo(chatContainer); }
        chatVisible = true;
        _forceHeaderLayout();
        setTimeout(_forceHeaderLayout, 200);
        setTimeout(_forceHeaderLayout, 800);
        setTimeout(_forceHeaderLayout, 2000);
        /* ★ 2026-10-20 卡死兜底（不是取消动画）：打开动画照常跑，只有当过渡**真的没在动**
           （社区页重绘繁忙时 transition 会停在 currentTime≈0，面板明明打开了却一直透明）
           才直接落到终态。判定在 320ms 时做一次：动画正常的话此时早已过半，不会误伤。 */
        setTimeout(function() {
            try {
                if (!chatContainer || chatContainer.style.display === 'none') return;   // 用户已关，不抢
                var op = parseFloat(getComputedStyle(chatContainer).opacity);
                var anims = chatContainer.getAnimations ? chatContainer.getAnimations() : [];
                var opAnim = null;
                for (var i = 0; i < anims.length; i++) {
                    var a = anims[i];
                    if (a.transitionProperty === 'opacity') { opAnim = a; break; }
                }
                var stalled = false;
                if (opAnim) {
                    // 过渡还在跑但时间轴几乎没往前走 → 卡住
                    stalled = (opAnim.playState === 'paused') || (Math.abs(opAnim.currentTime || 0) < 60 && !opAnim.finished);
                }
                if (!isFinite(op) || op < 0.15) stalled = true;
                if (!stalled) return;
                chatContainer.style.transition = 'none';
                chatContainer.style.opacity = '1';
                chatContainer.style.transform = 'scale(1,1)';
                chatContainer.style.borderRadius = '16px';
                chatContainer.classList.add('cm-open');
                (chatContainer.getAnimations ? chatContainer.getAnimations() : []).forEach(function(a) { try { a.finish(); } catch(e) {} });
                void chatContainer.offsetWidth;
                setTimeout(function() { try { if (chatContainer) chatContainer.style.transition = ''; } catch(e) {} }, 60);
                try { console.warn('[CM] 打开动画卡死，已直接落到终态'); } catch(e) {}
            } catch(e) {}
        }, 320);
        return true;
    }
    function _cmHidePanel() {
        chatVisible = false;
        /* 2026-11-07 分时机引导：面板收起时同步收掉提示卡片 */
        try { if (window.__ccTipsHide) window.__ccTipsHide(); } catch(e) {}
        if (!chatContainer) return;
        _cmClosing = true;
        var _hideSeq = ++_cmPanelSeq;
        chatContainer.classList.remove('cm-open');
        chatContainer.style.transform = 'scale(0.16,0.12)';
        chatContainer.style.borderRadius = '50%';
        chatContainer.style.opacity = '0';
        setTimeout(function() {
            if (!chatContainer) return;
            if (_hideSeq !== _cmPanelSeq) return;   // 500ms 内又被打开/又关了 → 交给后来那次处理
            // ★ wr56：原来这里判 _cmPanelVisible()（display!=='none'），但 hide 自己不改 display，
            //   判断恒真 → display:none 永远执行不到，面板卡在 flex+opacity:0 幽灵态，之后再也打不开。
            //   改成判 cm-open 类：只有这 500ms 内被完整重开过（cm-open 在）才不藏。
            if (chatContainer.classList.contains('cm-open')) return;
            chatContainer.style.display = 'none';
            chatContainer.style.transform = '';
            chatContainer.style.borderRadius = '';
            chatContainer.style.opacity = '';
            chatContainer.style.transformOrigin = '';
            _cmClosing = false;   // wr56：关闭流程彻底结束，清掉动画标志
            if (window.CodeChatLiquidGlass) CodeChatLiquidGlass.detach();
        }, 500);
    }
    function toggleChat() {
        /* ★ 2026-10-20：面板/按钮被页面重渲染或退登清理弄丢时，自动重建，不再「点了没反应」 */
        try {
            if (!chatContainer || !chatContainer.isConnected) {
                chatContainer = null;
                injectUI();
                /* ★ 重建后立刻补背景：injectUI 内部已尝试，这里再兜一次，
                   防止 img 缓存/时序导致背景丢失（表现为"面板空白，过一会才好"） */
                try { if (typeof _ccBgFromCache === 'function') _ccBgFromCache(); } catch (eB) {}
            }
        } catch(e) {}
        if (!chatContainer) return;
        // ★ wr56 社区侧：关闭动画中的点击算「开」——否则连点永远被判成关，面板再也打不开
        if (_cmPanelVisible() && !_cmClosing) { _cmHidePanel(); return; }
        _cmShowPanel();
        /* ★ 2026-12-19：每次打开面板同步未完成引导遮罩（授权状态可能在别处改过） */
        try { _ccObGateSync(chatContainer); } catch (eOb2) {}
        /* ★ 2FA 闸门：打开面板即检查解锁态，未解锁挂玻璃遮罩。
           遮罩是面板的后代（position:absolute），不会盖住整个页面。 */
        try { _cc2faSync(); } catch (e2fa) {}
        // 面板CSS默认位置：bottom:90px left:24px，不动
        _publicUnread = 0;
        _updateBadge();
        _activeDMUserId = null;
        _renderMainChat();
        _forceScrollBottom(document.getElementById('cm-chat-messages'));
        /* 2026-11-07 分时机引导：第一次打开面板 / 第一次带着未读私聊打开面板 */
        try {
            var _hasUnreadDM = Object.keys(_dmSessions).some(function (u) {
                return !!(_dmSessions[u] && _dmSessions[u].unread > 0);
            });
            if (window.__ccTipsRun) window.__ccTipsRun(_hasUnreadDM ? 'first_dm' : 'panel');
        } catch (e) {}
        // ★ 2026-09-12：打开面板立即要一份最新在线列表（状态不再等广播）
        try { chrome.runtime.sendMessage({ type: 'request_online_sync' }).catch(function(){}); } catch(e) {}
        var input = document.getElementById('cm-chat-input');
        if (input) input.placeholder = '按Enter发送消息';
        _cmRestoreDraft();
        _cmGrowInput();
        try { if (input) input.focus(); } catch(e) {}
    }

    /* ══════════════════════════════════════════════════════════
     * 2FA 闸门（面板内）
     *
     * 模块来自 twofa-bundle.js（manifest 保证先于本文件注入），
     * 挂在 window.__cc2fa 上 —— content script 里必须走 window，
     * 不能用裸变量。
     *
     * 三种态：
     *   need_setup  —— 还没设过密码
     *   need_unlock —— 需要输入密码
     *   unlocked    —— 不挂遮罩
     * ══════════════════════════════════════════════════════════ */
    var _cc2faState = 'unlocked';
    var _cc2faPendingPwd = '';
    var _cc2faMounted = null;

    /* 安全取模块：任何情况都返回对象或 null，绝不抛错 */
    function _cc2faGet(name) {
        try {
            var m = window.__cc2fa;
            return (m && m[name]) ? m[name] : null;
        } catch (e) { return null; }
    }
    function _cc2faReady() {
        try {
            var m = window.__cc2fa;
            return !!(m && m.flow && m.ui && m.store);
        } catch (e) { return false; }
    }

    /* 取「我是谁」——token 失效后服务端只能靠这个识别账号。
       优先持久化的 _ccState.ccUid（重建抹不掉），退回 currentUser。 */
    /**
     * 收集所有可能的「我是谁」标识。
     *
     * 为什么不只返回一个：不同上下文里 ccUid / 编程猫 uid / legacy 都可能缺失，
     * 只挑一个很容易挑到错的那个 → 服务端拿去查密码必然失败。
     * 把所有候选都带上，服务端逐个试，命中即可。
     */
    /* ══════════════════════════════════════════════════════════
     * 本地敏感词脱敏（与服务端一致，避免原文/*** 双份显示）
     *
     * 只是体验优化：让本地乐观消息与服务端回显的文本一致。
     * 服务端仍然独立脱敏，客户端改代码绕不过去。
     * ══════════════════════════════════════════════════════════ */
    var _ccModWords = ["毒品","冰毒","海洛因","大麻","摇头丸","k粉","氯胺酮","枪支","枪械","弹药","炸药","爆炸物","雷管","赌博","赌场","博彩","洗钱","传销","邪教","代刷","刷单","跑分","黑产","灰产","色情","裸聊","裸照","裸体","情色","av女优","成人影片","约炮","一夜情","嫖娼","卖淫","援交","傻逼","傻b","煞笔","沙雕逼","妈的","妈逼","草泥马","尼玛草","废物","去死","自杀","你妈死了","全家死","贱货","婊子","bitch","fuck","shit","中奖","免费送vip","加群领","代练","刷钻","刷武器","点击链接领","扫二维码领","转账","收款码","验证码发给我"];
    function _ccLocalMask(text) {
        try {
            var t = String(text || '');
            if (!t || !_ccModWords.length) return t;
            var out = t;
            for (var i = 0; i < _ccModWords.length; i++) {
                var w = _ccModWords[i];
                if (!w) continue;
                if (out.toLowerCase().indexOf(w.toLowerCase()) < 0) continue;
                /* 逐字符替换为 *，保持长度（与服务端一致） */
                var stars = '';
                for (var k = 0; k < w.length; k++) stars += '*';
                var reW = new RegExp(w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
                out = out.replace(reW, stars);
            }
            return out;
        } catch (e) { return String(text || ''); }
    }

    function _cc2faMyUidAll() {
        var out = [];
        function push(v) {
            var t = String(v || '').trim();
            if (t && out.indexOf(t) < 0) out.push(t);
        }
        try { if (typeof _ccState !== 'undefined' && _ccState) { push(_ccState.ccUid); push(_ccState.legacy); } } catch (e) {}
        try { if (typeof currentUser !== 'undefined' && currentUser) { push(currentUser.id); push(currentUser.ccUid); push(currentUser.legacyId); } } catch (e) {}
        try {
            var c = window.__cc2fa && window.__cc2fa.store;
            if (c) { if (c.getUid) push(c.getUid()); if (c.getCcUid) push(c.getCcUid()); }
        } catch (e) {}
        /* ★ 同步镜像兜底：异步 storage 还没回来时，这里能立刻拿到 */
        try {
            var _ss = JSON.parse(localStorage.getItem('cc_state_sync') || 'null');
            if (_ss) { push(_ss.ccUid); push(_ss.legacy); }
        } catch (e) {}
        return out;
    }

    function _cc2faMyUid() {
        var all = _cc2faMyUidAll();
        return all.length ? all[0] : '';
    }

    function _cc2faApi(path, body) {
        /* ★ 必须用绝对地址：在 shequ/kitten4 页面上，相对路径会打到编程猫服务器 */
        var url = (/^https?:/.test(path) ? path : (CC_API + String(path).replace(/^\/api(?=\/)/, '')));   /* ★ 2026-12-19 统一走 api.codechat.com.cn/v1 */

        /* ★ 关键：请求体补上 uid。
           token 失效（风控/太久没登录/密钥轮换）后，服务端拿不到身份，
           即使密码正确也会 401。带上 uid 才能定位「要验证谁」。 */
        var payload = body;
        if (body && typeof body === 'object') {
            payload = Object.assign({}, body);
            if (!payload.uid) {
                var _all = _cc2faMyUidAll();
                if (_all.length) {
                    payload.uid = _all[0];
                    /* ★ 把所有候选一起传：服务端逐个试，避免挑错 uid 就报「密码不正确」 */
                    if (_all.length > 1) payload.uidCandidates = _all;
                }
            }
        }

        /* ★ 设备指纹头（2026-12-10 关键修复）
         *
         * 事故：写闸门（服务端 _twofaWriteGuard）只在请求带 `X-CC-FP` 头时
         * 才调用 registerDevice(uid, fp)。扩展的普通请求从不带这个头
         * → 设备永远不被登记 → 每次刷新 needTwofa() 都判 new_device
         * → 用户「刷新页面就要输 2FA」。
         *
         * 现在所有 2FA 相关请求都带上指纹，服务端据此登记设备，
         * 同一台机器刷新时就是「已知设备 + 已知 IP」→ 不再要求验证。
         */
        var _fpHeader = '';
        try { _fpHeader = String(window.__cc2fa.store.getDeviceFingerprint() || ''); } catch (eFP) {}

        var _hdrs = {
            'Content-Type': 'application/json',
            'X-CC-Channel': 'beta',
            'X-CC-2FA': '1'
        };
        if (_fpHeader) _hdrs['X-CC-FP'] = _fpHeader;

        return fetch(url, {
            method: payload ? 'POST' : 'GET',
            credentials: 'include',
            headers: _hdrs,
            body: payload ? JSON.stringify(payload) : undefined
        }).then(function (r) {
            return r.json()['catch'](function () { return {}; });
        });
    }

    /* 同步一次状态并决定挂不挂遮罩 */
    function _cc2faSync() {
        try {
            var panel = document.getElementById('cm-chat-window');
            if (!panel) return;

            if (!_cc2faReady()) {
                try {
                    console.warn('[2FA] 模块未就绪 window.__cc2fa=',
                        typeof window.__cc2fa,
                        '（确认 twofa-bundle.js 已注入且在 content.js 之前）');
                } catch (e0) {}
                return;
            }

            var flow = _cc2faGet('flow');
            var ui = _cc2faGet('ui');

            /* ★ 页面加载时先从持久化存储恢复会话。
               flow._ticket 是内存变量，每次导航/刷新都归零，
               但票据在 chrome.storage.local 里 30 分钟内仍有效。
               不恢复的话 isUnlocked() 恒为 false → 每次都要重新输密码。 */
            try {
                var _saved = window.__cc2fa.store.getUnlockTicket(Date.now());
                if (_saved && _saved.ticket && !flow.isUnlocked()) {
                    flow.restore(_saved);
                }
            } catch (eR) {}

            /* ★★ 本地有有效票据 → 直接放过，不请求服务端 ★★
             *
             * 这是「刷新后又要输密码」的正解：
             *   · 票据在 chrome.storage 里 30 分钟有效，上面刚恢复进内存
             *   · 本地判定为已解锁就足够了；服务端在写操作时会验票（403 会回来）
             *   · 不再让服务端的状态查询覆盖本地有效票据
             */
            var _unlocked = false;
            try { _unlocked = !!flow.isUnlocked(); } catch (e1) {}
            if (_unlocked) {
                _cc2faState = 'unlocked';
                try { ui.unmountGate(panel); } catch (e2) {}
                _cc2faMounted = null;
                return;
            }

            /* 未解锁 → 问服务端要不要验证 */
            var fp = '';
            try { fp = String(window.__cc2fa.store.getDeviceFingerprint() || ''); } catch (e3) {}

            _cc2faApi('/api/cc/twofa/status?fp=' + encodeURIComponent(fp))
                .then(function (d) {
                    try {
                        /* ★★ 安全修复：fail-closed ★★
                         *
                         * 原代码在「无响应 / success:false」时直接标为 unlocked ——
                         * 只要让这个请求失败（断网、代理、DNS）就能绕过 2FA。
                         *
                         * 现在：状态未知 → 保守地要求验证。
                         * 这不是「卡死用户」：验证界面正常显示，输入密码即可继续；
                         * 真正的权威判定在服务端写闸门（票据无效会 403）。 */
                        /* ★ 记住风控原因（只用于决定是否显示提示条，不展示给用户） */
            try {
                window.__cc2faRiskReason = (d && d.reason) ? String(d.reason) : '';
            } catch (eRR) {}

            /* ★ 2026-12-19：服务端无会话(no_session) = 还没登录，不是要验证。
               绝不能挂 2FA 门，否则未登录用户被密码框挡住且输入也拿不到 token。 */
            if (d && (d.code === 'no_session' || d.code === 'not_logged_in')) {
                try { ui.unmountGate(panel); } catch (eN) {}
                _cc2faMounted = null;
                _cc2faState = 'unlocked';
                return;
            }
            if (!d || d.success === false) {
                            _cc2faState = 'need_unlock';
                            _cc2faMountGate(panel, 'need_unlock');
                            return;
                        }
                        /* 用服务端给的 state（更精确）：
                           need_setup / need_unlock / unlocked */
                        _cc2faState = d.state || (d.need ? 'need_unlock' : 'unlocked');
                        if (_cc2faState === 'unlocked') {
                            ui.unmountGate(panel);
                            _cc2faMounted = null;
                        } else {
                            _cc2faMountGate(panel, _cc2faState);
                        }
                    } catch (e4) {
                        try { console.warn('[2FA] 挂载失败：' + (e4 && e4.message)); } catch (e5) {}
                    }
                })['catch'](function (e6) {
                    try { console.warn('[2FA] 状态查询失败：' + (e6 && e6.message)); } catch (e7) {}
                    try { var u = _cc2faGet('ui'); if (u) u.unmountGate(panel); } catch (e8) {}
                });
        } catch (eTop) {
            try { console.warn('[2FA] 同步异常：' + (eTop && eTop.message)); } catch (e9) {}
        }
    }

    function _cc2faMountGate(panel, state) {
        /* 只有「同一个状态」才跳过重挂。
           原来是无条件跳过 —— 设置密码后切到确认页的调用被直接吞掉，
           表现为「点设置密码没反应」。 */
        if (_cc2faMounted && _cc2faMounted.gate && _cc2faMounted.gate.isConnected
            && _cc2faMounted.state === state) return;

        var ui = _cc2faGet('ui');
        var flow = _cc2faGet('flow');
        if (!ui || !flow) return;

        var m = null;
        try { m = ui.mountGate(panel, state); } catch (e) {
            try { console.warn('[2FA] mountGate 抛错：' + (e && e.stack || e && e.message)); } catch (e2) {}
            return;
        }
        if (!m) {
            try { console.warn('[2FA] mountGate 返回空（state=' + state + '）'); } catch (e3) {}
            return;
        }

        /* ★ 风控提示条：登录态因风控被撤销时说明情况，但不透露具体原因 */
        try { _cc2faRiskNotice(panel, state); } catch (eRN) {}
        /* 兜底：结构不完整时明确报出来，不要静默炸在 onclick 上 */
        if (!m.btn) {
            try {
                console.warn('[2FA] mountGate 返回缺 btn，实际 keys=' + Object.keys(m).join(','));
                console.warn('[2FA] bundle 版本=' + (window.__cc2faBuild || '未知') +
                            ' 期望=含 btn 字段');
            } catch (e4) {}
            /* 自愈：旧 bundle 的返回结构不完整时，直接用 DOM 查询兜底 */
            try {
                m.btn = m.gate && m.gate.querySelector ? m.gate.querySelector('button') : null;
                m.input = m.input || (m.gate && m.gate.querySelector ? m.gate.querySelector('input') : null);
                m.err = m.err || (m.gate && m.gate.querySelector ? m.gate.querySelector('.e') : null);
                if (!m.capBox && m.gate && m.gate.querySelector) {
                    m.capBox = m.gate.querySelector('#cc2fa-cap');
                }
                if (m.capBox && !m.capFrame) m.capFrame = m.capBox.firstElementChild;
                if (m.btn) {
                    try { console.warn('[2FA] 已用 DOM 兜底修复 btn'); } catch (e5) {}
                } else {
                    try { console.warn('[2FA] 兜底也失败：gate 里没有 button'); } catch (e6) {}
                    return;
                }
            } catch (e7) {
                try { console.warn('[2FA] 兜底异常：' + e7.message); } catch (e8) {}
                return;
            }
        }
        _cc2faMounted = m;

        /* 点「验证」/「设置密码」/「确认」 */
        m.btn.onclick = function () {
            var pwd = String(m.input.value || '');
            m.err.textContent = '';

            /* ══ 设置流程第一步：先存下来，切到确认页 ══
               8 位密码输错就没法登录，必须让用户确认一次。 */
            if (!m.isConfirm && m.state === 'need_setup') {
                var chk = _cc2faGet('crypto');
                var fmtOk = true;
                try { fmtOk = !chk || chk.validatePassword(pwd).ok; } catch (e) { fmtOk = true; }
                if (!fmtOk) {
                    m.boxes.classList.add('bad');
                    m.err.textContent = '密码需 8 位，可用大小写字母、数字与 ! ?';
                    return;
                }
                _cc2faPendingPwd = pwd;
                _cc2faMountGate(panel, 'confirm');
                return;
            }

            /* ══ 设置流程第二步：两次必须一致 ══ */
            if (m.isConfirm) {
                if (pwd !== _cc2faPendingPwd) {
                    m.boxes.classList.add('bad');
                    m.err.textContent = '两次输入不一致，请重新设置';
                    _cc2faPendingPwd = '';
                    setTimeout(function () {
                        try { _cc2faMountGate(panel, 'need_setup'); } catch (e) {}
                    }, 900);
                    return;
                }
                pwd = _cc2faPendingPwd;
                _cc2faPendingPwd = '';
            }

            m.btn.disabled = true;
            m.btn.textContent = '验证中…';

            _cc2faInlineCaptcha(m).then(function (capToken) {
                if (!capToken) throw new Error('captcha_required');
                var _fp = (function () {
                    try { return String(window.__cc2fa.store.getDeviceFingerprint() || ''); } catch (e) { return ''; }
                })();
                /* ★ 关键分流：
                   「设置密码」→ /password (action=setup)，服务端 setPassword
                   「验证身份」→ /unlock，服务端 verifyPassword
                   原来一律走 unlock —— 而 unlock 只做验证，用户还没设过密码，
                   verifyPassword 必然 false → 403，表现为「设密码一直失败」。 */
                if (m.state === 'need_setup' || m.isConfirm) {
                    return _cc2faApi('/api/cc/twofa/password', {
                        action: 'setup',
                        newPwd: pwd,
                        captchaToken: capToken,
                        deviceFp: _fp
                    });
                }
                return _cc2faApi('/api/cc/twofa/unlock', {
                    password: pwd,
                    captchaToken: capToken,
                    deviceFp: _fp
                });
            }).then(function (d) {
                if (!d || !d.ok) {
                    m.btn.disabled = false;
                    m.btn.textContent = m.isConfirm ? '确认' : (m.state === 'need_setup' ? '设置密码' : '继续');
                    m.boxes.classList.add('bad');
                    var code = (d && d.code) || 'failed';
                    m.err.textContent =
                        code === 'bad_password' ? '密码不正确' :
                        code === 'need_identity' ? '登录态已失效：请先在编程猫登录，再回来重试' :
                        code === 'captcha_invalid' ? '人机验证未通过' :
                        code === 'bad_password_format' ? '密码需 8 位，可用大小写字母、数字与 ! ?' :
                        code === 'no_session' ? '登录态已失效，请重新登录' :
                        '验证失败，请重试';
                    return;
                }
                /* 成功 → 存会话 + 立即装回内存
                   ★ 关键：服务端 setup 成功会签发解锁会话。
                   不装回 flow 的话，isUnlocked() 仍为 false，
                   接下来的写操作会被要求再验证。 */
                try {
                    var expMs = Date.now() + (Number(d.expiresIn) > 0 ? Number(d.expiresIn) * 1000 : 1800 * 1000);
                    var _tk = d.session || d.ticket || '';
                    window.__cc2fa.store.setUnlockTicket(_tk, expMs);
                    if (_tk) {
                        try { window.__cc2fa.flow.restore({ ticket: _tk, exp: expMs }); } catch (eR) {}
                    }
                } catch (e) {}
                try { ui.playSuccessSound(); } catch (e) {}

                /* ══════════════════════════════════════════════════════
                 * ★ 首次设置密码后必须给出恢复码下载入口
                 *
                 * 原来设完密码直接消失，用户手上没有任何恢复手段 ——
                 * 忘记密码时只能干等 24 小时冷却。恢复码本该在
                 * 「设置成功」这一刻生成并让用户保存，这是最后的机会：
                 * 之后再想看就必须先解锁。
                 * ══════════════════════════════════════════════════════ */
                if (m.state === 'need_setup' || m.isConfirm) {
                    /* ★ 2026-12-12：恢复码由服务端生成，随 setup 响应一次性下发。
                       前端不再自己生成、也不再调 /recovery save（该动作已废弃）。 */
                    _cc2faShowRecoveryStep(panel, function () {
                        _cc2faFinishSuccess(panel, m);
                    }, d.recoveryCodes);
                    return;
                }

                _cc2faFinishSuccess(panel, m);
            })['catch'](function (e) {
                m.btn.disabled = false;
                m.btn.textContent = m.isConfirm ? '确认' : (m.state === 'need_setup' ? '设置密码' : '继续');
                var msg = (e && e.message) || '';
                m.err.textContent = (msg === 'captcha_required')
                    ? '请先完成人机验证'
                    : ('验证失败：' + (msg || '请重试'));
            });
        };;

        m.input.onkeydown = function (ev) {
            if (ev.key === 'Enter') m.btn.onclick();
        };

        /* ★ forgot 在「设置/确认」态是 null（还没设过密码，无从忘记）——
           不加保护直接赋 onclick 会抛 TypeError，导致整个挂载流程中断，
           表现为「点设置密码毫无反应」。 */
        if (m.forgot) {
            m.forgot.onclick = function (ev) {
                ev.preventDefault();
                _cc2faShowForgot(panel);
            };
        }

        try { m.input.focus(); } catch (e) {}
    }

    /* ══════ 内建人机验证（扩展自身代码，不依赖网站） ══════
       组件来自 twofa-captcha-bundle.js —— 测试页的 CSS/结构/逻辑原样搬入，
       跑在 Shadow DOM 里：宿主页面 CSS 进不来，本组件样式出不去。 */
    function _cc2faInlineCaptcha(m) {
        return new Promise(function (resolve) {
            try {
                if (!m || !m.capBox || !m.capFrame) { resolve(''); return; }

                var cap = null;
                try { cap = (typeof window !== 'undefined' && window.__cc2faCaptcha) ? window.__cc2faCaptcha : null; } catch (e) {}

                if (!cap || typeof cap.mount !== 'function') {
                    try { console.warn('[2FA] 验证码组件未加载（twofa-captcha-bundle.js）'); } catch (e2) {}
                    resolve('');
                    return;
                }

                /* ★ 2026-12-12：插件内的弹窗必须浅色（用户：「插件内的主题应该是浅色！」）。
                   bundle 的 mount() 会读这个标志，决定是否追加 LIGHT 覆盖层。
                   官网页加载的是同一份 bundle，但它不设这个标志 → 保持深色。 */
                try { window.__cc2faLight = true; } catch (eL) {}

                var done = false;
                function finish(tk) {
                    if (done) return;
                    done = true;

                    /* ══════════════════════════════════════════════════
                     * ★ 通过后的时序（用户反馈「勾号动画来不及播就消失」）
                     *
                     * 原顺序：destroy() → 退场 → resolve
                     *   destroy 把组件连同勾号一起删掉，动画根本没机会播。
                     *
                     * 现在：
                     *   ① 加 .passed 让「✓ 通过」显示出来
                     *   ② 停留 700ms 让用户看清
                     *   ③ 退场 170ms
                     *   ④ 才 destroy + resolve
                     * ══════════════════════════════════════════════════ */
                    /* ★ 不自己画勾 —— 验证码组件（rjyz-test）内部已有
                       漂亮的 SVG 描边勾 + 光圈扩散 + 旋转弧。
                       我们只需要「停留一会儿」让它播完，不要再盖一层字符。 */
                    try {
                        if (capInst && typeof capInst.markPassed === 'function') capInst.markPassed();
                    } catch (eM) {}

                    setTimeout(function () {
                        /* ② 退场 */
                        try {
                            m.capBox.classList.add('leaving');
                        } catch (eL0) {}
                        setTimeout(function () {
                            try { m.capBox.classList.remove('on'); } catch (eL) {}
                            try { m.capBox.classList.remove('leaving'); } catch (eL2) {}
                            /* ③ 最后才销毁组件 */
                            try { if (capInst && capInst.destroy) capInst.destroy(); } catch (eD) {}
                            resolve(tk || '');
                        }, 170);
                    }, 700);
                }

                m.capBox.classList.add('on');

                var capInst = cap.mount(
                    m.capFrame,
                    function (r) {
                        /* 拖拽通过 → 拿 token（服务端校验签名，客户端只是搬运） */
                        finish(String((r && r.token) || ''));
                    },
                    function (code) {
                        try { console.warn('[2FA] 验证码失败：' + code); } catch (e) {}
                    }
                );

                /* 90 秒超时 */
                setTimeout(function () { if (!done) finish(''); }, 90000);
            } catch (e) {
                try { console.warn('[2FA] 验证码挂载异常：' + (e && e.message)); } catch (e2) {}
                resolve('');
            }
        });
    }

    /* 忘记密码：恢复码 / 直接关闭（24h 冷却） */
    /* ══════ 2FA：成功过渡 + 恢复码步骤 ══════ */

    /**
     * 成功态 → 停留 → 淡出 → 卸载。
     * 关键点：必须让用户「看见」成功，不能瞬间消失。
     */
    function _cc2faFinishSuccess(panel, m) {
        try {
            if (m.err) { m.err.textContent = ''; m.err.classList.remove('bad'); }
            if (m.boxes) m.boxes.classList.remove('bad');
            if (m.btn) {
                m.btn.disabled = true;
                m.btn.textContent = '✓ 已完成';
                m.btn.classList.add('cc2fa-ok');
            }
            if (m.forgot) m.forgot.style.display = 'none';
        } catch (eD) {}

        /* 停留 950ms 让用户看清「✓ 已完成」，再淡出 260ms */
        setTimeout(function () {
            try {
                var _g = panel.querySelector('#' + 'cc2fa');
                if (_g) _g.classList.add('leaving');
            } catch (eL) {}
            setTimeout(function () {
                try { window.__cc2fa.ui.unmountGate(panel); } catch (e2) {}
                _cc2faMounted = null;
                _cc2faState = 'unlocked';
            }, 260);
        }, 950);
    }

    /**
     * 首次设置密码后展示恢复码（★ 2026-12-12 改版）。
     *
     * 用户要求：「恢复码不可通过任何手段恢复、重置！
     *   只有在修改/作废后重新设置密码后，作废上次的恢复码，生成新的恢复码！」
     *
     * 所以：
     *   · 码由**服务端**生成，随 setup 响应一次性下发（d.recoveryCodes）
     *   · 前端只负责展示 + 让用户保存，绝不生成码、绝不回调 save
     *   · 关掉这个面板就再也拿不到（要再拿必须改密/作废重设）
     *
     * @param {HTMLElement} panel
     * @param {Function} done 用户确认保存后回调
     * @param {string[]} serverCodes 服务端下发的明文恢复码
     */
    function _cc2faShowRecoveryStep(panel, done, serverCodes) {
        var m = _cc2faMounted;
        if (!m) { try { done(); } catch (e) {} return; }

        var ui = window.__cc2fa && window.__cc2fa.ui;
        if (!ui) { try { done(); } catch (e) {} return; }

        var codes = Array.isArray(serverCodes) ? serverCodes.slice() : [];
        if (!codes.length) { try { done(); } catch (e1) {} return; }

        var gate = m.gate || panel.querySelector('#cc2fa');
        var card = m.card || gate;
        if (!card) { try { done(); } catch (e) {} return; }

        /* ══════════════════════════════════════════════════════════
         * ★ 彻底清空 card 后重建 —— 不依赖任何旧元素引用。
         *
         * 原实现用 style.display='none' 逐个隐藏标题/格子/按钮，
         * 但 mountGate 返回对象里根本没有 title/desc，
         * 隐藏静默失败 → 旧内容全留着、恢复码追加在下面 → 溢出。
         *
         * 现在直接把 card 清空重画，无论先前是什么状态都不会残留。
         * ══════════════════════════════════════════════════════════ */
        try { card.innerHTML = ''; } catch (eC) {}

        /* 标题 */
        var tEl = document.createElement('div');
        tEl.style.cssText = 'font-family:inherit;font-size:19px;font-weight:600;' +
            'line-height:1.3;color:#1d1d1f;margin:0 0 6px;';
        tEl.textContent = '保存恢复码';
        card.appendChild(tEl);

        /* 说明 */
        var dEl = document.createElement('div');
        dEl.style.cssText = 'font-family:inherit;font-size:13.5px;line-height:1.55;' +
            'color:#6e6e73;margin:0 0 14px;';
        dEl.textContent = '忘记密码时用其中任意一个。每个只能用一次，请现在就保存。';
        card.appendChild(dEl);

        /* 恢复码图（webp，透明底两列；失败回退文字）
           ★ 2026-12-11：去掉 border 与独立底色 —— 用户要求「不要一眼看出来是图片」。
           画布本身已是透明底，这里再留边框/灰底就又会露馅。 */
        var img = document.createElement('img');
        img.alt = '恢复码';
        img.style.cssText = 'display:none;width:100%;height:auto;margin:0 0 10px;' +
            'border:none;background:transparent;';
        card.appendChild(img);

        var fallback = document.createElement('div');
        fallback.style.cssText = 'display:none;grid-template-columns:1fr 1fr;gap:8px;margin:0 0 10px;';
        card.appendChild(fallback);

        function _paintFallback(arr) {
            fallback.style.display = 'grid';
            for (var k = 0; k < arr.length; k++) {
                var cell = document.createElement('div');
                cell.textContent = arr[k];
                cell.style.cssText = 'padding:9px 10px;text-align:center;' +
                    'font-family:ui-monospace,Menlo,monospace;font-size:15px;font-weight:600;' +
                    'letter-spacing:.06em;color:#1d1d1f;background:#f5f5f7;border-radius:9px;' +
                    'user-select:all;';
                fallback.appendChild(cell);
            }
        }

        var _url = '';
        try {
            Promise.resolve(ui.showRecoveryCodes(panel, codes, { onFallback: _paintFallback }))
                .then(function (r) {
                    if (r && r.mode === 'webp' && r.blob) {
                        try {
                            _url = URL.createObjectURL(r.blob);
                            img.src = _url;
                            img.style.display = 'block';
                        } catch (eU) { _paintFallback(codes); }
                    } else {
                        _paintFallback(codes);
                    }
                })['catch'](function () { _paintFallback(codes); });
        } catch (eShow) { _paintFallback(codes); }

        /* 下载（一次性） */
        var dl = document.createElement('button');
        dl.type = 'button';
        dl.textContent = '下载恢复码 (.txt)';
        var _dlDone = false;
        dl.style.cssText = 'width:100%;height:44px;margin:0 0 10px;border-radius:11px;' +
            'border:1px solid #8e8e93;background:#fff;color:#0071e3;' +
            'font-family:inherit;font-size:15px;font-weight:600;cursor:pointer;';
        dl.onclick = function () {
            if (_dlDone) return;
            _dlDone = true;
            dl.disabled = true;
            dl.textContent = '✓ 已下载';
            dl.style.color = '#86868b';
            dl.style.borderColor = '#e5e5ea';
            try {
                var body = 'CodeChat 2FA 恢复码\n' +
                    '生成时间：' + new Date().toLocaleString('zh-CN') + '\n' +
                    '每个码只能使用一次，请妥善保管。\n\n' +
                    codes.join('\n') + '\n';
                var blob = new Blob([body], { type: 'text/plain;charset=utf-8' });
                var u = URL.createObjectURL(blob);
                var a = document.createElement('a');
                a.href = u; a.download = 'CodeChat-recovery.txt';
                document.body.appendChild(a); a.click();
                setTimeout(function () {
                    try { URL.revokeObjectURL(u); } catch (e) {}
                    try { a.remove(); } catch (e) {}
                }, 1000);
            } catch (eDl) {}
        };
        card.appendChild(dl);

        /* 完成（唯一主动作） */
        var okBtn = document.createElement('button');
        okBtn.type = 'button';
        okBtn.textContent = '我已保存，完成';
        okBtn.style.cssText = 'width:100%;height:48px;margin:0;border-radius:12px;' +
            'border:0;background:#0071e3;color:#fff;font-family:inherit;' +
            'font-size:16px;font-weight:600;cursor:pointer;';
        okBtn.onclick = function () {
            okBtn.disabled = true;
            okBtn.textContent = '✓ 已完成';
            try { if (_url) URL.revokeObjectURL(_url); } catch (e) {}
            try { done(); } catch (e) {}
        };
        card.appendChild(okBtn);
    }

    /**
     * 「找回访问权限」页面。
     *
     * 不复用 mountGate —— 它自带 8 格密码输入和「继续」按钮，
     * 之前靠 style.display='none' 隐藏，引用一失效旧元素就全露出来。
     * 这里自己建容器，只放恢复码相关的东西。
     *
     * @param {HTMLElement} panel
     * @param {string} prevState 返回时要回到的状态（need_unlock / need_setup）
     */
    /**
     * 弹出 2FA 密码输入框（用于「签发 token 需要验证」的场景）。
     *
     * 与解锁框的区别：这里输完不是调 unlock，而是把密码回传给 background，
     * 由它带着暂存的原始请求（含编程猫 cookie）+ 密码重新签发 token。
     */
    var _cc2faAskOpen = false;
    function _cc2faAskPasswordInline() {
        if (_cc2faAskOpen) return;
        var ui = _cc2faGet('ui');
        if (!ui) return;

        var panel = document.getElementById('cm-chat-window');
        if (!panel) {
            /* 面板没开就先打开，否则用户看不到输入框 */
            try { if (typeof _cmShowPanel === 'function') _cmShowPanel(); } catch (e) {}
            panel = document.getElementById('cm-chat-window');
            if (!panel) return;
        }

        _cc2faAskOpen = true;
        var m = null;
        try { m = ui.mountGate(panel, 'need_unlock'); } catch (e) { _cc2faAskOpen = false; return; }
        if (!m) { _cc2faAskOpen = false; return; }

        try {
            if (m.title) m.title.textContent = '登录态已失效';
            if (m.desc) m.desc.textContent = '输入双重验证密码，以重新获取登录状态。';
        } catch (e) {}

        function closeAll() {
            _cc2faAskOpen = false;
            try { ui.unmountGate(panel); } catch (e) {}
        }

        if (m.btn) {
            m.btn.onclick = function () {
                var pwd = String((m.input && m.input.value) || '');
                if (!/^[A-Za-z0-9!?]{8}$/.test(pwd)) {
                    if (m.err) {
                        m.err.textContent = '密码需 8 位，可用大小写字母、数字与 ! ?';
                        m.err.classList.add('bad');
                    }
                    return;
                }
                m.btn.disabled = true;
                m.btn.textContent = '验证中…';
                try {
                    chrome.runtime.sendMessage({ type: 'cc_twofa_pwd', pwd: pwd }, function (r) {
                        if (r && r.ok) {
                            try { ui.playSuccessSound(); } catch (e) {}
                            setTimeout(closeAll, 600);
                        } else {
                            m.btn.disabled = false;
                            m.btn.textContent = '继续';
                            if (m.err) {
                                m.err.textContent = '密码不正确，请重试';
                                m.err.classList.add('bad');
                            }
                        }
                    });
                } catch (e) {
                    m.btn.disabled = false;
                    m.btn.textContent = '继续';
                }
            };
        }

        if (m.input) {
            m.input.onkeydown = function (ev) {
                if (ev.key === 'Enter') { ev.preventDefault(); if (m.btn) m.btn.click(); }
            };
            setTimeout(function () { try { m.input.focus(); } catch (e) {} }, 60);
        }
    }

    /**
     * 修改双重验证密码（计划 Task 8）。
     *
     * 结构：旧密码 → 新密码 → 再输一次 → 提交
     * 成功后重新生成恢复码（旧的全部作废），并展示新的。
     *
     * @param {HTMLElement} panel
     */
    function showChangePassword(panel) {
        var ui = _cc2faGet('ui');
        if (!ui || !panel) return;

        try { ui.unmountGate(panel); } catch (e) {}

        /* ── 容器 ── */
        var gate = document.createElement('div');
        gate.id = 'cc2fa';
        gate.setAttribute('role', 'dialog');
        gate.setAttribute('aria-modal', 'true');
        gate.style.cssText = 'position:absolute;inset:0;z-index:2147483000;display:flex;' +
            'align-items:center;justify-content:center;background:rgba(255,255,255,.96);' +
            'border-radius:inherit;padding:18px;box-sizing:border-box;overflow-y:auto;';

        var card = document.createElement('div');
        card.style.cssText = 'width:100%;max-width:340px;background:#fff;border-radius:16px;' +
            'box-shadow:0 12px 40px rgba(0,0,0,.14),0 2px 8px rgba(0,0,0,.06);' +
            'padding:22px 20px 18px;box-sizing:border-box;' +
            'font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Helvetica Neue",Arial,sans-serif;';
        gate.appendChild(card);
        panel.appendChild(gate);

        /* ── 标题 / 说明 ── */
        var title = document.createElement('div');
        title.textContent = '修改双重验证密码';
        title.style.cssText = 'font-size:19px;font-weight:600;line-height:1.3;color:#1d1d1f;margin:0 0 6px;';
        card.appendChild(title);

        var desc = document.createElement('div');
        desc.textContent = '输入当前密码，再设置一个新的 8 位密码。修改后旧的恢复码会作废。';
        desc.style.cssText = 'font-size:13.5px;line-height:1.55;color:#6e6e73;margin:0 0 16px;';
        card.appendChild(desc);

        /* ── 三组 8 格输入 ── */
        function makeField(labelText, inputId) {
            var wrap = document.createElement('div');
            wrap.style.cssText = 'margin:0 0 14px;';

            var lab = document.createElement('label');
            lab.textContent = labelText;
            lab.setAttribute('for', inputId);
            lab.style.cssText = 'display:block;font-size:13px;font-weight:600;color:#1d1d1f;margin:0 0 6px;';
            wrap.appendChild(lab);

            var rel = document.createElement('div');
            rel.style.cssText = 'position:relative;';

            var cells = document.createElement('div');
            cells.style.cssText = 'display:grid;grid-template-columns:repeat(8,1fr);gap:6px;';
            var cellEls = [];
            for (var i = 0; i < 8; i++) {
                var c = document.createElement('div');
                c.style.cssText = 'aspect-ratio:1/1.18;display:flex;align-items:center;' +
                    'justify-content:center;border:1.5px solid #8e8e93;border-radius:9px;' +
                    'background:#fff;font-size:17px;font-weight:600;color:#1d1d1f;' +
                    'box-sizing:border-box;pointer-events:none;';
                cells.appendChild(c);
                cellEls.push(c);
            }

            var inp = document.createElement('input');
            inp.id = inputId;
            inp.type = 'password';
            inp.maxLength = 8;
            inp.autocomplete = 'off';
            inp.spellcheck = false;
            inp.setAttribute('aria-label', labelText);
            inp.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;' +
                'opacity:0;border:0;padding:0;margin:0;font-size:16px;cursor:text;';

            rel.appendChild(cells);
            rel.appendChild(inp);
            wrap.appendChild(rel);

            /* 填格 */
            function paint() {
                var v = String(inp.value || '');
                for (var k = 0; k < 8; k++) {
                    var ch = v.charAt(k);
                    cellEls[k].textContent = ch ? '\u2022' : '';
                    cellEls[k].style.borderColor = ch ? '#86868b'
                        : (document.activeElement === inp && k === v.length ? '#0071e3' : '#8e8e93');
                    cellEls[k].style.boxShadow = (document.activeElement === inp && k === v.length && !ch)
                        ? '0 0 0 3px rgba(0,113,227,.16)' : 'none';
                }
            }
            inp.addEventListener('input', function () {
                var v = String(inp.value || '').replace(/[^A-Za-z0-9!?]/g, '').slice(0, 8);
                if (v !== inp.value) inp.value = v;
                paint();
                onAnyChange();
            });
            inp.addEventListener('focus', paint);
            inp.addEventListener('blur', paint);

            card.appendChild(wrap);
            return { input: inp, paint: paint };
        }

        var fOld = makeField('当前密码', 'cc2fa-chg-old');
        var fNew = makeField('新密码', 'cc2fa-chg-new');
        var fCfm = makeField('再输一次新密码', 'cc2fa-chg-cfm');

        /* ── 提示 ── */
        var hint = document.createElement('div');
        hint.textContent = '8 位，可用大小写字母、数字和 ! ?';
        hint.style.cssText = 'font-size:12.5px;line-height:1.5;color:#86868b;margin:-4px 0 12px;';
        card.appendChild(hint);

        var err = document.createElement('div');
        err.setAttribute('role', 'alert');
        err.style.cssText = 'display:none;font-size:13px;line-height:1.45;color:#d70015;margin:0 0 12px;';
        card.appendChild(err);

        function showErr(msg) {
            err.textContent = msg ? ('\u26a0 ' + msg) : '';
            err.style.display = msg ? 'block' : 'none';
        }

        /* ── 主按钮 ── */
        var submit = document.createElement('button');
        submit.type = 'button';
        submit.textContent = '保存新密码';
        submit.style.cssText = 'display:flex;align-items:center;justify-content:center;' +
            'width:100%;height:48px;margin:0 0 8px;border-radius:12px;border:0;' +
            'background:#e8e8ed;color:#6e6e73;font-family:inherit;font-size:16px;' +
            'font-weight:600;cursor:default;';
        card.appendChild(submit);

        /* ── 取消 ── */
        var cancel = document.createElement('button');
        cancel.type = 'button';
        cancel.textContent = '取消';
        cancel.style.cssText = 'display:flex;align-items:center;justify-content:center;' +
            'width:100%;height:44px;margin:0;border-radius:11px;border:0;' +
            'background:transparent;color:#0071e3;font-family:inherit;' +
            'font-size:15px;font-weight:500;cursor:pointer;';
        cancel.onclick = function () {
            try { ui.unmountGate(panel); } catch (e) {}
            try { _cc2faMountGate(panel, 'need_unlock'); } catch (e) {}
        };
        card.appendChild(cancel);

        /* ── 校验与提交 ── */
        var OK_RE = /^[A-Za-z0-9!?]{8}$/;

        function onAnyChange() {
            var a = String(fOld.input.value || '');
            var b = String(fNew.input.value || '');
            var c = String(fCfm.input.value || '');
            var ok = OK_RE.test(a) && OK_RE.test(b) && b === c;
            submit.style.background = ok ? '#0071e3' : '#e8e8ed';
            submit.style.color = ok ? '#fff' : '#6e6e73';
            submit.style.cursor = ok ? 'pointer' : 'default';
            submit.disabled = !ok;
            if (c.length === 8 && b !== c) showErr('两次输入的新密码不一致');
            else showErr('');
        }
        fOld.input.addEventListener('input', onAnyChange);
        fNew.input.addEventListener('input', onAnyChange);
        fCfm.input.addEventListener('input', onAnyChange);
        onAnyChange();

        submit.onclick = function () {
            if (submit.disabled) return;
            var oldPwd = String(fOld.input.value || '');
            var newPwd = String(fNew.input.value || '');
            if (newPwd === oldPwd) { showErr('新密码不能与当前密码相同'); return; }

            submit.disabled = true;
            submit.textContent = '保存中…';
            showErr('');

            ui.changePassword({ oldPwd: oldPwd, newPwd: newPwd }).then(function (r) {
                if (!r || !r.ok) {
                    submit.disabled = false;
                    submit.textContent = '保存新密码';
                    var code = (r && r.code) || '';
                    showErr(
                        code === 'old_password_wrong' ? '当前密码不正确' :
                        code === 'bad_password_format' ? '新密码需 8 位，可用大小写字母、数字与 ! ?' :
                        code === 'no_session' ? '登录态已失效，请重新登录' :
                        '修改失败，请重试'
                    );
                    onAnyChange();
                    return;
                }
                /* 成功 → 服务端已作废旧码并下发新码（r.recoveryCodes） */
                submit.textContent = '\u2713 已保存';
                submit.style.background = '#0a7d5a';
                desc.textContent = '密码已修改。旧恢复码已全部作废，下面是新的恢复码。';
                setTimeout(function () {
                    try { ui.unmountGate(panel); } catch (e) {}
                    /* 展示服务端下发的新码（前端不再生成、不再回调 save） */
                    try {
                        _cc2faShowRecoveryStep(panel, function () {
                            try { ui.unmountGate(panel); } catch (e) {}
                            try { _cc2faMountGate(panel, 'need_unlock'); } catch (e) {}
                        }, r.recoveryCodes);
                    } catch (e) {
                        try { ui.unmountGate(panel); } catch (e2) {}
                    }
                }, 700);
            })['catch'](function () {
                submit.disabled = false;
                submit.textContent = '保存新密码';
                showErr('网络异常，请重试');
                onAnyChange();
            });
        };

        setTimeout(function () { try { fOld.input.focus(); } catch (e) {} }, 60);
    }

    /**
     * 风控提示条。
     *
     * 只在「登录态因风控被撤销」时显示：
     *   state === 'need_unlock' 且 上次 sync 拿到了风控 reason。
     *
     * 文案固定，不透露 ip_change / new_device 等具体原因 ——
     * 泄露原因等于告诉攻击者哪项触发了检测。
     *
     * 依据 apple-design：
     *   writing.md › Write clear error messages
     *     → 说清发生了什么 + 给出下一步，不责怪用户
     *   color.md › Avoid using the same color to mean different things
     *     → 用语义变量，不写死一次性色值
     *   accessibility.md › Contrast
     *     → 正文对比度 ≥ 4.5:1
     *
     * ★ 位置教训（2026-12-10）：
     *   原来查的是 '.cm-2fa-card'，这个类名根本不存在 → 落到
     *   panel.insertBefore(...) → 插进聊天面板顶层，被挤成窄条，
     *   文字竖排成一列（用户截图）。现在精确取 gate 内的卡片。
     */
    function _cc2faRiskNotice(panel, state) {
        if (!panel) return;
        if (state !== 'need_unlock' && state !== 'revoked') return;

        var reason = '';
        try { reason = String(window.__cc2faRiskReason || ''); } catch (e) {}

        /* 只有风控类原因才显示提示 */
        var RISK_REASONS = { ip_change: 1, new_device: 1, device_change: 1, risk: 1, revoked: 1 };
        if (!RISK_REASONS[reason]) return;

        /* 已存在就不重复插 */
        if (panel.querySelector('.cc2fa-risk')) return;

        /* ★ 先找到承载内容的卡片 —— 提示条必须和标题/输入框在同一个白卡里，
           否则会被面板的 flex 布局压成竖排窄条。 */
        var card = null;
        try {
            card = panel.querySelector('#cc2fa .c')
                || panel.querySelector('#cc2fa > div')
                || panel.querySelector('#cc2fa-gate .c');
        } catch (e) {}
        if (!card) return;      /* 找不到卡片就不插 —— 宁可不显示，也不要错位 */

        var el = document.createElement('div');
        el.className = 'cc2fa-risk';
        el.setAttribute('role', 'status');
        /* 配色走 CSS 变量（在 twofa-ui.js 的 _css() 里定义），
           保证与面板主题一致，且能一处调整。 */
        el.style.cssText = [
            'display:flex;align-items:flex-start;gap:8px;',
            'margin:0 0 16px;padding:10px 12px;box-sizing:border-box;',
            'width:100%;max-width:100%;',
            'background:var(--cc2fa-risk-bg,#f5f5f7);',
            'border:1px solid var(--cc2fa-risk-line,rgba(0,0,0,.07));',
            'border-radius:10px;',
            'font-size:12.5px;line-height:1.5;',
            'color:var(--cc2fa-risk-text,#3a3a3c);',
            'font-family:inherit;',
            'white-space:normal;word-break:normal;overflow-wrap:break-word;'
        ].join('');

        /* 图标：不用 emoji，用内联 SVG（icons.md：与其他图标同一视觉语言） */
        var icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        icon.setAttribute('viewBox', '0 0 24 24');
        icon.setAttribute('width', '15');
        icon.setAttribute('height', '15');
        icon.setAttribute('fill', 'none');
        icon.setAttribute('stroke', 'currentColor');
        icon.setAttribute('stroke-width', '2');
        icon.setAttribute('stroke-linecap', 'round');
        icon.setAttribute('stroke-linejoin', 'round');
        icon.setAttribute('aria-hidden', 'true');
        icon.style.cssText = 'flex:0 0 auto;margin-top:1px;color:var(--cc2fa-risk-icon,#8a8a8e);';
        icon.innerHTML = '<circle cx="12" cy="12" r="10"/><path d="M12 8v4"/><path d="M12 16h.01"/>';

        var text = document.createElement('span');
        text.style.cssText = 'flex:1 1 auto;min-width:0;white-space:normal;';
        /* ★ 按原因分文案 —— 用户要求撤销时提示
             「由于某些原因，您的登录态已被撤销，请重新登录。」
           其余风控原因给更具体的说明，避免「莫名其妙要我输密码」。 */
        var RISK_TEXT = {
            revoked: '由于某些原因，您的登录态已被撤销，请重新登录。',
            ip_change: '检测到网络环境变化，为保护账号安全，请重新验证。',
            device_lost: '设备信息异常，请重新验证以确认身份。',
            new_device: '这是首次在此设备使用，请完成验证。',
            device_change: '检测到设备变化，请重新验证。',
            risk: '账号存在安全风险，请重新验证。'
        };
        text.textContent = RISK_TEXT[reason] || RISK_TEXT.revoked;

        el.appendChild(icon);
        el.appendChild(text);

        /* 插到卡片顶部（标题之前） */
        if (card.firstChild) card.insertBefore(el, card.firstChild);
        else card.appendChild(el);

        /* 淡入（motion.md：短暂、有意义） */
        try {
            el.style.opacity = '0';
            el.style.transform = 'translateY(-4px)';
            el.style.transition = 'opacity .22s cubic-bezier(.32,.72,0,1), transform .22s cubic-bezier(.32,.72,0,1)';
            requestAnimationFrame(function () {
                el.style.opacity = '1';
                el.style.transform = 'none';
            });
        } catch (e) {}
    }

    function _cc2faShowForgot(panel, prevState) {
        var ui = _cc2faGet('ui');
        var store = _cc2faGet('store');
        if (!ui) return;

        var _back = prevState || (window.__cc2fa && window.__cc2fa._lastState) || 'need_unlock';

        try { ui.unmountGate(panel); } catch (e) {}

        /* ── 自建容器（不复用 mountGate）── */
        var gate = document.createElement('div');
        gate.id = 'cc2fa';
        gate.setAttribute('role', 'dialog');
        gate.setAttribute('aria-modal', 'true');
        gate.style.cssText = 'position:absolute;inset:0;z-index:2147483000;display:flex;' +
            'align-items:center;justify-content:center;background:rgba(255,255,255,.96);' +
            'border-radius:inherit;padding:18px;box-sizing:border-box;overflow-y:auto;';

        var card = document.createElement('div');
        card.style.cssText = 'width:100%;max-width:340px;background:#fff;border-radius:16px;' +
            'box-shadow:0 12px 40px rgba(0,0,0,.14),0 2px 8px rgba(0,0,0,.06);' +
            'padding:22px 20px 18px;box-sizing:border-box;' +
            'font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Helvetica Neue",Arial,sans-serif;';
        gate.appendChild(card);
        panel.appendChild(gate);

        /* ── 标题 ── */
        var title = document.createElement('div');
        title.textContent = '找回访问权限';
        title.style.cssText = 'font-size:19px;font-weight:600;line-height:1.3;color:#1d1d1f;margin:0 0 6px;';
        card.appendChild(title);

        /* ── 说明 ── */
        var desc = document.createElement('div');
        desc.textContent = '输入一个恢复码继续。每个恢复码只能使用一次。';
        desc.style.cssText = 'font-size:13.5px;line-height:1.55;color:#6e6e73;margin:0 0 16px;';
        card.appendChild(desc);

        /* ── 恢复码输入（单个输入框，8 位）── */
        var inp = document.createElement('input');
        inp.type = 'text';
        inp.maxLength = 8;
        inp.autocomplete = 'off';
        inp.spellcheck = false;
        inp.placeholder = '恢复码（8 位）';
        inp.setAttribute('aria-label', '恢复码');
        inp.style.cssText = 'display:block;width:100%;box-sizing:border-box;height:48px;' +
            'padding:0 14px;margin:0 0 10px;border-radius:11px;border:1.5px solid #8e8e93;' +
            'background:#fff;color:#1d1d1f;font-family:inherit;font-size:16px;' +
            'letter-spacing:.1em;outline:none;';
        inp.addEventListener('focus', function () { inp.style.borderColor = '#0071e3'; });
        inp.addEventListener('blur', function () { inp.style.borderColor = '#8e8e93'; });
        card.appendChild(inp);

        /* ── 错误提示 ── */
        var err = document.createElement('div');
        err.setAttribute('role', 'alert');
        err.style.cssText = 'display:none;font-size:13px;line-height:1.45;color:#d70015;margin:0 0 10px;';
        card.appendChild(err);
        function showErr(msg) {
            err.textContent = msg ? ('⚠ ' + msg) : '';
            err.style.display = msg ? 'block' : 'none';
        }

        /* ── 主按钮 ── */
        var submit = document.createElement('button');
        submit.type = 'button';
        submit.textContent = '用恢复码继续';
        submit.style.cssText = 'display:flex;align-items:center;justify-content:center;' +
            'width:100%;height:48px;margin:0 0 8px;border-radius:12px;border:0;' +
            'background:#0071e3;color:#fff;font-family:inherit;font-size:16px;' +
            'font-weight:600;cursor:pointer;';
        card.appendChild(submit);

        /* ── 返回上一级（必须有，否则进到找回页就出不来）── */
        var back = document.createElement('button');
        back.type = 'button';
        back.textContent = '返回上一级';
        back.style.cssText = 'display:flex;align-items:center;justify-content:center;' +
            'width:100%;height:44px;margin:0 0 6px;border-radius:11px;' +
            'border:1px solid #8e8e93;background:transparent;color:#0071e3;' +
            'font-family:inherit;font-size:15px;font-weight:500;cursor:pointer;';
        back.onclick = function () {
            try { ui.unmountGate(panel); } catch (e) {}
            try { _cc2faMountGate(panel, _back); } catch (e) {}
        };
        card.appendChild(back);

        /* ══════════════════════════════════════════════════════════
         * 「直接关闭」→ 24 小时冷却（计划 2026-12-06-twofa.md 第 21 行）
         *
         * 计划原文：
         *   「直接关闭」恢复流程：24 小时冷却（立即邮件 safety 通知，
         *    内置立即撤销按钮，24 小时 token 链接），期间还是可以通过
         *    恢复码恢复。到期自动销毁恢复码并要求重新设置。
         *
         * 之前：这个入口**根本不存在**，用户忘了密码就只能干瞪眼；
         *      扩展端有 startRecoveryCooldown() 但从未被调用，
         *      服务端也没有对应实现。
         *
         * 现在：两步内联确认（不使用原生 confirm）→ 启动冷却
         *      → 服务端立即发 safety 邮件（带一次性撤销按钮）。
         * ══════════════════════════════════════════════════════════ */
        var closeLink = document.createElement('button');
        closeLink.type = 'button';
        closeLink.textContent = '我忘了密码，直接重置双重验证';
        closeLink.style.cssText = 'display:block;width:100%;margin:14px 0 0;padding:8px 0;' +
            'border:0;background:transparent;color:#86868b;font-family:inherit;' +
            'font-size:12.8px;line-height:1.5;text-decoration:underline;' +
            'text-underline-offset:3px;cursor:pointer;';
        card.appendChild(closeLink);

        /* 两步内联确认区（默认隐藏） */
        var confirmBox = document.createElement('div');
        confirmBox.style.cssText = 'display:none;margin:10px 0 0;padding:12px 13px;' +
            'border-radius:11px;background:#fff7ed;border:1px solid #fed7aa;';
        card.appendChild(confirmBox);

        var confirmText = document.createElement('div');
        confirmText.style.cssText = 'font-size:12.6px;line-height:1.65;color:#9a3412;margin:0 0 10px;';
        confirmBox.appendChild(confirmText);

        /* ══════════════════════════════════════════════════════════
         * ★ 2026-12-12 定稿：作废 = 人机验证 + 24h 冷却 + 邮箱告警
         *
         * **不再索取 2FA 密码**。作废流程存在的唯一前提就是
         * 用户忘了密码/丢了恢复码；在这里要密码 = 入口永久不可用。
         * 原来的 closePwd 输入框已删除。
         * ══════════════════════════════════════════════════════════ */

        /* captcha 容器（复用 _cc2faInlineCaptcha 需要的 capBox / capFrame） */
        var closeCapBox = document.createElement('div');
        closeCapBox.style.cssText = 'margin:0 0 10px;';
        confirmBox.appendChild(closeCapBox);
        var closeCapFrame = document.createElement('div');
        closeCapBox.appendChild(closeCapFrame);
        var closeCapM = { capBox: closeCapBox, capFrame: closeCapFrame };

        var confirmRow = document.createElement('div');
        confirmRow.style.cssText = 'display:flex;gap:8px;';
        confirmBox.appendChild(confirmRow);

        var doClose = document.createElement('button');
        doClose.type = 'button';
        doClose.textContent = '确认重置并进入冷却';
        doClose.style.cssText = 'flex:1;height:38px;border-radius:9px;border:0;' +
            'background:#dc2626;color:#fff;font-family:inherit;font-size:13px;' +
            'font-weight:600;cursor:pointer;';
        confirmRow.appendChild(doClose);

        var cancelClose = document.createElement('button');
        cancelClose.type = 'button';
        cancelClose.textContent = '取消';
        cancelClose.style.cssText = 'flex:0 0 auto;padding:0 14px;height:38px;border-radius:9px;' +
            'border:1px solid #8e8e93;background:#fff;color:#1d1d1f;' +
            'font-family:inherit;font-size:13px;cursor:pointer;';
        confirmRow.appendChild(cancelClose);

        /* 首次点击：展开确认，按钮变「再点一次」防误触 */
        var _closeArmed = false;
        closeLink.onclick = function () {
            if (_closeArmed) return;
            _closeArmed = true;
            closeLink.style.display = 'none';
            confirmBox.style.display = 'block';
            confirmText.innerHTML =
                '重置后进入 <b>24 小时冷却</b>：<br>' +
                '· 立即向你的绑定邮箱发送 <b>安全提醒</b>（含一键撤销）<br>' +
                '· 冷却期内双重验证<b>仍然有效</b>，恢复码也仍可用<br>' +
                '· 24 小时后自动重置，<b>并销毁全部恢复码</b>，需要重新设置';
        };

        cancelClose.onclick = function () {
            _closeArmed = false;
            confirmBox.style.display = 'none';
            closeLink.style.display = 'block';
        };

        doClose.onclick = function () {
            doClose.disabled = true;
            doClose.textContent = '处理中…';
            showErr('');

            /* 先过人机验证，再提交（服务端强制 captcha） */
            _cc2faInlineCaptcha(closeCapM).then(function (capToken) {
                if (!capToken) {
                    doClose.disabled = false;
                    doClose.textContent = '确认重置并进入冷却';
                    showErr('需先完成人机验证');
                    return;
                }

                _cc2faApi('/api/cc/twofa/cooldown', { captchaToken: capToken })
                    .then(function (d) {
                        if (d && (d.ok || d.success)) {
                        /* 本地也记一份冷却状态（两端口径一致，
                           服务端才是权威，本地只用于展示倒计时） */
                        try {
                            var st = _cc2faGet('store');
                            if (st && st.startRecoveryCooldown) st.startRecoveryCooldown();
                        } catch (eSt) {}

                        confirmBox.style.display = 'none';
                        desc.innerHTML = '';
                        desc.appendChild(document.createTextNode(
                            d.mailed
                                ? '已进入 24 小时冷却。安全提醒已发送到你的邮箱，可一键撤销。'
                                : '已进入 24 小时冷却。' +
                                  '（未绑定或未验证邮箱，未能发送安全提醒）'));
                        desc.style.color = '#0a7d5a';
                        desc.style.fontWeight = '600';

                        /* 冷却期内恢复码仍可用 —— 把输入区留下来 */
                        submit.textContent = '仍用恢复码继续';
                        doClose.textContent = '已进入冷却';
                        closeLink.style.display = 'none';
                        setTimeout(function () {
                            try { ui.unmountGate(panel); } catch (e) {}
                            try { _cc2faMountGate(panel, _back); } catch (e) {}
                        }, 2600);
                        return;
                    }

                    doClose.disabled = false;
                    doClose.textContent = '确认重置并进入冷却';
                    var c = (d && d.code) || '';
                    showErr(
                        c === 'not_configured' ? '你还没有设置双重验证密码，无需关闭' :
                        c === 'need_identity' ? '登录态已失效：请先在编程猫登录，再回来重试' :
                        c === 'no_verified_email' ? '作废需要先绑定并验证邮箱：这是确认账号归属的唯一方式。请先绑定邮箱，或改用恢复码重置密码。' :
                        c === 'captcha_invalid' ? '人机验证已过期，请重试' :
                        c === 'too_many' ? '申请过于频繁，请稍后再试' :
                        '操作失败，请重试');
                })
                ['catch'](function () {
                    doClose.disabled = false;
                    doClose.textContent = '确认重置并进入冷却';
                    showErr('网络异常，请重试');
                });
            });
        };


        /* ── 提交 ── */
        submit.onclick = function () {
            var code = String(inp.value || '').replace(/[^A-Za-z0-9!?]/g, '').slice(0, 8);
            if (code.length !== 8) { showErr('恢复码是 8 位'); return; }
            showErr('');
            submit.disabled = true;
            submit.textContent = '验证中…';

            _cc2faApi('/api/cc/twofa/recovery/verify', { code: code })
                .then(function (d) {
                    if (d && (d.ok || d.success)) {
                        submit.textContent = '✓ 已验证';
                        submit.style.background = '#0a7d5a';
                        desc.textContent = '恢复码已通过。请重新设置一个密码。';
                        setTimeout(function () {
                            try { ui.unmountGate(panel); } catch (e) {}
                            try { _cc2faMountGate(panel, 'need_setup'); } catch (e) {}
                        }, 900);
                        return;
                    }
                    submit.disabled = false;
                    submit.textContent = '用恢复码继续';
                    var c = (d && d.code) || '';
                    showErr(
                        c === 'bad_recovery_code' ? '恢复码不正确' :
                        c === 'need_identity' ? '登录态已失效：请先在编程猫登录，再回来重试' :
                        c === 'too_many_attempts' ? '尝试次数过多，请稍后再试' :
                        '验证失败，请重试'
                    );
                })
                ['catch'](function () {
                    submit.disabled = false;
                    submit.textContent = '用恢复码继续';
                    showErr('网络异常，请重试');
                });
        };

        inp.addEventListener('keydown', function (ev) {
            if (ev.key === 'Enter') { ev.preventDefault(); submit.click(); }
        });

        setTimeout(function () { try { inp.focus(); } catch (e) {} }, 60);
    }

        // ===== @提及面板（微信风格）=====
    var _mentionCandidates = [];
    var _mentionOpen = false;
    var _mentionMode = 'community';   // 'community' | 'collab'
    var _mentionAtPos = -1;           // 触发 @ 在输入框中的位置（-1=按钮触发）

    function _getRecentMentions() {
        try { return JSON.parse(localStorage.getItem('cm_recent_mentions') || '[]'); } catch(e) { return []; }
    }
    function _addRecentMention(u) {
        try {
            var list = _getRecentMentions().filter(function(x) { return x.id !== u.id; });
            list.unshift({ id: u.id, name: u.name, avatar: u.avatar || '' });
            if (list.length > 8) list = list.slice(0, 8);
            localStorage.setItem('cm_recent_mentions', JSON.stringify(list));
        } catch(e) {}
    }

    function _openMentionPanel(mode, query, atPos) {
        _mentionMode = mode;
        _mentionAtPos = (atPos === undefined) ? -1 : atPos;
        var panel = document.getElementById('cm-mention-panel');
        if (!panel) return;
        _mentionOpen = true;
        panel.classList.add('cm-show');
        var search = document.getElementById('cm-mention-search');
        /* ★ dev368：只有【面板尚未打开】时才写入查询词。
           旧写法每次都 search.value = query，而 query 来自输入框里的 @xxx，
           于是用户在搜索框里打的字会被输入框内容覆盖 → 搜不到人。
           现在：已打开就保留用户在搜索框里的输入。 */
        if (search) {
            if (!_mentionWasOpen) search.value = query || '';
            search.focus();
        }
        _mentionWasOpen = true;
        _renderMentionPanel();
        /* ★ dev368：全量用户表还没拉下来时，@列表是残缺的（只有在线用户）。
           打开面板即确保拉一次；拉到后重绘面板，用户不用重开。 */
        try {
            if (!_allUsersCache || !_allUsersCache.length) {
                chrome.runtime.sendMessage({ type: 'get_all_users' }, function (r) {
                    try {
                        var us = (r && r.users) || [];
                        if (us.length) {
                            _allUsersCache = _ccDedupeUsers([].concat(_allUsersCache || [], us));
                            _allUsersFetchedAt = Date.now();
                            if (_mentionOpen) _renderMentionPanel();
                        }
                    } catch (e) {}
                });
            }
        } catch (e) {}
    }

    function _renderMentionPanel() {
        var panel = document.getElementById('cm-mention-panel');
        if (!panel) return;
        var search = document.getElementById('cm-mention-search');
        var query = (search ? (search.value || '').toLowerCase().trim() : '');

        // 候选池
        var pool = [];
        if (_mentionMode === 'community') {
            // 在线用户
            document.querySelectorAll('.cm-online-item').forEach(function(item) {
                var uid = item.getAttribute('data-uid');
                var name = item.getAttribute('data-uname') || '';
                /* dev344：@候选池也用 _ccIsMe 排除自己（避免 ccUid/shequ uid 形态不同漏判） */
                var _isSelf = false; try { _isSelf = _ccIsMe(uid); } catch (eS) { _isSelf = (uid === currentUser.id); }
                if (uid && !_isSelf) pool.push({ id: uid, name: name, avatar: item.getAttribute('data-uavatar') || '' });
            });
            /* ★ dev368：全量用户（离线 / 从未私聊过的人）也要能 @。
               旧实现候选池只有「在线用户 DOM」+「历史私聊联系人」，
               于是列表里没有的人（离线用户、没私聊过的用户）无论输入真名还是部分字都搜不到。
               现在合并 _allUsersCache（全量用户表，带 nickname），按 id 去重。 */
            try {
                var _au = _allUsersCache || [];
                for (var _i = 0; _i < _au.length; _i++) {
                    var u = _au[_i];
                    if (!u || !u.id) continue;
                    var _nm = u.nickname || u.name || '';
                    if (!_nm) continue;
                    var _self = false; try { _self = _ccIsMe(u.id); } catch (e2) { _self = (u.id === (currentUser && currentUser.id)); }
                    if (_self) continue;
                    pool.push({ id: u.id, name: _nm, avatar: u.avatar || '' });
                }
            } catch (e3) {}
            // 历史 DM 联系人
            Object.keys(_dmSessions).forEach(function(uid) {
                if (pool.some(function(c) { return c.id === uid; })) return;
                var info = _getDMContactInfo(uid);
                if (info && info.nickname) pool.push({ id: uid, name: info.nickname, avatar: info.avatar || '' });
            });
        }
        // 去重
        var seen = {};
        pool = pool.filter(function(c) { if (seen[c.id]) return false; seen[c.id] = 1; return true; });
        _mentionCandidates = pool;

        // 最近@（仅社区）
        var recentWrap = document.getElementById('cm-mention-recent');
        if (recentWrap) {
            if (_mentionMode === 'community') {
                var recent = _getRecentMentions();
                if (recent.length) {
                    recentWrap.style.display = 'block';
                    ccSetHtml(recentWrap, '<div id="cm-mention-recent-title">最近@</div>' + recent.map(function(r) {
                        var av = r.avatar ? '<img src="'+_cmSafeImg(_ccAvatarUrl(r.avatar))+'">' : '<b class="cm-av-f cm-av-f-inline"></b>';
                        return '<span class="cm-mention-recent-item" data-id="'+escHtml(r.id)+'">'+av+escHtml(r.name)+'</span>';
                    }).join(''));
                } else recentWrap.style.display = 'none';
            } else recentWrap.style.display = 'none';
        }

        // 列表
        var listEl = document.getElementById('cm-mention-list');
        if (!listEl) return;
        var filtered = query ? pool.filter(function(c) { return (c.name || '').toLowerCase().indexOf(query) >= 0; }) : pool;
        filtered = filtered.slice(0, 50);
        if (!filtered.length) {
            listEl.innerHTML = '<div class="cm-mention-empty">没有找到用户</div>';
            return;
        }
        ccSetHtml(listEl, filtered.map(function(c, i) {
            var av = c.avatar
                ? '<img class="cm-mention-avatar" src="'+_cmSafeImg(_ccAvatarUrl(c.avatar))+'"><span class="cm-mention-avatar-f" style="display:none;"><b class=cm-av-f></b></span>'
                : '<span class="cm-mention-avatar-f"><b class=cm-av-f></b></span>';
            return '<div class="cm-mention-item'+(i===0?' cm-mention-active':'')+'" data-index="'+i+'">'+av+'<span>'+escHtml(c.name)+'</span></div>';
        }).join(''));
        listEl.querySelectorAll('.cm-mention-item').forEach(function(el) {
            el.onclick = function() {
                var idx = parseInt(el.getAttribute('data-index'), 10);
                if (_mentionCandidates[idx]) _insertMention(_mentionCandidates[idx]);
            };
            el.onmouseenter = function() {
                listEl.querySelectorAll('.cm-mention-item').forEach(function(x) { x.classList.remove('cm-mention-active'); });
                el.classList.add('cm-mention-active');
            };
        });
        // 最近@点击
        if (recentWrap) {
            recentWrap.querySelectorAll('.cm-mention-recent-item').forEach(function(el) {
                el.onclick = function() {
                    var id = el.getAttribute('data-id');
                    var u = pool.find(function(c) { return c.id === id; }) || _getRecentMentions().find(function(r) { return r.id === id; });
                    if (u) _insertMention({ id: u.id, name: u.name, avatar: u.avatar || '' });
                };
            });
        }
    }

    function _closeMentionPanel() {
        _mentionOpen = false;
        _mentionCandidates = [];
        _mentionWasOpen = false;
        var panel = document.getElementById('cm-mention-panel');
        if (panel) panel.classList.remove('cm-show');
    }

    function _selectMention() {
        var active = document.querySelector('#cm-mention-list .cm-mention-active');
        if (active) {
            var idx = parseInt(active.getAttribute('data-index'), 10);
            if (_mentionCandidates[idx]) _insertMention(_mentionCandidates[idx]);
        }
    }

    function _insertMention(candidate) {
        var input = document.getElementById('cm-chat-input');
        if (!input) return;
        var val = input.value;
        var insertText = '@' + candidate.name + ' ';
        if (_mentionAtPos >= 0 && val[_mentionAtPos] === '@') {
            // 替换从 @ 到首个空格（或结尾）的查询文本
            var after = val.substring(_mentionAtPos + 1);
            var sp = after.indexOf(' ');
            var rest = sp >= 0 ? after.substring(sp) : '';
            input.value = val.substring(0, _mentionAtPos) + insertText + rest;
        } else {
            // 按钮触发：直接追加
            input.value = val + (val && val[val.length-1] !== ' ' && val.length ? '' : '') + insertText;
        }
        _addRecentMention(candidate);
        _closeMentionPanel();
        input.focus();
        _moveCursorToEnd(input);
    }

    function _moveCursorToEnd(el) {
        try {
            if (el && el.getAttribute && el.getAttribute('data-cc-rich') === '1') {
                _ccRichFocusEnd(el);
                return;
            }
            var v = el.value; el.value = ''; el.value = v; el.setSelectionRange(v.length, v.length);
        } catch(e) {}
    }

    // 输入 @ 时自动弹出面板
    function _checkMention() {
        var input = document.getElementById('cm-chat-input');
        if (!input) return;
        var val = input.value;
        var idx = val.lastIndexOf('@');
        if (idx === -1 || (idx > 0 && val[idx-1] !== ' ' && val[idx-1] !== '\n')) {
            _closeMentionPanel(); return;
        }
        var query = val.substring(idx + 1);
        if (query.indexOf(' ') >= 0 || query.length > 20) { _closeMentionPanel(); return; }
        _openMentionPanel('community', query, idx);
    }

    // ===== 用户菜单弹窗 =====
    /* ★ 2026-11-07：取「编程猫ID / pickcatUid / ccUid」三个身份。
       优先级：消息附带字段 → _dmProfiles 缓存（profileView 补全时写入）→ 别名表反推。
       全缺时返回现有信息，并触发一次服务端补全（下次打开就齐）。 */
    function _ccTripleIds(u) {
        var out = { bcm: '', pc: '', cc: '' };
        try {
            var idStr = String(u.id || '');
            var cached = _dmProfiles[idStr] || {};
            out.bcm = u.bcmId || cached.bcmId || '';
            out.pc = u.pcUuid || cached.pcUuid || '';
            out.cc = u.ccUid || cached.ccUid || '';
            /* ★★★★★ dev307 修「头像菜单里三个 uid 全显示成同一个」：
               旧判定只认 /^cc_/ 开头才是 ccUid：
                   out.cc = ... || (/^cc_/.test(idStr) ? idStr : '');
                   if (!out.bcm && idStr && !/^cc_/.test(idStr)) out.bcm = idStr;
               但 CC 层 v2 之后 ccUid 是【9 开头 10 位数】（不是 cc_ 开头！），
               例如 9275204441 / 9136280232。
               ⇒ idStr 被当成【编程猫 uid】填进 out.bcm
               ⇒ 而 out.cc 又拿不到（u.ccUid 没有、_ccAlias 里也没有 ccUid→ccUid 的边）
               ⇒ 三个栏位显示成同一个值（截图里「9275204441」重复三次）。

               修法：ccUid 的判定用【服务端同一套规则】：9 开头 10 位数 或 cc_ 开头。
               并且：idStr 是 ccUid 时，绝不能当成编程猫 uid。 */
            var _isCcUid = _ccIsCcUid(idStr);
            if (!out.cc && _isCcUid) out.cc = idStr;
            /* idStr 是编程猫 uid（别名表里【编程猫uid → ccUid】方向）时，它是 bcm */
            if (!out.bcm && idStr && !_isCcUid) {
                if (aliasHas(idStr)) out.bcm = idStr;       /* 是编程猫 uid ⇒ 归到 bcm */
                else if (!_ccAlias[idStr]) out.bcm = idStr;  /* 未知 id，暂按 bcm */
            }
            if (!out.cc && out.bcm && _ccAlias[String(out.bcm)]) out.cc = String(_ccAlias[String(out.bcm)]);
            if (!out.cc && _ccState.ccUid && _ccSamePerson(idStr, _ccState.ccUid)) out.cc = String(_ccState.ccUid);
            /* ★★★★★ dev309【兜底：从已加载的用户列表里反查三 id】
               服务端 /api/codemao/users 现在直接带 bcmId/pcUuid/ccUid，
               所以 u 对象里通常已经有了（菜单打开即显示，不用等补全）。
               但 u 可能来自 WS 广播（只有 id/nickname/avatar）⇒ 这里再从列表找一次。 */
            if ((!out.bcm || !out.pc || !out.cc)) {
                try {
                    var _hit = _ccFindUserById(idStr);
                    if (_hit) {
                        if (!out.bcm && _hit.bcmId) out.bcm = String(_hit.bcmId);
                        if (!out.bcm && _hit.legacyUid) out.bcm = String(_hit.legacyUid);
                        if (!out.pc && _hit.pcUuid) out.pc = String(_hit.pcUuid);
                        if (!out.pc && _hit.pc && _hit.pc.uuid) out.pc = String(_hit.pc.uuid);
                        if (!out.cc && _hit.ccUid) out.cc = String(_hit.ccUid);
                    }
                } catch (eFU) {}
            }
            /* ★ dev307：三个 id 都缺 ⇒ 后台补全（服务端 profileView 有权威三 id） */
            if ((!out.bcm || !out.pc || !out.cc) && idStr) _ensureDMProfile(idStr);
        } catch (e) {}
        return out;
    }
    /* ★ dev307：判断一个 id 是不是 ccUid。
       服务端 _ccIsNewUid 的规则：/^9\d{9}$/（9 开头共 10 位数）；
       旧号段还有 cc_xxx 形式，一并认。 */
    function _ccIsCcUid(id) {
        var k = String(id || '');
        if (!k) return false;
        if (/^9\d{9}$/.test(k)) return true;
        if (/^cc_/.test(k)) return true;
        return false;
    }
    /* ★ dev307：别名表里是否存在这个 key（别名表方向：编程猫uid → ccUid） */
    function aliasHas(id) {
        try { return !!(id && _ccAlias && _ccAlias[String(id)]); } catch (e) { return false; }
    }
    function showUserMenu(u, event) {
        if (!u.nickname || u.nickname === '?') console.error('[CM] showUserMenu 收到异常数据!', JSON.stringify(u), '当前用户:', currentUser.id);
        closeUserMenu();
        var menu = document.createElement('div');
        menu.id = 'cm-user-menu';
        /* ★★ 2026-11-07 大厂式重构：容器 8px 内边距 + 按钉内自身 8px，
           头部/按钮左右对齐到同一条基线（旧版内边距不等的根因）。
           字号阶梯 13/11/10，字重收敛（昵称 500 不再 600），行高统一。 */
        menu.style.cssText = 'position:fixed;z-index:9999999;background:#fff;color:#111;border-radius:10px;box-shadow:0 4px 16px rgba(0,0,0,.12),0 1px 3px rgba(0,0,0,.08);padding:6px;min-width:208px;max-width:260px;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;box-sizing:border-box;';
        var rect = (event && event.target) ? event.target.getBoundingClientRect() : { left: 100, bottom: 100 };
        menu.style.left = Math.min(rect.left, window.innerWidth - 200) + 'px';
        menu.style.top = (rect.bottom + 6) + 'px';

        var avatar = u.avatar ? '<img src="'+_cmSafeImg(_ccAvatarUrl(u.avatar))+'" style="width:36px;height:36px;border-radius:50%;object-fit:cover;flex-shrink:0;">' : '<div style="width:36px;height:36px;border-radius:50%;background:#e8eaed;color:#6b7280;font-weight:600;display:flex;align-items:center;justify-content:center;font-size:15px;flex-shrink:0;"><b class=cm-av-f></b></div>';

        /* ★★ 2026-10-20【论坛反馈「头像菜单里的私聊经常莫名其妙消失」】
           旧逻辑：hideDM = (u.status === 'on_site') —— 对方只要正在看 CodeChat 官网，
           状态就被判成 on_site，私聊按钮直接不渲染；对方切到别的标签页又出现。
           同一份菜单时有时无，用户看到的就是「私聊按钮玩消失」。
           现在只在「对象是自己」时隐藏（自己和自己的私聊本来就不该有），状态一律不影响。 */
        var hideDM = false;
        try { hideDM = !!(currentUser && String(u.id) === String(currentUser.id)); } catch(e) {}
        /* ★★ 2026-11-07 用户要求：不再只显示编程猫 ID，改为编程猫ID + pickcatUid + ccUid。
           数据源：对方资料缓存（服务器 profileView 的 bcmId/pcUuid/ccUid），缺失时显示 — 并后台补全。 */
        var _ids = _ccTripleIds(u);
        var _idLine = function (label, val) {
            return '<div style="display:flex;gap:6px;line-height:1.5;font-size:10.5px;color:#9aa0a6;min-width:0;">' +
                '<span style="flex-shrink:0;color:#b5bac1;">' + label + '</span>' +
                '<span style="font-family:ui-monospace,Consolas,monospace;color:#6b7280;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="' + escHtml(String(val || '')) + '">' + escHtml(String(val || '—')) + '</span>' +
            '</div>';
        };
        menu.innerHTML =
            '<div style="display:flex;align-items:center;gap:12px;padding:8px 10px 10px;margin-bottom:2px;border-bottom:1px solid #f0f1f3;">' +
                avatar +
                '<div style="min-width:0;flex:1;">' +
                    '<div style="font-weight:500;font-size:13.5px;color:#1f1f1f;line-height:1.4;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">'+escHtml(u.nickname)+'</div>' +
                    _idLine('编程猫', _ids.bcm) +
                    _idLine('pickcat', _ids.pc) +
                    _idLine('CodeChat', _ids.cc) +
                '</div>' +
            '</div>' +
            '<div class="cm-menu-actions" style="padding:2px 0 4px;">' +
            '<button class="cm-menu-btn" data-url="'+CC_SERVER+'/user/'+u.id+'">' + '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-3px;"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path><circle cx="12" cy="7" r="4"></circle></svg> ' + '前往主页</button>' +
            (hideDM ? '' : '<button class="cm-menu-btn cm-menu-dm" data-uid="'+u.id+'" data-uname="'+escHtml(u.nickname)+'" data-uavatar="'+(u.avatar||'')+'"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-3px;"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path></svg> 私聊</button>' + '</div>');

        document.body.appendChild(menu);

        var btns = menu.querySelectorAll('.cm-menu-btn');
        var homeBtn = menu.querySelector('.cm-menu-btn[data-url]');
        var dmBtn = menu.querySelector('.cm-menu-btn.cm-menu-dm');
        if (homeBtn) {
            homeBtn.onclick = function() { window.open(this.getAttribute('data-url'), '_blank'); closeUserMenu(); };
        }
        if (dmBtn) {
            dmBtn.onclick = function() {
                closeUserMenu();
                openDMPanel({ id: this.getAttribute('data-uid'), nickname: this.getAttribute('data-uname'), avatar: this.getAttribute('data-uavatar') });
            };
        }

        setTimeout(function() { document.addEventListener('click', closeUserMenu, { once: true }); }, 10);
        /* ★★★★★ dev307：三 id 补全后【自动刷新菜单里的三行】。
           第一次打开时缓存里可能还没有 profileView（三个栏位显示 — 或显示错），
           _ensureDMProfile 后台拉到服务器的权威三 id（bcmId/pcUuid/ccUid），
           这里拿到结果就只更新那三行，不重建整个菜单（避免关掉菜单）。 */
        try {
            if ((!_ids.bcm || !_ids.pc || !_ids.cc) && u && u.id) {
                var _uid = String(u.id);
                _ensureDMProfile(_uid, function () {
                    try {
                        var _menu = document.getElementById('cm-user-menu');
                        if (!_menu) return;
                        var _now = _ccTripleIds(u);
                        var _spans = _menu.querySelectorAll('span[style*="font-family:ui-monospace"]');
                        if (!_spans || !_spans.length) {
                            /* 兜底：老版本渲染成 div 的情况 */
                            _spans = _menu.querySelectorAll('div[style*="font-family:ui-monospace"]');
                        }
                        if (_spans && _spans.length >= 3) {
                            var _vals = [_now.bcm, _now.pc, _now.cc];
                            for (var _i = 0; _i < 3; _i++) {
                                var _v = String(_vals[_i] || '—');
                                _spans[_i].textContent = _v;
                                _spans[_i].setAttribute('title', _v);
                            }
                        }
                    } catch (e) {}
                });
            }
        } catch (e) {}
    }

    /* ★★ 2026-11-07 修「前端显示了但后端拒绝」：把本地先显示的那条撤掉 */
    function _ccDropPending(text) {
        if (!text) return;
        try {
            var nodes = document.querySelectorAll('#cm-chat-messages .cm-msg.cm-msg-mine');
            for (var i = nodes.length - 1; i >= 0; i--) {
                var t = nodes[i].querySelector('.cm-msg-text');
                if (t && t.textContent === text) { nodes[i].remove(); return; }
            }
            var dnodes = document.querySelectorAll('.cm-dm-messages .cm-msg.cm-msg-mine, #cm-dm-messages .cm-msg.cm-msg-mine');
            for (var j = dnodes.length - 1; j >= 0; j--) {
                var dt = dnodes[j].querySelector('.cm-msg-text');
                if (dt && dt.textContent === text) { dnodes[j].remove(); return; }
            }
        } catch (e) {}
    }

    function closeUserMenu() { var m = document.getElementById('cm-user-menu'); if (m) m.remove(); }

    // ===== 私聊（DM）功能 =====
    /* ★★ 2026-11-07 根治「打开私聊空白 / 发出去的消息不显示」：
       会话存傥键由 _addDMMessage 用 _ccCanon 归一成 ccUid，但消费端（打开/渲染/已读）
       用的是原始 uid（可能是 legacy 编程猫 uid）→ 键不同但是同一个人 → 空白。
       注意 _ccCanon 要等别名表加载才准，所以这里改用「同一人」匹配，与时序无关。 */
    function _dmFindKey(uid) {
        var k0 = String(uid || '');
        if (!k0) return '';
        if (_dmSessions[k0]) return k0;
        try {
            var ks = Object.keys(_dmSessions);
            for (var i = 0; i < ks.length; i++) {
                if (_ccSamePerson(ks[i], k0)) return ks[i];
            }
        } catch (e) {}
        var c = _ccCanon(k0);
        return c || k0;
    }
    // ★ 2026-09-18：打开会话即视为已读——本地标记 + 落盘 + 给对端回执。
    // 之前只把 unread 清零、把回执发出去，但消息本身没标 read；
    // 对端离线/刷新后「已读」就丢了，看起来像「要等我再发一条才算已读」。
    function _markSessionRead(uid) {
        if (!uid) return;
        var sess = _dmSessions[uid] || _dmSessions[_dmFindKey(uid)];
        var changed = false;
        if (sess) {
            sess.messages.forEach(function(m) {
                if (String(m.senderId) !== String((currentUser && currentUser.id) || '') && !_ccIsMe(m.senderId) && m.read !== true) { m.read = true; changed = true; }
            });
            if (sess.unread) { sess.unread = 0; changed = true; }
            if (changed) _saveDMSessions();
        }
        _updateDMUnreadBadge(uid, 0);
        _updateBadge();
        try { chrome.runtime.sendMessage({ type: 'read_receipt', sessionWith: uid }).catch(function(){}); } catch(e) {}
    }

    function openDMPanel(targetUser) {
        _cmFlushDraft();   // ★ 先把手上的草稿存下来（属于上一个会话）
        // ★ 2026-09-19：不允许和自己私聊（popup 用户列表里点到自己时）
        try {
            if (currentUser && targetUser && _ccIsMe(targetUser.id)) {
                showToast('不能和自己私聊');
                return;
            }
        } catch(e) {}
        // ★ 2026-09-21：不再直接改 display（会造成 chatVisible 与真实状态不同步）；
        //   已经可见但正在淡出（cm-open 已摘掉）也要重新拉起来，否则会出现「点了不弹出」。
        if (!_cmPanelVisible() || !chatContainer.classList.contains('cm-open')) _cmShowPanel();

        try { _ccFetchAliases(); } catch (e) {}
        var _dmk = _dmFindKey(targetUser.id);
        if (_dmk && String(_dmk) !== String(targetUser.id)) targetUser.id = _dmk;
        _activeDMUserId = targetUser.id;
        if (!_dmSessions[targetUser.id]) {
            _dmSessions[targetUser.id] = { messages: [], unread: 0, readUpTo: '' };
        }
        _dmSessions[targetUser.id].unread = 0;
        _updateDMUnreadBadge(targetUser.id, 0);
        _updateBadge();

        // ★ 2026-09-18：打开即算已读（本地标记 + 落盘 + 回执），不再等发消息
        _markSessionRead(targetUser.id);

        _renderDMPanel(targetUser);
        _forceScrollBottom(document.getElementById('cm-dm-messages'));
        document.getElementById('cm-chat-input').placeholder = '私聊 ' + String(targetUser.nickname || '').slice(0, 8) + '...';
        _cmGrowInput();
        // ★ 2026-09-21：页面刚开/还没渲染完时，再兜一次——不然「点了没弹出」。
        setTimeout(function() {
            try {
                if (!_cmPanelVisible() || !chatContainer.classList.contains('cm-open')) _cmShowPanel();
                _renderDMPanel(targetUser);
                _forceScrollBottom(document.getElementById('cm-dm-messages'));
            } catch(e) {}
        }, 260);
        try { document.getElementById('cm-chat-input').focus(); } catch(e) {}
    }

    function closeDMPanel() {
        _activeDMUserId = null;
        _renderMainChat();
        var input = document.getElementById('cm-chat-input');
        if (input) input.placeholder = '按Enter发送消息...';
    }

    function _renderDMPanel(targetUser) {
        var header = document.getElementById('cm-chat-header');
        var messages = document.getElementById('cm-chat-messages');
        var onlineUsers = document.getElementById('cm-online-users');
        if (!header || !messages || !onlineUsers) return;

        onlineUsers.style.display = 'none';
        messages.style.display = 'none';

        var tabBar = document.getElementById('cm-tab-bar');
        var recruitPanel = document.getElementById('cm-recruit-panel');
        if (tabBar) tabBar.style.display = 'none';
        if (recruitPanel) recruitPanel.style.display = 'none';

        var dmHeader = document.getElementById('cm-dm-header');
        if (!dmHeader) { dmHeader = document.createElement('div'); dmHeader.id = 'cm-dm-header'; header.after(dmHeader); }
        dmHeader.style.display = 'flex'; // 确保显示（_renderMainChat 会隐藏它）

        /* ★ dev347：私聊顶部头像也显示双头像（和列表一致）—— 从完整用户资料取 faces */
        var _dmFull = null;
        try { _dmFull = _ccFindUserById(targetUser.id); } catch (eDF) {}
        var _dmFaces = _ccPairFaces(_dmFull || targetUser);
        var _dmBig = (_dmFaces.big && _dmFaces.big.avatar) || targetUser.avatar || '';
        var avatarHtml = _dmBig
            ? '<img id="cm-dm-avatar" src="'+_cmSafeImg(_ccAvatarUrl(_dmBig))+'">'
            : '<div id="cm-dm-avatar" style="width:28px;height:28px;border-radius:50%;background:#ddd;display:flex;align-items:center;justify-content:center;font-size:14.4px;flex-shrink:0;"><b class=cm-av-f></b></div>';
        var _dmSmall = _dmFaces.small ? _ccSmallAvatarHtml(_dmFaces.small, 14) : '';
        if (_dmSmall) avatarHtml = '<span style="position:relative;display:inline-flex;flex-shrink:0;">'+avatarHtml+_dmSmall+'</span>';

        var _pf = _dmPref(targetUser.id);
        dmHeader.innerHTML =
            '<div id="cm-dm-back"><span style="font-size:16px;">◀</span> <span id="cm-dm-back-text">公共频道</span></div>' +
            avatarHtml +
            '<span id="cm-dm-name">'+escHtml(targetUser.nickname)+'</span>' +
            '<span id="cm-dm-status">私聊</span>' +
            '<span id="cm-dm-tools">' +
            '<span class="cm-dm-tool' + (_pf.pin ? ' active' : '') + '" id="cm-dm-pin" title="置顶会话">' +
            '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 17v5"></path><path d="M9 3h6l-1 7 3 3H7l3-3z"></path></svg></span>' +
            '<span class="cm-dm-tool' + (_pf.mute ? ' active' : '') + '" id="cm-dm-mute" title="免打扰（不再弹系统通知）">' +
            '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"></path><path d="M13.7 21a2 2 0 0 1-3.4 0"></path><line x1="3" y1="3" x2="21" y2="21"></line></svg></span>' +
            '</span>';

        document.getElementById('cm-dm-back').onclick = closeDMPanel;
        var _pinEl = document.getElementById('cm-dm-pin');
        if (_pinEl) _pinEl.onclick = function() {
            var on = _dmTogglePref(targetUser.id, 'pin');
            _pinEl.classList.toggle('active', on);
            showToast(on ? '已置顶该私聊（在列表最上面的「置顶」组）' : '已取消置顶');
            try { _renderMainChat(); } catch(e) {}
            // ★ 立即重绘列表：签名里带了置顶状态，这里只要清掉签名就会重建
            try { window._cmLastListSig = ''; fetchOnlineUsers(); } catch(e) {}
        };
        var _muteEl = document.getElementById('cm-dm-mute');
        if (_muteEl) _muteEl.onclick = function() {
            var on = _dmTogglePref(targetUser.id, 'mute');
            _muteEl.classList.toggle('active', on);
            showToast(on ? '已免打扰（不再弹通知）' : '已取消免打扰');
        };

        var dmMessages = document.getElementById('cm-dm-messages');
        if (!dmMessages) {
            dmMessages = document.createElement('div');
            dmMessages.id = 'cm-dm-messages';
            dmHeader.after(dmMessages);
        }
        dmMessages.style.display = 'block';

        var _sk = _dmFindKey(targetUser.id);
        var session = _dmSessions[_sk] || _dmSessions[targetUser.id] || { messages: [] };
        // 去重后再渲染
        _dedupMessages(session);
        dmMessages.innerHTML = '';
        if (session.messages.length === 0) {
            dmMessages.innerHTML = '<div class="cm-welcome">你和 '+escHtml(targetUser.nickname)+' 的私聊开始了~</div>';
        } else {
            session.messages.forEach(function(m) {
                // 渲染前检查DOM中是否已有该消息
                if (m.id && dmMessages.querySelector('[data-mid="'+m.id.replace(/"/g,'')+'"]')) return;
                _renderDMMessage(m, dmMessages);
            });
        }
        _forceScrollBottom(dmMessages);
        _cmRestoreDraft();   // ★ 恢复该会话的草稿
    }

    function _renderMainChat() {
        var header = document.getElementById('cm-chat-header');
        var onlineUsers = document.getElementById('cm-online-users');
        var messages = document.getElementById('cm-chat-messages');
        var dmHeader = document.getElementById('cm-dm-header');
        var dmMessages = document.getElementById('cm-dm-messages');
        var tabBar = document.getElementById('cm-tab-bar');
        var recruitPanel = document.getElementById('cm-recruit-panel');
        var chatTab = tabBar ? tabBar.querySelector('[data-tab="chat"]') : null;
        var recruitTab = tabBar ? tabBar.querySelector('[data-tab="recruit"]') : null;

        if (dmHeader) dmHeader.style.display = 'none';
        if (dmMessages) dmMessages.style.display = 'none';
        if (header) header.style.display = 'flex';
        if (onlineUsers) onlineUsers.style.display = 'flex';
        if (messages) { messages.style.display = 'block'; _forceScrollBottom(messages); }
        if (tabBar) tabBar.style.display = 'flex';
        if (recruitPanel) recruitPanel.style.display = 'none';
        if (chatTab) { chatTab.classList.add('cm-tab-active'); chatTab.style.borderBottomColor = 'var(--theme-accent)'; chatTab.style.color = 'var(--theme-accent)'; }
        if (recruitTab) { recruitTab.classList.remove('cm-tab-active'); recruitTab.style.borderBottomColor = 'transparent'; recruitTab.style.color = '#888'; }
    }

    // ===== ★ 2026-09-19 消息引用（「引用」按钮在「举报」旁边）=====
    var _cmQuote = null;              // 当前待发送的引用
    var _cmQuoteStore = {};           // msgId -> { id, name, text, image }
    function _cmQuoteSummary(q) { return window.CCShared.quoteSummary(q); }
    function _cmRegisterQuote(msg) {
        try {
            if (!msg || !msg.id) return;
            var id = String(msg.id);
            _cmQuoteStore[id] = { id: id, name: String(msg.senderName || ''), text: String(msg.origText || msg.text || ''), image: !!msg.image };
            var ks = Object.keys(_cmQuoteStore);
            if (ks.length > 400) { for (var i = 0; i < 200; i++) delete _cmQuoteStore[ks[i]]; }
        } catch(e) {}
    }
    /* ★ 2026-12-26 防御：CCShared 尚未就绪（或该页面未注入 collab-shared.js）时
       这里会抛 TypeError，而调用方是整条消息的渲染 —— 一条引用就把整条消息
       连带后面所有消息都渲染不出来（实测报错「Cannot read properties of
       undefined (reading 'quoteHtml')」）。降级成空串，宁可少一行引用。 */
    function _cmQuoteHtml(q) {
        try { return (window.CCShared && window.CCShared.quoteHtml) ? window.CCShared.quoteHtml(q) : ''; }
        catch (e) { return ''; }
    }
    function _cmQuoteBtnHtml(msg) { return window.CCShared.quoteBtnHtml(msg); }
    function _cmSetQuote(q) {
        _cmQuote = { id: String((q && q.id) || ''), name: String((q && q.name) || ''), text: _cmQuoteSummary(q), image: !!(q && q.image) };
        var bar = document.getElementById('cm-quote-bar');
        var txt = document.getElementById('cm-quote-bar-text');
        if (bar && txt) {
            txt.textContent = (_cmQuote.name ? _cmQuote.name + '：' : '') + (_cmQuote.text || '[图片]');
            bar.classList.add('cm-quote-bar-show');
        }
        var inp = document.getElementById('cm-chat-input');
        if (inp) { try { inp.focus(); } catch(e) {} }
    }
    function _cmClearQuote() {
        _cmQuote = null;
        var bar = document.getElementById('cm-quote-bar');
        if (bar) bar.classList.remove('cm-quote-bar-show');
    }
    function _cmJumpToMessage(mid) {
        if (!mid) return;
        var el = null;
        ['cm-chat-messages', 'cm-dm-messages'].forEach(function(cid) {
            if (el) return;
            var c = document.getElementById(cid);
            if (!c) return;
            var n = c.querySelector('[data-mid="' + String(mid).replace(/"/g, '') + '"]');
            if (n) el = n;
        });
        if (!el) { showToast('原消息不在当前列表（可能已被清理）'); return; }
        try { el.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch(e) { try { el.scrollIntoView(); } catch(e2) {} }
        try { el.classList.add('cm-quote-flash'); setTimeout(function() { try { el.classList.remove('cm-quote-flash'); } catch(e) {} }, 1600); } catch(e) {}
    }
    // 事件委托：引用 / 取消引用 / 跳回原消息（内容脚本隔离世界无法用 inline onclick）
    document.addEventListener('click', function(e) {
        var t = e.target;
        if (!t || !t.closest) return;
        var qb = t.closest('.cm-quote-btn');
        if (qb) {
            e.preventDefault();
            var qid = qb.getAttribute('data-qid');
            _cmSetQuote(_cmQuoteStore[qid] || { id: qid, name: qb.getAttribute('data-qname') || '', text: qb.getAttribute('data-qtext') || '', image: qb.getAttribute('data-qimg') === '1' });
            return;
        }
        if (t.closest('#cm-quote-bar-cancel')) { e.preventDefault(); _cmClearQuote(); return; }
        var blk = t.closest('.cm-quote-block');
        if (blk) { e.preventDefault(); _cmJumpToMessage(blk.getAttribute('data-qmid')); return; }
    });

    // ★ 2026-11-07 修复「私聊里发的积木误发到公共频道」：
    //   积木按钮原先永远走 send_chat（公共频道），DM 面板里选积木也一样发公共。
    //   现在私聊打开时改走 send_dm（background 的 send_dm 本来就支持 block 字段）。
    window._ccDMOpen = function () { return !!_activeDMUserId; };
    /* ★★★★★ dev301 一键诊断（用户控制台执行 window.__ccDiag()）
       「公共频道消息全变私聊」这类问题，光看代码猜不出来，
       必须看客户端【此刻】的身份集合 + 会话键 + 消息归属。
       输出：我的 ID 集合 / 别名表规模 / 每个会话里消息的 to 分布 /
             哪些会话键被误判成「我的」⇒ 立刻定位到被污染的那一个。 */
    window.__ccDiag = function () {
        var out = {
            build: (typeof window !== 'undefined' && window.__CC_BUILD__) || null,
            myIds: _ccMyIds(),
            ccState: { ccUid: _ccState.ccUid, legacy: _ccState.legacy },
            currentUser: currentUser ? {
                id: currentUser.id, ccUid: currentUser.ccUid,
                legacyId: currentUser.legacyId, nickname: currentUser.nickname
            } : null,
            aliasSize: Object.keys(_ccAlias || {}).length,
            aliasSample: (function () { var o = {}; var ks = Object.keys(_ccAlias || {}); for (var i = 0; i < Math.min(8, ks.length); i++) o[ks[i]] = _ccAlias[ks[i]]; return o; })(),
            activeDM: _activeDMUserId,
            sessions: []
        };
        try {
            Object.keys(_dmSessions || {}).forEach(function (k) {
                var s = _dmSessions[k] || {};
                var msgs = s.messages || [];
                var toDist = {};
                msgs.forEach(function (m) { var t = m && m.to ? String(m.to) : '(public)'; toDist[t] = (toDist[t] || 0) + 1; });
                out.sessions.push({
                    key: k,
                    isMe: _ccIsMe(k),                 // ★ 被判成「我的」⇒ 就是元凶
                    canon: _ccCanon(k),
                    msgs: msgs.length,
                    toDist: toDist,
                    sample: msgs.slice(-2).map(function (m) {
                        return { to: m && m.to, from: m && m.senderId, t: String((m && m.text) || '').slice(0, 18) };
                    })
                });
            });
        } catch (e) { out.sessErr = String(e && e.message || e); }
        /* ★ dev303：把结果同步写到 DOM 属性，主世界控制台随时可读 */
        try {
            document.documentElement.setAttribute('data-cc-diag', JSON.stringify(out));
            document.documentElement.setAttribute('data-cc-build', String(out.build || ''));
        } catch (e) {}
        /* ★ 不自动 console.log —— 由调用方决定是否打印（避免刷屏）。
           控制台需要看时：JSON.stringify(window.__ccDiag()) */
        return out;
    };
    /* dev301：完整诊断的别名（最外层的极简版会检测这个） */
    try { window._ccDiagFull = window.__ccDiag; } catch (e) {}
    /* dev301：【一键自愈】检测到会话键被误判成「我的」时自动纠正。
       用户反馈「还是有重复」—— 说明本地 chrome.storage 里已经存了被污染的
       cm_dm_sessions（键合并错了 / 消息被搬到了别人的会话）。
       这里做两件事：
         ① 把「被误判成我的」的会话键【按服务端权威重新归位】
         ② 输出修复前后的对照，便于确认
       用法：控制台执行  window.__ccRepair()  */
    window.__ccRepair = function () {
        var rep = { before: null, after: null, fixed: [] };
        try {
            var myCc = String(_ccState.ccUid || (currentUser && currentUser.ccUid) || '');
            var before = {};
            Object.keys(_dmSessions || {}).forEach(function (k) {
                before[k] = ( _dmSessions[k].messages || []).length;
            });
            rep.before = before;
            if (!myCc) { rep.err = 'no myCc'; return rep; }
            /* ① 归位：每个会话键都按 _ccCanon 归一，避免同一个人多个键 */
            var remap = {};
            Object.keys(_dmSessions || {}).forEach(function (k) {
                var ck = _ccCanon(k);
                var dest = (ck && ck !== k) ? ck : k;
                /* ★ 关键：绝不把「别人的会话」并进「我的 ccUid」键 */
                if (dest === myCc && k !== myCc) { dest = k; }
                if (!remap[dest]) remap[dest] = { messages: [], unread: 0, readUpTo: '' };
                remap[dest].messages = remap[dest].messages.concat(_dmSessions[k].messages || []);
                remap[dest].unread += (_dmSessions[k].unread || 0);
            });
            _dmSessions = remap;
            /* ② 标记：每个会话里「我发的」消息的 to 必须指向真实对方 */
            Object.keys(_dmSessions).forEach(function (k) {
                (_dmSessions[k].messages || []).forEach(function (m) {
                    if (!m || !m.to) return;
                    if (_ccIsMe(m.senderId)) {
                        /* 我发的：to 应该是对方，不是「我」 */
                        if (_ccIsMe(m.to)) m.to = (m.senderId === myCc) ? '' : m.senderId;
                    }
                });
            });
            rep.after = {};
            Object.keys(_dmSessions).forEach(function (k) {
                rep.after[k] = (_dmSessions[k].messages || []).length;
            });
            rep.fixed = Object.keys(rep.after).filter(function (k) { return rep.before[k] !== rep.after[k]; });
            _saveDMSessions();
            /* ★ 不自动 console.log（避免刷屏），返回值给调用方 */
            /* dev303：同步写到 DOM 属性，主世界控制台可读 */
            try { document.documentElement.setAttribute('data-cc-repair', JSON.stringify(rep)); } catch (e) {}
        } catch (e) { rep.err = String(e && e.message || e); }
        return rep;
    };
    try { window._ccRepairFull = window.__ccRepair; } catch (e) {}
    window._ccSendBlockToActiveDM = function (label, blockOrJson) {
        if (!_activeDMUserId || !currentUser) return false;
        var block = blockOrJson;
        if (typeof blockOrJson === 'string') { try { block = JSON.parse(blockOrJson); } catch (eP) { block = null; } }
        var _myAvBlock = _ccMyAvatarNow();
        var _blkCmid = 'cm_' + Date.now() + '_' + Math.random().toString(36).substr(2,7);
        var _local = {
            id: 'local_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5),
            clientMessageId: _blkCmid,
            senderId: currentUser.id, senderName: currentUser.nickname || '我',
            senderAvatar: _myAvBlock || currentUser.avatar || '', text: label, block: block,
            time: Date.now(), isMine: true, _localTs: Date.now(), to: _activeDMUserId
        };
        try { _addDMMessage(_local); } catch (e) {}
        try {
            if (!_ccCanSend()) return;
            /* ★ dev326：积木私聊也改成「JSON 字符串 + 体积校验」，失败原因可见 */
            var _bsD = null;
            if (block) { try { _bsD = JSON.stringify(block); } catch (eS) { _bsD = null; } }
            if (_bsD && _bsD.length > 1600000) { showToast('积木太大了（约 ' + Math.round(_bsD.length / 1024) + 'KB），请拆成几段'); return true; }
            chrome.runtime.sendMessage({ type: 'send_dm', text: label || '', image: '', to: _activeDMUserId, quote: null, blockJson: _bsD, clientMessageId: _blkCmid, fromPickcat: IS_PICKCAT, senderAvatar: _myAvBlock || (currentUser && currentUser.avatar) || '' }, function (resp) {
                if (resp && resp.success) { if (resp.queued) showToast('网络断开，积木已加入队列'); }
                else {
                    var why = '';
                    try { if (chrome.runtime.lastError) why = chrome.runtime.lastError.message || ''; } catch (eLE) {}
                    if (!why && resp) why = (resp.msg || resp.error || '') + '';
                    showToast('发送失败' + (why ? '：' + why : ''), true);
                }
            });
        } catch (e) { showToast('发送失败：' + (e && e.message || e), true); }
        return true;
    };

    function sendDMMessage(toUserId, text, image, quote, file, clientMessageId) {
        if (!currentUser) return;
        if (!text && !image && !(file && file.id)) return;
        try {
            if (!_ccCanSend()) return;
            var _dmPayload = { type: 'send_dm', text: text || '', image: image || '', file: (file && file.id) ? { id: String(file.id) } : null, to: toUserId, quote: quote || null, fromPickcat: IS_PICKCAT, senderAvatar: _ccMyAvatarNow() || (currentUser && currentUser.avatar) || '' };
            if (clientMessageId) _dmPayload.clientMessageId = String(clientMessageId);
            chrome.runtime.sendMessage(_dmPayload, function(resp) {
                if (resp && resp.success) {
                    if (resp.queued) showToast('网络断开，消息已加入队列');
                } else {
                    showToast('发送失败: ' + (resp && (resp.msg || resp.error) || '未知原因'));
                }
            });
        } catch(e) {}
    }

    // ===== 消息渲染（含图片/已读/@/评分） =====
    // 6 维名/标签（与官网保持一致）
    var _CM_DIMS = [
        { k: 'gameplay', l: '玩法' }, { k: 'novelty', l: '新颖' }, { k: 'creativity', l: '创意' },
        { k: 'ui', l: 'UI' }, { k: 'completion', l: '完成度' }, { k: 'potential', l: '潜力' }
    ];
    // 6 维小星星（单值 total 视为单维总分）；rating 空/全 0 不渲染
    function renderMsgRatings(rating) {
        if (!rating || typeof rating !== 'object') return '';
        // 单维（评插件：{total: n}）
        if (rating && typeof rating.total === 'number' && rating.total > 0 &&
            !(rating.gameplay || rating.novelty || rating.creativity || rating.ui || rating.completion || rating.potential)) {
            var n = Math.max(0, Math.min(10, rating.total));
            var stars = '';
            for (var s = 1; s <= 10; s++) stars += '<span style="color:' + (s <= n ? '#f59e0b' : 'rgba(255,255,255,0.15)') + ';font-size:12.48px;">★</span>';
            return '<div class="cm-msg-rating" style="display:inline-flex;gap:2px;align-items:center;margin-top:3px;padding:2px 6px;background:rgba(245,158,11,0.08);border-radius:8px;"><span style="color:#fbbf24;font-size:11.2px;font-weight:700;margin-right:2px;">★ ' + n + '</span>' + stars + '</div>';
        }
        // 6 维（评作品）
        var hasAny = false, parts = '';
        for (var i = 0; i < _CM_DIMS.length; i++) {
            var v = Number(rating[_CM_DIMS[i].k]) || 0;
            if (!v) continue;
            hasAny = true;
            var st = '';
            for (var k = 1; k <= 10; k++) st += '<span style="color:' + (k <= v ? '#f59e0b' : 'rgba(255,255,255,0.12)') + ';font-size:11.2px;">★</span>';
            parts += '<span style="display:inline-flex;gap:1px;align-items:center;margin-right:8px;" title="' + _CM_DIMS[i].l + ' ' + v + '/10"><span style="color:rgba(245,158,11,0.6);font-size:9.92px;">' + _CM_DIMS[i].l + '</span>' + st + '<span style="color:rgba(245,158,11,0.5);font-size:9.92px;margin-left:1px;">' + v + '</span></span>';
        }
        if (!hasAny) return '';
        return '<div class="cm-msg-rating" style="display:flex;flex-wrap:wrap;gap:4px;margin-top:4px;padding:4px 8px;background:rgba(245,158,11,0.06);border-radius:8px;">' + parts + '</div>';
    }
    // 卡片（消息内嵌）：作品/帖子/招募帖/大家都来评 —— 服务端自动附加统一字段 title/cover/authorName/url
    /* ★★★ 2026-11-08 链接卡片重做（用户要求）：
       ① 卡片改毛玻璃（原来半透明纯色背景，字看不清）
       ② 新增 5 类：招募（立即加入/前往查看）、开源积木（采进背包/前往查看）、
           codechat论坛（图+标题+简介+右上角 logo）、pickcat帖（标题+简介+右上角 favicon）、
           codechat个人主页（头像+昵称+3个ID+两个等级+工作室）
       ③ 按钮：card.actions[] 数组渲染 */
    var _CC_CARD_LOGO = {
        osb: CC_SERVER + '/favicon.ico',
        forum: CC_SERVER + '/favicon.ico',
        recruit: CC_SERVER + '/favicon.ico',
        review: CC_SERVER + '/favicon.ico',
        profile: CC_SERVER + '/favicon.ico',
        pickcat: 'https://pickcat.dao3.fun/favicon.png'
    };
    function _cmCardLogo(kind) {
        var u = _CC_CARD_LOGO[kind];
        if (!u) return '';
        return '<img src="' + escHtml(u) + '" alt="" style="position:absolute;top:7px;right:7px;width:18px;height:18px;border-radius:4px;object-fit:cover;opacity:0.9;z-index:2;">';
    }
    /* ★ 2026-11-08 用户要求：删掉所有卡片按钮（卡片只做预览，点整卡即可跳转） */
    function _cmCardActions(card) {
        return '';
        var acts = card.actions;
        if (!acts || !acts.length) return '';
        return '<div style="display:flex;gap:6px;margin-top:8px;">' + acts.map(function (a) {
            var isPrimary = acts.length > 1 && a === acts[0];
            return '<a href="' + escHtml(_ccSafeHref(a.href || card.url) || '#') + '" target="_blank" rel="noopener" style="flex:1;text-align:center;padding:5px 8px;border-radius:7px;font-size:11px;font-weight:600;text-decoration:none;' +
                (isPrimary
                    ? 'background:rgba(13,148,136,0.16);border:1px solid rgba(13,148,136,0.45);color:#0d9488;'
                    : 'background:rgba(27,36,48,0.05);border:1px solid rgba(27,36,48,0.14);color:rgba(27,36,48,0.7);') +
                '">' + escHtml(a.label || '查看') + '</a>';
        }).join('') + '</div>';
    }
    function _cmWorkCardHtml(card) {
        if (!card || (!card.workId && !card.id && !card.url)) return '';
        /* 个人主页卡片（单独一套结构：头像+昵称+3个ID+两等级+工作室） */
        if (card.type === 'ccProfileCard') {
            var _ids = '';
            function _idRow(lb, vv) {
                if (!vv) return '';
                return '<div style="display:flex;gap:6px;align-items:baseline;font-size:10.5px;line-height:1.7;"><span style="color:rgba(27,36,48,0.45);flex:none;min-width:52px;">' + lb + '</span><span style="color:rgba(27,36,48,0.82);word-break:break-all;">' + escHtml(vv) + '</span></div>';
            }
            _ids += _idRow('编程猫 ID', card.sqId);
            _ids += _idRow('CodeChat ID', card.ccUid);
            _ids += _idRow('PICKCAT', card.pcId);
            /* ★ 2026-11-08：编程猫等级用**官方图片徽章**（BADGE_IMAGES，内嵌 data URI），
               不是自造蓝药丸；pickcat 等级就是文字（Lv N），保留胶囊。 */
            var _lv = '';
            var _sqLv = Number(card.sqLevel || 0);
            if (_sqLv > 0 && BADGE_IMAGES[_sqLv] && BADGE_NAMES[_sqLv]) {
                _lv += '<img class="cm-badge-icon" title="编程猫 ' + escHtml(BADGE_NAMES[_sqLv]) + '" src="' + _cmSafeImg(BADGE_IMAGES[_sqLv]) + '" style="height:16px;width:auto;vertical-align:middle;margin-right:4px;">';
            }
            if (card.pcLevel) _lv += '<span style="display:inline-flex;align-items:center;height:15px;padding:0 6px;border-radius:8px;font-size:9.5px;font-weight:800;color:#fff;background:#1d4ed8;vertical-align:middle;line-height:1;flex:none;">Lv' + escHtml(card.pcLevel) + '</span>';
            var _studio = card.studio ? '<div style="margin-top:5px;font-size:10.5px;color:rgba(27,36,48,0.6);">工作室：' + escHtml(card.studio) + '</div>' : '';
            return '<a href="' + escHtml(_ccSafeHref(card.url) || '#') + '" target="_blank" rel="noopener" style="display:block;margin-top:7px;max-width:280px;text-decoration:none;position:relative;border:1px solid rgba(27,36,48,0.10);border-radius:10px;overflow:hidden;background:rgba(16,24,40,0.35);">' + _cmCardLogo('profile') +
                '<div style="padding:10px 11px;">' +
                '<div style="display:flex;gap:9px;align-items:center;">' +
                (card.avatar ? '<img src="' + _cmSafeImg(_ccAvatarUrl(card.avatar)) + '" style="width:38px;height:38px;border-radius:50%;object-fit:cover;flex:none;">' : '') +
                '<div style="min-width:0;"><div style="font-size:13px;font-weight:600;color:#1b2430;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' + escHtml(card.authorName || card.title || '') + '</div>' +
                (_lv ? '<div style="margin-top:3px;">' + _lv + '</div>' : '') + '</div></div>' +
                (card.desc ? '<div style="margin-top:7px;font-size:10.8px;line-height:1.5;color:rgba(255,255,255,0.55);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;">' + escHtml(card.desc) + '</div>' : '') +
                (_ids ? '<div style="margin-top:8px;padding-top:7px;border-top:1px solid rgba(27,36,48,0.09);">' + _ids + '</div>' : '') +
                _studio +
                '</div></a>';
        }
        var title = card.title || card.workName || '作品';
        var cover = card.cover || card.preview || '';
        var authorName = card.authorName || '';
        var authorAvatar = card.authorAvatar || '';
        var url = card.url || card.workUrl || ('https://shequ.codemao.cn/work/' + (card.workId || card.id || ''));
        var img = cover
            ? '<img src="' + _cmSafeImg(_ccAvatarUrl(cover)) + '" style="display:block;width:100%;height:92px;object-fit:cover;background:rgba(27,36,48,0.04);" loading="lazy">'
            : (authorAvatar ? '<img src="' + escHtml(authorAvatar) + '" style="width:22px;height:22px;border-radius:50%;object-fit:cover;flex-shrink:0;margin-right:6px;vertical-align:middle;" loading="lazy">' : '');
        var author = authorName ? '<div style="color:rgba(27,36,48,0.55);font-size:10.56px;margin-top:3px;">' + escHtml(authorName) + '</div>' : '';
        var desc = card.desc ? '<div style="color:rgba(27,36,48,0.66);font-size:10.8px;line-height:1.5;margin-top:5px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;">' + escHtml(card.desc) + '</div>' : '';
        var _kind = card.type === 'postCard' ? '编程猫帖子'
            : (card.type === 'recruitCard' ? '协作者招募'
            : (card.type === 'reviewCard' ? '大家都来评'
            : (card.type === 'osbCard' ? '开源积木'
            : (card.type === 'forumCard' ? 'CodeChat 论坛'
            : (card.type === 'pickcatTopicCard' ? 'PICKCAT 帖子'
            : (card.type === 'ccProfileCard' ? 'CodeChat 个人主页'
            : '点击查看作品'))))));
        var _logoKind = card.logo || (card.type === 'pickcatTopicCard' ? 'pickcat' : '');
        return '<a href="' + escHtml(_ccSafeHref(url) || '#') + '" target="_blank" rel="noopener" style="display:block;margin-top:7px;max-width:280px;text-decoration:none;position:relative;border:1px solid rgba(27,36,48,0.10);border-radius:10px;overflow:hidden;background:rgba(16,24,40,0.35);">' +
            (img ? '<div style="position:relative;background:rgba(16,24,40,0.55);">' + img + _cmCardLogo(_logoKind) + '</div>' : _cmCardLogo(_logoKind)) +
            '<div style="padding:8px 10px;">' +
            '<div style="font-size:12.48px;font-weight:600;color:#1b2430;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding-right:22px;">' + escHtml(title) + '</div>' + author + desc +
            '<div style="color:rgba(13,148,136,0.85);font-size:9.92px;margin-top:5px;">' + escHtml(_kind) + '</div>' +
            _cmCardActions(card) +
            '</div></a>';
    }
    function _cmBlockHtml(block) {
        try { return (window.CCShared && window.CCShared.blockBubbleHtml) ? window.CCShared.blockBubbleHtml(block) : ''; } catch (e) { return ''; }
    }
    function _renderContent(msg) {
        var html = '';
        _cmRegisterQuote(msg);
        /* ★ 2026-12-26 用户要求「转发消息卡片，像文件卡片那样，点开查看详情」：
           转发消息整条只出卡片，正文/图片/文件都收进详情层，气泡内不再重复铺原文。
           来源名由服务端权威生成（forward.fromName），绝不取客户端传的名字。 */
        if (msg.forward && window._cmForwardCardHtml) {
            return window._cmForwardCardHtml(msg);
        }
        if (msg.quote) html += _cmQuoteHtml(msg.quote);
        if (msg.block) html += _cmBlockHtml(msg.block);
        // 文本（高亮 @提及 + [[qNN]] 内联表情动图）
        if (msg.text) {
            var t = (window.CCShared && typeof window.CCShared.emojiRichText === 'function')
                ? window.CCShared.emojiRichText(msg.text)
                : escHtml(msg.text).replace(/@(\S+)/g, '<span class="cm-mention-highlight">@$1</span>');
            html += '<div class="cm-msg-text cm-msg-text-only">'+t+'</div>';
        }
        // 图片（含多图网格）
        html += (window._cmImagesHtml || function () { return ''; })(msg);
        // 文件附件卡片
        html += (window._cmFilesHtml || function () { return ''; })(msg);
        /* ★ 2026-12-26 纯文件消息（无文字/图/卡片）：内容和存在感全靠文件卡片，
           给气泡一个标记类，方便内边距与宽度按「只有卡片」处理。 */
        if (msg.file && msg.file.id && !msg.text && !msg.image && !msg.workCard && !msg.block) {
            html = '<div class="cm-msg-file-only">' + html + '</div>';
        }
        // 作品卡片
        /* ★ 2026-11-08 一体化：卡片不再拼在气泡外，而是随文字一起在气泡内部。 */
        if (msg.workCard) {
            html += '<div class="cm-card-slot">' + _cmWorkCardHtml(msg.workCard) + '</div>';
        }
        // 评分（评作品 6 维 / 评插件单维）
        var _rateHtml = renderMsgRatings(msg.ratings);
        if (_rateHtml) html += _rateHtml;
        return html;
    }

    function renderMessage(msg, container) {
        if (!container) container = document.getElementById('cm-chat-messages');
        if (!container) return;
        /* ★★★★★ 2026-12-27 隐私最后一道硬边界：公共频道渲染入口绝不接受带 to 的私聊消息，
           无论调用方是谁、currentUser 是否就绪。命中直接丢弃，不进 DOM、不登记。 */
        if (_ccMsgIsDM(msg)) return;
        if (_cmLocalDeleted(msg)) return;
        /* ★ 2026-12-26 消息对象登记：只要这条消息画到了公共频道，就把原对象存下来。
           原来只在 WS 新消息分支里登记，导致 HTTP 批量加载的历史消息拿不到对象，
           点表情时做不了乐观更新（要等服务端广播才显示），多选/转发也拿不到原文。 */
        try {
            if (msg && msg.id && !msg.recalled) {
                window._cmLastChatMsgs = window._cmLastChatMsgs || [];
                var _rm = window._cmLastChatMsgs, _rf = false;
                for (var _ri = 0; _ri < _rm.length; _ri++) {
                    if (_rm[_ri] && String(_rm[_ri].id) === String(msg.id)) { _rm[_ri] = msg; _rf = true; break; }
                }
                if (!_rf) { _rm.push(msg); if (_rm.length > 400) _rm.splice(0, _rm.length - 400); }
            }
        } catch (eReg) {}
        if (container.querySelector('.cm-welcome')) container.innerHTML = '';
        // 去重检查
        if (msg.id) { try { if (container.querySelector('[data-mid="'+msg.id.replace(/"/g,'')+'"]')) return; } catch(e) {} }

        // 已撤回消息单独显示
        if (msg.recalled) {
            var rd = document.createElement('div');
            rd.className = 'cm-msg-recalled';
            if (msg.id) rd.setAttribute('data-mid', msg.id);
            rd.innerHTML = '<div class="cm-recalled-text">消息已撤回</div>';
            container.appendChild(rd);
            return;
        }

        /* ★★★★★ 归属判定优先级（治「我的消息变成别人视角」）：
           ① msg.fromMe   —— 服务端按连接真实身份判定的权威标记
           ② msg.isMine   —— 本地乐观消息（自己刚发出、尚未回传）
           ③ _ccIsMe()    —— 兜底猜测（别名表可能缺条目，不可靠）

           旧写法是 msg.isMine || _ccIsMe(...)，压根不看 fromMe，
           于是历史消息在自己身份认不出时全被判成他人视角。 */
        var isMine = (typeof msg.fromMe === 'boolean')
            ? msg.fromMe
            : (msg.isMine === true
                || _ccIsMe(msg.senderId)
                /* ★ 最后兜底：直接比对持久化 uid，不要求 currentUser 存在 */
                || (function () {
                    try {
                        var _mid = _cc2faMyUid();
                        return !!(_mid && msg.senderId && String(msg.senderId) === String(_mid));
                    } catch (e) { return false; }
                })());
        var d = document.createElement('div');
        d.className = 'cm-msg' + (isMine ? ' cm-msg-mine' : '');
        if (msg.id) d.setAttribute('data-mid', msg.id);
        /* ★ 2026-12-26：本地乐观的纯文件消息，打标记供 send_rejected(file_*) 清理。
           已由服务端确认的消息不带这个标记，所以不会被误删。 */
        try {
            if (msg.file && (String(msg.id || '').indexOf('local_') === 0)) {
                d.setAttribute('data-pending-file', '1');
            }
        } catch (ePF) {}

        var av = msg.senderAvatar
            ? '<img src="'+_cmSafeImg(_ccAvatarUrl(msg.senderAvatar))+'" class="cm-msg-avatar">'
            : '<div class="cm-msg-avatar-fallback"><b class=cm-av-f></b></div>';
        av = _ccBubblePair(av, msg.senderAvatarAlt);

        d.innerHTML =
            '<div class="cm-msg-row">'+ av +
            '<div class="cm-msg-bubble"><div class="cm-msg-name cm-msg-name-row" data-cm-uid="'+escHtml(String(msg.senderId||''))+'" data-ccprov="'+escHtml(String(msg.senderProvider||'shequ'))+'"><span class="cm-msg-nick">'+escHtml(msg.senderName||(console.error('[CM] 消息缺senderName:', msg.id), '?'))+'</span>'+(msg.senderProvider === 'pickcat' ? _pcBadgeHtml(msg.senderId, msg) : getBadgeHtml(msg.senderId))+_ccSrcIconHtml(msg.senderProvider)+'</div>'+
            _renderContent(msg)+'</div></div>';

        // ★ dev329：底栏只留时间与已读——撤回/引用/举报移入右键菜单
        var footHtml = '<div class="cm-msg-time">'+formatTime(msg.time)+'</div>';
        if (isMine && msg.id) {
            // 已读状态：私聊消息
            if (msg.to && (msg.readReceipt || msg.read)) {
                footHtml += '<span class="cm-read-status">已读</span>';
            } else if (msg.to) {
                footHtml += '<span class="cm-read-status cm-read-unread">未读</span>';
            }
        }
        /* ★ 2026-12-26 修正：表情胶囊要在**气泡正下方、时间上面**。
           上一版把 rx 接在 foot 后面，视觉上变成「时间下面贴一个表情」，层级全错。
           正确顺序：.cm-msg-row(气泡) → .cm-rx-row(表情) → .cm-msg-foot(时间/已读)。
           仍然都在 .cm-msg-bubble 外面（气泡契约不变）。 */
        try {
            if (msg.reactions && window.CCShared && window.CCShared.reactionsHtml) {
                var _myUidRx = '';
                try { _myUidRx = String(currentUser && currentUser.id || _cc2faMyUid() || ''); } catch (eRu) {}
                var _rxHtml = window.CCShared.reactionsHtml(msg, _myUidRx);
                if (_rxHtml) d.innerHTML += _rxHtml;
            }
        } catch (eRx) {}

        // 契约：foot（时间/已读）必须在 .cm-msg-bubble 外面（标准结构见 collab-shared.js 的 msgBlockHtml）
        d.innerHTML += '<div class="cm-msg-foot">'+footHtml+'</div>';
        /* ★ 2026-12-27 首渲染互动提示：只给「我的消息被别人回应」加，重渲染后从 msg.reactions 恢复 */
        try {
            var _fnMyUid = String(currentUser && currentUser.id || _cc2faMyUid() || '');
            var _fnHtml = _cmNoticeHtmlFor(msg, isMine, _fnMyUid);
            if (_fnHtml) d.insertAdjacentHTML('beforeend', _fnHtml);
        } catch (eFn) {}

        /* ★ 2026-11-08：含卡片的气泡放宽（不用 :has()，兼容性更稳） */
        try {
            var _hb = d.querySelector('.cm-msg-bubble');
            if (_hb && _hb.querySelector('.cm-card-slot')) _hb.classList.add('has-card');
            /* ★ 2026-12-26 含文件卡片的气泡也要放宽：气泡默认钉死 220px，
               文件卡片在里面会被挤断，下载按钮换行。加 class 而不是改公共宽度规则。 */
            if (_hb && _hb.querySelector('.cm-msg-file')) _hb.classList.add('cm-bubble-has-file');
        } catch (e) {}

        container.appendChild(d);
        try {
            if (window.CCShared && typeof window.CCShared.emojiHydrate === 'function') window.CCShared.emojiHydrate(d);
        } catch (eHyd) {}

        /* ★ dev329：气泡右键 → 统一消息菜单（撤回/引用/举报/复制），底栏不再放按钮 */
        try {
            if (msg.id) {
                d.addEventListener('contextmenu', function (e) {
                    var _self = this;
                    window.CCShared.openMsgCtxMenu(e, msg, {
                        mine: isMine,
                        canRecall: isMine && (Date.now() - (msg.time || Date.now()) < 120000),
                        canReport: !isMine,
                        onRecall: function (m) {
                            try {
                                chrome.runtime.sendMessage({ type: 'recall_message', messageId: m.id }, function(resp) {
                                    if (resp && resp.success) {
                                        try { _handleRecall({ messageId: m.id, recalledAt: Date.now() }); } catch(e) {}
                                    } else showToast('撤回失败');
                                });
                            } catch (e2) {}
                        },
                        onReport: function (m) { openReportPanel(m.id, msg.senderName || '', String(msg.senderId), 'chat'); },
                        onQuote: function (m) { _cmSetQuote(_cmQuoteStore[m.id] || { id: m.id, name: msg.senderName || '', text: String(m.origText || m.text || ''), image: !!m.image }); },
                        copyText: String(msg.origText || msg.text || ''),
                        /* ★ 2026-12-26 表情互动 + 多选 */
                        onReaction: function (m, emoji) {
                            _cmSendReaction('chat', m.id, emoji, !!(m.reactions && m.reactions[emoji] && m.reactions[emoji].length));
                        },
                        onMultiSelect: function () { _cmEnterMultiMode(); },
                        canDelete: !!msg.id,
                        onDelete: function (m) { _cmLocalDelete([m], 'chat'); }
                    });
                });
            }
        } catch (eCtx) {}

        /* 表情胶囊点击 = 快速 toggle（点过就取消，没点过就加上），与右键菜单走同一条 WS */
        try {
            var _rxRow = d.querySelector('.cm-rx-row');
            if (_rxRow) {
                _rxRow.addEventListener('click', function (ev) {
                    var b = ev.target && ev.target.closest ? ev.target.closest('.cm-rx') : null;
                    if (!b) return;
                    ev.preventDefault(); ev.stopPropagation();
                    var id = b.getAttribute('data-rx');
                    if (!id) return;
                    _cmSendReaction('chat', msg.id, id, b.classList.contains('cm-rx-mine'));
                });
            }
        } catch (eRxRow) {}
    }

    /* ══════════════════════════════════════════════════════════════
       ★ 2026-12-26 表情互动 / 多选 / 批量删除（公共频道侧）

       WS 契约见 docs/SPEC-msgsuite.md：
         上行 { type:'msg_reaction', scope, messageId, emoji, action }
         下行 { type:'msg_reaction_update', scope, messageId, reactions }
       react 走 background → WS，与发消息同一条管道。
       ══════════════════════════════════════════════════════════════ */
    /* ★ 2026-12-26 乐观更新：点完表情必须立刻有回应。
       等服务端广播再显示的话，弱网下最长要等一个往返，用户会以为没点上，反复点 → 触发限流。
       策略：先本地把「我」加/减进 reactions 并重绘胶囊行，广播到达时用服务端全量覆盖（_cmApplyReactions），
       被拒时（reaction_rejected）回滚成服务端之前的快照。 */
    var _cmRxPending = {};   /* messageId+emoji → 本地快照，用于失败回滚 */

    function _cmReactionSnapshot(scope, messageId) {
        try {
            var list = (scope === 'dm') ? _dmLastRenderedForReaction() : (window._cmLastChatMsgs || null);
            if (!list) return null;
            for (var i = 0; i < list.length; i++) {
                if (list[i] && String(list[i].id) === String(messageId)) {
                    return { list: list, item: list[i], reactions: list[i].reactions };
                }
            }
        } catch (eSnap) {}
        return null;
    }

    function _cmSendReaction(scope, messageId, emoji, remove) {
        if (!messageId || !emoji) return;
        var action = remove ? 'remove' : 'add';
        var sc = String(scope || 'chat');

        /* ---- 乐观更新 ---- */
        var snap = _cmReactionSnapshot(sc, messageId);
        var key = String(messageId) + '|' + String(emoji);
        if (snap && snap.item) {
            try {
                var prev = {};
                var base = snap.item.reactions;
                if (base && typeof base === 'object') {
                    for (var k in base) { if (Object.prototype.hasOwnProperty.call(base, k)) prev[k] = base[k].slice(); }
                }
                _cmRxPending[key] = prev;
                var myUid = '';
                try { myUid = String(currentUser && currentUser.id || _cc2faMyUid() || ''); } catch (eU) {}
                var cur = prev[String(emoji)];
                if (!cur) cur = prev[String(emoji)] = [];
                if (action === 'add') { if (cur.indexOf(myUid) < 0) cur.push(myUid); }
                else { var at = cur.indexOf(myUid); if (at >= 0) cur.splice(at, 1); }
                snap.item.reactions = prev;
                _cmApplyReactions(sc, messageId, prev);
            } catch (eOpt) {}
        }

        try {
            chrome.runtime.sendMessage({
                type: 'msg_reaction',
                scope: sc,
                messageId: String(messageId),
                emoji: String(emoji),
                action: action
            }, function (resp) {
                /* 扩展侧就知道失败的（未连上 WS / 后台拒绝）立刻回滚，不用等服务端 */
                if (resp && resp.success === false && _cmRxPending[key]) {
                    var s0 = _cmRxPending[key];
                    try {
                        if (snap && snap.item) snap.item.reactions = s0;
                        _cmApplyReactions(sc, messageId, s0);
                    } catch (eR0) {}
                    delete _cmRxPending[key];
                }
            });
        } catch (e) {
            /* 连 chrome.runtime 都不可用：把乐观更新撤回，否则界面会停在一个假状态 */
            if (_cmRxPending[key]) {
                try {
                    var s1 = _cmRxPending[key];
                    if (snap && snap.item) snap.item.reactions = s1;
                    _cmApplyReactions(sc, messageId, s1);
                } catch (eR1) {}
                delete _cmRxPending[key];
            }
            showToast('表情发送失败，请检查连接');
        }
    }

    /* 下行：把 reactions 全量贴回消息对象并重绘该条的胶囊行。
       只换 .cm-rx-row，不整条重渲染 —— 整条重渲染会打断动画、丢失滚动位置。 */
    /* ★ 2026-12-27 互动提示（重写）：只显示「我的消息被**别人**回应」。
       · 我互动别人的消息 → 不显示（isMine=false 时 helper 直接返回 ''）
       · 自己给自己的消息互动 → reactions 里的 uid 全是我自己的别名，helper 过滤后为空 → 不显示
       · 样式复用撤回提示的 .cm-msg-recalled / .cm-recalled-text，表情是真动图 <img>
       · 每次全量重算（先删旧节点再按最新 reactions 重建），重复广播不会重复追加 */
    function _cmNoticeHtmlFor(msg, isMine, myUid) {
        try {
            if (!msg || !window.CCShared || typeof window.CCShared.emojiNoticeHtml !== 'function') return '';
            return window.CCShared.emojiNoticeHtml(msg, {
                myUid: myUid,
                isMine: !!isMine,
                nameOf: function (uid) { try { return _cmFwdUserName(uid).nickname; } catch (e) { return ''; } },
                isMe: function (uid) { try { return _ccIsMe(uid) || !!(myUid && _ccSamePerson(uid, myUid)); } catch (e) { return false; } }
            });
        } catch (e) { return ''; }
    }
    function _cmApplyReactions(scope, messageId, reactions) {
        var mid = String(messageId || '').replace(/"/g, '');
        if (!mid) return;
        /* 服务端权威帧到达：这条消息的本地乐观快照作废，后续不再回滚 */
        try {
            for (var _pk in _cmRxPending) {
                if (Object.prototype.hasOwnProperty.call(_cmRxPending, _pk) && _pk.indexOf(mid + '|') === 0) {
                    delete _cmRxPending[_pk];
                }
            }
        } catch (ePC) {}
        var el = document.querySelector('.cm-msg[data-mid="' + mid + '"]');
        if (!el) return;   /* 不在当前视图（别的频道/会话），忽略即可 */
        /* 同步到消息对象，后续重渲染才有正确数据 */
        var _cmRxMsgObj = null;
        try {
            var list = (scope === 'dm') ? _dmLastRenderedForReaction() : (window._cmLastChatMsgs || null);
            if (list && list.length) {
                for (var i = 0; i < list.length; i++) {
                    if (list[i] && String(list[i].id) === mid) { list[i].reactions = reactions; _cmRxMsgObj = list[i]; break; }
                }
            }
        } catch (eS) {}
        /* 重建胶囊行 */
        var myUid = '';
        try { myUid = String(currentUser && currentUser.id || _cc2faMyUid() || ''); } catch (eU) {}
        /* ★ 2026-12-27 互动提示全量重算：先清掉这条消息的旧提示，再按最新 reactions 决定是否重建。
           isMine 以渲染时写进节点的 .cm-msg-mine 为准（与服务端 fromMe / 身份判定同源）。
           提示挂在 .cm-msg 内部、.cm-msg-foot 之后；不随胶囊行重建而丢失，撤回/删除整节点替换时一起消失。 */
        try {
            var _oldN = el.querySelectorAll('.cm-rx-notice');
            for (var _oi = 0; _oi < _oldN.length; _oi++) { try { _oldN[_oi].remove(); } catch (eNr) {} }
            var _isMineEl = el.classList.contains('cm-msg-mine');
            var _nSrc = _cmRxMsgObj || { id: mid, reactions: reactions };
            var _nHtml = _cmNoticeHtmlFor(_nSrc, _isMineEl, myUid);
            if (_nHtml) el.insertAdjacentHTML('beforeend', _nHtml);
            if (window.CCShared && typeof window.CCShared.emojiHydrate === 'function') {
                var _nEl = el.querySelector('.cm-rx-notice');
                if (_nEl) window.CCShared.emojiHydrate(_nEl);
            }
        } catch (eN3) {}
        var old = el.querySelector('.cm-rx-row');
        var html = '';
        try { html = window.CCShared.reactionsHtml({ reactions: reactions }, myUid); } catch (eH) {}
        if (old) { try { old.remove(); } catch (eR) {} }
        if (html) {
            /* ★ 2026-12-26 修正：必须插在 .cm-msg-foot **之前**，否则表情挂在时间下面。
               这是用户报「表情回应应该在消息下面而不是时间下面」的真正入口 ——
               首次渲染在 msgBlockHtml 里，而点表情触发的增量更新走这里，
               原来一律 beforeend，于是每次点完表情就跑到最底下。 */
            try {
                var _footEl = el.querySelector(':scope > .cm-msg-foot');
                if (_footEl) _footEl.insertAdjacentHTML('beforebegin', html);
                else el.insertAdjacentHTML('beforeend', html);
            } catch (eI) {}
            /* 重新绑点击（新节点不会有旧监听）+ 接上表情本地缓存：
               reactionsHtml 产出的 <img> 只有 data-cc-emoji / data-cc-emfb 没有 src，
               必须由 emojiHydrate 填 src，漏了就是空框破图（乐观更新与广播更新都走这里） */
            try {
                var row = el.querySelector('.cm-rx-row');
                if (row) {
                    row.addEventListener('click', function (ev) {
                        var b = ev.target && ev.target.closest ? ev.target.closest('.cm-rx') : null;
                        if (!b) return;
                        ev.preventDefault(); ev.stopPropagation();
                        var id = b.getAttribute('data-rx');
                        if (!id) return;
                        _cmSendReaction(scope, mid, id, b.classList.contains('cm-rx-mine'));
                    });
                    if (window.CCShared && typeof window.CCShared.emojiHydrate === 'function') window.CCShared.emojiHydrate(row);
                }
            } catch (eB) {}
        }
    }

    /* 从我的视图移除被删除的消息。
       注意：只影响自己的 DOM，服务端只是把 uid 记进 deletedFor，别人照旧看得到。 */
    function _cmApplyDeleted(scope, ids, failed) {
        var n = 0;
        var gone = {};
        for (var i = 0; i < ids.length; i++) {
            var mid = String(ids[i] || '').replace(/"/g, '');
            if (!mid) continue;
            gone[mid] = 1;
            /* 只在社区公共/私聊两个消息容器里找，避免误伤转发详情、选择器等其它 DOM。 */
            var roots = [document.getElementById('cm-chat-messages'), document.getElementById('cm-dm-messages')];
            for (var r = 0; r < roots.length; r++) {
                var root = roots[r];
                if (!root) continue;
                var el = root.querySelector('.cm-msg[data-mid="' + mid + '"]');
                if (el && el.parentNode) { el.parentNode.removeChild(el); n++; }
            }
        }
        /* 同步内存里的消息表：否则删完立刻再进多选，getMessages 还能把已删 id 当幽灵选中；
           或者切换会话时旧缓存把它重新画回来。 */
        try {
            if (Array.isArray(window._cmLastChatMsgs)) {
                for (var ci = window._cmLastChatMsgs.length - 1; ci >= 0; ci--) {
                    var cm0 = window._cmLastChatMsgs[ci];
                    if (cm0 && gone[String(cm0.id || '')]) window._cmLastChatMsgs.splice(ci, 1);
                }
            }
        } catch (eCl) {}
        try {
            if (typeof _dmSessions === 'object' && _dmSessions) {
                for (var dk in _dmSessions) {
                    if (!Object.prototype.hasOwnProperty.call(_dmSessions, dk)) continue;
                    var ds = _dmSessions[dk];
                    if (!ds || !Array.isArray(ds.messages)) continue;
                    for (var di = ds.messages.length - 1; di >= 0; di--) {
                        var dm0 = ds.messages[di];
                        if (dm0 && gone[String(dm0.id || '')]) ds.messages.splice(di, 1);
                    }
                }
            }
        } catch (eDmCl) {}
        if (n > 0) { try { showToast('已删除 ' + n + ' 条消息（仅自己可见）'); } catch (e) {} }
        if (failed && failed.length) {
            try { showToast(failed.length + ' 条无权删除，已跳过'); } catch (e2) {}
        }
    }
    /* 私聊渲染后的消息表（由 _renderDMMessage 侧维护，取不到就返回 null） */
    function _dmLastRenderedForReaction() {
        try {
            if (_activeDMUserId && _dmSessions && _dmSessions[_activeDMUserId]) {
                return _dmSessions[_activeDMUserId].messages;
            }
        } catch (e) {}
        return null;
    }

    /* ---- 多选模式：把共享层接上公共频道的能力 ---- */
    function _cmEnterMultiMode() {
        var container = document.getElementById('cm-chat-messages');
        if (!container || !window.CCShared) return;
        window.CCShared.multiToggle({
            container: container,
            getMessages: function () { return window._cmLastChatMsgs || []; },
            toast: function (t) { try { showToast(t); } catch (e) {} },
            /* 批量删除：只从本机视图移除并记墓碑，不发任何请求 */
            deleteMany: function (ids) {
                if (!ids || !ids.length) return;
                try { _cmLocalDeleteByIds(ids.map(String), 'chat'); } catch (e) {}
            },
            /* 可转发的会话：公共频道置顶 → 最近私聊（按最后一条消息时间倒序）→ 其余全量用户。
               ★ 2026-12-26 用户要求「要全部用户都可以发送！优先展示最新私聊！」
               旧实现只遍历 _dmSessions 的 key（只有历史会话），且昵称取不到就退成裸 uid，
               这就是截图里六行「私聊 9275204441」的根因（_cmNickOfUid 当时根本没定义）。 */
            listTargets: function () { return _cmListTargets(); },
            /* ★ 2026-12-27 用户第 3 条「消息不要一条一条转发，合在一块一个卡片」：
               一次只发一帧，forwardOf.messageIds 按选中顺序携带全部原消息 id。
               服务端 _buildForwardSnapshot 逐条校验可见性/敏感词后合并成一张 forward.items 卡片
               （上限 20 条，超出回 forward_too_many）。前端不再逐条循环、不再 620ms 间隔。
               正文一律由服务端按 id 取原消息生成，这里不携带 text/image/file。 */
            forwardMany: function (msgs, target) {
                if (!msgs || !msgs.length || !target) return;
                if (msgs.length > 20) { showToast('一次最多转发 20 条，请分批'); return; }
                var ids = [];
                for (var i = 0; i < msgs.length; i++) {
                    var m = msgs[i];
                    if (m && m.id != null && String(m.id) !== '') ids.push(String(m.id));
                }
                if (!ids.length) { showToast('没有可转发的消息'); return; }
                var isDm = target.kind === 'dm';
                var payload = isDm
                    ? { type: 'send_dm', text: '', to: target.id,
                        forwardOf: { messageIds: ids, scope: 'chat' } }
                    : { type: 'send_chat', text: '',
                        forwardOf: { messageIds: ids, scope: 'chat' } };
                var done = false;
                function finish(resp) {
                    if (done) return;
                    done = true;
                    if (resp && resp.success === false) {
                        showToast('转发失败: ' + (resp.msg || resp.error || '未知原因'));
                        return;
                    }
                    /* ★ 2026-12-27 用户要求：转发到私聊后自动跳转到那个私聊页面 */
                    if (isDm) {
                        try {
                            openDMPanel({
                                id: target.id,
                                nickname: target.name || '',
                                avatar: target.avatar || ''
                            });
                        } catch (eOp) { showToast('已转发，跳转私聊失败'); }
                    }
                    try {
                        if (resp && resp.queued) showToast('网络断开，转发已加入队列，连接恢复后自动发送');
                        else showToast('已转发 ' + ids.length + ' 条');
                    } catch (e) {}
                }
                try {
                    chrome.runtime.sendMessage(payload, finish);
                } catch (e) { showToast('转发失败，请检查连接'); }
            }
        });
    }
    window._cmEnterMultiMode = _cmEnterMultiMode;

    /* 私聊侧多选：容器是 #cm-dm-messages，scope 固定 'dm' */
    function _cmEnterMultiModeDM() {
        var container = document.getElementById('cm-dm-messages');
        if (!container || !window.CCShared) return;
        window.CCShared.multiToggle({
            container: container,
            getMessages: function () { return _dmLastRenderedForReaction() || []; },
            toast: function (t) { try { showToast(t); } catch (e) {} },
            /* 批量删除：只从本机视图移除并记墓碑，不发任何请求 */
            deleteMany: function (ids) {
                if (!ids || !ids.length) return;
                try { _cmLocalDeleteByIds(ids.map(String), 'dm'); } catch (e) {}
            },
            listTargets: function () { return _cmListTargets(); },
            forwardMany: function (msgs, target) {
                if (!msgs || !msgs.length || !target) return;
                /* ★ 2026-12-27 同公共频道：一次发一帧 forwardOf.messageIds（私聊源 scope='dm'），
                   由服务端合并成一张 forward.items 卡片，不再逐条循环。 */
                if (msgs.length > 20) { showToast('一次最多转发 20 条，请分批'); return; }
                var ids = [];
                for (var i = 0; i < msgs.length; i++) {
                    var m = msgs[i];
                    if (m && m.id != null && String(m.id) !== '') ids.push(String(m.id));
                }
                if (!ids.length) { showToast('没有可转发的消息'); return; }
                var isDm = target.kind === 'dm';
                var payload = isDm
                    ? { type: 'send_dm', text: '', to: target.id, forwardOf: { messageIds: ids, scope: 'dm' } }
                    : { type: 'send_chat', text: '', forwardOf: { messageIds: ids, scope: 'dm' } };
                var done = false;
                function finish(resp) {
                    if (done) return;
                    done = true;
                    if (resp && resp.success === false) {
                        showToast('转发失败: ' + (resp.msg || resp.error || '未知原因'));
                        return;
                    }
                    if (isDm) {
                        try {
                            openDMPanel({
                                id: target.id,
                                nickname: target.name || '',
                                avatar: target.avatar || ''
                            });
                        } catch (eOp) { showToast('已转发，跳转私聊失败'); }
                    }
                    try {
                        if (resp && resp.queued) showToast('网络断开，转发已加入队列，连接恢复后自动发送');
                        else showToast('已转发 ' + ids.length + ' 条');
                    } catch (e) {}
                }
                try {
                    chrome.runtime.sendMessage(payload, finish);
                } catch (e) { showToast('转发失败，请检查连接'); }
            }
        });
    }
    window._cmEnterMultiModeDM = _cmEnterMultiModeDM;

    function _renderDMMessage(msg, container) {
        if (!container) container = document.getElementById('cm-dm-messages');
        if (!container) return;
        /* ★★★★★ 2026-12-27 隐私硬闸门：私聊面板只渲染「带 to 且归属已证实（或本地乐观）」的消息。
           公共消息（无 to）与别人的私聊（toMe/fromMe 均非 true）一律不渲染。 */
        if (!_ccMsgIsDM(msg)) return;
        if ((typeof msg.toMe === 'boolean' || typeof msg.fromMe === 'boolean') && !_ccDMIsMine(msg)) return;
        if (_cmLocalDeleted(msg)) return;
        _cmRegisterQuote(msg);
        if (container.querySelector('.cm-welcome')) container.innerHTML = '';
        // 去重检查
        if (msg.id) { try { if (container.querySelector('[data-mid="'+msg.id.replace(/"/g,'')+'"]')) return; } catch(e) {} }

        // 撤回
        if (msg.recalled) {
            var rd = document.createElement('div');
            rd.className = 'cm-msg-recalled';
            if (msg.id) rd.setAttribute('data-mid', msg.id);
            var isMine = (typeof msg.fromMe === 'boolean') ? msg.fromMe : _ccIsMe(msg.senderId);
            rd.innerHTML = '<span class="cm-recalled-text">' + (isMine ? '你撤回了一条私信' : escHtml(msg.senderName || '对方') + ' 撤回了一条私信') + '</span>';
            container.appendChild(rd);
            return;
        }

        /* ★ 与服务端权威标记统一：fromMe 优先，_ccIsMe 兜底，
           再用持久化 uid 直接比对（不依赖 currentUser 是否存在）。
           原来这里只用 _ccIsMe —— 私聊消息全靠猜身份，
           猜错就把自己的消息渲染成他人视角。 */
        var isMine = (typeof msg.fromMe === 'boolean')
            ? msg.fromMe
            : (msg.isMine === true
                || _ccIsMe(msg.senderId)
                || (function () {
                    try {
                        var _mid = _cc2faMyUid();
                        return !!(_mid && msg.senderId && String(msg.senderId) === String(_mid));
                    } catch (e) { return false; }
                })());
        var wrap = document.createElement('div');
        wrap.className = 'cm-msg' + (isMine ? ' cm-msg-mine' : '');
        if (msg.id) wrap.setAttribute('data-mid', msg.id);

        // 头像（双方都显示）
        var avHtml = msg.senderAvatar
            ? '<img class="cm-msg-avatar" src="'+_cmSafeImg(_ccAvatarUrl(msg.senderAvatar))+'"><div class="cm-msg-avatar-fallback" style="display:none;">'+((msg.senderName||'?').charAt(0))+'</div>'
            : '<div class="cm-msg-avatar-fallback">'+((msg.senderName||'?').charAt(0))+'</div>';
        avHtml = _ccBubblePair(avHtml, msg.fromAvatarAlt || msg.senderAvatarAlt);

        // 昵称 + 等级（双方都显示）
        // ★ 2026-11-01 CC 层：气泡来源小图标（问题8）——有 senderProvider 就显示对应站图标
        //   （pickcat → pickcat favicon；shequ/无字段 → shequ 图标），四端可辨认发送来源。
        var _srcIcon = _ccSrcIconHtml(msg.senderProvider);
        var nameHtml = '<div class="cm-msg-name cm-msg-name-row" data-cm-uid="'+escHtml(String(msg.senderId||''))+'" data-ccprov="'+escHtml(String(msg.senderProvider||'shequ'))+'"><span class="cm-msg-nick">'+escHtml(msg.senderName || '?')+'</span>'+(msg.senderProvider === 'pickcat' ? _pcBadgeHtml(msg.senderId, msg) : getBadgeHtml(msg.senderId))+_srcIcon+'</div>';

        // 消息文本（支持@高亮 + [[qNN]] 内联表情动图）
        var tx = (window.CCShared && typeof window.CCShared.emojiRichText === 'function')
            ? window.CCShared.emojiRichText(msg.text || '')
            : escHtml(msg.text || '').replace(/@(\S+)/g, '<span class="cm-mention-highlight">@$1</span>');
        /* ★ 2026-12-26 纯文件私聊：没有文字时不要再塞一个空的 .cm-msg-text，
           否则文件卡片上方会多出一截空行。 */
        var _showText = !!(msg.text || msg.quote || msg.block || msg.forward);
        /* ★ 2026-12-26 用户要求：转发消息做成「像文件卡片那样、点开查看详情」的卡片。
           快照正文/图片/文件由服务端生成，全部收进卡片详情，气泡里不再铺一遍原文。 */
        var _fwdHtml = (msg.forward && window._cmForwardCardHtml) ? window._cmForwardCardHtml(msg) : '';
        var textHtml;
        if (_fwdHtml) {
            /* 纯转发：只有卡片（正文、图片、文件都在详情里） */
            textHtml = _fwdHtml;
        } else {
            textHtml = (_showText ? ((msg.quote ? _cmQuoteHtml(msg.quote) : '') +
                (msg.block ? _cmBlockHtml(msg.block) : '') +
                (msg.text ? '<div class="cm-msg-text">'+tx+'</div>' : '')) : '');
            textHtml += (window._cmImagesHtml || function () { return ''; })(msg);
            textHtml += (window._cmFilesHtml || function () { return ''; })(msg);
        }
        if (msg.workCard) textHtml += '<div class="cm-card-slot">' + _cmWorkCardHtml(msg.workCard) + '</div>';

        // 组装：头像 + 气泡（含昵称+文本）
        var row = document.createElement('div');
        row.className = 'cm-msg-row';
        /* ★ 2026-12-26 文件卡片需要更宽的气泡；按内容直接加 class（同上，不用 :has()）。 */
        var _bcls = 'cm-msg-bubble' + (msg.file && msg.file.id ? ' cm-bubble-has-file' : '');
        row.innerHTML = avHtml + '<div class="' + _bcls + '">'+nameHtml+textHtml+'</div>';
        wrap.appendChild(row);

        // 底部：时间 + 撤回 + 已读
        var foot = document.createElement('div');
        foot.className = 'cm-msg-foot';
        var time = document.createElement('span');
        time.className = 'cm-msg-time';
        time.textContent = formatTime(msg.time);
        foot.appendChild(time);

        /* ★ dev329：底栏只留时间——引用/举报/撤回全部移入右键菜单 */
        if (isMine && msg.id) {
            if (msg.to && (msg.readReceipt || msg.read)) {
                var rs = document.createElement('span');
                rs.className = 'cm-read-status';
                rs.textContent = '已读';
                foot.appendChild(rs);
            } else if (msg.to) {
                var rs2 = document.createElement('span');
                rs2.className = 'cm-read-status cm-read-unread';
                rs2.textContent = '未读';
                foot.appendChild(rs2);
            }
        }
        /* ★ 2026-12-26 修正：表情胶囊在**气泡正下方、时间上面**（气泡 → 表情 → 时间）。 */
        try {
            if (msg.reactions && window.CCShared && window.CCShared.reactionsHtml) {
                var _dmMyUid = '';
                try { _dmMyUid = String(currentUser && currentUser.id || _cc2faMyUid() || ''); } catch (eDu) {}
                var _dmRx = window.CCShared.reactionsHtml(msg, _dmMyUid);
                if (_dmRx) wrap.insertAdjacentHTML('beforeend', _dmRx);
            }
        } catch (eDmRx) {}

        wrap.appendChild(foot);
        /* ★ 2026-12-27 首渲染互动提示（私聊）：只给「我的消息被别人回应」加 */
        try {
            var _dnMyUid = String(currentUser && currentUser.id || _cc2faMyUid() || '');
            var _dnHtml = _cmNoticeHtmlFor(msg, isMine, _dnMyUid);
            if (_dnHtml) wrap.insertAdjacentHTML('beforeend', _dnHtml);
        } catch (eDn) {}

        container.appendChild(wrap);
        try {
            if (window.CCShared && typeof window.CCShared.emojiHydrate === 'function') window.CCShared.emojiHydrate(wrap);
        } catch (eHyd2) {}

        /* ★ dev329：私聊气泡右键 → 统一消息菜单（底栏只留时间/已读） */
        try {
            if (msg.id) {
                wrap.addEventListener('contextmenu', function (e) {
                    window.CCShared.openMsgCtxMenu(e, msg, {
                        mine: isMine,
                        canRecall: isMine && (Date.now() - (msg.time || Date.now()) < 120000),
                        canReport: !isMine,
                        onRecall: function (m) {
                            try { chrome.runtime.sendMessage({ type: 'recall_message', messageId: m.id }).catch(function(){}); } catch(e2) {}
                        },
                        onReport: function (m) { openReportPanel(m.id, msg.senderName || '', String(msg.senderId), 'dm'); },
                        onQuote: function (m) { _cmSetQuote(_cmQuoteStore[m.id] || { id: m.id, name: msg.senderName || '', text: String(m.origText || m.text || ''), image: !!m.image }); },
                        copyText: String(msg.origText || msg.text || ''),
                        onReaction: function (m, emoji) {
                            _cmSendReaction('dm', m.id, emoji, !!(m.reactions && m.reactions[emoji] && m.reactions[emoji].length));
                        },
                        onMultiSelect: function () { _cmEnterMultiModeDM(); },
                        canDelete: !!msg.id,
                        onDelete: function (m) { _cmLocalDelete([m], 'dm'); }
                    });
                });
            }
        } catch (eCtx) {}

        /* 私聊表情胶囊点击 = toggle */
        try {
            var _dmRow = wrap.querySelector('.cm-rx-row');
            if (_dmRow) {
                _dmRow.addEventListener('click', function (ev) {
                    var b = ev.target && ev.target.closest ? ev.target.closest('.cm-rx') : null;
                    if (!b) return;
                    ev.preventDefault(); ev.stopPropagation();
                    var id = b.getAttribute('data-rx');
                    if (!id) return;
                    _cmSendReaction('dm', msg.id, id, b.classList.contains('cm-rx-mine'));
                });
            }
        } catch (eDmRow) {}
    }

    /* ★ CC 层 v2：清理 ccUid 切换窗口期产生的脏会话——
       1) 键是"我"的会话（自己和自己聊天）：消息按真实对方（msg.to）归位到对应会话后删除
       2) 键是"我的另一个 ID"的会话：并入 ccUid 键会话
       幂等，_addDMMessage 入口与启动时各跑一次。

       ★★★★★ dev301 安全阀：这个函数会【删会话】，一旦把别人的会话误判成
       「我的」，就会把别人的私聊整个删掉、并把消息搬到别的键下
       ⇒ 症状「公共频道消息全变私聊」。
       所以这里【只处理明确是自己 ccUid 的键】，绝不碰其它键：
         · k 必须等于我的 ccUid（不是任何别名/legacy 形式）
         · 且 k !== 我的 legacy 形式
       其它「我」的别名键由 _ccRemapKeyedSessions 负责迁移，不在这里删。 */
    function _ccMergeSelfSessions() {
        if (!currentUser) return;
        try {
            var _myCc = String(_ccState.ccUid || (currentUser && currentUser.ccUid) || '');
            if (!_myCc) return;
            var _dirtyKeys = Object.keys(_dmSessions).filter(function (k) {
                /* ★ 只认「键就是我的 ccUid」这一种情况 —— 别的键一律不碰 */
                return String(k) === _myCc;
            });
            _dirtyKeys.forEach(function (k) {
                var sess = _dmSessions[k];
                (sess.messages || []).forEach(function (m) {
                    /* ★ 2026-12-27 隐私硬闸门：公共消息（无 to）与归属非我的私聊绝不搬进任何私聊会话 */
                    if (!_ccMsgIsDM(m)) return;
                    if ((typeof m.toMe === 'boolean' || typeof m.fromMe === 'boolean') && !_ccDMIsMine(m)) return;
                    var realOther = _ccIsMe(m.senderId) ? m.to : m.senderId;
                    if (!realOther || _ccIsMe(realOther)) return;
                    if (!_dmSessions[realOther]) _dmSessions[realOther] = { messages: [], unread: 0, readUpTo: '' };
                    _dmSessions[realOther].messages.push(m);
                });
                delete _dmSessions[k];
                if (_activeDMUserId && String(_activeDMUserId) === _myCc) _activeDMUserId = null;
            });
            if (_dirtyKeys.length) { _saveDMSessions(); _ccLog('cc-merge', 'self-sessions=' + _dirtyKeys.length); }
        } catch (e) {}
    }

    function _addDMMessage(msg) {
        /* ★★★★★ 2026-12-27 隐私硬闸门：私聊入口只接受「带 to 且归属已证实」的消息。
           · 没有 to = 公共频道消息 → 绝不进私聊（不再出现公共消息反向塞进私聊会话）；
           · 带服务端权威标记 toMe/fromMe 的：必须 toMe===true || fromMe===true，否则是别人的私聊 → 丢弃；
           · 无权威标记的只放行本页刚发出的本地乐观消息（id local_/tmp_ 且 isMine===true）。 */
        if (!_ccMsgIsDM(msg)) return;
        if (typeof msg.toMe === 'boolean' || typeof msg.fromMe === 'boolean') {
            if (!_ccDMIsMine(msg)) return;
        } else if (!(_ccIsLocalOptimistic(msg) && msg.isMine === true)) {
            return;
        }
        if (_cmLocalDeleted(msg)) return;
        // ★ CC 层 v2：otherId 判定用 _ccIsMe（认 ccUid/legacy 双 ID）——
        //   旧逻辑只认 currentUser.id，ccUid 切换窗口期会把"自己"当对方 → 自己和自己聊天的脏会话
        _ccMergeSelfSessions();   // 每次入口先做一次幂等合并（旧 uid 会话 → ccUid 会话）
        /* ★ 归属视角优先用服务端权威 fromMe/toMe，不再靠别名表猜（currentUser 为空也能正确归会话） */
        var _meFlag;
        if (msg.fromMe === true && msg.toMe !== true) _meFlag = true;
        else if (msg.toMe === true && msg.fromMe !== true) _meFlag = false;
        else _meFlag = _ccIsMe(msg.senderId);
        var otherId = _meFlag ? msg.to : msg.senderId;
        otherId = _ccCanon(otherId);   // ★ 2026-11-02：对方旧 uid → ccUid（否则新建会话键又是旧 uid，整列重复）
        if (!otherId || _ccIsMe(otherId)) return;   // 没有对方或对方是自己 → 丢弃（防脏会话）
        // 会话键归一：对方若是"我"的另一个 ID 也丢弃；否则统一用服务器给的 id 作键
        if (!_dmSessions[otherId]) {
            _dmSessions[otherId] = { messages: [], unread: 0, readUpTo: '' };
        }
        var session = _dmSessions[otherId];

        // ★ 2026-09-12：服务端回显 → 与本地乐观消息合并，避免“自己发的消息出现两条”。
        // 原因：本地那条 id 是 local_xxx，回显那条是服务端 id，按 id 去重认不出同一条；
        // 本地消息还会写进共用 chrome.storage，被其它端（kitten4 / 官网）一起渲染 → “所有侧都重影”。
        if (msg.id && String(msg.id).indexOf('local_') !== 0 && currentUser && _meFlag) {
            for (var _mi = 0; _mi < session.messages.length; _mi++) {
                var _lm = session.messages[_mi];
                if (!_lm || String(_lm.id || '').indexOf('local_') !== 0) continue;
                if (!_ccSamePerson(_lm.senderId, msg.senderId)) continue;   // ★ 认双 ID（ccUid↔legacy）
                /* ★ 2026-12-26 文件也要纳入同一条判定：只比 text/image 时，
                   私聊发文件会在会话里留下本地条 + 回显条两份。 */
                var _sameBody = ((_lm.text || '') === (msg.text || '')) && ((_lm.image || '') === (msg.image || ''))
                    && (String((_lm.file && _lm.file.id) || '') === String((msg.file && msg.file.id) || ''));
                if (!_sameBody) continue;
                session.messages[_mi] = Object.assign({}, _lm, msg, { id: msg.id, time: msg.time || _lm.time, _mergedLocal: true });
                _saveDMSessions();
                /* ★★★ 2026-11-13 根治「必须刷新才能看到」：activeDMUserId 是点击时的
                   原始 id，otherId 是 _ccCanon 后的 id ——严格相等永远 false
                   → 消息存进会话但面板不重绘，刷新才看得到。改同人判定。 */
                if (_activeDMUserId === otherId || _ccSamePerson(_activeDMUserId, otherId)) {
                    var _dmc = document.getElementById('cm-dm-messages');
                    if (_dmc) {
                        _dedupMessages(session);
                        _dmc.innerHTML = '';
                        session.messages.forEach(function(mm) { _renderDMMessage(mm, _dmc); });
                        _dmc.scrollTop = _dmc.scrollHeight;
                    }
                }
                return;
            }
        }
        if (msg.id) {
            var exists = session.messages.some(function(m) { return m.id === msg.id; });
            if (exists) return;
        }
        // 按 image url 去重（防乐观更新与 WS 回传重复）
        if (msg.image) {
            var existsImg = session.messages.some(function(m) { return m.image && m.image === msg.image; });
            if (existsImg) return;
        }

        session.messages.push(msg);
        if (session.messages.length > 100) session.messages.splice(0, session.messages.length - 100);
        _saveDMSessions();

        // 如果消息已被标记为已读（服务器端 read=true），不计入未读
        // 这避免了重装插件后历史消息全部变成未读红点
        var isAlreadyRead = msg.read === true;

        if (_activeDMUserId === otherId || _ccSamePerson(_activeDMUserId, otherId)) {
            var dmMessages = document.getElementById('cm-dm-messages');
            if (dmMessages && dmMessages.style.display !== 'none') {
                _renderDMMessage(msg, dmMessages);
                dmMessages.scrollTop = dmMessages.scrollHeight;
            }
            // ★ 2026-09-18：面板开着时收到对方的消息 → 立即算已读并回执（不等到发消息）
            if (!_ccIsMe(msg.senderId) && !(currentUser && String(msg.senderId) === String(currentUser.id))) _markSessionRead(otherId);
        } else if (!isAlreadyRead && !_ccIsMe(msg.senderId)) {
            /* ★★★★★ 2026-12-13【自己发的消息仍弹「自己收到私聊」通知】
               用户截图：刚发出去的消息，立刻收到标题「Test3 · 私聊」的系统通知，
               正文就是自己刚打的那个字。

               根因：上面这个 else-if 只用 _ccIsMe(msg.senderId) 判断归属。
               而服务端 WS 广播时会把 senderId **改写成该连接认识的 legacy uid**
               （codemao-server.js:16142-16147 的身份视角改写），
               当 _ccIsMe 的身份缓存与改写后的形态对不上时，
               自己发的消息被判成「别人发给我的」。

               服务端其实已经给出权威归属（codemao-server.js:16149-16150）：
                 toMe   = 这条消息的收件人就是本连接
                 fromMe = 这条消息的发送人就是本连接
               注释写明「客户端只要看这两个布尔值，不用再猜任何东西」。

               现在优先采信 fromMe：只要服务端说这条是我发的，
               就既不弹通知、也不加未读。老服务端不下发时才回退到 _ccIsMe。 */
            var _dmFromMe = (typeof msg.fromMe === 'boolean')
                ? msg.fromMe
                : _ccIsMe(msg.senderId);
            var _dmToMe = (typeof msg.toMe === 'boolean')
                ? msg.toMe
                : true;   /* 老服务端：进到 DM 处理即视为发给我 */

            if (_dmFromMe || !_dmToMe) {
                /* 自己发的 / 不是发给我的 —— 只入会话，绝不提醒 */
                return;
            }

            session.unread = (session.unread || 0) + 1;
            _updateDMUnreadBadge(otherId, session.unread);
            _updateBadge();

            var senderName = msg.senderName || '某人';
            // ★ 2026-09-21：这个联系人被设为「免打扰」→ 页面气泡和系统通知都不弹（小红点照旧记）
            var _dmMuted = _dmIsMuted(otherId);
            if (!_dmMuted) {
                /* ★ 2026-12-26 私聊通知预览：带文件时也要说清楚，别只显示文字（纯文件时会是空串）。 */
                var preview = msg.image ? '[图片]'
                    : (msg.file ? ('[文件] ' + String(msg.file.name || '') + (msg.text ? ' ' + truncateText(msg.text || '') : ''))
                    : truncateText(msg.text || ''));
                notifyIOS({
                    title: senderName + ' · 私聊',
                    desc: preview,
                    avatar: msg.senderAvatar || '',
                    onClick: function () {
                        try { openDMPanel({ id: otherId, nickname: senderName, avatar: msg.senderAvatar || '' }); } catch (e) {}
                    }
                });
                // ★ 2026-09-21：页面侧不再自己发系统通知——background 的 _maybeNotifyDM 已经在发，
                //   两边标题还不一样（私信 vs 私聊）导致去重失效 → 同一条私聊弹两个通知。
                //   这里只负责页面内的气泡，系统通知统一由 background 判断焦点后发。
            }
        }
    }

    function _updateDMUnreadBadge(userId, count) {
        var items = document.querySelectorAll('.cm-online-item');
        items.forEach(function(item) {
            if (item.getAttribute('data-uid') === userId) {
                var badge = item.querySelector('.cm-dm-badge');
                if (count > 0) {
                    if (!badge) {
                        badge = document.createElement('span');
                        badge.className = 'cm-dm-badge';
                        item.querySelector('.cm-online-name').after(badge);
                    }
                    badge.textContent = count > 99 ? '99+' : count;
                } else {
                    if (badge) badge.remove();
                }
            }
        });
    }

    function _markAllDMAsRead(fromUserId) {
        var _mak = _dmFindKey(fromUserId);
        if (!_dmSessions[_mak]) return;
        var session = _dmSessions[_mak];
        var lastId = '';
        session.messages.forEach(function(m) {
            if (String(m.senderId) !== String(fromUserId)) {
                m.readReceipt = true;
                m.read = true;
                lastId = m.id || '';
            }
        });
        session.readUpTo = lastId;
        _saveDMSessions();
        // 更新UI
        var foots = document.querySelectorAll('.cm-msg-foot .cm-read-unread');
        foots.forEach(function(el) { el.textContent = '已读'; el.classList.remove('cm-read-unread'); });
    }

    // ===== 处罚（禁言/封禁）状态横幅 =====
    var _cmMutedUntil = 0, _cmMuteTimer = null, _cmMuteReason = '', _cmMuteType = 'mute';
    function _cmCheckPunishment() {
        if (!currentUser || !currentUser.id) return;
        try {
            fetch(CC_API + '/codemao/my-punishment?userId=' + encodeURIComponent(currentUser.id), { credentials: 'include' })
                .then(function(r) { return r.json(); })
                .then(function(d) { if (d && d.punishment) _cmSetMuted(d.punishment.until, d.punishment.reason, d.punishment.type); })
                .catch(function() {});
        } catch(e) {}
    }
    function _cmSetMuted(until, reason, ptype) {
        _cmMutedUntil = Number(until) || 0;
        _cmMuteReason = reason || '';
        _cmMuteType = ptype || 'mute';
        var inp = document.getElementById('cm-chat-input');
        showToast((ptype === 'ban' ? '你的账号已被封禁' : '你已被禁言') + (reason ? '，理由：' + reason : ''));
        if (!inp) return;
        var old = document.getElementById('cm-mute-banner');
        if (old) old.remove();
        var ban = document.createElement('div');
        ban.id = 'cm-mute-banner';
        ban.style.cssText = 'margin:0 10px 6px;padding:7px 12px;border-radius:8px;background:rgba(248,113,113,0.12);border:1px solid rgba(248,113,113,0.35);color:#f87171;font-size:11.52px;line-height:1.5;';
        inp.parentNode.parentNode.insertBefore(ban, inp.parentNode);
        function _tick() {
            var b = document.getElementById('cm-mute-banner');
            if (!b) { if (_cmMuteTimer) { clearInterval(_cmMuteTimer); _cmMuteTimer = null; } return; }
            var now = Date.now();
            var left = _cmMutedUntil === 0 ? -1 : (_cmMutedUntil - now);
            if (left !== -1 && left <= 0) {
                b.remove();
                var i2 = document.getElementById('cm-chat-input');
                if (i2) { i2.disabled = false; i2.placeholder = '按Enter发送消息...'; }
                if (_cmMuteTimer) { clearInterval(_cmMuteTimer); _cmMuteTimer = null; }
                showToast('禁言已解除，可以继续发言了');
                return;
            }
            var leftTxt = '永久';
            if (left !== -1) {
                var sec = Math.ceil(left / 1000);
                var h = Math.floor(sec / 3600), mn = Math.floor((sec % 3600) / 60), sc = sec % 60;
                leftTxt = (h > 0 ? h + ':' : '') + (mn < 10 ? '0' : '') + mn + ':' + (sc < 10 ? '0' : '') + sc;
            }
            b.innerHTML = (ptype === 'ban' ? '账号已封禁' : '你已被禁言') + '，剩余 ' + leftTxt + (reason ? '，理由：' + escHtml(reason) : '') + (_cmMutedUntil === 0 ? '' : '（解禁 ' + new Date(_cmMutedUntil).toLocaleTimeString('zh-CN', { hour12: false }) + '）');
            var i3 = document.getElementById('cm-chat-input');
            if (i3 && !i3.disabled) { i3.disabled = true; i3.placeholder = (ptype === 'ban' ? '账号已被封禁，无法发送消息' : '禁言中，无法发送消息'); }
        }
        _tick();
        if (_cmMuteTimer) clearInterval(_cmMuteTimer);
        _cmMuteTimer = setInterval(_tick, 1000);
    }

    // ===== WebSocket消息处理 =====
    var _ccSoundedIds = {};
    /* 响铃防重：tabs 转发 + 总线直达双路径，同一条消息只响一次 */
    var _ccRungIds = {};
    var _ccRungOrder = [];
    function _ccRungOnce(id) {
        if (!id) return true;
        id = String(id);
        if (_ccRungIds[id]) return false;
        _ccRungIds[id] = 1;
        _ccRungOrder.push(id);
        if (_ccRungOrder.length > 600) { _ccRungOrder.splice(0, 300).forEach(function (d) { delete _ccRungIds[d]; }); }
        return true;
    }
    /* ══════ 消息身份闸门 ══════
       同一条逻辑消息只放行一次，与投递路径无关。
       key 优先用服务端 id；无 id（乐观消息/旧数据）时用 发送者+时间+正文 指纹。 */
    var _ccMsgSeen = {};
    var _ccMsgSeenOrder = [];
    function _ccMsgKey(m) {
        if (!m) return '';
        var id = m.id != null ? String(m.id) : '';
        if (id && id.indexOf('local_') !== 0 && id.indexOf('tmp_') !== 0) return 'id:' + id;
        var body = String(m.text || m.image || m.origText || '').slice(0, 80);
        return 'fp:' + String(m.senderId || '') + '|' + String(m.time || '') + '|' + body;
    }
    function _ccMsgSeenOnce(m) {
        var k = _ccMsgKey(m);
        if (!k || k === 'fp:||') return true;          /* 拿不到身份就不拦，避免误吞 */
        if (_ccMsgSeen[k]) return false;
        _ccMsgSeen[k] = 1;
        _ccMsgSeenOrder.push(k);
        /* 上限保护：只留最近 1200 条身份 */
        if (_ccMsgSeenOrder.length > 1200) {
            _ccMsgSeenOrder.splice(0, 600).forEach(function (x) { delete _ccMsgSeen[x]; });
        }
        return true;
    }

    function handleWSMessage(msg, _silent) {
        /* ★ 2026-12-29 本机删除：服务端确认的 clientMessageId→真实 id 只写本机墓碑 */
        if (msg && msg.type === 'message_ack') {
            try { if (window.CCShared && window.CCShared.localDeleteBind) window.CCShared.localDeleteBind(msg.clientMessageId, msg.messageId); } catch (eAck) {}
            return;
        }
        /* ★ 服务端限流拒绝（send_rejected）→ 输入框上方跑马灯倒计时。
           这是权威来源：绕过前端限流的请求也会被服务端拦，这里收到即反馈。 */
        try {
            if (msg && msg.type === 'send_rejected') {
                /* ★ 2026-12-26 文件附件被拒：与限流分开处理。
                   code 以 file_ 开头时不是「发太快」，而是附件本身不可用
                   （文件不存在/已过期/无权/已用过/字段不完整）。
                   这时不该走冷却倒计时，而要明确告知原因 ——
                   否则用户看到的是「发送太频繁」，完全误导。
                   乐观气泡里若有该文件卡片，一并移除，别让人以为发出去了。 */
                var _fcode = String((msg && msg.code) || '');
                if (_fcode.indexOf('file_') === 0) {
                    try { showToast(String(msg.msg || '文件发送失败')); } catch (eT) {}
                    try {
                        /* 移除尚未确认的附件气泡（按 data-file-id / data-pending 标记查找）。
                           乐观气泡由 sendMessage 侧创建，这里只做清理，不新建 DOM。 */
                        var _pend = document.querySelectorAll('#cm-chat-messages [data-pending-file="1"]');
                        for (var _pi = 0; _pi < _pend.length; _pi++) {
                            var _pe = _pend[_pi];
                            var _row = _pe.closest ? _pe.closest('.cm-msg') : null;
                            if (_row && _row.parentNode) _row.parentNode.removeChild(_row);
                            else if (_pe.parentNode) _pe.parentNode.removeChild(_pe);
                        }
                    } catch (eD) {}
                } else if (_fcode === 'forward_too_many' || _fcode === 'forward_invalid' ||
                           _fcode === 'forward_source_recalled' || _fcode === 'message_forbidden' ||
                           _fcode === 'message_not_found') {
                    /* ★ 2026-12-27 合并转发被服务端拒绝（超 20 条 / 原消息无权或已撤回）：
                       不能当成「发太快」去转冷却圈，那会误导用户。直接给出人话原因。 */
                    try { showToast(String(msg.msg || '转发失败')); } catch (eTF) {}
                } else {
                    _cmStartCooldown(Number(msg.retryAfter) > 0 ? msg.retryAfter * 1000 : 2000);
                }
            }
        } catch (eSR) {}
        /* ★★★ 2026-11-16 面板自己的 HTTP 兜底同步：不依赖 WS→面板这一跳。
           通知能弹但面板不刷新 = 这一跳断了；即使如此，面板最迟 25s 自己拉齐。 */
        var _silentMode = !!_silent;
        /* ★ 重复投递闸门：tabs 广播 / storage 总线 / HTTP 兜底轮询
           都可能把同一条 new_message 送进来，这里统一只放行一次。 */
        try {
            if (msg && msg.type === 'new_message' && msg.message) {
                if (!_ccMsgSeenOnce(msg.message)) return;
            }
        } catch (eDedup) {}
        /* 2026-11-17 bus+tabs dual path: ring only once per message id */
        try {
            if (msg && msg.type === 'new_message' && msg.message && msg.message.id) {
                if (_ccSoundedIds[msg.message.id]) _silentMode = true;
                else _ccSoundedIds[msg.message.id] = 1;
            }
        } catch (e) {}
        if (msg && msg.replay) _silentMode = true;   /* ★ 断线补发：静默补齐，不重复响铃/通知 */
        /* ★ 2026-12-26 表情互动下行：全量覆盖 reactions 后重绘该消息的表情行。
           服务端只广播给对该消息可见的人，前端不做额外权限判断。 */
        if (msg.type === 'msg_reaction_update') {
            try { _cmApplyReactions(msg.scope || 'chat', msg.messageId, msg.reactions || {}); } catch (eRxU) {}
            return;
        }
        /* 表情操作被拒：给出人话原因（越权/非法表情/太频繁），不静默 */
        if (msg.type === 'reaction_rejected') {
            try {
                var _rMap = {
                    unauthorized: '登录已失效，请重新登录',
                    message_not_found: '这条消息已经不在了',
                    message_forbidden: '无权对这条消息添加表情',
                    emoji_invalid: '表情不存在',
                    too_many_kinds: '这条消息的表情种类已达上限',
                    too_many_people: '这个表情参与的人太多了',
                    rate_limited: '操作太频繁，请稍后再试'
                };
                showToast(_rMap[String(msg.code || '')] || String(msg.msg || '表情操作失败'));
                /* ★ 乐观更新失败 → 回滚到服务端之前的本地快照，不能让界面停在假状态。
                   带 messageId 就只回滚那一条；没带就全部回滚。 */
                try {
                    var _rbId = msg.messageId ? String(msg.messageId) : '';
                    for (var _rk in _cmRxPending) {
                        if (!Object.prototype.hasOwnProperty.call(_cmRxPending, _rk)) continue;
                        if (_rbId && _rk.indexOf(_rbId + '|') !== 0) continue;
                        var _sp = _rk.split('|');
                        _cmApplyReactions(msg.scope || 'chat', _sp[0], _cmRxPending[_rk]);
                        delete _cmRxPending[_rk];
                    }
                } catch (eRb) {}
            } catch (eRj) {}
            return;
        }
        /* 批量删除的回执：只回给发起者，从我的视图里移除，失败的给出提示。
           注意语义是「删除」不是「撤回」——别人那边照旧看得到。 */
        if (msg.type === 'delete_rejected') {
            try {
                var _delErr = {
                    unauthorized: '登录已失效，请重新登录',
                    bad_scope: '不支持的删除范围',
                    empty: '没有选中可删除的消息',
                    too_many: '单次最多删除 100 条',
                    rate_limited: '操作太频繁，请稍后再试',
                    message_not_found: '找不到该消息',
                    message_forbidden: '无权删除这条消息',
                    save_failed: '删除失败，请稍后重试'
                };
                showToast(_delErr[String(msg.code || '')] || String(msg.msg || '删除失败，请稍后重试'));
            } catch (eDelRej) {}
            return;
        }
        if (msg.type === 'message_deleted') {
            try { _cmApplyDeleted(msg.scope || 'chat', msg.messageIds || [], msg.failed || []); } catch (eDel) {}
            return;
        }
        if (msg.type === 'workcard_update' && msg.msgId) {
            // 作品卡片补发：找到对应消息气泡插入卡片
            try {
                var mid = String(msg.msgId).replace(/"/g, '');
                var el = document.querySelector('[data-mid="' + mid + '"]');
                if (el && msg.card) {
                    var bubble = el.querySelector('.cm-msg-bubble');
                    if (bubble && !bubble.querySelector('a[href*="/work/"]')) {
                        bubble.insertAdjacentHTML('beforeend', _cmWorkCardHtml(msg.card));
                    }
                }
            } catch(e) {}
            return;
        }
        if (msg.type === 'msg_moderated') {
            showToast('消息包含敏感词，已自动处理为 ***');
            return;
        }
        if (msg.type === 'punish_blocked') {
            try {
                var _lEls = document.querySelectorAll('[data-mid^="local_"]');
                if (_lEls.length) _lEls[_lEls.length - 1].remove();
            } catch(e) {}
            _cmSetMuted(msg.until, msg.reason, msg.ptype);
            return;
        }
        if (msg.type === 'new_message') {
            var m = msg.message;
            /* ★★★★★ dev302【修一个致命的读错对象的 bug】
               服务端把权威归属标记放在【消息体】上：
                 { type:'new_message', message:{ ..., toMe:bool, fromMe:bool } }
               而旧代码读的是【信封】：
                 var isSender   = (msg.fromMe === true) || ...
                 var isRecipient = (msg.toMe   === true) || ...
               ⇒ msg.toMe / msg.fromMe 永远是 undefined
               ⇒ 每次都退回「猜身份」(_ccIsMe(m.to))
               ⇒ 别名表一有历史脏数据就判错 ⇒ 公共消息全进私聊。

               现在正确地从消息体读，并保留信封兼容。 */
            var _fMe = (m && typeof m.fromMe === 'boolean') ? m.fromMe : (msg.fromMe === true);
            var _tMe = (m && typeof m.toMe === 'boolean') ? m.toMe : (msg.toMe === true);
            if (_cmLocalDeleted(m)) return;
            /* ★★★★★ 2026-12-27 隐私硬边界：带 to 的消息一律走私聊分支，不再要求 currentUser 存在。
               归属只认服务端权威标记（消息体 toMe/fromMe，兼容信封）；两者皆非 true 的别人的私聊直接丢弃。 */
            if (_ccMsgIsDM(m)) {
                if (_ccDMIsMine(m) || _fMe || _tMe) {
                    if (_tMe && !_fMe && !_silentMode && _ccRungOnce(m.id)) _ccNotifySound();
                    _addDMMessage(m);
                }
                return;
            }
            if (m && m.senderId && !_fMe && !_ccIsMe(m.senderId) && !_silentMode && _ccRungOnce(m.id)) _ccNotifySound();
            addMessage(m);
        }
        if (msg.type === 'message_recalled') {
            _handleRecall(msg);
        }
        if (msg.type === 'message_deleted') {
            _handleMsgDeleted(msg);
        }
        if (msg.type === 'read_receipt' && currentUser) {
            // 对方读了我们的消息
            if (msg.from && msg.from !== currentUser.id) {
                _markAllDMAsRead(msg.from);
            }
        }
        if (msg.type === 'online_users') {
            var validUsers = (msg.users || []).filter(function(u) { return u.nickname && u.nickname !== '?' && u.id; });
            // ★ CC 层：缓存所有人的 pickcat 等级（气泡 Lv 芯片数据源）
            try { (msg.users || []).forEach(function(u) { if (u.pc && u.pc.level != null) _pcLevelSet(u.id, u.pc.level); }); } catch(e) {}
            checkNewOnlineUsers(validUsers);
            updateOnlineUI(msg, undefined, 'ws');
        }
    }

    function _handleRecall(msg) {
        var mid = msg.messageId;
        if (!mid) return;
        // 公共消息
        var c = document.getElementById('cm-chat-messages');
        if (c) {
            var el = c.querySelector('[data-mid="'+mid.replace(/"/g,'')+'"]');
            if (el && !el.classList.contains('cm-msg-recalled')) {
                var rd = document.createElement('div');
                rd.className = 'cm-msg-recalled';
                rd.setAttribute('data-mid', mid);
                rd.innerHTML = '<div class="cm-recalled-text">消息已撤回</div>';
                el.replaceWith(rd);
            }
        }
        // DM消息
        Object.keys(_dmSessions).forEach(function(uid) {
            var session = _dmSessions[uid];
            for (var i = 0; i < session.messages.length; i++) {
                if (session.messages[i].id === mid) {
                    session.messages[i].recalled = true;
                    session.messages[i].recalledAt = msg.recalledAt || Date.now();
                    _saveDMSessions();
                    // 如果当前打开该DM面板，刷新
                    if (_activeDMUserId === uid) {
                        var dmMessages = document.getElementById('cm-dm-messages');
                        if (dmMessages) {
                            var el = dmMessages.querySelector('[data-mid="'+mid.replace(/"/g,'')+'"]');
                            if (el && !el.classList.contains('cm-msg-recalled')) {
                                var rd = document.createElement('div');
                                rd.className = 'cm-msg-recalled';
                                rd.setAttribute('data-mid', mid);
                                rd.innerHTML = '<div class="cm-recalled-text">消息已撤回</div>';
                                el.replaceWith(rd);
                            }
                        }
                    }
                    return;
                }
            }
        });
    }

    // ===== 在线状态（单一数据源：仅由 WebSocket 推送的 online_users 决定）=====
    // 之前 WS 实时推送 + 10s HTTP 轮询双源竞态，导致离线/在线狂闪；现统一以 WS 为准，去除宽限期。
    var _onlineIds = {};                 // 当前在线用户 id(String) 集合（唯一权威来源）
    var _notifiedOnline = {};            // id -> 本轮在线是否已弹过"上线"通知
    var _onlineRenderTimer = null;       // UI 防抖定时器
    var _lastRenderedOnlineKey = '';     // 上次渲染的在线用户 id 集合指纹（避免重复渲染闪烁）
    function _handleMsgDeleted(msg) {
        var mid = msg.messageId;
        if (!mid) return;
        var c = document.getElementById('cm-chat-messages');
        if (c) {
            var el = c.querySelector('[data-mid="'+mid.replace(/"/g,'')+'"]');
            if (el && !el.classList.contains('cm-msg-recalled')) {
                var rd = document.createElement('div');
                rd.className = 'cm-msg-recalled';
                rd.setAttribute('data-mid', mid);
                rd.innerHTML = '<div class="cm-recalled-text">消息已被管理员删除</div>';
                el.replaceWith(rd);
            }
        }
        Object.keys(_dmSessions).forEach(function(uid) {
            var session = _dmSessions[uid];
            for (var i = 0; i < session.messages.length; i++) {
                if (session.messages[i].id === mid) {
                    session.messages[i].deleted = true;
                    _saveDMSessions();
                    if (_activeDMUserId === uid) {
                        var dmMessages = document.getElementById('cm-dm-messages');
                        if (dmMessages) {
                            var el2 = dmMessages.querySelector('[data-mid="'+mid.replace(/"/g,'')+'"]');
                            if (el2 && !el2.classList.contains('cm-msg-recalled')) {
                                var rd2 = document.createElement('div');
                                rd2.className = 'cm-msg-recalled';
                                rd2.setAttribute('data-mid', mid);
                                rd2.innerHTML = '<div class="cm-recalled-text">消息已被管理员删除</div>';
                                el2.replaceWith(rd2);
                            }
                        }
                    }
                    return;
                }
            }
        });
    }

    function openReportPanel(messageId, senderName, senderId, channel) {
        if (!messageId) return;
        var old = document.getElementById('cm-report-overlay');
        if (old) old.remove();
        var ov = document.createElement('div');
        ov.id = 'cm-report-overlay';
        var reasons = [
            ['ad', '广告 / 推广'],
            ['harass', '骚扰 / 骚扰信息'],
            ['abuse', '人身攻击 / 辱骂'],
            ['fake', '虚假 / 诈骗信息'],
            ['other', '其他']
        ];
        var radios = reasons.map(function(r) {
            return '<label class="cm-rpt-opt"><input type="radio" name="cm-rpt-reason" value="'+r[0]+'"><span>'+r[1]+'</span></label>';
        }).join('');
        ov.innerHTML =
            '<div class="cm-rpt-box">' +
            '<div class="cm-rpt-title">举报消息</div>' +
            '<div class="cm-rpt-sub">'+escHtml(senderName || '用户')+' 的这条消息：</div>' +
            '<div class="cm-rpt-reasons">'+radios+'</div>' +
            '<textarea class="cm-rpt-note" placeholder="补充说明（可选）" maxlength="300"></textarea>' +
            '<div class="cm-rpt-actions">' +
            '<button class="cm-rpt-cancel">取消</button>' +
            '<button class="cm-rpt-submit">提交举报</button>' +
            '</div></div>';
        document.body.appendChild(ov);
        ov.addEventListener('click', function(e) { if (e.target === ov) ov.remove(); });
        ov.querySelector('.cm-rpt-cancel').onclick = function() { ov.remove(); };
        ov.querySelector('.cm-rpt-submit').onclick = function() {
            var sel = ov.querySelector('input[name="cm-rpt-reason"]:checked');
            var reason = sel ? sel.value : 'other';
            var note = ov.querySelector('.cm-rpt-note').value.trim();
            var btn = ov.querySelector('.cm-rpt-submit');
            btn.disabled = true; btn.textContent = '提交中...';
            try {
                chrome.runtime.sendMessage({ type: 'report_message', messageId: messageId, channel: channel || 'chat', reason: reason, note: note }, function(resp) {
                    ov.remove();
                    if (resp && resp.success) {
                        showToast('已提交举报，我们会尽快核实处理');
                        var btns = document.querySelectorAll('.cm-report-btn[data-mid="'+messageId.replace(/"/g,'')+'"]');
                        btns.forEach(function(b) { b.textContent = '已举报'; b.style.pointerEvents = 'none'; b.style.opacity = '0.5'; });
                    } else if (resp && resp.already) {
                        showToast('你已举报过这条消息');
                        var btns2 = document.querySelectorAll('.cm-report-btn[data-mid="'+messageId.replace(/"/g,'')+'"]');
                        btns2.forEach(function(b) { b.textContent = '已举报'; b.style.pointerEvents = 'none'; b.style.opacity = '0.5'; });
                    } else {
                        showToast('举报失败：' + ((resp && resp.error) || '请稍后再试'));
                    }
                });
            } catch(e) {
                ov.remove();
                showToast('举报失败：扩展异常');
            }
        };
    }
    window.openReportPanel = openReportPanel;

    /* ★ dev329：底栏举报按钮已移入右键菜单（openMsgCtxMenu → openReportPanel），
       原「.cm-report-btn 全局点击委托」随之退役 —— 新气泡不再渲染该按钮。 */

        /* ★ 2026-11-05 重写（用户实拍「一直弹出 xxx在线 的 toast，还会显示我自己在线」）
           ① key 一律 _ccCanon 归一：在线名单有 WS 推送与 get_online 轮询两个数据源，
              以前两边 id 写法不一致（编程猫 uid vs ccUid）⇒ 同一个人被反复判成「新上线」；
           ② 「是不是我」改用 _ccIsMe（认 ccUid / 旧 uid / pickcat uuid 全部 ID）；
           ③ 三层冷却：首屏/重连静默 6s、每人 10 分钟、全局 15 秒。 */
        var _ONLINE_QUIET_MS = 6000;
        var _ONLINE_PER_USER_MS = 600000;
        var _ONLINE_GLOBAL_MS = 15000;
        var _onlineLastAt = {};
        var _onlineGlobalLastAt = 0;
        window._ccOnlineQuietUntil = Date.now() + _ONLINE_QUIET_MS;
        function checkNewOnlineUsers(users) {
        var nowIds = {};
        // ★ 2026-10-30：与在线栏同一口径 —— 「不在社区」不算在场，
        //   否则这人会被「全部用户」排进在线堆、还会被误弹「XX 上线了」
        users.forEach(function(u) { if (u && u.id && _ccIsPresent(u.status)) nowIds[_ccCanon(u.id)] = true; });
        var _now = Date.now();
        var _quiet = _now < (window._ccOnlineQuietUntil || 0);
        users.forEach(function(u) {
            var id = _ccCanon(u.id);
            if (!nowIds[id]) return;                 // 不在场：不弹上线通知
            if (_onlineIds[id]) return;              // 之前已在线则跳过（不重复弹）
            if (_ccIsMe(u.id)) return;               // ★ 是我自己：绝不弹（认全部 ID）
            if (_quiet) return;                      // 首屏/重连的全量同步不弹
            if (_notifiedOnline[id]) return;
            if (_onlineLastAt[id] && _now - _onlineLastAt[id] < _ONLINE_PER_USER_MS) return;
            if (_onlineGlobalLastAt && _now - _onlineGlobalLastAt < _ONLINE_GLOBAL_MS) return;
            _notifiedOnline[id] = true;
            _onlineLastAt[id] = _now;
            _onlineGlobalLastAt = _now;
            showBubble((u.nickname || '有人') + ' 上线了');
        });
        _onlineIds = nowIds; // 以本次 WS 推送为准整体覆盖，不叠加、不残留过期 id
        // 已离线者重置通知标记，下次真上线可再弹（不会因 WS 断流重复弹）
        Object.keys(_notifiedOnline).forEach(function(id) {
            if (!_onlineIds[id]) _notifiedOnline[id] = false;
        });
    }

    // 同一时刻只允许一条普通 toast，避免互相叠在同一位置
    function _clearBubbles() {
        var olds = document.querySelectorAll('.cm-bubble');
        for (var i = 0; i < olds.length; i++) olds[i].remove();
    }
    function showBubble(text) {
        _clearBubbles();
        var b = document.createElement('div');
        b.className = 'cm-bubble';
        b.textContent = text;
        document.body.appendChild(b);
        setTimeout(function(){ if(b.parentNode) b.parentNode.removeChild(b); }, 3000);
    }

    function showToast(text) {
        _clearBubbles();
        var t = document.createElement('div');
        t.className = 'cm-bubble';
        t.textContent = text;
        t.style.whiteSpace = 'normal';
        t.style.maxWidth = '80vw';
        document.body.appendChild(t);
        setTimeout(function(){ if(t.parentNode) t.parentNode.removeChild(t); }, 3000);
    }
    // 暴露到全局（供 onclick / 跨作用域调用）
    window.showToast = showToast;

    /* ============================================================
       iOS 27 风格通知栈（消息类通知专用）
       - 单例容器 + 卡片堆叠：最新在顶，旧的向下沉、缩小、压暗
       - 入场用 linear() 采样还原 iOS 弹簧曲线（约 2.4% 过冲）
       - hover 整栈展开并暂停倒计时；点击执行 action；自动收起
       ============================================================ */
    var _iosnStack = null;
    var _iosnItems = [];          // { el, timer }
    var _iosnHover = false;       // 指针停在任一卡片上（容器 pointer-events:none，:hover 不可靠）
    var _iosnIcon = 'url("data:image/svg+xml;utf8,<svg xmlns=\'http://www.w3.org/2000/svg\' viewBox=\'0 0 38 38\'><rect width=\'38\' height=\'38\' rx=\'12.5\' fill=\'%23101b22\'/><path d=\'M30 13.5c0-3.6-3.6-6.5-8-6.5-3.1 0-5.9 1.3-7.4 3.4-.6.9-.9 1.9-.9 3.1 0 1.5.6 2.7 1.5 3.9.4.5.6 1 .6 1.6 0 .8-.6 1.5-1.4 1.9l-1.9.9c-.6.3-.9.9-.7 1.5.2.7.9 1 1.6.9l2.3-.2c.5 0 1 .2 1.3.6 1.3 1.4 3.3 2.2 5.5 2.2 4.4 0 8-2.9 8-6.5v-2.3z\' fill=\'%232dd4bf\'/><path d=\'M11 22c-1.4 1-2.3 2.2-2.3 3.6 0 2.7 3.7 4.8 8.3 4.8.8 0 1.6-.1 2.3-.2l2.6 1.5c.5.3 1.1.2 1.4-.2.2-.3.2-.7 0-1l-1.2-2.2c2.9-1.1 4.9-3 4.9-5.3\' fill=\'none\' stroke=\'%232dd4bf\' stroke-width=\'1.6\' stroke-linecap=\'round\'/></svg>")';

    function _iosnEnsureStack() {
        if (_iosnStack && document.body.contains(_iosnStack)) return _iosnStack;
        var s = document.createElement('div');
        s.className = 'cm-iosn-stack';
        s.id = 'cm-iosn-stack';
        document.body.appendChild(s);
        _iosnStack = s;
        return s;
    }

    /* 重排：把最新卡片放到顶上，其余依次下沉缩小 */
    function _iosnLayout() {
        var n = _iosnItems.length;
        _iosnItems.forEach(function (it, idx) {
            var rank = n - 1 - idx;           // 0 = 最新（置顶）
            var expanded = _iosnHover;
            var y, sc, br;
            if (expanded) { y = rank * 6; sc = 1 - rank * .012; br = 1 - rank * .1; }
            else { y = rank * 8; sc = 1 - rank * .035; br = 1 - rank * .18; }
            if (rank > 2) { it.el.style.display = 'none'; return; }
            it.el.style.display = '';
            it.el.style.setProperty('--cm-iosn-y', y + 'px');
            it.el.style.setProperty('--cm-iosn-s', Math.max(sc, .82).toFixed(3));
            it.el.style.setProperty('--cm-iosn-b', Math.max(br, .55).toFixed(3));
            it.el.style.pointerEvents = rank === 0 || expanded ? 'auto' : 'none';
        });
        // 容器高度撑到最底一张，保证不挡页面其它区域
        var top = _iosnItems[_iosnItems.length - 1];
        if (top && top.el.offsetHeight) {
            var extra = (_iosnItems.length - 1) * (_iosnHover ? 6 : 8);
            _iosnStack.style.height = (top.el.offsetHeight + extra) + 'px';
        }
    }

    function _iosnRemove(it) {
        var i = _iosnItems.indexOf(it);
        if (i < 0) return;
        _iosnItems.splice(i, 1);
        it.el.classList.add('cm-iosn-out');
        var el = it.el;
        setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 420);
        if (it.timer) clearTimeout(it.timer);
        _iosnLayout();
        if (!_iosnItems.length && _iosnStack && _iosnStack.parentNode) {
            _iosnStack.style.height = '';
        }
    }

    function _iosnClock() {
        var d = new Date();
        var h = d.getHours(), m = d.getMinutes();
        var ap = h < 12 ? 'AM' : 'PM';
        var hh = h % 12; if (hh === 0) hh = 12;
        return hh + ':' + (m < 10 ? '0' : '') + m + ' ' + ap;
    }

    /**
     * 弹一条 iOS 风格通知
     * opts: { title, desc, avatar, duration, onClick, hold }
     */
    function showIosNotify(opts) {
        opts = opts || {};
        _clearBubbles();   // 与旧气泡同在顶部居中，避免叠在一起
        var stack = _iosnEnsureStack();
        var esc = function (s) { return window.CCShared.escHtml(String(s == null ? '' : s)); };

        var card = document.createElement('div');
        card.className = 'cm-iosn cm-iosn-pre';
        card.setAttribute('role', 'status');
        var dur = Math.max(1800, Math.min(Number(opts.duration) || 2600, 6000));
        card.style.setProperty('--cm-iosn-dur', dur + 'ms');
        var av = opts.avatar
            ? ('<img class="cm-iosn-icon" src="' + esc(opts.avatar) + '" alt="">')
            : ('<span class="cm-iosn-icon" style="background-image:' + _iosnIcon.replace(/"/g, '&quot;') + '"></span>');
        card.innerHTML =
            av +
            '<div class="cm-iosn-frame">' +
            '<div class="cm-iosn-texts">' +
            '<div class="cm-iosn-title">' + esc(opts.title || 'CodeChat') + '</div>' +
            '<div class="cm-iosn-desc">' + esc(opts.desc || '') + '</div>' +
            '</div>' +
            '<div class="cm-iosn-side"><div class="cm-iosn-time">' + _iosnClock() + '</div></div>' +
            '<button class="cm-iosn-x" type="button" aria-label="关闭通知" tabindex="-1">' +
            '<svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>' +
            '</button>' +
            '</div>';
        stack.appendChild(card);

        var it = { el: card, timer: null };
        _iosnItems.push(it);
        // 超过 3 条：最旧的先退场，保持堆叠不失控
        while (_iosnItems.length > 3) _iosnRemove(_iosnItems[0]);

        // 下一帧解除 pre 态 → 触发弹簧入场
        requestAnimationFrame(function () {
            requestAnimationFrame(function () {
                card.classList.remove('cm-iosn-pre');
                card.classList.add('cm-iosn-in');
                _iosnLayout();
            });
        });

        card.addEventListener('click', function () {
            _iosnRemove(it);
            if (typeof opts.onClick === 'function') { try { opts.onClick(); } catch (e) {} }
        });
        // 关闭按钮：只收起，不触发跳转（阻止冒泡到卡片 click）
        var xBtn = card.querySelector('.cm-iosn-x');
        if (xBtn) xBtn.addEventListener('click', function (e) {
            e.stopPropagation();
            _iosnRemove(it);
        });

        it.timer = setTimeout(function () { _iosnRemove(it); }, dur);

        // 指针停在卡片上：展开整栈 + 暂停所有倒计时；移开后重新计时
        card.addEventListener('mouseenter', function () {
            _iosnHover = true;
            stack.classList.add('cm-iosn-hov');
            _iosnItems.forEach(function (o) { if (o.timer) clearTimeout(o.timer); });
            _iosnLayout();
        });
        card.addEventListener('mouseleave', function () {
            _iosnHover = false;
            stack.classList.remove('cm-iosn-hov');
            _iosnItems.forEach(function (o) {
                if (o.timer) clearTimeout(o.timer);
                o.timer = setTimeout(function () { _iosnRemove(o); }, dur);
            });
            _iosnLayout();
        });
        return it;
    }

    /* 消息类通知统一入口：私聊 / @我 / 回复 / 点赞 / 点评 / 举报 / 协作申请… */
    function notifyIOS(o) {
        try { return showIosNotify(o); }
        catch (e) { showBubble((o.title || '') + (o.desc ? '：' + o.desc : '')); }
    }


    // ===== 消息中心 / 通知轮询（审批结果、新申请等）=====
    var _notifSeen = {};      // 已处理过的通知 id（内存+持久化，刷新不重复弹）
    var _notifLastAt = 0;     // 已弹过 toast 的最大 createdAt（持久化，刷新不重复弹）
    var _notifUnread = 0;
    var _notifTimer = null;
    function _notifStoreKey() { return 'cm_notif_' + (currentUser ? String(currentUser.id) : 'anon'); }
    function _loadNotifState() {
        if (!currentUser) return;
        try { chrome.storage.local.get(_notifStoreKey(), function(r) {
            var d = r && r[_notifStoreKey()];
            if (d) { _notifSeen = d.seen || {}; _notifLastAt = d.lastAt || 0; }
        }); } catch(e) {}
    }
    function _saveNotifState() {
        if (!currentUser) return;
        try { var o = {}; o[_notifStoreKey()] = { seen: _notifSeen, lastAt: _notifLastAt }; chrome.storage.local.set(o); } catch(e) {}
    }

    function _notifBell() { return document.getElementById('cm-notif-bell'); }
    function _notifBadge() { return document.getElementById('cm-notif-badge'); }
    function _notifPanel() { return document.getElementById('cm-notif-panel'); }

    function _updateNotifBadge() {
        var bell = _notifBell(), badge = _notifBadge();
        var _rbtn = document.getElementById('cm-reports-btn');
        if (_rbtn) _rbtn.style.display = currentUser ? 'inline-block' : 'none';
        if (!bell) return;
        if (!currentUser) { bell.style.display = 'none'; return; }
        bell.style.display = 'inline-block';
        if (_notifUnread > 0) {
            badge.style.display = 'block';
            badge.textContent = _notifUnread > 99 ? '99+' : _notifUnread;
        } else {
            badge.style.display = 'none';
        }
    }

    // ★ 2026-09-13 状态诊断日志查看器：实时刷新（1.5s），可复制 / 导出 txt / 清空
    var _diagTimer = null;
    var _diagLastText = '';
    function _diagPad(n, w) { var s = String(n); while (s.length < w) s = '0' + s; return s; }
    function _diagLine(en) {
        var d = new Date(en.t || Date.now());
        return _diagPad(d.getHours(), 2) + ':' + _diagPad(d.getMinutes(), 2) + ':' + _diagPad(d.getSeconds(), 2) + '.' + _diagPad(d.getMilliseconds(), 3) + ' [' + (en.s || '?') + '] ' + (en.e || '') + (en.d ? (' ' + en.d) : '');
    }
    function _diagBuildText(resp) {
        var entries = ((resp && resp.entries) || []).slice();
        entries.sort(function(a, b) { return (a.t || 0) - (b.t || 0); });
        var head = 'CodeChat 状态诊断日志\nbuild: ' + ((resp && resp.build) || '?') + '\nws: ' + ((resp && resp.ws) || '?') + '\npage: ' + location.href + '\nbrowser: ' + navigator.userAgent + '\ntime: ' + new Date().toLocaleString() + '\ncount: ' + entries.length + '\n--------------------------------\n';
        return head + entries.map(_diagLine).join('\n');
    }
    function _diagFetch(cb) {
        try { chrome.runtime.sendMessage({ type: 'cc_get_log' }, function(resp) { cb(resp || {}); }); } catch(e) { cb({}); }
    }
    function _diagCopyFallback(text) {
        try {
            var ta = document.createElement('textarea');
            ta.value = text; ta.style.cssText = 'position:fixed;left:-9999px;top:0;';
            document.body.appendChild(ta); ta.select();
            var ok = document.execCommand('copy');
            ta.remove(); return ok;
        } catch(e) { return false; }
    }
    function openDiagPanel() {
        var old = document.getElementById('cm-diag-panel');
        if (old) old.remove();
        var box = document.createElement('div');
        box.id = 'cm-diag-panel';
        /* dev332：底色/边框/圆角/阴影一律交给 chat.css 的 [data-cc-pop="diag"] 规则，
           内联只留定位与盒模型 —— 不再写死深色，也不靠 !important 兜底 */
        box.setAttribute('data-cc-pop', 'diag');
        box.style.cssText = 'position:fixed;top:64px;left:50%;transform:translateX(-50%);width:min(620px,94vw);max-height:72vh;display:flex;flex-direction:column;z-index:1000002;overflow:hidden;';
        box.innerHTML =
            '<div style="display:flex;align-items:center;padding:8px 12px;background:var(--cc-pop-surface);border-bottom:1px solid var(--cc-pop-line-soft);">' +
            '<span style="font-size:13px;font-weight:600;">状态诊断日志</span>' +
            '<span id="cm-diag-build" style="color:#667;font-size:10px;margin-left:8px;"></span>' +
            '<span style="flex:1;"></span>' +
            '<span id="cm-diag-copy" style="cursor:pointer;color:#2dd4bf;font-size:11px;margin-right:12px;">复制</span>' +
            '<span id="cm-diag-export" style="cursor:pointer;color:#2dd4bf;font-size:11px;margin-right:12px;">导出txt</span>' +
            '<span id="cm-diag-clear" style="cursor:pointer;color:#e07a5f;font-size:11px;margin-right:12px;">清空</span>' +
            '<span id="cm-diag-close" style="cursor:pointer;color:#8891a5;font-size:14px;">✕</span>' +
            '</div>' +
            '<pre id="cm-diag-pre" style="flex:1;margin:0;padding:10px 12px;overflow:auto;font-size:11px;line-height:1.55;color:#c8d0e0;font-family:Consolas,Menlo,monospace;white-space:pre;min-height:240px;"></pre>';
        document.body.appendChild(box);
        function refresh() {
            _diagFetch(function(resp) {
                var pre = document.getElementById('cm-diag-pre');
                if (!pre) { if (_diagTimer) { clearInterval(_diagTimer); _diagTimer = null; } return; }
                var b = document.getElementById('cm-diag-build');
                if (b) b.textContent = 'build ' + (resp.build || '?') + ' / ws:' + (resp.ws || '?') + ' / ' + (((resp.entries) || []).length) + ' 条';
                var text = _diagBuildText(resp);
                var linesOnly = text.split('--------------------------------\n')[1] || '';
                if (linesOnly === _diagLastText) return;
                _diagLastText = linesOnly;
                var atBottom = pre.scrollTop + pre.clientHeight >= pre.scrollHeight - 36;
                pre.textContent = linesOnly;
                if (atBottom) pre.scrollTop = pre.scrollHeight;
            });
        }
        var c1 = document.getElementById('cm-diag-copy');
        if (c1) c1.onclick = function() {
            _diagFetch(function(resp) {
                var text = _diagBuildText(resp);
                var done = function(ok) { c1.textContent = ok ? '已复制' : '复制失败'; setTimeout(function() { c1.textContent = '复制'; }, 1500); };
                try {
                    if (navigator.clipboard && navigator.clipboard.writeText) {
                        navigator.clipboard.writeText(text).then(function() { done(true); }, function() { done(_diagCopyFallback(text)); });
                    } else { done(_diagCopyFallback(text)); }
                } catch(e) { done(_diagCopyFallback(text)); }
            });
        };
        var c2 = document.getElementById('cm-diag-export');
        if (c2) c2.onclick = function() {
            _diagFetch(function(resp) {
                try {
                    var text = _diagBuildText(resp);
                    var dd = new Date();
                    var blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
                    var a = document.createElement('a');
                    a.href = URL.createObjectURL(blob);
                    a.download = 'cc状态日志-' + dd.getFullYear() + _diagPad(dd.getMonth() + 1, 2) + _diagPad(dd.getDate(), 2) + '-' + _diagPad(dd.getHours(), 2) + _diagPad(dd.getMinutes(), 2) + '.txt';
                    document.body.appendChild(a); a.click();
                    setTimeout(function() { URL.revokeObjectURL(a.href); a.remove(); }, 500);
                } catch(e) {}
            });
        };
        var c3 = document.getElementById('cm-diag-clear');
        if (c3) c3.onclick = function() {
            try { chrome.runtime.sendMessage({ type: 'cc_clear_log' }, function() { _diagLastText = ''; refresh(); }); } catch(e) {}
        };
        var c4 = document.getElementById('cm-diag-close');
        if (c4) c4.onclick = function() {
            if (_diagTimer) { clearInterval(_diagTimer); _diagTimer = null; }
            var el = document.getElementById('cm-diag-panel'); if (el) el.remove();
        };
        refresh();
        if (_diagTimer) clearInterval(_diagTimer);
        _diagTimer = setInterval(refresh, 1500);
    }

    /* dev332：诊断面板此前【全仓库没有任何调用点】——纯死代码，所以着色问题一直没人
       在真实页面上看到。这里挂一个可手动触发的入口：
         · 页面控制台 window.__ccDiagPanel()
         · 或直接 document.dispatchEvent(new CustomEvent('__ccDiag:req', {detail:{action:'panel'}}))
       两条都只走已有的跨世界事件通道，不新增 DOM、不改站点。 */
    try {
        document.addEventListener('__ccDiag:req', function (ev) {
            var a = ev && ev.detail && ev.detail.action;
            if (a === 'panel') { try { openDiagPanel(); } catch (e) {} }
        }, false);
    } catch (e) {}

    function _notifTitle(n) {
        if (n.type === 'recruit_approved') return '协作申请已通过';
        if (n.type === 'recruit_rejected') return '协作申请未通过';
        if (n.type === 'application_received') return '收到新的协作申请';
        if (n.type === 'home_sub_approved') return '首页投稿已通过';
        if (n.type === 'home_sub_rejected') return '首页投稿未通过';
        if (n.type === 'reply') return '收到新的回复';
        if (n.type === 'punish_muted') return '你已被禁言';
        if (n.type === 'punish_banned') return '账号已被封禁';
        if (n.type === 'share_join') return '有人加入了你的协作';
        if (n.type === 'punish_lifted') return '处罚已解除';
        if (n.type === 'report_result') return '举报处理完成';
        if (n.type === 'report_warn') return '社区警告';
        if (n.type === 'site_notice') return n.title || '站点公告';
        if (n.type === 'forum_comment') return '帖子收到新评论';
        if (n.type === 'recruit_comment') return '招募收到新评论';
        if (n.type === 'review_comment') return '点评收到新回复';
        if (n.type === 'review_like') return '你的点评被点赞了';
        if (n.type === 'recruit_like') return '你的招募被点赞了';
        if (n.type === 'osb_like') return '你的积木被点赞了';
        if (n.type === 'osb_comment') return '你的积木收到评论';
        if (n.type === 'osb_get') return '你的积木被人获取';
        if (n.type === 'myb_share_used') return '积木分享码被使用';
        if (n.type === 'collab_leave') return '有人退出了协作';
        return n.title || '新消息';
    }

    // 处罚/审核结果类：停留更久，方便看清
    function _notifIsUrgent(n) {
        var t = n && n.type;
        return t === 'punish_muted' || t === 'punish_banned' || t === 'report_warn' ||
               t === 'recruit_rejected' || t === 'home_sub_rejected' || t === 'report_appeal_result';
    }

    function _notifBody(n) {
        if (n.type === 'punish_muted' || n.type === 'punish_banned') return n.body || '管理员已对你的账号执行处罚，详情见官网我的举报页';
        if (n.type === 'punish_lifted') return '你此前的处罚已被管理员解除，欢迎继续正常交流';
        if (n.type === 'recruit_approved') return '《' + (n.postTitle || '作品') + '》的作者已通过你的加入申请，点击进入协作';
        if (n.type === 'recruit_rejected') return '《' + (n.postTitle || '作品') + '》的作者拒绝了你的加入申请';
        if (n.type === 'application_received') return (n.authorName || '有人') + ' 申请加入《' + (n.postTitle || '作品') + '》';
        if (n.type === 'home_sub_approved' || n.type === 'home_sub_rejected') return n.body || n.title || '你的首页投稿审核结果已出';
        if (n.type === 'share_join') return (n.joinerName ? n.joinerName + ' 加入了' : '有人加入了') + '《' + (n.postTitle || '作品') + '》' + (typeof n.remaining === 'number' ? '，还剩 ' + n.remaining + ' 个名额' : '');
        if (n.type === 'reply') return (n.fromNickname || '有人') + ' 在《' + (n.postTitle || '作品') + '》回复了你：' + (n.replyText || '');
        return n.body || n.title || '';
    }

    function _notifLink(n) { return window.CCShared.notifLink(n); }

    // 只有这些类型才弹页面通知：点赞 / 评论 / 积木获取 / 分享码使用 等一律不弹
    var _IOSN_TYPES = {
        application_received: 1, recruit_approved: 1, recruit_rejected: 1, share_join: 1,
        home_sub_approved: 1, home_sub_rejected: 1,
        report_result: 1, report_warn: 1, report_appeal_result: 1,
        punish_muted: 1, punish_banned: 1, punish_lifted: 1, admin_security: 1,
        site_notice: 1   /* ★ dev335：站点公告也弹 toast */
    };

    // 收到新通知：页面 toast + 浏览器通知
    function _fireNotifToast(n) {
        if (!n || !_IOSN_TYPES[n.type]) return;
        notifyIOS({
            title: _notifTitle(n),
            desc: _notifBody(n),
            avatar: (n && (n.fromAvatar || n.joinerAvatar || n.authorAvatar)) || '',
            duration: _notifIsUrgent(n) ? 4500 : 2600,
            onClick: function () {
                try {
                    var link = _notifLink(n);
                    if (link) window.open(link, '_blank');
                } catch (e) {}
            }
        });
        try {
            if (document.visibilityState === 'hidden') {
                chrome.storage.local.get('cm_enable_notify', function(r) {
                    if (r && r.cm_enable_notify === false) return;
                    try {
                        // ★ 2026-09-21：整条通知交给 background 发 —— 它按类型配好「立即加入 / 查看详情」等按钮与停留时长
                        chrome.runtime.sendMessage({ type: 'notify_notification', n: n });
                    } catch(e) {}
                });
            }
        } catch(e) {}
    }

    // 消息中心面板底部「查看更多」→ 官网消息中心路由
    function _bindNotifMore() {
        var panel = _notifPanel();
        if (!panel) return;
        var more = panel.querySelector('#cm-notif-more');
        if (more) more.onclick = function(e) {
            e.stopPropagation();
            panel.style.display = 'none';
            window.open(CC_SERVER + '/messages/', '_blank');
        };
    }

    function _renderNotifPanel(list) {
        var panel = _notifPanel();
        if (!panel) return;
        var footHtml = '<div style="border-top:1px solid rgba(255,255,255,0.08);margin-top:6px;padding:9px 6px 3px;text-align:center;"><span id="cm-notif-more" style="color:#2dd4bf;font-size:11.52px;cursor:pointer;">查看更多 · 前往官网 ›</span></div>';
        if (!list || !list.length) {
            panel.innerHTML = '<div class="cm-notif-empty">暂无消息</div>' + footHtml;
            _bindNotifMore();
            return;
        }
        var html = '<div class="cm-panel-hd" style="display:flex;justify-content:space-between;align-items:center;">' +
            '<div>消息中心</div>' +
            '<span id="cm-notif-markall">全部已读</span></div>';
        list.slice(0, 30).forEach(function(n) {
            var dot = n.read ? '' : '<span class="cm-notif-dot"></span>';
            var _av = n.joinerAvatar ? ('<img class="cm-notif-av" src="' + escHtml(n.joinerAvatar) + '" alt="">') : '';
            html += '<div class="cm-notif-item' + (n.read ? '' : ' cm-notif-unread') + '" data-link="' + escHtml(_notifLink(n)) + '" data-id="' + escHtml(n.id) + '" style="display:flex;gap:9px;align-items:flex-start;cursor:pointer;">' +
                dot + _av +
                '<div style="flex:1;min-width:0;">' +
                '<div class="cm-notif-title">' + escHtml(_notifTitle(n)) + '</div>' +
                '<div class="cm-notif-desc">' + escHtml(_notifBody(n)) + '</div>' +
                '<div class="cm-notif-time">' + new Date(n.createdAt).toLocaleString() + '</div>' +
                '</div></div>';
        });
        panel.innerHTML = html + footHtml;
        _bindNotifMore();
        panel.querySelectorAll('.cm-notif-item').forEach(function(item) {
            item.onclick = function() {
                var link = item.getAttribute('data-link');
                var id = item.getAttribute('data-id');
                try {
                    (window._cachedNotifications || []).forEach(function(n) { if (String(n.id) === String(id)) n.read = true; });
                } catch(err) {}
                if (_notifUnread > 0) { _notifUnread--; _updateNotifBadge(); }
                _markNotifRead([id]);
                panel.style.display = 'none';
                if (link) window.open(link, '_blank');
            };
        });
        var markAll = panel.querySelector('#cm-notif-markall');
        if (markAll) markAll.onclick = function(e) {
            e.stopPropagation();
            /* 本地先全部标已读（UI 立刻清红点），等服务端确认后再拉一次 */
            try {
                (window._cachedNotifications || []).forEach(function(n) { n.read = true; });
                _renderNotifPanel(window._cachedNotifications || []);
            } catch(err) {}
            _notifUnread = 0;
            _updateNotifBadge();
            var done = false;
            var fin = function() {
                if (done) return; done = true;
                _notifUnread = 0;
                _updateNotifBadge();
                pollNotifications(true);
            };
            try { _markNotifRead(null, fin); } catch(err) { fin(); }
            setTimeout(fin, 2500);   // 网络慢也别让红点一直挂着
        };
    }


    // ★ 2026-09-19：举报申诉（对处理结果有异议）
    function _appealBlockHtml(r) {
        if (!r || r.status === 'pending') return '';
        var ap = (r.appeals && r.appeals.length) ? r.appeals[r.appeals.length - 1] : null;
        var _apTime = (ap && ap.resolvedAt) ? new Date(ap.resolvedAt).toLocaleString('zh-CN', { hour12: false }) : '';
        var _apReply = (ap && ap.adminReply)
            ? '<div style="color:rgba(255,255,255,0.62);font-size:10.4px;margin-top:2px;line-height:1.5;">复核意见：' + escHtml(ap.adminReply) + (_apTime ? ' · ' + _apTime : '') + '</div>'
            : '';
        if (ap && ap.status === 'pending') return '<div style="color:#fbbf24;font-size:10.56px;margin-top:3px;">申诉处理中…</div>';
        if (ap && ap.status === 'accepted') return '<div style="color:#4ade80;font-size:10.56px;margin-top:3px;">申诉已受理</div>' + _apReply;
        if (ap && ap.status === 'rejected') return '<div style="color:rgba(255,255,255,0.45);font-size:10.56px;margin-top:3px;">申诉未通过</div>' + _apReply;
        return '<div class="cm-appeal-wrap" data-rid="' + escHtml(r.id) + '" style="margin-top:5px;">' +
            '<span class="cm-appeal-toggle" style="display:inline-block;font-size:10.56px;color:#5eead4;cursor:pointer;border:1px solid rgba(94,234,212,0.35);padding:2px 9px;border-radius:999px;">申诉</span>' +
            '<div class="cm-appeal-form" style="display:none;margin-top:5px;">' +
            '<textarea class="cm-appeal-note" maxlength="500" placeholder="说明你认为处理不当的原因" style="width:100%;box-sizing:border-box;min-height:48px;padding:6px 8px;border-radius:6px;border:1px solid rgba(255,255,255,0.14);background:rgba(255,255,255,0.05);color:#eafff9;font-size:11.2px;font-family:inherit;"></textarea>' +
            '<div style="display:flex;gap:6px;margin-top:4px;align-items:center;">' +
            '<span class="cm-appeal-submit" style="font-size:10.56px;padding:2px 10px;border-radius:6px;background:#5eead4;color:#0b1215;cursor:pointer;font-weight:600;">提交</span>' +
            '<span class="cm-appeal-cancel" style="font-size:10.56px;padding:2px 10px;border-radius:6px;border:1px solid rgba(255,255,255,0.14);color:rgba(255,255,255,0.6);cursor:pointer;">取消</span>' +
            '<span class="cm-appeal-msg" style="font-size:10.56px;color:#fbbf24;"></span></div></div></div>';
    }
    function _bindAppealIn(el) {
        if (!el || el._appealBound) return;
        el._appealBound = true;
        el.addEventListener('click', function(e) {
            var t = e.target;
            if (!t || !t.classList) return;
            var wrap = t.closest ? t.closest('.cm-appeal-wrap') : null;
            if (!wrap) return;
            if (t.classList.contains('cm-appeal-toggle')) {
                var f = wrap.querySelector('.cm-appeal-form');
                if (f) f.style.display = f.style.display === 'none' ? 'block' : 'none';
                return;
            }
            if (t.classList.contains('cm-appeal-cancel')) {
                var f2 = wrap.querySelector('.cm-appeal-form');
                if (f2) f2.style.display = 'none';
                return;
            }
            if (t.classList.contains('cm-appeal-submit')) {
                var rid = wrap.getAttribute('data-rid');
                var ta = wrap.querySelector('.cm-appeal-note');
                var msg = wrap.querySelector('.cm-appeal-msg');
                var note = ta ? ta.value.trim() : '';
                if (!note) { if (msg) msg.textContent = '请先填写理由'; return; }
                if (msg) msg.textContent = '提交中…';
                fetch(CC_API + '/codemao/reports/' + encodeURIComponent(rid) + '/appeal', {
                    method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ note: note })
                }).then(function(r) { return r.json(); }).then(function(r) {
                    if (r && r.success) {
                        if (msg) { msg.style.color = '#4ade80'; msg.textContent = '已提交'; }
                        var f3 = wrap.querySelector('.cm-appeal-form');
                        if (f3) setTimeout(function() { f3.style.display = 'none'; }, 1000);
                    } else if (msg) msg.textContent = (r && r.msg) || '提交失败';
                }).catch(function() { if (msg) msg.textContent = '网络错误'; });
            }
        });
    }

    // ===== 我的举报面板 =====
    function _openMyReportsPanel() {
        if (!currentUser) { showToast('请先登录'); return; }
        var old = document.getElementById('cm-myreports-panel');
        if (old) { old.remove(); return; }
        var rbtn = document.getElementById('cm-reports-btn');
        var box = document.createElement('div');
        box.id = 'cm-myreports-panel';
        box.style.cssText = 'position:fixed;top:42px;right:8px;width:320px;max-height:60vh;overflow-y:auto;background:#1a1a2e;border:1px solid rgba(255,255,255,0.1);border-radius:12px;box-shadow:0 8px 32px rgba(0,0,0,0.5);padding:10px;z-index:999999;';
        document.body.appendChild(box);
        if (rbtn) {
            var rect = rbtn.getBoundingClientRect();
            box.style.top = (rect.bottom + 6) + 'px';
            box.style.right = (window.innerWidth - rect.right) + 'px';
        }
        box.innerHTML = '<div class="cm-panel-hd" style="display:flex;align-items:center;">我的举报</div><div id="cm-myreports-list" style="text-align:center;color:rgba(255,255,255,0.4);font-size:12.48px;padding:14px 0;">加载中…</div><div style="border-top:1px solid rgba(255,255,255,0.08);margin-top:6px;padding:9px 6px 3px;text-align:center;"><span id="cm-myreports-more" style="color:#2dd4bf;font-size:11.52px;cursor:pointer;">查看更多 · 前往官网 ›</span></div>';
        var moreEl = document.getElementById('cm-myreports-more');
        if (moreEl) moreEl.onclick = function() { box.remove(); document.removeEventListener('click', closeOnOutside); window.open(CC_SERVER + '/reports/', '_blank'); };
        var closeOnOutside = function(e) {
            var b = document.getElementById('cm-myreports-panel');
            if (b && !b.contains(e.target)) { b.remove(); document.removeEventListener('click', closeOnOutside); }
        };
        setTimeout(function() { document.addEventListener('click', closeOnOutside); }, 0);
        var listEl = document.getElementById('cm-myreports-list');
        fetch(CC_API + '/codemao/my-reports?userId=' + encodeURIComponent(currentUser.id), { credentials: 'include' })
            .then(function(r) { return r.json(); })
            .then(function(d) {
                if (!listEl || !document.getElementById('cm-myreports-panel')) return;
                if (!d || !d.success || !d.reports) { listEl.innerHTML = '<div style="text-align:center;color:rgba(255,255,255,0.4);font-size:12.48px;padding:14px 0;">加载失败</div>'; return; }
                if (!d.reports.length) { listEl.innerHTML = '<div style="text-align:center;color:rgba(255,255,255,0.4);font-size:12.48px;padding:14px 0;">暂无举报记录</div>'; return; }
                var reasonMap = { ad: '广告 / 推广', harass: '骚扰', abuse: '人身攻击 / 辱骂', fake: '虚假 / 诈骗', other: '其他' };
                var actionMap = { delete: '删除消息', warn: '警告对方', dismiss: '驳回' };
                var html = '';
                d.reports.slice(0, 20).forEach(function(r) {
                    var st = r.status === 'pending'
                        ? '<span style="background:rgba(251,191,36,0.15);color:#fbbf24;font-size:10.4px;padding:1px 8px;border-radius:8px;">待处理</span>'
                        : '<span style="background:rgba(74,222,128,0.12);color:#4ade80;font-size:10.4px;padding:1px 8px;border-radius:8px;">已处理：' + (actionMap[r.action] || r.action) + '</span>';
                    var av = r.targetAvatar || '';
                    var avHtml = av ? '<img src="' + escHtml(av) + '" alt="" style="width:18px;height:18px;border-radius:50%;object-fit:cover;vertical-align:middle;margin-right:5px;">' : '';
                    var adminLine = '';
                    if (r.status !== 'pending') {
                        adminLine = r.adminNote
                            ? '<div style="color:rgba(94,234,212,0.8);font-size:10.88px;margin-top:3px;">管理员理由：' + escHtml(r.adminNote) + '</div>'
                            : '<div style="color:rgba(255,255,255,0.3);font-size:10.56px;margin-top:3px;">管理员未填写理由（早期记录）</div>';
                    }
                    html += '<div class="cm-rep-item" style="padding:8px 6px;border-bottom:1px solid rgba(255,255,255,0.05);">' +
                        '<div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">' +
                        '<span style="color:rgba(255,255,255,0.75);font-size:11.84px;display:inline-flex;align-items:center;">' + avHtml + escHtml(r.targetName || ('用户' + r.targetId)) + '，<span style="color:#f87171;">' + escHtml(reasonMap[r.reason] || r.reason) + '</span></span>' + st + '</div>' +
                        adminLine +
                        _appealBlockHtml(r) +
                        '<div style="color:rgba(255,255,255,0.28);font-size:9.92px;margin-top:2px;">' + new Date(r.createdAt).toLocaleString() + '</div>' +
                        '</div>';
                });
                listEl.innerHTML = html;
                _bindAppealIn(listEl);
            })
            .catch(function() { if (listEl) listEl.innerHTML = '<div style="text-align:center;color:rgba(255,255,255,0.4);font-size:12.48px;padding:14px 0;">加载失败</div>'; });
    }
    function _markNotifRead(ids, onDone) {
        if (!currentUser) { if (onDone) try { onDone(false); } catch(e) {} return; }
        /* ★★ 2026-10-20【论坛反馈「消息设置已读没用」】
           旧代码：点「全部已读」先发这个请求，紧接着立刻 pollNotifications()——
           服务端还没落库，poll 回来的 unread 又把红点算回去，看起来「已读没用」。
           现在：把 read 请求 return 出去，调用方等它确认后再 poll。 */
        try {
            return fetch(CC_API + '/codemao/notifications/read', {
                method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ userId: currentUser.id, ids: ids })
            }).then(function(r) { return r.json().catch(function() { return null; }); })
              .then(function(d) { if (onDone) try { onDone(true); } catch(e) {} return d; })
              .catch(function() { if (onDone) try { onDone(false); } catch(e) {} return null; });
        } catch(e) { if (onDone) try { onDone(false); } catch(e) {} }
    }

    function pollNotifications(silent) {
        if (!currentUser || !currentUser.id) return;
        if (typeof silent === 'undefined') silent = false;
        // 使用 pull API：拉取通知后服务端自动删除（节省存储）
        /* ★ 2026-12-19：社区域没有本站 cookie，服务端已把此接口改为认来源白名单（codemao.cn/pickcat.com），
           不再 403。不传任何社区 cookie。 */
        fetch(CC_API + '/codemao/notifications/pull', {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ userId: currentUser.id })
        })
            .then(function(r){ return r.json(); })
            .then(function(d) {
                if (!d || !d.success) return;
                var list = d.notifications || [];
                var newOnes = [];
                var maxAt = _notifLastAt;
                list.forEach(function(n) {
                    _notifSeen[n.id] = true;
                    // 仅弹"本次新产生、未读、且确实属于当前用户"的通知（刷新/重载不重复弹）
                    if (!n.read && n.createdAt > _notifLastAt && String(n.toUserId) === String(currentUser.id)) {
                        newOnes.push(n);
                    }
                    if (n.createdAt > maxAt) maxAt = n.createdAt;
                });
                _notifLastAt = maxAt;
                _saveNotifState();
                _notifUnread = list.filter(function(x){ return !x.read; }).length;
                newOnes.forEach(function(n) { _fireNotifToast(n); });
                // ★ 2026-09-30（用户反馈红点误报）：toast 已把通知展示给用户 = 已看过，
                //   必须立即标记已读。否则服务端 unread 永远 >0，popup「消息」红点常亮，
                //   而用户明明没看到任何未处理的新消息。
                if (newOnes.length) {
                    try { _markNotifRead(newOnes.map(function(n) { return n.id; })); } catch(e) {}
                }
                _updateNotifBadge();
                // 本地缓存已拉取的通知（用于渲染消息中心面板）
                window._cachedNotifications = list;
                // ★ 2026-09-12：不再看面板是否可见，直接渲染（缓存给下次打开秒开；不可见时写 DOM 无副作用）
                _renderNotifPanel(list);
                if (d.deleted > 0) {
                    console.log('[CM] notif: 拉取 ' + list.length + ' 条, 服务端已删除 ' + d.deleted + ' 条');
                }
            })
            .catch(function(){});
    }

    function startNotifPolling() {
    _cmCheckPunishment();
        _loadNotifState();
        if (_notifTimer) clearInterval(_notifTimer);
        _notifTimer = setInterval(function(){ pollNotifications(); }, 15000);
        pollNotifications();
    }

    // ===== Badge =====
    function _updateBadge() {
        var badge = document.getElementById('cm-online-count');
        if (!badge) return;
        var unread = _publicUnread;
        Object.keys(_dmSessions).forEach(function(uid) {
            unread += (_dmSessions[uid].unread || 0);
        });
        if (unread > 0) {
            badge.textContent = unread > 99 ? '99+' : unread;
            badge.style.background = '#e84393';
            badge.style.display = 'flex';
        } else if (_lastOnlineCount > 0) {
            badge.textContent = _lastOnlineCount > 99 ? '99+' : _lastOnlineCount;
            badge.style.background = 'var(--theme-accent)';
            badge.style.display = 'flex';
        } else {
            badge.style.display = 'none';
        }
    }

    // ===== 消息 =====
    function loadHistory() {
        try {
            /* ★★★★★ 2026-12-27 隐私硬边界：公共频道历史只拉公共消息（scope=public），
               不再让服务端按缺省 all 把私聊一并塞进公共频道的数据源。 */
            chrome.runtime.sendMessage({ type: 'get_messages', scope: 'public' }, function(resp) {
                if (chrome.runtime.lastError) { showChatEmpty(); return; }
                if (resp && resp.messages && resp.messages.length) {
                    var c = document.getElementById('cm-chat-messages');
                    if (!c) return;
                    c.innerHTML = '';
                    /* ★★★★★ 2026-12-27 隐私事故修复：私聊消息跑进公共频道。
                       旧逻辑：if (m.to && currentUser) { ...分流... return; }
                       currentUser 为 null（历史加载最常见）时整个分支被跳过，
                       带 to 的私聊消息直接掉进 renderMessage → 在公共频道显示。
                       现在：带 to 的一律先摘出去，归属只认服务端权威的 toMe/fromMe，
                       与 currentUser 是否存在无关；不属于我的私聊直接丢弃，绝不渲染。 */
                    resp.messages.forEach(function(m0) {
                        if (!_ccMsgIsDM(m0)) return;
                        try {
                            if (_ccDMIsMine(m0)) { _addDMMessage(m0); }
                        } catch (eDM0) {}
                    });
                    resp.messages = resp.messages.filter(function(m0) { return !_ccMsgIsDM(m0); });
                    /* ★★★★★ 2026-12-12【一条坏消息曾经能让整个公共频道变成纯白】
                       用户截图里公共频道一片空白，连「欢迎来到聊天室~」都没有。
                       原因：容器已经先清空，然后 forEach 里逐条 renderMessage，
                       **整个 forEach 没有任何错误隔离** —— 任意一条消息让
                       renderMessage 抛错，后面的全部不再渲染，容器又已被清空 ⇒ 纯白。

                       现在每条独立 try/catch：坏的那条跳过，其余照常显示。
                       并且统计成功条数，一条都没成功时显示可见兜底，绝不留白。 */
                    var _rendered = 0;
                    resp.messages.forEach(function(m) {
                        try {
                        /* ★★★★★ 2026-12-27 双保险第二层：上面的 filter 已把带 to 的消息全部摘走；
                           这里再拦一次，任何带 to 的消息都不允许进入公共频道的 renderMessage。 */
                        if (_ccMsgIsDM(m)) return;
                        /* ★ 把服务端 fromMe 显式透传给 renderMessage。
                           注意：不要用 `currentUser` 作为前提 ——
                           历史消息加载时 currentUser 可能还是 null，
                           那样 fromMe 就永远不设置，renderMessage 再猜一次，
                           currentUser 也是 null → 一律判成他人视角。
                           这里只要「知道我是谁」就判定，不管 currentUser 在不在。 */
                        if (typeof m.fromMe !== 'boolean') {
                            try {
                                var _me = _cc2faMyUid();
                                if (m.senderId && _me && String(m.senderId) === String(_me)) {
                                    m.fromMe = true;
                                } else {
                                    var _r = _ccIsMe(m.senderId);
                                    /* 只有明确判定为「不是我」才写 false；
                                       拿不到身份信息时保留 undefined，交给渲染层再判 */
                                    if (_r === true) m.fromMe = true;
                                }
                            } catch (eFM) {}
                        }
                        renderMessage(m, c);
                        _rendered++;
                        } catch (eOne) {
                            /* 单条坏数据只牺牲它自己，不能牵连整块面板 */
                            try {
                                console.warn('[cc] 跳过一条无法渲染的消息', m && m.id, eOne && eOne.message);
                            } catch (eL) {}
                        }
                    });
                    /* 一条都没渲染成功（或者消息全被判成私聊走掉了）时，
                       必须给用户一个看得见的落点，而不是一块空白。 */
                    if (_rendered === 0) {
                        var _nodes = c.querySelectorAll('.cm-msg, .cm-welcome');
                        if (!_nodes.length) showChatEmpty();
                    }
                    _forceScrollBottom(c);
                } else { showChatEmpty(); }
            });
        } catch(e) { showChatEmpty(); }
    }

    function showChatEmpty() {
        var c = document.getElementById('cm-chat-messages');
        if (c) c.innerHTML = '<div class="cm-welcome">欢迎来到聊天室~</div>';
    }

    /* 服务端消息落地后，清掉与之重复的本地乐观节点 */
    function _cmDropEchoDuplicates(container, msg) {
        if (!container || !msg || !msg.id) return;
        var mid = String(msg.id);
        if (mid.indexOf('local_') === 0 || mid.indexOf('tmp_') === 0) return;
        var body = String(msg.text || '');
        var img = String(msg.image || '');
        /* ★ 2026-12-26 纯文件消息（无文字无图）以前在这里直接 return，
           导致乐观节点永远留着 → 发一个文件出现两条气泡。放行 file.id。 */
        var fid = (msg.file && msg.file.id) ? String(msg.file.id) : '';
        if (!body && !img && !fid) return;
        var mtime = Number(msg.time || 0);
        var nodes = container.querySelectorAll('.cm-msg');
        for (var i = nodes.length - 1; i >= 0; i--) {
            var n = nodes[i];
            var nid = n.getAttribute('data-mid') || '';
            if (!nid || nid === mid) continue;
            /* 只清理乐观节点：服务端已确认的消息绝不在这里删 */
            if (nid.indexOf('local_') !== 0 && nid.indexOf('tmp_') !== 0) continue;
            if (!_ccSamePerson(n.getAttribute('data-sender') || '', msg.senderId)) continue;
            var ntime = Number(n.getAttribute('data-otime') || 0);
            if (mtime && ntime && Math.abs(mtime - ntime) > 60000) continue;
            var ntext = n.getAttribute('data-otext') || '';
            var nimg = n.getAttribute('data-oiimg') || n.getAttribute('data-oimg') || '';
            var sameText = !!(body && ntext && ntext.slice(0, 80) === body.slice(0, 80));
            var sameImg = !!(img && nimg && nimg === img);
            var nfid = n.getAttribute('data-ofid') || '';
            var sameFile = !!(fid && nfid && nfid === fid);
            if (sameText || sameImg || sameFile) {
                try { n.remove(); } catch (e) {}
            }
        }
    }

    /* ★★★ 2026-12-12【用户实测：必须刷新页面才显示新消息】
     *
     * 原来 addMessage() 开门第一句是：
     *     var c = document.getElementById('cm-chat-messages');
     *     if (!c) return;
     * 面板还没建好（首次加载、授权确认中、面板被重建、SPA 换页）时，
     * 消息会被**直接丢掉且不留任何痕迹** —— 用户只能靠刷新重新拉历史。
     *
     * 现在改成先入队，面板一就绪立刻补渲染。
     * 上限 200 条，防止长期无面板时无限堆积。 */
    var _ccPendingMsgs = [];
    var _ccPendingFlushTimer = null;
    /* 立即暴露，不能等到文件末尾 —— 面板注入发生在第 3647 行，
       早于本函数体执行完的位置，晚绑定会让 flush 静默失效。 */
    try { window.__ccFlushPendingMsgs = function () { _ccFlushPendingMsgs(); }; } catch (e0) {}
    function _ccFlushPendingMsgs() {
        try {
            var c = document.getElementById('cm-chat-messages');
            if (!c || !_ccPendingMsgs.length) return;
            var batch = _ccPendingMsgs.splice(0, _ccPendingMsgs.length);
            batch.forEach(function (m) {
                try { addMessage(m); } catch (e) {}
            });
        } catch (e) {}
    }
    function _ccQueuePendingMsg(msg) {
        try {
            if (!msg) return;
            /* 同一条只排一次 */
            if (msg.id) {
                for (var i = 0; i < _ccPendingMsgs.length; i++) {
                    if (_ccPendingMsgs[i] && String(_ccPendingMsgs[i].id) === String(msg.id)) return;
                }
            }
            _ccPendingMsgs.push(msg);
            if (_ccPendingMsgs.length > 200) _ccPendingMsgs.splice(0, _ccPendingMsgs.length - 200);
            if (!_ccPendingFlushTimer) {
                _ccPendingFlushTimer = setInterval(function () {
                    if (!_ccPendingMsgs.length) { clearInterval(_ccPendingFlushTimer); _ccPendingFlushTimer = null; return; }
                    _ccFlushPendingMsgs();
                }, 1000);
            }
        } catch (e) {}
    }
    /* 面板每次注入/重建后主动补渲染一次（入口已在文件上方暴露） */

    function addMessage(msg) {
        if (_cmLocalDeleted(msg)) return;
        /* ★★★★★ 2026-12-27 公共频道入口硬边界：WS 实时消息 / 同步兜底 / 任何调用方，
           带 to 的一律不进公共频道；归属只认服务端权威标记，不认 currentUser。 */
        if (_ccMsgIsDM(msg)) {
            if (_ccDMIsMine(msg)) { _addDMMessage(msg); }
            return;
        }
        var c = document.getElementById('cm-chat-messages');
        if (!c) { _ccQueuePendingMsg(msg); return; }
        if (msg.id) {
            try { if (c.querySelector('[data-mid="'+msg.id.replace(/"/g,'')+'"]')) return; } catch(e) {}
        }
        // 尝试替换本地乐观消息（同一 senderId + 同 text/origText 或 同 image url）→ 升级为服务端真实消息
        // 修复：发送后 WS 回传时不再追加一条，而是替换乐观节点（更新真实 id + 打码后 text）；同时解决图片撤回因 local id 失效的问题
        try {
            var _matchKeyText = msg.origText || msg.text || '';
            var _nodes = c.querySelectorAll('.cm-msg');
            for (var _i = 0; _i < _nodes.length; _i++) {
                var _n = _nodes[_i];
                var _nid = _n.getAttribute('data-mid') || '';
                // 只匹配本地乐观消息（id 以 local_ 或 tmp_ 开头）
                if (_nid.indexOf('local_') !== 0 && _nid.indexOf('tmp_') !== 0) continue;
                var _nsender = _n.getAttribute('data-sender') || '';
                // ★ CC 层 v2：乐观替换认双 ID（ccUid↔legacy），否则切换窗口期匹配不上 → 双份消息
                if (_nsender && !_ccSamePerson(msg.senderId, _nsender)) continue;
                // 文本匹配：乐观节点里的 text 与回传 origText/text 相同（去除 HTML）
                if (_matchKeyText && _n.getAttribute('data-otext') === _matchKeyText.slice(0,80)) {
                    // 时间约束：乐观节点与回传消息时间差 < 5 秒，避免同文本不同消息误替换
                    var _otime = Number(_n.getAttribute('data-otime') || 0);
                    var _dtime = Math.abs((msg.time || Date.now()) - _otime);
                    if (_otime && _dtime < 15000) {
                        var _tmpWrap = document.createElement('div');
                        _tmpWrap.setAttribute('data-tmp-replace', '1');
                        renderMessage(msg, _tmpWrap);
                        var _newNode = _tmpWrap.firstElementChild;
                        if (_newNode) { _n.replaceWith(_newNode); }
                        return;
                    }
                }
                // 图片匹配：image url 相同
                if (msg.image && _n.getAttribute('data-oiimg') === msg.image) {
                    var _otime2 = Number(_n.getAttribute('data-otime') || 0);
                    var _dtime2 = Math.abs((msg.time || Date.now()) - _otime2);
                    if (_otime2 && _dtime2 < 15000) {
                        var _tmpWrap2 = document.createElement('div');
                        _tmpWrap2.setAttribute('data-tmp-replace', '1');
                        renderMessage(msg, _tmpWrap2);
                        var _newNode2 = _tmpWrap2.firstElementChild;
                        if (_newNode2) { _n.replaceWith(_newNode2); }
                        return;
                    }
                }
                /* ★ 2026-12-26 文件匹配：按 file.id 匹配乐观节点。
                   纯文件消息没有 text/image，上面两支都命中不了 → 会多出一条重复气泡。 */
                if (msg.file && msg.file.id && _n.getAttribute('data-ofid') === String(msg.file.id)) {
                    var _otime3 = Number(_n.getAttribute('data-otime') || 0);
                    var _dtime3 = Math.abs((msg.time || Date.now()) - _otime3);
                    if (_otime3 && _dtime3 < 60000) {
                        var _tmpWrap3 = document.createElement('div');
                        _tmpWrap3.setAttribute('data-tmp-replace', '1');
                        renderMessage(msg, _tmpWrap3);
                        var _newNode3 = _tmpWrap3.firstElementChild;
                        if (_newNode3) { _n.replaceWith(_newNode3); }
                        return;
                    }
                }
            }
        } catch(e) {}
        // 按 image url 去重（防乐观更新与 WS 回传重复）
        if (msg.image) {
            try { if (c.querySelector('[data-img-url="'+encodeURIComponent(msg.image)+'"]')) return; } catch(e) {}
        }
        // 按 text+time+sender 去重（文本消息乐观更新与 WS 回传）
        if (msg.text) {
            try {
                /* ★ key 不含 senderId：本地乐观消息用页面 uid，服务端回显用 ccUid，
                  两者常不等 → key 不匹配 → 去重失败 → 同一条渲染两次，
                  其中一条靠猜身份 → 自己的消息变成他人视角。
                  text + time 已足够唯一。 */
                var _tk = 'tmp_' + String(msg.text).slice(0,80).replace(/\s+/g,'_') + '_' + (msg.time||msg._localTs||'');
                if (c.querySelector('[data-tmp="'+_tk+'"]')) return;
            } catch(e) {}
        }
        /* ══════════════════════════════════════════════════════════
         * ★★ 脱敏场景去重：按「我 3 秒内发过 + 时间接近」匹配 ★★
         *
         * 本地乐观消息用原文（傻逼），服务端回显是脱敏后的（***），
         * text 不相等 → 原去重 key 失效 → 两条并存。
         *
         * 这里在渲染前先查：如果这条是我发的，且本地有一条时间相近、
         * 内容相近（或被脱敏）的乐观节点 → 直接替换它，不再新增。
         * ══════════════════════════════════════════════════════════ */
        try {
            var _mineFlag = (typeof msg.fromMe === 'boolean') ? msg.fromMe : _ccIsMe(msg.senderId);
            /* ★ 2026-12-26 带附件的回显不走这条 6 秒兜底：它只比时间不比内容，
               连发两个文件时会把后一条回显错安到前一条气泡上。附件按 file.id 精确匹配。 */
            if (_mineFlag && !msg.to && !(msg.file && msg.file.id)) {
                var _sent = window.__ccLastSent || [];
                var _nowT = Date.now();
                var _hitIdx = -1;
                for (var _si = _sent.length - 1; _si >= 0; _si--) {
                    var _sp = _sent[_si];
                    if (!_sp || _nowT - _sp.at > 6000) continue;
                    /* 时间接近即认为是同一条（6 秒窗口足够覆盖网络延迟） */
                    _hitIdx = _si;
                    break;
                }
                if (_hitIdx >= 0) {
                    /* 找本地对应的乐观节点（还没被服务端 id 替换的） */
                    var _kids = c.querySelectorAll('.cm-msg');
                    var _target = null;
                    for (var _ki = _kids.length - 1; _ki >= 0; _ki--) {
                        var _kn = _kids[_ki];
                        var _kid = _kn.getAttribute('data-mid') || '';
                        if (_kid && _kid.indexOf('local_') !== 0 && _kid.indexOf('tmp_') !== 0) continue;
                        /* 只认「自己发的」且时间相近的 */
                        if (_kn.classList.contains('cm-msg-mine')) { _target = _kn; break; }
                    }
                    if (_target) {
                        /* 用服务端版本替换本地乐观节点 */
                        try {
                            var _newEl = document.createElement('div');
                            _newEl.className = 'cm-msg cm-msg-mine';
                            renderMessage(msg, _newEl);
                            var _fresh = _newEl.firstElementChild || _newEl;
                            if (_fresh && _target.parentNode) {
                                _target.parentNode.replaceChild(_fresh, _target);
                                /* 记下已匹配，后续不再重复消费 */
                                _sent.splice(_hitIdx, 1);
                                return;
                            }
                        } catch (eRep) {}
                    }
                }
            }
        } catch (eDed) {}

        renderMessage(msg, c);
        /* ★ 2026-12-26 多选/复制/转发要拿原始消息对象（正文、发送者、时间），
           从 DOM 里反解既不可靠又会丢字段。这里维护一份最近渲染过的列表。 */
        try {
            window._cmLastChatMsgs = window._cmLastChatMsgs || [];
            var _lm = window._cmLastChatMsgs;
            var _found = false;
            for (var _lx = 0; _lx < _lm.length; _lx++) {
                if (_lm[_lx] && String(_lm[_lx].id) === String(msg.id)) { _lm[_lx] = msg; _found = true; break; }
            }
            if (!_found) _lm.push(msg);
            if (_lm.length > 400) _lm.splice(0, _lm.length - 400);
        } catch (eLc) {}
        /* 服务端回显落地后，清掉没替换成功的乐观节点（根治「发一条显示两条」） */
        try { _cmDropEchoDuplicates(c, msg); } catch (eDD) {}
        // 标记 data-tmp（用于去重）
        if (msg.text) {
            try {
                var _tk2 = 'tmp_' + String(msg.text).slice(0,80).replace(/\s+/g,'_') + '_' + (msg.time||msg._localTs||'');
                var _lastMsg = c.lastElementChild;
                if (_lastMsg) {
                    var _lmId = _lastMsg.getAttribute('data-mid') || '';
                    // 本地乐观消息（无 id 或 local_/tmp_ 开头）才标记，用于 WS 回传替换匹配
                    if (!_lmId || _lmId.indexOf('local_') === 0 || _lmId.indexOf('tmp_') === 0) {
                        _lastMsg.setAttribute('data-tmp', _tk2);
                        _lastMsg.setAttribute('data-sender', String(msg.senderId||''));
                        _lastMsg.setAttribute('data-otext', String(msg.text||'').slice(0,80));
                        _lastMsg.setAttribute('data-otime', String(msg.time || msg._localTs || 0));
                        if (msg.image) _lastMsg.setAttribute('data-oiimg', msg.image);
                    }
                }
            } catch(e) {}
        } else if (msg.image) {
            try {
                var _lastMsg2 = c.lastElementChild;
                if (_lastMsg2) {
                    var _lmId2 = _lastMsg2.getAttribute('data-mid') || '';
                    if (!_lmId2 || _lmId2.indexOf('local_') === 0 || _lmId2.indexOf('tmp_') === 0) {
                        _lastMsg2.setAttribute('data-sender', String(msg.senderId||''));
                        _lastMsg2.setAttribute('data-oiimg', msg.image);
                        _lastMsg2.setAttribute('data-otime', String(msg.time || msg._localTs || 0));
                    }
                }
            } catch(e) {}
        } else if (msg.file) {
            /* ★ 2026-12-26 纯文件消息：没有 text 也没有 image，上面两支都不会给它打标记，
               回显时按 file.id 就匹配不到 → 会多出一条重复气泡。 */
            try {
                var _lastMsg3 = c.lastElementChild;
                if (_lastMsg3) {
                    var _lmId3 = _lastMsg3.getAttribute('data-mid') || '';
                    if (!_lmId3 || _lmId3.indexOf('local_') === 0 || _lmId3.indexOf('tmp_') === 0) {
                        _lastMsg3.setAttribute('data-sender', String(msg.senderId||''));
                        _lastMsg3.setAttribute('data-otime', String(msg.time || msg._localTs || 0));
                        if (msg.file.id) _lastMsg3.setAttribute('data-ofid', String(msg.file.id));
                    }
                }
            } catch(e) {}
        }
        c.scrollTop = c.scrollHeight;

        if (currentUser && String(msg.senderId) !== String(currentUser.id)) {
            if (!chatVisible || _activeDMUserId) {
                _publicUnread++;
                _updateBadge();
            }
            // ★ 2026-09-21：被设为「免打扰」的人 → 公共频道的普通消息也不弹气泡（@我 仍然弹）
            // 公共频道普通消息不弹通知（只记未读小红点）；@我 仍然弹
            // @我 气泡提示 + 系统通知
            if (msg.text && currentUser && msg.text.indexOf('@' + currentUser.nickname) >= 0) {
                notifyIOS({
                    title: (msg.senderName || '某人') + ' @了你',
                    desc: truncateText(msg.text || ''),
                    avatar: msg.senderAvatar || '',
                    duration: 4000,
                    onClick: function () { try { _cmShowPanel(); } catch (e) {} }
                });
                // 标签页不可见/不在编程猫页面时弹系统通知
                if (document.visibilityState === 'hidden') {
                    try {
                        chrome.storage.local.get('cm_enable_notify', function(r) {
                            if (r && r.cm_enable_notify === false) return;
                            chrome.runtime.sendMessage({
                                type: 'show_notification',
                                id: 'cm-mention-' + (msg.senderName || '') + '-' + (msg.text || '').slice(0, 20),
                                title: 'CodeChat 有人@你',
                                message: (msg.senderName || '某人') + ' @了你: ' + truncateText(msg.text || ''),
                                requireInteraction: true,
                                durationMs: 5000
                            });
                        });
                    } catch(e) {}
                }
            }
        }
    }

    // ===== 在线用户 =====
    var _lastAllUsers = null; // 缓存最后一次"所有用户"数据
    /* ★ dev310：缓存最近一次 WS 在线名单（含三 id），供用户卡片反查 */
    var _lastOnlineUsersFull = null;
    // ★ 2026-09-16：全部用户目录（可折叠 + 可搜索，默认折叠）
    var _allUsersCache = null;      // 完整用户列表
    var _allUsersFetchedAt = 0;
    var _allUsersExpanded = false;  // 默认折叠（用户多了不卡）
    var _allUsersQuery = '';
    var _allUsersShown = 20;
    // ★ 2026-10-15：上方整栏收缩开关（小 ▲）。默认展开，不持久化——
    //   用户明确「面板默认展开」：刷新/重开永远回展开态，只在当前页面会话内可切。
    var _onlineCollapsed = false;
    /* ★★★ 2026-11-13 修「所有用户」栏不显示 / 重复：
       服务端同一人可能同时以 legacy uid 与 ccUid 出现，客户端按 canon 去一道。 */
    function _ccDedupeUsers(list) {
        var seen = {}, out = [];
        (list || []).forEach(function (u) {
            if (!u || !u.id) return;
            var k;
            try { k = String(_ccCanon(u.id)); } catch (e) { k = String(u.id); }
            if (seen[k]) {
                var p = seen[k];
                /* 两条都是占位名时保留先到的；后到的有真名则覆盖 */
                var _pIsPh = !p.nickname || String(p.nickname).indexOf('用户') === 0;
                var _uIsPh = !u.nickname || String(u.nickname).indexOf('用户') === 0;
                if (u.nickname && (_pIsPh || (!_uIsPh && String(p.nickname).length < String(u.nickname).length))) p.nickname = u.nickname;
                if (!p.avatar && u.avatar) p.avatar = u.avatar;
                if (!p.level && u.level) p.level = u.level;
                if ((u.lastActive || 0) > (p.lastActive || 0)) p.lastActive = u.lastActive;
                return;
            }
            seen[k] = u; out.push(u);
        });
        return out;
    }
    function _enrichOnlineUser(user) {
        if (!user) return null; // 防御：WS 推送中混入的 undefined 元素会直接抛 TypeError
        // 如果缺失数据，从本地DM缓存补充
        if ((!user.nickname || user.nickname.indexOf('用户') === 0 || !user.avatar) && _dmSessions && _dmSessions[user.id]) {
            var info = _getDMContactInfo(user.id);
            if (info.nickname && info.nickname.indexOf('用户') !== 0) {
                if (!user.nickname || user.nickname.indexOf('用户') === 0) user.nickname = info.nickname;
                if (!user.avatar && info.avatar) user.avatar = info.avatar;
            }
        }
        /* 昵称兜底：服务端对未知用户会给「用户<id>」这种占位名。
           之前一律替换成 '?'，用户看到的就是一排问号 —— 现在保留占位名，
           至少能看出是谁（总比问号有信息量）。 */
        if (!user.nickname) {
            console.error('[CM] 用户数据缺失nickname:', user.id);
            user.nickname = '用户' + user.id;
        }
        return user;
    }
    // ★ 2026-09-13：本页刚切出的状态在 6 秒内“占位”，不被滞后的 WS 广播（旧状态）顶掉——
    // 治“切到官网显示在官网、马上又跳回在线”（旧状态广播覆盖刚上报的新状态）。
    var _selfStatusPending = null; // { status, until }
    // ★ 2026-09-12：本页状态变化时先本地乐观更新「我」那一行（切标签立即显示新状态，广播回来再校准）
    function _optimisticSelfStatus(status) {
        try {
            var msg = window._cmLastOnlineMsg;
            if (!msg || !currentUser) return;
            _selfStatusPending = { status: status, until: Date.now() + 6000 };
            var users = (msg.users || []).map(function(u) {
                if (String(u.id) === String(currentUser.id)) {
                    var o = {}; for (var k in u) o[k] = u[k];
                    o.status = status;
                    return o;
                }
                return u;
            });
            _doUpdateOnlineUI({ users: users, count: users.length }, undefined, 'local');
        } catch(e) {}
    }
    function _cmStatusText(s) {
        if (s === 'creating') return '创作中';
        if (s === 'on_site') return '在官网';
        /* ★★★★★ dev364：PICKCAT 是独立界面，状态必须是「在 PICKCAT」。
           旧代码没有这个取值 → 在 pickcat 页的人被显示成「在线」或「不在社区」。 */
        if (s === 'on_pickcat') return '在 PICKCAT';
        // ★ wr59 2026-10-16：浏览器开着、但 CodeChat 官网/K4/社区一个界面都没开
        if (s === 'off_community') return '不在社区';
        if (!s || s === 'online') return '在线';
        if (s === 'offline') return '离线';
        if (s === 'busy') return '忙碌';
        return '在线';
    }
    /* ★ dev239：「不在社区」是否算在线 —— 用户设置项 cm_off_community_online，默认开。
     *   开（默认）：挂着 WS 但没开社区/K4/官网的人照常进在线栏，状态文案显示「不在社区」
     *             —— 2026-10-30 之前他们就在在线栏里，摘掉后置顶/历史里根本看不到
     *             这个状态（历史区不渲染状态行），用户要求恢复。
     *   关：回到 10-30 行为 —— 不占「在线 (n)」名额、不进在线栏、不弹上线通知。
     *   在线栏/上线通知/在线集合三处共用这一个判定，改一处生效三处。 */
    var _offCountsOnline = true;
    try { chrome.storage.local.get(['cm_off_community_online'], function(r) {
        if (r && r.cm_off_community_online === false && _offCountsOnline) {
            _offCountsOnline = false;
            try { if (window._cmLastOnlineMsg) { window._cmLastListSig = ''; updateOnlineUI(window._cmLastOnlineMsg, undefined, 'off-setting'); } } catch(e) {}
        }
    }); } catch(e) {}
    if (chrome.storage && chrome.storage.onChanged) {
        chrome.storage.onChanged.addListener(function(changes, area) {
            if (area !== 'local' || !('cm_off_community_online' in changes)) return;
            _offCountsOnline = changes.cm_off_community_online.newValue !== false;
            try { if (window._cmLastOnlineMsg) { window._cmLastListSig = ''; updateOnlineUI(window._cmLastOnlineMsg, undefined, 'off-setting'); } } catch(e) {}
        });
    }
    function _ccIsPresent(status) { return _offCountsOnline || (status || '') !== 'off_community'; }
    function updateOnlineUI(msg, allUsers, source) {
        // 防抖：200ms 内多次调用只执行最后一次，避免 WS 高频推送 + fetchOnlineUsers 并发导致反复横跳
        if (_onlineRenderTimer) clearTimeout(_onlineRenderTimer);
        _onlineRenderTimer = setTimeout(function() {
            _doUpdateOnlineUI(msg, allUsers, source);
        }, 80); // ★ 2026-09-13：200→80ms（状态变化要尽快上屏；去重靠 _cmLastListSig，不靠长防抖）
    }
    function _doUpdateOnlineUI(msg, allUsers, source) {
      try {
        _doUpdateOnlineUIInner(msg, allUsers, source);
      } catch (e) {
        try { console.warn('[online] 渲染失败：' + (e && e.message)); } catch (e2) {}
      }
    }
    function _doUpdateOnlineUIInner(msg, allUsers, source) {
        /* ★★★ 2026-11-13 根治「重复用户」：同一人的编程猫 uid /
           pickcat uuid / ccUid 在服务端可能各占一条连接 → 在源头按 canon 合并。
           下游（在线组/全部用户/历史私聊）全部只看到一个人。 */
        var enriched = _ccDedupeUsers(((msg && msg.users) || []).map(_enrichOnlineUser).filter(function(u) {
            return u && u.nickname && u.nickname !== '?';
        }));
        /* ★ 2026-11-17 在线栏只能来自在线数据：记住最近一次非空在线名单，
           供「全部用户」>ee录重试时复用；绝不把全量名单冒充在线。 */
        try { if (enriched.length) window._lastOnlineUsers = enriched; } catch (e) {}
        // ★ 2026-10-30：「不在社区」不占在线名额。这类人只是挂着 WS 收消息，K4/社区/官网
        //   一个界面都没开，不该出现在「在线 (n)」里。rawUsers 保留完整名单：
        //   ① 供置顶组查状态用（否则被置顶但当前不在社区的人会被误显示成「离线」）
        //   ② 供缓存回放用（重绘时重新过滤，不会把旧名单里的不在社区者又算进在线）
        var rawUsers = enriched;
        // ★ 2026-09-13：若本页刚上报了新状态，期内不允许滞后的旧状态广播把「我」那一行改回去
        //   注意：这一步必须在过滤之前，否则「我」刚切到不在社区时会被过滤掉、
        //   待撤销的旧状态又把我以在线身份放回名单。
        try {
            if (_selfStatusPending && currentUser) {
                if (Date.now() > _selfStatusPending.until) { _selfStatusPending = null; }
                else {
                    var _hitSelf = false;
                    rawUsers = rawUsers.map(function(u) {
                        if (String(u.id) !== String(currentUser.id)) return u;
                        if ((u.status || '') === _selfStatusPending.status) { _hitSelf = true; return u; }
                        var o = {}; for (var k in u) o[k] = u[k];
                        o.status = _selfStatusPending.status;
                        return o;
                    });
                    if (_hitSelf) _selfStatusPending = null;
                }
            }
        } catch(e) {}
        // 在线区直接采用过滤后的名单（WS 推送或首屏 get_online），单一数据源，不再叠加宽限
        /* ★ 2026-11-05 用户实拍「还会显示我自己在线？！」
           真因不是"列表里有我"（2.6.7 一直如此，用来显示自己的状态），
           而是 CC 层下同一个人可能以多个 ID 出现（编程猫 uid / ccUid / pickcat uuid）
           ⇒ 自己或别人被列成两行、并被反复判成"新上线"。
           正解：按 _ccCanon 归一后去重，同一人只保留信息最全的一条。
           注意：_selfStatusPending 那段仍按原始 id 比较，必须在去重之前执行（已满足）。 */
        var users = (function () {
            var byKey = {}, order = [];
            rawUsers.forEach(function (u) {
                if (!u || !_ccIsPresent(u.status)) return;
                var k = _ccCanon(u.id);
                var prev = byKey[k];
                if (!prev) { byKey[k] = u; order.push(k); return; }
                // 同一人多个 ID：保留资料更完整的一条（有头像 / 有 pc 快照 / 有昵称优先）
                function score(x) { return (x.avatar ? 2 : 0) + (x.pc ? 1 : 0) + ((x.nickname && x.nickname.indexOf('用户') !== 0) ? 1 : 0); }
                if (score(u) > score(prev)) byKey[k] = u;
            });
            return order.map(function (k) { return byKey[k]; });
        })();
        var count = users.length;
        // ★ 2026-09-12：缓存最近一次在线列表（供“自身状态乐观更新”用，切标签时立即显示自己的新状态）
        window._cmLastOnlineMsg = { users: rawUsers.slice(), count: count };
        // 服务端已对重复 user_online 去重广播，客户端不再用"在线ID未变"跳过渲染——
        // 否则 allUsers 新增用户/数据更新会被吞掉，导致"所有用户"列表不显示。
        _lastOnlineCount = count;
        _updateBadge();

        // 保存最新的 allUsers 数据，供后续WS广播时使用
        if (allUsers) {
            _lastAllUsers = allUsers.map(_enrichOnlineUser).filter(function(u) {
                return u.nickname && u.nickname !== '?';
            });
        }
        /* ★★★★★ dev310：把【在线名单】也存一份，供 _ccFindUserById 反查。
           头像菜单点的是「在线区」的人，而在线名单来自 WS 广播
           （旧版广播不带三 id）⇒ 菜单里编程猫/pickcat 两行是空的。
           现在服务端 WS 广播已带三 id（dev310），这里缓存下来即可。 */
        try { _lastOnlineUsersFull = rawUsers.slice(); } catch (eOF) {}
        allUsers = (allUsers || _lastAllUsers || []).filter(function(u) {
            return u.nickname && u.nickname !== '?';
        });

        // 用用户列表里的 level 直接填充缓存（不用每个用户都调API）
        var allKnownUsers = users.concat(allUsers || []);
        allKnownUsers.forEach(function(u) {
            if (u && u.level > 0 && !_badgeCache[u.id]) {
                _badgeCache[u.id] = {
                    level: u.level,
                    name: BADGE_NAMES[u.level] || '',
                    imageUrl: BADGE_BASE + BADGE_IMAGES[u.level]
                };
            }
        });
        /* ★★★★★ dev309：把「用户列表里带的 level」也登记到【归一后的键】上。
           徽章缓存原本只按 u.id（ccUid）存，而渲染时可能拿编程猫 uid 来查
           （社区端发消息带的是编程猫 uid，官网端列表带的是 ccUid）
           ⇒ 两端各查各的，都查不到对方那份 ⇒ 「官网发的 shequ 看不到徽章、
           社区发的反之」。
           现在：level>0 时，除了 u.id，再按 _ccCanon(u.id) 存一份，
           两端用同一个归一键就能互相命中。 */
        try {
            allKnownUsers.forEach(function (u) {
                if (!u || !(u.level > 0)) return;
                var _ck = _ccCanon(u.id);
                if (_ck && _ck !== String(u.id) && !_badgeCache[_ck]) {
                    _badgeCache[_ck] = {
                        level: u.level,
                        name: BADGE_NAMES[u.level] || '',
                        imageUrl: BADGE_BASE + BADGE_IMAGES[u.level]
                    };
                }
                /* 反向：编程猫 uid → 也登记到 ccUid 键下 */
                var _alias = _ccAlias[String(u.id)];
                if (_alias && !_badgeCache[_alias]) {
                    _badgeCache[_alias] = {
                        level: u.level,
                        name: BADGE_NAMES[u.level] || '',
                        imageUrl: BADGE_BASE + BADGE_IMAGES[u.level]
                    };
                }
            });
        } catch (eAL) {}

        // ★ 2026-09-19：置顶/免打扰偏好还没读回来 → 补读一次再重绘（否则「刚打开面板就点置顶」看到的状态是旧的）
        if (!_dmPrefsLoaded) {
            _cmLoadDmPrefs(function() { try { window._cmLastListSig = ''; fetchOnlineUsers(); } catch(e) {} });
        }
        // ★ 2026-09-13：数据签名——内容没变化时跳过 DOM 重建（防 5 秒轮询导致的闪烁 / 滚动位置跳动）
        // ★ 2026-10-30：签名同时覆盖 rawUsers —— 置顶组用完整名单渲染，
        //   只算过滤后的 users 会漏掉「被置顶的人切换 不在社区/在线」这类变化。
        var _listSig = rawUsers.map(function(u){ return u.id + ':' + (u.status || '') + ':' + ((u.nickname || '').length) + ':' + ((u.avatar || '').length); }).join('|')
            + '|p' + Object.keys(_dmProfiles).map(function(k){ return k + '.' + ((_dmProfiles[k] && _dmProfiles[k].nickname) || ''); }).join(',')
            + '|c' + count + '|a' + ((allUsers && allUsers.length) || 0)
        // ★ 2026-09-19：置顶/免打扰必须进签名，否则切换后签名不变 → 直接跳过重建 → 「置顶了但没置顶」
        // ★ 2026-10-30 修正：上一行末尾原本误写了一个分号，把整条拼接语句在这里截断，
        //   导致 |c / |dmp / |u 三段被当成独立表达式语句（一元 + 作用在字符串上得 NaN）后丢弃，
        //   等于「置顶/免打扰进签名」这个修复从来没生效过。去掉分号接回原表达式。
        + '|dmp' + Object.keys(_dmPrefs).sort().map(function(k) { var p = _dmPrefs[k] || {}; return k + (p.pin ? 'P' : '') + (p.mute ? 'M' : ''); }).join(',')
            + '|u' + Object.keys(_dmSessions).map(function(k){ return k + '.' + ((_dmSessions[k] && _dmSessions[k].unread) || 0) + '.' + (((_dmSessions[k] && _dmSessions[k].messages) || []).length); }).join(',');
        if (window._cmLastListSig === _listSig) return; // 无变化：跳过重建（缓存与未读已在上面更新）
        window._cmLastListSig = _listSig;
        try { _ccLog('render', 'n=' + count + ' src=' + (source || '-') + ' @' + (IS_CODECHAT_SITE ? 'site' : 'shequ') + (document.getElementById('cm-online-users') ? '' : ' no-el') + ' [' + users.map(function(u) { return u.id + ':' + (u.status || ''); }).join(',').slice(0, 160) + ']'); } catch(e) {}

        var listEl = document.getElementById('cm-online-users');
        if (!listEl) return;
        /* ★★★★★ dev305 修「用户列表一直自动滑到顶部」：
           旧代码直接 listEl.innerHTML = '' 整块重建 ⇒ 滚动位置被重置到顶部。
           而列表签名里含 |u 段（DM 会话的未读数/消息数）—— DM 数据一变签名就变
           ⇒ 列表被反复重建 ⇒ 用户往下滑会被不断弹回顶部。
           修法：重建前后记住/恢复 scrollTop（用户主动往上滚时用 _cmListScrollTop 记住）。 */
        var _keepScroll = true;
        var _prevScrollTop = listEl.scrollTop || 0;
        if (listEl._cmUserScrolled) _prevScrollTop = listEl._cmUserScrolled;
        listEl.innerHTML = '';

        // ★ 2026-09-19：置顶会话单独成组、排在最上面。
        // 之前只是「组内排前」，而且列表签名不含置顶状态 → 点了置顶列表压根不重建，用户看到的就是「置顶了但没置顶」。
        var _pinSet = {};
        Object.keys(_dmPrefs).forEach(function(k) { if (_dmPrefs[k] && _dmPrefs[k].pin) _pinSet[String(k)] = 1; });
        var _pinIds = Object.keys(_pinSet);
        var pinnedHtml = '';
        if (_pinIds.length) {

            _pinIds.forEach(function(uid) {
                // 置顶组查状态必须用完整名单 rawUsers：被置顶的人此刻可能「不在社区」，
                // 若查过滤后的 users 会被误显示成「离线」。
                var ou = rawUsers.find(function(u) { return String(u.id) === String(uid); }) || null;
                var info = ou ? { nickname: ou.nickname || ('用户' + uid), avatar: ou.avatar || '' }
                              : (function() { var i = _getDMContactInfo(uid); return { nickname: (i && i.nickname) || ('用户' + uid), avatar: (i && i.avatar) || '' }; })();
                /* ★ 2026-11-01 CC 层：双绑定用户置顶组也显示双头像（大=焦点社区脸，小=主头像右下角） */
                var _pFaces = ou ? _ccPairFaces(ou) : null;
                if (_pFaces && _pFaces.small) { info = { nickname: _pFaces.nickname || info.nickname, avatar: _pFaces.big.avatar || info.avatar }; }
                var pav = info.avatar ? '<img src="'+_cmSafeImg(_ccAvatarUrl(info.avatar))+'" class="cm-online-avatar">' : '<span class="cm-online-avatar-f"><b class=cm-av-f></b></span>';
                var pavSmall = (_pFaces && _pFaces.small) ? _ccSmallAvatarHtml(_pFaces.small) : '';
                var pavWrap = (pavSmall ? '<span style="position:relative;display:inline-block;flex-shrink:0;">' + pav + pavSmall + '</span>' : pav);
                var ps = _dmSessions[uid];
                var pb = (ps && ps.unread > 0) ? '<span class="cm-dm-badge">' + (ps.unread > 99 ? '99+' : ps.unread) + '</span>' : '';
                /* dev237：置顶组原来压根没拼徽章（badgeIcon 变量都没算）——补上 */
                var pbc = _badgeCache[String(uid)];
                var pBadge = (_showBadge && pbc) ? '<span class="cm-badge-icon" title="'+escHtml(pbc.name)+'" style="'+_badgeStyle+'background-image:url(\''+_cmSafeImg(pbc.imageUrl)+'\');"></span>' : '';
                if (_showBadge && !pbc) fetchBadgeLevel(uid);
                pinnedHtml += '<span class="cm-online-item cm-pinned-item" data-uid="'+escHtml(uid)+'" data-uname="'+escHtml(info.nickname)+'" data-uavatar="'+(info.avatar||'')+'" data-status="'+(ou ? (ou.status || '') : '')+'">' +
                    pavWrap + '<span class="cm-online-name">'+escHtml(info.nickname)+'</span>' + pBadge +
                    '<span style="display:flex;align-items:center;">' +
                    '<span class="cm-pin-mark" title="已置顶">置顶</span>' + pb +
                    '<span style="font-size:8.8px;color:#555;margin-left:2px;">' + (ou ? '<span class="cm-status-dot online"></span>' : '') + (ou ? _cmStatusText(ou.status) : '离线') + '</span></span></span>';
            });
        }

        var onlineHtml = '';
        /* ★★★ 2026-11-08 修「置顶与在线冲突掉」：置顶与在线是独立两栏，
           旧逻辑把置顶的人从在线栏里**剔除**了 → 两栏互斥（置顶一个人从在线栏消失）。
           现在在线栏保留全部在线者（置顶者也在内，带「置顶」角标）。 */
        /* ★★★ 2026-11-08 修「置顶与在线冲突掉」：置顶的人不再重复出现在「在线 (n)」里，
           两栏各自成组、各自标题，互不覆盖。 */
        var _onlineRest = users.filter(function(u) { return !_pinSet[String(u.id)]; });
        if (_onlineRest.length) {
            /* ★ 2026-11-08：删掉这里重复的「在线 (n)」标题——原来就有一个（带折叠功能，在下方）。
               加两个会把「在线」显示两次（用户实拍）。 */
            var _onlineItemsHtml = '';
            _onlineRest.sort(function(a, b) {
                return (_dmIsPinned(b.id) ? 1 : 0) - (_dmIsPinned(a.id) ? 1 : 0);
            });
            _onlineRest.forEach(function(u) {
                if (!u) return;   // ★ 2026-12-20：单个异常用户不得让整条在线栏渲染失败
                _cacheDMProfile(u.id, u.nickname, u.avatar);   // ★ 2026-09-16：顺手缓存联系人资料，给「历史私聊」补全
                /* ★ 2026-11-01 CC 层：在线栏双头像（大=焦点社区脸，小=另一身份；昵称取大头像身份） */
                var _uFaces = _ccPairFaces(u);
                var _bigAv = (_uFaces.big && _uFaces.big.avatar) || u.avatar || '';
                var _uNick = (_uFaces.nickname) || u.nickname || '?';
                var av = _bigAv ? '<img src="'+_cmSafeImg(_ccAvatarUrl(_bigAv))+'" class="cm-online-avatar">' : '<span class="cm-online-avatar-f"><b class=cm-av-f></b></span>';
                var avSmall = _ccSmallAvatarHtml(_uFaces.small);
                var b = '';
                var s = _dmSessions[u.id];
                if (s && s.unread > 0) b = '<span class="cm-dm-badge">'+(s.unread > 99 ? '99+' : s.unread)+'</span>';
                var cached = _badgeCache[u.id];
                var showIcon = _showBadge && cached;
                var badgeIcon = showIcon ? '<span class="cm-badge-icon" title="'+escHtml(cached.name)+'" style="'+_badgeStyle+'background-image:url(\''+_cmSafeImg(cached.imageUrl)+'\');"></span>' : '';
                // ★ 2026-09-12：状态文案统一中文化（'online' 之前直接渲染成英文 "online"）
                var statusText = _cmStatusText(u.status);
                _onlineItemsHtml += '<span class="cm-online-item" data-uid="'+u.id+'" data-uname="'+escHtml(_uNick)+'" data-uavatar="'+(_bigAv||'')+'" data-status="'+(u.status||'')+'">' +
                    '<span style="position:relative;display:inline-block;flex-shrink:0;">' + av + avSmall + '</span>' +
                    '<span class="cm-online-name">'+escHtml(_uNick)+'</span>' + badgeIcon +
                    '<span style="display:flex;align-items:center;">' + (_dmIsPinned(u.id) ? '<span class="cm-pin-mark" title="已置顶">置顶</span>' : '') + b + '<span style="font-size:8.8px;color:#555;margin-left:2px;"><span class="cm-status-dot online"></span>'+statusText+'</span></span></span>';
                /* ★ dev237：这行注释对应的代码【一直没写】—— WS 名单不带 level 的
                   在线用户永远进不了缓存 ⇒ 在线栏徽章全空。补上：
                   缓存没有 → 异步查 API，回来后 _refreshBadgeUI 把徽章插进 DOM */
                if (_showBadge && !_badgeCache[u.id]) fetchBadgeLevel(u.id);
            });
            onlineHtml = _onlineItemsHtml;   // ★ 2026-10-15：整栏收缩由最外层 group 统一控制，这里不再单独包
        } else {
            onlineHtml = '<div class="cm-online-empty">暂无人在线</div>';
        }

        var historyHtml = '';
        var historyUsers = [];
        /* ★★★ 2026-11-10 修「历史私聊重复显示同一人 / 记不住」：
           legacy uid 与 ccUid 是两个 _dmSessions key（多设备/双身份更明显）→ 同一人出现两个头像。
           渲染前按【同人】(_ccSamePerson) 归并：同一人只留一个条目（取在线/消息全的 id）；
           历史只收【不在线】的人（在线的已在在线栏，不重复）。 */
        var _histSeen = [];
        var _onlineIds = {};
        (users || []).forEach(function(u) { _onlineIds[String(u.id)] = 1; });
        /* ★★★ 2026-11-16 权威名单：后端 /api/cc/dm-sessions 直接采用
           （服务端按 ccUid 归一、同人只一条、永远不含自己）；本地只兜底。 */
        var _histApi = window.__ccDmSessions || null;
        if (_histApi && _histApi.length) {
            _histApi.forEach(function (g0) {
                if (!g0 || !g0.peerUid) return;
                if (currentUser && _ccIsMe(g0.peerUid)) return;
                _histSeen.push({ repId: String(g0.peerUid), lastTime: g0.lastTime || 0, count: g0.count || 0, api: g0 });
            });
        } else {
        Object.keys(_dmSessions).forEach(function(uid) {
            var sess = _dmSessions[uid];
            if (!sess || !(sess.messages || []).length) return;
            if (_pinSet[uid]) return;
            if (currentUser && _ccIsMe(uid)) return;   /* 历史里绝不显示自己 */
            var _grp = null;
            for (var _hi = 0; _hi < _histSeen.length; _hi++) {
                if (_ccSamePerson(_histSeen[_hi].repId, uid) || String(_histSeen[_hi].repId) === String(uid)) { _grp = _histSeen[_hi]; break; }
            }
            var _lm = sess.messages[sess.messages.length - 1];
            var _lt = _lm ? (_lm.time || 0) : 0;
            if (_grp) {
                _grp.count += sess.messages.length;
                if (_lt > _grp.lastTime) _grp.lastTime = _lt;
                if (!_onlineIds[String(_grp.repId)] && _onlineIds[String(uid)]) _grp.repId = uid;
                return;
            }
            _histSeen.push({ repId: uid, lastTime: _lt, count: sess.messages.length });
        });
        }
        _histSeen.forEach(function (g) {
            if (_pinSet[g.repId]) return;
            /* ★★★ 2026-11-10 修「私聊过但历史记不住」：旧逻辑把【在线的人】排除出历史，
               会话 key 统一成 ccUid 后匹配成功 → 刚聊完的人只要在线就从历史消失（用户：记不住）。
               现在：历史私聊 = 聊天过的人名单，有消息就进，不再按在线状态过滤。 */
            historyUsers.push({ id: g.repId, lastTime: g.lastTime, api: g.api || null });
        });
        historyUsers.sort(function(a, b) {
            var _pa = _dmIsPinned(a.id) ? 1 : 0, _pb = _dmIsPinned(b.id) ? 1 : 0;
            if (_pa !== _pb) return _pb - _pa;
            return b.lastTime - a.lastTime;
        });
        if (historyUsers.length) {
            historyHtml += '<div class="cm-section-label cm-section-label-history">历史私聊</div>';
            historyUsers.forEach(function(h) {
                var uid = h.id;
                var info = (h.api && h.api.nickname) ? { nickname: h.api.nickname, avatar: h.api.avatar || '' } : _getDMContactInfo(uid);
                // 如果DM缓存找不到，从allUsers补充
                if (info.nickname === '?' && allUsers) {
                    var found = allUsers.find(function(u) { return String(u.id) === uid; });
                    if (found && found.nickname) info = { nickname: found.nickname, avatar: found.avatar || '' };
                }
                /* ★ 2026-11-01 CC 层：历史私聊双头像（若该用户在线名单里有 pc 资料） */
                /* ★ dev342：历史私聊双头像不再只依赖在线名单 —— 不在线的人从
                   全部用户名单(allUsers/_allUsersCache)兜底，保证每个人都能显示双头像 */
                var _hRaw = (typeof rawUsers !== 'undefined' ? rawUsers : []).find(function(u) { return String(u.id) === String(uid); }) || null;
                if (!_hRaw) {
                    var _pools = [].concat(allUsers || [], _allUsersCache || []);
                    _hRaw = _pools.find(function(u) { return u && String(u.id) === String(uid); }) || null;
                }
                var _hFaces = _hRaw ? _ccPairFaces(_hRaw) : null;
                if (_hFaces && _hFaces.small) { info = { nickname: _hFaces.nickname || info.nickname, avatar: _hFaces.big.avatar || info.avatar }; }
                var hSmall = (_hFaces && _hFaces.small) ? _ccSmallAvatarHtml(_hFaces.small, 12) : '';
                var av = info.avatar ? '<img src="'+_cmSafeImg(_ccAvatarUrl(info.avatar))+'" class="cm-online-avatar">' : '<span class="cm-online-avatar-f"><b class=cm-av-f></b></span>';
                var b = '';
                var s = _dmSessions[uid];
                if (s && s.unread > 0) b = '<span class="cm-dm-badge">'+(s.unread > 99 ? '99+' : s.unread)+'</span>';
                var badgeIcon = _showBadge && _badgeCache[uid] ? '<span class="cm-badge-icon" title="'+escHtml(_badgeCache[uid].name)+'" style="'+_badgeStyle+'background-image:url(\''+_cmSafeImg(_badgeCache[uid].imageUrl)+'\');"></span>' : '';
                historyHtml += '<span class="cm-online-item cm-history-item" data-uid="'+uid+'" data-uname="'+escHtml(info.nickname)+'" data-uavatar="'+(info.avatar||'')+'">' +
                    (hSmall ? '<span style="position:relative;display:inline-block;flex-shrink:0;">' + av + hSmall + '</span>' : av) + '<span class="cm-online-name">'+escHtml(info.nickname)+'</span>' + badgeIcon +
                    '<span style="display:flex;align-items:center;">' + (_dmIsPinned(uid) ? '<span class="cm-pin-mark" title="已置顶">置顶</span>' : '') + b + '</span></span>';
                if (_showBadge) fetchBadgeLevel(uid);
            });
        }

                // ★ 2026-09-16：全部用户 → 「可折叠 + 可搜索」目录（默认折叠；点击用户跳官网主页）
        var allUsersHtml = '';
        var _auTotal = 0;
        /* ★ 2026-11-13：WS 先到、HTTP 名单还没到时，把已知在线人也当目录兜底，
           并自动重试一次（以前缓存为空就整栏消失且不再出现）。 */
        var _auMerged = _ccDedupeUsers([].concat(allUsers || [], _allUsersCache || [], enriched || []));
        var _auSrc = _auMerged.length ? _auMerged : null;
        if (!_allUsersCache && !window._auRetryInflight) {
            window._auRetryInflight = true;
            setTimeout(function () {
                window._auRetryInflight = false;
                try {
                    chrome.runtime.sendMessage({ type: 'get_all_users' }, function (resp) {
                        var us = (resp && resp.users) || [];
                        if (us.length) {
                            _allUsersCache = us; _allUsersFetchedAt = Date.now();
                            /* ★★★ 根治「在线栏突然显示 22 个在线」：旧代码把全量用户名单
                               当 msg.users 传进去 → 在线栏把所有注册用户畢成在线。
                               现在：在线栏用最近真实在线名单，全量名单只进目录。 */
                            var _lo = window._lastOnlineUsers || [];
                            /* 有真实在线名单才重绘在线栏；没有就只补目录，
                               绝不用空数组把现有在线栏清成空白 */
                            if (_lo.length) {
                                updateOnlineUI({ users: _lo, count: _lo.length }, us, 'retry');
                            } else {
                                _allUsersCache = us;
                                try { if (_allUsersExpanded) _renderAllUsersList(); } catch (e) {}
                            }
                        }
                    });
                } catch (e) {}
            }, 1500);
        }
        /* ★ 未登录（currentUser 为 null）时不渲染「全部用户」块 ——
           该块要用 currentUser.id 排除自己，空会话下会抛 TypeError 中断整个面板。 */
        if (_auSrc && _auSrc.length && !currentUser) {
            _auSrc = null;
        }
        if (_auSrc && _auSrc.length) {
            if (allUsers && allUsers.length) { _allUsersCache = _ccDedupeUsers([].concat(_allUsersCache || [], allUsers)); _allUsersFetchedAt = Date.now(); }
            /* 未登录时 currentUser 为 null —— 不能直接读 .id，否则整个面板渲染中断 */
            var _myId = (currentUser && currentUser.id != null) ? String(currentUser.id) : '';
            _auTotal = _auSrc.filter(function(u) { return !_myId || String(u.id) !== _myId; }).length;
            allUsersHtml = '<div class="cm-au-wrap" id="cm-au-wrap">' +
                '<div class="cm-au-head" id="cm-au-head"><span class="cm-au-title">全部用户 (' + _auTotal + ')</span>' +
                '<svg class="cm-au-chev" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"></polyline></svg></div>' +
                '<div class="cm-au-body" id="cm-au-body" style="display:none">' +
                '<div class="cm-au-search"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="11" cy="11" r="7"></circle><line x1="16.5" y1="16.5" x2="21" y2="21"></line></svg>' +
                '<input id="cm-au-search" type="text" placeholder="搜索昵称或 ID" value="' + escHtml(_allUsersQuery) + '"></div>' +
                '<div class="cm-au-list" id="cm-au-list"></div></div></div>';
        }
        // ★ 2026-10-15：整栏收缩 —— 标题行「在线 (n)」带一个小 ▲ 按钮（SVG 三角，不用 emoji），
        //   置顶 / 在线 / 历史私聊 / 全部用户 四个区块全部收进一个 group，收起后只留这行标题，下面全是消息区。
        /* ★★★ 2026-11-08（用户要求）：置顶独立组 + 在线独立组，两个区域。 */
        var _pinGroup = '';
        if (_pinIds.length) {
            _pinGroup = '<div class="cm-section-label cm-section-label-pin">置顶 (' + _pinIds.length + ')</div><div class="cm-sec-group" id="cm-pinned-sec-group">' + pinnedHtml + '</div>';
        }
        listEl.innerHTML =
            _pinGroup +
            '<div class="cm-section-label cm-section-label-online'+(_onlineCollapsed ? ' cm-sec-collapsed' : '')+'" id="cm-online-sec-label">在线 ('+users.length+')'+
            '<span class="cm-sec-toggle" id="cm-online-sec-toggle" role="button" tabindex="0" title="'+(_onlineCollapsed ? '展开上方名单' : '收起上方名单')+'" aria-expanded="'+(_onlineCollapsed ? 'false' : 'true')+'">'+
            '<svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 14 12 8 18 14"></polyline></svg></span></div>'+
            '<div class="cm-sec-group'+(_onlineCollapsed ? ' cm-sec-collapsed' : '')+'" id="cm-online-sec-group">'+onlineHtml+historyHtml+allUsersHtml+'</div>';
        _mountAllUsersBlock();   // 挂上「全部用户」目录的折叠/搜索交互
        _mountOnlineSecToggle(); // ★ 2026-10-15：挂上整栏的小 ▲ 收缩开关
        /* ★★★★★ dev305 修「用户列表一直自动滑到顶部」：
           整块 innerHTML 重建会把滚动位置重置到顶部。
           列表签名里含 |u 段（DM 会话未读数/消息数）⇒ DM 数据一变签名就变
           ⇒ 列表被反复重建 ⇒ 用户往下滑会被不断弹回顶部。
           现在重建后恢复原滚动位置（用户主动滚动过时以用户的位置为准）。 */
        if (_keepScroll) {
            try { listEl.scrollTop = _prevScrollTop; } catch (e) {}
        }
    }

    // ★ 2026-10-15：整栏收缩开关（小 ▲）。控制 #cm-online-users 里除标题行外的全部内容
    //   （置顶 / 在线 / 历史私聊 / 全部用户）。点击只改 class，不重渲染、不持久化——
    //   默认展开，刷新/重开面板回展开；本次会话内重渲染（WS 推送刷列表）靠内存态保持。
    function _mountOnlineSecToggle() {
        var btn = document.getElementById('cm-online-sec-toggle');
        if (!btn) return;
        var _apply = function() {
            var lb = document.getElementById('cm-online-sec-label');
            var gp = document.getElementById('cm-online-sec-group');
            if (lb) lb.classList.toggle('cm-sec-collapsed', _onlineCollapsed);
            if (gp) gp.classList.toggle('cm-sec-collapsed', _onlineCollapsed);
            btn.title = _onlineCollapsed ? '展开上方名单' : '收起上方名单';
            btn.setAttribute('aria-expanded', _onlineCollapsed ? 'false' : 'true');
        };
        btn.onclick = function(e) {
            e.stopPropagation();
            _onlineCollapsed = !_onlineCollapsed;
            _apply();
        };
        btn.onkeydown = function(e) {
            if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); btn.onclick(e); }
        };
    }

    // ===== 全部用户目录（折叠 / 搜索 / 跳官网主页）=====
    function _mountAllUsersBlock() {
        var wrap = document.getElementById('cm-au-wrap');
        if (!wrap) return;
        var head = document.getElementById('cm-au-head');
        var body = document.getElementById('cm-au-body');
        var cont = document.getElementById('cm-online-users');
        if (!head || !body) return;
        head.onclick = function() {
            _allUsersExpanded = !_allUsersExpanded;
            wrap.classList.toggle('cm-au-open', _allUsersExpanded);
            if (cont) cont.classList.toggle('cm-au-host-open', _allUsersExpanded);
            body.style.display = _allUsersExpanded ? '' : 'none';
            if (_allUsersExpanded) {
                _renderAllUsersList();
                if (Date.now() - _allUsersFetchedAt > 300000) _reloadAllUsers();   // 数据超过 5 分钟悄悄刷一次
            }
        };
        if (!_allUsersExpanded) return;
        wrap.classList.add('cm-au-open');
        if (cont) cont.classList.add('cm-au-host-open');
        body.style.display = '';
        var inp = document.getElementById('cm-au-search');
        if (inp) {
            inp.oninput = function() { _allUsersQuery = inp.value || ''; _allUsersShown = 20; _renderAllUsersList(); };
            inp.onclick = function(e) { e.stopPropagation(); };
        }
        _renderAllUsersList();
    }

    function _renderAllUsersList() {
        var listEl = document.getElementById('cm-au-list');
        if (!listEl) return;
        var q = String(_allUsersQuery || '').trim().toLowerCase();
        var arr = (_allUsersCache || []).filter(function(u) { return String(u.id) !== String(currentUser.id); });
        if (q) {
            arr = arr.filter(function(u) {
                return String(u.nickname || '').toLowerCase().indexOf(q) >= 0 || String(u.id).indexOf(q) >= 0;
            });
        }
        arr = arr.slice().sort(function(a, b) {
            var oa = _onlineIds[String(a.id)] ? 0 : 1, ob = _onlineIds[String(b.id)] ? 0 : 1;
            if (oa !== ob) return oa - ob;
            return String(a.nickname || '').localeCompare(String(b.nickname || ''), 'zh-Hans-CN');
        });
        if (!arr.length) {
            listEl.innerHTML = '<div class="cm-au-empty">' + (q ? '没有匹配的用户' : '暂无用户') + '</div>';
            return;
        }
        var show = arr.slice(0, _allUsersShown);
        var html = '';
        show.forEach(function(u) {
            var online = !!_onlineIds[String(u.id)];
            /* ★ dev340：必须过 _ccAvatarUrl —— pickcat 原始 URL 直连会被
               ERR_BLOCKED_BY_RESPONSE.NotSameOrigin（上游 CORP 头）拦截成破图 */
            /* ★ dev342：全部用户也像在线一样显示双头像（CSS 一致） */
            var _auFaces = _ccPairFaces(u);
            var _auBig = (_auFaces.big && _auFaces.big.avatar) || u.avatar || '';
            var _auNick = _auFaces.nickname || u.nickname || '?';
            var av = _auBig ? '<img src="'+_cmSafeImg(_ccAvatarUrl(_auBig))+'" class="cm-online-avatar">' : '<span class="cm-online-avatar-f"><b class=cm-av-f></b></span>';
            var avSmall = _auFaces.small ? _ccSmallAvatarHtml(_auFaces.small, 12) : '';
            var avWrap = avSmall ? '<span style="position:relative;display:inline-block;flex-shrink:0;">'+av+avSmall+'</span>' : av;
            var badgeIcon = _showBadge && _badgeCache[u.id] ? '<span class="cm-badge-icon" title="'+escHtml(_badgeCache[u.id].name)+'" style="'+_badgeStyle+'background-image:url(\''+_cmSafeImg(_badgeCache[u.id].imageUrl)+'\');"></span>' : '';
            html += '<div class="cm-au-item" data-uid="'+u.id+'" data-uname="'+escHtml(_auNick)+'" data-uavatar="'+(_auBig||'')+'" title="打开 TA 的 CodeChat 主页">' +
                avWrap + '<span class="cm-au-name">'+escHtml(_auNick)+'</span>' + badgeIcon +
                '<span class="cm-au-st">' + (online ? '<span class="cm-status-dot online"></span>在线' : '<span class="cm-status-dot offline"></span>离线') + '</span>' +
                '<svg class="cm-au-go" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"></path><polyline points="15 3 21 3 21 9"></polyline><line x1="10" y1="14" x2="21" y2="3"></line></svg>' +
                '</div>';
            if (_showBadge) fetchBadgeLevel(u.id);
        });
        if (arr.length > show.length) {
            html += '<div class="cm-au-more" id="cm-au-more">显示更多（还有 ' + (arr.length - show.length) + ' 人）</div>';
        }
        listEl.innerHTML = html;
        var more = document.getElementById('cm-au-more');
        if (more) more.onclick = function(e) { e.stopPropagation(); _allUsersShown += 40; _renderAllUsersList(); };
        listEl.onclick = function(e) {
            var it = e.target.closest('.cm-au-item');
            if (!it) return;
            var uid = it.getAttribute('data-uid');
            if (!uid) return;
            window.open(CC_SERVER + '/user/' + encodeURIComponent(uid), '_blank');
        };
    }

    function _reloadAllUsers() {
        try {
            chrome.runtime.sendMessage({ type: 'get_all_users' }, function(r) {
                if (chrome.runtime.lastError) return;
                if (r && r.users && r.users.length) {
                    _allUsersCache = r.users;
                    _allUsersFetchedAt = Date.now();
                    if (_allUsersExpanded) _renderAllUsersList();
                }
            });
        } catch(e) {}
    }


    function fetchOnlineUsers() {
        try {
            chrome.runtime.sendMessage({ type: 'get_online' }, function(resp) {
                if (!resp) _ccLog('pollErr', 'get_online no resp');
                var onlineUsers = (resp && resp.users) || [];
                // 首屏：仅同步在线集合，不弹通知（避免一开面板就狂弹“XX上线”）
                // ★ 2026-10-30：「不在社区」不进在线集合，与在线栏同一口径
                var nowIds = {};
                // ★ 2026-11-05：必须与 checkNewOnlineUsers 同一口径（_ccCanon 归一）。
                //   以前这里用 String(u.id)、WS 那边另一种写法 ⇒ 两边交替覆盖 _onlineIds
                //   ⇒ 同一个人每次同步都被当成「新上线」，toast 无限弹。
                onlineUsers.forEach(function(u) { if (u && u.id && _ccIsPresent(u.status)) nowIds[_ccCanon(u.id)] = true; });
                _onlineIds = nowIds;
                window._ccOnlineQuietUntil = Date.now() + 6000;   // 首屏拉取后静默一轮
                /* 立刻渲染，但带上已有的全量资料缓存：
                   —— 不能等 get_all_users，否则「通知先到、面板后渲染」；
                   —— 也不能传 null，否则列表里会出现「?」「未知用户」这类占位名。
                   资料没到时先合并本地缓存，拿到后再补一次。 */
                var _auNow = _allUsersCache && _allUsersCache.length ? _allUsersCache : null;
                try {
                    updateOnlineUI({ users: onlineUsers, count: (resp && resp.count) || onlineUsers.length }, _auNow, 'poll');
                } catch (e1) {}
                chrome.runtime.sendMessage({ type: 'get_all_users' }, function(userResp) {
                    var allUsers = (userResp && userResp.users) || null;
                    if (!allUsers || !allUsers.length) return;
                    try {
                        _allUsersCache = _ccDedupeUsers([].concat(_allUsersCache || [], allUsers));
                        _allUsersFetchedAt = Date.now();
                        updateOnlineUI({ users: onlineUsers, count: (resp && resp.count) || onlineUsers.length }, allUsers, 'poll');
                    } catch (e2) {}
                });
            });
        } catch(e) {}
    }

    // ★ 2026-09-23：实现在 collab-shared.js（与 kitten4-collab.js 共用一份，避免改一处漏一处）
    function escHtml(s) { return window.CCShared.escHtml(s); }

    // ===== 等级头衔 =====
    function getBadgeHtml(userId) {
        if (!_showBadge) return '';
        var info = _badgeCache[userId];
        if (!info) {
            // 还没缓存，触发异步获取
            fetchBadgeLevel(userId);
            return '';
        }
        return '<span class="cm-badge-icon" title="' + escHtml(info.name) + '" style="' + _badgeStyle + 'background-image:url(\'' + _cmSafeImg(info.imageUrl)+'\');"></span>';
    }

    /* ★ 2026-11-01 CC 层：PICKCAT 等级徽章（Lv N 芯片，蓝描边，与编程猫徽章体系区分）。
       数据源：在线名单 u.pc.level（服务器随双资料快照下发）→ _pcLevelCache 持久化。 */
    var _pcLevelCache = {};
    try {
        chrome.storage.local.get(['pc_level_cache'], function (r) {
            if (r && r.pc_level_cache) _pcLevelCache = r.pc_level_cache || {};
        });
    } catch (e) {}
    function _pcLevelSet(uid, lv) {
        uid = String(uid || ''); lv = Number(lv);
        if (!uid || !Number.isFinite(lv)) return;
        if (_pcLevelCache[uid] === lv) return;
        _pcLevelCache[uid] = lv;
        try { chrome.storage.local.set({ pc_level_cache: _pcLevelCache }); } catch (e) {}
    }
    function _pcBadgeHtml(userId, msg) {
        if (!_showBadge) return '';
        /* ★★ 2026-11-08 修「气泡等级错误/勋章没有」：
           优先用消息自带的权威数据（服务器直接问 pickcat API 拉的 level.current + badges）；
           缓存的 _pcLevelCache 曾被插件上报的【编程猫】等级污染（Lv2 的来历），只兜底。 */
        var _m = msg || {};
        var lv = (_m.senderPcLevel != null) ? _m.senderPcLevel : _pcLevelCache[String(userId || '')];
        var html = '';
        if (lv != null) {
            html = '<span class="cc-lvlchip-pickcat" title="PICKCAT Lv' + escHtml(lv) + '" style="display:inline-flex;align-items:center;height:15px;padding:0 6px;margin-left:5px;border-radius:8px;font-size:9.5px;font-weight:800;color:#fff;background:#1d4ed8;vertical-align:middle;line-height:1;flex:none;">Lv' + escHtml(lv) + '</span>';
        }
        var _bd = _m.senderPcBadge;
        if (_bd && _bd.url) {
            var _bu = _ccAvatarUrl(_bd.url);
            html += '<img src="' + _cmSafeImg(_bu) + '" title="' + escHtml(_bd.name || 'PICKCAT 勋章') + '" style="height:15px;width:15px;margin-left:5px;vertical-align:middle;border-radius:4px;object-fit:contain;flex:none;">';
        }
        return html;
    }

    // WS 连接状态指示灯：connected=绿 / connecting=黄 / disconnected=红
    function updateWsStatusIndicator(status) {
        try { _ccLog('wsdot', status); } catch(e) {}
        var dot = document.getElementById('cm-ws-dot');
        if (!dot) return;
        if (status === 'connected') { dot.style.background = '#2ecc71'; dot.title = '已连接'; }
        else if (status === 'connecting') { dot.style.background = '#f0ad4e'; dot.title = '连接中…'; }
        else { dot.style.background = '#e74c3c'; dot.title = '已断开，正在重连…'; }
    }

    var _badgeInflight = {}; // userId -> true，防止并发重复请求
    function _applyBadgeLevel(userId, lv) {
        if (lv >= 0 && lv < BADGE_NAMES.length && BADGE_IMAGES[lv]) {
            _badgeCache[userId] = {
                level: lv,
                name: BADGE_NAMES[lv],
                imageUrl: BADGE_BASE + BADGE_IMAGES[lv]
            };
            _refreshBadgeUI(userId);
            return true;
        }
        return false;
    }
    // SW 被杀导致通道关闭时，直接读 background 写入的持久缓存兜底
    function _fallbackBadgeFromCache(userId) {
        try {
            chrome.storage.local.get('cm_badge_cache', function(r) {
                var cache = (r && r.cm_badge_cache) || {};
                var c = cache[String(userId)];
                if (c && typeof c.level === 'number') _applyBadgeLevel(userId, c.level);
            });
        } catch(e) {}
    }
    function fetchBadgeLevel(userId, _retried) {
        if (_badgeInflight[userId]) return;
        _badgeInflight[userId] = true;
        try {
            chrome.runtime.sendMessage({ type: 'get_user_badge', userId: userId }, function(resp) {
                _badgeInflight[userId] = false;
                if (chrome.runtime.lastError) {
                    // SW 可能被杀/休眠：静默 fallback 到本地缓存，1200ms 后重试一次唤醒
                    _fallbackBadgeFromCache(userId);
                    if (!_retried) setTimeout(function() { fetchBadgeLevel(userId, true); }, 1200);
                    return;
                }
                if (resp && _applyBadgeLevel(userId, resp.level)) {
                    // 获取到有效等级 → 更新本地并同步服务器（修复竞态：避免写入 level=0）
                    if (currentUser && String(currentUser.id) === String(userId)) {
                        currentUser.badgeLevel = resp.level;
                    }
                    syncLevelToServer();
                } else {
                    // 返回 0 或无效：读缓存看是否有更好的历史值
                    _fallbackBadgeFromCache(userId);
                    /* ★★★★★ dev309【官网端拿不到编程猫 cookie ⇒ 徽章永远查不到】
                       官网（codechat.com.cn）没有编程猫 cookie，
                       background 的 get_user_badge 查官方 honor 接口必然失败。
                       但服务端 users.json 里【已经存了每个人的编程猫等级 level】！
                       （/api/codemao/users 返回 level 字段，实测有值）
                       ⇒ 官网端直接用列表里的 level 即可，不必查外部接口。

                       修法：官网端查徽章失败时，回落到【用户列表里带的 level】。 */
                    try {
                        var _fromList = _ccLevelFromUserLists(userId);
                        if (_fromList > 0) { _applyBadgeLevel(userId, _fromList); return; }
                    } catch (eFL) {}
                }
            });
        } catch(e) {
            _badgeInflight[userId] = false;
            // 不 console.error 刷屏（Extension context invalidated 时静默即可，用户刷新页面后自动恢复）
            _fallbackBadgeFromCache(userId);
        }
    }

    /* ★ dev309：按 id（任意形式）在已加载的用户列表里找人。
       服务端 /api/codemao/users 现在带 bcmId/pcUuid/ccUid，
       所以能按 ccUid 或编程猫 uid 双向找到同一个人。 */
    function _ccFindUserById(idStr) {
        try {
            var id = String(idStr || '');
            if (!id) return null;
            var canon = _ccCanon(id);
            var pools = [ _lastAllUsers || [], _allUsersCache || [], _lastOnlineUsersFull || [], (window._cmLastOnlineMsg && window._cmLastOnlineMsg.users) || [] ];
            for (var p = 0; p < pools.length; p++) {
                var arr = pools[p] || [];
                for (var i = 0; i < arr.length; i++) {
                    var u = arr[i];
                    if (!u || !u.id) continue;
                    var uid = String(u.id);
                    if (uid === id) return u;
                    if (canon && _ccCanon(uid) === canon) return u;
                    /* 编程猫 uid 形式：列表里 legacyUid/bcmId 匹配 */
                    if (u.legacyUid && String(u.legacyUid) === id) return u;
                    if (u.bcmId && String(u.bcmId) === id) return u;
                    if (u.ccUid && String(u.ccUid) === id) return u;
                }
            }
            return null;
        } catch (e) { return null; }
    }

    /* ★★★★★ dev309【从已加载的用户列表里取编程猫等级】
       官网端（codechat.com.cn）没有编程猫 cookie ⇒
       background 查官方 honor 接口必然失败 ⇒ 徽章永远查不到。
       但服务端 users.json 里已经存了每个人的编程猫等级（/api/codemao/users 的 level 字段）。
       这里从内存里的用户列表按【归一后的 id】查出来，作为兜底。 */
    function _ccLevelFromUserLists(userId) {
        try {
            var id = String(userId || '');
            if (!id) return 0;
            var canon = _ccCanon(id);
            var pools = [ _lastAllUsers || [], _allUsersCache || [], _lastOnlineUsersFull || [], (window._cmLastOnlineMsg && window._cmLastOnlineMsg.users) || [] ];
            for (var p = 0; p < pools.length; p++) {
                var arr = pools[p] || [];
                for (var i = 0; i < arr.length; i++) {
                    var u = arr[i];
                    if (!u) continue;
                    var uid = String(u.id || '');
                    if (!uid) continue;
                    if (uid === id || (canon && _ccCanon(uid) === canon)) {
                        if (u.level > 0) return u.level;
                    }
                }
            }
            /* 再看徽章缓存里有没有归一后的那份 */
            var keys = [id, canon].filter(Boolean);
            for (var k = 0; k < keys.length; k++) {
                var info = _badgeCache[keys[k]];
                if (info && info.level > 0) return info.level;
            }
            return 0;
        } catch (e) { return 0; }
    }

    function _refreshBadgeUI(userId) {
        if (!userId) return;
        /* dev237b：调用方可能传数字 id（在线区 u.id），而 data-uid 属性读回来是
           字符串 ⇒ 下面 === 恒 false ⇒ 徽章插不进 DOM。统一归一为字符串。 */
        userId = String(userId);
        var info = _badgeCache[userId];
        // 刷新在线列表中的头衔
        var items = document.querySelectorAll('.cm-online-item');
        var found = 0;
        items.forEach(function(item) {
            if (item.getAttribute('data-uid') === userId) {
                found++;
                var badgeEl = item.querySelector('.cm-badge-icon');
                if (!badgeEl) {
                    var nameEl = item.querySelector('.cm-online-name');
                    if (nameEl) {
                        var info = _badgeCache[userId];
                        if (info) {
                            var span = document.createElement('span');
                            span.className = 'cm-badge-icon';
                            span.title = info.name;
                            span.style.cssText = _badgeStyle + 'background-image:url(\'' + _cmSafeImg(info.imageUrl)+'\');';
                            nameEl.after(span);
                        }
                    }
                } else {
                    /* dev238：模板渲染出的旧元素可能被引号 bug 弄坏过 ⇒ 无条件重设 */
                    badgeEl.style.cssText = _badgeStyle + 'background-image:url(\'' + _cmSafeImg(info.imageUrl) + '\');';
                    badgeEl.title = info.name;
                }
            }
        });
        /* ★ 2026-10-17：补刷消息气泡里的头衔 —— 原来只刷在线列表，
           别人的徽章异步取回后气泡永远不补（自己登录时就进缓存所以看得到，别人全空）。 */
        if (info) {
            document.querySelectorAll('.cm-msg-name[data-cm-uid="' + String(userId).replace(/[^0-9A-Za-z_-]/g, '') + '"]').forEach(function(nameEl) {
                /* ★★ 2026-11-07 修「Lv1+潜力新星双张」：pickcat 身份发的气泡已挂 pickcat Lv 芯片，
                   绝不能再补社区徽章（同一人两个身份的等级体系不同，混插=双张）。 */
                if (nameEl.getAttribute('data-ccprov') === 'pickcat') return;
                if (!nameEl.querySelector('.cm-badge-icon') && info.imageUrl) {
                    var bspan = document.createElement('span');
                    bspan.className = 'cm-badge-icon';
                    bspan.title = info.name;
                    bspan.style.cssText = _badgeStyle + 'background-image:url(\'' + _cmSafeImg(info.imageUrl)+'\');';
                    /* ★ 2026-12-19：徽章插在来源小图标之前，和首次渲染顺序一致；空图标（Lv0/Lv1 无图标）不插空占位 */
                    var _si = nameEl.querySelector('.cm-src-icon');
                    if (_si) nameEl.insertBefore(bspan, _si); else nameEl.appendChild(bspan);
                }
            });
        }
    }

    function toggleBadgeSetting() {
        _showBadge = !_showBadge;
        try { chrome.storage.local.set({ cm_show_badge: _showBadge }); } catch(e) {}
        // 刷新当前聊天界面
        if (_activeDMUserId) {
            var targetUser = { id: _activeDMUserId };
            var info = _getDMContactInfo(_activeDMUserId);
            targetUser.nickname = info.nickname;
            targetUser.avatar = info.avatar;
            _renderDMPanel(targetUser);
        } else {
            _renderMainChat();
        }
        fetchOnlineUsers();
        showToast(_showBadge ? '已显示用户等级' : '已隐藏用户等级');
    }
    // ★ 2026-09-16：缓存/补全联系人资料（修“历史私聊显示 ?”）
    function _cacheDMProfile(uid, nickname, avatar) {
        if (!uid || _isPlaceholderNick(nickname)) return;
        // ★ CC 层 v2 防污染：绝不把"我自己的资料"写进别人 uid 的缓存（全是我头像 bug 的写入口）
        if (currentUser && _ccIsMe(uid) && String(uid) !== String(currentUser.id)) return;
        if (_ccState.ccUid && String(uid) === String(_ccState.ccUid)) {
            var myNick = (currentUser && currentUser.nickname) || '';
            if (nickname === myNick && myNick) return;
        }
        var cur = _dmProfiles[String(uid)] || {};
        if (cur.nickname === nickname && (cur.avatar || '') === (avatar || '')) return;
        /* ★ 2026-11-13 修「头像丢失」：空字段不再覆盖已有头像/昵称 */
        var _old = _dmProfiles[String(uid)] || {};
        /* ★★★★★ dev307：保留已有的三 id（bcmId/pcUuid/ccUid）。
           旧代码整个替换掉 _dmProfiles[uid] ⇒ 之前存的 profileView 三 id 被抹掉
           ⇒ 头像菜单里的「编程猫/pickcat/CodeChat」三行又变空/又变错。 */
        var _merged = {
            nickname: String(nickname || _old.nickname || ''),
            avatar: String(avatar || _old.avatar || '')
        };
        ['bcmId', 'pcUuid', 'ccUid'].forEach(function (k) {
            if (_old[k]) _merged[k] = _old[k];
        });
        _dmProfiles[String(uid)] = _merged;
        try { chrome.storage.local.set({ cm_dm_profiles: _dmProfiles }).catch(function(){}); } catch(e) {}
    }
    // ★ CC 层 v2：一次性清理已污染的 _dmProfiles——凡是"资料=我自己"且键≠我的任何 ID 的记录删掉
    function _ccPurgePollutedProfiles() {
        try {
            if (localStorage.getItem('cc_profile_purge_v1')) return;
            if (!currentUser) return;
            var myNick = String(currentUser.nickname || '');
            var myAv = String(currentUser.avatar || '');
            var mineIds = _ccMyIds();
            var removed = 0;
            Object.keys(_dmProfiles).forEach(function (uid) {
                if (mineIds[uid]) return;
                var p = _dmProfiles[uid] || {};
                if (myNick && String(p.nickname) === myNick && (myAv ? String(p.avatar) === myAv : true)) { delete _dmProfiles[uid]; removed++; }
            });
            if (removed) { chrome.storage.local.set({ cm_dm_profiles: _dmProfiles }).catch(function(){}); _ccLog('cc-purge', 'profiles=' + removed); }
            localStorage.setItem('cc_profile_purge_v1', '1');
        } catch (e) {}
    }
    // 本地没有资料时，去服务端 users.json 查一次（对方离线、从没回过消息也能拿到昵称/头像）
    var _dmProfileFetching = {};
    var _dmProfileTried = {};   // 本会话只查一次，避免每次重渲染都打请求（查不到就一直查）
    function _ensureDMProfile(uid, onDone) {
        var id = String(uid);
        if (!id || _dmProfiles[id] || _dmProfileFetching[id] || _dmProfileTried[id]) return;
        _dmProfileFetching[id] = true;
        _dmProfileTried[id] = true;
        try {
            fetch(CC_API + '/codemao/user/' + encodeURIComponent(id), { credentials: 'include' })
                .then(function(r) { return r.ok ? r.json() : null; })
                .then(function(d) {
                    delete _dmProfileFetching[id];
                    /* ★★★★★ dev307 修两个 bug：
                       ① 旧代码把三 ID 的存储【放在 if (昵称有效) 里面】——
                          昵称是占位符时，三 ID 永远存不进去 ⇒
                          头像菜单里三个 uid 显示成 — 或显示错。
                       ② 旧代码用 String(uid)，但这个函数里的变量叫 id（uid 未定义）
                          ⇒ 整个 try 块抛异常 ⇒ 三 ID 一次都没存成功过。
                       现在：三 ID 的存储【无条件执行】，且用正确的 id。 */
                    if (d) {
                        if (!_isPlaceholderNick(d.nickname)) {
                            _cacheDMProfile(id, d.nickname, d.avatar || '');
                        }
                        /* ★ 2026-11-07：把服务器 profileView 的三 ID 存进缓存，头像菜单直接读 */
                        try {
                            var pv = d.profileView || {};
                            var _c = _dmProfiles[String(id)] || {};
                            _c.bcmId = pv.bcmId || d.bcmId || _c.bcmId || '';
                            _c.pcUuid = pv.pcUuid || d.pcUuid || _c.pcUuid || '';
                            _c.ccUid = pv.ccUid || d.ccUid || String(id);
                            _dmProfiles[String(id)] = _c;
                            chrome.storage.local.set({ cm_dm_profiles: _dmProfiles }).catch(function(){});
                        } catch (e) {}
                    }
                    if (onDone) { try { onDone(); } catch(e) {} }
                })
                .catch(function() { delete _dmProfileFetching[id]; });
        } catch(e) { delete _dmProfileFetching[id]; }
    }

    /* ★ 2026-12-26 转发目标要用昵称+头像，但 _dmSessions 只有 messages/unread/readUpTo，
       本身不带 nickname/avatar（旧代码因此退化成「私聊 9275204441」）。
       这里统一按可信度取：
         1) _dmProfiles 本地资料缓存（回源过服务端，最可靠）
         2) _getDMContactInfo（从会话消息里推）
         3) _allUsersCache 全量用户表（get_all_users 拉的，带 nickname/avatar）
       都取不到时**绝不返回裸 uid 冒充昵称**，退成「用户+后四位」。 */
    function _cmFwdUserName(uid) {
        var k = String(uid || '');
        if (!k) return { nickname: '用户', avatar: '', uid: '' };
        var nick = '', av = '';
        try {
            var p = _dmProfiles && _dmProfiles[k];
            if (p && p.nickname) { nick = String(p.nickname); av = String(p.avatar || ''); }
        } catch (e1) {}
        if (!nick) {
            try {
                var i = _getDMContactInfo(k);
                if (i && i.nickname && i.nickname !== '?') { nick = String(i.nickname); av = av || String(i.avatar || ''); }
            } catch (e2) {}
        }
        if (!nick) {
            try {
                var arr = _allUsersCache || [];
                for (var i2 = 0; i2 < arr.length; i2++) {
                    var u = arr[i2];
                    if (!u) continue;
                    if (String(u.id || '') === k) {
                        if (u.nickname) { nick = String(u.nickname); av = av || String(u.avatar || ''); }
                        break;
                    }
                }
            } catch (e3) {}
        }
        if (!nick) nick = '用户' + k.slice(-4);
        return { nickname: nick, avatar: av, uid: k };
    }
    /* 最近私聊排序用：取该会话最后一条消息的时间（没有消息的排后面） */
    function _cmDmLastTime(uid) {
        try {
            var s = _dmSessions && _dmSessions[String(uid)];
            if (!s || !s.messages || !s.messages.length) return 0;
            var m = s.messages[s.messages.length - 1];
            return Number((m && m.time) || 0) || 0;
        } catch (e) { return 0; }
    }
    /* ★ 2026-12-26 转发目标列表（两处 listTargets 共用）： */
    function _cmListTargets() {
        var out = [{ kind: 'chat', id: 'chat', name: '公共频道', avatar: '', time: 0, label: '公共频道' }];
        var seen = {};           // 已加入的 uid，避免私聊与全量用户重复
        var mine = {};           // 自己的 uid，排除自己
        try {
            if (currentUser && currentUser.id) mine[String(currentUser.id)] = 1;
            /* ★ 2026-12-27 同类引用错误修复：window._ccMe / window._ccCaps 从未被赋值
               （_ccMe 是 _initCcMeButton 里的局部变量；cc_caps 也没有 uid 字段），
               两行恒假 = 没排除自己。改用同一 IIFE 内权威的 _ccMyIds()
               （currentUser.id / ccUid / legacyId / _ccState.ccUid，legacy 需经别名表确认属于我）。 */
            var _myIds0 = _ccMyIds();
            for (var _mk0 in _myIds0) {
                if (Object.prototype.hasOwnProperty.call(_myIds0, _mk0) && _mk0) mine[String(_mk0)] = 1;
            }
        } catch (eM) {}

        /* 1) 现有私聊会话：按最后一条消息时间倒序（最新的先） */
        var dms = [];
        try {
            for (var k in _dmSessions) {
                if (!Object.prototype.hasOwnProperty.call(_dmSessions, k)) continue;
                if (mine[String(k)]) continue;
                var info = _cmFwdUserName(k);
                dms.push({
                    kind: 'dm', id: String(k),
                    name: info.nickname, avatar: info.avatar,
                    time: _cmDmLastTime(k)
                });
            }
        } catch (e1) {}
        dms.sort(function (a, b) { return (b.time || 0) - (a.time || 0); });
        for (var i = 0; i < dms.length; i++) {
            seen[dms[i].id] = 1;
            out.push(dms[i]);
        }

        /* 2) 全量用户：让「没聊过的人」也能转发。已在上面的跳过，自己跳过。 */
        try {
            var arr = _allUsersCache || [];
            for (var j = 0; j < arr.length; j++) {
                var u = arr[j];
                if (!u || !u.id) continue;
                var uid = String(u.id);
                if (mine[uid] || seen[uid]) continue;
                seen[uid] = 1;
                out.push({
                    kind: 'dm', id: uid,
                    name: String(u.nickname || ('用户' + uid.slice(-4))),
                    avatar: String(u.avatar || ''),
                    time: 0
                });
            }
        } catch (e2) {}
        return out;
    }

    function _getDMContactInfo(uid) {
        var session = _dmSessions[uid];
        if (!session || !session.messages.length) {
            var cached0 = _dmProfiles[String(uid)];
            if (cached0 && cached0.nickname) return { nickname: cached0.nickname, avatar: cached0.avatar || '' };
            _ensureDMProfile(uid);
            return { nickname: '?', avatar: '' };
        }
        var name = ''; var avatar = '';
        session.messages.forEach(function(msg) {
            // ★ CC 层 v2：用 _ccIsMe 认双 ID（ccUid↔legacy）——旧逻辑只认 currentUser.id，
            //   切换窗口期把自己的消息当成"对方"，导致"我的头像/昵称"被写进对方资料缓存（全是我头像的根因）
            if (!_ccIsMe(msg.senderId)) {
                if (msg.senderName) name = msg.senderName;
                if (msg.senderAvatar) avatar = msg.senderAvatar;
            }
        });
        // ★ 2026-09-16：对方没发过消息时，不再直接给 '?' —— 先查本地资料缓存，再回源服务端补全
        if (!name) {
            var cached = _dmProfiles[String(uid)];
            if (cached && cached.nickname) {
                return { nickname: cached.nickname, avatar: cached.avatar || avatar || '' };
            }
            _ensureDMProfile(uid, function() { try { updateOnlineUI(window._cmLastOnlineMsg, undefined, 'refill'); } catch(e) {} });
            return { nickname: '?', avatar: avatar || '' };
        }
        _cacheDMProfile(uid, name, avatar);
        return { nickname: name, avatar: avatar || '' };
    }
    /* ===== 本机删除（2026-12-29）：仅移除本机显示并记墓碑，不发任何请求 ===== */
    function _cmConsumeSent(cid) {
        try {
            var _a = window.__ccLastSent || [];
            for (var _i = _a.length - 1; _i >= 0; _i--) {
                if (_a[_i] && _a[_i].cid === cid) { _a.splice(_i, 1); break; }
            }
        } catch (e) {}
    }
    function _cmLocalDeleted(m) {
        try {
            if (!m || !window.CCShared || typeof window.CCShared.localDeleteHit !== 'function') return false;
            if (!window.CCShared.localDeleteHit(m)) return false;
            if (m.clientMessageId) _cmConsumeSent(String(m.clientMessageId));
            return true;
        } catch (e) { return false; }
    }
    function _cmStripDeleted(arr) {
        if (!Array.isArray(arr)) return arr;
        for (var i = arr.length - 1; i >= 0; i--) { if (_cmLocalDeleted(arr[i])) arr.splice(i, 1); }
        return arr;
    }
    function _cmRefreshAfterLocalDelete(scope) {
        if (scope === 'dm') {
            var dc = document.getElementById('cm-dm-messages');
            if (dc && !dc.querySelector('.cm-msg,.cm-msg-recalled')) dc.innerHTML = '<div class="cm-welcome">私聊里暂时没有消息了</div>';
            return;
        }
        var cc = document.getElementById('cm-chat-messages');
        if (cc && !cc.querySelector('.cm-msg,.cm-msg-recalled')) { try { showChatEmpty(); } catch (e) {} }
    }
    function _cmLocalDeleteDom(ids, scope) {
        var cont = document.getElementById(scope === 'dm' ? 'cm-dm-messages' : 'cm-chat-messages');
        if (!cont) return 0;
        var n = 0, nodes = cont.querySelectorAll('.cm-msg,.cm-msg-recalled');
        for (var i = nodes.length - 1; i >= 0; i--) {
            var el = nodes[i];
            var a = String(el.getAttribute('data-mid') || ''), b = String(el.getAttribute('data-ctx-mid') || '');
            if ((a && ids.indexOf(a) >= 0) || (b && ids.indexOf(b) >= 0)) { el.remove(); n++; }
        }
        return n;
    }
    function _cmLocalDelete(msgs, scope) {
        var shared = window.CCShared;
        if (!shared || typeof shared.localDeleteRecord !== 'function') return 0;
        var arr = Array.isArray(msgs) ? msgs : [msgs], ids = [], count = 0;
        for (var i = 0; i < arr.length; i++) {
            var m = arr[i]; if (!m || m.id == null || String(m.id) === '') continue;
            try { shared.localDeleteRecord(m); } catch (e) {}
            ids.push(String(m.id));
            if (m.clientMessageId) _cmConsumeSent(String(m.clientMessageId));
            count++;
        }
        if (!ids.length) return 0;
        function gone(mm) { return !mm || ids.indexOf(String(mm.id || '')) >= 0 || _cmLocalDeleted(mm); }
        if (scope === 'dm') {
            Object.keys(_dmSessions).forEach(function (k) {
                var se = _dmSessions[k]; if (!se || !Array.isArray(se.messages)) return;
                for (var j = se.messages.length - 1; j >= 0; j--) { if (gone(se.messages[j])) se.messages.splice(j, 1); }
            });
            try { _saveDMSessionsNow(); } catch (e2) {}
        }
        if (window._cmLastChatMsgs) {
            for (var z = window._cmLastChatMsgs.length - 1; z >= 0; z--) { if (gone(window._cmLastChatMsgs[z])) window._cmLastChatMsgs.splice(z, 1); }
        }
        _cmLocalDeleteDom(ids, scope);
        try { if (shared.localDeleteFlush) { shared.localDeleteFlush(); } } catch (e3) {}
        try { showToast('已从本机删除 ' + count + ' 条消息'); } catch (e4) {}
        _cmRefreshAfterLocalDelete(scope);
        return count;
    }
    function _cmLocalDeleteByIds(ids, scope) {
        if (!ids || !ids.length) return 0;
        var arr = [];
        if (scope === 'dm') {
            var se = _activeDMUserId ? _dmSessions[_activeDMUserId] : null;
            ((se && se.messages) || []).forEach(function (m) { if (m && ids.indexOf(String(m.id || '')) >= 0) arr.push(m); });
        } else {
            (window._cmLastChatMsgs || []).forEach(function (m) { if (m && ids.indexOf(String(m.id || '')) >= 0) arr.push(m); });
        }
        ids.forEach(function (id) { if (!arr.some(function (m) { return String(m.id) === String(id); })) arr.push({ id: id }); });
        return _cmLocalDelete(arr, scope);
    }
    /* 其它页面改动墓碑、或启动时本地墓碑载入后：清理当前视图与内存，防轮询复活 */
    function _cmSweepLocalDeleted() {
        try {
            var shared = window.CCShared; if (!shared || !shared.localDeleteHit) return;
            if (window._cmLastChatMsgs) _cmStripDeleted(window._cmLastChatMsgs);
            var dmTouched = false;
            Object.keys(_dmSessions).forEach(function (k) {
                var se = _dmSessions[k]; if (!se || !Array.isArray(se.messages)) return;
                var before = se.messages.length; _cmStripDeleted(se.messages); if (se.messages.length !== before) dmTouched = true;
            });
            if (dmTouched) { try { _saveDMSessionsNow(); } catch (eS) {} }
            var cc = document.getElementById('cm-chat-messages');
            var dc = document.getElementById('cm-dm-messages');
            [cc, dc].forEach(function (cont) {
                if (!cont) return;
                var nodes = cont.querySelectorAll('.cm-msg,.cm-msg-recalled');
                for (var i = nodes.length - 1; i >= 0; i--) {
                    var el = nodes[i];
                    var mid = String(el.getAttribute('data-mid') || ''), ctx = String(el.getAttribute('data-ctx-mid') || '');
                    var probe = mid ? { id: mid } : (ctx ? { id: ctx } : null);
                    if (probe && shared.localDeleteHit(probe)) el.remove();
                }
            });
            if (dc && dmTouched) _cmRefreshAfterLocalDelete('dm');
        } catch (e) {}
    }
    try { if (window.CCShared && window.CCShared.localDeleteSubscribe) window.CCShared.localDeleteSubscribe(_cmSweepLocalDeleted); } catch (eLdSub) {}
    function _dedupMessages(session) {
        if (!session || !session.messages) return;
        // ★ 2026-09-12：先合并“本地乐观消息(local_) ↔ 服务端回显”，同一逻辑消息只保留一条（保留服务端 id，
        // 这样撤回/已读回执仍能对上）。历史残留的重影会在下次渲染时自愈。
        var _msgs = session.messages;
        _msgs = _msgs.filter(function(m) { return !_cmLocalDeleted(m); });
        session.messages = _msgs;
        for (var _li = 0; _li < _msgs.length; _li++) {
            var _lm = _msgs[_li];
            if (!_lm || String(_lm.id || '').indexOf('local_') !== 0) continue;
            for (var _si = 0; _si < _msgs.length; _si++) {
                if (_si === _li) continue;
                var _sm = _msgs[_si];
                if (!_sm || String(_sm.id || '').indexOf('local_') === 0) continue;
                if (String(_sm.senderId || '') !== String(_lm.senderId || '')) continue;
                /* ★ 2026-12-26 同上：把文件 id 计入同一条判定，否则纯文件私聊会一直留两条。 */
                var _sameBody = ((_sm.text || '') === (_lm.text || '')) && ((_sm.image || '') === (_lm.image || ''))
                    && (String((_sm.file && _sm.file.id) || '') === String((_lm.file && _lm.file.id) || ''));
                // 敏感词打码后正文会变（***），长度一致时也视为同一条
                var _maskedOk = !_sameBody && _sm.text && _lm.text && _sm.text.indexOf('***') >= 0 && _sm.text.length === _lm.text.length;
                /* 打码兜底只对文本消息成立；带文件的不能靠长度猜，必须 file.id 对上。 */
                if (_maskedOk && ((_sm.file && _sm.file.id) || (_lm.file && _lm.file.id))) _maskedOk = false;
                if (!_sameBody && !_maskedOk) continue;
                if (Math.abs((_sm.time || 0) - (_lm.time || 0)) > 15 * 60 * 1000) continue;
                _msgs[_si] = Object.assign({}, _lm, _sm, { id: _sm.id, time: _sm.time || _lm.time, _mergedLocal: true });
                _msgs[_li] = null;
                break;
            }
        }
        session.messages = _msgs.filter(function(m) { return !!m; });
        var seen = {}; var out = [];
        session.messages.forEach(function(m) {
            var key = m.id || m.text + '_' + m.senderId + '_' + m.time;
            if (!seen[key]) { seen[key] = true; out.push(m); }
        });
        session.messages = out.filter(function(m) { return !_cmLocalDeleted(m); });
    }
    function truncateText(s, len) { if (!s) return ''; len = len || 30; return s.length > len ? s.substring(0,len)+'...' : s; }
    /* ★ 2026-12-26：CCShared 加载失败时兜底，不能因为一个工具函数把整条消息渲染打掉 */
    function formatTime(ts) {
        try { if (window.CCShared && window.CCShared.formatTime) return window.CCShared.formatTime(ts); } catch (eFT) {}
        if (!ts) return '';
        var d = new Date(ts);
        if (isNaN(d.getTime())) return '';
        return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2);
    }

    // ===== 图片预览（带×关闭 + 真下载按钮 + ESC 关闭）=====
    function showImagePreview(src) {
        var existing = document.getElementById('cm-image-preview');
        if (existing) existing.remove();

        var overlay = document.createElement('div');
        overlay.id = 'cm-image-preview';
        overlay.style.cssText = 'position:fixed;inset:0;z-index:99999999;background:rgba(0,0,0,0.86);display:flex;align-items:center;justify-content:center;';

        // × 关闭按钮（右上角毛玻璃）
        var closeBtn = document.createElement('button');
        closeBtn.innerHTML = '×';
        closeBtn.title = '关闭 (Esc)';
        closeBtn.style.cssText = 'position:absolute;top:16px;right:16px;width:38px;height:38px;border:none;border-radius:50%;background:rgba(255,255,255,0.15);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);color:#fff;font-size:22.4px;cursor:pointer;line-height:1;z-index:10;';
        closeBtn.onclick = function(e) { e.stopPropagation(); overlay.remove(); document.removeEventListener('keydown', _escHandler); };
        overlay.appendChild(closeBtn);

        // 下载按钮（× 旁边毛玻璃，真下载 fetch+blob）
        var dlBtn = document.createElement('button');
        dlBtn.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;margin-right:4px;"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>下载';
        dlBtn.title = '保存到本地';
        dlBtn.style.cssText = 'position:absolute;top:16px;right:62px;height:38px;padding:0 14px;border:none;border-radius:19px;background:rgba(255,255,255,0.15);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);color:#fff;font-size:13.6px;cursor:pointer;display:inline-flex;align-items:center;z-index:10;';
        dlBtn.onclick = function(e) {
            e.stopPropagation();
            dlBtn.disabled = true;
            var origHtml = dlBtn.innerHTML;
            dlBtn.innerHTML = '下载中...';
            fetch(src, { credentials: 'omit' }).then(function(r) {
                if (!r.ok) throw new Error('HTTP ' + r.status);
                return r.blob();
            }).then(function(blob) {
                var url = URL.createObjectURL(blob);
                var a = document.createElement('a');
                a.href = url;
                // 从 URL 提取文件名
                var m = src.match(/\/([^/?#]+)(?:\?|$)/);
                a.download = (m && m[1]) ? decodeURIComponent(m[1]) : 'image';
                document.body.appendChild(a);
                a.click();
                setTimeout(function() { URL.revokeObjectURL(url); a.remove(); }, 100);
                dlBtn.innerHTML = origHtml;
                dlBtn.disabled = false;
            }).catch(function() {
                // 兜底：直接打开
                var a = document.createElement('a');
                /* 安全修复：只把 http(s)/blob/data:image 当链接点开，可执行协议直接放弃 */
                if (/^(https?:|blob:|data:image\/)/i.test(String(src).replace(/[\u0000-\u0020]/g, ''))) {
                    a.href = src; a.download = ''; a.target = '_blank';
                    document.body.appendChild(a); a.click(); a.remove();
                }
                dlBtn.innerHTML = origHtml;
                dlBtn.disabled = false;
            });
        };
        overlay.appendChild(dlBtn);

        // 图片
        var img = document.createElement('img');
        img.src = src;
        img.style.cssText = 'max-width:90vw;max-height:90vh;object-fit:contain;border-radius:8px;box-shadow:0 8px 40px rgba(0,0,0,0.5);cursor:zoom-out;';
        overlay.appendChild(img);

        // 点背景关闭（点图片不关）
        overlay.onclick = function() { overlay.remove(); document.removeEventListener('keydown', _escHandler); };
        img.onclick = function(e) { e.stopPropagation(); };

        // ESC 关闭
        var _escHandler = function(e) { if (e.key === 'Escape') { overlay.remove(); document.removeEventListener('keydown', _escHandler); } };
        document.addEventListener('keydown', _escHandler);

        document.body.appendChild(overlay);
    }

    // ===== 自动更新检查 =====
    function checkExtensionVersion() {
        try {
            chrome.runtime.sendMessage({ type: 'check_version' }, function(resp) {
                if (chrome.runtime.lastError) return;
                if (resp && resp.currentVersion) {
                }
            });
        } catch(e) {}
    }

    function handleVersionUpdate(msg) {
        /* 安全修复（M4）：版本号/说明会进 innerHTML，下载地址会进 window.open —— 先清洗 */
        msg = Object.assign({}, msg || {});
        msg.latestVersion = /^\d{1,5}(\.\d{1,5}){0,4}$/.test(String(msg.latestVersion || '')) ? String(msg.latestVersion) : '';
        msg._rawMessage = String(msg.message || '').slice(0, 300);
        msg.message = escHtml(msg._rawMessage);
        msg.updateUrl = /^https:\/\/[^\s"'<>]+$/i.test(String(msg.updateUrl || '')) ? String(msg.updateUrl) : '';
        if (!msg.latestVersion) return;
        var isImportant = msg.important === true;
        var C = isImportant
            ? { color: '#ff4d4f', bg: 'rgba(255,77,79,0.15)', border: 'rgba(255,77,79,0.4)', link: '#ff4d4f', text: '#ff4d4f' }
            : { color: '#2dd4bf', bg: 'rgba(45,212,191,0.12)', border: 'rgba(45,212,191,0.3)', link: 'var(--theme-accent)', text: '#2dd4bf' };
        var headText = isImportant ? '重要更新：部分功能已不可用，请立即更新' : '新版本可用';

        // 版本号badge
        var badge = document.getElementById('cm-version-badge');
        if (badge) {
            badge.style.color = C.color;
            badge.style.opacity = '1';
            badge.innerHTML = 'v' + msg.latestVersion + ' ';
            badge.title = '点击查看更新';
        }
        // 显示持久更新横幅
        var banner = document.getElementById('cm-update-banner');
        if (banner) {
            var verEl = document.getElementById('cm-update-ver');
            var msgEl = document.getElementById('cm-update-msg');
            if (verEl) { verEl.textContent = 'v' + msg.latestVersion; verEl.style.color = C.text; }
            if (msgEl) { msgEl.textContent = msg._rawMessage || headText; msgEl.style.color = C.text; }
            banner.style.background = C.bg;
            banner.style.borderBottom = '1px solid ' + C.border;
            banner.style.display = 'flex';
            banner.style.alignItems = 'center';
        }
        // 更新"关于"板块的版本提示
        var about = document.getElementById('cm-about-section');
        if (about) {
            var existing = document.getElementById('cm-update-about');
            if (!existing) {
                var tip = document.createElement('div');
                tip.id = 'cm-update-about';
                tip.style.cssText = 'margin-top:6px;padding:6px 10px;background:' + C.bg + ';border:1px solid ' + C.border + ';border-radius:6px;font-size:11.2px;color:' + C.text + ';';
                ccSetHtml(tip, (isImportant ? ' <b>v' + msg.latestVersion + '</b> 重要更新！部分功能已不可用，请立即更新。' : ' <b style="color:' + C.color + ';">v' + msg.latestVersion + '</b> 可用！') +
                    (msg.message ? ' ' + msg.message : '') +
                    ' <span data-cc-open-store="1" style="color:' + C.link + ';text-decoration:underline;cursor:pointer;">下载</span>');
                about.appendChild(tip);
            }
        }
        // 也弹一个短暂的气泡（更显眼）
        var b = document.createElement('div');
        b.className = 'cm-update-bubble';
        b.style.cssText = 'position:fixed;top:20px;left:50%;transform:translateX(-50%);max-width:90vw;background:' + C.bg + ';border:1px solid ' + C.border + ';color:' + C.text + ';cursor:pointer;z-index:9999999!important;padding:8px 16px;border-radius:20px;font-size:12px;backdrop-filter:blur(8px);animation:fadeIn .3s;box-shadow:0 4px 20px rgba(0,0,0,0.3);';
        b.innerHTML = (isImportant ? ' <strong>重要更新 v' + msg.latestVersion + '</strong>：部分功能已不可用，' : ' <strong>CodeChat ' + msg.latestVersion + '</strong> 可用！') +
            (msg.message ? ' ' + msg.message : '') +
            ' <span style="text-decoration:underline">点击下载</span>';
        b.onclick = function() { window.open(msg.updateUrl || 'https://microsoftedge.microsoft.com/addons/detail/chcemeffmjfjcmekjdoobbbbhficellf', '_blank'); };
        document.body.appendChild(b);
        setTimeout(function(){ if(b.parentNode) b.parentNode.removeChild(b); }, 15000);
    }

    // ★ 2026-11-01 CC 层修复「pickcat 面板不出现 / shequ 头像不出现」：
    //   UI 一律立即注入，不等登录/服务器。登录只决定数据填充（头像/昵称/在线列表）。
    /* ★★★★★ 无条件立即应用自定义背景/主题 —— 不看域名、不看登录状态。
       以前只在 IS_PICKCAT 分支和 onUserFound 里调用，
       shequ 下要等 checkLogin 轮询成功才应用 → 表现为"刷新后等一会才有背景"。 */
    /* 窗口本身也立即创建：shequ 下原来只在 onUserFound 里 injectUI，
       于是刷新后要等 checkLogin 才出现窗口 → 背景自然也要等。
       这里与「UI 一律立即注入，不等登录」的既有设计保持一致。 */
    try { if (document.body) injectUI(); } catch (eUI0) {}
    try { applyCustomTheme(); } catch (eCT0) {}

    if (IS_PICKCAT) {
        // pickcat 域：立即注入面板骨架（登录后 onUserFound 会再调一次 injectUI，幂等）
        try { injectUI(); } catch(e) {}
        try { _applyTheme(); } catch(e) {}
        try { applyCustomTheme(); } catch(e) {}   // ★ 自定义背景/窗口尺寸立即应用（不依赖登录）
        // 本地缓存立即填充（上次断言过的身份），不等网络
        try {
            chrome.storage.local.get(['pc_identity'], function(r) {
                if (r && r.pc_identity && r.pc_identity.ccUid) {
                    var idt = r.pc_identity.identity || {};
                    if (!currentUser) {
                        currentUser = {
                            id: String(r.pc_identity.ccUid),
                            /* ★ 2026-11-08：不再兑底成假名「PICKCAT用户」 */
                            nickname: idt.username || (r.pc_identity.nickname || ('用户' + String(r.pc_identity.ccUid || ''))),
                            avatar: idt.avatar || '',
                            badgeLevel: 0
                        };
                        try { injectUI(); } catch(e) {}
                        try { applyCustomTheme(); } catch(e) {}
                    }
                }
            });
        } catch(e) {}
    }
    checkLogin();

    // ★ 2026-11-01 CC 层 v2：登录成功后把 currentUser.id 换成 ccUid（治本——isMine/去重/DM 键控
    //   全部与服务器一致，根治「自己消息显示成别人视角 + 双份」）。旧编程猫 uid 存 legacyId 备用。
    (function _ccAdoptCcUid() {
        var _tries = 0;
        var _t = setInterval(function () {
            _tries++;
            /* ★ dev305：原来 40 次（约 2 分钟）失败就彻底放弃。
               而 cc_me 依赖 cookie/token，服务端可能几秒后才就绪
               ⇒ 一旦早期失败，后面再也不会重试，身份永远迁不过来。
               现在改成：前 40 次按 250ms 试，之后每 5 秒再试一次（不放弃）。 */
            if (_tries > 40 && _tries % 20 !== 0) return;
            if (!currentUser || !currentUser.id || IS_PICKCAT) { if (IS_PICKCAT) clearInterval(_t); return; }
            if (currentUser.ccUid && currentUser.id === String(currentUser.ccUid)) { clearInterval(_t); return; }
            chrome.runtime.sendMessage({ type: 'cc_me' }, function (r) {
                /* ★★★★★ dev305【修一个致命判定：r.success 永远不存在】
                   旧判定：`!r.success` ⇒ 直接 return。
                   但 background 的 cc_me 成功时【原样转发服务端响应】：
                       /api/cc/me → { ccUid, providers, identity, ... }
                   顶层【没有 success 字段】（background.js 2916 行注释写明：
                   「/api/cc/me 响应顶层没有 success 字段…判 d.success 永远 undefined」）
                   ⇒ r.success === undefined ⇒ !r.success === true
                   ⇒ 这段【每次都 return】⇒ _ccAdoptCcUid 从未成功
                   ⇒ _ccState.ccUid / legacy 永远是空
                   ⇒ 客户端全程只能用【编程猫 uid】猜身份
                   ⇒ 消息归属判定全错 ⇒ 公共频道消息跑进私聊。

                   修法：只看 r.ccUid（两个分支都带 ccUid），不看 success。 */
                if (chrome.runtime.lastError || !r || !r.ccUid) return;
                clearInterval(_t);
                if (String(r.ccUid) === String(currentUser.id)) {
                    // 已是 ccUid（如 pickcat 登录）→ 记录 legacy（shequ uid）供 _ccIsMe 认双 ID
                    var _sq = r.providers && r.providers.shequ && r.providers.shequ.uid;
                    if (_sq) { _ccState.legacy = String(_sq); }
                    _ccState.ccUid = String(r.ccUid);
                    try { chrome.storage.local.set({ cc_state: { ccUid: _ccState.ccUid, legacy: _ccState.legacy } }); } catch(e) {}
                    /* ★ 同步镜像：下次页面加载能立即拿到，避免渲染早于异步读取 */
                    try {
                        localStorage.setItem('cc_state_sync', JSON.stringify({
                            ccUid: _ccState.ccUid, legacy: _ccState.legacy
                        }));
                    } catch(e2) {}
                    return;
                }
                var _oldId = String(currentUser.id);
                currentUser.legacyId = _oldId;
                currentUser.ccUid = String(r.ccUid);
                currentUser.id = String(r.ccUid);   // ★ 主键切换
                // ★ 持久化到模块级 _ccState（onUserFound 每 3 秒重建 currentUser 会抹掉对象属性）
                _ccState.ccUid = String(r.ccUid);
                _ccState.legacy = _oldId;
                try { chrome.storage.local.set({ cc_state: { ccUid: _ccState.ccUid, legacy: _ccState.legacy } }); } catch(e) {}
                _ccLog('cc-adopt', 'id→' + r.ccUid + ' (legacy=' + _oldId + ')');
                // ★ 本地 DM 会话迁移：历史消息里 senderId=旧 uid 的全部改写为 ccUid，
                //   否则切换后旧消息全部被判成"别人"，且新消息与新键控分裂成两套会话
                try {
                    var _migrated = 0;
                    Object.keys(_dmSessions).forEach(function (k) {
                        var sess = _dmSessions[k];
                        (sess.messages || []).forEach(function (m) {
                            if (String(m.senderId) === _oldId) { m.senderId = String(r.ccUid); _migrated++; }
                            if (String(m.to) === _oldId) { m.to = String(r.ccUid); _migrated++; }
                        });
                    });
                    if (_migrated) { _saveDMSessions(); _ccLog('cc-adopt', 'dm-migrated=' + _migrated); }
                } catch (e) {}
                try { chrome.runtime.sendMessage({ type: 'user_login', user: currentUser, via: IS_PICKCAT ? 'pickcat' : (IS_CODECHAT_SITE ? 'site' : 'shequ') }).catch(function(){}); } catch(e) {}
                try { fetchOnlineUsers(); } catch(e) {}
                try { _renderMainChat(); } catch(e) {}
                if (_activeDMUserId) {
                    /* ★ dev345：登录态重建时若当前会话其实是【自己】（身份形态漂移导致
                       _activeDMUserId 指向自己），反复 openDMPanel ⇒ 反复弹「不能和自己私聊」。
                       这里是周期性 checkLogin 触发的，必须清掉自己的会话并跳过。 */
                    var _selfDM = false; try { _selfDM = _ccIsMe(_activeDMUserId); } catch (eS0) {}
                    if (_selfDM) {
                        _activeDMUserId = null;
                        try { _renderMainChat(); } catch (eR0) {}
                    } else {
                        // 重新拉取该会话（键控与视图全部按 ccUid 重算）
                        try { _loadDMSessions(function () { _renderMainChat(); }); } catch(e) {}
                        try { var _cu = _getDMContactInfo(_activeDMUserId); if (_cu && _cu.nickname && !_ccIsMe(_activeDMUserId)) openDMPanel({ id: _activeDMUserId, nickname: _cu.nickname, avatar: _cu.avatar || '' }); } catch(e) {}
                    }
                }
                try { _reportMyStatus(_ccMySurfStatus()); } catch(e) {}
            });
        }, 1500);
    })();

    // ===== 进入页面通知 =====

    var _refreshDoneThisSession = false; // 本次会话已成功刷新过，不再重复

    // 邀请码官方有效期 24 小时；只在最后一分钟前才判定"需刷新"，尽量不提前打扰协作中的人
    // 2026-11-07 用户要求：由 20h 改为 23h59m（原来提前 4 小时刷新，过度保守）
    var INVITE_CODE_REFRESH_MS = (23 * 3600 + 59 * 60) * 1000;
    function isInviteCodeExpired(post) {
        var base = post.inviteCodeCreatedAt || post.updatedAt || post.createdAt || 0;
        if (!base) return true; // 未知时间，保守刷新
        return (Date.now() - base) > INVITE_CODE_REFRESH_MS;
    }

    // ===== 浏览器直连：加入协作（自动带 HttpOnly cookie，无需手动传 cookie）=====
    // ★ 重要：必须先查 joinMode！direct 模式才调 add-collaborator 直连；
    //   apply/whitelist 模式走服务端申请流程，不绕过审批。
    function joinRecruitBrowser(code, wid, userId) {
        function _add(c) {
            return new Promise(function(res2) {
                fetch('https://socketcoll.codemao.cn/coll/kitten/collaborator/code/add-collaborator', {
                    method: 'POST', credentials: 'include',
                    headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
                    body: JSON.stringify({ invite_code: c })
                })
                .then(function(r) { return r.text(); })
                .then(function(txt) {
                    var j; try { j = JSON.parse(txt); } catch(e) { j = { raw: txt }; }
                    if (j.code === 200) res2({ ok: true });
                    else res2({ ok: false, j: j, txt: txt });
                })
                .catch(function(e) { res2({ ok: false, netErr: e && e.message }); });
            });
        }
        return new Promise(function(_resolve) {
            // 把 socketcoll 错误翻译成准确提示
            function _classify(j) {
                var em = (j && j.data && (j.data.error_message || j.msg)) || (j && j.msg) || '';
                if ((j && j.code) === 80000001 || /登录|login|校验失败|未登录|token/i.test(em)) {
                    return '请先登录编程猫(codemao.cn)账号，再点击加入协作';
                }
                if (/过期|expired|invalid|失效|错误/i.test(em)) {
                    return '邀请码已过期，请作者上线后自动刷新，或重新发布招募帖';
                }
                return em || '邀请码无效';
            }
            function _tagAndResolve() {
                fetch(CC_API + '/kitten4/recruitment/join', {
                    method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ workId: wid, userId: userId, joined: true })
                }).catch(function(){});
                _resolve({ success: true });
            }

            if (!code || !wid) { _resolve({ success: false, msg: '缺少邀请码或作品ID' }); return; }

            // ★ 先从服务器查帖子的 joinMode，决定走直连还是申请流程
            fetch(CC_API + '/kitten4/recruitment/post-by-work/' + encodeURIComponent(wid), {
                headers: { 'Accept': 'application/json' }
            })
            .then(function(r) { return r.json(); })
            .then(function(info) {
                var mode = (info && info.post && info.post.joinMode) || 'direct';

                // apply 模式：不走 add-collaborator，走服务端申请流程
                if (mode === 'apply') {
                    console.log('[CM][加入协作] 帖子为申请模式(joinMode=apply)，走审批流程');
                    fetch(CC_API + '/kitten4/recruitment/join', {
                        method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ workId: wid, userId: userId, joined: true })
                    })
                    .then(function(r) { return r.json(); })
                    .then(function(d) {
                        if (d && d.success) {
                            _resolve({ success: true, msg: (d.msg || '申请已提交，请等待作者审批'), needApproval: true });
                        } else {
                            _resolve({ success: false, msg: (d && d.msg) || '申请失败' });
                        }
                    })
                    .catch(function(e) { _resolve({ success: false, msg: '网络错误: ' + (e && e.message) }); });
                    return;
                }

                // whitelist 模式：白名单由服务端裁定（本地拿到的 joinMode 不能当权限用）
                if (mode === 'whitelist') {
                    console.log('[CM][加入协作] 帖子为白名单模式(joinMode=whitelist) → 询问服务端');
                    fetch(CC_API + '/kitten4/recruitment/join', {
                        method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ workId: wid, userId: userId, joined: true })
                    })
                    .then(function(r) { return r.json(); })
                    .then(function(d) {
                        if (!d || d.success === false) {
                            _resolve({ success: false, code: 'not-in-whitelist', msg: (d && d.msg) || '该招募帖仅限特定用户加入' });
                            return;
                        }
                        // 服务端已放行 → 有邀请码就用邀请码直连；没有（白名单帖不再公开码）就跳服务端过渡页
                        if (code) {
                            _add(code).then(function(r) {
                                if (r.ok) { console.log('[CM][加入协作] 白名单用户加入成功'); _tagAndResolve(); }
                                else if (d.inviteUrl) { _resolve({ success: true, needOpen: d.inviteUrl, msg: '已为你打开协作页面' }); }
                                else { _resolve({ success: false, codeExpired: /过期|expired|invalid/i.test((r.txt||'')), msg: _classify(r.j) }); }
                            });
                        } else if (d.inviteUrl) {
                            _resolve({ success: true, needOpen: d.inviteUrl, msg: '已为你打开协作页面' });
                        } else {
                            _resolve({ success: true });
                        }
                    })
                    .catch(function(e) { _resolve({ success: false, msg: '网络错误: ' + (e && e.message) }); });
                    return;
                }

                // direct 模式：原有直连逻辑（调 add-collaborator → 通知服务器 tagRecruitedUser）
                console.log('[CM][加入协作] 浏览器直连 add-collaborator code=' + code + ' mode=direct');
                _add(code).then(function(r) {
                    if (r.ok) { console.log('[CM][加入协作] 加入成功'); _tagAndResolve(); return; }
                // 首次失败：拉取最新邀请码再试一次（自修复过期/旧码）
                console.log('[CM][加入协作] 首次失败，尝试拉取最新邀请码自修复:', (r.txt || '').substring(0, 120));
                fetch('https://socketcoll.codemao.cn/coll/kitten/collaborator/code/' + wid, {
                    credentials: 'include', headers: { 'Accept': 'application/json' }
                })
                .then(function(r2) { return r2.text(); })
                .then(function(ctxt) {
                    var cj; try { cj = JSON.parse(ctxt); } catch(e) { cj = {}; }
                    var fresh = cj.data && cj.data.invite_code;
                    if (fresh && fresh !== code) {
                        console.log('[CM][加入协作] 用最新邀请码重试: ' + fresh);
                        _add(fresh).then(function(r3) {
                            if (r3.ok) {
                                // 同步最新码回服务器，惠及后续加入者
                                fetch(CC_API + '/kitten4/recruitment/update-invite-code', {
                                    method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
                                    body: JSON.stringify({ workId: wid, newCode: fresh })
                                }).catch(function(){});
                                console.log('[CM][加入协作] 自修复加入成功'); _tagAndResolve();
                            } else {
                                _resolve({ success: false, codeExpired: /过期|expired|invalid/i.test((r3.txt||'')), msg: _classify(r3.j) });
                            }
                        });
                    } else {
                        _resolve({ success: false, codeExpired: /过期|expired|invalid/i.test((r.txt||'')), msg: _classify(r.j) });
                    }
                })
                .catch(function(e) {
                    _resolve({ success: false, msg: _classify(r.j) || ('网络错误: ' + (e && e.message)) });
                });
            }); // close _add(code).then
        }); // close .then(info) / post-by-work chain
    }); // close new Promise(_resolve)
} // close joinRecruitBrowser

    // ===== 浏览器直连：获取作品信息（名称+封面）=====
    // 用本人登录态直连创作工具接口，未发布作品（作者本人登录态）也能返回 work_name
    function fetchWorkInfoBrowser(workId) {
        return new Promise(function(resolve) {
            if (IS_CODECHAT_SITE) { resolve({ success: false, msg: '请在编程猫社区页/作品页获取作品信息' }); return; }
            // ★ 2026-09-13：先拿当前登录用户，用于校验「作品作者是不是本人」
            fetch('https://api.codemao.cn/web/users/details', { credentials: 'include', headers: { 'Accept': 'application/json' } })
            .then(function(r) { return r.json(); })
            .catch(function() { return null; })
            .then(function(u) {
                var selfId = (u && u.id) ? String(u.id) : '';
                fetch('https://api.codemao.cn/creation-tools/v1/works/' + workId, {
                    credentials: 'include',
                    headers: { 'Accept': 'application/json', 'User-Agent': 'Mozilla/5.0' }
                })
                .then(function(r) { return r.text().then(function(t) { var j = null; try { j = JSON.parse(t); } catch(e) {} return { status: r.status, j: j }; }); })
                .then(function(res) {
                    var wj = res.j;
                    // 接口返回 {success, data:{work_name, screenshot_cover_url, user_info}} 或错误 {error_code, error_message}
                    var workData = (wj && wj.data) ? wj.data : wj;
                    var workName = workData && workData.work_name;
                    var authorId = (workData && workData.user_info && workData.user_info.id) ? String(workData.user_info.id)
                                 : ((workData && workData.author && workData.author.id) ? String(workData.author.id) : '');
                    if (workName) {
                        // ★ 2026-09-13：作品作者不是当前登录用户 → 直接明确提示（此前会静默通过，直到发布时才报错）
                        if (authorId && selfId && authorId !== selfId) {
                            console.warn('[CM][作品信息] 作者不匹配 work=' + workId + ' author=' + authorId + ' self=' + selfId);
                            resolve({ success: false, unavailable: true, msg: '作品作者不是你' });
                            return;
                        }
                        var coverUrl = workData.screenshot_cover_url || '';
                        // 已发布作品优先用 preview（有.png后缀），未发布只有 screenshot_cover_url（无后缀）
                        var previewUrl = workData.preview || '';
                        console.log('[CM][作品信息] 已获取: name=' + workName + ' author=' + (authorId || '?') + ' cover=' + !!coverUrl + ' preview=' + !!previewUrl);
                        resolve({ success: true, work_name: workName, screenshot_cover_url: coverUrl, preview: previewUrl, author_id: authorId });
                        return;
                    }
                    // 拿不到作品：422/403 基本都是「不是本人作品（未发布/无权访问/不存在）」
                    var em = (workData && workData.error_message) || (wj && wj.error_message) || ('HTTP ' + res.status);
                    console.warn('[CM][作品信息] 获取失败 status=' + res.status + ' msg=' + em);
                    resolve({ success: false, unavailable: true, msg: '作品作者不是你（该作品未发布或不存在）' });
                })
                .catch(function(e) { resolve({ success: false, msg: '获取作品信息失败: ' + (e && e.message) }); });
            });
        });
    }

    // ===== 实时上报作品协作者名单（供招募帖显示协作人数）=====
    // 抓取并上报协作者名单（发布时 / 进入作品时共用）。
    // workId 即 Kitten4 projectId；用浏览器登录态（cookie）直连 socketcoll，再零 cookie 上报到自己服务器。
    // allowClear=true 时（作者侧定时同步），即使名单为空也上报，用于剔除已退出协作的人；
    // 默认(false)时空白名单不上报，避免无权限读取者误清空真实名单。
    function uploadCollaboratorsForWork(workId, allowClear, author) {
        return new Promise(function(resolve) {
            if (!workId) { resolve(false); return; }
            fetch('https://socketcoll.codemao.cn/coll/kitten/collaborator/' + workId + '?current_page=1&page_size=100', {
                credentials: 'include', headers: { 'Accept': 'application/json' }
            })
            .then(function(r) { return r.json(); })
            .then(function(cj) {
                var list = (cj && cj.data && cj.data.list) || [];
                var collaborators = list.map(function(c) {
                    return { id: String(c.user_id), nickname: c.nickname || ('用户' + c.user_id), avatar: c.avatar || '' };
                });
                // ★ 2026-09-13：作者本身也是协作者，socketcoll 列表却只返回协作者 —— 名单必须补上作者
                if (author && author.id && !collaborators.some(function(c) { return c.id === String(author.id); })) {
                    collaborators.unshift({ id: String(author.id), nickname: (author.nickname || '').toString().slice(0, 40), avatar: (author.avatar || '').toString().slice(0, 500) });
                }
                if (!collaborators.length && !allowClear) { console.log('[CM] 协作者列表为空(跳过) workId=' + workId); resolve(false); return; }
                return fetch(CC_API + '/kitten4/recruitment/collaborators/' + workId, {
                    method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ collaborators: collaborators })
                })
                .then(function(r) { return r.json(); })
                .then(function(d) {
                    if (d && d.success) { console.log('[CM] 协作者名单已上报 workId=' + workId + ' 人数=' + collaborators.length + (allowClear ? '(clear)' : '')); resolve(true); }
                    else { console.log('[CM] 协作者上报失败 workId=' + workId + ' -> ' + (d && d.msg)); resolve(false); }
                });
            })
            .catch(function(e) { console.log('[CM] 抓取协作者失败:', e && e.message); resolve(false); });
        });
    }

    // 作者侧：定时把“我发布的招募帖”对应的 kitten4 真实协作者名单同步到服务器，
    // 这样某人退出协作后，服务器名单会在几分钟内自动剔除，加入网关才能正确拦截。
    function syncAuthorCollaborators() {
        return new Promise(function(resolve) {
            if (IS_CODECHAT_SITE) { resolve(false); return; } // ★ 官网无编程猫 cookie：直连编程猫 API 会被 CORS 拦（控制台报错），不在官网做
            fetch('https://api.codemao.cn/web/users/details', { credentials: 'include' })
            .then(function(r) { return r.json(); })
            .then(function(u) {
                if (!u || !u.id) { resolve(false); return; }
                var authorId = String(u.id);
                fetch(CC_API + '/kitten4/recruitment/list?authorId=' + encodeURIComponent(authorId))
                .then(function(r) { return r.json(); })
                .then(function(d) {
                    var posts = (d && d.posts) || [];
                    if (!posts.length) { resolve(true); return; }
                    var pending = posts.length;
                    function _done() { pending--; if (pending <= 0) resolve(true); }
                    posts.forEach(function(p) {
                        if (!p.workId) { _done(); return; }
                        uploadCollaboratorsForWork(p.workId, true, { id: authorId, nickname: u.nickname || '', avatar: u.avatar || '' }).then(_done).catch(_done);
                    });
                })
                .catch(function(e) { console.log('[CM] 作者协作者同步失败:', e && e.message); resolve(false); });
            })
            .catch(function() { resolve(false); });
        });
    }

    // ===== 浏览器直连：发布招募帖 =====
    // 作者信息/邀请码全部由浏览器用本人登录态直连编程猫获取，只把结果发自己服务器（零 cookie）
    function createRecruitPostBrowser(postData) {
        return new Promise(function(resolve) {
            //  codechat 站点无编程猫 cookie，无法直连 codemao API
            if (IS_CODECHAT_SITE) { resolve({ success: false, msg: '请到编程猫社区页面(shequ.codemao.cn)发布招募帖' }); return; }
            // 1. 当前登录用户
            fetch('https://api.codemao.cn/web/users/details', { credentials: 'include' })
            .then(function(r) { return r.json(); })
            .then(function(u) {
                if (!u || !u.id) { resolve({ success: false, msg: '请先登录编程猫' }); return; }
                var authorId = String(u.id);
                var authorName = u.nickname || ('用户' + authorId);
                var authorNickname = u.nickname || '';
                var authorAvatar = u.avatar_url || '';
                // 2. 作品信息 + 作者校验
                fetch('https://api.codemao.cn/creation-tools/v1/works/' + postData.workId, { credentials: 'include' })
                .then(function(r) { return r.json(); })
                .then(async function(wj) {
                    // 处理 API 错误响应（如 422 作品未发布）
                    // works/{id} 返回 {success, data:{work_name, screenshot_cover_url, user_info}}，取 data 层级
                    var workData = (wj && wj.data) ? wj.data : wj;
                    if (wj && wj.success === false && wj.data) {
                        console.warn('[CM][发帖] 作品API返回错误:', wj.data.error_message || JSON.stringify(wj.data));
                        workData = null; // 标记为无效
                    }
                    var workName = postData.workName || (workData && workData.work_name) || ('作品#' + postData.workId);
                    var coverUrl = (workData && workData.screenshot_cover_url) || '';
                    // 兼容无后缀名的封面 URL（codemao CDN 有时返回无扩展名路径）
                    if (coverUrl && !/\.(jpg|jpeg|png|gif|webp|bmp|svg)$/i.test(coverUrl.split('?')[0])) {
                        console.log('[CM][发帖] 封面URL无后缀名，原样使用:', coverUrl);
                    }
                    console.log('[CM][发帖] 作品信息: name=' + workName + ' cover=' + !!coverUrl + ' api_ok=' + !!workData);
                    var workAuthorId = (workData && workData.user_info && workData.user_info.id) ? String(workData.user_info.id) : '';
                    if (workAuthorId && workAuthorId !== authorId) {
                        resolve({ success: false, msg: '你不是该作品的作者，无法发布招募' }); return;
                    }
                    // 2.5 直接用编程猫返回的原始封面URL（无扩展名 bcmcdn CDN 直链），不再下载转存到我们服务器
                    // 兼容：前端若已传完整URL优先用前端的；否则用 content 端拿到的 coverUrl
                    var finalCover = postData.coverImage || coverUrl || '';
                    console.log('[CM][发帖] 封面URL(原始直链): ' + (finalCover ? finalCover : '无'));
                    // 3. 邀请码
                    var _codeHttp = 0;
                    fetch('https://socketcoll.codemao.cn/coll/kitten/collaborator/code/' + postData.workId, {
                        credentials: 'include', headers: { 'Accept': 'application/json' }
                    })
                    .then(function(r) { _codeHttp = r.status; return r.text(); })
                    .then(function(ctxt) {
                        var cj; try { cj = JSON.parse(ctxt); } catch(e) { cj = {}; }
                        var inviteCode = cj.data && cj.data.invite_code;
                        // ★ 2026-09-22：拿不到码要能说清原因（最常见：作品没开启「协作」→ HTTP 422 / 10000006）。
                        //   仍然允许以无邀请码发布，但必须把原因带回官网提示作者，否则别人点「加入协作」会进不去。
                        var _codeErr = '';
                        if (!inviteCode) {
                            _codeErr = (cj && cj.data && cj.data.error_message) || ('HTTP ' + _codeHttp);
                            console.warn('[CM][发帖] 未获取邀请码（' + _codeErr + '）：作品未发布/未开启协作，将以无邀请码发布，开启协作后可在帖子刷新');
                            inviteCode = '';
                        }
                        // 3.5 现有协作者（申请模式时自动加入已同意名单）
                        var existingCollabs = [];
                        if (postData.joinMode === 'apply') {
                            // 注意：这里不 await，失败不影响发帖
                            fetch('https://socketcoll.codemao.cn/coll/kitten/collaborator/' + postData.workId + '?current_page=1&page_size=100', {
                                credentials: 'include', headers: { 'Accept': 'application/json' }
                            })
                            .then(function(r) { return r.text(); })
                            .then(function(ct) {
                                try {
                                    var jd = JSON.parse(ct);
                                    if (jd.code === 200 && jd.data && jd.data.list) {
                                        existingCollabs = jd.data.list.map(function(c) { return String(c.user_id); });
                                        console.log('[CM][发帖] 获取到现有协作者:', existingCollabs.length, '人');
                                    }
                                } catch(e) { console.warn('[CM][发帖] 解析协作者列表失败:', e.message); }
                            })
                            .catch(function(e) { console.warn('[CM][发帖] 获取协作者列表失败:', e.message); });
                        }
                        // 等 500ms 让协作者请求有机会完成（不阻塞主流程）
                        setTimeout(function() {
                        // 4. 保存到自己服务器（带会话 cookie；商店旧包无 cookie 时服务端兼容阀放行）
                        fetch(CC_API + '/kitten4/recruitment/create', {
                            method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({
                                workId: postData.workId, workName: workName, description: postData.description,
                                targetAudience: postData.targetAudience, coverImage: finalCover,
                                introImages: postData.introImages, authorId: authorId, authorName: authorName,
                                authorNickname: authorNickname, authorAvatar: authorAvatar,
                                inviteCode: inviteCode, workAuthorId: workAuthorId,
                                joinMode: postData.joinMode, allowedUserIds: postData.allowedUserIds,
                                existingCollaborators: existingCollabs
                            })
                        })
                        .then(function(r) { return r.json(); })
                        .then(function(d) {
                            if (d && d.success) {
                                // 发布成功后顺带用 cookie 抓取并上报协作者名单（不阻塞发布结果）
                                try { uploadCollaboratorsForWork(postData.workId, false, { id: authorId, nickname: authorNickname || authorName || '', avatar: authorAvatar || '' }); } catch(e) {}
                                resolve({ success: true, data: d.data, noInviteCode: !inviteCode, codeErr: _codeErr || '' });
                            } else {
                                resolve({ success: false, msg: (d && d.msg) || '发布失败' });
                            }
                        })
                        .catch(function(e) { resolve({ success: false, msg: '网络错误: ' + (e && e.message) }); });
                        }); // end setTimeout
                    })
                    .catch(function(e) { resolve({ success: false, msg: '获取邀请码失败: ' + (e && e.message) }); });
                })
                .catch(function(e) { resolve({ success: false, msg: '获取作品信息失败: ' + (e && e.message) }); });
            })
            .catch(function(e) { resolve({ success: false, msg: '请先登录编程猫' }); });
        });
    }

    // 刷新本人招募帖的过期邀请码（仅刷新已过期的；未过期的跳过，避免打扰协作中成员）
    // 设置开关：cm_auto_refresh_invite（设置页 -> 协作），默认开启
    // ★ 2026-09-19：「已刷新邀请码」提示不再每次页面加载都弹——
    // 之前只要跑到完成分支就无条件 toast（改为“不区分成败提示成功”后），页面每次加载/重跑都会弹一次。
    // 现在：仍不区分成败（成功文案），但全局 10 分钟最多弹一次（跨页面用 storage 记时）。
    var _cmInviteToastAt = 0;
    function _cmToastInviteRefreshed(n) {
        var now = Date.now();
        if (now - _cmInviteToastAt < 30 * 60 * 1000) return;
        _cmInviteToastAt = now;
        var txt = (n > 1) ? ('已同步 ' + n + ' 个邀请码') : '邀请码已同步';
        try {
            chrome.storage.local.get('cm_invite_toast_at', function(r) {
                var last = (r && r.cm_invite_toast_at) || 0;
                if (Date.now() - last < 30 * 60 * 1000) return;
                try { chrome.storage.local.set({ cm_invite_toast_at: Date.now() }); } catch(e) {}
                showToast(txt);
            });
        } catch(e) { showToast(txt); }
    }

    function refreshInviteCodes(showFeedback, _attempt) {
        try {
            chrome.storage.local.get('cm_auto_refresh_invite', function(r) {
                if (r && r.cm_auto_refresh_invite === false) { console.log('[CM][刷新邀请码] 设置已关闭自动刷新'); return; }
                refreshInviteCodesInner(showFeedback, _attempt);
            });
        } catch(e) { refreshInviteCodesInner(showFeedback, _attempt); }
    }
    function refreshInviteCodesInner(showFeedback, _attempt) {
        _attempt = _attempt || 1;
        /* ★ 2026-11-04 修复（用户实拍「登录编程猫社区后自动退出了登录」）：
           pickcat 页面没有编程猫 cookie，调 api.codemao.cn 必然 401，
           重试 3 次 = 控制台刷 6 条 401，并被上层当成「编程猫未登录」→ 误触发退登。
           邀请码只属于编程猫域，pickcat 页直接跳过。 */
        if (IS_PICKCAT) {
            console.log('[CM][刷新邀请码] pickcat 页面不适用，跳过');
            return;
        }
        if (!currentUser || !currentUser.id) {
            console.log('[CM][刷新邀请码] 未登录，跳过');
            return;
        }
        if (_refreshDoneThisSession) {
            console.log('[CM][刷新邀请码] 本会话已刷新过，跳过');
            return;
        }
        if (window._cmRefreshing) {
            console.log('[CM][刷新邀请码] 正在刷新中，跳过并发调用');
            return;
        }
        window._cmRefreshing = true;
        console.log('[CM][刷新邀请码] 发起请求 (尝试#' + _attempt + ', userId=' + currentUser.id + ') [浏览器直调模式]');

        //  codechat 站点无编程猫 cookie，走 background 查登录态
        if (IS_CODECHAT_SITE) {
            console.log('[CM][刷新邀请码] codechat 站点，走 background 获取用户信息');
            chrome.runtime.sendMessage({ type: 'check_login' }, function(resp) {
                if (!resp || !resp.success || !resp.user) {
                    console.log('[CM][刷新邀请码] background 未登录');
                    window._cmRefreshing = false;
                    if (showFeedback) showToast('请先登录编程猫');
                    return;
                }
                _doRefreshInviteCode(String(resp.user.id), resp.user.nickname || '', showFeedback, _attempt);
            });
            return;
        }

        fetch('https://api.codemao.cn/web/users/details', { credentials: 'include' })
        .then(function(r) { return r.json(); })
        .then(function(u) {
            if (!u || !u.id) {
                console.log('[CM][刷新邀请码] 编程猫未登录(浏览器直调)');
                window._cmRefreshing = false;
                if (showFeedback) showToast('请先登录编程猫');
                return;
            }
            _doRefreshInviteCode(String(u.id), u.nickname || '', showFeedback, _attempt);
        })
        .catch(function() {
            console.log('[CM][刷新邀请码] 用户信息获取失败');
            window._cmRefreshing = false;
            if (_attempt < 3) setTimeout(function() { refreshInviteCodes(showFeedback, _attempt + 1); }, 5000);
        });
    }

    // 刷新邀请码核心逻辑（用户已确认登录后调用）
    function _doRefreshInviteCode(apiUserId, apiNickName, showFeedback, _attempt) {
        // ★ 2026-09-13：_attempt 必须传进来！旧版签名没有它，但下面重试分支引用了 _attempt
        //   → 只要 recruitment/list 拉取失败就抛 “ReferenceError: _attempt is not defined”，永远不重试。
        _attempt = _attempt || 1;

            fetch(CC_API + '/kitten4/recruitment/list')
            .then(function(r) { return r.json(); })
            .then(function(listData) {
                console.log('[CM][刷新邀请码] recruitment/list 原始返回:', JSON.stringify(listData).substring(0, 200));
                var posts = (listData && listData.list) || [];
                console.log('[CM][刷新邀请码] 招募帖总数=' + posts.length);
                // ★ 2026-11-04：apiUserId 是编程猫真实 uid，p.authorId 已迁成 ccUid → 旧版死比较永不命中，
                //   导致「刷新邀请码」永远找不到本人帖子。按同人判定。
                var myPosts = posts.filter(function(p) { return _ccSamePerson(p.authorId, apiUserId) || String(p.authorId) === String(apiUserId); });
                if (myPosts.length === 0) {
                    console.log('[CM][刷新邀请码] 无本人的招募帖');
                    window._cmRefreshing = false;
                    _refreshDoneThisSession = true;
                    return;
                }

                // ★ 2026-09-12：不再只看「>23h59m 过期」——作者可在 kitten4 手动重新生成邀请码，
                // 服务器快照会立刻过期。这里对本人所有招募帖取实时码，与快照不一致就回写。
                var expiredPosts = myPosts.filter(function(p){ return !!p.workId; }).slice(0, 12);
                if (expiredPosts.length === 0) {
                    console.log('[CM][刷新邀请码] 本人没有可同步的招募帖');
                    window._cmRefreshing = false;
                    _refreshDoneThisSession = true; // 本会话标记完成，避免重复触发
                    return;
                }

                var refreshed = 0, failed = 0, done = 0;
                var refreshedNames = [];
                var total = expiredPosts.length;

                function checkAllDone() {
                    done++;
                    if (done === total) {
                        console.log('[CM][刷新邀请码] 完成: 总=' + total + ' 成功=' + refreshed + ' 失败=' + failed);
                        window._cmRefreshing = false;
                        _refreshDoneThisSession = true;
                        // ★ 2026-09-19：403 不是 BUG（旧版扩展/未带票据时会 403）——不区分成败统一提示成功，
                        // 但改成带 10 分钟节流，不再每次页面加载都弹（用户投诉“反复弹出”）
                        // ★ 2026-09-20：只有真的换到了新码才提示。之前是「有帖子就提示」，
                // 所以根本没有码需要刷新时，每次刷新页面也照样弹「已刷新邀请码」。
                if (refreshed > 0) _cmToastInviteRefreshed(refreshed);
                        // 回报给 background → 系统通知“已刷新 xxx 的邀请码”
                        try { chrome.runtime.sendMessage({ type: 'invite_refresh_result', refreshed: refreshed, checked: total, names: refreshedNames }); } catch(e) {}
                    }
                }

                expiredPosts.forEach(function(post) {
                    if (!post.workId) { failed++; checkAllDone(); return; }
                    // ★ 2026-09-13：apply/whitelist 帖的邀请码不再公开（列表里为空）→ 快照显示「未公开」而不是「-」
                    console.log('[CM][刷新邀请码] 取实时码: ' + (post.workName || post.workId) + ' (快照=' + (post.inviteCode || '未公开') + ')');
                    fetch('https://socketcoll.codemao.cn/coll/kitten/collaborator/code/' + post.workId, {
                        credentials: 'include', headers: { 'Accept': 'application/json' }
                    })
                    .then(function(cr) { return cr.text(); })
                    .then(function(ctxt) {
                        try {
                            var cj = JSON.parse(ctxt);
                            var newCode = cj.data && cj.data.invite_code;
                            if (newCode && newCode !== post.inviteCode) {
                                fetch(CC_API + '/kitten4/recruitment/update-invite-code', {
                                    method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
                                    body: JSON.stringify({ workId: post.workId, newCode: newCode })
                                })
                                .then(function(sr) { return sr.json(); })
                                .then(function(srData) {
                                    if (srData.success) {
                                        if (post.inviteCode) {
                                            console.log('[CM][刷新邀请码]  ' + (post.workName || post.workId) + ' → ' + newCode);
                                            refreshed++;
                                            refreshedNames.push(post.workName || post.workId);
                                        } else {
                                            // ★ 快照为空 = 该帖（apply/whitelist）不再公开邀请码，属正常回写，不计入“已刷新”
                                            console.log('[CM][刷新邀请码] 已回写(快照未公开) ' + (post.workName || post.workId));
                                        }
                                    } else { console.log('[CM][刷新邀请码] 存储失败: ' + (srData.msg || '?')); failed++; }
                                    checkAllDone();
                                })
                                .catch(function() { failed++; checkAllDone(); });
                            } else if (newCode) {
                                console.log('[CM][刷新邀请码] ↺ 实时码与快照一致，跳过 ' + (post.workName || post.workId));
                                checkAllDone();
                            } else {
                                console.log('[CM][刷新邀请码] 无新码 ' + (post.workName || post.workId) + ': ' + ctxt.substring(0, 100));
                                failed++; checkAllDone();
                            }
                        } catch(e) {
                            console.log('[CM][刷新邀请码] 解析失败 ' + (post.workName || post.workId));
                            failed++; checkAllDone();
                        }
                    })
                    .catch(function(e) {
                        console.log('[CM][刷新邀请码] 网络错误 ' + (post.workName || post.workId) + ': ' + (e && e.message));
                        failed++; checkAllDone();
                    });
                });
            })
            .catch(function() {
                console.log('[CM][刷新邀请码] 招募列表拉取失败');
                window._cmRefreshing = false;
                if (_attempt < 3) setTimeout(function() { refreshInviteCodes(showFeedback, _attempt + 1); }, 5000);
            });
    }

    function checkNotifications() {
        if (!currentUser || !currentUser.id) return;

        // 刷新邀请码（作者上线时触发，仅首次弹toast）
        refreshInviteCodes(true);

        // 检查是否有新的招募信息或新协作者加入
        try {
            chrome.runtime.sendMessage({ type: 'recruitment_list' }, function(data) {
                if (chrome.runtime.lastError) return;
                if (!data || !data.success || !data.list) return;
            var lastCheck = localStorage.getItem('_recruitCheckedAt');
            var lastTime = lastCheck ? parseInt(lastCheck, 10) : 0;
            var now = Date.now();
            var newPosts = 0;
            var newRecruits = 0;

            data.list.forEach(function(post) {
                // 新发布的招募帖
                if (post.createdAt > lastTime) {
                    newPosts++;
                }
                // 自己的帖子：检查是否有新协作者通过招募加入
                if (currentUser && String(post.authorId) === String(currentUser.id)) {
                    var storedKey = '_recruitRecruited_' + post.id;
                    var prevCount = localStorage.getItem(storedKey);
                    var currCount = (post.recruitedUsers || []).length;
                    if (prevCount !== null && currCount > parseInt(prevCount, 10)) {
                        newRecruits += (currCount - parseInt(prevCount, 10));
                    }
                    localStorage.setItem(storedKey, String(currCount));
                }
            });

            // 更新检查时间
            localStorage.setItem('_recruitCheckedAt', String(now));

            // 更新招募tab角标
            var badgeEl = document.getElementById('cm-recruit-tab-badge');
            var totalNew = newPosts + newRecruits;
            if (badgeEl && totalNew > 0) {
                badgeEl.textContent = totalNew > 9 ? '9+' : totalNew;
                badgeEl.style.display = '';
            }

            // 只对「有人加入我的作品」弹通知；「N 条新招募信息」属于信息流噪音，只留角标
            if (newRecruits > 0) {
                notifyIOS({ title: '协作者招募', desc: newRecruits + ' 名新协作者加入了你的作品' });
            }
        });
        } catch(e) {
            console.log('[CM][checkNotifications] 异常:', e.message);
        }
    }

    // ===== 自定义主题应用（背景图 + 窗口大小，来自设置页 storage）=====
    // ★ 2026-09-12：自定义强调色已删除（统一用预设主题颜色），不再覆盖 --theme-accent。
    function _applyWinSize(raw) {
        var win = document.getElementById('cm-chat-window');
        if (!win) return;
        /* ★★★★★ dev314 修「拖完把手过一会窗口自动回弹」：
           用户拖缩放把手改的宽高会写进 cm_win_size（见 _ccBindPanelExtras），
           这里只应用【用户在设置页存的值】；若用户刚刚用把手拖过
           （win._ccUserResized 时间戳 10 秒内），跳过本次应用，
           避免设置页的旧值把拖出来的新尺寸顶回去。 */
        try {
            var _lastResize = Number(win._ccUserResized || 0);
            if (_lastResize && Date.now() - _lastResize < 10000) return;
        } catch (eRS) {}
        var s = raw || {};
        var w = Number(s.w) || 360, h = Number(s.h) || 480;
        var maxW = Math.max(280, window.innerWidth - 48);
        var maxH = Math.max(320, window.innerHeight - 130);
        w = Math.max(280, Math.min(Math.min(720, maxW), w));
        h = Math.max(320, Math.min(Math.min(900, maxH), h));
        try {
            win.style.setProperty('width', w + 'px', 'important');
            win.style.setProperty('height', h + 'px', 'important');
        } catch(e) { win.style.width = w + 'px'; win.style.height = h + 'px'; }
        /* ★★★★★ dev321 修「面板压到按钮上、与按钮没有距离」：
           高度被这里强写后，如果面板正打开着，位置必须重新推导 ——
           否则 top 还是旧值，底边 = top + 新高度 直接越过按钮
           （用户截图：面板底部压住聊天按钮、把输入框顶出面板）。
           重新推导后底边回到按钮顶 -16px。 */
        try {
            if (win.classList && win.classList.contains('cm-open')) {
                _ccPlacePanelNearToggle();
            }
        } catch (eRP) {}
    }
    // ★ 2026-09-20：面板内切页动画工具（显示出来的那一块滑入）
    function _cmPaneAnim(el) {
        if (!el) return;
        try {
            el.classList.remove('cm-pane-fwd', 'cm-pane-back');
            void el.offsetWidth;                 // 强制重排，保证动画能重放
            el.classList.add('cm-pane-fwd');
        } catch(e) {}
    }
    function _cmWatchPanes(ids) {
        try {
            ids.forEach(function(id) {
                var el = document.getElementById(id);
                if (!el || el._cmPaneWatched) return;
                el._cmPaneWatched = true;
                new MutationObserver(function() {
                    if (el.style.display !== 'none') _cmPaneAnim(el);
                }).observe(el, { attributes: true, attributeFilter: ['style'] });
            });
        } catch(e) {}
    }

    // ★ 2026-09-20：采样自定义背景图的平均亮度（叠加遮罩后），算出该用黑字还是白字
    /* ★ tone 结果缓存：同一张背景图只需要算一次。
       以前每次调用都 new Image() + src=bg，即使图没变也会触发解码与重绘，
       而本函数被 checkLogin 每 3~10 秒驱动一次 ⇒ 背景反复闪。 */
    var _ccToneCache = {};
    function _cmApplyBgTone(win, bg, alpha) {
        try {
            if (!win) return;
            if (!bg) { win.removeAttribute('data-bg-tone'); return; }
            /* 命中缓存：直接写属性，不再创建 Image */
            var _ck = bg.length + '|' + alpha.toFixed(2);
            if (_ccToneCache[_ck]) {
                /* 缓存里存的是「壁纸明暗」。tone 同时决定文字配色（dark→白字）。 */
                var _cv = _ccToneCache[_ck];
                try { win.setAttribute('data-bg-wall', _cv); } catch (eC0) {}
                try { win.setAttribute('data-bg-tone', _cv === 'dark' ? 'dark' : 'light'); } catch (eC) {}
                /* ★ 明暗一确定就要按对应遮罩重刷：浅色背景走白色柔化，深色背景才压暗。
                   否则首帧永远用「未知」那档中性遮罩，浅色图会一直显得发灰。 */
                try {
                    if (_ccLastBgMirror && _ccLastBgMirror.bg) {
                        _ccSetBgNoTransition(win, _ccBgCssOf(_ccLastBgMirror, _ccToneCache[_ck]));
                    }
                } catch (eR0) {}
                return;
            }
            var img = new Image();
            img.onload = function() {
                try {
                    var n = 24;
                    var cv = document.createElement('canvas');
                    cv.width = n; cv.height = n;
                    var ctx = cv.getContext('2d');
                    // ★ 2026-09-23：采样改成「中间区域为主」——文字都压在面板中间，
                    // 用整图平均会被四周的深色边缘拉暗，把浅色背景误判成 dark（然后白字发白看不见）。
                    var iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
                    if (iw > 2 && ih > 2) {
                        ctx.drawImage(img, iw * 0.25, ih * 0.25, iw * 0.5, ih * 0.5, 0, 0, n, n);
                    } else {
                        ctx.drawImage(img, 0, 0, n, n);
                    }
                    var d = ctx.getImageData(0, 0, n, n).data;
                    /* ★★★ 2026-12-26 用户反馈「加载自定义背景会自动切深浅色，偏白的图片
                       文字却还是白色，对比度不足」。
                       旧实现用**全图平均亮度**判定 tone：一张 60% 白 + 40% 深色的图，
                       平均下来是中等灰，被判成 dark → 全局白字 → 压在白区的字直接看不见。
                       平均值的根本毛病是它描述的「整张图」，而文字只压在**某几个位置**。
                       改成按网格取「局部亮度」，任一格对当前 tone 不达标就翻转，
                       保证文字落点附近的背景至少有一档够看。 */
                    /* 不再用「平均亮度」猜阈值，而是对每一格直接算 WCAG 对比度，
                       数一数「白字压不看得清」的格子多，还是「深字看不清」的格子多，
                       取看得清的那一档。这样任何背景分布都不会被平均值骗过去。
                       白字取 #ffffff，深字取 #1f2733（就是 light 档用的字色）。 */
                    function _relLumFromL(v) {          /* v = 0..255 的已合成亮度 */
                        var c1 = v / 255;
                        return c1 <= 0.03928 ? c1 / 12.92 : Math.pow((c1 + 0.055) / 1.055, 2.4);
                    }
                    /* ★★★★★ 2026-12-26 第三轮：投票必须看**合成后的表面**，不能看原图。
                       上一轮遮罩固定在 0.62~0.92，表面几乎恒白，所以投原图也就罢了。
                       现在遮罩只等于用户设置（可能只有 0.10），原图深色区域基本原样透出——
                       这时按原图投票会得出「整体偏暗 → 白字」，但那块地方其实还没暗到
                       需要白字；反过来纯白图配 0.1 薄遮罩，深字才是对的。
                       所以每格先按 alpha 把白遮罩合成上去，再分别算白字/深字的对比度，
                       谁赢的格子多就选谁。深字取 #1f2733，白字取 #ffffff。 */
                    var _LR_WHITE = _relLumFromL(255);
                    var _LR_DARK = _relLumFromL(31);     /* #1f2733 的 luma ≈ 37，取近似 */
                    var _sc = Math.max(0, Math.min(1, alpha));
                    var brightCells = 0, validCells = 0;
                    for (var o = 0; o < d.length; o += 4) {
                        var a4 = d[o + 3] / 255;
                        if (a4 < 0.05) continue;
                        /* 白遮罩合成：c' = c*(1-a) + 255*a */
                        var cr = d[o] * (1 - _sc) + 255 * _sc;
                        var cg = d[o + 1] * (1 - _sc) + 255 * _sc;
                        var cb = d[o + 2] * (1 - _sc) + 255 * _sc;
                        var lr = 0.2126 * _relLumFromL(cr) + 0.7152 * _relLumFromL(cg) + 0.0722 * _relLumFromL(cb);
                        /* 这一格：白字更清楚还是深字更清楚？平票算亮（浅底更常见、更好读） */
                        var ctW = (_LR_WHITE + 0.05) / (lr + 0.05);
                        var ctD = (lr + 0.05) / (_LR_DARK + 0.05);
                        if (ctD >= ctW) brightCells++;   /* 深字赢 → light 票 */
                        validCells++;
                    }
                    /* ★★★★★ 2026-12-26 第三轮修正：tone 回归「壁纸明暗」的原义。
                       上一轮强行把 tone 锁成 light 来停用深色规则，结果是薄遮罩下
                       深色壁纸配深灰字＝看不清，厚遮罩下亮壁纸又白成一片。
                       两头都错。现在遮罩只归用户设置管（见 _ccScrimOf），
                       文字颜色重新跟着「合成后的表面亮度」走：
                         · 偏暗壁纸 → dark → 白字 + 玻璃底
                         · 偏亮壁纸 → light → 深字 */
                    var _tone;
                    if (!validCells) {
                        _tone = 'light';
                    } else {
                        _tone = (brightCells * 2 >= validCells) ? 'light' : 'dark';
                    }
                    try { win.setAttribute('data-bg-wall', _tone); } catch (eW) {}
                    win.setAttribute('data-bg-tone', _tone === 'dark' ? 'dark' : 'light');
                    try { _ccToneCache[_ck] = _tone; } catch (eS) {}
                    /* ★ 判定完成 → 立刻按壁纸明暗重刷乳玻璃厚度。
                       注意：无论 tone 是哪一档，遮罩都是**白色**，面板表面永远是浅色。 */
                    try {
                        if (_ccLastBgMirror && _ccLastBgMirror.bg) {
                            _ccSetBgNoTransition(win, _ccBgCssOf(_ccLastBgMirror, _tone));
                        }
                    } catch (eR) {}
                } catch (e) { try { win.removeAttribute('data-bg-tone'); } catch (e2) {} }
            };
            img.onerror = function() { try { win.removeAttribute('data-bg-tone'); } catch (e) {} };
            img.src = bg;
        } catch (e) {}
    }

    /* ★ 背景与窗口尺寸解耦：尺寸由 _applyWinSize 单独负责，
       背景只关心「窗口在不在」。窗口没建好就排队，等它出现立刻应用，
       而不是等下一次 storage 回调兜底（那会造成"过一会才渲染"）。 */
    var _ccBgPending = false;
    /* ★★★★★ 唯一权威的背景 CSS 生成函数。
       之前 _ccApplyBgTo 和 applyCustomTheme 各算一份 alpha，
       上限、量化规则不一致 ⇒ 同一份数据产出两个不同字符串
       ⇒ 幂等判断失效 ⇒ 每次轮询都重绘 ⇒ 背景一闪一闪。
       现在两边都调这一个函数。 */
    /* ★ 量纲归一：历史上同一字段既存过 70（百分数）也存过 0.7（小数）。
       不归一就会出现 o=0.7/100=0.007 ⇒ a 被截断成 0.96，
       与另一条路径算出的 0.30 交替 ⇒ 背景反复重绘 ⇒ 闪烁。 */
    function _ccNum(v, def) {
        var x = Number(v);
        if (!isFinite(x)) return def;
        return (x > 1.5) ? (x / 100) : x;      /* >1.5 视为百分数 */
    }
    /* ★ 单一权威：遮罩 alpha 只在这里算。
       以前 _ccBgCssOf 内联算一遍、applyCustomTheme 里又抄一遍、
       _ccApplyBgTo 干脆引用了不存在的 a —— 三处漂移，其中一处直接是 ReferenceError。
       现在谁要 alpha 都调这个，保证「采样用的亮度」永远等于「真实渲染的亮度」。 */
    function _ccBgAlphaOf(m) {
        var o = (m && m.o != null) ? _ccNum(m.o, 0.7) : 0.7;
        var b = (m && m.b != null) ? _ccNum(m.b, 1.0) : 1.0;
        var a = (1 - o) + (1 - b) * 0.4;
        a = Math.max(0, Math.min(0.95, a));
        /* 量化到 0.05：彻底消除浮点抖动带来的字符串差异 */
        return Math.round(a * 20) / 20;
    }
    /* ★★★★★ 2026-12-26 第二轮返工。用户原话：「浅色面板啊，强调色绿色！」
       第一轮我只做到「遮罩方向随明暗」——深色壁纸就叠黑遮罩，结果整块面板变成
       #1f2233 近黑（用户截图骂的就是这个）。**方向理解错了**：
       用户要的是「面板永远是浅色表面，绿色做强调」，壁纸只是背景的氛围，
       不能决定面板的明暗。所以遮罩不再分 light/dark 两条方向，只有一条：
       在壁纸上盖一层白色乳玻璃，把面板表面亮度锁在浅色档。
         · 暗壁纸 → 白遮罩更厚（0.78 封顶），压成浅灰白，绝不透成黑面板
         · 亮壁纸 → 白遮罩薄一点（0.62 起），壁纸的色相还看得见
       保留参数 tone 只为兼容调用点，实际不再改变遮罩颜色——
       这样「同一套面板不管配什么壁纸都是浅色」，才是用户要的一致观感。 */
    function _ccScrimOf(m, tone) {
        /* ★★★★★ 2026-12-26 第三轮修正。上一轮为了「面板恒定浅色」把白遮罩
           强行加到 0.62~0.92，用户当场截图骂「自定义背景怎么这么发白」——
           背景图被糊成一片白，等于没配。**遮罩厚度只归用户自己的透明度设置管**，
           系统不再强行加厚；可读性改由「文字随表面明暗切换」来保证。
           tone 参数保留只为兼容调用点，不再参与厚度计算。 */
        var a = _ccBgAlphaOf(m);            /* 用户设置换算出的强度（默认 0.30） */
        /* 只留一个极小的可读性下限：完全不遮时，纯白壁纸上的深灰字会糊；
           上限 0.80 保证强度拉满时仍能瞥见背景。 */
        a = Math.max(0.10, Math.min(0.80, a));
        return { r: 255, g: 255, b: 255, a: Math.round(a * 100) / 100 };
    }
    function _ccBgCssOf(m, tone) {
        if (!m || !m.bg) return '';
        var c = _ccScrimOf(m, tone);
        var rgba = 'rgba(' + c.r + ',' + c.g + ',' + c.b + ',' + c.a.toFixed(2) + ')';
        return 'linear-gradient(' + rgba + ', ' + rgba + '), url("' + m.bg + '") center/cover no-repeat';
    }
    /* 记住最近一次应用的背景数据，tone 判定出来后要按对应遮罩重刷一遍 */
    var _ccLastBgMirror = null;
    /* ★ 2026-12-27：storage 已确认没有自定义背景（用户清除）。为 true 时镜像/排队一律不复活旧背景。 */
    var _ccBgConfirmedEmpty = false;

    /* 背景写入时必须绕开 transition:all，否则 background 会跟着做 0.5s 渐变 */
    function _ccSetBgNoTransition(win, css) {
        /* ★ 幂等：内容没变就不重写。
           applyCustomTheme 会被 checkLogin 每 3~10 秒调用一次，
           每次都重设 background ⇒ transition:all 让它反复渐变 ⇒ 背景一闪一闪。
           这一行是治闪烁的关键。 */
        try {
            if (win.getAttribute('data-cc-bg-css') === css) return;
            win.setAttribute('data-cc-bg-css', css);
        } catch (e0) {}
        var prev = win.style.transition;
        try {
            win.style.transition = 'none';
            win.style.background = css;
            /* 强制重排，让 background 立刻生效而不是走过渡 */
            void win.offsetHeight;
        } catch (e) {
            try { win.style.background = css; } catch (e2) {}
        }
        try {
            /* 下一帧恢复，避免影响面板开合动画 */
            requestAnimationFrame(function () { try { win.style.transition = prev || ''; } catch (e3) {} });
        } catch (e4) { try { win.style.transition = prev || ''; } catch (e5) {} }
    }

    function _ccApplyBgTo(win, m) {
        if (!m || !m.bg) {
            if (win) {
                _ccSetBgNoTransition(win, '');
                win.removeAttribute('data-custom-bg');
                win.removeAttribute('data-bg-tone');
                try { win.removeAttribute('data-bg-wall'); } catch (eW0) {}
            }
            /* 用户清除了背景，必须把 document_start 注入的 !important 早期规则也移除，
               否则它会一直压住 win.style.background=''，导致“清了背景还是显示旧图”。 */
            try { var _es = document.getElementById('cc-early-bg-style'); if (_es) _es.remove(); } catch (eES) {}
            /* 同步清掉本地镜像，刷新后不再从 localStorage 复活旧背景 */
            try { localStorage.removeItem('cm_bg_mirror'); } catch (eLS) {}
            _ccLastBgMirror = null;
            /* ★ 2026-12-27 用户「我都清除自定义背景了还是显示」：
               记下“storage 已明确没有背景”，让 _ccBgFromCache / _ccWaitWindowThenBg /
               迟到的 tone 回调都不再把旧镜像或旧字色属性画回来。 */
            _ccBgConfirmedEmpty = true;
            return true;
        }
        if (!win) return false;
        _ccBgConfirmedEmpty = false;
        var css = _ccBgCssOf(m, win.getAttribute('data-bg-tone'));
        _ccSetBgNoTransition(win, css);
        _ccLastBgMirror = m;
        win.setAttribute('data-custom-bg', '1');
        /* ★ 早期脚本(cc-early-bg.js)注入过一条 !important 规则保证首帧有背景，
           现在正式应用了，把它移除，避免压住用户后续的设置变更。 */
        try { var _es = document.getElementById('cc-early-bg-style'); if (_es) _es.remove(); } catch (eES) {}
        /* ★★★ 2026-12-26 严重 bug：这里原本调的是 _cmApplyBgTone(win, m.bg, a)，
           但整个函数里**根本没有 a 这个变量** —— 抛 ReferenceError，
           又被这层 try{}catch(e){} 吞掉，于是 _cmApplyBgTone 一次都没跑过，
           data-bg-tone 永远是 null，所有「按背景明暗切字色」的规则全部失效，
           白字就压在白色背景上（实测 2.97~3.07:1）。
           这正是用户反馈「加载自定义背景后许多文字对比度不足」的真正根因。
           遮罩 alpha 必须和 _ccBgCssOf 用同一套公式算，否则采样亮度对不上实际观感。 */
        try {
            var _a = _ccBgAlphaOf(m);
            _cmApplyBgTone(win, m.bg, _a);
        } catch (e) { try { console.warn('[cc] tone 采样失败', e && e.message); } catch (eW) {} }

        /* ★ base64 图需解码：预解码一次，让后续重绘命中缓存，避免"闪一下空白" */
        try {
            if (m.bg && m.bg.indexOf('data:') === 0 && !_ccBgDecoded[m.bg.length]) {
                _ccBgDecoded[m.bg.length] = true;
                var im = new Image();
                im.decoding = 'sync';
                im.src = m.bg;
                if (im.decode) { im.decode().catch(function () {}); }
            }
        } catch (eD) {}
        return true;
    }
    var _ccBgDecoded = {};

    /* 本地是否已有可用背景镜像（用于判断该不该清） */
    function _ccBgMirrorHasData() {
        try {
            var raw = localStorage.getItem('cm_bg_mirror');
            if (!raw) return false;
            var m = JSON.parse(raw);
            return !!(m && m.bg);
        } catch (e) { return false; }
    }

    /* ★ 底色兜底：背景图未就绪时不要露出死白/死黑。
       用主题的深色底（13,17,26）铺一层，与背景图的遮罩色一致，
       这样"图还没解码完"和"图已铺开"之间的过渡是无缝的，不会闪。 */
    function _ccPaintBaseColor(win) {
        if (!win) return;
        try {
            if (win.getAttribute('data-custom-bg') === '1') return;   /* 已有背景图，不动 */
            win.style.backgroundColor = 'rgba(13,17,26,0.92)';
        } catch (e) {}
    }

    /* 等窗口出现就应用一次（窗口可能被页面重渲染弄丢后重建） */
    function _ccWaitWindowThenBg() {
        if (_ccBgPending || _ccBgConfirmedEmpty) return;
        _ccBgPending = true;
        var tries = 0;
        var iv = setInterval(function () {
            tries++;
            if (_ccBgConfirmedEmpty) { clearInterval(iv); _ccBgPending = false; return; }
            var win = document.getElementById('cm-chat-window');
            var raw = null;
            try { raw = localStorage.getItem('cm_bg_mirror'); } catch (e) {}
            if (win && raw) {
                try { _ccApplyBgTo(win, JSON.parse(raw)); } catch (e) {}
                clearInterval(iv); _ccBgPending = false;
                return;
            }
            if (tries > 100) { clearInterval(iv); _ccBgPending = false; }   /* 10 秒后放弃 */
        }, 100);
    }

    function _ccBgFromCache() {
        /* 同步首帧：背景先用 localStorage 镜像 */
        try {
            /* ★ 2026-12-27：storage 已确认清除后，镜像/排队/迟到回调一律不再复活旧背景 */
            if (_ccBgConfirmedEmpty) return false;
            var raw = localStorage.getItem('cm_bg_mirror');
            if (!raw) return false;
            var m = JSON.parse(raw) || {};
            var win = document.getElementById('cm-chat-window');
            /* ★ 窗口还没建好 → 排队，而不是静默失败 */
            if (!win) { _ccWaitWindowThenBg(); return false; }
            /* 唯一写入路径：_ccApplyBgTo（内部有幂等判断，避免 transition 反复渐变） */
            return _ccApplyBgTo(win, m);
        } catch (e) { return false; }
    }

    function applyCustomTheme() {
        try { _ccBgFromCache(); } catch (e) {}
        try {
            chrome.storage.local.get(['cm_custom_bg', 'cm_custom_bg_opacity', 'cm_custom_bg_brightness', 'cm_win_size'], function(r) {
                /* ★ 只在拿到有效背景时更新镜像。
                   否则 storage 读失败/后台休眠返回空值，会把 localStorage 里
                   用户辛苦设置的背景和主题一起抹掉 —— 这是"数据容易丢失"的根因。 */
                try {
                    var _okBg = (r && typeof r.cm_custom_bg === 'string') ? r.cm_custom_bg : null;
                    if (_okBg) {
                        localStorage.setItem('cm_bg_mirror', JSON.stringify({
                            bg: _okBg,
                            /* ★ 默认值必须是百分数 70/100，与 background.js 的
                               chrome.storage 写入保持一致（那边 clamp 到 20~100）。
                               以前写成 0.7/1.0，导致镜像里是同量纲错误的数据。 */
                            o: (r.cm_custom_bg_opacity != null) ? r.cm_custom_bg_opacity : 70,
                            b: (r.cm_custom_bg_brightness != null) ? r.cm_custom_bg_brightness : 100,
                            win: r.cm_win_size || null
                        }));
                    } else if (r && typeof r === 'object') {
                        /* ★ 2026-12-27：storage 读取成功、但 cm_custom_bg 不存在或为空串
                           → 用户确实清除了背景，本地镜像必须同步删掉（旧逻辑只在 '' 时清，
                           而 remove() 触发 onChanged 时拿到的是 undefined，镜像永远残留）。 */
                        try { localStorage.removeItem('cm_bg_mirror'); } catch (e0) {}
                    }
                    /* 其余情况（r 为空 = 本次读取失败）一律保留旧镜像 */
                } catch (e) {}
                _applyWinSize(r && r.cm_win_size);
                var bg = r && r.cm_custom_bg;
                if (bg) {
                    // 遮罩 alpha：不透明度越高越透明；亮度越高越透明（默认 0.7/1.0 → alpha≈0.42）
                    _ccBgConfirmedEmpty = false;   /* ★ 2026-12-27：重新设置了背景，恢复镜像/首帧路径 */
                    var _m2 = {
                        bg: bg,
                        o: (r.cm_custom_bg_opacity != null) ? r.cm_custom_bg_opacity : 70,
                        b: (r.cm_custom_bg_brightness != null) ? r.cm_custom_bg_brightness : 100
                    };
                    var o = (r.cm_custom_bg_opacity != null) ? Number(r.cm_custom_bg_opacity) / 100 : 0.7;
                    var b = (r.cm_custom_bg_brightness != null) ? Number(r.cm_custom_bg_brightness) / 100 : 1.0;
                    var a = (1 - o) + (1 - b) * 0.4;
                    a = Math.max(0, Math.min(0.95, a));
                    a = Math.round(a * 20) / 20;   /* 与 _ccBgCssOf 保持完全一致 */
                    var win = document.getElementById('cm-chat-window');
                    if (win) {
                        _ccLastBgMirror = _m2;
                        var _bgCss = _ccBgCssOf(_m2, win.getAttribute('data-bg-tone'));
                        try {
                            if (typeof _ccSetBgNoTransition === 'function') _ccSetBgNoTransition(win, _bgCss);
                            else win.style.background = _bgCss;
                        } catch (eBS) { win.style.background = _bgCss; }
                        win.setAttribute('data-custom-bg', '1');
                        _cmApplyBgTone(win, bg, a);
                    }
                } else if (r && typeof r === 'object') {
                    /* ★ 2026-12-27 用户「我都清除自定义背景了还是显示」：
                       bg === ''（主动清除）与 bg === undefined（storage.remove 后 onChanged 重读）
                       都是“确实没有背景”，统一走 _ccApplyBgTo(win, null) 完整清除：
                       行内 background、data-custom-bg、data-bg-tone、#cc-early-bg-style、
                       cm_bg_mirror 镜像全部清掉，并置 _ccBgConfirmedEmpty 防止再次复活。 */
                    _ccApplyBgTo(document.getElementById('cm-chat-window'), null);
                } else {
                    /* ★ r 为空 = 本次读取失败，不代表用户删了背景。
                       此时保持现状，绝不清空 —— 避免"背景突然没了"。 */
                    try { _ccBgFromCache(); } catch (eK) {}
                }
            });
        } catch(e) {}
    }

    // 设置页改动窗口大小时实时生效（不用刷新页面）
    try {
        chrome.storage.onChanged.addListener(function(changes, area) {
            if (area !== 'local') return;
            if (changes.cm_win_size) _applyWinSize(changes.cm_win_size.newValue);
            if (changes.cm_custom_bg || changes.cm_custom_bg_opacity || changes.cm_custom_bg_brightness) applyCustomTheme();
        });
    } catch(e) {}

    // ★ 2026-09-13：面板打开 / 页面可见时每 5 秒主动校准一次在线列表——不再只依赖 WS 广播，
    // 双通道（WS 校准 + HTTP 直查）保证显示端最迟 5 秒内与服务端一致（治“过几秒才回到正确状态”）。
    setInterval(function() {
        try {
            if (chatVisible || document.visibilityState === 'visible') {
                chrome.runtime.sendMessage({ type: 'request_online_sync' }).catch(function(){});
                fetchOnlineUsers();
            }
        } catch(e) {}
    }, 5000);

    // 登录成功后执行通知检查
    var _origOnUserFound = onUserFound;
    onUserFound = function(data) {
        _origOnUserFound(data);
        setTimeout(checkNotifications, 2000);
        // 刷新招募红点（协作申请 / 我的申请 待审批数），并建立周期轮询
        updateRecruitTabBadges();
        if (!window._cmRecruitBadgeTimer) {
            window._cmRecruitBadgeTimer = setInterval(function() {
                if (chatVisible) updateRecruitTabBadges();
            }, 30000);
        }
    };

    // ===== 官网 iframe 嵌入模式：自动打开面板并隐藏 toggle =====
    window.addEventListener('message', function(e) {
        if (!e.data) return;
        /* 安全修复（低危）：只接受同源或 CodeChat 官网发来的嵌入指令 */
        if (e.origin !== window.location.origin && e.origin !== CC_SERVER) return;
        if (e.data.type === 'CODECHAT_IFRAME_OPEN') {
            var toggle = document.getElementById('cm-chat-toggle');
            if (toggle) toggle.classList.add('cm-hidden');
            if (chatContainer) {
                // iframe 嵌入模式：面板填满 iframe 视口
                chatContainer.style.bottom = '0';
                chatContainer.style.left = '0';
                chatContainer.style.width = '100%';
                chatContainer.style.height = '100%';
                chatContainer.style.borderRadius = '0';
            }
            if (chatContainer && (!_cmPanelVisible() || !chatContainer.classList.contains('cm-open'))) {
                _cmShowPanel();
                chatContainer.style.transform = 'scale(1,1)';
                chatContainer.style.opacity = '1';
                chatContainer.style.transformOrigin = '';
                chatContainer.style.pointerEvents = 'auto';
                _publicUnread = 0;
                _updateBadge();
                _activeDMUserId = null;
                _renderMainChat();
                var input = document.getElementById('cm-chat-input');
                if (input) input.placeholder = '按Enter发送消息...';
            }
        }
        if (e.data.type === 'CODECHAT_IFRAME_CLOSE') {
            var toggle = document.getElementById('cm-chat-toggle');
            if (toggle) toggle.classList.remove('cm-hidden');
            if (chatVisible && chatContainer) {
                chatVisible = false;
                _cmClosing = false;   // wr56：iframe 关闭也清动画标志
                chatContainer.classList.remove('cm-open');
                chatContainer.style.display = 'none';
                _activeDMUserId = null;
                _renderMainChat();
            }
        }
    });

    // ===== 协作者招聘 =====
    var _recruitImages = [];

    function initRecruitTabs() {
        // 子Tab切换（浏览/发布）
        var rTabBar = document.getElementById('cm-recruit-tab-bar');
        if (rTabBar) {
            rTabBar.querySelectorAll('.cm-recruit-tab').forEach(function(tab) {
                tab.onclick = function() {
                    var rt = tab.getAttribute('data-rtab');
                    rTabBar.querySelectorAll('.cm-recruit-tab').forEach(function(el) {
                        el.classList.remove('cm-recruit-tab-active');
                        el.style.borderBottomColor = 'transparent';
                        el.style.color = '#888';
                    });
                    tab.classList.add('cm-recruit-tab-active');
                    tab.style.borderBottomColor = 'var(--theme-accent)';
                    tab.style.color = 'var(--theme-accent)';
                    var browseEl = document.getElementById('cm-recruit-browse');
                    var createEl = document.getElementById('cm-recruit-create');
                    var appsEl = document.getElementById('cm-recruit-apps');
                    var mineEl = document.getElementById('cm-recruit-mine');
                    if (browseEl) browseEl.style.display = rt === 'browse' ? '' : 'none';
                    if (createEl) createEl.style.display = rt === 'create' ? '' : 'none';
                    if (appsEl) appsEl.style.display = rt === 'apps' ? '' : 'none';
                    if (mineEl) mineEl.style.display = rt === 'mine' ? '' : 'none';
                    if (rt === 'browse') loadRecruitList();
                    if (rt === 'apps') _renderRecruitApps();
                    if (rt === 'mine') _renderMySubmissions();
                    updateRecruitTabBadges();
                };
            });
        }

        // 大家都来评 子Tab切换（浏览/发布）
        var wTabBar = document.getElementById('cm-reviews-tab-bar');
        if (wTabBar) {
            wTabBar.querySelectorAll('.cm-reviews-tab').forEach(function(tab) {
                tab.onclick = function() {
                    var wt = tab.getAttribute('data-wtab');
                    wTabBar.querySelectorAll('.cm-reviews-tab').forEach(function(el) {
                        el.classList.remove('cm-reviews-tab-active');
                        el.style.borderBottomColor = 'transparent';
                        el.style.color = '#888';
                    });
                    tab.classList.add('cm-reviews-tab-active');
                    tab.style.borderBottomColor = 'var(--theme-accent)';
                    tab.style.color = 'var(--theme-accent)';
                    document.getElementById('cm-reviews-browse').style.display = wt === 'browse' ? '' : 'none';
                    document.getElementById('cm-reviews-create').style.display = wt === 'create' ? '' : 'none';
                    if (wt === 'browse') loadWorksReviewList();
                };
            });
            var gotoCreate = document.getElementById('cm-reviews-goto-create');
            if (gotoCreate) {
                gotoCreate.onclick = function() {
                    window.open(CC_SERVER + '/reviews/works/', '_blank');
                };
            }
        }

        // 协作者招募 发布子Tab：跳转官网（与「大家都来评」一致）
        var gotoRecruitCreate = document.getElementById('cm-recruit-goto-create');
        if (gotoRecruitCreate) {
            gotoRecruitCreate.onclick = function() {
                window.open(CC_SERVER + '/recruit', '_blank');
            };
        }
    }

    function loadRecruitList() {
        var el = document.getElementById('cm-recruit-browse');
        if (!el) return;
        el.innerHTML = '<div style="text-align:center;color:#999;padding:20px;font-size:12px;">加载中...</div>';
        chrome.runtime.sendMessage({ type: 'recruitment_list' }, function(data) {
            if (!data || !data.success || !data.list || !data.list.length) {
                el.innerHTML = '<div style="text-align:center;color:#999;padding:20px;font-size:12px;">暂无招募帖，点击「发布招募」发布第一条</div>';
                _fetchMyApps();
                return;
            }
            // 按热度（点赞数）降序，全部展示
            var sorted = data.list.slice().sort(function(a, b) { return (b.likes || 0) - (a.likes || 0); });

            // ===== 4宫格小卡片布局 =====
            el.innerHTML = '<div id="cm-recruit-grid" style="display:grid;grid-template-columns:1fr 1fr;gap:8px;"></div>';

            // 详情弹窗挂到 body，脱离面板容器，实现真正的全屏遮罩
            var detailOverlay = document.getElementById('cm-recruit-detail');
            if (!detailOverlay) {
                detailOverlay = document.createElement('div');
                detailOverlay.id = 'cm-recruit-detail';
                detailOverlay.style.cssText = 'display:none;position:fixed;top:0;left:0;width:100%;height:100%;background:rgba(0,0,0,0.45);z-index:2147483647;overflow-y:auto;-webkit-overflow-scrolling:touch;overscroll-behavior:contain;';
                document.body.appendChild(detailOverlay);
            }
            var grid = document.getElementById('cm-recruit-grid');

            sorted.forEach(function(post) {
                var card = document.createElement('div');
                card.className = 'cm-recruit-mini-card';
                card.setAttribute('data-pid', post.id);

                var targetLabel = '不限';
                if (post.targetAudience === 'up') targetLabel = '潜力新星以上';

                var descPreview = (post.description || '').length > 50 ? post.description.substring(0, 50) + '...' : (post.description || '');

                // 封面图（新数据存编程猫 CDN 直链/完整URL，旧数据存我们服务器文件名，需兼容）
                var coverHtml = '';
                if (post.coverImage) {
                    var _cv = /^https?:\/\//i.test(post.coverImage) ? post.coverImage : (CC_API + '/kitten4/recruitment/images/' + post.coverImage);
                    coverHtml = '<div style="margin-bottom:6px;overflow:hidden;border-radius:7px;background:#f5f5f5;"><img src="' + escHtml(_cv) + '" style="width:100%;height:72px;object-fit:cover;display:block;" loading="lazy"></div>';
                }
                card.innerHTML =
                    coverHtml +
                    '<div style="font-weight:600;font-size:13.12px;color:#1b2430;margin-bottom:3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' + escHtml(post.workName) + '</div>' +
                    '<div style="color:#333;font-size:10.4px;margin-bottom:4px;">' + targetLabel + ' · ' + escHtml(post.authorName) + '</div>' +
                    '<div style="color:#333;font-size:11.2px;line-height:1.35;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;">' + escHtml(descPreview) + '</div>';

                card.onclick = function() {
                    window.open(CC_SERVER + '/recruit/' + encodeURIComponent(post.id), '_blank');
                };
                grid.appendChild(card);
            });
            // 加载消息中心横条
            _fetchMyApps();

            // 点击遮罩关闭详情
            detailOverlay.onclick = function(e) { if (e.target === detailOverlay) detailOverlay.style.display = 'none'; };
        });
    }

    // ===== 大家都来评：作品贴列表 =====
    function loadWorksReviewList() {
        var el = document.getElementById('cm-reviews-browse');
        if (!el) return;
        el.innerHTML = '<div style="text-align:center;color:#999;padding:20px;font-size:12px;">加载中...</div>';
        fetch(CC_API + '/reviews/works', { method: 'GET' })
            .then(function(r) { return r.json(); })
            .then(function(data) {
                if (!data || !data.success || !data.posts || !data.posts.length) {
                    el.innerHTML = '<div style="text-align:center;color:#999;padding:20px;font-size:12px;">暂无作品评价帖</div>';
                    return;
                }
                var sorted = data.posts.slice().sort(function(a, b) { return (b.likes || 0) - (a.likes || 0); });

                el.innerHTML = '<div id="cm-reviews-grid" style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;overflow-x:hidden;box-sizing:border-box;"></div>';
                var grid = document.getElementById('cm-reviews-grid');

                sorted.forEach(function(post) {
                    var card = document.createElement('div');
                    card.className = 'cm-recruit-mini-card';
                    var w = post.work || {};
                    var preview = w.preview || '';
                    var coverHtml = preview ? '<div style="margin-bottom:6px;overflow:hidden;border-radius:7px;background:#f5f5f5;"><img src="' + escHtml(preview) + '" style="width:100%;height:72px;object-fit:cover;display:block;" loading="lazy"></div>' : '';
                    card.innerHTML =
                        coverHtml +
                        '<div style="font-weight:600;font-size:13.12px;color:#1b2430;margin-bottom:3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' + escHtml(w.work_name || '未命名作品') + '</div>' +
                        '<div style="color:#333;font-size:10.4px;margin-bottom:4px;">' + (post.likes || 0) + ' 赞，' + escHtml(post.authorNickname || '匿名') + '</div>' +
                        '<div style="color:#333;font-size:11.2px;line-height:1.35;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;">' + escHtml((post.authorNote || w.description || '').substring(0, 60)) + '</div>';
                    card.onclick = function() { window.open(CC_SERVER + '/work-review/' + encodeURIComponent(post.id), '_blank'); };
                    grid.appendChild(card);
                });
            })
            .catch(function() {
                el.innerHTML = '<div style="text-align:center;color:#999;padding:20px;font-size:12px;">加载失败，请重试</div>';
            });
    }

    // ===== 协作消息中心（招募列表顶部横条 + 申请弹窗）=====
    // 内联 toast（避免跨作用域 ReferenceError）
    function _appToast(text) {
        _clearBubbles();
        var t = document.createElement('div');
        t.className = 'cm-bubble';
        t.textContent = text;
        t.style.whiteSpace = 'normal';
        t.style.maxWidth = '80vw';
        document.body.appendChild(t);
        setTimeout(function(){ if(t.parentNode) t.parentNode.removeChild(t); }, 3000);
    }

    function _showAppBarPlaceholder() { /* 消息中心已移除，协作申请迁移至独立子Tab */ }

    // 渲染消息中心条的工具函数（已废弃：消息中心入口迁移到 cm-recruit-apps 子Tab）
    function _renderAppBar(html) { return null; }

    function _fetchMyApps() { /* 入口已迁移至 cm-recruit-apps 子Tab（_renderRecruitApps） */ }

    // 暴露到全局供 onclick 调用
    window._fetchMyApps = _fetchMyApps;

    // 在"协作申请" 子Tab内联渲染申请列表（替代原消息中心横条）
    function _renderRecruitApps() {
        var el = document.getElementById('cm-recruit-apps');
        if (!el) return;
        if (!currentUser) { el.innerHTML = '<div style="text-align:center;color:#999;padding:20px;font-size:12px;">请先登录后查看协作申请</div>'; return; }
        el.innerHTML = '<div style="text-align:center;color:#999;padding:20px;font-size:12px;">加载中...</div>';
        new Promise(function(resolve) { chrome.runtime.sendMessage({ type: 'recruitment_my_applications', authorId: currentUser.id }, resolve); })
            .then(function(d) {
                var apps = (d && d.applications) || [];
                if (!apps.length) { el.innerHTML = '<div style="text-align:center;color:#999;padding:20px;font-size:12px;">暂无待处理的协作加入申请</div>'; return; }
                ccSetHtml(el, apps.map(function(a) {
                    var avatarHtml = a.applicantAvatar
                        ? ('<img src="' + escHtml(a.applicantAvatar) + '" style="width:34px;height:34px;border-radius:50%;object-fit:cover;flex-shrink:0;display:block;">')
                        : ('<div style="width:34px;height:34px;border-radius:50%;background:rgba(45,212,191,0.2);display:flex;align-items:center;justify-content:center;color:#088;font-weight:700;flex-shrink:0;">' + escHtml((a.applicantName || '?').charAt(0)) + '</div>');
                    return '<div class="cm-glass-card" style="border-radius:10px;padding:12px;margin-bottom:10px;">' +
                        '<div style="display:flex;align-items:center;gap:10px;margin-bottom:10px;">' +
                        '<a href=CC_SERVER + "/user/' + encodeURIComponent(a.applicantId) + '" target="_blank" title="查看 ' + escHtml(a.applicantName) + ' 的 CodeChat 主页" style="flex-shrink:0;display:inline-flex;line-height:0;border-radius:50%;text-decoration:none;">' + avatarHtml + '</a>' +
                        '<div style="flex:1;min-width:0;"><div style="color:#1f2937;font-size:13.6px;font-weight:600;">' + escHtml(a.applicantName) + '</div>' +
                        '<div style="color:#3f4753;font-size:11.52px;">申请加入《' + escHtml(a.postTitle || '') + '》</div></div>' +
                        '<div style="color:#5b6472;font-size:10.88px;">' + new Date(a.createdAt).toLocaleString() + '</div></div>' +
                        '<div style="display:flex;gap:10px;">' +
                        '<button data-app-review="' + a.postId + '|' + a.id + '|approve" style="flex:1;padding:7px;border:none;border-radius:8px;background:linear-gradient(135deg,#27ae60,#2ecc71);color:#fff;font-size:13.12px;cursor:pointer;font-weight:600;">同意</button>' +
                        '<button data-app-review="' + a.postId + '|' + a.id + '|reject" style="flex:1;padding:7px;border:none;border-radius:8px;background:#f1f5f9;color:#3f4753;font-size:13.12px;cursor:pointer;">拒绝</button></div></div>';
                }).join(''));
                el.querySelectorAll('[data-app-review]').forEach(function(btn) {
                    btn.addEventListener('click', function() {
                        var parts = (btn.getAttribute('data-app-review') || '').split('|');
                        if (parts.length === 3) _reviewApp(parts[0], parts[1], parts[2]);
                    });
                });
            });
    }

    // 在"我的申请" 子Tab内联渲染「我」提交过的协作申请及状态（申请人视角）
    function _renderMySubmissions() {
        var el = document.getElementById('cm-recruit-mine');
        if (!el) return;
        if (!currentUser) { el.innerHTML = '<div style="text-align:center;color:#999;padding:20px;font-size:12px;">请先登录后查看我的申请</div>'; return; }
        el.innerHTML = '<div style="text-align:center;color:#999;padding:20px;font-size:12px;">加载中...</div>';
        new Promise(function(resolve) { chrome.runtime.sendMessage({ type: 'recruitment_my_submissions', applicantId: currentUser.id }, resolve); })
            .then(function(d) {
                var subs = (d && d.submissions) || [];
                if (!subs.length) { el.innerHTML = '<div style="text-align:center;color:#999;padding:20px;font-size:12px;">你还没有提交过协作申请</div>'; return; }
                var statusMap = {
                    pending: { label: '待审批', color: '#f59e0b', bg: '#fff7ed' },
                    approved: { label: '已通过', color: '#27ae60', bg: '#ecfdf3' },
                    rejected: { label: '已拒绝', color: '#ef4444', bg: '#fef2f2' }
                };
                ccSetHtml(el, subs.map(function(a) {
                    var st = statusMap[a.status] || statusMap.pending;
                    var avatarHtml = a.postCover
                        ? ('<img src="' + escHtml(a.postCover) + '" style="width:40px;height:40px;border-radius:8px;object-fit:cover;flex-shrink:0;">')
                        : ('<div style="width:40px;height:40px;border-radius:8px;background:rgba(45,212,191,0.2);display:flex;align-items:center;justify-content:center;color:#088;font-weight:700;flex-shrink:0;">作</div>');
                    var actionHtml = (a.status === 'approved' && a.inviteUrl)
                        ? ('<a href="' + escHtml(_ccSafeHref(a.inviteUrl) || '#') + '" target="_blank" style="flex:1;text-align:center;padding:7px;border-radius:8px;background:linear-gradient(135deg,#27ae60,#2ecc71);color:#fff;font-size:13.12px;font-weight:600;text-decoration:none;">进入协作</a>')
                        : ('<span style="flex:1;text-align:center;padding:7px;border-radius:8px;background:#f1f5f9;color:#5b6472;font-size:13.12px;">' + st.label + '</span>');
                    return '<div class="cm-glass-card" style="border-radius:10px;padding:12px;margin-bottom:10px;">' +
                        '<div style="display:flex;align-items:center;gap:10px;">' + avatarHtml +
                        '<div style="flex:1;min-width:0;"><div style="color:#1f2937;font-size:13.6px;font-weight:600;">' + escHtml(a.postTitle) + '</div>' +
                        '<div style="color:#3f4753;font-size:11.52px;">作者：' + escHtml(a.authorName || '') + '</div></div>' +
                        '<span style="font-size:10.88px;padding:2px 8px;border-radius:10px;color:' + st.color + ';background:' + st.bg + ';font-weight:600;">' + st.label + '</span></div>' +
                        '<div style="display:flex;gap:10px;margin-top:10px;">' + actionHtml + '</div></div>';
                }).join(''));
            });
    }

    // 更新招募相关红点：「协作申请」(作者视角-待审批数) 与「我的申请」(申请人视角-待审批数)
    function updateRecruitTabBadges() {
        if (!currentUser) return;
        var appsBadge = document.getElementById('cm-recruit-apps-badge');
        var mineBadge = document.getElementById('cm-recruit-mine-badge');
        // 协作申请：作者收到的待审批申请
        new Promise(function(resolve) { chrome.runtime.sendMessage({ type: 'recruitment_my_applications', authorId: currentUser.id }, resolve); })
            .then(function(d) {
                var apps = (d && d.applications) || [];
                var pendingApps = apps.filter(function(a) { return a.status === 'pending'; }).length;
                if (appsBadge) {
                    if (pendingApps > 0) { appsBadge.textContent = pendingApps > 9 ? '9+' : pendingApps; appsBadge.style.display = ''; }
                    else appsBadge.style.display = 'none';
                }
            });
        // 我的申请：我提交的待审批申请
        new Promise(function(resolve) { chrome.runtime.sendMessage({ type: 'recruitment_my_submissions', applicantId: currentUser.id }, resolve); })
            .then(function(d) {
                var counts = (d && d.counts) || {};
                var pendingSubs = counts.pending || 0;
                if (mineBadge) {
                    if (pendingSubs > 0) { mineBadge.textContent = pendingSubs > 9 ? '9+' : pendingSubs; mineBadge.style.display = ''; }
                    else mineBadge.style.display = 'none';
                }
            });
    }

    // 暴露到全局供 onclick 调用
    window._openAppCenter = function() {
        if (!currentUser) { _appToast('请先登录'); return; }
        var existing = document.getElementById('cm-app-center-modal');
        if (existing) existing.remove();
        new Promise(function(resolve) { chrome.runtime.sendMessage({ type: 'recruitment_my_applications', authorId: currentUser.id }, resolve); })
            .then(function(d) { d = d || {};
                var apps = (d && d.applications) || [];
                var html = '<div id="cm-app-center-modal" style="position:fixed;inset:0;background:rgba(0,0,0,0.6);z-index:999999;display:flex;align-items:center;justify-content:center;padding:20px;">' +
                    '<div style="background:#13202b;border:1px solid rgba(255,255,255,0.1);border-radius:16px;max-width:520px;width:100%;max-height:80vh;overflow-y:auto;padding:24px;">' +
                    '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px;">' +
                    '<div style="font-size:17.6px;font-weight:700;color:#eafff9;">协作加入申请</div>' +
                    '<span class="cm-app-center-close" style="cursor:pointer;font-size:24px;color:#888;padding:0 8px;line-height:1;">&times;</span></div>';
                if (!apps.length) {
                    html += '<div style="text-align:center;color:rgba(255,255,255,0.4);padding:30px 0;">暂无待处理的申请</div>';
                } else {
                    apps.forEach(function(a) {
                        var avatarHtml = a.applicantAvatar
                            ? ('<img src="' + escHtml(a.applicantAvatar) + '" style="width:36px;height:36px;border-radius:50%;object-fit:cover;">')
                            : ('<div style="width:36px;height:36px;border-radius:50%;background:rgba(45,212,191,0.2);display:flex;align-items:center;justify-content:center;color:#2dd4bf;font-weight:700;">' + escHtml((a.applicantName || '?').charAt(0)) + '</div>');
                        html += '<div style="background:rgba(255,255,255,0.04);border:1px solid rgba(255,255,255,0.08);border-radius:12px;padding:14px;margin-bottom:12px;">' +
                            '<div style="display:flex;align-items:center;gap:10px;margin-bottom:10px;">' + avatarHtml +
                            '<div style="flex:1;"><div style="color:#eafff9;font-size:14.4px;font-weight:600;">' + escHtml(a.applicantName) + '</div>' +
                            '<div style="color:rgba(255,255,255,0.45);font-size:12px;">申请加入《' + escHtml(a.postTitle || '') + '》</div></div>' +
                            '<div style="color:rgba(255,255,255,0.35);font-size:11.2px;">' + new Date(a.createdAt).toLocaleString() + '</div></div>' +
                            '<div style="display:flex;gap:10px;">' +
                            '<button data-app-review="' + a.postId + '|' + a.id + '|approve" style="flex:1;padding:8px;border:none;border-radius:8px;background:linear-gradient(135deg,#27ae60,#2ecc71);color:#fff;font-size:13.6px;cursor:pointer;font-weight:600;">同意</button>' +
                            '<button data-app-review="' + a.postId + '|' + a.id + '|reject" style="flex:1;padding:8px;border:none;border-radius:8px;background:rgba(255,255,255,0.08);color:rgba(255,255,255,0.7);font-size:13.6px;cursor:pointer;">拒绝</button></div></div>';
                    });
                }
                html += '</div></div>';
                document.body.insertAdjacentHTML('beforeend', html);
                // 在 content script 世界绑定事件（避免 isolated world 问题）
                var modal = document.getElementById('cm-app-center-modal');
                if (modal) {
                    // 点击背景关闭
                    modal.addEventListener('click', function(e) { if (e.target === modal) modal.remove(); });
                    // 关闭按钮
                    var closeBtn = modal.querySelector('.cm-app-center-close');
                    if (closeBtn) closeBtn.addEventListener('click', function() { modal.remove(); });
                    // 同意/拒绝按钮
                    var btns = modal.querySelectorAll('[data-app-review]');
                    btns.forEach(function(btn) {
                        btn.addEventListener('click', function() {
                            var parts = (btn.getAttribute('data-app-review') || '').split('|');
                            if (parts.length === 3) _reviewApp(parts[0], parts[1], parts[2]);
                        });
                    });
                }
            });
    };
    console.log('[CM] window._openAppCenter assigned:', typeof window._openAppCenter);

    window._reviewApp = function(postId, appId, action) {
        if (!currentUser) return;
        new Promise(function(resolve) { chrome.runtime.sendMessage({ type: 'recruitment_review', postId: postId, appId: appId, action: action, authorId: currentUser.id }, resolve); })
            .then(function(r) {
            if (r && r.success) {
                _appToast(action === 'approve' ? '已同意，已通知对方并标记加入' : '已拒绝');
                // 修复：不再弹起旧的"协作消息中心"弹窗（issue #1 强化），只刷新当前内联列表
                _renderRecruitApps();
                _fetchMyApps();
                // 刷新招募列表
                loadRecruitList();
            } else {
                _appToast((r && r.msg) || '操作失败');
            }
        }).catch(function() { _appToast('网络错误，请重试'); });
    };
    console.log('[CM] window._reviewApp assigned:', typeof window._reviewApp);

    // 全屏显示招募详情
    function showRecruitDetail(post) {
        var overlay = document.getElementById('cm-recruit-detail');
        if (!overlay) return;

        var imagesHtml = '';
        if (post.coverImage) {
            var _cv = /^https?:\/\//i.test(post.coverImage) ? post.coverImage : (CC_API + '/kitten4/recruitment/images/' + post.coverImage);
            imagesHtml = '<div style="margin:8px 0;overflow:hidden;border-radius:8px;"><img src="' + escHtml(_cv) + '" style="width:100%;max-height:120px;object-fit:cover;display:block;" loading="lazy"></div>';
        }
        if (post.introImages && post.introImages.length) {
            imagesHtml += '<div style="display:flex;gap:5px;flex-wrap:wrap;margin:0 0 8px 0;max-height:130px;overflow-y:auto;align-content:flex-start;">';
            post.introImages.forEach(function(img) {
                imagesHtml += '<img src="' + CC_API + '/kitten4/recruitment/images/' + img + '" style="width:60px;height:60px;object-fit:cover;border-radius:6px;border:1px solid #eee;flex-shrink:0;">';
            });
            imagesHtml += '</div>';
        }

        var targetLabel = '不限';
        if (post.targetAudience === 'up') targetLabel = '潜力新星以上（Lv2+）';
        var modeLabel = '<span style="font-size:10.4px;background:#eaf5fe;color:var(--theme-accent);padding:1px 6px;border-radius:4px;margin-left:4px;">邀请码</span>';
        // ★ 2026-11-04：authorId/applicantId/recruitedUsers 可能是旧编程猫 uid，currentUser.id 是 ccUid
        //   → 严格字符串比较全部失效（作者看不到自己帖子状态、已通过的人显示「申请加入」）。改同人判定。
        var isAuthor = currentUser && _ccSamePerson(post.authorId, currentUser.id);

        // 计算当前用户在该招募帖的状态，决定加入按钮形态（防止重复申请）
        var myApp = (post.applications || []).find(function(a) { return _ccSamePerson(a.applicantId, currentUser.id); });
        var amRecruited = (post.recruitedUsers || []).some(function (x) { return _ccSamePerson(x, currentUser.id); });
        var joinState = amRecruited ? 'joined'
            : (myApp && myApp.status === 'approved') ? 'approved'
            : (myApp && myApp.status === 'pending') ? 'pending'
            : 'none';
        var joinBtnHtml;
        if (joinState === 'joined' || joinState === 'approved') {
            joinBtnHtml = '<button class="cm-recruit-join-btn" data-code="' + post.inviteCode + '" data-wid="' + post.workId + '" style="flex:1;min-width:100px;padding:8px;background:linear-gradient(135deg,#27ae60,#2ecc71);color:#fff;border:none;border-radius:8px;font-size:12.8px;cursor:pointer;font-weight:500;">进入协作</button>';
        } else if (joinState === 'pending') {
            joinBtnHtml = '<button class="cm-recruit-join-btn" disabled style="flex:1;min-width:100px;padding:8px;background:#f0f2f5;color:#999;border:none;border-radius:8px;font-size:12.8px;cursor:not-allowed;">申请审核中</button>';
        } else {
            joinBtnHtml = '<button class="cm-recruit-join-btn" data-code="' + post.inviteCode + '" data-wid="' + post.workId + '" style="flex:1;min-width:100px;padding:8px;background:linear-gradient(135deg,#27ae60,#2ecc71);color:#fff;border:none;border-radius:8px;font-size:12.8px;cursor:pointer;font-weight:500;">加入协作</button>';
        }

        overlay.innerHTML =
            '<div class="cm-glass-sheet" style="border-radius:14px;padding:16px;padding-bottom:20px;margin:5vh auto 30px;max-width:420px;width:90vw;box-shadow:0 12px 40px rgba(0,0,0,0.25);">' +
            ' <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">' +
            ' <div style="font-weight:700;font-size:16px;color:#333;">' + escHtml(post.workName) + '</div>' +
            ' <span class="cm-recruit-close-detail" style="cursor:pointer;font-size:22.4px;color:#999;line-height:1;padding:2px 8px;border-radius:50%;flex-shrink:0;">&times;</span>' +
            ' </div>' +
            ' <div style="color:#999;font-size:11.52px;margin-bottom:8px;">' + targetLabel + ' · ' + escHtml(post.authorName) + modeLabel + '</div>' +
            imagesHtml +
            ' <div style="color:#444;font-size:13.12px;line-height:1.55;margin:6px 0;word-break:break-all;overflow-wrap:break-word;max-height:200px;overflow-y:auto;">' + escHtml(post.description) + '</div>' +
            ' <div style="margin-top:12px;display:flex;gap:8px;flex-wrap:wrap;">' +
            (isAuthor ?
                '<span style="flex:1;text-align:center;padding:8px;background:#f0f2f5;color:#999;border-radius:8px;font-size:12.8px;">你是作者</span>' :
                joinBtnHtml
            ) +
            ' <a class="cm-recruit-work-link" data-wid="' + post.workId + '" href="https://shequ.codemao.cn/work/' + post.workId + '" target="_blank" rel="noopener" style="flex:1;min-width:80px;display:block;text-align:center;padding:8px;background:#f0f2f5;color:var(--theme-accent);border-radius:8px;text-decoration:none;font-size:12.8px;">查看作品</a>' +
            (isAuthor ?
                '<button class="cm-recruit-edit-btn" data-pid="' + post.id + '" style="padding:8px 12px;background:#f0f2f5;color:#f39c12;border:none;border-radius:8px;font-size:12.8px;cursor:pointer;">编辑</button>' +
                '<button class="cm-recruit-del-btn" data-pid="' + post.id + '" style="padding:8px 12px;background:#f0f2f5;color:#e74c3c;border:none;border-radius:8px;font-size:12.8px;cursor:pointer;">删除</button>'
            : '') +
            ' </div>' +
            ' <div id="cm-recruit-social" style="margin-top:14px;border-top:1px solid #f0f0f0;padding-top:12px;"></div>' +
            ' <div id="cm-recruit-applications" style="margin-top:14px;border-top:1px solid #f0f0f0;padding-top:12px;"></div>' +
            ' <div style="font-size:10.4px;color:#bbb;margin-top:8px;">' + new Date(post.createdAt).toLocaleDateString() + ' · ID: ' + post.workId + '</div>' +
            '</div>';

        overlay.style.display = 'block';
        overlay.style.overflowY = 'auto';
        overlay.style.webkitOverflowScrolling = 'touch';
        _checkWorkPublished(overlay.querySelector('.cm-recruit-work-link'));

        overlay.querySelector('.cm-recruit-close-detail').onclick = function() { overlay.style.display = 'none'; };

        // 遮罩元素持久复用，只在每个实例上绑定一次，避免多次打开堆叠监听器导致删除确认反复弹出
        if (!overlay._recruitBound) {
            _bindRecruitDetailEvents(overlay);
            overlay._recruitBound = true;
        }
        renderRecruitSocial(post, overlay);

        // 作者：加载并渲染待审申请（审批/同意/拒绝）
        if (isAuthor) {
            _loadApplicationsForPost(post.id, overlay);
        }
    }

    // ★ 2026-09-19：招募帖「查看作品」——作品未发布时置灰不可用（跳社区游玩页 shequ.codemao.cn/work/{id}）
    // 状态走服务端 /api/kitten4/works/published（带 5 分钟缓存），避免扩展直连编程猫接口被权限档住。
    function _checkWorkPublished(el) {
        if (!el) return;
        var wid = el.getAttribute('data-wid') || '';
        if (!wid) return;
        // ★ 2026-09-19 修：不预先置灰（原来先 opacity .6 + 禁点，请求慢/失败时看起来就像「按钮灰了」）。
        // 只有服务端明确回 false（确实未发布）才置灰；查不到时保持可用。
        fetch(CC_API + '/kitten4/works/published?ids=' + encodeURIComponent(wid), { credentials: 'include' })
            .then(function(r) { return r.json(); })
            .then(function(d) {
                if (!(d && d.success && d.map && d.map[wid] === false)) return;
                el.setAttribute('data-unpublished', '1');
                el.removeAttribute('href');
                el.style.background = '#f5f6f8';
                el.style.color = '#b6bcc6';
                el.style.cursor = 'not-allowed';
                el.style.pointerEvents = 'auto';
                el.style.textDecoration = 'none';
                el.title = '作品未发布，暂时无法查看';
                el.textContent = '作品未发布';
            })
            .catch(function() {});
    }

    // 详情面板内的事件绑定（加入/编辑/删除）
    function _bindRecruitDetailEvents(container) {
        container.addEventListener('click', function(e) {
            var btn = e.target.closest('.cm-recruit-join-btn');
            if (btn) {
                var code = btn.getAttribute('data-code');
                var wid = btn.getAttribute('data-wid');
                if (!code || !wid) return;
                btn.disabled = true;
                btn.textContent = '加入中...';
                joinRecruitBrowser(code, wid, currentUser ? currentUser.id : '').then(function(d) {
                    if (d && d.success) {
                        if (d.needOpen) {
                            // 白名单/申请模式：服务端只下发过渡页链接（不再公开邀请码）
                            showToast(d.msg || '已为你打开协作页面');
                            window.open(d.needOpen, '_blank');
                            btn.textContent = '加入协作';
                            btn.disabled = false;
                        } else if (d.needApproval) {
                            // apply 模式：申请已提交，等待审批
                            showToast(d.msg || '申请已提交，请等待作者审批');
                            btn.textContent = '已申请';
                            btn.disabled = true;
                            btn.style.background = '#f39c12';
                        } else {
                            // direct 模式：直连成功
                            showToast('已成功加入协作，正在跳转...');
                            setTimeout(function() { window.open('https://kitten4.codemao.cn/#' + wid, '_blank'); }, 800);
                        }
                    } else {
                        showToast('加入失败: ' + ((d && d.msg) || '未知错误'));
                        btn.disabled = false;
                        btn.textContent = '加入协作';
                    }
                });
                return;
            }
            var delBtn = e.target.closest('.cm-recruit-del-btn');
            if (delBtn) {
                var pid = delBtn.getAttribute('data-pid');
                if (!pid) return;
                if (!confirm('确定删除这个招募帖吗？')) return;
                delBtn.disabled = true;
                delBtn.textContent = '删除中...';
                // 浏览器直连：带会话 cookie（服务端校验作者身份；商店旧包无 cookie 走兼容阀）
                fetch(CC_API + '/kitten4/recruitment/delete/' + encodeURIComponent(pid), {
                    method: 'POST',
                    credentials: 'include',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ authorId: currentUser ? currentUser.id : '' })
                })
                .then(function(r) { return r.json(); })
                .then(function(d) {
                    if (d && d.success) {
                        showToast('招募帖已删除');
                        container.style.display = 'none';
                        loadRecruitList();
                    } else {
                        showToast('删除失败: ' + ((d && d.msg) || '未知错误'));
                        delBtn.disabled = false;
                        delBtn.textContent = '删除';
                    }
                })
                .catch(function() {
                    showToast('删除失败: 网络错误');
                    delBtn.disabled = false;
                    delBtn.textContent = '删除';
                });
                return;
            }
            var editBtn = e.target.closest('.cm-recruit-edit-btn');
            if (editBtn) {
                var pid = editBtn.getAttribute('data-pid');
                if (!pid) return;
                showRecruitEditModal(pid);
            }
        });
    }

    // 招募详情：点赞 + 评论（与官网共用同一套服务端数据）
    function renderRecruitSocial(post, overlay) {
        var el = overlay.querySelector('#cm-recruit-social');
        if (!el) return;
        var myId = currentUser ? String(currentUser.id) : '';
        var myLevel = currentUser ? (currentUser.badgeLevel || 0) : 0;
        var myLevelImage = (myLevel >= 2 && myLevel < BADGE_IMAGES.length) ? (BADGE_BASE + BADGE_IMAGES[myLevel]) : '';

        function esc(s) { if (!s) return ''; return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;'); }
        // 单条评论卡片（支持嵌套回复展示）
        function renderOneComment(c, isReply, topId) {
            var isMine = myId && String(c.uid) === myId;
            var canDel = isMine || (myId && String(post.authorId) === myId);
            var h = '<div id="cmt-' + esc(c.id) + '" style="display:flex;gap:8px;padding:8px 0;border-top:1px solid #f5f5f5;">'
                + '<img src="' + esc(c.avatar || '') + '" style="width:30px;height:30px;border-radius:50%;object-fit:cover;flex-shrink:0;background:#eee;">'
                + '<div style="flex:1;min-width:0;">'
                + '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">'
                + '<span style="font-weight:600;font-size:12.48px;color:#333;">' + esc(c.nickname) + '</span>'
                + (c.levelImage ? '<img src="' + esc(c.levelImage) + '" style="height:16px;width:auto;">' : '')
                + '<span style="color:#bbb;font-size:10.4px;">' + esc(c.date || c.time || '') + '</span>';
            if (canDel) h += '<span class="cm-recruit-cmt-del" data-cid="' + esc(c.id) + '" style="margin-left:auto;color:#e74c3c;font-size:11.2px;cursor:pointer;">删除</span>';
            if (myId && String(c.uid) !== myId) h += '<span class="cm-recruit-cmt-reply" data-top="' + esc(topId) + '" data-uid="' + esc(c.uid) + '" data-nick="' + esc(c.nickname) + '" style="color:#2dd4bf;font-size:11.2px;cursor:pointer;margin-left:' + (canDel ? '6px' : 'auto') + ';">回复</span>';
            h += '</div>';
            if (c.replyToNickname) h += '<div style="color:#999;font-size:11.2px;margin-top:1px;">回复 @' + esc(c.replyToNickname) + '</div>';
            h += '<div style="color:#444;font-size:12.8px;line-height:1.5;margin-top:2px;word-break:break-all;">' + esc(c.text) + '</div>'
                + '</div></div>';
            return h;
        }
        var _replyTo = null;   // 当前正在回复的评论 { topId, uid, nick }
        var _lastData = null;  // 最近一次拉取的评论数据（用于重新渲染）

        function render(data) {
            data = data || {};
            var comments = data.comments || [];
            var likes = data.likes || 0;
            var likedUsers = data.likedUsers || [];
            var likedByMe = myId ? likedUsers.indexOf(myId) >= 0 : false;

            var html = '';
            html += '<div style="display:flex;align-items:center;gap:10px;margin-bottom:10px;">';
            if (myId) {
                html += '<button id="cm-recruit-like-btn" style="display:inline-flex;align-items:center;gap:6px;padding:6px 14px;border-radius:20px;border:1px solid ' + (likedByMe ? '#e74c3c' : '#ddd') + ';background:' + (likedByMe ? 'rgba(231,76,60,0.08)' : '#fff') + ';color:' + (likedByMe ? '#e74c3c' : '#666') + ';font-size:12.8px;cursor:pointer;">'
                    + '<span style="font-size:16px;line-height:1;">' + (likedByMe ? '<svg width="15" height="15" viewBox="0 0 24 24" fill="#e74c3c" stroke="#e74c3c" stroke-width="1.6" stroke-linejoin="round" style="vertical-align:-2px;"><path d="M12 20s-7-4.4-7-9.3A4.2 4.2 0 0 1 12 7.6a4.2 4.2 0 0 1 7 3.1C19 15.6 12 20 12 20z"></path></svg>' : '') + '</span><span id="cm-like-count">' + likes + '</span></button>';
            } else {
                html += '<div style="padding:6px 12px;border-radius:20px;background:#f5f5f5;color:#999;font-size:12.48px;"> ' + likes + ' 赞，登录后点赞</div>';
            }
            html += '<span style="color:#999;font-size:12.48px;"> 评论 ' + comments.length + '</span>';
            html += '</div>';

            _lastData = data;
            html += '<div id="cm-recruit-comments" style="margin-top:6px;">';
            if (!comments.length) {
                html += '<div style="color:#bbb;font-size:12px;padding:8px 0;">暂无评论，来抢沙发～</div>';
            } else {
                var _top = [], _replyMap = {};
                comments.forEach(function(c) {
                    if (c.parentId) { (_replyMap[c.parentId] = _replyMap[c.parentId] || []).push(c); }
                    else _top.push(c);
                });
                _top.forEach(function(c) {
                    html += renderOneComment(c, false, c.id);
                    var _reps = (_replyMap[c.id] || []).slice().sort(function(a, b) { return (a.createdAt || 0) - (b.createdAt || 0); });
                    if (_reps.length) {
                        html += '<div style="margin-left:38px;border-left:2px solid #f0f0f0;padding-left:8px;">';
                        _reps.forEach(function(rc) { html += renderOneComment(rc, true, c.id); });
                        html += '</div>';
                    }
                });
            }
            html += '</div>';

            if (myId) {
                html += '<div style="display:flex;gap:8px;margin-top:10px;border-top:1px solid #f0f0f0;padding-top:10px;">'
                    + '<input id="cm-recruit-cmt-input" maxlength="500" placeholder="' + (_replyTo ? ('回复 @' + esc(_replyTo.nick) + '：') : '说点什么支持一下作者…') + '" style="flex:1;padding:8px 10px;border:1px solid #e3e3e3;border-radius:8px;font-size:12.8px;outline:none;">'
                    + '<button id="cm-recruit-cmt-send" style="padding:8px 16px;background:linear-gradient(135deg,#2dd4bf,#5eead4);color:#063;border:none;border-radius:8px;font-size:12.8px;cursor:pointer;font-weight:600;">' + (_replyTo ? '回复' : '发布') + '</button>'
                    + '</div>';
                if (_replyTo) {
                    html += '<div style="margin-top:4px;font-size:11.2px;color:#999;">正在回复 <b style="color:#2dd4bf;">@' + esc(_replyTo.nick) + '</b> <span id="cm-recruit-cmt-cancel" style="color:#2dd4bf;cursor:pointer;">取消</span></div>';
                }
            } else {
                html += '<div style="margin-top:10px;color:#bbb;font-size:12px;text-align:center;">登录编程猫后参与评论</div>';
            }
            el.innerHTML = html;

            var likeBtn = el.querySelector('#cm-recruit-like-btn');
            if (likeBtn) {
                likeBtn.onclick = function() {
                    likeBtn.disabled = true;
                    chrome.runtime.sendMessage({ type: 'recruitment_like', postId: post.id, uid: myId }, function(d) {
                        likeBtn.disabled = false;
                        if (d && d.success) {
                            var cnt = el.querySelector('#cm-like-count');
                            if (cnt) cnt.textContent = d.likes;
                            likeBtn.style.borderColor = d.liked ? '#e74c3c' : '#ddd';
                            likeBtn.style.background = d.liked ? 'rgba(231,76,60,0.08)' : '#fff';
                            likeBtn.style.color = d.liked ? '#e74c3c' : '#666';
                            likeBtn.querySelector('span').innerHTML = d.liked ? '<svg width="15" height="15" viewBox="0 0 24 24" fill="#e74c3c" stroke="#e74c3c" stroke-width="1.6" stroke-linejoin="round" style="vertical-align:-2px;"><path d="M12 20s-7-4.4-7-9.3A4.2 4.2 0 0 1 12 7.6a4.2 4.2 0 0 1 7 3.1C19 15.6 12 20 12 20z"></path></svg>' : '';
                        } else { showToast('操作失败，请重试'); }
                    });
                };
            }
            var sendBtn = el.querySelector('#cm-recruit-cmt-send');
            if (sendBtn) {
                var input = el.querySelector('#cm-recruit-cmt-input');
                function doSend() {
                    var txt = input.value.trim();
                    if (!txt) { input.focus(); return; }
                    sendBtn.disabled = true; sendBtn.textContent = '发送中…';
                    var _payload = {
                        type: 'recruitment_comment', postId: post.id,
                        uid: myId, nickname: currentUser.nickname, avatar: currentUser.avatar,
                        level: myLevel, levelImage: myLevelImage, text: txt
                    };
                    if (_replyTo) { _payload.parentId = _replyTo.topId; _payload.replyToUid = _replyTo.uid; _payload.replyToNickname = _replyTo.nick; }
                    chrome.runtime.sendMessage(_payload, function(d) {
                        sendBtn.disabled = false; sendBtn.textContent = _replyTo ? '回复' : '发布';
                        if (d && d.success) { _replyTo = null; input.value = ''; refresh(); }
                        else showToast('发布失败：' + ((d && d.msg) || '未知错误'));
                    });
                }
                sendBtn.onclick = doSend;
                input.onkeydown = function(e) { if (e.key === 'Enter') doSend(); };
            }
            el.querySelectorAll('.cm-recruit-cmt-del').forEach(function(del) {
                del.onclick = function() {
                    if (!confirm('确定删除这条评论？')) return;
                    var cid = del.getAttribute('data-cid');
                    chrome.runtime.sendMessage({ type: 'recruitment_comment_delete', postId: post.id, commentId: cid, uid: myId }, function(d) {
                        if (d && d.success) refresh();
                        else showToast('删除失败：' + ((d && d.msg) || '未知错误'));
                    });
                };
            });
            el.querySelectorAll('.cm-recruit-cmt-reply').forEach(function(btn) {
                btn.onclick = function() {
                    _replyTo = { topId: btn.getAttribute('data-top'), uid: btn.getAttribute('data-uid'), nick: btn.getAttribute('data-nick') };
                    render(_lastData);
                    var inp = el.querySelector('#cm-recruit-cmt-input');
                    if (inp) inp.focus();
                };
            });
            var _cancel = el.querySelector('#cm-recruit-cmt-cancel');
            if (_cancel) _cancel.onclick = function() { _replyTo = null; render(_lastData); };
        }

        function refresh() {
            chrome.runtime.sendMessage({ type: 'recruitment_comments', postId: post.id }, function(d) {
                if (d && d.success) render(d); else render({});
            });
        }
        refresh();
    }

    // 作者：加载某帖的待审申请列表并渲染审批按钮
    function _loadApplicationsForPost(postId, overlay) {
        var appEl = overlay.querySelector('#cm-recruit-applications');
        if (!appEl) return;
        appEl.innerHTML = '<div style="text-align:center;color:#999;font-size:12px;padding:10px;">加载申请列表…</div>';
        fetch(CC_API + '/kitten4/recruitment/applications/' + encodeURIComponent(postId), {
            credentials: 'include', headers: { 'Accept': 'application/json' }
        })
        .then(function(r) { return r.json(); })
        .then(function(data) {
            if (!data || !data.success) {
                appEl.innerHTML = '<div style="color:#999;font-size:12px;padding:8px;">暂无申请数据</div>';
                return;
            }
            var apps = data.applications || [];
            var pending = apps.filter(function(a) { return a.status === 'pending'; });
            var others = apps.filter(function(a) { return a.status !== 'pending'; });

            var html = '<div style="margin-bottom:6px;"><span style="font-weight:600;font-size:13.12px;color:#333;">待审申请</span>' +
                '<span style="color:#999;font-size:11.2px;margin-left:6px;">（' + pending.length + ' 待处理 / 共 ' + apps.length + '）</span></div>';

            if (apps.length === 0) {
                html += '<div style="color:#bbb;font-size:12px;padding:8px 0;">暂无人申请</div>';
            } else {
                // 待审
                pending.forEach(function(a) {
                    var avatar = a.applicantAvatar ? '<img src="' + escHtml(a.applicantAvatar) + '" style="width:28px;height:28px;border-radius:50%;object-fit:cover;flex-shrink:0;">' : '<span style="width:28px;height:28px;border-radius:50%;background:#e8f5e9;display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;font-size:10.4px;color:#27ae60;">?</span>';
                    html += '<div style="display:flex;align-items:center;gap:8px;padding:8px;border-bottom:1px solid #f5f5f5;">' +
                        avatar +
                        '<div style="flex:1;min-width:0;">' +
                        '<div style="font-weight:600;font-size:12.48px;color:#333;">' + escHtml(a.applicantName || ('用户' + a.applicantId)) + '</div>' +
                        '<div style="color:#bbb;font-size:10.4px;">申请时间 ' + (a.createdAt ? new Date(a.createdAt).toLocaleString() : '') + '</div>' +
                        '</div>' +
                        '<button class="cm-app-approve" data-pid="' + postId + '" data-aid="' + a.id + '" style="padding:5px 14px;border:none;border-radius:6px;background:linear-gradient(135deg,#27ae60,#2ecc71);color:#fff;font-size:12px;cursor:pointer;font-weight:600;">同意</button>' +
                        '<button class="cm-app-reject" data-pid="' + postId + '" data-aid="' + a.id + '" style="padding:5px 14px;border:none;border-radius:6px;background:#f0f2f5;color:#999;font-size:12px;cursor:pointer;margin-left:4px;">拒绝</button>' +
                        '</div>';
                });
                // 已处理
                others.forEach(function(a) {
                    var avatar = a.applicantAvatar ? '<img src="' + escHtml(a.applicantAvatar) + '" style="width:24px;height:24px;border-radius:50%;object-fit:cover;flex-shrink:0;opacity:0.6;">' : '';
                    var statusText = a.status === 'approved' ? ' 已通过' : (a.status === 'rejected' ? ' 已拒绝' : a.status);
                    var statusColor = a.status === 'approved' ? '#27ae60' : '#e74c3c';
                    html += '<div style="display:flex;align-items:center;gap:8px;padding:6px 8px;opacity:0.7;">' +
                        avatar +
                        '<span style="flex:1;font-size:11.52px;color:#888;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' + escHtml(a.applicantName || ('用户' + a.applicantId)) + '</span>' +
                        '<span style="font-size:10.88px;color:' + statusColor + ';flex-shrink:0;">' + statusText + '</span>' +
                        '</div>';
                });
            }
            appEl.innerHTML = html;

            // 绑定审批按钮事件
            appEl.querySelectorAll('.cm-app-approve').forEach(function(btn) {
                btn.onclick = function() {
                    var pid = btn.getAttribute('data-pid');
                    var aid = btn.getAttribute('data-aid');
                    btn.disabled = true; btn.textContent = '处理中…';
                    _doReviewApplication(pid, aid, 'approve', btn, appEl, postId);
                };
            });
            appEl.querySelectorAll('.cm-app-reject').forEach(function(btn) {
                btn.onclick = function() {
                    var pid = btn.getAttribute('data-pid');
                    var aid = btn.getAttribute('data-aid');
                    if (!confirm('确定拒绝该用户的加入申请吗？')) return;
                    btn.disabled = true; btn.textContent = '处理中…';
                    _doReviewApplication(pid, aid, 'reject', btn, appEl, postId);
                };
            });
        })
        .catch(function() { appEl.innerHTML = '<div style="color:#e74c3c;font-size:12px;padding:8px;">加载失败，请重试</div>'; });
    }

    // 执行审批操作
    function _doReviewApplication(postId, appId, action, btn, container, reloadPostId) {
        fetch(CC_API + '/kitten4/recruitment/applications/' + encodeURIComponent(postId) + '/' + encodeURIComponent(appId) + '/' + action, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ authorId: currentUser ? currentUser.id : '' }),
            credentials: 'include'
        })
        .then(function(r) { return r.json(); })
        .then(function(d) {
            if (d && d.success) {
                showToast(action === 'approve' ? '已同意，对方将收到通知' : '已拒绝该申请');
                // 刷新申请列表
                _loadApplicationsForPost(reloadPostId, container.closest('#cm-recruit-detail') || container);
                // 同时刷新招募列表（更新角标等）
                loadRecruitList();
            } else {
                showToast('操作失败: ' + ((d && d.msg) || '未知错误'));
                btn.disabled = false;
                btn.textContent = action === 'approve' ? '同意' : '拒绝';
            }
        })
        .catch(function() {
            showToast('网络错误，请重试');
            btn.disabled = false;
            btn.textContent = action === 'approve' ? '同意' : '拒绝';
        });
    }

    // ===== 招募编辑弹窗 =====
    function showRecruitEditModal(postId) {
        // 从当前列表中找到帖子数据
        var el = document.getElementById('cm-recruit-browse');
        var postData = null;
        // 直接从全局数据查找（可以通过 recruitment_list 重新获取，但先找本地缓存的）
        var modal = document.getElementById('cm-recruit-edit-modal');
        if (!modal) return;

        // 重新获取列表找到该帖子
        chrome.runtime.sendMessage({ type: 'recruitment_list' }, function(data) {
            if (!data || !data.success || !data.list) { showToast('获取帖子信息失败'); return; }
            var post = null;
            data.list.forEach(function(p) { if (p.id === postId) post = p; });
            if (!post) { showToast('帖子不存在'); return; }

            // 验证是作者
            if (String(post.authorId) !== String(currentUser.id)) {
                showToast('只有作者才能编辑');
                return;
            }

            modal.style.display = 'flex';
            modal.innerHTML =
                '<div class="cm-glass-sheet" style="border-radius:12px;padding:20px;max-width:420px;width:90%;max-height:80vh;overflow-y:auto;position:relative;">' +
                '<div style="font-size:16px;font-weight:600;margin-bottom:12px;color:#333;">编辑招募帖</div>' +
                '<div style="font-size:12.8px;color:#999;margin-bottom:8px;">' + escHtml(post.workName) + ' · ID: ' + post.workId + '</div>' +
                '<textarea id="cm-edit-desc" style="width:100%;box-sizing:border-box;padding:8px;border:1px solid #ddd;border-radius:8px;font-size:12.8px;resize:vertical;min-height:80px;margin-bottom:8px;">' + escHtml(post.description) + '</textarea>' +
                '<select id="cm-edit-target" style="width:100%;box-sizing:border-box;padding:8px;border:1px solid #ddd;border-radius:8px;font-size:12.8px;margin-bottom:12px;">' +
                ' <option value="all"' + (post.targetAudience === 'all' ? ' selected' : '') + '>不限（所有人可加入）</option>' +
                ' <option value="up"' + (post.targetAudience === 'up' ? ' selected' : '') + '>潜力新星以上（Lv2+）</option>' +
                '</select>' +
                '<div style="display:flex;gap:8px;">' +
                ' <button id="cm-edit-save" data-pid="' + postId + '" style="flex:1;padding:8px;background:var(--theme-accent);color:#fff;border:none;border-radius:8px;font-size:13.6px;cursor:pointer;">保存</button>' +
                ' <button id="cm-edit-cancel" style="flex:1;padding:8px;background:#f0f2f5;color:#666;border:none;border-radius:8px;font-size:13.6px;cursor:pointer;">取消</button>' +
                '</div>' +
                '<div id="cm-edit-status" style="font-size:12px;margin-top:8px;"></div>' +
                '</div>';

            document.getElementById('cm-edit-cancel').onclick = function() { modal.style.display = 'none'; };
            document.getElementById('cm-edit-save').onclick = function() {
                var desc = document.getElementById('cm-edit-desc').value.trim();
                var target = document.getElementById('cm-edit-target').value;
                var statusEl = document.getElementById('cm-edit-status');
                if (!desc) { statusEl.textContent = '请输入描述'; return; }
                statusEl.textContent = '保存中...';
                this.disabled = true;
                // 浏览器直连：带会话 cookie（服务端校验 authorId === 会话身份）
                fetch(CC_API + '/kitten4/recruitment/update/' + encodeURIComponent(postId), {
                    method: 'POST',
                    credentials: 'include',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        description: desc,
                        targetAudience: target,
                        coverImage: post.coverImage || '',
                        introImages: post.introImages || [],
                        authorId: currentUser ? currentUser.id : ''
                    })
                })
                .then(function(r) { return r.json(); })
                .then(function(d) {
                    if (d && d.success) {
                        statusEl.textContent = '已更新！';
                        setTimeout(function() {
                            modal.style.display = 'none';
                            loadRecruitList();
                        }, 800);
                    } else {
                        statusEl.textContent = ' 更新失败: ' + ((d && d.msg) || '未知错误');
                        document.getElementById('cm-edit-save').disabled = false;
                    }
                })
                .catch(function() {
                    statusEl.textContent = ' 更新失败: 网络错误';
                    document.getElementById('cm-edit-save').disabled = false;
                });
            };
        });
    }

    // ===== 工具函数 =====
    function escHtml(str) {
        if (!str) return '';
        return String(str).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
    }

    // ===== 社区页面唤回协作者 =====
    function handleK4RecallRequest(msg) {
        if (!msg || !currentUser) return;
        if (String(msg.toId) !== String(currentUser.id)) return;
        showRecallToast(msg.projectId, msg.fromId, msg.fromName, msg.url, msg.workName);
    }

    function handleK4RecallResponse(msg) {
        if (!msg || !currentUser) return;
        if (String(msg.toId) !== String(currentUser.id)) return;
        if (msg.accepted) {
            notifyIOS({ title: msg.fromName + ' 已接受邀请', desc: '协作邀请已被接受，可以开始一起做了' });
        } else {
            notifyIOS({ title: msg.fromName + ' 拒绝了邀请', desc: '对方暂时没接受，可以换个时间再问' });
        }
    }

    function showRecallToast(projectId, fromId, fromName, recallUrl, workName) {
        if (!workName) workName = '作品';
        // 仅在标签页不可见且设置开启时才弹系统通知
        if (document.visibilityState === 'hidden') {
            try {
                chrome.storage.local.get('cm_enable_notify', function(r) {
                    if (r && r.cm_enable_notify === false) return;
                    try {
                        chrome.runtime.sendMessage({
                            type: 'show_notification',
                            id: 'cm-recall-' + Date.now(),
                            title: 'CodeChat 协作邀请',
                            message: fromName + ' 邀请您加入/回到 "' + workName + '" 的协作',
                            requireInteraction: true,
                            durationMs: 5000
                        });
                    } catch(e) {}
                });
            } catch(e) {}
        }

        var prev = document.getElementById('cm-recall-toast');
        if (prev) prev.remove();

        var t = document.createElement('div'); t.id = 'cm-recall-toast';
        t.style.cssText = 'position:fixed;top:20px;left:50%;transform:translateX(-50%);background:#fff;color:#333;padding:16px 20px;border-radius:14px;box-shadow:0 8px 30px rgba(0,0,0,0.2);z-index:9999999;max-width:90vw;cursor:default;';
        t.innerHTML =
            '<div style="font-size:15.2px;font-weight:500;margin-bottom:12px;text-align:center;">' +
                escHtml(fromName) + ' 邀请您加入/回到 ' + escHtml(workName) + ' 的协作，是否接受？' +
            '</div>' +
            '<div style="display:flex;gap:10px;justify-content:center;">' +
                '<button id="cm-recall-accept" style="padding:8px 24px;background:var(--theme-accent);color:#fff;border:none;border-radius:8px;font-weight:500;cursor:pointer;">好的</button>' +
                '<button id="cm-recall-reject" style="padding:8px 24px;background:#f0f2f5;color:#333;border:none;border-radius:8px;cursor:pointer;">取消</button>' +
            '</div>';
        document.body.appendChild(t);

        document.getElementById('cm-recall-accept').onclick = function() {
            t.remove();
            // 通知发送者已接受
            try {
                chrome.runtime.sendMessage({
                    type: 'kitten4_send_recall_response',
                    projectId: projectId,
                    fromId: currentUser.id,
                    fromName: currentUser.nickname,
                    toId: fromId,
                    accepted: true
                }).catch(function(){});
            } catch(e) {}
            // 跳转到唤回时附带的链接
            navigateToKitten4(recallUrl || 'https://kitten4.codemao.cn/');
        };
        document.getElementById('cm-recall-reject').onclick = function() {
            t.remove();
            // 通知发送者已拒绝
            try {
                chrome.runtime.sendMessage({
                    type: 'kitten4_send_recall_response',
                    projectId: projectId,
                    fromId: currentUser.id,
                    fromName: currentUser.nickname,
                    toId: fromId,
                    accepted: false
                }).catch(function(){});
            } catch(e) {}
        };
    }

    function navigateToKitten4(targetUrl) {
        if (!targetUrl) targetUrl = 'https://kitten4.codemao.cn/';
        try {
            chrome.runtime.sendMessage({ type: 'kitten4_navigate_tab', url: targetUrl }).catch(function(){});
        } catch(e) {}
    }

    function reportMessage(msgId, senderId, senderName, msgText, isDm) {
        if (!currentUser || !currentUser.id) { showToast('请先登录'); return; }
        if (!msgText) { showToast('只能举报文本消息'); return; }
        if (_reportingLock) { showToast('请等待上一条举报完成'); return; }

        // 每日3次限制（localStorage）
        var today = new Date();
        var dateKey = 'cm_report_count_' + today.getFullYear() + '-' + (today.getMonth()+1) + '-' + today.getDate();
        var count = parseInt(localStorage.getItem(dateKey) || '0', 10);
        if (count >= 3) {
            showToast('你今天已经举报了3次，已达上限');
            return;
        }

        if (!confirm('确认举报此消息？\n\n发送者: ' + (senderName || '?') + '\n内容: ' + (msgText && msgText.length > 50 ? msgText.slice(0,50)+'...' : msgText || '') + '\n\n违规消息将被系统审核并处理。今日剩余次数: ' + (3 - count))) return;

        _reportingLock = true;
        fetch(CC_API + '/moderation/check', {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                messageId: msgId,
                text: msgText,
                senderId: senderId,
                senderName: senderName || '?',
                reporterId: currentUser.id,
                reporterName: currentUser.nickname,
                platform: 'community',
                isDm: !!isDm
            })
        })
        .then(function(r) { return r.json(); })
        .then(function(data) {
            _reportingLock = false;
            if (data.success) {
                // 增加举报计数
                var today2 = new Date();
                var dk = 'cm_report_count_' + today2.getFullYear() + '-' + (today2.getMonth()+1) + '-' + today2.getDate();
                var cur = parseInt(localStorage.getItem(dk) || '0', 10);
                localStorage.setItem(dk, cur + 1);
                showToast('举报已提交');
            } else {
                showToast('举报失败: ' + (data.error || '未知错误'));
            }
        })
        .catch(function() {
            _reportingLock = false;
            showToast('网络错误，请稍后重试');
        });
    }

    /* ===== 2026-11-21 CSP 修复：注入 DOM 的内联事件一律剥离 =====
       shequ 页 CSP 为 script-src 'self' + 阿里云验证码域，禁止内联处理器；
       我们注入的 onerror/onclick 每次触发都被拦 ⇒ 控制台报错刷屏。
       方案：innerHTML 落地后把 onerror/onclick/onload 属性摘掉，
       用 addEventListener 重新绑定（content script 隔离世界不受页 CSP 限制）。 */
    function ccRunInline(el, code, ev) {
      try {
        if (ev && /event\.stopPropagation/.test(code)) { try { ev.stopPropagation(); } catch (e) {} }
        var m;
        if ((m = code.match(/window\.open\(\s*['"]([^'"]*)['"]/))) { window.open(m[1], '_blank'); return; }
        if (/this\.remove\(\)/.test(code)) { el.remove(); return; }
        if ((m = code.match(/this\.parentElement\.style\.display\s*=\s*['"]([^'"]*)['"]/))) { if (el.parentElement) el.parentElement.style.display = m[1]; return; }
        if ((m = code.match(/this\.style\.display\s*=\s*['"]([^'"]*)['"]/))) { el.style.display = m[1]; return; }
        if ((m = code.match(/document\.getElementById\(\s*['"]([^'"]*)['"]\s*\)\.style\.display\s*=\s*['"]([^'"]*)['"]/))) { var t = document.getElementById(m[1]); if (t) t.style.display = m[2]; return; }
        if ((m = code.match(/this\.outerHTML\s*=\s*(['"])([\s\S]*?)\1\s*;?\s*$/))) { el.outerHTML = m[2]; return; }
      } catch (e) {}
    }
    function ccDeinlineScope(root) {
      try {
        if (!root || root.nodeType !== 1) return;
        var list = [];
        if (root.matches && root.matches('[onerror],[onclick],[onload]')) list.push(root);
        if (root.querySelectorAll) {
          var nl = root.querySelectorAll('[onerror],[onclick],[onload]');
          for (var i = 0; i < nl.length; i++) list.push(nl[i]);
        }
        for (var j = 0; j < list.length; j++) {
          var el = list[j];
          ['onerror', 'onclick', 'onload'].forEach(function (attr) {
            var code = el.getAttribute(attr);
            if (!code) return;
            el.removeAttribute(attr);
            (function (code, el, attr) {
              el.addEventListener(attr.slice(2), function (ev) { ccRunInline(el, code, ev); });
            })(code, el, attr);
          });
        }
      } catch (e) {}
    }
    (function ccDeinlineWatch() {
      function boot() {
        try {
          ccDeinlineScope(document.getElementById('cm-chat-window'));
          ccDeinlineScope(document.getElementById('cmwi-panel'));
          var mo = new MutationObserver(function (ms) {
            for (var i = 0; i < ms.length; i++) {
              var an = ms[i].addedNodes;
              for (var k = 0; k < an.length; k++) {
                var n = an[k];
                if (!n || n.nodeType !== 1) continue;
                if (n.closest && n.closest('#cm-chat-window,#cmwi-panel')) ccDeinlineScope(n);
              }
            }
          });
          mo.observe(document.body, { childList: true, subtree: true });
        } catch (e) {}
      }
      if (document.body) boot(); else document.addEventListener('DOMContentLoaded', boot);
    })();

    // ===== 作品信息面板（游玩页 shequ.codemao.cn/work/<id>）=====
    var cmwi_inited = false;
    function cmwi_getWorkId() {
        var m = (location.pathname || '').match(/\/work\/(\d+)/);
        return m ? m[1] : null;
    }
    /* ★ 头像：树接口 /tiger/work/tree 的 author 只有 user_id/username/nickname，没有头像字段。
       官方 /web/users/details?user_id= 带登录态返回 avatar_url（已实测 200）。
       这里做一次批量缓存：拿到 user_id 列表后并发取详情，回填到 DOM 里的 [data-cmwi-uid]。 */
    /* ★ 头像（dev297 修正）：
       树接口 /tiger/work/tree 的 author 只有 user_id/username/nickname，没有头像字段。
       之前的实现调 /web/users/details?user_id=X —— 实测该接口【忽略 user_id 参数】，
       永远返回当前登录用户 → 别人的作品显示成我的头像。
       正确做法：树节点的 id 就是 work id，逐节点查
       /creation-tools/v1/works/<work_id>，其 user_info 精确对应该作品作者（已实测 uidMatch=true）。 */
    var _cmwiAvatarCache = {};       /* key: work id -> {avatar, nick, name} */
    var _cmwiAvatarAsked = {};       /* key: work id -> 1（已发起请求，避免重复入队） */
    var _cmwiAvatarPending = 0;
    function cmwi_fetchAvatars(workIds) {
        var list = [];
        for (var i = 0; i < workIds.length; i++) {
            var w = String(workIds[i] || '');
            if (!w) continue;
            if (_cmwiAvatarCache[w]) continue;          /* 已有结果 */
            if (_cmwiAvatarAsked[w]) continue;          /* 已在请求中 */
            if (list.indexOf(w) >= 0) continue;         /* 本批去重 */
            list.push(w);
            _cmwiAvatarAsked[w] = 1;
        }
        if (!list.length) return;
        _cmwiAvatarPending += list.length;
        for (var j = 0; j < list.length; j++) {
            (function (wid) {
                fetch('https://api.codemao.cn/creation-tools/v1/works/' + wid, { credentials: 'omit' })
                    .then(function (r) { return r.ok ? r.json() : null; })
                    .then(function (d) {
                        if (d && d.user_info) {
                            _cmwiAvatarCache[wid] = {
                                avatar: d.user_info.avatar || '',
                                nick: d.user_info.nickname || '',
                                name: d.work_name || d.name || ''
                            };
                        } else {
                            _cmwiAvatarCache[wid] = { avatar: '', nick: '', name: '' };
                        }
                    })
                    .catch(function () {})
                    .then(function () {
                        _cmwiAvatarPending--;
                        cmwi_applyAvatars();
                    });
            })(list[j]);
        }
    }
    function cmwi_applyAvatars() {
        var scope = document.getElementById('cmwi-panel');
        if (!scope) return;
        var slots = scope.querySelectorAll('[data-cmwi-wid]');
        var need = [];
        for (var i = 0; i < slots.length; i++) {
            var slot = slots[i];
            if (slot.getAttribute('data-cmwi-done') === '1') continue;
            var wid = String(slot.getAttribute('data-cmwi-wid') || '');
            var rec = wid ? _cmwiAvatarCache[wid] : null;
            if (!rec) {
                if (wid && !_cmwiAvatarAsked[wid] && need.indexOf(wid) < 0) need.push(wid);
                continue;
            }
            if (!rec.avatar) {
                /* 查不到用户头像（未发布作品官方接口 422）→ 保留字母圆，不显示封面缩略图 */
                slot.setAttribute('data-cmwi-done', '1');
                continue;
            }
            var img = document.createElement('img');
            img.className = 'cmwi-avatar';
            img.alt = '';
            img.setAttribute('data-cmwi-av', '1');
            img.setAttribute('data-cmwi-wid', wid);
            img.setAttribute('data-cmwi-letter', slot.textContent || '');
            img.addEventListener('error', function () {
                var el = this;
                if (!el.parentNode) return;
                var L = el.getAttribute('data-cmwi-letter');
                if (L) {
                    var sp = document.createElement('span');
                    sp.className = 'cmwi-avatar cmwi-avatar-letter';
                    sp.setAttribute('data-cmwi-wid', el.getAttribute('data-cmwi-wid') || '');
                    sp.textContent = L;
                    el.parentNode.replaceChild(sp, el);
                } else {
                    el.remove();
                }
            });
            if (slot.parentNode) slot.parentNode.replaceChild(img, slot);
            img.setAttribute('data-cmwi-done', '1');
            img.src = rec.avatar;
        }
        if (need.length) cmwi_fetchAvatars(need);
        else if (_cmwiAvatarPending === 0) {
            /* 本轮没有新需求，但可能还有"请求已回、DOM 还没更新"的节点 → 再扫一遍 */
            var more = [];
            var slots2 = scope.querySelectorAll('[data-cmwi-wid]');
            for (var k = 0; k < slots2.length; k++) {
                if (slots2[k].getAttribute('data-cmwi-done') === '1') continue;
                var w2 = String(slots2[k].getAttribute('data-cmwi-wid') || '');
                if (w2 && !_cmwiAvatarAsked[w2] && more.indexOf(w2) < 0) more.push(w2);
            }
            if (more.length) cmwi_fetchAvatars(more);
        }
    }
    function cmwi_escape(s) {
        if (s == null) return '';
        return String(s).replace(/[&<>"']/g, function(c){
            return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];
        });
    }
    function cmwi_api(url) {
        //  codechat 站点有 CORS 限制，走后端代理
        if (IS_CODECHAT_SITE) {
            return fetch('/api/codemao-proxy?url=' + encodeURIComponent(url), { headers: { 'Accept': 'application/json' } })
                .then(function(r){ if(!r.ok) throw new Error('HTTP '+r.status); return r.json(); });
        }
        return fetch(url, { credentials: 'omit', headers: { 'Accept': 'application/json' } })
            .then(function(r){ if(!r.ok) throw new Error('HTTP '+r.status); return r.json(); });
    }
    function cmwi_fmtTime(ts) {
        if (!ts) return '—';
        try {
            var d = new Date(ts * 1000);
            if (isNaN(d.getTime())) return '—';
            var p = function(n){ return (n<10?'0':'')+n; };
            return d.getFullYear()+'-'+p(d.getMonth()+1)+'-'+p(d.getDate());
        } catch(e) { return '—'; }
    }
    // 构建单个树节点 HTML（头像 + 昵称 + 作品名，点击跳转该作品页）
    function cmwi_chainNodeHtml(data, isCurrent, isRoot) {
        var id = data.id;
        var name = data.work_name || ('作品 ' + id);
        var u = data.user_info || {};
        var avatar = u.avatar || '';
        var preview = data.preview || data.cover || '';
        var nick = u.nickname || ('用户' + (u.id || ''));
        var href = 'https://shequ.codemao.cn/work/' + id;
        var avHtml = avatar
            ? '<img class="cmwi-avatar" src="' + cmwi_escape(avatar) + '" alt="">'
            : '<span class="cmwi-avatar cmwi-avatar-letter" data-cmwi-wid="' + cmwi_escape(id) + '"' +
              (preview ? ' data-cmwi-preview="' + cmwi_escape(preview) + '"' : '') + '>' +
              cmwi_escape(String(nick).charAt(0)) + '</span>';
        var tag = isCurrent
            ? '<span class="cmwi-cur-tag">当前</span>'
            : (isRoot ? '<span class="cmwi-root-tag">原创</span>' : '');
        return '<a class="cmwi-node' + (isCurrent ? ' cmwi-node-cur' : '') + '" href="' + href + '" target="_blank" rel="noopener">' +
                   avHtml +
                   '<span class="cmwi-node-nick">' + cmwi_escape(nick) + '</span>' +
                   '<span class="cmwi-node-work">《' + cmwi_escape(name) + '》</span>' +
                   tag +
               '</a>';
    }
    function cmwi_renderTree(chain) {
        var box = document.getElementById('cmwi-tree');
        if (!box) return;
        if (!chain || !chain.length) { box.innerHTML = '<div class="cmwi-empty">暂无继承信息</div>'; return; }
        var html = '';
        for (var i = 0; i < chain.length; i++) {
            html += cmwi_chainNodeHtml(chain[i], i === chain.length - 1, i === 0);
            if (i < chain.length - 1) html += '<div class="cmwi-link"></div>';
        }
        box.innerHTML = ccStripInlineAttrs(html);
        ccDeinlineScope(box);
        cmwi_applyAvatars();
    }
    function cmwi_renderInfo(d) {
        var panel = document.getElementById('cmwi-panel');
        if (!panel) return;
        var isOriginal = (!d.parent_id || d.parent_id === 0);
        var badge = isOriginal
            ? '<span class="cmwi-tag cmwi-tag-orig">原创作品</span>'
            : '<span class="cmwi-tag cmwi-tag-fork">改编作品</span>';
        function row(label, val) {
            return '<div class="cmwi-cell"><div class="cmwi-cell-k">' + label + '</div><div class="cmwi-cell-v">' + val + '</div></div>';
        }
        var typeTxt = cmwi_escape(d.type || d.ide_type || '—');
        var brick = (d.n_brick && d.n_brick > 0) ? d.n_brick : '—';
        var roles = (d.n_roles && d.n_roles > 0) ? d.n_roles : '—';
        var nodes = (d.n_tree_nodes != null && d.n_tree_nodes > 0) ? d.n_tree_nodes : '—';
        var grid =
            row('编辑器', typeTxt) +
            row('积木数', brick) +
            row('角色数', roles) +
            row('再创作', nodes) +
            row('浏览', (d.view_times || 0)) +
            row('点赞', (d.praise_times || 0)) +
            row('收藏', (d.collect_times || 0)) +
            row('评论', (d.comment_times || 0)) +
            row('发布', cmwi_fmtTime(d.publish_time));
        var labels = '';
        if (d.work_label_list && d.work_label_list.length) {
            labels = '<div class="cmwi-labels">' + d.work_label_list.map(function(l){
                return '<span class="cmwi-label">' + cmwi_escape(l.label_name || '') + '</span>';
            }).join('') + '</div>';
        }
        /* ★ 2026-11-20 用户要求：只保留「作品继承树」，其余数据块全部去掉 */
        panel.querySelector('#cmwi-body').innerHTML =
            '<div class="cmwi-origin">' + badge + '</div>' +
            '<div id="cmwi-tree" class="cmwi-tree"></div>';
        ccDeinlineScope(panel);
        /* dev293: show the real fork scale (branch count) from the official
           /api/work/info endpoint, so users can see how many re-creations
           exist even while only the upward chain is drawn. */
        cmwi_api('https://api.codemao.cn/api/work/info/' + d.id).then(function(w){
          var ft = null;
          (function scan(o, dep) {
            if (!o || typeof o !== 'object' || dep > 5 || ft != null) return;
            if (Object.prototype.hasOwnProperty.call(o, 'fork_times')) { ft = o.fork_times; return; }
            for (var k in o) { try { scan(o[k], dep + 1); } catch (e) {} }
          })(w, 0);
          var body = panel.querySelector('#cmwi-body');
          if (body && ft != null && !body.querySelector('.cmwi-forkhint')) {
            var hint = document.createElement('div');
            hint.className = 'cmwi-forkhint';
            if (_cmwiTreeState === 'big') {
              hint.textContent = '继承树过大（' + ft + ' 人再创作），官方接口不返回完整分支';
            } else if (_cmwiTreeState === 'full') {
              hint.textContent = ft > 0 ? ('共 ' + ft + ' 人再创作，见上方分支') : '还没有人再创作这个作品';
            } else {
              hint.textContent = ft > 0 ? ('该作品有 ' + ft + ' 人再创作') : '还没有人再创作这个作品';
            }
            body.appendChild(hint);
          }
        }).catch(function(){});
        /* 父链由 cmwi_buildChain 统一展示，这里不再单独回填一行 */
    }
    // 由当前作品向上追溯 parent_id，得到 [根祖先, ..., 当前作品]
    function cmwi_buildChain(cur) {
        var chain = [cur];
        function step(node) {
            var pid = node.parent_id;
            if (pid && pid !== 0) {
                return cmwi_api('https://api.codemao.cn/creation-tools/v1/works/' + pid).then(function(pd){
                    chain.unshift(pd);
                    return step(pd);
                });
            }
            return Promise.resolve();
        }
        return step(cur).then(function(){ return chain; });
    }
    function cmwi_setError(msg) {
        var body = document.getElementById('cmwi-body');
        if (body) body.innerHTML = '<div class="cmwi-error">' + cmwi_escape(msg) + '</div>';
    }
    /* ===== dev294: real multi-branch inheritance tree =====
       Official endpoint (found in bundle module src/routes/tree):
         GET https://api.codemao.cn/tiger/work/tree/<id>
       -> 200 recursive tree {id,name,parent_id,is_published,is_deleted,
          author:{nickname,username,user_id},children:[...]}  (any node id
          returns the WHOLE tree rooted at the original);
       -> 204 when tree exceeds ~512 nodes (official refuses, no pagination);
       -> 404 missing. CORS allows the shequ origin, so a plain page fetch
          works; no custom headers. */
    var _cmwiTreeRoot = null, _cmwiCurId = '', _cmwiExpanded = {}, _cmwiTreeState = 'unknown';
    function cmwi_fetchTree(wid) {
      return fetch('https://api.codemao.cn/tiger/work/tree/' + wid, { credentials: 'omit' })
        .then(function (r) {
          if (r.status === 200) {
            return r.json().then(function (j) { return { ok: !!(j && j.id != null), root: j }; })
                                  .catch(function () { return { ok: false, reason: 'parse' }; });
          }
          return { ok: false, reason: (r.status === 204 ? 'big' : 'http' + r.status) };
        });
    }
    function cmwi_findPath(node, target, acc) {
      acc = acc.concat([node]);
      if (String(node.id) === String(target)) return acc;
      var ch = node.children || [];
      for (var i = 0; i < ch.length; i++) {
        var r = cmwi_findPath(ch[i], target, acc);
        if (r) return r;
      }
      return null;
    }
    function cmwi_pathSet(root, curId) {
      var set = {};
      var p = root ? cmwi_findPath(root, curId, []) : null;
      if (p) p.forEach(function (n) { set[String(n.id)] = true; });
      return set;
    }
    function cmwi_isRootNode(n) {
      var pid = n.parent_id;
      return pid == null || pid === 0 || pid === '0' || pid === 'null' || pid === '';
    }
    function cmwi_nodeHtml(node, depth, pathSet) {
      var id = String(node.id);
      var a = node.author || {};
      var nick = a.nickname || a.username || ('用户' + (a.user_id || ''));
      var name = node.name || ('作品' + id);
      var isCur = id === _cmwiCurId;
      var isRoot = cmwi_isRootNode(node);
      var dead = (node.is_deleted === 1) || (node.is_published != null && node.is_published !== 1);
      var tag = isCur ? '<span class="cmwi-cur-tag">当前</span>'
                      : (isRoot ? '<span class="cmwi-root-tag">原创</span>' : '');
      /* 只有【已发布】的作品才显示头像：
         官方详情接口对未发布/已下架作品返回 422「作品未发布」，拿不到用户头像，
         作品封面缩略图对已下架作品也没有意义 → 未发布节点直接不渲染头像。 */
      var published = (node.is_published === 1);
      var av = published
          ? '<span class="cmwi-avatar cmwi-avatar-letter" data-cmwi-wid="' + cmwi_escape(String(node.id || '')) + '">' +
            cmwi_escape(String(nick).charAt(0)) + '</span>'
          : '';
      var html = '<a class="cmwi-node' + (isCur ? ' cmwi-node-cur' : '') + (dead ? ' cmwi-node-dead' : '') +
                 (published ? '' : ' cmwi-node-noav') +
                 '" style="margin-left:' + (depth * 14) + 'px" href="https://shequ.codemao.cn/work/' + id +
                 '" target="_blank" rel="noopener" title="' + cmwi_escape(nick + '《' + name + '》') + '">' +
                 av +
                 '<span class="cmwi-node-nick">' + cmwi_escape(nick) + '</span>' +
                 '<span class="cmwi-node-work">《' + cmwi_escape(name) + '》</span>' +
                 (dead ? '<span class="cmwi-dead-tag">已下架</span>' : '') + tag + '</a>';
      var ch = node.children || [];
      var onPath = [], off = [];
      for (var i = 0; i < ch.length; i++) {
        if (pathSet[String(ch[i].id)]) onPath.push(ch[i]); else off.push(ch[i]);
      }
      for (var j = 0; j < onPath.length; j++) html += cmwi_nodeHtml(onPath[j], depth + 1, pathSet);
      if (off.length) {
        if (_cmwiExpanded[id]) {
          var cap = 50;
          for (var k = 0; k < off.length && k < cap; k++) html += cmwi_nodeHtml(off[k], depth + 1, pathSet);
          if (off.length > cap) html += '<div class="cmwi-branch-more cmwi-branch-more-static" style="margin-left:' + ((depth + 1) * 14) + 'px">还有 ' + (off.length - cap) + ' 个未显示</div>';
        } else {
          html += '<button class="cmwi-branch-more" type="button" style="margin-left:' + ((depth + 1) * 14) + 'px" data-exp="' + id + '">+ ' + off.length + ' 个再创作</button>';
        }
      }
      return html;
    }
    function cmwi_renderBranch(root, curId) {
      var box = document.getElementById('cmwi-tree');
      if (!box) return;
      _cmwiTreeRoot = root; _cmwiCurId = String(curId); _cmwiExpanded = {};
      var ps = cmwi_pathSet(root, curId);
      box.innerHTML = ccStripInlineAttrs(cmwi_nodeHtml(root, 0, ps));
      ccDeinlineScope(box);
      cmwi_applyAvatars();
      var btns = box.querySelectorAll('[data-exp]');
      for (var bi = 0; bi < btns.length; bi++) {
        (function (b) {
          b.addEventListener('click', function (e) {
            e.preventDefault(); e.stopPropagation();
            _cmwiExpanded[b.getAttribute('data-exp')] = true;
            box.innerHTML = ccStripInlineAttrs(cmwi_nodeHtml(_cmwiTreeRoot, 0, cmwi_pathSet(_cmwiTreeRoot, _cmwiCurId)));
            ccDeinlineScope(box);
            cmwi_applyAvatars();
            ccDeinlineScope(box);
            var b2 = box.querySelectorAll('[data-exp]');
            for (var ci = 0; ci < b2.length; ci++) {
              (function (bb) {
                bb.addEventListener('click', function (e2) {
                  e2.preventDefault(); e2.stopPropagation();
                  _cmwiExpanded[bb.getAttribute('data-exp')] = true;
                  box.innerHTML = ccStripInlineAttrs(cmwi_nodeHtml(_cmwiTreeRoot, 0, cmwi_pathSet(_cmwiTreeRoot, _cmwiCurId)));
            ccDeinlineScope(box);
            cmwi_applyAvatars();
                  ccDeinlineScope(box);
                });
              })(b2[ci]);
            }
          });
        })(btns[bi]);
      }
      if (!window._cmwiTreeDeleg) {
        window._cmwiTreeDeleg = true;
        document.addEventListener('click', function (e) {
          var b = e.target && e.target.closest && e.target.closest('[data-exp]');
          if (!b) return;
          e.preventDefault(); e.stopPropagation();
          _cmwiExpanded[b.getAttribute('data-exp')] = true;
          var bx = document.getElementById('cmwi-tree');
          if (bx && _cmwiTreeRoot) {
            bx.innerHTML = ccStripInlineAttrs(cmwi_nodeHtml(_cmwiTreeRoot, 0, cmwi_pathSet(_cmwiTreeRoot, _cmwiCurId)));
                ccDeinlineScope(bx);
                cmwi_applyAvatars();
            ccDeinlineScope(bx);
          }
        }, true);
      }
    }
    function cmwi_renderChainFallback(d) {
      cmwi_buildChain(d).then(function (chain) { if (chain) cmwi_renderTree(chain); });
    }
    function cmwi_load(wid) {
        cmwi_api('https://api.codemao.cn/creation-tools/v1/works/' + wid)
            .then(function(d){
                if (!d || d.id == null) { cmwi_setError('未找到该作品'); return; }
                cmwi_renderInfo(d);
                /* dev294: prefer the official whole-tree endpoint (multi-branch);
                   204 = tree too large (official refuses) -> upward chain, the
                   fork_times hint already conveys the scale. */
                return cmwi_fetchTree(d.id).then(function (t) {
                  _cmwiTreeState = t.ok ? 'full' : (t.reason === 'big' ? 'big' : 'unknown');
                  if (t.ok) { cmwi_renderBranch(t.root, d.id); }
                  else { cmwi_renderChainFallback(d); }
                });
            })
            .catch(function(e){ cmwi_setError('信息加载失败：' + (e && e.message ? e.message : '网络错误')); });
    }
    /* ★ 2026-11-20 注入位置修正：进官方右侧栏容器（作品信息区），不再浮在右下角 */
    function cmwi_findHost() {
        return document.querySelector('.r-work-c-work_info--container');
    }
    function cmwi_createPanel() {
        if (document.getElementById('cmwi-panel')) return true;
        var host = cmwi_findHost();
        if (!host) return false;                       /* 容器没就绪，稍后重试 */
        var panel = document.createElement('div');
        panel.id = 'cmwi-panel';
        panel.className = 'cmwi-panel';   /* ★ 必须有 class，否则 .cmwi-panel 的背景/边框/圆角全部失效 */
        /* 真实 CodeChat 图标：优先扩展自带图标文件（本地、无网络、无作用域依赖） */
        /* 扩展图标不在 web_accessible_resources，页面加载会被 MV3 拦；
           用站点 favicon（聊天卡片同款，线上已验证可加载） */
        var _logoSrc = CC_SERVER + '/favicon.ico';
        var _logo = '<img class="cmwi-logo" src="' + _logoSrc + '" alt="" />';
        panel.innerHTML = ccStripInlineAttrs(
            '<div class="cmwi-header">' +
                '<div class="cmwi-brand">' +
                    _logo +
                    '<span class="cmwi-brand-txt">作品继承树 · <b>CodeChat</b></span>' +
                '</div>' +
                '<button class="cmwi-close" type="button" title="收起">—</button>' +
            '</div>' +
            '<div id="cmwi-body" class="cmwi-body"><div class="cmwi-loading">加载中…</div></div>');
        host.appendChild(panel);
        ccDeinlineScope(panel);
        panel.querySelector('.cmwi-close').addEventListener('click', function(){
            panel.classList.toggle('cmwi-collapsed');
            this.textContent = panel.classList.contains('cmwi-collapsed') ? '+' : '—';
        });
    }
    function cmwi_init() {
        if (cmwi_inited) return;
        var wid = cmwi_getWorkId();
        if (!wid) return;
        cmwi_inited = true;
        /* 右侧栏是异步渲染的：轮询到容器出现再注入（最多 ~20s） */
        var tries = 0;
        (function mount() {
            if (cmwi_createPanel()) { cmwi_load(wid); return; }
            if (++tries < 40) setTimeout(mount, 500);
        })();
        /* 面板现在住在 React 管理的容器里，官方重渲染可能把它连容器一起换掉。
           轻量看门狗：丢了就重挂（不重新拉数据，只搬 DOM）。 */
        setInterval(function () {
            try {
                var h = cmwi_findHost();
                if (!h) return;
                var p = document.getElementById('cmwi-panel');
                if (!p) { cmwi_createPanel(); cmwi_load(wid); return; }
                if (!h.contains(p)) h.appendChild(p);
            } catch (e) {}
        }, 2000);
    }
    cmwi_init();

})();
// 关闭标签页时通知后台
window.addEventListener('beforeunload', function() {
    try { chrome.runtime.sendMessage({ type: 'tab_closed' }).catch(function(){}); } catch(e) {}
});

// ★ 2026-09-12：向 background 登记「本页 content script 是活的」
// 用途：扩展重载后，老标签页里的脚本会变成孤儿（收不到消息、也回不了话），
// background 的 relay 只挑登记过的标签页，避免把消息发给孤儿导致「插件无响应」。
try {
    chrome.runtime.sendMessage({ type: 'content_ready' }, function() { if (chrome.runtime.lastError) { /* 忽略 */ } });
    setTimeout(function() { try { chrome.runtime.sendMessage({ type: 'content_ready' }, function() { if (chrome.runtime.lastError) {} }); } catch(e) {} }, 1500);
} catch(e) {}

// ★ 2026-09-12：孤儿脚本检测。扩展一重载，老标签页里的 content script 就失效了
// （任何 chrome.runtime 调用都会抛 "Extension context invalidated"）→ 面板里所有走后台的数据
// 都会显示“加载失败”。这里主动探测并给出「刷新页面」按钮，用户一键恢复（不自动刷新，避免丢 kitten4 未保存内容）。
(function () {
    if (window.__ccOrphanWatch) return;
    window.__ccOrphanWatch = true;
    var shown = false;
    function show() {
        if (shown || document.getElementById('cc-orphan-banner')) return;
        shown = true;
        var b = document.createElement('div');
        b.id = 'cc-orphan-banner';
        b.style.cssText = 'position:fixed;right:16px;bottom:20px;z-index:2147483647;background:#1f2430;color:#fff;border:1px solid rgba(255,255,255,.14);border-radius:12px;padding:12px 14px;font-size:13px;line-height:1.5;box-shadow:0 10px 30px rgba(0,0,0,.45);max-width:330px;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;';
        b.innerHTML = '<div style="display:flex;gap:8px;align-items:flex-start;">' +
            '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#f0ad4e" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="flex:0 0 auto;margin-top:2px;"><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path><line x1="12" y1="9" x2="12" y2="13"></line><line x1="12" y1="17" x2="12.01" y2="17"></line></svg>' +
            '<div><div style="font-weight:600;margin-bottom:2px;">CodeChat 扩展已更新</div>' +
            '<div style="color:rgba(255,255,255,.72);">本页脚本已失效，功能会显示“加载失败”。刷新本页即可恢复。</div>' +
            '<div style="margin-top:8px;"><button id="cc-orphan-reload" style="background:#2dd4bf;color:#06281f;border:none;border-radius:8px;padding:6px 12px;font-size:12px;font-weight:600;cursor:pointer;">刷新页面</button>' +
            '<span id="cc-orphan-close" style="margin-left:10px;color:rgba(255,255,255,.55);font-size:12px;cursor:pointer;">稍后</span></div></div></div>';
        document.body.appendChild(b);
        b.querySelector('#cc-orphan-reload').onclick = function () { location.reload(); };
        b.querySelector('#cc-orphan-close').onclick = function () { b.remove(); shown = false; };
    }
    setInterval(function () {
        var ok = false;
        try { chrome.runtime.sendMessage({ type: 'content_ready' }, function () { try { void chrome.runtime.lastError; } catch (e) {} }); ok = true; } catch (e) { ok = false; }
        if (!ok) show();
    }, 8000);
})();

// ★ 2026-09-12：给 background 的孤儿检测用的探针。扩展重载后老脚本收不到这条消息，
//   background 就会判定本页脚本已失效并自动刷新页面（无需用户手动 F5）。
try {
    chrome.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
        if (msg && msg.type === 'cc_ping') { try { sendResponse({ ok: true }); } catch (e) {} return true; }
    });
} catch (e) {}


// ============================================================================
// ★ 2026-09-25 社区侧「我的积木」模块（追加）
//   ① 面板加一栏（cm-myb-panel）② 输入框旁 </> 选发（带来源标注 + 分享码二次确认）
// ============================================================================
(function () {
    'use strict';
    var MYB = window.CCMyB;
    function toast(m, e) { if (MYB) MYB.toast(m, e); }

    function sendBlock(label, item) {
        var block = {
            html: item.block && item.block.html, css: item.block && item.block.css,
            w: item.block && item.block.w, h: item.block && item.block.h,
            xml: item.xml, vars: item.vars
        };
        /* ★★★ dev326 修「公共频道送开源积木一律显示发送失败」：
           旧实现把整个 block 对象直接塞进 chrome.runtime.sendMessage。
           失败原因被 catch 吞掉，只剩一句「发送失败」，无法定位。
           现在：
             ① 先 JSON.stringify 成字符串再发（只有一个字符串入参，
                排除嵌套对象/超大字段在扩展消息通道里的序列化问题）；
             ② 发送前做体积校验（服务端 cleanBlock 上限 1.2MB，
                html+css 超了必然被丢弃且用户看不到任何提示）；
             ③ 失败时把真实原因（response.msg / lastError / 异常 message）
                原样带出来，不再是无信息的一句话。 */
        var _bs = null;
        try { _bs = JSON.stringify(block); } catch (eSer) {
            toast('积木数据无法序列化：' + (eSer && eSer.message || eSer), true);
            return;
        }
        var _bLen = (_bs || '').length;
        if (_bLen > 1600000) {
            toast('积木太大了（约 ' + Math.round(_bLen / 1024) + 'KB，上限约 1200KB），请拆成几段发送', true);
            return;
        }
        function _fail(d) {
            var why = '';
            try { if (chrome.runtime.lastError) why = chrome.runtime.lastError.message || ''; } catch (eLE) {}
            if (!why && d) why = (d.msg || d.error || '') + '';
            toast('发送失败' + (why ? '：' + why : ''), true);
        }
        // ★ 2026-11-07：私聊面板打开时发给当前对象，不再混进公共频道
        try {
            if (window._ccDMOpen && window._ccDMOpen()) {
                if (window._ccSendBlockToActiveDM(label, _bs)) { toast('已发送积木到私聊'); return; }
            }
        } catch (e) {}
        try {
            if (typeof _ccCanSend === 'function' && !_ccCanSend()) return;
            /* ★ 2026-12-26 头像取值跨了 IIFE 作用域，旧写法直接抛
               「_ccMyAvatarNow is not defined」，导致积木根本发不出去。
               改为 typeof 守卫 + 三级兜底，取不到头像也只是空字符串，不阻断发送。 */
            var _av = (typeof _ccMyAvatarNow === 'function') ? _ccMyAvatarNow()
                : (window._ccMyAvatarNow ? window._ccMyAvatarNow() : '');
            if (!_av) { try { _av = (currentUser && currentUser.avatar) || ''; } catch (eAv2) { _av = ''; } }
            chrome.runtime.sendMessage({ type: 'send_chat', text: label, blockJson: _bs, senderAvatar: _av || '' }, function (d) {
                if (d && d.success) toast('已发送到社区公共频道');
                else _fail(d);
            });
        } catch (e2) { toast('发送失败：' + (e2 && e2.message || e2), true); }
    }

    /* ★★★ 2026-12-26 修「点积木没反应」的正式桥接：
       旧版这里给抽屉按钮再绑一个 _cmPickMyblocks 点击——但本 IIFE 里没有
       _cmClosePlus / _cmPickMyblocks / sendBlock 之外的那些名字，
       而且面板里的 onclick 早已抛 ReferenceError。
       现在只暴露一个 window._cmPickMyblocks 给面板侧调用，
       picker 与 sendBlock 留在本作用域（MYB 在这里是真实的）。 */
    window._cmPickMyblocks = function _cmPickMyblocks() {
        if (!MYB) { toast('积木组件还没加载好，请稍后再试', true); return; }
        try {
            MYB.picker({
                title: '发送「我的积木」里的积木段',
                onChoose: function (item) {
                    if (!item) return;
                    var label = '【积木段】' + item.name
                        + (item.source && item.source.kind === 'other' && item.source.nickname
                            ? ' · 来自 ' + item.source.nickname : '');
                    if (item.shareCode) {
                        var _toDM = !!(window._ccDMOpen && window._ccDMOpen());
                        if (!window.confirm('该积木已有分享码（' + item.shareCode + '），可能是不会公开的。'
                            + (_toDM ? '确定要发送给当前私聊对象吗？' : '确定要发送到社区公共频道吗？'))) return;
                    }
                    sendBlock(label, item);
                }
            });
        } catch (ePk) {
            toast('积木面板打开失败：' + (ePk && ePk.message || ePk), true);
        }
    };

    var mounted = false;
    window.__ccCMountMyb = function () {
        var host = document.getElementById('cm-myb-panel');
        if (!host || !MYB) return;
        if (mounted) { try { host.__ccInst && host.__ccInst.reload(); } catch (e) { } return; }
        host.innerHTML = '';
        host.__ccInst = MYB.mountPanel(host, {
            mode: 'panel',
            canInsert: false,
            onShare: function (item, reload) { MYB.askShare(item, reload); }
        });
        mounted = true;
    };
    try {
        chrome.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
            if (msg && msg.type === 'cc_open_myb') {
                try {
                    var tab = document.querySelector('#cm-tab-bar .cm-tab[data-tab="myb"]');
                    if (tab) tab.click();
                    setTimeout(function () {
                        var host = document.getElementById('cm-myb-panel');
                        if (host && host.__ccInst && msg.view === 'share') host.__ccInst.showView('share');
                    }, 60);
                } catch (e) { }
                try { sendResponse({ ok: true }); } catch (e) { }
                return true;
            }
        });
    } catch (e) { }
})();

// ★ 2026-09-25：消息中心里「我的积木」通知（#myb-share）→ 打开扩展自带 SPA 页
document.addEventListener('click', function (e) {
    var it = e.target && e.target.closest ? e.target.closest('.cm-notif-item') : null;
    if (!it) return;
    var link = String(it.getAttribute('data-link') || '');
    if (link.indexOf('#myb-share') !== 0) return;
    e.preventDefault(); e.stopPropagation();
    try { if (window.CCMyB) window.CCMyB.openPanel('share'); } catch (er) { }
}, true);
