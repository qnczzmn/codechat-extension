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
    var CC_SERVER = 'https://codechat.com.cn';
    /* ★ 2026-12-19 API 规范化：接口统一走 api.codechat.com.cn/v1（welcome 页不加载 config.js，需自行定义） */
    var CC_API = 'https://api.codechat.com.cn/v1';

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

    /* ★ 2026-12-19：步骤顺序（用于「上一步」导航），与侧栏 DOM 顺序一致。 */
    var STAGE_ORDER = ['consent', 'identity', 'security', 'appearance', 'profile'];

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
            fetch(CC_API + '/cc/onboard/event', {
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
        if (sendType === 'CODECHAT_CHALLENGE_LOGIN')
            return { type: 'cc_challenge_login', scope: String(p.scope || 'both'), id: String(p.id || ''),
                     sqId: String(p.sqId || ''), pcId: String(p.pcId || ''), captchaToken: String(p.captchaToken || '') };
        if (sendType === 'CODECHAT_CHALLENGE_TWOFA')
            return { type: 'cc_challenge_twofa', uid: String(p.uid || ''), password: String(p.password || ''),
                     challengeTicket: String(p.challengeTicket || ''), captchaToken: String(p.captchaToken || '') };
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
        /* ★ 2026-12-20：扩展内页面（chrome-extension://）用相对路径 /user/xxx 会指向扩展包内部
           → ERR_FILE_NOT_FOUND。个人主页在官网上，必须用绝对 URL。 */
        if (S.ccUid) $('ob-profile-home').href = CC_SERVER + '/user/' + encodeURIComponent(S.ccUid);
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
            var sendTries = 0;
            function doSend() {
                try {
                    var bgMsg = _toBgMessage(sendType, payload);
                    if (!bgMsg) { finish({ ok: false, reason: 'bad_type', msg: '未知请求：' + sendType }); return; }
                    bgMsg.reqId = id;
                    chrome.runtime.sendMessage(bgMsg, function (resp) {
                        var err = '';
                        try { err = chrome.runtime.lastError ? (chrome.runtime.lastError.message || 'ext-error') : ''; } catch (eL) {}
                        /* ★ 2026-12-20：刷新页面时 MV3 Service Worker 常处于「刚唤醒/正在启动」，
                           前几次 sendMessage 会报 "Extension context invalidated"/"receiving end does not exist"。
                           这类是暂时性错误，静默重试（最多 3 次 × 400ms），
                           用户不用手动刷新页面。业务失败（resp 有内容）不重试。 */
                        if (err && sendTries < 3 && /receiving end|context invalidated|ext-error/i.test(err)) {
                            sendTries++;
                            setTimeout(doSend, 400 * sendTries);
                            return;
                        }
                        if (err) { finish({ ok: false, reason: 'ext-error', msg: err }); return; }
                        finish(resp || { ok: false });
                    });
                } catch (eR) {
                    if (sendTries < 3) { sendTries++; setTimeout(doSend, 400 * sendTries); return; }
                    finish({ ok: false, reason: 'ext-error', msg: String((eR && eR.message) || eR) });
                }
            }
            doSend();
            return;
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
        /* ★ 2026-12-19：「上一步」按钮 —— 随时能返回上一步重新确认。
           consent 是第一步，没有上一步则隐藏。
           ★ 必须先于动画：title.animate 在某些环境会抛错，放在它后面会被吞掉。 */
        var back = $('ob-step-back');
        if (back) {
            var idx = STAGE_ORDER.indexOf(name);
            back.hidden = idx <= 0;
            back.setAttribute('data-prev', idx > 0 ? STAGE_ORDER[idx - 1] : '');
        }
        /* ★ 2026-12-19：进入安全设置步时重新探测会话（登录可能刚在身份匹配步完成） */
        if (name === 'security') {
            try { if (window.__ccProbeSession) window.__ccProbeSession(); } catch (eP) {}
        }
        var last = title.getBoundingClientRect();
        try {
            if (!REDUCED && title.animate && first.top !== last.top) {
                title.animate([
                    { transform: 'translateY(' + (first.top - last.top) + 'px)', opacity: .35 },
                    { transform: 'none', opacity: 1 }
                ], { duration: 420, easing: 'cubic-bezier(.16,1,.3,1)' });
            }
        } catch (eAnim) {}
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
    /* ★ 2026-12-20：协议探测带自动重试。
       刷新页面时 background（MV3 Service Worker）可能刚被唤醒还没就绪，
       第一次 sendMessage 会失败/超时。旧实现直接判「扩展需要重载」并锁死扫描按钮，
       用户只能手动刷新页面 —— 现在静默重试几次，绝大多数情况无需刷新。 */
    function checkProtocol(cb, tries) {
        tries = tries || 0;
        ask('CODECHAT_ONBOARD_GET_SETTINGS', 'CODECHAT_ONBOARD_GET_SETTINGS_RESULT', {}, 3200, function (r) {
            if (r && r.ok) return cb(true);
            if (tries < 3) { setTimeout(function () { checkProtocol(cb, tries + 1); }, 500 * (tries + 1)); return; }
            cb(false);
        });
    }

    /* ── 身份扫描 ── */
    function setBlock(side, loggedIn, name, stateTx) {
        $('ob-block-' + side).setAttribute('data-state', loggedIn ? 'live' : 'missing');
        setText($('ob-name-' + side), name || (loggedIn ? '已登录' : '未登录'));
        setText($('ob-state-' + side), stateTx || (loggedIn ? '登录态有效' : '没有检测到登录'));
    }
    /* ★ 2026-12-20：首次匹配等待时显示趣味加载动画（旋转环 + 呼吸文字 + 动态省略号），
       不再让用户在「正在修改临时签名…」的静止文字前干等。 */
    function setPhase(tx) {
        var el = $('ob-phase');
        if (!el) return;
        if (!tx) { el.className = 'ob-phase'; el.textContent = ''; return; }
        el.className = 'ob-phase is-working';
        el.innerHTML = '<span class="ob-spin" aria-hidden="true"></span><span class="ob-tx"></span><span class="ob-dots" aria-hidden="true"></span>';
        var t = el.querySelector('.ob-tx'); if (t) t.textContent = tx;
    }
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

    /* 2026-12-19 挑战码登录：每次登录都要人机验证 */
    function _captchaForLogin(cb) {
        var cap = window.__cc2faCaptcha, box = $('ob-2fa-cap'), frame = $('ob-2fa-cap-frame');
        if (!cap || typeof cap.mount !== 'function' || !box || !frame) { cb(''); return; }
        try { if (box.parentNode !== document.body) document.body.appendChild(box); } catch (e) {}
        box.hidden = false;
        try {
            cap.mount(frame, function (r) {
                var token = String((r && r.token) || '');
                setTimeout(function () { try { box.hidden = true; } catch (e) {} cb(token); }, 420);
            });
        } catch (e) { try { box.hidden = true; } catch (e2) {} cb(''); }
    }
    /* 挑战码登录：人机验证 → 两端写临时签名 → 服务端裸读校验 → 签发 token
       2FA 账号会返回 needsTwofa，再弹密码框（密码 + 人机验证）完成。 */
    function startScan(force) {
        if (!S.extReady) { showFallback(); return; }
        if (S.scanRunning) return;
        if (force && Date.now() < S.rescanAt) { setResult('刚检测过，等三秒再试一次。', 'warn'); return; }
        S.rescanAt = Date.now() + 3000;
        S.scanRunning = true;
        S.activeScanId = reqId();
        $('ob-scan').disabled = true;
        $('ob-rescan').disabled = true;
        $('ob-assembly').classList.add('is-scanning');
        setPhase('正在进行人机验证');
        setResult('请先完成人机验证', '');
        _captchaForLogin(function (capToken) {
            if (!capToken) {
                S.scanRunning = false;
                $('ob-scan').disabled = false;
                $('ob-rescan').disabled = false;
                $('ob-assembly').classList.remove('is-scanning');
                setPhase('');
                setResult('人机验证没有完成，再点一次开始匹配。', 'warn');
                return;
            }
            setPhase('正在用挑战码验证身份');
            setResult('正在修改临时签名并让服务器验证你的身份', '');
            ask('CODECHAT_CHALLENGE_LOGIN', 'CODECHAT_CHALLENGE_LOGIN_RESULT',
                { scope: 'both', id: '', captchaToken: capToken }, 60000, function (r) {
                    if (r && (r.success || r.verified)) {
                        if (r.needsTwofa) {
                            S.scanRunning = false;
                            $('ob-assembly').classList.remove('is-scanning');
                            setPhase('挑战码已通过，账号设置了 2FA');
                            setResult('挑战码通过，请输入 2FA 密码完成登录', '');
                            _showChallenge2fa(r);
                            return;
                        }
                        S.ccUid = String(r.ccUid || '');
                        homeLink();
                        _finishChallengeLogin(r);
                        return;
                    }
                    S.scanRunning = false;
                    $('ob-scan').disabled = false;
                    $('ob-rescan').disabled = false;
                    $('ob-assembly').classList.remove('is-scanning');
                    setPhase('');
                    var m = (r && r.msg) || '挑战码验证失败';
                    setResult(m + (m.indexOf('未检测到') >= 0 ? '' : '，请确认已登录编程猫 / PICKCAT 后再试。'), 'warn');
                });
        });
    }

    /* 挑战码登录成功后的状态刷新（只读检测，不弹验证、不再走 assert） */
    function _finishChallengeLogin(r) {
        S.scanRunning = false;
        $('ob-scan').disabled = false;
        $('ob-rescan').disabled = false;
        $('ob-assembly').classList.remove('is-scanning');
        setPhase('正在同步身份');
        setResult('挑战码验证通过，登录成功', 'ok');
        S.rescanAt = 0;
        _scanLegacy(false);
    }

    /* 2FA 账号：挑战码通过后输入 8 位 2FA 密码（密码 + 人机验证）完成登录 */
    function _showChallenge2fa(r) {
        var old = document.getElementById('ob-challenge-2fa');
        if (old) { try { old.remove(); } catch (e) {} }
        var box = document.createElement('div');
        box.id = 'ob-challenge-2fa';
        /* ★ 2026-12-19：浅色 Apple 2FA 风格（与 twofa-ui.js 令牌一致）+ 8 位方格输入。
           accessibility.md：正文 #6b7480 on #fff ≈4.8:1、控件 44px、focus-visible、reduced-motion。 */
        var st = document.createElement('style');
        st.textContent =
            '#ob-challenge-2fa{position:fixed;inset:0;z-index:9000;background:rgba(248,249,251,.82);-webkit-backdrop-filter:blur(22px) saturate(180%);backdrop-filter:blur(22px) saturate(180%);display:flex;align-items:center;justify-content:center;padding:16px;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif;}' +
            '#ob-challenge-2fa .c{background:#fff;border-radius:16px;max-width:352px;width:100%;padding:24px 20px;box-shadow:0 1px 2px rgba(0,0,0,.04),0 12px 32px -8px rgba(0,0,0,.14);animation:ob2faRise .24s cubic-bezier(.22,.68,0,1) both;}' +
            '@keyframes ob2faRise{from{opacity:0;transform:translateY(8px) scale(.99)}to{opacity:1;transform:none}}' +
            '@media (prefers-reduced-motion:reduce){#ob-challenge-2fa .c{animation:none}}' +
            '#ob-challenge-2fa .t{font-weight:600;font-size:17px;letter-spacing:-.014em;color:#111418;margin:0 0 7px;line-height:1.35;}' +
            '#ob-challenge-2fa .d{font-size:13px;color:#6b7480;line-height:1.5;margin:0 0 20px;}' +
            '#ob-challenge-2fa .boxes{display:flex;gap:5px;width:100%;}' +
            '#ob-challenge-2fa .bx{flex:1 1 0;min-width:0;height:46px;display:flex;align-items:center;justify-content:center;background:#f5f6f8;border:1.5px solid rgba(0,0,0,.09);border-radius:9px;font-size:17px;font-weight:600;font-family:ui-monospace,SFMono-Regular,Consolas,monospace;color:#111418;transition:border-color .15s,background .15s,box-shadow .15s;}' +
            '#ob-challenge-2fa .bx.cur{border-color:#0071e3;box-shadow:0 0 0 3px rgba(0,113,227,.13);background:#fff;}' +
            '#ob-challenge-2fa .bx.on{background:#fff;}' +
            '#ob-challenge-2fa .real{position:absolute;left:0;top:0;width:100%;height:100%;opacity:0;border:0;color:transparent;-webkit-text-fill-color:transparent;caret-color:transparent;font-size:1px;z-index:2;cursor:text;}' +
            '#ob-challenge-2fa .wrap{position:relative;width:100%;height:46px;}' +
            '#ob-challenge-2fa .e{color:#d93f26;font-size:12.5px;min-height:0;margin:10px 0 0;line-height:1.45;}' +
            '#ob-challenge-2fa .acts{display:flex;gap:8px;justify-content:flex-end;margin-top:6px;}' +
            '#ob-challenge-2fa button{border-radius:11px;font-family:inherit;font-size:14px;font-weight:600;cursor:pointer;min-height:44px;}' +
            '#ob-challenge-2fa .cancel{padding:10px 16px;border:1px solid rgba(0,0,0,.09);background:#f5f6f8;color:#4a525d;}' +
            '#ob-challenge-2fa .ok{padding:10px 16px;border:0;background:#0071e3;color:#fff;}' +
            '#ob-challenge-2fa .ok:hover{background:#0059b3;}' +
            '#ob-challenge-2fa .ok:focus-visible,#ob-challenge-2fa .cancel:focus-visible{outline:3px solid #0071e3;outline-offset:2px;}';
        document.head.appendChild(st);
        box.innerHTML =
            '<div class="c">' +
            '<div class="t">双重验证</div>' +
            '<div class="d">这个账号设置了 2FA 密码。挑战码已通过，请输入 8 位双重验证密码完成登录。</div>' +
            '<div class="wrap"><div class="boxes" id="ob-2fa-boxes"><i class="bx"></i><i class="bx"></i><i class="bx"></i><i class="bx"></i><i class="bx"></i><i class="bx"></i><i class="bx"></i><i class="bx"></i></div>' +
            '<input id="ob-challenge-2fa-pwd" class="real" type="password" maxlength="8" autocomplete="off" inputmode="text" spellcheck="false" aria-label="8 位 2FA 密码"></div>' +
            '<p class="e" id="ob-challenge-2fa-err"></p>' +
            '<div class="acts">' +
            '<button type="button" class="cancel" id="ob-challenge-2fa-cancel">取消</button>' +
            '<button type="button" class="ok" id="ob-challenge-2fa-ok">验证并登录</button>' +
            '</div></div>';
        document.body.appendChild(box);
        /* 8 格绘制：隐藏 input 承载真实值 */
        var _pwdInput = document.getElementById('ob-challenge-2fa-pwd');
        var _cells = box.querySelectorAll('.bx');
        function paint2fa() {
            var v = String(_pwdInput.value || '');
            for (var i = 0; i < _cells.length; i++) {
                var ch = v.charAt(i);
                _cells[i].textContent = ch ? '●' : '';
                _cells[i].className = 'bx' + (ch ? ' on' : '') + (document.activeElement === _pwdInput && i === v.length && v.length < 8 ? ' cur' : '');
            }
        }
        _pwdInput.addEventListener('input', function () { _pwdInput.value = _pwdInput.value.replace(/[^A-Za-z0-9!?]/g, '').slice(0, 8); paint2fa(); });
        _pwdInput.addEventListener('focus', paint2fa);
        _pwdInput.addEventListener('blur', paint2fa);
        document.getElementById('ob-2fa-boxes').addEventListener('click', function () { try { _pwdInput.focus(); } catch (e) {} });
        paint2fa();
        var err = document.getElementById('ob-challenge-2fa-err');
        function close() {
            try { box.remove(); } catch (e) {}
            try { if (st && st.parentNode) st.parentNode.removeChild(st); } catch (eSt) {}
            S.scanRunning = false;
            $('ob-scan').disabled = false;
            $('ob-rescan').disabled = false;
            $('ob-assembly').classList.remove('is-scanning');
            setPhase('');
        }
        document.getElementById('ob-challenge-2fa-cancel').onclick = function () {
            close();
            setResult('已取消 2FA 验证，登录未完成。再点重新检测继续。', 'warn');
        };
        document.getElementById('ob-challenge-2fa-ok').onclick = function () {
            var pwd = String(document.getElementById('ob-challenge-2fa-pwd').value || '');
            if (pwd.length < 8) { err.textContent = '请输入完整的 8 位 2FA 密码'; return; }
            err.textContent = '';
            S.scanRunning = true;
            $('ob-scan').disabled = true;
            $('ob-rescan').disabled = true;
            $('ob-assembly').classList.add('is-scanning');
            setPhase('正在进行人机验证');
            _captchaForLogin(function (capToken) {
                if (!capToken) { setPhase(''); err.textContent = '人机验证未完成，请再点一次「验证并登录」'; S.scanRunning = false; return; }
                setPhase('正在验证 2FA 密码');
                ask('CODECHAT_CHALLENGE_TWOFA', 'CODECHAT_CHALLENGE_TWOFA_RESULT',
                    { uid: r.ccUid, password: pwd, challengeTicket: r.challengeTicket, captchaToken: capToken }, 30000,
                    function (res) {
                        if (res && res.success) {
                            close();
                            S.ccUid = String(res.ccUid || r.ccUid || '');
                            homeLink();
                            _finishChallengeLogin(res);
                        } else {
                            S.scanRunning = false;
                            $('ob-scan').disabled = false;
                            $('ob-rescan').disabled = false;
                            $('ob-assembly').classList.remove('is-scanning');
                            setPhase('');
                            err.textContent = (res && res.msg) || '2FA 验证失败';
                        }
                    });
            });
        };
        try { document.getElementById('ob-challenge-2fa-pwd').focus(); } catch (e) {}
    }

    function _scanLegacy(force) {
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
        /* ★ 2026-12-19：启动时的只读检测走 _scanLegacy，回调直接进 renderScan，之前没清 S.scanRunning
           → 自动检测结束后点「开始匹配 / 重新检测」全被 `if (S.scanRunning) return` 拦死、毫无反应。这里统一复位。 */
        S.scanRunning = false;
        try { $('ob-assembly').classList.remove('is-scanning'); } catch (e0) {}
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

        if (r.reason === 'need_challenge_login') {
            /* 社区已登录但还没有 CodeChat 会话：挑战码只在用户主动点击时触发 */
            setResult((r.msg || '还没完成 CodeChat 登录') + '。点「重新检测」开始人机验证 + 挑战码登录。', 'warn');
            $('ob-slot').setAttribute('data-state', sq.loggedIn && pc.loggedIn ? 'partial' : 'open');
            setText($('ob-slot-cap'), '未登录 CodeChat');
            setText($('ob-slot-uid'), '');
            markTask('identity', 'idle', '待挑战码验证');
            track('scan_need_login', {});
            return;
        }
        if (r.matched) {
            setResult('两边都登录了，已合成同一个 CodeChat 身份。编程猫已登录，PICKCAT 已登录。', 'ok');
            $('ob-slot').setAttribute('data-state', 'matched');
            setText($('ob-slot-cap'), '已匹配');
            setText($('ob-slot-uid'), tail(S.ccUid));
            pulse('is-match', 950);
            markTask('identity', 'done', '双身份已匹配');
            /* ★ 2026-12-19：登录/创建账号成功后才进入「设密码」，顺序不能反。
               延迟一点让匹配动画走完，再切到安全设置。 */
            setTimeout(function () { try { window.__ccEnterSecurity && window.__ccEnterSecurity(); } catch (e) {} }, 700);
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
        /* ★ 2026-12-20：个人主页编辑页在官网，不在扩展包内 */
        window.open(CC_SERVER + '/profile/edit', '_blank', 'noopener');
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
        /* ★ 2026-12-19：授权通过后切到身份匹配（登录/创建账号）。
           设密码必须排在登录之后（服务端要求先有会话）。 */
        window.__ccSetStage = function (name) { try { switchTask(name); } catch (e) {} };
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
        /* ★ 2026-12-19：上一步 —— 返回上一阶段重新确认 */
        var back = $('ob-step-back');
        if (back) back.addEventListener('click', function () {
            var prev = back.getAttribute('data-prev');
            if (!prev || !STAGE_COPY[prev]) return;
            if (prev === 'consent') {
                /* 返回授权确认：重新显示授权面板（已同意，仅查看/复核） */
                var cp = $('ob-panel-consent');
                if (cp) cp.hidden = false;
            }
            switchTask(prev);
            track('step_back', { to: prev });
        });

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
        var _back0 = $('ob-step-back'); if (_back0) { _back0.hidden = true; _back0.setAttribute('data-prev', ''); }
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
                fetch(CC_API + '/cc/me', { credentials: 'include' })
                    .then(function (r) { return r.json().catch(function () { return null; }); })
                    .catch(function () { return null; })
                    .then(function (d) {
                        if (d && d.ccUid) { S.me = d; S.ccUid = String(d.ccUid); homeLink(); }
                    });
                /* ★ 2026-12-19：不再自动核验账号。
                   用户投诉「一进去就自动核验、还没切换到身份匹配页就检测了」。
                   只做只读的 /cc/me（上面已填 ccUid），身份匹配必须由用户主动点「开始匹配」
                   才会触发（会改签名 + 人机验证，不能擅自执行）。 */
            });
        });
        track('open');
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
    else boot();
})();
