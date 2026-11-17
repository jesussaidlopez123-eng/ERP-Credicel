import assert from 'node:assert/strict';
import { DEFAULT_REPAIR_PRICE_SHEET_ID } from './googleSheetsUrls.ts';
import { inspectGoogleSheetProxyRequest } from './googleSheetProxy.ts';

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

console.log('googleSheetProxy.selftest: ok');
