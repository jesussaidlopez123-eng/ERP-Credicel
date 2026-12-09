import assert from 'node:assert/strict';
import type { Product, RepairRecord, SaleTicket } from '../types.ts';
import { buildOpsSnapshot } from './opsDashboard.ts';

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

const repair = (over: Partial<RepairRecord> = {}): RepairRecord => ({
  id: 'REP-1',
  clientName: 'Ana',
  clientPhone: '1',
  deviceModel: 'A16',
  issueDescription: 'Pantalla',
  totalCost: 500,
  advancePayment: 0,
  pendingBalance: 500,
  status: 'en_taller',
  receivedAt: '2026-12-01',
  receivedAtIso: '2026-12-01T16:00:00.000Z',
  operatorName: 'Taller',
  branchId: 'b-huatabampo',
  ...over
});

const product: Product = {
  id: 'p1',
  code: 'CA',
  name: 'Mica',
  category: 'accesorio',
  inventoryType: 'accesorio',
  price: 100,
  stock: 1,
  branchStock: { 'b-matriz': 1, 'b-huatabampo': 0, 'b-navojoa': 9 }
};

const snap = buildOpsSnapshot({
  tickets: [
    ticket({}),
    ticket({ id: 't2', timestamp: '2026-12-07T15:00:00.000Z', branchId: 'b-huatabampo', total: 50, estado: 'CANCELADA' }),
    ticket({ id: 'nav', timestamp: '2026-12-08T18:30:00.000Z', branchId: 'b-navojoa', total: 999 })
  ],
  products: [product],
  repairs: [repair()],
  days: 14,
  now: new Date('2026-12-08T20:00:00.000Z')
});

assert.equal(snap.ticketCount, 1, 'el ticket cancelado no entra');
assert.equal(snap.salesTotal, 200);
assert.ok(snap.topProducts.some((row) => row.name === 'Mica'));
assert.ok(snap.lowStock.some((row) => row.name === 'Mica'));
assert.equal(snap.oldRepairs[0]?.model, 'A16');
assert.ok(snap.report[0].includes('200'));
assert.equal(snap.cashiers[0]?.name, 'Said');
assert.equal(snap.expenseTotal, 0);
assert.equal(snap.duel.some((row) => row.name === 'Navojoa'), false);
assert.equal(snap.criticalAccessories > 0, true);

const huatabampo = buildOpsSnapshot({
  tickets: [ticket({})],
  days: 1,
  branch: 'b-huatabampo',
  now: new Date('2026-12-08T20:00:00.000Z')
});
assert.equal(huatabampo.ticketCount, 0, 'el filtro de sucursal no mezcla Matriz');

console.log('opsDashboard self-test ok');
