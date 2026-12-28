import { normalizeBarcode } from './loyaltyBarcode';
import type { LoyaltyCustomer, LoyaltyPlatform } from './loyaltyRules';

export type LoyaltyImportRow = {
  customer: LoyaltyCustomer;
  rewardNames: string[];
};

const MONTHS: Record<string, string> = {
  ene: '01',
  feb: '02',
  mar: '03',
  abr: '04',
  may: '05',
  jun: '06',
  jul: '07',
  ago: '08',
  sept: '09',
  sep: '09',
  oct: '10',
  nov: '11',
  dic: '12'
};

function cell(row: string[], index: number): string {
  return String(row[index] ?? '').trim();
}

function headerIndex(header: string[], names: string[]): number {
  const normalized = header.map((value) => value.trim().toLowerCase());
  for (const name of names) {
    const index = normalized.indexOf(name.toLowerCase());
    if (index >= 0) return index;
  }
  return -1;
}

export function parseLoyaltyMoney(raw: string): number {
  const cleaned = raw.replace(/[^\d,.-]/g, '').replace(/,/g, '');
  const value = Number(cleaned);
  return Number.isFinite(value) ? value : 0;
}

export function parseLoyaltyDate(raw: string): string | undefined {
  const value = raw.trim();
  if (!value || value === '—') return undefined;
  const dmy = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(value);
  if (dmy) {
    return new Date(`${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}T12:00:00-07:00`).toISOString();
  }
  const spanish = /^(\d{1,2})\s+([a-záéíóú.]+)\s+(\d{4})/i.exec(value);
  if (spanish) {
    const month = MONTHS[spanish[2].toLowerCase().replace('.', '')];
    if (month) {
      return new Date(`${spanish[3]}-${month}-${spanish[1].padStart(2, '0')}T12:00:00-07:00`).toISOString();
    }
  }
  if (/^\d+(\.\d+)?$/.test(value)) {
    const serial = Number(value);
    if (serial > 20000 && serial < 80000) {
      const utc = Date.UTC(1899, 11, 30) + Math.round(serial * 24 * 60 * 60 * 1000);
      return new Date(utc).toISOString();
    }
  }
  const parsed = new Date(value);
  if (!Number.isNaN(parsed.getTime())) return parsed.toISOString();
  return undefined;
}

function platformOf(raw: string): LoyaltyPlatform {
  return raw.toUpperCase().includes('KREDI') ? 'KREDIYA' : 'PAYJOY';
}

function statusOf(raw: string): LoyaltyCustomer['status'] {
  const value = raw.trim().toLowerCase();
  if (value.includes('complet') || value.includes('mora') || value === 'defaulted' || value === 'cerrado') return 'cerrado';
  return 'activo';
}

function altaKey(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/\s+/g, ' ');
}

/** HUATABAMPO 2 es Matriz. HUATABAMPO es Huatabampo. El resto viene de otras sucursales. */
export function loyaltyPlaceFromAlta(raw: string): { branchId: string; branchName: string } | null {
  const key = altaKey(raw);
  if (key === 'HUATABAMPO 2' || key === 'HUATABAMPO2' || key === 'MATRIZ' || key === 'B-MATRIZ') {
    return { branchId: 'b-matriz', branchName: 'Matriz' };
  }
  if (key === 'HUATABAMPO' || key === 'HUATABAMPO 1' || key === 'HPO' || key === 'B-HUATABAMPO') {
    return { branchId: 'b-huatabampo', branchName: 'Huatabampo' };
  }
  return null;
}

export function isOtherBranchLoyaltyAlta(raw: string): boolean {
  const key = altaKey(raw);
  return key === 'ALLENDE' || key === 'ALAMOS' || key === 'MERCADO' || key === 'MERCADO 2' || key === 'MERCADO2';
}

function findHeaderRow(table: string[][]): number {
  const limit = Math.min(table.length, 8);
  for (let index = 0; index < limit; index += 1) {
    const header = table[index] || [];
    if (headerIndex(header, ['Código', 'Codigo']) >= 0 && headerIndex(header, ['Nombre']) >= 0) return index;
  }
  return -1;
}

/** Lee el Excel de Registro de la app de fidelidad, o el Excel que exporta este módulo. */
export function loyaltyCustomersFromSheet(table: string[][]): { rows: LoyaltyImportRow[]; skipped: string[] } {
  if (table.length < 2) return { rows: [], skipped: ['El archivo no trae clientes.'] };
  const headerAt = findHeaderRow(table);
  if (headerAt < 0) {
    return { rows: [], skipped: ['El Excel no trae las columnas Código y Nombre.'] };
  }
  const header = table[headerAt] || [];
  const codeAt = headerIndex(header, ['Código', 'Codigo']);
  const nameAt = headerIndex(header, ['Nombre']);
  if (codeAt < 0 || nameAt < 0) {
    return { rows: [], skipped: ['El Excel no trae las columnas Código y Nombre.'] };
  }
  const phoneAt = headerIndex(header, ['Número', 'Numero', 'WhatsApp']);
  const platformAt = headerIndex(header, ['Plataforma']);
  const modelAt = headerIndex(header, ['Modelo']);
  const imeiAt = headerIndex(header, ['IMEI']);
  const tagAt = headerIndex(header, ['TAG/CURP']);
  const amountAt = headerIndex(header, ['Monto de abono', 'Abono']);
  const weeksAt = headerIndex(header, ['Semanas totales', 'Semanas']);
  const streakAt = headerIndex(header, ['Racha']);
  const paidAt = headerIndex(header, ['Abonos totales', 'Abonos']);
  const createdByAt = headerIndex(header, ['Usuario de alta', 'Alta']);
  const branchAt = headerIndex(header, ['Sucursal']);
  const addressAt = headerIndex(header, ['Dirección', 'Direccion']);
  if (createdByAt < 0) {
    return { rows: [], skipped: ['El Excel no trae la columna Usuario de alta.'] };
  }
  const createdAt = headerIndex(header, ['Fecha de alta', 'Fecha']);
  const lastAt = headerIndex(header, ['Último abono', 'Ultimo abono']);
  const statusAt = headerIndex(header, ['Estado crédito', 'Estado credito']);
  const rewardsAt = headerIndex(header, ['Nombres de regalos']);

  const rows: LoyaltyImportRow[] = [];
  const skipped: string[] = [];
  const seen = new Set<string>();

  for (const line of table.slice(headerAt + 1)) {
    const barcodeId = normalizeBarcode(cell(line, codeAt));
    const fullName = cell(line, nameAt);
    if (!barcodeId && !fullName) continue;
    if (!/^CRD-\d{6,12}$/.test(barcodeId) || !fullName) {
      skipped.push(cell(line, codeAt) || fullName || 'Fila sin código');
      continue;
    }
    const alta = createdByAt >= 0 ? cell(line, createdByAt) : '';
    const place = (branchAt >= 0 ? loyaltyPlaceFromAlta(cell(line, branchAt)) : null) || loyaltyPlaceFromAlta(alta);
    if (!place) {
      skipped.push(`${barcodeId} · ${alta || 'sin usuario'} es de otra sucursal`);
      continue;
    }
    if (seen.has(barcodeId)) {
      skipped.push(`${barcodeId} repetido`);
      continue;
    }
    seen.add(barcodeId);
    const created = parseLoyaltyDate(createdAt >= 0 ? cell(line, createdAt) : '') || new Date().toISOString();
    const lastPaymentAt = lastAt >= 0 ? parseLoyaltyDate(cell(line, lastAt)) : undefined;
    const rewardNames = rewardsAt >= 0
      ? cell(line, rewardsAt).split(/[,;|]/).map((name) => name.trim()).filter(Boolean)
      : [];
    rows.push({
      rewardNames,
      customer: {
        id: barcodeId,
        barcodeId,
        fullName,
        phone: phoneAt >= 0 ? cell(line, phoneAt) : '',
        platform: platformOf(platformAt >= 0 ? cell(line, platformAt) : ''),
        model: modelAt >= 0 ? cell(line, modelAt) : '',
        imei: imeiAt >= 0 ? cell(line, imeiAt) : '',
        tagCurp: tagAt >= 0 ? cell(line, tagAt) : '',
        installmentAmount: amountAt >= 0 ? parseLoyaltyMoney(cell(line, amountAt)) : 0,
        totalWeeks: weeksAt >= 0 ? Math.max(0, Math.round(Number(cell(line, weeksAt)) || 0)) : 0,
        currentStreak: streakAt >= 0 ? Math.max(0, Math.round(Number(cell(line, streakAt)) || 0)) : 0,
        paidInstallments: paidAt >= 0 ? Math.max(0, Math.round(Number(cell(line, paidAt)) || 0)) : 0,
        status: statusAt >= 0 ? statusOf(cell(line, statusAt)) : 'activo',
        branchId: place.branchId,
        branchName: place.branchName,
        createdByName: branchAt >= 0 && alta && alta !== 'Sin dato' ? alta : place.branchName,
        ...(addressAt >= 0 && cell(line, addressAt) ? { address: cell(line, addressAt) } : {}),
        createdAt: created,
        updatedAt: lastPaymentAt || created,
        lastPaymentAt,
        lastPaymentBy: lastPaymentAt ? 'Importado' : undefined
      }
    });
  }

  return { rows, skipped };
}

export function nextCardSequenceAfterImport(barcodes: string[], current: number): number {
  let max = 0;
  for (const barcode of barcodes) {
    const match = /^CRD-(\d+)$/.exec(barcode);
    if (!match) continue;
    max = Math.max(max, Number(match[1]) || 0);
  }
  return Math.max(current, max + 1);
}
