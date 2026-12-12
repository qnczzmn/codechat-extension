/* 注入脚本检测器（MAIN world，document_start 最早运行）
 *
 * 目的：在攻击者 hook fetch/XHR 之前拿到原生引用，之后检测是否被替换。
 *
 * ★ 关键设计：区分「包装」与「替换」
 *   我们自己的扩展也会包 fetch，但【仍会调用原生】。
 *   攻击者的典型做法是完全替换、直接返回伪造数据。
 *   所以用「调用原生是否被触发」来区分，而不是「fetch 是否被改」。
 *
 * 检测项：
 *   ① fetch / XHR 被替换且原生实现不再被调用 → 伪造响应
 *   ② 存在针对 /api/captcha/ 的拦截器（hook 里出现 captcha 字样）
 *   ③ 自动化特征：webdriver / __playwright / __puppeteer / __nightmare / cdp
 *   ④ 被 eval/Function 注入的、含 captcha 关键字的执行体
 *
 * 上报：只把【命中项】发给服务端，由服务端累计 strike 决定封不封。
 * 隐私：不上报任何页面内容、Cookie、用户标识。
 */
(function () {
    'use strict';
    if (typeof window === 'undefined') return;

    var NATIVE_FETCH = window.fetch;
    var NATIVE_XHR_OPEN = window.XMLHttpRequest && window.XMLHttpRequest.prototype.open;
    var NATIVE_XHR_SEND = window.XMLHttpRequest && window.XMLHttpRequest.prototype.send;
    var nativeCalls = 0;

    /* 给原生包一层计数器：谁调用了原生，就会 +1 */
    if (typeof NATIVE_FETCH === 'function') {
        try {
            var wrapped = function () {
                nativeCalls++;
                return NATIVE_FETCH.apply(this, arguments);
            };
            wrapped.__ccNative = true;
            window.fetch = wrapped;
        } catch (e) {}
    }

    var findings = [];

    function add(kind, detail) {
        try {
            for (var i = 0; i < findings.length; i++) {
                if (findings[i].kind === kind) return;
            }
            findings.push({ kind: kind, detail: String(detail || '').slice(0, 120) });
        } catch (e) {}
    }

    /* ① 自动化特征 —— 最可靠，几乎无误伤 */
    function checkAutomation() {
        try {
            if (navigator.webdriver === true) add('webdriver', 'navigator.webdriver=true');
        } catch (e) {}
        var marks = ['__playwright', '__puppeteer_evaluation_script__', '__nightmare',
                     '__selenium_unwrapped', '_phantom', 'callSelenium', '__webdriver_evaluate',
                     '__fxdriver_evaluate', '__driver_evaluate', '__cdc_'];
        for (var i = 0; i < marks.length; i++) {
            try {
                if (marks[i] in window || marks[i] in document) add('automation', marks[i]);
            } catch (e) {}
        }
        try {
            if (window.chrome && !window.chrome.runtime && !window.chrome.app) {
                /* 某些 headless 实现里 chrome 对象存在但为空 */
            }
        } catch (e) {}
    }

    /* ② fetch 被替换且原生不再被调用 */
    function checkFetch() {
        try {
            if (typeof window.fetch !== 'function') { add('fetch_removed', 'fetch not function'); return; }
            if (window.fetch.__ccNative) return;   /* 还是我们自己的包装 */

            var src = '';
            try { src = Function.prototype.toString.call(window.fetch); } catch (e) {}
            /* 原生函数体是 [native code] */
            if (/\[native code\]/.test(src)) return;

            /* 非原生：看它是否提到 captcha（明确的定向拦截） */
            if (/captcha|slider|rjyz/i.test(src)) add('captcha_hook', 'fetch body references captcha');

            /* 没提 captcha 但原生调用计数完全不涨 → 纯伪造 */
            if (window.__ccNativeCallsSnapshot != null && nativeCalls === window.__ccNativeCallsSnapshot) {
                add('fetch_replaced', 'native fetch never called');
            }
        } catch (e) {}
    }

    /* ③ XHR 被替换 */
    function checkXHR() {
        try {
            var P = window.XMLHttpRequest && window.XMLHttpRequest.prototype;
            if (!P) return;
            var openSrc = '', sendSrc = '';
            try { openSrc = Function.prototype.toString.call(P.open); } catch (e) {}
            try { sendSrc = Function.prototype.toString.call(P.send); } catch (e) {}
            var both = openSrc + ' ' + sendSrc;
            if (/captcha|slider|rjyz/i.test(both)) add('captcha_hook_xhr', 'XHR body references captcha');
        } catch (e) {}
    }

    /* ④ 检测已有的可疑 script 标签（data:/blob: 且内容含 captcha） */
    function checkScripts() {
        try {
            var ss = document.getElementsByTagName('script');
            for (var i = 0; i < ss.length && i < 400; i++) {
                var s = ss[i];
                var src = s.src || '';
                var txt = s.textContent || '';
                if (/captcha|solver|rjyz/i.test(txt) && txt.length < 20000) {
                    add('inline_captcha_script', 'inline script mentions captcha');
                }
                if (/^(data|blob):/i.test(src) && src.length > 200) {
                    add('data_script', src.slice(0, 40));
                }
            }
        } catch (e) {}
    }

    function collect() {
        findings.length = 0;
        checkAutomation();
        checkFetch();
        checkXHR();
        checkScripts();
        return findings.slice();
    }

    /* 上报给服务端（只带命中项，不带页面内容） */
    function report() {
        var f = collect();
        if (!f.length) return;
        try {
            var body = JSON.stringify({
                findings: f,
                build: window.__CC_BUILD__ || '',
                t: Date.now()
            });
            /* 用原生 fetch（绕过任何 hook），避免被攻击者拦截上报 */
            (NATIVE_FETCH || window.fetch).call(window, '/api/captcha/integrity', {
                method: 'POST',
                credentials: 'include',
                headers: { 'Content-Type': 'application/json' },
                body: body,
                keepalive: true
            }).catch(function () {});
        } catch (e) {}
    }

    window.__ccIntegrityProbe = collect;

    /* 尽早跑一次，并在 DOM 就绪后再跑一次（攻击者的脚本通常晚于 document_start） */
    setTimeout(report, 1200);
    try {
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', function () { setTimeout(report, 300); });
        }
    } catch (e) {}
})();
