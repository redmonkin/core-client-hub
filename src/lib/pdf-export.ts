import DOMPurify from 'dompurify';
import { safeHexColor, safeHttpUrl } from '@/lib/sanitize';

/** The sender's branding, drawn as a letterhead on every page. */
export interface PdfBranding {
  companyName?: string | null;
  logoUrl?: string | null;
  primaryColor?: string | null;
  website?: string | null;
  email?: string | null;
}

export interface PdfOptions {
  /** Adds a letterhead (logo, company name, brand colour) to every page. */
  branding?: PdfBranding | null;
  /** Shown in the page footer next to the page number. */
  title?: string;
}

const A4_WIDTH_MM = 210;
const A4_HEIGHT_MM = 297;
const SIDE_MARGIN_MM = 15;
const CONTENT_WIDTH_MM = A4_WIDTH_MM - SIDE_MARGIN_MM * 2;
// The content is laid out at this width in CSS pixels, then scaled to the page.
const CONTENT_WIDTH_PX = 680;
const PX_PER_MM = CONTENT_WIDTH_PX / CONTENT_WIDTH_MM;
// Big enough to stay sharp, small enough for every browser's canvas limit
// (Safari caps a canvas at 16.7M pixels).
const MAX_CANVAS_PIXELS = 14_000_000;

const BODY_STYLES = `
  .pdf-content {
    font-family: 'Poppins', 'Segoe UI', system-ui, sans-serif;
    font-size: 13px;
    line-height: 1.65;
    color: #1f2937;
    width: ${CONTENT_WIDTH_PX}px;
    word-wrap: break-word;
  }
  .pdf-content > :first-child { margin-top: 0; }
  .pdf-content h1 { font-size: 24px; font-weight: 700; margin: 24px 0 12px; color: #111827; line-height: 1.3; }
  .pdf-content h2 { font-size: 18px; font-weight: 600; margin: 22px 0 8px; color: #111827; line-height: 1.35; }
  .pdf-content h3 { font-size: 15px; font-weight: 600; margin: 18px 0 6px; color: #111827; line-height: 1.4; }
  .pdf-content p { margin: 0 0 10px; }
  .pdf-content p:empty { display: none; }
  .pdf-content strong, .pdf-content b { font-weight: 600; color: #111827; }
  .pdf-content em, .pdf-content i { font-style: italic; }
  .pdf-content ul, .pdf-content ol { list-style: none; margin: 6px 0 12px; padding-left: 26px; }
  .pdf-content li { position: relative; margin: 0 0 5px; }
  .pdf-content li > p { margin: 0; }
  .pdf-content li > ul, .pdf-content li > ol { margin: 5px 0 0; }
  .pdf-content .pdf-marker { position: absolute; left: -26px; top: 0; width: 20px; text-align: right; color: #4b5563; }
  .pdf-content blockquote { border-left: 3px solid #d1d5db; margin: 12px 0; padding: 6px 14px; color: #4b5563; font-style: italic; }
  .pdf-content hr { border: none; border-top: 1px solid #e5e7eb; margin: 18px 0; }
  .pdf-content table { width: 100%; border-collapse: collapse; margin: 14px 0; font-size: 12px; }
  .pdf-content table th { background: #f3f4f6; border-bottom: 2px solid #e5e7eb; padding: 7px 10px; text-align: left; font-weight: 600; color: #374151; }
  .pdf-content table td { padding: 7px 10px; border-bottom: 1px solid #e5e7eb; vertical-align: top; }
  .pdf-content table td p, .pdf-content table th p { margin: 0 0 4px; }
  .pdf-content table tfoot td { font-weight: 600; }
  .pdf-content img { max-width: 100%; height: auto; }
`;

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/**
 * html2canvas places list markers at the top of the item box, so with a
 * paragraph inside each item they float above the text. Draw them as text
 * instead, aligned with the first line.
 */
function drawListMarkers(root: HTMLElement) {
  root.querySelectorAll('ul, ol').forEach((list) => {
    const ordered = list.tagName === 'OL';
    const depth = (() => {
      let d = 0;
      for (let el = list.parentElement; el && el !== root; el = el.parentElement) {
        if (el.tagName === 'UL' || el.tagName === 'OL') d++;
      }
      return d;
    })();
    const start = ordered ? Number(list.getAttribute('start')) || 1 : 1;
    Array.from(list.children)
      .filter((child) => child.tagName === 'LI')
      .forEach((li, i) => {
        const marker = document.createElement('span');
        marker.className = 'pdf-marker';
        marker.textContent = ordered ? `${start + i}.` : ['•', '◦', '▪'][depth % 3];
        li.insertBefore(marker, li.firstChild);
      });
  });
}

// depth: how good a boundary the box starts. -1 a heading, 0 a top-level
// block, 1+ an item that many lists deep.
interface Box { top: number; bottom: number; heading: boolean; blockStart: boolean; depth: number }

/**
 * Everything a page break must not cut through: each line of text, each
 * table row, image and rule. Positions are in CSS pixels from the top of root.
 */
function collectBoxes(root: HTMLElement): Box[] {
  const origin = root.getBoundingClientRect().top;
  const boxes: Box[] = [];
  const isHeading = (el: Element | null) => !!el?.closest('h1, h2, h3, h4');
  const listDepth = (el: Element | null) => {
    let d = 0;
    for (let e = el; e && e !== root; e = e.parentElement) if (e.tagName === 'LI') d++;
    return d;
  };

  root.querySelectorAll('tr, img, hr').forEach((el) => {
    const r = el.getBoundingClientRect();
    if (r.height > 0) boxes.push({ top: r.top - origin, bottom: r.bottom - origin, heading: false, blockStart: true, depth: listDepth(el) });
  });

  const doc = root.ownerDocument;
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const range = doc.createRange();
  const seenBlocks = new Set<Element>();
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.textContent?.trim() || node.parentElement?.closest('tr')) continue;
    range.selectNodeContents(node);
    const heading = isHeading(node.parentElement);
    const block = node.parentElement?.closest('p, li, h1, h2, h3, h4, blockquote') ?? null;
    // A text rect covers the glyphs' font box only; widen it to the full line
    // height so a break falls between lines, clear of ascenders and descenders.
    const lineHeight = parseFloat(doc.defaultView!.getComputedStyle(node.parentElement!).lineHeight);
    for (const r of Array.from(range.getClientRects())) {
      if (r.height <= 0) continue;
      const pad = Number.isFinite(lineHeight) ? Math.max(0, (lineHeight - r.height) / 2) : 2;
      const blockStart = !!block && !seenBlocks.has(block);
      if (block) seenBlocks.add(block);
      const depth = heading ? -1 : listDepth(block);
      boxes.push({ top: r.top - origin - pad, bottom: r.bottom - origin + pad, heading, blockStart, depth });
    }
  }
  return boxes.sort((a, b) => a.top - b.top);
}

/**
 * Page breaks between lines, rows and images instead of every N pixels, and
 * never straight after a heading (the heading moves to the next page with
 * its content).
 */
function computePageBreaks(boxes: Box[], totalHeight: number, pageHeight: number): number[] {
  const straddles = (y: number) => boxes.some((b) => b.top < y - 1 && b.bottom > y + 1);
  const breaks: number[] = [0];
  let start = 0;
  while (totalHeight - start > pageHeight) {
    const limit = start + pageHeight;
    let cut = limit;
    // Candidates: the gap just above each box that starts on this page.
    const candidates = boxes
      .filter((b) => b.top > start + pageHeight * 0.3 && b.top <= limit)
      .map((b) => {
        const above = boxes.filter((o) => o.bottom <= b.top + 0.5);
        const prev = above.length ? above.reduce((m, o) => (o.bottom > m.bottom ? o : m)) : null;
        return { y: prev ? (prev.bottom + b.top) / 2 : b.top - 1, afterHeading: !!prev?.heading && !b.heading, blockStart: b.blockStart, depth: b.depth };
      })
      .filter((c) => c.y > start && c.y <= limit && !straddles(c.y))
      .sort((a, b) => b.y - a.y);
    const allowed = candidates.filter((c) => !c.afterHeading);
    const lowest = allowed[0] ?? candidates[0];
    // Rather end a page a little early than split a paragraph or list item:
    // among nearby block starts take the shallowest (a heading, then a
    // top-level item, then a nested one), the lowest of those on a tie.
    const nearby = allowed.filter((c) => c.blockStart && c.y >= (lowest?.y ?? 0) - pageHeight * 0.15);
    const best = nearby.length
      ? nearby.reduce((a, b) => (b.depth < a.depth ? b : a))
      : lowest;
    if (best) cut = best.y;
    breaks.push(cut);
    start = cut;
  }
  breaks.push(totalHeight);
  return breaks;
}

/**
 * html2canvas can draw text a few pixels lower than the browser laid it out,
 * so a break between two lines may still clip descenders. Move each break to
 * the nearest row of the rendered image that is blank across the full width.
 */
function settleOnBlankRows(canvas: HTMLCanvasElement, breaks: number[], ratio: number): number[] {
  const ctx = canvas.getContext('2d');
  if (!ctx) return breaks;
  const isBlank = (data: Uint8ClampedArray, row: number, width: number) => {
    for (let x = 0, i = row * width * 4; x < width; x++, i += 4) {
      if (data[i] < 245 || data[i + 1] < 245 || data[i + 2] < 245) return false;
    }
    return true;
  };
  return breaks.map((cssY, index) => {
    if (index === 0 || index === breaks.length - 1) return cssY;
    const y = Math.round(cssY * ratio);
    const from = Math.max(0, y - Math.round(18 * ratio));
    const to = Math.min(canvas.height - 1, y + Math.round(6 * ratio));
    let band: Uint8ClampedArray;
    try {
      band = ctx.getImageData(0, from, canvas.width, to - from + 1).data;
    } catch {
      return cssY; // a cross-origin image tainted the canvas; keep the measured break
    }
    for (let d = 0; d <= Math.max(y - from, to - y); d++) {
      for (const candidate of [y - d, y + d]) {
        if (candidate >= from && candidate <= to && isBlank(band, candidate - from, canvas.width)) {
          return candidate / ratio;
        }
      }
    }
    return cssY;
  });
}

async function waitForImages(root: HTMLElement) {
  await Promise.all(
    Array.from(root.querySelectorAll('img')).map(
      (img) =>
        new Promise<void>((resolve) => {
          const done = () => resolve();
          if (img.complete) return done();
          img.addEventListener('load', done, { once: true });
          img.addEventListener('error', () => { img.remove(); done(); }, { once: true });
          setTimeout(done, 8000);
        }),
    ),
  );
}

function letterheadHtml(branding: PdfBranding): string | null {
  const name = branding.companyName?.trim();
  const logo = safeHttpUrl(branding.logoUrl);
  if (!name && !logo) return null;
  const color = safeHexColor(branding.primaryColor, '#0284C5');
  const website = safeHttpUrl(branding.website);
  const contact = [website?.replace(/^https?:\/\//, '').replace(/\/$/, ''), branding.email?.trim()]
    .filter(Boolean)
    .map((s) => escapeHtml(s!));
  return `
    <div style="display:flex; align-items:center; justify-content:space-between; gap:16px; padding-bottom:10px; border-bottom:2px solid ${color}; font-family:'Poppins','Segoe UI',system-ui,sans-serif; width:${CONTENT_WIDTH_PX}px;">
      <div style="display:flex; align-items:center; gap:12px; min-width:0;">
        ${logo ? `<img src="${escapeHtml(logo)}" crossorigin="anonymous" alt="" style="max-height:40px; max-width:160px; object-fit:contain;" />` : ''}
        ${name ? `<div style="font-weight:600; font-size:15px; color:#111827; line-height:1.3;">${escapeHtml(name)}</div>` : ''}
      </div>
      ${contact.length ? `<div style="text-align:right; font-size:10.5px; color:#6b7280; line-height:1.5;">${contact.join('<br />')}</div>` : ''}
    </div>`;
}

// jsPDF's built-in font only covers Latin-1; leave out a title it can't draw.
const isLatin1 = (s: string) => /^[\u0020-\u00ff]*$/.test(s);

async function renderPdf(html: string, options: PdfOptions = {}) {
  const [{ default: jsPDF }, { default: html2canvas }] = await Promise.all([
    import('jspdf'),
    import('html2canvas'),
  ]);

  const container = document.createElement('div');
  container.style.position = 'absolute';
  container.style.left = '-9999px';
  container.style.top = '0';
  container.style.background = '#ffffff';
  document.body.appendChild(container);

  const header = options.branding ? letterheadHtml(options.branding) : null;
  container.innerHTML = `
    <style>${BODY_STYLES}</style>
    ${header ? `<div class="pdf-letterhead" style="background:#ffffff; margin-bottom:24px;">${header}</div>` : ''}
    <div class="pdf-content">${DOMPurify.sanitize(html)}</div>
  `;

  try {
    const contentEl = container.querySelector('.pdf-content') as HTMLElement;
    const headerEl = container.querySelector('.pdf-letterhead') as HTMLElement | null;
    drawListMarkers(contentEl);
    await waitForImages(container);
    await document.fonts?.ready;

    // Page geometry: letterhead at the top of every page, footer at the bottom.
    let headerCanvas: HTMLCanvasElement | null = null;
    if (headerEl) {
      headerCanvas = await html2canvas(headerEl.firstElementChild as HTMLElement, {
        scale: 3, useCORS: true, logging: false, backgroundColor: '#ffffff',
      });
    }
    const headerHeightMm = headerCanvas ? (headerCanvas.height / headerCanvas.width) * CONTENT_WIDTH_MM : 0;
    const topMm = headerCanvas ? 12 + headerHeightMm + 7 : 15;
    const footerTopMm = A4_HEIGHT_MM - 14;
    const bodyHeightMm = footerTopMm - 5 - topMm;

    const scale = Math.min(2, Math.sqrt(MAX_CANVAS_PIXELS / (CONTENT_WIDTH_PX * contentEl.scrollHeight)));
    // Measure page breaks in html2canvas's own copy of the page: its layout
    // can drift a few pixels from this one, enough to cut a line in half.
    let breaks: number[] = [];
    const canvas = await html2canvas(contentEl, {
      scale, useCORS: true, logging: false, backgroundColor: '#ffffff',
      onclone: (doc) => {
        const cloned = doc.querySelector('.pdf-content') as HTMLElement;
        breaks = computePageBreaks(collectBoxes(cloned), cloned.scrollHeight, bodyHeightMm * PX_PER_MM);
      },
    });
    const ratio = canvas.width / contentEl.offsetWidth;
    breaks = settleOnBlankRows(canvas, breaks, ratio);

    const pdf = new jsPDF('p', 'mm', 'a4');
    const pageCount = breaks.length - 1;
    const footerTitle = options.title?.trim() && isLatin1(options.title.trim()) ? options.title.trim() : '';

    for (let page = 0; page < pageCount; page++) {
      if (page > 0) pdf.addPage();

      if (headerCanvas) {
        pdf.addImage(headerCanvas.toDataURL('image/png'), 'PNG', SIDE_MARGIN_MM, 12, CONTENT_WIDTH_MM, headerHeightMm, 'letterhead', 'FAST');
      }

      const srcY = Math.round(breaks[page] * ratio);
      const srcH = Math.min(Math.round(breaks[page + 1] * ratio), canvas.height) - srcY;
      if (srcH > 0) {
        const slice = document.createElement('canvas');
        slice.width = canvas.width;
        slice.height = srcH;
        const ctx = slice.getContext('2d');
        if (!ctx) throw new Error('Canvas context failed');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, slice.width, slice.height);
        ctx.drawImage(canvas, 0, srcY, canvas.width, srcH, 0, 0, canvas.width, srcH);
        pdf.addImage(
          slice.toDataURL('image/png'), 'PNG',
          SIDE_MARGIN_MM, topMm, CONTENT_WIDTH_MM, srcH / ratio / PX_PER_MM,
          undefined,
          // Lossless deflate; without it jsPDF stores the page bitmaps raw and
          // a two-page invoice weighs ~10MB, too heavy for an email attachment.
          'FAST',
        );
      }

      if (headerCanvas || pageCount > 1) {
        pdf.setDrawColor(229, 231, 235);
        pdf.setLineWidth(0.2);
        pdf.line(SIDE_MARGIN_MM, footerTopMm, A4_WIDTH_MM - SIDE_MARGIN_MM, footerTopMm);
        pdf.setFont('helvetica', 'normal');
        pdf.setFontSize(8);
        pdf.setTextColor(107, 114, 128);
        if (footerTitle) pdf.text(footerTitle, SIDE_MARGIN_MM, footerTopMm + 5, { maxWidth: CONTENT_WIDTH_MM - 30 });
        pdf.text(`Page ${page + 1} of ${pageCount}`, A4_WIDTH_MM - SIDE_MARGIN_MM, footerTopMm + 5, { align: 'right' });
      }
    }

    return pdf;
  } finally {
    document.body.removeChild(container);
  }
}

export async function exportToPdf(html: string, filename: string, options?: PdfOptions) {
  const pdf = await renderPdf(html, options);
  pdf.save(filename);
}

// Returns the PDF as base64 (no data: URI prefix) -- e.g. for a Resend
// email attachment -- without triggering a browser download.
export async function getPdfBase64(html: string, options?: PdfOptions): Promise<string> {
  const pdf = await renderPdf(html, options);
  return pdf.output('datauristring').split(',')[1];
}
