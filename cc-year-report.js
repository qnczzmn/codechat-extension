/* cc-year-report.js —— 2026 年度拾光报告「拾光机」· 扩展侧
 * 注入社区页与官网页。职责：
 *   ① 活动期把 #cm-chat-toggle 装饰成拾光机（12 段金色光圈环），不碰它的点击/拖动/角标；
 *   ② 领取后：按钮外圈点亮（cc-yr-owned）；
 *   ③ 报告页「回到聊天室」→ 聚焦社区标签。
 * 不再挂任何常驻入口（胶囊、头像徽章、面板顶部圆钮均已去掉）。
 */
(function () {
  'use strict';
  if (window.__ccYearReportLoaded) return;
  window.__ccYearReportLoaded = true;

  var BADGE_KEY = 'cc_yr_badge';

  function active() {
    try {
      if (localStorage.getItem('cc_yr_force') === '1') return true;
      if (/[?&]yr=1/.test(location.search)) return true;
    } catch (e) {}
    var n = new Date();
    if (n.getMonth() === 11 && n.getDate() === 31) return true;
    if (n.getMonth() === 0 && n.getDate() <= 7) return true;
    return false;
  }

  function arc(cx, cy, r, a0, a1) {
    function p(deg) { var a = (deg - 90) * Math.PI / 180; return [cx + r * Math.cos(a), cy + r * Math.sin(a)]; }
    var s = p(a0), e = p(a1);
    return 'M' + s[0].toFixed(2) + ' ' + s[1].toFixed(2) + ' A' + r + ' ' + r + ' 0 0 1 ' + e[0].toFixed(2) + ' ' + e[1].toFixed(2);
  }
  function ringSVG(cls) {
    var ns = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 200 200');
    svg.setAttribute('class', cls);
    svg.setAttribute('aria-hidden', 'true');
    for (var i = 0; i < 12; i++) {
      var p = document.createElementNS(ns, 'path');
      p.setAttribute('d', arc(100, 100, 88, i * 30 + 5, (i + 1) * 30 - 5));
      svg.appendChild(p);
    }
    return svg;
  }

  /* ---------- 按钮装饰（只保留金色光圈环） ---------- */
  function decorate() {
    var tg = document.getElementById('cm-chat-toggle');
    if (!tg) return;
    if (!tg.querySelector('.cc-yr-ring')) {
      tg.classList.add('cc-yr-lens');
      tg.appendChild(ringSVG('cc-yr-ring'));
    }
    applyOwned(tg);
  }

  /* ---------- 领取态 ---------- */
  function readBadge(cb) {
    try {
      chrome.storage.local.get(BADGE_KEY, function (o) {
        var b = o && o[BADGE_KEY];
        cb(b && b.expiresAt && b.expiresAt > Date.now() ? b : null);
      });
    } catch (e) { cb(null); }
  }
  function applyOwned(tg) {
    readBadge(function (b) {
      var t = tg || document.getElementById('cm-chat-toggle');
      if (t) {
        t.classList.toggle('cc-yr-owned', !!b);
        t.title = b ? ('已收下 2026 拾光 · ' + (b.title || '年度称号') + '（点击开关聊天面板）') : 'CodeChat 聊天（点击开关面板 · 按住拖动可移动位置）';
      }
    });
  }

  /* ---------- 与报告页通信 ---------- */
  window.addEventListener('message', function (e) {
    if (!e || e.origin !== location.origin || !e.data) return;
    if (e.data.type === 'CODECHAT_YR_CLAIMED') {
      var p = e.data.payload || {};
      try {
        chrome.storage.local.set({ cc_yr_badge: { title: p.title || '', expiresAt: p.expiresAt || (Date.now() + 8 * 864e5) } });
      } catch (err) {}
      applyOwned();
      var tg = document.getElementById('cm-chat-toggle');
      if (tg) { tg.classList.add('cc-yr-jump'); setTimeout(function () { tg.classList.remove('cc-yr-jump'); }, 600); }
    }
    if (e.data.type === 'CODECHAT_YR_FOCUS_CHAT') {
      try {
        chrome.runtime.sendMessage({ type: 'yr_focus_chat' }, function () {
          try { window.postMessage({ type: 'CODECHAT_YR_FOCUS_ACK' }, location.origin); } catch (e2) {}
        });
      } catch (err) {}
    }
  });

  /* ---------- 生命周期 ---------- */
  function teardown() {
    var tg = document.getElementById('cm-chat-toggle');
    if (tg) {
      tg.classList.remove('cc-yr-lens', 'cc-yr-owned', 'cc-yr-jump');
      var r = tg.querySelector('.cc-yr-ring'); if (r) r.remove();
    }
  }
  function tick() {
    if (!active()) { teardown(); return; }
    decorate();
  }
  tick();
  var mo = new MutationObserver(function () {
    if (!active()) return;
    if (!document.querySelector('#cm-chat-toggle .cc-yr-ring')) decorate();
  });
  mo.observe(document.documentElement, { childList: true, subtree: true });
  setInterval(tick, 5000);
})();
