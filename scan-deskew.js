const radians = Math.PI / 180;

function estimateAngle(pixels, width, height) {
  const step = Math.max(2, Math.round(Math.max(width, height) / 1000));
  const center = width / (2 * step);
  const xs = [], ys = [];
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      const i = (y * width + x) * 4;
      if (Math.max(pixels[i], pixels[i + 1], pixels[i + 2]) < 175) {
        xs.push(x / step - center);
        ys.push(y / step);
      }
    }
  }
  if (xs.length < 300) return 0;
  const padding = Math.ceil(center * .07) + 3;
  const rows = new Uint32Array(Math.ceil(height / step) + padding * 2);
  function score(angle) {
    const slope = Math.tan(angle * radians);
    rows.fill(0);
    for (let i = 0; i < xs.length; i++) rows[Math.round(ys[i] - slope * xs[i]) + padding]++;
    let total = 0;
    for (let i = 1; i < rows.length; i++) total += (rows[i] + rows[i - 1]) ** 2;
    return total;
  }
  // Correcting a slight slope concentrates text baselines and ruling in fewer rows.
  const straight = score(0);
  let best = straight, angle = 0;
  for (let n = -20; n <= 20; n++) {
    const candidate = n * .15;
    const energy = score(candidate);
    if (energy > best) { best = energy; angle = candidate; }
  }
  if (best < straight * 1.035 || Math.abs(angle) < .2) return 0;
  const coarse = angle;
  for (let n = -4; n <= 4; n++) {
    const candidate = coarse + n * .03;
    const energy = score(candidate);
    if (energy > best) { best = energy; angle = candidate; }
  }
  return angle;
}

export function deskewScan(source) {
  const { width, height } = source;
  let angle;
  try {
    angle = estimateAngle(source.getContext('2d').getImageData(0, 0, width, height).data, width, height);
  } catch {
    return { canvas: source };
  }
  if (!angle) return { canvas: source };
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  const rotation = -angle * radians;
  const cos = Math.cos(rotation), sin = Math.sin(rotation);
  const fit = Math.min(width / (width * cos + height * Math.abs(sin)),
    height / (height * cos + width * Math.abs(sin)));
  context.fillStyle = '#fff';
  context.fillRect(0, 0, width, height);
  context.imageSmoothingQuality = 'high';
  context.translate(width / 2, height / 2);
  context.rotate(rotation);
  context.scale(fit, fit);
  context.drawImage(source, -width / 2, -height / 2);
  const point = (x, y) => {
    const dx = x - width / 2, dy = y - height / 2;
    return [(dx * cos - dy * sin) * fit + width / 2, (dx * sin + dy * cos) * fit + height / 2];
  };
  return { canvas, point, fit };
}
