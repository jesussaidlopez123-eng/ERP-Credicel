import type { PayJoyAccount } from '../../api/payjoy';
import { addCashDays, safeDateIsoKey } from './dateUtils';
import {
  applyLoyaltyAttendance,
  PAYJOY_OPERATOR,
  type LoyaltyCustomer,
  type LoyaltyLateDecision,
  type LoyaltyPayment,
  type LoyaltyPayJoyState,
  type LoyaltyReward,
  type LoyaltySettings
} from './loyaltyRules';

export type { PayJoyAccount, PayJoyLookup } from '../../api/payjoy';

const HOUR = 60 * 60 * 1000;
const MATCH_WINDOW = 36 * HOUR;

export type PayJoyConfig = {
  enabled: boolean;
  since: string;
  lateDecision: LoyaltyLateDecision;
  lastRunAt?: string;
  leaseUntil?: string;
  lastResult?: PayJoyRunResult;
  recent?: PayJoyRecent[];
};

export type PayJoyRunResult = {
  checked: number;
  added: number;
  matched: number;
  missing: string[];
  failed: number;
  withoutLocator: number;
  error?: string;
};

export type PayJoyRecent = { barcodeId: string; name: string; amount: number; at: string; branchName: string };

export function normalizePayJoyConfig(raw: Partial<PayJoyConfig> | null | undefined, today: string): PayJoyConfig {
  const since = /^\d{4}-\d{2}-\d{2}$/.test(String(raw?.since || '')) ? String(raw?.since) : today;
  return {
    ...raw,
    enabled: raw?.enabled === true,
    since,
    lateDecision: raw?.lateDecision === 'RESET' ? 'RESET' : 'KEEP'
  };
}

export function payjoySinceMs(since: string): number {
  return new Date(`${since}T00:00:00-07:00`).getTime();
}

export function payjoyDeviceTag(customer: LoyaltyCustomer): string {
  const tag = String(customer.tagCurp || '').trim().toUpperCase();
  return /^D[A-Z0-9]{5,11}$/.test(tag) ? tag : '';
}

export function payjoyLocator(customer: LoyaltyCustomer): string {
  const imei = String(customer.imei || '').replace(/\D/g, '');
  if (/^\d{15,16}$/.test(imei)) return imei;
  const tag = payjoyDeviceTag(customer);
  if (tag) return tag;
  const phone = String(customer.whatsapp || customer.phone || '').replace(/\D/g, '').slice(-10);
  return phone.length === 10 ? phone : '';
}

export function isPayJoyCandidate(customer: LoyaltyCustomer): boolean {
  if (customer.platform !== 'PAYJOY' || customer.status !== 'activo' || customer.cardPending) return false;
  return customer.payjoy?.balance !== 0;
}

function paymentKey(payment: { at: number; amount: number }, index: number): string {
  return `${payment.at}-${Math.round(payment.amount * 100)}-${index}`;
}

function isDownPayment(account: PayJoyAccount, payment: { at: number; amount: number }): boolean {
  if (!account.financeStartedAt || !account.downPayment) return false;
  return Math.abs(payment.at - account.financeStartedAt) < 10 * 60 * 1000 && Math.abs(payment.amount - account.downPayment) < 0.01;
}

function startFloor(customer: LoyaltyCustomer, sinceMs: number): number {
  let floor = sinceMs;
  const created = new Date(customer.createdAt).getTime();
  if (Number.isFinite(created)) floor = Math.max(floor, created - 24 * HOUR);
  // El historial importado ya está contado en la ficha.
  if (customer.lastPaymentBy === 'Importado' && customer.lastPaymentAt && !customer.payjoy) {
    const day = safeDateIsoKey(customer.lastPaymentAt);
    if (day) floor = Math.max(floor, payjoySinceMs(addCashDays(day, 1)));
  }
  return floor;
}

export function pendingPayJoyPayments(customer: LoyaltyCustomer, account: PayJoyAccount, sinceMs: number) {
  const state = customer.payjoy;
  const floor = startFloor(customer, sinceMs);
  const seen = new Map<string, number>();
  const rows: { at: number; amount: number; key: string }[] = [];
  for (const payment of [...account.payments].sort((a, b) => a.at - b.at)) {
    const base = `${payment.at}-${payment.amount}`;
    const index = seen.get(base) || 0;
    seen.set(base, index + 1);
    const key = paymentKey(payment, index);
    if (payment.at < floor || isDownPayment(account, payment)) continue;
    if (state) {
      if (payment.at < state.cursorMs) continue;
      if (payment.at === state.cursorMs && (state.cursorKeys || []).includes(key)) continue;
    }
    rows.push({ ...payment, key });
  }
  return rows;
}

export function payjoyAccountMatches(customer: LoyaltyCustomer, account: PayJoyAccount): boolean {
  const imei = String(customer.imei || '').replace(/\D/g, '');
  if (/^\d{15,16}$/.test(imei) && account.imei && account.imei !== imei) return false;
  return true;
}

export type PayJoyReconcile = {
  customer: LoyaltyCustomer;
  payments: LoyaltyPayment[];
  rewards: LoyaltyReward[];
  matched: number;
  changed: boolean;
};

export function reconcilePayJoy(params: {
  customer: LoyaltyCustomer;
  account: PayJoyAccount;
  branchPayments: LoyaltyPayment[];
  settings: LoyaltySettings;
  sinceMs: number;
  lateDecision: LoyaltyLateDecision;
  now?: Date;
}): PayJoyReconcile {
  const { account, settings } = params;
  const nowIso = (params.now ?? new Date()).toISOString();
  const previous = params.customer.payjoy;
  const state: LoyaltyPayJoyState = {
    cursorMs: previous?.cursorMs ?? startFloor(params.customer, params.sinceMs),
    cursorKeys: [...(previous?.cursorKeys || [])],
    balance: account.balance,
    validThrough: account.validThrough ? new Date(account.validThrough).toISOString() : null,
    financeOrderId: account.financeOrderId,
    carry: previous?.carry || 0,
    matched: [...(previous?.matched || [])]
  };

  const matchedIds = new Set(state.matched);
  const branch = params.branchPayments
    .filter((row) => row.source !== 'payjoy' && !matchedIds.has(row.id))
    .map((row) => ({ row, at: new Date(row.paymentDate).getTime() }))
    .filter((item) => Number.isFinite(item.at));

  let customer: LoyaltyCustomer = { ...params.customer };
  const payments: LoyaltyPayment[] = [];
  const rewards: LoyaltyReward[] = [];
  let matched = 0;
  const weekly = customer.installmentAmount > 0 ? customer.installmentAmount : account.weeklyCost;

  const branchCount = params.branchPayments.filter((row) => row.source !== 'payjoy').length;
  let importedFloor = 0;
  if (!previous && branchCount > 0 && (customer.paidInstallments || 0) > branchCount) {
    const earliest = Math.min(...branch.map((entry) => entry.at));
    if (Number.isFinite(earliest)) {
      importedFloor = earliest - MATCH_WINDOW;
      state.cursorMs = Math.max(state.cursorMs, importedFloor);
    }
  }

  for (const item of pendingPayJoyPayments(params.customer, account, params.sinceMs)) {
    if (item.at < importedFloor) continue;
    state.cursorKeys = item.at === state.cursorMs ? [...state.cursorKeys, item.key] : [item.key];
    state.cursorMs = item.at;

    const near = branch
      .filter((entry) => !matchedIds.has(entry.row.id) && Math.abs(entry.at - item.at) <= MATCH_WINDOW)
      .sort((a, b) => Math.abs(a.at - item.at) - Math.abs(b.at - item.at))[0];
    let external = item.amount;
    if (near) {
      matchedIds.add(near.row.id);
      state.matched.push(near.row.id);
      matched += 1;
      const covered = near.row.amount > 0 ? near.row.amount : weekly;
      external = Math.round((item.amount - covered) * 100) / 100;
      if (weekly <= 0 || external < weekly * 0.8) continue;
    }

    const total = Math.round((state.carry + external) * 100) / 100;
    if (weekly > 0 && total < weekly * 0.5) {
      state.carry = total;
      continue;
    }
    state.carry = 0;
    const ratio = weekly > 0 ? total / weekly : 1;
    const weeks = ratio >= 1.8 ? Math.min(6, Math.round(ratio)) : 1;
    const share = Math.round((total / weeks) * 100) / 100;
    const at = new Date(item.at);

    for (let week = 0; week < weeks; week += 1) {
      const id = `PJ-${customer.barcodeId}-${item.key}-${week}`;
      const amount = week === weeks - 1 ? Math.round((total - share * (weeks - 1)) * 100) / 100 : share;
      const lastAt = customer.lastPaymentAt ? new Date(customer.lastPaymentAt).getTime() : 0;
      if (lastAt > item.at) {
        customer = { ...customer, paidInstallments: (customer.paidInstallments || 0) + 1 };
        payments.push({
          id,
          customerId: customer.id,
          barcodeId: customer.barcodeId,
          amount,
          paymentDate: at.toISOString(),
          isOnTime: true,
          streakCountAfterPayment: customer.currentStreak || 0,
          notes: 'Abono externo anterior al último registro',
          receivedByName: PAYJOY_OPERATOR,
          branchId: customer.branchId,
          branchName: customer.branchName,
          source: 'payjoy'
        });
        continue;
      }
      const applied = applyLoyaltyAttendance({
        customer,
        settings,
        now: at,
        lateDecision: params.lateDecision,
        allowDuplicateToday: true,
        operatorName: PAYJOY_OPERATOR,
        branchId: customer.branchId,
        branchName: customer.branchName
      });
      if (applied.ok === false) break;
      customer = applied.customer;
      payments.push({ ...applied.payment, id, amount, source: 'payjoy' });
      if (applied.reward) rewards.push({ ...applied.reward, id: `REG-${id}`, unlockedAt: nowIso });
    }
  }

  state.matched = state.matched.slice(-20);
  const changed =
    !previous ||
    previous.cursorMs !== state.cursorMs ||
    previous.cursorKeys?.length !== state.cursorKeys.length ||
    previous.balance !== state.balance ||
    previous.validThrough !== state.validThrough ||
    previous.financeOrderId !== state.financeOrderId ||
    previous.carry !== state.carry;
  return {
    customer: { ...customer, payjoy: state, updatedAt: changed ? nowIso : customer.updatedAt },
    payments,
    rewards,
    matched,
    changed
  };
}

export function payjoyOverdueDays(customer: LoyaltyCustomer, now: Date = new Date()): number {
  const valid = customer.payjoy?.validThrough;
  if (!valid || customer.payjoy?.balance === 0) return 0;
  const diff = now.getTime() - new Date(valid).getTime();
  return diff > 0 ? Math.max(1, Math.floor(diff / (24 * HOUR))) : 0;
}
