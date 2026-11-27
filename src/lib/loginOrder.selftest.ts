import assert from 'node:assert/strict';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import type { Operator } from '../types.ts';
import Login, { loginOperatorOrder } from '../components/Login.tsx';

const said: Operator = {
  id: 'op-said',
  name: 'Saíd',
  username: 'sl',
  branchIds: ['all'],
  role: 'admin'
};
const geraldin: Operator = {
  id: 'op-gera',
  name: 'Geraldín Flores',
  username: 'geraldin',
  branchIds: ['b-huatabampo'],
  role: 'cashier'
};
const tere: Operator = {
  id: 'op-tere',
  name: 'Teresa',
  username: 'teresa',
  branchIds: ['b-matriz'],
  role: 'cashier'
};

const ordered = loginOperatorOrder([said, geraldin, tere]);
assert.deepEqual(
  ordered.map((op) => op.username),
  ['geraldin', 'teresa', 'sl'],
  'Said queda al final'
);

const html = renderToStaticMarkup(
  createElement(Login, {
    onLogin: () => {},
    operators: [said, tere, geraldin]
  })
);
assert.ok(html.includes('Seleccionar usuario'), 'el campo arranca en Seleccionar usuario');
assert.equal(html.includes('Saíd'), false, 'no muestra a Said hasta que se abre la lista');
assert.equal(html.includes('Teresa'), false, 'no preselecciona a otro operador');

console.log('loginOrder.selftest: ok');
