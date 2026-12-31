// Timeline view: rows, clips, ruler, dragging, trimming and snapping.
import {
  S, media, on, clamp, layout, allItems, duration, clipLen, isStill, srcDuration, findClip, listOf,
  select, touch, commit, settleLane, laneCount, activeAnim, findAnim, MIN_LEN,
} from './state.js';
import { seek, pause } from './engine.js';
import { PEAKS_PER_SEC } from './media.js';
import { SHAPES } from './shapes.js';
import { EFFECTS } from './particles.js';
import { visibleKeys, moveKey } from './keys.js';

const $ = (id) => document.getElementById(id);
const tl = $('tl');
const content = $('tlContent');
const rows = $('rows');
const ruler = $('ruler');
const playhead = $('playhead');
const marker = $('marker');
const HEAD = 76;
const LANE_H = 44;
const ZOOM_MIN = 1;
const ZOOM_MAX = 400;

let mediaVersion = 0;
let drag = null;
const nodes = new Map(); // clip id -> { el, sig }

const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text) n.textContent = text;
  return n;
};
export const timeAt = (clientX) => Math.max(0, (clientX - content.getBoundingClientRect().left - HEAD) / S.zoom);

/* ---------- rendering ---------- */

function paintClip(canvas, c, width, height) {
  const m = media.get(c.mediaId);
  if (!m) return;
  const w = Math.min(4000, Math.max(1, Math.round(width)));
  const k = w / width;
  canvas.width = w;
  canvas.height = height;
  const g = canvas.getContext('2d');
  const pics = c.type !== 'audio' && m.thumbImgs?.filter((i) => i.naturalWidth);
  if (pics?.length) {
    const tw = (pics[0].naturalWidth / pics[0].naturalHeight) * height * k;
    for (let x = 0; x < w; x += tw) {
      const t = c.in + ((x + tw / 2) / w) * (c.out - c.in);
      const i = m.kind === 'image' ? 0 : clamp(Math.floor((t / m.duration) * pics.length), 0, pics.length - 1);
      g.drawImage(pics[i], x, 0, tw, height);
    }
  }
  if (m.peaks) {
    const video = c.type === 'video';
    const base = video ? height : height / 2;
    const amp = video ? height * 0.35 : height / 2 - 2;
    if (video) { g.fillStyle = 'rgba(0,0,0,.45)'; g.fillRect(0, height * 0.65, w, height); }
    g.fillStyle = c.muted ? 'rgba(255,255,255,.2)' : video ? 'rgba(255,255,255,.8)' : 'rgba(235,255,215,.85)';
    const per = ((c.out - c.in) / w) * PEAKS_PER_SEC;
    for (let x = 0; x < w; x++) {
      let max = 0;
      const from = Math.floor(c.in * PEAKS_PER_SEC + x * per);
      for (let i = from; i < Math.max(from + 1, from + per); i++) max = Math.max(max, m.peaks[i] || 0);
      const h = Math.min(1, (max / 255) * (c.volume ?? 1)) * amp;
      if (video) g.fillRect(x, base - h, 1, h); else g.fillRect(x, base - h, 1, h * 2 + 1);
    }
  }
  if (c.fadeIn || c.fadeOut) {
    g.fillStyle = 'rgba(0,0,0,.5)';
    const px = (s) => Math.min(w, s * S.zoom * k);
    g.beginPath();
    g.moveTo(0, 0); g.lineTo(px(c.fadeIn), 0); g.lineTo(0, height);
    g.moveTo(w, 0); g.lineTo(w - px(c.fadeOut), 0); g.lineTo(w, height);
    g.fill();
  }
}

const labelOf = (c) =>
  c.type === 'text' ? c.text.replace(/\n/g, ' ')
    : c.type === 'shape' ? SHAPES[c.shape].name
      : c.type === 'particles' ? EFFECTS[c.effect].name
        : (c.type === 'anim' ? findAnim(c.animId) : media.get(c.mediaId))?.name || '';

function clipNode({ clip: c, start, end, kind }) {
  let n = nodes.get(c.id);
  if (!n) {
    n = { el: el('div') };
    n.el.dataset.id = c.id;
    n.el.dataset.kind = kind;
    n.el.append(el('canvas'), el('span', 'cap'), el('b', 'grip l'), el('b', 'grip r'));
    nodes.set(c.id, n);
  }
  const width = Math.max(4, (end - start) * S.zoom);
  const [canvas, cap] = n.el.children;
  n.el.className = `clip ${c.type}`;
  if (S.sel?.id === c.id && S.sel.kind === kind) n.el.classList.add('sel');
  n.el.style.left = `${start * S.zoom}px`;
  n.el.style.width = `${width}px`;
  const label = labelOf(c);
  cap.textContent = c.speed !== 1 ? `${label} · ${c.speed}x` : label;
  const sig = [c.mediaId, c.in, c.out, width, c.volume, c.muted, c.fadeIn, c.fadeOut, mediaVersion].join();
  if (n.sig !== sig) {
    n.sig = sig;
    paintClip(canvas, c, width, kind === 'main' ? 66 : 38);
  }
  n.el.querySelectorAll('.key').forEach((k) => k.remove());
  n.el.append(...visibleKeys(c).map((k) => {
    const d = el('b', 'key');
    d.dataset.i = c.keys.indexOf(k);
    d.title = 'Hareket noktası: sürükle ya da Delete ile sil';
    d.style.left = `${clamp(k.t * S.zoom, 6, Math.max(6, width - 6))}px`;
    if (S.sel?.id === c.id && S.sel.key === k.t) d.classList.add('sel');
    return d;
  }));
  return n.el;
}

function joint(item) {
  const c = item.clip;
  const b = el('button', 'joint', c.trans ? '⋈' : '+');
  b.dataset.joint = c.id;
  b.title = c.trans ? 'Geçişi düzenle' : 'Geçiş ekle';
  b.setAttribute('aria-label', b.title);
  if (c.trans) b.classList.add('on');
  if (S.sel?.kind === 'trans' && S.sel.id === c.id) b.classList.add('sel');
  b.style.left = `${(item.start + item.trans / 2) * S.zoom}px`;
  return b;
}

function row(kind, lane, label, items, empty) {
  const r = el('div', `row ${kind}`);
  r.dataset.kind = kind;
  r.dataset.lane = lane;
  const l = el('div', 'lane');
  l.append(...items.map(clipNode));
  if (kind === 'main') l.append(...items.slice(1).map(joint));
  if (!items.length && empty) l.append(el('span', 'empty', empty));
  r.append(el('div', 'head', label), l);
  return r;
}

export function renderTimeline() {
  const items = allItems();
  const of = (kind, lane) => items.filter((i) => i.kind === kind && i.clip.lane === lane);
  const out = [];
  const anim = activeAnim();
  for (let i = laneCount('overlay') - 1; i >= 0; i--) {
    out.push(row('overlay', i, 'Katman', of('overlay', i), anim ? 'Yazı, şekil ve görseller buraya gelir' : 'Yazı ve görseller buraya gelir'));
  }
  $('animEnd').hidden = !anim;
  if (anim) $('animEnd').style.left = `${HEAD + anim.dur * S.zoom}px`;
  if (!anim) out.push(row('main', 0, 'Video', items.filter((i) => i.kind === 'main'), 'Oyun videonu buraya sürükle'));
  for (let i = 0; !anim && i < laneCount('audio'); i++) {
    out.push(row('audio', i, 'Ses', of('audio', i), 'Müzik ve ses efektleri buraya gelir'));
  }
  rows.replaceChildren(...out);
  const ids = new Set(items.map((i) => i.clip.id));
  for (const id of nodes.keys()) if (!ids.has(id)) nodes.delete(id);
  content.style.width = `${Math.max(tl.clientWidth, HEAD + duration() * S.zoom + 300)}px`;
  if (drag?.mode === 'reorder') styleReorder();
  renderRuler();
  renderPlayhead();
}

const STEPS = [0.1, 0.5, 1, 2, 5, 10, 30, 60, 120, 300, 600];
function renderRuler() {
  const w = Math.max(1, tl.clientWidth - HEAD);
  const dpr = devicePixelRatio || 1;
  ruler.width = w * dpr;
  ruler.height = 26 * dpr;
  ruler.style.width = `${w}px`;
  ruler.style.left = `${tl.scrollLeft}px`;
  const g = ruler.getContext('2d');
  g.scale(dpr, dpr);
  g.fillStyle = '#9aa4ad';
  g.font = '11px "Segoe UI", system-ui, sans-serif';
  const step = STEPS.find((s) => s * S.zoom >= 64) || 1200;
  const from = tl.scrollLeft / S.zoom;
  for (let i = Math.floor(from / step) * 5; ; i++) {
    const t = (i * step) / 5;
    const x = (t - from) * S.zoom;
    if (x > w) break;
    const major = i % 5 === 0;
    g.fillRect(x, major ? 16 : 21, 1, major ? 10 : 5);
    if (major) {
      const s = Math.round((t % 60) * 10) / 10;
      g.fillText(`${Math.floor(t / 60)}:${String(s).padStart(2, '0')}`, x + 4, 14);
    }
  }
}

export function renderPlayhead() {
  const x = S.time * S.zoom;
  playhead.style.left = `${HEAD + x}px`;
  if (S.playing && !drag) {
    const right = tl.scrollLeft + tl.clientWidth - HEAD;
    if (x > right - 40 || x < tl.scrollLeft) tl.scrollLeft = Math.max(0, x - 80);
  }
  playhead.classList.toggle('off', x < tl.scrollLeft - 1); // would sit on top of the row headers
}

/* ---------- zoom ---------- */

export function setZoom(z, anchorX = null) {
  const x = anchorX ?? clamp(S.time * S.zoom - tl.scrollLeft, 0, tl.clientWidth - HEAD);
  const t = (tl.scrollLeft + x) / S.zoom;
  S.zoom = clamp(z, ZOOM_MIN, ZOOM_MAX);
  $('zoom').value = (Math.log(S.zoom / ZOOM_MIN) / Math.log(ZOOM_MAX / ZOOM_MIN)) * 100;
  renderTimeline();
  tl.scrollLeft = t * S.zoom - x;
  renderTimeline();
}
export function fitZoom() {
  const d = duration();
  if (d) setZoom((tl.clientWidth - HEAD - 60) / d);
}
$('zoom').addEventListener('input', (e) => setZoom(ZOOM_MIN * (ZOOM_MAX / ZOOM_MIN) ** (e.target.value / 100)));
tl.addEventListener('wheel', (e) => {
  if (!e.ctrlKey) return;
  e.preventDefault();
  setZoom(S.zoom * Math.exp(-e.deltaY * 0.002), e.clientX - tl.getBoundingClientRect().left - HEAD);
}, { passive: false });

/* ---------- gestures ---------- */

function snapper(ignoreId) {
  const points = [0, S.time, ...(S.animId ? [duration()] : [])];
  for (const i of allItems()) if (i.clip.id !== ignoreId) points.push(i.start, i.end);
  return (t) => {
    const best = points.reduce((a, b) => (Math.abs(b - t) < Math.abs(a - t) ? b : a));
    return Math.abs(best - t) * S.zoom < 8 ? best : t;
  };
}

/** Index in the main track where something dropped at time t belongs. */
export function insertIndex(t, ignoreId) {
  return layout().filter((i) => i.clip.id !== ignoreId && (i.start + i.end) / 2 < t).length;
}
export function showMarker(index, ignoreId) {
  marker.hidden = index === null;
  if (index === null) return;
  const others = layout().filter((i) => i.clip.id !== ignoreId);
  const t = others[index]?.start ?? others.at(-1)?.end ?? 0;
  const r = rows.querySelector('.row.main');
  marker.style.left = `${HEAD + t * S.zoom}px`;
  marker.style.top = `${r.offsetTop + rows.offsetTop}px`;
  marker.style.height = `${r.offsetHeight}px`;
}

function styleReorder() {
  const n = nodes.get(drag.clip.id)?.el;
  if (!n) return;
  n.classList.add('dragging');
  n.style.transform = `translateX(${drag.dx}px)`;
}

function trim(d, dt) {
  const { clip: c, orig, side, kind } = d;
  const speed = orig.speed;
  const still = isStill(c);
  const origStart = kind === 'main' ? layout().find((i) => i.clip === c).start : orig.start;
  if (side === 'r') {
    const end = d.snap(origStart + clipLen(orig) + dt);
    c.out = clamp(orig.in + (end - origStart) * speed, orig.in + MIN_LEN * speed, srcDuration(c));
    return;
  }
  // Main clips keep their start, so snapping the left edge has no meaning there.
  let move = kind === 'main' ? dt : d.snap(orig.start + dt) - orig.start;
  move = Math.min(move, clipLen(orig) - MIN_LEN);
  if (!still) move = Math.max(move, -orig.in / speed);
  if (kind !== 'main') move = Math.max(move, -orig.start);
  if (still) c.out = orig.out - move; else c.in = orig.in + move * speed;
  if (kind !== 'main') c.start = orig.start + move;
  if (orig.keys) c.keys = orig.keys.map((k) => ({ ...k, t: k.t - move }));
}

content.addEventListener('pointerdown', (e) => {
  if (e.button || S.exporting) return;
  if (e.target.closest('.joint')) return;
  const clipEl = e.target.closest('.clip');
  if (!clipEl) {
    if (e.target.closest('.head')) return;
    if (!e.target.closest('.ruler')) {
      select(null);
      if (e.pointerType === 'touch') return; // leave empty space for scrolling
    }
    pause();
    drag = { mode: 'scrub' };
    seek(timeAt(e.clientX));
    content.setPointerCapture(e.pointerId);
    return;
  }
  const { id, kind } = clipEl.dataset;
  const keyEl = e.target.closest('.key');
  select(kind, id);
  if (keyEl) {
    const clip = findClip(S.sel);
    const key = clip.keys[keyEl.dataset.i];
    pause();
    select(kind, id, key.t);
    seek(clip.start + key.t);
    drag = { mode: 'key', kind, clip, key, from: key.t, x: e.clientX + tl.scrollLeft, y: e.clientY, moved: false };
    content.setPointerCapture(e.pointerId);
    return;
  }
  const clip = findClip(S.sel);
  const grip = e.target.closest('.grip');
  drag = {
    mode: grip ? 'trim' : kind === 'main' ? 'reorder' : 'move',
    side: grip?.classList.contains('l') ? 'l' : 'r',
    kind, clip, orig: structuredClone(clip), snap: snapper(id),
    x: e.clientX + tl.scrollLeft, y: e.clientY, dx: 0, moved: false, lanes: laneCount(kind),
  };
  content.setPointerCapture(e.pointerId);
});

content.addEventListener('pointermove', (e) => {
  if (!drag) return;
  if (drag.mode === 'scrub') { seek(timeAt(e.clientX)); return; }
  const dx = e.clientX + tl.scrollLeft - drag.x;
  const dy = e.clientY - drag.y;
  if (!drag.moved && Math.hypot(dx, dy) < 4) return;
  if (!drag.moved) pause();
  drag.moved = true;
  const { clip: c, orig, kind } = drag;
  if (drag.mode === 'key') {
    moveKey(c, drag.key, drag.from + dx / S.zoom);
    S.sel.key = drag.key.t;
    seek(c.start + drag.key.t);
    touch();
    return;
  }
  if (drag.mode === 'reorder') {
    drag.dx = dx;
    drag.index = insertIndex(timeAt(e.clientX), c.id);
    styleReorder();
    showMarker(drag.index, c.id);
    return;
  }
  if (drag.mode === 'trim') trim(drag, dx / S.zoom);
  else {
    const raw = orig.start + dx / S.zoom;
    const len = clipLen(c);
    const byStart = drag.snap(raw);
    c.start = Math.max(0, byStart !== raw ? byStart : drag.snap(raw + len) - len);
    const step = Math.round(dy / LANE_H) * (kind === 'overlay' ? -1 : 1);
    c.lane = clamp(orig.lane + step, 0, drag.lanes);
  }
  touch();
});

function endDrag() {
  if (!drag) return;
  const d = drag;
  drag = null;
  if (d.mode === 'reorder') {
    showMarker(null);
    nodes.get(d.clip.id)?.el.style.removeProperty('transform');
    if (d.moved) {
      const list = listOf('main');
      list.splice(list.indexOf(d.clip), 1);
      list.splice(d.index, 0, d.clip);
    }
  } else if (d.moved && d.kind !== 'main') settleLane(d.kind, d.clip);
  if (d.moved) commit();
}
content.addEventListener('pointerup', endDrag);
content.addEventListener('pointercancel', endDrag);
content.addEventListener('click', (e) => {
  const j = e.target.closest('.joint');
  if (j) select('trans', j.dataset.joint);
});

tl.addEventListener('scroll', () => { renderRuler(); renderPlayhead(); });
new ResizeObserver(renderTimeline).observe(tl);
on('change', renderTimeline);
on('select', renderTimeline);
on('time', renderPlayhead);
on('media', () => { mediaVersion++; renderTimeline(); });
