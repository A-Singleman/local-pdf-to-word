import { ungzip } from 'pako';
import { cellImage, fillInLine, formTextImage, scanTableLayout } from './scan-table.js';
import { median } from './layout.js';
import { headingRegions, replaceOcrLines } from './scan-heading.js';

const languageCodes = ['chi_sim', 'eng'];
const bilingual = languageCodes.join('+');
const fromBase64 = value => Uint8Array.fromBase64 ? Uint8Array.fromBase64(value) :
  Uint8Array.from(atob(value), symbol => symbol.charCodeAt(0));

class OcrError extends Error {
  constructor(code, cause) {
    super(code, { cause });
    this.code = code;
  }
}

async function expandCore(compressed) {
  if (typeof DecompressionStream === 'function') {
    try {
      const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream('gzip'));
      return await new Response(stream).arrayBuffer();
    } catch {
      // The embedded decompressor also works when the browser's gzip stream is unavailable.
    }
  }
  return ungzip(compressed);
}

function highContrastCopy(source) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(source.width * .75));
  canvas.height = Math.max(1, Math.round(source.height * .75));
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.imageSmoothingQuality = 'high';
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
  const stride = canvas.width * 4;
  for (let start = 0; start < pixels.data.length; start += stride) {
    let darkPixels = 0;
    for (let i = start; i < start + stride; i += 4) {
      const gray = .299 * pixels.data[i] + .587 * pixels.data[i + 1] + .114 * pixels.data[i + 2];
      if (gray < 128) darkPixels++;
      const value = gray > 160 ? 255 : 0;
      pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = value;
    }
    // Remove long printed rules from the OCR retry image while keeping the original page intact.
    if (darkPixels > canvas.width * .55) pixels.data.fill(255, start, start + stride);
  }
  context.putImageData(pixels, 0, 0);
  return canvas;
}

function removeBleedThrough(source) {
  let rgba;
  try {
    rgba = source.getContext('2d').getImageData(0, 0, source.width, source.height).data;
  } catch {
    return null;
  }
  let dark = 0, faint = 0, samples = 0;
  for (let i = 0; i < rgba.length; i += 44) {
    const brightest = Math.max(rgba[i], rgba[i + 1], rgba[i + 2]);
    const darkest = Math.min(rgba[i], rgba[i + 1], rgba[i + 2]);
    if (brightest < 135) dark++;
    if (brightest >= 200 && brightest <= 246 && brightest - darkest < 16) faint++;
    samples++;
  }
  if (dark < samples * .006 || faint < samples * .022 || faint < dark * .65) return null;
  const canvas = document.createElement('canvas');
  formTextImage(source, rgba, [], canvas);
  return { canvas, rgba };
}

function markDateAndSealLines(data, rgba, width, height) {
  const lines = (data.blocks ?? []).flatMap(block => block.paragraphs ?? []).flatMap(paragraph => paragraph.lines);
  for (const line of lines) {
    if (/年[^。；]{0,24}月|月[^。；]{0,10}日|日起至/.test(line.text)) {
      line.review = true;
      continue;
    }
    const { x0, y0, x1, y1 } = line.bbox;
    let colored = 0;
    for (let y = Math.max(0, y0); y < Math.min(height, y1); y += 3) {
      for (let x = Math.max(0, x0); x < Math.min(width, x1); x += 3) {
        const i = (y * width + x) * 4;
        if (rgba[i] - rgba[i + 1] > 42 && rgba[i] - rgba[i + 2] > 30) colored++;
      }
    }
    if (colored >= Math.max(6, (x1 - x0) * (y1 - y0) * .001)) line.review = true;
  }
}

function hasRuledGrid(canvas) {
  const { width, height } = canvas;
  let pixels;
  try {
    pixels = canvas.getContext('2d').getImageData(0, 0, width, height).data;
  } catch {
    return false;
  }
  function hasThinRules(horizontal, required, fraction) {
    const count = horizontal ? height : width;
    const length = horizontal ? width : height;
    const stride = horizontal ? 4 : width * 4;
    const limit = Math.ceil(length * fraction);
    const maxThickness = Math.max(8, Math.ceil(count * .007));
    let rules = 0, band = 0;
    for (let line = 0; line <= count; line++) {
      let run = 0;
      if (line < count) {
        let pixel = horizontal ? line * width * 4 : line * 4;
        for (let i = 0; i < length && run < limit; i++, pixel += stride) {
          const gray = (2 * pixels[pixel] + 5 * pixels[pixel + 1] + pixels[pixel + 2]) / 8;
          run = gray < 203 ? run + 1 : 0;
        }
      }
      if (run >= limit) {
        band++;
      } else if (band) {
        if (band <= maxThickness && ++rules === required) return true;
        band = 0;
      }
    }
    return false;
  }
  return hasThinRules(true, 3, .52) && hasThinRules(false, 3, .16);
}

const letterCount = text => text?.match(/[\p{L}\p{N}]/gu)?.length ?? 0;
const hanCount = text => text?.match(/\p{Script=Han}/gu)?.length ?? 0;
const compact = text => text?.replace(/\s+/g, '') ?? '';

export function ocrLineMetrics(line) {
  const boxHeight = line.bbox.y1 - line.bbox.y0;
  const words = (line.words ?? []).filter(word => word.bbox.y1 > word.bbox.y0 && letterCount(word.text));
  const measured = words.filter(word => word.confidence >= 55);
  const sample = measured.length ? measured : words;
  const height = median(sample.map(word => word.bbox.y1 - word.bbox.y0)) ?? boxHeight;
  const baseline = median(sample.map(word => word.bbox.y1)) ?? line.bbox.y1;
  const weakWords = words.filter(word => word.confidence < 55).length;
  return {
    height, baseline,
    stretched: words.length >= 2 && boxHeight > height * 1.75,
    weakWords: weakWords >= Math.max(1, Math.ceil(words.length * .25)),
  };
}

function needsLineReview(line) {
  const { weakWords, stretched } = ocrLineMetrics(line);
  const fragment = /(?:^|\s)[\[\]<>|_]{1,}[A-Za-z]|[A-Za-z][\[\]<>|_]{1,}(?:\s|$)/u.test(line.text);
  return line.confidence < 70 || weakWords || stretched || (fragment && line.confidence < 84);
}
const numberValue = text => {
  const input = compact(text).replace(/^[¥￥$€£]/, '');
  return /^-?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(input) ? Number(input.replace(/,/g, '')) : null;
};

function checkLineAmounts(rows) {
  const headers = rows[0].map(cell => compact(cell.text));
  const quantity = headers.findIndex(text => /^(数量|qty\.?|quantity)$/i.test(text));
  const price = headers.findIndex(text => /^(单价|unitprice)$/i.test(text));
  const total = headers.findIndex(text => /^(总价|金额|小计|amount|total)$/i.test(text));
  if (total < 0) return;
  let running = 0, complete = true, counted = 0;
  for (const row of rows.slice(1)) {
    const amount = numberValue(row[total].text);
    if (row.slice(0, total).some(c => /^(合计|总计|grandtotal|total)[:：]?$/i.test(compact(c.text)))) {
      if (complete && counted > 0 && (amount === null || Math.abs(amount - running) > .011)) {
        row[total].review = true;
      }
      break;
    }
    if (amount !== null) { running += amount; counted++; }
    else if (row.some(c => c.text.trim())) complete = false;
  }
  if (Math.min(quantity, price) < 0) return;
  for (const row of rows.slice(1)) {
    const cells = [row[quantity], row[price], row[total]];
    const [count, unit, sum] = cells.map(cell => numberValue(cell.text));
    if ([count, unit, sum].every(value => value !== null) && Math.abs(count * unit - sum) > .011) {
      cells.forEach(cell => { cell.review = true; });
    }
  }
}

function removeOverlappingLines(data) {
  const paragraphs = (data.blocks ?? []).flatMap(block => block.paragraphs ?? []);
  const lines = paragraphs.flatMap(paragraph => paragraph.lines);
  for (const paragraph of paragraphs) {
    paragraph.lines = paragraph.lines.filter(line => {
      const { x0, y0, x1, y1 } = line.bbox;
      return !lines.some(other => {
        if (other === line || !(other.confidence >= line.confidence + 18) || !letterCount(other.text)) return false;
        const box = other.bbox;
        const overlapX = Math.min(x1, box.x1) - Math.max(x0, box.x0);
        const overlapY = Math.min(y1, box.y1) - Math.max(y0, box.y0);
        return overlapX > (x1 - x0) * .82 && overlapY > (y1 - y0) * .8;
      });
    });
  }
  return paragraphs.flatMap(paragraph => paragraph.lines);
}

export async function startOcr(signal) {
  let workerUrl;
  let worker;
  let activeJob;
  let activeLanguages;
  let jobNumber = 0;

  function stop() {
    signal?.removeEventListener('abort', stop);
    if (activeJob) finish(new DOMException('Cancelled', 'AbortError'));
    worker?.terminate();
    worker = undefined;
    if (workerUrl) URL.revokeObjectURL(workerUrl);
    workerUrl = undefined;
  }

  function finish(error, result) {
    if (!activeJob) return;
    const { resolve, reject, timeout } = activeJob;
    clearTimeout(timeout);
    activeJob = undefined;
    if (error) reject(error);
    else resolve(result);
  }

  // Use the bundled Tesseract 7 worker's protocol to load model bytes without a network or cache.
  function request(action, payload, { transfer = [], onProgress } = {}) {
    return new Promise((resolve, reject) => {
      const code = action === 'recognize' ? 'OCR-READ' : 'OCR-START';
      if (!worker) {
        reject(new OcrError(code));
        return;
      }
      const jobId = String(++jobNumber);
      const timeout = setTimeout(() => {
        finish(new OcrError('OCR-TIMEOUT'));
        stop();
      }, action === 'recognize' ? 90_000 : 45_000);
      activeJob = { jobId, code, resolve, reject, onProgress, timeout };
      try {
        worker.postMessage({ workerId: 'pdf-ocr', jobId, action, payload }, transfer);
      } catch (error) {
        finish(new OcrError(code, error));
      }
    });
  }

  async function useLanguages(langs) {
    if (activeLanguages === langs) return;
    activeLanguages = undefined;
    await request('initialize', { langs, oem: 1 });
    activeLanguages = langs;
  }

  try {
    const assets = JSON.parse(document.getElementById('ocr-assets').textContent);
    const core = await expandCore(fromBase64(assets.core));
    signal?.throwIfAborted();
    signal?.addEventListener('abort', stop, { once: true });
    // Put the core in the same classic worker so opening a local HTML never needs nested blob imports.
    const source = new Blob([core, '\n;\n', fromBase64(assets.worker)], { type: 'text/javascript' });
    workerUrl = URL.createObjectURL(source);
    worker = new Worker(workerUrl);
    worker.onmessage = ({ data: message }) => {
      if (message.jobId !== activeJob?.jobId) return;
      if (message.status === 'progress') {
        if (message.data.status === 'recognizing text') activeJob.onProgress?.(message.data.progress);
      } else if (message.status === 'resolve') {
        finish(null, message.data);
      } else if (message.status === 'reject') {
        finish(new OcrError(activeJob.code, new Error(message.data)));
      }
    };
    worker.onerror = worker.onmessageerror = event => {
      finish(new OcrError(activeJob?.code ?? 'OCR-START', new Error(event.message || 'OCR worker stopped')));
      stop();
    };
    await request('load', { options: { lstmOnly: true, logging: false } });
    const langs = languageCodes.map(code => ({ code, data: fromBase64(assets[code]) }));
    await request('loadLanguage', { langs, options: { cacheMethod: 'none', lstmOnly: true } },
      { transfer: langs.map(lang => lang.data.buffer) });
    await useLanguages(bilingual);
  } catch (error) {
    stop();
    throw error instanceof OcrError ? error : new OcrError('OCR-START', error);
  }

  async function recognizeImage(canvas, dpi, onProgress, pageSegmentation = '6', rotateAuto = true, digits = false) {
    signal?.throwIfAborted();
    const png = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    if (!png) throw new OcrError('OCR-READ');
    const image = new Uint8Array(await png.arrayBuffer());
    return request('recognize', {
      image,
      options: { rotateAuto, tessedit_pageseg_mode: pageSegmentation, user_defined_dpi: String(dpi),
        ...(digits ? { tessedit_char_whitelist: '0123456789.,-¥￥' } : {}) },
      output: { text: true, blocks: true },
    }, { transfer: [image.buffer], onProgress });
  }

  async function checkFormFields(data, canvas, rgba, dpi, crop) {
    const display = /^(?:客户名称|联系人|联系电话|手机号码|姓名|税号|账号|户名)[:：]?$/;
    const lines = (data.blocks ?? []).flatMap(block => block.paragraphs)
      .flatMap(paragraph => paragraph.lines);
    const checked = new Set();
    for (const label of lines.filter(line => display.test(compact(line.text))).slice(0, 12)) {
      const box = label.bbox;
      const height = box.y1 - box.y0;
      const value = lines.filter(line => line !== label && line.bbox.x0 >= box.x1 - 2 &&
        Math.min(line.bbox.y1, box.y1) - Math.max(line.bbox.y0, box.y0) >= height * .53)
        .sort((a, b) => a.bbox.x0 - b.bbox.x0)[0];
      if (!value || display.test(compact(value.text)) || checked.has(value) ||
          value.bbox.x0 - box.x1 > canvas.width * .21) continue;
      checked.add(value);
      const { x0, x1, y0, y1 } = value.bbox;
      const bounds = cellImage(canvas, rgba, Math.max(0, x0 - 9), Math.max(0, y0 - 9),
        Math.min(canvas.width, x1 + 9), Math.min(canvas.height, y1 + 9), crop);
      if (!bounds) continue;
      const retry = await recognizeImage(crop, dpi, undefined, '7', false);
      const candidate = retry.text?.trim();
      const first = compact(value.text), second = compact(candidate);
      value.review = value.confidence < 78 || !second || first !== second;
      if (first !== second && !/电话|号码|税号|账号/.test(compact(label.text)) &&
          second.length >= Math.max(2, first.length - 1) && second.length <= first.length + 1 &&
          retry.confidence >= Math.max(86, value.confidence + 4)) {
        value.text = candidate;
      }
    }
  }

  async function recoverSummaryLabels(rows, grid, canvas, rgba, dpi, crop) {
    const label = /^(?:合计|总计|小计|应付合计|subtotal|total|amountdue)[:：;；]?$/i;
    const isSummary = reading => reading.confidence >= 75 && label.test(compact(reading.text));
    const headers = rows[0].map(cell => compact(cell.text));
    const amount = headers.findIndex(text => /^(总价|金额|小计|amount|total)$/i.test(text));
    const quantity = headers.findIndex(text => /^(数量|qty\.?|quantity)$/i.test(text));
    if (amount < 2) return;
    for (const [r, row] of rows.entries()) {
      if (!r || numberValue(row[amount].text.replace(/^\$/, '')) === null ||
          (quantity >= 0 && numberValue(row[quantity].text) !== null)) continue;
      if (row.slice(0, amount).some(cell => label.test(compact(cell.text)))) continue;
      for (let c = 0; c < amount - 1; c++) {
        const left = compact(row[c].text), right = compact(row[c + 1].text);
        if (!left || !right || !/^(?:合|小|总|应付|sub|to|amount)/i.test(left) ||
            left.length + right.length > 12 || numberValue(right) !== null) continue;
        const bounds = cellImage(canvas, rgba, grid.xs[c], grid.ys[r], grid.xs[c + 2], grid.ys[r + 1], crop);
        if (!bounds) continue;
        let reading = await recognizeImage(crop, dpi, undefined, '7', false);
        if (!isSummary(reading)) {
          const enlarged = document.createElement('canvas');
          enlarged.width = crop.width * 2;
          enlarged.height = crop.height * 2;
          const context = enlarged.getContext('2d');
          context.imageSmoothingQuality = 'high';
          context.drawImage(crop, 0, 0, enlarged.width, enlarged.height);
          try {
            reading = await recognizeImage(enlarged, dpi * 2, undefined, '7', false);
          } finally {
            enlarged.width = enlarged.height = 0;
          }
        }
        if (!isSummary(reading)) continue;
        const text = reading.text.trim().replace(/[;；]$/, ':');
        row[c] = { text: '' };
        row[c + 1] = { text, review: reading.confidence < 85, height: crop.height - 24 };
        break;
      }
    }
  }

  async function recoverSignature(data, canvas, rgba, table, dpi, crop) {
    const lines = (data.blocks ?? []).flatMap(block => block.paragraphs)
      .flatMap(paragraph => paragraph.lines);
    const padding = Math.max(8, Math.round(dpi * .045));
    // Sparse OCR can split a single form line into name, date and trailing day.
    const anchors = lines.filter(line => /签|日期/.test(compact(line.text)) && line.bbox.y0 > table.bottom);
    for (const anchor of anchors.slice(0, 4)) {
      const line = lines.filter(part => Math.abs(part.bbox.y0 - anchor.bbox.y0) < padding * 1.5)
        .sort((a, b) => a.bbox.x0 - b.bbox.x0)[0];
      const uncertain = !/签/.test(line.text);
      if (uncertain) line.review = true;
      const box = { x0: Math.max(0, Math.floor(line.bbox.x0 - padding)),
        x1: Math.min(canvas.width, table.right),
        y0: Math.max(padding, Math.floor(line.bbox.y0 - padding)),
        y1: Math.min(canvas.height - padding, Math.ceil(line.bbox.y1 + padding)) };
      const fillIn = fillInLine(canvas, rgba, box, dpi, crop);
      if (!fillIn) continue;
      const { blanks, inset } = fillIn;
      const reading = await recognizeImage(crop, dpi, undefined, '7', false);
      const text = compact(reading.text).replace(/[_—-]/g, '');
      const match = /^((?:签收|签字|验收|收货)[人入]|签名)[:：]?日期[:：]?(\d{4})年月日$/u.exec(text);
      if (!match || reading.confidence < 65) continue;
      const [name, month, day] = blanks.map(([left, right]) =>
        '_'.repeat(Math.max(1, Math.round((right - left) / (dpi * .083)))));
      const confidence = reading.confidence;
      const row = box.y0;
      const recognized = reading.blocks?.[0]?.paragraphs?.[0]?.lines?.[0];
      if (!recognized) continue;
      const { y0, y1 } = line.bbox;
      const nameEnd = blanks[0][1];
      const date = recognized.words?.find(word => word.bbox.x0 >= nameEnd - box.x0 + inset);
      const dateX = date ? box.x0 + date.bbox.x0 - inset : nameEnd + padding * 2;
      const fields = [
        { text: `${match[1].replace(/入$/, '人')}： ${name}`, bbox: { x0: line.bbox.x0, x1: nameEnd, y0, y1 } },
        { text: `日期：${match[2]} 年 ${month} 月 ${day} 日`,
          bbox: { x0: dateX, x1: blanks[2][1] + padding * 4, y0, y1 }, tabBefore: true },
      ];
      replaceOcrLines(data, fields.map(field => ({ ...field, row, confidence, formField: true,
        review: uncertain || confidence < 85 })), [
        { bbox: { ...box, x1: blanks[2][1] + padding * 5 } },
      ]);
      return;
    }
  }

  async function recognizeTables(canvas, dpi, onProgress) {
    let layout;
    try {
      layout = scanTableLayout(canvas);
    } catch {
      return null;
    }
    const { rgba, grids } = layout;
    if (!grids.length) return null;
    const count = grids.reduce((sum, grid) => sum + (grid.xs.length - 1) * (grid.ys.length - 1), 0);
    if (count > 240) return null;
    const crop = document.createElement('canvas');
    const masked = document.createElement('canvas');
    const tables = [];
    let completed = 0;
    try {
      for (const grid of grids) {
        const rows = [];
        for (let row = 0; row < grid.ys.length - 1; row++) {
          const cells = [];
          for (let col = 0; col < grid.xs.length - 1; col++) {
            const bounds = cellImage(canvas, rgba, grid.xs[col], grid.ys[row], grid.xs[col + 1], grid.ys[row + 1], crop);
            if (!bounds) {
              cells.push({ text: '' });
            } else {
              const data = await recognizeImage(crop, dpi, undefined, bounds.mode, false);
              const header = compact(rows[0]?.[col]?.text);
              const numericColumn = /^(序号|数量|单价|总价|金额|小计|no\.?|qty\.?|quantity|unitprice|amount|total)$/i.test(header);
              let text = data.text?.trim() ?? '';
              let review = !letterCount(text) || data.confidence < 75;
              if (numericColumn && /\d/.test(text) && !hanCount(text)) {
                const digits = await recognizeImage(crop, dpi, undefined, '7', false, true);
                const candidate = digits.text?.trim() ?? '';
                const firstValue = numberValue(text), secondValue = numberValue(candidate);
                if (secondValue !== null && (firstValue === secondValue || firstValue === null && digits.confidence > data.confidence)) {
                  text = firstValue === null ? candidate : text;
                }
                review ||= firstValue === null || secondValue !== null && secondValue !== firstValue;
              }
              cells.push({ text, review, numeric: numericColumn && numberValue(text) !== null,
                height: crop.height - 24 });
            }
            onProgress(++completed / count * .52);
          }
          rows.push(cells);
        }
        if (rows.filter(row => row.some(cell => letterCount(cell.text))).length < 2 ||
            rows.flat().filter(cell => letterCount(cell.text)).length < 3) continue;
        try {
          await recoverSummaryLabels(rows, grid, canvas, rgba, dpi, crop);
        } catch {
          // Keep the individual cell readings if the joined crop fails.
        }
        checkLineAmounts(rows);
        tables.push({ ...grid, rows });
      }
      if (!tables.length) return null;

      formTextImage(canvas, rgba, tables, masked);
      const data = await recognizeImage(masked, dpi, progress => onProgress(.52 + progress * .42), '11', false);
      removeOverlappingLines(data);
      try {
        await checkFormFields(data, canvas, rgba, dpi, crop);
        await recoverSignature(data, canvas, rgba, tables.at(-1), dpi, crop);
      } catch {
        // The first reading remains available if a cropped field cannot be read.
      }
      onProgress(1);
      return { data, tables, pixelScale: 1 };
    } finally {
      crop.width = crop.height = masked.width = masked.height = 0;
    }
  }

  async function refineWeakLines(result, canvas, dpi) {
    const { data, pixelScale } = result;
    const lines = removeOverlappingLines(data);
    for (const line of lines) line.review ||= needsLineReview(line);
    // A deskewed OCR box is no longer in the source canvas coordinates.
    if (!lines.length || Math.abs(data.rotateRadians ?? 0) >= .005) return result;
    const weak = lines.filter(line => line.review && letterCount(line.text) >= 2)
      .sort((a, b) => a.confidence - b.confidence).slice(0, 6);
    if (!weak.length) return result;
    await useLanguages(bilingual);
    const crop = document.createElement('canvas');
    try {
      for (const line of weak) {
        const box = line.bbox;
        const pad = (box.y1 - box.y0) * .22;
        const x = Math.max(0, Math.floor((box.x0 - pad) / pixelScale));
        const y = Math.max(0, Math.floor((box.y0 - pad) / pixelScale));
        const width = Math.min(canvas.width, Math.ceil((box.x1 + pad) / pixelScale)) - x;
        const height = Math.min(canvas.height, Math.ceil((box.y1 + pad) / pixelScale)) - y;
        if (width < 1 || height < 1) continue;
        crop.width = width;
        crop.height = height;
        crop.getContext('2d').drawImage(canvas, x, y, crop.width, crop.height, 0, 0, crop.width, crop.height);
        const { stretched } = ocrLineMetrics(line);
        const retry = await recognizeImage(crop, dpi, undefined, stretched ? '6' : '13', !stretched);
        const text = retry.text?.trim().replace(/\s*\n\s*/g, ' ');
        const newCount = letterCount(text), oldCount = letterCount(line.text);
        if (retry.confidence >= Math.max(75, line.confidence + 12) && newCount >= oldCount * .75 &&
            newCount <= oldCount * 1.65 && (!hanCount(line.text) || hanCount(text))) {
          line.text = text;
          line.confidence = retry.confidence;
          // A second reading can improve the draft without making disputed text definitive.
        }
      }
    } finally {
      crop.width = crop.height = 0;
    }
    return result;
  }

  async function readPage(canvas, dpi, onProgress, safe) {
    await useLanguages(bilingual);
    if (!safe) {
      const tables = await recognizeTables(canvas, dpi, onProgress);
      if (tables) return tables;
      const cleaned = removeBleedThrough(canvas);
      if (cleaned) {
        try {
          const data = await recognizeImage(cleaned.canvas, dpi, progress => onProgress(progress * .9), '6', false);
          if (letterCount(data.text) >= 55 && data.confidence >= 76) {
            markDateAndSealLines(data, cleaned.rgba, canvas.width, canvas.height);
            const result = { data, pixelScale: 1 };
            try {
              return await refineWeakLines(result, cleaned.canvas, dpi);
            } catch {
              return result;
            }
          }
        } finally {
          cleaned.canvas.width = cleaned.canvas.height = 0;
        }
      }
    }
    const pageSegmentation = hasRuledGrid(canvas) ? '3' : '6';
    if (safe) {
      const retry = highContrastCopy(canvas);
      const pixelScale = retry.width / canvas.width;
      try {
        const data = await recognizeImage(retry, Math.round(dpi * pixelScale), onProgress, pageSegmentation, false);
        for (const line of removeOverlappingLines(data)) line.review ||= needsLineReview(line);
        return { data, pixelScale };
      } finally {
        retry.width = retry.height = 0;
      }
    }
    const first = await recognizeImage(canvas, dpi, progress => onProgress(progress * .85),
      pageSegmentation, pageSegmentation === '6');
    const letters = letterCount(first.text);
    let result = { data: first, pixelScale: 1 };
    if (!letters || first.confidence < 85) {
      const han = hanCount(first.text);
      const mostlyChinese = han >= 4 && han >= letters * .7;
      let retry;
      try {
        if (mostlyChinese) await useLanguages('chi_sim');
        retry = highContrastCopy(canvas);
        const pixelScale = retry.width / canvas.width;
        const second = await recognizeImage(retry, Math.round(dpi * pixelScale),
          progress => onProgress(.85 + progress * .15), pageSegmentation, pageSegmentation === '6');
        const recoveredChinese = mostlyChinese && hanCount(second.text) > han && second.confidence >= first.confidence;
        if ((!letters && letterCount(second.text) >= 2) ||
            ((recoveredChinese || second.confidence > first.confidence + 2) &&
              letterCount(second.text) >= letters * .8)) {
          result = { data: second, pixelScale };
        }
      } catch {
        // The first result is still available if the optional second pass fails.
      } finally {
        if (retry) retry.width = retry.height = 0;
      }
    }
    try {
      return await refineWeakLines(result, canvas, dpi);
    } catch {
      return result;
    }
  }

  async function improveHeadings(result, source, dpi) {
    if (Math.abs(result.data.rotateRadians ?? 0) >= .005) return result;
    const regions = headingRegions(source).filter(box => !(result.tables ?? []).some(table =>
      box.x0 < table.right && box.x1 > table.x && box.y0 < table.bottom && box.y1 > table.y));
    if (!regions.length) return result;
    await useLanguages(bilingual);
    const crop = document.createElement('canvas');
    const headings = [];
    try {
      for (const box of regions) {
        const { x0, y0, x1, y1, row } = box;
        const width = x1 - x0, height = y1 - y0;
        const read = async zoom => {
          crop.width = width * zoom + 30;
          crop.height = height * zoom + 30;
          const context = crop.getContext('2d');
          context.fillStyle = '#fff';
          context.fillRect(0, 0, crop.width, crop.height);
          context.imageSmoothingQuality = 'high';
          context.drawImage(source, x0, y0, width, height, 15, 15, width * zoom, height * zoom);
          const data = await recognizeImage(crop, dpi * zoom, undefined, '7', false);
          return { confidence: data.confidence, text: data.text?.trim().replace(/\s*\n\s*/g, ' ') ?? '' };
        };
        let reading = await read(1);
        // Cross-check mixed-script headers at another scale. Do not silently
        // replace conflicting numbers or prefer a weaker crop over a good line.
        const disputed = /[A-Za-z]{2,}/.test(reading.text) && hanCount(reading.text) >= 2;
        let review = false;
        if (disputed && height < dpi / 6 && reading.confidence < 90 && hanCount(reading.text) >= 4) {
          const alternatives = [await read(1.5), await read(2)];
          const digits = text => text.replace(/\D/g, '');
          const normalized = text => text.replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();
          review = alternatives.some(other => normalized(other.text) !== normalized(reading.text));
          const match = alternatives.filter(other =>
            other.confidence >= 76 && digits(other.text) === digits(reading.text) &&
            hanCount(other.text) > hanCount(reading.text));
          // Two independent resamplings can agree on the words despite punctuation.
          if (match.length === 2 && normalized(match[0].text) === normalized(match[1].text)) {
            reading = match[0];
          } else {
            const best = match.sort((a,b) => b.confidence - a.confidence)[0];
            // Favor a clear Han recovery only on Han-dominant lines. Keep
            // the review marker, as legitimate acronyms can look similar.
            const gain = best ? hanCount(best.text) - hanCount(reading.text) : 0;
            const majority = hanCount(reading.text) >= letterCount(reading.text) * .65;
            const tolerance = gain >= 2 && majority ? 8 : 5;
            if (best && best.confidence >= Math.max(80, reading.confidence - tolerance)) reading = best;
          }
        } else if (disputed && height >= dpi / 6 && reading.confidence < 94) {
          const second = await read(1.5);
          const digits = text => text.replace(/\D/g, '');
          const differs = compact(second.text) !== compact(reading.text);
          if (differs) {
            review = true;
            if (second.confidence >= Math.max(82, reading.confidence + 2) &&
                digits(second.text) === digits(reading.text) &&
                hanCount(second.text) >= hanCount(reading.text) &&
                letterCount(second.text) >= letterCount(reading.text) * .85) reading = second;
          }
        }
        const { text, confidence } = reading;
        if (letterCount(text) < 2 || confidence < 80) continue;
        const bbox = Object.fromEntries(Object.entries({ x0, y0, x1, y1 })
          .map(([key, value]) => [key, value * result.pixelScale]));
        headings.push({ text, confidence, bbox, row, review });
      }
    } finally {
      crop.width = crop.height = 0;
    }
    if (headings.length) replaceOcrLines(result.data, headings);
    return result;
  }

  return {
    async recognize(canvas, dpi, onProgress, safe = false) {
      const result = await readPage(canvas, dpi, onProgress, safe);
      if (safe) return result;
      try {
        return await improveHeadings(result, canvas, dpi);
      } catch {
        return result;
      }
    },
    stop,
  };
}
