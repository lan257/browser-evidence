// Run once for a Windows unpacked install. No service or scheduled task.
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync,realpathSync,existsSync,mkdirSync,copyFileSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
assert(process.platform==='win32' && process.argv.length===4,'node scripts/setup.mjs <extension directory> <extension id>');
const dir=realpathSync(process.argv[2]),id=process.argv[3];
assert(/^[a-p]{32}$/.test(id));
const m=JSON.parse(readFileSync(join(dir,'manifest.json'),'utf8'));
assert(m.name==='Browser Evidence 测试留证'&&!m.update_url&&!m.key&&!existsSync(join(dirname(dir),'.git')));
const expected=createHash('sha256').update(dir,'utf16le').digest('hex').slice(0,32).replace(/./g,c=>String.fromCharCode(97+parseInt(c,16)));
assert.equal(id,expected,'Verify the unpacked extension path and ID in your browser');
const name='xyz.zephinity.browser_evidence',root=join(process.env.LOCALAPPDATA,'BrowserEvidence','Updater');
const manifest=join(root,'host.json'),launcher=join(root,'launch.cmd');
assert(!/[%!\r\n"]/u.test(root+process.execPath));
const keys=['Chromium','Google\\Chrome'].map(k=>`HKCU\\Software\\${k}\\NativeMessagingHosts\\${name}`);
const reg=(...args)=>execFileSync(join(process.env.SystemRoot,'System32','reg.exe'),args,{encoding:'utf8',stdio:['ignore','pipe','pipe']});
for(const key of keys){let current;try{current=reg('query',key,'/ve')}catch(e){if(e.status!==1)throw e} if(current)assert(current.includes(manifest),'Another updater is already configured');}
if(existsSync(root))assert(JSON.parse(readFileSync(join(root,'config.json'),'utf8')).id===id,'This updater already belongs to another extension');
mkdirSync(root,{recursive:true});
for(const file of ['native.mjs','update.mjs'])copyFileSync(fileURLToPath(new URL(file,import.meta.url)),join(root,file));
writeFileSync(join(root,'config.json'),JSON.stringify({id,dir}));
writeFileSync(launcher,`@echo off\r\n"${process.execPath}" "%~dp0native.mjs" "%~1"\r\n`);
writeFileSync(manifest,JSON.stringify({name,description:'Browser Evidence signed updates',path:launcher,type:'stdio',allowed_origins:[`chrome-extension://${id}/`]}));
for(const key of keys)reg('add',key,'/ve','/t','REG_SZ','/d',manifest,'/f');
console.log('Registered on-demand Native Messaging for',id);
