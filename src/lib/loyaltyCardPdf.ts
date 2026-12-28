import { jsPDF } from 'jspdf';
import {
  CARD_ART,
  CARD_HEIGHT_MM,
  CARD_WIDTH_MM,
  CARDS_PER_PDF_FILE,
  cardPosition,
  cardSheetLayout,
  code128Bars,
  type CardPaper
} from './loyaltyCardPrint';

export type CardPdfOptions = {
  codes: string[];
  backgroundDataUrl?: string | null;
  logoDataUrl?: string | null;
  paper?: CardPaper;
  cardsPerFile?: number;
  onProgress?: (done: number, total: number) => void;
};

export type CardPdfFile = { blob: Blob; filename: string };

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function imageFormat(dataUrl: string): 'PNG' | 'JPEG' {
  return dataUrl.startsWith('data:image/png') ? 'PNG' : 'JPEG';
}

export async function buildCardPdf(options: CardPdfOptions): Promise<Blob> {
  const { codes, backgroundDataUrl, logoDataUrl } = options;
  if (!codes.length) throw new Error('No hay códigos para imprimir.');
  const layout = cardSheetLayout(codes.length, options.paper || 'a4');
  const doc = new jsPDF({ unit: 'mm', format: layout.paper, orientation: 'portrait', compress: true });
  doc.setProperties({ title: `Tarjetas CREDICEL ${codes[0]} a ${codes[codes.length - 1]}` });

  for (let i = 0; i < codes.length; i += 1) {
    if (i > 0 && i % layout.perPage === 0) {
      doc.addPage(layout.paper, 'portrait');
      await tick();
    }
    const code = codes[i];
    const { x, y } = cardPosition(layout, i % layout.perPage);

    if (backgroundDataUrl) {
      doc.addImage(backgroundDataUrl, imageFormat(backgroundDataUrl), x, y, CARD_WIDTH_MM, CARD_HEIGHT_MM, 'card-bg', 'FAST');
      doc.setDrawColor(180, 190, 205);
      doc.setLineWidth(0.2);
      doc.roundedRect(x, y, CARD_WIDTH_MM, CARD_HEIGHT_MM, 2.5, 2.5, 'S');
    } else {
      doc.setDrawColor(0, 69, 165);
      doc.setLineWidth(0.35);
      doc.setFillColor(255, 255, 255);
      doc.roundedRect(x, y, CARD_WIDTH_MM, CARD_HEIGHT_MM, 2.5, 2.5, 'FD');
    }

    if (logoDataUrl) {
      doc.addImage(
        logoDataUrl,
        'PNG',
        x + CARD_WIDTH_MM - CARD_ART.logoWidth - CARD_ART.logoMargin,
        y + CARD_ART.logoMargin,
        CARD_ART.logoWidth,
        CARD_ART.logoHeight,
        'card-logo',
        'FAST'
      );
    }

    const bx = x + (CARD_WIDTH_MM - CARD_ART.barcodeWidth) / 2;
    const by = y + CARD_ART.barcodeY;
    doc.setFillColor(255, 255, 255);
    doc.roundedRect(
      bx - CARD_ART.bandPad,
      by - CARD_ART.bandPad,
      CARD_ART.barcodeWidth + CARD_ART.bandPad * 2,
      CARD_ART.barcodeHeight + CARD_ART.bandExtra,
      1.2,
      1.2,
      'F'
    );

    const { modules, bars } = code128Bars(code);
    const unit = CARD_ART.barcodeWidth / modules;
    doc.setFillColor(0, 0, 0);
    for (const [start, width] of bars) doc.rect(bx + start * unit, by, width * unit, CARD_ART.barcodeHeight, 'F');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(33, 37, 41);
    doc.text(code, x + CARD_WIDTH_MM / 2, by + CARD_ART.barcodeHeight + CARD_ART.textOffset, { align: 'center' });
    options.onProgress?.(i + 1, codes.length);
  }
  return doc.output('blob');
}

export async function buildCardPdfFiles(options: CardPdfOptions): Promise<CardPdfFile[]> {
  const perFile = Math.max(1, options.cardsPerFile || CARDS_PER_PDF_FILE);
  const total = Math.ceil(options.codes.length / perFile);
  const files: CardPdfFile[] = [];
  for (let index = 0; index < total; index += 1) {
    const offset = index * perFile;
    const slice = options.codes.slice(offset, offset + perFile);
    const blob = await buildCardPdf({
      ...options,
      codes: slice,
      onProgress: (done) => options.onProgress?.(offset + done, options.codes.length)
    });
    const part = total > 1 ? `-parte-${index + 1}-de-${total}` : '';
    files.push({ blob, filename: `tarjetas-${slice[0]}-${slice[slice.length - 1]}${part}.pdf` });
    await tick();
  }
  return files;
}

export function downloadCardPdf(file: CardPdfFile) {
  const url = URL.createObjectURL(file.blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = file.filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
