// ============================================================================
// CodeChat · 我的积木（云积木库 + 积木分享码）客户端共享模块
// ----------------------------------------------------------------------------
// 三处共用：① K4 面板的「积木」栏 ② 社区面板的「积木」栏 ③ 扩展弹窗的「积木」栏
//           ④ 各发消息框旁的 </> 选发按钮 ⑤ 消息中心通知（打开面板并切到「积木分享码」）
// 说明：曾经有一个独立页面 myblocks.html，已废弃删除（用户要求全部搬进插件面板），
//       取而代之：本文件 mountPanel() 在面板里内建「我的积木 / 积木分享码」两个子页。
//
// 依赖 window.CCShared（collab-shared.js，必须在之前加载）：积木渲染 / 全屏预览 / 转义。
// 接口一律带 credentials:'include' —— 服务端只认签名会话票据（编程猫 cookie 换来的
// codechat_token，HttpOnly），扩展页有 64mowan.top 的 host 权限，能带上。
// ============================================================================
(function () {
    'use strict';
    if (window.CCMyB) return;

    var API_BASE = CC_SERVER + '';
    var QUOTA = 5 * 1024 * 1024;
    var LOADING = 0;

    // ---------- 小工具 ----------
    function esc(s) {
        if (window.CCShared && window.CCShared.escHtml) return window.CCShared.escHtml(s);
        return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }
    function fmtBytes(n) {
        n = Number(n) || 0;
        if (n < 1024) return n + ' B';
        if (n < 1024 * 1024) return (n / 1024).toFixed(n < 10240 ? 1 : 0) + ' KB';
        return (n / 1024 / 1024).toFixed(2) + ' MB';
    }
    function fmtRemain(ms) {
        if (ms <= 0) return '已过期';
        var d = Math.floor(ms / 86400000), h = Math.floor((ms % 86400000) / 3600000), m = Math.floor((ms % 3600000) / 60000);
        if (d > 0) return d + ' 天 ' + h + ' 小时';
        if (h > 0) return h + ' 小时 ' + m + ' 分';
        return m + ' 分';
    }
    function el(tag, cls, html) {
        var e = document.createElement(tag);
        if (cls) e.className = cls;
        if (html != null) e.innerHTML = html;
        return e;
    }
    // ★ 2026-09-25（用户要求）：**不再自己造 toast**。插件已有的气泡就是 .cm-bubble
    //   （content.js 的 showBubble/showToast、kitten4-collab.js 的 showToast、都是它），
    //   这里一律复用；只有拿不到才降级自己拼一个同款 .cm-bubble。
    function toast(msg, isErr) {
        var text = String(msg == null ? '' : msg);
        try {
            var k = window.__ccK4;
            if (k && typeof k.showToast === 'function') { k.showToast(esc(text)); return; }
        } catch (e) { }
        try {
            if (typeof window.showToast === 'function') { window.showToast(text); return; }
        } catch (e) { }
        try {
            var b = document.getElementById('myb-bubble');
            if (b) b.remove();
            b = document.createElement('div');
            b.id = 'myb-bubble';
            b.className = 'cm-bubble';
            b.textContent = text;
            (document.body || document.documentElement).appendChild(b);
            setTimeout(function () { try { if (b.parentNode) b.parentNode.removeChild(b); } catch (e) { } }, 3000);
        } catch (e) { }
    }

    var ICON = {
        code: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="16 18 22 12 16 6"></polyline><polyline points="8 6 2 12 8 18"></polyline></svg>',
        insert: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14M5 12h14"></path></svg>',
        share: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="5" r="3"></circle><circle cx="6" cy="12" r="3"></circle><circle cx="18" cy="19" r="3"></circle><line x1="8.6" y1="10.6" x2="15.4" y2="6.4"></line><line x1="8.6" y1="13.4" x2="15.4" y2="17.6"></line></svg>',
        pen: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"></path><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z"></path></svg>',
        trash: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg>',
        copy: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>',
        refresh: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 4 23 10 17 10"></polyline><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"></path></svg>',
        open: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"></path><polyline points="15 3 21 3 21 9"></polyline><line x1="10" y1="14" x2="21" y2="3"></line></svg>'
    };

    // ---------- 接口 ----------
    function api(path, body) {
        return fetch(API_BASE + path, {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body || {})
        }).then(function (r) {
            return r.json().catch(function () { return null; }).then(function (j) {
                j = j || {};
                j.__status = r.status;
                return j;
            });
        }).catch(function (e) {
            return { success: false, __status: 0, msg: '网络错误：' + (e && e.message ? e.message : '请求失败') };
        });
    }
    function apiOrThrow(path, body) {
        return api(path, body).then(function (j) {
            if (!j.success) {
                var err = new Error(j.msg || '操作失败');
                err.code = j.code || (j.__status === 401 ? 'NOAUTH' : '');
                err.status = j.__status;
                err.data = j;
                throw err;
            }
            return j;
        });
    }
    function friendly(err) {
        if (!err) return '操作失败';
        if (err.code === 'NOAUTH' || err.status === 401) return '请先在编程猫页面登录（扩展需要登录态）';
        if (err.code === 'QUOTA') return err.message || '云积木容量不足';
        return err.message || '操作失败';
    }

    var MyB = {
        API_BASE: API_BASE,
        QUOTA: QUOTA,
        esc: esc,
        fmtBytes: fmtBytes,
        fmtRemain: fmtRemain,
        toast: toast,
        ICON: ICON,
        api: api,
        friendly: friendly,

        list: function () { return apiOrThrow('/api/myb/list'); },
        save: function (body) { return apiOrThrow('/api/myb/save', body); },
        rename: function (id, name) { return apiOrThrow('/api/myb/rename', { id: id, name: name }); },
        remove: function (id) { return apiOrThrow('/api/myb/delete', { id: id }); },
        shareCreate: function (id, maxUses, ttlHours) { return apiOrThrow('/api/myb/share/create', { id: id, maxUses: maxUses, ttlHours: ttlHours }); },
        shareMine: function () { return apiOrThrow('/api/myb/share/mine'); },
        shareRevoke: function (code) { return apiOrThrow('/api/myb/share/revoke', { code: code }); },
        claim: function (code) { return apiOrThrow('/api/myb/share/claim', { code: code }); }
    };

    // ---------- 来源行 ----------
    function sourceHtml(src) {
        src = src || {};
        if (src.kind !== 'other') {
            var pn = esc(src.projectName || '本作品');
            // 没封面就不画占位方框（空方框看着像“图挂了”），只显示作品名
            var th = src.projectThumb
                ? '<img class="myb-src-img" src="' + esc(src.projectThumb) + '" referrerpolicy="no-referrer" alt="">'
                : '';
            return '<div class="myb-src" title="来源：我的作品">' + th + '<span class="myb-src-txt">' + pn + '</span></div>';
        }
        var av = src.avatar
            ? '<img class="myb-src-img myb-src-avatar" src="' + esc(src.avatar) + '" referrerpolicy="no-referrer" alt="">'
            : '';
        return '<div class="myb-src" title="来源：他人的积木">' + av + '<span class="myb-src-txt">' + esc(src.nickname || '未知用户') + '</span></div>';
    }

    // ---------- 卡片 ----------
    // opts = { canInsert, onInsert, onShare, onRename, onDelete, onOpen }
    function cardHtml(item, opts) {
        opts = opts || {};
        // ★ 2026-09-30 晚（用户反馈）：noPreview 宿主（扩展弹窗）连缩略图都不渲染——
        //   积木渲染图很宽，会把弹窗整个撑大出横向滚动。弹窗卡片只留文字信息，紧凑不溢出。
        var thumb = '';
        if (!opts.noPreview) {
            try {
                thumb = (window.CCShared && window.CCShared.blockBubbleHtml) ? window.CCShared.blockBubbleHtml(item.block, { allowInsert: false }) : '';
            } catch (e) { thumb = ''; }
            if (!thumb) thumb = '<div class="myb-thumb-empty">无法预览</div>';
        }
        var shared = item.shareCode ? '<span class="myb-badge" title="已有分享码 ' + esc(item.shareCode) + '">分享码</span>' : '';
        var actions = '';
        // ★ 2026-09-25：选块弹窗里的卡片只要“选”，不要操作按钮（否则点删除/编辑/分享码会被当成“选它并发出去”）
        if (!opts.compact) {
            var insBtn = opts.canInsert ? ('<button type="button" class="myb-btn myb-btn-primary" data-act="insert" title="把这段积木插入当前代码页">' + ICON.insert + '<span>放入积木</span></button>') : '';
            actions = '<div class="myb-actions">' + insBtn +
                '<button type="button" class="myb-btn" data-act="share" title="创建 / 查看分享码">' + ICON.share + '<span>分享码</span></button>' +
                '<button type="button" class="myb-btn myb-btn-icon" data-act="rename" title="重命名">' + ICON.pen + '</button>' +
                '<button type="button" class="myb-btn myb-btn-icon myb-btn-danger" data-act="delete" title="删除">' + ICON.trash + '</button>' +
                '</div>';
        }
        // ★ 2026-09-30（用户要求）：noPreview=true 的宿主（扩展弹窗）不给「点击查看完整积木」——
        //   不渲染放大镜角标、不写可点击 title，点击处理也不会打开全屏预览
        var thumbTitle = opts.noPreview ? '' : ' title="点击查看完整积木"';
        var zoomIcon = opts.noPreview ? '' : '<div class="myb-thumb-zoom">' + ICON.open + '</div>';
        var thumbWrap = opts.noPreview ? '' : ('<div class="myb-thumb"' + thumbTitle + '>' + thumb + zoomIcon + '</div>');
        return '<div class="myb-card" data-id="' + esc(item.id) + '">' +
            thumbWrap +
            '<div class="myb-card-body">' +
            '<div class="myb-card-top"><div class="myb-name" title="' + esc(item.name) + '">' + esc(item.name) + '</div>' + shared + '</div>' +
            sourceHtml(item.source) +
            '<div class="myb-card-sub">' + fmtBytes(item.bytes) + ' · ' + new Date(item.createdAt || Date.now()).toLocaleDateString('zh-CN') + '</div>' +
            actions +
            '</div></div>';
    }

    // ---------- B 方案：预览是派生数据，按需拉 + 解压 ----------
    function _b64ToBytes(b64) {
        var bin = atob(String(b64 || ''));
        var len = bin.length, out = new Uint8Array(len);
        for (var i = 0; i < len; i++) out[i] = bin.charCodeAt(i);
        return out;
    }
    function _gunzipText(b64) {
        try {
            if (typeof DecompressionStream === 'undefined') return Promise.resolve('');
            var ds = new DecompressionStream('gzip');
            var w = ds.writable.getWriter();
            w.write(_b64ToBytes(b64)); w.close();
            return new Response(ds.readable).text();
        } catch (e) { return Promise.resolve(''); }
    }
    function _blockFromPv(mini) {
        var o = null;
        try { o = JSON.parse(mini); } catch (e) { return null; }
        if (!o || !o.h) return null;
        return { html: String(o.h), css: String(o.c || ''), w: Number(o.w) || 0, h: Number(o.hh) || 0 };
    }
    // 把一串条目的预览补齐（老数据自带 block → 跳过）
    function loadPreviews(items) {
        var need = [], seen = {};
        (items || []).forEach(function (it) {
            if (!it || (it.block && it.block.html)) return;
            if (it.pv && !seen[it.pv]) { seen[it.pv] = 1; need.push(it.pv); }
        });
        if (!need.length) return Promise.resolve(0);
        return MyB.api('/api/myb/preview', { hashes: need }).then(function (j) {
            var pv = (j && j.pv) || {};
            var hs = Object.keys(pv);
            return Promise.all(hs.map(function (h) {
                return _gunzipText(pv[h]).then(function (mini) {
                    var blk = _blockFromPv(mini);
                    if (!blk) return;
                    (items || []).forEach(function (it) {
                        if (it && it.pv === h && !(it.block && it.block.html)) it.block = blk;
                    });
                });
            })).then(function () { return hs.length; });
        }).catch(function () { return 0; });
    }

    // ---------- 全屏浏览（复用消息里的那一套） ----------
    function openViewer(item) {
        if (!window.CCShared || !window.CCShared.blockBubbleHtml) return;
        function doOpen(it) {
            try {
                var tmp = el('div');
                tmp.innerHTML = (window.CCShared.blockBubbleHtml(it.block, { allowInsert: false }) || '');
                var inner = tmp.querySelector('.cm-block-inner');
                var host = tmp.querySelector('.cm-block-wrap');
                var w = host ? Number(host.getAttribute('data-w')) || 0 : 0;
                var h = host ? Number(host.getAttribute('data-h')) || 0 : 0;
                if (!inner) { toast('这段积木没有可预览的数据', true); return; }
                window.CCShared.blockPreviewOpen(inner.cloneNode(true), w, h, null);
            } catch (e) { toast('预览失败', true); }
        }
        if (item && item.block && item.block.html) return doOpen(item);
        if (item && item.pv) {
            MyB.api('/api/myb/preview', { hashes: [item.pv] }).then(function (j) {
                var z = j && j.pv && j.pv[item.pv];
                if (!z) { toast('预览加载失败', true); return; }
                return _gunzipText(z).then(function (mini) {
                    var b = _blockFromPv(mini);
                    if (!b) { toast('预览加载失败', true); return; }
                    item.block = b; doOpen(item);
                });
            }).catch(function () { toast('预览加载失败', true); });
            return;
        }
        toast('这段积木没有可预览的数据', true);
    }

    // ---------- 列表渲染 + 交互（页面 / 面板共用） ----------
    // root: 容器；opts = { mode:'page'|'panel', canInsert, onInsert(item), onPick(item) }
    function mount(root, opts) {
        opts = opts || {};
        root.classList.add('myb-root');
        root.innerHTML =
            '<div class="myb-quota" id="myb-quota">' +
            '<div class="myb-quota-head"><span class="myb-quota-label">云积木容量</span>' +
            '<span class="myb-quota-num" id="myb-quota-num">—</span>' +
            '<button type="button" class="myb-btn myb-btn-icon myb-quota-refresh" id="myb-refresh" title="刷新">' + ICON.refresh + '</button></div>' +
            '<div class="myb-bar"><div class="myb-bar-fill" id="myb-bar-fill"></div></div>' +
            '<div class="myb-quota-foot">上限 5 MB · 单段过大时建议拆分</div>' +
            '</div>' +
            '<div class="myb-list" id="myb-list"><div class="myb-loading">加载中…</div></div>';

        var listEl = root.querySelector('#myb-list');
        var state = { items: [] };

        function paintQuota(used) {
            used = Number(used) || 0;
            var pct = Math.min(100, Math.round(used / QUOTA * 1000) / 10);
            root.querySelector('#myb-quota-num').textContent = fmtBytes(used) + ' / 5 MB（' + pct + '%）';
            var f = root.querySelector('#myb-bar-fill');
            f.style.width = pct + '%';
            f.classList.toggle('myb-bar-warn', pct >= 80);
            f.classList.toggle('myb-bar-full', pct >= 100);
        }

        function render(items, used) {
            state.items = items || [];
            paintQuota(used);
            if (!state.items.length) {
                listEl.innerHTML = '<div class="myb-empty">' + ICON.code + '<div class="myb-empty-t">还没有积木段</div>' +
                    '<div class="myb-empty-s">在 K4 里把积木拖到聊天按钮，选「我的积木」就能存进来</div></div>';
                return;
            }
            listEl.innerHTML = state.items.map(function (it) { return cardHtml(it, opts); }).join('');
        }

        function reload() {
            listEl.innerHTML = '<div class="myb-loading">加载中…</div>';
            MyB.list().then(function (j) {
                return loadPreviews(j.items).then(function () { render(j.items, j.usedBytes); });
            }).catch(function (e) { listEl.innerHTML = '<div class="myb-empty"><div class="myb-empty-t">' + esc(friendly(e)) + '</div><div class="myb-empty-s">点右上角刷新重试</div></div>'; });
        }

        root.querySelector('#myb-refresh').addEventListener('click', reload);

        listEl.addEventListener('click', function (e) {
            var t = e.target;
            var card = t.closest ? t.closest('.myb-card') : null;
            if (!card) return;
            var id = card.getAttribute('data-id');
            var item = state.items.filter(function (x) { return x.id === id; })[0];
            if (!item) return;
            var actEl = t.closest ? t.closest('[data-act]') : null;
            var act = actEl ? actEl.getAttribute('data-act') : '';
            if (!act) {
                // 点卡片其它位置 = 选它（用在 </> 选发场景）；面板/页面里则打开预览
                // ★ 2026-09-30：noPreview 宿主（扩展弹窗）点击卡片不做任何事（用户要求砍掉预览）
                if (opts.onPick) { opts.onPick(item); return; }
                if (opts.noPreview) return;
                openViewer(item); return;
            }
            if (act === 'insert') {
                e.stopPropagation();
                if (opts.onInsert) opts.onInsert(item);
                return;
            }
            if (act === 'share') { e.stopPropagation(); if (opts.onShare) opts.onShare(item, reload); return; }
            if (act === 'rename') { e.stopPropagation(); askRename(item, reload); return; }
            if (act === 'delete') { e.stopPropagation(); askDelete(item, reload); return; }
        });
        if (!opts.onPick && !opts.noPreview) {
            listEl.addEventListener('click', function (e) {
                var t = e.target;
                var card = t.closest ? t.closest('.myb-card') : null;
                if (!card || (t.closest && t.closest('[data-act]'))) return;
                var id = card.getAttribute('data-id');
                var item = state.items.filter(function (x) { return x.id === id; })[0];
                if (item) openViewer(item);
            });
        }

        reload();
        return { reload: reload, getItems: function () { return state.items; } };
    }

    // ---------- 弹窗（命名 / 分享码） ----------
    function modal(title, bodyHtml, footHtml) {
        var ov = el('div', 'myb-ov');
        ov.innerHTML = '<div class="myb-modal"><div class="myb-modal-hd">' + esc(title) + '<span class="myb-modal-x">&times;</span></div>' +
            '<div class="myb-modal-bd">' + bodyHtml + '</div>' +
            '<div class="myb-modal-ft">' + (footHtml || '') + '</div></div>';
        (document.body || document.documentElement).appendChild(ov);
        function close() { try { ov.remove(); } catch (e) {} }
        ov.addEventListener('click', function (e) {
            if (e.target === ov || (e.target.closest && e.target.closest('.myb-modal-x'))) close();
        });
        return { el: ov, close: close, $: function (s) { return ov.querySelector(s); } };
    }

    function askRename(item, done) {
        var m = modal('重命名积木段',
            '<input class="myb-input" id="myb-rn" maxlength="40" placeholder="给这段积木起个名字" value="' + esc(item.name) + '">',
            '<button type="button" class="myb-btn" data-x="cancel">取消</button><button type="button" class="myb-btn myb-btn-primary" data-x="ok">保存</button>');
        var inp = m.$('#myb-rn');
        setTimeout(function () { try { inp.focus(); inp.select(); } catch (e) {} }, 30);
        m.el.addEventListener('click', function (e) {
            var b = e.target.closest ? e.target.closest('[data-x]') : null;
            if (!b) return;
            var x = b.getAttribute('data-x');
            if (x === 'cancel') return m.close();
            if (x === 'ok') {
                MyB.rename(item.id, inp.value).then(function () { m.close(); toast('已重命名'); done && done(); })
                    .catch(function (er) { toast(friendly(er), true); });
            }
        });
    }

    function askDelete(item, done) {
        var m = modal('删除积木段',
            '<div class="myb-warn">确定删除《' + esc(item.name) + '》？删除后它名下的分享码也会一起作废，不能恢复。</div>',
            '<button type="button" class="myb-btn" data-x="cancel">取消</button><button type="button" class="myb-btn myb-btn-danger" data-x="ok">删除</button>');
        m.el.addEventListener('click', function (e) {
            var b = e.target.closest ? e.target.closest('[data-x]') : null;
            if (!b) return;
            var x = b.getAttribute('data-x');
            if (x === 'cancel') return m.close();
            if (x === 'ok') {
                MyB.remove(item.id).then(function () { m.close(); toast('已删除'); done && done(); })
                    .catch(function (er) { toast(friendly(er), true); });
            }
        });
    }

    // 分享码：创建 / 查看
    function askShare(item, done) {
        var dayOpts = [1, 3, 7, 15, 30].map(function (d) { return '<option value="' + (d * 24) + '">' + d + ' 天</option>'; }).join('');
        var useOpts = [1, 3, 5, 10, 20, 50].map(function (n) { return '<option value="' + n + '"' + (n === 1 ? ' selected' : '') + '>' + n + ' 人</option>'; }).join('');
        var m = modal('积木分享码',
            '<div class="myb-hint">别人用这枚分享码就能把《' + esc(item.name) + '》复制进他自己的「我的积木」。</div>' +
            '<label class="myb-fld"><span>可用人数</span><select class="myb-input" id="myb-sh-uses">' + useOpts + '</select></label>' +
            '<label class="myb-fld"><span>有效期</span><select class="myb-input" id="myb-sh-ttl">' + dayOpts + '</select></label>' +
            '<div class="myb-share-out" id="myb-sh-out" style="display:none"></div>',
            '<button type="button" class="myb-btn" data-x="cancel">关闭</button><button type="button" class="myb-btn myb-btn-primary" data-x="ok">生成分享码</button>');
        m.el.addEventListener('click', function (e) {
            var b = e.target.closest ? e.target.closest('[data-x]') : null;
            if (!b) return;
            var x = b.getAttribute('data-x');
            if (x === 'cancel') return m.close();
            if (x === 'ok') {
                var uses = parseInt(m.$('#myb-sh-uses').value, 10);
                var ttl = parseInt(m.$('#myb-sh-ttl').value, 10);
                MyB.shareCreate(item.id, uses, ttl).then(function (j) {
                    var out = m.$('#myb-sh-out');
                    out.style.display = '';
                    out.innerHTML = '<div class="myb-share-code" id="myb-sh-code">' + esc(j.code) + '</div>' +
                        '<button type="button" class="myb-btn" id="myb-sh-copy">' + ICON.copy + '<span>复制分享码</span></button>' +
                        (j.reused ? '<div class="myb-hint">这段积木已有一枚有效分享码，直接给你复用了。</div>' : '');
                    out.querySelector('#myb-sh-copy').addEventListener('click', function () {
                        try {
                            navigator.clipboard.writeText(j.code).then(function () { toast('分享码已复制'); }, function () { toast('复制失败，请手动选中', true); });
                        } catch (e) { toast('复制失败，请手动选中', true); }
                    });
                    toast('分享码已生成');
                    done && done();
                }).catch(function (er) { toast(friendly(er), true); });
            }
        });
    }

    // ---------- 分享码 SPA（二级菜单） ----------
    function mountShare(root, opts) {
        opts = opts || {};
        root.classList.add('myb-root');
        root.innerHTML =
            '<div class="myb-sec"><div class="myb-sec-t">输入分享码，获取对方的积木</div>' +
            '<div class="myb-row"><input class="myb-input myb-input-code" id="myb-claim-in" maxlength="12" placeholder="输入 8 位分享码，例如 A2C4E6G8" autocomplete="off">' +
            '<button type="button" class="myb-btn myb-btn-primary" id="myb-claim-btn">获取积木</button></div>' +
            '<div class="myb-hint">领取后会复制一份到你的「我的积木」（占你自己的容量）。</div></div>' +
            '<div class="myb-sec"><div class="myb-sec-t">我发出的分享码</div><div id="myb-share-list"><div class="myb-loading">加载中…</div></div></div>';

        var inp = root.querySelector('#myb-claim-in');
        var listEl = root.querySelector('#myb-share-list');

        function load() {
            listEl.innerHTML = '<div class="myb-loading">加载中…</div>';
            MyB.shareMine().then(function (j) {
                var cs = j.codes || [];
                if (!cs.length) { listEl.innerHTML = '<div class="myb-empty-s" style="padding:14px 0">还没有发出过分享码</div>'; return; }
                var now = Date.now();
                listEl.innerHTML = cs.map(function (c) {
                    var st, cls;
                    if (c.revoked) { st = '已停用'; cls = 'off'; }
                    else if (c.expired) { st = '已过期'; cls = 'off'; }
                    else if (c.exhausted) { st = '已用尽'; cls = 'off'; }
                    else { st = '生效中'; cls = 'on'; }
                    return '<div class="myb-share-row" data-code="' + esc(c.code) + '">' +
                        '<div class="myb-share-l"><span class="myb-share-c">' + esc(c.code) + '</span>' +
                        '<span class="myb-share-n">' + esc(c.name) + '</span></div>' +
                        '<div class="myb-share-r"><span class="myb-tag myb-tag-' + cls + '">' + st + '</span>' +
                        '<span class="myb-share-meta">' + c.usedCount + '/' + c.maxUses + ' 人 · ' + (c.expired ? '已过期' : '剩 ' + fmtRemain(c.expiresAt - now)) + '</span>' +
                        (st === '生效中' ? '<button type="button" class="myb-btn myb-btn-icon myb-btn-danger" data-act="revoke" title="停用">' + ICON.trash + '</button>' : '') +
                        '</div></div>';
                }).join('');
            }).catch(function (e) { listEl.innerHTML = '<div class="myb-empty-s" style="padding:14px 0">' + esc(friendly(e)) + '</div>'; });
        }

        root.querySelector('#myb-claim-btn').addEventListener('click', function () {
            var code = String(inp.value || '').toUpperCase().replace(/[^0-9A-Z]/g, '');
            if (code.length < 6) { toast('请输入完整的分享码', true); return; }
            MyB.claim(code).then(function (j) {
                toast('已领取《' + (j.item && j.item.name || '积木段') + '》');
                inp.value = '';
                if (opts.onClaimed) opts.onClaimed(j.item);
            }).catch(function (e) { toast(friendly(e), true); });
        });
        inp.addEventListener('keydown', function (e) { if (e.key === 'Enter') root.querySelector('#myb-claim-btn').click(); });

        listEl.addEventListener('click', function (e) {
            var b = e.target.closest ? e.target.closest('[data-act="revoke"]') : null;
            if (!b) return;
            var row = b.closest('.myb-share-row');
            var code = row && row.getAttribute('data-code');
            if (!code) return;
            MyB.shareRevoke(code).then(function () { toast('已停用'); load(); }).catch(function (er) { toast(friendly(er), true); });
        });

        load();
        return { reload: load };
    }

    // ---------- 选块弹窗（</> 按钮：从我的积木里挑一段） ----------
    // opts = { title, extraHtml, onChoose(item) }
    function picker(opts) {
        opts = opts || {};
        var wrap = '<div class="myb-pick-list" id="myb-pick-list"><div class="myb-loading">加载中…</div></div>';
        var m = modal(opts.title || '从「我的积木」选一段', (opts.extraHtml || '') + wrap, '<button type="button" class="myb-btn" data-x="cancel">取消</button>' +
            '<button type="button" class="myb-btn" data-x="open">打开「我的积木」</button>');
        var listEl = m.$('#myb-pick-list');
        var cache = [];
        MyB.list().then(function (j) {
            return loadPreviews(j.items).then(function () {
                cache = j.items || [];
                if (!cache.length) { listEl.innerHTML = '<div class="myb-empty-s" style="padding:16px 0">我的积木还是空的</div>'; return; }
                listEl.innerHTML = cache.map(function (it) { return cardHtml(it, { compact: true }); }).join('');
            });
        }).catch(function (e) { listEl.innerHTML = '<div class="myb-empty-s" style="padding:16px 0">' + esc(friendly(e)) + '</div>'; });
        m.el.addEventListener('click', function (e) {
            var b = e.target.closest ? e.target.closest('[data-x]') : null;
            if (b) {
                var x = b.getAttribute('data-x');
                if (x === 'cancel') { m.close(); return; }
                if (x === 'open') { m.close(); openPanel('blocks'); }
                return;
            }
            var card = e.target.closest ? e.target.closest('.myb-card') : null;
            if (!card) return;
            if (e.target.closest && e.target.closest('[data-act]')) return;   // 保险：操作类按钮绝不当作“选它”
            if (e.target.closest && e.target.closest('.myb-thumb')) { var it0 = cache.filter(function (x) { return x.id === card.getAttribute('data-id'); })[0]; if (it0) { openViewer(it0); return; } }
            var id = card.getAttribute('data-id');
            var item = cache.filter(function (x) { return x.id === id; })[0];
            if (!item) return;
            m.close();
            if (opts.onChoose) opts.onChoose(item);
        });
        return m;
    }

    // ---------- ★ 2026-09-30：开源积木子页（第二菜单第三项，三端共用） ----------
    // 数据 = 服务端 /api/opensource/list（公开）；卡片点击 → 官网详情页（README / 评论 / 一键获取）
    // ★ 2026-09-30 晚（用户反馈）：①去掉「最新/热门」筛选条 ②卡片加积木预览图、
    //   双列网格（不再全宽），布局与「我的积木」卡片同款 ③预览用 pv 共享池按需拉取解压渲染
    function mountOsb(root, opts) {
        opts = opts || {};
        var OSB_SITE = CC_SERVER + '';
        root.classList.add('myb-root');
        root.innerHTML =
            '<div class="myb-osb-list"><div class="myb-loading">加载中…</div></div>' +
            '<div class="myb-osb-more-row"><button type="button" class="myb-btn" data-osb-open>' + ICON.open + '<span>去官网浏览全部</span></button></div>';

        // ★ 用 class + 容器内相对查询（不用 id）：K4 面板和社区面板可能同时挂在同一页面 DOM
        var listEl = root.querySelector('.myb-osb-list');

        function thumbHtmlFor(p, byPv) {
            var blk = p.pv ? byPv[p.pv] : null;
            var inner = '';
            if (blk) {
                try { inner = (window.CCShared && window.CCShared.blockBubbleHtml) ? (window.CCShared.blockBubbleHtml(blk, { allowInsert: false }) || '') : ''; } catch (e) { inner = ''; }
            }
            /* ★ 2026-10-27 修：作品/背包来源帖没有 pv，原来直接「暂无预览」——封面明明有数据：
               work 帖封面 = source.projectThumb（作品截图），backpack 帖封面 = source.previewUrl。
               与官网 openblocks 卡片同款兜底（no-referrer 防编程猫 CDN 防盗链）。 */
            if (!inner && p.sourceType === 'backpack' && p.source && p.source.previewUrl) {
                inner = '<img class="myb-osb-cov" src="' + esc(p.source.previewUrl) + '" referrerpolicy="no-referrer" loading="lazy" alt="">';
            } else if (!inner && p.sourceType === 'work' && p.source && p.source.projectThumb) {
                inner = '<img class="myb-osb-cov" src="' + esc(p.source.projectThumb) + '" referrerpolicy="no-referrer" loading="lazy" alt="">';
            }
            if (!inner) inner = '<div class="myb-thumb-empty">暂无预览</div>';
            return '<div class="myb-thumb myb-osb-thumb">' + inner + '</div>';
        }

        function paint(cs) {
            var byPv = {};
            var pseudo = [];
            cs.forEach(function (p) { if (p.pv && !byPv[p.pv]) { var it = { pv: p.pv }; pseudo.push(it); byPv[p.pv] = null; } });
            var render = function () {
                pseudo.forEach(function (x) { if (x.block) byPv[x.pv] = x.block; });
                listEl.innerHTML = cs.map(function (p) {
                    var name = p.authorNickname || p.authorName || '';
                    var intro = String(p.intro || '').slice(0, 40);
                    return '<div class="myb-card myb-osb-card" data-id="' + esc(p.id) + '" title="到官网查看详情 / 获取">' +
                        thumbHtmlFor(p, byPv) +
                        '<div class="myb-card-body">' +
                        '<div class="myb-card-top"><div class="myb-name">' + esc(p.title || '未命名') + '</div></div>' +
                        (intro ? '<div class="myb-osb-i">' + esc(intro) + '</div>' : '') +
                        '<div class="myb-osb-m">' +
                        '<span class="myb-osb-a">' + esc(name || '匿名') + '</span>' +
                        '<span class="myb-osb-st">获取 ' + (Number(p.gets) || 0) + ' · 赞 ' + (Number(p.likes) || 0) + '</span>' +
                        '</div>' +
                        '</div></div>';
                }).join('');
            };
            if (!pseudo.length) { render(); return; }
            // ★ 复用「我的积木」的预览管线：pv 共享池按需拉取 + gunzip + 积木渲染
            MyB.loadPreviews(pseudo).then(render).catch(render);
        }

        function load() {
            listEl.innerHTML = '<div class="myb-loading">加载中…</div>';
            fetch(API_BASE + '/api/opensource/list?sort=newest&pageSize=30', { credentials: 'include' })
                .then(function (r) { return r.json(); })
                .then(function (j) {
                    var cs = (j && j.list) || [];
                    if (!cs.length) { listEl.innerHTML = '<div class="myb-empty-s" style="padding:14px 0">还没有人发布开源积木，去官网发布第一段吧</div>'; return; }
                    paint(cs);
                }).catch(function () { listEl.innerHTML = '<div class="myb-empty-s" style="padding:14px 0">加载失败，点上面的刷新重试</div>'; });
        }

        listEl.addEventListener('click', function (e) {
            var card = e.target.closest ? e.target.closest('.myb-osb-card') : null;
            if (!card) return;
            var id = card.getAttribute('data-id');
            if (!id) return;
            try { window.open(OSB_SITE + '/osb/' + encodeURIComponent(id), '_blank'); } catch (e2) { }
        });
        var moreBtn = root.querySelector('[data-osb-open]');
        if (moreBtn) moreBtn.addEventListener('click', function () {
            try { window.open(OSB_SITE + '/openblocks', '_blank'); } catch (e2) { }
        });

        load();
        return { reload: load };
    }

    // ---------- 面板内嵌：主视图 + 「积木分享码」子页（独立页面已废弃） ----------
    function mountPanel(host, opts) {
        opts = opts || {};
        host.innerHTML = '';
        host.classList.add('myb-panel');
        // ★ 2026-09-25（用户要求）：二级菜单必须与「协作者招聘 / 大家都来评」的子 tab 完全同款
        //   （全宽、居中、下划线高亮），不是胶囊按钮。
        // ★ 2026-09-30（用户要求）：第三项「开源积木」——浏览社区共享的开源积木段。
        var nav = el('div', 'cm-myb-tab-bar');
        nav.innerHTML = '<span class="cm-myb-tab cm-myb-tab-active" data-mybview="blocks">我的积木</span>' +
            '<span class="cm-myb-tab" data-mybview="share">积木分享码</span>' +
            '<span class="cm-myb-tab" data-mybview="osb">开源积木</span>';
        var vB = el('div', 'myb-view-blocks');
        var vS = el('div', 'myb-view-share');
        var vO = el('div', 'myb-view-osb');
        vS.style.display = 'none';
        vO.style.display = 'none';
        host.appendChild(nav); host.appendChild(vB); host.appendChild(vS); host.appendChild(vO);
        var instB = mount(vB, opts);
        var instS = null;
        var instO = null;
        function show(v) {
            Array.prototype.slice.call(nav.querySelectorAll('[data-mybview]')).forEach(function (x) {
                x.classList.toggle('cm-myb-tab-active', x.getAttribute('data-mybview') === v);
            });
            vB.style.display = v === 'blocks' ? '' : 'none';
            vS.style.display = v === 'share' ? '' : 'none';
            vO.style.display = v === 'osb' ? '' : 'none';
            if (v === 'share') {
                if (!instS) instS = mountShare(vS, { onClaimed: function () { try { instB.reload(); } catch (e) { } } });
                else instS.reload();
            } else if (v === 'osb') {
                if (!instO) instO = mountOsb(vO, opts);
                else instO.reload();
            } else { try { instB.reload(); } catch (e) { } }
        }
        nav.addEventListener('click', function (e) {
            var b = e.target.closest ? e.target.closest('[data-mybview]') : null;
            if (b) show(b.getAttribute('data-mybview'));
        });
        return { reload: function () { try { instB.reload(); } catch (e) { } }, showView: show };
    }

    // ---------- 打开面板（不再有独立页面） ----------
    // K4 / 社区：直接切换到本页面板的「积木」栏；扩展弹窗：让 background 找（或开）一个
    // codemao 页并把打开指令转过去，background 找不到就打开社区首页。
    function openPanel(view) {
        try {
            if (chrome && chrome.runtime && chrome.runtime.sendMessage) {
                chrome.runtime.sendMessage({ type: 'cc_open_myb', view: view || 'blocks' }, function () { });
                return;
            }
        } catch (e) { }
        try { toast('请在插件面板里打开「积木」栏'); } catch (e) { }
    }

    MyB.mount = mount;
    MyB.mountShare = mountShare;
    MyB.mountPanel = mountPanel;
    MyB.loadPreviews = loadPreviews;
    MyB.cardHtml = cardHtml;
    MyB.openViewer = openViewer;
    MyB.openPanel = openPanel;
    MyB.openPage = openPanel;   // 兼容旧调用（独立页面已取消）
    MyB.askShare = askShare;
    MyB.askRename = askRename;
    MyB.askDelete = askDelete;
    MyB.picker = picker;
    MyB.modal = modal;
    MyB.sourceHtml = sourceHtml;

    window.CCMyB = MyB;
})();
