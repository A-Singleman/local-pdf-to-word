import { canUseNative } from './native-check.js';
import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist';
import {
  AlignmentType, Document, Footer, HeightRule, HorizontalPositionAlign, HorizontalPositionRelativeFrom,
  ImageRun, ImportedXmlComponent, LineRuleType, Packer, PageOrientation, Paragraph, SectionType, Tab, Table, TableCell,
  TableLayoutType, TableRow, TabStopType, TextRun, TextWrappingType, VerticalPositionAlign,
  VerticalPositionRelativeFrom, VerticalAlign, WidthType,
} from 'docx';
import { clamp, extractSpans, findLines, findTables, graphicsOnPage, median } from './layout.js';
import { ocrLineMetrics, startOcr } from './ocr.js';
import { deskewScan } from './scan-deskew.js';

const twips = points => Math.round(points * 20);
const pixels = points => points * 4 / 3;
const eastAsian = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u3000-\u303f\uff00-\uffef]/u;
const unusable = /[\s\p{C}\uFFFD\u25A0\u25A1]/gu;
const MAX_WORD_PAGE_POINTS = 1440;
let assets;

function pdfAsset(path) {
  assets ??= JSON.parse(document.getElementById('pdf-assets').textContent);
  if (!Object.hasOwn(assets, path)) throw new Error(`PDF asset missing: ${path}`);
  return Uint8Array.fromBase64 ? Uint8Array.fromBase64(assets[path]) :
    Uint8Array.from(atob(assets[path]), symbol => symbol.charCodeAt(0));
}

class EmbeddedCMaps {
  async fetch({ name }) {
    return { cMapData: pdfAsset(`cmaps/${name}.bcmap`), isCompressed: true };
  }
}
class EmbeddedFonts {
  async fetch({ filename }) { return pdfAsset(`standard_fonts/${filename}`); }
}
class EmbeddedWasm {
  async fetch({ filename }) { return pdfAsset(`wasm/${filename}`); }
}

function initializeWorker() {
  if (GlobalWorkerOptions.workerSrc) return;
  const base64 = document.getElementById('pdf-worker').textContent.trim();
  const source = Uint8Array.fromBase64 ? Uint8Array.fromBase64(base64) :
    Uint8Array.from(atob(base64), symbol => symbol.charCodeAt(0));
  GlobalWorkerOptions.workerSrc = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
}

function wordSection(viewport, margins, children, footer) {
  const landscape = viewport.width > viewport.height;
  return {
    properties: {
      type: SectionType.NEXT_PAGE,
      page: {
        size: {
          width: twips(landscape ? viewport.height : viewport.width),
          height: twips(landscape ? viewport.width : viewport.height),
          orientation: landscape ? PageOrientation.LANDSCAPE : PageOrientation.PORTRAIT,
        },
        margin: {
          top: twips(margins.top), bottom: twips(margins.bottom), left: twips(margins.left),
          right: twips(margins.right), header: 0, footer: twips(footer?.distance ?? 0), gutter: 0,
        },
      },
    },
    children,
    footers: footer && { default: new Footer({ children: footer.children }) },
  };
}

function wordImage(data, width, height, label, floating) {
  return new ImageRun({
    data, type: 'jpg', run: floating ? undefined : { size: 2 }, transformation: { width: pixels(width), height: pixels(height) },
    altText: { title: label, description: label, name: label },
    floating,
  });
}

function canvasOf(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.ceil(width));
  canvas.height = Math.max(1, Math.ceil(height));
  return canvas;
}

async function renderPage(page, viewport) {
  const scale = Math.min(2.8, 4096 / Math.max(viewport.width, viewport.height),
    Math.sqrt(10_000_000 / (viewport.width * viewport.height)));
  const scaled = page.getViewport({ scale: viewport.scale * scale });
  const canvas = canvasOf(scaled.width, scaled.height);
  try {
    await page.render({ canvas, viewport: scaled, background: '#ffffff' }).promise;
    return { canvas, scale };
  } catch (error) {
    canvas.width = canvas.height = 0;
    throw error;
  }
}

async function jpeg(canvas) {
  const data = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', .93));
  if (!data) throw new Error('无法生成页面图片');
  return new Uint8Array(await data.arrayBuffer());
}

async function cropImage(rendered, image) {
  const { scale, canvas } = rendered;
  const width = (image.right - image.x) * scale;
  const height = (image.bottom - image.y) * scale;
  const crop = canvasOf(width, height);
  try {
    crop.getContext('2d', { alpha: false }).drawImage(canvas, image.x * scale, image.y * scale,
      width, height, 0, 0, crop.width, crop.height);
    return await jpeg(crop);
  } finally {
    crop.width = crop.height = 0;
  }
}

async function appearanceSection(page, viewport, pageNumber, rendered) {
  const { canvas } = rendered ?? await renderPage(page, viewport);
  try {
    const margin = Math.min(1.5, Math.min(viewport.width, viewport.height) * .01);
    const scale = Math.min(1 - margin * 2 / viewport.width, 1 - margin * 2 / viewport.height);
    const width = viewport.width * scale, height = viewport.height * scale;
    // An image anchored to the page is independent of font baselines and exact
    // line height, which can lift a page-sized inline drawing past the top edge.
    const content = new Paragraph({
      spacing: { before: 0, after: 0 },
      children: [wordImage(await jpeg(canvas), width, height, `PDF 第 ${pageNumber} 页`, {
        horizontalPosition: { relative: HorizontalPositionRelativeFrom.PAGE, align: HorizontalPositionAlign.CENTER },
        verticalPosition: { relative: VerticalPositionRelativeFrom.PAGE, align: VerticalPositionAlign.CENTER },
        wrap: { type: TextWrappingType.NONE }, allowOverlap: true, lockAnchor: true,
      })],
    });
    return wordSection(viewport, { top: margin, bottom: margin, left: margin, right: margin }, [content]);
  } finally {
    canvas.width = canvas.height = 0;
  }
}

function alignmentFor(block, viewport, left, right) {
  const center = (block.x + block.right) / 2;
  const availableCenter = (left + viewport.width - right) / 2;
  if (block.x - left > 12 && Math.abs(center - availableCenter) < Math.max(8, viewport.width * .025)) {
    return AlignmentType.CENTER;
  }
  if (block.x - left > viewport.width * .15 && Math.abs(block.right - (viewport.width - right)) < 11) {
    return AlignmentType.RIGHT;
  }
  return AlignmentType.LEFT;
}

function textRun(span, text) {
  return new TextRun({
    text,
    font: { ascii: span.family, hAnsi: span.family, cs: span.family, eastAsia: span.cjk },
    size: Math.round(clamp(span.size, 2, 163) * 2),
    color: span.color, bold: span.bold, italics: span.italics, rightToLeft: span.rtl,
    highlight: span.review ? 'yellow' : undefined,
  });
}

function lineRuns(line, tabs, margin, allowTabs) {
  const runs = [];
  let previous;
  for (const span of line.spans) {
    if (previous && !/\s$/.test(previous.text) && !/^\s/.test(span.text)) {
      const gap = line.rtl ? previous.x - span.right : span.x - previous.right;
      if (allowTabs && !line.rtl && (gap > 27 || span.tabBefore)) {
        tabs.push({ type: TabStopType.LEFT, position: twips(Math.max(0, span.x - margin)) });
        runs.push(new TextRun({ children: [new Tab()] }));
      } else if (gap > Math.max(1.05, Math.min(previous.size, span.size) * .12) &&
        (!eastAsian.test(previous.text.at(-1)) || !eastAsian.test(span.text[0]) || gap > span.size * .5)) {
        runs.push(textRun(previous, ' '));
      }
    }
    runs.push(textRun(span, span.text));
    previous = span;
  }
  return runs;
}

function canWrap(previous, current, bodyRight) {
  if (previous.divider != null || current.divider != null || previous.type !== 'line' || current.type !== 'line' || previous.rtl !== current.rtl) return false;
  const gap = current.baseline - previous.baseline;
  const previousText = previous.spans.at(-1).text.trim();
  const currentText = current.spans[0].text.trim();
  const firstIndent = gap > 0 && previous.x - current.x > current.size * .55 && previous.x - current.x < current.size * 2.4;
  return previous.alignment === AlignmentType.LEFT && current.alignment === AlignmentType.LEFT &&
    gap > current.size * .82 && gap <= current.size * 1.78 &&
    (Math.abs(previous.x - current.x) < 3 || firstIndent) &&
    Math.abs(current.size - previous.size) < 1.1 &&
    previous.right >= bodyRight - Math.max(20, current.size * 2.3) &&
    previous.right - previous.x > current.size * 17 &&
    !/[.!?。！？：:]$/.test(previousText) && !/^(?:[•●▪]|[（(]?[0-9一二三四五六七八九十]+[.、）)])/u.test(currentText);
}

function paragraphLineHeight(lines) {
  const [first, second] = lines;
  return second ? Math.max(first.size * 1.12, second.baseline - first.baseline) : first.size * 1.1;
}

function paragraphBottom(lines, previousBottom) {
  const fontHeight = Math.max(...lines.map(line =>
    line.size * (line.spans.some(span => eastAsian.test(span.text)) ? 1.35 : 1.2)));
  // Word's minimum line height includes font leading beyond the PDF glyph box.
  const occupiedHeight = Math.max(paragraphLineHeight(lines), fontHeight) * lines.length;
  return Math.max(previousBottom, lines[0].y) + occupiedHeight;
}

function wordParagraph(lines, margins, previousBottom, bodySize) {
  const first = lines[0];
  const second = lines[1];
  const tabs = [];
  const children = first.separator ? [first.separator] : [];
  lines.forEach((line, index) => {
    if (index > 0) {
      const last = lines[index - 1].spans.at(-1);
      const next = line.spans[0];
      const end = last.text.trimEnd().at(-1);
      const start = next.text.trimStart()[0];
      if (end !== '-' && !(eastAsian.test(end) && eastAsian.test(start))) children.push(textRun(last, ' '));
    }
    children.push(...lineRuns(line, tabs, margins.left, lines.length === 1 && first.alignment === AlignmentType.LEFT));
  });
  const left = second ? Math.min(first.x, second.x) : first.x;
  const indent = first.alignment === AlignmentType.LEFT ? {
    left: twips(Math.max(0, left - margins.left)),
    firstLine: twips(Math.max(0, first.x - left)),
  } : undefined;
  const gap = Math.max(0, first.y - previousBottom);
  const heading = first.size > bodySize * 1.25 && children.length < 12;
  return new Paragraph({
    alignment: first.alignment,
    bidirectional: first.rtl,
    indent,
    outlineLevel: heading ? (first.size > bodySize * 1.65 ? 0 : 1) : undefined,
    tabStops: tabs.sort((a,b) => a.position - b.position),
    autoSpaceEastAsianText: false,
    widowControl: false,
    spacing: {
      before: twips(gap - (margins.reserveLeading ? Math.min(18, gap * .12) : 0)), after: 0,
      line: twips(paragraphLineHeight(lines)),
      lineRule: LineRuleType.AT_LEAST,
    },
    children,
  });
}

function wordTable(table, margins, pageWidth) {
  const tableWidth = Math.min(table.right - table.x, pageWidth - Math.max(table.x, margins.left) - margins.right);
  const widths = table.xs.slice(1).map((x, index) => twips((x - table.xs[index]) * tableWidth / (table.right - table.x)));
  // Estimate native insets from the grid and glyph boxes, leaving room for
  // substitution fonts. OCR boxes only describe the cell, not its ink.
  const insets = widths.map((width, column) => {
    if (table.numericCells) return undefined;
    const cells = table.rows.map(row => row[column]).filter(cell => cell.length);
    if (!cells.length) return undefined;
    const gap = median(cells.map(cell => Math.min(...cell.map(span => span.x)) - table.xs[column]));
    const space = Math.min(...cells.map(cell => width / 20 -
      (Math.max(...cell.map(s => s.right)) - Math.min(...cell.map(s => s.x)))));
    const left = Math.min(gap, 16, width / 100, (space - 6) * .6);
    return left > 3.25 ? { left: twips(left) } : undefined;
  });
  // Generous grids derive vertical space from the row height itself. Do
  // not add another pair of cell margins for every row in those grids.
  const padding = table.rows.every((_, i) => table.ys[i + 1] - table.ys[i] >= 36) ? 0 : 25;
  return new Table({
    width: { size: widths.reduce((sum, width) => sum + width, 0), type: WidthType.DXA },
    columnWidths: widths,
    indent: { size: twips(Math.max(0, table.x - margins.left)), type: WidthType.DXA },
    layout: TableLayoutType.FIXED,
    margins: { top: padding, bottom: padding, left: 65, right: 65 },
    rows: table.rows.map((row, index) => new TableRow({
      cantSplit: true,
      height: { value: twips(table.ys[index + 1] - table.ys[index]), rule: HeightRule.ATLEAST },
      children: row.map((cell, column) => new TableCell({
        width: { size: widths[column], type: WidthType.DXA },
        margins: insets[column],
        verticalAlign: VerticalAlign.CENTER,
        shading: table.reviewCells?.[index][column] ? { fill: 'FFF1B8' } : undefined,
        children: [new Paragraph({
          alignment: table.numericCells?.[index][column] ? AlignmentType.CENTER : undefined,
          spacing: { before: 0, after: 0 },
          children: findLines(cell).flatMap((line, lineIndex) => {
            const runs = lineRuns(line, [], 0, false);
            if (lineIndex) runs.unshift(new TextRun({ break: 1 }));
            return runs;
          }),
        })],
      })),
    })),
  });
}

function gapParagraph(points) {
  return new Paragraph({
    spacing: { before: 0, after: 0, line: twips(Math.max(.5, points)), lineRule: LineRuleType.EXACT },
    children: [new TextRun({ text: '', size: 2 })],
  });
}

function pageMargins(viewport, minX, maxRight, minY, maxY) {
  const minMargin = Math.min(10, viewport.width * .035, viewport.height * .035);
  return {
    left: clamp(minX - 1, minMargin, viewport.width * .22),
    right: clamp(viewport.width - maxRight - 6, minMargin, viewport.width * .22),
    top: clamp(minY - 1, minMargin, viewport.height * .20),
    bottom: clamp(viewport.height - maxY - 10, minMargin, Math.min(28, viewport.height * .14)),
  };
}

function cleanOcrText(text) {
  return text.trim().replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/(?<=[\p{Script=Han}\u3000-\u303f\uff00-\uffef])[^\S\r\n]+(?=[\p{Script=Han}\u3000-\u303f\uff00-\uffef])/gu, '');
}

// Field labels on separate OCR baselines must not reflow into one sentence.
// Require a real label before the colon, so times and URLs are not boundaries.
function fieldLine(line) {
  return /^\s*[\p{L}][\p{L}\p{N} .()（）_/-]{0,34}[：:](?![/])/u.test(line.text);
}

function splitOcrParagraph(lines) {
  const paragraphs = [];
  for (const line of lines) {
    const last = paragraphs.at(-1);
    const previous = last?.at(-1);
    if (!previous || line.baseline - previous.baseline > Math.max(line.size, previous.size) * 1.85 ||
        (line.baseline - previous.baseline > Math.min(line.size, previous.size) * .75 &&
         (fieldLine(line) || fieldLine(previous)) && line.row === undefined && previous.row === undefined)) {
      paragraphs.push([line]);
    } else {
      last.push(line);
    }
  }
  return paragraphs;
}

function scannedWordTable(table, scale) {
  const xs = table.xs.map(x => x / scale);
  const ys = table.ys.map(y => y / scale);
  return {
    type: 'table', x: xs[0], right: xs.at(-1), y: ys[0], bottom: ys.at(-1), xs, ys,
    reviewCells: table.rows.map(row => row.map(cell => cell.review)),
    numericCells: table.rows.map(row => row.map(cell => cell.numeric)),
    rows: table.rows.map((row, r) => row.map((cell, c) => {
      const lines = cell.text.split('\n').map(cleanOcrText).filter(Boolean);
      if (!lines.length) return [];
      // Keep recognized lines inside their own columns when Word lays out the text.
      const longest = Math.max(...lines.map(text => [...text].reduce((sum, ch) => sum + (eastAsian.test(ch) ? 1 : .56), 0)));
      const size = clamp(Math.min(cell.height / (scale * lines.length) * 1.14,
        (xs[c + 1] - xs[c] - 7) / longest), 6, 12);
      return lines.map((text, index) => {
        const baseline = ys[r] + size * (1 + index * 1.25);
        return { text, size, baseline, y: baseline - size * .82, bottom: baseline + size * .22,
          x: xs[c], right: xs[c + 1], family: 'Arial', cjk: 'Microsoft YaHei', rtl: false };
      });
    })),
  };
}

function scannedParagraphs(data, scale) {
  const paragraphs = (data.blocks ?? []).flatMap(block => block.paragraphs ?? []).map(paragraph => (
    paragraph.lines.flatMap(line => {
      const text = cleanOcrText(line.text);
      const { x0, x1, y0, y1 } = line.bbox;
      if (!text || x1 <= x0 || y1 <= y0) return [];
      const { height, baseline, stretched, weakWords } = ocrLineMetrics(line);
      return [{
        text, baseline: baseline / scale, x: x0 / scale, right: x1 / scale,
        measuredSize: clamp(height / scale * 1.2, 6, 48), confidence: line.confidence,
        characters: text.match(/[\p{L}\p{N}]/gu)?.length ?? 0,
        review: line.review || stretched || weakWords || line.confidence < 70,
        row: line.row,
        tabBefore: line.tabBefore,
        formField: line.formField,
      }];
    })
  )).filter(lines => lines.length);
  const spans = paragraphs.flat();
  const reliable = spans.filter(span => !span.review);
  const body = reliable.filter(span => span.characters >= 10);
  const candidates = body.length >= 2 ? body : reliable.length >= 2 ? reliable : spans;
  const bodySize = clamp(median(candidates.map(span => span.measuredSize)) ?? 11, 8, 17);

  return paragraphs.map(paragraph => paragraph.map(({ measuredSize, characters, ...span }) => {
    const heading = paragraph.length === 1 && !span.review && span.confidence >= 82 &&
      characters >= 2 && characters <= 26 && !/^[\d\s,.-]+$/.test(span.text);
    const size = span.formField ? bodySize : heading ?
      clamp(measuredSize, bodySize * .8, Math.min(28, bodySize * 1.9)) :
      clamp(measuredSize, bodySize * .87, bodySize * 1.14);
    const styled = { ...span, size, y: span.baseline - size * .82, bottom: span.baseline + size * .22,
      family: 'Arial', cjk: 'Microsoft YaHei', rtl: false };
    return { ...styled, type: 'line', spans: [styled] };
  }));
}

function scannedFooter(blocks, pageHeight, bodySize) {
  const first = blocks.findIndex(block => block.y >= pageHeight * .9);
  if (first < 1) return [];
  const candidates = blocks.slice(first);
  const previousBottom = Math.max(...blocks.slice(0, first).map(block => block.bottom));
  const firstY = candidates[0].y;
  const lastY = Math.max(...candidates.map(block => block.bottom));
  const lines = candidates.flatMap(block => block.lines ?? []);
  if (candidates.some(block => block.type !== 'line') || lines.length > 3 ||
      lines.some(line => line.size > bodySize * 1.12) ||
      firstY - previousBottom < Math.max(24, bodySize * 2.5) || lastY - firstY > bodySize * 3.5) return [];
  return blocks.splice(first);
}

function overlapsBox(a, b, pad = 2) {
  return a.x < b.right + pad && a.right + pad > b.x && a.y < b.bottom + pad && a.bottom + pad > b.y;
}

// Use geometry only. Source image streams can contain hidden material. The
// only image bytes written here come from the final composited page canvas.
function illustrationBounds(images, spans, viewport) {
  if (images.length > 24 || spans.length > 12000) return [];
  return images.filter(box => {
    const w = box.right - box.x, h = box.bottom - box.y;
    return w >= 16 && h >= 16 && w * h < .45 * viewport.width * viewport.height &&
      !spans.some(span => overlapsBox(span, box)) &&
      !images.some(other => other !== box && overlapsBox(other, box, 0));
  });
}

async function inlineFigure(rendered, block, viewport, margins, previousBottom, pageNumber) {
  const width = block.right - block.x, height = block.bottom - block.y;
  const indent = block.alignment === AlignmentType.LEFT ? Math.max(0, block.x - margins.left) : 0;
  const ratio = Math.min(1, (viewport.width - margins.left - margins.right - indent) / width,
    (viewport.height - margins.top - margins.bottom - 3) / height);
  const h = height * ratio;
  // An inline image sits on a text baseline. A fixed line height can clip
  // the top in desktop Word. Let Word grow the line for any font descent.
  const paragraph = new Paragraph({
    alignment: block.alignment, indent: { left: twips(indent) },
    run: { size: 2 }, widowControl: false,
    spacing: { before: twips(Math.max(0, block.y - previousBottom)), after: 0,
      line: twips(h + 2), lineRule: LineRuleType.AT_LEAST },
    children: [wordImage(await cropImage(rendered, block), width * ratio, h, `PDF 第 ${pageNumber} 页的图片`)],
  });
  return { paragraph, bottom: Math.max(previousBottom, block.y) + h + 2 };
}

async function recognizedSection(viewport, data, scale, scannedTables = [], figures = [], rendered, pageNumber) {
  const tables = scannedTables.map(table => scannedWordTable(table, scale));
  const readable = data.text?.match(/[\p{L}\p{N}]/gu)?.length ?? 0;
  if (!tables.length && (readable < 2 || !Number.isFinite(data.confidence) ||
      data.confidence < (readable < 7 ? 42 : 30))) return null;

  const ocrParagraphs = scannedParagraphs(data, scale);
  if (!tables.length && !ocrParagraphs.length) {
    const margin = Math.min(36, viewport.width * .1, viewport.height * .1);
    const children = data.text.split(/\n\s*\n/).map(part => cleanOcrText(part).replace(/\s*\n\s*/g, ' '))
      .filter(Boolean).map(text => new Paragraph({ children: [new TextRun({ text, size: 22, highlight: 'yellow' })] }));
    return { section: wordSection(viewport, { top: margin, bottom: margin, left: margin, right: margin }, children), review: true };
  }

  const alignedRows = new Map();
  let paragraphs = ocrParagraphs.flatMap(splitOcrParagraph).filter(lines => {
    const row = lines[0].spans[0].row;
    if (row === undefined) return true;
    if (!alignedRows.has(row)) alignedRows.set(row, []);
    alignedRows.get(row).push(...lines.flatMap(line => line.spans));
    return false;
  });
  if (tables.length) {
    // Sparse text OCR gives boxes for labels and values. Put boxes on the same
    // baseline into the same editable Word line, using their PDF x positions.
    paragraphs = findLines(paragraphs.flat().flatMap(line => line.spans)).map(line => {
      const fields = line.spans.map(span => span.text).join(' ');
      const hasField = /姓名|客户名称|联系人|联系电话|税号|账[号戶户]|户名|开户银行|contact|phone|account|tax\s*id/i.test(fields);
      for (const span of line.spans) {
        // A dot before three digits in a yuan amount may be a misread thousands separator.
        span.review ||= (hasField && span.confidence < 78) || /\d\.\d{3}\s*(?:元|圆|CNY)/i.test(span.text);
      }
      return [line];
    });
  }
  for (const spans of alignedRows.values()) {
    const baseline = Math.max(...spans.map(span => span.baseline));
    paragraphs.push(findLines(spans.map(span => ({ ...span, baseline }))));
  }
  const lines = paragraphs.flat();
  const bounds = [...lines, ...tables];
  // Discard any candidates overlapping OCR content or a table, including
  // side-by-side material that would force the next line onto another page.
  const pictures = figures.filter(pic => !bounds.some(box =>
    pic.y < box.bottom + 2 && pic.bottom + 2 > box.y));
  bounds.push(...pictures);
  const margins = pageMargins(viewport, Math.min(...bounds.map(block => block.x)),
    Math.max(...bounds.map(block => block.right)), Math.min(...bounds.map(block => block.y)),
    Math.max(...bounds.map(block => block.bottom)));
  const bodySize = median(lines.map(line => line.size)) ?? 10;
  const blocks = [...paragraphs.map(lines => ({ ...lines[0], lines })), ...tables, ...pictures]
    .sort((a, b) => a.y - b.y || a.x - b.x);
  const footerBlocks = scannedFooter(blocks, viewport.height, bodySize);
  let footer;
  if (footerBlocks.length) {
    const distance = Math.max(0, viewport.height - Math.max(...footerBlocks.map(block => block.bottom)) - 2);
    let bottom = footerBlocks[0].y;
    const children = footerBlocks.map(block => {
      const first = block.lines[0];
      first.alignment = alignmentFor(first, viewport, margins.left, margins.right);
      const paragraph = wordParagraph(block.lines, margins, bottom, bodySize);
      bottom = paragraphBottom(block.lines, bottom);
      return paragraph;
    });
    margins.bottom = Math.max(margins.bottom, distance + bottom - footerBlocks[0].y + 4);
    footer = { distance, children };
  }
  let previousBottom = margins.top;
  const children = [];
  for (const block of blocks) {
    if (block.type === 'image') {
      block.alignment = alignmentFor(block, viewport, margins.left, margins.right);
      const figure = await inlineFigure(rendered, block, viewport, margins, previousBottom, pageNumber);
      children.push(figure.paragraph);
      previousBottom = figure.bottom;
    } else if (block.type === 'table') {
      if (block.y - previousBottom > 1) children.push(gapParagraph(block.y - previousBottom));
      children.push(wordTable(block, margins, viewport.width));
      previousBottom = Math.max(previousBottom, block.y) + block.bottom - block.y;
    } else {
      const first = block.lines[0];
      first.alignment = alignmentFor(first, viewport, margins.left, margins.right);
      children.push(wordParagraph(block.lines, margins, previousBottom, bodySize));
      previousBottom = paragraphBottom(block.lines, previousBottom);
    }
  }
  if (blocks.at(-1).type === 'table') children.push(gapParagraph(1));
  return {
    section: wordSection(viewport, margins, children, footer),
    review: tables.some(table => table.reviewCells.some(row => row.some(Boolean))) ||
      lines.some(line => line.spans.some(span => span.review)),
  };
}

function blankPage(canvas) {
  const ctx = canvas.getContext('2d');
  // Bounded strip allocation. Only skip OCR if every pixel is pure white.
  for (let y = 0; y < canvas.height; y += 64) {
    const strip = ctx.getImageData(0, y, canvas.width, Math.min(64, canvas.height - y));
    const rgba = new Uint32Array(strip.data.buffer);
    for (let i = 0; i < rgba.length; i++) if (rgba[i] !== 0xffffffff) return false;
  }
  return true;
}

async function scannedSection(page, viewport, pageNumber, recognize, figures = []) {
  if (!recognize) return { section: await appearanceSection(page, viewport, pageNumber), scanned: true };
  const rendered = await renderPage(page, viewport);
  let prepared;
  try {
    prepared = deskewScan(rendered.canvas);
    let result;
    try {
      result = await recognize(prepared.canvas, Math.round(rendered.scale * 72));
    } catch (error) {
      const code = ['OCR-START', 'OCR-READ', 'OCR-TIMEOUT'].includes(error?.code) ? error.code : 'OCR-READ';
      throw new Error(`OCR_PAGE_ERROR:${pageNumber}:${code}`, { cause: error });
    }
    const recognized = result && await recognizedSection(viewport, result.data, rendered.scale * result.pixelScale,
      result.tables, prepared.point ? [] : figures, rendered, pageNumber);
    return recognized ? { ...recognized, recognized: true } :
      { section: await appearanceSection(page, viewport, pageNumber, rendered), scanned: true };
  } finally {
    if (prepared && prepared.canvas !== rendered.canvas) prepared.canvas.width = prepared.canvas.height = 0;
    rendered.canvas.width = rendered.canvas.height = 0;
  }
}

async function smartSection(page, viewport, pageNumber, recognize, signal) {
  let plan;
  try {
    plan = await nativePlan(page, viewport);
  } catch {
    // Analysis or rendering failed: do not use unverified PDF text.
    plan = { guarded: true };
  }
  signal.throwIfAborted();
  if (!plan.native) {
    return { ...await scannedSection(page, viewport, pageNumber, recognize, plan.figures), guarded: plan.guarded };
  }
  return buildNative(page, viewport, pageNumber, plan);
}

async function nativePlan(page, viewport) {
  // Read vector rules and image bounds before rendering mutates the operator paths.
  const [text, operators] = await Promise.all([page.getTextContent(), page.getOperatorList()]);
  const spans = extractSpans(page, text, viewport);
  const { images, rules, overlays, hiddenText } = graphicsOnPage(operators, viewport);
  const readable = spans.map(span => span.text.replace(unusable, '')).join('').length;
  const largeImage = image => image.right - image.x >= viewport.width * .72 &&
    image.bottom - image.y >= viewport.height * .68;
  const overlaps = spans.length && (overlays.length * spans.length > 2_000_000 ||
    overlays.some(([x, y, right, bottom]) => spans.some(span =>
      Math.min(span.right, right) - Math.max(span.x, x) > 1 &&
      Math.min(span.bottom, bottom) - Math.max(span.y, y) > span.size * .25)));
  const tinyText = text.items.some(item => item.str?.trim() && item.height >= 0 && item.height < 1.5);
  const guarded = Boolean(hiddenText || tinyText || overlaps || (readable && images.some(largeImage)));
  if (!readable) return { guarded: guarded || spans.length > 0 };
  if (guarded || !await canUseNative(page, viewport, text, operators, spans)) {
    return { guarded: true, figures: illustrationBounds(images, spans, viewport) };
  }
  return {native:true, images, rules, spans};
}

async function buildNative(page, viewport, pageNumber, { images, rules, spans }) {
  const { tables, taken } = findTables(rules, spans);
  const lines = findLines(spans.filter(span => !taken.has(span)));
  // Bar tabs are inconsistently rendered by desktop readers. Anchor a
  // generated hairline behind editable text only in a clear column gutter.
  // Ignore table borders, short strokes and rules passing through glyphs.
  for (const rule of rules.vertical.slice(0, 200)) {
    if (rule.end - rule.start < 90 || rule.at < viewport.width * .22 || rule.at > viewport.width * .78 ||
        tables.some(t => rule.at >= t.x - 2 && rule.at <= t.right + 2 && rule.start < t.bottom && rule.end > t.y)) continue;
    const rows = lines.filter(l => l.baseline >= rule.start && l.baseline <= rule.end);
    if (rows.length < 3 || !rows.every(l => l.x < rule.at && l.right > rule.at &&
        l.spans.every(s => s.right < rule.at - 3 || s.x > rule.at + 3))) continue;
    if (rows.some(row => row.divider != null)) continue;
    for (const row of rows) row.divider = rule.at;
    // A straight Office vector line needs no bitmap, relationship or
    // external resource. Only finite numeric page coordinates enter the XML.
    if (![rule.at, rule.start, rule.end].every(Number.isFinite)) continue;
    const style = 'position:absolute;mso-position-horizontal-relative:page;' +
      'mso-position-vertical-relative:page;z-index:-1';
    rows[0].separator = ImportedXmlComponent.fromXmlString(
      `<w:r><w:pict><v:line xmlns:v="urn:schemas-microsoft-com:vml" style="${style}" ` +
      `from="${rule.at.toFixed(2)}pt,${rule.start.toFixed(2)}pt" ` +
      `to="${rule.at.toFixed(2)}pt,${rule.end.toFixed(2)}pt" ` +
      'strokecolor="#afc0c8" strokeweight="0.8pt"/></w:pict></w:r>');

  }
  const figures = images;
  const blocks = [...lines, ...tables, ...figures].sort((a, b) => a.y - b.y || a.x - b.x);
  const minX = Math.min(...blocks.map(block => block.x));
  const maxRight = Math.max(...blocks.map(block => block.right));
  const minY = blocks[0].y;
  const maxY = Math.max(...blocks.map(block => block.bottom));
  const margins = pageMargins(viewport, minX, maxRight, minY, maxY);
  // Tall native layouts accumulate fallback font leading. Borrow a small
  // fraction of whitespace rather than forcing exact (clipping) line heights.
  margins.reserveLeading = maxY > viewport.height * .82 && lines.length >= 6 &&
    lines.some(line => line.spans.some(span => eastAsian.test(span.text)));
  for (const block of blocks) block.alignment = block.divider != null ? AlignmentType.LEFT : alignmentFor(block, viewport, margins.left, margins.right);
  const bodySize = median(lines.map(line => line.size)) ?? 10;
  const bodyRight = Math.max(maxRight - 18, ...lines.filter(line => Math.abs(line.size - bodySize) < 1.4).map(line => line.right));

  const children = [];
  const rendered = figures.length ? await renderPage(page, viewport) : null;
  let previousBottom = margins.top;
  try {
    for (let i = 0; i < blocks.length; i++) {
      const block = blocks[i];
      if (block.type === 'image') {
        const figure = await inlineFigure(rendered, block, viewport, margins, previousBottom, pageNumber);
        children.push(figure.paragraph);
        previousBottom = figure.bottom;
      } else if (block.type === 'table') {
        if (block.y - previousBottom > 1) children.push(gapParagraph(block.y - previousBottom));
        children.push(wordTable(block, margins, viewport.width));
        previousBottom = Math.max(previousBottom, block.y) + block.bottom - block.y;
      } else {
        const paragraph = [block];
        while (i + 1 < blocks.length && canWrap(blocks[i], blocks[i + 1], bodyRight)) paragraph.push(blocks[++i]);
        children.push(wordParagraph(paragraph, margins, previousBottom, bodySize));
        previousBottom = paragraphBottom(paragraph, previousBottom);
      }
    }
    if (blocks.at(-1).type === 'table') children.push(gapParagraph(1));
    return { section: wordSection(viewport, margins, children), scanned: false };
  } finally {
    if (rendered) rendered.canvas.width = rendered.canvas.height = 0;
  }
}

export async function convertPdf(file, mode, onProgress, askPassword, recognizeScans = true, signal = new AbortController().signal) {
  signal.throwIfAborted();
  const bytes = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    const cancel = () => reader.abort();
    signal.addEventListener('abort', cancel, { once: true });
    reader.onloadend = () => {
      signal.removeEventListener('abort', cancel);
      if (signal.aborted) reject(signal.reason);
      else if (reader.error) reject(reader.error);
      else resolve(new Uint8Array(reader.result));
    };
    reader.readAsArrayBuffer(file);
  });
  signal.throwIfAborted();
  initializeWorker();
  const loading = getDocument({
    data: bytes,
    CMapReaderFactory: EmbeddedCMaps,
    StandardFontDataFactory: EmbeddedFonts,
    WasmFactory: EmbeddedWasm,
    useWorkerFetch: false,
    fontExtraProperties: true,
    isEvalSupported: false,
    wasmUrl: 'file:///embedded/wasm/',
  });
  let canceled = false, unlocked = false, guarded = false;
  let closing;
  const destroy = () => closing ??= loading.destroy().catch(() => {});
  signal.addEventListener('abort', destroy, { once: true });
  let ocr;
  loading.onPassword = (update, reason) => {
    if (signal.aborted) return;
    unlocked = true;
    askPassword(reason).then(password => {
      canceled = password === null;
      if (!signal.aborted) update(password ?? new Error('PASSWORD_CANCELLED'));
    }, error => update(error));
  };
  try {
    const pdf = await loading.promise;
    const sections = [];
    const nativePages = [], guardedPages = [];
    const scanPages = [];
    const recognizedPages = [];
    const reviewPages = [];
    for (let number = 1; number <= pdf.numPages; number++) {
      signal.throwIfAborted();
      onProgress(number, pdf.numPages);
      const page = await pdf.getPage(number);
      try {
        const native = page.getViewport({ scale: 1 });
        const scale = Math.min(1, MAX_WORD_PAGE_POINTS / Math.max(native.width, native.height));
        const viewport = scale === 1 ? native : page.getViewport({ scale });
        if (mode === 'appearance') {
          sections.push(await appearanceSection(page, viewport, number));
        } else {
          const recognize = recognizeScans ? async (canvas, dpi) => {
            signal.throwIfAborted();
            // Avoid loading the LSTM core for truly empty pages.
            if (blankPage(canvas)) return null;
            if (!ocr) {
              onProgress(number, pdf.numPages, 'loading-ocr');
              ocr = startOcr(signal);
            }
            const reader = await ocr;
            onProgress(number, pdf.numPages, 'ocr', 0);
            const report = fraction => onProgress(number, pdf.numPages, 'ocr', clamp(fraction, 0, 1));
            try {
              return await reader.recognize(canvas, dpi, report);
            } catch {
              reader.stop();
              signal.throwIfAborted();
              onProgress(number, pdf.numPages, 'retry-ocr');
              ocr = startOcr(signal);
              const retry = await ocr;
              return retry.recognize(canvas, dpi, report, true);
            }
          } : null;
          const result = mode === 'visible'
            ? await scannedSection(page, viewport, number, recognize)
            : await smartSection(page, viewport, number, recognize, signal);
          guarded ||= Boolean(result.guarded);
          if (result.guarded) guardedPages.push(number);
          if (!result.scanned && !result.recognized) nativePages.push(number);
          const { section, scanned, recognized, review } = result;
          sections.push(section);
          if (scanned) scanPages.push(number);
          if (recognized) recognizedPages.push(number);
          if (review) reviewPages.push(number);
        }
      } finally {
        page.cleanup();
      }
    }
    signal.throwIfAborted();
    onProgress(pdf.numPages + 1, pdf.numPages);
    let hasFooter = false;
    for (const section of sections) {
      if (section.footers) hasFooter = true;
      else if (hasFooter) {
        section.footers = { default: new Footer({ children: [gapParagraph(1)] }) };
        hasFooter = false;
      }
    }
    const document = new Document({ title: 'Converted document', creator: 'Local PDF to Word', sections,
      styles: { default: { document: { run: { font: { ascii: 'Arial', hAnsi: 'Arial', eastAsia: 'Microsoft YaHei' }, size: 20 },
        paragraph: { spacing: { before: 0, after: 0 } } } } } });
    return { blob: await Packer.toBlob(document), nativePages, guardedPages, scanPages, recognizedPages, reviewPages, guarded, unlocked, pageCount: pdf.numPages };
  } catch (error) {
    if (canceled) throw new Error('PASSWORD_CANCELLED');
    throw error;
  } finally {
    if (ocr) (await ocr.catch(() => null))?.stop();
    signal.removeEventListener('abort', destroy);
    await destroy();
    URL.revokeObjectURL(GlobalWorkerOptions.workerSrc);
    GlobalWorkerOptions.workerSrc = '';
    assets = undefined;
  }
}
