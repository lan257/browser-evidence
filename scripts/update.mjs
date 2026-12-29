// Windows, Node.js 22.15+. No dependencies. Only the published, pinned CRX3 is accepted.
import { createHash, createPublicKey, verify } from 'node:crypto';
import { crc32, inflateRawSync } from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const source = 'https://github.com/lan257/browser-evidence/releases/latest/download/';
const signer = 'hcmjaopfinfbhakndodojokkckoaaeod';
const names = ['manifest.json','capture.js','worker.js','popup.js','popup.html','popup.css'];
const max = 4 * 1024 * 1024;
const self = fileURLToPath(import.meta.url);
const hash = data => createHash('sha256').update(data).digest();
function check(ok, message = '发布包格式不符合预期。') { if (!ok) throw new Error(message); }

// Fixed CRX3 schema matching release.mjs. Reject extra fields or ambiguous signer proofs.
function fields(bytes, ...tags) {
  let p = 0;
  function number() {
    let value = 0;
    for (let shift = 0; shift <= 28 && p < bytes.length; shift += 7) {
      const b = bytes[p++]; value += (b & 127) * 2 ** shift;
      if (b < 128) return value;
    }
    throw Error('CRX3 头部无效。');
  }
  const result = tags.map(tag => {
    check(number() === tag * 8 + 2);
    const size = number(), start = p;
    check(size > 0 && size <= bytes.length - p);
    p += size;
    return bytes.subarray(start, p);
  });
  check(p === bytes.length);
  return result;
}
function signedPayload(crx) {
  check(crx.length <= max && crx.length >= 12 && crx.subarray(0,4).equals(Buffer.from('Cr24')) && crx.readUInt32LE(4) === 3);
  const end = 12 + crx.readUInt32LE(8);
  check(end <= 16384 && end < crx.length);
  const [proof,header] = fields(crx.subarray(12,end), 2, 10000);
  const [der,signature] = fields(proof, 1, 2);
  const [id] = fields(header, 1);
  check(id.equals(hash(der).subarray(0,16)) && id.toString('hex').replace(/./g, c => String.fromCharCode(97 + parseInt(c,16))) === signer, '签名身份不匹配。');
  const key = createPublicKey({key:der,format:'der',type:'spki'});
  const length = Buffer.alloc(4); length.writeUInt32LE(header.length);
  const zip = crx.subarray(end);
  const input = Buffer.concat([Buffer.from('CRX3 SignedData\0'),length,header,zip]);
  check(key.asymmetricKeyType === 'rsa' && verify('sha256', input, key, signature), 'CRX3 验签失败。');
  return zip;
}
// Never interpret an archive filename as a filesystem path. Require matching local and central records.
function unpack(zip) {
  const u16 = i => zip.readUInt16LE(i), u32 = i => zip.readUInt32LE(i);
  const end = zip.length - 22;
  check(end > 0 && u32(end) === 0x06054b50 && !u32(end+4) && !u16(end+20));
  check(u16(end+8) === names.length && u16(end+10) === names.length);
  const central = u32(end+16);
  check(central + u32(end+12) === end);
  let p = 0, c = central, total = 0;
  const files = new Map();
  for (const name of names) {
    check(u32(p) === 0x04034b50 && u32(c) === 0x02014b50 && u32(c+42) === p);
    check(u16(p+6) === 0 && u16(p+8) === 8 && u16(p+26) === name.length && !u16(p+28));
    check(zip.subarray(p+4,p+30).equals(zip.subarray(c+6,c+32)) && zip.subarray(c+32,c+42).equals(Buffer.alloc(10)));
    check(zip.subarray(p+30,p+30+name.length).equals(Buffer.from(name)) && zip.subarray(c+46,c+46+name.length).equals(Buffer.from(name)));
    const start = p+30+name.length, stop = start+u32(p+18), size = u32(p+22);
    total += size;
    check(size > 0 && total <= max && stop <= central);
    const data = inflateRawSync(zip.subarray(start,stop), {maxOutputLength:size});
    check(data.length === size && crc32(data) === u32(p+14));
    files.set(name,data);
    p = stop; c += 46+name.length;
  }
  check(p === central && c === end);
  return files;
}
function version(m) {
  check(m.name === 'Browser Evidence 测试留证' && m.manifest_version === 3 && !m.key && m.background?.service_worker === 'worker.js', '只支持 Browser Evidence 解压版。');
  check(typeof m.version === 'string' && /^(0|[1-9]\d{0,4})(\.(0|[1-9]\d{0,4})){0,3}$/.test(m.version));
  const parts = m.version.split('.').map(Number);
  check(parts.every(x => x <= 65535) && parts.some(Boolean));
  return [...parts,0,0,0].slice(0,4).reduce((v,n) => v * 65536n + BigInt(n),0n);
}
function local(dir) {
  check(lstatSync(dir).isDirectory() && !existsSync(join(dirname(dir),'.git')), '请使用独立解压的安装目录，避免直接覆盖源码仓库。');
  check(readdirSync(dir).every(name => names.includes(name) || name === '_metadata'), '安装目录含其他文件，请另用独立解压目录。');
  for (const name of names) check(lstatSync(join(dir,name)).isFile(), '安装目录不完整或含链接。');
  const current = JSON.parse(readFileSync(join(dir,names[0]),'utf8'));
  check(!current.update_url, '请通过浏览器更新签名版。');
  version(current);
  return current;
}
function swap(dir, other) {
  const parent = dirname(dir);
  check(dirname(other) === parent && lstatSync(other).isDirectory());
  const backup = join(parent,`${basename(dir)}.backup`);
  const previous = join(mkdtempSync(join(parent,'.browser-evidence-')), 'previous');
  // Every move is within the same parent volume. Keep prior backups instead of deleting them.
  if (other === backup) {
    renameSync(dir,previous);
    try { renameSync(backup,dir); } catch (e) { renameSync(previous,dir); throw e; }
    renameSync(previous,backup);
  } else {
    if (existsSync(backup)) { local(backup); renameSync(backup,previous); }
    renameSync(dir,backup);
    try { renameSync(other,dir); } catch (e) { renameSync(backup,dir); throw e; }
  }
}
export function apply(dir, crx, dry = false) {
  const files = unpack(signedPayload(crx));
  const next = JSON.parse(files.get(names[0]).toString('utf8'));
  check(next.update_url === source+'updates.xml');
  delete next.update_url;
  const current = local(dir);
  const newer = version(next) > version(current);
  if (newer && !dry) {
    files.set(names[0],Buffer.from(JSON.stringify(next,null,2)+'\n'));
    const stage = mkdtempSync(join(dirname(dir),'.browser-evidence-stage-'));
    for (const [name,data] of files) writeFileSync(join(stage,name),data,{flag:'wx'});
    local(stage);
    swap(dir,stage);
  }
  return {current:current.version,latest:next.version,newer};
}
export function rollback(dir) {
  const backup = dir+'.backup';
  const current = local(dir), previous = local(backup);
  check(version(previous) < version(current), '未找到更早的备份。');
  swap(dir,backup);
  return previous.version;
}
export function download() {
  const curl = join(process.env.SystemRoot,'System32','curl.exe');
  const options = ['--proto','=https','--proto-redir','=https','-fsSL','--max-redirs','5','--connect-timeout','5','--max-time','15','--max-filesize',String(max),source+'browser-evidence.crx'];
  const fetch = extra => execFileSync(curl,['-q',...extra,...options],{maxBuffer:max,timeout:17000,windowsHide:true,stdio:['ignore','pipe','pipe']});
  // Respect HTTPS_PROXY/ALL_PROXY first. Never accept a proxy, URL or command from the extension.
  try { return fetch([]); } catch { return fetch(['--proxy','http://localhost:7897','--noproxy','']); }
}
function run() {
  const [target,op='',...extra] = process.argv.slice(2);
  check(target && !extra.length && ['','--check','--rollback'].includes(op), 'node update.mjs "安装的 extension 目录" [--check|--rollback]');
  check(process.platform === 'win32','此辅助工具适用于 Windows。');
  const dir = resolve(target);
  check(realpathSync(dir).toLowerCase() === dir.toLowerCase(), '请直接使用安装目录，避免链接。');
  local(dir);
  if (op === '--rollback') console.log('已恢复',rollback(dir));
  else {
    const result = apply(dir,download(),op === '--check');
    console.log('当前',result.current,'已验签发布版',result.latest);
    if (!result.newer) return console.log('没有更高版本。');
    if (op === '--check') return console.log('有新版本，未修改文件。');
  }
  console.log('文件已就绪。请结束当前录制后重新加载扩展并刷新待测页面。');
}
if (process.argv[1] && resolve(process.argv[1]) === self) {
  try { run(); } catch (e) { console.error(e.message); process.exitCode = 1; }
}
