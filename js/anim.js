// Animation mode: switching between the video and an animation, the animation list and the shape list.
import {
  S, on, emit, blankAnim, makeShape, makeParticles, makeAnimClip, activeAnim, addOverlay, allItems, select, commit,
} from './state.js';
import * as engine from './engine.js';
import { fitZoom } from './timeline.js';
import { SHAPES } from './shapes.js';
import { EFFECTS, drawParticles } from './particles.js';
import { TEMPLATES, fromTemplate } from './templates.js';

const $ = (id) => document.getElementById(id);
let videoTime = 0; // playhead of the video while an animation is open

/** Open an animation for editing, or go back to the video with null. */
export function openAnim(id) {
  if (id === S.animId) return;
  engine.pause();
  if (!S.animId) videoTime = S.time;
  S.animId = id;
  select(null);
  emit('mode');
  emit('change');
  engine.seek(id ? 0 : videoTime);
  fitZoom();
}

function addAnim(anim) {
  const names = new Set(S.project.anims.map((a) => a.name));
  const base = anim.name;
  for (let n = 2; names.has(anim.name); n++) anim.name = `${base} ${n}`;
  S.project.anims.push(anim);
  openAnim(anim.id);
  commit();
}

function addToVideo(anim) {
  if (!anim.layers.length) { emit('toast', 'Bu animasyon boş. Önce yazı, şekil ya da görsel ekle.'); return; }
  openAnim(null);
  const wasEmpty = !allItems().length;
  addOverlay(makeAnimClip(anim, S.time));
  if (wasEmpty) fitZoom();
  emit('toast', `"${anim.name}" videoya eklendi`);
}

const isUsed = (anim) => S.project.overlays.some((c) => c.animId === anim.id);
function removeAnim(anim) {
  if (isUsed(anim)) { emit('toast', 'Bu animasyon videoda kullanılıyor. Önce çizelgedeki kliplerini sil.'); return; }
  if (S.animId === anim.id) openAnim(null);
  S.project.anims.splice(S.project.anims.indexOf(anim), 1);
  commit();
}

function thumb(anim, width, t) {
  const [w, h] = engine.frameSize(1080);
  const c = document.createElement('canvas');
  const k = Math.min(width / w, (width * 0.67) / h);
  c.width = Math.round(w * k);
  c.height = Math.round(h * k);
  engine.drawAnim(c.getContext('2d'), anim, c.width, c.height, t);
  return c;
}

function animRow(anim) {
  const n = document.createElement('div');
  n.className = 'item anim';
  n.innerHTML = `<div class="pic"></div><div class="label"></div><div class="btns">
    <button data-do="add" title="Videoya ekle">Ekle</button><button data-do="edit">Düzenle</button>
    <button class="del" data-do="del" title="Animasyonu sil" aria-label="Animasyonu sil"><svg><use href="#i-trash"/></svg></button></div>`;
  const [pic, label, btns] = n.children;
  pic.append(thumb(anim, 144, anim.dur * 0.6));
  label.textContent = label.title = anim.name;
  const open = anim.id === S.animId;
  n.classList.toggle('open', open);
  btns.querySelector('[data-do=edit]').hidden = open;
  btns.onclick = (e) => {
    const act = e.target.closest('button')?.dataset.do;
    if (act) ({ add: () => addToVideo(anim), edit: () => openAnim(anim.id), del: () => removeAnim(anim) })[act]();
  };
  return n;
}
function renderAnimList() {
  const rows = S.project.anims.map(animRow);
  if (!rows.length) {
    rows.push(Object.assign(document.createElement('p'), {
      className: 'hint', textContent: 'Boş bir animasyon aç ya da aşağıdaki şablonlardan biriyle başla.',
    }));
  }
  $('animList').replaceChildren(...rows);
}
on('dirty', renderAnimList);
on('mode', renderAnimList);
on('media', renderAnimList);
on('fonts', renderAnimList);

const addBlank = () => addAnim(blankAnim('Animasyon'));
$('animNew').onclick = addBlank;
$('templateList').append(...TEMPLATES.map(([name]) => {
  const b = document.createElement('button');
  const c = Object.assign(document.createElement('canvas'), { width: 240, height: 135 });
  const g = c.getContext('2d');
  const { anim, at } = fromTemplate(name, [1920, 1080]);
  const paint = (t) => engine.drawAnim(g, anim, c.width, c.height, t);
  let raf = 0;
  paint(at);
  on('fonts', () => paint(at));
  b.append(c, name);
  b.onpointerenter = () => {
    const t0 = performance.now();
    cancelAnimationFrame(raf);
    const step = (now) => { paint((Math.max(0, now - t0) / 1000) % anim.dur); raf = requestAnimationFrame(step); };
    raf = requestAnimationFrame(step);
  };
  b.onpointerleave = () => { cancelAnimationFrame(raf); paint(at); };
  b.onclick = () => addAnim(fromTemplate(name, engine.frameSize(1080)).anim);
  return b;
}));

$('shapeList').append(...Object.entries(SHAPES).map(([shape, { name, size }]) => {
  const b = document.createElement('button');
  const preset = { shape, ...(size && { sw: size[0], sh: size[1] }) };
  const c = Object.assign(document.createElement('canvas'), { width: 160, height: 90 });
  const g = c.getContext('2d');
  g.translate(80, 45);
  const demo = makeShape(0, preset);
  const k = Math.min(120 / demo.sw, 66 / demo.sh);
  SHAPES[shape].path(g, demo.sw * k, Math.max(6, demo.sh * k), demo);
  g.fillStyle = demo.color;
  g.fill();
  b.append(c, name);
  b.onclick = () => addOverlay(makeShape(S.time, preset));
  return b;
}));

$('effectList').append(...Object.entries(EFFECTS).map(([effect, { name, preset }]) => {
  const b = document.createElement('button');
  const c = Object.assign(document.createElement('canvas'), { width: 160, height: 90 });
  const g = c.getContext('2d');
  g.translate(80, effect === 'confetti' ? 70 : 45);
  drawParticles(g, makeParticles(0, { ...preset, effect, count: 60, size: 60 }), 160, 90, 90 / 1080, effect === 'rain' ? 6 : 0.4);
  b.append(c, name);
  b.onclick = () => addOverlay(makeParticles(S.time, { ...preset, effect }));
  return b;
}));

let lastAnim = null; // reopened by the mode switch
$('modeVideo').onclick = () => openAnim(null);
$('modeAnim').onclick = () => {
  if (S.animId) return;
  const anim = S.project.anims.find((a) => a.id === lastAnim) ?? S.project.anims.at(-1);
  if (anim) openAnim(anim.id); else addBlank();
};
$('toVideoBtn').onclick = () => addToVideo(activeAnim());
on('mode', () => {
  const editing = !!S.animId;
  if (editing) lastAnim = S.animId;
  $('modeVideo').setAttribute('aria-pressed', !editing);
  $('modeAnim').setAttribute('aria-pressed', editing);
  document.body.classList.toggle('anim-mode', editing);
});
