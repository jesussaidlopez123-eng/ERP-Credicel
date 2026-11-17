import { authorizeWithAdminPassword, authorizeWithOperatorPassword } from './inventoryAuth.ts';
import { setVerifyOperatorPasswordForTests } from './operatorAuth.ts';
import type { Operator } from '../types.ts';

function assert(cond: unknown, msg: string) {
  if (!cond) throw new Error(msg);
}

const op: Operator = {
  id: '1',
  name: 'Admin',
  username: 'admin',
  branchIds: ['all'],
  role: 'admin'
};

setVerifyOperatorPasswordForTests(async (username, password) => {
  if (password === 'clave-real' && username === 'admin') return null;
  return 'Usuario o contraseña incorrectos.';
});

assert(
  (await authorizeWithOperatorPassword('clave-real', op)) === null,
  'la contraseña correcta autoriza'
);
assert(
  (await authorizeWithOperatorPassword('otra', op)) === 'Contraseña incorrecta. No se aplicó ningún cambio.',
  'la incorrecta no autoriza'
);
assert(
  (await authorizeWithOperatorPassword('  clave-real  ', op)) === null,
  'se aceptan espacios alrededor'
);
assert(
  (await authorizeWithOperatorPassword('', op))?.includes('ingresa') === true,
  'vacía no autoriza'
);
assert(
  (await authorizeWithOperatorPassword('x', { ...op, username: '' }))?.includes('nombre de acceso') === true,
  'sin usuario no autoriza'
);

const cashier: Operator = { ...op, id: '2', role: 'cashier', username: 'caja' };
assert((await authorizeWithAdminPassword('clave-real', [op, cashier])) === null, 'la clave de admin autoriza');
assert(
  (await authorizeWithAdminPassword('caja123', [op, cashier]))?.includes('incorrecta') === true,
  'la clave de cajero no borra ventas'
);
assert(
  (await authorizeWithAdminPassword('mala', [op]))?.includes('incorrecta') === true,
  'clave admin incorrecta no autoriza'
);

setVerifyOperatorPasswordForTests();
console.log('inventoryAuth.selftest ok');
