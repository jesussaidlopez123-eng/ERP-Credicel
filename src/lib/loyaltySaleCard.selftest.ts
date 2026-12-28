import assert from 'node:assert/strict';
import { loyaltyFromSale, loyaltyPlatformFromSale, pendingLoyaltyFromSale, pendingLoyaltyId, saleCardReady, whatsappDigits } from './loyaltySaleCard.ts';

assert.equal(loyaltyPlatformFromSale('CrediYa'), 'KREDIYA');
assert.equal(loyaltyPlatformFromSale('PayJoy'), 'PAYJOY');
assert.equal(whatsappDigits('52 644 123 4567'), '6441234567');
assert.equal(pendingLoyaltyId('35 123'), 'pend-35123');

const card = pendingLoyaltyFromSale({
  clientName: 'Ana López',
  whatsapp: '6441234567',
  platform: 'CrediYa',
  model: 'Galaxy A16',
  imei: '351234567890123',
  installmentAmount: 350,
  totalWeeks: 40,
  inePhotoDataUrl: 'data:image/jpeg;base64,abc',
  barcodeId: '',
  branchId: 'b-matriz',
  branchName: 'Matriz',
  operatorName: 'Caja',
  ticketId: 't-1',
  now: '2026-12-28T06:00:00.000Z'
});
assert.equal(card.cardPending, true);
assert.equal(card.barcodeId, '');
assert.equal(card.platform, 'KREDIYA');
assert.equal(card.whatsapp, '6441234567');
assert.equal(card.originTicketId, 't-1');
const assigned = loyaltyFromSale({
  clientName: 'Ana López',
  whatsapp: '6441234567',
  platform: 'CrediYa',
  model: 'Galaxy A16',
  imei: '351234567890123',
  installmentAmount: 350,
  totalWeeks: 40,
  inePhotoDataUrl: 'data:image/jpeg;base64,abc',
  barcodeId: 'CRD-000123',
  branchId: 'b-matriz',
  branchName: 'Matriz',
  operatorName: 'Caja',
  ticketId: 't-1',
  now: '2026-12-28T06:00:00.000Z'
});
assert.equal(assigned.cardPending, false);
assert.equal(assigned.barcodeId, 'CRD-000123');
assert.equal(assigned.id, 'CRD-000123');
assert.equal(saleCardReady({ whatsapp: '6441234567', installmentAmount: 350, totalWeeks: 40, inePhotoDataUrl: 'data:image/jpeg;base64,abc', barcodeId: 'CRD-000123' }), null);
assert.equal(saleCardReady({ whatsapp: '123', installmentAmount: 350, totalWeeks: 40, inePhotoDataUrl: 'data:image/jpeg;base64,abc', barcodeId: 'CRD-000123' }), 'El WhatsApp debe tener 10 dígitos.');
assert.equal(saleCardReady({ whatsapp: '6441234567', installmentAmount: 350, totalWeeks: 40, inePhotoDataUrl: '', barcodeId: 'CRD-000123' }), 'Falta la foto de la INE.');
assert.equal(saleCardReady({ whatsapp: '6441234567', installmentAmount: 350, totalWeeks: 40, inePhotoDataUrl: 'data:image/jpeg;base64,abc', barcodeId: '' }), 'Escanea o escribe el código de la tarjeta.');
