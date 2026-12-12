/* CodeChat · 账号冲突全屏遮罩
 *
 * 触发：服务端 assert/auto 返回 409 + blockAll:true
 * 行为：整页玻璃遮罩，停止一切 WS/API 操作，直到用户退出冲突账号
 *
 * 设计方向（unslop）：
 *   性格：克制、清楚、不吓人 —— 这是错误状态，不是营销页
 *   世界：终端与系统提示。深色底、等宽字体、细发丝线
 *   重点：冲突原因那一行，用有限的暖红标注两个冲突身份
 *   标志：左侧 2px 竖线标记状态，贯穿所有状态面板
 */
(function () {
    'use strict';

    var GATE_ID = 'cc-conflict-gate';
    var STOPPED = false;

    /* ── 停止一切网络活动 ── */
    function haltEverything() {
        if (STOPPED) return;
        STOPPED = true;
        try {
            /* 通知 background 断 WS、停轮询 */
            window.postMessage({ type: 'CODECHAT_CONFLICT_HALT' }, '*');
        } catch (e) {}
        try {
            /* 阻止页面后续的 fetch 打到 CC_SERVER（只在扩展隔离世界有效） */
            if (!window.__ccOrigFetch) {
                window.__ccOrigFetch = window.fetch;
                window.fetch = function (input, init) {
                    var url = typeof input === 'string' ? input : (input && input.url) || '';
                    if (/codechat\.codemao\.64mowan\.top|\/api\/cc\/|\/api\/codemao\//.test(url)) {
                        return Promise.reject(new Error('CodeChat 已因账号冲突停止工作'));
                    }
                    return window.__ccOrigFetch.apply(this, arguments);
                };
            }
        } catch (e) {}
    }

    /* ── 渲染遮罩 ── */
    function render(detail) {
        if (document.getElementById(GATE_ID)) return;

        var css = document.createElement('style');
        css.id = GATE_ID + '-css';
        css.textContent = [
            '#cc-conflict-gate{position:fixed;inset:0;z-index:2147483647;',
            'display:flex;align-items:center;justify-content:center;padding:24px;',
            'background:rgba(12,14,16,.82);',
            'backdrop-filter:blur(14px) saturate(.6);-webkit-backdrop-filter:blur(14px) saturate(.6);',
            'font:14px/1.65 -apple-system,"Segoe UI","Microsoft YaHei",sans-serif;',
            'animation:ccg-in .22s cubic-bezier(.16,1,.3,1)}',
            '@keyframes ccg-in{from{opacity:0}to{opacity:1}}',

            '#cc-conflict-gate .ccg-card{width:100%;max-width:520px;background:#14171a;',
            'border:1px solid rgba(255,255,255,.09);border-radius:14px;',
            'padding:28px 30px 24px;position:relative;',
            'box-shadow:0 24px 64px rgba(0,0,0,.55)}',

            '#cc-conflict-gate .ccg-bar{position:absolute;left:0;top:22px;bottom:22px;width:2px;',
            'background:#c2542f;border-radius:2px}',

            '#cc-conflict-gate .ccg-kicker{font-size:11px;letter-spacing:.08em;',
            'text-transform:uppercase;color:#8b949e;margin:0 0 10px;font-weight:500}',

            '#cc-conflict-gate h1{font-size:19px;line-height:1.4;margin:0 0 10px;',
            'color:#e6edf3;font-weight:600;letter-spacing:-.01em}',

            '#cc-conflict-gate .ccg-why{margin:0 0 18px;color:#a8b3bd;font-size:13.5px}',

            '#cc-conflict-gate .ccg-pair{display:flex;flex-direction:column;gap:8px;margin:0 0 20px}',
            '#cc-conflict-gate .ccg-row{display:flex;align-items:center;gap:10px;',
            'padding:10px 12px;background:#1a1e22;border-radius:8px;',
            'border:1px solid rgba(255,255,255,.06)}',
            '#cc-conflict-gate .ccg-tag{font-size:10.5px;font-weight:600;color:#8b949e;',
            'min-width:56px;text-transform:uppercase;letter-spacing:.05em}',
            '#cc-conflict-gate .ccg-val{font-family:"SF Mono",Consolas,monospace;',
            'font-size:12.5px;color:#c9d4df;font-variant-numeric:tabular-nums}',
            '#cc-conflict-gate .ccg-val.is-bad{color:#d97757}',

            '#cc-conflict-gate .ccg-acts{display:flex;gap:10px;align-items:center}',
            '#cc-conflict-gate button{font:inherit;font-size:13px;font-weight:500;',
            'border-radius:8px;padding:9px 18px;cursor:pointer;border:1px solid transparent;',
            'transition:background .15s,border-color .15s}',
            '#cc-conflict-gate .ccg-primary{background:#e6edf3;color:#14171a}',
            '#cc-conflict-gate .ccg-primary:hover{background:#fff}',
            '#cc-conflict-gate .ccg-ghost{background:transparent;color:#a8b3bd;',
            'border-color:rgba(255,255,255,.12)}',
            '#cc-conflict-gate .ccg-ghost:hover{border-color:rgba(255,255,255,.24);color:#e6edf3}',

            '#cc-conflict-gate .ccg-foot{margin-top:18px;padding-top:14px;',
            'border-top:1px solid rgba(255,255,255,.06);font-size:12px;color:#6e7681}',

            'body.ccg-locked{overflow:hidden!important}',
            'body.ccg-locked>:not(#cc-conflict-gate){filter:blur(3px);pointer-events:none!important;user-select:none!important}'
        ].join('');

        var gate = document.createElement('div');
        gate.id = GATE_ID;
        gate.setAttribute('role', 'alertdialog');
        gate.setAttribute('aria-modal', 'true');
        gate.innerHTML = [
            '<div class="ccg-card">',
            '  <div class="ccg-bar"></div>',
            '  <p class="ccg-kicker">账号冲突</p>',
            '  <h1>CodeChat 已停止工作</h1>',
            '  <p class="ccg-why">你当前登录的两个平台账号不属于同一个 CodeChat 用户。为避免两个账号的数据混在一起，所有功能已暂停。</p>',
            '  <div class="ccg-pair">',
            '    <div class="ccg-row"><span class="ccg-tag">编程猫</span><span class="ccg-val is-bad" id="ccg-sq">—</span></div>',
            '    <div class="ccg-row"><span class="ccg-tag">PICKCAT</span><span class="ccg-val is-bad" id="ccg-pc">—</span></div>',
            '  </div>',
            '  <div class="ccg-acts">',
            '    <button type="button" class="ccg-primary" id="ccg-retry">退出冲突账号后重试</button>',
            '    <button type="button" class="ccg-ghost" id="ccg-more">查看详情</button>',
            '  </div>',
            '  <div class="ccg-foot" id="ccg-foot">CodeChat 不会合并这两个账号，也不会删除任何数据。</div>',
            '</div>'
        ].join('');

        document.head.appendChild(css);
        document.body.appendChild(gate);
        document.body.classList.add('ccg-locked');

        /* 填冲突详情 */
        var sqEl = document.getElementById('ccg-sq');
        var pcEl = document.getElementById('ccg-pc');
        var d = detail || {};
        if (sqEl) sqEl.textContent = d.sqUid ? ('uid ' + d.sqUid) : '未登录';
        if (pcEl) pcEl.textContent = d.pcUuid ? ('uuid ' + String(d.pcUuid).slice(0, 12) + '…') : '未登录';

        /* 按钮 */
        var retry = document.getElementById('ccg-retry');
        if (retry) retry.addEventListener('click', function () {
            location.reload();
        });

        var more = document.getElementById('ccg-more');
        if (more) more.addEventListener('click', function () {
            var foot = document.getElementById('ccg-foot');
            if (!foot) return;
            foot.textContent = (d.conflict ? ('冲突类型：' + d.conflict + '。') : '') +
                '如果你确认这两个账号都是你的，请到 one.codechat 联系管理员处理。';
        });
    }

    /* ── 监听服务端冲突信号 ── */
    function watchConflict() {
        window.addEventListener('message', function (e) {
            var d = e && e.data;
            if (!d || d.type !== 'CODECHAT_ACCOUNT_CONFLICT') return;
            haltEverything();
            render(d.detail || {});
        });
    }

    /* ── 启动 ── */
    function start() {
        watchConflict();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', start);
    } else {
        start();
    }

    /* 暴露给 content.js 直接调用 */
    window.__ccShowConflict = function (detail) {
        haltEverything();
        render(detail || {});
    };
})();
