// Edits of image layers that need their own canvas: background removal, outline, and a shadow around the result.
import { media } from './state.js';

const MIN_SIDE = 700; // small pictures are enlarged first, or their outline would be coarse
const MAX_SIDE = 1400;
const SOFT = 0.06; // colours just outside the tolerance fade out instead of leaving a hard edge
const CACHE = 24;
const cache = new Map(); // settings -> { canvas, pad }

export const isStyled = (c) => c.type === 'image' && (c.cutout || c.stroke > 0 || c.shadow);

const newCanvas = (w, h, options) => {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w));
  canvas.height = Math.max(1, Math.round(h));
  return [canvas, canvas.getContext('2d', options)];
};

/** Make the background colour transparent: where it touches the edges, or everywhere. */
function removeBackground(g, w, h, { cutColor, cutRange, cutAll }) {
  const image = g.getImageData(0, 0, w, h);
  const { data } = image;
  const [r, gr, b] = [1, 3, 5].map((i) => parseInt(cutColor.slice(i, i + 2), 16));
  const distance = (i) => Math.hypot(data[i * 4] - r, data[i * 4 + 1] - gr, data[i * 4 + 2] - b) / 441.7;
  const seen = new Uint8Array(w * h);
  const todo = [];
  const visit = (i) => {
    if (seen[i]) return;
    seen[i] = 1;
    const d = data[i * 4 + 3] ? distance(i) : 0;
    if (d >= cutRange + SOFT) return;
    if (d <= cutRange) { data[i * 4 + 3] = 0; todo.push(i); } else data[i * 4 + 3] *= (d - cutRange) / SOFT;
  };
  if (cutAll) for (let i = 0; i < w * h; i++) visit(i);
  else {
    for (let x = 0; x < w; x++) { visit(x); visit((h - 1) * w + x); }
    for (let y = 0; y < h; y++) { visit(y * w); visit(y * w + w - 1); }
    while (todo.length) {
      const i = todo.pop();
      const x = i % w;
      if (x) visit(i - 1);
      if (x < w - 1) visit(i + 1);
      if (i >= w) visit(i - w);
      if (i < w * (h - 1)) visit(i + w);
    }
  }
  g.putImageData(image, 0, 0);
}

/** `crop` is { src, sx, sy, sw, sh }; `filterFor(side)` gives the colour filter for a picture whose short side is that long. */
export function styledPicture(c, crop, filterFor) {
  const key = JSON.stringify([
    c.mediaId, crop.sx, crop.sy, crop.sw, crop.sh, c.cutout && [c.cutColor, c.cutRange, c.cutAll], c.stroke, c.strokeColor, c.radius, c.pixel, filterFor(1000),
  ]);
  const hit = cache.get(key);
  if (hit) {
    cache.delete(key); // keep recently used entries at the end
    cache.set(key, hit);
    return hit;
  }
  const { src, sx, sy, sw, sh } = crop;
  const side = Math.max(sw, sh);
  const shrink = Math.min(1, MAX_SIDE / side);
  const [cut, cg] = newCanvas(sw * shrink, sh * shrink, { willReadFrequently: true });
  cg.drawImage(src, sx, sy, sw, sh, 0, 0, cut.width, cut.height);
  if (c.cutout) removeBackground(cg, cut.width, cut.height, c);

  const grow = Math.max(1, MIN_SIDE / side);
  const w = Math.round(cut.width * grow);
  const h = Math.round(cut.height * grow);
  const line = (Math.min(w, h) * c.stroke) / 100;
  const pad = Math.ceil(line);
  const [body, bg] = newCanvas(w, h);
  if (c.radius) {
    bg.beginPath();
    bg.roundRect(0, 0, w, h, (Math.min(w, h) * c.radius) / 100);
    bg.clip();
  }
  bg.imageSmoothingEnabled = !c.pixel;
  bg.filter = filterFor(Math.min(w, h));
  bg.drawImage(cut, 0, 0, w, h);

  const [canvas, g] = newCanvas(w + pad * 2, h + pad * 2);
  if (line) {
    const [flat, fg] = newCanvas(w, h);
    fg.drawImage(body, 0, 0);
    fg.globalCompositeOperation = 'source-in';
    fg.fillStyle = c.strokeColor;
    fg.fillRect(0, 0, w, h);
    // Rings close enough together that thin parts leave no gap inside a thick outline.
    for (let r = line; r > 0; r -= 6) {
      const steps = Math.max(12, Math.ceil(r * 1.5));
      for (let i = 0; i < steps; i++) {
        const a = (i / steps) * Math.PI * 2;
        g.drawImage(flat, pad + Math.cos(a) * r, pad + Math.sin(a) * r);
      }
    }
  }
  g.drawImage(body, pad, pad);
  const result = { canvas, pad };
  cache.set(key, result);
  if (cache.size > CACHE) cache.delete(cache.keys().next().value);
  return result;
}

/** Colour of the top left corner, the likeliest background; null where the picture is already transparent. */
export function cornerColour(c) {
  const [, g] = newCanvas(1, 1);
  g.drawImage(media.get(c.mediaId).img, 0, 0, 1, 1, 0, 0, 1, 1);
  const [r, gr, b, a] = g.getImageData(0, 0, 1, 1).data;
  return a < 128 ? null : `#${[r, gr, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}
