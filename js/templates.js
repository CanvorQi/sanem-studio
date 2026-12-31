// Ready-made animations. Positions are in units of a frame whose short side is 1080.
import { blankAnim, makeText, makeShape, makeParticles } from './state.js';

const ACCENT = '#f4b73f';
const DARK = '#15181b';
const RED = '#e62117';
const BLUE = '#4d9de0';
const GREEN = '#3bceac';
const IMPACT = { font: 'Impact', bold: false };
const PIXEL = { font: 'Press Start 2P', bold: false };
const HEAVY = { font: 'Arial Black', bold: false };

/**
 * Each returns { dur, layers: [[make, x, y, start, props]] }, bottom layer first; `at` is the moment shown in the list.
 * Keys list only what changes: { t, x, y, ... }, with x and y in the same units.
 */
export const TEMPLATES = [
  ['Abone ol', (W, H) => ({
    dur: 4,
    layers: [
      [makeShape, W / 2, H * 0.8, 0, { sw: 480, sh: 130, corner: 30, color: RED, shadow: true, animIn: 'pop', loop: 'pulse' }],
      [makeText, W / 2, H * 0.8, 0, { text: 'ABONE OL', ...HEAVY, size: 64, shadow: false, animIn: 'pop', loop: 'pulse' }],
      [makeText, W / 2, H * 0.8 + 115, 0.6, { text: 'Yeni videoları kaçırma', size: 40, animIn: 'up' }],
    ],
  })],
  ['Alt bant', (W, H) => ({
    dur: 5,
    layers: [
      [makeShape, 410, H * 0.8, 0, { sw: 640, sh: 150, color: DARK, opacity: 0.9, animIn: 'right', animOut: 'right' }],
      [makeShape, 83, H * 0.8, 0, { sw: 14, sh: 150, color: ACCENT, animIn: 'up' }],
      [makeText, 410, H * 0.8 - 26, 0.3, { text: 'OYUNCU ADI', size: 58, shadow: false, animIn: 'right' }],
      [makeText, 410, H * 0.8 + 38, 0.5, { text: 'Kanal adı', size: 36, color: ACCENT, bold: false, shadow: false, animIn: 'fade' }],
    ],
  })],
  ['Geri sayım', (W, H) => ({
    dur: 4,
    layers: [
      ...[0, 1, 2].map((s) => [makeShape, W / 2, H / 2, s, {
        out: 1, shape: 'ellipse', sw: 520, sh: 520, filled: false, stroke: 22, strokeColor: ACCENT, animInDur: 0.5, animOutDur: 0.15, lane: 0,
      }]),
      [makeText, W / 2, H / 2, 0, {
        out: 3, text: '{n}', ...HEAVY, size: 300, counter: true, countFrom: 3, countTo: 1, countDur: 3,
        animIn: 'pop', animOut: 'none', lane: 1,
      }],
      [makeText, W / 2, H / 2, 3, { out: 1, text: 'BAŞLA!', ...IMPACT, size: 260, color: ACCENT, stroke: 8, animIn: 'zoom', lane: 1 }],
    ],
  })],
  ['İntro', (W, H) => ({
    dur: 4,
    clear: false,
    layers: [
      [makeShape, W / 2, H / 2 + 20, 0, { shape: 'line', sw: 760, sh: 10, color: ACCENT, animInDur: 0.8 }],
      [makeText, W / 2, H / 2 - 90, 0.3, { text: 'KANAL ADIN', ...IMPACT, size: 170, animIn: 'up', animInDur: 0.6 }],
      [makeText, W / 2, H / 2 + 90, 0.9, { text: 'Oyun videoları', size: 60, color: ACCENT, bold: false, animIn: 'type', animInDur: 0.9 }],
    ],
  })],
  ['Kutlama', (W, H) => ({
    dur: 4,
    layers: [
      [makeParticles, W * 0.1, H * 0.85, 0.4, { count: 110, rot: 25, power: 1.2 }],
      [makeParticles, W * 0.9, H * 0.85, 0.4, { count: 110, rot: -25, power: 1.2, seed: 2 }],
      [makeText, W / 2, H * 0.45, 0, {
        text: 'KAZANDIN!', ...IMPACT, size: 200, color: '#ffd23f', stroke: 10,
        split: 'letter', animIn: 'pop', animInDur: 1.1, animOutDur: 0.6, loop: 'float',
      }],
    ],
  })],
  ['Skor sayacı', (W) => ({
    dur: 3.5,
    layers: [
      [makeShape, W - 290, 140, 0, { sw: 460, sh: 140, corner: 20, color: DARK, stroke: 6, strokeColor: ACCENT, animIn: 'pop' }],
      [makeShape, W - 440, 140, 0.2, { shape: 'star', sw: 80, sh: 80, color: ACCENT, animIn: 'spin' }],
      [makeText, W - 260, 140, 0.2, { text: '{n} KILL', ...HEAVY, size: 62, shadow: false, counter: true, countTo: 25, countDur: 1.5 }],
    ],
  })],
  ['Müzik çubukları', (W, H) => ({
    dur: 8,
    layers: [
      [makeShape, W / 2, H * 0.82, 0, { shape: 'bars', sw: 860, sh: 240, color: GREEN, animInDur: 0.8 }],
      [makeText, W / 2, H * 0.82 - 190, 0.4, { text: 'ŞARKI ADI', ...HEAVY, size: 64, split: 'letter', animIn: 'up', animInDur: 1, react: 'jump', reactPower: 0.6 }],
    ],
  })],
  ['Ritim yazısı', (W, H) => ({
    dur: 6,
    clear: false,
    at: 2.05,
    layers: [
      [makeShape, W / 2, H / 2, 0, { shape: 'ellipse', sw: 860, sh: 860, filled: false, stroke: 18, strokeColor: '#b388eb', animInDur: 1, react: 'scale', reactPower: 0.5 }],
      [makeShape, W / 2, H / 2, 0.3, { shape: 'ellipse', sw: 700, sh: 700, color: '#ff4d6d', opacity: 0.5, animIn: 'fade', react: 'flash' }],
      [makeText, W / 2, H / 2, 0.2, { text: 'RİTİM', ...IMPACT, size: 280, stroke: 8, split: 'letter', animIn: 'zoom', animInDur: 1, react: 'scale' }],
    ],
  })],
  ['Boss uyarısı', (W, H) => ({
    dur: 4,
    layers: [
      [makeShape, W / 2, H / 2 - 130, 0, { sw: W * 1.1, sh: 22, color: RED, animIn: 'left', animOut: 'left', react: 'flash' }],
      [makeShape, W / 2, H / 2 + 130, 0, { sw: W * 1.1, sh: 22, color: RED, animIn: 'right', animOut: 'right', react: 'flash' }],
      [makeShape, W / 2, H / 2, 0, { sw: W * 1.1, sh: 230, color: '#1a0505', opacity: 0.75, animIn: 'fade' }],
      [makeText, W / 2, H / 2, 0.3, { text: 'BOSS GELİYOR!', ...IMPACT, size: 150, color: '#ff5a4d', stroke: 8, animIn: 'zoom', loop: 'shake', react: 'shake' }],
    ],
  })],
  ['Şampiyon', (W, H) => ({
    dur: 5,
    layers: [
      [makeParticles, W / 2, H / 2, 0, { effect: 'rain', count: 170, palette: 'gold' }],
      [makeShape, W / 2, H * 0.3, 0.2, { shape: 'star', sw: 260, sh: 260, color: '#ffd23f', stroke: 8, animIn: 'spin', animInDur: 0.8, loop: 'swing' }],
      [makeText, W / 2, H * 0.58, 0.5, { text: 'GÜNÜN\nŞAMPİYONU', ...IMPACT, size: 170, stroke: 10, split: 'word', animIn: 'down', animInDur: 1.2 }],
    ],
  })],
  ['Kritik vuruş', (W, H) => ({
    dur: 2.5,
    at: 0.65,
    layers: [
      [makeParticles, W / 2, H / 2, 0.35, { effect: 'spark', count: 160, size: 26, power: 1.4, palette: 'gold' }],
      [makeText, W / 2, H / 2, 0, {
        text: 'KRİTİK!', ...IMPACT, size: 230, color: '#ffd23f', stroke: 12, animIn: 'none', animOut: 'zoom',
        keys: [{ t: 0, scale: 3, opacity: 0, rot: 12, ease: 'in' }, { t: 0.35, scale: 0.8, opacity: 1, rot: -8, ease: 'back' }, { t: 0.7, scale: 1 }],
      }],
    ],
  })],
  ['Seviye atladı', (W, H) => ({
    dur: 4,
    layers: [
      [makeParticles, W / 2, H * 0.42, 0.9, { effect: 'spark', count: 80, repeat: 1, palette: 'single', color: '#7fd4ff' }],
      [makeShape, W / 2, H * 0.42, 0, {
        shape: 'star', sw: 420, sh: 420, color: BLUE, stroke: 12, animIn: 'pop',
        // Stands still, then turns at once: one step per level.
        keys: [{ t: 0.4, ease: 'hold' }, { t: 0.9, rot: 36, color: '#b388eb', ease: 'hold' }, { t: 1.4, rot: 72, color: ACCENT }],
      }],
      [makeText, W / 2, H * 0.42 + 12, 0.2, { text: '{n}', ...HEAVY, size: 120, stroke: 8, counter: true, countFrom: 8, countTo: 10, countDur: 1.8 }],
      [makeText, W / 2, H * 0.42 + 300, 0.6, { text: 'SEVİYE ATLADIN', ...HEAVY, size: 84, split: 'letter', animIn: 'spin', animInDur: 1.2 }],
    ],
  })],
  ['Zıplayan top', (W, H) => ({
    dur: 4,
    at: 0.95,
    layers: [
      [makeShape, W / 2, H * 0.78, 0, { shape: 'line', sw: 900, sh: 10, animInDur: 0.6 }],
      [makeShape, W / 2, H * 0.78 - 70, 0, {
        shape: 'ellipse', sw: 130, sh: 130, animIn: 'none', animOut: 'pop',
        // Falls faster and faster, rises slower and slower.
        keys: [
          { t: 0, x: W / 2 - 390, y: H * 0.1, color: '#ff4d6d', ease: 'in' }, { t: 0.6, x: W / 2 - 230, y: H * 0.78 - 70, ease: 'out' },
          { t: 1.05, x: W / 2 - 70, y: H * 0.38, color: ACCENT, ease: 'in' }, { t: 1.5, x: W / 2 + 80, y: H * 0.78 - 70, ease: 'out' },
          { t: 1.8, x: W / 2 + 180, y: H * 0.6, color: GREEN, ease: 'in' }, { t: 2.1, x: W / 2 + 270, y: H * 0.78 - 70, ease: 'linear' },
          { t: 2.7, x: W / 2 + 380 },
        ],
      }],
    ],
  })],
  ['Buraya bak', (W, H) => ({
    dur: 4,
    layers: [
      [makeShape, W / 2 + 260, H / 2, 0, { shape: 'ellipse', sw: 300, sh: 300, filled: false, stroke: 16, strokeColor: RED, animInDur: 0.7, loop: 'pulse' }],
      [makeShape, W / 2 - 200, H / 2, 0.4, {
        shape: 'arrow', sw: 420, sh: 150, color: RED, stroke: 8, animInDur: 0.4,
        keys: [0, 1, 2, 3].flatMap((i) => [{ t: 0.5 + i * 0.7, x: W / 2 - 200 }, { t: 0.85 + i * 0.7, x: W / 2 - 160 }]),
      }],
      [makeText, W / 2 - 200, H / 2 - 150, 0.6, { text: 'BURAYA BAK', ...IMPACT, size: 96, stroke: 10, animIn: 'pop', loop: 'swing' }],
    ],
  })],
  ['Bölüm geçişi', (W, H) => ({
    dur: 2.6,
    at: 1.2,
    layers: [
      ...[RED, ACCENT, DARK].map((color, i) => [makeShape, W / 2, H / 2, 0, {
        sw: W * 1.05, sh: H * 1.05, color, animIn: 'none', animOut: 'none',
        // The last panel to arrive is the first to leave, so all three edges are seen both times.
        keys: [{ t: i * 0.12, x: -W * 0.6, ease: 'out' }, { t: 0.6 + i * 0.12, x: W / 2 }, { t: 1.9 - i * 0.12, x: W / 2, ease: 'in' }, { t: 2.5 - i * 0.12, x: W * 1.6 }],
      }]),
      [makeText, W / 2, H / 2, 0.7, { out: 1, text: '2. BÖLÜM', ...IMPACT, size: 220, shadow: false, split: 'letter', animIn: 'up', animInDur: 0.6, animOut: 'fade', animOutDur: 0.3 }],
    ],
  })],
  ['Görev kutusu', (W) => ({
    dur: 6,
    layers: [
      [makeText, W / 2, 130, 0, { text: 'YENİ GÖREV', ...HEAVY, size: 46, color: DARK, shadow: false, box: true, boxColor: ACCENT, animIn: 'down', animOut: 'down' }],
      [makeText, W / 2, 230, 0.4, { text: 'Kaleyi ele geçir ve bayrağı dik', size: 48, bold: false, shadow: false, box: true, split: 'word', animIn: 'fade', animInDur: 1.6 }],
    ],
  })],
  ['Yükleniyor', (W, H) => ({
    dur: 4,
    layers: [
      [makeShape, W / 2, H / 2, 0, { sw: 780, sh: 60, corner: 50, filled: false, stroke: 6, animIn: 'fade' }],
      [makeShape, W / 2, H / 2, 0.3, { shape: 'line', sw: 750, sh: 32, color: GREEN, animInDur: 1.8 }],
      [makeText, W / 2, H / 2 + 90, 0.3, { text: '%{n}', ...HEAVY, size: 54, counter: true, countTo: 100, countDur: 1.8 }],
      [makeText, W / 2, H / 2 - 90, 0, { text: 'YÜKLENİYOR...', ...HEAVY, size: 54, split: 'letter', animIn: 'fade', animInDur: 0.8, loop: 'float' }],
    ],
  })],
  ['Game over', (W, H) => ({
    dur: 4.5,
    clear: false,
    layers: [
      [makeText, W / 2, H * 0.42, 0, { text: 'GAME OVER', ...PIXEL, size: 104, color: '#ff4d6d', split: 'letter', animIn: 'down', animInDur: 1.4 }],
      [makeText, W / 2, H * 0.58, 1.6, { text: 'SKOR {n}', ...PIXEL, size: 48, counter: true, countTo: 9850, countDur: 1.2 }],
      [makeText, W / 2, H * 0.72, 2.2, { text: 'DEVAM ETMEK İÇİN BİR TUŞA BAS', font: 'VT323', bold: false, size: 58, color: GREEN, animIn: 'none', react: 'flash', reactTo: 'tempo', bpm: 90 }],
    ],
  })],
  ['Piksel başlangıç', (W, H) => ({
    dur: 4,
    layers: [
      [makeShape, W / 2, H / 2, 0, { sw: 860, sh: 300, color: '#1b1f3b', stroke: 14, strokeColor: '#ffffff', animIn: 'pop' }],
      [makeText, W / 2, H / 2 - 50, 0.4, { text: '1. OYUNCU', ...PIXEL, size: 66, color: '#ffd23f', shadow: false, animIn: 'type', animInDur: 0.8 }],
      [makeText, W / 2, H / 2 + 60, 1.2, { text: '> HAZIR MISIN? <', font: 'Pixelify Sans', bold: false, size: 74, shadow: false, animIn: 'fade', loop: 'pulse' }],
    ],
  })],
  ['Sosyal medya', (W, H) => ({
    dur: 5,
    layers: [['YouTube  /kanalin', RED], ['Instagram  @kanalin', '#c13584'], ['Discord  /sunucun', '#5865f2']].flatMap(([text, color], i) => [
      [makeShape, W - 340, H * 0.5 + (i - 1) * 130, i * 0.25, { sw: 560, sh: 100, corner: 50, color, animIn: 'left', animOut: 'left' }],
      [makeText, W - 340, H * 0.5 + (i - 1) * 130, i * 0.25 + 0.1, { text, size: 46, shadow: false, animIn: 'left', animOut: 'left' }],
    ]),
  })],
  ['Son ekran', (W, H) => ({
    dur: 10,
    clear: false,
    layers: [
      [makeText, W / 2, H * 0.14, 0, { text: 'İZLEDİĞİN İÇİN TEŞEKKÜRLER', ...IMPACT, size: 84, split: 'word', animIn: 'down', animInDur: 1.2 }],
      ...[-1, 1].map((side) => [makeShape, W / 2 + side * Math.min(400, W * 0.245), H * 0.44, 0.5, {
        sw: Math.min(720, W * 0.45), sh: Math.min(720, W * 0.45) * 0.5625, corner: 6, filled: false, stroke: 8, strokeColor: ACCENT, animInDur: 1,
      }]),
      [makeShape, W / 2, H * 0.8, 1, { shape: 'ellipse', sw: 240, sh: 240, color: RED, animIn: 'pop', react: 'scale', reactPower: 0.4 }],
      [makeText, W / 2, H * 0.8, 1.1, { text: 'ABONE\nOL', ...HEAVY, size: 50, shadow: false, animIn: 'pop', react: 'scale', reactPower: 0.4 }],
    ],
  })],
];

/** Complete each key with the pose it inherits from the one before. */
function fullKeys(clip, keys, W, H) {
  const { x, y, scale, rot, opacity, color } = clip;
  let pose = { x, y, scale, rot, opacity, ...(color && { color }) };
  return keys.map(({ t, ease = 'smooth', ...set }) => {
    if ('x' in set) set.x /= W;
    if ('y' in set) set.y /= H;
    pose = { ...pose, ...set };
    return { t, ease, ...pose };
  });
}

/** Returns { anim, at }. */
export function fromTemplate(name, [W, H]) {
  const { layers, at, ...rest } = TEMPLATES.find(([n]) => n === name)[1](W, H);
  const anim = { ...blankAnim(name), ...rest };
  anim.layers = layers.map(([make, x, y, start, { keys, ...props }], lane) => {
    const clip = make(start, { out: anim.dur - start, lane, x: x / W, y: y / H, ...props });
    if (keys) clip.keys = fullKeys(clip, keys, W, H);
    return clip;
  });
  return { anim, at: at ?? anim.dur * 0.6 };
}
