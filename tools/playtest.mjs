// Local gameplay probe (not part of the entry): launches headless Chrome,
// loads the game, and drives the real player, world and HUD through the core
// loop — landing, walking, jumping, flipping onto the ceiling, mining, placing,
// collecting the sixth crystal, falling, and restarting.
//   node tools/playtest.mjs [url]
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const url = process.argv[2] ?? 'http://localhost:8123/';
let port = 0;

const chromePath = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const profile = mkdtempSync(join(tmpdir(), 'skyflip-playtest-'));

const chrome = spawn(chromePath, [
  '--headless=new',
  '--hide-scrollbars',
  '--use-angle=swiftshader',
  '--enable-unsafe-swiftshader',
  '--disable-dev-shm-usage',
  '--no-first-run',
  '--no-default-browser-check',
  '--remote-allow-origins=*',
  `--user-data-dir=${profile}`,
  '--remote-debugging-port=0',
  '--window-size=1280,800',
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

const probe = `(() => {
  const g = window.__skyflip;
  const out = {};
  const idle = { down: () => false };
  const step = (n, input = idle) => { for (let i = 0; i < n; i += 1) g.player.update(1 / 60, input); };

  g.shotMode = true;
  g.hud.showTitle(false);
  document.getElementById('hud').classList.remove('hidden');
  g.state = 'playing';
  g.paused = false;
  g.player.reset(g.world.spawn);

  // 1. Land on the spawn island.
  step(240);
  out.land = { y: +g.player.position.y.toFixed(2), grounded: g.player.grounded };
  const groundY = g.player.position.y;

  // 2. Walk and jump.
  const before = { x: g.player.position.x, z: g.player.position.z };
  step(45, { down: (code) => code === 'KeyW' });
  out.walk = +Math.hypot(g.player.position.x - before.x, g.player.position.z - before.z).toFixed(2);
  out.spawn = { x: +g.player.spawn.x.toFixed(2), y: +g.player.spawn.y.toFixed(2), z: +g.player.spawn.z.toFixed(2) };
  g.player.reset(g.world.spawn);
  step(120);
  const jumpStart = g.player.position.y;
  g.player.update(1 / 60, { down: (code) => code === 'Space' });
  step(12);
  out.jumpHeight = +(g.player.position.y - jumpStart).toFixed(2);
  step(180);

  // 3. Flip onto the underside of the crown island.
  g.player.reset(g.world.spawn);
  step(180);
  const flipsBefore = g.player.charges;
  out.flipRequested = g.player.flip();
  step(600);
  out.ceil = {
    y: +g.player.position.y.toFixed(2),
    grounded: g.player.grounded,
    up: g.player.gravityDir,
    charges: g.player.charges,
    spentCharge: flipsBefore - g.player.charges,
    hudTag: document.getElementById('gravity-tag').textContent,
    hudFlipCount: document.getElementById('flip-count').textContent,
  };

  // 4. Walk on the ceiling without falling through.
  const ceilingY = g.player.position.y;
  step(60, { down: (code) => code === 'KeyD' });
  out.ceilWalk = { drifted: +Math.abs(g.player.position.y - ceilingY).toFixed(2), grounded: g.player.grounded };

  // 4b. The F key itself (not just player.flip) must spend a charge and repaint the HUD.
  g.player.reset(g.world.spawn);
  step(150);
  g.shotMode = false;
  window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyF' }));
  g.shotMode = true;
  out.flipKey = {
    up: g.player.gravityDir,
    charges: +document.getElementById('flip-count').textContent,
    tag: document.getElementById('gravity-tag').textContent,
    flippedClass: document.getElementById('gravity-tag').classList.contains('flipped'),
  };

  // 5. Mine and place a block with a real ray cast from the camera.
  g.player.gravityDir = -1;
  g.player.position.set(g.world.spawn.x, groundY, g.world.spawn.z);
  const px = Math.floor(g.world.spawn.x);
  const pz = Math.floor(g.world.spawn.z);
  const surf = g.world.surfaceAt(px, pz);
  g.camera.position.set(px + 0.5, surf + 2.4, pz + 0.5);
  g.camera.rotation.set(-Math.PI / 2, 0, 0);
  const target = g.aim();
  out.aimHit = Boolean(target);
  const keysBefore = g.world.blocks.size;
  g.input.actions.push({ type: 'break' });
  g.handleActions();
  out.mined = keysBefore - g.world.blocks.size;
  out.scoreAfterMine = g.score;
  // Aim one block up and place into the empty cell.
  g.camera.position.set(px + 0.5, surf + 3.2, pz + 0.5);
  g.camera.rotation.set(-Math.PI / 2 + 0.7, 0, 0);
  const placeHit = g.aim();
  if (placeHit) {
    const nx = placeHit.x + placeHit.normal.x;
    const ny = placeHit.y + placeHit.normal.y;
    const nz = placeHit.z + placeHit.normal.z;
    out.placeCellEmpty = !g.world.isSolid(nx, ny, nz);
    g.input.actions.push({ type: 'place' });
    g.handleActions();
    out.placed = g.world.isSolid(nx, ny, nz);
  }

  // 6. Collect every crystal and win.
  const remaining = g.world.crystals.filter((c) => !c.collected);
  remaining.forEach((c) => { g.player.position.set(c.x, c.y, c.z); g.collectCrystal(c); });
  out.win = {
    state: g.state,
    crystals: document.getElementById('crystal-count').textContent,
    endTitle: document.getElementById('end-title').textContent,
    endHidden: document.getElementById('end-screen').classList.contains('hidden'),
    score: g.score,
  };

  // 7. Fall off the world and lose.
  g.restart();
  g.player.position.set(g.world.spawn.x, -80, g.world.spawn.z);
  g.update(1 / 60);
  out.lose = {
    state: g.state,
    endTitle: document.getElementById('end-title').textContent,
    subtitle: document.getElementById('end-subtitle').textContent,
    hidden: document.getElementById('end-screen').classList.contains('hidden'),
  };

  // 7b. The clock running out is a separate, correctly worded ending.
  g.restart();
  g.timeLeft = 0.005;
  g.update(1 / 60);
  out.timeout = {
    state: g.state,
    subtitle: document.getElementById('end-subtitle').textContent,
    cause: document.getElementById('end-stats').textContent.replace(/\\s+/g, ' ').trim(),
  };

  // 8. Restart leaves a fresh, playable run.
  g.restart();
  out.restart = {
    state: g.state,
    time: g.timeLeft,
    crystals: g.collected,
    charges: g.player.charges,
    gravity: g.player.gravityDir,
    endHidden: document.getElementById('end-screen').classList.contains('hidden'),
    hudHidden: document.getElementById('hud').classList.contains('hidden'),
  };
  return JSON.stringify(out);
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
      // Chrome is still starting.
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
  await sleep(2500);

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
  await sleep(400);
  process.exit(errors.length ? 1 : process.exitCode ?? 0);
}

main().catch((error) => {
  console.error(error);
  chrome.kill();
  process.exit(1);
});
