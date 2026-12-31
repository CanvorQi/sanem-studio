// Minimal zip writer. Entries are stored as they are; PNG is already compressed.
const TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n;
});
function crc32(data) {
  let c = ~0;
  for (let i = 0; i < data.length; i++) c = TABLE[(c ^ data[i]) & 255] ^ (c >>> 8);
  return ~c >>> 0;
}

const DATE = (1 << 5) | 1; // 1 January 1980, the earliest the format can hold

/** Little-endian record from [bytes, value] pairs. */
function record(...fields) {
  const v = new DataView(new ArrayBuffer(fields.reduce((n, [size]) => n + size, 0)));
  let o = 0;
  for (const [size, value] of fields) {
    if (size === 2) v.setUint16(o, value, true); else v.setUint32(o, value, true);
    o += size;
  }
  return v.buffer;
}

export class ZipWriter {
  parts = [];
  index = [];
  size = 0;

  /** `name` must be ASCII. */
  async add(name, blob) {
    const crc = crc32(new Uint8Array(await blob.arrayBuffer()));
    const common = [[2, 20], [2, 0], [2, 0], [2, 0], [2, DATE], [4, crc], [4, blob.size], [4, blob.size], [2, name.length], [2, 0]];
    this.index.push(record([4, 0x02014b50], [2, 20], ...common, [2, 0], [2, 0], [2, 0], [4, 0], [4, this.size]), name);
    this.parts.push(record([4, 0x04034b50], ...common), name, blob);
    this.size += 30 + name.length + blob.size;
    if (this.size > 0xf0000000 || this.index.length > 0x1fffe) throw new Error('zip too large');
  }

  finish() {
    const n = this.index.length / 2;
    const dir = new Blob(this.index);
    const end = record([4, 0x06054b50], [2, 0], [2, 0], [2, n], [2, n], [4, dir.size], [4, this.size], [2, 0]);
    return new Blob([...this.parts, dir, end], { type: 'application/zip' });
  }
}
