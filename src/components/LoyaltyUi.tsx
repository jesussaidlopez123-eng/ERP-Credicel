import { useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { safeDateIsoKey } from '../lib/dateUtils';
import { code128Bars } from '../lib/loyaltyCardPrint';
import { activeGiftTiers, nextGiftThreshold, type LoyaltyCustomer, type LoyaltySettings } from '../lib/loyaltyRules';
import LoyaltyCameraCapture from './LoyaltyCameraCapture';

export const pesos = (value: number) => new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(value || 0);

export function loyaltyDay(iso?: string | null): string {
  const key = safeDateIsoKey(iso);
  if (!key) return '—';
  const [year, month, day] = key.split('-');
  return `${day}/${month}/${year}`;
}

export function loyaltyTime(iso?: string | null): string {
  const date = new Date(iso || '');
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('es-MX', { timeZone: 'America/Hermosillo', timeStyle: 'short' }).format(date);
}

export function LoyaltyDialog({
  title,
  onClose,
  children,
  wide = false
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
}) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !document.querySelector('[data-loyalty-overlay]')) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return createPortal(
    <div className="fixed inset-0 z-[70] flex items-start justify-center overflow-y-auto bg-slate-900/50 p-3 sm:items-center" role="dialog" aria-label={title}>
      <div className={`w-full ${wide ? 'max-w-3xl' : 'max-w-lg'} space-y-3 rounded-2xl bg-white p-4 text-slate-900 shadow-xl`}>
        <div className="flex items-start justify-between gap-3">
          <h2 className="text-base font-semibold">{title}</h2>
          <button type="button" onClick={onClose} className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs">
            Cerrar
          </button>
        </div>
        {children}
      </div>
    </div>,
    document.body
  );
}

export function PhotoViewer({ src, title, onClose }: { src: string; title: string; onClose: () => void }) {
  return createPortal(
    <div data-loyalty-overlay className="fixed inset-0 z-[80] flex flex-col bg-slate-950/90 p-4" role="dialog" aria-label={title}>
      <div className="flex items-center justify-between gap-3 pb-3 text-white">
        <p className="text-sm font-semibold">{title}</p>
        <button type="button" onClick={onClose} className="rounded-lg bg-white px-3 py-1.5 text-xs text-slate-900">
          Cerrar
        </button>
      </div>
      <img src={src} alt={title} className="min-h-0 flex-1 object-contain" />
    </div>,
    document.body
  );
}

export function StreakPips({ streak, settings }: { streak: number; settings: LoyaltySettings }) {
  const total = Math.max(1, nextGiftThreshold(streak, settings) ?? Math.max(streak, 5));
  const prizes = new Set(activeGiftTiers(settings).map((tier) => tier.marksRequired));
  return (
    <div className="flex flex-wrap gap-1.5" aria-label={`Racha ${streak} de ${total}`}>
      {Array.from({ length: Math.min(total, 40) }, (_, index) => {
        const mark = index + 1;
        const filled = mark <= streak;
        return (
          <span
            key={mark}
            title={prizes.has(mark) ? 'Marca con regalo' : undefined}
            className={`inline-flex h-7 w-7 items-center justify-center rounded-full border-2 text-[11px] font-bold ${
              filled
                ? 'border-[#0045A5] bg-[#0045A5] text-white'
                : prizes.has(mark)
                  ? 'border-amber-400 bg-amber-50 text-amber-800'
                  : 'border-dashed border-slate-300 text-slate-400'
            }`}
          >
            {mark}
          </span>
        );
      })}
    </div>
  );
}

/** Foto con vista previa antes de guardarla. */
export function RewardPhotoPicker({ label, onSave }: { label: string; onSave: (photo: string) => Promise<void> }) {
  const [photo, setPhoto] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const save = async () => {
    setSaving(true);
    setError('');
    try {
      await onSave(photo);
      setPhoto('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo subir la foto.');
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="space-y-2">
      {photo && <img src={photo} alt="Vista previa de la foto" className="max-h-56 rounded-xl border border-slate-200 object-contain" />}
      {!saving && (
        <LoyaltyCameraCapture
          label={photo ? 'Cambiar la foto' : label}
          onPhoto={(next) => {
            setPhoto(next);
            setError('');
          }}
          onError={setError}
        />
      )}
      {photo && (
        <div className="flex gap-2">
          <button type="button" disabled={saving} onClick={() => void save()} className="rounded-lg bg-emerald-700 px-3 py-2 text-xs font-medium text-white disabled:opacity-50">
            {saving ? 'Subiendo…' : 'Subir foto'}
          </button>
          {!saving && (
            <button type="button" onClick={() => setPhoto('')} className="rounded-lg border border-slate-300 px-3 py-2 text-xs">
              Descartar
            </button>
          )}
        </div>
      )}
      {error && <p className="text-xs text-rose-700">{error}</p>}
    </div>
  );
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
}

function barcodeSvg(code: string) {
  const { modules, bars } = code128Bars(code);
  const rects = bars.map(([x, w]) => `<rect x="${x}" y="0" width="${w}" height="40"/>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-10 0 ${modules + 20} 40" preserveAspectRatio="none" shape-rendering="crispEdges">${rects}</svg>`;
}

export function CustomerCardDialog({ customer, onClose }: { customer: LoyaltyCustomer; onClose: () => void }) {
  const [error, setError] = useState('');
  const { modules, bars } = code128Bars(customer.barcodeId);
  const print = () => {
    const popup = window.open('', '_blank', 'width=600,height=500');
    if (!popup) {
      setError('El navegador bloqueó la ventana de impresión.');
      return;
    }
    popup.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(customer.barcodeId)}</title><style>
      @page{margin:10mm}
      body{font-family:Arial,Helvetica,sans-serif;margin:0}
      .card{width:85.6mm;height:53.98mm;box-sizing:border-box;border:0.4mm solid #0045A5;border-radius:3mm;padding:4mm;display:flex;flex-direction:column;justify-content:space-between}
      .brand{color:#0045A5;font-weight:700;font-size:11pt}
      .name{font-weight:700;font-size:10pt;margin-top:1mm}
      svg{width:100%;height:14mm;display:block}
      .code{text-align:center;font-weight:700;font-size:9pt;margin-top:1mm}
    </style></head><body><div class="card"><div><div class="brand">CREDICEL · Fidelidad</div><div class="name">${escapeHtml(customer.fullName)}</div></div>
    <div>${barcodeSvg(customer.barcodeId)}<div class="code">${escapeHtml(customer.barcodeId)}</div></div></div>
    <script>window.onload=function(){window.print()}</script></body></html>`);
    popup.document.close();
  };
  return (
    <LoyaltyDialog title="Tarjeta del cliente" onClose={onClose}>
      <div className="mx-auto flex aspect-[85.6/53.98] w-full max-w-sm flex-col justify-between rounded-xl border-2 border-[#0045A5] bg-white p-4">
        <div>
          <p className="text-sm font-bold text-[#0045A5]">CREDICEL · Fidelidad</p>
          <p className="text-base font-semibold leading-tight">{customer.fullName}</p>
        </div>
        <div>
          <svg viewBox={`-10 0 ${modules + 20} 40`} preserveAspectRatio="none" shapeRendering="crispEdges" className="block h-16 w-full" role="img" aria-label={customer.barcodeId}>
            {bars.map(([x, w]) => (
              <rect key={x} x={x} y={0} width={w} height={40} />
            ))}
          </svg>
          <p className="mt-1 text-center text-xs font-bold">{customer.barcodeId}</p>
        </div>
      </div>
      <p className="text-center text-xs text-slate-500">Racha actual: {customer.currentStreak || 0}</p>
      {error && <p className="text-xs text-rose-700">{error}</p>}
      <button type="button" onClick={print} className="w-full rounded-lg bg-slate-900 px-3 py-2 text-sm text-white">
        Imprimir tarjeta
      </button>
    </LoyaltyDialog>
  );
}
