/* Loaded only in the service worker, extension pages and ISOLATED content scripts.
 * Never replace the host page's fetch. MAIN-world resource requests are covered
 * by privacy-rules.json until the user grants this browser session access.
 */
(function () {
    'use strict';
    if (globalThis.CCPrivacy) return;
    var worker = typeof document === 'undefined';
    var active = false, siteAccess = false, generation = 0;
    var listeners = [], requests = new Set();
    var KEY = 'cc_privacy_session';
    var ALLOW_RULE = 9100;
    var conditions = {
        requestDomains: ['64mowan.top'],
        domainType: 'thirdParty',
        excludedResourceTypes: ['main_frame']
    };
    var nativeFetch = globalThis.fetch.bind(globalThis);
    function state() { return { enabled: active, siteAccess: siteAccess }; }
    function update(value) {
        var next = !!(value && value.enabled);
        var nextSite = next && !!value.siteAccess;
        var changed = active !== next || siteAccess !== nextSite;
        active = next; siteAccess = nextSite;
        if (!active) { generation++; requests.forEach(function(c) { c.abort(); }); requests.clear(); }
        if (changed) listeners.forEach(function(fn) { try { fn(active); } catch(e) {} });
    }
    function uiSender(sender) {
        return !!sender && sender.id === chrome.runtime.id &&
            [chrome.runtime.getURL('popup.html'), chrome.runtime.getURL('settings.html')].includes(sender.url);
    }
    function origin(sender) { try { return new URL(sender.url).origin; } catch(e) { return ''; } }
    function identity(value) {
        if (!value || typeof value.uuid !== 'string' || !value.uuid) return null;
        function str(key, max) { return typeof value[key] === 'string' ? value[key].slice(0, max) : ''; }
        return { uuid: str('uuid', 128), username: str('username', 128), avatar: str('avatar', 2048),
            level: Number.isFinite(value.level) ? value.level : 0, sourceUserId: str('sourceUserId', 128) };
    }
    function rejectMessage(msg, sender, reply) {
        if (msg && /^cc_privacy_/.test(msg.type || '')) return true; // owned by the listener below
        var err = '';
        if (!msg || typeof msg.type !== 'string' || !sender || sender.id !== chrome.runtime.id) err = '无效的消息来源';
        else if (!uiSender(sender) && !['https://shequ.codemao.cn', 'https://kitten4.codemao.cn', 'https://kn.codemao.cn', 'https://pickcat.dao3.fun', CC_SERVER].includes(origin(sender))) err = '不支持的页面来源';
        else if (!active && !['content_ready', 'cc_ping', 'get_user_info', 'get_ws_status', 'cc_log', 'cc_get_log', 'cc_clear_log', 'open_settings'].includes(msg.type)) err = '聊天联网已关闭，请在扩展弹窗中手动开启';
        else if (origin(sender) === CC_SERVER && (!siteAccess || sender.frameId !== 0) && !['cc_ping', 'content_ready'].includes(msg.type)) err = '请在扩展弹窗中授权官网联动';
        else if (/^GRANT_SITE_/.test(msg.type) && !uiSender(sender) && !(origin(sender) === CC_SERVER && siteAccess && sender.frameId === 0)) err = '网页不能自行授予扩展权限';
        else if (msg.type === 'cc_force_reload' && !uiSender(sender)) err = '仅扩展界面可以重新加载扩展';
        if (!err) return false;
        reply({ success: false, ok: false, code: 'privacy_denied', msg: err });
        return true;
    }
    globalThis.CCPrivacy = { enabled: function() { return active; }, state: state, identity: identity,
        rejectMessage: rejectMessage, subscribe: function(fn) { listeners.push(fn); } };

    // Abort active requests on revocation, including response bodies still being read.
    globalThis.fetch = async function(input, init) {
        if (!active) throw new Error('聊天联网已关闭');
        var epoch = generation;
        var url = new URL(typeof input === 'string' ? input : (input instanceof URL ? input.href : input.url), typeof location !== 'undefined' ? location.href : CC_SERVER);
        if (url.origin === CC_SERVER && /^\/api\/(codemao\/auth\/(session|probe)|cc-search-telemetry)(\/|$)/.test(url.pathname)) throw new Error('已移除的凭据或遥测接口');
        var options = Object.assign({}, init);
        var ctl = new AbortController();
        var previous = options.signal || (input && input.signal);
        var abort = function() { ctl.abort(); };
        if (previous) {
            if (previous.aborted) ctl.abort();
            else previous.addEventListener('abort', abort, { once: true });
        }
        options.signal = ctl.signal;
        requests.add(ctl);
        // Keep controllers until body consumption completes. Most call sites use
        // json/text/arrayBuffer; stream callers retain cancellation until timeout.
        var timer;
        function release() { requests.delete(ctl); clearTimeout(timer); if (previous) previous.removeEventListener('abort', abort); }
        timer = setTimeout(function() { ctl.abort(); release(); }, 60000);
        try {
            var response = await nativeFetch(input, options);
            if (!active || generation !== epoch) throw new Error('联网授权已撤回');
            ['json', 'text', 'arrayBuffer', 'blob', 'formData'].forEach(function(name) {
                var consume = response[name].bind(response);
                response[name] = async function() {
                    try {
                        var value = await consume();
                        if (!active || generation !== epoch) throw new Error('联网授权已撤回');
                        return value;
                    } finally { release(); }
                };
            });
            return response;
        } catch(e) { release(); throw e; }
    };

    if (worker) {
        function rules(enabled) {
            return chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: [ALLOW_RULE],
                addRules: enabled ? [{ id: ALLOW_RULE, priority: 2, action: { type: 'allow' }, condition: conditions }] : [] });
        }
        function broadcast() {
            var message = { type: 'cc_privacy_changed', state: state() };
            chrome.runtime.sendMessage(message).catch(function() {});
            chrome.tabs.query({}).then(function(tabs) {
                tabs.forEach(function(tab) { chrome.tabs.sendMessage(tab.id, message).catch(function() {}); });
            }).catch(function() {});
        }
        var ready = (async function() {
            await chrome.storage.session.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
            // Remove only the credential-injecting rules used by previous versions.
            await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds: [9001, 9002, 9010] });
            var saved = await chrome.storage.session.get(KEY);
            var value = saved[KEY] || { enabled: false, siteAccess: false };
            await rules(value.enabled === true);
            update(value);
        })().catch(function() { update(null); return rules(false).catch(function() {}); });
        var changes = ready;
        chrome.runtime.onMessage.addListener(function(msg, sender, reply) {
            if (!msg || !/^cc_privacy_/.test(msg.type || '')) return;
            if (msg.type === 'cc_privacy_get') {
                if (!sender || sender.id !== chrome.runtime.id) return;
                ready.then(function() { reply(state()); });
                return true;
            }
            if (msg.type !== 'cc_privacy_set') return;
            if (!uiSender(sender)) { reply({ ok: false, msg: '只有扩展界面可以授权联网' }); return; }
            changes = changes.then(async function() {
                var value = { enabled: msg.enabled === true, siteAccess: msg.enabled === true && msg.siteAccess === true };
                // Revoke in-memory operations immediately; acknowledge only after
                // browser-level blocking and trusted storage have also changed.
                if (!value.enabled) update(null);
                try {
                    await rules(value.enabled);
                    await chrome.storage.session.set({ [KEY]: value });
                    update(value); broadcast(); reply(Object.assign({ ok: true }, state()));
                } catch(e) {
                    update(null); await rules(false).catch(function() {}); broadcast();
                    reply({ ok: false, enabled: false, siteAccess: false, msg: e.message });
                }
            });
            return true;
        });
    } else {
        chrome.runtime.onMessage.addListener(function(msg, sender) {
            if (sender && sender.id === chrome.runtime.id && !sender.tab && msg && msg.type === 'cc_privacy_changed') update(msg.state);
        });
        chrome.runtime.sendMessage({ type: 'cc_privacy_get' }, function(value) { if (!chrome.runtime.lastError) update(value); });
    }
})();
