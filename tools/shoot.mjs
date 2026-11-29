// Local screenshot driver (not part of the entry): launches headless Chrome
// with remote debugging, visits a staged scene, waits for window.__shotReady,
// prints console errors, and writes a JPEG. Usage:
//   node tools/shoot.mjs <url> <outfile> [width] [height]
import { spawn } from 'node:child_process';
import { writeFileSync, mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const url = process.argv[2];
const outfile = process.argv[3];
const width = Number(process.argv[4] ?? 1280);
const height = Number(process.argv[5] ?? 800);
let port = 0;

const chromePath = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const profile = mkdtempSync(join(tmpdir(), 'skyflip-profile-'));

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
  `--window-size=${width},${height}`,
  'about:blank',
], { stdio: ['ignore', 'pipe', 'pipe'] });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function getJson(path) {
  const response = await fetch(`http://127.0.0.1:${port}${path}`);
  return response.json();
}

async function discoverPort() {
  const file = join(profile, 'DevToolsActivePort');
  for (let i = 0; i < 80; i += 1) {
    await sleep(200);
    if (existsSync(file)) {
      try {
        const line = readFileSync(file, 'utf8').split('\n')[0].trim();
        if (line) {
          port = Number(line);
          return;
        }
      } catch {
        // Chrome is still writing the file on Windows; retry.
      }
    }
  }
  throw new Error('Chrome never wrote DevToolsActivePort');
}

async function main() {
  await discoverPort();
  let target = null;
  for (let i = 0; i < 40; i += 1) {
    await sleep(250);
    try {
      const list = await getJson('/json/list');
      target = list.find((item) => item.type === 'page');
      if (target) break;
    } catch {
      // Chrome is still starting.
    }
  }
  if (!target) throw new Error('Chrome never exposed a page target');

  const socket = new WebSocket(target.webSocketDebuggerUrl);
  const pending = new Map();
  let id = 0;
  const errors = [];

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
      const details = message.params.exceptionDetails;
      errors.push(`EXCEPTION ${details.exception?.description ?? details.text}`);
    }
    if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') {
      errors.push(`CONSOLE ${message.params.args.map((arg) => arg.value ?? arg.description).join(' ')}`);
    }
    if (message.method === 'Log.entryAdded' && message.params.entry.level === 'error') {
      errors.push(`LOG ${message.params.entry.text}`);
    }
  });

  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('WebSocket to Chrome never opened')), 8000);
    socket.addEventListener('open', () => { clearTimeout(timer); resolve(); });
    socket.addEventListener('error', () => { clearTimeout(timer); reject(new Error('WebSocket error')); });
  });
  await send('Runtime.enable');
  await send('Log.enable');
  await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', {
    width, height, deviceScaleFactor: 1, mobile: false,
  });
  await send('Page.navigate', { url });

  let ready = false;
  for (let i = 0; i < 100; i += 1) {
    await sleep(200);
    try {
      const result = await send('Runtime.evaluate', { expression: 'Boolean(window.__shotReady)', returnByValue: true });
      if (result.result?.value) {
        ready = true;
        break;
      }
    } catch {
      // The page may be mid-navigation.
    }
  }

  await sleep(350);
  const shot = await send('Page.captureScreenshot', { format: 'jpeg', quality: 88 });
  writeFileSync(outfile, Buffer.from(shot.data, 'base64'));

  console.log(`saved ${outfile} (${ready ? 'shotReady' : 'TIMEOUT waiting for __shotReady'})`);
  for (const line of errors) console.log(line);

  socket.close();
  chrome.kill();
  await new Promise((resolve) => {
    const timer = setTimeout(resolve, 4000);
    chrome.on('exit', () => { clearTimeout(timer); resolve(); });
  });
  await sleep(300);
  process.exit(errors.length > 0 && !ready ? 2 : 0);
}

main().catch((error) => {
  console.error(error);
  chrome.kill();
  process.exit(1);
});
