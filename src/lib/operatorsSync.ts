import type { Operator } from '../types';
import { INITIAL_OPERATORS } from '../data/initialOperators';
import { stripOperatorSecrets } from './operatorSecrets';

export { stripOperatorSecrets } from './operatorSecrets';

export function isOperatorRemoved(op: Operator | undefined | null): boolean {
  return Boolean(op && String(op.removedAt || '').trim());
}

export function visibleOperators(ops: Operator[]): Operator[] {
  return (ops || []).filter((op) => op && !isOperatorRemoved(op));
}

const DEMO_SEED_IDS = new Set(INITIAL_OPERATORS.map((op) => op.id));
const DEMO_SEED_USERS = new Set(INITIAL_OPERATORS.map((op) => op.username.toLowerCase()));

/** Admin, Juan, María y Carlos son de ejemplo. No deben salir en un equipo real. */
export function isDemoSeedOperator(op: Operator | undefined | null): boolean {
  if (!op) return false;
  const username = String(op.username || '').trim().toLowerCase();
  return DEMO_SEED_IDS.has(op.id) && DEMO_SEED_USERS.has(username);
}

export function rosterOperators(ops: Operator[]): Operator[] {
  return visibleOperators(ops).filter((op) => !isDemoSeedOperator(op));
}

export function isDemoSeedList(ops: Operator[]): boolean {
  if (!Array.isArray(ops) || ops.length !== INITIAL_OPERATORS.length) return false;
  const byId = new Map(INITIAL_OPERATORS.map((o) => [o.id, o]));
  for (const op of ops) {
    const seed = byId.get(op.id);
    if (!seed) return false;
    if (String(op.username || '').toLowerCase() !== seed.username.toLowerCase()) return false;
  }
  return true;
}

function usernameKey(op: Operator | undefined | null): string {
  return String(op?.username || '').trim().toLowerCase();
}

/** Nube gana en ficha. Las contraseñas no se mezclan ni se guardan. */
export function pickRicherOperator(cloud: Operator, local: Operator): Operator {
  const branchIds =
    Array.isArray(cloud.branchIds) && cloud.branchIds.length > 0
      ? cloud.branchIds
      : local.branchIds;
  const removedAt = cloud.removedAt || local.removedAt;
  return stripOperatorSecrets({
    ...local,
    ...cloud,
    name: cloud.name || local.name,
    username: cloud.username || local.username,
    branchIds,
    role: cloud.role || local.role,
    moduleIds: cloud.moduleIds && cloud.moduleIds.length > 0 ? cloud.moduleIds : local.moduleIds,
    isMainAdmin: cloud.isMainAdmin ?? local.isMainAdmin,
    createdAt: cloud.createdAt || local.createdAt,
    removedAt
  });
}

function samePersonInCloud(op: Operator, cloud: Operator[]): boolean {
  const user = usernameKey(op);
  return cloud.some((c) => c.id === op.id || (user && usernameKey(c) === user));
}

/**
 * Une la lista de la caja con la de Firestore.
 * Una nube incompleta o vacía no borra usuarios locales.
 * Los usuarios de demostración (admin/juan/maria/carlos) no se suben a producción.
 */
export function mergeOperatorLists(
  local: Operator[],
  cloud: Operator[],
  session?: Operator | null
): { merged: Operator[]; missingInCloud: Operator[] } {
  const localList = Array.isArray(local) ? local.filter((o) => o?.id).map(stripOperatorSecrets) : [];
  const cloudList = Array.isArray(cloud) ? cloud.filter((o) => o?.id).map(stripOperatorSecrets) : [];
  const seedLocal = isDemoSeedList(localList);
  const seedIds = new Set(INITIAL_OPERATORS.map((o) => o.id));

  const merged = new Map<string, Operator>();
  const cloudByUsername = new Map<string, Operator>();

  for (const row of cloudList) {
    merged.set(row.id, { ...row });
    const key = usernameKey(row);
    if (key) cloudByUsername.set(key, row);
  }

  const missingInCloud: Operator[] = [];

  const absorbLocal = (row: Operator, allowAdd: boolean) => {
    const existing = merged.get(row.id);
    if (existing) {
      merged.set(row.id, pickRicherOperator(existing, row));
      return;
    }
    const byUser = usernameKey(row) ? cloudByUsername.get(usernameKey(row)) : undefined;
    if (byUser) {
      const current = merged.get(byUser.id) || byUser;
      merged.set(byUser.id, pickRicherOperator(current, { ...row, id: byUser.id }));
      return;
    }
    if (!allowAdd) return;
    merged.set(row.id, stripOperatorSecrets(row));
    if (!isOperatorRemoved(row) && !samePersonInCloud(row, cloudList)) {
      missingInCloud.push(stripOperatorSecrets(row));
    }
  };

  for (const row of localList) {
    const isUneditedSeed = seedLocal && seedIds.has(row.id);
    absorbLocal(row, !isUneditedSeed);
  }

  if (session?.id && !isOperatorRemoved(session)) {
    absorbLocal(stripOperatorSecrets(session), true);
  }

  return { merged: Array.from(merged.values()), missingInCloud };
}

export function operatorsNeedPersist(previous: Operator[], next: Operator[]): boolean {
  if (previous.length !== next.length) return true;
  const prevMap = new Map(previous.map((o) => [o.id, o]));
  for (const row of next) {
    const prev = prevMap.get(row.id);
    if (!prev) return true;
    if (prev.username !== row.username || prev.name !== row.name) return true;
    if (prev.role !== row.role) return true;
    if (String(prev.removedAt || '') !== String(row.removedAt || '')) return true;
    const prevModules = (prev.moduleIds || []).join(',');
    const nextModules = (row.moduleIds || []).join(',');
    if (prevModules !== nextModules) return true;
    const prevBranches = (prev.branchIds || []).join(',');
    const nextBranches = (row.branchIds || []).join(',');
    if (prevBranches !== nextBranches) return true;
  }
  return false;
}
