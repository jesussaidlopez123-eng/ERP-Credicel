import { initializeApp, getApps, getApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import { getFunctions } from 'firebase/functions';
import {
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  deleteField,
  onSnapshot,
  writeBatch,
  query,
  where,
  orderBy,
  limit,
  runTransaction,
  type QuerySnapshot
} from 'firebase/firestore';
import { stripOperatorSecrets } from './operatorSecrets';
import firebaseConfigData from '../../firebase-applet-config.json';
import { Product, SaleTicket, Expense, Operator, RepairPriceItem, AppNotification, InventoryMovement, SesionCaja, CorteXRecord, CreditAccount, RepairRecord, PurchaseDraft } from '../types';
import { formatTicketFolio, money, newSessionId, newUniqueId } from './ids';
import { branchFolioCode, COMMERCIAL_BRANCHES, getBranchDisplayName, hasCashTill, isRetiredBranch, liveOperatorBranchIds, normalizeBranchId } from '../data/initialBranches';
import { summarizeTickets } from './saleClassification';
import { corteExpenseTotals, corteXExpenses } from './historicSale';
import { isNonInventorySaleItem, restoreBranchForSaleItem } from './inventoryRules';
import {
  addImeisToProduct,
  isEquipmentProduct,
  normalizeImei,
  phoneImeisOnTicket,
  saleItemPhoneImei,
  staleInventoryMapKeys
} from './imeiInventory';
import { addAccessoryStock } from './accessoryInventory';
import {
  applyInventoryWrite,
  sealProductWithIngresoMovements,
  snapshotInventory,
  type InventorySnapshot
} from './inventoryMerge';
import {
  applyRestoreActionsToProducts,
  type RestoreAction
} from './inventoryRestore';
import {
  AUTO_CORTE_NOTE,
  AUTO_CORTE_RETRY_NOTE,
  CashTillLockedError,
  autoCloseMayCreateSession,
  automaticCloseIso,
  canOpenNewCashSession,
  daysNeedingCatchUpClose,
  formatHermosilloDate,
  formatHermosilloTime,
  getHermosilloClock,
  hermosilloDateKey,
  corteHasMovements,
  isAfterCashClose,
  isAutomaticCloseNote,
  isHollowAutoCloseCorte,
  isHumanCorteForDay,
  isPrematureAutoCorte,
  sessionNeedsAutomaticCorte,
  shouldPersistCorteRecord
} from './shiftHours';
import { loadLastSessionId } from './localCloudCache';
import {
  mapBranchFundsSnapshot,
  parseCashFundAmount,
  persistLocalBranchFund,
  readLocalBranchFund
} from './cashFund';
import { registerOutboxExecutor } from './outbox';
import { mergeByIdKeep } from './listMerge';
import { HISTORY_PAGE, LIVE_LIMIT } from './queryLimits';
import { listenSnapshotWithRetry } from './firestoreListen';
import { chunkInclusiveRange } from './dateUtils';
import { cajaRangeQueryBounds, cashDayQueryBounds, docBelongsToOpenShift } from './shiftDocs';
import { CAJA_RANGE_CHUNK_DAYS } from './executiveHistory';

// Initialize Firebase App
const firebaseConfig = {
  projectId: firebaseConfigData.projectId,
  appId: firebaseConfigData.appId,
  apiKey: firebaseConfigData.apiKey,
  authDomain: firebaseConfigData.authDomain,
  storageBucket: firebaseConfigData.storageBucket,
  messagingSenderId: firebaseConfigData.messagingSenderId,
};

const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApp();
export const firebaseApp = app;
export const auth = getAuth(app);
export const cloudFunctions = getFunctions(app, 'us-central1');
export const firebaseAuthDomain = firebaseConfigData.authDomain;

function createFirestore() {
  const databaseId = firebaseConfigData.firestoreDatabaseId || '(default)';
  // En Node (scripts) no hay IndexedDB. En caja, el caché evita reler todo el catálogo al recargar.
  if (typeof window === 'undefined') {
    return getFirestore(app, databaseId);
  }
  try {
    return initializeFirestore(
      app,
      {
        localCache: persistentLocalCache({
          tabManager: persistentMultipleTabManager()
        })
      },
      databaseId
    );
  } catch {
    return getFirestore(app, databaseId);
  }
}

export const db = createFirestore();

// Root Collections Definitions
export const SESIONES_CAJA_COLLECTION = 'sesiones_caja';
export const VENTAS_COLLECTION = 'ventas';
export const GASTOS_COLLECTION = 'gastos';
export const PRODUCTS_COLLECTION = 'products';
export const SALES_COLLECTION = 'sales'; // Kept in sync for 100% backward-compatibility
export const EXPENSES_COLLECTION = 'expenses'; // Kept in sync for 100% backward-compatibility
export const CORTE_X_COLLECTION = 'corteXRecords';
export const BRANCH_FUNDS_COLLECTION = 'branchCashFunds';
export const BRANCH_OPEN_SESSIONS_COLLECTION = 'branchOpenSessions';
export const CREDIT_ACCOUNTS_COLLECTION = 'creditAccounts';
export const REPAIR_RECORDS_COLLECTION = 'repairRecords';
export const REPAIR_DELETIONS_COLLECTION = 'repairDeletions';
export const META_COLLECTION = 'meta';
export const FOLIO_COUNTERS_COLLECTION = 'folioCounters';
export const PURCHASE_DRAFTS_COLLECTION = 'purchaseDrafts';

// Helper to remove undefined properties for Firestore compatibility
export function cleanForFirestore<T>(data: T): Record<string, any> {
  const clean = (obj: any): any => {
    if (obj === null || obj === undefined) return null;
    if (Array.isArray(obj)) return obj.map(clean);
    if (typeof obj === 'object') {
      const res: Record<string, any> = {};
      for (const [key, value] of Object.entries(obj)) {
        if (value !== undefined) {
          res[key] = clean(value);
        }
      }
      return res;
    }
    return obj;
  };
  return clean(data);
}

// ----------------------------------------------------
// 0. SESIONES DE CAJA (ROOT COLLECTION: sesiones_caja)
// ----------------------------------------------------

async function readBranchFundAmount(branchId: string, fallback: number = 0): Promise<number> {
  const norm = normalizeBranchId(branchId);
  const ids = Array.from(new Set([norm, branchId].filter(Boolean)));
  for (const id of ids) {
    try {
      const fundSnap = await getDoc(doc(db, BRANCH_FUNDS_COLLECTION, id));
      if (fundSnap.exists()) {
        const amount = parseCashFundAmount(fundSnap.data()?.fundAmount);
        if (amount !== null) return amount;
      }
    } catch {
      // ignore
    }
  }
  const local = readLocalBranchFund(norm) ?? (branchId !== norm ? readLocalBranchFund(branchId) : null);
  if (local !== null) return local;
  return Math.max(0, fallback);
}

const inflightSessionByBranch = new Map<string, Promise<SesionCaja>>();

async function readOpenSessionFromPointer(
  branchId: string
): Promise<SesionCaja | null> {
  const stateRef = doc(db, BRANCH_OPEN_SESSIONS_COLLECTION, branchId);
  const stateSnap = await getDoc(stateRef);
  const pointedId = String(stateSnap.data()?.openSessionId || '');
  if (!pointedId) return null;
  const pointedSes = await getDoc(doc(db, SESIONES_CAJA_COLLECTION, pointedId));
  if (!pointedSes.exists()) return null;
  const data = pointedSes.data() as SesionCaja;
  if (data.estado !== 'ABIERTA') return null;
  return { ...data, id: pointedId };
}

async function findExistingOpenSession(branchId: string, fund: number): Promise<SesionCaja | null> {
  const pointed = await readOpenSessionFromPointer(branchId);
  if (pointed) return pointed;

  const qOpen = query(
    collection(db, SESIONES_CAJA_COLLECTION),
    where('sucursal_id', '==', branchId),
    where('estado', '==', 'ABIERTA')
  );
  const snap = await getDocs(qOpen);
  if (snap.empty) return null;

  const sessions = snap.docs
    .map((d) => ({ ...(d.data() as SesionCaja), id: d.id }))
    .sort((a, b) => (a.fecha_apertura || '').localeCompare(b.fecha_apertura || ''));
  const chosen = sessions[0];
  await setDoc(
    doc(db, BRANCH_OPEN_SESSIONS_COLLECTION, branchId),
    { branchId, openSessionId: chosen.id, fundAmount: fund, updatedAt: new Date().toISOString() },
    { merge: true }
  );
  return chosen;
}

/**
 * Una sola sesión ABIERTA por sucursal de venta.
 * Recargar o entrar en otra computadora se engancha al mismo turno; no crea otro.
 */
export async function getActiveCashSession(
  branchId: string,
  branchName: string = '',
  operatorName: string = 'Cajero',
  initialFund: number = 0,
  operatorUid: string = ''
): Promise<SesionCaja> {
  const normBId = normalizeBranchId(branchId);
  if (!hasCashTill(normBId)) {
    throw new Error('Esta sucursal no abre caja.');
  }

  const pending = inflightSessionByBranch.get(normBId);
  if (pending) return pending;

  const work = resolveActiveCashSession(normBId, branchName, operatorName, initialFund, operatorUid)
    .finally(() => {
      if (inflightSessionByBranch.get(normBId) === work) {
        inflightSessionByBranch.delete(normBId);
      }
    });
  inflightSessionByBranch.set(normBId, work);
  return work;
}

async function resolveActiveCashSession(
  normBId: string,
  branchName: string,
  operatorName: string,
  initialFund: number,
  operatorUid: string
): Promise<SesionCaja> {
  const displayName = branchName || getBranchDisplayName(normBId);
  const stateRef = doc(db, BRANCH_OPEN_SESSIONS_COLLECTION, normBId);
  const fund = await readBranchFundAmount(normBId, initialFund);
  const lastError: unknown[] = [];

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const existing = await findExistingOpenSession(normBId, fund);
      if (existing) return stampOpenSessionCashier(existing, operatorUid, operatorName);

      if (!canOpenNewCashSession()) {
        throw new CashTillLockedError();
      }

      return stampOpenSessionCashier(
        await runTransaction(db, async (tx) => {
        const again = await tx.get(stateRef);
        const pid = String(again.data()?.openSessionId || '');
        if (pid) {
          const ses = await tx.get(doc(db, SESIONES_CAJA_COLLECTION, pid));
          if (ses.exists() && (ses.data() as SesionCaja).estado === 'ABIERTA') {
            return { ...(ses.data() as SesionCaja), id: pid };
          }
        }

        const openedAt = new Date();
        const newSesionId = newSessionId(normBId, openedAt);
        const opener = {
          uid: operatorUid || `usr-${Date.now().toString(36)}`,
          nombre: operatorName
        };
        const newSession: SesionCaja = {
          id: newSesionId,
          sucursal_id: normBId,
          sucursal_nombre: displayName,
          operador_apertura: opener,
          operador_actual: opener,
          estado: 'ABIERTA',
          fecha_apertura: openedAt.toISOString(),
          monto_inicial_efectivo: money(fund)
        };

        tx.set(doc(db, SESIONES_CAJA_COLLECTION, newSesionId), cleanForFirestore(newSession));
        tx.set(
          stateRef,
          {
            branchId: normBId,
            openSessionId: newSesionId,
            fundAmount: money(fund),
            updatedAt: openedAt.toISOString()
          },
          { merge: true }
        );
        return newSession;
      }),
        operatorUid,
        operatorName
      );
    } catch (err) {
      if (err instanceof CashTillLockedError || (err as { name?: string })?.name === 'CashTillLockedError') {
        throw err;
      }
      lastError.push(err);
      console.error('[Firestore] Error getting active cash session:', err);
      await new Promise((r) => setTimeout(r, 250 * (attempt + 1)));
    }
  }

  throw lastError[lastError.length - 1] || new Error('No se pudo abrir o recuperar la sesión de caja');
}

function sessionFromSnap(
  snap: { exists(): boolean; id: string; data(): unknown }
): SesionCaja | null {
  if (!snap.exists()) return null;
  const data = snap.data() as SesionCaja;
  if (data.estado !== 'ABIERTA') return null;
  return { ...data, id: snap.id };
}

/**
 * Escucha el turno abierto de la sucursal. Si otro equipo hace corte, este se entera al momento.
 */
export function subscribeToOpenCashSession(
  branchId: string,
  onSession: (session: SesionCaja | null) => void,
  onError?: (err: unknown) => void
): () => void {
  const normBId = normalizeBranchId(branchId);
  if (!hasCashTill(normBId)) {
    onSession(null);
    return () => {};
  }

  const stateRef = doc(db, BRANCH_OPEN_SESSIONS_COLLECTION, normBId);
  let unsubSession: (() => void) | null = null;

  const attachSession = (sessionId: string | null) => {
    if (unsubSession) {
      unsubSession();
      unsubSession = null;
    }
    if (!sessionId) {
      onSession(null);
      return;
    }
    unsubSession = onSnapshot(
      doc(db, SESIONES_CAJA_COLLECTION, sessionId),
      (sesSnap) => {
        onSession(sessionFromSnap(sesSnap));
      },
      (err) => {
        console.error('[Firestore] subscribeToOpenCashSession session:', err);
        if (onError) onError(err);
      }
    );
  };

  const unsubPointer = onSnapshot(
    stateRef,
    (stateSnap) => {
      const pointedId = String(stateSnap.data()?.openSessionId || '');
      attachSession(pointedId || null);
    },
    (err) => {
      console.error('[Firestore] subscribeToOpenCashSession pointer:', err);
      if (onError) onError(err);
    }
  );

  return () => {
    unsubPointer();
    if (unsubSession) unsubSession();
  };
}

export function cashierNameFromSession(session: SesionCaja | null | undefined): string {
  return String(session?.operador_actual?.nombre || session?.operador_apertura?.nombre || '').trim();
}

/** Si entra otro cajero al turno ya abierto, Cortes debe mostrar a esa persona, no a quien abrió la caja. */
async function stampOpenSessionCashier(
  session: SesionCaja,
  operatorUid: string,
  operatorName: string
): Promise<SesionCaja> {
  const nombre = String(operatorName || '').trim();
  const uid = String(operatorUid || '').trim();
  if (!session?.id || !nombre || nombre === 'Cajero') return session;

  const currentName = cashierNameFromSession(session);
  const currentUid = String(session.operador_actual?.uid || session.operador_apertura?.uid || '').trim();
  if (currentName === nombre && (!uid || currentUid === uid)) return session;

  const operador_actual = { uid: uid || currentUid, nombre };
  try {
    await updateDoc(doc(db, SESIONES_CAJA_COLLECTION, session.id), { operador_actual });
  } catch (err) {
    console.warn('[Firestore] No se pudo actualizar el cajero del turno:', err);
  }
  return { ...session, operador_actual };
}

/** Escucha las tres cajas abiertas para el módulo de Cortes (quién está en cada sucursal). */
export function subscribeToAllOpenCashSessions(
  onUpdate: (sessions: Record<string, SesionCaja | null>) => void,
  onError?: (err: unknown) => void
): () => void {
  const state: Record<string, SesionCaja | null> = {};
  const unsubs = COMMERCIAL_BRANCHES.map((branch) =>
    subscribeToOpenCashSession(
      branch.id,
      (session) => {
        state[normalizeBranchId(branch.id)] = session;
        onUpdate({ ...state });
      },
      onError
    )
  );
  return () => {
    unsubs.forEach((stop) => stop());
  };
}

function mergeById<T extends { id: string }>(primary: T[], extra: T[]): T[] {
  return mergeByIdKeep(extra, primary);
}

function mapSnapDocs<T extends { id: string }>(snapshot: QuerySnapshot): T[] {
  return snapshot.docs.map((d) => ({ ...(d.data() as T), id: d.id }));
}

/** Alcance de lectura: admin sin filtro; cajero/encargado solo sus sucursales. */
export type FirestoreReadScope = {
  unrestricted?: boolean;
  branchIds?: string[];
  branchField?: 'branchId' | 'sucursal_id';
};

function scopedBranchIds(scope?: FirestoreReadScope): string[] {
  if (!scope || scope.unrestricted) return [];
  return [...new Set((scope.branchIds || []).map((id) => normalizeBranchId(id)).filter(Boolean))].slice(
    0,
    10
  );
}

/**
 * Escucha en vivo con orderBy + limit. Si falta índice, baja a limit suelto.
 * El cleanup cierra la escucha activa aunque haya habido reintento.
 */
function subscribeLimitedCollection<T extends { id: string }>(
  collectionName: string,
  orderField: string,
  pageSize: number,
  onUpdate: (rows: T[]) => void,
  onError?: (err: unknown) => void,
  scope?: FirestoreReadScope
): () => void {
  const colRef = collection(db, collectionName);
  let unsub: (() => void) | null = null;
  let stopped = false;
  let mode: 'ordered' | 'limited' = 'ordered';
  const branches = scopedBranchIds(scope);
  const branchField = scope?.branchField || 'branchId';
  const mustScope = Boolean(scope) && !scope?.unrestricted;

  const attach = () => {
    if (stopped) return;
    if (mustScope && branches.length === 0) {
      onUpdate([]);
      return;
    }
    const base =
      branches.length > 0
        ? mode === 'ordered'
          ? query(colRef, where(branchField, 'in', branches), orderBy(orderField, 'desc'), limit(pageSize))
          : query(colRef, where(branchField, 'in', branches), limit(pageSize))
        : mode === 'ordered'
          ? query(colRef, orderBy(orderField, 'desc'), limit(pageSize))
          : query(colRef, limit(pageSize));
    unsub = onSnapshot(
      base,
      (snapshot) => {
        onUpdate(mapSnapDocs<T>(snapshot));
      },
      (err) => {
        console.warn(`[Firestore] ${collectionName} limitada (${mode}/${orderField}):`, err);
        if (stopped) return;
        if (mode === 'ordered') {
          mode = 'limited';
          unsub?.();
          unsub = null;
          attach();
          return;
        }
        if (onError) onError(err);
      }
    );
  };

  attach();

  return () => {
    stopped = true;
    unsub?.();
    unsub = null;
  };
}

export async function fetchOlderDocuments<T extends { id: string }>(
  collectionName: string,
  orderField: string,
  beforeValue: string,
  pageSize: number = HISTORY_PAGE
): Promise<T[]> {
  if (!beforeValue) return [];
  try {
    const qRef = query(
      collection(db, collectionName),
      where(orderField, '<', beforeValue),
      orderBy(orderField, 'desc'),
      limit(pageSize)
    );
    const snap = await getDocs(qRef);
    return mapSnapDocs<T>(snap);
  } catch (err) {
    console.warn(`[Firestore] fetchOlder ${collectionName} failed:`, err);
    return [];
  }
}

async function queryDocsBySession<T extends { id: string }>(
  collectionName: string,
  sessionId: string
): Promise<T[]> {
  try {
    const qSession = query(
      collection(db, collectionName),
      where('sesion_caja_id', '==', sessionId)
    );
    const snap = await getDocs(qSession);
    return snap.docs.map((d) => ({ ...(d.data() as T), id: d.id }));
  } catch (err) {
    console.warn(`[Firestore] query ${collectionName} by session failed:`, err);
    return [];
  }
}

async function queryDocsByField<T extends { id: string }>(
  collectionName: string,
  field: string,
  value: string
): Promise<T[]> {
  if (!value) return [];
  try {
    const qField = query(collection(db, collectionName), where(field, '==', value));
    const snap = await getDocs(qField);
    return snap.docs.map((d) => ({ ...(d.data() as T), id: d.id }));
  } catch (err) {
    console.warn(`[Firestore] query ${collectionName}.${field} failed:`, err);
    return [];
  }
}

async function queryDocsByTimestampRange<T extends { id: string }>(
  collectionName: string,
  start: string,
  end: string
): Promise<T[]> {
  try {
    return await queryDocsByTimestampRangeOrThrow<T>(collectionName, start, end);
  } catch (err) {
    console.warn(`[Firestore] query ${collectionName} por día falló:`, err);
    return [];
  }
}

async function queryDocsByTimestampRangeOrThrow<T extends { id: string }>(
  collectionName: string,
  start: string,
  end: string
): Promise<T[]> {
  const qRange = query(
    collection(db, collectionName),
    where('timestamp', '>=', start),
    where('timestamp', '<', end)
  );
  const snap = await getDocs(qRange);
  return snap.docs.map((d) => ({ ...(d.data() as T), id: d.id }));
}

/** Si la colección principal ya trae filas, no gasta otra lectura en la copia de compatibilidad. */
async function queryPrimaryThenSecondary<T extends { id: string }>(
  primaryName: string,
  secondaryName: string,
  start: string,
  end: string
): Promise<T[]> {
  try {
    const primary = await queryDocsByTimestampRangeOrThrow<T>(primaryName, start, end);
    if (primary.length > 0) return primary;
  } catch (err) {
    console.warn(`[Firestore] rango ${primaryName}:`, err);
  }
  return queryDocsByTimestampRangeOrThrow<T>(secondaryName, start, end);
}

/**
 * Tickets, gastos y cortes de un rango de caja. Dirección lo usa para
 * la semana/mes que se está viendo; no sustituye la escucha en vivo.
 */
export async function fetchCajaDocsInDateRange(
  fromDateKey: string,
  toDateKey: string
): Promise<{ tickets: SaleTicket[]; expenses: Expense[]; cortes: CorteXRecord[] }> {
  const chunks = chunkInclusiveRange(fromDateKey, toDateKey, CAJA_RANGE_CHUNK_DAYS);
  let tickets: SaleTicket[] = [];
  let expenses: Expense[] = [];
  let cortes: CorteXRecord[] = [];
  let anyOk = false;
  let lastError: unknown = null;

  for (const chunk of chunks) {
    const bounds = cajaRangeQueryBounds(chunk.from, chunk.to);
    const settled = await Promise.allSettled([
      queryPrimaryThenSecondary<SaleTicket>(VENTAS_COLLECTION, SALES_COLLECTION, bounds.start, bounds.end),
      queryPrimaryThenSecondary<Expense>(GASTOS_COLLECTION, EXPENSES_COLLECTION, bounds.start, bounds.end),
      queryDocsByTimestampRangeOrThrow<CorteXRecord>(CORTE_X_COLLECTION, bounds.start, bounds.end)
    ]);

    for (const result of settled) {
      if (result.status === 'fulfilled') anyOk = true;
      else {
        lastError = result.reason;
        console.warn('[Firestore] rango de caja parcial:', result.reason);
      }
    }

    if (settled[0].status === 'fulfilled') tickets = mergeByIdKeep(tickets, settled[0].value);
    if (settled[1].status === 'fulfilled') expenses = mergeByIdKeep(expenses, settled[1].value);
    if (settled[2].status === 'fulfilled') cortes = mergeByIdKeep(cortes, settled[2].value);
  }

  if (!anyOk && lastError) throw lastError;
  return { tickets, expenses, cortes };
}

export async function fetchCorteXRecord(corteId: string): Promise<CorteXRecord | null> {
  const id = String(corteId || '').trim();
  if (!id) return null;
  try {
    const snap = await getDoc(doc(db, CORTE_X_COLLECTION, id));
    if (snap.exists()) return { ...(snap.data() as CorteXRecord), id: snap.id };
  } catch (err) {
    console.warn('[Firestore] No se pudo leer el corte histórico:', id, err);
  }
  return null;
}

export async function fetchSaleTicketsByIds(ids: string[]): Promise<SaleTicket[]> {
  const unique = Array.from(new Set((ids || []).map((id) => String(id || '').trim()).filter(Boolean)));
  const rows: SaleTicket[] = [];
  const CHUNK = 16;
  for (let i = 0; i < unique.length; i += CHUNK) {
    const slice = unique.slice(i, i + CHUNK);
    const found = await Promise.all(
      slice.map(async (ticketId) => {
        try {
          const ventasSnap = await getDoc(doc(db, VENTAS_COLLECTION, ticketId));
          if (ventasSnap.exists()) return { ...(ventasSnap.data() as SaleTicket), id: ventasSnap.id };
          const salesSnap = await getDoc(doc(db, SALES_COLLECTION, ticketId));
          if (salesSnap.exists()) return { ...(salesSnap.data() as SaleTicket), id: salesSnap.id };
        } catch (err) {
          console.warn('[Firestore] Ticket ausente al hidratar corte:', ticketId, err);
        }
        return null;
      })
    );
    for (const row of found) if (row) rows.push(row);
  }
  return rows;
}

/** Foto completa del corte + ventas de ese día de caja, para rellenar un arqueo aligerado. */
export async function loadHistoricCorteDetail(corte: CorteXRecord): Promise<{
  corte: CorteXRecord;
  dayTickets: SaleTicket[];
  dayExpenses: Expense[];
}> {
  const dateKey =
    hermosilloDateKey(corte.timestamp) ||
    hermosilloDateKey(corte.dateStr) ||
    String(corte.dateStr || '').slice(0, 10);
  const [cloud, day, stampedVentas, stampedSales] = await Promise.all([
    fetchCorteXRecord(corte.id),
    dateKey
      ? fetchCajaDocsInDateRange(dateKey, dateKey)
      : Promise.resolve({ tickets: [] as SaleTicket[], expenses: [] as Expense[], cortes: [] as CorteXRecord[] }),
    queryDocsByField<SaleTicket>(VENTAS_COLLECTION, 'corteXId', corte.id),
    queryDocsByField<SaleTicket>(SALES_COLLECTION, 'corteXId', corte.id)
  ]);
  const resolved = cloud || corte;
  let dayTickets = mergeByIdKeep(day.tickets, mergeByIdKeep(stampedVentas, stampedSales));
  const have = new Set(dayTickets.map((row) => row.id));
  const snapshotIds = new Set((resolved.ticketsSnapshot || []).map((row) => row.id));
  const missing = (resolved.ticketIds || []).filter((id) => id && !have.has(id) && !snapshotIds.has(id));
  if (missing.length) {
    dayTickets = mergeByIdKeep(dayTickets, await fetchSaleTicketsByIds(missing));
  }
  return { corte: resolved, dayTickets, dayExpenses: day.expenses };
}

async function readOpenSessionId(branchId: string): Promise<string> {
  try {
    const snap = await getDoc(doc(db, BRANCH_OPEN_SESSIONS_COLLECTION, normalizeBranchId(branchId)));
    return String(snap.data()?.openSessionId || '').trim();
  } catch {
    return '';
  }
}

/**
 * Tickets y gastos reales de este turno (todos los equipos), no solo lo que ve una pantalla.
 */
export async function loadUnclosedDocsForSession(
  sessionId: string,
  branchId: string,
  localTickets: SaleTicket[] = [],
  localExpenses: Expense[] = []
): Promise<{ tickets: SaleTicket[]; expenses: Expense[] }> {
  const normBId = normalizeBranchId(branchId);
  let dateKey = getHermosilloClock().dateKey;
  try {
    const ses = await getDoc(doc(db, SESIONES_CAJA_COLLECTION, sessionId));
    const opened = hermosilloDateKey((ses.data() as SesionCaja | undefined)?.fecha_apertura);
    if (opened) dateKey = opened;
  } catch {
    // se usa el día de caja actual
  }
  const bounds = cashDayQueryBounds(dateKey);
  const sessionFilter = { id: sessionId, branchId: normBId, dateKey };

  const [salesA, salesB, expA, expB, dayVentas, daySales, dayGastos, dayExpenses] = await Promise.all([
    queryDocsBySession<SaleTicket>(SALES_COLLECTION, sessionId),
    queryDocsBySession<SaleTicket>(VENTAS_COLLECTION, sessionId),
    queryDocsBySession<Expense>(EXPENSES_COLLECTION, sessionId),
    queryDocsBySession<Expense>(GASTOS_COLLECTION, sessionId),
    queryDocsByTimestampRange<SaleTicket>(VENTAS_COLLECTION, bounds.start, bounds.end),
    queryDocsByTimestampRange<SaleTicket>(SALES_COLLECTION, bounds.start, bounds.end),
    queryDocsByTimestampRange<Expense>(GASTOS_COLLECTION, bounds.start, bounds.end),
    queryDocsByTimestampRange<Expense>(EXPENSES_COLLECTION, bounds.start, bounds.end)
  ]);

  const tickets = mergeById(
    mergeById(mergeById(mergeById(salesA, salesB), dayVentas), daySales),
    localTickets
  ).filter((t) => docBelongsToOpenShift(t, sessionFilter));

  const expenses = mergeById(
    mergeById(mergeById(mergeById(expA, expB), dayGastos), dayExpenses),
    localExpenses
  ).filter((e) => docBelongsToOpenShift(e, sessionFilter));

  return { tickets, expenses };
}

export async function saleTicketExistsInFirestore(ticketId: string): Promise<boolean> {
  if (!ticketId) return false;
  const salesSnap = await getDoc(doc(db, SALES_COLLECTION, ticketId));
  if (salesSnap.exists()) return true;
  const ventasSnap = await getDoc(doc(db, VENTAS_COLLECTION, ticketId));
  return ventasSnap.exists();
}

/**
 * Escucha en tiempo real todas las sesiones de caja registradas
 */
export function subscribeToSesionesCaja(
  onSesionesUpdate: (sesiones: SesionCaja[]) => void,
  onError?: (err: any) => void
) {
  const col = collection(db, SESIONES_CAJA_COLLECTION);
  return onSnapshot(
    col,
    (snapshot) => {
      const loaded: SesionCaja[] = [];
      snapshot.forEach((d) => {
        loaded.push({ ...(d.data() as SesionCaja), id: d.id });
      });
      loaded.sort((a, b) => (b.fecha_apertura || '').localeCompare(a.fecha_apertura || ''));
      onSesionesUpdate(loaded);
    },
    (err) => {
      console.error('[Firestore] subscribeToSesionesCaja error:', err);
      if (onError) onError(err);
    }
  );
}

/**
 * Cierra la sesión de caja: conserva apertura, compara efectivo contado vs esperado
 * y marca solo los tickets/gastos de ESA sesión.
 */
export async function executeCorteSesionCajaTransaction(params: {
  sesionId: string;
  sucursalId: string;
  sucursalNombre: string;
  operadorCierre: { uid: string; nombre: string };
  efectivoContado: number;
  fondoDejado: number;
  persistOperatorFund?: boolean;
  notas?: string;
  ticketsSnapshot?: SaleTicket[];
  expensesSnapshot?: Expense[];
  fechaCierreIso?: string;
}): Promise<{ success: boolean; sesion: SesionCaja; corteRecord: CorteXRecord }> {
  const {
    sesionId,
    sucursalId,
    sucursalNombre,
    operadorCierre,
    efectivoContado,
    fondoDejado,
    persistOperatorFund = true,
    notas = '',
    ticketsSnapshot = [],
    expensesSnapshot = [],
    fechaCierreIso
  } = params;

  const normBId = normalizeBranchId(sucursalId);
  const sessionRef = doc(db, SESIONES_CAJA_COLLECTION, sesionId);
  const existingSnap = await getDoc(sessionRef);
  if (existingSnap.exists()) {
    const already = { ...(existingSnap.data() as SesionCaja), id: existingSnap.id };
    if (already.estado === 'CERRADA') {
      const corteSnap = await getDoc(doc(db, CORTE_X_COLLECTION, sesionId));
      const existingCorte = corteSnap.exists()
        ? ({ ...(corteSnap.data() as CorteXRecord), id: corteSnap.id } as CorteXRecord)
        : null;
      if (existingCorte && !existingCorte.reverted && !isHollowAutoCloseCorte(existingCorte)) {
        return { success: true, sesion: already, corteRecord: existingCorte };
      }
      // Sesión cerrada sin documento de corte (o cierre 23:00 vacío): hay que escribirlo.
    }
  }

  let ticketsForCorte = ticketsSnapshot;
  let expensesForCorte = expensesSnapshot;
  try {
    const cloudDocs = await loadUnclosedDocsForSession(
      sesionId,
      normBId,
      ticketsSnapshot,
      expensesSnapshot
    );
    ticketsForCorte = cloudDocs.tickets;
    expensesForCorte = cloudDocs.expenses;
  } catch (err) {
    console.warn('[Firestore] No se pudieron leer tickets de la nube al cerrar; se usa el corte de esta pantalla.', err);
  }

  const fechaCierre = fechaCierreIso || new Date().toISOString();
  const dateStr = formatHermosilloDate(fechaCierre);
  const timeStr = formatHermosilloTime(fechaCierre);

  const totals = summarizeTickets(ticketsForCorte);
  const cashSales = totals.cashSales;
  const cardSales = totals.cardSales;
  const transferSales = totals.transferSales;
  const totalSales = totals.totalSales;
  const breakdown = totals.breakdown;
  const corteExpenses = corteXExpenses(expensesForCorte);
  const expTotals = corteExpenseTotals(corteExpenses);
  const totalExpenses = expTotals.listed;

  const existing: SesionCaja | null = existingSnap.exists()
    ? { ...(existingSnap.data() as SesionCaja), id: existingSnap.id }
    : null;

  const initialFund = money(
    existing && Number.isFinite(Number(existing.monto_inicial_efectivo))
      ? Number(existing.monto_inicial_efectivo)
      : 0
  );
  const counted = money(efectivoContado);
  const leftFund = money(Math.max(0, fondoDejado));
  const expectedCashInDrawer = money(initialFund + cashSales - expTotals.cashOut);
  const difference = money(counted - expectedCashInDrawer);
  const cashWithdrawn = money(Math.max(0, counted - leftFund));

  const sesionCerrada: SesionCaja = {
    id: sesionId,
    sucursal_id: normBId,
    sucursal_nombre: existing?.sucursal_nombre || sucursalNombre || getBranchDisplayName(normBId),
    operador_apertura: existing?.operador_apertura || { uid: operadorCierre.uid, nombre: operadorCierre.nombre },
    operador_cierre: operadorCierre,
    estado: 'CERRADA',
    fecha_apertura: existing?.fecha_apertura || fechaCierre,
    fecha_cierre: fechaCierre,
    monto_inicial_efectivo: initialFund,
    totales_calculados: {
      ventas_total: totalSales,
      ventas_efectivo: cashSales,
      ventas_tarjeta: cardSales,
      ventas_transferencia: transferSales,
      gastos_efectivo: totalExpenses,
      efectivo_esperado_cajon: expectedCashInDrawer,
      conteo_transacciones: {
        tickets_venta: ticketsForCorte.length,
        gastos: expensesForCorte.length
      },
      desglose_categorias: {
        accesorios: breakdown.accesoriosTotal,
        abonos: breakdown.abonosTotal,
        enganches: breakdown.enganchesTotal,
        reparaciones: breakdown.reparacionesTotal,
        recargas: breakdown.recargasTotal
      }
    },
    arqueo_cierre: {
      efectivo_contado_declarado: counted,
      diferencia_sobrante_faltante: difference,
      fondo_dejado_siguiente_turno: leftFund,
      efectivo_retirado_entregar: cashWithdrawn,
      notas_observaciones: notas
    },
    auditoria: {
      version: notas.includes('23:00') ? 'v3.1-cierre-23' : 'v3.0-session-lock'
    }
  };

  const corteRecord: CorteXRecord = {
    id: sesionId,
    timestamp: fechaCierre,
    dateStr,
    timeStr,
    branchId: normBId,
    sucursal_id: normBId,
    sesion_caja_id: sesionId,
    branchName: sesionCerrada.sucursal_nombre,
    operatorName: operadorCierre.nombre,
    initialCashFund: initialFund,
    cashFundLeftForNextShift: leftFund,
    cashWithdrawn,
    closingNotes: notas,
    cashSales,
    cardSales,
    transferSales,
    totalSales,
    totalExpenses,
    netIncome: money(totalSales - totalExpenses),
    expectedCashInDrawer,
    countedCash: counted,
    cashDifference: difference,
    ticketIds: ticketsForCorte.map((t) => t.id),
    expenseIds: corteExpenses.map((e) => e.id),
    ticketsSnapshot: ticketsForCorte,
    expensesSnapshot: corteExpenses,
    breakdown
  };

  const closeStamp = {
    sesion_caja_id: sesionId,
    corteXId: sesionId,
    corteXClosedAt: fechaCierre,
    sucursal_id: normBId
  };

  const skipHollowCorteDoc = !shouldPersistCorteRecord(corteRecord);

  const operations: { ref: any; data: any; isMerge?: boolean }[] = [
    { ref: doc(db, SESIONES_CAJA_COLLECTION, sesionId), data: cleanForFirestore(sesionCerrada), isMerge: true },
    ...(skipHollowCorteDoc
      ? []
      : [{ ref: doc(db, CORTE_X_COLLECTION, sesionId), data: cleanForFirestore(corteRecord), isMerge: false }]),
    {
      ref: doc(db, BRANCH_OPEN_SESSIONS_COLLECTION, normBId),
      data: persistOperatorFund
        ? { branchId: normBId, openSessionId: null, fundAmount: leftFund, updatedAt: fechaCierre }
        : { branchId: normBId, openSessionId: null, updatedAt: fechaCierre },
      isMerge: true
    }
  ];
  if (persistOperatorFund) {
    operations.push({
      ref: doc(db, BRANCH_FUNDS_COLLECTION, normBId),
      data: {
        branchId: normBId,
        fundAmount: leftFund,
        source: 'operator',
        updatedAt: fechaCierre
      },
      isMerge: true
    });
  }

  ticketsForCorte.forEach((t) => {
    operations.push({ ref: doc(db, SALES_COLLECTION, t.id), data: closeStamp, isMerge: true });
    operations.push({ ref: doc(db, VENTAS_COLLECTION, t.id), data: closeStamp, isMerge: true });
  });
  corteExpenses.forEach((e) => {
    operations.push({ ref: doc(db, EXPENSES_COLLECTION, e.id), data: closeStamp, isMerge: true });
    operations.push({ ref: doc(db, GASTOS_COLLECTION, e.id), data: closeStamp, isMerge: true });
  });

  const CHUNK_SIZE = 400;
  for (let i = 0; i < operations.length; i += CHUNK_SIZE) {
    const chunk = operations.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(db);
    chunk.forEach((op) => {
      if (op.isMerge) batch.set(op.ref, op.data, { merge: true });
      else batch.set(op.ref, op.data);
    });
    await batch.commit();
  }

  if (skipHollowCorteDoc) {
    try {
      await deleteDoc(doc(db, CORTE_X_COLLECTION, sesionId));
    } catch (err) {
      console.warn('[Firestore] No se pudo quitar el corte 23:00 vacío:', sesionId, err);
    }
  }

  if (persistOperatorFund) {
    persistLocalBranchFund(normBId, leftFund);
  }

  console.log(`[Firestore] Corte de caja cerrado: ${sesionId} (contado ${counted} vs esperado ${expectedCashInDrawer})`);
  return { success: true, sesion: sesionCerrada, corteRecord };
}

const UNSTAMP_FIELDS = {
  corteXId: deleteField(),
  corteXClosedAt: deleteField()
};

async function loadDocsTiedToSession(
  sessionId: string
): Promise<{ tickets: SaleTicket[]; expenses: Expense[] }> {
  const [salesA, salesB, ventasCorte, salesCorte, expA, expB, gastosCorte, expensesCorte] =
    await Promise.all([
      queryDocsBySession<SaleTicket>(SALES_COLLECTION, sessionId),
      queryDocsBySession<SaleTicket>(VENTAS_COLLECTION, sessionId),
      queryDocsByField<SaleTicket>(VENTAS_COLLECTION, 'corteXId', sessionId),
      queryDocsByField<SaleTicket>(SALES_COLLECTION, 'corteXId', sessionId),
      queryDocsBySession<Expense>(EXPENSES_COLLECTION, sessionId),
      queryDocsBySession<Expense>(GASTOS_COLLECTION, sessionId),
      queryDocsByField<Expense>(GASTOS_COLLECTION, 'corteXId', sessionId),
      queryDocsByField<Expense>(EXPENSES_COLLECTION, 'corteXId', sessionId)
    ]);
  return {
    tickets: mergeById(mergeById(mergeById(salesA, salesB), ventasCorte), salesCorte),
    expenses: mergeById(mergeById(mergeById(expA, expB), gastosCorte), expensesCorte)
  };
}

async function unstampAndRetargetDocs(
  sessionId: string,
  liveSessionId?: string
): Promise<void> {
  const { tickets, expenses } = await loadDocsTiedToSession(sessionId);
  const stamp = liveSessionId
    ? { ...UNSTAMP_FIELDS, sesion_caja_id: liveSessionId }
    : UNSTAMP_FIELDS;
  const operations: { ref: ReturnType<typeof doc>; data: Record<string, unknown> }[] = [];
  tickets.forEach((t) => {
    operations.push({ ref: doc(db, SALES_COLLECTION, t.id), data: stamp });
    operations.push({ ref: doc(db, VENTAS_COLLECTION, t.id), data: stamp });
  });
  expenses.forEach((e) => {
    operations.push({ ref: doc(db, EXPENSES_COLLECTION, e.id), data: stamp });
    operations.push({ ref: doc(db, GASTOS_COLLECTION, e.id), data: stamp });
  });
  const CHUNK_SIZE = 400;
  for (let i = 0; i < operations.length; i += CHUNK_SIZE) {
    const chunk = operations.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(db);
    chunk.forEach((op) => batch.set(op.ref, op.data, { merge: true }));
    await batch.commit();
  }
}

async function restoreOpenSessionPointer(session: SesionCaja): Promise<void> {
  const fund = money(Number(session.monto_inicial_efectivo || 0));
  await setDoc(
    doc(db, BRANCH_OPEN_SESSIONS_COLLECTION, session.sucursal_id),
    {
      branchId: session.sucursal_id,
      openSessionId: session.id,
      fundAmount: fund,
      updatedAt: new Date().toISOString()
    },
    { merge: true }
  );
}

async function markCorteReverted(sessionId: string): Promise<void> {
  if (!sessionId) return;
  try {
    const ref = doc(db, CORTE_X_COLLECTION, sessionId);
    const snap = await getDoc(ref);
    if (!snap.exists()) return;
    await setDoc(
      ref,
      { reverted: true, revertedAt: new Date().toISOString() },
      { merge: true }
    );
  } catch (err) {
    console.warn('[Firestore] No se pudo marcar el corte como revertido:', err);
  }
}

async function reopenClosedSession(session: SesionCaja): Promise<void> {
  await updateDoc(doc(db, SESIONES_CAJA_COLLECTION, session.id), {
    estado: 'ABIERTA',
    fecha_cierre: deleteField(),
    operador_cierre: deleteField(),
    arqueo_cierre: deleteField(),
    totales_calculados: deleteField()
  });
  await restoreOpenSessionPointer(session);
  await unstampAndRetargetDocs(session.id);
  await markCorteReverted(session.id);
}

/**
 * If an automatic 23:00 corte ran before 23:00 Sonora on the same calendar day
 * the till opened, put that shift back to ABIERTA so Navojoa/Huatabampo keep
 * working the real turno. Does not scan the whole session history and never
 * deletes corte documents.
 */
export async function reopenPrematureAutoCorteIfNeeded(branchId: string): Promise<boolean> {
  try {
    const normBId = normalizeBranchId(branchId);
    if (!hasCashTill(normBId)) return false;
    if (!canOpenNewCashSession()) return false;

    const fund = await readBranchFundAmount(normBId, 0);
    const live = await findExistingOpenSession(normBId, fund);
    if (live) return false;

    const stateSnap = await getDoc(doc(db, BRANCH_OPEN_SESSIONS_COLLECTION, normBId));
    const pointedId = String(stateSnap.data()?.openSessionId || '');
    if (!pointedId) return false;
    const sesSnap = await getDoc(doc(db, SESIONES_CAJA_COLLECTION, pointedId));
    if (!sesSnap.exists()) return false;
    const session = { ...(sesSnap.data() as SesionCaja), id: sesSnap.id };
    if (!isPrematureAutoCorte(session)) return false;

    await reopenClosedSession(session);
    console.log(`[Firestore] Se reabrió el corte automático prematuro de ${normBId} (${session.id})`);
    return true;
  } catch (err) {
    console.warn('[Firestore] reopenPrematureAutoCorteIfNeeded:', err);
    return false;
  }
}

export async function healPrematureAutoCortesForCommercialBranches(): Promise<void> {
  await Promise.all(
    COMMERCIAL_BRANCHES.map((branch) =>
      reopenPrematureAutoCorteIfNeeded(branch.id).catch((err) => {
        console.warn(`[Firestore] No se pudo revisar el corte prematuro de ${branch.id}:`, err);
        return false;
      })
    )
  );
}

function localDocsForCashDay(
  branchId: string,
  dateKey: string,
  localTickets: SaleTicket[] = [],
  localExpenses: Expense[] = []
): { tickets: SaleTicket[]; expenses: Expense[] } {
  const normBId = normalizeBranchId(branchId);
  return {
    tickets: localTickets.filter((t) => {
      if (!t?.id) return false;
      if (normalizeBranchId(t.branchId || t.sucursal_id || '') !== normBId) return false;
      if (hermosilloDateKey(t.timestamp) !== dateKey) return false;
      return true;
    }),
    expenses: localExpenses.filter((e) => {
      if (!e?.id) return false;
      if (normalizeBranchId(e.branchId || e.sucursal_id || '') !== normBId) return false;
      if (hermosilloDateKey(e.timestamp || e.date) !== dateKey) return false;
      return true;
    })
  };
}

async function readSessionById(sessionId: string): Promise<SesionCaja | null> {
  if (!sessionId) return null;
  try {
    const snap = await getDoc(doc(db, SESIONES_CAJA_COLLECTION, sessionId));
    if (!snap.exists()) return null;
    return { ...(snap.data() as SesionCaja), id: snap.id };
  } catch {
    return null;
  }
}

/**
 * Finds the shift to close after 23:00 without opening a new one.
 */
export async function findSessionForCorteClose(
  branchId: string,
  dateKey?: string,
  preferredSessionId?: string
): Promise<SesionCaja | null> {
  const normBId = normalizeBranchId(branchId);
  if (!hasCashTill(normBId)) return null;
  const key = dateKey || getHermosilloClock().dateKey;

  const preferred = await readSessionById(preferredSessionId || loadLastSessionId(normBId));
  if (preferred && normalizeBranchId(preferred.sucursal_id) === normBId) {
    const openedKey = hermosilloDateKey(preferred.fecha_apertura);
    if (!openedKey || openedKey === key) return preferred;
  }

  const fund = await readBranchFundAmount(normBId, 0);
  try {
    const open = await findExistingOpenSession(normBId, fund);
    if (open && (!key || hermosilloDateKey(open.fecha_apertura) === key || !hermosilloDateKey(open.fecha_apertura))) {
      return open;
    }
  } catch (err) {
    console.warn('[Firestore] No se pudo leer la sesión abierta al cerrar:', err);
  }

  try {
    const snap = await getDocs(
      query(collection(db, SESIONES_CAJA_COLLECTION), where('sucursal_id', '==', normBId))
    );
    const ofDay = snap.docs
      .map((d) => ({ ...(d.data() as SesionCaja), id: d.id }))
      .filter((s) => hermosilloDateKey(s.fecha_apertura) === key)
      .sort((a, b) => (b.fecha_apertura || '').localeCompare(a.fecha_apertura || ''));
    if (ofDay.length > 0) {
      const openOfDay = ofDay.find((s) => s.estado === 'ABIERTA');
      return openOfDay || ofDay[0];
    }
  } catch (err) {
    console.warn('[Firestore] No se pudo buscar la sesión del día al cerrar:', err);
  }

  return preferred;
}

async function ensureSessionForClose(
  branchId: string,
  branchName: string,
  operator: { uid: string; nombre: string },
  dateKey: string,
  preferredSessionId?: string,
  initialFund = 0,
  createIfMissing = true
): Promise<SesionCaja> {
  const existing = await findSessionForCorteClose(branchId, dateKey, preferredSessionId);
  if (existing) return existing;
  if (!createIfMissing) {
    throw new Error('No hay turno de caja de ese día para cerrar.');
  }

  const openedAt = new Date(`${dateKey}T09:00:00-07:00`);
  const newSesionId = newSessionId(branchId, openedAt);
  const session: SesionCaja = {
    id: newSesionId,
    sucursal_id: branchId,
    sucursal_nombre: branchName || getBranchDisplayName(branchId),
    operador_apertura: operator,
    operador_actual: operator,
    estado: 'ABIERTA',
    fecha_apertura: openedAt.toISOString(),
    monto_inicial_efectivo: money(initialFund)
  };
  await setDoc(doc(db, SESIONES_CAJA_COLLECTION, newSesionId), cleanForFirestore(session));
  return session;
}

/**
 * Cierra el turno de una sucursal aunque ya pasaron las 11:00 p.m. o la sesión
 * quedó CERRADA sin documento de corte. No abre un turno nuevo de ventas.
 */
export async function closeOpenShiftForBranch(params: {
  branchId: string;
  branchName?: string;
  operatorUid: string;
  operatorName: string;
  efectivoContado?: number;
  fondoDejado?: number;
  persistOperatorFund?: boolean;
  notas?: string;
  ticketsSnapshot?: SaleTicket[];
  expensesSnapshot?: Expense[];
  fechaCierreIso?: string;
  preferredSessionId?: string;
  dateKey?: string;
  initialFund?: number;
  createIfMissing?: boolean;
}): Promise<{ success: boolean; sesion: SesionCaja; corteRecord: CorteXRecord }> {
  const normBId = normalizeBranchId(params.branchId);
  if (!hasCashTill(normBId)) {
    throw new Error('Esta sucursal no genera cortes de caja.');
  }

  const dateKey =
    params.dateKey ||
    hermosilloDateKey(params.fechaCierreIso) ||
    getHermosilloClock().dateKey;
  const displayName = params.branchName || getBranchDisplayName(normBId);
  const fund = await readBranchFundAmount(normBId, params.initialFund ?? params.fondoDejado ?? 0);
  const unstampedTickets = (params.ticketsSnapshot || []).filter((t) => !t.corteXId);
  const unstampedExpenses = (params.expensesSnapshot || []).filter((e) => !e.corteXId);
  const session = await ensureSessionForClose(
    normBId,
    displayName,
    { uid: params.operatorUid, nombre: params.operatorName },
    dateKey,
    params.preferredSessionId,
    fund,
    autoCloseMayCreateSession({
      notas: params.notas,
      requested: params.createIfMissing,
      hasUnstampedDocs: unstampedTickets.length > 0 || unstampedExpenses.length > 0
    })
  );

  const localDay = localDocsForCashDay(
    normBId,
    hermosilloDateKey(session.fecha_apertura) || dateKey,
    params.ticketsSnapshot,
    params.expensesSnapshot
  );
  const totals = summarizeTickets(localDay.tickets);
  const expected = money(
    Number(session.monto_inicial_efectivo || fund) + totals.cashSales - corteExpenseTotals(localDay.expenses).cashOut
  );

  return executeCorteSesionCajaTransaction({
    sesionId: session.id,
    sucursalId: normBId,
    sucursalNombre: session.sucursal_nombre || displayName,
    operadorCierre: { uid: params.operatorUid, nombre: params.operatorName },
    efectivoContado: params.efectivoContado ?? expected,
    fondoDejado: params.fondoDejado ?? fund,
    persistOperatorFund: params.persistOperatorFund ?? !isAutomaticCloseNote(params.notas),
    notas: params.notas || '',
    ticketsSnapshot: localDay.tickets,
    expensesSnapshot: localDay.expenses,
    fechaCierreIso: params.fechaCierreIso
  });
}

export async function closeCashSessionIfDue(params: {
  branchId: string;
  branchName?: string;
  operatorUid: string;
  operatorName: string;
  initialFund?: number;
  ticketsSnapshot?: SaleTicket[];
  expensesSnapshot?: Expense[];
}): Promise<{ closed: boolean; session: SesionCaja | null; corteRecord?: CorteXRecord }> {
  const normBId = normalizeBranchId(params.branchId);
  if (!hasCashTill(normBId)) {
    return { closed: false, session: null };
  }

  const fund = await readBranchFundAmount(normBId, params.initialFund ?? 0);
  let existing: SesionCaja | null = null;
  try {
    existing = await findExistingOpenSession(normBId, fund);
  } catch (err) {
    console.warn('[Firestore] closeCashSessionIfDue no pudo leer la sesión abierta:', err);
  }
  if (!existing) return { closed: false, session: null };
  if (!sessionNeedsAutomaticCorte(existing)) {
    return { closed: false, session: existing };
  }

  let tickets = params.ticketsSnapshot || [];
  let expenses = params.expensesSnapshot || [];
  try {
    const cloudDocs = await loadUnclosedDocsForSession(existing.id, normBId, tickets, expenses);
    tickets = cloudDocs.tickets;
    expenses = cloudDocs.expenses;
  } catch (err) {
    console.warn('[Firestore] closeCashSessionIfDue sin lectura de tickets en la nube:', err);
  }

  const totals = summarizeTickets(tickets);
  const expected = money(
    Number(existing.monto_inicial_efectivo || 0) + totals.cashSales - corteExpenseTotals(expenses).cashOut
  );

  const result = await executeCorteSesionCajaTransaction({
    sesionId: existing.id,
    sucursalId: normBId,
    sucursalNombre: params.branchName || existing.sucursal_nombre,
    operadorCierre: { uid: params.operatorUid, nombre: params.operatorName },
    efectivoContado: expected,
    fondoDejado: fund,
    persistOperatorFund: false,
    notas: AUTO_CORTE_NOTE,
    ticketsSnapshot: tickets,
    expensesSnapshot: expenses,
    fechaCierreIso: automaticCloseIso(existing.fecha_apertura)
  });

  return { closed: true, session: result.sesion, corteRecord: result.corteRecord };
}

export async function recoverMissingDailyCortes(params: {
  operatorUid: string;
  operatorName: string;
  ticketsSnapshot?: SaleTicket[];
  expensesSnapshot?: Expense[];
}): Promise<void> {
  const days = daysNeedingCatchUpClose();
  for (const branch of COMMERCIAL_BRANCHES) {
    for (const dateKey of days) {
      const localDay = localDocsForCashDay(
        branch.id,
        dateKey,
        params.ticketsSnapshot,
        params.expensesSnapshot
      );
      const unstampedTickets = localDay.tickets.filter((t) => !t.corteXId);
      const unstampedExpenses = localDay.expenses.filter((e) => !e.corteXId);
      try {
        const fund = await readBranchFundAmount(branch.id, 0);
        const open = await findExistingOpenSession(branch.id, fund);
        const needsAuto = !!(open && sessionNeedsAutomaticCorte(open));
        const finishedDay = dateKey !== getHermosilloClock().dateKey || isAfterCashClose();
        if (!needsAuto && unstampedTickets.length === 0 && unstampedExpenses.length === 0) {
          continue;
        }
        if (!finishedDay && !needsAuto) continue;
        await closeOpenShiftForBranch({
          branchId: branch.id,
          branchName: branch.name,
          operatorUid: params.operatorUid,
          operatorName: params.operatorName,
          ticketsSnapshot: unstampedTickets,
          expensesSnapshot: unstampedExpenses,
          dateKey,
          notas: AUTO_CORTE_NOTE,
          persistOperatorFund: false,
          fechaCierreIso: `${dateKey}T23:00:00-07:00`,
          fondoDejado: fund,
          createIfMissing: unstampedTickets.length > 0 || unstampedExpenses.length > 0,
          efectivoContado: money(
            Number(open?.monto_inicial_efectivo || fund) +
              summarizeTickets(unstampedTickets).cashSales -
              corteExpenseTotals(unstampedExpenses).cashOut
          )
        });
      } catch (err) {
        console.warn(`[Firestore] No se pudo recuperar el corte de ${branch.id} ${dateKey}:`, err);
      }
    }
  }
}

export async function syncPosCashSession(params: {
  branchId: string;
  branchName: string;
  operatorUid: string;
  operatorName: string;
  initialFund?: number;
  ticketsSnapshot?: SaleTicket[];
  expensesSnapshot?: Expense[];
  cortesSnapshot?: CorteXRecord[];
}): Promise<{ session: SesionCaja | null; tillLocked: boolean; autoClosed: boolean; closeFailed?: boolean }> {
  if (canOpenNewCashSession()) {
    await reopenPrematureAutoCorteIfNeeded(params.branchId);
  }
  const due = await closeCashSessionIfDue(params);
  if (!canOpenNewCashSession()) {
    let autoClosed = due.closed;
    let closeFailed = false;
    if (!due.closed) {
      const localDay = localDocsForCashDay(
        params.branchId,
        getHermosilloClock().dateKey,
        params.ticketsSnapshot,
        params.expensesSnapshot
      );
      const unstampedTickets = localDay.tickets.filter((t) => !t.corteXId);
      const unstampedExpenses = localDay.expenses.filter((e) => !e.corteXId);
      const hasUnstamped = unstampedTickets.length > 0 || unstampedExpenses.length > 0;
      const hasWork = hasUnstamped || due.session?.estado === 'ABIERTA';
      if (hasWork) {
        try {
          const recovered = await closeOpenShiftForBranch({
            branchId: params.branchId,
            branchName: params.branchName,
            operatorUid: params.operatorUid,
            operatorName: params.operatorName,
            ticketsSnapshot: params.ticketsSnapshot,
            expensesSnapshot: params.expensesSnapshot,
            notas: AUTO_CORTE_NOTE,
            persistOperatorFund: false,
            fechaCierreIso: automaticCloseIso(due.session?.fecha_apertura || new Date().toISOString()),
            initialFund: params.initialFund,
            createIfMissing: hasUnstamped
          });
          autoClosed = !!recovered.corteRecord?.id && shouldPersistCorteRecord(recovered.corteRecord);
        } catch (err) {
          console.warn('[Firestore] No se pudo guardar el corte después de las 11:00 p.m.:', err);
          closeFailed = true;
        }
      }
    }
    let stillOpen: SesionCaja | null = null;
    try {
      const fund = await readBranchFundAmount(params.branchId, params.initialFund ?? 0);
      stillOpen = await findExistingOpenSession(params.branchId, fund);
    } catch {
      stillOpen = due.session?.estado === 'ABIERTA' ? due.session : null;
    }
    return { session: stillOpen, tillLocked: true, autoClosed, closeFailed };
  }
  const todayKey = getHermosilloClock().dateKey;
  const branchId = normalizeBranchId(params.branchId);
  const humanClosedToday = (params.cortesSnapshot || []).some(
    (corte) => isHumanCorteForDay(corte, todayKey) && normalizeBranchId(corte.branchId) === branchId
  );
  if (humanClosedToday) {
    let leftover: SesionCaja | null = null;
    try {
      leftover = await findExistingOpenSession(params.branchId, params.initialFund ?? 0);
    } catch {
      leftover = due.session?.estado === 'ABIERTA' ? due.session : null;
    }
    return { session: leftover, tillLocked: false, autoClosed: due.closed };
  }
  const session = await getActiveCashSession(
    params.branchId,
    params.branchName,
    params.operatorName,
    params.initialFund ?? 0,
    params.operatorUid
  );
  return { session, tillLocked: false, autoClosed: due.closed };
}

// ----------------------------------------------------
// 1. PRODUCTS (INVENTARIO)
// ----------------------------------------------------

export async function clearDummyProductsFromFirestore() {
  // Intentionally a no-op: never delete or overwrite the live catalog.
  return;
}

export function subscribeToProducts(
  onProductsUpdate: (products: Product[]) => void,
  onError?: (err: any) => void
) {
  const productsCol = collection(db, PRODUCTS_COLLECTION);

  return listenSnapshotWithRetry<QuerySnapshot>(
    (onNext, onListenError) => onSnapshot(productsCol, onNext, onListenError),
    (snapshot) => {
      if (snapshot.empty) {
        console.warn(
          '[Firestore] La colección products está vacía. No se reemplaza el catálogo local.',
        );
        return;
      }
      const loaded: Product[] = [];
      snapshot.forEach((d) => {
        loaded.push({ ...(d.data() as Product), id: d.id });
      });
      onProductsUpdate(loaded);
    },
    (err) => {
      console.warn('[Firestore] subscribeToProducts error:', err);
      if (onError) onError(err);
    }
  );
}

function withStaleBranchDeletes(server: Product | null, payload: Record<string, any>): Record<string, any> {
  const next = { ...payload };
  const imeiMap = { ...(payload.branchImeiMap || {}) };
  for (const key of staleInventoryMapKeys(server?.branchImeiMap)) {
    imeiMap[key] = deleteField();
  }
  if (payload.branchImeiMap || Object.keys(imeiMap).length > 0) next.branchImeiMap = imeiMap;

  const stockMap = { ...(payload.branchStock || {}) };
  for (const key of staleInventoryMapKeys(server?.branchStock as Record<string, unknown> | undefined)) {
    stockMap[key] = deleteField();
  }
  if (payload.branchStock || Object.keys(stockMap).length > 0) next.branchStock = stockMap;
  return next;
}

const productSaveTails = new Map<string, Promise<unknown>>();

function enqueueProductSave<T>(productId: string, work: () => Promise<T>): Promise<T> {
  const prev = productSaveTails.get(productId) || Promise.resolve();
  const next = prev.catch(() => undefined).then(work);
  productSaveTails.set(productId, next);
  void next.finally(() => {
    if (productSaveTails.get(productId) === next) productSaveTails.delete(productId);
  });
  return next;
}

export async function saveProductToFirestore(product: Product, base?: InventorySnapshot | Product | null) {
  return enqueueProductSave(product.id, async () => {
    try {
      const docRef = doc(db, PRODUCTS_COLLECTION, product.id);
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(docRef);
        const server = snap.exists() ? ({ id: snap.id, ...snap.data() } as Product) : null;
        const merged = applyInventoryWrite(server, product, base || null);
        tx.set(docRef, withStaleBranchDeletes(server, cleanForFirestore(merged)), { merge: true });
      });
    } catch (err) {
      console.error('[Firestore] Error saving product:', err);
      throw err;
    }
  });
}

export async function saveProductsBatchToFirestore(products: Product[], bases?: Array<InventorySnapshot | Product | null | undefined>) {
  try {
    for (let i = 0; i < products.length; i++) {
      await saveProductToFirestore(products[i], bases?.[i]);
    }
  } catch (err) {
    console.error('[Firestore] Error saving products batch:', err);
    throw err;
  }
}

export async function deleteProductFromFirestore(productId: string) {
  try {
    const docRef = doc(db, PRODUCTS_COLLECTION, productId);
    await deleteDoc(docRef);
  } catch (err) {
    console.error('[Firestore] Error deleting product:', err);
    throw err;
  }
}

// ----------------------------------------------------
// 2. SALES TICKETS (VENTAS)
// ----------------------------------------------------
function subscribeMergedCollection<T extends { id: string }>(
  primaryName: string,
  secondaryName: string,
  onUpdate: (rows: T[]) => void,
  onError?: (err: any) => void,
  options?: { orderField?: string; pageSize?: number; scope?: FirestoreReadScope }
) {
  let primary: T[] = [];
  let secondary: T[] = [];
  let primaryReady = false;
  let secondaryFetched = false;
  let stopped = false;
  const orderField = options?.orderField || 'timestamp';
  const pageSize = options?.pageSize ?? LIVE_LIMIT.sales;
  const scope = options?.scope;
  const branches = scopedBranchIds(scope);
  const branchField = scope?.branchField || 'branchId';

  const emit = () => {
    if (stopped || !primaryReady) return;
    const loaded = mergeByIdKeep(secondary, primary);
    loaded.sort((a, b) =>
      String((b as { timestamp?: string }).timestamp || '').localeCompare(
        String((a as { timestamp?: string }).timestamp || '')
      )
    );
    onUpdate(loaded);
  };

  const buildSecondaryQuery = () => {
    const colRef = collection(db, secondaryName);
    if (branches.length > 0) {
      return query(colRef, where(branchField, 'in', branches), orderBy(orderField, 'desc'), limit(pageSize));
    }
    return query(colRef, orderBy(orderField, 'desc'), limit(pageSize));
  };

  const pullSecondaryOnce = () => {
    if (secondaryFetched) return;
    secondaryFetched = true;
    if (primary.length > 0) {
      emit();
      return;
    }
    getDocs(buildSecondaryQuery())
      .then((snapshot) => {
        if (stopped) return;
        secondary = mapSnapDocs<T>(snapshot);
        emit();
      })
      .catch((err) => {
        console.warn(`[Firestore] one-shot ${secondaryName} failed:`, err);
        emit();
      });
  };

  const unsubPrimary = subscribeLimitedCollection<T>(
    primaryName,
    orderField,
    pageSize,
    (rows) => {
      primary = rows;
      primaryReady = true;
      emit();
      pullSecondaryOnce();
    },
    (err) => {
      console.error(`[Firestore] subscribe ${primaryName} error:`, err);
      if (onError) onError(err);
      if (primaryReady || stopped) return;
      getDocs(buildSecondaryQuery())
        .then((snapshot) => {
          if (stopped) return;
          secondaryFetched = true;
          secondary = mapSnapDocs<T>(snapshot);
          if (secondary.length === 0) return;
          primaryReady = true;
          emit();
        })
        .catch((secondaryErr) => {
          console.warn(`[Firestore] one-shot ${secondaryName} failed:`, secondaryErr);
        });
    },
    scope
  );

  return () => {
    stopped = true;
    unsubPrimary();
  };
}

export function subscribeToSales(
  onSalesUpdate: (sales: SaleTicket[]) => void,
  onError?: (err: any) => void,
  scope?: FirestoreReadScope
) {
  return subscribeMergedCollection<SaleTicket>(
    SALES_COLLECTION,
    VENTAS_COLLECTION,
    onSalesUpdate,
    onError,
    { orderField: 'timestamp', pageSize: LIVE_LIMIT.sales, scope }
  );
}

export async function fetchOlderSales(beforeTimestamp: string, pageSize = HISTORY_PAGE): Promise<SaleTicket[]> {
  const [a, b] = await Promise.all([
    fetchOlderDocuments<SaleTicket>(SALES_COLLECTION, 'timestamp', beforeTimestamp, pageSize),
    fetchOlderDocuments<SaleTicket>(VENTAS_COLLECTION, 'timestamp', beforeTimestamp, pageSize)
  ]);
  return mergeByIdKeep(a, b).sort((x, y) => String(y.timestamp || '').localeCompare(String(x.timestamp || '')));
}

export async function allocateSaleFolio(branchId: string): Promise<string> {
  const normBId = normalizeBranchId(branchId);
  const dateKey = getHermosilloClock().dateKey;
  const code = branchFolioCode(normBId);
  const counterRef = doc(db, FOLIO_COUNTERS_COLLECTION, `${code}-${dateKey}`);
  const seq = await runTransaction(db, async (tx) => {
    const snap = await tx.get(counterRef);
    const last = Number(snap.data()?.lastSeq || 0) + 1;
    tx.set(
      counterRef,
      {
        branchId: normBId,
        dateKey,
        lastSeq: last,
        updatedAt: new Date().toISOString()
      },
      { merge: true }
    );
    return last;
  });
  return formatTicketFolio(normBId, dateKey, seq);
}

export async function saveSaleTicketToFirestore(ticket: SaleTicket) {
  try {
    const normBId = normalizeBranchId(ticket.branchId || ticket.sucursal_id);
    let sessionId = String(ticket.sesion_caja_id || '').trim();
    if (!sessionId && !ticket.corteXId) {
      sessionId = await readOpenSessionId(normBId);
    }
    const enrichedTicket: SaleTicket = {
      ...ticket,
      branchId: normBId,
      sucursal_id: normBId,
      sesion_caja_id: sessionId || ticket.sesion_caja_id,
      estado: ticket.estado || 'COMPLETADA'
    };

    const cleanData = cleanForFirestore(enrichedTicket);
    const batch = writeBatch(db);

    // 1. Root Collection: /ventas/{id}
    const ventasRef = doc(db, VENTAS_COLLECTION, ticket.id);
    batch.set(ventasRef, cleanData, { merge: true });

    // 2. Compatibility Collection: /sales/{id}
    const salesRef = doc(db, SALES_COLLECTION, ticket.id);
    batch.set(salesRef, cleanData, { merge: true });

    await batch.commit();
  } catch (err) {
    console.error('[Firestore] Error saving sale ticket:', err);
    throw err;
  }
}

// ----------------------------------------------------
// 3. EXPENSES (GASTOS DE CAJA)
// ----------------------------------------------------
export function subscribeToExpenses(
  onExpensesUpdate: (expenses: Expense[]) => void,
  onError?: (err: any) => void,
  scope?: FirestoreReadScope
) {
  return subscribeMergedCollection<Expense>(
    EXPENSES_COLLECTION,
    GASTOS_COLLECTION,
    onExpensesUpdate,
    onError,
    { orderField: 'timestamp', pageSize: LIVE_LIMIT.expenses, scope }
  );
}

export async function fetchOlderExpenses(beforeTimestamp: string, pageSize = HISTORY_PAGE): Promise<Expense[]> {
  const [a, b] = await Promise.all([
    fetchOlderDocuments<Expense>(EXPENSES_COLLECTION, 'timestamp', beforeTimestamp, pageSize),
    fetchOlderDocuments<Expense>(GASTOS_COLLECTION, 'timestamp', beforeTimestamp, pageSize)
  ]);
  return mergeByIdKeep(a, b).sort((x, y) => String(y.timestamp || '').localeCompare(String(x.timestamp || '')));
}

export async function saveExpenseToFirestore(expense: Expense) {
  try {
    const normBId = normalizeBranchId(expense.branchId || expense.sucursal_id);
    let sessionId = String(expense.sesion_caja_id || '').trim();
    if (!sessionId && !expense.corteXId) {
      sessionId = await readOpenSessionId(normBId);
    }
    const enrichedExpense: Expense = {
      ...expense,
      amount: money(Number(expense.amount) || 0),
      branchId: normBId,
      sucursal_id: normBId,
      sesion_caja_id: sessionId || expense.sesion_caja_id
    };

    const cleanData = cleanForFirestore(enrichedExpense);
    const batch = writeBatch(db);

    // 1. Root Collection: /gastos/{id}
    const gastosRef = doc(db, GASTOS_COLLECTION, expense.id);
    batch.set(gastosRef, cleanData, { merge: true });

    // 2. Compatibility Collection: /expenses/{id}
    const expRef = doc(db, EXPENSES_COLLECTION, expense.id);
    batch.set(expRef, cleanData, { merge: true });

    await batch.commit();
  } catch (err) {
    console.error('[Firestore] Error saving expense:', err);
    throw err;
  }
}

// ----------------------------------------------------
// 4. OPERATORS / USUARIOS Y CONTRASEÑAS
// ----------------------------------------------------
const OPERATORS_COLLECTION = 'operators';

export const LOGIN_DIRECTORY_COLLECTION = 'loginDirectory';

function loginDirectoryCard(op: Operator) {
  const card: Record<string, unknown> = {
    name: String(op.name || '').trim(),
    username: String(op.username || '').trim(),
    role: op.role || 'cashier',
    branchIds: Array.isArray(op.branchIds) ? op.branchIds : [],
    moduleIds: Array.isArray(op.moduleIds) ? op.moduleIds : [],
    updatedAt: new Date().toISOString()
  };
  if (String(op.removedAt || '').trim()) card.removedAt = op.removedAt;
  return card;
}

export async function publishLoginDirectory(ops: Operator[]) {
  const rows = (ops || []).filter((op) => op?.id && String(op.username || '').trim());
  if (!rows.length) return;
  const batch = writeBatch(db);
  for (const op of rows) {
    batch.set(doc(db, LOGIN_DIRECTORY_COLLECTION, op.id), cleanForFirestore(loginDirectoryCard(op)), { merge: true });
  }
  await batch.commit();
}

export function subscribeToLoginDirectory(
  onOperatorsUpdate: (operators: Operator[]) => void,
  onError?: (err: any) => void
) {
  const col = collection(db, LOGIN_DIRECTORY_COLLECTION);
  return listenSnapshotWithRetry<QuerySnapshot>(
    (onNext, onListenError) => onSnapshot(col, onNext, onListenError),
    (snapshot) => {
      const loaded: Operator[] = [];
      snapshot.forEach((d) => {
        const raw = d.data() as Operator;
        loaded.push(stripOperatorSecrets({ ...raw, id: d.id }));
      });
      onOperatorsUpdate(loaded);
    },
    (err) => {
      console.error('[Firestore] subscribeToLoginDirectory error:', err);
      if (onError) onError(err);
    }
  );
}

export function subscribeToOperators(
  onOperatorsUpdate: (operators: Operator[]) => void,
  onError?: (err: any) => void
) {
  const opCol = collection(db, OPERATORS_COLLECTION);
  return listenSnapshotWithRetry<QuerySnapshot>(
    (onNext, onListenError) => onSnapshot(opCol, onNext, onListenError),
    (snapshot) => {
      if (snapshot.empty) {
        console.warn('[Firestore] La colección operators está vacía. Se conservan los usuarios de esta caja.');
        onOperatorsUpdate([]);
        return;
      }
      const loaded: Operator[] = [];
      snapshot.forEach((d) => {
        const raw = d.data() as Operator;
        loaded.push(stripOperatorSecrets({ ...raw, id: d.id }));
      });
      onOperatorsUpdate(loaded);
    },
    (err) => {
      console.error('[Firestore] subscribeToOperators error:', err);
      if (onError) onError(err);
    }
  );
}

export async function saveOperatorToFirestore(operator: Operator) {
  try {
    const docRef = doc(db, OPERATORS_COLLECTION, operator.id);
    const payload = cleanForFirestore(stripOperatorSecrets(operator));
    payload.password = deleteField();
    await setDoc(docRef, payload, { merge: true });
  } catch (err) {
    console.error('[Firestore] Error saving operator:', err);
    throw err;
  }
}

export async function markOperatorRemoved(operatorId: string) {
  const at = new Date().toISOString();
  const batch = writeBatch(db);
  batch.set(doc(db, OPERATORS_COLLECTION, operatorId), { removedAt: at }, { merge: true });
  batch.set(doc(db, LOGIN_DIRECTORY_COLLECTION, operatorId), { removedAt: at, updatedAt: at }, { merge: true });
  await batch.commit();
}

// ----------------------------------------------------
// 5. REPAIR PRICES CATALOG
// ----------------------------------------------------
const REPAIR_PRICES_COLLECTION = 'repairPrices';

export function subscribeToRepairPrices(
  onPricesUpdate: (prices: RepairPriceItem[]) => void,
  onError?: (err: any) => void
) {
  const col = collection(db, REPAIR_PRICES_COLLECTION);
  return onSnapshot(
    col,
    (snapshot) => {
      if (snapshot.empty) {
        onPricesUpdate([]);
        return;
      }
      const loaded: RepairPriceItem[] = [];
      snapshot.forEach((d) => {
        loaded.push({ ...(d.data() as RepairPriceItem), id: d.id });
      });
      onPricesUpdate(loaded);
    },
    (err) => {
      console.error('[Firestore] subscribeToRepairPrices error:', err);
      if (onError) onError(err);
    }
  );
}

export async function saveRepairPriceToFirestore(item: RepairPriceItem) {
  try {
    const docRef = doc(db, REPAIR_PRICES_COLLECTION, item.id);
    await setDoc(docRef, cleanForFirestore(item), { merge: true });
  } catch (err) {
    console.error('[Firestore] Error saving repair price:', err);
    throw err;
  }
}

export async function saveRepairPriceCatalogToFirestore(items: RepairPriceItem[]): Promise<void> {
  const chunkSize = 40;
  for (let i = 0; i < items.length; i += chunkSize) {
    const chunk = items.slice(i, i + chunkSize);
    await Promise.all(chunk.map((item) => saveRepairPriceToFirestore(item)));
  }
}

export async function deleteRepairPriceFromFirestore(id: string) {
  try {
    const docRef = doc(db, REPAIR_PRICES_COLLECTION, id);
    await deleteDoc(docRef);
  } catch (err) {
    console.error('[Firestore] Error deleting repair price:', err);
    throw err;
  }
}

// ----------------------------------------------------
// 6. CORTE X RECORDS & SHIFT MANAGEMENT
// ----------------------------------------------------
// 6. CORTE X RECORDS & BRANCH CASH FUNDS
// ----------------------------------------------------

/**
 * Guarda en Firestore el fondo en efectivo asignado para el siguiente turno de una sucursal
 */
export async function saveBranchFundToFirestore(branchId: string, fundAmount: number): Promise<void> {
  try {
    const normId = normalizeBranchId(branchId);
    if (!normId || !hasCashTill(normId)) return;
    const amount = parseCashFundAmount(fundAmount) ?? 0;
    const docRef = doc(db, BRANCH_FUNDS_COLLECTION, normId);
    await setDoc(docRef, {
      branchId: normId,
      fundAmount: amount,
      source: 'operator',
      updatedAt: new Date().toISOString()
    }, { merge: true });

    persistLocalBranchFund(normId, amount);
    console.log(`[Firestore] 💵 Fondo inicial sincronizado para ${normId}: $${amount}`);
  } catch (err) {
    console.error('[Firestore] Error saving branch fund:', err);
  }
}

/**
 * Escucha en tiempo real los fondos iniciales configurados para cada sucursal
 */
const BRANCH_FUNDS_ZERO_FLAG = 'branchFundsResetZero-20260902';

/** Una sola vez: el fondo inventado ($1000) queda en 0. Después solo lo cambia el corte del cajero. */
export async function ensureBranchFundsZeroedOnce(): Promise<void> {
  try {
    const flagRef = doc(db, 'systemFlags', BRANCH_FUNDS_ZERO_FLAG);
    const flagSnap = await getDoc(flagRef);
    if (flagSnap.exists()) return;

    const existing = await getDocs(collection(db, BRANCH_FUNDS_COLLECTION));
    const ids = new Set<string>(COMMERCIAL_BRANCHES.map((branch) => branch.id));
    existing.forEach((d) => {
      if (d.id && hasCashTill(d.id)) ids.add(d.id);
    });

    const resetAt = new Date().toISOString();
    await Promise.all(
      Array.from(ids).map((id) =>
        setDoc(
          doc(db, BRANCH_FUNDS_COLLECTION, id),
          {
            branchId: id,
            fundAmount: 0,
            source: 'reset',
            updatedAt: resetAt
          },
          { merge: true }
        )
      )
    );
    ids.forEach((id) => {
      persistLocalBranchFund(id, 0);
    });
    await setDoc(flagRef, {
      at: resetAt,
      reason: 'Fondo solo lo deja el operador al cerrar el turno.'
    });
  } catch (err) {
    console.warn('[Fondo] No se pudo dejar el fondo en 0:', err);
  }
}

export function subscribeToBranchFunds(
  onFundsUpdate: (funds: Record<string, number>) => void,
  onError?: (err: any) => void,
  scope?: FirestoreReadScope
) {
  const branches = scopedBranchIds(scope);
  if (scope?.unrestricted || branches.length === 0) {
    const col = collection(db, BRANCH_FUNDS_COLLECTION);
    return onSnapshot(
      col,
      (snapshot) => {
        const docs: Array<{ id: string; data: Record<string, unknown> }> = [];
        snapshot.forEach((d) => {
          docs.push({ id: d.id, data: d.data() as Record<string, unknown> });
        });
        const fundsMap = mapBranchFundsSnapshot(docs);
        Object.entries(fundsMap).forEach(([id, amount]) => persistLocalBranchFund(id, amount));
        onFundsUpdate(fundsMap);
      },
      (err) => {
        console.error('[Firestore] subscribeToBranchFunds error:', err);
        if (onError) onError(err);
      }
    );
  }

  const fundsMap: Record<string, number> = {};
  const unsubs = branches.map((branchId) =>
    onSnapshot(
      doc(db, BRANCH_FUNDS_COLLECTION, branchId),
      (snap) => {
        if (snap.exists()) {
          const amount = parseCashFundAmount(snap.data() as Record<string, unknown>);
          fundsMap[branchId] = amount;
          persistLocalBranchFund(branchId, amount);
        } else {
          fundsMap[branchId] = readLocalBranchFund(branchId) || 0;
        }
        onFundsUpdate({ ...fundsMap });
      },
      (err) => {
        console.error(`[Firestore] fondo ${branchId}:`, err);
        if (onError) onError(err);
      }
    )
  );
  return () => unsubs.forEach((u) => u());
}

export function subscribeToCortesX(
  onCortesUpdate: (cortes: CorteXRecord[]) => void,
  onError?: (err: any) => void,
  scope?: FirestoreReadScope
) {
  return subscribeLimitedCollection<CorteXRecord>(
    CORTE_X_COLLECTION,
    'timestamp',
    LIVE_LIMIT.cortes,
    (loaded) => {
      loaded.sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || ''));
      onCortesUpdate(loaded);
    },
    onError,
    scope
  );
}

export async function fetchOlderCortes(beforeTimestamp: string, pageSize = HISTORY_PAGE): Promise<CorteXRecord[]> {
  return fetchOlderDocuments<CorteXRecord>(CORTE_X_COLLECTION, 'timestamp', beforeTimestamp, pageSize);
}

export async function deleteCorteXFromFirestore(corteId: string) {
  try {
    const docRef = doc(db, CORTE_X_COLLECTION, corteId);
    await deleteDoc(docRef);
  } catch (err) {
    console.error('[Firestore] Error deleting Corte X:', err);
    throw err;
  }
}

/**
 * Historical auto-close invented cortes with a hardcoded $1000 fund and
 * split overnight shifts. It is intentionally a no-op: open tickets stay
 * open until a cashier closes the real session.
 */
export async function autoReconcilePastTicketsAndExpenses(): Promise<number> {
  return 0;
}

export async function cleanDuplicateCortesFromFirestore(): Promise<{ purgedCount: number; remainingCount: number; reconciledTicketsCount?: number }> {
  console.warn('[Firestore] Depuración de cortes duplicados desactivada para conservar el historial de producción.');
  return { purgedCount: 0, remainingCount: 0, reconciledTicketsCount: 0 };
}

export async function purgeHollowAutoCloseCortesFromFirestore(): Promise<number> {
  const notes = [AUTO_CORTE_NOTE, AUTO_CORTE_RETRY_NOTE];
  let purged = 0;
  for (const closingNotes of notes) {
    try {
      const snap = await getDocs(
        query(collection(db, CORTE_X_COLLECTION), where('closingNotes', '==', closingNotes))
      );
      for (const row of snap.docs) {
        const corte = { ...(row.data() as CorteXRecord), id: row.id };
        if (shouldPersistCorteRecord(corte)) continue;
        await deleteDoc(row.ref);
        purged += 1;
      }
    } catch (err) {
      console.warn('[Firestore] No se pudieron limpiar cortes 23:00 vacíos:', closingNotes, err);
    }
  }
  if (purged > 0) {
    console.log(`[Firestore] Se quitaron ${purged} cortes automáticos vacíos que tapaban el arqueo real.`);
  }
  return purged;
}

/** Navojoa ya no abre caja: borra cortes en $0 y cierra el turno si seguía abierto. */
export async function retireNavojoaZeroCortesFromFirestore(): Promise<{
  purgedCortes: number;
  closedOpenSession: boolean;
  remappedOperators: number;
}> {
  let purgedCortes = 0;
  let closedOpenSession = false;
  let remappedOperators = 0;
  try {
    const snap = await getDocs(collection(db, CORTE_X_COLLECTION));
    for (const row of snap.docs) {
      const corte = { ...(row.data() as CorteXRecord), id: row.id };
      if (!isRetiredBranch(corte.branchId)) continue;
      if (corteHasMovements(corte)) continue;
      await deleteDoc(row.ref);
      purgedCortes += 1;
    }
  } catch (err) {
    console.warn('[Firestore] No se pudieron quitar cortes en $0 de Navojoa:', err);
  }

  try {
    const openRef = doc(db, BRANCH_OPEN_SESSIONS_COLLECTION, 'b-navojoa');
    const openSnap = await getDoc(openRef);
    if (openSnap.exists()) {
      const pointedId = String(openSnap.data()?.openSessionId || '');
      if (pointedId) {
        const sesRef = doc(db, SESIONES_CAJA_COLLECTION, pointedId);
        const sesSnap = await getDoc(sesRef);
        if (sesSnap.exists()) {
          const session = sesSnap.data() as SesionCaja;
          if (session.estado === 'ABIERTA') {
            await updateDoc(sesRef, {
              estado: 'CERRADA',
              fecha_cierre: new Date().toISOString(),
              operador_cierre: { uid: 'sistema', nombre: 'Sistema' }
            });
          }
        }
      }
      await deleteDoc(openRef);
      closedOpenSession = true;
    }
  } catch (err) {
    console.warn('[Firestore] No se pudo cerrar la caja abierta de Navojoa:', err);
  }

  try {
    const ops = await getDocs(collection(db, OPERATORS_COLLECTION));
    for (const row of ops.docs) {
      const operator = { ...(row.data() as Operator), id: row.id };
      const previous = (operator.branchIds || []).map((id) => normalizeBranchId(id));
      if (!previous.some((id) => isRetiredBranch(id))) continue;
      await updateDoc(row.ref, { branchIds: liveOperatorBranchIds(previous) });
      remappedOperators += 1;
    }
  } catch (err) {
    console.warn('[Firestore] No se pudieron reasignar operadores de Navojoa:', err);
  }

  if (purgedCortes || closedOpenSession || remappedOperators) {
    console.log(
      `[Firestore] Navojoa retirada: ${purgedCortes} cortes en $0, caja ${closedOpenSession ? 'cerrada' : 'sin turno'}, ${remappedOperators} operador(es) a Matriz.`
    );
  }
  return { purgedCortes, closedOpenSession, remappedOperators };
}

export async function executeAndSaveCorteX(
  corte: CorteXRecord,
  ticketsToClose: SaleTicket[],
  expensesToClose: Expense[]
) {
  if (!shouldPersistCorteRecord(corte)) {
    try {
      await deleteDoc(doc(db, CORTE_X_COLLECTION, corte.id));
    } catch (err) {
      console.warn('[Firestore] No se pudo quitar el corte 23:00 vacío:', corte.id, err);
    }
    return;
  }
  try {
    // Firestore batch limit is 500 operations. We chunk operations into batches of max 400.
    const operations: { ref: any; data: any; isMerge?: boolean }[] = [];

    // 1. Corte X Record
    const corteRef = doc(db, CORTE_X_COLLECTION, corte.id);
    operations.push({ ref: corteRef, data: cleanForFirestore(corte), isMerge: false });

    // 2. Tickets
    ticketsToClose.forEach((t) => {
      const ticketRef = doc(db, SALES_COLLECTION, t.id);
      operations.push({
        ref: ticketRef,
        data: {
          corteXId: corte.id,
          corteXClosedAt: corte.timestamp
        },
        isMerge: true
      });
    });

    // 3. Expenses
    expensesToClose.forEach((e) => {
      const expRef = doc(db, EXPENSES_COLLECTION, e.id);
      operations.push({
        ref: expRef,
        data: {
          corteXId: corte.id,
          corteXClosedAt: corte.timestamp
        },
        isMerge: true
      });
    });

    // Chunk in batches of 400
    const CHUNK_SIZE = 400;
    for (let i = 0; i < operations.length; i += CHUNK_SIZE) {
      const chunk = operations.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);
      chunk.forEach((op) => {
        if (op.isMerge) {
          batch.set(op.ref, op.data, { merge: true });
        } else {
          batch.set(op.ref, op.data);
        }
      });
      await batch.commit();
    }
  } catch (err) {
    console.error('[Firestore] Error executing Corte X:', err);
    throw err;
  }
}

// ----------------------------------------------------
// 7. NOTIFICATIONS / AVISOS
// ----------------------------------------------------
const NOTIFICATIONS_COLLECTION = 'notifications';

export function subscribeToNotifications(
  onNotifsUpdate: (notifs: AppNotification[]) => void,
  onError?: (err: any) => void
) {
  const col = collection(db, NOTIFICATIONS_COLLECTION);
  return onSnapshot(
    col,
    (snapshot) => {
      const loaded: AppNotification[] = [];
      snapshot.forEach((d) => {
        loaded.push(d.data() as AppNotification);
      });
      onNotifsUpdate(loaded);
    },
    (err) => {
      console.error('[Firestore] subscribeToNotifications error:', err);
      if (onError) onError(err);
    }
  );
}

export async function saveNotificationToFirestore(notif: AppNotification) {
  try {
    const docRef = doc(db, NOTIFICATIONS_COLLECTION, notif.id);
    await setDoc(docRef, cleanForFirestore(notif));
  } catch (err) {
    console.error('[Firestore] Error saving notification:', err);
    throw err;
  }
}

export async function deleteNotificationFromFirestore(id: string) {
  try {
    const docRef = doc(db, NOTIFICATIONS_COLLECTION, id);
    await deleteDoc(docRef);
  } catch (err) {
    console.error('[Firestore] Error deleting notification:', err);
    throw err;
  }
}

// ----------------------------------------------------
// 8. INVENTORY MOVEMENTS
// ----------------------------------------------------
const MOVEMENTS_COLLECTION = 'inventoryMovements';

/**
 * Conserva el kardex completo. Ya no se borran movimientos antiguos.
 */
export async function purgeOldInventoryMovementsFromFirestore(): Promise<number> {
  console.warn('[Firestore] Purga de movimientos de inventario desactivada para conservar el historial.');
  return 0;
}

export function subscribeToInventoryMovements(
  onMovementsUpdate: (movements: InventoryMovement[]) => void,
  onError?: (err: any) => void
) {
  return subscribeLimitedCollection<InventoryMovement>(
    MOVEMENTS_COLLECTION,
    'timestamp',
    LIVE_LIMIT.movements,
    (movements) => {
      movements.sort((a, b) => {
        const tA = a.timestamp ? new Date(a.timestamp).getTime() : 0;
        const tB = b.timestamp ? new Date(b.timestamp).getTime() : 0;
        return tB - tA;
      });
      onMovementsUpdate(movements);
    },
    onError
  );
}

export async function fetchOlderInventoryMovements(
  beforeTimestamp: string,
  pageSize = HISTORY_PAGE
): Promise<InventoryMovement[]> {
  return fetchOlderDocuments<InventoryMovement>(MOVEMENTS_COLLECTION, 'timestamp', beforeTimestamp, pageSize);
}

/** Kardex y tickets de un IMEI aunque no estén en los últimos 400 de pantalla. */
export async function fetchImeiHistory(rawImei: string): Promise<{
  movements: InventoryMovement[];
  tickets: SaleTicket[];
}> {
  const imei = normalizeImei(rawImei);
  if (!imei) return { movements: [], tickets: [] };

  const movementsById = new Map<string, InventoryMovement>();
  const ticketsById = new Map<string, SaleTicket>();

  try {
    const movSnap = await getDocs(
      query(collection(db, MOVEMENTS_COLLECTION), where('imeis', 'array-contains', imei), limit(80))
    );
    movSnap.forEach((d) => {
      movementsById.set(d.id, { id: d.id, ...d.data() } as InventoryMovement);
    });
  } catch (err) {
    console.warn('[Firestore] historial IMEI (kardex):', err);
  }

  try {
    const [ventasSnap, salesSnap] = await Promise.all([
      getDocs(query(collection(db, VENTAS_COLLECTION), where('imeis', 'array-contains', imei), limit(20))),
      getDocs(query(collection(db, SALES_COLLECTION), where('imeis', 'array-contains', imei), limit(20)))
    ]);
    for (const d of [...ventasSnap.docs, ...salesSnap.docs]) {
      ticketsById.set(d.id, { id: d.id, ...d.data() } as SaleTicket);
    }
  } catch (err) {
    console.warn('[Firestore] historial IMEI (tickets):', err);
  }

  const missingTicketIds = new Set<string>();
  for (const movement of movementsById.values()) {
    const ref = String(movement.ticketId || '').trim();
    if (ref && !ticketsById.has(ref)) missingTicketIds.add(ref);
  }
  await Promise.all(
    [...missingTicketIds].map(async (id) => {
      try {
        const ventaSnap = await getDoc(doc(db, VENTAS_COLLECTION, id));
        if (ventaSnap.exists()) {
          ticketsById.set(id, { id: ventaSnap.id, ...ventaSnap.data() } as SaleTicket);
          return;
        }
        const salesSnap = await getDoc(doc(db, SALES_COLLECTION, id));
        if (salesSnap.exists()) {
          ticketsById.set(id, { id: salesSnap.id, ...salesSnap.data() } as SaleTicket);
        }
      } catch (err) {
        console.warn('[Firestore] ticket de movimiento IMEI:', err);
      }
    })
  );

  return {
    movements: [...movementsById.values()],
    tickets: [...ticketsById.values()]
  };
}

export async function saveEquipmentIngresoToFirestore(
  product: Product,
  base: InventorySnapshot | Product | null | undefined,
  movements: InventoryMovement[]
): Promise<Product> {
  const docRef = doc(db, PRODUCTS_COLLECTION, product.id);
  try {
    return await runTransaction(db, async (tx) => {
      const snap = await tx.get(docRef);
      const server = snap.exists() ? ({ id: snap.id, ...snap.data() } as Product) : null;
      const merged = sealProductWithIngresoMovements(
        applyInventoryWrite(server, product, base || null),
        movements
      );
      tx.set(docRef, withStaleBranchDeletes(server, cleanForFirestore(merged)), { merge: true });
      for (const movement of movements) {
        tx.set(doc(db, MOVEMENTS_COLLECTION, movement.id), cleanForFirestore(movement), { merge: true });
      }
      return merged;
    });
  } catch (err) {
    console.error('[Firestore] Error saving equipment ingreso:', err);
    throw err;
  }
}

export async function saveInventoryMovementToFirestore(movement: InventoryMovement) {
  try {
    const docRef = doc(db, MOVEMENTS_COLLECTION, movement.id);
    await setDoc(docRef, cleanForFirestore(movement));
  } catch (err) {
    console.error('[Firestore] Error saving inventory movement:', err);
    throw err;
  }
}

export async function saveInventoryMovementsBatchToFirestore(movements: InventoryMovement[]) {
  if (movements.length === 0) return;
  try {
    const batch = writeBatch(db);
    movements.forEach((m) => {
      const ref = doc(db, MOVEMENTS_COLLECTION, m.id);
      batch.set(ref, cleanForFirestore(m));
    });
    await batch.commit();
  } catch (err) {
    console.error('[Firestore] Error saving batch inventory movements:', err);
    throw err;
  }
}

export async function cleanupStaleBranchKeys(): Promise<number> {
  const { products } = await fetchInventoryRestoreSources();
  let changed = 0;
  for (const product of products) {
    const stale = [
      ...staleInventoryMapKeys(product.branchImeiMap),
      ...staleInventoryMapKeys(product.branchStock as Record<string, unknown> | undefined)
    ];
    if (stale.length === 0) continue;
    await saveProductToFirestore(product, snapshotInventory(product));
    changed += 1;
  }
  return changed;
}

export async function fetchInventoryRestoreSources(): Promise<{
  products: Product[];
  movements: InventoryMovement[];
  tickets: SaleTicket[];
}> {
  const [prodSnap, movSnap, salesSnap, ventasSnap] = await Promise.all([
    getDocs(collection(db, PRODUCTS_COLLECTION)),
    getDocs(collection(db, MOVEMENTS_COLLECTION)),
    getDocs(collection(db, SALES_COLLECTION)),
    getDocs(collection(db, VENTAS_COLLECTION))
  ]);

  const products = prodSnap.docs.map((d) => ({ id: d.id, ...d.data() } as Product));
  const movements = movSnap.docs.map((d) => ({ id: d.id, ...d.data() } as InventoryMovement));
  const ticketsMap = new Map<string, SaleTicket>();
  for (const d of [...salesSnap.docs, ...ventasSnap.docs]) {
    ticketsMap.set(d.id, { id: d.id, ...d.data() } as SaleTicket);
  }

  return { products, movements, tickets: [...ticketsMap.values()] };
}

export async function persistInventoryRestore(
  original: Product[],
  actions: RestoreAction[],
  operatorName: string
): Promise<Product[]> {
  await cleanupStaleBranchKeys();
  const updated = applyRestoreActionsToProducts(original, actions);
  const originalById = new Map(original.map((p) => [p.id, p]));

  for (const product of updated) {
    const before = originalById.get(product.id);
    if (!before) continue;
    if (JSON.stringify(snapshotInventory(before)) === JSON.stringify(snapshotInventory(product))) continue;
    await saveProductToFirestore(product, snapshotInventory(before));
  }

  const movements: InventoryMovement[] = actions.map((action) => ({
    id: newUniqueId('mov-rest'),
    timestamp: new Date().toISOString(),
    type: 'ajuste',
    productId: action.productId,
    productCode: action.productCode,
    productName: action.productName,
    inventoryType: action.kind,
    quantity: action.kind === 'equipo' ? action.imeis.length : action.accessoryQty,
    targetBranchId: action.branchId,
    targetBranchName: action.branchName,
    operatorName,
    details: `Restauración de ${action.kind === 'equipo' ? 'IMEI' : 'stock'} de ${action.branchName} según kardex: ${action.detail}`,
    imeis: action.imeis.length ? action.imeis : undefined
  }));
  await saveInventoryMovementsBatchToFirestore(movements);
  return updated;
}

export async function clearTestSalesAndExpensesFromFirestore() {
  console.warn('[Firestore] Wipe of sales/expenses/cortes is disabled to protect production records.');
  return;
}

/**
 * Cancela un ticket por error de operador: restaura stock/IMEI y borra solo ese folio.
 * No toca el resto de ventas, gastos ni cortes.
 */
export async function deleteSaleTicketFromFirestore(
  ticket: SaleTicket | string,
  options?: {
    reason?: string;
    operatorName?: string;
  }
): Promise<void> {
  const ticketId = typeof ticket === 'string' ? ticket : ticket.id;
  if (!ticketId) throw new Error('ID de ticket no proporcionado');

  let ticketData: SaleTicket | null = typeof ticket === 'object' ? ticket : null;

  if (!ticketData || !ticketData.items) {
    try {
      const ventaSnap = await getDoc(doc(db, VENTAS_COLLECTION, ticketId));
      if (ventaSnap.exists()) {
        ticketData = ventaSnap.data() as SaleTicket;
      } else {
        const salesSnap = await getDoc(doc(db, SALES_COLLECTION, ticketId));
        if (salesSnap.exists()) {
          ticketData = salesSnap.data() as SaleTicket;
        }
      }
    } catch (err) {
      console.warn('[Firestore] Error al buscar ticket para eliminar:', err);
    }
  }

  const normBId = normalizeBranchId(ticketData?.branchId || ticketData?.sucursal_id);
  const branchName = getBranchDisplayName(normBId);
  const operator = options?.operatorName || ticketData?.operatorName || 'Administrador';
  const reason = options?.reason || 'Error de captura de operador';

  const cancelStamp = {
    estado: 'CANCELADA',
    cancelledAt: new Date().toISOString(),
    cancelReason: reason
  };
  try {
    await setDoc(doc(db, VENTAS_COLLECTION, ticketId), cancelStamp, { merge: true });
  } catch (err) {
    console.warn('[Firestore] No se pudo marcar venta cancelada:', err);
  }
  try {
    await setDoc(doc(db, SALES_COLLECTION, ticketId), cancelStamp, { merge: true });
  } catch (err) {
    console.warn('[Firestore] No se pudo marcar sales cancelada:', err);
  }

  const restoreItems = ticketData?.items && Array.isArray(ticketData.items) ? ticketData.items : [];
  const restoredImeis = new Set<string>();
  if (restoreItems.length > 0) {
    for (const item of restoreItems) {
      const imeiSold = saleItemPhoneImei(item);
      if (isNonInventorySaleItem(item) && !imeiSold) continue;
      const prodId = item.product?.id;
      if (!prodId) continue;

      try {
        const prodRef = doc(db, PRODUCTS_COLLECTION, prodId);
        const prodSnap = await getDoc(prodRef);
        if (!prodSnap.exists()) continue;

        const currentProd = { id: prodSnap.id, ...(prodSnap.data() as Product) };
        const qty = item.quantity || 1;
        const restoreBranch = restoreBranchForSaleItem(item, normBId);
        const restoreName = getBranchDisplayName(restoreBranch);
        const restored =
          isEquipmentProduct(currentProd) && imeiSold
            ? addImeisToProduct(currentProd, restoreBranch, [imeiSold])
            : addAccessoryStock(currentProd, restoreBranch, qty);

        await saveProductToFirestore(restored, snapshotInventory(currentProd));
        if (imeiSold) restoredImeis.add(normalizeImei(imeiSold));

        const movId = `mov-rev-${ticketId}-${Math.random().toString(36).slice(2, 7)}`;
        await setDoc(doc(db, MOVEMENTS_COLLECTION, movId), cleanForFirestore({
          id: movId,
          timestamp: new Date().toISOString(),
          date: new Date().toISOString(),
          type: 'ENTRADA',
          productId: currentProd.id,
          productCode: currentProd.code || 'S/C',
          productName: currentProd.name,
          category: currentProd.category,
          inventoryType: currentProd.inventoryType,
          quantity: qty,
          previousStock: currentProd.stock,
          newStock: restored.stock,
          targetBranchId: restoreBranch,
          targetBranchName: restoreName,
          operatorName: operator,
          ticketId,
          details: `Reversa de inventario por eliminación de Ticket #${ticketId.slice(-6)} (${reason})`,
          imeis: imeiSold ? [imeiSold] : undefined
        }));
      } catch (err) {
        console.warn(`[Firestore] No se pudo restaurar stock de ${prodId}:`, err);
      }
    }
  }

  const leftoverImeis = phoneImeisOnTicket(ticketData || undefined).filter(
    (imei) => !restoredImeis.has(normalizeImei(imei))
  );
  const leftoverProductId = restoreItems.find((item) => item.product?.id)?.product?.id;
  if (leftoverImeis.length > 0 && leftoverProductId) {
    try {
      const prodSnap = await getDoc(doc(db, PRODUCTS_COLLECTION, leftoverProductId));
      if (prodSnap.exists()) {
        const currentProd = { id: prodSnap.id, ...(prodSnap.data() as Product) };
        const restoreBranch = restoreBranchForSaleItem(restoreItems[0] || {}, normBId);
        const restored = addImeisToProduct(currentProd, restoreBranch, leftoverImeis);
        await saveProductToFirestore(restored, snapshotInventory(currentProd));
        const movId = `mov-rev-${ticketId}-${Math.random().toString(36).slice(2, 7)}`;
        await setDoc(
          doc(db, MOVEMENTS_COLLECTION, movId),
          cleanForFirestore({
            id: movId,
            timestamp: new Date().toISOString(),
            date: new Date().toISOString(),
            type: 'ENTRADA',
            productId: currentProd.id,
            productCode: currentProd.code || 'S/C',
            productName: currentProd.name,
            category: currentProd.category,
            inventoryType: currentProd.inventoryType,
            quantity: leftoverImeis.length,
            previousStock: currentProd.stock,
            newStock: restored.stock,
            targetBranchId: restoreBranch,
            targetBranchName: getBranchDisplayName(restoreBranch),
            operatorName: operator,
            ticketId,
            details: `Reversa de inventario por eliminación de Ticket #${ticketId.slice(-6)} (${reason})`,
            imeis: leftoverImeis
          })
        );
      }
    } catch (err) {
      console.warn('[Firestore] No se pudo restaurar IMEI suelto del ticket:', leftoverImeis, err);
    }
  }

  try {
    await deleteDoc(doc(db, VENTAS_COLLECTION, ticketId));
  } catch (err) {
    console.warn('[Firestore] deleteDoc ventas err:', err);
  }
  try {
    await deleteDoc(doc(db, SALES_COLLECTION, ticketId));
  } catch (err) {
    console.warn('[Firestore] deleteDoc sales err:', err);
  }
}

/**
 * Quita un gasto del turno (o de un corte ya sellado). No toca ventas ni inventario.
 */
export async function deleteExpenseFromFirestore(
  expense: Expense | string,
  options?: {
    reason?: string;
    operatorName?: string;
  }
): Promise<void> {
  const expenseId = typeof expense === 'string' ? expense : expense.id;
  if (!expenseId) throw new Error('ID de gasto no proporcionado');

  const reason = options?.reason || 'Error de captura de operador';
  const operator = options?.operatorName || (typeof expense === 'object' ? expense.operatorName : '') || 'Administrador';
  console.info(`[Firestore] Eliminando gasto ${expenseId} (${reason}) por ${operator}`);

  try {
    await deleteDoc(doc(db, GASTOS_COLLECTION, expenseId));
  } catch (err) {
    console.warn('[Firestore] deleteDoc gastos err:', err);
  }
  try {
    await deleteDoc(doc(db, EXPENSES_COLLECTION, expenseId));
  } catch (err) {
    console.warn('[Firestore] deleteDoc expenses err:', err);
  }
}

// ----------------------------------------------------
// 9. MIGRATION ENGINE (ZERO-DATA-LOSS TO SESSIONS)
// ----------------------------------------------------

/**
 * Conserva tickets, gastos y cortes tal como están en producción.
 * No reescribe documentos históricos ni crea sesiones inventadas.
 */
export async function runMigrationToSessionArchitecture(): Promise<{
  migratedTickets: number;
  migratedExpenses: number;
  createdSessions: number;
  totalProcessed: number;
}> {
  console.warn('[Firestore] Migración de sesiones desactivada para conservar los registros existentes.');
  return { migratedTickets: 0, migratedExpenses: 0, createdSessions: 0, totalProcessed: 0 };
}

// ----------------------------------------------------
// 10. CREDIT ACCOUNTS (CARTERA)
// ----------------------------------------------------
export function subscribeToCreditAccounts(
  onUpdate: (accounts: CreditAccount[]) => void,
  onError?: (err: any) => void
) {
  const colRef = collection(db, CREDIT_ACCOUNTS_COLLECTION);
  return onSnapshot(
    colRef,
    (snapshot) => {
      const loaded: CreditAccount[] = [];
      snapshot.forEach((d) => loaded.push({ ...(d.data() as CreditAccount), id: d.id }));
      loaded.sort((a, b) => (b.updatedAt || b.createdAt || '').localeCompare(a.updatedAt || a.createdAt || ''));
      onUpdate(loaded);
    },
    (err) => {
      console.error('[Firestore] subscribeToCreditAccounts error:', err);
      if (onError) onError(err);
    }
  );
}

export async function saveCreditAccountToFirestore(account: CreditAccount) {
  const docRef = doc(db, CREDIT_ACCOUNTS_COLLECTION, account.id);
  await setDoc(docRef, cleanForFirestore(account), { merge: true });
}

export async function applyCreditAbonoToAccount(accountId: string, amount: number): Promise<CreditAccount | null> {
  const ref = doc(db, CREDIT_ACCOUNTS_COLLECTION, accountId);
  return runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists()) return null;
    const current = snap.data() as CreditAccount;
    const pay = money(Math.max(0, amount));
    const remaining = money(Math.max(0, Number(current.remainingBalance) - pay));
    const updated: CreditAccount = {
      ...current,
      id: accountId,
      remainingBalance: remaining,
      status: remaining <= 0.009 ? 'liquidado' : 'activo',
      updatedAt: new Date().toISOString()
    };
    tx.set(ref, cleanForFirestore(updated), { merge: true });
    return updated;
  });
}

// ----------------------------------------------------
// 11. REPAIR RECORDS (TALLER)
// ----------------------------------------------------
export function subscribeToRepairRecords(
  onUpdate: (records: RepairRecord[]) => void,
  onError?: (err: any) => void
) {
  const colRef = collection(db, REPAIR_RECORDS_COLLECTION);
  let taller: RepairRecord[] = [];
  let recent: RepairRecord[] = [];
  let stopped = false;
  const unsubs: Array<() => void> = [];

  const emit = () => {
    if (stopped) return;
    onUpdate(mergeByIdKeep(recent, taller));
  };

  unsubs.push(
    onSnapshot(
      query(colRef, where('status', '==', 'en_taller')),
      (snapshot) => {
        taller = mapSnapDocs<RepairRecord>(snapshot);
        emit();
      },
      (err) => {
        console.error('[Firestore] subscribeToRepairRecords en_taller:', err);
        if (onError) onError(err);
      }
    )
  );
  unsubs.push(
    subscribeLimitedCollection<RepairRecord>(
      REPAIR_RECORDS_COLLECTION,
      'receivedAtIso',
      LIVE_LIMIT.repairsHistory,
      (rows) => {
        recent = rows;
        emit();
      },
      onError
    )
  );

  return () => {
    stopped = true;
    unsubs.forEach((u) => u());
  };
}

export async function fetchOlderRepairRecords(
  beforeReceivedAtIso: string,
  pageSize = HISTORY_PAGE
): Promise<RepairRecord[]> {
  return fetchOlderDocuments<RepairRecord>(
    REPAIR_RECORDS_COLLECTION,
    'receivedAtIso',
    beforeReceivedAtIso,
    pageSize
  );
}

export async function saveRepairRecordToFirestore(record: RepairRecord) {
  const docRef = doc(db, REPAIR_RECORDS_COLLECTION, record.id);
  await setDoc(docRef, cleanForFirestore(record), { merge: true });
}

/**
 * IDs de fichas que el admin ya quitó. Solo se pregunta a repairRecords
 * (status eliminado) para no gastar otra escucha de colección completa.
 */
export function subscribeToRepairDeletions(
  onUpdate: (ids: string[]) => void,
  _onError?: (err: any) => void
) {
  return onSnapshot(
    query(collection(db, REPAIR_RECORDS_COLLECTION), where('status', '==', 'eliminado')),
    (snapshot) => {
      onUpdate(snapshot.docs.map((d) => d.id).filter(Boolean));
    },
    (err) => {
      console.warn('[Firestore] subscribeToRepairDeletions:', err);
    }
  );
}

export async function deleteRepairRecordFromFirestore(
  repairId: string,
  meta: { operatorName: string; reason?: string }
): Promise<void> {
  const id = String(repairId || '').trim();
  if (!id) return;
  const deletedAt = new Date().toISOString();
  const deletedByName = String(meta.operatorName || '').trim() || 'Admin';
  const reason = String(meta.reason || '').trim() || 'Eliminado por administrador';
  // Se deja el documento en repairRecords con status eliminado: sale de
  // “en taller” y las demás cajas lo reconocen sin una colección extra.
  await setDoc(
    doc(db, REPAIR_RECORDS_COLLECTION, id),
    cleanForFirestore({
      id,
      status: 'eliminado',
      deletedAt,
      deletedByName,
      cancelReason: reason,
      cancelledAt: deletedAt,
      cancelledByName: deletedByName
    }),
    { merge: true }
  );
  try {
    await setDoc(
      doc(db, REPAIR_DELETIONS_COLLECTION, id),
      { id, deletedAt, deletedByName, reason },
      { merge: true }
    );
  } catch (err) {
    console.warn('[Firestore] setDoc repairDeletions:', err);
  }
}

export function subscribeToPurchaseDrafts(
  onUpdate: (drafts: PurchaseDraft[]) => void,
  onError?: (err: any) => void
) {
  const col = collection(db, PURCHASE_DRAFTS_COLLECTION);
  return onSnapshot(
    col,
    (snapshot) => {
      const loaded: PurchaseDraft[] = snapshot.docs.map((d) => ({ ...(d.data() as PurchaseDraft), id: d.id }));
      loaded.sort((a, b) => (b.updatedAt || b.createdAt || '').localeCompare(a.updatedAt || a.createdAt || ''));
      onUpdate(loaded);
    },
    (err) => {
      console.error('[Firestore] subscribeToPurchaseDrafts error:', err);
      if (onError) onError(err);
    }
  );
}

export async function savePurchaseDraftToFirestore(draft: PurchaseDraft) {
  const docRef = doc(db, PURCHASE_DRAFTS_COLLECTION, draft.id);
  await setDoc(docRef, cleanForFirestore(draft), { merge: true });
}

export async function deletePurchaseDraftFromFirestore(draftId: string) {
  await deleteDoc(doc(db, PURCHASE_DRAFTS_COLLECTION, draftId));
}

// ----------------------------------------------------
// 10. RESPALDO DIARIO Y COLA DE ENVÍO
// ----------------------------------------------------
export const DAILY_BACKUPS_COLLECTION = 'dailyBackups';

/**
 * Aparta un rango de folios para este equipo. Devuelve el primero y el último.
 * Mientras el equipo tenga rango, puede cobrar sin internet sin repetir folio.
 */
export async function leaseFolioBlock(
  branchId: string,
  dateKey: string,
  size: number
): Promise<{ start: number; end: number }> {
  const normBId = normalizeBranchId(branchId);
  const code = branchFolioCode(normBId);
  const block = Math.max(1, Math.floor(size));
  const counterRef = doc(db, FOLIO_COUNTERS_COLLECTION, `${code}-${dateKey}`);
  return runTransaction(db, async (tx) => {
    const snap = await tx.get(counterRef);
    const last = Number(snap.data()?.lastSeq || 0);
    const start = last + 1;
    const end = last + block;
    tx.set(
      counterRef,
      {
        branchId: normBId,
        dateKey,
        lastSeq: end,
        updatedAt: new Date().toISOString()
      },
      { merge: true }
    );
    return { start, end };
  });
}

export interface QueuedDocWrite {
  collection: string;
  id: string;
  data: Record<string, unknown>;
  merge?: boolean;
  inventoryBase?: InventorySnapshot;
}

export async function commitDocWrites(writes: QueuedDocWrite[]): Promise<void> {
  const productWrites = writes.filter((w) => w.collection === PRODUCTS_COLLECTION);
  const otherWrites = writes.filter((w) => w.collection !== PRODUCTS_COLLECTION);

  // Primero el ticket/kardex. Si se baja el IMEI y luego falla la venta, el equipo desaparece.
  const CHUNK_SIZE = 400;
  for (let i = 0; i < otherWrites.length; i += CHUNK_SIZE) {
    const chunk = otherWrites.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(db);
    chunk.forEach((w) => {
      const ref = doc(db, w.collection, w.id);
      if (w.merge === false) batch.set(ref, w.data);
      else batch.set(ref, w.data, { merge: true });
    });
    await batch.commit();
  }

  for (const w of productWrites) {
    await saveProductToFirestore({ id: w.id, ...w.data } as Product, w.inventoryBase);
  }
}

export async function saveDailyBackupToFirestore(backup: {
  id: string;
  branchId: string;
  dateKey: string;
  [key: string]: unknown;
}): Promise<void> {
  await setDoc(doc(db, DAILY_BACKUPS_COLLECTION, backup.id), cleanForFirestore(backup), {
    merge: true
  });
}

registerOutboxExecutor('docWrite', async (payload) => {
  const { writes } = payload as { writes: QueuedDocWrite[] };
  if (!Array.isArray(writes) || writes.length === 0) return;
  await commitDocWrites(writes);
});

registerOutboxExecutor('equipmentIngreso', async (payload) => {
  const data = payload as {
    productId?: string;
    product?: Record<string, unknown>;
    inventoryBase?: InventorySnapshot;
    movements?: InventoryMovement[];
  };
  if (!data?.productId || !data.product) return;
  await saveEquipmentIngresoToFirestore(
    { id: data.productId, ...data.product } as Product,
    data.inventoryBase || null,
    Array.isArray(data.movements) ? data.movements : []
  );
});

registerOutboxExecutor('corteClose', async (payload) => {
  const params = payload as Parameters<typeof closeOpenShiftForBranch>[0];
  if (!params?.branchId) return;
  await closeOpenShiftForBranch(params);
});

registerOutboxExecutor('dailyBackup', async (payload) => {
  const backup = payload as { id: string; branchId: string; dateKey: string };
  if (!backup?.id) return;
  await saveDailyBackupToFirestore(backup);
});

