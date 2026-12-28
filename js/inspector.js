// Property panel for whatever is selected.
import { S, media, on, findClip, touch, commit, settleLane, detachAudio, clipLen, isStill } from './state.js';
import { TRANSITIONS, ANIMS, LOOPS } from './effects.js';

const root = document.getElementById('inspector');
const closed = new Set(['Kadraj kırpma', 'Renk']);

const h = (tag, props = {}, ...kids) => {
  const n = Object.assign(document.createElement(tag), props);
  n.append(...kids);
  return n;
};
const fmt = {
  pct: (v) => `%${Math.round(v * 100)}`,
  sec: (v) => `${(+v).toFixed(2)} sn`,
  x: (v) => `${(+v).toFixed(2)}x`,
  db: (v) => `${v > 0 ? '+' : ''}${v} dB`,
  deg: (v) => `${Math.round(v)}°`,
  num: (v) => `${Math.round(v)}`,
};

const range = (label, key, min, max, step, f = fmt.num) => ({ label, key, type: 'range', min, max, step, f });
const pick = (label, key, options) => ({ label, key, type: 'select', options });
const flag = (label, key) => ({ label, key, type: 'checkbox' });
const colour = (label, key) => ({ label, key, type: 'color' });
const names = (table) => Object.entries(table).map(([k, v]) => [k, v.name]);

const FONTS = ['Segoe UI', 'Impact', 'Arial Black', 'Trebuchet MS', 'Georgia', 'Courier New', 'Comic Sans MS', 'Bahnschrift']
  .map((f) => [f, f]);

const SOUND = [
  range('Ses düzeyi', 'volume', 0, 2, 0.01, fmt.pct), flag('Sessiz', 'muted'),
  range('Yavaş giriş', 'fadeIn', 0, 5, 0.1, fmt.sec), range('Yavaş çıkış', 'fadeOut', 0, 5, 0.1, fmt.sec),
  range('Bas', 'bass', -15, 15, 1, fmt.db), range('Tiz', 'treble', -15, 15, 1, fmt.db),
];
const SPEED = [range('Hız', 'speed', 0.25, 4, 0.05, fmt.x)];
const COLOUR = [
  range('Parlaklık', 'bright', 0.3, 2, 0.01, fmt.pct), range('Kontrast', 'contrast', 0.3, 2, 0.01, fmt.pct),
  range('Doygunluk', 'sat', 0, 2.5, 0.01, fmt.pct),
];
const CROP = [
  range('Sol', 'cropL', 0, 0.48, 0.01, fmt.pct), range('Sağ', 'cropR', 0, 0.48, 0.01, fmt.pct),
  range('Üst', 'cropT', 0, 0.48, 0.01, fmt.pct), range('Alt', 'cropB', 0, 0.48, 0.01, fmt.pct),
];
const FRAME = [
  pick('Yerleşim', 'fit', [['contain', 'Sığdır'], ['cover', 'Doldur'], ['blur', 'Bulanık arka plan']]),
  range('Yakınlık', 'zoom', 0.5, 4, 0.01, fmt.pct),
  range('Yatay', 'panX', -1, 1, 0.01, fmt.pct), range('Dikey', 'panY', -1, 1, 0.01, fmt.pct),
  pick('Kamera', 'motion', [['none', 'Sabit'], ['in', 'Yavaşça yaklaş'], ['out', 'Yavaşça uzaklaş']]),
  flag('Aynala', 'flip'),
];
const PLACE = [
  range('Yatay', 'x', -0.2, 1.2, 0.005, fmt.pct), range('Dikey', 'y', -0.2, 1.2, 0.005, fmt.pct),
  range('Boyut', 'scale', 0.05, 4, 0.01, fmt.pct), range('Açı', 'rot', -180, 180, 1, fmt.deg),
  range('Opaklık', 'opacity', 0, 1, 0.01, fmt.pct),
];
const anims = (text) => names(ANIMS).filter(([k]) => text || k !== 'type');
const animation = (text) => [
  pick('Giriş', 'animIn', anims(text)), range('Giriş süresi', 'animInDur', 0.1, 3, 0.1, fmt.sec),
  pick('Çıkış', 'animOut', anims(text)), range('Çıkış süresi', 'animOutDur', 0.1, 3, 0.1, fmt.sec),
  pick('Sürekli', 'loop', names(LOOPS)),
];
const TEXT = [
  { key: 'text', type: 'textarea', label: 'Yazı' },
  pick('Yazı tipi', 'font', FONTS), range('Punto', 'size', 20, 300, 1),
  colour('Renk', 'color'), flag('Kalın', 'bold'), flag('İtalik', 'italic'),
  pick('Hizalama', 'align', [['left', 'Sola'], ['center', 'Ortaya'], ['right', 'Sağa']]),
  range('Kontur', 'stroke', 0, 30, 1), colour('Kontur rengi', 'strokeColor'),
  flag('Gölge', 'shadow'), flag('Zemin', 'box'), colour('Zemin rengi', 'boxColor'),
];

function control(target, d, after) {
  const { key, type } = d;
  const label = h('label', { className: 'field' });
  let input;
  if (type === 'select') {
    input = h('select', {}, ...d.options.map(([value, text]) => h('option', { value, textContent: text })));
  } else if (type === 'textarea') input = h('textarea', { ariaLabel: d.label });
  else input = h('input', { type });
  if (type === 'range') Object.assign(input, { min: d.min, max: d.max, step: d.step });
  if (type === 'checkbox') input.checked = target[key]; else input.value = target[key];
  const out = d.f && h('output', { textContent: d.f(target[key]) });

  input.addEventListener('input', () => {
    target[key] = type === 'checkbox' ? input.checked : type === 'range' ? +input.value : input.value;
    if (out) out.textContent = d.f(target[key]);
    touch();
  });
  input.addEventListener('change', () => { after?.(); commit(); });
  if (type !== 'textarea') label.append(h('span', { textContent: d.label }));
  label.append(input);
  if (out) label.append(out);
  return label;
}

function group(title, target, defs, after) {
  const d = h('details', { open: !closed.has(title) }, h('summary', { textContent: title }),
    h('div', { className: 'fields' }, ...defs.map((x) => (x instanceof Node ? x : control(target, x, after)))));
  d.addEventListener('toggle', () => (d.open ? closed.delete(title) : closed.add(title)));
  return d;
}

/** Stills have no source length, so their duration is edited directly. */
function lengthField(c, after) {
  const proxy = { get len() { return clipLen(c); }, set len(v) { c.out = c.in + v; } };
  return control(proxy, range('Süre', 'len', 0.2, Math.max(20, clipLen(c)), 0.1, fmt.sec), after);
}

function help() {
  const keys = [
    ['Boşluk', 'Oynat, duraklat'], ['S', 'Çizgiden böl'], ['Delete', 'Seçileni sil'], ['Ctrl+D', 'Çoğalt'],
    ['Ctrl+Z', 'Geri al'], ['Ctrl+S', 'Kaydet'], ['← →', 'Bir kare ilerle'], ['Ctrl+tekerlek', 'Çizelgeyi yakınlaştır'],
  ];
  return [
    h('h2', { textContent: 'Proje' }),
    h('div', { className: 'fields' }, control(S.project, colour('Arka plan', 'bg'))),
    h('p', { className: 'hint', textContent: 'Düzenlemek için çizelgeden bir klip seç. Kırpmak için klibin kenarını sürükle.' }),
    h('dl', {}, ...keys.flatMap(([k, v]) => [h('dt', {}, h('kbd', { textContent: k })), h('dd', { textContent: v })])),
  ];
}

export function renderInspector() {
  const c = findClip(S.sel);
  if (!c) { root.replaceChildren(...help()); return; }
  const { kind } = S.sel;
  const m = media.get(c.mediaId);
  const settle = kind === 'main' ? undefined : () => settleLane(kind, c);
  const parts = [];
  const title = (t) => parts.push(h('h2', { textContent: t, title: t }));

  if (kind === 'trans') {
    title('Geçiş');
    if (!c.trans) parts.push(h('p', { className: 'hint', textContent: 'Bu kesimde geçiş yok. Soldaki listeden birini seç.' }));
    else {
      parts.push(h('div', { className: 'fields' },
        control(c.trans, pick('Tür', 'type', names(TRANSITIONS))),
        control(c.trans, range('Süre', 'dur', 0.1, 3, 0.1, fmt.sec))));
      parts.push(h('p', { className: 'hint', textContent: 'Geçiş, komşu kliplerin en fazla yarısını kaplar.' }));
    }
  } else {
    title(c.type === 'text' ? 'Yazı' : m.name);
    if (c.type === 'text') parts.push(group('İçerik', c, TEXT));
    if (isStill(c)) parts.push(group('Zaman', c, [lengthField(c, settle)]));
    else parts.push(group('Zaman', c, SPEED, settle));
    if (!isStill(c)) {
      const extra = [...SOUND];
      if (kind === 'main') {
        extra.push(h('button', { textContent: 'Sesi videodan ayır', disabled: c.muted, onclick: () => detachAudio(c) }));
      }
      parts.push(group('Ses', c, extra));
    }
    if (kind === 'main') parts.push(group('Görüntü', c, FRAME));
    if (kind === 'overlay') {
      parts.push(group('Konum', c, c.type === 'text' ? PLACE : [...PLACE, range('Köşe', 'radius', 0, 50, 1), flag('Aynala', 'flip')]));
      parts.push(group('Animasyon', c, animation(c.type === 'text')));
    }
    if (c.type !== 'text' && kind !== 'audio') parts.push(group('Kadraj kırpma', c, CROP), group('Renk', c, COLOUR));
  }
  root.replaceChildren(...parts);
}

on('select', renderInspector);
