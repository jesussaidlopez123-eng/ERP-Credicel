import assert from 'node:assert/strict';
import {
  LOYALTY_APP_ORIGIN,
  LOYALTY_FUNCTIONS,
  canOpenLoyaltyPath,
  loyaltyAppUrl,
  loyaltyFunctionById,
  loyaltyFunctionsForRole,
  loyaltyHomePathForRole,
  loyaltyPathForRole
} from './loyaltyApp.ts';

assert.equal(LOYALTY_APP_ORIGIN, 'https://programa-fidelidad.vercel.app');
assert.equal(loyaltyAppUrl('/'), 'https://programa-fidelidad.vercel.app/');
assert.equal(loyaltyAppUrl('/alta'), 'https://programa-fidelidad.vercel.app/alta');
assert.equal(loyaltyAppUrl('customers'), 'https://programa-fidelidad.vercel.app/customers');

assert.deepEqual(
  loyaltyFunctionsForRole('cashier').map((item) => item.id),
  ['evidencias', 'alta', 'asistencia']
);
assert.deepEqual(
  loyaltyFunctionsForRole('admin').map((item) => item.id),
  ['tablero', 'registro', 'regalos', 'usuarios', 'impresion']
);
assert.deepEqual(
  loyaltyFunctionsForRole('manager').map((item) => item.id),
  ['tablero', 'registro', 'regalos', 'usuarios', 'impresion']
);
assert.equal(loyaltyHomePathForRole('cashier'), '/asistencia');
assert.equal(loyaltyHomePathForRole('admin'), '/');
assert.equal(loyaltyHomePathForRole('manager'), '/');

assert.equal(canOpenLoyaltyPath('cashier', '/alta'), true);
assert.equal(canOpenLoyaltyPath('cashier', '/asistencia'), true);
assert.equal(canOpenLoyaltyPath('cashier', '/evidencias'), true);
assert.equal(canOpenLoyaltyPath('cashier', '/login'), true);
assert.equal(canOpenLoyaltyPath('cashier', '/customers'), false);
assert.equal(canOpenLoyaltyPath('cashier', '/impresion-tarjetas'), false);
assert.equal(canOpenLoyaltyPath('cashier', '/rewards'), false);
assert.equal(canOpenLoyaltyPath('cashier', '/usuarios'), false);
assert.equal(canOpenLoyaltyPath('cashier', '/'), false);
assert.equal(loyaltyPathForRole('cashier', '/customers'), null);
assert.equal(loyaltyPathForRole('cashier', '/alta'), '/alta');
assert.equal(canOpenLoyaltyPath('admin', '/customers'), true);
assert.equal(canOpenLoyaltyPath('admin', '/impresion-tarjetas'), true);
assert.equal(canOpenLoyaltyPath('manager', '/rewards'), true);

assert.equal(loyaltyFunctionById('alta').path, '/alta');
assert.equal(loyaltyFunctionById('asistencia').path, '/asistencia');
assert.equal(loyaltyFunctionById('evidencias').path, '/evidencias');
assert.equal(loyaltyFunctionById('registro').path, '/customers');
assert.equal(loyaltyFunctionById('impresion').path, '/impresion-tarjetas');
assert.ok(loyaltyFunctionById('registro').details.some((line) => line.includes('usuario de alta')));
assert.ok(loyaltyFunctionById('registro').details.some((line) => line.includes('fecha de alta')));
assert.ok(loyaltyFunctionById('registro').details.some((line) => line.includes('racha')));
assert.ok(loyaltyFunctionById('registro').details.some((line) => line.includes('abonos totales')));
assert.ok(loyaltyFunctionById('registro').details.some((line) => line.includes('semanas atrasadas')));
assert.equal(LOYALTY_FUNCTIONS.length, 8);

console.log('loyaltyApp.selftest ok');
