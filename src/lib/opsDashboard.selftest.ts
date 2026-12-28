import assert from 'node:assert/strict';
import type { SaleTicket } from '../types.ts';
import { buildTableroEquipment } from './opsDashboard.ts';

const ticket = (over: Partial<SaleTicket>): SaleTicket => ({
  id: 't1',
  timestamp: '2026-12-08T18:30:00.000Z',
  branchId: 'b-matriz',
  operatorName: 'Said',
  items: [
    {
      cartItemId: 'c1',
      product: { id: 'p1', code: 'CA', name: 'Mica', category: 'accesorio', price: 100, stock: 1 },
      quantity: 2,
      unitPrice: 100,
      totalPrice: 200
    }
  ],
  total: 200,
  paymentMethod: 'Efectivo',
  ...over
});

const phoneItem = {
  cartItemId: 'eq',
  product: { id: 'eq1', code: 'EQ', name: 'A15', category: 'telefonia', inventoryType: 'equipo' as const, price: 4000, stock: 1 },
  quantity: 1,
  unitPrice: 4000,
  totalPrice: 4000,
  metadata: { saleType: 'contado' as const, imei: '351111111111111', deviceModel: 'A15' }
};

const board = buildTableroEquipment({
  tickets: [
    ticket({ id: 'hpo', branchId: 'b-huatabampo', items: [phoneItem], total: 4000 }),
    ticket({ id: 'mtz', branchId: 'b-matriz', items: [phoneItem], total: 4000 }),
    ticket({ id: 'nav', branchId: 'b-navojoa', items: [phoneItem], total: 4000 }),
    ticket({ id: 'cancel', branchId: 'b-matriz', items: [phoneItem], total: 4000, estado: 'CANCELADA' }),
    ticket({ id: 'acc', branchId: 'b-matriz' }),
    ticket({
      id: 'old',
      branchId: 'b-huatabampo',
      timestamp: '2026-12-01T18:30:00.000Z',
      items: [phoneItem],
      total: 4000
    })
  ],
  range: 'today',
  now: new Date('2026-12-08T20:00:00.000Z')
});
assert.equal(board.total, 2, 'solo cuentan equipos de HPO y Matriz de hoy');
assert.equal(board.branches[0]?.id, 'b-huatabampo');
assert.equal(board.branches[0]?.total, 1);
assert.equal(board.branches[1]?.id, 'b-matriz');
assert.equal(board.branches[1]?.total, 1);
assert.equal(board.branches[1]?.sales[0]?.imei, '351111111111111');

console.log('opsDashboard self-test ok');
