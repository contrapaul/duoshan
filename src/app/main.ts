/**
 * Tech demo entry: offline Practice in the greybox Classic Gym vs bots
 * (PROJECT_PLAN.md Phase 0/1). The referee (`src/sim`) runs locally here at a
 * fixed 60 Hz; the same code runs in the Durable Object for online play.
 */
import { botInputs, createBrain, type BotBrain, type Difficulty } from '../bots/bot';
import { ARENAS, CLASSIC_GYM } from '../sim/arena';
import { createGame, defaultBallTypes, modesFor, step } from '../sim/game';
import { DT, FFA } from '../sim/tuning';
import type { BallType } from '../sim/tuning';
import type { GameState, Mode, PlayerInput, SimEvent } from '../sim/types';
import { GameView, snapPositions, type Snap } from '../render/view';
import type { Quality } from '../render/scene';
import { applySnapshot } from '../net/snapshot';
import { LocalPredictor } from '../net/predict';
import { CommandClock } from '../net/commands';
import { EventQueue, placeBalls, placePlayers, SnapBuffer } from '../net/interp';
import type { Snapshot } from '../net/snapshot';
import { playEvents, unlockAudio } from './audio';
import { Hud } from './hud';
import { LocalInput } from './input';
import { OnlineSession, type WelcomeMsg } from './online';
import { loadLocalMap } from '../editor/store';
import { buildSigns } from '../render/signs';
import { mapFromArena, toArena, type MapDoc } from '../sim/map';
import { hideEndScreen, showEndScreen } from './endscreen';
import { ACTIONS, ACTION_LABELS, DEFAULT_BINDINGS, formatKey, loadBindings, saveBindings, type Action } from './keys';

const LOCAL = 0;
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

interface Settings { arena: string; mode: Mode; teamSize: number; difficulty: Difficulty; quality: Quality; balls: string; slowmo: string; sensitivity: number; fov: number }

/** Put the last-used settings back into the menu. Only on page load, never on Play. */
function restoreSettings(): void {
  let saved: Partial<Settings> = {};
  try { saved = JSON.parse(localStorage.getItem('duoshan.settings') ?? '{}') as Partial<Settings>; } catch { /* private mode */ }
  for (const [k, v] of Object.entries(saved)) {
    const el = document.getElementById(`opt-${k}`) as HTMLSelectElement | HTMLInputElement | null;
    // Ignore saved values the menu no longer offers (e.g. a removed option).
    if (el && (!(el instanceof HTMLSelectElement) || [...el.options].some((o) => o.value === String(v)))) el.value = String(v);
  }
  const fovEl = document.getElementById('opt-fov') as HTMLInputElement | null;
  if (fovEl) {
    const fov = Number(saved.fov);
    if (saved.fov !== undefined && !Number.isNaN(fov)) fovEl.value = String(Math.min(100, Math.max(60, fov)));
    $('fov-val').textContent = `${fovEl.value}°`;
  }
}

/** Render the key bindings list in the menu. Rebuilt whenever bindings change. */
function buildKeybinds(): void {
  const wrap = $('keybinds');
  const bindings = loadBindings();
  wrap.innerHTML = '<h3>Key bindings</h3>' + ACTIONS.map((a) =>
    `<div class="krow"><span>${ACTION_LABELS[a]}</span><span class="key" id="key-${a}">${formatKey(bindings[a])}</span><button data-action="${a}">Change</button></div>`,
  ).join('') + '<div class="regrow"><button id="reset-keys" class="secondary">Reset keys</button></div>';
  wrap.querySelectorAll<HTMLButtonElement>('button[data-action]').forEach((btn) => {
    btn.addEventListener('click', () => waitForKey(btn.dataset.action as Action, btn));
  });
  $<HTMLButtonElement>('reset-keys').onclick = () => {
    saveBindings({ ...DEFAULT_BINDINGS });
    if (input) input.bindings = loadBindings();
    buildKeybinds();
  };
}

/** Wait for the next key press to rebind one action. Esc cancels. */
function waitForKey(action: Action, btn: HTMLButtonElement): void {
  btn.textContent = 'Press a key...';
  const onKey = (e: KeyboardEvent) => {
    e.preventDefault();
    window.removeEventListener('keydown', onKey, true);
    if (e.code === 'Escape') { buildKeybinds(); return; }
    const bindings = loadBindings();
    bindings[action] = e.code;
    // Keep other actions on distinct keys if they were freed up.
    saveBindings(bindings);
    if (input) input.bindings = loadBindings();
    buildKeybinds();
  };
  window.addEventListener('keydown', onKey, true);
}

/** What the menu shows right now. */
function readSettings(): Settings {
  const get = (id: string) => ($(id) as HTMLSelectElement | HTMLInputElement);
  return {
    arena: get('opt-arena').value,
    mode: get('opt-mode').value as Mode,
    teamSize: Number(get('opt-teamSize').value),
    difficulty: get('opt-difficulty').value as Difficulty,
    quality: get('opt-quality').value as Quality,
    balls: get('opt-balls').value,
    slowmo: get('opt-slowmo').value,
    sensitivity: Number(get('opt-sensitivity').value),
    fov: Number(get('opt-fov').value),
  };
}

function ballMix(mix: string, players: number): BallType[] {
  const n = defaultBallTypes(players).length;
  if (mix === 'standard') return Array<BallType>(n).fill('standard');
  if (mix === 'bounce') return Array<BallType>(n).fill('bounce');
  if (mix === 'chaos') return Array.from({ length: n }, (_, i): BallType => (i % 2 ? 'heavy' : 'speed'));
  return defaultBallTypes(players);
}

let running: { stop: () => void } | undefined;
let input: LocalInput | undefined;
let hud: Hud | undefined;
let session: OnlineSession | undefined;

const ROOM_RE = /^[A-HJ-NP-Z2-9]{5}$/;

/** A map from the map builder's Play button: /?map=local:<id>. A room you create plays it too. */
const mapId = /^local:(.+)$/.exec(new URLSearchParams(location.search).get('map') ?? '')?.[1];
let playMap: MapDoc | undefined;
try { playMap = mapId ? loadLocalMap(localStorage, mapId) : undefined; } catch { playMap = undefined; }

async function start(): Promise<void> {
  const s = readSettings();
  try {
    const prev = JSON.parse(localStorage.getItem('duoshan.settings') ?? '{}') as Record<string, unknown>;
    localStorage.setItem('duoshan.settings', JSON.stringify({ ...prev, ...s }));
  } catch { /* ignore */ }
  running?.stop();
  unlockAudio();
  $('menu').classList.add('hidden');
  $('loading').classList.remove('hidden');

  // Modes other than Classic need an open arena, so a map from the builder.
  const mode = playMap && modesFor(playMap).includes(s.mode) ? s.mode : 'classic';
  const players = mode === 'ffa' ? Math.min(FFA.maxPlayers, s.teamSize * 2) : s.teamSize * 2;
  const state = createGame({ mode, seed: (Date.now() & 0xffffff) | 1, teamSize: s.teamSize, humans: [LOCAL], ballTypes: ballMix(s.balls, players), fullSlow: s.slowmo === 'full',
    arena: playMap ? toArena(playMap) : ARENAS.find((a) => a.id === s.arena) ?? ARENAS[0]! });
  const brains = new Map<number, BotBrain>();
  for (const p of state.players) if (p.bot) brains.set(p.id, createBrain(p, s.difficulty, state.rng.s + p.id));

  $('pause-title').textContent = 'Paused';
  $('room-share').classList.add('hidden');
  const canvas = $<HTMLCanvasElement>('game');
  const view = await GameView.create(canvas, state, LOCAL, s.quality);
  view.setFov(s.fov);
  if (playMap) view.scene.add(buildSigns(playMap));
  input ??= new LocalInput(canvas);
  input.bindings = loadBindings();
  input.sensitivity = s.sensitivity / 1000;
  input.yaw = state.players[LOCAL]!.yaw;
  hud = new Hud(LOCAL);
  const h = hud;
  $('loading').classList.add('hidden');
  $('hud').classList.remove('hidden');

  const onResize = () => view.resize(window.innerWidth, window.innerHeight);
  onResize();
  window.addEventListener('resize', onResize);
  input.onToggleView = () => { view.thirdPerson = !view.thirdPerson; };
  let paused = false;
  input.onPauseChange = (p) => {
    paused = p;
    // The end-of-match screen owns the overlay while it is up.
    if (!$('endscreen').classList.contains('hidden')) return;
    $('pause').classList.toggle('hidden', !p);
  };
  canvas.onclick = () => { if (!input?.locked) input?.lock(); };
  $('resume').onclick = () => input?.lock();
  input.lock();

  const inputs: PlayerInput[] = [];
  let prev: Snap = snapPositions(state);
  let acc = 0;
  let last = performance.now();
  let lastPhase = state.phase;
  const frameTimes: number[] = [];
  let simMs = 0;
  let perfText = '';
  let perfT = 0;
  let raf = 0;

  const frame = (now: number) => {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    frameTimes.push(dt * 1000);
    if (frameTimes.length > 120) frameTimes.shift();

    if (!paused) {
      acc += dt;
      const t0 = performance.now();
      while (acc >= DT) {
        prev = snapPositions(state);
        botInputs(state, brains, inputs);
        inputs[LOCAL] = input!.sample();
        const events = step(state, inputs);
        view.onEvents(state, events);
        view.stepPhysics(state.dt, state);
        h.onEvents(state, events);
        playEvents(events, LOCAL, state.timeScale);
        for (const e of events) {
          if (e.t === 'match_end') {
            showEndScreen({ state, local: LOCAL, matchEnd: { winner: e.winner, reason: e.reason }, onPlayAgain: () => void start(), onMenu: quitToMenu });
          }
        }
        // Knocked out: once the kill camera ends you're in the bleachers, so face the court.
        if (events.some((e) => e.t === 'ko' && e.player === LOCAL)) {
          input!.yaw = view.seatYaw(state, LOCAL);
          input!.pitch = -0.3;
        }
        if (events.some((e) => e.t === 'revive' && e.player === LOCAL) || (state.phase === 'countdown' && lastPhase !== 'countdown')) {
          input!.yaw = state.players[LOCAL]!.yaw;
          input!.pitch = 0;
        }
        lastPhase = state.phase;
        acc -= DT;
      }
      simMs = simMs * 0.9 + (performance.now() - t0) * 0.1;
    }
    // Animation clocks follow game time, so slow motion slows the characters too.
    view.render(state, prev, paused ? 1 : acc / DT, dt * state.timeScale, { yaw: input!.yaw, pitch: input!.pitch });
    document.body.classList.toggle('slowmo', state.timeScale < 0.95);

    perfT -= dt;
    if (perfT <= 0) {
      perfT = 0.5;
      const sorted = [...frameTimes].sort((a, b) => a - b);
      const avg = frameTimes.reduce((a, b) => a + b, 0) / frameTimes.length;
      const p95 = sorted[Math.floor(sorted.length * 0.95)] ?? 0;
      const info = view.renderer.info.render;
      perfText = `${Math.round(1000 / avg)} fps · p95 ${p95.toFixed(1)} ms · sim ${simMs.toFixed(2)} ms · ${info.calls} draws · ${state.players.length} players`;
    }
    h.update(state, dt, perfText);
  };
  raf = requestAnimationFrame(frame);

  running = {
    stop: () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', onResize);
      view.renderer.dispose();
    },
  };
  (window as unknown as { duoshan: unknown }).duoshan = { state, view };
}

/**
 * Online (Phase 2b): create or join a room, then hand the WebSocket to the
 * frame loop. The referee's snapshots are truth; the local state is only a
 * container they are applied into.
 */
/**
 * Draw yourself in the present: the newest referee state for everything about
 * you, with position, movement and actions (charge, block, pickup) from local
 * prediction. Also keep the ball you hold in your hand (the drawn snapshot may
 * be from just before the pickup).
 */
function overlaySelf(state: GameState, latest: GameState, predictor: LocalPredictor, myId: number): void {
  const me = structuredClone(latest.players[myId]!);
  const p = predictor.player;
  if (p && me.life !== 'out') {
    me.pos = { ...p.pos };
    me.vel = { ...p.vel };
    me.onGround = p.onGround;
    me.sprinting = p.sprinting;
    me.crouching = p.crouching;
    me.slideT = p.slideT;
    me.diveT = p.diveT;
    me.action = structuredClone(p.action);
    me.held = p.held;
    // Released, but the referee's throw has not arrived: hold the final aim, ball in hand.
    if (p.held < 0 && latest.players[myId]!.held >= 0 && predictor.thrownFrom) {
      me.held = latest.players[myId]!.held;
      me.action = structuredClone(predictor.thrownFrom);
    }
  }
  state.players[myId] = me;
  if (me.held >= 0) {
    const b = state.balls[me.held];
    if (b) { b.state = 'held'; b.holder = myId; }
  }
}

/** Online rooms are 2 per side (4 players) while multiplayer is being tested. */
const ONLINE_TEAM_SIZE = 2;

async function startOnline(how: 'create' | 'join'): Promise<void> {
  const s = readSettings();
  try {
    const prev = JSON.parse(localStorage.getItem('duoshan.settings') ?? '{}') as Record<string, unknown>;
    localStorage.setItem('duoshan.settings', JSON.stringify({ ...prev, ...s }));
  } catch { /* ignore */ }
  const status = (text: string) => { $('online-status').textContent = text; };
  let code = how === 'join' ? $<HTMLInputElement>('join-code').value.trim().toUpperCase() : '';
  if (how === 'join' && !ROOM_RE.test(code)) { status('Room codes are 5 letters/digits (no O, I, 1, 0).'); return; }

  running?.stop();
  session?.close();
  unlockAudio();
  $('menu').classList.add('hidden');
  $('loading').classList.remove('hidden');

  let roomUrl = '';
  if (how === 'create') {
    // Your own map goes along without its signs: rooms do not carry pictures.
    const own = playMap && { map: mapFromArena(toArena(playMap)), mode: modesFor(playMap).includes(s.mode) ? s.mode : 'classic' };
    const res = await fetch('/api/rooms', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ teamSize: ONLINE_TEAM_SIZE, ...own }) });
    const data = await res.json().catch(() => ({})) as { code?: string; url?: string; error?: string };
    if (!res.ok || !data.code || !data.url) { showMenu(); status(`Could not create a room (${data.error ?? res.status}).`); return; }
    code = data.code;
    roomUrl = data.url;
  } else {
    const res = await fetch(`/api/rooms/${code}`);
    if (!res.ok) { showMenu(); status(`No such room (${code}). It may have expired.`); return; }
    roomUrl = `${location.origin}/r/${code}`;
  }

  // Local match state, filled in once welcome + view are ready.
  let state: GameState | undefined;
  let view: GameView | undefined;
  let h: Hud | undefined;
  let myId = -1;
  let prev: Snap | undefined;
  let lastPhase = '';
  // Newest referee state (prediction context); `state` is what is drawn, a little in the past.
  let latest: GameState | undefined;
  const buffer = new SnapBuffer();
  const predictor = new LocalPredictor();
  const clock = new CommandClock();
  // Readout (bottom left): biggest correction in the last half second, input round trip, snapshot delay.
  const sentAt = new Map<number, number>();
  let fixMax = 0, inputLag = 0, netT = 0, netText = 'online';
  let drawn: Snapshot | undefined;
  // Events wait until the drawn time reaches the tick they happened on.
  const pendingEvents = new EventQueue<SimEvent>();
  let raf = 0;
  let last = performance.now();

  const fail = (msg: string) => {
    session?.close();
    showMenu();
    status(msg);
  };
  const welcomeTimer = setTimeout(() => { if (!state) fail('Connection timed out.'); }, 10000);

  const handleEvents = (events: SimEvent[]): void => {
    if (!state || !view || !h) return;
    for (const e of events) {
      if (e.t === 'match_end') {
        showEndScreen({ state: state as GameState, local: myId, matchEnd: { winner: e.winner, reason: e.reason }, onPlayAgain: () => input?.lock(), onMenu: quitToMenu });
      }
    }
    view.onEvents(state, events);
    h.onEvents(state, events);
    playEvents(events, myId, state.timeScale);
    if (events.some((e) => e.t === 'ko' && e.player === myId)) {
      input!.yaw = view.seatYaw(state, myId);
      input!.pitch = -0.3;
    }
    if (events.some((e) => e.t === 'revive' && e.player === myId) || (state.phase === 'countdown' && lastPhase !== 'countdown')) {
      input!.yaw = state.players[myId]!.yaw;
      input!.pitch = 0;
    }
    lastPhase = state.phase;
  };

  session = new OnlineSession(code, $<HTMLInputElement>('opt-name').value.trim(), {
    onWelcome: (w: WelcomeMsg) => {
      myId = w.playerId;
      const opts = { seed: w.seed, teamSize: w.teamSize, humans: [myId], mode: w.mode, arena: w.arena ?? CLASSIC_GYM };
      const st = createGame(opts);
      for (const rp of w.players) {
        const p = st.players[rp.id];
        if (p) { p.name = rp.name; p.bot = rp.bot; }
      }
      state = st;
      latest = createGame(structuredClone(opts));
      void (async () => {
        const canvas = $<HTMLCanvasElement>('game');
        const v = await GameView.create(canvas, st, myId, s.quality);
        if (session?.closed || !state) return; // left while loading
        v.setFov(s.fov);
        view = v;
        clearTimeout(welcomeTimer);
        input ??= new LocalInput(canvas);
        input.bindings = loadBindings();
        input.sensitivity = s.sensitivity / 1000;
        input.yaw = st.players[myId]!.yaw;
        h = new Hud(myId);
        hud = h;
        $('pause-title').textContent = 'The match continues while you are away';
        $('room-share').innerHTML = `Room <b>${code}</b> · share <a href="${roomUrl}">${roomUrl}</a>`;
        $('room-share').classList.remove('hidden');
        prev = snapPositions(st);
        $('loading').classList.add('hidden');
        $('hud').classList.remove('hidden');
        const onResize = () => v.resize(window.innerWidth, window.innerHeight);
        onResize();
        window.addEventListener('resize', onResize);
        input.onToggleView = () => { v.thirdPerson = !v.thirdPerson; };
        input.onPauseChange = (p) => {
          if (!$('endscreen').classList.contains('hidden')) return;
          $('pause').classList.toggle('hidden', !p);
        };
        canvas.onclick = () => { if (!input?.locked) input?.lock(); };
        $('resume').onclick = () => input?.lock();
        input.lock();

        const frame = (now: number) => {
          raf = requestAnimationFrame(frame);
          if (!state || !view) return;
          const dt = Math.min(0.1, (now - last) / 1000);
          last = now;
          // Cosmetic physics (ragdolls, trails) run locally; the referee owns game time.
          view.stepPhysics(dt * state.timeScale, state);
          state.time += dt * state.timeScale;
          // Your own movement is predicted from the inputs you send; others are drawn from the snapshot buffer.
          for (const cmd of clock.frame(dt, input!.sample())) {
            const seq = session?.sendInput(cmd);
            if (seq === undefined || !latest) continue;
            predictor.advance(latest, seq, cmd, DT);
            sentAt.set(seq, now);
          }
          const f = buffer.frame(now, dt * 1000);
          if (f && f.a !== drawn) { applySnapshot(state, f.a); drawn = f.a; }
          if (drawn) for (const events of pendingEvents.due(drawn.tick)) handleEvents(events);
          if (latest) overlaySelf(state, latest, predictor, myId);
          const pred = {
            local: predictor.displayAt(clock.alpha),
            players: f ? placePlayers(f) : undefined,
            balls: f ? placeBalls(f) : undefined,
          };
          view.render(state, prev ?? snapPositions(state), 1, dt * state.timeScale, { yaw: input!.yaw, pitch: input!.pitch }, pred);
          document.body.classList.toggle('slowmo', state.timeScale < 0.95);
          netT -= dt;
          if (netT <= 0) {
            netT = 0.5;
            netText = `online · fix ${(fixMax * 100).toFixed(1)} cm · input lag ${Math.round(inputLag)} ms · view delay ${Math.round(buffer.delayMs)} ms`;
            fixMax = 0;
          }
          h!.update(state, dt, netText);
          if (state.phase !== lastPhase) { lastPhase = state.phase; }
        };
        raf = requestAnimationFrame(frame);
        running = { stop: () => { cancelAnimationFrame(raf); window.removeEventListener('resize', onResize); v.renderer.dispose(); } };
      })().catch(() => fail('Could not start the game view.'));
    },
    onSnapshot: (snap) => {
      if (!state || !latest) return; // first frames before the view is up
      buffer.push(snap, performance.now());
      applySnapshot(latest, snap);
      const ack = snap.acks.find((a) => a.id === myId);
      if (ack || !predictor.player) predictor.reconcile(latest, latest.players[myId]!, ack ? ack.seq : -1);
      if (ack) {
        fixMax = Math.max(fixMax, predictor.lastCorrection);
        // Time from sending a command to seeing the referee's answer to it.
        const t = sentAt.get(ack.seq);
        if (t !== undefined) inputLag = performance.now() - t;
        for (const k of sentAt.keys()) { if (k > ack.seq) break; sentAt.delete(k); }
      }
    },
    onEvents: (events) => {
      if (!state || !view || !h) return;
      // They happened just after the newest snapshot: play them when the drawn time gets there.
      pendingEvents.push(buffer.newest?.tick ?? 0, events);
    },    onRoster: (msg) => {
      if (!state) return;
      if (msg.t === 'joined') {
        const p = state.players[msg.player.id];
        if (p) { p.name = msg.player.name; p.bot = msg.player.bot; }
      } else {
        const p = state.players[msg.playerId];
        if (p) p.bot = true;
      }
    },
    onFull: () => fail('That room is full.'),
    onClosed: (reason) => {
      if (!state) { clearTimeout(welcomeTimer); fail(reason || 'Disconnected before the match started.'); }
      else { showMenu(); status(reason || 'Disconnected.'); }
    },
  });
  session.connect();
}

function quitToMenu(): void {
  hideEndScreen();
  running?.stop();
  running = undefined;
  session?.close();
  session = undefined;
  showMenu();
}

function showMenu(): void {
  document.exitPointerLock();
  $('pause').classList.add('hidden');
  $('hud').classList.add('hidden');
  $('menu').classList.remove('hidden');
}

const fovInput = document.getElementById('opt-fov') as HTMLInputElement;
fovInput.addEventListener('input', () => { $('fov-val').textContent = `${fovInput.value}°`; });
restoreSettings();
buildKeybinds();
$('play').onclick = () => void start();
$('online-create').onclick = () => void startOnline('create');
$('online-join').onclick = () => void startOnline('join');
$('join-code').addEventListener('keydown', (e) => { if (e.key === 'Enter') void startOnline('join'); });
$('quit').onclick = () => { quitToMenu(); };
// Share link: /r/CODE opens the menu with the code ready to join.
const shareMatch = /^\/r\/([A-HJ-NP-Z2-9]{5})/.exec(location.pathname);
if (mapId && !playMap) $('online-status').textContent = 'That map was not found in this browser. Save it in the map builder first.';
if (playMap) {
  $('online-status').textContent = `Playing your map: ${playMap.name}. A room you create uses this map${playMap.open ? ' and the mode above' : ''}, without its signs.`;
  const arenaEl = $<HTMLSelectElement>('opt-arena');
  arenaEl.selectedOptions[0]!.textContent = `Your map: ${playMap.name}`;
  arenaEl.disabled = true;
  if (playMap.open) {
    // More than one mode fits: choose in the menu, then Play.
    const modeEl = $<HTMLSelectElement>('opt-mode');
    for (const o of modeEl.options) {
      if (modesFor(playMap).includes(o.value as Mode)) continue;
      o.disabled = true;
      o.textContent += ' (needs a Blue and a Red flag)';
    }
    if (modeEl.selectedOptions[0]?.disabled) modeEl.value = 'classic';
    $('mode-row').classList.remove('hidden');
  } else void start();
} else if (shareMatch) {
  $<HTMLInputElement>('join-code').value = shareMatch[1]!;
  history.replaceState(null, '', '/');
  void startOnline('join');
}
const sbKey = () => input?.bindings?.scoreboard ?? 'Tab';
window.addEventListener('keydown', (e) => {
  if (e.code === 'KeyH') $('help').classList.toggle('hidden');
  // Hold Tab for the scoreboard (§4.9).
  if (e.code === sbKey() && hud) { e.preventDefault(); hud.showScoreboard = true; }
});
window.addEventListener('keyup', (e) => {
  if (e.code === sbKey() && hud) hud.showScoreboard = false;
});
