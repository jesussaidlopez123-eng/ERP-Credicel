import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Check, Download, Loader2, Printer, Trash2, Upload } from 'lucide-react';
import { formatLoyaltyBarcode } from '../lib/loyaltyBarcode';
import { CARD_LOGO_URL, cardLogoDataUrl, prepareCustomCardBackground, renderCardPreset } from '../lib/loyaltyCardArt';
import type { CardPdfFile } from '../lib/loyaltyCardPdf';
import {
  assignedInBatch,
  CARD_ART,
  CARD_HEIGHT_MM,
  CARD_PAPERS,
  CARD_PRESETS,
  CARD_WIDTH_MM,
  cardConflict,
  cardPosition,
  cardPreset,
  CARDS_PER_PDF_FILE,
  cardSheetLayout,
  code128Bars,
  MAX_CARD_BATCH,
  nextCardNumber,
  normalizeCardPrintState,
  overlappingBatch,
  type CardDesignId,
  type CardPaper,
  type CardPrintState
} from '../lib/loyaltyCardPrint';
import {
  reserveCardBatch,
  saveCardBackground,
  saveCardPrintOptions,
  subscribeCardBackground,
  subscribeCardPrintState
} from '../lib/loyaltyCardStore';
import type { LoyaltyCustomer } from '../lib/loyaltyRules';

const QUICK_QUANTITIES = [8, 16, 40, 80, 200];

function when(iso: string) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('es-MX', { timeZone: 'America/Hermosillo', dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

function errorText(err: unknown, fallback: string) {
  return err instanceof Error && err.message ? err.message : fallback;
}

export default function LoyaltyCardStudio({
  customers,
  nextCardSequence,
  operatorName
}: {
  customers: LoyaltyCustomer[];
  nextCardSequence: number;
  operatorName: string;
}) {
  const [state, setState] = useState<CardPrintState | null>(null);
  const [custom, setCustom] = useState<string | null>(null);
  const [quantityText, setQuantityText] = useState('8');
  const [useCustomStart, setUseCustomStart] = useState(false);
  const [startText, setStartText] = useState('');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ label: string; ratio: number } | null>(null);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const [files, setFiles] = useState<CardPdfFile[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const fail = () => {
      setState((current) => current || normalizeCardPrintState(null));
      setMessage({ text: 'No se pudieron leer los diseños y lotes guardados.', error: true });
    };
    const stopState = subscribeCardPrintState(setState, fail);
    const stopBackground = subscribeCardBackground(setCustom, fail);
    return () => {
      stopState();
      stopBackground();
    };
  }, []);

  const batches = state?.batches || [];
  const paper: CardPaper = state?.paper || 'a4';
  const showLogo = state?.showLogo !== false;
  const designId: CardDesignId = state?.designId === 'custom' && !custom ? 'none' : state?.designId || 'none';
  const preset = cardPreset(designId);
  const background = designId === 'custom' ? custom : preset ? renderCardPreset(preset.id) : null;

  const baseline = useMemo(
    () => nextCardNumber(nextCardSequence, customers.map((customer) => customer.barcodeId), batches),
    [nextCardSequence, customers, batches]
  );
  const quantity = Number(quantityText);
  const validQuantity = Number.isInteger(quantity) && quantity >= 1 && quantity <= MAX_CARD_BATCH;
  const start = useCustomStart ? Number(startText) : baseline;
  const validStart = Number.isInteger(start) && start >= 1;
  const shownQuantity = validQuantity ? quantity : 1;
  const shownStart = validStart ? start : baseline;
  const end = shownStart + shownQuantity - 1;
  const layout = cardSheetLayout(shownQuantity, paper);
  const conflict = validQuantity && validStart ? cardConflict(customers, start, end) : undefined;
  const overlap = useCustomStart && validQuantity && validStart ? overlappingBatch(batches, start, end) : undefined;
  const previewCodes = Array.from({ length: Math.min(shownQuantity, layout.perPage) }, (_, index) =>
    formatLoyaltyBarcode(shownStart + index)
  );
  const fileCount = Math.ceil(shownQuantity / CARDS_PER_PDF_FILE);

  const update = async (patch: Partial<Omit<CardPrintState, 'batches'>>) => {
    setState((current) => ({ ...(current || normalizeCardPrintState(null)), ...patch }));
    try {
      await saveCardPrintOptions(patch);
    } catch (err) {
      setMessage({ text: errorText(err, 'No se pudo guardar el diseño.'), error: true });
    }
  };

  const upload = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setMessage(null);
    try {
      const dataUrl = await prepareCustomCardBackground(file);
      await saveCardBackground(dataUrl);
      setCustom(dataUrl);
      setMessage({ text: 'Tu diseño quedó guardado.' });
    } catch (err) {
      setMessage({ text: errorText(err, 'No se pudo subir el diseño.'), error: true });
    } finally {
      setBusy(false);
    }
  };

  const removeCustom = async () => {
    setBusy(true);
    try {
      await saveCardBackground(null);
      setCustom(null);
      setMessage({ text: 'Se borró tu diseño.' });
    } catch (err) {
      setMessage({ text: errorText(err, 'No se pudo borrar el diseño.'), error: true });
    } finally {
      setBusy(false);
    }
  };

  const makePdf = async (codes: string[]) => {
    const { buildCardPdfFiles, downloadCardPdf } = await import('../lib/loyaltyCardPdf');
    const logoDataUrl = showLogo ? await cardLogoDataUrl() : null;
    const built = await buildCardPdfFiles({
      codes,
      backgroundDataUrl: background,
      logoDataUrl,
      paper,
      onProgress: (done, total) => {
        if (done % 10 === 0 || done === total) setProgress({ label: `Generando PDF ${done} de ${total}`, ratio: done / total });
      }
    });
    setFiles(built);
    for (const file of built) {
      downloadCardPdf(file);
      if (built.length > 1) await new Promise((resolve) => setTimeout(resolve, 450));
    }
    return built;
  };

  const generate = async () => {
    if (!validQuantity) return setMessage({ text: `La cantidad debe ser entre 1 y ${MAX_CARD_BATCH}.`, error: true });
    if (!validStart) return setMessage({ text: 'El número inicial debe ser un entero positivo.', error: true });
    setBusy(true);
    setMessage(null);
    setFiles([]);
    setProgress({ label: 'Reservando códigos…', ratio: 0 });
    let reserved = '';
    try {
      const range = await reserveCardBatch({
        quantity,
        startNumber: useCustomStart ? start : null,
        customers,
        operatorName
      });
      reserved = `${range.fromCode} a ${range.toCode}`;
      const built = await makePdf(range.codes);
      setUseCustomStart(false);
      setMessage({
        text: `PDF listo: ${range.quantity} ${range.quantity === 1 ? 'tarjeta' : 'tarjetas'}, de ${reserved}${
          built.length > 1 ? `, en ${built.length} archivos` : ''
        }.`
      });
    } catch (err) {
      const reason = errorText(err, 'No se pudo generar el PDF.');
      setMessage({
        text: reserved ? `${reason} El lote ${reserved} quedó guardado; vuelve a descargarlo desde el historial.` : reason,
        error: true
      });
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  const reprint = async (fromNumber: number, count: number) => {
    setBusy(true);
    setMessage(null);
    setFiles([]);
    setProgress({ label: 'Preparando PDF…', ratio: 0 });
    try {
      const codes = Array.from({ length: count }, (_, index) => formatLoyaltyBarcode(fromNumber + index));
      await makePdf(codes);
      setMessage({ text: `PDF descargado de nuevo: ${codes[0]} a ${codes[codes.length - 1]}.` });
    } catch (err) {
      setMessage({ text: errorText(err, 'No se pudo generar el PDF.'), error: true });
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  const downloadAgain = async (file: CardPdfFile) => {
    const { downloadCardPdf } = await import('../lib/loyaltyCardPdf');
    downloadCardPdf(file);
  };

  const openPdf = (file: CardPdfFile) => {
    const url = URL.createObjectURL(file.blob);
    const opened = window.open(url, '_blank');
    if (!opened) setMessage({ text: 'El navegador bloqueó la ventana. Usa Descargar.', error: true });
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  };

  if (!state) return <p className="text-sm text-slate-500">Cargando tarjetas…</p>;

  const designLabel = preset ? preset.label : designId === 'custom' ? 'Mi diseño' : 'Sin diseño';

  return (
    <div className="space-y-3">
      <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4">
          <div>
            <h2 className="text-sm font-semibold">Elaborar tarjetas en PDF</h2>
            <p className="mt-1 text-xs text-slate-600">
              Genera tarjetas tamaño tarjeta de crédito con código de barras <span className="font-mono">CRD-######</span>. El
              código se escanea al registrar la venta a crédito.
            </p>
          </div>

          <div className="space-y-2">
            <label className="block text-xs font-medium text-slate-700">
              Cantidad de tarjetas (1 a {MAX_CARD_BATCH})
              <input
                type="number"
                inputMode="numeric"
                min={1}
                max={MAX_CARD_BATCH}
                value={quantityText}
                onChange={(event) => setQuantityText(event.target.value)}
                className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </label>
            <div className="flex flex-wrap gap-1.5">
              {QUICK_QUANTITIES.map((value) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setQuantityText(String(value))}
                  className={`rounded-lg border px-2.5 py-1 text-xs ${
                    quantity === value ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-200 text-slate-600'
                  }`}
                >
                  {value}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2 rounded-xl bg-slate-50 p-3">
            <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
              <input
                type="checkbox"
                checked={useCustomStart}
                onChange={(event) => {
                  setUseCustomStart(event.target.checked);
                  setStartText(String(baseline));
                }}
              />
              Usar número inicial personalizado
            </label>
            {useCustomStart ? (
              <input
                type="number"
                inputMode="numeric"
                min={1}
                aria-label="Número inicial"
                value={startText}
                onChange={(event) => setStartText(event.target.value)}
                className="block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              />
            ) : (
              <p className="text-xs text-slate-600">Continúa después del último lote y de las tarjetas ya asignadas.</p>
            )}
            {validQuantity && validStart ? (
              <p className="font-mono text-xs font-semibold text-[#0045A5]">
                {formatLoyaltyBarcode(start)} → {formatLoyaltyBarcode(end)}
              </p>
            ) : (
              <p className="text-xs text-red-700">
                {validQuantity ? 'Escribe un número inicial válido.' : `Escribe una cantidad entre 1 y ${MAX_CARD_BATCH}.`}
              </p>
            )}
            {conflict && (
              <p className="text-xs text-red-700">
                {conflict.barcodeId} ya pertenece a {conflict.fullName}. Elige otro número inicial.
              </p>
            )}
            {!conflict && overlap && (
              <p className="text-xs text-amber-800">
                Este rango se cruza con el lote {formatLoyaltyBarcode(overlap.fromNumber)} a {formatLoyaltyBarcode(overlap.toNumber)}.
              </p>
            )}
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-medium text-slate-700">Diseño: {designLabel}</p>
              {custom && (
                <button type="button" disabled={busy} onClick={removeCustom} className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-red-700">
                  <Trash2 className="h-3.5 w-3.5" /> Borrar mi diseño
                </button>
              )}
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              <DesignTile label="Sin diseño" hint="Silueta limpia" selected={designId === 'none'} onClick={() => update({ designId: 'none' })}>
                <div className="h-full w-full rounded-md border border-[#0045A5] bg-white" />
              </DesignTile>
              {CARD_PRESETS.map((item) => (
                <DesignTile
                  key={item.id}
                  label={item.label}
                  hint={item.description}
                  selected={designId === item.id}
                  onClick={() => update({ designId: item.id })}
                >
                  <img src={renderCardPreset(item.id)} alt="" className="h-full w-full object-cover" />
                </DesignTile>
              ))}
              <DesignTile
                label="Mi diseño"
                hint={custom ? 'Imagen cargada' : 'Cargar JPG o PNG'}
                selected={designId === 'custom'}
                onClick={() => (custom ? update({ designId: 'custom' }) : fileRef.current?.click())}
              >
                {custom ? (
                  <img src={custom} alt="" className="h-full w-full object-cover" />
                ) : (
                  <div className="flex h-full w-full items-center justify-center bg-slate-50 text-[#0045A5]">
                    <Upload className="h-5 w-5" />
                  </div>
                )}
              </DesignTile>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={busy}
                onClick={() => fileRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-xs disabled:opacity-50"
              >
                <Upload className="h-3.5 w-3.5" /> {custom ? 'Cambiar mi diseño' : 'Cargar mi diseño'}
              </button>
              <label className="flex items-center gap-1.5 text-xs text-slate-700">
                <input type="checkbox" checked={showLogo} onChange={(event) => update({ showLogo: event.target.checked })} />
                Incluir logo CREDICEL
              </label>
            </div>
            <input
              ref={fileRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="hidden"
              onChange={(event) => {
                void upload(event.target.files?.[0]);
                event.target.value = '';
              }}
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-slate-700">Hoja</span>
            {(Object.keys(CARD_PAPERS) as CardPaper[]).map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={paper === option}
                onClick={() => update({ paper: option })}
                className={`rounded-lg border px-2.5 py-1 text-xs ${
                  paper === option ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-200 text-slate-600'
                }`}
              >
                {CARD_PAPERS[option].label}
              </button>
            ))}
          </div>

          <p className="rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-600">
            {layout.cols}×{layout.rows} = {layout.perPage} tarjetas por hoja · {layout.pages} {layout.pages === 1 ? 'hoja' : 'hojas'} ·{' '}
            {CARD_WIDTH_MM}×{CARD_HEIGHT_MM} mm
            {fileCount > 1 ? ` · ${fileCount} archivos PDF de hasta ${CARDS_PER_PDF_FILE} tarjetas` : ''}
          </p>

          <button
            type="button"
            disabled={busy || !validQuantity || !validStart || Boolean(conflict)}
            onClick={generate}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-slate-900 px-3 py-2.5 text-sm font-medium text-white disabled:opacity-50"
          >
            {progress ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
            {progress ? 'Generando…' : 'Generar PDF'}
          </button>
          {progress && (
            <div aria-live="polite" className="space-y-1">
              <div className="h-1.5 overflow-hidden rounded-full bg-slate-100">
                <div className="h-full bg-[#0045A5]" style={{ width: `${Math.round(progress.ratio * 100)}%` }} />
              </div>
              <p className="text-center text-xs text-slate-600">{progress.label}</p>
            </div>
          )}
          {message && <p className={`text-xs font-medium ${message.error ? 'text-red-700' : 'text-emerald-800'}`}>{message.text}</p>}
          {files.length > 0 && (
            <ul className="space-y-1.5">
              {files.map((file) => (
                <li key={file.filename} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs">
                  <span className="min-w-0 break-all font-mono text-[11px] text-slate-600">{file.filename}</span>
                  <span className="flex gap-1.5">
                    <button type="button" onClick={() => downloadAgain(file)} className="rounded-md border border-slate-300 px-2 py-1">
                      Descargar
                    </button>
                    <button type="button" onClick={() => openPdf(file)} className="inline-flex items-center gap-1 rounded-md border border-slate-300 px-2 py-1">
                      <Printer className="h-3 w-3" /> Abrir
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          )}
          <p className="text-[11px] text-slate-500">Al imprimir, elige tamaño real o escala 100% para que la tarjeta conserve su medida.</p>
        </section>

        <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4">
          <h2 className="text-sm font-semibold">Vista previa</h2>
          <div className="mx-auto w-full max-w-sm">
            <CardPreview code={previewCodes[0]} background={background} showLogo={showLogo} />
          </div>
          <p className="text-center text-xs text-slate-500">
            Primera hoja de {layout.pages} · {CARD_PAPERS[paper].label}
          </p>
          <div className="rounded-xl bg-slate-100 p-3">
            <div
              className="relative mx-auto w-full max-w-md bg-white shadow-sm"
              style={{ aspectRatio: `${layout.pageWidth} / ${layout.pageHeight}` }}
            >
              {previewCodes.map((code, index) => {
                const { x, y } = cardPosition(layout, index);
                return (
                  <div
                    key={code}
                    className="absolute"
                    style={{
                      left: `${(x / layout.pageWidth) * 100}%`,
                      top: `${(y / layout.pageHeight) * 100}%`,
                      width: `${(CARD_WIDTH_MM / layout.pageWidth) * 100}%`
                    }}
                  >
                    <CardPreview code={code} background={background} showLogo={showLogo} />
                  </div>
                );
              })}
            </div>
          </div>
        </section>
      </div>

      <section className="space-y-2 rounded-2xl border border-slate-200 bg-white p-4">
        <h2 className="text-sm font-semibold">Historial de lotes</h2>
        {batches.length === 0 ? (
          <p className="text-xs text-slate-500">Aún no hay lotes generados.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-left text-xs">
              <thead className="text-slate-500">
                <tr className="border-b border-slate-200">
                  {['Fecha', 'Desde', 'Hasta', 'Cantidad', 'Asignadas', 'Usuario', ''].map((head) => (
                    <th key={head} className="px-2 py-1.5 font-medium">
                      {head}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {batches.map((batch) => (
                  <tr key={batch.id} className="border-b border-slate-100 last:border-0">
                    <td className="px-2 py-1.5 text-slate-600">{when(batch.createdAt)}</td>
                    <td className="px-2 py-1.5 font-mono text-[#0045A5]">{formatLoyaltyBarcode(batch.fromNumber)}</td>
                    <td className="px-2 py-1.5 font-mono text-[#0045A5]">{formatLoyaltyBarcode(batch.toNumber)}</td>
                    <td className="px-2 py-1.5">{batch.quantity}</td>
                    <td className="px-2 py-1.5">{assignedInBatch(customers, batch)}</td>
                    <td className="px-2 py-1.5 text-slate-600">{batch.createdByName || '—'}</td>
                    <td className="px-2 py-1.5 text-right">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => reprint(batch.fromNumber, batch.toNumber - batch.fromNumber + 1)}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-300 px-2 py-1 disabled:opacity-50"
                      >
                        <Download className="h-3 w-3" /> Volver a descargar
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {batches.length > 0 && <p className="text-[11px] text-slate-500">Volver a descargar usa el diseño y la hoja que tienes elegidos ahora.</p>}
      </section>
    </div>
  );
}

function DesignTile({
  label,
  hint,
  selected,
  onClick,
  children
}: {
  label: string;
  hint: string;
  selected: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={`relative overflow-hidden rounded-xl border text-left ${
        selected ? 'border-[#0045A5] ring-2 ring-[#0045A5]/30' : 'border-slate-200 hover:border-slate-400'
      }`}
    >
      <div className="aspect-[85.6/53.98] w-full overflow-hidden">{children}</div>
      {selected && (
        <span className="absolute right-1.5 top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-[#0045A5] text-white ring-2 ring-white">
          <Check className="h-3 w-3" />
        </span>
      )}
      <div className="border-t border-slate-100 px-2 py-1.5">
        <p className="truncate text-xs font-semibold">{label}</p>
        <p className="truncate text-[10px] text-slate-500">{hint}</p>
      </div>
    </button>
  );
}

const CardPreview = memo(function CardPreview({
  code,
  background,
  showLogo
}: {
  code: string;
  background: string | null;
  showLogo: boolean;
}) {
  const { modules, bars } = useMemo(() => code128Bars(code), [code]);
  const unit = CARD_ART.barcodeWidth / modules;
  const bx = (CARD_WIDTH_MM - CARD_ART.barcodeWidth) / 2;
  const by = CARD_ART.barcodeY;
  return (
    <svg viewBox={`0 0 ${CARD_WIDTH_MM} ${CARD_HEIGHT_MM}`} className="block w-full" role="img" aria-label={`Tarjeta ${code}`}>
      {background && <image href={background} width={CARD_WIDTH_MM} height={CARD_HEIGHT_MM} preserveAspectRatio="none" />}
      <rect
        x={0.15}
        y={0.15}
        width={CARD_WIDTH_MM - 0.3}
        height={CARD_HEIGHT_MM - 0.3}
        rx={2.5}
        fill={background ? 'none' : '#fff'}
        stroke={background ? '#b4becd' : '#0045A5'}
        strokeWidth={background ? 0.2 : 0.35}
      />
      {showLogo && (
        <image
          href={CARD_LOGO_URL}
          x={CARD_WIDTH_MM - CARD_ART.logoWidth - CARD_ART.logoMargin}
          y={CARD_ART.logoMargin}
          width={CARD_ART.logoWidth}
          height={CARD_ART.logoHeight}
        />
      )}
      <rect
        x={bx - CARD_ART.bandPad}
        y={by - CARD_ART.bandPad}
        width={CARD_ART.barcodeWidth + CARD_ART.bandPad * 2}
        height={CARD_ART.barcodeHeight + CARD_ART.bandExtra}
        rx={1.2}
        fill="#fff"
      />
      <g fill="#000" shapeRendering="crispEdges">
        {bars.map(([start, width]) => (
          <rect key={start} x={bx + start * unit} y={by} width={width * unit} height={CARD_ART.barcodeHeight} />
        ))}
      </g>
      <text
        x={CARD_WIDTH_MM / 2}
        y={by + CARD_ART.barcodeHeight + CARD_ART.textOffset}
        textAnchor="middle"
        fontFamily="Helvetica, Arial, sans-serif"
        fontWeight={700}
        fontSize={2.82}
        fill="#212529"
      >
        {code}
      </text>
    </svg>
  );
});
