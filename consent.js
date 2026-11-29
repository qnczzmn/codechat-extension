/* 首次使用同意页逻辑
 *
 * 与 background.js 的约定：
 *   同意  → chrome.storage.local.cc_consent = { v:1, at:ts, cookies:true }
 *   不同意 → 不写任何标记，扩展保持「不上传 cookie」状态
 *
 * background.js 侧通过 _ccHasConsent() 读取该标记，
 * 没有标记时不会把编程猫 cookie 发往服务器（首次登录也不会）。
 */
(function () {
    'use strict';

    var KEY = 'cc_consent';
    var VERSION = 1;

    var c1 = document.getElementById('c1');
    var c2 = document.getElementById('c2');
    var c3 = document.getElementById('c3');
    var acceptBtn = document.getElementById('accept');
    var declineBtn = document.getElementById('decline');
    var hint = document.getElementById('hint');

    function sync() {
        var ok = !!(c1 && c1.checked) && !!(c2 && c2.checked) && !!(c3 && c3.checked);
        if (acceptBtn) acceptBtn.disabled = !ok;
        if (hint) {
            if (ok) {
                hint.textContent = '已全部勾选，可以继续';
                hint.style.color = '#0d9488';
            } else {
                var left = [];
                if (!c1.checked) left.push('隐私政策');
                if (!c2.checked) left.push('cookie 上传说明');
                if (!c3.checked) left.push('风险自担');
                hint.textContent = '还需勾选：' + left.join('、');
                hint.style.color = '';
            }
        }
    }

    [c1, c2, c3].forEach(function (c) {
        if (c) c.addEventListener('change', sync);
    });
    sync();

    if (acceptBtn) {
        acceptBtn.addEventListener('click', function () {
            if (acceptBtn.disabled) return;
            var payload = {};
            payload[KEY] = {
                v: VERSION,
                at: Date.now(),
                cookies: true,
                ua: navigator.userAgent.slice(0, 120)
            };
            try {
                chrome.storage.local.set(payload, function () {
                    /* 写入成功后回到官网；如果没有可返回的页面就打开首页 */
                    try {
                        chrome.tabs.getCurrent(function (tab) {
                            if (tab && tab.id) {
                                try { chrome.tabs.remove(tab.id); } catch (e) {}
                            }
                        });
                    } catch (e) {}
                });
            } catch (e) {
                if (hint) {
                    hint.textContent = '保存失败：' + e.message;
                    hint.style.color = '#b45309';
                }
            }
        });
    }

    if (declineBtn) {
        declineBtn.addEventListener('click', function () {
            try {
                chrome.storage.local.remove([KEY]);
            } catch (e) {}
            var url = 'https://codechat.codemao.64mowan.top/privacy.html';
            try { chrome.tabs.create({ url: url + '#uninstall' }); } catch (e) {}
        });
    }
})();
