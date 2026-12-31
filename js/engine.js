// Playback clock, media element pool, audio graph and frame rendering.
import { S, media, emit, on, clamp, layout, allItems, duration, clipLen, activeAnim, findAnim } from './state.js';
import { TRANSITIONS, overlayState, pieceState, REACTS } from './effects.js';
import { drawShape } from './shapes.js';
import { beatAt, barLevels, projectTime, followsMusic } from './beat.js';
import { isStyled, styledPicture } from './picture.js';
import { drawParticles, BOX } from './particles.js';
import { hasKeys, poseAt } from './keys.js';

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
const nested = scratch();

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

/** Stacked tracks must not clip. */
export const createLimiter = (ctx) => new DynamicsCompressorNode(ctx, { threshold: -2, knee: 0, ratio: 20, attack: 0.002 });
export function createStrip(ctx, src, out) {
  const bass = new BiquadFilterNode(ctx, { type: 'lowshelf', frequency: 200 });
  const treble = new BiquadFilterNode(ctx, { type: 'highshelf', frequency: 4000 });
  const gain = new GainNode(ctx, { gain: 0 });
  src.connect(bass).connect(treble).connect(gain).connect(out);
  return { src, bass, treble, gain };
}

export function ensureAudio() {
  if (!ac) {
    ac = new AudioContext({ latencyHint: 'interactive' });
    master = createLimiter(ac);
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
  p.nodes = createStrip(ac, ac.createMediaElementSource(p.el), master);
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
export function level(item, t) {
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
    const items = playedItems();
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
  } else if (dirty && !offline) {
    dirty = false;
    sync(playedItems(), visibleTime(), false);
    render();
  }
}
requestAnimationFrame(tick);
on('change', invalidate);
on('media', invalidate);
on('fonts', invalidate);

/** What is heard: while an animation that follows the music is open, the music it will have in the video. */
function playedItems() {
  const items = allItems();
  const anim = activeAnim();
  if (!anim || S.exporting || !anim.layers.some(followsMusic)) return items;
  const shift = projectTime(anim, 0);
  if (Math.abs(projectTime(anim, 1) - shift - 1) > 1e-6) return items; // used at another speed: would not line up
  return [...items, ...S.project.audio.map((clip) => ({
    clip, start: clip.start - shift, end: clip.start - shift + clipLen(clip), trans: 0, transOut: 0, kind: 'audio',
  }))];
}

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

/* ---------- offline rendering ---------- */

let offline = false;
let frames = null; // clip id -> { src, w, h }, used instead of the players
export const setOffline = (on) => { offline = on; frames = null; };
export function renderAt(t, sources) {
  S.time = t;
  frames = sources;
  render();
}

/* ---------- drawing ---------- */

function sourceOf(c) {
  const m = media.get(c.mediaId);
  if (!m) return null;
  if (m.kind === 'image') return { src: m.img, w: m.w, h: m.h };
  if (offline) return frames?.get(c.id) ?? null;
  const el = players.get(c.id)?.el;
  return el && el.readyState >= 2 ? { src: el, w: m.w, h: m.h } : null;
}
function cropped(c, { src, w, h }) {
  const sx = c.cropL * w;
  const sy = c.cropT * h;
  return { src, sx, sy, sw: Math.max(1, w - sx - c.cropR * w), sh: Math.max(1, h - sy - c.cropB * h) };
}
/** `side` is the short side of the picture on the canvas, so that blur looks the same at every size. */
const colourFilter = (c, side) => [
  c.bright !== 1 && `brightness(${c.bright})`, c.contrast !== 1 && `contrast(${c.contrast})`, c.sat !== 1 && `saturate(${c.sat})`,
  c.hue && `hue-rotate(${c.hue}deg)`, c.blur && `blur(${(side * c.blur) / 1000}px)`,
].filter(Boolean).join(' ') || 'none';

function drawStyled(ctx, c, crop, w, h) {
  const { canvas: pic, pad } = styledPicture(c, crop, (side) => colourFilter(c, side));
  const kx = w / (pic.width - pad * 2);
  const ky = h / (pic.height - pad * 2);
  if (c.shadow) {
    const side = Math.min(w, h);
    ctx.shadowColor = 'rgba(0,0,0,.6)';
    ctx.shadowBlur = side * 0.08;
    ctx.shadowOffsetY = side * 0.03;
  }
  ctx.drawImage(pic, -w / 2 - pad * kx, -h / 2 - pad * ky, pic.width * kx, pic.height * ky);
}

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
  if (c.motion === 'beat') k *= 1 + 0.1 * beatAt({ reactTo: 'music' }, t);
  g.save();
  g.filter = colourFilter(c, Math.min(W, H));
  g.translate(W / 2 + c.panX * W, H / 2 + c.panY * H);
  if (c.flip) g.scale(-1, 1);
  g.drawImage(src, sx, sy, sw, sh, (-sw * k) / 2, (-sh * k) / 2, sw * k, sh * k);
  g.restore();
}

/** On-screen boxes of the overlays in the last frame, for hit testing. */
export let boxes = [];

const textFont = (c, px) => `${c.italic ? 'italic ' : ''}${c.bold ? '700' : '400'} ${px}px "${c.font}", system-ui, sans-serif`;

/** The text at `t` seconds into the clip, with {n} replaced by the counter. */
function textAt(c, t) {
  if (!c.counter) return c.text;
  const steps = Math.abs(c.countTo - c.countFrom);
  const done = clamp(t / c.countDur, 0, 1);
  const n = c.countFrom + Math.sign(c.countTo - c.countFrom) * Math.min(steps, Math.floor(done * (steps + 1) + 1e-6));
  return c.text.replaceAll('{n}', n.toLocaleString('tr-TR'));
}

function measureText(ctx, c, content, unit) {
  const px = c.size * unit * c.scale;
  const lines = content.split('\n');
  ctx.font = textFont(c, px);
  const widths = lines.map((l) => ctx.measureText(l).width);
  const pad = c.box ? px * 0.35 : px * 0.1;
  const lh = px * 1.18;
  return { px, length: content.length, lines, widths, lh, pad, w: Math.max(px * 0.4, ...widths) + pad * 2, h: lines.length * lh + pad * (c.box ? 1.2 : 2) };
}

function drawTextBox(ctx, c, { px, w, h }) {
  ctx.fillStyle = c.boxColor;
  ctx.beginPath();
  ctx.roundRect(-w / 2, -h / 2, w, h, px * 0.18);
  ctx.fill();
}
const lineX = (c, { w, pad, widths }, i) =>
  (c.align === 'left' ? -w / 2 + pad : c.align === 'right' ? w / 2 - pad - widths[i] : -widths[i] / 2);
const lineY = ({ lines, lh }, i) => (i - (lines.length - 1) / 2) * lh;

const letters = new Intl.Segmenter('tr', { granularity: 'grapheme' });
/** Letters or words with their place in the line; spaces are left out. */
function piecesOf(ctx, c, m) {
  return m.lines.flatMap((line, i) => {
    const parts = c.split === 'word' ? [...line.matchAll(/\S+/g)].map((r) => [r[0], r.index])
      : [...letters.segment(line)].filter((s) => s.segment.trim()).map((s) => [s.segment, s.index]);
    return parts.map(([text, at]) => {
      const w = ctx.measureText(text).width;
      // Measured up to the end of the piece, so kerning with the previous letter is kept.
      return { text, w, x: lineX(c, m, i) + ctx.measureText(line.slice(0, at + text.length)).width - w, y: lineY(m, i) };
    });
  });
}

function react(c, s, now) {
  if (c.react !== 'none') REACTS[c.react].set(beatAt(c, now) * c.reactPower, s, now);
}

/** Text whose letters or words are animated one after another. */
function drawPieces(ctx, c, m, W, H, start, end, t, now) {
  const { px } = m;
  const base = ctx.globalAlpha;
  if (c.box) {
    ctx.globalAlpha = base * clamp(Math.min((t - start) / 0.3, (end - t) / 0.3), 0, 1);
    drawTextBox(ctx, c, m);
  }
  ctx.font = textFont(c, px);
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  const pieces = piecesOf(ctx, c, m);
  const states = pieces.map((_, i) => {
    const s = pieceState(c, start, end, t, i, pieces.length);
    react(c, s, now - i * 0.03); // the beat runs through the letters
    return s;
  });
  const pass = (paint, shadow) => pieces.forEach((p, i) => {
    const s = states[i];
    if (s.alpha <= 0) return;
    ctx.save();
    ctx.globalAlpha = base * clamp(s.alpha, 0, 1);
    ctx.translate(p.x + p.w / 2 + s.dx * W, p.y + s.dy * H);
    ctx.rotate(s.rot);
    ctx.scale(s.scale, s.scale);
    if (shadow) setTextShadow(ctx, px);
    paint(p.text, -p.w / 2);
    ctx.restore();
  });
  // All outlines first, or each would cover the letter before it.
  if (c.stroke) {
    ctx.strokeStyle = c.strokeColor;
    ctx.lineWidth = (px * c.stroke) / 100;
    pass((text, x) => ctx.strokeText(text, x, 0), c.shadow);
  }
  ctx.fillStyle = c.color;
  pass((text, x) => ctx.fillText(text, x, 0), c.shadow && !c.stroke);
}
function setTextShadow(ctx, px) {
  ctx.shadowColor = 'rgba(0,0,0,.65)';
  ctx.shadowBlur = px * 0.12;
  ctx.shadowOffsetY = px * 0.05;
}

function drawText(ctx, c, m, chars) {
  const { px, length, lines } = m;
  if (c.box) drawTextBox(ctx, c, m);
  ctx.font = textFont(c, px);
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  let left = Math.ceil(length * chars);
  lines.forEach((line, i) => {
    const shown = chars < 1 ? line.slice(0, Math.max(0, left)) : line;
    left -= line.length + 1;
    const x = lineX(c, m, i);
    const y = lineY(m, i);
    if (c.shadow) setTextShadow(ctx, px);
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

const MAX_NESTED = 4096;
/** The animation as a picture, drawn at the size it will appear so that enlarging it stays sharp. */
function animFrame(c, w, h, t, now) {
  const anim = findAnim(c.animId);
  const k = Math.min(1, MAX_NESTED / Math.max(w, h));
  nested.c.width = Math.max(1, Math.round(w * k));
  nested.c.height = Math.max(1, Math.round(h * k));
  drawAnim(nested.x, anim, nested.c.width, nested.c.height, c.in + t * c.speed, now);
  return nested.c;
}

/** `t` is the time in the scene being drawn, `now` the time in the project, which the music goes by. */
function drawOverlay(ctx, clip, W, H, t, track, now) {
  const c = hasKeys(clip) ? { ...clip, ...poseAt(clip, t - clip.start) } : clip;
  const start = c.start;
  const end = start + clipLen(c);
  let w;
  let h;
  let text;
  let pic;
  const unit = Math.min(W, H) / 1080;
  if (c.type === 'text') {
    text = measureText(ctx, c, textAt(c, c.in + t - start), unit);
    ({ w, h } = text);
  } else if (c.type === 'shape') {
    w = c.sw * unit * c.scale;
    h = c.sh * unit * c.scale;
  } else if (c.type === 'particles') {
    w = h = BOX * unit * c.scale;
  } else if (c.type === 'anim') {
    w = W * c.scale;
    h = H * c.scale;
  } else {
    const m = media.get(c.mediaId);
    if (!m) return;
    pic = cropped(c, { src: null, w: m.w, h: m.h });
    const k = Math.min((W * 0.5) / m.w, (H * 0.5) / m.h) * c.scale;
    w = pic.sw * k;
    h = pic.sh * k;
  }
  if (track) boxes.push({ id: c.id, cx: c.x * W, cy: c.y * H, w, h, rot: c.rot });
  const pieces = text && c.split !== 'none';
  const s = pieces ? { alpha: 1, dx: 0, dy: 0, scale: 1, rot: 0 } : overlayState(c, start, end, t);
  if (!pieces) react(c, s, now);
  const source = pic && sourceOf(c);
  if (pic && !source) return;
  ctx.save();
  ctx.globalAlpha = clamp(c.opacity * s.alpha, 0, 1);
  ctx.translate((c.x + s.dx) * W, (c.y + s.dy) * H);
  ctx.rotate((c.rot * Math.PI) / 180 + s.rot);
  ctx.scale(s.scale, s.scale);
  if (pieces) drawPieces(ctx, c, text, W, H, start, end, t, now);
  else if (text) drawText(ctx, c, text, s.chars);
  else if (c.type === 'particles') drawParticles(ctx, c, W, H, unit * c.scale, c.in + t - start);
  else if (c.type === 'shape') drawShape(ctx, c, w, h, unit * c.scale, s.draw, c.shape === 'bars' ? barLevels(c, now) : undefined);
  else if (c.type === 'anim') ctx.drawImage(animFrame(c, w, h, t - start, now), -w / 2, -h / 2, w, h);
  else {
    ctx.imageSmoothingEnabled = !c.pixel;
    if (isStyled(c)) {
      if (c.flip) ctx.scale(-1, 1);
      drawStyled(ctx, c, { ...pic, src: source.src }, w, h);
      ctx.restore();
      return;
    }
    if (c.radius) {
      ctx.beginPath();
      ctx.roundRect(-w / 2, -h / 2, w, h, (Math.min(w, h) * c.radius) / 100);
      ctx.clip();
    }
    ctx.filter = colourFilter(c, Math.min(w, h));
    if (c.flip) ctx.scale(-1, 1);
    ctx.drawImage(source.src, pic.sx, pic.sy, pic.sw, pic.sh, -w / 2, -h / 2, w, h);
  }
  ctx.restore();
}

/** `track` records the boxes for hit testing; layers inside a nested animation are not selectable. */
function drawLayers(g, list, W, H, t, track, now) {
  list.filter((c) => t >= c.start && t < c.start + clipLen(c))
    .sort((a, b) => a.lane - b.lane)
    .forEach((c) => drawOverlay(g, c, W, H, t, track, now));
}

/** One frame of an animation. `g` keeps its transparency when the animation has no background. */
export function drawAnim(g, anim, W, H, t, now = projectTime(anim, t)) {
  g.clearRect(0, 0, W, H);
  if (!anim.clear) {
    g.fillStyle = anim.bg;
    g.fillRect(0, 0, W, H);
  }
  drawLayers(g, anim.layers, W, H, Math.min(t, anim.dur - 0.001), false, now);
}

function drawChecker(W, H) {
  const size = Math.min(W, H) / 30;
  ctx.fillStyle = '#23272c';
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#2d3238';
  for (let y = 0; y * size < H; y++) {
    for (let x = y % 2; x * size < W; x += 2) ctx.fillRect(x * size, y * size, size, size);
  }
}

function render() {
  const { width: W, height: H } = canvas;
  const t = visibleTime();
  const anim = activeAnim();
  if (anim) {
    boxes = [];
    if (anim.clear && !S.exporting) drawChecker(W, H);
    else {
      ctx.fillStyle = anim.clear ? '#000' : anim.bg;
      ctx.fillRect(0, 0, W, H);
    }
    drawLayers(ctx, anim.layers, W, H, t, true, projectTime(anim, t));
    emit('frame');
    return;
  }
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
  drawLayers(ctx, S.project.overlays, W, H, t, true, t);
  emit('frame');
}
