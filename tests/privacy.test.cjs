const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const source = file => fs.readFileSync(path.join(root, file), 'utf8');
const tick = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };

function harness({ background = false, session = {}, local = {} } = {}) {
    const calls = { fetch: [], sockets: [], tabs: [], rules: [], sent: [] };
    const event = () => ({ listeners: [], addListener(fn) { this.listeners.push(fn); } });
    const onMessage = event();
    const callback = (value, cb) => { if (cb) queueMicrotask(() => cb(value)); return Promise.resolve(value); };
    const storage = data => ({
        get(keys, cb) { const result = {}; for (const k of typeof keys === 'string' ? [keys] : Array.isArray(keys) ? keys : Object.keys(keys || data)) result[k] = data[k] ?? (keys && !Array.isArray(keys) && typeof keys === 'object' ? keys[k] : undefined); return callback(result, cb); },
        set(value, cb) { Object.assign(data, value); return callback(undefined, cb); },
        remove(keys, cb) { for (const k of [].concat(keys)) delete data[k]; return callback(undefined, cb); },
        setAccessLevel: async () => {}
    });
    const chrome = {
        runtime: { id: 'test-extension', getURL: p => 'chrome-extension://test-extension/' + p,
            getManifest: () => JSON.parse(source('manifest.json')), onMessage, onStartup: event(), onInstalled: event(), onConnect: event(),
            sendMessage: async m => { calls.sent.push(m); }, reload: () => {}, lastError: null },
        storage: { local: storage(local), session: storage(session), onChanged: event() },
        declarativeNetRequest: {
            updateSessionRules: async r => calls.rules.push(r), updateDynamicRules: async r => calls.rules.push(r)
        },
        tabs: { query: (q, cb) => callback([], cb), sendMessage: (id, msg, cb) => callback({}, cb),
            create: (value, cb) => { calls.tabs.push(value); return callback({ id: 1, ...value }, cb); },
            reload: id => calls.tabs.push({ reload: id }), get: (id, cb) => callback({ id }, cb),
            onRemoved: event(), onActivated: event(), onUpdated: event(), remove: () => {} },
        cookies: { get: (q, cb) => callback(null, cb), getAll: (q, cb) => callback([{ name: 'authorization', value: 'SYNTHETIC_COOKIE_DO_NOT_SEND', domain: '.codemao.cn' }], cb),
            set: (v, cb) => callback(v, cb), remove: (v, cb) => callback({}, cb), onChanged: event() },
        alarms: { create: () => {}, onAlarm: event() },
        windows: { onFocusChanged: event(), onRemoved: event(), WINDOW_ID_NONE: -1, getLastFocused: (q, cb) => callback({}, cb) },
        notifications: { onClicked: event(), onButtonClicked: event(), create: (a,b,cb) => callback('id',cb), clear: () => {} },
        action: { setBadgeText() {}, setBadgeBackgroundColor() {}, setTitle() {} },
        scripting: { executeScript: async () => [] }
    };
    let fetchImpl = async () => new Response(JSON.stringify({ success: true, items: [], id: '123', nickname: 'Fixture' }), { headers: { 'content-type': 'application/json' } });
    const timers = new Map(); let timerId = 0;
    class Socket {
        static OPEN = 1; static CONNECTING = 0; static CLOSING = 2; static CLOSED = 3;
        constructor(url) { this.url = url; this.readyState = 0; calls.sockets.push(this); }
        close() { this.readyState = 3; this.closed = true; }
        send(data) { calls.sent.push(data); }
    }
    const ctx = vm.createContext({ chrome, console: { log(){},warn(){},error(){} }, URL, AbortController, Response, Request,
        fetch: (...args) => { calls.fetch.push(args); return fetchImpl(...args); }, WebSocket: Socket,
        setTimeout: fn => { timers.set(++timerId, fn); return timerId; }, clearTimeout: id => timers.delete(id),
        setInterval: fn => { timers.set(++timerId, fn); return timerId; }, clearInterval: id => timers.delete(id) });
    ctx.self = ctx;
    ctx.importScripts = (...files) => files.forEach(file => vm.runInContext(source(file), ctx, { filename: file }));
    ctx.importScripts(background ? 'background.js' : 'config.js', ...(background ? [] : ['privacy.js']));
    const ui = { id: chrome.runtime.id, url: chrome.runtime.getURL('popup.html') };
    function dispatch(msg, sender = ui) {
        return new Promise(resolve => {
            let waiting = false, answered = false;
            for (const fn of onMessage.listeners) {
                const result = fn(msg, sender, value => { answered = true; resolve(value); });
                waiting ||= result === true;
            }
            if (!waiting && !answered) resolve(undefined);
        });
    }
    return { ctx, chrome, calls, dispatch, ui, session, timers, fetchWith: fn => { fetchImpl = fn; } };
}

test('all original JavaScript parses and manifest assets exist', () => {
    for (const f of fs.readdirSync(root).filter(f => f.endsWith('.js'))) new vm.Script(source(f), { filename: f });
    const m = JSON.parse(source('manifest.json'));
    assert.equal(m.key, undefined);
    for (const group of m.content_scripts) {
        for (const file of group.js) assert.ok(fs.existsSync(path.join(root, file)), file);
        assert.equal(group.js.includes('privacy.js'), group.world !== 'MAIN');
    }
    for (const file of ['popup.html', 'settings.html']) {
        const html = source(file);
        assert.ok(html.indexOf('privacy.js') < html.indexOf(file.replace('.html','.js')));
        assert.ok(html.includes('id="cc-network-enabled"'));
    }
});

test('default worker startup makes no request, socket or automatic tab', async () => {
    const h = harness({ background: true }); await tick();
    assert.equal(h.ctx.CCPrivacy.enabled(), false);
    await assert.rejects(h.ctx.fetch('https://codechat.codemao.64mowan.top/api/cc/me'), /关闭/);
    vm.runInContext("currentUser = { id: '123' }; connectWS(); _scheduleReconnect(); _send({type:'chat_message', text:'offline'});", h.ctx);
    await tick();
    assert.equal(h.calls.fetch.length, 0);
    assert.equal(h.calls.sockets.length, 0);
    assert.equal(h.calls.tabs.length, 0);
    assert.equal(vm.runInContext('_sendQueue.length', h.ctx), 0);
});

test('webpages cannot enable networking or grant site access', async () => {
    const h = harness(); await tick();
    const sender = { id: h.chrome.runtime.id, url: 'https://codechat.codemao.64mowan.top/', frameId: 0 };
    assert.equal((await h.dispatch({ type:'cc_privacy_set', enabled:true, siteAccess:true }, sender)).ok, false);
    assert.equal(h.ctx.CCPrivacy.enabled(), false);
    let result;
    assert.equal(h.ctx.CCPrivacy.rejectMessage({type:'GRANT_SITE_AUTO'}, sender, v=>result=v), true);
    assert.equal(result.code, 'privacy_denied');
    assert.equal((await h.dispatch({type:'cc_privacy_set', enabled:true})).ok, true);
    assert.equal(h.ctx.CCPrivacy.rejectMessage({type:'GRANT_SITE_AUTO'}, sender, ()=>{}), true);
    await h.dispatch({type:'cc_privacy_set', enabled:true, siteAccess:true});
    assert.equal(h.ctx.CCPrivacy.rejectMessage({type:'GRANT_SITE_AUTO'}, sender, ()=>{}), false);
    for (const bad of [ {...sender, frameId:1}, {...sender, url:'https://codechatXcodemaoX64mowanXtop/'}, {...sender, id:'other'} ]) {
        assert.equal(h.ctx.CCPrivacy.rejectMessage({type:'osb_fork_work'}, bad, ()=>{}), true);
    }
});

test('revocation aborts fetch and prevents stale response bodies and websocket retries', async () => {
    const h = harness({background:true}); await tick();
    await h.dispatch({type:'cc_privacy_set', enabled:true});
    vm.runInContext("currentUser = {id:'123'}; connectWS();", h.ctx);
    assert.ok(h.calls.sockets.length > 0);
    let resolveBody;
    h.fetchWith(async () => ({json:()=>new Promise(r=>resolveBody=r),text:async()=>'',arrayBuffer:async()=>new ArrayBuffer(0),blob:async()=>null,formData:async()=>null}));
    const response = await h.ctx.fetch('https://codechat.codemao.64mowan.top/api/test');
    const body = response.json();
    const bodyRejected = assert.rejects(body, /撤回/);
    const signal = h.calls.fetch.at(-1)[1].signal;
    await h.dispatch({type:'cc_privacy_set', enabled:false});
    assert.equal(signal.aborted, true);
    resolveBody({success:true}); await bodyRejected;
    assert.ok(h.calls.sockets.every(s=>s.closed));
    const count = h.calls.sockets.length;
    vm.runInContext('connectWS(); _scheduleReconnect(true);', h.ctx);
    assert.equal(h.calls.sockets.length,count);
    assert.equal(h.ctx.CCPrivacy.enabled(),false);
});

test('both background listeners reject unauthorized website actions', async () => {
    const h = harness({background:true}); await tick();
    await h.dispatch({type:'cc_privacy_set', enabled:true});
    const sender = {id:h.chrome.runtime.id,url:'https://codechat.codemao.64mowan.top/',frameId:0};
    for (const type of ['recruitment_delete','osb_fork_work','recruitment_create','cc_force_reload']) {
        const count=h.calls.fetch.length;
        const result=await h.dispatch({type,workId:'123',postId:'123',postData:{}}, sender);
        assert.equal(result.code,'privacy_denied');
        assert.equal(h.calls.fetch.length,count);
    }
});

test('modified request paths preserve business fields without raw cookies', async () => {
    const h=harness({background:true});await tick();await h.dispatch({type:'cc_privacy_set',enabled:true});
    const sender={id:h.chrome.runtime.id,url:'https://shequ.codemao.cn/',frameId:0};
    for(const type of ['recruitment_delete','recruitment_update','kitten4_fetch_my_works','get_user_social_stats']) {
        await h.dispatch({type,postId:'post-1',uid:'123',description:'description',pageCookie:'SYNTHETIC_COOKIE_DO_NOT_SEND'},sender);
    }
    vm.runInContext("sjDirectCall('/api/kitten4/recruitment/share-join/generate', {postId:'post-1', days:7, maxCount:4, cookie:'SYNTHETIC_COOKIE_DO_NOT_SEND'}, function(){});",h.ctx);
    await tick();
    const request=h.calls.fetch.find(([url])=>url.endsWith('/share-join/generate'));
    assert.ok(request);const body=JSON.parse(request[1].body);
    assert.equal(body.postId,'post-1');assert.equal(body.days,7);assert.equal(body.maxCount,4);
    assert.equal(body.cookie,undefined);
    assert.ok(!JSON.stringify(h.calls.fetch).includes('SYNTHETIC_COOKIE_DO_NOT_SEND'));
    for(const [,options] of h.calls.fetch)assert.equal(options.headers && options.headers.Cookie,undefined);
    for(const endpoint of ['codemao/auth/session','codemao/auth/probe','cc-search-telemetry']) {
        await assert.rejects(h.ctx.fetch('https://codechat.codemao.64mowan.top/api/'+endpoint),/已移除/);
    }
});

test('session grant survives worker suspension, not a new browser session', async () => {
    const session={};const first=harness({session});await tick();
    await first.dispatch({type:'cc_privacy_set',enabled:true});
    const resumed=harness({session});await tick();assert.equal(resumed.ctx.CCPrivacy.enabled(),true);
    const restarted=harness();await tick();assert.equal(restarted.ctx.CCPrivacy.enabled(),false);
});

test('identity forwarding selects only public scalar fields', () => {
    const h=harness();
    const value=h.ctx.CCPrivacy.identity({uuid:'fixture',username:'User',cookie:'SYNTHETIC_COOKIE_DO_NOT_SEND',sourceUserId:{cookie:'secret'},level:3});
    assert.equal(value.cookie,undefined);assert.equal(value.sourceUserId,'');assert.equal(value.uuid,'fixture');
});

test('website bridge ignores foreign windows and origins', () => {
    const handlers = {}, forwarded = [];
    const window = { addEventListener(type, fn) { (handlers[type] ||= []).push(fn); }, postMessage() {} };
    const context = vm.createContext({ window, location: { origin: 'https://codechat.codemao.64mowan.top' },
        document: { cookie: '', visibilityState: 'hidden', addEventListener() {} },
        localStorage: { getItem(){return null;}, setItem(){}, removeItem(){} },
        setTimeout(){}, setInterval(){}, clearInterval(){}, clearTimeout(){}, console,
        chrome: { runtime: { id:'fixture', getManifest:()=>({version:'test'}), sendMessage(m){forwarded.push(m);}, onMessage:{addListener(){}} } }
    });
    vm.runInContext(source('config.js'), context);
    vm.runInContext(source('codechat-site.js'), context);
    forwarded.length=0;
    const data={type:'CODECHAT_REQUEST_GRANT_AUTO'};
    for(const event of [{source:{}, origin:context.location.origin, data},{source:window,origin:'https://other.example',data}]){
        handlers.message.forEach(fn=>fn(event));
    }
    assert.equal(forwarded.length,0);
    handlers.message.forEach(fn=>fn({source:window,origin:context.location.origin,data}));
    assert.ok(forwarded.some(m=>m.type==='GRANT_SITE_AUTO'));
    assert.equal(vm.runInContext("CC_SITE_RE.test('https://codechatXcodemaoX64mowanXtop/')",context),false);
});

test('network rule failure does not grant access', async () => {
    const h=harness();await tick();
    h.chrome.declarativeNetRequest.updateSessionRules=async()=>{throw new Error('fixture failure');};
    const result=await h.dispatch({type:'cc_privacy_set',enabled:true,siteAccess:true});
    assert.equal(result.ok,false);assert.equal(h.ctx.CCPrivacy.enabled(),false);
    await assert.rejects(h.ctx.fetch('https://codechat.codemao.64mowan.top/'),/关闭/);
});

test('browser rules block offline subresources without modifying platform credentials', () => {
    const rules=JSON.parse(source('privacy-rules.json'));
    assert.ok(rules.every(r=>r.action.type==='block'));
    assert.equal(rules[0].condition.domainType,'thirdParty');
    assert.ok(rules[0].condition.excludedResourceTypes.includes('main_frame'));
    assert.ok(rules[1].priority>2);
    for(const f of ['background.js','content.js','cc-main-bridge.js','kitten4-collab.js']){
        const code=source(f);
        assert.doesNotMatch(code,/body\.cookie\s*=|cookie:\s*cookieStr|document\.cookie\s*\|\||header:\s*['"]Cookie['"]/);
    }
});
