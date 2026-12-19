import assert from 'node:assert/strict';
import { allocateFolio, isProvisionalFolio, setFolioLeaseProvider } from './folioAllocator.ts';

setFolioLeaseProvider(() => new Promise(() => undefined));

const started = Date.now();
const folio = await allocateFolio('b-huatabampo', '2026-12-19T20:00:00.000Z');
const elapsed = Date.now() - started;

assert.ok(elapsed < 7000, `el cobro no puede quedarse esperando el folio: ${elapsed}ms`);
assert.equal(isProvisionalFolio(folio), true, `sin nube el folio es provisional: ${folio}`);

console.log('folioTimeout self-test ok', folio);
