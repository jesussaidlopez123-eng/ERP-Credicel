import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { compressLoyaltyPhoto } from '../lib/loyaltyPhoto';

type Props = {
  label: string;
  photoDataUrl?: string;
  onPhoto: (photoDataUrl: string) => void;
  onError?: (message: string) => void;
  /** Más resolución para leer la INE. */
  detail?: boolean;
};

export async function openRearCamera(): Promise<MediaStream> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error('Esta tablet no permite abrir la cámara desde el sistema.');
  }
  try {
    return await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }
    });
  } catch {
    return navigator.mediaDevices.getUserMedia({ audio: false, video: true });
  }
}

export default function LoyaltyCameraCapture({ label, photoDataUrl, onPhoto, onError, detail = false }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  const stopCamera = () => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
  };

  useEffect(() => () => stopCamera(), []);

  useEffect(() => {
    if (!open) {
      stopCamera();
      return;
    }
    let cancelled = false;
    setMessage('');
    void openRearCamera()
      .then(async (stream) => {
        if (cancelled) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        streamRef.current = stream;
        const video = videoRef.current;
        if (!video) return;
        video.srcObject = stream;
        await video.play();
      })
      .catch((err) => {
        const denied = err instanceof DOMException && (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError');
        setMessage(
          denied
            ? 'La tablet bloqueó la cámara. Permite la cámara para este sitio y vuelve a intentar.'
            : err instanceof Error
              ? err.message
              : 'No se pudo abrir la cámara.'
        );
      });
    return () => {
      cancelled = true;
      stopCamera();
    };
  }, [open]);

  const fail = (text: string) => {
    setMessage(text);
    onError?.(text);
  };

  const takePhoto = async () => {
    const video = videoRef.current;
    if (!video || video.videoWidth < 2) {
      fail('La cámara todavía no muestra imagen. Espera un momento.');
      return;
    }
    setBusy(true);
    try {
      const canvas = document.createElement('canvas');
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('No se pudo tomar la foto.');
      ctx.drawImage(video, 0, 0);
      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob((next) => (next ? resolve(next) : reject(new Error('No se pudo tomar la foto.'))), 'image/jpeg', 0.9);
      });
      const photo = await compressLoyaltyPhoto(blob, detail ? 1800 : undefined);
      onPhoto(photo);
      setOpen(false);
      setMessage('');
    } catch (err) {
      fail(err instanceof Error ? err.message : 'No se pudo tomar la foto.');
    } finally {
      setBusy(false);
    }
  };

  const fromFile = (file?: File) => {
    if (!file) return;
    setBusy(true);
    void compressLoyaltyPhoto(file, detail ? 1800 : undefined)
      .then((photo) => {
        onPhoto(photo);
        setMessage('');
      })
      .catch((err) => fail(err instanceof Error ? err.message : 'No se pudo leer la foto.'))
      .finally(() => setBusy(false));
  };

  return (
    <div className="space-y-2">
      <p className="text-xs font-bold text-slate-700">{label}</p>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="rounded-lg bg-slate-900 px-3 py-2 text-xs text-white"
        >
          {photoDataUrl ? 'Tomar otra foto' : 'Tomar foto con la cámara'}
        </button>
        <label className="rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-700 cursor-pointer">
          Elegir foto
          <input
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              fromFile(file);
            }}
          />
        </label>
      </div>
      {busy && !open && <p className="text-[11px] text-slate-500">Preparando la foto…</p>}
      {photoDataUrl && (
        <img src={photoDataUrl} alt={label} className="h-24 rounded-lg border border-slate-200 object-cover" />
      )}
      {message && !open && <p className="text-[11px] text-rose-700">{message}</p>}

      {open && createPortal(
        <div data-loyalty-overlay className="fixed inset-0 z-[80] bg-slate-950/90 flex flex-col">
          <div className="flex items-center justify-between px-4 py-3 text-white">
            <p className="text-sm font-semibold">{label}</p>
            <button type="button" onClick={() => setOpen(false)} className="text-xs underline">
              Cerrar
            </button>
          </div>
          <div className="flex-1 min-h-0 flex items-center justify-center px-3">
            <video
              ref={videoRef}
              className="max-h-full max-w-full rounded-xl bg-black"
              playsInline
              muted
              autoPlay
            />
          </div>
          {message && <p className="px-4 py-2 text-center text-xs text-amber-200">{message}</p>}
          <div className="p-4 flex justify-center">
            <button
              type="button"
              disabled={busy}
              onClick={() => void takePhoto()}
              className="rounded-full bg-white px-6 py-3 text-sm font-semibold text-slate-900 disabled:opacity-50"
            >
              {busy ? 'Guardando…' : 'Capturar'}
            </button>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}
