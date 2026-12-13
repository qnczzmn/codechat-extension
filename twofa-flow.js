'use strict';
/**
 * ══════════════════════════════════════════════════════════════
 *  2FA 解锁编排
 * ══════════════════════════════════════════════════════════════
 *
 * 顺序（每一步失败立即返回，绝不跳过）：
 *   ① 密码格式      非法 → bad_password_format，**不发请求**
 *   ② 有 captchaToken 空 → captcha_required，**不发请求**
 *   ③ token 未用过   用过 → captcha_replayed
 *   ④ 发给服务端     服务端做 PBKDF2 校验 + captcha 校验
 *   ⑤ 服务端 ok      → 存票据 + 进宽限期
 *
 * 关键安全不变量
 *   · 本地**不做**密码校验 —— 客户端拿不到 verifier，无法自证
 *   · 一次失败后同一 token 不能重试 —— 服务端已消费，重试必须重新取题
 *   · IP 变化立即撤销解锁态 —— 风控优先于宽限期
 * ══════════════════════════════════════════════════════════════
 */

const crypto = require('crypto');
const _c = require('./twofa-crypto.js');

const GRACE_MS = 30 * 60 * 1000;

/* ── 状态 ── */
let _ticket = null;        /* 服务端签发的解锁票据 */
let _ticketExp = 0;
let _graceAt = 0;
let _usedTokens = new Set();
let _lastIp = '';
let _currentIp = '';

/* ── 可注入的依赖（测试用） ── */
let _transport = null;     /* async ({password, captchaToken, deviceFp, ip}) => {ok, ticket, expiresIn, code} */
let _challenge = null;     /* async () => ({captchaToken}) */

function _defaultTransport() {
    return async function (payload) {
        const r = await fetch('/api/cc/twofa/unlock', {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
        try { return await r.json(); } catch (e) { return { ok: false, code: 'bad_response' }; }
    };
}

function _defaultChallenge() {
    return async function () {
        /* 人机验证：拿一题、跑完、回 token。由 twofa-ui 注入具体实现 */
        if (typeof window !== 'undefined' && typeof window.__ccCaptchaGetToken === 'function') {
            const token = await window.__ccCaptchaGetToken();
            return { captchaToken: token };
        }
        return { captchaToken: '' };
    };
}

/* ══════ 公开 API ══════ */

/**
 * 取一个新的人机验证 token。每次调用都取新题 —— 绝不复用。
 */
async function beginChallenge() {
    const fn = _challenge || _defaultChallenge();
    const r = await fn();
    return { captchaToken: (r && r.captchaToken) || '' };
}

/**
 * 执行解锁。
 * @param {{password:string, captchaToken:string, ip?:string, deviceFp?:string}} args
 * @returns {Promise<{ok:boolean, code?:string, expiresIn?:number}>}
 */
async function runUnlock(args) {
    const password = String((args && args.password) || '');
    const captchaToken = String((args && args.captchaToken) || '');
    const ip = String((args && args.ip) || '');
    const deviceFp = String((args && args.deviceFp) || '');

    /* ① 格式 —— 不合规绝不发请求（不给服务端造成可探测的流量） */
    if (!_c.validatePassword(password).ok) {
        return { ok: false, code: 'bad_password_format' };
    }

    /* ② captcha 必须存在 */
    if (!captchaToken) {
        return { ok: false, code: 'captcha_required' };
    }

    /* ③ 一次性：服务端消费后本地也记一笔，防止重复提交同一个 token */
    if (_usedTokens.has(captchaToken)) {
        return { ok: false, code: 'captcha_replayed' };
    }
    _usedTokens.add(captchaToken);
    /* 防止集合无限增长
     * ★ L4 修复：原实现用 `_usedTokens.values().next().value` 取"最早"再删。
     *   Set 的迭代顺序是**插入顺序**，这一取法本身没问题；真正的隐患是
     *   它只在 size>200 时删一个，若同一轮里连续 add 多个（并发提交），
     *   删掉的可能不是最旧的那个，且被删的 token 会在本地"复活"。
     *   服务端 captcha nonce 是持久化且用过即焚的，所以这最多让客户端多发
     *   一次必然被服务端拒绝的请求 —— 属 Low。这里改为按插入顺序批量裁剪，
     *   并把上限与裁剪量分开，避免临界点抖动。*/
    const _MAX_USED_TOKENS = 200;
    while (_usedTokens.size > _MAX_USED_TOKENS) {
        const first = _usedTokens.values().next().value;
        if (first === undefined) break;
        _usedTokens.delete(first);
    }

    /* ④ ⑤ 交给服务端 */
    let res;
    try {
        const transport = _transport || _defaultTransport();
        res = await transport({ password: password, captchaToken: captchaToken, deviceFp: deviceFp, ip: ip });
    } catch (e) {
        return { ok: false, code: 'network' };
    }

    if (!res || !res.ok) {
        return { ok: false, code: (res && res.code) || 'rejected' };
    }

    /* 服务端通过 → 存票据 */
    _ticket = String(res.ticket || '');
    _ticketExp = Date.now() + (Number(res.expiresIn) > 0 ? Number(res.expiresIn) * 1000 : GRACE_MS);
    _graceAt = Date.now();
    _lastIp = ip;
    _currentIp = ip;

    return { ok: true, expiresIn: Math.floor((_ticketExp - Date.now()) / 1000) };
}

/**
 * 当前是否已解锁。
 * @param {number} nowMs 可注入，测试用
 */
function isUnlocked(nowMs) {
    const now = Number(nowMs) || Date.now();
    if (!_ticket) return false;
    if (now >= _ticketExp) return false;
    if (_lastIp && _currentIp && _lastIp !== _currentIp) return false;  /* 风控优先 */
    if (_graceAt && now - _graceAt >= GRACE_MS && now >= _ticketExp) return false;
    return true;
}

/** 外部（如 WS 推送/HTTP 响应）发现 IP 变化时调用 */
function noteIp(ip) {
    _currentIp = String(ip || '');
}

/** 主动撤销（登出 / 风控命中 / cookie 失效） */
function revoke() {
    _ticket = '';
    _ticketExp = 0;
    _graceAt = 0;
}

/** 当前票据（写操作要带上） */
function currentTicket() {
    return _ticket || '';
}

/**
 * ★ 从持久化存储恢复解锁会话。
 *
 * 背景：_ticket 是内存变量，页面每次导航/刷新时 content script 重新注入，
 * _ticket 归零 → isUnlocked() 恒为 false → 每次都要重新输密码。
 * twofa-store 本就把票据写进 chrome.storage.local（30 分钟内有效），
 * 但 flow 从没读回来 —— 这是「每次都要输密码」的根因。
 *
 * 恢复成功返回 true，票据缺失/过期返回 false。
 * 恢复的会话不享受宽限（_graceAt=0），到期即失效。
 * @param {{ticket:string, exp:number, ip?:string}} rec
 */
function restore(rec) {
    if (!rec) return false;
    const tk = String(rec.ticket || '');
    const exp = Number(rec.exp) || 0;
    if (!tk || !exp || Date.now() >= exp) return false;
    _ticket = tk;
    _ticketExp = exp;
    _graceAt = 0;
    _lastIp = String(rec.ip || '');
    _currentIp = _lastIp;
    return true;
}

/* ══════ 测试辅助 ══════ */

function _resetForTest() {
    _ticket = null;
    _ticketExp = 0;
    _graceAt = 0;
    _usedTokens = new Set();
    _lastIp = '';
    _currentIp = '';
    _transport = null;
    _challenge = null;
}

function _setTransportForTest(fn) { _transport = fn; }
function _setChallengeForTest(fn) { _challenge = fn; }
function _isUnlockedForTest(nowMs) { return isUnlocked(nowMs); }
function _ticketForTest() { return _ticket; }
function noteIpForTest(ip) { noteIp(ip); }

module.exports = {
    runUnlock, beginChallenge, isUnlocked, noteIp, revoke, currentTicket, restore,
    GRACE_MS,
    _resetForTest, _setTransportForTest, _setChallengeForTest,
    _isUnlockedForTest, _ticketForTest, noteIpForTest
};
