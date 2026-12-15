function verticalRules(gray, width, height) {
  const minimum = Math.ceil(Math.max(35, width * .074, height * .055));
  const bands = [];
  for (let x = 0; x < width; x++) {
    let start = -1, end = -1;
    for (let y = 0; y <= height + 5; y++) {
      if (y < height && gray[y * width + x] < 233) {
        if (start < 0) start = y;
        end = y;
      } else if (start >= 0 && y - end > 5) {
        if (end - start + 1 >= minimum) {
          // Keep broken but aligned fragments together without merging adjacent columns.
          const band = bands.slice(-12).reverse().find(item => x - item.last <= 2 &&
            Math.abs(item.top - start) <= 16 && Math.abs(item.bottom - end - 1) <= 16);
          if (band) {
            band.last = x;
            band.top = Math.min(band.top, start);
            band.bottom = Math.max(band.bottom, end + 1);
          } else {
            bands.push({ first: x, last: x, top: start, bottom: end + 1 });
          }
        }
        start = -1;
      }
    }
  }
  return bands.filter(band => band.last - band.first + 1 <= Math.max(8, width * .009))
    .map(band => ({ x: Math.round((band.first + band.last) / 2), top: band.top, bottom: band.bottom }))
    .sort((a, b) => a.x - b.x);
}

function rowAxes(gray, width, left, right, top, bottom) {
  const bands = [];
  for (let y = top; y < bottom; y++) {
    let dark = 0;
    const start = y * width + left;
    for (let i = start; i < start + right - left; i++) if (gray[i] < 235) dark++;
    if (dark < (right - left) * .72) continue;
    const previous = bands.at(-1);
    if (previous && y - previous.end <= 3) previous.end = y;
    else bands.push({ start: y, end: y });
  }
  const first = bands[0], last = bands.at(-1);
  const edge = Math.max(5, Math.round((bottom - top) * .03));
  if (!first || first.start - top > edge || bottom - last.end > edge) return [];
  const axes = [top];
  for (const band of bands) {
    // A solid header background joins its top rule to its lower edge.
    const axis = band.end - band.start > 9 ? band.end : Math.round((band.start + band.end) / 2);
    if (axis - axes.at(-1) >= 15 && bottom - axis >= 15) axes.push(axis);
  }
  return [...axes, bottom];
}

function findGrids(gray, width, height) {
  const rules = verticalRules(gray, width, height);
  if (rules.length > 240) return [];
  const frames = [];
  const edge = Math.max(10, Math.round(height * .01));
  for (let i = 0; i < rules.length - 2; i++) {
    const left = rules[i];
    for (let j = i + 2; j < rules.length; j++) {
      const right = rules[j];
      if (right.x - left.x < width * .2 || Math.abs(left.top - right.top) > edge ||
          Math.abs(left.bottom - right.bottom) > edge) continue;
      const top = Math.max(left.top, right.top), bottom = Math.min(left.bottom, right.bottom);
      if (bottom - top < 45) continue;
      frames.push({ i, j, x: left.x, right: right.x, y: top, bottom, area: (right.x - left.x) * (bottom - top) });
    }
  }

  const grids = [];
  for (const frame of frames.sort((a, b) => b.area - a.area)) {
    const { i, j, x, right, y, bottom } = frame;
    if (grids.some(grid => x < grid.right && right > grid.x && y < grid.bottom && bottom > grid.y)) continue;
    const xs = [x];
    for (const rule of rules.slice(i + 1, j)) {
      if (rule.x - xs.at(-1) < 13 || right - rule.x < 13) continue;
      const overlap = Math.min(rule.bottom, bottom) - Math.max(rule.top, y);
      if (overlap >= (bottom - y) * .53) xs.push(rule.x);
    }
    if (xs.length < 2 || xs.length > 24) continue;
    xs.push(right);
    const ys = rowAxes(gray, width, x, right, y, bottom);
    if (ys.length < 3 || (xs.length - 1) * (ys.length - 1) > 240) continue;
    grids.push({ x, y, right, bottom, xs, ys });
  }
  return grids.sort((a, b) => a.y - b.y || a.x - b.x);
}

export function scanTableLayout(canvas) {
  const { width, height } = canvas;
  const rgba = canvas.getContext('2d').getImageData(0, 0, width, height).data;
  const gray = new Uint8Array(width * height);
  for (let i = 0, p = 0; i < gray.length; i++, p += 4) gray[i] = (2 * rgba[p] + 5 * rgba[p + 1] + rgba[p + 2]) / 8;
  return { rgba, grids: findGrids(gray, width, height) };
}

export function cellImage(canvas, rgba, x0, y0, x1, y1, target) {
  // Exclude the ruling, then crop to printed ink. RGB brightness separates black
  // lettering from light colored headers without changing the source image.
  const inset = Math.min(7, Math.floor(Math.min(x1 - x0, y1 - y0) * .09));
  x0 += inset; y0 += inset; x1 -= inset; y1 -= inset;
  let left = x1, top = y1, right = x0, bottom = y0, count = 0, colored = 0;
  const bands = [];
  const dark = index => Math.max(rgba[index], rgba[index + 1], rgba[index + 2]) < 150;
  for (let y = y0; y < y1; y++) {
    let ink = 0;
    for (let x = x0, i = (y * canvas.width + x0) * 4; x < x1; x++, i += 4) {
      if (Math.max(rgba[i], rgba[i + 1], rgba[i + 2]) - Math.min(rgba[i], rgba[i + 1], rgba[i + 2]) > 35) colored++;
      if (!dark(i)) continue;
      left = Math.min(left, x);
      right = Math.max(right, x + 1);
      ink++;
    }
    if (!ink) continue;
    top = Math.min(top, y);
    bottom = Math.max(bottom, y + 1);
    count += ink;
    if (ink < 2) continue;
    const band = bands.at(-1);
    if (band && y - band.end <= 4) band.end = y;
    else bands.push({ start: y, end: y });
  }
  if (count < 12 || right - left < 2 || bottom - top < 6) return null;
  const padding = 12;
  target.width = right - left + padding * 2;
  target.height = bottom - top + padding * 2;
  const context = target.getContext('2d');
  if (colored < (x1 - x0) * (y1 - y0) * .18) {
    context.fillStyle = '#fff';
    context.fillRect(0, 0, target.width, target.height);
    context.drawImage(canvas, left, top, right - left, bottom - top, padding, padding, right - left, bottom - top);
  } else {
    const image = context.createImageData(target.width, target.height);
    image.data.fill(255);
    for (let y = top; y < bottom; y++) {
      for (let x = left; x < right; x++) {
        if (!dark((y * canvas.width + x) * 4)) continue;
        const i = ((y - top + padding) * target.width + x - left + padding) * 4;
        image.data[i] = image.data[i + 1] = image.data[i + 2] = 0;
      }
    }
    context.putImageData(image, 0, 0);
  }
  return { mode: bands.filter(band => band.end - band.start >= 6).length > 1 ? '6' : '7' };
}

export function fillInLine(canvas, rgba, box, dpi, target) {
  const { x0, x1, y0, y1 } = box;
  const minimum = Math.round(dpi * .24);
  const tolerance = Math.max(2, Math.round(dpi * .012));
  let blanks = [], best = 0;
  for (let y = y0; y < y1; y++) {
    const runs = [];
    let first, last;
    for (let x = x0; x < x1; x++) {
      let dark = false;
      for (let dy = -tolerance; dy <= tolerance && !dark; dy++) {
        const i = ((y + dy) * canvas.width + x) * 4;
        dark = Math.max(rgba[i], rgba[i + 1], rgba[i + 2]) < 171;
      }
      if (!dark) continue;
      if (last !== undefined && x - last > tolerance + 3) {
        if (last - first >= minimum) runs.push([first, last + 1]);
        first = undefined;
      }
      first ??= x;
      last = x;
    }
    if (last !== undefined && last - first >= minimum) runs.push([first, last + 1]);
    if (runs.length !== 3) continue;
    const lengths = runs.map(([left, right]) => right - left);
    const [name, month, day] = lengths;
    if (name < Math.max(month, day) * 1.6 || Math.max(month, day) > Math.min(month, day) * 1.7) continue;
    const length = name + month + day;
    if (length > best) {
      blanks = runs;
      best = length;
    }
  }
  if (!blanks.length) return null;
  const inset = 14;
  target.width = x1 - x0 + inset * 2;
  target.height = y1 - y0 + inset * 2;
  const context = target.getContext('2d');
  context.fillStyle = '#fff';
  context.fillRect(0, 0, target.width, target.height);
  context.drawImage(canvas, x0, y0, x1 - x0, y1 - y0, inset, inset, x1 - x0, y1 - y0);
  for (const [left, right] of blanks) context.fillRect(left - x0 + inset - 1, 0, right - left + 2, target.height);
  return { blanks, inset };
}

export function formTextImage(source, rgba, tables, canvas) {
  canvas.width = source.width;
  canvas.height = source.height;
  const context = canvas.getContext('2d');
  const image = context.createImageData(canvas.width, canvas.height);
  // Suppress colored backgrounds, colored seals, and faint printed dividers in
  // the OCR copy. Dark text retains its grayscale edges for Latin and CJK OCR.
  for (let i = 0; i < rgba.length; i += 4) {
    const brightness = Math.max(rgba[i], rgba[i + 1], rgba[i + 2]);
    const shade = brightness < 155 ? Math.min(255, brightness * 1.45) : 255;
    image.data[i] = image.data[i + 1] = image.data[i + 2] = shade;
    image.data[i + 3] = 255;
  }
  context.putImageData(image, 0, 0);
  context.fillStyle = '#fff';
  for (const table of tables) {
    context.fillRect(table.x - 5, table.y - 5, table.right - table.x + 10, table.bottom - table.y + 10);
  }
}
