// Reglas de los recordatorios de WhatsApp. Sin dependencias: lo usan el navegador y el servidor.

export type ReminderKind = 'before' | 'due' | 'late' | 'prize';
export const REMINDER_KINDS: ReminderKind[] = ['before', 'due', 'late', 'prize'];

export const REMINDER_LABELS: Record<ReminderKind, string> = {
  before: 'Un día antes',
  due: 'Día del pago',
  late: 'Pago atrasado',
  prize: 'Cerca del premio'
};

export type ReminderRule = { enabled: boolean; template: string; text: string };

export type WhatsAppConfig = {
  autoSend: boolean;
  dailyLimit: number;
  language: string;
  platforms: ('PAYJOY' | 'KREDIYA')[];
  maxLate: number;
  rules: Record<ReminderKind, ReminderRule>;
  lastRunAt?: string;
  lastRun?: WhatsAppRun;
};

export type WhatsAppRun = { sent: number; failed: number; skipped: number; pending: number; note?: string };

export type MessageStatus = 'queued' | 'sent' | 'delivered' | 'read' | 'failed' | 'manual' | 'received' | 'unknown';

export type LoyaltyMessage = {
  id: string;
  barcodeId: string;
  customerName: string;
  phone: string;
  branchId: string;
  kind: ReminderKind | 'reply' | 'inbound' | 'test';
  direction: 'out' | 'in';
  day: string;
  text: string;
  status: MessageStatus;
  waId?: string;
  error?: string;
  sentBy: string;
  createdAt: string;
  updatedAt: string;
};

export type ReminderCustomer = {
  id?: string;
  barcodeId: string;
  fullName: string;
  phone?: string;
  whatsapp?: string;
  platform: string;
  installmentAmount: number;
  totalWeeks?: number;
  currentStreak?: number;
  paidInstallments?: number;
  status: string;
  cardPending?: boolean;
  branchId: string;
  branchName?: string;
  createdAt: string;
  lastPaymentAt?: string;
  whatsappConsent?: boolean;
  whatsappOptOutAt?: string;
  payjoy?: { balance: number | null; validThrough: string | null };
  payjoyCheck?: { balance: number | null; validThrough: string | null; at: string };
};

export type Reminder = {
  id: string;
  barcodeId: string;
  customerName: string;
  phone: string;
  branchId: string;
  branchName: string;
  kind: ReminderKind;
  dueDay: string;
  params: [string, string, string];
  text: string;
  consent: boolean;
};

const DEFAULT_RULES: Record<ReminderKind, ReminderRule> = {
  before: {
    enabled: true,
    template: 'recordatorio_abono',
    text: 'Hola {{1}}, te recordamos que tu abono de {{2}} vence el {{3}}. Gracias por tu preferencia en CREDICEL.'
  },
  due: {
    enabled: true,
    template: 'abono_hoy',
    text: 'Hola {{1}}, hoy {{3}} vence tu abono de {{2}}. Si ya pagaste, ignora este mensaje. CREDICEL.'
  },
  late: {
    enabled: true,
    template: 'abono_pendiente',
    text: 'Hola {{1}}, tu abono de {{2}} con fecha {{3}} aparece pendiente. Si ya pagaste o necesitas ayuda, respóndenos. CREDICEL.'
  },
  prize: {
    enabled: false,
    template: 'cerca_del_premio',
    text: 'Hola {{1}}, con tu próximo abono puntual de {{2}}, que vence el {{3}}, ganas un premio en CREDICEL.'
  }
};

export function defaultWhatsAppConfig(): WhatsAppConfig {
  return {
    autoSend: false,
    dailyLimit: 200,
    language: 'es_MX',
    platforms: ['PAYJOY'],
    maxLate: 3,
    rules: Object.fromEntries(REMINDER_KINDS.map((kind) => [kind, { ...DEFAULT_RULES[kind] }])) as Record<ReminderKind, ReminderRule>
  };
}

export function normalizeWhatsAppConfig(raw: Partial<WhatsAppConfig> | null | undefined): WhatsAppConfig {
  const base = defaultWhatsAppConfig();
  const rules = { ...base.rules };
  for (const kind of REMINDER_KINDS) {
    const rule = raw?.rules?.[kind];
    if (!rule) continue;
    rules[kind] = {
      enabled: rule.enabled === true,
      template: String(rule.template || '').trim().toLowerCase().replace(/[^a-z0-9_]/g, ''),
      text: String(rule.text || '').trim() || base.rules[kind].text
    };
  }
  const limit = Math.round(Number(raw?.dailyLimit));
  const maxLate = Math.round(Number(raw?.maxLate));
  return {
    ...raw,
    autoSend: raw?.autoSend === true,
    dailyLimit: Number.isFinite(limit) && limit > 0 ? Math.min(limit, 2000) : base.dailyLimit,
    language: String(raw?.language || base.language).trim() || base.language,
    platforms: Array.isArray(raw?.platforms)
      ? raw!.platforms.filter((item) => item === 'PAYJOY' || item === 'KREDIYA')
      : base.platforms,
    maxLate: Number.isFinite(maxLate) && maxLate >= 1 ? Math.min(maxLate, 8) : base.maxLate,
    rules
  };
}

const DAY = 86_400_000;
const OFFSET = 7 * 3_600_000;

/** Día en hora de Sonora (UTC-7, sin horario de verano). */
export function sonoraDay(value: string | number | Date | null | undefined): string {
  if (value == null || value === '') return '';
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const ms = new Date(value).getTime();
  return Number.isFinite(ms) ? new Date(ms - OFFSET).toISOString().slice(0, 10) : '';
}

export function sonoraHour(now: Date): number {
  return new Date(now.getTime() - OFFSET).getUTCHours();
}

export function addDays(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
}

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY);
}

export function whatsappPhone(customer: Pick<ReminderCustomer, 'whatsapp' | 'phone'>): string {
  const digits = String(customer.whatsapp || customer.phone || '').replace(/\D/g, '');
  return digits.length >= 10 ? digits.slice(-10) : '';
}

export function hasConsent(customer: ReminderCustomer): boolean {
  return customer.whatsappConsent === true && !customer.whatsappOptOutAt;
}

export function payjoyStatus(customer: ReminderCustomer) {
  return customer.payjoyCheck || customer.payjoy || null;
}

export function dueDayOf(customer: ReminderCustomer, cycleDays: number): string {
  const status = customer.platform === 'PAYJOY' ? payjoyStatus(customer) : null;
  const external = sonoraDay(status?.validThrough);
  const anchor = sonoraDay(customer.lastPaymentAt || customer.createdAt);
  const local = anchor ? addDays(anchor, cycleDays) : '';
  if (!external) return local;
  // Un abono recién marcado en sucursal puede tardar en verse en PayJoy.
  const last = sonoraDay(customer.lastPaymentAt);
  if (last && last >= external) return local;
  return external;
}

export function renderReminder(text: string, params: readonly string[]): string {
  return text.replace(/\{\{\s*(\d)\s*\}\}/g, (match, index) => params[Number(index) - 1] ?? match);
}

function firstName(fullName: string): string {
  const first = String(fullName || '').trim().split(/\s+/)[0] || 'cliente';
  return first.charAt(0).toUpperCase() + first.slice(1).toLowerCase();
}

function money(value: number): string {
  return `$${Number(value || 0).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function longDay(day: string): string {
  return new Intl.DateTimeFormat('es-MX', { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`${day}T12:00:00Z`));
}

export type ReminderContext = { cycleDays: number; graceDays: number; prizeMarks: number[] };

export function reminderFor(
  customer: ReminderCustomer,
  config: WhatsAppConfig,
  context: ReminderContext,
  today: string
): Reminder | null {
  if (customer.status !== 'activo' || customer.cardPending || !customer.barcodeId) return null;
  if (!config.platforms.includes(customer.platform as 'PAYJOY')) return null;
  if (customer.whatsappOptOutAt) return null;
  if (!(customer.installmentAmount > 0)) return null;
  if (customer.totalWeeks && (customer.paidInstallments || 0) >= customer.totalWeeks) return null;
  if (customer.platform === 'PAYJOY' && payjoyStatus(customer)?.balance === 0) return null;
  const phone = whatsappPhone(customer);
  if (!phone) return null;
  if (sonoraDay(customer.lastPaymentAt) === today) return null;

  const cycle = Math.max(1, context.cycleDays || 7);
  const dueDay = dueDayOf(customer, cycle);
  if (!dueDay) return null;
  const offset = daysBetween(dueDay, today);
  const lateStart = Math.max(0, context.graceDays || 0) + 1;

  let kind: ReminderKind | null = null;
  let slot = '';
  if (offset === -1) {
    const nearPrize = context.prizeMarks.includes((customer.currentStreak || 0) + 1);
    kind = nearPrize && config.rules.prize.enabled ? 'prize' : config.rules.before.enabled ? 'before' : null;
  } else if (offset === 0) {
    kind = config.rules.due.enabled ? 'due' : null;
  } else if (offset >= lateStart && config.rules.late.enabled) {
    const round = Math.floor((offset - lateStart) / 7);
    if (round < config.maxLate) {
      kind = 'late';
      slot = `_${round + 1}`;
    }
  }
  if (!kind) return null;

  const params: [string, string, string] = [firstName(customer.fullName), money(customer.installmentAmount), longDay(dueDay)];
  return {
    id: `${customer.barcodeId}_${kind}_${dueDay}${slot}`,
    barcodeId: customer.barcodeId,
    customerName: customer.fullName,
    phone,
    branchId: customer.branchId,
    branchName: customer.branchName || '',
    kind,
    dueDay,
    params,
    text: renderReminder(config.rules[kind].text, params),
    consent: hasConsent(customer)
  };
}

export function buildReminders(customers: ReminderCustomer[], config: WhatsAppConfig, context: ReminderContext, today: string): Reminder[] {
  const seen = new Set<string>();
  const rows: Reminder[] = [];
  for (const customer of customers) {
    const reminder = reminderFor(customer, config, context, today);
    // Un mismo teléfono recibe un solo aviso al día.
    if (!reminder || seen.has(reminder.phone)) continue;
    seen.add(reminder.phone);
    rows.push(reminder);
  }
  return rows;
}

export function isOptOutText(text: string): boolean {
  return /^(baja|stop|cancelar|no m[aá]s|ya no|darme de baja)[.!\s]*$/i.test(text.trim());
}

const RANK: Record<string, number> = { queued: 0, unknown: 0, sent: 1, delivered: 2, read: 3, failed: 4 };

export function nextStatus(current: MessageStatus, incoming: MessageStatus): MessageStatus {
  if (current === 'read' && incoming === 'failed') return current;
  return (RANK[incoming] ?? -1) >= (RANK[current] ?? -1) ? incoming : current;
}

export const STATUS_LABELS: Record<MessageStatus, string> = {
  queued: 'Enviando',
  sent: 'Enviado',
  delivered: 'Entregado',
  read: 'Leído',
  failed: 'Falló',
  manual: 'Enviado a mano',
  received: 'Recibido',
  unknown: 'Sin confirmar'
};
