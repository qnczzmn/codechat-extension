/* codechat-handoff.js —— 官网报告页的交接注入层（document_start）
 * 它是"注入脚本平滑变成页面元素"的实现主体：
 *   首帧就在同一屏幕坐标画出聊天按钮那枚镜头 + 宣纸遮罩（页面 CSS 就绪前就有画面，不白闪），
 *   然后 FLIP 到页面锚点 [data-yr="cover-lens"]，重合瞬间淡出让位并派发 yr-handoff-done。
 * 契约：只认 data-yr 锚点与 yr-handoff-done 事件；不依赖页面类名，页面也不查 chrome.*。
 */
(function () {
  'use strict';
  if (!/^\/report\/2026/.test(location.pathname)) return;
  if (window.__ccYrHandoff) return;
  window.__ccYrHandoff = true;

  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var KEY = 'cc_yr_handoff';
  var TTL = 8000;

  function readHandoff() {
    return new Promise(function (resolve) {
      var settled = false;
      function fin(v) { if (!settled) { settled = true; resolve(v || null); } }
      var t = setTimeout(function () { fin(null); }, 900);
      try {
        chrome.storage.session.get(KEY, function (o) {
          var p = o && o[KEY];
          if (p && p.at && Date.now() - p.at < TTL) { clearTimeout(t); fin(p); return; }
          try {
            chrome.runtime.sendMessage({ type: 'yr_handoff_get' }, function (resp) {
              clearTimeout(t);
              fin(resp && resp.payload && Date.now() - resp.payload.at < TTL ? resp.payload : null);
            });
          } catch (e) { clearTimeout(t); fin(null); }
        });
      } catch (e) { clearTimeout(t); fin(null); }
    });
  }

  function arc(cx, cy, r, a0, a1) {
    function p(deg) { var a = (deg - 90) * Math.PI / 180; return [cx + r * Math.cos(a), cy + r * Math.sin(a)]; }
    var s = p(a0), e = p(a1);
    return 'M' + s[0].toFixed(2) + ' ' + s[1].toFixed(2) + ' A' + r + ' ' + r + ' 0 0 1 ' + e[0].toFixed(2) + ' ' + e[1].toFixed(2);
  }

  function paint(p) {
    var root = document.documentElement;
    var sx = window.innerWidth / (p.vw || window.innerWidth);
    var sy = window.innerHeight / (p.vh || window.innerHeight);
    var k = Math.min(sx, sy);
    var size = Math.max(36, (p.rect.width || 56) * k);
    var left = (p.rect.left || 24) * sx;
    var top = (p.rect.top || (window.innerHeight - 80)) * sy;
    var cx = left + size / 2, cy = top + size / 2;

    var veil = document.createElement('div');
    veil.setAttribute('data-ccyr', 'veil');
    veil.style.cssText = 'position:fixed;inset:0;z-index:2147483646;background:#FAF3E7;' +
      'opacity:1;transition:opacity ' + (reduce ? 180 : 400) + 'ms cubic-bezier(.33,1,.68,1);pointer-events:none;';
    root.appendChild(veil);

    var lens = document.createElement('div');
    lens.setAttribute('data-ccyr', 'lens');
    lens.style.cssText = 'position:fixed;z-index:2147483647;pointer-events:none;' +
      'left:' + left + 'px;top:' + top + 'px;width:' + size + 'px;height:' + size + 'px;' +
      'border-radius:50%;display:grid;place-items:center;color:#FAF3E7;' +
      'background:linear-gradient(135deg,#1a1a1a,#0d5a36);' +
      'box-shadow:0 0 0 2px rgba(199,154,82,.9),0 0 0 7px rgba(26,26,26,.92),0 10px 26px rgba(13,90,54,.4);' +
      'transition:transform ' + (reduce ? 180 : 460) + 'ms cubic-bezier(.65,0,.35,1),opacity 200ms ease;';
    lens.innerHTML = '<span style="width:42%;height:42%;display:grid;place-items:center;">' +
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" style="width:100%;height:100%"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg></span>';
    var ns = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 200 200');
    svg.style.cssText = 'position:absolute;inset:-8px;width:calc(100% + 16px);height:calc(100% + 16px);overflow:visible;';
    for (var i = 0; i < 12; i++) {
      var path = document.createElementNS(ns, 'path');
      path.setAttribute('d', arc(100, 100, 88, i * 30 + 5, (i + 1) * 30 - 5));
      path.setAttribute('fill', 'none');
      path.setAttribute('stroke', '#C79A52');
      path.setAttribute('stroke-width', '5');
      path.setAttribute('stroke-linecap', 'round');
      path.style.transformOrigin = '100px 100px';
      svg.appendChild(path);
    }
    lens.appendChild(svg);
    root.appendChild(lens);

    var landed = false;
    function finish() {
      if (landed) return;
      landed = true;
      veil.style.opacity = '0';
      lens.style.opacity = '0';
      setTimeout(function () { veil.remove(); lens.remove(); }, reduce ? 200 : 420);
      try { document.dispatchEvent(new CustomEvent('yr-handoff-done', { bubbles: true })); } catch (e) {}
      try { chrome.runtime.sendMessage({ type: 'yr_ack' }); } catch (e) {}
    }

    var t0 = performance.now();
    (function seek(now) {
      var anchor = document.querySelector('[data-yr="cover-lens"]');
      var r = anchor && anchor.getBoundingClientRect();
      if (r && r.width > 4) {
        var scale = r.width / size;
        var dx = (r.left + r.width / 2) - cx;
        var dy = (r.top + r.height / 2) - cy;
        requestAnimationFrame(function () {
          lens.style.transform = 'translate(' + dx + 'px,' + dy + 'px) scale(' + scale + ')';
          svg.querySelectorAll('path').forEach(function (pp, idx) {
            pp.style.transition = 'transform ' + (reduce ? 180 : 460) + 'ms cubic-bezier(.65,0,.35,1) ' + (idx * 14) + 'ms, stroke 460ms';
            pp.style.transform = 'rotate(0deg) scale(1)';
            pp.setAttribute('stroke', '#C79A52');
          });
        });
        setTimeout(finish, reduce ? 200 : 500);
        return;
      }
      if (now - t0 > 900) { finish(); return; }
      requestAnimationFrame(seek);
    })(t0);

    setTimeout(finish, 1600);
  }

  readHandoff().then(function (p) { if (p) paint(p); });
})();