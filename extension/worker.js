// Local-only MV3 recorder. Untrusted page events are reconstructed from fixed enums.
importScripts('capture.js')
const {routeTemplate,titleTemplate,fieldPattern,safeValue,credential}=globalThis.evidencePolicy
const api = chrome, local = api.storage.local, temporary = api.storage.session
const DAY = 86400000
const one = (v, choices) => choices.split(' ').includes(v) ? v : undefined
const integer = v => Number.isSafeInteger(v) && v >= 0 && v < 1e9
const ROLES = 'button link input select form control menuitem tab treeitem option'
const LABELS = '保存 查询 提交 取消 导入 导出 确定 下一步'
const text = (v, max) => {
  if (typeof v !== 'string') return undefined
  const s = v.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max)
  return s || undefined
}
const number = (v, max) => Number.isFinite(v) && v >= 0 && v <= max ? Math.round(v * 100) / 100 : undefined
const INPUT_TYPES = 'text password textarea select checkbox radio contenteditable email number search tel url date other'
const SPECIAL_KEY = /^(Enter|Escape|Tab|Backspace|Delete|Arrow(Up|Down|Left|Right)|Home|End|Page(Up|Down)|F([1-9]|1[0-2])|Shift|Control|Alt|Meta)$/
const rawText = (v, max) => typeof v === 'string' ? v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').slice(0, max) : undefined
function fieldFields(data) {
  const out = {snap: true, role: one(data.role, 'input select form control') || 'input', inputType: one(data.inputType, INPUT_TYPES) || 'other'}
  const label = text(data.label, 80); if (label) out.label = label
  if (data.redacted === true || out.inputType === 'password' || fieldPattern.test(label || '') || (typeof data.value === 'string' && credential(data.value))) out.redacted = true
  else if (typeof data.value === 'string') out.value = rawText(data.value, 200)
  if (typeof data.checked === 'boolean') out.checked = data.checked
  return out
}
function keyFields(data) {
  if (typeof data.key !== 'string' || data.key.length > 16) return undefined
  if (!SPECIAL_KEY.test(data.key) && !(/^[A-Za-z0-9]$/.test(data.key) && (data.ctrl === true || data.alt === true || data.meta === true))) return undefined
  const out = {snap: true, key: data.key}
  for (const name of ['ctrl', 'alt', 'shift', 'meta']) if (data[name] === true) out[name] = true
  return out
}
function cleanStore(store) {
  if (!store || typeof store !== 'object' || Array.isArray(store)) return undefined
  const out = {}; let budget = 16000
  for (const name of ['local', 'session']) {
    const src = store[name]
    if (!src || typeof src !== 'object' || Array.isArray(src)) continue
    const dst = {}; let count = 0
    for (const [rawKey, rawValue] of Object.entries(src)) {
      if (count >= 100 || budget <= 0) break
      const key = text(rawKey, 100)
      if (!key || typeof rawValue !== 'string') continue
      if (credential(key) || key === '__proto__') continue
      let value = safeValue(rawKey, rawValue).slice(0, 1200)
      if (value.length > budget - key.length) { value = value.slice(0, Math.max(0, budget - key.length)); out.truncated = true }
      dst[key] = value; budget -= key.length + value.length + 6; count++
    }
    out[name] = dst
  }
  if (store.truncated === true) out.truncated = true
  return out
}
function snapFields(base, data) {
  if (data.snap !== true) return base
  const out = {...base, snap: true}
  const label = text(data.label, 80); if (label) out.label = label
  for (const [key, max] of [['x', 100000], ['y', 100000], ['px', 1e8], ['py', 1e8], ['vw', 100000], ['vh', 100000], ['dpr', 100]]) {
    const v = number(data[key], max); if (v !== undefined) out[key] = key === 'dpr' ? v : Math.round(v)
  }
  if (integer(data.storeVer)) out.storeVer = data.storeVer
  if (data.storeChanged === true || data.storeChanged === false) out.storeChanged = data.storeChanged
  if (data.store) { const store = cleanStore(data.store); if (store) out.store = store }
  if (integer(data.button) && data.button <= 4) out.button = data.button
  if (data.row && typeof data.row === 'object' && !Array.isArray(data.row)) {
    const row = {}; if (integer(data.row.index)) row.index = data.row.index
    const t = text(data.row.text, 160); if (t) row.text = t
    if (Object.keys(row).length) out.row = row
  }
  return out
}
function accept(data, live, session) {
  const type = data?.type
  if (session.snapshot && type === 'page') return {type}
  if (session.snapshot && type === 'notice' && one(data.level,'error warning')) return {type,level:data.level}
  if (type === 'click' || (type === 'contextmenu' && session.snapshot)) {
    const base = {type, role: one(data.role, ROLES) || 'control'}
    return session.snapshot && data.snap === true ? snapFields(base, data) : {...base, label: one(data.label, LABELS)}
  }
  if (session.snapshot && data?.snap === true && (type === 'change' || type === 'input')) return {type, ...fieldFields(data)}
  if (session.snapshot && data?.snap === true && type === 'key') {
    const key = keyFields(data); return key ? {type, ...key} : undefined
  }
  if (['change','submit'].includes(type)) return {type, role:one(data.role,ROLES) || 'control', label:one(data.label,LABELS)}
  const kind = one(data?.kind,'TypeError ReferenceError SyntaxError Error NetworkError AbortError TimeoutError')
  if (type==='error') return {type,kind:kind||'Error',line:integer(data.line)?data.line:undefined}
  if (!session.network || !integer(data?.req)) return
  const key = String(data.req)
  if (type==='request' && !live.pending[key]) {
    const req = ++session.counter
    live.pending[key]=req
    return {type,req,...(session.snapshot && data.path ? {path:routeTemplate(data.path)} : {}),method:one(data.method,'GET POST PATCH PUT DELETE HEAD OPTIONS')||'OTHER'}
  }
  if(type==='response' && live.pending[key]) {
    const req=live.pending[key]; delete live.pending[key]
    return {type,req,kind,status:integer(data.status)&&data.status<=599?data.status:0,ms:Number.isFinite(data.ms)?Math.min(DAY,Math.max(0,Math.round(data.ms))):0,business:session.business && data.status===200 ? one(data.business,'成功 失败')||'未知':'未知'}
  }
}
function append(s,type,extra={},when=Date.now()) {
  const previous=s.events.at(-1)?.t ?? s.start
  const t=Number.isSafeInteger(when)&&when>=s.start&&when<=Date.now()+1000?Math.max(previous,when):Math.max(previous,Date.now())
  s.events.push({...extra,n:s.events.length+1,t,type})
}
async function alias(origin) {
  const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(origin))
  return '项目-'+Array.from(new Uint8Array(hash,0,4),x=>x.toString(16).padStart(2,'0')).join('')
}
async function disconnect(live) {
  if(!live)return
  const target={tabId:live.tab,documentIds:[live.doc]}
  const args=[live.token || 'inactive']
  const cleanup = Promise.allSettled([
    api.scripting.executeScript({target,world:'MAIN',args,func:key=>{window.__evidenceStop?.(key)}}),
    api.scripting.executeScript({target,args,func:key=>{globalThis.evidenceOff?.(key)}})
  ])
  // Frozen tabs can defer script execution indefinitely. Never block a stop on cleanup.
  let timer
  try { await Promise.race([cleanup,new Promise(resolve=>{timer=setTimeout(resolve,500)})]) }
  finally { clearTimeout(timer) }
}
async function attach(live,s) {
  const target={tabId:live.tab,documentIds:[live.doc]}
  live.token=crypto.randomUUID();live.pending={};live.anchor=null
  await api.scripting.executeScript({target,func:(token)=>{
    globalThis.evidenceOff?.()
    const listen=e=>{
      if(e.source===window && e.origin===location.origin && e.data?.channel==='evidence-v1' && e.data.token===token)
        chrome.runtime.sendMessage({op:'event',token,event:e.data.event}).catch(()=>globalThis.evidenceOff?.())
    }
    globalThis.evidenceOff=key=>{if(!key||key===token)window.removeEventListener('message',listen)}
    window.addEventListener('message',listen)
  },args:[live.token]})
  await api.scripting.executeScript({target,world:'MAIN',files:['capture.js']})
  const before=Date.now()
  const [started]=await api.scripting.executeScript({target,world:'MAIN',func:(origin,...args)=>location.origin===origin && window.__evidenceStart(...args),args:[live.origin,live.token,s.network,s.business,s.snapshot===true]})
  const after=Date.now()
  const perf=started?.result?.ok===true?started.result.perf:null
  if(!Number.isFinite(perf))throw Error('attach')
  // Anchor the page's monotonic clock to the worker wall clock; event times use only differences of the former.
  // Midpoint reduces the constant bias from the injection round-trip; it does not affect event intervals.
  live.anchor={perf,wall:Math.round((before+after)/2)}
}
async function badge(text){await api.action.setBadgeText({text}).catch(()=>{})}
async function handle(m,sender={},events) {
  let {sessions=[],last=0}=await local.get(['sessions','last'])
  let {live,error=''}=await temporary.get(['live','error'])
  const op=m.op, now=Date.now()
  const current=()=>sessions.find(x=>x.id===live?.id)
  let dirty=false
  const view=()=>({sessions,active:live?.id||null,paused:!!live?.paused,error,last})
  const stop=async reason=>{
    const s=current();if(s){append(s,'stop');s.end=s.events.at(-1).t;s.reason=reason;dirty=true}
    await disconnect(live);live=null
  }
  try {
    if(current()?.end) { await disconnect(live);live=null;dirty=true }
    if(live && !current())await stop('无记录')
    if(current()?.start<=now-DAY)await stop('到期')
    sessions=sessions.filter(s=>{if(s.start<=now-DAY){dirty=true;return false}return true})
    for(const s of sessions)if(!s.end && s.id!==live?.id){append(s,'stop',{},s.events.at(-1)?.t||s.start);s.end=s.events.at(-1).t;s.reason='浏览器中断';dirty=true}
    if(live && (op==='state'||op==='event')){
      const tab=await api.tabs.get(live.tab).catch(()=>null)
      if(!tab || !tab.url || new URL(tab.url).origin!==live.origin){
        if(tab && !tab.url)error='站点权限不可用，已停止'
        await stop(!tab?'标签页已关闭':error||'已离开授权站点')
      }
    }
    if(op==='start'&&!live){
      const tab=await api.tabs.get(m.tab)
      if(!tab.active||!/^https?:\/\//.test(tab.url||''))throw Error('access')
      const origin=new URL(tab.url).origin
      const frame=await api.webNavigation.getFrame({tabId:m.tab,frameId:0})
      if(!frame?.documentId || new URL(frame.url).origin!==origin)throw Error('access')
      const s={id:crypto.randomUUID(),site:await alias(origin),start:now,end:null,events:[],counter:0,network:!!m.network,business:!!m.network&&!!m.business,snapshot:!!m.snapshot}
      live={id:s.id,origin,tab:m.tab,doc:frame.documentId,paused:false}
      await attach(live,s);sessions.unshift(s);append(s,'start');dirty=true;error=''
    }else if(op==='clear' && m.id!==live?.id){sessions=sessions.filter(s=>s.id!==m.id);dirty=true}
    else if(live){
      const s=current()
      if(op==='event'&&!live.paused && sender.tab?.id===live.tab && sender.documentId===live.doc && sender.origin===live.origin && sender.frameId===0 && m.token===live.token){
        for (const event of events) {
          const e=accept(event,live,s)
          if (!e) continue
          // Never trust an absolute page epoch; anchor the page's monotonic performance clock instead.
          const previous=s.events.at(-1)?.t??s.start,received=Date.now()
          let when=received
          const perf=event?.perf
          if(Number.isFinite(perf)){
            let anchor=live.anchor
            if(!anchor||!Number.isFinite(anchor.perf)||!Number.isFinite(anchor.wall))anchor=live.anchor={perf,wall:received}
            const estimate=Math.round(anchor.wall+(perf-anchor.perf))
            // The anchor is taken after the injection round-trip, so a valid page timestamp can be slightly ahead
            // of worker receipt time. Do not clamp that away: it would distort request/response intervals.
            if(Number.isFinite(estimate)){
              if(estimate>=previous&&estimate<=received+60000)when=estimate
              else when=Math.max(previous,Math.min(received,estimate))
            }
          }
          if (s.snapshot && (e.type !== 'response' || s.business)) Object.assign(e, globalThis.evidencePolicy.diagnostics(event))
          if(s.snapshot && typeof event.route==='string') {
            e.route=routeTemplate(event.route)
            e.title=titleTemplate(event.title)
          }
          append(s,e.type,e,when);dirty=true
        }
      }else if(op==='mark'){append(s,'mark');dirty=true}
      else if(op==='stop')await stop('手动结束')
      else if(op==='pause'&&!live.paused){live.paused=true;await disconnect(live);live.token=null;append(s,'pause');dirty=true}
      else if(op==='resume'&&live.paused){await attach(live,s);live.paused=false;append(s,'gap');append(s,'resume');dirty=true}
      else if(op==='revoke'){error='权限已撤销，记录已停止';await stop(error)}
      else if(op==='removed'&&live.tab===m.tab)await stop('标签页已关闭')
      else if(op==='nav'&&m.tab===live.tab){
        if(m.origin!==live.origin)await stop('已离开授权站点')
        else if(m.doc!==live.doc){live.doc=m.doc;append(s,'gap');dirty=true;if(!live.paused)await attach(live,s)}
      }
    }
    if(dirty){const t=Date.now();await local.set({sessions,last:t});last=t}
    if(dirty||op==='start'||op==='revoke'){await temporary.set({live:live||null,error});await badge(live?(live.paused?'Ⅱ':'REC'):error?'!':'')}
    return view()
  } catch(e) {
    await disconnect(live);live=null
    error=dirty?'本地写入或采集失败，已停止。检查容量和权限，最后有效时间见上次保存':'未获得当前网页权限或注入失败，已停止。请在普通网页上重新授权'
    await temporary.set({live:null,error});await badge('!')
    return {...view(),sessions:((await local.get('sessions')).sessions||[]).filter(s=>s.start>now-DAY)}
  }
}
let chain=Promise.resolve()
// Coalesce only pending events from the same authorized document. Commands,
// navigation and a running batch are barriers. All replies follow persistence.
let pendingBatch
function queue(m,sender){
  const batch=pendingBatch
  if(m.op==='event' && batch && batch.events.length<32 && batch.token===m.token &&
      batch.sender.tab?.id===sender.tab?.id && batch.sender.documentId===sender.documentId &&
      batch.sender.origin===sender.origin && batch.sender.frameId===sender.frameId){
    batch.events.push(m.event)
    return batch.promise
  }
  const item=m.op==='event'?{sender,token:m.token,events:[m.event]}:undefined
  pendingBatch=item
  const next=chain.then(()=>{
    if(pendingBatch===item)pendingBatch=undefined
    return handle(m,sender,item?.events)
  })
  if(item)item.promise=next
  chain=next.catch(()=>{})
  return next
}
api.runtime.onMessage.addListener((m,sender,reply)=>{
  const event=m?.op==='event'
  if(!event && (sender.url!==api.runtime.getURL('popup.html') || !['state','start','pause','resume','stop','clear','mark'].includes(m?.op)))return
  queue(m,sender).then(v=>reply(event?true:v),()=>reply({error:'存储不可用，无法核实状态',sessions:[]}));return true
})
api.webNavigation.onCommitted.addListener(d=>{if(!d.frameId)queue({op:'nav',tab:d.tabId,doc:d.documentId,origin:new URL(d.url).origin})})
api.tabs.onRemoved.addListener(tab=>queue({op:'removed',tab}))
api.tabs.onReplaced.addListener((_,tab)=>queue({op:'removed',tab}))
api.permissions.onRemoved.addListener(()=>queue({op:'revoke'}))
api.alarms.onAlarm.addListener(()=>queue({op:'state'}))
api.runtime.onStartup.addListener(()=>queue({op:'state'}))
api.runtime.onInstalled.addListener(()=>queue({op:'state'}))
api.alarms.create('expiry',{periodInMinutes:1})
local.setAccessLevel({accessLevel:'TRUSTED_CONTEXTS'})
