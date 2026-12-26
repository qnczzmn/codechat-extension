/* ============================================================================
 * CodeChat · 主世界诊断桥（MAIN world）
 * ============================================================================
 * 【为什么需要这个文件】
 *   content.js 跑在【隔离世界】，它挂的 window.__ccDiag 在页面的主世界里
 *   【根本不存在】—— 用户在页面控制台执行 window.__ccDiag() 会报
 *   "window.__ccDiag is not a function"。
 *   （这是隔离世界与主世界 window 天然隔离造成的，不是代码 bug。）
 *
 *   cc-main-bridge.js 只在 kitten4 / kn 注入，社区页（shequ）没有主世界脚本，
 *   所以社区页控制台连诊断接口都摸不到。
 *
 * 【做法】
 *   本文件在社区页以 MAIN world 注入，做两件事：
 *     ① 在主世界挂 window.__ccDiag / window.__ccRepair / window.__CC_BUILD__
 *        —— 通过 CustomEvent 向隔离世界的 content.js 要数据
 *     ② 监听隔离世界发来的结果，写进 document.documentElement 的 dataset
 *        —— 页面控制台随时可以 document.documentElement.dataset.ccDiag 读到
 *
 * 【怎么用】
 *   页面控制台：
 *     window.__CC_BUILD__                    → 确认加载的是哪一版
 *     window.__ccDiag()                      → 拿完整诊断（Promise）
 *     window.__ccRepair()                    → 一键自愈本地错位会话
 *     document.documentElement.dataset.ccDiag → 诊断结果快照（同步可读）
 * ========================================================================== */
(function () {
    'use strict';
    var NS = '__ccDiag';
    var REQ = NS + ':req';
    var RES = NS + ':res';
    var REP = NS + ':repair';

    function post(type, detail) {
        try {
            document.dispatchEvent(new CustomEvent(type, { detail: detail }));
        } catch (e) {
            try {
                var ev = document.createEvent('CustomEvent');
                ev.initCustomEvent(type, true, true, detail);
                document.dispatchEvent(ev);
            } catch (e2) {}
        }
    }

    /* 主世界 → 隔离世界：请求诊断 */
    function ask(action) {
        return new Promise(function (resolve) {
            var done = false;
            function onRes(ev) {
                if (done) return;
                done = true;
                var d = (ev && ev.detail) || null;
                try {
                    if (d) document.documentElement.setAttribute('data-cc-diag', JSON.stringify(d));
                } catch (e) {}
                resolve(d);
            }
            document.addEventListener(RES, onRes, { once: true });
            /* 超时兜底：隔离世界没装（扩展没更新）时也能给出明确答复 */
            setTimeout(function () {
                if (done) return;
                done = true;
                var fallback = {
                    build: (window.__CC_BUILD__ || null),
                    err: '隔离世界无响应（content.js 未更新？或扩展未重新加载？）'
                };
                try { document.documentElement.setAttribute('data-cc-diag', JSON.stringify(fallback)); } catch (e) {}
                resolve(fallback);
            }, 1500);
            post(REQ, { action: action || 'diag' });
        });
    }

    window.__CC_BUILD__ = 'dev305-identity';
    window.__ccDiag = function () { return ask('diag'); };
    window.__ccRepair = function () { return ask('repair'); };
    /* dev332：诊断日志面板此前无任何调用点（死代码）。这里给主世界一个入口，
       走同一条 CustomEvent 通道让隔离世界打开面板。 */
    window.__ccDiagPanel = function () {
        post(REQ, { action: 'panel' });
        return true;
    };
    window.__ccDiagSync = function () {
        try { return JSON.parse(document.documentElement.getAttribute('data-cc-diag') || 'null'); }
        catch (e) { return null; }
    };
})();
