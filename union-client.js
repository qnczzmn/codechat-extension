/* union-client.js —— Pickcat adds Union L2 握手应答
 *
 * 规范：PCP-1 v1.0 · 5.3 L2 握手
 *
 * 商城在页面加载后 0/300/900/1800/3200ms 各发一次 hello，
 * 本模块应答 present，携带 installToken（未注册时为 'unregistered'）。
 *
 * ★ 安全基线（规范 4.3）：
 *   · 消息处理必须校验 source / type / union / nonce
 *   · 必须用 window.postMessage(payload, location.origin)，不得用通配符 '*'
 *   · 不得在页面上下文中暴露 chrome.* API 对象
 */
(function () {
    'use strict';

    var UNION = 'pickcat-adds-union';
    var PLUGIN_ID = 'fun.dao3.pickcat.codechat';

    /* 规范 5.3：present 消息的固定字段 */
    var STORE_SOURCE = 'pickcat-union-store';
    var CLIENT_SOURCE = 'pickcat-union-client';

    /* 规范 5.3：nonce 是 32 位十六进制随机数，每次不同。
       收到 hello 时原样回传即可 —— 商城负责拒收不匹配的。 */
    function _validNonce(n) {
        return typeof n === 'string' && n.length > 0 && n.length <= 128;
    }

    /* 取安装令牌：只从 chrome.storage.local 读，不做任何远端同步 */
    function _getToken() {
        return new Promise(function (resolve) {
            try {
                if (!chrome || !chrome.storage || !chrome.storage.local) {
                    resolve('unregistered');
                    return;
                }
                chrome.storage.local.get('union.installToken', function (r) {
                    var t = (r && r['union.installToken']) || '';
                    resolve(t || 'unregistered');
                });
            } catch (e) {
                resolve('unregistered');
            }
        });
    }

    window.addEventListener('message', function (ev) {
        /* 规范 5.3 + 4.3：只接受本窗口发来的消息 */
        try {
            if (ev.source !== window) return;
            var d = ev.data;
            if (!d || typeof d !== 'object') return;
            if (d.source !== STORE_SOURCE) return;
            if (d.type !== 'hello') return;
            if (d.union !== UNION) return;
            if (!_validNonce(d.nonce)) return;

            _getToken().then(function (token) {
                var payload = {
                    source: CLIENT_SOURCE,
                    type: 'present',
                    union: UNION,
                    pluginId: PLUGIN_ID,
                    /* 规范 5.3：version 取自 chrome.runtime.getManifest().version */
                    version: chrome.runtime.getManifest().version,
                    installToken: token,
                    /* 规范 5.3：verified 可选 —— 扩展侧自评，最终以 L3 结果为准 */
                    verified: token !== 'unregistered',
                    /* 原样回传 hello 中的 nonce */
                    nonce: d.nonce
                };
                /* 规范 5.3：不得使用通配符 '*' */
                window.postMessage(payload, location.origin);
            }).catch(function () { /* 读令牌失败就不应答 */ });
        } catch (e) { /* 忽略任何异常，绝不影响页面 */ }
    });
})();
