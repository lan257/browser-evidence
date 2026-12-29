// Use an existing signed release. Never operate on an installed browser, schedule tasks or read a private key.
import { apply, rollback } from './update.mjs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const crx = readFileSync(process.argv[2] || new URL('../dist/browser-evidence.crx',import.meta.url));
const dir = join(mkdtempSync(join(tmpdir(),'be test-')),'extension');
mkdirSync(dir);
const manifest = join(dir,'manifest.json');
const local = () => JSON.parse(readFileSync(manifest,'utf8'));
const seed = version => writeFileSync(manifest,JSON.stringify({name:'Browser Evidence 测试留证',manifest_version:3,background:{service_worker:'worker.js'},version}));
seed('0.0.1');
for(const f of ['worker.js','popup.js','capture.js','popup.html','popup.css']) writeFileSync(join(dir,f),'test');
for(const position of [0,12,64,crx.length-1]) {
  const bad = Buffer.from(crx); bad[position] ^= 1;
  assert.throws(()=>apply(dir,bad));
}
assert.throws(()=>apply(dir,crx.subarray(0,16)));
assert.equal(apply(dir,crx,true).newer,true);
assert.equal(local().version,'0.0.1');
const {latest} = apply(dir,crx);
assert.equal(local().version,latest);
assert.equal(local().update_url,undefined);
assert.equal(readdirSync(dir).length,6);
assert.equal(apply(dir,crx).newer,false);
assert.equal(rollback(dir),'0.0.1');
assert.equal(local().version,'0.0.1');
assert.equal(readFileSync(join(dir,'worker.js'),'utf8'),'test');
assert.throws(()=>rollback(dir));
assert.equal(apply(dir,crx).newer,true);
seed('65535.1');
assert.equal(apply(dir,crx).newer,false);
assert.equal(local().version,'65535.1');
writeFileSync(join(dir,'preserve.txt'),'untouched');
assert.throws(()=>apply(dir,crx));
console.log('PASS signed CRX',latest,'tamper, dry run, apply, no update, rollback, no downgrade, unknown files');
