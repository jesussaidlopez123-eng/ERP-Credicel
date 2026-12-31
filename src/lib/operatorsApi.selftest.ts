import assert from 'node:assert/strict';
import { manageOperator, type OperatorRow, type OperatorsBackend } from '../../api/operators.ts';
import { mapSignupError } from './operatorAuth.ts';

const DOMAIN = '@effective-airline-9gtt6.firebaseapp.com';

function fake(rows: OperatorRow[], accounts: Record<string, { password: string; disabled: boolean }>) {
  const backend: OperatorsBackend = {
    operators: async () => rows,
    findUid: async (email) => (accounts[email] ? email : null),
    createUser: async (email, password) => {
      accounts[email] = { password, disabled: false };
    },
    updateUser: async (uid, change) => {
      if (change.password) accounts[uid].password = change.password;
      if (change.disabled !== undefined) accounts[uid].disabled = change.disabled;
    },
    markRemoved: async (id, at) => {
      rows.find((row) => row.id === id)!.removedAt = at;
    }
  };
  return { rows, accounts, backend };
}

const base = () =>
  fake(
    [
      { id: 'o1', username: 'sl', isMainAdmin: true },
      { id: 'a', username: 'cesar' },
      { id: 'b', username: 'nereyda' }
    ],
    {
      [`sl${DOMAIN}`]: { password: 'principal', disabled: false },
      [`cesar${DOMAIN}`]: { password: 'anterior', disabled: false },
      [`nereyda${DOMAIN}`]: { password: 'anterior', disabled: false }
    }
  );

{
  const t = base();
  const made = await manageOperator({ action: 'create', username: ' Maria ', password: 'clave-1', operatorId: 'c' }, 'sl', t.backend);
  assert.equal(made.status, 200);
  assert.equal(t.accounts[`maria${DOMAIN}`].password, 'clave-1', 'el alta crea la cuenta');
  assert.equal((await manageOperator({ action: 'create', username: 'cesar', password: 'clave-1', operatorId: 'c' }, 'sl', t.backend)).status, 409);
  assert.equal(t.accounts[`cesar${DOMAIN}`].password, 'anterior', 'un alta repetida no cambia la clave de otro');
  assert.equal((await manageOperator({ action: 'create', username: 'x', password: '123' }, 'sl', t.backend)).status, 400);
}
{
  const t = base();
  assert.equal((await manageOperator({ action: 'password', username: 'cesar', password: 'nueva-1' }, 'sl', t.backend)).status, 200);
  assert.equal(t.accounts[`cesar${DOMAIN}`].password, 'nueva-1');
  assert.equal((await manageOperator({ action: 'password', username: 'nadie', password: 'nueva-1' }, 'sl', t.backend)).status, 404);
}
{
  const t = base();
  assert.equal((await manageOperator({ action: 'revoke', operatorId: 'b' }, 'sl', t.backend)).status, 200);
  assert.equal(t.accounts[`nereyda${DOMAIN}`].disabled, true, 'la baja inhabilita la cuenta');
  assert.ok(t.rows[2].removedAt);
  assert.equal((await manageOperator({ action: 'revoke', operatorId: 'o1' }, 'cesar', t.backend)).status, 403);
  assert.equal((await manageOperator({ action: 'revoke', operatorId: 'a' }, 'cesar', t.backend)).status, 403);
  assert.equal((await manageOperator({ action: 'create', username: 'nereyda', password: 'vuelve-1', operatorId: 'd' }, 'sl', t.backend)).status, 200);
  assert.equal(t.accounts[`nereyda${DOMAIN}`].disabled, false, 'se puede reutilizar el usuario de alguien dado de baja');
}
{
  const t = base();
  t.rows.push({ id: 'dup', username: 'cesar' });
  await manageOperator({ action: 'revoke', operatorId: 'dup' }, 'sl', t.backend);
  assert.equal(t.accounts[`cesar${DOMAIN}`].disabled, false, 'quitar un duplicado no bloquea al que sigue activo');
}
assert.equal((await manageOperator({ action: 'otra' }, 'sl', base().backend)).status, 400);
assert.match(mapSignupError({ code: 'auth/admin-restricted-operation' }), /alta de usuarios está cerrada/);

console.log('operatorsApi.selftest: ok');
