/* cc-year-report.js —— 2026 年度拾光报告「拾光机」· 扩展侧
 * 注入社区页与官网页。职责：
 *   ① 活动期把 #cm-chat-toggle 装饰成拾光机（12 段光圈环 + 暖金点），不碰它的点击/拖动/角标；
 *   ② 按钮旁挂胶片标签入口，点击后从真实按钮克隆做交接动画，再开官网报告页；
 *   ③ 面板标题栏「拾光」圆钮（同一套交接）；
 *   ④ 领取后：官网按钮外圈点亮、社区昵称旁落一枚小圆章；
 *   ⑤ 报告页「回到聊天室」→ 聚焦社区标签。
 * 与报告页的契约只有 postMessage / 自定义事件，不依赖对方类名。
 */
(function () {
  'use strict';
  if (window.__ccYearReportLoaded) return;
  window.__ccYearReportLoaded = true;

  var SITE = (typeof CC_SERVER !== 'undefined' && CC_SERVER) || 'https://codechat.com.cn';
  var REPORT_URL = SITE + '/report/2026';
  var IS_SITE = /(^|\.)codechat\.com\.cn$/i.test(location.hostname);
  var ON_REPORT = IS_SITE && /^\/report\/2026/.test(location.pathname);
  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var BADGE_KEY = 'cc_yr_badge';
  var HANDOFF_KEY = 'cc_yr_handoff';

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
  var BUBBLE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>';

  /* ---------- 按钮装饰 ---------- */
  var entry = null, followTimer = null, lastRect = '';
  function decorate() {
    var tg = document.getElementById('cm-chat-toggle');
    if (!tg) return;
    if (!tg.querySelector('.cc-yr-ring')) {
      tg.classList.add('cc-yr-lens');
      tg.appendChild(ringSVG('cc-yr-ring'));
      var dot = document.createElement('span');
      dot.className = 'cc-yr-dot';
      tg.appendChild(dot);
    }
    applyOwned(tg);
    if (!ON_REPORT) mountEntry(tg);
  }
  function mountEntry(tg) {
    if (entry && entry.isConnected) { placeEntry(tg); return; }
    entry = document.createElement('div');
    entry.id = 'cc-yr-entry';
    entry.setAttribute('role', 'button');
    entry.setAttribute('tabindex', '0');
    entry.setAttribute('aria-label', '打开 2026 年度拾光报告');
    entry.innerHTML = '<span class="cc-yr-entry-lens">' + BUBBLE + '</span><span>2026 拾光机</span>';
    entry.addEventListener('click', function (e) { e.stopPropagation(); launch(tg); });
    entry.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); launch(tg); }
    });
    document.body.appendChild(entry);
    placeEntry(tg);
    if (!followTimer) {
      followTimer = setInterval(function () {
        var t = document.getElementById('cm-chat-toggle');
        if (!t || !active()) { teardown(); return; }
        placeEntry(t);
      }, 250);
      window.addEventListener('resize', function () { var t = document.getElementById('cm-chat-toggle'); if (t) placeEntry(t); });
      window.addEventListener('scroll', function () { var t = document.getElementById('cm-chat-toggle'); if (t) placeEntry(t); }, { passive: true });
    }
  }
  function placeEntry(tg) {
    if (!entry || !entry.isConnected) return;
    if (tg.classList.contains('cm-hidden') || getComputedStyle(tg).display === 'none') {
      entry.classList.add('cc-yr-hide'); return;
    }
    entry.classList.remove('cc-yr-hide');
    var r = tg.getBoundingClientRect();
    var key = [r.left, r.top, r.width, r.height].join(',');
    if (key === lastRect) return;
    lastRect = key;
    var ew = entry.offsetWidth || 118, eh = entry.offsetHeight || 34;
    var left = r.right + 10;
    if (left + ew > window.innerWidth - 8) left = Math.max(8, r.left - ew - 10);
    var top = Math.min(Math.max(8, r.top + r.height / 2 - eh / 2), window.innerHeight - eh - 8);
    entry.style.left = left + 'px';
    entry.style.top = top + 'px';
  }

  /* ---------- 标题栏圆钮 ---------- */
  function mountHeaderBtn() {
    var actions = document.getElementById('cm-chat-header-actions');
    if (!actions || document.getElementById('cc-yr-header-btn')) return;
    var b = document.createElement('span');
    b.id = 'cc-yr-header-btn';
    b.title = '2026 年度拾光报告';
    b.setAttribute('role', 'button');
    b.setAttribute('tabindex', '0');
    b.setAttribute('aria-label', '打开 2026 年度拾光报告');
    b.innerHTML = '<span class="cc-yr-hlens">' + BUBBLE + '</span>';
    b.addEventListener('click', function (e) { e.stopPropagation(); launch(b); });
    b.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); launch(b); }
    });
    var anchor = document.getElementById('cm-settings-btn');
    if (anchor && anchor.parentNode === actions) actions.insertBefore(b, anchor);
    else actions.appendChild(b);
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
      mountNickBadge(!!b, b && b.title);
    });
  }
  function mountNickBadge(on, title) {
    var old = document.getElementById('cc-yr-badge');
    if (!on) { if (old) old.remove(); return; }
    var label = '2026 拾光章' + (title ? ' · ' + title : '');
    if (old) { old.title = label; old.setAttribute('aria-label', label); return; }
    var me = document.getElementById('cc-me-btn');
    if (!me) return;
    var s = document.createElement('span');
    s.id = 'cc-yr-badge';
    s.title = label;
    s.setAttribute('aria-label', label);
    s.innerHTML = BUBBLE;
    me.appendChild(s);
  }

  /* ---------- 交接动画 ---------- */
  var launching = false;
  function getTicket() {
    return new Promise(function (resolve) {
      var done = false;
      var t = setTimeout(function () { if (!done) { done = true; resolve(''); } }, 1500);
      try {
        chrome.runtime.sendMessage({ type: 'yr_ticket' }, function (resp) {
          if (done) return;
          done = true; clearTimeout(t);
          resolve(resp && resp.success && resp.ticket ? resp.ticket : '');
        });
      } catch (e) { clearTimeout(t); resolve(''); }
    });
  }
  function launch(seed) {
    if (launching || !seed) return;
    launching = true;
    var rect = seed.getBoundingClientRect();
    var cs = getComputedStyle(seed);
    var cx = rect.left + rect.width / 2, cy = rect.top + rect.height / 2;
    var vw = window.innerWidth, vh = window.innerHeight;

    var veil = document.createElement('div');
    veil.id = 'cc-yr-handoff-veil';
    veil.style.cssText = 'position:fixed;inset:0;z-index:2147483646;background:#FAF3E7;' +
      'clip-path:circle(0px at ' + cx + 'px ' + cy + 'px);' +
      'transition:clip-path ' + (reduce ? 160 : 420) + 'ms cubic-bezier(.65,0,.35,1);';
    document.body.appendChild(veil);

    var lens = document.createElement('div');
    lens.id = 'cc-yr-handoff-lens';
    var size = Math.max(rect.width, 40);
    lens.style.cssText = 'position:fixed;z-index:2147483647;pointer-events:none;' +
      'left:' + rect.left + 'px;top:' + rect.top + 'px;width:' + size + 'px;height:' + size + 'px;' +
      'border-radius:50%;display:grid;place-items:center;color:#FAF3E7;' +
      'background:' + (cs.backgroundImage !== 'none' ? cs.backgroundImage : cs.backgroundColor) + ';' +
      'box-shadow:' + cs.boxShadow + ';' +
      'transition:transform ' + (reduce ? 160 : 420) + 'ms cubic-bezier(.65,0,.35,1);';
    lens.innerHTML = '<span style="width:42%;height:42%;display:grid;place-items:center;">' + BUBBLE + '</span>';
    var ring = ringSVG('cc-yr-ring');
    ring.style.cssText = 'position:absolute;inset:-8px;width:calc(100% + 16px);height:calc(100% + 16px);pointer-events:none;';
    lens.appendChild(ring);
    document.body.appendChild(lens);

    var prevVis = seed.style.visibility;
    seed.style.visibility = 'hidden';
    if (entry) entry.classList.add('cc-yr-hide');

    getTicket().then(function (ticket) {
      var url = REPORT_URL + (ticket ? '?ticket=' + encodeURIComponent(ticket) : '');
      requestAnimationFrame(function () {
        veil.style.clipPath = 'circle(' + Math.ceil(Math.hypot(vw, vh)) + 'px at ' + cx + 'px ' + cy + 'px)';
        if (!reduce) {
          var dx = vw / 2 - cx, dy = vh * 0.44 - cy;
          lens.style.transform = 'translate(' + dx + 'px,' + dy + 'px) scale(2.4) rotate(8deg)';
          ring.querySelectorAll('path').forEach(function (p, i) {
            p.style.transition = 'transform 420ms cubic-bezier(.65,0,.35,1) ' + (i * 12) + 'ms, stroke 420ms';
            p.style.transformOrigin = '100px 100px';
            p.style.transform = 'rotate(16deg) scale(1.08)';
            p.style.stroke = '#B5402F';
          });
        }
      });
      var wait = reduce ? 180 : 430;
      setTimeout(function () {
        var payload = {
          rect: { left: rect.left, top: rect.top, width: size, height: size },
          vw: vw, vh: vh, phase: 1, at: Date.now(), ticket: ticket || ''
        };
        try { chrome.storage.session.set({ cc_yr_handoff: payload }); } catch (e) {}
        try { chrome.runtime.sendMessage({ type: 'yr_handoff_set', payload: payload }); } catch (e) {}
        window.open(url, '_blank', 'noopener');
        waitAck(function () {
          veil.remove(); lens.remove();
          seed.style.visibility = prevVis;
          if (entry) entry.classList.remove('cc-yr-hide');
          launching = false;
        });
      }, wait);
    });
  }
  function waitAck(done) {
    var finished = false;
    function fin() { if (finished) return; finished = true; chrome.runtime.onMessage.removeListener(onMsg); done(); }
    function onMsg(msg) { if (msg && msg.type === 'yr_ack') fin(); }
    try { chrome.runtime.onMessage.addListener(onMsg); } catch (e) {}
    setTimeout(fin, 900);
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
    if (followTimer) { clearInterval(followTimer); followTimer = null; }
    if (entry) { entry.remove(); entry = null; }
    var hb = document.getElementById('cc-yr-header-btn'); if (hb) hb.remove();
    var bd = document.getElementById('cc-yr-badge'); if (bd) bd.remove();
    var tg = document.getElementById('cm-chat-toggle');
    if (tg) {
      tg.classList.remove('cc-yr-lens', 'cc-yr-owned', 'cc-yr-jump');
      var r = tg.querySelector('.cc-yr-ring'); if (r) r.remove();
      var d = tg.querySelector('.cc-yr-dot'); if (d) d.remove();
    }
  }
  function tick() {
    if (!active()) { teardown(); return; }
    decorate();
    mountHeaderBtn();
  }
  tick();
  var mo = new MutationObserver(function () {
    if (!active()) return;
    if (!document.querySelector('#cm-chat-toggle .cc-yr-ring')) decorate();
    if (!document.getElementById('cc-yr-header-btn')) mountHeaderBtn();
    if (!document.getElementById('cc-yr-badge')) readBadge(function (b) { mountNickBadge(!!b, b && b.title); });
  });
  mo.observe(document.documentElement, { childList: true, subtree: true });
  setInterval(tick, 5000);
})();