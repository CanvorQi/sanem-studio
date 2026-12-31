// Transitions between main clips, and in/out/loop animations for overlays.
import { clamp } from './state.js';

export const ease = (p) => (p < 0.5 ? 4 * p ** 3 : 1 - (-2 * p + 2) ** 3 / 2);
export const easeOut = (p) => 1 - (1 - p) ** 3;
export const backOut = (p) => 1 + 2.7 * (p - 1) ** 3 + 1.7 * (p - 1) ** 2;

const alpha = (ctx, a, fn) => {
  ctx.save();
  ctx.globalAlpha = clamp(a, 0, 1);
  fn();
  ctx.restore();
};
const centred = (ctx, W, H, img, scale, rot = 0) => {
  ctx.save();
  ctx.translate(W / 2, H / 2);
  ctx.rotate(rot);
  ctx.scale(scale, scale);
  ctx.drawImage(img, -W / 2, -H / 2);
  ctx.restore();
};
const clipped = (ctx, path, img) => {
  ctx.save();
  ctx.beginPath();
  path();
  ctx.clip();
  ctx.drawImage(img, 0, 0);
  ctx.restore();
};
const through = (colour) => (ctx, W, H, p, a, b) => {
  ctx.drawImage(p < 0.5 ? a : b, 0, 0);
  alpha(ctx, 1 - Math.abs(p * 2 - 1), () => {
    ctx.fillStyle = colour;
    ctx.fillRect(0, 0, W, H);
  });
};
const push = (dx, dy) => (ctx, W, H, p, a, b) => {
  const e = ease(p);
  ctx.drawImage(a, -dx * W * e, -dy * H * e);
  ctx.drawImage(b, dx * W * (1 - e), dy * H * (1 - e));
};

/** draw(ctx, W, H, progress 0..1, frameA, frameB) */
export const TRANSITIONS = {
  fade: { name: 'Erime', draw: (c, W, H, p, a, b) => { c.drawImage(a, 0, 0); alpha(c, p, () => c.drawImage(b, 0, 0)); } },
  black: { name: 'Karart', draw: through('#000') },
  flash: { name: 'Flaş', draw: through('#fff') },
  left: { name: 'Sola it', draw: push(1, 0) },
  right: { name: 'Sağa it', draw: push(-1, 0) },
  up: { name: 'Yukarı it', draw: push(0, 1) },
  wipe: {
    name: 'Silme',
    draw(c, W, H, p, a, b) {
      const x = (W + H * 0.4) * ease(p);
      c.drawImage(a, 0, 0);
      clipped(c, () => { c.moveTo(0, 0); c.lineTo(x, 0); c.lineTo(x - H * 0.4, H); c.lineTo(0, H); }, b);
    },
  },
  circle: {
    name: 'Daire',
    draw(c, W, H, p, a, b) {
      c.drawImage(a, 0, 0);
      clipped(c, () => c.arc(W / 2, H / 2, (Math.hypot(W, H) / 2) * ease(p), 0, 7), b);
    },
  },
  zoom: {
    name: 'Yakınlaş',
    draw(c, W, H, p, a, b) {
      const e = ease(p);
      centred(c, W, H, a, 1 + e * 1.5);
      alpha(c, e, () => centred(c, W, H, b, 0.6 + 0.4 * e));
    },
  },
  spin: {
    name: 'Dönüş',
    draw(c, W, H, p, a, b) {
      const e = ease(p);
      centred(c, W, H, a, 1 + e, e * Math.PI);
      alpha(c, e * 1.6 - 0.3, () => centred(c, W, H, b, 2 - e, (e - 1) * Math.PI));
    },
  },
  blinds: {
    name: 'Şerit',
    draw(c, W, H, p, a, b) {
      const n = 10;
      const w = W / n;
      c.drawImage(a, 0, 0);
      clipped(c, () => {
        for (let i = 0; i < n; i++) c.rect(i * w, 0, w * ease(clamp(p * 1.6 - (i / n) * 0.6, 0, 1)) + 0.5, H);
      }, b);
    },
  },
  glitch: {
    name: 'Glitch',
    draw(c, W, H, p, a, b) {
      const seed = Math.floor(p * 14);
      const rnd = (i) => { const s = Math.sin(seed * 91.7 + i * 37.3) * 43758.5; return s - Math.floor(s); };
      const force = 1 - Math.abs(p * 2 - 1);
      const n = 18;
      c.drawImage(p < 0.5 ? a : b, 0, 0);
      for (let i = 0; i < n; i++) {
        const y = Math.floor((i * H) / n);
        const h = Math.ceil(H / n) + 1;
        const src = rnd(i) < p ? b : a;
        c.drawImage(src, 0, y, W, h, (rnd(i + 50) - 0.5) * W * 0.25 * force, y, W, h);
      }
      c.save();
      c.globalCompositeOperation = 'screen';
      c.globalAlpha = force * 0.5;
      c.fillStyle = rnd(99) > 0.5 ? '#f04' : '#0cf';
      c.fillRect(0, rnd(7) * H, W, H * 0.12);
      c.restore();
    },
  },
};

const slide = (x, y) => (p, s) => { s.dx = x * (1 - easeOut(p)); s.dy = y * (1 - easeOut(p)); s.alpha = clamp(p * 2, 0, 1); };

/** Each sets the state for progress p, where 1 is fully arrived. Offsets are fractions of the frame. */
export const ANIMS = {
  none: { name: 'Yok', set() {} },
  fade: { name: 'Belir', set: (p, s) => { s.alpha = p; } },
  up: { name: 'Aşağıdan', set: slide(0, 0.25) },
  down: { name: 'Yukarıdan', set: slide(0, -0.25) },
  left: { name: 'Sağdan', set: slide(0.4, 0) },
  right: { name: 'Soldan', set: slide(-0.4, 0) },
  pop: { name: 'Zıpla', set: (p, s) => { s.scale = Math.max(0.001, backOut(p)); } },
  zoom: { name: 'Çarp', set: (p, s) => { s.scale = 1 + 2 * (1 - easeOut(p)); s.alpha = p; } },
  spin: { name: 'Dönerek', set: (p, s) => { s.rot = (easeOut(p) - 1) * Math.PI; s.scale = Math.max(0.001, easeOut(p)); } },
  type: { name: 'Daktilo (yazı)', only: 'text', set: (p, s) => { s.chars = p; } },
  draw: { name: 'Çizilerek (şekil)', only: 'shape', set: (p, s) => { s.draw = ease(p); } },
};

export const LOOPS = {
  none: { name: 'Yok', set() {} },
  pulse: { name: 'Nabız', set: (t, s) => { s.scale *= 1 + 0.06 * Math.sin(t * 6); } },
  float: { name: 'Süzül', set: (t, s) => { s.dy += 0.012 * Math.sin(t * 2.5); } },
  shake: { name: 'Titre', set: (t, s) => { s.dx += 0.004 * Math.sin(t * 61); s.dy += 0.004 * Math.cos(t * 47); } },
  swing: { name: 'Sallan', set: (t, s) => { s.rot += 0.08 * Math.sin(t * 4); } },
};

/** How a layer follows the music: `b` is the strength of the beat, `t` the project time. */
export const REACTS = {
  none: { name: 'Yok', set() {} },
  scale: { name: 'Büyü', set: (b, s) => { s.scale *= 1 + 0.35 * b; } },
  jump: { name: 'Zıpla', set: (b, s) => { s.dy -= 0.08 * b; } },
  shake: { name: 'Titre', set: (b, s, t) => { s.dx += 0.015 * b * Math.sin(t * 83); s.dy += 0.015 * b * Math.cos(t * 67); s.rot += 0.05 * b * Math.sin(t * 59); } },
  flash: { name: 'Parla', set: (b, s) => { s.alpha *= clamp(0.2 + 0.8 * b, 0, 1); } },
};

const LETTER_SPREAD = 0.6; // share of the animation spent on starting the letters one after another
const LETTER_TRAVEL = 0.4; // letters move less far than a whole title does
const LETTER_LAG = 0.12; // seconds between neighbours in a continuous animation

/** State of letter or word `i` of `n` when a text is animated piece by piece. */
export function pieceState(c, start, end, t, i, n) {
  const s = { alpha: 1, dx: 0, dy: 0, scale: 1, rot: 0, chars: 1 };
  const half = (end - start) / 2;
  const progress = (time, total) => {
    const spread = n > 1 ? LETTER_SPREAD : 0;
    return clamp((time / total - (n > 1 ? (i / (n - 1)) * spread : 0)) / (1 - spread), 0, 1);
  };
  const dIn = Math.min(c.animInDur, half);
  const dOut = Math.min(c.animOutDur, half);
  if (t < start + dIn) ANIMS[c.animIn].set(progress(t - start, dIn), s);
  else if (t > end - dOut) ANIMS[c.animOut].set(1 - progress(t - end + dOut, dOut), s);
  if (!s.chars) s.alpha = 0; // typewriter: a piece is there or not
  s.dx *= LETTER_TRAVEL;
  s.dy *= LETTER_TRAVEL;
  LOOPS[c.loop].set(t - start - i * LETTER_LAG, s);
  return s;
}

export function overlayState(c, start, end, t) {
  const s = { alpha: 1, dx: 0, dy: 0, scale: 1, rot: 0, chars: 1, draw: 1 };
  const half = (end - start) / 2;
  const dIn = Math.min(c.animInDur, half);
  const dOut = Math.min(c.animOutDur, half);
  if (t < start + dIn) ANIMS[c.animIn].set((t - start) / dIn, s);
  else if (t > end - dOut) ANIMS[c.animOut].set(clamp((end - t) / dOut, 0, 1), s);
  LOOPS[c.loop].set(t - start, s);
  return s;
}
