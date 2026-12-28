import { doc, onSnapshot, runTransaction, setDoc } from 'firebase/firestore';
import { cleanForFirestore, db } from './firebase';
import { newUniqueId } from './ids';
import {
  CARD_HISTORY_LIMIT,
  cardConflict,
  cardRange,
  nextCardNumber,
  normalizeCardPrintState,
  type CardBatch,
  type CardPrintState
} from './loyaltyCardPrint';
import { defaultLoyaltySettings, normalizeLoyaltySettings, type LoyaltySettings } from './loyaltyRules';
import { LOYALTY_SETTINGS } from './loyaltyStore';

const stateRef = () => doc(db, LOYALTY_SETTINGS, 'cardPrint');
const backgroundRef = () => doc(db, LOYALTY_SETTINGS, 'cardBackground');

export function subscribeCardPrintState(onUpdate: (state: CardPrintState) => void, onError: (err: unknown) => void) {
  return onSnapshot(stateRef(), (snap) => onUpdate(normalizeCardPrintState(snap.exists() ? snap.data() : null)), onError);
}

export function subscribeCardBackground(onUpdate: (dataUrl: string | null) => void, onError: (err: unknown) => void) {
  return onSnapshot(
    backgroundRef(),
    (snap) => {
      const value = snap.exists() ? String(snap.data().dataUrl || '') : '';
      onUpdate(value.startsWith('data:image/') ? value : null);
    },
    onError
  );
}

export async function saveCardPrintOptions(patch: Partial<Omit<CardPrintState, 'batches'>>) {
  await setDoc(stateRef(), cleanForFirestore({ ...patch, updatedAt: new Date().toISOString() }), { merge: true });
}

export async function saveCardBackground(dataUrl: string | null) {
  await setDoc(backgroundRef(), { dataUrl: dataUrl || '', updatedAt: new Date().toISOString() });
  await saveCardPrintOptions({ designId: dataUrl ? 'custom' : 'none' });
}

export async function reserveCardBatch(params: {
  quantity: number;
  startNumber: number | null;
  customers: { barcodeId: string; fullName: string }[];
  operatorName: string;
}) {
  const settingsRef = doc(db, LOYALTY_SETTINGS, 'default');
  const id = newUniqueId('LOTE');
  return runTransaction(db, async (tx) => {
    const settingsSnap = await tx.get(settingsRef);
    const stateSnap = await tx.get(stateRef());
    const settings = settingsSnap.exists()
      ? normalizeLoyaltySettings(settingsSnap.data() as LoyaltySettings)
      : defaultLoyaltySettings();
    const state = normalizeCardPrintState(stateSnap.exists() ? stateSnap.data() : null);
    const baseline = nextCardNumber(
      settings.nextCardSequence,
      params.customers.map((customer) => customer.barcodeId),
      state.batches
    );
    const range = cardRange(params.startNumber ?? baseline, params.quantity);
    const conflict = cardConflict(params.customers, range.fromNumber, range.toNumber);
    if (conflict) {
      throw new Error(`El código ${conflict.barcodeId} ya pertenece a ${conflict.fullName}. Elige otro número inicial.`);
    }
    const now = new Date().toISOString();
    const batch: CardBatch = {
      id,
      fromNumber: range.fromNumber,
      toNumber: range.toNumber,
      quantity: range.quantity,
      createdAt: now,
      createdByName: params.operatorName
    };
    tx.set(
      settingsRef,
      cleanForFirestore({
        ...settings,
        nextCardSequence: Math.max(settings.nextCardSequence, range.toNumber + 1),
        updatedAt: now
      }),
      { merge: true }
    );
    tx.set(stateRef(), cleanForFirestore({ batches: [batch, ...state.batches].slice(0, CARD_HISTORY_LIMIT), updatedAt: now }), {
      merge: true
    });
    return range;
  });
}
