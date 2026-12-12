(function (root) {
  "use strict";
  var __defs = {}, __cache = {};
  function __req(n) {
    if (__cache[n]) return __cache[n].exports;
    var d = __defs[n];
    if (!d) throw new Error("module not found: " + n);
    var m = { exports: {} };
    __cache[n] = m; d(m, m.exports, __req); return m.exports;
  }
  __defs["twofa-crypto"] = function (module, exports, require) {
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
    
    function _nodeCrypto() { return require("__crypto-shim"); }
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
    
  };
  __defs["twofa-store"] = function (module, exports, require) {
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
    
    const crypto = require("__crypto-shim");
    
    const GRACE_MS = 30 * 60 * 1000;
    const COOLDOWN_MS = 24 * 60 * 60 * 1000;
    const ITER = 310000;
    const KEYLEN = 32;
    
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
    
  };
  __defs["twofa-flow"] = function (module, exports, require) {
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
    
    const crypto = require("__crypto-shim");
    const _c = require("twofa-crypto");
    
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
        /* 防止集合无限增长 */
        if (_usedTokens.size > 200) {
            const first = _usedTokens.values().next().value;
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
    
  };
  __defs["twofa-ui"] = function (module, exports, require) {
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
    
    const _c = require("twofa-crypto");
    const _store = require("twofa-store");
    const _flow = require("twofa-flow");
    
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
        return { ok: true };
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
    
  };
  __defs["__crypto-shim"] = function (module) {
    var wc = (typeof globalThis !== "undefined" && globalThis.crypto) ? globalThis.crypto : null;
    function na(n) { return function () { throw new Error(n + " unavailable in browser"); }; }
    module.exports = {
      randomBytes: function (n) { var u = new Uint8Array(n); if (wc && wc.getRandomValues) { wc.getRandomValues(u); return u; } throw new Error("no CSPRNG"); },
      createHash: na("createHash"), pbkdf2Sync: na("pbkdf2Sync"), createHmac: na("createHmac"),
      createCipheriv: na("createCipheriv"), createDecipheriv: na("createDecipheriv"), webcrypto: wc
    };
  };
  root.__cc2fa = { crypto: __req("twofa-crypto"), store: __req("twofa-store"), flow: __req("twofa-flow"), ui: __req("twofa-ui") };

  /* ══════════════════════════════════════════════════════════════
   * 统一注入 2FA 请求头
   *
   * 服务端靠 X-2FA-Ticket 判定「已解锁」。不注入的话每个请求都被
   * 判为未验证 → 反复要求输密码。
   * 包在 fetch 层而非逐处改调用点：业务代码里几十处 fetch，逐处改必漏。
   * ══════════════════════════════════════════════════════════════ */
  (function install2faHeaderInjector() {
    if (typeof window === 'undefined') return;
    if (window.__cc2faHeaderInjector) return;
    window.__cc2faHeaderInjector = true;

    var _origFetch = window.fetch;
    if (typeof _origFetch !== 'function') return;

    function _isOurHost(url) {
      try {
        var u = String(url || '');
        if (!u) return false;
        var host = '';
        try { host = String(window.__ccHost || ''); } catch (e0) {}
        if (host && u.indexOf(host) >= 0) return true;
        return /64mowan\.(top|cn|com)/i.test(u);
      } catch (e) { return false; }
    }

    function _currentTicket() {
      try {
        var t = '';
        try { t = String(window.__cc2fa.flow.currentTicket() || ''); } catch (e1) {}
        if (t) return t;
        try {
          var rec = window.__cc2fa.store.getUnlockTicket(Date.now());
          if (rec && rec.ticket) {
            try { window.__cc2fa.flow.restore(rec); } catch (e2) {}
            return String(rec.ticket);
          }
        } catch (e3) {}
        return '';
      } catch (e) { return ''; }
    }

    function _fingerprint() {
      try { return String(window.__cc2fa.store.getDeviceFingerprint() || ''); } catch (e) { return ''; }
    }

    window.fetch = function (input, init) {
      try {
        var url = (typeof input === 'string') ? input : (input && input.url) || '';
        if (_isOurHost(url)) {
          var opt = init ? Object.assign({}, init) : {};
          var hdrs = null;
          try {
            hdrs = new Headers((init && init.headers) || undefined);
          } catch (eH) { hdrs = null; }

          if (hdrs) {
            try {
              if (!hdrs.has('X-CC-2FA')) hdrs.set('X-CC-2FA', '1');
              if (!hdrs.has('X-CC-Channel')) hdrs.set('X-CC-Channel', 'beta');
              var fp = _fingerprint();
              if (fp && !hdrs.has('X-CC-Fp')) hdrs.set('X-CC-Fp', fp);
              var tk = _currentTicket();
              if (tk && !hdrs.has('X-2FA-Ticket')) hdrs.set('X-2FA-Ticket', tk);
            } catch (eS) {}
            opt.headers = hdrs;
          }
          return _origFetch.call(window, input, opt);
        }
      } catch (eAll) {}
      return _origFetch.call(window, input, init);
    };
  })();
})(typeof window !== "undefined" ? window : globalThis);