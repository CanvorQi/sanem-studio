// Preview sizing and direct manipulation of overlays on the canvas.
import { S, on, clamp, findClip, select, touch, commit } from './state.js';
import { canvas, boxes, pause, ASPECTS } from './engine.js';
import { poseNow, setPose } from './keys.js';

const $ = (id) => document.getElementById(id);
const viewport = $('viewport');
const box = $('box');
let drag = null;

export function fitStage() {
  const stage = viewport.parentElement;
  const w = stage.clientWidth - 28;
  const h = stage.clientHeight - 28;
  const a = ASPECTS[S.project.aspect];
  const width = Math.max(40, Math.min(w, h * a));
  viewport.style.width = `${width}px`;
  viewport.style.height = `${width / a}px`;
  placeBox();
}

const ratio = () => viewport.clientWidth / canvas.width;

function placeBox() {
  const b = S.sel?.kind === 'overlay' && !S.exporting && !S.playing && boxes.find((i) => i.id === S.sel.id);
  box.hidden = !b;
  if (!b) return;
  const k = ratio();
  Object.assign(box.style, {
    width: `${b.w * k}px`, height: `${b.h * k}px`,
    left: `${(b.cx - b.w / 2) * k}px`, top: `${(b.cy - b.h / 2) * k}px`,
    transform: `rotate(${b.rot}deg)`,
  });
}

function pointIn(e) {
  const r = canvas.getBoundingClientRect();
  return { x: (e.clientX - r.left) / ratio(), y: (e.clientY - r.top) / ratio() };
}
function hit({ x, y }) {
  return boxes.findLast((b) => {
    const a = (-b.rot * Math.PI) / 180;
    const dx = x - b.cx;
    const dy = y - b.cy;
    return Math.abs(dx * Math.cos(a) - dy * Math.sin(a)) <= b.w / 2 && Math.abs(dx * Math.sin(a) + dy * Math.cos(a)) <= b.h / 2;
  });
}

viewport.addEventListener('pointerdown', (e) => {
  if (e.button || S.exporting) return;
  const p = pointIn(e);
  const handle = e.target.dataset?.h;
  if (!handle) {
    const b = hit(p);
    if (!b) { select(null); return; }
    select('overlay', b.id);
  }
  pause();
  const c = findClip(S.sel);
  const orig = poseNow(c);
  const cx = orig.x * canvas.width;
  const cy = orig.y * canvas.height;
  drag = {
    mode: handle || 'move', c, p, cx, cy, orig,
    dist: Math.max(1, Math.hypot(p.x - cx, p.y - cy)),
  };
  viewport.setPointerCapture(e.pointerId);
});

viewport.addEventListener('pointermove', (e) => {
  if (!drag) return;
  const { mode, c, p: from, cx, cy, orig, dist } = drag;
  const p = pointIn(e);
  if (mode === 'move') {
    const snap = (v) => (Math.abs(v - 0.5) < 0.012 ? 0.5 : v);
    const x = snap(clamp(orig.x + (p.x - from.x) / canvas.width, -0.2, 1.2));
    const y = snap(clamp(orig.y + (p.y - from.y) / canvas.height, -0.2, 1.2));
    if (!drag.moved && Math.hypot(p.x - from.x, p.y - from.y) * ratio() < 3) return; // a click must not leave a keyframe
    drag.moved = true;
    setPose(c, { x, y });
    $('guideX').hidden = x !== 0.5;
    $('guideY').hidden = y !== 0.5;
  } else if (mode === 'scale') {
    setPose(c, { scale: clamp((orig.scale * Math.hypot(p.x - cx, p.y - cy)) / dist, 0.05, 8) });
  } else {
    let deg = Math.round((Math.atan2(p.y - cy, p.x - cx) * 180) / Math.PI + 90);
    if (deg > 180) deg -= 360;
    const near = Math.round(deg / 45) * 45;
    setPose(c, { rot: Math.abs(deg - near) < 4 ? near : deg });
  }
  touch();
});
function end() {
  if (!drag) return;
  drag = null;
  $('guideX').hidden = $('guideY').hidden = true;
  commit();
  select('overlay', S.sel?.id); // refresh the inspector values
}
viewport.addEventListener('pointerup', end);
viewport.addEventListener('pointercancel', end);

new ResizeObserver(fitStage).observe(viewport.parentElement);
on('frame', placeBox);
on('select', placeBox);
on('play', placeBox);
