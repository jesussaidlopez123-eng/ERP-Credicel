import { randomUUID, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createDocument, firebaseReady, getDocument, patchDocument, queryDocuments } from './_firestoreAdmin.js';
import {
  buildReminders,
  hasConsent,
  normalizeWhatsAppConfig,
  REMINDER_KINDS,
  renderReminder,
  sonoraDay,
  sonoraHour,
  whatsappPhone,
  type LoyaltyMessage,
  type Reminder,
  type ReminderCustomer,
  type ReminderKind,
  type WhatsAppConfig,
  type WhatsAppRun
} from './_whatsappCore.js';
import { adminFromRequest, isPayJoyLocator, lookupPayJoyAccounts, payjoyKeys, readBody, send } from './payjoy.js';

export const config = { maxDuration: 60 };

const GRAPH = 'https://graph.facebook.com/v23.0';
const MESSAGES = 'loyaltyMessages';
const CUSTOMERS = 'loyaltyCustomers';
const SETTINGS = 'loyaltySettings';
const BUDGET_MS = 45_000;

const CUSTOMER_FIELDS = [
  'barcodeId', 'fullName', 'phone', 'whatsapp', 'platform', 'installmentAmount', 'totalWeeks', 'currentStreak',
  'paidInstallments', 'status', 'cardPending', 'branchId', 'branchName', 'createdAt', 'lastPaymentAt',
  'whatsappConsent', 'whatsappOptOutAt', 'payjoy', 'payjoyCheck', 'imei'
];

type Customer = ReminderCustomer & { id: string; imei?: string };

function metaReady() {
  return Boolean(process.env.WHATSAPP_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID);
}

function serverStatus(database: boolean) {
  return {
    meta: metaReady(),
    database,
    webhook: Boolean(process.env.WHATSAPP_APP_SECRET && process.env.WHATSAPP_VERIFY_TOKEN),
    schedule: Boolean(process.env.CRON_SECRET)
  };
}

type SendResult = { ok: true; waId: string } | { ok: false; error: string; retry: boolean; unknown?: boolean };

async function postMessage(payload: Record<string, unknown>): Promise<SendResult> {
  const url = `${GRAPH}/${encodeURIComponent(String(process.env.WHATSAPP_PHONE_NUMBER_ID))}/messages`;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    let res: Response;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${process.env.WHATSAPP_TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', ...payload }),
        signal: AbortSignal.timeout(10000)
      });
    } catch {
      return { ok: false, error: 'Meta no respondió a tiempo.', retry: false, unknown: true };
    }
    const body = (await res.json().catch(() => ({}))) as any;
    if (res.ok && body.messages?.[0]?.id) return { ok: true, waId: String(body.messages[0].id) };
    const code = Number(body.error?.code || 0);
    const retry = res.status === 429 || res.status >= 500 || [4, 80007, 130429, 131056].includes(code);
    if (retry && attempt === 0) {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      continue;
    }
    const detail = String(body.error?.error_data?.details || body.error?.message || `Error ${res.status}`);
    return { ok: false, error: detail.slice(0, 300), retry };
  }
  return { ok: false, error: 'Meta no respondió.', retry: true };
}

function templatePayload(phone: string, template: string, language: string, params: string[]) {
  return {
    to: `52${phone}`,
    type: 'template',
    template: {
      name: template,
      language: { code: language },
      components: [{ type: 'body', parameters: params.map((text) => ({ type: 'text', text })) }]
    }
  };
}

async function deliver(message: LoyaltyMessage, payload: Record<string, unknown>): Promise<LoyaltyMessage | null> {
  if (!(await createDocument(MESSAGES, message.id, message))) {
    const previous = await getDocument<LoyaltyMessage>(MESSAGES, message.id);
    if (previous?.status !== 'failed' || previous.day === message.day) return null;
    await patchDocument(MESSAGES, message.id, { ...message, error: '' });
  }
  const result = await postMessage(payload);
  const patch: Partial<LoyaltyMessage> =
    result.ok === true
      ? { status: 'sent', waId: result.waId }
      : { status: result.unknown ? 'unknown' : 'failed', error: result.error };
  patch.updatedAt = new Date().toISOString();
  await patchDocument(MESSAGES, message.id, patch);
  return { ...message, ...patch };
}

async function loadContext() {
  const [rawConfig, settings] = await Promise.all([
    getDocument<WhatsAppConfig>(SETTINGS, 'whatsapp'),
    getDocument<any>(SETTINGS, 'default')
  ]);
  const gifts = Array.isArray(settings?.gifts) ? settings.gifts : [{ marksRequired: 5 }, { marksRequired: 10 }, { marksRequired: 15 }];
  return {
    config: normalizeWhatsAppConfig(rawConfig),
    context: {
      cycleDays: Number(settings?.cycleDays) || 7,
      graceDays: settings?.graceDays == null ? 2 : Number(settings.graceDays) || 0,
      prizeMarks: gifts.map((gift: any) => Number(gift?.marksRequired)).filter((mark: number) => mark > 0)
    }
  };
}

/** Actualiza la fecha de pago de PayJoy antes de avisar, para no cobrar a quien ya pagó. */
async function refreshPayJoy(customers: Customer[], deadline: number): Promise<Set<string>> {
  const fresh = new Set<string>();
  const keys = payjoyKeys();
  if (!keys.length) return fresh;
  const targets = customers.filter((row) => row.platform === 'PAYJOY' && /^\d{15,16}$/.test(String(row.imei || '').replace(/\D/g, '')));
  for (let offset = 0; offset < targets.length && Date.now() < deadline; offset += 10) {
    const chunk = targets.slice(offset, offset + 10);
    const locators = chunk.map((row) => String(row.imei).replace(/\D/g, '')).filter(isPayJoyLocator);
    const results = await lookupPayJoyAccounts(keys, locators);
    await Promise.all(
      chunk.map(async (row, index) => {
        const result = results[index];
        if (!result || result.ok === false) return;
        const { account } = result;
        if (account.imei && account.imei !== locators[index]) return;
        const check = {
          balance: account.balance,
          validThrough: account.validThrough ? new Date(account.validThrough).toISOString() : null,
          at: new Date().toISOString()
        };
        row.payjoyCheck = check;
        fresh.add(row.barcodeId);
        await patchDocument(CUSTOMERS, row.id, { payjoyCheck: check });
      })
    );
  }
  return fresh;
}

function reminderMessage(reminder: Reminder, day: string, sentBy: string): LoyaltyMessage {
  const now = new Date().toISOString();
  return {
    id: reminder.id,
    barcodeId: reminder.barcodeId,
    customerName: reminder.customerName,
    phone: reminder.phone,
    branchId: reminder.branchId,
    kind: reminder.kind,
    direction: 'out',
    day,
    text: reminder.text,
    status: 'queued',
    sentBy,
    createdAt: now,
    updatedAt: now
  };
}

async function runReminders(sentBy: string, only?: string): Promise<WhatsAppRun> {
  const started = Date.now();
  const now = new Date();
  const day = sonoraDay(now);
  const run: WhatsAppRun = { sent: 0, failed: 0, skipped: 0, pending: 0, note: '' };
  const hour = sonoraHour(now);
  if (hour < 9 || hour >= 20) return { ...run, note: 'Los recordatorios solo se envían de 9:00 a 20:00, hora de Sonora.' };

  const { config: cfg, context } = await loadContext();
  const all = await queryDocuments<Customer>(CUSTOMERS, { fields: CUSTOMER_FIELDS });
  const eligible = all.filter(
    (row) => row.status === 'activo' && hasConsent(row) && cfg.platforms.includes(row.platform as 'PAYJOY') && (!only || row.barcodeId === only)
  );

  const usesPayJoy = cfg.platforms.includes('PAYJOY');
  const fresh = usesPayJoy ? await refreshPayJoy(eligible, started + 20_000) : new Set<string>();
  const ready = eligible.filter((row) => row.platform !== 'PAYJOY' || fresh.has(row.barcodeId));
  run.skipped = eligible.length - ready.length;
  if (run.skipped) run.note = `${run.skipped} clientes de PayJoy se omitieron porque no se pudo confirmar su saldo.`;

  const today = await queryDocuments<LoyaltyMessage>(MESSAGES, { where: ['day', 'EQUAL', day], fields: ['direction', 'phone', 'status', 'kind'] });
  const outbound = today.filter((row) => row.direction === 'out' && row.kind !== 'reply' && row.kind !== 'test');
  const contacted = new Set(outbound.map((row) => row.phone));
  let remaining = Math.max(0, cfg.dailyLimit - outbound.length);

  const reminders = buildReminders(ready, cfg, context, day).filter((row) => !contacted.has(row.phone));
  let index = 0;
  const worker = async () => {
    while (index < reminders.length) {
      if (remaining <= 0 || Date.now() - started > BUDGET_MS) return;
      const reminder = reminders[index];
      index += 1;
      const template = cfg.rules[reminder.kind].template;
      if (!template) {
        run.skipped += 1;
        continue;
      }
      remaining -= 1;
      const sent = await deliver(reminderMessage(reminder, day, sentBy), templatePayload(reminder.phone, template, cfg.language, reminder.params));
      if (!sent) {
        remaining += 1;
        continue;
      }
      if (sent.status === 'sent') run.sent += 1;
      else run.failed += 1;
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  run.pending = reminders.length - index;
  if (run.pending && !run.note) run.note = remaining <= 0 ? 'Se alcanzó el tope diario.' : 'Quedaron mensajes pendientes para el siguiente envío.';
  if (!only) await patchDocument(SETTINGS, 'whatsapp', { lastRunAt: new Date().toISOString(), lastRun: run });
  return run;
}

function isCron(req: IncomingMessage): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const given = Buffer.from(String(req.headers.authorization || ''));
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export default async function handler(req: IncomingMessage & { body?: unknown }, res: ServerResponse) {
  try {
    if (req.method === 'GET' && isCron(req)) {
      if (!metaReady() || !(await firebaseReady(req))) return send(res, 200, { skipped: 'WhatsApp sin configurar.' });
      const cfg = normalizeWhatsAppConfig(await getDocument<WhatsAppConfig>(SETTINGS, 'whatsapp'));
      if (!cfg.autoSend) return send(res, 200, { skipped: 'Envío automático apagado.' });
      return send(res, 200, await runReminders('Automático'));
    }

    const admin = await adminFromRequest(req);
    if (admin.status !== 200) return send(res, admin.status, { error: admin.error });
    if (req.method === 'GET') return send(res, 200, serverStatus(await firebaseReady(req)));
    if (req.method !== 'POST') return send(res, 405, { error: 'Método no permitido.' });
    if (!metaReady() || !(await firebaseReady(req))) return send(res, 503, { error: 'Falta configurar WhatsApp en el servidor.' });

    let body: Record<string, unknown>;
    try {
      body = await readBody(req);
    } catch {
      return send(res, 400, { error: 'Solicitud inválida.' });
    }
    const user = admin.user || 'admin';
    const action = String(body.action || '');

    if (action === 'run') return send(res, 200, await runReminders(user));
    if (action === 'send') {
      const barcodeId = String(body.barcodeId || '');
      if (!/^CRD-\d{6,12}$/.test(barcodeId)) return send(res, 400, { error: 'Cliente inválido.' });
      return send(res, 200, await runReminders(user, barcodeId));
    }

    if (action === 'test') {
      const phone = whatsappPhone({ phone: String(body.phone || '') });
      const kind = String(body.kind || '') as ReminderKind;
      if (!phone || !REMINDER_KINDS.includes(kind)) return send(res, 400, { error: 'Escribe un número de 10 dígitos.' });
      const { config: cfg } = await loadContext();
      const rule = cfg.rules[kind];
      if (!rule.template) return send(res, 400, { error: 'Falta el nombre de la plantilla.' });
      const params = ['Cliente', '$250.00', '1 de enero'];
      const now = new Date().toISOString();
      const message = await deliver(
        {
          id: `test_${randomUUID()}`, barcodeId: '', customerName: 'Prueba', phone, branchId: 'all', kind: 'test', direction: 'out',
          day: sonoraDay(now), text: renderReminder(rule.text, params), status: 'queued', sentBy: user, createdAt: now, updatedAt: now
        },
        templatePayload(phone, rule.template, cfg.language, params)
      );
      return send(res, 200, { message });
    }

    if (action === 'reply') {
      const phone = whatsappPhone({ phone: String(body.phone || '') });
      const text = String(body.text || '').trim().slice(0, 1000);
      if (!phone || !text) return send(res, 400, { error: 'Escribe la respuesta.' });
      const history = await queryDocuments<LoyaltyMessage>(MESSAGES, { where: ['phone', 'EQUAL', phone] });
      const inbound = history.filter((row) => row.direction === 'in').sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
      if (!inbound || Date.now() - Date.parse(inbound.createdAt) > 24 * 3_600_000) {
        return send(res, 400, { error: 'Solo se puede responder dentro de las 24 horas siguientes al último mensaje del cliente.' });
      }
      const now = new Date().toISOString();
      const message = await deliver(
        {
          id: `reply_${randomUUID()}`, barcodeId: inbound.barcodeId, customerName: inbound.customerName, phone, branchId: inbound.branchId,
          kind: 'reply', direction: 'out', day: sonoraDay(now), text, status: 'queued', sentBy: user, createdAt: now, updatedAt: now
        },
        { to: `52${phone}`, type: 'text', text: { body: text } }
      );
      return send(res, 200, { message });
    }

    return send(res, 400, { error: 'Acción desconocida.' });
  } catch (err) {
    return send(res, 500, { error: err instanceof Error ? err.message : 'No se pudo completar la acción.' });
  }
}
