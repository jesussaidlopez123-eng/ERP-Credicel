import { createVerify } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin } from 'vite';
import firebaseConfig from '../../firebase-applet-config.json';
import { googleSheetCsvExportUrl, isAllowedGoogleSheetId, looksLikeGoogleLoginHtml } from './googleSheetsUrls';

export const GOOGLE_SHEET_PROXY_PREFIX = '/api/google-sheet-csv';

export function inspectGoogleSheetProxyRequest(rawUrl: string): {
  status: number;
  error?: string;
  id?: string;
  gid?: string;
} {
  const parsed = new URL(rawUrl || '', 'http://127.0.0.1');
  const id = String(parsed.searchParams.get('id') || '').trim();
  const gid = String(parsed.searchParams.get('gid') || '0').trim() || '0';
  if (!/^[a-zA-Z0-9-_]+$/.test(id) || !/^[0-9]+$/.test(gid)) {
    return { status: 400, error: 'Enlace de Google Sheets inválido.' };
  }
  if (!isAllowedGoogleSheetId(id)) {
    return { status: 403, error: 'Solo se puede leer la hoja de precios de CREDI CEL.' };
  }
  return { status: 200, id, gid };
}

export function isLoopbackHost(hostHeader: unknown): boolean {
  const host = String(hostHeader || '')
    .split(':')[0]
    .toLowerCase()
    .replace(/^\[|\]$/g, '');
  return host === '127.0.0.1' || host === 'localhost' || host === '::1';
}

export function bearerToken(header: unknown): string {
  const raw = Array.isArray(header) ? String(header[0] || '') : String(header || '');
  const match = raw.match(/^Bearer\s+(\S+)$/i);
  return match ? match[1] : '';
}

function decodePart(part: string): Record<string, unknown> | null {
  try {
    const pad = part.replace(/-/g, '+').replace(/_/g, '/');
    const json = Buffer.from(pad, 'base64').toString('utf8');
    const parsed = JSON.parse(json) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export type FirebaseCertMap = Record<string, string>;

const FIREBASE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

async function fetchFirebaseCerts(): Promise<FirebaseCertMap> {
  const res = await fetch(FIREBASE_CERTS_URL);
  if (!res.ok) return {};
  const body = (await res.json()) as unknown;
  if (!body || typeof body !== 'object') return {};
  return body as FirebaseCertMap;
}

/** Rechaza un JWT de tres partes si la firma de Firebase no cuadra. */
export async function verifyFirebaseIdToken(
  token: string,
  projectId = firebaseConfig.projectId,
  loadCerts: () => Promise<FirebaseCertMap> = fetchFirebaseCerts
): Promise<boolean> {
  const parts = token.split('.');
  if (parts.length !== 3 || parts.some((part) => !part)) return false;
  const header = decodePart(parts[0]);
  const payload = decodePart(parts[1]);
  if (!header || !payload) return false;
  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) return false;
  const now = Math.floor(Date.now() / 1000);
  if (payload.aud !== projectId) return false;
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) return false;
  if (typeof payload.exp !== 'number' || payload.exp <= now) return false;
  if (typeof payload.sub !== 'string' || !payload.sub) return false;
  let certs: FirebaseCertMap;
  try {
    certs = await loadCerts();
  } catch {
    return false;
  }
  const cert = certs[header.kid];
  if (!cert) return false;
  try {
    const verifier = createVerify('RSA-SHA256');
    verifier.update(`${parts[0]}.${parts[1]}`);
    verifier.end();
    return verifier.verify(cert, parts[2], 'base64url');
  } catch {
    return false;
  }
}

export function inspectGoogleSheetProxyAccess(req: {
  headers?: { host?: unknown; authorization?: unknown };
  socket?: { remoteAddress?: unknown };
}): { status: number; error?: string; token?: string } {
  const remote = req.socket?.remoteAddress;
  if (!isLoopbackHost(req.headers?.host) || !isLoopbackHost(remote)) {
    return { status: 403, error: 'El proxy de Google Sheets solo funciona en la caja local.' };
  }
  const token = bearerToken(req.headers?.authorization);
  if (!token) {
    return { status: 401, error: 'Inicia sesión para leer la hoja de precios.' };
  }
  return { status: 200, token };
}

async function handle(req: IncomingMessage, res: ServerResponse, next: () => void): Promise<void> {
  const rawUrl = req.url || '';
  if (!rawUrl.startsWith(GOOGLE_SHEET_PROXY_PREFIX)) {
    next();
    return;
  }
  const access = inspectGoogleSheetProxyAccess(req);
  if (access.status !== 200 || !access.token) {
    res.statusCode = access.status;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.end(access.error || 'No autorizado.');
    return;
  }
  const tokenOk = await verifyFirebaseIdToken(access.token);
  if (!tokenOk) {
    res.statusCode = 401;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.end('La sesión no es válida.');
    return;
  }
  const inspected = inspectGoogleSheetProxyRequest(rawUrl);
  if (inspected.status !== 200 || !inspected.id || !inspected.gid) {
    res.statusCode = inspected.status;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.end(inspected.error || 'Enlace de Google Sheets inválido.');
    return;
  }
  try {
    const upstream = await fetch(
      googleSheetCsvExportUrl({ id: inspected.id, gid: inspected.gid }),
      { redirect: 'follow' }
    );
    const text = await upstream.text();
    if (
      !upstream.ok ||
      looksLikeGoogleLoginHtml(text) ||
      /accounts\.google\.com/i.test(upstream.url)
    ) {
      res.statusCode = upstream.status === 403 ? 403 : 401;
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.end('private');
      return;
    }
    res.statusCode = 200;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.end(text);
  } catch {
    res.statusCode = 502;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.end('No se pudo leer Google Sheets.');
  }
}

export function googleSheetProxyPlugin(): Plugin {
  return {
    name: 'google-sheet-csv-proxy',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        void handle(req, res, next);
      });
    }
  };
}
