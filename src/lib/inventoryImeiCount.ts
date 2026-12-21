import type { InventoryMovement, Product, SaleTicket } from '../types';
import { getBranchDisplayName, isStoreBranch, normalizeBranchId } from '../data/initialBranches';
import { safeFormatDate } from './dateUtils';
import {
  canonicalImei,
  collectSoldImeisFromHistory,
  findImeiOnCatalog,
  imeisEqual,
  normalizeImei
} from './imeiInventory';
import { listExistingEquipmentRows, type EquipmentCountRow } from './inventoryEquipmentExcel';
import { downloadXlsx, type ExcelSheet } from './xlsxMinimal';

export type ImeiCountExpected = EquipmentCountRow & { found: boolean };

export type ImeiCountExtraKind = 'unknown' | 'other_branch' | 'sold';

export type ImeiCountExtra = {
  imei: string;
  kind: ImeiCountExtraKind;
  model?: string;
  branchName?: string;
};

export type ImeiCountResult = {
  rows: ImeiCountExpected[];
  extras: ImeiCountExtra[];
  foundCount: number;
  missingCount: number;
};

export function normalizeScannedImei(raw: string): string {
  return canonicalImei(raw) || normalizeImei(raw);
}

export function expectedImeisForCount(
  products: Product[],
  branchId: string,
  movements: InventoryMovement[] = [],
  tickets: SaleTicket[] = []
): EquipmentCountRow[] {
  const bid = isStoreBranch(branchId) ? normalizeBranchId(branchId) : 'b-matriz';
  return listExistingEquipmentRows(products, bid, movements, tickets);
}

function matchesAny(needle: string, list: string[]): boolean {
  return list.some((item) => imeisEqual(item, needle));
}

export function applyImeiCountScan(params: {
  expected: EquipmentCountRow[];
  scanned: string[];
  products?: Product[];
  tickets?: SaleTicket[];
  movements?: InventoryMovement[];
  branchId?: string;
}): ImeiCountResult {
  const scannedKeys = params.scanned.map(normalizeScannedImei).filter(Boolean);
  const uniqueScanned: string[] = [];
  for (const imei of scannedKeys) {
    if (!matchesAny(imei, uniqueScanned)) uniqueScanned.push(imei);
  }

  const rows = params.expected.map((row) => ({
    ...row,
    found: matchesAny(row.imei, uniqueScanned)
  }));

  const sold = collectSoldImeisFromHistory(params.tickets || [], params.movements || []);
  const extras: ImeiCountExtra[] = [];
  const branchId = params.branchId ? normalizeBranchId(params.branchId) : '';

  for (const imei of uniqueScanned) {
    if (rows.some((row) => imeisEqual(row.imei, imei))) continue;
    const loc = findImeiOnCatalog(params.products || [], imei);
    const soldHit = [...sold].some((value) => imeisEqual(value, imei));
    if (soldHit) {
      extras.push({ imei, kind: 'sold', model: loc?.product.name });
      continue;
    }
    if (loc && loc.branchId && loc.branchId !== branchId) {
      extras.push({
        imei,
        kind: 'other_branch',
        model: loc.product.name,
        branchName: getBranchDisplayName(loc.branchId)
      });
      continue;
    }
    extras.push({ imei, kind: 'unknown', model: loc?.product.name });
  }

  return {
    rows,
    extras,
    foundCount: rows.filter((row) => row.found).length,
    missingCount: rows.filter((row) => !row.found).length
  };
}

export function isInventoryHistoryMovement(type?: string): boolean {
  return type === 'ingreso' || type === 'creacion' || type === 'traspaso';
}

export function extraKindLabel(row: ImeiCountExtra): string {
  if (row.kind === 'other_branch') {
    return `Está en ${row.branchName || 'otra sucursal'}`;
  }
  if (row.kind === 'sold') return 'Ya vendido';
  return 'En físico, no está en el sistema';
}

export function buildImeiCountReportSheet(params: {
  result: ImeiCountResult;
  branchId?: string;
  status?: 'en_curso' | 'terminado';
}): ExcelSheet {
  const branchName = getBranchDisplayName(params.branchId || 'b-matriz');
  const marked = params.result.rows.filter((row) => row.found);
  const missing = params.result.rows.filter((row) => !row.found);
  const extras = params.result.extras;
  const countHeaders = ['Modelo', 'Código interno', 'Fecha de ingreso', 'IMEI'] as const;
  const rows: ExcelSheet['rows'] = [
    ['Informe de conteo IMEI', '', '', ''],
    ['Sucursal', branchName, '', ''],
    ['Fecha', safeFormatDate(new Date().toISOString()), '', ''],
    ['Estado', params.status === 'terminado' ? 'Terminado' : 'En curso', '', ''],
    ['En sistema', params.result.rows.length, '', ''],
    ['Marcados / correctos', params.result.foundCount, '', ''],
    ['No marcados', params.result.missingCount, '', ''],
    ['No detectados', extras.length, '', ''],
    ['', '', '', ''],
    ['MARCADOS (en sistema y en físico)', '', '', ''],
    [...countHeaders]
  ];
  if (marked.length === 0) {
    rows.push(['Sin IMEI marcados', '', '', '']);
  } else {
    for (const row of marked) {
      rows.push([row.model, row.code, row.enteredAtLabel, row.imei]);
    }
  }
  rows.push(['', '', '', '']);
  rows.push(['NO MARCADOS (en sistema, no en físico)', '', '', '']);
  rows.push([...countHeaders]);
  if (missing.length === 0) {
    rows.push(['Sin IMEI sin marcar', '', '', '']);
  } else {
    for (const row of missing) {
      rows.push([row.model, row.code, row.enteredAtLabel, row.imei]);
    }
  }
  rows.push(['', '', '', '']);
  rows.push(['NO DETECTADOS (en físico, no en esta sucursal)', '', '', '']);
  rows.push(['IMEI', 'Motivo', 'Modelo', '']);
  if (extras.length === 0) {
    rows.push(['Sin IMEI no detectados', '', '', '']);
  } else {
    for (const row of extras) {
      rows.push([row.imei, extraKindLabel(row), row.model || '', '']);
    }
  }
  return { name: 'Informe', rows };
}

export type ImeiCountScan = { imei: string; at: string };

export type ImeiCountDraft = {
  branchId: string;
  startedBy: string;
  startedAt: string;
  updatedAt: string;
  scans: ImeiCountScan[];
};

export type ImeiCountArchive = ImeiCountDraft & {
  finishedAt: string;
  finishedBy: string;
  found: number;
  missing: number;
  extras: number;
};

export type ImeiCountStore = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
};

const OPEN_KEY = 'credicel.imeiCount.open.v1';
const DONE_KEY = 'credicel.imeiCount.done.v1';

function memoryStore(): ImeiCountStore {
  const bag = new Map<string, string>();
  return {
    getItem: (key) => bag.get(key) ?? null,
    setItem: (key, value) => {
      bag.set(key, value);
    }
  };
}

let fallbackStore: ImeiCountStore | null = null;

export function imeiCountStore(): ImeiCountStore {
  try {
    if (typeof localStorage !== 'undefined') return localStorage;
  } catch {
    /* privado o bloqueado */
  }
  if (!fallbackStore) fallbackStore = memoryStore();
  return fallbackStore;
}

function readMap<T>(store: ImeiCountStore, key: string): Record<string, T> {
  try {
    const raw = store.getItem(key);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as Record<string, T>;
  } catch {
    return {};
  }
}

export function readOpenImeiCount(branchId: string, store: ImeiCountStore = imeiCountStore()): ImeiCountDraft | null {
  const id = normalizeBranchId(branchId);
  const row = readMap<ImeiCountDraft>(store, OPEN_KEY)[id];
  if (!row || !Array.isArray(row.scans)) return null;
  return row;
}

export function writeOpenImeiCount(draft: ImeiCountDraft, store: ImeiCountStore = imeiCountStore()): void {
  const id = normalizeBranchId(draft.branchId);
  const map = readMap<ImeiCountDraft>(store, OPEN_KEY);
  if (draft.scans.length === 0) {
    delete map[id];
  } else {
    map[id] = { ...draft, branchId: id };
  }
  store.setItem(OPEN_KEY, JSON.stringify(map));
}

export function finishOpenImeiCount(
  draft: ImeiCountDraft,
  summary: { found: number; missing: number; extras: number; finishedBy: string; finishedAt?: string },
  store: ImeiCountStore = imeiCountStore()
): ImeiCountArchive {
  const id = normalizeBranchId(draft.branchId);
  const open = readMap<ImeiCountDraft>(store, OPEN_KEY);
  delete open[id];
  store.setItem(OPEN_KEY, JSON.stringify(open));
  const done = readMap<ImeiCountArchive>(store, DONE_KEY);
  const archive: ImeiCountArchive = {
    ...draft,
    branchId: id,
    finishedAt: summary.finishedAt || new Date().toISOString(),
    finishedBy: summary.finishedBy,
    found: summary.found,
    missing: summary.missing,
    extras: summary.extras
  };
  done[id] = archive;
  store.setItem(DONE_KEY, JSON.stringify(done));
  return archive;
}

export function readFinishedImeiCount(branchId: string, store: ImeiCountStore = imeiCountStore()): ImeiCountArchive | null {
  return readMap<ImeiCountArchive>(store, DONE_KEY)[normalizeBranchId(branchId)] || null;
}

export function downloadImeiCountReport(params: {
  result: ImeiCountResult;
  branchId?: string;
  status?: 'en_curso' | 'terminado';
}): void {
  const branchId = params.branchId || 'b-matriz';
  const branchTag = getBranchDisplayName(branchId).toLowerCase().replace(/\s+/g, '-');
  const dateTag = new Date().toISOString().slice(0, 10);
  downloadXlsx(`informe-conteo-imei-${branchTag}-${dateTag}.xlsx`, [
    buildImeiCountReportSheet(params)
  ]);
}
