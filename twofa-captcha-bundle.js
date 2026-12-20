/*! 2FA 验证码（自动生成，勿手改）
 *  源：codechat/public/chatcrx/rjyz-test.html
 *  生成：2026-12-06T08:05:21.805Z
 *
 *  与原页面相同的 CSS / 结构 / 逻辑，跑在 Shadow DOM 内：
 *    · 宿主页面 CSS 进不来（不会被刷成白底）
 *    · 本组件 CSS 出不去（不会改坏目标网站）
 */
(function (root) {
  "use strict";

  var CAP_CSS = "\n/* ══════ 设计令牌 ══════\n * 中性色向「终端」倾斜：略偏冷的石墨灰，非纯黑\n * 强调色取品牌青（logo 气泡），全文只用在三处：\n *   主操作、成功态、焦点环\n * 对比度（对 --surface #14171c）：\n *   --text   #e8edf2  13.1:1  ✓\n *   --text-2 #9aa4b1   6.4:1  ✓\n *   --text-3 #7b8698   3.9:1  ✓（仅用于 ≥11px 的辅助文本）\n */\n:root{\n  --bg:#0a0c0f;\n  --surface:#12151a;\n  --surface-2:#191d24;\n  --surface-3:#212730;\n  --line:rgba(255,255,255,.06);\n  --line-strong:rgba(255,255,255,.12);\n  --text:#e8edf2;\n  --text-2:#9aa4b1;\n  --text-3:#7b8698;\n  --accent:#2dd4bf;\n  --accent-dim:rgba(45,212,191,.14);\n  /* 成功态专用色：画在深色遮罩上的图形（打勾/转圈/光圈/完成滑块）。 */\n  --ok:#2dd4bf;\n  --danger:#e0603c;\n  --danger-dim:rgba(224,96,60,.14);\n  --ease:cubic-bezier(.16,1,.3,1);\n  --ease-out:cubic-bezier(.32,.72,0,1);\n  /* 4px 栅格 */\n  --sp-1:4px; --sp-2:8px; --sp-3:12px; --sp-4:16px;\n  --sp-5:20px; --sp-6:24px; --sp-7:32px;\n}\n*{box-sizing:border-box}\nhtml,body{height:100%}\n\n/* 入场：面板淡入上浮，内容递延 */\n@keyframes ccEnter{\n  from{opacity:0;transform:translateY(8px)}\n  to{opacity:1;transform:translateY(0)}\n}\n@keyframes ccFadeUp{\n  from{opacity:0;transform:translateY(6px)}\n  to{opacity:1;transform:translateY(0)}\n}\n\n/* 尊重系统「减弱动态效果」 */\n@media (prefers-reduced-motion:reduce){\n  *,*::before,*::after{\n    animation-duration:.01ms !important;\n    animation-iteration-count:1 !important;\n    transition-duration:.01ms !important;\n  }\n}\nbody{\n  margin:0;background:var(--bg);color:var(--text);\n  font:14px/1.55 -apple-system,\"Segoe UI\",\"PingFang SC\",\"Microsoft YaHei\",sans-serif;\n  display:flex;align-items:center;justify-content:center;\n  padding:24px;\n  -webkit-font-smoothing:antialiased;\n}\n\n.panel{\n  width:100%;max-width:392px;\n  background:var(--surface);\n  border:1px solid var(--line);\n  border-radius:16px;\n  padding:var(--sp-6);\n  /* 深色界面靠层级与发丝线建立深度，不用阴影 */\n  animation:ccEnter .24s var(--ease-out) both;\n}\n/* 内容依次浮现，间隔 40ms —— 不抢戏，但能感觉到「它在展开」 */\n.head{animation:ccFadeUp .26s var(--ease-out) .04s both}\n.frame{animation:ccFadeUp .26s var(--ease-out) .08s both}\n.rail{animation:ccFadeUp .26s var(--ease-out) .12s both}\n.status{animation:ccFadeUp .26s var(--ease-out) .16s both}\n.foot{animation:ccFadeUp .26s var(--ease-out) .20s both}\n\n/* 头部：标题与说明，层级靠字号与颜色 */\n.head{margin-bottom:var(--sp-5)}\n.title{\n  font-size:15px;font-weight:500;\n  margin:0 0 var(--sp-1);\n  letter-spacing:-.005em;\n  color:var(--text);\n}\n.desc{\n  margin:0;font-size:12.5px;color:var(--text-3);\n  line-height:1.55;\n}\n\n/* 验证图 */\n.frame{\n  position:relative;width:340px;\n/* 宽高比必须锁定：容器压窄时宽高一起缩放 */\n  aspect-ratio:340/212;height:auto;max-width:100%;\n  border-radius:10px;overflow:hidden;\n  background:#05080b;\n  border:1px solid var(--line);\n  user-select:none;\n  touch-action:none;\n}\n.frame svg{display:block;width:100%;height:100%}\n/* ★★★ 2026-12-12【坐标对不上的真正元凶】背景有两种渲染分支：常态是 img 标签（data URI 位图），另一种是服务端直出 svg 标记。这里原来只给 svg 写了 100% 宽高，img 完全没有尺寸规则，于是它按自身固有 340x212 渲染，而 frame 在设置页弹窗里只有 308 宽，overflow:hidden 把右边 32px 直接裁掉 —— 背景没缩放，拼图块却按 frame 缩放了 0.9059。视觉上把拼图拖到缺口处时，上报的 imgX 已乘过 ratio，缺口在背景里的真实位置仍是原图坐标 realX，偏差 = realX/ratio - realX：realX=150 差 15.6px、200 差 20.8px、280 差 29.1px，而容差只有 8px。realX 越大越必挂，这就是「怎么拖都过不去」且日志清一色 wrong_position 的原因。修法：背景按 frame 宽度铺满，与拼图块、与 ratio 共用同一缩放基准。 */\n#bgSlot{position:absolute;inset:0;overflow:hidden;border-radius:inherit}\n#bgSlot img{display:block;width:100%;height:auto}\n#bgSlot svg{display:block;width:100%;height:100%}\n/* 2026-12-12【拼图块不缩放的元凶】#puzzleSlot 与 .puzzle 都没有高度，img 上的 height:100% 无法解析，退化成图片固有高度 212px，拼图块永远按原尺寸渲染、不随 frame 缩放。实测 frame 内容宽 258 时，背景已正确缩到 258x160.86，拼图块却仍是 48x212（应为 36.42x160.87），于是拖到视觉对齐时拼图块中心与缺口位置错开，怎么拖都过不去。修法：让 #puzzleSlot 与 .puzzle 撑满 frame 高度，height:100% 才有解。 */\n#puzzleSlot{position:absolute;left:0;top:0;height:100%}\n.puzzle{\n  position:absolute;left:0;top:0;\n  height:100%;\n  pointer-events:none;\n  will-change:transform;\n  filter:drop-shadow(0 2px 6px rgba(0,0,0,.5));\n}\n.puzzle svg,.puzzle img{display:block;height:100%;width:auto}\n\n/* 刷新按钮 */\n/* 刷新按钮：点击区 44×44（HIG 下限），视觉 28×28 */\n.refresh{\n  position:absolute;top:2px;right:2px;z-index:5;\n  width:44px;height:44px;\n  display:flex;align-items:center;justify-content:center;\n  background:transparent;\n  border:none;\n  border-radius:10px;\n  cursor:pointer;\n  transition:background .15s var(--ease);\n}\n.refresh::after{\n  content:\"\";\n  width:28px;height:28px;border-radius:8px;\n  background:rgba(10,13,17,.78);\n  border:1px solid var(--line-strong);\n  position:absolute;\n  transition:background .15s var(--ease),border-color .15s var(--ease);\n}\n.refresh:hover::after{background:rgba(18,23,29,.96);border-color:rgba(255,255,255,.18)}\n.refresh:active::after{transform:scale(.94)}\n.refresh:focus-visible{outline:2px solid var(--accent);outline-offset:2px}\n.refresh svg{\n  position:relative;z-index:1;\n  width:13px;height:13px;\n  stroke:var(--text-2);stroke-width:2;fill:none;\n  transition:stroke .15s var(--ease);\n}\n.refresh:hover svg{stroke:var(--text)}\n\n/* 滑轨 */\n/* 滑轨：44px 高已达到 HIG 点击区下限 */\n.rail{\n  position:relative;margin-top:var(--sp-3);\n  height:44px;border-radius:10px;\n  background:var(--surface-2);\n  border:1px solid var(--line);\n  display:flex;align-items:center;\n  padding:4px;\n  user-select:none;\n  touch-action:none;\n  overflow:hidden;\n  transition:border-color .18s var(--ease),background .18s var(--ease);\n}\n.rail.done{border-color:rgba(45,212,191,.4)}\n.rail.fail{border-color:rgba(224,96,60,.4)}\n\n/* 填充：随进度从淡到亮，前沿一道柔光，让\"拖到哪儿\"有连续反馈 */\n.rail-fill{\n  position:absolute;left:0;top:0;height:100%;width:0;\n  background:linear-gradient(90deg,\n    rgba(45,212,191,.06) 0%,\n    rgba(45,212,191,.16) 70%,\n    rgba(45,212,191,.30) 100%);\n  border-radius:9px 0 0 9px;\n  pointer-events:none;\n  transition:background .3s var(--ease);\n}\n/* 前沿柔光：贴在填充右缘 */\n.rail-fill::after{\n  content:\"\";\n  position:absolute;right:-1px;top:0;bottom:0;\n  width:10px;\n  background:linear-gradient(90deg,transparent,rgba(45,212,191,.22));\n  opacity:0;\n  transition:opacity .2s var(--ease);\n}\n.rail.dragging .rail-fill::after{opacity:1}\n.rail.done .rail-fill{\n  background:linear-gradient(90deg,rgba(45,212,191,.14),rgba(45,212,191,.26));\n  box-shadow:inset 0 0 0 1px rgba(45,212,191,.22);\n}\n.rail.fail .rail-fill{\n  background:linear-gradient(90deg,rgba(224,96,60,.12),rgba(224,96,60,.24));\n}\n\n.rail-text{\n  position:absolute;left:0;right:0;text-align:center;\n  font-size:12.5px;color:var(--text-3);\n  pointer-events:none;\n  transition:opacity .18s var(--ease);\n  letter-spacing:.01em;\n}\n\n/* 滑块：抓取态放大 1.04 + 投影加深，松开用 spring-out 回弹\n   （buttons.md：自定义按钮必须有按压反馈） */\n.knob{\n  position:relative;z-index:2;\n  width:36px;height:36px;flex:none;\n  border-radius:9px;\n  background:#e8edf2;\n  display:flex;align-items:center;justify-content:center;\n  cursor:grab;\n  box-shadow:0 1px 2px rgba(0,0,0,.35);\n  transition:transform .18s cubic-bezier(.34,1.56,.64,1),\n             box-shadow .18s var(--ease),\n             background .18s var(--ease);\n}\n.knob:active{\n  cursor:grabbing;\n  transform:scale(1.04);\n  box-shadow:0 3px 10px rgba(0,0,0,.45);\n}\n.knob:focus-visible{outline:2px solid var(--accent);outline-offset:2px}\n.knob svg{width:15px;height:15px;stroke:#0b0d10;stroke-width:2.2;fill:none;stroke-linecap:round;stroke-linejoin:round}\n.knob.loading{background:var(--text-3);pointer-events:none}\n.rail.done .knob{background:var(--ok)}\n.rail.fail .knob{background:var(--danger)}\n\n/* 状态 */\n/* 状态行：颜色只作辅助，主承载是文字本身（accessibility.md › Vision） */\n.status{\n  margin-top:var(--sp-3);\n  display:flex;align-items:center;gap:var(--sp-2);\n  font-size:12px;min-height:18px;\n  color:var(--text-3);\n  transition:color .18s var(--ease);\n}\n.status-dot{\n  width:5px;height:5px;border-radius:50%;flex:none;\n  background:currentColor;\n  opacity:.85;\n  transition:background .18s var(--ease);\n}\n/* 加载态：状态点变成细环旋转，仅此处使用 accent */\n.status.loading{color:var(--text-2)}\n.status.loading .status-dot{\n  width:11px;height:11px;background:none;\n  border:1.5px solid var(--line-2);\n  border-top-color:var(--accent);\n  animation:ccspin .7s linear infinite;\n}\n@keyframes ccspin{to{transform:rotate(360deg)}}\n\n/* 换图：旧图淡出，新图淡入并轻微右移，避免硬切 */\n@keyframes ccImgOut{\n  from{opacity:1;transform:translateX(0)}\n  to{opacity:0;transform:translateX(-6px)}\n}\n@keyframes ccImgIn{\n  from{opacity:0;transform:translateX(8px)}\n  to{opacity:1;transform:translateX(0)}\n}\n.frame.swapping #bgSlot{animation:ccImgOut .16s var(--ease-out) both}\n.frame.swapped #bgSlot{animation:ccImgIn .22s var(--ease-out) both}\n\n/* 滑块内的旋转弧：计算期间替换箭头 */\n.knob .spin{display:none}\n.knob.loading .spin{display:block}\n.knob.loading .chev{display:none}\n.knob .spin{animation:ccspin .7s linear infinite}\n@media (prefers-reduced-motion:reduce){\n  .status.loading .status-dot,.knob .spin{animation-duration:2s}\n}\n\n/* 测试版诊断行：只在服务端返回 dbg/detail 时出现 */\n.dbg{\n  margin-top:10px;padding:10px 12px;\n  border:1px solid var(--line);\n  border-radius:10px;\n  background:rgba(0,0,0,.22);\n  font-family:\"SF Mono\",ui-monospace,Consolas,monospace;\n  font-size:11px;line-height:1.65;color:var(--text-3);\n  white-space:pre-wrap;word-break:break-all;\n  display:none;\n}\n.dbg.show{display:block}\n.dbg b{color:var(--text-2);font-weight:500}\n.dbg .bad{color:var(--danger)}\n\n.status.ok{color:var(--ok-ink)}\n.status.ok .status-dot{background:var(--ok)}\n.status.fail{color:var(--danger)}\n.status.fail .status-dot{background:var(--danger)}\n\n/* 底部 */\n/* ══════ 底部品牌行 ══════\n * 左：真实 CodeChat logo（青色气泡）+ 名称\n * 右：隐私 · 条款 · 儿童隐私\n * 视觉重量压到最低：10.5px，--text-3，不与验证本身争夺注意力\n */\n.foot{\n  margin-top:var(--sp-5);\n  padding-top:var(--sp-4);\n  border-top:1px solid var(--line);\n  display:flex;justify-content:space-between;align-items:center;\n  gap:var(--sp-3);\n  font-size:11px;color:var(--text-3);\n  min-height:32px;\n}\n\n.brand{\n  display:flex;align-items:center;gap:var(--sp-2);\n  flex:none;\n}\n.brand-logo{\n  width:16px;height:16px;\n  border-radius:4px;\n  flex:none;\n  /* logo 本身是深底青图标，圆角贴合 */\n  display:block;\n}\n.brand-name{\n  font-size:11px;font-weight:500;\n  letter-spacing:.01em;\n  color:var(--text-2);\n  white-space:nowrap;\n}\n.brand-links{\n  display:flex;align-items:center;gap:6px;\n  flex:none;\n}\n.brand-links a{\n  color:var(--text-3);\n  text-decoration:none;\n  font-size:11px;\n  white-space:nowrap;\n  border-radius:4px;\n  padding:2px 1px;\n  transition:color .15s var(--ease);\n}\n.brand-links a:hover{color:var(--text-2)}\n/* 键盘可达：2px 青色焦点环（buttons.md › Best practices） */\n.brand-links a:focus-visible{\n  outline:2px solid var(--accent);\n  outline-offset:2px;\n  color:var(--text-2);\n}\n.brand-links .dot{\n  width:2px;height:2px;border-radius:50%;\n  background:var(--text-3);opacity:.4;flex:none;\n}\n\n/* 极窄屏：品牌行落到第二行，右对齐 */\n@media (max-width:352px){\n  .foot{flex-wrap:wrap;row-gap:var(--sp-2)}\n  .brand-links{width:100%;justify-content:flex-end}\n}\n\n/* 结果面板 */\n.result{\n  margin-top:16px;padding:12px 14px;\n  background:var(--surface-2);\n  border:1px solid var(--line);\n  border-radius:10px;\n  font-size:12px;\n  display:none;\n}\n.result.show{display:block}\n.result-row{display:flex;justify-content:space-between;padding:4px 0}\n.result-row span:first-child{color:var(--text-3)}\n.result-row span:last-child{\n  font-family:\"SF Mono\",ui-monospace,Consolas,monospace;\n  color:var(--text-2);\n}\n.result-row.bad span:last-child{color:var(--danger)}\n.result-row.ok span:last-child{color:var(--ok-ink)}\n\n/* 重试提示 */\n.cooldown{\n  margin-top:14px;padding:10px 12px;\n  background:rgba(224,96,60,.08);\n  border:1px solid rgba(224,96,60,.22);\n  border-radius:9px;\n  font-size:12.5px;color:#e08b72;\n  display:none;\n}\n.cooldown.show{display:block}\n\n\n/* ── 反馈层 ── */\n.feedback{\n  position:absolute;inset:0;z-index:9;\n  display:flex;align-items:center;justify-content:center;\n  border-radius:10px;\n  pointer-events:none;\n  opacity:0;\n  transition:opacity .28s cubic-bezier(.16,1,.3,1),\n             backdrop-filter .28s cubic-bezier(.16,1,.3,1);\n  backdrop-filter:blur(0px);\n}\n.feedback.show{\n  opacity:1;\n  backdrop-filter:blur(3px);\n  background:rgba(11,13,16,.72);\n}\n\n/* 图标容器 */\n.fb-icon{\n  width:52px;height:52px;\n  transform:scale(.88);\n  transition:transform .44s cubic-bezier(.32,.72,0,1);\n}\n.feedback.show .fb-icon{transform:scale(1)}\n\n.fb-icon svg{width:100%;height:100%;display:block}\n/* 苹果图标观感：圆端点、圆转角、粗细 = 画布 1/8 */\n.fb-icon path{\n  fill:none;\n  stroke-width:2.6;\n  stroke-linecap:round;\n  stroke-linejoin:round;\n  stroke-dasharray:1;\n  stroke-dashoffset:1;\n  /* 480ms 描边，比原来 460ms 略缓，更接近系统动效节奏 */\n  transition:stroke-dashoffset .48s cubic-bezier(.32,.72,0,1) .08s;\n}\n.feedback.show .fb-icon path{stroke-dashoffset:0}\n\n/* 验证中：旋转弧。动画放在内层 svg 上，\n   避免与 .fb-icon 的 scale 变换互相覆盖（否则不转）。 */\n.feedback.loading .fb-icon svg{animation:ccspin .9s linear infinite}\n.feedback.loading .fb-icon path{\n  stroke-dasharray:none;stroke-dashoffset:0;\n  stroke:var(--ok);stroke-width:2.4;\n  transition:none;\n}\n/* 状态切换：图标先淡出缩小，再换内容淡入，形成过渡 */\n.fb-icon{transition:opacity .13s linear,transform .42s cubic-bezier(.16,1,.3,1)}\n@media (prefers-reduced-motion:reduce){\n  .feedback.loading .fb-icon svg{animation-duration:2.4s}\n}\n\n.feedback.ok .fb-icon path{stroke:var(--ok)}\n.feedback.fail .fb-icon path{stroke:var(--danger)}\n\n/* 成功光圈：从中心扩散 */\n.fb-ring{\n  position:absolute;left:50%;top:50%;\n  width:48px;height:48px;margin:-24px 0 0 -24px;\n  border-radius:50%;\n  border:1.5px solid var(--ok);\n  opacity:0;\n  transform:scale(1);\n  pointer-events:none;\n}\n.feedback.show .fb-ring{\n  animation:ringOut .9s cubic-bezier(.16,1,.3,1) .1s forwards;\n}\n@keyframes ringOut{\n  0%{opacity:.55;transform:scale(1)}\n  100%{opacity:0;transform:scale(2.6)}\n}\n\n/* 失败：整块轻微抖动 */\n.frame.shake{animation:shake .42s cubic-bezier(.16,1,.3,1)}\n/* 失败：小幅抖动 + 下压，避免廉价的大幅摇晃 */\n/* 失败：小幅抖动 + 下压，克制但不含糊 */\n@keyframes shake{\n  0%,100%{transform:translate(0,0)}\n  15%{transform:translate(-3px,1px)}\n  32%{transform:translate(3px,1px)}\n  50%{transform:translate(-2px,1px)}\n  68%{transform:translate(2px,0)}\n  84%{transform:translate(-1px,0)}\n}\n\n/* 滑轨状态染色已有，补充成功时的填充动效 */\n.rail.done .rail-fill{\n  transition:width .42s cubic-bezier(.16,1,.3,1),background .3s;\n  width:100%!important;\n}\n\n@media (max-width:420px){\n  .panel{padding:20px;border-radius:12px}\n}\n";
  var CAP_BODY = "\n\n<div class=\"panel\">\n  <div class=\"head\">\n    <h1 class=\"title\">安全验证</h1>\n    <p class=\"desc\">拖动滑块，使拼图与缺口对齐</p>\n  </div>\n\n  <div class=\"frame\" id=\"frame\">\n    <div id=\"bgSlot\"></div>\n    <div class=\"puzzle\" id=\"puzzleSlot\"></div>\n    <div class=\"feedback\" id=\"feedback\">\n      <div class=\"fb-ring\"></div>\n      <div class=\"fb-icon\" id=\"fbIcon\"></div>\n    </div>\n    <button class=\"refresh\" id=\"btnRefresh\" type=\"button\" title=\"换一张\">\n      <svg viewBox=\"0 0 24 24\"><path d=\"M23 4v6h-6M1 20v-6h6\"/><path d=\"M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15\"/></svg>\n    </button>\n  </div>\n\n  <div class=\"rail\" id=\"rail\">\n    <div class=\"rail-fill\" id=\"fill\"></div>\n    <div class=\"rail-text\" id=\"railText\">向右拖动滑块</div>\n    <div class=\"knob\" id=\"knob\">\n      <svg class=\"chev\" viewBox=\"0 0 24 24\"><path d=\"M9 6l6 6-6 6\"/></svg>\n      <svg class=\"spin\" viewBox=\"0 0 24 24\"><path d=\"M12 3a9 9 0 1 0 9 9\" stroke-width=\"2.2\"/></svg>\n    </div>\n  </div>\n\n  <div class=\"status\" id=\"status\">\n    <span class=\"status-dot\"></span>\n    <span id=\"statusText\">正在加载</span>\n  </div>\n\n  <div class=\"dbg\" id=\"dbg\"></div>\n\n  <div class=\"cooldown\" id=\"cooldown\"></div>\n\n  <div class=\"result\" id=\"result\"></div>\n\n  <div class=\"foot\">\n    <span id=\"attempts\">剩余 3 次</span>\n    <div class=\"brand\">\n      <img class=\"brand-logo\" src=\"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAFcUlEQVR42nVXS6sdVRpd69tV51xzb+eqNwMniiBBMIoiqCgiznz8gXYQJGTYPYgt2mCDSAZCfExEQRDEgXOdORBBcRCJxo6viDiQ9gFtbJt7Y9rk9D1V33Kw967au87NgcN51K7vudb6viLiiwC0tbV5/3LZPyriZrlmkAMwCA7CAMTfACAAkMc7ARAW/4Pnv4azoAjw/0Z+SYY3z58//0H2SQABgO/fv/9FyR/LdzFZkZINEpJAjuZTGEUO5RUBGu3k65L6EOylY8f+9uTx48fj5c3NPz0r4R+SPFlldCRoMJIDyEERpArH8buqUIT6xZyDhWAntrfPP8XNzc3b3PvTybCN9yfPsdZD5jkgFbZzdWJRlYLLCazcK4AuCfN5uNPc+6MAQjLIbBAwcFLWvcpdtUTxd1n2eJ3lPUwJha7T4Ya02yVXxAMv0+sSC0jZ5jLkjOtzufzxmEe/YwyxVtIt1nu/ERuejWj4rDOe9LPogRSxUgK2BPJgu+wbxL739QYputyzbDBGPGYIEDSODjgBm8q2JFrKIdckXg6fZmCzSiHuyTKS6BeLwSC4ihAJRcBCmM/A0EDuJQ2LKlkOoC5njTdCvaPvOqxffz3CbDbByEjPKnAjfv/xJ3QXLyLM50MJMqUBwL33JnO97pmqXro7bnr8GG545M+wvoPna6nvZgTN4IkF6DuwbbHzzbc49cSTWJz7JQYOQQO3BENqwYDsBJahCCS6S5ew/+BB3Hj4ML5++RX8+s8zaNbm8fzAXdadcwHBcMeJE7ju4Ydw9tXXENbmQC+QY8IC1FRQkgrOKlMWNptDXYefT57Ef744i1kb+zptFzM2CHSd4+K5X2Br8wxhqNKO2Lam7vtlwJjY0O7bh1nboN3YSNyuJGlQQwKw5RKhbQAJSbknLSZIY+MumF1uuETHucSSJ2p5nISTO1Sod64Qg+0hHcrYUlOCraZIkRkAU8521Pg9KUjDNGVOnA9CJcDMwoqul4rG/ElLiucro3cyhycCNchbFKgyOSObuGSEPYdLHrv195TZZFZE9jCPO4CES+i75ZCE9phpTSVC1RKRSx17KeYKG7zroK6rd4FqZyB82cFcsBFgqzNViQXZ2ZTPTJkyiYcFQ7fsMLvqKiBErSds3CCSKMkdTWgwu/rKkQVT5yT63rMOqBrDGWCD2BjB0GKxvYNr7rkbd71wArIQN6LEaffY42At3B3WNsDuAv9+/0M0sxZwn4xtwYxjCyqnRVAxdWJ58Xdc++ADOHj0CH499TF+fPc9zOZzuOfFVJALlgALAudOf4rfvvsX2n1rq1pDAr3nFqyM+AopBsL7Dof++hf88M47+OjvT8F3l9WWYFNNANDM2ujcHWYGCUOlAAJGNO7AKk5URdQtLmFtcwPfv/0WTj19HE3botlYHxaRUt2qMBQFqWxrpYYucH39is8shFuhYumfjmczHLj5EP771Vl41yOkWZCpl7GTh1rpsBzB4zU4SYPrI5PAMQ2tqBxJwB3nTn0CSAhNMywl7nut3tOhVrd2XFoABIPReCn/Od3pyiDajfVx4EDVijWV8tUNmpWopQrJyP+ZkV+lA8oRxne5TjOtVTkLrj4JZcESVt6opHgEjLvOWNPY65DXLCzKlfV/LF2akFSxEStSL/G83Iq5yq7UOC3atn0jLBa7P83ms3US9wIQCa+WAEAkxag6Iq36P55TOoP0ZhUpx4g9jiAYGZ7Z2dl5m/GpSL61tfV81y0fk9RIGlbwGL5NED0pFbHyFKUK2NWDyxLgcxcuXHgaQGC5fRw4cOC+3W73SN/1h1zeRq5GJTQIUTPyohod5N+Xe+VzITRd09jnZHhje3v7ZMrK/wDqqUTp/GDnygAAAABJRU5ErkJggg==\" alt=\"\" width=\"16\" height=\"16\">\n      <span class=\"brand-name\">CodeChat</span>\n      <nav class=\"brand-links\" aria-label=\"法律信息\">\n        <a href=\"/privacy.html\" target=\"_blank\" rel=\"noopener noreferrer\">隐私</a>\n        <span class=\"dot\" aria-hidden=\"true\"></span>\n        <a href=\"/privacy.html#terms\" target=\"_blank\" rel=\"noopener noreferrer\">条款</a>\n        <span class=\"dot\" aria-hidden=\"true\"></span>\n        <a href=\"/privacy-children.html\" target=\"_blank\" rel=\"noopener noreferrer\">儿童</a>\n      </nav>\n    </div>\n  </div>\n</div>\n\n";

  /* 白色主题覆盖：原页面是深色，2FA 卡片是白色，放一起会割裂。
     只换 CSS 变量的值，结构和逻辑一行不动。 */
  var LIGHT = [
    /* ★★★ 2026-12-12【双主题分工，这是唯一正确的模型】
          · 官网 / 社区页（深色站点）→ 深色（CAP_CSS 默认值，不动）
          · 扩展内部（设置页等白底）→ 浅色（本层覆盖）

       用户两次投诉方向相反，但说的是两件不同的事：
          「插件内的主题应该是浅色！原来就是浅色啊！」  ← 扩展
          「官网的人机验证窗口为什么是白色的！应该是深色！！！」 ← 官网
       所以不能全局一刀切。本层**只在宿主设 __cc2faLight=true 时生效**。

       令牌与 twofa-setup-ui.js 严格同源（那份是扩展浅色的权威来源）：
         bg #ffffff  surface #ffffff  text #1d1d1f(16.8:1)
         text2 #6e6e73(5.6:1)  text3 #75757a(4.6:1)  accent #0071e3(4.7:1)
       原先的 #00b8a3 在白底上只有 2.50:1，不能用。 */
    ':host{',
    '--bg:#ffffff;--surface:#ffffff;--surface-2:#f5f5f7;--surface-3:#ececf0;',
    '--line:rgba(0,0,0,.07);--line-strong:rgba(0,0,0,.13);',
    '--text:#1d1d1f;--text-2:#6e6e73;--text-3:#75757a;',
    '--accent:#0071e3;--accent-dim:rgba(0,113,227,.10);',
    /* 成功态：深色遮罩上的图形恒用品牌青；白底文字需更深一档（#0f766e = 5.47:1）。 */
    '--ok:#2dd4bf;--ok-ink:#0f766e;',
    '--danger:#d70015;--danger-dim:rgba(215,0,21,.10);',
    /* ★ 必须显式覆盖 color：CAP_CSS 的 :host{color:#e8edf2} 会穿透 shadow 边界，
       不覆盖就是白底白字，整个弹窗看起来是空的（踩过这个坑）。 */
    'color:#1d1d1f;',
    /* ★★★★★ 2026-12-12【「还是没有圆角」的真正原因 —— 宿主被涂成直角白底】
       这里原来是 `display:block;background:#ffffff;box-sizing:border-box;`。
       :host 是 392×472 的**方形盒子，圆角 0**，而带 16px 圆角的 .panel 在它里面。
       宿主铺了一层不透明白底，正好把 .panel 的圆角整个盖掉 ——
       用户看到的是一块直角白板。

       实测（headless Chrome，getComputedStyle）：
         浅色 :host backgroundColor=rgb(255,255,255) borderRadius=0px
              .panel borderRadius=16px  ← 被盖住，看不见
         深色 :host backgroundColor=rgba(0,0,0,0)   ← 透明，圆角正常

       所以这个 bug 只在浅色主题暴露，也正是用户只在这个弹窗上骂的原因。

       结论：**底色属于 .panel（有圆角），不属于 :host**。
       宿主永远保持透明，两个主题的几何才会完全一致。 */
    'display:block;background:transparent;box-sizing:border-box;',
    'font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif;}',
    /* == 压平嵌套 ==
       apple-design / layout.md / Best practices:
       "Group related items... use negative space, container shapes, or
        separator lines" -- 用**一种**手段分组，不是每种都用一遍。

       ★★★ 2026-12-12 修正：这一段原本混进了 .panel / .frame / .rail 的
       **布局**规则（去圆角、去 padding、去阴影、background:transparent）。
       那是当初为了"嵌入 rjyz-test 页时压平嵌套容器"写的，与配色无关，
       但它被放在 LIGHT 层里 —— 结果只要开浅色主题，卡片就散架：
       没有圆角、没有内边距，标题直接贴在边框上（截图里看得出来）。

       本层现在**只负责颜色令牌**。布局一律交给 CAP_CSS，
       这样深色/浅色两个主题的几何完全一致 —— 换主题不该改变版式。 */

    ':host .frame{background:#ffffff!important;}',

    /* == 留白 ==
       只有一层容器负责 padding，其余靠 margin 建立节奏。
       参考 spacing scale：4 / 8 / 12 / 16 / 20 / 24 */
    /* ★ 关键：原页面 embed 模式给 .panel 设 height:100vh。
       Shadow DOM 里 documentElement 是 shadowRoot，class 'embed' 加不到
       真实 html 上，这条规则失效 —— 布局与 rjyz-test 页不一致，
       getBoundingClientRect 的坐标基准也就不同。
       这里在 :host 上等价复现 embed 的**高度**规则。

       ★ 2026-12-12 修正：原来还有 padding:0!important，
       把 CAP_CSS 的 var(--sp-6) 内边距压成 0，卡片没有留白。
       高度归零、内边距归零是两件事，只保留前者。 */
    ':host{display:block;height:auto;}',
    ':host .panel{margin:0 auto!important;' +
      'display:flex!important;flex-direction:column!important;justify-content:center!important;' +
      'height:auto!important;box-sizing:border-box!important;}',

    ':host .head{margin:0 0 20px!important;}',
    ':host .title{font-size:15.5px!important;font-weight:600!important;' +
      'letter-spacing:-.012em!important;margin:0!important;}',
    ':host .desc{margin:5px 0 0!important;font-size:12.5px!important;line-height:1.5!important;}',
    /* frame 用固定宽高比，内部 bg/puzzle 按 340x212 绝对定位 ——
       必须严格等于这个尺寸，否则刷新按钮和拼图块会错位 */
    /* ★ frame 必须用原始 CSS 的响应式规则（width:340px; max-width:100%）。
       页面自己的 displayW() 用 getBoundingClientRect().width 算拼图比例，
       任何 zoom / scale 都会让「显示宽度」与「原图宽度」对不上，
       拖到正确位置也判不过 —— 这就是「怎么拖都过不去」的原因。 */
    ':host .frame{width:340px!important;max-width:100%!important;height:auto!important;' +
      'aspect-ratio:340/212;margin:0!important;}',


    ':host .rail{margin-top:14px!important;}',
    ':host .status{margin-top:12px!important;font-size:12px!important;line-height:1.5!important;}',

    /* ★ 性能：拖拽期间最容易掉帧的两件事 ——
       拼图块的 drop-shadow（每帧重算阴影）和各类入场动画。
       拖动时关掉，松手后自然恢复。 */
    ':host .rail.dragging .puzzle{filter:none!important;}',
    ':host .rail.dragging *{animation:none!important;transition:none!important;}',
    /* 拼图块用 transform 位移，给它独立合成层，避免整块重绘 */
    ':host .puzzle{will-change:transform;contain:layout paint;}',
    ':host .foot{margin:18px 0 0!important;padding-top:14px!important;' +
      'border-top:1px solid rgba(0,0,0,.06)!important;font-size:11.5px!important;}',
].join(String.fromCharCode(10));

  /**
   * 挂载。
   * @param {HTMLElement} host
   * @param {function} onPass  ({token, expiresIn}) => void
   * @param {function} onFail  (code) => void
   */
  function mount(host, onPass, onFail) {
    if (!host) return null;

    var shadow;
    try {
      shadow = host.shadowRoot || host.attachShadow({ mode: 'open' });
    } catch (e) {
      shadow = host;
    }
    shadow.innerHTML = '';

    var styleEl = document.createElement('style');
    /* ★ 2026-12-12 用户反馈「明明这里对应的是深色主题不是浅色」：
       原来无条件把 LIGHT 追加在 CAP_CSS 之后（同优先级后者胜出），
       弹窗被刷成白底，而设置页底色是 #0a0a0b —— 一块白板嵌在暗色界面里，
       割裂感就是这么来的。

       现在改为 **默认深色**（CAP_CSS 本身就是为深色界面写的），
       白色主题仅在宿主显式设置 window.__cc2faLight = true 时启用。

       ★★★ 2026-12-12 第二次修正（关键）：
       上面这段原来在**模块加载时**就读 root.__cc2faLight。
       但 content.js / settings-security.js 是在**调用 mount 之前**才设开关，
       那时本脚本早已执行完毕 —— 读到的永远是 undefined，
       插件内于是一直是深色，设了也白设。

       改为在 mount() 里实时读，每次挂载都重新判断：
         root.__cc2faLight === true ? 浅色 : 深色
    */
    function _wantLightNow() {
      try { return !!(typeof root !== 'undefined' && root && root.__cc2faLight); }
      catch (e) { return false; }
    }

    /* ★ 2026-12-12 逐属性比对抓到的真实 bug：
       CAP_CSS 的排版基座写在 body{font:14px/1.55 ...} 上 ——
       测试页里组件直接挂在 body 下面，继承得到；
       但在 shadow DOM 里**没有 body 元素**，且继承穿透不了 shadow 边界，
       于是 .title/.status/.foot 的 line-height 全部回退成 normal。
       实测：标题高 21px（测试页 23.25）、页脚高 37px（测试页 38.05）。

       修法：把 body 的排版基座搬进 :host，让组件在两种宿主里都拿到同一套
       字体与行高。只搬排版相关属性，不搬 background/flex 布局
       （:host 的布局由外层容器决定，搬过来会破坏嵌入场景）。 */
    var HOST_TYPO = String.fromCharCode(10) +
      ':host{' + String.fromCharCode(10) +
      '  color:#e8edf2;' + String.fromCharCode(10) +
      '  font:14px/1.55 -apple-system,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;' + String.fromCharCode(10) +
      '  -webkit-font-smoothing:antialiased;' + String.fromCharCode(10) +
      '  text-align:left;' + String.fromCharCode(10) +
      '}' + String.fromCharCode(10) +
      ':host *{box-sizing:border-box}' + String.fromCharCode(10);

    styleEl.textContent = CAP_CSS.split(':root').join(':host') + HOST_TYPO
      + (_wantLightNow() ? (String.fromCharCode(10) + LIGHT) : '');
    shadow.appendChild(styleEl);

    var wrap = document.createElement('div');
    wrap.innerHTML = CAP_BODY;
    shadow.appendChild(wrap);

    /* 影子 document：DOM 查询重定向到 shadowRoot */
    var _shadowDoc = Object.create(document);
    _shadowDoc.getElementById = function (id) {
      try { return shadow.querySelector('#' + (window.CSS && CSS.escape ? CSS.escape(id) : id)); }
      catch (e) { return null; }
    };
    _shadowDoc.querySelector = function (sel) {
      try { return shadow.querySelector(sel); } catch (e) { return null; }
    };
    _shadowDoc.querySelectorAll = function (sel) {
      try { return shadow.querySelectorAll(sel); } catch (e) { return []; }
    };
    try {
      Object.defineProperty(_shadowDoc, 'body', { value: shadow });
      Object.defineProperty(_shadowDoc, 'documentElement', { value: shadow });
    } catch (e) {}

    (function (document, window, location, localStorage, fetch, __ccCapPass, __ccCapFail) {
      
      (function () {
        'use strict';
      
        var frame = document.getElementById('frame');
        var bgSlot = document.getElementById('bgSlot');
        var puzzleSlot = document.getElementById('puzzleSlot');
        var rail = document.getElementById('rail');
        var fill = document.getElementById('fill');
        var knob = document.getElementById('knob');
        var railText = document.getElementById('railText');
        var dbgEl = document.getElementById('dbg');
        var statusEl = document.getElementById('status');
      
        /* 把失败原因原样显示出来（仅测试版服务端会下发） */
        function showDbg(){}
        function clearDbg() {
          if (!dbgEl) return;
          dbgEl.className = 'dbg';
          dbgEl.textContent = '';
        }
        var statusText = document.getElementById('statusText');
        var resultEl = document.getElementById('result');
        var cooldownEl = document.getElementById('cooldown');
        var attemptsEl = document.getElementById('attempts');
        var feedbackEl = document.getElementById('feedback');
        var fbIconEl = document.getElementById('fbIcon');
        var btnRefresh = document.getElementById('btnRefresh');
      
        /* embed 模式：被 iframe 嵌入时把结果回传父页面 */
        var _qs = new URLSearchParams(location.search);
        var _embed = true;
        var _scene = 'login';
        if (_embed) {
          try {
            document.documentElement.classList.add('embed');
            var st = document.createElement('style');
            /* ★ 2026-12-12 用户反馈「浮层没有出场动画！」：
               这里原来有一条规则把 .panel / .head / .frame / .rail / .status
               的 animation 全部写成 none !important，
               把组件自带的 ccEnter（淡入上浮）和 ccFadeUp（内容递延，
               40/80/120/160/200ms 分层）全关掉了，弹层是硬切出现的。

               那段注释的理由是「iframe 内再淡入一次会变成两套动效叠加」，
               但现在弹层**不再用 iframe**（内联挂载到 shadow DOM），
               外面没有第二套动效，这条规则纯属自残，已删除。

               embed 只负责一件事：让底色透明，把遮罩露出来。 */
            st.textContent =
              '.embed html,.embed body{background:transparent !important;padding:0 !important;margin:0 !important}' +
              '.embed .panel{margin:0 auto;box-sizing:border-box}';
            document.head.appendChild(st);
          } catch (e) {}
        }
      
        /* ★ 上传前单调化：服务端要求 t 严格递增，
           采集端可能因同毫秒触发产生相等值 —— 在这里统一修掉，
           而不是去放宽服务端判据（那样等于开绕过口）。 */
        function __ccMonotonizePayload(p) {
          try {
            if (p && Array.isArray(p.trail)) {
              for (var i = 1; i < p.trail.length; i++) {
                var prev = p.trail[i - 1], cur = p.trail[i];
                if (cur && prev && Number(cur.t) <= Number(prev.t)) {
                  cur.t = Number(prev.t) + 0.01;
                }
              }
            }
          } catch (e) {}
          return p;
        }
      
        var S = {
          id: '', imgW: 340, size: 48,
          dragging: false, startX: 0, offset: 0,
          trail: [], t0: 0, ready: false, locked: false,
          /* 设备类型：由【实际触发的输入事件】决定，而不是「设备支持什么」。
             否则带触摸屏的笔记本用鼠标拖动会被误判成 touch，阈值走错档。 */
          device: '',
          /* ★ 事件元数据（报告第 2 条：按压释放时刻 + 事件序列完整性）
             与 tr 配合：tr 证明事件真实，这些证明序列自洽 */
          evMeta: { downT: 0, upT: 0, btn: -1, ptrType: '', moves: 0, downs: 0, ups: 0 }
        };
      
      
        /* 对勾与红叉的路径 */
        /* 苹果 SF Symbols 风格：90° 转折、短臂:长臂 = 1:2.1、圆端点 */
        var ICON_OK = '<svg viewBox="0 0 24 24" aria-hidden="true">' +
          '<path d="M4.2 12.9 L9.6 18.3 L20 6.4"/></svg>';
        var ICON_FAIL = '<svg viewBox="0 0 24 24" aria-hidden="true">' +
          '<path d="M6.4 6.4 L17.6 17.6"/><path d="M17.6 6.4 L6.4 17.6"/></svg>';
      
        var ICON_SPIN = '<svg viewBox="0 0 24 24"><path d="M12 3a9 9 0 1 0 9 9"/></svg>';
      
        /* 统一的状态切换：旧图标淡出 → 换内容 → 新图标淡入。
           全程只用一个图标容器，避免生硬替换。 */
        function _setFeedback(cls, icon) {
          if (!fbIconEl || !feedbackEl) return;
          var had = feedbackEl.classList.contains('show');
          if (!had) {
            /* 首次出现：直接铺开，不做淡出 */
            fbIconEl.innerHTML = icon;
            feedbackEl.className = 'feedback ' + cls;
            void feedbackEl.offsetWidth;
            feedbackEl.classList.add('show');
            return;
          }
          fbIconEl.style.opacity = '0';
          setTimeout(function () {
            fbIconEl.innerHTML = icon;
            feedbackEl.className = 'feedback ' + cls;
            void feedbackEl.offsetWidth;
            feedbackEl.classList.add('show');
            fbIconEl.style.opacity = '';
          }, 130);
        }
      
        function showVerifying() { _setFeedback('loading', ICON_SPIN); }
        /* ══════ 音效 ══════
           真实苹果系统音效（从用户提供的音效库 30~32s 提取），
           base64 内联，无额外网络请求。
           成功：明亮上行短音；失败：低沉下行短音。 */
        var _audioCtx = null;
        var _sndBuf = { ok: null, ng: null };
      
        function _b64ToBytes(b64) {
          var bin = atob(b64), len = bin.length, buf = new Uint8Array(len);
          for (var i = 0; i < len; i++) buf[i] = bin.charCodeAt(i);
          return buf;
        }
      
        function _ensureAudio() {
          if (_audioCtx) return _audioCtx;
          try {
            var AC = window.AudioContext || window.webkitAudioContext;
            if (!AC) return null;
            _audioCtx = new AC();
            [['ok', CC_SND_OK], ['ng', CC_SND_NG]].forEach(function (pair) {
              try {
                var bytes = _b64ToBytes(pair[1]);
                _audioCtx.decodeAudioData(bytes.buffer.slice(0), function (buf) {
                  _sndBuf[pair[0]] = buf;
                }, function () {});
              } catch (e) {}
            });
          } catch (e) { _audioCtx = null; }
          return _audioCtx;
        }
      
        function _playSnd(kind) {
          var ctx = _ensureAudio();
          if (!ctx || !_sndBuf[kind]) return;
          try {
            if (ctx.state === 'suspended') ctx.resume();
            var src = ctx.createBufferSource();
            var gain = ctx.createGain();
            src.buffer = _sndBuf[kind];
            gain.gain.value = 0.35;   /* 验证场景不该突兀 */
            src.connect(gain);
            gain.connect(ctx.destination);
            src.start(0);
          } catch (e) {}
        }
      
        function showFeedback(ok) {
          _setFeedback(ok ? 'ok' : 'fail', ok ? ICON_OK : ICON_FAIL);
          _playSnd(ok ? 'ok' : 'ng');
        }
      
        function hideFeedback() {
          feedbackEl.className = 'feedback';
          fbIconEl.innerHTML = '';
          fbIconEl.style.opacity = '';
          frame.classList.remove('shake');
        }
      
        function setStatus(text, kind) {
          if (kind !== 'loading') setLoading(false);
          statusText.textContent = text;
          statusEl.className = 'status' + (kind ? ' ' + kind : '');
        }
      
        function setRail(cls) {
          rail.className = 'rail' + (cls ? ' ' + cls : '');
        }
      
        /* 图片实际显示宽度（响应式） */
        function displayW() {
          /* ★ 必须取内容宽度（不含左右各 1px 边框）。
             背景 img 与拼图块都铺在内容盒里，
             用 getBoundingClientRect().width 会多算 2px 边框，
             导致 ratio 与实际渲染缩放不一致（实测 0.9059 vs 0.9000）。
             这点偏差随容器变窄会放大，统一到 clientWidth 才同源。 */
          return frame.clientWidth || frame.getBoundingClientRect().width;
        }
      
        /* 加载态开关：计算期间给出明确反馈，且不让用户重复操作 */
        function setLoading(on) {
          try {
            knob.classList.toggle('loading', !!on);
            var btn = document.getElementById('btnRefresh');
            if (btn) btn.disabled = !!on;
            if (railText) railText.textContent = on ? '正在验证' : '向右拖动滑块';
            if (!on) statusEl.classList.remove('loading');
          } catch (e) {}
        }
      
        function railRange() {
          return rail.getBoundingClientRect().width - knob.offsetWidth - 8;
        }
      
        function moveTo(dx) {
          var range = railRange();
          if (dx < 0) dx = 0;
          if (dx > range) dx = range;
          S.offset = dx;
          knob.style.transform = 'translateX(' + dx + 'px)';
          fill.style.width = (dx + 4) + 'px';
      
          /* ★ 不均匀配速：拼图位置 = f(滑块进度)，非线性 */
          var ratio = displayW() / S.imgW;
          var u = range > 0 ? (dx / range) : 0;
          var cx = _imgXFromU(u, S.imgW, S.size) * ratio;
          /* 图片左边缘 = 中心 - 半块宽 */
          puzzleSlot.style.transform = 'translate(' + (cx - (S.size / 2) * ratio) + 'px, 0px)';
        }
      
        function resetRail() {
          S.offset = 0;
          knob.style.transform = 'translateX(0)';
          fill.style.width = '0';
          railText.style.opacity = '1';
          setRail('');
        }
      
        function load() {
          S.ready = false;
          S.locked = false;
          S.dragging = false;     /* ★ 自动刷新/冷却重载时清掉拖动标记，避免 mouseup 误提交 */
          S.trail = [];
          resetRail();
          setStatus('正在加载', '');
          resultEl.classList.remove('show');
          cooldownEl.classList.remove('show');
          hideFeedback();
          knob.classList.add('loading');
      
          /* 设备类型影响 PoW 难度（触屏 17 / 桌面 19），随发题一起上报 */
          var _isTouch = (('ontouchstart' in window) && navigator.maxTouchPoints > 0);
          fetch('/api/captcha/slider?scene=' + encodeURIComponent(_scene) + '&device=' + (_isTouch ? 'touch' : 'mouse'), { credentials: 'include' })
            .then(function (r) { return r.json(); })
            .then(function (d) {
              knob.classList.remove('loading');
              if (!d || !d.success) {
                setStatus((d && d.msg) || '加载失败', 'fail');
                if (d && d.retryAfter) showCooldown(d.retryAfter);
                return;
              }
              S.id = d.id;
              S.pow = d.pow || null;   /* ★ 每题的 PoW 参数 */
              S.map = (Array.isArray(d.m) && d.m.length >= 3)
                ? { k: d.m[0], a: d.m[1], phi: d.m[2] } : null;
              S.powNonce = null;
              /* 换题重置事件元数据，避免上一题的计数带入本题 */
              try {
                S.evMeta = { downT: 0, upT: 0, btn: -1, ptrType: '', moves: 0, downs: 0, ups: 0 };
              } catch (e) {}
              S.imgW = d.W;
              S.size = d.size;
              /* 换图过渡：新图淡入，避免硬切 */
              try {
                frame.classList.add('swapped');
                setTimeout(function () { frame.classList.remove('swapped'); }, 240);
              } catch (eSw) {}
              /* ★ 两张 webp：背景（含缺口）+ 拼图块 */
              if (/^data:image\//.test(String(d.bg))) {
                bgSlot.innerHTML = '<img src="' + d.bg + '" alt="" draggable="false">';
                puzzleSlot.innerHTML = '<img src="' + d.puzzle + '" alt="" draggable="false">';
              } else {
                bgSlot.innerHTML = d.bg;
                puzzleSlot.innerHTML = d.puzzle;
              }
              /* 拼图块图本身已含纵向位置（整幅高度），只需贴顶并水平归零 */
              S.halfW = d.size / 2;
              puzzleSlot.style.transform = 'translate(0px, 0px)';
              puzzleSlot.style.width = '';
              S.ready = true;
              setStatus('拖动滑块完成拼图', '');
              _applyAttempts(d);
            })
            .catch(function (e) {
              knob.classList.remove('loading');
              setStatus('网络错误', 'fail');
            });
        }
      
        /* ★ 豆包第 3 条：唯一的次数展示入口。
           服务端在创建/成功/失败响应里都带 attempts，前端只认它，
           不再各自 setTextContent，避免口径分叉。 */
        function _applyAttempts(d) {
          if (!d || d.attempts == null) return;
          var left = Number(d.attempts);
          if (!isFinite(left)) return;
          left = Math.max(0, left);
          var max = (d.max != null) ? Number(d.max) : 3;
          attemptsEl.textContent = '剩余 ' + left + ' 次';
          /* 次数耗尽且服务端允许冷却 → 直接进入冷却态，不等用户再拖一次 */
          if (left <= 0 && d.blocked && d.retryAfter > 0) {
            showCooldown(d.retryAfter);
            return;
          }
          /* 无冷却模式（测评期）：剩余 0 也要说清楚还能继续试，不然自相矛盾 */
          if (left <= 0 && d.cooldown === false) {
            attemptsEl.textContent = '剩余 0 次（冷却已关闭，可继续）';
          }
          if (left > 0) { try { hideCooldown(); } catch (e) {} }
        }
      
        /* ══════ PoW 求解 ══════
           找 nonce 使 sha256(chall + ':' + nonce) 的前导零 bit 数 ≥ diff。
           用 Web Crypto 并行分批，避免逐次 await 的微任务开销。 */
        function _leadZeroBits(buf) {
          var bits = 0;
          for (var i = 0; i < buf.length; i++) {
            var b = buf[i];
            if (b === 0) { bits += 8; continue; }
            var v = b, c = 0;
            while ((v & 0x80) === 0) { c++; v = (v << 1) & 0xff; }
            bits += c;
            break;
          }
          return bits;
        }
      
        /* ★ 纯 JS SHA-256（同步）：实测比 crypto.subtle 快 3~4 倍。
           WebCrypto 每次 digest 都建 Promise，2^14 次要 2.6 秒；
           纯 JS 同样工作量只要 1.1 秒，diff=14 求解约 0.7 秒。 */
        /* 苹果系统音效（base64 mp3） */
        var CC_SND_OK = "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6tX9T657u3//9lGI6gMckC0ouhz/4usQ9/Z//+usJEAAAcxgHWroDzqi3I6OgQYXh2/1XvIP7u9IZPBy//tSxA+BChj7KaV2S4FKHyRkXlFwtpUAARB6WKnGA9BoDNLgCV273ef///7/1jXNf//t/VoqX////pkwB2ggQts//+3//6MgQCgCqWwDZFEKd9BUMmXy4l3CJZG3MvV2Mvs8LSlKi0JiUGH2IAdZCxQWCYBtQfuV3N//////8Y0t//7KvfXRvWorv1f//6zg+wCII55cFv/6qsAAQAlAKJXAF3YfekaSBmYA5EAkPxuOW88HSdd1HWW0IwNBguGmf1GSQtA0C0BCw7kQ5L7Hf///+1LEG4EKOPkhIvaLgSwfJLSOzXD///MhcgxWr/+3/6s/b///6li+AwkQUsY//6aqSAMGWAOOZ4A5VhbkRFQOMYQ1ZdOaqvdf09Duu01lcpe4wSD80zl8zQC8DAsj6/VnLHL////1/9Q3Ff/7//63////rnQN/SW//6LpqC9jlFETZgFw3MZSeSHcSkgdTicm0OrMGZvU1MIBAxHEM8cqc2bDEDEAHA2lYut24xXw/////9Ed5CPV/137d++m6q1f7//1keBuoR80//1+2AJ7D//7UsQrA8os+RoD9ouBUiajQFtReCcHsCQBAMigLwRAUE/kXH4l02IsKOKiHrBZMDQDoJCoAxp2CAwSB0BID4IAACEYswghJlp///50NRT///v/zF6n///9R0bgGndlVH////5lGDqiIBzKg7EmYhULDL8Zy6UpyjLV6O4n4w1YZMUsqYCgkYbDedH92aiCKYSgIEACyaTXKW1z/////0hHA9NrX/1/7trc6/9tXf/qWRgYNCTYiYX4QBXCBdU+NYK8AEINMRjSG4pUtybDbZY5//tSxDYBCmT3GiP2i4lAnySoHk1wH5qLL0BQjPMOsDS8WBi/34jdPhv///9f/9g/Yqaurrdlan/+t////6kh0ABhJA///93/+h3U+pU4RMAA8gNuUoXuxRs0DDBY5T0Mev7+an5yeiSywYFhljBxg8CCmbsRuksW+f/////6If9at+6uvs3/ut////7sXgXOVm//s/o///WIHphUpizToiMJDHUVVTUuVK+d/T0Oq4zEUeQuBRgQNZqf5pkcHJgOASpXaq9s5c/////9IXISf///+1LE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Gg7/2yoaTEFNRTMuOTkuNVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVX/+1LEr4AIOPcboNGrgSoe4eQdqXBVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVUxBTUUzLjk5LjVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVf/7UsTHAQjA9wsg0UuBFAmf2BRg4FVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV//tSxKGDwAABpAAAACAAADSAAAAEVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVU=";
        var CC_SND_NG = "SUQzBAAAAAAAI1RTU0UAAAAPAAADTGF2ZjU1LjE0LjEwMQAAAAAAAAAAAAAA//tQwAAAAAAAAAAAAAAAAAAAAAAASW5mbwAAAAcAAAATAAAQUgAZGRkZGSYmJiYmMzMzMzM/Pz8/Pz9MTExMTFlZWVlZZmZmZmZzc3Nzc3N/f39/f4yMjIyMmZmZmZmmpqampqazs7Ozs7+/v7+/zMzMzMzZ2dnZ2dnm5ubm5vPz8/Pz//////9MYXZmNTUuMTQuMTAxAAAAAAAAAAAkAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP/7UMQAA8AAAaQAAAAgAAA0gAAABBOIjhhMx/SKIOKB8i//Znb//KZPZ/FYhhYgPKysxGWpjC3R0sViGHBNnzL6jJg0LfmDXvmjYDCIhNGXTJj///pNDSAABGYDHGdxp/KGLygEDhReSu//pn5PCvTibxKIBiwggDYAUIn6SJwLAMgGAsCYERSQJt1FE/f2HzjtKSB84/8ugm05//8aBEoAApPjDTPV3Xd/eoxK/j8akMjsY5ZmlpVQ8AwqkUHlNV7OjKaYcrkqZ0ZypPlTajH/+1LEXYIIJKaqIxRpgSYNn6WCjOBHhvlxGs0QQyREYsTaiEdoDpMhkBBtplkVGqLkGBcVFWLuYXFdujPpatxxIJ9eyvW0EGpHg8GgGH39HCckyEiGYI7mRT/0yAAyZs2JE2Q7LzDiUawsANMqwsLEDAblWBlwOiAoAE4G4AxsA4wXfFkFwnGJMAYuRYnfh6g+RxuiAEMBs4IADNBij83roRHhFhBQZAXGl//jsC4MhTwfGGKxS//vZOgm5NmyY5YucZMdjFxv/2/y+X0zQuGhcf/7UsR2AAu0lQBVooACTqeptzVAApAnz//6apCTGQCCUmpM4LOqBYZVd+XBZ0iGcpn1a9r4hIfWiXGXsOMDEDBMugaNS7fPyrU1Papssq1hKyJS61ll3W/5z8u5f/ab+cz/fOYY83h9jWO8eZYfrluznS4bpN45V6W3er6p91Ma2/q40v91a7vWuZWt3qN4rV2b3L6KIRyLWK8xKfxrczo6WTW5mVbpb2dBKp3cQq//67K/1cAAIASim9HrlM2cEDW3IQBxEowVOu6JgSwtCX1M//tSxFsAEx09Wb2MgDHPnmhprglyit0IsqsoOFpi2CApzrMiURnqGfzvSYkADOpfO1qDNRRg8TpOfzHrqyHcQ6CBLaLZ1UohsPMjg0rZ+trenUqI9HpamZ3KFYYNChjFzwUUSWPkWkx3//+qIAAAAEpNbH6FJYREilwXEDkWow8INeCiY8m1cBUGmcu6ZrE4OGAYQjSCHAgcUybSYiEYpNceswKBE8Hvs7ryJMpiWGO9cy8SOhykK04sGYshnVTsi3NTfuVnZTOehk5r7zjWX2b/+1LEMoAPiPc9TfCrkayWanWMLTbrlUw6Xc1RAXPg09xAdBlBX+vuW/092t0gMIMpKNpL6pXCVKuuU3Vix0QtYstzcSMEjaJpoMWDnv3ny5Bl2Qd1ixGitVcstUYEh9C9zourmrq9FI0dCS7L+odfbNy9ttWmrwyb7PMcYaooRIPcwywMvUFGMbYvJXvJc//SpGu3Yi1dVUAAAAEDVpenIW7MVjLEjXFQAMCQdMajoNr9oMUAfAoAK4BQkPvm0xILwCKTGwGMbQUw+MAwOggCqf/7UsQcgRAw2Sju8QuBe43n3a4w4lvzAjgp1R4ChBuRMAtS+GrUkaAgrO3a1vPUvGh2LFDQFTBO1CIJkE9DYg/NmHSu5PTT+djrq1q7/2i2Xq5mRrggMp3N/9ft/ogBSbjexuXW7GEiK6cNGQHCs4gWSYgsWkFkyoKkbIpXMBBZIt/azPtQz50A/unaWw2VTVbTKQfa8Ln0f4NJPhOk6PBAooVBUcDSG5Z7AOBQmBRQc1hdrFilH9yvX//9agF8Ds4/aChkGGAOGwuOCQSMAWZP//tSxAoADKh7Kk7x6Ulkk+c1vKEoIYLMwiABDlNYwKUDZNqMWiMVBEVMppwxEBEL1aZuRx/sdjc0kC/tspNQaHeX+e+9uM1ty61E+r73qN55L4YFC6V6380fKQwol4nx+nfIf/+mBAAAAQBL/oBrboJHmBDqYKRj+mUFB/bcJdvzG3cGNjgQnmiEs6hFJvO9qb+9qGr1daBKWJ+f4Pau2V9EGYqWsPteU4qVbjGtzaaUA41A0ERQm9lh96ksS311QAAZbAx+WNNB7J3gMTHRB5H/+1LECIMLmK8w7ekJgYcSpQneGSj/YCIqt0RXgaMie4qsdswMFmBHtOwpOZQ1D9LLYNk9/PPO9HQCg39IqLXjvi8fDMYq3frQ3Xl5m9qd5Lah6DxYSEKnueWW82lv//QgB6U/6dsBbleykzFQCjGcdjipByYUltWFEARMS0Uy0AF8NhMRBoxqQHqjFS1dfuLSNhLQ4dLMA0jU7Bk5M/9Is39N/Iwo0vzvh3N339ICcofeAXMCbjlyVhFTmyV3Xb+2OqUgAAAEo0h+a9405lMmov/7UsQHAQv4lStN6QlBfxLkic09KGomxg0ae4TApEoc/SYZ4OoGxoaF7xXyAqKlr78pJTKItYqg4S0ySUuxKFj+eoceunM30Wscw1X0ooP7pzwEImPG3CJxbpWOx37r3d9tv//6v6wLwCvjjIQuCXbVOZMNZjGWmNYWG0jADVM2GGbvA9WrGECA9ELY5O+zwQ3cytX2IJ1MVcLI6A9M8B2Z8QI9JY23nt/5fTWP8Ra/F/uab5r4uxY6AWHgTDxgYFLL///ZuqUgAAGLLQoOfUnk//tSxAUBCiCNL03laUFFCyRJviTgyVTsBMVDjHFM/fCBICw0WuLLDaplhRvRl8qHtbDt/cpqboTQkUW2agZX+LvUqYRu2W9jfbEtmdzT9B0TE4mS96tS3f//3+ghYQu2sIiygoF2QHIFpgEBHUmqZGAY8Ck+UORihAAJ2L7SdLnGLAE02yTH+Q0QmSBg21etAkaDeFl3KhIF3BpRgUGICpGOFjttDdTjFf93FuZVIAAw+WRJ//+0o460kDESO53VKJT2WqErORBi0AE02V03z9L/+1LEEYAKbH01TWFpYT8PZMm9LShlUxyuyvtS3sQxWPBiaHoVG2ZbdW27hdkW9XSJBAkWJvcpd5Cx5nq/D7v7/X////0hXCGPMYiIwh1Vtk1SYYdGLXAQPT7l7ug7gAwi5yoGM9rMiOfyQ1Zvd+3uIjAaXXKO8yAXLZ2N2slc45kZ1lzNnrHpExSHwsPMv1zxqz/6tSqAAAgG7E4Nf2sgwUAVDHQL7HViio2sWmwc/FwDgqJjUkSntMyoYp/5UtVQd5OWtkQgPpd1zosY61Kjs//7UsQdgAp8jStM6WlBNhGl6ZyhKM203wx/73I2HwcNg4YYVahxjEqK//Gt/9JAICIO6uQfvKMg0NXj7GAe0wJzZtAlLHyZUtDRwWZNTs0eFmU73/ajuxmlO5D8BI35740iEf80RjKpIZv3Q4GBYOlXhFt0ej0+y33f8vUwICQ/gj9zCR44xHgbADDgECjpJlQoXzkhOp09nWYsbsFkJ7t6ctVsqzoWMKYuVCUDTrjiKGIKqzO1QNJTrP5/jNosWFyQGY5DWg89v//7/1y8ALRI//tSxCqACjSPKy1hCWFBiiRNnbzgGNyzDR0CC87eGhKYqLmRt8gL4vssGZ8/pnlvAKEmWVAYgxV90ZHmjfnYSs+0BiFBmJSCmfYtGm3urAwdDC0LYD4cDDylVE2dKjdHu+sQADApLQN/1i1QQ6RtZBBk8BtkQ/AVSmEWgLPciFHrkVxP3wWUdNQGxtrjMQZyr0NOkTkBZcutbhcyaFAClh5twweE3N///+v//XK0IWNrZZEHct0zop1rdgIVP1zRSk98BQAnpy/IQgP08f96QFf/+1LEN4AJTGMtTOVHAVITaTWHtS6QMR5MGsukqoRkK4KukmmZupdSNeig6J66S1Ok1b1ujn2epghjipK1vY3///R//9RAAEbYbGt1EXQI7RSc81d4YEn/JCwpZl60DAYYwAUUGRXMbhANGv5Gb1Bv9/H1KYzX7yWDB7+YtV6cw095vhxgCIRcmxg1gnEJ9a0hdBMj//T2oo6ABAOSITb7Ss+MSpUTsmxKBEDHveulh6ZBRR0DtKWMSMD4ENXpNWmrVJAeCao4gxBGb/7jwRDylP/7UsRGAAqQcSTtbWlBPwulHZys4BwggAwOeWcQQINE5GahRhhDv///pu//+ioIAEMUAS2yT95bpDGRPCByZxKIfSUKalMSsQIqgUeixikhiMvvIsmjxZIMHr/uJ04eRhOfIjBObUcIjwgw4gaOUWOCrSYpnX+r/9n2f//6ABApxsPfvURFEKcKi5KYC5E4zuRMNpofCwo54WWNIAjFEdodXK7u9/cmXvYf6dlICpGftm3w7p0y7l1VDf59r4urpG3nZtT1x7v/Z//2f/d2dFVN//tSxFGACehPLaxlJwFHkuTdrS0oAMAQuXVxv8/kvVy80yoaODROVdLM5IFIBpq7VGAUzs/3nj//lGbLKRNEmBTma1tBrz88xD29T161PfiFckHfp9tH/++v2f///qACAuFtpITetygh9TywKqIBk2UhUhT6XIZjGCzswNtB0WHhOWVnq6d7VUU7DBPOZvVjS3XJiqcf/ftXMSNgIrBZyAKfe8edU8kV9f93//1f//UqSACPxyfY0WCcFFw2PzHhA2FWLWtZghQ0wGJF2cv0VAD/+1LEXoAJUJczrGUJYUaM5CmNvOAwAYA0040DKGE45iREwMo0p4Vm3MgkzNvevmkkbV/qIJiolrT+z+hXG/xtv/maamjUBLbZI2JbPlDXNWES4qABBkQbXAiiC8pOf392YC87TztNIobDTF24+LA6Vi1P9fRbIr/bdb+z+n//1//rBiDYQ1n2At38gInVQEWQSG7upAeH6tSsv6flEgFZvEQ63FkMfq0d3///x2zV/9/9egAACA1I3G9RgIOZRcKoCZVQAQrEqyRpV08oe7JU1//7UsRuAAnIaRRM7ecA+wsn9PWs5u79f/5L+Wf6Pyz0ftz363emTEFNRTMuOTkuNaqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq//tSxIWABihPLaWwpyC6BWFoJKSQqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqo=";
      
        var _SHA_K = new Uint32Array([
          0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
          0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
          0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
          0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
          0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
          0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
          0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
          0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2
        ]);
        function _sha256bytes(msg) {
          var len = msg.length, bitLen = len * 8;
          var pad = ((len + 9 + 63) >> 6) << 6;
          var buf = new Uint8Array(pad);
          buf.set(msg); buf[len] = 0x80;
          var dv = new DataView(buf.buffer);
          dv.setUint32(pad - 8, Math.floor(bitLen / 0x100000000));
          dv.setUint32(pad - 4, bitLen >>> 0);
          var h0=0x6a09e667,h1=0xbb67ae85,h2=0x3c6ef372,h3=0xa54ff53a,h4=0x510e527f,h5=0x9b05688c,h6=0x1f83d9ab,h7=0x5be0cd19;
          var w = new Uint32Array(64);
          for (var off = 0; off < pad; off += 64) {
            for (var i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4);
            for (var i = 16; i < 64; i++) {
              var s0 = ((w[i-15]>>>7)|(w[i-15]<<25)) ^ ((w[i-15]>>>18)|(w[i-15]<<14)) ^ (w[i-15]>>>3);
              var s1 = ((w[i-2]>>>17)|(w[i-2]<<15)) ^ ((w[i-2]>>>19)|(w[i-2]<<13)) ^ (w[i-2]>>>10);
              w[i] = (w[i-16] + s0 + w[i-7] + s1) >>> 0;
            }
            var a=h0,b=h1,c=h2,d=h3,e=h4,f=h5,g=h6,hh=h7;
            for (var i = 0; i < 64; i++) {
              var S1 = ((e>>>6)|(e<<26)) ^ ((e>>>11)|(e<<21)) ^ ((e>>>25)|(e<<7));
              var ch = (e & f) ^ (~e & g);
              var t1 = (hh + S1 + ch + _SHA_K[i] + w[i]) >>> 0;
              var S0 = ((a>>>2)|(a<<30)) ^ ((a>>>13)|(a<<19)) ^ ((a>>>22)|(a<<10));
              var maj = (a & b) ^ (a & c) ^ (b & c);
              var t2 = (S0 + maj) >>> 0;
              hh=g;g=f;f=e;e=(d+t1)>>>0;d=c;c=b;b=a;a=(t1+t2)>>>0;
            }
            h0=(h0+a)>>>0;h1=(h1+b)>>>0;h2=(h2+c)>>>0;h3=(h3+d)>>>0;h4=(h4+e)>>>0;h5=(h5+f)>>>0;h6=(h6+g)>>>0;h7=(h7+hh)>>>0;
          }
          return [h0,h1,h2,h3,h4,h5,h6,h7];
        }
        function _lzbWords(w) {
          var bits = 0;
          for (var i = 0; i < w.length; i++) {
            if (w[i] === 0) { bits += 32; continue; }
            bits += Math.clz32(w[i]); break;
          }
          return bits;
        }
      
        /* 性能优化：前缀只编码一次，每轮只写入 nonce 的十进制数字。
           原实现每轮都要 chall + ':' + nonce 拼串再 TextEncoder.encode，
           实测有 2 倍以上差距。 */
        function solvePow(chall, diff) {
          var enc = new TextEncoder();
          var pre = enc.encode(chall + ':');
          var base = pre.length;
          var buf = new Uint8Array(base + 16);
          buf.set(pre, 0);
          var MAX = 8000000;
          for (var nonce = 0; nonce < MAX; nonce++) {
            var ds = '' + nonce;
            var dl = ds.length;
            for (var i = 0; i < dl; i++) buf[base + i] = ds.charCodeAt(i);
            var words = _sha256bytes(buf.subarray(0, base + dl));
            if (_lzbWords(words) >= diff) return nonce;
          }
          throw new Error('pow_timeout');
        }
      
        /* ★ PoW 放入 Web Worker：主线程不再被阻塞，动画能正常跑。
           Worker 源码直接由上面三个函数生成，避免出现第二份实现。 */
        var _powWorker = null;
        function _getPowWorker() {
          if (_powWorker) return _powWorker;
          try {
            var src =
              'var _SHA_K=new Uint32Array(' + JSON.stringify(Array.prototype.slice.call(_SHA_K)) + ');' +
              _sha256bytes.toString() + '\n' +
              _lzbWords.toString() + '\n' +
              solvePow.toString() + '\n' +
              'self.onmessage=function(e){try{self.postMessage({ok:1,n:solvePow(e.data.chall,e.data.diff)});}' +
              'catch(err){self.postMessage({ok:0,e:String(err)});}};';
            var url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
            _powWorker = new Worker(url);
          } catch (e) {
            _powWorker = null;
          }
          return _powWorker;
        }
      
        /* 异步求解：优先 Worker，失败则分片让出主线程 */
        function solvePowAsync(chall, diff) {
          return new Promise(function (resolve, reject) {
            var w = _getPowWorker();
            if (w) {
              var done = false;
              var timer = setTimeout(function () {
                if (done) return;
                done = true;
                try { w.terminate(); } catch (e) {}
                _powWorker = null;
                _solvePowChunked(chall, diff).then(resolve, reject);
              }, 30000);
              w.onmessage = function (ev) {
                if (done) return;
                done = true;
                clearTimeout(timer);
                var d = ev.data || {};
                if (d.ok) resolve(d.n); else reject(new Error(d.e || 'pow_fail'));
              };
              w.onerror = function () {
                if (done) return;
                done = true;
                clearTimeout(timer);
                _powWorker = null;
                _solvePowChunked(chall, diff).then(resolve, reject);
              };
              w.postMessage({ chall: chall, diff: diff });
              return;
            }
            _solvePowChunked(chall, diff).then(resolve, reject);
          });
        }
      
        /* 退化路径：每 2 万次让出一帧，保证界面不卡死 */
        function _solvePowChunked(chall, diff) {
          return new Promise(function (resolve, reject) {
            var enc = new TextEncoder();
            var nonce = 0, MAX = 8000000, CHUNK = 20000;
            function step() {
              var end = Math.min(nonce + CHUNK, MAX);
              while (nonce < end) {
                var words = _sha256bytes(enc.encode(chall + ':' + nonce));
                if (_lzbWords(words) >= diff) { resolve(nonce); return; }
                nonce++;
              }
              if (nonce >= MAX) { reject(new Error('pow_timeout')); return; }
              setTimeout(step, 0);
            }
            step();
          });
        }
      
        /* ══════ 不均匀配速映射 ══════
           服务端每题下发一个数字数组 [k,a,phi]，拼图位置 = f(滑块进度)。
           f 单调递增但非线性：滑块匀速时拼图变速，两者不再等比例。
           服务端保存同一份参数，验证时重算比对。 */
        function _mapT(u, k, a, phi) {
          if (u <= 0) return 0;
          if (u >= 1) return 1;
          var raw = Math.pow(u, k) * (1 + a * Math.sin(Math.PI * u * 1.6 + phi));
          var end = 1 * (1 + a * Math.sin(Math.PI * 1.6 + phi));
          return end > 0 ? raw / end : raw;
        }
      
        /* u ∈ [0,1] → 图片 x（拼图中心，图片像素坐标） */
        function _imgXFromU(u, W, size) {
          var m = S.map;
          if (!m) return u * (W - size) + size / 2;   /* 无映射退回线性 */
          var t = _mapT(Math.max(0, Math.min(1, u)), m.k, m.a, m.phi);
          return t * (W - size) + size / 2;
        }
      
        function showCooldown(sec) {
          cooldownEl.textContent = '失败次数过多，请 ' + sec + ' 秒后重试';
          cooldownEl.classList.add('show');
          S.locked = true;
        }
      
        /* ── 拖动 ── */
        function onDown(clientX, clientY, source, meta) {
          /* 预热音频：浏览器只允许在用户手势中创建 AudioContext */
          try { _ensureAudio(); if (_audioCtx && _audioCtx.state === 'suspended') _audioCtx.resume(); } catch (e) {}
          /* 拖动中给滑轨加类，用于前沿柔光 */
          try { rail.classList.add('dragging'); } catch (e) {}
          try {
            var M = S.evMeta;
            M.downT = performance.now();
            /* ★ 每次按下重置全部计数：一次拖动只应有 1 次按下、1 次抬起。
               之前 downs 只增不清零，导致第二次拖动起 permanent 被判异常。 */
            M.ups = 0;
            M.moves = 0;
            M.downs = 1;
            if (meta) { M.btn = (meta.btn == null ? -1 : meta.btn); M.ptrType = String(meta.ptrType || ''); }
          } catch (e) {}
          if (!S.ready || S.locked) return;
          S.dragging = true;
      
          /* ★ 用真实事件来源判定设备，而不是嗅探设备能力 */
          S.device = (source === 'touch') ? 'touch' : 'mouse';
          S.startX = clientX;
          S.startY = (typeof clientY === 'number') ? clientY : null;
          S.trail = [];
          S.t0 = performance.now();
          /* ★ 起点必须也带 tr：服务端按「缺 tr = 可疑」判，
             这里漏一个字段会让整条真实轨迹在第一个点就被硬否决
             （线上事故：所有人机验证 100% 过不了）。
             onDown 本身来自真实事件，所以 tr 取 1。 */
          S.trail.push({ t: 0, x: 0, y: 0, tr: 1 });
          railText.style.opacity = '0';
        }
      
        function onMove(clientX, clientY, trusted) {
          if (!S.dragging || !S.ready) return;
          try { S.evMeta.moves++; } catch (e) {}
          var dx = clientX - S.startX;
          moveTo(dx);
          var range = railRange();
          /* ★ 与提交口径一致：用非线性映射，而不是线性插值 */
          var uNow = range > 0 ? (dx / range) : 0;
          var imgX = _imgXFromU(uNow, S.imgW, S.size);
          pushTrail(imgX, clientY, trusted);
        }
      
        /* 统一采样：触屏事件稀疏时也保证有足够的点 */
        function pushTrail(imgX, clientY, trusted) {
          var t = Math.round(performance.now() - S.t0);
          var x = Math.round(imgX * 10) / 10;
          /* 真实纵向偏移：手指/鼠标相对起点的位移，不再用随机数伪造 */
          var y = 0;
          if (S.startY != null && typeof clientY === 'number') {
            y = Math.round((clientY - S.startY) * 10) / 10;
          }
          var last = S.trail[S.trail.length - 1];
          if (last && last.x === x && last.y === y && (t - last.t) < 8) return;
          /* ★ tr：该采样点是否来自真实用户事件（浏览器内核保证，JS 无法伪造） */
          /* ★ 保证 t 严格递增：同一毫秒内多个事件时，最后一个至少 +0.01ms。
             服务端按「时间必须递增」判机器，等值时间戳会被误判（线上已发生）。 */
          try {
            var _last = S.trail[S.trail.length - 1];
            if (_last && t <= _last.t) t = _last.t + 0.01;
          } catch (eT) {}
          S.trail.push({ t: t, x: x, y: y, tr: (trusted === false ? 0 : 1) });
        }
      
        function onUp() {
          if (!S.dragging) return;
          S.dragging = false;
          try { rail.classList.remove('dragging'); } catch (e) {}
          try { S.evMeta.upT = performance.now(); S.evMeta.ups++; } catch (e) {}
          /* ★ 触屏 touchend 常丢掉最后一个位置：补一个终点样本，
             否则横向终点与提交时算出的 x 不一致，机器无法判定"终点一致性" */
          try {
            if (S.ready && S.trail.length) {
              var range0 = railRange();
              var u0 = range0 > 0 ? (S.offset / range0) : 0;
              var imgX0 = _imgXFromU(u0, S.imgW, S.size);   /* ★ 同一口径 */
              pushTrail(imgX0, null, S.trustedDown);
            }
          } catch (eEnd) {}
          /* ★ 轨迹不足（几乎没拖动就松手）：必须回弹，否则滑块卡在原地 */
          if (!S.ready || S.trail.length < 2) {
            resetRail();
            if (S.ready) setStatus('拖动滑块完成拼图', '');
            return;
          }
          submit();
        }
      
        knob.addEventListener('mousedown', function (e) {
          e.preventDefault();
          S.trustedDown = (e.isTrusted !== false);   /* ★ 记下按下是否可信 */
          onDown(e.clientX, e.clientY, 'mouse', { btn: e.button, ptrType: e.pointerType || 'mouse' });
        });
        window.addEventListener('mousemove', function (e) { onMove(e.clientX, e.clientY, e.isTrusted); });
        window.addEventListener('mouseup', onUp);
        knob.addEventListener('touchstart', function (e) {
          S.trustedDown = (e.isTrusted !== false);
          onDown(e.touches[0].clientX, e.touches[0].clientY, 'touch', { btn: 0, ptrType: 'touch' });
        }, { passive: true });
        window.addEventListener('touchmove', function (e) {
          if (S.dragging) onMove(e.touches[0].clientX, e.touches[0].clientY, e.isTrusted);
        }, { passive: true });
        window.addEventListener('touchend', function (e) {
          /* 触屏松手：先用最后触点更新一次位置，再走 onUp（onUp 内还会补终点样本） */
          try {
            if (S.dragging && e && e.changedTouches && e.changedTouches.length) {
              onMove(e.changedTouches[0].clientX, e.changedTouches[0].clientY);
            }
          } catch (eT) {}
          onUp();
        });
      
        /* ── 提交 ── */
        async function submit() {
          S.ready = false;
          setLoading(true);
          showVerifying();
          setStatus('验证中', 'loading');
          var range = railRange();
      
          /* ★ PoW：提交前必须先算出 nonce。
             攻击者可以解出坐标，但每解一题都要付这份算力 ——
             这就是批量收集题库的成本壁垒。 */
          if (S.pow && S.pow.chall) {
            if (S.powNonce == null) {
              /* 先让浏览器把加载态画出来，再开始计算 */
              await new Promise(function (r) { requestAnimationFrame(function () { requestAnimationFrame(r); }); });
              try {
                S.powNonce = await solvePowAsync(S.pow.chall, S.pow.diff || 16);
              } catch (eP) {
                setStatus('验证失败', 'fail');
                setTimeout(function () { S.ready = true; S.locked = false; load(); }, 1200);
                return;
              }
            }
          }
          /* 拼图块左边缘 → 中心坐标（服务端比对的是缺口中心） */
          /* ★ 提交值必须由映射算出（服务端会重算比对） */
          var u = range > 0 ? (S.offset / range) : 0;
          var imgX = _imgXFromU(u, S.imgW, S.size);
      
          fetch('/api/captcha/verify', {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(__ccMonotonizePayload({ id: S.id, x: imgX, trail: S.trail,
                                   device: S.device || 'mouse',
                                   nonce: (S.powNonce != null ? S.powNonce : undefined),
                                   u: u,
                                   evMeta: S.evMeta }))
          })
            .then(function (r) { return r.json().then(function (j) { return { s: r.status, j: j }; }); })
            .then(function (o) {
              var d = o.j;
              if (d && d.success) {
                /* 成功：对勾划出 + 光圈扩散 + 滑轨染色 */
                showFeedback(true);
                setRail('done');
                setStatus('验证通过', 'ok');
                clearDbg();
                _applyAttempts(d);   /* 成功也刷新次数，避免显示旧值 */
                S.locked = true;
                /* ★ 通过凭证仅存内存 + localStorage 供后续接口使用，页面不展示 */
                S.token = d.token || '';
                S.tokenExp = Date.now() + (Number(d.expiresIn || 0) * 1000);
                try {
                  localStorage.setItem('cc_captcha_token', JSON.stringify({
                    token: S.token, exp: S.tokenExp, scene: 'test', at: Date.now()
                  }));
                } catch (e) {}
                /* ★ 不展示凭证：token 是内部凭据，仅存 localStorage 供后续接口使用。
                   页面上不再渲染「通过凭证 / 有效期」两行。 */
                /* 停留 1.1s 让动画走完 */
                /* embed 模式：把 token 交给父页面，不动自己的 UI 流程 */
                if (_embed) {
                  try {
                    __ccCapPass({ token: d.token, expiresIn: d.expiresIn });
                  } catch (e) {}
                }
                setTimeout(function () { hideFeedback(); }, 1100);
                return;
              }
              /* 失败：红叉 + 抖动。测试版由服务端下发 dbg/detail，原样展示便于定位 */
              showFeedback(false);
              frame.classList.add('shake');
              setRail('fail');
              setStatus('验证失败', 'fail');
              showDbg({ code: d && d.code, dbg: d && d.dbg, detail: d && d.detail });
              setTimeout(function () {
                hideFeedback();
              }, 1200);
              if (o.s === 429 && d.retryAfter) { showCooldown(d.retryAfter); _applyAttempts(d); return; }
              _applyAttempts(d);
              setTimeout(function () { if (!S.locked) load(); }, 1500);
            })
            .catch(function () {
              setStatus('网络错误', 'fail');
              setTimeout(load, 1200);
            });
        }
      
      
        var _lastRefresh = 0;
        btnRefresh.addEventListener('click', function () {
          if (S.locked) return;
          var now = Date.now();
          if (now - _lastRefresh < 2000) return;   /* 2 秒节流，防连点 */
          _lastRefresh = now;
          load();
        });
      
        /* ★ 窗口尺寸变化：拼图块纵向位置按新比例重算，防止错位 */
        window.addEventListener('resize', function () {
          try {
            if (!S.ready) return;
            var ratio = displayW() / S.imgW;
            var rr = railRange();
            var uu = rr > 0 ? (S.offset / rr) : 0;
            var cx2 = _imgXFromU(uu, S.imgW, S.size) * ratio;
            puzzleSlot.style.transform = 'translate(' + (cx2 - (S.size / 2) * ratio) + 'px, 0px)';
          } catch (e) {}
        });
      
        load();
      })();
      
    })(
      _shadowDoc,
      window,
      window.location,
      window.localStorage,
      function (url, opt) {
        var abs = (typeof url === 'string' && url.charAt(0) === '/')
          ? (window.__cc2faServer || 'https://api.codechat.com.cn/v1') + String(url).replace(/^\/api(?=\/)/, '')
          : url;
        return window.fetch(abs, opt);
      },
      typeof onPass === 'function' ? onPass : function () {},
      typeof onFail === 'function' ? onFail : function () {}
    );

    return {
      host: host,
      shadow: shadow,
      destroy: function () { try { shadow.innerHTML = ''; } catch (e) {} }
    };
  }

  root.__cc2faCaptcha = { mount: mount, CAP_CSS: CAP_CSS };
})(typeof window !== "undefined" ? window : globalThis);