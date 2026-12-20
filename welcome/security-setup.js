/* CodeChat 引导页 · 账号安全（2FA）步骤
 *
 * 职责：在扩展本地引导页内完成 8 位密码设置，并给出恢复码。
 *
 * 设计依据 apple-design：
 *   · onboarding.md › Best practices：「Teach through interactivity」
 *     —— 就地完成，不跳页、不另开标签
 *   · entering-data.md：「Never prepopulate a password field」
 *     —— 输入框永远空着起步；边输边校验，不等提交才报错
 *   · color.md：「One color means one thing」
 *     —— 主操作沿用扩展 light-blue 主题的 #1565c0，不引入第二个强调色
 *   · accessibility.md：可点区域 ≥44px；错误用「图形 + 文字」双载体
 *
 * 元素约定（与 index.html 的 security 面板一致）：
 *   #ob-2fa-pwd / #ob-2fa-pwd2   两个密码框
 *   #ob-2fa-bar                  强度条（.is-1/2/3）
 *   #ob-2fa-err                  错误行
 *   #ob-2fa-save                 主按钮
 *   #ob-2fa-done / #ob-2fa-codes 成功后的恢复码区
 *   #ob-2fa-dl / #ob-2fa-next    下载 / 继续
 */
(function () {
    'use strict';

    var CC = 'https://api.codechat.com.cn/v1';   /* ★ 2026-12-19 API 规范化：2FA 接口走 api.codechat.com.cn/v1 */

    function $(id) { return document.getElementById(id); }

    var pwd1, pwd2, bar, err, save, done, codesEl, dl, next, row1, row2, lead;
    var cells1, cells2;
    var capBox, capFrame, capInst = null, capToken = '', closeCap = null;

    /* ★ 2026-12-19：设密码必须先登录（服务端 /cc/twofa/password 要求有效会话）。
       引导页把这一步放在登录之前，旧文案把「从没登录」说成「登录状态已失效」，自相矛盾。
       进入本步时先探测一次会话：未登录直接给出明确指引，不让用户白输两遍密码 + 人机验证。 */
    var _session = 'unknown'; // unknown | yes | no
    /* ★ 2026-12-19：会话探测必须在「进入本步时」重新做。
       旧实现只在 init()（页面刚加载）探测一次，那时还没登录 → 一直显示未登录；
       用户在身份匹配步登录后切过来，不会再探测 → 明明登录了还让登录。
       同时去掉 X-CC-Build 头（跨域会触发 CORS 预检失败，导致误判未登录）。 */
    function probeSession() {
        /* 进入本步先清掉旧的「未登录」错误，避免残留误导 */
        if (!isTyping()) setErr('');
        fetch(CC + '/cc/me', { credentials: 'include' })
            .then(function (r) { return r.ok ? r.json() : null; })
            .then(function (d) {
                _session = (d && d.ccUid) ? 'yes' : 'no';
                if (_session === 'no' && !isTyping()) setErr('请先登录 CodeChat 后，再设置密码。');
                else if (_session === 'yes') setErr('');
            })
            .catch(function () {
                /* 网络/跨域拿不到会话：保守当作「未知」，不误报未登录（登录可能刚完成、会话在同步） */
                _session = 'unknown';
            });
    }
    /* 供 welcome.js 在切到安全设置这一步时调用 */
    window.__ccProbeSession = probeSession;
    function isTyping() {
        return !!((pwd1 && pwd1.value) || (pwd2 && pwd2.value));
    }
    function noSession() { return _session === 'no'; }

    /* 服务端口径一致：8 位，大小写字母 / 数字 / ! ? */
    var OK_RE = /^[A-Za-z0-9!?]{8}$/;

    function setErr(msg) {
        if (!err) return;
        err.textContent = msg || '';
        err.classList.toggle('is-on', !!msg);
    }

    function setBar(level) {
        if (!bar) return;
        bar.classList.remove('is-1', 'is-2', 'is-3');
        if (level > 0) bar.classList.add('is-' + Math.min(level, 3));
    }

    /* 强度只反映「长度 + 字符种类」，不做虚假评分 */
    function strength(v) {
        if (!v) return 0;
        var kinds = 0;
        if (/[a-z]/.test(v)) kinds++;
        if (/[A-Z]/.test(v)) kinds++;
        if (/[0-9]/.test(v)) kinds++;
        if (/[!?]/.test(v)) kinds++;
        if (v.length < 8) return 1;
        if (kinds >= 3) return 3;
        if (kinds === 2) return 2;
        return 1;
    }

    /* 把 input 的值映射到 8 个格子 */
    function paintCells(box, val, focused) {
        if (!box) return;
        var kids = box.children || [];
        var v = String(val || '');
        for (var i = 0; i < kids.length; i++) {
            var ch = v.charAt(i);
            kids[i].textContent = ch ? '●' : '';
            kids[i].className = ch ? 'is-on' : '';
            /* 当前待输入的格子高亮 —— 用边框而不只是颜色 */
            if (focused && i === v.length && v.length < 8) {
                kids[i].className = 'is-cur';
            }
        }
    }

    function sync() {
        var a = String((pwd1 && pwd1.value) || '');
        var b = String((pwd2 && pwd2.value) || '');
        setBar(strength(a));
        paintCells(cells1, a, document.activeElement === pwd1);
        paintCells(cells2, b, document.activeElement === pwd2);

        if (save) save.disabled = !(OK_RE.test(a) && a === b);

        /* 两次都输满且不一致才提示，避免边打边报错 */
        if (b.length === 8 && a !== b) setErr('两次输入不一致');
        else setErr('');

        /* 两个框都填满合法密码 → 自动展开人机验证，
           这样用户不会点了「设置密码」才发现还要验证 */
        if (OK_RE.test(a) && a === b && !capToken && !noSession()) {
            ensureCaptcha();
        }
    }

    function sanitize(el) {
        if (!el) return;
        var v = String(el.value || '').replace(/[^A-Za-z0-9!?]/g, '').slice(0, 8);
        if (v !== el.value) el.value = v;
    }

    /* ★★ 2026-12-12：前端生成恢复码的 genCodes() 已删除。
       恢复码**只能由服务端生成**（twofa.rotateRecoveryCodes），
       明文只在 /twofa/password 成功响应里回一次。
       前端自己随机的码服务端不认识，用户抄走也救不回账号 ——
       留着这个函数只会让人以为前端造码是合法路径。 */

    function download(codes) {
        try {
            var body = 'CodeChat 2FA 恢复码\n' +
                '生成时间：' + new Date().toLocaleString('zh-CN') + '\n' +
                '每个码只能使用一次，请妥善保管。\n\n' + codes.join('\n') + '\n';
            var blob = new Blob([body], { type: 'text/plain;charset=utf-8' });
            var url = URL.createObjectURL(blob);
            var a = document.createElement('a');
            a.href = url;
            a.download = 'CodeChat-recovery.txt';
            document.body.appendChild(a);
            a.click();
            setTimeout(function () {
                try { URL.revokeObjectURL(url); } catch (e) {}
                try { a.remove(); } catch (e) {}
            }, 1000);
        } catch (e) {}
    }

    function api(path, body) {
        return fetch(CC + path, {
            method: 'POST',
            credentials: 'include',
            headers: {
                'Content-Type': 'application/json',
                'X-CC-Channel': 'beta',
                'X-CC-2FA': '1'
            },
            body: JSON.stringify(body || {})
        }).then(function (r) {
            /* ★ 2026-12-12 修复：原来写的是
                 return r.json()['catch'] ? r.json() : r.json();
               一个响应体只能读一次 —— 第一句 r.json() 已把流消费掉，
               第二个 r.json() 必然抛 TypeError；外层 catch 吞掉后返回 null，
               于是【服务端成功也被当成失败】，界面显示「设置失败，请重试」，
               可实际上密码已经写进去了。用户看到的就是「说失败但成功了」。
               正确做法：只读一次，并容忍非 JSON 响应。 */
            return r.json().catch(function () { return null; });
        })['catch'](function () { return null; });
    }

    function submit() {
        var a = String(pwd1.value || '');
        var b = String(pwd2.value || '');
        if (noSession()) { setErr('请先登录 CodeChat 后，再设置密码。'); return; }
        if (!OK_RE.test(a)) { setErr('密码需 8 位，可用大小写字母、数字和 ! ?'); return; }
        if (a !== b) { setErr('两次输入不一致'); return; }

        /* ★ 服务端 setup 强制要求 captchaToken。
           没通过人机验证就提交，必然 403 captcha_invalid
           —— 这就是原来「设置失败」且「看不到验证弹窗」的原因。 */
        if (!capToken) {
            ensureCaptcha();
            setErr('');
            save.disabled = false;
            save.textContent = '设置密码';
            return;
        }

        save.disabled = true;
        save.textContent = '正在设置…';
        setErr('');

        api('/cc/twofa/password', {
            action: 'setup',
            newPwd: a,
            captchaToken: capToken
        }).then(function (d) {
            if (!d || d.ok === false || d.success === false) {
                /* ★ 失败后不能复用上一份已消耗的 captchaToken：清掉并释放实例，下次点击/重输会取新验证码 */
                capToken = '';
                _disposeCaptcha();
                save.disabled = false;
                save.textContent = '设置密码';
                var code = (d && d.code) || '';
                setErr(
                    code === 'captcha_invalid' ? '人机验证未通过，请重新完成验证' :
                    code === 'bad_password_format' ? '密码格式不符合要求' :
                    /* ★ 2026-12-19：本就没登录 → 引导去登录；之前登录过才说「已失效」 */
                    code === 'no_session' ? (_session === 'no' ? '请先登录 CodeChat 后，再设置密码。' : '登录状态已失效，请重新登录') :
                    /* ★ 2026-12-12：服务端已有密码时返回 403 old_password_required。
                       以前落到「设置失败，请重试」，用户一头雾水 —— 其实密码早就设好了。
                       现在如实告知，并直接进完成态展示恢复码。 */
                    code === 'old_password_required' ? '这个账号已经设置过密码了。如果要改，请到设置页用旧密码修改。' :
                    '设置失败，请重试'
                );
                return;
            }
            /* ★★ 2026-12-12：必须用服务端返回的恢复码，不能前端自己生成。
               后端 /twofa/password 成功时会 rotateRecoveryCodes()：
               作废旧码 → 生成新码 → 明文只在本次响应里返回一次。
               原来 onDone() 无视 d.recoveryCodes、自己 genCodes() 随机 8 个，
               屏幕上那 8 个码服务端根本不认识，用户抄下来也救不回账号。 */
            onDone((d && Array.isArray(d.recoveryCodes)) ? d.recoveryCodes : []);
        });
    }

    /* ★ 2026-12-19 修复「关闭人机验证后再也打不开 → 根本设不了密码」：
       旧实现 capInst 只挂不销，用户点 ✕ / Esc / 遮罩关掉验证码后 capInst 仍为真，
       再点「设置密码」时 ensureCaptcha() 第一句就 return，浮层永远不会重开。
       现在关闭 / 校验失败后彻底销毁旧实例并清理成功态，下次点击重新挂载。 */
    function _disposeCaptcha() {
        try { if (capInst && typeof capInst.destroy === 'function') capInst.destroy(); } catch (e) {}
        capInst = null;
        try { if (capBox) capBox.classList.remove('is-passed', 'is-leaving'); } catch (e2) {}
        try {
            var ok = document.querySelector('#ob-2fa-cap .ob-2fa-cap-ok');
            if (ok) ok.hidden = true;
        } catch (e3) {}
    }

    /**
     * 展开并挂载人机验证。
     * 组件来自 twofa-captcha-bundle.js（测试页原样搬入，跑在 Shadow DOM 里）。
     */
    function ensureCaptcha() {
        if (capInst) {
            if (capToken) return;            /* 已通过，等待提交 */
            _disposeCaptcha();               /* 上次被关闭/未通过：销毁旧实例，允许重新挂载 */
        }
        var cap = window.__cc2faCaptcha;
        if (!cap || typeof cap.mount !== 'function') {
            setErr('人机验证组件未加载，请重新打开本页');
            return;
        }
        if (!capBox || !capFrame) return;

        /* ★★ 2026-12-12：把浮层搬到 body 直接子级 ★★
           原因：.ob-2fa-cap 原来嵌在 <div class="ob-panel"> 里，而面板入场动画
           `.ob-panel.is-entering` 带 transform —— transform 会成为 fixed 定位的
           包含块，position:fixed 就不再相对视口，遮罩只盖住面板那一小块，
           浮层看起来「没出来」。挂到 body 才能真正常驻视口。
           挂载点保留引用，页面卸载时无需清理（整页跳转）。 */
        try {
            if (capBox.parentNode !== document.body) document.body.appendChild(capBox);
        } catch (eCap) {}

        capBox.hidden = false;
        /* ★ 2026-12-12：浮层化后必须给出关闭方式，否则用户被堵在这一层。
           Esc、点遮罩、点 ✕ 三种都关；关闭不算失败，只是放弃本次验证。 */
        closeCap = function (byUser, cb) {
            /* 退场动画：先播 180ms 收起，再真正 hidden，
               否则浮层是「啪」地消失，没有任何收束感（用户明确要求退场动画）。 */
            try {
                if (capBox.hidden) { if (cb) cb(); return; }
                capBox.classList.add('is-leaving');
                setTimeout(function () {
                    try { capBox.hidden = true; } catch (e) {}
                    try { capBox.classList.remove('is-leaving'); } catch (e) {}
                    _disposeCaptcha();
                    if (cb) cb();
                }, 180);
            } catch (e) {
                try { capBox.hidden = true; } catch (e2) {}
                if (cb) cb();
            }
            save.disabled = false;
            save.textContent = '设置密码';
            if (byUser) {
                /* 关掉浮层后把焦点还给密码框，符合「从哪来回哪去」 */
                try { pwd1 && pwd1.focus(); } catch (e) {}
                if (!capToken) setErr('人机验证尚未完成，点「设置密码」可重新打开');
            }
        };
        try {
            capInst = cap.mount(capFrame, function (r) {
                /* 通过：拿 token，自动提交 */
                capToken = String((r && r.token) || '');
                if (capToken) {
                    /* ★★ 2026-12-12：验证通过后必须有一段「通过了」的停留。
                       原来是一拿到 token 就立刻隐藏浮层并开始提交，
                       用户只看到弹窗一闪而过，根本没意识到自己已经过了验证。
                       现在：先打勾 + 文案变化，停 640ms 形成明确的成功反馈，
                       再播退场动画（180ms），最后才提交。 */
                    try { capBox.classList.add('is-passed'); } catch (e) {}
                    var _ok = document.querySelector('#ob-2fa-cap .ob-2fa-cap-ok');
                    if (_ok) _ok.hidden = false;
                    setTimeout(function () {
                        closeCap(false, function () {
                            save.disabled = false;
                            save.textContent = '设置密码';
                            submit();
                        });
                    }, 640);
                }
            }, function () {
                setErr('人机验证未通过，请重试');
            });
        } catch (e) {
            _disposeCaptcha();
            setErr('人机验证加载失败，请重试');
        }
    }

    /* ★ 2026-12-12：恢复码只允许导出一次。
       「无限下载」= 页面不关就能反复导出明文恢复码，泄漏面成倍放大，
       这是安全问题不只是 UI 问题。 */
    var _dlUsed = false;

    function _dlLockUI() {
        if (!dl) return;
        var hint = document.querySelector('#ob-2fa-done .ob-2fa-hint');
        if (_dlUsed) {
            dl.disabled = true;
            dl.setAttribute('aria-disabled', 'true');
            dl.textContent = '已下载（只能下载一次）';
            if (hint) hint.textContent = '恢复码已下载。请妥善保管 —— 页面关掉就再也看不到了。';
        }
    }

    function onDone(serverCodes) {
        /* ★★ 2026-12-12：恢复码一律用服务端下发的，绝不在前端生成。
           后端首次设置成功 = 唯一一次拿到明文恢复码的机会
           （rotateRecoveryCodes 已作废旧码、生成新码，明文只回这一次）。
           原来这里是 genCodes() 前端随机 + api(action:'save') 上报，
           而服务端 action:'save' 早已改成返回 410 save_removed ——
           等于前端一直在自欺欺人：屏幕上的码服务端不认识，下载又纯靠 Blob。 */
        var codes = Array.isArray(serverCodes) ? serverCodes.slice(0, 8) : [];

        /* 兜底：万一服务端没给（老版本服务端 / 轮换失败），
           不能显示 8 个假码骗用户 —— 明确告知并引导。
           宁可少一个按钮，也不能让用户抄走一批无效的恢复码。 */
        if (!codes.length) {
            try {
                if (row1) row1.hidden = true;
                if (row2) row2.hidden = true;
                if (bar) bar.hidden = true;
                if (save) { save.hidden = true; save.style.display = 'none'; }
                if (lead) lead.hidden = true;
                var h0 = $('ob-2fa-hint');
                if (h0) h0.hidden = true;
                var head0 = document.querySelector('#ob-2fa-done .ob-2fa-done-head span');
                if (head0) head0.textContent = '密码已设置';
                var lead0 = document.querySelector('#ob-2fa-done > .ob-2fa-lead');
                if (lead0) lead0.textContent = '密码已生效。恢复码这次没有生成成功，请到设置页的安全设置里重新生成。';
                if (codesEl) codesEl.innerHTML = '';
                if (dl) dl.hidden = true;
                if (done) done.hidden = false;
            } catch (e) {}
            try {
                markSecurityDone();
            } catch (e2) {}
            return;
        }

        try {
            if (row1) row1.hidden = true;
            if (row2) row2.hidden = true;
            if (bar) bar.hidden = true;
            /* ★ 之前这里写 save.hidden = true 完全不生效：
               .ob-primary 是 display:inline-flex，覆盖了 hidden 的 UA 样式，
               而 CSS 里没有 .ob-2fa-save[hidden] 规则 ——
               结果「正在设置…」那条巨大青色条一直留在页面上。
               现在改用 display:none 直接压掉。 */
            if (save) {
                save.hidden = true;
                save.style.display = 'none';
            }
            /* 完成态不需要这段说明（下面 done 区自己有一句），删掉避免重复 */
            if (lead) lead.hidden = true;
            var hint = $('ob-2fa-hint');
            if (hint) hint.hidden = true;

            codesEl.innerHTML = '';
            codes.forEach(function (c) {
                var sp = document.createElement('span');
                sp.textContent = c;
                codesEl.appendChild(sp);
            });
            done.hidden = false;

            /* 下载按钮：只绑一次（原来在 onDone 里重复绑定，
               来回切换会叠加多个 listener），且只允许下载一次。 */
            if (dl && !dl._ccBound) {
                dl._ccBound = true;
                dl.addEventListener('click', function () {
                    if (_dlUsed) return;
                    _dlUsed = true;
                    download(codes);
                    /* 用后即废：按钮变成不可点，并说明原因 */
                    dl.disabled = true;
                    dl.textContent = '已下载（只能下载一次）';
                    dl.setAttribute('aria-disabled', 'true');
                    _dlLockUI();
                });
            }
            _dlLockUI();
        } catch (e) {}

        try {
            markSecurityDone();
        } catch (e) {}
    }

    /* 把「安全设置完成」的标记逻辑收成一处，
       正常路径和「服务端没给恢复码」的兜底路径都要走 */
    function markSecurityDone() {
        try {
            var st = $('ob-task-state-security');
            if (st) st.textContent = '已设置';
            var task = document.querySelector('.ob-task[data-task="security"]');
            if (task) {
                task.classList.add('is-done');
                task.removeAttribute('aria-disabled');
            }
            /* 让后续步骤解锁 */
            document.querySelectorAll('.ob-task').forEach(function (b) {
                if (b.getAttribute('data-task') !== 'consent') b.removeAttribute('aria-disabled');
            });
            if (typeof window.__obSecurityDone === 'function') window.__obSecurityDone();
        } catch (e) {}
    }

    function init() {
        pwd1 = $('ob-2fa-pwd');
        pwd2 = $('ob-2fa-pwd2');
        bar = $('ob-2fa-bar');
        err = $('ob-2fa-err');
        save = $('ob-2fa-save');
        done = $('ob-2fa-done');
        codesEl = $('ob-2fa-codes');
        dl = $('ob-2fa-dl');
        next = $('ob-2fa-next');
        row1 = $('ob-2fa-row1');
        row2 = $('ob-2fa-row2');
        lead = $('ob-2fa-lead');
        cells1 = $('ob-2fa-cells1');
        cells2 = $('ob-2fa-cells2');
        capBox = $('ob-2fa-cap');
        capFrame = $('ob-2fa-cap-frame');

        /* ★ 2026-12-12：浮层的三种退出方式（✕ / 点遮罩 / Esc）。
           浮层没打开时这些监听全部空转，无副作用。 */
        var capX = $('ob-2fa-cap-x');
        if (capX) {
            capX.addEventListener('click', function (ev) {
                ev.preventDefault(); ev.stopPropagation();
                if (closeCap) closeCap(true);
            });
        }
        if (capBox) {
            /* 点遮罩空白处关闭（.ob-2fa-cap::before 铺满整层） */
            capBox.addEventListener('click', function (ev) {
                if (ev.target === capBox) { if (closeCap) closeCap(true); }
            });
        }
        document.addEventListener('keydown', function (ev) {
            if (ev.key === 'Escape' && capBox && !capBox.hidden) {
                ev.preventDefault();
                if (closeCap) closeCap(true);
            }
        });

        if (!pwd1 || !save) return;

        pwd1.addEventListener('input', function () { sanitize(pwd1); sync(); });
        if (pwd2) pwd2.addEventListener('input', function () { sanitize(pwd2); sync(); });

        /* 焦点进入/离开时重绘，让「当前格」高亮正确 */
        [pwd1, pwd2].forEach(function (el) {
            if (!el) return;
            el.addEventListener('focus', sync);
            el.addEventListener('blur', sync);
        });

        /* 点击格子区域 → 聚焦到真实 input（格子本身 pointer-events:none） */
        [[cells1, pwd1], [cells2, pwd2]].forEach(function (pair) {
            var box = pair[0], inp = pair[1];
            if (!box || !inp) return;
            box.addEventListener('click', function () {
                try { inp.focus(); } catch (e) {}
            });
        });

        [pwd1, pwd2].forEach(function (el) {
            if (!el) return;
            el.addEventListener('keydown', function (ev) {
                if (ev.key === 'Enter' && !save.disabled) {
                    ev.preventDefault();
                    save.click();
                }
            });
        });

        save.addEventListener('click', submit);

        if (next) {
            next.addEventListener('click', function () {
                try {
                    var t = document.querySelector('.ob-task[data-task="appearance"]');
                    if (t) t.click();
                } catch (e) {}
            });
        }

        sync();
        paintCells(cells1, '', false);
        paintCells(cells2, '', false);
        probeSession();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
