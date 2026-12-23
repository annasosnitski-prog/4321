import { Receipt, BusinessSettings } from '../db/types';
import { formatDate, formatCurrency, PAYMENT_RU, PAYMENT_HE } from './formatting';

// One real PDF file with one kabala per A4 page, built without a PDF library.
// Each page is drawn on a canvas and embedded as an image: the browser does the
// Hebrew/Russian fonts and right-to-left layout, so no fonts need to be shipped.
// The content mirrors buildReceiptHTML in pdfPrint.ts; keep the two in sync.

// Page layout in CSS px at 96 dpi (A4), rendered at RENDER_SCALE (~190 dpi).
const PAGE_W = 794;
const PAGE_H = 1123;
const RENDER_SCALE = 2;
const MARGIN_Y = 56;
const CONTENT_W = 600;
const PAD = 16;
const FONT = 'Arial, Helvetica, sans-serif';

// ─── Drawing ─────────────────────────────────────────────────────────────────

type Ctx = CanvasRenderingContext2D;

function setFont(ctx: Ctx, size: number, weight: number, color: string): void {
  ctx.font = `${weight} ${size}px ${FONT}`;
  ctx.fillStyle = color;
}

// Isolated left-to-right, so the minus and ₪ stay in front of the number
// inside right-to-left text.
function money(amount: number): string {
  return `\u2066${formatCurrency(amount)}\u2069`;
}

function wrapText(ctx: Ctx, text: string, maxWidth: number): string[] {
  const lines: string[] = [];
  let line = '';
  // Not \s: the non-breaking space inside amounts ("1 250") must survive.
  for (const word of text.split(/[ \t\r\n]+/).filter(Boolean)) {
    const candidate = line ? `${line} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      line = candidate;
      continue;
    }
    if (line) lines.push(line);
    line = '';
    // A single word wider than the line (e.g. a long link) is split by characters.
    for (const ch of word) {
      if (line && ctx.measureText(line + ch).width > maxWidth) {
        lines.push(line);
        line = '';
      }
      line += ch;
    }
  }
  if (line) lines.push(line);
  return lines;
}

// Draws one kabala in a CONTENT_W wide column starting at (0, 0).
// Returns the height used.
function drawReceipt(ctx: Ctx, r: Receipt, s: BusinessSettings): number {
  const isStorno = r.docType === 'storno';
  const right = CONTENT_W;
  let y = 0;

  ctx.direction = 'rtl';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';

  function text(
    value: string,
    size: number,
    { weight = 400, color = '#111', lineHeight = 1.6, inset = 0 } = {}
  ): void {
    setFont(ctx, size, weight, color);
    for (const line of wrapText(ctx, value, CONTENT_W - inset * 2)) {
      ctx.fillText(line, right - inset, y + (size * lineHeight) / 2);
      y += size * lineHeight;
    }
  }

  function rule(height: number, color: string, inset = 0): void {
    ctx.fillStyle = color;
    ctx.fillRect(inset, y, CONTENT_W - inset * 2, height);
    y += height;
  }

  // Label on the right, value on the left; long values wrap.
  function row(label: string, value: string): void {
    y += 6;
    const top = y;
    text(label, 15, { color: '#666', inset: PAD });
    const labelBottom = y;
    const labelWidth = ctx.measureText(label).width;
    setFont(ctx, 15, 600, '#111');
    const lines = wrapText(ctx, value, CONTENT_W - PAD * 2 - labelWidth - 24);
    const width = Math.max(0, ...lines.map((l) => ctx.measureText(l).width));
    y = top;
    for (const line of lines) {
      ctx.fillText(line, PAD + width, y + 12);
      y += 24;
    }
    y = Math.max(y, labelBottom) + 6;
  }

  function block(label: string, body: () => void): void {
    y += 14;
    const top = y;
    y += PAD;
    text(label, 12, { weight: 700, color: '#888', inset: PAD });
    y += 4;
    body();
    y += PAD;
    ctx.strokeStyle = '#d8d8d8';
    ctx.lineWidth = 1;
    ctx.strokeRect(0.5, top + 0.5, CONTENT_W - 1, y - top - 1);
  }

  // Header
  text(isStorno ? 'זיכוי' : 'קבלה', 46, { weight: 900, lineHeight: 1.15 });
  text(isStorno ? 'REFUND' : 'RECEIPT', 13, { color: '#888' });
  y += 10;
  text(`מספר ${r.receiptNumber}`, 19, { weight: 700 });
  text(`תאריך: ${formatDate(r.date)}`, 15);
  if (isStorno) text(`בגין קבלה מספר ${r.relatedReceiptNumber}`, 15);
  if (r.correctsReceiptNumber !== undefined) {
    text(`מחליפה קבלה מספר ${r.correctsReceiptNumber}`, 15);
  }
  y += 12;
  text(s.ownerName, 15, { weight: 700, color: '#333' });
  text(`עוסק פטור  |  מס' עוסק: ${s.oseqNumber}`, 15, { color: '#333' });
  if (s.address) text(s.address, 15, { color: '#333' });
  if (s.phone) text(`טל': ${s.phone}`, 15, { color: '#333' });
  if (s.email) text(s.email, 15, { color: '#333' });
  y += 16;
  rule(2.5, '#111');
  y += 8;

  block('התקבל מ / Получено от', () => text(r.clientName, 19, { weight: 700, inset: PAD }));

  block('פירוט / Детали', () => {
    row('שירות / Услуга', r.description);
    rule(1, '#eee', PAD);
    row('כמות / Кол-во', String(r.quantity));
    rule(1, '#eee', PAD);
    row("מחיר יח' / Цена за ед.", money(r.unitPrice));
  });

  // Total
  y += 20;
  rule(2.5, '#111');
  y += 14;
  const totalTop = y;
  text('סה"כ / Итого', 26, { weight: 900 });
  const amount = money(r.totalAmount);
  ctx.fillText(amount, ctx.measureText(amount).width, totalTop + (26 * 1.6) / 2);
  y += 6;

  block('אמצעי תשלום / Способ оплаты', () =>
    text(
      `${PAYMENT_HE[r.paymentMethod] || r.paymentMethod}  /  ${PAYMENT_RU[r.paymentMethod] || r.paymentMethod}`,
      16,
      { weight: 600, inset: PAD }
    )
  );

  const note = r.note;
  if (note) block('הערה / Примечание', () => text(note, 15, { color: '#444', inset: PAD }));

  // Footer
  y += 30;
  rule(1, '#ddd');
  y += 14;
  setFont(ctx, 13, 400, '#777');
  ctx.textAlign = 'center';
  ctx.fillText('עוסק פטור — לא נגבה מע״מ', CONTENT_W / 2, y + 10);
  return y + 20;
}

function drawPage(ctx: Ctx, r: Receipt, s: BusinessSettings): void {
  function clear(): void {
    ctx.setTransform(RENDER_SCALE, 0, 0, RENDER_SCALE, 0, 0);
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, PAGE_W, PAGE_H);
  }

  function draw(scale: number): number {
    clear();
    ctx.translate((PAGE_W - CONTENT_W * scale) / 2, MARGIN_Y);
    ctx.scale(scale, scale);
    return drawReceipt(ctx, r, s);
  }

  // A kabala with a very long text is shrunk so it still fits on its own page.
  const available = PAGE_H - MARGIN_Y * 2;
  const height = draw(1);
  if (height > available) draw(available / height);
}

function canvasToJpeg(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error('Не удалось создать страницу PDF'));
          return;
        }
        blob.arrayBuffer().then((b) => resolve(new Uint8Array(b)), reject);
      },
      'image/jpeg',
      0.85
    );
  });
}

// ─── PDF container ───────────────────────────────────────────────────────────

// Minimal PDF: every page is a full-page JPEG. Objects 1 and 2 are the catalog
// and the page tree; each page then takes three objects (page, contents, image).
function buildImagePdf(jpegs: Uint8Array[], widthPx: number, heightPx: number): Blob {
  const W = 595.28; // A4 in points
  const H = 841.89;
  const encoder = new TextEncoder();
  const parts: BlobPart[] = [];
  const offsets: number[] = [];
  let length = 0;

  function push(part: string | Uint8Array): void {
    const bytes = typeof part === 'string' ? encoder.encode(part) : part;
    parts.push(bytes as BlobPart);
    length += bytes.length;
  }

  function object(id: number, dict: string, stream?: string | Uint8Array): void {
    offsets[id] = length;
    push(`${id} 0 obj\n${dict}\n`);
    if (stream !== undefined) {
      push('stream\n');
      push(stream);
      push('\nendstream\n');
    }
    push('endobj\n');
  }

  push('%PDF-1.4\n');
  push(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a])); // marks the file as binary

  const kids = jpegs.map((_, i) => `${3 + i * 3} 0 R`).join(' ');
  object(1, '<< /Type /Catalog /Pages 2 0 R >>');
  object(2, `<< /Type /Pages /Count ${jpegs.length} /Kids [${kids}] >>`);

  jpegs.forEach((jpeg, i) => {
    const id = 3 + i * 3;
    const contents = `q ${W} 0 0 ${H} 0 0 cm /Im Do Q`;
    object(
      id,
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Contents ${id + 1} 0 R ` +
        `/Resources << /XObject << /Im ${id + 2} 0 R >> >> >>`
    );
    object(id + 1, `<< /Length ${contents.length} >>`, contents);
    object(
      id + 2,
      `<< /Type /XObject /Subtype /Image /Width ${widthPx} /Height ${heightPx} ` +
        `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>`,
      jpeg
    );
  });

  const xref = length;
  const size = 3 + jpegs.length * 3;
  push(`xref\n0 ${size}\n0000000000 65535 f \n`);
  for (let id = 1; id < size; id++) {
    push(`${String(offsets[id]).padStart(10, '0')} 00000 n \n`);
  }
  push(`trailer\n<< /Size ${size} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);

  return new Blob(parts, { type: 'application/pdf' });
}

// ─── Actions ─────────────────────────────────────────────────────────────────

function isIOS(): boolean {
  // iPadOS reports itself as a Mac, but no Mac has a touch screen.
  return (
    /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)
  );
}

async function saveFile(blob: Blob, name: string): Promise<void> {
  // An installed iOS app has no download manager; the share sheet offers
  // "Save to Files" instead.
  if (isIOS()) {
    const file = new File([blob], name, { type: blob.type });
    if (navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file] });
        return;
      } catch (e) {
        if ((e as Error).name === 'AbortError') return;
        // Otherwise fall through to a normal download.
      }
    }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}

export async function downloadReceiptsPdf(
  receipts: Receipt[],
  s: BusinessSettings,
  onProgress: (done: number) => void
): Promise<void> {
  if (!receipts.length) return;

  const canvas = document.createElement('canvas');
  canvas.width = PAGE_W * RENDER_SCALE;
  canvas.height = PAGE_H * RENDER_SCALE;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Не удалось создать страницу PDF');

  const sorted = [...receipts].sort((a, b) => a.receiptNumber - b.receiptNumber);
  const jpegs: Uint8Array[] = [];
  for (const r of sorted) {
    drawPage(ctx, r, s);
    jpegs.push(await canvasToJpeg(canvas));
    onProgress(jpegs.length);
  }

  const first = sorted[0].receiptNumber;
  const last = sorted[sorted.length - 1].receiptNumber;
  const name = first === last ? `kabala-${first}.pdf` : `kabalot-${first}-${last}.pdf`;
  await saveFile(buildImagePdf(jpegs, canvas.width, canvas.height), name);
}
