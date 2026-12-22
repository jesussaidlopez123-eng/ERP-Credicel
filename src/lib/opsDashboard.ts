import type { CorteXRecord, Expense, Product, RepairRecord, SaleTicket } from '../types';
import { hasCashTill, normalizeBranchId } from '../data/initialBranches';
import { accessoryStockAt } from './accessoryInventory';
import { safeDateIsoKey } from './dateUtils';
import { imeisAtBranch, isCancelledSaleTicket, isEquipmentProduct } from './imeiInventory';
import { expenseCountsAsCashOut } from './historicSale';
import { money } from './ids';
import { classifyExecutiveItem, classifySaleItem, isPhoneUnitSale, paymentBucket, phoneUnitsSold } from './saleClassification';
import { ticketFolioLabel } from './ids';
import { safeFormatTime, todayCashDateKey, monthStartDateKey, addCashDays } from './dateUtils';
import { CASH_TIME_ZONE } from './shiftHours';

export type OpsRange = 1 | 7 | 14 | 30;
export type BranchFilter = 'all' | 'b-matriz' | 'b-huatabampo';

export type DayPoint = { day: string; label: string; total: number; tickets: number; expenses: number };
export type HourPoint = { hour: string; tickets: number; total: number };
export type NameAmount = { name: string; total: number; qty: number; extra?: number; cross?: number };
export type PulseHour = { label: string; tickets: number };
export type PulseSide = { name: string; open: string; close: string; peak: string; dead: string; hours: PulseHour[]; tickets: number };
export type DormantItem = { name: string; kind: 'Celular' | 'Accesorio'; units: number; value: number; where: string };
export type RepairAge = {
  folio: string;
  model: string;
  client: string;
  days: number;
  branch: string;
  pending: number;
};
export type HeatCell = { day: number; hour: number; tickets: number };
export type LowItem = { name: string; matriz: number; huatabampo: number; total: number };
export type BranchDuel = { name: string; sales: number; tickets: number; average: number; balancedCortes: number; cortes: number };

export type OpsSnapshot = {
  rangeDays: number;
  branch: BranchFilter;
  salesTotal: number;
  ticketCount: number;
  averageTicket: number;
  expenseTotal: number;
  expenseRatio: number;
  netTotal: number;
  corteCount: number;
  cashGap: number;
  balancedCortes: number;
  phonesOnShelf: number;
  phoneShelfValue: number;
  repairPending: number;
  inShop: number;
  criticalAccessories: number;
  oldRepairCount: number;
  urgentRepairCount: number;
  urgentPending: number;
  phonesSold: number;
  ticketCash: number;
  cashExpenseTotal: number;
  booksCashNet: number;
  declaredCashNet: number;
  auditGap: number;
  singleCount: number;
  multiCount: number;
  singleAverage: number;
  multiAverage: number;
  repairsIn: number;
  repairsOut: number;
  queueDelta: number;
  pulse: PulseSide[];
  dormant: DormantItem[];
  salesDelta: number | null;
  netDelta: number | null;
  gapDelta: number | null;
  shelfDelta: number | null;
  salesSpark: number[];
  compareSeries: number[];
  netSpark: number[];
  gapSpark: number[];
  opsSpark: number[];
  dayPoints: DayPoint[];
  dayAverage: number;
  hourPoints: HourPoint[];
  heat: HeatCell[];
  heatMax: number;
  payments: NameAmount[];
  duel: BranchDuel[];
  topProducts: NameAmount[];
  cashiers: NameAmount[];
  lowStock: LowItem[];
  oldRepairs: RepairAge[];
  report: string[];
};

const WEEKDAYS = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];

function cashDay(iso: string): string {
  return safeDateIsoKey(iso) || '';
}

function cashParts(iso: string): { hour: number; weekday: number } {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return { hour: -1, weekday: -1 };
  const parts = new Intl.DateTimeFormat('en-US', {
    hour: 'numeric',
    hourCycle: 'h23',
    weekday: 'short',
    timeZone: CASH_TIME_ZONE
  }).formatToParts(date);
  const hour = Number(parts.find((part) => part.type === 'hour')?.value ?? -1);
  const weekday = parts.find((part) => part.type === 'weekday')?.value || '';
  const index = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(weekday);
  return { hour, weekday: index };
}

function todayKey(now: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: CASH_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(now);
}

function addDays(isoDay: string, delta: number): string {
  const [y, m, d] = isoDay.split('-').map(Number);
  const date = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  date.setUTCDate(date.getUTCDate() + delta);
  return date.toISOString().slice(0, 10);
}

function shortDay(isoDay: string): string {
  const [y, m, d] = isoDay.split('-').map(Number);
  return new Intl.DateTimeFormat('es-MX', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(
    new Date(Date.UTC(y, (m || 1) - 1, d || 1))
  );
}

function isAccessoryProduct(product: Product): boolean {
  if (isEquipmentProduct(product)) return false;
  const category = (product.category || '').toLowerCase();
  const kind = (product.inventoryType || '').toLowerCase();
  return kind === 'accesorio' || category === 'accesorio' || category === 'accesorios';
}

function liveBranch(id?: string): 'b-matriz' | 'b-huatabampo' | '' {
  const norm = normalizeBranchId(id);
  if (!hasCashTill(norm)) return '';
  return norm === 'b-huatabampo' ? 'b-huatabampo' : 'b-matriz';
}

function branchName(id: 'b-matriz' | 'b-huatabampo'): string {
  return id === 'b-matriz' ? 'Matriz' : 'Huatabampo';
}

function inWindow(day: string, start: string, end: string): boolean {
  return Boolean(day) && day >= start && day <= end;
}

function delta(current: number, previous: number): number | null {
  if (!previous && !current) return null;
  if (!previous) return 100;
  return ((current - previous) / Math.abs(previous)) * 100;
}

function clockMinutes(iso: string): number | null {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  const parts = new Intl.DateTimeFormat('en-US', {
    hour: 'numeric',
    minute: 'numeric',
    hourCycle: 'h23',
    timeZone: CASH_TIME_ZONE
  }).formatToParts(date);
  const hour = Number(parts.find((part) => part.type === 'hour')?.value ?? -1);
  const minute = Number(parts.find((part) => part.type === 'minute')?.value ?? 0);
  if (hour < 0) return null;
  return hour * 60 + minute;
}

function formatMinutes(total: number): string {
  const rounded = Math.round(total);
  const hour = Math.floor(rounded / 60);
  const minute = ((rounded % 60) + 60) % 60;
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

function hourLabel(hour: number): string {
  return `${String(hour).padStart(2, '0')}:00`;
}

function repairAgeDays(record: RepairRecord, nowMs: number): number | null {
  const start = new Date(record.receivedAtIso || record.receivedAt || '').getTime();
  if (!start || Number.isNaN(start)) return null;
  return Math.max(0, Math.round((nowMs - start) / 86400000));
}

export function buildOpsSnapshot(params: {
  tickets?: SaleTicket[];
  products?: Product[];
  repairs?: RepairRecord[];
  expenses?: Expense[];
  cortes?: CorteXRecord[];
  days?: OpsRange;
  branch?: BranchFilter;
  now?: Date;
}): OpsSnapshot {
  const days = params.days || 14;
  const branch = params.branch || 'all';
  const now = params.now || new Date();
  const today = todayKey(now);
  const start = addDays(today, -(days - 1));
  const prevEnd = addDays(start, -1);
  const prevStart = addDays(prevEnd, -(days - 1));
  const watch = branch === 'all' ? (['b-matriz', 'b-huatabampo'] as const) : ([branch] as const);

  const accepts = (id?: string) => {
    const live = liveBranch(id);
    if (!live) return false;
    return branch === 'all' || live === branch;
  };

  const tickets = (params.tickets || []).filter((row) => !isCancelledSaleTicket(row) && accepts(row.branchId || row.sucursal_id));
  const currentTickets = tickets.filter((row) => inWindow(cashDay(row.timestamp), start, today));
  const previousTickets = tickets.filter((row) => inWindow(cashDay(row.timestamp), prevStart, prevEnd));
  const expenses = (params.expenses || []).filter((row) => accepts(row.branchId || row.sucursal_id));
  const cortes = (params.cortes || []).filter((row) => !row.reverted && accepts(row.branchId || row.sucursal_id));

  const byDay = new Map<string, DayPoint>();
  const drawerByDay = new Map<string, number>();
  for (let i = 0; i < days; i += 1) {
    const day = addDays(start, i);
    byDay.set(day, { day, label: shortDay(day), total: 0, tickets: 0, expenses: 0 });
    drawerByDay.set(day, 0);
  }
  for (const expense of expenses) {
    const day = byDay.get(cashDay(expense.timestamp));
    if (day) day.expenses = money(day.expenses + (Number(expense.amount) || 0));
  }

  const byHour = new Map<number, HourPoint>();
  for (let hour = 8; hour <= 21; hour += 1) {
    byHour.set(hour, { hour: `${String(hour).padStart(2, '0')}:00`, tickets: 0, total: 0 });
  }
  const heat = new Map<string, HeatCell>();
  for (let day = 0; day < 7; day += 1) {
    for (let hour = 8; hour <= 21; hour += 1) heat.set(`${day}-${hour}`, { day, hour, tickets: 0 });
  }
  const compareSeries = Array.from({ length: days }, () => 0);
  const prevIndex = new Map<string, number>();
  for (let i = 0; i < days; i += 1) prevIndex.set(addDays(prevStart, i), i);
  for (const ticket of previousTickets) {
    const index = prevIndex.get(cashDay(ticket.timestamp));
    if (index === undefined) continue;
    compareSeries[index] = money(compareSeries[index] + (Number(ticket.total) || 0));
  }
  const equipByDay = new Map<string, number>();
  for (const day of byDay.keys()) equipByDay.set(day, 0);

  const byProduct = new Map<string, NameAmount>();
  const byPayment = new Map<string, NameAmount>();
  const byCashier = new Map<string, NameAmount & { multi: number }>();
  const duel = new Map<string, BranchDuel>(
    watch.map((id) => [id, { name: branchName(id), sales: 0, tickets: 0, average: 0, balancedCortes: 0, cortes: 0 }])
  );
  const soldIds = new Set<string>();
  const soldNames = new Set<string>();
  const pulseDays = new Map<string, Map<string, { first: number; last: number }>>();
  const pulseHours = new Map<string, Map<number, number>>();
  for (const id of watch) {
    pulseDays.set(id, new Map());
    pulseHours.set(id, new Map());
  }

  let salesTotal = 0;
  let phonesSold = 0;
  let ticketCash = 0;
  let singleCount = 0;
  let multiCount = 0;
  let singleSum = 0;
  let multiSum = 0;
  for (const ticket of currentTickets) {
    const total = money(Number(ticket.total) || 0);
    salesTotal += total;
    const dayKey = cashDay(ticket.timestamp);
    if (paymentBucket(ticket.paymentMethod) === 'cash') {
      ticketCash = money(ticketCash + total);
      if (drawerByDay.has(dayKey)) drawerByDay.set(dayKey, money((drawerByDay.get(dayKey) || 0) + total));
    }
    const day = byDay.get(dayKey);
    if (day) {
      day.total = money(day.total + total);
      day.tickets += 1;
    }
    const when = cashParts(ticket.timestamp);
    const hour = byHour.get(when.hour);
    if (hour) {
      hour.tickets += 1;
      hour.total = money(hour.total + total);
    }
    const live = liveBranch(ticket.branchId || ticket.sucursal_id);
    const minutes = clockMinutes(ticket.timestamp);
    if (live && minutes !== null) {
      const hours = pulseHours.get(live);
      const clockHour = Math.floor(minutes / 60);
      if (hours) hours.set(clockHour, (hours.get(clockHour) || 0) + 1);
      const spans = pulseDays.get(live);
      const span = spans?.get(dayKey);
      if (spans) {
        if (!span) spans.set(dayKey, { first: minutes, last: minutes });
        else {
          span.first = Math.min(span.first, minutes);
          span.last = Math.max(span.last, minutes);
        }
      }
    }
    const lines = (ticket.items || []).filter(Boolean).length;
    if (lines >= 2) {
      multiCount += 1;
      multiSum = money(multiSum + total);
    } else {
      singleCount += 1;
      singleSum = money(singleSum + total);
    }
    const pay = ticket.paymentMethod || 'Efectivo';
    const payRow = byPayment.get(pay) || { name: pay, total: 0, qty: 0 };
    payRow.total = money(payRow.total + total);
    payRow.qty += 1;
    byPayment.set(pay, payRow);
    const cashierName = (ticket.operatorName || 'Sin cajero').trim();
    const cashier = byCashier.get(cashierName) || { name: cashierName, total: 0, qty: 0, multi: 0 };
    cashier.total = money(cashier.total + total);
    cashier.qty += 1;
    if (lines >= 2) cashier.multi += 1;
    byCashier.set(cashierName, cashier);
    const side = live ? duel.get(live) : undefined;
    if (side) {
      side.sales = money(side.sales + total);
      side.tickets += 1;
    }
    for (const item of ticket.items || []) {
      const productId = (item.product?.id || '').trim().toLowerCase();
      const productName = (item.product?.name || '').trim().toLowerCase();
      if (productId) soldIds.add(productId);
      if (productName) soldNames.add(productName);
      const cat = classifyExecutiveItem(item);
      if (cat !== 'accesorios' && cat !== 'equipos') continue;
      const name = item.product?.name || 'Sin nombre';
      const row = byProduct.get(name) || { name, total: 0, qty: 0 };
      row.total = money(row.total + (Number(item.totalPrice) || 0));
      row.qty += Number(item.quantity) || 1;
      byProduct.set(name, row);
      if (cat === 'equipos') {
        const qty = Number(item.quantity) || 1;
        phonesSold += qty;
        if (equipByDay.has(dayKey)) equipByDay.set(dayKey, (equipByDay.get(dayKey) || 0) + qty);
      }
    }
  }
  for (const side of duel.values()) {
    side.average = side.tickets ? money(side.sales / side.tickets) : 0;
  }

  const expenseTotal = money(
    expenses.filter((row) => inWindow(cashDay(row.timestamp), start, today)).reduce((sum, row) => sum + (Number(row.amount) || 0), 0)
  );
  const prevSales = previousTickets.reduce((sum, row) => sum + (Number(row.total) || 0), 0);
  const prevExpenses = expenses
    .filter((row) => inWindow(cashDay(row.timestamp), prevStart, prevEnd))
    .reduce((sum, row) => sum + (Number(row.amount) || 0), 0);
  const liveCortes = cortes.filter((row) => inWindow(cashDay(row.timestamp), start, today));
  const prevCortes = cortes.filter((row) => inWindow(cashDay(row.timestamp), prevStart, prevEnd));
  const cashExpenses = expenses.filter(
    (row) => inWindow(cashDay(row.timestamp), start, today) && expenseCountsAsCashOut(row)
  );
  const cashExpenseTotal = money(cashExpenses.reduce((sum, row) => {
    const amount = Number(row.amount) || 0;
    const key = cashDay(row.timestamp);
    if (drawerByDay.has(key)) drawerByDay.set(key, money((drawerByDay.get(key) || 0) - amount));
    return sum + amount;
  }, 0));
  const booksCashNet = money(ticketCash - cashExpenseTotal);
  const declaredCashNet = money(
    liveCortes.reduce((sum, row) => sum + (Number(row.cashSales) || 0) - (Number(row.totalExpenses) || 0), 0)
  );
  const auditGap = money(booksCashNet - declaredCashNet);
  const prevTicketCash = previousTickets.reduce(
    (sum, row) => sum + (paymentBucket(row.paymentMethod) === 'cash' ? Number(row.total) || 0 : 0),
    0
  );
  const prevCashExpenses = expenses
    .filter((row) => inWindow(cashDay(row.timestamp), prevStart, prevEnd) && expenseCountsAsCashOut(row))
    .reduce((sum, row) => sum + (Number(row.amount) || 0), 0);
  const prevDeclared = prevCortes.reduce((sum, row) => sum + (Number(row.cashSales) || 0) - (Number(row.totalExpenses) || 0), 0);
  const prevAudit = prevTicketCash - prevCashExpenses - prevDeclared;
  const cashGap = money(liveCortes.reduce((sum, row) => sum + (Number(row.cashDifference) || 0), 0));
  let balancedCortes = 0;
  for (const corte of liveCortes) {
    const live = liveBranch(corte.branchId || corte.sucursal_id);
    const side = live ? duel.get(live) : undefined;
    if (side) side.cortes += 1;
    if (Math.abs(Number(corte.cashDifference) || 0) < 1) {
      balancedCortes += 1;
      if (side) side.balancedCortes += 1;
    }
  }

  let phonesOnShelf = 0;
  let phoneShelfValue = 0;
  for (const product of params.products || []) {
    if (!isEquipmentProduct(product)) continue;
    for (const id of watch) {
      const units = imeisAtBranch(product, id).length;
      phonesOnShelf += units;
      if (Number(product.price) > 0) phoneShelfValue += units * Number(product.price);
    }
  }
  const prevPhonesSold = previousTickets.reduce(
    (sum, ticket) => sum + (ticket.items || []).filter((item) => classifyExecutiveItem(item) === 'equipos').reduce((n, item) => n + (Number(item.quantity) || 1), 0),
    0
  );
  const lowStock: LowItem[] = [];
  for (const product of params.products || []) {
    if (!isAccessoryProduct(product)) continue;
    const matriz = branch === 'b-huatabampo' ? 0 : accessoryStockAt(product, 'b-matriz');
    const hua = branch === 'b-matriz' ? 0 : accessoryStockAt(product, 'b-huatabampo');
    const total = matriz + hua;
    if (total <= 4) lowStock.push({ name: product.name, matriz, huatabampo: hua, total });
  }
  lowStock.sort((a, b) => a.total - b.total);

  const nowMs = now.getTime();
  const openRepairs = (params.repairs || []).filter(
    (row) => accepts(row.branchId) && (row.status === 'en_taller' || row.status === 'listo')
  );
  const oldRepairs = openRepairs
    .map((row) => ({
      folio: row.id,
      model: row.deviceModel || 'Equipo',
      client: row.clientName || 'Sin cliente',
      days: repairAgeDays(row, nowMs) || 0,
      branch: branchName(liveBranch(row.branchId) || 'b-matriz'),
      pending: money(Number(row.pendingBalance) || 0)
    }))
    .filter((row) => row.days >= 3)
    .sort((a, b) => b.days - a.days);
  const repairPending = money(openRepairs.reduce((sum, row) => sum + (Number(row.pendingBalance) || 0), 0));
  const dayPoints = [...byDay.values()];
  const dayAverage = days ? money(salesTotal / days) : 0;
  const hourPoints = [...byHour.values()];
  const heatCells = [...heat.values()];

  const salesSpark = days === 1 ? hourPoints.map((row) => row.total) : dayPoints.map((row) => row.total);
  const opsSpark = dayPoints.map((row) => equipByDay.get(row.day) || 0);
  const netSpark = dayPoints.map((row) => money(row.total - row.expenses));
  const gapSpark = dayPoints.map((row) => money(drawerByDay.get(row.day) || 0));
  const urgentPending = money(oldRepairs.filter((row) => row.days >= 6).reduce((sum, row) => sum + row.pending, 0));
  const watchedRepairs = (params.repairs || []).filter((row) => accepts(row.branchId) && row.status !== 'eliminado');
  const repairsIn = watchedRepairs.filter((row) => inWindow(cashDay(row.receivedAtIso || row.receivedAt), start, today)).length;
  const repairsOut = watchedRepairs.filter((row) => {
    if (row.status === 'entregado') return inWindow(cashDay(row.deliveredAtIso || row.deliveredAt || ''), start, today);
    if (row.status === 'cancelado') return inWindow(cashDay(row.cancelledAt || ''), start, today);
    return false;
  }).length;
  const pulse: PulseSide[] = watch.map((id) => {
    const spans = [...(pulseDays.get(id)?.values() || [])];
    const hours = pulseHours.get(id) || new Map<number, number>();
    const tickets = [...hours.values()].reduce((sum, count) => sum + count, 0);
    if (!spans.length) {
      return { name: branchName(id), open: '—', close: '—', peak: 'Sin tickets', dead: 'Sin tickets', hours: [], tickets: 0 };
    }
    const openAvg = spans.reduce((sum, span) => sum + span.first, 0) / spans.length;
    const closeAvg = spans.reduce((sum, span) => sum + span.last, 0) / spans.length;
    const from = Math.floor(openAvg / 60);
    const to = Math.floor(closeAvg / 60);
    const band = [];
    for (let hour = from; hour <= to; hour += 1) band.push({ label: hourLabel(hour), tickets: hours.get(hour) || 0 });
    const peakCount = Math.max(0, ...band.map((row) => row.tickets));
    const peak = band.filter((row) => row.tickets === peakCount && peakCount > 0).map((row) => row.label);
    const dead = band.filter((row) => row.tickets === 0).map((row) => row.label);
    return {
      name: branchName(id),
      open: formatMinutes(openAvg),
      close: formatMinutes(closeAvg),
      peak: peak.length ? peak.join(', ') : 'Sin pico',
      dead: dead.length ? dead.join(', ') : 'Ninguna',
      hours: band,
      tickets
    };
  });
  const wasSold = (product: Product) => {
    const id = (product.id || '').trim().toLowerCase();
    const name = (product.name || '').trim().toLowerCase();
    return (id && soldIds.has(id)) || (name && soldNames.has(name));
  };
  const dormant: DormantItem[] = [];
  for (const product of params.products || []) {
    if (wasSold(product)) continue;
    if (isEquipmentProduct(product)) {
      const parts: string[] = [];
      let units = 0;
      for (const id of watch) {
        const count = imeisAtBranch(product, id).length;
        if (!count) continue;
        units += count;
        parts.push(`${branchName(id)} ${count}`);
      }
      if (!units) continue;
      dormant.push({
        name: product.name,
        kind: 'Celular',
        units,
        value: Number(product.price) > 0 ? money(units * Number(product.price)) : 0,
        where: parts.join(' · ')
      });
      continue;
    }
    if (!isAccessoryProduct(product)) continue;
    const matriz = branch === 'b-huatabampo' ? 0 : accessoryStockAt(product, 'b-matriz');
    const hua = branch === 'b-matriz' ? 0 : accessoryStockAt(product, 'b-huatabampo');
    const units = matriz + hua;
    if (units <= 0) continue;
    const where = [
      branch !== 'b-huatabampo' && matriz ? `Matriz ${matriz}` : '',
      branch !== 'b-matriz' && hua ? `Huatabampo ${hua}` : ''
    ].filter(Boolean).join(' · ');
    dormant.push({
      name: product.name,
      kind: 'Accesorio',
      units,
      value: Number(product.price) > 0 ? money(units * Number(product.price)) : 0,
      where
    });
  }
  dormant.sort((a, b) => b.value - a.value || b.units - a.units);

  const topCashier = [...byCashier.values()].sort((a, b) => b.total - a.total)[0];
  const report = [
    `${days === 1 ? 'Hoy' : `En ${days} días`} hay ${currentTickets.length} tickets por ${money(salesTotal)} pesos. El promedio es ${currentTickets.length ? money(salesTotal / currentTickets.length) : 0}.`,
    `Los gastos suman ${money(expenseTotal)}. Después de gastos quedan ${money(salesTotal - expenseTotal)}.`,
    liveCortes.length
      ? `${liveCortes.length} cortes. ${balancedCortes} cuadraron. La diferencia neta de efectivo es ${money(cashGap)} pesos.`
      : 'No hay cortes de Matriz o Huatabampo en este periodo.',
    `En anaquel hay ${phonesOnShelf} celulares${phoneShelfValue ? `, con precio de venta de ${money(phoneShelfValue)}` : ''}. El taller tiene ${money(repairPending)} por cobrar.`,
    topCashier ? `${topCashier.name} vendió más: ${topCashier.qty} tickets y ${money(topCashier.total)} pesos.` : 'Todavía no hay un cajero con ventas en el periodo.'
  ];

  return {
    rangeDays: days,
    branch,
    salesTotal: money(salesTotal),
    ticketCount: currentTickets.length,
    averageTicket: currentTickets.length ? money(salesTotal / currentTickets.length) : 0,
    expenseTotal,
    expenseRatio: salesTotal > 0 ? expenseTotal / salesTotal : 0,
    netTotal: money(salesTotal - expenseTotal),
    corteCount: liveCortes.length,
    cashGap,
    balancedCortes,
    phonesOnShelf,
    phoneShelfValue: money(phoneShelfValue),
    repairPending,
    inShop: openRepairs.length,
    criticalAccessories: lowStock.filter((row) => row.total <= 2).length,
    oldRepairCount: oldRepairs.length,
    urgentRepairCount: oldRepairs.filter((row) => row.days >= 6).length,
    urgentPending,
    phonesSold,
    ticketCash,
    cashExpenseTotal,
    booksCashNet,
    declaredCashNet,
    auditGap,
    singleCount,
    multiCount,
    singleAverage: singleCount ? money(singleSum / singleCount) : 0,
    multiAverage: multiCount ? money(multiSum / multiCount) : 0,
    repairsIn,
    repairsOut,
    queueDelta: repairsIn - repairsOut,
    pulse,
    dormant,
    salesDelta: delta(salesTotal, prevSales),
    netDelta: delta(salesTotal - expenseTotal, prevSales - prevExpenses),
    gapDelta: delta(auditGap, prevAudit),
    shelfDelta: delta(phonesSold, prevPhonesSold),
    salesSpark,
    compareSeries,
    netSpark,
    gapSpark,
    opsSpark,
    dayPoints,
    dayAverage,
    hourPoints,
    heat: heatCells,
    heatMax: Math.max(1, ...heatCells.map((cell) => cell.tickets)),
    payments: [...byPayment.values()].sort((a, b) => b.total - a.total),
    duel: [...duel.values()],
    topProducts: [...byProduct.values()].sort((a, b) => b.total - a.total).slice(0, 8),
    cashiers: [...byCashier.values()].sort((a, b) => b.total - a.total).slice(0, 8).map((row) => ({
      name: row.name,
      total: row.total,
      qty: row.qty,
      extra: row.qty ? money(row.total / row.qty) : 0,
      cross: row.qty ? row.multi / row.qty : 0
    })),
    lowStock,
    oldRepairs,
    report
  };
}

export const WEEKDAY_LABELS = WEEKDAYS;

export type TableroRange = 'today' | 'week' | 'month';

export type TableroPhoneSale = {
  id: string;
  model: string;
  imei: string;
  saleKind: 'contado' | 'credito';
  folio: string;
  timeLabel: string;
  operatorName: string;
  timestamp: string;
};

export type TableroBranchSales = {
  id: 'b-huatabampo' | 'b-matriz';
  name: string;
  shortName: string;
  total: number;
  contado: number;
  credito: number;
  sales: TableroPhoneSale[];
};

export type TableroEquipmentBoard = {
  from: string;
  to: string;
  label: string;
  total: number;
  branches: TableroBranchSales[];
};

export function tableroRangeBounds(range: TableroRange, today = todayCashDateKey()): { from: string; to: string; label: string } {
  if (range === 'week') {
    return { from: addCashDays(today, -6), to: today, label: 'Últimos 7 días' };
  }
  if (range === 'month') {
    return { from: monthStartDateKey(today), to: today, label: 'Este mes' };
  }
  return { from: today, to: today, label: 'Hoy' };
}

function tableroTicketDay(ticket: SaleTicket): string {
  const historic = String(ticket.historicPost?.saleDateKey || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(historic)) return historic;
  return safeDateIsoKey(ticket.timestamp);
}

function emptyTableroBranch(id: 'b-huatabampo' | 'b-matriz'): TableroBranchSales {
  return {
    id,
    name: id === 'b-huatabampo' ? 'Huatabampo' : 'Matriz',
    shortName: id === 'b-huatabampo' ? 'HPO' : 'Matriz',
    total: 0,
    contado: 0,
    credito: 0,
    sales: []
  };
}

/** Celulares vendidos en Huatabampo y Matriz. Abonos, canceladas y Navojoa no entran. */
export function buildTableroEquipment(params: {
  tickets?: SaleTicket[];
  range?: TableroRange;
  now?: Date;
}): TableroEquipmentBoard {
  const today = params.now ? todayKey(params.now) : todayCashDateKey();
  const bounds = tableroRangeBounds(params.range || 'today', today);
  const branches = {
    'b-huatabampo': emptyTableroBranch('b-huatabampo'),
    'b-matriz': emptyTableroBranch('b-matriz')
  };

  for (const ticket of params.tickets || []) {
    if (isCancelledSaleTicket(ticket)) continue;
    const branchId = liveBranch(ticket.branchId || ticket.sucursal_id);
    if (branchId !== 'b-huatabampo' && branchId !== 'b-matriz') continue;
    const day = tableroTicketDay(ticket);
    if (!day || day < bounds.from || day > bounds.to) continue;
    const side = branches[branchId];
    (ticket.items || []).forEach((item, index) => {
      if (!isPhoneUnitSale(item)) return;
      const qty = phoneUnitsSold(item);
      if (qty <= 0) return;
      const credit = classifySaleItem(item) === 'enganches' || item.metadata?.saleType === 'credito';
      const model = String(item.metadata?.deviceModel || item.product?.name || 'Celular').trim() || 'Celular';
      const imei = String(item.metadata?.imei || '').trim();
      side.total += qty;
      if (credit) side.credito += qty;
      else side.contado += qty;
      for (let unit = 0; unit < qty; unit += 1) {
        side.sales.push({
          id: `${ticket.id}-${item.cartItemId || index}-${unit}`,
          model,
          imei,
          saleKind: credit ? 'credito' : 'contado',
          folio: ticketFolioLabel(ticket),
          timeLabel: safeFormatTime(ticket.timestamp),
          operatorName: String(ticket.operatorName || '').trim() || 'Cajero',
          timestamp: ticket.timestamp
        });
      }
    });
  }

  for (const side of Object.values(branches)) {
    side.sales.sort((a, b) => (a.timestamp < b.timestamp ? 1 : a.timestamp > b.timestamp ? -1 : 0));
  }

  return {
    from: bounds.from,
    to: bounds.to,
    label: bounds.label,
    total: branches['b-huatabampo'].total + branches['b-matriz'].total,
    branches: [branches['b-huatabampo'], branches['b-matriz']]
  };
}
