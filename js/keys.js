// Keyframes of overlays. Each key holds the whole pose of the clip at `t` seconds after its start.
import { S, clamp, clipLen } from './state.js';
import { ease, easeOut, backOut } from './effects.js';

export const POSE = ['x', 'y', 'scale', 'rot', 'opacity', 'color'];
const NEAR = 0.02; // closer than this counts as the same moment

/** How the movement from one key to the next is paced. */
export const EASES = {
  smooth: { name: 'Yumuşak', at: (p) => ease(p) },
  linear: { name: 'Sabit hızda', at: (p) => p },
  in: { name: 'Hızlanarak', at: (p) => p ** 3 },
  out: { name: 'Yavaşlayarak', at: (p) => easeOut(p) },
  back: { name: 'Hedefi aşıp dönerek', at: (p) => backOut(p) },
  hold: { name: 'Bekleyip aniden', at: () => 0 },
};

const mixColour = (a, b, p) => {
  const part = (s, i) => parseInt(s.slice(i, i + 2), 16);
  return `#${[1, 3, 5].map((i) => Math.round(clamp(part(a, i) + (part(b, i) - part(a, i)) * p, 0, 255)).toString(16).padStart(2, '0')).join('')}`;
};
const mix = (name, a, b, p) => {
  if (name === 'color') return mixColour(a, b, p);
  const v = a + (b - a) * p;
  return name === 'scale' ? Math.max(0.001, v) : name === 'opacity' ? clamp(v, 0, 1) : v;
};
const pick = (o) => Object.fromEntries(POSE.filter((k) => k in o).map((k) => [k, o[k]]));

export const hasKeys = (c) => !!c.keys?.length;
/** Position of the playhead within the clip. */
export const localTime = (c) => clamp(S.time - c.start, 0, clipLen(c));
export const keyAt = (c, t) => c.keys?.find((k) => Math.abs(k.t - t) < NEAR);
/** The key whose pacing applies at `t`. */
export const keyBefore = (c, t) => c.keys?.findLast((k) => k.t < t + NEAR);
/** Keys inside the clip; trimming keeps the others so that the movement does not change. */
export const visibleKeys = (c) => (c.keys ?? []).filter((k) => k.t > -NEAR && k.t < clipLen(c) + NEAR);

export function poseAt(c, t) {
  if (!hasKeys(c)) return pick(c);
  const i = c.keys.findLastIndex((k) => k.t <= t);
  const a = c.keys[Math.max(0, i)];
  const b = c.keys[i + 1];
  if (i < 0 || !b) return pick(a);
  const p = EASES[a.ease].at((t - a.t) / (b.t - a.t));
  return Object.fromEntries(Object.entries(pick(a)).map(([k, v]) => [k, mix(k, v, b[k], p)]));
}
export const poseNow = (c) => poseAt(c, localTime(c));

export function addKey(c, t = localTime(c)) {
  const old = keyAt(c, t);
  if (old) return old;
  const key = { t, ease: keyBefore(c, t)?.ease ?? 'smooth', ...poseAt(c, t) };
  c.keys = [...(c.keys ?? []), key].sort((a, b) => a.t - b.t);
  return key;
}
export function removeKey(c, key) {
  if (c.keys.length === 1) Object.assign(c, pick(key));
  c.keys = c.keys.filter((k) => k !== key);
}
export function clearKeys(c) {
  Object.assign(c, poseNow(c));
  c.keys = [];
}
/** Change the pose at the playhead: on a key there if the clip is keyframed, otherwise for the whole clip. */
export const setPose = (c, values) => Object.assign(hasKeys(c) ? addKey(c) : c, values);

/** Keep a dragged key between its neighbours and inside the clip. */
export function moveKey(c, key, t) {
  const i = c.keys.indexOf(key);
  const lo = Math.max(0, (c.keys[i - 1]?.t ?? -1) + NEAR * 2);
  const hi = Math.min(clipLen(c), (c.keys[i + 1]?.t ?? Infinity) - NEAR * 2);
  if (lo <= hi) key.t = clamp(t, lo, hi);
}
