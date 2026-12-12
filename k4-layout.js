'use strict';
/**
 * K4 端：聊天按钮拖动 + 面板尺寸调整
 *
 * 背景：kitten4 页面注入的是 kitten4-collab.js，**没有 content.js**。
 *   content.js 里那套完整的拖动/持久化逻辑在 K4 端完全不存在，
 *   按钮就是一行 t.onclick = toggleChat，不能拖、不能调大小、
 *   设置里配的 x/y 也不生效。
 *
 * 本模块补齐这三件事，挂到 window.__ccK4Layout 供 kitten4-collab.js 调用。
 *
 * 设计依据：
 *   · K4 是积木编辑器，页面大量使用指针事件 —— 按钮必须
 *     touch-action:none + user-select:none，否则拖动会被页面接管
 *   · 拖动用 pointer capture，拖出元素范围也不中断
 *   · 位置与尺寸都要持久化（chrome.storage.local，回落 localStorage）
 *   · 边界钳制：不能被拖出视口，也不能小到点不到
 */
(function (root) {
    'use strict';

    var POS_KEY = 'cc_toggle_pos';
    var SIZE_KEY = 'cc_panel_size';

    var MIN_PANEL_W = 280;
    var MIN_PANEL_H = 320;

    /* ── 存储：优先 chrome.storage，回落到 localStorage ── */
    function load(key, cb) {
        try {
            if (root.chrome && chrome.storage && chrome.storage.local) {
                chrome.storage.local.get([key], function (r) {
                    var v = r && r[key];
                    if (v) return cb(v);
                    /* chrome 里没有 → 再看 localStorage（可能来自旧版） */
                    cb(_lsGet(key));
                });
                return;
            }
        } catch (e) {}
        cb(_lsGet(key));
    }

    function _lsGet(key) {
        try { return JSON.parse(localStorage.getItem(key) || 'null'); }
        catch (e) { return null; }
    }

    function save(key, val) {
        try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) {}
        try {
            if (root.chrome && chrome.storage && chrome.storage.local) {
                var o = {}; o[key] = val;
                chrome.storage.local.set(o);
            }
        } catch (e) {}
    }

    /* ── 位置：把 x/y 应用到按钮 ── */
    function applyPos(el) {
        if (!el) return;
        load(POS_KEY, function (p) {
            if (!p || p.x === undefined || p.y === undefined) return;
            var x = Math.max(0, Math.min(window.innerWidth - 56, Number(p.x)));
            var y = Math.max(0, Math.min(window.innerHeight - 56, Number(p.y)));
            el.style.left = x + 'px';
            el.style.top = y + 'px';
            el.style.right = 'auto';
            el.style.bottom = 'auto';
        });
    }

    function savePos(el) {
        if (!el) return;
        var r = el.getBoundingClientRect();
        save(POS_KEY, { x: Math.round(r.left), y: Math.round(r.top) });
    }

    /* ── 拖动 ── */
    function makeDraggable(el, onMove) {
        if (!el) return;
        /* K4 页面会抢指针，必须显式声明 */
        el.style.touchAction = 'none';
        el.style.userSelect = 'none';
        el.style.webkitUserSelect = 'none';
        el.style.cursor = 'grab';

        var dragging = false;
        var moved = false;
        var startX = 0, startY = 0;
        var baseX = 0, baseY = 0;

        el.addEventListener('pointerdown', function (ev) {
            if (ev.button !== undefined && ev.button !== 0) return;
            /* 先固定成 top/left 定位，避免 right/bottom 混用导致抖动 */
            var r = el.getBoundingClientRect();
            el.style.left = r.left + 'px';
            el.style.top = r.top + 'px';
            el.style.right = 'auto';
            el.style.bottom = 'auto';

            dragging = true;
            moved = false;
            startX = ev.clientX;
            startY = ev.clientY;
            baseX = r.left;
            baseY = r.top;
            el.style.cursor = 'grabbing';
            try { el.setPointerCapture(ev.pointerId); } catch (e) {}
        });

        el.addEventListener('pointermove', function (ev) {
            if (!dragging) return;
            var dx = ev.clientX - startX;
            var dy = ev.clientY - startY;
            if (!moved && Math.abs(dx) + Math.abs(dy) < 4) return;
            moved = true;

            var x = Math.max(0, Math.min(window.innerWidth - el.offsetWidth, baseX + dx));
            var y = Math.max(0, Math.min(window.innerHeight - el.offsetHeight, baseY + dy));
            el.style.left = x + 'px';
            el.style.top = y + 'px';
            if (typeof onMove === 'function') {
                try { onMove(x, y); } catch (e) {}
            }
        });

        function end(ev) {
            if (!dragging) return;
            dragging = false;
            el.style.cursor = 'grab';
            try { el.releasePointerCapture(ev.pointerId); } catch (e) {}
            if (moved) {
                savePos(el);
                /* 拖过之后抑制紧跟的 click，避免误开面板 */
                el._ccJustDragged = true;
                setTimeout(function () { el._ccJustDragged = false; }, 260);
            }
        }

        el.addEventListener('pointerup', end);
        el.addEventListener('pointercancel', end);

        /* 拖动结束的 click 不应该再触发开关 */
        el.addEventListener('click', function (ev) {
            if (el._ccJustDragged) {
                ev.stopPropagation();
                ev.preventDefault();
            }
        }, true);
    }

    /* ── 面板尺寸 ── */
    function applySize(panel) {
        if (!panel) return;
        load(SIZE_KEY, function (s) {
            if (!s || !s.w || !s.h) return;
            panel.style.width = Math.max(MIN_PANEL_W, Number(s.w)) + 'px';
            panel.style.height = Math.max(MIN_PANEL_H, Number(s.h)) + 'px';
        });
    }

    /**
     * 给面板加右下角拖拽手柄。
     * 用真实的握把而不是 CSS resize:both —— K4 的全局样式会把
     * 原生 resize 手柄盖住，而且原生手柄在圆角容器里很难点中。
     */
    function makeResizable(panel) {
        if (!panel) return;
        if (panel.querySelector('.cc-resize')) return;

        var grip = document.createElement('div');
        grip.className = 'cc-resize';
        grip.title = '拖动调整大小';
        grip.style.cssText = 'position:absolute;right:0;bottom:0;width:18px;height:18px;' +
            'cursor:nwse-resize;z-index:20;touch-action:none;user-select:none;' +
            'display:flex;align-items:flex-end;justify-content:flex-end;' +
            'padding:0 3px 3px 0;box-sizing:border-box;opacity:.5;';
        /* 三条斜线，视觉上表达「可拉伸」 */
        grip.innerHTML = '<svg width="10" height="10" viewBox="0 0 10 10" fill="none" ' +
            'stroke="currentColor" stroke-width="1.4" stroke-linecap="round">' +
            '<path d="M9 3L3 9"/><path d="M9 6.5L6.5 9"/></svg>';

        panel.style.position = panel.style.position || 'fixed';
        if (!panel.style.position) panel.style.position = 'fixed';
        panel.appendChild(grip);

        var resizing = false, sx = 0, sy = 0, bw = 0, bh = 0;

        grip.addEventListener('pointerdown', function (ev) {
            ev.stopPropagation();
            ev.preventDefault();
            resizing = true;
            sx = ev.clientX;
            sy = ev.clientY;
            var r = panel.getBoundingClientRect();
            bw = r.width;
            bh = r.height;
            try { grip.setPointerCapture(ev.pointerId); } catch (e) {}
        });

        grip.addEventListener('pointermove', function (ev) {
            if (!resizing) return;
            var w = Math.max(MIN_PANEL_W, bw + (ev.clientX - sx));
            var h = Math.max(MIN_PANEL_H, bh + (ev.clientY - sy));
            /* 不超过视口 */
            w = Math.min(w, window.innerWidth - 24);
            h = Math.min(h, window.innerHeight - 24);
            panel.style.width = w + 'px';
            panel.style.height = h + 'px';
        });

        function end(ev) {
            if (!resizing) return;
            resizing = false;
            try { grip.releasePointerCapture(ev.pointerId); } catch (e) {}
            var r = panel.getBoundingClientRect();
            save(SIZE_KEY, { w: Math.round(r.width), h: Math.round(r.height) });
        }

        grip.addEventListener('pointerup', end);
        grip.addEventListener('pointercancel', end);
    }

    /* ── 对外接口 ── */
    root.__ccK4Layout = {
        applyPos: applyPos,
        savePos: savePos,
        makeDraggable: makeDraggable,
        applySize: applySize,
        makeResizable: makeResizable,
        POS_KEY: POS_KEY,
        SIZE_KEY: SIZE_KEY
    };
})(typeof window !== 'undefined' ? window : globalThis);
