/* ══════════════════════════════════════════════════════════════════════════
   CodeChat 配置中心（开源版）
   ──────────────────────────────────────────────────────────────────────────
   这是全项目唯一允许出现"服务端域名"的地方。
   如果你是 fork 本项目自建服务，只需要改下面三个常量，其余文件无需改动。
   ══════════════════════════════════════════════════════════════════════════ */

/* 服务端主机（不含协议）
   ★ 2026-12-19 域名迁移：正式域名已切到 codechat.com.cn（备案通过、证书就绪、接口规范化）。
   全项目所有 API / WS / 图片 / 版本检查 / 页面跳转都从这一个常量派生，改这里一处即可。
   旧域名 codechat.codemao.64mowan.top 仍由服务端保持着陆（301），历史链接不会失效。 */
var CC_HOST = 'codechat.com.cn';

/* HTTP(S) 基址 */
var CC_API = 'https://api.codechat.com.cn/v1';      /* 规范化 API 入口：/v1/ → 服务端 /api/ */
var CC_SERVER = 'https://' + CC_HOST;              /* 站点主域：页面/版本/下载 */

/* WebSocket 基址 */
var CC_WS = 'wss://api.codechat.com.cn';           /* WS 走 API 域 */

/* 主机名正则（避免各文件重复硬编码；适配 fork 改域名） */
/* 安全修复（M3）：旧写法的字符类写错，什么都没转义 —— 域名里的「.」成了通配符，
   codechat.codemao-64mowan.top 这类可注册的仿冒域名也能通过白名单。 */
var CC_HOST_ESC = CC_HOST.replace(/[.*+?^${}()|[\]\\\/]/g, '\\$&');
var CC_HOST_RE = new RegExp('^' + CC_HOST_ESC + '$', 'i');   /* 只用于匹配 hostname（整串锚定） */
var CC_SITE_RE = new RegExp('^https://' + CC_HOST_ESC + '/');
/* ★ 2026-12-19：迁移期同时接受旧域名（整串锚定，不含子域通配），
   保证旧链接/旧页面上的扩展逻辑不失效；CC_HOST_RE_NEW 仍只认新域名。 */
var CC_OLD_HOST = 'codechat.codemao.64mowan.top';
var CC_OLD_HOST_ESC = CC_OLD_HOST.replace(/[.*+?^${}()|[\]\\\/]/g, '\\$&');
var CC_HOST_ANY_RE = new RegExp('^(?:' + CC_HOST_ESC + '|' + CC_OLD_HOST_ESC + ')$', 'i');

/* 官方站点根（用于页面跳转/分享链接） */
var CC_SITE = CC_SERVER;                           /* 页面跳转走主站 */

/* ══════════════════════════════════════════════════════════════════════════
   更新检查：线上【两个版本号】，别混用
   ──────────────────────────────────────────────────────────────────────────
   ① 商店版  /version.json
      由服务器上的 sync-store-version.js（crontab 每 5 分钟）自动抓 Edge 商店
      的实际版本写入。谁都不许手工改这个文件，否则会和商店真实版本对不上。

   ② 开源版  /version-github.json
      对应 GitHub 仓库 / Release 的版本，跟随仓库 extension/version.json 发布。

   扩展按【安装方式】自动选对应的那个：
     · 开发者模式 / 解压加载（sideload、development）→ 开源版
     · 商店安装（normal）                              → 商店版
   ══════════════════════════════════════════════════════════════════════════ */
var CC_VERSION_STORE = CC_SERVER + '/version.json';          /* 商店版（自动同步） */
var CC_VERSION_GITHUB = CC_SERVER + '/version-github.json';  /* 开源版（跟随仓库） */
var CC_VERSION_GITHUB_RAW = 'https://raw.githubusercontent.com/qnczzmn/codechat-extension/main/version.json';

/* ★ dev367：更新下载一律走【CodeChat 镜像】（自有服务器），不跳 GitHub、不硬编码商店页。
   · 开源版：镜像上的签名 CRX（配合 Windows 外部更新通道可后台全自动安装）
   · 商店版：商店页由商店自己更新，镜像给的是同一个安装包 */
var CC_DOWNLOAD_URL = CC_SERVER + '/download.html';
var CC_DOWNLOAD_GITHUB = CC_SERVER + '/download.html';
var CC_DOWNLOAD_CRX = CC_SERVER + '/codechat-latest.crx';

/* 兼容旧代码用的默认列表（运行时会按安装方式重新选，见 background.js _ccDefaultUpdateSources） */
var CC_DEFAULT_UPDATE_SOURCES = [CC_VERSION_GITHUB, CC_VERSION_STORE];

/* ══════════════════════════════════════════════════════════════════════════
   注意：本文件必须比其它脚本【先加载】：
   · manifest.content_scripts 的 js 数组里放在第一个
   · background.js 顶部 importScripts('config.js')
   · popup.html / settings.html 里作为第一个 <script src>
   ══════════════════════════════════════════════════════════════════════════ */

/* 把页面里 data-cc-link="/path" 解析成 CC_SERVER + /path（fork 改域名后自动生效） */
function ccApplyLinks() {
    try {
        var nodes = document.querySelectorAll('[data-cc-link]');
        for (var i = 0; i < nodes.length; i++) {
            var path = nodes[i].getAttribute('data-cc-link') || '';
            nodes[i].setAttribute('href', CC_SERVER + path);
        }
    } catch (e) {}
}

/* ══════════════════════════════════════════════════════════════════════════
   首帧背景（document_start 执行）
   ──────────────────────────────────────────────────────────────────────────
   为什么放这里：config.js 在每组 content_scripts 的第一位，shequ 组的
   run_at 是 document_start。而 content.js 是 document_end —— 大页面解析要
   1.5 秒以上，等它跑起来再设背景，用户已经看到空白/底色了。
   这段逻辑让面板节点被创建的那一刻就带背景，且不依赖登录、不依赖域名。
   与 cc-early-bg.js 内容相同（幂等，靠 style id 判重）。
   ══════════════════════════════════════════════════════════════════════════ */
/* ★ 必须加环境守卫：config.js 同时被 background.js 的 importScripts 加载，
   service worker 里没有 document / localStorage，直接访问会让整个扩展注册失败。 */
(function () {
    if (typeof document === 'undefined' || typeof localStorage === 'undefined') return;
    if (typeof window === 'undefined') return;

    var STYLE_ID = 'cc-early-bg-style';
    function apply() {
        var m;
        try {
            var raw = localStorage.getItem('cm_bg_mirror');
            if (!raw) return;
            m = JSON.parse(raw);
        } catch (e) { return; }
        if (!m || !m.bg || typeof m.bg !== 'string') return;

        /* 遮罩 alpha 与 content.js 的算法保持一致 */
        /* 量纲归一：镜像里可能存 70（百分数）也可能存 0.7（小数） */
        function num(v, def) { var x = Number(v); if (!isFinite(x)) return def; return (x > 1.5) ? (x / 100) : x; }
        var o = (m.o != null) ? num(m.o, 0.7) : 0.7;
        var b = (m.b != null) ? num(m.b, 1.0) : 1.0;
        var a = (1 - o) + (1 - b) * 0.4;
        a = Math.max(0, Math.min(0.95, a));
        a = Math.round(a * 20) / 20;

        var css = 'linear-gradient(rgba(13,17,26,' + a.toFixed(2) + '), rgba(13,17,26,' + a.toFixed(2) + ')), url("' + m.bg + '") center/cover no-repeat';

        if (document.getElementById(STYLE_ID)) return;

        var st = document.createElement('style');
        st.id = STYLE_ID;
        st.textContent = '#cm-chat-window{' +
            'background:' + css + ' !important;' +
            'background-size:cover !important;' +
            'background-position:center !important;' +
            'background-repeat:no-repeat !important;' +
            '}';

        var root = document.head || document.documentElement;
        if (root) root.appendChild(st);

        /* 预解码：绘制时直接从缓存取像素 */
        try {
            var im = new Image();
            im.decoding = 'sync';
            try { im.fetchPriority = 'high'; } catch (e1) {}
            im.src = m.bg;
            if (im.decode) { im.decode().catch(function () {}); }
        } catch (e2) {}
    }
    if (document.documentElement) apply();
    else document.addEventListener('DOMContentLoaded', apply, { once: true });
})();
