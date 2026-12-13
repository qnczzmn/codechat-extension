'use strict';
/**
 * ══════════════════════════════════════════════════════════════
 *  2FA 本地存储
 * ══════════════════════════════════════════════════════════════
 *
 * 这里**不存任何密码材料**。
 *   · 没有 verifier、没有 salt —— 密码校验是服务端的事
 *   · 只缓存「解锁票据」与宽限期起点，用于免打扰
 *   · 恶意扩展改了本地的票据也没用：服务端会验 HMAC 签名
 *
 * 恢复码同样只存 hash：
 *   · 每个码独立随机盐 + PBKDF2 派生
 *   · **不提供「读回明文」的接口** —— 连误用的可能都不存在
 *   · 验证时对每个未用的码重算比对
 *
 * WebP 的真实边界（不要过度宣称）：
 *   渲染成图片是为了防恶意扩展读 DOM 文本。
 *   它**不能**防：读 storage（所以这里只存 hash）、屏幕截图、用户自己拍照。
 *   这是提高攻击成本，不是绝对防护。
 * ══════════════════════════════════════════════════════════════
 */

const crypto = require('crypto');

const GRACE_MS = 30 * 60 * 1000;
const COOLDOWN_MS = 24 * 60 * 60 * 1000;

/* ★ L3 修复：PBKDF2 参数改为从 twofa-crypto.js 单一来源引入。
 *   原实现在 twofa-store.js / twofa-crypto.js / twofa-server.js 各写一份
 *   ITER=310000、KEYLEN=32，三处独立维护。任何一处被单独改动（例如为提速
 *   调低 ITER）都会造成"同一密码在不同路径下算出不同 verifier"，
 *   而这种不一致在测试里未必暴露（各模块自带测试，各自自洽）。
 *   现在客户端侧统一以 twofa-crypto.js 为准；服务端仍是独立的一处
 *   （跨进程不共享模块），但由 tests 里的"参数一致性"用例守住。*/
const _cryptoParams = (function () {
    try {
        const m = require('./twofa-crypto.js');
        if (m && typeof m.ITER === 'number' && typeof m.KEYLEN === 'number') {
            return { ITER: m.ITER, KEYLEN: m.KEYLEN, DIGEST: m.DIGEST || 'sha256' };
        }
    } catch (e) {}
    /* 兜底：模块缺失时用自己的常量，保持行为不变 */
    return { ITER: 310000, KEYLEN: 32, DIGEST: 'sha256' };
})();
const ITER = _cryptoParams.ITER;
const KEYLEN = _cryptoParams.KEYLEN;
const DIGEST = _cryptoParams.DIGEST;

/* ── 存储（chrome.storage.local 的抽象；测试里是内存 Map） ── */
let _mem = {};
let _backend = null;   /* { get(keys, cb), set(obj, cb) } */

function _useMemoryForTest() { _backend = null; _mem = {}; }

function _set(key, val) { _mem[key] = val; }
function _get(key) { return _mem[key]; }

/* ══════ 设备指纹 ══════ */

let _fpCache = '';

/**
 * 稳定设备指纹：UA + 屏幕 + 时区 + 语言 → sha256 前 16 位。
 * 同一台机器同一浏览器会稳定产出同一个值；换设备/换浏览器会变。
 */
function getDeviceFingerprint() {
    if (_fpCache) return _fpCache;
    let parts = [];
    try {
        if (typeof navigator !== 'undefined') {
            parts.push(String(navigator.userAgent || ''));
            parts.push(String(navigator.language || ''));
            parts.push(String(navigator.languages ? navigator.languages.join(',') : ''));
            parts.push(String(navigator.platform || ''));
            parts.push(String(navigator.hardwareConcurrency || ''));
        }
        if (typeof screen !== 'undefined') {
            parts.push(String(screen.width || '') + 'x' + String(screen.height || ''));
            parts.push(String(screen.colorDepth || ''));
        }
        /* 时区偏移（东八区 = -480） */
        parts.push(String(new Date().getTimezoneOffset()));
    } catch (e) {}
    if (!parts.length) parts = ['node-test-env'];
    const h = crypto.createHash('sha256').update(parts.join('|')).digest('hex');
    _fpCache = h.slice(0, 16);
    return _fpCache;
}

/* ══════ 解锁票据缓存 ══════ */

/**
 * 存服务端签发的票据。
 * 注意：本地只是缓存，**信任来自服务端的 HMAC 签名**，本地不校验。
 */
function setUnlockTicket(ticket, expMs, ip) {
    _set('ticket', String(ticket || ''));
    _set('ticketExp', Number(expMs) || 0);
    _set('ticketIp', String(ip || ''));
}

/** @returns {{ticket:string,exp:number,ip:string}|null} */
function getUnlockTicket(nowMs) {
    const now = (nowMs === undefined || nowMs === null) ? Date.now() : Number(nowMs);
    const t = _get('ticket');
    const exp = _get('ticketExp') || 0;
    if (!t) return null;
    if (now >= exp) return null;
    return { ticket: t, exp: exp, ip: String(_get('ticketIp') || '') };
}

function clearUnlockTicket() {
    _set('ticket', '');
    _set('ticketExp', 0);
    _set('ticketIp', '');
}

/* ══════ 30 分钟宽限期 ══════ */

function grantGrace(nowMs) {
    _set('graceOn', 1);
    _set('graceAt', (nowMs === undefined || nowMs === null) ? Date.now() : Number(nowMs));
}

function isInGrace(nowMs) {
    const now = (nowMs === undefined || nowMs === null) ? Date.now() : Number(nowMs);
    /* 用独立标记位：graceAt=0 是合法时间戳，不能当哨兵 */
    if (!_get('graceOn')) return false;
    const at = _get('graceAt') || 0;
    return (now - at) < GRACE_MS;
}

function revokeGrace() {
    _set('graceOn', 0);
    _set('graceAt', 0);
}

/* ══════ 恢复码（只存 hash，无读回接口） ══════ */

function _derive(code, salt) {
    return new Promise((resolve, reject) => {
        crypto.pbkdf2(code, salt, ITER, KEYLEN, 'sha256', (err, key) => {
            if (err) reject(err); else resolve(key);
        });
    });
}

/**
 * 保存恢复码。**只存 {salt, hash, used}**，不存明文。
 * 存完后调用方应立刻清掉手里的明文数组。
 */
async function saveRecoveryCodes(codes) {
    const list = Array.isArray(codes) ? codes : [];
    const out = [];
    for (const c of list) {
        const salt = crypto.randomBytes(16);
        const hash = await _derive(String(c), salt);
        out.push({
            salt: salt.toString('base64'),
            hash: hash.toString('base64'),
            used: false
        });
    }
    _set('recoveryCodes', out);
    return out.length;
}

/**
 * 验证一个恢复码。**没有「读回明文」的接口** —— 只能验证，不能取回。
 * 用过的码立即标记 used，再次验证必失败。
 * @returns {Promise<{ok:boolean, remaining:number}>}
 */
async function verifyRecoveryCode(input) {
    const list = _get('recoveryCodes') || [];
    const s = String(input || '');
    if (!s) return { ok: false, remaining: _countUnused(list) };

    for (let i = 0; i < list.length; i++) {
        const rec = list[i];
        if (rec.used) continue;
        let hash;
        try {
            hash = await _derive(s, Buffer.from(rec.salt, 'base64'));
        } catch (e) { continue; }
        const want = Buffer.from(rec.hash, 'base64');
        if (want.length !== hash.length) continue;
        /* 恒时比较 */
        let diff = 0;
        for (let k = 0; k < want.length; k++) diff |= want[k] ^ hash[k];
        if (diff === 0) {
            rec.used = true;
            _set('recoveryCodes', list);
            return { ok: true, remaining: _countUnused(list) };
        }
    }
    return { ok: false, remaining: _countUnused(list) };
}

function _countUnused(list) {
    return (list || []).filter(r => !r.used).length;
}

async function hasRecoveryCodes() {
    const list = _get('recoveryCodes') || [];
    return _countUnused(list) > 0;
}

async function destroyRecoveryCodes() {
    _set('recoveryCodes', []);
}

/* ══════ 24h 冷却（只认第一次） ══════ */

/**
 * 开始冷却。**已存在则直接返回，不刷新时间** ——
 * 否则用户反复点「直接关闭」就能无限延长或跳过。
 */
function startRecoveryCooldown(nowMs) {
    /* ★ 用独立标记位区分「未开始」与「从 0 开始」——
       cooldownAt 可能是合法时间戳 0，不能拿它当哨兵。 */
    if (_get('cooldownOn')) return;   /* 只认第一次 */
    _set('cooldownOn', 1);
    _set('cooldownAt', (nowMs === undefined || nowMs === null) ? Date.now() : Number(nowMs));
}

/** @returns {number} 剩余毫秒，0 = 已到期或未开始 */
function cooldownRemaining(nowMs) {
    const now = (nowMs === undefined || nowMs === null) ? Date.now() : Number(nowMs);
    if (!_get('cooldownOn')) return 0;
    const at = _get('cooldownAt') || 0;
    const left = (at + COOLDOWN_MS) - now;
    return left > 0 ? left : 0;
}

/** 到期后调用：销毁恢复码 + 清冷却标记，要求重新设置 */
async function tickCooldown(nowMs) {
    const left = cooldownRemaining(nowMs);
    if (left > 0) return { expired: false, remaining: left };
    if (!_get('cooldownOn')) return { expired: false, remaining: 0 };
    await destroyRecoveryCodes();
    _set('cooldownAt', 0);
    _set('cooldownOn', 0);
    return { expired: true, remaining: 0 };
}

/* ══════ 测试辅助 ══════ */

function _resetForTest() {
    _mem = {};
    _fpCache = '';
    _backend = null;
}

function _dumpForTest() {
    return JSON.parse(JSON.stringify(_mem));
}

module.exports = {
    GRACE_MS, COOLDOWN_MS,
    getDeviceFingerprint,
    setUnlockTicket, getUnlockTicket, clearUnlockTicket,
    grantGrace, isInGrace, revokeGrace,
    saveRecoveryCodes, verifyRecoveryCode, hasRecoveryCodes, destroyRecoveryCodes,
    startRecoveryCooldown, cooldownRemaining, tickCooldown,
    _resetForTest, _dumpForTest
};
