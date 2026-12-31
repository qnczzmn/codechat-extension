// ============================================================================
// CodeChat 共享模块（content.js / kitten4-collab.js 共用，必须在它们之前注入）
// ----------------------------------------------------------------------------
// 为什么存在：这两个内容脚本里成套重复实现了 escHtml / formatTime / 引用块 / 引用按钮 /
// 通知链接 / 消息气泡结构，各写一份 → 改一处漏一处。
// 2026-09-23 的 bug（K4 社区频道「时间/引用跑到气泡里面」）就是同一个气泡结构有三份、
// 只改对了两份造成的。这里只放**纯函数**：不碰模块内变量、不碰 DOM 状态。
// ============================================================================
(function () {
    'use strict';
    if (window.CCShared) return;   // 两个内容脚本可能同时注入，避免重复定义

    // ★ 2026-09-25（用户要求）：「放入积木」按钮**只有 K4 能用**。
    //   社区页 / 官网页的消息里一律不渲染它（默认关，kitten4-collab.js 启动时自己打开）。
    //   逐处可用 blockBubbleHtml(block, { allowInsert:false }) 覆盖（缩略图就是这种）。
    var _insertEnabled = false;
    function setInsertEnabled(v) { _insertEnabled = !!v; }
    function insertEnabled() { return !!_insertEnabled; }

    var SITE = CC_SERVER + '';

    /* ══════════════════════════════════════════════════════════════
       ★ 2026-12-26 文件附件白名单 + 上传（社区端与 K4 端共用一份）

       为什么搬到这里：K4 输入区也要能发文件，而 K4 的 content script 与社区端
       是两个独立注入条目，作用域互不相通 —— content.js 里的 _CM_FILE_EXTS 在
       kitten4-collab.js 里根本读不到。各抄一份必然漂移（改一处漏一处，
       白名单一旦两边不一致，用户会看到「社区能发、K4 说类型不支持」）。

       安全底线不放宽：exe/ps1/sh/bat 等可执行仍禁止；前端只是预检，
       真正的魔数校验与 8MB 上限在服务端。
       ══════════════════════════════════════════════════════════════ */
    var FILE_DOC = ['doc', 'docx', 'pdf', 'xls', 'xlsx', 'csv', 'ppt', 'pptx'];
    var FILE_CODE = ['js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'py', 'java', 'c', 'h', 'cpp',
        'cc', 'hpp', 'cs', 'go', 'rs', 'rb', 'php', 'swift', 'kt', 'lua',
        'html', 'htm', 'css', 'scss', 'less', 'json', 'yml', 'yaml', 'toml', 'xml', 'sql',
        'vue', 'svelte'];
    var FILE_MEDIA = ['mp4', 'mp3', 'md', 'markdown', 'bcm', 'bcm4', 'txt'];
    var FILE_EXTS = [].concat(FILE_DOC, FILE_CODE, FILE_MEDIA);
    var FILE_MAX = 8 * 1024 * 1024;

    function fileAcceptAttr() {
        var p = [];
        for (var i = 0; i < FILE_EXTS.length; i++) p.push('.' + FILE_EXTS[i]);
        return p.join(',');
    }
    function fileExtOf(name) {
        var n = String(name || '');
        var i = n.lastIndexOf('.');
        return i >= 0 ? n.slice(i + 1).toLowerCase() : '';
    }
    /* 后端错误码 → 人话。未知码回落服务端 msg，再回落通用文案。 */
    function fileErrText(code, fallback) {
        var M = {
            file_too_large: '文件超过 8MB 上限',
            file_type_rejected: '不支持这种文件类型',
            file_mime_rejected: '文件类型与内容不符',
            file_content_rejected: '文件内容校验未通过（疑似可执行文件改名）',
            file_invalid: '文件无效',
            rate_limited: '上传太频繁，请稍候再试',
            storage_quota_exceeded: '存储空间不足，请先清理',
            unauthorized: '登录已失效，请重新登录',
            file_already_used: '该文件已被发送过'
        };
        return M[String(code || '')] || fallback || '文件上传失败';
    }
    /* 上传单文件 → { id, name, size, mime, ext, url, expireAt }
       路径是 /chat/upload（图片走 /codemao/chat/upload，两者别混）。 */
    function uploadFile(file) {
        var fd = new FormData();
        fd.append('file', file, file.name || ('file_' + Date.now()));
        return fetch(CC_API + '/chat/upload', { method: 'POST', credentials: 'include', body: fd })
            .then(function (r) {
                return r.json().then(
                    function (d) {
                        if (d && (d.success === false || (d.code && !d.id))) {
                            throw new Error(fileErrText(d.code, d.msg));
                        }
                        if (!d || !d.id) throw new Error((d && d.msg) || '上传失败');
                        return d;
                    },
                    function () { throw new Error('上传失败（服务端返回异常）'); }
                );
            });
    }
    /* 前端预检（白名单 / 空文件 / 8MB）。返回 '' 表示通过，否则是人话原因。
       服务端仍会独立校验，这里只为省一次白传与即时反馈。 */
    function filePrecheck(file) {
        if (!file) return '没有选择文件';
        var ext = fileExtOf(file.name);
        if (FILE_EXTS.indexOf(ext) < 0) return '不支持这种文件类型';
        if (!file.size) return '空文件不能发送';
        if (file.size > FILE_MAX) return '文件超过 8MB 上限';
        return '';
    }

    /* ★★★ dev324 修 CSP：本文件此前有 2 处 <img onerror="this.style.display='none'">，
       被页面 CSP（script-src 'self'，无 unsafe-inline）拒绝执行并刷错误。
       现在统一用 data-cc-imgfb="hide" 标记 + 捕获阶段 error 监听（addEventListener 合规）。 */
    try {
        if (!window.__ccSharedImgFallback) {
            window.__ccSharedImgFallback = true;
            document.addEventListener('error', function (ev) {
                var t = ev && ev.target;
                if (!t || t.tagName !== 'IMG') return;
                /* ★ 2026-12-27 表情素材走服务器 + 本地缓存：
                   服务器取不到（离线 / 限流 / 429）时，先回退到本地缓存，再回退到扩展内打包的
                   同名素材；全部失败才走 data-cc-imgfb 的隐藏/移除，避免胶囊和提示出现破图。 */
                try {
                    var _em = t.getAttribute && t.getAttribute('data-cc-emoji');
                    if (_em) {
                        var _st = t.getAttribute('data-cc-emstage') || '';
                        if (_st === '') {
                            /* 第 1 级：本地缓存（内存 blob → 后台 Cache API，cache-first 不再打服务器） */
                            t.setAttribute('data-cc-emstage', '1');
                            if (_emojiBlobUrl[_em]) { if (t.src !== _emojiBlobUrl[_em]) { t.src = _emojiBlobUrl[_em]; return; } }
                            else {
                                _emojiEnsure(_em, function (url) {
                                    try {
                                        if (t.getAttribute('data-cc-emstage') !== '1') return;
                                        if (url) { if (t.src !== url) t.src = url; return; }
                                        /* 第 2 级：扩展内打包的同名素材 */
                                        t.setAttribute('data-cc-emstage', '2');
                                        var _eu = emojiExtUrl(_em);
                                        if (_eu && t.src !== _eu) { t.src = _eu; return; }
                                        /* 第 3 级：全部失败 → 走 data-cc-imgfb 的隐藏/移除，避免破图 */
                                        if (t.getAttribute('data-cc-imgfb')) {
                                            if (t.getAttribute('data-cc-imgfb') === 'remove') { if (t.parentNode) t.parentNode.removeChild(t); }
                                            else t.style.display = 'none';
                                        }
                                    } catch (eEmCb) {}
                                });
                                return;
                            }
                        }
                        if (_st === '1') {
                            t.setAttribute('data-cc-emstage', '2');
                            var _eu2 = emojiExtUrl(_em);
                            if (_eu2 && t.src !== _eu2) { t.src = _eu2; return; }
                        }
                    }
                } catch (eEmFb) {}
                /* ★ 2026-12-30：转发卡片头像失败兜底（原内联 onerror 会被页面 CSP 拦截） */
                try {
                    if (t.hasAttribute && t.hasAttribute('data-cc-fwdav')) {
                        t.style.display = 'none';
                        if (t.parentNode) t.parentNode.classList.add('cm-fwd-noav');
                        return;
                    }
                    if (t.hasAttribute && t.hasAttribute('data-cc-avinit')) {
                        var pAv = t.parentNode;
                        if (pAv) { pAv.classList.add('cm-fwd-av-ph'); pAv.textContent = t.getAttribute('data-cc-avinit') || '?'; }
                        return;
                    }
                } catch (eFwdAv) {}
                if (!t.getAttribute || !t.getAttribute('data-cc-imgfb')) return;
                try {
                    var m = t.getAttribute('data-cc-imgfb');
                    if (m === 'remove') { if (t.parentNode) t.parentNode.removeChild(t); return; }
                    t.style.display = 'none';
                } catch (e2) {}
            }, true);
        }
    } catch (e1) {}

    function escHtml(s) {
        if (!s) return '';
        return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }

    /* ★ 2026-12-27：运行时取本扩展自己的 origin（形如 chrome-extension://<本扩展id>/，去掉末尾斜杠）。
       取不到或形态不合法就返回空串 —— 宁可不放行，也不误放行别的扩展页。 */
    function _ccOwnExtensionOrigin() {
        try {
            if (typeof chrome === 'undefined' || !chrome.runtime || typeof chrome.runtime.getURL !== 'function') return '';
            var o = String(chrome.runtime.getURL('') || '').trim().toLowerCase().replace(/\/+$/, '');
            var rest = o.indexOf('chrome-extension://') === 0 ? o.slice('chrome-extension://'.length) : '';
            return /^[a-z0-9-]+$/.test(rest) ? o : '';
        } catch (e) { return ''; }
    }
    /* 安全修复（低危）：链接地址统一消毒。只放行 http(s) 绝对地址、协议相对地址与站内相对路径/锚点；
       javascript: / data: / vbscript: 等可执行协议一律返回空串。
       浏览器解析协议前会剔除空白与控制字符（如 "java\tscript:"），这里先同样剔除再判断。
       ★ 2026-12-27：chrome-extension: 只放行本扩展自己的源（自家本地引导页 welcome/index.html 等）；
         其它扩展的 chrome-extension:// 以及 moz-extension: / chrome: / file: / javascript: / data: 等一律继续拦截。 */
    function safeHref(u, allowBlob) {
        if (u == null) return '';
        var s = String(u).trim();
        if (!s) return '';
        var probe = s.replace(/[\u0000-\u0020\u007f]/g, '');
        var m = /^([a-zA-Z][a-zA-Z0-9+.\-]*):/.exec(probe);
        if (!m) return s;                                   // 无协议 = 相对地址
        var proto = m[1].toLowerCase();
        if (proto === 'http' || proto === 'https') return s;
        if (allowBlob && proto === 'blob') return s;
        if (proto === 'chrome-extension') {
            var own = _ccOwnExtensionOrigin();
            if (!own) return '';
            var low = probe.toLowerCase();
            /* 小写化后的 origin 前缀比对，且 origin 后面必须是 '/' 或结束：
               防 chrome-extension://<ownid>@evil、<ownid>.evil、<ownid>:port 之类的前缀绕过。 */
            if (low === own || low.indexOf(own + '/') === 0) return s;
            return '';
        }
        return '';
    }
    /* 内容脚本里所有 window.open(动态链接) 统一过一道闸（只影响扩展自己的隔离世界，不改页面的 window.open）。
       通知/卡片/公告里的 link 字段来自服务器或其他用户，以前直接 window.open。
       ★ 2026-12-27：本扩展自己的引导页（chrome-extension://<自己的id>/welcome/index.html）放行，其它扩展页仍拦。 */
    try {
        if (typeof window !== 'undefined' && typeof window.open === 'function' && !window.__ccOpenGuard) {
            var _ccRawOpen = window.open;
            window.open = function (url) {
                if (url != null && url !== '' && !safeHref(url, true)) {
                    try { console.warn('[CC] 已拦截不安全链接', String(url).slice(0, 80)); } catch (e) {}
                    return null;
                }
                return _ccRawOpen.apply(window, arguments);
            };
            window.__ccOpenGuard = true;
        }
    } catch (e) {}

    // ★ 2026-10-31（XSS 修复）：图片/头像/徽章 URL 统一消毒。
    //   两道闸：
    //   ① 协议白名单：http(s)://、data:image/、站内相对路径（// 或 / 开头）。
    //      挡掉 javascript: / vbscript: / file: 等可执行协议。
    //   ② 禁逃逸字符：引号/尖括号/反引号/反斜杠/换行 —— 只要含一个就整条拒绝。
    //      这些字符正是从 src="…" 属性或 url(…) 里"破壳"注入事件/样式的原料。
    //   返回值可安全插进 src="" 与 url()（url 建议加引号包裹）。
    //   服务器只校验 /^https?:/ 挡不住 `https://x\" onerror=\"…\"` 这种属性逃逸，
    //   旧代码里未转义的裸插值就是存储型 DOM XSS 的入口（聊天图片/头像可控）。
    function safeImg(u) {
        if (u == null) return '';
        var s = String(u).trim();
        if (!s) return '';
        if (!/^(https?:\/\/|data:image\/|\/)/i.test(s)) return '';
        if (/["'<>\\`\r\n]/.test(s)) return '';
        return s;
    }

    function formatTime(ts) {
        if (!ts) return '';
        var d = new Date(ts);
        if (isNaN(d.getTime())) return '';

        var now = new Date();
        var today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        var msgDay = new Date(d.getFullYear(), d.getMonth(), d.getDate());
        var diffDays = Math.floor((today - msgDay) / (1000 * 60 * 60 * 24));

        var hh = ('0' + d.getHours()).slice(-2);
        var mm = ('0' + d.getMinutes()).slice(-2);
        var timeStr = hh + ':' + mm;

        if (diffDays === 0) return timeStr;
        if (diffDays === 1) return '昨天 ' + timeStr;
        if (diffDays < 7) return diffDays + '天前 ' + timeStr;
        return d.getFullYear() + '/' + ('0' + (d.getMonth() + 1)).slice(-2) + '/' + ('0' + d.getDate()).slice(-2) + ' ' + timeStr;
    }

    // ===== 引用（消息引用块 / 引用按钮）=====
    function quoteSummary(q) {
        var t = String((q && q.text) || '').replace(/\s+/g, ' ').trim();
        if (!t && q && q.image) t = '[图片]';
        if (t.length > 80) t = t.slice(0, 80) + '…';
        return t;
    }

    function quoteHtml(q) {
        if (!q || (!q.text && !q.image)) return '';
        return '<div class="cm-quote-block" data-qmid="' + escHtml(String(q.id || '')) + '">' +
            '<span class="cm-quote-name">' + escHtml(String(q.name || '对方')) + '</span>' +
            '<span class="cm-quote-text">' + escHtml(quoteSummary(q)) + '</span></div>';
    }

    function quoteBtnHtml(msg) {
        if (!msg || !msg.id) return '';
        return '<span class="cm-quote-btn" data-qid="' + escHtml(String(msg.id)) + '" data-qname="' +
            escHtml(String(msg.senderName || '')) + '" data-qtext="' +
            escHtml(quoteSummary({ text: msg.origText || msg.text || '', image: !!msg.image })) +
            '" data-qimg="' + (msg.image ? '1' : '0') + '">引用</span>';
    }

    // ===== 积木（把编辑器里的积木「结构 + 样式」搬进聊天，不是截图）=====
    // 消息里的 block 字段 = { html, w, h }。渲染前必须过 sanitizeBlockHtml()：
    // 服务端存的是别的用户发来的字符串，直接插进 DOM 就是存储型 XSS。
    // ★ 2026-09-24：symbol 必须放行 —— 运算类积木的运算符图标（＋ － × ÷ ＝ ≠ ＜ ≤）都是
    //   `<use xlink:href="#icon…">` 指向 `<symbol>` 定义；符号被丢弃时图标变空白（运算框里什么都没有）。
    var _B_TAGS = ('div,span,p,br,img,b,i,u,s,small,svg,g,path,rect,circle,ellipse,line,polyline,polygon,' +
        'text,tspan,defs,symbol,lineargradient,radialgradient,stop,title,clipPath,image,use').split(',');
    var _B_TAGSET = {}; _B_TAGS.forEach(function (t) { _B_TAGSET[t.toLowerCase()] = 1; });
    // 标签白名单（小写比较；clipPath 除外）
    _B_TAGSET['clippath'] = 1;
    var _B_ATTRS = ('fill,fill-opacity,fill-rule,stroke,stroke-width,stroke-linecap,stroke-linejoin,stroke-dasharray,' +
        'stroke-dashoffset,stroke-opacity,stroke-miterlimit,paint-order,opacity,' +
        'transform,d,points,x,y,x1,y1,x2,y2,cx,cy,r,rx,ry,offset,stop-color,stop-opacity,gradientUnits,gradientTransform,' +
        'width,height,viewBox,font-size,font-family,font-weight,font-style,text-anchor,dominant-baseline,xml:space,' +
        'xmlns,xlink:href,href,src,alt').split(',');
    var _B_ATTRSET = {}; _B_ATTRS.forEach(function (a) { _B_ATTRSET[a.toLowerCase()] = a; });
    // style 只允许这些属性（并额外过滤危险值）
    var _B_STYLE_OK = {}
    ;('color,background,background-color,background-image,background-size,background-position,background-repeat,' +
        'background-clip,background-origin,background-blend-mode,' +
        'border,border-width,border-style,border-color,border-radius,border-top,border-right,border-bottom,border-left,' +
        'border-top-*,border-bottom-*,border-left-*,border-right-*,border-image,border-image-source,border-image-slice,' +
        'box-shadow,filter,backdrop-filter,clip-path,mask,mask-image,mix-blend-mode,isolation,' +
        'font,font-size,font-family,font-weight,font-style,font-variant,font-stretch,' +
        'line-height,letter-spacing,text-align,text-decoration,text-shadow,text-transform,text-indent,text-overflow,' +
        'white-space,word-break,word-spacing,overflow-wrap,writing-mode,direction,' +
        'padding,padding-top,padding-right,padding-bottom,padding-left,margin,margin-top,margin-right,margin-bottom,margin-left,' +
        'position,top,right,bottom,left,z-index,' +
        'width,height,min-width,min-height,max-width,max-height,object-fit,object-position,aspect-ratio,' +
        'display,overflow,overflow-x,overflow-y,opacity,visibility,transform,transform-origin,transform-style,perspective,' +
        'vertical-align,box-sizing,flex,flex-grow,flex-shrink,flex-basis,flex-direction,flex-wrap,order,align-items,align-self,' +
        'justify-content,justify-self,align-content,place-items,place-content,gap,row-gap,column-gap,grid,grid-template-columns,' +
        'grid-template-rows,grid-column,grid-row,list-style,pointer-events,content,resize,float,' +
        'fill,fill-opacity,fill-rule,stroke,stroke-width,stroke-linecap,stroke-linejoin,stroke-dasharray,' +
        'stroke-dashoffset,stroke-opacity,stroke-miterlimit,paint-order,clip-rule,shape-rendering,vector-effect,' +
        'marker-start,marker-mid,marker-end,color-interpolation').split(',').forEach(function (p) {
        _B_STYLE_OK[p] = 1;
        if (p.indexOf('*') > 0) { _B_STYLE_OK[p.replace('*', '-top')] = 1; _B_STYLE_OK[p.replace('*', '-right')] = 1; _B_STYLE_OK[p.replace('*', '-bottom')] = 1; _B_STYLE_OK[p.replace('*', '-left')] = 1; }
    });
    _B_STYLE_OK.position = 1;    // 只允许 static/relative/absolute（fixed 能拿来盖住整个页面钓鱼）
    _B_STYLE_OK['z-index'] = 1;
    ['top', 'right', 'bottom', 'left'].forEach(function (p) { _B_STYLE_OK[p] = 1; });
    var _B_STYLE_BAN = /expression\s*\(|javascript:|@import|\\/i;   // url() 单独用 _bUrlOk 校验（只放行 https/data:image）
    // background-image 里的 url() 只放行 https:// 和 data:image/
    function _bUrlOk(v) {
        var re = /url\(\s*['"]?([^'")]+)/gi, m;
        while ((m = re.exec(v))) {
            var u = m[1].replace(/[\u0000-\u0020]/g, '').replace(/^&quot;|^&apos;|^&#39;|^['"]/, '').replace(/&amp;/g, '&');
            if (!/^(https:\/\/|data:image\/)/i.test(u)) return false;
        }
        return true;
    }

    // 像素/百分比长度，且要夹在合理范围（防用超大偏移把内容推到看不见或撑破布局）
    function _bOffsetOk(val) {
        var m = /^(-?\d+(?:\.\d+)?)(px|%)$/.exec(String(val).trim());
        if (!m) return false;
        return Math.abs(parseFloat(m[1])) <= 4000;
    }

    // ★ style 串不能简单地 split(';')：data URL 里就带分号（data:image/svg+xml;base64,...），
    //   一拆就碎 → 整条样式被误判非法丢掉。这里按「引号/括号感知」拆声明。
    function _splitDecls(css) {
        var out = [], buf = '', q = 0, depth = 0;
        for (var i = 0; i < css.length; i++) {
            var ch = css[i];
            if (q) { if (ch === q) q = 0; buf += ch; continue; }
            if (ch === '"' || ch === "'") { q = ch; buf += ch; continue; }
            if (ch === '(') depth++;
            else if (ch === ')') { if (depth) depth--; }
            if (ch === ';' && !depth) { out.push(buf); buf = ''; continue; }
            buf += ch;
        }
        if (buf) out.push(buf);
        return out;
    }

    function _bCleanStyle(v) {
        var out = [];
        _splitDecls(String(v || '')).forEach(function (decl) {
            var i = decl.indexOf(':');
            if (i < 0) return;
            var p = decl.slice(0, i).trim().toLowerCase();
            var val = decl.slice(i + 1).trim();
            if (!p || !val) return;
            if (!_B_STYLE_OK[p]) return;
            if (_B_STYLE_BAN.test(p + ':' + val)) return;
            if (/url\s*\(/i.test(val) && !_bUrlOk(val)) return;
            if (p === 'position' && !/^(relative|static|absolute)$/i.test(val)) return;
            if ((p === 'top' || p === 'left' || p === 'right' || p === 'bottom') && !_bOffsetOk(val)) return;
            if (p === 'z-index') { var z = parseInt(val, 10); if (!(z >= 0 && z <= 99)) return; }
            if (p === 'visibility' && /hidden/i.test(val)) return;
            if (p === 'display' && /none/i.test(val)) return;
            // ★ 2026-09-24：「一片空白」的元凶：Blockly 拖拽/画布淡入会把 opacity:0 带到克隆体上，
            //   整块隐形（bbox 正常但什么都不画）。0 值一律剔。
            if (p === 'opacity') { var op = parseFloat(val); if (!(op > 0.02)) return; }
            if (p === 'float' || p === 'inset') return;
            out.push(p + ':' + val);
        });
        return out.join(';');
    }

    // class 白名单：只能是我们的命名空间 ccbN（防止用宿主页的 class 挂钩别处的样式）
    function _bClassOk(v) {
        // ★ 共享样式表模式下类名是命名空间化的 k+7位hex；兼容旧的 ccbN
        return /^(ccb\d+|k[0-9a-f]{5,8})( (ccb\d+|k[0-9a-f]{5,8}))*$/.test(String(v || '').trim());
    }

    // 纯字符串 CSS 清洗（只留「选择器里含命名空间类」的普通规则；丢所有 at-rule）
    function sanitizeBlockCss(css) {
        if (!css) return '';
        var src = String(css).slice(0, 60000).replace(/\/\*[\s\S]*?\*\//g, '');
        var out = [], i = 0, total = 0;
        while (i < src.length) {
            var b = src.indexOf('{', i);
            if (b < 0) break;
            var sel = src.slice(i, b).trim();
            // 配对右括号（支持嵌套，否则 @media 包块会把后面规则的位置带偏）
            var depth = 0, e = -1;
            for (var q = b; q < src.length; q++) {
                if (src[q] === '{') depth++;
                else if (src[q] === '}') { depth--; if (depth === 0) { e = q; break; } }
            }
            if (e < 0) break;
            var body = src.slice(b + 1, e);
            i = e + 1;
            if (!sel || sel.charAt(0) === '@' || sel.indexOf('@') >= 0) continue;
            if (!/^[\s,>+~.#:()\-a-zA-Z0-9_]*$/.test(sel)) continue;   // 不允许属性选择器
            if (!/ccb\d+/.test(sel)) continue;                          // 必须命中我们的命名空间
            var cb = _bCleanStyle(body);
            if (!cb) continue;
            var rule = sel + '{' + cb + '}';
            if (total + rule.length > 55000) break;
            out.push(rule); total += rule.length;
        }
        return out.join('');
    }

    function _bCleanAttr(name, value) {
        var n = String(name || '').toLowerCase();
        if (n === 'class') { return _bClassOk(value) ? 'class="' + value.replace(/"/g, '') + '"' : ''; }
        if (n === 'id') {   // ★ 只允许我们自己生成的图标 id（去重后的 <use> 要靠它）
            var iv = String(value || '').trim();
            return /^ccI\d+$/.test(iv) ? 'id="' + iv + '"' : '';
        }
        if (!_B_ATTRSET[n]) return '';
        var v = String(value == null ? '' : value);
        // ★ 2026-09-23：data:image 的图标 URI 常常一两千字符，一刀切 600 会把 URI 剪断成破图。
        //   图片地址/内联样式不参与 600 字截断（前者有协议白名单，后者已逐条过属性白名单）。
        var _isUri = (n === 'src' || n === 'xlink:href' || n === 'href');
        // ★ 2026-09-24：d / points 是积木形状的几何数据，长积木单条能到几千上万字符，
        //   一刀切 600 会把路径剪断 → 浏览器报 `attribute d: Unexpected end of attribute`。
        var _isGeom = (n === 'd' || n === 'points');
        // ★ 2026-09-24：旧消息里被 600 字上限剪断的 d（长度正好 600）会一直刷
        //   `<path> attribute d: Unexpected end of attribute` 报错 → 直接丢掉这条残缺路径。
        if (_isGeom && v.length === 600 && /[,\s]\d*\.?\d*$/.test(v)) return '';
        if (n !== 'style' && !_isUri && !_isGeom && v.length > 600) v = v.slice(0, 600);
        if (_isGeom && v.length > 200000) return '';
        if (_isUri && v.length > 20000) return '';
        if (/^on/i.test(n)) return '';
        if (_isUri) {
            // 只放行：https 图片、data:image、以及同文档的 #id 引用（图标 symbol）
            var u = v.replace(/[\u0000-\u0020]/g, '');
            if (!/^(https:\/\/|data:image\/|#)/i.test(u)) return '';
        }
        return _B_ATTRSET[n] + '="' + v.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;') + '"';
    }

    // 纯字符串清洗（不依赖 DOM，客户端/服务端/Node 测试三处同源）
    // ★ 2026-09-24：老数据里 opacity="0" 属性也会让整块隐形（新采集已不带，但旧消息要能救）
    function sanitizeBlockHtml(html) {
        if (!html) return '';
        html = String(html).replace(/\sopacity="\s*(0|0?\.0+)\s*"/gi, '');
        var src = String(html).slice(0, 1200000);
        var out = '';
        var re = /<\s*(\/?)\s*([a-zA-Z][a-zA-Z0-9:-]*)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>/g;
        var last = 0, m, skipDepth = 0;
        while ((m = re.exec(src))) {
            var before = src.slice(last, m.index);
            if (!skipDepth) out += before.replace(/[<>]/g, '');
            last = m.index + m[0].length;
            var closing = m[1] === '/';
            var tag = m[2].toLowerCase();
            var attrsRaw = m[3] || '';
            if (tag === 'script' || tag === 'style' || tag === 'iframe' || tag === 'object' || tag === 'embed' || tag === 'link' || tag === 'meta' || tag === 'form') {
                if (!closing) skipDepth++;
                else if (skipDepth) skipDepth--;
                continue;
            }
            if (!_B_TAGSET[tag]) continue;                    // 不在白名单 → 整对标签丢掉（内容保留）
            var keepName = (tag === 'clippath') ? 'clipPath' : tag;
            if (closing) { out += '</' + keepName + '>'; continue; }
            var parts = [];
            var ar = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/g, am;
            while ((am = ar.exec(attrsRaw))) {
                var an = am[1], av = am[2];
                if (av && (av[0] === '"' || av[0] === "'")) av = av.slice(1, -1);
                if (an.toLowerCase() === 'style') {
                    var cs = _bCleanStyle(av);
                    if (cs) parts.push('style="' + cs.replace(/"/g, '') + '"');
                } else {
                    var pa = _bCleanAttr(an, av);
                    if (pa) parts.push(pa);
                }
            }
            out += '<' + keepName + (parts.length ? ' ' + parts.join(' ') : '') + '>';
        }
        if (!skipDepth) out += src.slice(last).replace(/[<>]/g, '');
        return out;
    }

    // ===== 积木 XML（「放入积木」用）：XML 不放进 HTML（会被清洗器当未知标签），而是放在内存池里按 id 引用 =====
    // ★ 2026-09-24：变量定义（id→名字）跟 XML 一起存池 —— XML 里只有变量 id，换个作品会显示「?」，
    //    带上名字才能在目标作品里先建出来。
    var _xmlPool = {}, _varsPool = {}, _xmlSeq = 0;
    function _xmlRef(xml, vars) {
        try {
            var id = 'x' + (++_xmlSeq);
            _xmlPool[id] = String(xml).slice(0, 200000);
            var vs = [];
            if (vars && vars.length) {
                for (var i = 0; i < vars.length && i < 200; i++) {
                    var v = vars[i];
                    if (!v || !v.id || !v.name) continue;
                    // ★ 2026-09-25：云变量要带上 is_cloud / cloud_type / cvid（否则插入端建不出云变量）
                    var _o = { id: String(v.id).slice(0, 64), name: String(v.name).slice(0, 60), type: v.type === 'list' ? 'list' : 'any', is_global: v.is_global !== false };
                    if (v.is_cloud) { _o.is_cloud = true; _o.cloud_type = String(v.cloud_type || 'private'); _o.cvid = String(v.cvid || ''); }
                    vs.push(_o);
                }
            }
            if (vs.length) _varsPool[id] = vs;
            return id;
        } catch (e) { return ''; }
    }
    function blockXmlOf(id) { try { return _xmlPool[String(id)] || ''; } catch (e) { return ''; } }
    function blockVarsOf(id) { try { return _varsPool[String(id)] || []; } catch (e) { return []; } }

    function _ensureBlocksCss(url) {
        try {
            if (typeof document === 'undefined' || !url) return;
            if (document.getElementById('cc-blocks-css')) return;
            var l = document.createElement('link');
            l.id = 'cc-blocks-css'; l.rel = 'stylesheet'; l.href = url;
            (document.head || document.documentElement).appendChild(l);
        } catch (e) {}
    }

    // ★ 2026-09-24：编程猫的图标精灵（运算符／“的”等）—— 运算类积木里的 `<use xlink:href="#icon…">`
    //   指向页面里的 `<symbol>`。消息只带 <use>，聊天页没有那些符号定义 → 图标全空。
    //   新采集会把符号一起打包（见 kitten4-collab 的 _inlineUseSymbols），这里再兜一层：
    //   把常用符号按**原 id** 注入一次隐藏 sprite，老消息也能直接显示出来。
    var _ICON_SPRITE = "<symbol id=\"iconjianhao2x\" viewBox=\"0 0 1024 1024\"><path d=\"M204.8 460.8m51.2 0l512 0q51.2 0 51.2 51.2l0 0q0 51.2-51.2 51.2l-512 0q-51.2 0-51.2-51.2l0 0q0-51.2 51.2-51.2Z\"></path></symbol><symbol id=\"iconjiahao2x\" viewBox=\"0 0 1024 1024\"><path d=\"M512 204.8a51.2 51.2 0 0 1 51.2 51.2v204.8h204.8a51.2 51.2 0 0 1 0 102.4h-204.8v204.8a51.2 51.2 0 0 1-102.4 0v-204.8H256a51.2 51.2 0 0 1 0-102.4h204.8V256a51.2 51.2 0 0 1 51.2-51.2z\"></path></symbol><symbol id=\"iconchuhao2x\" viewBox=\"0 0 1024 1024\"><path d=\"M204.8 460.8m51.2 0l512 0q51.2 0 51.2 51.2l0 0q0 51.2-51.2 51.2l-512 0q-51.2 0-51.2-51.2l0 0q0-51.2 51.2-51.2Z\"></path><path d=\"M512 281.6m-76.8 0a76.8 76.8 0 1 0 153.6 0 76.8 76.8 0 1 0-153.6 0Z\"></path><path d=\"M512 742.4m-76.8 0a76.8 76.8 0 1 0 153.6 0 76.8 76.8 0 1 0-153.6 0Z\"></path></symbol><symbol id=\"icondengyu2x\" viewBox=\"0 0 1024 1024\"><path d=\"M204.8 358.4m51.2 0l512 0q51.2 0 51.2 51.2l0 0q0 51.2-51.2 51.2l-512 0q-51.2 0-51.2-51.2l0 0q0-51.2 51.2-51.2Z\"></path><path d=\"M204.8 563.2m51.2 0l512 0q51.2 0 51.2 51.2l0 0q0 51.2-51.2 51.2l-512 0q-51.2 0-51.2-51.2l0 0q0-51.2 51.2-51.2Z\"></path></symbol><symbol id=\"iconbudengyu2x\" viewBox=\"0 0 1024 1024\"><path d=\"M693.0432 258.56a51.2 51.2 0 0 1 72.3968 72.3968L737.9968 358.4 768 358.4a51.2 51.2 0 0 1 0 102.4h-132.4032l-102.4 102.4H768a51.2 51.2 0 0 1 0 102.4H430.7968l-99.84 99.84a51.2 51.2 0 0 1-67.584 4.2496l-4.8128-4.2496a51.2 51.2 0 0 1 0-72.3968l27.4432-27.4944L256 665.6a51.2 51.2 0 0 1 0-102.4h132.352l102.4-102.4H256a51.2 51.2 0 1 1 0-102.4h337.152z\"></path></symbol><symbol id=\"iconxiaoyu2x\" viewBox=\"0 0 1024 1024\"><path d=\"M279.04 471.296a76.8 76.8 0 0 0 18.3296 101.632l6.0928 4.1984 374.8352 234.2912a51.2 51.2 0 0 0 59.1872-83.3536l-4.9152-3.4816L392.3968 512l340.1728-212.5824a51.2 51.2 0 0 0 19.2-65.28l-2.9184-5.2736a51.2 51.2 0 0 0-65.28-19.1488l-5.2736 2.8672-374.8352 234.2912a76.8 76.8 0 0 0-24.4224 24.4224z\"></path></symbol><symbol id=\"icondayu2x\" viewBox=\"0 0 1024 1024\"><path d=\"M744.96 471.296a76.8 76.8 0 0 1-18.3296 101.632l-6.0928 4.1984-374.8352 234.2912a51.2 51.2 0 0 1-59.1872-83.3536l4.9152-3.4816L631.6032 512 291.4304 299.4176a51.2 51.2 0 0 1-19.1488-65.28l2.8672-5.2736a51.2 51.2 0 0 1 65.28-19.1488l5.2736 2.8672 374.8352 234.2912a76.8 76.8 0 0 1 24.4224 24.4224z\"></path></symbol><symbol id=\"iconxiaoyudengyu2x\" viewBox=\"0 0 1024 1024\"><path d=\"M301.056 583.3728l5.5808 2.1504 431.4624 197.12a51.2 51.2 0 0 1-37.0176 95.3344l-5.5808-2.2016-431.4112-197.12a51.2 51.2 0 0 1 31.2832-96.768l5.6832 1.4848z m460.544-403.4048a51.2 51.2 0 0 1-14.8992 66.4064l-5.0688 3.2256-371.0464 205.7216 367.0528 163.5328a51.2 51.2 0 0 1 28.0576 61.952l-2.1504 5.632a51.2 51.2 0 0 1-61.952 28.0576l-5.632-2.1504-413.9008-184.32a76.8 76.8 0 0 1-12.288-133.4272l6.2976-3.8912 415.8976-230.7072a51.2 51.2 0 0 1 69.632 19.968z\"></path></symbol><symbol id=\"icondayudengyu2x\" viewBox=\"0 0 1024 1024\"><path d=\"M701.0816 583.3728l-5.5808 2.1504-431.4112 197.12a51.2 51.2 0 0 0 36.9664 95.3344l5.5808-2.2016 431.4624-197.12a51.2 51.2 0 0 0-31.3344-96.768l-5.632 1.4848zM240.64 179.968a51.2 51.2 0 0 0 14.848 66.4064l5.12 3.2256 370.9952 205.7216-367.0528 163.5328a51.2 51.2 0 0 0-28.0064 61.952l2.048 5.632a51.2 51.2 0 0 0 62.0544 28.0576l5.632-2.1504 413.8496-184.32a76.8 76.8 0 0 0 12.288-133.4272l-6.2464-3.8912-415.9488-230.7072a51.2 51.2 0 0 0-69.632 19.968z\"></path></symbol><symbol id=\"iconicn_character_of\" viewBox=\"0 0 1024 1024\"><path d=\"M512 97.52381c188.513524 0 341.333333 151.259429 341.333333 337.334857v424.033523A67.779048 67.779048 0 0 1 785.066667 926.47619c-37.692952 0-56.222476-18.724571-66.706286-54.613333-10.435048-35.84-36.717714-60.562286-67.096381-60.562286-30.427429 0-59.392 23.064381-69.436952 60.611048C571.830857 909.409524 550.034286 926.47619 512 926.47619c-37.692952 0-56.612571-15.11619-66.706286-54.613333-10.044952-39.448381-34.718476-60.562286-67.096381-60.562286-32.426667 0-58.61181 22.576762-69.436952 60.611048C298.032762 909.897143 276.967619 926.47619 238.933333 926.47619c-37.692952 0-68.266667-29.744762-68.266666-67.584V434.858667C170.666667 248.58819 323.876571 97.52381 512 97.52381z m136.533333 224.79238a114.102857 114.102857 0 0 0-87.673904 40.764953c-4.583619 5.461333 4.096 15.311238 9.459809 12.434286 9.703619-5.266286 20.870095-8.240762 32.670476-8.240762 37.741714 0 68.266667 30.232381 68.266667 67.437714 0 37.254095-30.524952 67.437714-68.266667 67.437714-12.092952 0-23.405714-3.120762-33.304381-8.582095-5.168762-2.925714-13.409524 7.265524-9.020952 12.53181a114.102857 114.102857 0 0 0 87.868952 41.008761c62.854095 0 113.761524-50.322286 113.761524-112.39619 0-62.073905-50.907429-112.39619-113.761524-112.396191z m-273.066666 0c-34.474667 0-65.340952 15.11619-86.211048 39.009524-4.973714 5.753905 3.413333 16.579048 9.118476 13.55581 9.45981-4.87619 20.187429-7.606857 31.597715-7.606857 37.692952 0 68.266667 30.232381 68.266666 67.437714 0 37.254095-30.573714 67.437714-68.266666 67.437714-11.751619 0-22.820571-2.925714-32.475429-8.094476-6.046476-3.218286-14.969905 5.948952-10.24 11.702857a114.102857 114.102857 0 0 0 88.210286 41.350095c62.854095 0 113.761524-50.322286 113.761523-112.39619C489.22819 372.638476 438.369524 322.31619 375.466667 322.31619z\"></path></symbol><symbol id=\"iconxuanzhuan\" viewBox=\"0 0 1024 1024\"><path d=\"M249.6 268.8l3.072 4.864 64 128a32 32 0 0 1-54.272 33.536l-3.0208-4.864-32.2048-64.3584a320 320 0 0 0 412.16 439.7056 32 32 0 1 1 25.4464 58.7264 384 384 0 0 1-503.296-509.3376l-51.2 25.5488a32 32 0 0 1-39.8848-9.4208l-3.0208-4.864a32 32 0 0 1 9.4208-39.936l4.9152-3.0208 128-64a32 32 0 0 1 39.8848 9.4208zM512 128a384 384 0 0 1 350.5664 540.9792l51.0976-25.6a32 32 0 0 1 39.936 9.4208l3.0208 4.864a32 32 0 0 1-9.4208 39.936l-4.9152 3.0208-128 64a32 32 0 0 1-39.8848-9.4208l-3.072-4.864-64-128a32 32 0 0 1 54.272-33.536l3.0208 4.864 32.256 64.3584a320 320 0 0 0-412.9792-439.296 32 32 0 1 1-25.7024-58.6752A382.7712 382.7712 0 0 1 512 128z\"></path></symbol><symbol id=\"iconyincang\" viewBox=\"0 0 1024 1024\"><path d=\"M144.2304 107.52l3.9936 3.3792 757.3504 761.2416c11.264 11.3152 11.264 29.696 0 40.96a28.672 28.672 0 0 1-36.7104 3.3792l-3.9936-3.3792-111.8208-112.3328c-73.8304 36.6592-158.5152 58.0608-241.0496 58.0608-222.72 0-460.8-155.5968-460.8-347.4944 0-100.7616 65.6384-191.488 160.256-254.976L107.52 151.8592a29.0816 29.0816 0 0 1 0-40.96 28.672 28.672 0 0 1 36.7104-3.3792z m-35.4304 403.8144c0 147.0464 197.9904 289.536 403.2 289.536 69.2736 0 137.728-16.2304 197.9904-43.3664L634.368 681.472a211.968 211.968 0 0 1-120.1664 37.0176c-115.5584 0-209.6128-91.5456-209.6128-204.9024 0-45.824 15.36-88.064 41.216-122.112L253.0304 298.1376C167.0144 353.1776 108.8 431.616 108.8 511.3344zM512 163.84c222.72 0 460.8 155.5968 460.8 347.4944 0 79.9232-41.3184 153.6-105.6256 212.2752l-40.96-41.1136c54.784-49.664 88.9856-110.0288 88.9856-171.1616 0-147.0464-197.9904-289.5872-403.2-289.5872-43.0592 0-85.8624 6.2976-126.5152 17.5616l-45.824-46.0288A538.112 538.112 0 0 1 512 163.84z m-149.76 349.696c0 80.9984 67.84 147.0464 152.0128 147.0464a155.136 155.136 0 0 0 78.4384-21.0944L387.1232 432.896a142.9504 142.9504 0 0 0-24.8832 80.6912z m152.0128-204.9024c115.5072 0 209.5616 91.5456 209.5616 204.9536 0 19.968-2.9184 39.2704-8.3456 57.4976l-49.4592-49.664 0.2048-7.8336c0-77.8752-62.72-141.9264-142.336-146.7392L512 366.5408l-50.944-51.2c16.9984-4.4032 34.816-6.656 53.1968-6.656z\"></path></symbol><symbol id=\"iconsuoding\" viewBox=\"0 0 1024 1024\"><path d=\"M513.3824 102.4c97.5872 0 181.76 62.8736 220.416 153.6h-61.5936c-30.0544-50.7392-79.872-86.1696-137.5232-93.184l-10.9056-1.024-10.3936-0.3072c-101.12 0-183.7056 86.8864-188.7744 196.096l-0.256 10.6496V449.024h502.7328c49.5616 0 90.2656 35.84 94.208 81.3568L921.6 537.6v295.424c0 46.4384-38.1952 84.5824-86.784 88.2688l-7.7312 0.3072H196.9152c-49.5616 0-90.2656-35.84-94.208-81.3568L102.4 833.024V537.6c0-46.4896 38.1952-84.6336 86.784-88.32l7.7312-0.3072H270.336V368.2304C270.336 221.44 379.136 102.4 513.3824 102.4z m313.7024 405.6576H196.9152c-15.6672 0-28.672 10.752-31.0784 24.7296l-0.4096 4.8128v295.424a30.208 30.208 0 0 0 26.368 29.1328l5.12 0.3584h630.1696c15.6672 0 28.672-10.752 31.0784-24.7296l0.4096-4.8128V537.6c0-16.3328-14.08-29.5424-31.488-29.5424z m-312.832 59.0848c14.336 0 26.3168 10.4448 28.7744 24.2176l0.512 5.3248v177.2032a29.3888 29.3888 0 0 1-29.2864 29.5424 29.3376 29.3376 0 0 1-28.7744-24.2176l-0.512-5.3248v-177.2032c0-16.3328 13.1072-29.5424 29.2864-29.5424z\"></path></symbol><symbol id=\"iconicon_fuzhi\" viewBox=\"0 0 1024 1024\"><path d=\"M810.666667 85.333333A128 128 0 0 1 938.666667 213.333333v426.666667A128 128 0 0 1 810.666667 768H768v42.666667a128 128 0 0 1-115.712 127.402666L640 938.666667h-426.666667a128 128 0 0 1-127.402666-115.712L85.333333 810.666667v-426.666667a128 128 0 0 1 115.712-127.402667L213.333333 256H256v-42.666667a128 128 0 0 1 115.712-127.402666L384 85.333333zM256 341.333333h-42.666667a42.666667 42.666667 0 0 0-41.984 34.986667L170.666667 384v426.666667a42.666667 42.666667 0 0 0 34.986666 41.984L213.333333 853.333333h426.666667a42.666667 42.666667 0 0 0 41.984-34.986666L682.666667 810.666667V768H384a128 128 0 0 1-127.402667-115.712L256 640V341.333333z m554.666667-170.666666h-426.666667a42.666667 42.666667 0 0 0-42.666667 42.666666v426.666667a42.666667 42.666667 0 0 0 42.666667 42.666667h426.666667a42.666667 42.666667 0 0 0 42.666666-42.666667v-426.666667a42.666667 42.666667 0 0 0-42.666666-42.666666z\"></path></symbol><symbol id=\"iconicon_down1\" viewBox=\"0 0 1024 1024\"><path d=\"M462.848 676.992L279.488 456.96a64 64 0 0 1 49.152-104.96h366.72a64 64 0 0 1 49.152 104.96l-183.36 220.032a64 64 0 0 1-98.304 0z\"></path></symbol><symbol id=\"iconicon_pingmuzhankai\" viewBox=\"0 0 1024 1024\"><path d=\"M672 140.8a83.2 83.2 0 0 1 83.2 83.2v576a83.2 83.2 0 0 1-83.2 83.2h-320a83.2 83.2 0 0 1-83.2-83.2v-576a83.2 83.2 0 0 1 83.2-83.2h320z m-19.2 102.4H371.2v537.6h281.6V243.2zM192 272a48 48 0 0 1 0 96h-48v288H192a48 48 0 1 1 0 96H96A48 48 0 0 1 48 704V320a48 48 0 0 1 48-48z m736 0a48 48 0 0 1 48 48v384a48 48 0 0 1-48 48H832a48 48 0 1 1 0-96h48v-288H832a48 48 0 1 1 0-96h96z\"></path></symbol>";
    var _ICON_MAP = null;
    // 解析出 id -> <symbol …> 标记，供下面按需内联
    function _iconMap() {
        if (_ICON_MAP) return _ICON_MAP;
        _ICON_MAP = {};
        try {
            var re = /<symbol\s+id="([^"]+)"[^>]*>[\s\S]*?<\/symbol>/g, m;
            while ((m = re.exec(_ICON_SPRITE))) _ICON_MAP[m[1]] = m[0];
        } catch (e) {}
        return _ICON_MAP;
    }
    // ★ 老消息只存了 `<use xlink:href="#iconxxx">`，符号定义在编辑器页面里 —— 聊天页没有，
    //   结果是「运算框里没有运算符」。这里把引用到的符号内联进**这条消息自己的 svg**，
    //   id 改成唯一名（ccI<随机>N）：不污染宿主页 id，也不会两条消息抢同一个符号。
    //   （新采集的消息已自带 <defs>，这里自然什么都不做。）
    function _inlineIcons(html) {
        try {
            var s = String(html || '');
            if (!s || s.indexOf('#icon') < 0) return s;
            var map = _iconMap();
            var used = {}, m, re = /(?:xlink:href|href)="#(icon[A-Za-z0-9_]+)"/g;
            while ((m = re.exec(s))) { if (map[m[1]]) used[m[1]] = 1; }
            var keys = Object.keys(used);
            if (!keys.length) return s;
            var base = 'ccI' + Math.floor(Math.random() * 1000000000);
            var defs = [];
            for (var i = 0; i < keys.length; i++) {
                var oid = keys[i], nid = base + (i + 1);
                defs.push(String(map[oid]).replace('<symbol id="' + oid + '"', '<symbol id="' + nid + '"'));
                s = s.split('"#' + oid + '"').join('"#' + nid + '"');
            }
            var blk = '<defs>' + defs.join('') + '</defs>';
            if (/^\s*<svg\b/i.test(s)) s = s.replace(/(<svg\b[^>]*>)/i, '$1' + blk);
            else s = blk + s;
            return s;
        } catch (e) { return html; }
    }

    // ★ 2026-09-25：同一条载荷里出现**重复 id**（旧的多段打包：每段都从 ccI0 开始）
    //   → 所有 `<use href="#ccI0">` 都解析到第一段那张图，图标就“满天飞”。
    //   修法：重复 id 的第 2..n 个改成唯一名，然后把 `<use>` **按文档顺序**绑定到同序的目标
    //   （载荷就是各段按顺序拼起来的，所以同序 = 同一段）。老数据也一并救回，不用重发。
    function _fixDupIds(html) {
        try {
            var s = String(html || '');
            if (!s || s.indexOf('id="ccI') < 0) return s;
            if (typeof document === 'undefined' || !document.body) return s;
            var host = document.createElement('div');
            host.setAttribute('style', 'position:absolute;left:-99999px;top:0;width:0;height:0;overflow:hidden;pointer-events:none');
            host.innerHTML = s;
            var seenId = {}, dupKeys = [];
            var withId = host.querySelectorAll('[id]');
            for (var i = 0; i < withId.length; i++) {
                var idv = withId[i].getAttribute('id');
                if (!idv || idv.indexOf('ccI') !== 0) continue;
                if (seenId[idv]) { if (dupKeys.indexOf(idv) < 0) dupKeys.push(idv); }
                else seenId[idv] = 1;
            }
            if (!dupKeys.length) return s;
            var queues = {}, seq = 0;
            for (var k = 0; k < dupKeys.length; k++) {
                var base = dupKeys[k];
                queues[base] = [base];
                var all = host.querySelectorAll('[id="' + base + '"]');
                for (var j = 1; j < all.length; j++) {
                    var nid = base + (900000 + (++seq));
                    all[j].setAttribute('id', nid);
                    queues[base].push(nid);
                }
            }
            var counters = {}, refs = host.querySelectorAll('use');
            for (var r = 0; r < refs.length; r++) {
                var h = refs[r].getAttribute('xlink:href') || refs[r].getAttribute('href') || '';
                if (h.charAt(0) !== '#') continue;
                var nm = h.slice(1), q = queues[nm];
                if (!q) continue;
                var idx = counters[nm] || 0;
                counters[nm] = idx + 1;
                var pick = q[Math.min(idx, q.length - 1)];
                if (pick !== nm) {
                    refs[r].removeAttribute('xlink:href');
                    refs[r].setAttributeNS('http://www.w3.org/1999/xlink', 'xlink:href', '#' + pick);
                    try { refs[r].setAttribute('href', '#' + pick); } catch (e) {}
                }
            }
            return host.innerHTML;
        } catch (e) { return html; }
    }

    // ★ 2026-09-25：气泡里的图标引用清洗（旧消息 + 新消息都走这里）。
    //   用户报的「积木发出去左下角有一个多余的头积木图标」，实测（项目 297795250 那条云变量脚本，
    //   html 里 `<use xlink:href="#ccI0">` 指向一张 `<image>`——就是云变量图标 icn/24_cloudVariable）
    //   根因：<use> 指向 <image> 时 Chrome 渲染不稳，直接画成一个**破裂图标**盖在积木上。
    //   处理：
    //     1) 指向本文件里没有的 id → 删；
    //     2) 指向 <image>（编辑器里的隐藏图标精灵）→ 也删（否则气泡里凭空多出一个错位图标）；
    //     3) 指向 <symbol>/<g>/图形 → 浏览器本来就渲染得对，不动。
    function _fixLocalRefs(html) {
        try {
            var s = String(html || '');
            if (!s || s.indexOf('<use') < 0) return s;
            if (typeof document === 'undefined' || !document.body) return s;
            var host = document.createElement('div');
            host.setAttribute('style', 'position:absolute;left:-99999px;top:0;width:0;height:0;overflow:hidden;pointer-events:none');
            host.innerHTML = s;
            var byId = {}, withId = host.querySelectorAll('[id]');
            for (var i = 0; i < withId.length; i++) byId[withId[i].getAttribute('id')] = withId[i];
            var changed = 0;
            var uses = Array.prototype.slice.call(host.querySelectorAll('use'));
            for (var j = 0; j < uses.length; j++) {
                var u = uses[j];
                var h = u.getAttribute('xlink:href') || u.getAttribute('href') || '';
                if (h.charAt(0) !== '#') continue;
                var t = byId[h.slice(1)];
                if (!t) { try { if (u.parentNode) { u.parentNode.removeChild(u); changed++; } } catch (e) {} continue; }
                // ★ 2026-09-25：指向 <symbol>/<g>/形状的引用浏览器本来就渲染得对，不动。
                if (/^(symbol|g|path|circle|rect|ellipse|polygon|polyline|line)$/i.test(String(t.tagName || ''))) continue;
                // ★ 2026-09-25：指向 <image> 的**不是**垃圾 —— 那是正经图标（发送端给重复图标去重时
                //   就是存成 `<image id="ccIN">` + 其它位置 `<use href="#ccIN">`）。之前在这里一律删，
                //   直接把重复位置的图标全删没了（用户报的「发出去的积木丢失了物理/云/其它图标」）。
                //   另外：<use> 指向 <image> 时目标会连带自己的 transform 一起克隆，若 <use> 上也抄了一份
                //   transform 就是双重变换（图标偏位）。所以这里**用目标 <image> 本体替换 <use>**，
                //   并且不继承 <use> 的 transform —— 渲染结果和第一处一模一样、位置也对。
                if (String(t.tagName || '').toLowerCase() === 'image') {
                    try {
                        var g2 = document.createElementNS('http://www.w3.org/2000/svg', 'g');
                        var cp = t.cloneNode(true);
                        try { cp.removeAttribute('id'); } catch (e) {}
                        g2.appendChild(cp);
                        u.parentNode.replaceChild(g2, u); changed++;
                    } catch (e) {}
                    continue;
                }
                try { if (u.parentNode) { u.parentNode.removeChild(u); changed++; } } catch (e) {}
            }
            return changed ? host.innerHTML : s;
        } catch (e) { return html; }
    }

    // 气泡里的积木：优先用积木自己的 CSS（class + 规则），没 CSS 时才退回内联样式
    // ★ 2026-09-24：只有 SVG 碎片没有外层 <svg> 时，HTML 里根本不渲染 → 一片空白。
    //   而且碎片的坐标是「画布用户坐标」（可能远离原点），猜 viewBox 会裁成空白。
    //   做法：挂到一个隐形宿主里，用 getBBox() 量真实范围再定 viewBox，并回写修正后的尺寸。
    var _SVGNS = 'http://www.w3.org/2000/svg';
    var _FRAG_RE = /^\s*<(g|path|rect|circle|ellipse|line|polyline|polygon|text|image|use|defs|tspan|clipPath|linearGradient|radialGradient|mask|filter)\b/i;
    function _simpleWrap(s, w, h) {
        var W = Math.max(1, Number(w) || 100), H = Math.max(1, Number(h) || 100);
        return '<svg xmlns="' + _SVGNS + '" width="' + W + '" height="' + H +
            '" viewBox="0 0 ' + W + ' ' + H + '" style="overflow:visible;display:block">' + s + '</svg>';
    }
    function _ensureSvgWrap(clean, w, h) {
        try {
            var s = String(clean || '');
            if (!s || /^\s*<svg\b/i.test(s)) return { html: s, w: w, h: h };
            if (!_FRAG_RE.test(s)) return { html: s, w: w, h: h };
            if (typeof document === 'undefined' || !document.body) return { html: _simpleWrap(s, w, h), w: w, h: h };
            var host = document.createElement('div');
            host.setAttribute('style', 'position:absolute;left:-99999px;top:0;width:0;height:0;overflow:hidden;pointer-events:none');
            var svg = document.createElementNS(_SVGNS, 'svg');
            svg.setAttribute('xmlns', _SVGNS);
            svg.setAttribute('style', 'position:absolute;left:0;top:0;overflow:visible');
            try { svg.innerHTML = s; } catch (e) { return { html: _simpleWrap(s, w, h), w: w, h: h }; }
            host.appendChild(svg);
            document.body.appendChild(host);
            var bb = null;
            try { if (svg.getBBox) bb = svg.getBBox(); } catch (e) { bb = null; }
            try { document.body.removeChild(host); } catch (e) {}
            if (!bb || !(bb.width > 0) || !(bb.height > 0)) return { html: _simpleWrap(s, w, h), w: w, h: h };
            var pad = 2;
            var x = Math.floor(bb.x - pad), y = Math.floor(bb.y - pad);
            var W = Math.ceil(bb.width + pad * 2), H = Math.ceil(bb.height + pad * 2);
            W = Math.min(9000, Math.max(1, W)); H = Math.min(9000, Math.max(1, H));
            return {
                html: '<svg xmlns="' + _SVGNS + '" width="' + W + '" height="' + H + '" viewBox="' + x + ' ' + y +
                    ' ' + W + ' ' + H + '" style="overflow:visible;display:block">' + s + '</svg>',
                w: W, h: H
            };
        } catch (e) { return { html: String(clean || ''), w: w, h: h }; }
    }

    function blockBubbleHtml(block, opt) {
        try {
            if (!block || !block.html) return '';
            var clean = _inlineIcons(sanitizeBlockHtml(block.html));
            clean = _fixDupIds(clean);
            clean = _fixLocalRefs(clean);
            if (!clean) return '';
            var css = sanitizeBlockCss(block.css);
            var w = Math.max(1, Math.min(8000, Number(block.w) || 0));
            var h = Math.max(1, Math.min(8000, Number(block.h) || 0));
            var _wr = _ensureSvgWrap(clean, w, h);
            clean = _wr.html; w = Math.max(1, Math.min(8000, Number(_wr.w) || w)); h = Math.max(1, Math.min(8000, Number(_wr.h) || h));
            var inner = (css ? '<style>' + css + '</style>' : '') + clean;
            // ★ 共享样式表模式：注入一次托管 CSS（域名白名单，防外人塞地址）+ 把主题变量写在本包裹上（作用域隔离）
            var _cssUrl = '';
            try {
                /* 安全修复（M3）：用 URL 解析比对主机名，不再拼正则（旧正则未转义，仿冒域名可通过） */
                if (block.cssUrl) {
                    var _cu = new URL(String(block.cssUrl));
                    if (_cu.protocol === 'https:' && _cu.host === CC_HOST && !_cu.search && !_cu.hash &&
                        /^\/[A-Za-z0-9._-]{1,64}\.css$/.test(_cu.pathname)) _cssUrl = _cu.href;
                }
            } catch (e) {}
            if (_cssUrl) _ensureBlocksCss(_cssUrl);
            var _vars = '';
            try {
                if (block.cssVars) {
                    _vars = String(block.cssVars).split(';').filter(function (d) {
                        return /^--[A-Za-z0-9_-]{1,40}\s*:\s*[^;{}<>"']{1,60}$/.test(String(d).trim());
                    }).join(';').slice(0, 2000);
                }
            } catch (e) {}
            if (!w || !h) return '<div class="cm-block-wrap"><div class="cm-block-inner">' + inner + '</div></div>';
            var max = 208, maxH = 320;          // 高度也限：长脚本不能把气泡撑成一根长条
            var k = Math.min(1, max / w, maxH / h);
            var boxW = Math.round(w * k), boxH = Math.round(h * k);
            // data-w/h：供全屏预览用原始尺寸（不丢精度）；点击整个气泡图打开预览
            // ★ 2026-09-25：「放入积木」只有 K4 能用（社区/官网侧一律不出现）
            var _allowIns = (opt && typeof opt.allowInsert === 'boolean') ? opt.allowInsert : _insertEnabled;
            var ins = '';
            if (block.xml && _allowIns) {
                var xid = _xmlRef(block.xml, block.vars);
                if (xid) ins = '<button type="button" class="cm-block-insert" data-xml-id="' + xid + '" title="把这段积木插入当前代码页">' +
                    '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14M5 12h14"></path></svg><span>放入积木</span></button>';
            }
            return '<div class="cm-block-wrap" data-w="' + w + '" data-h="' + h + '" role="button" tabindex="0" title="点击查看完整积木" style="width:' + boxW + 'px;height:' + boxH + 'px;' + (_vars ? _vars + ';' : '') + '">' +
                '<div class="cm-block-inner" style="width:' + w + 'px;height:' + h + 'px;transform:scale(' + (Math.round(k * 10000) / 10000) + ');transform-origin:0 0;">' + inner + '</div></div>' + ins;
        } catch (e) { return ''; }
    }

    // ===== 积木全屏预览（点气泡里的积木 → 遮罩 + 拖动平移 / 滚轮缩放 / 自动适应）=====
    var _bpEl = null, _bpState = { k: 1, x: 0, y: 0, w: 1, h: 1 }, _bpSrcBtn = null;
    var _BP_ICON = {
        out: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><line x1="5" y1="12" x2="19" y2="12"></line></svg>',
        in: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><line x1="5" y1="12" x2="19" y2="12"></line><line x1="12" y1="5" x2="12" y2="19"></line></svg>',
        fit: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"></path></svg>',
        ins: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14M5 12h14"></path></svg>',
        close: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><line x1="6" y1="6" x2="18" y2="18"></line><line x1="18" y1="6" x2="6" y2="18"></line></svg>'
    };
    function _bpApply() {
        try {
            var pan = _bpEl.querySelector('.cc-bp-pan');
            pan.style.transform = 'translate(' + _bpState.x + 'px,' + _bpState.y + 'px) scale(' + _bpState.k + ')';
        } catch (e) {}
    }
    function _bpZoom(f, cx, cy) {
        try {
            var k0 = _bpState.k, k1 = Math.max(0.12, Math.min(8, k0 * f));
            var r = _bpEl.querySelector('.cc-bp-stage').getBoundingClientRect();
            if (typeof cx === 'number' && typeof cy === 'number') {
                _bpState.x = (cx - r.left) - (k1 / k0) * ((cx - r.left) - _bpState.x);
                _bpState.y = (cy - r.top) - (k1 / k0) * ((cy - r.top) - _bpState.y);
            }
            _bpState.k = k1;
            _bpApply();
        } catch (e) {}
    }
    function _bpFit() {
        try {
            var r = _bpEl.querySelector('.cc-bp-stage').getBoundingClientRect();
            var k = Math.min(1, (r.width - 48) / _bpState.w, (r.height - 48) / _bpState.h);
            if (!(k > 0)) k = 1;
            _bpState.k = k;
            _bpState.x = Math.max(12, (r.width - _bpState.w * k) / 2);
            _bpState.y = Math.max(12, (r.height - _bpState.h * k) / 2);
            _bpApply();
        } catch (e) {}
    }
    function _ensurePreview() {
        if (_bpEl && document.getElementById('cc-block-preview')) return _bpEl;
        var ov = document.createElement('div');
        ov.id = 'cc-block-preview';
        ov.innerHTML =
            '<div class="cc-bp-bar"><div class="cc-bp-title">积木预览</div><div class="cc-bp-tools">' +
            '<button type="button" class="cc-bp-btn cc-bp-ins-btn" data-act="insert" title="把这段积木插入当前代码页">' + _BP_ICON.ins + '<span>放入积木</span></button>' +
            '<button type="button" class="cc-bp-btn" data-act="out" title="缩小">' + _BP_ICON.out + '</button>' +
            '<button type="button" class="cc-bp-btn" data-act="in" title="放大">' + _BP_ICON.in + '</button>' +
            '<button type="button" class="cc-bp-btn" data-act="fit" title="适应窗口">' + _BP_ICON.fit + '</button>' +
            '<button type="button" class="cc-bp-btn" data-act="close" title="关闭">' + _BP_ICON.close + '</button>' +
            '</div></div><div class="cc-bp-stage"><div class="cc-bp-pan"></div></div>' +
            '<div class="cc-bp-hint">拖动平移 · 滚轮缩放 · Esc 关闭</div>';
        (document.body || document.documentElement).appendChild(ov);
        _bpEl = ov;
        var stage = ov.querySelector('.cc-bp-stage');
        ov.addEventListener('click', function (e) {
            var t = e.target;
            var act = t && t.closest ? t.closest('[data-act]') : null;
            if (act) {
                var a = act.getAttribute('data-act');
                if (a === 'insert') { if (_bpSrcBtn) { try { _bpSrcBtn.click(); } catch (err) {} } return; }
                if (a === 'close') { blockPreviewClose(); return; }
                if (a === 'in') { _bpZoom(1.25); return; }
                if (a === 'out') { _bpZoom(0.8); return; }
                if (a === 'fit') { _bpFit(); return; }
            }
            if (t === ov || (t.closest && t.closest('.cc-bp-bar') && !t.closest('.cc-bp-btn'))) blockPreviewClose();   // 只点背景/顶栏空白关闭（点舞台是平移，不能关）
        });
        var dragging = false, sx = 0, sy = 0, moved = 0;
        stage.addEventListener('pointerdown', function (e) {
            dragging = true; moved = 0; sx = e.clientX - _bpState.x; sy = e.clientY - _bpState.y;
            try { stage.setPointerCapture(e.pointerId); } catch (err) {}
        });
        stage.addEventListener('pointermove', function (e) {
            if (!dragging) return;
            moved += Math.abs(e.movementX || 0) + Math.abs(e.movementY || 0);
            _bpState.x = e.clientX - sx; _bpState.y = e.clientY - sy; _bpApply();
        });
        stage.addEventListener('pointerup', function (e) {
            dragging = false;
            try { stage.releasePointerCapture(e.pointerId); } catch (err) {}
        });
        stage.addEventListener('wheel', function (e) { e.preventDefault(); _bpZoom(e.deltaY < 0 ? 1.12 : 0.89, e.clientX, e.clientY); }, { passive: false });
        document.addEventListener('keydown', function (e) {
            if (e.key === 'Escape' && ov.classList.contains('cc-bp-open')) blockPreviewClose();
        });
        return ov;
    }
    function blockPreviewOpen(innerEl, w, h, srcBtn) {
        try {
            if (!innerEl) return;
            var ov = _ensurePreview();
            // ★ 2026-09-25（用户要求）：老消息没带积木数据时不再弹提示文字，直接把「放入积木」按钮隐藏。
            try {
                _bpSrcBtn = srcBtn || null;
                var ib = ov.querySelector('.cc-bp-ins-btn');
                if (ib) ib.style.display = (_bpSrcBtn && _insertEnabled) ? '' : 'none';
            } catch (e) {}
            var pan = ov.querySelector('.cc-bp-pan');
            pan.innerHTML = '';
            var clone = innerEl.cloneNode(true);
            clone.style.transform = '';   // 去掉气泡里那份 scale，预览按原始尺寸
            pan.appendChild(clone);
            var wr = innerEl.getBoundingClientRect();
            _bpState.w = Math.max(1, Number(w) || wr.width || 1);
            _bpState.h = Math.max(1, Number(h) || wr.height || 1);
            ov.classList.add('cc-bp-open');
            document.documentElement.style.overflow = 'hidden';
            _bpFit();
        } catch (e) {}
    }
    function blockPreviewClose() {
        try {
            if (_bpEl) _bpEl.classList.remove('cc-bp-open');
            document.documentElement.style.overflow = '';
        } catch (e) {}
    }
    // 委派：点气泡里的积木就开预览（一次安装，后面新渲染的消息自动生效）
    if (typeof document !== 'undefined' && document.addEventListener && !window.__ccBlockPreviewHooked) {
        window.__ccBlockPreviewHooked = true;
        document.addEventListener('click', function (e) {
            var t = e.target;
            if (!t || !t.closest) return;
            if (t.closest('#cc-block-preview')) return;
            var wrap = t.closest('.cm-block-wrap');
            if (!wrap) return;
            var inner = wrap.querySelector('.cm-block-inner');
            if (!inner) return;
            e.preventDefault();
            e.stopPropagation();
            blockPreviewOpen(inner, wrap.getAttribute('data-w'), wrap.getAttribute('data-h'),
                wrap.parentElement ? wrap.parentElement.querySelector('.cm-block-insert') : null);
        }, true);
    }

    // ===== 消息气泡：唯一定义处 =====
    // foot（时间 / 引用 / 撤回 / 举报）**永远**在 .cm-msg-bubble 外面，这是硬约定。
    // o = { mine, avatar, name, body, foot, block }
    function msgBlockHtml(o) {
        o = o || {};
        var _body = (o.body || '');
        if (o.block) _body = blockBubbleHtml(o.block) + _body;
        /* ★ dev329：o.ctx = { mine, canRecall, canReport, msg } ——
           有它就在气泡上挂数据标记，配合各端的容器级 contextmenu 委托
           （_cmBindMsgCtx）打开统一右键菜单。foot 只留时间/已读。 */
        var _ctxAttrs = '';
        if (o.ctx && o.ctx.msg && o.ctx.msg.id) {
            var _m = o.ctx.msg;
            /* ★ 2026-12-27：根节点同时写 data-mid —— K4 的表情胶囊点击 / _k4ApplyReactions /
               删除回执等增量更新都按 .cm-msg[data-mid] 找行，只有 data-ctx-mid 会让它们永远找不到节点。
               与 data-ctx-mid 同一来源、同样 escHtml 转义；没有 ctx.msg.id 时不输出空属性。 */
            _ctxAttrs = ' data-mid="' + escHtml(String(_m.id)) + '"' +
                ' data-ctx-mid="' + escHtml(String(_m.id)) + '"' +
                ' data-ctx-mine="' + (o.ctx.mine ? '1' : '0') + '"' +
                ' data-ctx-recall="' + (o.ctx.canRecall ? '1' : '0') + '"' +
                ' data-ctx-report="' + (o.ctx.canReport ? '1' : '0') + '"';
        }
        return '<div class="cm-msg' + (o.mine ? ' cm-msg-mine' : '') + '"' + _ctxAttrs + '>' +
            '<div class="cm-msg-row">' + (o.avatar || '') +
            '<div class="cm-msg-bubble"><div class="cm-msg-name">' + (o.name || '') + '</div>' +
            _body + '</div></div>' +
            /* ★ 2026-12-26 修正：表情胶囊在**气泡正下方、时间上面**。
               上一版放在 foot 之后，看起来像挂在时间下面。层级应为
               气泡 → 表情 → 时间/已读。仍在 .cm-msg-bubble 外面（气泡契约不变）。 */
            (o.rx || '') +
            '<div class="cm-msg-foot">' + (o.foot || '') + '</div>' +
            /* ★ 2026-12-27：互动提示（只有「我的消息被别人回应」才有值）放在时间行之后 */
            (o.notice || '') +
            '</div>';
    }

    // ===== 通知 → 落地页 =====
    // 协作类通知一律指向招募页的对应子路由（/recruit/mine、/recruit/apps），
    // 以前 application_received 落到首页、rejected 落到帖子详情，点进来"不跳转到对应页面"。
    //
    // ★ wr58（2026-10-15，用户报「消息中心通知按钮跳转不正确」）：
    //   ① 论坛审核/点赞/评论、作品点评、招募帖互动、开源积木互动（forum_mod_ok /
    //      forum_like / forum_fav / forum_comment / review_like / review_comment /
    //      recruit_comment / recruit_like / osb_like / osb_comment / osb_get /
    //      collab_leave）以前**没有映射**，全落兜底 /recruit/apps（点「帖子过审」
    //      通知跳去协作申请页）——按类型补全。
    //   ② 服务器侧这些通知的 link/postLink 是 '/forum/xxx' **相对路径**，而
    //      data-link 的消费是 window.open(link)：在 shequ.codemao.cn / K4 页面上
    //      相对路径会解析到宿主域名 ⇒ 404。凡相对路径一律拼 SITE 绝对化。
    function _absNotifUrl(u, fallback) {
        if (!u) return fallback || '';
        u = String(u);
        if (/^https?:\/\//i.test(u) || u.indexOf('#') === 0) return u;
        return u.indexOf('/') === 0 ? (SITE + u) : (SITE + '/' + u);
    }
    // ★ wr58b：论坛帖路由是 /forum/p/{id}，而服务器历史通知 link 是 /forum/{id}（缺 /p）
    //   ⇒ 打开 404。规范化：forum/{id} → forum/p/{id}，已是 forum/p/ 的不动。
    function _forumPostUrl(u) {
        var s = _absNotifUrl(u, '');
        if (!s) return s;
        return s.replace(/(https?:\/\/[^\/]+)?\/forum\/(?!p\/)(?=[^\/]+)/, function (m, origin) {
            return (origin || '') + '/forum/p/';
        });
    }
    function notifLink(n) {
        n = n || {};
        // ★ dev335：站点公告通知 → 跳到公告自带的链接（管理员发布时填的，缺省为官网首页）
        if (n.type === 'site_notice') return _absNotifUrl(n.link, SITE + '/index-spa.html');
        // ★ 2026-09-25：「我的积木」相关通知 → 交给扩展打开自带 SPA 页（页面无法直接跳到 chrome-extension://，
        //   所以统一用 #myb-share 标记，由 K4 / 社区侧模块拦下点击）。
        if (n.type === 'myb_share_used' || n.type === 'myb_share_expiring') return '#myb-share';
        var base = SITE;
        if (n.type === 'report_result' || n.type === 'report_warn' || n.type === 'punish_muted' || n.type === 'punish_banned'
            || n.type === 'punish_lifted' || n.type === 'report_appeal' || n.type === 'report_appeal_result') return base + '/reports/';
        if (n.type === 'recruit_approved') return _absNotifUrl(n.inviteUrl, base + '/recruit/mine');
        if (n.type === 'recruit_rejected') return base + '/recruit/mine';
        if (n.type === 'application_received') return base + '/recruit/apps';
        // wr58：邀请码缺失是「某个招募帖」的提醒（postLink 指向该帖）⇒ 帖子详情优先
        if (n.type === 'invite_code_missing') return _absNotifUrl(n.postLink || n.link, base + '/recruit/apps');
        // ★ wr58：内容互动类 → 对应帖子详情页（相对路径绝对化）
        if (n.type === 'home_sub_approved' || n.type === 'home_sub_rejected' || n.type === 'reply' || n.type === 'share_join'
            || n.type === 'forum_mod_ok' || n.type === 'forum_mod_reject' || n.type === 'forum_mod_down'
            || n.type === 'forum_like' || n.type === 'forum_fav' || n.type === 'forum_comment'
            || n.type === 'review_like' || n.type === 'review_comment'
            || n.type === 'recruit_comment' || n.type === 'recruit_like'
            || n.type === 'osb_like' || n.type === 'osb_comment' || n.type === 'osb_get'
            || n.type === 'collab_leave') {
            var _pl = n.postLink || n.link;
            if (_pl) return _forumPostUrl(_pl);
        }
        // ★ wr58b：账号/管理类（线上服务器新类型，WR 兜底会错跳协作申请页）
        //   admin_security / storage_apply → 管理面板；storage_ok / storage_no → 账号设置页
        if (n.type === 'admin_security' || n.type === 'storage_apply') return base + '/admin';
        if (n.type === 'storage_ok' || n.type === 'storage_no') return base + '/profile/settings';
        // 其他无专属链接的通知 → 协作申请页（不再使用旧的 msgcenter 弹窗）
        var notifId = n.appId || n.id || (n.type + '_' + (n.postId || '') + '_' + (n.createdAt || ''));
        if (notifId) return base + '/recruit/apps';
        if (n.postLink) return _absNotifUrl(n.postLink, base);
        if (n.link) return _absNotifUrl(n.link, base);
        return base;
    }

    /* ══════════════════════════════════════════════════════════════
       ★★★ 2026-12-26 表情互动（三端共用：公共频道 / 私聊 / 协作）

       素材：assets/emoji/ 共 361 个 QQ 官方动图（本地打包，不走外网 CDN），
       索引用 assets/emoji/index.json（id / f / kb / anim）。
       必须已在 manifest 的 web_accessible_resources 放行
       "assets/emoji/*.gif" 与 "assets/emoji/index.json"，否则页面里 <img>
       会被静默拦截 —— 图不显示、控制台还可能不报错，这个坑很难查。

       数据形状（与 SPEC-msgsuite.md 2.1 一致）：
         msg.reactions = { "e100": ["<uid1>", "<uid2>"], ... }
       键是表情 id，值是该表情的 uid 数组（每人每表情最多一个）。
       ══════════════════════════════════════════════════════════════ */
    var EMOJI_DIR = 'assets/emoji/';
    var EMOJI_QQ_DIR = 'assets/emoji-qq/';
    /* ★★★ 2026-12-26 用户第三次点名表情：「我还是想用 qq 新版的矢量表情，给我去挖」。

       前两轮走的弯路，记在这里免得再犯：
       ① 第一轮：assets/emoji/ 里 361 张 GIF 原生只有 **24×24**，按 16px 渲染必然糊。
       ② 第二轮：换成 Twemoji 矢量（assets/emoji-svg/），确实清晰了，
          但那是 Twitter 的黄脸，不是 QQ 的脸 —— 用户一眼认出「不是 qq 的」。

       现在用的是 QQNT 官方表情原图（koishijs/QFace 从 QQ 客户端 CDN 同步，
       仓库 MIT，素材版权归腾讯，仅非商用）。原图是 128×128 PNG，
       落库前统一转成 96px WebP（q88）：169 张合计 0.72MB，单张均值 4.4KB。
       96px 在胶囊 17px / 面板 22px 上等于 4 倍余量，任何 DPI 都不糊。

       id 形如 'q76'；q 后面的数字就是 QQ 的 emojiId（QSid），
       文件名 assets/emoji-qq/76.webp —— 与磁盘一一对应，不再有映射表错位风险。 */
    var EMOJI_QQ_PREFIX = 'q';
    /* 快捷条 8 个（QQ 用户最常用的）：赞 / 笑哭 / 微笑 / 呲牙 / 捂脸 / 爱心 / 比心 / 疑问。
       ★ 每个 id 都必须能在 assets/emoji-qq/ 里找到同名 .webp，
       否则快捷条会出现 20px 的破图空格（这里踩过：q193 没有 PNG 素材）。
       校验脚本：node tools/verify-emoji.js */
    var EMOJI_QUICK = ['q76', 'q182', 'q14', 'q13', 'q264', 'q66', 'q319', 'q32'];
    /* 「+」展开面板全集：与 assets/emoji-qq/*.webp 一一对应（169 张）。
       顺序按 QQ 客户端的表情顺序排列，用户找表情的手感和 QQ 一致。 */
    var EMOJI_ALL = [
        'q0','q1','q2','q3','q4','q5','q6','q7','q8','q9','q10','q11','q12','q13','q14','q15',
        'q16','q18','q19','q20','q21','q22','q23','q24','q25','q26','q27','q28','q29','q30','q31','q32',
        'q33','q34','q35','q36','q37','q38','q39','q41','q42','q43','q46','q49','q53','q55','q56','q59',
        'q60','q63','q64','q66','q67','q74','q75','q76','q77','q78','q79','q85','q86','q89','q96','q97',
        'q98','q99','q100','q101','q102','q103','q104','q105','q106','q107','q108','q109','q110','q111','q112','q114',
        'q116','q118','q119','q120','q121','q123','q124','q125','q129','q137','q144','q146','q147','q148','q169','q171',
        'q172','q173','q174','q175','q176','q177','q178','q179','q181','q182','q183','q185','q187','q201','q212','q262',
        'q263','q264','q265','q266','q267','q268','q269','q270','q271','q272','q273','q277','q281','q282','q283','q284',
        'q285','q286','q287','q289','q293','q294','q295','q297','q298','q299','q300','q302','q303','q305','q306','q307',
        'q311','q312','q314','q317','q318','q319','q320','q323','q324','q325','q326','q332','q333','q334','q336','q337',
        'q338','q339','q341','q342','q343','q344','q345','q346','q347','q349','q350','q351','q352','q353','q354','q355',
        'q356','q357','q358','q359','q360','q361','q362','q363','q364','q365','q366','q367','q368','q369','q370','q371',
        'q372','q373','q374','q375','q376','q377','q378','q379','q380','q381','q382','q383','q384','q385','q386','q387',
        'q388','q389','q390','q391','q392','q393','q394','q395','q396','q397','q398','q399','q400','q401','q402','q403',
        'q404','q405','q406','q407','q408','q409','q410','q411','q412','q413','q415','q416','q417','q418','q419','q420',
        'q421','q422','q423','q424','q425','q426','q427','q428','q429','q430','q431','q432','q433','q434','q435','q436',
        'q437','q438','q439','q440','q441','q442','q443','q444','q445','q446','q447','q448','q449','q450','q451','q452',
        'q453','q454','q455','q456','q457','q458','q459','q460','q461','q462','q463','q464','q465','q466','q467','q468',
        'q469','q470','q471','q472','q473','q474','q475','q476','q477','q478','q479','q480','q481','q482','q483','q484',
        'q485','q486','q487','q488','q489','q490','q491','q492','q493','q494','q495','q496','q497','q498','q499','q500',
        'q501','q502','q503','q504','q505','q506','q507','q508','q509','q510','q511','q512','q513','q514','q515','q524',
    ];
    /* 表情中文名（官方 QDes，用于 title / aria-label，不用 emoji 字符本身做标签） */
    var EMOJI_LABEL = {
        q0: '惊讶', q1: '撇嘴', q2: '色', q3: '发呆', q4: '得意', q5: '流泪', q6: '害羞', q7: '闭嘴', q8: '睡', q9: '大哭', q10: '尴尬',
        q11: '发怒', q12: '调皮', q13: '呲牙', q14: '微笑', q15: '难过', q16: '酷', q18: '抓狂', q19: '吐', q20: '偷笑', q21: '可爱',
        q22: '白眼', q23: '傲慢', q24: '饥饿', q25: '困', q26: '惊恐', q27: '流汗', q28: '憨笑', q29: '悠闲', q30: '奋斗', q31: '咒骂',
        q32: '疑问', q33: '嘘', q34: '晕', q35: '折磨', q36: '衰', q37: '骷髅', q38: '敲打', q39: '再见', q41: '发抖', q42: '爱情', q43: '跳跳',
        q46: '猪头', q49: '拥抱', q53: '蛋糕', q55: '炸弹', q56: '刀', q59: '便便', q60: '咖啡', q63: '玫瑰', q64: '凋谢', q66: '爱心',
        q67: '心碎', q74: '太阳', q75: '月亮', q76: '赞', q77: '踩', q78: '握手', q79: '胜利', q85: '飞吻', q86: '怄火', q89: '西瓜',
        q96: '冷汗', q97: '擦汗', q98: '抠鼻', q99: '鼓掌', q100: '糗大了', q101: '坏笑', q102: '左哼哼', q103: '右哼哼', q104: '哈欠',
        q105: '鄙视', q106: '委屈', q107: '快哭了', q108: '阴险', q109: '左亲亲', q110: '吓', q111: '可怜', q112: '菜刀', q114: '篮球',
        q116: '示爱', q118: '抱拳', q119: '勾引', q120: '拳头', q121: '差劲', q123: 'NO', q124: 'OK', q125: '转圈', q129: '挥手',
        q137: '鞭炮', q144: '喝彩', q146: '爆筋', q147: '棒棒糖', q148: '喝奶', q169: '手枪', q171: '茶', q172: '眨眼睛', q173: '泪奔',
        q174: '无奈', q175: '卖萌', q176: '小纠结', q177: '喷血', q178: '斜眼笑', q179: 'doge', q181: '戳一戳', q182: '笑哭', q183: '我最美',
        q185: '羊驼', q187: '幽灵', q201: '点赞', q212: '托腮', q262: '脑阔疼', q263: '沧桑', q264: '捂脸', q265: '辣眼睛', q266: '哦哟',
        q267: '头秃', q268: '问号脸', q269: '暗中观察', q270: 'emm', q271: '吃瓜', q272: '呵呵哒', q273: '我酸了', q277: '汪汪', q281: '无眼笑',
        q282: '敬礼', q283: '狂笑', q284: '面无表情', q285: '摸鱼', q286: '魔鬼笑', q287: '哦', q289: '睁眼', q293: '摸锦鲤', q294: '期待',
        q295: '拿到红包', q297: '拜谢', q298: '元宝', q299: '牛啊', q300: '胖三斤', q302: '左拜年', q303: '右拜年', q305: '右亲亲', q306: '牛气冲天',
        q307: '喵喵', q311: '打call', q312: '变形', q314: '仔细分析', q317: '菜汪', q318: '崇拜', q319: '比心', q320: '庆祝', q323: '嫌弃',
        q324: '吃糖', q325: '惊吓', q326: '生气', q332: '举牌牌', q333: '烟花', q334: '虎虎生威', q336: '豹富', q337: '花朵脸', q338: '我想开了',
        q339: '舔屏', q341: '打招呼', q342: '酸Q', q343: '我方了', q344: '大怨种', q345: '红包多多', q346: '你真棒棒', q347: '大展宏兔', q349: '坚强',
        q350: '贴贴', q351: '敲敲', q352: '咦', q353: '拜托', q354: '尊嘟假嘟', q355: '耶', q356: '666', q357: '裂开', q358: '骰子',
        q359: '包剪锤', q360: '亲亲', q361: '狗狗笑哭', q362: '好兄弟', q363: '狗狗可怜', q364: '超级赞', q365: '狗狗生气', q366: '芒狗',
        q367: '狗狗疑问', q368: '奥特笑哭', q369: '彩虹', q370: '祝贺', q371: '冒泡', q372: '气呼呼', q373: '忙', q374: '波波流泪', q375: '超级鼓掌',
        q376: '跺脚', q377: '嗨', q378: '企鹅笑哭', q379: '企鹅流泪', q380: '真棒', q381: '路过', q382: 'emo', q383: '企鹅爱心', q384: '晚安',
        q385: '太气了', q386: '呜呜呜', q387: '太好笑', q388: '太头疼', q389: '太赞了', q390: '太头秃', q391: '太沧桑', q392: '龙年快乐',
        q393: '新年中龙', q394: '新年大龙', q395: '略略略', q396: '狼狗', q397: '抛媚眼', q398: '超级ok', q399: 'tui', q400: '快乐',
        q401: '超级转圈', q402: '别说话', q403: '出去玩', q404: '闪亮登场', q405: '好运来', q406: '姐是女王', q407: '我听听', q408: '臭美',
        q409: '送你花花', q410: '么么哒', q411: '一起嗨', q412: '开心', q413: '摇起来', q415: '划龙舟', q416: '中龙舟', q417: '大龙舟', q418: '填罐罐',
        q419: '火车', q420: '中火车', q421: '大火车', q422: '粽于等到你', q423: '复兴号', q424: '续标识', q425: '求放过', q426: '玩火', q427: '偷感',
        q428: '收到', q429: '蛇年快乐', q430: '蛇身', q431: '蛇尾', q432: '灵蛇献瑞', q433: '大鸽', q434: '鸽来了', q435: '关我鸟事', q436: '跟鸽走',
        q437: '鸽鸽生气', q438: '可靠', q439: '鸽瞅瞅', q440: '鸽喜欢', q441: '相信鸽', q442: '鸽王', q443: '戳一下', q444: '超级6', q445: '比个心',
        q446: '超级心碎', q447: '太赞了', q448: '放大招', q449: '+1', q450: '撇嘴', q451: '色', q452: '微笑', q453: '发呆', q454: '得意',
        q455: '害羞', q456: '闭嘴', q457: '睡', q458: '我吗', q459: '优雅', q460: '硬撑', q461: '宕机', q462: '无语', q463: '新年快乐',
        q464: '马上到', q465: '拆红包', q466: '羞羞哒', q467: '摇花手', q468: '失眠', q469: '坚毅', q470: '马到成功', q471: '深情', q472: '心动',
        q473: '爱意', q474: '给你一拳', q475: '干饭', q476: '不是吧', q477: '你懂的', q478: '对的对的', q479: '不对不对', q480: '散味儿', q481: '学习',
        q482: '热化了', q483: '略', q484: '比爱心', q485: '开学啦', q486: '开学啦2', q487: '开学啦3', q488: '开学大吉', q489: '知识增加',
        q490: '能送我吗', q491: '自信学霸', q492: '让我细品', q493: '又是早八', q494: '举杯邀月', q495: '兔来', q496: '阴晴圆缺', q497: '休假了',
        q498: '中!', q499: '观月C位', q500: '秋秋赏月', q501: '秋秋之约', q502: '秋秋泛舟', q503: '秋愿达成', q504: '同你玩', q505: '送花花',
        q506: '捡到宝了', q507: '被发现了', q508: '马可波罗', q509: '李白', q510: '妲己', q511: '朵莉亚', q512: '王者召唤', q513: '王者开大',
        q514: '王者连招', q515: '王者再战', q524: '朵莉亚',

    };
    function emojiLabel(id) {
        var k = _qqAssetId(id);
        return EMOJI_LABEL[k] || '表情';
    }
    /* 旧 QQ 表情 id（服务端历史消息里存的是 e1xx）→ QQ 官方表情 id。
       这层不用手写：旧素材的 e 后面那串数字本来就是 QQ 的 EMCode，
       而 EMCode 与 QSid（文件名）的对应关系由官方索引给出，见下表。
       映射覆盖 105 个旧 id；剩下取不到的继续回退旧 GIF，老消息不会变空白。 */
    var LEGACY_MAP = {
        e100: 'q14', e101: 'q1', e102: 'q2', e103: 'q3', e104: 'q4', e105: 'q5', e106: 'q6', e107: 'q7',
        e108: 'q8', e109: 'q9', e110: 'q10', e111: 'q11', e112: 'q12', e113: 'q13', e114: 'q0', e115: 'q15',
        e116: 'q16', e117: 'q96', e118: 'q18', e119: 'q19', e120: 'q20', e121: 'q21', e122: 'q22', e123: 'q23',
        e124: 'q24', e125: 'q25', e126: 'q26', e127: 'q27', e128: 'q28', e129: 'q29', e130: 'q30', e131: 'q31',
        e132: 'q32', e133: 'q33', e134: 'q34', e135: 'q35', e136: 'q36', e137: 'q37', e138: 'q38', e139: 'q39',
        e140: 'q97', e141: 'q98', e142: 'q99', e143: 'q100', e144: 'q101', e145: 'q102', e146: 'q103', e147: 'q104',
        e148: 'q105', e149: 'q106', e150: 'q107', e151: 'q108', e152: 'q109', e153: 'q110', e154: 'q111', e155: 'q112',
        e156: 'q89', e158: 'q114', e160: 'q60', e162: 'q46', e163: 'q63', e164: 'q64', e165: 'q116', e166: 'q66',
        e167: 'q67', e168: 'q53', e170: 'q55', e171: 'q56', e174: 'q59', e175: 'q75', e176: 'q74', e178: 'q49',
        e179: 'q76', e180: 'q77', e181: 'q78', e182: 'q79', e183: 'q118', e184: 'q119', e185: 'q120', e186: 'q121',
        e188: 'q123', e189: 'q124', e190: 'q42', e191: 'q85', e192: 'q43', e193: 'q41', e194: 'q86', e195: 'q125',
        e199: 'q129', e241: 'q171', e242: 'q172', e243: 'q173', e244: 'q174', e245: 'q175', e246: 'q176', e247: 'q177',
        e248: 'q178', e249: 'q179', e251: 'q181', e252: 'q182', e253: 'q183', e255: 'q185', e257: 'q187', e271: 'q201',
        e282: 'q212', e10262: 'q262', e10263: 'q263', e10264: 'q264', e10265: 'q265', e10266: 'q266', e10267: 'q267', e10268: 'q268',
        e10269: 'q269', e10270: 'q270', e10271: 'q271', e10272: 'q272', e10273: 'q273', e10277: 'q277', e10281: 'q281', e10282: 'q282',
        e10283: 'q283', e10284: 'q284', e10285: 'q285', e10286: 'q286', e10287: 'q287', e10289: 'q289', e10293: 'q293', e10294: 'q294',
        e10295: 'q295', e10297: 'q297', e10298: 'q298', e10299: 'q299', e10300: 'q300', e10302: 'q302', e10303: 'q303', e10305: 'q305',
        e10306: 'q306', e10307: 'q307', e10311: 'q311', e10312: 'q312', e10314: 'q314', e10317: 'q317', e10318: 'q318', e10319: 'q319',
        e10320: 'q320', e10323: 'q323', e10324: 'q324', e10325: 'q325', e10326: 'q326', e10332: 'q332', e10333: 'q333', e10334: 'q334',
        e10336: 'q336', e10337: 'q337', e10338: 'q338', e10339: 'q339', e10341: 'q341', e10342: 'q342', e10343: 'q343', e10344: 'q344',
        e10345: 'q345', e10346: 'q346', e10347: 'q347', e121002: 'q137', e121009: 'q144', e121011: 'q146', e121012: 'q147', e121013: 'q148',
        e121034: 'q169'
    };
    var _emojiIndex = null;        /* [{id,f,kb,anim}] 全量索引，懒加载一次 */
    var _emojiIndexLoading = false;
    var _emojiIndexCbs = [];

    /* 把一个表情 id（新 'q76' / 旧 'e179' / 远古 'u1f44d'）归一成 QQ 素材编号。
       返回 '' 表示这份素材不存在，调用方回退旧 GIF。 */
    function _qqAssetId(id) {
        var s = String(id || '').trim();
        if (!s) return '';
        if (s.charAt(0) === EMOJI_QQ_PREFIX && /^q\d+$/.test(s)) return s;
        var mapped = LEGACY_MAP[s];
        if (mapped) return mapped;
        /* 第二轮那批 uXXXX 矢量 id 已经下线，但可能还残留在本地缓存的消息里。
           没有对应 QQ 脸时返回空，交给 GIF 回退，不会显示破图。 */
        return '';
    }
    /* ★ 2026-12-27 用户截图：右键菜单顶部表情条第一个是破图图标。
       根因：localStorage 的 cc_emoji_recent 里残留了 q193 —— 旧版本允许它进入最近列表，
       但 assets/emoji-qq/ 里根本没有 193.webp（169 张素材与 EMOJI_ALL 一一对应）。
       _qqAssetId 只校验 "q+数字" 的形状，不校验素材是否真的存在，于是坏 id 排到快捷条第一位。
       修法：素材是否存在只认 EMOJI_ALL 这一份权威清单（与磁盘 169 个文件逐一对齐）：
         · emojiUrl 对清单外的 q-id 不再拼 URL（避免任何 <img> 发出必 404 的请求）
         · _recentLoad 过滤坏 id 并把清洗后的列表写回 localStorage（旧数据自愈）
         · emojiTouch 不再把坏 id 记进最近使用 */
    function _emojiQqKnown(q) { return !!q && EMOJI_ALL.indexOf(q) >= 0; }
    /* ★ 2026-12-27 表情素材上服务器 + 本地缓存（用户要求）：
       · 主地址走官网服务器 https://codechat.com.cn/assets/emoji-qq/<n>.webp
       · 后台 Service Worker 用 Cache API 把成功取到的素材落到本地（cc-emoji-qq-v1），
         离线 / 限流 / 429 时先回退本地缓存，再回退扩展内打包的同名素材，保证不破图。
       · 这里只放纯函数 + 取缓存的消息封装；缓存读写全部在 background.js。 */
    var EMOJI_SERVER_DIR = (typeof CC_SERVER !== 'undefined' && CC_SERVER ? CC_SERVER : 'https://codechat.com.cn') + '/assets/emoji-qq/';
    var _emojiBlobUrl = {};      /* qq id -> blob: URL（本页内存缓存，来自后台 Cache API） */
    var _emojiPending = {};      /* qq id -> [callback] 取缓存中的回调队列 */
    var _emojiWarmKicked = false;

    function _emojiServerUrl(qq) { return EMOJI_SERVER_DIR + String(qq || '').replace(/^q/, '') + '.webp'; }
    /* ★ 2026-12-29 修「没有本地缓存 webp」：表情 <img> 一律先不给 src，服务器地址放 data-cc-emfb，
       由 _emojiHydrate 从后台 Cache API 拿到 blob 后才写 src。
       旧写法每个格子都直接写服务器地址，点开「全部」就是上百个并发 webp 请求
       （nginx 对 /assets/ 只给 max-age=600，十分钟就过期），本地缓存等于没起作用。
       拿不到本地缓存（后台不可用 / 离线 / 素材缺失）时才回落 data-cc-emfb，仍不破图。 */
    function _emojiImgTag(qq, size, opts) {
        opts = opts || {};
        var q = String(qq || '');
        if (!/^q\d+$/.test(q)) return '';
        var lb = escHtml(emojiLabel(q));
        var a = [];
        if (opts.cls) a.push('class="' + opts.cls + '"');
        a.push('alt="' + (opts.labeled ? lb : '') + '"');
        if (opts.labeled) a.push('title="' + lb + '"');
        a.push('draggable="false"', 'width="' + size + '"', 'height="' + size + '"');
        a.push('loading="lazy"', 'decoding="async"');
        a.push('data-cc-emoji="' + q + '"', 'data-cc-emfb="' + escHtml(_emojiServerUrl(q)) + '"');
        a.push('data-cc-imgfb="' + (opts.fb || 'hide') + '"');
        return '<img ' + a.join(' ') + '>';
    }
    /* 表情素材只放服务器，不再打进扩展目录占空间（2026-12-28 用户要求）。
       这个函数保留给 CCShared 导出兼容旧调用，但直接返回空，不再兜底本地素材。 */
    function emojiExtUrl(qq) { return ''; }
    function _emojiDataUrlToBlobUrl(dataUrl) {
        var i = String(dataUrl || '').indexOf(',');
        if (i < 0) return '';
        var bin = atob(String(dataUrl).slice(i + 1));
        var len = bin.length, bytes = new Uint8Array(len);
        for (var j = 0; j < len; j++) bytes[j] = bin.charCodeAt(j);
        return URL.createObjectURL(new Blob([bytes], { type: 'image/webp' }));
    }
    /* 向后台要一张表情的本地缓存（miss 时后台会去服务器取并写缓存），成功后转成 blob URL */
    function _emojiEnsure(qq, cb) {
        var q = String(qq || '');
        if (!/^q\d+$/.test(q)) { try { cb(''); } catch (e0) {} return; }
        if (_emojiBlobUrl[q]) { try { cb(_emojiBlobUrl[q]); } catch (e1) {} return; }
        if (_emojiPending[q]) { if (typeof cb === 'function') _emojiPending[q].push(cb); return; }
        _emojiPending[q] = (typeof cb === 'function') ? [cb] : [];
        var done = function (url) {
            var cbs = _emojiPending[q] || [];
            delete _emojiPending[q];
            for (var i = 0; i < cbs.length; i++) { try { cbs[i](url); } catch (e2) {} }
        };
        try {
            chrome.runtime.sendMessage({ type: 'cc_emoji_get', id: q }, function (resp) {
                try { void chrome.runtime.lastError; } catch (eL) {}
                var url = '';
                try {
                    if (resp && resp.ok && resp.dataUrl) {
                        if (!_emojiBlobUrl[q]) _emojiBlobUrl[q] = _emojiDataUrlToBlobUrl(resp.dataUrl);
                        url = _emojiBlobUrl[q] || '';
                    }
                } catch (eC) {}
                done(url);
            });
        } catch (eS) { done(''); }
    }
    /* 预热本地缓存：第一次打开表情条 / 渲染表情胶囊时，让后台按「快捷条 → 最近 → 全集」顺序
       低并发把全集（336 张）写进 Cache API；每个页面只触发一次，后台自己还会去重。 */
    function _emojiWarmKick() {
        if (_emojiWarmKicked) return;
        _emojiWarmKicked = true;
        try {
            var order = emojiBarList().slice();
            var all = emojiAllOrdered();
            for (var i = 0; i < all.length; i++) { if (order.indexOf(all[i]) < 0) order.push(all[i]); }
            chrome.runtime.sendMessage({ type: 'cc_emoji_warm', ids: order }, function () { try { void chrome.runtime.lastError; } catch (e) {} });
        } catch (e) { _emojiWarmKicked = false; }
    }
    /* 把 root 下所有带 data-cc-emoji 的 <img> 接上「本地缓存优先」：
       · 先触发一次预热（服务器 → Cache API，每个页面一次）
       · 每张图向后台要缓存（命中直接回 blob URL；未命中后台回源并写缓存）
       · 拿到 blob URL 才写 src（之后离线也能显示）；拿不到就把 data-cc-emfb 的
         服务器地址填回去兜底，仍失败由全局 error 捕获走隐藏/移除。 */
    function _emojiHydrate(root) {
        try {
            if (!root || !root.querySelectorAll) return;
            _emojiWarmKick();
            var imgs = root.querySelectorAll('img[data-cc-emoji]');
            for (var i = 0; i < imgs.length; i++) {
                (function (img) {
                    if (img.getAttribute('data-cc-emstage')) return;
                    var q = img.getAttribute('data-cc-emoji');
                    if (!/^q\d+$/.test(q)) return;
                    if (_emojiBlobUrl[q]) {
                        try {
                            img.setAttribute('data-cc-emstage', 'cache');
                            img.src = _emojiBlobUrl[q];
                        } catch (e0) {}
                        return;
                    }
                    _emojiEnsure(q, function (url) {
                        try {
                            if (img.getAttribute('data-cc-emstage')) return;
                            if (url) {
                                img.setAttribute('data-cc-emstage', 'cache');
                                img.src = url;
                                return;
                            }
                            var fb = img.getAttribute('data-cc-emfb') || '';
                            img.setAttribute('data-cc-emstage', fb ? 'net' : 'none');
                            if (fb) img.src = fb;
                        } catch (e1) {}
                    });
                })(imgs[i]);
            }
        } catch (e) {}
    }
    /* 表情图标 URL：主地址走服务器；清单外的 q-id 直接返回空串，调用方应跳过不渲染。 */
    function emojiUrl(id) {
        var raw = String(id || '').trim();
        var qq = _qqAssetId(id);
        if (qq) {
            if (!_emojiQqKnown(qq)) return '';
            return _emojiServerUrl(qq);
        }
        if (/^q\d+$/.test(raw)) return '';
        /* 素材已全部上服务器，扩展目录不再打包旧 GIF；未知 id 直接返回空，调用方跳过不渲染 */
        return '';
    }
    /* 是否走 QQ 官方素材（走的话不需要位图渲染优化提示） */
    function emojiIsVector(id) { return !!_qqAssetId(id); }

    /* ★ 2026-12-28 消息正文内联表情渲染：
       消息文本里用 [[qNN]] 标记一个表情，此处先按原逻辑转义并高亮 @提及，
       再把合法标记换成 <img class="cm-inline-emoji" data-cc-emoji="qNN">，
       主地址走服务器，随后由 emojiHydrate 接到 Cache API 的本地缓存；
       不认识的标记原样保留，历史纯文字消息零影响。 */
    function emojiRichText(text) {
        var out = escHtml(String(text == null ? '' : text));
        out = out.replace(/@(\S+)/g, '<span class="cm-mention-highlight">@$1</span>');
        return out.replace(/\[\[(q\d{1,4})\]\]/g, function (all, qq) {
            if (!_emojiQqKnown(qq)) return all;
            return _emojiImgTag(qq, 22, { cls: 'cm-inline-emoji', labeled: true });
        });
    }

    /* ── 2026-12-28 输入区「+」旁的 emoji SVG 按钮（用户第 2 条）：
          与「+」共用 .cm-tool-btn 同一套 CSS。点开在输入区上方弹出
          「最近 / 全部」表情面板；点表情加入待发送托盘（输入区里的真图预览，
          不把 q76 之类的编号写进输入框），按 Enter 时由 content.js 把
          [[qNN]] 标记拼在文字后发出，气泡里由 emojiRichText 渲染成真动图。
          素材只走服务器 + Cache API，扩展目录不打包表情。 */
    var _emojiInputMenuEl = null;
    var _emojiInputMenuTab = 'recent';
    var _emojiPickPending = [];   /* 已选待发送的 qNN，按点击顺序 */
    var EMOJI_PENDING_MAX = 24;

    function _emojiPendingRender() {
        var host = document.getElementById('cm-emoji-pending');
        if (!host) {
            if (!_emojiPickPending.length) return;
            var area = document.getElementById('cm-chat-input-area');
            if (!area) return;
            host = document.createElement('div');
            host.id = 'cm-emoji-pending';
            host.className = 'cm-emoji-pending';
            host.setAttribute('role', 'group');
            host.setAttribute('aria-label', '待发送的表情，点击可移除');
            host.addEventListener('click', function (ev) {
                var b = ev.target && ev.target.closest ? ev.target.closest('[data-pending-emoji]') : null;
                if (!b) return;
                var q = b.getAttribute('data-pending-emoji');
                var at = _emojiPickPending.indexOf(q);
                if (at >= 0) { _emojiPickPending.splice(at, 1); _emojiPendingRender(); }
            });
            area.insertBefore(host, area.firstChild);
        }
        host.style.display = _emojiPickPending.length ? 'flex' : 'none';
        var h = '';
        for (var i = 0; i < _emojiPickPending.length; i++) {
            var q = _emojiPickPending[i];
            var lb = emojiLabel(q);
            h += '<button type="button" class="cm-emoji-pending-item" data-pending-emoji="' + escHtml(q) + '"' +
                ' title="' + escHtml(lb) + '，点击移除" aria-label="移除表情 ' + escHtml(lb) + '">' +
                _emojiImgTag(q, 24) + '</button>';
        }
        host.innerHTML = h;
        if (_emojiPickPending.length) _emojiHydrate(host);
    }
    /* content.js 发送时取标记拼到文字后；无待发表情返回 '' */
    function emojiPendingMarkers() {
        if (!_emojiPickPending.length) return '';
        return _emojiPickPending.map(function (q) { return '[[' + q + ']]'; }).join('');
    }
    function emojiPendingCount() { return _emojiPickPending.length; }
    function emojiPendingClear() {
        _emojiPickPending = [];
        _emojiPendingRender();
    }

    function emojiInputMenuClose() {
        if (_emojiInputMenuEl) _emojiInputMenuEl.style.display = 'none';
        var btn = document.getElementById('cm-emoji-btn');
        if (btn) btn.setAttribute('aria-expanded', 'false');
    }
    function _onEmojiMenuDocClick(ev) {
        if (!_emojiInputMenuEl || _emojiInputMenuEl.style.display === 'none') return;
        var t = ev.target;
        if (_emojiInputMenuEl.contains(t)) return;
        if (t && t.closest && t.closest('#cm-emoji-btn')) return;   /* 按钮自己的 click 走切换 */
        emojiInputMenuClose();
    }
    function emojiInputMenuBuild() {
        if (_emojiInputMenuEl && _emojiInputMenuEl.isConnected) return _emojiInputMenuEl;
        var el = document.createElement('div');
        el.id = 'cm-emoji-input-menu';
        el.setAttribute('role', 'dialog');
        el.setAttribute('aria-label', '选择表情');
        /* 定位与外观全部交给 chat.css 的 #cm-emoji-input-menu（position:fixed，随视口） */
        el.innerHTML =
            '<div class="cm-emi-tabs" role="tablist" aria-label="表情分类">' +
            '<button type="button" class="cm-emi-tab cm-emi-tab-active" role="tab" aria-selected="true" data-emi-tab="recent">最近</button>' +
            '<button type="button" class="cm-emi-tab" role="tab" aria-selected="false" data-emi-tab="all">全部</button>' +
            '</div><div class="cm-emi-grid" role="group" aria-label="表情"></div>';
        document.body.appendChild(el);
        _emojiInputMenuEl = el;
        var tabs = el.querySelectorAll('.cm-emi-tab');
        for (var i = 0; i < tabs.length; i++) {
            tabs[i].addEventListener('click', function (ev) {
                ev.preventDefault(); ev.stopPropagation();
                _emojiInputMenuShow(this.getAttribute('data-emi-tab'));
            });
        }
        el.addEventListener('click', function (ev) { ev.stopPropagation(); });
        /* 点面板时保住输入框里的光标/选区，表情才能插到用户当前光标处 */
        el.addEventListener('mousedown', function (ev) {
            var t = ev.target;
            if (t && t.closest && t.closest('input,textarea')) return;
            ev.preventDefault();
        });
        document.addEventListener('click', _onEmojiMenuDocClick, true);
        document.addEventListener('keydown', function (ev) {
            if (ev.key !== 'Escape' || !_emojiInputMenuEl || _emojiInputMenuEl.style.display === 'none') return;
            emojiInputMenuClose();
            var btn = document.getElementById('cm-emoji-btn');
            if (btn) { try { btn.focus(); } catch (eF) {} }
        }, true);
        /* 视口变化（缩放 / 窗口尺寸 / 页面滚动）时重算位置，菜单不脱出屏幕 */
        if (!window.__ccEmiViewportHook) {
            window.__ccEmiViewportHook = true;
            var _re = function () {
                var e = _emojiInputMenuEl;
                if (!e || !e.isConnected || e.style.display === 'none') return;
                _emojiMenuPlace(e, e._ccEmiAnchor || document.getElementById('cm-chat-input-area'));
            };
            window.addEventListener('resize', _re);
            window.addEventListener('scroll', _re, true);
        }
        return el;
    }
    function _emojiInputMenuRender(list, el) {
        var grid = el.querySelector('.cm-emi-grid');
        if (!grid) return;
        var h = '';
        for (var i = 0; i < list.length; i++) {
            var id = list[i];
            var qq = _qqAssetId(id);
            if (!emojiUrl(id)) continue;   /* 清单外的旧 id 不渲染，避免必 404 的请求 */
            var lb = emojiLabel(id);
            h += '<button type="button" class="cm-emi-cell" data-emoji="' + escHtml(id) + '"' +
                ' title="' + escHtml(lb) + '" aria-label="' + escHtml(lb) + '">' +
                _emojiImgTag(qq, 24) + '</button>';
        }
        if (!h) h = '<div class="cm-emi-empty">暂无可用表情</div>';
        h += '<div class="cm-emi-credit">表情素材版权归腾讯 QQ 所有 · 仅供非商用</div>';
        grid.innerHTML = h;
        var btns = grid.querySelectorAll('button[data-emoji]');
        for (var b = 0; b < btns.length; b++) {
            btns[b].addEventListener('click', function (ev) {
                ev.preventDefault(); ev.stopPropagation();
                _emojiInputPick(this.getAttribute('data-emoji'));
            });
        }
        /* 表情一律先走后台 Cache API 的本地素材；没命中才由 hydrate 回落服务器地址 */
        try { _emojiWarmKick(); } catch (eW) {}
        try { _emojiHydrate(el); } catch (eH) {}
    }
    function _emojiInputMenuShow(tab) {
        var el = _emojiInputMenuEl;
        if (!el) return;
        _emojiInputMenuTab = (tab === 'all') ? 'all' : 'recent';
        var tabs = el.querySelectorAll('.cm-emi-tab');
        for (var i = 0; i < tabs.length; i++) {
            var on = tabs[i].getAttribute('data-emi-tab') === _emojiInputMenuTab;
            tabs[i].classList.toggle('cm-emi-tab-active', on);
            tabs[i].setAttribute('aria-selected', on ? 'true' : 'false');
        }
        var list = (_emojiInputMenuTab === 'all') ? emojiAllOrdered() : emojiBarList();
        _emojiInputMenuRender(list, el);
        /* 切「最近 / 全部」会改变内容高度，位置要跟着重算 */
        try { _emojiMenuPlace(el, el._ccEmiAnchor || document.getElementById('cm-chat-input-area')); } catch (eP) {}
        el.scrollTop = 0;
    }
    /* ★ 2026-12-30：选中的表情直接以真图内联插入到输入框光标处（contenteditable 富文本输入框）。
       输入框还是老 textarea（K4 等）时退回待发送托盘逻辑。 */
    function _ccEmojiInputInsert(qq) {
        var inp = document.getElementById('cm-chat-input');
        if (!inp || inp.getAttribute('data-cc-rich') !== '1') return false;
        var lb = emojiLabel(qq);
        var img;
        try {
            img = document.createElement('img');
            img.className = 'cm-input-emoji';
            img.setAttribute('data-cc-emoji', qq);
            img.setAttribute('data-cc-emfb', _emojiServerUrl(qq));
            img.setAttribute('data-cc-imgfb', 'remove');
            img.setAttribute('alt', lb);
            img.setAttribute('title', lb);
            img.setAttribute('contenteditable', 'false');
            img.setAttribute('draggable', 'false');
            img.setAttribute('width', '22');
            img.setAttribute('height', '22');
        } catch (eN) { return false; }
        try {
            inp.focus();
            var sel = window.getSelection();
            var range = null;
            if (sel && sel.rangeCount) {
                var r0 = sel.getRangeAt(0);
                if (inp.contains(r0.commonAncestorContainer)) range = r0;
            }
            if (!range && inp.__ccLastRange && inp.contains(inp.__ccLastRange.commonAncestorContainer)) {
                range = inp.__ccLastRange;
            }
            if (!range) {
                range = document.createRange();
                range.selectNodeContents(inp);
                range.collapse(false);
            } else {
                try { range.deleteContents(); } catch (eD) {}
            }
            range.insertNode(img);
            var after = document.createRange();
            after.setStartAfter(img);
            after.collapse(true);
            if (sel) { sel.removeAllRanges(); sel.addRange(after); }
            _emojiHydrate(inp);
            try { inp.dispatchEvent(new Event('input', { bubbles: true })); } catch (eE) {}
            return true;
        } catch (eI) { return false; }
    }
    /* 选中：插入到输入框光标处（富文本框）或放进待发送托盘（老 textarea 兜底） */
    function _emojiInputPick(id) {
        var qq = _qqAssetId(String(id || ''));
        if (!_emojiQqKnown(qq)) return;
        try { emojiTouch(qq); } catch (eT) {}
        if (_ccEmojiInputInsert(qq)) {
            emojiInputMenuClose();
            var inpRich = document.getElementById('cm-chat-input');
            if (inpRich) { try { inpRich.focus(); } catch (eF) {} }
            return;
        }
        if (_emojiPickPending.length >= EMOJI_PENDING_MAX) {
            try { if (typeof showToast === 'function') showToast('一条消息最多附带 ' + EMOJI_PENDING_MAX + ' 个表情'); } catch (eT0) {}
            return;
        }
        _emojiPickPending.push(qq);
        _emojiPendingRender();
        emojiInputMenuClose();
        var inp = document.getElementById('cm-chat-input');
        if (inp) { try { inp.focus(); } catch (eF) {} }
    }
    /* ★ 2026-12-29 修「表情菜单突出屏幕」：定位抽成 _emojiMenuPlace，三条硬约束
       1) 高度用 offsetHeight 量 —— getBoundingClientRect 会把入场动画的 scale(.98)/translateY 一起量进来；
       2) 锚点矩形先夹进视口 —— 面板比屏幕高时输入区已经在视口外，旧代码只夹上沿，
          于是 top 合法但 bottom 脱出屏幕；
       3) 先按「所选一侧的剩余空间」限高，再对 top 上下各夹一次，任何情况下都不脱出可视区域。 */
    function _emojiMenuPlace(el, anchor) {
        if (!el || !anchor || !anchor.getBoundingClientRect) return;
        var vw = window.innerWidth || (document.documentElement && document.documentElement.clientWidth) || 0;
        var vh = window.innerHeight || (document.documentElement && document.documentElement.clientHeight) || 0;
        if (!vw || !vh) return;
        var m = 4, gap = 6;
        var w = Math.min(280, Math.max(160, vw - m * 2));
        el.style.width = w + 'px';
        var ar = anchor.getBoundingClientRect();
        var aTop = Math.max(0, Math.min(vh, ar.top));
        var aBot = Math.max(0, Math.min(vh, ar.bottom || ar.top));
        var above = aTop - m, below = vh - aBot - m;
        var up = above >= below;
        var space = up ? above : below;
        var maxH = Math.max(80, Math.min(320, space));
        el.style.maxHeight = maxH + 'px';
        var h = Math.min(el.offsetHeight || maxH, maxH);
        var left = Math.max(m, Math.min(Math.max(m, vw - w - m), ar.right - w));
        var top = up ? (aTop - h - gap) : (aBot + gap);
        top = Math.max(m, Math.min(Math.max(m, vh - h - m), top));
        el.style.left = Math.round(left) + 'px';
        el.style.top = Math.round(top) + 'px';
    }
    /* 打开/关闭输入区表情菜单；返回 true 表示已打开 */
    function emojiInputMenuToggle() {
        var el = emojiInputMenuBuild();
        if (!el) return false;
        if (el.style.display !== 'none') { emojiInputMenuClose(); return false; }
        var area = document.getElementById('cm-chat-input-area');
        var inp = document.getElementById('cm-chat-input');
        var anchor = area || inp;
        if (!anchor) return false;
        _emojiInputMenuTab = 'recent';
        el._ccEmiAnchor = anchor;
        el.style.display = 'block';
        _emojiInputMenuShow('recent');
        var btn = document.getElementById('cm-emoji-btn');
        if (btn) btn.setAttribute('aria-expanded', 'true');
        return true;
    }

    /* ══════════════════════════════════════════════════════════════
       ★ 2026-12-26 「用过一次的表情要提到『更多』列表最前」

       存 localStorage（跨会话、跨端共用），只存 id 数组，最多 24 个。
       排序规则：最近用过的按时间倒序排在 EMOJI_ALL 前面，
       其余保持官方顺序 —— 用户不会因为常用表情被移到前面就找不到原位置，
       因为整个列表是「最近段 + 全集段」，全集段顺序永远不变。
       ══════════════════════════════════════════════════════════════ */
    var EMOJI_RECENT_KEY = 'cc_emoji_recent';
    var EMOJI_RECENT_MAX = 24;
    var _emojiRecent = null;
    function _recentLoad() {
        if (_emojiRecent) return _emojiRecent;
        var arr = [];
        var dropped = 0;
        try {
            var raw = localStorage.getItem(EMOJI_RECENT_KEY);
            if (raw) {
                var j = JSON.parse(raw);
                if (Array.isArray(j)) {
                    for (var i = 0; i < j.length; i++) {
                        var q = _qqAssetId(j[i]);
                        if (_emojiQqKnown(q)) {
                            if (arr.indexOf(q) < 0) arr.push(q);
                        } else {
                            dropped++;
                        }
                    }
                }
            }
        } catch (e) {}
        _emojiRecent = arr.slice(0, EMOJI_RECENT_MAX);
        /* 自愈：本地存过坏 id（如 q193）就立刻写回清洗后的列表，刷新后也不会再出现破图 */
        if (dropped > 0) { try { _recentSave(); } catch (eS) {} }
        return _emojiRecent;
    }
    function _recentSave() {
        try { localStorage.setItem(EMOJI_RECENT_KEY, JSON.stringify(_emojiRecent || [])); } catch (e) {}
    }
    /* 记一次使用：提到最前，去重，截断到上限 */
    function emojiTouch(id) {
        var q = _qqAssetId(id);
        if (!_emojiQqKnown(q)) return;
        var arr = _recentLoad().slice();
        var at = arr.indexOf(q);
        if (at >= 0) arr.splice(at, 1);
        arr.unshift(q);
        if (arr.length > EMOJI_RECENT_MAX) arr.length = EMOJI_RECENT_MAX;
        _emojiRecent = arr;
        _recentSave();
    }
    /* 「更多」面板要展示的顺序：最近用过段 + 全集段（全集段里去重） */
    function emojiAllOrdered() {
        var recent = _recentLoad();
        if (!recent.length) return EMOJI_ALL.slice();
        var out = recent.slice();
        for (var i = 0; i < EMOJI_ALL.length; i++) {
            if (out.indexOf(EMOJI_ALL[i]) < 0) out.push(EMOJI_ALL[i]);
        }
        return out;
    }
    /* 懒加载索引：右键菜单第一次要「+」展开时才需要全量 361 个，
       日常只渲染快捷 8 个 + 已有胶囊，不必一进页面就拉 JSON。 */
    function loadEmojiIndex(cb) {
        if (_emojiIndex) { try { cb(_emojiIndex); } catch (e) {} return; }
        if (typeof cb === 'function') _emojiIndexCbs.push(cb);
        if (_emojiIndexLoading) return;
        _emojiIndexLoading = true;
        function done(list) {
            _emojiIndex = list || [];
            _emojiIndexLoading = false;
            var cbs = _emojiIndexCbs.slice();
            _emojiIndexCbs.length = 0;
            for (var i = 0; i < cbs.length; i++) { try { cbs[i](_emojiIndex); } catch (e) {} }
        }
        try {
            var url = chrome.runtime.getURL(EMOJI_DIR + 'index.json');
            fetch(url).then(function (r) { return r.json(); })
                .then(function (j) { done(Array.isArray(j) ? j : []); })
                ['catch'](function () { done([]); });
        } catch (e) { done([]); }
    }
    /* 表情胶囊行：渲染在 .cm-msg-bubble **外面**（现有气泡契约，别塞进去）。
       myUid 用于高亮「我点过」。返回 '' 表示这条消息没有任何表情。 */
    function reactionsHtml(msg, myUid) {
        try {
            var r = msg && msg.reactions;
            if (!r || typeof r !== 'object') return '';
            var keys = [];
            for (var k in r) {
                if (!Object.prototype.hasOwnProperty.call(r, k)) continue;
                var arr = r[k];
                if (!arr || !arr.length) continue;
                keys.push({ id: k, n: arr.length, mine: myUid != null && arr.indexOf(myUid) >= 0 });
            }
            if (!keys.length) return '';
            /* 数量多的排前面，稳定：数量相同按 id 序 */
            keys.sort(function (a, b) { return b.n - a.n || (a.id < b.id ? -1 : 1); });
            var h = '<div class="cm-rx-row">';
            for (var i = 0; i < keys.length; i++) {
                var it = keys[i];
                var rxQq = _qqAssetId(it.id);
                if (!_emojiQqKnown(rxQq)) continue;   /* 素材不存在的旧表情不渲染，避免破图胶囊 */
                h += '<button type="button" class="cm-rx' + (it.mine ? ' cm-rx-mine' : '') + '"' +
                    ' data-rx="' + escHtml(it.id) + '" title="' + escHtml(emojiLabel(it.id) + ' · ' + it.n + ' 人') + '"' +
                    ' aria-label="' + escHtml(emojiLabel(it.id) + ' ' + it.n + ' 人') + '">' +
                    _emojiImgTag(rxQq, 17, { cls: 'cm-rx-ic' }) +
                    '<span class="cm-rx-n">' + escHtml(String(it.n)) + '</span></button>';
            }
            return (h === '<div class="cm-rx-row">') ? '' : (h + '</div>');
        } catch (e) { return ''; }
    }
    /* ★ 2026-12-27 互动提示（用户要求重做）：
       · 只在「我的消息被**别人**回应」时显示；我互动别人的消息、自己给自己的消息互动都不显示。
       · 样式复用撤回提示的 .cm-msg-recalled / .cm-recalled-text（.cm-rx-notice 仅作 JS 钩子）。
       · 文案：昵称 +「回应了你的消息:」+ 真动图 <img>（走 emojiUrl 的服务器地址 + 三级回退）。
       · msg：消息对象；opts：{ myUid, isMine, nameOf(uid)->昵称, isMe(uid)->是否我自己的别名 }。
       · 返回 '' 或提示的 HTML；每次全量重算，调用方先移除旧节点再按返回值插入。 */
    function emojiNoticeHtml(msg, opts) {
        try {
            opts = opts || {};
            if (!msg || !msg.reactions || typeof msg.reactions !== 'object') return '';
            if (!opts.isMine) return '';
            var isMe = typeof opts.isMe === 'function' ? opts.isMe : function () { return false; };
            var nameOf = typeof opts.nameOf === 'function' ? opts.nameOf : null;
            var myUid = String(opts.myUid || '');
            var r = msg.reactions;
            var actors = [];       /* 昵称，按出现顺序去重 */
            var actorSeen = {};
            var emojis = [];       /* 可渲染的表情（有素材），按 reactions 键序去重 */
            var emojiSeen = {};
            for (var k in r) {
                if (!Object.prototype.hasOwnProperty.call(r, k)) continue;
                var arr = r[k];
                if (!arr || !arr.length) continue;
                /* 同一个表情可能有多个人点过：把该表情下所有「非我」的 uid 都收进来，
                   不能只取第一个，否则第二个人回应了却不会出现在提示里。 */
                var others = [];
                for (var i = 0; i < arr.length; i++) {
                    var u = String(arr[i] || '');
                    if (!u) continue;
                    if (myUid && u === myUid) continue;
                    if (isMe(u)) continue;
                    others.push(u);
                }
                if (!others.length) continue;   /* 这个表情只有我自己点过，不算「别人回应」 */
                var eu = emojiUrl(k);
                if (!eu) continue;             /* 素材不存在的旧表情不渲染，避免出现空提示 */
                for (var oi = 0; oi < others.length; oi++) {
                    var uid = others[oi];
                    var nm = '';
                    try { nm = nameOf ? String(nameOf(uid) || '') : ''; } catch (eN) { nm = ''; }
                    if (!nm) nm = '用户' + uid.slice(-4);
                    if (!actorSeen[nm]) { actorSeen[nm] = 1; actors.push(nm); }
                }
                if (!emojiSeen[k]) { emojiSeen[k] = 1; emojis.push(_qqAssetId(k)); }
            }
            if (!actors.length || !emojis.length) return '';
            var h = '<div class="cm-msg-recalled cm-rx-notice" data-mid="' + escHtml(String(msg.id || '')) + '">' +
                '<span class="cm-recalled-text">' + escHtml(actors.join('、') + '回应了你的消息:');
            for (var j = 0; j < emojis.length; j++) {
                h += _emojiImgTag(emojis[j], 18, { cls: 'cm-rx-notice-em', labeled: true });
            }
            h += '</span></div>';
            return h;
        } catch (e) { return ''; }
    }
    /* 右键菜单顶部的表情条（8 个常用 + 「+」展开全量）。

       ★ 2026-12-26 用户要求「用过一次的在『更多』里的表情，就要把该表情提在列表前」。
       快捷条也跟着走：最近用过的整体前置，但至少保留 EMOJI_QUICK 原本的 8 个
       （否则用户常用的笑脸会被自己的最近列表挤出快捷条，反而更难找）。
       规则：最近段（最多 8 个）在前，不足 8 个用 EMOJI_QUICK 补齐去重。 */
    function emojiBarList() {
        var recent = _recentLoad();
        var out = [];
        for (var r = 0; r < recent.length && out.length < 8; r++) out.push(recent[r]);
        for (var i = 0; i < EMOJI_QUICK.length && out.length < 8; i++) {
            if (out.indexOf(EMOJI_QUICK[i]) < 0) out.push(EMOJI_QUICK[i]);
        }
        return out;
    }
    function emojiBarHtml() {
        var h = '<div class="cm-rx-bar"><div class="cm-rx-bar-list">';
        var list = emojiBarList();
        for (var i = 0; i < list.length; i++) {
            var id = list[i];
            var qq = _qqAssetId(id);
            if (!emojiUrl(id)) continue;
            h += '<button type="button" class="cm-rx-pick" data-emoji="' + escHtml(id) + '" title="' + escHtml(emojiLabel(id)) + '">' +
                _emojiImgTag(qq, 22, { fb: 'remove' }) + '</button>';
        }
        h += '<button type="button" class="cm-rx-more" data-emoji-more="1" title="更多表情" aria-label="更多表情">' +
            '<svg viewBox="0 0 24 24" fill="none" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
            '<line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg></button>';
        return h + '</div><div class="cm-rx-more-panel" hidden></div></div>';
    }

    /* ══════════════════════════════════════════════════════════════
       ★★★ dev329 消息右键菜单（全端统一：content.js / kitten4-collab.js）
       黑色浮层 · SVG 线性图标 · 入场动画 · hover 只做亮度不变色。
       openMsgCtxMenu(e, msg, actions) —— actions: { mine, canRecall,
         canReport, onRecall, onReport, onQuote, channel }
       生命周期：点任意处/滚动/ESC/窗口失焦关闭；同一时刻只有一个。
       ══════════════════════════════════════════════════════════════ */
    var _msgCtxEl = null;
    function _ctxClose() {
        if (_msgCtxEl) { try { _msgCtxEl.remove(); } catch (e) {} _msgCtxEl = null; }
        try { document.removeEventListener('click', _ctxOnDocClick, true); } catch (e) {}
        try { window.removeEventListener('blur', _ctxClose); } catch (e) {}
    }
    function _ctxOnDocClick(e) {
        if (_msgCtxEl && _msgCtxEl.contains(e.target)) return;
        _ctxClose();
    }
    function _ctxSvg(name) {
        /* lucide 线性图标 14px / stroke 1.8 —— 与面板图标同一套语言 */
        var p = {
            quote: '<path d="M10 11H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v6a4 4 0 0 1-4 4"/><path d="M20 11h-4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v6a4 4 0 0 1-4 4"/>',
            recall: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>',
            report: '<path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" x2="4" y1="22" y2="15"/>',
            copy: '<rect width="13" height="13" x="9" y="9" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
            multi: '<path d="M9 11l3 3 8-8"/><path d="M20 12v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h9"/>',
            del: '<path d="M3 6h18"/><path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><line x1="10" y1="11" x2="10" y2="17"/><line x1="14" y1="11" x2="14" y2="17"/>',
            forward: '<polyline points="15 17 20 12 15 7"/><path d="M4 18v-2a4 4 0 0 1 4-4h12"/>'
        }[name] || '';
        return '<svg viewBox="0 0 24 24" fill="none" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + p + '</svg>';
    }
    function openMsgCtxMenu(e, msg, actions) {
        if (!msg) return;
        _ctxClose();
        if (e && e.preventDefault) e.preventDefault();
        if (e && e.stopPropagation) e.stopPropagation();
        var menu = document.createElement('div');
        menu.id = 'cm-msg-ctx';
        var _quote = actions.onQuote && msg.id;
        var _recall = actions.canRecall && msg.id;
        var _report = actions.canReport && msg.id;
        var _copy = actions.onCopy !== false;   // 默认给复制
        /* 2026-12-26 新增两项：表情互动条（顶部）与「多选」 */
        var _rx = !!(actions.onReaction && msg.id);
        var _multi = !!(actions.onMultiSelect && msg.id);
        var _delete = !!(actions.onDelete && msg.id);
        if (!_quote && !_recall && !_report && !_copy && !_rx && !_multi && !_delete) return;

        /* ---- 顶部表情条（QQ 样式：8 个常用 + 「+」展开全量） ---- */
        if (_rx) {
            var barWrap = document.createElement('div');
            barWrap.className = 'cm-ctx-rx';
            barWrap.innerHTML = emojiBarHtml();
            menu.appendChild(barWrap);
            /* ★ 2026-12-29：表情条也接本地缓存（hydrate 内部会触发一次预热，服务器 → Cache API） */
            try { _emojiHydrate(barWrap); } catch (eW) {}
            var listEl = barWrap.querySelector('.cm-rx-bar-list');
            var moreBtn = barWrap.querySelector('.cm-rx-more');
            var morePanel = barWrap.querySelector('.cm-rx-more-panel');
            if (listEl) {
                listEl.addEventListener('click', function (ev) {
                    var b = ev.target && ev.target.closest ? ev.target.closest('button') : null;
                    if (!b) return;
                    ev.preventDefault(); ev.stopPropagation();
                    if (b.hasAttribute('data-emoji-more')) { _toggleMore(); return; }
                    var id = b.getAttribute('data-emoji');
                    if (!id) return;
                    /* 记一次使用：下次打开快捷条和「更多」面板它就排到最前 */
                    try { emojiTouch(id); } catch (eT) {}
                    _ctxClose();
                    try { actions.onReaction(msg, id); } catch (e5) {}
                });
            }
            function _toggleMore() {
                if (!morePanel) return;
                if (!morePanel.hidden) { morePanel.hidden = true; if (moreBtn) moreBtn.classList.remove('cm-rx-more-on'); return; }
                morePanel.hidden = false;
                if (moreBtn) moreBtn.classList.add('cm-rx-more-on');
                /* ★ 2026-12-27：全集换成 336 个 QQ 官方动态表情（64px / 20fps / q55 WebP 真动图），
                   主地址走服务器 /assets/emoji-qq/，失败三级回退（blob 缓存 → 扩展内素材 → 隐藏），
                   按「最近使用」重排。 */
                (function () {
                    var h = '';
                    var order = emojiAllOrdered();
                    for (var i = 0; i < order.length; i++) {
                        var eid = order[i];
                        if (!emojiUrl(eid)) continue;
                        h += '<button type="button" class="cm-rx-pick" data-emoji="' + escHtml(eid) + '" title="' + escHtml(emojiLabel(eid)) + '">' +
                            _emojiImgTag(_qqAssetId(eid), 22, { fb: 'remove' }) + '</button>';
                    }
                    h += '<div class="cm-rx-credit">表情素材版权归腾讯 QQ 所有 · 仅供非商用</div>';
                    morePanel.innerHTML = h;
                    try { _emojiHydrate(morePanel); } catch (eHy) {}
                    /* 展开后菜单变高，可能超出视口底部 —— 重新贴边 */
                    _reposition();
                })();
                _reposition();
            }
            if (morePanel) {
                morePanel.addEventListener('click', function (ev) {
                    var b = ev.target && ev.target.closest ? ev.target.closest('button') : null;
                    if (!b) return;
                    var id = b.getAttribute('data-emoji');
                    if (!id) return;
                    ev.preventDefault(); ev.stopPropagation();
                    try { emojiTouch(id); } catch (eT2) {}
                    _ctxClose();
                    try { actions.onReaction(msg, id); } catch (e6) {}
                });
            }
        }

        function _item(label, svgName, danger, fn, done) {
            var b = document.createElement('button');
            b.type = 'button';
            b.className = 'cm-ctx-item' + (danger ? ' cm-ctx-danger' : '') + (done ? ' cm-ctx-done' : '');
            b.innerHTML = _ctxSvg(svgName) + '<span>' + escHtml(label) + '</span>';
            b.onclick = function (ev) {
                ev.stopPropagation();
                _ctxClose();
                try { fn(); } catch (e2) {}
            };
            menu.appendChild(b);
        }
        if (_quote) _item('引用', 'quote', false, function () { actions.onQuote(msg); });
        if (_copy) _item('复制', 'copy', false, function () {
            var t = String((actions.copyText != null ? actions.copyText : (msg.origText || msg.text || '')) || '');
            try {
                if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t);
                else {
                    var ta = document.createElement('textarea');
                    ta.value = t; ta.style.cssText = 'position:fixed;opacity:0;';
                    document.body.appendChild(ta); ta.select();
                    try { document.execCommand('copy'); } catch (e3) {}
                    ta.remove();
                }
            } catch (e4) {}
        });
        if (_multi) _item('多选', 'multi', false, function () { actions.onMultiSelect(msg); });
        if (_recall || _report || _delete) { var sep = document.createElement('div'); sep.className = 'cm-ctx-sep'; menu.appendChild(sep); }
        if (_recall) _item('撤回', 'recall', false, function () { actions.onRecall(msg); });
        if (_report) _item('举报', 'report', true, function () { actions.onReport(msg); });
        if (_delete) _item('删除', 'del', true, function () {
            /* ★ 2026-12-30：删除前先确认，避免误触直接从本机消失 */
            ccConfirm({
                title: '删除这条消息？',
                message: '删除后仅你自己看不到，其他人不受影响。',
                okText: '删除',
                cancelText: '取消'
            }, function () { actions.onDelete(msg); });
        });
        document.body.appendChild(menu);
        /* 定位：优先鼠标右下方，右/下越界则翻转（菜单纯尺寸自算，不占布局）。
           抽成 _reposition 是因为表情「+」展开面板后菜单会变高，
           必须重新贴边，否则「更多表情」一展开就顶出视口底部。 */
        var _ax = (e && e.clientX) || 0, _ay = (e && e.clientY) || 0;
        function _reposition() {
            var mw = menu.offsetWidth || 128, mh = menu.offsetHeight || 40;
            var x = _ax, y = _ay;
            if (x + mw + 8 > window.innerWidth) x = Math.max(4, window.innerWidth - mw - 8);
            if (y + mh + 8 > window.innerHeight) y = Math.max(4, window.innerHeight - mh - 8);
            menu.style.left = x + 'px';
            menu.style.top = y + 'px';
        }
        _reposition();
        _msgCtxEl = menu;
        /* 关闭时机：下一次点击（捕获阶段先于菜单内部 onclick 执行？
           不会 —— contains(e.target) 命中菜单内部时直接返回） */
        setTimeout(function () {
            document.addEventListener('click', _ctxOnDocClick, true);
            window.addEventListener('blur', _ctxClose);
        }, 0);
    }

    /* ══════════════════════════════════════════════════════════════
       ★★★ 2026-12-26 多选模式（三端共用）

       进入方式：右键菜单「多选」。进去之后每条消息左侧出现勾选框、
       顶部「已选 N 条 / 取消」、底部功能抽屉浮出（批量删除 / 批量转发 / 复制）。

       设计取舍：
       · 用 body.cm-multi-on 这个 class 做全局开关，勾选框由 CSS 绝对定位生成，
         不给每条消息插 DOM —— 消息列表会整块重渲染（新消息、轮询），
         插进去的节点一刷新就没了，而 class 驱动的样式天然跟着新节点走。
       · 选中状态存在 _multiSel（id → msg），重渲染后由 apply() 重新贴 class。
       · 三端各自调用 attach()，把该端「拿当前可见消息」「发 WS」这两个动作注入进来，
         共享层只管选择集与 UI，不认识 WS 协议细节。
       ══════════════════════════════════════════════════════════════ */
    var _multi = {
        on: false,
        sel: {},          /* messageId -> msg 对象 */
        opts: null,       /* { getMessages, getScope, deleteMany, forwardMany, container } */
        bar: null,
        drawer: null
    };

    function _multiCount() {
        var n = 0;
        for (var k in _multi.sel) { if (Object.prototype.hasOwnProperty.call(_multi.sel, k)) n++; }
        return n;
    }
    /* 把选中状态贴到 DOM 上。消息列表重渲染后必须重调一次。 */
    function multiApply() {
        var b = document.body;
        if (b) {
            if (_multi.on) b.classList.add('cm-multi-on');
            else b.classList.remove('cm-multi-on');
        }
        var nodes = document.querySelectorAll('.cm-msg[data-mid]');
        for (var i = 0; i < nodes.length; i++) {
            var el = nodes[i];
            var id = el.getAttribute('data-mid');
            var on = !!(_multi.on && id && Object.prototype.hasOwnProperty.call(_multi.sel, id));
            if (on) el.classList.add('cm-msg-checked');
            else el.classList.remove('cm-msg-checked');
            /* 勾选框节点按需补，不靠 CSS 生成（CSS 无法画 SVG 勾） */
            var box = el.querySelector('.cm-msg-check');
            if (_multi.on) {
                if (!box) {
                    box = document.createElement('span');
                    box.className = 'cm-msg-check';
                    box.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>';
                    el.appendChild(box);
                }
            } else if (box) {
                try { box.remove(); } catch (e) {}
            }
        }
        _multiSyncUI();
    }

    function _multiSyncUI() {
        var n = _multiCount();
        if (_multi.bar) {
            var c = _multi.bar.querySelector('.cm-multi-count');
            if (c) c.innerHTML = '已选 <b>' + n + '</b> 条';
        }
        if (_multi.drawer) {
            var btns = _multi.drawer.querySelectorAll('.cm-bulk-btn');
            for (var i = 0; i < btns.length; i++) {
                if (n > 0) { btns[i].removeAttribute('aria-disabled'); btns[i].disabled = false; }
                else { btns[i].setAttribute('aria-disabled', 'true'); btns[i].disabled = true; }
            }
        }
    }

    function _multiBuildUI(container) {
        if (_multi.bar || !container) return;
        /* 顶部工具条：插在消息容器之前（父节点里），跟着面板走 */
        var bar = document.createElement('div');
        bar.id = 'cm-multi-bar';
        bar.innerHTML = '<span class="cm-multi-count">已选 <b>0</b> 条</span>' +
            '<button type="button" class="cm-multi-cancel">取消</button>';
        var cancel = bar.querySelector('.cm-multi-cancel');
        if (cancel) cancel.onclick = function (ev) { ev.stopPropagation(); multiExit(); };
        if (container.parentNode) container.parentNode.insertBefore(bar, container);
        _multi.bar = bar;

        /* 底部抽屉：★ 2026-12-26 用户要求「直接把下面的输入框部分替换了」。
           插到输入区原来的位置（输入区在同一次操作里被隐藏），
           这样多选时底部就是这一排操作，不再让输入框挤占消息空间。
           找不到输入区时退回旧行为（消息容器之后），不会因此不可用。 */
        var dr = document.createElement('div');
        dr.id = 'cm-bulk-drawer';
        dr.innerHTML =
            '<button type="button" class="cm-bulk-btn" data-bulk="delete" aria-disabled="true" disabled>' +
            '<svg viewBox="0 0 24 24" fill="none" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><line x1="10" y1="11" x2="10" y2="17"/><line x1="14" y1="11" x2="14" y2="17"/></svg>' +
            '<span>批量删除</span></button>' +
            '<button type="button" class="cm-bulk-btn" data-bulk="forward" aria-disabled="true" disabled>' +
            '<svg viewBox="0 0 24 24" fill="none" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 17 20 12 15 7"/><path d="M4 18v-2a4 4 0 0 1 4-4h12"/></svg>' +
            '<span>批量转发</span></button>' +
            '<button type="button" class="cm-bulk-btn" data-bulk="copy" aria-disabled="true" disabled>' +
            '<svg viewBox="0 0 24 24" fill="none" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect width="13" height="13" x="9" y="9" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>' +
            '<span>复制</span></button>';
        /* 优先放在输入区原位置（视觉上等于「替换掉输入框」）；找不到才退回容器之后 */
        var _inputArea = document.getElementById('cm-chat-input-area') || document.getElementById('k4-input-area');
        if (_inputArea && _inputArea.parentNode) {
            _inputArea.parentNode.insertBefore(dr, _inputArea);
            dr.setAttribute('data-cm-replaces-input', '1');
        } else if (container.parentNode) {
            container.parentNode.insertBefore(dr, container.nextSibling);
        }
        _multi.drawer = dr;

        dr.addEventListener('click', function (ev) {
            var b = ev.target && ev.target.closest ? ev.target.closest('.cm-bulk-btn') : null;
            if (!b || b.disabled) return;
            ev.preventDefault(); ev.stopPropagation();
            var act = b.getAttribute('data-bulk');
            if (act === 'copy') multiCopy();
            else if (act === 'delete') multiDelete();
            else if (act === 'forward') multiForward();
        });
    }

    /* 点消息本体 = 切换选中（多选态下）。用捕获阶段，避免被气泡内的
       链接/按钮/图片预览抢走；真正的交互元素上一律放过。 */
    function _multiOnClick(ev) {
        if (!_multi.on) return;
        var t = ev.target;
        if (!t || !t.closest) return;
        /* 抽屉/工具条/浮层内部不处理 */
        if (t.closest('#cm-bulk-drawer') || t.closest('#cm-multi-bar') || t.closest('#cm-fwd-picker')) return;
        var el = t.closest('.cm-msg[data-mid]');
        if (!el) return;
        /* 图片查看器、下载按钮、链接这类明确要点的，多选态下也让它照常工作 */
        if (t.closest('a[href]') || t.closest('.cm-file-dl') || t.closest('video') || t.closest('audio')) return;
        ev.preventDefault();
        ev.stopPropagation();
        var id = el.getAttribute('data-mid');
        if (!id) return;
        if (Object.prototype.hasOwnProperty.call(_multi.sel, id)) delete _multi.sel[id];
        else {
            /* 从该端提供的消息表里找回原始 msg，供复制/转发取正文 */
            var m = _multiLookup(id);
            if (m) _multi.sel[id] = m;
        }
        multiApply();
    }

    function _multiLookup(id) {
        try {
            if (_multi.opts && typeof _multi.opts.getMessages === 'function') {
                var list = _multi.opts.getMessages() || [];
                for (var i = 0; i < list.length; i++) {
                    if (list[i] && String(list[i].id) === String(id)) return list[i];
                }
            }
        } catch (e) {}
        /* 兜底：从 DOM 里取可见文本（拿不到原对象时至少能复制） */
        var el = document.querySelector('.cm-msg[data-mid="' + String(id).replace(/"/g, '\\"') + '"]');
        var txt = '';
        if (el) {
            var bub = el.querySelector('.cm-msg-bubble');
            if (bub) txt = String(bub.textContent || '').trim();
        }
        return { id: String(id), text: txt };
    }

    function multiEnter(opts) {
        if (!opts || !opts.container) return;
        _multi.opts = opts;
        _multi.sel = {};
        _multi.on = true;
        _multiBuildUI(opts.container);
        if (_multi.bar) _multi.bar.setAttribute('data-open', '1');
        if (_multi.drawer) _multi.drawer.setAttribute('data-open', '1');
        /* ★ 2026-12-26 用户要求「直接把下面的输入框部分替换了」：
           多选态下把输入区整块隐藏，把这块空间还给消息列表；
           抽屉顶到输入区原来的位置。退出多选时恢复。
           用 data 标记而非直接改 style，避免和别处对输入区的显隐逻辑打架。 */
        _multiSwapInput(true);
        document.addEventListener('click', _multiOnClick, true);
        multiApply();
    }
    function multiExit() {
        _multi.on = false;
        _multi.sel = {};
        try { document.removeEventListener('click', _multiOnClick, true); } catch (e) {}
        if (_multi.bar) _multi.bar.removeAttribute('data-open');
        if (_multi.drawer) _multi.drawer.removeAttribute('data-open');
        _multiSwapInput(false);
        multiApply();
    }
    /* 输入区与抽屉的互换：进入多选时隐藏输入区、把抽屉挪到输入区原位置，
       退出时还原。k4 协作面板有独立输入区，一并处理。 */
    function _multiSwapInput(on) {
        try {
            var areas = [
                document.getElementById('cm-chat-input-area'),
                document.getElementById('k4-input-area')
            ];
            for (var i = 0; i < areas.length; i++) {
                var a = areas[i];
                if (!a) continue;
                if (on) {
                    if (a.hasAttribute('data-cm-multi-hidden')) continue;
                    a.setAttribute('data-cm-multi-hidden', '1');
                    a.setAttribute('data-cm-prev-display', a.style.display || '');
                    a.style.display = 'none';
                } else {
                    if (!a.hasAttribute('data-cm-multi-hidden')) continue;
                    a.removeAttribute('data-cm-multi-hidden');
                    var prev = a.getAttribute('data-cm-prev-display') || '';
                    a.removeAttribute('data-cm-prev-display');
                    a.style.display = prev;
                }
            }
            /* ★ 2026-12-26 用户原话「我都没有空间看消息」：多选态下把在线用户区也收起，
               否则它占掉两百多像素，消息只剩一百来像素可看。退出时原样恢复。 */
            var online = document.getElementById('cm-online-users');
            if (online) {
                if (on) {
                    if (!online.hasAttribute('data-cm-multi-hidden')) {
                        online.setAttribute('data-cm-multi-hidden', '1');
                        online.setAttribute('data-cm-prev-display', online.style.display || '');
                        online.style.display = 'none';
                    }
                } else if (online.hasAttribute('data-cm-multi-hidden')) {
                    online.removeAttribute('data-cm-multi-hidden');
                    var pv = online.getAttribute('data-cm-prev-display') || '';
                    online.removeAttribute('data-cm-prev-display');
                    online.style.display = pv;
                }
            }
        } catch (e) {}
    }
    function multiToggle(opts) {
        if (_multi.on) multiExit();
        else multiEnter(opts);
    }
    function _multiSortedSel() {
        var arr = [];
        for (var k in _multi.sel) {
            if (Object.prototype.hasOwnProperty.call(_multi.sel, k)) arr.push(_multi.sel[k]);
        }
        /* 按时间序（老 → 新），复制与转发都要求这个顺序 */
        arr.sort(function (a, b) {
            return (Number(a && a.time) || 0) - (Number(b && b.time) || 0);
        });
        return arr;
    }

    /* ---- 复制：纯文本按时间序拼接 ---- */
    function multiCopy() {
        var arr = _multiSortedSel();
        if (!arr.length) return;
        var lines = [];
        for (var i = 0; i < arr.length; i++) {
            var m = arr[i] || {};
            var who = String(m.senderName || m.senderNickname || m.nickname || '');
            var txt = String(m.text || m.origText || '');
            if (!txt && m.file && m.file.name) txt = '[文件] ' + m.file.name;
            if (!txt && m.forward && m.forward.text) txt = String(m.forward.text);
            lines.push(who ? (who + '：' + txt) : txt);
        }
        var out = lines.join('\n');
        try {
            if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(out);
            else {
                var ta = document.createElement('textarea');
                ta.value = out;
                ta.style.cssText = 'position:fixed;opacity:0;';
                document.body.appendChild(ta); ta.select();
                try { document.execCommand('copy'); } catch (e3) {}
                ta.remove();
            }
        } catch (e4) {}
        if (_multi.opts && typeof _multi.opts.toast === 'function') {
            try { _multi.opts.toast('已复制 ' + arr.length + ' 条消息'); } catch (e5) {}
        }
    }

    /* ---- 批量删除：只从本机视图移除（各端在 deleteMany 内持久化，不发任何请求） ---- */
    function multiDelete() {
        var arr = _multiSortedSel();
        if (!arr.length) return;
        if (!_multi.opts || typeof _multi.opts.deleteMany !== 'function') return;
        var ids = [];
        for (var i = 0; i < arr.length; i++) ids.push(String(arr[i].id));
        ccConfirm({
            title: '删除选中的 ' + ids.length + ' 条消息？',
            message: '删除后仅你自己看不到，其他人不受影响。',
            okText: '删除',
            cancelText: '取消'
        }, function () {
            try { _multi.opts.deleteMany(ids); } catch (e) {}
            multiExit();
        });
    }

    /* ★ 2026-12-30：小型确认弹窗（删除等不可逆操作前统一走这里）
       opts: { title, message, okText, cancelText }；确认后回调 cb，
       点遮罩 / 取消 / Esc 关闭且不回调。同一时刻只存在一个。 */
    var _ccConfirmEl = null;
    function ccConfirm(opts, cb) {
        try { if (_ccConfirmEl) _ccConfirmEl.remove(); } catch (e0) {}
        opts = opts || {};
        var mask = document.createElement('div');
        mask.className = 'cm-confirm-mask';
        mask.setAttribute('role', 'dialog');
        mask.setAttribute('aria-modal', 'true');
        mask.innerHTML = '<div class="cm-confirm-card">' +
            '<div class="cm-confirm-title">' + escHtml(String(opts.title || '确认操作')) + '</div>' +
            '<div class="cm-confirm-msg">' + escHtml(String(opts.message || '')) + '</div>' +
            '<div class="cm-confirm-actions">' +
            '<button type="button" class="cm-confirm-btn cm-confirm-cancel">' + escHtml(String(opts.cancelText || '取消')) + '</button>' +
            '<button type="button" class="cm-confirm-btn cm-confirm-ok">' + escHtml(String(opts.okText || '确定')) + '</button>' +
            '</div></div>';
        function close(ok) {
            try { mask.remove(); } catch (e1) {}
            try { document.removeEventListener('keydown', _onKey, true); } catch (e2) {}
            if (_ccConfirmEl === mask) _ccConfirmEl = null;
            if (ok && typeof cb === 'function') { try { cb(); } catch (e3) {} }
        }
        function _onKey(ev) {
            if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); close(false); }
        }
        mask.addEventListener('mousedown', function (ev) {
            if (ev.target === mask) { ev.preventDefault(); ev.stopPropagation(); close(false); }
        });
        mask.addEventListener('click', function (ev) { ev.stopPropagation(); });
        mask.querySelector('.cm-confirm-cancel').addEventListener('click', function (ev) {
            ev.preventDefault(); ev.stopPropagation(); close(false);
        });
        mask.querySelector('.cm-confirm-ok').addEventListener('click', function (ev) {
            ev.preventDefault(); ev.stopPropagation(); close(true);
        });
        document.addEventListener('keydown', _onKey, true);
        document.body.appendChild(mask);
        _ccConfirmEl = mask;
        try { mask.querySelector('.cm-confirm-cancel').focus(); } catch (e4) {}
    }

    /* ---- 批量转发：先选会话，再逐条发 ---- */
    function multiForward() {
        var arr = _multiSortedSel();
        if (!arr.length) return;
        if (!_multi.opts || typeof _multi.opts.forwardMany !== 'function') return;
        if (!_multi.opts.listTargets) return;
        var targets = [];
        try { targets = _multi.opts.listTargets() || []; } catch (e) { targets = []; }
        _openFwdPicker(targets, function (t) {
            if (!t) return;
            try { _multi.opts.forwardMany(arr, t); } catch (e2) {}
            multiExit();
        });
    }

    /* 转发的会话选择器（公共频道 / 各私聊 / 当前协作） */
    function _openFwdPicker(targets, cb) {
        var old = document.getElementById('cm-fwd-picker');
        if (old) { try { old.remove(); } catch (e) {} }
        var wrap = document.createElement('div');
        wrap.id = 'cm-fwd-picker';
        var box = document.createElement('div');
        box.className = 'cm-fwd-box';
        var head = document.createElement('div');
        head.className = 'cm-fwd-head';
        head.textContent = '转发到';
        box.appendChild(head);
        /* ★ 2026-12-26 用户要求：内置搜索 + 头像 + 昵称 + 全部用户 + 最新私聊优先。
           全量用户可能上千条，所以只渲染过滤后的前 60 条，
           未输入时不一次性铺完（滚动到接近底部再追加）。 */
        var searchWrap = document.createElement('div');
        searchWrap.className = 'cm-fwd-search';
        searchWrap.innerHTML = '<span class="cm-fwd-search-ic" aria-hidden="true">' +
            '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
            '<circle cx="11" cy="11" r="7"/><line x1="20" y1="20" x2="16.5" y2="16.5"/></svg></span>';
        var search = document.createElement('input');
        search.type = 'text';
        search.className = 'cm-fwd-search-inp';
        search.placeholder = '搜索昵称或 ID';
        search.setAttribute('autocomplete', 'off');
        search.setAttribute('spellcheck', 'false');
        searchWrap.appendChild(search);
        box.appendChild(searchWrap);

        var list = document.createElement('div');
        list.className = 'cm-fwd-list';
        box.appendChild(list);

        var PAGE = 60;
        var filtered = targets || [];
        var shown = 0;

        var _chatIconPath = '<path d="M21 11.5a8.4 8.4 0 0 1-9 8.4 9 9 0 0 1-3.9-.9L3 21l1.9-4.9A8.4 8.4 0 0 1 3 11.5 8.4 8.4 0 0 1 12 3a8.4 8.4 0 0 1 9 8.5z"/>';
        /* 头像：有 avatar 就显示圆形图片，失败/没有就走占位圆底（深色 #1f2233，与别处一致） */
        function _avatarHtml(t) {
            var av = String(t.avatar || '');
            var initial = String(t.name || '?').slice(0, 1);
            if (av) {
                return '<span class="cm-fwd-av"><img src="' + escHtml(av) + '" alt="" loading="lazy" ' +
                    'referrerpolicy="no-referrer" data-cc-avinit="' + escHtml(initial) + '"></span>';
            }
            return '<span class="cm-fwd-av cm-fwd-av-ph" aria-hidden="true">' + escHtml(initial) + '</span>';
        }
        function _rowHtml(t) {
            return _avatarHtml(t) +
                '<span class="cm-fwd-txt"><span class="cm-fwd-name">' + escHtml(t.name || '未命名') + '</span></span>' +
                '<span class="cm-fwd-kind" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" ' +
                'stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
                '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg></span>';
        }
        function _appendPage() {
            var end = Math.min(shown + PAGE, filtered.length);
            for (var i = shown; i < end; i++) {
                (function (t) {
                    var b = document.createElement('button');
                    b.type = 'button';
                    b.className = 'cm-fwd-item';
                    /* 公共频道带图标徽章，私聊带真实头像 */
                    if (t.kind === 'chat') {
                        b.innerHTML = '<span class="cm-fwd-ic"><svg viewBox="0 0 24 24" fill="none" stroke-width="1.8" ' +
                            'stroke-linecap="round" stroke-linejoin="round">' + _chatIconPath + '</svg></span>' +
                            '<span class="cm-fwd-txt"><span class="cm-fwd-name">' + escHtml(t.name || '公共频道') + '</span>' +
                            '<span class="cm-fwd-sub">所有成员可见</span></span>';
                    } else {
                        b.innerHTML = _rowHtml(t);
                    }
                    b.onclick = function (ev) {
                        ev.stopPropagation();
                        try { wrap.remove(); } catch (e3) {}
                        cb(t);
                    };
                    list.appendChild(b);
                })(filtered[i]);
            }
            shown = end;
        }
        function _render() {
            list.innerHTML = '';
            shown = 0;
            if (!filtered.length) {
                list.innerHTML = '<div class="cm-fwd-empty">没有匹配的会话</div>';
                return;
            }
            _appendPage();
        }
        list.addEventListener('scroll', function () {
            if (list.scrollTop + list.clientHeight < list.scrollHeight - 24) return;
            if (shown < filtered.length) _appendPage();
        });

        var _t = null;
        search.addEventListener('input', function () {
            if (_t) clearTimeout(_t);
            _t = setTimeout(function () {
                var q = String(search.value || '').trim().toLowerCase();
                filtered = !q ? targets : (targets || []).filter(function (t) {
                    if (String(t.name || '').toLowerCase().indexOf(q) >= 0) return true;
                    if (String(t.id || '').toLowerCase().indexOf(q) >= 0) return true;
                    return false;
                });
                _render();
            }, 120);
        });
        _render();
        var foot = document.createElement('div');
        foot.className = 'cm-fwd-foot';
        var cancel = document.createElement('button');
        cancel.type = 'button';
        cancel.className = 'cm-fwd-cancel';
        cancel.textContent = '取消';
        cancel.onclick = function (ev) {
            ev.stopPropagation();
            try { wrap.remove(); } catch (e4) {}
            cb(null);
        };
        foot.appendChild(cancel);
        box.appendChild(foot);
        wrap.appendChild(box);
        wrap.addEventListener('click', function (ev) {
            if (ev.target !== wrap) return;
            try { wrap.remove(); } catch (e5) {}
            cb(null);
        });
        document.body.appendChild(wrap);
        var first = list.querySelector('.cm-fwd-item');
        if (first && first.focus) { try { first.focus(); } catch (e6) {} }
    }

    /* 转发气泡顶部来源行。text 已由调用方 escHtml 处理前先传原始值即可。 */
    function forwardHeadHtml(fwd) {
        if (!fwd) return '';
        var from = String(fwd.fromName || '未知');
        return '<div class="cm-fwd-head">' +
            '<svg viewBox="0 0 24 24" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
            '<polyline points="15 17 20 12 15 7"/><path d="M4 18v-2a4 4 0 0 1 4-4h12"/></svg>' +
            '<span class="cm-fwd-from">转发 · 来自 ' + escHtml(from) + '</span></div>';
    }

    /* ===== 本机消息删除墓碑（2026-12-29）：只落本机 chrome.storage.local，不发任何请求 ===== */
    /* 只存服务端消息 id / 临时乐观 id / clientMessageId，不存正文；作用域为整台设备浏览器配置，
       社区页与 K4 页共用同一份墓碑，刷新、轮询、迟到回显都必须查它。最多保留 20000 项，超出丢最旧。 */
    var _LD_KEY = 'cc_local_deleted_v1';
    var _LD_MAX = 20000;
    var _ldIds = Object.create(null);
    var _ldCids = Object.create(null);
    var _ldOrder = [];
    var _ldLoaded = false;
    var _ldWaiters = [];
    var _ldSubs = [];
    var _ldTimer = null;
    function _ldHas(map, k) { return Object.prototype.hasOwnProperty.call(map, k); }
    function _ldAdd(t, v, persist) {
        v = (v == null) ? '' : String(v);
        if (!v || v.length > 256) return false;
        var map = (t === 'i') ? _ldIds : _ldCids;
        if (_ldHas(map, v)) return false;
        map[v] = true;
        _ldOrder.push([t, v]);
        while (_ldOrder.length > _LD_MAX) {
            var old = _ldOrder.shift();
            var om = (old[0] === 'i') ? _ldIds : _ldCids;
            delete om[old[1]];
        }
        if (persist !== false) _ldSchedule();
        return true;
    }
    function _ldPayload() {
        var ids = [], cids = [];
        for (var i = 0; i < _ldOrder.length; i++) {
            if (_ldOrder[i][0] === 'i') ids.push(_ldOrder[i][1]); else cids.push(_ldOrder[i][1]);
        }
        return { v: 1, ids: ids, cids: cids };
    }
    function _ldSchedule() {
        if (_ldTimer) return;
        _ldTimer = setTimeout(function () { _ldTimer = null; _ldFlush(); }, 0);
    }
    function _ldFlush() {
        try {
            chrome.storage.local.get(_LD_KEY, function (res) {
                var st = res && res[_LD_KEY];
                if (st) {
                    var a = Array.isArray(st.ids) ? st.ids : [], b = Array.isArray(st.cids) ? st.cids : [];
                    for (var i = 0; i < a.length; i++) _ldAdd('i', a[i], false);
                    for (var j = 0; j < b.length; j++) _ldAdd('c', b[j], false);
                }
                try {
                    var o = {}; o[_LD_KEY] = _ldPayload();
                    chrome.storage.local.set(o, function () { try { void chrome.runtime.lastError; } catch (eL) {} });
                } catch (eS) {}
            });
        } catch (e) {}
    }
    function _ldApply(st) {
        if (!st) return false;
        var added = false;
        var a = Array.isArray(st.ids) ? st.ids : [], b = Array.isArray(st.cids) ? st.cids : [];
        for (var i = 0; i < a.length; i++) { if (_ldAdd('i', a[i], false)) added = true; }
        for (var j = 0; j < b.length; j++) { if (_ldAdd('c', b[j], false)) added = true; }
        return added;
    }
    function _ldNotify() {
        var subs = _ldSubs.slice();
        for (var i = 0; i < subs.length; i++) { try { subs[i](); } catch (e) {} }
    }
    (function _ldInit() {
        try {
            chrome.storage.local.get(_LD_KEY, function (res) {
                _ldApply(res && res[_LD_KEY]);
                _ldLoaded = true;
                var w = _ldWaiters.splice(0);
                for (var i = 0; i < w.length; i++) { try { w[i](); } catch (e) {} }
                _ldNotify();
            });
        } catch (e) {
            _ldLoaded = true;
            var w2 = _ldWaiters.splice(0);
            for (var k = 0; k < w2.length; k++) { try { w2[k](); } catch (e2) {} }
        }
        try {
            chrome.storage.onChanged.addListener(function (changes, area) {
                if (area !== 'local' || !changes || !changes[_LD_KEY]) return;
                var nv = changes[_LD_KEY].newValue;
                if (_ldApply(nv)) _ldSchedule();
                _ldNotify();
            });
        } catch (e3) {}
    })();
    /* 记录一条或多条消息的墓碑；接受消息对象，只读取 id / clientMessageId */
    function localDeleteRecord(msg) {
        if (!msg || typeof msg !== 'object') return false;
        var changed = false;
        if (msg.id != null && String(msg.id) !== '') { if (_ldAdd('i', msg.id)) changed = true; }
        if (msg.clientMessageId != null && String(msg.clientMessageId) !== '') { if (_ldAdd('c', msg.clientMessageId)) changed = true; }
        return changed;
    }
    /* 查询是否已在本机删除；若凭 clientMessageId 命中了真实回显，把服务端 id 也记成墓碑，历史无 cid 时仍能挡住 */
    function localDeleteHit(msg) {
        if (!msg || typeof msg !== 'object') return false;
        var id = (msg.id != null) ? String(msg.id) : '';
        var cid = (msg.clientMessageId != null) ? String(msg.clientMessageId) : '';
        var hit = false;
        if (id && _ldHas(_ldIds, id)) hit = true;
        if (!hit && cid && _ldHas(_ldCids, cid)) hit = true;
        if (hit && id && !(id && _ldHas(_ldIds, id))) _ldAdd('i', id);
        else if (hit && id && cid && _ldHas(_ldCids, cid)) _ldAdd('i', id);
        return hit;
    }
    /* 服务端 message_ack 回来：若这个 clientMessageId 已被本机删除，把真实 messageId 也纳入墓碑 */
    function localDeleteBind(clientMessageId, messageId) {
        var cid = (clientMessageId != null) ? String(clientMessageId) : '';
        var id = (messageId != null) ? String(messageId) : '';
        if (!cid || !id) return false;
        if (!_ldHas(_ldCids, cid)) return false;
        return _ldAdd('i', id);
    }
    function localDeleteReady() { return _ldLoaded; }
    function localDeleteWhenReady(fn) {
        if (typeof fn !== 'function') return;
        if (_ldLoaded) { try { fn(); } catch (e) {} return; }
        _ldWaiters.push(fn);
    }
    /* 订阅：首次载入完成后、或其它页面改动墓碑时触发，供各端 DOM/内存清理 */
    function localDeleteSubscribe(fn) {
        if (typeof fn !== 'function') return;
        _ldSubs.push(fn);
        if (_ldLoaded) { try { fn(); } catch (e) {} }
    }
    function localDeleteFlush() { if (_ldTimer) { clearTimeout(_ldTimer); _ldTimer = null; } _ldFlush(); }
    window.CCShared = {
        SITE: SITE,
        escHtml: escHtml,
        safeHref: safeHref,
        safeImg: safeImg,
        formatTime: formatTime,
        quoteSummary: quoteSummary,
        quoteHtml: quoteHtml,
        quoteBtnHtml: quoteBtnHtml,
        openMsgCtxMenu: openMsgCtxMenu,
        msgBlockHtml: msgBlockHtml,
        sanitizeBlockHtml: sanitizeBlockHtml,
        sanitizeBlockCss: sanitizeBlockCss,
        blockBubbleHtml: blockBubbleHtml,
        setInsertEnabled: setInsertEnabled,
        insertEnabled: insertEnabled,
        FILE_EXTS: FILE_EXTS,
        FILE_MAX: FILE_MAX,
        fileAcceptAttr: fileAcceptAttr,
        fileExtOf: fileExtOf,
        fileErrText: fileErrText,
        uploadFile: uploadFile,
        filePrecheck: filePrecheck,
        emojiUrl: emojiUrl,
        emojiLabel: emojiLabel,
        emojiNoticeHtml: emojiNoticeHtml,
        emojiExtUrl: emojiExtUrl,
        emojiEnsure: _emojiEnsure,
        emojiWarmKick: _emojiWarmKick,
        emojiHydrate: _emojiHydrate,
        emojiIsVector: emojiIsVector,
        emojiTouch: emojiTouch,
        emojiAllOrdered: emojiAllOrdered,
        emojiBarList: emojiBarList,
        emojiInputMenuToggle: emojiInputMenuToggle,
        emojiInputMenuClose: emojiInputMenuClose,
        emojiInputPick: _emojiInputPick,
        emojiRichText: emojiRichText,
        emojiPendingMarkers: emojiPendingMarkers,
        emojiPendingCount: emojiPendingCount,
        emojiPendingClear: emojiPendingClear,
        ccConfirm: ccConfirm,
        loadEmojiIndex: loadEmojiIndex,
        reactionsHtml: reactionsHtml,
        forwardHeadHtml: forwardHeadHtml,
        multiEnter: multiEnter,
        multiExit: multiExit,
        multiToggle: multiToggle,
        multiApply: multiApply,
        multiIsOn: function () { return _multi.on; },
        localDeleteRecord: localDeleteRecord,
        localDeleteHit: localDeleteHit,
        localDeleteBind: localDeleteBind,
        localDeleteReady: localDeleteReady,
        localDeleteWhenReady: localDeleteWhenReady,
        localDeleteSubscribe: localDeleteSubscribe,
        localDeleteFlush: localDeleteFlush,
        _fixLocalRefs: _fixLocalRefs,
        _fixDupIds: _fixDupIds,
        blockXmlOf: blockXmlOf,
        blockVarsOf: blockVarsOf,
        blockPreviewOpen: blockPreviewOpen,
        blockPreviewClose: blockPreviewClose,
        notifLink: notifLink
    };
})();

// ============================================================================
// 论坛 SPA（2026-10-17）：面板一级「论坛」标签共用
// content.js 主面板（社区/官网侧）与 kitten4-collab.js K4 面板都调 window.__ccMountForum(box)
// 数据：官网 /api/forum/posts（sort=all / featured / hot_today），点卡片直达官网帖子页
// ============================================================================
(function () {
    'use strict';
    if (window.__ccMountForum) return;
    var SITE = (window.CCShared && window.CCShared.SITE) || CC_SERVER + '';
    function E(s) { return window.CCShared ? window.CCShared.escHtml(s) : String(s == null ? '' : s); }

    var SUBTABS = [
        { k: 'all', t: '全部' },
        { k: 'featured', t: '精选贴' },
        { k: 'hot_today', t: '今日热帖' }
    ];

    function ago(ts) {
        try {
            var s = Math.max(0, Math.floor((Date.now() - ts) / 1000));
            if (s < 60) return '刚刚';
            if (s < 3600) return Math.floor(s / 60) + ' 分钟前';
            if (s < 86400) return Math.floor(s / 3600) + ' 小时前';
            if (s < 86400 * 30) return Math.floor(s / 86400) + ' 天前';
            return new Date(ts).toLocaleDateString('zh-CN');
        } catch (e) { return ''; }
    }

    function paintSubtabs(box) {
        var cur = box.getAttribute('data-fm-sort') || 'all';
        box.querySelectorAll('.cc-fm-subtab').forEach(function (el) {
            var on = el.getAttribute('data-sort') === cur;
            el.classList.toggle('cc-fm-subtab-active', on);
            el.style.borderBottomColor = on ? 'var(--theme-accent)' : 'transparent';
            el.style.color = on ? 'var(--theme-accent)' : '#888';
            el.style.fontWeight = on ? '500' : '400';
        });
    }

    function absUrl(u) {
        var s = String(u || '');
        if (!s) return '';
        if (s.charAt(0) === '/') return SITE + s;   // 论坛图床等本站相对路径 → 官网绝对地址（面板跑在别的域名下）
        return s;
    }

    function cardHtml(p, sort) {
        var tags = '';
        if (p.pinned) tags += '<span style="font-size:9.6px;padding:1px 5px;border-radius:6px;background:rgba(45,212,191,0.15);color:#0d9488;flex-shrink:0;font-weight:600;">置顶</span>';
        if (p.featured) tags += '<span style="font-size:9.6px;padding:1px 5px;border-radius:6px;background:rgba(245,158,11,0.15);color:#b45309;flex-shrink:0;font-weight:600;">精选</span>';
        var cover = p.cover
            ? '<img src="' + E(absUrl(p.cover)) + '" style="width:64px;height:48px;object-fit:cover;border-radius:7px;flex-shrink:0;display:block;background:#f0f2f5;" loading="lazy" data-cc-imgfb="hide">'
            : '';
        var stat = '';
        if (String(sort) === 'hot_today') stat = '今日 ' + (p.todayLikes || 0) + ' 赞 · ';
        var avatar = p.authorAvatar
            ? '<img src="' + E(absUrl(p.authorAvatar)) + '" style="width:16px;height:16px;border-radius:50%;object-fit:cover;flex-shrink:0;display:block;" loading="lazy" data-cc-imgfb="hide">'
            : '<span style="width:16px;height:16px;border-radius:50%;background:rgba(45,212,191,0.2);color:#0d9488;font-size:9px;line-height:16px;text-align:center;flex-shrink:0;display:inline-block;">' + E((p.authorName || '?').charAt(0)) + '</span>';
        return '<div class="cm-recruit-mini-card cc-fm-card" data-pid="' + E(p.id) + '" style="margin-bottom:8px;">' +
            '<div style="display:flex;gap:8px;">' +
            '<div style="flex:1;min-width:0;">' +
            '<div style="display:flex;align-items:center;gap:4px;margin-bottom:3px;">' +
            '<div class="cc-fm-title" style="flex:1;min-width:0;font-weight:600;font-size:12.8px;color:#1b2430;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' + E(p.title || '(无标题)') + '</div>' + tags +
            '</div>' +
            '<div class="cc-fm-excerpt" style="color:#5b6472;font-size:10.4px;line-height:1.35;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;margin-bottom:5px;">' + E(p.excerpt || '') + '</div>' +
            '<div class="cc-fm-meta" style="display:flex;align-items:center;gap:5px;color:#5b6472;font-size:10.4px;">' + avatar +
            '<span style="max-width:72px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' + E(p.authorName || '匿名') + '</span>' +
            (p.sectionName ? '<span style="font-size:9px;padding:1px 5px;border-radius:6px;background:rgba(45,212,191,0.1);color:#0d9488;flex-shrink:0;">' + E(p.sectionName) + '</span>' : '') +
            '<span style="flex:1;"></span>' +
            '<span style="flex-shrink:0;color:#8a93a3;">' + stat + (p.likeCount || 0) + ' 赞 · ' + (p.commentCount || 0) + ' 评 · ' + ago(p.createdAt) + '</span>' +
            '</div></div>' + cover +
            '</div></div>';
    }
    function box_sort(box) { return box.getAttribute('data-fm-sort') || 'all'; }

    function load(box) {
        var body = box.querySelector('.cc-forum-body');
        if (!body) return;
        var sort = box_sort(box);
        body.innerHTML = '<div style="text-align:center;color:#999;padding:20px;font-size:12px;">加载中...</div>';
        fetch(SITE + '/api/forum/posts?sort=' + encodeURIComponent(sort) + '&size=30', { method: 'GET', cache: 'no-store' })
            .then(function (r) { return r.json(); })
            .then(function (data) {
                if (!body.isConnected) return;
                if (!data || !data.success) { body.innerHTML = '<div style="text-align:center;color:#999;padding:20px;font-size:12px;">' + E((data && data.msg) || '加载失败，请稍后重试') + '</div>'; return; }
                var posts = data.posts || [];
                if (!posts.length) {
                    var empty = sort === 'featured' ? '还没有精选贴，去官网看看帖子吧' : (sort === 'hot_today' ? '今天还没有热帖，去官网给好帖点个赞' : '还没有帖子，来官网发第一帖');
                    body.innerHTML = '<div style="text-align:center;color:#999;padding:24px 12px;font-size:12px;line-height:1.6;">' + empty + '</div>';
                    return;
                }
                body.innerHTML = posts.map(function (p) { return cardHtml(p, sort); }).join('');
                body.querySelectorAll('.cc-fm-card').forEach(function (card) {
                    card.onclick = function () {
                        window.open(SITE + '/forum/p/' + encodeURIComponent(card.getAttribute('data-pid')), '_blank');
                    };
                });
            })
            .catch(function () {
                if (body.isConnected) body.innerHTML = '<div style="text-align:center;color:#999;padding:20px;font-size:12px;">加载失败，请检查网络后重试</div>';
            });
    }

    window.__ccMountForum = function (box) {
        if (!box) return;
        if (!box.getAttribute('data-fm-init')) {
            box.setAttribute('data-fm-init', '1');
            box.setAttribute('data-fm-sort', 'all');
            box.innerHTML =
                '<div class="cm-glass-bar cc-fm-subtabs" style="display:flex;border-bottom:1px solid #e8eaed;flex-shrink:0;">' +
                SUBTABS.map(function (t) {
                    return '<span class="cc-fm-subtab" data-sort="' + t.k + '" style="flex:1;padding:5px 4px;text-align:center;font-size:11.52px;cursor:pointer;border-bottom:2px solid transparent;color:#888;">' + t.t + '</span>';
                }).join('') +
                '</div>' +
                '<div class="cc-forum-body" style="flex:1;overflow-y:auto;overflow-x:hidden;padding:10px;box-sizing:border-box;"></div>';
            box.querySelector('.cc-fm-subtabs').addEventListener('click', function (ev) {
                var t = ev.target && ev.target.closest ? ev.target.closest('.cc-fm-subtab') : null;
                if (!t || !box.contains(t)) return;
                box.setAttribute('data-fm-sort', t.getAttribute('data-sort') || 'all');
                paintSubtabs(box);
                load(box);
            });
        }
        paintSubtabs(box);
        load(box);
    };
})();


/* ===== 低端设备 / 弱 GPU 降级（2026-12-31）=====
   性能反馈：整窗/每气泡/覆盖层大量 backdrop-filter 在弱 GPU、软件渲染、低内存设备上掉帧，
   验证码滑块 mousemove 被合并 → 不跟手甚至判定失败。
   检测到低配 / 软件渲染 / 系统「减少透明度」时给 <html> 加 cc-lowfx，关掉我们注入的所有玻璃模糊，
   并把少数靠模糊保可读性的表面调实。
   手动验证：页面控制台 localStorage.setItem('cc_lowfx','1') 后刷新强制开启；
             localStorage.setItem('cc_lowfx','0') 强制关闭；removeItem 恢复自动判断。 */
(function () {
    try {
        if (typeof window === 'undefined' || typeof document === 'undefined') return;
        var d = document.documentElement;
        if (!d || window.__ccLowFxInit || d.classList.contains('cc-lowfx')) { window.__ccLowFxInit = true; return; }
        window.__ccLowFxInit = true;
        var forced = null;
        try {
            var m = /[?&]lowfx=([01])(?:&|$)/.exec(location.search || '');
            if (m) { forced = m[1] === '1'; try { localStorage.setItem('cc_lowfx', forced ? '1' : '0'); } catch (e1) {} }
        } catch (e2) {}
        if (forced === null) {
            try {
                var sv = localStorage.getItem('cc_lowfx');
                if (sv === '1') forced = true;
                else if (sv === '0') forced = false;
            } catch (e3) {}
        }
        var low = forced;
        if (low === null) {
            low = false;
            try { low = window.matchMedia('(prefers-reduced-transparency: reduce)').matches; } catch (e4) {}
            if (!low) {
                try {
                    var cores = navigator.hardwareConcurrency || 0;
                    var mem = navigator.deviceMemory || 0;
                    var ua = navigator.userAgent || '';
                    var mobile = /Android|HarmonyOS|OpenHarmony|iPhone|iPad|iPod|Mobile/i.test(ua);
                    var gpu = '';
                    try {
                        var cv = document.createElement('canvas');
                        var gl = cv.getContext('webgl') || cv.getContext('experimental-webgl');
                        if (gl) {
                            var ext = gl.getExtension('WEBGL_debug_renderer_info');
                            gpu = String((ext && gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) || '');
                        } else gpu = 'no-webgl';
                    } catch (e5) {}
                    var softGpu = /swiftshader|llvmpipe|softpipe|software|basic render|microsoft basic|mesa offscreen/i.test(gpu);
                    low = softGpu
                        || (cores > 0 && cores <= 2)
                        || (mem > 0 && mem <= 2)
                        || (mobile && ((cores > 0 && cores <= 4) || (mem > 0 && mem <= 4)));
                } catch (e6) {}
            }
        }
        window.__ccLowFx = !!low;
        if (!low) return;
        d.classList.add('cc-lowfx');
        if (document.getElementById('cc-lowfx-css')) return;
        var st = document.createElement('style');
        st.id = 'cc-lowfx-css';
        st.textContent =
            'html.cc-lowfx #cm-chat-window,html.cc-lowfx #cm-chat-window *,html.cc-lowfx .cm-iosn,html.cc-lowfx .cm-iosn *,html.cc-lowfx .cm-bubble,html.cc-lowfx #cm-notif-panel,html.cc-lowfx #cm-notif-panel *,html.cc-lowfx #cc2fa,html.cc-lowfx #cc-onboard-gate,html.cc-lowfx #cc-conflict-gate,html.cc-lowfx .cc131-mask,html.cc-lowfx #k4-collab-list{-webkit-backdrop-filter:none!important;backdrop-filter:none!important;}' +
            'html.cc-lowfx #cm-chat-window:not([data-custom-bg="1"]){background:rgba(255,255,255,.97)!important;}' +
            'html.cc-lowfx #cm-chat-window[data-custom-bg="1"] .cm-msg:not(.cm-msg-mine) .cm-msg-bubble{background:rgba(255,255,255,.93)!important;}' +
            'html.cc-lowfx #cm-chat-window[data-custom-bg="1"]:not([data-bg-tone="light"]) #cm-chat-input{background:rgba(24,28,34,.84)!important;}' +
            'html.cc-lowfx #cm-chat-window[data-custom-bg="1"][data-bg-tone="light"] #cm-chat-input{background:rgba(255,255,255,.94)!important;}' +
            'html.cc-lowfx #cm-bulk-drawer{background:rgba(255,255,255,.94)!important;}' +
            'html.cc-lowfx .cm-iosn{background:#17181c!important;}' +
            'html.cc-lowfx .cm-bubble{background:rgba(0,0,0,.84)!important;}' +
            'html.cc-lowfx .cm-glass-card,html.cc-lowfx .cm-glass-sheet{background:rgba(255,255,255,.95)!important;}' +
            'html.cc-lowfx .cm-recruit-mini-card{background:rgba(255,255,255,.92)!important;}' +
            'html.cc-lowfx #cc2fa,html.cc-lowfx #cc-onboard-gate{background:rgba(248,249,251,.97)!important;}' +
            'html.cc-lowfx #cc-conflict-gate{background:rgba(12,14,16,.95)!important;}';
        (document.head || d).appendChild(st);
    } catch (e) {}
})();
