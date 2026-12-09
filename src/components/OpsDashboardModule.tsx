import { useMemo, useState, type ReactNode } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis
} from 'recharts';
import type { CorteXRecord, Expense, Product, RepairRecord, SaleTicket } from '../types';
import { buildOpsSnapshot, type OpsRange } from '../lib/opsDashboard';

type Props = {
  salesTickets?: SaleTicket[];
  products?: Product[];
  repairRecords?: RepairRecord[];
  expenses?: Expense[];
  cortesX?: CorteXRecord[];
};

const moneyFmt = (value: number) =>
  new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN', maximumFractionDigits: 0 }).format(
    value || 0
  );

export default function OpsDashboardModule({
  salesTickets = [],
  products = [],
  repairRecords = [],
  expenses = [],
  cortesX = []
}: Props) {
  const [days, setDays] = useState<OpsRange>(14);
  const snap = useMemo(
    () =>
      buildOpsSnapshot({
        tickets: salesTickets,
        products,
        repairs: repairRecords,
        expenses,
        cortes: cortesX,
        days
      }),
    [salesTickets, products, repairRecords, expenses, cortesX, days]
  );

  return (
    <div className="h-full overflow-y-auto bg-[#f4f6f9] p-3 sm:p-4 space-y-3">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-2">
        <div>
          <h1 className="text-lg font-semibold text-slate-900">Tablero</h1>
          <p className="text-xs text-slate-500">
            Ventas, horarios, productos y taller de los últimos {snap.rangeDays} días cargados.
          </p>
        </div>
        <div className="flex gap-1">
          {([7, 14, 30] as OpsRange[]).map((option) => (
            <button
              key={option}
              type="button"
              onClick={() => setDays(option)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                days === option ? 'bg-slate-900 text-white' : 'bg-white border border-slate-200 text-slate-700'
              }`}
            >
              {option} días
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
        <Kpi label="Ventas" value={moneyFmt(snap.salesTotal)} />
        <Kpi label="Gastos" value={moneyFmt(snap.expenseTotal)} />
        <Kpi label="Después de gastos" value={moneyFmt(snap.netTotal)} />
        <Kpi label="Ticket promedio" value={moneyFmt(snap.averageTicket)} hint={`${snap.ticketCount} tickets`} />
      </div>

      <section className="bg-white border border-slate-200 rounded-2xl p-3">
        <h2 className="text-sm font-semibold text-slate-900">Informe</h2>
        <ul className="mt-2 space-y-1.5">
          {snap.report.map((line) => (
            <li key={line} className="text-sm text-slate-800">{line}</li>
          ))}
        </ul>
      </section>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-2">
        {snap.insights.map((text) => (
          <p key={text} className="bg-white border border-slate-200 rounded-2xl px-3 py-3 text-sm text-slate-800">
            {text}
          </p>
        ))}
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-2">
        <ChartCard title="Ventas por día">
          <ResponsiveContainer width="100%" height={220}>
            <BarChart data={snap.dayPoints}>
              <CartesianGrid stroke="#e2e8f0" vertical={false} />
              <XAxis dataKey="label" tick={{ fontSize: 11 }} />
              <YAxis tick={{ fontSize: 11 }} />
              <Tooltip formatter={(value) => moneyFmt(Number(value))} />
              <Bar dataKey="total" fill="#0f172a" radius={4} />
            </BarChart>
          </ResponsiveContainer>
        </ChartCard>
        <ChartCard title="Tickets por hora">
          <ResponsiveContainer width="100%" height={220}>
            <BarChart data={snap.hourPoints}>
              <CartesianGrid stroke="#e2e8f0" vertical={false} />
              <XAxis dataKey="hour" tick={{ fontSize: 11 }} />
              <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
              <Tooltip />
              <Bar dataKey="tickets" fill="#1d4ed8" radius={4} />
            </BarChart>
          </ResponsiveContainer>
        </ChartCard>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-2">
        <ChartCard title="Productos que más dejan">
          {snap.topProducts.length === 0 ? (
            <Empty />
          ) : (
            <ResponsiveContainer width="100%" height={240}>
              <BarChart data={snap.topProducts} layout="vertical" margin={{ left: 16 }}>
                <XAxis type="number" hide />
                <YAxis type="category" dataKey="name" width={120} tick={{ fontSize: 11 }} />
                <Tooltip formatter={(value) => moneyFmt(Number(value))} />
                <Bar dataKey="total" fill="#0f766e" radius={4} />
              </BarChart>
            </ResponsiveContainer>
          )}
        </ChartCard>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <ListCard title="Cajeros" rows={snap.cashiers} money />
          <ListCard title="Por sucursal" rows={snap.branches} money />
          <ListCard title="Cómo pagan" rows={snap.payments} money />
          <ListCard title="Qué se vende" rows={snap.categories} money />
          <ListCard title="Accesorios bajos" rows={snap.lowStock} suffix=" pzas" />
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-2xl p-3">
        <h2 className="text-sm font-semibold text-slate-900 mb-2">Taller que se está atrasando</h2>
        {snap.oldRepairs.length === 0 ? (
          <p className="text-xs text-slate-500">No hay equipos con 3 días o más en taller dentro de lo cargado.</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {snap.oldRepairs.map((row) => (
              <li key={row.folio} className="py-2 flex items-center justify-between gap-3 text-sm">
                <span className="min-w-0">
                  <span className="font-semibold text-slate-900">{row.model}</span>
                  <span className="block text-xs text-slate-500">{row.folio} · {row.branch}</span>
                </span>
                <span className="shrink-0 font-semibold text-amber-800">{row.days} días</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function Kpi({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="bg-white border border-slate-200 rounded-2xl px-3 py-3">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{label}</p>
      <p className="text-xl font-semibold text-slate-900 mt-1">{value}</p>
      {hint ? <p className="text-[11px] text-slate-500 mt-1">{hint}</p> : null}
    </div>
  );
}

function ChartCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="bg-white border border-slate-200 rounded-2xl p-3">
      <h2 className="text-sm font-semibold text-slate-900 mb-2">{title}</h2>
      {children}
    </section>
  );
}

function ListCard({
  title,
  rows,
  money = false,
  suffix = ''
}: {
  title: string;
  rows: { name: string; total: number; qty?: number }[];
  money?: boolean;
  suffix?: string;
}) {
  return (
    <section className="bg-white border border-slate-200 rounded-2xl p-3">
      <h2 className="text-sm font-semibold text-slate-900 mb-2">{title}</h2>
      {rows.length === 0 ? (
        <Empty />
      ) : (
        <ul className="space-y-1.5">
          {rows.map((row) => (
            <li key={row.name} className="flex justify-between gap-2 text-xs">
              <span className="text-slate-700 truncate">{row.name}</span>
              <span className="font-semibold text-slate-900 shrink-0">
                {money ? moneyFmt(row.total) : `${row.total}${suffix}`}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Empty() {
  return <p className="text-xs text-slate-500">Sin datos en este periodo.</p>;
}
