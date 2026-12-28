import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Camera } from 'lucide-react';
import { parseLoyaltyBarcode } from '../lib/loyaltyBarcode';
import { openRearCamera } from './LoyaltyCameraCapture';

type NativeDetector = { detect: (source: HTMLVideoElement) => Promise<{ rawValue: string }[]> };
type NativeDetectorCtor = {
  new (options: { formats: string[] }): NativeDetector;
  getSupportedFormats?: () => Promise<string[]>;
};

export default function LoyaltyBarcodeScanner({ onScan }: { onScan: (barcodeId: string) => void }) {
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState('');
  const videoRef = useRef<HTMLVideoElement>(null);
  const onScanRef = useRef(onScan);
  onScanRef.current = onScan;

  useEffect(() => {
    if (!open) return;
    let stopped = false;
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let controls: { stop: () => void } | null = null;
    setMessage('');

    const accept = (raw: string) => {
      if (stopped) return;
      const parsed = parseLoyaltyBarcode(raw);
      if (parsed.ok === false) {
        setMessage('Ese código no es de una tarjeta CREDICEL.');
        return;
      }
      stopped = true;
      setOpen(false);
      onScanRef.current(parsed.barcodeId);
    };

    const start = async () => {
      stream = await openRearCamera();
      const video = videoRef.current;
      if (stopped || !video) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      video.srcObject = stream;
      await video.play();
      const Native = (window as unknown as { BarcodeDetector?: NativeDetectorCtor }).BarcodeDetector;
      const formats = Native ? await Native.getSupportedFormats?.().catch(() => [] as string[]) : [];
      if (stopped) return;
      if (Native && formats?.includes('code_128')) {
        const detector = new Native({ formats: ['code_128'] });
        const loop = async () => {
          if (stopped) return;
          try {
            const found = await detector.detect(video);
            if (found[0]?.rawValue) accept(found[0].rawValue);
          } catch {
            // Un cuadro sin leer no detiene la cámara.
          }
          if (!stopped) timer = setTimeout(loop, 200);
        };
        void loop();
        return;
      }
      const [{ BrowserMultiFormatReader }, { BarcodeFormat, DecodeHintType }] = await Promise.all([
        import('@zxing/browser'),
        import('@zxing/library')
      ]);
      if (stopped) return;
      const hints = new Map<number, unknown>([
        [DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.CODE_128]],
        [DecodeHintType.TRY_HARDER, true]
      ]);
      const reader = new BrowserMultiFormatReader(hints as Map<any, any>, { delayBetweenScanAttempts: 150 });
      controls = await reader.decodeFromStream(stream, video, (result) => {
        if (result) accept(result.getText());
      });
      if (stopped) controls.stop();
    };

    start().catch((err) => {
      if (stopped) return;
      const denied = err instanceof DOMException && err.name === 'NotAllowedError';
      setMessage(denied ? 'La cámara está bloqueada. Permite la cámara para este sitio.' : 'No se pudo abrir la cámara.');
    });

    return () => {
      stopped = true;
      clearTimeout(timer);
      controls?.stop();
      stream?.getTracks().forEach((track) => track.stop());
    };
  }, [open]);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-700"
      >
        <Camera className="h-4 w-4" /> Escanear con cámara
      </button>
      {open &&
        createPortal(
          <div className="fixed inset-0 z-[90] flex flex-col bg-slate-950/95" role="dialog" aria-label="Escanear tarjeta">
            <div className="flex items-center justify-between px-4 py-3 text-white">
              <p className="text-sm font-semibold">Apunta al código de barras de la tarjeta</p>
              <button type="button" onClick={() => setOpen(false)} className="rounded-lg bg-white px-3 py-1.5 text-xs text-slate-900">
                Cerrar
              </button>
            </div>
            <div className="relative flex min-h-0 flex-1 items-center justify-center px-3 pb-4">
              <video ref={videoRef} className="max-h-full max-w-full rounded-xl bg-black" playsInline muted autoPlay />
              <div className="pointer-events-none absolute h-28 w-72 max-w-[80%] rounded-xl border-2 border-white/80" />
            </div>
            {message && <p className="px-4 pb-4 text-center text-xs text-amber-200">{message}</p>}
          </div>,
          document.body
        )}
    </>
  );
}
