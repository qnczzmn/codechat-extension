/* ══════════════════════════════════════════════════════════════════════════
   CodeChat · k4 首次使用气泡（coach marks）
   2026-11-07

   目的：只教三件“不说就永远不会发现”的事。
     1. 积木：把积木拖进面板才算存下（不教永远存不了）
     2. 搜索：协作 / 私聊 / 社区三端一起搜
     3. 复制到其他屏幕：官方容量满时静默失败，CodeChat 才给出原因

   原则：
     - 每个气泡单独记一次（chrome.storage.local），看过就再也不出现
     - 同时只显示一个；点「知道了」或点空白处关闭
     - 挂 body 的 fixed 层，锚定目标元素，窗口 resize / 滚动时跟随
     - prefers-reduced-motion 下淡入改为直接显示
     - 任何异常都不影响面板本身：整段 try/catch 包住
   ══════════════════════════════════════════════════════════════════════════ */
(function () {
    'use strict';

    var STORE_KEY = 'cc_k4_coach_seen';
    var STEPS = [
        {
            id: 'myblocks',
            /* 锚点：积木 tab */
            anchor: '.k4-tab[data-tab="myb"]',
            title: '积木要拖进来才算存下',
            body: '在编辑器里按住一段积木，直接拖到这个面板里，就存进「我的积木」了。之后可以拖回任何作品，或者甩进聊天里。',
            place: 'below'
        },
        {
            id: 'search',
            /* 锚点：搜索项（2026-12-26 起四个按钮并入「+」抽屉，
               旧的 #cm-search-btn 已不存在；直接指抽屉项，抽屉收起时
               这个锚点不可见，show() 会先打开抽屉再定位）。 */
            anchor: '#cm-plus-drawer .cm-plus-item[data-plus="search"]',
            title: '一个框搜三处消息',
            body: '这个放大镜同时搜协作聊天、私聊和社区公共频道，不用切来切去。',
            place: 'below'
        },
        {
            id: 'copy',
            /* 锚点：输入区按钮条（复制到其他屏幕在编辑器里，这里指向工具栏） */
            anchor: '#cm-chat-input-wrap',
            title: '积木塞不进去时看这里',
            body: '官方编辑器在容量快满时会静默失败——点了没反应，也不报错。CodeChat 会把真实原因告诉你，还能临时超载粘进去。',
            place: 'above'
        }
    ];

    var _readCache = null;
    var _busy = false;
    var _active = null;

    function readSeen() {
        if (_readCache) return Promise.resolve(_readCache);
        return new Promise(function (resolve) {
            try {
                chrome.storage.local.get([STORE_KEY], function (r) {
                    _readCache = (r && r[STORE_KEY]) || {};
                    resolve(_readCache);
                });
            } catch (e) { _readCache = {}; resolve(_readCache); }
        });
    }

    function writeSeen(obj) {
        _readCache = obj;
        try { chrome.storage.local.set({ cc_k4_coach_seen: obj }); } catch (e) {}
    }

    function reduced() {
        try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; }
    }

    function removeActive() {
        if (_active && _active.parentNode) _active.parentNode.removeChild(_active);
        if (_active && typeof _active._settle === 'function') _active._settle(false);
        _active = null;
        window.removeEventListener('resize', placeActive, true);
        window.removeEventListener('scroll', placeActive, true);
    }

    function placeActive() {
        if (!_active) return;
        var target = _active._target;
        if (!target || !target.getBoundingClientRect) { removeActive(); return; }
        var r = target.getBoundingClientRect();
        if (!r.width && !r.height) { removeActive(); return; }
        var box = _active.querySelector('.cc-coach-box');
        if (!box) return;
        var bw = box.offsetWidth || 260;
        var bh = box.offsetHeight || 120;
        var margin = 10;
        var left = r.left + r.width / 2 - bw / 2;
        left = Math.max(12, Math.min(window.innerWidth - bw - 12, left));
        var top = (_active._place === 'above')
            ? r.top - bh - margin - 8
            : r.bottom + margin + 8;
        if (top < 12) top = r.bottom + margin + 8;
        if (top + bh > window.innerHeight - 12) top = Math.max(12, r.top - bh - margin - 8);
        box.style.left = left + 'px';
        box.style.top = top + 'px';
        _active._arrowLeft = (r.left + r.width / 2) - left;
        var arrow = box.querySelector('.cc-coach-arrow');
        if (arrow) arrow.style.left = Math.max(14, Math.min(bw - 14, _active._arrowLeft)) + 'px';
    }

    function show(step) {
        return new Promise(function (resolve) {
            var target = document.querySelector(step.anchor);
            if (!target) { resolve(false); return; }

            var layer = document.createElement('div');
            layer.className = 'cc-coach-layer';
            layer.style.cssText = 'position:fixed;inset:0;z-index:2147483600;pointer-events:none;';

            var box = document.createElement('div');
            box.className = 'cc-coach-box';
            box.style.cssText = [
                'position:fixed',
                'max-width:280px',
                'padding:14px 16px 13px',
                'border-radius:12px',
                'background:#ffffff',
                'border:1px solid rgba(15,23,42,.10)',
                'box-shadow:0 12px 34px rgba(15,23,42,.20),0 2px 8px rgba(15,23,42,.08)',
                'pointer-events:auto',
                'font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif',
                'color:#0f172a',
                'opacity:0',
                'transform:translateY(' + (step.place === 'above' ? '6px' : '-6px') + ')' ,
                'transition:opacity .22s cubic-bezier(.16,1,.3,1),transform .28s cubic-bezier(.16,1,.3,1)'
            ].join(';');

            var title = document.createElement('div');
            title.style.cssText = 'font-size:13px;font-weight:600;line-height:1.5;margin-bottom:5px;';
            title.textContent = step.title;

            var bodyTx = document.createElement('div');
            bodyTx.style.cssText = 'font-size:12px;line-height:1.65;color:#475569;margin-bottom:11px;';
            bodyTx.textContent = step.body;

            var foot = document.createElement('div');
            foot.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:10px;';

            var dots = document.createElement('span');
            dots.style.cssText = 'font-size:11px;color:#94a3b8;letter-spacing:.02em;';
            var idx = STEPS.map(function (s) { return s.id; }).indexOf(step.id);
            dots.textContent = '新手指引 ' + (idx + 1) + ' / ' + STEPS.length;

            var ok = document.createElement('button');
            ok.type = 'button';
            ok.textContent = '知道了';
            ok.style.cssText = [
                'border:0', 'cursor:pointer',
                'padding:6px 14px', 'border-radius:8px',
                'background:#0f172a', 'color:#fff',
                'font-size:12px', 'font-weight:600',
                'font-family:inherit',
                'transition:background .15s ease'
            ].join(';');
            ok.onmouseenter = function () { ok.style.background = '#1e293b'; };
            ok.onmouseleave = function () { ok.style.background = '#0f172a'; };

            var arrow = document.createElement('div');
            arrow.className = 'cc-coach-arrow';
            arrow.style.cssText = [
                'position:absolute',
                'width:12px', 'height:12px',
                'background:#ffffff',
                'border:1px solid rgba(15,23,42,.10)',
                'transform:rotate(45deg)',
                (step.place === 'above'
                    ? 'bottom:-6px;border-top:0;border-left:0;'
                    : 'top:-6px;border-bottom:0;border-right:0;'),
                'border-radius:2px'
            ].join(';');

            box.appendChild(arrow);
            box.appendChild(title);
            box.appendChild(bodyTx);
            foot.appendChild(dots);
            foot.appendChild(ok);
            box.appendChild(foot);
            layer.appendChild(box);
            document.body.appendChild(layer);

            var settled = false;
            layer._settle = function (closed) {
                if (settled) return; settled = true;
                resolve(closed);
            };
            _active = layer;
            _active._target = target;
            _active._place = step.place;
            placeActive();
            window.addEventListener('resize', placeActive, true);
            window.addEventListener('scroll', placeActive, true);

            if (!reduced()) {
                requestAnimationFrame(function () { box.style.opacity = '1'; box.style.transform = 'translateY(0)'; });
            } else {
                box.style.transition = 'none';
                box.style.opacity = '1';
                box.style.transform = 'none';
            }

            var closed = false;
            function close() {
                if (closed) return; closed = true;
                window.removeEventListener('resize', placeActive, true);
                window.removeEventListener('scroll', placeActive, true);
                if (!reduced()) {
                    box.style.opacity = '0';
                    box.style.transform = 'translateY(' + (step.place === 'above' ? '6px' : '-6px') + ')';
                }
                setTimeout(function () {
                    if (layer.parentNode) layer.parentNode.removeChild(layer);
                    if (_active === layer) _active = null;
                    layer._settle(true);
                }, reduced() ? 0 : 220);
            }
            ok.onclick = function (e) { e.stopPropagation(); close(); };
            layer.addEventListener('click', function (e) {
                if (e.target === layer) close();
            });
            /* 点目标元素本身也算“知道了”，避免和面板操作打架 */
        });
    }

    function run() {
        if (_busy) return;
        _busy = true;
        readSeen().then(function (seen) {
            var pending = STEPS.filter(function (s) { return !seen[s.id]; });
            if (!pending.length) { _busy = false; return; }
            /* 依次出示：一次一个，关掉再上下一个 */
            var i = 0;
            function next() {
                if (i >= pending.length) { _busy = false; return; }
                var step = pending[i++];
                if (!document.querySelector(step.anchor)) { next(); return; }
                show(step).then(function (closed) {
                    if (closed) {
                        var obj = Object.assign({}, _readCache || {});
                        obj[step.id] = Date.now();
                        writeSeen(obj);
                    }
                    setTimeout(next, 260);
                });
            }
            next();
        }).catch(function () { _busy = false; });
    }

    /* 面板打开后稍等一下再出示，避免和展开动画抢 */
    window.__k4CoachRun = function () {
        setTimeout(run, 620);
    };

    /* 面板关闭 / 页面切走时立刻收掉气泡，避免 fixed 层留在屏幕上 */
    window.__k4CoachHide = function () {
        removeActive();
    };
    document.addEventListener('visibilitychange', function () {
        if (document.hidden) removeActive();
    });
})();
