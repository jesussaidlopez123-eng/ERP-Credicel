import { createVerify } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';

// Archivo autocontenido: Vercel lo publica como función en /api/payjoy.
const PROJECT_ID = 'effective-airline-9gtt6';
const DATABASE_ID = 'ai-studio-erpposmultisucur-e55719b2-0519-4116-8707-50042acb7fc7';
const AUTH_DOMAIN = 'effective-airline-9gtt6.firebaseapp.com';
const LOOKUP_URL = 'https://partner.payjoy.com/v1/lookup-customer.php';
const CERTS_URL = 'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
const MAX_LOCATORS = 10;

type Obj = Record<string, unknown>;

export type PayJoyAccount = {
  locator: string;
  imei: string;
  financeOrderId: string;
  financeStartedAt: number | null;
  downPayment: number;
  weeklyCost: number;
  balance: number | null;
  validThrough: number | null;
  payments: { at: number; amount: number }[];
};

export type PayJoyLookup =
  | { locator: string; ok: true; account: PayJoyAccount }
  | { locator: string; ok: false; reason: 'missing' | 'error' };

function obj(value: unknown): Obj {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Obj) : {};
}

function num(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function millis(value: unknown): number | null {
  const parsed = num(value);
  if (parsed == null || parsed <= 0) return null;
  return parsed < 1e12 ? Math.round(parsed * 1000) : Math.round(parsed);
}

export function isPayJoyLocator(value: string): boolean {
  return /^\d{10,16}$/.test(value) || /^D[A-Z0-9]{5,19}$/.test(value);
}

export function parsePayJoyLookup(locator: string, raw: unknown): PayJoyAccount | null {
  const body = obj(raw);
  if (body.valid === false || !body.financeOrder) return null;
  const device = obj(body.device);
  const order = obj(body.financeOrder);
  const history = Array.isArray(body.paymentHistory) ? body.paymentHistory : [];
  const payments: PayJoyAccount['payments'] = [];
  for (const item of history) {
    const row = obj(item);
    const at = millis(row.timestamp ?? row.time);
    const amount = num(row.amount);
    const currency = String(row.currency || order.currency || 'MXN').toUpperCase();
    if (at == null || amount == null || amount <= 0 || currency !== 'MXN') continue;
    payments.push({ at, amount: Math.round(amount * 100) / 100 });
  }
  payments.sort((a, b) => a.at - b.at);
  return {
    locator,
    imei: String(device.imei || '').replace(/\D/g, ''),
    financeOrderId: String(order.id ?? ''),
    financeStartedAt: millis(order.time),
    downPayment: num(order.downPayment) || 0,
    weeklyCost: num(order.weeklyCost) || 0,
    balance: num(order.remainingBalance),
    validThrough: millis(device.validThrough),
    payments
  };
}

class InvalidKey extends Error {}

async function lookupWithKey(key: string, locator: string, fetcher: typeof fetch): Promise<PayJoyLookup> {
  const url = new URL(LOOKUP_URL);
  url.searchParams.set('key', key);
  url.searchParams.set('customerLocator', locator);
  try {
    const res = await fetcher(url, { signal: AbortSignal.timeout(8000), redirect: 'error' });
    const text = await res.text();
    let body: Obj;
    try {
      body = obj(JSON.parse(text));
    } catch {
      return { locator, ok: false, reason: 'error' };
    }
    if (body.valid === false) {
      if (/(invalid|missing) (api )?key/i.test(String(body.message || ''))) throw new InvalidKey();
      return { locator, ok: false, reason: res.status >= 500 || res.status === 429 ? 'error' : 'missing' };
    }
    if (!res.ok) return { locator, ok: false, reason: 'error' };
    const account = parsePayJoyLookup(locator, body);
    return account ? { locator, ok: true, account } : { locator, ok: false, reason: 'missing' };
  } catch (err) {
    if (err instanceof InvalidKey) throw err;
    return { locator, ok: false, reason: 'error' };
  }
}

export async function lookupPayJoyAccounts(
  keys: string[],
  locators: string[],
  fetcher: typeof fetch = fetch
): Promise<PayJoyLookup[]> {
  const results: PayJoyLookup[] = new Array(locators.length);
  let next = 0;
  const worker = async () => {
    while (next < locators.length) {
      const index = next;
      next += 1;
      const locator = locators[index];
      let result: PayJoyLookup = { locator, ok: false, reason: 'missing' };
      for (const key of keys) {
        const attempt = await lookupWithKey(key, locator, fetcher);
        if (attempt.ok) {
          result = attempt;
          break;
        }
        if (attempt.ok === false && attempt.reason === 'error') result = attempt;
      }
      results[index] = result;
    }
  };
  await Promise.all(Array.from({ length: Math.min(5, locators.length) }, worker));
  return results;
}

function decode(part: string): Obj | null {
  try {
    return obj(JSON.parse(Buffer.from(part, 'base64url').toString('utf8')));
  } catch {
    return null;
  }
}

let certCache: { at: number; certs: Record<string, string> } | null = null;

async function loadCerts(): Promise<Record<string, string>> {
  if (certCache && Date.now() - certCache.at < 30 * 60 * 1000) return certCache.certs;
  const res = await fetch(CERTS_URL, { signal: AbortSignal.timeout(5000) });
  if (!res.ok) return {};
  const certs = (await res.json()) as Record<string, string>;
  certCache = { at: Date.now(), certs };
  return certs;
}

async function verifiedClaims(token: string): Promise<Obj | null> {
  const parts = token.split('.');
  if (parts.length !== 3 || parts.some((part) => !part)) return null;
  const header = decode(parts[0]);
  const claims = decode(parts[1]);
  if (!header || !claims || header.alg !== 'RS256' || typeof header.kid !== 'string') return null;
  if (claims.aud !== PROJECT_ID || claims.iss !== `https://securetoken.google.com/${PROJECT_ID}`) return null;
  if (typeof claims.exp !== 'number' || claims.exp <= Date.now() / 1000) return null;
  if (typeof claims.sub !== 'string' || !claims.sub) return null;
  try {
    const cert = (await loadCerts())[header.kid];
    if (!cert) return null;
    const verifier = createVerify('RSA-SHA256');
    verifier.update(`${parts[0]}.${parts[1]}`);
    verifier.end();
    return verifier.verify(cert, parts[2], 'base64url') ? claims : null;
  } catch {
    return null;
  }
}

function usernameOf(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, '').replace(/[^a-z0-9._-]/g, '');
}

export function isAdminOperator(email: string, operators: { username: string; role: string; removedAt: string }[]): boolean {
  const [user, domain] = email.toLowerCase().split('@');
  if (!user || domain !== AUTH_DOMAIN) return false;
  const rows = operators.filter((row) => usernameOf(row.username) === user);
  return rows.some((row) => !row.removedAt.trim() && row.role.toLowerCase().includes('admin'));
}

async function callerIsAdmin(token: string, claims: Obj): Promise<boolean> {
  const url = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/${DATABASE_ID}/documents:runQuery`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId: 'operators' }],
        select: { fields: ['username', 'role', 'removedAt'].map((fieldPath) => ({ fieldPath })) }
      }
    }),
    signal: AbortSignal.timeout(5000)
  });
  if (!res.ok) return claims.pos === true && claims.role === 'admin';
  const rows = (await res.json()) as unknown;
  const operators = (Array.isArray(rows) ? rows : [])
    .filter((row) => obj(row).document)
    .map((row) => {
      const fields = obj(obj(obj(row).document).fields);
      const read = (name: string) => String(obj(fields[name]).stringValue || '');
      return { username: read('username'), role: read('role'), removedAt: read('removedAt') };
    });
  return isAdminOperator(String(claims.email || ''), operators);
}

export async function adminFromRequest(req: IncomingMessage): Promise<{ status: number; error?: string; user?: string }> {
  const site = String(req.headers['sec-fetch-site'] || '');
  if (site && site !== 'same-origin' && site !== 'none') return { status: 403, error: 'Origen no permitido.' };
  const token = String(req.headers.authorization || '').match(/^Bearer\s+(\S+)$/i)?.[1] || '';
  const claims = token ? await verifiedClaims(token) : null;
  if (!claims) return { status: 401, error: 'Inicia sesión.' };
  try {
    if (!(await callerIsAdmin(token, claims))) return { status: 403, error: 'Solo un administrador puede hacer esto.' };
  } catch {
    return { status: 502, error: 'No se pudo comprobar tu acceso.' };
  }
  return { status: 200, user: String(claims.email || '').split('@')[0] };
}

export function payjoyKeys(): string[] {
  return String(process.env.PAYJOY_API_KEY || '').split(',').map((key) => key.trim()).filter(Boolean);
}

export async function readBody(req: IncomingMessage & { body?: unknown }): Promise<Obj> {
  if (req.body !== undefined) {
    if (typeof req.body === 'string') return obj(JSON.parse(req.body || '{}'));
    if (Buffer.isBuffer(req.body)) return obj(JSON.parse(req.body.toString('utf8') || '{}'));
    return obj(req.body);
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buf = Buffer.from(chunk);
    size += buf.length;
    if (size > 8192) throw new Error('too large');
    chunks.push(buf);
  }
  return obj(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
}

export function send(res: ServerResponse, status: number, body: unknown) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

export default async function handler(req: IncomingMessage & { body?: unknown }, res: ServerResponse) {
  const site = String(req.headers['sec-fetch-site'] || '');
  if (site && site !== 'same-origin' && site !== 'none') return send(res, 403, { error: 'Origen no permitido.' });
  if (req.method !== 'GET' && req.method !== 'POST') return send(res, 405, { error: 'Método no permitido.' });

  const token = String(req.headers.authorization || '').match(/^Bearer\s+(\S+)$/i)?.[1] || '';
  const claims = token ? await verifiedClaims(token) : null;
  if (!claims) return send(res, 401, { error: 'Inicia sesión para consultar PayJoy.' });
  let admin = false;
  try {
    admin = await callerIsAdmin(token, claims);
  } catch {
    return send(res, 502, { error: 'No se pudo comprobar tu acceso.' });
  }
  if (!admin) return send(res, 403, { error: 'Solo un administrador puede consultar PayJoy.' });

  const keys = String(process.env.PAYJOY_API_KEY || '')
    .split(',')
    .map((key) => key.trim())
    .filter(Boolean);
  if (req.method === 'GET') return send(res, 200, { configured: keys.length > 0 });
  if (!keys.length) return send(res, 503, { error: 'Falta la clave de PayJoy en el servidor.' });

  let body: Obj;
  try {
    body = await readBody(req);
  } catch {
    return send(res, 400, { error: 'Solicitud inválida.' });
  }
  const locators = Array.isArray(body.locators) ? body.locators.map((item) => String(item || '').trim()) : [];
  if (!locators.length || locators.length > MAX_LOCATORS || !locators.every(isPayJoyLocator)) {
    return send(res, 400, { error: 'Lista de equipos inválida.' });
  }
  try {
    return send(res, 200, { results: await lookupPayJoyAccounts(keys, locators) });
  } catch (err) {
    if (err instanceof InvalidKey) return send(res, 502, { error: 'PayJoy rechazó la clave configurada.' });
    return send(res, 502, { error: 'PayJoy no respondió.' });
  }
}
