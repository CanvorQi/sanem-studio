// Project model, layout maths and undo history.

export const uid = () => Math.random().toString(36).slice(2, 11);
export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const MIN_LEN = 0.1;

const bus = new EventTarget();
export const on = (name, fn) => bus.addEventListener(name, (e) => fn(e.detail));
export const emit = (name, detail) => bus.dispatchEvent(new CustomEvent(name, { detail }));

export const blankProject = () => ({
  id: uid(), name: 'Adsız proje', aspect: '16:9', bg: '#000000', main: [], overlays: [], audio: [],
});

/** id -> { id, name, kind, duration, w, h, blob, url, img, thumbs, peaks } */
export const media = new Map();

export const S = {
  project: blankProject(),
  sel: null, // { kind: 'main' | 'overlay' | 'audio' | 'trans', id }
  time: 0,
  zoom: 40, // px per second
  playing: false,
  exporting: false,
};

const AUDIO_DEFAULTS = { volume: 1, muted: false, fadeIn: 0, fadeOut: 0, bass: 0, treble: 0 };
const PICTURE_DEFAULTS = { bright: 1, contrast: 1, sat: 1, cropL: 0, cropR: 0, cropT: 0, cropB: 0, flip: false };
const OVERLAY_DEFAULTS = {
  lane: 0, x: 0.5, y: 0.5, scale: 1, rot: 0, opacity: 1,
  animIn: 'fade', animOut: 'fade', animInDur: 0.4, animOutDur: 0.4, loop: 'none',
};

const srcRange = (m) => ({ in: 0, out: m.kind === 'image' ? 4 : m.duration, speed: 1 });

export const makeMain = (m) => ({
  id: uid(), type: m.kind, mediaId: m.id, ...srcRange(m), ...AUDIO_DEFAULTS, ...PICTURE_DEFAULTS,
  fit: 'contain', zoom: 1, panX: 0, panY: 0, motion: 'none', trans: null,
});
export const makeOverlay = (m, start) => ({
  id: uid(), type: m.kind, mediaId: m.id, start, ...srcRange(m), ...AUDIO_DEFAULTS, ...PICTURE_DEFAULTS,
  ...OVERLAY_DEFAULTS, radius: 0,
});
export const makeText = (start, preset = {}) => ({
  id: uid(), type: 'text', start, in: 0, out: 3, speed: 1, ...OVERLAY_DEFAULTS,
  text: 'Yazı', font: 'Segoe UI', size: 90, color: '#ffffff', bold: true, italic: false, align: 'center',
  stroke: 0, strokeColor: '#000000', shadow: true, box: false, boxColor: '#000000', ...preset,
});
export const makeAudio = (m, start) => ({
  id: uid(), type: 'audio', mediaId: m.id, start, lane: 0, ...srcRange(m), ...AUDIO_DEFAULTS,
});

export const clipLen = (c) => (c.out - c.in) / (c.speed || 1);
/** Still clips (text, image) have no source duration to run out of. */
export const isStill = (c) => c.type === 'text' || c.type === 'image';
export const srcDuration = (c) => (isStill(c) ? Infinity : media.get(c.mediaId)?.duration ?? c.out);

/** Main track is magnetic: start times follow from order, and transitions overlap neighbours. */
export function layout() {
  const out = [];
  let end = 0;
  let prevLen = 0;
  S.project.main.forEach((clip, i) => {
    const len = clipLen(clip);
    // Half of each neighbour at most, so never more than two clips overlap.
    const trans = i && clip.trans ? Math.min(clip.trans.dur, len / 2, prevLen / 2) : 0;
    const start = i ? end - trans : 0;
    end = start + len;
    prevLen = len;
    out.push({ clip, start, end, trans, transOut: 0, kind: 'main' });
    if (i) out[i - 1].transOut = trans;
  });
  return out;
}

const free = (kind) => (clip) => ({ clip, start: clip.start, end: clip.start + clipLen(clip), trans: 0, transOut: 0, kind });
export const allItems = () => [
  ...layout(), ...S.project.overlays.map(free('overlay')), ...S.project.audio.map(free('audio')),
];
export const duration = () => allItems().reduce((m, i) => Math.max(m, i.end), 0);

export const listOf = (kind) =>
  ({ main: S.project.main, trans: S.project.main, overlay: S.project.overlays, audio: S.project.audio })[kind];
export const findClip = (sel) => (sel ? listOf(sel.kind).find((c) => c.id === sel.id) : undefined);

export function select(kind, id) {
  S.sel = kind ? { kind, id } : null;
  emit('select');
}

/* ---------- lanes ---------- */

const overlaps = (a, b) => a.start < b.start + clipLen(b) - 1e-3 && b.start < a.start + clipLen(a) - 1e-3;

/** Move `clip` to the nearest higher lane with room, then drop empty lanes. */
export function settleLane(kind, clip) {
  const list = listOf(kind);
  while (list.some((o) => o !== clip && o.lane === clip.lane && overlaps(o, clip))) clip.lane++;
  compactLanes(kind);
}
export function compactLanes(kind) {
  const list = listOf(kind);
  const used = [...new Set(list.map((c) => c.lane))].sort((a, b) => a - b);
  list.forEach((c) => { c.lane = used.indexOf(c.lane); });
}
export const laneCount = (kind) => Math.max(1, ...listOf(kind).map((c) => c.lane + 1));

/* ---------- history ---------- */

let past = [];
let cursor = -1;

/** Something changed on screen but the gesture is not finished yet. */
export const touch = () => emit('change');

export function commit() {
  const snap = JSON.stringify(S.project);
  if (snap !== past[cursor]) {
    past = past.slice(0, cursor + 1);
    past.push(snap);
    if (past.length > 100) past.shift();
    cursor = past.length - 1;
    emit('dirty');
  }
  emit('change');
}
export function resetHistory() {
  past = [JSON.stringify(S.project)];
  cursor = 0;
}
export const canUndo = () => cursor > 0;
export const canRedo = () => cursor < past.length - 1;
export function timeTravel(step) {
  if (!past[cursor + step]) return;
  cursor += step;
  S.project = JSON.parse(past[cursor]);
  dropOrphans();
  if (!findClip(S.sel)) S.sel = null;
  emit('dirty');
  emit('change');
  emit('select');
}
/** Remove clips whose media is no longer in the library. Returns how many went. */
export function dropOrphans() {
  const ok = (c) => c.type === 'text' || media.has(c.mediaId);
  const p = S.project;
  const count = () => p.main.length + p.overlays.length + p.audio.length;
  const before = count();
  p.main = p.main.filter(ok);
  p.overlays = p.overlays.filter(ok);
  p.audio = p.audio.filter(ok);
  return before - count();
}

/* ---------- edits ---------- */

export function splitAt(t) {
  const items = allItems();
  const hit = (i) => t > i.start + MIN_LEN && t < i.end - MIN_LEN;
  const item = items.find((i) => i.clip.id === S.sel?.id && hit(i)) || items.find((i) => i.kind === 'main' && hit(i));
  if (!item) return false;
  const { clip, start, kind } = item;
  const list = listOf(kind);
  const right = structuredClone(clip);
  right.id = uid();
  const point = clip.in + (t - start) * clip.speed;
  clip.out = point;
  if (isStill(clip)) { right.out -= point; right.in = 0; } else right.in = point;
  if (kind === 'main') right.trans = null; else right.start = t;
  if ('fadeOut' in clip) { clip.fadeOut = 0; right.fadeIn = 0; }
  if ('animOut' in clip) { clip.animOut = 'none'; right.animIn = 'none'; }
  list.splice(list.indexOf(clip) + 1, 0, right);
  select(kind, right.id);
  commit();
  return true;
}

export function removeSelected() {
  const clip = findClip(S.sel);
  if (!clip) return;
  const { kind } = S.sel;
  if (kind === 'trans') clip.trans = null;
  else {
    const list = listOf(kind);
    list.splice(list.indexOf(clip), 1);
    if (kind !== 'main') compactLanes(kind);
  }
  select(null);
  commit();
}

export function duplicateSelected() {
  const clip = findClip(S.sel);
  if (!clip || S.sel.kind === 'trans') return;
  const { kind } = S.sel;
  const copy = { ...structuredClone(clip), id: uid() };
  const list = listOf(kind);
  list.splice(list.indexOf(clip) + 1, 0, copy);
  if (kind !== 'main') { copy.start += clipLen(clip); settleLane(kind, copy); }
  select(kind, copy.id);
  commit();
}

export function detachAudio(clip) {
  const item = allItems().find((i) => i.clip === clip);
  const a = makeAudio(media.get(clip.mediaId), item.start);
  for (const k of ['in', 'out', 'speed', 'volume', 'fadeIn', 'fadeOut', 'bass', 'treble']) a[k] = clip[k];
  S.project.audio.push(a);
  settleLane('audio', a);
  clip.muted = true;
  select('audio', a.id);
  commit();
}
