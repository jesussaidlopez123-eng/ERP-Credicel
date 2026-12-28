import {
  collection,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  runTransaction,
  setDoc,
  where,
  writeBatch
} from 'firebase/firestore';
import { db, cleanForFirestore } from './firebase';
import { newUniqueId } from './ids';
import { formatLoyaltyBarcode, parseLoyaltyBarcode } from './loyaltyBarcode';
import { loyaltyFromSale, type SaleCardInput } from './loyaltySaleCard';
import {
  applyLoyaltyAttendance,
  defaultLoyaltySettings,
  normalizeLoyaltySettings,
  type LoyaltyCustomer,
  type LoyaltyLateDecision,
  type LoyaltyPayment,
  type LoyaltyReward,
  type LoyaltySettings
} from './loyaltyRules';
import {
  isOtherBranchLoyaltyAlta,
  loyaltyPlaceFromAlta,
  nextCardSequenceAfterImport,
  type LoyaltyImportRow
} from './loyaltyImport';

export const LOYALTY_CUSTOMERS = 'loyaltyCustomers';
export const LOYALTY_PAYMENTS = 'loyaltyPayments';
export const LOYALTY_REWARDS = 'loyaltyRewards';
export const LOYALTY_SETTINGS = 'loyaltySettings';

export async function fetchLoyaltyCustomers(): Promise<LoyaltyCustomer[]> {
  const snapshot = await getDocs(collection(db, LOYALTY_CUSTOMERS));
  const rows: LoyaltyCustomer[] = [];
  snapshot.forEach((item) => rows.push({ ...(item.data() as LoyaltyCustomer), id: item.id }));
  rows.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  return rows;
}

export function subscribeLoyaltyCustomers(onUpdate: (rows: LoyaltyCustomer[]) => void, onError?: (err: unknown) => void) {
  return onSnapshot(
    collection(db, LOYALTY_CUSTOMERS),
    (snapshot) => {
      const rows: LoyaltyCustomer[] = [];
      snapshot.forEach((item) => rows.push({ ...(item.data() as LoyaltyCustomer), id: item.id }));
      rows.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
      onUpdate(rows);
    },
    (err) => onError?.(err)
  );
}

export function subscribeLoyaltyRewards(onUpdate: (rows: LoyaltyReward[]) => void, onError?: (err: unknown) => void) {
  return onSnapshot(
    collection(db, LOYALTY_REWARDS),
    (snapshot) => {
      const rows: LoyaltyReward[] = [];
      snapshot.forEach((item) => rows.push({ ...(item.data() as LoyaltyReward), id: item.id }));
      rows.sort((a, b) => (b.unlockedAt || '').localeCompare(a.unlockedAt || ''));
      onUpdate(rows);
    },
    (err) => onError?.(err)
  );
}

export function subscribeLoyaltySettings(onUpdate: (settings: LoyaltySettings) => void, onError?: (err: unknown) => void) {
  return onSnapshot(
    doc(db, LOYALTY_SETTINGS, 'default'),
    (snapshot) => {
      onUpdate(snapshot.exists() ? normalizeLoyaltySettings(snapshot.data() as LoyaltySettings) : defaultLoyaltySettings());
    },
    (err) => onError?.(err)
  );
}

export async function saveLoyaltySettings(settings: LoyaltySettings): Promise<void> {
  const clean = normalizeLoyaltySettings(settings);
  await setDoc(doc(db, LOYALTY_SETTINGS, 'default'), cleanForFirestore({ ...clean, updatedAt: new Date().toISOString() }), {
    merge: true
  });
}

async function writeNewLoyaltyCard(customer: LoyaltyCustomer): Promise<void> {
  const ref = doc(db, LOYALTY_CUSTOMERS, customer.barcodeId);
  await runTransaction(db, async (tx) => {
    const existing = await tx.get(ref);
    if (existing.exists()) {
      throw new Error(`La tarjeta ${customer.barcodeId} ya está dada de alta.`);
    }
    tx.set(ref, cleanForFirestore(customer));
  });
}

export async function createLoyaltyCustomer(customer: LoyaltyCustomer): Promise<void> {
  await writeNewLoyaltyCard(customer);
}

export async function loyaltyCardTaken(rawCode: string): Promise<boolean> {
  const parsed = parseLoyaltyBarcode(rawCode);
  if (parsed.ok === false) return false;
  const snap = await getDoc(doc(db, LOYALTY_CUSTOMERS, parsed.barcodeId));
  return snap.exists();
}

/** Crea la ficha al cobrar el crédito, ya con el código de la tarjeta. */
export async function createLoyaltyFromSale(input: SaleCardInput): Promise<void> {
  const customer = loyaltyFromSale(input);
  const imei = customer.imei.replace(/\D/g, '');
  const existing = await getDocs(collection(db, LOYALTY_CUSTOMERS));
  let sameImei = false;
  existing.forEach((item) => {
    const row = item.data() as LoyaltyCustomer;
    if (row.status === 'activo' && row.imei.replace(/\D/g, '') === imei) sameImei = true;
  });
  if (sameImei) return;
  await writeNewLoyaltyCard(customer);
}

export async function assignLoyaltyCardCode(pendingId: string, rawCode: string): Promise<LoyaltyCustomer> {
  const parsed = parseLoyaltyBarcode(rawCode);
  if (parsed.ok === false) throw new Error(parsed.error);
  const pendingRef = doc(db, LOYALTY_CUSTOMERS, pendingId);
  const cardRef = doc(db, LOYALTY_CUSTOMERS, parsed.barcodeId);
  return runTransaction(db, async (tx) => {
    const pendingSnap = await tx.get(pendingRef);
    if (!pendingSnap.exists()) throw new Error('Esa venta ya no está pendiente de tarjeta.');
    const pending = pendingSnap.data() as LoyaltyCustomer;
    if (!pending.cardPending) throw new Error('Esa ficha ya tiene tarjeta.');
    const cardSnap = await tx.get(cardRef);
    if (cardSnap.exists()) throw new Error(`La tarjeta ${parsed.barcodeId} ya está dada de alta.`);
    const assigned: LoyaltyCustomer = {
      ...pending,
      id: parsed.barcodeId,
      barcodeId: parsed.barcodeId,
      cardPending: false,
      updatedAt: new Date().toISOString()
    };
    tx.set(cardRef, cleanForFirestore(assigned));
    tx.delete(pendingRef);
    return assigned;
  });
}

/** Si se cancela la venta y la tarjeta aún no tiene abonos, se quita la ficha. */
export async function deleteLoyaltyForTicket(ticketId: string): Promise<void> {
  if (!ticketId) return;
  const snapshot = await getDocs(collection(db, LOYALTY_CUSTOMERS));
  const batch = writeBatch(db);
  let count = 0;
  snapshot.forEach((item) => {
    const row = item.data() as LoyaltyCustomer;
    if (row.originTicketId === ticketId && (row.paidInstallments || 0) === 0) {
      batch.delete(item.ref);
      count += 1;
    }
  });
  if (count > 0) await batch.commit();
}

export async function registerLoyaltyAttendance(params: {
  barcodeId: string;
  lateDecision?: LoyaltyLateDecision;
  allowDuplicateToday?: boolean;
  operatorName: string;
  branchId: string;
  branchName: string;
}): Promise<
  | { ok: true; customer: LoyaltyCustomer; reward: LoyaltyReward | null; notes: string }
  | { ok: false; error: string; needsLateDecision?: boolean; needsDuplicateConfirm?: boolean }
> {
  const customerRef = doc(db, LOYALTY_CUSTOMERS, params.barcodeId);
  const settingsRef = doc(db, LOYALTY_SETTINGS, 'default');
  return runTransaction(db, async (tx) => {
    const customerSnap = await tx.get(customerRef);
    if (!customerSnap.exists()) {
      return { ok: false as const, error: `Código no registrado: no hay cliente con ${params.barcodeId}.` };
    }
    const settingsSnap = await tx.get(settingsRef);
    const settings = settingsSnap.exists()
      ? normalizeLoyaltySettings(settingsSnap.data() as LoyaltySettings)
      : defaultLoyaltySettings();
    const customer = { ...(customerSnap.data() as LoyaltyCustomer), id: customerSnap.id };
    const applied = applyLoyaltyAttendance({
      customer,
      settings,
      lateDecision: params.lateDecision,
      allowDuplicateToday: params.allowDuplicateToday,
      operatorName: params.operatorName,
      branchId: params.branchId,
      branchName: params.branchName
    });
    if (applied.ok === false) return applied;

    const payment: LoyaltyPayment = { ...applied.payment, id: newUniqueId('ABO') };
    tx.set(customerRef, cleanForFirestore(applied.customer));
    tx.set(doc(db, LOYALTY_PAYMENTS, payment.id), cleanForFirestore(payment));
    let reward: LoyaltyReward | null = null;
    if (applied.reward) {
      reward = { ...applied.reward, id: newUniqueId('REG') };
      tx.set(doc(db, LOYALTY_REWARDS, reward.id), cleanForFirestore(reward));
    }
    return { ok: true as const, customer: applied.customer, reward, notes: applied.payment.notes };
  });
}

function storedLoyaltyPlace(customer: LoyaltyCustomer): { branchId: string; branchName: string } | null {
  return loyaltyPlaceFromAlta(customer.createdByName) || loyaltyPlaceFromAlta(customer.branchName) || loyaltyPlaceFromAlta(customer.branchId);
}

function shouldDropImportedCustomer(customer: LoyaltyCustomer): boolean {
  if (storedLoyaltyPlace(customer)) return false;
  if (isOtherBranchLoyaltyAlta(customer.createdByName)) return true;
  return customer.branchId === 'all' || customer.branchName === 'Importado';
}

export async function importLoyaltyCustomers(
  rows: LoyaltyImportRow[],
  existingCustomers: LoyaltyCustomer[]
): Promise<{ imported: number; skipped: number; removed: number; reassigned: number }> {
  const existingByBarcode = new Map(existingCustomers.map((row) => [row.barcodeId, row]));
  const fresh = rows.filter((row) => !existingByBarcode.has(row.customer.barcodeId));
  let imported = 0;
  let reassigned = 0;
  for (let offset = 0; offset < fresh.length; offset += 400) {
    const chunk = fresh.slice(offset, offset + 400);
    const batch = writeBatch(db);
    for (const row of chunk) {
      batch.set(doc(db, LOYALTY_CUSTOMERS, row.customer.barcodeId), cleanForFirestore(row.customer));
      for (const rewardName of row.rewardNames) {
        const reward: LoyaltyReward = {
          id: newUniqueId('REG'),
          customerId: row.customer.id,
          barcodeId: row.customer.barcodeId,
          customerName: row.customer.fullName,
          rewardName,
          status: 'entregado',
          unlockedAt: row.customer.lastPaymentAt || row.customer.createdAt,
          giftSlot: 0,
          marksRequired: 0,
          unlockedByName: 'Importado',
          branchId: row.customer.branchId,
          branchName: row.customer.branchName
        };
        batch.set(doc(db, LOYALTY_REWARDS, reward.id), cleanForFirestore(reward));
      }
    }
    await batch.commit();
    imported += chunk.length;
  }

  const kept = new Set(rows.map((row) => row.customer.barcodeId));
  const updates = existingCustomers.filter((customer) => {
    if (!kept.has(customer.barcodeId)) return false;
    const place = rows.find((row) => row.customer.barcodeId === customer.barcodeId)?.customer;
    return Boolean(place && (customer.branchId !== place.branchId || customer.branchName !== place.branchName || customer.createdByName !== place.createdByName));
  });
  for (let offset = 0; offset < updates.length; offset += 400) {
    const chunk = updates.slice(offset, offset + 400);
    const batch = writeBatch(db);
    for (const customer of chunk) {
      const place = rows.find((row) => row.customer.barcodeId === customer.barcodeId)?.customer;
      if (!place) continue;
      batch.set(
        doc(db, LOYALTY_CUSTOMERS, customer.barcodeId),
        cleanForFirestore({
          branchId: place.branchId,
          branchName: place.branchName,
          createdByName: place.createdByName,
          updatedAt: new Date().toISOString()
        }),
        { merge: true }
      );
    }
    await batch.commit();
    reassigned += chunk.length;
  }

  const drop = existingCustomers.filter((customer) => !kept.has(customer.barcodeId) && shouldDropImportedCustomer(customer));
  const dropIds = new Set(drop.map((customer) => customer.barcodeId));
  let removed = 0;
  if (dropIds.size > 0) {
    const rewardSnap = await getDocs(collection(db, LOYALTY_REWARDS));
    const rewardIds: string[] = [];
    rewardSnap.forEach((item) => {
      const reward = item.data() as LoyaltyReward;
      if (dropIds.has(reward.barcodeId) || dropIds.has(reward.customerId)) rewardIds.push(item.id);
    });
    const deletes: { kind: 'customer' | 'reward'; id: string }[] = [
      ...[...dropIds].map((id) => ({ kind: 'customer' as const, id })),
      ...rewardIds.map((id) => ({ kind: 'reward' as const, id }))
    ];
    for (let offset = 0; offset < deletes.length; offset += 400) {
      const chunk = deletes.slice(offset, offset + 400);
      const batch = writeBatch(db);
      for (const item of chunk) {
        batch.delete(doc(db, item.kind === 'customer' ? LOYALTY_CUSTOMERS : LOYALTY_REWARDS, item.id));
      }
      await batch.commit();
    }
    removed = dropIds.size;
  }

  const settingsRef = doc(db, LOYALTY_SETTINGS, 'default');
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(settingsRef);
    const settings = snap.exists() ? normalizeLoyaltySettings(snap.data() as LoyaltySettings) : defaultLoyaltySettings();
    const next = nextCardSequenceAfterImport(
      rows.map((row) => row.customer.barcodeId),
      settings.nextCardSequence
    );
    if (next !== settings.nextCardSequence || !snap.exists()) {
      tx.set(settingsRef, cleanForFirestore({ ...settings, nextCardSequence: next, updatedAt: new Date().toISOString() }), {
        merge: true
      });
    }
  });

  return { imported, skipped: rows.length - imported, removed, reassigned };
}

export async function saveLoyaltyRewardPhoto(rewardId: string, photoDataUrl: string): Promise<void> {
  const ref = doc(db, LOYALTY_REWARDS, rewardId);
  const snap = await getDoc(ref);
  if (!snap.exists()) throw new Error('No se encontró el premio.');
  const current = snap.data() as LoyaltyReward;
  await setDoc(
    ref,
    cleanForFirestore({
      ...current,
      id: rewardId,
      photoDataUrl,
      photoUploadedAt: new Date().toISOString(),
      status: 'entregado',
      deliveredAt: new Date().toISOString()
    }),
    { merge: true }
  );
}

function paymentsFrom(snapshot: { forEach: (fn: (item: { id: string; data: () => unknown }) => void) => void }): LoyaltyPayment[] {
  const rows: LoyaltyPayment[] = [];
  snapshot.forEach((item) => rows.push({ ...(item.data() as LoyaltyPayment), id: item.id }));
  return rows.sort((a, b) => (b.paymentDate || '').localeCompare(a.paymentDate || ''));
}

export async function fetchLoyaltyPayments(barcodeId: string): Promise<LoyaltyPayment[]> {
  return paymentsFrom(await getDocs(query(collection(db, LOYALTY_PAYMENTS), where('barcodeId', '==', barcodeId))));
}

export function subscribeLoyaltyPaymentsSince(
  sinceIso: string,
  onUpdate: (rows: LoyaltyPayment[]) => void,
  onError?: (err: unknown) => void
) {
  return onSnapshot(
    query(collection(db, LOYALTY_PAYMENTS), where('paymentDate', '>=', sinceIso)),
    (snapshot) => onUpdate(paymentsFrom(snapshot)),
    (err) => onError?.(err)
  );
}

export async function markLoyaltyRewardDelivered(rewardId: string): Promise<void> {
  await setDoc(doc(db, LOYALTY_REWARDS, rewardId), { status: 'entregado', deliveredAt: new Date().toISOString() }, { merge: true });
}

export async function deleteLoyaltyCustomer(customer: LoyaltyCustomer): Promise<void> {
  const [payments, rewards, messages] = await Promise.all([
    getDocs(query(collection(db, LOYALTY_PAYMENTS), where('barcodeId', '==', customer.barcodeId))),
    getDocs(query(collection(db, LOYALTY_REWARDS), where('barcodeId', '==', customer.barcodeId))),
    getDocs(query(collection(db, 'loyaltyMessages'), where('barcodeId', '==', customer.barcodeId))).catch(() => null)
  ]);
  const refs = [...payments.docs, ...rewards.docs, ...(messages?.docs || [])].map((item) => item.ref);
  refs.push(doc(db, LOYALTY_CUSTOMERS, customer.id || customer.barcodeId));
  for (let offset = 0; offset < refs.length; offset += 400) {
    const batch = writeBatch(db);
    for (const ref of refs.slice(offset, offset + 400)) batch.delete(ref);
    await batch.commit();
  }
}

/** Aparta el siguiente código libre para un alta sin tarjeta impresa. */
export async function generateLoyaltyBarcode(customers: LoyaltyCustomer[]): Promise<string> {
  const ref = doc(db, LOYALTY_SETTINGS, 'default');
  return runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    const settings = snap.exists() ? normalizeLoyaltySettings(snap.data() as LoyaltySettings) : defaultLoyaltySettings();
    const next = nextCardSequenceAfterImport(
      customers.map((row) => row.barcodeId),
      settings.nextCardSequence
    );
    tx.set(
      ref,
      snap.exists()
        ? { nextCardSequence: next + 1, updatedAt: new Date().toISOString() }
        : cleanForFirestore({ ...settings, nextCardSequence: next + 1, updatedAt: new Date().toISOString() }),
      { merge: true }
    );
    return formatLoyaltyBarcode(next);
  });
}
