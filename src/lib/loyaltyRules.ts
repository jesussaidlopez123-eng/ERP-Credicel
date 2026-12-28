import { addCashDays, safeDateIsoKey, todayCashDateKey } from './dateUtils';

export type LoyaltyPlatform = 'PAYJOY' | 'KREDIYA';
export type LoyaltyLateDecision = 'KEEP' | 'RESET';

export type LoyaltyGiftTier = {
  slot: number;
  name: string;
  description: string;
  marksRequired: number | null;
};

export type LoyaltySettings = {
  cycleDays: number;
  graceDays: number;
  nextCardSequence: number;
  gifts: LoyaltyGiftTier[];
};

export type LoyaltyCustomer = {
  id: string;
  barcodeId: string;
  fullName: string;
  phone: string;
  /** WhatsApp de 10 dígitos. En altas nuevas coincide con phone. */
  whatsapp?: string;
  platform: LoyaltyPlatform;
  model: string;
  imei: string;
  tagCurp: string;
  address?: string;
  /** La venta ya creó la ficha; falta escanear el código CRD. */
  cardPending?: boolean;
  originTicketId?: string;
  inePhotoDataUrl?: string;
  installmentAmount: number;
  totalWeeks: number;
  currentStreak: number;
  paidInstallments: number;
  status: 'activo' | 'cerrado';
  branchId: string;
  branchName: string;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
  lastPaymentAt?: string;
  lastPaymentBy?: string;
  lastPaymentOnTime?: boolean;
  /** Estado leído de PayJoy por la sincronización de abonos externos. */
  payjoy?: LoyaltyPayJoyState;
  /** Última consulta de saldo y vencimiento en PayJoy. */
  payjoyCheck?: { balance: number | null; validThrough: string | null; at: string };
  whatsappConsent?: boolean;
  whatsappConsentAt?: string;
  whatsappOptOutAt?: string;
};

export type LoyaltyPayJoyState = {
  /** Milisegundos del último abono de PayJoy ya revisado. */
  cursorMs: number;
  /** Abonos revisados en ese mismo milisegundo. */
  cursorKeys: string[];
  balance: number | null;
  validThrough: string | null;
  financeOrderId: string;
  /** Saldo de abonos parciales que todavía no completan una semana. */
  carry: number;
  /** Abonos de sucursal que ya se cruzaron con uno de PayJoy. */
  matched: string[];
};

export type LoyaltyPayment = {
  id: string;
  customerId: string;
  barcodeId: string;
  amount: number;
  paymentDate: string;
  isOnTime: boolean;
  streakCountAfterPayment: number;
  notes: string;
  receivedByName: string;
  branchId: string;
  branchName: string;
  source?: 'payjoy';
};

export const PAYJOY_OPERATOR = 'PayJoy (OXXO o transferencia)';

export type LoyaltyReward = {
  id: string;
  customerId: string;
  barcodeId: string;
  customerName: string;
  rewardName: string;
  status: 'pendiente' | 'entregado';
  unlockedAt: string;
  deliveredAt?: string;
  giftSlot: number;
  marksRequired: number;
  unlockedByName: string;
  branchId: string;
  branchName: string;
  photoDataUrl?: string;
  photoUploadedAt?: string;
};

export const DEFAULT_LOYALTY_GIFTS: LoyaltyGiftTier[] = [
  { slot: 1, name: 'Regalo 1', description: '', marksRequired: 5 },
  { slot: 2, name: 'Regalo 2', description: '', marksRequired: 10 },
  { slot: 3, name: 'Regalo 3', description: '', marksRequired: 15 }
];

export function defaultLoyaltySettings(): LoyaltySettings {
  return {
    cycleDays: 7,
    graceDays: 2,
    nextCardSequence: 1,
    gifts: DEFAULT_LOYALTY_GIFTS.map((gift) => ({ ...gift }))
  };
}

export function normalizeLoyaltySettings(raw?: Partial<LoyaltySettings> | null): LoyaltySettings {
  const base = defaultLoyaltySettings();
  const cycleDays = Math.max(1, Math.round(Number(raw?.cycleDays) || base.cycleDays));
  const graceDays = Math.max(0, Math.round(Number(raw?.graceDays) || 0));
  const nextCardSequence = Math.max(1, Math.round(Number(raw?.nextCardSequence) || 1));
  const incoming = Array.isArray(raw?.gifts) ? raw!.gifts : [];
  const gifts = base.gifts.map((fallback) => {
    const found = incoming.find((gift) => Number(gift?.slot) === fallback.slot);
    if (!found) return fallback;
    const marks = found.marksRequired == null || found.marksRequired === ('' as unknown) ? null : Number(found.marksRequired);
    return {
      slot: fallback.slot,
      name: String(found.name || fallback.name).trim() || fallback.name,
      description: String(found.description || '').trim(),
      marksRequired: marks != null && Number.isFinite(marks) && marks > 0 ? Math.round(marks) : null
    };
  });
  return { cycleDays, graceDays, nextCardSequence, gifts };
}

export function activeGiftTiers(settings: LoyaltySettings): Array<LoyaltyGiftTier & { marksRequired: number }> {
  return settings.gifts
    .filter((gift): gift is LoyaltyGiftTier & { marksRequired: number } => gift.marksRequired != null && gift.marksRequired > 0)
    .sort((a, b) => a.marksRequired - b.marksRequired || a.slot - b.slot);
}

export function giftDisplayName(tier: { name: string; description: string; slot: number }): string {
  const name = tier.name.trim() || `Regalo ${tier.slot}`;
  const description = tier.description.trim();
  return description ? `${name}: ${description}` : name;
}

export function nextGiftThreshold(streak: number, settings: LoyaltySettings): number | null {
  const active = activeGiftTiers(settings);
  if (active.length === 0) return null;
  const next = active.find((tier) => tier.marksRequired > streak);
  return next?.marksRequired ?? active[active.length - 1]?.marksRequired ?? null;
}

export function maxGiftThreshold(settings: LoyaltySettings): number | null {
  const active = activeGiftTiers(settings);
  if (active.length === 0) return null;
  return Math.max(...active.map((tier) => tier.marksRequired));
}

export type PunctualityResult = {
  isOnTime: boolean;
  dueKey: string;
  deadlineKey: string;
  cycleDays: number;
  graceDays: number;
  hasAnchor: boolean;
};

export function evaluatePunctuality(
  now: Date,
  settings: Pick<LoyaltySettings, 'cycleDays' | 'graceDays'>,
  anchorPaymentAt: string | null | undefined
): PunctualityResult {
  const cycleDays = Math.max(1, settings.cycleDays);
  const graceDays = Math.max(0, settings.graceDays);
  const today = todayCashDateKeyFrom(now);
  const anchor = anchorPaymentAt ? safeDateIsoKey(anchorPaymentAt) : '';
  if (!anchor) {
    return {
      isOnTime: true,
      dueKey: addCashDays(today, cycleDays),
      deadlineKey: addCashDays(today, cycleDays + graceDays),
      cycleDays,
      graceDays,
      hasAnchor: false
    };
  }
  const deadlineKey = addCashDays(anchor, cycleDays + graceDays);
  return {
    isOnTime: today <= deadlineKey,
    dueKey: addCashDays(anchor, cycleDays),
    deadlineKey,
    cycleDays,
    graceDays,
    hasAnchor: true
  };
}

export function punctualityLabel(result: PunctualityResult): string {
  if (!result.hasAnchor) {
    return `Primer abono · fija el ciclo de ${result.cycleDays}+${result.graceDays} días`;
  }
  if (result.isOnTime) return `Puntual · tienes hasta el ${formatDayKey(result.deadlineKey)}`;
  return `Tardío · la fecha límite era el ${formatDayKey(result.deadlineKey)}`;
}

export function delayedWeeks(params: {
  now?: Date;
  createdAt: string;
  lastPaymentAt?: string | null;
  cycleDays?: number;
  status?: LoyaltyCustomer['status'];
}): number {
  if (params.status === 'cerrado') return 0;
  const cycleDays = Math.max(1, params.cycleDays ?? 7);
  const today = todayCashDateKeyFrom(params.now ?? new Date());
  const anchor = safeDateIsoKey(params.lastPaymentAt || params.createdAt);
  if (!anchor) return 0;
  let missed = 0;
  for (let week = 1; week <= 520; week += 1) {
    const due = addCashDays(anchor, cycleDays * week);
    if (due < today) missed += 1;
    else break;
  }
  return missed;
}

export function paidToday(lastPaymentAt: string | undefined, now: Date = new Date()): boolean {
  if (!lastPaymentAt) return false;
  return safeDateIsoKey(lastPaymentAt) === todayCashDateKeyFrom(now);
}

export type AttendanceApplyResult =
  | {
      ok: true;
      customer: LoyaltyCustomer;
      payment: Omit<LoyaltyPayment, 'id'>;
      reward: Omit<LoyaltyReward, 'id'> | null;
      streakReset: boolean;
    }
  | { ok: false; error: string; needsLateDecision?: boolean; needsDuplicateConfirm?: boolean };

export function applyLoyaltyAttendance(params: {
  customer: LoyaltyCustomer;
  settings: LoyaltySettings;
  now?: Date;
  lateDecision?: LoyaltyLateDecision;
  allowDuplicateToday?: boolean;
  operatorName: string;
  branchId: string;
  branchName: string;
}): AttendanceApplyResult {
  const now = params.now ?? new Date();
  const customer = params.customer;
  if (customer.status !== 'activo') {
    return { ok: false, error: 'Este crédito ya no está activo.' };
  }
  if (
    !params.allowDuplicateToday &&
    customer.lastPaymentBy === PAYJOY_OPERATOR &&
    customer.lastPaymentAt &&
    Math.abs(now.getTime() - new Date(customer.lastPaymentAt).getTime()) < 36 * 60 * 60 * 1000
  ) {
    return {
      ok: false,
      needsDuplicateConfirm: true,
      error: 'PayJoy ya registró un abono de este cliente en las últimas horas. Confirma solo si es otro pago.'
    };
  }
  const punctuality = evaluatePunctuality(now, params.settings, customer.lastPaymentAt || null);
  if (!punctuality.isOnTime && !params.lateDecision) {
    return { ok: false, needsLateDecision: true, error: 'El abono es tardío. Elige si conservas o reinicias la racha.' };
  }
  if (!params.allowDuplicateToday && paidToday(customer.lastPaymentAt, now)) {
    const who = customer.lastPaymentBy ? ` (${customer.lastPaymentBy})` : '';
    return {
      ok: false,
      needsDuplicateConfirm: true,
      error: `Ya hay un abono registrado hoy${who}. Confirma para registrar otro.`
    };
  }

  let streak = customer.currentStreak || 0;
  let reward: Omit<LoyaltyReward, 'id'> | null = null;
  let streakReset = false;
  let notes: string;

  if (punctuality.isOnTime) {
    streak += 1;
    notes = 'Abono puntual';
    const unlocked = activeGiftTiers(params.settings).find((tier) => tier.marksRequired === streak);
    if (unlocked) {
      reward = {
        customerId: customer.id,
        barcodeId: customer.barcodeId,
        customerName: customer.fullName,
        rewardName: giftDisplayName(unlocked),
        status: 'pendiente',
        unlockedAt: now.toISOString(),
        giftSlot: unlocked.slot,
        marksRequired: unlocked.marksRequired,
        unlockedByName: params.operatorName,
        branchId: params.branchId,
        branchName: params.branchName
      };
      notes = `Abono puntual · ${reward.rewardName} desbloqueado`;
    }
    const maxMarks = maxGiftThreshold(params.settings);
    if (maxMarks != null && streak >= maxMarks) {
      streak = 0;
      streakReset = true;
      if (reward) notes = `${notes} · racha reiniciada`;
    }
  } else if (params.lateDecision === 'RESET') {
    streak = 0;
    notes = 'Abono tardío · racha reiniciada';
  } else {
    notes = 'Abono tardío · racha conservada (sin incremento)';
  }

  const paymentDate = now.toISOString();
  const nextCustomer: LoyaltyCustomer = {
    ...customer,
    currentStreak: streak,
    paidInstallments: (customer.paidInstallments || 0) + 1,
    lastPaymentAt: paymentDate,
    lastPaymentBy: params.operatorName,
    lastPaymentOnTime: punctuality.isOnTime,
    updatedAt: paymentDate
  };

  return {
    ok: true,
    customer: nextCustomer,
    reward,
    streakReset,
    payment: {
      customerId: customer.id,
      barcodeId: customer.barcodeId,
      amount: customer.installmentAmount,
      paymentDate,
      isOnTime: punctuality.isOnTime,
      streakCountAfterPayment: streak,
      notes,
      receivedByName: params.operatorName,
      branchId: params.branchId,
      branchName: params.branchName
    }
  };
}

function todayCashDateKeyFrom(now: Date): string {
  return safeDateIsoKey(now.toISOString()) || todayCashDateKey();
}

function formatDayKey(dateKey: string): string {
  const [year, month, day] = dateKey.split('-').map(Number);
  if (!year || !month || !day) return dateKey;
  return new Intl.DateTimeFormat('es-MX', { dateStyle: 'long', timeZone: 'UTC' }).format(
    new Date(Date.UTC(year, month - 1, day))
  );
}
