// Importing files: metadata, thumbnails and waveform peaks.
import { S, uid, media, emit } from './state.js';
import * as db from './db.js';
import { findBeats } from './beat.js';

export const PEAKS_PER_SEC = 50;
const THUMB_H = 54;
const MAX_THUMBS = 40;
// Decoding holds the whole track as PCM in memory, so skip waveforms for huge files.
const MAX_WAVE_BYTES = 600e6;
const MAX_WAVE_SECONDS = 3600;

const EXT = {
  video: /\.(mp4|webm|mov|m4v|mkv|ogv)$/i,
  audio: /\.(mp3|wav|ogg|m4a|aac|flac|opus)$/i,
  image: /\.(png|jpe?g|gif|webp|bmp|svg|avif)$/i,
};
const kindOf = (f) =>
  ['video', 'audio', 'image'].find((k) => f.type.startsWith(`${k}/`)) ||
  Object.keys(EXT).find((k) => EXT[k].test(f.name));

const once = (el, ok, ms = 15000) =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), ms);
    el.addEventListener(ok, () => { clearTimeout(timer); resolve(); }, { once: true });
    el.addEventListener('error', () => { clearTimeout(timer); reject(new Error('decode')); }, { once: true });
  });

async function seekTo(el, t) {
  const done = once(el, 'seeked');
  el.currentTime = t;
  await done;
}

async function openTimed(m) {
  const el = document.createElement(m.kind);
  el.muted = true;
  el.preload = 'auto';
  el.src = m.url;
  await once(el, 'loadeddata');
  if (!Number.isFinite(el.duration)) {
    // Browser-recorded WebM has no duration until the end has been visited.
    const known = once(el, 'durationchange');
    el.currentTime = 1e7;
    await known;
  }
  return el;
}

const loadImage = async (m) => {
  const img = new Image();
  img.src = m.url;
  await img.decode();
  return img;
};

let storing = 0;
/** Files still being copied into browser storage. */
export const pendingStores = () => storing;
async function store(m) {
  storing++;
  emit('storing');
  try {
    await db.saveMedia(m);
  } finally {
    storing--;
    emit('storing');
  }
}
/** Store then analyse; resolves to the name if the file did not fit, else null. */
async function keep(m, el) {
  const failed = await store(m).then(() => null, () => m.name);
  await track(analyse(m, el)).catch((e) => console.warn('analyse', m.name, e));
  return failed;
}

/** Add media unpacked from a project file. Resolves to the names that did not fit in storage. */
export async function adoptMedia(list) {
  await Promise.all(list.map(hydrate));
  return { unsaved: Promise.all(list.map(async (m) => keep(m, await reopen(m)))).then((r) => r.filter(Boolean)) };
}
const reopen = (m) => (m.kind === 'image' ? null : openTimed(m).catch(() => null));

/** Finish what was interrupted by closing the page, and find the beats of files added by older versions. */
export const resumeAnalysis = () => track((async () => {
  for (const m of [...media.values()]) {
    if (!m.analysed) await analyse(m, await reopen(m)).catch(() => {});
    else if (m.peaks && !m.beats) {
      await makePeaks(m).catch(() => {});
      emit('media');
      if (!m.removed) await db.saveDerived(m).catch(() => {});
    }
  }
})());

const running = new Set();
function track(p) {
  running.add(p);
  p.catch(() => {}).then(() => running.delete(p));
  return p;
}
/** Resolves when the files present now have been analysed. */
export const analysisDone = () => Promise.allSettled([...running]);

/** Attach the runtime-only fields (object URL, decoded image) to a stored record. */
export async function hydrate(m) {
  m.url = URL.createObjectURL(m.blob);
  if (m.kind === 'image') m.img = await loadImage(m);
  media.set(m.id, m);
  if (m.thumbs) Promise.all(m.thumbs.map(decodeThumb)).then((imgs) => { m.thumbImgs = imgs; emit('media'); });
}
async function decodeThumb(src) {
  const img = new Image();
  img.src = src;
  await img.decode().catch(() => {});
  return img;
}

function shrink(src, w, h) {
  const c = document.createElement('canvas');
  c.height = THUMB_H;
  c.width = Math.max(1, Math.round((THUMB_H * w) / h));
  c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
  return c.toDataURL('image/webp', 0.7);
}

async function makeThumbs(m, el) {
  const n = Math.min(MAX_THUMBS, Math.max(1, Math.ceil(m.duration)));
  const thumbs = [];
  for (let i = 0; i < n; i++) {
    await seekTo(el, Math.min(((i + 0.5) / n) * m.duration, m.duration - 0.05));
    thumbs.push(shrink(el, m.w, m.h));
  }
  m.thumbs = thumbs;
  m.thumbImgs = await Promise.all(thumbs.map(decodeThumb));
}

async function makePeaks(m) {
  if (m.blob.size > MAX_WAVE_BYTES || m.duration > MAX_WAVE_SECONDS) return;
  const rate = 8000;
  const buf = await new OfflineAudioContext(1, 1, rate).decodeAudioData(await m.blob.arrayBuffer());
  const step = rate / PEAKS_PER_SEC;
  const data = Array.from({ length: buf.numberOfChannels }, (_, i) => buf.getChannelData(i));
  const peaks = new Uint8Array(Math.ceil(buf.length / step));
  for (let i = 0; i < peaks.length; i++) {
    let max = 0;
    for (const ch of data) {
      for (let j = i * step, e = Math.min(ch.length, j + step); j < e; j++) max = Math.max(max, Math.abs(ch[j]));
    }
    peaks[i] = Math.min(255, max * 255);
  }
  m.peaks = peaks;
  const mono = data[0];
  for (const ch of data.slice(1)) for (let i = 0; i < mono.length; i++) mono[i] += ch[i];
  m.beats = findBeats(mono, rate);
}

/** Thumbnails and waveform arrive later; the clip is usable straight away. */
async function analyse(m, el) {
  if (m.kind === 'image' && !m.thumbs) {
    m.thumbs = [shrink(m.img, m.w, m.h)];
    m.thumbImgs = [await decodeThumb(m.thumbs[0])];
  }
  if (m.kind === 'video' && el) await makeThumbs(m, el).catch((e) => console.warn('thumbs', m.name, e));
  if (el) { el.removeAttribute('src'); el.load(); }
  emit('media');
  if (m.kind !== 'image') await makePeaks(m).catch(() => {}); // file without an audio track
  emit('media');
  if (!m.removed) await db.saveDerived(m);
}

/** Returns { added, failed, unsaved } where unsaved resolves to names that did not fit in storage. */
export async function importFiles(files) {
  const added = [];
  const failed = [];
  const saves = [];
  const projectId = S.project.id;
  for (const file of files) {
    const m = { id: uid(), projectId, name: file.name, kind: kindOf(file), duration: 0, w: 0, h: 0, blob: file };
    try {
      if (!m.kind) throw new Error('type');
      m.url = URL.createObjectURL(file);
      let el = null;
      if (m.kind === 'image') {
        m.img = await loadImage(m);
        m.w = m.img.naturalWidth || 512;
        m.h = m.img.naturalHeight || 512;
        m.thumbs = [shrink(m.img, m.w, m.h)];
        m.thumbImgs = [await decodeThumb(m.thumbs[0])];
      } else {
        el = await openTimed(m);
        m.duration = el.duration;
        if (m.kind === 'video') {
          m.w = el.videoWidth;
          m.h = el.videoHeight;
          if (!m.w) throw new Error('codec');
        }
      }
      if (S.project.id !== projectId) break; // another project was opened meanwhile
      media.set(m.id, m);
      added.push(m);
      emit('media');
      saves.push(
        keep(m, el),
      );
    } catch (e) {
      console.warn('import', file.name, e);
      if (m.url) URL.revokeObjectURL(m.url);
      failed.push(file.name);
    }
  }
  return { added, failed, unsaved: Promise.all(saves).then((r) => r.filter(Boolean)) };
}

export function removeMedia(id) {
  const m = media.get(id);
  m.removed = true;
  URL.revokeObjectURL(m.url);
  media.delete(id);
  db.deleteMedia(id).catch(() => {});
  emit('media');
}
