import { Operator } from '../types';
import { stripOperatorSecrets } from '../lib/operatorSecrets';

export const INITIAL_OPERATORS: Operator[] = [
  {
    id: 'o1',
    name: 'Admin Principal',
    username: 'admin',
    branchIds: ['all'],
    role: 'admin',
    isMainAdmin: true,
    createdAt: '2026-01-01'
  },
  {
    id: 'o2',
    name: 'Juan Pérez',
    username: 'juan',
    branchIds: ['b-matriz'],
    role: 'manager',
    isMainAdmin: false,
    createdAt: '2026-01-15'
  },
  {
    id: 'o3',
    name: 'María García',
    username: 'maria',
    branchIds: ['b-huatabampo'],
    role: 'cashier',
    isMainAdmin: false,
    createdAt: '2026-02-01'
  },
  {
    id: 'o4',
    name: 'Carlos López',
    username: 'carlos',
    branchIds: ['b-matriz'],
    role: 'cashier',
    isMainAdmin: false,
    createdAt: '2026-02-10'
  }
];

const STORAGE_KEY = 'erp_system_operators_v1';

function storedIsDemoSeed(rows: Operator[]): boolean {
  if (rows.length !== INITIAL_OPERATORS.length) return false;
  const byId = new Map(INITIAL_OPERATORS.map((op) => [op.id, op.username.toLowerCase()]));
  return rows.every((row) => byId.get(row.id) === String(row.username || '').trim().toLowerCase());
}

export function getStoredOperators(): Operator[] {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) {
      const parsed = JSON.parse(saved);
      if (Array.isArray(parsed) && parsed.length > 0) {
        const rows = parsed.map((row: Operator) => stripOperatorSecrets(row));
        if (storedIsDemoSeed(rows)) return [];
        return rows.filter((row) => {
          const seed = INITIAL_OPERATORS.find((op) => op.id === row.id);
          return !seed || seed.username.toLowerCase() !== String(row.username || '').trim().toLowerCase();
        });
      }
    }
  } catch (e) {
    console.error('Error loading operators from localStorage', e);
  }
  return [];
}

export function saveStoredOperators(operators: Operator[]) {
  try {
    const safe = (operators || []).map((row) => stripOperatorSecrets(row));
    localStorage.setItem(STORAGE_KEY, JSON.stringify(safe));
  } catch (e) {
    console.error('Error saving operators to localStorage', e);
  }
}
