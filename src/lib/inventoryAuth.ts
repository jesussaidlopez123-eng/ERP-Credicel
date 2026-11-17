import type { Operator } from '../types';
import { verifyOperatorPassword } from './operatorAuth';
import { normalizeRole } from './roles';

/** Contraseña de autorización: se verifica en Firebase Auth, sin leer claves locales. */
export async function authorizeWithOperatorPassword(
  typed: string,
  operator: Operator | null | undefined
): Promise<string | null> {
  const given = String(typed ?? '').trim();
  if (!given) return 'Por favor ingresa la contraseña para autorizar la operación.';
  const username = String(operator?.username || '').trim();
  if (!username) return 'Tu usuario no tiene nombre de acceso configurado.';
  const error = await verifyOperatorPassword(username, given);
  if (!error) return null;
  if (error === 'Usuario o contraseña incorrectos.') {
    return 'Contraseña incorrecta. No se aplicó ningún cambio.';
  }
  return error;
}

/** Solo un administrador puede autorizar (p. ej. borrar una venta). */
export async function authorizeWithAdminPassword(
  typed: string,
  operators: Operator[] | undefined,
  fallbackAdmin?: Operator | null
): Promise<string | null> {
  const given = String(typed ?? '').trim();
  if (!given) return 'Escribe la contraseña del administrador.';

  const list = [...(operators || [])];
  if (fallbackAdmin && !list.some((op) => op.id === fallbackAdmin.id)) {
    list.push(fallbackAdmin);
  }

  const admins = list.filter((op) => normalizeRole(op.role) === 'admin' && op.username);
  if (admins.length === 0) {
    return 'No hay un administrador con cuenta de acceso configurada.';
  }

  for (const admin of admins) {
    const error = await verifyOperatorPassword(admin.username, given);
    if (!error) return null;
  }
  return 'Contraseña de administrador incorrecta. No se eliminó el movimiento.';
}
