// CodeChat 高级设置页逻辑（chrome.storage.local 直读直写）
(function () {
    'use strict';

    var THEMES = ['dark-green', 'deep-blue', 'light-blue', 'vibrant-orange', 'girly-pink'];

    // ===== 侧边栏导航 =====
    var navBtns = document.querySelectorAll('.side-item');
    var panels = document.querySelectorAll('[data-nav-panel]');
    navBtns.forEach(function (btn) {
        btn.addEventListener('click', function () {
            navBtns.forEach(function (b) { b.classList.toggle('active', b === btn); });
            var name = btn.getAttribute('data-nav');
            panels.forEach(function (p) { p.style.display = (p.getAttribute('data-nav-panel') === name) ? '' : 'none'; });
            /* ★ dev366：通知各分区「自己被打开了」，更新页借此自动跑一次检查 */
            try { document.dispatchEvent(new CustomEvent('cc:nav', { detail: name })); } catch (e) {}
        });
    });

    // ===== 通用 storage helpers =====
    function get(keys, cb) { try { chrome.storage.local.get(keys, cb); } catch (e) { cb({}); } }
    function set(obj) { try { chrome.storage.local.set(obj); } catch (e) {} }

    // ===== 主题 =====
    function loadTheme() {
        get('cm_theme', function (r) {
            var t = (r && r.cm_theme) || 'dark-green';
            if (THEMES.indexOf(t) === -1) t = 'dark-green';
            document.querySelectorAll('.theme-item').forEach(function (it) {
                it.classList.toggle('active', it.getAttribute('data-theme') === t);
            });
        });
    }
    document.querySelectorAll('.theme-item').forEach(function (it) {
        it.addEventListener('click', function () {
            var t = it.getAttribute('data-theme');
            document.querySelectorAll('.theme-item').forEach(function (x) { x.classList.toggle('active', x === it); });
            set({ cm_theme: t });
        });
    });

    // ===== 开关绑定 =====
    function bindToggle(id, key, onLoad, onChange) {
        var el = document.getElementById(id);
        if (!el) return;
        get(key, function (r) {
            el.checked = (onLoad) ? onLoad(r[key]) : (r[key] !== false);
        });
        el.addEventListener('change', function () {
            set((function () { var o = {}; o[key] = el.checked; return o; })());
            if (onChange) onChange(el.checked);
        });
    }

    bindToggle('s-badge', 'cm_show_badge', null, function (on) {
        try {
            chrome.tabs.query({ url: 'https://shequ.codemao.cn/*' }, function (tabs) {
                tabs.forEach(function (tab) {
                    if (tab.id) chrome.tabs.sendMessage(tab.id, { type: 'refresh_badge_setting', showBadge: on }).catch(function () {});
                });
            });
        } catch (e) {}
    });
    bindToggle('s-notify', 'cm_enable_notify');
    /* dev239：「不在社区」算在线 —— 默认开（bindToggle 的 r[key] !== false 语义天然满足） */
    bindToggle('s-off-online', 'cm_off_community_online');
    // ★ 2026-09-19：常驻在线——不打开编程猫页也保持 WS（默认开）
    bindToggle('s-always-online', 'cm_always_online', null, function (on) {
        try { chrome.runtime.sendMessage({ type: 'set_always_online', value: on }, function () {}); } catch (e) {}
    });
    bindToggle('s-sitesync', 'codechat_site_sync', function (v) { return !!v; }, function (on) {
        try { chrome.runtime.sendMessage({ type: on ? 'GRANT_SITE_SYNC' : 'REVOKE_SITE_SYNC' }, function () {}); } catch (e) {}
    });
    bindToggle('s-detailed', 'cm_allow_detailed_status', null);
    bindToggle('s-auto-invite', 'cm_auto_refresh_invite');
    bindToggle('s-mail-join', 'cm_email_join');
    bindToggle('s-mail-apply', 'cm_email_apply');
    bindToggle('s-mail-security', 'cm_email_security');

    // ===== 自定义强调色 / 背景图（存 storage，脚本侧应用）=====
    function _bgStyleFrom(r) {
        // 遮罩 alpha：不透明度越高越透明；亮度越高越透明（默认 0.7/1.0 → alpha≈0.42）
        var o = (r && r.cm_custom_bg_opacity != null) ? Number(r.cm_custom_bg_opacity) / 100 : 0.7;
        var b = (r && r.cm_custom_bg_brightness != null) ? Number(r.cm_custom_bg_brightness) / 100 : 1.0;
        var a = (1 - o) + (1 - b) * 0.4;
        a = Math.max(0, Math.min(0.96, a));
        return a;
    }
    function initCustomTheme() {
        // ★ 2026-09-12：自定义强调色已删除（统一用预设主题颜色）——顺手清掉历史遗留的存储值
        try { chrome.storage.local.remove(['cm_custom_accent']); } catch(e) {}
        var fileEl = document.getElementById('s-custom-bg');
        var clearEl = document.getElementById('s-custom-bg-clear');
        var prevEl = document.getElementById('s-bg-preview');
        var opEl = document.getElementById('s-bg-opacity');
        var brEl = document.getElementById('s-bg-brightness');
        function updatePreview(bgUrl) {
            if (!prevEl || !bgUrl) return;
            prevEl.style.display = '';
            // 用遮罩层示意实际效果（外层套暗色半透明底，背景图亮度随滑块）
            prevEl.style.background = 'linear-gradient(rgba(13,17,26,' + (1 - (opEl ? Number(opEl.value) / 100 : 0.7)) + '),rgba(13,17,26,' + (1 - (opEl ? Number(opEl.value) / 100 : 0.7)) + ')),url("' + bgUrl + '") center/cover no-repeat';
            prevEl.style.filter = 'brightness(' + (brEl ? Number(brEl.value) / 100 : 1) + ')';
        }
        if (fileEl && clearEl && prevEl) {
            get(['cm_custom_bg', 'cm_custom_bg_opacity', 'cm_custom_bg_brightness'], function(r) {
                if (r && r.cm_custom_bg) {
                    if (opEl && r.cm_custom_bg_opacity != null) opEl.value = r.cm_custom_bg_opacity;
                    if (brEl && r.cm_custom_bg_brightness != null) brEl.value = r.cm_custom_bg_brightness;
                    updatePreview(r.cm_custom_bg);
                }
            });
            fileEl.addEventListener('change', function() {
                var f = fileEl.files && fileEl.files[0];
                if (!f) return;
                var reader = new FileReader();
                reader.onload = function(ev) {
                    var img = new Image();
                    img.onload = function() {
                        var maxW = 900, maxH = 600;
                        var sc = Math.min(1, maxW / img.width, maxH / img.height);
                        var cv = document.createElement('canvas');
                        cv.width = Math.round(img.width * sc);
                        cv.height = Math.round(img.height * sc);
                        cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
                        var dataUrl = cv.toDataURL('image/jpeg', 0.8);
                        set({ cm_custom_bg: dataUrl });
                        updatePreview(dataUrl);
                    };
                    img.src = ev.target.result;
                };
                reader.readAsDataURL(f);
            });
            if (opEl) opEl.addEventListener('input', function() {
                set({ cm_custom_bg_opacity: Number(opEl.value) });
                get('cm_custom_bg', function(r) { if (r && r.cm_custom_bg) updatePreview(r.cm_custom_bg); });
            });
            if (brEl) brEl.addEventListener('input', function() {
                set({ cm_custom_bg_brightness: Number(brEl.value) });
                get('cm_custom_bg', function(r) { if (r && r.cm_custom_bg) updatePreview(r.cm_custom_bg); });
            });
            clearEl.addEventListener('click', function() {
                try { chrome.storage.local.remove(['cm_custom_bg', 'cm_custom_bg_opacity', 'cm_custom_bg_brightness'], function() { prevEl.style.display = 'none'; prevEl.style.background = ''; }); } catch(e) {}
            });
        }
    }

    // ===== 聊天窗口大小（cm_win_size = { w, h, lock }）=====
    (function initWinSize() {
        var wEl = document.getElementById('s-win-w');
        var hEl = document.getElementById('s-win-h');
        var lockEl = document.getElementById('s-win-lock');
        var resetEl = document.getElementById('s-win-reset');
        if (!wEl || !hEl || !lockEl) return;
        var DEF = { w: 360, h: 480 };
        var ratio = DEF.h / DEF.w;
        function clamp(v, min, max, dft) {
            v = Number(v);
            if (!isFinite(v) || v <= 0) return dft;
            return Math.max(min, Math.min(max, Math.round(v)));
        }
        function save() {
            set({ cm_win_size: {
                w: clamp(wEl.value, 280, 720, DEF.w),
                h: clamp(hEl.value, 320, 900, DEF.h),
                lock: !!lockEl.checked
            } });
        }
        get('cm_win_size', function(r) {
            var s = (r && r.cm_win_size) || {};
            var w = clamp(s.w || DEF.w, 280, 720, DEF.w);
            var h = clamp(s.h || DEF.h, 320, 900, DEF.h);
            wEl.value = w; hEl.value = h; lockEl.checked = !!s.lock;
            ratio = h / w;
        });
        function onEdit(kind) {
            if (lockEl.checked) {
                if (kind === 'w') {
                    var w = clamp(wEl.value, 280, 720, DEF.w);
                    hEl.value = clamp(w * ratio, 320, 900, DEF.h);
                } else {
                    var h = clamp(hEl.value, 320, 900, DEF.h);
                    wEl.value = clamp(h / ratio, 280, 720, DEF.w);
                }
                ratio = clamp(hEl.value, 320, 900, DEF.h) / clamp(wEl.value, 280, 720, DEF.w);
            }
            save();
        }
        wEl.addEventListener('change', function() { onEdit('w'); });
        hEl.addEventListener('change', function() { onEdit('h'); });
        lockEl.addEventListener('change', function() { save(); });
        if (resetEl) resetEl.addEventListener('click', function(e) {
            e.preventDefault();
            wEl.value = DEF.w; hEl.value = DEF.h; lockEl.checked = false; ratio = DEF.h / DEF.w;
            save();
        });
    })();

    // ===== 聊天按钮位置（cc_toggle_pos = { left, top }，右键/长按拖动同款存储）=====
    (function initTogglePos() {
        var xEl = document.getElementById('s-toggle-x');
        var yEl = document.getElementById('s-toggle-y');
        var applyEl = document.getElementById('s-toggle-apply');
        var resetEl = document.getElementById('s-toggle-reset');
        if (!xEl || !yEl) return;
        function clampV(v, dft) {
            v = Number(v);
            if (!isFinite(v) || v < 0) return dft;
            return Math.round(Math.min(v, 4000));
        }
        function save() {
            /* ★★★★★ dev318 修「恢复左下角变成左上角」：
               设置页 Y 的语义是「距底部」（与按钮 CSS 默认 bottom:24 一致），
               旧代码当「距顶部」存 ⇒ y=24 被写到 top ⇒ 按钮跑到左上角。
               存储格式不变（cc_toggle_pos.left/top 是距顶部距离，
               与拖动保存的坐标系一致），这里只做【换算】：
               top = 屏高 - bottom。 */
            var _bl = clampV(xEl.value, 24);
            var _bb = clampV(yEl.value, 24);
            var pos = { left: _bl, top: Math.max(0, window.innerHeight - 60 - _bb) };
            try { localStorage.setItem('cc_toggle_pos', JSON.stringify(pos)); } catch (e) {}
            set({ cc_toggle_pos: pos });
            /* 通知所有打开的页面立即应用新位置 */
            try { chrome.runtime.sendMessage({ type: 'cc_toggle_pos_changed', pos: pos }, function () {}); } catch (e) {}
        }
        function loadPos() {
            /* localStorage（拖动保存的 top 坐标系）优先，storage 兜底；
               显示时把 top 换算回「距底部」 */
            try {
                var l = JSON.parse(localStorage.getItem('cc_toggle_pos') || 'null');
                if (l && typeof l.left === 'number') {
                    xEl.value = l.left;
                    yEl.value = Math.max(0, Math.round(window.innerHeight - 60 - l.top));
                    return;
                }
            } catch (e) {}
            get('cc_toggle_pos', function (r) {
                var p = (r && r.cc_toggle_pos) || {};
                if (typeof p.left === 'number') {
                    xEl.value = p.left;
                    yEl.value = Math.max(0, Math.round(window.innerHeight - 60 - p.top));
                }
            });
        }
        loadPos();
        xEl.addEventListener('change', save);
        yEl.addEventListener('change', save);
        if (applyEl) applyEl.addEventListener('click', function (e) { e.preventDefault(); save(); });
        if (resetEl) resetEl.addEventListener('click', function (e) {
            e.preventDefault();
            xEl.value = 24; yEl.value = 24;
            /* ★ dev316：恢复默认必须把【按钮位置 + 面板位置 + 面板尺寸】一起清，
               否则面板还停在拖过的旧位置（用户反馈「恢复了默认位置也是错的」） */
            try { localStorage.removeItem('cc_toggle_pos'); } catch (e2) {}
            try { localStorage.removeItem('cc_panel_pos'); } catch (e2b) {}
            try { localStorage.removeItem('cc_panel_size'); } catch (e2c) {}
            try { chrome.storage.local.remove(['cc_toggle_pos'], function () {}); } catch (e3) {}
            try { chrome.runtime.sendMessage({ type: 'cc_toggle_pos_changed', pos: null }, function () {}); } catch (e) {}
        });
    })();

    // ===== 恢复默认 =====
    var resetBtn = document.getElementById('s-reset');
    if (resetBtn) {
        resetBtn.addEventListener('click', function () {
            if (!window.confirm('确定恢复默认设置？将清除主题、通知、隐私等本地偏好（不影响登录状态）。')) return;
            try {
                chrome.storage.local.remove([
                    'cm_theme', 'cm_show_badge', 'cm_enable_notify', 'cm_off_community_online', 'cm_allow_detailed_status', 'cm_always_online',
                    'codechat_site_sync', 'cm_email_join', 'cm_email_apply', 'cm_email_security',
                    'cm_auto_refresh_invite', 'cm_custom_accent', 'cm_custom_bg', 'cm_win_size', 'cc_toggle_pos'
                ], function () {
                    /* ★ dev316：面板位置/尺寸的 localStorage 残留一并清掉 */
                    try { localStorage.removeItem('cc_toggle_pos'); } catch (eL) {}
                    try { localStorage.removeItem('cc_panel_pos'); } catch (eL2) {}
                    try { localStorage.removeItem('cc_panel_size'); } catch (eL3) {}
                    loadTheme();
                    location.reload();
                    try { chrome.runtime.sendMessage({ type: 'reload_settings' }, function () {}); } catch (e) {}
                });
            } catch (e) {}
        });
    }

    // ===== ★ dev353：更新源管理（多源 fallback，可排序/启用禁用） =====
    /* ★ dev365：线上有两个版本号——商店版（服务器 crontab 自动同步）/ 开源版（跟随 GitHub）。
       设置页默认值按【安装方式】给：解压加载看开源版，商店安装看商店版。 */
    var _US_STORE_INSTALL = false;
    function _usDefaultList() {
        return _US_STORE_INSTALL
            ? [{ name: '商店版', url: CC_VERSION_STORE, enabled: true },
               { name: '开源版', url: CC_VERSION_GITHUB, enabled: false },
               { name: 'GitHub', url: CC_VERSION_GITHUB_RAW, enabled: false }]
            : [{ name: '开源版', url: CC_VERSION_GITHUB, enabled: true },
               { name: 'GitHub', url: CC_VERSION_GITHUB_RAW, enabled: true },
               { name: '商店版', url: CC_VERSION_STORE, enabled: false }];
    }
    var _US_DEFAULT = _usDefaultList();
    var _usList = [];
    function _usSave() {
        try { chrome.storage.local.set({ cc_update_sources: _usList }); } catch (e) {}
    }
    function _usRender() {
        var box = document.getElementById('cc-us-list');
        if (!box) return;
        if (!_usList.length) { box.innerHTML = '<div style="font-size:.76rem;color:var(--muted);padding:6px 0;">未配置更新源，扩展将不做自动更新检查。</div>'; return; }
        var html = '';
        _usList.forEach(function (s, i) {
            html += '<div style="display:flex;align-items:center;gap:8px;padding:7px 0;border-bottom:1px solid var(--line);">' +
                '<span style="cursor:grab;font-size:.9rem;color:var(--muted);" title="拖动排序">≡</span>' +
                '<input data-us-idx="' + i + '" data-us-k="name" value="' + String(s.name || '').replace(/"/g, '&quot;') + '" placeholder="名称" style="background:var(--card2);border:1px solid var(--border);color:var(--text);border-radius:8px;padding:7px 10px;flex:0 0 110px;font-size:.76rem;">' +
                '<input data-us-idx="' + i + '" data-us-k="url" value="' + String(s.url || '').replace(/"/g, '&quot;') + '" placeholder="https://…/version.json" style="background:var(--card2);border:1px solid var(--border);color:var(--text);border-radius:8px;padding:7px 10px;flex:1;min-width:0;font-size:.76rem;">' +
                '<label style="display:flex;align-items:center;gap:4px;font-size:.74rem;color:var(--muted);white-space:nowrap;">' +
                '<input type="checkbox" data-us-idx="' + i + '" data-us-k="enabled" ' + (s.enabled === false ? '' : 'checked') + '>启用</label>' +
                '<button class="btn btn-ghost" data-us-up="' + i + '" ' + (i === 0 ? 'disabled' : '') + ' style="padding:3px 8px;font-size:.72rem;">↑</button>' +
                '<button class="btn btn-ghost" data-us-del="' + i + '" style="padding:3px 8px;font-size:.72rem;">删</button>' +
                '</div>';
        });
        box.innerHTML = html;
    }
    function _usLoad() {
        get('cc_update_sources', function (r) {
            _usList = (r && Array.isArray(r.cc_update_sources) && r.cc_update_sources.length)
                ? r.cc_update_sources.map(function (x) { return { name: String(x.name || ''), url: String(x.url || ''), enabled: x.enabled !== false }; })
                : _US_DEFAULT.map(function (x) { return { name: x.name, url: x.url, enabled: x.enabled !== false }; });
            _usRender();
        });
    }
    try {
        var _usBox = document.getElementById('cc-us-list');
        if (_usBox) {
            _usBox.addEventListener('input', function (e) {
                var t = e.target;
                if (!t || !t.getAttribute) return;
                var idx = t.getAttribute('data-us-idx'), k = t.getAttribute('data-us-k');
                if (idx == null || !k) return;
                var i = Number(idx);
                if (!_usList[i]) return;
                if (k === 'enabled') _usList[i].enabled = !!t.checked;
                else _usList[i][k] = t.value;
                _usSave();
            });
            _usBox.addEventListener('click', function (e) {
                var t = e.target;
                if (!t || !t.getAttribute) return;
                var up = t.getAttribute('data-us-up'), del = t.getAttribute('data-us-del');
                if (up != null) {
                    var i = Number(up);
                    if (i > 0) { var tmp = _usList[i - 1]; _usList[i - 1] = _usList[i]; _usList[i] = tmp; _usSave(); _usRender(); }
                    return;
                }
                if (del != null) {
                    var j = Number(del);
                    _usList.splice(j, 1); _usSave(); _usRender();
                }
            });
        }
        var _usAdd = document.getElementById('cc-us-add');
        if (_usAdd) _usAdd.addEventListener('click', function () {
            _usList.push({ name: 'new', url: '', enabled: true }); _usSave(); _usRender();
        });
        var _usReset = document.getElementById('cc-us-reset');
        if (_usReset) _usReset.addEventListener('click', function () {
            _usList = _US_DEFAULT.map(function (x) { return { name: x.name, url: x.url, enabled: x.enabled !== false }; });
            _usSave(); _usRender();
        });
        _usLoad();
    } catch (e) {}

    // ===== 版本 =====
    var ver = '0.0.0';
    try { ver = (chrome.runtime.getManifest && chrome.runtime.getManifest().version) || '0.0.0'; } catch (e) {}
    var v1 = document.getElementById('side-ver');
    var v2 = document.getElementById('about-ver');
    if (v1) v1.textContent = ver;
    if (v2) v2.textContent = 'v' + ver;

    // ===== ★ dev366：更新页 =====
    (function () {
        var cur = document.getElementById('up-cur-ver');
        if (cur) cur.textContent = 'v' + ver;

        var STATUS = document.getElementById('up-status');
        var CHAN = document.getElementById('up-channel');
        var DETAIL = document.getElementById('up-detail');
        var DL = document.getElementById('up-download-btn');
        var CH_STATE = document.getElementById('up-channel-state');

        var CHANNEL_LABEL = { store: '商店版', github: '开源版' };

        /* 安装渠道（与后台同一判定：installType=normal 视为商店安装） */
        var installType = 'unknown';
        try {
            if (chrome.management && chrome.management.getSelf) {
                chrome.management.getSelf(function (info) {
                    try {
                        installType = (info && info.installType) || 'unknown';
                        var isStore = installType === 'normal';
                        if (CHAN) CHAN.textContent = isStore ? '商店版' : '开源版';
                        if (CH_STATE) {
                            CH_STATE.innerHTML = '安装方式：<b>' + installType + '</b>　·　当前渠道：<b>' +
                                (isStore ? '商店版 /version.json（服务器自动同步）' : '开源版 /version-github.json（跟随 GitHub 发布）') + '</b>';
                        }
                    } catch (e) {}
                });
            }
        } catch (e) {}

        function setStatus(txt, color) {
            if (!STATUS) return;
            STATUS.textContent = txt;
            STATUS.style.color = color || 'var(--muted)';
        }

        var checking = false;
        function doCheck() {
            if (checking) return;
            checking = true;
            setStatus('正在检查…', 'var(--muted)');
            if (DETAIL) DETAIL.textContent = '';
            var btn = document.getElementById('up-check-btn');
            if (btn) { btn.disabled = true; btn.textContent = '检查中…'; }
            try {
                chrome.runtime.sendMessage({ type: 'check_version_now' }, function (r) {
                    checking = false;
                    if (btn) { btn.disabled = false; btn.textContent = '立即检查更新'; }
                    if (chrome.runtime.lastError || !r) {
                        setStatus('检查失败：后台无响应（请重载扩展后重试）', '#e07a5f');
                        return;
                    }
                    if (r.hasUpdate) {
                        setStatus('发现新版本 v' + r.bestVersion + '（来源：' + (r.bestSource || '?') + '）', 'var(--accent)');
                        if (DL) {
                            DL.href = 'https://github.com/qnczzmn/codechat-extension/releases/latest';
                            DL.style.display = '';
                        }
                    } else if (r.bestVersion) {
                        setStatus('已是最新版本（服务器最高 v' + r.bestVersion + '）', 'var(--accent)');
                        if (DL) DL.style.display = 'none';
                    } else {
                        setStatus('所有更新源都无法访问', '#e07a5f');
                        if (DL) DL.style.display = 'none';
                    }
                    if (DETAIL && Array.isArray(r.results)) {
                        /* 安全修复（M4）：更新源名称/版本号来自用户输入和网络，改用 textContent 渲染 */
                        var _lines = ['本机 v' + r.currentVersion + '　·　渠道 ' + (CHANNEL_LABEL[r.channel] || r.channel || '?')]
                            .concat(r.results.map(function (x) {
                                return (x.ok ? '✓ ' : '✗ ') + (x.name || '?') + ' → ' +
                                    (x.version ? 'v' + x.version : '（未取到）');
                            }));
                        DETAIL.textContent = '';
                        _lines.forEach(function (ln, i) {
                            if (i) DETAIL.appendChild(document.createElement('br'));
                            DETAIL.appendChild(document.createTextNode(String(ln)));
                        });
                    }
                });
            } catch (e) {
                checking = false;
                if (btn) { btn.disabled = false; btn.textContent = '立即检查更新'; }
                setStatus('检查失败：' + (e && e.message ? e.message : e), '#e07a5f');
            }
        }
        var btn2 = document.getElementById('up-check-btn');
        if (btn2) btn2.addEventListener('click', doCheck);

        /* 打开更新页时自动跑一次 */
        document.addEventListener('cc:nav', function (ev) {
            if (ev && ev.detail === 'update') doCheck();
        });
    })();

    loadTheme();
    initCustomTheme();
})();

/* 解析 data-cc-link 为当前服务端地址（fork 改 config.js 即生效） */
try { if (typeof ccApplyLinks === 'function') ccApplyLinks(); } catch (e) {}
