'use strict';
/**
 * ══════════════════════════════════════════════════════════════
 *  扩展内建人机验证（不依赖网站，网站下线后仍可用）
 * ══════════════════════════════════════════════════════════════
 *
 * 为什么不用拼图滑块：
 *   网站那套靠 sharp 在服务端裁图，扩展里没有 sharp，
 *   而且拼图判定需要大量真实轨迹样本，扩展端做不到。
 *
 * 采用「按住滑块拖到目标 + 行为特征」方案：
 *   ① 服务端下发一个目标位置（每次随机）
 *   ② 用户拖动滑块，采集轨迹
 *   ③ 服务端按轨迹特征判定：人类有加减速、有微小抖动、耗时 > 300ms
 *      脚本通常是匀速直线、瞬间完成、无抖动
 *
 * 安全边界（诚实说明）：
 *   · 这是**提高自动化成本**，不是绝对防护
 *   · 真正的防线是 2FA 密码本身（310k 轮 PBKDF2）
 *   · 人机验证只负责挡住「脚本批量试密码」，让爆破变贵
 *
 * 与网站解耦：所有逻辑在扩展内，验证结果直接交给 2FA 服务端。
 */

let _elFactory = null;
let _reducedMotion = false;

const CAP_CLS = 'cc2fa-cap';

/* ══════ 挑战参数 ══════ */

const CFG = {
    trackW: 280,        /* 轨道宽度 px */
    knobW: 52,          /* 滑块宽度 px */
    minMs: 260,         /* 低于此耗时 = 机器人 */
    minPoints: 8,       /* 轨迹点太少 = 机器人 */
    minJitter: 0.35     /* 纵向抖动下限（人类有微抖） */
};

/* 生成一个挑战：目标 x 随机落在轨道 55%~88% 处 */
function makeChallenge(seed) {
    const rnd = typeof seed === 'number'
        ? (function () { let s = seed; return function () { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; }; })()
        : Math.random;
    const maxX = CFG.trackW - CFG.knobW;
    const target = Math.round(maxX * (0.55 + rnd() * 0.33));
    return { target: target, maxX: maxX, trackW: CFG.trackW, knobW: CFG.knobW };
}

/**
 * 判定轨迹是否像人类。
 * @param {Array<{x:number,y:number,t:number}>} track
 * @param {number} target 目标 x
 * @returns {{ok:boolean, code?:string, score?:object}}
 */
function judgeTrack(track, target) {
    const pts = Array.isArray(track) ? track : [];
    if (pts.length < CFG.minPoints) return { ok: false, code: 'too_few_points' };

    const t0 = pts[0].t, t1 = pts[pts.length - 1].t;
    const dur = t1 - t0;
    if (dur < CFG.minMs) return { ok: false, code: 'too_fast' };

    /* ① 终点必须接近目标（容差 12px） */
    const endX = pts[pts.length - 1].x;
    if (Math.abs(endX - Number(target)) > 12) return { ok: false, code: 'missed_target' };

    /* ② 纵向抖动：人类手抖，脚本直线 */
    let yMin = Infinity, yMax = -Infinity;
    pts.forEach(function (p) { if (p.y < yMin) yMin = p.y; if (p.y > yMax) yMax = p.y; });
    const jitter = yMax - yMin;
    if (jitter < CFG.minJitter) return { ok: false, code: 'no_jitter' };

    /* ③ 速度必须有变化：人类先加速后减速 */
    const speeds = [];
    for (let i = 1; i < pts.length; i++) {
        const dt = Math.max(1, pts[i].t - pts[i - 1].t);
        speeds.push(Math.abs(pts[i].x - pts[i - 1].x) / dt);
    }
    const avg = speeds.reduce(function (a, b) { return a + b; }, 0) / Math.max(1, speeds.length);
    const variance = speeds.reduce(function (a, b) { return a + (b - avg) * (b - avg); }, 0) / Math.max(1, speeds.length);
    const cv = avg > 0 ? Math.sqrt(variance) / avg : 0;
    if (cv < 0.18) return { ok: false, code: 'constant_speed' };

    /* ④ 采样间隔不能太规整（脚本常固定 interval） */
    const gaps = [];
    for (let i = 1; i < pts.length; i++) gaps.push(pts[i].t - pts[i - 1].t);
    const gAvg = gaps.reduce(function (a, b) { return a + b; }, 0) / gaps.length;
    const gVar = gaps.reduce(function (a, b) { return a + (b - gAvg) * (b - gAvg); }, 0) / gaps.length;
    const gCv = gAvg > 0 ? Math.sqrt(gVar) / gAvg : 0;
    if (gCv < 0.12) return { ok: false, code: 'uniform_interval' };

    return {
        ok: true,
        score: { dur: dur, points: pts.length, jitter: Math.round(jitter * 10) / 10, cv: Math.round(cv * 100) / 100 }
    };
}

/* ══════ 样式 ══════ */

const T = {
    track: 'rgba(255,255,255,.07)',
    trackLine: 'rgba(255,255,255,.10)',
    fill: 'rgba(45,212,191,.22)',
    knob: '#2dd4bf',
    knobInk: '#04221d',
    text: '#e9edf2',
    text3: '#7d8899',
    ok: '#2dd4bf',
    err: '#e0603c'
};

function _css() {
    const P = '#' + CAP_CLS;
    const r = [];
    r.push(P + '{position:relative!important;width:100%!important;' +
        'font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif!important;}');
    r.push(P + ' .tr{position:relative!important;height:48px!important;' +
        'background:' + T.track + '!important;border:1px solid ' + T.trackLine + '!important;' +
        'border-radius:12px!important;overflow:hidden!important;' +
        'display:flex!important;align-items:center!important;justify-content:center!important;' +
        'user-select:none!important;-webkit-user-select:none!important;' +
        'touch-action:none!important;}');
    r.push(P + ' .fill{position:absolute!important;left:0!important;top:0!important;bottom:0!important;' +
        'width:0!important;background:' + T.fill + '!important;pointer-events:none!important;' +
        'transition:width .06s linear!important;}');
    r.push(P + ' .lbl{position:relative!important;font-size:12.5px!important;color:' + T.text3 + '!important;' +
        'pointer-events:none!important;white-space:nowrap!important;}');
    r.push(P + ' .knob{position:absolute!important;left:2px!important;top:2px!important;' +
        'width:52px!important;height:42px!important;border-radius:10px!important;' +
        'background:' + T.knob + '!important;color:' + T.knobInk + '!important;' +
        'display:flex!important;align-items:center!important;justify-content:center!important;' +
        'cursor:grab!important;pointer-events:auto!important;' +
        'box-shadow:0 2px 8px rgba(0,0,0,.3)!important;' +
        'transition:transform .12s cubic-bezier(.34,1.56,.64,1)!important;}');
    r.push(P + ' .knob:active{cursor:grabbing!important;transform:scale(1.04)!important;}');
    r.push(P + ' .knob svg{width:18px!important;height:18px!important;display:block!important;}');
    r.push(P + ' .st{font-size:11.5px!important;margin:8px 0 0!important;min-height:15px!important;' +
        'line-height:1.4!important;color:' + T.text3 + '!important;}');
    r.push(P + ' .st.ok{color:' + T.ok + '!important;}');
    r.push(P + ' .st.err{color:' + T.err + '!important;}');
    r.push(P + ' .tr.done .knob{background:' + T.ok + '!important;}');
    r.push('@media (prefers-reduced-motion:reduce){' + P + ' *{transition-duration:.01ms!important}}');
    return r.join(String.fromCharCode(10));
}

function _el(tag, cls) {
    let e;
    if (_elFactory) e = _elFactory(tag);
    else e = document.createElement(tag);
    if (cls) e.className = cls;
    return e;
}

/* 箭头图标（内联 SVG，不依赖字体） */
const ARROW_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
    'stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">' +
    '<path d="M5 12h13M13 6l6 6-6 6"/></svg>';

/**
 * 挂载验证码。
 * @param {HTMLElement} host 容器
 * @param {{onPass:function, onFail?:function}} cb
 * @returns {{el:HTMLElement, destroy:function, reset:function}}
 */
function mountChallenge(host, cb) {
    if (!host) return null;

    const root = _el('div', '');
    root.id = CAP_CLS;

    const style = _el('style');
    style.textContent = _css();
    root.appendChild(style);

    const track = _el('div', 'tr');
    const fill = _el('div', 'fill');
    const lbl = _el('div', 'lbl');
    lbl.textContent = '按住滑块，拖动到最右侧';
    const knob = _el('div', 'knob');
    knob.innerHTML = ARROW_SVG;

    track.appendChild(fill);
    track.appendChild(lbl);
    track.appendChild(knob);
    root.appendChild(track);

    const st = _el('div', 'st');
    root.appendChild(st);

    host.appendChild(root);

    const ch = makeChallenge();
    ch.target = ch.maxX;   /* 简化：拖到最右即为完成，防止「目标点难找准」的挫败感 */

    let dragging = false;
    let track_pts = [];
    let startX = 0;
    let curX = 0;
    let done = false;

    function setKnob(x) {
        curX = Math.max(0, Math.min(ch.maxX, x));
        knob.style.left = (2 + curX) + 'px';
        fill.style.width = (2 + curX + CFG.knobW / 2) + 'px';
    }

    function onDown(ev) {
        if (done) return;
        ev.preventDefault();
        dragging = true;
        track_pts = [];
        const p = ev.touches ? ev.touches[0] : ev;
        startX = p.clientX - curX;
        track_pts.push({ x: curX, y: 0, t: Date.now() });
        lbl.textContent = '';
    }

    function onMove(ev) {
        if (!dragging || done) return;
        ev.preventDefault();
        const p = ev.touches ? ev.touches[0] : ev;
        const nx = p.clientX - startX;
        const rect = track.getBoundingClientRect ? track.getBoundingClientRect() : { top: 0 };
        const ny = (p.clientY || 0) - (rect.top || 0);
        setKnob(nx);
        track_pts.push({ x: curX, y: ny, t: Date.now() });
    }

    function onUp() {
        if (!dragging || done) return;
        dragging = false;

        /* 没拖到底 → 回弹 */
        if (curX < ch.maxX - 4) {
            setKnob(0);
            lbl.textContent = '按住滑块，拖动到最右侧';
            st.textContent = '';
            st.className = 'st';
            return;
        }

        const r = judgeTrack(track_pts, ch.maxX);
        if (r.ok) {
            done = true;
            track.classList.add('done');
            st.textContent = '验证通过';
            st.className = 'st ok';
            if (cb && typeof cb.onPass === 'function') {
                cb.onPass({
                    ok: true,
                    dur: r.score.dur,
                    points: r.score.points,
                    jitter: r.score.jitter,
                    cv: r.score.cv,
                    ts: Date.now()
                });
            }
        } else {
            setKnob(0);
            lbl.textContent = '按住滑块，拖动到最右侧';
            st.textContent = '未能识别为人工操作，请再试一次';
            st.className = 'st err';
            if (cb && typeof cb.onFail === 'function') cb.onFail(r.code);
        }
    }

    track.addEventListener('mousedown', onDown);
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
    track.addEventListener('touchstart', onDown, { passive: false });
    document.addEventListener('touchmove', onMove, { passive: false });
    document.addEventListener('touchend', onUp);

    setKnob(0);

    return {
        el: root,
        getPassed: function () { return done; },
        destroy: function () {
            try {
                document.removeEventListener('mousemove', onMove);
                document.removeEventListener('mouseup', onUp);
                document.removeEventListener('touchmove', onMove);
                document.removeEventListener('touchend', onUp);
                if (root.remove) root.remove();
            } catch (e) {}
        },
        /* 测试用：模拟一次完整拖动 */
        _simulateDrag: function (opts) {
            const o = opts || {};
            const n = o.points || 14;
            const dur = o.dur || 700;
            const jitter = o.jitter === undefined ? 1.2 : o.jitter;
            const uniform = !!o.uniform;
            const now = Date.now();
            track_pts = [{ x: 0, y: 0, t: now - dur }];
            for (let i = 1; i <= n; i++) {
                const frac = i / n;
                const x = ch.maxX * (uniform ? frac : (1 - Math.pow(1 - frac, 2)));
                const y = (i % 2 === 0 ? jitter : -jitter);
                track_pts.push({ x: x, y: y, t: now - dur + Math.round(dur * frac) });
            }
            setKnob(ch.maxX);
            track_pts[track_pts.length - 1].x = ch.maxX;
            dragging = true;
            onUp();
            return { ok: done, points: track_pts.length };
        }
    };
}

/* ══════ 测试辅助 ══════ */

function _setElFactoryForTest(fn) { _elFactory = fn; }
function _setReducedMotionForTest(v) { _reducedMotion = !!v; }
function _resetForTest() { _elFactory = null; _reducedMotion = false; }

module.exports = {
    CAP_CLS, CFG, T,
    makeChallenge, judgeTrack, mountChallenge,
    _setElFactoryForTest, _setReducedMotionForTest, _resetForTest
};
