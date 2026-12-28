import { FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import type { Branch, Operator } from '../types';
import { normalizeRole } from '../lib/roles';
import { parseLoyaltyBarcode } from '../lib/loyaltyBarcode';
import LoyaltyBarcodeScanner from './LoyaltyBarcodeScanner';
import PayJoyPanel from './PayJoyPanel';
import WhatsAppPanel from './WhatsAppPanel';
import LoyaltyCardStudio from './LoyaltyCardStudio';
import LoyaltyRegistroPanel from './LoyaltyRegistroPanel';
import { LoyaltyDashboardPanel, LoyaltyRewardsTable } from './LoyaltyAdminPanels';
import { CustomerCardDialog, LoyaltyDialog, loyaltyDay, pesos, PhotoViewer, RewardPhotoPicker, StreakPips } from './LoyaltyUi';
import {
  defaultLoyaltySettings,
  evaluatePunctuality,
  nextGiftThreshold,
  paidToday,
  punctualityLabel,
  type LoyaltyCustomer,
  type LoyaltyGiftTier,
  type LoyaltyPlatform,
  type LoyaltyReward,
  type LoyaltySettings
} from '../lib/loyaltyRules';
import {
  assignLoyaltyCardCode,
  createLoyaltyCustomer,
  generateLoyaltyBarcode,
  markLoyaltyRewardDelivered,
  registerLoyaltyAttendance,
  saveLoyaltyRewardPhoto,
  saveLoyaltySettings,
  subscribeLoyaltyCustomers,
  subscribeLoyaltyRewards,
  subscribeLoyaltySettings
} from '../lib/loyaltyStore';

type Tab = 'panel' | 'recepcion' | 'alta' | 'evidencias' | 'registro' | 'regalos' | 'tarjetas' | 'payjoy' | 'whatsapp';

type Props = {
  currentBranch: Branch;
  currentOperator: Operator;
};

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

  const pendingPhotos = rewards.filter(
    (row) =>
      row.status === 'pendiente' &&
      !row.photoDataUrl &&
      (currentBranch.id === 'all' || !row.branchId || row.branchId === 'all' || row.branchId === currentBranch.id)
  ).length;

  const tabs: { id: Tab; label: string; admin?: boolean }[] = [
    { id: 'panel', label: 'Panel', admin: true },
    { id: 'recepcion', label: 'Recepción de abono' },
    { id: 'alta', label: 'Alta' },
    { id: 'evidencias', label: pendingPhotos ? `Evidencias (${pendingPhotos})` : 'Evidencias' },
    { id: 'registro', label: 'Registro', admin: true },
    { id: 'payjoy', label: 'PayJoy', admin: true },
    { id: 'whatsapp', label: 'WhatsApp', admin: true },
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
        {!settings ? (
          <p className="text-sm text-slate-500">Cargando fidelidad…</p>
        ) : visibleTab === 'panel' ? (
          <LoyaltyDashboardPanel customers={customers} rewards={rewards} settings={settings} />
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
          <LoyaltyRegistroPanel
            customers={customers}
            rewards={rewards}
            settings={settings}
            operator={currentOperator}
            loadError={loadError}
            onCustomers={setCustomers}
          />
        ) : visibleTab === 'payjoy' ? (
          <PayJoyPanel customers={customers} />
        ) : visibleTab === 'whatsapp' ? (
          <WhatsAppPanel customers={customers} settings={settings} operatorName={currentOperator.name} />
        ) : visibleTab === 'regalos' ? (
          <div className="space-y-3">
            <GiftsPanel settings={settings} />
            <LoyaltyRewardsTable rewards={rewards} />
          </div>
        ) : (
          <LoyaltyCardStudio customers={customers} nextCardSequence={settings.nextCardSequence} operatorName={currentOperator.name} />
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
  const [step, setStep] = useState<'idle' | 'confirm' | 'late' | 'dup'>('idle');
  const [won, setWon] = useState<LoyaltyReward | null>(null);
  const lateRef = useRef<'KEEP' | 'RESET'>('KEEP');

  useEffect(() => {
    if (!won) inputRef.current?.focus();
  }, [customer, won]);

  const close = () => {
    setCustomer(null);
    setStep('idle');
    setDraft('');
    setMessage('');
  };

  useEffect(() => {
    if (!customer || won) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [customer, won]);

  const live = customer ? customers.find((row) => row.barcodeId === customer.barcodeId) || customer : null;
  const punctuality = live ? evaluatePunctuality(new Date(), settings, live.lastPaymentAt || null) : null;
  const target = live ? nextGiftThreshold(live.currentStreak, settings) : null;

  const lookup = (raw: string) => {
    setStep('idle');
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
  };

  const mark = async (opts?: { lateDecision?: 'KEEP' | 'RESET'; allowDuplicateToday?: boolean }) => {
    if (!live || busy) return;
    if (opts?.lateDecision) lateRef.current = opts.lateDecision;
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
        setStep(result.needsLateDecision ? 'late' : result.needsDuplicateConfirm ? 'dup' : 'idle');
        return;
      }
      setCustomer(result.customer);
      setMessage(result.notes);
      setStep('idle');
      setDraft('');
      if (result.reward) setWon(result.reward);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'No se pudo registrar el abono.');
    } finally {
      setBusy(false);
    }
  };

  const details: [string, string][] = live
    ? [
        ['Código', live.barcodeId],
        ['WhatsApp', live.whatsapp || live.phone],
        ['Plataforma', live.platform],
        ['Modelo', live.model],
        ['IMEI', live.imei],
        ['TAG/CURP', live.tagCurp],
        ['Monto de abono', pesos(live.installmentAmount)],
        ['Número de abono', `${live.paidInstallments || 0}${live.totalWeeks ? ` de ${live.totalWeeks}` : ''}`],
        ['Último abono', live.lastPaymentAt ? `${loyaltyDay(live.lastPaymentAt)} · ${live.lastPaymentBy || 'Sin dato'}` : 'Sin abonos registrados']
      ]
    : [];

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          lookup(draft);
        }}
        className="space-y-2"
      >
        <label className="block text-xs font-medium text-slate-500">Escanea la tarjeta</label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            ref={inputRef}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            className="min-w-0 flex-1 rounded-xl border border-slate-300 px-3 py-3 text-lg font-mono"
            placeholder="CRD-000123"
            autoComplete="off"
          />
          <button type="submit" className="rounded-xl bg-slate-900 px-4 py-2 text-sm text-white">
            Buscar
          </button>
        </div>
        <LoyaltyBarcodeScanner
          onScan={(code) => {
            setDraft(code);
            lookup(code);
          }}
        />
      </form>
      {message && <p className="text-sm text-slate-700">{message}</p>}
      {live && punctuality && (
        <div className="rounded-xl border border-slate-200 p-3 space-y-3">
          <div className="flex items-start justify-between gap-3">
            <p className="text-base font-semibold">{live.fullName}</p>
            <button type="button" onClick={close} className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs">
              Cancelar
            </button>
          </div>
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-slate-600">
              Racha actual: {live.currentStreak || 0}
              {target ? `/${target}` : ''}
            </p>
            <StreakPips streak={live.currentStreak || 0} settings={settings} />
          </div>
          <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {details.map(([label, value]) => (
              <div key={label} className="rounded-lg bg-slate-50 px-2.5 py-1.5">
                <dt className="text-[10px] text-slate-500">{label}</dt>
                <dd className="break-words text-xs font-medium">{value || '—'}</dd>
              </div>
            ))}
          </dl>
          <p className={`text-xs font-medium ${punctuality.isOnTime ? 'text-emerald-700' : 'text-amber-800'}`}>
            {punctualityLabel(punctuality)}
          </p>
          {paidToday(live.lastPaymentAt) && step !== 'dup' && (
            <p className="rounded-lg bg-amber-50 px-2.5 py-1.5 text-xs text-amber-900">Ya se registró un abono hoy para este cliente.</p>
          )}
          {live.status !== 'activo' ? (
            <p className="text-xs text-slate-600">Este crédito ya no está activo.</p>
          ) : step === 'late' ? (
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={busy} onClick={() => mark({ lateDecision: 'KEEP' })} className="rounded-lg bg-slate-900 px-3 py-2 text-xs text-white">
                Conservar racha
              </button>
              <button type="button" disabled={busy} onClick={() => mark({ lateDecision: 'RESET' })} className="rounded-lg border border-slate-300 px-3 py-2 text-xs">
                Reiniciar racha
              </button>
            </div>
          ) : step === 'dup' ? (
            <button type="button" disabled={busy} onClick={() => mark({ allowDuplicateToday: true, lateDecision: punctuality.isOnTime ? undefined : lateRef.current })} className="rounded-lg bg-amber-700 px-3 py-2 text-xs text-white">
              Sí, registrar otro abono
            </button>
          ) : step === 'confirm' ? (
            <div className="flex flex-wrap items-center gap-2 rounded-lg bg-slate-50 p-2">
              <span className="text-sm">¿Confirmar abono de {live.fullName}?</span>
              <button type="button" disabled={busy} onClick={() => void mark()} className="rounded-lg bg-slate-900 px-3 py-2 text-xs text-white disabled:opacity-50">
                {busy ? 'Guardando…' : 'Sí, confirmar abono'}
              </button>
              <button type="button" disabled={busy} onClick={() => setStep('idle')} className="rounded-lg border border-slate-300 px-3 py-2 text-xs">
                No
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setMessage('');
                setStep('confirm');
              }}
              className="rounded-lg bg-slate-900 px-4 py-2 text-sm text-white disabled:opacity-50"
            >
              Marcar abono
            </button>
          )}
        </div>
      )}
      {won && (
        <WinPhoto
          reward={rewards.find((row) => row.id === won.id) || won}
          onClose={(note) => {
            setWon(null);
            if (note) setMessage(note);
          }}
        />
      )}
    </section>
  );
}

function WinPhoto({ reward, onClose }: { reward: LoyaltyReward; onClose: (note?: string) => void }) {
  const [error, setError] = useState('');
  const later = () => onClose('La foto quedó pendiente en Evidencias.');
  const deliverWithoutPhoto = async () => {
    try {
      await markLoyaltyRewardDelivered(reward.id);
      onClose('Premio marcado como entregado.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo marcar el premio.');
    }
  };
  return (
    <LoyaltyDialog title="¡El cliente ganó!" onClose={later}>
      <div className="rounded-xl bg-emerald-50 p-4 text-center">
        <p className="text-xl font-semibold text-emerald-950">{reward.customerName}</p>
        <p className="mt-1 text-lg text-emerald-800">{reward.rewardName}</p>
      </div>
      <RewardPhotoPicker
        label="Foto del premio"
        onSave={async (photo) => {
          await saveLoyaltyRewardPhoto(reward.id, photo);
          onClose('Foto guardada en la ficha del cliente.');
        }}
      />
      {error && <p className="text-xs text-rose-700">{error}</p>}
      <div className="flex flex-wrap justify-between gap-2 border-t border-slate-100 pt-3">
        <button type="button" onClick={later} className="rounded-lg border border-slate-300 px-3 py-2 text-xs">
          Subir después
        </button>
        <button type="button" onClick={() => void deliverWithoutPhoto()} className="text-xs text-slate-500 underline">
          Marcar premio como entregado (sin foto)
        </button>
      </div>
    </LoyaltyDialog>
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
  const [created, setCreated] = useState<LoyaltyCustomer | null>(null);
  const [cardView, setCardView] = useState<LoyaltyCustomer | null>(null);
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
      setCreated(assigned);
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
    accept(barcode);
  };

  const generate = async () => {
    setBusy(true);
    try {
      accept(await generateLoyaltyBarcode(customers));
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'No se pudo generar el código.');
    } finally {
      setBusy(false);
    }
  };

  const accept = (raw: string) => {
    setCreated(null);
    const parsed = parseLoyaltyBarcode(raw);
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
      const customer: LoyaltyCustomer = {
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
      };
      await createLoyaltyCustomer(customer);
      setCreated(customer);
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
            <div className="flex flex-wrap gap-2">
              <button type="submit" disabled={busy} className="rounded-lg bg-slate-900 px-3 py-2 text-xs text-white">
                {busy ? 'Guardando…' : 'Asignar código'}
              </button>
              <LoyaltyBarcodeScanner onScan={setBarcode} />
            </div>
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
          <div className="flex flex-wrap items-center gap-2">
            <button type="submit" className="rounded-lg bg-slate-900 px-3 py-2 text-xs text-white">
              Continuar
            </button>
            <LoyaltyBarcodeScanner onScan={accept} />
            <button type="button" disabled={busy} onClick={() => void generate()} className="text-xs text-slate-500 underline">
              Generar código automático
            </button>
          </div>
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
      {created && (
        <button type="button" onClick={() => setCardView(created)} className="rounded-lg border border-slate-300 px-3 py-2 text-xs">
          Imprimir tarjeta de {created.fullName}
        </button>
      )}
      {cardView && <CustomerCardDialog customer={cardView} onClose={() => setCardView(null)} />}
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
  const [message, setMessage] = useState('');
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
    setMessage('');
    await saveLoyaltyRewardPhoto(reward.id, photo);
    setReplacingId('');
    setMessage(`Evidencia guardada: ${reward.customerName} · ${reward.rewardName}.`);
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
              {reward.barcodeId} · {reward.rewardName} · {reward.branchName} · {reward.unlockedByName} · {loyaltyDay(reward.unlockedAt)}
            </p>
            <div className="mt-3 rounded-xl border border-dashed border-slate-300 bg-slate-50 p-3">
              <RewardPhotoPicker label="Fotografía de la entrega" onSave={(photo) => upload(reward, photo)} />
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
                  {reward.barcodeId} · {reward.rewardName} · {loyaltyDay(reward.photoUploadedAt || reward.deliveredAt || reward.unlockedAt)}
                </p>
              </div>
              {replacingId === reward.id ? (
                <RewardPhotoPicker label="Nueva fotografía" onSave={(photo) => upload(reward, photo)} />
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
