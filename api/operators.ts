import type { IncomingMessage, ServerResponse } from 'node:http';
import { authAccounts, firebaseReady, patchDocument, queryDocuments, vercelIdentity } from './_firestoreAdmin.js';
import { adminFromRequest, readBody, send } from './payjoy.js';

// Alta, cambio de clave y baja de usuarios de caja: /api/operators.
const AUTH_DOMAIN = 'effective-airline-9gtt6.firebaseapp.com';
const MIN_PASSWORD = 6;

export type OperatorRow = { id: string; username?: string; removedAt?: string; isMainAdmin?: boolean };

export type OperatorsBackend = {
  operators: () => Promise<OperatorRow[]>;
  findUid: (email: string) => Promise<string | null>;
  createUser: (email: string, password: string) => Promise<void>;
  updateUser: (uid: string, change: { password?: string; disabled?: boolean; signOut?: boolean }) => Promise<void>;
  markRemoved: (operatorId: string, at: string) => Promise<void>;
};

type Reply = { status: number; body: { ok?: true; error?: string } };

const reject = (status: number, error: string): Reply => ({ status, body: { error } });

export function cleanUsername(raw: unknown): string {
  return String(raw || '').trim().toLowerCase().replace(/\s+/g, '').replace(/[^a-z0-9._-]/g, '');
}

const isActive = (row: OperatorRow) => !String(row.removedAt || '').trim();

export async function manageOperator(
  input: Record<string, unknown>,
  caller: string,
  backend: OperatorsBackend
): Promise<Reply> {
  const action = String(input.action || '');
  const operatorId = String(input.operatorId || '').trim();
  const rows = await backend.operators();

  if (action === 'revoke') {
    const row = rows.find((item) => item.id === operatorId);
    if (!row) return reject(404, 'Ese usuario ya no está en la lista.');
    const username = cleanUsername(row.username);
    if (row.isMainAdmin || row.id === 'o1') return reject(403, 'No se puede eliminar al administrador principal.');
    if (username && username === caller) return reject(403, 'No puedes eliminar tu propio usuario.');
    const shared = rows.some((item) => item.id !== row.id && isActive(item) && cleanUsername(item.username) === username);
    const uid = username && !shared ? await backend.findUid(`${username}@${AUTH_DOMAIN}`) : null;
    if (uid) await backend.updateUser(uid, { disabled: true, signOut: true });
    await backend.markRemoved(row.id, new Date().toISOString());
    return { status: 200, body: { ok: true } };
  }

  if (action !== 'create' && action !== 'password') return reject(400, 'Solicitud inválida.');

  const username = cleanUsername(input.username);
  const password = String(input.password || '').trim();
  if (!username) return reject(400, 'El nombre de usuario no es válido.');
  if (password.length < MIN_PASSWORD) return reject(400, `La contraseña debe tener al menos ${MIN_PASSWORD} caracteres.`);
  const holder = rows.find((item) => isActive(item) && cleanUsername(item.username) === username);
  const uid = await backend.findUid(`${username}@${AUTH_DOMAIN}`);

  if (action === 'password' && !holder) return reject(404, 'Ese usuario ya no está activo.');
  if (action === 'create' && holder && holder.id !== operatorId) return reject(409, 'Ese nombre de usuario ya está en uso.');

  if (uid) await backend.updateUser(uid, { password, disabled: false, signOut: true });
  else await backend.createUser(`${username}@${AUTH_DOMAIN}`, password);
  return { status: 200, body: { ok: true } };
}

const firebaseBackend: OperatorsBackend = {
  operators: () => queryDocuments<OperatorRow>('operators', { fields: ['username', 'removedAt', 'isMainAdmin'] }),
  findUid: async (email) => {
    const body = await authAccounts(':lookup', { email: [email] });
    return body.users?.[0]?.localId || null;
  },
  createUser: async (email, password) => {
    await authAccounts('', { email, password });
  },
  updateUser: async (uid, change) => {
    await authAccounts(':update', {
      localId: uid,
      ...(change.password ? { password: change.password } : {}),
      ...(change.disabled === undefined ? {} : { disableUser: change.disabled }),
      ...(change.signOut ? { validSince: String(Math.floor(Date.now() / 1000)) } : {})
    });
  },
  markRemoved: async (operatorId, at) => {
    await patchDocument('operators', operatorId, { removedAt: at });
    await patchDocument('loginDirectory', operatorId, { removedAt: at, updatedAt: at });
  }
};

export default async function handler(req: IncomingMessage & { body?: unknown }, res: ServerResponse) {
  if (req.method === 'GET') return send(res, 200, { identidad: vercelIdentity(req), conectado: await firebaseReady(req) });
  if (req.method !== 'POST') return send(res, 405, { error: 'Método no permitido.' });
  const admin = await adminFromRequest(req);
  if (admin.status !== 200) return send(res, admin.status, { error: admin.error });
  if (!(await firebaseReady(req))) return send(res, 503, { error: 'Falta conectar el servidor con Firebase.' });
  let body: Record<string, unknown>;
  try {
    body = await readBody(req);
  } catch {
    return send(res, 400, { error: 'Solicitud inválida.' });
  }
  try {
    const reply = await manageOperator(body, cleanUsername(admin.user), firebaseBackend);
    return send(res, reply.status, reply.body);
  } catch (err) {
    console.error('[operators]', err instanceof Error ? err.message : 'error');
    return send(res, 502, { error: 'Firebase no completó el cambio. Inténtalo de nuevo.' });
  }
}
