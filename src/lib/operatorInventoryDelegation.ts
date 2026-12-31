import type { Operator } from '../types';
import { canManageInventoryCatalog, canUseInventoryModule, withInventoryDelegationModules } from './inventoryAccess';

export type InventoryDelegationRule = {
  /** Nombre de acceso (login), sin mayúsculas. */
  usernames?: string[];
  /** Fragmentos del nombre completo (sin acentos). */
  nameIncludes?: string[];
};

/**
 * Quién recibe Inventario delegado (ver, agregar piezas, traspasar y ajustar)
 * aunque su rol sea cajero y el menú por defecto solo tenga POS.
 */
export const INVENTORY_DELEGATION_RULES: InventoryDelegationRule[] = [
  {
    usernames: ['geraldin', 'geraldinflores', 'geraldin.flores'],
    nameIncludes: ['geraldin flores', 'geraldin']
  }
];

function fold(value: string): string {
  return String(value || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function matchesInventoryDelegation(
  operator: Operator,
  rules: InventoryDelegationRule[] = INVENTORY_DELEGATION_RULES
): boolean {
  const user = fold(operator.username).replace(/\s+/g, '');
  const name = fold(operator.name);
  for (const rule of rules) {
    if ((rule.usernames || []).some((u) => fold(u).replace(/\s+/g, '') === user)) return true;
    if ((rule.nameIncludes || []).some((fragment) => name.includes(fold(fragment)))) return true;
  }
  return false;
}

/**
 * Sumar piezas a un producto que ya existe. El cajero delegado puede recibir mercancía,
 * pero no crear productos ni cambiar precios.
 */
export function canReceiveInventory(operator?: Operator | null): boolean {
  if (!operator || !canUseInventoryModule(operator)) return false;
  return canManageInventoryCatalog(operator) || matchesInventoryDelegation(operator);
}

function buildGeraldinFlores(): Operator {
  return {
    id: 'op-geraldin-flores',
    name: 'Geraldín Flores',
    username: 'geraldin',
    role: 'cashier',
    branchIds: ['b-matriz', 'b-huatabampo'],
    moduleIds: ['pos', 'inventory'],
    isMainAdmin: false,
    createdAt: new Date().toISOString().slice(0, 10)
  };
}

/**
 * Aplica las delegaciones conocidas. Si Geraldín Flores no está en la lista,
 * la agrega como cajera con POS + Inventario. Devuelve quién cambió para
 * resubirlo a la nube.
 */
export function applyInventoryDelegations(operators: Operator[]): {
  operators: Operator[];
  changed: Operator[];
} {
  const changed: Operator[] = [];
  let next = [...(operators || [])];

  if (!next.some((op) => matchesInventoryDelegation(op))) {
    const created = buildGeraldinFlores();
    next.push(created);
    changed.push(created);
  }

  next = next.map((op) => {
    if (!op?.id || !matchesInventoryDelegation(op)) return op;
    const updated = withInventoryDelegationModules(op);
    if (updated !== op) {
      changed.push(updated);
      return updated;
    }
    return op;
  });

  return { operators: next, changed };
}
