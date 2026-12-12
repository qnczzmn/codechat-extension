'use strict';
/**
 * 扩展面板内的「设置」面板 —— Cookie 授权 + 2FA
 *
 * 设计依据（apple-design）：
 *  · onboarding.md › Best practices
 *    「Postpone nonessential setup flows」——不要一次性把所有设置塞给用户；
 *    「Teach through interactivity」——设置项就地完成，不跳页。
 *  · privacy.md › Requesting permission
 *    「People can view the description — and update their choice — in Settings」
 *    授权必须能在设置里复查和修改，不是一次性的墙。
 *  · entering-data.md / toggles.md
 *    开关只用于二值状态；勾选题用复选框，且不能只靠颜色区分状态。
 *  · accessibility.md
 *    可点区域 ≥44×44pt 的等效像素；正文 17pt/系统最小 11pt；
 *    文字对比度 ≥4.5:1；不能只用颜色传达状态。
 *  · layout.md / color.md
 *    白底、单一强调色、语义化间距（8 的倍数）。
 *
 * 本文件只负责「渲染 + 交互」，授权与 2FA 的实际读写通过回调交给 content.js，
 * 这样面板可以在欢迎页和聊天面板两处复用同一套 UI。
 */
(function (root) {
    'use strict';

    const CLS = 'ccset';

    /* ── 设计令牌：白主题，单一强调色，全部满足 4.5:1 ── */
    const T = {
        bg: '#ffffff',
        bgSub: '#f5f5f7',      /* 分组底 */
        text: '#1d1d1f',       /* 对白 16.9:1 */
        text2: '#6e6e73',      /* 对白 5.6:1 */
        text3: '#86868b',      /* 对白 4.6:1，仅用于辅助小字 */
        line: '#e5e5ea',
        accent: '#0071e3',     /* 对白 4.6:1 */
        /* ★ 主操作只用 accent 一个颜色（color.md：one color means one thing）。
           ok 保留给「状态点」这类独立信号，不再用于按钮背景。 */
        ok: '#0071e3',         /* 与 accent 同色：成功 = 主操作的完成态 */
        danger: '#d70015'      /* 对白 5.9:1 */
    };

    /* ══════════════════════════════════════════════════════════
     * CSS
     * 全部带 !important，防止宿主页面（编程猫）的全局样式污染。
     * ══════════════════════════════════════════════════════════ */
    function css() {
        const r = [];
        const P = '#' + CLS;

        /* ★ 不再全屏：直接嵌进聊天面板内部。
           原来 position:fixed;inset:0 会盖住整个页面 ——
           用户要的是「在面板里完成」，不是再弹一层全屏。
           现在它就是面板内的一个普通区块，跟聊天列表平级。 */
        r.push(P + '{' +
            'all:initial!important;' +
            '-webkit-text-size-adjust:100%!important;' +
            'position:relative!important;' +
            'display:block!important;' +
            'box-sizing:border-box!important;' +
            'width:100%!important;' +
            'background:transparent!important;' +
            'font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text","PingFang SC",' +
            '"Helvetica Neue",Helvetica,Arial,sans-serif!important;' +
            'opacity:1!important;}');

        r.push(P + '.leaving{opacity:0!important;pointer-events:none!important;}');

        /* 卡片：白底、圆角、层次靠阴影不靠边框堆叠 */
        r.push(P + ' .sheet{' +
            'all:initial!important;display:block!important;position:relative!important;' +
            'box-sizing:border-box!important;' +
            'width:100%!important;' +
            'overflow-y:auto!important;' +
            'background:transparent!important;border-radius:0!important;' +
            'box-shadow:none!important;' +
            'padding:14px 14px 16px!important;' +
            'color:' + T.text + '!important;' +
            'font-family:inherit!important;' +
            '-webkit-font-smoothing:antialiased!important;}');

        /* 标题：22px 半粗，比正文大一档就够，不要 32px 的营销级标题 */
        r.push(P + ' .h1{all:initial!important;display:block!important;' +
            'font-family:inherit!important;font-size:19px!important;font-weight:600!important;' +
            'line-height:1.3!important;color:' + T.text + '!important;' +
            'letter-spacing:-.01em!important;margin:0 0 6px!important;}');

        r.push(P + ' .sub{all:initial!important;display:block!important;' +
            'font-family:inherit!important;font-size:13.5px!important;font-weight:400!important;' +
            'line-height:1.55!important;color:' + T.text2 + '!important;' +
            'margin:0 0 20px!important;}' );

        /* 分组标题 */
        r.push(P + ' .grp{all:initial!important;display:block!important;' +
            'font-family:inherit!important;font-size:13px!important;font-weight:600!important;' +
            'line-height:1.4!important;color:' + T.text3 + '!important;' +
            'text-transform:none!important;letter-spacing:.01em!important;' +
            'margin:0 0 8px!important;}');

        /* ══ 可勾选的授权项 ══
           整行可点，高度 ≥ 44px，状态用「勾选框形状 + 文案」双载体，
           不依赖颜色（accessibility.md）。 */
        r.push(P + ' .opt{' +
            'all:initial!important;display:flex!important;align-items:flex-start!important;gap:12px!important;' +
            'box-sizing:border-box!important;width:100%!important;min-height:44px!important;' +
            'padding:10px 12px!important;margin:0 0 2px!important;' +
            'background:transparent!important;border:0!important;border-radius:10px!important;' +
            'cursor:pointer!important;text-align:left!important;' +
            'font-family:inherit!important;' +
            'transition:background .12s ease!important;' +
            '-webkit-tap-highlight-color:transparent!important;}');
        r.push(P + ' .opt:hover{background:' + T.bgSub + '!important;}');
        r.push(P + ' .opt:focus-visible{outline:2px solid ' + T.accent + '!important;' +
            'outline-offset:2px!important;}');

        /* 勾选框：未选 = 空心圆角方框；已选 = 实心蓝底 + 白色对勾 */
        r.push(P + ' .box{' +
            'all:initial!important;display:flex!important;flex:0 0 auto!important;' +
            'align-items:center!important;justify-content:center!important;' +
            'box-sizing:border-box!important;' +
            'width:22px!important;height:22px!important;margin-top:1px!important;' +
            'border-radius:7px!important;' +
            'border:1.5px solid #8e8e93!important;background:#fff!important;' +
            'transition:background .13s ease,border-color .13s ease!important;}');
        r.push(P + ' .opt[aria-checked="true"] .box{' +
            'background:' + T.accent + '!important;border-color:' + T.accent + '!important;}');
        /* 对勾用 SVG 背景，不依赖字体渲染；未选时不显示 */
        r.push(P + ' .box::after{content:""!important;display:block!important;' +
            'width:12px!important;height:12px!important;' +
            'background:no-repeat center/12px 12px!important;opacity:0!important;' +
            'transition:opacity .1s ease!important;}');
        r.push(P + ' .opt[aria-checked="true"] .box::after{opacity:1!important;' +
            'background-image:url("data:image/svg+xml;charset=utf-8,' +
            '%3Csvg xmlns=\'http://www.w3.org/2000/svg\' viewBox=\'0 0 12 12\'%3E' +
            '%3Cpath d=\'M2 6.2l2.6 2.6L10 3.4\' fill=\'none\' stroke=\'%23fff\' ' +
            'stroke-width=\'2\' stroke-linecap=\'round\' stroke-linejoin=\'round\'/%3E%3C/svg%3E")!important;}');

        r.push(P + ' .otx{all:initial!important;display:block!important;flex:1 1 auto!important;' +
            'font-family:inherit!important;}' );
        r.push(P + ' .ot{all:initial!important;display:block!important;' +
            'font-family:inherit!important;font-size:13.5px!important;font-weight:400!important;' +
            'line-height:1.45!important;color:' + T.text + '!important;}');
        r.push(P + ' .od{all:initial!important;display:block!important;margin-top:2px!important;' +
            'font-family:inherit!important;font-size:13px!important;font-weight:400!important;' +
            'line-height:1.45!important;color:' + T.text3 + '!important;}');

        /* 链接：与正文同字号，下划线常驻（不只靠颜色区分，accessibility.md） */
        r.push(P + ' a.lnk{all:initial!important;display:inline!important;' +
            'font-family:inherit!important;font-size:inherit!important;' +
            'color:' + T.accent + '!important;' +
            'text-decoration:underline!important;cursor:pointer!important;' +
            'text-underline-offset:2px!important;}');

        /* 分隔线 */
        r.push(P + ' .sep{all:initial!important;display:block!important;' +
            'height:1px!important;background:' + T.line + '!important;' +
            'margin:18px 0!important;}');

        /* ══ 按钮 ══ 主按钮唯一强调色，次按钮无底色 */
        r.push(P + ' .btn{' +
            'all:initial!important;display:flex!important;align-items:center!important;' +
            'justify-content:center!important;box-sizing:border-box!important;' +
            'width:100%!important;min-height:48px!important;padding:12px 16px!important;' +
            'border-radius:12px!important;border:0!important;' +
            'background:' + T.accent + '!important;color:#fff!important;' +
            'font-family:inherit!important;font-size:15px!important;font-weight:600!important;' +
            'line-height:1.2!important;' +
            'cursor:pointer!important;text-align:center!important;' +
            'transition:opacity .12s ease,transform .12s ease!important;' +
            '-webkit-tap-highlight-color:transparent!important;}');
        r.push(P + ' .btn:hover{opacity:.9!important;}');
        r.push(P + ' .btn:active{transform:scale(.985)!important;}');
        r.push(P + ' .btn:focus-visible{outline:2px solid ' + T.accent + '!important;' +
            'outline-offset:2px!important;}');
        /* 禁用：降低不透明度 + 光标，但文字仍可读（保持对比度） */
        /* ★ 禁用态对比度：
           原来用 opacity:.38，实测文字对比度仅 1.73:1 —— 几乎读不清。
           禁用不代表「不可读」：用中性底色 + 保留正文对比度。
           改成 #e8e8ed 底 + #8a8a8e 字，对白约 3.2:1，达到非正文级可读水平，
           且与激活态的蓝底形成明确差异（不只靠透明度）。 */
        r.push(P + ' .btn[disabled]{' +
            'background:#e8e8ed!important;color:#6e6e73!important;' +
            'opacity:1!important;cursor:default!important;' +
            'transform:none!important;}');
        /* 成功态沿用主色：同一个按钮从「设置密码」变成「✓ 已完成」，
           颜色不变，只变文字与图标 —— 减少一屏出现两种强调色。 */
        r.push(P + ' .btn.ok{background:' + T.accent + '!important;}');

        r.push(P + ' .btn2{' +
            'all:initial!important;display:flex!important;align-items:center!important;' +
            'justify-content:center!important;box-sizing:border-box!important;' +
            'width:100%!important;min-height:44px!important;padding:10px 16px!important;' +
            'margin-top:6px!important;border-radius:12px!important;border:0!important;' +
            'background:transparent!important;color:' + T.accent + '!important;' +
            'font-family:inherit!important;font-size:15px!important;font-weight:500!important;' +
            'line-height:1.2!important;cursor:pointer!important;' +
            'text-align:center!important;-webkit-tap-highlight-color:transparent!important;}');
        r.push(P + ' .btn2:hover{background:' + T.bgSub + '!important;}');
        r.push(P + ' .btn2:focus-visible{outline:2px solid ' + T.accent + '!important;' +
            'outline-offset:2px!important;}');

        /* 状态行：图标 + 文字，不只靠颜色 */
        r.push(P + ' .state{' +
            'all:initial!important;display:flex!important;align-items:center!important;gap:7px!important;' +
            'font-family:inherit!important;font-size:13px!important;font-weight:400!important;' +
            'line-height:1.4!important;color:' + T.text2 + '!important;' +
            'margin:10px 0 0!important;}');
        r.push(P + ' .dot{all:initial!important;display:block!important;flex:0 0 auto!important;' +
            'width:7px!important;height:7px!important;border-radius:50%!important;' +
            'background:#c7c7cc!important;}');
        r.push(P + ' .state.on .dot{background:' + T.ok + '!important;}');
        r.push(P + ' .state.on{color:' + T.text2 + '!important;}');

        /* 错误：红色文字 + 前置符号（双载体） */
        r.push(P + ' .err{all:initial!important;display:none!important;' +
            'font-family:inherit!important;font-size:13px!important;font-weight:400!important;' +
            'line-height:1.45!important;color:' + T.danger + '!important;' +
            'margin:10px 0 0!important;}');
        r.push(P + ' .err.on{display:block!important;}');
        r.push(P + ' .err::before{content:"⚠ "!important;}');

        /* 减少动态：尊重系统设置（motion.md） */
        r.push('@media (prefers-reduced-motion:reduce){' +
            P + ', ' + P + ' .box, ' + P + ' .btn{transition:none!important;}}');

        /* 小屏：贴底展开更像系统 sheet，且保证一屏能看完 */
        r.push('@media (max-width:420px){' +
            P + '{align-items:flex-end!important;padding:0!important;}' +
            P + ' .sheet{max-width:100%!important;max-height:92vh!important;' +
            'border-radius:18px 18px 0 0!important;padding-bottom:28px!important;}}');

        return r.join('\n');
    }

    /* ══════════════════════════════════════════════════════════
     * 渲染
     * ══════════════════════════════════════════════════════════ */

    const CONSENT_ITEMS = [
        {
            k: 'cookie',
            t: '读取并上传编程猫 / Pickcat 登录凭证',
            /* ★ 如实描述。原本文案写「不会上传 Cookie 原文」，
               但 background.js 确实会把 cookie 字符串 POST 到
               /api/codemao/auth/session —— 那句话是错的，会把用户骗着点同意。 */
            d: 'Cookie 会发送到 CodeChat 服务器，用来确认两个平台是否同一账号并签发登录状态。服务器不保存原文。'
        },
        {
            k: 'storage',
            t: '在本地保存设置',
            d: '主题、面板位置、2FA 状态存在你自己的浏览器里。'
        },
        {
            k: 'terms',
            t: '我已阅读并同意用户协议',
            d: ''
        }
    ];

    /**
     * 挂载设置面板。
     *
     * @param {HTMLElement} host 挂载容器
     * @param {object} opts
     *   opts.mode      'consent' | 'twofa'
     *   opts.consent   当前授权状态 {cookie,storage,terms} 布尔
     *   opts.hasPwd    是否已设置 2FA 密码
     *   opts.consented 是否已授权
     *   opts.onSubmit  (payload) => Promise|void
     *   opts.onSkip    跳过（仅当可以跳过时）
     *   opts.onClose   关闭
     * @returns {object} 实例
     */
    function mount(host, opts) {
        if (!host) return null;
        const o = opts || {};
        const mode = o.mode === 'twofa' ? 'twofa' : 'consent';

        /* 样式表：一次注入，挂在 document.head，避免随节点被移除反复重建 */
        const STYLE_ID = CLS + '-style';
        try {
            let st = document.getElementById(STYLE_ID);
            if (!st) {
                st = document.createElement('style');
                st.id = STYLE_ID;
                st.textContent = css();
                (document.head || document.documentElement).appendChild(st);
            }
        } catch (e) {}

        const wrap = document.createElement('div');
        wrap.id = CLS;
        wrap.setAttribute('role', 'dialog');
        wrap.setAttribute('aria-modal', 'true');

        const sheet = document.createElement('div');
        sheet.className = 'sheet';
        wrap.appendChild(sheet);

        /* ── 头部 ── */
        const h1 = document.createElement('div');
        h1.className = 'h1';
        const sub = document.createElement('div');
        sub.className = 'sub';

        if (mode === 'consent') {
            h1.textContent = '开始前，确认几件事';
            sub.textContent = '为了让扩展知道你是谁，需要使用你在编程猫和 Pickcat 的登录凭证。你可以随时在设置里修改。';
        } else {
            h1.textContent = o.hasPwd ? '保护你的账号' : '设置双重验证';
            sub.textContent = o.hasPwd
                ? '输入 2FA 密码后继续。'
                : '设置一个 8 位密码。以后修改账号设置时需要它。';
        }
        sheet.appendChild(h1);
        sheet.appendChild(sub);

        const inst = {
            wrap: wrap, sheet: sheet, mode: mode,
            state: { consent: {}, busy: false },
            els: {},
            destroy: function () {
                try { wrap.remove(); } catch (e) {}
            }
        };

        /* ── 内容 ── */
        if (mode === 'consent') {
            buildConsent(sheet, inst, o);
        } else {
            buildTwofa(sheet, inst, o);
        }

        /* 挂载 */
        try { host.appendChild(wrap); } catch (e) { return null; }

        /* Esc 关闭（仅允许跳过时） */
        inst._onKey = function (ev) {
            if (ev && ev.key === 'Escape' && !inst.state.busy && typeof o.onClose === 'function' && o.canClose) {
                o.onClose();
            }
        };
        try { document.addEventListener('keydown', inst._onKey, true); } catch (e) {}

        return inst;
    }

    /* ── 授权面板 ── */
    function buildConsent(sheet, inst, o) {
        const cur = Object.assign({ cookie: false, storage: false, terms: false }, o.consent || {});
        inst.state.consent = cur;

        const grp = document.createElement('div');
        grp.className = 'grp';
        grp.textContent = '需要的权限';
        sheet.appendChild(grp);

        const optEls = {};
        CONSENT_ITEMS.forEach(function (it) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'opt';
            btn.setAttribute('role', 'checkbox');
            btn.setAttribute('aria-checked', cur[it.k] ? 'true' : 'false');

            const box = document.createElement('span');
            box.className = 'box';
            box.setAttribute('aria-hidden', 'true');

            const tx = document.createElement('span');
            tx.className = 'otx';

            const t = document.createElement('span');
            t.className = 'ot';
            t.textContent = it.t;
            tx.appendChild(t);

            let dEl = null;
            if (it.d) {
                dEl = document.createElement('span');
                dEl.className = 'od';
                dEl.textContent = it.d;
                tx.appendChild(dEl);
            }
            /* 协议项：详情换成可点链接 */
            if (it.k === 'terms') {
                dEl = document.createElement('span');
                dEl.className = 'od';
                dEl.appendChild(document.createTextNode('查看 '));
                const a1 = document.createElement('a');
                a1.className = 'lnk';
                a1.href = 'https://codechat.codemao.64mowan.top/rules.html';
                a1.target = '_blank';
                a1.rel = 'noopener';
                a1.textContent = '使用规则';
                a1.addEventListener('click', function (ev) { ev.stopPropagation(); });
                dEl.appendChild(a1);
                dEl.appendChild(document.createTextNode(' 和 '));
                const a2 = document.createElement('a');
                a2.className = 'lnk';
                a2.href = 'https://codechat.codemao.64mowan.top/privacy.html';
                a2.target = '_blank';
                a2.rel = 'noopener';
                a2.textContent = '隐私政策';
                a2.addEventListener('click', function (ev) { ev.stopPropagation(); });
                dEl.appendChild(a2);
                tx.appendChild(dEl);
            }

            btn.appendChild(box);
            btn.appendChild(tx);

            btn.addEventListener('click', function () {
                if (inst.state.busy) return;
                const next = !(inst.state.consent[it.k]);
                inst.state.consent[it.k] = next;
                btn.setAttribute('aria-checked', next ? 'true' : 'false');
                syncPrimary();
            });

            optEls[it.k] = btn;
            sheet.appendChild(btn);
        });

        sheet.appendChild(document.createElement('div')).className = 'sep';

        const err = document.createElement('div');
        err.className = 'err';
        err.setAttribute('role', 'alert');

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn';
        btn.textContent = '同意并继续';
        btn.disabled = true;

        const skip = document.createElement('button');
        skip.type = 'button';
        skip.className = 'btn2';
        skip.textContent = '暂不开启，先看看';
        if (!o.canSkip) skip.style.display = 'none';

        sheet.appendChild(btn);
        sheet.appendChild(skip);
        sheet.appendChild(err);

        inst.els = { btn: btn, skip: skip, err: err, opts: optEls };

        function allChecked() {
            return CONSENT_ITEMS.every(function (it) { return !!inst.state.consent[it.k]; });
        }
        function syncPrimary() {
            const ok = allChecked();
            btn.disabled = !ok;
            /* 「同意并继续」在全部勾选后才变成可点的强调态 */
            btn.setAttribute('aria-disabled', ok ? 'false' : 'true');
            err.classList.remove('on');
        }
        syncPrimary();

        btn.addEventListener('click', function () {
            if (inst.state.busy || btn.disabled) return;
            inst.state.busy = true;
            btn.disabled = true;
            btn.textContent = '正在保存…';
            err.classList.remove('on');

            const payload = { consent: inst.state.consent };
            let ret;
            try { ret = (typeof o.onSubmit === 'function') ? o.onSubmit(payload) : null; }
            catch (e) { ret = Promise.reject(e); }

            Promise.resolve(ret).then(function (res) {
                inst.state.busy = false;
                if (res === false) {
                    btn.disabled = false;
                    btn.textContent = '同意并继续';
                    err.textContent = '保存失败，请重试';
                    err.classList.add('on');
                    return;
                }
                finish(inst);
            })['catch'](function (e) {
                inst.state.busy = false;
                btn.disabled = false;
                btn.textContent = '同意并继续';
                err.textContent = (e && e.message) || '保存失败，请重试';
                err.classList.add('on');
            });
        });

        skip.addEventListener('click', function () {
            if (inst.state.busy) return;
            if (typeof o.onSkip === 'function') { try { o.onSkip(); } catch (e) {} }
            finish(inst);
        });
    }

    /* ── 2FA 面板 ── */
    function buildTwofa(sheet, inst, o) {
        const hasPwd = !!o.hasPwd;

        const grp = document.createElement('div');
        grp.className = 'grp';
        grp.textContent = hasPwd ? '输入密码' : '设置密码';
        sheet.appendChild(grp);

        /* 8 位输入：视觉分格 + 一个透明输入框承接键盘/粘贴/自动填充 */
        const wrapIn = document.createElement('div');
        wrapIn.style.cssText = 'position:relative;display:flex;gap:7px;margin:0 0 4px;';

        const real = document.createElement('input');
        real.type = 'password';
        real.inputMode = 'text';
        real.maxLength = 8;
        real.autocomplete = 'off';
        real.setAttribute('aria-label', hasPwd ? '2FA 密码' : '设置 8 位 2FA 密码');
        real.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;' +
            'opacity:0;border:0;padding:0;margin:0;z-index:2;' +
            'font-size:16px;background:transparent;cursor:text;';

        const boxes = document.createElement('div');
        boxes.style.cssText = 'display:grid;grid-template-columns:repeat(8,1fr);' +
            'gap:7px;width:100%;';

        const cells = [];
        for (let i = 0; i < 8; i++) {
            const c = document.createElement('div');
            c.style.cssText = 'aspect-ratio:1/1.25;display:flex;align-items:center;' +
                'justify-content:center;border:1.5px solid #8e8e93;border-radius:10px;' +
                'background:#fff;font-family:inherit;font-size:19px;font-weight:600;' +
                'line-height:1;color:' + T.text + ';' +
                'transition:border-color .12s ease;pointer-events:none;box-sizing:border-box;';
            boxes.appendChild(c);
            cells.push(c);
        }

        wrapIn.appendChild(boxes);
        wrapIn.appendChild(real);
        sheet.appendChild(wrapIn);

        /* 确认密码（仅设置时） */
        let wrap2 = null, cells2 = null, real2 = null;
        if (!hasPwd) {
            const lbl = document.createElement('div');
            lbl.className = 'grp';
            lbl.textContent = '再输一次';
            lbl.style.marginTop = '16px';
            sheet.appendChild(lbl);

            wrap2 = document.createElement('div');
            wrap2.style.cssText = 'position:relative;display:flex;gap:7px;margin:0;';
            real2 = document.createElement('input');
            real2.type = 'password';
            real2.maxLength = 8;
            real2.autocomplete = 'off';
            real2.setAttribute('aria-label', '再次输入密码');
            real2.style.cssText = real.style.cssText;
            const boxes2 = document.createElement('div');
            boxes2.style.cssText = boxes.style.cssText;
            cells2 = [];
            for (let i = 0; i < 8; i++) {
                const c = document.createElement('div');
                c.style.cssText = cells[0].style.cssText;
                boxes2.appendChild(c);
                cells2.push(c);
            }
            wrap2.appendChild(boxes2);
            wrap2.appendChild(real2);
            sheet.appendChild(wrap2);
        }

        const err = document.createElement('div');
        err.className = 'err';
        err.setAttribute('role', 'alert');

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn';
        btn.textContent = hasPwd ? '继续' : '设置密码';
        btn.disabled = true;
        btn.style.marginTop = '20px';

        const cancel = document.createElement('button');
        cancel.type = 'button';
        cancel.className = 'btn2';
        cancel.textContent = '稍后再说';

        sheet.appendChild(btn);
        if (o.canClose) sheet.appendChild(cancel);
        sheet.appendChild(err);

        inst.els = { btn: btn, cancel: cancel, err: err, real: real, real2: real2 };

        function syncCells(v, cs) {
            for (let i = 0; i < cs.length; i++) {
                const ch = v[i] || '';
                cs[i].textContent = ch ? '●' : '';
                cs[i].style.borderColor = ch
                    ? (document.activeElement === real || document.activeElement === real2 ? T.accent : '#86868b')
                    : '#8e8e93';
            }
        }

        function current() { return String(real.value || ''); }
        function current2() { return real2 ? String(real2.value || '') : ''; }

        function syncPrimary() {
            const a = current();
            let ok = a.length === 8 && /^[A-Za-z0-9!?]{8}$/.test(a);
            if (!hasPwd) {
                ok = ok && current2().length === 8 && current2() === a;
            }
            btn.disabled = !ok;
            err.classList.remove('on');
        }

        /* 只允许合法字符，并在输入时刷新格子 */
        function onInput(ev) {
            const el = ev.target;
            el.value = String(el.value || '').replace(/[^A-Za-z0-9!?]/g, '').slice(0, 8);
            syncCells(el === real ? current() : current2(), el === real ? cells : cells2);
            syncPrimary();
        }

        real.addEventListener('input', onInput);
        real.addEventListener('focus', function () { syncCells(current(), cells); });
        real.addEventListener('blur', function () { syncCells(current(), cells); });
        if (real2) {
            real2.addEventListener('input', onInput);
            real2.addEventListener('focus', function () { syncCells(current2(), cells2); });
            real2.addEventListener('blur', function () { syncCells(current2(), cells2); });
        }

        /* 回车提交 */
        [real, real2].forEach(function (el) {
            if (!el) return;
            el.addEventListener('keydown', function (ev) {
                if (ev.key === 'Enter' && !btn.disabled) { ev.preventDefault(); btn.click(); }
            });
        });

        btn.addEventListener('click', function () {
            if (inst.state.busy || btn.disabled) return;
            inst.state.busy = true;
            btn.disabled = true;
            btn.textContent = hasPwd ? '验证中…' : '保存中…';
            err.classList.remove('on');

            const payload = { pwd: current() };
            let ret;
            try { ret = (typeof o.onSubmit === 'function') ? o.onSubmit(payload) : null; }
            catch (e) { ret = Promise.reject(e); }

            Promise.resolve(ret).then(function (res) {
                inst.state.busy = false;
                if (res && res.ok === false) {
                    btn.disabled = false;
                    btn.textContent = hasPwd ? '继续' : '设置密码';
                    err.textContent = res.msg || '验证失败，请重试';
                    err.classList.add('on');
                    try { real.value = ''; if (real2) real2.value = ''; syncCells('', cells); if (cells2) syncCells('', cells2); } catch (e) {}
                    return;
                }
                btn.classList.add('ok');
                btn.textContent = '✓ 已完成';
                setTimeout(function () { finish(inst); }, 900);
            })['catch'](function (e) {
                inst.state.busy = false;
                btn.disabled = false;
                btn.textContent = hasPwd ? '继续' : '设置密码';
                err.textContent = (e && e.message) || '验证失败，请重试';
                err.classList.add('on');
            });
        });

        if (o.canClose) {
            cancel.addEventListener('click', function () {
                if (inst.state.busy) return;
                if (typeof o.onSkip === 'function') { try { o.onSkip(); } catch (e) {} }
                finish(inst);
            });
        }

        /* 自动聚焦，减少一次点击 */
        setTimeout(function () { try { real.focus(); } catch (e) {} }, 60);
    }

    /* 淡出后销毁 */
    function finish(inst) {
        try {
            inst.wrap.classList.add('leaving');
            setTimeout(function () {
                try { inst.destroy(); } catch (e) {}
                try { document.removeEventListener('keydown', inst._onKey, true); } catch (e2) {}
            }, 200);
        } catch (e) {
            try { inst.destroy(); } catch (e2) {}
        }
    }

    root.__ccSet = { mount: mount, css: css, CLS: CLS, T: T };
})(typeof window !== 'undefined' ? window : globalThis);
