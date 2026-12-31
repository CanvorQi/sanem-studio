// Beat strength: found in the music once, then looked up by project time so preview and export agree.
import { S, media, clamp, clipLen, layout } from './state.js';

export const BEATS_PER_SEC = 50;
const WINDOW = 1.5 * BEATS_PER_SEC; // how far around a moment counts as "the current loudness"
const RELEASE = Math.exp(-1 / (0.13 * BEATS_PER_SEC));

/** Strength of the bass hits in mono samples, 0..255 at BEATS_PER_SEC. */
export function findBeats(samples, rate) {
  const step = rate / BEATS_PER_SEC;
  const raw = new Float32Array(Math.ceil(samples.length / step));
  const k = 1 - Math.exp((-2 * Math.PI * 140) / rate);
  let a = 0;
  let b = 0;
  for (let i = 0; i < raw.length; i++) {
    let sum = 0;
    for (let j = i * step, end = Math.min(samples.length, j + step); j < end; j++) {
      a += (samples[j] - a) * k;
      b += (a - b) * k;
      sum += b * b;
    }
    raw[i] = sum / step;
  }
  // One step is about one cycle of deep bass; averaging three keeps a steady note steady.
  const energy = raw.map((v, i) => Math.sqrt((v + (raw[i - 1] ?? v) + (raw[i + 1] ?? v)) / 3));
  const loudest = energy.reduce((m, v) => Math.max(m, v), 1e-4);
  const beats = new Uint8Array(energy.length);
  let held = 0;
  for (let i = 0; i < energy.length; i++) {
    let lo = Infinity;
    let hi = 0;
    for (let j = Math.max(0, i - WINDOW); j < Math.min(energy.length, i + WINDOW); j++) {
      lo = Math.min(lo, energy[j]);
      hi = Math.max(hi, energy[j]);
    }
    // Steady bass and near silence have no beat, however much they are magnified.
    const contrast = hi ? clamp((hi - lo) / hi / 0.5, 0, 1) : 0;
    const loud = clamp(hi / loudest / 0.25, 0, 1);
    const v = hi > lo ? ((energy[i] - lo) / (hi - lo)) ** 1.5 * contrast * loud : 0;
    held = Math.max(v, held * RELEASE);
    beats[i] = Math.round(held * 255);
  }
  return beats;
}

/** Clips the beat is taken from: the audio rows, or the sound of the videos when those are empty. */
function sources() {
  const usable = (c) => !c.muted && c.volume > 0 && media.get(c.mediaId)?.beats;
  const audio = S.project.audio.filter(usable);
  if (audio.length) return audio.map((clip) => ({ clip, start: clip.start, end: clip.start + clipLen(clip) }));
  return layout(S.project.main).filter((i) => usable(i.clip));
}

const tempo = (bpm, t) => {
  const beat = (t * bpm) / 60;
  return Math.exp(-(beat - Math.floor(beat)) * 5);
};

/** Beat strength 0..1 for a layer at project time `t`. Without any music it keeps to the fixed tempo. */
export function beatAt({ reactTo, bpm }, t) {
  if (reactTo === 'tempo') return tempo(bpm, t);
  const list = sources();
  if (!list.length) return bpm ? tempo(bpm, t) : 0;
  let v = 0;
  for (const { clip: c, start, end } of list) {
    if (t < start || t >= end) continue;
    const { beats } = media.get(c.mediaId);
    const at = (c.in + (t - start) * c.speed) * BEATS_PER_SEC;
    const i = Math.floor(at);
    v = Math.max(v, (beats[i] ?? 0) + ((beats[i + 1] ?? 0) - (beats[i] ?? 0)) * (at - i));
  }
  return v / 255;
}

const BARS = 24;
/** Heights of the music bars: the beat runs from the middle outwards. */
export const barLevels = (c, t) => Array.from({ length: BARS }, (_, i) => {
  const away = Math.abs(i - (BARS - 1) / 2);
  const own = Math.sin(i * 127.1) * 43758.5;
  const v = beatAt(c, t - away * 0.035) * (0.55 + 0.45 * (own - Math.floor(own))) * (0.85 + 0.15 * Math.sin(t * 9 + i * 2.1));
  return clamp(v * c.reactPower, 0.05, 1);
});

/** Project time shown by an animation at `t`, going by the first place it is used in the video. */
export function projectTime(anim, t) {
  const c = S.project.overlays.find((o) => o.animId === anim.id);
  return c ? c.start + (t - c.in) / c.speed : t;
}
export const followsMusic = (c) => c.reactTo === 'music' && (c.react !== 'none' || c.shape === 'bars');
