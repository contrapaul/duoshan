/**
 * DuoShan map builder page: wires the pure editor document, the three.js view,
 * the local store and the file format together. The logic lives in doc.ts,
 * draw.ts, problems.ts, store.ts and files.ts; this file is DOM glue.
 */
import './editor.css';
import { GRID, MapEditor, extentOfAll, itemsOf, newMap, type Clip, type ItemKind, type Ref } from './doc';
import { drawnBoxes, type DrawTool, type Spot } from './draw';
import { nudgeOffset } from './nudge';
import { problemsOf } from './problems';
import { EditorView, type Mode, type Surface } from './view';
import { saveMap, listMaps, loadLocalMap } from './store';
import { exportFileName, serializeMap, readMapFile } from './files';
import { MAP_LIMITS, mapFromArena, type MapDoc, type SignDef } from '../sim/map';
import { ARENAS, type Box, type FlagStand, type MapPoint, type SpawnPoint } from '../sim/arena';
import { BOX_COLORS } from '../render/scene';
import { imageFileToDataUrl } from './images';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>('view');
const inspectorBody = $('inspector-body');
const inspectorTitle = $('inspector-title');
const statusEl = $('status');
const countsEl = $('counts');
const helpEl = $('help');
const dialogEl = $('dialog');
const hintEl = $('hint');

type Tool = DrawTool | 'spawn0' | 'spawn1' | 'spawn2' | 'ball' | 'flag0' | 'flag1' | 'sign';

const editor = new MapEditor(newMap());
const view = new EditorView(canvas);
declare global { interface Window { __editor: MapEditor; __view: EditorView } }
window.__editor = editor; window.__view = view;
let selection: Ref[] = [];
let tool: Tool | null = null;
/** The picture the sign tool will place. */
let signImage = '';
let clip: Clip = [];
let autosaveTimer: ReturnType<typeof setTimeout> | undefined;

function setStatus(text: string) {
  statusEl.textContent = text;
}

/** Runs a change; a refusal is shown, not thrown. */
function run(err: string | null): boolean {
  if (err) setStatus(err);
  return !err;
}

function select(refs: Ref[]) {
  selection = refs;
  view.setSelected(refs);
  updateTopbar();
  renderInspector();
}

function refresh() {
  view.rebuild(editor.map);
  // Undo can take away what was selected.
  select(selection.filter((r) => itemsOf(editor.map, r.kind)[r.index]));
}

function updateTopbar() {
  const m = editor.map;
  const problems = problemsOf(m).length;
  countsEl.textContent = `${m.boxes.length} of ${MAP_LIMITS.boxes} boxes`;
  $('btn-problems').textContent = problems ? `Problems ${problems}` : 'Problems';
  ($('btn-undo') as HTMLButtonElement).disabled = !editor.canUndo;
  ($('btn-redo') as HTMLButtonElement).disabled = !editor.canRedo;
  $('btn-snap').textContent = editor.snapOn ? 'Snap: on' : 'Snap: off';
  $('btn-snap').setAttribute('aria-pressed', String(editor.snapOn));
  $('btn-move').setAttribute('aria-pressed', String(view.mode === 'move'));
  $('btn-resize').setAttribute('aria-pressed', String(view.mode === 'resize'));
}

function setMode(mode: Mode) {
  view.mode = mode;
  select(selection);
}

function toggleSnap() {
  editor.setSnapping(!editor.snapOn);
  view.grid = editor.snapOn ? GRID : 0;
  select(selection);
}

function saveNow(done: string) {
  clearTimeout(autosaveTimer);
  autosaveTimer = undefined;
  const r = saveMap(window.localStorage, editor.map);
  setStatus(r.ok ? done : `save failed: ${r.error}`);
  return r.ok;
}

editor.onChange(() => {
  refresh();
  clearTimeout(autosaveTimer);
  // Opening a map is not a change: only save what has been worked on.
  if (editor.canUndo || editor.canRedo) autosaveTimer = setTimeout(() => saveNow('autosaved'), 1000);
});
window.addEventListener('pagehide', () => { if (autosaveTimer) saveNow('autosaved'); });

view.onPick = (ref, add) => {
  if (!ref) { if (!add) select([]); return; }
  const at = selection.findIndex((r) => r.kind === ref.kind && r.index === ref.index);
  if (!add) select([ref]);
  else select(at >= 0 ? selection.filter((_, i) => i !== at) : [...selection, ref]);
};

view.onMoveEnd = (d) => {
  if (!run(editor.moveItems(selection, d))) select(selection);
};

view.onResize = (box, done) => {
  setStatus(`${size(box.max.x - box.min.x)} x ${size(box.max.y - box.min.y)} x ${size(box.max.z - box.min.z)} m`);
  if (done && !run(editor.setBox(selection[0]!.index, box))) select(selection);
};

const size = (n: number) => String(Math.round(n * 100) / 100);

/* ------- placing ------- */
const HINTS: Record<Tool, string> = {
  wall: 'Drag to draw a wall, or click for a 4 m one.',
  obstacle: 'Drag out a block, or click for a 1 m one. It sits on whatever you press on.',
  stage: 'Drag out a platform, or click for a 3 m one.',
  stairs: 'Drag from the bottom of the stairs to the top: 2 m along climbs 1 m.',
  bleacher: 'Drag out a step of seats. Knocked-out players sit on them.',
  spawn0: 'Click where a Blue player starts. They face away from you.',
  spawn1: 'Click where a Red player starts. They face away from you.',
  spawn2: 'Click where anyone can start. They face away from you.',
  ball: 'Click where a ball starts.',
  flag0: 'Click where the Blue flag stands.',
  flag1: 'Click where the Red flag stands.',
  sign: 'Click a wall to hang the sign on it.',
};

function setTool(t: Tool | null) {
  tool = t;
  view.cancel();
  view.drawing = t !== null;
  canvas.classList.toggle('drawing', t !== null);
  for (const b of document.querySelectorAll<HTMLButtonElement>('#palette button')) b.setAttribute('aria-pressed', String(b.dataset.tool === t));
  hintEl.classList.toggle('hidden', !t);
  if (t) { hintEl.textContent = `${HINTS[t]} Shift keeps the tool. Esc stops.`; select([]); }
}

for (const b of document.querySelectorAll<HTMLButtonElement>('#palette button[data-tool]')) {
  b.addEventListener('click', () => {
    b.blur();
    const t = b.dataset.tool as Tool;
    if (t === tool) setTool(null);
    else if (t === 'sign') $('sign-input').click();
    else setTool(t);
  });
}

$('sign-input').addEventListener('change', async (e) => {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  const key = await addPicture(file);
  if (key) { signImage = key; setTool('sign'); }
});

/** Adds a picture to the map. Returns its key. */
async function addPicture(file: File): Promise<string | undefined> {
  let dataUrl: string;
  try {
    dataUrl = await imageFileToDataUrl(file);
  } catch (err) {
    setStatus(`image failed: ${(err as Error).message}`);
    return undefined;
  }
  const before = new Set(Object.keys(editor.map.images));
  if (!run(editor.addImage(dataUrl))) return undefined;
  return Object.keys(editor.map.images).find((k) => !before.has(k));
}

const onGrid = (v: number) => (editor.snapOn ? Math.round(v / GRID) * GRID : v);

/** Where a press sets things down: on a top face, or at the foot of a side face. */
function footOf(s: Surface): Spot {
  if (s.normal.y > 0.5) return { x: onGrid(s.point.x), y: Math.max(0, Math.round(s.point.y * 1000) / 1000), z: onGrid(s.point.z) };
  return { x: onGrid(s.point.x + s.normal.x * 0.5), y: 0, z: onGrid(s.point.z + s.normal.z * 0.5) };
}

view.onDraw = (from, to, done, keep) => {
  if (!tool) return;
  const a = footOf(from);
  const heading = view.camera.getWorldDirection(view.camera.position.clone());
  if (tool === 'wall' || tool === 'obstacle' || tool === 'stage' || tool === 'bleacher' || tool === 'stairs') {
    const g = editor.map.bounds;
    const still = Math.hypot(to.x - from.point.x, to.z - from.point.z) < 0.2;
    const inX = (v: number) => Math.min(g.maxX, Math.max(g.minX, onGrid(v))), inZ = (v: number) => Math.min(g.maxZ, Math.max(g.minZ, onGrid(v)));
    const boxes = drawnBoxes(tool, a, still ? a : { x: inX(to.x), y: a.y, z: inZ(to.z) }, heading, g.height);
    const e = boxes.length ? boxes.reduce((s, b) => ({ x: [Math.min(s.x[0]!, b.min.x), Math.max(s.x[1]!, b.max.x)], y: Math.max(s.y, b.max.y), z: [Math.min(s.z[0]!, b.min.z), Math.max(s.z[1]!, b.max.z)] }), { x: [Infinity, -Infinity], y: 0, z: [Infinity, -Infinity] }) : null;
    if (e) setStatus(`${size(e.x[1]! - e.x[0]!)} x ${size(e.y - a.y)} x ${size(e.z[1]! - e.z[0]!)} m`);
    view.showPreview(done ? [] : boxes);
    if (!done || !boxes.length) return;
    const n = editor.map.boxes.length;
    if (run(editor.addBoxes(boxes))) placed(boxes.map((_, i) => ({ kind: 'box', index: n + i })), keep);
    return;
  }
  if (!done) return;
  const last = (kind: ItemKind): Ref[] => [{ kind, index: itemsOf(editor.map, kind).length - 1 }];
  if (tool === 'ball') {
    if (run(editor.addBallSpawn(a))) placed(last('ball'), keep);
  } else if (tool === 'flag0' || tool === 'flag1') {
    if (run(editor.setFlag(tool === 'flag0' ? 0 : 1, a))) placed(last('flag'), false);
  } else if (tool === 'sign') {
    const side = Math.abs(from.normal.y) < 0.5;
    const h = 1.5;
    const ok = run(editor.addSign(signImage, side
      ? { x: from.point.x + from.normal.x * 0.02, y: Math.max(h / 2, from.point.y), z: from.point.z + from.normal.z * 0.02, yaw: Math.atan2(-from.normal.z, from.normal.x), height: h }
      : { x: a.x, y: a.y + 2, z: a.z, yaw: Math.atan2(heading.z, -heading.x), height: h }));
    if (ok) placed(last('sign'), keep);
  } else {
    const team = Number(tool.slice(5)) as 0 | 1 | 2;
    const yaw = Math.round(Math.atan2(-heading.z, heading.x) / (Math.PI / 4)) * (Math.PI / 4);
    if (run(editor.addSpawn(team, a, yaw))) placed(last('spawn'), keep);
  }
};

/** After placing: select it, unless the tool is kept for another. */
function placed(refs: Ref[], keep: boolean) {
  if (keep) return;
  setTool(null);
  select(refs);
}

/* ------- keyboard ------- */
window.addEventListener('keyup', (e) => view.fly.keyUp(e.code));
window.addEventListener('keydown', (e) => {
  const t = e.target as HTMLElement;
  if (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA') return;
  const key = e.key.toLowerCase();
  if (e.ctrlKey || e.metaKey) {
    if (key === 'z') { if (e.shiftKey) editor.redo(); else editor.undo(); }
    else if (key === 'y') editor.redo();
    else if (key === 'd') duplicate();
    else if (key === 'c' && selection.length) { clip = editor.copyItems(selection); setStatus(`copied ${clip.length}`); }
    else if (key === 'v') paste(clip);
    else if (key === 's') saveNow('saved');
    else return;
    e.preventDefault();
    return;
  }
  const look = view.camera.getWorldDirection(view.camera.position.clone());
  const step = (editor.snapOn ? GRID : 0.05) * (e.shiftKey ? 4 : 1);
  const nudge = nudgeOffset(e.key, look.x, look.z, step);
  if (nudge) { if (selection.length) run(nudgeBy(nudge)); e.preventDefault(); }
  else if (e.key === 'Delete' || e.key === 'Backspace') { deleteSelection(); e.preventDefault(); }
  else if (e.key === 'Escape') { if (view.cancel()) return; if (tool) setTool(null); else select([]); }
  else if (key === 'f') view.frame(selection);
  else if (key === 'r') turnSelection();
  else if (key === 'g') toggleSnap();
  else if (key === '1') setMode('move');
  else if (key === '2') setMode('resize');
  else view.fly.keyDown(e.code);
});

const nudgeBy = (d: { x: number; y: number; z: number }) => editor.moveItems(selection, d);

function deleteSelection() {
  if (!selection.length) return;
  const refs = selection;
  selection = [];
  run(editor.removeItems(refs));
}

function turnSelection() {
  if (selection.length) run(editor.turnItems(selection));
}

function duplicate() {
  if (selection.length) paste(editor.copyItems(selection));
}

/** Sets copies down a metre along from where they were copied. */
function paste(things: Clip) {
  if (!things.length) return;
  const r = editor.pasteItems(things, { x: 1, y: 0, z: 1 });
  if (typeof r === 'string') setStatus(r);
  else select(r);
}

/* ------- top bar ------- */
$('btn-new').addEventListener('click', () => {
  openMap(newMap(), 'new map');
});

$('btn-open').addEventListener('click', () => {
  helpEl.classList.add('hidden');
  showOpenDialog();
});

$('btn-save').addEventListener('click', () => {
  saveNow('saved');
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
    showDialog(`Import failed`, r.errors, true);
    return;
  }
  if (r.map) {
    openMap(r.map, 'imported');
  }
});

$('btn-play').addEventListener('click', () => {
  if (!saveNow('saved')) return;
  window.open(`/?map=local:${encodeURIComponent(editor.map.id)}`, '_blank');
});

$('btn-help').addEventListener('click', () => {
  helpEl.classList.toggle('hidden');
  helpEl.innerHTML = helpContent();
});

$('btn-undo').addEventListener('click', () => editor.undo());
$('btn-redo').addEventListener('click', () => editor.redo());
$('btn-snap').addEventListener('click', toggleSnap);
$('btn-move').addEventListener('click', () => setMode('move'));
$('btn-resize').addEventListener('click', () => setMode('resize'));
$('btn-problems').addEventListener('click', showProblems);
// Keys belong to the view: a pressed button must not swallow Space or Enter afterwards.
$('topbar').addEventListener('click', (e) => { if (e.detail) (e.target as HTMLElement).blur(); });

/** Swaps in another map, with a fresh history, looking at all of it. */
function openMap(map: MapDoc, said: string) {
  if (autosaveTimer) saveNow('saved');
  setTool(null);
  selection = [];
  editor.load(map);
  view.frame([]);
  dialogEl.classList.add('hidden');
  setStatus(said);
}

function showProblems() {
  const problems = problemsOf(editor.map);
  helpEl.classList.add('hidden');
  dialogEl.className = '';
  const h = document.createElement('h3');
  h.textContent = problems.length ? 'Problems' : 'No problems found';
  const ul = document.createElement('ul');
  for (const p of problems) {
    const li = document.createElement('li');
    if (p.ref) li.append(btn(p.text, () => { select([p.ref!]); view.frame([p.ref!]); }));
    else li.textContent = p.text;
    ul.append(li);
  }
  dialogEl.replaceChildren(h, ul, btn('Close', () => dialogEl.classList.add('hidden')));
}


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

function checkField(label: string, value: boolean, onChange: (v: boolean) => void) {
  const wrap = document.createElement('label');
  wrap.className = 'check';
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.checked = value;
  input.addEventListener('change', () => onChange(input.checked));
  wrap.append(input, label);
  return wrap;
}

function row(...items: HTMLElement[]) {
  const d = document.createElement('div');
  d.className = 'row';
  d.append(...items);
  return d;
}

const SWATCHES = ['#d9d4c7', '#2f5d8a', '#8a5a3c', '#6b7a8f', '#c83030', '#e0a030', '#3a8a50', '#7a4a9a', '#30343a'];

function colourField(refs: Ref[]) {
  const boxes = refs.map((r) => editor.map.boxes[r.index]!);
  const wrap = document.createElement('div');
  const input = document.createElement('input');
  input.type = 'color';
  input.setAttribute('aria-label', 'Colour');
  input.value = boxes[0]!.colour ?? `#${BOX_COLORS[boxes[0]!.kind].toString(16).padStart(6, '0')}`;
  input.addEventListener('change', () => run(editor.setColour(refs, input.value)));
  const sw = document.createElement('div');
  sw.className = 'swatches';
  for (const c of SWATCHES) {
    const b = btn('', () => run(editor.setColour(refs, c)));
    b.style.background = c;
    b.title = c;
    b.setAttribute('aria-label', `Colour ${c}`);
    sw.append(b);
  }
  wrap.append(muted('Colour'), input, sw);
  return wrap;
}

function renderInspector() {
  const m = editor.map;
  inspectorBody.innerHTML = '';
  const add = (...els: HTMLElement[]) => inspectorBody.append(...els);
  // A typed value that is refused goes back to what it was.
  const set = (err: string | null) => { if (!run(err)) renderInspector(); };

  if (!selection.length) {
    inspectorTitle.textContent = 'Map';
    const g = m.bounds;
    const length = g.maxX - g.minX, width = g.maxZ - g.minZ;
    add(
      textField('Name', m.name, (v) => set(editor.setName(v))),
      selectField('Arena type', [['open', 'Open: no centre line'], ['court', 'Court: two halves']], m.open ? 'open' : 'court', (v) => set(editor.setOpen(v === 'open'))),
      muted(m.open ? 'Anyone can go anywhere. For teams, free-for-all, or Capture the Flag (needs both flags).' : 'Crossing the centre line puts you out. For Classic.'),
      row(numField('Ground length', length, (v) => set(editor.setGround(v, width, g.height)), 1), numField('Ground width', width, (v) => set(editor.setGround(length, v, g.height)), 1)),
      numField(m.bare ? 'Sky height (balls bounce off it)' : 'Roof height', g.height, (v) => set(editor.setGround(length, width, v)), 1),
    );
    if (!m.open) add(row(numField('Court length', m.court.halfLength * 2, (v) => set(editor.setCourt(v / 2, m.court.halfWidth)), 1), numField('Court width', m.court.halfWidth * 2, (v) => set(editor.setCourt(m.court.halfLength, v / 2)), 1)));
    add(
      checkField('Gym look (wood floor, roof, banners)', !m.bare, (v) => set(editor.setBare(!v))),
      muted(`${m.boxes.length} of ${MAP_LIMITS.boxes} boxes, ${m.spawns.length} spawns, ${m.ballSpawns?.length ?? 0} ball starts, ${m.flags?.length ?? 0} flags, ${m.signs.length} of ${MAP_LIMITS.signs} signs`),
    );
    return;
  }

  const common = () => add(row(btn('Duplicate', duplicate), btn('Turn', turnSelection), btn('Delete', deleteSelection)));
  const boxesOnly = selection.every((r) => r.kind === 'box');
  if (selection.length > 1) {
    const e = extentOfAll(m, selection)!;
    inspectorTitle.textContent = `${selection.length} things`;
    add(muted(`${size(e.max.x - e.min.x)} x ${size(e.max.y - e.min.y)} x ${size(e.max.z - e.min.z)} m together`));
    if (boxesOnly) add(colourField(selection));
    common();
    return;
  }

  const ref = selection[0]!;
  const i = ref.index;
  if (ref.kind === 'box') {
    const b = m.boxes[i]!;
    inspectorTitle.textContent = 'Box';
    const change = (f: (c: Box) => void) => { const c = structuredClone(b); f(c); set(editor.setBox(i, c)); };
    const place = (k: 'x' | 'y' | 'z', v: number) => change((c) => { c.max[k] += v - c.min[k]; c.min[k] = v; });
    const long = (k: 'x' | 'y' | 'z', v: number) => change((c) => { c.max[k] = c.min[k] + v; });
    add(
      selectField('Kind', [['wall', 'Wall'], ['obstacle', 'Block'], ['stage', 'Platform'], ['bleacher', 'Bleachers (seats)']], b.kind, (v) => change((c) => { c.kind = v as Box['kind']; })),
      muted('Size'),
      row(numField('Along X', b.max.x - b.min.x, (v) => long('x', v)), numField('Height', b.max.y - b.min.y, (v) => long('y', v)), numField('Along Z', b.max.z - b.min.z, (v) => long('z', v))),
      muted('Corner (lowest X, height off the ground, lowest Z)'),
      row(numField('X', b.min.x, (v) => place('x', v)), numField('Up', b.min.y, (v) => place('y', v)), numField('Z', b.min.z, (v) => place('z', v))),
      colourField(selection),
    );
    common();
    return;
  }
  if (ref.kind === 'sign') {
    const s = m.signs[i]!;
    inspectorTitle.textContent = 'Sign';
    const patch = (p: Partial<SignDef>) => set(editor.changeSign(s.id, p));
    add(
      selectField('Picture', Object.keys(m.images).map((k, n) => [k, `Picture ${n + 1}`] as [string, string]), s.image, (v) => patch({ image: v })),
      btn('Add picture', () => pickFileInput(async (file) => { const key = await addPicture(file); if (key) patch({ image: key }); })),
      row(numField('Width', s.width, (v) => patch({ width: v })), numField('Height', s.height, (v) => patch({ height: v }))),
      row(numField('X', s.x, (v) => patch({ x: v })), numField('Up', s.y, (v) => patch({ y: v })), numField('Z', s.z, (v) => patch({ z: v }))),
      numField('Facing (degrees)', (s.yaw * 180) / Math.PI, (v) => patch({ yaw: (v * Math.PI) / 180 }), 15),
    );
    common();
    return;
  }
  const p = itemsOf(m, ref.kind)[i] as MapPoint;
  const patch = (q: Partial<MapPoint>) => set(editor.changePoint(ref, q));
  if (ref.kind === 'spawn') {
    const s = p as SpawnPoint;
    inspectorTitle.textContent = 'Spawn point';
    add(
      selectField('For', [['0', 'Blue'], ['1', 'Red'], ['2', 'Anyone']], String(s.team), (v) => set(editor.changeSpawn(i, { team: Number(v) as 0 | 1 | 2 }))),
      numField('Facing (degrees)', (s.yaw * 180) / Math.PI, (v) => set(editor.changeSpawn(i, { yaw: (v * Math.PI) / 180 })), 15),
    );
  } else if (ref.kind === 'flag') {
    inspectorTitle.textContent = `${(p as FlagStand).team ? 'Red' : 'Blue'} flag`;
    add(muted('Capture the Flag needs an open arena and both flags. Teams score at their own stand.'));
  } else inspectorTitle.textContent = 'Ball start';
  add(row(numField('X', p.x, (v) => patch({ x: v })), numField('Up', p.y ?? 0, (v) => patch({ y: v })), numField('Z', p.z, (v) => patch({ z: v }))));
  common();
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

function pickFileInput(onPick: (file: File) => void) {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'image/*';
  input.onchange = () => { const f = input.files?.[0]; if (f) onPick(f); };
  input.click();
}

/* ------- dialogs ------- */
/** `lines` can hold text from an imported file, so it is never parsed as HTML. */
function showDialog(title: string, lines: string[], isError: boolean) {
  dialogEl.innerHTML = '';
  dialogEl.className = isError ? 'error' : '';
  const h = document.createElement('h3');
  h.textContent = title;
  const body = document.createElement('ul');
  for (const line of lines) { const li = document.createElement('li'); li.textContent = line; body.append(li); }
  const ok = btn('OK', () => dialogEl.classList.add('hidden'));
  dialogEl.appendChild(h);
  dialogEl.appendChild(body);
  dialogEl.appendChild(ok);
  dialogEl.classList.remove('hidden');
}

function showOpenDialog() {
  if (autosaveTimer) saveNow('saved');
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
        openMap(map, `opened ${m.name}`);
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
      openMap(copy, `opened a copy of ${a.name}`);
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
    <li><b>Build:</b> pick a tool on the left, then drag on the ground or on top of something. A click makes a standard size. Hold Shift to keep the tool.</li>
    <li><b>Look round:</b> right drag turns, W A S D flies (Q down, E up, Shift faster), the wheel zooms to the cursor, middle drag pans, Alt and drag circles. F looks at what is selected, or at the whole map.</li>
    <li><b>Select:</b> click. Shift and click adds more. Esc lets go.</li>
    <li><b>Change:</b> 1 moves with the arrows, 2 pulls a box's faces. Arrow keys nudge, Page Up and Page Down raise and lower, Shift goes further. R turns a quarter turn. G turns the grid on or off.</li>
    <li><b>Ctrl or Cmd with:</b> Z undo, Shift+Z redo, C copy, V paste, D duplicate, S save. Delete removes.</li>
    <li><b>Arena type</b> (click empty ground): Court has a centre line. Open has none, for free-for-all and Capture the Flag. Play asks which.</li>
    <li><b>Climbing:</b> players walk up steps of 0.35 m or less, and can jump onto things up to 0.9 m high. The Stairs tool makes steps they can walk.</li>
    <li>Maps save in this browser by themselves. Export makes a file to share.</li>
  </ul>`;
}

/* ------- init ------- */
refresh();
view.frame([]);
setStatus('ready');
