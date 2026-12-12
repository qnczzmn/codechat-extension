/* cc-early-bg.js —— document_start 执行，只干一件事：让背景第一帧就在
 *
 * 为什么需要它：
 *   content.js 的 run_at 是 document_end。shequ 这种大页面解析要 1.5 秒以上，
 *   等它跑起来再设置背景，用户已经看到一两秒的空白/底色了。
 *   无论怎么优化 content.js 内部，都绕不开这个注入时机。
 *
 * 做法：
 *   ① 从 localStorage 镜像读出背景，立刻注入一条 CSS 规则到 <html>
 *      —— 面板节点一被创建，第一帧就带背景，零延迟
 *   ② 同步预解码图片，让后续绘制不卡在解码上
 *   ③ 规则带 id，content.js 正式应用主题后会移除它，避免压住用户的后续修改
 *
 * 只读 localStorage，不发网络请求，不碰任何 DOM 结构。
 */
(function () {
    'use strict';

    var STYLE_ID = 'cc-early-bg-style';

    function apply() {
        var m;
        try {
            var raw = localStorage.getItem('cm_bg_mirror');
            if (!raw) return;
            m = JSON.parse(raw);
        } catch (e) { return; }
        if (!m || !m.bg || typeof m.bg !== 'string') return;

        /* 遮罩 alpha 与 content.js 的算法保持一致 */
        function num(v, def) { var x = Number(v); if (!isFinite(x)) return def; return (x > 1.5) ? (x / 100) : x; }
        var o = (m.o != null) ? num(m.o, 0.7) : 0.7;
        var b = (m.b != null) ? num(m.b, 1.0) : 1.0;
        var a = (1 - o) + (1 - b) * 0.4;
        a = Math.max(0, Math.min(0.95, a));
        a = Math.round(a * 20) / 20;

        var css = 'linear-gradient(rgba(13,17,26,' + a.toFixed(2) + '), rgba(13,17,26,' + a.toFixed(2) + ')), url("' + m.bg + '") center/cover no-repeat';

        /* 已存在则不重复注入 */
        if (document.getElementById(STYLE_ID)) return;

        var st = document.createElement('style');
        st.id = STYLE_ID;
        /* !important：必须压过 content.js 后来可能的 setTimeout 写入，
           保证第一帧就有。content.js 正式应用后会移除本规则。 */
        st.textContent = '#cm-chat-window{' +
            'background:' + css + ' !important;' +
            'background-size:cover !important;' +
            'background-position:center !important;' +
            'background-repeat:no-repeat !important;' +
            '}';

        var root = document.head || document.documentElement;
        if (root) root.appendChild(st);

        /* 预解码：让绘制时直接从缓存取像素 */
        try {
            var im = new Image();
            im.decoding = 'sync';
            try { im.fetchPriority = 'high'; } catch (e1) {}
            im.src = m.bg;
            if (im.decode) { im.decode().catch(function () {}); }
        } catch (e2) {}
    }

    /* document_start 时 html 节点已存在，直接注入 */
    if (document.documentElement) apply();
    else document.addEventListener('DOMContentLoaded', apply, { once: true });
})();
