import { useMemo, useState } from 'react';
import {
  CreditCard,
  ExternalLink,
  Gift,
  Images,
  KeyRound,
  LayoutDashboard,
  ScanLine,
  UserPlus,
  Users
} from 'lucide-react';
import type { Operator } from '../types';
import {
  LOYALTY_WINDOW_NAME,
  loyaltyAppUrl,
  loyaltyFunctionsForRole,
  loyaltyHomePathForRole,
  loyaltyPathForRole,
  type LoyaltyFunctionId
} from '../lib/loyaltyApp';
import { roleLabel } from '../lib/roles';

const ICONS: Record<LoyaltyFunctionId, typeof UserPlus> = {
  evidencias: Images,
  alta: UserPlus,
  asistencia: ScanLine,
  tablero: LayoutDashboard,
  registro: Users,
  regalos: Gift,
  usuarios: KeyRound,
  impresion: CreditCard
};

function openLoyaltyWindow(path: string): boolean {
  const opened = window.open(loyaltyAppUrl(path), LOYALTY_WINDOW_NAME);
  if (opened) {
    opened.focus();
    return true;
  }
  return false;
}

export default function LoyaltyModule({ currentOperator }: { currentOperator: Operator }) {
  const [blockedPath, setBlockedPath] = useState<string | null>(null);
  const [denied, setDenied] = useState(false);
  const functions = useMemo(
    () => loyaltyFunctionsForRole(currentOperator.role),
    [currentOperator.role]
  );
  const homePath = loyaltyHomePathForRole(currentOperator.role);
  const roleText = roleLabel(currentOperator.role);

  const openPath = (path: string) => {
    const allowed = loyaltyPathForRole(currentOperator.role, path);
    if (!allowed) {
      setDenied(true);
      setBlockedPath(null);
      return;
    }
    setDenied(false);
    const ok = openLoyaltyWindow(allowed);
    setBlockedPath(ok ? null : allowed);
  };

  return (
    <div className="h-full overflow-y-auto bg-[#f6f7f9] p-3 sm:p-5 text-slate-900">
      <div className="max-w-5xl mx-auto space-y-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[#0047AB]">
            Programa de fidelidad
          </p>
          <h1 className="mt-1 text-lg font-semibold tracking-tight">Fidelidad y control de abonos</h1>
          <p className="mt-2 text-sm text-slate-600 leading-relaxed">
            Este módulo abre el programa de fidelidad que ya está en marcha. Los clientes, abonos y
            tarjetas siguen viviendo ahí: lo que captures aquí se ve también en
            programa-fidelidad, y al revés. CREDICEL no guarda otra copia y no borra datos.
          </p>
          <p className="mt-2 text-sm text-slate-600 leading-relaxed">
            Entra con tu usuario de Fidelidad. Es un acceso distinto al de esta caja.
            Ahora estás como {roleText} en CREDICEL.
            {roleText === 'Cajero'
              ? ' Aquí ves Evidencias, Alta y Recepción de abono.'
              : ' Aquí ves Tablero, Registro, Regalos, Usuarios e Impresión y diseños.'}
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => openPath('/login')}
              className="inline-flex items-center gap-2 rounded-lg bg-[#0047AB] px-3 py-2 text-sm font-semibold text-white hover:bg-[#003a8c] cursor-pointer"
            >
              <ExternalLink className="w-4 h-4" />
              Abrir Fidelidad
            </button>
            <button
              type="button"
              onClick={() => openPath(homePath)}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              programa-fidelidad.vercel.app
            </button>
          </div>
          {denied && (
            <p className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-900">
              Esta pantalla no está disponible para tu usuario de CREDICEL.
            </p>
          )}
          {blockedPath && (
            <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
              El navegador bloqueó la ventana. Abre este enlace:{' '}
              <a
                className="font-semibold underline"
                href={loyaltyAppUrl(blockedPath)}
                target="_blank"
                rel="noreferrer"
              >
                {loyaltyAppUrl(blockedPath)}
              </a>
            </p>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {functions.map((item) => {
            const Icon = ICONS[item.id];
            return (
              <article
                key={item.id}
                className="rounded-2xl border border-slate-200 bg-white p-4 flex flex-col"
              >
                <div className="flex items-start gap-3">
                  <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#0047AB]/10 text-[#0047AB]">
                    <Icon className="w-4 h-4" />
                  </span>
                  <div className="min-w-0">
                    <h2 className="text-sm font-semibold text-slate-900">{item.label}</h2>
                    <p className="text-[11px] text-slate-500">{item.who}</p>
                  </div>
                </div>
                <p className="mt-3 text-sm text-slate-600">{item.summary}</p>
                <ul className="mt-2 space-y-1 text-xs text-slate-500 list-disc pl-4">
                  {item.details.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
                <button
                  type="button"
                  onClick={() => openPath(item.path)}
                  className="mt-4 inline-flex items-center justify-center gap-2 rounded-lg bg-[#0047AB] px-3 py-2 text-sm font-semibold text-white hover:bg-[#003a8c] cursor-pointer"
                >
                  <ExternalLink className="w-4 h-4" />
                  Abrir {item.label}
                </button>
              </article>
            );
          })}
        </div>
      </div>
    </div>
  );
}
