/* ★ dev299 版本指纹：控制台执行 window.__CC_BUILD__ 可确认加载的是哪一版
   （用 typeof 兜底，万一被当 service worker 加载也不会抛 window is not defined） */
try { (typeof window !== 'undefined' ? window : self).__CC_BUILD__ = 'dev347-k4-dm-header-dual'; } catch (e) {}
// Kitten4 协作聊天室 v4 - 头像+等级+撤回+私聊+未读气泡
(function() {
    'use strict';

    // ★ 2026-09-25（用户要求）：「放入积木」按钮**只允许在 K4 页面出现**。
    //   社区页 / 官网页的消息（content.js 渲染）一律不渲染这个按钮。
    //   CCShared 在 manifest 里排在本文件前面，document_end 时一定已经有了。
    try { if (window.CCShared && window.CCShared.setInsertEnabled) window.CCShared.setInsertEnabled(true); } catch (e) {}

    // ★ 2026-10-31（XSS 修复）：图片/头像 URL 消毒（CCShared.safeImg 优先，本地兜底同款）
    var _cmSafeImg = (window.CCShared && typeof window.CCShared.safeImg === 'function') ? window.CCShared.safeImg : function (u) {
        if (u == null) return '';
        var s = String(u).trim();
        if (!s) return '';
        if (!/^(https?:\/\/|data:image\/|\/)/i.test(s)) return '';
        if (/["'<>\\`\r\n]/.test(s)) return '';
        return s;
    };

    // ★ 2026-11-01 CC 层：pickcat 头像代理（CORP: same-origin 导致三端破图；官网代理统一转发）
    var _CC_PROXY_SITE = CC_SERVER + '';

    /* ══════════════════════════════════════════════════════════════════
     * ★ dev297 CSP 修复：<img onerror="..."> 内联事件属性被页面 CSP 拦截。
     *
     * 【现象】Chrome 扩展错误页报：
     *   "Executing inline event handler violates the following Content
     *    Security Policy directive 'script-src 'self'..."
     *   页面 CSP 没有 'unsafe-inline'，所以所有 on*= 内联属性一律被浏览器
     *   拒绝执行（不影响功能，但每次都刷错误、干扰排查）。
     *
     * 【根因】本文件有 14 处 `<img ... ' + _ccImgFallbackAttr('hide') + '>`
     *   这类内联属性（content.js 已在上一轮全部改成 JS 绑定，本文件漏了）。
     *
     * 【修法】不用内联属性，改成【捕获阶段】的 error 监听：
     *   error 事件不冒泡，但可以在 document 上用 capture=true 捕获，
     *   配合 <img> 上的 data-cc-imgfb 标记判断该做什么处理。
     *   ⇒ 完全符合 CSP（addEventListener 不属于 inline handler）。
     * ══════════════════════════════════════════════════════════════════ */
    function _ccImgFallbackAttr(mode) { return ' data-cc-imgfb="' + (mode || 'hide') + '"'; }
    /* 处理：把 img 隐藏；带 fallback 兄弟节点的显示兄弟节点 */
    function _ccHandleImgError(img, mode) {
        try {
            if (!img || img.tagName !== 'IMG') return;
            var m = mode || img.getAttribute('data-cc-imgfb') || 'hide';
            if (m === 'remove') {
                if (img.parentNode) img.parentNode.removeChild(img);
                return;
            }
            if (m === 'hide-visibility') { img.style.visibility = 'hidden'; }
            else { img.style.display = 'none'; }
            /* 需要显示 fallback 兄弟节点的场景 */
            var ns = img.nextElementSibling;
            if (ns && /cm-msg-avatar-fallback|cm-online-avatar-fallback|cm-mention-avatar-fallback/.test(String(ns.className || ''))) {
                ns.style.display = 'flex';
            }
        } catch (e) {}
    }
    function _ccInstallImgFallback() {
        if (window.__ccImgFallbackInstalled) return;
        window.__ccImgFallbackInstalled = true;
        try {
            document.addEventListener('error', function (ev) {
                var t = ev && ev.target;
                if (!t || t.tagName !== 'IMG') return;
                if (!t.getAttribute || !t.getAttribute('data-cc-imgfb')) return;
                _ccHandleImgError(t, t.getAttribute('data-cc-imgfb'));
            }, true);
        } catch (e) {}
    }
    try {
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', _ccInstallImgFallback, { once: true });
        } else _ccInstallImgFallback();
    } catch (e) {}

    function _ccAvatarUrl(u) {
        var s = String(u || '');
        if (!s) return '';
        if (s.indexOf('/api/cc/avatar-proxy') === 0) return _CC_PROXY_SITE + s;
        if (s.indexOf(_CC_PROXY_SITE + '/api/cc/avatar-proxy') === 0) return s;
        if (s.indexOf('https://shequ.pickcat.com/api/v1/') === 0) {
            return _CC_PROXY_SITE + '/api/cc/avatar-proxy?url=' + encodeURIComponent(s.slice('https://shequ.pickcat.com'.length));
        }
        if (s.indexOf('/api/v1/') === 0) {
            return _CC_PROXY_SITE + '/api/cc/avatar-proxy?url=' + encodeURIComponent(s);
        }
        return s;
    }
    // ★ CC 层：双头像辅助（与 content.js 同构；K4 焦点=K4 编辑器语境，大头像=shequ 脸，小=pickcat）
    function _ccPairFaces(u) {
        var faces = { big: null, small: null, nickname: '' };
        if (!u) return faces;
        if (!(u.pc && u.pc.uuid)) { faces.big = { avatar: (u && u.avatar) || '', nickname: (u && u.nickname) || '' }; return faces; }
        var pcFace = { avatar: _ccAvatarUrl(u.pc.avatar || ''), nickname: u.pc.nickname || '' };
        var sqFace = { avatar: _ccAvatarUrl(u.avatar || ''), nickname: u.nickname || '' };
        faces.big = sqFace; faces.small = pcFace; faces.nickname = sqFace.nickname || pcFace.nickname;
        return faces;
    }
    /* ★★ 2026-11-07 R4：K4 气泡双头像（服务器随消息带 senderAvatarAlt/fromAvatarAlt） */
    function _ccBubblePair(mainHtml, altAvatar) {
        if (!altAvatar) return mainHtml;
        var u2 = _cmSafeImg(_ccAvatarUrl(altAvatar));
        if (!u2) return mainHtml;
        var small = '<img src="' + u2 + '" title="TA 的另一身份" style="position:absolute;right:-3px;bottom:-3px;width:13px;height:13px;border-radius:50%;background:#1f2233;box-shadow:0 0 0 2px rgba(31,34,51,.9);z-index:2;" ' + _ccImgFallbackAttr('remove') + '>';
        return '<span style="position:relative;display:inline-flex;flex-shrink:0;">' + mainHtml + small + '</span>';
    }
    /* ★★ 2026-11-08 K4 气泡 pickcat 张贷：消息自带权威 Lv + 勋章 */
    function _k4PcBadgeHtml(msg) {
        var h = '';
        if (msg.senderPcLevel != null) {
            h += '<span title="PICKCAT Lv' + escHtml(msg.senderPcLevel) + '" style="display:inline-flex;align-items:center;height:14px;padding:0 5px;margin-left:4px;border:1px solid rgba(255,255,255,0.65);border-radius:7px;font-size:9.5px;font-weight:800;color:#fff;background:#1d4ed8;vertical-align:middle;line-height:1;">Lv' + escHtml(msg.senderPcLevel) + '</span>';
        }
        var _bd = msg.senderPcBadge;
        if (_bd && _bd.url) {
            h += '<img src="' + _cmSafeImg(_ccAvatarUrl(_bd.url)) + '" title="' + escHtml(_bd.name || 'PICKCAT 勋章') + '" style="height:15px;width:15px;margin-left:4px;vertical-align:middle;border-radius:4px;object-fit:contain;" ' + _ccImgFallbackAttr('remove') + '>';
        }
        return h;
    }
    function _ccSmallAvatarHtml(smallFace) {
        if (!smallFace || !smallFace.avatar) return '';
        var u2 = _cmSafeImg(smallFace.avatar);
        if (!u2) return '';
        return '<img class="cc-face-small" src="' + u2 + '" title="TA 的另一身份" style="position:absolute;right:-4px;bottom:-4px;width:16px;height:16px;border-radius:50%;opacity:.95;background:#1f2233;box-shadow:0 0 0 2px #14161f;z-index:2;" ' + _ccImgFallbackAttr('remove') + '>';
    }
    // ★ CC 层：气泡来源小图标（与 content.js 同构；shequ/pickcat favicon 内嵌）
    var _CC_PC_ICON = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAwAAAAMCAYAAABWdVznAAAAAXNSR0IArs4c6QAAAARnQU1BAACxjwv8YQUAAAAJcEhZcwAADsMAAA7DAcdvqGQAAAHRSURBVChTvZHPS5NxAMa/l8BbGASyZjGigxMmBSlhvxarl1ZLy2ZkA5cHX2m+HWZNp65F0WEmignLFhS4KLBDRQw1NJqUzRmJVjhaixkKMTcw0tLc+kQjor+g5/Z84HN4eIT4bxmT9K63hyVvrRBr/+WPdYVS7JhpaNSw+8JfeCtH5M+cU6D3JlNlB8MB3daK4dLSyuCeYuecIkP4GdEGBZ8Q6qzQr9lwKHmtjWRfLzQ7YKQdQh643Miiu5XUyyGS3g4GNqvLs8LzfbusKVsN3+z14GqB7kbodMBFN2lnA6kzNaw02Xm6d4ctK0TNRwNzipV7ei0pRz3p2z7o6iBuNfPQuJ2ZOgu0nOddmXFQtKtU+YnqqtW4pZzRZpnIIz+Tssyn+36mAn4GKg1MVOznp93GfPXJjLhbsKVk2VoFV68A35kdfEBCOkHM87sDsxEyTjsoMivyaURXXt7696YDi0TGSbPMl/gbYje6mX8VJL2a5AdLZCZfgFLLh+OmpewGf1GB5bXH/Tne30dqfJiF6RBfp8dYmAiSCD0heqeHsNHw8XqR9tSfJzblaITQNWk2mjt3lpztkfStPqPhklfSu9qKt9nqVKoja3JzC4Vau+4X0QQL+rMKpSgAAAAASUVORK5CYII=';
    var _CC_SQ_ICON = 'data:image/x-icon;base64,AAABAAEAICAAAAEAIACoEAAAFgAAACgAAAAgAAAAQAAAAAEAIAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABJ6LgMgg1gdOZGDNFWip0xtsMNlhL3RdJPG13yby9l9m8vZdpXH12eGv9NNbrHBNVWhmxMwjGgAFHssAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAFHw+KEiZlV55ts+JptL9tNDq/87q+P/f9///6P////H////x////7////+/////v////6////+b+///h+v//xeHx/4qm0fs6VKGxABB6RAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAJdQIBHoJgQF+nv5iy1v/N5/f/5v///+v////k/f//3vf//9/5///P7Pv/t9Tu/63L5/+uy+j/sM7p/7jW7v/F4/f/1/P//9z2///g+f//7v///9z4//+WrtP/HjeQmwAHcxQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAFn1WUmqs0bbR6P/p////6f///9jy/v/R6/v/z+n5/9Ls+//S7vz/psHi/56z1/+0wN3/xM3j/8jR5v/EzuT/vsri/67B3v+ku9z/u9bu/9Xv/f/N5/n/1vD9/+7////Z8vr/Wna04wAJdToAAAAAAAAAAAAAAAAACXUIFy+Ml6C52f/o////6P///9Ps+//M5vj/z+n5/8/p+f/P6fn/1fH9/6a/4P+3vtr/8PD2////////////////////////////+Pf6/9/f7P+dsdX/y+f5/9Tt/P/O6Pn/y+b5/+H6///v////Y3+86wALdi4AAAAAABF5CjtVor/P6vb/7v///9Ls/P/N5/j/z+n5/8/p+f/P6fn/z+n5/9Ls+/+92vH/sL/c/////////////////////////////////////////////////8nQ5f+tyuj/2vT//8/p+f/P6fn/zOf4/9rz/v/q////UHGy1wANeAwAAAAARmes1en////U7/3/0uz6/9Ls+v/Q6/n/z+n5/87o+f/P6fn/0+38/7TR7P+/y+P/////////////////////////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';
    function _ccSrcIconHtml(provider) {
        var isPc = provider === 'pickcat';
        var src = isPc ? _CC_PC_ICON : _CC_SQ_ICON;
        var tip = isPc ? '来自 PICKCAT' : '来自编程猫社区';
        return ' <img class="cm-src-icon" src="' + src + '" alt="" title="' + tip + '" style="width:12px;height:12px;vertical-align:-2px;margin-left:3px;border-radius:3px;">';
    }

    // ===== 主题系统 =====
    function _applyTheme() {
        try {
            chrome.storage.local.get('cm_theme', function(r) {
                var t = (r && r.cm_theme) || 'dark-green';
                document.documentElement.setAttribute('data-theme', t);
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


    var _projectId = null, _isAuthor = false, _currentUser = null;
    var _chatVisible = false, _chatContainer = null, _pollTimer = null, _dmTimer = null;
    var _lastMsgTime = 0, _lastMsgCount = 0, _collaborators = [], _dmActiveUserId = null;
    var _k4UnreadPublic = 0;            // 公共频道未读（开关按钮红点）
    var _k4UnreadBaselineDone = false;   // ★ 首次拉到消息只建立基线（历史消息不算未读）
    var _isRecruitWork = null;  // null=未检测 / true=本作品在招募贴里 / false=不在（决定是否上报协作者名单）
    var _recruitAuthorId = '';  // 招募帖作者 id（作者=协作者，比较/上报时单独处理）
    var _recruitWorkAt = 0;     // 上次「是否在招募贴」检测时间（TTL 5 分钟，避免本页期间新发帖不被识别）
    var _lastRenderedMessages = []; // 保存最近一次渲染的消息，便于徽章加载后重渲染
    var _lastRenderedDmMessages = [];
    /* ★ 2026-12-27：渲染签名 —— 轮询每 3 秒回来一次，若消息内容没变就跳过 renderMessages，
       不再整块 innerHTML 重建（用户报「双头像闪来闪去」的根因）。 */
    var _lastChatSig = '';
    function _msgSig(list) {
        if (!Array.isArray(list) || !list.length) return '';
        var parts = [];
        for (var i = 0; i < list.length; i++) {
            var m = list[i];
            if (!m) { parts.push('-'); continue; }
            var rx = '';
            if (m.reactions && typeof m.reactions === 'object') {
                try {
                    var ks = Object.keys(m.reactions).sort();
                    for (var k = 0; k < ks.length; k++) {
                        var arr = m.reactions[ks[k]];
                        rx += ks[k] + ':' + (Array.isArray(arr) ? arr.length + '/' + arr.slice().sort().join(',') : '') + ';';
                    }
                } catch (eR) {}
            }
            parts.push([m.id, m.senderId, m.time, m.text, m.image, m.recalled ? 1 : 0,
                Array.isArray(m.blocks) ? m.blocks.length : 0,
                m.forward ? 1 : 0, m.workCard ? 1 : 0, rx].join('|'));
        }
        return parts.join('\n');
    }
    var _toastedMessageIds = {}; // 防止 WS + 轮询重复 toast
    var _toastedDmMessageIds = {};
    var _toastedJoinIds = {}; // 防止反复弹出"xxx加入了协作"（同一用户60秒内只弹一次）
    var _badgeCache = {}, _activeTab = 'chat', _todos = []; // chat | todo
    var _k4SendImageFile = null;   // ★ 2026-09-23：面板初始化时回填，供「拖积木到按钮」复用图片发送通道

    // ===== 私聊（DM）：复用社区体系（chrome.storage cm_dm_sessions + WS chat_message / read_receipt / message_recalled）=====
    // 与 content.js 社区侧完全同构：同一浏览器/扩展下，社区与协作私聊共享同一份数据。
    var _dmSessions = {};      // uid -> { messages: [], unread: 0, readUpTo: '' }
    /* ===== 本机消息删除（2026-12-29）：K4 的协作聊天 / 社区频道 / 私聊只从本机移除并记墓碑，
       与 collab-shared.js 的 cc_local_deleted_v1 共用；不发任何 WS/HTTP 请求，刷新、轮询、迟到回显都不复活。 ===== */
    function _k4LocalDeleted(m) {
        try {
            if (!m || !window.CCShared || typeof window.CCShared.localDeleteHit !== 'function') return false;
            return !!window.CCShared.localDeleteHit(m);
        } catch (e) { return false; }
    }
    function _k4CleanTombstones(arr) {
        if (!Array.isArray(arr)) return arr;
        for (var i = arr.length - 1; i >= 0; i--) { if (arr[i] && _k4LocalDeleted(arr[i])) arr.splice(i, 1); }
        return arr;
    }
    function _k4LocalContainer(scope) {
        return document.getElementById(scope === 'dm' ? 'cm-dm-messages' : (scope === 'chat' ? 'cm-community-messages' : 'cm-chat-messages'));
    }
    function _k4LocalEmpty(scope) {
        var cont = _k4LocalContainer(scope);
        if (!cont || cont.querySelector('.cm-msg,.cm-msg-recalled')) return;
        if (scope === 'dm') {
            cont.innerHTML = '<div class="cm-welcome">私聊里暂时没有消息了</div>';
            _lastRenderedDmMessages = [];
        } else if (scope === 'chat') {
            cont.innerHTML = '<div class="cm-welcome">社区公共频道<br>发送消息即参与社区讨论</div>';
        } else {
            cont.innerHTML = '<div class="cm-welcome">协作聊天里暂时没有消息了</div>';
            _lastRenderedMessages = [];
            _lastChatSig = '';
        }
    }
    function _k4LocalDeleteDom(ids, scope) {
        var cont = _k4LocalContainer(scope); if (!cont) return 0;
        var n = 0, nodes = cont.querySelectorAll('.cm-msg,.cm-msg-recalled');
        for (var i = nodes.length - 1; i >= 0; i--) {
            var el = nodes[i];
            var a = String(el.getAttribute('data-mid') || ''), b = String(el.getAttribute('data-ctx-mid') || '');
            if ((a && ids.indexOf(a) >= 0) || (b && ids.indexOf(b) >= 0)) { el.remove(); n++; }
        }
        return n;
    }
    function _k4LocalDelete(msgs, scope) {
        var shared = window.CCShared;
        if (!shared || typeof shared.localDeleteRecord !== 'function') return 0;
        scope = scope || 'k4';
        var arr = Array.isArray(msgs) ? msgs : [msgs], ids = [], count = 0;
        for (var i = 0; i < arr.length; i++) {
            var m = arr[i]; if (!m || m.id == null || String(m.id) === '') continue;
            try { shared.localDeleteRecord(m); } catch (e) {}
            ids.push(String(m.id));
            count++;
        }
        if (!ids.length) return 0;
        function gone(mm) { return !mm || ids.indexOf(String(mm.id || '')) >= 0 || _k4LocalDeleted(mm); }
        if (scope === 'dm') {
            var touched = false;
            Object.keys(_dmSessions || {}).forEach(function (uid) {
                var se = _dmSessions[uid]; if (!se || !Array.isArray(se.messages)) return;
                for (var j = se.messages.length - 1; j >= 0; j--) { if (gone(se.messages[j])) { se.messages.splice(j, 1); touched = true; } }
            });
            if (Array.isArray(_lastRenderedDmMessages)) { for (var d = _lastRenderedDmMessages.length - 1; d >= 0; d--) { if (gone(_lastRenderedDmMessages[d])) _lastRenderedDmMessages.splice(d, 1); } }
            if (touched) { try { _saveDMSessions(); } catch (eS) {} }
        } else if (scope === 'chat') {
            if (Array.isArray(_lastCommunityMsgs)) { for (var c = _lastCommunityMsgs.length - 1; c >= 0; c--) { if (gone(_lastCommunityMsgs[c])) _lastCommunityMsgs.splice(c, 1); } }
        } else {
            if (Array.isArray(_lastRenderedMessages)) { for (var k = _lastRenderedMessages.length - 1; k >= 0; k--) { if (gone(_lastRenderedMessages[k])) _lastRenderedMessages.splice(k, 1); } }
            _lastChatSig = _msgSig(_lastRenderedMessages);
            _lastMsgCount = _lastRenderedMessages.length;
        }
        _k4LocalDeleteDom(ids, scope);
        try { if (shared.localDeleteFlush) shared.localDeleteFlush(); } catch (eF) {}
        try { showToast('已从本机删除 ' + count + ' 条消息'); } catch (eT) {}
        _k4LocalEmpty(scope);
        if (scope === 'dm') { try { updateToggleBadge(); } catch (eU) {} }
        return count;
    }
    function _k4LocalDeleteByIds(ids, scope) {
        if (!ids || !ids.length) return 0;
        var list = scope === 'dm' ? (_lastRenderedDmMessages || []) : (scope === 'chat' ? (_lastCommunityMsgs || []) : (_lastRenderedMessages || []));
        var arr = [];
        ids.forEach(function (id) {
            var hit = null;
            for (var i = 0; i < list.length; i++) { if (list[i] && String(list[i].id || '') === String(id)) { hit = list[i]; break; } }
            arr.push(hit || { id: id });
        });
        return _k4LocalDelete(arr, scope);
    }
    /* 其它页面改墓碑（或启动载入墓碑）后：清三端内存、会话、DOM，防轮询/切页复活 */
    function _k4LocalDeleteSweep() {
        try {
            var shared = window.CCShared; if (!shared || typeof shared.localDeleteHit !== 'function') return;
            _k4CleanTombstones(_lastRenderedMessages);
            _k4CleanTombstones(_lastRenderedDmMessages);
            _k4CleanTombstones(_lastCommunityMsgs);
            var dmChanged = false;
            Object.keys(_dmSessions || {}).forEach(function (uid) {
                var se = _dmSessions[uid]; if (!se || !Array.isArray(se.messages)) return;
                var before = se.messages.length; _k4CleanTombstones(se.messages); if (se.messages.length !== before) dmChanged = true;
            });
            if (dmChanged) { try { _saveDMSessions(); } catch (eS) {} }
            ['k4', 'chat', 'dm'].forEach(function (sc) {
                var cont = _k4LocalContainer(sc); if (!cont) return;
                var nodes = cont.querySelectorAll('.cm-msg,.cm-msg-recalled');
                for (var i = nodes.length - 1; i >= 0; i--) {
                    var el = nodes[i];
                    var a = String(el.getAttribute('data-mid') || ''), b = String(el.getAttribute('data-ctx-mid') || '');
                    var hit = (a && shared.localDeleteHit({ id: a })) || (b && b !== a && shared.localDeleteHit({ id: b }));
                    if (hit) el.remove();
                }
            });
            _lastChatSig = _msgSig(_lastRenderedMessages);
            ['k4', 'chat', 'dm'].forEach(function (sc) { _k4LocalEmpty(sc); });
            if (dmChanged) { try { updateToggleBadge(); } catch (eU) {} }
        } catch (e) {}
    }
    try { if (window.CCShared && window.CCShared.localDeleteSubscribe) window.CCShared.localDeleteSubscribe(_k4LocalDeleteSweep); } catch (eLdSub) {}

    function _loadDMSessions(cb) {
        try {
            chrome.storage.local.get(['cm_dm_sessions'], function(result) {
                if (result && result.cm_dm_sessions) _dmSessions = result.cm_dm_sessions || {};
                // ★ 载入即清洗（与社区侧同一份数据，避免历史重影）
                Object.keys(_dmSessions).forEach(function(uid) { try { _dedupDMSession(_dmSessions[uid]); } catch(e) {} });
                if (cb) cb();
            });
        } catch(e) { if (cb) cb(); }
    }
    function _saveDMSessions() {
        try {
            var data = {};
            Object.keys(_dmSessions).forEach(function(uid) {
                var s = _dmSessions[uid];
                data[uid] = { messages: (s.messages || []).slice(-100), unread: s.unread || 0, readUpTo: s.readUpTo || '' };
            });
            chrome.storage.local.set({ cm_dm_sessions: data });
        } catch(e) {}
    }
    function _dmUnreadTotal() {
        var t = 0;
        Object.keys(_dmSessions).forEach(function(k){ t += (_dmSessions[k].unread || 0); });
        return t;
    }
    function _truncateText(s, n) { s = s || ''; return s.length > n ? s.slice(0, n) + '...' : s; }
    function _updateDMUnreadBadge(userId, count) { try { renderCollaborators(); } catch(e) {} }

    // ★ 2026-09-12：合并“本地乐观消息(local_) ↔ 服务端回显”，并按 id 去重。
    // 本地消息与回显消息 id 不同（local_xxx vs 服务端 id），旧逻辑认不出是同一条 → 同一句话显示两遍。
    function _dedupDMSession(session) {
        if (!session || !session.messages) return;
        var msgs = session.messages.filter(function(m) { return !_k4LocalDeleted(m); });
        session.messages = msgs;
        for (var i = 0; i < msgs.length; i++) {
            var lm = msgs[i];
            if (!lm || String(lm.id || '').indexOf('local_') !== 0) continue;
            for (var j = 0; j < msgs.length; j++) {
                if (j === i) continue;
                var sm = msgs[j];
                if (!sm || String(sm.id || '').indexOf('local_') === 0) continue;
                if (String(sm.senderId || '') !== String(lm.senderId || '')) continue;
                var sameBody = ((sm.text || '') === (lm.text || '')) && ((sm.image || '') === (lm.image || ''));
                var maskedOk = !sameBody && sm.text && lm.text && sm.text.indexOf('***') >= 0 && sm.text.length === lm.text.length;
                if (!sameBody && !maskedOk) continue;
                if (Math.abs((sm.time || 0) - (lm.time || 0)) > 15 * 60 * 1000) continue;
                msgs[j] = Object.assign({}, lm, sm, { id: sm.id, time: sm.time || lm.time, _mergedLocal: true });
                msgs[i] = null;
                break;
            }
        }
        session.messages = msgs.filter(function(m) { return !!m; });
        var seen = {}; var out = [];
        session.messages.forEach(function(m) {
            var key = m.id || m.text + '_' + m.senderId + '_' + m.time;
            if (!seen[key]) { seen[key] = true; out.push(m); }
        });
        session.messages = out.filter(function(m) { return !_k4LocalDeleted(m); });
    }

    function _addDMMessage(msg) {
        if (!_currentUser) return;
        if (_k4LocalDeleted(msg)) return;
        var otherId = _k4IsMe(msg.senderId) ? msg.to : msg.senderId;   /* ★ 2026-11-07 容错双 ID */
        if (!otherId) return;
        otherId = _k4DmKey(otherId);   /* ★ 2026-11-07 会话键规范化（与点击打开同键） */
        if (!_dmSessions[otherId]) _dmSessions[otherId] = { messages: [], unread: 0, readUpTo: '' };
        var session = _dmSessions[otherId];
        // ★ 自己的消息收到服务端回显时，先与本地乐观消息合并（防止重影）
        if (msg.id && String(msg.id).indexOf('local_') !== 0 && _k4IsMe(msg.senderId || '')) {
            for (var _mi = 0; _mi < session.messages.length; _mi++) {
                var _lm = session.messages[_mi];
                if (!_lm || String(_lm.id || '').indexOf('local_') !== 0) continue;
                if (String(_lm.senderId || '') !== String(msg.senderId || '')) continue;
                var _sameBody = ((_lm.text || '') === (msg.text || '')) && ((_lm.image || '') === (msg.image || ''));
                if (!_sameBody) continue;
                session.messages[_mi] = Object.assign({}, _lm, msg, { id: msg.id, time: msg.time || _lm.time, _mergedLocal: true });
                _saveDMSessions();
                if (_dmActiveUserId === otherId) { _dedupDMSession(session); renderDmMessages(session.messages); }
                return;
            }
        }
        if (msg.id) {
            var exists = session.messages.some(function(m){ return m.id === msg.id; });
            if (exists) return;
        }
        session.messages.push(msg);
        if (session.messages.length > 100) session.messages.splice(0, session.messages.length - 100);
        _saveDMSessions();
        var isAlreadyRead = msg.read === true;
        if (_dmActiveUserId === otherId) {
            var dmMessages = document.getElementById('cm-dm-messages');
            if (dmMessages && dmMessages.style.display !== 'none') {
                var b = _buildDmMessageEl(msg);
                if (b) { dmMessages.appendChild(b); scrollToBottom(dmMessages); }
            }
            // ★ 2026-09-18：面板开着时收到对方的消息 → 立即算已读并回执
            if (!_k4IsMe(msg.senderId)) _markSessionRead(otherId);
        } else if (!isAlreadyRead && !_k4IsMe(msg.senderId)) {
            session.unread = (session.unread || 0) + 1;
            _updateDMUnreadBadge(otherId, session.unread);
            updateToggleBadge();
            var senderName = msg.senderName || '某人';
            if (!_k4IsMe(msg.senderId)) {
                var preview = msg.image ? '[图片]' : _truncateText(msg.text || '', 20);
                // ★ 免打扰的联系人：不弹 toast，也不弹系统通知
                var _muted = _dmIsMuted(otherId);
                if (!_muted) showToast(senderName + ': (私聊) ' + preview);
                // ★ 2026-09-21：协作私聊的系统通知统一由 background 发（页面侧再发就是两个通知）
            }
        }
    }

    function _markAllDMAsRead(fromUserId) {
        if (!_dmSessions[fromUserId]) return;
        var session = _dmSessions[fromUserId];
        var lastId = '';
        session.messages.forEach(function(m) {
            if (String(m.senderId) !== String(fromUserId)) { m.readReceipt = true; m.read = true; lastId = m.id || ''; }
        });
        session.readUpTo = lastId;
        _saveDMSessions();
        var foots = document.querySelectorAll('.cm-dm-msg-foot .cm-read-unread');
        foots.forEach(function(el){ el.textContent = '已读'; el.classList.remove('cm-read-unread'); });
        if (_dmActiveUserId === fromUserId) renderDmMessages(session.messages);
    }

    function _handleRecall(msg) {
        var mid = msg.messageId;
        if (!mid) return;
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
        Object.keys(_dmSessions).forEach(function(uid) {
            var session = _dmSessions[uid];
            for (var i = 0; i < session.messages.length; i++) {
                if (session.messages[i].id === mid) {
                    session.messages[i].recalled = true;
                    session.messages[i].recalledAt = msg.recalledAt || Date.now();
                    _saveDMSessions();
                    if (_dmActiveUserId === uid) renderDmMessages(session.messages);
                    return;
                }
            }
        });
    }

    /* ★★ 2026-11-07 修「K4 协作聊天/公共频道把自己的消息显示成别人视角」：
       K4 的 _currentUser.id 会在 cc_me 回调里从编程猫 uid 切成 ccUid，但服务端广播的
       senderId 可能仍是另一个 ID（视角锚点/时序差）→ 严格相等判定失效。
       现统一走 _k4IsMe：认全部属于我的 ID（id / legacyId / ccUid）。 */
    function _k4MyIds() {
        var ids = {};
        try {
            if (_currentUser) {
                if (_currentUser.id) ids[String(_currentUser.id)] = 1;
                if (_currentUser.ccUid) ids[String(_currentUser.ccUid)] = 1;
                if (_currentUser.legacyId) ids[String(_currentUser.legacyId)] = 1;
            }
            if (window._k4CcState) {
                if (window._k4CcState.ccUid) ids[String(window._k4CcState.ccUid)] = 1;
                if (window._k4CcState.legacy) ids[String(window._k4CcState.legacy)] = 1;
            }
        } catch (e) {}
        return ids;
    }
    function _k4IsMe(senderId) {
        var k = String(senderId || '');
        if (!k) return false;
        if (_k4MyIds()[k]) return true;
        /* ★★★ 2026-11-12 服务端广播会按连接视角改写 id（legacy ↔ ccUid），
           cc_me 未返回前 _currentUser.id 仍是旧 uid → 自己消息被判成别人。
           用 canon/samePerson 兼容两种 id。 */
        try {
            if (_currentUser) {
                var my = String(_currentUser.id || '');
                if (my && _k4Canon(k) === _k4Canon(my)) return true;
                if (my && _k4SamePerson(k, my)) return true;
            }
        } catch (e) {}
        return false;
    }
    /* ★★ 2026-11-07 根治 K4「私聊空白/发出去不显示」：会话键必须稳定。
       服务器按连接视角翻译 id（legacy ↔ ccUid），到达的 id 与点击的 cid 可能不同字符串
       → 同一人两个键。用在线广播里的 id/ccUid/legacyUid 建别名表，统一规范化。 */
    var _k4Alias = {};   // legacy uid -> ccUid
    function _k4Canon(uid) {
        var k = String(uid || '');
        if (!k) return '';
        return String(_k4Alias[k] || k);
    }
    /* ★★★ dev328 修「明明都有扩展却显示无扩展 / K4 端不显示等级徽章」：
       根因【两套 ID 没对齐】：K4 协作者名单的 id 来自 Kitten4 面板 DOM
       （编程猫 uid，如 675076826），而服务器用户表 / 在线表 / ccUid 反查表
       全部按 ccUid（9 号段，如 9275204441）存。11-07 已把【在线状态】那条路
       修成一条记录登记多把别名键，但徽章 / 无扩展 / 菜单三 ID 三处漏了：
         · getBadge 拿编程猫 uid 去查 → background 反查表键是 ccUid → 查不到 → 徽章 0；
         · _extensionUserIds 键是 ccUid，拿编程猫 uid 去查 → 查不到 → 误标「无扩展」；
         · 菜单三 ID 只看 u.bcmId/pcUuid/ccUid 字段（DOM 抓的人没有这些字段）→ 全显示 —。
       修法：fetchAllUsers 时把 bcmMap 反查表（编程猫uid→ccUid）搬进 _k4Alias，
       并缓存整份用户表；所有键统一过 _k4Canon。 */
    var _k4UsersByAnyId = {};   // ccUid / 编程猫uid / pickcatUuid → 用户对象（同一份引用）
    function _k4UserById(id) { return _k4UsersByAnyId[_k4Canon(id)] || _k4UsersByAnyId[String(id || '')] || null; }
    /* ★ dev328：ccUid 判定与服务端同规则（9 开头 10 位数 或 cc_ 开头）。
       修「菜单里编程猫 ID 显示成 ccUid」——9 开头的 ccUid 不能当编程猫 uid 填进 bcm 行。 */
    function _k4CanonLooksCc(id) { var s = String(id || ''); return /^9\d{9}$/.test(s) || s.indexOf('cc_') === 0; }
    function _k4SeedAliasFromServer() {
        try {
            sendBg({ type: 'get_cc_aliases' }, function (d) {
                if (d && d.bcmMap && typeof d.bcmMap === 'object') {
                    Object.keys(d.bcmMap).forEach(function (bcm) {
                        var cc = String(d.bcmMap[bcm] || '');
                        if (bcm && cc && bcm !== cc) _k4Alias[bcm] = cc;
                    });
                }
            });
        } catch (e) {}
    }
    function _k4DmKey(uid) {
        var k0 = String(uid || '');
        if (!k0) return '';
        if (_dmSessions[k0]) return k0;
        var c = _k4Canon(k0);
        if (_dmSessions[c]) return c;
        try {
            var ks = Object.keys(_dmSessions);
            for (var i = 0; i < ks.length; i++) {
                if (_k4SamePerson(ks[i], k0)) return ks[i];
            }
        } catch (e) {}
        return c || k0;
    }
    function _k4SamePerson(a, b) {
        a = String(a || ''); b = String(b || '');
        if (!a || !b) return false;
        if (a === b) return true;
        if (_k4Canon(a) === _k4Canon(b)) return true;
        return !!(_k4MyIds()[a] && _k4MyIds()[b]);
    }

    /* ★ 2026-12-27 互动提示（K4 端重写，与社区端同一套 CCShared.emojiNoticeHtml）：
       · 只在「我的消息被别人回应」时显示；我互动别人的消息 / 自己给自己互动不显示
       · 昵称依次查：我自己 → 全量用户表 → 协作者名单 → 私聊会话 → 三张已渲染消息表，最后兜底「用户+后四位」 */
    function _k4UserName(uid) {
        var k = String(uid || '');
        if (!k) return '';
        try { if (_k4IsMe(k)) return String((_currentUser && _currentUser.nickname) || ''); } catch (e0) {}
        try {
            var u = _k4UserById(k);
            if (u && u.nickname) return String(u.nickname);
        } catch (e1) {}
        try {
            var cs = _collaborators || [];
            for (var i = 0; i < cs.length; i++) {
                var c = cs[i];
                if (!c || !c.nickname) continue;
                if (String(c.id) === k || _k4Canon(c.id) === _k4Canon(k) || _k4SamePerson(c.id, k)) return String(c.nickname);
            }
        } catch (e2) {}
        try {
            var lists = [_lastRenderedMessages, _lastRenderedDmMessages, _lastCommunityMsgs];
            for (var li = 0; li < lists.length; li++) {
                var arr = lists[li];
                if (!arr || !arr.length) continue;
                for (var j = arr.length - 1; j >= 0; j--) {
                    var m = arr[j];
                    if (m && m.senderName && (String(m.senderId) === k || _k4Canon(m.senderId) === _k4Canon(k))) return String(m.senderName);
                }
            }
        } catch (e3) {}
        try {
            var sess = _dmSessions && _dmSessions[_k4DmKey(k)];
            if (sess && sess.messages) {
                for (var si = sess.messages.length - 1; si >= 0; si--) {
                    var sm = sess.messages[si];
                    if (sm && sm.senderName && String(sm.senderId) === k && !_k4IsMe(sm.senderId)) return String(sm.senderName);
                }
            }
        } catch (e4) {}
        return '';
    }
    function _k4NoticeHtml(msg, mine, myUid) {
        try {
            if (!msg || !msg.reactions || !window.CCShared || typeof window.CCShared.emojiNoticeHtml !== 'function') return '';
            return window.CCShared.emojiNoticeHtml(msg, {
                myUid: String(myUid || ''),
                isMine: !!mine,
                nameOf: _k4UserName,
                isMe: function (uid) { try { return _k4IsMe(uid); } catch (e) { return false; } }
            });
        } catch (e) { return ''; }
    }
    function _k4HydrateEmoji(root) {
        try {
            if (root && window.CCShared && typeof window.CCShared.emojiHydrate === 'function') window.CCShared.emojiHydrate(root);
        } catch (e) {}
    }

    function _buildDmMessageEl(msg) {
        if (_k4LocalDeleted(msg)) return null;
        var myId = _currentUser.id;
        var mine = _k4IsMe(msg.senderId);
        if (msg.recalled) {
            var rd = document.createElement('div');
            rd.className = 'cm-msg-recalled';
            if (msg.id) rd.setAttribute('data-mid', msg.id);
            rd.innerHTML = '<span class="cm-recalled-text">' + (mine ? '你撤回了一条私信' : escHtml(msg.senderName || '对方') + ' 撤回了一条私信') + '</span>';
            return rd;
        }
        var wrap = document.createElement('div');
        wrap.className = 'cm-msg' + (mine ? ' cm-msg-mine' : '');
        if (msg.id) wrap.setAttribute('data-mid', msg.id);
        var sid = String(msg.senderId);
        var bi = _badgeCache[sid] || { level: 0 };
        var avHtml = msg.senderAvatar
            ? '<img class="cm-msg-avatar" src="'+_cmSafeImg(_ccAvatarUrl(msg.senderAvatar))+'" ' + _ccImgFallbackAttr('hide') + '><div class="cm-msg-avatar-fallback" style="display:none;">'+((msg.senderName||'?').charAt(0))+'</div>'
            : '<div class="cm-msg-avatar-fallback">'+((msg.senderName||'?').charAt(0))+'</div>';
        avHtml = _ccBubblePair(avHtml, msg.senderAvatarAlt);
        var tx = escHtml(msg.text || '');
        tx = tx.replace(/@(\S+)/g, '<span class="cm-mention-highlight">@$1</span>');
        var textHtml = (msg.quote ? _cmQuoteHtml(msg.quote) : '') + '<div class="cm-msg-text">'+tx+'</div>';
        // ★ 2026-09-24：私聊页之前**根本没渲染 block**（公共/项目两条路都渲染了，就私聊漏了）
        if (msg.block) { try { textHtml = window.CCShared.blockBubbleHtml(msg.block) + textHtml; } catch (e) {} }
        /* ★ 2026-12-26 转发消息：气泡内顶部一行淡色「转发 · 来自 XXX」（三端统一） */
        if (msg.forward && window.CCShared && window.CCShared.forwardHeadHtml) {
            textHtml = window.CCShared.forwardHeadHtml(msg.forward) + textHtml;
        }
        if (msg.image) textHtml += '<div class="cm-msg-image-wrap"><img src="'+_cmSafeImg(msg.image)+'" class="cm-msg-image k4-img" loading="lazy"></div>';
        if (msg.workCard) textHtml += _k4CardHtml(msg.workCard);
        var nameHtml = '<div class="cm-msg-name">'+escHtml(msg.senderName || '?')+( msg.senderProvider === 'pickcat' ? _k4PcBadgeHtml(msg) : ( _showBadge ? badgeHtml(bi.level) : ''))+(_ccSrcIconHtml ? _ccSrcIconHtml(msg.senderProvider) : '')+'</div>';
        var row = document.createElement('div'); row.className = 'cm-msg-row';
        row.innerHTML = avHtml + '<div class="cm-msg-bubble">'+nameHtml+textHtml+'</div>';
        wrap.appendChild(row);
        var foot = document.createElement('div'); foot.className = 'cm-msg-foot';
        var time = document.createElement('span'); time.className = 'cm-msg-time'; time.textContent = formatTime(msg.time); foot.appendChild(time);
        /* ★ dev329：底栏只留时间与已读——引用/撤回移入右键菜单 */
        if (mine && msg.id) {
            if (msg.to && (msg.readReceipt || msg.read)) {
                var rs = document.createElement('span'); rs.className = 'cm-read-status'; rs.textContent = '已读'; foot.appendChild(rs);
            } else if (msg.to) {
                var rs2 = document.createElement('span'); rs2.className = 'cm-read-status cm-read-unread'; rs2.textContent = '未读'; foot.appendChild(rs2);
            }
        }
        /* ★ 2026-12-26 修正：表情胶囊在**气泡正下方、时间上面**（气泡 → 表情 → 时间）。 */
        try {
            if (msg.reactions && window.CCShared && window.CCShared.reactionsHtml) {
                var _dmRxH = window.CCShared.reactionsHtml(msg, String(myId || ''));
                if (_dmRxH) wrap.insertAdjacentHTML('beforeend', _dmRxH);
            }
        } catch (eRxH) {}
        wrap.appendChild(foot);
        /* ★ 2026-12-27 首渲染互动提示（K4 私聊）：只给「我的消息被别人回应」加 */
        try {
            var _k4Dn = _k4NoticeHtml(msg, mine, String(myId || ''));
            if (_k4Dn) wrap.insertAdjacentHTML('beforeend', _k4Dn);
        } catch (eK4Dn) {}
        _k4HydrateEmoji(wrap);
        /* ★ dev329：右键 → 统一消息菜单 */
        try {
            if (msg.id) {
                wrap.addEventListener('contextmenu', function (e) {
                    window.CCShared.openMsgCtxMenu(e, msg, {
                        mine: mine,
                        canRecall: mine && (Date.now() - (msg.time || Date.now()) < 120000),
                        canReport: !mine,
                        onRecall: function (m) {
                            /* DM撤回 — 复用社区 recall_message 流程 */
                            if (_lastRenderedDmMessages.length) {
                                _lastRenderedDmMessages.forEach(function(mm){ if(String(mm.id)===String(m.id)) mm.recalled=true; });
                                renderDmMessages(_lastRenderedDmMessages);
                            }
                            sendBg({type:'recall_message', messageId: m.id}, function(d){
                                if(d&&d.success) showToast('已撤回'); else showToast('撤回失败');
                            });
                        },
                        onReport: function (m) { openK4ReportPanel(m.id); },
                        onQuote: function (m) { _cmSetQuote(_cmQuoteStore[String(m.id)] || { id: String(m.id), name: msg.senderName || '', text: String(m.origText || m.text || ''), image: !!m.image }); },
                        copyText: String(msg.origText || msg.text || ''),
                        onReaction: function (m, emoji) {
                            _k4SendReaction('dm', m.id, emoji, !!(m.reactions && m.reactions[emoji] && m.reactions[emoji].length));
                        },
                        onMultiSelect: function () { _k4EnterMultiMode('cm-dm-messages', 'dm'); },
                        canDelete: !!msg.id,
                        onDelete: function (m) { _k4LocalDelete([m], 'dm'); }
                    });
                });
            }
        } catch (eCtx) {}
        /* 表情胶囊点击 = toggle */
        try {
            var _k4RxRow = wrap.querySelector('.cm-rx-row');
            if (_k4RxRow) {
                _k4RxRow.addEventListener('click', function (ev) {
                    var b = ev.target && ev.target.closest ? ev.target.closest('.cm-rx') : null;
                    if (!b) return;
                    ev.preventDefault(); ev.stopPropagation();
                    var id = b.getAttribute('data-rx');
                    if (!id) return;
                    _k4SendReaction('dm', msg.id, id, b.classList.contains('cm-rx-mine'));
                });
            }
        } catch (eK4Rx) {}
        return wrap;
    }
    var _todoPollCount = 0; // 待办轮询计数器
    var _onlineStatus = {}; // userId -> { online: bool, status: 'creating'|'online', projectId: string }
    /* ★ dev235：CDN 对脚本请求返回 JS 挑战页 ⇒ 插件拉图失败。内嵌 data URI 免疫。 */
    var _badgeBase = '';
    var _badgeImgs = ['', '',
        'data:image/png;base64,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',
        'data:image/png;base64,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',
        'data:image/png;base64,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',
        'data:image/png;base64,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'];
    var _badgeNames = ['准创作者','积木小白','潜力新星','进阶高手','编程大佬','源码传说'];
    var _badgeStyle = 'display:inline-block;width:56px;height:13px;min-width:56px;flex-shrink:0;background-repeat:no-repeat;background-position:center;background-size:contain;vertical-align:middle;margin-left:3px;overflow:hidden;';

    // ★ 2026-09-13 浏览器端诊断日志（K4 侧）：条目统一发给 background 收集（单写者），面板里可查看/导出
    var _k4OnlineSig = '';
    var _k4SelfPending = null; // { status, until }：本机刚上报的状态占位（防滞后 WS 广播顶掉）
    function _ccLogK4(evt, d) {
        try { chrome.runtime.sendMessage({ type: 'cc_log', s: 'k4', e: evt, d: d == null ? '' : String(d), t: Date.now() }).catch(function(){}); } catch(e2) {}
    }
    // 统一的在线列表应用入口（WS 推送 / 5 秒校准 共用；带变化日志，UI 只重渲染一次）
    function _applyK4OnlineUsers(users, src) {
        var newStatus = {};
        if (users && users.length) {
            users.forEach(function(u) {
                /* ★★ 2026-11-07 修「两人创作中只显示一个、状态狂显交换」：
                   服务器按连接视角把 u.id 翻译成 legacy 或 ccUid，而协作者列表用的是另一个键
                   → _onlineStatus 查不到 → 状态点消失/错位。现在一条记录登记全部别名键。 */
                var _vals = { online: u.online, status: u.status, projectId: u.projectId || '' };
                /* ★ 2026-11-07：顺手维护 legacy→ccUid 别名（私聊键规范化用） */
                try {
                    var _cu = String(u.ccUid || (u.legacyUid ? '' : u.id) || '');
                    var _lu = String(u.legacyUid || '');
                    if (_lu && _cu && _lu !== _cu) _k4Alias[_lu] = _cu;
                } catch (e) {}
                var _keys = [String(u.id)];
                if (u.ccUid) _keys.push(String(u.ccUid));
                if (u.legacyUid) _keys.push(String(u.legacyUid));
                _keys.forEach(function (uid) {
                    if (uid && uid !== 'undefined' && uid !== 'null') newStatus[uid] = _vals;
                });
                var uid = String(u.id);
                if (u.level > 0 && !_badgeCache[uid]) {
                    var lv = u.level > 5 ? 5 : u.level;
                    _badgeCache[uid] = {
                        level: lv,
                        name: _badgeNames[lv] || '',
                        imageUrl: _badgeBase + _badgeImgs[lv]
                    };
                }
            });
        }
        // ★ 2026-09-13：本机刚上报的状态 6s 内占位（与 content.js 同逻辑）
        if (_k4SelfPending && _currentUser) {
            if (Date.now() > _k4SelfPending.until) { _k4SelfPending = null; }
            else {
                var _k4su = String(_currentUser.id);
                if (newStatus[_k4su]) {
                    if ((newStatus[_k4su].status || '') === _k4SelfPending.status) { _k4SelfPending = null; }
                    else { newStatus[_k4su] = { online: newStatus[_k4su].online, status: _k4SelfPending.status, projectId: newStatus[_k4su].projectId }; }
                }
            }
        }
        var _sig = Object.keys(newStatus).map(function(k) { return k + ':' + ((newStatus[k] && newStatus[k].status) || ''); }).join(',');
        if (_sig !== _k4OnlineSig) {
            _k4OnlineSig = _sig;
            _ccLogK4('render', 'n=' + Object.keys(newStatus).length + ' src=' + (src || '-') + ' [' + _sig.slice(0, 160) + ']');
        }
        _onlineStatus = newStatus;
        if (document.getElementById('k4-collab-list')) renderCollaborators();
    }

    // ★ 2026-09-13 状态诊断日志查看器（K4 端）：实时刷新（1.5s），可复制 / 导出 txt / 清空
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
        /* dev332：同 content.js —— 表面交给 chat.css [data-cc-pop="diag"]，内联不写深色 */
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

    /* dev332：K4 侧重载入口 —— cc-main-bridge.js 在 MAIN world，
       隔离世界这边用同一个 CustomEvent 通道开门，便于真实页面验证。 */
    try { window.__ccDiagPanel = openDiagPanel; } catch (e) {}
    try {
        document.addEventListener('__ccDiag:req', function (ev) {
            var a = ev && ev.detail && ev.detail.action;
            if (a === 'panel') { try { openDiagPanel(); } catch (e) {} }
        }, false);
    } catch (e) {}

    // ===== 等级显示设置 =====
    var _showBadge = true;
    try { chrome.storage.local.get(['cm_show_badge'], function(r) {
        if (r && r.cm_show_badge === false) { _showBadge = false; }
    }); } catch(e) {}

    // ===== 项目设置（由发起者设置） =====
    // ★ wr58 2026-10-15（用户要求）：允许协作者添加待办事项**默认开启**。
    var _settings = {
        allowCollaboratorTodos: true,
        autoShowNoticeBanner: true,
        noticeExpanded: false,
        noticeManuallyClosed: false
    };
    function _defaultSettings() {
        // ★ wr58：allowCollaboratorTodos 默认 true（新作品/拉不到设置时都是开的）
        return { projectId: _projectId, allowCollaboratorTodos: true, autoShowNoticeBanner: true, noticeExpanded: false, updatedAt: 0 };
    }

    function sendBg(msg, cb) {
        try { chrome.runtime.sendMessage(msg, function(r) { if (chrome.runtime.lastError) { if (cb) cb(null); return; } if (cb) cb(r); }); }
        catch(e) { if (cb) cb(null); }
    }
    // ★ 2026-10-01：level 0 / 无图不写 cache（对齐 content.js _applyBadgeLevel）——之前失败的 0
    //   也写进缓存，把 getBadge 的「 !_badgeCache[sid] 」补查通道封死 = 离线/查询失败用户的
    //   气泡徽章永久空白（协作者栏正常是因为在线用户走 WS 推送真值，掩盖了此 bug）
    function _setBadge(sid, l, cb) {
        if (l > 5) l = 5; if (l < 0) l = 0;
        var img = _badgeImgs[l] ? _badgeBase + _badgeImgs[l] : '';
        if (!l || !img) { if (cb) cb(null); return; }   // 无效等级不污染缓存，下次渲染还会补查
        var name = _badgeNames[l] || '';
        _badgeCache[sid] = { level: l, name: name, imageUrl: img };
        if (cb) cb(_badgeCache[sid]);
    }
    // SW 被杀通道关闭时，读 background 写入的持久缓存兜底
    function _badgeFromLocal(sid, cb) {
        try {
            chrome.storage.local.get('cm_badge_cache', function(r) {
                var cache = (r && r.cm_badge_cache) || {};
                var c = cache[sid];
                if (c && typeof c.level === 'number') _setBadge(sid, c.level, cb);
                else cb(null);
            });
        } catch(e) { cb(null); }
    }
    function getBadge(uid, cb, retryCount) {
        retryCount = retryCount || 0;
        var sid = String(uid);
        /* ★ dev328：名单给的可能是编程猫 uid → 归一到 ccUid 再查/存缓存
           （background 反查表和消息缓存键都是 ccUid）。两把键同步写，渲染哪把都能命中。 */
        var _cidCanon = _k4Canon(sid);
        if (_badgeCache[sid]) { cb(_badgeCache[sid]); return; }
        if (_cidCanon !== sid && _badgeCache[_cidCanon]) { _badgeCache[sid] = _badgeCache[_cidCanon]; cb(_badgeCache[sid]); return; }
        sendBg({ type: 'get_user_badge', userId: _cidCanon }, function(d) {
            // 通道关闭/无响应（d 为 null）：读本地缓存兜底 + 有限重试
            if (d == null) {
                _badgeFromLocal(_cidCanon, function(hit) {
                    if (hit && _cidCanon !== sid) _badgeCache[sid] = _badgeCache[_cidCanon] || hit;
                    if (hit) { /* 已用缓存渲染 */ }
                    if (retryCount < 2) setTimeout(function() { getBadge(uid, cb, retryCount + 1); }, 1200);
                    else if (!hit) cb(null);
                });
                return;
            }
            var l = (typeof d.level === 'number') ? d.level : 0;
            if (l > 5) l = 5;
            // 如果 level 为 0 且还有重试次数，1 秒后重试（处理接口间歇失败）
            if (l === 0 && retryCount < 2) {
                setTimeout(function() { getBadge(uid, cb, retryCount + 1); }, 1000);
                return;
            }
            _setBadge(_cidCanon, l, function (b) {
                if (b && _cidCanon !== sid) _badgeCache[sid] = b;   // 两把键同指一份
                if (cb) cb(b);
            });
        });
    }
    // ★ 2026-10-01：对齐协作者栏（cm-badge-icon）与 content.js 的渲染写法——background-image
    //   分离式 + 无图返回 ''（不再渲染 56px 空白占位块）；title 悬停显示等级名
    function badgeHtml(l) {
        if (l < 1 || l > 5) return '';
        var img = _badgeImgs[l];
        if (!img) return '';
        return '<span class="cm-badge-icon" title="'+escHtml(_badgeNames[l]||'')+'" style="'+_badgeStyle+'background-image:url(\''+_cmSafeImg(_badgeBase+img)+'\');"></span>';
    }

    // ★ 2026-09-13：面板打开 / 页面可见时每 5 秒主动校准一次在线列表（显示端自校准，最迟 5 秒内一致）
    setInterval(function() {
        try {
            if (_chatVisible || document.visibilityState === 'visible') sendBg({ type: 'request_online_sync' });
        } catch(e) {}
    }, 5000);

    // ===== 初始化 =====
    function init() {
        var hash = location.hash, path = location.pathname;
        var hm = hash.match(/^#(\d+)$/), pm = path.match(/^\/(\d+)$/);
        if (hm) _projectId = hm[1]; else if (pm) _projectId = pm[1];

        // 无论是否有项目ID，都获取用户信息并设置状态
        sendBg({ type: 'get_user_info' }, function(r) {
            _currentUser = { id: String(r.user.id), nickname: r.user.nickname||'用户'+r.user.id, avatar: r.user.avatar||'' };
            // ★ 2026-11-01 CC 层 v2：K4 端也切换到 ccUid（与服务器/社区/官网一致，isMine 判定统一）
            sendBg({ type: 'cc_me' }, function(cc) {
                if (cc && cc.success && cc.ccUid && String(cc.ccUid) !== String(_currentUser.id)) {
                    _currentUser.legacyId = _currentUser.id;
                    _currentUser.ccUid = String(cc.ccUid);
                    _currentUser.id = String(cc.ccUid);
                }
                /* ★ 2026-11-07：模块级记录双 ID，_currentUser 被重建也不丢失 */
                try {
                    window._k4CcState = window._k4CcState || {};
                    if (cc && cc.success && cc.ccUid) window._k4CcState.ccUid = String(cc.ccUid);
                    if (_currentUser && _currentUser.legacyId) window._k4CcState.legacy = String(_currentUser.legacyId);
                } catch (e) {}
                /* ★★★ 2026-11-12 id 切换到 ccUid 后重渲染，修正已上屏的气泡方向 */
                try { if (_lastRenderedMessages && _lastRenderedMessages.length && !_dmActiveUserId) renderMessages(_lastRenderedMessages); } catch (e) {}
                try { _updateNotifBadge(); } catch(e) {}
                // 加载私聊会话（社区/协作共用一份 chrome.storage cm_dm_sessions）
                _loadDMSessions(function(){ try { renderCollaborators(); } catch(e) {} try { updateToggleBadge(); } catch(e) {} });
                // 登录成功后启动消息中心轮询（审批结果 / 新申请等）
                startNotifPolling();
_k4CheckPunishment();
                // 自动同步本人招募帖的邀请码（与社区页 content.js 同逻辑：取实时码，与快照不一致才回写）
                refreshInviteCodesK4();
                // 拉起「实时码变化」轮询（作者手动换码时几秒内回写服务器）
                startK4InviteCodeWatch();
                // 设置状态为"创作中"（附带当前作品ID，用于判断是否在同一作品）
                sendBg({ type: 'set_status', status: 'creating', userId: _currentUser.id, nickname: _currentUser.nickname, avatar: _currentUser.avatar, projectId: _projectId || '' });
                _k4OptimisticSelfStatus('creating', _projectId || '');

            /* ★★★ 2026-11-08（用户明确规则）：空白作品 / 未开协作的作品（URL 没有 #ID）
               不需要协作面板 → 绝不注入 UI、绝不发带 null 的请求。
               旧代码这里只有一行注释、守卫实现不见了 → 才会出现「面板显示 null」。 */
            if (!_projectId) {
                try { console.log('[K4] 未识别到作品 ID（空白作品）→ 不注入协作面板'); } catch (e) {}
                return;
            }

            // 订阅WebSocket频道
            sendBg({ type: 'kitten4_ws_join', projectId: _projectId, userId: _currentUser.id, nickname: _currentUser.nickname, avatar: _currentUser.avatar }, function(r) {
            });
            sendBg({ type: 'get_work_info', projectId: _projectId }, function(r2) {
                if (r2 && r2.work && r2.work.user_info) {
                    _isAuthor = String(r2.work.user_info.id) === _currentUser.id;
                } else {
                }
                setTimeout(injectUI, 500);
                /* ★ 2026-12-11：原来这里调 applyCustomThemeK4（旧一套），
                   与 _k4ApplyCustomTheme（新一套）规则不同、却写同一元素
                   ⇒ K4 端背景不渲染 / 闪烁。旧一套已删除，统一走新一套。 */
                try { _k4ApplyCustomTheme(); } catch(eBg) {}
                // ★ 2026-09-12：API 判定不可靠（无 cookie 会 422），稍后用平台面板校正作者身份与按钮可见性
                setTimeout(function(){ try { _refreshAuthorState(); } catch(e) {} }, 1200);
                setTimeout(function(){ try { _refreshAuthorState(); } catch(e) {} }, 4000);
                setTimeout(function(){ try { _refreshAuthorState(); } catch(e) {} }, 9000);
            });
            });
        });
    }

    /**
     * 把面板摆到按钮旁边，自动避让视口边缘。
     *
     * @param {HTMLElement} panel 面板
     * @param {number} bx 按钮左上角 x
     * @param {number} by 按钮左上角 y
     */
    // ===== UI =====
    function injectUI() {
        try {
        if (document.getElementById('cm-chat-toggle')) return;
        var t = document.createElement('div'); t.id = 'cm-chat-toggle';
        t.innerHTML = '<span id="cm-online-count" style="display:none">0</span><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path></svg>'; t.title = '协作聊天';
        t.onclick = toggleChat; document.body.appendChild(t);

        /* ★ 2026-12-11：改用共享面板实现 window.CCPanel（cc-panel-shared.js）。
           原来 K4 自己有一套 _ccK4PlacePanel：默认放按钮左侧、底部对齐、
           gap=10 —— 和 content.js 的「左对齐 / 按钮上方 / gap=16」完全不同，
           所以同一操作在两端的表现永远对不上。
           现在定位、拖动、尺寸、背景全部走同一个函数，不再各写一份。 */
        try {
            var P = window.CCPanel;
            if (P) {
                P.applyPos(t, P.readPos());
                P.makeDraggable(t, function () {
                    /* 拖动中：面板开着就实时跟随 */
                    var _w = document.getElementById('cm-chat-window');
                    if (_w && P.isOpen(_w)) P.placeNearToggle(_w, t);
                }, function () {
                    var _w2 = document.getElementById('cm-chat-window');
                    if (_w2 && P.isOpen(_w2)) P.placeNearToggle(_w2, t);
                });
            } else if (window.__ccK4Layout) {
                /* 兜底：共享模块没加载时仍可用 */
                window.__ccK4Layout.applyPos(t);
                window.__ccK4Layout.makeDraggable(t);
            }
        } catch (eDrag) {}

        // 协作须知横幅（独立页面顶部）
        var _noticeBar = document.createElement('div');
        _noticeBar.id = 'k4-page-notice-bar';
        _noticeBar.style.cssText = 'display:none;padding:8px 12px;background:linear-gradient(135deg,rgba(var(--theme-accent-rgb),0.08),rgba(var(--theme-accent-rgb),0.04));border-left:3px solid var(--theme-accent);border-bottom:1px solid rgba(var(--theme-accent-rgb),0.12);font-size:12.8px;color:#555;position:relative;width:100%;box-sizing:border-box;z-index:99999;max-height:120px;overflow-y:auto;box-shadow:0 2px 8px rgba(0,0,0,0.08);';
        _noticeBar.innerHTML =
            '<div id="k4-page-notice-inner" style="display:flex;align-items:flex-start;gap:6px;max-width:1200px;margin:0 auto;">' +
                '<span id="k4-page-notice-icon" style="color:var(--theme-accent);flex-shrink:0;margin-top:1px;"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="16" y1="13" x2="8" y2="13"></line><line x1="16" y1="17" x2="8" y2="17"></line></svg></span>' +
                '<span id="k4-page-notice-content" style="flex:1;line-height:1.4;word-break:break-all;" class="k4-notice-collapsed"></span>' +
                '<span id="k4-page-notice-actions" style="display:flex;flex-shrink:0;gap:4px;align-items:center;margin-top:1px;">' +
                    '<span id="k4-page-notice-expand" style="cursor:pointer;color:var(--theme-accent);font-size:11.2px;font-weight:500;padding:2px 6px;border-radius:4px;background:rgba(var(--theme-accent-rgb),0.1);white-space:nowrap;">查看详情</span>' +
                    '<span id="k4-page-notice-edit" style="cursor:pointer;color:var(--theme-accent);font-size:11.2px;font-weight:500;display:none;padding:2px 6px;border-radius:4px;background:rgba(var(--theme-accent-rgb),0.1);white-space:nowrap;">编辑</span>' +
                    '<span id="k4-page-notice-close" style="cursor:pointer;color:#888;font-size:12.8px;padding:2px 4px;display:none;">✕</span>' +
                '</span>' +
            '</div>';
        document.body.insertBefore(_noticeBar, document.body.firstChild);

        try { window._ccK4ProjectId = _projectId; } catch(e) {}
        _chatContainer = document.createElement('div'); _chatContainer.id = 'cm-chat-window'; _chatContainer.className = 'k4-chat';
        /* 尺寸可调：右下角握把 + 持久化 */
        try {
            if (window.__ccK4Layout) {
                _chatContainer.style.position = 'fixed';
                window.__ccK4Layout.applySize(_chatContainer);
            }
        } catch (eSz) {}
        _chatContainer.innerHTML =
            '<div id="cm-chat-header"><span id="k4-title">CodeChat <span style="font-size:9.6px;opacity:0.4;">'+_projectId+'</span></span>' +
            '<span id="k4-log-entry" title="协作操作日志" style="cursor:pointer;padding:0 6px;margin-left:2px;flex-shrink:0;opacity:0.4;color:#cfd2dc;display:inline-flex;align-items:center;"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="8" y1="6" x2="21" y2="6"></line><line x1="8" y1="12" x2="21" y2="12"></line><line x1="8" y1="18" x2="21" y2="18"></line><line x1="3" y1="6" x2="3.01" y2="6"></line><line x1="3" y1="12" x2="3.01" y2="12"></line><line x1="3" y1="18" x2="3.01" y2="18"></line></svg></span><div id="cm-chat-header-actions"><span id="k4-notice-entry" title="协作须知" style="cursor:pointer;padding:0 6px;opacity:0.4;display:none;color:#cfd2dc;vertical-align:middle;"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="16" x2="12" y2="12"></line><line x1="12" y1="8" x2="12.01" y2="8"></line></svg></span><span id="k4-settings" title="发起者设置" style="cursor:pointer;padding:0 6px;opacity:0.4;display:none;color:#cfd2dc;"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"></circle><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33h.08A1.65 1.65 0 0 0 9 4.6V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v1.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"></path></svg></span><span id="k4-clear-chat" title="清空聊天" style="cursor:pointer;padding:0 6px;opacity:0.4;display:none;color:#cfd2dc;"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg></span><span id="k4-reports-btn" title="我的举报" style="cursor:pointer;padding:0 6px;opacity:0.4;display:none;font-size:12px;color:#cfd2dc;vertical-align:middle;"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg></span><span id="cm-notif-bell" title="消息中心" style="display:none;position:relative;cursor:pointer;margin-right:10px;vertical-align:middle;line-height:1;"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="color:#cfd2dc;vertical-align:middle;"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"></path><path d="M13.73 21a2 2 0 0 1-3.46 0"></path></svg><span id="cm-notif-badge" style="display:none;position:absolute;top:-7px;right:-9px;min-width:15px;height:15px;border-radius:8px;background:#e74c3c;color:#fff;font-size:8.8px;line-height:15px;text-align:center;padding:0 3px;box-sizing:border-box;font-weight:700;">0</span></span><span id="cm-chat-close" title="关闭">✕</span></div></div>' +
            '<div id="k4-notice-bar" style="display:none;padding:8px 12px;background:linear-gradient(135deg,rgba(var(--theme-accent-rgb),0.08),rgba(var(--theme-accent-rgb),0.04));border-left:3px solid var(--theme-accent);border-bottom:1px solid rgba(var(--theme-accent-rgb),0.12);flex-shrink:0;font-size:12.8px;color:#555;position:relative;">' +
                '<div id="k4-notice-inner" style="display:flex;align-items:flex-start;gap:6px;">' +
                    '<span id="k4-notice-icon" style="color:var(--theme-accent);flex-shrink:0;margin-top:1px;"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="16" y1="13" x2="8" y2="13"></line><line x1="16" y1="17" x2="8" y2="17"></line></svg></span>' +
                    '<span id="k4-notice-content" style="flex:1;line-height:1.4;word-break:break-all;" class="k4-notice-collapsed"></span>' +
                    '<span id="k4-notice-actions" style="display:flex;flex-shrink:0;gap:4px;align-items:center;margin-top:1px;">' +
                        '<span id="k4-notice-expand" style="cursor:pointer;color:var(--theme-accent);font-size:11.2px;font-weight:500;padding:2px 6px;border-radius:4px;background:rgba(var(--theme-accent-rgb),0.1);white-space:nowrap;">查看详情</span>' +
                        '<span id="k4-notice-edit" style="cursor:pointer;color:var(--theme-accent);font-size:11.2px;font-weight:500;display:none;padding:2px 6px;border-radius:4px;background:rgba(var(--theme-accent-rgb),0.1);white-space:nowrap;">编辑</span>' +
                    '</span>' +
                '</div>' +
            '</div>' +
            '<div id="k4-tab-bar">' +
                '<span class="k4-tab k4-tab-active" data-tab="chat" style="flex:1;padding:7px 4px;text-align:center;font-size:12px;cursor:pointer;border-bottom:2px solid var(--theme-accent);color:var(--theme-accent);font-weight:500;">协作</span>' +
                '<span class="k4-tab" data-tab="community" style="flex:1;padding:7px 4px;text-align:center;font-size:12px;cursor:pointer;border-bottom:2px solid transparent;color:#888;">社区</span>' +
                '<span class="k4-tab" data-tab="todo" style="flex:1;padding:7px 4px;text-align:center;font-size:12px;cursor:pointer;border-bottom:2px solid transparent;color:#888;">待办</span>' +
                '<span class="k4-tab" data-tab="myb" style="flex:1;padding:7px 4px;text-align:center;font-size:12px;cursor:pointer;border-bottom:2px solid transparent;color:#888;">积木</span>' +
            '</div>' +
            '<div id="k4-dm-header" style="display:none;padding:6px 12px;background:var(--theme-header-bg);color:#fff;flex-shrink:0;align-items:center;gap:8px;font-size:13.6px;">' +
                '<span id="k4-dm-back" style="cursor:pointer;padding:4px 8px;border-radius:6px;background:rgba(255,255,255,0.15);font-size:12.8px;">← 返回</span>' +
                '<img id="k4-dm-avatar" style="width:26px;height:26px;border-radius:50%;object-fit:cover;display:none;"><span id="k4-dm-name" style="flex:1;">私聊</span>' +
                '<span id="k4-dm-tools" style="display:flex;gap:6px;align-items:center;flex-shrink:0;">' +
                    '<span id="k4-dm-pin" title="置顶会话" style="cursor:pointer;width:22px;height:22px;border-radius:6px;background:rgba(255,255,255,0.15);display:inline-flex;align-items:center;justify-content:center;">' +
                        '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 17v5"></path><path d="M9 3h6l-1 7 3 3H7l3-3z"></path></svg></span>' +
                    '<span id="k4-dm-mute" title="免打扰（不再弹通知）" style="cursor:pointer;width:22px;height:22px;border-radius:6px;background:rgba(255,255,255,0.15);display:inline-flex;align-items:center;justify-content:center;">' +
                        '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"></path><path d="M13.7 21a2 2 0 0 1-3.4 0"></path><line x1="3" y1="3" x2="21" y2="21"></line></svg></span>' +
                '</span></div>' +
            '<div id="k4-collab-list" style="padding:6px 10px;background:rgba(240,242,245,0.85);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);border-bottom:1px solid rgba(232,234,237,0.5);flex-shrink:0;max-height:100px;overflow-y:auto;display:flex;flex-wrap:wrap;gap:4px;align-content:flex-start;"></div>' +
            '<div id="cm-chat-messages" style="flex:1;overflow-y:auto;padding:10px 12px;"><div class="cm-welcome">协作聊天启动成功<br>发送消息即表示加入协作讨论</div></div>' +
            '<div id="cm-dm-messages" style="display:none;flex:1;overflow-y:auto;padding:10px 12px;"></div>' +
            '<div id="k4-todo-panel" style="display:none;flex:1;overflow-y:auto;padding:10px 12px;flex-direction:column;">' +
                '<div id="k4-todo-progress" style="margin-bottom:10px;"></div>' +
                '<div id="k4-todo-create" style="display:none;margin-bottom:10px;background:#fff;padding:8px 10px;border-radius:8px;box-shadow:0 1px 3px rgba(0,0,0,0.06);">' +
                    '<div style="display:flex;gap:6px;margin-bottom:6px;flex-wrap:wrap;">' +
                        '<span id="k4-todo-cat" style="font-size:12px;cursor:pointer;padding:3px 10px;border-radius:12px;background:rgba(var(--theme-accent-rgb),0.12);color:var(--theme-accent);border:1px solid rgba(var(--theme-accent-rgb),0.25);">分类</span>' +
                        '<span id="k4-todo-assign" style="font-size:12px;cursor:pointer;padding:3px 10px;border-radius:12px;background:#f0f0f0;color:#888;border:1px solid #ddd;">指派人</span>' +
                        '<span id="k4-todo-cat-clear" style="display:none;font-size:10.4px;cursor:pointer;padding:3px 8px;border-radius:8px;background:#ffe0e0;color:#e74c3c;">✕ 清除</span>' +
                    '</div>' +
                    '<input id="k4-todo-input" placeholder="输入待办内容，按Enter创建..." maxlength="200" style="flex:1;width:100%;box-sizing:border-box;padding:6px 8px;border:1px solid #e0e0e0;border-radius:6px;font-size:12.8px;outline:none;">' +
                '</div>' +
                '<div id="k4-todo-list" style="flex:1;overflow-y:auto;"></div>' +
            '</div>' +
            '<div id="k4-myb-panel" style="display:none;flex:1;overflow-y:auto;padding:0;" class="myb-panel-host"></div>' +
            '<div id="cm-community-messages" style="display:none;flex:1;overflow-y:auto;padding:10px 12px;"></div>' +
            '<div id="cm-chat-input-area"><div id="cm-quote-bar"><span class="cm-quote-bar-title">引用</span><span id="cm-quote-bar-text"></span><span id="cm-quote-bar-cancel" title="取消引用">&times;</span></div><div id="cm-chat-input-wrap">' +
                /* ★ 2026-12-26 用户要求：K4 输入区四个并列按钮（搜索 / @ / 图片 / 积木）
                   合并成一个「+」按钮，点开是上拉抽屉 —— 与社区端 content.js 完全同构，
                   复用 chat.css 里已有的 cm-plus-* 规则，绝不另写一套（两套必然漂移）。
                   K4 端抽屉四项：图片 / 文件 / 积木 / 全站搜索。
                   ★ 刻意不含「提某人」：用户 12-26 明确说过 K4 端不要这项。 */
                '<button id="cm-plus-btn" type="button" title="更多功能" aria-haspopup="true" aria-expanded="false"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg></button>' +
                '<textarea id="cm-chat-input" rows="1" placeholder="按Enter发送消息（最长2000字）" title="Enter 发送，Shift+Enter 换行（最长 2000 字）" maxlength="2000"></textarea>' +
                '<input type="file" id="cm-image-input" accept="image/*" style="display:none;">' +
                '<input type="file" id="cm-file-input" style="display:none;">' +
                '</div>' +
                '<div id="cm-plus-drawer" class="cm-plus-drawer">' +
                ' <div class="cm-plus-grid">' +
                '  <button type="button" class="cm-plus-item" data-plus="image"><span class="cm-plus-ic" aria-hidden="true"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"></rect><circle cx="8.5" cy="8.5" r="1.5"></circle><polyline points="21 15 16 10 5 21"></polyline></svg></span><span class="cm-plus-label">图片</span></button>' +
                '  <button type="button" class="cm-plus-item" data-plus="file"><span class="cm-plus-ic" aria-hidden="true"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline></svg></span><span class="cm-plus-label">文件</span></button>' +
                '  <button type="button" class="cm-plus-item" data-plus="myblocks"><span class="cm-plus-ic" aria-hidden="true"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 9.5V6.5A3 3 0 0 1 6.5 3.5h11a3 3 0 0 1 3 3v3z"></path><path d="M3.5 12.5h5v2h7v-2h5v5A3 3 0 0 1 17.5 20.5h-11a3 3 0 0 1-3-3z"></path></svg></span><span class="cm-plus-label">积木</span></button>' +
                '  <button type="button" class="cm-plus-item" data-plus="search"><span class="cm-plus-ic" aria-hidden="true"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><circle cx="11" cy="11" r="7"></circle><line x1="16.5" y1="16.5" x2="21" y2="21"></line></svg></span><span class="cm-plus-label">全站搜索</span></button>' +
                ' </div>' +
                '</div>' +
                '<div id="cm-mention-panel">' +
                ' <div id="cm-mention-search-wrap"><input id="cm-mention-search" placeholder="搜索协作者..."></div>' +
                ' <div id="cm-mention-recent" style="display:none;"></div>' +
                ' <div id="cm-mention-list"></div>' +
                '</div></div>' +
            '<div id="k4-search-overlay" style="display:none;position:absolute;inset:0;background:rgba(255,255,255,0.99);z-index:120;flex-direction:column;">' +
                '<div style="padding:10px 12px;background:var(--theme-header-bg);color:#fff;display:flex;gap:8px;align-items:center;flex-shrink:0;">' +
                    '<input id="k4-search-input" placeholder="搜索协作 / 私聊 / 社区消息" maxlength="60" style="flex:1;min-width:0;padding:6px 10px;border-radius:999px;border:none;font-size:12.8px;outline:none;">' +
                    '<span id="k4-search-close" style="cursor:pointer;font-size:17.6px;">✕</span>' +
                '</div>' +
                '<div id="k4-search-results" style="flex:1;overflow-y:auto;padding:6px 10px 12px;"></div>' +
            '</div>' +
            '<div id="k4-log-modal" style="display:none;position:absolute;inset:0;background:rgba(255,255,255,0.98);z-index:110;flex-direction:column;">' +
                '<div style="padding:10px 12px;background:var(--theme-header-bg);color:#fff;display:flex;justify-content:space-between;align-items:center;flex-shrink:0;">' +
                    '<span style="font-weight:600;">协作操作日志</span>' +
                    '<span id="k4-log-modal-close" style="cursor:pointer;font-size:17.6px;">✕</span>' +
                '</div>' +
                '<div id="k4-log-modal-body" style="flex:1;overflow-y:auto;padding:12px 14px;font-size:12.8px;color:#444;"></div>' +
            '</div>' +
            '<div id="k4-notice-modal" style="display:none;position:absolute;inset:0;background:rgba(255,255,255,0.98);z-index:100;flex-direction:column;">' +
                '<div style="padding:10px 12px;background:var(--theme-header-bg);color:#fff;display:flex;justify-content:space-between;align-items:center;flex-shrink:0;">' +
                    '<span style="font-weight:600;">协作须知</span>' +
                    '<span id="k4-notice-modal-close" style="cursor:pointer;font-size:17.6px;">✕</span>' +
                '</div>' +
                '<div id="k4-notice-modal-body" style="flex:1;overflow-y:auto;padding:14px;font-size:13.6px;line-height:1.6;color:#444;white-space:pre-wrap;word-break:break-all;"></div>' +
                '<div style="padding:10px 12px;border-top:1px solid #eee;flex-shrink:0;text-align:right;">' +
                    '<span id="k4-notice-modal-copy" style="cursor:pointer;font-size:12px;color:var(--theme-accent);padding:4px 10px;border-radius:4px;background:rgba(var(--theme-accent-rgb),0.1);">复制全文</span>' +
                '</div>' +
            '</div>' +
            '<div id="k4-settings-modal" style="display:none;position:absolute;inset:0;background:rgba(255,255,255,0.98);z-index:101;flex-direction:column;">' +
                '<div style="padding:10px 12px;background:var(--theme-header-bg);color:#fff;display:flex;justify-content:space-between;align-items:center;flex-shrink:0;">' +
                    '<span style="font-weight:600;display:inline-flex;align-items:center;gap:6px;"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"></circle><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.6a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"></path></svg>发起者设置</span>' +
                    '<span id="k4-settings-modal-close" style="cursor:pointer;font-size:17.6px;">✕</span>' +
                '</div>' +
                '<div id="k4-settings-modal-body" style="flex:1;overflow-y:auto;padding:14px;font-size:13.6px;color:#444;"></div>' +
            '</div>';
        _chatContainer.style.display = 'none'; document.body.appendChild(_chatContainer);
        /* 面板已进 DOM，此时才能挂握把（需要计算尺寸） */
        try {
            if (window.__ccK4Layout) window.__ccK4Layout.makeResizable(_chatContainer);
        } catch (eRes) {}
        // 消息中心面板（挂在 body，避免被聊天窗口 overflow 裁剪）
        if (!document.getElementById('cm-notif-panel')) {
            var _np = document.createElement('div');
            _np.id = 'cm-notif-panel';
            _np.style.cssText = 'display:none;position:fixed;width:300px;max-height:60vh;overflow-y:auto;background:rgba(255,255,255,0.96);border:1px solid rgba(15,23,42,0.10);border-radius:12px;box-shadow:0 12px 36px rgba(15,23,42,0.18);z-index:1000000;padding:8px;';
            document.body.appendChild(_np);
        }
        document.getElementById('cm-chat-close').onclick = function() {
            // ★ 2026-10-15（wr56）：清掉在飞的关闭定时器，避免它 500ms 后迟到
            //   detach 液态玻璃 / 重设 display，与 toggle 路径互相打架
            if (_chatCloseTimer) { clearTimeout(_chatCloseTimer); _chatCloseTimer = 0; }
            _chatVisible = false; _chatContainer.style.display = 'none'; closeDM();
            try { if (window.__k4CoachHide) window.__k4CoachHide(); } catch (e) {}
            // ★ 2026-09-20：关面板不算离开（页面还开着）。离开只由「关掉这个作品的 K4 标签页」触发，
            //   由 background 监听 chrome.tabs.onRemoved 统一处理。
        };
        var _k4rbtn = document.getElementById('k4-reports-btn');
        if (_k4rbtn) {
            _k4rbtn.onclick = function(e) {
                e.stopPropagation();
                _openK4MyReports();
            };
        }
        // === 消息中心铃铛（kitten4）===
        var _bell = document.getElementById('cm-notif-bell');
        var _panel = document.getElementById('cm-notif-panel');
        function _positionNotifPanelK4() {
            if (!_panel || !_bell) return;
            var rect = _bell.getBoundingClientRect();
            _panel.style.position = 'fixed';
            _panel.style.top = (rect.bottom + 6) + 'px';
            _panel.style.right = (window.innerWidth - rect.right) + 'px';
            _panel.style.left = 'auto'; _panel.style.bottom = 'auto';
        }
        if (_bell) {
            _bell.onclick = function(e) {
                e.stopPropagation();
                if (!_panel) return;
                if (_panel.style.display === 'block') { _panel.style.display = 'none'; return; }
                _positionNotifPanelK4();
                // ★ 2026-09-12：先显示再拉取。原来先 poll 后 display，若响应比赋值快（本地缓存/快网），
                // 渲染那一步会因为“面板还看不见”被跳过 → 面板永远空白（用户：消息中心看不到）。
                _panel.style.display = 'block';
                if (window._k4CachedNotifications && window._k4CachedNotifications.length) _renderNotifPanelK4(window._k4CachedNotifications);
                pollNotificationsK4(true);
                _notifUnread = 0; _updateNotifBadge();
            };
        }
        document.addEventListener('click', function(e) {
            if (_panel && _panel.style.display === 'block') {
                if (!_panel.contains(e.target) && e.target !== _bell && !_bell.contains(e.target)) _panel.style.display = 'none';
            }
        });
        // 清空聊天（仅发起者）
        document.getElementById('k4-clear-chat').onclick = function() {
            if (!_isAuthor) { showToast('只有发起者可以清空协作聊天'); return; }
            if (!confirm('确定清空所有协作聊天记录？私信不受影响。')) return;
            sendBg({type:'kitten4_clear_messages', projectId:_projectId, authorId:_currentUser.id, authorName:(_currentUser && _currentUser.nickname) || ''}, function(d){
                if(d&&d.success) showToast('已清空');
                else showToast('清空失败');
            });
        };
        // 设置按钮（仅发起者）
        var settingsBtn = document.getElementById('k4-settings');
        if (settingsBtn) {
            settingsBtn.style.display = _isAuthor ? '' : 'none';
            settingsBtn.onclick = openSettingsModal;
        }

        // 协作须知入口按钮
        var noticeEntry = document.getElementById('k4-notice-entry');
        if (noticeEntry) {
            noticeEntry.onclick = function() {
                openNoticeModal(_settings._lastNoticeContent || '暂无协作须知');
            };
        }

        // 须知模态框
        var nmClose = document.getElementById('k4-notice-modal-close');
        if (nmClose) nmClose.onclick = closeNoticeModal;
        var nmCopy = document.getElementById('k4-notice-modal-copy');
        if (nmCopy) {
            nmCopy.onclick = function() {
                var body = document.getElementById('k4-notice-modal-body');
                if (body && body.textContent) {
                    try {
                        navigator.clipboard.writeText(body.textContent).then(function() { showToast('已复制'); });
                    } catch(e) { showToast('复制失败'); }
                }
            };
        }

        // 设置模态框
        var smClose = document.getElementById('k4-settings-modal-close');
        if (smClose) smClose.onclick = closeSettingsModal;

        var inp = document.getElementById('cm-chat-input');
        document.getElementById('k4-dm-back').onclick = closeDM;
        // ★ 2026-09-21：输入框随内容自动长高（空着 1 行，最多 6 行）——长消息好改
        // ★ 2026-09-21：输入框随内容自动长高（空着 1 行，最多 6 行）。
        //   坑：Chrome 算 scrollHeight 会把换行的占位文字也算进去 → 不特判空值默认就是两行。
        var _k4GrowInput = function() {
            try {
                var el = document.getElementById('cm-chat-input');
                if (!el || el.tagName !== 'TEXTAREA') return;
                if (!el.value) { el.style.height = ''; el.style.overflowY = 'hidden'; return; }
                el.style.height = 'auto';
                el.style.height = Math.min(el.scrollHeight, 132) + 'px';
                el.style.overflowY = (el.scrollHeight > 132) ? 'auto' : 'hidden';
            } catch(e) {}
        };
        window._k4GrowInput = _k4GrowInput;
        if (inp) { inp.addEventListener('input', _k4GrowInput); inp.addEventListener('focus', _k4GrowInput); }
        _k4GrowInput();
        /* ══════════════════════════════════════════════════════════════
           ★ 2026-12-26「+」抽屉（与社区端 content.js 的 _cmTogglePlus 同构）
           状态用 data-open 判定，不用 display —— 收起动画播放期间 display
           仍是 block（等动画跑完才置 none），用 display 会把「收起中再点一次」
           误判成「已打开」而再关一次，结果是快速双击永远打不开。
           ══════════════════════════════════════════════════════════════ */
        var _K4_PLUS_MS = 260;      /* 展开动画时长，与 chat.css 的 cmPlusDrawerIn 对齐 */
        var _K4_PLUS_OUT_MS = 180;  /* 收起动画更快，避免拖沓 */
        var _k4PlusHideTimer = null; /* 收起动画结束才 display:none；必须可取消，
                                        否则「快速收起又打开」时旧定时器会把刚展开的抽屉关掉 */
        function _k4PlusEls() {
            return {
                drawer: document.getElementById('cm-plus-drawer'),
                btn: document.getElementById('cm-plus-btn')
            };
        }
        function _k4ClosePlus() {
            var e = _k4PlusEls();
            var drawer = e.drawer, btn = e.btn;
            if (!drawer) return;
            if (drawer.style.display === 'none' || !drawer.style.display) {
                if (btn) btn.setAttribute('aria-expanded', 'false');
                return;
            }
            drawer.removeAttribute('data-open');
            drawer.setAttribute('data-closing', '1');
            if (btn) btn.setAttribute('aria-expanded', 'false');
            if (_k4PlusHideTimer) clearTimeout(_k4PlusHideTimer);
            _k4PlusHideTimer = setTimeout(function() {
                _k4PlusHideTimer = null;
                /* 期间若已被重新打开（data-open 回来了），就不要隐藏 */
                if (drawer.hasAttribute('data-open')) { drawer.removeAttribute('data-closing'); return; }
                drawer.style.display = 'none';
                drawer.removeAttribute('data-closing');
            }, _K4_PLUS_OUT_MS);
            /* 面板收起后消息区可用高度变大，把视图拉回底部，别留空白 */
            try {
                var pane = _k4ActiveMsgPane();
                if (pane) setTimeout(function() { pane.scrollTop = pane.scrollHeight; }, _K4_PLUS_OUT_MS);
            } catch (eS) {}
        }
        function _k4TogglePlus() {
            var e = _k4PlusEls();
            var drawer = e.drawer, btn = e.btn;
            if (!drawer) return;
            var open = drawer.hasAttribute('data-open');
            if (open) { _k4ClosePlus(); return; }
            /* 收起动画还没跑完就重新点开：先撤掉 closing，别让两个动画打架 */
            if (_k4PlusHideTimer) { clearTimeout(_k4PlusHideTimer); _k4PlusHideTimer = null; }
            drawer.removeAttribute('data-closing');
            drawer.style.display = 'block';
            drawer.setAttribute('data-open', '1');
            if (btn) btn.setAttribute('aria-expanded', 'true');
            /* 展开会压缩消息区，等动画跑完再滚到底，否则 max-height 还在动，滚到的不是最终位置 */
            try {
                var pane = _k4ActiveMsgPane();
                if (pane) setTimeout(function() { pane.scrollTop = pane.scrollHeight; }, _K4_PLUS_MS);
            } catch (eS2) {}
        }
        window._k4TogglePlus = _k4TogglePlus;
        window._k4ClosePlus = _k4ClosePlus;
        /* 当前可见的消息容器（协作 / 私聊 / 社区三个 pane 轮换），滚底要用对的那一个 */
        function _k4ActiveMsgPane() {
            var ids = ['cm-chat-messages', 'cm-dm-messages', 'cm-community-messages'];
            for (var i = 0; i < ids.length; i++) {
                var el = document.getElementById(ids[i]);
                if (!el) continue;
                var cs = getComputedStyle(el);
                if (cs.display !== 'none' && el.offsetParent !== null) return el;
            }
            return document.getElementById('cm-chat-messages');
        }
        // ★ 2026-09-19：私聊置顶 / 免打扰 + 搜索 / 日志入口
        (function initK4Extras() {
            var sClose = document.getElementById('k4-search-close');
            if (sClose) sClose.onclick = _k4CloseSearch;
            var sInp = document.getElementById('k4-search-input');
            if (sInp) sInp.onkeydown = function(e) {
                if (e.key === 'Enter') { e.preventDefault(); _k4RunSearch(); }
                if (e.key === 'Escape') { _k4CloseSearch(); }
            };
            var sBox = document.getElementById('k4-search-results');
            if (sBox) sBox.onclick = function(e) {
                var it = e.target.closest ? e.target.closest('.k4-search-item') : null;
                if (!it) return;
                var idx = parseInt(it.getAttribute('data-i'), 10);
                _k4OpenSearchResult((window._k4SearchResults || [])[idx]);
            };
            var logBtn = document.getElementById('k4-log-entry');
            if (logBtn) logBtn.onclick = _k4OpenLog;
            try { _k4InitCustomBg(); } catch(e) {}   // ★ 自定义背景：面板起来就应用一次
            try { _k4WatchPanes(['cm-chat-messages', 'cm-dm-messages', 'k4-todo-panel', 'cm-community-messages']); } catch(e) {}
            try { _k4InstallSaveWatcher(); } catch(e) {}   // ★ 保存作品 → 协作日志
            var logClose = document.getElementById('k4-log-modal-close');
            if (logClose) logClose.onclick = function() { var m = document.getElementById('k4-log-modal'); if (m) m.style.display = 'none'; };
            var pinEl = document.getElementById('k4-dm-pin');
            if (pinEl) pinEl.onclick = function() {
                if (!_dmActiveUserId) return;
                var on = _dmTogglePref(_dmActiveUserId, 'pin');
                pinEl.style.background = on ? 'rgba(255,255,255,0.45)' : 'rgba(255,255,255,0.15)';
                showToast(on ? '已置顶该私聊' : '已取消置顶');
                try { renderCollaborators(); } catch(e) {}
            };
            var muteEl = document.getElementById('k4-dm-mute');
            if (muteEl) muteEl.onclick = function() {
                if (!_dmActiveUserId) return;
                var on = _dmTogglePref(_dmActiveUserId, 'mute');
                muteEl.style.background = on ? 'rgba(255,255,255,0.45)' : 'rgba(255,255,255,0.15)';
                showToast(on ? '已免打扰（不再弹通知）' : '已取消免打扰');
            };
            // 草稿：输入即存 + 每 10 秒自动存
            var inp2 = document.getElementById('cm-chat-input');
            if (inp2 && !inp2._draftBound) {
                inp2._draftBound = true;
                var _dt = null;
                inp2.addEventListener('input', function() {
                    try { window._k4GrowInput && window._k4GrowInput(); } catch(e) {}
                    if (_dt) clearTimeout(_dt);
                    _dt = setTimeout(function() { _k4SaveDraft(_k4DraftKey(), inp2.value); }, 600);
                });
                setInterval(function() { _k4FlushDraft(); }, 10000);
                _k4LoadDrafts(function() { _k4RestoreDraft(); });
            }
            _k4LoadDmPrefs(function() { _k4SyncDmToolState(); });
        })();
        // 标签切换
        document.querySelectorAll('.k4-tab').forEach(function(tab){
            tab.onclick = function(){ switchTab(tab.getAttribute('data-tab')); };
        });
        // 待办输入
        inp.onkeydown = function(e) {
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
            if (e.key==='Enter'&&!e.shiftKey) {
                /* ★ 2026-12-26 抽屉展开时按 Enter 绝不能发消息（社区端同款 bug 一起修）。
                   判定用 data-open（与 _k4TogglePlus 同一权威状态），不用 display ——
                   收起动画期间 display 仍是 block，会误判成打开。 */
                var _pEl = document.getElementById('cm-plus-drawer');
                if (_pEl && _pEl.hasAttribute('data-open')) { e.preventDefault(); return; }
                e.preventDefault();
                if (_mentionOpen) { _selectMention(); return; }
                if(_activeTab==='todo'){ createTodo(); return; }
                if(_activeTab==='community'){ sendCommunityMessage(); return; }
                if(_dmActiveUserId) sendDmMessage(); else sendMessage();
            }
        };
        inp.oninput = function() { _checkMention(); };
        // @ 按钮已并入「+」抽屉；K4 端抽屉刻意不含「提某人」（用户 12-26 明确要求），
        // 但输入框里手打 @ 仍会弹协作者面板（_checkMention），这条能力保留。

        // 图片：选图 / 粘贴 → 上传 → send_chat / send_dm 带 image
        // ★ 2026-12-26 原 #cm-image-btn 已并入「+」抽屉，改成抽屉项；
        //   变量名保留 k4ImageBtn 语义（现在指向抽屉项），上传中变灰仍走它。
        var k4ImageBtn = document.querySelector('#cm-plus-drawer .cm-plus-item[data-plus="image"]');
        var k4ImageInput = document.getElementById('cm-image-input');
        function _sendK4ImageFile(file) {
            if (!file) return;
            var _okType = /^image\//.test(file.type || '') || /\.(png|jpe?g|gif|webp|bmp)$/i.test(file.name || '');
            if (!_okType) { showToast('请选择图片文件'); return; }
            if (file.size > 8 * 1024 * 1024) { showToast('图片大小不能超过 8MB'); return; }
            if (k4ImageBtn) k4ImageBtn.disabled = true;
            var fd = new FormData();
            fd.append('file', file, file.name || ('pasted_' + Date.now() + '.png')); // multer 字段名
            fetch(CC_API + '/codemao/chat/upload', { method: 'POST', credentials: 'include', body: fd })
                .then(function(r) { return r.json(); })
                .then(function(data) {
                    if (data && (data.url || (data.file && data.file.url))) {
                        var url = data.url || data.file.url;
                        var _cu = _currentUser || { id: '', nickname: '我', avatar: '' };
                        var _cmq = _cmQuote; _cmClearQuote();
                        if (_activeTab === 'community') {
                            // 社区公共频道
                            sendBg({ type: 'send_chat', text: '', image: url, quote: _cmq }, function(d) {
                                if (d && d.success) { setTimeout(loadCommunityMessages, 500); }
                                else showToast('发送失败');
                            });
                        } else if (_dmActiveUserId) {
                            // 私聊
                            sendBg({ type: 'send_dm', text: '', image: url, to: _dmActiveUserId, quote: _cmq }, function(d) {
                                if (!d || !d.success) showToast('发送失败');
                            });
                        } else {
                            // ★ 2026-09-13 修复：协作聊天（项目群聊）必须发到项目频道。
                            // 旧实现无条件走 send_chat → 在协作聊天里发的图片全跑到社区公共频道去了。
                            sendBg({ type: 'kitten4_send_message', projectId: _projectId, senderId: _cu.id, senderName: _cu.nickname, senderAvatar: _cu.avatar, text: '', image: url, quote: _cmq },
                                function(d) {
                                    if (d && d.success) { setTimeout(function() { try { loadMessages(); } catch(e) {} }, 500); }
                                    else showToast('发送失败');
                                });
                        }
                    } else {
                        showToast('上传失败: ' + ((data && data.msg) || '未知错误'));
                    }
                })
                .catch(function(err) { showToast('网络错误' + (err && err.message ? ': '+err.message : '')); })
                .then(function() { if (k4ImageBtn) k4ImageBtn.disabled = false; k4ImageInput.value = ''; });
        }
        _k4SendImageFile = _sendK4ImageFile;   // ★ 2026-09-23：暴露给「把积木拖到按钮」功能复用（自动按当前 tab 路由社区/私聊/协作）
        if (k4ImageBtn && k4ImageInput) {
            /* 抽屉项：先收起抽屉再开系统选择框，否则选择框关掉后抽屉还挂着，看着像卡住 */
            k4ImageBtn.onclick = function() { _k4ClosePlus(); k4ImageInput.click(); };
            k4ImageInput.onchange = function(e) {
                var file = e.target.files && e.target.files[0];
                if (file) _sendK4ImageFile(file);
                k4ImageInput.value = '';
            };
            // ★ 2026-09-12：支持“复制图片 → Ctrl+V 直接发送”
            var _k4PasteHost = document.getElementById('cm-chat-input-area') || document;
            _k4PasteHost.addEventListener('paste', function(e) {
                var cb = e.clipboardData || window.clipboardData;
                if (!cb) return;
                var f = null;
                try {
                    if (cb.files && cb.files.length) {
                        for (var i = 0; i < cb.files.length; i++) { if (/^image\//.test(cb.files[i].type || '')) { f = cb.files[i]; break; } }
                    }
                    if (!f && cb.items) {
                        for (var j = 0; j < cb.items.length; j++) { if (cb.items[j].kind === 'file' && /^image\//.test(cb.items[j].type || '')) { f = cb.items[j].getAsFile(); break; } }
                    }
                } catch(err) {}
                if (!f) return;
                e.preventDefault();
                e.stopPropagation();
                _sendK4ImageFile(f);
            }, true);
        }

        /* ══════════════════════════════════════════════════════════════
           ★ 2026-12-26「+」抽屉：文件项 / 积木项 / 全站搜索项 / 加号按钮
           文件是 K4 端新增能力（此前 K4 只能发图片和积木）。
           白名单与上传走 CCShared（与社区端同一份，避免两边漂移）。
           ══════════════════════════════════════════════════════════════ */
        (function initK4PlusDrawer() {
            var drawer = document.getElementById('cm-plus-drawer');
            var plusBtn = document.getElementById('cm-plus-btn');
            if (!drawer || !plusBtn) return;
            plusBtn.onclick = function(ev) {
                if (ev) { ev.preventDefault(); ev.stopPropagation(); }
                _k4TogglePlus();
            };
            /* Esc 关闭。用捕获阶段并在打开时吞掉，避免同时触发别的 Esc 逻辑（如搜索框） */
            document.addEventListener('keydown', function(ev) {
                if (ev.key !== 'Escape') return;
                if (!drawer.hasAttribute('data-open')) return;
                ev.stopPropagation();
                _k4ClosePlus();
            }, true);

            /* ---- 全站搜索 ---- */
            var searchItem = drawer.querySelector('.cm-plus-item[data-plus="search"]');
            if (searchItem) searchItem.onclick = function() { _k4ClosePlus(); _k4OpenSearch(); };

            /* ---- 积木 ---- */
            var mbItem = drawer.querySelector('.cm-plus-item[data-plus="myblocks"]');
            if (mbItem) mbItem.onclick = function() {
                _k4ClosePlus();
                /* 选发逻辑在模块作用域（openMyBlocksPicker 挂在 window 上），
                   抽屉这里跨作用域，只调入口，不重复实现一份。 */
                if (typeof window._k4OpenMyBlocksPicker === 'function') window._k4OpenMyBlocksPicker();
                else showToast('积木库还没准备好，请稍后再试');
            };

            /* ---- 文件 ---- */
            var fileItem = drawer.querySelector('.cm-plus-item[data-plus="file"]');
            var fileInput = document.getElementById('cm-file-input');
            if (!fileItem || !fileInput) return;
            var S = window.CCShared;
            /* 让系统文件对话框直接灰掉不支持的类型 —— 用户要求「在文件窗口内就做限制」 */
            try { if (S && S.fileAcceptAttr) fileInput.setAttribute('accept', S.fileAcceptAttr()); } catch (eA) {}
            fileItem.onclick = function() {
                if (fileInput.__k4Busy) { showToast('文件正在上传，请稍候'); return; }
                _k4ClosePlus();
                fileInput.click();
            };
            fileInput.onchange = function(ev) {
                var f = (ev.target.files && ev.target.files[0]) || null;
                if (!f) { fileInput.value = ''; return; }
                if (fileInput.__k4Busy) { showToast('文件正在上传，请稍候'); fileInput.value = ''; return; }
                if (!S || !S.uploadFile) { showToast('文件发送组件未加载，请刷新页面'); fileInput.value = ''; return; }
                /* 前端预检：白名单 / 空文件 / 8MB。服务端仍会独立校验（含魔数） */
                var bad = S.filePrecheck ? S.filePrecheck(f) : '';
                if (bad) { showToast(bad); fileInput.value = ''; return; }
                if (_k4MutedUntil && (_k4MutedUntil === 0 || _k4MutedUntil > Date.now())) {
                    _k4SetMuted(_k4MutedUntil, _k4MuteReason, _k4MuteType);
                    fileInput.value = '';
                    return;
                }
                fileInput.__k4Busy = true;
                fileItem.style.opacity = '0.5';
                fileItem.style.pointerEvents = 'none';
                showToast('正在上传 ' + (f.name || '文件') + ' …');
                S.uploadFile(f).then(function(d) {
                    _k4SendFileMeta({
                        id: String(d.id),
                        name: String(d.name || f.name || '文件'),
                        size: Number(d.size) || f.size || 0,
                        mime: String(d.mime || f.type || ''),
                        ext: String(d.ext || (S.fileExtOf ? S.fileExtOf(f.name) : '')),
                        url: String(d.url || ''),
                        expireAt: Number(d.expireAt) || 0
                    });
                })['catch'](function(err) {
                    showToast((err && err.message) ? err.message : '文件上传失败，请重试');
                }).then(function() {
                    fileInput.__k4Busy = false;
                    fileItem.style.opacity = '';
                    fileItem.style.pointerEvents = '';
                    fileInput.value = '';
                });
            };
        })();

        /* 按当前所在面板（社区 / 私聊 / 协作）把文件附件发出去。
           与图片同一套路由，只是字段换成 file（服务端只认 file.id，其余权威取库）。 */
        function _k4SendFileMeta(meta) {
            if (!meta || !meta.id) { showToast('文件上传结果异常'); return; }
            var _cmq = _cmQuote; _cmClearQuote();
            var payload = { id: meta.id };
            if (_activeTab === 'community') {
                sendBg({ type: 'send_chat', text: '', file: payload, quote: _cmq }, function(d) {
                    if (d && d.success) { setTimeout(loadCommunityMessages, 500); showToast('文件已发送'); }
                    else showToast('发送失败');
                });
            } else if (_dmActiveUserId) {
                sendBg({ type: 'send_dm', text: '', file: payload, to: _dmActiveUserId, quote: _cmq }, function(d) {
                    if (d && d.success) showToast('文件已发送');
                    else showToast('发送失败');
                });
            } else {
                /* 协作聊天（项目群聊）走 kitten4_send_message —— 与图片同一条路由，
                   别误用 send_chat，否则会跑到社区公共频道去。 */
                var _cu2 = _currentUser || { id: '', nickname: '我', avatar: '' };
                sendBg({ type: 'kitten4_send_message', projectId: _projectId,
                    senderId: _cu2.id, senderName: _cu2.nickname, senderAvatar: _cu2.avatar,
                    text: '', file: payload, quote: _cmq }, function(d) {
                    if (d && d.success) { setTimeout(function() { try { loadMessages(); } catch(e) {} }, 500); showToast('文件已发送'); }
                    else showToast('发送失败');
                });
            }
        }

        // 面板内搜索框
        var k4PanelSearch = document.getElementById('cm-mention-search');
        if (k4PanelSearch) k4PanelSearch.oninput = function() { _renderMentionPanel(); };
        // 点击面板外部关闭
        document.addEventListener('click', function(e) {
            if (!_mentionOpen) return;
            var panel = document.getElementById('cm-mention-panel');
            /* 原判定要排除 @ 按钮本身（点它不该关面板）；该按钮已并入「+」抽屉，
               #cm-plus-btn 同理排除，否则点加号会先把 @ 面板关掉再开抽屉，看着像闪一下。 */
            if (panel && !panel.contains(e.target) &&
                e.target.id !== 'cm-plus-btn' && !(e.target.closest && e.target.closest('#cm-plus-btn'))) _closeMentionPanel();
        });
        // 待办独立输入框
        var todoInp = document.getElementById('k4-todo-input');
        if (todoInp) {
            todoInp.onkeydown = function(e) {
                if (e.key==='Enter'&&!e.shiftKey) { e.preventDefault(); createTodo(); }
            };
        }
        initTodoSelectors();

        loadSettings(function() {
            loadNotice(); loadMessages(); loadCollaborators();
            loadTodos();
            // ★ 2026-09-13：轮询必须等消息基线建立之后再启动，否则第一次拉取就把全部历史消息算成未读
            startPolling();
        });
        // ★ 2026-09-12：面板挂载后再同步一次“发起者专属按钮”可见性（非发起者绝不显示设置/清空/须知等无权按钮）
        try { applySettingsToUI(); } catch(e) {}
        updateStatusDisplay('creating');
        // 页面可见时通知后台 → 创作中
        sendBg({ type: 'set_status', status: 'creating', userId: _currentUser.id, nickname: _currentUser.nickname, avatar: _currentUser.avatar, projectId: _projectId || '' });
        document.addEventListener('visibilitychange', function() {
            if (!document.hidden) {
                updateStatusDisplay('creating');
                sendBg({ type: 'set_status', status: 'creating', userId: _currentUser.id, nickname: _currentUser.nickname, avatar: _currentUser.avatar, projectId: _projectId || '' });
                _k4OptimisticSelfStatus('creating', _projectId || '');
                // ★ 2026-09-12：回到前台立刻要一份最新在线列表（减少状态延迟/不匹配）
                try { sendBg({ type: 'request_online_sync' }); } catch(e) {}
            }
        });
        // 页面获得焦点时也通知（点击/切换回来）
        document.addEventListener('focusin', function() {
            sendBg({ type: 'set_status', status: 'creating', userId: _currentUser.id, nickname: _currentUser.nickname, avatar: _currentUser.avatar, projectId: _projectId || '' });
        });
        } catch(e) { console.error('[K4] injectUI错误:', e); }
    }

    // ===== 状态显示 =====
    // ★ 2026-09-12：本地乐观更新「我」的状态，切标签时协作者列表立即显示新状态（广播回来再校准）
    function _k4OptimisticSelfStatus(status, projectId) {
        try {
            if (!_currentUser) return;
            if (!_onlineStatus) _onlineStatus = {};
            _onlineStatus[String(_currentUser.id)] = { online: true, status: status, projectId: projectId || '' };
            if (document.getElementById('k4-collab-list')) renderCollaborators();
        } catch(e) {}
    }
    function updateStatusDisplay(status) {
        var el = document.getElementById('k4-status');
        if (!el) return;
        if (status === 'creating') {
            el.innerHTML = '<span class="cm-status-dot online"></span>创作中';
            el.style.display = '';
        } else if (status === 'online') {
            el.innerHTML = '<span class="cm-status-dot online"></span>在线';
            el.style.display = '';
        } else {
            el.style.display = 'none';
        }
    }

    // 标签切换
    function switchTab(tab) {
        // ★ 先把当前会话的草稿存下来，切完再恢复目标会话的草稿
        try { _k4FlushDraft(); } catch(e) {}
        setTimeout(function() { try { _k4RestoreDraft(); } catch(e) {} }, 0);
        _activeTab = tab;
        document.querySelectorAll('.k4-tab').forEach(function(t){ t.classList.remove('k4-tab-active'); t.style.borderBottomColor='transparent'; t.style.color='#888'; });
        var active = document.querySelector('.k4-tab[data-tab="'+tab+'"]');
        if(active){active.classList.add('k4-tab-active');active.style.borderBottomColor='var(--theme-accent)';active.style.color='var(--theme-accent)';}
        // ★ 2026-09-25：「我的积木」第 4 栏
        var _mybP = document.getElementById('k4-myb-panel');
        var _inpArea = document.getElementById('cm-chat-input-area');
        var _clList = document.getElementById('k4-collab-list');
        if (_mybP) _mybP.style.display = 'none';
        if (_inpArea) _inpArea.style.display = '';
        // ★ 2026-09-25（用户要求）：二级菜单必须在**一级菜单正下方**，不能被协作者名单顶下去
        //   ★★ 注意：这里必须写 'flex' 不能写 ''！写 '' 会把内联的 display:flex 清掉
        //   （#k4-collab-list 的 display:flex 是写在 style 属性里的）→ 容器退化成 block，
        //   每个 .cm-online-item 都被拉成整栏宽（用户报的「在线横跨整个栏」）。
        if (_clList) _clList.style.display = 'flex';
        if(tab==='myb'){
            document.getElementById('cm-chat-messages').style.display = 'none';
            document.getElementById('cm-dm-messages').style.display = 'none';
            document.getElementById('k4-todo-panel').style.display = 'none';
            document.getElementById('cm-community-messages').style.display = 'none';
            if (_clList) _clList.style.display = 'none';
            if (_mybP) _mybP.style.display = 'block';
            if (_inpArea) _inpArea.style.display = 'none';
            try { if (window.__ccK4MountMyb) window.__ccK4MountMyb(); } catch (e) {}
            return;
        }
        if(tab==='chat'){
            document.getElementById('cm-chat-messages').style.display = '';
            document.getElementById('cm-dm-messages').style.display = 'none';
            document.getElementById('k4-todo-panel').style.display = 'none';
            document.getElementById('cm-community-messages').style.display = 'none';
            document.getElementById('cm-chat-input').placeholder = _dmActiveUserId ? '给某人发消息...' : '按Enter发送消息...';
            _k4BottomDone.chat = false;
            _k4FirstBottom('chat', document.getElementById('cm-chat-messages'));
        }else if(tab==='community'){
            document.getElementById('cm-chat-messages').style.display = 'none';
            document.getElementById('cm-dm-messages').style.display = 'none';
            document.getElementById('k4-todo-panel').style.display = 'none';
            document.getElementById('cm-community-messages').style.display = '';
            document.getElementById('cm-chat-input').placeholder = '发送消息到社区...';
            _k4BottomDone.community = false;
            loadCommunityMessages();
        }else{
            document.getElementById('cm-chat-messages').style.display = 'none';
            document.getElementById('cm-dm-messages').style.display = 'none';
            document.getElementById('k4-todo-panel').style.display = 'flex';
            document.getElementById('cm-community-messages').style.display = 'none';
            document.getElementById('cm-chat-input').placeholder = _dmActiveUserId ? '给某人发消息...' : '按Enter发送消息...';
            // 待办模式：显示快捷创建栏（发起者或允许协作者时），聚焦待办输入框，并立即同步最新数据
            loadTodos();
            var createBar = document.getElementById('k4-todo-create');
            if (createBar) {
                createBar.style.display = (_isAuthor || _settings.allowCollaboratorTodos) ? '' : 'none';
                if (_isAuthor || _settings.allowCollaboratorTodos) {
                    var ti = document.getElementById('k4-todo-input');
                    if (ti) { ti.focus(); }
                }
            }
        }
    }

    // ★ 2026-10-15（wr56）：关闭动画的 500ms 定时器句柄。
    //   快速连点 💬 时：关→开→关→开……每次「关」都排一个 500ms 后才执行的 display:none，
    //   它会迟到地把中途重新打开的面板再次摁掉 → _chatVisible=true 但面板消失，
    //   表现为「怎么点都打不开」。开启时一律取消未执行的关闭定时器。
    var _chatCloseTimer = 0;
    function toggleChat() {
        _chatVisible = !_chatVisible;
        if (!_chatContainer) return;
        if (_chatVisible) {
            // 取消在飞的关闭定时器（快速连点竞态修复）
            if (_chatCloseTimer) { clearTimeout(_chatCloseTimer); _chatCloseTimer = 0; }
            // 灵动岛展开动画：从按钮中心缩放展开
            var toggle = document.getElementById('cm-chat-toggle');
            if (toggle) {
                /* ★ 2026-12-11：打开前必须先摆到按钮旁边。
                   原来这里只算了动画 origin，**从来没有设置 left/top**
                   ⇒ 面板永远停在 CSS 默认位置，与按钮在哪毫无关系。
                   这就是「拖动聊天按钮，窗口不会移动」的另一半原因。
                   定位统一走 cc-panel-shared.js，与 shequ 同一套算法。 */
                try {
                    if (window.CCPanel) window.CCPanel.placeNearToggle(_chatContainer, toggle);
                } catch (ePlace) {}

                var btnRect = toggle.getBoundingClientRect();
                var panelRect = _chatContainer.getBoundingClientRect();
                var ox = (btnRect.left + btnRect.width / 2) - panelRect.left;
                var oy = (btnRect.top + btnRect.height / 2) - panelRect.top;
                _chatContainer.style.transformOrigin = ox + 'px ' + oy + 'px';
            }
            _chatContainer.style.transform = 'scale(0.16,0.12)';
            _chatContainer.style.borderRadius = '50%';
            _chatContainer.style.opacity = '0';
            _chatContainer.style.display = 'flex';
            _chatContainer.classList.remove('cm-open');
            void _chatContainer.offsetWidth;
            _chatContainer.classList.add('cm-open');
            _chatContainer.style.transform = 'scale(1,1)';
            _chatContainer.style.borderRadius = '16px';
            _chatContainer.style.opacity = '1';
            var clearBtn = document.getElementById('k4-clear-chat');
            if (clearBtn) clearBtn.style.display = _isAuthor ? '' : 'none';
            _k4BottomDone.chat = false; _k4BottomDone.dm = false; _k4BottomDone.community = false;
            switchTab('chat');
            loadMessages(); loadNotice(); loadCollaborators();
            // ★ 2026-09-12：打开面板立即要一份最新在线列表
            try { sendBg({ type: 'request_online_sync' }); } catch(e) {}
            _k4UnreadPublic = 0;
            updateToggleBadge();
            /* 2026-11-07：首次打开面板出示新手气泡（k4-coach.js，每个提示只出现一次） */
            try { if (window.__k4CoachRun) window.__k4CoachRun(); } catch (e) {}
            // 应用液态玻璃效果
            if (window.CodeChatLiquidGlass) {
                CodeChatLiquidGlass.detach();
                CodeChatLiquidGlass.attachTo(_chatContainer);
            }
        } else {
            _chatContainer.classList.remove('cm-open');
            _chatContainer.style.transform = 'scale(0.16,0.12)';
            _chatContainer.style.borderRadius = '50%';
            _chatContainer.style.opacity = '0';
            _chatCloseTimer = setTimeout(function() {
                _chatCloseTimer = 0;
                // 双保险：这 500ms 内又被重开过（_chatVisible 已翻回 true）就别藏
                if (_chatVisible) return;
                _chatContainer.style.display = 'none';
                _chatContainer.style.transform = '';
                _chatContainer.style.borderRadius = '';
                _chatContainer.style.opacity = '';
                _chatContainer.style.transformOrigin = '';
                if (window.CodeChatLiquidGlass) CodeChatLiquidGlass.detach();
            }, 500);
        }
    }

    // ===== 协作须知 =====
    // 编辑/创建协作须知（仅发起者）
    function editNoticeContent(current) {
        if (!_isAuthor) { showToast('只有发起者可以编辑协作须知'); return; }
        var newContent = prompt('编辑协作须知（留空清除）：', current || '');
        if (newContent === null) return;
        sendBg({ type: 'kitten4_set_notice', projectId: _projectId, content: newContent.trim(), authorId: _currentUser.id, authorName: (_currentUser && _currentUser.nickname) || '' }, function(r) {
            if (r && r.success) { showToast('须知已更新'); loadNotice(true); }
            else showToast('保存失败');
        });
    }

    function renderNoticeBar(barId, content, allowClose) {
        var bar = document.getElementById(barId);
        if (!bar) return;
        var suffix = barId === 'k4-notice-bar' ? '' : '-page';
        var ct = document.getElementById('k4' + suffix + '-notice-content');
        var eb = document.getElementById('k4' + suffix + '-notice-edit');
        var xp = document.getElementById('k4' + suffix + '-notice-expand');
        var cb = document.getElementById('k4' + suffix + '-notice-close');
        if (!ct) return;

        ct.textContent = content || '点击编辑创建协作须知';
        ct.style.color = content ? '#555' : '#999';

        if (eb) {
            eb.style.display = _isAuthor ? '' : 'none';
            eb.onclick = function() { editNoticeContent(content || ''); };
        }
        if (xp) {
            xp.onclick = function() {
                // 打开聊天窗口
                if (!_chatVisible) toggleChat();
                // 切换到协作标签
                switchTab('chat');
                // 弹出全屏模态框显示全文
                openNoticeModal(content || '暂无协作须知');
            };
        }
        if (cb) {
            cb.style.display = (allowClose && content) ? '' : 'none';
            if (allowClose) {
                cb.onclick = function() {
                    _settings.noticeManuallyClosed = true;
                    bar.style.display = 'none';
                };
            }
        }
    }

    function loadNotice(forceShow) {
        sendBg({ type: 'kitten4_load_notice', projectId: _projectId }, function(d) {
            var content = (d && d.content) ? d.content : '';
            _settings._lastNoticeContent = content;

            var chatBar = document.getElementById('k4-notice-bar');
            var pageBar = document.getElementById('k4-page-notice-bar');

            // ★ 2026-09-12：没有任何须知内容时，绝不留一条空横幅（原逻辑在作者路径下会把空横幅显示出来，
            // 用户看到的就是“创作须知不显示 / 空白一条”）。作者保留聊天窗内的“点击编辑创建协作须知”入口。
            if (!String(content || '').trim()) {
                if (pageBar) pageBar.style.display = 'none';
                if (chatBar) {
                    if (_isAuthor) { chatBar.style.display = ''; renderNoticeBar('k4-notice-bar', '', false); }
                    else { chatBar.style.display = 'none'; }
                }
                if (!_isAuthor) {
                    var _ne0 = document.getElementById('k4-notice-entry');
                    if (_ne0) _ne0.style.display = 'none';
                }
                applyNoticeState();
                return;
            }

            // 聊天窗口内的须知栏：始终显示（不能关）
            if (chatBar) {
                chatBar.style.display = '';
                renderNoticeBar('k4-notice-bar', content, false);
            }

            // 页面顶部横幅：仅在有关知内容时显示，根据设置可关闭
            if (pageBar) {
                if (!content) {
                    pageBar.style.display = 'none';
                } else if (_settings.noticeManuallyClosed && !forceShow) {
                    pageBar.style.display = 'none';
                } else if (!_settings.autoShowNoticeBanner && !forceShow) {
                    pageBar.style.display = 'none';
                } else {
                    pageBar.style.display = '';
                    _settings.noticeManuallyClosed = false;
                }
                renderNoticeBar('k4-page-notice-bar', content, true);
            }

            applyNoticeState();
        });
    }

    function applyNoticeState() {
        ['k4-notice-content', 'k4-page-notice-content'].forEach(function(id) {
            var ct = document.getElementById(id);
            if (!ct) return;
            if (_settings.noticeExpanded) {
                ct.className = 'k4-notice-expanded';
            } else {
                ct.className = 'k4-notice-collapsed';
            }
        });
        ['k4-notice-expand', 'k4-page-notice-expand'].forEach(function(id) {
            var xp = document.getElementById(id);
            if (!xp) return;
            xp.textContent = '查看详情';
        });
    }

    function openNoticeModal(fullContent) {
        var modal = document.getElementById('k4-notice-modal'),
            body = document.getElementById('k4-notice-modal-body');
        if (!modal || !body) return;
        body.textContent = fullContent;
        modal.style.display = 'flex';
    }

    function closeNoticeModal() {
        var modal = document.getElementById('k4-notice-modal');
        if (modal) modal.style.display = 'none';
    }

    // ===== 项目设置 =====
    function loadSettings(cb) {
        sendBg({ type: 'kitten4_load_settings', projectId: _projectId }, function(d) {
            if (!d) d = _defaultSettings();
            // ★ wr58：字段缺失（旧数据）也按开启算，只有显式 false 才关
            _settings.allowCollaboratorTodos = d.allowCollaboratorTodos !== false;
            _settings.autoShowNoticeBanner = d.autoShowNoticeBanner !== false; // 默认 true
            _settings.noticeExpanded = !!d.noticeExpanded;
            applySettingsToUI();
            if (cb) cb();
        });
    }

    function saveSettings() {
        if (!_isAuthor) return;
        sendBg({
            type: 'kitten4_save_settings',
            projectId: _projectId,
            authorId: _currentUser.id,
            authorName: (_currentUser && _currentUser.nickname) || '',
            allowCollaboratorTodos: _settings.allowCollaboratorTodos,
            autoShowNoticeBanner: _settings.autoShowNoticeBanner,
            noticeExpanded: _settings.noticeExpanded
        }, function(r) {
            if (r && r.success) {
                showToast('设置已保存'); applySettingsToUI();
                // ★ 2026-09-13：作者显式开启「自动显示横幅」时重新展开一次。
                // 此前是靠 applySettingsToUI 里无条件强制展开，导致用户点关闭后每 3 秒又被弹回来。
                if (_settings.autoShowNoticeBanner) { _settings.noticeManuallyClosed = false; loadNotice(true); }
            } else {
                showToast('保存失败' + (r && r.error ? ': ' + r.error : ''));
            }
        });
    }

    function applySettingsToUI() {
        // 待办创建栏权限
        var createBar = document.getElementById('k4-todo-create');
        if (createBar) {
            createBar.style.display = (_isAuthor || _settings.allowCollaboratorTodos) ? '' : 'none';
        }
        // 顶部"协作须知"入口按钮（横幅收起时可点开查看）
        // ★ 2026-09-12 修复：这里原来会覆盖 injectUI 里绑定的「打开须知全文」处理器，改成只把页面横幅
        // 显示出来 —— 横幅本来就显示着（甚至是空的）时，点它什么都不发生，用户看到的就是“创作须知点不出来”。
        // 现统一为一个处理器：有内容→展开横幅 + 弹全文；无内容→作者给编辑入口，其他人明确提示。
        var noticeEntry = document.getElementById('k4-notice-entry');
        if (noticeEntry) {
            var _hasNotice = !!(_settings._lastNoticeContent && String(_settings._lastNoticeContent).trim());
            noticeEntry.style.display = (_hasNotice || _isAuthor) ? '' : 'none';
            noticeEntry.onclick = function() {
                var content = _settings._lastNoticeContent || '';
                if (!String(content).trim()) {
                    if (_isAuthor) { editNoticeContent(content); }
                    else { showToast('作者还没有创建创作须知'); }
                    return;
                }
                var pageBar = document.getElementById('k4-page-notice-bar');
                if (pageBar) { pageBar.style.display = ''; _settings.noticeManuallyClosed = false; }
                applyNoticeState();
                openNoticeModal(content);
            };
        }
        // 发起者专属按钮的可见性也在这里兜一道，避免“按钮看得见但点了没反应”（绑定时的 _isAuthor 与当前不一致）
        var _sb = document.getElementById('k4-settings');
        if (_sb) _sb.style.display = _isAuthor ? '' : 'none';
        var _cbtn = document.getElementById('k4-clear-chat');
        if (_cbtn) _cbtn.style.display = _isAuthor ? '' : 'none';
        // ★ 2026-09-13：这里原先会在「设置了自动显示」时无条件强制重开顶部须知横幅。
        // 但 applySettingsToUI 会被 loadCollaborators → _refreshAuthorState 每 3 秒调用一次，
        // 于是用户点关闭后最多 3 秒横幅又被弹回来（“点一下关一下，又开了”）。
        // 现已移除强制重开，尊重 noticeManuallyClosed；仅在作者改设置或须知/成员变动时按设置展开。
        applyNoticeState();
    }

    function renderSettingsPanel() {
        var body = document.getElementById('k4-settings-modal-body');
        if (!body) return;
        body.innerHTML =
            '<div style="margin-bottom:18px;">' +
                '<div style="font-weight:600;margin-bottom:8px;color:#333;">协作者权限</div>' +
                '<label style="display:flex;align-items:center;gap:8px;cursor:pointer;padding:8px;background:#f8f9fb;border-radius:8px;margin-bottom:6px;">' +
                    '<input type="checkbox" id="k4-setting-todo" ' + (_settings.allowCollaboratorTodos ? 'checked' : '') + '>' +
                    '<span>允许协作者添加待办事项</span>' +
                '</label>' +
                '<div style="font-size:12px;color:#999;padding-left:26px;">关闭后只有发起者能创建待办</div>' +
            '</div>' +
            '<div style="margin-bottom:18px;">' +
                '<div style="font-weight:600;margin-bottom:8px;color:#333;">协作须知显示</div>' +
                '<label style="display:flex;align-items:center;gap:8px;cursor:pointer;padding:8px;background:#f8f9fb;border-radius:8px;margin-bottom:6px;">' +
                    '<input type="checkbox" id="k4-setting-autoshow" ' + (_settings.autoShowNoticeBanner ? 'checked' : '') + '>' +
                    '<span>当更新须知、协作者进入时显示协作须知横幅</span>' +
                '</label>' +
                '<div style="font-size:12px;color:#999;padding-left:26px;">关闭后横幅默认收起，可点击右上角"协作须知"按钮查看</div>' +
                '<label style="display:flex;align-items:center;gap:8px;cursor:pointer;padding:8px;background:#f8f9fb;border-radius:8px;margin-top:8px;">' +
                    '<input type="checkbox" id="k4-setting-expand" ' + (_settings.noticeExpanded ? 'checked' : '') + '>' +
                    '<span>默认展开全部内容</span>' +
                '</label>' +
                '<div style="font-size:12px;color:#999;padding-left:26px;">开启后默认显示完整须知，否则只显示两行</div>' +
            '</div>' +
            '<div style="text-align:right;margin-top:20px;">' +
                '<span id="k4-settings-save" style="cursor:pointer;display:inline-block;padding:6px 16px;background:var(--theme-header-bg);color:#fff;border-radius:8px;font-size:13.6px;">保存设置</span>' +
            '</div>';

        document.getElementById('k4-setting-todo').onchange = function() { _settings.allowCollaboratorTodos = this.checked; };
        document.getElementById('k4-setting-autoshow').onchange = function() { _settings.autoShowNoticeBanner = this.checked; };
        document.getElementById('k4-setting-expand').onchange = function() { _settings.noticeExpanded = this.checked; };
        document.getElementById('k4-settings-save').onclick = saveSettings;
    }

    function openSettingsModal() {
        if (!_isAuthor) { showToast('只有发起者可以打开发起者设置'); return; }
        try { renderSettingsPanel(); } catch (e) { console.warn('[K4] renderSettingsPanel 出错:', e); }
        var modal = document.getElementById('k4-settings-modal');
        if (modal) modal.style.display = 'flex';
    }

    function closeSettingsModal() {
        var modal = document.getElementById('k4-settings-modal');
        if (modal) modal.style.display = 'none';
    }

    function addOrUpdateCollaborator(user) {
        if (!user || !user.id) return;
        var uid = String(user.id);
        var existing = _collaborators.find(function(c){ return String(c.id) === uid; });
        if (existing) {
            if (user.nickname && existing.nickname !== user.nickname) existing.nickname = user.nickname;
            if (user.avatar && !existing.avatar) existing.avatar = user.avatar;
        } else {
            _collaborators.push({
                id: uid,
                nickname: user.nickname || user.name || ('用户' + uid),
                avatar: user.avatar || ''
            });
            // 新加入的人异步加载徽章
            getBadge(uid, function() { renderCollaborators(); });
        }
        if (document.getElementById('k4-collab-list')) renderCollaborators();
    }

    // ===== 实时上报作品协作者名单（供招募贴显示协作人数）=====
    // 仅当本作品挂在协作者招募贴里时启用：周期性对比「DOM 抓到的协作者」与「服务器存的名单」，
    // 不一致就把 DOM 的真实名单 POST 覆盖上去（服务器零 cookie，只存扩展上报的数据）。
    function _checkRecruitWork(cb) {
        if (_isRecruitWork !== null && (Date.now() - _recruitWorkAt) < 300000) { cb(_isRecruitWork); return; }
        if (!_projectId) { _isRecruitWork = false; _recruitWorkAt = Date.now(); cb(false); return; }
        fetch(CC_API + '/kitten4/recruitment/post-by-work/' + encodeURIComponent(_projectId), { credentials: 'include' })
            .then(function(r) { return r.json(); })
            .then(function(d) {
                _isRecruitWork = !!(d && d.success && d.post);
                // 记住作者 id：作者本身也是协作者，但 DOM 未渲染作者行时本地名单会缺作者，
                // 服务器会自动补上 → 比较签名时两边都排除作者，避免因此每 3 秒重复上报。
                _recruitAuthorId = (d && d.post && d.post.authorId) ? String(d.post.authorId) : '';
                _recruitWorkAt = Date.now();
                cb(_isRecruitWork);
            })
            .catch(function() { _isRecruitWork = true; _recruitWorkAt = Date.now(); cb(true); }); // 网络失败放行，避免误伤
    }
    // ★ 2026-09-19：名单「异常收缩」观察窗口（区分“面板没渲染全”和“真的只剩我一个人”）
    var _shrinkWatch = null; // { key, at }
    // ★ 2026-11-08：本轮「从 K4 协作者面板 DOM 真正解析出来的」用户 id 集合。
    //   _collaborators 还会被 loadCollaborators() 兜底注入 _currentUser（CC 层 v2 之后
    //   _currentUser.id 是 ccUid，不是 K4 平台 uid），那条只能给 UI 用，绝不能进上报名单：
    //   k4_recruit_collab 的 collaborators[].id 明确不参与 ccUid 迁移（codemao-server.js
    //   _CC_MERGE_DIRS 注释），混进 ccUid 既污染名单，又会让「面板行数 vs 人数」永远对不上。
    var _domCollabIds = {};
    function uploadCollaboratorsToServer() {
        if (!_projectId || !_collaborators || !_collaborators.length) return;
        _checkRecruitWork(function(ok) {
            if (!ok) return; // 不在招募贴里 → 无需上报
            // ★ 2026-11-08：只上报本轮从 K4 面板 DOM 抓到的人。
            //   loadCollaborators() 为了确保「当前用户一定在列表里」会额外塞一条 _currentUser，
            //   而 CC 层 v2 之后它是 ccUid（9 开头 10 位），既不是 K4 协作者 uid，
            //   又会让旧的「面板行数 < 待报人数」恒成立 → 每轮都跳过，永远没 POST 出去过。
            var list = _collaborators.filter(function(c) {
                return !!_domCollabIds[String(c.id)];
            }).map(function(c) {
                return { id: String(c.id), nickname: (c.nickname || '').toString().slice(0, 40), avatar: (c.avatar || '').toString().slice(0, 500) };
            }).filter(function(c) {
                return !/^用户\d+$/.test(c.nickname); // 过滤“用户{id}”占位假数据（非真实协作者）
            });
            if (!list.length) { console.log('[K4][协作者上报] 本轮面板未解析出有效协作者 → 不上报'); return; }
            // 比较签名时排除作者本人（服务器会自动补作者，DOM 未渲染作者行时不算差异）
            // ★ 2026-11-08：作者 id 可能是 ccUid，而存储名单里是 K4 原始 uid（不参与迁移），
            //   只用字符串相等排除会漏掉作者 → 两边签名长期不一致 → 反复触发上报。
            var _authorAliases = {};
            try {
                var _aid = String(_recruitAuthorId || '');
                if (_aid) _authorAliases[_aid] = 1;
                if (_aid && _k4IsMe(_aid)) {
                    var _myIds = _k4MyIds();
                    Object.keys(_myIds).forEach(function(k) { _authorAliases[k] = 1; });
                }
            } catch (e) {}
            var _sigNoAuthor = function(arr) {
                return arr.map(function(c) { return String(c.id); })
                    .filter(function(id) { return !_authorAliases[id]; })
                    .sort().join(',');
            };
            var sig = _sigNoAuthor(list);
            fetch(CC_API + '/kitten4/recruitment/collaborators/' + encodeURIComponent(_projectId), { credentials: 'include', cache: 'no-store' })
                .then(function(r) { return r.json(); })
                .then(function(d) {
                    var serverList = (d && d.collaborators) || [];
                    var serverSig = _sigNoAuthor(serverList);
                    if (serverSig === sig) { _shrinkWatch = null; return; } // 与服务器一致 → 不上报
                    // ★ 2026-09-17 用户要求：找不到面板 / 面板没渲染全 → 一律不上报。
                    // 旧逻辑只在「0 行」时跳过 → 面板刚加载只渲染出作者一行时，会把其他人全报成「已离开」，真的发了告警邮件。
                    // ★ 2026-11-08 修死锁：旧判断写成「面板行数 < 待报人数就跳过」，而待报人数里
                    //   含一条不在 DOM 里的兜底 _currentUser，于是 2 < 3 永远成立，控制台每轮刷
                    //   「未渲染全，不上报」，名单从头到尾没 POST 过。现在只拦「有行却解析不出 ID」
                    //   这种真正的残缺；防误清空交给下面的 20s 收缩确认 + 服务端 409 拦截。
                    var _rows = 0; try { _rows = document.querySelectorAll('[class*="auth-list-user-left"]').length; } catch(e) {}
                    if (_rows === 0) { console.log('[K4][协作者上报] 未找到协作者面板 → 不上报'); return; }
                    var _domCount = Object.keys(_domCollabIds).length;
                    if (_rows > _domCount) { console.log('[K4][协作者上报] 面板行数(' + _rows + ')多于解析出的人数(' + _domCount + ') → 有行没读出 ID，不上报'); return; }
                    // ★ 2026-09-19 用户要求：名单收缩要分情况——面板没渲染全不能上报，但真的只剩我一个人时必须上报。
                    // 做法：首次发现只记时不上报；之后每轮复查，仍保持同一收缩状态且已过 20s、面板行数已渲染 → 判定为真实变化，带 confirmed 上报。
                    // ★ 2026-11-08：从「只剩 1 人」扩到所有相对服务器少人的收缩，避免半渲染名单误发「协作者离开」邮件。
                    var _sigCount = function(s) { return s ? s.split(',').length : 0; };
                    var _confirmUpload = false;
                    if (_sigCount(sig) < _sigCount(serverSig)) {
                        var _skey = serverSig + '→' + sig;
                        var _snow = Date.now();
                        var _brief = serverList.length + '→' + list.length;
                        if (!_shrinkWatch || _shrinkWatch.key !== _skey) {
                            _shrinkWatch = { key: _skey, at: _snow };
                            console.log('[K4][协作者上报] 名单收缩(' + _brief + ') → 首次观察，等下一轮确认（可能只是面板没渲染全）');
                            return;
                        }
                        if (_snow - _shrinkWatch.at < 20000) {
                            console.log('[K4][协作者上报] 名单收缩(' + _brief + ') → 观察中 ' + Math.round((_snow - _shrinkWatch.at) / 1000) + 's/20s');
                            return;
                        }
                        console.log('[K4][协作者上报] 名单收缩(' + _brief + ') → 已连续 ' + Math.round((_snow - _shrinkWatch.at) / 1000) + 's 一致且面板已渲染，判定为真实变化 → 上报');
                        _confirmUpload = true;
                    } else {
                        _shrinkWatch = null;
                    }
                    console.log('[K4][协作者上报] 名单有变化 → 上报（' + list.length + ' 人' + (_confirmUpload ? '，已确认收缩' : '') + '）');
                    return fetch(CC_API + '/kitten4/recruitment/collaborators/' + encodeURIComponent(_projectId), {
                        method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ collaborators: list, confirmed: _confirmUpload })
                    })
                    .then(function(r) { return r.json(); })
                    .then(function(r2) {
                        console.log('[K4][协作者上报] 上报' + ((r2 && r2.success) ? '成功' : '失败') + ' workId=' + _projectId + ' 人数=' + list.length + (r2 && r2.msg ? ' msg=' + r2.msg : ''));
                    });
                })
                .catch(function() {});
        });
    }

    // ===== 协作者列表（含私信未读气泡）=====
    function loadCollaborators() {
        var map = {};
        var domIds = {};
        // 1. 从 Kitten4 协作者面板 DOM 提取所有协作者（主要来源）
        try {
            var authItems = document.querySelectorAll('[class*="auth-list-user-left"]');
            authItems.forEach(function(el) {
                var txt = el.textContent.replace(/\s+/g, ' ').trim();
                var match = txt.match(/^(.+?)ID:(\d+)$/);
                if (match) {
                    var nick = match[1].trim();
                    var uid = match[2];
                    var img = el.querySelector('img');
                    if (!map[uid]) map[uid] = { id: uid, nickname: nick, avatar: img && img.src ? img.src : '' };
                    domIds[uid] = 1;   // ★ 2026-11-08：记下「确实来自面板」的 id，供上报过滤
                }
            });
        } catch(e) {}
        _domCollabIds = domIds;  // ★ 2026-11-08：必须在补 _currentUser 之前定格，否则 ccUid 会被当成协作者上报
        // 2. 不再把「在线用户」合并进协作者列表（在线 ≠ 协作者，会把 Test2 等非协作者误加进来）
        // 协作者名单唯一可信来源是上面 Kitten4 协作者面板 DOM（.auth-list-user-left）
        // 3. 确保当前用户存在
        if (_currentUser && !map[_currentUser.id]) map[_currentUser.id] = { id: _currentUser.id, nickname: _currentUser.nickname, avatar: _currentUser.avatar };
        _collaborators = Object.values(map);
        // 预加载所有协作者的等级徽章，全部加载完后再渲染一次
        var pendingBadges = _collaborators.length;
        _collaborators.forEach(function(c) {
            getBadge(c.id, function() {
                pendingBadges--;
                if (pendingBadges <= 0) renderCollaborators();
            });
        });
        if (!_collaborators.length) renderCollaborators();
        // 获取所有注册用户列表，用于判断"无扩展"标签
        fetchAllUsers();
        // 如果没有协作者且页面没有协作者DOM，隐藏聊天按钮
        if (_collaborators.length <= 1 && !document.querySelector('[class*="auth-list-user-left"]')) {
            var toggle = document.getElementById('cm-chat-toggle');
            if (toggle) toggle.style.display = 'none';
        } else {
            var toggle = document.getElementById('cm-chat-toggle');
            if (toggle) toggle.style.display = '';
        }
        renderCollaborators();
        fetchRecruitedUsers();
        // ★ 2026-09-13：把 DOM 抓到的协作者名单同步到服务器（招募贴据此显示协作人数）
        try { uploadCollaboratorsToServer(); } catch(e) {}
        // ★ 2026-09-12：每次拿到平台协作者列表后，用平台自己的“项目创建者”标记重新判定一次作者身份
        try { _refreshAuthorState(); } catch(e) {}
    }

    // ★ 2026-09-12：作者身份以 kitten4 平台自己的协作者面板为准（作者那一行带“项目创建者”图标）。
    // 官方 API `/creation-tools/v1/works/:id` 无 cookie 时返回 422，判定不可靠 —— 之前非作者也会
    // 看到「设置/清空聊天/协作须知」这些自己点了没反应的按钮。
    function _detectPlatformAuthorId() {
        try {
            var icon = document.querySelector('[class*="author_icon"]');
            if (!icon) return '';
            var el = icon;
            for (var i = 0; i < 6 && el; i++) {
                var m = (el.textContent || '').match(/ID:(\d{3,})/);
                if (m) return m[1];
                el = el.parentElement;
            }
        } catch(e) {}
        return '';
    }
    function _refreshAuthorState() {
        var domAuthor = _detectPlatformAuthorId();
        if (domAuthor && _currentUser) {
            var byDom = _k4IsMe(domAuthor);
            if (_isAuthor !== byDom) {
                console.log('[K4] 作者身份按平台面板更正为: ' + (byDom ? '发起者' : '协作者'));
                _isAuthor = byDom;
            }
        }
        try { applySettingsToUI(); } catch(e) {}
    }

    var _recruitedUserIds = [];
    var _extensionUserIds = {};

    function fetchAllUsers() {
        sendBg({ type: 'get_all_users' }, function(d) {
            if (d && d.users) {
                var ids = {}, userMap = {};
                /* ★ dev328：服务端用户表按 ccUid 存，但 K4 协作者 id 是编程猫 uid。
                   同一个人按 ccUid / bcmId / pcUuid 三把键登记，徽章与「无扩展」判定
                   用任意一把键都能命中。 */
                _k4UsersByAnyId = {};
                d.users.forEach(function(u) {
                    ids[String(u.id)] = true;
                    userMap[String(u.id)] = u;
                    _k4UsersByAnyId[String(u.id)] = u;
                    try {
                        if (u.ccUid) _k4UsersByAnyId[String(u.ccUid)] = u;
                        if (u.bcmId) _k4UsersByAnyId[String(u.bcmId)] = u;
                        if (u.legacyUid) _k4UsersByAnyId[String(u.legacyUid)] = u;
                        if (u.pcUuid) _k4UsersByAnyId[String(u.pcUuid)] = u;
                        if (u.pc && u.pc.uuid) _k4UsersByAnyId[String(u.pc.uuid)] = u;
                    } catch (e) {}
                });
                _extensionUserIds = ids;
                var badgeChanged = false;
                // 不再把「在线且装了扩展的用户」push 进协作者列表（在线 ≠ 协作者，会把 Test2 等非协作者误加进来）
                // 用 allUsers 数据填充协作者中缺失的头像/昵称/等级
                _collaborators.forEach(function(c) {
                    var cid = String(c.id);
                    /* ★ dev328：协作者 id（编程猫 uid）→ 归一到 ccUid 再查服务器表 */
                    var _ucc = _k4UserById(cid) || userMap[cid];
                    var _ckey = _ucc ? String(_ucc.id) : _k4Canon(cid);
                    var u = _ucc;
                    if (u) {
                        if (!c.avatar && u.avatar) c.avatar = u.avatar;
                        if ((!c.nickname || c.nickname.indexOf('用户') === 0 || c.nickname === '?' || c.nickname === '作者(点我私聊)') && u.nickname) c.nickname = u.nickname;
                        if (u.level > 0) {
                            var lv = u.level > 5 ? 5 : u.level;
                            if (!_badgeCache[cid] || !_badgeCache[_ckey] || _badgeCache[cid].level < lv || _badgeCache[_ckey].level < lv) {
                                _badgeCache[cid] = { level: lv, name: _badgeNames[lv], imageUrl: _badgeBase + _badgeImgs[lv] };
                                _badgeCache[_ckey] = _badgeCache[cid];   /* 两把键都登记（消息用 ccUid，名单用编程猫 uid） */
                                badgeChanged = true;
                            }
                        }
                    }
                });
                if (document.getElementById('k4-collab-list')) renderCollaborators();
            }
        });
    }

    function fetchRecruitedUsers() {
        if (!_projectId) return;
        sendBg({ type: 'get_recruited_users', projectId: _projectId }, function(d) {
            if (d && d.success && Array.isArray(d.userIds)) {
                _recruitedUserIds = d.userIds;
                if (document.getElementById('k4-collab-list')) renderCollaborators();
            }
        });
    }

    // ★ 2026-10-15：协作者横条收缩开关（小 ▲）。默认展开，不持久化——与社区/官网侧一致：
    //   刷新/重开回展开，只在当前页面会话内可切（重渲染靠内存态保持）。
    var _k4ClCollapsed = false;

    function renderCollaborators() {
        var el = document.getElementById('k4-collab-list');
        if (!el) return;
        if (!_collaborators.length) { el.innerHTML = '<span style="font-size:11.2px;color:#999;width:100%;text-align:center;">暂无协作者</span>'; return; }
        var h = '<span class="cm-section-label cm-section-label-cl'+(_k4ClCollapsed ? ' cm-sec-collapsed' : '')+'" id="cm-cl-sec-label">协作者'+
            '<span class="cm-sec-toggle" id="cm-cl-sec-toggle" role="button" tabindex="0" title="'+(_k4ClCollapsed ? '展开协作者名单' : '收起协作者名单')+'" aria-expanded="'+(_k4ClCollapsed ? 'false' : 'true')+'">'+
            '<svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 14 12 8 18 14"></polyline></svg></span></span>';
        var _clItems = '';
        /* ★★ 2026-11-07 渲染层强制去重：无论数据从哪条路径进来（DOM 抓取/服务器广播/递增消息），
           属于「我」的条目只渲染一条（以 _currentUser.id 为准，资料取最全）。 */
        var _list = [];
        var _selfMerged = null;
        (_collaborators || []).forEach(function (x) {
            if (!x || !x.id) return;
            if (_k4IsMe(x.id)) {
                if (!_selfMerged) _selfMerged = { id: String((_currentUser && _currentUser.id) || x.id), nickname: (_currentUser && _currentUser.nickname) || x.nickname || '', avatar: (_currentUser && _currentUser.avatar) || x.avatar || '', pc: x.pc };
                else {
                    if (!_selfMerged.nickname && x.nickname) _selfMerged.nickname = x.nickname;
                    if (!_selfMerged.avatar && x.avatar) _selfMerged.avatar = x.avatar;
                    if (!_selfMerged.pc && x.pc) _selfMerged.pc = x.pc;
                }
                return;
            }
            _list.push(x);
        });
        if (_selfMerged) _list.push(_selfMerged);
        _list.forEach(function(c) {
            var cid = String(c.id);
            var me = _k4IsMe(cid);
            /* ★ 2026-11-01 CC 层：K4 端双头像（大=shequ 脸，小=pickcat 右下角；昵称取大头像身份） */
            var _faces = _ccPairFaces(c);
            var _bigAv = (_faces.big && _faces.big.avatar) || c.avatar || '';
            var _nick = _faces.nickname || c.nickname || '?';
            var _smallHtml = _ccSmallAvatarHtml(_faces.small);
            var bi = _badgeCache[cid] || { level: 0, name: '', imageUrl: '' };
            var showThisBadge = _showBadge;
            var badgeIcon = showThisBadge && bi.imageUrl ? '<span class="cm-badge-icon" title="'+escHtml(bi.name)+'" style="'+_badgeStyle+'background-image:url(\''+_cmSafeImg(bi.imageUrl)+'\');"></span>' : '';
            /* ★ dev342：大头像用 _bigAv（焦点身份），与昵称 _nick 一致 */
            var av = _bigAv ? '<img src="'+_cmSafeImg(_ccAvatarUrl(_bigAv))+'" class="cm-online-avatar" ' + _ccImgFallbackAttr('hide') + '><div class="cm-online-avatar-fallback" style="display:none;">'+((_nick.charAt(0))||'?')+'</div>' : '<div class="cm-online-avatar-fallback">'+((_nick.charAt(0))||'?')+'</div>';
            var unread = (_dmSessions[cid] && _dmSessions[cid].unread) || 0;
            var badge = unread > 0 ? '<span class="cm-dm-badge" style="position:absolute;top:-4px;right:-4px;">'+unread+'</span>' : '';
            var recruitTag = (_recruitedUserIds.indexOf(cid) >= 0) ? '<span style="position:absolute;bottom:-8px;right:-4px;font-size:8px;background:var(--theme-accent);color:#fff;padding:1px 4px;border-radius:3px;line-height:1;white-space:nowrap;">招募</span>' : '';
            var _extKnown = false;
            try {
                /* ★ dev328：名单 id（编程猫 uid）→ 归一到 ccUid 再查扩展名单；
                   服务器用户表按 ccUid 存，直接查必 miss → 误标「无扩展」。 */
                var _extCanon = _k4Canon(cid);
                if (_extensionUserIds[cid] || _extensionUserIds[_extCanon]) _extKnown = true;
                else { var _myIds = _k4MyIds(); for (var _mk in _myIds) { if (_extensionUserIds[_mk] || _extensionUserIds[_k4Canon(_mk)]) { _extKnown = true; break; } } }
            } catch (e) {}
            var noExtTag = (!me && !_extKnown) ? '<span style="position:absolute;bottom:-8px;left:-4px;font-size:8px;background:#e74c3c;color:#fff;padding:1px 3px;border-radius:3px;line-height:1;white-space:nowrap;">无扩展</span>' : '';
            /* ══════════════════════════════════════════════════════
             * ★ 在线状态：cid 可能是编程猫 uid，而 _onlineStatus 的键
             *   可能是 ccUid（服务端 online 列表用 ccUid）。
             *   这里依次尝试所有可能的键，避免「社区显示在线、K4 不显示」。
             * ══════════════════════════════════════════════════════ */
            var os = _onlineStatus[cid];
            if (!os) {
                /* ① 归一后的 ccUid */
                try {
                    var _canonCid = _k4Canon(cid);
                    if (_canonCid && _canonCid !== cid) os = _onlineStatus[_canonCid];
                } catch (e1) {}
            }
            if (!os) {
                /* ② 别名表反查：找哪个键的别名等于 cid */
                try {
                    var _myIds2 = _k4MyIds();
                    for (var _ok in _onlineStatus) {
                        if (!Object.prototype.hasOwnProperty.call(_onlineStatus, _ok)) continue;
                        if (_ok === cid) { os = _onlineStatus[_ok]; break; }
                        try {
                            if (_k4Canon(_ok) === String(cid)) { os = _onlineStatus[_ok]; break; }
                        } catch (e2) {}
                    }
                } catch (e3) {}
            }
            if (!os) {
                /* ③ 遍历别名表：_k4Alias[legacy] = ccUid */
                try {
                    for (var _ak in _k4Alias) {
                        if (!Object.prototype.hasOwnProperty.call(_k4Alias, _ak)) continue;
                        var _av2 = String(_k4Alias[_ak] || '');
                        if (_ak === cid && _onlineStatus[_av2]) { os = _onlineStatus[_av2]; break; }
                        if (_av2 === String(cid) && _onlineStatus[_ak]) { os = _onlineStatus[_ak]; break; }
                    }
                } catch (e4) {}
            }
            var statusHtml = '';
            if (os) {
                if (os.online) {
                    var dotCls = 'cm-status-dot online';
                    var txt = os.status === 'creating' ? '创作中' : (os.status === 'off_community' ? '不在社区' : '在线');
                    // 如果协作者在创作中但不在当前作品，显示额外提示
                    if (os.status === 'creating' && os.projectId && os.projectId !== _projectId) {
                        txt = '创作中 不在当前作品';
                    }
                    statusHtml = '<span style="margin-left:4px;font-size:8.8px;color:#888;white-space:nowrap;"><span class="'+dotCls+'"></span>'+txt+'</span>';
                } else {
                    statusHtml = '<span style="margin-left:4px;font-size:8.8px;color:#999;white-space:nowrap;"><span class="cm-status-dot offline"></span>离线</span>';
                }
            }
            // 头像包装容器：让标签相对于头像定位，不覆盖下方名字
            var avatarWrap = '<div style="position:relative;display:inline-block;flex-shrink:0;">'+av+_smallHtml+recruitTag+noExtTag+'</div>';
            _clItems += '<div class="cm-online-item" data-id="'+cid+'" title="点击查看更多操作" style="position:relative;">'+avatarWrap+badge+'<span class="cm-online-name">'+escHtml(me?'我':_nick)+'</span>'+badgeIcon+statusHtml+'</div>';
        });
        h += '<div class="cm-sec-group'+(_k4ClCollapsed ? ' cm-sec-collapsed' : '')+'" id="cm-cl-sec-group">'+_clItems+'</div>';
        el.innerHTML = h;
        _mountClSecToggle();   // ★ 2026-10-15：挂上协作者横条的小 ▲ 收缩开关
        el.querySelectorAll('.cm-online-item').forEach(function(item) {
            var uid = item.getAttribute('data-id');
            if (!_k4IsMe(uid)) {
                item.onclick = function(event) {
                    var c = _list.find(function(x) { return String(x.id) === uid; });
                    if (c) showCollaboratorMenu(c, event);
                };
            }
        });
    }

    // ★ 2026-10-15：协作者横条收缩开关（小 ▲）。与 content.js 的 _mountOnlineSecToggle 同构：
    // 只改 class，不重渲染、不持久化（默认展开）；switchTab 强制的是 #k4-collab-list 容器 display:flex，
    // 不动内部 group，收缩态不会被切标签打回来。
    function _mountClSecToggle() {
        var btn = document.getElementById('cm-cl-sec-toggle');
        if (!btn) return;
        var _apply = function() {
            var lb = document.getElementById('cm-cl-sec-label');
            var gp = document.getElementById('cm-cl-sec-group');
            if (lb) lb.classList.toggle('cm-sec-collapsed', _k4ClCollapsed);
            if (gp) gp.classList.toggle('cm-sec-collapsed', _k4ClCollapsed);
            btn.title = _k4ClCollapsed ? '展开协作者名单' : '收起协作者名单';
            btn.setAttribute('aria-expanded', _k4ClCollapsed ? 'false' : 'true');
        };
        btn.onclick = function(e) {
            e.stopPropagation();
            _k4ClCollapsed = !_k4ClCollapsed;
            _apply();
        };
        btn.onkeydown = function(e) {
            if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); btn.onclick(e); }
        };
    }

    // ===== 协作者弹出菜单 =====
    function showCollaboratorMenu(u, event) {
        closeCollaboratorMenu();
        var menu = document.createElement('div');
        menu.id = 'cm-user-menu';
        menu.style.cssText = 'position:fixed;z-index:9999999;background:#fff;color:#111;border-radius:10px;box-shadow:0 4px 16px rgba(0,0,0,.12),0 1px 3px rgba(0,0,0,.08);padding:6px;min-width:208px;max-width:260px;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;box-sizing:border-box;';
        var rect = (event && event.target) ? event.target.getBoundingClientRect() : { left: 100, bottom: 100 };
        menu.style.left = Math.min(rect.left, window.innerWidth - 200) + 'px';
        menu.style.top = (rect.bottom + 6) + 'px';

        var avatarHtml = u.avatar
            ? '<img src="'+_cmSafeImg(u.avatar)+'" style="width:36px;height:36px;border-radius:50%;object-fit:cover;flex-shrink:0;">'
            : '<div style="width:36px;height:36px;border-radius:50%;background:#e8eaed;color:#6b7280;font-weight:600;display:flex;align-items:center;justify-content:center;font-size:15px;flex-shrink:0;">' + escHtml((u.nickname || '?').charAt(0)) + '</div>';

        /* ★★ 2026-11-07 用户要求：三个 ID 全显示（编程猫/pickcat/CodeChat），内边距与按钮对齐 */
        /* ★★★ dev328：K4 名单的人来自 DOM（只有 id），没有 bcmId/pcUuid/ccUid 字段 →
           三行全显示 —。现在先从服务器用户表按【任意键】找（fetchAllUsers 已缓存），
           找不到再调 /api/codemao/user/:id 补全，拿到后原地只刷新三行（不重建菜单）。 */
        var _menuUser = _k4UserById(u.id) || u;
        var _idLine = function (label, val) {
            return '<div style="display:flex;gap:6px;line-height:1.5;font-size:10.5px;color:#9aa0a6;min-width:0;">' +
                '<span style="flex-shrink:0;color:#b5bac1;">' + label + '</span>' +
                '<span style="font-family:ui-monospace,Consolas,monospace;color:#6b7280;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="' + escHtml(String(val || '')) + '">' + escHtml(String(val || '—')) + '</span>' +
            '</div>';
        };
        var _bcm = _menuUser.bcmId || _menuUser.legacyId || (/^\d+$/.test(String(_menuUser.id || '')) && !_k4CanonLooksCc(_menuUser.id) ? _menuUser.id : '');
        var _pcu = _menuUser.pcUuid || _menuUser.pcId || (_menuUser.pc && _menuUser.pc.uuid) || '';
        var _ccu = _menuUser.ccUid || (_k4CanonLooksCc(_menuUser.id) ? _menuUser.id : '');
        if (!_ccu && _menuUser.id && String(_menuUser.id).indexOf('cc_') === 0) _ccu = String(_menuUser.id);
        menu.innerHTML =
            '<div style="display:flex;align-items:center;gap:12px;padding:8px 10px 10px;margin-bottom:2px;border-bottom:1px solid #f0f1f3;">' +
                avatarHtml +
                '<div style="min-width:0;flex:1;">' +
                    '<div style="font-weight:500;font-size:13.5px;color:#1f1f1f;line-height:1.4;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">'+escHtml(u.nickname)+'</div>' +
                    _idLine('编程猫', _bcm) +
                    _idLine('pickcat', _pcu) +
                    _idLine('CodeChat', _ccu) +
                '</div>' +
            '</div>' +
            '<div class="cm-menu-actions" style="padding:2px 0 4px;">' +
            '<button class="cm-menu-btn" data-action="profile" data-id="'+u.id+'"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-3px;"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path><circle cx="12" cy="7" r="4"></circle></svg> 前往主页</button>' +
            '<button class="cm-menu-btn cm-menu-dm" data-action="dm" data-id="'+u.id+'"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-3px;"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path></svg> 私聊</button>' + '</div>';

        // 唤回协作者按钮：在线且不在当前作品，或状态不是创作中
        var os = _onlineStatus[String(u.id)];
        if (os && os.online && (os.status !== 'creating' || (os.projectId && os.projectId !== _projectId))) {
            menu.innerHTML += '<button class="cm-menu-btn" data-action="recall" data-id="'+u.id+'"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-3px;"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"></path><polyline points="3 3 3 8 8 8"></polyline></svg> 唤回协作者</button>';
        }

        document.body.appendChild(menu);

        /* ★ dev328：三行 ID 缺失时后台补全（服务器 profileView 权威 bcmId/pcUuid/ccUid），
           拿到后原地只更新三行，不重建菜单。 */
        try {
            if ((!_bcm || !_pcu || !_ccu) && u && u.id) {
                fetch(_CC_PROXY_SITE + '/api/codemao/user/' + encodeURIComponent(String(u.id)), { credentials: 'include' })
                    .then(function (r) { return r.ok ? r.json() : null; })
                    .then(function (d) {
                        if (!d) return;
                        var pv = d.profileView || d;
                        _bcm = pv.bcmId || _bcm || '';
                        _pcu = pv.pcUuid || _pcu || '';
                        _ccu = pv.ccUid || _ccu || '';
                        var _menuNow = document.getElementById('cm-user-menu');
                        if (!_menuNow) return;
                        var _spans = _menuNow.querySelectorAll('span[style*="font-family:ui-monospace"]');
                        if (_spans && _spans.length >= 3) {
                            var _vals = [_bcm, _pcu, _ccu];
                            for (var _i = 0; _i < 3; _i++) {
                                var _v = String(_vals[_i] || '—');
                                _spans[_i].textContent = _v;
                                _spans[_i].setAttribute('title', _v);
                            }
                        }
                    }).catch(function () {});
            }
        } catch (e) {}

        menu.querySelectorAll('.cm-menu-btn').forEach(function(btn) {
            btn.onclick = function() {
                var action = btn.getAttribute('data-action');
                var id = btn.getAttribute('data-id');
                closeCollaboratorMenu();
                if (action === 'profile') {
                    window.open(CC_SERVER + '/user/'+id, '_blank');
                } else if (action === 'dm') {
                    openDM(id);
                } else if (action === 'recall') {
                    sendRecallRequest(id, u.nickname);
                }
            };
        });

        setTimeout(function() { document.addEventListener('click', closeCollaboratorMenu, { once: true }); }, 10);
    }

    function closeCollaboratorMenu() {
        var m = document.getElementById('cm-user-menu');
        if (m) m.remove();
    }

    function getWorkNameFromDOM() {
        // 从 Kitten4 页面 DOM 获取作品名
        // 优先级：顶部标题输入框 > 页面标题元素 > URL 提取
        var names = [
            // Kitten4 顶栏作品名输入框（最常见）
            document.querySelector('.workspace-title'),
            document.querySelector('[class*="title-input"]'),
            document.querySelector('[class*="name-input"]'),
            document.querySelector('input[class*="title"]'),
            document.querySelector('input[class*="name"]'),
            document.querySelector('[class*="workspace"] [class*="title"]'),
            document.querySelector('[class*="work-header"] [class*="title"]'),
            // 备选：页面中的标题元素
            document.querySelector('.workspace-name'),
            document.querySelector('.project-title'),
            document.querySelector('[class*="work-name"]'),
            document.querySelector('[class*="project-name"]'),
            document.querySelector('h1'),
            document.querySelector('h2')
        ];
        for (var i = 0; i < names.length; i++) {
            if (names[i]) {
                var val = names[i].value || names[i].textContent || '';
                val = val.trim();
                if (val && val !== '' && val.length < 100) return val;
            }
        }
        // 最终兜底：从 URL 路径提取（如 /work/123456 → 取数字）
        try {
            var m = window.location.pathname.match(/\/(work|works?|project)\/(\d+)/i);
            if (m) return '作品 #' + m[2];
        } catch(e) {}
        return _projectId || '作品';
    }

    // ===== 唤回协作者（带10秒冷却）=====
    let _recallCooldown = 0; // 上次唤回时间戳
    function sendRecallRequest(targetId, targetName) {
        var now = Date.now();
        if (now - _recallCooldown < 10000) {
            showToast('唤回冷却中，'+Math.ceil((10000 - (now - _recallCooldown))/1000)+'秒后可再次召唤');
            return;
        }
        _recallCooldown = now;
        sendBg({
            type: 'kitten4_send_recall_request',
            projectId: _projectId,
            fromId: _currentUser.id,
            fromName: _currentUser.nickname,
            toId: targetId,
            url: window.location.href,
            workName: getWorkNameFromDOM()  // 从 DOM 获取作品名
        }, function(d) {
            if (!d || !d.success) showToast('发送唤回请求失败');
            else showToast('已向 '+escHtml(targetName)+' 发送唤回请求');
        });
    }

    // ===== 唤回请求Toast（带按钮，不自关闭）=====
    function showRecallToast(fromId, fromName, recallUrl, workName) {
        if (!workName) workName = '作品';
        // 仅在标签页不可见且设置开启时才弹系统通知
        if (document.visibilityState === 'hidden') {
            try {
                chrome.storage.local.get('cm_enable_notify', function(r) {
                    if (r && r.cm_enable_notify === false) return;
                    try {
                        chrome.runtime.sendMessage({
                            type: 'show_notification',
                            id: 'cm-recall-k4-' + Date.now(),
                            title: 'CodeChat 协作邀请',
                            message: fromName + ' 邀请您加入/回到 "' + workName + '" 的协作',
                            requireInteraction: true,
                            durationMs: 5000
                        });
                    } catch(e) {}
                });
            } catch(e) {}
        }
        var prev = document.getElementById('k4-toast');
        if (prev) prev.remove();

        var t = document.createElement('div'); t.id = 'k4-toast';
        t.className = 'cm-bubble';
        t.style.whiteSpace = 'normal';
        t.style.maxWidth = '90vw';
        t.style.maxHeight = 'none';
        t.style.background = '#fff';
        t.style.color = '#333';
        t.style.padding = '16px 20px';
        t.style.borderRadius = '14px';
        t.style.boxShadow = '0 8px 30px rgba(0,0,0,0.2)';
        t.style.cursor = 'default';
        t.innerHTML =
            '<div style="font-size:15.2px;font-weight:500;margin-bottom:12px;text-align:center;">' +
                escHtml(fromName) + ' 邀请您加入/回到 ' + escHtml(workName) + ' 的协作，是否接受？' +
            '</div>' +
            '<div style="display:flex;gap:10px;justify-content:center;">' +
                '<button class="cm-menu-btn" id="k4-recall-accept" style="display:inline-block;width:auto;padding:8px 24px;background:var(--theme-accent);color:#fff;border-radius:8px;text-align:center;font-weight:500;">好的</button>' +
                '<button class="cm-menu-btn" id="k4-recall-reject" style="display:inline-block;width:auto;padding:8px 24px;background:#f0f2f5;color:#333;border-radius:8px;text-align:center;">取消</button>' +
            '</div>';
        document.body.appendChild(t);

        document.getElementById('k4-recall-accept').onclick = function() {
            t.remove();
            // 通知发送者已接受
            sendBg({
                type: 'kitten4_send_recall_response',
                projectId: _projectId,
                fromId: _currentUser.id,
                fromName: _currentUser.nickname,
                toId: fromId,
                accepted: true
            });
            // 跳转到唤回时附带的链接
            navigateToKitten4(recallUrl || 'https://kitten4.codemao.cn/');
        };
        document.getElementById('k4-recall-reject').onclick = function() {
            t.remove();
            // 通知发送者已拒绝
            sendBg({
                type: 'kitten4_send_recall_response',
                projectId: _projectId,
                fromId: _currentUser.id,
                fromName: _currentUser.nickname,
                toId: fromId,
                accepted: false
            });
        };
    }

    // ===== 跳转到 Kitten4 标签页 =====
    function navigateToKitten4(targetUrl) {
        if (!targetUrl) targetUrl = 'https://kitten4.codemao.cn/';
        sendBg({ type: 'kitten4_navigate_tab', url: targetUrl }, function(d) {
            // background 侧会处理 tab 查询/跳转/创建
        });
    }

    var _toastedDms = {};
    // ★ 2026-09-18：打开会话即视为已读——本地标记 + 落盘 + 给对端回执（与社区侧一致）
    function _markSessionRead(uid) {
        if (!uid) return;
        var sess = _dmSessions[uid];
        var changed = false;
        if (sess) {
            (sess.messages || []).forEach(function(m) {
                if (!_k4IsMe(m.senderId) && m.read !== true) { m.read = true; changed = true; }
            });
            if (sess.unread) { sess.unread = 0; changed = true; }
            if (changed) _saveDMSessions();
        }
        _updateDMUnreadBadge(uid, 0);
        try { updateToggleBadge(); } catch(e) {}
        try { chrome.runtime.sendMessage({ type: 'read_receipt', sessionWith: uid }).catch(function(){}); } catch(e) {}
    }

    // ===== 私聊 =====
    function _k4SyncDmToolState() {
        var p = _dmActiveUserId ? _dmPref(_dmActiveUserId) : {};
        var pinEl = document.getElementById('k4-dm-pin');
        if (pinEl) pinEl.style.background = p.pin ? 'rgba(255,255,255,0.45)' : 'rgba(255,255,255,0.15)';
        var mutEl = document.getElementById('k4-dm-mute');
        if (mutEl) mutEl.style.background = p.mute ? 'rgba(255,255,255,0.45)' : 'rgba(255,255,255,0.15)';
    }
    function openDM(uid) {
        var u = _collaborators.find(function(c) { return c.id === uid; });
        if (!u) return;
        // ★ 2026-09-19：不允许和自己私聊（协作者列表里包含自己）
        try {
            if (_currentUser && _k4IsMe(uid)) { showToast('不能和自己私聊'); return; }
        } catch(e) {}
        uid = _k4DmKey(uid);   /* ★ 2026-11-07 与存傥键对齐，不再打开空白 */
        _dmActiveUserId = uid;
        _k4BottomDone.dm = false;
        if (!_dmSessions[uid]) _dmSessions[uid] = { messages: [], unread: 0, readUpTo: '' };
        _dmSessions[uid].unread = 0;
        _updateDMUnreadBadge(uid, 0); updateToggleBadge();
        _toastedDms[uid] = true; // 已读，不再弹toast
        // ★ 2026-09-18：打开即算已读（本地标记 + 落盘 + 回执），不再等到发消息
        _markSessionRead(uid);
        document.getElementById('k4-dm-header').style.display = 'flex';
        var tabBar = document.getElementById('k4-tab-bar');
        if (tabBar) tabBar.style.display = 'none';
        var av = document.getElementById('k4-dm-avatar');
        /* ★ dev347：K4 私聊顶部头像也显示双头像 */
        var _k4Faces = _ccPairFaces(u);
        var _k4Big = (_k4Faces.big && _k4Faces.big.avatar) || u.avatar || '';
        if (_k4Big) { av.src = _cmSafeImg(_ccAvatarUrl(_k4Big)); av.style.display = ''; } else av.style.display = 'none';
        try {
            var _smallOld = av.parentNode && av.parentNode.querySelector('.k4-dm-av-small');
            if (_smallOld) _smallOld.remove();
            if (_k4Faces.small && av.parentNode) {
                var _sm = document.createElement('img');
                _sm.className = 'cc-face-small k4-dm-av-small';
                _sm.src = _cmSafeImg(_ccAvatarUrl(_k4Faces.small.avatar));
                _sm.title = 'TA 的另一身份';
                _sm.style.cssText = 'position:absolute;left:20px;top:18px;width:12px;height:12px;border-radius:50%;object-fit:cover;border:1.5px solid #fff;z-index:2;';
                if (av.parentNode.style.position !== 'relative') {
                    av.parentNode.style.position = 'relative';
                    av.style.display = 'inline-block';
                }
                av.parentNode.appendChild(_sm);
            }
        } catch (eK4Sm) {}
        document.getElementById('k4-dm-name').textContent = u.nickname;
        try { _k4SyncDmToolState(); } catch(e) {}
        try { _k4RestoreDraft(); } catch(e) {}
        document.getElementById('k4-title').textContent = u.nickname;
        document.getElementById('cm-chat-messages').style.display = 'none';
        document.getElementById('cm-dm-messages').style.display = '';
        document.getElementById('cm-dm-messages').innerHTML = '';
        document.getElementById('cm-chat-input').placeholder = '给 ' + String(u.nickname || '').slice(0, 8) + ' 发消息...';
        loadDmMessages();
    }

    function closeDM() {
        _dmActiveUserId = null;
        document.getElementById('k4-dm-header').style.display = 'none';
        var tabBar = document.getElementById('k4-tab-bar');
        if (tabBar) tabBar.style.display = 'flex';
        document.getElementById('k4-title').innerHTML = '协作聊天 <span style="font-size:9.6px;opacity:0.4;">'+_projectId+'</span>';
        document.getElementById('cm-chat-messages').style.display = '';
        document.getElementById('cm-dm-messages').style.display = 'none';
        document.getElementById('cm-chat-input').placeholder = '按Enter发送消息...';
    }

    function sendDmMessage() {
        try { _k4SaveDraft(_k4DraftKey(), ''); } catch(e) {}   // ★ 发出即清草稿
        var inp = document.getElementById('cm-chat-input');
        if (!inp || !_dmActiveUserId) return;
        var t = inp.value.trim();
        /* ★ dev331：发送前强制截断到 2000 字（与服务端一致，200→2000） */
        if (t.length > 2000) { t = t.slice(0, 2000); showToast('消息最长 2000 字，已自动截断'); }
        if (!t) return;
        if (_k4MutedUntil && (_k4MutedUntil === 0 || _k4MutedUntil > Date.now())) { _k4SetMuted(_k4MutedUntil, _k4MuteReason, _k4MuteType); return; }
        inp.value = '';
        try { window._k4GrowInput && window._k4GrowInput(); } catch(e) {}
        var _cmq = _cmQuote; _cmClearQuote();
        // 复用社区 DM 体系：经 background -> WS chat_message(to) 收发，与社区私聊互通
        sendBg({ type: 'send_dm', text: t, to: _dmActiveUserId, quote: _cmq },
            function(d) {
                if (d && d.success) return;
                if (d && d.data && d.data.error === 'muted') { _k4SetMuted(d.data.until, d.data.reason, d.data.ptype); return; }
                showToast('私信发送失败');
            });
    }

    function loadDmMessages() {
        if (!_dmActiveUserId) return;
        // 私聊数据存本地 chrome.storage（与社区共用），直接渲染会话
        var s = _dmSessions[_dmActiveUserId];
        renderDmMessages(s ? s.messages : []);
    }

    function renderDmMessages(msgs) {
        var c = document.getElementById('cm-dm-messages');
        if (!c) return;
        // ★ 渲染前先去重/合并（防同一句话两遍）
        if (_dmActiveUserId && _dmSessions[_dmActiveUserId]) { _dedupDMSession(_dmSessions[_dmActiveUserId]); msgs = _dmSessions[_dmActiveUserId].messages; }
        msgs = (msgs || []).filter(function(m) { return m && !_k4LocalDeleted(m); });
        if (!msgs.length) {
            _lastRenderedDmMessages = [];
            c.innerHTML = '<div class="cm-welcome">私聊里暂时没有消息了</div>';
            return;
        }
        _lastRenderedDmMessages = msgs;
        c.innerHTML = '';
        var pending = {};
        msgs.forEach(function(msg) {
            var sid = String(msg.senderId);
            if (sid && !_badgeCache[sid] && !pending[sid]) {
                pending[sid] = true;
                getBadge(sid, function() {
                    if (_dmActiveUserId && _dmSessions[_dmActiveUserId]) renderDmMessages(_dmSessions[_dmActiveUserId].messages);
                });
            }
        });
        msgs.forEach(function(msg) {
            var b = _buildDmMessageEl(msg);
            if (b) c.appendChild(b);
        });
        scrollToBottom(c);
        _k4FirstBottom('dm', c);
    }

    // ===== 公共聊天 =====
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
    /* ★ 2026-12-26 防御：CCShared 未就绪时不能抛错（会让整条消息渲染失败） */
    function _cmQuoteHtml(q) {
        try { return (window.CCShared && window.CCShared.quoteHtml) ? window.CCShared.quoteHtml(q) : ''; }
        catch (e) { return ''; }
    }
    function _cmQuoteBtnHtml(msg) {
        try { return (window.CCShared && window.CCShared.quoteBtnHtml) ? window.CCShared.quoteBtnHtml(msg) : ''; }
        catch (e) { return ''; }
    }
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
        ['cm-chat-messages', 'cm-dm-messages', 'cm-community-messages'].forEach(function(cid) {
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
    // 事件委托：引用 / 取消引用 / 跳回原消息
    document.addEventListener('click', function(e) {
        var t = e.target;
        if (!t || !t.closest) return;
        var qb = t.closest('.cm-quote-btn');
        if (qb) {
            e.preventDefault();
            var qid = qb.getAttribute('data-qid');
            var src = _cmQuoteStore[qid] || { id: qid, name: qb.getAttribute('data-qname') || '', text: qb.getAttribute('data-qtext') || '', image: qb.getAttribute('data-qimg') === '1' };
            _cmSetQuote(src);
            return;
        }
        if (t.closest('#cm-quote-bar-cancel')) { e.preventDefault(); _cmClearQuote(); return; }
        var blk = t.closest('.cm-quote-block');
        if (blk) { e.preventDefault(); _cmJumpToMessage(blk.getAttribute('data-qmid')); return; }
    });
    function sendMessage() {
        try { _k4SaveDraft(_k4DraftKey(), ''); } catch(e) {}   // ★ 发出即清草稿
        var inp = document.getElementById('cm-chat-input');
        if (!inp) return; var t = inp.value.trim();
        /* ★ dev331：发送前强制截断到 2000 字（与服务端一致，200→2000） */
        if (t.length > 2000) { t = t.slice(0, 2000); showToast('消息最长 2000 字，已自动截断'); }
        if (!t) return;
        if (_k4MutedUntil && (_k4MutedUntil === 0 || _k4MutedUntil > Date.now())) { _k4SetMuted(_k4MutedUntil, _k4MuteReason, _k4MuteType); return; }
        inp.value = '';
        try { window._k4GrowInput && window._k4GrowInput(); } catch(e) {}
        var _cmq = _cmQuote; _cmClearQuote();
        // 通过 WS 发送，收到服务器广播后 k4_new_message 会自动刷新
        // ★ 2026-09-19：@所有人（仅发起者）→ 带上 atAll 标记，服务端透传，全员弹提醒
        var _atAll = !!(/\@所有人/.test(t) && _isAuthor);
        sendBg({ type: 'kitten4_send_message', projectId: _projectId, senderId: _currentUser.id, senderName: _currentUser.nickname, senderAvatar: _currentUser.avatar, text: t, quote: _cmq, atAll: _atAll },
            function(d) {
                if (d && d.success) { loadCollaborators(); }
                else if (d && d.data && d.data.error === 'muted') { _k4SetMuted(d.data.until, d.data.reason, d.data.ptype); }
                else showToast('发送失败');
            });
    }

    function loadMessages() {
        sendBg({ type: 'kitten4_get_messages', projectId: _projectId, since: 0 }, function(data) {
            var ms = ((data && data.messages) || []).filter(function(m) { return m && !_k4LocalDeleted(m); });
            renderMessages(ms);
            if (ms.length) _lastMsgTime = ms[ms.length-1].time || Date.now();
            _lastMsgCount = ms.length; // 记录初始消息数，避免首次轮询误弹通知
        });
    }

    // 卡片（消息内嵌）：作品/帖子/招募帖/大家都来评 —— 服务端自动附加统一字段
    function _k4CardHtml(card) {
        if (!card || (!card.workId && !card.id && !card.url)) return '';
        var title = card.title || card.workName || '作品';
        var cover = card.cover || card.preview || '';
        var authorName = card.authorName || '';
        var authorAvatar = card.authorAvatar || '';
        var url = card.url || card.workUrl || ('https://shequ.codemao.cn/work/' + (card.workId || card.id || ''));
        var img = cover
            ? '<img src="' + escHtml(cover) + '" style="display:block;width:100%;height:110px;object-fit:cover;background:rgba(255,255,255,0.04);" loading="lazy" ' + _ccImgFallbackAttr('hide') + '>'
            : (authorAvatar ? '<img src="' + escHtml(authorAvatar) + '" style="width:22px;height:22px;border-radius:50%;object-fit:cover;flex-shrink:0;margin-right:6px;vertical-align:middle;" loading="lazy" ' + _ccImgFallbackAttr('hide') + '>' : '');
        var author = authorName ? '<div style="color:rgba(255,255,255,0.38);font-size:10.56px;margin-top:2px;">' + escHtml(authorName) + '</div>' : '';
        var sub = card.type === 'postCard' ? '编程猫帖子' : (card.type === 'recruitCard' ? '协作者招募' : (card.type === 'reviewCard' ? '大家都来评' : '点击查看作品'));
        return '<a href="' + escHtml((window.CCShared && window.CCShared.safeHref ? window.CCShared.safeHref(url) : '') || '#') + '" target="_blank" rel="noopener" style="display:block;margin-top:7px;max-width:280px;text-decoration:none;border:1px solid rgba(45,212,191,0.28);border-radius:10px;overflow:hidden;background:rgba(45,212,191,0.06);">' + img +
            '<div style="padding:8px 11px;"><div style="font-size:12.48px;font-weight:600;color:#5eead4;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' + escHtml(title) + '</div>' + author +
            '<div style="color:rgba(94,234,212,0.5);font-size:9.92px;margin-top:2px;">' + escHtml(sub) + '</div></div></a>';
    }
    function renderMessages(msgs) {
        var c = document.getElementById('cm-chat-messages');
        if (!c) return;
        msgs = (msgs || []).filter(function(m) { return m && !_k4LocalDeleted(m); });
        if (!msgs.length) {
            _lastRenderedMessages = [];
            _lastChatSig = '';
            if (c.querySelector('.cm-msg,.cm-msg-recalled')) return;
            c.innerHTML = '<div class="cm-welcome">协作聊天里暂时没有消息了</div>';
            return;
        }
        _lastRenderedMessages = msgs;
        var myId = _currentUser ? _currentUser.id : '', h = '', pending = {};
        /* ★ 2026-12-27：徽章回调收口 —— 查回来若与当前已渲染内容一致（level 没变），不重绘。
           此前 level=0 不写缓存，每次渲染都会再查一遍，回调又触发 renderMessages，
           形成「渲染→查→回调→再渲染」的连锁，也是头像闪烁的来源之一。 */
        var _badgeBefore = _msgSig(msgs);
        msgs.forEach(function(msg) {
            var sid = String(msg.senderId);
            if (sid && !_badgeCache[sid] && !pending[sid]) {
                pending[sid] = true;
                getBadge(sid, function() {
                    // 徽章加载完成后重渲染，确保等级显示（仅当缓存确有变化时）
                    if (_lastRenderedMessages.length && !_dmActiveUserId) {
                        var _badgeAfter = _msgSig(_lastRenderedMessages);
                        if (_badgeAfter !== _badgeBefore) {
                            _badgeBefore = _badgeAfter;
                            renderMessages(_lastRenderedMessages);
                        }
                    }
                });
            }
        });
        msgs.forEach(function(msg) {
            var mine = _k4IsMe(msg.senderId), bi = _badgeCache[String(msg.senderId)] || { level: 0 };
            var showMsgBadge = _showBadge;
            var av = msg.senderAvatar ? '<img class="cm-msg-avatar" src="'+_cmSafeImg(_ccAvatarUrl(msg.senderAvatar))+'" ' + _ccImgFallbackAttr('hide') + '><div class="cm-msg-avatar-fallback" style="display:none;">'+(escHtml(msg.senderName||'').charAt(0)||'?')+'</div>' : '<div class="cm-msg-avatar-fallback">'+(escHtml(msg.senderName||'').charAt(0)||'?')+'</div>';
        av = _ccBubblePair(av, msg.fromAvatarAlt || msg.senderAvatarAlt);
            if (msg.recalled) { var isSelf = _k4IsMe(msg.senderId); h += '<div class="cm-msg-recalled"><span class="cm-recalled-text">'+(isSelf ? '你撤回了一条消息' : escHtml(msg.senderName)+' 撤回了一条消息')+'</span></div>'; return; }
            var tx = (msg.quote ? _cmQuoteHtml(msg.quote) : '') + escHtml(msg.text);
            /* ★ 2026-12-15 图文混排：有 blocks 时按块顺序渲染（文字/图片交错） */
            if (Array.isArray(msg.blocks) && msg.blocks.length) {
                tx = (msg.quote ? _cmQuoteHtml(msg.quote) : '');
                msg.blocks.forEach(function (b) {
                    if (!b) return;
                    if (b.type === 'text') {
                        tx += '<div class="cm-msg-block-text">'+escHtml(b.content || '')+'</div>';
                    } else if (b.type === 'image') {
                        var iu = String(b.url || '');
                        if (/^https?:\/\//i.test(iu)) {
                            tx += '<div class="cm-msg-block-image"><img src="'+_cmSafeImg(iu)+'" class="cm-msg-image k4-img" loading="lazy"></div>';
                        }
                    }
                });
            } else if (msg.image) {
                tx += '<div class="cm-msg-image-wrap"><img src="'+_cmSafeImg(msg.image)+'" class="cm-msg-image k4-img" loading="lazy"></div>';
            }
            if (msg.workCard) tx += _k4CardHtml(msg.workCard);
            /* ★ 2026-12-26 转发气泡来源行（协作端） */
            if (msg.forward && window.CCShared && window.CCShared.forwardHeadHtml) {
                tx = window.CCShared.forwardHeadHtml(msg.forward) + tx;
            }
            /* ★ dev329：撤回/引用/举报移入右键菜单，底栏只留时间 */
            h += window.CCShared.msgBlockHtml({
                mine: mine, avatar: av, block: msg.block,
                name: escHtml(msg.senderName)+(showMsgBadge?badgeHtml(bi.level):''),
                body: '<div class="cm-msg-text">'+tx+'</div>',
                foot: '<span class="cm-msg-time">'+formatTime(msg.time)+'</span>',
                rx: (window.CCShared.reactionsHtml ? window.CCShared.reactionsHtml(msg, String(myId || '')) : ''),
                notice: _k4NoticeHtml(msg, mine, String(myId || '')),
                ctx: { mine: mine, canRecall: mine && msg.id && (Date.now() - msg.time < 120000), canReport: !mine && msg.id, msg: msg }
            });
        });
        c.innerHTML = h; scrollToBottom(c); _k4FirstBottom('chat', c);
        _k4HydrateEmoji(c);
        _cmBindMsgCtx(c);   /* ★ dev329：容器级右键委托（重渲染无需逐条重绑） */
    }

    // ===== 事件委托：图片点击（兼容旧消息）=====
    // ★ dev329：撤回/举报按钮已移入右键菜单（_cmBindMsgCtx + openMsgCtxMenu），
    //   原 .cm-recall-btn / .cm-report-btn 全局委托随之退役。
    document.addEventListener('click', function(e) {
        // 旧图片消息点击放大（兼容旧消息）
        var img = e.target.closest('.k4-img');
        if (img) {
            showLightbox(img.src);
        }
    });

    // ===== 图片Lightbox（带×关闭 + 真下载 + ESC）兼容旧消息 =====
    function showLightbox(src) {
        var overlay = document.createElement('div');
        overlay.style.cssText = 'position:fixed;inset:0;z-index:99999999;background:rgba(0,0,0,0.86);display:flex;align-items:center;justify-content:center;';
        var closeBtn = document.createElement('button');
        closeBtn.innerHTML = '\u00d7';
        closeBtn.title = '关闭 (Esc)';
        closeBtn.style.cssText = 'position:absolute;top:16px;right:16px;width:38px;height:38px;border:none;border-radius:50%;background:rgba(255,255,255,0.15);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);color:#fff;font-size:22.4px;cursor:pointer;line-height:1;z-index:10;';
        closeBtn.onclick = function(e) { e.stopPropagation(); overlay.remove(); document.removeEventListener('keydown', _escHandler2); };
        overlay.appendChild(closeBtn);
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
                var m = src.match(/\/([^/?#]+)(?:\?|$)/);
                a.download = (m && m[1]) ? decodeURIComponent(m[1]) : 'image';
                document.body.appendChild(a);
                a.click();
                setTimeout(function() { URL.revokeObjectURL(url); a.remove(); }, 100);
                dlBtn.innerHTML = origHtml; dlBtn.disabled = false;
            }).catch(function() {
                var a = document.createElement('a');
                /* 安全修复：只把 http(s)/blob/data:image 当链接点开，可执行协议直接放弃 */
                if (/^(https?:|blob:|data:image\/)/i.test(String(src).replace(/[\u0000-\u0020]/g, ''))) {
                    a.href = src; a.download = ''; a.target = '_blank';
                    document.body.appendChild(a); a.click(); a.remove();
                }
                dlBtn.innerHTML = origHtml; dlBtn.disabled = false;
            });
        };
        overlay.appendChild(dlBtn);
        var img = document.createElement('img');
        img.src = src;
        img.style.cssText = 'max-width:90vw;max-height:90vh;object-fit:contain;border-radius:8px;box-shadow:0 8px 40px rgba(0,0,0,0.5);cursor:zoom-out;';
        overlay.appendChild(img);
        overlay.onclick = function() { overlay.remove(); document.removeEventListener('keydown', _escHandler2); };
        img.onclick = function(e) { e.stopPropagation(); };
        var _escHandler2 = function(e) { if (e.key === 'Escape') { overlay.remove(); document.removeEventListener('keydown', _escHandler2); } };
        document.addEventListener('keydown', _escHandler2);
        document.body.appendChild(overlay);
    }

    // ===== 轮询（备用，WebSocket为主，3秒兜底）=====
    function startPolling() {
        if (_pollTimer) clearInterval(_pollTimer);
        var poll = function() {
            // 私聊未读由本地 chrome.storage 维护（与社区一致），无需轮询服务端
            // 定期同步待办（每4个轮询周期约12秒），WS 断开时也可兜底同步
            _todoPollCount++;
            if (_todoPollCount % 4 === 0) {
                loadTodos();
            }
            if (_dmActiveUserId) {
                // 私聊模式：只在聊天打开时加载
                if (_chatVisible) loadDmMessages();
                setTimeout(poll, 3000);
                return;
            }
            // 公共消息：始终拉取，不论聊天是否打开
            sendBg({type:'kitten4_get_messages',projectId:_projectId,since:0},function(d){
                var ms=((d&&d.messages)||[]).filter(function(m){ return m && !_k4LocalDeleted(m); });
                if(ms.length>_lastMsgCount){
                    // 有新消息 → 通知 + 更新未读数
                    // ★ 2026-09-13：首次拉取只建立基线，不把历史消息算成未读（否则一进 k4 面板红点=全部消息数）
                    if (!_k4UnreadBaselineDone) {
                        _lastMsgCount = ms.length;
                        if (ms.length) _lastMsgTime = ms[ms.length-1].time || Date.now();
                        _k4UnreadBaselineDone = true;
                        if(_chatVisible && ms.length) { renderMessages(ms); }
                        if(_chatVisible && !ms.length) renderMessages([]);
                        setTimeout(poll, 3000);
                        return;
                    }
                    var newCount = ms.length - _lastMsgCount;
                    _k4UnreadPublic = (_k4UnreadPublic||0) + newCount;
                    updateToggleBadge();
                    // 显示toast（不论聊天是否打开），跳过自己发的和已 toast 过的
                    for(var i=_lastMsgCount;i<ms.length;i++){
                        if(!ms[i]) continue;
                        if(_k4IsMe(ms[i].senderId)) continue;   /* ★ 2026-11-07 自己的消息不弹通知 */
                        if(ms[i].id && _toastedMessageIds[ms[i].id]) continue;
                        if(ms[i].id) _toastedMessageIds[ms[i].id] = true;
                        if(ms[i].text) {
                            var prev = escHtml(ms[i].text);
                            if(prev.length>20) prev=prev.slice(0,20)+'...';
                            showToast((ms[i].senderName||'某人') +': '+ prev);
                            break;
                        }
                    }
                }
                // 聊天打开时渲染消息（★ 2026-12-27：内容没变就跳过，避免每 3 秒整块重建导致双头像闪烁）
                if(_chatVisible && ms.length) {
                    var _sig = _msgSig(ms);
                    if (_sig !== _lastChatSig) {
                        _lastChatSig = _sig;
                        renderMessages(ms);
                    }
                    _lastMsgTime = ms[ms.length-1].time||Date.now();
                    // 打开时清除未读计数
                    if(_k4UnreadPublic>0){_k4UnreadPublic=0;updateToggleBadge();}
                }
                if(_chatVisible) renderMessages(ms);
                _lastMsgCount = ms.length;
                _k4UnreadBaselineDone = true;
                setTimeout(poll, 3000);
            });
            // 协作者列表（每次轮询刷新）
            loadCollaborators();
        };
        poll();
        // 社区频道独立轮询（长间隔，不打扰创作）
        setInterval(function() {
            if (document.getElementById('cm-community-messages') && document.getElementById('cm-community-messages').style.display !== 'none') {
                loadCommunityMessages();
            }
        }, 5000);
        // 定期刷新注册用户列表（更新无扩展标签）
        setInterval(fetchAllUsers, 60000);
        _k4SeedAliasFromServer();   // ★ dev328：搬服务端 bcmMap（编程猫uid→ccUid），名单 id 归一用
        setInterval(_k4SeedAliasFromServer, 5 * 60000);   // 别名会随新绑定增长，5 分钟刷一次
        // ★ 2026-09-13：K4 面板在线状态 5 秒校准（原来只靠 WS 推送，断连时状态停在旧值）
        setInterval(function() {
            try {
                if (document.visibilityState === 'visible') {
                    chrome.runtime.sendMessage({ type: 'request_online_sync' }).catch(function() {});
                    chrome.runtime.sendMessage({ type: 'get_online' }, function(resp) {
                        if (resp && resp.users) _applyK4OnlineUsers(resp.users, 'poll');
                    });
                }
            } catch(e) {}
        }, 5000);
        // 清理加入提示去重记录（保留60秒内）
        setInterval(function() {
            var now = Date.now();
            Object.keys(_toastedJoinIds).forEach(function(k) {
                if (now - _toastedJoinIds[k] > 60000) delete _toastedJoinIds[k];
            });
        }, 60000);
    }

    // 聊天按钮未读计数
    var _k4UnreadPublic = 0;
    function updateToggleBadge() {
        var el = document.getElementById('cm-online-count');
        if (!el) return;
        var total = _k4UnreadPublic;
        // 加上私信未读
        Object.keys(_dmSessions).forEach(function(k){ total += (_dmSessions[k].unread || 0); });
        if (total > 0) {
            el.textContent = total > 99 ? '99+' : total;
            el.style.display = '';
        } else {
            el.style.display = 'none';
        }
    }

    // ===== 待办清单 (ToDo) =====
    function loadTodos() {
        sendBg({ type: 'kitten4_todos', projectId: _projectId }, function(data) {
            _todos = (data && data.todos) || [];
            renderTodos();
        });
    }

    function createTodo() {
        if (!_isAuthor && !_settings.allowCollaboratorTodos) return;
        var ti = document.getElementById('k4-todo-input');
        if (!ti) return;
        var text = ti.value.trim();
        if (!text) return;
        ti.value = '';
        var category = ti.getAttribute('data-cat') || '';
        var assignee = ti.getAttribute('data-assign') || null;
        // 清除选择的分类和指派
        ti.removeAttribute('data-cat');
        ti.removeAttribute('data-assign');
        ti.removeAttribute('data-assign-name');
        // 重置按钮样式
        var catBtn = document.getElementById('k4-todo-cat');
        if (catBtn) { catBtn.textContent = '分类'; catBtn.style.background = 'rgba(var(--theme-accent-rgb),0.12)'; catBtn.style.color = 'var(--theme-accent)'; catBtn.style.borderColor = 'rgba(var(--theme-accent-rgb),0.25)'; }
        var assignBtn = document.getElementById('k4-todo-assign');
        if (assignBtn) { assignBtn.textContent = '指派人'; assignBtn.style.background = '#f0f0f0'; assignBtn.style.color = '#888'; assignBtn.style.borderColor = '#ddd'; }
        var clearBtn = document.getElementById('k4-todo-cat-clear');
        if (clearBtn) clearBtn.style.display = 'none';
        sendBg({ type: 'kitten4_create_todo', projectId: _projectId, text: text, category: category, assignee: assignee, createdBy: _currentUser.id }, function(d) {
            if (d && d.success) loadTodos();
            else showToast('创建失败');
        });
    }

    function toggleTodo(todoId, currentDone) {
        var todo = _todos.find(function(t){ return t.id === todoId; });
        if (!todo) return;
        // 如果有指派人，只有指定的人或发起者能打勾
        if (todo.assignee && String(todo.assignee) !== _currentUser.id && !_isAuthor) { showToast('这个任务指定了负责人'); return; }
        sendBg({ type: 'kitten4_update_todo', projectId: _projectId, todoId: todoId, done: !currentDone, completedBy: !currentDone ? _currentUser.id : null, updatedBy: _currentUser.id }, function(d) {
            if (d && d.success) loadTodos();
        });
    }

    function editTodo(todoId) {
        var todo = _todos.find(function(t){ return t.id === todoId; });
        if (!todo) return;
        if (!_isAuthor && String(todo.createdBy) !== _currentUser.id) { showToast('只有发起者或创建者可编辑'); return; }
        var newText = prompt('编辑任务描述：', todo.text);
        if (newText === null) return;
        sendBg({ type: 'kitten4_update_todo', projectId: _projectId, todoId: todoId, text: newText.trim(), category: todo.category, assignee: todo.assignee, updatedBy: _currentUser.id }, function(d) {
            if (d && d.success) loadTodos();
        });
    }

    function deleteTodo(todoId) {
        var todo = _todos.find(function(t){ return t.id === todoId; });
        if (!_isAuthor && (!todo || String(todo.createdBy) !== _currentUser.id)) { showToast('只有发起者或创建者可删除'); return; }
        if (!confirm('确定删除该待办？')) return;
        sendBg({ type: 'kitten4_delete_todo', projectId: _projectId, todoId: todoId, by: _currentUser.id, byName: (_currentUser && _currentUser.nickname) || '' }, function(d) {
            if (d && d.success) loadTodos();
        });
    }

    function renderTodos() {
        var el = document.getElementById('k4-todo-list');
        var pe = document.getElementById('k4-todo-progress');
        if (!el) return;
        var done = _todos.filter(function(t){ return t.done; }).length;
        var total = _todos.length;
        var pct = total > 0 ? Math.round(done/total*100) : 0;
        if (pe) {
            pe.innerHTML = '<div style="display:flex;justify-content:space-between;align-items:center;font-size:12.8px;color:#555;margin-bottom:4px;">' +
                '<span> 今日进度 <b>'+done+'/'+total+'</b></span><span style="color:var(--theme-accent);font-weight:500;">'+pct+'%</span></div>' +
                '<div style="height:6px;background:#e0e0e0;border-radius:3px;overflow:hidden;box-shadow:inset 0 1px 2px rgba(0,0,0,0.1);">' +
                '<div style="height:100%;width:'+pct+'%;background:linear-gradient(90deg,var(--theme-accent),rgba(var(--theme-accent-rgb),0.65));border-radius:3px;transition:width .3s;"></div></div>';
        }
        if (!_todos.length) {
            el.innerHTML = '<div style="text-align:center;padding:30px 0;color:#999;font-size:12.8px;">暂无待办<br>' + (_isAuthor ? '在输入框创建今日待办' : '等待发起者创建待办') + '</div>';
            return;
        }
        var h = '';
        _todos.forEach(function(t) {
            var assigneeName = '';
            if (t.assignee) {
                var a = _collaborators.find(function(c){ return c.id === t.assignee; });
                assigneeName = a ? a.nickname : t.assignee;
            }
            var creatorName = '';
            if (t.createdBy) {
                var cr = _collaborators.find(function(cb){ return String(cb.id) === String(t.createdBy); });
                creatorName = cr ? escHtml(cr.nickname) : String(t.createdBy).slice(0, 8);
            }
            var catHtml = t.category ? '<span style="display:inline-block;font-size:9.6px;padding:1px 6px;border-radius:3px;background:rgba(var(--theme-accent-rgb),0.12);color:var(--theme-accent);margin-right:4px;">'+escHtml(t.category)+'</span>' : '';
            var assignHtml = assigneeName ? '<span style="font-size:10.4px;color:#999;margin-left:4px;">@'+escHtml(assigneeName)+'</span>' : '';
            var creatorHtml = '<span style="font-size:9.6px;color:#aaa;margin-left:4px;">由 '+creatorName+' 创建</span>';
            var timeHtml = t.completedAt ? '<span style="font-size:8.8px;color:#aaa;display:block;margin-top:2px;"><svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="var(--theme-accent)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-1px;margin-right:2px;"><polyline points="20 6 9 17 4 12"/></svg>'+escHtml(t.completedBy ? (_collaborators.find(function(c){return c.id===t.completedBy;})||{}).nickname||t.completedBy : '')+' 完成于 '+formatTime(t.completedAt)+'</span>' : '';
            var canEdit = _isAuthor || String(t.createdBy) === _currentUser.id;
            var canDel = _isAuthor || String(t.createdBy) === _currentUser.id;
            /* ★ 2026-10-22（用户要求）：不用 ⬜/✓ 字符 ——
               未勾选 = 圆角细黑边正方形；勾选 = 同款方框 + 主题色 SVG 勾。 */
            var _chkBox = '<svg width="17" height="17" viewBox="0 0 20 20" style="display:block;"><rect x="1.6" y="1.6" width="16.8" height="16.8" rx="4.2" fill="none" stroke="#333" stroke-width="1.4"/>' +
                (t.done ? '<polyline points="5.4 10.4 8.6 13.6 14.6 6.8" fill="none" stroke="var(--theme-accent)" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>' : '') + '</svg>';
            h += '<div class="k4-todo-item" style="display:flex;align-items:flex-start;gap:8px;padding:8px 10px;background:#fff;border-radius:8px;margin-bottom:6px;box-shadow:0 1px 3px rgba(0,0,0,0.06);'+(t.done?'opacity:0.6;':'')+'">' +
                '<span class="k4-todo-check" data-id="'+t.id+'" data-done="'+t.done+'" style="cursor:pointer;flex-shrink:0;margin-top:1px;">'+_chkBox+'</span>' +
                '<div style="flex:1;min-width:0;">' +
                    '<div style="font-size:12.8px;'+(t.done?'text-decoration:line-through;color:#999;':'color:#333;')+'">'+catHtml+escHtml(t.text)+assignHtml+'</div>' +
                    creatorHtml + timeHtml +
                '</div>' +
                (canEdit ? '<span class="k4-todo-edit" data-id="'+t.id+'" style="cursor:pointer;font-size:11.2px;color:var(--theme-accent);flex-shrink:0;opacity:0.5;">编辑</span>' : '') +
                (canDel ? '<span class="k4-todo-del" data-id="'+t.id+'" style="cursor:pointer;font-size:11.2px;color:#e74c3c;flex-shrink:0;opacity:0.5;">✕</span>' : '') +
                '</div>';
        });
        el.innerHTML = h;
        // 事件绑定
        el.querySelectorAll('.k4-todo-check').forEach(function(btn){
            btn.onclick = function(){ toggleTodo(btn.getAttribute('data-id'), btn.getAttribute('data-done')==='true'); };
        });
        el.querySelectorAll('.k4-todo-edit').forEach(function(btn){
            btn.onclick = function(){ editTodo(btn.getAttribute('data-id')); };
        });
        el.querySelectorAll('.k4-todo-del').forEach(function(btn){
            btn.onclick = function(){ deleteTodo(btn.getAttribute('data-id')); };
        });
    }

    function recallCommunityMessage(msgId, el) {
        if (!msgId) return;
        sendBg({ type: 'recall_message', messageId: msgId }, function(resp) {
            if (resp && resp.success) {
                loadCommunityMessages();
            } else {
                showToast('撤回失败');
            }
        });
    }

    // ★ 2026-10-10【社区公共频道等级图标修复】
    //【根因】协作频道 renderMessages 的 name 是 `escHtml(nick)+badgeHtml(bi.level)`，
    //   而社区频道 loadCommunityMessages / addCommunityMessage 从第一版起就只传了
    //   escHtml(senderName) —— **badgeHtml 一次都没被调用过**，所以 K4 侧社区公共频道
    //   永远没有等级图标（编程猫社区侧 content.js 有，所以只有 K4 侧缺）。
    //   且没有 getBadge 预加载 → 即便拼了也会因为 _badgeCache 空而渲染成空字符串。
    //【修法】①name 拼 badgeHtml ②渲染前扫一遍 senderId 触发 getBadge 预加载
    //   ③徽章到位后节流重渲染（否则历史消息里的等级要等下一次轮询才出现）。
    var _lastCommunityMsgs = [];      // 最近一次社区消息（徽章回填重渲染用），限长防内存涨
    var _CM_COMM_CACHE_MAX = 500;
    var _cmBadgeRerenderTimer = null;
    function _rerenderCommunityBadges() {
        var c = document.getElementById('cm-community-messages');
        if (!c || c.style.display === 'none') return;   // 频道不可见 → 不折腾 DOM
        if (_cmBadgeRerenderTimer) return;
        _cmBadgeRerenderTimer = setTimeout(function () {
            _cmBadgeRerenderTimer = null;
            var box = document.getElementById('cm-community-messages');
            if (!box || box.style.display === 'none') return;
            _renderCommunityHtml(_lastCommunityMsgs, box);
        }, 220);
    }
    /** 社区消息列表 HTML 渲染（load + 徽章回填共用同一份，避免两处逻辑漂移） */
    function _renderCommunityHtml(list, c) {
        if (!c) c = document.getElementById('cm-community-messages');
        if (!c || !list) return;
        list = list.filter(function(m) { return m && !_k4LocalDeleted(m); });
        if (!list.length) { c.innerHTML = '<div class="cm-welcome">社区公共频道<br>发送消息即参与社区讨论</div>'; return; }
        var myId = _currentUser ? _currentUser.id : '', h = '';
        list.forEach(function (msg) {
            var mine = _k4IsMe(msg.senderId);
            var av = msg.senderAvatar ? '<img class="cm-msg-avatar" src="'+_cmSafeImg(_ccAvatarUrl(msg.senderAvatar))+'" ' + _ccImgFallbackAttr('hide') + '><div class="cm-msg-avatar-fallback" style="display:none;">'+(escHtml(msg.senderName||'').charAt(0)||'?')+'</div>' : '<div class="cm-msg-avatar-fallback">'+(escHtml(msg.senderName||'').charAt(0)||'?')+'</div>';
        av = _ccBubblePair(av, msg.fromAvatarAlt || msg.senderAvatarAlt);
            var tx = (msg.quote ? _cmQuoteHtml(msg.quote) : '') + escHtml(msg.text||'');
            if (msg.image) tx += '<div class="cm-msg-image-wrap"><img src="'+_cmSafeImg(msg.image)+'" class="cm-msg-image k4-img" loading="lazy"></div>';
            if (msg.workCard) tx += _k4CardHtml(msg.workCard);
            /* ★ 2026-12-26 转发气泡来源行（三端统一） */
            if (msg.forward && window.CCShared && window.CCShared.forwardHeadHtml) {
                tx = window.CCShared.forwardHeadHtml(msg.forward) + tx;
            }
            if (msg.recalled) { h += '<div class="cm-msg-recalled"><span class="cm-recalled-text">消息已撤回</span></div>'; return; }
            // DM消息过滤（带 to 字段的是私聊，绝不能进公共频道）
            if (msg.to) return;
            // ★ 等级徽章：与协作频道 renderMessages 写法逐字对齐
            var bi = _badgeCache[String(msg.senderId)] || { level: 0 };
            /* ★ dev329：撤回/引用/举报移入右键菜单，底栏只留时间 */
            h += window.CCShared.msgBlockHtml({
                mine: mine, avatar: av, block: msg.block,
                name: escHtml(msg.senderName||'?') + (_showBadge ? badgeHtml(bi.level) : ''),
                body: '<div class="cm-msg-text">'+tx+'</div>',
                foot: '<span class="cm-msg-time">'+formatTime(msg.time)+'</span>',
                rx: (window.CCShared.reactionsHtml ? window.CCShared.reactionsHtml(msg, String(myId || '')) : ''),
                notice: _k4NoticeHtml(msg, mine, String(myId || '')),
                ctx: { mine: mine, canRecall: mine && msg.id && (Date.now() - (msg.time || Date.now()) < 120000), canReport: !mine && msg.id, msg: msg }
            });
        });
        c.innerHTML = h || '<div class="cm-welcome">社区公共频道<br>发送消息即参与社区讨论</div>';
        _k4HydrateEmoji(c);
        _cmTrimMsgs(c);
        _cmBindMsgCtx(c);   /* ★ dev329 */
        scrollToBottom(c);
        _k4FirstBottom('community', c);
    }
    /** 预加载列表里所有人的等级徽章（协作频道 renderMessages 同一套路） */
    function _preloadCommunityBadges(list) {
        var pending = {};
        (list || []).forEach(function (msg) {
            var sid = msg && msg.senderId == null ? '' : String(msg.senderId);
            if (!sid) return;
            if (_badgeCache[sid] || pending[sid]) return;   // 括号写全，别踩 ?: / && 的优先级坑
            pending[sid] = true;
            getBadge(sid, function () { _rerenderCommunityBadges(); });
        });
    }

    // ===== 社区公共频道 =====
    function loadCommunityMessages() {
        sendBg({ type: 'get_messages' }, function(msgs) {
            var c = document.getElementById('cm-community-messages');
            if (!c) return;
            var list = Array.isArray(msgs) ? msgs : (msgs && msgs.messages) || [];
            list = list.filter(function(m) { return m && !_k4LocalDeleted(m); });
            _lastCommunityMsgs = list.slice(-_CM_COMM_CACHE_MAX);
            _preloadCommunityBadges(_lastCommunityMsgs);
            _renderCommunityHtml(_lastCommunityMsgs, c);
        });
    }

    function addCommunityMessage(msg) {
        var c = document.getElementById('cm-community-messages');
        if (!c || c.style.display === 'none') return;
        var myId = _currentUser ? _currentUser.id : '';
        // ★ 2026-09-13：私聊（带 to）绝不能渲染到社区公共频道（旧条件会把自己的私聊消息放进来）
        if (msg.to) return;
        if (!msg || _k4LocalDeleted(msg)) return;
        var mine = _k4IsMe(msg.senderId);
        var av = msg.senderAvatar ? '<img class="cm-msg-avatar" src="'+_cmSafeImg(_ccAvatarUrl(msg.senderAvatar))+'" ' + _ccImgFallbackAttr('hide') + '><div class="cm-msg-avatar-fallback" style="display:none;">'+(escHtml(msg.senderName||'').charAt(0)||'?')+'</div>' : '<div class="cm-msg-avatar-fallback">'+(escHtml(msg.senderName||'').charAt(0)||'?')+'</div>';
        av = _ccBubblePair(av, msg.fromAvatarAlt || msg.senderAvatarAlt);
        var tx = (msg.quote ? _cmQuoteHtml(msg.quote) : '') + escHtml(msg.text||'');
        if (msg.image) tx += '<div class="cm-msg-image-wrap"><img src="'+_cmSafeImg(msg.image)+'" class="cm-msg-image k4-img" loading="lazy"></div>';
        if (msg.workCard) tx += _k4CardHtml(msg.workCard);
        if (msg.recalled) return;
        // ★ 等级徽章：与 loadCommunityMessages 对齐补等级徽章（原来这里也漏了）
        var bi = _badgeCache[String(msg.senderId)] || { level: 0 };
        // ★ dev329：撤回/引用/举报移入右键菜单，底栏只留时间
        c.insertAdjacentHTML('beforeend', window.CCShared.msgBlockHtml({
            mine: mine, avatar: av, block: msg.block,
            name: escHtml(msg.senderName||'?') + (_showBadge ? badgeHtml(bi.level) : ''),
            body: '<div class="cm-msg-text">'+tx+'</div>',
            foot: '<span class="cm-msg-time">'+formatTime(msg.time)+'</span>',
            rx: (window.CCShared.reactionsHtml ? window.CCShared.reactionsHtml(msg, String(myId || '')) : ''),
            notice: _k4NoticeHtml(msg, mine, String(myId || '')),
            ctx: { mine: mine, canRecall: mine && msg.id && (Date.now() - (msg.time || Date.now()) < 120000), canReport: !mine && msg.id, msg: msg }
        }));
        _k4HydrateEmoji(c);
        // 维护缓存 + 徽章预加载（否则这条消息的历史等级永远空白，且重渲染会丢掉它）
        _lastCommunityMsgs.push(msg);
        if (_lastCommunityMsgs.length > _CM_COMM_CACHE_MAX) _lastCommunityMsgs.shift();
        if (!bi.level) {
            (function (sid) { getBadge(sid, function () { _rerenderCommunityBadges(); }); })(String(msg.senderId));
        }
        _cmTrimMsgs(c);
        _cmBindMsgCtx(c);
        scrollToBottom(c);
        _k4FirstBottom('community', c);

        // @我检测 + 系统通知（与 content.js 社区频道保持一致）
        if (!mine && msg.text && _currentUser && _currentUser.nickname && msg.text.indexOf('@' + _currentUser.nickname) >= 0) {
            showBubble((msg.senderName || '某人') + ' @了你');
            if (document.visibilityState === 'hidden') {
                try {
                    chrome.storage.local.get('cm_enable_notify', function(r) {
                        if (r && r.cm_enable_notify === false) return;
                        chrome.runtime.sendMessage({
                            type: 'show_notification',
                            id: 'cm-mention-' + (msg.senderName || '') + '-' + (msg.text || '').slice(0, 20),
                            title: 'CodeChat 有人@你',
                            message: (msg.senderName || '某人') + ' @了你: ' + ((msg.text || '').length > 30 ? (msg.text || '').substring(0, 30) + '...' : (msg.text || '')),
                            requireInteraction: true,
                            durationMs: 5000
                        });
                    });
                } catch(e) {}
            }
        }
    }

    // ===== @提及面板（微信风格，协作模式）=====
    var _mentionCandidates = [];
    var _mentionOpen = false;
    var _mentionMode = 'collab';      // 'community' | 'collab'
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

    // ===== ★ 2026-09-19：私聊「置顶 / 免打扰」（与社区侧共用 cm_dm_prefs）=====
    var _dmPrefs = {};
    // ★ 2026-09-21：别的页面（社区页 / 另一个 K4 页）改了免打扰或置顶 → 立刻同步进来。
    //   以前两边各读一次快照就再也不看，谁改的对方都不知道 → 「点了免打扰没用」。
    try {
        chrome.storage.onChanged.addListener(function(changes, area) {
            if (area !== 'local' || !changes.cm_dm_prefs) return;
            _dmPrefs = changes.cm_dm_prefs.newValue || {};
            try { _k4SyncDmToolState(); } catch(e) {}
            try { renderCollaborators(); } catch(e) {}
        });
    } catch(e) {}
    function _k4LoadDmPrefs(cb) {
        try { chrome.storage.local.get('cm_dm_prefs', function(r) { _dmPrefs = (r && r.cm_dm_prefs) || {}; if (cb) cb(); }); }
        catch(e) { if (cb) cb(); }
    }
    function _dmPref(uid) { return _dmPrefs[String(uid)] || {}; }
    function _dmIsPinned(uid) { return !!_dmPref(uid).pin; }
    function _dmIsMuted(uid) { return !!_dmPref(uid).mute; }
    function _dmTogglePref(uid, key) {
        uid = String(uid);
        var p = _dmPrefs[uid] || (_dmPrefs[uid] = {});
        p[key] = !p[key];
        // ★ 2026-09-21：读-改-写。以前整份覆盖写回，本地快照一旧就把别的页面刚存的
        //   （比如社区页设的免打扰）整份抹掉 —— 表现就是「免打扰莫名失效」。
        try {
            chrome.storage.local.get('cm_dm_prefs', function(r) {
                var cur = (r && r.cm_dm_prefs) || {};
                Object.keys(_dmPrefs).forEach(function(k) {
                    cur[k] = Object.assign({}, cur[k] || {}, _dmPrefs[k] || {});
                });
                _dmPrefs = cur;
                try { chrome.storage.local.set({ cm_dm_prefs: cur }); } catch(e) {}
            });
        } catch(e) {}
        return !!p[key];
    }

    // ===== ★ 2026-09-19：K4 输入草稿（切页/刷新不丢，定时自动保存）+ 全局搜索 + 协作日志 =====
    var _k4Drafts = {}, _k4DraftsLoaded = false;
    function _k4DraftKey() {
        try {
            var cm = document.getElementById('cm-community-messages');
            if (cm && cm.style.display !== 'none') return 'k4community:' + _projectId;
            if (_dmActiveUserId) return 'k4dm:' + _projectId + ':' + _dmActiveUserId;
        } catch(e) {}
        return 'k4chat:' + _projectId;
    }
    function _k4LoadDrafts(cb) {
        try { chrome.storage.local.get('cm_drafts', function(r) { _k4Drafts = (r && r.cm_drafts) || {}; _k4DraftsLoaded = true; if (cb) cb(); }); }
        catch(e) { _k4DraftsLoaded = true; if (cb) cb(); }
    }
    function _k4SaveDraft(key, text) {
        if (!_k4DraftsLoaded) return;
        key = key || _k4DraftKey();
        if ((_k4Drafts[key] || '') === (text || '')) return;
        if (text) _k4Drafts[key] = text; else delete _k4Drafts[key];
        try {
            var keys = Object.keys(_k4Drafts);
            if (keys.length > 60) { keys.slice(0, keys.length - 60).forEach(function(k) { delete _k4Drafts[k]; }); }
            chrome.storage.local.set({ cm_drafts: _k4Drafts });
        } catch(e) {}
    }
    function _k4FlushDraft() {
        var inp = document.getElementById('cm-chat-input');
        if (!inp) return;
        _k4SaveDraft(_k4DraftKey(), inp.value);
    }
    function _k4RestoreDraft() {
        var inp = document.getElementById('cm-chat-input');
        if (!inp) return;
        if (!_k4DraftsLoaded) { _k4LoadDrafts(function() { _k4RestoreDraft(); }); return; }
        if (_cmQuote) return; // 引用中不覆盖
        inp.value = _k4Drafts[_k4DraftKey()] || '';
    }

    // ★ 2026-09-20：检测「保存作品」：命中编程猫的保存接口，或者点了带「保存」的按钮 →
    //   上报给服务端，协作日志里会出现「xxx 保存了作品」（一次保存 8 秒内只记一条）
    function _k4InstallSaveWatcher() {
        try {
            if (window.__ccSaveWatched) return;
            window.__ccSaveWatched = true;
            var _last = 0;
            var _fire = function (reason) {
                try {
                    var now = Date.now();
                    if (now - _last < 8000) return;
                    _last = now;
                    if (!_projectId) return;
                    sendBg({ type: 'k4_save_work', projectId: _projectId }, function () {});
                    try { console.log('[K4] 触发保存记录: ' + reason); } catch (e) {}
                } catch (e) {}
            };
            var _looksLikeSave = function (url) {
                var u = String(url || '');
                if (!u) return false;
                return /save/i.test(u) && (/creation-tools|\/works\/|work/i.test(u));
            };
            // 1) fetch
            try {
                var _of = window.fetch;
                if (_of && !_of.__ccWrapped) {
                    var _nf = function (input, init) {
                        try {
                            var u = (typeof input === 'string') ? input : (input && input.url);
                            var m = String((init && init.method) || (input && input.method) || 'GET').toUpperCase();
                            if (m !== 'GET' && _looksLikeSave(u)) _fire('fetch ' + m + ' ' + String(u).slice(0, 80));
                        } catch (e) {}
                        return _of.apply(this, arguments);
                    };
                    _nf.__ccWrapped = true;
                    window.fetch = _nf;
                }
            } catch (e) {}
            // 2) XMLHttpRequest
            try {
                var _oo = XMLHttpRequest.prototype.open;
                if (_oo && !_oo.__ccWrapped) {
                    var _no = function (m, u) {
                        try {
                            var mm = String(m || 'GET').toUpperCase();
                            if (mm !== 'GET' && _looksLikeSave(u)) _fire('xhr ' + mm + ' ' + String(u).slice(0, 80));
                        } catch (e) {}
                        return _oo.apply(this, arguments);
                    };
                    _no.__ccWrapped = true;
                    XMLHttpRequest.prototype.open = _no;
                }
            } catch (e) {}
            // 3) 兜底：点了「保存」按钮也算（用户要求：点了保存按钮就是保存了作品）
            document.addEventListener('click', function (e) {
                try {
                    var t = e.target;
                    if (!t || !t.closest) return;
                    var btn = t.closest('button,[role="button"],[class*="save"],[class*="Save"],[id*="save"],[id*="Save"]');
                    if (!btn) return;
                    var label = String(btn.textContent || '').replace(/\s+/g, '');
                    if (label === '保存' || label === '保存作品' || label === '保存并退出' || label.indexOf('保存') === 0) {
                        _fire('click 保存按钮');
                    }
                } catch (e) {}
            }, true);
        } catch (e) {}
    }

    // ★ 2026-09-20：K4 面板内切页动画（协作/社区/待办/私聊）
    function _k4PaneAnim(el) {
        if (!el) return;
        try {
            el.classList.remove('cm-pane-fwd', 'cm-pane-back');
            void el.offsetWidth;
            el.classList.add('cm-pane-fwd');
        } catch(e) {}
    }
    function _k4WatchPanes(ids) {
        try {
            ids.forEach(function(id) {
                var el = document.getElementById(id);
                if (!el || el._k4PaneWatched) return;
                el._k4PaneWatched = true;
                new MutationObserver(function() {
                    if (el.style.display !== 'none') _k4PaneAnim(el);
                }).observe(el, { attributes: true, attributeFilter: ['style'] });
            });
        } catch(e) {}
    }

    // ===== 自定义背景 / 窗口尺寸 =====
    // ★ 2026-12-11：整块搬到 cc-panel-shared.js（window.CCPanel）。
    //   原来 K4 自己有一份 _k4ApplyWinSize + _k4ApplyCustomTheme + _k4ApplyBgTone，
    //   和 content.js 各自监听 storage、规则还不同（560 vs 720 的 clamp），
    //   两边轮流写同一个元素 ⇒ 自定义背景在 K4 上不渲染 / 闪烁。
    //   现在只保留这一层薄封装，实现只有一处。
    function _k4GetPanel() { return document.getElementById('cm-chat-window'); }

    function _k4ApplyWinSize(sz) {
        var P = window.CCPanel;
        if (P) { P.applySize(_k4GetPanel(), sz); return; }
        try {
            if (!sz || !sz.w || !sz.h) return;
            var win = _k4GetPanel();
            if (!win) return;
            var maxH = (window.innerHeight || 800) - 20;
            var maxW = Math.max(280, (window.innerWidth || 1200) - 48);
            var w = Math.max(280, Math.min(Math.min(720, maxW), Number(sz.w) || 360));
            var h = Math.max(320, Math.min(Math.min(900, maxH), Number(sz.h) || 480));
            win.style.setProperty('width', w + 'px', 'important');
            win.style.setProperty('height', h + 'px', 'important');
        } catch(e) {}
    }

    function _k4ApplyCustomTheme() {
        var P = window.CCPanel;
        if (!P) return;
        var win = _k4GetPanel();
        if (!win) return;
        P.applyThemeFromStorage(win);
    }

    function _k4InitCustomBg() {
        var P = window.CCPanel;
        if (!P) return;
        /* 面板可能还没建好：watchTheme 的回调每次重新取，建好后立刻生效 */
        P.watchTheme(_k4GetPanel);
        var win = _k4GetPanel();
        if (win) P.applyThemeFromStorage(win);
    }

    function _k4OpenSearch() {
        var ov = document.getElementById('k4-search-overlay');
        if (!ov) return;
        ov.style.display = 'flex';
        var inp = document.getElementById('k4-search-input');
        if (inp) { inp.value = ''; try { window._k4GrowInput && window._k4GrowInput(); } catch(e) {} setTimeout(function() { try { inp.focus(); } catch(e) {} }, 30); }
        var box = document.getElementById('k4-search-results');
        if (box) box.innerHTML = '<div style="text-align:center;color:#999;font-size:12.8px;padding:18px 0;">输入关键词后回车（协作 / 私聊 / 社区）</div>';
    }
    function _k4CloseSearch() {
        var ov = document.getElementById('k4-search-overlay');
        if (ov) ov.style.display = 'none';
    }
    function _k4Jump(mid, containerId) {
        var box = document.getElementById(containerId || 'cm-chat-messages');
        var el = box && box.querySelector('[data-mid="' + String(mid).replace(/"/g, '') + '"]');
        if (!el) return false;
        try { el.scrollIntoView({ block: 'center', behavior: 'smooth' }); el.classList.add('cm-quote-flash'); setTimeout(function() { el.classList.remove('cm-quote-flash'); }, 1600); } catch(e) {}
        return true;
    }
    function _k4RunSearch() {
        var inp = document.getElementById('k4-search-input');
        var box = document.getElementById('k4-search-results');
        if (!inp || !box) return;
        var q = (inp.value || '').trim();
        if (!q) return;
        box.innerHTML = '<div style="text-align:center;color:#999;font-size:12.8px;padding:18px 0;">搜索中…</div>';
        fetch(CC_API + '/codemao/search?q=' + encodeURIComponent(q) + '&limit=50&scope=all&projectId=' + encodeURIComponent(_projectId), { credentials: 'include' })
            .then(function(r) { return r.json(); })
            .then(function(d) {
                var list = (d && d.results) || [];
                if (!list.length) { box.innerHTML = '<div style="text-align:center;color:#999;font-size:12.8px;padding:18px 0;">没有找到「' + escHtml(q) + '」</div>'; return; }
                var kinds = { public: '公共频道', dm: '社区私聊', k4: '协作聊天', k4dm: '协作私聊' };
                box.innerHTML = list.map(function(r, i) {
                    var t = new Date(r.time || 0);
                    var p = function(n) { return (n < 10 ? '0' : '') + n; };
                    return '<div class="k4-search-item" data-i="' + i + '" style="padding:7px 8px;border-radius:8px;cursor:pointer;">' +
                        '<div style="display:flex;gap:6px;align-items:center;margin-bottom:2px;">' +
                        '<span style="font-size:10.4px;padding:1px 6px;border-radius:4px;background:rgba(var(--theme-accent-rgb),0.14);color:var(--theme-accent);">' + (kinds[r.kind] || r.kind) + '</span>' +
                        '<span style="font-size:11.2px;color:#666;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' + escHtml(r.senderName || r.senderId || '') + '</span>' +
                        '<span style="font-size:10.4px;color:#aaa;margin-left:auto;">' + (t.getMonth() + 1) + '-' + p(t.getDate()) + ' ' + p(t.getHours()) + ':' + p(t.getMinutes()) + '</span></div>' +
                        '<div style="font-size:12.8px;color:#333;line-height:1.45;word-break:break-all;">' + escHtml(r.text || '') + '</div></div>';
                }).join('');
                window._k4SearchResults = list;
            })
            .catch(function() { box.innerHTML = '<div style="text-align:center;color:#e74c3c;font-size:12.8px;padding:18px 0;">搜索失败</div>'; });
    }
    function _k4OpenSearchResult(r) {
        if (!r) return;
        // ★ 2026-09-19：社区私聊 / 公共频道 = 社区那边的消息 →
        // 交给 background 打开（或聚焦）社区页并滚到那条消息（和 popup 点用户一个套路）
        if (r.kind === 'dm' || r.kind === 'public') {
            _k4CloseSearch();
            try {
                chrome.runtime.sendMessage({
                    type: 'open_search_target',
                    payload: { kind: r.kind, msgId: r.id, uid: r.withId || '', nickname: '' }
                }, function(resp) {
                    if (resp && resp.success) showToast('已切到社区页面并定位该消息');
                    else showToast((resp && resp.msg) || '打开社区页面失败');
                });
            } catch(e) { showToast('打开失败'); }
            return;
        }
        if (r.kind === 'k4dm' && r.withId) { try { openDM(String(r.withId)); } catch(e) {} }
        _k4CloseSearch();
        setTimeout(function() {
            var cid = (r.kind === 'k4dm') ? 'cm-dm-messages' : 'cm-chat-messages';
            if (!_k4Jump(r.id, cid)) showToast('已切换（该消息不在当前加载范围）');
        }, 220);
    }

    function _k4OpenLog() {
        var m = document.getElementById('k4-log-modal');
        if (!m) return;
        m.style.display = 'flex';
        var body = document.getElementById('k4-log-modal-body');
        if (body) body.innerHTML = '<div style="color:#888;">加载中…</div>';
        fetch(CC_API + '/kitten4/collab/' + encodeURIComponent(_projectId) + '/log?limit=200', { credentials: 'include' })
            .then(function(r) { return r.json(); })
            .then(function(d) {
                if (!body) return;
                var list = (d && d.log) || [];
                if (!list.length) { body.innerHTML = '<div style="color:#888;">暂无操作记录</div>'; return; }
                body.innerHTML = list.map(function(e) {
                    var t = new Date(e.t || 0);
                    var p = function(n) { return (n < 10 ? '0' : '') + n; };
                    return '<div style="padding:6px 0;border-bottom:1px solid #f0f0f0;">' +
                        '<span style="color:#999;font-size:11.2px;margin-right:6px;">' + (t.getMonth() + 1) + '-' + p(t.getDate()) + ' ' + p(t.getHours()) + ':' + p(t.getMinutes()) + '</span>' +
                        (e.name ? '<b>' + escHtml(e.name) + '</b> ' : '') + escHtml(e.text || '') + '</div>';
                }).join('');
            })
            .catch(function() { if (body) body.innerHTML = '<div style="color:#e74c3c;">加载失败</div>'; });
    }

    function _openMentionPanel(mode, query, atPos) {
        _mentionMode = mode;
        _mentionAtPos = (atPos === undefined) ? -1 : atPos;
        var panel = document.getElementById('cm-mention-panel');
        if (!panel) return;
        _mentionOpen = true;
        panel.classList.add('cm-show');
        var search = document.getElementById('cm-mention-search');
        if (search) { search.value = query || ''; search.focus(); }
        _renderMentionPanel();
    }

    function _renderMentionPanel() {
        var panel = document.getElementById('cm-mention-panel');
        if (!panel) return;
        var search = document.getElementById('cm-mention-search');
        var query = (search ? (search.value || '').toLowerCase().trim() : '');

        // 候选池：协作模式只包含协作者
        var pool = [];
        if (_mentionMode === 'collab') {
            // ★ 2026-09-19：@所有人（仅发起者，会全体提醒）
            if (_isAuthor) pool.push({ id: '__all__', name: '所有人', avatar: '', _all: true });
            _collaborators.forEach(function(c) {
                if (_currentUser && _k4IsMe(c.id)) return;
                pool.push({ id: c.id, name: c.nickname || ('用户' + c.id), avatar: c.avatar || '' });
            });
        }
        // 去重
        var seen = {};
        pool = pool.filter(function(c) { if (seen[c.id]) return false; seen[c.id] = 1; return true; });
        _mentionCandidates = pool;

        // 最近@（仅社区模式，协作模式隐藏）
        var recentWrap = document.getElementById('cm-mention-recent');
        if (recentWrap) {
            if (_mentionMode === 'community') {
                var recent = _getRecentMentions();
                if (recent.length) {
                    recentWrap.style.display = 'block';
                    recentWrap.innerHTML = '<div id="cm-mention-recent-title">最近@</div>' + recent.map(function(r) {
                        var av = r.avatar ? '<img src="' + _cmSafeImg(r.avatar) + '" ' + _ccImgFallbackAttr('hide') + '>' : '<b class=cm-av-f></b>';
                        return '<span class="cm-mention-recent-item" data-id="' + escHtml(r.id) + '">' + av + escHtml(r.name) + '</span>';
                    }).join('');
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
        listEl.innerHTML = filtered.map(function(c, i) {
            // ★ 2026-09-19：「所有人」不是人，不给头像——只放一个喇叭图标占位对齐
            var av = c._all
                ? '<span class="cm-mention-all-ic"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 11v3a1 1 0 0 0 1 1h2l4 4V6L6 10H4a1 1 0 0 0-1 1z"></path><path d="M15.5 8.5a5 5 0 0 1 0 7"></path><path d="M18.5 5.5a9 9 0 0 1 0 13"></path></svg></span>'
                : (c.avatar
                    ? '<img class="cm-mention-avatar" src="' + _cmSafeImg(c.avatar) + '" ' + _ccImgFallbackAttr('hide') + '><span class="cm-mention-avatar-f" style="display:none;"><b class=cm-av-f></b></span>'
                    : '<span class="cm-mention-avatar-f"><b class=cm-av-f></b></span>');
            return '<div class="cm-mention-item' + (i === 0 ? ' cm-mention-active' : '') + '" data-index="' + i + '">' + av + '<span>' + escHtml(c.name) + '</span></div>';
        }).join('');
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
            // 按钮触发：直接追加（自动补一个空格分隔）
            var prefix = (val && !/\s$/.test(val)) ? ' ' : '';
            input.value = val + prefix + insertText;
        }
        _addRecentMention(candidate);
        _closeMentionPanel();
        input.focus();
        _moveCursorToEnd(input);
    }

    function _moveCursorToEnd(el) {
        try { var v = el.value; el.value = ''; el.value = v; el.setSelectionRange(v.length, v.length); } catch(e) {}
    }

    // 输入 @ 时自动弹出面板（协作模式）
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
        _openMentionPanel('collab', query, idx);
    }

    function sendCommunityMessage() {
        var inp = document.getElementById('cm-chat-input');
        if (!inp) return;
        var t = inp.value.trim(); if (!t) return;
        inp.value = '';
        try { window._k4GrowInput && window._k4GrowInput(); } catch(e) {}
        var _cmq = _cmQuote; _cmClearQuote();
        sendBg({ type: 'send_chat', text: t, quote: _cmq }, function(d) {
            if (d && d.success) { setTimeout(loadCommunityMessages, 500); }
            else showToast('发送失败');
        });
    }

    // ===== 工具 =====
    // ★ 2026-09-23：实现在 collab-shared.js（与 content.js 共用一份）
    function escHtml(s) { return window.CCShared.escHtml(s); }
    /* ★ 2026-12-26：CCShared 加载失败时兜底，不能因为一个工具函数把整条消息渲染打掉 */
    function formatTime(ts) {
        try { if (window.CCShared && window.CCShared.formatTime) return window.CCShared.formatTime(ts); } catch (eFT) {}
        if (!ts) return '';
        var d = new Date(ts);
        if (isNaN(d.getTime())) return '';
        return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2);
    }
    function shouldAutoScroll(el) { return !el || (el.scrollTop + el.clientHeight >= el.scrollHeight - 40); }
    function scrollToBottom(el) { if (el && shouldAutoScroll(el)) { el.scrollTop = el.scrollHeight; } }
    // ★ 2026-09-23：消息列表增量渲染 + DOM 上限。
    // 原来 addCommunityMessage 是 `h = c.innerHTML; h += 新消息; c.innerHTML = h` ——
    // 每来一条消息就把整段历史 HTML 重新解析一遍，长会话/刷屏时会肉眼可见地卡。
    var _CM_MSG_DOM_MAX = 300;
    function _cmTrimMsgs(container) {
        if (!container) return;
        try {
            var extra = container.children.length - _CM_MSG_DOM_MAX;
            for (var i = 0; i < extra; i++) {
                if (!container.firstElementChild) break;
                container.removeChild(container.firstElementChild);
            }
        } catch (e) {}
    }
    /* ★ dev329：容器级右键委托 —— 气泡带 data-ctx-* 标记（msgBlockHtml 生成），
       重渲染无需逐条重绑事件。菜单动作与 _buildDmMessageEl 的逐条绑定一致。 */
    function _cmBindMsgCtx(container) {
        if (!container || container._cmCtxBound) return;
        container._cmCtxBound = true;
        container.addEventListener('contextmenu', function (e) {
            var row = e.target && e.target.closest ? e.target.closest('.cm-msg[data-ctx-mid]') : null;
            if (!row) return;
            var mid = row.getAttribute('data-ctx-mid');
            var mine = row.getAttribute('data-ctx-mine') === '1';
            var canRecall = row.getAttribute('data-ctx-recall') === '1';
            var canReport = row.getAttribute('data-ctx-report') === '1';
            var msg = null;
            (function () {
                var all = _lastRenderedMessages || [];
                for (var i = 0; i < all.length; i++) { if (String(all[i].id) === String(mid)) { msg = all[i]; return; } }
                var dm = _lastRenderedDmMessages || [];
                for (var j = 0; j < dm.length; j++) { if (String(dm[j].id) === String(mid)) { msg = dm[j]; return; } }
                var cm = _lastCommunityMsgs || [];
                for (var k = 0; k < cm.length; k++) { if (String(cm[k].id) === String(mid)) { msg = cm[k]; return; } }
            })();
            if (!msg) return;
            window.CCShared.openMsgCtxMenu(e, msg, {
                mine: mine,
                canRecall: canRecall,
                canReport: canReport,
                onRecall: function (m) {
                    /* ★ dev329：消息在哪个容器就按哪个容器撤回
                       （协作频道 = kitten4_recall_message，社区频道 = recall_message） */
                    var _inProject = container && container.id === 'cm-chat-messages';
                    if (_inProject) {
                        if (_lastRenderedMessages.length) {
                            _lastRenderedMessages.forEach(function(mm){ if(String(mm.id)===String(m.id)) mm.recalled=true; });
                            if (!_dmActiveUserId) renderMessages(_lastRenderedMessages);
                        }
                        sendBg({
                            type:'kitten4_recall_message', projectId:_projectId, msgId:String(m.id),
                            senderId: _currentUser ? _currentUser.id : ''
                        }, function(d){
                            if(d&&d.success) showToast('已撤回'); else showToast('撤回失败');
                            loadMessages();
                        });
                    } else {
                        recallCommunityMessage(m.id, container);
                    }
                },
                onReport: function (m) { openK4ReportPanel(m.id); },
                onQuote: function (m) { _cmSetQuote(_cmQuoteStore[String(m.id)] || { id: String(m.id), name: msg.senderName || '', text: String(m.origText || m.text || ''), image: !!m.image }); },
                copyText: String(msg.origText || msg.text || ''),
                /* ★ 2026-12-26 表情互动 + 多选（按容器判断作用域：协作 / 社区 / 私聊） */
                onReaction: function (m, emoji) {
                    _k4SendReaction(_k4ScopeOfContainer(container), m.id, emoji,
                        !!(m.reactions && m.reactions[emoji] && m.reactions[emoji].length));
                },
                onMultiSelect: function () { _k4EnterMultiMode(container.id, _k4ScopeOfContainer(container)); },
                canDelete: !!msg.id,
                onDelete: function (m) { _k4LocalDelete([m], _k4ScopeOfContainer(container)); }
            });
        });
        /* 表情胶囊点击 = toggle（容器级委托，重渲染无需重绑） */
        container.addEventListener('click', function (e) {
            var b = e.target && e.target.closest ? e.target.closest('.cm-rx') : null;
            if (!b) return;
            var row = b.closest('.cm-msg[data-mid], .cm-msg[data-ctx-mid]');
            if (!row) return;
            e.preventDefault(); e.stopPropagation();
            var id = b.getAttribute('data-rx');
            if (!id) return;
            /* ★ 2026-12-27：K4 气泡由 collab-shared.js msgBlockHtml 生成，过去只有 data-ctx-mid，
               没有 data-mid，导致表情点击/广播更新全部失效。两把属性都认，等共享模板补上也不冲突。 */
            var _rxMid = row.getAttribute('data-mid') || row.getAttribute('data-ctx-mid');
            if (!_rxMid) return;
            _k4SendReaction(_k4ScopeOfContainer(container), _rxMid, id,
                b.classList.contains('cm-rx-mine'));
        });
    }

    /* 容器 → WS 作用域。协作频道是项目群聊，走 kitten4_send_message 那套。 */
    function _k4ScopeOfContainer(container) {
        var id = (container && container.id) || '';
        if (id === 'cm-community-messages') return 'chat';
        if (id === 'cm-dm-messages') return 'dm';
        return 'k4';
    }

    /* ══════════════════════════════════════════════════════════════
       ★ 2026-12-26 表情互动 / 多选 / 批量删除（K4 侧）
       WS 契约与社区端完全一致（docs/SPEC-msgsuite.md 第 2 节）。
       ══════════════════════════════════════════════════════════════ */
    /* ★ 2026-12-26 乐观更新：与服务端同一套策略，点完立刻显示，广播覆盖，被拒回滚 */
    var _k4RxPending = {};

    function _k4RxSnapshot(messageId) {
        var lists = [];
        try { if (_lastRenderedMessages) lists.push(_lastRenderedMessages); } catch (e1) {}
        try { if (_lastRenderedDmMessages) lists.push(_lastRenderedDmMessages); } catch (e2) {}
        try { if (_lastCommunityMsgs) lists.push(_lastCommunityMsgs); } catch (e3) {}
        for (var j = 0; j < lists.length; j++) {
            for (var i = 0; i < lists[j].length; i++) {
                if (lists[j][i] && String(lists[j][i].id) === String(messageId)) {
                    return { item: lists[j][i] };
                }
            }
        }
        return null;
    }

    function _k4SendReaction(scope, messageId, emoji, remove) {
        if (!messageId || !emoji) return;
        var sc = String(scope || 'k4');
        var snap = _k4RxSnapshot(messageId);
        var key = String(messageId) + '|' + String(emoji);
        if (snap && snap.item) {
            try {
                var prev = {};
                var base = snap.item.reactions;
                if (base && typeof base === 'object') {
                    for (var k in base) { if (Object.prototype.hasOwnProperty.call(base, k)) prev[k] = base[k].slice(); }
                }
                _k4RxPending[key] = prev;
                var myUid = String((_currentUser && _currentUser.id) || '');
                var cur = prev[String(emoji)];
                if (!cur) cur = prev[String(emoji)] = [];
                if (remove) { var at = cur.indexOf(myUid); if (at >= 0) cur.splice(at, 1); }
                else { if (cur.indexOf(myUid) < 0) cur.push(myUid); }
                snap.item.reactions = prev;
                _k4ApplyReactions(sc, messageId, prev);
            } catch (eOpt) {}
        }
        sendBg({
            type: 'msg_reaction',
            scope: sc,
            messageId: String(messageId),
            emoji: String(emoji),
            action: remove ? 'remove' : 'add'
        }, function () { /* 结果走 WS 广播 */ });
    }
    window._k4SendReaction = _k4SendReaction;

    /* 下行：全量替换 reactions 并就地重绘该条表情行（不整条重渲染，保住滚动位置） */
    function _k4ApplyReactions(scope, messageId, reactions) {
        var mid = String(messageId || '').replace(/"/g, '');
        if (!mid) return;
        /* 服务端权威帧到达：本地乐观快照作废 */
        try {
            for (var _pk in _k4RxPending) {
                if (Object.prototype.hasOwnProperty.call(_k4RxPending, _pk) && _pk.indexOf(mid + '|') === 0) {
                    delete _k4RxPending[_pk];
                }
            }
        } catch (ePC) {}
        /* 同步进三份内存表，重渲染才有正确数据 */
        try {
            [_lastRenderedMessages, _lastRenderedDmMessages, _lastCommunityMsgs].forEach(function(list) {
                if (!list) return;
                for (var i = 0; i < list.length; i++) {
                    if (list[i] && String(list[i].id) === mid) list[i].reactions = reactions;
                }
            });
        } catch (e) {}
        var el = document.querySelector('.cm-msg[data-mid="' + mid + '"]') ||
                 document.querySelector('.cm-msg[data-ctx-mid="' + mid + '"]');
        if (!el) return;
        var myUid = String((_currentUser && _currentUser.id) || '');
        var old = el.querySelector('.cm-rx-row');
        var html = '';
        try { html = window.CCShared.reactionsHtml({ reactions: reactions }, myUid); } catch (eH) {}
        if (old) { try { old.remove(); } catch (eR) {} }
        /* ★ 2026-12-26 修正：插在 .cm-msg-foot 之前，表情才在时间上面（同 content.js 的改动） */
        if (html) {
            try {
                var _footEl2 = el.querySelector(':scope > .cm-msg-foot');
                if (_footEl2) _footEl2.insertAdjacentHTML('beforebegin', html);
                else el.insertAdjacentHTML('beforeend', html);
            } catch (eI) {}
            /* 新胶囊行的表情图要重新接本地缓存，否则只有空 <img>（无 src）= 破图空框 */
            try { _k4HydrateEmoji(el.querySelector('.cm-rx-row')); } catch (eHy2) {}
        }
        /* ★ 2026-12-27 互动提示全量重算（K4 协作 / 社区 / 私聊共用）：先清旧节点，再按最新 reactions 重建。
           isMine 以节点上的 .cm-msg-mine 为准（与 _k4IsMe 渲染时同源）；提示挂在 .cm-msg-foot 之后、.cm-msg 内部。 */
        try {
            var _oldK4N = el.querySelectorAll('.cm-rx-notice');
            for (var _oiK = 0; _oiK < _oldK4N.length; _oiK++) { try { _oldK4N[_oiK].remove(); } catch (eNrK) {} }
            var _k4MineEl = el.classList.contains('cm-msg-mine');
            var _k4N = _k4NoticeHtml({ id: mid, reactions: reactions }, _k4MineEl, myUid);
            if (_k4N) el.insertAdjacentHTML('beforeend', _k4N);
            var _k4NEl = el.querySelector('.cm-rx-notice');
            if (_k4NEl) _k4HydrateEmoji(_k4NEl);
        } catch (eN3K) {}
    }
    window._k4ApplyReactions = _k4ApplyReactions;

    /* 批量删除回执：从我的视图移除（不是撤回，别人照旧看得到） */
    function _k4ApplyDeleted(ids, failed) {
        var n = 0, gone = {};
        (ids || []).forEach(function(id) {
            var mid = String(id || '').replace(/"/g, '');
            if (!mid) return;
            gone[mid] = 1;
            var el = document.querySelector('.cm-msg[data-mid="' + mid + '"]') ||
                     document.querySelector('.cm-msg[data-ctx-mid="' + mid + '"]');
            if (el && el.parentNode) { el.parentNode.removeChild(el); n++; }
        });
        /* ★ 2026-12-27：同步内存消息表，否则 3 秒轮询或下一条新消息触发重绘时，
           被删的消息会从 _lastRenderedMessages 里复活。服务端已把它记进 deletedFor 不会再下发。 */
        try {
            [_lastRenderedMessages, _lastRenderedDmMessages, _lastCommunityMsgs].forEach(function(list) {
                if (!Array.isArray(list)) return;
                for (var i = list.length - 1; i >= 0; i--) {
                    if (list[i] && gone[String(list[i].id || '')]) list.splice(i, 1);
                }
            });
            /* 同步渲染签名，避免下一次轮询误判为「内容变了」而整块重绘 */
            _lastChatSig = _msgSig(_lastRenderedMessages);
        } catch (eSync) {}
        if (n > 0) { try { showToast('已删除 ' + n + ' 条消息（仅自己可见）'); } catch (e) {} }
        if (failed && failed.length) { try { showToast(failed.length + ' 条无权删除，已跳过'); } catch (e2) {} }
    }
    window._k4ApplyDeleted = _k4ApplyDeleted;

    /* 多选：K4 三个容器共用一套（协作 / 社区 / 私聊），scope 决定 WS 路由 */
    function _k4EnterMultiMode(containerId, scope) {
        var container = document.getElementById(containerId || 'cm-chat-messages');
        if (!container || !window.CCShared) return;
        function _msgs() {
            if (scope === 'dm') return _lastRenderedDmMessages || [];
            if (scope === 'chat') return _lastCommunityMsgs || [];
            return _lastRenderedMessages || [];
        }
        window.CCShared.multiToggle({
            container: container,
            getMessages: _msgs,
            toast: function (t) { try { showToast(t); } catch (e) {} },
            deleteMany: function (ids) {
                if (!ids || !ids.length) return;
                /* ★ 2026-12-29：删除只在本机隐藏，记墓碑，不通知服务器、不撤回他人消息。 */
                try { _k4LocalDeleteByIds(ids.map(String), scope === 'dm' ? 'dm' : (scope === 'chat' ? 'chat' : 'k4')); } catch (eDel) {}
            },
            listTargets: function () {
                var out = [{ kind: 'chat', id: 'chat', name: '社区公共频道' }];
                out.push({ kind: 'k4', id: _projectId || 'k4', name: '当前协作聊天' });
                try {
                    for (var k in _dmSessions) {
                        if (!Object.prototype.hasOwnProperty.call(_dmSessions, k)) continue;
                        var s = _dmSessions[k];
                        out.push({ kind: 'dm', id: k, name: (s && (s.nickname || s.name)) || ('私聊 ' + k) });
                    }
                } catch (e) {}
                return out;
            },
            forwardMany: function (msgs, target) {
                if (!msgs || !msgs.length || !target) return;
                if (msgs.length > 10) { showToast('一次最多转发 10 条，请分批'); return; }
                var i = 0;
                function next() {
                    if (i >= msgs.length) { try { showToast('已转发 ' + msgs.length + ' 条'); } catch (e) {} return; }
                    var m = msgs[i++];
                    var fo = { messageId: String(m.id), scope: scope };
                    var cu = _currentUser || { id: '', nickname: '我', avatar: '' };
                    var payload;
                    if (target.kind === 'dm') {
                        payload = { type: 'send_dm', text: '', to: target.id, forwardOf: fo };
                    } else if (target.kind === 'k4') {
                        payload = { type: 'kitten4_send_message', projectId: _projectId,
                            senderId: cu.id, senderName: cu.nickname, senderAvatar: cu.avatar,
                            text: '', forwardOf: fo };
                    } else {
                        payload = { type: 'send_chat', text: '', forwardOf: fo };
                    }
                    sendBg(payload, function () { setTimeout(next, 620); });
                }
                next();
            }
        });
    }
    window._k4EnterMultiMode = _k4EnterMultiMode;

    function _cmBindRecall(container) {
        if (!container) return;
        container.querySelectorAll('.cm-recall-btn').forEach(function(btn) {
            if (btn._cmRcb) return;   // 只绑新的，避免重复绑定
            btn._cmRcb = true;
            var mid = btn.getAttribute('data-mid');
            btn.onclick = function(e) { e.stopPropagation(); recallCommunityMessage(mid, container); };
        });
    }
    // ★ 2026-09-19：列表「初次进入」必须定位到最底部（无视当前滚动位置）
    var _k4BottomDone = { chat: false, dm: false, community: false };
    function _forceScrollBottom(el) {
        if (!el) return;
        var _do = function() { try { el.scrollTop = el.scrollHeight; } catch(e) {} };
        _do();
        try { requestAnimationFrame(_do); } catch(e) {}
        setTimeout(_do, 60);
        setTimeout(_do, 260);
    }
    function _k4FirstBottom(key, el) {
        if (_k4BottomDone[key]) return;
        if (!el) return;
        _k4BottomDone[key] = true;
        _forceScrollBottom(el);
    }
    var _toastTimer = null;
    // ★ 2026-09-25：把内部能力暴露给文件末尾的「我的积木」模块（托盘/命名/去向/选发）
    try {
        window.__ccK4 = window.__ccK4 || {};
        window.__ccK4.showToast = showToast;
        window.__ccK4.sendBg = sendBg;
        window.__ccK4.getUser = function () { return _currentUser || { id: '', nickname: '我', avatar: '' }; };
        window.__ccK4.getProjectId = function () { return _projectId; };
        window.__ccK4.getActiveTab = function () { return _activeTab; };
        window.__ccK4.getDmUser = function () { return _dmActiveUserId; };
        window.__ccK4.switchTab = function (t) { try { switchTab(t); } catch (e) {} };
        window.__ccK4.getWorkName = function () { try { return getWorkNameFromDOM() || ''; } catch (e) { return ''; } };
    } catch (e) {}

    function showToast(text) {
        var prev = document.getElementById('k4-toast');
        if (prev) prev.remove();
        var t = document.createElement('div'); t.id = 'k4-toast';
        t.className = 'cm-bubble';
        t.style.whiteSpace = 'normal';
        t.style.maxWidth = '90vw';
        t.innerHTML = text; document.body.appendChild(t);
        if (_toastTimer) clearTimeout(_toastTimer);
        _toastTimer = setTimeout(function() { var p=document.getElementById('k4-toast'); if(p) p.remove(); }, 3000);
    }

    // ===== 刷新招募帖过期邀请码（kitten4 页面自动触发，与社区页 content.js 行为一致）=====
    // 邀请码官方有效期 24 小时；只在最后一分钟前判定"需刷新"（2026-11-07 由 20h 改为 23h59m）
    var _k4InviteRefreshDone = false;
    function isInviteCodeExpiredK4(post) {
        var base = post.inviteCodeCreatedAt || post.updatedAt || post.createdAt || 0;
        if (!base) return true;
        return (Date.now() - base) > ((23 * 3600 + 59 * 60) * 1000);
    }
    // ★ 2026-09-19：「已刷新邀请码」提示不再每次加载都弹——全局 10 分钟最多一次
    var _k4InviteToastAt = 0;
    function _k4ToastInviteRefreshed(n) {
        var now = Date.now();
        if (now - _k4InviteToastAt < 30 * 60 * 1000) return;
        _k4InviteToastAt = now;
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
    function refreshInviteCodesK4() {
        try {
            chrome.storage.local.get('cm_auto_refresh_invite', function(r) {
                if (r && r.cm_auto_refresh_invite === false) { console.log('[K4][刷新邀请码] 设置已关闭自动刷新'); return; }
                refreshInviteCodesK4Inner();
            });
        } catch(e) { refreshInviteCodesK4Inner(); }
    }
    function refreshInviteCodesK4Inner() {
        if (_k4InviteRefreshDone || !_currentUser || !_currentUser.id) return;
        _k4InviteRefreshDone = true;
        console.log('[K4][刷新邀请码] 发起 (userId=' + _currentUser.id + ')');
        fetch(CC_API + '/kitten4/recruitment/list', { credentials: 'include' })
        .then(function(r) { return r.json(); })
        .then(function(listData) {
            var posts = (listData && listData.list) || [];
            var myPosts = posts.filter(function(p) { return _k4IsMe(p.authorId); });
            // ★ 2026-09-12：不再只看「>23h59m 过期」——作者可在 kitten4 手动重新生成邀请码，快照会立刻过期。
            // 这里对本人所有招募帖取实时码，与快照不一致就回写。
            var expired = myPosts.filter(function(p){ return !!p.workId; }).slice(0, 12);
            if (expired.length === 0) { console.log('[K4][刷新邀请码] 本人无可同步的招募帖'); return; }
            var done = 0, refreshed = 0, failed = 0, refreshedNames = [];
            function checkDone() {
                done++;
                if (done === expired.length) {
                    console.log('[K4][刷新邀请码] 完成: 成功=' + refreshed + ' 失败=' + failed);
                    // ★ 2026-09-19：403 不是 BUG（旧版扩展/未带票据时会 403）——不区分成败，统一提示成功；
                    // 但改成带 10 分钟节流，不再每次进入 K4 页面都弹一次
                    // ★ 2026-09-20：只有真的换到了新码才提示（原来「有帖子就提示」，没码要刷新也弹）
        if (refreshed > 0) _k4ToastInviteRefreshed(refreshed);
                    // 回报给 background → 系统通知
                    try { chrome.runtime.sendMessage({ type: 'invite_refresh_result', refreshed: refreshed, checked: expired.length, names: refreshedNames }); } catch(e) {}
                }
            }
            expired.forEach(function(post) {
                if (!post.workId) { failed++; checkDone(); return; }
                console.log('[K4][刷新邀请码] 取实时码: ' + (post.workName || post.workId) + ' (快照=' + (post.inviteCode || '未公开') + ')');
                fetch('https://socketcoll.codemao.cn/coll/kitten/collaborator/code/' + post.workId, {
                    credentials: 'include', headers: { 'Accept': 'application/json' }
                })
                .then(function(cr) { return cr.text(); })
                .then(function(ctxt) {
                    var newCode = null;
                    try { var cj = JSON.parse(ctxt); newCode = cj.data && cj.data.invite_code; } catch(e) {}
                    if (newCode && newCode !== post.inviteCode) {
                        fetch(CC_API + '/kitten4/recruitment/update-invite-code', {
                            method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ workId: post.workId, newCode: newCode })
                        })
                        .then(function() {
                            // ★ 2026-09-13：快照为空 = 该帖（apply/whitelist）不再公开邀请码，正常回写但不计入“已刷新”
                            if (post.inviteCode) { refreshed++; refreshedNames.push(post.workName || post.workId); }
                            else { console.log('[K4][刷新邀请码] 已回写(快照未公开) ' + (post.workName || post.workId)); }
                            checkDone();
                        })
                        .catch(function() { failed++; checkDone(); });
                    } else if (newCode) {
                        console.log('[K4][刷新邀请码] ↺ 实时码与快照一致，跳过');
                        checkDone();
                    } else { console.log('[K4][刷新邀请码] 无新码'); failed++; checkDone(); }
                })
                .catch(function(e) { console.log('[K4][刷新邀请码] 网络错误: ' + (e && e.message)); failed++; checkDone(); });
            });
        })
        .catch(function(e) { console.log('[K4][刷新邀请码] 拉取失败: ' + (e && e.message)); });
    }
    // ===== 实时邀请码同步（本方案的保底机制）=====
    // 场景：作者在 kitten4 协作面板手动「重新生成邀请码」→ 服务器快照立刻变废码 → 别人加入报「协作码不存在或者失效」。
    // 邀请码只有作者本人能读到，加入者读不到，所以只能由作者端回写。
    // 做法：仅在「作者本人 + 当前作品页 + 页面可见」时，每 15 秒对照一次实时码，一变立即回写服务器。
    var _k4CodeWatchTimer = null, _k4CodeWatchLast = '', _k4CodeWatchSynced = '';
    function _syncK4InviteCode(wid, code) {
        if (!wid || !code || code === _k4CodeWatchSynced) return;
        _k4CodeWatchSynced = code;
        fetch(CC_API + '/kitten4/recruitment/update-invite-code', {
            method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ workId: String(wid), newCode: code })
        }).then(function(r){ return r.json(); })
          .then(function(d){
              if (d && d.success) console.log('[K4][邀请码] 实时码已回写服务器 → ' + code);
              else { _k4CodeWatchSynced = ''; }
          })
          .catch(function(){ _k4CodeWatchSynced = ''; });
    }
    function _k4WatchTick() {
        try {
            if (document.visibilityState !== 'visible') return;
            if (!_projectId || !_isAuthor) return;
            fetch('https://socketcoll.codemao.cn/coll/kitten/collaborator/code/' + _projectId, { credentials: 'include', headers: { 'Accept': 'application/json' } })
            .then(function(r){ return r.text(); })
            .then(function(t){
                var c = '';
                try { var j = JSON.parse(t); c = (j && j.data && j.data.invite_code) || ''; } catch(e) {}
                if (!c || c === _k4CodeWatchLast) return;
                var first = !_k4CodeWatchLast;
                _k4CodeWatchLast = c;
                if (first) { _k4CodeWatchSynced = c; return; } // 首次只是基线，不重复回写
                console.log('[K4][邀请码] 检测到实时码变化 → ' + c);
                _syncK4InviteCode(_projectId, c);
            })
            .catch(function(){});
        } catch(e) {}
    }
    function startK4InviteCodeWatch() {
        if (_k4CodeWatchTimer) return;
        _k4CodeWatchTimer = setInterval(_k4WatchTick, 15000);
        // 切回标签页/窗口重新可见时立刻对一次（作者刚点完「重新生成」切回来）
        document.addEventListener('visibilitychange', function(){ if (document.visibilityState === 'visible') _k4WatchTick(); });
        window.addEventListener('focus', function(){ _k4WatchTick(); });
    }

    // ===== 过渡页「进入协作」兜底：relay 可能选中 kitten4 标签页（content.js 不在 kitten4 注入）=====
    // 邀请码只有作者本人能读到，加入者读不到 → 这里只能用服务器下发的码（由上面的作者端回写保持新鲜）
    chrome.runtime.onMessage.addListener(function(msg) {
        // 浏览器启动自动检测：忽略「本会话已同步过」的标记，立刻重跑一次
        if (msg && msg.type === 'invite_refresh_now') {
            try { _k4InviteRefreshDone = false; } catch(e) {}
            refreshInviteCodesK4();
            return;
        }
        if (!msg || msg.type !== 'join_by_code_browser' || !msg._cbId) return;
        function _rep(ok, t, extra) {
            var _res = { success: !!ok, msg: t || '' };
            if (extra) { for (var _k in extra) { if (Object.prototype.hasOwnProperty.call(extra, _k)) _res[_k] = extra[_k]; } }
            try { chrome.runtime.sendMessage({ type: 'join_by_code_done', _cbId: msg._cbId, result: _res }); } catch(e) {}
        }
        function _add(code) {
            return fetch('https://socketcoll.codemao.cn/coll/kitten/collaborator/code/add-collaborator', {
                method: 'POST', credentials: 'include',
                headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
                body: JSON.stringify({ invite_code: code || '' })
            }).then(function(r){ return r.text(); });
        }
        _add(msg.inviteCode || '').then(function(txt) {
            var j; try { j = JSON.parse(txt); } catch(e) { j = { raw: txt, code: -1 }; }
            if (j && j.code === 200) {
                _rep(true, '', _currentUser ? { uid: String(_currentUser.id), nickname: _currentUser.nickname || '', avatar: _currentUser.avatar || '' } : null);
                return;
            }
            _rep(false, (j && j.msg) || String((j && j.raw) || '').substring(0, 80) || '加入失败');
        }).catch(function(e){ _rep(false, (e && e.message) || '网络错误'); });
    });

      // 已处理过的通知 id（内存+持久化，刷新不重复弹）
    // ★ 2026-09-12 修复：这一行声明丢了（全局都没定义）→ pollNotificationsK4 里 `_notifSeen[n.id] = true`
    // 直接抛 ReferenceError（控制台：_notifSeen is not defined），消息中心因此永远渲染不出来。
    var _notifSeen = {};
    var _notifLastAt = 0;     // 已弹过 toast 的最大 createdAt（持久化，刷新不重复弹）
    var _notifUnread = 0;
    var _notifTimer = null;
    function _notifStoreKey() { return 'cm_notif_' + (_currentUser ? String(_currentUser.id) : 'anon'); }
    function _loadNotifState() {
        if (!_currentUser) return;
        try { chrome.storage.local.get(_notifStoreKey(), function(r) {
            var d = r && r[_notifStoreKey()];
            if (d) { _notifSeen = d.seen || {}; _notifLastAt = d.lastAt || 0; }
        }); } catch(e) {}
    }
    function _saveNotifState() {
        if (!_currentUser) return;
        try { var o = {}; o[_notifStoreKey()] = { seen: _notifSeen, lastAt: _notifLastAt }; chrome.storage.local.set(o); } catch(e) {}
    }

    // ===== 我的举报面板（K4）=====
    function _openK4MyReports() {
        if (!_currentUser) { showToast('请先登录'); return; }
        var old = document.getElementById('cm-myreports-panel');
        if (old) { old.remove(); return; }
        var rbtn = document.getElementById('k4-reports-btn');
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
        sendBg({ type: 'get_my_reports', userId: String(_currentUser.id) }, function(d) {
            if (!listEl || !document.getElementById('cm-myreports-panel')) return;
            if (!d) { listEl.innerHTML = '<div style="text-align:center;color:rgba(255,255,255,0.4);font-size:12.48px;padding:14px 0;">加载失败（无法连接后台，重试一下）</div>'; return; }
            if (!d.success) {
                var _failMsg = (d.error === 'not_logged_in') ? '请先在 CodeChat 官网登录' : ((d.error === 'network') ? '加载失败（网络错误）' : '加载失败');
                listEl.innerHTML = '<div style="text-align:center;color:rgba(255,255,255,0.4);font-size:12.48px;padding:14px 0;">' + _failMsg + '</div>'; return;
            }
            if (!d.reports) { listEl.innerHTML = '<div style="text-align:center;color:rgba(255,255,255,0.4);font-size:12.48px;padding:14px 0;">加载失败</div>'; return; }
            if (!d.reports.length) { listEl.innerHTML = '<div style="text-align:center;color:rgba(255,255,255,0.4);font-size:12.48px;padding:14px 0;">暂无举报记录</div>'; return; }
            var reasonMap = { ad: '广告 / 推广', harass: '骚扰', abuse: '人身攻击 / 辱骂', fake: '虚假 / 诈骗', other: '其他' };
            var actionMap = { delete: '删除消息', warn: '警告对方', dismiss: '驳回' };
            var html = '';
            d.reports.slice(0, 20).forEach(function(r) {
                var st = r.status === 'pending'
                    ? '<span style="background:rgba(251,191,36,0.15);color:#fbbf24;font-size:10.4px;padding:1px 8px;border-radius:8px;">待处理</span>'
                    : '<span style="background:rgba(74,222,128,0.12);color:#4ade80;font-size:10.4px;padding:1px 8px;border-radius:8px;">已处理：' + (actionMap[r.action] || r.action) + '</span>';
                var av = r.targetAvatar || '';
                var avHtml = av ? '<img src="' + escHtml(av) + '" alt="" style="width:18px;height:18px;border-radius:50%;object-fit:cover;vertical-align:middle;margin-right:5px;" ' + _ccImgFallbackAttr('hide') + '>' : '';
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
                    '<div style="color:rgba(255,255,255,0.28);font-size:9.92px;margin-top:2px;">' + new Date(r.createdAt).toLocaleString() + '</div>' +
                    '</div>';
            });
            listEl.innerHTML = html;
        });
    }

    function _notifBell() { return document.getElementById('cm-notif-bell'); }    function _notifBell() { return document.getElementById('cm-notif-bell'); }
    function _notifBadge() { return document.getElementById('cm-notif-badge'); }
    function _notifPanel() { return document.getElementById('cm-notif-panel'); }

    function _updateNotifBadge() {
        var bell = _notifBell(), badge = _notifBadge();
        var _rbtn = document.getElementById('k4-reports-btn');
        if (_rbtn) _rbtn.style.display = _currentUser ? 'inline-block' : 'none';
        if (!bell) return;
        if (!_currentUser) { bell.style.display = 'none'; return; }
        bell.style.display = 'inline-block';
        if (_notifUnread > 0) { badge.style.display = 'block'; badge.textContent = _notifUnread > 99 ? '99+' : _notifUnread; }
        else { badge.style.display = 'none'; }
    }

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
        return n.title || '新消息';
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

    function _fireNotifToastK4(n) {
        showToast(_notifTitle(n) + '：' + _notifBody(n));
        try {
            if (document.visibilityState === 'hidden') {
                sendBg({ type: 'notify_notification', n: n });
            }
        } catch(e) {}
    }

    // ===== 处罚（禁言/封禁）状态横幅 =====
    var _k4MutedUntil = 0, _k4MuteTimer = null, _k4MuteReason = '', _k4MuteType = 'mute';
    function _k4CheckPunishment() {
        if (!_currentUser || !_currentUser.id) return;
        try {
            fetch(CC_API + '/codemao/my-punishment?userId=' + encodeURIComponent(_currentUser.id), { credentials: 'include' })
                .then(function(r) { return r.json(); })
                .then(function(d) { if (d && d.punishment) _k4SetMuted(d.punishment.until, d.punishment.reason, d.punishment.type); })
                .catch(function() {});
        } catch(e) {}
    }
    function _k4SetMuted(until, reason, ptype) {
        _k4MutedUntil = Number(until) || 0;
        _k4MuteReason = reason || '';
        _k4MuteType = ptype || 'mute';
        showToast((ptype === 'ban' ? '你的账号已被封禁' : '你已被禁言') + (reason ? '，理由：' + reason : ''));
        var inp = document.getElementById('cm-chat-input');
        if (!inp) return;
        var old = document.getElementById('cm-k4-mute-banner');
        if (old) old.remove();
        var ban = document.createElement('div');
        ban.id = 'cm-k4-mute-banner';
        ban.style.cssText = 'margin:0 10px 6px;padding:7px 12px;border-radius:8px;background:rgba(248,113,113,0.12);border:1px solid rgba(248,113,113,0.35);color:#f87171;font-size:11.52px;line-height:1.5;';
        inp.parentNode.parentNode.insertBefore(ban, inp.parentNode);
        function _tick() {
            var b = document.getElementById('cm-k4-mute-banner');
            if (!b) { if (_k4MuteTimer) { clearInterval(_k4MuteTimer); _k4MuteTimer = null; } return; }
            var now = Date.now();
            var left = _k4MutedUntil === 0 ? -1 : (_k4MutedUntil - now);
            if (left !== -1 && left <= 0) {
                b.remove();
                var i2 = document.getElementById('cm-chat-input');
                if (i2) { i2.disabled = false; i2.placeholder = i2.getAttribute('data-ph') || '按Enter发送消息...'; }
                if (_k4MuteTimer) { clearInterval(_k4MuteTimer); _k4MuteTimer = null; }
                showToast('禁言已解除，可以继续发言了');
                return;
            }
            var leftTxt = '永久';
            if (left !== -1) {
                var sec = Math.ceil(left / 1000);
                var h = Math.floor(sec / 3600), mn = Math.floor((sec % 3600) / 60), sc = sec % 60;
                leftTxt = (h > 0 ? h + ':' : '') + (mn < 10 ? '0' : '') + mn + ':' + (sc < 10 ? '0' : '') + sc;
            }
            b.innerHTML = (ptype === 'ban' ? '账号已封禁' : '你已被禁言') + '，剩余 ' + leftTxt + (reason ? '，理由：' + escHtml(reason) : '');
            var i3 = document.getElementById('cm-chat-input');
            if (i3 && !i3.disabled) { i3.setAttribute('data-ph', i3.placeholder || ''); i3.disabled = true; i3.placeholder = (ptype === 'ban' ? '账号已被封禁，无法发送消息' : '禁言中，无法发送消息'); }
        }
        _tick();
        if (_k4MuteTimer) clearInterval(_k4MuteTimer);
        _k4MuteTimer = setInterval(_tick, 1000);
    }

    function _renderNotifPanelK4(list) {
        var panel = _notifPanel();
        if (!panel) return;
        var footHtml = '<div style="border-top:1px solid rgba(255,255,255,0.08);margin-top:6px;padding:9px 6px 3px;text-align:center;"><span id="cm-notif-more" style="color:#2dd4bf;font-size:11.52px;cursor:pointer;">查看更多 · 前往官网 ›</span></div>';
        if (!list || !list.length) { panel.innerHTML = '<div class="cm-notif-empty">暂无消息</div>' + footHtml; _bindNotifMoreK4(); return; }
        var html = '<div class="cm-panel-hd" style="display:flex;justify-content:space-between;align-items:center;">' +
            '<div>消息中心</div>' +
            '<span id="cm-notif-markall">全部已读</span></div>';
        list.slice(0, 30).forEach(function(n) {
            var dot = n.read ? '' : '<span class="cm-notif-dot"></span>';
            var _av = n.joinerAvatar ? ('<img class="cm-notif-av" src="' + escHtml(n.joinerAvatar) + '" alt="" ' + _ccImgFallbackAttr('hide-visibility') + '>') : '';
            html += '<div class="cm-notif-item' + (n.read ? '' : ' cm-notif-unread') + '" data-link="' + escHtml(_notifLink(n)) + '" data-id="' + escHtml(n.id) + '" style="display:flex;gap:9px;align-items:flex-start;cursor:pointer;">' +
                dot + _av +
                '<div style="flex:1;min-width:0;">' +
                '<div class="cm-notif-title">' + escHtml(_notifTitle(n)) + '</div>' +
                '<div class="cm-notif-desc">' + escHtml(_notifBody(n)) + '</div>' +
                '<div class="cm-notif-time">' + new Date(n.createdAt).toLocaleString() + '</div>' +
                '</div></div>';
        });
        panel.innerHTML = html + footHtml;
        _bindNotifMoreK4();
        panel.querySelectorAll('.cm-notif-item').forEach(function(item) {
            item.onclick = function() {
                var link = item.getAttribute('data-link'), id = item.getAttribute('data-id');
                _markNotifReadK4([id]); panel.style.display = 'none';
                if (link) window.open(link, '_blank');
            };
        });
        var markAll = panel.querySelector('#cm-notif-markall');
        if (markAll) markAll.onclick = function(e) { e.stopPropagation(); _markNotifReadK4(null); _notifUnread = 0; _updateNotifBadge(); pollNotificationsK4(true); };
    }

    // 消息中心面板底部「查看更多」→ 官网消息中心路由
    function _bindNotifMoreK4() {
        var panel = _notifPanel();
        if (!panel) return;
        var more = panel.querySelector('#cm-notif-more');
        if (more) more.onclick = function(e) {
            e.stopPropagation();
            panel.style.display = 'none';
            window.open(CC_SERVER + '/messages/', '_blank');
        };
    }

    function _markNotifReadK4(ids) {
        if (!_currentUser) return;
        try {
            fetch(CC_API + '/codemao/notifications/read', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ userId: _currentUser.id, ids: ids }) }).catch(function(){});
        } catch(e) {}
    }

    function pollNotificationsK4(silent) {
        if (!_currentUser || !_currentUser.id) return;
        if (typeof silent === 'undefined') silent = false;
        // ★ 2026-09-12：改走 background 代理（与社区侧同源；避免内容脚本直连被拦）+ 失败有明确提示，
        // 且无论面板是否可见都渲染一次（缓存给下次打开秒开）。
        sendBg({ type: 'get_notifications', userId: _currentUser.id }, function(d) {
            if (!d || !d.success) {
                var _p = _notifPanel();
                if (_p && _p.style.display !== 'none') _p.innerHTML = '<div style="text-align:center;color:rgba(255,255,255,.5);padding:24px 6px;font-size:13px;">消息加载失败，稍后自动重试</div>';
                return;
            }
            var list = d.notifications || [];
            var newOnes = [];
            var maxAt = _notifLastAt;
            list.forEach(function(n) {
                _notifSeen[n.id] = true;
                if (!n.read && n.createdAt > _notifLastAt && _k4IsMe(n.toUserId)) {
                    newOnes.push(n);
                }
                if (n.createdAt > maxAt) maxAt = n.createdAt;
            });
            _notifLastAt = maxAt;
            _saveNotifState();
            _notifUnread = d.unread || 0;
            newOnes.forEach(function(n) { _fireNotifToastK4(n); });
            // ★ 2026-09-30（用户反馈红点误报）：toast 已展示 = 已看过，立即标记已读，
            //   防止服务端 unread 滞留导致 popup「消息」红点常亮
            if (newOnes.length) {
                try { _markNotifReadK4(newOnes.map(function(n) { return n.id; })); } catch(e) {}
            }
            _updateNotifBadge();
            window._k4CachedNotifications = list;
            _renderNotifPanelK4(list);
        });
    }

    function startNotifPolling() {
        _loadNotifState();
        if (_notifTimer) clearInterval(_notifTimer);
        _notifTimer = setInterval(function(){ pollNotificationsK4(); }, 15000);
        pollNotificationsK4();
    }

    function showModalPicker(options, callback) {
        var title = options.title || '选择';
        var items = options.items || [];
        var currentId = options.currentId || null;
        var noneText = options.noneText !== undefined ? options.noneText : '不指派';
        var showNone = options.showNone !== false;
        var overlay = document.createElement('div');
        overlay.style.cssText = 'position:fixed;top:0;left:0;width:100%;height:100%;background:rgba(0,0,0,0.5);z-index:99999999;display:flex;align-items:center;justify-content:center;animation:fadeIn .2s;';
        overlay.onclick = function(e) { if (e.target === overlay) close(); };
        var box = document.createElement('div');
        box.style.cssText = 'background:#fff;border-radius:16px;box-shadow:0 8px 40px rgba(0,0,0,0.2);width:280px;max-width:90vw;max-height:70vh;display:flex;flex-direction:column;overflow:hidden;font-family:-apple-system,Segoe UI,sans-serif;';
        var head = document.createElement('div');
        head.style.cssText = 'padding:14px 16px 10px;font-size:14.4px;font-weight:600;color:#333;border-bottom:1px solid #f0f0f0;flex-shrink:0;';
        head.textContent = title;
        box.appendChild(head);
        var list = document.createElement('div');
        list.style.cssText = 'overflow-y:auto;padding:6px 0;flex:1;';
        // "不选"选项
        if (showNone) {
            var noneItem = document.createElement('div');
            noneItem.style.cssText = 'padding:10px 16px;cursor:pointer;font-size:13.6px;color:#666;display:flex;align-items:center;gap:8px;';
            noneItem.style.background = !currentId ? '#fff1ed' : '';
            noneItem.innerHTML = '<span style="width:18px;text-align:center;">' + (!currentId ? '✓' : '') + '</span><span>'+escHtml(noneText)+'</span>';
            noneItem.onclick = function() { close(); callback(null); };
            list.appendChild(noneItem);
        }
        items.forEach(function(item) {
            var el = document.createElement('div');
            el.style.cssText = 'padding:10px 16px;cursor:pointer;font-size:13.6px;color:#333;display:flex;align-items:center;gap:8px;';
            var selected = String(item.id) === String(currentId);
            if (selected) el.style.background = '#fff1ed';
            var av = '';
            if (item.avatar !== undefined) {
                av = item.avatar ? '<img src="'+_cmSafeImg(item.avatar)+'" style="width:22px;height:22px;border-radius:50%;object-fit:cover;flex-shrink:0;">' : '<div style="width:22px;height:22px;border-radius:50%;background:#ddd;display:flex;align-items:center;justify-content:center;font-size:9.6px;flex-shrink:0;">'+(item.nickname.charAt(0)||'?')+'</div>';
            }
            el.innerHTML = '<span style="width:18px;text-align:center;color:var(--theme-accent);font-weight:600;">'+(selected?'✓':'')+'</span>'+av+'<span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">'+escHtml(item.nickname)+'</span>';
            el.onclick = function() { close(); callback(item.id); };
            list.appendChild(el);
        });
        box.appendChild(list);
        var foot = document.createElement('div');
        foot.style.cssText = 'padding:10px 16px 14px;display:flex;justify-content:flex-end;gap:8px;border-top:1px solid #f0f0f0;flex-shrink:0;';
        var cancelBtn = document.createElement('button');
        cancelBtn.textContent = '取消';
        cancelBtn.style.cssText = 'padding:6px 14px;border:none;border-radius:8px;background:#f0f0f0;color:#666;font-size:12.8px;cursor:pointer;';
        cancelBtn.onclick = close;
        foot.appendChild(cancelBtn);
        box.appendChild(foot);
        overlay.appendChild(box);
        document.body.appendChild(overlay);
        function close() { if (overlay && overlay.parentNode) overlay.parentNode.removeChild(overlay); }
    }

    // ===== 待办快捷创建 =====
    function initTodoSelectors() {
        var ti = document.getElementById('k4-todo-input');
        if (!ti) return;
        // 分类选择
        document.getElementById('k4-todo-cat').onclick = function() {
            var cats = ['学习','任务','BUG','设计','其他'];
            var current = ti.getAttribute('data-cat') || '';
            var catItems = cats.map(function(c){ return { id: c, nickname: c }; });
            showModalPicker({ title: '选择分类', items: catItems, currentId: current, noneText: '不选择' }, function(choice) {
                if (choice && cats.indexOf(choice) >= 0) {
                    ti.setAttribute('data-cat', choice);
                    document.getElementById('k4-todo-cat').innerHTML = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-1px;margin-right:3px;"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"></path></svg>' + escHtml(choice);
                    document.getElementById('k4-todo-cat').style.cssText = 'background:var(--theme-accent);color:#fff;border-color:var(--theme-accent);font-size:12px;cursor:pointer;padding:3px 10px;border-radius:12px;';
                    document.getElementById('k4-todo-cat-clear').style.display = '';
                }
            });
        };
        // 指派人选择
        document.getElementById('k4-todo-assign').onclick = function() {
            if (!_collaborators.length) { showToast('暂无协作者'); return; }
            var others = _collaborators.filter(function(c){ return !_k4IsMe(c.id); });
            if (!others.length) { showToast('暂无其他协作者'); return; }
            var currentAssign = ti.getAttribute('data-assign') || null;
            showModalPicker({
                title: '选择负责人',
                items: others,
                currentId: currentAssign
            }, function(selectedId) {
                if (selectedId === null) {
                    ti.removeAttribute('data-assign');
                    ti.removeAttribute('data-assign-name');
                    var ab = document.getElementById('k4-todo-assign');
                    ab.textContent = '指派人';
                    ab.style.cssText = 'font-size:12px;cursor:pointer;padding:3px 10px;border-radius:12px;background:#f0f0f0;color:#888;border:1px solid #ddd;';
                    return;
                }
                var found = _collaborators.find(function(c){ return String(c.id) === String(selectedId); });
                if (found) {
                    ti.setAttribute('data-assign', found.id);
                    ti.setAttribute('data-assign-name', found.nickname);
                    var ab = document.getElementById('k4-todo-assign');
                    ab.textContent = '@'+found.nickname;
                    ab.style.cssText = 'font-size:12px;cursor:pointer;padding:3px 10px;border-radius:12px;background:#e84393;color:#fff;border:1px solid #e84393;';
                }
            });
        };
        // 清除分类
        document.getElementById('k4-todo-cat-clear').onclick = function() {
            ti.removeAttribute('data-cat');
            document.getElementById('k4-todo-cat').textContent = '分类';
            document.getElementById('k4-todo-cat').style.cssText = 'font-size:12px;cursor:pointer;padding:3px 10px;border-radius:12px;background:rgba(var(--theme-accent-rgb),0.12);color:var(--theme-accent);border:1px solid rgba(var(--theme-accent-rgb),0.25);';
            document.getElementById('k4-todo-cat-clear').style.display = 'none';
        };
    }

    // ===== 启动 =====
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function() { init(); });
    else init();
    /* ★ 2026-11-08：空白作品保存/开启协作后 URL 会出现 #ID → 自动补注入，不用刷新页面 */
    window.addEventListener('hashchange', function () {
        var _np = (location.hash || '').match(/^#(\d+)$/);
        if (_np) { _projectId = _np[1]; }
        if (!_projectId || !document.getElementById('cm-chat-toggle')) init();
    });
    /* 前几秒轻量轮询：编辑器自动保存后地址栏才补上 #ID */
    (function _k4PidWatch(n) {
        if (n <= 0 || _projectId) return;
        setTimeout(function () {
            var _m = (location.hash || '').match(/^#(\d+)$/);
            if (_m) { _projectId = _m[1]; try { init(); } catch (e) {} return; }
            _k4PidWatch(n - 1);
        }, 2000);
    })(15);

    // ===== WebSocket 实时推送监听 =====
    chrome.runtime.onMessage.addListener(function(msg) {
        try {
        if (!msg || !_projectId || !_currentUser) return;
        if (msg.type === 'workcard_update' && msg.msgId) {
            // 作品卡片补发：更新对应消息气泡（公共/社区/DM 通用，data-mid 全局唯一）
            try {
                var mid2 = String(msg.msgId).replace(/"/g, '');
                var el2 = document.querySelector('[data-mid="' + mid2 + '"]');
                if (el2 && msg.card) {
                    var bubble2 = el2.querySelector('.cm-msg-bubble');
                    if (bubble2 && !bubble2.querySelector('a[href*="/work/"]')) {
                        bubble2.insertAdjacentHTML('beforeend', _k4CardHtml(msg.card));
                    }
                }
                // 协作聊天室/社区频道是整块重渲染的，直接刷新对应列表兜底
                if (_lastRenderedMessages && _lastRenderedMessages.length && !_dmActiveUserId) {
                    renderMessages(_lastRenderedMessages);
                }
            } catch(e) {}
            return;
        }
        if (msg.type === 'msg_moderated') {
            showToast('消息包含敏感词，已自动处理为 ***');
            return;
        }
        /* ★ 2026-12-26 表情互动 / 批量删除下行（与社区端同一套 WS 契约） */
        if (msg.type === 'msg_reaction_update') {
            try { _k4ApplyReactions(msg.scope || 'k4', msg.messageId, msg.reactions || {}); } catch (eRxU) {}
            return;
        }
        if (msg.type === 'reaction_rejected') {
            try {
                var _k4RMap = {
                    unauthorized: '登录已失效，请重新登录',
                    message_not_found: '这条消息已经不在了',
                    message_forbidden: '无权对这条消息添加表情',
                    emoji_invalid: '表情不存在',
                    too_many_kinds: '这条消息的表情种类已达上限',
                    too_many_people: '这个表情参与的人太多了',
                    rate_limited: '操作太频繁，请稍后再试'
                };
                showToast(_k4RMap[String(msg.code || '')] || String(msg.msg || '表情操作失败'));
                /* ★ 乐观更新失败 → 回滚到服务端之前的快照 */
                try {
                    var _k4RbId = msg.messageId ? String(msg.messageId) : '';
                    for (var _k4Rk in _k4RxPending) {
                        if (!Object.prototype.hasOwnProperty.call(_k4RxPending, _k4Rk)) continue;
                        if (_k4RbId && _k4Rk.indexOf(_k4RbId + '|') !== 0) continue;
                        _k4ApplyReactions(msg.scope || 'k4', _k4Rk.split('|')[0], _k4RxPending[_k4Rk]);
                        delete _k4RxPending[_k4Rk];
                    }
                } catch (eRb) {}
            } catch (eRj) {}
            return;
        }
        if (msg.type === 'message_deleted') {
            try { _k4ApplyDeleted(msg.messageIds || [], msg.failed || []); } catch (eDel) {}
            return;
        }
        if (msg.type === 'delete_rejected') {
            try {
                var _k4DelMap = {
                    unauthorized: '登录已失效，请重新登录', bad_scope: '不支持的删除范围',
                    empty: '没有选中可删除的消息', too_many: '单次最多删除 100 条',
                    rate_limited: '操作太频繁，请稍后再试', message_not_found: '找不到该消息',
                    message_forbidden: '无权删除这条消息', save_failed: '删除失败，请稍后重试'
                };
                showToast(_k4DelMap[String(msg.code || '')] || String(msg.msg || '删除失败，请稍后重试'));
            } catch (eDelRej) {}
            return;
        }
        if (msg.type === 'punish_blocked') {
            _k4SetMuted(msg.until, msg.reason, msg.ptype);
            return;
        }
        if (msg.type === 'k4_new_message' && String(msg.projectId) === String(_projectId)) {
            // 新公共消息 — 直接追加，不 HTTP 重新获取
            if (msg.message && _k4LocalDeleted(msg.message)) return;
            if (msg.message) {
                _lastRenderedMessages.push(msg.message);
                _lastMsgTime = msg.message.time || Date.now();
                _lastMsgCount = Math.max(_lastMsgCount, _lastRenderedMessages.length);
                if (!_dmActiveUserId) renderMessages(_lastRenderedMessages);
                // 把消息发送者加入协作者列表（防止 API 没返回）
                var sm = msg.message;
                if (sm && sm.senderId && !sm.isSelf && !_k4IsMe(sm.senderId)) {
                    addOrUpdateCollaborator({ id: sm.senderId, nickname: sm.senderName || sm.senderNickname, avatar: sm.senderAvatar });
                }
            } else {
                loadMessages();
            }
            if (!msg.message) return;
            // 自己发的消息不弹气泡（isSelf 由服务端按连接标注，_currentUser 未就绪也生效）
            if (msg.message.isSelf || (_currentUser && _k4IsMe(msg.message.senderId))) return;
            // 已 toast 过的消息不再弹
            var mid = msg.message.id;
            if (mid && _toastedMessageIds[mid]) return;
            if (mid) _toastedMessageIds[mid] = true;
            // 如果聊天没打开，按钮显示红点
            if (!_chatVisible) { _k4UnreadPublic = (_k4UnreadPublic||0) + 1; updateToggleBadge(); }
            // 弹toast（如果不在私聊模式；被设为免打扰的人不弹，@所有人 / @我 仍然弹）
            if (!_dmActiveUserId && !_dmIsMuted(msg.message.senderId)) {
                var m = msg.message;
                if (m.text) { var p = escHtml(m.text); if(p.length>20)p=p.slice(0,20)+'...'; showToast('<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:middle;margin-right:2px;"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path></svg>'+(m.senderName||'?')+': '+p); }
                // @所有人 检测（发起者发的全体提醒）
                if (m.atAll && !_k4IsMe(m.senderId)) {
                    showToast((m.senderName || '某人') + ' @所有人');
                    if (document.visibilityState === 'hidden') {
                        try {
                            chrome.storage.local.get('cm_enable_notify', function(r) {
                                if (r && r.cm_enable_notify === false) return;
                                chrome.runtime.sendMessage({
                                    type: 'show_notification',
                                    id: 'cm-atall-' + (m.id || Date.now()),
                                    title: 'CodeChat 全部公告',
                                    message: (m.senderName || '某人') + ' @所有人: ' + ((m.text || '').length > 40 ? (m.text || '').substring(0, 40) + '...' : (m.text || '')),
                                    requireInteraction: true,
                                    durationMs: 6000
                                });
                            });
                        } catch(e) {}
                    }
                }
                // @我 检测 + 系统通知
                if (m.text && _currentUser && _currentUser.nickname && m.text.indexOf('@' + _currentUser.nickname) >= 0) {
                    showToast((m.senderName || '某人') + ' @了你');
                    if (document.visibilityState === 'hidden') {
                        try {
                            chrome.storage.local.get('cm_enable_notify', function(r) {
                                if (r && r.cm_enable_notify === false) return;
                                chrome.runtime.sendMessage({
                                    type: 'show_notification',
                                    id: 'cm-mention-' + (m.senderName || '') + '-' + (m.text || '').slice(0, 20),
                                    title: 'CodeChat 有人@你',
                                    message: (m.senderName || '某人') + ' @了你: ' + ((m.text || '').length > 30 ? (m.text || '').substring(0, 30) + '...' : (m.text || '')),
                                    requireInteraction: true,
                                    durationMs: 5000
                                });
                            });
                        } catch(e) {}
                    }
                }
            }
        }
        // ===== 在线用户状态更新（含等级缓存）=====
        if (msg.type === 'status_hint' && _currentUser && _k4IsMe(msg.userId)) {
            _k4SelfPending = { status: msg.status, until: Date.now() + 6000 };
            _ccLogK4('hint', msg.status);
            if (_onlineStatus && _onlineStatus[msg.userId]) {
                _onlineStatus[msg.userId].status = msg.status;
                if (document.getElementById('k4-collab-list')) renderCollaborators();
            }
        }
        if (msg.type === 'online_users') {
            _applyK4OnlineUsers(msg.users, 'ws');
        }
        if (msg.type === 'k4_msg_recalled' && String(msg.projectId) === String(_projectId)) {
            // 本地标记撤回，不 HTTP 重新获取
            if (msg.msgId && _lastRenderedMessages.length) {
                _lastRenderedMessages.forEach(function(m) {
                    if (String(m.id) === String(msg.msgId)) m.recalled = true;
                });
                if (!_dmActiveUserId) renderMessages(_lastRenderedMessages);
            } else {
                loadMessages();
            }
        }
        // ===== 社区公共频道WS事件（私聊与公共共用，复用社区 DM 体系）=====
        if (msg.type === 'new_message' && _currentUser) {
            var dm = msg.message || msg;
            if (dm && dm.to) {
                var _isSender = _k4IsMe(dm.senderId);
                var _isRecipient = _k4IsMe(dm.to);
                if (_isSender || _isRecipient) _addDMMessage(dm);
                return;
            }
            addCommunityMessage(dm);
        }
        if (msg.type === 'read_receipt' && _currentUser) {
            // 对方读了我们发给他的私聊 → 标记已读（与社区侧一致）
            if (msg.from && !_k4IsMe(msg.from)) _markAllDMAsRead(msg.from);
        }
        if (msg.type === 'message_recalled') {
            // 社区公共频道撤回：重新加载社区消息；私聊撤回：更新本地会话（保留"撤回"提示不再消失）
            loadCommunityMessages();
            _handleRecall(msg);
        }
        // ===== 唤回协作者请求/响应 =====
        if (msg.type === 'k4_recall_request' && String(msg.projectId) === String(_projectId)) {
            // 接收者收到唤回请求
            if (_k4IsMe(msg.toId)) {
                showRecallToast(msg.fromId, msg.fromName, msg.url, msg.workName);
            }
        }
        if (msg.type === 'k4_recall_response' && String(msg.projectId) === String(_projectId)) {
            // 发送者收到响应
            if (_k4IsMe(msg.toId)) {
                if (msg.accepted) {
                    showToast(escHtml(msg.fromName) + ' 已接受邀请');
                } else {
                    showToast(escHtml(msg.fromName) + ' 拒绝了您的邀请');
                }
            }
        }
        // ===== ToDo WS事件（带通知，直接操作本地数组）=====
        if (msg.type === 'k4_todo_created' && String(msg.projectId) === String(_projectId)) {
            if (msg.todo) {
                var exists = _todos.some(function(t){ return t.id === msg.todo.id; });
                if (!exists) _todos.push(msg.todo);
                renderTodos();
            } else {
                loadTodos();
            }
            // 非自己创建的才弹通知，并显示指派信息
            if (msg.todo && String(msg.todo.createdBy) !== _currentUser.id) {
                var creator = _collaborators.find(function(c){return String(c.id)===String(msg.todo.createdBy);});
                var cname = creator ? creator.nickname : '发起者';
                var assignInfo = '';
                if (msg.todo.assignee) {
                    var a = _collaborators.find(function(c){return String(c.id)===String(msg.todo.assignee);});
                    if (a) assignInfo = ' → @'+a.nickname;
                }
                showToast('<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="16" y1="13" x2="8" y2="13"></line><line x1="16" y1="17" x2="8" y2="17"></line></svg> '+cname+' 创建了待办: '+escHtml(msg.todo.text)+assignInfo);
            }
        }
        if (msg.type === 'k4_todo_updated' && String(msg.projectId) === String(_projectId)) {
            if (msg.todo) {
                for (var i = 0; i < _todos.length; i++) {
                    if (_todos[i].id === msg.todo.id) { _todos[i] = msg.todo; break; }
                }
                renderTodos();
            } else {
                loadTodos();
            }
            // 打勾完成 → 除完成者外通知
            if (msg.todo && msg.todo.done && String(msg.updatedBy) !== _currentUser.id) {
                var who = (msg.todo.completedBy ? (_collaborators.find(function(c){return String(c.id)===String(msg.todo.completedBy);})||{}).nickname||msg.todo.completedBy : '某人');
                showToast(who+' 完成了: '+escHtml(msg.todo.text));
            }
            // 撤销打勾 → 除操作者外通知
            if (msg.todo && !msg.todo.done && String(msg.updatedBy) !== _currentUser.id) {
                var who2 = msg.updatedBy ? (_collaborators.find(function(c){return String(c.id)===String(msg.updatedBy);})||{}).nickname||msg.updatedBy : '某人';
                showToast(who2+' 撤销了: '+escHtml(msg.todo.text));
            }
        }
        if (msg.type === 'k4_todo_deleted' && String(msg.projectId) === String(_projectId)) {
            if (msg.todoId) {
                _todos = _todos.filter(function(t){ return String(t.id) !== String(msg.todoId); });
                renderTodos();
            } else {
                loadTodos();
            }
            if (!_chatVisible) showToast('<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg> 有待办被删除');
        }
        // ===== 协作须知更新 =====
        if (msg.type === 'k4_notice_updated' && String(msg.projectId) === String(_projectId)) {
            loadNotice(_settings.autoShowNoticeBanner);
            if (String(msg.updatedBy) !== _currentUser.id) {
                var noticePreview = msg.content ? escHtml(msg.content.length > 30 ? msg.content.slice(0, 30) + '...' : msg.content) : '';
                showToast('<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="16" y1="13" x2="8" y2="13"></line><line x1="16" y1="17" x2="8" y2="17"></line></svg> 协作须知已更新' + noticePreview);
            }
        }
        // ===== 项目设置更新 =====
        if (msg.type === 'k4_settings_updated' && String(msg.projectId) === String(_projectId)) {
            if (msg.settings) {
                // ★ wr58：同 loadSettings——缺失即开，显式 false 才关
                _settings.allowCollaboratorTodos = msg.settings.allowCollaboratorTodos !== false;
                _settings.autoShowNoticeBanner = msg.settings.autoShowNoticeBanner !== false;
                _settings.noticeExpanded = !!msg.settings.noticeExpanded;
            }
            loadNotice(_settings.autoShowNoticeBanner);
            applySettingsToUI();
            if (String(msg.updatedBy) !== _currentUser.id) {
                showToast('项目设置已更新');
            }
        }
        // ===== 协作通知事件 =====
        if (msg.type === 'k4_user_joined' && String(msg.projectId) === String(_projectId) && msg.user && !_k4IsMe(msg.user.id)) {
            var joinerId = String(msg.user.id);
            var now = Date.now();
            // 同一用户60秒内不重复弹加入提示（防止SW/网络抖动反复刷屏）
            if (!_toastedJoinIds[joinerId] || (now - _toastedJoinIds[joinerId] > 60000)) {
                _toastedJoinIds[joinerId] = now;
                showToast(escHtml(msg.user.nickname||'某人')+' 加入了协作');
            }
            addOrUpdateCollaborator(msg.user);
            loadCollaborators();
            if (_settings.autoShowNoticeBanner) loadNotice(true);
        }
        if (msg.type === 'k4_user_left' && String(msg.projectId) === String(_projectId) && msg.user) {
            showToast(escHtml(msg.user.nickname||'某人')+' 离开了协作');
            loadCollaborators();
        }
        if (msg.type === 'k4_msg_denied') { try { showToast(msg.msg || '无法发言'); } catch (e) {} return; }
        if (msg.type === 'k4_messages_cleared' && String(msg.projectId) === String(_projectId)) {
            if (String(msg.clearedBy) !== _currentUser.id) {
                showToast('<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg> 聊天记录已被发起者清空');
            }
            loadMessages();
        }
        } catch(e) { console.error('[K4] WS监听错误:', e); }
    });

    function openK4ReportPanel(messageId) {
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
            sendBg({ type: 'report_message', messageId: messageId, channel: 'k4', projectId: _projectId || '', reason: reason, note: note, userId: String(_currentUser.id) }, function(resp) {
                ov.remove();
                if (resp && resp.success) {
                    showToast('已提交举报，我们会尽快核实处理');
                    document.querySelectorAll('.cm-report-btn[data-msgid="'+messageId.replace(/"/g,'')+'"]').forEach(function(b) { b.textContent = '已举报'; b.style.pointerEvents = 'none'; b.style.opacity = '0.5'; });
                } else if (resp && resp.already) {
                    showToast('你已举报过这条消息');
                    document.querySelectorAll('.cm-report-btn[data-msgid="'+messageId.replace(/"/g,'')+'"]').forEach(function(b) { b.textContent = '已举报'; b.style.pointerEvents = 'none'; b.style.opacity = '0.5'; });
                } else {
                    showToast('举报失败：' + ((resp && resp.error) || '请稍后再试'));
                }
            });
        };
    }

    // ===== ★ 2026-09-23：把积木拖到聊天按钮 → 自动截取积木外观并发送 =====
    // 原理：拖拽过程中持续记录「指针下那个元素」的包围盒（跳过我们自己的 UI）；
    // 松手落在聊天按钮上时，让 background 用 captureVisibleTab 截当前可见标签页，
    // 再把那块矩形裁出来发成图片。不拷 DOM、不读编辑器内部结构，只依赖包围盒。
    // 所以不管积木是 HTML 还是 SVG/Canvas 渲染的，截到的都是「当前页面 CSS 渲染」的样子。
    (function initBlockToChat() {
        var _dragging = false, _lastRect = null, _downRect = null, _lastEl = null, _downEl = null, _grabEl = null, _dragCandidateRoot = null, _lastSampleAt = 0, _hovering = false, _suppressClickUntil = 0, _handledDrop = false, _downPoint = null, _upPoint = null;
        var SAMPLE_GAP = 100;   // 采样节流（ms）

        function _btn() { return document.getElementById('cm-chat-toggle'); }
        function _isOurUI(el) {
            if (!el || !el.closest) return false;
            return !!el.closest('#cm-chat-window, #cm-chat-toggle, #cm-mention-panel, #k4-notice-bar, #k4-page-notice-bar, #cm-image-preview');
        }
        function _inBtn(x, y) {
            var b = _btn(); if (!b) return false;
            var r = b.getBoundingClientRect();
            return x >= r.left - 12 && x <= r.right + 12 && y >= r.top - 12 && y <= r.bottom + 12;
        }
        function _setHover(on) {
            if (on === _hovering) return;
            _hovering = on;
            var b = _btn(); if (!b) return;
            if (on) b.classList.add('cm-block-drop'); else b.classList.remove('cm-block-drop');
        }
        // 取指针下真正的元素（临时关掉按钮的 pointer-events，否则只能拿到按钮自己）
        function _underlyingEl(x, y) {
            var b = _btn(), oldPE = null, el = null;
            try { if (b) { oldPE = b.style.pointerEvents; b.style.pointerEvents = 'none'; } } catch (e) {}
            try { el = document.elementFromPoint(x, y); } catch (e) {}
            try { if (b && oldPE !== null) b.style.pointerEvents = oldPE; } catch (e) {}
            return el;
        }
        function _inViewport(r) {
            return r.left >= 0 && r.top >= 0 && r.right <= window.innerWidth && r.bottom <= window.innerHeight;
        }
        // 看起来像「一块积木」的矩形：别太大（背景/画布）、别太小（文字碎片）、且完整在视口内
        function _plausible(r) {
            if (!r) return false;
            if (r.width < 20 || r.height < 12) return false;
            if (r.width > window.innerWidth * 0.95 || r.height > window.innerHeight * 0.8) return false;
            return _inViewport(r);
        }
        // ★ 从元素向外层走，取「最大的那个仍然像积木的祖先」。
        //   积木外层是编辑器画布（远大于阈值）→ 一旦外层不可信就停，正好停在积木根节点上。
        function _bestBlockRect(el) {
            var e = _bestBlockRoot(el);
            if (!e) return null;
            try { return e.getBoundingClientRect(); } catch (err) { return null; }
        }
        // ★ 2026-09-23（根因修正）：Kitten 用 Blockly，积木是 SVG <g class="blocklyDraggable">（块样式还带 wood_block_*）。
        //   之前「偏好类名含 block 的祖先」把 blocklySvg / blocklyBlockCanvas 也当成了积木 →
        //   一路走到整个画布，把整张工作区当一块积木发了出去（表现：没换行、顺序反了、没形状）。
        // ★★ 关键：SVG 元素的 className 是 SVGAnimatedString（String() 出来是 "[object SVGAnimatedString]"），
        //    直接拿它做正则判断会在 SVG 上**静默失效** —— 积木就是 SVG，所以之前所有
        //    “这是积木组 / 这是画布”的判断全都没生效，一路退化成“最外层可信节点”=整个画布。
        function _cls(el) {
            try {
                if (!el) return '';
                var c = el.className;
                if (typeof c === 'string') return c;
                if (c && typeof c.baseVal === 'string') return c.baseVal;
            } catch (e) {}
            try { return (el.getAttribute && el.getAttribute('class')) || ''; } catch (e) { return ''; }
        }

        var _NOT_BLOCK_RE = /blocklySvg|blocklyCanvas|blocklyWorkspace|blocklyFlyout|blocklyTrash|blocklyDragSurface|blocklyBubbleCanvas|blocklyScrollbar|blocklyZoom|blocklyMainBackground|blocklyBlockCanvas|blockly_/i;
        var _IS_BLOCK_RE = /blocklyDraggable|wood_block_|blocklyEditable/i;
        // ★ 2026-09-24（真根因）：Kitten 拖动积木时**不加 blocklyDragging**，只在 (0,0,400,200)
        //   放一个**空的** `<svg class="kittenBlockDraggingReplacement">` 替身层；而通用选择器
        //   `[class*="Dragging"]` / `[class*="dragging"]` 会命中它、还有 virtual-dragging-dom / drag_wrap
        //   之类的大容器。后果：
        //     ① 闸门拿不到 dragRoot → 判「没在拖积木」→ 直接拒发（用户看到的「很多积木发不出去」）；
        //     ② 就算放行，抓到的也是那个空壳 → 发出去一片空白（渲染问题）。
        //   所以：候选元素一律先过 _isBlockEl —— 必须是「一块积木的根节点」。
        function _isBlockEl(el) {
            try {
                if (!el || el.nodeType !== 1) return false;
                var cn = _cls(el);
                if (!cn || !_IS_BLOCK_RE.test(cn)) return false;
                if (_NOT_BLOCK_RE.test(cn)) return false;
                if (/kittenBlockDraggingReplacement|virtual-dragging|drag_wrap|drag-item|drag_icon/i.test(cn)) return false;
                return _blockSized(_rectOf(el));
            } catch (e) { return false; }
        }
        // ★ Kitten 在拖动期间会挂这个替身层；它只用来判「确实在拖」，绝不能当积木发出去。
        function _kittenDragging() {
            try { return !!document.querySelector('[class*="kittenBlockDraggingReplacement"]'); } catch (e) { return false; }
        }
        // ★ 尺寸闸：只用来判断“这像不像一块东西”，不能拿来卡积木——
        //   一整段脚本可能比视口还高（用户拖 10 块脚本时就是），用视口比例卡会把整段脚本拒掉，
        //   然后退回最内层的小节点，表现就是“只显示一个积木”。
        function _blockSized(r) {
            if (!r) return false;
            if (r.width < 12 || r.height < 8) return false;
            if (r.width > 6000 || r.height > 6000) return false;
            try { if (r.right < 0 || r.bottom < 0) return false; } catch (e) {}
            return true;
        }
        function _bestBlockRoot(el, x, y) {
            // ★ 2026-09-24：长脚本的坑——积木在 SVG 里是**层层嵌套**的（下一块是上一块的子节点），
            //   旧代码 hops<14 就停，一串长脚本爬到一半就断了，表现就是“只显示中段那一块”（比如只出现「鼠标按下」）。
            //   现在的规则：
            //     1) 一直往上爬，只在撞到画布/工作区（_NOT_BLOCK_RE）时停；
            //     2) 取「最外层」那个积木节点（每爬一层就覆盖一次，所以最后留下的就是最外层）；
            //     3) 拖拽中 Blockly 会给整段的根加 blocklyDragging —— 有这个就直接用它，最准。
            var cur = el, hops = 0, blockRoot = null, dragging = null, plausible = null;
            while (cur && hops < 80 && cur.nodeType === 1) {
                var cn = _cls(cur);
                if (cn && _NOT_BLOCK_RE.test(cn)) break;          // 撞到画布/工作区就停，绝不上传整张画布
                if (cn && /blocklyDragging/i.test(cn)) dragging = cur;
                var r = _rectOf(cur);
                var isBlockNode = !!(cn && _IS_BLOCK_RE.test(cn));
                if (_plausible(r)) plausible = cur;
                else if (!isBlockNode && plausible && !blockRoot) break;   // 爬到无关的大容器就停（防止爬到 body/html）
                if (isBlockNode && _blockSized(r)) blockRoot = cur;         // 积木节点：宽高不设视口上限，取最外层那块
                cur = cur.parentElement; hops++;
            }
            if (dragging) return dragging;
            if (blockRoot) return blockRoot;
            // ★ 兑底：拖拽层常常是 pointer-events:none，elementFromPoint 只能拿到画布。
            //   这时用 elementsFromPoint 拿到整条命中栈，从中挑真正匹配积木组的那个（取最外层匹配的祖先）。
            if (typeof x === 'number' && typeof y === 'number') {
                try {
                    var stack = document.elementsFromPoint(x, y) || [];
                    for (var i = 0; i < stack.length && i < 30; i++) {
                        var n = stack[i];
                        if (!n || n.nodeType !== 1 || _isOurUI(n)) continue;
                        var ncn = _cls(n);
                        if (ncn && _NOT_BLOCK_RE.test(ncn)) continue;
                        var cand = null;
                        if (ncn && _IS_BLOCK_RE.test(ncn)) cand = n;
                        else if (n.closest) { try { cand = n.closest('[class*="blocklyDraggable"],[class*="wood_block_"],[class*="blocklyEditable"]'); } catch (e) {} }
                        // 取最外层那个匹配的祖先（积木组上可能还套着更内层的可编辑组），上限放宽到 80 层
                        var up = cand, upHops = 0;
                        while (up && up.parentElement && upHops < 80 && _IS_BLOCK_RE.test(_cls(up.parentElement)) && !_NOT_BLOCK_RE.test(_cls(up.parentElement))) { up = up.parentElement; upHops++; }
                        if (up && _blockSized(_rectOf(up))) return up;
                    }
                } catch (e) {}
            }
            return plausible || null;   // 非 Blockly 编辑器：退回最外层可信节点（宁可提示重拖，也别把画布传上去）
        }
        // ★ 优先级来源：编辑器自己标记的「正在拖动」节点。
        //   很多编辑器把拖拽层设成 pointer-events:none，这时 elementFromPoint 只能拿到它下面的背景，
        //   所以不能只靠命中测试 —— 这里按坐标找最近的拖动节点。
        function _dragCandidateAt(x, y) {
            var sels = ['.blocklyDragging', '.blocklyBlockDragSurface g.blocklyDraggable', 'g.blocklyDraggable', '[class*="wood_block_"]', '[class*="Dragging"]', '[data-dragging="true"]'];
            for (var i = 0; i < sels.length; i++) {
                var list = null;
                try { list = document.querySelectorAll(sels[i]); } catch (e) { list = null; }
                if (!list || !list.length) continue;
                var best = null, bestEl = null;
                for (var j = 0; j < list.length; j++) {
                    var el = list[j];
                    if (_isOurUI(el)) continue;
                    if (!_isBlockEl(el)) continue;   // ★ 只认积木本体（替身层/拖动容器一律不算）
                    var r = null;
                    try { r = el.getBoundingClientRect(); } catch (e) { continue; }
                    // ★ 2026-09-24：这里以前用 _plausible（视口比例）卡 → 长脚本比视口高 / 比视口宽就被踢掉，
                    //   然后就回退到「光标命中测试」，抓到的就是光标下那一小块（有时候是字段/参数块）。
                    //   改成认「像不像一块积木」（_blockSized 允许大得很），画布类名已经在外面被排掉了。
                    if (!_blockSized(r) && !_plausible(r)) continue;
                    var d = Math.abs((r.left + r.right) / 2 - x) + Math.abs((r.top + r.bottom) / 2 - y);
                    if (!best || d < best.d) { best = { rect: r, d: d }; bestEl = el; }
                }
                if (best) { _dragCandidateRoot = bestEl; return best.rect; }
            }
            return null;
        }
        // ★ 2026-09-24：松手那一刻不去猜「光标下是什么」，而是直接问编辑器「你现在拖的是哪一组」。
        //   Blockly 拖拽中会给整段的根加 blocklyDragging；我们在捕获阶段（Blockly 自己摘类之前）读到它。
        //   这一步把「有时候只显示鼠标按下 / 有时候什么都不显示」的随机性直接干掉。
        function _draggingRootNow() {
            var out = null;
            try {
                var list = document.querySelectorAll('[class*="blocklyDragging"],[class*="blocklyDragging"]');
                for (var i = 0; i < list.length; i++) {
                    var el = list[i];
                    if (!el || el.nodeType !== 1 || _isOurUI(el)) continue;
                    var cn = _cls(el);
                    if (!cn || _NOT_BLOCK_RE.test(cn)) continue;
                    if (!_blockSized(_rectOf(el))) continue;
                    if (!out || (el.contains && el.contains(out))) out = el;   // 取最外层那个
                }
            } catch (e) {}
            return out;
        }
        function _sample(x, y) {
            var now = Date.now();
            if (now - _lastSampleAt < SAMPLE_GAP) return;
            _lastSampleAt = now;
            var r = _dragCandidateAt(x, y);
            var srcEl = _dragCandidateRoot;
            if (!_plausible(r)) {
                var el = _underlyingEl(x, y);
                if (el && !_isOurUI(el)) { srcEl = _bestBlockRoot(el, x, y); r = srcEl ? _rectOf(srcEl) : null; }
            }
            if (_plausible(r)) { _lastRect = { x: r.left, y: r.top, w: r.width, h: r.height }; if (srcEl && (_isBlockEl(srcEl) || !_lastEl)) _lastEl = srcEl; }
        }
        function _rectOf(el) { try { return el.getBoundingClientRect(); } catch (e) { return null; } }

        document.addEventListener('pointerdown', function (e) {
            if (e.button !== 0) return;
            if (_isOurUI(e.target)) return;
            _dragging = true; _lastRect = null; _lastSampleAt = 0; _handledDrop = false; _dragCandidateRoot = null;
            _downEl = _bestBlockRoot(e.target, e.clientX, e.clientY);          // 兜底：按下时那个元素的积木根节点
            // ★ 2026-09-24：从**字段**（数字/文字输入框）上起拖时，_bestBlockRoot 可能落到字段组上 ——
            //   用 closest 找最近的积木组，保证 _downEl 永远是「一块积木」（改过数值的积木发不出就是这个）。
            if (!_isBlockEl(_downEl)) { try { var _g = (e.target && e.target.closest) ? e.target.closest('g.blocklyDraggable,[class*="wood_block_"]') : null; if (_isBlockEl(_g)) _downEl = _g; } catch (e2) {} }
            // ★ 2026-09-24：「手上抓着的那一块」= 光标下最近的积木组（closest）。
            //   积木是**直接父子嵌套**的（子块 <g> 就在父块 <g> 里），所以 closest 拿到的正是用户按下去的那块。
            //   Blockly 拖动时会把这块**解链**并给它加 blocklyDragging —— dragRoot 优先，它就是正确内容。
            _grabEl = null;
            try { var _g2 = (e.target && e.target.closest) ? e.target.closest('g.blocklyDraggable,[class*="wood_block_"]') : null; if (_isBlockEl(_g2)) _grabEl = _g2; } catch (e3) {}
            // ★ 2026-09-25：折叠积木的展开**改到「松手要发的那一刻」做**（见 _captureAndSend）。
            //   之前在这里（pointerdown）就展开：拖动期间改工作区，会让 Kitten 自己的
            //   `end_block_drag → hide_preview/apply_connections → unhighlight_block` 拿到已经失效的
            //   连接对象 → 控制台报 `ReferenceError: Connection not found for unhighlight`（用户截图那条）。
            //   拖完再展开就没这个问题。
            _downRect = _downEl ? _rectOf(_downEl) : null;
        }, true);

        document.addEventListener('pointermove', function (e) {
            if (!_dragging) return;
            var over = _inBtn(e.clientX, e.clientY);
            _setHover(over);
            if (!over) _sample(e.clientX, e.clientY);
        }, true);

        // ⚠️ 不能用「buttons===0 的 pointermove」来结束拖拽：
        //    有些环境在 pointerup 之前会补一个 buttons=0 的 move，那样会把整次拖拽吃掉
        //    （表现就是：提示显示了，松手却什么都没发生）。只在 pointerup / pointercancel 结束。
        function _endDrag(dropped, debug) {
            if (!_dragging) return;
            _dragging = false;
            // 松手点不在按钮上、但刚才确实悬停过按钮 → 也算数（手快时最后几个像素会飘出去）
            var accepted = dropped || _hovering;
            _setHover(false);
            if (!accepted || _handledDrop) return;
            _handledDrop = true;
            _suppressClickUntil = Date.now() + 500;   // 别让这次松手顺手把面板开了/关了
            _captureAndSend(!!debug);
        }
        document.addEventListener('pointerup', function (e) { _upPoint = { x: e.clientX, y: e.clientY }; _endDrag(_inBtn(e.clientX, e.clientY), e.shiftKey); }, true);
        document.addEventListener('pointercancel', function () { if (_dragging) { _dragging = false; _setHover(false); } }, true);
        // pointerup 被页面吞掉时的兜底（正常情况下 pointerup 先触发，这里会因为 _dragging=false 直接跳过）
        document.addEventListener('mouseup', function (e) { if (_dragging) { _upPoint = { x: e.clientX, y: e.clientY }; _endDrag(_inBtn(e.clientX, e.clientY), e.shiftKey); } }, true);

        // 落在按钮上松手会触发一次 click → 屏蔽掉，否则面板会自己开关
        document.addEventListener('click', function (e) {
            if (Date.now() < _suppressClickUntil && e.target && e.target.closest && e.target.closest('#cm-chat-toggle')) {
                e.stopPropagation(); e.preventDefault();
            }
        }, true);

        // ===== 取积木：结构 + 当页计算样式（不截图，不需要任何新权限）=====
        // 把积木的 DOM 子树克隆一份，把每个节点的**计算样式**内联进去 → 这段 HTML 拿到任何页面
        // 都能按「编程猫当前页 CSS 渲染出来的样子」原样显示。消息里存的就是这份结构。
        // ★ 2026-09-23 重构：只取**SVG 真正认的**视觉属性。
        //   老版本把 background-color/border-*/flex-direction/position 这些 HTML 属性也塞进 payload，
        //   后果：① 载荷 9KB 里 90% 是垃圾；② `opacity` 把淡入动画的中间态（0）也带了出去 → 整块隐形。
        var _SVG_PROPS = ('fill,fill-opacity,fill-rule,stroke,stroke-width,stroke-opacity,stroke-dasharray,' +
            'stroke-dashoffset,stroke-linecap,stroke-linejoin,stroke-miterlimit,paint-order,' +
            'font-family,font-size,font-weight,font-style,letter-spacing,text-anchor,dominant-baseline,' +
            'transform,width,height,overflow,visibility' +
            /* ★ 2026-10-18 补 display：折叠块靠 set_visible_as_child(false) 写内联
               display:none 藏内部内容 —— 不内联 display 的话，折叠帽块的摘要文字
               会和内部积木全部叠在一起（用户截图实锤）。内联 computed display
               是忠实还原，可见元素多为 inline/block，无副作用。 */
            ',display').split(',');
        // 非 SVG 根（极少数 HTML 面板）：退回压缩版 HTML 属性集，保持老行为
        var _HTML_PROPS = ('color,background-color,background-image,background-size,background-repeat,background-position,' +
            'border-width,border-style,border-color,border-radius,box-shadow,' +
            'font-family,font-size,font-weight,font-style,line-height,letter-spacing,text-align,text-shadow,' +
            'padding-top,padding-right,padding-bottom,padding-left,' +
            'margin-top,margin-right,margin-bottom,margin-left,' +
            'display,width,height,transform,vertical-align,white-space,overflow').split(',');
        function _propsFor(el) {
            try { return (el && el.namespaceURI === 'http://www.w3.org/2000/svg') ? _SVG_PROPS : _HTML_PROPS; } catch (e) { return _SVG_PROPS; }
        }
        // SVG 外观属性留着（Blockly/Scratch 的积木外形与上色就写在属性上）；其余（class/id/data-*/on*）一律剥掉
        // 注意：**必须包含 fill/stroke 一整组**，否则积木颜色全丢。xlink:href 用于字段里的图标（<use>/<image>）。
        var _SER_ATTR_OK = /^(class|d|points|x|y|x1|y1|x2|y2|cx|cy|r|rx|ry|width|height|viewbox|fill|fill-opacity|fill-rule|stroke|stroke-width|stroke-linecap|stroke-linejoin|stroke-dasharray|stroke-dashoffset|stroke-opacity|stroke-miterlimit|paint-order|transform|opacity|font-size|font-family|font-weight|font-style|text-anchor|dominant-baseline|xml:space|offset|stop-color|stop-opacity|gradientunits|gradienttransform|xmlns|xlink:href|href|src|alt)$/i;

        // 计算样式 → style 串（元素和伪元素共用）
        // 上色属性：CSS 模式下不内联（交给编程猫的真规则），否则内联会以更高优先级把真规则顶掉
        var _PAINT_PROPS = /^(fill|fill-opacity|fill-rule|stroke|stroke-width|stroke-linecap|stroke-linejoin|stroke-dasharray|stroke-dashoffset|stroke-opacity|stroke-miterlimit|paint-order|marker-start|marker-mid|marker-end|color-interpolation|clip-rule|shape-rendering)$/;
        // 文字类属性也加 !important：社区页的全局字体/颜色样式会把积木文字顶成黑色
        var _FONT_PROPS = /^(font-family|font-size|font-weight|font-style|letter-spacing|text-anchor|dominant-baseline)$/;
        // 与 SVG 初始值相同的声明不写进去（SVG 本来就是这些值）—— 载荷小一圈，信息不丢
        var _DEF_VALS = { 'fill-rule': 'nonzero', 'fill-opacity': '1', 'stroke-opacity': '1', 'stroke-width': '1px', 'stroke-linecap': 'butt', 'stroke-linejoin': 'miter', 'stroke-miterlimit': '4', 'overflow': 'visible', 'visibility': 'visible', 'color-interpolation': 'srgb' };
        // ★ 2026-09-24：能继承的属性（fill/stroke/font-*/...）如果和父元素计算值一样就不重复写——
        //   大脚本里这一项就能省掉一两万字节（以前每个元素都重写一遍 font-family/字体尺寸）。
        var _INHERIT_PROPS = /^(fill|fill-opacity|fill-rule|stroke|stroke-width|stroke-linecap|stroke-linejoin|stroke-dasharray|stroke-dashoffset|stroke-opacity|stroke-miterlimit|paint-order|font-family|font-size|font-weight|font-style|letter-spacing|text-anchor|dominant-baseline|visibility)$/;
        function _styleFrom(cs, props, parentCs) {
            var out = [];
            if (!cs) return '';
            if (!props) props = _SVG_PROPS;
            for (var i = 0; i < props.length; i++) {
                var p = props[i];
                var v = cs.getPropertyValue(p);
                if (!v) continue;
                v = String(v).trim();
                /* ★ 2026-10-18：display/visibility 的 none 是**关键信息**（折叠块就是靠
                   display:none 藏内部的），绝不能当默认值丢掉；其余属性 none 仍跳过。 */
                if ((!v || v === 'normal' || v === 'auto' || v === '0px' || v === 'rgba(0, 0, 0, 0)') ||
                    (v === 'none' && p !== 'display' && p !== 'visibility')) continue;
                if (_DEF_VALS[p] && _DEF_VALS[p] === v) continue;
                // 与父元素相同且可继承 → 不用写（省字节，渲染结果一样）
                if (parentCs && _INHERIT_PROPS.test(p)) {
                    try { if (String(parentCs.getPropertyValue(p)).trim() === v) continue; } catch (e) {}
                }
                // ★ 2026-09-23：以前这里把“值里含 url(”的样式整条跳过 —— 结果把积木的
                // background-image: url("data:image/svg+xml,...")（底色/形状就是它画的）全丢了，只刺文字。
                // 现在改成“逐条校验每个 url()”：只放行 https:// 和 data:image/。
                if (/url\s*\(/i.test(v) && !_urlsOk(v)) continue;
                if (/expression|javascript:/i.test(v)) continue;
                // ★ 上色/文字属性加 !important：聊天页（或社区页）里任何全局 CSS 都不该把这个颜色顶掉。
                out.push(p + ':' + v + (_PAINT_PROPS.test(p) || _FONT_PROPS.test(p) ? ' !important' : ''));
            }
            return out.join(';');
        }
        function _urlsOk(v) {
            var re = /url\(\s*['"]?([^'")]+)/gi, m;
            while ((m = re.exec(v))) {
                // outerHTML 会把引号转义成 &quot;/&#39;，先去掉再看协议，否则 data: 会被误判
                var u = m[1].replace(/[\u0000-\u0020]/g, '').replace(/^&quot;|^&apos;|^&#39;|^['"]/, '').replace(/&amp;/g, '&');
                if (!/^(https:\/\/|data:image\/)/i.test(u)) return false;
            }
            return true;
        }

        function _serWalk(orig, clone, skipPseudo, props, parentCs) {
            try {
                var cs = null;
                try { cs = window.getComputedStyle(orig); } catch (e) { cs = null; }
                var style = _styleFrom(cs, props, parentCs);
                // ★ 2026-09-24：元素自己已有 transform 属性时不重复内联一份 matrix(...)（同一信息存两遍很亏）
                if (style && clone.getAttribute && clone.getAttribute('transform')) {
                    style = style.split(';').filter(function (d) { return String(d).split(':')[0].trim().toLowerCase() !== 'transform'; }).join(';');
                }
                if (style) clone.setAttribute('style', style);
                var attrs = Array.prototype.slice.call(clone.attributes || []);
                for (var a = 0; a < attrs.length; a++) {
                    var an = attrs[a].name.toLowerCase();
                    if (an === 'style') continue;
                    if (!_SER_ATTR_OK.test(an)) { try { clone.removeAttribute(attrs[a].name); } catch (e) {} }
                }
                var oc = orig.children || [], cc = clone.children || [];
                for (var j = 0; j < cc.length && j < oc.length; j++) _serWalk(oc[j], cc[j], skipPseudo, props, cs);
                if (skipPseudo) return;   // CSS 模式下伪元素交给真实规则，别重复画一份
                // 伪元素：积木的缺口/圆角/底色常常画在 ::before/::after 上，克隆不会带它 → 变成真实子节点
                ['::before', '::after'].forEach(function (pe) {
                    try {
                        var pcs = window.getComputedStyle(orig, pe);
                        if (!pcs) return;
                        var ps = _styleFrom(pcs, props, cs);
                        if (!ps) return;
                        var content = String(pcs.getPropertyValue('content') || '').trim();
                        if (content === 'none' || content === 'normal') content = '';
                        if (!ps && !content) return;
                        var span = document.createElement('span');
                        span.setAttribute('style', ps + ';pointer-events:none;');
                        if (content && content !== 'none') {
                            var txt = content.replace(/^url\(|^\)$/g, '').replace(/^"|"$/g, '');
                            if (txt && txt !== 'none') span.textContent = txt;
                        }
                        if (pe === '::before') clone.insertBefore(span, clone.firstChild);
                        else clone.appendChild(span);
                    } catch (e) {}
                });
            } catch (e) {}
        }

        // ===== 取积木（主路径）：保留 class + 带走「真正生效的编程猫 CSS 规则」=====
        // 为什么这样做：Kitten 的积木样式是 CSS-modules（类名带 hash）+ 代码分割成很多 chunk，
        // 样式本身只存在于页面加载的那份 CSS 里。把 class 留着、把命中的规则一起带走，
        // 渲染时用同一份 CSS —— 这才是"用编程猫的 CSS 渲染"，而不是把我算出来的样式拍成内联。
        function _escRe(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

        function _classListOf(root) {
            var seen = {}, list = [];
            (function walk(el) {
                if (!el || el.nodeType !== 1) return;
                var cl = el.classList;
                if (cl) {
                    for (var i = 0; i < cl.length; i++) { if (!seen[cl[i]]) { seen[cl[i]] = 1; list.push(cl[i]); } }
                }
                var kids = el.children || [];
                for (var j = 0; j < kids.length; j++) walk(kids[j]);
            })(root);
            return list;
        }

        // 把一段 CSS 文本解析成规则对象（借一个临时 <style>，这样 cssRules/style 都可读）
        function _parseCssText(text) {
            var out = [];
            try {
                if (!text || text.length > 2000000) return out;
                var st = document.createElement('style');
                st.textContent = text;
                (document.head || document.documentElement).appendChild(st);
                var rs = st.sheet && st.sheet.cssRules;
                if (rs) { for (var i = 0; i < rs.length && i < 50000; i++) out.push(rs[i]); }
                st.remove();
            } catch (e) {}
            return out;
        }

        // 汇总所有样式表的规则：同源直接读；跨源（creation.codemao.cn）让 background 代取文本
        function _collectSheets(cb) {
            var collected = [], hrefs = [];
            try {
                for (var s = 0; s < document.styleSheets.length; s++) {
                    var sh = document.styleSheets[s], rs = null;
                    try { rs = sh.cssRules; } catch (e) { rs = null; }
                    if (rs) { for (var i = 0; i < rs.length && i < 50000; i++) collected.push(rs[i]); }
                    else if (sh.href && /^https?:\/\//.test(sh.href)) hrefs.push(sh.href);
                }
            } catch (e) {}
            if (!hrefs.length) { cb(collected); return; }
            var pending = hrefs.length, done = false;
            var finish = function () { if (!done && --pending <= 0) { done = true; cb(collected); } };
            try { setTimeout(function () { if (!done) { done = true; cb(collected); } }, 4000); } catch (e) {}   // 兜底：不许卡死
            hrefs.forEach(function (h) {
                sendBg({ type: 'fetch_css', url: h }, function (r) {
                    try {
                        if (r && r.ok && r.text) {
                            var rs2 = _parseCssText(r.text);
                            for (var i = 0; i < rs2.length; i++) collected.push(rs2[i]);
                        }
                    } catch (e) {}
                    finish();
                });
            });
        }

        // 只挑「选择器命中我们这些 class」的规则，并把 class 全换成命名空间名（防止和宿主页样式互相影响）
        function _pickAndNamespaceCss(clsList, rules) {
            var nameMap = {};
            clsList.forEach(function (c, i) { nameMap[c] = 'ccb' + (i + 1); });
            var out = [], total = 0, paintCovered = {};
            for (var k = 0; k < rules.length; k++) {
                try {
                    var rule = rules[k];
                    var sel = rule.selectorText;
                    if (!sel) continue;                       // @media/@keyframes 等没有 selectorText → 丢掉
                    var hit = false;
                    for (var i = 0; i < clsList.length; i++) {
                        if (new RegExp('\\.' + _escRe(clsList[i]) + '(?![\\w-])').test(sel)) { hit = true; break; }
                    }
                    if (!hit) continue;
                    var newSel = sel;
                    for (var j = 0; j < clsList.length; j++) {
                        newSel = newSel.replace(new RegExp('\\.' + _escRe(clsList[j]) + '(?![\\w-])', 'g'), '.' + nameMap[clsList[j]]);
                    }
                    // ★ 关键：规则里引用的祖先/兄弟（比如 .外层容器 .积木）那些 class 我们没带走，
                    //   保留原样的话这条规则永远不会命中 → 布局/上色全丢。
                    //   做法：**从最后一个含本积木 ccbN 的段开始保留**（而不是只留最后一段）。
                    //   这样 `.ccbX > rect` / `.ccbX .blocklyText` 这种“靠祖先类名限定、叶子是裸标签”的
                    //   规则能活下来（字段框 rect 的底色就是这类规则给的）。
                    var keptSel = [];
                    newSel.split(',').forEach(function (p) {
                        var s = p.trim();
                        var re2 = /\.ccb\d+/g, mm, lastAt = -1;
                        while ((mm = re2.exec(s))) lastAt = mm.index;
                        if (lastAt < 0) return;                    // 整条选择器跟我们无关 → 丢
                        var cut = s.slice(lastAt).replace(/^[\s>+~]+/, '');   // 保留之后的关系符（> 等）
                        keptSel.push(cut.trim());
                    });
                    if (!keptSel.length) continue;
                    newSel = keptSel.join(',');
                    var body = rule.style && rule.style.cssText;
                    if (!body) continue;
                    // 记下“这条规则给哪些命名空间类上了哪些色”→ 已覆盖的就不再内联（保住真规则）
                    try {
                        var clsInSel = newSel.match(/\.ccb\d+/g) || [];
                        if (clsInSel.length) {
                            var pcs = body.split(';');
                            for (var pi = 0; pi < pcs.length; pi++) {
                                var pn = pcs[pi].split(':')[0].trim().toLowerCase();
                                if (!_PAINT_PROPS.test(pn)) continue;
                                for (var ci2 = 0; ci2 < clsInSel.length; ci2++) {
                                    var key = clsInSel[ci2].slice(1);
                                    if (!paintCovered[key]) paintCovered[key] = {};
                                    paintCovered[key][pn] = 1;
                                }
                            }
                        }
                    } catch (e) {}
                    var text = newSel + '{' + body + '}';
                    if (total + text.length > 55000) break;
                    total += text.length;
                    out.push(text);
                } catch (e) {}
            }
            return { css: out.join(''), nameMap: nameMap, paintCovered: paintCovered };
        }

        // 克隆子树：保留 class（换成命名空间后的），其余非外观属性剥掉
        function _namespaceClone(root, nameMap) {
            var clone = root.cloneNode(true);
            (function walk(orig, cl) {
                try {
                    var attrs = Array.prototype.slice.call(cl.attributes || []);
                    for (var i = 0; i < attrs.length; i++) {
                        var an = attrs[i].name.toLowerCase();
                        if (an === 'class' || an === 'style') continue;   // style 单独处理，class 下面重写
                        if (!_SER_ATTR_OK.test(an)) cl.removeAttribute(attrs[i].name);
                    }
                    var c = cl.getAttribute('class');
                    if (c) {
                        var parts = c.split(/\s+/).filter(function (x) { return nameMap[x]; }).map(function (x) { return nameMap[x]; });
                        if (parts.length) cl.setAttribute('class', parts.join(' '));
                        else cl.removeAttribute('class');
                    } else {
                        cl.removeAttribute('class');
                    }
                    var oc = orig.children || [], cc = cl.children || [];
                    for (var j = 0; j < cc.length && j < oc.length; j++) walk(oc[j], cc[j]);
                } catch (e) {}
            })(root, clone);
            return clone;
        }

        // 根节点归零 + SVG 包装：
        //   HTML 用 position/top/left 定在画布上的位置；SVG 用 transform 属性。搬进气泡都要归零。
        //   另外 <g> 单独放进 HTML 里**不会按 SVG 渲染**（会被当未知元素，只剩里面的文字）——
        //   必须给它套一层 <svg>。这就是“只看得见文字、看不见积木”的最后一个原因。
        var _SVG_NS = 'http://www.w3.org/2000/svg';
        // ★ 2026-09-23：积木的图标徽章常常在负坐标（比如 translate(-24,-8) 的 r=24 圆），
        //   用 getBoundingClientRect 得到的正矩形当 viewBox 会把徽章裁掉。
        //   这里改用 getBBox()（SVG 几何范围，含所有子节点），四周各留 2px 给描边。
        function _serSize(root, rect) {
            var s = { x: 0, y: 0, w: Math.max(1, Math.round(rect.width)), h: Math.max(1, Math.round(rect.height)) };
            try {
                if (root.namespaceURI === _SVG_NS && typeof root.getBBox === 'function') {
                    var bb = root.getBBox();
                    if (bb && bb.width > 0.5 && bb.height > 0.5) {
                        s.x = bb.x - 2; s.y = bb.y - 2;
                        s.w = Math.max(1, Math.round(bb.width + 4));
                        s.h = Math.max(1, Math.round(bb.height + 4));
                    }
                }
            } catch (e) {}
            return s;
        }
        // ★ 2026-09-24：体积压缩（大脚本就靠它）
        //   1) 标签间空白折叠；2) style/transform/d/points 里的长小数四舍五入到 2 位（视觉无差）。
        //   实测：大脚本省 15%~30%（坐标小数是重灾区，像 translate(67.5519866943359)）。
        function _compactHtml(html) {
            try {
                var s = String(html || '');
                if (!s) return s;
                s = s.replace(/>\s+</g, '><');
                s = s.replace(/\b(style|transform|d|points|fill|stroke)="([^"]*)"/g, function (m, a, v) {
                    if (v.indexOf('data:') >= 0 || v.indexOf('url(') >= 0) return m;
                    return a + '="' + v.replace(/-?\d+\.\d{3,}/g, function (n) {
                        return String(Math.round(Number(n) * 100) / 100);
                    }) + '"';
                });
                s = s.replace(/\s(style|transform|d)="\s*"/g, '');
                s = s.replace(/\s{2,}/g, ' ');
                return s;
            } catch (e) { return String(html || ''); }
        }
        // ★ 2026-09-24：图标精灵内联。
        //   实测：运算类积木的运算符（＋ － × ÷ ＝ ≠ ＜ ≤ ≥）在 DOM 里是
        //   `<g class="blocklyFieldDropdown"><rect/><svg><g><svg><use xlink:href="#iconjianhao2x"></use></svg></g></svg></g>`
        //   —— `<use>` 指向页面另外的 `<symbol>` 精灵。只克隆积木子树的话，符号丢失，
        //   消息里的运算框就变成一个空白方块（用户报的“运算类积木渲染问题”）。
        //   这里把每个被引用的符号一起搬走，id 改写为 ccI<n>（与渲染端白名单一致）。
        function _inlineUseSymbols(orig, clone) {
            var map = {}, defs = [];
            // ★ id 必须**每条消息唯一**：同一个聊天页里两条消息都用 ccI1 时，
            //   第二个 <use> 会解析到第一个消息的符号 → 图标变成别人的（运算符号张冠李戴）。
            var base = 'ccI' + Math.floor(Math.random() * 1000000000);
            try {
                var uses = clone.querySelectorAll ? clone.querySelectorAll('use') : [];
                for (var i = 0; i < uses.length; i++) {
                    var u = uses[i];
                    var href = u.getAttribute('xlink:href') || u.getAttribute('href') || '';
                    if (!href || href.charAt(0) !== '#') continue;
                    var srcId = href.slice(1);
                    var newId = map[srcId];
                    if (!newId) {
                        var target = null;
                        // ★ 2026-09-25：先在**这块积木自己的子树里**找（避免两条消息同 id 时拿错别人的符号）
                        try { if (orig && orig.querySelector) target = orig.querySelector('#' + srcId); } catch (e) { target = null; }
                        if (!target) { try { target = document.getElementById(srcId); } catch (e) { target = null; } }
                        // ★ 2026-09-25：只内联指向 <symbol>/<g>/形状的引用。
                        //  指向 <image> 的是编辑器里的**隐藏图标精灵**（编辑器不显示）；跟着克隆
                        //  反而在消息里凭空多出一个错位图标（用户报的「多余的头积木图标」）→ 直接删。
                        if (!target || !/^(symbol|g|path|circle|rect|ellipse|polygon|polyline|line)$/i.test(String(target.tagName))) {
                            try { if (u.parentNode) u.parentNode.removeChild(u); } catch (e) {}
                            continue;
                        }
                        newId = base + (defs.length + 1);
                        map[srcId] = newId;
                        var c2 = target.cloneNode(true);
                        var at = Array.prototype.slice.call(c2.attributes || []);
                        for (var a = 0; a < at.length; a++) {
                            var an = at[a].name.toLowerCase();
                            if (an === 'id' || an === 'viewbox') continue;
                            try { c2.removeAttribute(at[a].name); } catch (e) {}
                        }
                        try { c2.setAttribute('id', newId); } catch (e) {}
                        if (String(target.tagName).toLowerCase() !== 'symbol') {
                            try {
                                var g3 = document.createElementNS(_SVG_NS, 'symbol');
                                g3.setAttribute('id', newId);
                                g3.setAttribute('viewBox', '0 0 1024 1024');
                                var bb = null; try { bb = target.getBBox(); } catch (e) {}
                                if (bb && bb.width > 0 && bb.height > 0) g3.setAttribute('viewBox', '0 0 ' + bb.width + ' ' + bb.height);
                                g3.appendChild(c2);
                                c2 = g3;
                            } catch (e) {}
                        }
                        defs.push(c2.outerHTML);
                    }
                    try { u.setAttribute('xlink:href', '#' + newId); } catch (e) {}
                    try { u.removeAttribute('href'); } catch (e) {}
                }
            } catch (e) {}
            return defs.length ? ('<defs>' + defs.join('') + '</defs>') : '';
        }
        function _finishClone(clone, root, size, defs) {
            try {
                var st = (clone.getAttribute('style') || '').split(';').filter(function (d) {
                    var k = d.split(':')[0].trim().toLowerCase();
                    if (/^(position|top|right|bottom|left|z-index|transform)$/.test(k)) return false;
                    // ★ 2026-09-24：opacity:0 一律丢（Blockly 的淡入/画布态会把它带到整段上 → 消息里一片空白）
                    if (k === 'opacity') { var _op = parseFloat(d.split(':')[1]); if (!(_op > 0.02)) return false; }
                    return true;
                }).join(';');
                clone.setAttribute('style', st + ';position:relative;left:0;top:0;right:auto;bottom:auto;margin:0;transform:none;z-index:0;');
                try { clone.removeAttribute('transform'); } catch (e) {}
                var isSvg = false;
                try { isSvg = (root.namespaceURI === _SVG_NS); } catch (e) {}
                // ★ 2026-09-24：把引用到的 <symbol> 定义塞进载荷（运算符图标就靠它）
                var _injectDefs = function (host) {
                    try {
                        if (!defs || !host) return;
                        var pd = new DOMParser().parseFromString('<svg xmlns="' + _SVG_NS + '" xmlns:xlink="http://www.w3.org/1999/xlink">' + defs + '</svg>', 'image/svg+xml');
                        var dr = pd && pd.documentElement;
                        if (!dr) return;
                        var first = host.firstChild;
                        while (dr.firstChild) host.insertBefore(dr.firstChild, first);
                    } catch (e) {}
                };
                if (isSvg && String(root.tagName || '').toLowerCase() !== 'svg') {
                    var wrapEl = document.createElementNS(_SVG_NS, 'svg');
                    wrapEl.setAttribute('xmlns', _SVG_NS);
                    wrapEl.setAttribute('width', String(size.w));
                    wrapEl.setAttribute('height', String(size.h));
                    wrapEl.setAttribute('viewBox', size.x + ' ' + size.y + ' ' + size.w + ' ' + size.h);
                    wrapEl.setAttribute('style', 'display:block');
                    wrapEl.appendChild(clone);
                    _injectDefs(wrapEl);
                    return _compactHtml(wrapEl.outerHTML || '');
                }
                _injectDefs(clone);
                return _compactHtml(clone.outerHTML || '');
            } catch (e) { return ''; }
        }

        function _buildCssPayload(root, rect, rules) {
            var clsList = _classListOf(root);
            if (!clsList.length) return null;
            var picked = _pickAndNamespaceCss(clsList, rules);
            if (!picked.css) return null;
            var clone = _namespaceClone(root, picked.nameMap);
            var size = _serSize(root, rect);
            var defs0 = _inlineUseSymbols(root, clone);
            try { _serWalk(root, clone, true, _propsFor(root)); } catch (e) {}
            var html = _finishClone(clone, root, size, defs0);
            if (!html) return null;
            if (html.length + picked.css.length > 90000) return { tooBig: html.length + picked.css.length };
            return { html: html, css: picked.css, w: size.w, h: size.h };
        }

        // ===== 兜底路径：拿不到任何 CSS 规则时，退回「内联计算样式」 =====
        // ===== 自定义函数积木（用户定义）识别 =====
        //   ★ 2026-09-25（用户要求）：不再黑名单/禁发/过滤 —— 一律原样发，K4 自己置灰。
        //   这里的 _CUSTOM_FN_RE / _findCustomFn 只留给调试面板显示用。
        //   Kitten4 的类名：procedures_2_defnoreturn / procedures_2_parameter / procedures_2_stable_parameter
        //   （调用/返回判定类沿用 Blockly 标准命名 procedures_call*/def*/ifreturn）
        var _CUSTOM_FN_RE = /procedures|procedures_2|custom_?func|func_?def|func_?call/i;
        // ★ 2026-09-24：唯独「定义函数」的头积木是可以发的（参数要跟着一起发）
        var _CUSTOM_DEF_RE = /procedures(_\d+)?_def(no)?return|procedures_def(no)?return|func_?def/i;
        function _isCustomDef(el) {
            try { return !!(el && el.nodeType === 1 && _CUSTOM_DEF_RE.test(_cls(el))); } catch (e) { return false; }
        }
        // ★ 2026-09-24（用户要求）：函数里的正常参数要保留，不要过滤；只有「不在函数定义里」的参数才过滤。
        //   判据：沿祖先链看是否处于一个 procedures_*_def* 头积木内部。
        function _insideCustomDef(el) {
            try {
                var c = el, hops = 0;
                while (c && hops < 30) {
                    if (c.nodeType === 1 && _isCustomDef(c)) return true;
                    c = c.parentElement; hops++;
                }
            } catch (e) {}
            return false;
        }

        // ===== 「放入积木」：拖走时把 Blockly 的积木数据（XML）一并存进消息 =====
        function _blkApi() {
            var out = { B: null, ws: null };
            try {
                var B = window.Blockly || window.blockly || null;
                if (!B) {
                    // 有些打包把 Blockly 藏在编辑器对象里
                    var gs = ['kitten', 'Kitten', 'editor', 'Editor', 'vm', 'VM', 'app', 'APP', 'studio', 'Studio'];
                    for (var i = 0; i < gs.length; i++) {
                        var o = window[gs[i]];
                        if (!o) continue;
                        var b2 = o.Blockly || o.blockly;
                        if (b2) { B = b2; break; }
                    }
                }
                out.B = B || null;
                if (B && B.getMainWorkspace) { try { out.ws = B.getMainWorkspace(); } catch (e) {} }
                if (!out.ws && B && B.common && B.common.getMainWorkspace) { try { out.ws = B.common.getMainWorkspace(); } catch (e) {} }
                if (!out.ws) {
                    var divs = ['.blocklySvg', '.injectionDiv', '#blocklyDiv', '.blocklyWorkspace'];
                    for (var j = 0; j < divs.length; j++) {
                        var el = document.querySelector(divs[j]);
                        if (el && (el.workspace || el.blocklyWorkspace)) { out.ws = el.workspace || el.blocklyWorkspace; break; }
                    }
                }
                if (!out.ws) {
                    var gs2 = ['kitten', 'Kitten', 'editor', 'Editor', 'vm', 'VM', 'app', 'APP', 'studio', 'Studio'];
                    for (var k = 0; k < gs2.length; k++) {
                        var o2 = window[gs2[k]];
                        if (!o2) continue;
                        var w = o2.workspace || o2.mainWorkspace || (o2.editor && o2.editor.workspace) || (o2.vm && o2.vm.editingTarget && o2.vm.editingTarget.workspace);
                        if (w && w.getAllBlocks) { out.ws = w; break; }
                    }
                }
            } catch (e) {}
            return out;
        }
        function _blkWorkspace() {
            try { return _blkApi().ws; } catch (e) { return null; }
        }
        // ★ 2026-09-24：Kitten 不把 Blockly 暴露到 window（实测 Blockly=false / 全局候选=[]）
        //   → 改为：先从积木 DOM 上反查 block 对象（各版本字段名不一，全部试一遍），
        //     有 Blockly.Xml 就用官方的；没有就用自写序列化（type + 字段 + 子积木）。
        function _blkFromDom(el) {
            try {
                var cur = el, hops = 0;
                while (cur && hops < 14) {
                    if (cur.nodeType === 1) {
                        var cand = cur.block || cur.__block || cur.blocklyBlock || cur.blockObj || cur.blockly || null;
                        if (cand && cand.type) return cand;
                    }
                    cur = cur.parentElement; hops++;
                }
            } catch (e) {}
            return null;
        }
        function _escXml(s) {
            return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
        }
        // 自写序列化（只靠 block 对象的公有/常见属性，不依赖 Blockly 全局）
        function _blkToXmlManual(blk, depth) {
            if (!blk || depth > 12 || !blk.type) return '';
            var xml = '<block type="' + _escXml(blk.type) + '">';
            try {
                var inputs = blk.inputList || [];
                for (var i = 0; i < inputs.length; i++) {
                    var fields = inputs[i].fieldRow || [];
                    for (var j = 0; j < fields.length; j++) {
                        var f = fields[j], fn = f && f.name, fv = null;
                        if (!fn) continue;
                        try { fv = blk.getFieldValue ? blk.getFieldValue(fn) : (f.getValue ? f.getValue() : null); } catch (e) { fv = null; }
                        if (fv == null) continue;
                        xml += '<field name="' + _escXml(fn) + '">' + _escXml(fv) + '</field>';
                    }
                }
            } catch (e) {}
            var kids = null;
            try { kids = blk.childBlocks_ || (blk.getChildren ? blk.getChildren(false) : null); } catch (e) { kids = null; }
            if (kids && kids.length) {
                for (var k = 0; k < kids.length; k++) {
                    var sub = _blkToXmlManual(kids[k], depth + 1);
                    if (sub) xml += '<next>' + sub + '</next>';
                }
            }
            return xml + '</block>';
        }
        function _blocklyXmlOf(el) {
            try {
                var domBlk = _blkFromDom(el);
                var api = _blkApi();
                var B = api.B, ws = api.ws;
                if (!domBlk && B && B.Xml && B.Xml.blockToDom && ws && ws.getAllBlocks) {
                    var list = ws.getAllBlocks(false) || [], hitContains = null;
                    for (var i = 0; i < list.length; i++) {
                        var g = null;
                        try { g = (list[i].getSvgRoot ? list[i].getSvgRoot() : list[i].svgGroup_) || null; } catch (e) { g = null; }
                        if (!g) continue;
                        if (g === el) { domBlk = list[i]; break; }
                        if (!hitContains && g.contains && g.contains(el)) hitContains = list[i];
                    }
                    if (!domBlk) domBlk = hitContains;
                }
                if (!domBlk) return '';
                if (B && B.Xml && B.Xml.blockToDom) {
                    try {
                        var dom = B.Xml.blockToDom(domBlk, true);
                        if (dom) {
                            var txt = B.Xml.domToText ? B.Xml.domToText(dom) : (new XMLSerializer()).serializeToString(dom);
                            txt = String(txt || '');
                            if (/^\s*<xml|<\s*block/i.test(txt)) return txt.slice(0, 20000);
                        }
                    } catch (e) {}
                }
                var man = _blkToXmlManual(domBlk, 0);
                if (man && /^\s*<block/i.test(man)) return ('<xml xmlns="http://www.w3.org/1999/xhtml">' + man + '</xml>').slice(0, 20000);
                return '';
            } catch (e) { return ''; }
        }
        function _insertBlockXml(xml) {
            try {
                var api = _blkApi();
                var B = api.B, ws = api.ws;
                var CanDom = B && B.Xml && (B.Xml.domToBlock || B.Xml.domToWorkspace);
                if (!CanDom || !ws) return '取不到积木编辑器对象（Kitten 把 Blockly 包在闭包里，暂不支持插入）';
                var dom = null;
                if (B.utils && B.utils.xml && B.utils.xml.textToDom) dom = B.utils.xml.textToDom(xml);
                else { dom = new DOMParser().parseFromString(xml, 'text/xml').documentElement; }
                if (!dom) return '积木数据解析失败';
                if (B.Xml.domToBlock) B.Xml.domToBlock(dom, ws);
                else B.Xml.domToWorkspace(dom, ws);
                return '';
            } catch (e) { return '插入失败：' + (e && e.message ? e.message : '未知错误'); }
        }
        // ★ 2026-09-24：Blockly 探测。之前只在 4 秒后打一次 → 那时编辑页还没打开，全空（Blockly=false 画布属性=[] React键=[]）。
        //   现在改成「反复探测，探到就停」，并且真拖积木时会再探一次。
        function _blkProbe(tag, heavy) {
            try {
                var api = _blkApi();
                var B = api.B;
                var apiKeys = [];
                if (heavy) {
                    try {
                        Object.keys(window).forEach(function (k) {
                            var o = null;
                            try { o = window[k]; } catch (e) { return; }
                            if (!o || typeof o !== 'object') return;
                            try {
                                if (o.getAllBlocks || o.getMainWorkspace || o.newBlock || o.Blocks ||
                                    (o.Xml && (o.Xml.blockToDom || o.Xml.domToBlock)) ||
                                    (o.workspace && o.workspace.getAllBlocks) || (o.vm && o.vm.editingTarget) ||
                                    (o.blockly || o.Blockly) || o.workspace_) apiKeys.push(k);
                            } catch (e) {}
                        });
                    } catch (e) {}
                }
                var sv = null;
                try { sv = document.querySelector('.blocklySvg') || document.querySelector('.blocklyWorkspace') || document.querySelector('.injectionDiv'); } catch (e) {}
                var domProps = [];
                try {
                    if (sv) domProps = Object.getOwnPropertyNames(sv).filter(function (k) { return k.indexOf('__react') !== 0; }).slice(0, 30);
                } catch (e) {}
                var iframes = 0;
                try { iframes = document.querySelectorAll('iframe').length; } catch (e) {}
                var reactKeys = [];
                try {
                    var g2 = document.querySelector('.blocklyDraggable');
                    if (g2) {
                        reactKeys = Object.keys(g2).filter(function (k) { return /^__react/.test(k); })
                            .map(function (k) { return (k.match(/__react(Fiber|Props|Container)/) || [])[1] || 'react'; });
                        reactKeys.push('|DOM字段:' + Object.keys(g2).filter(function (k) { return /block|blk/i.test(k); }).join('.'));
                    }
                } catch (e) {}
                var line = '[CodeChat][blockly' + (tag ? ':' + tag : '') + '] Blockly=' + !!B +
                    ' workspace=' + !!api.ws +
                    ' 带积木API的全局=[' + apiKeys.slice(0, 12).join(',') + ']' +
                    ' 画布DOM属性=[' + domProps.join(',') + ']' +
                    ' React键=[' + reactKeys.join(',') + ']' +
                    ' 画布元素=' + (sv ? '有' : '无') + ' iframe数=' + iframes +
                    ' 积木DOM=' + (document.querySelectorAll('.blocklyDraggable').length) + '块';
                console.log(line);
                var good = !!(B || api.ws || apiKeys.length || domProps.length || reactKeys.length);
                if (good && window.__ccProbeTimer) { clearInterval(window.__ccProbeTimer); window.__ccProbeTimer = null; }
                window.__ccBlkProbeInfo = line;
                return good;
            } catch (e) { return false; }
        }
        // ★ 2026-09-24：探测改成「轻量、少次」。之前每 3 秒扫一遍 window 全部对象 × 40 次，页面会卡。
        try {
            if (!window.__ccProbeHooked) {
                window.__ccProbeHooked = true;
                var _tries = 0;
                window.__ccProbeTimer = setInterval(function () {
                    _tries++;
                    if (_mainProbe && _mainProbe.ws) { clearInterval(window.__ccProbeTimer); window.__ccProbeTimer = null; return; }
                    var ok = _blkProbe('auto' + _tries, _tries <= 2);
                    if (ok || _tries >= 6) { clearInterval(window.__ccProbeTimer); window.__ccProbeTimer = null; }
                }, 3000);
            }
        } catch (e) {}

        // 委派：点「放入积木」→ 把该消息的 xml 插进当前工作区（只装一次）
        if (!window.__ccInsertHooked) {
            window.__ccInsertHooked = true;
            document.addEventListener('click', function (e) {
                var t = e.target;
                var btn = t && t.closest ? t.closest('.cm-block-insert') : null;
                if (!btn) return;
                e.preventDefault();
                e.stopPropagation();
                var id = btn.getAttribute('data-xml-id');
                var xml = (window.CCShared && window.CCShared.blockXmlOf) ? window.CCShared.blockXmlOf(id) : '';
                var bvars = (window.CCShared && window.CCShared.blockVarsOf) ? window.CCShared.blockVarsOf(id) : [];
                if (!xml) { showToast('这条消息没有带积木数据（旧消息或非编辑器页面发的）'); return; }
                // ★ 2026-09-24：不再程序化建块（会弄坏工作区 / 原生 paste 静默失败）。
                //   也不再抢焦点用 textarea+execCommand（会弄坏编辑器右键菜单）→ 用异步写剪贴板。
                // ★ 2026-09-24：先试一键插入（走编辑器自己的粘贴路径）；不行再退到「写剪贴板 + 提示 Ctrl+V」
                // ★ 2026-09-24：把变量定义一起交给主世界 → 本作品没有的公有变量先建出来（否则显示「?」）
                _mainAsk('insert', { xml: xml, vars: bvars || [] }, 5000).then(function (r) {
                    if (r && r.ok) {
                        // ★ 2026-09-25：插入不完整 → **只报数字**（x/y），不自动重发、不自动撤销。
                        //   自动撤销+重粘会把 Kitten 的粘贴收尾时机搞乱（拿开机木后输入框/选择框消失）。
                        var dd = r.data || {};
                        if (typeof dd.got === 'number' && dd.want && dd.got < dd.want) {
                            showToast('插入不完整（' + dd.got + '/' + dd.want + ' 块）：缺的没插进去');
                            return;
                        }
                        showToast('已放入当前代码页');
                        return;
                    }
                    if (r && r.error) showToast('插入出错：' + String(r.error).slice(0, 80));
                    // ★ 2026-09-25：不再把原始 XML 文本写进系统剪贴板 ——
                    //   用户在代码页按 Ctrl+V 时，Kitten 会拿这段文本去解析，格式不对就抛
                    //   Uncaught Error（用户报的「手动复制报错」）。改成让主世界把**编辑器自己格式**
                    //   的内容写进内部剪贴板，Ctrl+V 走的是原生粘贴路径，不会再炸。
                    //   ★ 变量也一起传过去（否则手动粘贴时变量全是「?」、选择框里空空的）
                    _mainAsk('prepare', { xml: xml, vars: bvars || [] }, 1500).then(function (r2) {
                        if (r2 && r2.ok) showToast('积木已准备：到代码页按 Ctrl+V 粘贴');
                        else showToast((r && r.error) || '插入失败，请重试');
                    });
                });
            }, true);
        }
        // ★ 2026-10-14（Edge 认证修复）：主世界桥由 manifest content_scripts 的
        //   world:"MAIN" 通道在 document_start 注入（cc-main-bridge.js，正规军）。
        //   这里删掉旧的 createElement('script') 手动注入：包内本地文件虽不是「远程脚本」，
        //   但「运行时建 script 标签并执行」正是商店认证 CSP 扫描的命中模式，且与 manifest 通道重复。
        var _mainProbe = null, _mainReplies = {}, _bridgeSeen = false;
        try {
            window.addEventListener('message', function (ev) {
                var d = ev && ev.data;
                if (!d || d.__cc !== 1 || d.from !== 'cc-main') return;
                if (ev.source !== window) return;   // 安全修复：只认本窗口主世界桥，忽略其它 frame 伪造
                if (d.op === 'probe') { _mainProbe = d.data || null; _bridgeSeen = true; }
                else if (d.id) { _mainReplies[d.id] = d; _bridgeSeen = true; }
            }, false);
        } catch (e) {}
        // ★ dev109：搜索提速遥测中继——主世界 postMessage 过来（页面环境 fetch 可能被各种原因掐），
        //   隔离世界用扩展 host_permissions 转发到自家服务器（fire-and-forget，纯性能计数）。
        try {
            window.addEventListener('message', function (ev) {
                var d = ev && ev.data;
                if (!d || d.__cc !== 1 || d.from !== 'cc-page' || d.op !== 'cc_search_tel') return;
                if (ev.source !== window) return;   // 安全修复：其它 frame 不能借扩展往服务器发数据
                try {
                    fetch(CC_API + '/cc-search-telemetry', {
                        method: 'POST', headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify(d.tel || {})
                    }).catch(function () {});
                } catch (e) {}
            }, false);
        } catch (e) {}
        function _mainAsk(op, payload, waitMs) {
            return new Promise(function (resolve) {
                var id = 'cc' + Date.now() + Math.floor(Math.random() * 1000);
                var done = false;
                var t = setTimeout(function () { if (!done) { done = true; resolve(null); } }, waitMs || 350);
                var iv = setInterval(function () {
                    if (done) return;
                    var r = _mainReplies[id];
                    if (r) { done = true; clearTimeout(t); clearInterval(iv); delete _mainReplies[id]; resolve(r); }
                }, 30);
                try {
                    var msg = { __cc: 1, id: id, op: op };
                    if (payload) for (var k in payload) msg[k] = payload[k];
                    window.postMessage(msg, '*');
                } catch (e) { if (!done) { done = true; clearTimeout(t); clearInterval(iv); resolve(null); } }
            });
        }

        // ★ 2026-09-25：把主世界桥的询问能力交给末尾的「我的积木」模块（放入积木 / 找拖拽根）
        try {
            window.__ccK4 = window.__ccK4 || {};
            window.__ccK4.mainAsk = _mainAsk;
            window.__ccK4.bridgeSeen = function () { return !!_bridgeSeen; };
        } catch (e) {}

        // ★ 2026-09-24：启动就问一次主世界情况（桥由清单里的 MAIN 世界脚本提供），
        //   拿到 _mainProbe 后，发送积木时才会去请 XML（拼“放入积木”按钮要用）。
        // ★ 2026-09-24：探测要**反复问**（编辑器是 SPA，Blockly 与工作区都是后加载的，
        //   只问一次会永远 _mainProbe.blockly=false → 拿不到 XML → 消息里没「放入积木」按钮）。
        try {
            var _pTries = 0;
            var _editorReadyReported = false;
            var _pTimer = setInterval(function () {
                _pTries++;
                if (_mainProbe && _mainProbe.blockly && _mainProbe.ws) {
                    clearInterval(_pTimer); _pTimer = null;
                    /* ★ 2026-10-18：Blockly 就绪 → 告诉 SW（k4_editor_ready）。
                       SW 靠这个信号把「自动开的编辑器页」上排队的 bcmp 渲染任务转发过来；
                       已开着的编辑器页也会收到（SW 记进就绪表，优先挑它）。 */
                    if (!_editorReadyReported) {
                        _editorReadyReported = true;
                        try { chrome.runtime.sendMessage({ type: 'k4_editor_ready' }); } catch (e) {}
                    }
                    return;
                }
                if (_pTries > 30) { clearInterval(_pTimer); _pTimer = null; return; }
                _mainAsk('probe', null, 1500).then(function (r) { if (r && r.data) { _mainProbe = r.data; _bridgeSeen = true; } });
            }, 2000);
        } catch (e) {}

        function _findCustomFn(root) {
            try {
                if (_isCustomDef(root)) return null;   // 定义函数的头 → 放行
                if (root && root.nodeType === 1 && _CUSTOM_FN_RE.test(_cls(root))) return root;
                if (!root || !root.querySelectorAll) return null;
                var hits = root.querySelectorAll('[class*="procedures"],[class*="procedure"],[class*="func"]');
                for (var i = 0; i < hits.length; i++) {
                    if (hits[i].nodeType !== 1) continue;
                    if (_insideCustomDef(hits[i])) continue;   // 函数定义里的（含参数）不算违规
                    if (_CUSTOM_FN_RE.test(_cls(hits[i]))) return hits[i];
                }
            } catch (e) {}
            return null;
        }
        // ★ 2026-09-25（用户要求）：_stripCustomFn 已删除 —— 不再从载荷里剔自定义函数积木。
        //   Kitten4 对阵上不存在的自定义函数积木会自动置灰，不需要我们挡。
        // 删掉节点后，克隆体与原树不再对得上 → 用临时离屏 svg 量真实几何范围（用户坐标）
        function _bboxOfDetached(cloneEl) {
            try {
                var svg = document.createElementNS(_SVG_NS, 'svg');
                svg.setAttribute('style', 'position:absolute;left:-99999px;top:0;width:1px;height:1px;overflow:hidden;');
                var c = cloneEl.cloneNode(true);
                c.removeAttribute('style');
                c.removeAttribute('transform');
                svg.appendChild(c);
                (document.body || document.documentElement).appendChild(svg);
                var bb = c.getBBox();
                (svg.parentNode || document.body).removeChild(svg);
                if (bb && bb.width > 0.5 && bb.height > 0.5) {
                    return { x: bb.x - 2, y: bb.y - 2, w: Math.max(1, Math.round(bb.width + 4)), h: Math.max(1, Math.round(bb.height + 4)) };
                }
            } catch (e) {}
            return null;
        }

        // ★ 2026-09-24：图标去重 + 总量封顶。
        //   实测：一段 30 块的脚本，html 里光是 data:image 图标就能到几百 KB（同一个图标反复内嵌），
        //   于是被「太大了」挡下、根本发不出去。
        //   做法：完全相同的 URI 只存一份（第一个留 <image id="ccIN">），其余位置换成 <use xlink:href="#ccIN">。
        // ★ 2026-09-25：上限从 24KB 提到 320KB —— 载荷上限早就是 900KB/1.2MB 了，
        //   24KB 会让图标多的脚本（物理/云/变量图标）**后半段的图标被静默丢掉**
        //   —— 用户报的「发出去的积木有的时候丢失了物理/云或其他图标」就是这个。
        var _IMG_BUDGET = 320000;
        function _dedupeImages(clone) {
            var stat = { uniq: 0, used: 0, dropped: 0, bytes: 0 };
            // ★ 2026-09-25：图标 id 必须**每次序列化都换一个随机基底**。
            //   旧实现是 `'ccI' + stat.uniq` → 每段都从 ccI0 开始；多段打包成一条时
            //   就会出现 `ccI0`×N 的重复 id，`<use href="#ccI0">` 全指到第一段那张图 →
            //   用户看到的「头积木图标满天飞」。
            var _dBase = 'ccI' + Math.floor(Math.random() * 900000000 + 100000000);
            try {
                var imgs = clone.querySelectorAll('image'), map = {};
                for (var i = 0; i < imgs.length; i++) {
                    var im = imgs[i];
                    var href = im.getAttribute('xlink:href') || im.getAttribute('href') || '';
                    if (!/^data:image\//i.test(href)) continue;
                    var id = map[href];
                    if (id) {
                        // 重复图标 → 换成 <use> 引用。
                        // ★ 2026-09-25：**一个属性都不要搬**！<use> 指向 <image> 时，浏览器会把目标
                        //   <image> 连同它自己的 x/y/transform 一起克隆过来渲染；再把 transform 抄一份
                        //   到 <use> 上就是**双重变换** → 图标位置偏掉（用户报的「云变量图标错误且偏移位置」）。
                        //   目标自带全套属性，<use> 只要一个 href。
                        var use = document.createElementNS(_SVG_NS, 'use');
                        use.setAttributeNS('http://www.w3.org/1999/xlink', 'xlink:href', '#' + id);
                        if (im.parentNode) im.parentNode.replaceChild(use, im);
                        stat.used++;
                        continue;
                    }
                    if (stat.bytes + href.length > _IMG_BUDGET) {     // 图标总量超顶 → 这块不带图标
                        if (im.parentNode) im.parentNode.removeChild(im);
                        stat.dropped++;
                        continue;
                    }
                    id = _dBase + stat.uniq;
                    stat.uniq++;
                    stat.bytes += href.length;
                    map[href] = id;
                    im.setAttribute('id', id);   // x/y/width/height 原样保留（第一份就地渲染）
                }
            } catch (e) {}
            return stat;
        }

        // ===== 共享样式表模式：类名命名空间化（k+hash），消息只存结构 + cssUrl =====
        //   同一个 hash 函数在 mkcss.js（生成托管 CSS）与这里（重写 DOM 类名）必须一致
        var _SHARED_CSS_URL = CC_SERVER + '/kitten-blocks.css';
        function _kHash(s) {
            var h = 0x811c9dc5;
            for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
            var x = ('0000000' + h.toString(16));
            return x.slice(x.length - 7);
        }
        function _namespaceClasses(clone) {
            try {
                var apply = function (el) {
                    if (!el || el.nodeType !== 1) return;
                    var cl = _cls(el);
                    if (!cl) return;
                    var toks = cl.split(/\s+/).filter(function (t) { return t && !/^ccb\d+$/.test(t); });
                    if (!toks.length) { try { el.removeAttribute('class'); } catch (e) {} return; }
                    var out = [];
                    for (var i = 0; i < toks.length; i++) out.push('k' + _kHash(toks[i]));
                    el.setAttribute('class', out.join(' '));
                };
                apply(clone);
                var all = clone.querySelectorAll ? clone.querySelectorAll('*') : [];
                for (var i = 0; i < all.length; i++) apply(all[i]);
            } catch (e) {}
        }
        // 主题 CSS 变量：Kitten 的规则里用 var(--theme-color-*)，聊天页没有 → 抓一份跟消息一起走
        function _cssVarsOf(el) {
            var out = [];
            try {
                var cs = window.getComputedStyle(el);
                var n = cs.length || 0;
                for (var i = 0; i < n && out.length < 40; i++) {
                    var p = cs[i];
                    if (!p || p.indexOf('--') !== 0) continue;
                    var v = String(cs.getPropertyValue(p) || '').trim();
                    if (!v || v.length > 60) continue;
                    out.push(p + ':' + v);
                }
            } catch (e) {}
            return out.join(';').slice(0, 2000);
        }

        // ══════════════════════════════════════════════════════════════
        // ★ 2026-10-17【bcmp 积木预览 · 隔离世界侧】
        //   把 .bcmp 角色文件里的积木，用**本编辑器自己的 Blockly** 渲染成 SVG，
        //   再序列化成可外发的 HTML/CSS —— 和「我的积木」完全同源，样式一模一样。
        //   （bcmp 里只有积木类型和槽位，没有任何样式；自己画 SVG 永远对不上。）
        //
        //   ★ 为什么分两步走 postMessage：
        //     - Blockly 对象(WS) 只存在于**主世界**（本文件跑在隔离世界，拿不到）；
        //     - 序列化是纯 DOM 操作，隔离/主世界看到的是**同一份 DOM**，所以放这边做。
        //   因此：主世界渲染 → 这里序列化 → 主世界把 svg 放回原位。
        //   ★★ 全程不碰用户工作区：不 insert、不进剪贴板、不产生 op、不动 maxBlocks。
        window.__ccRenderBcmp = function (xmlText, opt) {
            opt = opt || {};
            /* ★ 2026-10-18：labels = 动态下拉「值→显示名」映射（造型 uuid→名字等），
               透传给主世界 bcmpRenderStage，修下拉框显示「?」。 */
            return _mainAsk('bcmpRenderStage', { xml: String(xmlText || ''), labels: opt.labels || null }, 6000)
                .then(function (r1) {
                    if (!r1 || !r1.ok) {
                        return { ok: false, error: (r1 && r1.error) || '编辑器渲染失败' };
                    }
                    var svg = window.Blockly && window.Blockly.svg;
                    // 隔离世界通常读不到 Blockly，退回页面里的 svg
                    if (!svg) { svg = document.querySelector('svg.blocklySvg') || document.querySelector('.blocklySvg > svg') || null; }
                    var g = null;
                    try { if (svg) g = svg.querySelector('g.blocklyBlockCanvas') || svg.querySelector('g'); } catch (e) { }
                    if (!g) {
                        _mainAsk('bcmpRenderRestore', null, 2500);
                        return { ok: false, error: '没取到渲染结果' };
                    }
                    var res = null, vars = '';
                    /* ★★ 2026-10-18 重叠修复：只序列化主世界标记的 data-cc-tmp-root 根。
                       旧写法 _serializeBlock(g) 抓的是**整个 blocklyBlockCanvas** ——
                       用户工作区已有的积木 / 上次失败残留的临时块会被一起画进 pv，
                       且都挤在同一片画布坐标里 ⇒ 官网 pv 上积木互相重叠（用户截图实锤）。
                       多根时按段竖排打包（与 __ccRenderBcmpMulti 同款盒子）。 */
                    try {
                        var _roots = [];
                        try { _roots = Array.prototype.slice.call(g.querySelectorAll('[data-cc-tmp-root="1"]')); } catch (eR0) { _roots = []; }
                        if (_roots.length) {
                            var parts = [], cssParts = [], wMax = 0, hSum = 0, varsAll = '';
                            for (var _ri = 0; _ri < _roots.length; _ri++) {
                                var _r1 = null;
                                try { _r1 = _serializeBlock(_roots[_ri], { stripCustomFn: false }); } catch (eS1) { _r1 = null; }
                                if (!_r1 || _r1.blocked || !_r1.html) continue;
                                if (!varsAll) { try { varsAll = _cssVarsOf(_roots[_ri]) || ''; } catch (eV1) { varsAll = ''; } }
                                window.__ccBcmpClassSeq = (window.__ccBcmpClassSeq || 950000) + 1;
                                var _box1 = 'ccb' + window.__ccBcmpClassSeq;
                                var _st1 = 'display:block;' + (parts.length ? 'margin-top:12px;padding-top:12px;border-top:1px dashed rgba(255,255,255,0.22);' : '');
                                parts.push('<div class="' + _box1 + '" style="' + _st1 + '">' + _r1.html + '</div>');
                                cssParts.push('.' + _box1 + '{' + _st1 + '}');
                                wMax = Math.max(wMax, _r1.w || 0);
                                hSum += (_r1.h || 0) + (parts.length > 1 ? 25 : 0);
                            }
                            if (parts.length === 1) {
                                res = { html: parts[0], w: wMax, h: hSum };
                            } else if (parts.length > 1) {
                                window.__ccBcmpClassSeq = (window.__ccBcmpClassSeq || 950000) + 1;
                                res = { html: '<div class="ccb' + window.__ccBcmpClassSeq + '" style="display:block">' + parts.join('') + '</div>', css: cssParts.join(''), w: wMax, h: hSum };
                            }
                            vars = varsAll;
                            if (res) res.segs = parts.length;
                        } else {
                            /* 兜底：主世界没打上标记（旧版桥）→ 保持旧行为 */
                            res = _serializeBlock(g, { stripCustomFn: false });
                            vars = _cssVarsOf(g);
                        }
                    } catch (e2) {
                        res = null;
                    }
                    // ★ 无论成败都必须还原，否则用户代码区会被我们搞没
                    return _mainAsk('bcmpRenderRestore', null, 2500).then(function () {
                        if (!res || res.blocked || !res.html) {
                            return { ok: false, error: '积木序列化失败' };
                        }
                        return { ok: true, html: res.html, css: String(res.css || ''), vars: vars, w: res.w || 0, h: res.h || 0, segs: res.segs || 1 };
                    });
                })
                ['catch'](function (e3) {
                    return _mainAsk('bcmpRenderRestore', null, 2000).then(function () {
                        return { ok: false, error: String((e3 && e3.message) || e3) };
                    });
                });
        };

        /* ★ 2026-10-17：把 bcmp 的多段脚本**打包成一份**，和 packSegments 完全同源。
           一段一个 <xml> 分别渲染（Blockly 的 <next> 只能挂一个子块，多段塞同一个 <xml>
           只会保住第一段），再按 packSegments 的规则拼成单个 html/css，
           于是这份 block 能原样塞进 /api/opensource/create 的 block 字段 → 进共享池，
           官网用和「我的积木」**完全一样**的 pv 路径显示。
           ★ 不再让官网去中继提问：看帖的人多半没装扩展、也没开编辑器页。 */
        window.__ccRenderBcmpMulti = function (xmlList, opt) {
            opt = opt || {};
            var list = (xmlList || []).filter(function (x) { return x && String(x).trim(); });
            if (!list.length) return Promise.resolve({ ok: false, error: '没有可渲染的积木' });
            /* ★ 2026-10-18：上限 24→48 —— 猎奇帖 36 段脚本只出了 12 段（服务端 maxRoots:12
               + 这里 24 双重卡），用户质疑「这么少积木」。后端渲染是唯一主通道，放开。 */
            var cap = Math.max(1, Math.min(48, opt.maxRoots || 12));
            var segs = list.slice(0, cap);
            var out = [], cssAll = [], w = 0, h = 0;
            /* 顺序渲染：一次只让编辑器画一段，避免几段叠在同一画布上互相串位 */
            var chain = Promise.resolve();
            segs.forEach(function (x) {
                chain = chain.then(function () {
                    return window.__ccRenderBcmp(String(x), { labels: opt.labels || null }).then(function (r) {
                        if (!r || !r.ok || !r.html) return;
                        /* ★ 2026-10-18：类名计数器必须**页面级唯一**。
                           原来这里写 ++_classSeq —— 那是 packSegments 作用域里的局部变量，
                           跨作用域引用直接 ReferenceError，还被外层 ['catch'](function(){}) 静默吞掉：
                           表现为「每段都渲染+序列化成功，最终却报 积木渲染失败」。
                           改用挂在 window 上的页面级计数器（段位 950000+，与 packSegments 的 900000+ 错开）。 */
                        window.__ccBcmpClassSeq = (window.__ccBcmpClassSeq || 950000) + 1;
                        var box = 'ccb' + window.__ccBcmpClassSeq;
                        var st = 'display:block;' + (out.length ? 'margin-top:12px;padding-top:12px;border-top:1px dashed rgba(255,255,255,0.22);' : '');
                        out.push('<div class="' + box + '" style="' + st + '">' + r.html + '</div>');
                        cssAll.push('.' + box + '{' + st + '}');
                        if (r.css) cssAll.push(r.css);
                        w = Math.max(w, r.w || 0);
                        h += (r.h || 0) + (out.length > 1 ? 25 : 0);
                    })['catch'](function () { });
                });
            });
            return chain.then(function () {
                if (!out.length) return { ok: false, error: '积木渲染失败' };
                /* 单段时不必套外层容器（与既有「我的积木」载荷保持一致） */
                window.__ccBcmpClassSeq = (window.__ccBcmpClassSeq || 950000) + 1;
                var html = out.length === 1 ? out[0] : ('<div class="ccb' + window.__ccBcmpClassSeq + '" style="display:block">' + out.join('') + '</div>');
                return { ok: true, html: html, css: cssAll.join(''), segs: out.length, w: Math.round(w), h: Math.round(h) };
            });
        };

        /* ★ 2026-10-17：接住 SW 转过来的「渲染这个 bcmp」请求。
           官网详情页（codechat.com.cn）里没有 Blockly，画不出真积木，
           所以由 background.js 把请求转给**当前打开的编程猫编辑器页**（就是这个文件所在的地方），
           这里渲染完把 {html,vars,w,h} 原样回传，官网再用和「我的积木」相同的 pv 路径显示。
           —— 只有编辑器页才有 Blockly，所以这个 handler 必须在 kitten4-collab.js，
              放在 content.js 里是错的（那个脚本只跑在 shequ / 官网上）。 */
        try {
            chrome.runtime.onMessage.addListener(function (msg) {
                if (!msg || msg.type !== 'osb_render_bcmp') return;
                var done = false;
                function finish(r) {
                    if (done) return;
                    done = true;
                    try { chrome.runtime.sendMessage({ type: 'osb_render_bcmp_done', _cbId: msg._cbId, result: r }); }
                    catch (e) { }
                }
                try {
                    /* ★ 2026-10-18：官网直传 bcmp 原文（官网页没有 Blockly，也注入不到 bcmp-render.js）。
                       本页 manifest 组③注入了 bcmp-render.js ⇒ 有 CCBcmpRender：先拆成一段段 <xml>，
                       再逐段喂给编辑器自己的 Blockly 真渲染——与「我的积木」packSegments 同一条通道。
                       ★ 判活必须过滤空串：SW 在只有 bcmp 时也会塞 xmls:[undefined]（长度 1），
                         不滤掉会走进 xml 分支 → "undefined" 当 XML 解析 → 空列表 → 假报没有积木。 */
                    var _xmls = (msg.xmls || []).filter(function (x) { return !!x; });
                    var _job;
                    if (msg.bcmp && !_xmls.length) {
                        var _segs = (window.CCBcmpRender && window.CCBcmpRender.buildSegments)
                            ? window.CCBcmpRender.buildSegments(msg.bcmp, { maxRoots: 12 }) : [];
                        /* ★ 2026-10-18：顺手抽出「值→显示名」映射（造型 uuid→名字），
                           修动态下拉显示「?」 */
                        var _labs = (window.CCBcmpRender && window.CCBcmpRender.labelsOf)
                            ? window.CCBcmpRender.labelsOf(msg.bcmp) : null;
                        _job = _segs.length
                            ? window.__ccRenderBcmpMulti(_segs.map(function (s) { return s.xml; }), { labels: _labs })
                            : Promise.resolve({ ok: false, error: 'bcmp 里没有可渲染的积木段' });
                    } else {
                        _job = _xmls.length
                            ? window.__ccRenderBcmpMulti(_xmls, {})
                            : window.__ccRenderBcmp(String(msg.xml || ''), {});
                    }
                    Promise.resolve(_job).then(function (r) {
                        if (!r || !r.ok) { finish({ ok: false, error: (r && r.error) || '渲染失败' }); return; }
                        finish({
                            ok: true,
                            html: String(r.html || ''), css: String(r.css || ''),
                            vars: String(r.vars || ''),
                            segs: Number(r.segs) || 1,
                            w: Number(r.w) || 0, h: Number(r.h) || 0
                        });
                    })['catch'](function (e) {
                        finish({ ok: false, error: String((e && e.message) || e) });
                    });
                } catch (e2) {
                    finish({ ok: false, error: String((e2 && e2.message) || e2) });
                }
            });
        } catch (e3) { /* 没有 runtime（极少见）：忽略 */ }

        function _serializeBlock(root, opt) {
        
            if (!root || root.nodeType !== 1) return null;
            var r = _rectOf(root);
            if (!r || r.width < 8 || r.height < 8) return null;
            // ★ 2026-09-25（用户要求）：不再禁发/过滤自定义函数积木。
            //   Kitten4 对阵上不存在的自定义函数积木会**自动置灰**，不需要我们挡。
            //   所以整段原样发出去（含调用/返回/参数），让 K4 自己认。
            var sharedCss = !!(opt && opt.sharedCss);
            var clone = root.cloneNode(true);
            var defs = _inlineUseSymbols(root, clone);
            // ★ 2026-09-24：共享模式下也要把「上色/字体」内联进去。
            //   实测：不内联时字段框 <rect> 拿不到底色（变黑）、白字也丢失；而托管的 CSS 因为类名不全
            //   （35 个类里 19 个不存在）不能指望。所以两种模式都用同一套属性，共享模式只多保留类名。
            _serWalk(root, clone, true, _propsFor(root), null);
            // ★ 图标去重 / 封顶（在剥 class 之前做，那时 class 还在，便于后续排查）
            var imgStat = { uniq: 0, used: 0, dropped: 0, bytes: 0 };
            try { imgStat = _dedupeImages(clone); } catch (e) {}
            // ★ 2026-09-25（用户要求）：不再从载荷里剔自定义函数积木 —— 原样保留，交给 K4 置灰。
            var filtered = 0;
            // 内联模式不带 class（class 只在共享样式表模式里用，且会换成命名空间名）
            try {
                if (sharedCss) {
                    _namespaceClasses(clone);
                } else {
                    var strip = function (el) {
                        if (!el || el.nodeType !== 1) return;
                        el.removeAttribute('class');
                        for (var i = 0; i < (el.children || []).length; i++) strip(el.children[i]);
                    };
                    strip(clone);
                }
            } catch (e) {}
            var size = _serSize(root, r);
            if (filtered) {
                var bb2 = _bboxOfDetached(clone);
                if (bb2) size = bb2;
            }
            var html = _finishClone(clone, root, size, defs);
            if (!html) return null;
            // 只有真的过滤过东西时，才判断「过滤完是否只剩空壳」
            var _bare = String(html).replace(/<[^>]*>/g, '').replace(/&nbsp;/g, '').trim();
            if (filtered && !_bare && !/<(path|rect|circle|ellipse|line|polyline|polygon|text|image)\b/i.test(html)) return { blocked: 'empty' };
            // ★ 2026-09-24：上限 200KB → 900KB（大脚本 66 块 ~570KB 内联，压缩后更小）
            if (html.length > 900000) return { html: html, w: size.w, h: size.h, filtered: filtered, tooBig: html.length };
            var out = { html: html, w: size.w, h: size.h, filtered: filtered };
            if (sharedCss) { out.cssUrl = _SHARED_CSS_URL; var vars = _cssVarsOf(root); if (vars) out.cssVars = vars; }
            return out;
        }

        // 跟着当前面板的标签走：协作 / 社区 / 私聊
        function _sendBlockToChat(block) {
            var _cu = _currentUser || { id: '', nickname: '我', avatar: '' };
            var _cmq = _cmQuote; _cmClearQuote();
            if (_activeTab === 'community') {
                sendBg({ type: 'send_chat', text: '', quote: _cmq, block: block }, function (d) {
                    if (d && d.success) setTimeout(function () { try { loadCommunityMessages(); } catch (e) {} }, 500);
                    else showToast('发送失败');
                });
            } else if (_dmActiveUserId) {
                sendBg({ type: 'send_dm', text: '', to: _dmActiveUserId, quote: _cmq, block: block }, function (d) {
                    if (!d || !d.success) showToast('发送失败');
                });
            } else {
                sendBg({ type: 'kitten4_send_message', projectId: _projectId, senderId: _cu.id, senderName: _cu.nickname, senderAvatar: _cu.avatar, text: '', quote: _cmq, block: block },
                    function (d) {
                        if (d && d.success) { setTimeout(function () { try { loadMessages(); } catch (e) {} }, 500); }
                        else showToast('发送失败');
                    });
            }
        }

        // ★ 2026-09-23：Shift+拖 → 屏幕上弹诊断面板（不用开 F12，截图就行）
        function _showBlockDebugPanel(res, el) {
            try {
                var old = document.getElementById('cc-block-debug');
                if (old) old.remove();
                res = res || {};
                var html = res.html || '';
                var kids = Array.prototype.map.call(el.children || [], function (c) {
                    var cn = _cls(c); return c.tagName + (cn ? '.' + cn.split(/\s+/)[0].slice(0, 20) : '');
                });
                var texts = (html.match(/<text[^>]*>[\s\S]{0,40}?<\/text>/g) || []).map(function (t) {
                    return t.replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').slice(0, 18);
                });
                var lines = [
                    '结论: ' + (res.blocked ? ('禁发(' + res.blocked + ')') : (res.tooBig ? '太大(' + res.tooBig + 'B)' : '可发送')) + '   已过滤: ' + (res.filtered || 0) + ' 块',
                    '根: ' + el.tagName + '.' + _cls(el).slice(0, 60),
                    '自定义函数积木: ' + (_findCustomFn(el) ? '有（已不过滤，原样发）' : '无') + '  已过滤: ' + (res.filtered || 0) + ' 块',
                    '积木数据(XML): ' + (res.xml ? ('有 ' + res.xml.length + 'B（可放入积木）') : '无（旧消息或未取到 Blockly）'),
                        // ★ 2026-09-24：带上变量定义才能在目标作品里先建出来（否则变量位显示「?」）
                        '变量: ' + ((res.vars && res.vars.length) ? (res.vars.length + ' 个 [' + res.vars.map(function (v) { return v.name + (v.is_global === false ? '(私有)' : ''); }).join(' / ').slice(0, 80) + ']') : '无'),
                    '主世界: ' + (_mainProbe ? ('Blockly=' + (!!_mainProbe.blockly) + ' v' + (_mainProbe.version || '?') + ' 工作区=' + (!!_mainProbe.ws) + ' Xml序列化=' + (!!_mainProbe.hasXml) + '/blocks_xml=' + (!!_mainProbe.hasBlocksXml) + ' 积木数=' + _mainProbe.blocks + ' 顶层=' + _mainProbe.tops) : '桥未响应（主世界脚本未跑/未配置 WAR）'),
                    '直接子节点(' + kids.length + '): ' + kids.join(' | '),
                    '尺寸: ' + res.w + 'x' + res.h + '  html: ' + html.length + 'B',
                    '构成: image=' + ((html.match(/xlink:href="data:image\//g) || []).length) + '个/' +
                        (html.match(/xlink:href="data:[^"]*"/g) || []).reduce(function (a, x) { return a + x.length; }, 0) + 'B' +
                        '  style=' + ((html.match(/style="/g) || []).length) + '个/' +
                        (html.match(/style="[^"]*"/g) || []).reduce(function (a, x) { return a + x.length; }, 0) + 'B' +
                        '  d=' + (html.match(/\sd="[^"]*"/g) || []).reduce(function (a, x) { return a + x.length; }, 0) + 'B',
                    'path=' + ((html.match(/<path/g) || []).length) +
                        '  text=' + texts.length + '  内联fill=' + ((html.match(/fill:rgb/g) || []).length) +
                        '  文字=[' + texts.join(' / ') + ']',
                    'svg 包装: ' + (/^<svg/i.test(html.trim()) ? '有' : '无') +
                        '  viewBox: ' + ((html.match(/viewBox="[^"]*"/) || ['(无)'])[0]),
                    'html 头部: ' + html.slice(0, 150)
                ];
                var box = document.createElement('div');
                box.id = 'cc-block-debug';
                box.style.cssText = 'position:fixed;left:12px;bottom:12px;z-index:2147483647;max-width:min(760px,92vw);' +
                    'max-height:46vh;overflow:auto;background:rgba(12,16,24,.96);color:#c9f7ea;border:1px solid rgba(45,212,191,.5);' +
                    'border-radius:10px;padding:10px 12px;font:12px/1.55 Consolas,Menlo,monospace;white-space:pre-wrap;word-break:break-all;';
                box.textContent = '[CodeChat][block] 诊断\n' + lines.join('\n');
                var btn = document.createElement('button');
                btn.textContent = '关闭';
                btn.style.cssText = 'position:absolute;right:8px;top:6px;background:rgba(45,212,191,.18);color:#c9f7ea;border:1px solid rgba(45,212,191,.5);border-radius:6px;font-size:11px;padding:2px 8px;cursor:pointer;';
                btn.onclick = function () { box.remove(); };
                box.appendChild(btn);
                (document.body || document.documentElement).appendChild(box);
            } catch (e) {}
        }
        async function _captureAndSend(debug) {
            // ★ 优先「编辑器正在拖的那一组」（与光标位置无关），再退到采样/按下时的元素
            var dragRoot = _draggingRootNow();
            try { _mainAsk('probe', null, 80).then(function (r) { if (r && r.data) _mainProbe = r.data; }); } catch (e) {}
            var downEl = _downEl, lastEl = _lastEl;
            var moved = (_downPoint && _upPoint) ? (Math.abs(_upPoint.x - _downPoint.x) + Math.abs(_upPoint.y - _downPoint.y)) : 0;
            // ★ 2026-09-24：Kitten 拖动期不留 blocklyDragging（只有一个空的替身层）——
            //   所以「真的在拖」= 有 blocklyDragging 或有替身层；而抓谁发，优先认**积木本体**（替身层不算）。
            var dragging = !!dragRoot || _kittenDragging();
            var el = (_isBlockEl(dragRoot) && dragRoot) || (_isBlockEl(_grabEl) && _grabEl) || (_isBlockEl(downEl) && downEl) || (_isBlockEl(lastEl) && lastEl) || dragRoot || _grabEl || lastEl || downEl;
            _lastRect = null; _downRect = null; _lastEl = null; _downEl = null; _grabEl = null; _downPoint = null; _upPoint = null;
            if (!el) { showToast('没抓到积木：拖的时候把光标停在积木上，再丢到按钮上'); return; }
            // ★ 2026-09-24：没真在拖积木时不要发（之前长按鼠标 / 随便划过按钮也会发出去）
            if (!dragRoot) {
                if (!dragging && moved < 8) { showToast('没有检测到积木拖拽'); return; }
                // 拖拽起点那块积木本身就是我们要发的（它会跟着鼠标走）；要求：起点确实是积木 + 移动过 10px
                var okFrom = (_isBlockEl(downEl) || _isBlockEl(el)) && moved > 10;
                if (!okFrom && el !== downEl) { showToast('没有检测到积木拖拽'); return; }
            } else if (!downEl && moved < 6) {
                showToast('没有检测到积木拖拽'); return;
            }
            // ★ 2026-09-25（用户要求）：自定义函数积木不再禁发 —— K4 会自己置灰。
            // ★ 2026-09-25：折叠起来的积木 → 先请主世界把它（连折起来的祖先）展开，再抓样式。
            //   放在这里（松手之后）而不是 pointerdown：不干扰 Kitten 的拖拽收尾，
            //   展开后重新定位元素，抓到的就是完整脚本（不是一条折叠条）。
            try {
                if (_bridgeSeen && _isBlockEl(el)) {
                    el.setAttribute('data-cc-pick', '1');
                    var _ex = null;
                    try { _ex = await _mainAsk('expand', null, 1400); } catch (e9) { _ex = null; }
                    var _el2 = null;
                    try { _el2 = document.querySelector('[data-cc-pick="1"]'); } catch (e9) { }
                    if (_isBlockEl(_el2)) el = _el2;
                    if (_ex && _ex.data && _ex.data.expanded) await new Promise(function (r) { setTimeout(r, 280); });
                }
            } catch (e) {}
            var rect = _rectOf(el);
            if (!rect || rect.width < 8 || rect.height < 8) { showToast('这个元素取不出积木结构'); return; }
            showToast('正在读取积木样式…');
            var res = null, mode = 'inline';
            try { res = _serializeBlock(el, { stripCustomFn: false }); } catch (e) { res = null; }
            if (!res) { showToast('这个元素取不出积木结构'); return; }
            // ★ 2026-09-24：内联样式版本太大 → 换成「共享样式表」版本（类名命名空间化 + cssUrl），体积能降一个量级
            // ★ 2026-09-24：共享样式表模式实测会让字段底色/文字变黑（类规则拉不回颜色）——为了渲染正确，
            //   不再自动切过去；上限已提到 900KB + _compactHtml，内联版足够装下大脚本。
            //   （保留 sharedCss 代码路径，但只有内联确实超过上限时才抛开不用）
            if (!res.blocked && res.tooBig) {
                try {
                    var res2 = _serializeBlock(el, { stripCustomFn: false, sharedCss: true });
                    if (res2 && !res2.blocked && res2.html && res2.html.length < res.html.length) { res = res2; mode = 'sharedCss'; }
                } catch (e) {}
            }
            // ★ 顺手带上 Blockly 的积木数据（供「放入积木」用）；拿不到就算了，不影响发送
            try { if (!res.blocked && !res.xml) { var _bx = _blocklyXmlOf(el); if (_bx) res.xml = _bx; } } catch (e) {}
            // ★ 2026-09-24：隔离世界取不到 Blockly → 请主世界桥帮忙（先给它标记是哪一块）
            // ★ 2026-09-24：判据用「主世界桥是否活着」（_bridgeSeen），不用一次性探测结果 ——
            //   _mainProbe 可能是在页面还没加载 Blockly 时抓的，用它做门槛会让按钮永远不出现。
            if (!res.blocked && !res.xml && !res.tooBig && _bridgeSeen) {
                try { el.setAttribute('data-cc-pick', '1'); } catch (e) {}
                _mainAsk('xml', null, 400).then(function (r) {
                    try { el.removeAttribute('data-cc-pick'); } catch (e) {}
                    // ★ 2026-09-24：主世界现在回 { xml, vars }（vars = 这段里引用的变量定义，id→名字）
                    if (r && r.data) {
                        var _dd = r.data;
                        if (_dd && typeof _dd === 'object') {
                            res.xml = String(_dd.xml || '').slice(0, 200000);
                            if (_dd.vars && _dd.vars.length) res.vars = _dd.vars;
                        } else res.xml = String(_dd).slice(0, 200000);
                    }
                    _finishSend(res, mode, el, debug);
                });
                return;
            }
            _finishSend(res, mode, el, debug);
        }
        function _finishSend(res, mode, el, debug) {
            if (res.blocked || res.tooBig) {
                if (debug || window.__ccBlockDebug) { try { _showBlockDebugPanel(res, el); } catch (e) {} }
            }
            if (res.blocked) {
                showToast(res.blocked === 'empty' ? '这段积木没东西可发' : '这段积木发不出去');
                return;
            }
                if (res.tooBig) { showToast('积木太大了（约 ' + Math.round(res.tooBig / 1024) + 'KB），发不出去'); return; }
                try {
                    if (debug || window.__ccBlockDebug) {
                        var chain = [], cur = el;
                        for (var i = 0; i < 6 && cur && cur.nodeType === 1; i++) { chain.push(cur.tagName + (_cls(cur) ? '.' + _cls(cur).slice(0, 80) : '')); cur = cur.parentElement; }
                        console.log('[CodeChat][block] 模式:', mode, ' 节点链:', chain.join('  <  '));
                        console.log('[CodeChat][block] 尺寸:', res.w + 'x' + res.h, ' html:', res.html.length, ' css:', (res.css || '').length);
                        // ★ 决定性诊断：载荷里到底装了几块积木（看文字列表就知道，不用猜）
                        try {
                            var _kids = Array.prototype.map.call(el.children || [], function (c) {
                                var cc0 = _cls(c); return c.tagName + (cc0 ? '.' + cc0.split(/\s+/)[0].slice(0, 18) : '');
                            });
                            var _texts = (res.html.match(/<text[^>]*>[\s\S]{0,40}?<\/text>/g) || []).map(function (t) {
                                return t.replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').slice(0, 16);
                            });
                            console.log('[CodeChat][block] 根:', el.tagName + '.' + _cls(el).slice(0, 50),
                                ' 直接子节点(' + _kids.length + '):', _kids.join(' | '));
                            console.log('[CodeChat][block] 载荷:', res.w + 'x' + res.h,
                                ' path=' + ((res.html.match(/<path/g) || []).length),
                                ' text=' + _texts.length,
                                ' 文字=[' + _texts.join(' / ') + ']',
                                ' 内联fill=' + ((res.html.match(/fill:rgb/g) || []).length),
                                ' opacity=' + ((res.html.match(/opacity/g) || []).length));
                        } catch (e) { console.log('[CodeChat][block] 诊断失败', e && e.message); }
                        console.log('[CodeChat][block] html:', res.html);
                        if (res.css) console.log('[CodeChat][block] css:', res.css);
                    }
                } catch (e) {}
                if (debug) { _showBlockDebugPanel(res, el); return; }
                // ★ 2026-09-25（用户要求）：拖动发送改为「先入待发盘」——可多段一起发，
                //   点「完成添加」后命名 + 选去向（公共频道/协作聊天/私聊/我的积木）。
                if (window.__ccK4MybEnqueue) { window.__ccK4MybEnqueue(res, mode, el); return; }
                showToast('正在发送积木…');
                _sendBlockToChat(res);
                try {
                    var w = document.getElementById('cm-chat-window');
                    if (w && !w.classList.contains('cm-open') && typeof toggleChat === 'function') toggleChat();
                } catch (e) {}
        }
    })();
})();
// 关闭标签页时通知后台
window.addEventListener('beforeunload', function() {
    // ★ 2026-09-20：这里**不发** k4_leave —— 刷新页面也会走 beforeunload，那就变成"刷新一次记一次离开"。
    //   「关页面/断网」交给服务端：WS 断开 → 延迟 30 秒，期间人回来了就取消，真走了才记一条「离开协作」。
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
        b.style.cssText = 'position:fixed;right:16px;bottom:120px;z-index:2147483647;background:#1f2430;color:#fff;border:1px solid rgba(255,255,255,.14);border-radius:12px;padding:12px 14px;font-size:13px;line-height:1.5;box-shadow:0 10px 30px rgba(0,0,0,.45);max-width:330px;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;';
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
// ★ 2026-09-25 「我的积木」K4 侧模块（追加，不动上面的既有逻辑）
//   职责：① 拖动积木改为「入待发盘」（可多段）② 「完成添加」→ 命名 + 选去向
//         ③ 多段打包成一条消息（内部保留段顺序与分段标记）④ 放入积木
//         ⑤ 输入框旁的 </> 选发（含「从本作品中拖动」）⑥ 面板第 4 栏
// ============================================================================
(function () {
    'use strict';
    var K4 = function () { return window.__ccK4 || {}; };
    var MYB = window.CCMyB;
    function toast(m, e) { if (MYB) MYB.toast(m, e); }

    var pending = [];   // [{res, mode, id}]

    // ---------- 类名重映射：多段拼一条消息时，避免两段的 ccbN 撞名 ----------
    function collectClasses(html, css) {
        var set = {};
        var re = /\.(ccb\d+|k[0-9a-f]{5,8})\b/g, m;
        while ((m = re.exec(String(css || '')))) set[m[1]] = 1;
        var re2 = /class="([^"]*)"/g;
        while ((m = re2.exec(String(html || '')))) String(m[1]).split(/\s+/).forEach(function (c) { if (c) set[c] = 1; });
        return Object.keys(set);
    }
    var _classSeq = 900000;
    function remapSegment(seg) {
        // ★ 2026-09-25：必须把 w/h/xml/vars 一起带出去！
        //   之前只返回 {html, css} → 打包后 w/h=0（服务端钳成 1px，气泡里预览根就没尺寸→“发了不显示”），
        //   xml 也丢了（连带「放入积木」按钮一起没）。
        var out = { html: String(seg.html || ''), css: String(seg.css || ''), w: Number(seg.w) || 0, h: Number(seg.h) || 0, xml: String(seg.xml || ''), vars: (seg.vars && seg.vars.length) ? seg.vars : [] };
        var names = collectClasses(out.html, out.css);
        if (!names.length) return out;
        var html = out.html, css = out.css;
        names.forEach(function (old) {
            var nw = 'ccb' + (++_classSeq);
            var reC = new RegExp('\\.' + old.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![0-9a-fA-Z_])', 'g');
            var reA = new RegExp('(?<![-\\w])' + old + '(?![\\w-])', 'g');
            css = css.replace(reC, '.' + nw);
            html = html.replace(reA, nw);
        });
        out.html = html; out.css = css;
        return out;
    }

    // ---------- 多段打包成一条消息 ----------
    function packSegments(list, label) {
        if (!list || !list.length) return { block: { html: '', css: '', w: 0, h: 0, xml: '', vars: [] } };
        var segs = [];
        list.forEach(function (s) {
            var r = s.res || {};
            segs.push(remapSegment({ html: String(r.html || ''), css: String(r.css || ''), w: Number(r.w) || 0, h: Number(r.h) || 0, xml: r.xml || '', vars: r.vars || [] }));
        });
        var parts = [], cssAll = [], w = 0, h = 0, xmlParts = [], vars = [], seenVar = {};
        segs.forEach(function (sg, i) {
            var box = 'ccb' + (++_classSeq);
            var st = 'display:block;' + (i > 0 ? 'margin-top:12px;padding-top:12px;border-top:1px dashed rgba(255,255,255,0.22);' : '');
            parts.push('<div class="' + box + '" style="' + st + '">' + sg.html + '</div>');
            cssAll.push('.' + box + '{' + st + '}');
            if (sg.css) cssAll.push(sg.css);
            w = Math.max(w, sg.w || 0);
            h += (sg.h || 0) + (i > 0 ? 25 : 0);
            var x = String(sg.xml || '');
            if (x) {
                var inner = x.replace(/^\s*<xml[^>]*>/i, '').replace(/<\/xml>\s*$/i, '');
                if (inner) xmlParts.push(inner);
            }
            (sg.vars || []).forEach(function (v) { if (v && v.id && !seenVar[v.id]) { seenVar[v.id] = 1; vars.push(v); } });
        });
        var xml = xmlParts.length ? ('<xml xmlns="http://www.w3.org/1999/xhtml">' + xmlParts.join('') + '</xml>') : '';
        var html = parts.length === 1 ? parts[0] : ('<div class="ccb' + (++_classSeq) + '" style="display:block">' + parts.join('') + '</div>');
        // 单段时不必再套外层容器（保持与老消息一致）
        if (list.length === 1) html = parts[0];
        var css = cssAll.join('');
        // ★ xml / vars 必须放在 block **对象内部**（服务端 cleanBlock 与渲染器都从这里读，
        //   这也是既有「发送积木」的既有格式）。
        return { block: { html: html, css: css, w: Math.round(w), h: Math.round(h), xml: xml || undefined, vars: vars.length ? vars : undefined } };
    }

    // ---------- 待发盘 UI ----------
    function trayEl() {
        var t = document.getElementById('cc-myb-tray');
        if (t) return t;
        t = document.createElement('div');
        t.id = 'cc-myb-tray';
        t.style.cssText = 'display:none;position:fixed;right:18px;bottom:74px;z-index:2147482000;width:236px;max-height:52vh;overflow:auto;' +
            'background:#12161d;border:1px solid rgba(255,255,255,0.14);border-radius:12px;box-shadow:0 16px 44px rgba(0,0,0,0.55);' +
            'padding:10px;font:12.5px/1.5 -apple-system,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;color:#e6e9ef;';
        (document.body || document.documentElement).appendChild(t);
        return t;
    }

    function renderTray() {
        var t = trayEl();
        if (!pending.length) { t.style.display = 'none'; return; }
        t.style.display = 'block';
        var rows = pending.map(function (p, i) {
            var texts = '';
            try {
                texts = String(p.res && p.res.html || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 34);
            } catch (e) { }
            return '<div style="display:flex;align-items:center;gap:6px;padding:5px 6px;margin-bottom:5px;background:#1d2431;border-radius:8px;">' +
                '<span style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#b6bdcc;">' + (i + 1) + '. ' + (texts || '积木段') + '</span>' +
                '<span data-x="rm" data-i="' + i + '" title="移除" style="cursor:pointer;color:#7d8698;font-size:15px;line-height:1;">&times;</span></div>';
        }).join('');
        t.innerHTML = '<div style="display:flex;align-items:center;gap:6px;margin-bottom:8px;">' +
            '<span style="font-weight:600;">待发积木 ' + pending.length + ' 段</span>' +
            '<span style="margin-left:auto;color:#7d8698;font-size:11.5px;">拖更多可继续加</span></div>' + rows +
            '<div style="display:flex;gap:6px;margin-top:8px;">' +
            '<button type="button" data-x="finish" style="flex:1;padding:7px 10px;border:none;border-radius:8px;background:linear-gradient(135deg,#3d86e0,#4a9eff);color:#fff;font:inherit;font-weight:600;cursor:pointer;">完成添加</button>' +
            '<button type="button" data-x="clear" style="padding:7px 10px;border:1px solid rgba(255,255,255,0.14);border-radius:8px;background:#1d2431;color:#b6bdcc;font:inherit;cursor:pointer;">清空</button>' +
            '</div>';
    }

    document.addEventListener('click', function (e) {
        var t = e.target;
        if (!t || !t.closest || !t.closest('#cc-myb-tray')) return;
        var b = t.closest('[data-x]');
        if (!b) return;
        var x = b.getAttribute('data-x');
        if (x === 'rm') { pending.splice(parseInt(b.getAttribute('data-i'), 10), 1); renderTray(); return; }
        if (x === 'clear') { pending = []; renderTray(); toast('已清空待发'); return; }
        if (x === 'finish') { openFinishDialog(); return; }
    }, true);

    // 由 _finishSend 调用：把刚抓到的积木放进待发盘
    window.__ccK4MybEnqueue = function (res, mode, el) {
        try {
            pending.push({ res: res, mode: mode || 'inline', id: 'p' + Date.now() + '_' + pending.length });
            renderTray();
            toast('已加入待发（' + pending.length + ' 段）—— 点「完成添加」继续');
        } catch (e) { toast('加入待发失败', true); }
    };

    // ---------- 「完成添加」对话框 ----------
    // 默认名字：从捕获到的文字里挑一个像“标签”的（跳过纯数字/纯符号，否则会默认叫“0”）
    function defaultName() {
        try {
            var html = String((pending[0] && pending[0].res && pending[0].res.html) || '');
            var re = /<(?:text|tspan)[^>]*>([\s\S]{1,32}?)<\/(?:text|tspan)>/gi, m, best = '';
            while ((m = re.exec(html))) {
                var s = m[1].replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
                if (!s) continue;
                if (/^[\d\s.,:;%+\-*/=<>()（）【】\[\]{}]+$/.test(s)) continue;   // 纯数字/符号不要
                if (s.length > best.length) best = s;
                if (best.length >= 12) break;
            }
            if (best) return best.slice(0, 20);
        } catch (e) { }
        return '积木段';
    }

    function openFinishDialog() {
        if (!pending.length) { toast('还没有待发的积木'); return; }
        var hasDm = !!K4().getDmUser;
        var dmUser = null;
        try { dmUser = K4().getDmUser ? K4().getDmUser() : null; } catch (e) { }
        var defName = defaultName();
        var opt = function (v, t, sub, dis) {
            return '<label class="ccm-opt' + (dis ? ' ccm-opt-dis' : '') + '"><input type="radio" name="ccm-dest" value="' + v + '"' + (dis ? ' disabled' : '') + (v === 'k4' ? ' checked' : '') + '>' +
                '<span class="ccm-opt-t">' + t + (sub ? '<span class="ccm-opt-s">' + sub + '</span>' : '') + '</span></label>';
        };
        var body =
            '<div class="ccm-lb">这段积木叫什么</div>' +
            '<input class="myb-input" id="ccm-name" maxlength="40" value="' + String(defName).replace(/"/g, '&quot;') + '" placeholder="给它起个名字">' +
            '<div class="ccm-lb" style="margin-top:12px">发送到</div>' +
            opt('k4', '协作聊天', '当前作品的所有协作者') +
            opt('public', '社区公共频道', '整个社区可见') +
            opt('dm', '私聊', dmUser ? '' : '先打开一个私聊会话', !dmUser) +
            opt('myb', '添加到「我的积木」', '存进云端，上限 5MB') +
            '<div class="ccm-hint">共 ' + pending.length + ' 段，会打包成一条消息（保留分段标记）。</div>';
        var foot = '<button type="button" class="myb-btn" data-x="cancel">取消</button>' +
            '<button type="button" class="myb-btn myb-btn-primary" data-x="ok">确定</button>';
        var m;
        if (MYB && MYB.modal) m = MYB.modal('完成添加', body, foot);
        else { toast('组件未加载', true); return; }
        var nameInp = m.$('#ccm-name');
        setTimeout(function () { try { nameInp.focus(); nameInp.select(); } catch (e) { } }, 30);
        m.el.addEventListener('click', function (e) {
            var b = e.target.closest ? e.target.closest('[data-x]') : null;
            if (!b) return;
            var x = b.getAttribute('data-x');
            if (x === 'cancel') return m.close();
            if (x !== 'ok') return;
            var name = String(nameInp.value || '').trim() || defName;
            var dest = 'k4';
            var r = m.el.querySelector('input[name="ccm-dest"]:checked');
            if (r) dest = r.value;
            m.close();
            submit(dest, name);
        });
    }

    // ---------- 作品来源（作品名 + 封面）----------
    // ★ 2026-09-25（用户要求）：卡片来源要显示**作品名**和**作品封面缩略图**，
    //   以前 projectName 没填 → 只能降级显示“本作品”。
    //   名字优先从页面 DOM（getWorkNameFromDOM，无网请求）；封面走 background 的
    //   get_work_info（api.codemao.cn/creation-tools/v1/works/<id>，带登录态）。
    function workSource() {
        var k = K4();
        var pid = k.getProjectId ? k.getProjectId() : '';
        var nm = '';
        try { nm = (k.getWorkName && k.getWorkName()) || ''; } catch (e) { }
        return new Promise(function (resolve) {
            var base = { kind: 'self', projectId: pid, projectName: nm, projectThumb: '' };
            var done = false;
            function fin() {
                if (done) return; done = true;
                if (!base.projectName) base.projectName = pid ? ('作品 ' + pid) : '';
                resolve(base);
            }
            try {
                k.sendBg({ type: 'get_work_info', projectId: pid }, function (r) {
                    try {
                        var w = r && r.work;
                        if (w) {
                            if (!base.projectName && w.name) base.projectName = String(w.name).slice(0, 60);
                            if (w.preview) base.projectThumb = String(w.preview);
                        }
                    } catch (e) { }
                    fin();
                });
            } catch (e) { }
            setTimeout(fin, 1800);
        });
    }

    function submit(dest, name) {
        var list = pending.slice();
        var k = K4();
        if (dest === 'myb') {
            if (!MYB) { toast('组件未加载', true); return; }
            // ★ 2026-09-25（用户要求）：多段要放进**同一个积木段**（不是 xx1 / xx2 / xx3），
            //   所以先打包成一条，再存成一个条目。
            var packedM = packSegments(list, name);
            if (!packedM.block.html) { toast('积木数据为空', true); return; }
            toast('正在存入「我的积木」…');
            workSource().then(function (src) {
                return MYB.save({
                    name: name,
                    block: packedM.block,
                    xml: packedM.block.xml || '',
                    vars: packedM.block.vars || [],
                    source: src
                });
            }).then(function () {
                pending = [];
                renderTray();
                toast('已存入「我的积木」');
            }).catch(function (e) { toast(MYB.friendly(e), true); });
            return;
        }
        // 发消息：多段打包成一条
        var packed = packSegments(list, name);
        if (!packed.block.html) { toast('积木数据为空', true); return; }
        var total = (packed.block.html || '').length + (packed.block.css || '').length + ((packed.block.xml || '').length);
        if (total > 900 * 1024) { toast('积木太大了（约 ' + Math.round(total / 1024) + 'KB），发不出去'); return; }
        var label = '【积木段】' + name + (list.length > 1 ? '（共 ' + list.length + ' 段）' : '');
        var cu = k.getUser ? k.getUser() : { id: '', nickname: '我', avatar: '' };
        toast('正在发送…');
        if (dest === 'public') {
            k.sendBg({ type: 'send_chat', text: label, block: packed.block }, function (d) {
                if (d && d.success) { toast('已发送到社区公共频道'); pending = []; renderTray(); }
                else toast('发送失败', true);
            });
        } else if (dest === 'dm') {
            var to = k.getDmUser ? k.getDmUser() : null;
            if (!to) { toast('请先打开一个私聊会话', true); return; }
            k.sendBg({ type: 'send_dm', text: label, to: to, block: packed.block }, function (d) {
                if (d && d.success) { toast('已发送到私聊'); pending = []; renderTray(); }
                else toast('发送失败', true);
            });
        } else {
            k.sendBg({ type: 'kitten4_send_message', projectId: (k.getProjectId ? k.getProjectId() : ''), senderId: cu.id, senderName: cu.nickname, senderAvatar: cu.avatar, text: label, block: packed.block },
                function (d) {
                    if (d && d.success) { toast('已发送到协作聊天'); pending = []; renderTray(); }
                    else toast('发送失败', true);
                });
        }
    }
    function finishBatch(done, failed) {
        pending = [];
        renderTray();
        toast(failed ? ('存入 ' + done + ' 段，' + failed + ' 段失败') : ('已存入「我的积木」' + done + ' 段'), !!failed);
    }

    // ---------- 放入积木 ----------
    function insertItem(item) {
        var k = K4();
        if (!item || !item.xml) { toast('这段积木没有可插入的数据', true); return; }
        if (!k.mainAsk) { toast('当前页面不支持放入积木', true); return; }
        toast('正在放入代码页…');
        k.mainAsk('insert', { xml: item.xml, vars: item.vars || [] }, 6000).then(function (r) {
            if (r && r.ok) {
                // ★ 2026-09-25：校验一下到底插全了没（**真块**数 vs xml 声明数，影子块不算）
                //   ★★ 只报数字，不自动撤销/不自动重发：自动那一套会把粘贴收尾时机搞乱
                //   （用户报的「拿开机木后输入框/选择框直接消失」）。
                var dd = r.data || {};
                var short = (typeof dd.got === 'number' && dd.want && dd.got < dd.want);
                if (short) {
                    toast('插入不完整（' + dd.got + '/' + dd.want + ' 块）：缺的没插进去', true);
                    return;
                }
                toast('已放入当前代码页');
                return;
            }
            k.mainAsk('prepare', { xml: item.xml, vars: item.vars || [] }, 2000).then(function (r2) {
                if (r2 && r2.ok) toast('积木已准备：到代码页按 Ctrl+V 粘贴');
                else toast('插入失败，请重试', true);
            });
        });
    }

    // ---------- </> 选发 ----------
    /* ★ 2026-12-26 输入区四个按钮已并入「+」抽屉，#cm-myblocks-btn 不复存在。
       原逻辑（点按钮 → 打开积木选择器 → 按当前面板路由发送）整段保留，
       改成模块级入口，由抽屉的「积木」项调用（跨作用域，挂到 window 上）。 */
    function openMyBlocksPicker() {
            if (!MYB) { toast('组件未加载', true); return; }
            MYB.picker({
                title: '发送「我的积木」里的积木段',
                extraHtml: '<div class="ccm-drag"><span class="ccm-drag-t">从本作品中拖动</span>' +
                    '<span class="ccm-drag-s">把代码页里的积木拖到聊天按钮上，可连续拖多段，再点「完成添加」</span>' +
                    '<button type="button" class="myb-btn" id="ccm-drag-btn">知道了</button></div>',
                onChoose: function (item) {
                    var label = '【积木段】' + item.name + (item.source && item.source.kind === 'other' && item.source.nickname ? ' · 来自 ' + item.source.nickname : '');
                    var k = K4();
                    var cu = k.getUser ? k.getUser() : { id: '', nickname: '我', avatar: '' };
                    var tab = k.getActiveTab ? k.getActiveTab() : 'chat';
                    var dm = k.getDmUser ? k.getDmUser() : null;
                    var block = { html: item.block && item.block.html, css: item.block && item.block.css, w: item.block && item.block.w, h: item.block && item.block.h, xml: item.xml, vars: item.vars };
                    var warnShare = item.shareCode
                        ? '该积木已有分享码（' + item.shareCode + '），可能是不会公开的。确定要发送吗？'
                        : '';
                    function doSend() {
                        toast('正在发送…');
                        if (tab === 'community') {
                            k.sendBg({ type: 'send_chat', text: label, block: block }, function (d) {
                                if (d && d.success) toast('已发送到社区公共频道'); else toast('发送失败', true);
                            });
                        } else if (dm) {
                            k.sendBg({ type: 'send_dm', text: label, to: dm, block: block }, function (d) {
                                if (d && d.success) toast('已发送到私聊'); else toast('发送失败', true);
                            });
                        } else {
                            k.sendBg({ type: 'kitten4_send_message', projectId: (k.getProjectId ? k.getProjectId() : ''), senderId: cu.id, senderName: cu.nickname, senderAvatar: cu.avatar, text: label, block: block },
                                function (d) { if (d && d.success) toast('已发送到协作聊天'); else toast('发送失败', true); });
                        }
                    }
                    if (warnShare) {
                        if (!window.confirm(warnShare)) return;
                    }
                    doSend();
                }
            });
            setTimeout(function () {
                var db = document.getElementById('ccm-drag-btn');
                if (db) db.addEventListener('click', function () { var o = document.querySelector('.myb-ov'); if (o) o.remove(); toast('把积木拖到聊天按钮上即可加入待发'); });
            }, 60);
    }
    window._k4OpenMyBlocksPicker = openMyBlocksPicker;

    // ---------- 面板第 4 栏「积木」（我的积木 + 积木分享码 子页） ----------
    var _mybMounted = false;
    window.__ccK4MountMyb = function () {
        var host = document.getElementById('k4-myb-panel');
        if (!host || !MYB) return;
        if (_mybMounted) { try { host.__ccInst && host.__ccInst.reload(); } catch (e) { } return; }
        host.innerHTML = '';
        host.__ccInst = MYB.mountPanel(host, {
            mode: 'panel',
            canInsert: true,
            onInsert: insertItem,
            onShare: function (item, reload) { MYB.askShare(item, reload); }
        });
        _mybMounted = true;
    };
    // 从通知等方式过来的「打开我的积木」指令
    try {
        chrome.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
            if (msg && msg.type === 'cc_open_myb') {
                try {
                    K4().switchTab && K4().switchTab('myb');
                    var host = document.getElementById('k4-myb-panel');
                    if (host && host.__ccInst && msg.view === 'share') host.__ccInst.showView('share');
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
