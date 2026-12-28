export type IneRead = {
  fullName: string;
  address: string;
  curp: string;
};

const STOP = /^(DOMICILIO|CURP|CLAVE|FECHA|SEXO|SECCI[OÓ]N|A[NÑ]O|VIGENCIA|REGISTRO|ESTADO|MUNICIPIO|LOCALIDAD|EMISI[OÓ]N)\b/;

function cleanLine(line: string): string {
  return line.replace(/[^A-Za-zÁÉÍÓÚÜÑáéíóúüñ0-9#.,\- ]/g, ' ').replace(/\s+/g, ' ').trim();
}

const DIGIT_FIX: Record<string, string> = { O: '0', Q: '0', I: '1', L: '1', Z: '2', S: '5', B: '8', G: '6' };
const LETTER_FIX: Record<string, string> = { '0': 'O', '1': 'I', '2': 'Z', '5': 'S', '8': 'B', '6': 'G' };

/** Corrige confusiones típicas de lectura: O por 0, I por 1. */
export function normalizeCurp(raw: string): string {
  const compact = raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (compact.length !== 18) return '';
  const chars = compact.split('');
  for (const index of [4, 5, 6, 7, 8, 9, 17]) chars[index] = DIGIT_FIX[chars[index]] || chars[index];
  for (const index of [0, 1, 2, 3, 10, 11, 12, 13, 14, 15]) chars[index] = LETTER_FIX[chars[index]] || chars[index];
  const curp = chars.join('');
  return /^[A-Z]{4}\d{6}[HM][A-Z]{5}[A-Z0-9]\d$/.test(curp) ? curp : '';
}

function titleCase(value: string): string {
  return value
    .toLowerCase()
    .replace(/(^|\s)\S/g, (letter) => letter.toUpperCase());
}

function blockAfter(lines: string[], start: RegExp, end: RegExp): string[] {
  const at = lines.findIndex((line) => start.test(line));
  if (at < 0) return [];
  const collected: string[] = [];
  const same = lines[at].replace(start, '').trim();
  if (same && !end.test(same)) collected.push(same);
  for (const line of lines.slice(at + 1)) {
    if (end.test(line) || STOP.test(line)) break;
    collected.push(line);
  }
  return collected;
}

/** Saca nombre, domicilio y CURP del texto leído en el frente de la INE. */
export function parseIneText(raw: string): IneRead {
  const upper = raw.toUpperCase();
  const labeled = upper.match(/CURP\s*[:\-]?\s*([A-Z0-9]{18})/);
  const tokens = upper.match(/\b[A-Z0-9]{18}\b/g) || [];
  const curp = normalizeCurp(labeled?.[1] || '') || tokens.map(normalizeCurp).find(Boolean) || '';
  const lines = raw
    .split(/\n+/)
    .map(cleanLine)
    .filter(Boolean);
  const nameLines = blockAfter(lines, /^NOMBRE\b/i, /^DOMICILIO\b/i).filter((line) => !/^\d+$/.test(line));
  const addressLines = blockAfter(lines, /^DOMICILIO\b/i, /^(CLAVE|CURP|FECHA|SEXO)\b/i);
  return {
    fullName: titleCase(nameLines.join(' ')).trim(),
    address: addressLines.join(', ').replace(/\s+,/g, ',').trim(),
    curp
  };
}

export async function readInePhoto(photoDataUrl: string): Promise<IneRead> {
  const { createWorker } = await import('tesseract.js');
  const worker = await createWorker('spa');
  try {
    const result = await worker.recognize(photoDataUrl);
    return parseIneText(result.data.text || '');
  } finally {
    await worker.terminate();
  }
}
