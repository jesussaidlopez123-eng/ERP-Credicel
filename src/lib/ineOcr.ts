export type IneRead = {
  fullName: string;
  address: string;
  curp: string;
};

const NAME_LABEL = /^N[O0]MBRE\b/i;
const ADDRESS_LABEL = /^(?:D[O0]MICILI[O0]|P[O0]MICILI[O0]|DOMICILIO)\b/i;
const AFTER_ADDRESS = /^(CLAVE|CURP|FECHA|SEXO|SECCI)/i;
const ADDRESS_LINE = /^(C|CALLE|AV|AVE|COL|PRIV|ANDADOR|BLVD|CARR)\b|^\d{5}\b/i;
const STOP = /^(CURP|CLAVE|FECHA|SEXO|SECCI[OÓ]N|A[NÑ]O|VIGENCIA|REGISTRO|ESTADO|MUNICIPIO|LOCALIDAD|EMISI[OÓ]N)\b/i;

function cleanLine(line: string): string {
  return line
    .replace(/[^A-Za-zÁÉÍÓÚÜÑáéíóúüñ0-9#.,\- ]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/[.:]+$/g, '')
    .trim();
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

/** En el nombre no hay números: un 0 leído es una O. */
export function cleanIneName(value: string): string {
  return value.replace(/0/g, 'O');
}

function cleanAddressToken(token: string, allowDigits: boolean): string {
  if (/^\d+[A-Z]?$/i.test(token) || /^#?\d+/.test(token)) return token;
  if (!allowDigits && /[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]/.test(token)) return token.replace(/0/g, 'O');
  if (/[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]/.test(token) && /0/.test(token) && !/^\d/.test(token)) {
    return token.replace(/0/g, 'O');
  }
  return token;
}

/** En la dirección los números van en el número de casa y, sobre todo, al final: código postal. */
export function cleanIneAddress(value: string): string {
  const parts = value.split(/(\s+|,)/);
  const words = parts.filter((part) => part.trim() && part !== ',');
  const lastNumeric = [...words].reverse().find((word) => /\d/.test(word));
  return parts
    .map((part) => {
      if (!part.trim() || part === ',') return part;
      const atEnd = part === lastNumeric || words.indexOf(part) >= Math.max(0, words.length - 3);
      return cleanAddressToken(part, atEnd);
    })
    .join('');
}

function blockAfter(lines: string[], start: RegExp, end: (line: string) => boolean): string[] {
  const at = lines.findIndex((line) => start.test(line));
  if (at < 0) return [];
  const collected: string[] = [];
  const same = lines[at].replace(start, '').replace(/^[.:\-\s]+/, '').trim();
  if (same && !end(same)) collected.push(same);
  for (const line of lines.slice(at + 1)) {
    if (end(line) || STOP.test(line)) break;
    collected.push(line);
  }
  return collected;
}

function addressFromLines(lines: string[]): string[] {
  const labeled = blockAfter(lines, ADDRESS_LABEL, (line) => AFTER_ADDRESS.test(line));
  if (labeled.length > 0) return labeled;
  const start = lines.findIndex((line) => ADDRESS_LINE.test(line));
  if (start < 0) return [];
  const collected: string[] = [];
  for (const line of lines.slice(start)) {
    if (AFTER_ADDRESS.test(line) || STOP.test(line)) break;
    collected.push(line);
  }
  return collected;
}

/** Saca nombre, domicilio y CURP del texto leído en el frente de la INE. */
export function parseIneText(raw: string): IneRead {
  const upper = raw.toUpperCase();
  const compact = upper.replace(/[^A-Z0-9]/g, ' ');
  const labeled = compact.match(/CURP\s+([A-Z0-9]{18})/);
  const tokens = compact.match(/\b[A-Z0-9]{18}\b/g) || [];
  const curp = normalizeCurp(labeled?.[1] || '') || tokens.map(normalizeCurp).find(Boolean) || '';
  const lines = raw
    .split(/\n+/)
    .map(cleanLine)
    .filter(Boolean);
  const nameLines = blockAfter(lines, NAME_LABEL, (line) => ADDRESS_LABEL.test(line) || ADDRESS_LINE.test(line) || AFTER_ADDRESS.test(line))
    .filter((line) => !/^\d+$/.test(line) && !ADDRESS_LABEL.test(line));
  const addressLines = addressFromLines(lines);
  return {
    fullName: titleCase(cleanIneName(nameLines.join(' '))).trim(),
    address: cleanIneAddress(addressLines.join(', ').replace(/\s+,/g, ',')).trim(),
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
