import { collection, doc, getDoc, getDocs, onSnapshot, query, runTransaction, setDoc, where } from 'firebase/firestore';
import { auth, cleanForFirestore, db } from './firebase';
import { todayCashDateKey } from './dateUtils';
import {
  defaultLoyaltySettings,
  normalizeLoyaltySettings,
  type LoyaltyCustomer,
  type LoyaltyLateDecision,
  type LoyaltyPayment,
  type LoyaltySettings
} from './loyaltyRules';
import { LOYALTY_CUSTOMERS, LOYALTY_PAYMENTS, LOYALTY_REWARDS, LOYALTY_SETTINGS } from './loyaltyStore';
import {
  isPayJoyCandidate,
  normalizePayJoyConfig,
  payjoyAccountMatches,
  payjoyDeviceTag,
  payjoyLocator,
  payjoySinceMs,
  pendingPayJoyPayments,
  reconcilePayJoy,
  type PayJoyAccount,
  type PayJoyConfig,
  type PayJoyLookup,
  type PayJoyRecent,
  type PayJoyReconcile,
  type PayJoyRunResult
} from './payjoySync';

const BATCH = 10;
export const PAYJOY_INTERVAL_MS = 2 * 60 * 60 * 1000;
const LEASE_MS = 10 * 60 * 1000;

const configRef = () => doc(db, LOYALTY_SETTINGS, 'payjoy');

async function callApi<T>(init: RequestInit = {}): Promise<T> {
  const user = auth.currentUser;
  if (!user) throw new Error('Inicia sesión para consultar PayJoy.');
  const token = await user.getIdToken();
  const res = await fetch('/api/payjoy', {
    ...init,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
  });
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    throw new Error('El servicio de PayJoy no está disponible en esta versión del sistema.');
  }
  if (!res.ok) throw new Error(String((body as { error?: string })?.error || 'No se pudo consultar PayJoy.'));
  return body as T;
}

export async function payjoyConfigured(): Promise<boolean> {
  const body = await callApi<{ configured: boolean }>();
  return body.configured === true;
}

export function subscribePayJoyConfig(onUpdate: (config: PayJoyConfig) => void, onError?: (err: unknown) => void) {
  return onSnapshot(
    configRef(),
    (snap) => onUpdate(normalizePayJoyConfig(snap.exists() ? (snap.data() as PayJoyConfig) : null, todayCashDateKey())),
    (err) => onError?.(err)
  );
}

export async function savePayJoyConfig(patch: { enabled: boolean; since: string; lateDecision: LoyaltyLateDecision }) {
  await setDoc(configRef(), cleanForFirestore(patch), { merge: true });
}

async function applyAccount(
  before: LoyaltyCustomer,
  account: PayJoyAccount,
  config: PayJoyConfig,
  settings: LoyaltySettings,
  retry = true
): Promise<PayJoyReconcile | null> {
  const id = before.id;
  const sinceMs = payjoySinceMs(config.since);
  const paymentSnap = await getDocs(query(collection(db, LOYALTY_PAYMENTS), where('barcodeId', '==', id)));
  const branchPayments = paymentSnap.docs.map((item) => ({ ...(item.data() as LoyaltyPayment), id: item.id }));
  const ref = doc(db, LOYALTY_CUSTOMERS, id);
  const outcome = await runTransaction<PayJoyReconcile | { stale: LoyaltyCustomer } | null>(db, async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists()) return null;
    const customer = { ...(snap.data() as LoyaltyCustomer), id: snap.id };
    if (!isPayJoyCandidate(customer)) return null;
    if (retry && (customer.paidInstallments || 0) !== (before.paidInstallments || 0)) return { stale: customer };
    const result = reconcilePayJoy({
      customer,
      account,
      branchPayments,
      settings,
      sinceMs,
      lateDecision: config.lateDecision
    });
    if (!result.changed) return result;
    const next = result.customer;
    tx.set(
      ref,
      cleanForFirestore({
        payjoy: next.payjoy,
        payjoyCheck: { balance: next.payjoy!.balance, validThrough: next.payjoy!.validThrough, at: next.updatedAt },
        currentStreak: next.currentStreak || 0,
        paidInstallments: next.paidInstallments || 0,
        lastPaymentAt: next.lastPaymentAt,
        lastPaymentBy: next.lastPaymentBy,
        lastPaymentOnTime: next.lastPaymentOnTime,
        updatedAt: next.updatedAt
      }),
      { merge: true }
    );
    for (const payment of result.payments) tx.set(doc(db, LOYALTY_PAYMENTS, payment.id), cleanForFirestore(payment));
    for (const reward of result.rewards) tx.set(doc(db, LOYALTY_REWARDS, reward.id), cleanForFirestore(reward));
    return result;
  });
  if (!outcome) return null;
  if ('stale' in outcome) return applyAccount(outcome.stale, account, config, settings, false);
  return outcome as PayJoyReconcile;
}

let running: Promise<PayJoyRunResult | null> | null = null;

export function syncPayJoy(options: { force?: boolean; onProgress?: (done: number, total: number) => void } = {}) {
  if (running) return running;
  running = runSync(options).finally(() => {
    running = null;
  });
  return running;
}

async function runSync(options: { force?: boolean; onProgress?: (done: number, total: number) => void }) {
  const config = await runTransaction(db, async (tx) => {
    const snap = await tx.get(configRef());
    if (!snap.exists()) return null;
    const current = normalizePayJoyConfig(snap.data() as PayJoyConfig, todayCashDateKey());
    const now = Date.now();
    if (!current.enabled) return null;
    if (current.leaseUntil && new Date(current.leaseUntil).getTime() > now) return null;
    if (!options.force && current.lastRunAt && now - new Date(current.lastRunAt).getTime() < PAYJOY_INTERVAL_MS) return null;
    tx.set(configRef(), { leaseUntil: new Date(now + LEASE_MS).toISOString() }, { merge: true });
    return current;
  });
  if (!config) return null;

  const result: PayJoyRunResult = { checked: 0, added: 0, matched: 0, missing: [], failed: 0, withoutLocator: 0, error: '' };
  const recent: PayJoyRecent[] = [];
  try {
    const settingsSnap = await getDoc(doc(db, LOYALTY_SETTINGS, 'default'));
    const settings = settingsSnap.exists()
      ? normalizeLoyaltySettings(settingsSnap.data() as LoyaltySettings)
      : defaultLoyaltySettings();
    const customerSnap = await getDocs(query(collection(db, LOYALTY_CUSTOMERS), where('platform', '==', 'PAYJOY')));
    const queue: { customer: LoyaltyCustomer; locator: string }[] = [];
    customerSnap.forEach((item) => {
      const customer = { ...(item.data() as LoyaltyCustomer), id: item.id };
      if (!isPayJoyCandidate(customer)) return;
      const locator = payjoyLocator(customer);
      if (locator) queue.push({ customer, locator });
      else result.withoutLocator += 1;
    });

    const sinceMs = payjoySinceMs(config.since);
    for (let offset = 0; offset < queue.length; offset += BATCH) {
      const chunk = queue.slice(offset, offset + BATCH);
      const { results } = await callApi<{ results: PayJoyLookup[] }>({
        method: 'POST',
        body: JSON.stringify({ locators: chunk.map((item) => item.locator) })
      });
      const retry = chunk
        .map((item, index) => ({ index, tag: payjoyDeviceTag(item.customer), locator: item.locator }))
        .filter(({ index, tag, locator }) => {
          const lookup = results[index];
          return tag && tag !== locator && lookup?.ok === false && lookup.reason === 'missing';
        });
      if (retry.length) {
        const second = await callApi<{ results: PayJoyLookup[] }>({
          method: 'POST',
          body: JSON.stringify({ locators: retry.map((item) => item.tag) })
        });
        retry.forEach((item, index) => {
          if (second.results[index]) results[item.index] = second.results[index];
        });
      }
      for (let index = 0; index < chunk.length; index += 1) {
        const { customer } = chunk[index];
        const lookup = results[index];
        if (!lookup || (lookup.ok === false && lookup.reason === 'error')) {
          result.failed += 1;
          continue;
        }
        if (lookup.ok === false || !payjoyAccountMatches(customer, lookup.account)) {
          result.missing.push(customer.barcodeId);
          continue;
        }
        result.checked += 1;
        const preview = reconcilePayJoy({
          customer,
          account: lookup.account,
          branchPayments: [],
          settings,
          sinceMs,
          lateDecision: config.lateDecision
        });
        if (!preview.changed && !pendingPayJoyPayments(customer, lookup.account, sinceMs).length) {
          const check = customer.payjoyCheck;
          const state = customer.payjoy;
          if (check && state && (check.balance !== state.balance || check.validThrough !== state.validThrough)) {
            await setDoc(
              doc(db, LOYALTY_CUSTOMERS, customer.id),
              { payjoyCheck: { balance: state.balance, validThrough: state.validThrough, at: new Date().toISOString() } },
              { merge: true }
            );
          }
          continue;
        }
        const applied = await applyAccount(customer, lookup.account, config, settings);
        if (!applied) continue;
        result.added += applied.payments.length;
        result.matched += applied.matched;
        for (const payment of applied.payments) {
          recent.push({
            barcodeId: customer.barcodeId,
            name: customer.fullName,
            amount: payment.amount,
            at: payment.paymentDate,
            branchName: customer.branchName
          });
        }
      }
      options.onProgress?.(Math.min(queue.length, offset + BATCH), queue.length);
      if (offset > 0 && offset % 100 === 0) {
        await setDoc(configRef(), { leaseUntil: new Date(Date.now() + LEASE_MS).toISOString() }, { merge: true });
      }
    }
  } catch (err) {
    result.error = err instanceof Error ? err.message : 'No se pudo actualizar PayJoy.';
  }

  const merged = [...recent, ...(config.recent || [])].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 30);
  result.missing = result.missing.slice(0, 200);
  await setDoc(
    configRef(),
    cleanForFirestore({ lastRunAt: new Date().toISOString(), leaseUntil: '', lastResult: result, recent: merged }),
    { merge: true }
  );
  return result;
}
