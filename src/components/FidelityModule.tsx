import { FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import JsBarcode from 'jsbarcode';
import type { Branch, Operator } from '../types';
import { normalizeRole } from '../lib/roles';
import { parseLoyaltyBarcode } from '../lib/loyaltyBarcode';
import LoyaltyCameraCapture from './LoyaltyCameraCapture';
import PayJoyPanel from './PayJoyPanel';
import {
  defaultLoyaltySettings,
  delayedWeeks,
  evaluatePunctuality,
  nextGiftThreshold,
  punctualityLabel,
  type LoyaltyCustomer,
  type LoyaltyGiftTier,
  type LoyaltyPlatform,
  type LoyaltyReward,
  type LoyaltySettings
} from '../lib/loyaltyRules';
import { loyaltyCustomersFromSheet, loyaltyPlaceFromAlta } from '../lib/loyaltyImport';
import {
  assignLoyaltyCardCode,
  createLoyaltyCustomer,
  fetchLoyaltyCustomers,
  importLoyaltyCustomers,
  registerLoyaltyAttendance,
  reserveLoyaltyCardCodes,
  saveLoyaltyRewardPhoto,
  saveLoyaltySettings,
  subscribeLoyaltyCustomers,
  subscribeLoyaltyRewards,
  subscribeLoyaltySettings
} from '../lib/loyaltyStore';
import { parseSpreadsheetTable } from '../lib/xlsxRead';
import { downloadXlsx } from '../lib/xlsxMinimal';
import { safeDateIsoKey, todayCashDateKey } from '../lib/dateUtils';

type Tab = 'recepcion' | 'alta' | 'evidencias' | 'registro' | 'regalos' | 'tarjetas' | 'payjoy';

type Props = {
  currentBranch: Branch;
  currentOperator: Operator;
};

const pesos = (value: number) =>
  new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(value || 0);

export default function FidelityModule({ currentBranch, currentOperator }: Props) {
  const isAdmin = normalizeRole(currentOperator.role) === 'admin';
  const [tab, setTab] = useState<Tab>('recepcion');
  const visibleTab: Tab = isAdmin || tab === 'recepcion' || tab === 'alta' || tab === 'evidencias' ? tab : 'recepcion';
  const [customers, setCustomers] = useState<LoyaltyCustomer[]>([]);
  const [rewards, setRewards] = useState<LoyaltyReward[]>([]);
  const [settings, setSettings] = useState<LoyaltySettings | null>(null);
  const [loadError, setLoadError] = useState('');

  useEffect(() => {
    const fail = (err: unknown) => {
      console.error('[Fidelidad]', err);
      setLoadError('No se pudo leer Fidelidad. Si acaba de publicarse, falta actualizar las reglas de la nube.');
    };
    const stopCustomers = subscribeLoyaltyCustomers(setCustomers, fail);
    const stopRewards = subscribeLoyaltyRewards(setRewards, fail);
    const stopSettings = subscribeLoyaltySettings(setSettings, (err) => {
      fail(err);
      setSettings(defaultLoyaltySettings());
    });
    return () => {
      stopCustomers();
      stopRewards();
      stopSettings();
    };
  }, []);

  const tabs: { id: Tab; label: string; admin?: boolean }[] = [
    { id: 'recepcion', label: 'Recepción de abono' },
    { id: 'alta', label: 'Alta' },
    { id: 'evidencias', label: 'Evidencias' },
    { id: 'registro', label: 'Registro', admin: true },
    { id: 'payjoy', label: 'PayJoy', admin: true },
    { id: 'regalos', label: 'Regalos', admin: true },
    { id: 'tarjetas', label: 'Tarjetas', admin: true }
  ];

  return (
    <div className="h-full overflow-y-auto bg-[#f6f7f9] text-slate-900">
      <div className="p-3 sm:p-5 space-y-3">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">Fidelidad</h1>
          <p className="text-xs text-slate-500">
            {isAdmin
              ? 'La venta a crédito da de alta la tarjeta con su código. Alta queda para ventas que se cobraron antes.'
              : 'La venta a crédito da de alta la tarjeta. Luego recepción y evidencias.'}
          </p>
        </div>
        <div className="flex gap-1 overflow-x-auto pb-1">
          {tabs
            .filter((item) => !item.admin || isAdmin)
            .map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`shrink-0 rounded-lg px-3 py-1.5 text-xs font-medium ${
                  visibleTab === item.id ? 'bg-slate-900 text-white' : 'bg-white border border-slate-200 text-slate-600'
                }`}
              >
                {item.label}
              </button>
            ))}
        </div>
        {loadError && <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">{loadError}</p>}
        {visibleTab === 'registro' && (
          <p className="text-xs text-slate-600">{customers.length} clientes en el registro</p>
        )}
        {!settings ? (
          <p className="text-sm text-slate-500">Cargando fidelidad…</p>
        ) : visibleTab === 'recepcion' ? (
          <ReceptionPanel
            customers={customers}
            settings={settings}
            rewards={rewards}
            branch={currentBranch}
            operator={currentOperator}
          />
        ) : visibleTab === 'alta' ? (
          <AltaPanel customers={customers} branch={currentBranch} operator={currentOperator} />
        ) : visibleTab === 'evidencias' ? (
          <EvidencePanel rewards={rewards} customers={customers} branch={currentBranch} />
        ) : visibleTab === 'registro' ? (
          <RegistroPanel customers={customers} rewards={rewards} settings={settings} loadError={loadError} onCustomers={setCustomers} />
        ) : visibleTab === 'payjoy' ? (
          <PayJoyPanel customers={customers} />
        ) : visibleTab === 'regalos' ? (
          <GiftsPanel settings={settings} />
        ) : (
          <CardsPanel />
        )}
      </div>
    </div>
  );
}

function ReceptionPanel({
  customers,
  settings,
  rewards,
  branch,
  operator
}: {
  customers: LoyaltyCustomer[];
  settings: LoyaltySettings;
  rewards: LoyaltyReward[];
  branch: Branch;
  operator: Operator;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState('');
  const [customer, setCustomer] = useState<LoyaltyCustomer | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [lateAsk, setLateAsk] = useState(false);
  const [dupAsk, setDupAsk] = useState(false);
  const [won, setWon] = useState<LoyaltyReward | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, [customer, won]);

  const live = customer ? customers.find((row) => row.barcodeId === customer.barcodeId) || customer : null;
  const punctuality = live ? evaluatePunctuality(new Date(), settings, live.lastPaymentAt || null) : null;

  const lookup = (raw: string) => {
    const parsed = parseLoyaltyBarcode(raw);
    if (parsed.ok === false) {
      setCustomer(null);
      setMessage(parsed.error);
      return;
    }
    const found = customers.find((row) => row.barcodeId === parsed.barcodeId);
    if (!found) {
      setCustomer(null);
      setMessage(`Código no registrado: no hay cliente con ${parsed.barcodeId}. Si la tarjeta es nueva, dala de alta.`);
      return;
    }
    setCustomer(found);
    setMessage('');
    setLateAsk(false);
    setDupAsk(false);
  };

  const mark = async (opts?: { lateDecision?: 'KEEP' | 'RESET'; allowDuplicateToday?: boolean }) => {
    if (!live || busy) return;
    setBusy(true);
    try {
      const result = await registerLoyaltyAttendance({
        barcodeId: live.barcodeId,
        lateDecision: opts?.lateDecision,
        allowDuplicateToday: opts?.allowDuplicateToday,
        operatorName: operator.name,
        branchId: branch.id,
        branchName: branch.name
      });
      if (result.ok === false) {
        setMessage(result.error);
        setLateAsk(Boolean(result.needsLateDecision));
        setDupAsk(Boolean(result.needsDuplicateConfirm));
        return;
      }
      setCustomer(result.customer);
      setMessage(result.notes);
      setLateAsk(false);
      setDupAsk(false);
      setDraft('');
      if (result.reward) setWon(result.reward);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'No se pudo registrar el abono.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          lookup(draft);
        }}
      >
        <label className="block text-xs font-medium text-slate-500">Escanea la tarjeta</label>
        <input
          ref={inputRef}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-3 text-lg font-mono"
          placeholder="CRD-000123"
          autoComplete="off"
        />
      </form>
      {message && <p className="text-sm text-slate-700">{message}</p>}
      {live && punctuality && (
        <div className="rounded-xl border border-slate-200 p-3 space-y-2">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-base font-semibold">{live.fullName}</p>
              <p className="text-xs text-slate-500 font-mono">{live.barcodeId}</p>
            </div>
            <p className="text-2xl font-semibold tabular-nums">{live.currentStreak}</p>
          </div>
          <p className="text-xs text-slate-600">
            {live.phone} · {live.platform} · {live.model} · IMEI {live.imei}
          </p>
          <p className="text-xs text-slate-600">
            Abono {pesos(live.installmentAmount)} · {live.paidInstallments} abonos · siguiente regalo en{' '}
            {nextGiftThreshold(live.currentStreak, settings) ?? '—'}
          </p>
          <p className={`text-xs font-medium ${punctuality.isOnTime ? 'text-emerald-700' : 'text-amber-800'}`}>
            {punctualityLabel(punctuality)}
          </p>
          {live.lastPaymentAt && (
            <p className="text-xs text-slate-500">
              Último abono {safeDateIsoKey(live.lastPaymentAt)} · {live.lastPaymentBy || 'Sin dato'}
            </p>
          )}
          {lateAsk ? (
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={busy} onClick={() => mark({ lateDecision: 'KEEP' })} className="rounded-lg bg-slate-900 px-3 py-2 text-xs text-white">
                Conservar racha
              </button>
              <button type="button" disabled={busy} onClick={() => mark({ lateDecision: 'RESET' })} className="rounded-lg border border-slate-300 px-3 py-2 text-xs">
                Reiniciar racha
              </button>
            </div>
          ) : dupAsk ? (
            <button type="button" disabled={busy} onClick={() => mark({ allowDuplicateToday: true, lateDecision: punctuality.isOnTime ? undefined : 'KEEP' })} className="rounded-lg bg-amber-700 px-3 py-2 text-xs text-white">
              Sí, registrar otro abono
            </button>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                if (window.confirm(`¿Confirmar abono de ${live.fullName}?`)) void mark();
              }}
              className="rounded-lg bg-slate-900 px-4 py-2 text-sm text-white disabled:opacity-50"
            >
              {busy ? 'Guardando…' : 'Marcar abono'}
            </button>
          )}
        </div>
      )}
      {won && (
        <WinPhoto
          reward={rewards.find((row) => row.id === won.id) || won}
          onClose={() => setWon(null)}
        />
      )}
    </section>
  );
}

function WinPhoto({ reward, onClose }: { reward: LoyaltyReward; onClose: () => void }) {
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const upload = async (photo: string) => {
    setSaving(true);
    setError('');
    try {
      await saveLoyaltyRewardPhoto(reward.id, photo);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo subir la foto.');
      setSaving(false);
    }
  };
  return (
    <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 space-y-2">
      <p className="text-sm font-semibold text-emerald-950">El cliente ganó</p>
      <p className="text-lg font-semibold">{reward.customerName}</p>
      <p className="text-sm">{reward.rewardName}</p>
      {saving ? (
        <p className="text-xs text-slate-600">Guardando la foto…</p>
      ) : (
        <LoyaltyCameraCapture label="Foto del premio" onPhoto={(photo) => void upload(photo)} onError={setError} />
      )}
      <button type="button" onClick={onClose} className="ml-2 text-xs underline">
        Subir después
      </button>
      {error && <p className="text-xs text-rose-700">{error}</p>}
    </div>
  );
}

function AltaPanel({
  customers,
  branch,
  operator
}: {
  customers: LoyaltyCustomer[];
  branch: Branch;
  operator: Operator;
}) {
  const pending = customers.filter((row) => row.cardPending && (branch.id === 'all' || row.branchId === branch.id || !row.branchId));
  const [selectedId, setSelectedId] = useState('');
  const [barcode, setBarcode] = useState('');
  const [manual, setManual] = useState(false);
  const [ready, setReady] = useState(false);
  const [form, setForm] = useState({
    fullName: '',
    phone: '',
    platform: 'PAYJOY' as LoyaltyPlatform,
    model: '',
    imei: '',
    tagCurp: '',
    installmentAmount: '',
    totalWeeks: ''
  });
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const selected = pending.find((row) => row.id === selectedId) || null;

  const assign = async (event: FormEvent) => {
    event.preventDefault();
    if (!selected) {
      setMessage('Elige la venta que todavía no tiene código.');
      return;
    }
    setBusy(true);
    try {
      const assigned = await assignLoyaltyCardCode(selected.id, barcode);
      setMessage(`Tarjeta ${assigned.barcodeId} ligada a ${assigned.fullName}.`);
      setSelectedId('');
      setBarcode('');
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'No se pudo asignar el código.');
    } finally {
      setBusy(false);
    }
  };

  const scan = (event: FormEvent) => {
    event.preventDefault();
    const parsed = parseLoyaltyBarcode(barcode);
    if (parsed.ok === false) {
      setMessage(parsed.error);
      return;
    }
    if (customers.some((row) => row.barcodeId === parsed.barcodeId)) {
      setMessage(`La tarjeta ${parsed.barcodeId} ya está dada de alta.`);
      return;
    }
    setBarcode(parsed.barcodeId);
    setReady(true);
    setMessage('');
  };

  const save = async (event: FormEvent) => {
    event.preventDefault();
    const amount = Number(form.installmentAmount);
    const weeks = Number(form.totalWeeks);
    if (!form.fullName.trim() || !form.phone.trim() || !form.model.trim() || !form.imei.trim() || !form.tagCurp.trim()) {
      setMessage('Completa nombre, número, modelo, IMEI y TAG/CURP.');
      return;
    }
    if (!(amount > 0) || !Number.isInteger(weeks) || weeks < 1) {
      setMessage('El monto de abono y las semanas totales son obligatorios.');
      return;
    }
    if (form.imei.replace(/\D/g, '').length !== 15 && !window.confirm('El IMEI no tiene 15 dígitos. ¿Guardar de todos modos?')) {
      return;
    }
    setBusy(true);
    try {
      const now = new Date().toISOString();
      await createLoyaltyCustomer({
        id: barcode,
        barcodeId: barcode,
        fullName: form.fullName.trim(),
        phone: form.phone.trim(),
        whatsapp: form.phone.trim(),
        platform: form.platform,
        model: form.model.trim(),
        imei: form.imei.trim(),
        tagCurp: form.tagCurp.trim(),
        installmentAmount: amount,
        totalWeeks: weeks,
        currentStreak: 0,
        paidInstallments: 0,
        status: 'activo',
        branchId: branch.id,
        branchName: branch.name,
        createdByName: operator.name,
        createdAt: now,
        updatedAt: now
      });
      setMessage(`Cliente dado de alta: ${barcode}`);
      setReady(false);
      setBarcode('');
      setForm({
        fullName: '',
        phone: '',
        platform: 'PAYJOY',
        model: '',
        imei: '',
        tagCurp: '',
        installmentAmount: '',
        totalWeeks: ''
      });
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'No se pudo guardar el alta.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
      <div className="space-y-2">
        <p className="text-sm font-medium">Ventas sin código de tarjeta</p>
        {pending.length === 0 ? (
          <p className="text-xs text-slate-500">No hay ventas de crédito esperando tarjeta. Al cobrar el enganche, la ficha aparece aquí.</p>
        ) : (
          <div className="space-y-1">
            {pending.map((row) => (
              <button
                key={row.id}
                type="button"
                onClick={() => {
                  setSelectedId(row.id);
                  setMessage('');
                }}
                className={`w-full rounded-xl border px-3 py-2 text-left text-xs ${selectedId === row.id ? 'border-slate-900 bg-slate-50' : 'border-slate-200'}`}
              >
                <span className="font-medium">{row.fullName}</span>
                <span className="block text-slate-500">
                  {row.whatsapp || row.phone} · {row.platform} · {row.model} · IMEI {row.imei}
                </span>
              </button>
            ))}
          </div>
        )}
        {selected && (
          <form onSubmit={(event) => void assign(event)} className="space-y-2">
            {selected.inePhotoDataUrl && (
              <img src={selected.inePhotoDataUrl} alt={`INE de ${selected.fullName}`} className="h-24 rounded-lg border border-slate-200 object-cover" />
            )}
            <label className="block text-xs font-medium text-slate-500">Escanea el código de la tarjeta</label>
            <input
              value={barcode}
              onChange={(event) => setBarcode(event.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-3 text-lg font-mono"
              placeholder="CRD-000123"
              autoFocus
            />
            <button type="submit" disabled={busy} className="rounded-lg bg-slate-900 px-3 py-2 text-xs text-white">
              {busy ? 'Guardando…' : 'Asignar código'}
            </button>
          </form>
        )}
      </div>
      <button type="button" onClick={() => setManual((value) => !value)} className="text-xs text-slate-500 underline">
        {manual ? 'Ocultar alta de una venta anterior' : 'Alta de una venta anterior, sin ficha'}
      </button>
      {manual && !ready ? (
        <form onSubmit={scan} className="space-y-2">
          <label className="block text-xs font-medium text-slate-500">Escanea la tarjeta nueva</label>
          <input
            value={barcode}
            onChange={(event) => setBarcode(event.target.value)}
            className="w-full rounded-xl border border-slate-300 px-3 py-3 text-lg font-mono"
            placeholder="CRD-000123"
            autoFocus
          />
          <button type="submit" className="rounded-lg bg-slate-900 px-3 py-2 text-xs text-white">
            Continuar
          </button>
        </form>
      ) : manual && ready ? (
        <form onSubmit={save} className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <p className="sm:col-span-2 text-sm font-mono">{barcode}</p>
          <Field label="Nombre" value={form.fullName} onChange={(fullName) => setForm({ ...form, fullName })} />
          <Field label="WhatsApp" value={form.phone} onChange={(phone) => setForm({ ...form, phone })} />
          <label className="text-xs text-slate-500">
            Plataforma
            <select
              value={form.platform}
              onChange={(event) => setForm({ ...form, platform: event.target.value as LoyaltyPlatform })}
              className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-2 text-sm text-slate-900"
            >
              <option value="PAYJOY">PAYJOY</option>
              <option value="KREDIYA">KREDIYA</option>
            </select>
          </label>
          <Field label="Modelo" value={form.model} onChange={(model) => setForm({ ...form, model })} />
          <Field label="IMEI" value={form.imei} onChange={(imei) => setForm({ ...form, imei })} />
          <Field label="TAG/CURP" value={form.tagCurp} onChange={(tagCurp) => setForm({ ...form, tagCurp })} />
          <Field label="Monto de abono" value={form.installmentAmount} onChange={(installmentAmount) => setForm({ ...form, installmentAmount })} />
          <Field label="Semanas totales" value={form.totalWeeks} onChange={(totalWeeks) => setForm({ ...form, totalWeeks })} />
          <div className="sm:col-span-2 flex gap-2">
            <button type="submit" disabled={busy} className="rounded-lg bg-slate-900 px-3 py-2 text-xs text-white">
              {busy ? 'Guardando…' : 'Guardar alta'}
            </button>
            <button type="button" onClick={() => setReady(false)} className="rounded-lg border border-slate-300 px-3 py-2 text-xs">
              Otra tarjeta
            </button>
          </div>
        </form>
      ) : null}
      {message && <p className="text-sm text-slate-700">{message}</p>}
    </section>
  );
}

function Field({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <label className="text-xs text-slate-500">
      {label}
      <input
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-2 text-sm text-slate-900"
      />
    </label>
  );
}

function EvidencePanel({
  rewards,
  customers,
  branch
}: {
  rewards: LoyaltyReward[];
  customers: LoyaltyCustomer[];
  branch: Branch;
}) {
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [savingId, setSavingId] = useState('');
  const [replacingId, setReplacingId] = useState('');
  const [viewing, setViewing] = useState<LoyaltyReward | null>(null);

  const visible = useMemo(() => {
    const branchOf = new Map(customers.map((row) => [row.barcodeId, row.branchId]));
    const needle = query.trim().toLowerCase();
    const parsed = parseLoyaltyBarcode(query);
    return rewards.filter((row) => {
      const rewardBranch = !row.branchId || row.branchId === 'all' ? branchOf.get(row.barcodeId) || row.branchId : row.branchId;
      if (branch.id !== 'all' && rewardBranch && rewardBranch !== 'all' && rewardBranch !== branch.id) return false;
      if (!needle) return true;
      if (parsed.ok && row.barcodeId === parsed.barcodeId) return true;
      return [row.customerName, row.barcodeId, row.rewardName].join(' ').toLowerCase().includes(needle);
    });
  }, [rewards, customers, branch.id, query]);

  const pending = visible
    .filter((row) => !row.photoDataUrl && row.status !== 'entregado')
    .sort((a, b) => (a.unlockedAt || '').localeCompare(b.unlockedAt || ''));
  const delivered = visible
    .filter((row) => Boolean(row.photoDataUrl))
    .sort((a, b) => (b.photoUploadedAt || b.unlockedAt || '').localeCompare(a.photoUploadedAt || a.unlockedAt || ''));

  const upload = async (reward: LoyaltyReward, photo: string) => {
    setSavingId(reward.id);
    setError('');
    setMessage('');
    try {
      await saveLoyaltyRewardPhoto(reward.id, photo);
      setReplacingId('');
      setMessage(`Evidencia guardada: ${reward.customerName} · ${reward.rewardName}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo subir la foto.');
    } finally {
      setSavingId('');
    }
  };

  return (
    <div className="space-y-3">
      <section className="rounded-2xl border border-slate-200 bg-white p-4 space-y-2">
        <h2 className="text-sm font-semibold">Evidencia de entrega de premios</h2>
        <p className="text-xs text-slate-500">
          Cuando un cliente gana un premio, aparece aquí para tomarle la foto de la entrega. Al guardar la foto, el premio queda entregado.
        </p>
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Escanea la tarjeta o busca al cliente"
          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          autoComplete="off"
        />
        {message && <p className="text-xs text-emerald-700">{message}</p>}
        {error && <p className="text-xs text-rose-700">{error}</p>}
      </section>

      <h3 className="text-xs font-semibold text-slate-600">Pendientes de foto ({pending.length})</h3>
      {pending.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-slate-300 bg-white p-4 text-sm text-slate-500">
          {query.trim()
            ? 'Ese cliente no tiene premios pendientes de foto.'
            : 'No hay premios pendientes de foto. Aparecerán aquí cuando un abono puntual desbloquee un premio.'}
        </p>
      ) : (
        pending.map((reward) => (
          <div key={reward.id} className="rounded-2xl border border-amber-200 bg-white p-4">
            <p className="text-sm font-semibold">{reward.customerName}</p>
            <p className="text-xs text-slate-500">
              {reward.barcodeId} · {reward.rewardName} · {reward.branchName} · {reward.unlockedByName} · {safeDateIsoKey(reward.unlockedAt)}
            </p>
            <div className="mt-3 rounded-xl border border-dashed border-slate-300 bg-slate-50 p-3">
              {savingId === reward.id ? (
                <p className="text-xs text-slate-600">Guardando la foto…</p>
              ) : (
                <LoyaltyCameraCapture
                  label="Fotografía de la entrega"
                  onPhoto={(photo) => void upload(reward, photo)}
                  onError={setError}
                />
              )}
            </div>
          </div>
        ))
      )}

      <h3 className="text-xs font-semibold text-slate-600">Evidencias guardadas ({delivered.length})</h3>
      {delivered.length === 0 ? (
        <p className="rounded-2xl border border-slate-200 bg-white p-4 text-sm text-slate-500">Todavía no hay fotografías de entrega guardadas.</p>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
          {delivered.map((reward) => (
            <div key={reward.id} className="rounded-2xl border border-slate-200 bg-white p-3 space-y-2">
              <button type="button" onClick={() => setViewing(reward)} className="block w-full">
                <img
                  src={reward.photoDataUrl}
                  alt={`Entrega de ${reward.rewardName} a ${reward.customerName}`}
                  className="h-40 w-full rounded-xl object-cover"
                />
              </button>
              <div>
                <p className="text-sm font-semibold">{reward.customerName}</p>
                <p className="text-xs text-slate-500">
                  {reward.barcodeId} · {reward.rewardName} · {safeDateIsoKey(reward.photoUploadedAt || reward.deliveredAt || reward.unlockedAt)}
                </p>
              </div>
              {savingId === reward.id ? (
                <p className="text-xs text-slate-600">Guardando la foto…</p>
              ) : replacingId === reward.id ? (
                <LoyaltyCameraCapture
                  label="Nueva fotografía"
                  onPhoto={(photo) => void upload(reward, photo)}
                  onError={setError}
                />
              ) : (
                <button type="button" onClick={() => setReplacingId(reward.id)} className="text-xs text-slate-500 underline">
                  Cambiar foto
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {viewing?.photoDataUrl && (
        <PhotoViewer
          src={viewing.photoDataUrl}
          title={`${viewing.customerName} · ${viewing.rewardName}`}
          onClose={() => setViewing(null)}
        />
      )}
    </div>
  );
}

function PhotoViewer({ src, title, onClose }: { src: string; title: string; onClose: () => void }) {
  return createPortal(
    <div className="fixed inset-0 z-[80] flex flex-col bg-slate-950/90 p-4" role="dialog" aria-label={title}>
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

function RegistroPanel({
  customers,
  rewards,
  settings,
  loadError,
  onCustomers
}: {
  customers: LoyaltyCustomer[];
  rewards: LoyaltyReward[];
  settings: LoyaltySettings;
  loadError: string;
  onCustomers: (rows: LoyaltyCustomer[]) => void;
}) {
  const [query, setQuery] = useState('');
  const [place, setPlace] = useState<'todas' | 'b-matriz' | 'b-huatabampo'>('todas');
  const [importMessage, setImportMessage] = useState('');
  const [importing, setImporting] = useState(false);
  const [ineView, setIneView] = useState<LoyaltyCustomer | null>(null);
  const rows = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return customers.filter((row) => {
      const rowPlace = loyaltyPlaceFromAlta(row.branchId)?.branchId
        || loyaltyPlaceFromAlta(row.branchName)?.branchId
        || loyaltyPlaceFromAlta(row.createdByName)?.branchId
        || row.branchId;
      if (place !== 'todas' && rowPlace !== place) return false;
      if (!needle) return true;
      return [row.barcodeId, row.fullName, row.phone, row.whatsapp, row.address, row.platform, row.model, row.imei, row.tagCurp, row.branchName, row.createdByName]
        .join(' ')
        .toLowerCase()
        .includes(needle);
    });
  }, [customers, query, place]);

  const exportRows = () => {
    downloadXlsx(`registro-fidelidad-${todayCashDateKey()}.xlsx`, [
      {
        name: 'Registro',
        rows: [
          ['Código', 'Nombre', 'WhatsApp', 'Dirección', 'CURP', 'Plataforma', 'Modelo', 'IMEI', 'Abono', 'Semanas', 'Racha', 'Abonos', 'Atrasadas', 'Sucursal', 'Fecha'],
          ...rows.map((row) => [
            row.barcodeId,
            row.fullName,
            row.whatsapp || row.phone,
            row.address || '',
            row.tagCurp,
            row.platform,
            row.model,
            row.imei,
            row.installmentAmount,
            row.totalWeeks,
            row.currentStreak,
            row.paidInstallments,
            delayedWeeks({ createdAt: row.createdAt, lastPaymentAt: row.lastPaymentAt, cycleDays: settings.cycleDays, status: row.status }),
            row.branchName,
            safeDateIsoKey(row.createdAt)
          ])
        ]
      }
    ]);
  };

  return (
    <section className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
      <div className="p-3 flex flex-col sm:flex-row gap-2">
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Buscar código, nombre, IMEI…"
          className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm"
        />
        <div className="flex gap-1">
          {([
            ['todas', 'Todas'],
            ['b-matriz', 'Matriz'],
            ['b-huatabampo', 'Huatabampo']
          ] as const).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setPlace(id)}
              className={`rounded-lg px-3 py-2 text-xs ${place === id ? 'bg-slate-900 text-white' : 'border border-slate-300'}`}
            >
              {label}
            </button>
          ))}
        </div>
        <button type="button" onClick={exportRows} className="rounded-lg border border-slate-300 px-3 py-2 text-xs">
          Excel
        </button>
        <label className="rounded-lg bg-slate-900 px-3 py-2 text-xs text-white cursor-pointer">
          {importing ? 'Importando…' : 'Traer Excel de fidelidad'}
          <input
            type="file"
            accept=".xlsx,.xlsm,.csv"
            className="hidden"
            disabled={importing}
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (!file) return;
              setImporting(true);
              setImportMessage('');
              void file
                .arrayBuffer()
                .then((buffer) => parseSpreadsheetTable(new Uint8Array(buffer), file.name))
                .then((table) => {
                  const parsed = loyaltyCustomersFromSheet(table);
                  if (parsed.rows.length === 0) {
                    throw new Error(parsed.skipped[0] || 'No encontré clientes en ese Excel.');
                  }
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
            }}
          />
        </label>
      </div>
      <p className="px-3 pb-2 text-[11px] text-slate-500">
        En la app de fidelidad, Registro → Exportar Excel. Luego sube aquí ese archivo `registro-clientes`. HUATABAMPO 2 entra a Matriz y HUATABAMPO a Huatabampo. Allende, Álamos y Mercado se omiten.
      </p>
      {importMessage && <p className="px-3 pb-2 text-xs text-slate-700">{importMessage}</p>}
      {rows.length === 0 ? (
        <p className="px-3 pb-4 text-sm text-slate-500">
          {loadError
            ? loadError
            : customers.length === 0
              ? 'Todavía no hay clientes. Desde hoy, cada venta a crédito agrega al cliente aquí con su tarjeta.'
              : 'No hay clientes en esta vista.'}
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="min-w-full text-xs">
            <thead className="bg-slate-50 text-slate-500">
              <tr>
                {['Código', 'Nombre', 'WhatsApp', 'Dirección', 'CURP', 'INE', 'Plataforma', 'Modelo', 'IMEI', 'Abono', 'Semanas', 'Racha', 'Abonos', 'Atrasadas', 'Sucursal', 'Fecha'].map((label) => (
                  <th key={label} className="px-3 py-2 text-left font-medium">
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id} className="border-t border-slate-100">
                  <td className="px-3 py-2 font-mono">{row.cardPending || !row.barcodeId ? 'Sin código' : row.barcodeId}</td>
                  <td className="px-3 py-2">{row.fullName}</td>
                  <td className="px-3 py-2 font-mono">{row.whatsapp || row.phone || '—'}</td>
                  <td className="px-3 py-2">{row.address || '—'}</td>
                  <td className="px-3 py-2 font-mono">{row.tagCurp || '—'}</td>
                  <td className="px-3 py-2">
                    {row.inePhotoDataUrl ? (
                      <button type="button" onClick={() => setIneView(row)} className="underline">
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
                  <td className="px-3 py-2 tabular-nums">
                    {delayedWeeks({ createdAt: row.createdAt, lastPaymentAt: row.lastPaymentAt, cycleDays: settings.cycleDays, status: row.status })}
                  </td>
                  <td className="px-3 py-2">{loyaltyPlaceFromAlta(row.branchName)?.branchName || loyaltyPlaceFromAlta(row.createdByName)?.branchName || row.branchName}</td>
                  <td className="px-3 py-2">{safeDateIsoKey(row.createdAt) || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="px-3 py-2 text-[11px] text-slate-400">{rewards.length} regalos registrados</p>
      {ineView?.inePhotoDataUrl && (
        <PhotoViewer src={ineView.inePhotoDataUrl} title={`INE de ${ineView.fullName}`} onClose={() => setIneView(null)} />
      )}
    </section>
  );
}

function GiftsPanel({ settings }: { settings: LoyaltySettings }) {
  const [draft, setDraft] = useState(settings);
  const [message, setMessage] = useState('');
  useEffect(() => setDraft(settings), [settings]);

  const save = async () => {
    const marks = draft.gifts.map((gift) => gift.marksRequired).filter((value): value is number => value != null);
    for (let i = 1; i < marks.length; i += 1) {
      if (marks[i] <= marks[i - 1]) {
        setMessage('Las marcas de los regalos activos deben ir en orden creciente.');
        return;
      }
    }
    try {
      await saveLoyaltySettings(draft);
      setMessage('Regalos guardados.');
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'No se pudieron guardar los regalos.');
    }
  };

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
      <div className="grid grid-cols-2 gap-2">
        <Field label="Días del ciclo" value={String(draft.cycleDays)} onChange={(value) => setDraft({ ...draft, cycleDays: Number(value) || 7 })} />
        <Field label="Días de gracia" value={String(draft.graceDays)} onChange={(value) => setDraft({ ...draft, graceDays: Number(value) || 0 })} />
      </div>
      {draft.gifts.map((gift, index) => (
        <div key={gift.slot} className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <Field
            label={`Regalo ${gift.slot}`}
            value={gift.name}
            onChange={(name) => updateGift(index, { name })}
          />
          <Field label="Descripción" value={gift.description} onChange={(description) => updateGift(index, { description })} />
          <Field
            label="Marcas (vacío = apagado)"
            value={gift.marksRequired == null ? '' : String(gift.marksRequired)}
            onChange={(value) => updateGift(index, { marksRequired: value.trim() ? Number(value) : null })}
          />
        </div>
      ))}
      <button type="button" onClick={() => void save()} className="rounded-lg bg-slate-900 px-3 py-2 text-xs text-white">
        Guardar
      </button>
      {message && <p className="text-xs text-slate-600">{message}</p>}
    </section>
  );

  function updateGift(index: number, patch: Partial<LoyaltyGiftTier>) {
    setDraft({
      ...draft,
      gifts: draft.gifts.map((gift, giftIndex) => (giftIndex === index ? { ...gift, ...patch } : gift))
    });
  }
}

function CardsPanel() {
  const [quantity, setQuantity] = useState('20');
  const [codes, setCodes] = useState<string[]>([]);
  const [message, setMessage] = useState('');

  const generate = async () => {
    try {
      const next = await reserveLoyaltyCardCodes(Number(quantity) || 1);
      setCodes(next);
      setMessage(`${next.length} tarjetas reservadas, de ${next[0]} a ${next[next.length - 1]}.`);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'No se pudieron reservar las tarjetas.');
    }
  };

  const printCodes = () => {
    const popup = window.open('', '_blank', 'noopener,noreferrer,width=900,height=700');
    if (!popup) {
      setMessage('El navegador bloqueó la ventana de impresión.');
      return;
    }
    const cards = codes
      .map((code) => {
        const canvas = document.createElement('canvas');
        JsBarcode(canvas, code, { format: 'CODE128', displayValue: true, height: 48, margin: 0, fontSize: 14 });
        return `<div class="card"><img src="${canvas.toDataURL('image/png')}" alt="${code}" /></div>`;
      })
      .join('');
    popup.document.write(`<!doctype html><html><head><title>Tarjetas</title><style>
      body{font-family:sans-serif;margin:16px}
      .grid{display:grid;grid-template-columns:repeat(2,1fr);gap:12px}
      .card{border:1px solid #ccc;border-radius:12px;padding:12px;text-align:center}
      img{max-width:100%}
    </style></head><body><div class="grid">${cards}</div><script>window.print()</script></body></html>`);
    popup.document.close();
  };

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
      <p className="text-sm text-slate-600">Reserva códigos CRD y imprímelos. Después de la venta, en Alta se escanea ese código.</p>
      <div className="flex gap-2">
        <input
          value={quantity}
          onChange={(event) => setQuantity(event.target.value)}
          className="w-24 rounded-lg border border-slate-300 px-2 py-2 text-sm"
        />
        <button type="button" onClick={() => void generate()} className="rounded-lg bg-slate-900 px-3 py-2 text-xs text-white">
          Reservar
        </button>
        {codes.length > 0 && (
          <button type="button" onClick={printCodes} className="rounded-lg border border-slate-300 px-3 py-2 text-xs">
            Imprimir
          </button>
        )}
      </div>
      {message && <p className="text-xs text-slate-600">{message}</p>}
      {codes.length > 0 && <p className="text-xs font-mono text-slate-500">{codes.join(' · ')}</p>}
    </section>
  );
}
