import type { InventoryMovement, Product, SaleTicket } from '../types';
import {
  applyCatalogIntegrity,
  emptyBranchStock,
  sanitizeAccessoryProduct,
  visibleAccessoryStock
} from './accessoryInventory';
import {
  addImeisToProduct,
  collectProductImeis,
  collectSoldImeis,
  collectSoldImeisFromMovements,
  emptyBranchImeiMap,
  canonicalBranchImeiMap,
  canonicalImei,
  imeiDigits,
  imeisEqual,
  isEquipmentProduct,
  listHasImei,
  normalizeImei,
  sanitizeEquipmentProduct,
  sealEquipmentWrite,
  inferEquipmentDest,
  storedImeiInList,
  toInventoryBranchId,
  unmappedImeis,
  INVENTORY_BRANCH_IDS
} from './imeiInventory';

export type InventorySnapshot = {
  branchStock?: Record<string, number>;
  branchImeiMap?: Record<string, string[]>;
  imeiList?: string[];
  imeis?: string[];
  imei?: string;
  stock?: number;
};

export function snapshotInventory(product: Product): InventorySnapshot {
  return {
    branchStock: product.branchStock ? { ...product.branchStock } : undefined,
    branchImeiMap: product.branchImeiMap
      ? Object.fromEntries(Object.entries(product.branchImeiMap).map(([k, v]) => [k, [...(v || [])]]))
      : undefined,
    imeiList: product.imeiList ? [...product.imeiList] : undefined,
    imeis: product.imeis ? [...product.imeis] : undefined,
    imei: product.imei,
    stock: product.stock
  };
}

function asProductForStock(incoming: Product, snap: InventorySnapshot): Product {
  const imeiList = snap.imeiList;
  const imeis = snap.imeis;
  return {
    ...incoming,
    branchStock: snap.branchStock,
    branchImeiMap: snap.branchImeiMap,
    imeiList,
    imeis,
    imei: snap.imei || imeiList?.[0] || imeis?.[0] || '',
    stock: snap.stock ?? incoming.stock
  };
}

function accessoryStockDistance(
  a: Record<string, number>,
  b: Record<string, number>
): number {
  return INVENTORY_BRANCH_IDS.reduce(
    (n, id) => n + Math.abs((a[id] || 0) - (b[id] || 0)),
    0
  );
}

function accessoryDeltaStock(
  server: Record<string, number>,
  incoming: Record<string, number>,
  base: Record<string, number>
): Record<(typeof INVENTORY_BRANCH_IDS)[number], number> {
  const result = emptyBranchStock();
  for (const branch of INVENTORY_BRANCH_IDS) {
    const delta = (incoming[branch] || 0) - (base[branch] || 0);
    result[branch] = Math.max(0, (server[branch] || 0) + delta);
  }
  return result;
}

function accessoryStocksMatch(a: Product, b: Product): boolean {
  return accessoryStockDistance(visibleAccessoryStock(a), visibleAccessoryStock(b)) === 0;
}

function equipmentImeiSignature(product: Product): string {
  const map = canonicalBranchImeiMap(product);
  const parts = INVENTORY_BRANCH_IDS.map((branch) => {
    const imeis = (map[branch] || [])
      .map((im) => canonicalImei(im) || normalizeImei(im))
      .filter(Boolean)
      .sort();
    return `${branch}:${imeis.join(',')}`;
  });
  const orphans = unmappedImeis(product)
    .map((im) => canonicalImei(im) || normalizeImei(im))
    .filter(Boolean)
    .sort();
  return `${parts.join('|')}|*:${orphans.join(',')}`;
}

function equipmentStocksMatch(a: Product, b: Product): boolean {
  return equipmentImeiSignature(a) === equipmentImeiSignature(b);
}

function inventoryWriteMatchesServer(server: Product, incoming: Product): boolean {
  if (isEquipmentProduct(server) || isEquipmentProduct(incoming)) {
    return equipmentStocksMatch(server, incoming);
  }
  return accessoryStocksMatch(server, incoming);
}

/**
 * Si la nube ya trae el ajuste/ingreso/venta, volver a restar el delta
 * deja el anaquel en 0; volver a sumarlo lo duplica.
 * Un conteo ya guardado (server == incoming) no se vuelve a aplicar.
 * Un envío viejo, cuando ya hubo otro cambio después, tampoco debe
 * reescribir el anaquel: si el delta parte de un base que ya no es la
 * nube y al aplicarlo nos alejamos del incoming, se ignora.
 */
export function alreadyAbsorbedAccessoryWrite(
  server: Product,
  incoming: Product,
  base?: InventorySnapshot | null
): boolean {
  const serverVis = visibleAccessoryStock(server);
  const incomingVis = visibleAccessoryStock(incoming);
  if (accessoryStockDistance(serverVis, incomingVis) === 0) return true;
  if (!base) return false;
  const baseVis = visibleAccessoryStock(asProductForStock(incoming, base));
  if (accessoryStockDistance(serverVis, baseVis) === 0) return false;
  const trial = accessoryDeltaStock(serverVis, incomingVis, baseVis);
  return accessoryStockDistance(trial, incomingVis) > accessoryStockDistance(serverVis, incomingVis);
}

/** El IMEI ya está como lo dejó este guardado (o un cambio posterior lo movió). */
export function alreadyAbsorbedEquipmentWrite(
  server: Product,
  incoming: Product,
  base?: InventorySnapshot | null
): boolean {
  if (equipmentStocksMatch(server, incoming)) return true;
  if (!base) return false;
  const baseProd = asProductForStock(incoming, base);
  if (equipmentStocksMatch(server, baseProd)) return false;
  const serverLoc = locationsFromMap(canonicalBranchImeiMap(server));
  const incomingLoc = locationsFromMap(canonicalBranchImeiMap(incoming));
  const baseLoc = locationsFromMap(canonicalBranchImeiMap(baseProd));
  const incomingAll = foldImeis(
    collectProductImeis(incoming).map((im) => canonicalImei(im) || normalizeImei(im)).filter(Boolean)
  );
  for (const imei of incomingAll) {
    const onBase = locationOf(baseLoc, imei);
    const onIncoming = locationOf(incomingLoc, imei);
    const onServer = locationOf(serverLoc, imei);
    if (onBase && onIncoming && onBase !== onIncoming) {
      // Traspaso pendiente: solo falta si la nube sigue en el origen.
      if (onServer === onBase) return false;
      continue;
    }
    if (!onBase && onIncoming) {
      // Alta pendiente: falta si la nube aún no lo tiene.
      if (!onServer) return false;
      continue;
    }
    if (onBase && !onIncoming) {
      // Baja pendiente: falta si la nube todavía lo tiene.
      if (onServer) return false;
    }
  }
  const baseAll = foldImeis(
    collectProductImeis(baseProd).map((im) => canonicalImei(im) || normalizeImei(im)).filter(Boolean)
  );
  for (const imei of baseAll) {
    if (listHasImei(incomingAll, imei)) continue;
    if (locationOf(serverLoc, imei)) return false;
  }
  return true;
}

export function pruneAbsorbedInventoryWrites(
  cloud: Product[],
  writes: PendingInventoryWrite[]
): PendingInventoryWrite[] {
  if (!writes.length) return writes;
  const byId = new Map(cloud.map((p) => [p.id, p]));
  const lastLandedIndex = new Map<string, number>();
  writes.forEach((write, index) => {
    const incoming = write.incoming;
    if (!incoming?.id) return;
    const server = byId.get(incoming.id);
    if (server && inventoryWriteMatchesServer(server, incoming)) {
      lastLandedIndex.set(incoming.id, index);
    }
  });
  return writes.filter((write, index) => {
    const incoming = write.incoming;
    if (!incoming?.id) return true;
    const landedAt = lastLandedIndex.get(incoming.id);
    return landedAt === undefined || index > landedAt;
  });
}

function applyAccessoryWrite(server: Product, incoming: Product, base?: InventorySnapshot | null): Product {
  const catalog = { ...server, ...incoming };
  const serverVis = visibleAccessoryStock(server);
  const incomingVis = visibleAccessoryStock(incoming);
  const result = emptyBranchStock();

  if (alreadyAbsorbedAccessoryWrite(server, incoming, base)) {
    return sanitizeAccessoryProduct({
      ...catalog,
      branchStock: serverVis,
      stock: INVENTORY_BRANCH_IDS.reduce((n, id) => n + (serverVis[id] || 0), 0)
    });
  }

  if (base) {
    const baseVis = visibleAccessoryStock(asProductForStock(incoming, base));
    const next = accessoryDeltaStock(serverVis, incomingVis, baseVis);
    return sanitizeAccessoryProduct({
      ...catalog,
      branchStock: next,
      stock: INVENTORY_BRANCH_IDS.reduce((n, id) => n + (next[id] || 0), 0)
    });
  }

  // Sin foto previa no se baja stock: un guardado viejo con 10 piezas
  // no puede dejar Navojoa en 10 si la nube tiene 155.
  for (const branch of INVENTORY_BRANCH_IDS) {
    result[branch] = Math.max(incomingVis[branch] || 0, serverVis[branch] || 0);
  }

  return sanitizeAccessoryProduct({
    ...catalog,
    branchStock: result,
    stock: INVENTORY_BRANCH_IDS.reduce((n, id) => n + (result[id] || 0), 0)
  });
}

function locationsFromMap(map: Record<string, string[]>): Map<string, (typeof INVENTORY_BRANCH_IDS)[number]> {
  const loc = new Map<string, (typeof INVENTORY_BRANCH_IDS)[number]>();
  for (const branch of INVENTORY_BRANCH_IDS) {
    for (const imei of map[branch] || []) {
      if (!storedImeiInList([...loc.keys()], imei)) loc.set(imei, branch);
    }
  }
  return loc;
}

function locationOf(
  loc: Map<string, (typeof INVENTORY_BRANCH_IDS)[number]> | null | undefined,
  imei: string
): (typeof INVENTORY_BRANCH_IDS)[number] | undefined {
  if (!loc) return undefined;
  const exact = loc.get(imei);
  if (exact) return exact;
  for (const [stored, branch] of loc) {
    if (imeisEqual(stored, imei)) return branch;
  }
  return undefined;
}

function setHasImei(set: Set<string>, imei: string): boolean {
  if (set.has(imei)) return true;
  for (const value of set) {
    if (imeisEqual(value, imei)) return true;
  }
  return false;
}

function foldImeis(imeis: Iterable<string>): string[] {
  const out: string[] = [];
  for (const raw of imeis) {
    const n = canonicalImei(raw) || normalizeImei(raw);
    if (!n) continue;
    const existing = storedImeiInList(out, n);
    if (!existing) {
      out.push(n);
      continue;
    }
    if (imeiDigits(existing).length === 15) continue;
    const digits = canonicalImei(existing);
    if (existing !== digits && n === digits) {
      out[out.indexOf(existing)] = n;
    }
  }
  return out;
}

function applyEquipmentWrite(server: Product, incoming: Product, base?: InventorySnapshot | null): Product {
  const catalog = { ...server, ...incoming };
  const keep = sanitizeEquipmentProduct(server);
  const serverMap = canonicalBranchImeiMap(keep);
  const incomingMap = canonicalBranchImeiMap(incoming);
  const incomingAll = new Set(collectProductImeis(incoming).map((im) => canonicalImei(im) || normalizeImei(im)).filter(Boolean));
  const serverAll = new Set(collectProductImeis(keep).map((im) => canonicalImei(im) || normalizeImei(im)).filter(Boolean));
  const serverLoc = locationsFromMap(serverMap);
  const incomingLoc = locationsFromMap(incomingMap);

  let baseLoc: Map<string, (typeof INVENTORY_BRANCH_IDS)[number]> | null = null;
  let baseAll = new Set<string>();
  if (base) {
    const baseProd = asProductForStock(incoming, base);
    baseLoc = locationsFromMap(canonicalBranchImeiMap(baseProd));
    baseAll = new Set(
      collectProductImeis(baseProd)
        .map((im) => canonicalImei(im) || normalizeImei(im))
        .filter(Boolean)
    );
  }

  const result = emptyBranchImeiMap();
  const placed: string[] = [];
  const place = (imei: string, branch: (typeof INVENTORY_BRANCH_IDS)[number]) => {
    const form = storedImeiInList([...serverLoc.keys()], imei) || canonicalImei(imei) || imei;
    if (!form || listHasImei(placed, form)) return;
    placed.push(form);
    result[branch].push(form);
  };

  const incomingFold = foldImeis(incomingAll);
  const serverFold = foldImeis(serverAll);
  const baseFold = foldImeis(baseAll);
  const added = incomingFold.filter((imei) => !setHasImei(baseAll, imei));
  const gone = baseFold.filter((imei) => !setHasImei(incomingAll, imei));
  const goneSet = new Set(gone);
  const isIngreso = added.length > 0;
  const dropped = (imei: string) => Boolean(baseLoc && !isIngreso && setHasImei(goneSet, imei));

  if (!baseLoc) {
    for (const imei of serverFold) {
      const onServer = locationOf(serverLoc, imei);
      if (onServer) place(imei, onServer);
    }
    for (const imei of incomingFold) {
      if (listHasImei(placed, imei)) continue;
      const onIncoming = locationOf(incomingLoc, imei);
      if (onIncoming) place(imei, onIncoming);
    }
  } else {
    for (const imei of serverFold) {
      if (dropped(imei)) continue;
      const onServer = locationOf(serverLoc, imei);
      const onIncoming = locationOf(incomingLoc, imei);
      const onBase = locationOf(baseLoc, imei);
      if (onBase && onIncoming && onBase !== onIncoming) {
        // Traspaso de este cliente: solo si la nube sigue en el origen.
        // Si ya está en destino o lo movió un cambio posterior, no se regresa.
        if (onServer === onBase) place(imei, onIncoming);
        else if (onServer) place(imei, onServer);
        continue;
      }
      if (onServer) place(imei, onServer);
    }
    for (const imei of added) {
      const onIncoming = locationOf(incomingLoc, imei);
      if (onIncoming) place(imei, onIncoming);
    }
    // Paquete siguiente mientras el ingreso anterior aún no llega a la nube:
    // no tratar esos IMEI como vendidos por otra caja.
    if (isIngreso) {
      for (const imei of incomingFold) {
        if (listHasImei(placed, imei)) continue;
        if (!setHasImei(baseAll, imei)) continue;
        const onIncoming = locationOf(incomingLoc, imei);
        if (onIncoming) place(imei, onIncoming);
      }
    }
  }

  const serverOrphans = unmappedImeis(keep).filter((im) => !listHasImei(placed, im) && !dropped(im));
  const incomingOrphans = unmappedImeis(incoming).filter((im) => !listHasImei(placed, im) && !dropped(im));
  const newOrphans = incomingOrphans.filter((im) => !setHasImei(serverAll, im));

  let destForNew = inferEquipmentDest(incoming);
  if (!destForNew && baseLoc) {
    const addedBranches = INVENTORY_BRANCH_IDS.filter((id) =>
      (incomingMap[id] || []).some((im) => !locationOf(baseLoc, im))
    );
    if (addedBranches.length === 1) destForNew = addedBranches[0];
  }
  if (!destForNew) {
    const addedVsServer = INVENTORY_BRANCH_IDS.filter((id) =>
      (incomingMap[id] || []).some((im) => !locationOf(serverLoc, im))
    );
    if (addedVsServer.length === 1) destForNew = addedVsServer[0];
  }
  if (destForNew) {
    for (const im of newOrphans) place(im, destForNew);
  }

  // Huérfanos viejos de la nube se conservan. Un IMEI recién ingresado que
  // todavía no tiene sucursal en el mapa no se tira: queda listado para asignarlo.
  const extras = [
    ...serverOrphans.filter((im) => !listHasImei(placed, im)),
    ...incomingOrphans.filter(
      (im) => !listHasImei(placed, im) && (setHasImei(serverAll, im) || setHasImei(new Set(added), im))
    )
  ];

  return sanitizeEquipmentProduct({
    ...catalog,
    branchImeiMap: result,
    imeiList: [...result['b-matriz'], ...result['b-navojoa'], ...result['b-huatabampo'], ...extras],
    imeis: [...result['b-matriz'], ...result['b-navojoa'], ...result['b-huatabampo'], ...extras],
    imei: result['b-matriz'][0] || result['b-navojoa'][0] || result['b-huatabampo'][0] || extras[0] || ''
  });
}

/** Combina un guardado local con lo que ya está en la nube para no borrar stock de otra sucursal. */
export function applyInventoryWrite(
  server: Product | null | undefined,
  incoming: Product,
  base?: InventorySnapshot | null
): Product {
  if (!server) {
    return isEquipmentProduct(incoming) ? sealEquipmentWrite(incoming) : sanitizeAccessoryProduct(incoming);
  }
  if (isEquipmentProduct(incoming) || isEquipmentProduct(server)) {
    if (alreadyAbsorbedEquipmentWrite(server, incoming, base)) {
      const keep = sanitizeEquipmentProduct(server);
      return sanitizeEquipmentProduct({
        ...server,
        ...incoming,
        branchImeiMap: keep.branchImeiMap,
        imeiList: keep.imeiList,
        imeis: keep.imeis,
        imei: keep.imei,
        stock: keep.stock
      });
    }
    return applyEquipmentWrite(server, incoming, base);
  }
  return applyAccessoryWrite(server, incoming, base);
}

export type PendingInventoryWrite = {
  incoming: Product;
  base?: InventorySnapshot | null;
};

function foldPendingWrites(server: Product | undefined, writes: PendingInventoryWrite[]): Product {
  const first = writes[0]?.incoming;
  if (!first) return server as Product;
  if (!server) {
    let state = applyInventoryWrite(null, first, writes[0].base);
    for (const write of writes.slice(1)) {
      state = applyInventoryWrite(state, write.incoming, write.base);
    }
    return state;
  }
  let start = 0;
  writes.forEach((write, index) => {
    if (inventoryWriteMatchesServer(server, write.incoming)) start = index + 1;
  });
  let state = server;
  for (const write of writes.slice(start)) {
    state = applyInventoryWrite(state, write.incoming, write.base);
  }
  return state;
}

/** Aplica las bajas/altas que este equipo todavía no confirma en la nube. */
export function applyPendingInventoryWrites(
  catalog: Product[],
  writes: PendingInventoryWrite[]
): Product[] {
  if (!writes.length) return catalog;
  const byId = new Map(catalog.map((p) => [p.id, p]));
  const order = catalog.map((p) => p.id);
  const grouped = new Map<string, PendingInventoryWrite[]>();
  for (const write of writes) {
    const incoming = write.incoming;
    if (!incoming?.id) continue;
    const list = grouped.get(incoming.id) || [];
    list.push(write);
    grouped.set(incoming.id, list);
  }
  for (const [id, productWrites] of grouped) {
    const merged = foldPendingWrites(byId.get(id), productWrites);
    if (!byId.has(id)) order.push(id);
    byId.set(id, merged);
  }
  return order.map((id) => byId.get(id)).filter((p): p is Product => Boolean(p));
}

/** Cola de IndexedDB + el alta que este equipo acaba de capturar y aún no confirma. */
export function mergePendingInventoryWrites(
  fromOutbox: PendingInventoryWrite[],
  local: PendingInventoryWrite[]
): PendingInventoryWrite[] {
  // Se conservan ambas: un traspaso viejo solo en la cola no debe perderse
  // porque este equipo ya encoló una venta del mismo modelo.
  return [...fromOutbox, ...local];
}

export function pendingProductWritesFromOutboxPayload(payload: unknown): PendingInventoryWrite[] {
  const writes = (
    payload as {
      writes?: Array<{
        collection?: string;
        id?: string;
        data?: Record<string, unknown>;
        inventoryBase?: InventorySnapshot;
      }>;
    }
  )?.writes;
  if (!Array.isArray(writes)) return [];
  const out: PendingInventoryWrite[] = [];
  for (const write of writes) {
    if (write.collection !== 'products' || !write.id) continue;
    out.push({
      incoming: { id: write.id, ...(write.data || {}) } as Product,
      base: write.inventoryBase || null
    });
  }
  return out;
}

/**
 * Ingresos que ya están en kardex y todavía no en el anaquel.
 * Un reintento no debe inventar otro celular; sí debe terminar de listar el que ya se capturó.
 */
/** El producto que se escribe a la nube debe incluir todos los IMEI del ingreso. */
export function sealProductWithIngresoMovements(
  product: Product,
  movements: Array<{ imeis?: string[]; targetBranchId?: string }>
): Product {
  if (!isEquipmentProduct(product) || !movements.length) return product;
  let next = product;
  for (const movement of movements) {
    const imeis = (movement.imeis || []).filter(Boolean);
    if (!imeis.length) continue;
    const dest = toInventoryBranchId(
      movement.targetBranchId || inferEquipmentDest(next) || 'b-matriz'
    );
    const missing = imeis.filter((im) => !listHasImei(collectProductImeis(next), im));
    if (missing.length) next = addImeisToProduct(next, dest, missing);
  }
  return next;
}

export function pendingWritesFromUnlistedIngresos(params: {
  cloud: Product[];
  movements?: InventoryMovement[];
  tickets?: SaleTicket[];
}): PendingInventoryWrite[] {
  const sold = collectSoldImeis(params.tickets || []);
  for (const imei of collectSoldImeisFromMovements(params.movements || [])) {
    if (![...sold].some((existing) => imeisEqual(existing, imei))) sold.add(imei);
  }
  const listed = (params.cloud || []).flatMap((p) => collectProductImeis(p));
  const grouped = new Map<string, { product: Product; byBranch: Map<string, string[]> }>();

  for (const movement of params.movements || []) {
    if (movement.type !== 'ingreso' && movement.type !== 'creacion') continue;
    const product = (params.cloud || []).find((p) => p.id === movement.productId);
    if (!product || !isEquipmentProduct(product)) continue;
    const dest = toInventoryBranchId(movement.targetBranchId || inferEquipmentDest(product) || 'b-matriz');
    for (const raw of movement.imeis || []) {
      const imei = canonicalImei(raw) || normalizeImei(raw);
      if (!imei) continue;
      if ([...sold].some((soldImei) => imeisEqual(soldImei, imei))) continue;
      if (listHasImei(listed, imei)) continue;
      const row = grouped.get(product.id) || { product, byBranch: new Map() };
      const atBranch = row.byBranch.get(dest) || [];
      if (!listHasImei(atBranch, imei)) atBranch.push(imei);
      row.byBranch.set(dest, atBranch);
      grouped.set(product.id, row);
    }
  }

  const writes: PendingInventoryWrite[] = [];
  for (const row of grouped.values()) {
    let incoming = row.product;
    for (const [branchId, imeis] of row.byBranch) {
      incoming = addImeisToProduct(incoming, branchId, imeis);
    }
    if (collectProductImeis(incoming).length === collectProductImeis(row.product).length) continue;
    writes.push({ incoming, base: snapshotInventory(row.product) });
  }
  return writes;
}

/**
 * Catálogo que ve el mostrador: nube + cola pendiente + IMEI ya vendidos en tickets.
 * Evita que un snapshot viejo vuelva a poner en venta lo que esta caja ya cobró.
 */
export function applyLiveCatalog(params: {
  cloud: Product[];
  pendingWrites?: PendingInventoryWrite[];
  tickets?: SaleTicket[];
  extraSoldImeis?: Iterable<string>;
  movements?: InventoryMovement[];
}): Product[] {
  const fromKardex = pendingWritesFromUnlistedIngresos({
    cloud: params.cloud,
    movements: params.movements,
    tickets: params.tickets
  });
  const pending = pruneAbsorbedInventoryWrites(params.cloud, params.pendingWrites || []);
  const overlaid = applyPendingInventoryWrites(params.cloud, [...fromKardex, ...pending]);
  const sold = collectSoldImeis(params.tickets || []);
  for (const imei of collectSoldImeisFromMovements(params.movements || [])) {
    if (![...sold].some((existing) => imeisEqual(existing, imei))) sold.add(imei);
  }
  for (const raw of params.extraSoldImeis || []) {
    const imei = canonicalImei(raw) || normalizeImei(raw);
    if (imei) sold.add(imei);
  }
  return applyCatalogIntegrity(overlaid, sold).next;
}

