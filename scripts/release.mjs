// Node 22.15+. Self-hosted CRX3 and unpacked builds share the same audited source list.
import { createHash, createPublicKey, generateKeyPairSync, sign, verify } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { crc32, deflateRawSync } from 'node:zlib';
import assert from 'node:assert/strict';

const root = fileURLToPath(new URL('../', import.meta.url));
const dist = join(root, 'dist');
const pin = join(root, 'scripts', 'signer.id');
const keyDir = join(homedir(), '.browser-evidence-signing');
const keyPath = join(keyDir, 'release.pem');
const latest = 'https://github.com/lan257/browser-evidence/releases/latest/download/';
const files = ['manifest.json', 'capture.js', 'worker.js', 'popup.js', 'popup.html', 'popup.css'];
const [zipName, crxName, xmlName] = ['browser-evidence.zip', 'browser-evidence.crx', 'updates.xml'];
const hash = value => createHash('sha256').update(value).digest();
const idString = id => id.toString('hex').replace(/./g, x => String.fromCharCode(97 + parseInt(x, 16)));
const concat = (...parts) => Buffer.concat(parts);
const uint16 = n => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };
const uint32 = n => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
const manifest = JSON.parse(readFileSync(join(root, 'extension', 'manifest.json'), 'utf8'));
assert.match(manifest.version, /^(0|[1-9]\d{0,4})(\.(0|[1-9]\d{0,4})){0,3}$/);
assert(manifest.version.split('.').every(n => Number(n) <= 65535));
assert(!manifest.update_url && !manifest.key, 'Unpacked builds must not advertise the signed update channel');

// Explicit one-time initialization. A missing key must never silently rotate a published extension ID.
function initKey() {
  assert(!existsSync(pin) && !existsSync(keyDir), 'Signing identity already exists. Restore the original key instead.');
  mkdirSync(keyDir, { mode: 0o700 });
  if (process.platform === 'win32') {
    const user = execFileSync('whoami.exe', ['/user', '/fo', 'csv', '/nh'], {encoding:'utf8'}).match(/S-1-[\d-]+/)?.[0];
    assert(user, 'Cannot resolve current user SID');
    execFileSync('icacls.exe', [keyDir, '/inheritance:r', '/grant:r', `*${user}:(OI)(CI)F`]);
  }
  const { privateKey, publicKey } = generateKeyPairSync('rsa', {modulusLength:3072});
  const der = publicKey.export({type:'spki', format:'der'});
  writeFileSync(keyPath, privateKey.export({type:'pkcs8', format:'pem'}), {mode:0o600, flag:'wx'});
  writeFileSync(pin, idString(hash(der).subarray(0, 16)) + '\n', {flag:'wx'});
}

// Fixed order, DOS date 1980-01-01 and no host paths or filesystem metadata.
function buildZip(signed) {
  const entries = [], directory = [];
  let position = 0;
  for (const file of files) {
    const name = Buffer.from(signed ? file : `extension/${file}`);
    const bytes = signed && file === 'manifest.json'
      ? Buffer.from(JSON.stringify({...manifest, update_url: latest + xmlName}, null, 2) + '\n')
      : readFileSync(join(root, 'extension', file));
    const compressed = deflateRawSync(bytes, {level:9});
    const fields = concat(uint16(20), uint16(0), uint16(8), uint16(0), uint16(33), uint32(crc32(bytes)),
      uint32(compressed.length), uint32(bytes.length), uint16(name.length), uint16(0));
    const entry = concat(uint32(0x04034b50), fields, name, compressed);
    entries.push(entry);
    directory.push(concat(uint32(0x02014b50), uint16(20), fields, Buffer.alloc(10), uint32(position), name));
    position += entry.length;
  }
  const central = concat(...directory);
  return concat(...entries, central, uint32(0x06054b50), uint32(0), uint16(files.length), uint16(files.length),
    uint32(central.length), uint32(position), uint16(0));
}

// CRX3 uses length-delimited protobuf fields and a SHA-256 / RSA PKCS#1 v1.5 proof.
function varint(n) { return n < 128 ? Buffer.from([n]) : concat(Buffer.from([(n & 127) | 128]), varint(n >>> 7)); }
function field(tag, data) { return concat(varint(tag * 8 + 2), varint(data.length), data); }
function payload(header, zip) { return concat(Buffer.from('CRX3 SignedData\0'), uint32(header.length), header, zip); }
function makeCrx(zip, key, der, id) {
  const signedData = field(1, id);
  const signature = sign('sha256', payload(signedData, zip), key);
  const proof = concat(field(1, der), field(2, signature));
  const header = concat(field(2, proof), field(10000, signedData));
  return concat(Buffer.from('Cr24'), uint32(3), uint32(header.length), header, zip);
}
function checkCrx(crx, zip, expectedID) {
  assert.equal(crx.subarray(0, 4).toString(), 'Cr24');
  assert.equal(crx.readUInt32LE(4), 3);
  let offset = 12;
  const end = offset + crx.readUInt32LE(8);
  assert(end < crx.length);
  function readInt() {
    let value = 0;
    for (let shift = 0; shift < 32 && offset < end; shift += 7) {
      const byte = crx[offset++]; value += (byte & 127) * 2 ** shift;
      if (byte < 128) return value;
    }
    throw Error('Malformed CRX3 header');
  }
  function fieldEnd(tag) {
    assert.equal(readInt(), tag * 8 + 2);
    const size = readInt(); assert(size <= end - offset); return offset + size;
  }
  function bytes(tag) { const next = fieldEnd(tag); const b = crx.subarray(offset, next); offset = next; return b; }
  const proofEnd = fieldEnd(2);
  const der = bytes(1), signature = bytes(2);
  assert.equal(offset, proofEnd);
  const header = bytes(10000);
  assert.equal(offset, end);
  const id = hash(der).subarray(0, 16);
  assert.equal(idString(id), expectedID);
  assert.deepEqual(header, field(1, id));
  const publicKey = createPublicKey({key:der, format:'der', type:'spki'});
  assert.equal(publicKey.asymmetricKeyType, 'rsa');
  assert(verify('sha256', payload(header, crx.subarray(end)), publicKey, signature), 'Invalid CRX3 signature');
  assert(crx.subarray(end).equals(zip), 'Signed archive differs from current source');
}

const mode = process.argv[2];
assert([undefined, '--verify', '--init'].includes(mode), 'Usage: node scripts/release.mjs [--verify|--init]');
if (mode === '--init') initKey();
const expectedID = readFileSync(pin, 'utf8').trim();
assert.match(expectedID, /^[a-p]{32}$/);
const signedZip = buildZip(true);
const xml = `<?xml version="1.0" encoding="UTF-8"?>
<gupdate xmlns="http://www.google.com/update2/response" protocol="2.0">
  <app appid="${expectedID}">
    <updatecheck codebase="${latest}${crxName}" version="${manifest.version}" />
  </app>
</gupdate>
`;
const read = name => readFileSync(join(dist, name));
const write = (name, value) => writeFileSync(join(dist, name), value);
const sums = () => [zipName, crxName, xmlName].map(name => `${hash(read(name)).toString('hex')}  ${name}\n`).join('');
if (mode !== '--verify') {
  const key = readFileSync(keyPath);
  const der = createPublicKey(key).export({type:'spki', format:'der'});
  const id = hash(der).subarray(0, 16);
  assert.equal(idString(id), expectedID, 'Refusing to sign with a different identity');
  const crx = makeCrx(signedZip, key, der, id);
  checkCrx(crx, signedZip, expectedID);
  mkdirSync(dist, {recursive:true});
  write(zipName, buildZip(false)); write(crxName, crx); write(xmlName, xml); write('SHA256SUMS', sums());
}
checkCrx(read(crxName), signedZip, expectedID);
assert(read(zipName).equals(buildZip(false)), 'Unpacked archive differs from current source');
assert.equal(read(xmlName).toString(), xml);
assert.equal(read('SHA256SUMS').toString(), sums());
console.log(`Verified Browser Evidence ${manifest.version} · ${expectedID} · CRX3, ZIP, updates.xml and SHA256SUMS`);
