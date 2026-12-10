import * as functions from 'firebase-functions';
import * as admin from 'firebase-admin';
import { getFirestore } from 'firebase-admin/firestore';

admin.initializeApp();

const NAMED_DB = 'ai-studio-erpposmultisucur-e55719b2-0519-4116-8707-50042acb7fc7';

function resolveDb(): FirebaseFirestore.Firestore {
  try {
    return getFirestore(admin.app(), NAMED_DB);
  } catch {
    return admin.firestore();
  }
}

function parseSessionInstant(iso: string): Date | null {
  const raw = String(iso || '').trim();
  if (!raw) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    const noon = new Date(`${raw}T12:00:00-07:00`);
    return Number.isNaN(noon.getTime()) ? null : noon;
  }
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function isCajaExpense(expense: Record<string, unknown>): boolean {
  if (expense.countsAsCashOut === false) return false;
  if (expense.kind === 'refaccion_taller') return false;
  return true;
}

function hermosilloDateKey(iso: string): string {
  try {
    const instant = parseSessionInstant(iso);
    if (!instant) return '';
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Hermosillo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hourCycle: 'h23'
    }).formatToParts(instant);
    const g = (t: string) => parts.find((p) => p.type === t)?.value || '0';
    return `${g('year')}-${g('month')}-${g('day')}`;
  } catch {
    return '';
  }
}

function money(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

/**
 * 23:05 hora Sonora. Cierra turnos ABIERTA con corte real (tickets marcados).
 * No usa CERRADA_SISTEMA_NOCTURNO: eso dejaba ventas sin corte.
 */
export const scheduledMidnightCleanup = functions.pubsub
  .schedule('5 23 * * *')
  .timeZone('America/Hermosillo')
  .onRun(async () => {
    const db = resolveDb();

    const snapshot = await db.collection('sesiones_caja').where('estado', '==', 'ABIERTA').get();
    if (snapshot.empty) {
      console.log('[Cloud Function] No hay sesiones ABIERTA.');
      return null;
    }

    const closeIsoNow = new Date().toISOString();

    for (const docSnap of snapshot.docs) {
      const sesion = docSnap.data();
      const branchId = String(sesion.sucursal_id || '');
      if (!branchId || branchId === 'all' || branchId === 'admin') continue;

      const openKey = hermosilloDateKey(sesion.fecha_apertura || '');
      const deadline = openKey ? new Date(`${openKey}T23:00:00-07:00`) : null;
      if (deadline && Date.now() < deadline.getTime()) {
        console.log(`[Cloud Function] ${docSnap.id} aún no llega a las 23:00 Sonora; se deja ABIERTA.`);
        continue;
      }
      const fechaCierre = openKey ? `${openKey}T23:00:00-07:00` : closeIsoNow;
      const dateStr = openKey
        ? `${openKey.slice(8, 10)}/${openKey.slice(5, 7)}/${openKey.slice(0, 4)}`
        : '';

      const salesSnap = await db.collection('sales').where('sesion_caja_id', '==', docSnap.id).get();
      const tickets = salesSnap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) }))
        .filter((t) => !t.corteXId || t.corteXId === docSnap.id);

      const expSnap = await db.collection('expenses').where('sesion_caja_id', '==', docSnap.id).get();
      const expenses = expSnap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) }))
        .filter((e) => !e.corteXId || e.corteXId === docSnap.id);
      const cajaExpenses = expenses.filter(isCajaExpense);

      const cashSales = money(
        tickets
          .filter((t) => String(t.paymentMethod || '') === 'Efectivo')
          .reduce((s, t) => s + Number(t.total || 0), 0)
      );
      const cardSales = money(
        tickets
          .filter((t) => String(t.paymentMethod || '') === 'Tarjeta')
          .reduce((s, t) => s + Number(t.total || 0), 0)
      );
      const transferSales = money(
        tickets
          .filter((t) => String(t.paymentMethod || '') === 'Transferencia')
          .reduce((s, t) => s + Number(t.total || 0), 0)
      );
      const totalSales = money(cashSales + cardSales + transferSales);
      const totalExpenses = money(cajaExpenses.reduce((s, e) => s + Number(e.amount || 0), 0));
      const initialFund = money(Number(sesion.monto_inicial_efectivo || 0));
      const expected = money(initialFund + cashSales - totalExpenses);

      const batch = db.batch();
      batch.set(
        docSnap.ref,
        {
          estado: 'CERRADA',
          fecha_cierre: fechaCierre,
          operador_cierre: { uid: 'sistema-23', nombre: 'Cierre automático 23:00' },
          totales_calculados: {
            ventas_total: totalSales,
            ventas_efectivo: cashSales,
            ventas_tarjeta: cardSales,
            ventas_transferencia: transferSales,
            gastos_efectivo: totalExpenses,
            efectivo_esperado_cajon: expected,
            conteo_transacciones: { tickets_venta: tickets.length, gastos: cajaExpenses.length }
          },
          arqueo_cierre: {
            efectivo_contado_declarado: expected,
            diferencia_sobrante_faltante: 0,
            fondo_dejado_siguiente_turno: initialFund,
            efectivo_retirado_entregar: money(Math.max(0, expected - initialFund)),
            notas_observaciones:
              'Cierre automático 23:00 (hora Sonora). Efectivo contado = esperado porque no hubo arqueo en mostrador.'
          },
          auditoria: { version: 'v3.1-cierre-23' }
        },
        { merge: true }
      );

      batch.set(db.collection('corteXRecords').doc(docSnap.id), {
        id: docSnap.id,
        timestamp: fechaCierre,
        dateStr,
        timeStr: '11:00 p.m.',
        branchId,
        sucursal_id: branchId,
        sesion_caja_id: docSnap.id,
        branchName: sesion.sucursal_nombre || branchId,
        operatorName: 'Cierre automático 23:00',
        initialCashFund: initialFund,
        cashFundLeftForNextShift: initialFund,
        cashWithdrawn: money(Math.max(0, expected - initialFund)),
        closingNotes:
          'Cierre automático 23:00 (hora Sonora). Efectivo contado = esperado porque no hubo arqueo en mostrador.',
        cashSales,
        cardSales,
        transferSales,
        totalSales,
        totalExpenses,
        netIncome: money(totalSales - totalExpenses),
        expectedCashInDrawer: expected,
        countedCash: expected,
        cashDifference: 0,
        ticketIds: tickets.map((t) => t.id),
        expenseIds: cajaExpenses.map((e) => e.id)
      });

      batch.set(
        db.collection('branchOpenSessions').doc(branchId),
        { branchId, openSessionId: null, updatedAt: fechaCierre },
        { merge: true }
      );

      const stamp = {
        sesion_caja_id: docSnap.id,
        corteXId: docSnap.id,
        corteXClosedAt: fechaCierre,
        sucursal_id: branchId
      };
      tickets.forEach((t) => {
        batch.set(db.collection('sales').doc(t.id), stamp, { merge: true });
        batch.set(db.collection('ventas').doc(t.id), stamp, { merge: true });
      });
      cajaExpenses.forEach((e) => {
        batch.set(db.collection('expenses').doc(e.id), stamp, { merge: true });
        batch.set(db.collection('gastos').doc(e.id), stamp, { merge: true });
      });

      await batch.commit();
      console.log(`[Cloud Function] Corte automático ${docSnap.id} (${tickets.length} tickets)`);
    }

    return null;
  });

const AUTH_DOMAIN = 'effective-airline-9gtt6.firebaseapp.com';

function callerIsAdmin(context: functions.https.CallableContext): boolean {
  const token = context.auth?.token as Record<string, unknown> | undefined;
  if (!context.auth || !token) return false;
  return token.pos === true && token.role === 'admin';
}

type OperatorRow = {
  id: string;
  role?: string;
  branchIds?: string[];
  username?: string;
  removedAt?: string;
};

function isRemovedRow(row: { removedAt?: string } | null | undefined): boolean {
  return Boolean(String(row?.removedAt || '').trim());
}

async function operatorsMatchingUsername(username: string): Promise<OperatorRow[]> {
  const wanted = normalizeUsername(username);
  if (!wanted) return [];
  const ops = await resolveDb().collection('operators').get();
  const rows: OperatorRow[] = [];
  ops.forEach((docSnap) => {
    const data = docSnap.data() as Omit<OperatorRow, 'id'>;
    if (normalizeUsername(String(data.username || '')) !== wanted) return;
    rows.push({ id: docSnap.id, ...data });
  });
  return rows;
}

async function findCallerOperator(context: functions.https.CallableContext): Promise<OperatorRow | null> {
  if (!context.auth) return null;
  const db = resolveDb();
  const operatorId = String((context.auth.token as { operatorId?: string }).operatorId || '').trim();
  if (operatorId) {
    const snap = await db.collection('operators').doc(operatorId).get();
    if (snap.exists) return { id: snap.id, ...(snap.data() as Omit<OperatorRow, 'id'>) };
  }
  const email = String(context.auth.token.email || '').toLowerCase();
  const matches = await operatorsMatchingUsername(email.split('@')[0] || '');
  return matches.find((row) => !isRemovedRow(row)) || matches[0] || null;
}

async function assertCallerActive(context: functions.https.CallableContext): Promise<void> {
  if (!context.auth) {
    throw new functions.https.HttpsError('unauthenticated', 'Inicia sesión.');
  }
  const revoked = await resolveDb().collection('revokedAuth').doc(context.auth.uid).get();
  if (revoked.exists || isRemovedRow(await findCallerOperator(context))) {
    throw new functions.https.HttpsError('permission-denied', 'Esta cuenta ya no tiene acceso.');
  }
}

async function assertActiveAdmin(context: functions.https.CallableContext): Promise<void> {
  if (!callerIsAdmin(context)) {
    throw new functions.https.HttpsError('permission-denied', 'Solo un administrador puede hacer esto.');
  }
  await assertCallerActive(context);
}

async function revokeAuthUser(
  uid: string,
  meta: { operatorId: string; username: string; email: string }
): Promise<void> {
  await admin.auth().setCustomUserClaims(uid, { pos: false });
  await admin.auth().revokeRefreshTokens(uid);
  await admin.auth().updateUser(uid, { disabled: true });
  await resolveDb().collection('revokedAuth').doc(uid).set({
    ...meta,
    at: new Date().toISOString()
  });
}

function normalizeUsername(username: string): string {
  return String(username || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/[^a-z0-9._-]/g, '');
}

function operatorEmail(username: string): string {
  return `${normalizeUsername(username)}@${AUTH_DOMAIN}`;
}

function claimsFor(role: string, branchIds: unknown, operatorId: string) {
  const cleanRole = role === 'admin' || role === 'manager' ? role : 'cashier';
  const listed = Array.isArray(branchIds)
    ? branchIds.map((id) => String(id || '').trim()).filter(Boolean)
    : [];
  const branches =
    cleanRole === 'admin' || listed.includes('all')
      ? ['all', 'b-matriz', 'b-huatabampo', 'b-navojoa']
      : listed;
  return { pos: true, role: cleanRole, branches, operatorId: operatorId || '' };
}

async function upsertAuthUser(
  email: string,
  password: string,
  claims: ReturnType<typeof claimsFor>
): Promise<string> {
  try {
    const existing = await admin.auth().getUserByEmail(email);
    await admin.auth().updateUser(existing.uid, {
      ...(password ? { password } : {}),
      disabled: false
    });
    await admin.auth().setCustomUserClaims(existing.uid, claims);
    await resolveDb().collection('revokedAuth').doc(existing.uid).delete();
    return existing.uid;
  } catch (err) {
    const code = String((err as { code?: string }).code || '');
    if (code !== 'auth/user-not-found') throw err;
    const created = await admin.auth().createUser({
      email,
      password,
      emailVerified: false,
      disabled: false
    });
    await admin.auth().setCustomUserClaims(created.uid, claims);
    return created.uid;
  }
}

async function writeOperatorAccess(
  uid: string,
  payload: { operatorId: string; username: string; role: string; branchIds: string[]; email: string }
) {
  await resolveDb()
    .collection('operatorAccess')
    .doc(uid)
    .set(
      {
        ...payload,
        updatedAt: new Date().toISOString()
      },
      { merge: true }
    );
}

/** Bloquea el alta desde el SDK/REST del navegador. El Admin SDK sí puede crear usuarios. */
export const blockClientSignup = functions.auth.user().beforeCreate(() => {
  throw new functions.auth.HttpsError(
    'permission-denied',
    'Solo un administrador puede crear cuentas de caja.'
  );
});

export const refreshMyAccess = functions.https.onCall(async (_data, context) => {
  if (!context.auth) {
    throw new functions.https.HttpsError('unauthenticated', 'Inicia sesión.');
  }
  const email = String(context.auth.token.email || '').toLowerCase();
  const username = email.split('@')[0];
  const matches = await operatorsMatchingUsername(username);
  const match = matches.find((row) => !isRemovedRow(row)) || null;
  if (!match) {
    if (matches.some((row) => isRemovedRow(row))) {
      await revokeAuthUser(context.auth.uid, {
        operatorId: matches[0]?.id || '',
        username,
        email
      });
    }
    throw new functions.https.HttpsError(
      'permission-denied',
      'Este correo no está en la lista de operadores.'
    );
  }
  const claims = claimsFor(String(match.role || 'cashier'), match.branchIds, match.id);
  await admin.auth().setCustomUserClaims(context.auth.uid, claims);
  await writeOperatorAccess(context.auth.uid, {
    operatorId: match.id,
    username,
    role: claims.role,
    branchIds: claims.branches,
    email
  });
  return { role: claims.role, branches: claims.branches };
});

export const createOperatorAccount = functions.https.onCall(async (data, context) => {
  await assertActiveAdmin(context);
  const username = normalizeUsername(String(data?.username || ''));
  const password = String(data?.password || '').trim();
  if (!username) {
    throw new functions.https.HttpsError('invalid-argument', 'Falta el usuario.');
  }
  if (password.length < 6) {
    throw new functions.https.HttpsError('invalid-argument', 'La contraseña debe tener al menos 6 caracteres.');
  }
  const role = String(data?.role || 'cashier');
  const branchIds = Array.isArray(data?.branchIds) ? data.branchIds : [];
  const operatorId = String(data?.operatorId || '');
  const email = operatorEmail(username);
  const claims = claimsFor(role, branchIds, operatorId);
  const uid = await upsertAuthUser(email, password, claims);
  await writeOperatorAccess(uid, {
    operatorId,
    username,
    role: claims.role,
    branchIds: claims.branches,
    email
  });
  return { uid, email };
});

export const setOperatorPassword = functions.https.onCall(async (data, context) => {
  if (!context.auth) {
    throw new functions.https.HttpsError('unauthenticated', 'Inicia sesión.');
  }
  const username = normalizeUsername(String(data?.username || ''));
  const password = String(data?.password || '').trim();
  if (!username || password.length < 6) {
    throw new functions.https.HttpsError('invalid-argument', 'Usuario o contraseña inválidos.');
  }
  const email = operatorEmail(username);
  const selfEmail = String(context.auth.token.email || '').toLowerCase();
  if (email !== selfEmail) {
    await assertActiveAdmin(context);
  } else {
    await assertCallerActive(context);
  }
  const matches = await operatorsMatchingUsername(username);
  if (!matches.some((row) => !isRemovedRow(row)) && matches.some((row) => isRemovedRow(row))) {
    throw new functions.https.HttpsError('failed-precondition', 'Esta cuenta fue dada de baja.');
  }
  const user = await admin.auth().getUserByEmail(email);
  await admin.auth().updateUser(user.uid, { password });
  return { ok: true };
});

export const revokeOperatorAccess = functions.https.onCall(async (data, context) => {
  await assertActiveAdmin(context);
  const operatorId = String(data?.operatorId || '').trim();
  const hinted = normalizeUsername(String(data?.username || ''));
  if (!operatorId && !hinted) {
    throw new functions.https.HttpsError('invalid-argument', 'Falta el usuario a dar de baja.');
  }
  const db = resolveDb();
  let username = hinted;
  let removedId = operatorId;
  if (operatorId) {
    const snap = await db.collection('operators').doc(operatorId).get();
    if (snap.exists) {
      const row = snap.data() as { username?: string };
      username = normalizeUsername(String(row.username || hinted));
      removedId = snap.id;
      await snap.ref.set({ removedAt: new Date().toISOString() }, { merge: true });
    }
  }
  if (!username) {
    throw new functions.https.HttpsError('invalid-argument', 'Ese usuario no tiene nombre de acceso.');
  }
  const email = operatorEmail(username);
  try {
    const user = await admin.auth().getUserByEmail(email);
    await revokeAuthUser(user.uid, { operatorId: removedId, username, email });
  } catch (err) {
    const code = String((err as { code?: string }).code || '');
    if (code !== 'auth/user-not-found') throw err;
  }
  if (!operatorId) {
    const matches = await operatorsMatchingUsername(username);
    await Promise.all(
      matches.map((row) =>
        db.collection('operators').doc(row.id).set({ removedAt: new Date().toISOString() }, { merge: true })
      )
    );
  }
  return { ok: true };
});
