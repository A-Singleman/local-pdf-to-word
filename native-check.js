import { OPS } from 'pdfjs-dist';

// Native conversion is an optimization. An inconclusive check never authorizes
// source text, even if OCR later returns no text. Keep this independent of OCR.
const textOps = new Set([OPS.showText, OPS.showSpacedText, OPS.nextLineShowText,
  OPS.nextLineSetSpacingShowText]);
const complexPaint = new Set([OPS.beginAnnotation, OPS.beginGroup, OPS.shadingFill,
  OPS.paintFormXObjectBegin, OPS.setFillColorN, OPS.paintImageMaskXObject,
  OPS.paintImageMaskXObjectGroup, OPS.paintImageMaskXObjectRepeat]);
const normalize = s => s.normalize('NFKC').replace(/\s+/gu, '');
const invalid = /[\p{Co}\p{Cf}\p{Cs}\p{Cn}\uFFFD\u0000-\u0008\u000b-\u001f]/u;

function uncertainLayer(page, text, op, spans, viewport) {
  if (!spans.length || spans.length > 12000 || op.fnArray.length > 300000) return true;
  const shown = [], paints = [], stack = [];
  let color;
  for (let i = 0; i < op.fnArray.length; i++) {
    const code = op.fnArray[i], args = op.argsArray[i];
    if (code === OPS.save) stack.push(color);
    if (code === OPS.restore) color = stack.pop();
    if (code === OPS.setFillRGBColor) {
      color = /^#[0-9a-f]{6}$/i.test(args[0]) ? args[0].slice(1).toUpperCase() : undefined;
    }
    if (complexPaint.has(code)) return true;
    if (code === OPS.setTextRenderingMode && args[0] !== 0) return true;
    if (code === OPS.setGState && args[0].some(([key, value]) =>
      (['ca','CA'].includes(key) && value < .98) || (key === 'SMask' && value) ||
      (key === 'BM' && !['Normal','source-over'].includes(value)))) return true;
    if (code === OPS.setFont) {
      const font = page.commonObjs.get(args[0]);
      if (!font || font.isType3Font || font.isInvalidPDFjsFont) return true;
    }
    if (!textOps.has(code)) continue;
    if (code !== OPS.showText || !Array.isArray(args[0])) return true;
    for (const glyph of args[0]) {
      if (typeof glyph === 'number') continue;
      if (!glyph || typeof glyph.unicode !== 'string' || invalid.test(glyph.unicode)) return true;
      if (glyph.isSpace && !glyph.unicode.trim()) continue;
      // A glyph mapping to an unrelated string is not evidence for that text.
      if (!glyph.unicode || !glyph.isInFont || !(glyph.width > 0) ||
          [...glyph.unicode].length !== 1 ||
          (glyph.originalCharCode !== glyph.unicode.codePointAt(0) &&
           glyph.fontChar !== glyph.unicode)) return true;
      shown.push(glyph.unicode);
      for (const ch of normalize(glyph.unicode)) paints.push(color);
    }
  }
  const extracted = text.items.map(t => t.str || '').join('');
  if (invalid.test(extracted) || normalize(shown.join('')) !== normalize(extracted)) return true;
  // Apply unambiguous solid fills only when the stream and extracted
  // spans correspond. These spans are discarded if any visibility test fails.
  if (spans.map(s => normalize(s.text)).join('') === normalize(extracted)) {
    let start = 0;
    for (const span of spans) {
      const end = start + [...normalize(span.text)].length;
      const paint = paints[start];
      if (paint && end > start && paints.slice(start, end).every(c => c === paint)) span.color = paint;
      start = end;
    }
  }
  // Reject off-page, overlapping or collapsed text, including overprinted runs.
  const active = [];
  for (const s of [...spans].sort((a,b) => a.y - b.y)) {
    if (![s.x,s.right,s.y,s.bottom,s.size].every(Number.isFinite) ||
        s.size < 3 || s.x < -.5 || s.y < -.5 || s.right > viewport.width + .5 ||
        s.bottom > viewport.height + .5 || s.right - s.x < .09 * s.size * normalize(s.text).length) return true;
    for (let i = active.length - 1; i >= 0; i--) {
      const other = active[i];
      if (other.bottom <= s.y) { active.splice(i,1); continue; }
      const size = Math.min(s.size,other.size);
      if (Math.min(other.bottom,s.bottom) - s.y > size * .5 &&
          Math.min(other.right,s.right) - Math.max(other.x,s.x) > size * .15) return true;
    }
    if (active.length > 300) return true;
    active.push(s);
  }
  return false;
}

// Compare a normal render against the same page with text painting suppressed.
// Require contrasting ink across each nonblank run. Never sample raw PDF images.
// This is a visibility heuristic, not proof of a font's semantic correctness.
export async function canUseNative(page, viewport, text, operators, spans) {
  if (uncertainLayer(page, text, operators, spans, viewport)) return false;
  const scale = Math.min(1.7, 2300 / Math.max(viewport.width, viewport.height),
    Math.sqrt(2200000 / (viewport.width * viewport.height)));
  const view = page.getViewport({scale: viewport.scale * scale});
  const width = Math.ceil(view.width), height = Math.ceil(view.height);
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d', { alpha:false, willReadFrequently:true });
  const paint = async operationsFilter => {
    canvas.width = width;
    canvas.height = height;
    await page.render({canvas, canvasContext:context, viewport:view,
      background:'#ffffff', operationsFilter}).promise;
    return context.getImageData(0,0,width,height).data;
  };
  try {
    const ink = await paint(null);
    const base = await paint(i => !textOps.has(operators.fnArray[i]));
    for (const span of spans) {
      const first = Math.max(0, Math.floor(span.x * scale));
      const end = Math.min(width, Math.ceil(span.right * scale));
      const top = Math.max(0, Math.floor(span.y * scale));
      const bottom = Math.min(height, Math.ceil(span.bottom * scale));
      const em = span.size * scale;
      if (end <= first || em < 4 || bottom <= top) return false;
      let changed = 0, gap = 0;
      for (let x = first; x < end; x++) {
        let marked = false;
        for (let j = (top * width + x) * 4; j < bottom * width * 4; j += width * 4) {
          if (Math.abs(ink[j]-base[j]) + Math.abs(ink[j+1]-base[j+1]) +
              Math.abs(ink[j+2]-base[j+2]) >= 135) {
            marked = true;
            changed++;
          }
        }
        gap = marked ? 0 : gap+1;
        if (gap > em * 1.3) return false;
      }
      if (changed < Math.max(1, (end-first)*em*.009)) return false;
    }
    return true;
  } finally {
    canvas.width = canvas.height = 0;
  }
}
