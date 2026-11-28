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
var CC_HOST_ESC = CC_HOST.replace(/[.*+?^\u0024{}()|[\]\\]/g, '\\$&');
var CC_HOST_RE = new RegExp(CC_HOST_ESC);
var CC_SITE_RE = new RegExp('^https://' + CC_HOST_ESC + '/');

/* 官方站点根（用于页面跳转/分享链接） */
var CC_SITE = CC_SERVER;

/* 清理版只检查本 fork 的版本文件，避免提示安装原版分发包。 */
var CC_VERSION_STORE = 'https://raw.githubusercontent.com/fttawa/codechat-extension/fix/privacy-hardening/version.json';
var CC_VERSION_GITHUB = 'https://raw.githubusercontent.com/fttawa/codechat-extension/fix/privacy-hardening/version.json';
var CC_VERSION_GITHUB_RAW = 'https://raw.githubusercontent.com/fttawa/codechat-extension/fix/privacy-hardening/version.json';

/* 下载入口固定为清理版源码，不采用服务器下发的安装地址。 */
var CC_DOWNLOAD_URL = 'https://github.com/fttawa/codechat-extension/tree/fix/privacy-hardening';
var CC_DOWNLOAD_GITHUB = 'https://github.com/fttawa/codechat-extension/tree/fix/privacy-hardening';
var CC_DOWNLOAD_CRX = 'https://github.com/fttawa/codechat-extension/tree/fix/privacy-hardening';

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
