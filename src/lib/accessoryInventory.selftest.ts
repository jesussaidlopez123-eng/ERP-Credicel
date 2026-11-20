import assert from 'node:assert/strict';
import type { Product } from '../types';
import {
  accessoryStockAt,
  accessoryTotalStock,
  addAccessoryStock,
  applyAccessoryIntegrity,
  moveAccessoryStock,
  removeAccessoryStock,
  sanitizeAccessoryProduct,
  setAccessoryStock
} from './accessoryInventory.ts';

const mica = (over: Partial<Product> = {}): Product => ({
  id: 'prod-mica',
  code: 'CA-01',
  name: 'Mica 15',
  category: 'accesorio',
  inventoryType: 'accesorio',
  price: 150,
  stock: 10,
  ...over
});

const hidden = sanitizeAccessoryProduct(
  mica({
    stock: 8,
    branchStock: { all: 5, 'b-nav': 3, 'b-navojoa': 2 }
  })
);
assert.equal(accessoryStockAt(hidden, 'b-matriz'), 5);
assert.equal(accessoryStockAt(hidden, 'b-navojoa'), 2);
assert.equal(hidden.stock, 7);
assert.ok(!hidden.branchStock?.all);

const noDoubleAlias = sanitizeAccessoryProduct(
  mica({
    stock: 200,
    branchStock: { 'b-matriz': 100, all: 100, matriz: 100 }
  })
);
assert.equal(accessoryStockAt(noDoubleAlias, 'b-matriz'), 100);
assert.equal(noDoubleAlias.stock, 100);

const legacy = sanitizeAccessoryProduct(mica({ stock: 4 }));
assert.equal(accessoryStockAt(legacy, 'b-matriz'), 4);
assert.equal(accessoryStockAt(legacy, 'b-navojoa'), 0);

const soldLocal = removeAccessoryStock(
  mica({
    stock: 6,
    branchStock: { 'b-matriz': 1, 'b-navojoa': 4, 'b-huatabampo': 1 }
  }),
  'b-navojoa',
  4
);
assert.equal(accessoryStockAt(soldLocal, 'b-navojoa'), 0);
assert.equal(soldLocal.stock, 2);

const soldFromHidden = removeAccessoryStock(
  mica({
    stock: 10,
    branchStock: { all: 10 }
  }),
  'b-navojoa',
  3
);
assert.equal(accessoryTotalStock(soldFromHidden), 10);
assert.equal(accessoryStockAt(soldFromHidden, 'b-matriz'), 10);
assert.equal(accessoryStockAt(soldFromHidden, 'b-navojoa'), 0);

const moved = moveAccessoryStock(
  mica({
    stock: 5,
    branchStock: { 'b-matriz': 5, 'b-navojoa': 0, 'b-huatabampo': 0 }
  }),
  'b-matriz',
  'b-huatabampo',
  2
);
assert.equal(accessoryStockAt(moved, 'b-matriz'), 3);
assert.equal(accessoryStockAt(moved, 'b-huatabampo'), 2);

const added = addAccessoryStock(mica({ stock: 0, branchStock: emptyLike() }), 'all', 6);
assert.equal(accessoryStockAt(added, 'b-matriz'), 6);

const reconciled = applyAccessoryIntegrity([
  mica({ stock: 3, branchStock: { all: 3, 'b-navojoa': 1 } })
]);
assert.equal(reconciled.changed.length, 1);
assert.equal(reconciled.changed[0].stock, 4);

const counted = setAccessoryStock(
  mica({
    stock: 2320 + 391 + 274,
    branchStock: { 'b-matriz': 2320, 'b-navojoa': 391, 'b-huatabampo': 274 }
  }),
  'b-huatabampo',
  763
);
assert.equal(accessoryStockAt(counted, 'b-huatabampo'), 763);
assert.equal(accessoryStockAt(counted, 'b-matriz'), 2320);
const countedMtz = setAccessoryStock(counted, 'b-matriz', 1000);
assert.equal(accessoryStockAt(countedMtz, 'b-matriz'), 1000);
assert.equal(accessoryStockAt(countedMtz, 'b-huatabampo'), 763);
assert.equal(accessoryStockAt(countedMtz, 'b-navojoa'), 391);

console.log('accessoryInventory self-test ok');

function emptyLike(): Record<string, number> {
  return { 'b-matriz': 0, 'b-navojoa': 0, 'b-huatabampo': 0 };
}
