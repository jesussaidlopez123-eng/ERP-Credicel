import assert from 'node:assert/strict';
import { bytesToBase64, clipLine, encodeCp850, EscPosBuilder, isCode39Safe, pairLine, wrapLine } from './escpos.ts';
import {
  buildCorteTicketEscPos,
  buildCorteTicketPlainText,
  buildExpenseTicketEscPos,
  buildExpenseTicketPlainText,
  buildSaleTicketEscPos,
  buildSaleTicketPlainText
} from './escposTickets.ts';
import {
  buildRawBtEscPosIntentUrl,
  buildRawBtEscPosUrl,
  buildRawBtIntentUrl,
  buildRawBtTextUrl,
  prefersEscPosText
} from './printEscpos.ts';
import { isAndroidPrintHost } from './printWindow.ts';
import type { Expense, SaleTicket } from '../types.ts';
import type { CorteTicketView } from './corteTicket.ts';

assert.deepEqual(wrapLine('ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789', 10), [
  'ABCDEFGHIJ',
  'KLMNOPQRST',
  'UVWXYZ0123',
  '456789'
]);
assert.equal(pairLine('TOTAL', '$12.00', 16), 'TOTAL     $12.00');
assert.equal(clipLine('ABCDEFGHIJKLMNOPQRSTUVWXYZ012345', 32).length, 32);
assert.equal(clipLine('corto', 32), 'corto');
assert.equal(isCode39Safe('NAV-1910-042'), true);
assert.equal(isCode39Safe('hola!'), false);

const nTilde = encodeCp850('niño');
assert.equal(nTilde[2], 0xa4, 'ñ en CP850');
assert.equal(encodeCp850('¡Hola!')[0], 0xad);

const built = new EscPosBuilder().init().align('left').line('CREDI CEL').toBytes();
assert.ok(built[0] === 0x1b && built[1] === 0x40, 'ESC @ init');
assert.ok(bytesToBase64(built).length > 8);
assert.ok(!Array.from(built).includes(0x1d), 'ticket simple sin GS (barcode/corte)');

const ticket: SaleTicket = {
  id: 'TCK-1',
  folio: 'HUA-1910-007',
  timestamp: '2026-10-19T12:00:00.000Z',
  branchId: 'b-huatabampo',
  operatorName: 'Geraldín',
  total: 499,
  paymentMethod: 'Efectivo',
  cashReceived: 500,
  change: 1,
  items: [
    {
      cartItemId: 'c1',
      quantity: 1,
      unitPrice: 499,
      totalPrice: 499,
      product: { id: 'p1', code: 'CEL-1', name: 'Moto G', category: 'equipo_credito', price: 499, stock: 1 },
      metadata: {
        saleType: 'contado',
        financingPlatform: 'Contado',
        deviceModel: 'Moto G 32',
        imei: '351111111111111',
        clientName: 'María',
        fullPrice: 499
      }
    }
  ]
};

const saleText = buildSaleTicketPlainText(ticket, { name: 'Huatabampo' });
assert.match(saleText, /CREDI CEL/);
assert.match(saleText, /HUA-1910-007/);
assert.match(saleText, /CELULAR CONTADO/);
assert.match(saleText, /IMEI 351111111111111/);
assert.match(saleText, /TOTAL/);
assert.match(saleText, /Efectivo/);
assert.match(saleText, /Recibido/);
assert.match(saleText, /Cambio/);
assert.ok(!saleText.includes('<div'), 'texto plano, no HTML');
assert.ok(!saleText.includes('\x1b'), 'el respaldo de texto no lleva ESC binario');
assert.ok(!/\n{3,}$/.test(saleText), 'sin cola de renglones vacíos que empujen el rollo');

const saleBytes = buildSaleTicketEscPos(ticket, { name: 'Huatabampo' });
const saleList = Array.from(saleBytes);
const saleAscii = String.fromCharCode(...saleBytes.filter((b) => b >= 32 && b < 127));
assert.match(saleAscii, /CREDI CEL/);
assert.equal(saleBytes[0], 0x1b);
assert.equal(saleBytes[1], 0x40, 'ESC @ init');
assert.ok(!saleList.includes(0x0c), 'sin form feed de página');
assert.ok(
  saleList.some((b, i) => b === 0x1d && saleList[i + 1] === 0x21 && saleList[i + 2] === 0x10),
  'letra alto x2'
);
assert.ok(
  saleList.some((b, i) => b === 0x1d && saleList[i + 1] === 0x56 && saleList[i + 2] === 0x42 && saleList[i + 3] === 0x00),
  'corte parcial sin avance extra'
);
const feedIdx = saleList.findIndex((b, i) => b === 0x1b && saleList[i + 1] === 0x64);
assert.ok(feedIdx >= 0, 'avanza unas líneas para el cuchillo');
assert.ok(saleList[feedIdx + 2] <= 2, 'no alimenta un pedazo enorme de papel');

const escUrl = buildRawBtEscPosUrl(saleBytes);
assert.match(escUrl, /^rawbt:base64,/);
assert.ok(!escUrl.includes('%1B'), 'bytes en base64, no URL-encoded');
const intentUrl = buildRawBtEscPosIntentUrl(saleBytes);
assert.match(intentUrl, /^intent:base64%2C/);
assert.equal(intentUrl.includes('intent:base64,'), false, 'el base64 crudo rompe Chrome');
assert.equal(/[^%]\/|^intent:base64\//.test(intentUrl), false);
assert.match(intentUrl, /#Intent;scheme=rawbt;package=ru\.a402d\.rawbtprinter;end;/);
const encoded = intentUrl.slice('intent:'.length, intentUrl.indexOf('#Intent;'));
assert.equal(decodeURIComponent(encoded), `base64,${bytesToBase64(saleBytes)}`);
const textUrl = buildRawBtIntentUrl(saleText);
assert.match(textUrl, /^intent:/);
assert.match(textUrl, /#Intent;scheme=rawbt;package=ru\.a402d\.rawbtprinter;end;/);
assert.match(textUrl, /CREDI%20CEL/);
assert.equal(textUrl.includes('\n'), false, 'el salto de línea no puede romper el enlace');
assert.equal(textUrl.includes('action=android.intent.action.SEND'), false);

const expense: Expense = {
  id: 'EXP-ABC-1',
  amount: 80,
  concept: 'Pasajes Navojoa',
  timestamp: '2026-10-19T13:00:00.000Z',
  operatorName: 'Teresa',
  branchId: 'b-matriz'
};
assert.match(buildExpenseTicketPlainText(expense, { name: 'Matriz' }), /VALE DE SALIDA/);
assert.match(buildExpenseTicketPlainText(expense, { name: 'Matriz' }), /Pasajes Navojoa/);
const expBytes = buildExpenseTicketEscPos(expense, { name: 'Matriz' });
assert.ok(expBytes.length > 20);

const corte: CorteTicketView = {
  folio: 'CTX-TURNO',
  branchName: 'Matriz',
  operatorName: 'Teresa',
  dateStr: '19/10/2026',
  timeStr: '11:00 a. m.',
  accesoriosTotal: 100,
  accesoriosCount: 1,
  abonosTotal: 0,
  abonosCount: 0,
  enganchesTotal: 0,
  enganchesCount: 0,
  reparacionesTotal: 0,
  reparacionesCount: 0,
  recargasTotal: 0,
  recargasCount: 0,
  totalSales: 100,
  totalExpenses: 20,
  netIncome: 80,
  cashSales: 100,
  cardSales: 0,
  transferSales: 0,
  initialCashFund: 80,
  expectedCashInDrawer: 160,
  items: [
    { quantity: 1, productName: 'Mica', ticketFolio: 'MTZ-1910-001', paymentMethod: 'Efectivo', time: '10:00', totalPrice: 100 },
    { quantity: 1, productName: 'MOTO G06', ticketFolio: 'MTZ-1910-002', paymentMethod: 'Efectivo', time: '10:20', totalPrice: 3900, imei: '359158767245502' }
  ],
  expenses: [{ concept: 'Agua', amount: 20 }]
};
function assertFits58(label: string, text: string): void {
  for (const line of text.split('\n')) {
    assert.ok(line.length <= 32, `${label} supera 58mm: "${line}" (${line.length})`);
  }
}

const corteText = buildCorteTicketPlainText(corte);
assert.match(corteText, /CORTE DE CAJA/);
assert.match(corteText, /Ingresos/);
assert.match(corteText, /Fondo anterior/);
assert.match(corteText, /Tarjetas/);
assert.match(corteText, /Efectivo total/);
assert.match(corteText, /EFE /);
assert.match(corteText, /FIN DE CORTE/);
assert.match(corteText, /Mica/);
assert.match(corteText, /5502/);
assert.equal(corteText.includes('IMEI 359158767245502'), false);
assert.equal(corteText.includes('Abono (0)'), false);
assert.equal(corteText.includes('ARTICULOS'), false);
assertFits58('corte', corteText);
assert.ok(buildCorteTicketEscPos(corte).length > 20);

const rawbt = buildRawBtTextUrl(saleText);
assert.match(rawbt, /^rawbt:/);
assert.match(rawbt, /CREDI%20CEL|CREDI CEL/);
assert.ok(!rawbt.startsWith('intent:'), 'texto por esquema rawbt, no intent binario');
assert.ok(!rawbt.includes('<'), 'url sin HTML');

assert.equal(isAndroidPrintHost('Mozilla/5.0 (Linux; Android 13; SM-T220) Chrome/120'), true);
assert.equal(isAndroidPrintHost('Mozilla/5.0 (iPad; CPU OS 17_0)'), false);
assert.equal(
  prefersEscPosText('Mozilla/5.0 (Linux; Android 13; SM-T220) AppleWebKit/537.36 Chrome/120.0.0.0 Mobile Safari/537.36', 5),
  true
);
assert.equal(prefersEscPosText('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120', 0), false);

console.log('escpos self-test ok');
