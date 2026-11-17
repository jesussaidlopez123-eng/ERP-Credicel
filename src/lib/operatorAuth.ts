import {
  createUserWithEmailAndPassword,
  inMemoryPersistence,
  setPersistence,
  signInWithEmailAndPassword,
  signOut,
  updatePassword,
  type AuthError
} from 'firebase/auth';
import { auth, firebaseAuthDomain, firebaseWebApiKey } from './firebase';

export const MIN_OPERATOR_PASSWORD_LENGTH = 6;
export const BOOTSTRAP_OPERATOR_USERNAME = 'admin';

export type IdentityToolkitResponse = { ok: boolean; data: Record<string, unknown> };
export type IdentityToolkitClient = (
  path: string,
  body: Record<string, unknown>
) => Promise<IdentityToolkitResponse>;

function defaultIdentityToolkit(
  path: string,
  body: Record<string, unknown>
): Promise<IdentityToolkitResponse> {
  const url = `https://identitytoolkit.googleapis.com/v1/${path}?key=${encodeURIComponent(firebaseWebApiKey)}`;
  return fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  }).then(async (res) => {
    let data: Record<string, unknown> = {};
    try {
      data = (await res.json()) as Record<string, unknown>;
    } catch {
      data = {};
    }
    return { ok: res.ok, data };
  });
}

let identityToolkitClient: IdentityToolkitClient = defaultIdentityToolkit;

/** Solo para pruebas: inyecta el cliente de Identity Toolkit. */
export function setIdentityToolkitClientForTests(client?: IdentityToolkitClient): void {
  identityToolkitClient = client || defaultIdentityToolkit;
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
  const blob = `${message} ${nested}`;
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
  if (/NETWORK_REQUEST_FAILED|network-request-failed/i.test(blob)) {
    return 'Sin conexión con Firebase Auth. Revisa internet e inténtalo de nuevo.';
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

function toolkitErrorMessage(data: Record<string, unknown>): string {
  const error = data.error as { message?: string } | undefined;
  return mapAuthError(error?.message || data);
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
    const { ok, data } = await identityToolkitClient('accounts:signInWithPassword', {
      email: operatorAuthEmail(user),
      password: given,
      returnSecureToken: true
    });
    if (ok && data.idToken) return null;
    return toolkitErrorMessage(data);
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
    return;
  } catch (err) {
    const code = String((err as AuthError)?.code || '');
    const canBootstrap =
      user === BOOTSTRAP_OPERATOR_USERNAME &&
      (/user-not-found|invalid-credential|invalid-login-credentials|invalid-email/i.test(code) ||
        /EMAIL_NOT_FOUND|USER_NOT_FOUND|INVALID_LOGIN_CREDENTIALS|INVALID_CREDENTIAL/i.test(
          String((err as AuthError)?.message || '')
        ));
    if (canBootstrap) {
      try {
        await createUserWithEmailAndPassword(auth, email, given);
        return;
      } catch (createErr) {
        const createCode = String((createErr as AuthError)?.code || '');
        if (/email-already-in-use/i.test(createCode)) {
          throw new Error('Usuario o contraseña incorrectos.');
        }
        throw new Error(mapAuthError(createErr));
      }
    }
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

export async function provisionOperatorAccount(
  username: string,
  password: string
): Promise<string | null> {
  const given = String(password ?? '').trim();
  const user = normalizeOperatorUsername(username);
  if (!user) return 'Ingrese un nombre de usuario para el inicio de sesión.';
  if (!given) return 'Escriba la contraseña para el usuario.';
  if (given.length < MIN_OPERATOR_PASSWORD_LENGTH) {
    return `La contraseña debe tener al menos ${MIN_OPERATOR_PASSWORD_LENGTH} caracteres.`;
  }
  try {
    const { ok, data } = await identityToolkitClient('accounts:signUp', {
      email: operatorAuthEmail(user),
      password: given,
      returnSecureToken: true
    });
    if (ok) return null;
    return toolkitErrorMessage(data);
  } catch (err) {
    return mapAuthError(err);
  }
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
