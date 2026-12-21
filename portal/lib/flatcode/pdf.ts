import { Buffer } from "node:buffer";
import { PageSizes, PDFDocument, type PDFFont, rgb, StandardFonts } from "pdf-lib";

const MAX_TEXT_BYTES = 64_000;
const MAX_PAGES = 40;
const MAX_PDF_BYTES = 1024 * 1024;
const [width, height] = PageSizes.Letter;
const margin = 60;
const column = width - 2 * margin;
const top = height - 66;
const bottom = 68;
const navy = rgb(0.08, 0.17, 0.27);
const teal = rgb(0.02, 0.4, 0.4);
const rule = rgb(0.81, 0.86, 0.88);
const body = { size: 11, lineHeight: 16, color: rgb(0.16, 0.21, 0.27) };
const headings = [
  { size: 17, lineHeight: 23, color: teal },
  { size: 14, lineHeight: 20, color: navy },
  { size: 12, lineHeight: 18, color: teal },
];

class PdfError extends Error {}

// Standard fonts share WinAnsi. Tj advances glyphs without the pair kerning
// that widthOfTextAtSize applies to a whole string (notably repeated "AV").
function advances(font: PDFFont) {
  const widths = new Map<string, number>();
  for (const code of font.getCharacterSet()) {
    const char = String.fromCodePoint(code);
    widths.set(char, font.widthOfTextAtSize(char, 1000));
  }
  return widths;
}

function wrap(text: string, widths: Map<string, number>, size: number, available: number) {
  const limit = available * 1000 / size;
  const lines: string[] = [];
  let start = 0;
  while (start < text.length) {
    let end = start, space = -1, used = 0;
    while (end < text.length) {
      if (text[end] === " ") space = end;
      used += widths.get(text[end])!;
      if (used > limit) break;
      end++;
    }
    // Revisit at most the last word. An overlong token breaks at the glyph.
    if (end < text.length && space > start) end = space;
    lines.push(text.slice(start, end).trimEnd());
    start = end;
    while (text[start] === " ") start++;
  }
  return lines;
}

/** Render text in memory. Only line-leading headings and list markers have syntax. */
export async function createPdf(title: string, text: string): Promise<Uint8Array> {
  if (typeof title !== "string" || title.length > 120 || !title.trim()) {
    throw new PdfError("PDF title must contain 1 to 120 characters.");
  }
  if (typeof text !== "string" || text.length > MAX_TEXT_BYTES || Buffer.byteLength(text) > MAX_TEXT_BYTES || !text.trim()) {
    throw new PdfError("PDF text must contain 1 to 64,000 UTF-8 bytes.");
  }

  try {
    const doc = await PDFDocument.create({ updateMetadata: false });
    const regular = doc.embedStandardFont(StandardFonts.Helvetica);
    const bold = doc.embedStandardFont(StandardFonts.HelveticaBold);
    const display = doc.embedStandardFont(StandardFonts.TimesRomanBold);
    const normalWidths = advances(regular);
    const boldWidths = advances(bold);

    function printable(value: string) {
      const normalized = value.replace(/\r\n?|[\u2028\u2029]/g, "\n").replace(/\t/g, "    ")
        .replace(/\u202f/g, "\u00a0").replace(/[\u2010\u2011]/g, "-");
      // Check before trimming or drawing: pdf-lib silently drops some controls
      // and displays a discretionary soft hyphen as an unconditional hyphen.
      for (const char of normalized) {
        if (char === "\u00ad" || (char !== "\n" && !normalWidths.has(char))) {
          throw new PdfError("PDF contains unsupported characters. Use Western European text.");
        }
      }
      return normalized.trim();
    }

    const name = printable(title).replace(/\n/g, " ");
    const paragraphs = printable(text).split("\n");
    doc.setTitle(name);
    let y = top;
    function startPage() {
      if (doc.getPageCount() >= MAX_PAGES) throw new PdfError("PDF exceeds 40 pages.");
      const page = doc.addPage(PageSizes.Letter);
      page.drawRectangle({ x: margin, y: top + 16, width: column, height: 1, color: rule });
      page.drawRectangle({ x: margin, y: top + 15, width: 54, height: 3, color: teal });
      y = top;
      return page;
    }

    let page = startPage();
    const titleLines = wrap(name, advances(display), 29, column);
    page.drawText(titleLines.join("\n"), { x: margin, y: y - 29, font: display, size: 29, lineHeight: 34, color: navy });
    y -= 34 * titleLines.length;
    let gap = 16;
    for (const [index, raw] of paragraphs.entries()) {
      const line = raw.trim();
      if (!line) {
        gap = Math.max(gap, 10);
        continue;
      }
      const prefix = /^(#{1,6}|[-*+\u2022]|\d{1,9}[.)]) +/.exec(line);
      const mark = prefix?.[1] ?? "";
      const heading = mark.startsWith("#");
      const label = !mark || heading ? "" : mark.length === 1 ? "\u2022" : mark;
      const style = heading ? headings[Math.min(mark.length, 3) - 1] : body;
      const { size, lineHeight } = style;
      const labelWidth = label ? bold.widthOfTextAtSize(label, size) : 0;
      const indent = label ? Math.max(22, labelWidth + 10) : 0;
      const lines = wrap(line.slice(prefix?.[0].length ?? 0), heading ? boldWidths : normalWidths, size, column - indent);

      // Keep a short heading with the start of the following paragraph.
      if (heading) gap = Math.max(gap, 14);
      const keep = heading && lines.length <= 4 && index + 1 < paragraphs.length
        ? lines.length * lineHeight + 10 + 2 * body.lineHeight
        : Math.min(lines.length, 2) * lineHeight;
      if (y - gap - keep < bottom) page = startPage();
      else y -= gap;
      if (label) page.drawText(label, { x: margin + indent - labelWidth - 8, y: y - size, font: bold, size, color: teal });
      for (let i = 0; i < lines.length;) {
        let count = Math.min(lines.length - i, Math.floor((y - bottom) / lineHeight));
        if (count > 2 && lines.length - i - count === 1) count--;
        page.drawText(lines.slice(i, i + count).join("\n"), {
          ...style, font: heading ? bold : regular, x: margin + indent, y: y - size,
        });
        y -= count * lineHeight;
        i += count;
        if (i < lines.length) page = startPage();
      }
      gap = heading ? 5 : label ? 4 : 2;
    }

    const pages = doc.getPages();
    for (const [index, sheet] of pages.entries()) {
      const number = `Page ${index + 1} of ${pages.length}`;
      sheet.drawRectangle({ x: margin, y: 49, width: column, height: 0.75, color: rule });
      sheet.drawText(number, { x: width - margin - regular.widthOfTextAtSize(number, 9), y: 31,
        size: 9, font: regular, color: rgb(0.31, 0.38, 0.45) });
    }
    const bytes = await doc.save();
    if (bytes.byteLength > MAX_PDF_BYTES) throw new PdfError("PDF exceeds 1 MiB.");
    return bytes;
  } catch (error) {
    if (error instanceof PdfError) throw error;
    // Library exceptions can include the rejected input. Never attach them as a cause.
    throw new PdfError("Could not render PDF.");
  }
}
