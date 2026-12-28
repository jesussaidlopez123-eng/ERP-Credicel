const MAX_BARCODE_LENGTH = 64;

/** El lector USB suele mandar el guion de CRD-###### como acento, apóstrofo o comilla. */
const SCANNER_HYPHEN_LOOKALIKES = new RegExp(
  '[' +
    [
      "'",
      '`',
      '´',
      '‘',
      '’',
      '‚',
      '‛',
      '′',
      '‵',
      'ʹ',
      'ʻ',
      'ʼ',
      'ʽ',
      'ˊ',
      'ˋ',
      'ˈ',
      'ʾ',
      '＇',
      '｀',
      '˴',
      '´',
      '΄',
      '`',
      '՚',
      '"',
      '“',
      '”',
      '„',
      '‟',
      '″',
      '¨',
      'ʺ',
      'ˮ',
      '˝',
      '^',
      'ˆ',
      '~',
      '˜',
      '¯',
      'ˉ',
      '\u0300',
      '\u0301',
      '\u0341',
      '\u030D',
      '‐',
      '‑',
      '‒',
      '–',
      '—',
      '―',
      '−',
      '﹘',
      '﹣',
      '－',
      '\u00AD',
      '⁃'
    ]
      .map((ch) => ch.replace(/[\\^\-\]]/g, '\\$&'))
      .join('') +
    ']',
  'g'
);

export function replaceScannerHyphenLookalikes(value: string): string {
  return value.replace(SCANNER_HYPHEN_LOOKALIKES, '-');
}

export function formatLoyaltyBarcode(sequence: number): string {
  if (!Number.isInteger(sequence) || sequence < 1) {
    throw new Error('El número de tarjeta debe ser un entero positivo.');
  }
  return `CRD-${String(sequence).padStart(6, '0')}`;
}

export function normalizeBarcode(raw: string): string {
  if (!raw) return '';
  let s = replaceScannerHyphenLookalikes(
    replaceScannerHyphenLookalikes(raw.replace(/[\u0000-\u001F\u007F]/g, '').replace(/\u00A0/g, ' '))
      .normalize('NFKC')
      .trim()
      .toUpperCase()
  );
  if (!s) return '';
  s = (s.split(/[\s,;|]+/)[0] ?? '').trim();
  if (!s) return '';

  if (/^\d+$/.test(s)) {
    const sequence = Number(s);
    if (!Number.isInteger(sequence) || sequence < 1) return s;
    return `CRD-${String(sequence).padStart(6, '0')}`;
  }

  const glued = /^CRD0*(\d+)$/.exec(s);
  if (glued) {
    const sequence = Number(glued[1]);
    if (!Number.isInteger(sequence) || sequence < 1) return s;
    return `CRD-${String(sequence).padStart(6, '0')}`;
  }

  const dashed = /^CRD-0*(\d+)$/.exec(s);
  if (dashed) {
    const sequence = Number(dashed[1]);
    if (!Number.isInteger(sequence) || sequence < 1) return s;
    return `CRD-${String(sequence).padStart(6, '0')}`;
  }

  const embedded = /\bCRD-?0*(\d{1,12})\b/.exec(s);
  if (embedded) {
    const sequence = Number(embedded[1]);
    if (Number.isInteger(sequence) && sequence >= 1) {
      return `CRD-${String(sequence).padStart(6, '0')}`;
    }
  }

  return s.slice(0, MAX_BARCODE_LENGTH);
}

export type BarcodeParseResult =
  | { ok: true; barcodeId: string }
  | { ok: false; error: string; reason: 'empty' | 'format' | 'too_long' };

export function parseLoyaltyBarcode(raw: string): BarcodeParseResult {
  const visible = (raw ?? '')
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .replace(/\u00A0/g, ' ')
    .trim();
  if (!visible) {
    return { ok: false, reason: 'empty', error: 'Escanea o escribe el código de la tarjeta.' };
  }
  const barcodeId = normalizeBarcode(raw);
  if (!barcodeId) {
    return { ok: false, reason: 'empty', error: 'Escanea o escribe el código de la tarjeta.' };
  }
  if (barcodeId.length > MAX_BARCODE_LENGTH) {
    return { ok: false, reason: 'too_long', error: `El código es demasiado largo (máximo ${MAX_BARCODE_LENGTH}).` };
  }
  if (!/^CRD-\d{6,12}$/.test(barcodeId)) {
    const preview = visible.length > 40 ? `${visible.slice(0, 40)}…` : visible;
    return {
      ok: false,
      reason: 'format',
      error: `Formato de código no válido («${preview}»). Debe ser CRD-###### (ejemplo: CRD-000123).`
    };
  }
  return { ok: true, barcodeId };
}
