import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { writeFileSync,mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import sample from './example.json' with {type:'json'};
const dir=mkdtempSync(join(tmpdir(),'browser-evidence-bridge-'));
const reader=fileURLToPath(new URL('./read.mjs',import.meta.url));
function run(name,data,requests){
  const file=join(dir,name+'.json');writeFileSync(file,JSON.stringify(data));
  return spawnSync(process.execPath,[reader,file,...(requests?['--mcp']:[])],{encoding:'utf8',timeout:25000,input:requests?.map(([method,params],i)=>JSON.stringify({jsonrpc:'2.0',id:i+1,method,params})).join('\n')+'\n'});
}
assert.equal(run('time',{...sample,end:sample.start}).status,1);
assert.equal(run('label',{...sample,events:[{...sample.events[0],label:'DO-NOT-EXPORT'}]}).status,1);
const call={name:'read_test_evidence',arguments:{}};
const check=run('controlled',{...sample,events:sample.events.map(e=>({...e,body:'DO-NOT-EXPORT'}))},[['initialize',{}],['tools/list',{}],['tools/call',{...call,arguments:{file:'elsewhere'}}],['tools/call',{name:'interact'}],['tools/call',call],['tools/call',call]]);
assert.equal(check.status,0,check.stderr);
assert(!check.stdout.includes('DO-NOT-EXPORT'));
const rows=check.stdout.trim().split('\n').map(s=>JSON.parse(s));
assert.equal(rows[1].result.tools.length,1);
assert.equal(rows[2].error.code,-32601);assert.equal(rows[3].error.code,-32601);
for(let i of [4,5])assert.deepEqual(JSON.parse(rows[i].result.content[0].text),sample);
console.log('PASS range, unsafe label, unknown fields, tool list, path injection, browser command rejection, exact roundtrip, reread');
const snapEvent={n:1,t:sample.start+500,type:'click',role:'menuitem',label:'新增案件',snap:true,x:12,y:34,px:12,py:34,vw:1280,vh:720,dpr:1,storeVer:1,storeChanged:true,store:{local:{'layout-setting':'{"theme":"dark"}','Demo-Token':'[已屏蔽]'},session:{selectedCase:'case-42'}}};
const snapData={...sample,events:[snapEvent,{n:2,t:sample.start+600,type:'contextmenu',role:'control',snap:true,button:2,x:50,y:60,px:50,py:60,row:{index:2,text:'案例A 第二列'},storeVer:1,storeChanged:false},{n:3,t:sample.start+700,type:'input',role:'input',inputType:'text',label:'客户姓名',value:'张三',snap:true},{n:4,t:sample.start+800,type:'key',key:'Enter',snap:true}]};
const snapRun=run('snapshot',snapData);assert.equal(snapRun.status,0,snapRun.stderr);assert.deepEqual(JSON.parse(snapRun.stdout),snapData);console.log('PASS snapshot fields roundtrip');
const leak={...sample,events:[{...snapEvent,n:1,t:sample.start+500,store:{local:{'Demo-Token':'DO-NOT-EXPORT'}}}]};
const leakRun=run('snapshot-secret',leak);assert.equal(leakRun.status,0,leakRun.stderr);assert(!leakRun.stdout.includes('DO-NOT-EXPORT'));assert(leakRun.stdout.includes('[已屏蔽]'));console.log('PASS snapshot credential masking');
const leakInput={...sample,events:[{n:1,t:sample.start+500,type:'input',role:'input',inputType:'password',label:'密码',redacted:true,value:'DO-NOT-EXPORT',snap:true}]};
const leakInputRun=run('snapshot-input-secret',leakInput);assert.equal(leakInputRun.status,0,leakInputRun.stderr);assert(!leakInputRun.stdout.includes('DO-NOT-EXPORT'));console.log('PASS redacted input value is dropped');
const privateData = run('private-fields', {...sample,events:[
  {...sample.events[1],path:'/api/users/123456?secret=DO-NOT-EXPORT',route:'/orders/123456',title:'DO-NOT-EXPORT'},
  {...sample.events[3],message:'DO-NOT-EXPORT',text:'DO-NOT-EXPORT'}
]});
assert.equal(privateData.status,0,privateData.stderr);
assert(!privateData.stdout.includes('DO-NOT-EXPORT'));
const [request, alert] = JSON.parse(privateData.stdout).events;
assert.equal(request.path,'/api/users/:id');
assert.equal(request.route,'/orders/:id');
assert.equal(alert.level,'error');
assert.equal(run('invalid-notice',{...sample,events:[{...sample.events[3],level:'DO-NOT-EXPORT'}]}).status,1);
console.log('PASS private route, title and notice sanitization');
const many={...sample,events:Array.from({length:1397},(_,i)=>({...sample.events[2],n:i+1,t:sample.start+Math.floor(i/2)}))};
const bulk=run('bulk',many);assert.equal(bulk.status,0,bulk.stderr);assert.deepEqual(JSON.parse(bulk.stdout),many);
function query(data,...args){
  const res=run('pages',data,args.map(a=>['tools/call',{...call,arguments:a}]));
  assert.equal(res.status,0,res.stderr);
  return res.stdout.trim().split('\n').map(line=>{const item=JSON.parse(line);return item.error || JSON.parse(item.result.content[0].text)});
}
const pages=query(many,{},{offset:500},{offset:1000},{offset:1397},{offset:1,limit:1000});
assert.deepEqual(pages.map(p=>p.nextOffset),[500,1000,null,null,1001]);
assert.deepEqual(pages.slice(0,3).flatMap(p=>p.events),many.events);
assert.equal(pages[3].events.length,0);
assert(pages.every(p=>p.total===1397));
assert(query(sample,{offset:-1},{offset:0.1},{limit:0},{limit:1001},{anomaliesOnly:1},{path:'another.json'}).every(x=>x.code===-32601));
const diagnostics={...sample,events:[...sample.events,
  {type:'response',n:5,t:sample.end,req:2,status:200,business:'失败',code:409,hint:'服务异常'},
  {type:'error',n:6,t:sample.end,column:4,hint:'DO-NOT-EXPORT',frames:[{source:'/api/orders/DO-NOT-EXPORT',line:3,column:4}]},
  {type:'gap',n:7,t:sample.end},{type:'request',n:8,t:sample.end,req:3}]};
const [issues]=query(diagnostics,{anomaliesOnly:true});
assert.deepEqual(issues.events.map(e=>e.n),[3,4,5,6,7,8]);
assert.equal(issues.events[2].code,409);assert.equal(issues.events[2].hint,'服务异常');
assert.equal(issues.events[3].frames[0].source,'/api/orders/:id');
assert(!JSON.stringify(issues).includes('DO-NOT-EXPORT'));
console.log('PASS 1397 events, pagination, anomaly filter, query safety and diagnostic masking');
