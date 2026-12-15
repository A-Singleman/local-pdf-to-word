export function headingRegions(canvas) {
  const { width } = canvas;
  const height = Math.floor(canvas.height * .2);
  if (height < 20) return [];
  const pixels = canvas.getContext('2d').getImageData(0, 0, width, height).data;
  const bands = [];
  for (let y = 0; y < height; y++) {
    let ink = 0;
    for (let x = 0, i = y * width * 4; x < width; x++, i += 4) {
      if (Math.max(pixels[i], pixels[i + 1], pixels[i + 2]) < 150) ink++;
    }
    if (ink < 2 || ink > width * .7) continue;
    const previous = bands.at(-1);
    if (previous && y - previous.bottom <= 4) previous.bottom = y;
    else bands.push({ top: y, bottom: y });
  }
  const regions = [];
  let previous, titleHeight;
  for (const band of bands) {
    const height = band.bottom - band.top + 1;
    if (height < 9 || height > canvas.height * .055) continue;
    if (previous && band.top - previous.bottom > Math.max(24, titleHeight * .95)) break;
    previous = band;
    titleHeight ??= height;
    const segments = [];
    for (let x = 0; x < width; x++) {
      let visible = false;
      for (let y = band.top; y <= band.bottom && !visible; y++) {
        const i = (y * width + x) * 4;
        visible = Math.max(pixels[i], pixels[i + 1], pixels[i + 2]) < 150;
      }
      if (!visible) continue;
      const last = segments.at(-1);
      if (last && x - last.right <= Math.max(26, height * 1.8)) last.right = x;
      else segments.push({ left: x, right: x });
    }
    for (const { left, right } of segments) {
      if (right - left < height * .55) continue;
      let top = band.bottom, bottom = band.top;
      for (let y = band.top; y <= band.bottom; y++) {
        for (let x = left; x <= right; x++) {
          const i = (y * width + x) * 4;
          if (Math.max(pixels[i], pixels[i + 1], pixels[i + 2]) < 150) {
            top = Math.min(top, y);
            bottom = Math.max(bottom, y);
            break;
          }
        }
      }
      regions.push({ x0: left, y0: top, x1: right + 1, y1: bottom + 1, row: band.top });
    }
  }
  return regions.slice(0, 8);
}

function covered(box, regions, weak) {
  const { x0, y0, x1, y1 } = box;
  return regions.some(({ bbox: area }) => {
    const width = Math.max(0, Math.min(x1, area.x1) - Math.max(x0, area.x0));
    const height = Math.max(0, Math.min(y1, area.y1) - Math.max(y0, area.y0));
    const regionHeight = area.y1 - area.y0;
    return width * height > (x1 - x0) * (y1 - y0) * .52 ||
      (weak && width > (x1 - x0) * .85 && height >= regionHeight * .85 &&
        Math.abs(y0 - area.y0) <= regionHeight * .2);
  });
}

export function replaceOcrLines(data, replacements, area = replacements) {
  for (const block of data.blocks ?? []) {
    for (const paragraph of block.paragraphs ?? []) {
      paragraph.lines = paragraph.lines.flatMap(line => {
        const words = line.words ?? [];
        const weak = line.confidence < 55;
        if (!words.length) return covered(line.bbox, area, weak) ? [] : [line];
        const kept = words.filter(word => !covered(word.bbox, area, weak));
        if (kept.length === words.length) return [line];
        if (!kept.length) return [];
        const bbox = { x0: Math.min(...kept.map(w => w.bbox.x0)), y0: Math.min(...kept.map(w => w.bbox.y0)),
          x1: Math.max(...kept.map(w => w.bbox.x1)), y1: Math.max(...kept.map(w => w.bbox.y1)) };
        return [{ ...line, words: kept, bbox, text: kept.map(word => word.text).join(' ') }];
      });
    }
  }
  data.blocks ??= [];
  const hadText = data.blocks.some(block => block.paragraphs?.some(paragraph => paragraph.lines.length));
  data.blocks.push({ paragraphs: replacements.map(line => ({ lines: [line] })) });
  data.text = data.blocks.flatMap(block => block.paragraphs ?? []).flatMap(paragraph => paragraph.lines)
    .map(line => line.text).join('\n');
  if (!hadText) data.confidence = Math.min(...replacements.map(line => line.confidence));
}
