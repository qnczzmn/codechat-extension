/**
 * cc-panel-shared.js —— 聊天面板「定位 / 拖动 / 尺寸 / 背景」唯一实现
 *
 * ══════════════════════════════════════════════════════════════════
 * 为什么要有这个文件
 * ──────────────────────────────────────────────────────────────────
 * 事故背景（用户原话）：
 *   「k4 端和 shequ 端的 CSS 完全不一样！不渲染自定义背景图片，
 *     拖动聊天按钮窗口也不会移动！难道不能用同一个 .js 嘛！」
 *
 * 事实就是：shequ 端的面板逻辑写在 content.js，K4 端在
 * kitten4-collab.js 里另写了一份。两份实现逐渐漂移：
 *
 *   · 面板跟随按钮：content.js 判 'cm-open'，K4 判 'k4-open'
 *     —— 后者全代码库只出现一次，判断恒为 false，窗口永不跟随
 *   · 自定义背景：K4 有**两套**重复函数都写同一元素，互相覆盖 ⇒ 闪烁/不渲染
 *   · 窗口尺寸上限：shequ 720，K4 写死 560 ⇒ 同一设置两端口径不同
 *
 * 光把 class 名改对治不了根 —— 因为下次改 content.js 又会漂。
 * 所以把「面板本体」抽成这一个共享模块，两端都调它：
 *   content.js          → 只管社区消息/协作业务
 *   kitten4-collab.js   → 只管 K4 业务（作品信息、协作者、招募…）
 *   本文件              → 面板定位、拖动、尺寸、背景、明暗字色
 *
 * 加载顺序：必须在 content.js / kitten4-collab.js 之前。
 * 幂等：重复注入直接返回，不会重复绑事件。
 * ══════════════════════════════════════════════════════════════════
 */
(function (root) {
    'use strict';

    if (root.CCPanel) return;   /* 两端内容脚本可能都注入，防重复 */

    /* 面板底边与按钮之间的间距（px）—— 与 content.js 原值一致 */
    var GAP = 16;
    /* 面板尺寸上限 —— 两端统一，不再是 560 / 720 各说各话 */
    var MAX_W = 720, MIN_W = 280;
    var MAX_H = 900, MIN_H = 320;

    /* 位置持久化键（沿用 content.js 的，保证用户历史位置不丢） */
    var POS_KEY = 'cc_toggle_pos';

    /* ══════════════════════════════════════════════════════════════
     * 一、按钮位置：读写
     * ══════════════════════════════════════════════════════════════ */

    /**
     * 读取按钮位置。localStorage 优先（同步、立即可用），
     * chrome.storage 兜底（跨标签一致）。
     * @returns {{x:number,y:number}|null}
     */
    function readPos() {
        try {
            var raw = localStorage.getItem(POS_KEY);
            if (raw) {
                var p = JSON.parse(raw);
                if (p && isFinite(p.x) && isFinite(p.y)) return { x: Number(p.x), y: Number(p.y) };
            }
        } catch (e) {}
        return null;
    }

    /**
     * 保存按钮位置。同步写 localStorage，异步同步到 chrome.storage。
     */
    function savePos(p) {
        if (!p || !isFinite(p.x) || !isFinite(p.y)) return;
        var v = { x: Math.round(p.x), y: Math.round(p.y) };
        try { localStorage.setItem(POS_KEY, JSON.stringify(v)); } catch (e) {}
        try { if (root.chrome && chrome.storage && chrome.storage.local) chrome.storage.local.set({ cc_toggle_pos: v }); } catch (e2) {}
    }

    /**
     * 把位置应用到一个按钮元素上（会被夹在视口内）。
     */
    function applyPos(el, p) {
        if (!el) return;
        var x = p && isFinite(p.x) ? Number(p.x) : null;
        var y = p && isFinite(p.y) ? Number(p.y) : null;
        if (x === null || y === null) return;

        var w = el.offsetWidth || 44;
        var h = el.offsetHeight || 44;
        x = Math.max(4, Math.min(window.innerWidth - w - 4, x));
        y = Math.max(4, Math.min(window.innerHeight - h - 4, y));

        el.style.setProperty('left', x + 'px', 'important');
        el.style.setProperty('top', y + 'px', 'important');
        el.style.setProperty('right', 'auto', 'important');
        el.style.setProperty('bottom', 'auto', 'important');
    }

    /* ══════════════════════════════════════════════════════════════
     * 二、面板定位：跟随按钮
     *
     * ★ 唯一实现。content.js 与 kitten4-collab.js 都调这个，
     *   不允许再各写一份 —— 这正是之前「K4 窗口不跟随」的根因。
     * ══════════════════════════════════════════════════════════════ */

    /**
     * 把面板放到按钮旁边。
     * 规则（与 content.js 原实现完全一致）：
     *   · 水平：与按钮左对齐，右侧溢出则收回，最少留 8px
     *   · 垂直：优先按钮上方（底边 = 按钮顶 - 16）
     *           放不下 → 按钮下方
     *           都不够 → 贴顶 + 压缩高度
     *
     * @param {HTMLElement} panel 面板元素
     * @param {HTMLElement} toggle 按钮元素（找不到时自动按 id 查）
     */
    function placeNearToggle(panel, toggle) {
        if (!panel) return;
        try {
            var tg = toggle || document.getElementById('cm-chat-toggle');
            if (!tg) return;

            var br = tg.getBoundingClientRect();
            var pw = panel.offsetWidth || 360;
            var ph = panel.offsetHeight || 480;

            /* 水平 */
            var left = br.left;
            if (left + pw > window.innerWidth - 12) left = window.innerWidth - pw - 12;
            if (left < 8) left = 8;

            /* 垂直 */
            var spaceAbove = br.top - GAP;
            var spaceBelow = window.innerHeight - br.bottom - GAP;
            var top;
            if (spaceAbove >= Math.min(ph, 360)) {
                top = br.top - ph - GAP;
                if (top < 8) top = 8;
            } else if (spaceBelow >= Math.min(ph, 360)) {
                top = br.bottom + GAP;
            } else {
                top = 8;
                var avail = window.innerHeight - 24;
                if (ph > avail) panel.style.height = avail + 'px';
            }

            panel.style.setProperty('left', left + 'px', 'important');
            panel.style.setProperty('top', top + 'px', 'important');
            panel.style.setProperty('right', 'auto', 'important');
            panel.style.setProperty('bottom', 'auto', 'important');
        } catch (e) {}
    }

    /* ══════════════════════════════════════════════════════════════
     * 三、按钮拖动
     *
     * 支持鼠标 + 触屏。拖动阈值 4px，避免「想点击却变成拖动」。
     * 拖动结束后回调 onMove(x, y) —— 面板据此跟随。
     * ══════════════════════════════════════════════════════════════ */

    /**
     * @param {HTMLElement} el 按钮
     * @param {(x:number,y:number)=>void} [onMove] 移动中回调
     * @param {(x:number,y:number)=>void} [onEnd]  松手回调
     */
    function makeDraggable(el, onMove, onEnd) {
        if (!el || el.__ccDragBound) return;
        el.__ccDragBound = true;

        var dragging = false, moved = false;
        var sx = 0, sy = 0, ox = 0, oy = 0;

        function point(e) {
            if (e.touches && e.touches[0]) return { x: e.touches[0].clientX, y: e.touches[0].clientY };
            return { x: e.clientX, y: e.clientY };
        }

        function down(e) {
            /* 只响应主键 */
            if (e.button !== undefined && e.button !== 0) return;
            var pt = point(e);

            /* ★ K4 关键：先钉成 top/left 定位，避免 right/bottom 混用导致抖动。
               积木编辑器的容器可能用 flex/absolute 定位，getBoundingClientRect
               之前元素可能挂在 right/bottom 上。 */
            var r = el.getBoundingClientRect();
            el.style.setProperty('left', r.left + 'px', 'important');
            el.style.setProperty('top', r.top + 'px', 'important');
            el.style.setProperty('right', 'auto', 'important');
            el.style.setProperty('bottom', 'auto', 'important');

            sx = pt.x; sy = pt.y;
            ox = r.left; oy = r.top;
            dragging = true; moved = false;
            el.style.cursor = 'grabbing';

            /* ★ K4 关键：指针捕获。积木编辑器会抢 pointermove，
               不捕获的话拖出按钮范围就断，而且要拖到元素外才能继续。
               touchend 走的不是 pointer 事件，所以 e.pointerId 可能不存在。 */
            try {
                if (e.pointerId != null && el.setPointerCapture) el.setPointerCapture(e.pointerId);
            } catch (eC) {}
        }

        function move(e) {
            if (!dragging) return;
            var pt = point(e);
            var dx = pt.x - sx, dy = pt.y - sy;

            /* 阈值用绝对值相加（与 k4-layout 一致），避免斜向小抖动触发 */
            if (!moved && Math.abs(dx) + Math.abs(dy) < 4) return;
            if (!moved) {
                moved = true;
                el.style.transition = 'none';
            }

            var w = el.offsetWidth || 44;
            var h = el.offsetHeight || 44;
            var nx = Math.max(4, Math.min(window.innerWidth - w - 4, ox + dx));
            var ny = Math.max(4, Math.min(window.innerHeight - h - 4, oy + dy));

            el.style.setProperty('left', nx + 'px', 'important');
            el.style.setProperty('top', ny + 'px', 'important');
            el.style.setProperty('right', 'auto', 'important');
            el.style.setProperty('bottom', 'auto', 'important');

            if (onMove) { try { onMove(nx, ny); } catch (e1) {} }
        }

        function up(e) {
            if (!dragging) return;
            dragging = false;
            el.style.cursor = '';
            try { el.style.transition = ''; } catch (eT) {}
            try {
                if (e && e.pointerId != null && el.releasePointerCapture) el.releasePointerCapture(e.pointerId);
            } catch (eR) {}

            if (!moved) {
                /* 没移动 = 点击，交给业务方 */
                return;
            }

            var r = el.getBoundingClientRect();
            savePos({ x: r.left, y: r.top });

            /* ★ 关键：拖完紧跟的 click 必须吞掉，否则「拖一下」会被当成
               「点一下」直接开关面板 —— K4 上尤其明显。 */
            el.__ccJustDragged = true;
            setTimeout(function () { el.__ccJustDragged = false; }, 260);

            if (onEnd) { try { onEnd(r.left, r.top); } catch (e2) {} }
        }

        /* ★ 捕获阶段拦截拖动后的 click */
        el.addEventListener('click', function (ev) {
            if (el.__ccJustDragged) {
                ev.stopPropagation();
                ev.preventDefault();
            }
        }, true);

        /* pointer 事件（现代浏览器） */
        el.addEventListener('pointerdown', down);
        el.addEventListener('pointermove', move);
        el.addEventListener('pointerup', up);
        el.addEventListener('pointercancel', up);

        /* 触屏兜底 */
        el.addEventListener('touchstart', down, { passive: true });
        el.addEventListener('touchmove', move, { passive: true });
        el.addEventListener('touchend', up);

        /* ★ 必须声明 touch-action:none + user-select:none，
           否则 K4 积木编辑器的页面手势会把拖动接管掉。 */
        try {
            el.style.touchAction = 'none';
            el.style.userSelect = 'none';
            el.style.webkitUserSelect = 'none';
        } catch (eTA) {}

        window.addEventListener('blur', function () {
            if (dragging) { dragging = false; el.style.cursor = ''; }
        });
    }

    /* ══════════════════════════════════════════════════════════════
     * 四、面板尺寸
     * ══════════════════════════════════════════════════════════════ */

    function applySize(panel, sz) {
        if (!panel || !sz || !sz.w || !sz.h) return;
        var maxH = (window.innerHeight || 800) - 20;
        var maxW = (window.innerWidth || 1200) - 48;
        var w = Math.max(MIN_W, Math.min(Math.min(MAX_W, maxW), Number(sz.w) || 360));
        var h = Math.max(MIN_H, Math.min(Math.min(MAX_H, maxH), Number(sz.h) || 480));
        panel.style.setProperty('width', w + 'px', 'important');
        panel.style.setProperty('height', h + 'px', 'important');
    }

    /* ══════════════════════════════════════════════════════════════
     * 五、自定义背景
     *
     * ★ 唯一实现。之前 K4 有两套（applyCustomThemeK4 / _k4ApplyCustomTheme）
     *   同时监听 storage 且规则不同，轮流覆盖同一元素 ⇒ 背景不渲染/闪烁。
     * ══════════════════════════════════════════════════════════════ */

    function norm(v, d) {
        var x = Number(v);
        if (!isFinite(x)) return d;
        return (x > 1.5) ? (x / 100) : x;      /* 兼容 0-100 与 0-1 两种量纲 */
    }

    /**
     * 应用自定义背景。幂等：CSS 没变就不重写，避免闪烁。
     * @param {HTMLElement} panel
     * @param {{bg?:string, opacity?:number, brightness?:number}} opt
     */
    function applyBg(panel, opt) {
        if (!panel) return;
        var bg = opt && opt.bg;
        if (!bg) {
            panel.style.background = '';
            panel.removeAttribute('data-custom-bg');
            panel.removeAttribute('data-bg-tone');
            panel.removeAttribute('data-cc-bg-css');
            /* ★ 2026-12-27：K4 端没有 content.js，document_start 注入的 #cc-early-bg-style
               （!important）只能在这里移除，否则清掉背景后它仍会压住面板底色。 */
            try { var _es = document.getElementById('cc-early-bg-style'); if (_es) _es.remove(); } catch (eES) {}
            return;
        }

        var o = (opt.opacity != null) ? norm(opt.opacity, 0.7) : 0.7;
        var b = (opt.brightness != null) ? norm(opt.brightness, 1.0) : 1.0;
        var a = (1 - o) + (1 - b) * 0.4;
        a = Math.max(0, Math.min(0.95, a));
        a = Math.round(a * 20) / 20;

        var css = 'linear-gradient(rgba(13,17,26,' + a.toFixed(2) + '), rgba(13,17,26,' + a.toFixed(2) +
                  ')), url("' + bg + '") center/cover no-repeat';

        if (panel.getAttribute('data-cc-bg-css') !== css) {
            panel.setAttribute('data-cc-bg-css', css);
            panel.style.transition = 'none';
            panel.style.background = css;
            void panel.offsetHeight;
            requestAnimationFrame(function () { try { panel.style.transition = ''; } catch (e) {} });
        }
        panel.setAttribute('data-custom-bg', '1');
        applyBgTone(panel, bg, a);
    }

    /**
     * 按背景明暗切黑/白字。
     * 采样「中间区域」：文字都压在中间，整图平均会被深色边缘拉偏。
     */
    function applyBgTone(panel, bg, alpha) {
        if (!panel || !bg) return;
        try {
            var img = new Image();
            img.onload = function () {
                try {
                    var n = 24;
                    var cv = document.createElement('canvas');
                    cv.width = n; cv.height = n;
                    var ctx = cv.getContext('2d');
                    var iw = img.naturalWidth || img.width;
                    var ih = img.naturalHeight || img.height;
                    if (iw > 2 && ih > 2) {
                        ctx.drawImage(img, iw * 0.25, ih * 0.25, iw * 0.5, ih * 0.5, 0, 0, n, n);
                    } else {
                        ctx.drawImage(img, 0, 0, n, n);
                    }
                    var d = ctx.getImageData(0, 0, n, n).data;
                    var sum = 0, cnt = 0;
                    for (var i = 0; i < d.length; i += 4) {
                        var a4 = d[i + 3] / 255;
                        if (a4 < 0.05) continue;
                        sum += (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) * a4;
                        cnt++;
                    }
                    var luma = cnt ? (sum / cnt) : 128;
                    var eff = luma * (1 - alpha) + 13 * alpha;
                    panel.setAttribute('data-bg-tone', eff < 138 ? 'dark' : 'light');
                } catch (e) {
                    try { panel.removeAttribute('data-bg-tone'); } catch (e2) {}
                }
            };
            img.onerror = function () { try { panel.removeAttribute('data-bg-tone'); } catch (e) {} };
            img.src = bg;
        } catch (e) {}
    }

    /**
     * 从 storage 读主题并应用。两端共用，只注册一次。
     *
     * ★ 2026-12-11：逻辑取自 content.js 的成熟实现（shequ 端工作正常的那份），
     *   包含两个关键防丢处理：
     *     · localStorage 镜像：storage 读失败时不清空，避免"背景突然没了"
     *     · bg === undefined 视为读取失败 → 保持现状；只有 '' 才是用户主动清除
     * @param {HTMLElement} panel
     */
    function applyThemeFromStorage(panel) {
        if (!panel) return;
        try {
            chrome.storage.local.get(
                ['cm_custom_bg', 'cm_custom_bg_opacity', 'cm_custom_bg_brightness', 'cm_win_size'],
                function (r) {
                    /* ① 镜像：只在拿到有效背景时更新，读失败就保留旧镜像 */
                    try {
                        var okBg = (r && typeof r.cm_custom_bg === 'string') ? r.cm_custom_bg : null;
                        if (okBg) {
                            localStorage.setItem('cm_bg_mirror', JSON.stringify({
                                bg: okBg,
                                o: (r.cm_custom_bg_opacity != null) ? r.cm_custom_bg_opacity : 70,
                                b: (r.cm_custom_bg_brightness != null) ? r.cm_custom_bg_brightness : 100,
                                win: r.cm_win_size || null
                            }));
                        } else if (r && typeof r === 'object') {
                            /* ★ 2026-12-27：读取成功但没有 cm_custom_bg（remove 后为 undefined）或为空串
                               → 用户确实清除了背景，本地镜像必须删掉，否则 K4 端会从镜像复活旧背景。 */
                            root.__ccBgCleared = true;
                            try { localStorage.removeItem('cm_bg_mirror'); } catch (e0) {}
                        }
                    } catch (e) {}

                    applySize(panel, r && r.cm_win_size);

                    var bg = r && r.cm_custom_bg;
                    if (bg) {
                        applyBg(panel, {
                            bg: bg,
                            opacity: r.cm_custom_bg_opacity,
                            brightness: r.cm_custom_bg_brightness
                        });
                    } else if (r && typeof r === 'object') {
                        /* 用户主动清除（'' 或 remove 后的 undefined） */
                        root.__ccBgCleared = true;
                        applyBg(panel, { bg: '' });
                    } else {
                        /* ★ r 为空 = 本次读取失败，**不代表用户删了背景**。
                           此时保持现状，绝不清空 —— 这是"背景突然消失"的根治点。 */
                        applyBgFromMirror(panel);
                    }
                }
            );
        } catch (e) {}
    }

    function mirrorHasData() {
        try {
            var m = JSON.parse(localStorage.getItem('cm_bg_mirror') || 'null');
            return !!(m && m.bg);
        } catch (e) { return false; }
    }

    /**
     * 用 localStorage 镜像兜底渲染（storage 读失败时）。
     */
    function applyBgFromMirror(panel) {
        if (!panel) return;
        if (root.__ccBgCleared) return;   /* ★ 2026-12-27：storage 已确认清除，不再从旧镜像复活 */
        try {
            var m = JSON.parse(localStorage.getItem('cm_bg_mirror') || 'null');
            if (!m || !m.bg) return;
            if (m.win) applySize(panel, m.win);
            applyBg(panel, { bg: m.bg, opacity: m.o, brightness: m.b });
        } catch (e) {}
    }

    /**
     * 注册 storage 变更监听（幂等：全局只注册一次）。
     * @param {()=>HTMLElement|null} getPanel 返回当前面板（可能还没建好）
     */
    function watchTheme(getPanel) {
        if (root.__ccPanelThemeWatched) return;
        root.__ccPanelThemeWatched = true;
        try {
            chrome.storage.onChanged.addListener(function (changes, area) {
                if (area !== 'local') return;
                var p = null;
                try { p = getPanel ? getPanel() : null; } catch (e) {}
                if (!p) return;
                if (changes.cm_win_size) {
                    applySize(p, changes.cm_win_size.newValue);
                }
                if (changes.cm_custom_bg || changes.cm_custom_bg_opacity ||
                    changes.cm_custom_bg_brightness) {
                    chrome.storage.local.get(
                        ['cm_custom_bg', 'cm_custom_bg_opacity', 'cm_custom_bg_brightness'],
                        function (r) {
                            if (!r) return;
                            root.__ccBgCleared = !r.cm_custom_bg;
                            if (root.__ccBgCleared) { try { localStorage.removeItem('cm_bg_mirror'); } catch (e0) {} }
                            applyBg(p, {
                                bg: r.cm_custom_bg,
                                opacity: r.cm_custom_bg_opacity,
                                brightness: r.cm_custom_bg_brightness
                            });
                        }
                    );
                }
            });
        } catch (e) {}
    }

    /* ══════════════════════════════════════════════════════════════
     * 六、面板是否打开
     *    全代码库统一用 'cm-open' —— 之前 K4 判 'k4-open' 恒为 false。
     * ══════════════════════════════════════════════════════════════ */

    function isOpen(panel) {
        return !!(panel && panel.classList && panel.classList.contains('cm-open'));
    }

    function setOpen(panel, open) {
        if (!panel || !panel.classList) return;
        if (open) panel.classList.add('cm-open');
        else panel.classList.remove('cm-open');
    }

    root.CCPanel = {
        GAP: GAP, MAX_W: MAX_W, MAX_H: MAX_H, POS_KEY: POS_KEY,

        readPos: readPos, savePos: savePos, applyPos: applyPos,
        placeNearToggle: placeNearToggle,
        makeDraggable: makeDraggable,
        applySize: applySize,
        applyBg: applyBg, applyBgTone: applyBgTone,
        applyThemeFromStorage: applyThemeFromStorage, applyBgFromMirror: applyBgFromMirror,
        watchTheme: watchTheme,
        isOpen: isOpen, setOpen: setOpen
    };

})(typeof window !== 'undefined' ? window : globalThis);
