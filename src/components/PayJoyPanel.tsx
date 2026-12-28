import { useEffect, useMemo, useState } from 'react';
import { safeDateIsoKey, todayCashDateKey } from '../lib/dateUtils';
import type { LoyaltyCustomer, LoyaltyLateDecision } from '../lib/loyaltyRules';
import { normalizePayJoyConfig, payjoyLocator, payjoyOverdueDays, type PayJoyConfig } from '../lib/payjoySync';
import { payjoyConfigured, savePayJoyConfig, subscribePayJoyConfig, syncPayJoy } from '../lib/payjoyStore';

const pesos = (value: number) => new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(value || 0);

function when(iso?: string | null, withTime = false) {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('es-MX', {
    timeZone: 'America/Hermosillo',
    dateStyle: 'medium',
    ...(withTime ? { timeStyle: 'short' as const } : {})
  }).format(date);
}

export default function PayJoyPanel({ customers }: { customers: LoyaltyCustomer[] }) {
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [config, setConfig] = useState<PayJoyConfig | null>(null);
  const [since, setSince] = useState(todayCashDateKey());
  const [late, setLate] = useState<LoyaltyLateDecision>('KEEP');
  const [message, setMessage] = useState('');
  const [progress, setProgress] = useState('');
  const [busy, setBusy] = useState(false);
  const [onlyLate, setOnlyLate] = useState(false);

  useEffect(() => {
    payjoyConfigured()
      .then(setConfigured)
      .catch((err: unknown) => {
        setConfigured(false);
        setMessage(err instanceof Error ? err.message : 'No se pudo revisar la conexión con PayJoy.');
      });
    return subscribePayJoyConfig(
      (next) => {
        setConfig(next);
        setSince(next.since);
        setLate(next.lateDecision);
      },
      () => {
        setConfig(normalizePayJoyConfig(null, todayCashDateKey()));
        setMessage('No se pudo leer la configuración de PayJoy.');
      }
    );
  }, []);

  const payjoyCustomers = useMemo(
    () => customers.filter((row) => row.platform === 'PAYJOY' && row.status === 'activo'),
    [customers]
  );
  const missing = useMemo(() => new Set(config?.lastResult?.missing || []), [config]);
  const rows = useMemo(
    () =>
      payjoyCustomers
        .map((customer) => ({ customer, overdue: payjoyOverdueDays(customer) }))
        .filter((row) => !onlyLate || row.overdue > 0)
        .sort((a, b) => b.overdue - a.overdue || a.customer.fullName.localeCompare(b.customer.fullName)),
    [payjoyCustomers, onlyLate]
  );
  const overdueCount = payjoyCustomers.filter((row) => payjoyOverdueDays(row) > 0).length;

  const run = async () => {
    setBusy(true);
    setMessage('');
    setProgress('Consultando PayJoy…');
    try {
      const result = await syncPayJoy({ force: true, onProgress: (done, total) => setProgress(`${done} de ${total} clientes`) });
      if (!result) setMessage('Ya hay una actualización de PayJoy en curso.');
      else if (result.error) setMessage(result.error);
      else setMessage(result.added === 1 ? 'Listo: 1 abono externo nuevo.' : `Listo: ${result.added} abonos externos nuevos.`);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'No se pudo actualizar PayJoy.');
    } finally {
      setBusy(false);
      setProgress('');
    }
  };

  const save = async (enabled: boolean) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(since)) {
      setMessage('Elige desde qué fecha contar los abonos.');
      return;
    }
    setMessage('');
    try {
      const starting = enabled && !config?.enabled;
      await savePayJoyConfig({ enabled, since, lateDecision: late });
      if (starting) await run();
      else setMessage(enabled ? 'Cambios guardados.' : 'Actualización automática en pausa.');
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'No se pudo guardar.');
    }
  };

  const result = config?.lastResult;
  const started = Boolean(config?.lastRunAt) && (Boolean(result?.checked) || payjoyCustomers.some((row) => row.payjoy));

  return (
    <div className="space-y-3">
      <section className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold">Abonos de PayJoy por OXXO y transferencia</h2>
            <p className="mt-1 max-w-2xl text-xs text-slate-600">
              El sistema consulta cada cliente de PayJoy por su IMEI y suma los abonos que no se registraron en sucursal.
              Estos abonos cuentan para la racha y los premios, y no entran al corte de caja.
            </p>
          </div>
          <span
            className={`rounded-full px-2.5 py-1 text-xs font-medium ${
              configured ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-900'
            }`}
          >
            {configured === null ? 'Revisando conexión…' : configured ? 'PayJoy conectado' : 'PayJoy sin conectar'}
          </span>
        </div>

        {configured === false && (
          <ol className="list-decimal space-y-1 rounded-xl bg-slate-50 py-3 pl-8 pr-3 text-xs text-slate-700">
            <li>
              Entra a la{' '}
              <a className="underline" href="https://app.payjoy.com/admin-console/login" target="_blank" rel="noreferrer">
                consola de socios de PayJoy
              </a>{' '}
              y genera una clave en la sección API. Si no aparece, pídela a tu ejecutivo de PayJoy.
            </li>
            <li>
              Guarda esa clave en Vercel como variable de entorno <code className="font-mono">PAYJOY_API_KEY</code> y vuelve a
              publicar el sistema. Si cada sucursal tiene su propia clave, sepáralas con una coma.
            </li>
            <li>Regresa aquí y activa la actualización automática.</li>
          </ol>
        )}

        {config && (
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-xs text-slate-600">
              Contar abonos desde
              <input
                type="date"
                value={since}
                max={todayCashDateKey()}
                disabled={started}
                onChange={(event) => setSince(event.target.value)}
                className="mt-1 block rounded-lg border border-slate-300 px-2 py-1.5 text-sm text-slate-900 disabled:bg-slate-100"
              />
            </label>
            <label className="text-xs text-slate-600">
              Si el abono llega tarde
              <select
                value={late}
                onChange={(event) => setLate(event.target.value as LoyaltyLateDecision)}
                className="mt-1 block rounded-lg border border-slate-300 px-2 py-1.5 text-sm text-slate-900"
              >
                <option value="KEEP">Conservar la racha sin sumar</option>
                <option value="RESET">Reiniciar la racha</option>
              </select>
            </label>
            {config.enabled ? (
              <>
                <button type="button" disabled={busy || !configured} onClick={run} className="rounded-lg bg-slate-900 px-3 py-2 text-xs font-medium text-white disabled:opacity-50">
                  {busy ? progress || 'Actualizando…' : 'Actualizar ahora'}
                </button>
                {late !== config.lateDecision && (
                  <button type="button" disabled={busy} onClick={() => save(true)} className="rounded-lg border border-slate-300 px-3 py-2 text-xs">
                    Guardar cambio
                  </button>
                )}
                <button type="button" disabled={busy} onClick={() => save(false)} className="rounded-lg border border-slate-300 px-3 py-2 text-xs">
                  Pausar
                </button>
              </>
            ) : (
              <button type="button" disabled={busy || !configured} onClick={() => save(true)} className="rounded-lg bg-slate-900 px-3 py-2 text-xs font-medium text-white disabled:opacity-50">
                {busy ? progress || 'Actualizando…' : 'Activar actualización automática'}
              </button>
            )}
          </div>
        )}

        <p className="text-xs text-slate-500">
          {config?.enabled
            ? 'Se actualiza cada 2 horas mientras un administrador tenga abierto el sistema.'
            : 'Los abonos anteriores a esa fecha no se suman, para no repetir el historial que ya traen los clientes.'}
        </p>
        {message && <p className="text-xs font-medium text-slate-800">{message}</p>}

        {result && (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Stat label="Última actualización" value={when(config?.lastRunAt, true)} />
            <Stat label="Clientes consultados" value={String(result.checked)} />
            <Stat label="Abonos externos nuevos" value={String(result.added)} />
            <Stat label="Ya registrados en sucursal" value={String(result.matched)} />
          </div>
        )}
        {result?.error && !message && <p className="text-xs text-red-700">{result.error}</p>}
        {result && (result.failed > 0 || result.missing.length > 0 || result.withoutLocator > 0) && (
          <p className="text-xs text-amber-900">
            {[
              result.missing.length ? `${result.missing.length} sin encontrar en PayJoy` : '',
              result.failed ? `${result.failed} no respondieron y se reintentan después` : '',
              result.withoutLocator ? `${result.withoutLocator} sin IMEI ni teléfono` : ''
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        )}
      </section>

      {config?.recent && config.recent.length > 0 && (
        <section className="rounded-2xl border border-slate-200 bg-white p-4">
          <h3 className="mb-2 text-sm font-semibold">Últimos abonos externos</h3>
          <ul className="divide-y divide-slate-100 text-xs">
            {config.recent.map((item, index) => (
              <li key={`${item.barcodeId}-${item.at}-${index}`} className="flex flex-wrap justify-between gap-2 py-1.5">
                <span>
                  <span className="font-medium">{item.name}</span> · {item.barcodeId} · {item.branchName}
                </span>
                <span>
                  {pesos(item.amount)} · {when(item.at, true)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="rounded-2xl border border-slate-200 bg-white p-4 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">
            Clientes PayJoy ({payjoyCustomers.length}){overdueCount > 0 ? ` · ${overdueCount} ${overdueCount === 1 ? 'atrasado' : 'atrasados'}` : ''}
          </h3>
          <label className="flex items-center gap-1.5 text-xs text-slate-600">
            <input type="checkbox" checked={onlyLate} onChange={(event) => setOnlyLate(event.target.checked)} />
            Solo atrasados
          </label>
        </div>
        {rows.length === 0 ? (
          <p className="text-xs text-slate-500">{onlyLate ? 'Ningún cliente atrasado en PayJoy.' : 'Todavía no hay clientes de PayJoy.'}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-left text-xs">
              <thead className="text-slate-500">
                <tr className="border-b border-slate-200">
                  {['Cliente', 'WhatsApp', 'Sucursal', 'Último abono', 'Pagado hasta', 'Saldo PayJoy', 'Estado'].map((head) => (
                    <th key={head} className="px-2 py-1.5 font-medium">
                      {head}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map(({ customer, overdue }) => {
                  const phone = String(customer.whatsapp || customer.phone || '').replace(/\D/g, '').slice(-10);
                  const state = customer.payjoy;
                  const status = !payjoyLocator(customer)
                    ? 'Sin IMEI'
                    : missing.has(customer.barcodeId)
                      ? 'No está en PayJoy'
                      : !state
                        ? 'Sin consultar'
                        : state.balance === 0
                          ? 'Liquidado'
                          : overdue > 0
                            ? `${overdue} ${overdue === 1 ? 'día' : 'días'} de atraso`
                            : 'Al corriente';
                  return (
                    <tr key={customer.id} className="border-b border-slate-100">
                      <td className="px-2 py-1.5">
                        <span className="font-medium">{customer.fullName}</span>
                        <span className="block text-slate-500">{customer.barcodeId}</span>
                      </td>
                      <td className="px-2 py-1.5">
                        {phone.length === 10 ? (
                          <a className="underline" href={`https://wa.me/52${phone}`} target="_blank" rel="noreferrer">
                            {phone}
                          </a>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="px-2 py-1.5">{customer.branchName}</td>
                      <td className="px-2 py-1.5">{customer.lastPaymentAt ? when(`${safeDateIsoKey(customer.lastPaymentAt)}T12:00:00-07:00`) : '—'}</td>
                      <td className="px-2 py-1.5">{when(state?.validThrough)}</td>
                      <td className="px-2 py-1.5">{state?.balance != null ? pesos(state.balance) : '—'}</td>
                      <td className={`px-2 py-1.5 ${overdue > 0 ? 'font-medium text-red-700' : 'text-slate-700'}`}>{status}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl bg-slate-50 px-3 py-2">
      <p className="text-[11px] text-slate-500">{label}</p>
      <p className="text-sm font-semibold">{value}</p>
    </div>
  );
}
