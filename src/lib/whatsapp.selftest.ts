import assert from 'node:assert/strict';
import { createHmac, generateKeyPairSync } from 'node:crypto';
import { Readable } from 'node:stream';
import { decodeFields, encodeFields } from '../../api/_firestoreAdmin.ts';
import {
  addDays,
  buildReminders,
  defaultWhatsAppConfig,
  isOptOutText,
  nextStatus,
  normalizeWhatsAppConfig,
  reminderFor,
  sonoraDay,
  type ReminderCustomer
} from '../../api/_whatsappCore.ts';
import whatsapp from '../../api/whatsapp.ts';
import webhook, { validSignature } from '../../api/whatsapp-webhook.ts';

const config = defaultWhatsAppConfig();
const context = { cycleDays: 7, graceDays: 2, prizeMarks: [5, 10, 15] };
const customer: ReminderCustomer = {
  barcodeId: 'CRD-000001',
  fullName: 'ANA RUIZ',
  whatsapp: '6421234567',
  platform: 'PAYJOY',
  installmentAmount: 250,
  totalWeeks: 26,
  currentStreak: 2,
  paidInstallments: 2,
  status: 'activo',
  branchId: 'b-matriz',
  createdAt: '2026-12-01T18:00:00Z',
  lastPaymentAt: '2026-12-21T18:00:00Z',
  whatsappConsent: true
};
const at = (day: string, row: ReminderCustomer = customer, cfg = config) => reminderFor(row, cfg, context, day);

assert.equal(sonoraDay('2026-12-29T05:00:00Z'), '2026-12-28');
assert.equal(at('2026-12-26'), null);
assert.equal(at('2026-12-27')?.kind, 'before');
assert.deepEqual(at('2026-12-27')?.params, ['Ana', '$250.00', '28 de diciembre']);
assert.equal(at('2026-12-28')?.kind, 'due');
assert.equal(at('2026-12-29'), null);
assert.equal(at('2026-12-31')?.kind, 'late');
assert.equal(at('2026-12-31')?.id, at('2027-01-02')?.id, 'un aviso de atraso por semana');
assert.notEqual(at('2026-12-31')?.id, at('2027-01-07')?.id);
assert.equal(at('2027-01-21'), null, 'se detiene tras 3 avisos');
assert.equal(at('2026-12-28', { ...customer, platform: 'KREDIYA' }), null);
assert.equal(at('2026-12-28', { ...customer, whatsappOptOutAt: '2026-12-01' }), null);
assert.equal(at('2026-12-28', { ...customer, status: 'cerrado' }), null);
assert.equal(at('2026-12-28', { ...customer, payjoy: { balance: 0, validThrough: '2026-12-28T18:00:00Z' } }), null);
assert.equal(at('2026-12-28', { ...customer, payjoyCheck: { balance: 900, validThrough: '2027-01-04T18:00:00Z', at: '' } }), null, 'ya pagó en PayJoy');
assert.equal(at('2026-12-28', { ...customer, payjoy: { balance: 900, validThrough: '2026-12-20T18:00:00Z' } })?.kind, 'due');
const prize = normalizeWhatsAppConfig({ ...config, rules: { ...config.rules, prize: { ...config.rules.prize, enabled: true } } });
assert.equal(at('2026-12-27', { ...customer, currentStreak: 4 }, prize)?.kind, 'prize');
assert.equal(buildReminders([customer, { ...customer, barcodeId: 'CRD-000002' }], config, context, '2026-12-28').length, 1);
assert.equal(isOptOutText('Baja'), true);
assert.equal(isOptOutText('ya pagué'), false);
assert.equal(nextStatus('read', 'delivered'), 'read');
assert.equal(nextStatus('sent', 'delivered'), 'delivered');
assert.deepEqual(decodeFields(encodeFields({ a: 1, b: 2.5, c: ['x'], d: { e: null }, f: true })), { a: 1, b: 2.5, c: ['x'], d: { e: null }, f: true });

// Servidor con Firestore, Meta y PayJoy simulados.
const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
Object.assign(process.env, {
  FIREBASE_SERVICE_ACCOUNT: JSON.stringify({ client_email: 'x@y', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) }),
  WHATSAPP_TOKEN: 't',
  WHATSAPP_PHONE_NUMBER_ID: '123',
  WHATSAPP_APP_SECRET: 'secret',
  WHATSAPP_VERIFY_TOKEN: 'verify',
  CRON_SECRET: 'cron',
  PAYJOY_API_KEY: 'pj'
});

const fixed = Date.parse('2026-12-28T17:00:00Z');
const RealDate = Date;
globalThis.Date = class extends RealDate {
  constructor(...args: any[]) {
    super(...((args.length ? args : [fixed]) as [number]));
  }
  static now() {
    return fixed;
  }
} as DateConstructor;

const store = new Map<string, Record<string, any>>();
store.set('loyaltySettings/whatsapp', { ...config, autoSend: true });
store.set('loyaltySettings/default', { cycleDays: 7, graceDays: 2, gifts: [{ marksRequired: 5 }] });
store.set('loyaltyCustomers/CRD-000001', { ...customer, imei: '351234567890123' });
store.set('loyaltyCustomers/CRD-000002', { ...customer, barcodeId: 'CRD-000002', whatsapp: '6420000002', imei: '351234567890124', whatsappConsent: false });
store.set('loyaltyCustomers/CRD-000003', { ...customer, barcodeId: 'CRD-000003', whatsapp: '6420000003', imei: '351234567890125' });
const sent: any[] = [];

globalThis.fetch = (async (input: any, init: any = {}) => {
  const url = new URL(String(input));
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  if (url.hostname === 'oauth2.googleapis.com') return json({ access_token: 'a', expires_in: 3600 });
  if (url.hostname === 'partner.payjoy.com') {
    const imei = url.searchParams.get('customerLocator');
    if (imei === '351234567890125') return json({ valid: false, message: 'not found' }, 400);
    return json({ valid: true, device: { imei, validThrough: fixed / 1000 + 3600 }, financeOrder: { id: 1, remainingBalance: 1000 }, paymentHistory: [] });
  }
  if (url.hostname === 'graph.facebook.com') {
    sent.push(JSON.parse(init.body));
    return json({ messages: [{ id: `wamid.${sent.length}` }] });
  }
  const path = decodeURIComponent(url.pathname.split('/documents')[1]);
  if (path === ':runQuery') {
    const q = JSON.parse(init.body).structuredQuery;
    const col = q.from[0].collectionId;
    const rows = [...store].filter(([key, data]) => {
      if (!key.startsWith(`${col}/`)) return false;
      if (!q.where) return true;
      const f = q.where.fieldFilter;
      return data[f.field.fieldPath] === decodeFields({ v: f.value }).v;
    });
    return json(rows.map(([key, data]) => ({ document: { name: key, fields: encodeFields(data) } })));
  }
  const key = path.slice(1);
  if (!init.method) return store.has(key) ? json({ fields: encodeFields(store.get(key)!) }) : json({}, 404);
  const data = decodeFields(JSON.parse(init.body).fields);
  if (init.method === 'POST') {
    const id = `${key}/${url.searchParams.get('documentId')}`;
    if (store.has(id)) return json({}, 409);
    store.set(id, data);
    return json({});
  }
  store.set(key, { ...store.get(key), ...data });
  return json({});
}) as typeof fetch;

async function invoke(handler: any, method: string, url: string, headers: Record<string, string> = {}, body?: string) {
  const req: any = Readable.from(body ? [Buffer.from(body)] : []);
  Object.assign(req, { method, url, headers });
  let out = '';
  const res: any = { statusCode: 200, setHeader() {}, end(chunk?: string) { out = chunk || ''; } };
  await handler(req, res);
  return { status: res.statusCode, body: out };
}

const first = await invoke(whatsapp, 'GET', '/api/whatsapp', { authorization: 'Bearer cron' });
assert.equal(first.status, 200);
assert.equal(JSON.parse(first.body).sent, 1);
assert.equal(JSON.parse(first.body).skipped, 1, 'omite al cliente que PayJoy no confirmó');
assert.equal(sent[0].to, '526421234567');
assert.equal(sent[0].template.name, 'abono_hoy');
await invoke(whatsapp, 'GET', '/api/whatsapp', { authorization: 'Bearer cron' });
assert.equal(sent.length, 1, 'no repite el envío');
assert.equal((await invoke(whatsapp, 'GET', '/api/whatsapp')).status, 401);

assert.equal((await invoke(webhook, 'GET', '/api/whatsapp-webhook?hub.mode=subscribe&hub.verify_token=verify&hub.challenge=42')).body, '42');
const payload = JSON.stringify({
  entry: [{ changes: [{ value: {
    statuses: [{ id: 'wamid.1', status: 'read' }],
    messages: [{ id: 'wamid.in', from: '5216421234567', timestamp: String(fixed / 1000), type: 'text', text: { body: 'BAJA' } }]
  } }] }]
});
assert.equal((await invoke(webhook, 'POST', '/api/whatsapp-webhook', {}, payload)).status, 401);
const signature = `sha256=${createHmac('sha256', 'secret').update(payload).digest('hex')}`;
assert.equal(validSignature(Buffer.from(payload), signature, 'secret'), true);
assert.equal((await invoke(webhook, 'POST', '/api/whatsapp-webhook', { 'x-hub-signature-256': signature }, payload)).status, 200);
assert.equal(store.get('loyaltyMessages/CRD-000001_due_2026-12-28')?.status, 'read');
assert.equal(store.get('loyaltyCustomers/CRD-000001')?.whatsappConsent, false);
assert.equal(addDays('2026-12-31', 1), '2027-01-01');

globalThis.Date = RealDate;
console.log('whatsapp ok');
