import type { CorteXRecord, Expense, Product, RepairRecord, SaleTicket } from '../types';
import { hasCashTill, normalizeBranchId } from '../data/initialBranches';
import { accessoryStockAt } from './accessoryInventory';
import { safeDateIsoKey } from './dateUtils';
import { imeisAtBranch, isCancelledSaleTicket, isEquipmentProduct } from './imeiInventory';
import { money } from './ids';
import { classifyExecutiveItem } from './saleClassification';
import { CASH_TIME_ZONE } from './shiftHours';

export type OpsRange = 7 | 14 | 30;

export type DayPoint = { day: string; label: string; total: number; tickets: number };
export type HourPoint = { hour: string; tickets: number };
export type NameAmount = { name: string; total: number; qty: number };
export type RepairAge = { folio: string; model: string; days: number; branch: string };

export type OpsSnapshot = {
  rangeDays: number;
  salesTotal: number;
  ticketCount: number;
  averageTicket: number;
  dayPoints: DayPoint[];
  hourPoints: HourPoint[];
  topProducts: NameAmount[];
  categories: NameAmount[];
  payments: NameAmount[];
  branches: NameAmount[];
  lowStock: NameAmount[];
  oldRepairs: RepairAge[];
  inShop: number;
  avgRepairDays: number | null;
  expenseTotal: number;
  netTotal: number;
  corteCount: number;
  cashGap: number;
  phonesOnShelf: number;
  repairPending: number;
  cashiers: NameAmount[];
  report: string[];
  insights: string[];
};

function ticketDay(ticket: SaleTicket): string {
  return safeDateIsoKey(ticket.timestamp) || '';
}

function ticketHour(ticket: SaleTicket): number {
  const d = new Date(ticket.timestamp);
  if (Number.isNaN(d.getTime())) return -1;
  const hour = new Intl.DateTimeFormat('en-US', {
    hour: 'numeric',
    hourCycle: 'h23',
    timeZone: CASH_TIME_ZONE
  }).format(d);
  return Number(hour);
}

function addDays(isoDay: string, delta: number): string {
  const [y, m, d] = isoDay.split('-').map(Number);
  const date = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  date.setUTCDate(date.getUTCDate() + delta);
  return date.toISOString().slice(0, 10);
}

function shortDay(isoDay: string): string {
  const [y, m, d] = isoDay.split('-').map(Number);
  const date = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  return new Intl.DateTimeFormat('es-MX', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(date);
}

function branchLabel(id: string): string {
  const norm = normalizeBranchId(id);
  if (norm === 'b-matriz') return 'Matriz';
  if (norm === 'b-huatabampo') return 'Huatabampo';
  return '';
}

function repairDays(record: RepairRecord, nowMs: number): number | null {
  const raw = record.receivedAtIso || record.receivedAt;
  const start = new Date(raw || '').getTime();
  if (!start || Number.isNaN(start)) return null;
  const endRaw = record.deliveredAtIso || record.deliveredAt;
  const end = record.status === 'entregado' && endRaw ? new Date(endRaw).getTime() : nowMs;
  if (!end || Number.isNaN(end)) return null;
  return Math.max(0, Math.round((end - start) / 86400000));
}

export function buildOpsSnapshot(params: {
  tickets?: SaleTicket[];
  products?: Product[];
  repairs?: RepairRecord[];
  expenses?: Expense[];
  cortes?: CorteXRecord[];
  days?: OpsRange;
  now?: Date;
}): OpsSnapshot {
  const days = params.days || 14;
  const now = params.now || new Date();
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: CASH_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(now);
  const start = addDays(today, -(days - 1));
  const liveTickets = (params.tickets || []).filter((ticket) => {
    if (isCancelledSaleTicket(ticket)) return false;
    const day = ticketDay(ticket);
    return Boolean(day) && day >= start && day <= today;
  });

  const byDay = new Map<string, DayPoint>();
  for (let i = 0; i < days; i += 1) {
    const day = addDays(start, i);
    byDay.set(day, { day, label: shortDay(day), total: 0, tickets: 0 });
  }
  const byHour = new Map<number, number>();
  for (let hour = 8; hour <= 21; hour += 1) byHour.set(hour, 0);
  const byProduct = new Map<string, NameAmount>();
  const byCategory = new Map<string, NameAmount>();
  const byPayment = new Map<string, NameAmount>();
  const byBranch = new Map<string, NameAmount>();
  const byCashier = new Map<string, NameAmount>();
  let salesTotal = 0;

  for (const ticket of liveTickets) {
    const total = money(Number(ticket.total) || 0);
    salesTotal += total;
    const day = byDay.get(ticketDay(ticket));
    if (day) {
      day.total = money(day.total + total);
      day.tickets += 1;
    }
    const hour = ticketHour(ticket);
    if (byHour.has(hour)) byHour.set(hour, (byHour.get(hour) || 0) + 1);
    const pay = ticket.paymentMethod || 'Otro';
    const payRow = byPayment.get(pay) || { name: pay, total: 0, qty: 0 };
    payRow.total = money(payRow.total + total);
    payRow.qty += 1;
    byPayment.set(pay, payRow);
    const branch = branchLabel(ticket.branchId || ticket.sucursal_id || '');
    if (branch) {
      const row = byBranch.get(branch) || { name: branch, total: 0, qty: 0 };
      row.total = money(row.total + total);
      row.qty += 1;
      byBranch.set(branch, row);
    }
    const cashierName = (ticket.operatorName || 'Sin cajero').trim();
    const cashier = byCashier.get(cashierName) || { name: cashierName, total: 0, qty: 0 };
    cashier.total = money(cashier.total + total);
    cashier.qty += 1;
    byCashier.set(cashierName, cashier);
    for (const item of ticket.items || []) {
      const cat = classifyExecutiveItem(item);
      const label =
        cat === 'equipos'
          ? 'Celulares'
          : cat === 'accesorios'
            ? 'Accesorios'
            : cat === 'reparaciones'
              ? 'Taller'
              : cat === 'recargas'
                ? 'Recargas'
                : 'Abonos';
      const catRow = byCategory.get(label) || { name: label, total: 0, qty: 0 };
      catRow.total = money(catRow.total + (Number(item.totalPrice) || 0));
      catRow.qty += Number(item.quantity) || 1;
      byCategory.set(label, catRow);
      if (cat !== 'accesorios' && cat !== 'equipos') continue;
      const name = item.product?.name || 'Sin nombre';
      const prod = byProduct.get(name) || { name, total: 0, qty: 0 };
      prod.total = money(prod.total + (Number(item.totalPrice) || 0));
      prod.qty += Number(item.quantity) || 1;
      byProduct.set(name, prod);
    }
  }

  const lowStock = (params.products || [])
    .filter((product) => !isEquipmentProduct(product))
    .map((product) => {
      const matriz = accessoryStockAt(product, 'b-matriz');
      const hua = accessoryStockAt(product, 'b-huatabampo');
      return { name: product.name, total: matriz + hua, qty: Math.min(matriz, hua) };
    })
    .filter((row) => row.total <= 4)
    .sort((a, b) => a.total - b.total)
    .slice(0, 6);

  const nowMs = now.getTime();
  const openRepairs = (params.repairs || []).filter(
    (row) => row.status === 'en_taller' || row.status === 'listo'
  );
  const oldRepairs = openRepairs
    .map((row) => ({
      folio: row.id,
      model: row.deviceModel || 'Equipo',
      days: repairDays(row, nowMs) || 0,
      branch: branchLabel(row.branchId) || 'Taller'
    }))
    .filter((row) => row.days >= 3)
    .sort((a, b) => b.days - a.days)
    .slice(0, 6);
  const deliveredDays = (params.repairs || [])
    .filter((row) => row.status === 'entregado')
    .map((row) => repairDays(row, nowMs))
    .filter((days): days is number => days !== null);
  const avgRepairDays = deliveredDays.length
    ? Math.round(deliveredDays.reduce((sum, days) => sum + days, 0) / deliveredDays.length)
    : null;

  const inRange = (iso: string) => {
    const day = safeDateIsoKey(iso);
    return Boolean(day) && day >= start && day <= today;
  };
  const expenseTotal = money(
    (params.expenses || [])
      .filter((row) => inRange(row.timestamp))
      .reduce((sum, row) => sum + (Number(row.amount) || 0), 0)
  );
  const liveCortes = (params.cortes || []).filter((row) => {
    if (row.reverted) return false;
    if (!hasCashTill(row.branchId || row.sucursal_id)) return false;
    return inRange(row.timestamp);
  });
  const cashGap = money(
    liveCortes.reduce((sum, row) => sum + (Number(row.cashDifference) || 0), 0)
  );
  const phonesOnShelf = (params.products || [])
    .filter((product) => isEquipmentProduct(product))
    .reduce(
      (sum, product) => sum + imeisAtBranch(product, 'b-matriz').length + imeisAtBranch(product, 'b-huatabampo').length,
      0
    );
  const repairPending = money(
    openRepairs.reduce((sum, row) => sum + (Number(row.pendingBalance) || 0), 0)
  );

  const cashiers = [...byCashier.values()].sort((a, b) => b.total - a.total).slice(0, 6);
  const bestCashier = cashiers[0];
  const report = [
    `En ${days} días la caja registró ${liveTickets.length} tickets por ${money(salesTotal)} pesos. El ticket promedio es ${liveTickets.length ? money(salesTotal / liveTickets.length) : 0}.`,
    expenseTotal > 0
      ? `Los gastos cargados suman ${money(expenseTotal)} pesos. Lo que queda después de gastos es ${money(salesTotal - expenseTotal)}.`
      : 'En este periodo no hay gastos cargados en la pantalla.',
    liveCortes.length > 0
      ? `Hay ${liveCortes.length} cortes de Matriz y Huatabampo. La diferencia de efectivo acumulada es ${money(cashGap)} pesos.`
      : 'Todavía no hay cortes de estas sucursales en el periodo cargado.',
    `En anaquel hay ${phonesOnShelf} celulares entre Matriz y Huatabampo. En taller hay ${openRepairs.length} equipos y ${money(repairPending)} pesos por cobrar.`,
    bestCashier
      ? `${bestCashier.name} es quien más vendió en el periodo: ${bestCashier.qty} tickets y ${money(bestCashier.total)} pesos.`
      : 'Cuando haya tickets, aquí aparece quién está vendiendo más.'
  ];
  const hourPoints = [...byHour.entries()].map(([hour, tickets]) => ({
    hour: `${String(hour).padStart(2, '0')}:00`,
    tickets
  }));
  const peak = hourPoints.reduce((best, row) => (row.tickets > best.tickets ? row : best), hourPoints[0]);
  const top = [...byProduct.values()].sort((a, b) => b.total - a.total)[0];
  const insights: string[] = [];
  if (peak && peak.tickets > 0) {
    insights.push(`La hora con más tickets es ${peak.hour}. Conviene tener caja cubierta a esa hora.`);
  }
  if (top && salesTotal > 0 && top.total / salesTotal >= 0.25) {
    insights.push(`${top.name} concentra buena parte del dinero. No deje ese modelo en cero.`);
  }
  if (oldRepairs.length > 0) {
    insights.push(`${oldRepairs.length} equipos llevan 3 días o más en taller. Esos son los que más se atrasan.`);
  }
  if (lowStock.length > 0) {
    insights.push(`${lowStock[0].name} está bajo en Matriz o Huatabampo. Ese accesorio se agota antes que el resto.`);
  }
  if (expenseTotal > 0 && salesTotal > 0 && expenseTotal / salesTotal >= 0.15) {
    insights.push('Los gastos ya pasan del 15% de las ventas. Conviene revisar cuáles se repiten.');
  }
  if (Math.abs(cashGap) >= 200 && liveCortes.length > 0) {
    insights.push('Los cortes del periodo no cuadran el efectivo. Vale la pena revisar el arqueo del día con más diferencia.');
  }
  if (insights.length === 0) {
    insights.push('Con las ventas cargadas, aquí aparecen la hora pico, el producto que más deja y el taller atrasado.');
  }

  return {
    rangeDays: days,
    salesTotal: money(salesTotal),
    ticketCount: liveTickets.length,
    averageTicket: liveTickets.length ? money(salesTotal / liveTickets.length) : 0,
    dayPoints: [...byDay.values()],
    hourPoints,
    topProducts: [...byProduct.values()].sort((a, b) => b.total - a.total).slice(0, 8),
    categories: [...byCategory.values()].sort((a, b) => b.total - a.total),
    payments: [...byPayment.values()].sort((a, b) => b.total - a.total),
    branches: [...byBranch.values()].filter((row) => hasCashTill(row.name === 'Matriz' ? 'b-matriz' : 'b-huatabampo')),
    lowStock,
    oldRepairs,
    inShop: openRepairs.length,
    avgRepairDays,
    expenseTotal,
    netTotal: money(salesTotal - expenseTotal),
    corteCount: liveCortes.length,
    cashGap,
    phonesOnShelf,
    repairPending,
    cashiers,
    report,
    insights
  };
}
