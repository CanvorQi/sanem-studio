// IndexedDB persistence for the project and its media files.
// `derived` (thumbnails, waveform) is separate so updating it never rewrites large blobs.

const open = new Promise((resolve, reject) => {
  const req = indexedDB.open('sanem-studio', 1);
  req.onupgradeneeded = () => {
    req.result.createObjectStore('media', { keyPath: 'id' });
    req.result.createObjectStore('derived', { keyPath: 'id' });
    req.result.createObjectStore('project');
  };
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});
open.catch(() => {}); // callers handle the failure

async function run(store, mode, fn) {
  const tx = (await open).transaction(store, mode);
  const req = fn(tx.objectStore(store));
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
}

// The first release kept a single project under this key, with media that carry no projectId.
const LEGACY = 'current';
const owner = (m) => m.projectId ?? LEGACY;

/** All stored projects, most recently saved first. */
export async function listProjects() {
  const [keys, list] = await Promise.all([
    run('project', 'readonly', (s) => s.getAllKeys()), run('project', 'readonly', (s) => s.getAll()),
  ]);
  return list.map((p, i) => ({ ...p, id: keys[i] })).sort((a, b) => (b.updated ?? 0) - (a.updated ?? 0));
}
export const saveProject = (p) => run('project', 'readwrite', (s) => s.put(p, p.id));
export async function deleteProject(id) {
  const files = await run('media', 'readonly', (s) => s.getAll());
  await Promise.all(files.filter((m) => owner(m) === id).map((m) => deleteMedia(m.id)));
  await run('project', 'readwrite', (s) => s.delete(id));
}
export async function loadMedia(projectId) {
  const [files, derived] = await Promise.all(['media', 'derived'].map((n) => run(n, 'readonly', (s) => s.getAll())));
  const byId = new Map(derived.map((d) => [d.id, d]));
  return files.filter((f) => owner(f) === projectId)
    .map((f) => ({ ...f, ...byId.get(f.id), analysed: byId.has(f.id) }));
}
export const saveMedia = ({ id, projectId, name, kind, duration, w, h, blob }) =>
  run('media', 'readwrite', (s) => s.put({ id, projectId, name, kind, duration, w, h, blob }));
export const saveDerived = ({ id, thumbs, peaks, beats }) =>
  run('derived', 'readwrite', (s) => s.put({ id, thumbs, peaks, beats }));
export const deleteMedia = (id) =>
  Promise.all(['media', 'derived'].map((n) => run(n, 'readwrite', (s) => s.delete(id))));
