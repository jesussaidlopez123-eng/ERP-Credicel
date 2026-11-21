import assert from 'node:assert/strict';
import type { Product } from '../types';
import { accessoryStockAt } from './accessoryInventory.ts';
import { addImeisToProduct, collectProductImeis, imeisAtBranch, unmappedImeis } from './imeiInventory.ts';
import {
  alreadyAbsorbedAccessoryWrite,
  alreadyAbsorbedEquipmentWrite,
  applyInventoryWrite,
  applyLiveCatalog,
  mergePendingInventoryWrites,
  pendingWritesFromUnlistedIngresos,
  pruneAbsorbedInventoryWrites,
  sealProductWithIngresoMovements,
  snapshotInventory
} from './inventoryMerge.ts';
import { moveImeisOnProduct, removeImeisFromProduct } from './imeiInventory.ts';

const mica = (over: Partial<Product> = {}): Product => ({
  id: 'prod-mica',
  code: 'CA01',
  name: 'Micas',
  category: 'accesorio',
  inventoryType: 'accesorio',
  price: 50,
  stock: 0,
  ...over
});

const phone = (over: Partial<Product> = {}): Product => ({
  id: 'prod-phone',
  code: 'EQ-01',
  name: 'SAM A16',
  category: 'equipo_credito',
  inventoryType: 'equipo',
  price: 4000,
  stock: 0,
  ...over
});

const serverAcc = mica({
  stock: 155,
  branchStock: { 'b-navojoa': 155, 'b-huatabampo': 412, 'b-matriz': 0 }
});
const staleHua = mica({
  stock: 412,
  branchStock: { 'b-navojoa': 0, 'b-huatabampo': 412, 'b-matriz': 0 }
});
const afterHuaSale = mica({
  stock: 411,
  branchStock: { 'b-navojoa': 0, 'b-huatabampo': 411, 'b-matriz': 0 }
});

const mergedSale = applyInventoryWrite(serverAcc, afterHuaSale, snapshotInventory(staleHua));
assert.equal(accessoryStockAt(mergedSale, 'b-navojoa'), 155);
assert.equal(accessoryStockAt(mergedSale, 'b-huatabampo'), 411);

const afterNavIngreso = mica({
  stock: 195,
  branchStock: { 'b-navojoa': 195, 'b-huatabampo': 412, 'b-matriz': 0 }
});
const mergedIngreso = applyInventoryWrite(serverAcc, afterNavIngreso, snapshotInventory(serverAcc));
assert.equal(accessoryStockAt(mergedIngreso, 'b-navojoa'), 195);
assert.equal(accessoryStockAt(mergedIngreso, 'b-huatabampo'), 412);

const countedHua = mica({
  stock: 2320 + 391 + 100,
  branchStock: { 'b-matriz': 2320, 'b-navojoa': 391, 'b-huatabampo': 100 }
});
const beforeCount = mica({
  stock: 2320 + 391 + 274,
  branchStock: { 'b-matriz': 2320, 'b-navojoa': 391, 'b-huatabampo': 274 }
});
const landedCount = applyInventoryWrite(countedHua, countedHua, snapshotInventory(beforeCount));
assert.equal(accessoryStockAt(landedCount, 'b-huatabampo'), 100, 'el conteo ya en la nube no debe volver a restar');
assert.equal(accessoryStockAt(landedCount, 'b-matriz'), 2320);
assert.equal(alreadyAbsorbedAccessoryWrite(countedHua, countedHua, snapshotInventory(beforeCount)), true);

const afterAddFix = mica({
  stock: 2320 + 391 + 200,
  branchStock: { 'b-matriz': 2320, 'b-navojoa': 391, 'b-huatabampo': 200 }
});
const addOnce = mica({
  stock: 2320 + 391 + 200,
  branchStock: { 'b-matriz': 2320, 'b-navojoa': 391, 'b-huatabampo': 200 }
});
const wipedDisplay = mica({
  stock: 2320 + 391,
  branchStock: { 'b-matriz': 2320, 'b-navojoa': 391, 'b-huatabampo': 0 }
});
const noDoubleAdd = applyInventoryWrite(afterAddFix, addOnce, snapshotInventory(wipedDisplay));
assert.equal(
  accessoryStockAt(noDoubleAdd, 'b-huatabampo'),
  200,
  'si la nube ya tiene el ingreso, no se suma otra vez'
);

const stillPending = applyInventoryWrite(beforeCount, countedHua, snapshotInventory(beforeCount));
assert.equal(accessoryStockAt(stillPending, 'b-huatabampo'), 100, 'si la nube no ha confirmado, el conteo sí se aplica');

const liveAfterCount = applyLiveCatalog({
  cloud: [countedHua],
  pendingWrites: [{ incoming: countedHua, base: snapshotInventory(beforeCount) }]
});
assert.equal(accessoryStockAt(liveAfterCount[0], 'b-huatabampo'), 100);
assert.equal(
  pruneAbsorbedInventoryWrites([countedHua], [{ incoming: countedHua, base: snapshotInventory(beforeCount) }])
    .length,
  0
);

const afterCountPlusTen = mica({
  stock: 2320 + 391 + 110,
  branchStock: { 'b-matriz': 2320, 'b-navojoa': 391, 'b-huatabampo': 110 }
});
const sequentialBeforeLand = applyLiveCatalog({
  cloud: [beforeCount],
  pendingWrites: [
    { incoming: countedHua, base: snapshotInventory(beforeCount) },
    { incoming: afterCountPlusTen, base: snapshotInventory(countedHua) }
  ]
});
assert.equal(
  accessoryStockAt(sequentialBeforeLand[0], 'b-huatabampo'),
  110,
  'conteo + ingreso en cola deben componerse, no sumar sobre el snapshot viejo'
);

const sequentialAfterFirstLand = applyLiveCatalog({
  cloud: [countedHua],
  pendingWrites: [
    { incoming: countedHua, base: snapshotInventory(beforeCount) },
    { incoming: afterCountPlusTen, base: snapshotInventory(countedHua) }
  ]
});
assert.equal(
  accessoryStockAt(sequentialAfterFirstLand[0], 'b-huatabampo'),
  110,
  'si el conteo ya está en la nube, el ingreso siguiente no se pierde ni se duplica'
);

const lateFirstWrite = applyInventoryWrite(
  afterCountPlusTen,
  countedHua,
  snapshotInventory(beforeCount)
);
assert.equal(
  accessoryStockAt(lateFirstWrite, 'b-huatabampo'),
  110,
  'un reintento viejo del conteo no debe borrar el ingreso que ya se guardó'
);

assert.equal(
  pruneAbsorbedInventoryWrites(
    [afterCountPlusTen],
    [
      { incoming: countedHua, base: snapshotInventory(beforeCount) },
      { incoming: afterCountPlusTen, base: snapshotInventory(countedHua) }
    ]
  ).length,
  0,
  'cuando la nube ya tiene el último ajuste, la cola de ese accesorio se vacía'
);

const serverPhone = phone({
  stock: 2,
  imeiList: ['AAA', 'BBB'],
  branchImeiMap: { 'b-navojoa': ['AAA'], 'b-huatabampo': ['BBB'], 'b-matriz': [] }
});
const stalePhone = phone({
  stock: 1,
  imeiList: ['BBB'],
  branchImeiMap: { 'b-navojoa': [], 'b-huatabampo': ['BBB'], 'b-matriz': [] }
});
const soldHua = phone({
  stock: 0,
  imeiList: [],
  branchImeiMap: { 'b-navojoa': [], 'b-huatabampo': [], 'b-matriz': [] }
});
const mergedPhoneSale = applyInventoryWrite(serverPhone, soldHua, snapshotInventory(stalePhone));
assert.deepEqual(imeisAtBranch(mergedPhoneSale, 'b-navojoa'), ['AAA']);
assert.deepEqual(imeisAtBranch(mergedPhoneSale, 'b-huatabampo'), []);

const addedNav = phone({
  stock: 2,
  imeiList: ['BBB', 'CCC'],
  branchImeiMap: { 'b-navojoa': ['CCC'], 'b-huatabampo': ['BBB'], 'b-matriz': [] }
});
const mergedAdd = applyInventoryWrite(serverPhone, addedNav, snapshotInventory(stalePhone));
assert.deepEqual(imeisAtBranch(mergedAdd, 'b-navojoa').sort(), ['AAA', 'CCC']);
assert.deepEqual(imeisAtBranch(mergedAdd, 'b-huatabampo'), ['BBB']);

const noBaseAcc = applyInventoryWrite(serverAcc, afterHuaSale, null);
assert.equal(accessoryStockAt(noBaseAcc, 'b-navojoa'), 155);
assert.equal(accessoryStockAt(noBaseAcc, 'b-huatabampo'), 412);

const staleNonZero = mica({
  stock: 10,
  branchStock: { 'b-navojoa': 10, 'b-huatabampo': 412, 'b-matriz': 0 }
});
const noBaseStaleQty = applyInventoryWrite(serverAcc, staleNonZero, null);
assert.equal(accessoryStockAt(noBaseStaleQty, 'b-navojoa'), 155);
assert.equal(accessoryStockAt(noBaseStaleQty, 'b-huatabampo'), 412);

const noBasePhone = applyInventoryWrite(serverPhone, soldHua, null);
assert.deepEqual(imeisAtBranch(noBasePhone, 'b-navojoa'), ['AAA']);
assert.deepEqual(imeisAtBranch(noBasePhone, 'b-huatabampo'), ['BBB']);

const staleListIncoming = phone({
  stock: 1,
  imeiList: ['AAA', 'BBB'],
  branchImeiMap: { 'b-navojoa': ['AAA'], 'b-huatabampo': [], 'b-matriz': [] }
});
const noDump = applyInventoryWrite(serverPhone, staleListIncoming, null);
assert.deepEqual(imeisAtBranch(noDump, 'b-navojoa'), ['AAA']);
assert.deepEqual(imeisAtBranch(noDump, 'b-huatabampo'), ['BBB']);
assert.deepEqual(imeisAtBranch(noDump, 'b-matriz'), []);

const strippedIncoming = phone({
  stock: 0,
  imeiList: [],
  branchImeiMap: { 'b-navojoa': [], 'b-huatabampo': [], 'b-matriz': [] }
});
const strippedBase = snapshotInventory(strippedIncoming);
const keepAfterStripView = applyInventoryWrite(serverPhone, strippedIncoming, strippedBase);
assert.deepEqual(imeisAtBranch(keepAfterStripView, 'b-navojoa'), ['AAA']);
assert.deepEqual(imeisAtBranch(keepAfterStripView, 'b-huatabampo'), ['BBB']);

const noDumpWithBase = applyInventoryWrite(serverPhone, staleListIncoming, snapshotInventory(serverPhone));
assert.deepEqual(imeisAtBranch(noDumpWithBase, 'b-navojoa'), ['AAA']);
assert.deepEqual(imeisAtBranch(noDumpWithBase, 'b-huatabampo'), ['BBB']);
assert.deepEqual(imeisAtBranch(noDumpWithBase, 'b-matriz'), []);

const serverAfterTransfer = phone({
  stock: 2,
  imeiList: ['AAA', 'BBB'],
  branchImeiMap: { 'b-navojoa': [], 'b-huatabampo': ['AAA', 'BBB'], 'b-matriz': [] }
});
const staleNavView = phone({
  stock: 2,
  imeiList: ['AAA', 'BBB'],
  branchImeiMap: { 'b-navojoa': ['AAA'], 'b-huatabampo': ['BBB'], 'b-matriz': [] }
});
const noRevert = applyInventoryWrite(serverAfterTransfer, staleNavView, snapshotInventory(staleNavView));
assert.deepEqual(imeisAtBranch(noRevert, 'b-huatabampo').sort(), ['AAA', 'BBB']);
assert.deepEqual(imeisAtBranch(noRevert, 'b-navojoa'), []);

const fromBodega = phone({
  stock: 1,
  imeiList: ['AAA'],
  branchImeiMap: { 'b-navojoa': [], 'b-huatabampo': [], 'b-matriz': ['AAA'] }
});
const toNavojoa = phone({
  stock: 1,
  imeiList: ['AAA'],
  branchImeiMap: { 'b-navojoa': ['AAA'], 'b-huatabampo': [], 'b-matriz': [] }
});
const transferred = applyInventoryWrite(fromBodega, toNavojoa, snapshotInventory(fromBodega));
assert.deepEqual(imeisAtBranch(transferred, 'b-navojoa'), ['AAA']);
assert.deepEqual(imeisAtBranch(transferred, 'b-matriz'), []);

const bothPhones = phone({
  stock: 2,
  imeiList: ['AAA', 'BBB'],
  branchImeiMap: { 'b-navojoa': ['AAA', 'BBB'], 'b-huatabampo': [], 'b-matriz': [] }
});
const afterASold = phone({
  stock: 1,
  imeiList: ['BBB'],
  branchImeiMap: { 'b-navojoa': ['BBB'], 'b-huatabampo': [], 'b-matriz': [] }
});
const tabBSoldOther = phone({
  stock: 1,
  imeiList: ['AAA'],
  branchImeiMap: { 'b-navojoa': ['AAA'], 'b-huatabampo': [], 'b-matriz': [] }
});
const noResurrect = applyInventoryWrite(afterASold, tabBSoldOther, snapshotInventory(bothPhones));
assert.deepEqual(imeisAtBranch(noResurrect, 'b-navojoa'), []);
assert.equal(noResurrect.stock, 0);

const stillTransfer = applyInventoryWrite(
  bothPhones,
  phone({
    stock: 2,
    imeiList: ['AAA', 'BBB'],
    branchImeiMap: { 'b-navojoa': ['BBB'], 'b-huatabampo': ['AAA'], 'b-matriz': [] }
  }),
  snapshotInventory(bothPhones)
);
assert.deepEqual(imeisAtBranch(stillTransfer, 'b-huatabampo'), ['AAA']);
assert.deepEqual(imeisAtBranch(stillTransfer, 'b-navojoa'), ['BBB']);

const serverCleanImei = phone({
  stock: 1,
  imeiList: ['351299123456789'],
  branchImeiMap: { 'b-navojoa': ['351299123456789'], 'b-huatabampo': [], 'b-matriz': [] }
});
const incomingDirtyImei = phone({
  stock: 1,
  imeiList: [']351299123456789'],
  branchImeiMap: { 'b-navojoa': [']351299123456789'], 'b-huatabampo': [], 'b-matriz': [] }
});
const noDupFormat = applyInventoryWrite(serverCleanImei, incomingDirtyImei, null);
assert.equal(noDupFormat.stock, 1);
assert.equal(imeisAtBranch(noDupFormat, 'b-navojoa').length, 1);
assert.deepEqual(imeisAtBranch(noDupFormat, 'b-navojoa'), ['351299123456789']);

const incomingAimC1 = phone({
  stock: 1,
  imeiList: [']C1351299123456789'],
  branchImeiMap: { 'b-navojoa': [']C1351299123456789'], 'b-huatabampo': [], 'b-matriz': [] }
});
const keepFifteen = applyInventoryWrite(serverCleanImei, incomingAimC1, null);
assert.deepEqual(imeisAtBranch(keepFifteen, 'b-navojoa'), ['351299123456789']);
assert.notEqual(imeisAtBranch(keepFifteen, 'b-navojoa')[0], '135129912345678');

const serverWithOrphan = phone({
  stock: 2,
  imeiList: ['AAA', 'LEGACY'],
  branchImeiMap: { 'b-navojoa': ['AAA'], 'b-huatabampo': [], 'b-matriz': [] }
});
const keepLegacy = applyInventoryWrite(
  serverWithOrphan,
  phone({
    stock: 2,
    imeiList: ['AAA', 'LEGACY'],
    branchImeiMap: { 'b-navojoa': ['AAA'], 'b-huatabampo': [], 'b-matriz': [] }
  }),
  snapshotInventory(serverWithOrphan)
);
assert.deepEqual(imeisAtBranch(keepLegacy, 'b-navojoa'), ['AAA']);
assert.ok(unmappedImeis(keepLegacy).includes('LEGACY'));

const injectOrphan = applyInventoryWrite(
  serverPhone,
  phone({
    stock: 3,
    imeiList: ['AAA', 'BBB', 'NEWORPHAN'],
    branchImeiMap: { 'b-navojoa': ['AAA'], 'b-huatabampo': ['BBB'], 'b-matriz': [] }
  }),
  snapshotInventory(serverPhone)
);
assert.deepEqual(imeisAtBranch(injectOrphan, 'b-navojoa'), ['AAA']);
assert.deepEqual(imeisAtBranch(injectOrphan, 'b-huatabampo'), ['BBB']);
assert.ok(unmappedImeis(injectOrphan).includes('NEWORPHAN'));

const ingresoWithLoose = applyInventoryWrite(
  phone({
    stock: 0,
    imeiList: [],
    branchImeiMap: { 'b-navojoa': [], 'b-huatabampo': [], 'b-matriz': [] }
  }),
  phone({
    stock: 2,
    imeiList: ['NAV1', 'NAV2'],
    branchImeiMap: { 'b-navojoa': ['NAV1'], 'b-huatabampo': [], 'b-matriz': [] }
  }),
  snapshotInventory(
    phone({
      stock: 0,
      imeiList: [],
      branchImeiMap: { 'b-navojoa': [], 'b-huatabampo': [], 'b-matriz': [] }
    })
  )
);
assert.deepEqual(imeisAtBranch(ingresoWithLoose, 'b-navojoa').sort(), ['NAV1', 'NAV2']);
assert.deepEqual(unmappedImeis(ingresoWithLoose), []);

const newOnlyLoose = applyInventoryWrite(null, phone({
  stock: 1,
  imeiList: ['SOLO'],
  branchImeiMap: { 'b-navojoa': [], 'b-huatabampo': [], 'b-matriz': [] }
}));
assert.deepEqual(unmappedImeis(newOnlyLoose), ['SOLO']);
assert.deepEqual(imeisAtBranch(newOnlyLoose, 'b-matriz'), []);

const newWithDest = applyInventoryWrite(null, phone({
  stock: 2,
  imeiList: ['H1', 'H2'],
  branchImeiMap: { 'b-huatabampo': ['H1'], 'b-navojoa': [], 'b-matriz': [] }
}));
assert.deepEqual(imeisAtBranch(newWithDest, 'b-huatabampo').sort(), ['H1', 'H2']);
assert.deepEqual(unmappedImeis(newWithDest), []);

const pendingFirstLote = phone({
  stock: 2,
  imeiList: ['MTZ1', 'MTZ2'],
  branchImeiMap: { 'b-matriz': ['MTZ1', 'MTZ2'], 'b-navojoa': [], 'b-huatabampo': [] }
});
const secondLoteWhileFirstInFlight = phone({
  stock: 4,
  imeiList: ['MTZ1', 'MTZ2', 'HUA1', 'HUA2'],
  branchImeiMap: {
    'b-matriz': ['MTZ1', 'MTZ2'],
    'b-navojoa': [],
    'b-huatabampo': ['HUA1', 'HUA2']
  }
});
const sequentialLote = applyInventoryWrite(
  phone({
    stock: 0,
    imeiList: [],
    branchImeiMap: { 'b-matriz': [], 'b-navojoa': [], 'b-huatabampo': [] }
  }),
  secondLoteWhileFirstInFlight,
  snapshotInventory(pendingFirstLote)
);
assert.deepEqual(imeisAtBranch(sequentialLote, 'b-matriz').sort(), ['MTZ1', 'MTZ2']);
assert.deepEqual(imeisAtBranch(sequentialLote, 'b-huatabampo').sort(), ['HUA1', 'HUA2']);

const staleHuaLote = phone({
  stock: 2,
  imeiList: ['HUA1', 'HUA2'],
  branchImeiMap: { 'b-matriz': [], 'b-navojoa': [], 'b-huatabampo': ['HUA1', 'HUA2'] }
});
const keepMatrizWhileHuaIngreso = applyInventoryWrite(
  pendingFirstLote,
  staleHuaLote,
  snapshotInventory(pendingFirstLote)
);
assert.deepEqual(imeisAtBranch(keepMatrizWhileHuaIngreso, 'b-matriz').sort(), ['MTZ1', 'MTZ2']);
assert.deepEqual(imeisAtBranch(keepMatrizWhileHuaIngreso, 'b-huatabampo').sort(), ['HUA1', 'HUA2']);

const emptyServerPhone = phone({
  stock: 0,
  imeiList: [],
  branchImeiMap: { 'b-matriz': [], 'b-navojoa': [], 'b-huatabampo': [] }
});
const ingresoMatriz = phone({
  stock: 1,
  imeiList: ['351577551904545'],
  branchImeiMap: { 'b-matriz': ['351577551904545'], 'b-navojoa': [], 'b-huatabampo': [] }
});
const mergedNewImei = applyInventoryWrite(emptyServerPhone, ingresoMatriz, snapshotInventory(emptyServerPhone));
assert.deepEqual(imeisAtBranch(mergedNewImei, 'b-matriz'), ['351577551904545']);

const scannedIngreso = addImeisToProduct(emptyServerPhone, 'b-matriz', ['351577551904545']);
const mergedScanned = applyInventoryWrite(
  emptyServerPhone,
  scannedIngreso,
  snapshotInventory(emptyServerPhone)
);
assert.deepEqual(
  imeisAtBranch(mergedScanned, 'b-matriz'),
  ['351577551904545'],
  'El alta con addImeisToProduct no debe perder el IMEI al mezclar con la nube vacía'
);

const liveKeepsQueuedImei = applyLiveCatalog({
  cloud: [emptyServerPhone],
  pendingWrites: [{ incoming: ingresoMatriz, base: snapshotInventory(emptyServerPhone) }]
});
assert.deepEqual(collectProductImeis(liveKeepsQueuedImei[0]), ['351577551904545']);

const mergedPending = mergePendingInventoryWrites(
  [{ incoming: emptyServerPhone, base: null }],
  [{ incoming: ingresoMatriz, base: snapshotInventory(emptyServerPhone) }]
);
assert.equal(mergedPending.length, 2);
assert.deepEqual(collectProductImeis(mergedPending[1].incoming), ['351577551904545']);

const bothPhonesForChain = phone({
  stock: 2,
  imeiList: ['AAA', 'BBB'],
  branchImeiMap: { 'b-navojoa': ['AAA', 'BBB'], 'b-huatabampo': [], 'b-matriz': [] }
});
const afterTransferA = moveImeisOnProduct(bothPhonesForChain, 'b-navojoa', 'b-huatabampo', ['AAA']);
const afterSaleB = removeImeisFromProduct(afterTransferA, ['BBB']);
const liveTransferThenSale = applyLiveCatalog({
  cloud: [bothPhonesForChain],
  pendingWrites: [
    { incoming: afterTransferA, base: snapshotInventory(bothPhonesForChain) },
    { incoming: afterSaleB, base: snapshotInventory(afterTransferA) }
  ]
});
assert.deepEqual(
  imeisAtBranch(liveTransferThenSale[0], 'b-huatabampo'),
  ['AAA'],
  'traspaso de A + venta de B del mismo modelo deben coexistir en la cola'
);
assert.deepEqual(imeisAtBranch(liveTransferThenSale[0], 'b-navojoa'), []);

const cloudAfterTransfer = afterTransferA;
const liveSaleAfterTransferLanded = applyLiveCatalog({
  cloud: [cloudAfterTransfer],
  pendingWrites: [
    { incoming: afterTransferA, base: snapshotInventory(bothPhonesForChain) },
    { incoming: afterSaleB, base: snapshotInventory(afterTransferA) }
  ]
});
assert.deepEqual(imeisAtBranch(liveSaleAfterTransferLanded[0], 'b-huatabampo'), ['AAA']);
assert.deepEqual(imeisAtBranch(liveSaleAfterTransferLanded[0], 'b-navojoa'), []);
assert.equal(
  pruneAbsorbedInventoryWrites(
    [cloudAfterTransfer],
    [
      { incoming: afterTransferA, base: snapshotInventory(bothPhonesForChain) },
      { incoming: afterSaleB, base: snapshotInventory(afterTransferA) }
    ]
  ).length,
  1,
  'si el traspaso ya está en la nube, solo queda la venta pendiente'
);

const afterSecondTransfer = moveImeisOnProduct(afterTransferA, 'b-huatabampo', 'b-matriz', ['AAA']);
const lateFirstTransfer = applyInventoryWrite(
  afterSecondTransfer,
  afterTransferA,
  snapshotInventory(bothPhonesForChain)
);
assert.deepEqual(
  imeisAtBranch(lateFirstTransfer, 'b-matriz'),
  ['AAA'],
  'un reintento viejo del traspaso no debe regresar el IMEI desde Matriz a Huatabampo'
);
assert.equal(
  alreadyAbsorbedEquipmentWrite(
    afterSecondTransfer,
    afterTransferA,
    snapshotInventory(bothPhonesForChain)
  ),
  true
);
assert.equal(
  alreadyAbsorbedEquipmentWrite(
    bothPhonesForChain,
    afterTransferA,
    snapshotInventory(bothPhonesForChain)
  ),
  false,
  'si la nube sigue en origen, el traspaso aún no está absorbido'
);

const a08HuaOnly = phone({
  id: 'prod-a08',
  name: 'SAMSUMG A08',
  stock: 1,
  imeiList: ['356694381595719'],
  branchImeiMap: { 'b-huatabampo': ['356694381595719'], 'b-matriz': [], 'b-navojoa': [] }
});
const kardexHeal = pendingWritesFromUnlistedIngresos({
  cloud: [a08HuaOnly],
  movements: [
    {
      id: 'mov-a08',
      type: 'ingreso',
      productId: 'prod-a08',
      targetBranchId: 'b-matriz',
      imeis: ['356694381631555'],
      timestamp: '2026-11-12T22:06:14.000Z'
    } as never
  ]
});
assert.equal(kardexHeal.length, 1);
assert.deepEqual(imeisAtBranch(kardexHeal[0].incoming, 'b-matriz'), ['356694381631555']);
assert.deepEqual(imeisAtBranch(kardexHeal[0].incoming, 'b-huatabampo'), ['356694381595719']);

const liveFromKardex = applyLiveCatalog({
  cloud: [a08HuaOnly],
  movements: [
    {
      id: 'mov-a08',
      type: 'ingreso',
      productId: 'prod-a08',
      targetBranchId: 'b-matriz',
      imeis: ['356694381631555'],
      timestamp: '2026-11-12T22:06:14.000Z'
    } as never
  ]
});
assert.ok(collectProductImeis(liveFromKardex[0]).includes('356694381631555'));

const soldKeepsOut = pendingWritesFromUnlistedIngresos({
  cloud: [a08HuaOnly],
  movements: [
    {
      id: 'mov-a08',
      type: 'ingreso',
      productId: 'prod-a08',
      targetBranchId: 'b-matriz',
      imeis: ['356694381631555'],
      timestamp: '2026-11-12T22:06:14.000Z'
    } as never,
    {
      id: 'mov-venta',
      type: 'venta',
      productId: 'prod-a08',
      imeis: ['356694381631555'],
      timestamp: '2026-11-12T22:30:00.000Z'
    } as never
  ]
});
assert.equal(soldKeepsOut.length, 0);

const sealedIngreso = sealProductWithIngresoMovements(a08HuaOnly, [
  { imeis: ['356694381631555'], targetBranchId: 'b-matriz' }
]);
assert.deepEqual(imeisAtBranch(sealedIngreso, 'b-matriz'), ['356694381631555']);
assert.deepEqual(imeisAtBranch(sealedIngreso, 'b-huatabampo'), ['356694381595719']);
const mergedThenSealed = sealProductWithIngresoMovements(
  applyInventoryWrite(a08HuaOnly, a08HuaOnly, snapshotInventory(a08HuaOnly)),
  [{ imeis: ['356694381631555'], targetBranchId: 'b-matriz' }]
);
assert.ok(collectProductImeis(mergedThenSealed).includes('356694381631555'));

console.log('inventoryMerge self-test ok');
