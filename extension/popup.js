'use strict';
const $ = id => document.getElementById(id);
const operations = ['start','pause','resume','mark','stop','clear'];
const titles = {click:'点击',contextmenu:'右键',input:'输入',key:'按键',change:'变更',submit:'提交',error:'前端异常',page:'页面',notice:'页面提示',request:'请求',response:'响应',mark:'⚑ 问题标记',gap:'记录缺口',start:'开始',stop:'结束',pause:'暂停',resume:'恢复'};
const manifest = chrome.runtime.getManifest();
$('version').textContent='v'+manifest.version;
const host='xyz.zephinity.browser_evidence';
let candidate='', installing=false;
const validVersion=v=>typeof v==='string'&&/^\d{1,5}(\.\d{1,5}){1,3}$/.test(v)&&v.split('.').every(n=>Number(n)<=65535);
const rank=v=>v.split('.').concat('0','0','0').slice(0,4).reduce((a,b)=>a*65536n+BigInt(b),0n);
async function reloadIfReady(){
  if(manifest.update_url||state.active||busy||installing||!Array.isArray(state.sessions))return false;
  try{
    const disk=await (await fetch(chrome.runtime.getURL('manifest.json'),{cache:'no-store'})).json();
    if(disk.name!==manifest.name||!validVersion(disk.version)||rank(disk.version)<=rank(manifest.version))return false;
    if((await chrome.runtime.sendMessage({op:'state'})).active||busy)return false;
    $('updateResult').textContent='新版已就绪，正在重新加载…';chrome.runtime.reload();return true;
  }catch{return false}
}
async function checkUnpacked(){
  if(await reloadIfReady())return;
  let latest;
  try{
    const r=await fetch('https://api.github.com/repos/lan257/browser-evidence/releases/latest',{credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(10000)});
    if(!r.ok)throw Error();latest=(await r.json()).tag_name.replace(/^v/,'');
    if(!validVersion(latest))throw Error();
  }catch{
    const reply=await chrome.runtime.sendNativeMessage(host,{op:'check'});
    if(!reply?.ok||!validVersion(reply.version))throw Error();latest=reply.version;
  }
  if(rank(latest)>rank(manifest.version)){
    candidate=latest;$('installUpdate').hidden=false;$('installUpdate').textContent='立即更新至 v'+latest;
    $('updateResult').textContent=`发现新版 ${latest}。点击后由本机助手验签安装并重新加载，请保持弹窗打开。`;
  }else $('updateResult').textContent=`已是最新版本 v${manifest.version}。`;
}
$('installUpdate').onclick=async()=>{
  if(!candidate||busy||installing||state.active)return;
  const result=$('updateResult');installing=true;
  $('start').disabled=$('checkUpdate').disabled=$('installUpdate').disabled=true;
  result.textContent='正在下载并核验签名，请保留弹窗…';
  try{
    if((await chrome.runtime.sendMessage({op:'state'})).active){result.textContent='请先结束记录。';return}
    const reply=await chrome.runtime.sendNativeMessage(host,{op:'install',version:candidate});
    if(!reply?.ok||reply.version!==candidate){result.textContent=reply?.error||'未确认版本，请重新检查更新。';return}
    if((await chrome.runtime.sendMessage({op:'state'})).active){result.textContent='已安装，结束记录后再打开弹窗生效。';return}
    result.textContent='安装完成，正在重新加载…';chrome.runtime.reload();
  }catch{result.textContent='未连接到更新助手。请先为当前安装目录配置助手，再重试。';$('helper').hidden=false}
  finally{installing=false;$('checkUpdate').disabled=$('installUpdate').disabled=false;$('start').disabled=!tab?.origin||busy}
};
$('checkUpdate').onclick=async()=>{
  const result=$('updateResult');
  candidate='';$('installUpdate').hidden=$('helper').hidden=true;
  if(!manifest.update_url&&!state.active){
    $('checkUpdate').disabled=true;result.textContent='正在查询最新发行版…';
    try{await checkUnpacked()}catch{result.textContent='未能读取最新版本，请检查网络或打开发布页。';$('helper').hidden=false}
    finally{$('checkUpdate').disabled=false}return;
  }
  if(state.active){result.textContent='请先结束记录，再检查更新。';return}
  $('checkUpdate').disabled=true;
  result.textContent='正在通过浏览器检查更新…';
  try{
    const {status,version}=await chrome.runtime.requestUpdateCheck();
    if(status==='update_available')result.textContent=`发现新版 ${version||''}，安装时间由浏览器决定。请关闭弹窗后重新打开核对版本。`;
    else if(status==='throttled')result.textContent='浏览器限制了检查频率，请稍后重试。';
    else if(status==='no_update')result.textContent='浏览器未返回可用更新。更新受浏览器策略限制，可到发布页核对。';
    else throw Error('Unsupported update response');
  }catch{result.textContent='浏览器无法检查更新，请到发布页核对版本。'}
  finally{$('checkUpdate').disabled=false}
};
let usagePending=false;
async function refreshUsage(){
  if(usagePending)return;
  usagePending=true;
  try{
    const bytes=await chrome.storage.local.getBytesInUse(null);
    const quota=chrome.storage.local.QUOTA_BYTES;
    const mib=n=>(n/1048576).toFixed(1);
    const nearLimit=bytes>=quota*.8;
    $('usage').textContent=`本机 ${mib(bytes)} / ${mib(quota)} MiB`+(nearLimit?' · 容量不足，请导出并清理旧会话':'');
    $('usage').classList.toggle('warn',nearLimit);
  }catch{$('usage').textContent='暂时无法读取容量'}
  finally{usagePending=false}
}
const fmt = (t,full=false) => {
  if (!Number.isFinite(t)||!t) return '—';
  const d = new Date(t);
  return (full ? d.toLocaleDateString('sv-SE')+' ' : '')+d.toTimeString().slice(0,8)+'.'+String(d.getMilliseconds()).padStart(3,'0');
};
let state = {sessions:[]}, tab, busy=false, selected='', slice=null, lastList='', lastEvents='';
function options(id, rows) {
  const previous = $(id).value;
  $(id).replaceChildren(...rows.map(([value,label])=>new Option(label,value)));
  if(rows.some(([value])=>String(value)===previous)) $(id).value=previous;
}
function alertText(msg='') { $('notice').textContent=msg; $('notice').hidden=!msg; }
function closePreview(){ $('export').hidden=true; $('packet').value=''; $('result').textContent=''; }
function resetRange(){ $('from').value=$('to').value=$('marks').value='';closePreview();lastEvents=''; }
function current(){return state.sessions.find(s=>s.id===selected)}
function failure(e){return e.type==='error'||e.type==='notice'&&e.level==='error'||e.business==='失败'||e.status>=400||(e.type==='response'&&!e.status)}
function describe(e){
  const req=e.req!=null?'R'+e.req:'';
  const info=[titles[e.type]||'事件',req,e.method,e.path,e.role,e.label,e.kind];
  if(e.type==='notice')info.push(e.level==='warning'?'警告':'错误');
  if(e.title||e.route)info.push([e.title,e.route].filter(Boolean).join(' '));
  if(e.line)info.push('行 '+e.line+(e.column?' 列 '+e.column:''));
  if(e.code!=null)info.push('业务码 '+e.code);
  if(e.hint)info.push(e.hint);
  if(e.frames?.length)info.push(e.frames.map(f=>`${f.source}:${f.line}:${f.column}`).join(' ← '));
  if(e.x!=null)info.push('('+e.x+','+e.y+')');
  if(e.type==='input'||(e.type==='change'&&e.inputType))info.push(e.inputType,e.redacted?'[已屏蔽]':(e.value!=null?'“'+e.value+'”':''),e.checked!=null?'选中='+e.checked:'');
  if(e.type==='key')info.push(e.key,[e.ctrl?'Ctrl':'',e.alt?'Alt':'',e.shift?'Shift':'',e.meta?'Meta':''].filter(Boolean).join('+'));
  if(e.row&&e.row.text)info.push('行'+(e.row.index??'?')+' '+e.row.text);
  if(e.store)info.push('存储快照 L'+Object.keys(e.store.local||{}).length+'/S'+Object.keys(e.store.session||{}).length+(e.storeChanged?'（有变化）':''));
  else if(e.storeVer)info.push('存储版本 #'+e.storeVer);
  if(e.type==='response')info.push(e.status?'HTTP '+e.status:'未收到响应',e.ms!=null?e.ms+' ms':'','业务'+(e.business||'未知'));
  return info.filter(Boolean).join(' · ');
}
function selectEvents(s){
  const lower=$('from'),upper=$('to');
  const begin=lower.value?new Date(lower.value).getTime():-Infinity;
  const end=upper.value?new Date(upper.value).getTime():Infinity;
  if(!lower.validity.valid||!upper.validity.valid||!(begin<=end))return null;
  const scoped=s.events.filter(e=>e.t>=begin&&e.t<=end);
  const focus=$('marks').value;
  if(!focus)return scoped;
  const pos=scoped.findIndex(e=>String(e.n)===focus&&e.type==='mark');
  return pos<0?[]:scoped.slice(Math.max(pos-3,0),pos+4);
}
function review(){
  const s=current();slice=null;
  $('detail').hidden=!s; $('empty').hidden=!!s; $('clear').disabled=!s||s.id===state.active||busy;
  if(!s){resetRange();$('timeline').replaceChildren();return}
  const key=[s.id,s.events.length,s.events.at(-1)?.n,s.end,s.reason,$('from').value,$('to').value,$('marks').value,$('from').validity.valid,$('to').validity.valid].join('|');
  const changed=key!==lastEvents;
  if(changed){
    lastEvents=key;
    options('marks',[['','全部事件'],...s.events.filter(e=>e.type==='mark').map(e=>[e.n,'⚑ #'+e.n+' 前后各 3 条'])]);
    const ended=s.end?`${s.reason||'已结束'} ${fmt(s.end,true)}`:s.id===state.active?'进行中':'结束状态未确认';
    $('meta').textContent=[`开始 ${fmt(s.start,true)}`,ended,s.network?'含请求':'无网络采集',s.snapshot?'详细快照':'基础记录'].join(' · ');
  }
  const events=selectEvents(s);
  if(events?.length) slice={id:s.id,site:s.site,start:events[0].t,end:events.at(-1).t,network:s.network,events};
  $('preview').disabled=!slice;
  if(!changed)return;
  closePreview();
  $('count').textContent=`${events?.length||0} / ${s.events.length} 条`;
  const bad=events?.filter(failure)||[];
  const gap=events?.some(e=>['pause','resume','gap'].includes(e.type));
  const warnings=events?.filter(e=>e.type==='notice'&&e.level==='warning')||[];
  const answered=new Set(s.events.filter(e=>e.type==='response').map(e=>e.req));
  const unmatched=events?.filter(e=>e.type==='request'&&!answered.has(e.req))||[];
  let summary=[];
  if(!events)summary.push('请填写有效的起止日期时间，结束不能早于开始。');
  else if(!events.length)summary.push('选定范围内没有事件，请调整时段或标记。');
  else {
    if(bad.length)summary.push(`异常 ${bad.length} 条，最近 #${bad.at(-1).n} ${describe(bad.at(-1))}。请按编号核对请求或检查前端处理函数。`);
    if(!s.network)summary.push('未启用网络采集，无法判断是否发出请求。请开启后复测。');
    else if(gap)summary.push('片段含采集中断，请检查暂停或刷新时间。');
    else if(!events.some(e=>['request','response'].includes(e.type)))summary.push('片段中未观察到请求，请检查控件绑定和时间范围。');
    else if(!bad.length&&!warnings.length&&!unmatched.length)summary.push('未发现明确异常，HTTP 成功时仍需核对业务结果。');
    if(warnings.length)summary.push(`页面警告 ${warnings.length} 条，最近 #${warnings.at(-1).n}。`);
    if(unmatched.length)summary.push(`${unmatched.length} 个请求未匹配到响应（${unmatched.slice(0,3).map(e=>'R'+e.req).join('、')}${unmatched.length>3?'…':''}），可能仍在等待或记录中断。`);
    if(events.length>1000)summary.push('长会话可完整保存，建议下载 JSON 后分页阅读。');
    summary.push('时间相邻不代表存在因果关系。');
  }
  $('summary').textContent=summary.join('');$('summary').classList.toggle('warn',!!(bad.length||warnings.length||unmatched.length||gap||!events));
  const nodes=(events||[]).map(e=>{
    const row=document.createElement('li');row.className=failure(e)||e.type==='notice'||e.type==='gap'?'warn':e.type==='mark'?'mark':'';
    for(const text of ['#'+e.n,fmt(e.t)]){const cell=document.createElement('small');cell.textContent=text;row.append(cell)}
    const message=document.createElement('span');message.textContent=describe(e);row.append(message);return row;
  });
  $('timeline').replaceChildren(...nodes);
  $('timeline').scrollTop=$('marks').value?0:$('timeline').scrollHeight;
}
function render(preferLatest=false){
  const active=state.sessions.find(s=>s.id===state.active);
  const latest=state.sessions[0];
  const status=$('status');status.textContent=state.error?'采集异常':active?(state.paused?'已暂停':'记录中'):latest?.end?'已结束':'未记录';
  refreshUsage();
  status.className=state.error||state.paused?'warn':active?'live':'';
  $('setup').hidden=!!active;$('controls').hidden=!active;
  $('pause').hidden=!!state.paused;$('resume').hidden=!state.paused;$('mark').disabled=!!state.paused;
  $('scope').textContent=active?active.site+' · 当前记录范围':tab?.origin||'请在 HTTP 或 HTTPS 网页中开始';
  $('start').disabled=!tab?.origin||busy||installing;
  $('installUpdate').disabled=!!active||installing;
  const health=active?`开始 ${fmt(active.start)} · ${active.events.length} 条 · ${active.network?'请求已启用':'无网络采集'}${active.snapshot?' · 详细快照':''}`:latest?.end?`${latest.reason||'已结束'} ${fmt(latest.end)} · ${latest.events.length} 条`:'';
  $('health').textContent=[health,state.last?'最后保存 '+fmt(state.last):''].filter(Boolean).join(' · ');
  alertText(state.error);
  if(preferLatest||!current()){selected=state.sessions[0]?.id||'';resetRange()}
  const list=state.sessions.map(s=>s.id).join('|');
  if(list!==lastList||!$('history').options.length){
    options('history',list?state.sessions.map(s=>[s.id,`${s.site} · ${fmt(s.start,true)}`]):[['','暂无会话']]);lastList=list;
  }
  $('history').value=selected; $('history').disabled=!selected;review();
}
async function activeTab(){
  const [target]=await chrome.tabs.query({active:true,currentWindow:true});
  if(!target?.url||!/^https?:\/\//i.test(target.url))return null;
  return {id:target.id,origin:new URL(target.url).origin};
}
let pendingPoll=null;
async function send(op){
  if(busy)return;
  const polling=op==='state';
  if(polling&&pendingPoll)return;
  const message={op};
  if(op==='clear'){
    message.id=selected;
    if(!message.id||!confirm(`确认清除 ${current().site} ${fmt(current().start,true)} 的本机记录？已复制片段不受影响。`))return;
  }
  // A slow refresh must never swallow a user action, especially Stop.
  const poll=polling?Symbol():null;
  pendingPoll=poll;
  busy=!polling;
  try{
    if(op==='stop')$('status').textContent='正在结束…';
    if(op==='start'){
      const target=await activeTab();
      if(!target||target.id!==tab?.id||target.origin!==tab?.origin){tab=target;render();alertText('当前页面已改变，请确认记录范围后再开始。');return}
      Object.assign(message,{tab:target.id,network:$('network').checked,business:$('network').checked&&$('business').checked,snapshot:$('snapshot').checked});
    }
    const next=await chrome.runtime.sendMessage(message);
    if(polling&&pendingPoll!==poll)return;
    if(!Array.isArray(next?.sessions))throw Error('missing state');
    state=next;
    if(op==='start'&&state.active){
      $('snapshot').checked=$('business').checked=false;
      $('snapshotNote').hidden=true;
    }
    busy=false;render(['start','mark','stop'].includes(op));
    if(op==='stop'&&!state.error&&(state.active||!state.sessions[0]?.end))alertText('未确认结束，请重新查看记录状态。');
  }catch{
    if(polling&&pendingPoll!==poll)return;
    closePreview();$('status').textContent='连接中断';$('status').className='warn';
    alertText('无法读取记录服务，请检查扩展权限和连接。最后保存 '+fmt(state?.last));
    $('start').disabled=$('preview').disabled=true;
  }finally{
    if(!polling)busy=false;
    if(pendingPoll===poll)pendingPoll=null;
  }
}
for(const op of operations)$(op).onclick=()=>send(op);
$('network').onchange=()=>{$('business').disabled=!$('network').checked;if($('business').disabled)$('business').checked=false};
$('snapshot').onchange=()=>{$('snapshotNote').hidden=!$('snapshot').checked};
$('history').onchange=()=>{selected=$('history').value;resetRange();review()};
$('reset').onclick=()=>{resetRange();review()};
for(const id of ['from','to','marks'])$(id).oninput=()=>{closePreview();review()};
$('preview').onclick=()=>{if(slice){$('packet').value=JSON.stringify(slice,null,2);$('export').hidden=false;$('packet').scrollIntoView({block:'nearest'})}};
$('cancel').onclick=closePreview;
$('saveFile').onclick=()=>{
  if(!slice||$('export').hidden)return;
  if(!$('packet').value)return;
  const a=document.createElement('a');
  a.download=`evidence-${slice.id}-${slice.start}.json`;
  a.href=URL.createObjectURL(new Blob([$('packet').value],{type:'application/json'}));
  a.click();setTimeout(()=>URL.revokeObjectURL(a.href),2000);
  $('result').textContent='已请求保存，导出副本需自行保管';
};
$('copy').onclick=async()=>{
  if(!slice||$('export').hidden)return;
  try{await navigator.clipboard.writeText($('packet').value);$('result').textContent='已复制'}
  catch{$('packet').select();$('result').textContent='请按 Ctrl+C 复制'}
};
(async()=>{try{tab=await activeTab()}catch{tab=null}await send('state');await reloadIfReady();setInterval(()=>{if(!document.hidden&&!busy)send('state')},1500)})();
