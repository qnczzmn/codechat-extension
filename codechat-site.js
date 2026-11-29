// CodeChat 官网登录态同步脚本
// 注入: https://codechat.codemao.64mowan.top/*
//
// 原理：background.js 在用户登录时把 codechat_uid 写入 .64mowan.top 域 cookie
//       （codechat.codemao.64mowan.top 是其子域，能读该 cookie）
//       本脚本只负责从 document.cookie 读取 uid 并推给页面（不依赖任何 chrome.* API）
(function () {
  function readUidFromCookie() {
    var m = document.cookie.match(/(?:^|;\s*)codechat_uid=([^;]+)/);
    return m ? decodeURIComponent(m[1]) : null;
  }

  function pushToPage(uid) {
    if (!uid) return;
    // 调自己服务器查询用户信息（服务器已有 background.js POST 的数据）
    fetch(CC_SERVER + '/api/codemao/user/' + uid)
      .then(function(r) { return r.json(); })
      .then(function(u) {
        if (u && u.id) {
          var data = JSON.stringify({ id: String(u.id), nickname: u.nickname || '', avatar: u.avatar || '', level: (typeof u.level === 'number') ? u.level : 0 });
          window.postMessage({ type: 'CODECHAT_USER_SYNC', payload: data }, '*');
          localStorage.setItem('codechat_user', data);
          reportOnSite();
        }
      })
      .catch(function() {});
  }

  // 向 background 上报「正在官网」状态
  function reportOnSite() {
    // 只在页面真实可见时上报：Chrome 后台 tab 的定时器会被节流但仍执行，
    // 若不可见也上报会把前台社区页的 online 状态覆盖成 on_site（状态不准的根因）
    if (document.visibilityState !== 'visible') return;
    try {
      chrome.runtime.sendMessage({ type: 'set_status', status: 'on_site' }, function() {});
    } catch(e) {}
  }

  // 页面可见时保活上报；隐藏时暂停 interval（避免与社区 tab 交替覆盖状态导致横跳）
  document.addEventListener('visibilitychange', function() {
    if (document.visibilityState === 'visible') { reportOnSite(); _startHeartbeat(); }
    else { _stopHeartbeat(); }
  });
  var _hbTimer = null;
  function _startHeartbeat() { if (!_hbTimer) _hbTimer = setInterval(reportOnSite, 30000); }
  function _stopHeartbeat() { if (_hbTimer) { clearInterval(_hbTimer); _hbTimer = null; } }
  if (document.visibilityState === 'visible') _startHeartbeat();

  // 启动
  var uid = readUidFromCookie();
  if (uid) pushToPage(uid);

  // 定期重试（先开官网后登录编程猫的情况）
  var tries = 0;
  var timer = setInterval(function() {
    tries++;
    var u = readUidFromCookie();
    if (u) { pushToPage(u); clearInterval(timer); }
    else if (tries > 15) clearInterval(timer);
  }, 2000);

  window.addEventListener('codechat-user-flush', function() {
    var u = readUidFromCookie();
    if (u) pushToPage(u);
  });

  // 官网请求授权：转发给 background 写官网 cookie
  // 官网请求加入协作：转发给 background（background 有 codemao cookie）
  window.addEventListener('message', function(e) {
    /* 安全修复（H1）：只接受官网同源发来的消息。
       以前不校验来源：任意网站 window.open 官网后 postMessage，就能让扩展以用户身份
       关注/取关、改签名、凭码加入协作、fork 作品、发招募帖……
       跨源窗口/iframe 的 e.origin 是它自己的源，这里直接丢弃；同源页面本来就能操作本页，不放大权限。 */
    if (!e || e.origin !== window.location.origin) return;
    if (!e.data || typeof e.data !== 'object') return;
    // 过渡页插件探测：回 PONG 表示已装扩展
    if (e.data && e.data.type === 'CODECHAT_EXT_PING') {
      try { window.postMessage({ type: 'CODECHAT_EXT_PONG' }, '*'); } catch(e2) {}
    }
    /* ★ 2026-11-03：官网「登录」按钮 → 自动使用身份（不再让用户选编程猫还是 PICKCAT）。
       扩展读两个站点的登录态 → 服务器合并成同一个 ccUid → 签发官网会话。 */
    if (e.data && e.data.type === 'CODECHAT_REQUEST_GRANT_AUTO') {
      try {
        chrome.runtime.sendMessage({ type: 'GRANT_SITE_AUTO' }, function(resp) {
          if (chrome.runtime.lastError) {
            window.postMessage({ type: 'CODECHAT_GRANT_AUTO_RESULT', ok: false, loggedIn: false, reason: 'ext-error', msg: chrome.runtime.lastError.message || '' }, '*');
            return;
          }
          window.postMessage({
            type: 'CODECHAT_GRANT_AUTO_RESULT',
            ok: !!(resp && resp.ok),
            loggedIn: !!(resp && resp.loggedIn),
            ccUid: (resp && resp.ccUid) || '',
            providers: (resp && resp.providers) || null,
            caps: (resp && resp.caps) || null,
            reason: (resp && resp.reason) || '',
            msg: (resp && resp.msg) || ''
          }, '*');
        });
      } catch(err) {
        window.postMessage({ type: 'CODECHAT_GRANT_AUTO_RESULT', ok: false, loggedIn: false, reason: 'ext-error', msg: String(err && err.message || err) }, '*');
      }
    }
    /* ★ 2026-11-06 首次安装引导页（/welcome/）专用通道。
       页面只发 postMessage，这里统一转 runtime.sendMessage，回执原路 postMessage 回去。
       reqId 必须原样带回：连点「重新检测」时会有多个回包在飞，页面靠它丢弃过期包。 */
    if (e.data && e.data.type === 'CODECHAT_ONBOARD_SCAN') {
      var _obScanId = e.data.reqId || '';
      try {
        chrome.runtime.sendMessage({ type: 'onboard_scan_identities', reqId: _obScanId, force: !!e.data.force }, function (resp) {
          var _obErr = '';
          try { _obErr = chrome.runtime.lastError ? (chrome.runtime.lastError.message || 'ext-error') : ''; } catch (eL) {}
          window.postMessage({ type: 'CODECHAT_ONBOARD_SCAN_RESULT', reqId: _obScanId,
            result: resp || { ok: false, phase: 'error', reason: 'ext-error', msg: _obErr || '扩展没有回应' } }, '*');
        });
      } catch (err) {
        window.postMessage({ type: 'CODECHAT_ONBOARD_SCAN_RESULT', reqId: _obScanId,
          result: { ok: false, phase: 'error', reason: 'ext-error', msg: String(err && err.message || err) } }, '*');
      }
    }
    /* ★★★ 2026-11-29【Cookie 授权闸门 —— 第二道闸】
       未授权时：页面整屏锁定（consent-gate.js），这里也不转发任何业务消息给 background。
       只放行授权状态查询与设置。 */
    if (e.data && (e.data.type === 'CODECHAT_CONSENT_STATE_QUERY' || e.data.type === 'CODECHAT_CONSENT_SET')) {
      var _cId = e.data.reqId || '';
      var _isSet = e.data.type === 'CODECHAT_CONSENT_SET';
      try {
        chrome.runtime.sendMessage(
          _isSet ? { type: 'cc_consent_set', consent: e.data.consent || {} } : { type: 'cc_consent_state' },
          function (resp) {
            try {
              window.postMessage({
                type: _isSet ? 'CODECHAT_CONSENT_SET_RESULT' : 'CODECHAT_CONSENT_STATE_RESULT',
                reqId: _cId,
                ok: !!(resp && resp.ok),
                granted: !!(resp && resp.granted),
                msg: (resp && resp.msg) || '',
                version: (resp && resp.version) || ''
              }, '*');
            } catch (e2) {}
          }
        );
      } catch (err) {
        try {
          window.postMessage({
            type: _isSet ? 'CODECHAT_CONSENT_SET_RESULT' : 'CODECHAT_CONSENT_STATE_RESULT',
            reqId: _cId, ok: false, granted: false, msg: '扩展未响应'
          }, '*');
        } catch (e2) {}
      }
    }
    /* 未授权时，除授权相关以外的消息一律不转发 */
    if (e.data && typeof e.data.type === 'string' && !/^CODECHAT_CONSENT_/.test(e.data.type)) {
      if (window.__ccConsentGranted === false) { return; }
    }
    if (e.data && e.data.type === 'CODECHAT_ONBOARD_GET_SETTINGS') {
      var _obSetId = e.data.reqId || '';
      try {
        chrome.runtime.sendMessage({ type: 'onboard_get_settings' }, function (resp) {
          window.postMessage({ type: 'CODECHAT_ONBOARD_GET_SETTINGS_RESULT', reqId: _obSetId,
            result: resp || { ok: false } }, '*');
        });
      } catch (err) {
        window.postMessage({ type: 'CODECHAT_ONBOARD_GET_SETTINGS_RESULT', reqId: _obSetId,
          result: { ok: false, msg: String(err && err.message || err) } }, '*');
      }
    }
    if (e.data && e.data.type === 'CODECHAT_ONBOARD_THEME_SET') {
      var _obThemeId = e.data.reqId || '';
      try {
        chrome.runtime.sendMessage({ type: 'onboard_set_theme', theme: String(e.data.theme || '') }, function (resp) {
          window.postMessage({ type: 'CODECHAT_ONBOARD_THEME_RESULT', reqId: _obThemeId,
            result: resp || { ok: false, msg: '扩展没有回应' } }, '*');
        });
      } catch (err) {
        window.postMessage({ type: 'CODECHAT_ONBOARD_THEME_RESULT', reqId: _obThemeId,
          result: { ok: false, msg: String(err && err.message || err) } }, '*');
      }
    }
    if (e.data && e.data.type === 'CODECHAT_ONBOARD_BG_SET') {
      var _obBgId = e.data.reqId || '';
      try {
        chrome.runtime.sendMessage({ type: 'onboard_set_bg',
          dataUrl: String(e.data.dataUrl || ''),
          opacity: e.data.opacity, brightness: e.data.brightness }, function (resp) {
          window.postMessage({ type: 'CODECHAT_ONBOARD_BG_RESULT', reqId: _obBgId,
            result: resp || { ok: false, msg: '扩展没有回应' } }, '*');
        });
      } catch (err) {
        window.postMessage({ type: 'CODECHAT_ONBOARD_BG_RESULT', reqId: _obBgId,
          result: { ok: false, msg: String(err && err.message || err) } }, '*');
      }
    }
    /* 2026-11-07 引导页第 2 步：页面上的「后台保持连接」开关 → background */
    if (e.data && e.data.type === 'CODECHAT_ONBOARD_KEEP_ALIVE_SET') {
      var _obKaId = e.data.reqId || '';
      try {
        chrome.runtime.sendMessage({ type: 'onboard_set_keep_alive', keepAlive: e.data.keepAlive !== false }, function (resp) {
          window.postMessage({ type: 'CODECHAT_ONBOARD_KEEP_ALIVE_RESULT', reqId: _obKaId,
            result: resp || { ok: false, msg: '扩展没有回应' } }, '*');
        });
      } catch (err) {
        window.postMessage({ type: 'CODECHAT_ONBOARD_KEEP_ALIVE_RESULT', reqId: _obKaId,
          result: { ok: false, msg: String(err && err.message || err) } }, '*');
      }
    }
    if (e.data && e.data.type === 'CODECHAT_REQUEST_GRANT') {
      try {
        chrome.runtime.sendMessage({ type: 'GRANT_SITE_SYNC' }, function(resp) {
          if (chrome.runtime.lastError) {
            window.postMessage({ type: 'CODECHAT_GRANT_RESULT', ok: false }, '*');
            return;
          }
          window.postMessage({ type: 'CODECHAT_GRANT_RESULT', ok: !!(resp && resp.ok), loggedIn: !!(resp && resp.loggedIn) }, '*');
        });
      } catch(err) {
        window.postMessage({ type: 'CODECHAT_GRANT_RESULT', ok: false }, '*');
      }
    }
    // ★ 2026-11-01 CC 层 v3：官网「用 PICKCAT 登录」授权请求 → background 断言并写官网 cookie
    if (e.data && e.data.type === 'CODECHAT_REQUEST_GRANT_PICKCAT') {
      try {
        chrome.runtime.sendMessage({ type: 'GRANT_SITE_SYNC_PICKCAT' }, function(resp) {
          if (chrome.runtime.lastError) {
            window.postMessage({ type: 'CODECHAT_GRANT_PICKCAT_RESULT', ok: false, loggedIn: false, reason: 'ext-error', msg: chrome.runtime.lastError.message || '' }, '*');
            return;
          }
          window.postMessage({
            type: 'CODECHAT_GRANT_PICKCAT_RESULT',
            ok: !!(resp && resp.ok),
            loggedIn: !!(resp && resp.loggedIn),
            ccUid: (resp && resp.ccUid) || '',
            reason: (resp && resp.reason) || '',
            msg: (resp && resp.msg) || ''
          }, '*');
        });
      } catch(err) {
        window.postMessage({ type: 'CODECHAT_GRANT_PICKCAT_RESULT', ok: false, loggedIn: false, reason: 'ext-error', msg: String(err && err.message || err) }, '*');
      }
    }
    if (e.data && e.data.type === 'CODECHAT_RECRUIT_JOIN') {
      try {
        chrome.runtime.sendMessage({
          type: 'recruitment_join',
          workId: e.data.workId,
          inviteCode: e.data.inviteCode,
          userId: e.data.userId
        }, function(resp) {
          window.postMessage({ type: 'CODECHAT_RECRUIT_JOIN_RESULT', result: resp || {} }, '*');
        });
      } catch(err) {
        window.postMessage({ type: 'CODECHAT_RECRUIT_JOIN_RESULT', result: { success: false, msg: err.message } }, '*');
      }
    }
    // 官网请求「获取我的作品」：转发给 background（background 有编程猫登录态），
    // 由 background 转发到编程猫页面 content script 取当前用户ID，再原路返回
    if (e.data && e.data.type === 'CODECHAT_GET_MY_WORKS') {
      try {
        chrome.runtime.sendMessage({ type: 'get_my_works' }, function(resp) {
          window.postMessage({ type: 'CODECHAT_GET_MY_WORKS_RESULT', result: resp || {} }, '*');
        });
      } catch(err) {
        window.postMessage({ type: 'CODECHAT_GET_MY_WORKS_RESULT', result: { success: false, msg: err.message } }, '*');
      }
    }
    // 官网请求发布招募：转发给 background（background 有编程猫登录态），
    // 由 background 转发到编程猫页面 content script 用本人登录态直连编程猫发布，再原路返回
    if (e.data && e.data.type === 'CODECHAT_RECRUIT_CREATE') {
      try {
        chrome.runtime.sendMessage({ type: 'recruitment_create', postData: e.data.postData }, function(resp) {
          window.postMessage({ type: 'CODECHAT_RECRUIT_CREATE_RESULT', result: resp || {} }, '*');
        });
      } catch(err) {
        window.postMessage({ type: 'CODECHAT_RECRUIT_CREATE_RESULT', result: { success: false, msg: err.message } }, '*');
      }
    }
    // 官网生成 Share-Join 公开分享链接：转发给 background（background 代持编程猫 cookie，服务端四重校验）
    if (e.data && e.data.type === 'CODECHAT_SHARE_JOIN_GENERATE') {
      try {
        chrome.runtime.sendMessage({ type: 'share_join_generate', postId: e.data.postId, days: e.data.days, maxCount: e.data.maxCount, authorId: e.data.authorId }, function(resp) {
          window.postMessage({ type: 'CODECHAT_SHARE_JOIN_GENERATE_RESULT', result: resp || {} }, '*');
        });
      } catch(err) {
        window.postMessage({ type: 'CODECHAT_SHARE_JOIN_GENERATE_RESULT', result: { success: false, msg: err.message } }, '*');
      }
    }
    // 官网作废 Share-Join 分享链接
    if (e.data && e.data.type === 'CODECHAT_SHARE_JOIN_REVOKE') {
      try {
        chrome.runtime.sendMessage({ type: 'share_join_revoke', token: e.data.token, authorId: e.data.authorId }, function(resp) {
          window.postMessage({ type: 'CODECHAT_SHARE_JOIN_REVOKE_RESULT', result: resp || {} }, '*');
        });
      } catch(err) {
        window.postMessage({ type: 'CODECHAT_SHARE_JOIN_REVOKE_RESULT', result: { success: false, msg: err.message } }, '*');
      }
    }
    // 过渡页「用本人登录态直接加入」：转发给 background → 编程猫页 content script 调 socketcoll（无闪现）
    if (e.data && e.data.type === 'CODECHAT_JOIN_BY_CODE') {
      try {
        chrome.runtime.sendMessage({ type: 'join_by_code', inviteCode: e.data.inviteCode, workId: e.data.workId }, function(resp) {
          window.postMessage({ type: 'CODECHAT_JOIN_BY_CODE_RESULT', result: resp || {} }, '*');
        });
      } catch(err) {
        window.postMessage({ type: 'CODECHAT_JOIN_BY_CODE_RESULT', result: { success: false, msg: err.message } }, '*');
      }
    }
    // 官网请求粉丝/关注数：转发给 background（background 有编程猫 cookie）
    if (e.data && e.data.type === 'CODECHAT_SOCIAL_REQ') {
      try {
        chrome.runtime.sendMessage({ type: 'get_user_social_stats', uid: e.data.uid }, function(resp) {
          if (chrome.runtime.lastError) {
            window.postMessage({ type: 'CODECHAT_SOCIAL_RES', reqId: e.data.reqId, result: null }, '*');
            return;
          }
          window.postMessage({ type: 'CODECHAT_SOCIAL_RES', reqId: e.data.reqId, result: resp || null }, '*');
        });
      } catch(err) {
        window.postMessage({ type: 'CODECHAT_SOCIAL_RES', reqId: e.data.reqId, result: null }, '*');
      }
    }
    // 官网关注/取关：转发给 background（background 带 cookie POST /nemo/v2/user/<id>/follow）
    /* ★★★ 2026-11-09 关注状态查询（带访问者 cookie，校准「已关注」显示）。
       官网取的 attention_status 是匿名查的（永远 false）→ 刷新后关注状态丢失。 */
    if (e.data && e.data.type === 'CODECHAT_FOLLOW_STATUS_REQ') {
      try {
        chrome.runtime.sendMessage({ type: 'user_follow_status', uid: e.data.uid }, function (resp) {
          if (chrome.runtime.lastError) {
            window.postMessage({ type: 'CODECHAT_FOLLOW_STATUS_RESULT', reqId: e.data.reqId, result: { success: false } }, '*');
            return;
          }
          window.postMessage({ type: 'CODECHAT_FOLLOW_STATUS_RESULT', reqId: e.data.reqId, result: resp || { success: false } }, '*');
        });
      } catch (err) {
        window.postMessage({ type: 'CODECHAT_FOLLOW_STATUS_RESULT', reqId: e.data.reqId, result: { success: false } }, '*');
      }
    }
    if (e.data && e.data.type === 'CODECHAT_FOLLOW_REQ') {
      try {
        chrome.runtime.sendMessage({ type: 'user_follow', uid: e.data.uid, follow: !!e.data.follow }, function(resp) {
          if (chrome.runtime.lastError) {
            window.postMessage({ type: 'CODECHAT_FOLLOW_RESULT', reqId: e.data.reqId, result: { success: false, msg: '扩展上下文失效' } }, '*');
            return;
          }
          window.postMessage({ type: 'CODECHAT_FOLLOW_RESULT', reqId: e.data.reqId, result: resp || {} }, '*');
        });
      } catch(err) {
        window.postMessage({ type: 'CODECHAT_FOLLOW_RESULT', reqId: e.data.reqId, result: { success: false, msg: err.message } }, '*');
      }
    }
    // 官网修改「正在做什么」：转发给 background（background 带 cookie 调编程猫 doing 接口）
    if (e.data && e.data.type === 'CODECHAT_DOING_UPDATE') {
      try {
        chrome.runtime.sendMessage({ type: 'update_user_doing', uid: e.data.uid, text: e.data.text }, function(resp) {
          if (chrome.runtime.lastError) {
            window.postMessage({ type: 'CODECHAT_DOING_UPDATE_RESULT', reqId: e.data.reqId, result: { success: false, msg: '扩展上下文失效' } }, '*');
            return;
          }
          window.postMessage({ type: 'CODECHAT_DOING_UPDATE_RESULT', reqId: e.data.reqId, result: resp || {} }, '*');
        });
      } catch(err) {
        window.postMessage({ type: 'CODECHAT_DOING_UPDATE_RESULT', reqId: e.data.reqId, result: { success: false, msg: err.message } }, '*');
      }
    }
    // 官网请求作品信息：转发给 background（background 有编程猫登录态），由编程猫页面 content script 用本人登录态直连获取
    if (e.data && e.data.type === 'CODECHAT_RECRUIT_WORKINFO') {
      try {
        chrome.runtime.sendMessage({ type: 'recruitment_workinfo', workId: e.data.workId }, function(resp) {
          window.postMessage({ type: 'CODECHAT_RECRUIT_WORKINFO_RESULT', reqId: e.data.reqId, result: resp || {} }, '*');
        });
      } catch(err) {
        window.postMessage({ type: 'CODECHAT_RECRUIT_WORKINFO_RESULT', reqId: e.data.reqId, result: { success: false, msg: err.message } }, '*');
      }
    }
    // 官网查询「我是否已关注 TA」（用本人编程猫登录态；服务端无 cookie 拿不到）
    if (e.data && e.data.type === 'CODECHAT_ATTENTION_STATUS') {
      try {
        chrome.runtime.sendMessage({ type: 'get_attention_status', uid: e.data.uid }, function(resp) {
          window.postMessage({ type: 'CODECHAT_ATTENTION_STATUS_RESULT', reqId: e.data.reqId, result: resp || { ok: false } }, '*');
        });
      } catch(err) {
        window.postMessage({ type: 'CODECHAT_ATTENTION_STATUS_RESULT', reqId: e.data.reqId, result: { ok: false } }, '*');
      }
    }
    // ★ wr13（2026-10-06）资料编辑页「从编程猫获取」→ background（带编程猫登录态取资料）
    if (e.data && e.data.type === 'CODECHAT_PROFILE_REQ') {
      try {
        chrome.runtime.sendMessage({ type: 'get_codemao_profile', uid: e.data.uid }, function(resp) {
          window.postMessage({ type: 'CODECHAT_PROFILE_RESULT', reqId: e.data.reqId, result: resp || { ok: false } }, '*');
        });
      } catch(err) {
        window.postMessage({ type: 'CODECHAT_PROFILE_RESULT', reqId: e.data.reqId, result: { ok: false, msg: err.message } }, '*');
      }
    }
    // ★ 2026-09-25：开源积木「获取」→ background（background 带会话票据调服务端，
    //   把积木写入获取者的「我的积木」云库并通知作者；未装扩展时页面侧探测不到 PONG）
    /* ★ 2026-10-19 排查用日志（与官网 index-spa.html 的 __ccOsbLog 配套）
   *   现象：服务端 POST /api/opensource/get 1~4s 就 200，但网页一直转圈到超时。
   *   要定位「回包断在哪一环」，三段都要打点：网页 / 本脚本 / background。
   *   开关：官网 Console 执行 localStorage.setItem('ccosbdebug','1')，或 URL 带 ?ccosbdebug=1
   *   （脚本读的是**官网**那个域下的 localStorage，所以开关要在官网页面上打开） */
  function _ccDbg() {
      try { return !!window.localStorage.getItem('ccosbdebug'); } catch (e) { return false; }
  }
  function _ccLog(tag, detail) {
      if (!_ccDbg()) return;
      try { console.log('[CC-OSB·site·' + tag + '] ' + detail); } catch (e) {}
  }
  // 官网请求「获取」→ 转发给 background
    if (e.data && e.data.type === 'CODECHAT_OSB_GET') {
      try {
        _ccLog('recv', '收到 CODECHAT_OSB_GET postId=' + e.data.postId + ' @' + new Date().toISOString());
        var _osbReplied = false;
        var _osbReply = function (resp) {
            if (_osbReplied) return;
            _osbReplied = true;
            try { window.postMessage({ type: 'CODECHAT_OSB_GET_RESULT', result: resp || {} }, '*'); } catch (e2) {}
        };
        /* 3 秒探活：正常直连 1~2 秒内必有结果；没有就 ping 后台，ping 也不通 = 扩展已失效（扩展刷新后老页面脚本必死，Chrome 机制）。
           回明确错误，绝不无限转圈。 */
        var _osbProbe = setTimeout(function () {
            if (_osbReplied) return;
            try {
                chrome.runtime.sendMessage({ type: 'cc_ping' }, function (pr) {
                    if (chrome.runtime.lastError || !pr || !pr.ok) {
                        _ccLog('probe', 'ping 失败 -> 判定扩展上下文已失效');
                        _osbReply({ success: false, msg: '扩展刚刚被更新过，当前页面与它断开了。请刷新本页面（Ctrl+Shift+R）后重试', needRefresh: true });
                    }
                    /* ping 通了但业务没回 => 后台还在处理，继续等业务回包（回调仍挂着） */
                });
            } catch (eP) {
                _ccLog('probe', 'ping 抛异常: ' + (eP && eP.message));
                _osbReply({ success: false, msg: '扩展上下文已失效，请刷新本页面（Ctrl+Shift+R）后重试', needRefresh: true });
            }
        }, 3000);
        chrome.runtime.sendMessage({ type: 'osb_get', postId: e.data.postId, force: !!e.data.force, partIndexes: (Array.isArray(e.data.partIndexes) ? e.data.partIndexes : null), dupOnly: (typeof e.data.dupOnly === 'number' ? e.data.dupOnly : null) }, function(resp) {
          clearTimeout(_osbProbe);
          if (chrome.runtime.lastError) {
            _ccLog('err', 'sendMessage 失败: ' + chrome.runtime.lastError.message);
            _osbReply({ success: false, msg: '扩展上下文已失效，请刷新本页面（Ctrl+Shift+R）后重试', needRefresh: true });
            return;
          }
          _ccLog('send', '回包给网页: ' + JSON.stringify(resp || {}).slice(0, 260));
          _osbReply(resp || {});
        });
      } catch(err) {
        _ccLog('err', '转发抛异常: ' + (err && err.message));
        try { window.postMessage({ type: 'CODECHAT_OSB_GET_RESULT', result: { success: false, msg: err.message } }, '*'); } catch (e2) {}
      }
    }
    // ★ 2026-10-17：官网「从我的背包获取」/「获取到背包」→ background relay（编程猫页登录态直连）
    if (e.data && e.data.type === 'CODECHAT_BACKPACK_LIST') {
      try {
        chrome.runtime.sendMessage({ type: 'backpack_list' }, function(resp) {
          if (chrome.runtime.lastError) {
            window.postMessage({ type: 'CODECHAT_BACKPACK_LIST_RESULT', result: { success: false, msg: '扩展上下文失效' } }, '*');
            return;
          }
          window.postMessage({ type: 'CODECHAT_BACKPACK_LIST_RESULT', result: resp || {} }, '*');
        });
      } catch(err) {
        window.postMessage({ type: 'CODECHAT_BACKPACK_LIST_RESULT', result: { success: false, msg: err.message } }, '*');
      }
    }
    // ★ 2026-10-18：背包积木「编辑器真渲染」中继——官网把 bcmp 原文交给扩展，
    //   扩展转到编程猫编辑器页（kitten4/kn）用编辑器自己的 Blockly 渲染，
    //   与「我的积木」保存时完全同一条通道（__ccRenderBcmpMulti），回传 {html,css,w,h}。
    //   没装扩展时页面侧收不到回执 → 官网退回 CCK4Render 自绘（发布流程里已有兜底）。
    if (e.data && e.data.type === 'CODECHAT_OSB_RENDER_BCMP') {
      try {
        chrome.runtime.sendMessage({ type: 'osb_render_bcmp', bcmp: e.data.bcmp }, function(resp) {
          if (chrome.runtime.lastError) {
            window.postMessage({ type: 'CODECHAT_OSB_RENDER_BCMP_RESULT', reqId: e.data.reqId, result: { ok: false, error: '扩展上下文失效' } }, '*');
            return;
          }
          window.postMessage({ type: 'CODECHAT_OSB_RENDER_BCMP_RESULT', reqId: e.data.reqId, result: resp || { ok: false, error: '扩展无响应' } }, '*');
        });
      } catch(err) {
        window.postMessage({ type: 'CODECHAT_OSB_RENDER_BCMP_RESULT', reqId: e.data.reqId, result: { ok: false, error: err.message } }, '*');
      }
    }
    // ★ 2026-10-21：官网「再创作」→ background 在编程猫登录态下 POST /nemo/v2/works/{id}/fork
    if (e.data && e.data.type === 'CODECHAT_OSB_FORK') {
      try {
        chrome.runtime.sendMessage({ type: 'osb_fork_work', workId: e.data.workId }, function(resp) {
          if (chrome.runtime.lastError) {
            window.postMessage({ type: 'CODECHAT_OSB_FORK_RESULT', reqId: e.data.reqId, result: { success: false, msg: '扩展上下文失效' } }, '*');
            return;
          }
          window.postMessage({ type: 'CODECHAT_OSB_FORK_RESULT', reqId: e.data.reqId, result: resp || { success: false, msg: '扩展无响应' } }, '*');
        });
      } catch(err) {
        window.postMessage({ type: 'CODECHAT_OSB_FORK_RESULT', reqId: e.data.reqId, result: { success: false, msg: err.message } }, '*');
      }
    }
    // 官网退出登录 → 告知扩展撤回授权（否则扩展仍会用编程猫 cookie 替官网动作，且会把 uid cookie 又写回来）
    if (e.data && e.data.type === 'CODECHAT_SITE_LOGOUT') {
      try { chrome.runtime.sendMessage({ type: 'REVOKE_SITE_SYNC' }, function(){ try { void chrome.runtime.lastError; } catch(e) {} }); } catch(err) {}
    }
  });

  // 监听后台通知：编程猫已退出登录 → 转发给页面撤回授权
  chrome.runtime.onMessage.addListener(function(msg) {
    if (msg && msg.type === 'SITE_USER_LOGOUT') {
      window.postMessage({ type: 'CODECHAT_USER_LOGOUT' }, '*');
    }
    /* ★ 2026-11-06：引导页双身份扫描的分阶段进度（background 主动推给本页面）。
       只驱动「打开站点 / 核对登录态」两处真实阶段，不是假进度。 */
    /* ★★★ 2026-11-09 混发获取总进度：background → 本站脚本 → 页面 */
    if (msg && msg.type === 'OSB_GET_PROGRESS') {
      try { window.postMessage({ type: 'CODECHAT_OSB_GET_PROGRESS', postId: msg.postId, progress: msg.progress }, '*'); } catch (e) {}
    }
    if (msg && msg.type === 'CODECHAT_ONBOARD_PROGRESS') {
      try {
        window.postMessage({ type: 'CODECHAT_ONBOARD_PROGRESS', reqId: msg.reqId || '',
          phase: msg.phase || '', detail: msg.detail || '' }, '*');
      } catch (e) {}
    }
  });

})();

// ★ 2026-09-12：给 background 的孤儿检测用的探针。扩展重载后老脚本收不到这条消息，
//   background 就会判定本页脚本已失效并自动刷新页面（无需用户手动 F5）。
try {
    chrome.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
        if (msg && msg.type === 'cc_ping') { try { sendResponse({ ok: true }); } catch (e) {} return true; }
    });
} catch (e) {}
