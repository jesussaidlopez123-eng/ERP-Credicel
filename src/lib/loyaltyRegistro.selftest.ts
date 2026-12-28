import assert from 'node:assert/strict';
import { loyaltyCustomersFromSheet } from './loyaltyImport.ts';
import { filterLoyaltyRegistro, loyaltyDashboard, loyaltyRegistroSheet, type RegistroFilters } from './loyaltyRegistro.ts';
import { defaultLoyaltySettings, type LoyaltyCustomer, type LoyaltyPayment, type LoyaltyReward } from './loyaltyRules.ts';

const settings = defaultLoyaltySettings();
const base: LoyaltyCustomer = {
  id: 'CRD-000001',
  barcodeId: 'CRD-000001',
  fullName: 'Ana Ruiz',
  phone: '6421234567',
  platform: 'PAYJOY',
  model: 'A15',
  imei: '351234567890123',
  tagCurp: 'DSNVTRV',
  address: 'Calle 1',
  installmentAmount: 250,
  totalWeeks: 26,
  currentStreak: 4,
  paidInstallments: 4,
  status: 'activo',
  branchId: 'b-matriz',
  branchName: 'Matriz',
  createdByName: 'Teresa',
  createdAt: '2026-12-01T18:00:00-07:00',
  updatedAt: '2026-12-01T18:00:00-07:00',
  lastPaymentAt: '2026-12-28T18:00:00.000Z'
};
const other: LoyaltyCustomer = {
  ...base,
  id: 'CRD-000002',
  barcodeId: 'CRD-000002',
  fullName: 'Luis Mora',
  platform: 'KREDIYA',
  totalWeeks: 0,
  currentStreak: 1,
  branchId: 'b-huatabampo',
  branchName: 'Huatabampo',
  createdByName: 'Diego',
  status: 'cerrado'
};
const all = [base, other];
const none: RegistroFilters = { query: '', place: '', platform: '', weeks: '', createdBy: '', createdBy2: '' };
const ids = (patch: Partial<RegistroFilters>) => filterLoyaltyRegistro(all, { ...none, ...patch }).map((row) => row.id);

assert.deepEqual(ids({}), ['CRD-000001', 'CRD-000002']);
assert.deepEqual(ids({ query: 'CRD´000002' }), ['CRD-000002']);
assert.deepEqual(ids({ platform: 'PAYJOY' }), ['CRD-000001']);
assert.deepEqual(ids({ weeks: '26' }), ['CRD-000001']);
assert.deepEqual(ids({ weeks: 'none' }), ['CRD-000002']);
assert.deepEqual(ids({ place: 'b-huatabampo' }), ['CRD-000002']);
assert.deepEqual(ids({ createdBy: 'Diego' }), ['CRD-000002']);
assert.deepEqual(ids({ createdBy: 'Diego', createdBy2: 'Teresa' }), ['CRD-000001', 'CRD-000002']);

const reward: LoyaltyReward = {
  id: 'R1',
  customerId: base.id,
  barcodeId: base.barcodeId,
  customerName: base.fullName,
  rewardName: 'Regalo 1',
  status: 'pendiente',
  unlockedAt: '2026-12-28T18:00:00.000Z',
  giftSlot: 1,
  marksRequired: 5,
  unlockedByName: 'Teresa',
  branchId: 'b-matriz',
  branchName: 'Matriz'
};
const sheet = loyaltyRegistroSheet(all, [reward], settings);
const row = Object.fromEntries(sheet[0].map((head, index) => [head, sheet[1][index]]));
assert.equal(row['Usuario de alta'], 'Teresa');
assert.equal(row['Último abono'], '2026-12-28');
assert.equal(row['Regalos pendientes'], 1);
assert.equal(row['Nombres de regalos'], 'Regalo 1');

const back = loyaltyCustomersFromSheet(sheet.map((line) => line.map(String)));
assert.equal(back.rows.length, 2);
assert.equal(back.rows[0].customer.createdByName, 'Teresa');
assert.equal(back.rows[0].customer.phone, '6421234567');
assert.equal(back.rows[0].customer.address, 'Calle 1');
assert.equal(back.rows[1].customer.status, 'cerrado');

const payment: LoyaltyPayment = {
  id: 'P1',
  customerId: base.id,
  barcodeId: base.barcodeId,
  amount: 250,
  paymentDate: '2026-12-28T18:00:00.000Z',
  isOnTime: true,
  streakCountAfterPayment: 4,
  notes: 'Abono puntual',
  receivedByName: 'Teresa',
  branchId: 'b-matriz',
  branchName: 'Matriz'
};
const dash = loyaltyDashboard({ customers: all, rewards: [reward], payments: [payment], settings, today: '2026-12-28' });
assert.equal(dash.payments.length, 1);
assert.equal(dash.pendingPhotos, 1);
assert.equal(dash.activeCredits, 1);
assert.equal(dash.near[0].tier.marksRequired, 5);
const hpo = loyaltyDashboard({ customers: all, rewards: [reward], payments: [payment], settings, today: '2026-12-28', place: 'b-huatabampo' });
assert.equal(hpo.payments.length, 0);
assert.equal(hpo.pendingRewards, 0);

console.log('loyaltyRegistro ok');
