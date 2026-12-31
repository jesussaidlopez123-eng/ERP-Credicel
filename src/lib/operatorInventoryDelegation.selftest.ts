import assert from 'node:assert/strict';
import type { Operator } from '../types.ts';
import { canOpenModule } from './roles.ts';
import {
  canManageInventoryCatalog,
  canTransferOrAdjustInventory
} from './inventoryAccess.ts';
import {
  applyInventoryDelegations,
  canReceiveInventory,
  matchesInventoryDelegation
} from './operatorInventoryDelegation.ts';
import {
  buildInventoryAuthStamp,
  buildInventoryControlNotice,
  shouldAlertAdminsForInventoryMovement,
  stampInventoryMovementAuth
} from './inventoryAudit.ts';

const geraldin: Operator = {
  id: 'op-gera',
  name: 'Geraldín Flores',
  username: 'geraldin',
  branchIds: ['b-huatabampo'],
  role: 'cashier',
  moduleIds: ['pos']
};

assert.equal(matchesInventoryDelegation(geraldin), true);
assert.equal(canOpenModule(geraldin, 'inventory'), false);

const { operators, changed } = applyInventoryDelegations([geraldin]);
assert.equal(changed.length, 1);
assert.equal(canOpenModule(operators[0], 'inventory'), true);
assert.equal(canOpenModule(operators[0], 'pos'), true);
assert.equal(canTransferOrAdjustInventory(operators[0]), true);
assert.equal(canManageInventoryCatalog(operators[0]), false, 'cajero delegado no redefine catálogo');
assert.equal(canReceiveInventory(operators[0]), true, 'Geraldín puede agregar piezas');
assert.equal(canReceiveInventory(geraldin), false, 'sin el módulo Inventario no agrega');
assert.equal(
  canReceiveInventory({ ...operators[0], id: 'op-x', name: 'Otra Cajera', username: 'otra' }),
  false,
  'otro cajero con Inventario no agrega piezas'
);
assert.equal(canOpenModule(operators[0], 'settings'), false);

const again = applyInventoryDelegations(operators);
assert.equal(again.changed.length, 0, 'la delegación no debe reescribir en cada sync');

const seeded = applyInventoryDelegations([]);
assert.equal(seeded.changed.length, 1);
assert.equal(seeded.operators[0].name, 'Geraldín Flores');
assert.equal(canOpenModule(seeded.operators[0], 'inventory'), true);
assert.deepEqual(seeded.operators[0].moduleIds, ['pos', 'inventory']);

const admin: Operator = {
  id: 'op-admin',
  name: 'Admin',
  username: 'admin',
  branchIds: ['all'],
  role: 'admin'
};
assert.equal(matchesInventoryDelegation(admin), false);
assert.equal(shouldAlertAdminsForInventoryMovement({ type: 'ajuste' }, geraldin), true);
assert.equal(shouldAlertAdminsForInventoryMovement({ type: 'ajuste' }, admin), false);
assert.equal(shouldAlertAdminsForInventoryMovement({ type: 'venta' }, geraldin), false);
assert.equal(shouldAlertAdminsForInventoryMovement({ type: 'ingreso' }, geraldin), true);
assert.equal(shouldAlertAdminsForInventoryMovement({ type: 'ingreso' }, { ...geraldin, role: 'manager' }), false);

const stamp = buildInventoryAuthStamp(operators[0]);
assert.ok(stamp);
const stamped = stampInventoryMovementAuth(
  {
    type: 'traspaso',
    productId: 'p1',
    productCode: 'CA01',
    productName: 'Mica',
    quantity: 2,
    operatorName: operators[0].name,
    details: 'Traspaso de prueba'
  },
  stamp
);
assert.equal(stamped.authorizedByUsername, 'geraldin');
assert.ok(String(stamped.details).includes('@geraldin'));

const notice = buildInventoryControlNotice({
  movement: {
    id: 'mov-1',
    timestamp: '2026-11-24T12:00:00.000Z',
    type: 'ajuste',
    productId: 'p1',
    productCode: 'CA01',
    productName: 'Mica',
    quantity: -1,
    operatorName: operators[0].name,
    details: 'Merma'
  },
  operator: operators[0]
});
assert.ok(notice.title.includes('Geraldín'));
assert.equal(notice.targetOperatorId, 'all');

assert.ok(
  buildInventoryControlNotice({
    movement: {
      id: 'mov-2', timestamp: '2026-12-31T12:00:00.000Z', type: 'ingreso', productId: 'p1', productCode: 'CA01',
      productName: 'Mica', quantity: 3, operatorName: operators[0].name, targetBranchName: 'Huatabampo', details: ''
    },
    operator: operators[0]
  }).title.startsWith('Ingreso de inventario')
);

console.log('operatorInventoryDelegation.selftest: ok');
