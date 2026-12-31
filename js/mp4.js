// Minimal MP4 support for the frame-exact export: sample tables in, a constant frame rate file out.

/* ---------- reading ---------- */

const tag = (v, o) => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));

function children(v, start, end) {
  const out = [];
  for (let a = start; a + 8 <= end;) {
    let size = v.getUint32(a);
    let head = 8;
    if (size === 1) { size = Number(v.getBigUint64(a + 8)); head = 16; } else if (size === 0) size = end - a;
    if (size < head || a + size > end) break;
    out.push({ type: tag(v, a + 4), start: a + head, end: a + size });
    a += size;
  }
  return out;
}
const find = (v, box, ...path) =>
  path.reduce((b, type) => b && children(v, b.start, b.end).find((c) => c.type === type), box);

async function readMoov(blob) {
  for (let a = 0; a + 8 <= blob.size;) {
    const v = new DataView(await blob.slice(a, a + 16).arrayBuffer());
    let size = v.getUint32(0);
    if (size === 1) size = Number(v.getBigUint64(8)); else if (size === 0) size = blob.size - a;
    if (size < 8) return null;
    if (tag(v, 4) === 'moov') return new DataView(await blob.slice(a, a + size).arrayBuffer());
    a += size;
  }
  return null;
}

/** Seconds to add to media time, or null for edit lists that do more than shift the track. */
function editShift(v, trak, movieScale, scale) {
  const box = find(v, trak, 'edts', 'elst');
  if (!box) return 0;
  const wide = v.getUint8(box.start) === 1;
  let shift = 0;
  let real = 0;
  for (let i = 0, p = box.start + 8; i < v.getUint32(box.start + 4); i++, p += wide ? 20 : 12) {
    const dur = wide ? Number(v.getBigUint64(p)) : v.getUint32(p);
    const time = wide ? Number(v.getBigInt64(p + 8)) : v.getInt32(p + 4);
    if (time < 0) {
      if (real) return null;
      shift += dur / movieScale;
    } else {
      if (real++ || v.getInt16(p + (wide ? 16 : 8)) !== 1) return null;
      shift -= time / scale;
    }
  }
  return shift;
}

function sampleTable(v, stbl, scale, shift) {
  const box = (type) => find(v, stbl, type);
  const sizes = box('stsz');
  const offsets = box('stco') || box('co64');
  const [stts, stsc, ctts, stss] = ['stts', 'stsc', 'ctts', 'stss'].map(box);
  if (!sizes || !offsets || !stts || !stsc) return null;
  const n = v.getUint32(sizes.start + 8);
  if (!n) return null; // fragmented file
  const fixed = v.getUint32(sizes.start + 4);
  const t = { n, size: new Uint32Array(n), offset: new Float64Array(n), pts: new Float64Array(n), key: new Uint8Array(n).fill(stss ? 0 : 1) };
  for (let i = 0; i < n; i++) t.size[i] = fixed || v.getUint32(sizes.start + 12 + i * 4);

  const wide = offsets.type === 'co64';
  const chunks = v.getUint32(offsets.start + 4);
  const runs = v.getUint32(stsc.start + 4);
  for (let c = 0, r = 0, i = 0; c < chunks && i < n; c++) {
    while (r + 1 < runs && v.getUint32(stsc.start + 8 + (r + 1) * 12) <= c + 1) r++;
    let at = wide ? Number(v.getBigUint64(offsets.start + 8 + c * 8)) : v.getUint32(offsets.start + 8 + c * 4);
    for (let k = v.getUint32(stsc.start + 12 + r * 12); k > 0 && i < n; k--, i++) { t.offset[i] = at; at += t.size[i]; }
  }
  let dts = 0;
  for (let e = 0, i = 0; e < v.getUint32(stts.start + 4); e++) {
    const delta = v.getUint32(stts.start + 12 + e * 8);
    for (let k = v.getUint32(stts.start + 8 + e * 8); k > 0 && i < n; k--, i++) { t.pts[i] = dts; dts += delta; }
  }
  if (ctts) {
    for (let e = 0, i = 0; e < v.getUint32(ctts.start + 4); e++) {
      const add = v.getInt32(ctts.start + 12 + e * 8);
      for (let k = v.getUint32(ctts.start + 8 + e * 8); k > 0 && i < n; k--, i++) t.pts[i] += add;
    }
  }
  for (let i = 0; i < n; i++) t.pts[i] = t.pts[i] / scale + shift;
  if (stss) for (let i = 0; i < v.getUint32(stss.start + 4); i++) t.key[v.getUint32(stss.start + 8 + i * 4) - 1] = 1;
  return t;
}

const bytes = (v, a, b) => new Uint8Array(v.buffer.slice(v.byteOffset + a, v.byteOffset + b));
const hex = (n) => n.toString(16).padStart(2, '0');

function videoConfig(v, trak, entry) {
  const tkhd = find(v, trak, 'tkhd');
  const m = tkhd.start + (v.getUint8(tkhd.start) === 1 ? 52 : 40);
  const upright = v.getInt32(m) === 65536 && !v.getInt32(m + 4) && !v.getInt32(m + 12) && v.getInt32(m + 16) === 65536;
  if (!upright || !/^avc[13]$/.test(entry.type)) return null;
  const parts = children(v, entry.start + 78, entry.end);
  const avcC = parts.find((b) => b.type === 'avcC');
  const pasp = parts.find((b) => b.type === 'pasp');
  if (!avcC || (pasp && v.getUint32(pasp.start) !== v.getUint32(pasp.start + 4))) return null;
  const description = bytes(v, avcC.start, avcC.end);
  return {
    codec: `${entry.type}.${[1, 2, 3].map((i) => hex(description[i])).join('')}`,
    codedWidth: v.getUint16(entry.start + 24), codedHeight: v.getUint16(entry.start + 26), description,
  };
}

function audioConfig(v, entry) {
  if (entry.type !== 'mp4a' || v.getUint16(entry.start + 8)) return null;
  const esds = children(v, entry.start + 28, entry.end).find((b) => b.type === 'esds');
  if (!esds) return null;
  let p = esds.start + 4;
  const open = (want) => {
    if (v.getUint8(p++) !== want) return -1;
    let len = 0;
    let b;
    do { b = v.getUint8(p++); len = len * 128 + (b & 127); } while (b & 128);
    return len;
  };
  if (open(3) < 0) return null;
  const flags = v.getUint8(p + 2);
  if (flags & 0xe0) return null;
  p += 3;
  if (open(4) < 0 || v.getUint8(p) !== 0x40) return null;
  p += 13;
  const len = open(5);
  if (len < 2) return null;
  const description = bytes(v, p, p + len);
  return {
    codec: `mp4a.40.${description[0] >> 3}`, description,
    numberOfChannels: v.getUint16(entry.start + 16), sampleRate: v.getUint16(entry.start + 24),
  };
}

/**
 * { video, audio }: each a sample table with a decoder `config`, null when the file has no such track,
 * or undefined when it has one this reader cannot handle. Resolves to {} for anything but plain MP4.
 */
export async function openMp4(blob) {
  if (tag(new DataView(await blob.slice(0, 12).arrayBuffer().then((b) => (b.byteLength < 12 ? new ArrayBuffer(12) : b))), 4) !== 'ftyp') return {};
  const v = await readMoov(blob);
  if (!v) return {};
  const moov = children(v, 0, v.byteLength)[0];
  if (find(v, moov, 'mvex')) return {};
  const mvhd = find(v, moov, 'mvhd');
  const scaleOf = (b) => v.getUint32(b.start + (v.getUint8(b.start) === 1 ? 20 : 12));
  const out = { video: null, audio: null };
  for (const trak of children(v, moov.start, moov.end).filter((b) => b.type === 'trak')) {
    const type = tag(v, find(v, trak, 'mdia', 'hdlr').start + 8);
    const kind = { vide: 'video', soun: 'audio' }[type];
    if (!kind || out[kind] !== null) continue;
    out[kind] = undefined;
    const stbl = find(v, trak, 'mdia', 'minf', 'stbl');
    const stsd = find(v, stbl, 'stsd');
    if (v.getUint32(stsd.start + 4) !== 1) continue;
    const entry = children(v, stsd.start + 8, stsd.end)[0];
    const config = kind === 'video' ? videoConfig(v, trak, entry) : audioConfig(v, entry);
    const scale = scaleOf(find(v, trak, 'mdia', 'mdhd'));
    const shift = editShift(v, trak, scaleOf(mvhd), scale);
    const table = config && shift !== null && sampleTable(v, stbl, scale, shift);
    if (table) out[kind] = { ...table, config };
  }
  return out;
}

const WINDOW = 4e6;
/** Reads samples through a sliding window, since one request per sample is slow. */
export function sampleReader(blob, track) {
  let base = 0;
  let buf = new Uint8Array(0);
  return async (i) => {
    const a = track.offset[i];
    const b = a + track.size[i];
    if (a < base || b > base + buf.length) {
      base = a;
      buf = new Uint8Array(await blob.slice(a, Math.max(b, a + WINDOW)).arrayBuffer());
    }
    return buf.subarray(a - base, b - base);
  };
}

/* ---------- writing ---------- */

const u16 = (n) => [(n >> 8) & 255, n & 255];
const u32 = (n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const u64 = (n) => [...u32(Math.floor(n / 2 ** 32)), ...u32(n % 2 ** 32)];
const str = (s) => [...s].map((c) => c.charCodeAt(0));
const zeros = (n) => new Array(n).fill(0);
function join(parts) {
  const list = parts.map((p) => (p instanceof Uint8Array ? p : Uint8Array.from(p)));
  const out = new Uint8Array(list.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of list) { out.set(p, at); at += p.length; }
  return out;
}
const box = (type, ...parts) => { const body = join(parts); return join([u32(body.length + 8), str(type), body]); };
const full = (type, flags, ...parts) => box(type, u32(flags), ...parts);
const table = (list, width, put) => {
  const out = new Uint8Array(list.length * width);
  const v = new DataView(out.buffer);
  list.forEach((x, i) => put(v, i * width, x));
  return out;
};
const MATRIX = [65536, 0, 0, 0, 65536, 0, 0, 0, 0x40000000].flatMap(u32);
const MOVIE_SCALE = 1000;
const TICKS = 512;
const FLUSH = 16e6;

export class Mp4Writer {
  constructor({ width, height, fps, sampleRate }) {
    Object.assign(this, { width, height, sampleRate });
    this.video = { scale: fps * TICKS, delta: TICKS, sizes: [], offsets: [], keys: [] };
    this.audio = { scale: sampleRate, delta: 1024, sizes: [], offsets: [] };
    this.parts = [];
    this.pending = [];
    this.pendingSize = 0;
    this.size = 0;
  }

  #add(track, data) {
    track.sizes.push(data.length);
    track.offsets.push(this.size);
    this.size += data.length;
    this.pending.push(data);
    this.pendingSize += data.length;
    // Blobs can live on disk, so a long export does not pile up in memory.
    if (this.pendingSize > FLUSH) this.#flush();
  }

  #flush() {
    this.parts.push(new Blob(this.pending));
    this.pending = [];
    this.pendingSize = 0;
  }

  addVideo(data, key) {
    if (key) this.video.keys.push(this.video.sizes.length + 1);
    this.#add(this.video, data);
  }

  addAudio(data) { this.#add(this.audio, data); }

  #track(id, t, entry, base, wide, { media, header, skip = 0, length }) {
    const isVideo = id === 1;
    const n = t.sizes.length;
    const ms = Math.round(length * MOVIE_SCALE);
    return box('trak',
      full('tkhd', 3, zeros(8), u32(id), zeros(4), u32(ms), zeros(8), u16(0), u16(0), u16(isVideo ? 0 : 256), u16(0), MATRIX,
        u32(isVideo ? this.width * 65536 : 0), u32(isVideo ? this.height * 65536 : 0)),
      box('edts', full('elst', 0, u32(1), u32(ms), u32(skip), u32(65536))),
      box('mdia',
        full('mdhd', 0, zeros(8), u32(t.scale), u32(n * t.delta), u16(0x55c4), u16(0)),
        full('hdlr', 0, zeros(4), str(media), zeros(13)),
        box('minf', header,
          box('dinf', full('dref', 0, u32(1), full('url ', 1))),
          box('stbl',
            full('stsd', 0, u32(1), entry),
            full('stts', 0, u32(1), u32(n), u32(t.delta)),
            ...(isVideo ? [full('stss', 0, u32(t.keys.length), table(t.keys, 4, (v, o, x) => v.setUint32(o, x)))] : []),
            full('stsc', 0, u32(1), u32(1), u32(1), u32(1)),
            full('stsz', 0, u32(0), u32(n), table(t.sizes, 4, (v, o, x) => v.setUint32(o, x))),
            wide
              ? full('co64', 0, u32(n), table(t.offsets, 8, (v, o, x) => v.setBigUint64(o, BigInt(base + x))))
              : full('stco', 0, u32(n), table(t.offsets, 4, (v, o, x) => v.setUint32(o, base + x)))))));
  }

  /** `avcC` and `asc` are the encoders' decoder descriptions; `skip` is the audio encoder's delay in samples. */
  finish({ avcC, asc, skip, duration }) {
    this.#flush();
    const { width, height, sampleRate } = this;
    const avc1 = box('avc1', zeros(6), u16(1), zeros(16), u16(width), u16(height), u32(0x480000), u32(0x480000), zeros(4), u16(1),
      zeros(32), u16(24), u16(0xffff), box('avcC', avcC), box('colr', str('nclx'), u16(1), u16(1), u16(1), [0]));
    const descriptor = (id, ...parts) => { const b = join(parts); return join([[id, b.length], b]); };
    const esds = full('esds', 0, descriptor(3, u16(2), [0],
      descriptor(4, [0x40, 0x15], zeros(3), u32(192000), u32(192000), descriptor(5, asc)), descriptor(6, [2])));
    const mp4a = box('mp4a', zeros(6), u16(1), zeros(8), u16(2), u16(16), zeros(4), u32(sampleRate * 65536), esds);
    const ftyp = box('ftyp', str('isom'), u32(512), str('isomiso2avc1mp41'));
    const wide = this.size > 0xf0000000;
    const moov = (base) => box('moov',
      full('mvhd', 0, zeros(8), u32(MOVIE_SCALE), u32(Math.round(duration * MOVIE_SCALE)), u32(65536), u16(256), zeros(10), MATRIX, zeros(24), u32(3)),
      this.#track(1, this.video, avc1, base, wide, { media: 'vide', header: full('vmhd', 1, zeros(8)), length: duration }),
      this.#track(2, this.audio, mp4a, base, wide, { media: 'soun', header: full('smhd', 0, zeros(4)), skip, length: duration }));
    const base = ftyp.length + moov(0).length + 16;
    return new Blob([ftyp, moov(base), join([u32(1), str('mdat'), u64(this.size + 16)]), ...this.parts], { type: 'video/mp4' });
  }
}
