// Project model, layout maths and undo history.

export const uid = () => Math.random().toString(36).slice(2, 11);
export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const MIN_LEN = 0.1;

const bus = new EventTarget();
export const on = (name, fn) => bus.addEventListener(name, (e) => fn(e.detail));
export const emit = (name, detail) => bus.dispatchEvent(new CustomEvent(name, { detail }));

export const blankProject = () => ({
  id: uid(), name: 'Adsız proje', aspect: '16:9', bg: '#000000', main: [], overlays: [], audio: [], anims: [],
});
export const blankAnim = (name) => ({ id: uid(), name, dur: 5, clear: true, bg: '#15181b', layers: [] });

/** id -> { id, name, kind, duration, w, h, blob, url, img, thumbs, peaks } */
export const media = new Map();

export const S = {
  project: blankProject(),
  animId: null, // the animation being edited; null while editing the video
  sel: null, // { kind: 'main' | 'overlay' | 'audio' | 'trans', id, key } where key is the time of a selected keyframe
  time: 0,
  zoom: 40, // px per second
  playing: false,
  exporting: false,
};

export const findAnim = (id) => S.project.anims.find((a) => a.id === id);
export const activeAnim = () => (S.animId ? findAnim(S.animId) : undefined);

const AUDIO_DEFAULTS = { volume: 1, muted: false, fadeIn: 0, fadeOut: 0, bass: 0, treble: 0 };
const PICTURE_DEFAULTS = { bright: 1, contrast: 1, sat: 1, cropL: 0, cropR: 0, cropT: 0, cropB: 0, flip: false, hue: 0, blur: 0 };
/** Image layers only; see picture.js. Outline width is a percentage of the short side. */
const IMAGE_DEFAULTS = {
  cutout: false, cutColor: '#ffffff', cutRange: 0.12, cutAll: false, stroke: 0, strokeColor: '#ffffff', shadow: false, pixel: false,
};
const OVERLAY_DEFAULTS = {
  lane: 0, x: 0.5, y: 0.5, scale: 1, rot: 0, opacity: 1,
  animIn: 'fade', animOut: 'fade', animInDur: 0.4, animOutDur: 0.4, loop: 'none',
  react: 'none', reactPower: 1, reactTo: 'music', bpm: 120,
};

const srcRange = (m) => ({ in: 0, out: m.kind === 'image' ? 4 : m.duration, speed: 1 });

export const makeMain = (m) => ({
  id: uid(), type: m.kind, mediaId: m.id, ...srcRange(m), ...AUDIO_DEFAULTS, ...PICTURE_DEFAULTS,
  fit: 'contain', zoom: 1, panX: 0, panY: 0, motion: 'none', trans: null,
});
export const makeOverlay = (m, start) => ({
  id: uid(), type: m.kind, mediaId: m.id, start, ...srcRange(m), ...AUDIO_DEFAULTS, ...PICTURE_DEFAULTS,
  ...OVERLAY_DEFAULTS, radius: 0, ...(m.kind === 'image' && IMAGE_DEFAULTS),
});
const TEXT_DEFAULTS = { split: 'none', counter: false, countFrom: 0, countTo: 10, countDur: 2 };
export const makeText = (start, preset = {}) => ({
  id: uid(), type: 'text', start, in: 0, out: 3, speed: 1, ...OVERLAY_DEFAULTS,
  text: 'Yazı', font: 'Segoe UI', size: 90, color: '#ffffff', bold: true, italic: false, align: 'center',
  stroke: 0, strokeColor: '#000000', shadow: true, box: false, boxColor: '#000000', ...TEXT_DEFAULTS, ...preset,
});
/** sw, sh and stroke are in units of a frame whose short side is 1080. */
export const makeShape = (start, preset = {}) => ({
  id: uid(), type: 'shape', start, in: 0, out: 3, speed: 1, ...OVERLAY_DEFAULTS, animIn: 'draw',
  shape: 'rect', sw: 400, sh: 250, filled: true, color: '#f4b73f', stroke: 0, strokeColor: '#ffffff',
  corner: 0, shadow: false, ...preset,
});
/** size is in the same units; power multiplies the speed, and repeat is seconds between bursts (0: once). */
export const makeParticles = (start, preset = {}) => ({
  id: uid(), type: 'particles', start, in: 0, out: 4, speed: 1, ...OVERLAY_DEFAULTS, animIn: 'none',
  effect: 'confetti', count: 120, size: 20, power: 1, repeat: 0, seed: 1, palette: 'party', color: '#ffd23f', ...preset,
});
export const makeAnimClip = (anim, start) => ({
  id: uid(), type: 'anim', animId: anim.id, start, in: 0, out: anim.dur, speed: 1, ...OVERLAY_DEFAULTS,
  animIn: 'none', animOut: 'none',
});
export const makeAudio = (m, start) => ({
  id: uid(), type: 'audio', mediaId: m.id, start, lane: 0, ...srcRange(m), ...AUDIO_DEFAULTS,
});

export const clipLen = (c) => (c.out - c.in) / (c.speed || 1);
/** Still clips (text, shape, particles, image) have no source duration to run out of. */
export const isStill = (c) => ['text', 'shape', 'particles', 'image'].includes(c.type);
export const srcDuration = (c) => (isStill(c) ? Infinity
  : (c.type === 'anim' ? findAnim(c.animId)?.dur : media.get(c.mediaId)?.duration) ?? c.out);

/** Main track is magnetic: start times follow from order, and transitions overlap neighbours. */
export function layout(list = listOf('main')) {
  const out = [];
  let end = 0;
  let prevLen = 0;
  list.forEach((clip, i) => {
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
  ...layout(), ...listOf('overlay').map(free('overlay')), ...listOf('audio').map(free('audio')),
];
export const duration = () => activeAnim()?.dur ?? allItems().reduce((m, i) => Math.max(m, i.end), 0);

/** The clips on the timeline: the video's, or the layers of the animation being edited. */
export const listOf = (kind) => {
  const a = activeAnim();
  if (a) return kind === 'overlay' ? a.layers : [];
  return { main: S.project.main, trans: S.project.main, overlay: S.project.overlays, audio: S.project.audio }[kind];
};
export const allClips = (p = S.project) => [...p.main, ...p.overlays, ...p.audio, ...p.anims.flatMap((a) => a.layers)];
export const findClip = (sel) => (sel ? listOf(sel.kind).find((c) => c.id === sel.id) : undefined);

export function select(kind, id, key) {
  S.sel = kind ? { kind, id, key } : null;
  emit('select');
}

/* ---------- lanes ---------- */

const overlaps = (a, b) => a.start < b.start + clipLen(b) - 1e-3 && b.start < a.start + clipLen(a) - 1e-3;

/** Move `clip` to the nearest higher lane with room, then drop empty lanes. */
export function settleLane(kind, clip, list = listOf(kind)) {
  while (list.some((o) => o !== clip && o.lane === clip.lane && overlaps(o, clip))) clip.lane++;
  compactLanes(kind, list);
}
export function compactLanes(kind, list = listOf(kind)) {
  const used = [...new Set(list.map((c) => c.lane))].sort((a, b) => a - b);
  list.forEach((c) => { c.lane = used.indexOf(c.lane); });
}
export const laneCount = (kind) => Math.max(1, ...listOf(kind).map((c) => c.lane + 1));

/* ---------- history ---------- */

let past = []; // { snap, animId }: the project, and the view the change was made in
let cursor = -1;

/** Something changed on screen but the gesture is not finished yet. */
export const touch = () => emit('change');

export function commit() {
  const snap = JSON.stringify(S.project);
  if (snap !== past[cursor]?.snap) {
    past = past.slice(0, cursor + 1);
    past.push({ snap, animId: S.animId });
    if (past.length > 100) past.shift();
    cursor = past.length - 1;
    emit('dirty');
  }
  emit('change');
}
export function resetHistory() {
  past = [{ snap: JSON.stringify(S.project), animId: null }];
  cursor = 0;
}
export const canUndo = () => cursor > 0;
export const canRedo = () => cursor < past.length - 1;
export function timeTravel(step) {
  if (!past[cursor + step]) return;
  const { animId } = past[step < 0 ? cursor : cursor + step];
  cursor += step;
  S.project = JSON.parse(past[cursor].snap);
  dropOrphans();
  const view = findAnim(animId) ? animId : null;
  const moved = view !== S.animId;
  S.animId = view;
  if (!findClip(S.sel)) S.sel = null; else delete S.sel.key;
  emit('dirty');
  if (moved) emit('mode');
  emit('change');
  emit('select');
}
/** Remove clips whose media or animation is no longer in the library. Returns how many went. */
export function dropOrphans() {
  const ok = (c) => ['text', 'shape', 'particles'].includes(c.type) || (c.type === 'anim' ? findAnim(c.animId) : media.has(c.mediaId));
  const p = S.project;
  const count = () => allClips(p).length;
  const before = count();
  p.main = p.main.filter(ok);
  p.overlays = p.overlays.filter(ok);
  p.audio = p.audio.filter(ok);
  for (const a of p.anims) a.layers = a.layers.filter(ok);
  return before - count();
}

/** Fill in fields that projects saved by older versions lack. */
export function upgrade(project) {
  for (const c of allClips(project)) {
    if (c.type === 'text') for (const [k, v] of Object.entries(TEXT_DEFAULTS)) c[k] ??= v;
    if ('x' in c) for (const k of ['react', 'reactPower', 'reactTo', 'bpm']) c[k] ??= OVERLAY_DEFAULTS[k];
    if ('bright' in c) for (const k of ['hue', 'blur']) c[k] ??= 0;
    if ('x' in c && c.type === 'image') for (const [k, v] of Object.entries(IMAGE_DEFAULTS)) c[k] ??= v;
  }
}

/* ---------- edits ---------- */

/** Put a new clip on top. Stills in an animation last until its end. */
export function addOverlay(c) {
  const a = activeAnim();
  if (a) {
    if (a.dur - c.start < 0.5) c.start = 0;
    if (isStill(c)) c.out = c.in + a.dur - c.start;
    if (a.layers.length) c.lane = laneCount('overlay');
  }
  listOf('overlay').push(c);
  settleLane('overlay', c);
  select('overlay', c.id);
  commit();
}

/** Shapes that a picture can take the place of. */
export const canHoldPicture = (c) => c.type === 'image' || ['rect', 'ellipse', 'star'].includes(c.shape);

/** Show another picture in a layer. Place, movement and timing stay; `frame` is the frame size in 1080 units. */
export function replacePicture(c, m, [W, H]) {
  if (c.type === 'image') {
    Object.assign(c, { mediaId: m.id, cropL: 0, cropR: 0, cropT: 0, cropB: 0 });
    if ('cutout' in c) c.cutout = false; // the colour belonged to the old picture
    return;
  }
  const old = { ...c };
  const next = makeOverlay(m, c.start);
  for (const k of Object.keys(next)) if (k in OVERLAY_DEFAULTS || ['id', 'in', 'out', 'shadow', 'strokeColor'].includes(k)) next[k] = old[k];
  if (old.stroke) next.stroke = Math.min(15, Math.round((old.stroke / Math.min(old.sw, old.sh)) * 200) / 2);
  if (next.animIn === 'draw') next.animIn = 'pop';
  if (next.animOut === 'draw') next.animOut = 'fade';
  if (old.shape !== 'star') { // fill the outline of the shape
    const spare = 1 - (old.sw / old.sh) / (m.w / m.h);
    if (spare > 0) next.cropL = next.cropR = Math.min(0.48, spare / 2);
    else next.cropT = next.cropB = Math.min(0.48, (1 - (m.w / m.h) / (old.sw / old.sh)) / 2);
    next.radius = old.shape === 'ellipse' ? 50 : old.corner;
  }
  // Pictures are half the frame at scale 1; see drawOverlay.
  const unit = Math.min((W * 0.5) / m.w, (H * 0.5) / m.h);
  const fit = Math.min(old.sw / (m.w * (1 - next.cropL * 2) * unit), old.sh / (m.h * (1 - next.cropT * 2) * unit));
  next.scale *= fit;
  if (old.keys) next.keys = old.keys.map(({ color, ...k }) => ({ ...k, scale: k.scale * fit }));
  for (const k of Object.keys(c)) delete c[k];
  Object.assign(c, next);
}

/** After an animation went from `old` seconds to its present length: untrimmed clips follow, others are cut. */
export function fitAnimClips(anim, old) {
  for (const c of S.project.overlays.filter((o) => o.animId === anim.id)) {
    if (c.out > anim.dur || Math.abs(c.out - old) < 1e-3) c.out = anim.dur;
    c.in = Math.min(c.in, Math.max(0, c.out - MIN_LEN * c.speed));
    settleLane('overlay', c, S.project.overlays);
  }
}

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
  right.in = point; // stills too: counters and particles carry on from there
  if (kind === 'main') right.trans = null; else right.start = t;
  right.keys?.forEach((k) => { k.t -= t - start; });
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
  if (S.animId) { // side by side, not one after the other
    for (const o of [copy, ...(copy.keys ?? [])]) { o.x += 0.03; o.y += 0.03; }
    copy.lane = laneCount(kind);
  } else if (kind !== 'main') copy.start += clipLen(clip);
  if (kind !== 'main') settleLane(kind, copy);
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
