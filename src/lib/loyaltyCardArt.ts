import logoUrl from '../assets/credicel-logo-card.png';
import { cardPreset, type CardPresetId } from './loyaltyCardPrint';

export const CARD_LOGO_URL = logoUrl;

const W = 1012;
const H = 638;

function canvas2d() {
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('El navegador no puede dibujar la tarjeta.');
  return { canvas, ctx };
}

const presetCache = new Map<CardPresetId, string>();

export function renderCardPreset(id: CardPresetId): string {
  const cached = presetCache.get(id);
  if (cached) return cached;
  const preset = cardPreset(id);
  if (!preset) throw new Error('Diseño desconocido.');
  const { canvas, ctx } = canvas2d();
  const scale = W / 856;
  const gradient = ctx.createLinearGradient(0, 0, W, H);
  gradient.addColorStop(0, preset.gradient[0]);
  gradient.addColorStop(1, preset.gradient[1]);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, W, H);
  ctx.globalAlpha = 0.92;
  ctx.fillStyle = preset.accentColor;
  ctx.fillRect(0, H - 36 * scale, W, 36 * scale);
  ctx.globalAlpha = 1;
  ctx.fillStyle = preset.textColor;
  ctx.font = `700 ${Math.round(54 * scale)}px Arial, Helvetica, sans-serif`;
  ctx.textBaseline = 'top';
  ctx.fillText('CREDICEL', 48 * scale, 40 * scale);
  const url = canvas.toDataURL('image/jpeg', 0.9);
  presetCache.set(id, url);
  return url;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('No se pudo leer la imagen.'));
    image.src = src;
  });
}

/** Recorta la imagen al tamaño de la tarjeta y la deja ligera para guardarla. */
export async function prepareCustomCardBackground(file: File): Promise<string> {
  if (!/^image\/(jpe?g|png|webp)$/i.test(file.type)) throw new Error('Usa una imagen JPG o PNG.');
  const src = URL.createObjectURL(file);
  try {
    const image = await loadImage(src);
    const { canvas, ctx } = canvas2d();
    const scale = Math.max(W / image.width, H / image.height);
    const w = image.width * scale;
    const h = image.height * scale;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, W, H);
    ctx.drawImage(image, (W - w) / 2, (H - h) / 2, w, h);
    let quality = 0.88;
    let url = canvas.toDataURL('image/jpeg', quality);
    while (url.length > 600_000 && quality > 0.4) {
      quality -= 0.1;
      url = canvas.toDataURL('image/jpeg', quality);
    }
    if (url.length > 800_000) throw new Error('La imagen es demasiado pesada. Prueba con otra.');
    return url;
  } finally {
    URL.revokeObjectURL(src);
  }
}

let logoData: Promise<string> | null = null;

export function cardLogoDataUrl(): Promise<string> {
  logoData ??= fetch(CARD_LOGO_URL)
    .then((res) => {
      if (!res.ok) throw new Error('No se pudo cargar el logo de CREDICEL.');
      return res.blob();
    })
    .then(
      (blob) =>
        new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.onerror = () => reject(new Error('No se pudo leer el logo de CREDICEL.'));
          reader.readAsDataURL(blob);
        })
    )
    .catch((err) => {
      logoData = null;
      throw err;
    });
  return logoData;
}
