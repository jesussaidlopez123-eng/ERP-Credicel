import { createHmac, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createDocument, firebaseReady, patchDocument, queryDocuments } from './_firestoreAdmin.js';
import { isOptOutText, nextStatus, sonoraDay, whatsappPhone, type LoyaltyMessage, type MessageStatus } from './_whatsappCore.js';

const MESSAGES = 'loyaltyMessages';
const STATUSES = new Set(['sent', 'delivered', 'read', 'failed']);

export function validSignature(raw: Buffer, header: string, secret: string): boolean {
  if (!secret || !header.startsWith('sha256=')) return false;
  const expected = Buffer.from(`sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`);
  const given = Buffer.from(header);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

async function rawBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buf = Buffer.from(chunk);
    size += buf.length;
    if (size > 1_000_000) throw new Error('too large');
    chunks.push(buf);
  }
  return Buffer.concat(chunks);
}

async function applyStatus(status: any) {
  const incoming = String(status.status || '') as MessageStatus;
  if (!STATUSES.has(incoming) || !status.id) return;
  const [message] = await queryDocuments<LoyaltyMessage>(MESSAGES, { where: ['waId', 'EQUAL', String(status.id)], limit: 1 });
  if (!message) return;
  const next = nextStatus(message.status, incoming);
  if (next === message.status) return;
  const error = status.errors?.[0];
  await patchDocument(MESSAGES, message.id, {
    status: next,
    updatedAt: new Date().toISOString(),
    ...(error ? { error: String(error.error_data?.details || error.title || error.message || '').slice(0, 300) } : {})
  });
}

async function applyInbound(message: any, profileName: string) {
  const phone = whatsappPhone({ phone: String(message.from || '') });
  if (!phone || !message.id) return;
  const text = String(
    message.text?.body || message.button?.text || message.interactive?.button_reply?.title || `[${message.type || 'mensaje'}]`
  ).slice(0, 2000);
  const fields = ['barcodeId', 'fullName', 'branchId', 'whatsapp', 'phone'];
  let customers = await queryDocuments<any>('loyaltyCustomers', { where: ['whatsapp', 'EQUAL', phone], fields });
  if (!customers.length) customers = await queryDocuments<any>('loyaltyCustomers', { where: ['phone', 'EQUAL', phone], fields });
  const customer = customers[0];
  const at = message.timestamp ? new Date(Number(message.timestamp) * 1000).toISOString() : new Date().toISOString();
  const id = `in_${String(message.id).replace(/[^A-Za-z0-9_-]/g, '_')}`;
  const row: LoyaltyMessage = {
    id,
    barcodeId: customer?.barcodeId || '',
    customerName: customer?.fullName || profileName || phone,
    phone,
    branchId: customer?.branchId || 'all',
    kind: 'inbound',
    direction: 'in',
    day: sonoraDay(at),
    text,
    status: 'received',
    waId: String(message.id),
    sentBy: 'Cliente',
    createdAt: at,
    updatedAt: at
  };
  if (!(await createDocument(MESSAGES, id, row))) return;
  if (isOptOutText(text)) {
    await Promise.all(customers.map((item) => patchDocument('loyaltyCustomers', item.id, { whatsappConsent: false, whatsappOptOutAt: at })));
  }
}

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  if (req.method === 'GET') {
    const params = new URL(req.url || '', 'http://localhost').searchParams;
    const verify = process.env.WHATSAPP_VERIFY_TOKEN;
    if (verify && params.get('hub.mode') === 'subscribe' && params.get('hub.verify_token') === verify) {
      res.statusCode = 200;
      res.setHeader('Content-Type', 'text/plain');
      res.end(params.get('hub.challenge') || '');
      return;
    }
    res.statusCode = 403;
    res.end('Forbidden');
    return;
  }
  if (req.method !== 'POST') {
    res.statusCode = 405;
    res.end();
    return;
  }
  let raw: Buffer;
  try {
    raw = await rawBody(req);
  } catch {
    res.statusCode = 413;
    res.end();
    return;
  }
  if (!validSignature(raw, String(req.headers['x-hub-signature-256'] || ''), String(process.env.WHATSAPP_APP_SECRET || ''))) {
    res.statusCode = 401;
    res.end('Invalid signature');
    return;
  }
  if (!(await firebaseReady(req))) {
    res.statusCode = 503;
    res.end();
    return;
  }
  try {
    const body = JSON.parse(raw.toString('utf8'));
    for (const entry of body.entry || []) {
      for (const change of entry.changes || []) {
        const value = change.value || {};
        for (const status of value.statuses || []) await applyStatus(status);
        for (const message of value.messages || []) {
          const contact = (value.contacts || []).find((item: any) => item.wa_id === message.from);
          await applyInbound(message, String(contact?.profile?.name || ''));
        }
      }
    }
    res.statusCode = 200;
    res.end('ok');
  } catch {
    res.statusCode = 500;
    res.end();
  }
}
