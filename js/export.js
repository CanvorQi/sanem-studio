// Export. Frame-exact where WebCodecs allows it, otherwise a real-time recording with MediaRecorder.
import { S, emit, duration } from './state.js';
import * as engine from './engine.js';
import { renderVideo } from './render.js';
import { ZipWriter } from './zip.js';

const FORMATS = [
  ['video/mp4;codecs=avc1.640033,mp4a.40.2', 'mp4'],
  ['video/mp4;codecs=avc1.42E033,mp4a.40.2', 'mp4'],
  ['video/mp4;codecs=avc1.640033,opus', 'mp4'],
  ['video/mp4', 'mp4'],
  ['video/webm;codecs=vp9,opus', 'webm'],
  ['video/webm', 'webm'],
];
export const pickFormat = () => {
  const f = window.MediaRecorder && FORMATS.find(([m]) => MediaRecorder.isTypeSupported(m));
  return f && { mime: f[0], ext: f[1] };
};

const BITRATE = { 720: 8e6, 1080: 16e6, 1440: 30e6 };
const bitrateOf = ({ short, fps, quality }) => BITRATE[short] * quality * (fps > 30 ? 1.4 : 1);
const nextFrame = () => new Promise((r) => requestAnimationFrame(r));

// Tolerates the encoder changing its settings mid-recording, but fewer players accept it than avc1.
const RETRY = 'video/mp4;codecs=avc3.640033,mp4a.40.2';

/** Resolves to { blob, ext }, or null if aborted. */
export async function exportVideo(options, hooks) {
  try {
    const blob = await renderVideo({ ...options, bitrate: bitrateOf(options) }, hooks);
    return blob && { blob, ext: 'mp4' };
  } catch (e) {
    if (hooks.signal.aborted) return null;
    console.warn('export: falling back to real-time recording', e);
    hooks.onRealtime();
  }
  const { mime, ext } = pickFormat();
  try {
    return await record(options, hooks, mime, ext);
  } catch (e) {
    if (hooks.signal.aborted) return null;
    if (ext !== 'mp4' || !MediaRecorder.isTypeSupported(RETRY)) throw e;
    console.warn('export: retrying with avc3', e);
    return record(options, hooks, RETRY, ext);
  }
}

/** Every frame of an animation as a transparent PNG, zipped. Resolves to a Blob, or null if aborted. */
export async function exportFrames(anim, { short, fps }, { onProgress, signal }) {
  engine.pause();
  S.exporting = true;
  emit('export');
  try {
    const [w, h] = engine.frameSize(short);
    const canvas = new OffscreenCanvas(w, h);
    const g = canvas.getContext('2d');
    const zip = new ZipWriter();
    const count = Math.max(1, Math.round(anim.dur * fps));
    for (let n = 0; n < count; n++) {
      if (signal.aborted) return null;
      engine.drawAnim(g, anim, w, h, n / fps);
      await zip.add(`kare_${String(n + 1).padStart(4, '0')}.png`, await canvas.convertToBlob({ type: 'image/png' }));
      onProgress((n + 1) / count);
    }
    return zip.finish();
  } finally {
    S.exporting = false;
    engine.invalidate();
    emit('export');
  }
}

async function record(options, { onProgress, signal }, mime, ext) {
  const { short, fps } = options;
  engine.pause();
  await engine.ensureAudio();
  S.exporting = true;
  emit('export');
  engine.setSize(short);
  engine.setMonitor(false);
  engine.seek(0);

  let stream;
  let rec;
  const chunks = [];
  let stalled = false;
  const gate = () => {
    const hold = stalled || document.hidden;
    if (hold && rec.state === 'recording') rec.pause();
    if (!hold && rec.state === 'paused') rec.resume();
  };
  const onVisibility = () => { if (document.hidden) engine.holdMedia(); gate(); };

  try {
    const deadline = performance.now() + 8000;
    do await nextFrame(); while (!engine.isReady() && performance.now() < deadline && !signal.aborted);
    if (signal.aborted) return null;
    // Let a frame at the export size reach the canvas first: a size change upsets the encoder.
    await nextFrame();
    await nextFrame();
    stream = new MediaStream([
      ...canvasTracks(fps),
      engine.audioTrack().clone(),
    ]);
    rec = new MediaRecorder(stream, {
      mimeType: mime,
      videoBitsPerSecond: bitrateOf(options),
      audioBitsPerSecond: 192000,
    });
    rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };

    engine.setStallHook((s) => { stalled = s; gate(); });
    document.addEventListener('visibilitychange', onVisibility);
    const stopped = new Promise((resolve, reject) => {
      rec.onstop = resolve;
      rec.onerror = (e) => reject(e.error || new Error('recorder'));
    });
    rec.start(1000);
    await engine.play();
    const total = duration();
    await Promise.race([stopped, (async () => {
      while (S.playing && !signal.aborted) {
        onProgress(S.time / total);
        await nextFrame();
      }
    })()]);
    if (rec.state === 'inactive') throw new Error('recorder');
    await nextFrame();
    if (rec.state === 'paused') rec.resume();
    rec.stop();
    await stopped;
    return signal.aborted ? null : { blob: new Blob(chunks, { type: mime.split(';')[0] }), ext };
  } finally {
    document.removeEventListener('visibilitychange', onVisibility);
    engine.setStallHook(null);
    engine.pause();
    if (rec && rec.state !== 'inactive') rec.stop();
    stream?.getTracks().forEach((t) => t.stop());
    engine.setMonitor(true);
    S.exporting = false;
    engine.setSize(720);
    engine.seek(0);
    emit('export');
  }
}

const canvasTracks = (fps) => engine.canvas.captureStream(fps).getVideoTracks();
