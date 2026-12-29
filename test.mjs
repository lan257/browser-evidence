// Standalone Chrome for Testing integration suite. Node.js 22.13+; no project dependencies.
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const release = process.argv.includes('--release');
const root = fs.mkdtempSync(join(tmpdir(), 'browser-evidence-'));
const dir = join(root, 'extension');
const profile = join(root, 'profile');
const chrome = process.env.TEST_CHROME || 'chrome';
const servers = [], sockets = [];
let child, port;
fs.cpSync(new URL('./extension/', import.meta.url), dir, { recursive: true });
const file = join(dir, 'manifest.json');
const manifest = JSON.parse(fs.readFileSync(file));
// Older Chrome builds can't grant activeTab via CDP. Only the fixture copy grants loopback.
if (!release) {
  manifest.host_permissions = ['http://127.0.0.1/*'];
  fs.writeFileSync(file, JSON.stringify(manifest));
}
const seed = manifest.key ? Buffer.from(manifest.key, 'base64') :
  Buffer.from(dir, process.platform === 'win32' ? 'utf16le' : 'utf8');
const id = createHash('sha256').update(seed).digest('hex').slice(0, 32)
  .replace(/./g, x => String.fromCharCode(97 + parseInt(x, 16)));

async function until(check, description, timeout = 10000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const value = await check();
    if (value) return value;
    await wait(75);
  }
  throw Error(`Timeout waiting for ${description}`);
}
async function target(match) {
  return until(async () => (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(match), 'debug target');
}
async function open(target) {
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  sockets.push(ws);
  await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = no; });
  let n = 0;
  const pending = new Map();
  ws.onmessage = event => {
    const message = JSON.parse(event.data);
    pending.get(message.id)?.(message);
  };
  function call(method, params = {}) {
    return new Promise((ok, no) => {
      const id = ++n;
      const timer = setTimeout(() => { pending.delete(id); no(Error(method)); }, 15000);
      pending.set(id, result => {
        pending.delete(id);
        clearTimeout(timer);
        if (result.error) no(Error(`${method}: ${result.error.message}`));
        else ok(result.result);
      });
      ws.send(JSON.stringify({id, method, params}));
    });
  }
  call.ev = async expression => {
    const r = await call('Runtime.evaluate', {expression, returnByValue:true, awaitPromise:true});
    if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  return call;
}
async function fixture() {
  const server = createServer((req, res) => {
    if (req.url.startsWith('/api/')) {
      const slow = req.url.includes('slow'), failed = req.url.includes('fail');
      setTimeout(() => {
        res.writeHead(failed ? 500 : 200, {'Content-Type':'application/json'});
        res.end(JSON.stringify({code: slow ? 403 : 200, msg:slow ? '权限不足 SECRET' : 'SECRET', secret:'SECRET'}));
      }, slow ? 650 : 10);
      return;
    }
    res.setHeader('Content-Type', 'text/html;charset=utf-8');
    res.end(`<!doctype html><title>Dashboard</title>
      <button id="save" onclick="for(const k of ['slow','fast','fail'])fetch('/api/users/987654321?'+k+'&q=SECRET',{method:'POST',body:'SECRET'})">保存</button>
      <input id="name" placeholder="姓名"><input type="password"><input id="otp" placeholder="验证码">
      <button id="bug" onclick="throw new TypeError('权限不足 SECRET')">提交</button><button id="noop">确定</button>
      <span id="custom" aria-label="展开列表">+</span><table><tbody><tr id="row"><td>示例A</td><td>第二列</td></tr></tbody></table>`);
  });
  await new Promise((ok, no) => server.once('error', no).listen(0, '127.0.0.1', ok));
  servers.push(server);
  return `http://127.0.0.1:${server.address().port}/`;
}
function checkStopped(st, reason) {
  const s = st.sessions[0];
  assert.equal(st.active, null);
  assert.equal(s.reason, reason);
  assert(s.end >= s.start && s.end >= s.events.at(-1).t);
  assert.equal(s.events.at(-1).type, 'stop');
  assert.equal(s.events.filter(e => e.type === 'stop').length, 1);
}
function readBack(packet) {
  const input = join(root, 'packet.json');
  fs.writeFileSync(input, JSON.stringify(packet));
  const reader = fileURLToPath(new URL('./bridge/read.mjs', import.meta.url));
  const result = execFileSync(process.execPath, [reader, input], {encoding:'utf8', timeout:25000, maxBuffer:8*1024*1024});
  assert.deepEqual(JSON.parse(result), packet);
}

try {
  const url = await fixture() + 'dashboard?q=SECRET', second = await fixture();
  let launchError;
  child = spawn(chrome, ['--headless=new','--disable-background-networking','--no-first-run',
    '--user-data-dir='+profile,'--load-extension='+dir,'--disable-extensions-except='+dir,
    '--remote-debugging-port=0',url], {stdio:'ignore'});
  child.once('error', e => { launchError = e; });
  const portFile = join(profile, 'DevToolsActivePort');
  port = await until(() => {
    if (launchError || child.exitCode !== null) throw Error('Set TEST_CHROME to Chrome for Testing. ' + (launchError?.message || child.exitCode));
    return fs.existsSync(portFile) && Number(fs.readFileSync(portFile,'utf8').split('\n')[0]);
  }, 'Chrome for Testing startup');
  const browser = await open(await (await fetch(`http://127.0.0.1:${port}/json/version`)).json());
  // Match the unpacked install prerequisite in the disposable test profile only.
  const management=await browser('Target.createTarget',{url:'chrome://extensions/',background:true});
  const toolsPage=await open(await target(t=>t.id===management.targetId));
  await until(()=>toolsPage.ev(`!!document.querySelector('extensions-manager')?.shadowRoot?.querySelector('extensions-toolbar')?.shadowRoot?.querySelector('#devMode')`),'extensions toolbar');
  await toolsPage.ev(`(()=>{const toggle=document.querySelector('extensions-manager').shadowRoot.querySelector('extensions-toolbar').shadowRoot.querySelector('#devMode');if(!toggle.checked)toggle.click()})()`);
  const p = await open(await target(t => t.url === url));
  await target(t => t.url.startsWith(`chrome-extension://${id}/`) && t.type === 'service_worker');
  await p('Target.createTarget', {url:`chrome-extension://${id}/popup.html`,background:true});
  const pop = await open(await target(t => t.url === `chrome-extension://${id}/popup.html`));
  await p('Page.bringToFront');
  await until(() => pop.ev(`typeof activeTab === 'function' && typeof render === 'function'`), 'popup');
  assert.equal(await pop.ev(`document.getElementById('version').textContent`), 'v' + manifest.version);
  if (!manifest.update_url) {
    // Exercise the popup without contacting GitHub or changing a real browser profile.
    const next = (Number(manifest.version.split('.')[0])+1)+'.0.0';
    await pop.ev(`(()=>{
      const original = window.fetch;
      window.fetch = async (input,init) => {
        const u = new URL(input.url || input, location.href);
        if (u.origin === location.origin) return original.call(window,input,init);
        window.updateProbe = u.origin + u.pathname;
        return Response.json({tag_name:'v${next}',html_url:'https://github.com/lan257/browser-evidence/releases/tag/v${next}'});
      };
      window.restoreFetch = ()=>{window.fetch=original};
      document.getElementById('checkUpdate').click();
    })()`);
    await until(() => pop.ev(`document.getElementById('updateResult').textContent.includes('${next}')`), 'new release available');
    assert.equal(await pop.ev('window.updateProbe'), 'https://api.github.com/repos/lan257/browser-evidence/releases/latest');
    await pop.ev('window.restoreFetch()');
    console.log('PASS unpacked release check with simulated GitHub response');
  }
  const msg = (op, extra = {}) => pop.ev(`chrome.runtime.sendMessage(${JSON.stringify({op,...extra})})`);
  const state = () => msg('state');
  const ui = async op => {
    await until(() => pop.ev(`!document.getElementById('${op}').disabled`), op);
    await pop.ev(`document.getElementById('${op}').click()`);
    await until(() => pop.ev('!busy'), `popup ${op}`);
    return state();
  };
  const activeId = () => pop.ev('chrome.tabs.query({active:true,currentWindow:true}).then(q=>q[0].id)');
  async function grant(url) {
    if (!release) return;
    const tab = await until(async () => (await browser('Target.getTargets',{filter:[{type:'tab'}]})).targetInfos.find(t => t.url === url), 'activeTab');
    await browser('Extensions.triggerAction', {id, targetId:tab.targetId});
    await until(() => pop.ev('chrome.tabs.query({active:true,currentWindow:true}).then(q=>!!q[0].url)'), 'site grant');
  }
  async function click(key, page = p) {
    const [x,y] = await page.ev(`(()=>{const r=document.querySelector('#${key}').getBoundingClientRect();return [r.x+3,r.y+3]})()`);
    for (const type of ['mousePressed','mouseReleased']) await page('Input.dispatchMouseEvent',{x,y,type,button:'left',clickCount:1});
  }
  async function recorded(check) {
    return until(async () => {
      const st = await state();
      return check(st.sessions[0].events) && st;
    }, 'recorded events');
  }
  // Ensure the navigation commits after the extension is loaded.
  await p('Page.navigate', {url});
  await until(() => p.ev('document.readyState === "complete" && !!document.getElementById("save")'), 'page loaded');
  if (release) {
    const denied = await msg('start', {tab:await activeId()});
    assert(!denied.active && denied.error);
    console.log('PASS denied without activeTab');
  }
  await grant(url);
  await pop.ev('activeTab().then(t=>{tab=t;render()})');
  await p.ev(`(()=>{const orig=performance.now.bind(performance); Object.defineProperty(performance,'now',{value:()=>orig()+86400000,configurable:true})})()`);
  await p.ev(`localStorage.setItem('Demo-Token','SECRET-TOKEN');localStorage.setItem('layout','{"theme":"dark"}');sessionStorage.setItem('selected','item-42')`);
  await pop.ev(`for(const id of ['network','business','snapshot']) document.getElementById(id).checked=true`);
  let st = await ui('start');
  assert(st.active && st.sessions[0].snapshot, st.error);
  // Simulate late message delivery without introducing a wait into the page clock.
  await p.ev(`(()=>{const orig=window.postMessage.bind(window);window.postMessage=(m,o)=>{if(m?.channel==='evidence-v1'&&m.event?.type==='click')setTimeout(()=>orig(m,o),150);else orig(m,o)}})()`);
  const clickStart = await p.ev('Date.now()');
  await click('save');
  const clickEnd = await p.ev('Date.now()');
  st = await recorded(ev => ev.filter(e => e.type === 'response').length === 3 && ev.some(e => e.label === '保存'));
  const events = st.sessions[0].events;
  const save = events.find(e => e.type === 'click' && e.label === '保存');
  assert(save.t >= clickStart-100 && save.t <= clickEnd+100, `click ${save.t} outside ${clickStart}..${clickEnd}`);
  assert(save.snap && Number.isFinite(save.x) && Number.isFinite(save.y) && Number.isFinite(save.px));
  assert(save.store.local.layout.includes('dark'));
  assert.equal(save.store.local['Demo-Token'], '[已屏蔽]');
  assert.equal(save.store.session.selected, 'item-42');
  const responses = events.filter(e => e.type === 'response');
  assert(responses.findIndex(e => e.req === 2) < responses.findIndex(e => e.req === 1));
  for (const r of responses) {
    const q = events.find(e => e.type === 'request' && e.req === r.req);
    assert(q && r.t >= q.t && Math.abs(r.t-q.t-r.ms) <= 5, `request ${r.req} timing inconsistent`);
    assert.equal(q.path, '/api/users/:id');
    assert.equal(r.status, r.req === 3 ? 500 : 200);
    assert.equal(r.business, ['','失败','成功','未知'][r.req]);
  }
  const deniedResponse = responses.find(r => r.req === 1);
  assert.equal(deniedResponse.code, 403);
  assert.equal(deniedResponse.hint, '权限不足');
  assert(!responses.some(r => r.req !== 1 && r.hint));
  assert(events.some(e => e.type === 'page' && e.route === '/dashboard' && e.title === 'Dashboard'));
  console.log('PASS clock skew, concurrent request pairing, business classification, template path and page');
  await click('bug');
  await click('custom');
  await p.ev(`(()=>{
    for (const el of document.querySelectorAll('input')) {
      el.value=el.id==='name'?'测试用户':'SECRET';
      for(const type of ['input','change'])el.dispatchEvent(new Event(type,{bubbles:true}));
      el.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
    }
    history.pushState({},'', '/orders/987654321?secret=SECRET');
    for(const [level,text] of [['error','权限不足'],['warning','警告']]){
      const node=document.createElement('div');node.className='el-message--'+level;
      node.setAttribute('role','alert');node.textContent=text+' SECRET';document.body.append(node);
    }
  })()`);
  await recorded(ev => ev.some(e => e.label === '展开列表') && ev.some(e => e.label === '提交') && ev.some(e => e.level === 'warning'));
  st = await ui('mark');
  const ev = st.sessions[0].events;
  const thrown = ev.find(e => e.kind === 'TypeError');
  assert.equal(thrown?.hint, '权限不足');
  assert(thrown.frames?.length > 0 && thrown.frames.length <= 3);
  for (const frame of thrown.frames) {
    assert(frame.source.startsWith('/') && !/[?#]/.test(frame.source));
    assert(Number.isInteger(frame.line) && Number.isInteger(frame.column));
  }
  assert(ev.some(e => e.type === 'notice' && e.level === 'error' && e.hint === '权限不足'));
  console.log('PASS sanitized error frames, notice hints and business codes');
  assert(ev.some(e => e.route === '/orders/:id'));
  for (const level of ['error','warning']) assert(ev.some(e => e.type === 'notice' && e.level === level));
  assert(ev.some(e => e.type === 'input' && e.label === '姓名' && e.value === '测试用户'));
  const masked = ev.filter(e => e.inputType && e.label !== '姓名');
  assert.equal(masked.filter(e => e.inputType === 'password').length, 2, JSON.stringify(masked));
  assert(masked.length === 4 && masked.every(e => e.redacted === true && !('value' in e)));
  assert.equal(ev.filter(e => e.type === 'key' && e.key === 'Enter').length, 1);
  assert.equal(ev.at(-1).type, 'mark');
  assert(!/SECRET|987654321/.test(JSON.stringify(st)));
  console.log('PASS custom labels, SPA path, alerts, credential masking and keyboard scope');
  await pop.ev(`document.getElementById('preview').click()`);
  const preview = () => pop.ev(`document.getElementById('packet').value`).then(JSON.parse);
  readBack(await preview());
  await pop.ev(`document.getElementById('marks').selectedIndex=1;document.getElementById('marks').dispatchEvent(new Event('input'));document.getElementById('preview').click()`);
  const pack = await preview();
  assert.equal(pack.events.length, 4);
  await browser('Browser.setDownloadBehavior', {behavior:'allow',downloadPath:root});
  await pop.ev(`document.querySelector('#saveFile').click()`);
  const output = join(root, `evidence-${pack.id}-${pack.start}.json`);
  await until(() => fs.existsSync(output), 'reviewed download');
  assert.deepEqual(JSON.parse(fs.readFileSync(output,'utf8')), pack);
  console.log('PASS full bridge roundtrip and reviewed download');
  await p.ev(`localStorage.setItem('later','v1')`);
  await click('noop');
  st = await recorded(ev => ev.some(e => e.label === '确定'));
  const noop = st.sessions[0].events.find(e => e.label === '确定');
  assert(noop.storeChanged && noop.store.local.later === 'v1' && save.store.local.later === undefined);
  st = await ui('pause');
  await click('save');
  await wait(850);
  assert.equal((await state()).sessions[0].events.length, st.sessions[0].events.length);
  await ui('resume');
  const gaps = (await state()).sessions[0].events.filter(e => e.type === 'gap').length;
  await p('Page.reload');
  await recorded(ev => ev.filter(e => e.type === 'gap').length > gaps);
  await click('noop');
  st = await recorded(ev => ev.filter(e => e.label === '确定').length === 2);
  await p('Target.createTarget', {url:second,background:true});
  const b = await open(await target(t => t.url === second));
  await until(() => b.ev('!!document.getElementById("save")'), 'second page');
  await click('save', b);
  await wait(850);
  assert.equal((await state()).sessions[0].events.length, st.sessions[0].events.length);
  await p('Page.navigate', {url:second+'cross'});
  // Poll persistent storage so a state check cannot preempt the navigation handler.
  await until(() => pop.ev(`chrome.storage.local.get('sessions').then(r=>r.sessions[0].end)`), 'cross-origin stop');
  const cross = await state();
  assert(['已离开授权站点', '站点权限不可用，已停止'].includes(cross.sessions[0].reason));
  checkStopped(cross, cross.sessions[0].reason);
  console.log('PASS pause, resume, reload, tab isolation and cross-origin stop');
  await until(() => p.ev('document.readyState === "complete" && location.pathname === "/cross" && !!document.getElementById("save")'), 'cross-origin landing');
  await grant(second+'cross');
  const tab = await activeId();
  await p.ev(`localStorage.setItem('Demo-Token','SECRET2');localStorage.setItem('ctx','ok')`);
  st = await msg('start',{tab,network:false,snapshot:true});
  assert(st.active, st.error);
  await click('save');
  await p.ev(`document.querySelector('#row').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,clientX:10,clientY:5,button:2}))`);
  await recorded(ev => ev.some(e => e.type === 'contextmenu'));
  st = await ui('stop');
  checkStopped(st, '手动结束');
  assert.equal(await pop.ev(`document.getElementById('status').textContent`), '已结束');
  const persisted = await pop.ev(`chrome.storage.local.get('sessions').then(r=>r.sessions[0])`);
  assert.deepEqual(persisted, st.sessions[0]);
  await click('noop');
  await wait(250);
  assert.deepEqual((await state()).sessions[0], persisted);
  assert.equal(st.sessions.length, 2);
  const ctx = persisted.events.find(e => e.type === 'contextmenu');
  assert(ctx.snap && ctx.x === 10 && ctx.row.text.includes('示例A'));
  assert.equal(ctx.store.local.ctx, 'ok');
  assert.equal(ctx.store.local['Demo-Token'],'[已屏蔽]');
  assert(!JSON.stringify(st).includes('SECRET'));
  assert.notEqual(persisted.site, st.sessions[1].site);
  assert(!persisted.events.some(e => e.type === 'request'));
  await pop.ev('render(true)');
  assert((await pop.ev(`document.querySelector('#summary').innerText`)).includes('未启用'));
  await msg('clear', {id:persisted.id});
  assert.equal((await state()).sessions.length, 1);
  console.log('PASS right click, disabled networking, persisted manual stop, isolation and clear');
  await msg('start', {tab,network:true});
  await click('noop');
  await recorded(ev => ev.some(e => e.type === 'click'));
  await ui('stop');
  await pop.ev('render(true)');
  assert((await pop.ev(`document.querySelector('#summary').innerText`)).includes('未观察到'));
  await pop.ev(`chrome.storage.local.get('sessions').then(({sessions})=>{sessions[0].start-=86401000;return chrome.storage.local.set({sessions})})`);
  assert.equal((await state()).sessions.length, 1);
  // Seed one hour of synthetic history, then exercise the real write, stop and read paths.
  await msg('start',{tab,network:true,snapshot:true});
  await pop.ev(`chrome.storage.local.get('sessions').then(({sessions})=>{
    const s=sessions[0];s.start=Date.now()-3600000;
    s.events=Array.from({length:1800},(_,i)=>i===0?{n:1,type:'start',t:s.start}:
      {n:i+1,type:'click',t:s.start+i*2000,snap:true,role:'button',label:'保存',store:{local:{demo:'x'.repeat(400)},session:{}}});
    return chrome.storage.local.set({sessions});
  })`);
  await click('noop');
  await recorded(ev => ev.at(-1).label === '确定');
  await pop.ev(`send('state')`);
  st = await ui('stop');
  checkStopped(st, '手动结束');
  const long = st.sessions[0];
  assert(long.end-long.start >= 3600000 && long.events.length >= 1802);
  assert(long.events.every((e,i) => e.n === i+1 && (!i || e.t >= long.events[i-1].t)));
  await until(() => pop.ev(`state.sessions[0]?.id==='${long.id}' && !!state.sessions[0].end`), 'long session persisted in popup');
  await pop.ev(`render(true);document.getElementById('preview').click()`);
  const large = await preview();
  assert.equal(large.id, long.id);
  assert.deepEqual(large.events, long.events);
  await pop.ev(`document.getElementById('saveFile').click()`);
  const largeFile = join(root, `evidence-${large.id}-${large.start}.json`);
  await until(() => fs.existsSync(largeFile), 'full JSON download above 1000 events');
  const downloaded = JSON.parse(fs.readFileSync(largeFile,'utf8'));
  assert.deepEqual(downloaded, large);
  readBack(downloaded);
  await msg('clear',{id:long.id});
  console.log('PASS simulated hour, 1800 seeded entries, real append, stop, full download and bridge roundtrip');
  await msg('start',{tab,network:true});
  await click('noop');
  const before = (await recorded(ev => ev.some(e => e.type === 'click'))).last;
  await pop.ev(`chrome.storage.local.getBytesInUse().then(n=>chrome.storage.local.set({pad:'x'.repeat(chrome.storage.local.QUOTA_BYTES-n-40)}))`);
  await until(() => pop.ev(`refreshUsage().then(()=>document.getElementById('usage').classList.contains('warn'))`), 'quota warning');
  await click('save');
  await until(async () => !(await state()).active, 'quota stop');
  const failed = await state();
  assert(failed.error && failed.last >= before);
  await pop.ev(`chrome.storage.local.set({pad:''})`);
  await msg('start',{tab,network:true});
  await click('save');
  await p.ev(`const el=document.createElement('div');el.setAttribute('role','alert');el.textContent='错误 SECRET';document.body.append(el)`);
  st = await recorded(ev => ev.filter(e => e.type === 'response').length === 3);
  assert(!st.sessions[0].events.some(e => e.snap || e.path || e.title || e.route || ['page','notice'].includes(e.type)));
  await p('Page.close');
  st = await recorded(ev => ev.at(-1).type === 'stop');
  checkStopped(st, '标签页已关闭');
  assert(st.sessions[0].events.some(e => e.status === 500));
  assert(!JSON.stringify(await pop.ev('chrome.storage.local.get(null)')).includes('SECRET'));
  assert(!(await pop.ev('document.body.innerText')).includes('SECRET'));
  console.log('PASS no request, expiry, quota failure and recovery, minimal mode and tab close');
  if (!manifest.update_url) {
    // Replace only the test copy on disk. The background worker must really restart with the new version.
    const isWorker = t => t.type === 'service_worker' && t.url.startsWith(`chrome-extension://${id}/`);
    const beforeInstall = await target(isWorker);
    const [major, minor] = manifest.version.split('.').map(Number);
    const stagedVersion = `${major}.${minor+1}.0`;
    const staging = join(root, 'native-staging');
    fs.cpSync(dir, staging, {recursive:true});
    fs.writeFileSync(join(staging,'manifest.json'), JSON.stringify({...manifest,version:stagedVersion}));
    // Mock only the network and OS-host boundaries. Hold the host reply until Node has installed
    // the staged package into this test's isolated copy. The actual popup must initiate reload.
    await pop.ev(`send('state')`);
    await until(() => pop.ev(`!state.active && !document.getElementById('checkUpdate').disabled`), 'idle update UI');
    await pop.ev(`(()=>{
      const original = window.fetch;
      window.fetch = async (input,init) => {
        const u = new URL(input.url || input,location.href);
        if (u.origin === location.origin) return original.call(window,input,init);
        if (u.origin + u.pathname !== 'https://api.github.com/repos/lan257/browser-evidence/releases/latest') throw Error('unexpected external request');
        return Response.json({tag_name:'v${stagedVersion}',html_url:'https://github.com/lan257/browser-evidence/releases/tag/v${stagedVersion}'});
      };
      window.confirm=()=>true;
      window.nativeCalls=[];
      const mockHost=(host,msg,done)=>new Promise(resolve=>{
        window.nativeCalls.push({host,msg});
        window.finishInstall=reply=>{if(typeof done==='function')done(reply);resolve(reply)};
      });
      chrome.runtime.sendNativeMessage=mockHost;
      if(chrome.runtime.sendNativeMessage!==mockHost)throw Error('native host fixture unavailable');
      document.getElementById('checkUpdate').click();
    })()`);
    await until(() => pop.ev(`document.getElementById('updateResult').textContent.includes('${stagedVersion}') && !document.getElementById('installUpdate').hidden && !document.getElementById('installUpdate').disabled`), 'installable native update');
    await pop.ev(`document.getElementById('installUpdate').click()`);
    await until(() => pop.ev('window.nativeCalls.length'), 'native install message');
    assert.deepEqual(await pop.ev('window.nativeCalls'), [{host:'xyz.zephinity.browser_evidence', msg:{op:'install',version:stagedVersion}}]);
    fs.cpSync(staging,dir,{recursive:true,force:true});
    await pop.ev(`setTimeout(()=>window.finishInstall({ok:true,version:'${stagedVersion}'}),50);true`);
    const wakeAfterReload=async old=>{
      await until(async()=>!(await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).some(t=>t.id===old.id),'previous worker shutdown');
      await wait(400);
      await browser('Target.createTarget',{url:`chrome-extension://${id}/popup.html`,background:true});
      await until(()=>toolsPage.ev(`chrome.developerPrivate.getExtensionsInfo({includeDisabled:true}).then(list=>list.some(x=>x.id==='${id}'&&x.state==='ENABLED'))`),'extension enabled');
      return target(isWorker);
    };
    const prev = await wakeAfterReload(beforeInstall);
    const installed = await open(prev);
    assert.equal(await installed.ev('chrome.runtime.getManifest().version'), stagedVersion);
    assert.deepEqual(await installed.ev(`chrome.storage.local.get('sessions').then(r=>r.sessions[0])`), st.sessions[0]);
    console.log('PASS simulated Native Messaging host, real install-button reload and retained session');
    const version = `${major}.${minor+2}.0`;
    fs.writeFileSync(file, JSON.stringify({...manifest,version}));
    await browser('Target.createTarget', {url:`chrome-extension://${id}/popup.html`,background:true});
    const restarted = await open(await wakeAfterReload(prev));
    assert.equal(await restarted.ev('chrome.runtime.getManifest().version'), version);
    assert.equal(await restarted.ev(`chrome.storage.local.get('sessions').then(r=>r.sessions[0]?.id)`), st.sessions[0].id);
    console.log('PASS unpacked disk update, real extension reload and retained history');
  }
} finally {
  for (const ws of sockets) ws.close();
  child?.kill();
  for (const server of servers) { server.closeAllConnections(); server.close(); }
}
