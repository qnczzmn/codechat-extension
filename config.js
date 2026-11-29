/* ══════════════════════════════════════════════════════════════════════════
   CodeChat 配置中心（开源版）
   ──────────────────────────────────────────────────────────────────────────
   这是全项目唯一允许出现"服务端域名"的地方。
   如果你是 fork 本项目自建服务，只需要改下面三个常量，其余文件无需改动。
   ══════════════════════════════════════════════════════════════════════════ */

/* 服务端主机（不含协议） */
var CC_HOST = 'codechat.codemao.64mowan.top';

/* HTTP(S) 基址 */
var CC_SERVER = 'https://' + CC_HOST;

/* WebSocket 基址 */
var CC_WS = 'wss://' + CC_HOST;

/* 主机名正则（避免各文件重复硬编码；适配 fork 改域名） */
/* 安全修复（M3）：旧写法的字符类写错，什么都没转义 —— 域名里的「.」成了通配符，
   codechat.codemao-64mowan.top 这类可注册的仿冒域名也能通过白名单。 */
var CC_HOST_ESC = CC_HOST.replace(/[.*+?^${}()|[\]\\\/]/g, '\\$&');
var CC_HOST_RE = new RegExp('^' + CC_HOST_ESC + '$', 'i');   /* 只用于匹配 hostname（整串锚定） */
var CC_SITE_RE = new RegExp('^https://' + CC_HOST_ESC + '/');

/* 官方站点根（用于页面跳转/分享链接） */
var CC_SITE = CC_SERVER;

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
