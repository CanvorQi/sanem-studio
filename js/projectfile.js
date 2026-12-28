// Portable .sanem file: magic, uint32 header length, JSON header, then the media files back to back.
import { uid, blankProject } from './state.js';

const MAGIC = 'SANEM1\n';
const KINDS = ['video', 'audio', 'image'];
const FIELDS = ['id', 'name', 'kind', 'duration', 'w', 'h'];

/** Blobs are only referenced, so gigabytes of video are not loaded into memory. */
export function packProject(project, mediaList) {
  const header = new TextEncoder().encode(JSON.stringify({
    project,
    media: mediaList.map((m) => ({
      ...Object.fromEntries(FIELDS.map((f) => [f, m[f]])), size: m.blob.size, type: m.blob.type,
    })),
  }));
  const length = new DataView(new ArrayBuffer(4));
  length.setUint32(0, header.length);
  return new Blob([MAGIC, length, header, ...mediaList.map((m) => m.blob)], { type: 'application/octet-stream' });
}

/** Returns { project, media } under fresh ids, so opening a file never overwrites a stored project. */
export async function unpackProject(file) {
  if (await file.slice(0, MAGIC.length).text() !== MAGIC) throw new Error('not a project file');
  let pos = MAGIC.length + 4;
  const length = new DataView(await file.slice(MAGIC.length, pos).arrayBuffer()).getUint32(0);
  const head = JSON.parse(await file.slice(pos, pos + length).text());
  pos += length;

  const project = { ...blankProject(), ...head.project, id: uid() };
  const ids = new Map();
  const media = head.media.map((m) => {
    if (!KINDS.includes(m.kind) || pos + m.size > file.size) throw new Error('damaged project file');
    const blob = file.slice(pos, pos + m.size, m.type);
    pos += m.size;
    const id = uid();
    ids.set(m.id, id);
    return { ...Object.fromEntries(FIELDS.map((f) => [f, m[f]])), id, projectId: project.id, blob };
  });
  for (const c of [...project.main, ...project.overlays, ...project.audio]) {
    c.id = uid();
    if (c.mediaId) c.mediaId = ids.get(c.mediaId);
  }
  return { project, media };
}
