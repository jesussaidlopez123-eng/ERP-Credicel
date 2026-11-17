import assert from 'node:assert/strict';
import {
  mapAuthError,
  MIN_OPERATOR_PASSWORD_LENGTH,
  normalizeOperatorUsername,
  operatorAuthEmail,
  provisionOperatorAccount,
  setIdentityToolkitClientForTests,
  verifyOperatorPassword
} from './operatorAuth.ts';

assert.equal(normalizeOperatorUsername(' Admin '), 'admin');
assert.equal(operatorAuthEmail('maria').startsWith('maria@'), true);
assert.equal(MIN_OPERATOR_PASSWORD_LENGTH, 6);
assert.match(mapAuthError('WEAK_PASSWORD'), /6 caracteres/);
assert.match(mapAuthError('OPERATION_NOT_ALLOWED'), /Correo\/contraseña/);
assert.equal(mapAuthError('INVALID_PASSWORD'), 'Usuario o contraseña incorrectos.');

setIdentityToolkitClientForTests(async (path, body) => {
  const email = String(body.email || '');
  const password = String(body.password || '');
  if (path === 'accounts:signInWithPassword') {
    if (password === 'clave-real' && email.startsWith('admin@')) {
      return { ok: true, data: { idToken: 'token' } };
    }
    return { ok: false, data: { error: { message: 'INVALID_PASSWORD' } } };
  }
  if (path === 'accounts:signUp') {
    if (email.startsWith('tere@') && password.length >= 6) {
      return { ok: true, data: { idToken: 'nuevo' } };
    }
    return { ok: false, data: { error: { message: 'EMAIL_EXISTS' } } };
  }
  return { ok: false, data: { error: { message: 'INVALID_PASSWORD' } } };
});

const ok = await verifyOperatorPassword('admin', 'clave-real');
assert.equal(ok, null, 'la clave correcta pasa por Identity Toolkit');

const bad = await verifyOperatorPassword('admin', 'otra');
assert.equal(bad, 'Usuario o contraseña incorrectos.');

const empty = await verifyOperatorPassword('admin', '  ');
assert.match(String(empty), /ingresa/);

const created = await provisionOperatorAccount('tere', 'caja123');
assert.equal(created, null);

const exists = await provisionOperatorAccount('admin', 'clave-real');
assert.match(String(exists), /ya tiene cuenta/);

setIdentityToolkitClientForTests();
console.log('operatorAuth.selftest: ok');
