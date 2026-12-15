import { OPS, Util } from 'pdfjs-dist';

export const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
export const median = values => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
};

function point(matrix, x, y) {
  const result = [x, y];
  Util.applyTransform(result, matrix);
  return result;
}
function box(matrix, bounds) {
  const result = [Infinity, Infinity, -Infinity, -Infinity];
  Util.axialAlignedBoundingBox(bounds, matrix, result);
  return result;
}
const intersect = (a, b) => [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])];

// PDF.js 5's constructPath operator stores segment types followed by coordinates.
const pathPoints = { move: 0, line: 1, cubic: 2, quadratic: 3, close: 4 };
const strokes = new Set([OPS.stroke, OPS.closeStroke, OPS.fillStroke, OPS.eoFillStroke,
  OPS.closeFillStroke, OPS.closeEOFillStroke]);
const images = new Set([OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageMaskXObject]);

export function graphicsOnPage(operators, viewport) {
  const imagesOnPage = [];
  // Opaque paint after text is a risk signal, not a general redaction detector.
  let hasText = false, hiddenText = false;
  const overlays = [];
  const rules = { horizontal: [], vertical: [] };
  const pageBox = [0, 0, viewport.width, viewport.height];
  let state = { matrix: viewport.transform, clip: pageBox };
  let pendingClip = false;
  const stack = [];

  function recordImage(matrix) {
    const [x, y, right, bottom] = intersect(box(matrix, [0, 0, 1, 1]), state.clip);
    if (hasText) overlays.push([x, y, right, bottom]);
    if (right - x > 3 && bottom - y > 3 && !imagesOnPage.some(image =>
      Math.abs(image.x - x) < 1 && Math.abs(image.y - y) < 1 &&
      Math.abs(image.right - right) < 1 && Math.abs(image.bottom - bottom) < 1)) {
      imagesOnPage.push({ type: 'image', x, y, right, bottom });
    }
  }

  function recordRule(a, b) {
    const [x0, y0, x1, y1] = state.clip;
    const [x, y] = a;
    const [right, bottom] = b;
    if (Math.abs(y - bottom) <= .7 && y >= y0 - 1 && y <= y1 + 1) {
      const start = Math.max(x0, Math.min(x, right));
      const end = Math.min(x1, Math.max(x, right));
      if (end - start >= 9) rules.horizontal.push({ at: (y + bottom) / 2, start, end });
    }
    if (Math.abs(x - right) <= .7 && x >= x0 - 1 && x <= x1 + 1) {
      const start = Math.max(y0, Math.min(y, bottom));
      const end = Math.min(y1, Math.max(y, bottom));
      if (end - start >= 9) rules.vertical.push({ at: (x + right) / 2, start, end });
    }
  }

  function recordPath(data) {
    let current, start;
    for (let i = 0; i < data.length;) {
      const kind = data[i++];
      if (kind === pathPoints.move || kind === pathPoints.line) {
        const next = point(state.matrix, data[i++], data[i++]);
        if (kind === pathPoints.move) start = next;
        else if (current) recordRule(current, next);
        current = next;
      } else if (kind === pathPoints.close) {
        if (current && start) recordRule(current, start);
        current = start;
      } else if (kind === pathPoints.cubic || kind === pathPoints.quadratic) {
        i += kind === pathPoints.cubic ? 4 : 2;
        current = point(state.matrix, data[i++], data[i++]);
      } else {
        return;
      }
    }
  }

  function narrowClip(bounds) {
    if (bounds) state = { ...state, clip: intersect(state.clip, box(state.matrix, bounds)) };
  }

  function transform(matrix) {
    if (matrix) state = { ...state, matrix: Util.transform(state.matrix, matrix) };
  }

  for (let i = 0; i < operators.fnArray.length; i++) {
    const operation = operators.fnArray[i];
    const args = operators.argsArray[i];
    if (images.has(operation)) {
      recordImage(state.matrix);
      continue;
    }
    switch (operation) {
      case OPS.setFillRGBColor:
        state = { ...state, lightInk: /^#f[89a-f]f[89a-f]f[89a-f]$/i.test(args[0]) };
        break;
      case OPS.setLineWidth:
        state = { ...state, lineWidth: args[0] };
        break;
      case OPS.beginMarkedContentProps:
        // Optional layer visibility depends on viewer settings.
        if (args[0] === 'OC') hiddenText = true;
        break;
      case OPS.setTextRenderingMode:
        state = { ...state, invisible: (args[0] & 3) === 3 };
        break;
      case OPS.setGState:
        for (const [key, value] of args[0]) {
          if (key === 'ca') state = { ...state, transparent: value < .02 };
        }
        break;
      case OPS.showText:
      case OPS.showSpacedText:
        hasText = true;
        hiddenText ||= Boolean(state.invisible || state.transparent || state.lightInk || state.explicitClip);
        break;
      case OPS.save:
        stack.push(state);
        break;
      case OPS.beginGroup:
        stack.push(state);
        transform(args[0].matrix);
        narrowClip(args[0].bbox);
        break;
      case OPS.restore:
      case OPS.endGroup:
      case OPS.paintFormXObjectEnd:
      case OPS.endAnnotation:
        state = stack.pop() ?? state;
        break;
      case OPS.transform:
        transform(args);
        break;
      case OPS.paintFormXObjectBegin:
        stack.push(state);
        transform(args[0]);
        narrowClip(args[1]);
        break;
      case OPS.beginAnnotation:
        stack.push(state);
        state = { matrix: viewport.transform, clip: pageBox };
        narrowClip(args[1]);
        transform(args[2]);
        transform(args[3]);
        break;
      case OPS.clip:
      case OPS.eoClip:
        pendingClip = true;
        break;
      case OPS.constructPath: {
        const [paint, [path], bounds] = args;
        if (strokes.has(paint) && path?.length) recordPath(path);
        if (hasText && bounds && [OPS.fill, OPS.eoFill, OPS.fillStroke, OPS.eoFillStroke,
          OPS.closeFillStroke, OPS.closeEOFillStroke].includes(paint)) {
          const area = intersect(state.clip, box(state.matrix, bounds));
          if (area[2] - area[0] >= 3 && area[3] - area[1] >= 3) overlays.push(area);
        }
        if (bounds && (paint === OPS.fill || paint === OPS.eoFill)) {
          const [x0, y0, x1, y1] = box(state.matrix, bounds);
          if (x1 - x0 < 2 && y1 - y0 > 9) recordRule([(x0 + x1) / 2, y0], [(x0 + x1) / 2, y1]);
          if (y1 - y0 < 2 && x1 - x0 > 9) recordRule([x0, (y0 + y1) / 2], [x1, (y0 + y1) / 2]);
        }
        if (hasText && bounds && strokes.has(paint)) {
          const [a,b,c,d] = state.matrix;
          const pad = (state.lineWidth ?? 1) * Math.max(Math.hypot(a,b), Math.hypot(c,d)) / 2;
          if (pad >= 2) {
            const [x,y,r,t] = box(state.matrix, bounds);
            overlays.push(intersect(state.clip, [x-pad, y-pad, r+pad, t+pad]));
          }
        }
        if (pendingClip) {
          narrowClip(bounds);
          state = { ...state, explicitClip: true };
        }
        pendingClip = false;
        break;
      }
      case OPS.endPath:
        pendingClip = false;
        break;
      case OPS.paintInlineImageXObjectGroup:
      case OPS.paintImageMaskXObjectGroup:
        for (const image of args[1] ?? args[0]) {
          recordImage(Util.transform(state.matrix, image.transform));
        }
        break;
      case OPS.paintImageXObjectRepeat: {
        const [, scaleX, scaleY, positions] = args;
        for (let k = 0; k < positions.length; k += 2) {
          recordImage(Util.transform(state.matrix, [scaleX, 0, 0, scaleY, positions[k], positions[k + 1]]));
        }
        break;
      }
    }
  }
  return { images: imagesOnPage, rules, overlays, hiddenText };
}

export function extractSpans(page, text, viewport) {
  const fonts = new Map();
  const spans = [];
  for (const item of text.items) {
    const value = item.str?.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').replace(/\u00AD/g, '');
    if (!value?.trim()) continue;
    const [a, b, c, d, x, baseline] = Util.transform(viewport.transform, item.transform);
    const size = Math.max(1, Math.hypot(c, d) || item.height || 10);
    const dx = a / (Math.hypot(a, b) || 1) * item.width * viewport.scale;
    const dy = b / (Math.hypot(a, b) || 1) * item.width * viewport.scale;
    const style = text.styles[item.fontName];
    if (!fonts.has(item.fontName)) {
      const info = page.commonObjs.has(item.fontName) ? page.commonObjs.get(item.fontName) : null;
      const name = `${info?.name ?? ''} ${info?.fallbackName ?? ''} ${style?.fontFamily ?? ''}`;
      fonts.set(item.fontName, {
        bold: Boolean(info?.bold || info?.black || /bold|black|heavy|semibold|demi/i.test(name)),
        italics: Boolean(info?.italic || /italic|oblique/i.test(name)),
        family: /courier|mono|consolas/i.test(name) ? 'Courier New' : /times|georgia|garamond|\bserif/i.test(name) && !/sans/i.test(name) ? 'Times New Roman' : 'Arial',
        cjk: /simsun|song|ming|serif/i.test(name) && !/sans/i.test(name) ? 'SimSun' : 'Microsoft YaHei',
      });
    }
    spans.push({
      text: value,
      x: Math.min(x, x + dx), right: Math.max(x, x + dx),
      y: Math.min(baseline, baseline + dy) - size * .82,
      bottom: Math.max(baseline, baseline + dy) + size * .22,
      baseline, size, rtl: item.dir === 'rtl', ...fonts.get(item.fontName),
    });
  }
  return spans;
}

function mergeRules(rules) {
  const coordinateGroups = [];
  for (const rule of [...rules].sort((a, b) => a.at - b.at)) {
    const previous = coordinateGroups.at(-1);
    if (previous && rule.at - previous.at < 1.35) previous.rules.push(rule);
    else coordinateGroups.push({ at: rule.at, rules: [rule] });
  }
  return coordinateGroups.flatMap(group => {
    const merged = [];
    for (const rule of group.rules.sort((a, b) => a.start - b.start)) {
      const previous = merged.at(-1);
      if (previous && rule.start <= previous.end + 2.5) previous.end = Math.max(previous.end, rule.end);
      else merged.push({ at: group.at, start: rule.start, end: rule.end });
    }
    return merged;
  });
}

export function findTables(rules, spans) {
  const horizontal = mergeRules(rules.horizontal);
  const vertical = mergeRules(rules.vertical);
  if (horizontal.length * vertical.length > 350_000) return { tables: [], taken: new Set() };
  const parents = Array.from({ length: horizontal.length + vertical.length }, (_, i) => i);
  const hits = new Uint32Array(parents.length);
  function root(id) {
    while (id !== parents[id]) {
      parents[id] = parents[parents[id]];
      id = parents[id];
    }
    return id;
  }
  horizontal.forEach((h, i) => vertical.forEach((v, j) => {
    if (v.at < h.start - 2 || v.at > h.end + 2 || h.at < v.start - 2 || h.at > v.end + 2) return;
    const index = horizontal.length + j;
    parents[root(i)] = root(index);
    hits[i]++;
    hits[index]++;
  }));
  const groups = new Map();
  function add(rules, offset, dimension) {
    rules.forEach((rule, i) => {
      const id = i + offset;
      if (hits[id] < 2) return;
      const group = root(id);
      if (!groups.has(group)) groups.set(group, { horizontal: [], vertical: [] });
      groups.get(group)[dimension].push(rule);
    });
  }
  add(horizontal, 0, 'horizontal');
  add(vertical, horizontal.length, 'vertical');

  const tables = [];
  const taken = new Set();
  for (const group of groups.values()) {
    const left = group.vertical[0]?.at, right = group.vertical.at(-1)?.at;
    const top = group.horizontal[0]?.at, bottom = group.horizontal.at(-1)?.at;
    if (left === undefined || top === undefined) continue;
    const xs = group.vertical.filter(line => line.start <= top + 2 && line.end >= bottom - 2).map(line => line.at);
    const ys = group.horizontal.filter(line => line.start <= left + 2 && line.end >= right - 2).map(line => line.at);
    if (xs.length !== group.vertical.length || ys.length !== group.horizontal.length ||
        xs.length < 3 || ys.length < 2 || xs.length > 32 || ys.length > 150 ||
        xs.some((x, i) => i > 0 && x - xs[i - 1] < 10) || ys.some((y, i) => i > 0 && y - ys[i - 1] < 8)) continue;

    const rows = ys.slice(1).map(() => xs.slice(1).map(() => []));
    const contents = [];
    for (const span of spans) {
      if (taken.has(span)) continue;
      const cx = (span.x + span.right) / 2;
      const cy = span.baseline - span.size * .35;
      if (cx <= left || cx >= right || cy <= top || cy >= bottom) continue;
      const column = xs.findIndex(x => x > cx) - 1;
      const row = ys.findIndex(y => y > cy) - 1;
      if (span.x < xs[column] - 3 || span.right > xs[column + 1] + 3) continue;
      rows[row][column].push(span);
      contents.push(span);
    }
    if (rows.flat().filter(cell => cell.length).length < 2) continue;
    contents.forEach(span => taken.add(span));
    tables.push({ type: 'table', x: left, y: top, right, bottom, xs, ys, rows });
  }
  return { tables, taken };
}

export function findLines(spans) {
  const lines = [];
  for (const span of [...spans].sort((a, b) => a.baseline - b.baseline || a.x - b.x)) {
    const line = lines.at(-1);
    if (!line || span.baseline - line.baseline > Math.max(2.1, Math.min(line.size, span.size) * .21)) {
      lines.push({ type: 'line', spans: [span], x: span.x, right: span.right, y: span.y, bottom: span.bottom,
        size: span.size, baseline: span.baseline });
      continue;
    }
    line.spans.push(span);
    line.x = Math.min(line.x, span.x);
    line.right = Math.max(line.right, span.right);
    line.y = Math.min(line.y, span.y);
    line.bottom = Math.max(line.bottom, span.bottom);
    line.size = Math.max(line.size, span.size);
  }
  for (const line of lines) {
    const rtl = line.spans.filter(span => span.rtl).length > line.spans.length / 2;
    line.spans.sort((a, b) => rtl ? b.x - a.x : a.x - b.x);
    line.rtl = rtl;
  }
  return lines;
}
