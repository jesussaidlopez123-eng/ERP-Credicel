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
assert.ok(html.includes('Seleccionar usuario'), 'el combo no preselecciona un usuario');
const saidAt = html.indexOf('Saíd');
const tereAt = html.indexOf('Teresa');
const geraAt = html.indexOf('Geraldín');
assert.ok(geraAt > 0 && tereAt > geraAt && saidAt > tereAt, 'el orden del combo deja a Said al final');
assert.ok(!html.includes('selected=""') || html.includes('value=""'), 'arranca sin usuario elegido');

console.log('loginOrder.selftest: ok');
