import { useEffect, useMemo, useState } from 'react';
import type { Operator } from '../types';
import { todayCashDateKey } from '../lib/dateUtils';
import { loyaltyCustomersFromSheet } from '../lib/loyaltyImport';
import {
  filterLoyaltyRegistro,
  loyaltyAltaUser,
  loyaltyDelay,
  loyaltyPlace,
  loyaltyRegistroSheet,
  loyaltyStatusLabel,
  rewardsByCustomer,
  type RegistroFilters
} from '../lib/loyaltyRegistro';
import type { LoyaltyCustomer, LoyaltyPayment, LoyaltyReward, LoyaltySettings } from '../lib/loyaltyRules';
import { deleteLoyaltyCustomer, fetchLoyaltyCustomers, fetchLoyaltyPayments, importLoyaltyCustomers } from '../lib/loyaltyStore';
import { verifyOperatorPassword } from '../lib/operatorAuth';
import { fetchCustomerMessages, hasConsent, STATUS_LABELS, type LoyaltyMessage } from '../lib/whatsappStore';
import { downloadXlsx } from '../lib/xlsxMinimal';
import { parseSpreadsheetTable } from '../lib/xlsxRead';
import { CustomerCardDialog, LoyaltyDialog, loyaltyDay, loyaltyTime, pesos, PhotoViewer, StreakPips } from './LoyaltyUi';

const EMPTY: RegistroFilters = { query: '', place: '', platform: '', weeks: '', createdBy: '', createdBy2: '' };

export default function LoyaltyRegistroPanel({
  customers,
  rewards,
  settings,
  operator,
  loadError,
  onCustomers
}: {
  customers: LoyaltyCustomer[];
  rewards: LoyaltyReward[];
  settings: LoyaltySettings;
  operator: Operator;
  loadError: string;
  onCustomers: (rows: LoyaltyCustomer[]) => void;
}) {
  const [filters, setFilters] = useState<RegistroFilters>(EMPTY);
  const [importMessage, setImportMessage] = useState('');
  const [importing, setImporting] = useState(false);
  const [photo, setPhoto] = useState<{ src: string; title: string } | null>(null);
  const [detailId, setDetailId] = useState('');
  const [card, setCard] = useState<LoyaltyCustomer | null>(null);
  const [removing, setRemoving] = useState<LoyaltyCustomer | null>(null);

  const set = (patch: Partial<RegistroFilters>) => setFilters((current) => ({ ...current, ...patch }));
  const rows = useMemo(() => filterLoyaltyRegistro(customers, filters), [customers, filters]);
  const byCustomer = useMemo(() => rewardsByCustomer(rewards), [rewards]);
  const users = useMemo(() => [...new Set(customers.map(loyaltyAltaUser))].sort((a, b) => a.localeCompare(b)), [customers]);
  const weeks = useMemo(
    () => [...new Set(customers.map((row) => row.totalWeeks).filter((value) => value > 0))].sort((a, b) => a - b),
    [customers]
  );
  const detail = customers.find((row) => row.id === detailId) || null;
  const filtered = Object.values(filters).some(Boolean);

  const exportRows = () => {
    downloadXlsx(`registro-fidelidad-${todayCashDateKey()}.xlsx`, [{ name: 'Registro', rows: loyaltyRegistroSheet(rows, rewards, settings) }]);
  };

  const importFile = (file: File) => {
    setImporting(true);
    setImportMessage('');
    void file
      .arrayBuffer()
      .then((buffer) => parseSpreadsheetTable(new Uint8Array(buffer), file.name))
      .then((table) => {
        const parsed = loyaltyCustomersFromSheet(table);
        if (parsed.rows.length === 0) throw new Error(parsed.skipped[0] || 'No encontré clientes en ese Excel.');
        return importLoyaltyCustomers(parsed.rows, customers).then(async (result) => {
          const loaded = await fetchLoyaltyCustomers();
          onCustomers(loaded);
          const skipped = result.skipped + parsed.skipped.length;
          const parts = [`Se trajeron ${result.imported} clientes de Matriz y Huatabampo. En el registro hay ${loaded.length}.`];
          if (result.reassigned > 0) parts.push(`${result.reassigned} ya estaban y quedaron en su sucursal.`);
          if (result.removed > 0) parts.push(`Se quitaron ${result.removed} de otras sucursales.`);
          if (skipped > 0) parts.push(`${skipped} filas se omitieron: otras sucursales, repetidas o sin código.`);
          if (loaded.length === 0) parts.push('La nube no devolvió clientes. Revisa el aviso de arriba.');
          setImportMessage(parts.join(' '));
        });
      })
      .catch((err) => {
        const message = err instanceof Error ? err.message : 'No se pudo leer el Excel.';
        setImportMessage(
          /permission|insufficient/i.test(message)
            ? 'La nube rechazó el registro de fidelidad. Falta actualizar las reglas de loyaltyCustomers.'
            : message
        );
      })
      .finally(() => setImporting(false));
  };

  return (
    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
      <div className="flex flex-col gap-2 p-3 sm:flex-row">
        <input
          value={filters.query}
          onChange={(event) => set({ query: event.target.value })}
          placeholder="Buscar código, nombre, IMEI, CURP, usuario…"
          className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm"
        />
        <div className="flex gap-1">
          {[['', 'Todas'], ['b-matriz', 'Matriz'], ['b-huatabampo', 'Huatabampo']].map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => set({ place: id })}
              className={`rounded-lg px-3 py-2 text-xs ${filters.place === id ? 'bg-slate-900 text-white' : 'border border-slate-300'}`}
            >
              {label}
            </button>
          ))}
        </div>
        <button type="button" onClick={exportRows} className="rounded-lg border border-slate-300 px-3 py-2 text-xs">
          Exportar Excel
        </button>
        <label className="cursor-pointer rounded-lg bg-slate-900 px-3 py-2 text-xs text-white">
          {importing ? 'Importando…' : 'Traer Excel de fidelidad'}
          <input
            type="file"
            accept=".xlsx,.xlsm,.csv"
            className="hidden"
            disabled={importing}
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (file) importFile(file);
            }}
          />
        </label>
      </div>
      <div className="grid grid-cols-2 gap-2 px-3 pb-3 lg:grid-cols-5">
        <Filter label="Plataforma" value={filters.platform} onChange={(platform) => set({ platform })} options={[['', 'Todas'], ['PAYJOY', 'PAYJOY'], ['KREDIYA', 'KREDIYA']]} />
        <Filter
          label="Plazo (semanas)"
          value={filters.weeks}
          onChange={(value) => set({ weeks: value })}
          options={[['', 'Todos'], ...weeks.map((value): [string, string] => [String(value), `${value} semanas`]), ['none', 'Sin dato']]}
        />
        <Filter label="Usuario de alta" value={filters.createdBy} onChange={(createdBy) => set({ createdBy })} options={[['', 'Todos'], ...users.map((user): [string, string] => [user, user])]} />
        <Filter label="Segundo usuario" value={filters.createdBy2} onChange={(createdBy2) => set({ createdBy2 })} options={[['', 'Ninguno'], ...users.map((user): [string, string] => [user, user])]} />
        <div className="flex items-end gap-2 text-xs text-slate-500">
          <span className="py-2">Mostrando {rows.length} de {customers.length}</span>
          {filtered && (
            <button type="button" onClick={() => setFilters(EMPTY)} className="py-2 underline">
              Limpiar
            </button>
          )}
        </div>
      </div>
      <p className="px-3 pb-2 text-[11px] text-slate-500">
        En la app de fidelidad, Registro → Exportar Excel. Luego sube aquí ese archivo `registro-clientes`. HUATABAMPO 2 entra a Matriz y HUATABAMPO a Huatabampo. Allende, Álamos y Mercado se omiten.
      </p>
      {importMessage && <p className="px-3 pb-2 text-xs text-slate-700">{importMessage}</p>}
      {rows.length === 0 ? (
        <p className="px-3 pb-4 text-sm text-slate-500">
          {loadError ||
            (customers.length === 0
              ? 'Todavía no hay clientes. Desde hoy, cada venta a crédito agrega al cliente aquí con su tarjeta.'
              : 'No hay clientes en esta vista.')}
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="min-w-full text-xs">
            <thead className="bg-slate-50 text-slate-500">
              <tr>
                {['Código', 'Nombre', 'Acciones', 'WhatsApp', 'Dirección', 'TAG/CURP', 'INE', 'Plataforma', 'Modelo', 'IMEI', 'Abono', 'Semanas', 'Racha', 'Abonos', 'Atrasadas', 'Último abono', 'Sucursal', 'Usuario de alta', 'Fecha'].map((label) => (
                  <th key={label} className="whitespace-nowrap px-3 py-2 text-left font-medium">
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const pending = (byCustomer.get(row.barcodeId) || []).filter((reward) => reward.status === 'pendiente').length;
                const hasCode = !row.cardPending && Boolean(row.barcodeId);
                const delay = loyaltyDelay(row, settings);
                return (
                  <tr key={row.id} className="border-t border-slate-100 align-top">
                    <td className="whitespace-nowrap px-3 py-2 font-mono">{hasCode ? row.barcodeId : 'Sin código'}</td>
                    <td className="min-w-[160px] px-3 py-2">
                      <button type="button" onClick={() => setDetailId(row.id)} className="text-left font-medium hover:underline">
                        {row.fullName}
                      </button>
                      <div className="mt-1 flex flex-wrap gap-1 text-[10px]">
                        <span className={`rounded-full px-1.5 py-0.5 ${row.status === 'cerrado' ? 'bg-slate-100 text-slate-600' : 'bg-emerald-50 text-emerald-800'}`}>
                          {loyaltyStatusLabel(row.status)}
                        </span>
                        {pending > 0 && <span className="rounded-full bg-amber-50 px-1.5 py-0.5 text-amber-900">{pending} {pending === 1 ? 'regalo' : 'regalos'}</span>}
                      </div>
                    </td>
                    <td className="px-3 py-2">
                      <div className="flex gap-1">
                        <button type="button" onClick={() => setDetailId(row.id)} className="rounded-md border border-slate-300 px-2 py-1">Ficha</button>
                        {hasCode && (
                          <button type="button" onClick={() => setCard(row)} className="rounded-md border border-slate-300 px-2 py-1">Tarjeta</button>
                        )}
                        <button type="button" onClick={() => setRemoving(row)} className="rounded-md border border-rose-200 px-2 py-1 text-rose-700">Eliminar</button>
                      </div>
                    </td>
                    <td className="px-3 py-2 font-mono">{row.whatsapp || row.phone || '—'}</td>
                    <td className="px-3 py-2">{row.address || '—'}</td>
                    <td className="px-3 py-2 font-mono">{row.tagCurp || '—'}</td>
                    <td className="whitespace-nowrap px-3 py-2">
                      {row.inePhotoDataUrl ? (
                        <button type="button" onClick={() => setPhoto({ src: row.inePhotoDataUrl!, title: `INE de ${row.fullName}` })} className="underline">
                          Ver INE
                        </button>
                      ) : '—'}
                    </td>
                    <td className="px-3 py-2">{row.platform}</td>
                    <td className="px-3 py-2">{row.model || '—'}</td>
                    <td className="px-3 py-2 font-mono">{row.imei || '—'}</td>
                    <td className="px-3 py-2 tabular-nums">{pesos(row.installmentAmount)}</td>
                    <td className="px-3 py-2 tabular-nums">{row.totalWeeks || '—'}</td>
                    <td className="px-3 py-2 tabular-nums">{row.currentStreak}</td>
                    <td className="px-3 py-2 tabular-nums">{row.paidInstallments}</td>
                    <td className={`px-3 py-2 tabular-nums ${delay > 0 ? 'font-semibold text-rose-700' : ''}`}>{delay}</td>
                    <td className="whitespace-nowrap px-3 py-2">{loyaltyDay(row.lastPaymentAt)}</td>
                    <td className="px-3 py-2">{loyaltyPlace(row).branchName}</td>
                    <td className="px-3 py-2">{loyaltyAltaUser(row)}</td>
                    <td className="whitespace-nowrap px-3 py-2">{loyaltyDay(row.createdAt)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="px-3 py-2 text-[11px] text-slate-400">{rewards.length} regalos registrados</p>
      {detail && (
        <CustomerDetail
          customer={detail}
          rewards={byCustomer.get(detail.barcodeId) || []}
          settings={settings}
          onPhoto={(src, title) => setPhoto({ src, title })}
          onClose={() => setDetailId('')}
        />
      )}
      {card && <CustomerCardDialog customer={card} onClose={() => setCard(null)} />}
      {removing && (
        <DeleteCustomerDialog
          customer={removing}
          rewardCount={(byCustomer.get(removing.barcodeId) || []).length}
          operator={operator}
          onClose={() => setRemoving(null)}
          onDeleted={() => {
            setImportMessage(`Se eliminó a ${removing.fullName}.`);
            setRemoving(null);
          }}
        />
      )}
      {photo && <PhotoViewer src={photo.src} title={photo.title} onClose={() => setPhoto(null)} />}
    </section>
  );
}

function Filter({ label, value, onChange, options }: { label: string; value: string; onChange: (value: string) => void; options: [string, string][] }) {
  return (
    <label className="text-[11px] text-slate-500">
      {label}
      <select value={value} onChange={(event) => onChange(event.target.value)} className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900">
        {options.map(([id, text]) => (
          <option key={id} value={id}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );
}

function CustomerDetail({
  customer,
  rewards,
  settings,
  onPhoto,
  onClose
}: {
  customer: LoyaltyCustomer;
  rewards: LoyaltyReward[];
  settings: LoyaltySettings;
  onPhoto: (src: string, title: string) => void;
  onClose: () => void;
}) {
  const [payments, setPayments] = useState<LoyaltyPayment[] | null>(null);
  const [error, setError] = useState('');
  const [messages, setMessages] = useState<LoyaltyMessage[]>([]);
  useEffect(() => {
    let live = true;
    fetchCustomerMessages(customer.barcodeId).then((rows) => live && setMessages(rows)).catch(() => undefined);
    return () => {
      live = false;
    };
  }, [customer.barcodeId]);
  useEffect(() => {
    let live = true;
    fetchLoyaltyPayments(customer.barcodeId)
      .then((rows) => live && setPayments(rows))
      .catch(() => {
        if (!live) return;
        setPayments([]);
        setError('No se pudo leer el historial de abonos.');
      });
    return () => {
      live = false;
    };
  }, [customer.barcodeId, customer.paidInstallments]);

  const fields: [string, string][] = [
    ['Código', customer.cardPending ? 'Sin código' : customer.barcodeId],
    ['WhatsApp', customer.whatsapp || customer.phone],
    ['Dirección', customer.address || ''],
    ['TAG/CURP', customer.tagCurp],
    ['Plataforma', customer.platform],
    ['Modelo', customer.model],
    ['IMEI', customer.imei],
    ['Monto de abono', pesos(customer.installmentAmount)],
    ['Semanas totales', customer.totalWeeks ? String(customer.totalWeeks) : ''],
    ['Abonos totales', String(customer.paidInstallments || 0)],
    ['Semanas atrasadas', String(loyaltyDelay(customer, settings))],
    ['Último abono', customer.lastPaymentAt ? loyaltyDay(customer.lastPaymentAt) : ''],
    ['Estado', loyaltyStatusLabel(customer.status)],
    ['Sucursal', loyaltyPlace(customer).branchName],
    ['Usuario de alta', loyaltyAltaUser(customer)],
    ['Fecha de alta', loyaltyDay(customer.createdAt)],
    ['Recordatorios', hasConsent(customer) ? 'Aceptados' : customer.whatsappOptOutAt ? 'Dado de baja' : 'Sin permiso']
  ];
  if (customer.payjoy) {
    fields.push(['Saldo PayJoy', customer.payjoy.balance != null ? pesos(customer.payjoy.balance) : '']);
    fields.push(['Pagado hasta (PayJoy)', customer.payjoy.validThrough ? loyaltyDay(customer.payjoy.validThrough) : '']);
  }
  const photos = rewards.filter((reward) => reward.photoDataUrl);
  const earlier = payments ? Math.max(0, (customer.paidInstallments || 0) - payments.length) : 0;

  return (
    <LoyaltyDialog title={customer.fullName} onClose={onClose} wide>
      <div className="space-y-1">
        <p className="text-xs text-slate-500">Racha actual: {customer.currentStreak || 0}</p>
        <StreakPips streak={customer.currentStreak || 0} settings={settings} />
      </div>
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {fields.map(([label, value]) => (
          <div key={label} className="rounded-lg bg-slate-50 px-2.5 py-1.5">
            <dt className="text-[10px] text-slate-500">{label}</dt>
            <dd className="break-words text-xs font-medium">{value || '—'}</dd>
          </div>
        ))}
      </dl>
      {customer.inePhotoDataUrl && (
        <button type="button" onClick={() => onPhoto(customer.inePhotoDataUrl!, `INE de ${customer.fullName}`)} className="block">
          <img src={customer.inePhotoDataUrl} alt={`INE de ${customer.fullName}`} className="h-24 rounded-lg border border-slate-200 object-cover" />
        </button>
      )}

      <h3 className="text-sm font-semibold">Fotos de premios</h3>
      {photos.length === 0 ? (
        <p className="text-xs text-slate-500">Sin fotos de premios.</p>
      ) : (
        <div className="flex flex-wrap gap-2">
          {photos.map((reward) => (
            <button key={reward.id} type="button" onClick={() => onPhoto(reward.photoDataUrl!, `${customer.fullName} · ${reward.rewardName}`)} className="w-28 text-left">
              <img src={reward.photoDataUrl} alt={reward.rewardName} className="h-24 w-28 rounded-lg object-cover" />
              <span className="mt-1 block truncate text-[10px] text-slate-500">{reward.rewardName}</span>
            </button>
          ))}
        </div>
      )}

      <h3 className="text-sm font-semibold">Historial de regalos</h3>
      {rewards.length === 0 ? (
        <p className="text-xs text-slate-500">Todavía no ha ganado regalos.</p>
      ) : (
        <ul className="divide-y divide-slate-100 text-xs">
          {rewards.map((reward) => (
            <li key={reward.id} className="flex justify-between gap-2 py-1.5">
              <span>{loyaltyDay(reward.unlockedAt)} · {reward.rewardName}</span>
              <span className={reward.status === 'pendiente' ? 'text-amber-800' : 'text-emerald-700'}>
                {reward.status === 'pendiente' ? 'Pendiente' : `Entregado ${reward.deliveredAt ? loyaltyDay(reward.deliveredAt) : ''}`}
              </span>
            </li>
          ))}
        </ul>
      )}

      {messages.length > 0 && (
        <>
          <h3 className="text-sm font-semibold">Mensajes de WhatsApp</h3>
          <ul className="max-h-48 divide-y divide-slate-100 overflow-y-auto text-xs">
            {messages.map((row) => (
              <li key={row.id} className="flex justify-between gap-2 py-1.5">
                <span>{loyaltyDay(row.createdAt)} · {row.direction === 'in' ? 'Cliente: ' : ''}{row.text}</span>
                <span className="shrink-0 text-slate-500">{STATUS_LABELS[row.status] || row.status}</span>
              </li>
            ))}
          </ul>
        </>
      )}

      <h3 className="text-sm font-semibold">Historial de abonos</h3>
      {error && <p className="text-xs text-rose-700">{error}</p>}
      {!payments ? (
        <p className="text-xs text-slate-500">Cargando…</p>
      ) : (
        <>
          {payments.length === 0 && !error && <p className="text-xs text-slate-500">No hay abonos registrados en este sistema.</p>}
          <ul className="max-h-64 divide-y divide-slate-100 overflow-y-auto text-xs">
            {payments.map((payment) => (
              <li key={payment.id} className="flex flex-wrap justify-between gap-2 py-1.5">
                <span>
                  {loyaltyDay(payment.paymentDate)} {loyaltyTime(payment.paymentDate)} · {pesos(payment.amount)} · {payment.receivedByName}
                </span>
                <span className={payment.isOnTime ? 'text-emerald-700' : 'text-amber-800'}>{payment.notes}</span>
              </li>
            ))}
          </ul>
          {earlier > 0 && !error && <p className="text-[11px] text-slate-500">{earlier} abonos anteriores vienen de la app de fidelidad sin detalle.</p>}
        </>
      )}
    </LoyaltyDialog>
  );
}

function DeleteCustomerDialog({
  customer,
  rewardCount,
  operator,
  onClose,
  onDeleted
}: {
  customer: LoyaltyCustomer;
  rewardCount: number;
  operator: Operator;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const confirm = async () => {
    setBusy(true);
    setError('');
    try {
      const denied = await verifyOperatorPassword(String(operator.username || ''), password);
      if (denied) {
        setError(denied);
        return;
      }
      await deleteLoyaltyCustomer(customer);
      onDeleted();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo eliminar.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <LoyaltyDialog title="Eliminar cliente" onClose={onClose}>
      <form
        className="space-y-3"
        onSubmit={(event) => {
          event.preventDefault();
          void confirm();
        }}
      >
        <p className="text-sm">
          Se eliminará a <strong>{customer.fullName}</strong> ({customer.barcodeId}) junto con {customer.paidInstallments || 0} abonos y {rewardCount} regalos. Esta acción no se puede deshacer.
        </p>
        <label className="block text-xs text-slate-600">
          Tu contraseña de administrador
          <input
            type="password"
            autoFocus
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
          />
        </label>
        {error && <p className="text-xs text-rose-700">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-lg border border-slate-300 px-3 py-2 text-xs">Cancelar</button>
          <button type="submit" disabled={busy || !password} className="rounded-lg bg-rose-700 px-3 py-2 text-xs text-white disabled:opacity-50">
            {busy ? 'Eliminando…' : 'Eliminar definitivamente'}
          </button>
        </div>
      </form>
    </LoyaltyDialog>
  );
}
