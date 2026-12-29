// Node 24. One reviewed local evidence file per process. No file or URL arguments from MCP.
import { createHash } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync, statSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { resolve, join } from 'node:path';
import { tmpdir } from 'node:os';
import '../extension/capture.js';
const {routeTemplate, titleTemplate, fieldPattern, safeValue, credential} = globalThis.evidencePolicy;
import { createInterface } from 'node:readline';

const exe = process.env.EVIDENCE_KABOOM ? resolve(process.env.EVIDENCE_KABOOM) : null;
const check = (ok, why='片段格式或时间范围不合法') => { if (!ok) throw Error(why) };
const allow = {
  type: 'page notice click contextmenu input key change submit error request response mark gap start stop pause resume',
  role: 'button link input select form control menuitem tab treeitem option', label: '保存 查询 提交 取消 导入 导出 确定 下一步',
  kind: 'TypeError ReferenceError SyntaxError Error NetworkError AbortError TimeoutError',
  method: 'GET POST PUT PATCH DELETE HEAD OPTIONS OTHER', business: '失败 成功 未知'
};
const INPUT_TYPES = 'text password textarea select checkbox radio contenteditable email number search tel url date other';
const SPECIAL_KEY = /^(Enter|Escape|Tab|Backspace|Delete|Arrow(Up|Down|Left|Right)|Home|End|Page(Up|Down)|F([1-9]|1[0-2])|Shift|Control|Alt|Meta)$/;
const cleanText = (value, max) => typeof value === 'string' && value.length <= max && !/[\u0000-\u001f\u007f]/.test(value);
function safeStore(store) {
  check(store && typeof store === 'object' && !Array.isArray(store), '存储快照格式无效');
  const out = {}; let budget = 16000;
  for (const name of ['local', 'session']) {
    const src = store[name]; if (src == null) continue;
    check(typeof src === 'object' && !Array.isArray(src), '存储快照格式无效');
    const dst = {}; let count = 0;
    for (const [key, value] of Object.entries(src)) {
      check(count++ < 100 && cleanText(key, 100) && key.length > 0 && typeof value === 'string' && value.length <= 1200, '存储快照格式无效或超限');
      if (credential(key) || key === '__proto__') continue;
      let v = safeValue(key, value);
      if (v.length > budget - key.length) { v = v.slice(0, Math.max(0, budget - key.length)); out.truncated = true; }
      dst[key] = v; budget -= key.length + v.length + 6;
    }
    out[name] = dst;
  }
  if (store.truncated === true) out.truncated = true;
  return out;
}
function reviewed(file) {
  check(file && file.endsWith('.json') && !/^[\\/]{2}/.test(file), '用法：node read.mjs 本地片段.json [--mcp]');
  const info = statSync(file);
  check(info.isFile() && info.size <= 64*1024*1024, '请选择不超过 64 MiB 的本地 JSON 文件');
  const {id,site,start,end,network,events} = JSON.parse(readFileSync(file,'utf8').replace(/^\uFEFF/, ''));
  check(typeof id === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id));
  check(typeof site === 'string' && /^项目-[a-f0-9]{8}$/i.test(site) && typeof network === 'boolean');
  check(Number.isSafeInteger(start) && Number.isSafeInteger(end) && start>0 && start<=end);
  check(Array.isArray(events) && events.length>0, '请选取至少 1 条事件');
  let prev = 0;
  return {id,site,start,end,network,events:events.map(e=>{
    check(Number.isSafeInteger(e.n) && e.n>prev && Number.isSafeInteger(e.t) && e.t>=start && e.t<=end && typeof e.type==='string');
    const safe = {n:e.n,t:e.t,...globalThis.evidencePolicy.diagnostics(e)}; prev=e.n;
    const snap = e.snap === true;
    if (typeof e.route === 'string') {
      safe.route = routeTemplate(e.route);
      safe.title = titleTemplate(e.title);
    }
    if (e.type === 'request' && typeof e.path === 'string') safe.path = routeTemplate(e.path);
    if (e.type === 'notice') {
      check(e.level === 'error' || e.level === 'warning', '提示级别无效');
      safe.level = e.level;
    }
    for (const [key,values] of Object.entries(allow)) if (e[key] != null) {
      if (key === 'label' && !values.split(' ').includes(e[key])) {
        check(snap && ['click','contextmenu','input','change','key'].includes(e.type) && cleanText(e.label, 80) && e.label.trim().length > 0, '片段包含不允许的枚举值 '+key);
      } else check(values.split(' ').includes(e[key]),'片段包含不允许的枚举值 '+key);
      safe[key]=e[key];
    }
    for (const key of ['line','req','status','ms']) if (e[key] != null) {
      check(Number.isSafeInteger(e[key]) && e[key]>=0); safe[key]=e[key];
    }
    if (snap) {
      check(['click','contextmenu','input','change','key'].includes(e.type), '该事件类型不能带快照');
      safe.snap = true;
      if (e.type === 'click' || e.type === 'contextmenu') {
        for (const [key, max] of [['x',100000],['y',100000],['px',1e8],['py',1e8],['vw',100000],['vh',100000],['dpr',100]]) if (e[key] != null) {
          check(typeof e[key] === 'number' && Number.isFinite(e[key]) && e[key] >= 0 && e[key] <= max, '快照位置超出范围'); safe[key] = e[key];
        }
        if (e.button != null) { check(Number.isSafeInteger(e.button) && e.button >= 0 && e.button <= 4, '快照按键超出范围'); safe.button = e.button; }
        if (e.storeVer != null) { check(Number.isSafeInteger(e.storeVer) && e.storeVer >= 0, '快照版本无效'); safe.storeVer = e.storeVer; }
        if (e.storeChanged === true || e.storeChanged === false) safe.storeChanged = e.storeChanged;
        if (e.store != null) safe.store = safeStore(e.store);
        if (e.row != null) {
          check(typeof e.row === 'object' && !Array.isArray(e.row), '右键行格式无效');
          const row = {};
          if (e.row.index != null) { check(Number.isSafeInteger(e.row.index) && e.row.index >= 0, '右键行号无效'); row.index = e.row.index; }
          if (e.row.text != null) { check(cleanText(e.row.text, 160), '右键行文本无效'); row.text = e.row.text; }
          if (Object.keys(row).length) safe.row = row;
        }
      }
      if (e.type === 'input' || e.type === 'change') {
        check(INPUT_TYPES.split(' ').includes(e.inputType), '输入类型无效'); safe.inputType = e.inputType;
        if (e.redacted === true || e.inputType === 'password' || fieldPattern.test(e.label || '') || (typeof e.value === 'string' && credential(e.value))) safe.redacted = true;
        else if (e.value != null) { check(typeof e.value === 'string' && e.value.length <= 200 && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(e.value), '输入值无效或超限'); safe.value = e.value; }
        if (e.checked != null) { check(typeof e.checked === 'boolean', '勾选状态无效'); safe.checked = e.checked; }
      }
      if (e.type === 'key') {
        check(typeof e.key === 'string' && e.key.length <= 16 && (SPECIAL_KEY.test(e.key) || (/^[A-Za-z0-9]$/.test(e.key) && (e.ctrl === true || e.alt === true || e.meta === true))), '按键无效');
        safe.key = e.key;
        for (const name of ['ctrl','alt','shift','meta']) if (e[name] === true) safe[name] = true;
      }
    }
    return safe;
  })};
}
async function localPort() {
  const socket = createServer();
  await new Promise((ok,no)=>socket.once('error',no).listen(0,'127.0.0.1',ok));
  const port = String(socket.address().port);
  await new Promise(ok=>socket.close(ok)); return port;
}
async function viaKaboom(data) {
  check(createHash('sha256').update(readFileSync(exe)).digest('hex')==='10766581f082e2c1f71c3d6fb602d9421f5f6849a6a67d5d95f10cb2a7cbe99c','请核对 Kaboom v0.8.8 Windows x64 程序');
  const base = join(tmpdir(),'browser-evidence-kaboom'); mkdirSync(base,{recursive:true});
  const dir = mkdtempSync(join(base,'local-')), port = await localPort();
  const opts = {cwd:dir,windowsHide:true,env:{...process.env,KABOOM_STATE_DIR:dir,KABOOM_PORT:port,KABOOM_TELEMETRY:'off'}};
  const log = join(dir,'selection.jsonl');
  const batch = i=>`https://evidence.invalid/batch/${Math.floor(i/25)}/`;
  writeFileSync(log,data.events.map((event,i)=>JSON.stringify({timestamp:new Date(event.t).toISOString(),url:batch(i),type:'console',level:'log',message:JSON.stringify(event)})).join('\n')+'\n',{flag:'wx'});
  const flags = ['--state-dir',dir,'--port',port,'--parallel','--log-file',log,'--max-entries',String(Math.max(2000,data.events.length+100))];
  const child = spawn(exe, flags,{...opts,stdio:['pipe','pipe','ignore']});
  const lines = createInterface({input:child.stdout});
  let seq=0;
  async function rpc(method,params) {
    return new Promise((ok,no)=>{
      const id=++seq;
      const timer=setTimeout(()=>no(Error('Kaboom 请求超时')),12000);
      const receive=line=>{let msg;try{msg=JSON.parse(line)}catch{return}if(msg.id!==id)return;
        clearTimeout(timer);lines.off('line',receive);if(msg.error||msg.result?.isError)no(Error('Kaboom 未完成查询'));else ok(msg.result)};
      lines.on('line',receive);
      child.stdin.write(JSON.stringify({jsonrpc:'2.0',id,method,params})+'\n');
    });
  }
  try {
    const init = await rpc('initialize',{protocolVersion:'2024-11-05',clientInfo:{name:'evidence-reader',version:'1.0'},capabilities:{}});
    check(init.serverInfo?.version==='0.8.8','服务版本不符');
    child.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
    const result=[];
    for(let i=0;i<data.events.length;i+=25){
      const res=await rpc('tools/call',{name:'observe',arguments:{what:'logs',scope:'all',limit:25,url:batch(i)}});
      const obj=JSON.parse(res.content[0].text.split('\n').find(s=>s.startsWith('{')));
      for(const event of data.events.slice(i,i+25)){
        const found=obj.logs.find(l=>l.message===JSON.stringify(event));
        check(found,'本地回读不完整，未交付任何片段'); result.push(JSON.parse(found.message));
      }
    }
    return {...data,events:result};
  } finally {
    child.stdin.end();lines.close();
    const closed=spawnSync(exe,['--stop',...flags],{...opts,timeout:10000});
    check(closed.status===0,'请检查隔离服务端口 '+port);
  }
}
function anomalies(events) {
  const answered = new Set(events.filter(e=>e.type==='response').map(e=>e.req));
  return events.filter(e=>['notice','error','gap'].includes(e.type) ||
    (e.type==='response' && (e.business==='失败' || e.status===0 || e.status>=400)) ||
    (e.type==='request' && !answered.has(e.req)));
}
const properties = {
  offset:{type:'integer',minimum:0,default:0,description:'筛选后列表中的起始位置，从零开始'},
  limit:{type:'integer',minimum:1,maximum:1000,default:500},
  anomaliesOnly:{type:'boolean',default:false,description:'只看异常、警告、缺口、失败响应及片段内未配对的请求'}
};
function valid(args) {
  return args && typeof args==='object' && !Array.isArray(args) &&
    Object.keys(args).every(k=>Object.hasOwn(properties,k)) &&
    (!('offset' in args) || (Number.isSafeInteger(args.offset) && args.offset>=0)) &&
    (!('limit' in args) || (Number.isSafeInteger(args.limit) && args.limit>=1 && args.limit<=1000)) &&
    (!('anomaliesOnly' in args) || typeof args.anomaliesOnly==='boolean');
}
async function main(){
  const data=reviewed(process.argv[2]);
  if(process.argv[3]!=='--mcp'){console.log(JSON.stringify(exe ? await viaKaboom(data) : data));return}
  let issues;
  async function read(args){
    const {offset=0,limit=500,anomaliesOnly=false}=args;
    const list=anomaliesOnly ? (issues??=anomalies(data.events)) : data.events;
    const events=list.slice(offset,offset+limit);
    let result={...data,events};
    if(exe && events.length)result=await viaKaboom(result);
    // Preserve the original response shape for a single implicit page.
    if(Object.keys(args).length || list.length>limit){
      const next=offset+events.length;
      Object.assign(result,{total:list.length,offset,nextOffset:next<list.length?next:null});
    }
    return JSON.stringify(result);
  }
  const tool={name:'read_test_evidence',description:'只读已选片段。默认每页 500 条，按 nextOffset 续读。按原编号引用，片段缺少响应不等于请求失败。',annotations:{readOnlyHint:true,openWorldHint:false},inputSchema:{type:'object',properties,additionalProperties:false}};
  for await (const line of createInterface({input:process.stdin})) {
    let q;try{q=JSON.parse(line)}catch{continue}
    if(q?.id==null)continue;
    const envelope={jsonrpc:'2.0',id:q.id};
    if(q.method==='initialize')envelope.result={protocolVersion:'2024-11-05',capabilities:{tools:{}},serverInfo:{name:'test-evidence',version:'1.0'}};
    else if(q.method==='ping')envelope.result={};
    else if(q.method==='tools/list')envelope.result={tools:[tool]};
    else if(q.method==='tools/call'&&q.params?.name===tool.name&&valid(q.params.arguments??{})){
      try{envelope.result={content:[{type:'text',text:await read(q.params.arguments??{})}]}}catch{envelope.error={code:-32603,message:'本机回读失败'}}
    }else envelope.error={code:-32601,message:'该操作未开放'};
    console.log(JSON.stringify(envelope));
  }
}
main().catch(e=>{console.error(e instanceof SyntaxError?'片段 JSON 无效':e.message);process.exitCode=1});
