import assert from 'node:assert/strict';
import { createSign, generateKeyPairSync } from 'node:crypto';
import { DEFAULT_REPAIR_PRICE_SHEET_ID } from './googleSheetsUrls.ts';
import {
  inspectGoogleSheetProxyAccess,
  inspectGoogleSheetProxyRequest,
  verifyFirebaseIdToken
} from './googleSheetProxy.ts';

function b64url(value: string): string {
  return Buffer.from(value).toString('base64url');
}

const allowed = inspectGoogleSheetProxyRequest(
  `/api/google-sheet-csv?id=${DEFAULT_REPAIR_PRICE_SHEET_ID}&gid=1066474966`
);
assert.equal(allowed.status, 200);
assert.equal(allowed.id, DEFAULT_REPAIR_PRICE_SHEET_ID);
assert.equal(allowed.gid, '1066474966');

const other = inspectGoogleSheetProxyRequest('/api/google-sheet-csv?id=NotTheCredicelSheetId0000000000000&gid=0');
assert.equal(other.status, 403);

const bad = inspectGoogleSheetProxyRequest('/api/google-sheet-csv?id=../etc/passwd&gid=0');
assert.equal(bad.status, 400);

const loopback = { remoteAddress: '127.0.0.1' };
assert.equal(
  inspectGoogleSheetProxyAccess({
    headers: { host: 'example.com', authorization: 'Bearer a.b.c' },
    socket: loopback
  }).status,
  403
);
assert.equal(
  inspectGoogleSheetProxyAccess({
    headers: { host: '127.0.0.1:43127', authorization: 'Bearer a.b.c' },
    socket: { remoteAddress: '172.30.0.2' }
  }).status,
  403
);
assert.equal(
  inspectGoogleSheetProxyAccess({ headers: { host: '127.0.0.1:43127' }, socket: loopback }).status,
  401
);
assert.equal(
  inspectGoogleSheetProxyAccess({
    headers: { host: '127.0.0.1:43127', authorization: 'Bearer aaa.bbb.ccc' },
    socket: loopback
  }).status,
  200
);

const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const cert = publicKey.export({ type: 'spki', format: 'pem' }).toString();
const now = Math.floor(Date.now() / 1000);
const header = b64url(JSON.stringify({ alg: 'RS256', kid: 'test-key' }));
const payload = b64url(
  JSON.stringify({
    aud: 'effective-airline-9gtt6',
    iss: 'https://securetoken.google.com/effective-airline-9gtt6',
    sub: 'uid-1',
    exp: now + 600
  })
);
const signer = createSign('RSA-SHA256');
signer.update(`${header}.${payload}`);
signer.end();
const good = `${header}.${payload}.${signer.sign(privateKey).toString('base64url')}`;
assert.equal(
  await verifyFirebaseIdToken(good, 'effective-airline-9gtt6', async () => ({ 'test-key': cert })),
  true
);
assert.equal(
  await verifyFirebaseIdToken('aaa.bbb.ccc', 'effective-airline-9gtt6', async () => ({ 'test-key': cert })),
  false
);

console.log('googleSheetProxy.selftest: ok');
