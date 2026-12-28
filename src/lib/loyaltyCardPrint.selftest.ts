import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  assignedInBatch,
  CARD_HEIGHT_MM,
  CARD_WIDTH_MM,
  cardConflict,
  cardPosition,
  cardRange,
  cardSheetLayout,
  code128Bars,
  nextCardNumber,
  normalizeCardPrintState,
  overlappingBatch,
  type CardBatch
} from './loyaltyCardPrint.ts';
import { buildCardPdf, buildCardPdfFiles } from './loyaltyCardPdf.ts';

const a4 = cardSheetLayout(25, 'a4');
assert.equal(a4.perPage, 8);
assert.equal(a4.pages, 4);
const letter = cardSheetLayout(25, 'letter');
assert.equal(letter.perPage, 8);
for (const layout of [a4, letter]) {
  const last = cardPosition(layout, layout.perPage - 1);
  assert.ok(last.x + CARD_WIDTH_MM <= layout.pageWidth - 8);
  assert.ok(last.y + CARD_HEIGHT_MM <= layout.pageHeight - 8);
}

const range = cardRange(12544, 100);
assert.equal(range.fromCode, 'CRD-012544');
assert.equal(range.toCode, 'CRD-012643');
assert.throws(() => cardRange(1, 0));
assert.throws(() => cardRange(1, 2001));
assert.throws(() => cardRange(0, 5));

const batch: CardBatch = { id: 'L1', fromNumber: 100, toNumber: 149, quantity: 50, createdAt: '', createdByName: 'A' };
assert.equal(nextCardNumber(10, ['CRD-000020'], [batch]), 150);
assert.equal(nextCardNumber(10, ['CRD-000200', 'PEND-1'], [batch]), 201);
assert.equal(nextCardNumber(500, ['CRD-000020'], []), 500);

const customers = [{ barcodeId: 'CRD-000120' }, { barcodeId: 'CRD-000300' }];
assert.equal(cardConflict(customers, 100, 149)?.barcodeId, 'CRD-000120');
assert.equal(cardConflict(customers, 121, 299), undefined);
assert.equal(assignedInBatch(customers, batch), 1);
assert.equal(overlappingBatch([batch], 149, 160)?.id, 'L1');
assert.equal(overlappingBatch([batch], 150, 160), undefined);

assert.deepEqual(normalizeCardPrintState(null), { designId: 'none', paper: 'a4', showLogo: true, batches: [] });
assert.equal(normalizeCardPrintState({ designId: 'azul', paper: 'letter', showLogo: false }).showLogo, false);

const bars = code128Bars('CRD-012644');
assert.equal(bars.modules, 123);
assert.equal(bars.bars[0][0], 0);

const logo = `data:image/png;base64,${readFileSync(new URL('../assets/credicel-logo-card.png', import.meta.url)).toString('base64')}`;
const pdf = await buildCardPdf({ codes: cardRange(1, 12).codes, logoDataUrl: logo });
const text = Buffer.from(await pdf.arrayBuffer()).toString('latin1');
assert.ok(text.startsWith('%PDF'));
assert.equal((text.match(/\/Type \/Page\b/g) || []).length, 2);
assert.ok(text.includes('/Subtype /Image'));

const files = await buildCardPdfFiles({ codes: cardRange(1, 5).codes, cardsPerFile: 2, paper: 'letter' });
assert.deepEqual(
  files.map((file) => file.filename),
  [
    'tarjetas-CRD-000001-CRD-000002-parte-1-de-3.pdf',
    'tarjetas-CRD-000003-CRD-000004-parte-2-de-3.pdf',
    'tarjetas-CRD-000005-CRD-000005-parte-3-de-3.pdf'
  ]
);

console.log('loyaltyCardPrint ok');
