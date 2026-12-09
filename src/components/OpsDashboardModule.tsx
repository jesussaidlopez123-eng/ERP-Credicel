import { Fragment, useMemo, useState } from 'react';
import type { CorteXRecord, Expense, Product, RepairRecord, SaleTicket } from '../types';
import {
  buildOpsSnapshot,
  WEEKDAY_LABELS,
  type BranchFilter,
  type OpsRange
} from '../lib/opsDashboard';

type Props = {
  salesTickets?: SaleTicket[];
  products?: Product[];
  repairRecords?: RepairRecord[];
  expenses?: Expense[];
  cortesX?: CorteXRecord[];
};

const pesos = (value: number) =>
  new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN', maximumFractionDigits: 0 }).format(value || 0);

export default function OpsDashboardModule({
  salesTickets = [],
  products = [],
  repairRecords = [],
  expenses = [],
  cortesX = []
}: Props) {
  const [days, setDays] = useState<OpsRange>(14);
  const [branch, setBranch] = useState<BranchFilter>('all');
  const [heatMode, setHeatMode] = useState<'heat' | 'hour'>('heat');
  const [compare, setCompare] = useState(false);
  const [toast, setToast] = useState('');
  const snap = useMemo(
    () => buildOpsSnapshot({ tickets: salesTickets, products, repairs: repairRecords, expenses, cortes: cortesX, days, branch }),
    [salesTickets, products, repairRecords, expenses, cortesX, days, branch]
  );
  const maxProduct = snap.topProducts[0]?.total || 1;
  const maxCashier = snap.cashiers[0]?.total || 1;
  const payTotal = snap.payments.reduce((sum, row) => sum + row.total, 0) || 1;

  const copyRestock = async () => {
    const lines = snap.lowStock.map((row) => {
      const where = [
        branch !== 'b-huatabampo' ? `Matriz ${row.matriz}` : '',
        branch !== 'b-matriz' ? `Huatabampo ${row.huatabampo}` : ''
      ].filter(Boolean).join(', ');
      return `- ${row.name}: ${where}`;
    });
    const text = [`Resurtido CREDI CEL`, ...lines].join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setToast('Lista copiada');
    } catch {
      setToast('No se pudo copiar');
    }
    window.setTimeout(() => setToast(''), 1800);
  };

  return (
    <div className="h-full overflow-y-auto bg-[#f6f7f9] p-3 sm:p-5 space-y-3 text-slate-900 [font-variant-numeric:tabular-nums]">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">Tablero</h1>
          <p className="text-xs text-slate-500">Decisiones con lo que la caja ya registró. Navojoa no entra.</p>
        </div>
        <div className="flex flex-col sm:flex-row gap-2">
          <div className="flex rounded-xl bg-white border border-slate-200 p-1">
            {([1, 7, 14, 30] as OpsRange[]).map((option) => (
              <button key={option} type="button" onClick={() => setDays(option)} className={chip(days === option)}>
                {option === 1 ? 'Hoy' : `${option} días`}
              </button>
            ))}
          </div>
          <div className="flex rounded-xl bg-white border border-slate-200 p-1">
            {([
              ['all', 'Todas (Matriz + Huatabampo)'],
              ['b-matriz', 'Matriz'],
              ['b-huatabampo', 'Huatabampo']
            ] as const).map(([id, label]) => (
              <button key={id} type="button" onClick={() => setBranch(id)} className={chip(branch === id)}>
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {(snap.cashGap !== 0 || snap.urgentRepairCount > 0 || snap.criticalAccessories > 0) && (
        <div className="flex flex-wrap gap-1.5">
          {snap.cashGap !== 0 && (
            <FocusChip label={`Efectivo ${pesos(snap.cashGap)}`} onClick={() => jump('cortes')} />
          )}
          {snap.urgentRepairCount > 0 && (
            <FocusChip label={`${snap.urgentRepairCount} en taller 6+ días · ${pesos(snap.urgentPending)}`} onClick={() => jump('taller')} />
          )}
          {snap.criticalAccessories > 0 && (
            <FocusChip label={`${snap.criticalAccessories} accesorios críticos`} onClick={() => jump('accesorios')} />
          )}
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-2">
        <Kpi
          label="Ventas del periodo"
          value={pesos(snap.salesTotal)}
          delta={snap.salesDelta}
          spark={snap.salesSpark}
          lines={[`${snap.ticketCount} tickets`, `Promedio ${pesos(snap.averageTicket)}`]}
        />
        <Kpi
          label="Después de gastos"
          value={pesos(snap.netTotal)}
          delta={snap.netDelta}
          spark={snap.netSpark}
          lines={[`Gastado ${pesos(snap.expenseTotal)}`, `Gastos ${Math.round(snap.expenseRatio * 100)}% de las ventas`]}
          bar={snap.expenseRatio}
        />
        <Kpi
          id="cortes"
          label="Cortes y efectivo"
          value={pesos(snap.cashGap)}
          valueClass={snap.cashGap < 0 ? 'text-rose-700' : undefined}
          delta={snap.gapDelta}
          spark={snap.gapSpark}
          lines={[`${snap.corteCount} cortes`, `${snap.balancedCortes} cuadraron`]}
        />
        <Kpi
          label="Anaquel y taller"
          value={`${snap.phonesOnShelf} celulares`}
          delta={snap.shelfDelta}
          deltaHint="vendidos"
          spark={snap.opsSpark}
          lines={[
            snap.phoneShelfValue ? `Precio de venta ${pesos(snap.phoneShelfValue)}` : 'Sin precio de venta en ficha',
            `Por cobrar en taller ${pesos(snap.repairPending)}`
          ]}
        />
      </div>

      <section className="bg-white border border-slate-200 rounded-2xl px-4 py-3">
        <h2 className="text-sm font-semibold">Informe</h2>
        <ul className="mt-2 space-y-1">
          {snap.report.map((line) => (
            <li key={line} className="text-sm text-slate-700">{line}</li>
          ))}
        </ul>
      </section>

      <div className="grid grid-cols-1 xl:grid-cols-5 gap-2">
        <section className="xl:col-span-3 bg-white border border-slate-200 rounded-2xl p-3">
          <div className="flex items-center justify-between mb-2 gap-2">
            <h2 className="text-sm font-semibold">{snap.rangeDays === 1 ? 'Ventas por hora' : 'Ventas por día'}</h2>
            <div className="flex items-center gap-2">
              <span className="text-[11px] text-slate-500">Promedio {pesos(snap.dayAverage)}</span>
              {snap.rangeDays > 1 && (
                <button type="button" onClick={() => setCompare((on) => !on)} className={chip(compare)}>
                  Comparar
                </button>
              )}
            </div>
          </div>
          <DayChart
            points={snap.rangeDays === 1
              ? snap.hourPoints.map((row) => ({ label: row.hour, total: row.total, tickets: row.tickets, expenses: snap.expenseTotal }))
              : snap.dayPoints}
            average={snap.rangeDays === 1 ? moneyHour(snap.hourPoints) : snap.dayAverage}
            compare={compare && snap.rangeDays > 1 ? snap.compareSeries : undefined}
            expenseScope={snap.rangeDays === 1 ? 'del día' : ''}
          />
        </section>
        <section className="xl:col-span-2 bg-white border border-slate-200 rounded-2xl p-3">
          <div className="flex items-center justify-between mb-2">
            <h2 className="text-sm font-semibold">{heatMode === 'heat' ? 'Día y hora' : 'Por hora'}</h2>
            <button type="button" onClick={() => setHeatMode((mode) => (mode === 'heat' ? 'hour' : 'heat'))} className="text-[11px] font-semibold text-slate-600">
              {heatMode === 'heat' ? 'Ver por hora' : 'Ver mapa'}
            </button>
          </div>
          {heatMode === 'heat' ? <Heatmap cells={snap.heat} max={snap.heatMax} /> : <HourBars points={snap.hourPoints} />}
        </section>
      </div>

      <section className="bg-white border border-slate-200 rounded-2xl p-3">
        <h2 className="text-sm font-semibold mb-2">Cómo pagan</h2>
        <div className="flex h-3 overflow-hidden rounded-full bg-slate-100">
          {snap.payments.map((row, index) => (
            <div key={row.name} style={{ width: `${(row.total / payTotal) * 100}%`, background: PAY_COLORS[index % PAY_COLORS.length] }} />
          ))}
        </div>
        <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
          {snap.payments.map((row, index) => (
            <li key={row.name} className="text-xs text-slate-700">
              <span className="inline-block w-2 h-2 rounded-full mr-1" style={{ background: PAY_COLORS[index % PAY_COLORS.length] }} />
              {row.name} {pesos(row.total)} · {row.qty}
            </li>
          ))}
          {snap.payments.length === 0 && <li className="text-xs text-slate-500">Sin cobros en el periodo.</li>}
        </ul>
      </section>

      {branch === 'all' && (
        <section className="grid grid-cols-1 md:grid-cols-2 gap-2">
          {snap.duel.map((side) => (
            <article key={side.name} className="bg-white border border-slate-200 rounded-2xl p-3">
              <h2 className="text-sm font-semibold">{side.name}</h2>
              <DuelRow label="Ventas" value={pesos(side.sales)} width={side.sales / Math.max(1, ...snap.duel.map((row) => row.sales))} />
              <DuelRow label="Tickets" value={String(side.tickets)} width={side.tickets / Math.max(1, ...snap.duel.map((row) => row.tickets))} />
              <DuelRow label="Ticket promedio" value={pesos(side.average)} width={side.average / Math.max(1, ...snap.duel.map((row) => row.average))} />
              <DuelRow label="Cortes cuadrados" value={`${side.balancedCortes}/${side.cortes}`} width={side.cortes ? side.balancedCortes / side.cortes : 0} />
            </article>
          ))}
        </section>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-2">
        <Rank title="Productos que más dejan" rows={snap.topProducts} max={maxProduct} render={(row) => `${pesos(row.total)} · ${row.qty}`} />
        <Rank title="Cajeros" rows={snap.cashiers} max={maxCashier} render={(row) => `${pesos(row.total)} · ${row.qty} tickets · prom. ${pesos(row.extra || 0)}`} />
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-2">
        <section id="taller" className="bg-white border border-slate-200 rounded-2xl p-3">
          <h2 className="text-sm font-semibold">Taller con 3 días o más</h2>
          {snap.oldRepairs.length === 0 ? (
            <p className="mt-2 text-xs text-slate-500">Nada atrasado en lo cargado.</p>
          ) : (
            <ul className="mt-2 divide-y divide-slate-100 max-h-80 overflow-y-auto">
              {snap.oldRepairs.map((row) => (
                <li key={row.folio} className="py-2 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium truncate">{row.model}</p>
                    <p className="text-[11px] text-slate-500 truncate">{row.client} · {row.branch} · {row.folio}</p>
                  </div>
                  <div className="text-right shrink-0">
                    <span className={`text-[11px] font-semibold px-1.5 py-0.5 rounded-md ${row.days >= 6 ? 'bg-rose-100 text-rose-800' : 'bg-amber-100 text-amber-800'}`}>
                      {row.days} días
                    </span>
                    <p className="text-xs font-semibold mt-1">{pesos(row.pending)}</p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section id="accesorios" className="bg-white border border-slate-200 rounded-2xl p-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">Accesorios bajos</h2>
            <button type="button" onClick={() => void copyRestock()} disabled={snap.lowStock.length === 0} className="text-[11px] font-semibold px-2 py-1 rounded-lg bg-slate-900 text-white disabled:opacity-40 cursor-pointer">
              Copiar lista de resurtido
            </button>
          </div>
          {snap.lowStock.length === 0 ? (
            <p className="mt-2 text-xs text-slate-500">Ningún accesorio está en 2 piezas o menos.</p>
          ) : (
            <ul className="mt-2 space-y-2 max-h-80 overflow-y-auto">
              {snap.lowStock.map((row) => (
                <li key={row.name}>
                  <div className="flex justify-between text-xs">
                    <span className="truncate">{row.name}</span>
                    <span className="font-semibold">{row.total}</span>
                  </div>
                  <div className="mt-1 h-1.5 rounded-full bg-slate-100">
                    <div className="h-1.5 rounded-full bg-rose-500" style={{ width: `${Math.max(6, Math.min(100, (row.total / 4) * 100))}%` }} />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
      {toast && <p className="fixed bottom-4 left-1/2 -translate-x-1/2 bg-slate-900 text-white text-xs px-3 py-2 rounded-full">{toast}</p>}
    </div>
  );
}

const PAY_COLORS = ['#0f172a', '#1d4ed8', '#0f766e', '#b45309'];

function chip(active: boolean) {
  return `px-2.5 py-1 rounded-lg text-xs font-semibold cursor-pointer ${active ? 'bg-slate-900 text-white' : 'text-slate-600'}`;
}

function jump(id: string) {
  document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function FocusChip({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="px-2.5 py-1 rounded-full bg-rose-50 text-rose-800 border border-rose-200 text-[11px] font-semibold cursor-pointer">
      {label}
    </button>
  );
}

function Kpi({
  id,
  label,
  value,
  valueClass,
  delta,
  deltaHint,
  spark,
  lines,
  bar
}: {
  id?: string;
  label: string;
  value: string;
  valueClass?: string;
  delta: number | null;
  deltaHint?: string;
  spark: number[];
  lines: string[];
  bar?: number;
}) {
  const up = (delta || 0) >= 0;
  return (
    <article id={id} className="bg-white border border-slate-200 rounded-2xl p-3">
      <div className="flex items-start justify-between gap-2">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{label}</p>
        {delta !== null && (
          <span className={`text-[11px] font-semibold ${up ? 'text-emerald-700' : 'text-rose-700'}`}>
            {up ? '+' : ''}{Math.round(delta)}%{deltaHint ? ` ${deltaHint}` : ''}
          </span>
        )}
      </div>
      <p className={`text-xl font-semibold mt-1 ${valueClass || ''}`}>{value}</p>
      <Sparkline values={spark} />
      {lines.map((line) => (
        <p key={line} className="text-[11px] text-slate-500 mt-0.5">{line}</p>
      ))}
      {bar !== undefined && (
        <div className="mt-2 h-1.5 rounded-full bg-slate-100">
          <div className="h-1.5 rounded-full bg-slate-900" style={{ width: `${Math.min(100, Math.max(0, bar * 100))}%` }} />
        </div>
      )}
    </article>
  );
}

function Sparkline({ values }: { values: number[] }) {
  const max = Math.max(1, ...values);
  const width = 120;
  const height = 28;
  const step = values.length > 1 ? width / (values.length - 1) : width;
  const d = values.map((value, index) => `${index === 0 ? 'M' : 'L'} ${index * step} ${height - (value / max) * (height - 2)}`).join(' ');
  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-7 mt-1">
      <path d={d || `M 0 ${height}`} fill="none" stroke="#0f172a" strokeWidth="1.5" />
    </svg>
  );
}

function moneyHour(points: { total: number }[]) {
  if (!points.length) return 0;
  return points.reduce((sum, row) => sum + row.total, 0) / points.length;
}

function DayChart({
  points,
  average,
  compare,
  expenseScope
}: {
  points: { label: string; total: number; tickets: number; expenses: number }[];
  average: number;
  compare?: number[];
  expenseScope?: string;
}) {
  const [active, setActive] = useState(points.length - 1);
  const max = Math.max(average, ...points.map((row) => row.total), ...(compare || []), 1);
  const width = 640;
  const height = 180;
  const step = points.length > 1 ? width / (points.length - 1) : width;
  const y = (value: number) => height - 16 - (value / max) * (height - 28);
  const line = points.map((row, index) => `${index === 0 ? 'M' : 'L'} ${index * step} ${y(row.total)}`).join(' ');
  const previous = (compare || []).map((value, index) => `${index === 0 ? 'M' : 'L'} ${index * step} ${y(value)}`).join(' ');
  const current = points[active] || points[0];
  return (
    <div>
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-44">
        <line x1="0" x2={width} y1={y(average)} y2={y(average)} stroke="#94a3b8" strokeDasharray="4 4" />
        {compare && <path d={previous} fill="none" stroke="#94a3b8" strokeWidth="1.5" />}
        <path d={line} fill="none" stroke="#0f172a" strokeWidth="2" />
        {points.map((row, index) => (
          <circle
            key={`${row.label}-${index}`}
            cx={index * step}
            cy={y(row.total)}
            r={active === index ? 4 : 2.5}
            fill="#0f172a"
            onMouseEnter={() => setActive(index)}
            onClick={() => setActive(index)}
          />
        ))}
      </svg>
      {current && (
        <p className="text-xs text-slate-600">
          {current.label}: {pesos(current.total)} · {current.tickets} tickets · gastos {expenseScope ? `${expenseScope} ` : ''}{pesos(current.expenses)}
          {compare ? ` · periodo anterior ${pesos(compare[active] || 0)}` : ''}
        </p>
      )}
    </div>
  );
}

function Heatmap({ cells, max }: { cells: { day: number; hour: number; tickets: number }[]; max: number }) {
  const hours = Array.from({ length: 14 }, (_, index) => index + 8);
  return (
    <div className="overflow-x-auto">
      <div className="min-w-[520px] grid gap-1" style={{ gridTemplateColumns: `36px repeat(${hours.length}, 1fr)` }}>
        <span />
        {hours.map((hour) => <span key={hour} className="text-[9px] text-slate-400 text-center">{hour}</span>)}
        {WEEKDAY_LABELS.map((label, day) => (
          <Fragment key={label}>
            <span key={label} className="text-[10px] text-slate-500 self-center">{label}</span>
            {hours.map((hour) => {
              const tickets = cells.find((cell) => cell.day === day && cell.hour === hour)?.tickets || 0;
              return <span key={`${label}-${hour}`} title={`${label} ${hour}:00 · ${tickets}`} className="h-4 rounded-sm" style={{ background: `rgba(15,23,42,${tickets ? 0.12 + (tickets / max) * 0.88 : 0.04})` }} />;
            })}
          </Fragment>
        ))}
      </div>
    </div>
  );
}

function HourBars({ points }: { points: { hour: string; tickets: number }[] }) {
  const max = Math.max(1, ...points.map((row) => row.tickets));
  return (
    <div className="flex items-end gap-1 h-40">
      {points.map((row) => (
        <div key={row.hour} className="flex-1 flex flex-col items-center gap-1">
          <div className="w-full bg-slate-900 rounded-sm" style={{ height: `${(row.tickets / max) * 100}%`, minHeight: row.tickets ? 4 : 0 }} />
          <span className="text-[9px] text-slate-400">{row.hour.slice(0, 2)}</span>
        </div>
      ))}
    </div>
  );
}

function DuelRow({ label, value, width }: { label: string; value: string; width: number }) {
  return (
    <div className="mt-2">
      <div className="flex justify-between text-xs"><span className="text-slate-500">{label}</span><span className="font-semibold">{value}</span></div>
      <div className="mt-1 h-1.5 rounded-full bg-slate-100"><div className="h-1.5 rounded-full bg-slate-900" style={{ width: `${Math.max(0, Math.min(1, width)) * 100}%` }} /></div>
    </div>
  );
}

function Rank({
  title,
  rows,
  max,
  render
}: {
  title: string;
  rows: { name: string; total: number; qty: number; extra?: number }[];
  max: number;
  render: (row: { name: string; total: number; qty: number; extra?: number }) => string;
}) {
  return (
    <section className="bg-white border border-slate-200 rounded-2xl p-3">
      <h2 className="text-sm font-semibold mb-2">{title}</h2>
      {rows.length === 0 ? <p className="text-xs text-slate-500">Sin datos en el periodo.</p> : (
        <ul className="space-y-2">
          {rows.map((row) => (
            <li key={row.name}>
              <div className="flex justify-between gap-2 text-xs">
                <span className="truncate">{row.name}</span>
                <span className="font-semibold shrink-0">{render(row)}</span>
              </div>
              <div className="mt-1 h-1.5 rounded-full bg-slate-100">
                <div className="h-1.5 rounded-full bg-slate-900" style={{ width: `${(row.total / max) * 100}%` }} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
