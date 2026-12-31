// Confetti and sparks. Everything follows from the seed and the time, so any frame can be drawn on its own
// and the exported video matches the preview.
import { clamp } from './state.js';

export const PALETTES = {
  party: { name: 'Renkli', colours: ['#ff4d6d', '#ffd23f', '#3bceac', '#4d9de0', '#b388eb', '#ff8c42'] },
  gold: { name: 'Altın', colours: ['#fff1b8', '#ffd23f', '#f4a51c', '#ff8c1a'] },
  single: { name: 'Tek renk' },
};

/** Repeatable random numbers for one particle. */
function randomFor(seed, burst, i) {
  let a = (seed * 0x9e3779b1) ^ (burst * 0x85ebca6b) ^ (i * 0xc2b2ae35);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Thrown at speed v, slowed by air (k) and pulled down by g. */
function flight(vx, vy, k, g, t) {
  const gone = (1 - Math.exp(-k * t)) / k;
  return [vx * gone, vy * gone + (g / k) * (t - gone)];
}

function paper(g, x, y, size, spin, flip, colour) {
  g.save();
  g.translate(x, y);
  g.rotate(spin);
  g.scale(1, Math.cos(flip));
  g.fillStyle = colour;
  g.fillRect(-size / 2, -size * 0.8, size, size * 1.6);
  g.restore();
}

function confetti(g, c, t, rnd, colour, alpha) {
  const life = 2.2 + rnd() * 1.6;
  if (t > life) return;
  const angle = -Math.PI / 2 + (rnd() - 0.5) * 2.4;
  const speed = (600 + rnd() * 1700) * c.power;
  const [x, y] = flight(Math.cos(angle) * speed, Math.sin(angle) * speed, 1.9, 900, t);
  const sway = Math.sin(t * (2 + rnd() * 3) + rnd() * 6) * 22 * Math.min(1, t);
  g.globalAlpha = alpha * clamp((life - t) / 0.5, 0, 1);
  paper(g, x + sway, y, c.size * (0.6 + rnd() * 0.8), rnd() * 6 + t * (rnd() - 0.5) * 8, rnd() * 6 + t * (4 + rnd() * 8), colour);
}

function spark(g, c, t, rnd, colour, alpha) {
  const life = 0.5 + rnd() * 0.9;
  if (t > life) return;
  const angle = rnd() * Math.PI * 2;
  const speed = (300 + rnd() * 1500) * c.power;
  const at = (time) => flight(Math.cos(angle) * speed, Math.sin(angle) * speed, 3, 500, Math.max(0, time));
  g.globalAlpha = alpha * (1 - (t / life) ** 2);
  const width = c.size * 0.35 * (0.5 + rnd());
  g.beginPath();
  g.moveTo(...at(t - 0.05));
  g.lineTo(...at(t));
  g.strokeStyle = colour;
  g.lineWidth = width;
  g.stroke();
  g.strokeStyle = '#fff';
  g.lineWidth = width * 0.4;
  g.stroke();
}

function rain(g, c, t, rnd, colour, alpha, W, H) {
  const margin = c.size * 2;
  const span = H + margin * 2;
  const fallen = (220 + rnd() * 260) * c.power * t - rnd() * span; // starts above the frame, so it sets in gradually
  if (fallen < 0) return;
  const x = (rnd() - 0.5) * (W + margin * 2) + Math.sin(t * (1 + rnd() * 2) + rnd() * 6) * 40;
  g.globalAlpha = alpha;
  paper(g, x, (fallen % span) - H / 2 - margin, c.size * (0.6 + rnd() * 0.8), rnd() * 6 + t * (rnd() - 0.5) * 5, rnd() * 6 + t * (3 + rnd() * 5), colour);
}

export const EFFECTS = {
  confetti: { name: 'Konfeti patlaması', draw: confetti, life: 3.8, preset: { y: 0.65 } },
  rain: { name: 'Konfeti yağmuru', draw: rain, preset: { count: 150 } },
  spark: { name: 'Kıvılcım', draw: spark, life: 1.4, preset: { count: 90, palette: 'gold' } },
};
export const BOX = 160; // the handle shown on the stage, in 1080 units
const MIN_REPEAT = 0.3;

/** Draw around the origin at `t` seconds. `unit` is pixels per 1080 unit; W and H are the frame in pixels. */
export function drawParticles(g, c, W, H, unit, t) {
  const { draw, life } = EFFECTS[c.effect];
  const colours = PALETTES[c.palette].colours ?? [c.color];
  const alpha = g.globalAlpha;
  g.save();
  g.scale(unit, unit);
  g.lineCap = 'round';
  const every = life && c.repeat ? Math.max(MIN_REPEAT, c.repeat) : Infinity;
  const latest = every === Infinity ? 0 : Math.floor(t / every);
  for (let burst = latest; burst >= 0; burst--) {
    const age = burst ? t - burst * every : t;
    if (age > life) break;
    for (let i = 0; i < c.count; i++) {
      const rnd = randomFor(c.seed, burst, i + 1);
      draw(g, c, age, rnd, colours[Math.floor(rnd() * colours.length)], alpha, W / unit, H / unit);
    }
  }
  g.restore();
}
