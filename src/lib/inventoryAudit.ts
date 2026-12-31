import type { AppNotification, InventoryMovement, Operator } from '../types';
import { getDeviceId, getDeviceLabel } from './deviceId';
import { normalizeRole } from './roles';
import { trustedIso } from './clockGuard';

export type InventoryAuthStamp = {
  authorizedByName: string;
  authorizedByUsername: string;
  authorizedById: string;
  authorizedAt: string;
  authorizationKind: 'password';
  deviceId: string;
  deviceLabel: string;
};

export function buildInventoryAuthStamp(operator: Operator | null | undefined): InventoryAuthStamp | null {
  if (!operator?.id) return null;
  return {
    authorizedByName: operator.name || operator.username || 'Operador',
    authorizedByUsername: String(operator.username || '').trim(),
    authorizedById: operator.id,
    authorizedAt: trustedIso(),
    authorizationKind: 'password',
    deviceId: getDeviceId(),
    deviceLabel: getDeviceLabel()
  };
}

export function stampInventoryMovementAuth(
  movement: Omit<InventoryMovement, 'id' | 'timestamp'> | InventoryMovement,
  stamp: InventoryAuthStamp | null | undefined
): Omit<InventoryMovement, 'id' | 'timestamp'> | InventoryMovement {
  if (!stamp) return movement;
  const details = String(movement.details || '').trim();
  const auditLine = `Autorizado por ${stamp.authorizedByName} (@${stamp.authorizedByUsername}) en ${stamp.deviceLabel}`;
  return {
    ...movement,
    operatorName: movement.operatorName || stamp.authorizedByName,
    operatorId: movement.operatorId || stamp.authorizedById,
    authorizedByName: stamp.authorizedByName,
    authorizedByUsername: stamp.authorizedByUsername,
    authorizedById: stamp.authorizedById,
    authorizedAt: stamp.authorizedAt,
    authorizationKind: stamp.authorizationKind,
    deviceId: stamp.deviceId,
    deviceLabel: stamp.deviceLabel,
    details: details.includes(auditLine) ? details : details ? `${details} · ${auditLine}` : auditLine
  };
}

/** Avisos a administración cuando un cajero agrega, mueve o ajusta inventario. */
export function shouldAlertAdminsForInventoryMovement(
  movement: Pick<InventoryMovement, 'type'>,
  operator?: Operator | null
): boolean {
  const role = normalizeRole(operator?.role);
  if (role === 'admin') return false;
  if (movement.type === 'ingreso') return role === 'cashier';
  return movement.type === 'traspaso' || movement.type === 'ajuste';
}

export function buildInventoryControlNotice(params: {
  movement: InventoryMovement;
  operator: Operator;
  branchId?: string;
}): AppNotification {
  const { movement, operator, branchId } = params;
  const kind = movement.type === 'traspaso' ? 'Traspaso' : movement.type === 'ingreso' ? 'Ingreso' : 'Ajuste';
  const where =
    movement.type === 'traspaso'
      ? `${movement.sourceBranchName || movement.sourceBranchId || '?'} → ${movement.targetBranchName || movement.targetBranchId || '?'}`
      : movement.targetBranchName || movement.targetBranchId || 'sucursal';
  const qty = Math.abs(Number(movement.quantity) || 0);
  return {
    id: `inv-ctrl-${movement.id}`,
    urgency: movement.type === 'ajuste' ? 'urgente' : 'normal',
    title: `${kind} de inventario · ${operator.name}`,
    message: `${movement.productName} · ${qty} pza(s) · ${where}. Quedó registrado en el historial con contraseña de ${operator.username}.`,
    createdAt: movement.timestamp || trustedIso(),
    read: false,
    authorName: operator.name,
    branchId: branchId || 'all',
    targetOperatorId: 'all',
    targetOperatorName: 'Administración',
    type: 'aviso'
  };
}
