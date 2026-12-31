// Frame-exact export: every output frame is decoded, drawn and encoded at its own timestamp, so neither
// the screen's refresh rate nor a slow moment on the computer can end up in the video.
import { S, media, emit, clamp, allItems, duration, clipLen } from './state.js';
import * as engine from './engine.js';
import { openMp4, sampleReader, Mp4Writer } from './mp4.js';

const RATE = 48000;
const VIDEO_CODECS = ['avc1.640033', 'avc1.640034', 'avc1.42E033'];
const AUDIO_CONFIG = { codec: 'mp4a.40.2', sampleRate: RATE, numberOfChannels: 2, bitrate: 192000 };
const EPS = 0.001; // timestamps are rounded in the files; do not land one frame early

const event = (target, name) => new Promise((r) => target.addEventListener(name, r, { once: true }));

/* ---------- pictures ---------- */

/** Decodes forward from the nearest keyframe; ask for times in ascending order. */
class DecodedVideo {
  constructor(blob, track, from) {
    this.track = track;
    this.read = sampleReader(blob, track);
    this.queue = [];
    this.current = null;
    this.next = 0;
    for (let i = 0; i < track.n; i++) if (track.key[i] && track.pts[i] <= from + EPS) this.next = i;
    this.wake = () => {};
    this.decoder = new VideoDecoder({
      output: (f) => { this.queue.push(f); this.wake(); },
      error: (e) => { this.error = e; this.wake(); },
    });
    this.decoder.ondequeue = () => this.wake();
    this.decoder.configure(track.config);
  }

  async at(t) {
    const limit = (t + EPS) * 1e6;
    for (;;) {
      if (this.error) throw this.error;
      while (this.queue.length && (!this.current || this.queue[0].timestamp <= limit)) {
        this.current?.close();
        this.current = this.queue.shift();
      }
      if (this.queue.length || this.finished) return this.current;
      const woken = new Promise((r) => { this.wake = r; });
      if (this.next < this.track.n) {
        if (this.decoder.decodeQueueSize < 4) {
          const i = this.next++;
          this.decoder.decode(new EncodedVideoChunk({
            type: this.track.key[i] ? 'key' : 'delta', timestamp: Math.round(this.track.pts[i] * 1e6), data: await this.read(i),
          }));
          continue;
        }
      } else if (!this.flushing) {
        this.flushing = true;
        this.decoder.flush().then(() => { this.finished = true; this.wake(); }, (e) => { this.error = e; this.wake(); });
      }
      await woken;
    }
  }

  close() {
    if (this.decoder.state !== 'closed') this.decoder.close();
    this.current?.close();
    this.queue.forEach((f) => f.close());
  }
}

/** For containers and codecs openMp4 does not read. Slower, but just as exact. */
class SeekedVideo {
  constructor(m) {
    this.el = document.createElement('video');
    Object.assign(this.el, { muted: true, preload: 'auto', src: m.url });
  }

  async #wait(name) {
    let timer;
    await Promise.race([
      event(this.el, name),
      event(this.el, 'error').then(() => { throw new Error('decode'); }),
      new Promise((_, no) => { timer = setTimeout(() => no(new Error('timeout')), 20000); }),
    ]).finally(() => clearTimeout(timer));
  }

  async at(t) {
    if (this.el.readyState < 2) await this.#wait('loadeddata');
    if (this.last !== t) {
      const done = this.#wait('seeked');
      this.el.currentTime = t + EPS;
      await done;
      this.last = t;
    }
    return this.el;
  }

  close() { this.el.removeAttribute('src'); this.el.load(); }
}

/* ---------- sound ---------- */

/** Source seconds [from, to) as an AudioBuffer that starts at `from`. */
async function decodeRange(blob, track, from, to) {
  const read = sampleReader(blob, track);
  let first = 0;
  while (first < track.n && track.pts[first] < from) first++;
  first = Math.max(0, first - 4); // the decoder needs a few packets to settle
  let out = null;
  let failed = null;
  const decoder = new AudioDecoder({
    output(d) {
      try {
        out ??= new AudioBuffer({ numberOfChannels: d.numberOfChannels, length: Math.max(1, Math.ceil((to - from) * d.sampleRate)), sampleRate: d.sampleRate });
        const at = Math.round((d.timestamp / 1e6 - from) * d.sampleRate);
        const skip = Math.max(0, -at);
        const count = Math.min(d.numberOfFrames, out.length - at) - skip;
        for (let ch = 0; count > 0 && ch < out.numberOfChannels; ch++) {
          const pcm = new Float32Array(count);
          d.copyTo(pcm, { planeIndex: ch, format: 'f32-planar', frameOffset: skip, frameCount: count });
          out.copyToChannel(pcm, ch, at + skip);
        }
      } catch (e) { failed = e; }
      d.close();
    },
    error(e) { failed = e; },
  });
  decoder.configure(track.config);
  for (let i = first; i < track.n && track.pts[i] < to && !failed; i++) {
    decoder.decode(new EncodedAudioChunk({ type: 'key', timestamp: Math.round(track.pts[i] * 1e6), data: await read(i) }));
  }
  if (!failed) await decoder.flush();
  if (decoder.state !== 'closed') decoder.close();
  if (failed) throw failed;
  return out;
}

/** Change speed but keep the pitch, as the preview does: overlap-add with a search for the best match (WSOLA). */
function stretch(input, speed) {
  const { sampleRate, numberOfChannels, length } = input;
  const hop = Math.round(sampleRate * 0.02);
  const reach = Math.round(sampleRate * 0.01);
  const src = Array.from({ length: numberOfChannels }, (_, i) => input.getChannelData(i));
  const out = new AudioBuffer({ numberOfChannels, sampleRate, length: Math.max(1, Math.round(length / speed)) });
  const dst = src.map((_, i) => out.getChannelData(i));
  const score = (a, b) => {
    let dot = 0;
    let energy = 1e-9;
    for (let i = 0; i < hop; i += 4) {
      const y = src[0][b + i] || 0;
      dot += (src[0][a + i] || 0) * y;
      energy += y * y;
    }
    return dot / Math.sqrt(energy);
  };
  let pos = 0;
  for (let k = 0; k * hop < out.length; k++) {
    if (k) {
      const ideal = Math.round(k * hop * speed);
      const target = pos + hop;
      let best = -Infinity;
      for (let p = Math.max(0, ideal - reach); p <= ideal + reach; p += 4) {
        const s = score(target, p);
        if (s > best) { best = s; pos = p; }
      }
    }
    for (let ch = 0; ch < src.length; ch++) {
      for (let i = 0; i < hop * 2 && k * hop + i < out.length; i++) {
        const w = !k && i < hop ? 1 : 0.5 - 0.5 * Math.cos((Math.PI * i) / hop);
        dst[ch][k * hop + i] += w * (src[ch][pos + i] || 0);
      }
    }
  }
  return out;
}

const BLOCK = 30;
const PREROLL = 1; // lets filters and the limiter reach the state they would have had
const CURVE_STEP = 0.01;

/** Mixes the timeline block by block and hands each block to `sink`. */
async function mixAudio(items, files, total, signal, sink) {
  const whole = new Map(); // media id -> fully decoded file
  const stretched = new Map(); // clip id -> stretched clip

  async function source(item, a, b) {
    const { clip: c, start } = item;
    const m = media.get(c.mediaId);
    const { audio } = files.get(m.id);
    if (audio === null) return null;
    const get = async (from, to) => {
      if (audio) {
        const buffer = await decodeRange(m.blob, audio, from, to);
        return buffer && { buffer, offset: 0 };
      }
      if (!whole.has(m.id)) whole.set(m.id, await new OfflineAudioContext(2, 1, RATE).decodeAudioData(await m.blob.arrayBuffer()));
      return { buffer: whole.get(m.id), offset: from };
    };
    if (c.speed === 1) return get(c.in + a - start, c.in + b - start);
    if (!stretched.has(c.id)) {
      const got = await get(c.in, c.out);
      if (!got) return null;
      const { buffer, offset } = got;
      const first = Math.round(offset * buffer.sampleRate);
      const length = Math.min(buffer.length - first, Math.round((c.out - c.in) * buffer.sampleRate));
      if (length < 1) return null;
      const cut = new AudioBuffer({ numberOfChannels: buffer.numberOfChannels, sampleRate: buffer.sampleRate, length });
      for (let ch = 0; ch < cut.numberOfChannels; ch++) cut.copyToChannel(buffer.getChannelData(ch).subarray(first, first + length), ch);
      stretched.set(c.id, stretch(cut, c.speed));
    }
    return { buffer: stretched.get(c.id), offset: a - start };
  }

  const samples = Math.ceil(total * RATE);
  for (let s0 = 0; s0 < samples && !signal.aborted; s0 += BLOCK * RATE) {
    const s1 = Math.min(samples, s0 + BLOCK * RATE);
    const pre = Math.min(s0, PREROLL * RATE);
    const t0 = (s0 - pre) / RATE;
    const t1 = s1 / RATE;
    const ac = new OfflineAudioContext(2, s1 - s0 + pre, RATE);
    const master = engine.createLimiter(ac);
    master.connect(ac.destination);
    for (const item of items) {
      const { clip: c, start, end } = item;
      const a = Math.max(start, t0);
      const b = Math.min(end, t1);
      if (c.muted || b - a < 1e-4) continue;
      const got = await source(item, a, b);
      if (!got) continue;
      const src = new AudioBufferSourceNode(ac, { buffer: got.buffer });
      const { bass, treble, gain } = engine.createStrip(ac, src, master);
      bass.gain.value = c.bass;
      treble.gain.value = c.treble;
      const n = Math.max(2, Math.ceil((b - a) / CURVE_STEP) + 1);
      gain.gain.setValueCurveAtTime(Float32Array.from({ length: n }, (_, i) => engine.level(item, a + ((b - a) * i) / (n - 1))), a - t0, b - a);
      src.start(a - t0, got.offset, b - a);
    }
    for (const item of items) if (item.end <= t1) stretched.delete(item.clip.id);
    await sink(await ac.startRendering(), pre, s0 / RATE);
  }
}

/* ---------- export ---------- */

async function videoConfig(width, height, fps, bitrate) {
  for (const codec of VIDEO_CODECS) {
    const config = { codec, width, height, bitrate, framerate: fps, latencyMode: 'quality', avc: { format: 'avc' } };
    if ((await VideoEncoder.isConfigSupported(config).catch(() => null))?.supported) return config;
  }
  throw new Error('no video encoder');
}

/** Resolves to a Blob, or null if aborted. Throws when this browser or a file is not up to it. */
export async function renderVideo({ short, fps, bitrate }, { onProgress, signal }) {
  if (!window.VideoEncoder || !window.AudioEncoder) throw new Error('no WebCodecs');
  const [width, height] = engine.frameSize(short);
  const config = await videoConfig(width, height, fps, bitrate);
  if (!(await AudioEncoder.isConfigSupported(AUDIO_CONFIG)).supported) throw new Error('no AAC encoder');

  engine.pause();
  const items = allItems();
  const total = duration();
  const timed = items.filter((i) => i.clip.mediaId && media.get(i.clip.mediaId).kind !== 'image');
  const files = new Map();
  const readers = new Map(); // clip id -> DecodedVideo | SeekedVideo
  const writer = new Mp4Writer({ width, height, fps, sampleRate: RATE });
  let failed = null;
  let avcC = null;
  let asc = null;
  let lastStamp = -1;
  const sound = [];
  const fail = (e) => { failed ??= e; };
  const audioEncoder = new AudioEncoder({
    error: fail,
    output(chunk, meta) {
      asc ??= meta?.decoderConfig?.description && new Uint8Array(meta.decoderConfig.description);
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      sound.push(data);
    },
  });
  const videoEncoder = new VideoEncoder({
    error: fail,
    output(chunk, meta) {
      avcC ??= meta?.decoderConfig?.description && new Uint8Array(meta.decoderConfig.description);
      if (chunk.timestamp <= lastStamp) fail(new Error('reordered frames'));
      lastStamp = chunk.timestamp;
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      // Keep sound next to the picture it belongs to.
      while (sound.length && (writer.audio.sizes.length * 1024) / RATE <= chunk.timestamp / 1e6) writer.addAudio(sound.shift());
      writer.addVideo(data, chunk.type === 'key');
    },
  });

  S.exporting = true;
  emit('export');
  engine.setOffline(true);
  engine.dropAllPlayers();
  engine.setSize(short);
  try {
    for (const { clip } of timed) {
      const m = media.get(clip.mediaId);
      if (!files.has(m.id)) files.set(m.id, m.kind === 'video' ? await openMp4(m.blob) : {});
    }

    audioEncoder.configure(AUDIO_CONFIG);
    await mixAudio(timed, files, total, signal, async (buffer, skip, at) => {
      const frames = buffer.length - skip;
      const data = new Float32Array(frames * 2);
      for (let ch = 0; ch < 2; ch++) data.set(buffer.getChannelData(ch).subarray(skip), ch * frames);
      const chunk = new AudioData({ format: 'f32-planar', sampleRate: RATE, numberOfFrames: frames, numberOfChannels: 2, timestamp: Math.round(at * 1e6), data });
      audioEncoder.encode(chunk);
      chunk.close();
      onProgress((0.1 * (at + frames / RATE)) / total);
      if (failed) throw failed;
    });
    if (signal.aborted) return null;
    await audioEncoder.flush();

    videoEncoder.configure(config);
    const count = Math.max(1, Math.round(total * fps));
    const pictures = timed.filter((i) => i.kind !== 'audio');
    for (let n = 0; n < count; n++) {
      if (signal.aborted) return null;
      if (failed) throw failed;
      const t = n / fps;
      const frames = new Map();
      for (const { clip: c, start, end } of pictures) {
        if (t >= end) { readers.get(c.id)?.close(); readers.delete(c.id); continue; }
        if (t < start) continue;
        const m = media.get(c.mediaId);
        const want = clamp(c.in + (t - start) * c.speed, 0, m.duration - 0.03);
        if (!readers.has(c.id)) {
          const { video } = files.get(m.id);
          const usable = video && (await VideoDecoder.isConfigSupported(video.config)).supported;
          readers.set(c.id, usable ? new DecodedVideo(m.blob, video, want) : new SeekedVideo(m));
        }
        frames.set(c.id, { src: await readers.get(c.id).at(want), w: m.w, h: m.h });
      }
      engine.renderAt(t, frames);
      const frame = new VideoFrame(engine.canvas, { timestamp: Math.round(t * 1e6), duration: Math.round(1e6 / fps) });
      videoEncoder.encode(frame, { keyFrame: n % (fps * 2) === 0 });
      frame.close();
      while (videoEncoder.encodeQueueSize > 4 && !failed) await event(videoEncoder, 'dequeue');
      onProgress(0.1 + (0.9 * (n + 1)) / count);
    }
    await videoEncoder.flush();
    if (failed) throw failed;
    if (!avcC || !asc || writer.video.sizes.length !== count) throw new Error('incomplete');
    sound.forEach((d) => writer.addAudio(d));
    return writer.finish({ avcC, asc, skip: 0, duration: count / fps });
  } finally {
    for (const r of readers.values()) r.close();
    for (const e of [audioEncoder, videoEncoder]) if (e.state !== 'closed') e.close();
    engine.setOffline(false);
    S.exporting = false;
    engine.setSize(720);
    engine.seek(0);
    emit('export');
  }
}
