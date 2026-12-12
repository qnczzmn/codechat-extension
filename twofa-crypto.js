'use strict';
/**
 * ══════════════════════════════════════════════════════════════
 *  2FA 密码学原语（浏览器 / Node 双跑）
 * ══════════════════════════════════════════════════════════════
 *
 * 设计要点
 *   · 密码**不加密、不存明文** —— 用 PBKDF2-SHA256 单向派生
 *   · 每次一个 16 字节随机盐，同一个密码每次结果都不同（防彩虹表）
 *   · 310,000 轮（OWASP 2023 建议值），让离线爆破成本足够高
 *   · verifier 只是派生值的 base64 —— 数学上无法反推密码
 *
 * 环境适配
 *   Node 用 node:crypto.pbkdf2Sync（参数稳定）
 *   浏览器用 WebCrypto
 *   两条路径参数完全一致，产出的 verifier 可互相校验。
 * ══════════════════════════════════════════════════════════════
 */

const ITER = 310000;
const KEYLEN = 32;
const DIGEST = 'sha256';

const IS_NODE = (typeof process !== 'undefined' && process.versions && process.versions.node);

function _nodeCrypto() { return require('node:crypto'); }
function _wc() {
    if (typeof globalThis !== 'undefined' && globalThis.crypto) return globalThis.crypto;
    return null;
}

function _randBytes(n) {
    if (IS_NODE) return new Uint8Array(_nodeCrypto().randomBytes(n));
    const out = new Uint8Array(n);
    _wc().getRandomValues(out);
    return out;
}

function _toBytes(x) {
    if (x instanceof Uint8Array) return x;
    if (typeof Buffer !== 'undefined' && Buffer.isBuffer(x)) return new Uint8Array(x);
    if (Array.isArray(x)) return new Uint8Array(x);
    if (typeof x === 'string') return new Uint8Array(Buffer.from(x, 'base64'));
    throw new TypeError('unsupported salt type');
}

/** 密码格式校验：先判长度再跑正则，10 万字符粘贴不会卡住 */
function validatePassword(s) {
    if (typeof s !== 'string') return { ok: false, reason: 'type' };
    if (s.length !== 8) return { ok: false, reason: 'length' };
    if (!/^[A-Za-z0-9!?]{8}$/.test(s)) return { ok: false, reason: 'charset' };
    return { ok: true, reason: '' };
}

/** PBKDF2 派生原始字节 */
async function deriveRaw(password, salt) {
    const saltBytes = _toBytes(salt);
    if (IS_NODE) {
        return new Uint8Array(_nodeCrypto().pbkdf2Sync(password, Buffer.from(saltBytes), ITER, KEYLEN, DIGEST));
    }
    const subtle = _wc().subtle;
    const baseKey = await subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
    const bits = await subtle.deriveBits(
        { name: 'PBKDF2', salt: saltBytes, iterations: ITER, hash: 'SHA-256' },
        baseKey, KEYLEN * 8
    );
    return new Uint8Array(bits);
}

/** 派生 → hex（测试用） */
async function deriveHex(password, salt) {
    return Buffer.from(await deriveRaw(password, salt)).toString('hex');
}

/** 派生 → 对称密钥（AES-GCM 用） */
async function deriveKey(password, salt) {
    const raw = await deriveRaw(password, salt);
    if (IS_NODE) return _nodeCrypto().createSecretKey(Buffer.from(raw));
    return _wc().subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

/** 生成 { salt, verifier }；密码本身永不落盘 */
async function makeVerifier(password) {
    if (!validatePassword(password).ok) throw new Error('bad password format');
    const salt = _randBytes(16);
    const raw = await deriveRaw(password, salt);
    return {
        salt: Buffer.from(salt).toString('base64'),
        verifier: Buffer.from(raw).toString('base64')
    };
}

/** 用已知 salt 重算，恒时比较 */
async function checkPassword(password, saltB64, verifierB64) {
    try {
        const salt = _toBytes(saltB64);
        const raw = await deriveRaw(password, salt);
        const want = Buffer.from(verifierB64, 'base64');
        const got = Buffer.from(raw);
        if (want.length !== got.length) return false;
        let diff = 0;
        for (let i = 0; i < want.length; i++) diff |= want[i] ^ got[i];
        return diff === 0;
    } catch (e) { return false; }
}

/** AES-GCM 加密 */
async function encryptBlob(key, plainObj) {
    const iv = _randBytes(12);
    const data = new TextEncoder().encode(JSON.stringify(plainObj));
    if (IS_NODE) {
        const c = _nodeCrypto();
        const cipher = c.createCipheriv('aes-256-gcm', key, Buffer.from(iv));
        const ct = Buffer.concat([cipher.update(Buffer.from(data)), cipher.final()]);
        const tag = cipher.getAuthTag();
        return {
            iv: Buffer.from(iv).toString('base64'),
            ct: Buffer.concat([ct, tag]).toString('base64')
        };
    }
    const out = await _wc().subtle.encrypt({ name: 'AES-GCM', iv: iv }, key, data);
    return {
        iv: Buffer.from(iv).toString('base64'),
        ct: Buffer.from(new Uint8Array(out)).toString('base64')
    };
}

/** AES-GCM 解密（key 不对会抛） */
async function decryptBlob(key, ivB64, ctB64) {
    const iv = _toBytes(ivB64);
    const buf = _toBytes(ctB64);
    if (IS_NODE) {
        const c = _nodeCrypto();
        const tag = buf.slice(buf.length - 16);
        const ct = buf.slice(0, buf.length - 16);
        const d = c.createDecipheriv('aes-256-gcm', key, Buffer.from(iv));
        d.setAuthTag(Buffer.from(tag));
        const pt = Buffer.concat([d.update(Buffer.from(ct)), d.final()]);
        return JSON.parse(pt.toString('utf8'));
    }
    const pt = await _wc().subtle.decrypt({ name: 'AES-GCM', iv: iv }, key, buf);
    return JSON.parse(new TextDecoder().decode(pt));
}

/** 随机串（恢复码用，拒绝采样避免取模偏差） */
function randomFromCharset(len, charset) {
    const cs = charset || 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!?';
    const out = [];
    const bytes = _randBytes(Math.max(len * 4, 64));
    let bi = 0;
    const limit = 256 - (256 % cs.length);
    while (out.length < len) {
        if (bi >= bytes.length) { bi = 0; _randBytes(64).forEach((b, i) => { bytes[i] = b; }); }
        const b = bytes[bi++];
        if (b < limit) out.push(cs[b % cs.length]);
    }
    return out.join('');
}

module.exports = {
    ITER, KEYLEN, DIGEST, IS_NODE,
    validatePassword,
    deriveRaw, deriveHex, deriveKey,
    makeVerifier, checkPassword,
    encryptBlob, decryptBlob,
    randomFromCharset
};
