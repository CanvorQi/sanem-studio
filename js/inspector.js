// Property panel for whatever is selected.
import {
  S, media, on, emit, canHoldPicture, findClip, touch, commit, settleLane, detachAudio, clipLen, isStill, activeAnim, findAnim, fitAnimClips,
} from './state.js';
import { TRANSITIONS, ANIMS, LOOPS, REACTS } from './effects.js';
import { SHAPES } from './shapes.js';
import { EFFECTS, PALETTES } from './particles.js';
import { FONT_GROUPS, isBundled } from './fonts.js';
import { cornerColour } from './picture.js';
import { openAnim } from './anim.js';
import { seek } from './engine.js';
import {
  POSE, EASES, hasKeys, localTime, keyAt, keyBefore, visibleKeys, poseNow, setPose, addKey, removeKey, clearKeys,
} from './keys.js';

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

const SOUND = [
  range('Ses düzeyi', 'volume', 0, 2, 0.01, fmt.pct), flag('Sessiz', 'muted'),
  range('Yavaş giriş', 'fadeIn', 0, 5, 0.1, fmt.sec), range('Yavaş çıkış', 'fadeOut', 0, 5, 0.1, fmt.sec),
  range('Bas', 'bass', -15, 15, 1, fmt.db), range('Tiz', 'treble', -15, 15, 1, fmt.db),
];
const SPEED = [range('Hız', 'speed', 0.25, 4, 0.05, fmt.x)];
const COLOUR = [
  range('Parlaklık', 'bright', 0.3, 2, 0.01, fmt.pct), range('Kontrast', 'contrast', 0.3, 2, 0.01, fmt.pct),
  range('Doygunluk', 'sat', 0, 2.5, 0.01, fmt.pct),
  range('Ton', 'hue', -180, 180, 1, fmt.deg), range('Bulanıklık', 'blur', 0, 100, 1),
];
const CROP = [
  range('Sol', 'cropL', 0, 0.48, 0.01, fmt.pct), range('Sağ', 'cropR', 0, 0.48, 0.01, fmt.pct),
  range('Üst', 'cropT', 0, 0.48, 0.01, fmt.pct), range('Alt', 'cropB', 0, 0.48, 0.01, fmt.pct),
];
const FRAME = [
  pick('Yerleşim', 'fit', [['contain', 'Sığdır'], ['cover', 'Doldur'], ['blur', 'Bulanık arka plan']]),
  range('Yakınlık', 'zoom', 0.5, 4, 0.01, fmt.pct),
  range('Yatay', 'panX', -1, 1, 0.01, fmt.pct), range('Dikey', 'panY', -1, 1, 0.01, fmt.pct),
  pick('Kamera', 'motion', [['none', 'Sabit'], ['in', 'Yavaşça yaklaş'], ['out', 'Yavaşça uzaklaş'], ['beat', 'Müzikle vur']]),
  flag('Aynala', 'flip'),
];
const PLACE = [
  range('Yatay', 'x', -0.2, 1.2, 0.005, fmt.pct), range('Dikey', 'y', -0.2, 1.2, 0.005, fmt.pct),
  range('Boyut', 'scale', 0.05, 4, 0.01, fmt.pct), range('Açı', 'rot', -180, 180, 1, fmt.deg),
  range('Opaklık', 'opacity', 0, 1, 0.01, fmt.pct),
];
const anims = (type) => names(ANIMS).filter(([k]) => (ANIMS[k].only ?? type) === type);
const animation = (type) => [
  ...(type === 'text' ? [{
    ...pick('Hareket', 'split', [['none', 'Yazının tümü'], ['word', 'Kelime kelime'], ['letter', 'Harf harf']]),
    after: (c) => { if (c.split !== 'none') c.animInDur = Math.max(1, c.animInDur); renderInspector(); },
  }] : []),
  pick('Giriş', 'animIn', anims(type)), range('Giriş süresi', 'animInDur', 0.1, 3, 0.1, fmt.sec),
  pick('Çıkış', 'animOut', anims(type)), range('Çıkış süresi', 'animOutDur', 0.1, 3, 0.1, fmt.sec),
  pick('Sürekli', 'loop', names(LOOPS)),
];
const TEXT = [
  { key: 'text', type: 'textarea', label: 'Yazı' },
  { label: 'Yazı tipi', key: 'font', type: 'select', groups: FONT_GROUPS, after: (c) => { if (isBundled(c.font)) c.bold = false; renderInspector(); } },
  range('Punto', 'size', 20, 300, 1),
  colour('Renk', 'color'), flag('Kalın', 'bold'), flag('İtalik', 'italic'),
  pick('Hizalama', 'align', [['left', 'Sola'], ['center', 'Ortaya'], ['right', 'Sağa']]),
  range('Kontur', 'stroke', 0, 30, 1), colour('Kontur rengi', 'strokeColor'),
  flag('Gölge', 'shadow'), flag('Zemin', 'box'), colour('Zemin rengi', 'boxColor'),
];
const COUNTER = [
  range('Başlangıç', 'countFrom', 0, 100, 1), range('Bitiş', 'countTo', 0, 100, 1),
  range('Sayma süresi', 'countDur', 0.2, 20, 0.1, fmt.sec),
];
const shapeFields = ({ shape }) => [
  range(SHAPES[shape].thin ? 'Uzunluk' : 'Genişlik', 'sw', 4, 2600, 2),
  range(SHAPES[shape].thin ? 'Kalınlık' : 'Yükseklik', 'sh', 4, 2600, 2),
  ...(shape === 'rect' ? [range('Köşe', 'corner', 0, 50, 1)] : []),
  flag('Dolgu', 'filled'), colour('Renk', 'color'),
  range('Kontur', 'stroke', 0, 80, 1), colour('Kontur rengi', 'strokeColor'), flag('Gölge', 'shadow'),
];

let live = []; // updates for controls whose value depends on the playhead

/** Reads and writes one pose value at the playhead. */
const posed = (c, key) => Object.defineProperty({}, key, { get: () => poseNow(c)[key], set: (v) => setPose(c, { [key]: v }) });

const pictureFields = (c) => [
  {
    ...flag('Arka planı sil', 'cutout'),
    after: () => { if (c.cutout) c.cutColor = cornerColour(c) ?? c.cutColor; renderInspector(); },
  },
  ...(c.cutout ? [
    colour('Silinen renk', 'cutColor'), range('Hassasiyet', 'cutRange', 0, 0.6, 0.01, fmt.pct), flag('İç kısımları da sil', 'cutAll'),
  ] : []),
  range('Kontur', 'stroke', 0, 15, 0.5, (v) => `%${v}`), colour('Kontur rengi', 'strokeColor'), flag('Gölge', 'shadow'),
  flag('Keskin pikseller', 'pixel'),
];
const reaction = (c) => {
  const fields = [{ ...pick('Tepki', 'react', names(REACTS)), after: () => renderInspector() }];
  if (c.react === 'none' && c.shape !== 'bars') return fields;
  return [
    ...fields,
    range('Güç', 'reactPower', 0.1, 2, 0.05, fmt.pct),
    { ...pick('Kaynak', 'reactTo', [['music', 'Projedeki müzik'], ['tempo', 'Sabit tempo']]), after: () => renderInspector() },
    range('Tempo', 'bpm', 40, 220, 1, (v) => `${v} BPM`),
    h('p', {
      className: 'hint',
      textContent: c.reactTo === 'music'
        ? 'Ses satırındaki müziğin bas vuruşlarını izler; satır boşsa videonun sesini. Hiç ses yoksa tempoya uyar.'
        : 'Müziğin temposunu (BPM) biliyorsan buraya yaz.',
    }),
  ];
};
const particleFields = (c) => [
  range('Adet', 'count', 10, 400, 5), range('Boyut', 'size', 4, 80, 1), range('Hız', 'power', 0.2, 3, 0.05, fmt.x),
  ...(EFFECTS[c.effect].life ? [range('Tekrar', 'repeat', 0, 5, 0.1, (v) => (+v ? fmt.sec(v) : 'Yok'))] : []),
  range('Dağılım', 'seed', 1, 50, 1),
  { ...pick('Renkler', 'palette', names(PALETTES)), after: () => renderInspector() },
  ...(c.palette === 'single' ? [colour('Renk', 'color')] : []),
];

function control(target, d, after) {
  const { key, type } = d;
  const moving = 'x' in target && POSE.includes(key);
  if (moving) target = posed(target, key);
  const label = h('label', { className: 'field' });
  let input;
  if (type === 'select') {
    input = d.groups
      ? h('select', {}, ...d.groups.map(([label, list]) => h('optgroup', { label },
        ...list.map((f) => h('option', { value: f, textContent: f, style: `font-family: "${f}"` })))))
      : h('select', {}, ...d.options.map(([value, text]) => h('option', { value, textContent: text })));
    if (d.groups) input.style.fontFamily = `"${target[key]}"`;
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
  if (moving) {
    live.push(() => {
      input.value = target[key];
      if (out) out.textContent = d.f(target[key]);
    });
  }
  if (type !== 'textarea') label.append(h('span', { textContent: d.label }));
  label.append(input);
  if (out) label.append(out);
  return label;
}

function group(title, target, defs, after) {
  const d = h('details', { open: !closed.has(title) }, h('summary', { textContent: title }),
    h('div', { className: 'fields' }, ...defs.map((x) => (x instanceof Node ? x : control(target, x, x.after ? () => x.after(target) : after)))));
  d.addEventListener('toggle', () => (d.open ? closed.delete(title) : closed.add(title)));
  return d;
}

export function toggleKey(c) {
  const key = keyAt(c, localTime(c));
  if (key) removeKey(c, key); else addKey(c);
  commit();
}

/** Keyframe buttons; redrawn as the playhead moves. */
function keyBar(c) {
  const bar = h('div', { className: 'fields' });
  const button = (textContent, title, onclick, disabled = false) => h('button', { textContent, title, onclick, disabled });
  let shown;
  const draw = () => {
    const t = localTime(c);
    const here = keyAt(c, t);
    const keys = visibleKeys(c);
    const prev = keys.findLast((k) => k.t < t - 0.02);
    const next = keys.find((k) => k.t > t + 0.02);
    const before = keyBefore(c, t);
    const paced = before && c.keys.at(-1) !== before ? before : null;
    const state = [here?.t, prev?.t, next?.t, paced?.t, paced?.ease, c.keys?.length].join();
    if (state === shown) return; // keep focus and open lists while nothing changed
    shown = state;
    const go = (k) => () => seek(c.start + k.t);
    bar.replaceChildren(
      h('div', { className: 'keybar' },
        button('◀', 'Önceki nokta', prev && go(prev), !prev),
        button(here ? '◆ Noktayı sil' : '◇ Nokta ekle', 'K', () => toggleKey(c)),
        button('▶', 'Sonraki nokta', next && go(next), !next)),
      ...(paced ? [control(paced, pick('Sonrakine geçiş', 'ease', names(EASES)))] : []),
      ...(hasKeys(c) ? [button('Tüm noktaları sil', '', () => { clearKeys(c); commit(); })] : []),
      h('p', {
        className: 'hint',
        textContent: hasKeys(c)
          ? 'Çizgiyi ileri al ve nesneyi oynat; yeni nokta kendiliğinden eklenir.'
          : 'Nokta ekle, çizgiyi ileri al, sonra nesnenin yerini, boyutunu, açısını, opaklığını ya da rengini değiştir.',
      }));
  };
  draw();
  live.push(draw);
  return bar;
}

/** Stills have no source length, so their duration is edited directly. */
function lengthField(c, after) {
  const proxy = { get len() { return clipLen(c); }, set len(v) { c.out = c.in + v; } };
  return control(proxy, range('Süre', 'len', 0.2, Math.max(20, clipLen(c)), 0.1, fmt.sec), after);
}

/** Shown in animation mode while no layer is selected. */
function animPanel(a) {
  let old = a.dur;
  const named = { get name() { return a.name; }, set name(v) { a.name = v.trim() || 'Animasyon'; } };
  return [
    h('h2', { textContent: 'Animasyon' }),
    h('div', { className: 'fields' },
      control(named, { label: 'Ad', key: 'name', type: 'text' }),
      control(a, range('Süre', 'dur', 0.5, Math.max(20, a.dur), 0.1, fmt.sec), () => { fitAnimClips(a, old); old = a.dur; }),
      control(a, flag('Saydam arka plan', 'clear'), renderInspector),
      ...(a.clear ? [] : [control(a, colour('Arka plan', 'bg'))])),
    h('p', { className: 'hint', textContent: 'Soldan yazı, şekil ya da görsel ekle. Bir katmanın hareketini değiştirmek için onu seç. "Videoya ekle" animasyonu tek bir klip olarak videonun üstüne koyar.' }),
  ];
}

function help() {
  const keys = [
    ['Boşluk', 'Oynat, duraklat'], ['S', 'Çizgiden böl'], ['Delete', 'Seçileni sil'], ['Ctrl+D', 'Çoğalt'], ['K', 'Hareket noktası ekle, sil'],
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
  live = [];
  const c = findClip(S.sel);
  if (!c) {
    const a = activeAnim();
    root.replaceChildren(...(a ? animPanel(a) : help()));
    return;
  }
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
    title(c.type === 'text' ? 'Yazı' : c.type === 'shape' ? 'Şekil' : c.type === 'particles' ? 'Efekt' : c.type === 'anim' ? findAnim(c.animId).name : m.name);
    if (c.type === 'text') {
      parts.push(group('İçerik', c, TEXT));
      const toggle = control(c, flag('Sayaç kullan', 'counter'), () => {
        if (c.counter && !c.text.includes('{n}')) c.text += ' {n}';
        renderInspector();
      });
      parts.push(group('Sayaç', c, c.counter
        ? [toggle, ...COUNTER, h('p', { className: 'hint', textContent: 'Yazıdaki {n} yerine sayı gelir.' })] : [toggle]));
    }
    if (c.type === 'shape') parts.push(group('Şekil', c, [control(c, pick('Şekil', 'shape', names(SHAPES)), () => renderInspector()), ...shapeFields(c)]));
    if (c.type === 'particles') {
      parts.push(group('Efekt', c, [control(c, pick('Tür', 'effect', names(EFFECTS)), renderInspector), ...particleFields(c)]));
    }
    if (c.type === 'anim') {
      parts.push(h('button', { className: 'edit-anim', textContent: 'Animasyonu düzenle', onclick: () => openAnim(c.animId) }));
    }
    if (kind !== 'audio' && canHoldPicture(c)) {
      parts.push(h('button', {
        className: 'edit-anim', textContent: c.type === 'image' ? 'Resmi değiştir' : 'Yerine resim koy', onclick: () => emit('pick-picture', c),
      }));
    }
    if (c.type === 'image' && kind === 'overlay') parts.push(group('Resim', c, pictureFields(c)));
    if (isStill(c)) parts.push(group('Zaman', c, [lengthField(c, settle)]));
    else parts.push(group('Zaman', c, SPEED, settle));
    if (m && !isStill(c)) {
      const extra = [...SOUND];
      if (kind === 'main') {
        extra.push(h('button', { textContent: 'Sesi videodan ayır', disabled: c.muted, onclick: () => detachAudio(c) }));
      }
      parts.push(group('Ses', c, extra));
    }
    if (kind === 'main') parts.push(group('Görüntü', c, FRAME));
    if (kind === 'overlay') {
      parts.push(group('Konum', c, !m ? PLACE : [...PLACE, range('Köşe', 'radius', 0, 50, 1), flag('Aynala', 'flip')]));
      parts.push(group('Hareket noktaları', c, [keyBar(c)]));
      parts.push(group('Animasyon', c, animation(c.type)));
      parts.push(group('Müziğe tepki', c, reaction(c)));
    }
    if (m && kind !== 'audio') parts.push(group('Kadraj kırpma', c, CROP), group('Renk', c, COLOUR));
  }
  root.replaceChildren(...parts);
}

on('select', renderInspector);
on('mode', renderInspector);
const refresh = () => { if (!S.playing) live.forEach((f) => f()); };
on('time', refresh);
on('change', refresh);
on('play', refresh);
