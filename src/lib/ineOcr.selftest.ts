import assert from 'node:assert/strict';
import { normalizeCurp, parseIneText } from './ineOcr.ts';

const sample = `
INSTITUTO NACIONAL ELECTORAL
NOMBRE
LOPEZ
GARCIA
MARIA TERESA
DOMICILIO
C JUAREZ 120
COL CENTRO
85200 HUATABAMPO, SON.
CLAVE DE ELECTOR LPGRMR80010126H100
CURP LOGM800101MSLPRR09
`;

const read = parseIneText(sample);
assert.equal(read.fullName, 'Lopez Garcia Maria Teresa');
assert.equal(read.address, 'C JUAREZ 120, COL CENTRO, 85200 HUATABAMPO, SON.');
assert.equal(read.curp, 'LOGM800101MSLPRR09');
assert.equal(parseIneText('foto borrosa').fullName, '');
assert.equal(normalizeCurp('LOGM8OO1O1MSLPRR09'), 'LOGM800101MSLPRR09');
