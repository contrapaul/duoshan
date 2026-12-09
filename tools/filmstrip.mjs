#!/usr/bin/env node
/**
 * Contact sheets from the Motion Lab (lab.html), headless. Builders and
 * reviewers run this to SEE animations, models and hits as PNG files.
 *
 *   node tools/filmstrip.mjs <preset|spec.json> [--out dir] [--only name]
 *
 * Presets: clips, impacts, bodies, all. A spec file is a JSON list of
 * { "name": "...", "kind": "clip" | "shot", ...ClipSpec or ShotSpec }.
 * It starts its own Vite server on a free port and stops it after.
 * Needs playwright-core (set PLAYWRIGHT_CORE to its folder if it is not
 * under ~/.pi/agent/npm/node_modules).
 */
/* global window */ // used inside page.evaluate callbacks, which run in the browser
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = resolve(import.meta.dirname, '..');
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const what = args[0] ?? 'all';
const outDir = resolve(opt('--out', '/tmp/duoshan-filmstrip'));
const only = opt('--only', '');

const idle = {};
const PRESETS = {
  clips: [
    ['idle', { kind: 'clip', input: idle, frames: 6, every: 0.25 }],
    ['run', { kind: 'clip', input: { speed: 5 }, warmup: 0.8, frames: 12, every: 0.05 }],
    ['strafe-right', { kind: 'clip', input: { speed: 4.5, forward: 0, strafe: 1 }, warmup: 0.6, frames: 12, every: 0.05, view: 'front' }],
    ['diagonal', { kind: 'clip', input: { speed: 4.5, forward: 0.7, strafe: 0.7 }, warmup: 0.6, frames: 12, every: 0.05, view: 'front' }],
    ['back-run', { kind: 'clip', input: { speed: 5, forward: -1 }, warmup: 0.8, frames: 12, every: 0.05 }],
    ['run-front', { kind: 'clip', input: { speed: 5 }, warmup: 0.8, frames: 12, every: 0.05, view: 'front' }],
    ['sprint-launch', { kind: 'clip', input: { speed: 6, sprinting: true }, frames: 12, every: 0.0667 }],
    ['sprint', { kind: 'clip', input: { speed: 7, sprinting: true }, warmup: 1.2, frames: 12, every: 0.05 }],
    ['run-aim', { kind: 'clip', input: { speed: 5, holding: true, action: 'aim', actionT: 0, windup: 0.25 }, warmup: 0.4, frames: 12, every: 0.05 }],
    ['dive', { kind: 'clip', input: { speed: 6, diveT: 0 }, frames: 18, every: 0.05 }],
    ['dive-side', { kind: 'clip', input: { speed: 6, diveT: 0, diveDir: 1.57 }, frames: 18, every: 0.05, view: 'front' }],
    ['crouch-walk', { kind: 'clip', input: { speed: 2.2, crouching: true }, frames: 12, every: 0.06 }],
    ['slide', { kind: 'clip', input: { speed: 8, sliding: true }, frames: 6, every: 0.1 }],
    ['jump', { kind: 'clip', input: { airborne: true }, frames: 6, every: 0.1 }],
    ['pickup', { kind: 'clip', input: { action: 'pickup', actionT: 0 }, frames: 6, every: 0.06 }],
    ['aim-windup', { kind: 'clip', input: { holding: true, action: 'aim', actionT: 0, windup: 0.5 }, frames: 12, every: 0.06 }],
    ['throw', { kind: 'clip', input: { holding: true, action: 'aim', actionT: 0, windup: 0.5 }, releaseAt: 0.55, warmup: 0.3, frames: 18, every: 0.04 }],
    ['throw-heavy', { kind: 'clip', input: { holding: true, action: 'aim', actionT: 0, windup: 0.9 }, releaseAt: 0.95, warmup: 0.6, frames: 18, every: 0.05 }],
    ['catch-ready', { kind: 'clip', input: { action: 'catch', actionT: 0 }, frames: 6, every: 0.06 }],
    ['block', { kind: 'clip', input: { holding: true, action: 'block', actionT: 0 }, frames: 6, every: 0.1 }],
    ['dash-right', { kind: 'clip', input: { dashT: 0, dashSide: 1, speed: 12 }, frames: 6, every: 0.04, view: 'front' }],
    ['sit', { kind: 'clip', warmup: 0.4, input: { sitting: true }, frames: 1, every: 0.1 }],
  ],
  impacts: [
    ['std-torso', { kind: 'shot', ball: 'standard', part: 'torso' }],
    ['std-head', { kind: 'shot', ball: 'standard', part: 'head' }],
    ['std-shin', { kind: 'shot', ball: 'standard', part: 'shinR' }],
    ['std-side', { kind: 'shot', ball: 'standard', part: 'torso', from: 'side', view: 'front' }],
    ['std-running', { kind: 'shot', ball: 'standard', part: 'torso', input: { speed: 4.5 } }],
    ['speed-torso', { kind: 'shot', ball: 'speed', part: 'torso' }],
    ['speed-head', { kind: 'shot', ball: 'speed', part: 'head' }],
    ['heavy-torso', { kind: 'shot', ball: 'heavy', part: 'torso' }],
    ['heavy-shin', { kind: 'shot', ball: 'heavy', part: 'shinL' }],
    ['heavy-back', { kind: 'shot', ball: 'heavy', part: 'torso', from: 'back' }],
  ],
  bodies: [
    ['fem-idle-side', { kind: 'clip', body: 'fem', frames: 1, view: 'side' }],
    ['fem-idle-front', { kind: 'clip', body: 'fem', frames: 1, view: 'front' }],
    ['fem-idle-three', { kind: 'clip', body: 'fem', frames: 1, view: 'three' }],
    ['masc-idle-side', { kind: 'clip', body: 'masc', frames: 1, view: 'side' }],
    ['masc-idle-front', { kind: 'clip', body: 'masc', frames: 1, view: 'front' }],
    ['masc-idle-three', { kind: 'clip', body: 'masc', frames: 1, view: 'three' }],
  ],
};
PRESETS.all = [...PRESETS.bodies, ...PRESETS.clips, ...PRESETS.impacts];

let list;
if (PRESETS[what]) list = PRESETS[what].map(([name, spec]) => ({ name, ...spec }));
else list = JSON.parse(readFileSync(what, 'utf8'));
if (only) list = list.filter((s) => s.name === only || s.name.startsWith(only));
// For presets without a body, render both builds.
list = list.flatMap((s) => (s.body ? [s] : [{ ...s, name: `${s.name}-masc`, body: 'masc' }, { ...s, name: `${s.name}-fem`, body: 'fem' }]));

const freePort = () => new Promise((res) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
const port = await freePort();
const vite = spawn(join(root, 'node_modules/.bin/vite'), ['--port', String(port), '--strictPort', '--host', '127.0.0.1'], { cwd: root, stdio: 'ignore' });
const stop = () => { try { vite.kill(); } catch { /* gone */ } };
process.on('exit', stop);

const pwDir = process.env.PLAYWRIGHT_CORE ?? join(homedir(), '.pi/agent/npm/node_modules/playwright-core');
const { chromium } = await import(pathToFileURL(join(pwDir, 'index.mjs')).href);
const url = `http://127.0.0.1:${port}/lab.html`;
for (let i = 0; i < 60; i++) {
  try { if ((await fetch(url)).ok) break; } catch { /* not up yet */ }
  await new Promise((r) => setTimeout(r, 250));
}
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(String(e)));
await page.goto(url);
await page.waitForFunction(() => window.lab?.ready, null, { timeout: 60000 });

mkdirSync(outDir, { recursive: true });
for (const s of list) {
  const { name, kind, ...spec } = s;
  const dataUrl = await page.evaluate(async ({ kind, spec }) => (kind === 'shot' ? window.lab.shotSheet(spec) : window.lab.clipSheet(spec)), { kind, spec });
  const file = join(outDir, `${name}.png`);
  writeFileSync(file, Buffer.from(dataUrl.split(',')[1], 'base64'));
  console.log(file);
}
await browser.close();
stop();
if (errors.length) { console.error(`console errors:\n${errors.join('\n')}`); process.exit(1); }
