import { useEffect, useMemo, useState } from 'react';
import { todayCashDateKey } from '../lib/dateUtils';
import { loyaltyDashboard } from '../lib/loyaltyRegistro';
import { giftDisplayName, type LoyaltyCustomer, type LoyaltyPayment, type LoyaltyReward, type LoyaltySettings } from '../lib/loyaltyRules';
import { markLoyaltyRewardDelivered, subscribeLoyaltyPaymentsSince } from '../lib/loyaltyStore';
import { loyaltyDay, loyaltyTime, pesos, PhotoViewer } from './LoyaltyUi';

export function LoyaltyDashboardPanel({
  customers,
  rewards,
  settings
}: {
  customers: LoyaltyCustomer[];
  rewards: LoyaltyReward[];
  settings: LoyaltySettings;
}) {
  const [payments, setPayments] = useState<LoyaltyPayment[] | null>(null);
  const [error, setError] = useState('');
  const [place, setPlace] = useState('');
  const today = todayCashDateKey();

  useEffect(() => {
    const since = new Date(`${today}T00:00:00-07:00`).toISOString();
    return subscribeLoyaltyPaymentsSince(since, setPayments, () => {
      setPayments([]);
      setError('No se pudieron leer los abonos de hoy.');
    });
  }, [today]);

  const data = useMemo(
    () => loyaltyDashboard({ customers, rewards, payments: payments || [], settings, today, place }),
    [customers, rewards, payments, settings, today, place]
  );
  const names = useMemo(() => new Map(customers.map((row) => [row.barcodeId, row.fullName])), [customers]);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">Panel de hoy · {loyaltyDay(today)}</h2>
        <div className="flex gap-1">
          {[['', 'Todas'], ['b-matriz', 'Matriz'], ['b-huatabampo', 'Huatabampo']].map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setPlace(id)}
              className={`rounded-lg px-3 py-1.5 text-xs ${place === id ? 'bg-slate-900 text-white' : 'border border-slate-300 bg-white'}`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      {error && <p className="text-xs text-rose-700">{error}</p>}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        <Metric label="Abonos de hoy" value={payments ? data.payments.length : '…'} hint={payments ? `${data.onTime} ${data.onTime === 1 ? 'puntual' : 'puntuales'}` : ''} />
        <Metric label="Premios pendientes" value={data.pendingRewards} />
        <Metric label="Fotos pendientes" value={data.pendingPhotos} />
        <Metric label="A un abono del premio" value={data.near.length} />
        <Metric label="Créditos activos" value={data.activeCredits} />
        <Metric label="Con atraso" value={data.delayed} />
      </div>
      <div className="grid gap-3 lg:grid-cols-2">
        <section className="rounded-2xl border border-slate-200 bg-white p-4">
          <h3 className="mb-2 text-sm font-semibold">Abonos de hoy</h3>
          {!payments ? (
            <p className="text-xs text-slate-500">Cargando…</p>
          ) : data.payments.length === 0 ? (
            <p className="text-xs text-slate-500">Todavía no hay abonos registrados hoy.</p>
          ) : (
            <ul className="divide-y divide-slate-100 text-xs">
              {data.payments.map((payment) => (
                <li key={payment.id} className="flex items-start justify-between gap-2 py-2">
                  <div>
                    <p className="font-medium">{names.get(payment.barcodeId) || payment.barcodeId}</p>
                    <p className="text-slate-500">
                      {payment.barcodeId} · {loyaltyTime(payment.paymentDate)} · {payment.branchName} · Recibió: {payment.receivedByName || 'Sin dato'}
                    </p>
                  </div>
                  <span className={`shrink-0 rounded-full px-2 py-0.5 ${payment.isOnTime ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-900'}`}>
                    {payment.isOnTime ? 'Puntual' : 'Tardío'}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="rounded-2xl border border-slate-200 bg-white p-4">
          <h3 className="mb-2 text-sm font-semibold">A un abono del premio</h3>
          {data.near.length === 0 ? (
            <p className="text-xs text-slate-500">Ningún cliente está a un abono de ganar un premio.</p>
          ) : (
            <ul className="divide-y divide-slate-100 text-xs">
              {data.near.map(({ customer, tier }) => (
                <li key={customer.id} className="flex items-start justify-between gap-2 py-2">
                  <div>
                    <p className="font-medium">{customer.fullName}</p>
                    <p className="text-slate-500">
                      {customer.barcodeId} · {customer.branchName} · {pesos(customer.installmentAmount)}
                    </p>
                  </div>
                  <span className="shrink-0 text-right text-slate-600">
                    {customer.currentStreak}/{tier.marksRequired}
                    <span className="block text-slate-500">{giftDisplayName(tier)}</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}

function Metric({ label, value, hint }: { label: string; value: number | string; hint?: string }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white px-3 py-2.5">
      <p className="text-[11px] text-slate-500">{label}</p>
      <p className="text-xl font-semibold tabular-nums">{value}</p>
      {hint && <p className="text-[11px] text-slate-500">{hint}</p>}
    </div>
  );
}

export function LoyaltyRewardsTable({ rewards }: { rewards: LoyaltyReward[] }) {
  const [filter, setFilter] = useState<'' | LoyaltyReward['status']>('');
  const [viewing, setViewing] = useState<LoyaltyReward | null>(null);
  const [busyId, setBusyId] = useState('');
  const [error, setError] = useState('');
  const rows = rewards.filter((row) => !filter || row.status === filter);

  const deliver = async (reward: LoyaltyReward) => {
    if (!window.confirm(`¿Marcar como entregado ${reward.rewardName} de ${reward.customerName}?`)) return;
    setBusyId(reward.id);
    setError('');
    try {
      await markLoyaltyRewardDelivered(reward.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo marcar el premio.');
    } finally {
      setBusyId('');
    }
  };

  return (
    <section className="space-y-2 rounded-2xl border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">Premios ganados ({rows.length})</h2>
        <div className="flex gap-1">
          {([['', 'Todos'], ['pendiente', 'Pendientes'], ['entregado', 'Entregados']] as const).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setFilter(id)}
              className={`rounded-lg px-3 py-1.5 text-xs ${filter === id ? 'bg-slate-900 text-white' : 'border border-slate-300'}`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      {error && <p className="text-xs text-rose-700">{error}</p>}
      {rows.length === 0 ? (
        <p className="text-xs text-slate-500">No hay premios en esta vista.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-left text-xs">
            <thead className="text-slate-500">
              <tr className="border-b border-slate-200">
                {['Foto', 'Cliente', 'Premio', 'Sucursal', 'Ganado', 'Estado', ''].map((head) => (
                  <th key={head} className="px-2 py-1.5 font-medium">
                    {head}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((reward) => (
                <tr key={reward.id} className="border-b border-slate-100 last:border-0">
                  <td className="px-2 py-1.5">
                    {reward.photoDataUrl ? (
                      <button type="button" onClick={() => setViewing(reward)}>
                        <img src={reward.photoDataUrl} alt={`Foto de ${reward.customerName}`} className="h-10 w-10 rounded-lg object-cover" />
                      </button>
                    ) : (
                      <span className="text-slate-400">Sin foto</span>
                    )}
                  </td>
                  <td className="px-2 py-1.5">
                    <span className="font-medium">{reward.customerName}</span>
                    <span className="block font-mono text-slate-500">{reward.barcodeId}</span>
                  </td>
                  <td className="px-2 py-1.5">{reward.rewardName}</td>
                  <td className="px-2 py-1.5">{reward.branchName}</td>
                  <td className="px-2 py-1.5">{loyaltyDay(reward.unlockedAt)}</td>
                  <td className="px-2 py-1.5">
                    <span className={`rounded-full px-2 py-0.5 ${reward.status === 'pendiente' ? 'bg-amber-50 text-amber-900' : 'bg-emerald-50 text-emerald-800'}`}>
                      {reward.status === 'pendiente' ? 'Pendiente' : 'Entregado'}
                    </span>
                  </td>
                  <td className="px-2 py-1.5 text-right">
                    {reward.status === 'pendiente' ? (
                      <button type="button" disabled={busyId === reward.id} onClick={() => void deliver(reward)} className="rounded-md border border-slate-300 px-2 py-1">
                        Marcar entregado
                      </button>
                    ) : (
                      <span className="text-slate-500">{loyaltyDay(reward.deliveredAt)}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {viewing?.photoDataUrl && (
        <PhotoViewer src={viewing.photoDataUrl} title={`${viewing.customerName} · ${viewing.rewardName}`} onClose={() => setViewing(null)} />
      )}
    </section>
  );
}
