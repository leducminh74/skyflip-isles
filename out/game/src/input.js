// Keyboard, mouse look and pointer lock. The game reads key state every frame
// and consumes one-shot actions (mining, building, flipping) from queues so a
// slow frame never swallows a click.

import { LOOK } from './config.js';

export class Input {
  constructor(canvas) {
    this.canvas = canvas;
    this.keys = new Set();
    this.lookX = 0;
    this.lookY = 0;
    // Handed back each frame and refilled in place, so look input allocates
    // nothing during play.
    this.look = { x: 0, y: 0 };
    this.actions = [];
    // Swapped with this.actions by takeActions(), so consuming one frame's
    // input reuses two arrays instead of allocating a new one every frame.
    this.actionSpare = [];
    this.locked = false;
    this.onLockChange = null;
    this.onKey = null;
    this.sensitivity = LOOK.sensitivity;
    this.invertY = false;

    window.addEventListener('keydown', (event) => this.handleKey(event, true));
    window.addEventListener('keyup', (event) => this.handleKey(event, false));
    window.addEventListener('blur', () => this.keys.clear());

    canvas.addEventListener('mousedown', (event) => {
      if (!this.locked) {
        this.requestLock();
        return;
      }
      if (event.button === 0) this.actions.push({ type: 'break' });
      if (event.button === 2) this.actions.push({ type: 'place' });
    });

    canvas.addEventListener('contextmenu', (event) => event.preventDefault());

    canvas.addEventListener('wheel', (event) => {
      if (!this.locked) return;
      event.preventDefault();
      this.actions.push({ type: 'cycle', direction: event.deltaY > 0 ? 1 : -1 });
    }, { passive: false });

    document.addEventListener('mousemove', (event) => {
      if (!this.locked) return;
      this.lookX += event.movementX * this.sensitivity;
      this.lookY += event.movementY * this.sensitivity * (this.invertY ? -1 : 1);
    });

    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === canvas;
      if (!this.locked) this.keys.clear();
      if (this.onLockChange) this.onLockChange(this.locked);
    });

    this.actions.push({ type: 'select', index: 0 });
  }

  handleKey(event, pressed) {
    const code = event.code;
    if (['Space', 'ArrowUp', 'ArrowDown'].includes(code)) event.preventDefault();
    if (pressed && !this.keys.has(code) && this.onKey) this.onKey(code);
    if (pressed) this.keys.add(code);
    else this.keys.delete(code);
  }

  down(code) {
    return this.keys.has(code);
  }

  setSensitivity(value) {
    const next = Number(value);
    if (!Number.isFinite(next)) return;
    this.sensitivity = Math.min(LOOK.max, Math.max(LOOK.min, next));
  }

  setInvertY(invert) {
    this.invertY = Boolean(invert);
  }

  requestLock() {
    if (this.canvas.requestPointerLock) this.canvas.requestPointerLock();
  }

  takeActions() {
    const filled = this.actions;
    const spare = this.actionSpare;
    spare.length = 0;
    this.actions = spare;
    this.actionSpare = filled;
    return filled;
  }

  takeLook() {
    const look = this.look;
    look.x = this.lookX;
    look.y = this.lookY;
    this.lookX = 0;
    this.lookY = 0;
    return look;
  }
}
