// Feature probe for the three additions: compass bearing, flip effect and
// break/pickup particles. Drives the real game objects and HUD, then asserts.
//   node tools/verify.mjs [url]
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const url = process.argv[2] ?? 'http://localhost:8123/';
let port = 0;

const chromePath = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const profile = mkdtempSync(join(tmpdir(), 'skyflip-verify-'));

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
  const checks = [];
  const check = (name, pass, detail) => checks.push({ name, pass: Boolean(pass), detail });
  const angleOf = () => {
    const match = document.getElementById('compass-needle').style.transform.match(/-?[0-9.]+/);
    return match ? Number(match[0]) : 0;
  };
  const distOf = () => parseInt(document.getElementById('compass-distance').textContent, 10);
  const angularDiff = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
  const nearest = () => {
    let best = null;
    let bestD = Infinity;
    for (const c of g.world.crystals) {
      if (c.collected) continue;
      const d = Math.hypot(c.x - g.player.position.x, c.y - g.player.position.y, c.z - g.player.position.z);
      if (d < bestD) { bestD = d; best = c; }
    }
    return { crystal: best, distance: bestD };
  };

  g.shotMode = true;
  g.hud.showTitle(false);
  g.hud.hideEnd();
  document.getElementById('hud').classList.remove('hidden');
  g.state = 'playing';
  g.paused = false;
  g.frozen = false;
  g.collected = 0;
  g.player.reset(g.world.spawn);
  g.player.gravityDir = -1;
  g.player.roll = 0;
  g.player.rollTarget = 0;
  g.player.yaw = 0;
  g.player.charges = 2;
  g.world.crystals.forEach((c) => { c.collected = false; g.showCrystal(c, true); });
  g.hud.setCrystals(0);

  // --- Compass ---
  g.updateCompass();
  const first = nearest();
  const px = g.player.position.x;
  const pz = g.player.position.z;
  const expectedAngle = Math.atan2(first.crystal.x - px, -(first.crystal.z - pz));
  out.compassStart = {
    visible: !document.getElementById('compass').classList.contains('hidden'),
    needle: +angleOf().toFixed(3),
    expected: +expectedAngle.toFixed(3),
    distance: distOf(),
    expectedDistance: Math.round(first.distance),
  };
  check('compass visible while crystals remain', out.compassStart.visible);
  check('compass points at the nearest crystal', angularDiff(angleOf(), expectedAngle) < 0.02, out.compassStart);
  check('compass shows the distance in blocks', distOf() === Math.round(first.distance), out.compassStart.distance);

  const startAngle = angleOf();
  g.player.position.z += 3;
  g.updateCompass();
  const moved = nearest();
  const movedExpected = Math.atan2(moved.crystal.x - g.player.position.x, -(moved.crystal.z - g.player.position.z));
  out.compassMoved = { needle: +angleOf().toFixed(3), expected: +movedExpected.toFixed(3), changed: +angularDiff(angleOf(), startAngle).toFixed(3) };
  check('compass updates as the player moves', angularDiff(angleOf(), startAngle) > 0.05 && angularDiff(angleOf(), movedExpected) < 0.02, out.compassMoved);

  // Inverted gravity rolls the camera by PI, so the same bearing mirrors.
  const flatAngle = angleOf();
  g.player.gravityDir = 1;
  g.player.roll = Math.PI;
  g.updateCompass();
  out.compassFlipped = { needle: +angleOf().toFixed(3), expected: +((-flatAngle) % (Math.PI * 2)).toFixed(3) };
  check('compass stays correct while gravity is flipped', angularDiff(angleOf(), -flatAngle) < 0.02, out.compassFlipped);
  g.player.gravityDir = -1;
  g.player.roll = 0;

  g.collected = 6;
  g.updateCompass();
  out.compassHidden = document.getElementById('compass').classList.contains('hidden');
  check('compass hides after the sixth crystal', out.compassHidden);
  g.collected = 0;
  g.updateCompass();

  // --- Flip effect (the real F key) ---
  g.player.reset(g.world.spawn);
  g.player.charges = 2;
  g.player.roll = 0;
  g.player.rollTarget = 0;
  g.sparks.length = 0;
  g.flipTilt = 0;
  g.shotMode = false;
  window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyF' }));
  g.shotMode = true;
  g.updateCamera(1 / 60);
  g.updateCamera(1 / 60);
  out.flip = {
    gravityUp: g.player.gravityDir,
    tiltTimer: +g.flipTilt.toFixed(3),
    sparks: g.sparks.length,
    flash: document.getElementById('flip-flash').classList.contains('run'),
    cameraTilt: +(g.camera.rotation.z - g.player.roll).toFixed(6),
    cameraZ: g.camera.rotation.z,
    playerRoll: g.player.roll,
    dir: g.flipTiltDir,
    stillPlaying: g.state === 'playing' && !g.paused,
  };
  check('F flips gravity', out.flip.gravityUp === 1, out.flip);
  check('flip plays a brief tilt', out.flip.tiltTimer > 0 && out.flip.tiltTimer <= 0.42 && Math.abs(out.flip.cameraTilt) > 0.005, out.flip);
  check('flip throws light particles', out.flip.sparks >= 12, out.flip.sparks);
  check('flip flashes and does not block play', out.flip.flash && out.flip.stillPlaying, out.flip);
  for (let i = 0; i < 40; i += 1) g.updateCamera(1 / 60);
  out.flipSettled = { tiltTimer: +g.flipTilt.toFixed(3), cameraRoll: +g.camera.rotation.z.toFixed(3), playerRoll: +g.player.roll.toFixed(3) };
  check('flip tilt settles back to the player roll', out.flipSettled.tiltTimer === 0 && Math.abs(out.flipSettled.cameraRoll - out.flipSettled.playerRoll) < 1e-6, out.flipSettled);

  // --- Break particles ---
  g.player.gravityDir = -1;
  g.player.roll = 0;
  g.player.rollTarget = 0;
  g.player.position.set(g.world.spawn.x, g.world.spawn.y, g.world.spawn.z);
  const pxm = Math.floor(g.world.spawn.x);
  const pzm = Math.floor(g.world.spawn.z);
  const surf = g.world.surfaceAt(pxm, pzm);
  g.camera.position.set(pxm + 0.5, surf + 2.4, pzm + 0.5);
  g.camera.rotation.set(-Math.PI / 2, 0, 0);
  const target = g.aim();
  g.cubeParticles.length = 0;
  const brokenBefore = g.world.get(target.x, target.y, target.z);
  g.input.actions.push({ type: 'break' });
  g.handleActions();
  out.break = {
    hit: Boolean(target),
    block: brokenBefore,
    cubes: g.cubeParticles.length,
    colour: g.cubeParticles[0] ? '#' + g.cubeParticles[0].colour.getHexString() : null,
    life: g.cubeParticles[0] ? +g.cubeParticles[0].life.toFixed(2) : null,
  };
  check('breaking a block spawns cube particles', out.break.hit && out.break.cubes >= 8, out.break);
  for (let i = 0; i < 80; i += 1) g.updateCubeParticles(1 / 60);
  out.breakFaded = g.cubeParticles.length;
  check('block particles fade quickly', out.breakFaded === 0, out.breakFaded);

  // --- Pickup particles, chime and counter pulse ---
  g.sparks.length = 0;
  g.cubeParticles.length = 0;
  const crest = document.getElementById('crystal-count').closest('.crest');
  crest.classList.remove('pulse');
  const crystal = g.world.crystals.find((c) => !c.collected);
  g.player.position.set(crystal.x, crystal.y, crystal.z);
  g.collectCrystal(crystal);
  out.pickup = {
    collected: g.collected,
    counter: document.getElementById('crystal-count').textContent,
    sparks: g.sparks.length,
    cubes: g.cubeParticles.length,
    life: g.cubeParticles[0] ? +g.cubeParticles[0].life.toFixed(2) : null,
    pulse: crest.classList.contains('pulse'),
    chime: typeof g.sound.chime === 'function',
  };
  check('crystal pickup bursts sparks', out.pickup.sparks >= 16 && out.pickup.cubes >= 8, out.pickup);
  check('crystal pickup pulses the counter', out.pickup.pulse && out.pickup.counter === String(out.pickup.collected), out.pickup);
  check('crystal pickup has a chime', out.pickup.chime);

  // --- Settings panel ---
  const fovInput = document.getElementById('set-fov');
  const sensitivityInput = document.getElementById('set-sensitivity');
  fovInput.value = '88';
  fovInput.dispatchEvent(new Event('input', { bubbles: true }));
  sensitivityInput.value = '0.0020';
  sensitivityInput.dispatchEvent(new Event('input', { bubbles: true }));
  document.getElementById('set-mute').click();
  let stored = null;
  try { stored = JSON.parse(localStorage.getItem('skyflip.settings') || 'null'); } catch { stored = null; }
  out.settings = {
    fov: g.baseFov,
    sensitivity: +g.input.sensitivity.toFixed(4),
    muted: g.sound.muted,
    label: document.getElementById('set-fov-value').textContent,
    stored,
  };
  check('settings apply FOV, sensitivity and mute', out.settings.fov === 88 && Math.abs(out.settings.sensitivity - 0.002) < 1e-9 && out.settings.muted, out.settings);
  check('settings persist to localStorage', stored !== null && stored.fov === 88 && stored.muted === true, stored);
  // Put the tuning back for the screenshots and any later probe.
  fovInput.value = '72';
  fovInput.dispatchEvent(new Event('input', { bubbles: true }));
  sensitivityInput.value = '0.0012';
  sensitivityInput.dispatchEvent(new Event('input', { bubbles: true }));
  document.getElementById('set-mute').click();
  out.settingsRestored = { fov: g.baseFov, sensitivity: g.input.sensitivity, muted: g.sound.muted };
  check('settings can be restored', out.settingsRestored.fov === 72 && Math.abs(out.settingsRestored.sensitivity - 0.0012) < 1e-9 && !out.settingsRestored.muted, out.settingsRestored);

  const failed = checks.filter((item) => !item.pass);
  return JSON.stringify({ checks, failed: failed.length, out });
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
  let failed = 1;
  if (result.exceptionDetails) {
    console.error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
  } else {
    const report = JSON.parse(result.result.value);
    for (const item of report.checks) {
      console.log(`${item.pass ? 'PASS' : 'FAIL'} ${item.name}`);
    }
    console.log(JSON.stringify(report.out));
    failed = report.failed;
  }
  for (const line of errors) console.log('ERROR', line);
  socket.close();
  chrome.kill();
  await sleep(400);
  process.exit(errors.length || failed ? 1 : 0);
}

main().catch((error) => {
  console.error(error);
  chrome.kill();
  process.exit(1);
});
