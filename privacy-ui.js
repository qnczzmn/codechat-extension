(function () {
    'use strict';
    var network = document.getElementById('cc-network-enabled');
    var site = document.getElementById('cc-site-access');
    var status = document.getElementById('cc-privacy-status');
    if (!network || !site) return;
    function render(value) {
        network.checked = !!value.enabled;
        site.checked = !!value.siteAccess;
        site.disabled = !value.enabled;
        status.textContent = value.enabled ? '已开启聊天联网；可刷新页面恢复聊天。' : '离线：不连接聊天服务器。';
    }
    function save() {
        network.disabled = site.disabled = true;
        chrome.runtime.sendMessage({ type: 'cc_privacy_set', enabled: network.checked, siteAccess: site.checked }, function(value) {
            network.disabled = false;
            if (chrome.runtime.lastError || !value || !value.ok) {
                render({}); status.textContent = (value && value.msg) || '设置失败，请重试'; return;
            }
            render(value);
        });
    }
    network.addEventListener('change', save);
    site.addEventListener('change', save);
    CCPrivacy.subscribe(function() { render(CCPrivacy.state()); });
    render(CCPrivacy.state());
})();
