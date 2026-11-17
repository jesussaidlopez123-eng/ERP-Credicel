import assert from 'node:assert/strict';
import {
  mapAuthError,
  MIN_OPERATOR_PASSWORD_LENGTH,
  normalizeOperatorUsername,
  operatorAuthEmail,
  provisionOperatorAccount,
  setProvisionOperatorAccountForTests,
  setVerifyOperatorPasswordForTests,
  verifyOperatorPassword
} from './operatorAuth.ts';

assert.equal(normalizeOperatorUsername(' Admin '), 'admin');
assert.equal(operatorAuthEmail('maria').startsWith('maria@'), true);
assert.equal(MIN_OPERATOR_PASSWORD_LENGTH, 6);
assert.match(mapAuthError('WEAK_PASSWORD'), /6 caracteres/);
assert.match(mapAuthError('OPERATION_NOT_ALLOWED'), /Correo\/contraseña/);
assert.equal(mapAuthError('INVALID_PASSWORD'), 'Usuario o contraseña incorrectos.');
assert.match(mapAuthError('permission-denied'), /administrador/);

setVerifyOperatorPasswordForTests(async (username, password) => {
  if (password === 'clave-real' && username === 'admin') return null;
  return 'Usuario o contraseña incorrectos.';
});
setProvisionOperatorAccountForTests(async ({ username, password }) => {
  if (username === 'tere' && password.length >= 6) return null;
  if (username === 'admin') return 'Ese usuario ya tiene cuenta de acceso. Pídele que inicie sesión y cambie su contraseña.';
  return 'Solo un administrador con sesión puede crear o cambiar cuentas.';
});

const ok = await verifyOperatorPassword('admin', 'clave-real');
assert.equal(ok, null, 'la clave correcta se verifica sin crear cuentas');

const bad = await verifyOperatorPassword('admin', 'otra');
assert.equal(bad, 'Usuario o contraseña incorrectos.');

const empty = await verifyOperatorPassword('admin', '  ');
assert.match(String(empty), /ingresa/);

const created = await provisionOperatorAccount('tere', 'caja123');
assert.equal(created, null);

const exists = await provisionOperatorAccount('admin', 'clave-real');
assert.match(String(exists), /ya tiene cuenta/);

setVerifyOperatorPasswordForTests();
setProvisionOperatorAccountForTests();
console.log('operatorAuth.selftest: ok');
