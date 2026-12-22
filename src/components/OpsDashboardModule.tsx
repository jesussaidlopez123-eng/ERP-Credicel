import { useEffect, useMemo, useState } from 'react';
import type { SaleTicket } from '../types';
import { buildTableroEquipment, tableroRangeBounds, type TableroRange } from '../lib/opsDashboard';

type Props = {
  salesTickets?: SaleTicket[];
  onEnsureRange?: (from: string, to: string) => void | Promise<void>;
  rangeBusy?: boolean;
};

const RANGES: { id: TableroRange; label: string }[] = [
  { id: 'today', label: 'Hoy' },
  { id: 'week', label: '7 días' },
  { id: 'month', label: 'Este mes' }
];

export default function OpsDashboardModule({ salesTickets = [], onEnsureRange, rangeBusy = false }: Props) {
  const [range, setRange] = useState<TableroRange>('today');
  const bounds = useMemo(() => tableroRangeBounds(range), [range]);
  const board = useMemo(
    () => buildTableroEquipment({ tickets: salesTickets, range }),
    [salesTickets, range]
  );

  useEffect(() => {
    if (!onEnsureRange) return;
    void onEnsureRange(bounds.from, bounds.to);
  }, [onEnsureRange, bounds.from, bounds.to]);

  return (
    <div className="h-full overflow-y-auto bg-[#f6f7f9] p-3 sm:p-5 text-slate-900 [font-variant-numeric:tabular-nums]">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">Tablero</h1>
          <p className="text-xs text-slate-500">Equipos vendidos en Huatabampo y Matriz.</p>
        </div>
        <div className="flex rounded-xl bg-white border border-slate-200 p-1 self-start">
          {RANGES.map((option) => (
            <button
              key={option.id}
              type="button"
              onClick={() => setRange(option.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg ${
                range === option.id ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-50'
              }`}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>

      <section className="mt-4 rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between gap-3">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-500">Equipos vendidos</p>
            <p className="text-xs text-slate-500 mt-0.5">{board.label}</p>
          </div>
          <p className="text-2xl font-semibold tabular-nums">{board.total}</p>
        </div>

        {rangeBusy && (
          <p className="px-4 py-2 text-xs text-slate-500 border-b border-slate-100">Cargando ventas del periodo…</p>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-slate-100">
          {board.branches.map((branch) => (
            <div key={branch.id} className="p-4">
              <div className="flex items-end justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold">{branch.name}</p>
                  <p className="text-[11px] text-slate-500">{branch.shortName}</p>
                </div>
                <p className="text-4xl font-semibold tracking-tight">{branch.total}</p>
              </div>
              <p className="mt-2 text-xs text-slate-500">
                {branch.total === 0
                  ? 'Sin equipos vendidos'
                  : `${branch.contado} de contado · ${branch.credito} a crédito`}
              </p>

              {branch.sales.length > 0 && (
                <ul className="mt-3 space-y-2">
                  {branch.sales.map((sale) => (
                    <li key={sale.id} className="rounded-xl bg-slate-50 px-3 py-2">
                      <div className="flex items-start justify-between gap-2">
                        <p className="text-sm font-medium leading-snug">{sale.model}</p>
                        <span className="shrink-0 text-[11px] text-slate-500">
                          {sale.saleKind === 'credito' ? 'Crédito' : 'Contado'}
                        </span>
                      </div>
                      <p className="mt-0.5 text-[11px] text-slate-500">
                        {sale.imei ? `IMEI ${sale.imei}` : 'Sin IMEI'}
                        {' · '}
                        {sale.folio}
                        {' · '}
                        {sale.timeLabel}
                        {' · '}
                        {sale.operatorName}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
