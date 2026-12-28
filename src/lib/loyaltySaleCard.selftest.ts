import assert from 'node:assert/strict';
import { loyaltyFromSale, loyaltyPlatformFromSale, saleCardReady, whatsappDigits } from './loyaltySaleCard.ts';

assert.equal(loyaltyPlatformFromSale('CrediYa'), 'KREDIYA');
assert.equal(loyaltyPlatformFromSale('PayJoy'), 'PAYJOY');
assert.equal(whatsappDigits('52 644 123 4567'), '6441234567');

const input = {
  clientName: 'Ana López',
  whatsapp: '6441234567',
  platform: 'CrediYa',
  model: 'Galaxy A16',
  imei: '351234567890123',
  installmentAmount: 350,
  totalWeeks: 40,
  inePhotoDataUrl: 'data:image/jpeg;base64,abc',
  barcodeId: 'CRD-000123',
  address: 'Calle Juárez 120',
  tagCurp: 'LOGM800101MSLPRR09',
  branchId: 'b-matriz',
  branchName: 'Matriz',
  operatorName: 'Caja',
  ticketId: 't-1',
  now: '2026-12-28T06:00:00.000Z'
};
const card = loyaltyFromSale(input);
assert.equal(card.cardPending, false);
assert.equal(card.barcodeId, 'CRD-000123');
assert.equal(card.platform, 'KREDIYA');
assert.equal(card.address, 'Calle Juárez 120');
assert.equal(card.originTicketId, 't-1');

const ready = {
  whatsapp: '6441234567',
  installmentAmount: 350,
  totalWeeks: 40,
  inePhotoDataUrl: 'data:image/jpeg;base64,abc',
  barcodeId: 'CRD-000123',
  address: 'Calle Juárez 120',
  tagCurp: 'LOGM800101MSLPRR09'
};
assert.equal(saleCardReady(ready), null);
assert.equal(saleCardReady({ ...ready, whatsapp: '123' }), 'El WhatsApp debe tener 10 dígitos.');
assert.equal(saleCardReady({ ...ready, inePhotoDataUrl: '' }), 'Falta la foto de la INE.');
assert.equal(saleCardReady({ ...ready, barcodeId: '' }), 'Escanea o escribe el código de la tarjeta.');
assert.equal(saleCardReady({ ...ready, address: '' }), 'Falta la dirección de la INE.');
