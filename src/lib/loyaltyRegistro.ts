import { safeDateIsoKey } from './dateUtils';
import { parseLoyaltyBarcode } from './loyaltyBarcode';
import { loyaltyPlaceFromAlta } from './loyaltyImport';
import {
  activeGiftTiers,
  delayedWeeks,
  type LoyaltyCustomer,
  type LoyaltyPayment,
  type LoyaltyReward,
  type LoyaltySettings
} from './loyaltyRules';

export type RegistroFilters = {
  query: string;
  place: string;
  platform: string;
  weeks: string;
  createdBy: string;
  createdBy2: string;
};

export function loyaltyPlace(row: LoyaltyCustomer): { branchId: string; branchName: string } {
  return (
    loyaltyPlaceFromAlta(row.branchId) ||
    loyaltyPlaceFromAlta(row.branchName) ||
    loyaltyPlaceFromAlta(row.createdByName) || { branchId: row.branchId, branchName: row.branchName || 'Sin dato' }
  );
}

export function loyaltyAltaUser(row: LoyaltyCustomer): string {
  return String(row.createdByName || '').trim() || 'Sin dato';
}

export function loyaltyStatusLabel(status: LoyaltyCustomer['status']): string {
  return status === 'cerrado' ? 'Cerrado' : 'Activo';
}

export function loyaltyDelay(row: LoyaltyCustomer, settings: Pick<LoyaltySettings, 'cycleDays'>, now?: Date): number {
  return delayedWeeks({ now, createdAt: row.createdAt, lastPaymentAt: row.lastPaymentAt, cycleDays: settings.cycleDays, status: row.status });
}

export function filterLoyaltyRegistro(customers: LoyaltyCustomer[], filters: RegistroFilters): LoyaltyCustomer[] {
  const needle = filters.query.trim().toLowerCase();
  const scanned = needle ? parseLoyaltyBarcode(filters.query) : null;
  const users = [filters.createdBy, filters.createdBy2].filter(Boolean);
  return customers.filter((row) => {
    if (filters.place && loyaltyPlace(row).branchId !== filters.place) return false;
    if (filters.platform && row.platform !== filters.platform) return false;
    if (filters.weeks === 'none' ? row.totalWeeks > 0 : filters.weeks && String(row.totalWeeks) !== filters.weeks) return false;
    if (users.length && !users.includes(loyaltyAltaUser(row))) return false;
    if (!needle) return true;
    if (scanned?.ok && row.barcodeId === scanned.barcodeId) return true;
    return [row.barcodeId, row.fullName, row.phone, row.whatsapp, row.address, row.platform, row.model, row.imei, row.tagCurp, row.branchName, row.createdByName]
      .join(' ')
      .toLowerCase()
      .includes(needle);
  });
}

export function rewardsByCustomer(rewards: LoyaltyReward[]): Map<string, LoyaltyReward[]> {
  const map = new Map<string, LoyaltyReward[]>();
  for (const reward of rewards) {
    const list = map.get(reward.barcodeId);
    if (list) list.push(reward);
    else map.set(reward.barcodeId, [reward]);
  }
  return map;
}

export function loyaltyRegistroSheet(rows: LoyaltyCustomer[], rewards: LoyaltyReward[], settings: Pick<LoyaltySettings, 'cycleDays'>) {
  const byCustomer = rewardsByCustomer(rewards);
  return [
    [
      'Código', 'Nombre', 'WhatsApp', 'Dirección', 'TAG/CURP', 'Plataforma', 'Modelo', 'IMEI', 'Monto de abono',
      'Semanas totales', 'Racha', 'Abonos totales', 'Semanas atrasadas', 'Sucursal', 'Usuario de alta', 'Fecha de alta',
      'Último abono', 'Estado crédito', 'Regalos ganados', 'Regalos pendientes', 'Nombres de regalos'
    ],
    ...rows.map((row) => {
      const own = byCustomer.get(row.barcodeId) || [];
      return [
        row.barcodeId,
        row.fullName,
        row.whatsapp || row.phone || '',
        row.address || '',
        row.tagCurp || '',
        row.platform,
        row.model || '',
        row.imei || '',
        row.installmentAmount,
        row.totalWeeks || '',
        row.currentStreak || 0,
        row.paidInstallments || 0,
        loyaltyDelay(row, settings),
        loyaltyPlace(row).branchName,
        loyaltyAltaUser(row),
        safeDateIsoKey(row.createdAt),
        safeDateIsoKey(row.lastPaymentAt),
        loyaltyStatusLabel(row.status),
        own.length,
        own.filter((reward) => reward.status === 'pendiente').length,
        own.map((reward) => reward.rewardName).join(', ')
      ];
    })
  ];
}

export function loyaltyDashboard(params: {
  customers: LoyaltyCustomer[];
  rewards: LoyaltyReward[];
  payments: LoyaltyPayment[];
  settings: LoyaltySettings;
  today: string;
  place?: string;
}) {
  const { settings, today, place } = params;
  const customers = place ? params.customers.filter((row) => loyaltyPlace(row).branchId === place) : params.customers;
  const ids = new Set(customers.map((row) => row.barcodeId));
  const rewards = place ? params.rewards.filter((row) => ids.has(row.barcodeId)) : params.rewards;
  const payments = params.payments.filter((row) => safeDateIsoKey(row.paymentDate) === today && (!place || ids.has(row.barcodeId)));
  const active = customers.filter((row) => row.status === 'activo');
  const tiers = activeGiftTiers(settings);
  const near = active
    .map((customer) => ({ customer, tier: tiers.find((tier) => tier.marksRequired === (customer.currentStreak || 0) + 1) }))
    .filter((item): item is { customer: LoyaltyCustomer; tier: (typeof tiers)[number] } => Boolean(item.tier));
  const pending = rewards.filter((row) => row.status === 'pendiente');
  return {
    payments,
    onTime: payments.filter((row) => row.isOnTime).length,
    pendingRewards: pending.length,
    pendingPhotos: pending.filter((row) => !row.photoDataUrl).length,
    activeCredits: active.length,
    delayed: active.filter((row) => loyaltyDelay(row, settings) > 0).length,
    near
  };
}
