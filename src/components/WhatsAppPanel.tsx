import { useEffect, useMemo, useState } from 'react';
import { activeGiftTiers, type LoyaltyCustomer, type LoyaltySettings } from '../lib/loyaltyRules';
import {
  buildReminders,
  defaultWhatsAppConfig,
  hasConsent,
  logManualReminder,
  REMINDER_KINDS,
  REMINDER_LABELS,
  renderReminder,
  saveWhatsAppConfig,
  setWhatsAppConsent,
  sonoraDay,
  STATUS_LABELS,
  subscribeLoyaltyMessages,
  subscribeWhatsAppConfig,
  whatsappApi,
  whatsappPhone,
  type LoyaltyMessage,
  type Reminder,
  type ReminderKind,
  type WhatsAppConfig,
  type WhatsAppRun,
  type WhatsAppServerStatus
} from '../lib/whatsappStore';
import { loyaltyDay, loyaltyTime } from './LoyaltyUi';

type View = 'hoy' | 'respuestas' | 'historial' | 'permisos' | 'ajustes';

const errorText = (err: unknown) => (err instanceof Error ? err.message : 'No se pudo completar la acción.');

function runSummary(run: WhatsAppRun) {
  return [`${run.sent} enviados`, run.failed ? `${run.failed} fallaron` : '', run.pending ? `${run.pending} pendientes` : '', run.note || '']
    .filter(Boolean)
    .join(' · ');
}

export default function WhatsAppPanel({
  customers,
  settings,
  operatorName
}: {
  customers: LoyaltyCustomer[];
  settings: LoyaltySettings;
  operatorName: string;
}) {
  const [view, setView] = useState<View>('hoy');
  const [config, setConfig] = useState<WhatsAppConfig | null>(null);
  const [messages, setMessages] = useState<LoyaltyMessage[]>([]);
  const [server, setServer] = useState<WhatsAppServerStatus | null>(null);
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const fail = (err: unknown) => {
      console.error('[WhatsApp]', err);
      setConfig((current) => current || defaultWhatsAppConfig());
      setNotice({ text: 'No se pudieron leer los datos de WhatsApp.', error: true });
    };
    whatsappApi<WhatsAppServerStatus>()
      .then(setServer)
      .catch(() => setServer({ meta: false, database: false, webhook: false, schedule: false }));
    const stopConfig = subscribeWhatsAppConfig(setConfig, fail);
    const stopMessages = subscribeLoyaltyMessages(setMessages, fail);
    return () => {
      stopConfig();
      stopMessages();
    };
  }, []);

  const today = sonoraDay(new Date());
  const context = useMemo(
    () => ({ cycleDays: settings.cycleDays, graceDays: settings.graceDays, prizeMarks: activeGiftTiers(settings).map((tier) => tier.marksRequired) }),
    [settings]
  );
  const reminders = useMemo(() => (config ? buildReminders(customers, config, context, today) : []), [customers, config, context, today]);
  const byId = useMemo(() => new Map(messages.map((row) => [row.id, row])), [messages]);
  const threads = useMemo(() => {
    const map = new Map<string, LoyaltyMessage[]>();
    for (const row of messages) {
      const list = map.get(row.phone);
      if (list) list.push(row);
      else map.set(row.phone, [row]);
    }
    return [...map.values()].filter((list) => list.some((row) => row.direction === 'in'));
  }, [messages]);
  const waiting = threads.filter((list) => list[0].direction === 'in').length;
  const connected = Boolean(server?.meta && server.database);
  const active = customers.filter((row) => row.status === 'activo' && !row.cardPending);
  const consented = active.filter(hasConsent).length;

  const act = async (work: () => Promise<string>) => {
    setBusy(true);
    setNotice(null);
    try {
      setNotice({ text: await work() });
    } catch (err) {
      setNotice({ text: errorText(err), error: true });
    } finally {
      setBusy(false);
    }
  };

  const manual = (reminder: Reminder) => {
    window.open(`https://wa.me/52${reminder.phone}?text=${encodeURIComponent(reminder.text)}`, '_blank', 'noopener');
    logManualReminder(reminder, operatorName).catch((err) => setNotice({ text: errorText(err), error: true }));
  };

  if (!config) return <p className="text-sm text-slate-500">Cargando WhatsApp…</p>;

  const pending = reminders.filter((row) => !byId.has(row.id) || byId.get(row.id)?.status === 'failed');
  const readyToSend = pending.filter((row) => row.consent).length;

  const views: [View, string][] = [
    ['hoy', `Hoy (${pending.length})`],
    ['respuestas', waiting ? `Respuestas (${waiting})` : 'Respuestas'],
    ['historial', 'Historial'],
    ['permisos', 'Permisos'],
    ['ajustes', 'Ajustes']
  ];

  return (
    <div className="space-y-3">
      <section className="space-y-2 rounded-2xl border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold">Recordatorios por WhatsApp</h2>
            <p className="mt-1 text-xs text-slate-600">
              {consented} de {active.length} clientes aceptaron recibir mensajes.
              {connected && config.autoSend ? ' El envío automático corre todos los días a las 10:00, hora de Sonora.' : ''}
            </p>
          </div>
          <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${connected ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-900'}`}>
            {server === null ? 'Revisando conexión…' : connected ? (config.autoSend ? 'Automático activo' : 'Meta conectado') : 'Modo asistido'}
          </span>
        </div>
        {server && !connected && (
          <p className="rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-700">
            Mientras se conecta la cuenta de Meta, cada botón abre WhatsApp con el mensaje escrito. Los pasos para activar el envío automático están en Ajustes.
          </p>
        )}
        {config.lastRun && config.lastRunAt && (
          <p className="text-xs text-slate-500">
            Último envío {loyaltyDay(config.lastRunAt)} {loyaltyTime(config.lastRunAt)}: {runSummary(config.lastRun)}
          </p>
        )}
        <div className="flex gap-1 overflow-x-auto">
          {views.map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setView(id)}
              className={`shrink-0 rounded-lg px-3 py-1.5 text-xs ${view === id ? 'bg-emerald-700 text-white' : 'border border-slate-200 text-slate-600'}`}
            >
              {label}
            </button>
          ))}
        </div>
        {notice && <p className={`text-xs font-medium ${notice.error ? 'text-rose-700' : 'text-emerald-800'}`}>{notice.text}</p>}
      </section>

      {view === 'hoy' && (
        <section className="space-y-2 rounded-2xl border border-slate-200 bg-white p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">Avisos de hoy · {loyaltyDay(today)}</h3>
            {connected && (
              <button
                type="button"
                disabled={busy || readyToSend === 0}
                onClick={() => {
                  if (window.confirm(`¿Enviar ${readyToSend} mensajes por WhatsApp?`)) {
                    void act(async () => runSummary(await whatsappApi<WhatsAppRun>({ action: 'run' })));
                  }
                }}
                className="rounded-lg bg-emerald-700 px-3 py-2 text-xs font-medium text-white disabled:opacity-50"
              >
                {busy ? 'Enviando…' : `Enviar todos (${readyToSend})`}
              </button>
            )}
          </div>
          {reminders.length === 0 ? (
            <p className="text-xs text-slate-500">Hoy no hay clientes a quienes avisar.</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {reminders.map((reminder) => {
                const done = byId.get(reminder.id);
                const open = !done || done.status === 'failed';
                return (
                  <li key={reminder.id} className="flex flex-col gap-2 py-2.5 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold">
                        {reminder.customerName}{' '}
                        <span className={`ml-1 rounded-full px-1.5 py-0.5 text-[10px] font-medium ${reminder.kind === 'late' ? 'bg-rose-50 text-rose-800' : 'bg-sky-50 text-sky-800'}`}>
                          {REMINDER_LABELS[reminder.kind]}
                        </span>
                        {!reminder.consent && <span className="ml-1 rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] font-normal text-slate-600">Sin permiso</span>}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {reminder.barcodeId} · {reminder.phone} · {reminder.branchName}
                      </p>
                      <p className="mt-1 text-xs text-slate-700">{reminder.text}</p>
                      {done?.error && <p className="mt-1 text-[11px] text-rose-700">{done.error}</p>}
                    </div>
                    <div className="flex shrink-0 gap-1.5">
                      {done && <span className="self-center text-xs text-slate-500">{STATUS_LABELS[done.status]}</span>}
                      {open && connected && reminder.consent && !done && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void act(async () => runSummary(await whatsappApi<WhatsAppRun>({ action: 'send', barcodeId: reminder.barcodeId })))}
                          className="rounded-lg bg-emerald-700 px-3 py-1.5 text-xs text-white disabled:opacity-50"
                        >
                          Enviar
                        </button>
                      )}
                      {open && (!connected || !reminder.consent || done) && (
                        <button type="button" onClick={() => manual(reminder)} className="rounded-lg border border-emerald-700 px-3 py-1.5 text-xs text-emerald-800">
                          Abrir WhatsApp
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}

      {view === 'respuestas' && <Threads threads={threads} connected={connected} />}

      {view === 'historial' && (
        <section className="rounded-2xl border border-slate-200 bg-white p-4">
          <h3 className="mb-2 text-sm font-semibold">Historial de mensajes</h3>
          {messages.length === 0 ? (
            <p className="text-xs text-slate-500">Todavía no hay mensajes.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[680px] text-left text-xs">
                <thead className="text-slate-500">
                  <tr className="border-b border-slate-200">
                    {['Fecha', 'Cliente', 'Tipo', 'Mensaje', 'Estado', 'Envió'].map((head) => (
                      <th key={head} className="px-2 py-1.5 font-medium">{head}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {messages.slice(0, 200).map((row) => (
                    <tr key={row.id} className="border-b border-slate-100 align-top">
                      <td className="whitespace-nowrap px-2 py-1.5">{loyaltyDay(row.createdAt)} {loyaltyTime(row.createdAt)}</td>
                      <td className="px-2 py-1.5">{row.customerName}<span className="block text-slate-500">{row.phone}</span></td>
                      <td className="px-2 py-1.5">{kindLabel(row.kind)}</td>
                      <td className="max-w-xs px-2 py-1.5">{row.text}</td>
                      <td className="px-2 py-1.5">
                        <span className={row.status === 'failed' ? 'text-rose-700' : ''}>{STATUS_LABELS[row.status] || row.status}</span>
                        {row.error && <span className="block text-[10px] text-rose-700">{row.error}</span>}
                      </td>
                      <td className="px-2 py-1.5">{row.sentBy}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {view === 'permisos' && <ConsentList customers={active} busy={busy} act={act} />}

      {view === 'ajustes' && <Settings config={config} server={server} connected={connected} busy={busy} act={act} />}
    </div>
  );
}

function kindLabel(kind: LoyaltyMessage['kind']) {
  if (kind === 'reply') return 'Respuesta';
  if (kind === 'inbound') return 'Del cliente';
  if (kind === 'test') return 'Prueba';
  return REMINDER_LABELS[kind] || kind;
}

function Threads({ threads, connected }: { threads: LoyaltyMessage[][]; connected: boolean }) {
  const [phone, setPhone] = useState('');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const current = threads.find((list) => list[0].phone === phone) || threads[0];
  if (!current) {
    return <p className="rounded-2xl border border-slate-200 bg-white p-4 text-xs text-slate-500">Aquí aparecerán las respuestas de los clientes cuando Meta esté conectado.</p>;
  }
  const inbound = current.find((row) => row.direction === 'in')!;
  const canReply = connected && Date.now() - Date.parse(inbound.createdAt) < 24 * 3_600_000;
  const reply = async () => {
    setBusy(true);
    setError('');
    try {
      const { message } = await whatsappApi<{ message: LoyaltyMessage }>({ action: 'reply', phone: inbound.phone, text });
      if (message.status === 'failed') setError(message.error || 'No se pudo enviar.');
      else setText('');
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="grid gap-3 rounded-2xl border border-slate-200 bg-white p-4 md:grid-cols-[240px_minmax(0,1fr)]">
      <ul className="max-h-96 space-y-1 overflow-y-auto">
        {threads.map((list) => (
          <li key={list[0].phone}>
            <button
              type="button"
              onClick={() => setPhone(list[0].phone)}
              className={`w-full rounded-lg px-2.5 py-2 text-left text-xs ${list[0].phone === current[0].phone ? 'bg-slate-100' : 'hover:bg-slate-50'}`}
            >
              <span className="flex justify-between gap-2 font-medium">
                {list[0].customerName}
                {list[0].direction === 'in' && <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-600" />}
              </span>
              <span className="block truncate text-slate-500">{list[0].text}</span>
            </button>
          </li>
        ))}
      </ul>
      <div className="space-y-2">
        <p className="text-xs font-semibold">{inbound.customerName} · {inbound.phone} {inbound.barcodeId && `· ${inbound.barcodeId}`}</p>
        <div className="max-h-80 space-y-1.5 overflow-y-auto rounded-xl bg-slate-50 p-3">
          {[...current].reverse().map((row) => (
            <div key={row.id} className={`max-w-[85%] rounded-xl px-3 py-1.5 text-xs ${row.direction === 'in' ? 'bg-white' : 'ml-auto bg-emerald-100'}`}>
              <p className="whitespace-pre-wrap">{row.text}</p>
              <p className="mt-0.5 text-[10px] text-slate-500">
                {loyaltyDay(row.createdAt)} {loyaltyTime(row.createdAt)}
                {row.direction === 'out' ? ` · ${STATUS_LABELS[row.status]}` : ''}
              </p>
            </div>
          ))}
        </div>
        {canReply ? (
          <form
            className="flex gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (text.trim()) void reply();
            }}
          >
            <input value={text} onChange={(event) => setText(event.target.value)} placeholder="Escribe una respuesta" className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm" />
            <button type="submit" disabled={busy || !text.trim()} className="rounded-lg bg-emerald-700 px-3 py-2 text-xs text-white disabled:opacity-50">
              {busy ? 'Enviando…' : 'Responder'}
            </button>
          </form>
        ) : (
          <p className="text-xs text-slate-500">
            Pasaron más de 24 horas desde el último mensaje del cliente. Puedes escribirle desde{' '}
            <a className="underline" href={`https://wa.me/52${inbound.phone}`} target="_blank" rel="noreferrer">tu WhatsApp</a>.
          </p>
        )}
        {error && <p className="text-xs text-rose-700">{error}</p>}
      </div>
    </section>
  );
}

type Act = (work: () => Promise<string>) => Promise<void>;

function ConsentList({ customers, busy, act }: { customers: LoyaltyCustomer[]; busy: boolean; act: Act }) {
  const [query, setQuery] = useState('');
  const [onlyMissing, setOnlyMissing] = useState(false);
  const needle = query.trim().toLowerCase();
  const rows = customers.filter(
    (row) =>
      (!onlyMissing || !hasConsent(row)) &&
      (!needle || `${row.fullName} ${row.barcodeId} ${row.whatsapp || row.phone} ${row.branchName}`.toLowerCase().includes(needle))
  );
  const missing = rows.filter((row) => !hasConsent(row) && !row.whatsappOptOutAt && whatsappPhone(row));
  return (
    <section className="space-y-2 rounded-2xl border border-slate-200 bg-white p-4">
      <h3 className="text-sm font-semibold">Permiso para recibir mensajes</h3>
      <p className="text-xs text-slate-600">
        El envío automático solo llega a clientes que aceptaron. En las ventas nuevas se marca al registrar el crédito. Si un cliente responde BAJA, deja de recibir mensajes.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Buscar cliente" className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-sm" />
        <label className="flex items-center gap-1.5 text-xs text-slate-600">
          <input type="checkbox" checked={onlyMissing} onChange={(event) => setOnlyMissing(event.target.checked)} /> Solo sin permiso
        </label>
        <button
          type="button"
          disabled={busy || missing.length === 0}
          onClick={() => {
            if (window.confirm(`¿Confirmas que estos ${missing.length} clientes aceptaron recibir recordatorios por WhatsApp?`)) {
              void act(async () => {
                await setWhatsAppConsent(missing, true);
                return `Permiso registrado para ${missing.length} clientes.`;
              });
            }
          }}
          className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs disabled:opacity-50"
        >
          Marcar los {missing.length} visibles
        </button>
      </div>
      <ul className="max-h-[480px] divide-y divide-slate-100 overflow-y-auto text-xs">
        {rows.map((row) => {
          const phone = whatsappPhone(row);
          const on = hasConsent(row);
          return (
            <li key={row.id} className="flex items-center justify-between gap-2 py-1.5">
              <span>
                <span className="font-medium">{row.fullName}</span>
                <span className="block text-slate-500">{row.barcodeId} · {phone || 'Sin WhatsApp'} · {row.platform} · {row.branchName}</span>
              </span>
              <label className="flex shrink-0 items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={on}
                  disabled={busy || !phone}
                  onChange={(event) => {
                    const next = event.target.checked;
                    void act(async () => {
                      await setWhatsAppConsent([row], next);
                      return next ? `${row.fullName} recibirá recordatorios.` : `${row.fullName} ya no recibirá recordatorios.`;
                    });
                  }}
                />
                {on ? 'Acepta' : row.whatsappOptOutAt ? 'Dado de baja' : 'Sin permiso'}
              </label>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Settings({
  config,
  server,
  connected,
  busy,
  act
}: {
  config: WhatsAppConfig;
  server: WhatsAppServerStatus | null;
  connected: boolean;
  busy: boolean;
  act: Act;
}) {
  const [draft, setDraft] = useState(config);
  const [testPhone, setTestPhone] = useState('');
  const [testKind, setTestKind] = useState<ReminderKind>('before');
  useEffect(() => setDraft(config), [config]);
  const rule = (kind: ReminderKind, patch: Partial<WhatsAppConfig['rules'][ReminderKind]>) =>
    setDraft({ ...draft, rules: { ...draft.rules, [kind]: { ...draft.rules[kind], ...patch } } });
  const dirty = JSON.stringify(draft) !== JSON.stringify(config);

  return (
    <div className="space-y-3">
      <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4">
        <h3 className="text-sm font-semibold">Envío</h3>
        <label className="flex items-center gap-2 text-xs font-medium">
          <input type="checkbox" checked={draft.autoSend} disabled={!connected} onChange={(event) => setDraft({ ...draft, autoSend: event.target.checked })} />
          Enviar automáticamente todos los días a las 10:00
        </label>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <label className="text-xs text-slate-600">
            Tope diario de mensajes
            <input type="number" min={1} max={2000} value={draft.dailyLimit} onChange={(event) => setDraft({ ...draft, dailyLimit: Number(event.target.value) })} className="mt-1 block w-full rounded-lg border border-slate-300 px-2 py-1.5 text-sm" />
          </label>
          <label className="text-xs text-slate-600">
            Avisos de atraso (uno por semana)
            <input type="number" min={1} max={8} value={draft.maxLate} onChange={(event) => setDraft({ ...draft, maxLate: Number(event.target.value) })} className="mt-1 block w-full rounded-lg border border-slate-300 px-2 py-1.5 text-sm" />
          </label>
          <label className="text-xs text-slate-600">
            Idioma de las plantillas
            <input value={draft.language} onChange={(event) => setDraft({ ...draft, language: event.target.value })} className="mt-1 block w-full rounded-lg border border-slate-300 px-2 py-1.5 text-sm" />
          </label>
          <div className="text-xs text-slate-600">
            Plataformas
            {(['PAYJOY', 'KREDIYA'] as const).map((platform) => (
              <label key={platform} className="mt-1 flex items-center gap-1.5 text-slate-900">
                <input
                  type="checkbox"
                  checked={draft.platforms.includes(platform)}
                  onChange={(event) =>
                    setDraft({ ...draft, platforms: event.target.checked ? [...draft.platforms, platform] : draft.platforms.filter((item) => item !== platform) })
                  }
                />
                {platform}
              </label>
            ))}
          </div>
        </div>
        <p className="text-[11px] text-slate-500">
          Antes de cada envío automático se consulta PayJoy y se omite a quien no se pueda confirmar. Krediya todavía no se sincroniza, así que sus avisos solo conocen los abonos hechos en sucursal.
        </p>

        {REMINDER_KINDS.map((kind) => (
          <div key={kind} className="space-y-2 rounded-xl border border-slate-200 p-3">
            <label className="flex items-center gap-2 text-xs font-semibold">
              <input type="checkbox" checked={draft.rules[kind].enabled} onChange={(event) => rule(kind, { enabled: event.target.checked })} />
              {REMINDER_LABELS[kind]}
            </label>
            <label className="block text-xs text-slate-600">
              Nombre de la plantilla en Meta
              <input value={draft.rules[kind].template} onChange={(event) => rule(kind, { template: event.target.value })} className="mt-1 block w-full rounded-lg border border-slate-300 px-2 py-1.5 font-mono text-xs text-slate-900" />
            </label>
            <label className="block text-xs text-slate-600">
              Texto
              <textarea rows={2} value={draft.rules[kind].text} onChange={(event) => rule(kind, { text: event.target.value })} className="mt-1 block w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs text-slate-900" />
            </label>
            <p className="text-[11px] text-slate-500">Ejemplo: {renderReminder(draft.rules[kind].text, ['Ana', '$250.00', '5 de enero'])}</p>
          </div>
        ))}
        <p className="text-[11px] text-slate-500">
          {'{{1}}'} es el nombre, {'{{2}}'} el monto y {'{{3}}'} la fecha de pago. Crea cada plantilla en Meta con este mismo texto y nombre, en la categoría Utilidad. El aviso de atraso sale al terminar los días de gracia.
        </p>
        <button
          type="button"
          disabled={busy || !dirty}
          onClick={() =>
            void act(async () => {
              await saveWhatsAppConfig(draft);
              return 'Ajustes de WhatsApp guardados.';
            })
          }
          className="rounded-lg bg-slate-900 px-3 py-2 text-xs text-white disabled:opacity-50"
        >
          Guardar ajustes
        </button>
      </section>

      {connected && (
        <section className="space-y-2 rounded-2xl border border-slate-200 bg-white p-4">
          <h3 className="text-sm font-semibold">Enviar una prueba</h3>
          <div className="flex flex-wrap gap-2">
            <input value={testPhone} onChange={(event) => setTestPhone(event.target.value)} placeholder="Tu WhatsApp a 10 dígitos" className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm" />
            <select value={testKind} onChange={(event) => setTestKind(event.target.value as ReminderKind)} className="rounded-lg border border-slate-300 px-2 py-1.5 text-sm">
              {REMINDER_KINDS.map((kind) => (
                <option key={kind} value={kind}>{REMINDER_LABELS[kind]}</option>
              ))}
            </select>
            <button
              type="button"
              disabled={busy || dirty}
              onClick={() =>
                void act(async () => {
                  const { message } = await whatsappApi<{ message: LoyaltyMessage }>({ action: 'test', phone: testPhone, kind: testKind });
                  if (message.status !== 'sent') throw new Error(message.error || 'La prueba no se envió.');
                  return 'Prueba enviada.';
                })
              }
              className="rounded-lg bg-emerald-700 px-3 py-1.5 text-xs text-white disabled:opacity-50"
            >
              Enviar prueba
            </button>
          </div>
          {dirty && <p className="text-[11px] text-slate-500">Guarda los ajustes antes de probar.</p>}
        </section>
      )}

      <section className="space-y-2 rounded-2xl border border-slate-200 bg-white p-4 text-xs text-slate-700">
        <h3 className="text-sm font-semibold text-slate-900">Conexión con Meta</h3>
        <ul className="grid gap-1 sm:grid-cols-2">
          {([
            ['Cuenta de WhatsApp', server?.meta],
            ['Acceso del servidor a la base de datos', server?.database],
            ['Recepción de respuestas y estados', server?.webhook],
            ['Horario automático', server?.schedule]
          ] as const).map(([label, ok]) => (
            <li key={label} className={ok ? 'text-emerald-800' : 'text-slate-500'}>
              {ok ? '✓' : '○'} {label}
            </li>
          ))}
        </ul>
        <ol className="list-decimal space-y-1 pl-5">
          <li>En Meta for Developers crea una app de tipo Empresa y agrega WhatsApp con el número de CREDICEL.</li>
          <li>Genera un token permanente con un usuario del sistema y guarda en Vercel <code>WHATSAPP_TOKEN</code> y <code>WHATSAPP_PHONE_NUMBER_ID</code>.</li>
          <li>Conecta Vercel con Firebase una sola vez (los pasos están en el README, sección Seguridad). No hace falta guardar ninguna clave.</li>
          <li>Guarda en Vercel <code>WHATSAPP_APP_SECRET</code> (el secreto de la app de Meta), <code>WHATSAPP_VERIFY_TOKEN</code> y <code>CRON_SECRET</code>. Los dos últimos son claves largas que tú inventas.</li>
          <li>Vuelve a publicar y registra en Meta el webhook <code className="break-all">{window.location.origin}/api/whatsapp-webhook</code> con ese mismo <code>WHATSAPP_VERIFY_TOKEN</code>, suscrito a <code>messages</code>.</li>
          <li>Crea las plantillas, espera su aprobación, envía una prueba y activa el envío automático.</li>
        </ol>
      </section>
    </div>
  );
}
