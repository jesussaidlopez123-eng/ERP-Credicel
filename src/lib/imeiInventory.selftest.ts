import assert from 'node:assert/strict';
import type { Product, SaleTicket } from '../types';
import {
  addImeisToProduct,
  applyEquipmentIntegrity,
  findImeiKardexIngreso,
  imeisNotOnProduct,
  auditEquipmentInventory,
  collectSoldImeis,
  collectSoldImeisFromMovements,
  phoneImeisOnTicket,
  findImeiOnCatalog,
  findSoldImeiTicket,
  slimProductForTicket,
  ticketOwnsSoldImei,
  imeisAtBranch,
  inferEquipmentDest,
  locateImeiOnProduct,
  canonicalImei,
  imeisEqual,
  moveImeisOnProduct,
  normalizeImei,
  removeImeisFromProduct,
  sanitizeEquipmentProduct,
  sealEquipmentWrite,
  toInventoryBranchId,
  traceImei,
  unmappedImeis
} from './imeiInventory.ts';

const phone = (over: Partial<Product> = {}): Product => ({
  id: 'prod-x',
  code: 'CE-01',
  name: 'Redmi Note',
  category: 'equipo_credito',
  inventoryType: 'equipo',
  price: 4000,
  stock: 2,
  ...over
});

assert.equal(normalizeImei('  3512 99  '), '351299');
assert.equal(canonicalImei('351299123456789'), '351299123456789');
assert.equal(canonicalImei(']C1351299123456789'), '351299123456789');
assert.equal(canonicalImei(']A0351299123456789'), '351299123456789');
assert.equal(canonicalImei(']C351299123456789'), '351299123456789');
assert.notEqual(canonicalImei(']C1351299123456789'), '135129912345678');
assert.equal(imeisEqual('351299123456789', ']351299123456789'), true);
assert.equal(imeisEqual('351299123456789', ']C1351299123456789'), true);
assert.equal(imeisEqual('351299123456789', '3512991234567890'), true);
assert.equal(imeisEqual('351299123456789', '135129912345678'), false);
assert.equal(imeisEqual('HUA111', 'NAV111'), false);
assert.equal(toInventoryBranchId('all'), 'b-matriz');
assert.equal(toInventoryBranchId('Administracion'), 'b-matriz');
assert.equal(toInventoryBranchId('sucursal-rara'), 'b-matriz');
assert.equal(toInventoryBranchId('navojoa'), 'b-navojoa');

const hidden = sanitizeEquipmentProduct(
  phone({
    stock: 1,
    imeiList: ['111111111111111'],
    branchImeiMap: { all: ['111111111111111'], 'b-nav': ['222222222222222'] }
  })
);
assert.deepEqual(hidden.branchImeiMap?.['b-matriz'], ['111111111111111']);
assert.deepEqual(hidden.branchImeiMap?.['b-navojoa'], ['222222222222222']);
assert.equal(hidden.stock, 2);
assert.ok(!hidden.branchImeiMap?.all);

const soldStay = removeImeisFromProduct(
  phone({
    branchImeiMap: { 'b-matriz': ['AAA'], 'b-navojoa': ['BBB'] },
    imeiList: ['AAA', 'BBB'],
    stock: 2
  }),
  ['bbb']
);
assert.deepEqual(soldStay.branchImeiMap?.['b-matriz'], ['AAA']);
assert.deepEqual(soldStay.branchImeiMap?.['b-navojoa'], []);
assert.equal(soldStay.stock, 1);

const scannedOff = removeImeisFromProduct(
  phone({
    branchImeiMap: { 'b-navojoa': ['351299123456789'] },
    imeiList: ['351299123456789'],
    stock: 1
  }),
  [']351299123456789']
);
assert.deepEqual(scannedOff.branchImeiMap?.['b-navojoa'], []);
assert.equal(scannedOff.stock, 0);

const moved = moveImeisOnProduct(
  phone({
    branchImeiMap: { 'b-matriz': ['CCC'], 'b-navojoa': [], 'b-huatabampo': [] },
    imeiList: ['CCC'],
    stock: 1
  }),
  'b-matriz',
  'b-huatabampo',
  ['CCC']
);
assert.deepEqual(imeisAtBranch(moved, 'b-huatabampo'), ['CCC']);
assert.deepEqual(imeisAtBranch(moved, 'b-matriz'), []);

const added = addImeisToProduct(phone({ stock: 0, imeiList: [] }), 'b-navojoa', ['DDD']);
assert.deepEqual(imeisAtBranch(added, 'b-navojoa'), ['DDD']);
assert.deepEqual(imeisNotOnProduct(added, ['DDD', 'EEE']), ['EEE']);
assert.deepEqual(
  imeisNotOnProduct(
    addImeisToProduct(phone({ stock: 0, imeiList: [] }), 'b-navojoa', ['351299123456789']),
    [']C1351299123456789']
  ),
  []
);

const scannedIn = addImeisToProduct(
  phone({
    branchImeiMap: { 'b-navojoa': ['351299123456789'] },
    imeiList: ['351299123456789'],
    stock: 1
  }),
  'b-navojoa',
  [']C351299123456789']
);
assert.equal(scannedIn.stock, 1);
assert.deepEqual(imeisAtBranch(scannedIn, 'b-navojoa'), ['351299123456789']);

const scannedAim = addImeisToProduct(phone({ stock: 0, imeiList: [] }), 'b-navojoa', [']C1351299123456789']);
assert.deepEqual(imeisAtBranch(scannedAim, 'b-navojoa'), ['351299123456789']);
const keepStored = addImeisToProduct(scannedIn, 'b-huatabampo', [']C1351299123456789']);
assert.deepEqual(imeisAtBranch(keepStored, 'b-huatabampo'), ['351299123456789']);
assert.equal(keepStored.stock, 1);

const scannedMove = moveImeisOnProduct(
  phone({
    branchImeiMap: { 'b-matriz': ['351299123456789'], 'b-navojoa': [], 'b-huatabampo': [] },
    imeiList: ['351299123456789'],
    stock: 1
  }),
  'b-matriz',
  'b-navojoa',
  [']351299123456789']
);
assert.deepEqual(imeisAtBranch(scannedMove, 'b-navojoa'), ['351299123456789']);
assert.deepEqual(imeisAtBranch(scannedMove, 'b-matriz'), []);
assert.equal(scannedMove.stock, 1);

const loc = locateImeiOnProduct(
  phone({ branchImeiMap: { all: ['EEE'] }, imeiList: ['EEE'] }),
  'eee'
);
assert.equal(loc?.branchId, 'b-matriz');
assert.equal(loc?.hidden, true);

const preferHua = locateImeiOnProduct(
  phone({
    branchImeiMap: { 'b-bodega': ['HUA111'], 'b-huatabampo': ['HUA111'] },
    imeiList: ['HUA111']
  }),
  'HUA111'
);
assert.equal(preferHua?.branchId, 'b-huatabampo');
assert.equal(preferHua?.hidden, false);

const dangling = sanitizeEquipmentProduct(
  phone({
    stock: 2,
    imeiList: ['AAA', 'BBB'],
    branchImeiMap: { 'b-navojoa': ['AAA'] }
  })
);
assert.deepEqual(imeisAtBranch(dangling, 'b-navojoa'), ['AAA']);
assert.deepEqual(imeisAtBranch(dangling, 'b-matriz'), []);
assert.deepEqual(dangling.imeiList?.includes('BBB'), true);
assert.equal(dangling.stock, 2);
assert.equal(locateImeiOnProduct(dangling, 'BBB')?.unassigned, true);
assert.equal(locateImeiOnProduct(dangling, 'AAA')?.branchId, 'b-navojoa');

const sealedToNav = sealEquipmentWrite(
  phone({
    stock: 1,
    imeiList: ['351299123456789'],
    branchImeiMap: { 'b-matriz': [], 'b-navojoa': [], 'b-huatabampo': [] }
  }),
  'b-navojoa'
);
assert.deepEqual(imeisAtBranch(sealedToNav, 'b-navojoa'), ['351299123456789']);
assert.deepEqual(unmappedImeis(sealedToNav), []);

const sealedByMap = sealEquipmentWrite(
  phone({
    stock: 2,
    imeiList: ['AAA', 'BBB'],
    branchImeiMap: { 'b-huatabampo': ['AAA'], 'b-navojoa': [], 'b-matriz': [] }
  })
);
assert.equal(inferEquipmentDest(sealedByMap), 'b-huatabampo');
assert.deepEqual(imeisAtBranch(sealedByMap, 'b-huatabampo').sort(), ['AAA', 'BBB']);
assert.deepEqual(unmappedImeis(sealedByMap), []);

const noGuess = sealEquipmentWrite(
  phone({
    stock: 1,
    imeiList: ['CCC'],
    branchImeiMap: { 'b-matriz': [], 'b-navojoa': [], 'b-huatabampo': [] }
  })
);
assert.deepEqual(unmappedImeis(noGuess), ['CCC']);
assert.equal(inferEquipmentDest(noGuess), undefined);

const ticket = {
  id: 't1',
  folio: 'NAV-0101-001',
  timestamp: '2026-09-01T18:00:00.000Z',
  branchId: 'b-navojoa',
  branchName: 'Navojoa',
  operatorName: 'Said',
  items: [
    {
      product: { id: 'prod-x', code: 'CE-01', name: 'Redmi Note', category: 'equipo_credito', price: 4000, stock: 0 },
      quantity: 1,
      unitPrice: 4000,
      totalPrice: 4000,
      paymentMethod: 'Efectivo',
      metadata: { saleType: 'contado', imei: 'FFF' }
    }
  ]
} as unknown as SaleTicket;

const sold = collectSoldImeis([ticket]);
assert.equal(sold.has('FFF'), true);

const reconciled = applyEquipmentIntegrity(
  [
    phone({
      branchImeiMap: { 'b-navojoa': ['FFF', 'GGG'] },
      imeiList: ['FFF', 'GGG'],
      stock: 2
    })
  ],
  sold
);
assert.deepEqual(reconciled.changed[0].imeiList, ['GGG']);
assert.equal(reconciled.changed[0].stock, 1);

const traced = traceImei('FFF', { products: reconciled.next, tickets: [ticket] });
assert.equal(traced.status, 'vendido');
assert.equal(traced.ticket?.folio, 'NAV-0101-001');

const stillListed = phone({
  branchImeiMap: { 'b-navojoa': ['FFF'] },
  imeiList: ['FFF'],
  stock: 1
});
const tracedListed = traceImei('FFF', { products: [stillListed], tickets: [ticket] });
assert.equal(tracedListed.status, 'vendido');

const onlyImeisField = phone({
  imeis: ['3512 991234567'],
  imeiList: [],
  branchImeiMap: { 'b-navojoa': [], 'b-huatabampo': [], 'b-matriz': [] }
});
const catalogHit = findImeiOnCatalog([onlyImeisField], '3512991234567');
assert.equal(catalogHit?.product.id, 'prod-x');

const soldHit = findSoldImeiTicket([ticket], 'fff');
assert.equal(soldHit?.folio, 'NAV-0101-001');

const fatTicket: SaleTicket = {
  ...ticket,
  imeis: ['FFF'],
  items: [
    {
      ...ticket.items[0],
      product: {
        ...ticket.items[0].product,
        imei: 'AAA',
        imeis: ['AAA', 'FFF', 'BBB'],
        imeiList: ['AAA', 'FFF', 'BBB'],
        branchImeiMap: { 'b-matriz': ['AAA', 'FFF'], 'b-navojoa': ['BBB'], 'b-huatabampo': [] }
      }
    }
  ]
};
assert.equal(ticketOwnsSoldImei(fatTicket, 'FFF'), true);
assert.equal(ticketOwnsSoldImei(fatTicket, 'AAA'), false);
assert.equal(findSoldImeiTicket([fatTicket], 'AAA'), undefined);
const slimmed = slimProductForTicket(fatTicket.items[0].product, 'FFF');
assert.deepEqual(slimmed.imeiList, ['FFF']);
assert.equal(slimmed.imei, 'FFF');
assert.equal(slimmed.branchImeiMap, undefined);
assert.equal(traceImei('AAA', { products: [], tickets: [fatTicket] }).status, 'no_encontrado');

const vanishedIngreso = traceImei('MTZ2', {
  products: [],
  tickets: [],
  movements: [
    {
      id: 'mov-1',
      timestamp: '2026-11-06T20:16:00.000Z',
      type: 'ingreso',
      productId: 'prod-x',
      productCode: 'CE-01',
      productName: 'Redmi Note',
      quantity: 1,
      operatorName: 'Teresa',
      details: 'Paquete de ingreso',
      imeis: ['MTZ2']
    }
  ]
});
assert.equal(vanishedIngreso.status, 'sin_ticket');
assert.equal(vanishedIngreso.ticket, undefined);

const cancelledTicket = { ...ticket, id: 't-cancel', estado: 'CANCELADA' as const };
assert.equal(collectSoldImeis([cancelledTicket]).has('FFF'), false);
assert.equal(findSoldImeiTicket([cancelledTicket], 'FFF'), undefined);
const stillOnShelf = phone({
  branchImeiMap: { 'b-navojoa': ['FFF'] },
  imeiList: ['FFF'],
  stock: 1,
  branchStock: { 'b-matriz': 0, 'b-navojoa': 1, 'b-huatabampo': 0 }
});
const cancelledTrace = traceImei('FFF', { products: [stillOnShelf], tickets: [cancelledTicket] });
assert.equal(cancelledTrace.status, 'disponible');

const healthyAudit = auditEquipmentInventory(
  [
    phone({
      branchImeiMap: { 'b-navojoa': ['AAA'], 'b-huatabampo': ['BBB'], 'b-matriz': [] },
      imeiList: ['AAA', 'BBB'],
      stock: 2,
      branchStock: { 'b-matriz': 0, 'b-navojoa': 1, 'b-huatabampo': 1 }
    })
  ],
  []
);
assert.equal(healthyAudit.imeisSealed, true);
assert.equal(healthyAudit.totals['b-navojoa'], 1);
assert.equal(healthyAudit.unassigned, 0);

const messyAudit = auditEquipmentInventory(
  [
    phone({
      id: 'prod-a',
      code: 'CE-01',
      name: 'Redmi A',
      imeiList: ['ORPHAN1', 'DUP111'],
      branchImeiMap: { 'b-navojoa': ['DUP111'], 'b-huatabampo': [], 'b-matriz': [] },
      stock: 2,
      branchStock: { 'b-matriz': 0, 'b-navojoa': 1, 'b-huatabampo': 0 }
    }),
    phone({
      id: 'prod-b',
      code: 'CE-02',
      name: 'Redmi B',
      imeiList: ['DUP111'],
      branchImeiMap: { 'b-huatabampo': ['DUP111'], 'b-navojoa': [], 'b-matriz': [] },
      stock: 1,
      branchStock: { 'b-matriz': 0, 'b-navojoa': 0, 'b-huatabampo': 1 }
    })
  ],
  []
);
assert.ok(messyAudit.unassigned >= 1);
assert.ok(messyAudit.duplicates >= 1);
assert.equal(messyAudit.issues.some((i) => i.origin === 'humano' && i.kind === 'unassigned'), true);
assert.equal(messyAudit.issues.some((i) => i.origin === 'humano' && i.kind === 'duplicate'), true);

const soldGhost = auditEquipmentInventory(
  [
    phone({
      branchImeiMap: { 'b-navojoa': ['FFF'] },
      imeiList: ['FFF'],
      stock: 1,
      branchStock: { 'b-matriz': 0, 'b-navojoa': 1, 'b-huatabampo': 0 }
    })
  ],
  [ticket]
);
assert.ok(soldGhost.soldListed >= 1);
assert.equal(soldGhost.imeisSealed, false);
assert.equal(soldGhost.issues.some((i) => i.origin === 'sistema' && i.kind === 'sold_listed'), true);

const firstIngreso = findImeiKardexIngreso(
  [
    {
      id: 'mov-2',
      type: 'ingreso',
      timestamp: '2026-11-12T18:14:13.000Z',
      imeis: ['351577551904545']
    },
    {
      id: 'mov-1',
      type: 'ingreso',
      timestamp: '2026-11-11T19:54:13.000Z',
      imeis: ['351577551904545']
    }
  ] as never,
  '351577551904545'
);
assert.equal(firstIngreso?.id, 'mov-1');

const afterCancelKardex = collectSoldImeisFromMovements([
  {
    id: 'mov-in',
    type: 'ingreso',
    timestamp: '2026-11-03T22:47:12.183Z',
    imeis: ['357049604735502']
  },
  {
    id: 'mov-sale',
    type: 'venta',
    timestamp: '2026-11-16T18:06:51.890Z',
    imeis: ['357049604735502']
  },
  {
    id: 'mov-rev',
    type: 'ENTRADA',
    timestamp: '2026-11-16T20:00:00.000Z',
    details: 'Reversa de inventario por eliminación de Ticket #7SAYAP',
    imeis: ['357049604735502']
  }
] as never);
assert.equal(afterCancelKardex.has('357049604735502'), false, 'la reversa debe quitar el IMEI de vendidos');

const stillSoldKardex = collectSoldImeisFromMovements([
  {
    id: 'mov-sale-only',
    type: 'venta',
    timestamp: '2026-11-16T18:06:51.890Z',
    imeis: ['357049604735502']
  }
] as never);
assert.equal(stillSoldKardex.has('357049604735502'), true);

assert.deepEqual(
  phoneImeisOnTicket({
    id: 't-cancel',
    imeis: ['357049604735502'],
    items: [
      {
        product: { id: 'prod-1786752197273', name: 'Enganche SAM A17 (CrediYa)', category: 'equipo_credito' },
        quantity: 1,
        unitPrice: 800,
        totalPrice: 800,
        metadata: { imei: '357049604735502', saleType: 'credito' }
      }
    ]
  } as never),
  ['357049604735502']
);

console.log('imeiInventory self-test ok');
