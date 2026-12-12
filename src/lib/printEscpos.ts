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

/** Texto que RawBT imprime. Chrome arma rawbt:TEXTO y abre la app. */
export function buildRawBtIntentUrl(text: string): string {
  return `intent:${encodeURIComponent(String(text || ''))}#Intent;scheme=rawbt;package=${RAWBT_PACKAGE};end;`;
}

/**
 * ESC/POS. El base64 va codificado: si lleva / o + sueltos, Chrome muestra error
 * y el ticket no sale. Al abrir, RawBT recibe rawbt:base64,DATOS.
 */
export function buildRawBtEscPosIntentUrl(bytes: Uint8Array): string {
  return `intent:${encodeURIComponent(`base64,${bytesToBase64(bytes)}`)}#Intent;scheme=rawbt;package=${RAWBT_PACKAGE};end;`;
}

/** RawBT recibe bytes ESC/POS; no rasteriza una hoja en blanco. */
export function buildRawBtEscPosUrl(bytes: Uint8Array): string {
  return `rawbt:base64,${bytesToBase64(bytes)}`;
}

export function buildRawBtEscPosDataUrl(bytes: Uint8Array): string {
  return `rawbt:data:application/vnd.escpos;base64,${bytesToBase64(bytes)}`;
}

function launchRawBtUrl(url: string): boolean {
  if (typeof window === 'undefined') return false;
  if (!url || url.length > 500000) return false;
  window.location.href = url;
  return true;
}

export function openRawBtEscPos(bytes: Uint8Array): boolean {
  if (!bytes?.length) return false;
  return launchRawBtUrl(buildRawBtEscPosIntentUrl(bytes));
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
    if (escPos && escPos.length && openRawBtEscPos(escPos)) return 'rawbt';
    if (openRawBtText(plainText)) return 'rawbt';
  }

  imageFallback?.();
  return 'image';
}
