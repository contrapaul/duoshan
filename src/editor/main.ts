/**
 * DuoShan map builder page: wires the pure editor document, the three.js view,
 * the local store and the file format together. All logic lives in doc.ts,
 * store.ts and files.ts; this file is DOM glue.
 */
import './editor.css';
import { MapEditor, newMap } from './doc';
import { EditorView, type Picked } from './view';
import { saveMap, listMaps, loadLocalMap } from './store';
import { exportFileName, serializeMap, readMapFile } from './files';
import { MAP_LIMITS, type SignDef } from '../sim/map';
import { ARENAS } from '../sim/arena';
import { mapFromArena } from '../sim/map';
import { imageFileToDataUrl } from './images';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>('view');
const inspectorBody = $('inspector-body');
const inspectorTitle = $('inspector-title');
const statusEl = $('status');
const countsEl = $('counts');
const helpEl = $('help');
const dialogEl = $('dialog');

const editor = new MapEditor(newMap());
const view = new EditorView(canvas);
declare global { interface Window { __editor: MapEditor; __view: EditorView } }
window.__editor = editor; window.__view = view;
let selection: Picked = null;
let autosaveTimer: ReturnType<typeof setTimeout> | undefined;

function setStatus(text: string) {
  statusEl.textContent = text;
}

function refresh() {
  view.rebuild(editor.map);
  applySelection(selection);
  updateTopbar();
  renderInspector();
}

function updateTopbar() {
  const m = editor.map;
  countsEl.textContent = `${m.boxes.length} of ${MAP_LIMITS.boxes} boxes · ${m.spawns.length} spawns · ${m.signs.length} of ${MAP_LIMITS.signs} signs`;
  ($('btn-undo') as HTMLButtonElement).disabled = !editor.canUndo;
  ($('btn-redo') as HTMLButtonElement).disabled = !editor.canRedo;
  const snap = ($('btn-snap') as HTMLButtonElement);
  snap.textContent = editor.snapOn ? 'Snap: on' : 'Snap: off';
  snap.setAttribute('aria-pressed', String(editor.snapOn));
}

function applySelection(picked: Picked) {
  if (!picked) {
    view.setSelected(null);
    return;
  }
  if (picked.kind === 'box' && !editor.map.boxes[picked.index]) return;
  if (picked.kind === 'spawn' && !editor.map.spawns[picked.index]) return;
  if (picked.kind === 'sign' && !editor.map.signs.some((s) => s.id === picked.id)) return;
  view.setSelected(picked);
}

function debounceAutosave() {
  clearTimeout(autosaveTimer);
  autosaveTimer = setTimeout(() => {
    const r = saveMap(window.localStorage, editor.map);
    if (!r.ok) setStatus(`save failed: ${r.error}`);
    else setStatus('autosaved');
  }, 1000);
}

editor.onChange(() => {
  refresh();
  debounceAutosave();
});

view.onPick = (picked) => {
  selection = picked;
  applySelection(picked);
  renderInspector();
};

view.onMoveEnd = (kind, ref, delta) => {
  const dx = delta.x, dy = delta.y, dz = delta.z;
  if (Math.abs(dx) < 1e-6 && Math.abs(dy) < 1e-6 && Math.abs(dz) < 1e-6) return;
  const m = editor.map;
  if (kind === 'box') {
    const i = ref as number;
    const b = m.boxes[i];
    if (!b) return;
    const err = editor.changeBox(i, {
      min: { x: b.min.x + dx, y: b.min.y + dy, z: b.min.z + dz },
      max: { x: b.max.x + dx, y: b.max.y + dy, z: b.max.z + dz },
    });
    if (err) setStatus(err);
  } else if (kind === 'spawn') {
    const i = ref as number;
    const s = m.spawns[i];
    if (!s) return;
    const err = editor.changeSpawn(i, { x: s.x + dx, z: s.z + dz });
    if (err) setStatus(err);
  } else if (kind === 'sign') {
    const s = m.signs.find((x) => x.id === ref);
    if (!s) return;
    const err = editor.changeSign(s.id, { x: s.x + dx, y: s.y + dy, z: s.z + dz });
    if (err) setStatus(err);
  }
};

/* ------- keyboard ------- */
window.addEventListener('keydown', (e) => {
  const t = e.target as HTMLElement;
  if (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA')) return;
  if (e.key === 'Delete' || e.key === 'Backspace') {
    deleteSelection();
    e.preventDefault();
  } else if (e.ctrlKey && e.key.toLowerCase() === 'z') {
    if (e.shiftKey) editor.redo();
    else editor.undo();
    e.preventDefault();
  } else if (e.key === 'Escape') {
    selection = null;
    applySelection(null);
    renderInspector();
  }
});

function deleteSelection() {
  if (!selection) return;
  let err: string | null = null;
  if (selection.kind === 'box') err = editor.removeBox(selection.index);
  else if (selection.kind === 'spawn') err = editor.removeSpawn(selection.index);
  else if (selection.kind === 'sign') err = editor.removeSign(selection.id);
  selection = null;
  if (err) setStatus(err);
  applySelection(null);
  renderInspector();
}

/* ------- palette ------- */
document.querySelectorAll<HTMLButtonElement>('#palette button[data-kind]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const msg = editor.addBox(btn.dataset.kind as 'wall' | 'obstacle' | 'bleacher' | 'stage');
    if (msg) setStatus(msg);
    else {
      selection = { kind: 'box', index: editor.map.boxes.length - 1 };
      applySelection(selection);
      renderInspector();
    }
  });
});
document.querySelectorAll<HTMLButtonElement>('#palette button[data-spawn]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const msg = editor.addSpawn(Number(btn.dataset.spawn) as 0 | 1);
    if (msg) setStatus(msg);
    else {
      selection = { kind: 'spawn', index: editor.map.spawns.length - 1 };
      applySelection(selection);
      renderInspector();
    }
  });
});
$('pal-sign').addEventListener('click', () => {
  pickImageAndMakeSign();
});

function pickImageAndMakeSign() {
  $('sign-input').click();
}

$('sign-input').addEventListener('change', async (e) => {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  let dataUrl: string;
  try {
    dataUrl = await imageFileToDataUrl(file);
  } catch (err) {
    setStatus(`image failed: ${(err as Error).message}`);
    return;
  }
  const before = new Set(Object.keys(editor.map.images));
  const msg = editor.addImage(dataUrl);
  if (msg) { setStatus(msg); return; }
  const newKey = Object.keys(editor.map.images).find((k) => !before.has(k));
  if (!newKey) return;
  const msg2 = editor.addSign(newKey);
  if (msg2) { setStatus(msg2); return; }
  const sign = editor.map.signs[editor.map.signs.length - 1]!;
  selection = { kind: 'sign', id: sign.id };
  applySelection(selection);
  renderInspector();
});

/* ------- top bar ------- */
$('btn-new').addEventListener('click', () => {
  openConfirm('New map?', 'Any unsaved changes to the current map are lost.', null, () => {
    editor.load(newMap());
    selection = null;
    applySelection(null);
    renderInspector();
    setStatus('new map');
  });
});

$('btn-open').addEventListener('click', () => {
  helpEl.classList.add('hidden');
  showOpenDialog();
});

$('btn-save').addEventListener('click', () => {
  const r = saveMap(window.localStorage, editor.map);
  setStatus(r.ok ? 'saved' : `save failed: ${r.error}`);
});

$('btn-export').addEventListener('click', () => {
  const text = serializeMap(editor.map);
  const blob = new Blob([text], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = exportFileName(editor.map);
  a.click();
  URL.revokeObjectURL(url);
  setStatus('exported');
});

$('btn-import').addEventListener('click', () => $('file-input').click());
$('file-input').addEventListener('change', async (e) => {
  const file = (e.target as HTMLInputElement).files?.[0];
  (e.target as HTMLInputElement).value = '';
  if (!file) return;
  const text = await file.text();
  const r = readMapFile(text);
  if (r.errors.length) {
    showDialog(`Import failed`, r.errors.map((x) => `<li>${x}</li>`).join(''), true);
    return;
  }
  if (r.map) {
    editor.load(r.map);
    selection = null;
    applySelection(null);
    renderInspector();
    dialogEl.classList.add('hidden');
    setStatus('imported');
  }
});

$('btn-play').addEventListener('click', () => {
  const r = saveMap(window.localStorage, editor.map);
  if (!r.ok) { setStatus(`save failed: ${r.error}`); return; }
  window.open(`/?map=local:${encodeURIComponent(editor.map.id)}`, '_blank');
});

$('btn-help').addEventListener('click', () => {
  helpEl.classList.toggle('hidden');
  helpEl.innerHTML = helpContent();
});

$('btn-undo').addEventListener('click', () => editor.undo());
$('btn-redo').addEventListener('click', () => editor.redo());
$('btn-snap').addEventListener('click', () => {
  editor.setSnapping(!editor.snapOn);
  updateTopbar();
});
$('btn-delete').addEventListener('click', () => deleteSelection());


/* ------- inspector ------- */
function numField(label: string, value: number, onChange: (n: number) => void, step = 0.25) {
  const wrap = document.createElement('label');
  wrap.textContent = label;
  const input = document.createElement('input');
  input.type = 'number';
  input.step = String(step);
  input.value = String(Math.round(value * 100) / 100);
  input.addEventListener('change', () => {
    const n = Number(input.value);
    if (Number.isFinite(n)) onChange(n);
  });
  wrap.appendChild(input);
  return wrap;
}

function selectField(label: string, options: [string, string][], value: string, onChange: (v: string) => void) {
  const wrap = document.createElement('label');
  wrap.textContent = label;
  const sel = document.createElement('select');
  for (const [v, t] of options) {
    const o = document.createElement('option');
    o.value = v; o.textContent = t;
    sel.appendChild(o);
  }
  sel.value = value;
  sel.addEventListener('change', () => onChange(sel.value));
  wrap.appendChild(sel);
  return wrap;
}

function textField(label: string, value: string, onChange: (v: string) => void) {
  const wrap = document.createElement('label');
  wrap.textContent = label;
  const input = document.createElement('input');
  input.type = 'text';
  input.value = value;
  input.addEventListener('change', () => {
    const v = input.value.trim();
    if (v) onChange(v);
  });
  wrap.appendChild(input);
  return wrap;
}

function renderInspector() {
  const m = editor.map;
  inspectorBody.innerHTML = '';
  if (!selection) {
    inspectorTitle.textContent = 'Map';
    inspectorBody.appendChild(textField('Name', m.name, (v) => { editor.setName(v); }));
    const row = document.createElement('div');
    row.className = 'row';
    row.appendChild(numField('Court half length', m.court.halfLength, (v) => editor.setCourt(v, m.court.halfWidth), 0.5));
    row.appendChild(numField('Court half width', m.court.halfWidth, (v) => editor.setCourt(m.court.halfLength, v), 0.5));
    inspectorBody.appendChild(row);
    const brow = document.createElement('div');
    brow.className = 'row';
    brow.appendChild(numField('Min X', m.bounds.minX, (v) => editor.setBounds({ ...m.bounds, minX: v })));
    brow.appendChild(numField('Max X', m.bounds.maxX, (v) => editor.setBounds({ ...m.bounds, maxX: v })));
    inspectorBody.appendChild(brow);
    const brow2 = document.createElement('div');
    brow2.className = 'row';
    brow2.appendChild(numField('Min Z', m.bounds.minZ, (v) => editor.setBounds({ ...m.bounds, minZ: v })));
    brow2.appendChild(numField('Max Z', m.bounds.maxZ, (v) => editor.setBounds({ ...m.bounds, maxZ: v })));
    inspectorBody.appendChild(brow2);
    inspectorBody.appendChild(numField('Height', m.bounds.height, (v) => editor.setBounds({ ...m.bounds, height: v }), 0.5));
    inspectorBody.appendChild(muted(`${m.boxes.length} of ${MAP_LIMITS.boxes} boxes, ${m.spawns.length} spawns, ${m.signs.length} of ${MAP_LIMITS.signs} signs`));
    return;
  }
  if (selection.kind === 'box') {
    const i = selection.index;
    const b = m.boxes[i];
    if (!b) { selection = null; renderInspector(); return; }
    inspectorTitle.textContent = `Box ${i + 1} (${b.kind})`;
    inspectorBody.appendChild(selectField('Kind', [['wall', 'Wall'], ['obstacle', 'Obstacle'], ['bleacher', 'Bleachers'], ['stage', 'Stage']], b.kind, (v) => editor.changeBox(i, { kind: v as typeof b.kind })));
    const brow = document.createElement('div');
    brow.className = 'row';
    brow.appendChild(numField('Min X', b.min.x, (v) => editor.changeBox(i, { min: { x: v } })));
    brow.appendChild(numField('Max X', b.max.x, (v) => editor.changeBox(i, { max: { x: v } })));
    inspectorBody.appendChild(brow);
    const brow2 = document.createElement('div');
    brow2.className = 'row';
    brow2.appendChild(numField('Min Y', b.min.y, (v) => editor.changeBox(i, { min: { y: v } })));
    brow2.appendChild(numField('Max Y', b.max.y, (v) => editor.changeBox(i, { max: { y: v } })));
    inspectorBody.appendChild(brow2);
    const brow3 = document.createElement('div');
    brow3.className = 'row';
    brow3.appendChild(numField('Min Z', b.min.z, (v) => editor.changeBox(i, { min: { z: v } })));
    brow3.appendChild(numField('Max Z', b.max.z, (v) => editor.changeBox(i, { max: { z: v } })));
    inspectorBody.appendChild(brow3);
    inspectorBody.appendChild(btn('Duplicate', () => { editor.duplicate('box', i); }));
    inspectorBody.appendChild(btn('Delete box', () => deleteSelection()));
    return;
  }
  if (selection.kind === 'spawn') {
    const i = selection.index;
    const s = m.spawns[i];
    if (!s) { selection = null; renderInspector(); return; }
    inspectorTitle.textContent = `${s.team === 0 ? 'Blue' : 'Red'} spawn ${i + 1}`;
    inspectorBody.appendChild(selectField('Team', [['0', 'Blue'], ['1', 'Red']], String(s.team), (v) => editor.changeSpawn(i, { team: Number(v) as 0 | 1 })));
    inspectorBody.appendChild(numField('X', s.x, (v) => editor.changeSpawn(i, { x: v })));
    inspectorBody.appendChild(numField('Z', s.z, (v) => editor.changeSpawn(i, { z: v })));
    inspectorBody.appendChild(numField('Yaw (deg)', (s.yaw * 180) / Math.PI, (v) => editor.changeSpawn(i, { yaw: (v * Math.PI) / 180 }), 15));
    inspectorBody.appendChild(btn('Duplicate', () => { editor.duplicate('spawn', i); }));
    inspectorBody.appendChild(btn('Delete spawn', () => deleteSelection()));
    return;
  }
  if (selection.kind === 'sign') {
    const s = m.signs.find((x) => x.id === (selection as { id: string }).id);
    if (!s) { selection = null; renderInspector(); return; }
    inspectorTitle.textContent = 'Sign';
    const imgKeys = Object.keys(m.images);
    inspectorBody.appendChild(selectField('Image', imgKeys.map((k) => [k, k] as [string, string]), s.image, (v) => editor.changeSign(s.id, { image: v })));
    inspectorBody.appendChild(btn('Add image', () => {
      pickFileInput(async (file) => {
        let dataUrl: string;
        try { dataUrl = await imageFileToDataUrl(file); } catch (e) { setStatus(`image failed: ${(e as Error).message}`); return; }
        const msg = editor.addImage(dataUrl);
        if (msg) { setStatus(msg); return; }
        const keys = Object.keys(editor.map.images).filter((k) => !imgKeys.includes(k));
        if (keys[0]) {
          editor.changeSign(s.id, { image: keys[0] });
          selection = { kind: 'sign', id: s.id };
          applySelection(selection);
          renderInspector();
        }
      });
    }));
    inspectorBody.appendChild(numField('X', s.x, (v) => editor.changeSign(s.id, { x: v })));
    inspectorBody.appendChild(numField('Y', s.y, (v) => editor.changeSign(s.id, { y: v })));
    inspectorBody.appendChild(numField('Z', s.z, (v) => editor.changeSign(s.id, { z: v })));
    inspectorBody.appendChild(numField('Yaw (deg)', (s.yaw * 180) / Math.PI, (v) => editor.changeSign(s.id, { yaw: (v * Math.PI) / 180 }), 15));
    inspectorBody.appendChild(numField('Width', s.width, (v) => editor.changeSign(s.id, { width: v }), 0.25));
    inspectorBody.appendChild(numField('Height', s.height, (v) => editor.changeSign(s.id, { height: v }), 0.25));
    inspectorBody.appendChild(btn('Snap to wall', () => snapSignToWall(s)));
    inspectorBody.appendChild(btn('Duplicate', () => { editor.duplicate('sign', s.id); }));
    inspectorBody.appendChild(btn('Delete sign', () => deleteSelection()));
    return;
  }
}

function btn(text: string, onClick: () => void) {
  const b = document.createElement('button');
  b.textContent = text;
  b.addEventListener('click', onClick);
  return b;
}

function muted(text: string) {
  const d = document.createElement('div');
  d.className = 'muted';
  d.textContent = text;
  return d;
}

function snapSignToWall(sign: SignDef) {
  const m = editor.map;
  let best: { dist: number; x: number; z: number; yaw: number } | null = null;
  for (const b of m.boxes) {
    if (b.kind !== 'wall') continue;
    const candidates = [
      { dist: Math.abs(sign.x - b.max.x), x: b.max.x + 0.02, z: sign.z, nx: 1, nz: 0 },
      { dist: Math.abs(b.min.x - sign.x), x: b.min.x - 0.02, z: sign.z, nx: -1, nz: 0 },
      { dist: Math.abs(sign.z - b.max.z), x: sign.x, z: b.max.z + 0.02, nx: 0, nz: 1 },
      { dist: Math.abs(b.min.z - sign.z), x: sign.x, z: b.min.z - 0.02, nx: 0, nz: -1 },
    ];
    for (const c of candidates) {
      if (!best || c.dist < best.dist) {
        best = { dist: c.dist, x: c.x, z: c.z, yaw: Math.atan2(c.nz, c.nx) };
      }
    }
  }
  if (!best) { setStatus('no walls to snap to'); return; }
  const err = editor.changeSign(sign.id, { x: best.x, z: best.z, yaw: best.yaw });
  if (err) setStatus(err);
  else setStatus('snapped to wall');
}

function pickFileInput(onPick: (file: File) => void) {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'image/*';
  input.onchange = () => { const f = input.files?.[0]; if (f) onPick(f); };
  input.click();
}

/* ------- dialogs ------- */
function openConfirm(title: string, body: string, _no: string | null, yes: () => void) {
  dialogEl.innerHTML = '';
  dialogEl.className = '';
  dialogEl.appendChild(document.createTextNode(''));
  const h = document.createElement('h3');
  h.textContent = title;
  const p = document.createElement('div');
  p.textContent = body;
  const ok = btn('OK', () => { yes(); dialogEl.classList.add('hidden'); });
  const cancel = btn('Cancel', () => dialogEl.classList.add('hidden'));
  dialogEl.appendChild(h);
  dialogEl.appendChild(p);
  const row = document.createElement('div');
  row.className = 'row';
  row.appendChild(ok); row.appendChild(cancel);
  dialogEl.appendChild(row);
  dialogEl.classList.remove('hidden');
}

function showDialog(title: string, bodyHtml: string, isError: boolean) {
  dialogEl.innerHTML = '';
  dialogEl.className = isError ? 'error' : '';
  const h = document.createElement('h3');
  h.textContent = title;
  const body = document.createElement('div');
  body.innerHTML = bodyHtml;
  const ok = btn('OK', () => dialogEl.classList.add('hidden'));
  dialogEl.appendChild(h);
  dialogEl.appendChild(body);
  dialogEl.appendChild(ok);
  dialogEl.classList.remove('hidden');
}

function showOpenDialog() {
  const stored = listMaps(window.localStorage);
  dialogEl.innerHTML = '';
  dialogEl.className = '';
  const h = document.createElement('h3');
  h.textContent = 'Open';
  const ul = document.createElement('ul');
  for (const m of stored) {
    const li = document.createElement('li');
    const b = document.createElement('button');
    b.textContent = `${m.name} (saved ${new Date(m.savedAt).toLocaleDateString()})`;
    b.style.width = '100%';
    b.addEventListener('click', () => {
      const map = loadLocalMap(window.localStorage, m.id);
      if (map) {
        editor.load(map);
        selection = null;
        applySelection(null);
        dialogEl.classList.add('hidden');
        setStatus(`opened ${m.name}`);
      }
    });
    li.appendChild(b);
    ul.appendChild(li);
  }
  const sub = document.createElement('h3');
  sub.textContent = 'Built in';
  sub.style.marginTop = '0.8rem';
  ul.appendChild(sub);
  for (const a of ARENAS) {
    const li = document.createElement('li');
    const b = document.createElement('button');
    b.textContent = `${a.name} (copy)`;
    b.style.width = '100%';
    b.addEventListener('click', () => {
      const copy = mapFromArena(a);
      copy.id = `map-${Date.now().toString(36)}`;
      copy.name = a.name;
      editor.load(copy);
      selection = null;
      applySelection(null);
      dialogEl.classList.add('hidden');
      setStatus(`opened ${a.name}`);
    });
    li.appendChild(b);
    ul.appendChild(li);
  }
  dialogEl.appendChild(h);
  dialogEl.appendChild(ul);
  const close = btn('Close', () => dialogEl.classList.add('hidden'));
  dialogEl.appendChild(close);
  dialogEl.classList.remove('hidden');
}

function helpContent() {
  return `<h3>Help</h3>
  <ul>
    <li>Right mouse drag: look around. WASD: move (Shift faster, Q/E down/up).</li>
    <li>Click a box, spawn point or sign to select it. Drag the yellow arrows to move it.</li>
    <li>Palette: Box adds a box; Blue/Red spawn adds a spawn point; Sign adds a picture sign.</li>
    <li>Inspector fields change the selection. Delete key removes it; Ctrl+Z and Ctrl+Shift+Z undo and redo.</li>
    <li>Snap to the 0.25 m grid is on by default; the Snap button toggles it.</li>
    <li>Signs: pick a picture, type x/y/z/yaw/width/height, or use Snap to wall.</li>
  </ul>`;
}

/* ------- init ------- */
refresh();
setStatus('ready');
