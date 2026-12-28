// Playback clock, media element pool, audio graph and frame rendering.
import { S, media, emit, on, clamp, layout, allItems, duration, clipLen } from './state.js';
import { TRANSITIONS, overlayState } from './effects.js';

export const canvas = document.getElementById('screen');
const ctx = canvas.getContext('2d', { alpha: false });

export const ASPECTS = { '16:9': 16 / 9, '9:16': 9 / 16, '1:1': 1, '4:5': 4 / 5, '21:9': 21 / 9 };
/** `short` is the length of the short side, so 1080 means 1080p in any aspect. */
export function frameSize(short) {
  const a = ASPECTS[S.project.aspect];
  const even = (n) => Math.round(n / 2) * 2;
  return a >= 1 ? [even(short * a), short] : [short, even(short / a)];
}

const scratch = () => { const c = document.createElement('canvas'); return { c, x: c.getContext('2d') }; };
const bufA = scratch();
const bufB = scratch();
const tiny = scratch();

export function setSize(short) {
  const [w, h] = frameSize(short);
  for (const c of [canvas, bufA.c, bufB.c]) {
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
  }
  invalidate();
}

/* ---------- audio graph ---------- */

let ac;
let master;
let monitor;
let tap;

export function ensureAudio() {
  if (!ac) {
    ac = new AudioContext({ latencyHint: 'interactive' });
    master = ac.createDynamicsCompressor(); // limiter: stacked tracks must not clip
    master.threshold.value = -2;
    master.knee.value = 0;
    master.ratio.value = 20;
    master.attack.value = 0.002;
    monitor = ac.createGain();
    tap = ac.createMediaStreamDestination();
    master.connect(monitor).connect(ac.destination);
    master.connect(tap);
  }
  return ac.resume();
}
export const audioTrack = () => tap.stream.getAudioTracks()[0];
export const setMonitor = (audible) => { monitor.gain.value = audible ? 1 : 0; };

/* ---------- media element pool: one element per clip near the playhead ---------- */

const players = new Map(); // clip id -> { el, mediaId, nodes, started }

function getPlayer(clip) {
  let p = players.get(clip.id);
  if (!p) {
    const m = media.get(clip.mediaId);
    const el = document.createElement(m.kind);
    el.preload = 'auto';
    el.playsInline = true;
    el.src = m.url;
    el.addEventListener('seeked', invalidate);
    el.addEventListener('loadeddata', invalidate);
    p = { el, mediaId: m.id, nodes: null, started: false };
    players.set(clip.id, p);
  }
  return p;
}
function wire(p) {
  if (p.nodes || !ac) return;
  const src = ac.createMediaElementSource(p.el);
  const bass = new BiquadFilterNode(ac, { type: 'lowshelf', frequency: 200 });
  const treble = new BiquadFilterNode(ac, { type: 'highshelf', frequency: 4000 });
  const gain = new GainNode(ac, { gain: 0 });
  src.connect(bass).connect(treble).connect(gain).connect(master);
  p.nodes = { src, bass, treble, gain };
}
function drop(id) {
  const { el, nodes } = players.get(id);
  el.pause();
  if (nodes) { nodes.src.disconnect(); nodes.gain.disconnect(); }
  el.removeAttribute('src');
  el.load();
  players.delete(id);
}
export const dropAllPlayers = () => [...players.keys()].forEach(drop);

/** Volume at time t including fades and the cross-fade under a transition. */
function level(item, t) {
  const { clip: c, start, end, trans, transOut } = item;
  if (c.muted) return 0;
  let v = c.volume;
  if (c.fadeIn > 0) v *= clamp((t - start) / c.fadeIn, 0, 1);
  if (c.fadeOut > 0) v *= clamp((end - t) / c.fadeOut, 0, 1);
  if (trans) v *= clamp((t - start) / trans, 0, 1);
  if (transOut) v *= clamp((end - t) / transOut, 0, 1);
  return v;
}

const LOOKAHEAD = 2.5;
const timed = (i) => i.clip.mediaId && media.get(i.clip.mediaId)?.kind !== 'image';

function sync(items, t, running) {
  const keep = new Set();
  for (const item of items) {
    const { clip: c, start, end } = item;
    if (!timed(item) || t < start - LOOKAHEAD || t > end + 0.3) continue;
    keep.add(c.id);
    const p = getPlayer(c);
    const { el } = p;
    const active = t >= start && t < end;
    const limit = (media.get(c.mediaId)?.duration ?? c.out) - 0.03;
    const want = clamp(active ? c.in + (t - start) * c.speed : c.in, 0, limit);
    const drift = Math.abs(el.currentTime - want);

    if (active && running && want < limit) {
      wire(p);
      if (el.playbackRate !== c.speed) el.playbackRate = c.speed;
      // Generous once running: small offsets are inaudible, a corrective seek is not.
      if (!el.seeking && drift > (p.started ? 0.25 : 0.05)) el.currentTime = want;
      p.started = true;
      if (el.paused) el.play().catch(() => {});
      const now = ac.currentTime;
      p.nodes.gain.gain.setTargetAtTime(level(item, t), now, 0.01);
      p.nodes.bass.gain.setTargetAtTime(c.bass, now, 0.02);
      p.nodes.treble.gain.setTargetAtTime(c.treble, now, 0.02);
      continue;
    }
    if (!el.paused) el.pause();
    if (active && S.playing && p.started) continue; // buffering: hold position
    p.started = false;
    if ((active || t < start) && !el.seeking && drift > 0.01) el.currentTime = want;
  }
  for (const id of players.keys()) if (!keep.has(id)) drop(id);
}

function buffering(items, t) {
  return items.some((i) => {
    if (!timed(i) || t < i.start || t >= i.end) return false;
    const p = players.get(i.clip.id);
    if (!p) return true;
    const nearEnd = i.clip.in + (t - i.start) * i.clip.speed > media.get(i.clip.mediaId).duration - 0.25;
    return !nearEnd && !p.el.error && (p.el.seeking || p.el.readyState < 3);
  });
}
export const isReady = () => !buffering(allItems(), S.time);

/* ---------- clock ---------- */

let dirty = true;
let last = 0;
let stalledFor = 0;
let onStall = null;
export const invalidate = () => { dirty = true; };
export const setStallHook = (fn) => { onStall = fn; };

const MAX_STALL = 5; // then carry on rather than hang on a broken file
const visibleTime = () => clamp(S.time, 0, Math.max(0, duration() - 0.001));

function tick(now) {
  requestAnimationFrame(tick);
  const dt = Math.min(0.25, (now - last) / 1000);
  last = now;
  if (S.playing) {
    const items = allItems();
    const stalled = stalledFor < MAX_STALL && buffering(items, S.time);
    stalledFor = stalled ? stalledFor + dt : 0;
    onStall?.(stalled);
    if (!stalled) S.time += dt;
    const end = duration();
    if (S.time >= end) {
      S.time = end;
      pause();
      emit('ended');
    } else sync(items, S.time, !stalled);
    render();
    emit('time');
  } else if (dirty) {
    dirty = false;
    sync(allItems(), visibleTime(), false);
    render();
  }
}
requestAnimationFrame(tick);
on('change', invalidate);

export async function play() {
  if (S.playing || !duration()) return;
  await ensureAudio();
  if (S.time >= duration() - 0.02) S.time = 0;
  stalledFor = 0;
  S.playing = true;
  emit('play');
}
export function pause() {
  if (!S.playing) return;
  S.playing = false;
  for (const { el } of players.values()) el.pause();
  invalidate();
  emit('play');
}
/** Stop media without leaving play mode (tab hidden while exporting). */
export const holdMedia = () => { for (const { el } of players.values()) el.pause(); };
export function seek(t) {
  S.time = clamp(t, 0, duration());
  for (const p of players.values()) p.started = false;
  invalidate();
  emit('time');
}

/* ---------- drawing ---------- */

function sourceOf(c) {
  const m = media.get(c.mediaId);
  if (!m) return null;
  if (m.kind === 'image') return { src: m.img, w: m.w, h: m.h };
  const el = players.get(c.id)?.el;
  return el && el.readyState >= 2 ? { src: el, w: m.w, h: m.h } : null;
}
function cropped(c, { src, w, h }) {
  const sx = c.cropL * w;
  const sy = c.cropT * h;
  return { src, sx, sy, sw: Math.max(1, w - sx - c.cropR * w), sh: Math.max(1, h - sy - c.cropB * h) };
}
const colourFilter = (c) =>
  c.bright === 1 && c.contrast === 1 && c.sat === 1
    ? 'none' : `brightness(${c.bright}) contrast(${c.contrast}) saturate(${c.sat})`;

function drawMain(g, W, H, { clip: c, start }, t) {
  g.fillStyle = S.project.bg;
  g.fillRect(0, 0, W, H);
  const source = sourceOf(c);
  if (!source) return;
  const { src, sx, sy, sw, sh } = cropped(c, source);
  if (c.fit === 'blur') {
    // Blur by scaling through a tiny canvas; works where ctx.filter does not.
    tiny.c.width = 32;
    tiny.c.height = Math.max(4, Math.round((32 * H) / W));
    const k = Math.max(tiny.c.width / sw, tiny.c.height / sh);
    tiny.x.drawImage(src, sx, sy, sw, sh, (tiny.c.width - sw * k) / 2, (tiny.c.height - sh * k) / 2, sw * k, sh * k);
    g.save();
    g.imageSmoothingQuality = 'high';
    g.drawImage(tiny.c, 0, 0, W, H);
    g.fillStyle = 'rgba(0,0,0,.35)';
    g.fillRect(0, 0, W, H);
    g.restore();
  }
  let k = (c.fit === 'cover' ? Math.max : Math.min)(W / sw, H / sh) * c.zoom;
  const p = clamp((t - start) / clipLen(c), 0, 1);
  if (c.motion === 'in') k *= 1 + 0.2 * p;
  if (c.motion === 'out') k *= 1.2 - 0.2 * p;
  g.save();
  g.filter = colourFilter(c);
  g.translate(W / 2 + c.panX * W, H / 2 + c.panY * H);
  if (c.flip) g.scale(-1, 1);
  g.drawImage(src, sx, sy, sw, sh, (-sw * k) / 2, (-sh * k) / 2, sw * k, sh * k);
  g.restore();
}

/** On-screen boxes of the overlays in the last frame, for hit testing. */
export let boxes = [];

const textFont = (c, px) => `${c.italic ? 'italic ' : ''}${c.bold ? '700' : '400'} ${px}px "${c.font}", system-ui, sans-serif`;

function measureText(c, unit) {
  const px = c.size * unit * c.scale;
  const lines = c.text.split('\n');
  ctx.font = textFont(c, px);
  const widths = lines.map((l) => ctx.measureText(l).width);
  const pad = c.box ? px * 0.35 : px * 0.1;
  const lh = px * 1.18;
  return { px, lines, widths, lh, pad, w: Math.max(px * 0.4, ...widths) + pad * 2, h: lines.length * lh + pad * (c.box ? 1.2 : 2) };
}

function drawText(c, m, chars) {
  const { px, lines, widths, lh, pad, w, h } = m;
  if (c.box) {
    ctx.fillStyle = c.boxColor;
    ctx.beginPath();
    ctx.roundRect(-w / 2, -h / 2, w, h, px * 0.18);
    ctx.fill();
  }
  ctx.font = textFont(c, px);
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  let left = Math.ceil(c.text.length * chars);
  lines.forEach((line, i) => {
    const shown = chars < 1 ? line.slice(0, Math.max(0, left)) : line;
    left -= line.length + 1;
    const x = c.align === 'left' ? -w / 2 + pad : c.align === 'right' ? w / 2 - pad - widths[i] : -widths[i] / 2;
    const y = (i - (lines.length - 1) / 2) * lh;
    if (c.shadow) {
      ctx.shadowColor = 'rgba(0,0,0,.65)';
      ctx.shadowBlur = px * 0.12;
      ctx.shadowOffsetY = px * 0.05;
    }
    if (c.stroke) {
      ctx.strokeStyle = c.strokeColor;
      ctx.lineWidth = (px * c.stroke) / 100;
      ctx.strokeText(shown, x, y);
      ctx.shadowColor = 'transparent';
    }
    ctx.fillStyle = c.color;
    ctx.fillText(shown, x, y);
  });
}

function drawOverlay(c, W, H, t) {
  const start = c.start;
  const end = start + clipLen(c);
  let w;
  let h;
  let text;
  let pic;
  if (c.type === 'text') {
    text = measureText(c, Math.min(W, H) / 1080);
    ({ w, h } = text);
  } else {
    const m = media.get(c.mediaId);
    if (!m) return;
    pic = cropped(c, { src: null, w: m.w, h: m.h });
    const k = Math.min((W * 0.5) / m.w, (H * 0.5) / m.h) * c.scale;
    w = pic.sw * k;
    h = pic.sh * k;
  }
  boxes.push({ id: c.id, cx: c.x * W, cy: c.y * H, w, h, rot: c.rot });
  const s = overlayState(c, start, end, t);
  const source = pic && sourceOf(c);
  if (pic && !source) return;
  ctx.save();
  ctx.globalAlpha = clamp(c.opacity * s.alpha, 0, 1);
  ctx.translate((c.x + s.dx) * W, (c.y + s.dy) * H);
  ctx.rotate((c.rot * Math.PI) / 180 + s.rot);
  ctx.scale(s.scale, s.scale);
  if (text) drawText(c, text, s.chars);
  else {
    if (c.radius) {
      ctx.beginPath();
      ctx.roundRect(-w / 2, -h / 2, w, h, (Math.min(w, h) * c.radius) / 100);
      ctx.clip();
    }
    ctx.filter = colourFilter(c);
    if (c.flip) ctx.scale(-1, 1);
    ctx.drawImage(source.src, pic.sx, pic.sy, pic.sw, pic.sh, -w / 2, -h / 2, w, h);
  }
  ctx.restore();
}

function render() {
  const { width: W, height: H } = canvas;
  const t = visibleTime();
  const live = layout().filter((i) => t >= i.start && t < i.end);
  boxes = [];
  if (live.length > 1) {
    const [a, b] = live;
    drawMain(bufA.x, W, H, a, t);
    drawMain(bufB.x, W, H, b, t);
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, W, H);
    TRANSITIONS[b.clip.trans.type].draw(ctx, W, H, clamp((t - b.start) / b.trans, 0, 1), bufA.c, bufB.c);
  } else if (live.length) drawMain(ctx, W, H, live[0], t);
  else {
    ctx.fillStyle = S.project.bg;
    ctx.fillRect(0, 0, W, H);
  }
  S.project.overlays
    .filter((c) => t >= c.start && t < c.start + clipLen(c))
    .sort((a, b) => a.lane - b.lane)
    .forEach((c) => drawOverlay(c, W, H, t));
  emit('frame');
}
