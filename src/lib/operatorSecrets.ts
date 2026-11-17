import type { Operator } from '../types';

export function stripOperatorSecrets(op: Operator): Operator {
  const { password: _omit, ...rest } = op;
  return rest;
}
