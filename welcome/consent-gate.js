/* CodeChat · 授权闸门（并入引导页面板，不再独立全屏遮罩）
 *
 * 行为：
 *   ① 未授权 → 强制停在「授权确认」面板，其余任务项不可点，不进入任何功能
 *   ② 三项勾选全部完成 → 「同意并继续」才可点
 *   ③ 同意后 → 写入 cc_consent，解锁引导页其余步骤
 *   ④ 已授权 → 直接跳过授权面板，落到「双身份匹配」
 *   ⑤ 不同意 → 保持锁定，显示卸载指引
 *
 * 依赖：welcome/index.html 里的 #ob-panel-consent、#ob-cc-c1..c3、
 *       #ob-cc-accept、#ob-cc-decline、#ob-cc-result、.ob-task[data-task]
 */
(function () {
    'use strict';

    var KEY = 'cc_consent';
    var VERSION = 1;
    var granted = false;

    function $(id) { return document.getElementById(id); }

    /* ── 与扩展通信 ── */
    /* 本页是否运行在扩展包内：扩展页没有 content script 中转，必须直连 background */
    function _cgExtHosted() {
        try {
            var pr = String(location.protocol);
            return (pr === 'chrome-extension:' || pr === 'moz-extension:' ||
                    pr === 'ms-browser-extension:' || pr === 'safari-web-extension:');
        } catch (e) { return false; }
    }

    function askExt(payload, timeoutMs, cb) {
        var done = false, timer = null;
        var id = 'csg-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7);
        function finish(v) {
            if (done) return;
            done = true;
            try { window.removeEventListener('message', onMsg); } catch (e) {}
            if (timer) clearTimeout(timer);
            cb(v);
        }
        function onMsg(e) {
            var d = e && e.data;
            if (!d || d.reqId !== id) return;
            /* ★ 关键修复：页面会收到自己 postMessage 出去的 QUERY/SET 消息，
               以前只比对 reqId，结果把自己发的请求当成回复了，
               导致 res.granted 永远是 undefined → 永远要求重新同意。
               这里必须严格比对「结果」类型。 */
            if (d.type !== 'CODECHAT_CONSENT_STATE_RESULT' && d.type !== 'CODECHAT_CONSENT_SET_RESULT') return;
            finish(d);
        }
        try { window.addEventListener('message', onMsg); } catch (e) {}
        timer = setTimeout(function () { finish(null); }, timeoutMs || 3000);
        payload.reqId = id;

        /* ★ 扩展页：直接发给 background（与 codechat-site.js 的中转等价） */
        if (_cgExtHosted()) {
            try {
                var isSet = (payload.type === 'CODECHAT_CONSENT_SET');
                var msg = isSet ? { type: 'cc_consent_set', consent: payload.consent || {} }
                                : { type: 'cc_consent_state' };
                msg.reqId = id;
                chrome.runtime.sendMessage(msg, function (resp) {
                    var err = '';
                    try { err = chrome.runtime.lastError ? (chrome.runtime.lastError.message || 'ext-error') : ''; } catch (eL) {}
                    if (err) { finish(null); return; }
                    finish({
                        type: isSet ? 'CODECHAT_CONSENT_SET_RESULT' : 'CODECHAT_CONSENT_STATE_RESULT',
                        reqId: id,
                        ok: !!(resp && resp.ok),
                        granted: !!(resp && resp.granted),
                        msg: (resp && resp.msg) || '',
                        version: (resp && resp.version) || ''
                    });
                });
                return;
            } catch (eR) { finish(null); return; }
        }

        try { window.postMessage(payload, '*'); } catch (e) { finish(null); }
    }

    /* ── 锁定 / 解锁引导页 ── */
    function lockPage() {
        document.body.classList.add('ob-locked');
        /* 除授权面板外全部隐藏 */
        document.querySelectorAll('.ob-panel').forEach(function (p) {
            if (p.id === 'ob-panel-consent') return;
            p.hidden = true;
        });
        var head = document.querySelector('.ob-stage-head');
        if (head) {
            var h1 = head.querySelector('h1'), sub = head.querySelector('p');
            if (h1) h1.textContent = '开始使用前，请先确认';
            if (sub) sub.textContent = 'CodeChat 需要你明确同意以下三项，才会启用任何功能。';
        }
        /* 任务导航：只有授权项可点 */
        document.querySelectorAll('.ob-task').forEach(function (b) {
            var t = b.getAttribute('data-task');
            if (t === 'consent') {
                b.classList.add('is-active');
                b.removeAttribute('aria-disabled');
            } else {
                b.classList.remove('is-active');
                b.setAttribute('aria-disabled', 'true');
            }
        });
        var st = $('ob-task-state-consent');
        if (st) st.textContent = '必须要过';

        /* ★ 未授权时清空其余任务的状态显示 ——
           否则会带出「双身份已匹配」这类上一轮扫描的残留状态，
           既泄露信息，也让用户以为已经可以用了。 */
        ['identity', 'appearance', 'profile'].forEach(function (t) {
            var el = $('ob-task-state-' + t);
            if (el) el.textContent = '未启用';
            var btn = document.querySelector('.ob-task[data-task="' + t + '"]');
            if (btn) btn.classList.remove('is-done');
        });
        /* 底部进度也归零 */
        try {
            var clasps = document.querySelectorAll('.ob-clasps .ob-clasp');
            if (clasps && clasps.length) {
                Array.prototype.forEach.call(clasps, function (c0) { c0.classList.remove('is-on'); });
            }
            var ccount = document.querySelector('[id^="ob-clasp-count"], .ob-clasps-tx b');
            if (ccount) ccount.textContent = '0';
        } catch (e) {}
    }


    /* ── 封堵所有绕过路径 ──
       实测发现三个漏点：
         ① 右上角「跳过」直接 location.href='/' 跳走
         ② 底部「进入 CodeChat」同理
         ③ 键盘 Enter/Space 落在隐藏按钮上也会触发
       未授权时一律拦住，并提示先完成授权。 */
    function sealBypass() {
        function block(sel, label) {
            var el = document.querySelector(sel);
            if (!el) return;
            var clone = el.cloneNode(true);
            el.parentNode.replaceChild(clone, el);
            clone.addEventListener('click', function (e) {
                if (granted) return;             // 已授权：放行
                e.preventDefault();
                e.stopImmediatePropagation();
                var r = $('ob-cc-result');
                if (r) {
                    r.textContent = '请先完成授权确认再' + label;
                    r.style.color = '#f59e0b';
                    setTimeout(function () { r.style.color = ''; }, 2400);
                }
                var panel = $('ob-panel-consent');
                if (panel) { panel.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
            });
        }
        block('#ob-skip-all', '跳过');
        block('#ob-finish', '进入 CodeChat');
        block('.ob-foot-actions .ob-primary', '进入 CodeChat');

        /* 键盘：未授权时屏蔽 Enter / Space 触发的默认提交式行为 */
        document.addEventListener('keydown', function (e) {
            if (granted) return;
            if (e.key !== 'Enter' && e.key !== ' ') return;
            var t = e.target;
            if (!t || !t.closest) return;
            if (t.closest('#ob-panel-consent')) return;   // 授权面板内部正常
            if (t.closest('.ob-panel') || t.closest('.ob-foot')) {
                e.preventDefault();
                e.stopImmediatePropagation();
            }
        }, true);

        /* 兜底：未授权时任何跳转到站内其他路径的尝试都拦下 */
        document.addEventListener('click', function (e) {
            if (granted) return;
            var a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
            if (!a) return;
            var href = a.getAttribute('href') || '';
            if (!href || href.charAt(0) === '#' || /^https?:/i.test(href)) return;   // 外链/锚点放行
            e.preventDefault();
            e.stopImmediatePropagation();
        }, true);
    }

    /* ★ 2026-12-19：授权完成 → 先进「身份匹配/登录」（先创建账号拿会话），
       设密码放在登录之后。旧顺序先进安全设置，但服务端要求先有会话才能设密码，
       用户先设密码必然失败。 */
    function unlockToIdentity() {
        granted = true;
        try {
            document.body.classList.remove('ob-locked');
            var cp = document.getElementById('ob-panel-consent');
            if (cp) cp.hidden = true;
            document.querySelectorAll('.ob-task').forEach(function (b) {
                b.removeAttribute('aria-disabled');
            });
            var st = document.getElementById('ob-task-state-consent');
            if (st) st.textContent = '已同意';
            var consentTask = document.querySelector('.ob-task[data-task="consent"]');
            if (consentTask) consentTask.classList.add('is-done');
        } catch (e) {}
        /* 切到身份匹配面板（登录/创建账号） */
        try {
            var ip = document.getElementById('ob-panel-identity');
            if (ip) ip.hidden = false;
            var ib = document.querySelector('.ob-task[data-task="identity"]');
            if (ib) { ib.classList.add('is-active'); ib.setAttribute('aria-current', 'step'); }
            var cb = document.querySelector('.ob-task[data-task="consent"]');
            if (cb) cb.classList.remove('is-active');
            if (window.__ccSetStage) window.__ccSetStage('identity');
        } catch (e) {}
        try { window.postMessage({ type: 'CODECHAT_CONSENT_GRANTED' }, '*'); } catch (e) {}
    }

    function unlockPage() {
        granted = true;
        try { if (typeof _guardTimer !== 'undefined' && _guardTimer) clearInterval(_guardTimer); } catch (e) {}
        document.body.classList.remove('ob-locked');
        document.querySelectorAll('.ob-task').forEach(function (b) {
            b.removeAttribute('aria-disabled');
        });
        var st = $('ob-task-state-consent');
        if (st) st.textContent = '已同意';
        var p = $('ob-panel-consent');
        if (p) p.hidden = true;
        /* 落到第一个正常步骤 */
        var first = document.querySelector('.ob-task[data-task="identity"]');
        if (first) {
            first.classList.add('is-active');
            first.setAttribute('aria-current', 'step');
        }
        var idp = $('ob-panel-identity');
        if (idp) idp.hidden = false;
        var head = document.querySelector('.ob-stage-head');
        if (head) {
            var h1 = head.querySelector('h1'), sub = head.querySelector('p');
            if (h1) h1.textContent = '两个身份，一个你';
            if (sub) sub.textContent = '把编程猫社区和 PICKCAT 装进同一个 CodeChat，两边的好友和作品就都在一处了。';
        }
        /* 通知扩展可以正常工作了 */
        try { window.postMessage({ type: 'CODECHAT_CONSENT_GRANTED' }, '*'); } catch (e) {}

        /* ★ 关键：welcome.js 在 420ms 后才 startScan()，会把界面状态改回去。
           这里在授权后持续守护一段时间，把它压回「已解锁」形态。 */
        var _unlockGuardN = 0;
        var _unlockGuard = setInterval(function () {
            if (++_unlockGuardN > 40) { clearInterval(_unlockGuard); return; }
            try {
                document.body.classList.remove('ob-locked');
                var cp = document.getElementById('ob-panel-consent');
                if (cp && !cp.hidden) cp.hidden = true;
                var ip = document.getElementById('ob-panel-identity');
                if (ip && ip.hidden) ip.hidden = false;
                var b = document.querySelector('.ob-task[data-task="consent"]');
                if (b) b.classList.remove('is-active');
                var ib = document.querySelector('.ob-task[data-task="identity"]');
                if (ib) ib.classList.add('is-active');
                var st = document.getElementById('ob-task-state-consent');
                if (st && st.textContent !== '已同意') st.textContent = '已同意';
                var head = document.querySelector('.ob-stage-head h1');
                if (head && /请先确认/.test(head.textContent)) head.textContent = '两个身份，一个你';
            } catch (e) {}
        }, 250);
    }

    /* ── 拦截任务导航点击（未授权时不许切走） ── */
    function guardNav() {
        document.addEventListener('click', function (e) {
            if (granted) return;
            var btn = e.target && e.target.closest ? e.target.closest('.ob-task') : null;
            if (!btn) return;
            var t = btn.getAttribute('data-task');
            if (t === 'consent') return;
            e.preventDefault();
            e.stopPropagation();
            var r = $('ob-cc-result');
            if (r) {
                r.textContent = '请先完成授权确认';
                r.style.color = '#f59e0b';
                setTimeout(function () { r.style.color = ''; }, 1800);
            }
        }, true);
    }

    /* ── 主流程 ── */
    function init() {
        var c1 = $('ob-cc-c1'), c2 = $('ob-cc-c2'), c3 = $('ob-cc-c3');
        var accept = $('ob-cc-accept'), decline = $('ob-cc-decline'), result = $('ob-cc-result');

        if (!c1 || !c2 || !c3 || !accept) return;   // 面板不存在则跳过

        function sync() {
            var ok = c1.checked && c2.checked && c3.checked;
            accept.disabled = !ok;
            if (!result) return;
            if (ok) {
                result.textContent = '三项已确认，可以继续了';
                result.style.color = 'var(--cc-accent-2)';
            } else {
                var left = [];
                if (!c1.checked) left.push('隐私政策');
                if (!c2.checked) left.push('签名验证说明');
                if (!c3.checked) left.push('风险自担');
                result.textContent = '还需勾选：' + left.join('、');
                result.style.color = '';
            }
        }
        [c1, c2, c3].forEach(function (c) { c.addEventListener('change', sync); });
        sync();

        /* 先锁定，再看扩展状态 */
        lockPage();
        guardNav();
        sealBypass();

        /* ★ 多轮查询：扩展可能在 SW 冷启动时错过第一条消息。
           重试 3 次，任一次拿到 granted:true 就解锁。 */
        var _tryN = 0;
        function tryQuery() {
            _tryN++;
            askExt({ type: 'CODECHAT_CONSENT_STATE_QUERY' }, 2500, function (res) {
                if (res && res.granted === true) {
                    unlockPage();
                    return;
                }
                if (_tryN < 3) { setTimeout(tryQuery, 600); return; }
                /* 三轮都没拿到 → 保持锁定，给出提示 */
                if (result) {
                    result.textContent = '未检测到扩展授权状态 —— 请确认扩展已启用，或重新勾选下方三项';
                    result.style.color = '#f59e0b';
                }
            });
        }

        /* ★ welcome.js 会在之后异步扫描并写回状态，
           这里在未授权期间持续把它压回「未启用」，避免状态泄露。 */
        var _guardN = 0;
        var _guardTimer = setInterval(function () {
            if (granted) { clearInterval(_guardTimer); return; }
            if (++_guardN > 38) { clearInterval(_guardTimer); return; }
            ['identity', 'appearance', 'profile'].forEach(function (t) {
                var el = $('ob-task-state-' + t);
                if (el && el.textContent !== '未启用') el.textContent = '未启用';
                var btn = document.querySelector('.ob-task[data-task="' + t + '"]');
                if (btn) btn.classList.remove('is-done');
            });
        }, 400);

        tryQuery();

        accept.addEventListener('click', function () {
            if (accept.disabled) return;
            accept.disabled = true;
            accept.textContent = '正在启用…';
            askExt({
                type: 'CODECHAT_CONSENT_SET',
                consent: { v: VERSION, at: Date.now(), cookies: true, policy: 'privacy.html', risk: true }
            }, 5000, function (res) {
                if (!res || !res.ok) {
                    accept.disabled = false;
                    accept.textContent = '同意并继续';
                    if (result) {
                        result.textContent = (res && res.msg) ? res.msg : '保存失败：未检测到扩展响应，请刷新页面重试';
                        result.style.color = '#f59e0b';
                    }
                    return;
                }
                unlockToIdentity();
            });
        });

        decline.addEventListener('click', function () {
            var panel = $('ob-panel-consent');
            if (!panel) return;
            panel.innerHTML = ''
                + '<div class="ob-consent">'
                + '  <div class="ob-consent-item">'
                + '    <b>已保持锁定</b>'
                + '    <span>没有你的同意，CodeChat 不会启用任何功能，也不会发送任何数据。</span>'
                + '  </div>'
                + '  <div class="ob-consent-item">'
                + '    <b>如果你想彻底移除</b>'
                + '    <span>打开 chrome://extensions → 找到 CodeChat → 点击「移除」。</span>'
                + '  </div>'
                + '  <div class="ob-consent-item">'
                + '    <b>如果你改变了主意</b>'
                + '    <span>刷新本页面即可重新选择。</span>'
                + '  </div>'
                + '</div>'
                + '<div class="ob-actions">'
                + '  <button class="ob-primary" id="ob-cc-reload" type="button">刷新页面</button>'
                + '</div>';
            var rb = $('ob-cc-reload');
            if (rb) rb.addEventListener('click', function () { location.reload(); });
        });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
