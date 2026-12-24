import assert from 'node:assert/strict';
import {
  LOYALTY_APP_ORIGIN,
  LOYALTY_FUNCTIONS,
  loyaltyAppUrl,
  loyaltyFunctionById
} from './loyaltyApp.ts';

assert.equal(LOYALTY_APP_ORIGIN, 'https://programa-fidelidad.vercel.app');
assert.equal(loyaltyAppUrl('/'), 'https://programa-fidelidad.vercel.app/');
assert.equal(loyaltyAppUrl('/alta'), 'https://programa-fidelidad.vercel.app/alta');
assert.equal(loyaltyAppUrl('customers'), 'https://programa-fidelidad.vercel.app/customers');

assert.deepEqual(
  LOYALTY_FUNCTIONS.map((item) => item.id),
  ['alta', 'asistencia', 'registro', 'impresion']
);
assert.equal(loyaltyFunctionById('alta').path, '/alta');
assert.equal(loyaltyFunctionById('asistencia').path, '/asistencia');
assert.equal(loyaltyFunctionById('registro').path, '/customers');
assert.equal(loyaltyFunctionById('impresion').path, '/impresion-tarjetas');
assert.ok(loyaltyFunctionById('registro').details.some((line) => line.includes('usuario de alta')));
assert.ok(loyaltyFunctionById('registro').details.some((line) => line.includes('fecha de alta')));
assert.ok(loyaltyFunctionById('registro').details.some((line) => line.includes('racha')));
assert.ok(loyaltyFunctionById('registro').details.some((line) => line.includes('abonos totales')));
assert.ok(loyaltyFunctionById('registro').details.some((line) => line.includes('semanas atrasadas')));

console.log('loyaltyApp.selftest ok');
