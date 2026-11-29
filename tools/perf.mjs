// Frame-time probe: drives the real game loop in headless Chrome, spins the
// camera a full 360 degrees and walks the isles, and reports frame durations
// plus what ran on the slowest frames.
//   node tools/perf.mjs [url]
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const url = process.argv[2] ?? 'http://localhost:8124/';
let port = 0;

const chromePath = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const width = process.env.PERF_W ?? '960';
const height = process.env.PERF_H ?? '600';
const software = process.env.PERF_SWIFTSHADER === '1';
const profile = mkdtempSync(join(tmpdir(), 'skyflip-perf-'));

const gpuFlags = software ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : [];
const chrome = spawn(chromePath, [
  '--headless=new',
  '--hide-scrollbars',
  ...gpuFlags,
  '--disable-dev-shm-usage',
  '--no-first-run',
  '--no-default-browser-check',
  '--remote-allow-origins=*',
  `--user-data-dir=${profile}`,
  '--remote-debugging-port=0',
  `--window-size=${width},${height}`,
  'about:blank',
], { stdio: ['ignore', 'pipe', 'pipe'] });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function discoverPort() {
  const file = join(profile, 'DevToolsActivePort');
  for (let i = 0; i < 80; i += 1) {
    await sleep(200);
    if (existsSync(file)) {
      const line = readFileSync(file, 'utf8').split('\n')[0].trim();
      if (line) {
        port = Number(line);
        return;
      }
    }
  }
  throw new Error('Chrome never wrote DevToolsActivePort');
}

const probe = `(async () => {
  const g = window.__skyflip;
  const idle = { down: () => false };
  const g2 = (n) => +n.toFixed(2);

  g.shotMode = true;
  g.hud.showTitle(false);
  g.hud.hideEnd();
  document.getElementById('hud').classList.remove('hidden');
  g.state = 'playing';
  g.paused = false;
  g.frozen = false;
  g.player.reset(g.world.spawn);
  g.player.charges = 99;
  for (let i = 0; i < 90; i += 1) g.player.update(1 / 60, idle);

  const phases = { update: 0, aim: 0, animate: 0, render: 0, rebuild: 0 };
  const wrap = (obj, key, name) => {
    const fn = obj[key].bind(obj);
    obj[key] = (...args) => {
      const t = performance.now();
      const r = fn(...args);
      phases[name] += performance.now() - t;
      return r;
    };
  };
  wrap(g, 'update', 'update');
  wrap(g, 'aim', 'aim');
  wrap(g, 'animateScene', 'animate');
  wrap(g.renderer, 'render', 'render');

  let rebuilds = 0;
  const rebuildChunk = g.rebuildChunk.bind(g);
  g.rebuildChunk = (cx, cz) => {
    rebuilds += 1;
    const t = performance.now();
    rebuildChunk(cx, cz);
    phases.rebuild += performance.now() - t;
  };

  const longTasks = [];
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        longTasks.push({ start: entry.startTime, dur: entry.duration, name: entry.name, attribution: (entry.attribution ?? []).map((a) => a.name + ':' + a.containerType).join(',') });
      }
    }).observe({ entryTypes: ['longtask'] });
  } catch { /* older Chrome */ }

  const frames = [];
  let mode = 'warmup';
  let frameIndex = 0;
  let lastEnd = performance.now();
  const origFrame = g.frame.bind(g);

  g.frame = () => {
    const i = frameIndex;
    if (mode === 'spin') {
      g.player.yaw += (Math.PI * 2) / 220;
      g.player.pitch = Math.sin(i * 0.02) * 0.5;
    } else if (mode === 'walk') {
      g.player.yaw += (Math.PI * 2) / 700;
      g.input.keys.add('KeyW');
    } else if (mode === 'edit') {
      g.player.yaw += (Math.PI * 2) / 900;
      g.player.pitch = -0.9;
      g.input.keys.add('KeyW');
      // Real edits through the game's own action queue, alternating mine/place.
      if (i % 25 === 0) g.input.actions.push({ type: i % 50 === 0 ? 'break' : 'place' });
    }
    const start = performance.now();
    const gap = start - lastEnd;
    const programsBefore = g.renderer.info.programs.slice();
    for (const k of Object.keys(phases)) phases[k] = 0;
    const r0 = rebuilds;
    const heapBefore = performance.memory ? performance.memory.usedJSHeapSize : 0;
    origFrame();
    const end = performance.now();
    lastEnd = end;
    const heap = performance.memory ? performance.memory.usedJSHeapSize : 0;
    frames.push({
      i,
      mode,
      dur: end - start,
      gap,
      update: phases.update,
      aim: phases.aim,
      animate: phases.animate,
      render: phases.render,
      rebuilds: rebuilds - r0,
      rebuild: phases.rebuild,
      programs: g.renderer.info.programs.filter((p) => !programsBefore.includes(p)).map((p) => String(p.cacheKey ?? p.name).slice(0, 70)),
      heap,
      heapDrop: Math.max(0, heapBefore - heap),
      yaw: g.player.yaw,
      target: g.target ? g.target.x + ',' + g.target.y + ',' + g.target.z : null,
      camY: g.camera.position.y,
    });
    frameIndex += 1;
  };

  g.frame();

  const waitFrames = (n) => new Promise((resolve) => {
    let count = 0;
    const tick = () => {
      if (frameIndex >= n) resolve();
      else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });

  await waitFrames(5);
  // The HUD's first paint costs the compositor a one-off stall in headless
  // (backdrop blur). It lands on the first frame after the HUD is revealed, so
  // those frames stay in their own startup phase instead of being counted as
  // spin frames, and the stall is reported rather than hidden.
  await waitFrames(frameIndex + 40);
  mode = 'spin';
  const spinStart = frameIndex;
  await waitFrames(spinStart + 660);
  mode = 'walk';
  g.player.reset(g.world.spawn);
  g.player.charges = 99;
  const walkStart = frameIndex;
  await waitFrames(walkStart + 660);
  mode = 'edit';
  g.player.reset(g.world.spawn);
  g.player.charges = 99;
  g.player.pitch = -0.9;
  const editStart = frameIndex;
  await waitFrames(editStart + 660);
  mode = 'none';
  g.input.keys.clear();

  const summarize = (list) => {
    if (!list.length) return null;
    const stats = (values) => {
      const sorted = values.slice().sort((a, b) => a - b);
      const pct = (p) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];
      return {
        min: g2(sorted[0]),
        median: g2(pct(0.5)),
        p95: g2(pct(0.95)),
        max: g2(sorted[sorted.length - 1]),
        over50: values.filter((d) => d > 50).length,
      };
    };
    const detail = (f) => ({
      i: f.i,
      dur: g2(f.dur),
      gap: g2(f.gap),
      interval: g2(f.dur + f.gap),
      update: g2(f.update),
      aim: g2(f.aim),
      animate: g2(f.animate),
      render: g2(f.render),
      rebuilds: f.rebuilds,
      rebuildMs: g2(f.rebuild),
      programs: f.programs.length ? f.programs : undefined,
      heap: Math.round(f.heap / 1024),
      heapDrop: Math.round(f.heapDrop / 1024),
      yaw: g2(f.yaw),
      camY: g2(f.camY),
      target: f.target,
    });
    return {
      n: list.length,
      frameBody: stats(list.map((f) => f.dur)),
      interval: stats(list.map((f) => f.dur + f.gap)),
      worst: list.slice().sort((a, b) => (b.dur + b.gap) - (a.dur + a.gap)).slice(0, 10).map(detail),
    };
  };

  const startup = frames.filter((f) => f.mode === 'warmup');
  const spin = frames.filter((f) => f.mode === 'spin');
  const walk = frames.filter((f) => f.mode === 'walk');
  const edit = frames.filter((f) => f.mode === 'edit');
  const editRebuilds = edit.filter((f) => f.rebuilds > 0);
  const total = frames.reduce((sum, f) => sum + f.dur, 0);
  const perPhase = {
    update: g2(frames.reduce((s, f) => s + f.update, 0)),
    aim: g2(frames.reduce((s, f) => s + f.aim, 0)),
    animate: g2(frames.reduce((s, f) => s + f.animate, 0)),
    render: g2(frames.reduce((s, f) => s + f.render, 0)),
  };
  return JSON.stringify({
    startup: summarize(startup),
    spin: summarize(spin),
    walk: summarize(walk),
    edit: summarize(edit),
    editRebuild: {
      framesWithRebuild: editRebuilds.length,
      maxChunksInFrame: editRebuilds.reduce((max, f) => Math.max(max, f.rebuilds), 0),
      maxMsInFrame: g2(editRebuilds.reduce((max, f) => Math.max(max, f.rebuild), 0)),
    },
    rebuildTotal: rebuilds,
    totalFrameBody: g2(total),
    perPhase,
    longTasks: longTasks.filter((t) => t.dur > 20).map((t) => ({ start: g2(t.start), dur: g2(t.dur), name: t.name, attribution: t.attribution })),
  });
})()`;

async function main() {
  await discoverPort();
  let target = null;
  for (let i = 0; i < 40; i += 1) {
    await sleep(250);
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/list`);
      const list = await response.json();
      target = list.find((item) => item.type === 'page');
      if (target) break;
    } catch {
      // still starting
    }
  }
  if (!target) throw new Error('Chrome never exposed a page target');

  const socket = new WebSocket(target.webSocketDebuggerUrl);
  const pending = new Map();
  const errors = [];
  let id = 0;

  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const messageId = ++id;
    pending.set(messageId, { resolve, reject });
    socket.send(JSON.stringify({ id: messageId, method, params }));
  });

  socket.addEventListener('message', (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      const { resolve, reject } = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) reject(new Error(message.error.message));
      else resolve(message.result);
      return;
    }
    if (message.method === 'Runtime.exceptionThrown') {
      errors.push(message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text);
    }
    if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') {
      errors.push(message.params.args.map((arg) => arg.value ?? arg.description).join(' '));
    }
  });

  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('WebSocket to Chrome never opened')), 8000);
    socket.addEventListener('open', () => { clearTimeout(timer); resolve(); });
    socket.addEventListener('error', () => { clearTimeout(timer); reject(new Error('WebSocket error')); });
  });
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Page.navigate', { url });
  await sleep(3000);

  const result = await send('Runtime.evaluate', {
    expression: probe,
    returnByValue: true,
    awaitPromise: true,
  });
  if (result.exceptionDetails) {
    console.error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    process.exitCode = 1;
  } else {
    console.log(result.result.value);
  }
  for (const line of errors) console.log('ERROR', line);
  socket.close();
  chrome.kill();
  await sleep(300);
  process.exit(errors.length ? 1 : process.exitCode ?? 0);
}

main().catch((error) => {
  console.error(error);
  chrome.kill();
  process.exit(1);
});
