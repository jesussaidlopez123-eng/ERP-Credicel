import assert from 'node:assert/strict';
import { buildXlsxBytes } from './xlsxMinimal.ts';
import { parseSpreadsheetTable } from './xlsxRead.ts';
import { loyaltyCustomersFromSheet, nextCardSequenceAfterImport, parseLoyaltyDate, parseLoyaltyMoney } from './loyaltyImport.ts';

assert.equal(parseLoyaltyMoney('$1,250.50'), 1250.5);
assert.equal(parseLoyaltyDate('03/12/2026')?.startsWith('2026-12-03'), true);
assert.equal(parseLoyaltyDate('10 dic 2026, 6:00 p.m.')?.startsWith('2026-12-10'), true);

const bytes = buildXlsxBytes([
  {
    name: 'Registro',
    rows: [
      ['Código', 'Nombre', 'Número', 'Plataforma', 'Modelo', 'IMEI', 'TAG/CURP', 'Monto de abono', 'Semanas totales', 'Racha', 'Abonos totales', 'Usuario de alta', 'Fecha de alta', 'Último abono', 'Estado crédito', 'Nombres de regalos'],
      ['CRD-000123', 'María Elena Vargas', '6471234567', 'PAYJOY', 'A15', '351111111111111', 'TAG1', '$450.00', 52, 4, 8, 'HUATABAMPO', '01/11/2026', '10 dic 2026, 6:00 p.m.', 'Activo', 'Regalo 1'],
      ['CRD-000124', 'Luis Pérez', '6470000000', 'KREDIYA', 'A16', '', '', '$300.00', 40, 1, 1, 'HUATABAMPO 2', '02/11/2026', '', 'Activo', ''],
      ['CRD-000125', 'Otra sucursal', '6471111111', 'PAYJOY', 'A07', '', '', '$200.00', 30, 0, 0, 'MERCADO', '03/11/2026', '', 'Activo', ''],
      ['CRD-000125', 'Cliente de Matriz', '6472222222', 'PAYJOY', 'A07', '', '', '$200.00', 30, 0, 0, 'HUATABAMPO 2', '03/11/2026', '', 'Activo', ''],
      ['malo', 'Sin código', '', '', '', '', '', '', '', '', '', '', '', '', '', '']
    ]
  }
]);

const table = await parseSpreadsheetTable(bytes, 'registro-clientes.xlsx');
const parsed = loyaltyCustomersFromSheet([['Registro de clientes'], ...table]);
assert.equal(parsed.rows.length, 3);
assert.equal(parsed.rows[2]?.customer.barcodeId, 'CRD-000125');
assert.equal(parsed.rows[2]?.customer.branchId, 'b-matriz');
assert.equal(parsed.rows[0]?.customer.barcodeId, 'CRD-000123');
assert.equal(parsed.rows[0]?.customer.currentStreak, 4);
assert.equal(parsed.rows[0]?.customer.paidInstallments, 8);
assert.equal(parsed.rows[0]?.customer.installmentAmount, 450);
assert.equal(parsed.rows[0]?.customer.branchId, 'b-huatabampo');
assert.equal(parsed.rows[0]?.customer.branchName, 'Huatabampo');
assert.equal(parsed.rows[0]?.rewardNames[0], 'Regalo 1');
assert.equal(parsed.rows[1]?.customer.branchId, 'b-matriz');
assert.equal(parsed.rows[1]?.customer.createdByName, 'Matriz');
assert.equal(parsed.skipped.length, 2);
assert.equal(parsed.skipped.some((item) => item.includes('MERCADO')), true);
assert.equal(nextCardSequenceAfterImport(['CRD-000123', 'CRD-000200'], 1), 201);

console.log('loyaltyImport self-test ok');
