import { collection, doc, getDocs, limit, onSnapshot, orderBy, query, where, runTransaction, setDoc, writeBatch } from 'firebase/firestore';
import {
  normalizeWhatsAppConfig,
  sonoraDay,
  whatsappPhone,
  type LoyaltyMessage,
  type Reminder,
  type WhatsAppConfig
} from '../../api/_whatsappCore';
import { auth, cleanForFirestore, db } from './firebase';
import type { LoyaltyCustomer } from './loyaltyRules';
import { LOYALTY_CUSTOMERS, LOYALTY_SETTINGS } from './loyaltyStore';

export * from '../../api/_whatsappCore';

export const LOYALTY_MESSAGES = 'loyaltyMessages';

export type WhatsAppServerStatus = { meta: boolean; database: boolean; webhook: boolean; schedule: boolean };

export async function whatsappApi<T>(payload?: Record<string, unknown>): Promise<T> {
  const user = auth.currentUser;
  if (!user) throw new Error('Inicia sesión para usar WhatsApp.');
  const token = await user.getIdToken();
  const res = await fetch('/api/whatsapp', {
    method: payload ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: payload ? JSON.stringify(payload) : undefined
  });
  let body: any;
  try {
    body = await res.json();
  } catch {
    throw new Error('El servicio de WhatsApp no está disponible.');
  }
  if (!res.ok) throw new Error(String(body?.error || 'No se pudo completar la acción.'));
  return body as T;
}

export function subscribeWhatsAppConfig(onUpdate: (config: WhatsAppConfig) => void, onError: (err: unknown) => void) {
  return onSnapshot(doc(db, LOYALTY_SETTINGS, 'whatsapp'), (snap) => onUpdate(normalizeWhatsAppConfig(snap.exists() ? snap.data() : null)), onError);
}

export async function saveWhatsAppConfig(config: WhatsAppConfig) {
  const { lastRun: _run, lastRunAt: _at, ...rest } = normalizeWhatsAppConfig(config);
  await setDoc(doc(db, LOYALTY_SETTINGS, 'whatsapp'), cleanForFirestore({ ...rest, updatedAt: new Date().toISOString() }), { merge: true });
}

export function subscribeLoyaltyMessages(onUpdate: (rows: LoyaltyMessage[]) => void, onError: (err: unknown) => void) {
  return onSnapshot(
    query(collection(db, LOYALTY_MESSAGES), orderBy('createdAt', 'desc'), limit(800)),
    (snap) => onUpdate(snap.docs.map((item) => ({ ...(item.data() as LoyaltyMessage), id: item.id }))),
    onError
  );
}

export async function fetchCustomerMessages(barcodeId: string): Promise<LoyaltyMessage[]> {
  const snap = await getDocs(query(collection(db, LOYALTY_MESSAGES), where('barcodeId', '==', barcodeId)));
  return snap.docs
    .map((item) => ({ ...(item.data() as LoyaltyMessage), id: item.id }))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function setWhatsAppConsent(customers: LoyaltyCustomer[], consent: boolean) {
  const now = new Date().toISOString();
  for (let offset = 0; offset < customers.length; offset += 400) {
    const batch = writeBatch(db);
    for (const customer of customers.slice(offset, offset + 400)) {
      const phone = whatsappPhone(customer);
      batch.set(
        doc(db, LOYALTY_CUSTOMERS, customer.id || customer.barcodeId),
        consent
          ? { whatsappConsent: true, whatsappConsentAt: now, whatsappOptOutAt: '', ...(phone ? { whatsapp: phone } : {}) }
          : { whatsappConsent: false, whatsappOptOutAt: now },
        { merge: true }
      );
    }
    await batch.commit();
  }
}

export async function logManualReminder(reminder: Reminder, sentBy: string) {
  const ref = doc(db, LOYALTY_MESSAGES, reminder.id);
  const now = new Date().toISOString();
  const message: LoyaltyMessage = {
    id: reminder.id,
    barcodeId: reminder.barcodeId,
    customerName: reminder.customerName,
    phone: reminder.phone,
    branchId: reminder.branchId,
    kind: reminder.kind,
    direction: 'out',
    day: sonoraDay(now),
    text: reminder.text,
    status: 'manual',
    sentBy,
    createdAt: now,
    updatedAt: now
  };
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    if (snap.exists() && (snap.data() as LoyaltyMessage).status !== 'failed') return;
    tx.set(ref, cleanForFirestore(message));
  });
}
