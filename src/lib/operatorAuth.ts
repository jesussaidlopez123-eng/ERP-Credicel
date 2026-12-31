import { getApp, getApps, initializeApp } from 'firebase/app';
import {
  createUserWithEmailAndPassword,
  getAuth,
  inMemoryPersistence,
  setPersistence,
  signInWithEmailAndPassword,
  signOut,
  updatePassword
} from 'firebase/auth';
import { httpsCallable } from 'firebase/functions';
import { auth, cloudFunctions, firebaseAuthDomain, markOperatorRemoved } from './firebase';

export const MIN_OPERATOR_PASSWORD_LENGTH = 6;

export type VerifyPasswordClient = (username: string, password: string) => Promise<string | null>;
export type ProvisionClient = (input: {
  username: string;
  password: string;
  role?: string;
  branchIds?: string[];
  operatorId?: string;
}) => Promise<string | null>;

let verifyPasswordClient: VerifyPasswordClient | null = null;
let provisionClient: ProvisionClient | null = null;

/** Solo para pruebas. */
export function setVerifyOperatorPasswordForTests(client?: VerifyPasswordClient): void {
  verifyPasswordClient = client || null;
}

/** Solo para pruebas. */
export function setProvisionOperatorAccountForTests(client?: ProvisionClient): void {
  provisionClient = client || null;
}

export function normalizeOperatorUsername(username: string): string {
  return String(username || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '');
}

export function operatorAuthEmail(username: string): string {
  const user = normalizeOperatorUsername(username).replace(/[^a-z0-9._-]/g, '');
  if (!user) {
    throw new Error('El nombre de usuario no es válido.');
  }
  return `${user}@${firebaseAuthDomain}`;
}

export function mapAuthError(raw: unknown): string {
  const message = String(
    (raw as { code?: string; message?: string })?.code ||
      (raw as { message?: string })?.message ||
      raw ||
      ''
  );
  const nested = String(
    (raw as { error?: { message?: string } })?.error?.message || ''
  );
  const details = String((raw as { details?: string })?.details || '');
  const blob = `${message} ${nested} ${details}`;
  if (/WEAK_PASSWORD|weak-password/i.test(blob)) {
    return `La contraseña debe tener al menos ${MIN_OPERATOR_PASSWORD_LENGTH} caracteres.`;
  }
  if (/OPERATION_NOT_ALLOWED|operation-not-allowed/i.test(blob)) {
    return 'Falta activar Correo/contraseña en Firebase Authentication (Sign-in method).';
  }
  if (/TOO_MANY_ATTEMPTS|too-many-requests/i.test(blob)) {
    return 'Demasiados intentos. Espera un momento e inténtalo de nuevo.';
  }
  if (/USER_DISABLED|user-disabled/i.test(blob)) {
    return 'Esta cuenta está deshabilitada.';
  }
  if (/EMAIL_EXISTS|email-already-in-use/i.test(blob)) {
    return 'Ese usuario ya tiene cuenta de acceso. Pídele que inicie sesión y cambie su contraseña.';
  }
  if (/INVALID_EMAIL|invalid-email/i.test(blob)) {
    return 'El nombre de usuario no es válido.';
  }
  if (/NETWORK_REQUEST_FAILED|network-request-failed|not-found|functions\/not-found/i.test(blob)) {
    return 'No se pudo contactar el servicio de cuentas. El administrador debe crear el usuario en Firebase Authentication.';
  }
  if (/unauthenticated|permission-denied|PERMISSION_DENIED/i.test(blob)) {
    return 'Solo un administrador con sesión puede crear o cambiar cuentas.';
  }
  if (
    /EMAIL_NOT_FOUND|USER_NOT_FOUND|INVALID_PASSWORD|INVALID_LOGIN_CREDENTIALS|INVALID_CREDENTIAL|user-not-found|wrong-password|invalid-credential|invalid-login-credentials/i.test(
      blob
    )
  ) {
    return 'Usuario o contraseña incorrectos.';
  }
  return 'No se pudo verificar el acceso. Inténtalo de nuevo.';
}

const VERIFY_APP_NAME = 'credicel-verify';

async function defaultVerifyPassword(username: string, password: string): Promise<string | null> {
  const email = operatorAuthEmail(username);
  const main = getApp();
  const verifyApp =
    getApps().find((item) => item.name === VERIFY_APP_NAME) || initializeApp(main.options, VERIFY_APP_NAME);
  const verifyAuth = getAuth(verifyApp);
  try {
    await setPersistence(verifyAuth, inMemoryPersistence);
    await signInWithEmailAndPassword(verifyAuth, email, password);
    await signOut(verifyAuth);
    return null;
  } catch (err) {
    try {
      await signOut(verifyAuth);
    } catch {
      // ignore
    }
    return mapAuthError(err);
  }
}

export async function verifyOperatorPassword(
  username: string,
  password: string
): Promise<string | null> {
  const given = String(password ?? '').trim();
  if (!given) return 'Por favor ingresa la contraseña para autorizar la operación.';
  const user = normalizeOperatorUsername(username);
  if (!user) return 'Tu usuario no tiene nombre de acceso configurado.';
  try {
    const client = verifyPasswordClient || defaultVerifyPassword;
    return await client(user, given);
  } catch (err) {
    return mapAuthError(err);
  }
}

async function ensureInMemoryAuth(): Promise<void> {
  if (typeof window === 'undefined') return;
  try {
    await setPersistence(auth, inMemoryPersistence);
  } catch {
    // Si ya hay persistencia aplicada, seguimos con el inicio de sesión.
  }
}

async function refreshProvisionedClaims(): Promise<void> {
  if (!auth.currentUser) return;
  try {
    const call = httpsCallable(cloudFunctions, 'refreshMyAccess');
    await call({});
    await auth.currentUser.getIdToken(true);
  } catch {
    // Si la función no está desplegada, el inicio de sesión igual queda; las reglas nuevas sí la necesitan.
  }
}

export async function signInOperator(username: string, password: string): Promise<void> {
  const given = String(password ?? '').trim();
  const user = normalizeOperatorUsername(username);
  if (!user) throw new Error('Por favor, selecciona tu usuario de operador.');
  if (!given) throw new Error('Por favor, ingresa tu contraseña de acceso para iniciar sesión.');
  if (given.length < MIN_OPERATOR_PASSWORD_LENGTH) {
    throw new Error(`La contraseña debe tener al menos ${MIN_OPERATOR_PASSWORD_LENGTH} caracteres.`);
  }

  await ensureInMemoryAuth();
  const email = operatorAuthEmail(user);

  try {
    await signInWithEmailAndPassword(auth, email, given);
    await refreshProvisionedClaims();
  } catch (err) {
    throw new Error(mapAuthError(err));
  }
}

export async function signOutOperator(): Promise<void> {
  try {
    await signOut(auth);
  } catch {
    // El cierre local de la caja sigue aunque Firebase no responda.
  }
}

type OperatorsReply = { status: number; error: string };

const SERVER_NOT_READY = 503;

async function operatorsApi(payload: Record<string, unknown>): Promise<OperatorsReply> {
  const user = auth.currentUser;
  if (!user) return { status: 401, error: 'Tu sesión terminó. Sal, vuelve a entrar e inténtalo de nuevo.' };
  try {
    const res = await fetch('/api/operators', {
      method: 'POST',
      headers: { Authorization: `Bearer ${await user.getIdToken()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    return { status: res.status, error: res.ok ? '' : body.error || 'No se pudo completar el cambio. Inténtalo de nuevo.' };
  } catch {
    return { status: 0, error: 'No hay conexión con el servidor. Revisa el internet e inténtalo de nuevo.' };
  }
}

const ACCOUNT_WITH_OTHER_PASSWORD =
  'Ese usuario ya tiene una cuenta con otra contraseña. Escribe esa misma contraseña o elige otro nombre de usuario.';

export function mapSignupError(err: unknown): string {
  const code = String((err as { code?: string })?.code || err || '');
  if (/admin-restricted-operation|operation-not-allowed/i.test(code)) {
    return 'El alta de usuarios está cerrada en Firebase y falta conectar la credencial del servidor.';
  }
  return mapAuthError(err);
}

/**
 * Alta directa mientras el servidor no tenga FIREBASE_SERVICE_ACCOUNT. Va en la app secundaria
 * para no cerrar la sesión del administrador.
 */
async function signUpWithoutServer(username: string, password: string): Promise<string | null> {
  const verifyApp =
    getApps().find((item) => item.name === VERIFY_APP_NAME) || initializeApp(getApp().options, VERIFY_APP_NAME);
  const signupAuth = getAuth(verifyApp);
  try {
    await setPersistence(signupAuth, inMemoryPersistence);
    await createUserWithEmailAndPassword(signupAuth, operatorAuthEmail(username), password);
    return null;
  } catch (err) {
    if (!/email-already-in-use/.test(String((err as { code?: string })?.code || ''))) return mapSignupError(err);
    const mismatch = await verifyOperatorPassword(username, password);
    return mismatch === 'Usuario o contraseña incorrectos.' ? ACCOUNT_WITH_OTHER_PASSWORD : mismatch;
  } finally {
    await signOut(signupAuth).catch(() => {});
  }
}

async function defaultProvisionAccount(input: {
  username: string;
  password: string;
  role?: string;
  branchIds?: string[];
  operatorId?: string;
}): Promise<string | null> {
  const reply = await operatorsApi({
    action: 'create',
    username: input.username,
    password: input.password,
    operatorId: input.operatorId || ''
  });
  if (reply.status === SERVER_NOT_READY) return signUpWithoutServer(input.username, input.password);
  return reply.error || null;
}

/** Quita al usuario. `accountDisabled` es false si su cuenta de Firebase quedó viva. */
export async function removeOperatorAccount(operatorId: string): Promise<{ accountDisabled: boolean }> {
  const reply = await operatorsApi({ action: 'revoke', operatorId });
  if (reply.status === SERVER_NOT_READY) {
    await markOperatorRemoved(operatorId);
    return { accountDisabled: false };
  }
  if (reply.error) throw new Error(reply.error);
  return { accountDisabled: true };
}

export async function provisionOperatorAccount(
  username: string,
  password: string,
  extras?: { role?: string; branchIds?: string[]; operatorId?: string }
): Promise<string | null> {
  const given = String(password ?? '').trim();
  const user = normalizeOperatorUsername(username);
  if (!user) return 'Ingrese un nombre de usuario para el inicio de sesión.';
  if (!given) return 'Escriba la contraseña para el usuario.';
  if (given.length < MIN_OPERATOR_PASSWORD_LENGTH) {
    return `La contraseña debe tener al menos ${MIN_OPERATOR_PASSWORD_LENGTH} caracteres.`;
  }
  const client = provisionClient || defaultProvisionAccount;
  return client({
    username: user,
    password: given,
    role: extras?.role,
    branchIds: extras?.branchIds,
    operatorId: extras?.operatorId
  });
}

export async function setRemoteOperatorPassword(
  username: string,
  password: string
): Promise<string | null> {
  const given = String(password ?? '').trim();
  const user = normalizeOperatorUsername(username);
  if (!user) return 'Ingrese un nombre de usuario para el inicio de sesión.';
  if (!given) return 'Escriba la nueva contraseña.';
  if (given.length < MIN_OPERATOR_PASSWORD_LENGTH) {
    return `La contraseña debe tener al menos ${MIN_OPERATOR_PASSWORD_LENGTH} caracteres.`;
  }
  const reply = await operatorsApi({ action: 'password', username: user, password: given });
  if (reply.status === SERVER_NOT_READY) {
    return 'Falta conectar la credencial de Firebase en el servidor para cambiar la contraseña de otra persona.';
  }
  return reply.error || null;
}

export async function updateSignedInPassword(newPassword: string): Promise<string | null> {
  const given = String(newPassword ?? '').trim();
  if (!given) return 'Escriba la nueva contraseña.';
  if (given.length < MIN_OPERATOR_PASSWORD_LENGTH) {
    return `La contraseña debe tener al menos ${MIN_OPERATOR_PASSWORD_LENGTH} caracteres.`;
  }
  const user = auth.currentUser;
  if (!user) return 'No hay una sesión de Firebase activa para cambiar esta contraseña.';
  try {
    await updatePassword(user, given);
    return null;
  } catch (err) {
    return mapAuthError(err);
  }
}
