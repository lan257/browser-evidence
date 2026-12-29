// Run with `node demo.mjs`. This fixture only accepts loopback requests.
import { createServer } from 'node:http';
const html = `<!doctype html>
<html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Dashboard</title>
<style>
body{font:16px/1.7 system-ui;color:#18364b;background:#edf4f6;max-width:720px;margin:5vh auto;padding:16px}
section{background:white;padding:26px;border-radius:18px}button,input{font:inherit;padding:6px 12px;margin:4px;border:1px solid #bbcccd;border-radius:9px}
button{background:#096858;color:white;cursor:pointer}li{margin-top:14px}output,[role=alert]{display:block;color:#a44}
td{border:1px solid #bbcccd;padding:6px}input{max-width:85%}
</style><section><h1>Browser Evidence · 本机验证</h1>
请仅使用虚构数据。在本页打开扩展，勾选请求概况、业务码和详细快照，开始记录。
<ol>
<li><button id="save">保存</button>发出两次并发请求。第二次先返回 HTTP 500，第一次返回 HTTP 200 和业务失败。<output></output></li>
<li><button id="query">查询</button>返回 HTTP 200 和业务码 210，显示业务未知。</li>
<li><button id="route">切换页面</button>进入示例订单，核对动态编号被替换为 :id。</li>
<li><input placeholder="示例名称"><input type="password" placeholder="演示密码（勿填真实密码）">检查普通字段和屏蔽标记。右键下表检查行信息。<table><tr><td>示例 A</td><td>待复核</td></tr></table></li>
<li><button id="notice">显示警告</button><button id="trigger">提交</button>触发前端 TypeError。打开扩展标记问题。</li>
<li>暂停后点击 <button>取消</button>，恢复后点击 <button>确定</button>。检查记录里只有后一个按钮。</li>
<li>刷新后再次保存。结束记录，预览片段。检查不含 SECRET、动态编号及演示密码。</li>
</ol></section><script>
const out=document.querySelector('output');
async function run(k){
  const r=await fetch('/api/users/987654321?sample=SECRET&mode='+k,{method:'POST',body:'SECRET'});
  const j=await r.json();
  out.textContent+=k+' HTTP '+r.status+' · '+(r.status!==200?'请求失败':j.code===210?'业务无数据':'业务失败')+'  ';
}
document.querySelector('#save').onclick=()=>{out.textContent='';run('slow');run('fail')};
document.querySelector('#query').onclick=()=>run('unknown');
document.querySelector('#trigger').onclick=()=>{throw new TypeError('SECRET')};
document.querySelector('#route').onclick=()=>{document.title='订单详情';history.pushState({},'', '/orders/987654321?q=SECRET')};
document.querySelector('#notice').onclick=()=>{
  const el=document.createElement('div');el.setAttribute('role','alert');el.textContent='警告：示例正文 SECRET';
  document.querySelector('section').prepend(el);
};
</script></html>`;
const server = createServer((req, res) => {
  const host = `127.0.0.1:${server.address().port}`;
  if (req.headers.host !== host) { res.writeHead(403); res.end(); return; }
  if (req.method === 'GET') { res.writeHead(200,{'Content-Type':'text/html;charset=utf-8'}); res.end(html); return; }
  const mode = new URL(req.url, 'http://'+host).searchParams.get('mode');
  setTimeout(() => {
    res.writeHead(mode === 'fail' ? 500 : 200, {'Content-Type':'application/json'});
    res.end(JSON.stringify({code:mode === 'unknown' ? 210 : 500,detail:'SECRET'}));
  }, mode === 'slow' ? 550 : 20);
});
server.listen(Number(process.env.DEMO_PORT ?? 19222), '127.0.0.1', () => {
  console.log(`请在测试浏览器打开 http://127.0.0.1:${server.address().port}/dashboard ，按 Ctrl+C 停止。`);
});
