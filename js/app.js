// App shell: library, toolbar, keyboard, drag and drop, autosave, export dialog.
import {
  S, media, on, emit, blankProject, makeMain, makeOverlay, makeText, makeAudio, allItems, duration, findClip,
  select, touch, commit, resetHistory, timeTravel, canUndo, canRedo, dropOrphans, settleLane,
  splitAt, removeSelected, duplicateSelected, addOverlay, allClips, activeAnim, upgrade, replacePicture,
} from './state.js';
import * as db from './db.js';
import { importFiles, removeMedia, hydrate, adoptMedia, resumeAnalysis, analysisDone, pendingStores } from './media.js';
import * as engine from './engine.js';
import { TRANSITIONS } from './effects.js';
import { renderTimeline, timeAt, insertIndex, showMarker, setZoom, fitZoom } from './timeline.js';
import { fitStage } from './stage.js';
import { renderInspector, toggleKey } from './inspector.js';
import { removeKey } from './keys.js';
import { fontsReady } from './fonts.js';
import { followsMusic } from './beat.js';
import { packProject, unpackProject } from './projectfile.js';
import { exportVideo, exportFrames, pickFormat } from './export.js';
import './anim.js';

const $ = (id) => document.getElementById(id);
const PREVIEW = 720;
let ready = false; // edits before the saved project has loaded would overwrite it

export function toast(text, ms = 4500) {
  const n = Object.assign(document.createElement('div'), { className: 'toast', textContent: text });
  $('toasts').append(n);
  setTimeout(() => n.remove(), ms);
}
on('toast', (text) => toast(text));
function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
const clock = (t) => {
  const cs = Math.floor(t * 100 + 1e-6);
  const p = (n) => String(n).padStart(2, '0');
  return `${p(Math.floor(cs / 6000))}:${p(Math.floor(cs / 100) % 60)}.${p(cs % 100)}`;
};

/* ---------- library ---------- */

function mediaItem(m) {
  const n = document.createElement('div');
  n.className = 'item';
  n.draggable = true;
  n.innerHTML = `<div class="pic ${m.kind}"></div><div class="label"></div><div class="btns">
    <button data-add="main">Ekle</button><button data-add="overlay" title="Videonun üstüne, küçük pencere olarak">Üste</button>
    <button class="del" title="Kütüphaneden kaldır" aria-label="Kütüphaneden kaldır"><svg><use href="#i-trash"/></svg></button></div>`;
  const [pic, label, btns] = n.children;
  label.textContent = m.name;
  label.title = m.kind === 'image' ? m.name : `${m.name} (${clock(m.duration)})`;
  if (m.thumbs?.length) pic.style.backgroundImage = `url(${m.thumbs[Math.floor(m.thumbs.length / 3)]})`;
  else pic.textContent = clock(m.duration).slice(0, 5);
  if (m.kind === 'audio') btns.querySelector('[data-add=overlay]').remove();
  if (S.animId) {
    btns.querySelector('[data-add=main]').remove();
    Object.assign(btns.querySelector('[data-add=overlay]'), { textContent: 'Ekle', title: '' });
  }
  btns.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.add) addToTimeline(m, m.kind === 'audio' ? 'audio' : b.dataset.add);
    else if (allClips().some((c) => c.mediaId === m.id)) toast('Bu dosya çizelgede ya da bir animasyonda kullanılıyor. Önce kliplerini sil.');
    else removeMedia(m.id);
  });
  n.addEventListener('dragstart', (e) => {
    e.dataTransfer.setData('application/x-sanem', m.id);
    e.dataTransfer.effectAllowed = 'copy';
  });
  return n;
}
function renderLibrary() {
  // Animations hold only stills.
  const items = [...media.values()].filter((m) => !S.animId || m.kind === 'image').map(mediaItem);
  if (!items.length) {
    items.push(Object.assign(document.createElement('p'), {
      className: 'hint', textContent: S.animId
        ? 'Animasyonda kullanmak için görsel ekle. Saydam PNG en iyi sonucu verir.'
        : 'Video, görsel ve ses dosyalarını buraya bırakabilirsin. Dosyalar bilgisayarından çıkmaz.',
    }));
  }
  $('mediaList').replaceChildren(...items);
}

function addToTimeline(m, kind, { time = S.time, index = null } = {}) {
  const p = S.project;
  if (S.animId) {
    if (m.kind === 'image') addOverlay(makeOverlay(m, time));
    else toast('Animasyona yalnızca görsel eklenebilir. Video ve sesi video modunda ekle.');
    return;
  }
  let clip;
  if (kind === 'main') {
    if (!p.main.length && m.h > m.w) setAspect('9:16');
    clip = makeMain(m);
    p.main.splice(index ?? p.main.length, 0, clip);
  } else if (kind === 'overlay') {
    clip = makeOverlay(m, time);
    p.overlays.push(clip);
    settleLane('overlay', clip);
  } else {
    clip = makeAudio(m, time);
    p.audio.push(clip);
    settleLane('audio', clip);
  }
  const wasEmpty = allItems().length === 1;
  select(kind, clip.id);
  commit();
  if (wasEmpty) fitZoom();
}

async function handleFiles(files) {
  if (!files.length) return [];
  toast(`${files.length} dosya yükleniyor`, 1500);
  const { added, failed, unsaved } = await importFiles(files);
  if (failed.length) toast(`Bu tarayıcı açamadı: ${failed.join(', ')}. MP4 (H.264) olarak dene.`, 8000);
  if (added.length) navigator.storage?.persist?.();
  warnUnsaved(unsaved);
  return added;
}
const warnUnsaved = (unsaved) => unsaved.then((names) => {
  if (names.length) toast(`Tarayıcı deposuna sığmadı, sayfa kapanınca kaybolur: ${names.join(', ')}. Projeyi dosyaya kaydet.`, 12000);
});
$('importBtn').onclick = () => $('fileInput').click();
$('fileInput').onchange = (e) => { handleFiles([...e.target.files]); e.target.value = ''; };

/* ---------- replacing the picture of a layer ---------- */

let pictureTarget = null;
function usePicture(m) {
  $('pictureDialog').close();
  const c = findClip(S.sel);
  if (!c || c.id !== pictureTarget) return;
  replacePicture(c, m, engine.frameSize(1080));
  commit();
  select(S.sel.kind, c.id); // the panel depends on the type
}
on('pick-picture', (c) => {
  pictureTarget = c.id;
  const images = [...media.values()].filter((m) => m.kind === 'image');
  $('pictureList').replaceChildren(...images.map((m) => {
    const b = Object.assign(document.createElement('button'), { title: m.name, onclick: () => usePicture(m) });
    const pic = Object.assign(document.createElement('img'), { src: m.url, alt: '' });
    b.append(pic, Object.assign(document.createElement('span'), { textContent: m.name }));
    b.disabled = m.id === c.mediaId;
    return b;
  }));
  $('pictureHint').hidden = images.length > 0;
  $('pictureDialog').showModal();
});
$('pictureFile').onclick = () => $('pictureInput').click();
$('pictureClose').onclick = () => $('pictureDialog').close();
$('pictureInput').onchange = async (e) => {
  const files = [...e.target.files];
  e.target.value = '';
  const [m] = await handleFiles(files);
  if (m?.kind === 'image') usePicture(m);
};

const TEXTS = [
  ['Başlık', { text: 'BAŞLIK', font: 'Impact', size: 170, bold: false, stroke: 10, animIn: 'zoom' }],
  ['Altyazı', { text: 'Altyazı', size: 60, y: 0.88, box: true, shadow: false }],
  ['Vurgu', { text: 'EFSANE!', font: 'Arial Black', size: 130, color: '#ffd23f', stroke: 14, rot: -6, animIn: 'pop', loop: 'pulse' }],
  ['Piksel', { text: 'PİKSEL YAZI', font: 'Press Start 2P', size: 80, bold: false, color: '#3bceac', stroke: 0, animIn: 'type', animInDur: 1 }],
  ['Çizgi roman', { text: 'BAM!', font: 'Bangers', size: 190, bold: false, color: '#ffd23f', stroke: 10, rot: -8, animIn: 'pop' }],
  ['Daktilo', { text: 'Bir zamanlar...', font: 'Courier New', size: 80, animIn: 'type', animInDur: 1.5, out: 4 }],
  ['Harf harf', { text: 'HARF HARF', font: 'Arial Black', size: 130, bold: false, split: 'letter', animIn: 'pop', animInDur: 1.2, animOut: 'up', animOutDur: 0.8, out: 4 }],
  ['Dalga', { text: 'DALGALI YAZI', size: 120, color: '#7fd4ff', split: 'letter', animIn: 'fade', animInDur: 1, loop: 'float', out: 4 }],
  ['Kanal adı', { text: '@kanal', size: 46, x: 0.88, y: 0.07, opacity: 0.8, out: 10 }],
];
$('textList').append(...TEXTS.map(([name, preset]) => {
  const b = Object.assign(document.createElement('button'), { textContent: name });
  b.style.fontFamily = `"${preset.font || 'Segoe UI'}"`;
  b.style.color = preset.color || '#fff';
  b.onclick = () => {
    const c = makeText(S.time, preset);
    addOverlay(c);
    engine.seek(c.start + c.animInDur); // land after the entrance so the text is visible
  };
  return b;
}));

/* ---------- transitions tab ---------- */

const cuts = () => S.project.main.slice(1);
/** The selected cut, else the selected clip's cut, else the one nearest the playhead. */
function targetCut() {
  const list = cuts();
  const chosen = ['trans', 'main'].includes(S.sel?.kind) && list.find((c) => c.id === S.sel.id);
  if (chosen) return chosen;
  const near = allItems().filter((i) => list.includes(i.clip))
    .sort((a, b) => Math.abs(a.start - S.time) - Math.abs(b.start - S.time))[0];
  return near?.clip;
}
function demoFrame(from, to, letter) {
  const c = Object.assign(document.createElement('canvas'), { width: 160, height: 90 });
  const g = c.getContext('2d');
  const grad = g.createLinearGradient(0, 0, 160, 90);
  grad.addColorStop(0, from);
  grad.addColorStop(1, to);
  g.fillStyle = grad;
  g.fillRect(0, 0, 160, 90);
  g.fillStyle = '#fff';
  g.font = '700 48px system-ui';
  g.textAlign = 'center';
  g.fillText(letter, 80, 62);
  return c;
}
const demoA = demoFrame('#3f6ea8', '#1d3a5f', 'A');
const demoB = demoFrame('#f4b73f', '#b04e72', 'B');
$('transList').append(...Object.entries(TRANSITIONS).map(([type, tr]) => {
  const b = document.createElement('button');
  const c = Object.assign(document.createElement('canvas'), { width: 160, height: 90 });
  const g = c.getContext('2d');
  const paint = (p) => { g.fillStyle = '#000'; g.fillRect(0, 0, 160, 90); tr.draw(g, 160, 90, p, demoA, demoB); };
  let raf = 0;
  paint(0.35);
  b.dataset.type = type;
  b.append(c, tr.name);
  b.onpointerenter = () => {
    const t0 = performance.now();
    const step = (now) => { paint(Math.min(1, Math.max(0, ((now - t0) % 1300) / 900))); raf = requestAnimationFrame(step); };
    raf = requestAnimationFrame(step);
  };
  b.onpointerleave = () => { cancelAnimationFrame(raf); paint(0.35); };
  b.onclick = () => {
    const clip = targetCut();
    if (!clip) { toast('Geçiş için video satırında en az iki klip olmalı.'); return; }
    clip.trans = { type, dur: clip.trans?.dur ?? 0.8 };
    select('trans', clip.id);
    commit();
    const at = allItems().find((i) => i.clip === clip);
    engine.pause();
    engine.seek(at.start + at.trans / 2);
  };
  return b;
}));
$('transAll').onclick = () => {
  const src = targetCut()?.trans;
  if (!src) { toast('Önce bir kesime geçiş ekle.'); return; }
  cuts().forEach((c) => { c.trans = { ...src }; });
  commit();
};
function renderTransTab() {
  const clip = targetCut();
  $('transHint').textContent = clip
    ? 'Çizelgedeki + işaretine basıp kesimi seç, sonra geçişi seç.'
    : 'Geçişler iki klip arasında çalışır. Videoyu böl ya da ikinci bir klip ekle.';
  const active = S.sel?.kind === 'trans' ? clip?.trans?.type : null;
  for (const b of $('transList').children) b.setAttribute('aria-pressed', b.dataset.type === active);
}

function showTab(name) {
  document.querySelectorAll('[data-tab]').forEach((b) => b.setAttribute('aria-selected', b.dataset.tab === name));
  document.querySelectorAll('[data-pane]').forEach((p) => { p.hidden = p.dataset.pane !== name; });
}
document.querySelector('.tabs').onclick = (e) => { if (e.target.dataset.tab) showTab(e.target.dataset.tab); };

/* ---------- toolbar and keyboard ---------- */

const actions = {
  undo: () => timeTravel(-1),
  redo: () => timeTravel(1),
  split: () => { if (!splitAt(S.time)) toast('Bölmek için çizgiyi bir klibin üzerine getir.'); },
  copy: duplicateSelected,
  delete: () => {
    const c = findClip(S.sel);
    const key = c?.keys?.find((k) => k.t === S.sel.key);
    if (!key) { removeSelected(); return; }
    removeKey(c, key);
    select(S.sel.kind, c.id);
    commit();
  },
  key: () => {
    if (S.sel?.kind === 'overlay') toggleKey(findClip(S.sel));
    else toast('Hareket noktası için önce bir katman seç.');
  },
  start: () => engine.seek(0),
  play: () => (S.playing ? engine.pause() : engine.play()),
  fit: fitZoom,
};
document.querySelector('.tools').onclick = (e) => {
  const act = e.target.closest('[data-act]')?.dataset.act;
  if (act) actions[act]();
};
function updateTools() {
  const set = (act, enabled) => { document.querySelector(`[data-act=${act}]`).disabled = !enabled; };
  set('undo', canUndo());
  set('redo', canRedo());
  set('copy', S.sel && S.sel.kind !== 'trans');
  set('delete', S.sel);
  set('split', duration() > 0);
  set('play', duration() > 0);
  $('exportBtn').disabled = !allItems().length;
}

document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
    e.preventDefault(); // also while typing, or the browser offers to save the page
    if (ready && !S.exporting) saveNow();
    return;
  }
  if (!ready || S.exporting || document.querySelector('dialog[open]')) return;
  const typing = e.target.matches('textarea, select, input:not([type=range], [type=checkbox])');
  if (typing) return;
  const ctrl = e.ctrlKey || e.metaKey;
  const key = e.key.toLowerCase();
  const run = (fn) => { e.preventDefault(); fn(); };
  if (ctrl && key === 'z') run(e.shiftKey ? actions.redo : actions.undo);
  else if (ctrl && key === 'y') run(actions.redo);
  else if (ctrl && key === 'd') run(actions.copy);
  else if (ctrl || e.altKey) return;
  else if (e.key === ' ' && !e.target.matches('button, summary, input')) run(actions.play);
  else if (key === 's') run(actions.split);
  else if (key === 'k') run(actions.key);
  else if (key === 'delete' || key === 'backspace') run(actions.delete);
  else if (key === 'home') run(actions.start);
  else if (key === 'end') run(() => engine.seek(duration()));
  else if (key.startsWith('arrow') && !e.target.matches('input')) {
    const step = { arrowleft: -1, arrowright: 1 }[key];
    if (step) run(() => { engine.pause(); engine.seek(S.time + step * (e.shiftKey ? 1 : 1 / 30)); });
  }
});
// Keep Space bound to playback after clicking a button with the mouse.
document.addEventListener('pointerup', () => setTimeout(() => {
  if (document.activeElement?.matches('button')) document.activeElement.blur();
}));

/* ---------- drag and drop ---------- */

const isFiles = (e) => e.dataTransfer.types.includes('Files');
const isItem = (e) => e.dataTransfer.types.includes('application/x-sanem');
let depth = 0;
addEventListener('dragenter', (e) => { if (isFiles(e)) { depth++; $('dropHint').hidden = false; } });
addEventListener('dragleave', (e) => { if (isFiles(e) && --depth <= 0) { depth = 0; $('dropHint').hidden = true; } });
addEventListener('dragover', (e) => {
  if (!isFiles(e) && !isItem(e)) return;
  const row = e.target.closest?.('#rows .row');
  if (isFiles(e) || e.target.closest?.('#tl')) e.preventDefault();
  showMarker(isItem(e) && row?.dataset.kind === 'main' ? insertIndex(timeAt(e.clientX)) : null);
});
addEventListener('dragend', () => showMarker(null));
addEventListener('drop', async (e) => {
  if (!isFiles(e) && !isItem(e)) return;
  e.preventDefault();
  depth = 0;
  $('dropHint').hidden = true;
  showMarker(null);
  if (!ready || S.exporting) return;
  const projectFile = [...e.dataTransfer.files].find((f) => /\.sanem$/i.test(f.name));
  if (projectFile) { openProjectFile(projectFile); return; }
  const onTimeline = e.target.closest?.('#tl');
  const rowKind = e.target.closest?.('#rows .row')?.dataset.kind;
  const time = timeAt(e.clientX);
  const list = isFiles(e) ? await handleFiles([...e.dataTransfer.files]) : [media.get(e.dataTransfer.getData('application/x-sanem'))];
  if (!onTimeline) return;
  let index = insertIndex(time);
  for (const m of list) {
    const kind = m.kind === 'audio' ? 'audio' : rowKind === 'overlay' ? 'overlay' : 'main';
    addToTimeline(m, kind, { time, index: kind === 'main' ? index++ : null });
  }
});

/* ---------- project ---------- */

function setAspect(a) {
  S.project.aspect = a;
  applyFrame();
}
function applyFrame() {
  $('aspect').value = S.project.aspect;
  if (document.activeElement !== $('projectName')) $('projectName').value = S.project.name;
  if (!S.exporting) engine.setSize(PREVIEW);
  fitStage();
}
$('aspect').onchange = (e) => { setAspect(e.target.value); commit(); };
$('projectName').oninput = (e) => { S.project.name = e.target.value; };
$('projectName').onchange = () => { S.project.name = S.project.name.trim() || 'Adsız proje'; commit(); };

let saveTimer;
let saveFailed = false;
let writing = 0; // project files being written to disk
const LAST = 'sanem-last-project';

function showSaveState() {
  $('saveState').textContent = saveFailed ? 'Kaydedilemedi'
    : saveTimer ? 'Kaydediliyor'
      : pendingStores() ? 'Dosyalar kaydediliyor' : 'Kaydedildi';
}
async function save() {
  clearTimeout(saveTimer);
  saveTimer = null;
  const p = structuredClone(S.project);
  const first = p.main[0] ?? p.overlays.find((c) => c.mediaId);
  try {
    await db.saveProject({
      ...p, updated: Date.now(), length: duration(), cover: media.get(first?.mediaId)?.thumbs?.[0] ?? null,
    });
    localStorage.setItem(LAST, p.id);
    saveFailed = false;
  } catch (e) {
    console.warn('save', e);
    saveFailed = true;
  }
  showSaveState();
  return !saveFailed;
}
on('dirty', () => {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(save, 600);
  showSaveState();
});
on('storing', showSaveState);
async function saveNow() {
  navigator.storage?.persist?.();
  if (!await save()) toast('Kaydedilemedi. Tarayıcı deposu dolu olabilir; Projelerim bölümünden dosyaya kaydet.', 8000);
  else toast(pendingStores() ? 'Proje kaydedildi. Videolar hâlâ kopyalanıyor, sayfayı kapatma.' : 'Proje kaydedildi');
}
$('saveBtn').onclick = saveNow;
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) return;
  if (saveTimer) save();
  if (!S.exporting) engine.pause();
});

/** Swap in another project; `load` fills the media library for it. */
async function switchTo(project, load) {
  ready = false;
  document.body.inert = true;
  $('loading').hidden = false;
  if (saveTimer) await save();
  engine.pause();
  engine.dropAllPlayers();
  for (const m of media.values()) URL.revokeObjectURL(m.url);
  media.clear();
  S.animId = null;
  S.project = project;
  upgrade(project);
  S.time = 0;
  select(null);
  try {
    await load?.();
    const lost = dropOrphans();
    if (lost) toast(`Dosyası bulunamayan ${lost} klip çıkarıldı.`, 8000);
  } finally {
    resetHistory();
    $('projectName').value = S.project.name;
    applyFrame();
    emit('media');
    emit('mode');
    touch();
    engine.seek(0);
    fitZoom();
    renderInspector();
    showSaveState();
    ready = true;
    document.body.inert = false;
    $('loading').hidden = true;
  }
}
const openStored = ({ updated, length, cover, ...project }) => switchTo({ ...blankProject(), ...project }, async () => {
  const files = await db.loadMedia(project.id);
  await Promise.all(files.map((m) => hydrate(m).catch(() => toast(`Açılamadı: ${m.name}`))));
  localStorage.setItem(LAST, project.id);
  resumeAnalysis();
});

function projectRow(p) {
  const n = document.createElement('div');
  n.className = 'project';
  n.innerHTML = `<div class="pic"></div><div class="label"><span></span><small></small></div><button class="open">Aç</button>
    <button class="del" title="Projeyi sil" aria-label="Projeyi sil"><svg><use href="#i-trash"/></svg></button>`;
  const current = p.id === S.project.id;
  if (p.cover) n.querySelector('.pic').style.backgroundImage = `url(${p.cover})`;
  n.querySelector('.label span').textContent = p.name;
  const when = p.updated ? new Date(p.updated).toLocaleString('tr-TR', { dateStyle: 'medium', timeStyle: 'short' }) : '';
  n.querySelector('small').textContent = [clock(p.length ?? 0).slice(0, 5), when].filter(Boolean).join(' · ');
  const open = n.querySelector('.open');
  if (current) { open.textContent = 'Açık'; open.disabled = true; }
  open.onclick = () => { $('projectsDialog').close(); openStored(p).catch(openFailed); };
  n.querySelector('.del').onclick = async () => {
    if (!confirm(`"${p.name}" ve dosyaları bu tarayıcıdan silinecek. Bu geri alınamaz. Silinsin mi?`)) return;
    if (current) {
      clearTimeout(saveTimer);
      saveTimer = null;
      for (const m of media.values()) m.removed = true;
      await switchTo(blankProject());
    }
    await db.deleteProject(p.id).catch(() => toast('Proje silinemedi.'));
    renderProjects();
  };
  return n;
}
async function renderProjects() {
  const list = await db.listProjects().catch(() => []);
  const rows = list.map(projectRow);
  if (!rows.length) rows.push(Object.assign(document.createElement('p'), { className: 'hint', textContent: 'Henüz kayıtlı proje yok.' }));
  $('projectList').replaceChildren(...rows);
}
const openFailed = (e) => { console.error(e); toast('Proje açılamadı.', 8000); };

$('projectsBtn').onclick = async () => {
  engine.pause();
  if (saveTimer) await save();
  await renderProjects();
  $('projectsDialog').showModal();
};
$('projectsClose').onclick = () => $('projectsDialog').close();
$('newBtn').onclick = () => {
  $('projectsDialog').close();
  switchTo(blankProject());
};

$('saveFileBtn').onclick = async () => {
  const name = `${S.project.name.replace(/[\\/:*?"<>|]/g, '_')}.sanem`;
  const blob = packProject(S.project, [...media.values()]);
  if (!window.showSaveFilePicker) {
    download(blob, name);
    toast('Proje dosyası indiriliyor');
    return;
  }
  try {
    const handle = await showSaveFilePicker({
      suggestedName: name, types: [{ description: 'Sanem Studio projesi', accept: { 'application/octet-stream': ['.sanem'] } }],
    });
    $('projectsDialog').close();
    toast('Dosyaya yazılıyor, sayfayı kapatma.');
    writing++;
    try {
      await blob.stream().pipeTo(await handle.createWritable());
    } finally {
      writing--;
    }
    toast(`Proje dosyası kaydedildi: ${handle.name}`);
  } catch (e) {
    if (e.name === 'AbortError') return; // the picker was dismissed
    console.error(e);
    toast('Dosya yazılamadı. Diskte yer olduğundan emin ol.', 8000);
  }
};

$('openFileBtn').onclick = () => $('projectInput').click();
$('projectInput').onchange = (e) => {
  const [file] = e.target.files;
  e.target.value = '';
  if (file) openProjectFile(file);
};
async function openProjectFile(file) {
  let data;
  try {
    data = await unpackProject(file);
  } catch (e) {
    console.warn(e);
    toast('Bu dosya bir Sanem Studio projesi değil ya da bozuk.', 8000);
    return;
  }
  $('projectsDialog').close();
  try {
    await switchTo(data.project, async () => warnUnsaved((await adoptMedia(data.media)).unsaved));
    await save();
  } catch (e) {
    openFailed(e);
  }
}

/* ---------- export ---------- */

function updateExportDialog() {
  const frames = S.animId && $('exportFormat').value === 'png';
  $('exportFormatRow').hidden = !S.animId;
  $('exportQualityRow').hidden = frames;
  const f = pickFormat();
  $('exportGo').disabled = !f && !frames;
  $('exportInfo').textContent = frames
    ? 'Her kare ayrı bir PNG olur ve zip içinde iner. Zip\'i klasöre çıkar, video programında "görüntü dizisi" (image sequence) olarak seçtiğin kare hızıyla aç.'
    : S.animId && activeAnim().clear ? 'MP4 saydamlığı taşımaz; saydam yerler siyah olur.' : f
    ? `${f.ext.toUpperCase()} olarak kaydedilir. Kareler tek tek işlenir; süre bilgisayarın hızına bağlıdır.`
    : 'Bu tarayıcı video kaydını desteklemiyor. Chrome veya Edge kullan.';
}
$('exportFormat').onchange = updateExportDialog;
$('exportBtn').onclick = () => {
  engine.pause();
  updateExportDialog();
  $('exportDialog').showModal();
};
$('exportForm').onsubmit = async (e) => {
  if (e.submitter?.value !== 'go') return;
  const data = new FormData(e.target);
  const opts = { short: +data.get('short'), fps: +data.get('fps'), quality: +data.get('quality') };
  const anim = activeAnim();
  const frames = anim && data.get('format') === 'png';
  const abort = new AbortController();
  $('progressCancel').onclick = () => abort.abort();
  $('progress').hidden = false;
  $('progressHint').textContent = 'Bu sekmeyi kapatma.';
  document.body.classList.add('exporting');
  const wake = await navigator.wakeLock?.request('screen').catch(() => null);
  try {
    const hooks = {
      signal: abort.signal,
      onRealtime() {
        $('progressHint').textContent = 'Gerçek zamanlı kaydediliyor. Bu sekmeyi açık ve önde tut; başka sekmeye geçersen kayıt bekler.';
      },
      onProgress(p) {
        $('progressBar').value = p;
        $('progressText').textContent = `Kaydediliyor %${Math.floor(p * 100)}`;
      },
    };
    await fontsReady;
    if (allClips().some((c) => followsMusic(c) || c.motion === 'beat')) {
      $('progressText').textContent = 'Müzik çözümleniyor';
      await analysisDone();
    }
    const zip = frames && await exportFrames(anim, opts, hooks);
    const res = frames ? zip && { blob: zip, ext: 'zip' } : await exportVideo(opts, hooks);
    if (res) {
      download(res.blob, `${(anim ?? S.project).name.replace(/[\\/:*?"<>|]/g, '_')}.${res.ext}`);
      toast(`${frames ? 'PNG dizisi' : 'Video'} indirildi (${(res.blob.size / 1e6).toFixed(1)} MB)`);
    }
  } catch (err) {
    console.error(err);
    toast('Dışa aktarma başarısız oldu. Daha düşük çözünürlük dene.', 8000);
  } finally {
    wake?.release();
    $('progress').hidden = true;
    $('progressBar').value = 0;
    document.body.classList.remove('exporting');
  }
};
addEventListener('beforeunload', (e) => {
  if (saveTimer) save();
  if (S.exporting || writing || pendingStores()) e.preventDefault();
});

/* ---------- wiring ---------- */

const showClock = () => { $('clock').textContent = `${clock(S.time)} / ${clock(duration())}`; };
on('time', showClock);
on('change', () => {
  if (!S.playing && S.time > duration()) engine.seek(duration());
  if ($('aspect').value !== S.project.aspect) applyFrame();
  showClock();
  updateTools();
  renderTransTab();
});
on('select', () => {
  if (S.sel?.kind === 'trans') showTab('trans');
  updateTools();
  renderTransTab();
});
on('media', renderLibrary);
on('mode', () => {
  renderLibrary();
  document.querySelector('[data-tab=trans]').hidden = !!S.animId;
  showTab(S.animId ? 'anim' : 'media');
});
on('play', () => {
  $('playIcon').setAttribute('href', S.playing ? '#i-pause' : '#i-play');
  document.querySelector('[data-act=play]').setAttribute('aria-label', S.playing ? 'Duraklat' : 'Oynat');
});

async function boot() {
  setZoom(S.zoom);
  renderTimeline();
  try {
    const list = await db.listProjects();
    const last = list.find((p) => p.id === localStorage.getItem(LAST)) ?? list[0];
    if (last) await openStored(last);
    else await switchTo(blankProject());
  } catch (e) {
    console.warn(e);
    toast('Kayıtlı projeler açılamadı. Değişiklikler sayfa kapanınca kaybolabilir.', 8000);
    if (!ready) await switchTo(blankProject());
  }
}
boot();

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch((e) => console.warn('sw', e));
