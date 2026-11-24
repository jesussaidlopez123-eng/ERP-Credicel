import type { ModuleId, Operator } from '../types';
import { canOpenModule, normalizeRole, resolvedModuleIds, sanitizeModuleIds } from './roles';

/** Módulos mínimos para un cajero con inventario delegado. */
export const DELEGATED_CASHIER_INVENTORY_MODULES: ModuleId[] = ['pos', 'inventory'];

export function canUseInventoryModule(operator?: Operator | null): boolean {
  return canOpenModule(operator || undefined, 'inventory');
}

/** Ver anaquel, historial, traspasos y ajustes. */
export function canTransferOrAdjustInventory(operator?: Operator | null): boolean {
  return canUseInventoryModule(operator);
}

/**
 * Alta de productos, paquetes y cambio de precios:
 * queda para admin/encargado. El cajero delegado confirma y mueve, no redefine el catálogo.
 */
export function canManageInventoryCatalog(operator?: Operator | null): boolean {
  if (!canUseInventoryModule(operator)) return false;
  return normalizeRole(operator?.role) !== 'cashier';
}

/** Une los módulos actuales con los de la delegación, sin quitar otros permisos. */
export function withInventoryDelegationModules(
  operator: Operator,
  extra: ModuleId[] = DELEGATED_CASHIER_INVENTORY_MODULES
): Operator {
  const current = resolvedModuleIds(operator);
  const next = sanitizeModuleIds([...current, ...extra], operator.role);
  const same =
    next.length === current.length && next.every((id, index) => id === current[index]);
  if (same) return operator;
  return { ...operator, moduleIds: next };
}
