import type { SaleTicket } from '../types';
import { hasCashTill, normalizeBranchId } from '../data/initialBranches';
import { safeDateIsoKey, safeFormatTime, todayCashDateKey, monthStartDateKey, addCashDays } from './dateUtils';
import { isCancelledSaleTicket } from './imeiInventory';
import { classifySaleItem, isPhoneUnitSale, phoneUnitsSold } from './saleClassification';
import { ticketFolioLabel } from './ids';
import { CASH_TIME_ZONE } from './shiftHours';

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

function todayKey(now: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: CASH_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(now);
}

function liveBranch(id?: string): 'b-matriz' | 'b-huatabampo' | '' {
  const norm = normalizeBranchId(id);
  if (!hasCashTill(norm)) return '';
  return norm === 'b-huatabampo' ? 'b-huatabampo' : 'b-matriz';
}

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
