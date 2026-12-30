// CodeChat 弹窗逻辑
(function () {
    'use strict';

    var THEMES = ['dark-green', 'deep-blue', 'light-blue', 'vibrant-orange', 'girly-pink'];

    // ===== 视图切换（首页 <-> 设置页） =====
    // 2026-08-29：设置改为独立高级设置窗口（settings.html），popup 内嵌页不再使用
    var homeView = document.getElementById('view-home');
    var settingsView = document.getElementById('view-settings');

    function openSettings() {
        // 打开独立的设置窗口（银狐风格高级设置页）
        try { chrome.tabs.create({ url: chrome.runtime.getURL('settings.html') }); } catch (e) {}
    }
    function closeSettings() {
        settingsView.classList.remove('active');
        homeView.classList.add('active');
    }
    var openBtn = document.getElementById('open-settings');
    var backBtn = document.getElementById('settings-back');
    if (openBtn) openBtn.addEventListener('click', openSettings);
    if (backBtn) backBtn.addEventListener('click', closeSettings);

    // ===== 设置分页 =====
    var tabBtns = document.querySelectorAll('.tab-btn');
    var panels = document.querySelectorAll('.tab-panel');
    tabBtns.forEach(function (btn) {
        btn.addEventListener('click', function () {
            tabBtns.forEach(function (b) { b.classList.remove('active'); });
            panels.forEach(function (p) { p.classList.remove('active'); });
            btn.classList.add('active');
            var name = btn.getAttribute('data-tab');
            var panel = document.querySelector('.tab-panel[data-panel="' + name + '"]');
            if (panel) {
                panel.classList.add('active');
                // 重新触发进入动画
                panel.classList.remove('rise');
                void panel.offsetWidth;
                panel.classList.add('rise');
            }
        });
    });

    // ===== 主题 =====
    function applyTheme(t) {
        if (THEMES.indexOf(t) === -1) t = 'dark-green';
        document.documentElement.setAttribute('data-theme', t);
        var btns = document.querySelectorAll('.theme-btn');
        btns.forEach(function (b) {
            b.classList.toggle('active', b.getAttribute('data-theme') === t);
        });
    }

    function loadTheme() {
        try {
            chrome.storage.local.get('cm_theme', function (r) {
                applyTheme((r && r.cm_theme) || 'dark-green');
            });
        } catch (e) { applyTheme('dark-green'); }
    }

    document.querySelectorAll('.theme-btn').forEach(function (btn) {
        btn.addEventListener('click', function () {
            var t = btn.getAttribute('data-theme');
            applyTheme(t);
            try { chrome.storage.local.set({ cm_theme: t }); } catch (e) {}
        });
    });

    // ===== 用户信息 =====
    function renderUser(user) {
        var nameEl = document.getElementById('user-name');
        var idEl = document.getElementById('user-id');
        var avatarEl = document.getElementById('user-avatar');
        if (user && user.id) {
            nameEl.textContent = user.nickname || ('用户' + user.id);
            idEl.textContent = 'ID: ' + user.id;
            if (user.avatar) {
                avatarEl.src = user.avatar;
                avatarEl.style.display = '';
            } else {
                avatarEl.style.display = 'none';
            }
        } else {
            nameEl.textContent = '未登录';
            idEl.textContent = '请在编程猫页面登录后查看';
            avatarEl.style.display = 'none';
        }
    }

    var _userTries = 0;
    function fetchUser() {
        try {
            chrome.runtime.sendMessage({ type: 'get_user_info' }, function (resp) {
                if (chrome.runtime.lastError) { renderUser(null); return; }
                /* ★ 2026-10-20【论坛反馈「显示未登录但功能正常」】
                   SW 刚唤醒时第一次取用户会偶发失败，旧代码一次失败就锁死「未登录」。
                   现在缓存里也取不到时，再问一次 check_login（内部已带缓存回落），最多两次。 */
                if (!(resp && resp.user && resp.user.id) && _userTries < 2) {
                    _userTries++;
                    chrome.runtime.sendMessage({ type: 'check_login' }, function (r2) {
                        if (!chrome.runtime.lastError && r2 && r2.user && r2.user.id) {
                            renderUser(r2.user);
                            _ppMyId = String(r2.user.id); _ppRememberMe(r2.user);
                            try { ppRenderOnline(); } catch (e) {}
                        } else {
                            setTimeout(fetchUser, 800);
                        }
                    });
                    return;
                }
                renderUser(resp && resp.user);
                // ★ 2026-09-19：记下自己的 uid，在线/用户列表里把自己排掉（不然能点开和自己的私聊）
                _ppMyId = (resp && resp.user && resp.user.id) ? String(resp.user.id) : '';
                _ppRememberMe(resp && resp.user);
                try { ppRenderOnline(); } catch (e) {}
                try { prRenderApps(); } catch (e) {}
                try { ppApplyUserFilter(); } catch (e) {}
            });
        } catch (e) { renderUser(null); }
    }

    // ===== WebSocket 状态 =====
    var WS_TEXT = {
        connected: '已连接',
        connecting: '连接中…',
        disconnected: '未连接'
    };

    function renderWs(status) {
        var dot = document.getElementById('ws-dot');
        var text = document.getElementById('ws-text');
        status = status || 'disconnected';
        dot.className = 'ws-dot ' + status;
        text.textContent = '连接状态：' + (WS_TEXT[status] || '未知');
    }

    function fetchWs() {
        try {
            chrome.runtime.sendMessage({ type: 'get_ws_status' }, function (resp) {
                if (chrome.runtime.lastError) { renderWs('disconnected'); return; }
                renderWs(resp && resp.status);
            });
        } catch (e) { renderWs('disconnected'); }
    }

    // ===== 重要更新检测 =====
    function checkImportantUpdate() {
        try {
            chrome.storage.local.get('cm_important_update', function(r) {
                var info = r && r.cm_important_update;
                if (!info) return;
                var curVer = (chrome.runtime.getManifest && chrome.runtime.getManifest().version) || '0';
                // 版本已匹配或更新，清除过期提示
                if (info.version && curVer >= info.version) {
                    chrome.storage.local.remove('cm_important_update', function(){});
                    var banner = document.getElementById('popup-update-banner');
                    if (banner) banner.style.display = 'none';
                    return;
                }
                var banner = document.getElementById('popup-update-banner');
                var msgEl = document.getElementById('popup-update-msg');
                var linkEl = document.getElementById('popup-update-link');
                if (banner) {
                    banner.style.display = 'flex';
                    if (msgEl) msgEl.textContent = info.message || '部分功能已不可用，请立即更新。';
                    if (linkEl) linkEl.href = info.url || 'https://microsoftedge.microsoft.com/addons/detail/chcemeffmjfjcmekjdoobbbbhficellf';
                }
            });
        } catch (e) {}
    }

    // ===== 固定检测 =====
    function checkPinned() {
        try {
            if (chrome.action && chrome.action.getUserSettings) {
                chrome.action.getUserSettings(function(settings) {
                    if (settings && settings.pinned === false) {
                        var tip = document.getElementById('popup-pin-tip');
                        if (tip) tip.style.display = 'flex';
                    }
                });
            }
        } catch (e) {}
    }

    // ===== 更多设置 =====
    var SETTINGS_KEYS = ['cm_show_badge', 'cm_enable_notify'];
    var SETTINGS_DEFAULTS = { cm_show_badge: true, cm_enable_notify: true };

    // 邮件通知偏好 key 列表
    var EMAIL_PREF_KEYS = [
        'cm_email_join',       // 有人加入协作
        'cm_email_apply',      // 收到加入申请
        'cm_email_security'    // 账号安全提醒
    ];
    var EMAIL_PREF_DEFAULTS = { cm_email_join: true, cm_email_apply: true, cm_email_security: true };

    function loadSettings() {
        try {
            chrome.storage.local.get(SETTINGS_KEYS, function(r) {
                var badgeEl = document.getElementById('set-badge');
                var notifyEl = document.getElementById('set-notify');
                if (badgeEl) badgeEl.checked = r.cm_show_badge !== false;
                if (notifyEl) notifyEl.checked = r.cm_enable_notify !== false;
            });
        } catch (e) {}
    }

    function saveSetting(key, val) {
        try {
            var obj = {};
            obj[key] = val;
            chrome.storage.local.set(obj);
            // 通知 content script 刷新（等级头衔需要立即生效）
            if (key === 'cm_show_badge') {
                chrome.tabs.query({ url: 'https://shequ.codemao.cn/*' }, function(tabs) {
                    tabs.forEach(function(tab) {
                        if (tab.id) chrome.tabs.sendMessage(tab.id, { type: 'refresh_badge_setting', showBadge: val }).catch(function(){});
                    });
                });
            }
        } catch (e) {}
    }

    // 官网同步授权开关
    function initSiteSync() {
        var el = document.getElementById('set-site-sync');
        if (!el) return;
        try {
            chrome.storage.local.get('codechat_site_sync', function(r) {
                el.checked = !!r.codechat_site_sync;
            });
        } catch(e) {}
        el.addEventListener('change', function() {
            var on = this.checked;
            try { chrome.storage.local.set({ codechat_site_sync: on }); } catch(e){}
            try {
                chrome.runtime.sendMessage({ type: on ? 'GRANT_SITE_SYNC' : 'REVOKE_SITE_SYNC' }, function(){});
            } catch(e) {}
        });
    }

    // ===== 详细状态开关（隐私） =====
    function initDetailedStatus() {
        var el = document.getElementById('set-detailed');
        if (!el) return;
        try {
            chrome.storage.local.get('cm_allow_detailed_status', function(r) {
                el.checked = (r.cm_allow_detailed_status !== false);
            });
        } catch (e) { el.checked = true; }
        el.addEventListener('change', function() {
            var on = this.checked;
            try {
                chrome.storage.local.set({ cm_allow_detailed_status: on });
                // background 的 storage.onChanged 会自动按新规则重新上报
            } catch (e) {}
        });
    }

    // ===== 恢复默认设置 =====
    function initReset() {
        var el = document.getElementById('reset-settings');
        if (!el) return;
        el.addEventListener('click', function() {
            if (!window.confirm('确定恢复默认设置？将清除主题、通知、隐私等本地偏好（不影响登录状态）。')) return;
            try {
                chrome.storage.local.remove(['cm_theme', 'cm_show_badge', 'cm_enable_notify', 'cm_allow_detailed_status', 'codechat_site_sync',
                    'cm_email_join', 'cm_email_apply', 'cm_email_security'], function() {
                    applyTheme('dark-green');
                    loadSettings();
                    initDetailedStatus();
                    initSiteSync();
                    try { chrome.runtime.sendMessage({ type: 'reload_settings' }, function(){}); } catch (e) {}
                });
            } catch (e) {}
        });
    }

    // ===== 隐私政策跳转 =====
    function initPrivacyLinks() {
        ['open-privacy', 'about-privacy'].forEach(function(id) {
            var el = document.getElementById(id);
            if (!el) return;
            el.addEventListener('click', function(e) {
                e.preventDefault();
                try { chrome.tabs.create({ url: chrome.runtime.getURL('privacy.html') }); } catch (e) {}
            });
        });
    }

    // 绑定设置开关事件
    function initSettings() {
        loadSettings();
        var badgeEl = document.getElementById('set-badge');
        var notifyEl = document.getElementById('set-notify');
        if (badgeEl) badgeEl.addEventListener('change', function(){ saveSetting('cm_show_badge', this.checked); });
        if (notifyEl) notifyEl.addEventListener('change', function(){ saveSetting('cm_enable_notify', this.checked); });

        // 邮件通知偏好
        loadEmailPrefs();
        var emailJoinEl = document.getElementById('set-email-join');
        var emailApplyEl = document.getElementById('set-email-apply');
        var emailSecurityEl = document.getElementById('set-email-security');
        if (emailJoinEl) emailJoinEl.addEventListener('change', function(){ saveEmailPref('cm_email_join', this.checked); });
        if (emailApplyEl) emailApplyEl.addEventListener('change', function(){ saveEmailPref('cm_email_apply', this.checked); });
        if (emailSecurityEl) emailSecurityEl.addEventListener('change', function(){ saveEmailPref('cm_email_security', this.checked); });
    }

    // ===== 邮件通知偏好 =====
    function loadEmailPrefs() {
        try {
            chrome.storage.local.get(EMAIL_PREF_KEYS, function(r) {
                var joinEl = document.getElementById('set-email-join');
                var applyEl = document.getElementById('set-email-apply');
                var securityEl = document.getElementById('set-email-security');
                if (joinEl) joinEl.checked = r.cm_email_join !== false;
                if (applyEl) applyEl.checked = r.cm_email_apply !== false;
                if (securityEl) securityEl.checked = r.cm_email_security !== false;
            });
        } catch (e) {}
    }

    function saveEmailPref(key, val) {
        try {
            var obj = {};
            obj[key] = val;
            chrome.storage.local.set(obj);
            // 同步到后端
            syncEmailPrefsToServer();
        } catch (e) {}
    }

    function syncEmailPrefsToServer() {
        try {
            chrome.storage.local.get(EMAIL_PREF_KEYS, function(r) {
                var prefs = {
                    join: r.cm_email_join !== false,
                    apply: r.cm_email_apply !== false,
                    security: r.cm_email_security !== false
                };
                // 获取当前用户 ID
                chrome.runtime.sendMessage({ type: 'get_user_info' }, function(resp) {
                    if (chrome.runtime.lastError || !resp || !resp.user || !resp.user.id) return;
                    var uid = resp.user.id;
                    fetch(CC_API + '/codemao/email/preferences', {
                        method: 'POST',
                        credentials: 'include',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ userId: uid, prefs: prefs })
                    }).catch(function(){});
                });
            });
        } catch (e) {}
    }

    // ===== ★ 2026-09-19：在线 / 历史私聊 / 用户 面板 =====
    var SITE = CC_SERVER + '';
    var PP_STATUS = { online: '在线', creating: '创作中', on_site: '在官网', on_pickcat: '在 PICKCAT' };
    var _ppAllUsers = [];
    var _ppMyId = '';
    var _ppMyNick = '';   /* ★ dev346：自己的昵称，ID 形态对不上时兜底排除自己 */
    /* ★ dev345：自己的全部身份 ID（ccUid / shequ uid / legacy），用于排除自己。
       旧代码只比 String(u.id)===_ppMyId，ccUid 与 shequ uid 形态不同时排不掉
       ⇒ 自己出现在列表 → 点击 → background open_dm 跳编程猫 → content 反复弹「不能和自己私聊」。 */
    var _ppMyIds = {};
    function _ppIsMe(u) {
        /* dev346：支持传 id 字符串或用户对象；ID 形态对不上时用昵称兜底 */
        var id = (u && typeof u === 'object') ? u.id : u;
        var k = String(id || '');
        if (k && _ppMyIds[k]) return true;
        if (u && typeof u === 'object' && u.nickname && _ppMyNick && String(u.nickname) === _ppMyNick) return true;
        return false;
    }
    function _ppRememberMe(u) {
        _ppMyIds = {};
        if (!u) return;
        ['id', 'ccUid', 'legacyId', 'sqId', 'bcmId'].forEach(function (k) {
            if (u[k] != null && u[k] !== '') _ppMyIds[String(u[k])] = 1;
        });
        if (u.nickname) _ppMyNick = String(u.nickname);
    }

    function ppEsc(s) {
        return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
            return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
        });
    }
    /* ★★★ dev324 修「Executing inline event handler violates CSP 'script-src self'」：
       popup.html 的 CSP 没有 'unsafe-inline'，所以 <img onerror="..."> 这类内联属性
       一律被浏览器拒绝执行（每次渲染都刷一条 CSP 报错）。
       修法：不写内联属性，改用 <img data-pp-imgfb="1"> 标记 + 捕获阶段的 error 监听
       （error 不冒泡，但 document 上 capture=true 能收到）。 */
    function ppBindImgFallback() {
        if (window.__ppImgFallback) return;
        window.__ppImgFallback = true;
        try {
            document.addEventListener('error', function (ev) {
                var t = ev && ev.target;
                if (!t || t.tagName !== 'IMG') return;
                if (!t.getAttribute || !t.getAttribute('data-pp-imgfb')) return;
                try {
                    t.style.display = 'none';
                    var ns = t.nextElementSibling;
                    if (ns && /pp-fallback/.test(String(ns.className || ''))) ns.style.display = 'flex';
                } catch (e) {}
            }, true);
        } catch (e) {}
    }
    ppBindImgFallback();
    /* ★ dev348：popup 双头像 —— 与内容面板一致，有 pickcat 身份的用户右下叠小头像 */
    function _ppAvatarUrl(s) {
        s = String(s || '');
        if (!s) return '';
        var _site = (window.CCShared && CCShared.SITE) || window.CC_SERVER || '';
        if (s.indexOf('/api/cc/avatar-proxy') === 0) return _site + s;
        if (_site && s.indexOf(_site + '/api/cc/avatar-proxy') === 0) return s;
        if (s.indexOf('https://shequ.pickcat.com/api/v1/') === 0) return (window.CCShared ? CCShared.SITE : '') + '/api/cc/avatar-proxy?url=' + encodeURIComponent(s.slice('https://shequ.pickcat.com'.length));
        if (s.indexOf('/api/v1/') === 0) return (window.CCShared ? CCShared.SITE : '') + '/api/cc/avatar-proxy?url=' + encodeURIComponent(s);
        if (/^[0-9a-f-]{8,}$/i.test(s)) return (window.CCShared ? CCShared.SITE : '') + '/api/cc/avatar-proxy?url=' + encodeURIComponent('/api/v1/avatars/' + s);
        if (s.charAt(0) === '/') return '';
        return s;
    }
    function ppAvatarHtml(u) {
        var isPc = u && u.pc && u.pc.uuid;
        var big = (u && u.avatar) || '';
        var bigNick = (u && u.nickname) || '';
        var small = '';
        if (isPc) {
            /* 焦点：popup 在编程猫场景，主头像用社区脸，小头像用 pickcat 脸 */
            small = _ppAvatarUrl(u.pc.avatar || '');
        }
        var html = '';
        if (big) {
            html = '<img src="' + ppEsc(_ppAvatarUrl(big)) + '" alt="" referrerpolicy="no-referrer" data-pp-imgfb="1">'
                + '<div class="pp-fallback" style="display:none;">' + ppEsc(((bigNick || '?').charAt(0) || '?').toUpperCase()) + '</div>';
        } else {
            html = '<div class="pp-fallback">' + ppEsc(((bigNick || '?').charAt(0) || '?').toUpperCase()) + '</div>';
        }
        if (small) {
            html = '<span class="pp-av-wrap" style="position:relative;display:inline-flex;flex-shrink:0;">' + html
                + '<img class="pp-av-small" src="' + ppEsc(small) + '" title="TA 的另一身份" style="position:absolute;right:-3px;bottom:-3px;width:12px;height:12px;border-radius:50%;object-fit:cover;border:1.5px solid #fff;z-index:2;" data-pp-imgfb="hide"></span>';
        }
        return html;
    }
    // ★ 2026-09-19：置顶（与社区面板/扩展面板共用 cm_dm_prefs）—— 弹窗里也要有置顶组
    var _ppPrefs = {};
    function ppIsPinned(uid) { var p = _ppPrefs[String(uid)] || {}; return !!p.pin; }
    function ppPinnedIds() {
        return Object.keys(_ppPrefs).filter(function (k) { return _ppPrefs[k] && _ppPrefs[k].pin; });
    }
    function ppGroupHtml(title, rows) {
        if (!rows || !rows.length) return '';
        return '<div class="pp-group">' + ppEsc(title) + '</div>' + rows.join('');
    }
    function ppRowHtml(u, sub, stateKey, pinned) {
        var st = PP_STATUS[stateKey] || '';
        var dot = stateKey ? '<span class="pp-dot ' + stateKey + '"></span>' : '';
        return '<div class="pp-row" data-uid="' + ppEsc(u.id) + '" data-uname="' + ppEsc(u.nickname || '') + '" data-uavatar="' + ppEsc(u.avatar || '') + '">'
            + ppAvatarHtml(u)
            + '<div class="pp-main"><div class="pp-name">' + ppEsc(u.nickname || ('用户' + u.id)) + '</div>'
            + (sub ? '<div class="pp-sub">' + ppEsc(sub) + '</div>' : '') + '</div>'
            + (pinned ? '<span class="pp-pin">置顶</span>' : '')
            + (st ? '<span class="pp-state">' + dot + st + '</span>' : '')
            + '</div>';
    }
    // 置顶的人可能不在线：用私聊资料缓存补名字/头像
    function ppPinnedRow(u, prof, subSuffix, stateKey) {
        var p = (prof && prof[u.id]) || {};
        return ppRowHtml({
            id: u.id,
            nickname: u.nickname || p.nickname || ('用户' + u.id),
            avatar: u.avatar || p.avatar || ''
        }, '置顶联系人' + (subSuffix || ''), stateKey || '', true);
    }
    function ppSetList(name, html) {
        var box = document.querySelector('.pp-list[data-pp-body="' + name + '"]');
        if (box) box.innerHTML = html || '<div class="pp-empty">加载失败</div>';
    }
    function ppRenderOnline() {
        try {
            chrome.storage.local.get(['cm_dm_profiles', 'cm_dm_prefs'], function (r) {
                _ppPrefs = (r && r.cm_dm_prefs) || {};
                var prof = (r && r.cm_dm_profiles) || {};
                chrome.runtime.sendMessage({ type: 'get_online' }, function (resp) {
                    if (chrome.runtime.lastError) { ppSetList('online', ''); return; }
                    var users = ((resp && resp.users) || []).filter(function (u) { return !_ppIsMe(u); });
                    var numEl = document.getElementById('pp-online-num');
                    if (numEl) numEl.textContent = users.length ? String(users.length) : '';
                    var byId = {};
                    users.forEach(function (u) { byId[String(u.id)] = u; });
                    // ★ 置顶组：在线的显示实时状态，不在线的按「离线」列出来（能直接点开私聊）
                    var pinRows = ppPinnedIds().map(function (uid) {
                        var u = byId[uid];
                        return u ? ppPinnedRow(u, prof, '', u.status || 'online') : ppPinnedRow({ id: uid }, prof, '，离线', '');
                    });
                    var rest = users.filter(function (u) { return !ppIsPinned(u.id); });
                    if (!rest.length && !pinRows.length) { ppSetList('online', '<div class="pp-empty">当前没有其他人在线</div>'); return; }
                    ppSetList('online', ppGroupHtml('置顶', pinRows) + ppGroupHtml('在线', rest.map(function (u) { return ppRowHtml(u, '', u.status || 'online'); })));
                });
            });
        } catch (e) { ppSetList('online', ''); }
    }
    function ppRenderDMs() {
        try {
            chrome.storage.local.get(['cm_dm_sessions', 'cm_dm_profiles', 'cm_dm_prefs'], function (r) {
                var sess = (r && r.cm_dm_sessions) || {};
                var prof = (r && r.cm_dm_profiles) || {};
                _ppPrefs = (r && r.cm_dm_prefs) || {};
                var list = Object.keys(sess).map(function (uid) {
                    var s = sess[uid] || {};
                    var ms = s.messages || [];
                    var last = ms.length ? ms[ms.length - 1] : null;
                    return { id: uid, last: last, at: (last && (last.time || last.ts || 0)) || 0, profile: prof[uid] || {} };
                }).filter(function (x) { return !!x.last; })
                    .sort(function (a, b) { return b.at - a.at; })
                    .slice(0, 30);
                if (!list.length) { ppSetList('dm', '<div class="pp-empty">还没有私聊记录</div>'); return; }
                var _rowOf = function (x) {
                    var u = { id: x.id, nickname: x.profile.nickname || ('用户' + x.id), avatar: x.profile.avatar || '' };
                    var t = x.last || {};
                    var prev = (t.text || '').toString().slice(0, 26) || (t.image ? '[图片]' : '[消息]');
                    return ppRowHtml(u, prev, '', ppIsPinned(x.id));
                };
                // ★ 置顶的排到最上面的「置顶」组
                var pinList = list.filter(function (x) { return ppIsPinned(x.id); });
                var restList = list.filter(function (x) { return !ppIsPinned(x.id); });
                ppSetList('dm', ppGroupHtml('置顶', pinList.map(_rowOf)) + ppGroupHtml('最近私聊', restList.map(_rowOf)));
            });
        } catch (e) { ppSetList('dm', ''); }
    }
    function ppRenderUsers() {
        try {
            chrome.storage.local.get('cm_dm_prefs', function (r0) {
                _ppPrefs = (r0 && r0.cm_dm_prefs) || {};
                chrome.runtime.sendMessage({ type: 'get_all_users' }, function (resp) {
                    if (chrome.runtime.lastError) { ppSetUserList([]); return; }
                    _ppAllUsers = (resp && resp.users) || [];
                    ppApplyUserFilter();
                });
            });
        } catch (e) { ppSetUserList([]); }
    }
    function ppSetUserList(list) {
        var box = document.getElementById('pp-users-box');
        if (!box) return;
        if (!list.length) { box.innerHTML = '<div class="pp-empty">没有匹配的用户</div>'; return; }
        var rowOf = function (u) { return ppRowHtml(u, '', u.online ? (u.status || 'online') : '', ppIsPinned(u.id)); };
        // ★ 置顶的单独一组排最上面
        var pinList = list.filter(function (u) { return ppIsPinned(u.id); });
        var restList = list.filter(function (u) { return !ppIsPinned(u.id); });
        box.innerHTML = ppGroupHtml('置顶', pinList.map(rowOf)) + restList.slice(0, 100).map(rowOf).join('');
    }
    function ppApplyUserFilter() {
        var inp = document.getElementById('pp-user-search');
        var q = (inp && inp.value ? inp.value : '').trim().toLowerCase();
        // ★ 2026-09-19：先排掉自己（否则能点开和自己的私聊）
        var base = _ppAllUsers.filter(function (u) { return !_ppIsMe(u); });
        if (!q) { ppSetUserList(base); return; }
        ppSetUserList(base.filter(function (u) {
            return String(u.nickname || '').toLowerCase().indexOf(q) >= 0 || String(u.id || '').indexOf(q) >= 0;
        }));
    }
    function ppSwitch(name) {
        var tabs = document.querySelectorAll('.pp-tab');
        var lists = document.querySelectorAll('.pp-list');
        tabs.forEach(function (b) { b.classList.toggle('active', b.getAttribute('data-pp') === name); });
        lists.forEach(function (b) { b.classList.toggle('active', b.getAttribute('data-pp-body') === name); });
        if (name === 'dm') ppRenderDMs();
        else if (name === 'users') ppRenderUsers();
        else if (name === 'myb') { try { if (window.__ccPopupMountMyb) window.__ccPopupMountMyb(); } catch (e) {} }
        else ppRenderOnline();
    }
    document.querySelectorAll('.pp-tab').forEach(function (b) {
        b.addEventListener('click', function () { ppSwitch(b.getAttribute('data-pp')); });
    });
    // ★ 2026-09-19：全部用户搜索
    var ppSearch = document.getElementById('pp-user-search');
    if (ppSearch) {
        ppSearch.addEventListener('input', function () { ppApplyUserFilter(); });
        ppSearch.addEventListener('click', function (e) { e.stopPropagation(); });
    }
    function ppShowHint(text) {
        var el = document.getElementById('pp-hint');
        if (!el) return;
        el.textContent = text || '';
        el.style.display = text ? '' : 'none';
    }
    var ppBody = document.getElementById('pp-body');
    if (ppBody) {
        ppBody.addEventListener('click', function (e) {
            var row = (e.target && e.target.closest) ? e.target.closest('.pp-row') : null;
            if (!row) return;
            var u = { id: row.getAttribute('data-uid'), nickname: row.getAttribute('data-uname'), avatar: row.getAttribute('data-uavatar') };
            if (!u.id) return;
            /* ★ dev345：点自己直接忽略（多一道保险，彻底杜绝跳编程猫 + 反复 toast） */
            if (_ppIsMe(u)) return;
            ppShowHint('正在打开私聊…');
            // ★ 2026-09-19：等后台真正打开成功/彻底失败再关弹窗（之前不管成败都关，失败就是“毫无响应”）
            try {
                chrome.runtime.sendMessage({ type: 'open_dm', user: u }, function (resp) {
                    if (chrome.runtime.lastError || !resp || !resp.success) {
                        ppShowHint((resp && resp.msg) || '打开失败，请刷新社区页面后重试');
                        return;
                    }
                    ppShowHint('');
                    setTimeout(function () { try { window.close(); } catch (e3) {} }, 200);
                });
            } catch (e2) { ppShowHint('无法连接扩展后台，请重新加载扩展'); }
        });
    }

    // ===== ★ 2026-09-19：底部大按钮（消息 / 举报）=====
    function openSite(path) {
        try { chrome.tabs.create({ url: SITE + path }); } catch (e) {}
        setTimeout(function () { try { window.close(); } catch (e) {} }, 200);
    }
    var msgBtn = document.getElementById('open-msg');
    if (msgBtn) msgBtn.addEventListener('click', function () { openSite('/messages'); });
    var repBtn = document.getElementById('open-report');
    if (repBtn) repBtn.addEventListener('click', function () { openSite('/reports'); });

    function loadNotifBadge() {
        try {
            chrome.runtime.sendMessage({ type: 'get_notif_count' }, function (resp) {
                if (chrome.runtime.lastError) return;
                var n = (resp && resp.unread) || 0;
                var el = document.getElementById('msg-badge');
                if (!el) return;
                if (n > 0) { el.textContent = n > 99 ? '99+' : String(n); el.style.display = ''; }
                else { el.style.display = 'none'; }
            });
        } catch (e) {}
    }

    // ===== ★ 2026-09-22：协作申请 / 我的申请（popup 里直接同意、拒绝）=====
    var PR_ROOT = CC_SERVER + '';
    var PR_STATUS = {
        pending: { label: '待审批', cls: 'pr-st-pending' },
        approved: { label: '已通过', cls: 'pr-st-approved' },
        rejected: { label: '未通过', cls: 'pr-st-rejected' }
    };
    function prSetList(name, html) {
        var box = document.querySelector('.pr-list[data-pr-body="' + name + '"]');
        if (box) box.innerHTML = html || '<div class="pp-empty">加载失败</div>';
    }
    function prNum(id, n) {
        var el = document.getElementById(id);
        if (!el) return;
        var v = Number(n) || 0;
        el.textContent = v > 0 ? (v > 99 ? '99+' : String(v)) : '';
    }
    function prWhen(t) {
        if (!t) return '';
        var d = new Date(t);
        if (isNaN(d.getTime())) return '';
        var p = function (n) { return (n < 10 ? '0' : '') + n; };
        return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
    }
    function prCover(src) {
        if (!src) return '';
        return /^https?:/i.test(src) ? src : (PR_ROOT + src);
    }
    function prAvatar(url, name) {
        var ch = ppEsc(((name || '?').charAt(0) || '?').toUpperCase());
        if (url) {
            return '<img class="pr-av" src="' + ppEsc(url) + '" alt="" referrerpolicy="no-referrer">' +
                '<div class="pr-av pr-av-fb" style="display:none;">' + ch + '</div>';
        }
        return '<div class="pr-av pr-av-fb">' + ch + '</div>';
    }
    // ★ 2026-09-22：扩展页 CSP 不允许内联 onerror（写了也不执行 → 破图），统一在 JS 里绑
    function prWireImgs(root) {
        if (!root || !root.querySelectorAll) return;
        root.querySelectorAll('img.pr-av, img.pr-cover').forEach(function (img) {
            img.addEventListener('error', function () {
                img.style.display = 'none';
                var sib = img.nextElementSibling;
                if (sib && sib.classList && sib.classList.contains('pr-av-fb')) sib.style.display = 'flex';
            });
        });
    }
    function prShowHint(text) {
        var el = document.getElementById('pr-hint');
        if (!el) return;
        el.textContent = text || '';
        el.style.display = text ? '' : 'none';
        if (text) setTimeout(function () {
            if (el.textContent === text) { el.textContent = ''; el.style.display = 'none'; }
        }, 3000);
    }
    function prRenderApps() {
        if (!_ppMyId) { prSetList('apps', '<div class="pp-empty">先登录编程猫</div>'); return; }
        prSetList('apps', '<div class="pp-empty">加载中…</div>');
        chrome.runtime.sendMessage({ type: 'recruitment_my_applications', authorId: _ppMyId }, function (resp) {
            if (chrome.runtime.lastError) { prSetList('apps', ''); return; }
            var apps = (resp && resp.applications) || [];
            prNum('pr-apps-num', apps.filter(function (a) { return a.status === 'pending'; }).length);
            if (!apps.length) { prSetList('apps', '<div class="pp-empty">还没有人申请加入你的协作</div>'); return; }
            apps = apps.slice().sort(function (a, b) {
                var pa = a.status === 'pending' ? 0 : 1, pb = b.status === 'pending' ? 0 : 1;
                if (pa !== pb) return pa - pb;
                return (b.createdAt || 0) - (a.createdAt || 0);
            });
            prSetList('apps', apps.slice(0, 40).map(function (a) {
                var st = PR_STATUS[a.status] || { label: a.status || '', cls: '' };
                var acts = a.status === 'pending'
                    ? '<div class="pr-acts">' +
                        '<button class="pr-btn pr-ok" data-pr-review="' + ppEsc(a.postId) + '|' + ppEsc(a.id) + '|approve">同意</button>' +
                        '<button class="pr-btn pr-no" data-pr-review="' + ppEsc(a.postId) + '|' + ppEsc(a.id) + '|reject">拒绝</button>' +
                      '</div>'
                    : '';
                return '<div class="pr-card">' +
                    '<div class="pr-head">' + prAvatar(a.applicantAvatar, a.applicantName) +
                    '<div class="pr-main"><div class="pr-name">' + ppEsc(a.applicantName || ('用户' + a.applicantId)) + '</div>' +
                    '<div class="pr-sub">申请加入《' + ppEsc(a.postTitle || '') + '》</div></div>' +
                    '<span class="pr-st ' + st.cls + '">' + ppEsc(st.label) + '</span></div>' +
                    '<div class="pr-when">' + prWhen(a.createdAt) + '</div>' + acts + '</div>';
            }).join(''));
            var box = document.querySelector('.pr-list[data-pr-body="apps"]');
            prWireImgs(box);
            if (box) box.querySelectorAll('[data-pr-review]').forEach(function (btn) {
                btn.addEventListener('click', function () {
                    var p = (btn.getAttribute('data-pr-review') || '').split('|');
                    if (p.length === 3) prReview(p[0], p[1], p[2], btn);
                });
            });
        });
    }
    function prReview(postId, appId, action, btn) {
        if (btn) { btn.disabled = true; btn.textContent = action === 'approve' ? '同意中…' : '拒绝中…'; }
        chrome.runtime.sendMessage({ type: 'recruitment_review', postId: postId, appId: appId, action: action, authorId: _ppMyId }, function (r) {
            if (chrome.runtime.lastError || !(r && r.success)) {
                prShowHint((r && r.msg) || '操作失败，请重试');
                if (btn) { btn.disabled = false; btn.textContent = action === 'approve' ? '同意' : '拒绝'; }
                return;
            }
            prShowHint(action === 'approve' ? '已同意，对方会收到通知' : '已拒绝');
            prRenderApps();
        });
    }
    function prRenderMine() {
        if (!_ppMyId) { prSetList('mine', '<div class="pp-empty">先登录编程猫</div>'); return; }
        prSetList('mine', '<div class="pp-empty">加载中…</div>');
        chrome.runtime.sendMessage({ type: 'recruitment_my_submissions', applicantId: _ppMyId }, function (resp) {
            if (chrome.runtime.lastError) { prSetList('mine', ''); return; }
            var subs = (resp && resp.submissions) || [];
            var counts = (resp && resp.counts) || {};
            prNum('pr-mine-num', counts.pending || 0);
            if (!subs.length) { prSetList('mine', '<div class="pp-empty">你还没有提交过协作申请</div>'); return; }
            prSetList('mine', subs.slice(0, 40).map(function (a) {
                var st = PR_STATUS[a.status] || { label: a.status || '', cls: '' };
                var cover = prCover(a.postCover);
                var coverHtml = cover
                    ? '<img class="pr-cover" src="' + ppEsc(cover) + '" alt="">'
                    : '<div class="pr-cover pr-cover-fb"></div>';
                var action = (a.status === 'approved' && a.inviteUrl)
                    ? '<a class="pr-btn pr-ok" style="text-decoration:none;" href="' + ppEsc((window.CCShared && window.CCShared.safeHref ? window.CCShared.safeHref(a.inviteUrl) : '') || '#') + '" target="_blank" rel="noopener">去加入协作</a>'
                    : '';
                return '<div class="pr-card">' +
                    '<div class="pr-head">' + coverHtml +
                    '<div class="pr-main"><div class="pr-name">' + ppEsc(a.postTitle || '') + '</div>' +
                    '<div class="pr-sub">作者：' + ppEsc(a.authorName || '') + ' · ' + prWhen(a.createdAt) + '</div></div>' +
                    '<span class="pr-st ' + st.cls + '">' + ppEsc(st.label) + '</span></div>' +
                    (action ? '<div class="pr-acts">' + action + '</div>' : '') + '</div>';
            }).join(''));
            prWireImgs(document.querySelector('.pr-list[data-pr-body="mine"]'));
        });
    }
    function prSwitch(name) {
        document.querySelectorAll('.pr-tab').forEach(function (b) { b.classList.toggle('active', b.getAttribute('data-pr') === name); });
        document.querySelectorAll('.pr-list').forEach(function (b) { b.classList.toggle('active', b.getAttribute('data-pr-body') === name); });
        if (name === 'mine') prRenderMine(); else prRenderApps();
    }
    document.querySelectorAll('.pr-tab').forEach(function (b) {
        b.addEventListener('click', function () { prSwitch(b.getAttribute('data-pr')); });
    });
    function prRefreshActive() {
        var act = document.querySelector('.pr-tab.active');
        if (!act) return;
        if (act.getAttribute('data-pr') === 'mine') prRenderMine(); else prRenderApps();
    }

    // ===== ★ 2026-09-19：常驻在线开关 =====
    function initAlwaysOnline() {
        var el = document.getElementById('set-always-online');
        if (!el) return;
        try { chrome.storage.local.get('cm_always_online', function (r) { el.checked = !(r && r.cm_always_online === false); }); } catch (e) {}
        el.addEventListener('change', function () {
            var on = this.checked;
            try { chrome.runtime.sendMessage({ type: 'set_always_online', value: on }, function () {}); } catch (e) {}
        });
    }

    // ===== 初始化 =====
    loadTheme();
    fetchUser();
    fetchWs();
    checkPinned();
    checkImportantUpdate();
    initSettings();
    initSiteSync();
    initDetailedStatus();
    initReset();
    initPrivacyLinks();
    initAlwaysOnline();
    ppRenderOnline();
    loadNotifBadge();
    setInterval(loadNotifBadge, 20000);
    prRenderApps();
    setInterval(function () { try { prRefreshActive(); } catch (e) {} }, 25000);
    // 启动时同步一次邮件偏好到后端（确保后端有最新数据）
    try { syncEmailPrefsToServer(); } catch(e){}
    setInterval(fetchWs, 1500); // 轮询 WS 状态变化

    // ===== 版本号（动态读取 manifest，杜绝硬编码） =====
    try {
        var _pv = chrome.runtime.getManifest();
        var curVer = 'v' + (_pv.version_name || _pv.version);
        var popVerEl = document.getElementById('pop-version');
        if (popVerEl) popVerEl.textContent = curVer;
        var aboutVerEl = document.getElementById('about-version');
        if (aboutVerEl) aboutVerEl.textContent = curVer;
    } catch (e) {}
})();

// ★ 2026-09-25：弹窗「积木」栏（我的积木 + 积木分享码 子页，与 K4/社区同一套组件）
(function () {
    'use strict';
    var MYB = window.CCMyB;
    var mounted = false;
    window.__ccPopupMountMyb = function () {
        var box = document.getElementById('pp-myb-box');
        if (!box || !MYB) return;
        if (mounted) { try { box.__ccInst && box.__ccInst.reload(); } catch (e) { } return; }
        box.innerHTML = '';
        box.__ccInst = MYB.mountPanel(box, {
            mode: 'panel',
            canInsert: false,
            noPreview: true,  // ★ 2026-09-30（用户要求）：弹窗里砍掉积木点击预览
            onShare: function (item, reload) { MYB.askShare(item, reload); }
        });
        mounted = true;
    };
})();
/* 解析 data-cc-link 为当前服务端地址（fork 改 config.js 即生效） */
try { if (typeof ccApplyLinks === 'function') ccApplyLinks(); } catch (e) {}

/* ★ 2026-12-30：年度拾光报告入口（活动期 12-31 → 1-7；localStorage.cc_yr_force=1 可提前预览） */
(function () {
    'use strict';
    var card = document.getElementById('pop-year');
    if (!card) return;
    function inWindow() {
        try { if (localStorage.getItem('cc_yr_force') === '1') return true; } catch (e) {}
        var n = new Date();
        return (n.getMonth() === 11 && n.getDate() === 31) || (n.getMonth() === 0 && n.getDate() <= 7);
    }
    if (!inWindow()) return;
    var link = document.getElementById('pop-year-open');
    var base = (typeof CC_SERVER !== 'undefined' && CC_SERVER) || 'https://codechat.com.cn';
    if (link) link.href = base + '/report/2026';
    card.hidden = false;
})();
