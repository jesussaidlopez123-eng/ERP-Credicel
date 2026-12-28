import assert from 'node:assert/strict';
import { normalizeBarcode, parseLoyaltyBarcode } from './loyaltyBarcode.ts';
import {
  applyLoyaltyAttendance,
  delayedWeeks,
  defaultLoyaltySettings,
  evaluatePunctuality,
  type LoyaltyCustomer
} from './loyaltyRules.ts';

assert.equal(normalizeBarcode('CRD´000123'), 'CRD-000123');
assert.equal(normalizeBarcode("crd'123"), 'CRD-000123');
assert.equal(normalizeBarcode('123'), 'CRD-000123');
assert.equal(parseLoyaltyBarcode('CRD-000123').ok, true);
assert.equal(parseLoyaltyBarcode('ABC').ok, false);

const settings = defaultLoyaltySettings();
const first = evaluatePunctuality(new Date('2026-12-10T18:00:00-07:00'), settings, null);
assert.equal(first.isOnTime, true);
assert.equal(first.hasAnchor, false);

const onTime = evaluatePunctuality(new Date('2026-12-10T18:00:00-07:00'), settings, '2026-12-01T18:00:00-07:00');
assert.equal(onTime.isOnTime, true, '7+2 días desde el 1 llega hasta el 10');
const late = evaluatePunctuality(new Date('2026-12-11T12:00:00-07:00'), settings, '2026-12-01T18:00:00-07:00');
assert.equal(late.isOnTime, false);

assert.equal(
  delayedWeeks({
    createdAt: '2026-12-01T18:00:00-07:00',
    now: new Date('2026-12-08T12:00:00-07:00'),
    cycleDays: 7
  }),
  0,
  'el día del vencimiento todavía no atrasa'
);
assert.equal(
  delayedWeeks({
    createdAt: '2026-12-01T18:00:00-07:00',
    now: new Date('2026-12-09T12:00:00-07:00'),
    cycleDays: 7
  }),
  1
);

const customer: LoyaltyCustomer = {
  id: 'CRD-000123',
  barcodeId: 'CRD-000123',
  fullName: 'María Elena Vargas',
  phone: '6471234567',
  platform: 'PAYJOY',
  model: 'A15',
  imei: '351111111111111',
  tagCurp: 'TAG1',
  installmentAmount: 450,
  totalWeeks: 52,
  currentStreak: 4,
  paidInstallments: 4,
  status: 'activo',
  branchId: 'b-huatabampo',
  branchName: 'Huatabampo',
  createdByName: 'Caja',
  createdAt: '2026-11-01T18:00:00-07:00',
  updatedAt: '2026-12-01T18:00:00-07:00',
  lastPaymentAt: '2026-12-01T18:00:00-07:00',
  lastPaymentBy: 'Caja'
};

const won = applyLoyaltyAttendance({
  customer,
  settings,
  now: new Date('2026-12-08T18:00:00-07:00'),
  operatorName: 'Said',
  branchId: 'b-matriz',
  branchName: 'Matriz'
});
assert.equal(won.ok, true);
if (won.ok) {
  assert.equal(won.customer.currentStreak, 5);
  assert.equal(won.reward?.rewardName, 'Regalo 1');
}

const fifth: LoyaltyCustomer = { ...customer, currentStreak: 14, paidInstallments: 14 };
const reset = applyLoyaltyAttendance({
  customer: fifth,
  settings,
  now: new Date('2026-12-08T18:00:00-07:00'),
  operatorName: 'Said',
  branchId: 'b-matriz',
  branchName: 'Matriz'
});
assert.equal(reset.ok, true);
if (reset.ok) {
  assert.equal(reset.reward?.giftSlot, 3);
  assert.equal(reset.customer.currentStreak, 0);
  assert.equal(reset.streakReset, true);
}

const lateNeed = applyLoyaltyAttendance({
  customer,
  settings,
  now: new Date('2026-12-12T18:00:00-07:00'),
  operatorName: 'Said',
  branchId: 'b-matriz',
  branchName: 'Matriz'
});
assert.equal(lateNeed.ok, false);
if (lateNeed.ok === false) assert.equal(lateNeed.needsLateDecision, true);

const kept = applyLoyaltyAttendance({
  customer,
  settings,
  now: new Date('2026-12-12T18:00:00-07:00'),
  lateDecision: 'KEEP',
  operatorName: 'Said',
  branchId: 'b-matriz',
  branchName: 'Matriz'
});
assert.equal(kept.ok, true);
if (kept.ok) assert.equal(kept.customer.currentStreak, 4);

console.log('loyaltyRules self-test ok');
