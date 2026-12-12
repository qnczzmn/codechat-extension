'use strict';
/**
 * 安全分区逻辑（重做，配合新界面）
 *
 * 改动：
 *   · 普通输入框代替 8 格阵（用户："这个方块这么大干嘛"）
 *   · 内嵌确认区代替 window.confirm / prompt（用户："输入框不要 alert！要内嵌"）
 *   · 提示内嵌在表单下方，带淡入过渡
 */
(function () {
    'use strict';

    var OK_RE = /^[A-Za-z0-9!?]{8}$/;

    function $(id) { return document.getElementById(id); }

    function api(path, body) {
        var base = (typeof CC_SERVER === 'string' && CC_SERVER) ? CC_SERVER : '';
        return fetch(base + path, {
            method: body ? 'POST' : 'GET',
            credentials: 'include',
            headers: {
                'Content-Type': 'application/json',
                'X-CC-Channel': 'beta',
                'X-CC-2FA': '1'
            },
            body: body ? JSON.stringify(body) : undefined
        }).then(function (r) { return r.json()['catch'](function () { return {}; }); });
    }

    function setMsg(el, msg, ok) {
        if (!el) return;
        el.textContent = msg || '';
        el.className = 'sec-msg' + (msg ? ' on' : '') + (msg && ok ? ' ok' : '');
    }

    /* ══════════════════════════════════════════════════════════════
     * 展示新生成的恢复码
     *
     * ★ 2026-12-12：按产品裁决「恢复码不可通过任何手段恢复、重置！
     *   只有在修改/作废后重新设置密码后，作废上次的恢复码，生成新的恢复码」，
     *   服务端只在这一个响应里回传明文，之后再也取不出来。
     *   所以必须当场展示，否则用户等于从来没拿到过恢复码。
     *   用 textContent 逐条写入，绝不拼 HTML（码是服务端生成的，
     *   但这里仍按不可信数据处理，避免任何注入面）。
     * ══════════════════════════════════════════════════════════════ */
    function showNewRecoveryCodes(codes) {
        var box = $('sec-recover-new');
        var list = $('sec-recover-new-list');
        if (!box || !list) return;
        list.textContent = '';
        (codes || []).forEach(function (c) {
            var cell = document.createElement('div');
            cell.textContent = String(c || '');
            list.appendChild(cell);
        });
        box.hidden = false;
    }

    function hideNewRecoveryCodes() {
        var box = $('sec-recover-new');
        var list = $('sec-recover-new-list');
        if (box) box.hidden = true;
        if (list) list.textContent = '';
    }

    /* ══════════════════════════════════════════════════════════════
     * 人机验证（滑动拼图）
     *
     * ★ 2026-12-11 用户要求：
     *   「重置密码、恢复密码都需要人机验证弹窗！」
     *
     *   服务端已经在 change / recover 两条路径上强制校验 captchaToken，
     *   这里负责真正把验证码弹出来并拿到 token。
     *
     *   组件复用 twofa-captcha-bundle.js（与 2FA 解锁门同一套，走 Shadow DOM，
     *   不受设置页 CSS 影响），通过 window.__cc2faCaptcha.mount(host, onPass, onFail) 挂载。
     *   onPass 回调签名是 ({token, expiresIn}) => void。
     * ══════════════════════════════════════════════════════════════ */
    var _capInst = null;

    /**
     * 弹出人机验证，用户通过后 resolve(token)；取消/失败 resolve('')。
     * 不使用原生 alert/confirm（用户明确禁止）。
     */
    function showCaptcha() {
        return new Promise(function (resolve) {
            var mask = $('sec-cap-mask');
            var box = $('sec-cap-box');
            var host = $('sec-cap-frame');

            if (!mask || !host) { resolve(''); return; }

            var capCom = (typeof window !== 'undefined' && window.__cc2faCaptcha)
                ? window.__cc2faCaptcha : null;

            if (!capCom || typeof capCom.mount !== 'function') {
                /* 组件没加载就明确报错，而不是悄悄放行 —— 否则又变成「不弹验证」 */
                console.warn('[2FA] 验证码组件未加载（twofa-captcha-bundle.js）');
                resolve('');
                return;
            }

            /* ★★★★★ 2026-12-12【修正：设置页是深色，弹窗必须跟深色】
               这里原来硬设 window.__cc2faLight = true，注释还写着「设置页白底」——
               事实是设置页 --bg:#0a0a0b，纯深色。于是验证弹窗被刷成白色，
               一块白板嵌在深色界面里（用户：「设置页还是浅色！」），
               而且浅色层当时给 :host 铺了不透明白底，把卡片圆角盖掉
               （「还是没有圆角！」）。

               bundle 默认就是深色，这里不需要任何操作。
               浅色主题（LIGHT）现在只服务于真正白底的宿主。 */

            var done = false;
            function finish(tk) {
                if (done) return;
                done = true;

                /* 清理 Esc 监听（避免反复开合堆积） */
                try {
                    if (mask._ccEsc) {
                        document.removeEventListener('keydown', mask._ccEsc);
                        mask._ccEsc = null;
                    }
                } catch (eEsc) {}

                /* ★ 2026-12-12：退场。原来直接 mask.hidden = true，
                   卡片「啪」地消失，和入场动画不对称。
                   现在先播 .leaving（170ms 收起上移），再隐藏。 */
                var box = $('sec-cap-box');
                var _hide = function () {
                    try { if (_capInst && _capInst.destroy) _capInst.destroy(); } catch (e) {}
                    _capInst = null;
                    try { if (box) box.classList.remove('leaving'); } catch (eB) {}
                    try { mask.hidden = true; } catch (e2) {}
                    resolve(String(tk || ''));
                };
                if (box) {
                    try { box.classList.add('leaving'); } catch (eL) {}
                    setTimeout(_hide, 170);
                } else {
                    _hide();
                }
            }

            try { mask.hidden = false; } catch (e3) {}

            try {
                _capInst = capCom.mount(
                    host,
                    function (r) {
                        /* 通过后停 620ms 让勾号播完，再退场 —— 用户要看得见「通过了」 */
                        setTimeout(function () { finish(String((r && r.token) || '')); }, 620);
                    },
                    function (code) {
                        try { console.warn('[2FA] 验证码失败：' + code); } catch (e) {}
                    }
                );
            } catch (eMount) {
                console.warn('[2FA] 验证码挂载异常：' + eMount.message);
                finish('');
                return;
            }

            /* 点遮罩空白处 = 放弃 */
            mask.addEventListener('click', function (ev) {
                if (ev.target === mask) finish('');
            });

            /* ★ 2026-12-12 用户：「哪来的取消按钮！」
               取消按钮已删除。出口保留：点遮罩空白 + Esc。
               不放一个和验证流程无关的按钮在卡片里。 */

            /* Esc = 放弃 */
            try {
                mask._ccEsc = function (ev) {
                    if (ev.key === 'Escape') { finish(''); }
                };
                document.addEventListener('keydown', mask._ccEsc);
            } catch (eEsc) {}

            /* 90 秒不操作 = 超时放弃 */
            setTimeout(function () { if (!done) finish(''); }, 90000);
        });
    }

    var elOld, elNew, elNew2, btnSave, elErr;
    var elOpen, elMask, elSheetX, elCancel;

    function sanitize(inp) {
        if (!inp) return;
        var v = String(inp.value || '').replace(/[^A-Za-z0-9!?]/g, '').slice(0, 8);
        if (v !== inp.value) inp.value = v;
    }

    /* ══════ 8 格密码输入渲染 ══════
       每个 .pin-cells 建 8 个 <i>，把真实 input 的值映射上去。
       点击格子区域 → 聚焦真实 input（格子本身 pointer-events:none）。 */
    var _pins = [];   /* { input, cells, paint } */

    function buildPin(cellsId, inputId) {
        var row = $(cellsId);
        var inp = $(inputId);
        if (!row || !inp) return null;

        row.innerHTML = '';
        var cells = [];
        for (var i = 0; i < 8; i++) {
            var el = document.createElement('i');
            row.appendChild(el);
            cells.push(el);
        }

        function paint() {
            var v = String(inp.value || '');
            var focused = document.activeElement === inp;
            for (var k = 0; k < 8; k++) {
                var ch = v.charAt(k);
                cells[k].textContent = ch ? '\u2022' : '';
                cells[k].className = ch ? 'on'
                    : (focused && k === v.length ? 'cur' : '');
            }
        }

        inp.addEventListener('input', paint);
        inp.addEventListener('focus', paint);
        inp.addEventListener('blur', paint);

        /* 点格子 → 聚焦输入框 */
        row.addEventListener('click', function () { try { inp.focus(); } catch (e) {} });

        paint();
        var rec = { input: inp, cells: cells, paint: paint, wrap: row.parentNode };
        _pins.push(rec);
        return rec;
    }

    /** 给某个输入框的 8 格加错误抖动 */
    function shakePin(inp) {
        try {
            for (var i = 0; i < _pins.length; i++) {
                if (_pins[i].input === inp && _pins[i].wrap) {
                    var w = _pins[i].wrap;
                    w.classList.remove('bad');
                    void w.offsetWidth;   /* 强制重排以重启动画 */
                    w.classList.add('bad');
                    setTimeout(function () { w.classList.remove('bad'); }, 500);
                    return;
                }
            }
        } catch (e) {}
    }

    function syncSave() {
        if (!btnSave) return;
        var a = String(elOld.value || '');
        var b = String(elNew.value || '');
        var c = String(elNew2.value || '');
        var ok = OK_RE.test(a) && OK_RE.test(b) && b === c;
        btnSave.disabled = !ok;
        if (c.length === 8 && b !== c) setMsg(elErr, '两次输入的新密码不一致');
    }

    function refresh() {
        api('/api/cc/twofa/status', null).then(function (d) {
            render(!!(d && d.hasPassword), false);
        })['catch'](function () {
            render(false, true);
        });
    }

    function render(enabled, unknown) {
        var dot = $('sec-dot');
        var state = $('sec-state');
        var badge = $('sec-badge');
        var changeCard = $('sec-change-card');
        var recovCard = $('sec-recovery-card');
        var revokeCard = $('sec-revoke-card');

        if (unknown) {
            if (dot) dot.className = 'sec-dot';
            if (state) state.textContent = '无法获取当前状态，请确认已登录';
            if (badge) { badge.textContent = '未知'; badge.className = 'sec-status-badge'; }
            if (changeCard) changeCard.hidden = false;
            if (recovCard) recovCard.hidden = true;
            if (revokeCard) revokeCard.hidden = true;
            return;
        }

        if (enabled) {
            if (dot) dot.className = 'sec-dot on';
            if (state) state.textContent = '双重验证已启用';
            if (badge) { badge.textContent = '已启用'; badge.className = 'sec-status-badge on'; }
            if (changeCard) changeCard.hidden = false;
            if (recovCard) recovCard.hidden = false;
            /* ★ 作废入口只在已启用时展示 —— 没设过密码就无「作废」可言 */
            if (revokeCard) revokeCard.hidden = false;
        } else {
            if (dot) dot.className = 'sec-dot';
            if (state) state.textContent = '未设置双重验证';
            if (badge) { badge.textContent = '未启用'; badge.className = 'sec-status-badge'; }
            if (changeCard) changeCard.hidden = true;
            if (recovCard) recovCard.hidden = true;
            if (revokeCard) revokeCard.hidden = true;
        }
    }

    /* ── 弹窗开关 ── */
    function openSheet() {
        if (!elMask) return;
        elMask.hidden = false;
        document.body.style.overflow = 'hidden';
        setMsg(elErr, '');
        /* 清空上次输入（entering-data.md：不预填密码） */
        try {
            elOld.value = ''; elNew.value = ''; elNew2.value = '';
            _pins.forEach(function (p2) { try { p2.paint(); } catch (e) {} });
        } catch (e) {}
        syncSave();
        setTimeout(function () { try { elOld.focus(); } catch (e) {} }, 80);
    }

    function closeSheet() {
        if (!elMask) return;
        elMask.hidden = true;
        document.body.style.overflow = '';
        setMsg(elErr, '');
        /* 焦点回到触发按钮（modality.md：关闭后焦点复位） */
        try { if (elOpen) elOpen.focus(); } catch (e) {}
    }

    function save() {
        var oldPwd = String(elOld.value || '');
        var newPwd = String(elNew.value || '');
        if (!OK_RE.test(oldPwd)) { setMsg(elErr, '请输入当前密码'); return; }
        if (!OK_RE.test(newPwd)) { setMsg(elErr, '新密码需 8 位，可用大小写字母、数字和 ! ?'); return; }
        if (newPwd === oldPwd) { setMsg(elErr, '新密码不能与当前密码相同'); return; }

        btnSave.disabled = true;
        btnSave.textContent = '保存中…';
        setMsg(elErr, '');

        /* ★ 先过人机验证，再改密码（服务端已强制要求 captchaToken） */
        showCaptcha().then(function (capToken) {
            if (!capToken) {
                btnSave.disabled = false;
                btnSave.textContent = '保存新密码';
                syncSave();
                setMsg(elErr, '需要先完成人机验证');
                return;
            }
            return api('/api/cc/twofa/password', {
                action: 'change', oldPwd: oldPwd, newPwd: newPwd, captchaToken: capToken
            })
            .then(function (d) {
                if (!d || d.ok === false) {
                    btnSave.disabled = false;
                    btnSave.textContent = '保存新密码';
                    syncSave();
                    var c = (d && d.code) || '';
                    setMsg(elErr,
                        c === 'old_password_wrong' ? (shakePin(elOld), '当前密码不正确') :
                        c === 'bad_password_format' ? '新密码格式不符合要求' :
                        c === 'old_password_required' ? '需要提供当前密码' :
                        c === 'captcha_invalid' ? '人机验证已过期，请重试' :
                        c === 'no_session' ? '登录态已失效，请重新登录' :
                        '修改失败，请重试');
                    return;
                }
                elOld.value = ''; elNew.value = ''; elNew2.value = '';
                try { _pins.forEach(function (p2) { try { p2.paint(); } catch (e) {} }); } catch (e) {}
                btnSave.textContent = '已保存';
                /* ★ 2026-12-11：改密码后不再自动生成/展示恢复码（该模块已按用户要求移除）。
                   服务端在改密码时仍会作废旧恢复码，用户可在需要时走「用恢复码重置密码」自救。 */
                setMsg(elErr, '密码已修改', true);
                setTimeout(function () {
                    btnSave.textContent = '保存新密码';
                    setMsg(elErr, '');
                    syncSave();
                    closeSheet();
                }, 2000);
            });
        })['catch'](function () {
            btnSave.disabled = false;
            btnSave.textContent = '保存新密码';
            syncSave();
            setMsg(elErr, '网络异常，请重试');
        });
    }

    /* ══════════════════════════════════════════════════════════
     * 用恢复码重置密码
     *
     * ★ 2026-12-11 用户报障「我用恢复码提示我尚未二次验证」。
     *
     *   根因：这里原来调 POST /api/cc/2fa/recover —— 那是**旧版**端点，
     *         读 cc_2fa.json（旧结构 {uid:{hash,recovery:[...]}}）。
     *         但 2FA 数据实际全在 cc_2fa_v2.json（由 twofa-server 管理），
     *         旧文件是空对象 {} → 服务端 rec 为空 → 回「尚未设置二次验证」。
     *         用户明明设过密码和恢复码，却被判成从没设过。
     *
     *   现在改走 v2：POST /api/cc/twofa/recovery { action:'recover', code, password }
     *   恢复码一次性、有频率限制、服务端校验密码格式。
     * ══════════════════════════════════════════════════════════ */
    function recoverPassword() {
        var code = String(($('sec-recover-code') || {}).value || '').trim().toUpperCase();
        var pwd = String(($('sec-recover-pwd') || {}).value || '');
        var pwd2 = String(($('sec-recover-pwd2') || {}).value || '');
        var msg = $('sec-recover-msg');
        var btn = $('sec-recover-btn');

        if (!code) { setMsg(msg, '请输入恢复码'); return; }
        if (!OK_RE.test(pwd)) { setMsg(msg, '新密码需 8 位，可用大小写字母、数字和 ! ?'); return; }
        if (pwd !== pwd2) { setMsg(msg, '两次输入的新密码不一致'); return; }

        btn.disabled = true;
        btn.textContent = '重置中…';
        setMsg(msg, '');
        hideNewRecoveryCodes();   /* 清掉上一次的新码，避免误以为是这次生成的 */

        /* ★ 先过人机验证，再重置密码（用户要求「恢复密码也要弹人机验证」） */
        showCaptcha().then(function (capToken) {
            if (!capToken) {
                btn.disabled = false;
                btn.textContent = '重置密码';
                setMsg(msg, '需要先完成人机验证');
                return;
            }
            return api('/api/cc/twofa/recovery', {
                action: 'recover', code: code, password: pwd, captchaToken: capToken
            }).then(function (d) {
            if (!d || d.success !== true) {
                btn.disabled = false;
                btn.textContent = '重置密码';
                setMsg(msg, (d && d.msg) || '重置失败，请检查恢复码');
                return;
            }
            /* ★ 2026-12-12 用户反馈：「还剩 8 个？！总共就八个！已经用了一个了！」
               根因：用恢复码重置密码后，按产品裁决「旧码全部作废 + 重新生成 8 个」，
                   服务端 recoveryLeft 就是 8。数据没错，是文案错 ——
                   「剩余 8 个」会被读成「用了一个还剩八个」的算术矛盾。
               正确说法：旧码作废，这是新生成的 8 个，而且只显示这一次。 */
            var _newCodes = (d && d.recoveryCodes) || [];
            if (_newCodes.length) {
                setMsg(msg, '密码已重置，旧恢复码已全部作废。已生成 ' +
                       _newCodes.length + ' 个新恢复码，请立即保存。', true);
                showNewRecoveryCodes(_newCodes);
            } else {
                setMsg(msg, '密码已重置，旧恢复码已全部作废。', true);
            }
            $('sec-recover-code').value = '';
            $('sec-recover-pwd').value = '';
            $('sec-recover-pwd2').value = '';
            btn.textContent = '已重置';
            /* 密码变了，刷新状态区（可能从"未设置"变"已启用"） */
            try { refresh(); } catch (e) {}
            setTimeout(function () {
                btn.disabled = false;
                btn.textContent = '重置密码';
            }, 1800);
            })['catch'](function () {
                btn.disabled = false;
                btn.textContent = '重置密码';
                setMsg(msg, '网络异常，请重试');
            });
        })['catch'](function () {
            btn.disabled = false;
            btn.textContent = '重置密码';
            setMsg(msg, '网络异常，请重试');
        });
    }

    /* ══════════════════════════════════════════════════════════════
     * 作废双重验证（24h 冷却 + 可撤销）
     *
     * ★ 2026-12-11 用户报障：「我根本没有看到作废2FA密码在哪里！」
     *
     *   服务端早就实现了 /api/cc/twofa/cooldown（启动冷却 + 发邮件）
     *   和 /api/cc/twofa/cooldown/cancel，但**设置页从来没有入口**，
     *   所以用户根本看不到。
     *
     *   用户要求的语义：
     *     ① 作废 → 24h 冷却，立即发邮件
     *     ② 冷却期间密码正确 → 撤销冷却（并再发邮件）
     *     ③ 不管密码对不对，都能直接从客户端取消作废
     *
     *   实现：③ 由新加的 POST /api/cc/twofa/cooldown/cancel 保证
     *        （凭登录态即可，不校验密码、不需要邮件里的 token）。
     * ══════════════════════════════════════════════════════════════ */
    var _revokeLeftTimer = null;

    function revokeSetState(state) {
        var idle = $('sec-revoke-idle');
        var confirmBox = $('sec-revoke-confirm');
        var cooling = $('sec-revoke-cooling');
        if (idle) idle.hidden = (state !== 'idle');
        if (confirmBox) confirmBox.hidden = (state !== 'confirm');
        if (cooling) cooling.hidden = (state !== 'cooling');
    }

    /** 把剩余毫秒格式化成「N 小时 M 分」 */
    function fmtLeft(ms) {
        var n = Math.max(0, Number(ms) || 0);
        var h = Math.floor(n / 3600000);
        var m = Math.floor((n % 3600000) / 60000);
        if (h <= 0) return m + ' 分钟';
        return h + ' 小时' + (m > 0 ? ' ' + m + ' 分' : '');
    }

    /**
     * 撤销作废后的 12 小时限流提示。
     * 用户要求：「撤销废除后限流12小时不得再次废除」。
     * 必须说清「为什么点不了」和「什么时候能再点」，否则用户只会觉得坏了。
     */
    function revokeLockText(ms) {
        var left = Number(ms) || 0;
        if (left <= 0) return '你刚刚撤销过一次作废，暂时无法再次作废。';
        return '你刚刚撤销过一次作废，需等待 ' + fmtLeft(left) + '后才能再次作废。';
    }

    /** 查询当前冷却状态，决定展示哪个面板 */
    function revokeRefresh() {
        api('/api/cc/twofa/cooldown', null).then(function (d) {
            if (d && d.active && d.remaining > 0) {
                revokeSetState('cooling');
                var left = $('sec-revoke-left');
                if (left) left.textContent = fmtLeft(d.remaining);
                startLeftTicker(d.remaining);
            } else {
                revokeSetState('idle');
                stopLeftTicker();
                /* ★ 撤销后的 12h 限流：把「作废」按钮置灰并说明原因，
                   否则用户会以为按钮坏了。 */
                var startBtn = $('sec-revoke-start');
                if (d && d.revokeLocked && d.revokeLockLeft > 0) {
                    if (startBtn) {
                        startBtn.disabled = true;
                        startBtn.textContent = '作废双重验证';
                        startBtn.title = revokeLockText(d.revokeLockLeft);
                    }
                    setMsg($('sec-revoke-msg'), revokeLockText(d.revokeLockLeft));
                } else if (startBtn) {
                    startBtn.disabled = false;
                    startBtn.title = '';
                }
            }
        })['catch'](function () { revokeSetState('idle'); });
    }

    function stopLeftTicker() {
        if (_revokeLeftTimer) { clearInterval(_revokeLeftTimer); _revokeLeftTimer = null; }
    }

    function startLeftTicker(ms) {
        stopLeftTicker();
        var remain = Number(ms) || 0;
        _revokeLeftTimer = setInterval(function () {
            remain -= 1000;
            if (remain <= 0) {
                stopLeftTicker();
                revokeRefresh();
                return;
            }
            var left = $('sec-revoke-left');
            if (left) left.textContent = fmtLeft(remain);
        }, 1000);
    }

    /** 真正发请求：启动作废冷却 */
    function revokeStart() {
        var msg = $('sec-revoke-msg');
        var btn = $('sec-revoke-confirm-btn');
        if (btn) { btn.disabled = true; btn.textContent = '提交中…'; }
        setMsg(msg, '');

        /* ★ 2026-12-12 定稿：作废 = 人机验证 + 24h 冷却 + 绑定邮箱告警。
           **不要求 2FA 密码** —— 作废流程的前提就是用户忘了密码，
           在这里要密码会让入口永久不可用（用户当场指出过）。 */
        showCaptcha().then(function (capToken) {
            if (!capToken) {
                if (btn) { btn.disabled = false; btn.textContent = '确认作废'; }
                setMsg(msg, '需先完成人机验证');
                return;
            }
            var body = { captchaToken: capToken };

            return api('/api/cc/twofa/cooldown', body).then(function (d) {
                if (btn) { btn.disabled = false; btn.textContent = '确认作废'; }
                if (!d || d.ok === false) {
                    var c = (d && d.code) || '';
                    setMsg(msg,
                        c === 'not_configured' ? '尚未设置双重验证密码' :
                        c === 'need_identity' ? '登录状态已失效，请重新登录后再试' :
                        c === 'captcha_invalid' ? '人机验证已过期，请重试' :
                        c === 'no_verified_email' ? '作废需要先绑定并验证邮箱：这是确认账号归属的唯一方式。请先绑定邮箱，或改用恢复码重置密码。' :
                        c === 'revoke_locked' ? revokeLockText(d && d.remaining) :
                        c === 'too_many' ? '申请过于频繁，请稍后再试' :
                        (d && d.msg) || '操作失败，请重试');
                    return;
                }
                revokeSetState('cooling');
                var left = $('sec-revoke-left');
                if (left) left.textContent = fmtLeft(d.remaining || 0);
                startLeftTicker(d.remaining || 0);
                /* ★ 不再宣称「邮件已发送」。原因：邮件可能因未配置 SMTP、
                   收件箱过滤、发送失败而不存在，向用户断言发送成功是不诚实的。
                   只陈述确定发生的事实：已进入冷却。 */
                setMsg(msg, '已进入 24 小时冷却。', true);
            });
        })['catch'](function () {
            if (btn) { btn.disabled = false; btn.textContent = '确认作废'; }
            setMsg(msg, '网络异常，请重试');
        });
    }

    /**
     * 撤销作废。
     *
     * 用户原话：「不管密码对不对，都可以直接通过客户端取消作废。」
     * 所以这里**完全不校验密码** —— 用户可能正是忘了密码才走作废流程，
     * 取消是「回到作废前的安全状态」，不是提升权限，不需要额外证明。
     * 身份仍由签名 token 保证（服务端 _reqUid 严格验签）。
     */
    function revokeUndo() {
        var msg = $('sec-revoke-pwd-msg');
        var btn = $('sec-revoke-undo');
        if (btn) { btn.disabled = true; btn.textContent = '撤销中…'; }
        setMsg(msg, '');

        /* 取消永远不校验密码：用户可能正是忘了密码才走作废流程。 */
        api('/api/cc/twofa/cooldown/cancel', {}).then(function (d) {
            if (btn) { btn.disabled = false; btn.textContent = '撤销作废'; }
            if (!d || d.ok === false) {
                var c = (d && d.code) || '';
                setMsg(msg,
                    c === 'need_identity' ? '登录状态已失效，请重新登录后再试' :
                    (d && d.msg) || '取消失败，请重试');
                return;
            }
            stopLeftTicker();
            revokeSetState('idle');
            /* ★ 撤销后 12h 内不能再次作废 —— 立即把按钮置灰，
               并把锁定时长告诉用户（服务端也会再兜一次）。 */
            var lockMs = (d && d.revokeLockLeft) || (12 * 3600 * 1000);
            var startBtn = $('sec-revoke-start');
            if (startBtn) {
                startBtn.disabled = true;
                startBtn.title = revokeLockText(lockMs);
            }
            setMsg(msg, (d && d.nothing)
                ? '当前没有进行中的作废。'
                : '已撤销作废，双重验证继续有效。' + revokeLockText(lockMs), true);
        })['catch'](function () {
            if (btn) { btn.disabled = false; btn.textContent = '撤销作废'; }
            setMsg(msg, '网络异常，请重试');
        });
    }

    function init() {
        elOld = $('sec-old');
        elNew = $('sec-new');
        elNew2 = $('sec-new2');
        btnSave = $('sec-save');
        elErr = $('sec-err');


        /* 构建 8 格 */
        buildPin('sec-old-cells', 'sec-old');
        buildPin('sec-new-cells', 'sec-new');
        buildPin('sec-new2-cells', 'sec-new2');

        [elOld, elNew, elNew2].forEach(function (el) {
            if (!el) return;
            el.addEventListener('input', function () { sanitize(el); syncSave(); });
            el.addEventListener('keydown', function (ev) {
                if (ev.key === 'Enter' && btnSave && !btnSave.disabled) { ev.preventDefault(); save(); }
            });
        });

        elOpen = $('sec-change-open');
        elMask = $('sec-sheet-mask');
        elSheetX = $('sec-sheet-x');
        elCancel = $('sec-cancel');

        if (elOpen) elOpen.onclick = openSheet;
        if (elSheetX) elSheetX.onclick = closeSheet;
        if (elCancel) elCancel.onclick = closeSheet;
        if (elMask) {
            /* 点遮罩空白处关闭（点内容不关） */
            elMask.addEventListener('click', function (ev) {
                if (ev.target === elMask) closeSheet();
            });
        }
        /* Esc 关闭 */
        document.addEventListener('keydown', function (ev) {
            if (ev.key === 'Escape' && elMask && !elMask.hidden) { ev.preventDefault(); closeSheet(); }
        });

        if (btnSave) btnSave.onclick = save;

        /* ★ 2026-12-11：恢复码展示/重新生成/下载入口已按用户要求移除，
           这里不再绑 sec-download / sec-regen（元素已从 settings.html 删除）。 */
        var rbtn = $('sec-recover-btn');
        if (rbtn) rbtn.onclick = recoverPassword;

        /* ── 作废双重验证（问题4） ── */
        var revStart = $('sec-revoke-start');
        if (revStart) {
            revStart.onclick = function () { revokeSetState('confirm'); };
        }
        var revBack = $('sec-revoke-cancel2');
        if (revBack) {
            revBack.onclick = function () { revokeSetState('idle'); };
        }
        var revConfirm = $('sec-revoke-confirm-btn');
        if (revConfirm) revConfirm.onclick = revokeStart;
        var revUndoBtn = $('sec-revoke-undo');
        if (revUndoBtn) revUndoBtn.onclick = revokeUndo;

        /* ★ 原来这里给「作废密码」输入框绑 Enter 键。
           该输入框已在 2026-12-12 随「作废不要求密码」一并移除，
           这段监听器已无对象可绑，故删除。 */

        revokeRefresh();

        syncSave();
        refresh();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
