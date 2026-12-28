import { parseLoyaltyBarcode } from './loyaltyBarcode';
import type { LoyaltyCustomer, LoyaltyPlatform } from './loyaltyRules';

export function loyaltyPlatformFromSale(raw: string): LoyaltyPlatform {
  return raw.toUpperCase().includes('PAY') ? 'PAYJOY' : 'KREDIYA';
}

export function whatsappDigits(raw: string): string {
  return raw.replace(/\D/g, '').slice(-10);
}

export type SaleCardInput = {
  clientName: string;
  whatsapp: string;
  platform: string;
  model: string;
  imei: string;
  installmentAmount: number;
  totalWeeks: number;
  inePhotoDataUrl: string;
  barcodeId: string;
  address: string;
  tagCurp: string;
  branchId: string;
  branchName: string;
  operatorName: string;
  ticketId: string;
  whatsappConsent?: boolean;
  now?: string;
};

export function saleCardReady(input: {
  whatsapp: string;
  installmentAmount: number;
  totalWeeks: number;
  inePhotoDataUrl: string;
  barcodeId: string;
  address: string;
  tagCurp: string;
}): string | null {
  if (whatsappDigits(input.whatsapp).length !== 10) return 'El WhatsApp debe tener 10 dígitos.';
  if (!(input.installmentAmount > 0)) return 'El abono semanal es obligatorio.';
  if (!Number.isInteger(input.totalWeeks) || input.totalWeeks < 1) return 'Las semanas totales son obligatorias.';
  if (!input.inePhotoDataUrl.startsWith('data:image/')) return 'Falta la foto de la INE.';
  if (!input.address.trim()) return 'Falta la dirección de la INE.';
  if (input.tagCurp.trim().length < 10) return 'Falta la CURP de la INE.';
  const parsed = parseLoyaltyBarcode(input.barcodeId);
  if (parsed.ok === false) return parsed.error;
  return null;
}

export function loyaltyFromSale(input: SaleCardInput): LoyaltyCustomer {
  const parsed = parseLoyaltyBarcode(input.barcodeId);
  if (parsed.ok === false) throw new Error(parsed.error);
  const now = input.now || new Date().toISOString();
  const whatsapp = whatsappDigits(input.whatsapp);
  return {
    id: parsed.barcodeId,
    barcodeId: parsed.barcodeId,
    cardPending: false,
    fullName: input.clientName.trim(),
    phone: whatsapp,
    whatsapp,
    platform: loyaltyPlatformFromSale(input.platform),
    model: input.model.trim(),
    imei: input.imei.trim(),
    tagCurp: input.tagCurp.trim().toUpperCase(),
    address: input.address.trim(),
    installmentAmount: input.installmentAmount,
    totalWeeks: input.totalWeeks,
    currentStreak: 0,
    paidInstallments: 0,
    status: 'activo',
    branchId: input.branchId,
    branchName: input.branchName,
    createdByName: input.operatorName,
    createdAt: now,
    updatedAt: now,
    originTicketId: input.ticketId,
    ...(input.whatsappConsent ? { whatsappConsent: true, whatsappConsentAt: now } : {}),
    inePhotoDataUrl: input.inePhotoDataUrl
  };
}
