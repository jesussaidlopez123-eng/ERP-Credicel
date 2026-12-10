import { bytesToBase64, utf8ToBase64 } from './escpos';
import { isAndroidPrintHost, isRestrictedPrintHost } from './printWindow';

const RAWBT_PACKAGE = 'ru.a402d.rawbtprinter';

export type ThermalPrintChannel = 'rawbt' | 'image';

export function prefersEscPosText(
  ua: string = typeof navigator === 'undefined' ? '' : navigator.userAgent,
  maxTouchPoints: number = typeof navigator === 'undefined' ? 0 : navigator.maxTouchPoints || 0
): boolean {
  return isAndroidPrintHost(ua) && isRestrictedPrintHost(ua, maxTouchPoints);
}

export function buildRawBtTextUrl(text: string): string {
  return `rawbt:${encodeURIComponent(String(text || ''))}`;
}

export function buildRawBtPlainDataUrl(text: string): string {
  return `rawbt:data:text/plain;base64,${utf8ToBase64(String(text || ''))}`;
}

/** Texto UTF-8 por ACTION_SEND. RawBT lo imprime con la codificación ya configurada. */
export function buildRawBtIntentUrl(text: string): string {
  const body = encodeURIComponent(String(text || ''));
  return `intent:#Intent;action=android.intent.action.SEND;type=text/plain;package=${RAWBT_PACKAGE};S.android.intent.extra.TEXT=${body};end;`;
}

/**
 * Bytes en un extra, no en la ruta. `intent:base64,/` hace que Chrome muestre error
 * y tape la caja. RawBT lee `base64,...` en ru.a402d.rawbtprinter.extra.DATA.
 */
export function buildRawBtEscPosIntentUrl(bytes: Uint8Array): string {
  const data = encodeURIComponent(`base64,${bytesToBase64(bytes)}`);
  return `intent:#Intent;action=ru.a402d.rawbtprinter.action.PRINT_RAWBT;package=${RAWBT_PACKAGE};S.ru.a402d.rawbtprinter.extra.DATA=${data};end;`;
}

/** RawBT recibe bytes ESC/POS; no rasteriza una hoja en blanco. */
export function buildRawBtEscPosUrl(bytes: Uint8Array): string {
  return `rawbt:base64,${bytesToBase64(bytes)}`;
}

export function buildRawBtEscPosDataUrl(bytes: Uint8Array): string {
  return `rawbt:data:application/vnd.escpos;base64,${bytesToBase64(bytes)}`;
}

function launchRawBtUrl(url: string): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  if (!url || url.length > 500000) return false;
  const a = document.createElement('a');
  a.href = url;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  return true;
}

export function openRawBtEscPos(bytes: Uint8Array): boolean {
  if (!bytes?.length) return false;
  const intent = buildRawBtEscPosIntentUrl(bytes);
  if (intent.length <= 180000 && launchRawBtUrl(intent)) return true;
  if (launchRawBtUrl(buildRawBtEscPosUrl(bytes))) return true;
  return launchRawBtUrl(buildRawBtEscPosDataUrl(bytes));
}

export function openRawBtText(text: string): boolean {
  const body = String(text || '');
  if (!body.trim()) return false;
  return launchRawBtUrl(buildRawBtIntentUrl(body));
}

export async function printThermalTicket(
  plainText: string,
  imageFallback?: () => void,
  escPos?: Uint8Array
): Promise<ThermalPrintChannel> {
  if (typeof window === 'undefined') return 'image';

  if (prefersEscPosText()) {
    if (openRawBtText(plainText)) return 'rawbt';
    if (escPos && escPos.length && openRawBtEscPos(escPos)) return 'rawbt';
  }

  imageFallback?.();
  return 'image';
}
