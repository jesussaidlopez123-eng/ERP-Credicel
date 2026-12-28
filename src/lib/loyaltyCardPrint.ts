import JsBarcode from 'jsbarcode';
import { formatLoyaltyBarcode, normalizeBarcode } from './loyaltyBarcode';

/** Tarjeta de crédito ISO/IEC 7810 ID-1, en milímetros. */
export const CARD_WIDTH_MM = 85.6;
export const CARD_HEIGHT_MM = 53.98;
export const MAX_CARD_BATCH = 2000;
export const CARDS_PER_PDF_FILE = 200;
export const CARD_HISTORY_LIMIT = 50;

export type CardPaper = 'a4' | 'letter';
export const CARD_PAPERS: Record<CardPaper, { label: string; width: number; height: number }> = {
  a4: { label: 'A4', width: 210, height: 297 },
  letter: { label: 'Carta', width: 215.9, height: 279.4 }
};

export type CardPresetId = 'azul' | 'blanco-azul' | 'midnight' | 'verde';
export type CardDesignId = CardPresetId | 'custom' | 'none';

export type CardPreset = {
  id: CardPresetId;
  label: string;
  description: string;
  textColor: string;
  accentColor: string;
  gradient: [string, string];
};

export const CARD_PRESETS: CardPreset[] = [
  { id: 'azul', label: 'Azul CREDICEL', description: 'Gradiente azul marca', textColor: '#FFFFFF', accentColor: '#7EB6FF', gradient: ['#0045A5', '#002a66'] },
  { id: 'blanco-azul', label: 'Blanco / Azul', description: 'Fondo claro con marca', textColor: '#0045A5', accentColor: '#0045A5', gradient: ['#FFFFFF', '#D6E4F7'] },
  { id: 'midnight', label: 'Midnight', description: 'Oscuro con acento azul', textColor: '#E8F0FF', accentColor: '#0045A5', gradient: ['#0B1120', '#243056'] },
  { id: 'verde', label: 'Verde suave', description: 'Toque fresco + marca', textColor: '#0045A5', accentColor: '#1B7A4E', gradient: ['#E8F5EE', '#BFE0CD'] }
];

export function cardPreset(id: string | null | undefined): CardPreset | undefined {
  return CARD_PRESETS.find((preset) => preset.id === id);
}

/** Posiciones dentro de la tarjeta, compartidas por la vista previa y el PDF. */
export const CARD_ART = {
  logoWidth: 9,
  logoHeight: 9 * (61 / 72),
  logoMargin: 2.4,
  barcodeWidth: CARD_WIDTH_MM * 0.78,
  barcodeHeight: 14,
  barcodeY: CARD_HEIGHT_MM * 0.42,
  bandPad: 2,
  bandExtra: 10,
  textOffset: 5
};

export type CardSheetLayout = {
  paper: CardPaper;
  pageWidth: number;
  pageHeight: number;
  cols: number;
  rows: number;
  perPage: number;
  pages: number;
  marginX: number;
  marginY: number;
  gap: number;
};

export function cardSheetLayout(quantity: number, paper: CardPaper = 'a4'): CardSheetLayout {
  const { width, height } = CARD_PAPERS[paper];
  const margin = 8;
  const gap = 3;
  const cols = Math.min(2, Math.max(1, Math.floor((width - margin * 2 + gap) / (CARD_WIDTH_MM + gap))));
  const rows = Math.max(1, Math.floor((height - margin * 2 + gap) / (CARD_HEIGHT_MM + gap)));
  const perPage = cols * rows;
  return {
    paper,
    pageWidth: width,
    pageHeight: height,
    cols,
    rows,
    perPage,
    pages: Math.max(1, Math.ceil(quantity / perPage)),
    marginX: (width - (cols * CARD_WIDTH_MM + (cols - 1) * gap)) / 2,
    marginY: (height - (rows * CARD_HEIGHT_MM + (rows - 1) * gap)) / 2,
    gap
  };
}

export function cardPosition(layout: CardSheetLayout, indexOnPage: number): { x: number; y: number } {
  const col = indexOnPage % layout.cols;
  const row = Math.floor(indexOnPage / layout.cols);
  return {
    x: layout.marginX + col * (CARD_WIDTH_MM + layout.gap),
    y: layout.marginY + row * (CARD_HEIGHT_MM + layout.gap)
  };
}

export function cardSequenceOf(barcodeId: string): number | null {
  const match = /^CRD-(\d+)$/.exec(normalizeBarcode(barcodeId || ''));
  const value = match ? Number(match[1]) : 0;
  return Number.isInteger(value) && value > 0 ? value : null;
}

export function cardRange(fromNumber: number, quantity: number) {
  if (!Number.isInteger(fromNumber) || fromNumber < 1) throw new Error('El número inicial debe ser un entero positivo.');
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_CARD_BATCH) {
    throw new Error(`La cantidad debe ser entre 1 y ${MAX_CARD_BATCH}.`);
  }
  const toNumber = fromNumber + quantity - 1;
  if (toNumber > 999_999_999_999) throw new Error('El número inicial es demasiado grande.');
  const codes = Array.from({ length: quantity }, (_, index) => formatLoyaltyBarcode(fromNumber + index));
  return { codes, fromNumber, toNumber, fromCode: codes[0], toCode: codes[codes.length - 1], quantity };
}

export type CardBatch = {
  id: string;
  fromNumber: number;
  toNumber: number;
  quantity: number;
  createdAt: string;
  createdByName: string;
};

export type CardPrintState = {
  designId: CardDesignId;
  paper: CardPaper;
  showLogo: boolean;
  batches: CardBatch[];
};

export function normalizeCardPrintState(raw: Partial<CardPrintState> | null | undefined): CardPrintState {
  const designId: CardDesignId = raw?.designId === 'custom' || cardPreset(raw?.designId) ? (raw!.designId as CardDesignId) : 'none';
  const batches = (Array.isArray(raw?.batches) ? raw!.batches : [])
    .filter((batch) => Number.isInteger(batch?.fromNumber) && Number.isInteger(batch?.toNumber) && batch.toNumber >= batch.fromNumber)
    .slice(0, CARD_HISTORY_LIMIT);
  return {
    designId,
    paper: raw?.paper === 'letter' ? 'letter' : 'a4',
    showLogo: raw?.showLogo !== false,
    batches
  };
}

export function nextCardNumber(stored: number, usedCodes: string[], batches: CardBatch[]): number {
  let next = Math.max(1, Math.round(stored) || 1);
  for (const code of usedCodes) {
    const sequence = cardSequenceOf(code);
    if (sequence) next = Math.max(next, sequence + 1);
  }
  for (const batch of batches) next = Math.max(next, batch.toNumber + 1);
  return next;
}

export function cardConflict<T extends { barcodeId: string }>(customers: T[], fromNumber: number, toNumber: number): T | undefined {
  return customers.find((customer) => {
    const sequence = cardSequenceOf(customer.barcodeId);
    return sequence != null && sequence >= fromNumber && sequence <= toNumber;
  });
}

export function assignedInBatch(customers: { barcodeId: string }[], batch: Pick<CardBatch, 'fromNumber' | 'toNumber'>): number {
  return customers.filter((customer) => {
    const sequence = cardSequenceOf(customer.barcodeId);
    return sequence != null && sequence >= batch.fromNumber && sequence <= batch.toNumber;
  }).length;
}

export function overlappingBatch(batches: CardBatch[], fromNumber: number, toNumber: number): CardBatch | undefined {
  return batches.find((batch) => batch.fromNumber <= toNumber && batch.toNumber >= fromNumber);
}

/** Barras Code 128 como tramos [inicio, ancho] en módulos. */
export function code128Bars(code: string): { modules: number; bars: [number, number][] } {
  const target: { encodings?: { data: string }[] } = {};
  JsBarcode(target, code, { format: 'CODE128' });
  const bits = (target.encodings || []).map((part) => part.data).join('');
  const bars: [number, number][] = [];
  for (let i = 0; i < bits.length; i += 1) {
    if (bits[i] !== '1') continue;
    const start = i;
    while (bits[i + 1] === '1') i += 1;
    bars.push([start, i - start + 1]);
  }
  return { modules: bits.length, bars };
}
