import assert from 'node:assert/strict';
import { isAdminOperator, isPayJoyLocator, lookupPayJoyAccounts, parsePayJoyLookup } from '../../api/payjoy.ts';
import { applyLoyaltyAttendance, defaultLoyaltySettings, PAYJOY_OPERATOR, type LoyaltyCustomer, type LoyaltyPayment } from './loyaltyRules.ts';
import { payjoyAccountMatches, payjoyLocator, payjoyOverdueDays, payjoySinceMs, reconcilePayJoy, type PayJoyAccount } from './payjoySync.ts';

const ms = (iso: string) => new Date(iso).getTime();
const settings = defaultLoyaltySettings();

const customer: LoyaltyCustomer = {
  id: 'CRD-000001',
  barcodeId: 'CRD-000001',
  fullName: 'Cliente Prueba',
  phone: '6421234567',
  platform: 'PAYJOY',
  model: 'Galaxy A15',
  imei: '351234567890123',
  tagCurp: 'XXXX000000HSRXXX00',
  installmentAmount: 200,
  totalWeeks: 26,
  currentStreak: 0,
  paidInstallments: 0,
  status: 'activo',
  branchId: 'b-matriz',
  branchName: 'Matriz',
  createdByName: 'Caja',
  createdAt: '2026-12-01T18:00:00-07:00',
  updatedAt: '2026-12-01T18:00:00-07:00'
};

const account = (payments: [string, number][], extra: Partial<PayJoyAccount> = {}): PayJoyAccount => ({
  locator: customer.imei,
  imei: customer.imei,
  financeOrderId: '4000004',
  financeStartedAt: ms('2026-12-01T17:50:00-07:00'),
  downPayment: 500,
  weeklyCost: 200,
  balance: 4000,
  validThrough: ms('2026-12-22T12:00:00-07:00'),
  payments: payments.map(([at, amount]) => ({ at: ms(at), amount })),
  ...extra
});

const sinceMs = payjoySinceMs('2026-12-01');
const run = (c: LoyaltyCustomer, a: PayJoyAccount, branchPayments: LoyaltyPayment[] = []) =>
  reconcilePayJoy({ customer: c, account: a, branchPayments, settings, sinceMs, lateDecision: 'KEEP', now: new Date('2026-12-28T12:00:00-07:00') });

assert.equal(payjoyLocator(customer), customer.imei);
assert.equal(payjoyLocator({ ...customer, imei: '' }), '6421234567');
assert.equal(payjoyLocator({ ...customer, imei: '', tagCurp: 'DSNVTRV' }), 'DSNVTRV');
assert.equal(payjoyLocator({ ...customer, imei: '', phone: '' }), '');
assert.equal(isPayJoyLocator('351234567890123'), true);
assert.equal(isPayJoyLocator('abc&key=1'), false);
assert.equal(payjoyAccountMatches(customer, account([], { imei: '999999999999999' })), false);

const parsed = parsePayJoyLookup(customer.imei, {
  valid: true,
  device: { imei: customer.imei, validThrough: 1798000000 },
  financeOrder: { id: 4000004, currency: 'MXN', remainingBalance: 198, weeklyCost: 200, time: 1796000000 },
  paymentHistory: [{ amount: '200.00', currency: 'MXN', timestamp: '1797000000' }]
});
assert.ok(parsed);
assert.equal(parsed.balance, 198);
assert.deepEqual(parsed.payments, [{ at: 1797000000000, amount: 200 }]);
assert.equal(parsePayJoyLookup('x', { valid: false }), null);

const history = account([
  ['2026-12-01T17:51:00-07:00', 500],
  ['2026-12-08T10:00:00-07:00', 200],
  ['2026-12-15T10:00:00-07:00', 200]
]);
const first = run(customer, history);
assert.equal(first.payments.length, 2, 'el enganche no cuenta como abono');
assert.equal(first.customer.paidInstallments, 2);
assert.equal(first.customer.currentStreak, 2);
assert.equal(first.customer.lastPaymentBy, PAYJOY_OPERATOR);
assert.equal(first.payments[0].source, 'payjoy');

const again = run(first.customer, history, first.payments);
assert.equal(again.payments.length, 0, 'repetir la sincronización no duplica');
assert.equal(again.changed, false);

const branch: LoyaltyPayment = {
  id: 'ABO-1',
  customerId: customer.id,
  barcodeId: customer.barcodeId,
  amount: 200,
  paymentDate: new Date('2026-12-08T11:00:00-07:00').toISOString(),
  isOnTime: true,
  streakCountAfterPayment: 1,
  notes: 'Abono puntual',
  receivedByName: 'Caja',
  branchId: 'b-matriz',
  branchName: 'Matriz'
};
const withBranch = run(
  { ...customer, paidInstallments: 1, currentStreak: 1, lastPaymentAt: branch.paymentDate, lastPaymentBy: 'Caja' },
  history,
  [branch]
);
assert.equal(withBranch.matched, 1);
assert.equal(withBranch.payments.length, 1);
assert.equal(withBranch.customer.paidInstallments, 2);

const later: LoyaltyPayment = { ...branch, id: 'ABO-2', paymentDate: new Date('2026-12-20T11:00:00-07:00').toISOString() };
const outOfOrder = run(
  { ...customer, paidInstallments: 1, currentStreak: 1, lastPaymentAt: later.paymentDate, lastPaymentBy: 'Caja' },
  account([['2026-12-10T10:00:00-07:00', 200]]),
  [later]
);
assert.equal(outOfOrder.customer.paidInstallments, 2);
assert.equal(outOfOrder.customer.lastPaymentAt, later.paymentDate, 'no retrocede el último abono');

const double = run(customer, account([['2026-12-08T10:00:00-07:00', 400]]));
assert.equal(double.payments.length, 2);
assert.equal(double.payments.reduce((sum, row) => sum + row.amount, 0), 400);

const partial = run(customer, account([['2026-12-08T10:00:00-07:00', 60], ['2026-12-09T10:00:00-07:00', 140]]));
assert.equal(partial.payments.length, 1);
assert.equal(partial.payments[0].amount, 200);

const imported = run(
  { ...customer, paidInstallments: 3, currentStreak: 3, lastPaymentAt: '2026-12-08T12:00:00-07:00', lastPaymentBy: 'Importado' },
  history
);
assert.equal(imported.payments.length, 1, 'respeta el historial importado');

const rewarded = run({ ...customer, currentStreak: 4 }, account([['2026-12-08T10:00:00-07:00', 200]]));
assert.equal(rewarded.rewards.length, 1);

const before = run(customer, account([['2026-11-20T10:00:00-07:00', 200]]));
assert.equal(before.payments.length, 0);

assert.equal(payjoyOverdueDays(first.customer, new Date('2026-12-25T12:00:00-07:00')), 3);

const cashier = applyLoyaltyAttendance({
  customer: first.customer,
  settings,
  now: new Date('2026-12-16T09:00:00-07:00'),
  operatorName: 'Caja',
  branchId: 'b-matriz',
  branchName: 'Matriz'
});
assert.equal(cashier.ok === false && cashier.needsDuplicateConfirm, true);

const ops = [
  { username: 'Admin', role: 'admin', removedAt: '' },
  { username: 'caja', role: 'cashier', removedAt: '' },
  { username: 'baja', role: 'admin', removedAt: '2026-01-01' }
];
assert.equal(isAdminOperator('admin@effective-airline-9gtt6.firebaseapp.com', ops), true);
assert.equal(isAdminOperator('caja@effective-airline-9gtt6.firebaseapp.com', ops), false);
assert.equal(isAdminOperator('baja@effective-airline-9gtt6.firebaseapp.com', ops), false);
assert.equal(isAdminOperator('admin@example.com', ops), false);

const fakeFetch = (async (input: URL) => {
  const key = input.searchParams.get('key');
  if (key === 'bad') return new Response(JSON.stringify({ valid: false, message: 'Invalid key' }), { status: 400 });
  if (key === 'one') return new Response(JSON.stringify({ valid: false, message: 'Customer not found' }), { status: 400 });
  return new Response(JSON.stringify({ valid: true, device: { imei: customer.imei }, financeOrder: { id: 1, remainingBalance: 10 }, paymentHistory: [] }));
}) as unknown as typeof fetch;

const found = await lookupPayJoyAccounts(['one', 'two'], [customer.imei], fakeFetch);
assert.equal(found[0].ok, true);
const absent = await lookupPayJoyAccounts(['one'], [customer.imei], fakeFetch);
assert.deepEqual(absent[0], { locator: customer.imei, ok: false, reason: 'missing' });
await assert.rejects(lookupPayJoyAccounts(['bad'], [customer.imei], fakeFetch));

console.log('payjoySync ok');
