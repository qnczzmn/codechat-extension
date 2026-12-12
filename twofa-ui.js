'use strict';
/**
 * ══════════════════════════════════════════════════════════════
 *  2FA 面板 UI（Apple 风格）
 * ══════════════════════════════════════════════════════════════
 *
 * 设计依据（apple-design）
 *   liquid-glass.md › Where the material belongs
 *     「Don't use Liquid Glass in the content layer.」
 *     → 玻璃只用在遮罩这一层功能层，内容层不用
 *   accessibility.md › Vision
 *     → 输入框高 44px（点击区下限）、正文 12.5px、辅助 11px
 *     → 对比度 ≥ 4.5:1
 *   motion.md › Providing feedback
 *     「Aim for brevity and precision in feedback animations.」
 *     → 遮罩 220ms、卡片 300ms、页面切换 160/220ms
 *   entering-data.md › Best practices
 *     「Never prepopulate a password field.」→ 初始 value 必须为空
 *
 * 关键约束
 *   · 遮罩是面板的**后代**（position:absolute 相对面板），不是 body 直接子节点
 *   · 恢复码只渲染为 WebP，DOM 里不留明文；Canvas 失败必须回退
 *   · 改密码必须先过服务端验旧密码
 * ══════════════════════════════════════════════════════════════
 */

const _c = require('./twofa-crypto.js');
const _store = require('./twofa-store.js');
const _flow = require('./twofa-flow.js');

/* ── 可注入依赖（测试用） ── */
let _canvasFactory = null;      /* () => HTMLCanvasElement */
let _transport = null;          /* async (payload) => {ok, ...} */
let _reducedMotion = false;

const GATE_CLS = 'cc2fa';

/* ══════ 设计令牌 ══════ */

const T = {
    surface: 'rgba(248,249,251,.72)',
    blur: 'blur(22px) saturate(180%)',
    card: '#ffffff',
    text: '#111418',
    text2: '#4a525d',
    text3: '#6b7480',
    /* 强调色：苹果蓝。原来是青绿 #00b8a3，
       与授权面板 / 引导页的蓝色不一致（color.md：一色一义）。 */
    accent: '#0071e3',
    /* 悬停态：同一色相加深一档，不做色相跳变 */
    accentDeep: '#0059b3',
    accentInk: '#ffffff',
    danger: '#d93f26',
    line: 'rgba(0,0,0,.07)',
    field: '#f5f6f8',
    fieldLine: 'rgba(0,0,0,.09)',
    radius: '16px',
    ctrlH: '46px'

};

/* ══════ 恢复码 ══════ */

/** 生成 8 个恢复码（8 位，字符集与密码一致） */
function generateRecoveryCodes() {
    return _c.randomFromCharset(8 * 8).match(/.{8}/g).slice(0, 8);
}

/**
 * 把恢复码渲染成单张 WebP。
 * Canvas 不可用 / toBlob 失败 → 返回 null，调用方必须回退。
 */
function renderCodesToWebp(codes) {
    return new Promise((resolve) => {
        try {
            const cv = _canvasFactory ? _canvasFactory() : _defaultCanvas();
            if (!cv || typeof cv.getContext !== 'function') return resolve(null);

            const list = Array.isArray(codes) ? codes.slice() : [];
            if (!list.length) return resolve(null);

            /* 两列布局：8 个码 = 4 行 × 2 列，比一列紧凑得多 */
            const COLS = list.length > 4 ? 2 : 1;
            const ROWS = Math.ceil(list.length / COLS);

            const dpr = 2;
            const W = COLS === 2 ? 560 : 340;
            /* ★ 2026-12-11：去掉画布内的标题带与上下留白。
               用户要求「恢复码不要一眼看出来是图片，应与界面元素融为一体」。
               原来画布自带 #f5f5f7 顶带 + 标题 + 60px 下留白，
               插进卡片后就是「一张卡片里贴了另一张卡片」。
               现在画布只画码块本身，视觉上等同卡片内的原生网格。 */
            const padTop = 0;
            const padBottom = 0;
            const rowH = 44;
            const H = padTop + ROWS * rowH + padBottom;

            cv.width = W * dpr;
            cv.height = H * dpr;

            const ctx = cv.getContext('2d');
            if (!ctx) return resolve(null);

            /* ★ 透明背景：不画任何底色，让卡片自身的颜色透出来。
               这样图片在视觉上完全消失，只剩码块。 */
            ctx.clearRect(0, 0, cv.width, cv.height);

            /* 码：两列网格，等宽字体
               ★ 对称布局：左右留白 = 中间间隙 = 8px（与卡片内 gap:8px 原网格一致）。
               原来 x = col*colW 让左边缘贴死、右边空 12px，看起来偏。
               块宽由「总宽 - 两侧留白 - 间隙」反推，保证严格对称。 */
            const SIDE = 8;
            const GAP = 8;
            const bw = ((W - SIDE * 2) - GAP * (COLS - 1)) / COLS;
            const step = bw + GAP;
            const MONO = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

            list.forEach((code, idx) => {
                const col = idx % COLS;
                const row = Math.floor(idx / COLS);
                const x = SIDE + col * step;
                const y = padTop + row * rowH;

                /* 每个码的背景块 —— 与卡片内原生网格同色，无描边 */
                ctx.fillStyle = '#f5f5f7';
                const bh = rowH - 10;
                const r = 9 * dpr;
                /* 圆角矩形 */
                ctx.beginPath();
                ctx.moveTo((x) * dpr + r, y * dpr);
                ctx.lineTo((x + bw) * dpr - r, y * dpr);
                ctx.quadraticCurveTo((x + bw) * dpr, y * dpr, (x + bw) * dpr, y * dpr + r);
                ctx.lineTo((x + bw) * dpr, (y + bh) * dpr - r);
                ctx.quadraticCurveTo((x + bw) * dpr, (y + bh) * dpr, (x + bw) * dpr - r, (y + bh) * dpr);
                ctx.lineTo(x * dpr + r, (y + bh) * dpr);
                ctx.quadraticCurveTo(x * dpr, (y + bh) * dpr, x * dpr, (y + bh) * dpr - r);
                ctx.lineTo(x * dpr, y * dpr + r);
                ctx.quadraticCurveTo(x * dpr, y * dpr, x * dpr + r, y * dpr);
                ctx.closePath();
                ctx.fill();

                /* 码文字：深色，居中 */
                ctx.fillStyle = '#1d1d1f';
                ctx.font = '600 ' + (16 * dpr) + 'px ' + MONO;
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillText(String(code), (x + bw / 2) * dpr, (y + bh / 2) * dpr);
                ctx.textAlign = 'start';
                ctx.textBaseline = 'alphabetic';
            });

            if (typeof cv.toBlob !== 'function') return resolve(null);

            /* 优先 webp；不支持时退到 png，绝不因为格式问题丢码 */
            cv.toBlob(function (blob) {
                if (blob) return resolve(blob);
                try {
                    cv.toBlob(function (b2) { resolve(b2 || null); }, 'image/png');
                } catch (e2) { resolve(null); }
            }, 'image/webp', 0.95);
        } catch (e) {
            resolve(null);
        }
    });
}

function _defaultCanvas() {
    if (typeof document === 'undefined') return null;
    try { return document.createElement('canvas'); } catch (e) { return null; }
}

/**
 * 显示恢复码。
 * WebP 成功 → mode='webp'
 * 失败 → mode='fallback'，逐个显示并回调 onFallback（**绝不丢码**）
 */
async function showRecoveryCodes(panel, codes, opts) {
    const arr = Array.isArray(codes) ? codes.slice() : [];
    const blob = await renderCodesToWebp(arr);

    if (!blob) {
        /* 回退：逐个显示明文，要求用户确认已抄写 */
        if (opts && typeof opts.onFallback === 'function') {
            opts.onFallback(arr);
        }
        return { ok: true, mode: 'fallback', codes: arr.length };
    }
    return { ok: true, mode: 'webp', blob: blob, codes: arr.length };
}

/* ══════ 遮罩 ══════ */

/* 元素工厂：浏览器用 document，测试用注入的 _elFactory */
let _elFactory = null;

function _el(tag, cls) {
    if (_elFactory) {
        const e = _elFactory(tag);
        if (cls) e.className = cls;
        return e;
    }
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    return e;
}

function _css() {
    const P = '#' + GATE_CLS;
    const r = [];
    /* sel 以 # 开头 = 独立节点（不在 #cc2fa 内），直接用 */
    const add = (sel, body) => r.push((sel.charAt(0) === '#' ? sel : P + ' ' + sel) + '{' + body + '}');

    r.push(P + '{' +
        'position:absolute!important;inset:0!important;z-index:2147483000!important;' +
        'display:flex!important;align-items:center!important;justify-content:center!important;' +
        'background:' + T.surface + '!important;' +
        '-webkit-backdrop-filter:' + T.blur + '!important;backdrop-filter:' + T.blur + '!important;' +
        'border-radius:inherit!important;padding:18px!important;box-sizing:border-box!important;' +
        'animation:cc2faFade .18s ease-out both!important;}');
    r.push('@keyframes cc2faFade{from{opacity:0}to{opacity:1}}');
    r.push('@keyframes cc2faRise{from{opacity:0;transform:translateY(10px) scale(.99)}to{opacity:1;transform:none}}');
    r.push('@keyframes cc2faShake{0%,100%{transform:translateX(0)}20%,60%{transform:translateX(-5px)}40%,80%{transform:translateX(5px)}}');

    r.push(P + ' .c{' +
        'width:100%!important;max-width:352px!important;' +
        'background:' + T.card + '!important;' +
        'border:none!important;' +
        'border-radius:' + T.radius + '!important;' +
        'padding:22px 20px 24px!important;box-sizing:border-box!important;' +
        'box-shadow:0 1px 2px rgba(0,0,0,.04),0 12px 32px -8px rgba(0,0,0,.14)!important;' +
        'animation:cc2faRise .24s cubic-bezier(.22,.68,0,1) both!important;' +
        'font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text","Segoe UI",system-ui,sans-serif!important;' +
        '-webkit-font-smoothing:antialiased!important;}');

    add('.t', 'font-size:16px!important;font-weight:600!important;color:' + T.text + '!important;' +
        'margin:0 0 6px!important;line-height:1.35!important;letter-spacing:-.014em!important;');
    add('.d', 'font-size:13px!important;color:' + T.text3 + '!important;line-height:1.5!important;' +
        'margin:0 0 20px!important;font-weight:400!important;letter-spacing:-.002em!important;');

    /* ★ 2026-12-11：设置页的强制说明。
       意图：用户突然被要求设密码，需要知道「这是什么、为什么强制」。
       视觉上比 desc 稍轻（次要告知），不做红色警报——这是产品说明，不是错误。
       尺寸克制：72px 宽的文案在 352px 卡片里约 4 行，行高收到 1.55、
       上下 padding 收到 9px，避免把输入框和按钮挤出视野。 */
    add('.n', 'font-size:12px!important;color:' + T.text3 + '!important;line-height:1.55!important;' +
        'margin:0 0 18px!important;font-weight:400!important;letter-spacing:-.002em!important;' +
        'padding:9px 11px!important;border-radius:9px!important;' +
        'background:rgba(0,0,0,.026)!important;' +
        'border-left:2px solid rgba(0,113,227,.5)!important;');
    /* 设置页里 desc 与 notice 是连续两段，desc 的下边距要收掉，避免空隙过大 */
    add('.d + .n', 'margin-top:-12px!important;');

    r.push(P + ' .boxes{position:relative!important;display:flex!important;gap:4px!important;width:100%!important;}');
    r.push(P + ' input.real{' +
        'position:absolute!important;inset:0!important;width:100%!important;height:100%!important;' +
        'opacity:0!important;border:none!important;background:transparent!important;' +
        'pointer-events:auto!important;' +
        'color:transparent!important;-webkit-text-fill-color:transparent!important;' +
        'caret-color:transparent!important;font-size:1px!important;padding:0!important;margin:0!important;' +
        'outline:none!important;letter-spacing:0!important;z-index:2!important;cursor:text!important;' +
        'appearance:none!important;box-shadow:none!important;}');
    r.push(P + ' .bx{' +
        'flex:1 1 0!important;min-width:0!important;height:44px!important;' +
        'display:flex!important;align-items:center!important;justify-content:center!important;' +
        'background:' + T.field + '!important;' +
        'border:1.5px solid ' + T.fieldLine + '!important;' +
        'border-radius:9px!important;' +
        'font-size:17px!important;font-weight:600!important;' +
        'font-family:ui-monospace,SFMono-Regular,"SF Mono",Consolas,monospace!important;' +
        'color:' + T.text + '!important;line-height:1!important;' +
        'transition:border-color .15s ease,background .15s ease,box-shadow .15s ease!important;' +
        'box-sizing:border-box!important;pointer-events:none!important;user-select:none!important;}');
    r.push(P + ' .bx.cur{background:#ffffff!important;border-color:' + T.accent + '!important;' +
        'box-shadow:0 0 0 3px rgba(0,184,163,.13)!important;}');
    r.push(P + ' .bx.on{background:#ffffff!important;border-color:rgba(0,0,0,.16)!important;}');
    r.push(P + ' .boxes.bad .bx{border-color:' + T.danger + '!important;background:#fef4f2!important;}');
    r.push(P + ' .boxes.bad{animation:cc2faShake .32s ease!important;}');

    r.push(P + ' button.b{' +
        'display:block!important;width:100%!important;height:' + T.ctrlH + '!important;' +
        'margin:20px 0 0!important;padding:0!important;box-sizing:border-box!important;' +
        'background:' + T.accent + '!important;color:' + T.accentInk + '!important;' +
        'border:none!important;border-radius:11px!important;cursor:pointer!important;' +
        'font-size:15px!important;font-weight:600!important;font-family:inherit!important;' +
        'letter-spacing:-.006em!important;' +
        'transition:transform .16s cubic-bezier(.34,1.4,.64,1),background .14s ease,opacity .14s ease!important;}' +
        /* ★ 悬停用强调色加深，不与主色跳变（color.md：一色一义）。
           原来硬编码 #00a390（青绿），按钮平时蓝、悬停变绿 —— 视觉上像两个控件。 */
        P + ' button.b:hover{background:' + (T.accentDeep || T.accent) + '!important;}' +
        P + ' button.b:active{transform:scale(.982)!important;background:#009684!important;}' +
        P + ' button.b[disabled]{opacity:.34!important;cursor:default!important;transform:none!important;}');

    r.push(P + ' button.s{' +
        'display:block!important;width:100%!important;height:40px!important;margin:6px 0 0!important;' +
        'padding:0!important;background:transparent!important;border:none!important;' +
        'border-radius:9px!important;color:' + T.text3 + '!important;font-size:13px!important;' +
        'font-family:inherit!important;cursor:pointer!important;' +
        'transition:color .13s ease,background .13s ease!important;}' +
        P + ' button.s:hover{color:' + T.text + '!important;background:rgba(0,0,0,.035)!important;}');

    add('a.l', 'display:block!important;text-align:center!important;font-size:13px!important;' +
        'color:' + T.text3 + '!important;margin-top:10px!important;cursor:pointer!important;' +
        'text-decoration:none!important;background:none!important;border:none!important;' +
        'transition:color .13s ease!important;');
    r.push(P + ' a.l:hover{color:' + T.text + '!important;}');

    add('.e', 'font-size:12.5px!important;color:' + T.danger + '!important;min-height:0!important;' +
        'margin:0!important;line-height:1.45!important;font-weight:450!important;');
    r.push(P + ' .e:not(:empty){margin:10px 0 0!important;}');

    add('.h', 'font-size:11.5px!important;color:#8a929c!important;line-height:1.6!important;' +
        'margin:22px 0 0!important;padding-top:16px!important;' +
        'border-top:1px solid ' + T.line + '!important;font-weight:400!important;');

    /* == 风控提示条 ==
       apple-design / color.md › Avoid using the same color to mean different things
         → 用一组语义变量，颜色只在 _css() 这一处定义。
       accessibility.md › Contrast
         → 正文 #3a3a3c on #f5f5f7 ≈ 9.4:1（远超 4.5:1 要求）。
       writing.md › Write clear error messages
         → 中性灰底 + 中性字，不制造「红色警报」的过度情绪；
           真正的操作指引由标题/说明承担。

       ★ 位置：必须与标题、输入框同在白色卡片 .c 内。
         之前插在聊天面板顶层 → 被 flex 压成窄条、文字竖排。 */
    r.push(P + '{' +
        '--cc2fa-risk-bg:#f5f5f7;' +
        '--cc2fa-risk-line:rgba(0,0,0,.07);' +
        '--cc2fa-risk-text:#3a3a3c;' +
        '--cc2fa-risk-icon:#8a8a8e;}');
    r.push(P + ' .cc2fa-risk{' +
        'display:flex!important;align-items:flex-start!important;gap:8px!important;' +
        'width:100%!important;max-width:100%!important;box-sizing:border-box!important;' +
        'margin:0 0 16px!important;padding:10px 12px!important;' +
        'background:var(--cc2fa-risk-bg,#f5f5f7)!important;' +
        'border:1px solid var(--cc2fa-risk-line,rgba(0,0,0,.07))!important;' +
        'border-radius:10px!important;' +
        'font-size:12.5px!important;line-height:1.5!important;font-weight:400!important;' +
        'color:var(--cc2fa-risk-text,#3a3a3c)!important;' +
        'white-space:normal!important;word-break:normal!important;' +
        'overflow-wrap:break-word!important;text-align:left!important;}');
    r.push(P + ' .cc2fa-risk svg{flex:0 0 auto!important;margin-top:1px!important;' +
        'color:var(--cc2fa-risk-icon,#8a8a8e)!important;}');
    r.push(P + ' .cc2fa-risk span{flex:1 1 auto!important;min-width:0!important;' +
        'white-space:normal!important;}');

    /* == 验证码层 ==
       apple-design / liquid-glass.md / Where the material belongs:
       "Differentiate controls from content." --
       这一层是功能层（覆盖在内容上的模态面），用材质；但不再加边框、
       不再套第二层容器 -- 那正是「一层一层的框」的来源。 */
    /* ══ 人机验证弹层：可过渡的出现/消失 ══
       display 无法过渡，所以用 opacity + transform + visibility。
       visibility 必须一起过渡，否则隐藏状态下仍会拦截点击。 */
    add('#cc2fa-cap',
        'position:absolute!important;inset:0!important;z-index:30!important;' +
        'display:flex!important;' +
        'align-items:center!important;justify-content:center!important;' +
        'opacity:0!important;visibility:hidden!important;' +
        'transform:translateY(10px) scale(.985)!important;' +
        'pointer-events:none!important;' +
        'transition:opacity .22s cubic-bezier(.32,.72,0,1),' +
        'transform .22s cubic-bezier(.32,.72,0,1),' +
        'visibility 0s linear .22s!important;');
    add('#cc2fa-cap.on',
        'opacity:1!important;visibility:visible!important;' +
        'transform:translateY(0) scale(1)!important;' +
        'pointer-events:auto!important;' +
        'transition:opacity .22s cubic-bezier(.32,.72,0,1),' +
        'transform .22s cubic-bezier(.32,.72,0,1),' +
        'visibility 0s linear 0s!important;');
    /* 退出时更快一点（160ms），符合系统「退比进快」的手感 */
    add('#cc2fa-cap.leaving',
        'opacity:0!important;visibility:hidden!important;' +
        'transform:translateY(6px) scale(.99)!important;' +
        'pointer-events:none!important;' +
        'transition:opacity .16s ease-out,transform .16s ease-out,' +
        'visibility 0s linear .16s!important;');
    /* 尊重系统的减少动态设置 */
    add('#cc2fa-cap, #cc2fa-cap.on, #cc2fa-cap.leaving',
        'transform:none!important;');
    add('#cc2fa-cap', 'position:absolute!important;inset:0!important;z-index:30!important;' +
        'display:none!important;' +
        /* ★ 性能：不做 backdrop-filter。
           全屏模糊每帧重算一次就能吃掉 GPU，两层叠加直接掉帧，
           而掉帧会让 mousemove 被合并 → 轨迹变形 → 验证必失败。 */
        'background:#ffffff!important;' +
        'border:none!important;border-radius:inherit!important;' +
        'padding:0!important;box-sizing:border-box!important;' +
        'overflow-y:auto!important;' +
        'align-items:center!important;justify-content:center!important;' +
        'min-height:440px!important;max-height:100%!important;');
    r.push('#' + GATE_CLS + '-cap.on{display:flex!important;}');
    /* 验证码覆盖满整个 gate 时，底下的模糊算了也看不见 —— 直接关掉省 GPU */

    r.push('#' + GATE_CLS + ':has(#' + GATE_CLS + '-cap.on){' +
        '-webkit-backdrop-filter:none!important;backdrop-filter:none!important;' +
        'background:rgba(255,255,255,.94)!important;}');

    /* ══ 成功态过渡 ══
       原来验证通过后遮罩 600ms 直接消失，用户刚看到「通过」界面就没了，
       会误以为出错。这里给一个明确的完成反馈 + 淡出动画：
         1. 按钮变「✓ 已完成」（绿色，禁用）
         2. 停留约 0.95s 让用户看清
         3. 加 .leaving → 260ms 淡出上浮，再真正卸载 */
    r.push('#' + GATE_CLS + ' .cc2fa-ok{color:#0071e3!important;}');
    r.push('#' + GATE_CLS + ' button.' + GATE_CLS + '-ok{background:#0071e3!important;}');
    /* ★ 显式给起点，否则 transition 没有可插值的初始值，动画不触发 */
    r.push('#' + GATE_CLS + '{opacity:1!important;transform:none;' +
        'transition:opacity .26s cubic-bezier(.4,0,.2,1),' +
        'transform .26s cubic-bezier(.4,0,.2,1);}');
    /* ★ 用 animation 而不是纯 transition：
       transition 在元素被移除/被其他规则重排时会直接跳变，
       表现为「生硬消失、看不到过渡」。animation 一旦开始就跑完。 */
    r.push('@keyframes cc2fa-out{' +
        'from{opacity:1;transform:translateY(0) scale(1);}' +
        'to{opacity:0;transform:translateY(-8px) scale(.985);}}');
    r.push('#' + GATE_CLS + '.leaving{' +
        'animation:cc2fa-out .26s cubic-bezier(.4,0,.2,1) forwards!important;' +
        'pointer-events:none!important;}');
    r.push('@media (prefers-reduced-motion:reduce){' +
        '#' + GATE_CLS + '-cap{transition:opacity .12s linear!important;transform:none!important;}' +
        '#' + GATE_CLS + '-cap.on{transition:opacity .12s linear!important;transform:none!important;}' +
        '#' + GATE_CLS + '{transition:none!important;}' +
        '#' + GATE_CLS + '.leaving{animation-duration:.12s!important;' +
        'animation-name:cc2fa-out!important;}}');
    /* 成功态：按钮变绿 + 轻微「按下再弹起」的反馈，让用户明确看到成功 */
    r.push('@keyframes cc2fa-pop{0%{transform:scale(1);}50%{transform:scale(1.04);}100%{transform:scale(1);}}');
    r.push('#' + GATE_CLS + ' button.' + GATE_CLS + '-ok{animation:cc2fa-pop .34s ease-out;' +
        'background:#0071e3!important;color:#fff!important;border-color:transparent!important;}');
    /* 验证码容器必须有确定高度，否则 Shadow DOM 里的内容塌成 0 */
    /* 验证码容器：必须给足高度，否则 Shadow DOM 内容塌成 0 */
    /* 内层：居中、可缩、不溢出 */
    add('#cc2fa-cap > div', 'display:flex!important;align-items:center!important;justify-content:center!important;' +
        'width:100%!important;max-width:100%!important;margin:0 auto!important;' +
        'border:none!important;background:transparent!important;overflow:visible!important;');

    r.push('@media (prefers-reduced-motion:reduce){' +
        P + ',' + P + ' .c,' + P + ' .boxes.bad{animation-duration:.01ms!important}' +
        P + ' .bx,' + P + ' button.b{transition-duration:.01ms!important}}');

    return r.join(String.fromCharCode(10));
}

function mountGate(panel, state) {
    if (!panel) return null;
    unmountGate(panel);
    if (state === 'unlocked') return null;

    const isSetup = (state === 'need_setup');

    const gate = _el('div', '');
    gate.id = GATE_CLS;

    const style = _el('style');
    style.textContent = _css();
    gate.appendChild(style);

    const card = _el('div', 'c');

    const title = _el('div', 't');
    const desc = _el('div', 'd');
    const isConfirm = (state === 'confirm');
    if (isConfirm) {
        title.textContent = '再输一次';
        desc.textContent = '确认刚才设置的密码，避免输错后进不来';
    } else if (isSetup) {
        title.textContent = '设置双重验证密码';
        desc.textContent = '8 位，可用大小写字母、数字与 ! ?';

        /* ★ 2026-12-11 用户要求：明确告知这是强制性的新功能。
           单独一段、比 desc 略重，说明"为什么突然要我设密码"。 */
        const notice = _el('div', 'n');
        notice.textContent = '从新版本开始后，CodeChat 将会提供双重身份验证(2FA)功能以提升你的账号安全性。该设置为强制性，请设置密码以继续安全使用CodeChat';
        card.appendChild(title);
        card.appendChild(desc);
        card.appendChild(notice);
    } else {
        title.textContent = '验证身份';
        desc.textContent = '输入双重验证密码以证明你是本人';
    }
    if (!isSetup) {
        card.appendChild(title);
        card.appendChild(desc);
    }

    /* 8 格：隐藏 input 承载真实值，格子只做展示 */
    const boxes = _el('div', 'boxes');
    const real = _el('input', 'real');
    real.setAttribute('type', 'password');
    real.setAttribute('maxlength', '8');
    real.setAttribute('autocomplete', 'off');
    real.setAttribute('autocorrect', 'off');
    real.setAttribute('spellcheck', 'false');
    real.setAttribute('inputmode', 'text');
    real.value = '';

    const cells = [];
    for (let k = 0; k < 8; k++) {
        const bx = _el('div', 'bx');
        cells.push(bx);
        boxes.appendChild(bx);
    }
    boxes.appendChild(real);
    card.appendChild(boxes);

    function sync() {
        const v = String(real.value || '');
        for (let k = 0; k < 8; k++) {
            const ch = v.charAt(k) || '';
            cells[k].textContent = ch ? '\u2022' : '';
            if (ch) cells[k].classList.add('on'); else cells[k].classList.remove('on');
            if (k === v.length) cells[k].classList.add('cur'); else cells[k].classList.remove('cur');
        }
        boxes.classList.remove('bad');
    }
    sync();

    real.oninput = sync;
    real.onfocus = sync;
    real.onblur = function () { for (let k = 0; k < 8; k++) cells[k].classList.remove('cur'); };
    boxes.onclick = function (ev) {
        try { ev.preventDefault(); real.focus(); } catch (e) {}
    };
    real.onkeydown = function (ev) {
        /* ★ 退格必须能删：显式处理，避免被页面或输入法吞掉 */
        if (ev.key === 'Backspace') {
            if (!real.value) return;          /* 已空：不拦（让默认行为走） */
            ev.preventDefault();
            real.value = real.value.slice(0, -1);
            sync();
            return;
        }
        if (ev.key === 'Delete') {
            if (!real.value) return;
            ev.preventDefault();
            real.value = '';
            sync();
            return;
        }
        if (ev.key === 'Enter') {
            ev.preventDefault();
            try { btn.click(); } catch (e) {}
            return;
        }
        /* 只允许合法字符，且不超过 8 位 */
        if (ev.key.length === 1) {
            var ok = /[A-Za-z0-9!?]/.test(ev.key);
            if (!ok) { ev.preventDefault(); return; }
            if (real.value.length >= 8) { ev.preventDefault(); return; }
            ev.preventDefault();
            real.value = (real.value + ev.key).slice(0, 8);
            sync();
        }
    };

    const err = _el('div', 'e');
    card.appendChild(err);

    const btn = _el('button', 'b');
    btn.textContent = isConfirm ? '确认' : (isSetup ? '设置密码' : '继续');
    card.appendChild(btn);

    /* 只有验证态才有「忘记密码」—— 设置/确认阶段还没有密码可忘 */
    let forgot = null;
    if (!isSetup && !isConfirm) {
        forgot = _el('a', 'l');
        forgot.textContent = '我忘记密码了';
        forgot.setAttribute('href', '#');
        card.appendChild(forgot);
    }

    if (isSetup) {
        const hint = _el('div', 'h');
        hint.textContent = '记不住密码？如果您在本台设备上保持一定频率的活跃，扩展不会让您频繁输入密码。';
        card.appendChild(hint);
    }

    const capBox = _el('div', 'cap');
    capBox.id = GATE_CLS + '-cap';
    const capFrame = _el('div', '');
    capBox.appendChild(capFrame);
    /* ★ 验证码是整页设计，它需要一个有确定尺寸的容器。
       挂到 body 上、position:fixed 覆盖全屏 —— 这样不依赖任何父元素高度，
       也不可能因为卡片布局而塌成 0。 */
    /* 挂到 gate 内 —— gate 是 position:absolute;inset:0 的遮罩，
       capBox 用 absolute 撑满它，圆角和模糊都在，不会变成整页白板。 */
    gate.appendChild(capBox);

    gate.appendChild(card);
    panel.appendChild(gate);

    try { real.focus(); } catch (e) {}

    return {
        gate: gate, card: card,
        /* ★ title / desc 必须导出：
           恢复码步骤要改标题，不导出就会静默失败，
           表现为「旧标题 + 旧格子全部残留」。 */
        title: title, desc: desc,
        input: real, cells: cells, boxes: boxes,
        btn: btn, err: err, forgot: forgot,
        capBox: capBox, capFrame: capFrame,
        syncBoxes: sync,
        isConfirm: isConfirm,
        state: state
    };
}


function unmountGate(panel) {
    if (!panel) return;
    try {
        const one = panel.querySelector('#' + GATE_CLS);
        if (one && one.remove) one.remove();
        /* capBox 挂在 panel 上（不是 gate 内），单独清一次 ——
           否则切到确认页后旧的验证码层会残留 */
        const cap = panel.querySelector('#' + GATE_CLS + '-cap');
        if (cap && cap.remove) cap.remove();
    } catch (e) {}
}

/* ══════ 页面切换过渡 ══════ */

/**
 * 返回两个页面切换用的 CSS。
 * reduced-motion 时只做淡入淡出，不做位移。
 */
function transitionCss(from, to) {
    if (_reducedMotion) {
        return 'opacity 0.20s ease;';
    }
    /* 正常：旧页左移淡出、新页右移淡入 */
    return 'opacity 0.20s ease, transform 0.22s cubic-bezier(.32,.72,0,1); translate: 8px 0;';
}

/* ══════ 改密码 ══════ */

/**
 * 改密码：本地先验格式，服务端验旧密码。
 */
async function changePassword(args) {
    const oldPwd = String((args && args.oldPwd) || '');
    const newPwd = String((args && args.newPwd) || '');

    /* 新密码格式本地先挡 —— 不发无意义请求 */
    if (!_c.validatePassword(newPwd).ok) {
        return { ok: false, code: 'bad_password_format' };
    }

    let res;
    try {
        const tr = _transport || _defaultTransport();
        res = await tr({ action: 'change', oldPwd: oldPwd, newPwd: newPwd });
    } catch (e) {
        return { ok: false, code: 'network' };
    }
    if (!res || !res.ok) return { ok: false, code: (res && res.code) || 'rejected' };

    /* ★ 2026-12-12：改密码后服务端会作废旧恢复码并下发新码。
       这里必须把明文透传出去 —— 这是用户唯一一次看到新码的机会。
       （用户要求：恢复码只能在改密/作废后由服务端重新生成） */
    return {
        ok: true,
        recoveryCodes: Array.isArray(res.recoveryCodes) ? res.recoveryCodes : [],
        recoveryLeft: Number(res.recoveryLeft) || 0
    };
}

function _defaultTransport() {
    return async function (payload) {
        const r = await fetch('/api/cc/twofa/password', {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
        try { return await r.json(); } catch (e) { return { ok: false, code: 'bad_response' }; }
    };
}

/* ══════ 音效（复用人机验证成功音） ══════ */

let _audioCtx = null;
const SND_OK_B64 = (typeof CC_SND_OK_B64 === 'string') ? CC_SND_OK_B64 : '';

function playSuccessSound() {
    try {
        if (!SND_OK_B64) return;
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        if (!_audioCtx) _audioCtx = new AC();
        const ctx = _audioCtx;
        if (ctx.state === 'suspended') ctx.resume();
        const bin = atob(SND_OK_B64);
        const buf = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
        ctx.decodeAudioData(buf.buffer.slice(0), function (audioBuf) {
            const src = ctx.createBufferSource();
            const gain = ctx.createGain();
            src.buffer = audioBuf;
            gain.gain.value = 0.35;
            src.connect(gain);
            gain.connect(ctx.destination);
            src.start(0);
        }, function () {});
    } catch (e) {}
}

/* ══════ 测试辅助 ══════ */

function _setCanvasForTest(v) { _canvasFactory = (v === null) ? (() => null) : (() => v); }
/** 测试用：注入元素工厂，让 mountGate 产出与 panel 同类型的节点 */
function _setElFactoryForTest(fn) { _elFactory = fn; }
function _setTransportForTest(fn) { _transport = fn; }
function _setReducedMotionForTest(v) { _reducedMotion = !!v; }
function _resetForTest() {
    _elFactory = null;
    _canvasFactory = null;
    _transport = null;
    _reducedMotion = false;
}

/* 预览用：在任意容器渲染卡片 */
function previewInto(host, state) {
    const fake = { appendChild: function (n) { host.appendChild(n); return n; } };
    return mountGate(fake, state || 'need_setup');
}

module.exports = {
    previewInto: previewInto,
    GATE_CLS, T,
    generateRecoveryCodes, renderCodesToWebp, showRecoveryCodes,
    mountGate, unmountGate,
    transitionCss, changePassword, playSuccessSound,
    _setCanvasForTest, _setTransportForTest, _setReducedMotionForTest, _setElFactoryForTest, _resetForTest
};
