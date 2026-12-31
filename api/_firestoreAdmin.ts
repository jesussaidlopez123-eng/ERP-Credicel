import { createSign } from 'node:crypto';
import type { IncomingMessage } from 'node:http';

const PROJECT_ID = 'effective-airline-9gtt6';
const DATABASE_ID = 'ai-studio-erpposmultisucur-e55719b2-0519-4116-8707-50042acb7fc7';
const ROOT = `projects/${PROJECT_ID}/databases/${DATABASE_ID}/documents`;
const BASE = `https://firestore.googleapis.com/v1/${ROOT}`;

type Obj = Record<string, any>;

const SCOPES = 'https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/identitytoolkit';

// Identidad de Vercel (OIDC) aceptada por Google. Nada de esto es secreto: Google solo la acepta
// si el token lo firmó Vercel para la producción de este proyecto.
const VERCEL_TEAM = 'saids-projects-9ac8fea8';
const VERCEL_SUBJECT = `owner:${VERCEL_TEAM}:project:erp-credicel:environment:production`;
const POOL_PROVIDER = '//iam.googleapis.com/projects/613534852490/locations/global/workloadIdentityPools/vercel/providers/vercel';
const SERVICE_ACCOUNT = `firebase-adminsdk-fbsvc@${PROJECT_ID}.iam.gserviceaccount.com`;
const RETRY_AFTER_FAILURE_MS = 15_000;

let cached: { token: string; expires: number } | null = null;
let failedAt = 0;
let vercelToken = '';

async function googlePost(url: string, body: URLSearchParams | Obj, bearer = ''): Promise<Obj> {
  const form = body instanceof URLSearchParams;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': form ? 'application/x-www-form-urlencoded' : 'application/json',
      ...(bearer ? { Authorization: `Bearer ${bearer}` } : {})
    },
    body: form ? body : JSON.stringify(body),
    signal: AbortSignal.timeout(8000)
  });
  const parsed = (await res.json().catch(() => ({}))) as Obj;
  if (!res.ok) {
    const reason = parsed.error_description || parsed.error?.message || parsed.error || '';
    throw new Error(`Google rechazó la identidad del servidor (${res.status}) ${String(reason)}`.trim());
  }
  return parsed;
}

async function tokenFromKey(raw: string): Promise<{ token: string; expires: number }> {
  const account = JSON.parse(raw.startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8'));
  const now = Math.floor(Date.now() / 1000);
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const unsigned = `${part({ alg: 'RS256', typ: 'JWT' })}.${part({
    iss: account.client_email,
    scope: SCOPES,
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600
  })}`;
  const signature = createSign('RSA-SHA256').update(unsigned).sign(String(account.private_key).replace(/\\n/g, '\n'), 'base64url');
  const body = await googlePost(
    'https://oauth2.googleapis.com/token',
    new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${signature}` })
  );
  return { token: String(body.access_token), expires: Date.now() + Number(body.expires_in || 3600) * 1000 };
}

async function tokenFromVercel(subjectToken: string): Promise<{ token: string; expires: number }> {
  const federated = await googlePost('https://sts.googleapis.com/v1/token', {
    grantType: 'urn:ietf:params:oauth:grant-type:token-exchange',
    audience: POOL_PROVIDER,
    scope: 'https://www.googleapis.com/auth/cloud-platform',
    requestedTokenType: 'urn:ietf:params:oauth:token-type:access_token',
    subjectTokenType: 'urn:ietf:params:oauth:token-type:jwt',
    subjectToken
  });
  const issued = await googlePost(
    `https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${SERVICE_ACCOUNT}:generateAccessToken`,
    { scope: SCOPES.split(' '), lifetime: '3600s' },
    String(federated.access_token)
  );
  return { token: String(issued.accessToken), expires: Date.parse(issued.expireTime) };
}

async function accessToken(): Promise<string> {
  if (cached && cached.expires > Date.now() + 60_000) return cached.token;
  const key = String(process.env.FIREBASE_SERVICE_ACCOUNT || '').trim();
  if (!key && !vercelToken) throw new Error('El servidor no tiene identidad para entrar a Firebase.');
  cached = key ? await tokenFromKey(key) : await tokenFromVercel(vercelToken);
  return cached.token;
}

/** Comprueba que el servidor pueda entrar a Firebase. Hay que llamarla antes de leer o escribir. */
export async function firebaseReady(req: IncomingMessage): Promise<boolean> {
  vercelToken = String(req.headers['x-vercel-oidc-token'] || '');
  if (Date.now() - failedAt < RETRY_AFTER_FAILURE_MS) return false;
  try {
    await accessToken();
    return true;
  } catch (err) {
    failedAt = Date.now();
    console.warn('[firebase]', err instanceof Error ? err.message : 'sin acceso');
    return false;
  }
}

/** Si Vercel manda la identidad que Google espera. No revela el token. */
export function vercelIdentity(req: IncomingMessage): 'falta' | 'distinta' | 'correcta' {
  const token = String(req.headers['x-vercel-oidc-token'] || '');
  if (!token) return 'falta';
  try {
    const claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8')) as Obj;
    const matches =
      claims.iss === `https://oidc.vercel.com/${VERCEL_TEAM}` &&
      claims.aud === `https://vercel.com/${VERCEL_TEAM}` &&
      claims.sub === VERCEL_SUBJECT;
    return matches ? 'correcta' : 'distinta';
  } catch {
    return 'distinta';
  }
}

export function encodeValue(value: unknown): Obj {
  if (value === null || value === undefined) return { nullValue: null };
  if (typeof value === 'boolean') return { booleanValue: value };
  if (typeof value === 'number') return Number.isInteger(value) ? { integerValue: String(value) } : { doubleValue: value };
  if (typeof value === 'string') return { stringValue: value };
  if (Array.isArray(value)) return { arrayValue: { values: value.map(encodeValue) } };
  return { mapValue: { fields: encodeFields(value as Obj) } };
}

export function encodeFields(data: Obj): Obj {
  const fields: Obj = {};
  for (const [key, value] of Object.entries(data)) if (value !== undefined) fields[key] = encodeValue(value);
  return fields;
}

export function decodeValue(value: Obj): unknown {
  if ('stringValue' in value) return value.stringValue;
  if ('integerValue' in value) return Number(value.integerValue);
  if ('doubleValue' in value) return Number(value.doubleValue);
  if ('booleanValue' in value) return value.booleanValue;
  if ('timestampValue' in value) return value.timestampValue;
  if ('arrayValue' in value) return (value.arrayValue.values || []).map(decodeValue);
  if ('mapValue' in value) return decodeFields(value.mapValue.fields || {});
  return null;
}

export function decodeFields(fields: Obj): Obj {
  return Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, decodeValue(value)]));
}

const docPath = (collection: string, id: string) => `${collection}/${encodeURIComponent(id)}`;

async function call(url: string, init: RequestInit = {}) {
  const token = await accessToken();
  return fetch(url, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(10000)
  });
}

async function fail(res: Response): Promise<never> {
  throw new Error(`Firestore respondió ${res.status}.`);
}

/** Cuentas de Firebase Authentication. `path` es '', ':lookup' o ':update'. */
export async function authAccounts(path: '' | ':lookup' | ':update', data: Obj): Promise<Obj> {
  const res = await call(`https://identitytoolkit.googleapis.com/v1/projects/${PROJECT_ID}/accounts${path}`, {
    method: 'POST',
    body: JSON.stringify(data)
  });
  const body = (await res.json().catch(() => ({}))) as Obj;
  if (!res.ok) throw new Error(`Authentication respondió ${res.status} ${String(body.error?.message || '')}`.trim());
  return body;
}

export async function getDocument<T = Obj>(collection: string, id: string): Promise<T | null> {
  const res = await call(`${BASE}/${docPath(collection, id)}`);
  if (res.status === 404) return null;
  if (!res.ok) return fail(res);
  return decodeFields(((await res.json()) as Obj).fields || {}) as T;
}

export async function queryDocuments<T = Obj>(
  collection: string,
  options: { where?: [string, 'EQUAL' | 'GREATER_THAN_OR_EQUAL', unknown]; fields?: string[]; limit?: number } = {}
): Promise<(T & { id: string })[]> {
  const structuredQuery: Obj = { from: [{ collectionId: collection }] };
  if (options.fields) structuredQuery.select = { fields: options.fields.map((fieldPath) => ({ fieldPath })) };
  if (options.where) {
    const [fieldPath, op, value] = options.where;
    structuredQuery.where = { fieldFilter: { field: { fieldPath }, op, value: encodeValue(value) } };
  }
  if (options.limit) structuredQuery.limit = options.limit;
  const res = await call(`${BASE}:runQuery`, { method: 'POST', body: JSON.stringify({ structuredQuery }) });
  if (!res.ok) return fail(res);
  const rows = (await res.json()) as Obj[];
  return rows
    .filter((row) => row.document)
    .map((row) => ({ ...decodeFields(row.document.fields || {}), id: String(row.document.name).split('/').pop()! }) as T & { id: string });
}

/** Crea el documento solo si no existe. Devuelve false si ya existía. */
export async function createDocument(collection: string, id: string, data: Obj): Promise<boolean> {
  const res = await call(`${BASE}/${collection}?documentId=${encodeURIComponent(id)}`, {
    method: 'POST',
    body: JSON.stringify({ fields: encodeFields(data) })
  });
  if (res.status === 409) return false;
  if (!res.ok) return fail(res);
  return true;
}

export async function patchDocument(collection: string, id: string, data: Obj): Promise<void> {
  const fields = encodeFields(data);
  const mask = Object.keys(fields).map((key) => `updateMask.fieldPaths=${encodeURIComponent(key)}`).join('&');
  const res = await call(`${BASE}/${docPath(collection, id)}?${mask}`, { method: 'PATCH', body: JSON.stringify({ fields }) });
  if (!res.ok) await fail(res);
}
