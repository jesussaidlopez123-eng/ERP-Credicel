import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin } from 'vite';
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

export function bearerLooksLikeIdToken(header: unknown): boolean {
  const raw = Array.isArray(header) ? String(header[0] || '') : String(header || '');
  const match = raw.match(/^Bearer\s+(\S+)$/i);
  if (!match) return false;
  const parts = match[1].split('.');
  return parts.length === 3 && parts.every((part) => part.length > 0);
}

export function inspectGoogleSheetProxyAccess(req: {
  headers?: { host?: unknown; authorization?: unknown };
}): { status: number; error?: string } {
  if (!isLoopbackHost(req.headers?.host)) {
    return { status: 403, error: 'El proxy de Google Sheets solo funciona en la caja local.' };
  }
  if (!bearerLooksLikeIdToken(req.headers?.authorization)) {
    return { status: 401, error: 'Inicia sesión para leer la hoja de precios.' };
  }
  return { status: 200 };
}

async function handle(req: IncomingMessage, res: ServerResponse, next: () => void): Promise<void> {
  const rawUrl = req.url || '';
  if (!rawUrl.startsWith(GOOGLE_SHEET_PROXY_PREFIX)) {
    next();
    return;
  }
  const access = inspectGoogleSheetProxyAccess(req);
  if (access.status !== 200) {
    res.statusCode = access.status;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.end(access.error || 'No autorizado.');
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
