import { useMemo, useState } from 'react';
import type { CorteXRecord, Expense, Product, RepairRecord, SaleTicket } from '../types';
import { buildOpsSnapshot, type BranchFilter, type OpsRange, type PulseSide } from '../lib/opsDashboard';

type Props = {
  salesTickets?: SaleTicket[];
  products?: Product[];
  repairRecords?: RepairRecord[];
  expenses?: Expense[];
  cortesX?: CorteXRecord[];
};

const pesos = (value: number) =>
  new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN', maximumFractionDigits: 0 }).format(value || 0);

const pct = (value: number) => `${Math.round(value * 100)}%`;

export default function OpsDashboardModule({
  salesTickets = [],
  products = [],
  repairRecords = [],
  expenses = [],
  cortesX = []
}: Props) {
  const [days, setDays] = useState<OpsRange>(14);
  const [branch, setBranch] = useState<BranchFilter>('all');
  const [rhythm, setRhythm] = useState<'day' | 'pulse'>('day');
  const [desk, setDesk] = useState<'duel' | 'products'>('duel');
  const [stockTab, setStockTab] = useState<'low' | 'dead'>('low');
  const [toast, setToast] = useState('');
  const snap = useMemo(
    () => buildOpsSnapshot({ tickets: salesTickets, products, repairs: repairRecords, expenses, cortes: cortesX, days, branch }),
    [salesTickets, products, repairRecords, expenses, cortesX, days, branch]
  );
  const deskTab = branch === 'all' ? desk : 'products';
  const maxCashier = snap.cashiers[0]?.total || 1;
  const maxProduct = snap.topProducts[0]?.total || 1;
  const payTotal = snap.payments.reduce((sum, row) => sum + row.total, 0) || 1;
  const crossTotal = snap.singleCount + snap.multiCount || 1;

  const copyRestock = async () => {
    const lines = snap.lowStock.map((row) => {
      const where = [
        branch !== 'b-huatabampo' ? `Matriz ${row.matriz}` : '',
        branch !== 'b-matriz' ? `Huatabampo ${row.huatabampo}` : ''
      ].filter(Boolean).join(', ');
      return `- ${row.name}: ${where}`;
    });
    try {
      await navigator.clipboard.writeText(['Resurtido CREDI CEL', ...lines].join('\n'));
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
          <p className="text-xs text-slate-500">Ventas, caja y operación. Navojoa no entra.</p>
        </div>
        <div className="flex flex-col sm:flex-row gap-2">
          <div className="flex rounded-xl bg-white border border-slate-200 p-1">
            {([1, 7, 14, 30] as OpsRange[]).map((option) => (
              <button key={option} type="button" onClick={() => setDays(option)} className={chip(days === option)}>
                {option === 1 ? 'Hoy' : `${option}d`}
              </button>
            ))}
          </div>
          <div className="flex rounded-xl bg-white border border-slate-200 p-1">
            {([
              ['all', 'Ambas (Matriz + Huatabampo)'],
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
          {snap.cashGap !== 0 && <FocusChip label={`Efectivo ${pesos(snap.cashGap)}`} onClick={() => jump('cortes')} />}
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
          label="Flujo neto"
          value={pesos(snap.netTotal)}
          delta={snap.netDelta}
          spark={snap.netSpark}
          lines={[`Gastado ${pesos(snap.expenseTotal)}`, `Gastos ${pct(snap.expenseRatio)} de las ventas`]}
          bar={snap.expenseRatio}
        />
        <Kpi
          id="cortes"
          label="Cortes y efectivo"
          value={pesos(snap.auditGap)}
          valueClass={Math.abs(snap.auditGap) >= 1 ? 'text-rose-700' : undefined}
          delta={snap.gapDelta}
          spark={snap.gapSpark}
          lines={[
            `Tickets ${pesos(snap.ticketCash)} − gastos ${pesos(snap.cashExpenseTotal)}`,
            `Cortes declaran ${pesos(snap.declaredCashNet)}`,
            `${snap.corteCount} cortes · ${snap.balancedCortes} cuadraron${snap.cashGap !== 0 ? ` · arqueo ${pesos(snap.cashGap)}` : ''}`
          ]}
        />
        <Kpi
          label="Capital en operación"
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

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-2">
        <section className="xl:col-span-8 bg-white border border-slate-200 rounded-2xl p-3">
          <div className="flex items-center justify-between gap-2 mb-2">
            <h2 className="text-sm font-semibold">{rhythm === 'day' ? 'Ventas por día' : 'Pulso horario'}</h2>
            <div className="flex rounded-lg bg-slate-100 p-0.5">
              <button type="button" onClick={() => setRhythm('day')} className={chip(rhythm === 'day')}>Ventas por día</button>
              <button type="button" onClick={() => setRhythm('pulse')} className={chip(rhythm === 'pulse')}>Pulso horario</button>
            </div>
          </div>
          {rhythm === 'day' ? (
            <>
              <p className="text-[11px] text-slate-500 mb-1">Promedio diario {pesos(snap.dayAverage)}</p>
              <DayChart points={snap.dayPoints} average={snap.dayAverage} />
            </>
          ) : (
            <PulseView sides={snap.pulse} />
          )}
        </section>

        <section className="xl:col-span-4 bg-white border border-slate-200 rounded-2xl p-3 flex flex-col gap-4">
          <div>
            <h2 className="text-sm font-semibold">Venta cruzada</h2>
            <p className="text-[11px] text-slate-500 mt-0.5">Un renglón contra dos o más en el mismo ticket.</p>
            <div className="mt-2 flex h-3 overflow-hidden rounded-full bg-slate-100">
              <div className="bg-slate-900" style={{ width: `${(snap.singleCount / crossTotal) * 100}%` }} />
              <div className="bg-sky-600" style={{ width: `${(snap.multiCount / crossTotal) * 100}%` }} />
            </div>
            <ul className="mt-2 space-y-1 text-xs">
              <li className="flex justify-between gap-2"><span>1 artículo · {snap.singleCount}</span><span className="font-semibold">{pesos(snap.singleAverage)}</span></li>
              <li className="flex justify-between gap-2"><span>2+ artículos · {snap.multiCount}</span><span className="font-semibold">{pesos(snap.multiAverage)}</span></li>
            </ul>
          </div>
          <div>
            <h2 className="text-sm font-semibold">Cómo pagan</h2>
            <div className="mt-2 flex h-3 overflow-hidden rounded-full bg-slate-100">
              {snap.payments.map((row, index) => (
                <div key={row.name} style={{ width: `${(row.total / payTotal) * 100}%`, background: PAY_COLORS[index % PAY_COLORS.length] }} />
              ))}
            </div>
            <ul className="mt-2 space-y-1">
              {snap.payments.map((row, index) => (
                <li key={row.name} className="flex justify-between gap-2 text-xs">
                  <span><i className="inline-block w-2 h-2 rounded-full mr-1" style={{ background: PAY_COLORS[index % PAY_COLORS.length] }} />{row.name}</span>
                  <span className="font-semibold">{pesos(row.total)}</span>
                </li>
              ))}
              {snap.payments.length === 0 && <li className="text-xs text-slate-500">Sin cobros en el periodo.</li>}
            </ul>
          </div>
        </section>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-2">
        <section className="bg-white border border-slate-200 rounded-2xl p-3">
          <h2 className="text-sm font-semibold mb-2">Cajeros</h2>
          {snap.cashiers.length === 0 ? <p className="text-xs text-slate-500">Sin ventas en el periodo.</p> : (
            <ul className="space-y-2">
              {snap.cashiers.map((row) => (
                <li key={row.name}>
                  <div className="flex justify-between gap-2 text-xs">
                    <span className="truncate font-medium">{row.name}</span>
                    <span className="font-semibold shrink-0">{pesos(row.total)} · {row.qty} · prom. {pesos(row.extra || 0)} · cruce {pct(row.cross || 0)}</span>
                  </div>
                  <Bar width={row.total / maxCashier} />
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="bg-white border border-slate-200 rounded-2xl p-3">
          <div className="flex items-center justify-between gap-2 mb-2">
            <h2 className="text-sm font-semibold">{deskTab === 'duel' ? 'Matriz vs. Huatabampo' : 'Top productos'}</h2>
            {branch === 'all' && (
              <div className="flex rounded-lg bg-slate-100 p-0.5">
                <button type="button" onClick={() => setDesk('duel')} className={chip(desk === 'duel')}>Sucursales</button>
                <button type="button" onClick={() => setDesk('products')} className={chip(desk === 'products')}>Productos</button>
              </div>
            )}
          </div>
          {deskTab === 'duel' ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {snap.duel.map((side) => (
                <article key={side.name}>
                  <h3 className="text-sm font-semibold">{side.name}</h3>
                  <Meter label="Ventas" value={pesos(side.sales)} width={side.sales / Math.max(1, ...snap.duel.map((row) => row.sales))} />
                  <Meter label="Tickets" value={String(side.tickets)} width={side.tickets / Math.max(1, ...snap.duel.map((row) => row.tickets))} />
                  <Meter label="Ticket promedio" value={pesos(side.average)} width={side.average / Math.max(1, ...snap.duel.map((row) => row.average))} />
                  <Meter label="Cortes cuadrados" value={`${side.balancedCortes}/${side.cortes}`} width={side.cortes ? side.balancedCortes / side.cortes : 0} />
                </article>
              ))}
            </div>
          ) : snap.topProducts.length === 0 ? (
            <p className="text-xs text-slate-500">Sin productos de anaquel en el periodo.</p>
          ) : (
            <ul className="space-y-2 max-h-72 overflow-y-auto">
              {snap.topProducts.map((row) => (
                <li key={row.name}>
                  <div className="flex justify-between gap-2 text-xs"><span className="truncate">{row.name}</span><span className="font-semibold">{pesos(row.total)} · {row.qty}</span></div>
                  <Bar width={row.total / maxProduct} />
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-2">
        <section id="taller" className="bg-white border border-slate-200 rounded-2xl p-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold">Taller</h2>
              <p className="text-xs text-slate-600 mt-0.5">Entraron {snap.repairsIn} · Salieron {snap.repairsOut}</p>
            </div>
            <span className={`text-[11px] font-semibold px-2 py-1 rounded-full ${snap.queueDelta > 0 ? 'bg-rose-100 text-rose-800' : snap.queueDelta < 0 ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-600'}`}>
              {snap.queueDelta > 0 ? `Cola +${snap.queueDelta}` : snap.queueDelta < 0 ? `Cola ${snap.queueDelta}` : 'Cola igual'}
            </span>
          </div>
          <h3 className="mt-3 text-[11px] font-semibold uppercase tracking-wide text-slate-500">Con 3 días o más</h3>
          {snap.oldRepairs.length === 0 ? <p className="mt-2 text-xs text-slate-500">Nada atrasado en lo cargado.</p> : (
            <ul className="mt-1 divide-y divide-slate-100 max-h-80 overflow-y-auto">
              {snap.oldRepairs.map((row) => (
                <li key={row.folio} className="py-2 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium truncate">{row.model}</p>
                    <p className="text-[11px] text-slate-500 truncate">{row.client} · {row.branch} · {row.folio}</p>
                  </div>
                  <div className="text-right shrink-0">
                    <span className={`text-[11px] font-semibold px-1.5 py-0.5 rounded-md ${row.days >= 6 ? 'bg-rose-100 text-rose-800' : 'bg-amber-100 text-amber-800'}`}>{row.days} días</span>
                    <p className="text-xs font-semibold mt-1">{pesos(row.pending)}</p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section id="accesorios" className="bg-white border border-slate-200 rounded-2xl p-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex rounded-lg bg-slate-100 p-0.5">
              <button type="button" onClick={() => setStockTab('low')} className={chip(stockTab === 'low')}>Accesorios bajos</button>
              <button type="button" onClick={() => setStockTab('dead')} className={chip(stockTab === 'dead')}>Capital dormido</button>
            </div>
            {stockTab === 'low' && (
              <button type="button" onClick={() => void copyRestock()} disabled={snap.lowStock.length === 0} className="text-[11px] font-semibold px-2 py-1 rounded-lg bg-slate-900 text-white disabled:opacity-40 cursor-pointer">
                Copiar resurtido
              </button>
            )}
          </div>
          {stockTab === 'low' ? (
            snap.lowStock.length === 0 ? <p className="mt-2 text-xs text-slate-500">Ningún accesorio está en 4 piezas o menos.</p> : (
              <ul className="mt-2 space-y-2 max-h-80 overflow-y-auto">
                {snap.lowStock.map((row) => (
                  <li key={row.name}>
                    <div className="flex justify-between text-xs"><span className="truncate">{row.name}</span><span className="font-semibold">{row.total}</span></div>
                    <div className="mt-1 h-1.5 rounded-full bg-slate-100"><div className="h-1.5 rounded-full bg-rose-500" style={{ width: `${Math.max(6, Math.min(100, (row.total / 4) * 100))}%` }} /></div>
                  </li>
                ))}
              </ul>
            )
          ) : snap.dormant.length === 0 ? (
            <p className="mt-2 text-xs text-slate-500">Todo lo que hay en anaquel se vendió en el periodo.</p>
          ) : (
            <ul className="mt-2 divide-y divide-slate-100 max-h-80 overflow-y-auto">
              {snap.dormant.map((row) => (
                <li key={`${row.kind}-${row.name}`} className="py-2 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium truncate">{row.name}</p>
                    <p className="text-[11px] text-slate-500 truncate">{row.kind} · {row.where}</p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="text-xs font-semibold">{row.units} pz</p>
                    <p className="text-[11px] text-slate-500">{row.value ? pesos(row.value) : 'Sin precio'}</p>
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

function Bar({ width }: { width: number }) {
  return (
    <div className="mt-1 h-1.5 rounded-full bg-slate-100">
      <div className="h-1.5 rounded-full bg-slate-900" style={{ width: `${Math.max(0, Math.min(1, width)) * 100}%` }} />
    </div>
  );
}

function Meter({ label, value, width }: { label: string; value: string; width: number }) {
  return (
    <div className="mt-2">
      <div className="flex justify-between text-xs"><span className="text-slate-500">{label}</span><span className="font-semibold">{value}</span></div>
      <Bar width={width} />
    </div>
  );
}

function Kpi({
  id, label, value, valueClass, delta, deltaHint, spark, lines, bar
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
      {lines.map((line) => <p key={line} className="text-[11px] text-slate-500 mt-0.5">{line}</p>)}
      {bar !== undefined && (
        <div className="mt-2 h-1.5 rounded-full bg-slate-100">
          <div className="h-1.5 rounded-full bg-slate-900" style={{ width: `${Math.min(100, Math.max(0, bar * 100))}%` }} />
        </div>
      )}
    </article>
  );
}

function Sparkline({ values }: { values: number[] }) {
  const max = Math.max(1, ...values.map((value) => Math.abs(value)));
  const width = 120;
  const height = 28;
  const step = values.length > 1 ? width / (values.length - 1) : width;
  const d = values.map((value, index) => `${index === 0 ? 'M' : 'L'} ${index * step} ${height / 2 - (value / max) * (height / 2 - 2)}`).join(' ');
  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-7 mt-1">
      <path d={d || `M 0 ${height / 2}`} fill="none" stroke="#0f172a" strokeWidth="1.5" />
    </svg>
  );
}

function DayChart({ points, average }: { points: { label: string; total: number; tickets: number; expenses: number }[]; average: number }) {
  const [active, setActive] = useState(Math.max(0, points.length - 1));
  const max = Math.max(average, ...points.map((row) => row.total), 1);
  const width = 640;
  const height = 180;
  const step = points.length > 1 ? width / (points.length - 1) : width;
  const y = (value: number) => height - 16 - (value / max) * (height - 28);
  const line = points.map((row, index) => `${index === 0 ? 'M' : 'L'} ${index * step} ${y(row.total)}`).join(' ');
  const current = points[active] || points[0];
  return (
    <div>
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-44">
        <line x1="0" x2={width} y1={y(average)} y2={y(average)} stroke="#94a3b8" strokeDasharray="4 4" />
        <path d={line} fill="none" stroke="#0f172a" strokeWidth="2" />
        {points.map((row, index) => (
          <circle key={`${row.label}-${index}`} cx={index * step} cy={y(row.total)} r={active === index ? 4 : 2.5} fill="#0f172a" onMouseEnter={() => setActive(index)} onClick={() => setActive(index)} />
        ))}
      </svg>
      {current && <p className="text-xs text-slate-600">{current.label}: {pesos(current.total)} · {current.tickets} tickets · gastos {pesos(current.expenses)}</p>}
    </div>
  );
}

function PulseView({ sides }: { sides: PulseSide[] }) {
  if (sides.every((side) => side.tickets === 0)) {
    return <p className="text-xs text-slate-500">Sin tickets en el horario de este periodo.</p>;
  }
  return (
    <div className="space-y-4">
      {sides.map((side) => {
        const max = Math.max(1, ...side.hours.map((row) => row.tickets));
        return (
          <article key={side.name}>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="text-sm font-semibold">{side.name}</h3>
              <p className="text-[11px] text-slate-500">Abre {side.open} · cierra {side.close} · {side.tickets} tickets</p>
            </div>
            <div className="mt-2 flex items-end gap-1 h-24">
              {side.hours.map((row) => (
                <div key={row.label} className="flex-1 flex flex-col items-center justify-end h-full gap-1" title={`${row.label} · ${row.tickets}`}>
                  <div className={`w-full rounded-sm ${row.tickets ? 'bg-slate-900' : 'bg-rose-200'}`} style={{ height: row.tickets ? `${Math.max(8, (row.tickets / max) * 100)}%` : '6px' }} />
                  <span className="text-[9px] text-slate-400">{row.label.slice(0, 2)}</span>
                </div>
              ))}
            </div>
            <p className="mt-1 text-xs text-slate-600">Pico {side.peak}. Horas muertas: {side.dead}.</p>
          </article>
        );
      })}
    </div>
  );
}
