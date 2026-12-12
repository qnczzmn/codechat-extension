/* ══════════════════════════════════════════════════════════════════════════
   CodeChat 首次安装引导页 · welcome.js
   ★ 2026-11-06 重写：装配台 / 卡扣（22:27 按用户实拍再改）

   分层：
     页面  ──postMessage──▶ codechat-site.js 桥 ──runtime──▶ background
     个人主页：不在这里做表单，直接跳真实编辑页 /profile/edit
   原则：
     零依赖、零构建；所有回执按 reqId 校验，过期包直接丢；
     没有扩展 / 旧扩展 / 断网都不转圈，明确给出下一步；
     站点图标用真实 favicon，CodeChat 用扩展真实 icon128.png；
     只改真实状态，不放假进度；reduce-motion 下保留全部信息。
   ══════════════════════════════════════════════════════════════════════════ */
(function () {
    /* 2026-12-04：引导页改为扩展本地后，需要自己定义服务端地址（原来靠页面同源） */
    var CC_SERVER = 'https://codechat.codemao.64mowan.top';

    'use strict';

    var $ = function (id) { return document.getElementById(id); };
    var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };
    var REDUCED = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

    var S = {
        extReady: false,
        seq: 0,
        activeScanId: '',
        scanRunning: false,
        rescanAt: 0,
        theme: 'dark-green',
        color: '#0d5a36',
        bg: '',
        opacity: 70,
        brightness: 100,
        ccUid: '',
        me: null,
        /* ★ 2026-12-12：页面初始停在「授权确认」面板，
           但这里原来写 'identity'，会让 switchTask 误判当前已在别处。 */
        active: 'consent',
        tasks: { identity: 'idle', appearance: 'idle', profile: 'idle' }
    };

    var STAGE_COPY = {
        /* ★★ 2026-12-12：原来只有 identity / appearance / profile 三项，
           缺 consent 和 security。而 switchTask() 第一行就是
           `if (!STAGE_COPY[name] || name === S.active) return;`
           ⇒ 授权通过后要切到「安全设置」时直接静默 return，
              面板不切、标题不换、侧栏不高亮，整个流程看起来就是断的。
           同时 S.active 初值写的是 'identity'，可页面实际停在第 1 步授权。 */
        consent: ['开始使用前，请先确认', 'CodeChat 需要你明确同意以下三项，才会启用任何功能。'],
        security: ['给账号加一道锁', '设置一个 8 位密码。改密码、删作品这类操作会先验证，别人拿到你的登录状态也动不了。'],
        identity: ['两个身份，一个你', '把编程猫社区和 PICKCAT 装进同一个 CodeChat，两边的好友和作品就都在一处了。'],
        appearance: ['把面板调成你的样子', '配色和背景图会写进扩展，已经打开的社区页面板立刻跟着变。'],
        profile: ['让别人认出你', '个人主页在真实编辑页里改，这一页只负责把你带过去。']
    };

    /* ── 埋点：失败绝不影响功能 ── */
    function track(ev, dim) {
        try {
            var body = JSON.stringify({ event: ev, dim: dim || {} });
            if (navigator.sendBeacon && !_isExtHosted()) {
                navigator.sendBeacon('/api/cc/onboard/event', new Blob([body], { type: 'application/json' }));
                return;
            }
            fetch(CC_SERVER + '/api/cc/onboard/event', {
                method: 'POST', credentials: 'include', keepalive: true,
                headers: { 'Content-Type': 'application/json' }, body: body
            }).catch(function () {});
        } catch (e) {}
    }

    /* 本页是否运行在扩展包内（决定 ask 是否直连 background） */
    function _isExtHosted() {
        try {
            var pr = String(location.protocol);
            return (pr === 'chrome-extension:' || pr === 'moz-extension:' ||
                    pr === 'ms-browser-extension:' || pr === 'safari-web-extension:');
        } catch (e) { return false; }
    }

    /* 页面消息类型 → background 消息（严格对照 codechat-site.js 的中转实现，字段逐一对应） */
    function _toBgMessage(sendType, payload) {
        var p = payload || {};
        if (sendType === 'CODECHAT_ONBOARD_SCAN')
            return { type: 'onboard_scan_identities', force: !!p.force };
        if (sendType === 'CODECHAT_ONBOARD_GET_SETTINGS')
            return { type: 'onboard_get_settings' };
        if (sendType === 'CODECHAT_ONBOARD_THEME_SET')
            return { type: 'onboard_set_theme', theme: String(p.theme || '') };
        if (sendType === 'CODECHAT_ONBOARD_BG_SET')
            return { type: 'onboard_set_bg', dataUrl: String(p.dataUrl || ''),
                     opacity: p.opacity, brightness: p.brightness };
        if (sendType === 'CODECHAT_ONBOARD_KEEP_ALIVE_SET')
            return { type: 'onboard_set_keep_alive', keepAlive: p.keepAlive !== false };
        return null;
    }

    /* ── 通用小工具 ── */
    function post(type, payload) {
        var o = { type: type };
        if (payload) { Object.keys(payload).forEach(function (k) { o[k] = payload[k]; }); }
        window.postMessage(o, '*');
    }
    function reqId() { return 'ob-' + (++S.seq) + '-' + Date.now(); }
    /* dataURL 不能按 500 字符截断，否则背景图变成半张坏图 */
    function safeDataUrl(u) { return String(u || '').replace(/["'\\\r\n]/g, ''); }
    function setText(el, tx) { if (el) el.textContent = tx; }
    function tail(uid) { var s = String(uid || ''); return s ? s.slice(-4) : ''; }
    function homeLink() {
        if (S.ccUid) $('ob-profile-home').href = '/user/' + encodeURIComponent(S.ccUid);
    }
    /* 一次性请求：发 postMessage，等同名 _RESULT，带 reqId 与超时 */
    function ask(sendType, resultType, payload, timeout, cb) {
        var id = reqId(), done = false, timer = null;
        function finish(r) {
            if (done) return; done = true;
            window.removeEventListener('message', onMsg);
            clearTimeout(timer);
            cb(r || {});
        }
        function onMsg(e) {
            if (!e.data || e.data.type !== resultType) return;
            if (e.data.reqId && e.data.reqId !== id) return;
            finish(e.data.result || {});
        }
        window.addEventListener('message', onMsg);
        timer = setTimeout(function () { finish({ ok: false, reason: 'timeout', msg: '扩展没有回应' }); }, timeout || 6000);
        var p = payload || {}; p.reqId = id;

        /* ★ 扩展页：chrome.runtime 直接可用，无需 content script 中转 */
        if (_isExtHosted()) {
            try {
                var bgMsg = _toBgMessage(sendType, payload);
                if (!bgMsg) { finish({ ok: false, reason: 'bad_type', msg: '未知请求：' + sendType }); return; }
                bgMsg.reqId = id;
                chrome.runtime.sendMessage(bgMsg, function (resp) {
                    var err = '';
                    try { err = chrome.runtime.lastError ? (chrome.runtime.lastError.message || 'ext-error') : ''; } catch (eL) {}
                    if (err) { finish({ ok: false, reason: 'ext-error', msg: err }); return; }
                    finish(resp || { ok: false });
                });
                return;
            } catch (eR) {
                finish({ ok: false, reason: 'ext-error', msg: String((eR && eR.message) || eR) });
                return;
            }
        }

        post(sendType, p);
    }

    /* ── 任务状态与卡扣 ── */
    function markTask(name, state, text) {
        S.tasks[name] = state;
        var btn = document.querySelector('.ob-task[data-task="' + name + '"]');
        if (btn) btn.classList.toggle('is-done', state === 'done');
        var st = $('ob-task-state-' + name);
        if (st) setText(st, text);
        $$('.ob-clasp').forEach(function (c) {
            c.classList.toggle('is-on', S.tasks[c.getAttribute('data-clasp')] === 'done');
        });
        /* 底部三枚扣环对应 identity / appearance / profile，
           与 index.html 里 .ob-clasp 的 data-clasp 一一对照 */
        var order = ['identity', 'appearance', 'profile'];
        var n = order.filter(function (k) { return S.tasks[k] === 'done'; }).length;
        setText($('ob-clasps-tx'), n === 0 ? '还没扣上任何一枚' : (n === 3 ? '三枚都扣上了' : '扣上了 ' + n + ' 枚'));
    }

    /* ── 舞台切换：共享元素 + clip-path 揭开（不是整块淡入） ── */
    function switchTask(name) {
        if (!STAGE_COPY[name] || name === S.active) return;
        var title = $('ob-stage-title');
        var first = title.getBoundingClientRect();
        S.active = name;
        setText(title, STAGE_COPY[name][0]);
        setText($('ob-stage-sub'), STAGE_COPY[name][1]);
        $$('.ob-task').forEach(function (b) {
            var on = b.getAttribute('data-task') === name;
            b.classList.toggle('is-active', on);
            if (on) b.setAttribute('aria-current', 'step'); else b.removeAttribute('aria-current');
        });
        $$('.ob-panel').forEach(function (p) {
            var on = p.getAttribute('data-panel') === name;
            p.hidden = !on;
            p.classList.remove('is-entering');
            if (on && !REDUCED) { void p.offsetWidth; p.classList.add('is-entering'); }
        });
        var last = title.getBoundingClientRect();
        if (!REDUCED && title.animate && first.top !== last.top) {
            title.animate([
                { transform: 'translateY(' + (first.top - last.top) + 'px)', opacity: .35 },
                { transform: 'none', opacity: 1 }
            ], { duration: 420, easing: 'cubic-bezier(.16,1,.3,1)' });
        }
        title.setAttribute('tabindex', '-1');
        try { title.focus({ preventScroll: true }); } catch (e) {}
        track('task_switch', { task: name });
    }

    /* ── 扩展探活：只认 PONG ── */
    function probeExt(cb) {
        var done = false, n = 0, iv = null, to = null;
        function fin(v) {
            if (done) return; done = true;
            window.removeEventListener('message', onPong);
            clearInterval(iv); clearTimeout(to);
            cb(v);
        }
        function onPong(e) { if (e.data && e.data.type === 'CODECHAT_EXT_PONG') fin(true); }
        window.addEventListener('message', onPong);
        iv = setInterval(function () { n++; post('CODECHAT_EXT_PING'); if (n >= 16) fin(false); }, 150);
        to = setTimeout(function () { fin(false); }, 2600);
        post('CODECHAT_EXT_PING');
    }
    function showFallback() {
        S.extReady = false;
        var chip = $('ob-ext-chip');
        chip.textContent = '没检测到扩展'; chip.className = 'ob-chip is-bad';
        $('ob-fallback').hidden = false;
        $('ob-main').setAttribute('aria-hidden', 'true');
        $('ob-main').setAttribute('inert', '');
        $('ob-foot').setAttribute('aria-hidden', 'true');
        $('ob-foot').setAttribute('inert', '');
    }
    function extReady() {
        S.extReady = true;
        var chip = $('ob-ext-chip');
        chip.textContent = '扩展已就位'; chip.className = 'ob-chip is-ok';
        $('ob-fallback').hidden = true;
        $('ob-main').removeAttribute('aria-hidden'); $('ob-main').removeAttribute('inert');
        $('ob-foot').removeAttribute('aria-hidden'); $('ob-foot').removeAttribute('inert');
    }

    /* 新协议探针：老扩展（或扩展重载后没刷新页面）不会转发这条消息。
       3 秒没回执就直接给「重载扩展」指引，页面照常展示，不让用户等 10 秒转圈。 */
    function checkProtocol(cb) {
        ask('CODECHAT_ONBOARD_GET_SETTINGS', 'CODECHAT_ONBOARD_GET_SETTINGS_RESULT', {}, 3200, function (r) {
            cb(!!(r && r.ok));
        });
    }

    /* ── 身份扫描 ── */
    function setBlock(side, loggedIn, name, stateTx) {
        $('ob-block-' + side).setAttribute('data-state', loggedIn ? 'live' : 'missing');
        setText($('ob-name-' + side), name || (loggedIn ? '已登录' : '未登录'));
        setText($('ob-state-' + side), stateTx || (loggedIn ? '登录态有效' : '没有检测到登录'));
    }
    function setPhase(tx) { setText($('ob-phase'), tx || ''); }
    function setResult(tx, tone) {
        var el = $('ob-result');
        el.textContent = tx;
        el.className = 'ob-result' + (tone ? ' is-' + tone : '');
    }
    function splashFrom(x, y, color) {
        var stage = $('ob-stage');
        stage.style.setProperty('--ob-sx', x + 'px');
        stage.style.setProperty('--ob-sy', y + 'px');
        stage.style.setProperty('--ob-splash', color);
        stage.classList.remove('is-splash');
        void stage.offsetWidth;
        stage.classList.add('is-splash');
        setTimeout(function () { stage.classList.remove('is-splash'); }, 700);
    }
    function pulse(cls, ms) {
        var a = $('ob-assembly');
        a.classList.remove('is-match', 'is-recoil', 'is-scanning');
        void a.offsetWidth;
        a.classList.add(cls);
        setTimeout(function () { a.classList.remove(cls); }, ms);
    }

    function startScan(force) {
        if (!S.extReady) { showFallback(); return; }
        if (S.scanRunning) return;
        if (force && Date.now() < S.rescanAt) {
            setResult('刚检测过，等三秒再试一次。', 'warn');
            return;
        }
        S.rescanAt = Date.now() + 3000;
        S.scanRunning = true;
        S.activeScanId = reqId();

        function clean() {
            S.scanRunning = false;
            $('ob-assembly').classList.remove('is-scanning');
            $('ob-slot').removeAttribute('data-state');
        }
        function finish(r) {
            clean();
            renderScan(r || {});
        }

        $('ob-scan').disabled = true;
        $('ob-rescan').disabled = true;
        $('ob-assembly').classList.add('is-scanning');
        $('ob-slot').setAttribute('data-state', 'open');
        setPhase('正在让扩展打开两个社区');
        setResult('正在检查两边的登录状态', '');

        /* ★★ 2026-12-12：这里原来手写 postMessage 等回话，完全绕过了 ask()。
           改造前引导页在云端（https://codechat.codemao.64mowan.top/welcome/），
           页面上有 content script 注入的 codechat-site.js 桥负责中转；
           现在引导页搬到扩展包内（chrome-extension://…/welcome/index.html），
           桥根本不在页面上 —— postMessage 发出去没有任何人接，
           只能干等 10 秒超时，用户看到的就是「检测登录根本不行」。
           统一走 ask()：它内部已判断 _isExtHosted()，扩展页直接
           chrome.runtime.sendMessage 找 background，不再依赖桥。 */
        ask('CODECHAT_ONBOARD_SCAN', 'CODECHAT_ONBOARD_SCAN_RESULT',
            { force: !!force }, 12000, function (r) {
                /* background 超时/异常统一归一到 renderScan 认识的错误形状 */
                if (!r || r.ok === false) {
                    renderScan({
                        ok: false,
                        phase: 'error',
                        reason: (r && r.reason) || 'ext-error',
                        msg: (r && r.msg) || '没收到扩展回话：网络正常的话，多半是扩展还没重载，请在扩展页面重载 CodeChat 后刷新本页',
                        shequ: (r && r.shequ) || { loggedIn: false },
                        pickcat: (r && r.pickcat) || { loggedIn: false },
                        matched: false
                    });
                    return;
                }
                renderScan(r);
            });
        track('scan_start', { force: !!force });
    }

    function renderScan(r) {
        $('ob-scan').disabled = false;
        $('ob-rescan').disabled = false;
        setPhase('');
        var sq = r.shequ || {}, pc = r.pickcat || {};
        var err = (r.ok === false) || r.phase === 'error';

        if (err) {
            var reason = r.reason || 'unknown';
            var msg = r.msg || '这次没检测成功';
            if (reason === 'ext-error' || reason === 'ext-outdated' || reason === 'timeout') {
                msg = (reason === 'timeout') ? msg : '扩展没有回话，请在扩展页面重载 CodeChat，然后刷新本页重试。';
            } else if (reason === 'rate_limited') {
                msg = '检测太频繁了，等一会儿再点重新检测。';
            } else if (reason === 'network' || reason === 'assert-failed') {
                msg = '服务器这次没接受登录凭证：' + msg;
            }
            setResult(msg, 'warn');
            setBlock('sq', sq.loggedIn, sq.nickname, '上次结果保留');
            setBlock('pc', pc.loggedIn, pc.nickname, '上次结果保留');
            $('ob-block-sq').setAttribute('data-state', 'error');
            $('ob-block-pc').setAttribute('data-state', 'error');
            $('ob-slot').setAttribute('data-state', 'error');
            setText($('ob-slot-cap'), '没扣上');
            setText($('ob-slot-uid'), '');
            $('ob-rescan').hidden = false;
            $('ob-scan').hidden = true;
            $('ob-login-sq').hidden = !sq.loggedIn;
            $('ob-login-pc').hidden = !pc.loggedIn;
            pulse('is-recoil', 360);
            markTask('identity', 'idle', '检测失败，可重试');
            track('scan_error', { reason: reason });
            return;
        }

        setBlock('sq', sq.loggedIn, sq.nickname);
        setBlock('pc', pc.loggedIn, pc.nickname);
        $('ob-login-sq').hidden = !!sq.loggedIn;
        $('ob-login-pc').hidden = !!pc.loggedIn;
        $('ob-rescan').hidden = false;
        $('ob-scan').hidden = true;

        if (r.ccUid) S.ccUid = String(r.ccUid);
        homeLink();

        if (r.matched) {
            setResult('两边都登录了，已合成同一个 CodeChat 身份。编程猫已登录，PICKCAT 已登录。', 'ok');
            $('ob-slot').setAttribute('data-state', 'matched');
            setText($('ob-slot-cap'), '已匹配');
            setText($('ob-slot-uid'), tail(S.ccUid));
            pulse('is-match', 950);
            markTask('identity', 'done', '双身份已匹配');
        } else if (sq.loggedIn || pc.loggedIn) {
            $('ob-slot').setAttribute('data-state', 'partial');
            setText($('ob-slot-uid'), tail(S.ccUid));
            pulse('is-recoil', 360);
            if (r.reason === 'not-merged') {
                setResult('两个社区都登录了，但还没合成同一个身份（凭证可能过期了）。点重新检测再试一次。', 'warn');
                setText($('ob-slot-cap'), '没合成');
                markTask('identity', 'idle', '两边都登录，未合成');
            } else {
                var missing = pc.loggedIn ? '编程猫社区' : 'PICKCAT';
                setResult('已匹配一半：' + (sq.loggedIn ? '编程猫已登录' : 'PICKCAT 已登录') + '，' + missing + ' 还没登录。', 'warn');
                setText($('ob-slot-cap'), '还差一边');
                markTask('identity', 'idle', '还差一个社区');
            }
        } else {
            setResult('两个社区都还没登录。先各登录一次，再点重新检测。', 'warn');
            $('ob-slot').setAttribute('data-state', 'error');
            setText($('ob-slot-cap'), '空卡槽');
            setText($('ob-slot-uid'), '');
            markTask('identity', 'idle', '两个都没登录');
        }
        track('scan_result', { phase: r.phase || '', matched: !!r.matched });
    }

    /* ── 主题与背景图 ── */
    function onDynColor(hex) {
        var h = String(hex || '').replace('#', '');
        if (h.length !== 6) return '#ffffff';
        var r = parseInt(h.slice(0, 2), 16), g = parseInt(h.slice(2, 4), 16), b = parseInt(h.slice(4, 6), 16);
        return (r * .299 + g * .587 + b * .114) > 150 ? '#0b1215' : '#ffffff';
    }
    function applyThemePreview(color) {
        document.documentElement.style.setProperty('--ob-accent-dyn', color);
        document.documentElement.style.setProperty('--ob-on-dyn', onDynColor(color));
    }
    function loadSettings() {
        ask('CODECHAT_ONBOARD_GET_SETTINGS', 'CODECHAT_ONBOARD_GET_SETTINGS_RESULT', {}, 5000, function (r) {
            if (!r || !r.ok) return;
            S.theme = r.theme || 'dark-green';
            S.bg = r.dataUrl || '';
            S.opacity = Number(r.opacity) || 70;
            S.brightness = Number(r.brightness) || 100;
            var sw = document.querySelector('.ob-swatch[data-theme="' + S.theme + '"]');
            if (sw) { S.color = sw.getAttribute('data-color') || '#0d5a36'; applyThemePreview(S.color); }
            $$('.ob-swatch').forEach(function (b) { b.setAttribute('aria-checked', b.getAttribute('data-theme') === S.theme ? 'true' : 'false'); });
            $('ob-bg-opacity').value = S.opacity;
            $('ob-bg-brightness').value = S.brightness;
            setText($('ob-opacity-val'), S.opacity);
            setText($('ob-brightness-val'), S.brightness);
            if (S.bg) {
                applyBgPreview(S.bg, S.opacity, S.brightness);
                markTask('appearance', 'done', '已设置');
            }
        });
    }
    function shadeOf(o, b) {
        var a = (1 - o / 100) + (1 - b / 100) * 0.4;
        return Math.max(0, Math.min(.96, a)).toFixed(2);
    }
    function applyBgPreview(url, o, b) {
        var chat = $('ob-mini');
        if (!url) {
            chat.style.backgroundImage = '';
            $('ob-bg-preview').classList.add('is-empty');
            $('ob-bg-preview').style.backgroundImage = '';
            return;
        }
        var a = shadeOf(o, b);
        chat.style.backgroundImage = 'linear-gradient(rgba(13,17,26,' + a + '),rgba(13,17,26,' + a + ')),url("' + safeDataUrl(url) + '")';
        var prev = $('ob-bg-preview');
        prev.classList.remove('is-empty');
        prev.style.backgroundImage = 'url("' + safeDataUrl(url) + '")';
    }
    function setTheme(theme, color, ev) {
        ask('CODECHAT_ONBOARD_THEME_SET', 'CODECHAT_ONBOARD_THEME_RESULT', { theme: theme }, 5000, function (r) {
            if (!r || !r.ok) { setText($('ob-bg-msg'), '配色没写进去：' + ((r && r.msg) || '扩展没有回应')); return; }
            S.theme = theme; S.color = color;
            $$('.ob-swatch').forEach(function (b) { b.setAttribute('aria-checked', b.getAttribute('data-theme') === theme ? 'true' : 'false'); });
            applyThemePreview(color);
            var st = $('ob-stage').getBoundingClientRect();
            var x = ev && ev.clientX ? (ev.clientX - st.left) : st.width / 2;
            var y = ev && ev.clientY ? (ev.clientY - st.top) : st.height / 2;
            if (!REDUCED) splashFrom(x, y, color);
            markTask('appearance', 'done', '已设置');
            setText($('ob-bg-msg'), '配色已生效，社区页面板会立刻跟着变。');
            $('ob-bg-msg').className = 'ob-hint is-ok';
            track('theme_set', { theme: theme });
        });
    }
    function sendBg(dataUrl) {
        ask('CODECHAT_ONBOARD_BG_SET', 'CODECHAT_ONBOARD_BG_RESULT', {
            dataUrl: dataUrl, opacity: S.opacity, brightness: S.brightness
        }, 7000, function (r) {
            if (!r || !r.ok) {
                setText($('ob-bg-msg'), '图片没写进去：' + ((r && r.msg) || '扩展没有回应'));
                $('ob-bg-msg').className = 'ob-hint is-warn';
                return;
            }
            S.bg = dataUrl;
            applyBgPreview(S.bg, S.opacity, S.brightness);
            markTask('appearance', 'done', '已设置');
            setText($('ob-bg-msg'), dataUrl ? '背景图已生效。' : '背景图已清除。');
            $('ob-bg-msg').className = 'ob-hint is-ok';
            track('bg_set', { cleared: !dataUrl });
        });
    }
    function compressImage(file, cb, onErr) {
        var reader = new FileReader();
        reader.onerror = function () { onErr('读不到这张图片'); };
        reader.onload = function (ev) {
            var img = new Image();
            img.onerror = function () { onErr('这张图片格式不支持'); };
            img.onload = function () {
                var sc = Math.min(1, 900 / img.width, 600 / img.height);
                var cv = document.createElement('canvas');
                cv.width = Math.max(1, Math.round(img.width * sc));
                cv.height = Math.max(1, Math.round(img.height * sc));
                cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
                cb(cv.toDataURL('image/jpeg', .82));
            };
            img.src = ev.target.result;
        };
        reader.readAsDataURL(file);
    }

    /* ── 个人主页：跳真实编辑页，不在引导页里复制一套表单 ── */
    function openProfile() {
        window.open('/profile/edit', '_blank', 'noopener');
        markTask('profile', 'done', '已打开编辑页');
        setText($('ob-profile-msg'), '编辑页已在新标签页打开，改完保存就行。');
        $('ob-profile-msg').className = 'ob-hint is-ok';
        track('profile_open');
    }

    /* ── 粒子：只画在装配台区域，页面隐藏即停 ── */
    function initParticles() {
        if (REDUCED) return;
        var cv = $('ob-canvas');
        if (!cv || !cv.getContext) return;
        var ctx = cv.getContext('2d');
        if (!ctx) return;
        var pts = [], raf = null, w = 0, h = 0, dpr = 1, lastBox = null;
        function resize() {
            dpr = Math.min(window.devicePixelRatio || 1, 2);
            w = cv.clientWidth; h = cv.clientHeight;
            cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        }
        function seed(box) {
            pts = [];
            for (var i = 0; i < 22; i++) {
                pts.push({
                    x: box.left + Math.random() * box.width,
                    y: box.top + Math.random() * box.height,
                    vx: (Math.random() - .5) * .22, vy: (Math.random() - .5) * .22
                });
            }
        }
        function frame() {
            raf = null;
            ctx.clearRect(0, 0, w, h);
            var el = $('ob-assembly');
            if (!el || el.offsetParent === null) return;
            var r = el.getBoundingClientRect();
            if (!r.width) return;
            /* 小屏会滚动，装配台位置一变就重新撒点，别让粒子留在旧位置 */
            if (!pts.length || !lastBox || Math.abs(lastBox.top - r.top) > 60 || Math.abs(lastBox.height - r.height) > 60) {
                seed(r); lastBox = r;
            }
            var i, j, p;
            for (i = 0; i < pts.length; i++) {
                p = pts[i];
                p.x += p.vx; p.y += p.vy;
                if (p.x < r.left || p.x > r.right) p.vx *= -1;
                if (p.y < r.top || p.y > r.bottom) p.vy *= -1;
                ctx.beginPath(); ctx.arc(p.x, p.y, 1.4, 0, Math.PI * 2);
                ctx.fillStyle = 'rgba(94,234,212,.55)'; ctx.fill();
            }
            ctx.lineWidth = .6;
            for (i = 0; i < pts.length; i++) {
                for (j = i + 1; j < pts.length; j++) {
                    var dx = pts[i].x - pts[j].x, dy = pts[i].y - pts[j].y;
                    var d = Math.sqrt(dx * dx + dy * dy);
                    if (d < 92) {
                        ctx.strokeStyle = 'rgba(94,234,212,' + (.13 * (1 - d / 92)).toFixed(3) + ')';
                        ctx.beginPath(); ctx.moveTo(pts[i].x, pts[i].y); ctx.lineTo(pts[j].x, pts[j].y); ctx.stroke();
                    }
                }
            }
            if (!document.hidden) raf = requestAnimationFrame(frame);
        }
        function start() { if (!raf && !document.hidden) raf = requestAnimationFrame(frame); }
        function stop() { if (raf) { cancelAnimationFrame(raf); raf = null; } }
        resize(); start();
        window.addEventListener('resize', function () { resize(); pts = []; start(); });
        document.addEventListener('visibilitychange', function () { if (document.hidden) stop(); else start(); });
    }

    /* ── 绑定 ── */
    function bind() {
        $$('.ob-task').forEach(function (b) {
            b.addEventListener('click', function () { switchTask(b.getAttribute('data-task')); });
        });

        /* ★★ 2026-12-12：把 switchTask 暴露给 consent-gate.js。
           之前 consent-gate.js 调用的是 window.__ccEnterSecurity，
           但这个函数从来没有被定义过 —— 授权通过后一直走兜底分支：
           面板显示了，可标题栏文案、侧栏高亮、aria-current 全是旧的，
           看起来就像「流程断了」。这里补上真正的实现。 */
        window.__ccEnterSecurity = function () {
            try {
                switchTask('security');
                var sp = $('ob-panel-security');
                if (sp) { sp.hidden = false; }
                /* 授权面板在这一步必须关掉，否则会和安全面板同时显示 */
                var cp = $('ob-panel-consent');
                if (cp) cp.hidden = true;
                /* switchTask 有 name === S.active 的短路，若当前已在 security
                   则不会重设文案，这里兜底再写一次标题。 */
                setText($('ob-stage-title'), STAGE_COPY.security[0]);
                setText($('ob-stage-sub'), STAGE_COPY.security[1]);
            } catch (e) {}
        };
        /* 密码设置完成后由 security-setup.js 调用，把任务标记为已完成 */
        window.__obSecurityDone = function () {
            try {
                markTask('security', 'done', '已设置');
                document.querySelectorAll('.ob-task').forEach(function (b) {
                    var t = b.getAttribute('data-task');
                    if (t && t !== 'consent') b.removeAttribute('aria-disabled');
                });
            } catch (e) {}
        };

        $('ob-scan').addEventListener('click', function () { startScan(false); });
        $('ob-rescan').addEventListener('click', function () { startScan(true); });
        $('ob-fallback-retry').addEventListener('click', function () { location.reload(); });

        window.addEventListener('message', function (e) {
            if (!e.data || e.data.type !== 'CODECHAT_ONBOARD_PROGRESS') return;
            if (!S.scanRunning || e.data.reqId !== S.activeScanId) return;
            setPhase(e.data.detail || '');
        });

        $$('.ob-swatch').forEach(function (b) {
            b.addEventListener('click', function (ev) {
                setTheme(b.getAttribute('data-theme'), b.getAttribute('data-color'), ev);
            });
        });

        $('ob-bg-file').addEventListener('change', function () {
            var f = this.files && this.files[0];
            if (!f) return;
            if (!/^image\/(png|jpeg|webp)$/.test(f.type)) {
                setText($('ob-bg-msg'), '只接受 png、jpg、webp 图片');
                $('ob-bg-msg').className = 'ob-hint is-warn';
                return;
            }
            setText($('ob-bg-msg'), '正在处理图片');
            compressImage(f, function (dataUrl) { sendBg(dataUrl); }, function (msg) {
                setText($('ob-bg-msg'), msg);
                $('ob-bg-msg').className = 'ob-hint is-warn';
            });
            this.value = '';
        });
        $('ob-bg-clear').addEventListener('click', function () { sendBg(''); });

        var sliderTimer = null;
        function sliderChange() {
            S.opacity = Number($('ob-bg-opacity').value) || 70;
            S.brightness = Number($('ob-bg-brightness').value) || 100;
            setText($('ob-opacity-val'), S.opacity);
            setText($('ob-brightness-val'), S.brightness);
            if (!S.bg) return;
            applyBgPreview(S.bg, S.opacity, S.brightness);
            clearTimeout(sliderTimer);
            sliderTimer = setTimeout(function () { sendBg(S.bg); }, 260);
        }
        $('ob-bg-opacity').addEventListener('input', sliderChange);
        $('ob-bg-brightness').addEventListener('input', sliderChange);

        $('ob-profile-open').addEventListener('click', openProfile);
        /* 扩展页里 '/' 指向扩展包根（不存在）→ 必须跳官网 */
        var _homeUrl = _isExtHosted() ? (CC_SERVER + '/') : '/';
        $('ob-finish').addEventListener('click', function () { track('finish'); location.href = _homeUrl; });
        $('ob-later').addEventListener('click', function () { track('later'); location.href = _homeUrl; });
        $('ob-skip-all').addEventListener('click', function () { track('skip'); location.href = _homeUrl; });
    }

    /* ── 启动 ── */
    function boot() {
        bind();
        initParticles();
        markTask('identity', 'idle', '等你开始');
        markTask('appearance', 'idle', '未设置');
        markTask('profile', 'idle', '未打开');
        $('ob-slot').setAttribute('data-state', 'open');
        applyThemePreview(S.color);

        /* ★ 若本页本身运行在 chrome-extension:// 下，扩展必然已安装 ——
           这种情况无法注入 content script 回 PONG，不能据此判定「没装扩展」。
           直接视为就位，否则页面会永远卡在「先让扩展就位」。 */
        /* ★ 2026-12-06：去掉「先让扩展就位」门禁。
           这个页面本身就打包在扩展里，能打开它就说明扩展已安装 ——
           再去 probe content script 只会因为 file:// / 无注入而误判。
           结果就是用户明明装了扩展，却卡在「先让扩展就位」。 */
        probeExt(function () {
            extReady();
            checkProtocol(function (supported) {
                if (!supported) {
                    var chip = $('ob-ext-chip');
                    chip.textContent = '扩展需要重载';
                    chip.className = 'ob-chip is-bad';
                    setResult('页面已经是最新的，但扩展还是旧版：请在扩展页面重载 CodeChat，再刷新本页。重载之后身份匹配、配色和背景图才能真正写入。', 'warn');
                    setPhase('只差重载扩展这一步');
                    $('ob-scan').disabled = true;
                    track('ext_outdated');
                    return;
                }
                loadSettings();
                /* 已有会话先把 ccUid 填上，让「查看我的主页」直接指向真实主页 */
                fetch(CC_SERVER + '/api/cc/me', { credentials: 'include' })
                    .then(function (r) { return r.json().catch(function () { return null; }); })
                    .catch(function () { return null; })
                    .then(function (d) {
                        if (d && d.ccUid) { S.me = d; S.ccUid = String(d.ccUid); homeLink(); }
                    });
                /* 自动开始一次：用户刚装完，不该还要自己找「开始」在哪 */
                setTimeout(function () { startScan(false); }, 420);
            });
        });
        track('open');
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
    else boot();
})();
