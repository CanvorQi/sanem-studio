// Vector shapes for overlays. Each builds a path centred on the origin and returns the length of its outline.
import { clamp } from './state.js';

const polygon = (path, points) => {
  points.forEach(([x, y], i) => (i ? path.lineTo(x, y) : path.moveTo(x, y)));
  path.closePath();
  return points.reduce((sum, [x, y], i) => {
    const [px, py] = points.at(i - 1);
    return sum + Math.hypot(x - px, y - py);
  }, 0);
};
const rounded = (path, w, h, r) => {
  path.roundRect(-w / 2, -h / 2, w, h, r);
  return 2 * (w + h) - (8 - 2 * Math.PI) * r;
};

/** `sweep` shapes appear from left to right; the others have their outline traced. */
export const SHAPES = {
  rect: { name: 'Dikdörtgen', path: (p, w, h, c) => rounded(p, w, h, (Math.min(w, h) * c.corner) / 100) },
  ellipse: {
    name: 'Daire',
    size: [300, 300],
    path(p, w, h) {
      const a = w / 2;
      const b = h / 2;
      p.ellipse(0, 0, a, b, 0, -Math.PI / 2, Math.PI * 1.5);
      return Math.PI * (3 * (a + b) - Math.sqrt((3 * a + b) * (a + 3 * b)));
    },
  },
  line: { name: 'Çizgi', size: [600, 12], sweep: true, thin: true, path: (p, w, h) => rounded(p, w, h, Math.min(w, h) / 2) },
  arrow: {
    name: 'Ok',
    size: [500, 160],
    sweep: true,
    thin: true,
    path(p, w, h) {
      const neck = w / 2 - Math.min(w * 0.6, h * 0.9);
      const t = h * 0.18;
      return polygon(p, [[-w / 2, -t], [neck, -t], [neck, -h / 2], [w / 2, 0], [neck, h / 2], [neck, t], [-w / 2, t]]);
    },
  },
  star: {
    name: 'Yıldız',
    size: [300, 300],
    path: (p, w, h) => polygon(p, Array.from({ length: 10 }, (_, i) => {
      const r = i % 2 ? 0.45 : 1;
      const a = (i * Math.PI) / 5;
      return [(Math.sin(a) * r * w) / 2, (-Math.cos(a) * r * h) / 2];
    })),
  },
  bars: {
    name: 'Ses çubukları',
    size: [800, 240],
    sweep: true,
    path(p, w, h, c, levels = [0.3, 0.6, 0.4, 0.9, 0.7, 1, 0.5, 0.8, 0.35, 0.55, 0.25]) {
      const pitch = w / levels.length;
      levels.forEach((v, i) => p.roundRect(-w / 2 + (i + 0.15) * pitch, h / 2 - h * v, pitch * 0.7, h * v, Math.min(pitch * 0.2, (h * v) / 2)));
      return 0; // never traced
    },
  },
};

const FILL_FROM = 0.65; // the outline is traced first, then the inside fades in

/** `draw` is how much of the shape has been drawn, 0..1; `levels` are the heights for music bars. */
export function drawShape(g, c, w, h, unit, draw, levels) {
  const { path: build, sweep } = SHAPES[c.shape];
  const path = new Path2D();
  const length = build(path, w, h, c, levels);
  const line = c.stroke * unit;
  const shade = (on) => {
    g.shadowColor = on ? 'rgba(0,0,0,.55)' : 'transparent';
    g.shadowBlur = 24 * unit;
    g.shadowOffsetY = 8 * unit;
  };
  const base = g.globalAlpha;
  g.lineJoin = 'round';
  if (sweep && draw < 1) {
    const pad = line + 1;
    g.beginPath();
    g.rect(-w / 2 - pad, -h / 2 - pad, (w + pad * 2) * draw, h + pad * 2);
    g.clip();
  }
  const fill = sweep ? 1 : clamp((draw - FILL_FROM) / (1 - FILL_FROM), 0, 1);
  if (c.filled && fill) {
    g.globalAlpha = base * fill;
    shade(c.shadow);
    g.fillStyle = c.color;
    g.fill(path);
  }
  shade(c.shadow && !c.filled);
  const tracing = !sweep && draw < 1;
  // A shape without an outline still needs a line to be traced with; it fades as the inside appears.
  const helper = tracing && !line;
  if (line || helper) {
    g.globalAlpha = helper ? base * (1 - fill) : base;
    g.strokeStyle = helper ? c.color : c.strokeColor;
    g.lineWidth = line || 6 * unit;
    if (tracing) g.setLineDash([length * Math.min(1, draw / FILL_FROM), length * 2]);
    if (draw > 0) g.stroke(path);
  }
}
