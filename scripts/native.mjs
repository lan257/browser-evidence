// One request per chrome.runtime.sendNativeMessage connection. Configuration is installed locally.
import { readFileSync, realpathSync, lstatSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { apply, download } from './update.mjs';

const failure = error => ({ok:false,error});
export function handle(argv, config, msg, fetchRelease = download) {
  if (typeof config?.id !== 'string' || !/^[a-p]{32}$/.test(config.id) || argv[0] !== `chrome-extension://${config.id}/` ||
      argv.length > 2 || (argv.length === 2 && !/^--parent-window=\d+$/.test(argv[1]))) return failure('来源不匹配。');
  const keys = Object.keys(msg ?? {}).sort().join(',');
  const check = keys === 'op' && msg.op === 'check';
  const install = keys === 'op,version' && msg.op === 'install' && typeof msg.version === 'string' &&
    /^(0|[1-9]\d{0,4})(\.(0|[1-9]\d{0,4})){0,3}$/.test(msg.version) && msg.version.split('.').every(n=>Number(n)<=65535);
  if (!check && !install) return failure('仅允许检查更新或安装指定版本。');
  let dir;
  try {
    if (typeof config.dir !== 'string' || !isAbsolute(config.dir) || /^[/\\]{2}/.test(config.dir)) throw Error();
    dir = resolve(config.dir);
    if (!lstatSync(dir).isDirectory() || realpathSync(dir).toLowerCase() !== dir.toLowerCase()) throw Error();
  } catch { return failure('安装目录无效，请重新配置更新助手。'); }
  let crx;
  try { crx = fetchRelease(); } catch { return failure('下载失败，请检查网络和代理。'); }
  try {
    const info = apply(dir,crx,true);
    if (check) return {ok:true,version:info.latest};
    if (info.latest !== msg.version) return failure('发布版本已变化，请重新检查。');
    if (!info.newer) return failure('未检测到更高版本。');
    if (!apply(dir,crx).newer) return failure('当前版本已变更，请重新检查。');
    return {ok:true,version:info.latest};
  } catch { return failure('签名或安装目录校验失败，或文件正在使用。'); }
}

async function receive() {
  const data = Buffer.alloc(4100);
  let used = 0, length = 0;
  for await (const chunk of process.stdin) {
    if (chunk.length > data.length-used) throw Error();
    chunk.copy(data,used); used += chunk.length;
    if (used < 4) continue;
    length = data.readUInt32LE(0);
    if (!length || length > 4096 || used > length+4) throw Error();
    if (used === length+4) return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(data.subarray(4,used)));
  }
  throw Error();
}
async function run() {
  let result;
  try {
    const msg = await receive();
    const config = JSON.parse(readFileSync(new URL('./config.json',import.meta.url),'utf8').replace(/^\uFEFF/,''));
    result = handle(process.argv.slice(2),config,msg);
  } catch { result = failure('消息或更新助手配置无效。'); }
  const bytes = Buffer.from(JSON.stringify(result));
  const prefix = Buffer.alloc(4); prefix.writeUInt32LE(bytes.length);
  process.stdout.write(Buffer.concat([prefix,bytes]),()=>process.exit(0));
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await run();
