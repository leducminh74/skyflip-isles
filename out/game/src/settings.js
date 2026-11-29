// Player settings: one panel, one source of truth. The values live here, are
// mirrored into localStorage on every change, and are pushed to whoever needs
// them (input, sound, camera) through the onChange callback.

import { DEFAULTS, FOV, LOOK, VOLUME } from './config.js';

const STORAGE_KEY = 'skyflip.settings';
// Older builds stored the sensitivity on its own; keep reading it so a return
// visit doesn't lose the tuning.
const LEGACY_SENSITIVITY_KEY = 'skyflip.sensitivity';

function readStored() {
  const values = {};
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) Object.assign(values, JSON.parse(raw));
  } catch {
    // Storage can be unavailable (private mode, file://); defaults stand.
  }
  try {
    const legacy = Number(localStorage.getItem(LEGACY_SENSITIVITY_KEY));
    if (Number.isFinite(legacy) && legacy > 0 && values.sensitivity === undefined) {
      values.sensitivity = legacy;
    }
  } catch {
    // Same as above.
  }
  return values;
}

export class Settings {
  constructor(onChange) {
    this.onChange = onChange;
    const stored = readStored();
    this.values = {
      sensitivity: clampNumber(stored.sensitivity, LOOK.min, LOOK.max, DEFAULTS.sensitivity),
      invertY: typeof stored.invertY === 'boolean' ? stored.invertY : DEFAULTS.invertY,
      volume: clampNumber(stored.volume, 0, 1, DEFAULTS.volume),
      muted: typeof stored.muted === 'boolean' ? stored.muted : DEFAULTS.muted,
      fov: clampNumber(stored.fov, FOV.min, FOV.max, DEFAULTS.fov),
    };

    this.panel = document.getElementById('settings-screen');
    this.sensitivity = document.getElementById('set-sensitivity');
    this.sensitivityValue = document.getElementById('set-sensitivity-value');
    this.invert = document.getElementById('set-invert');
    this.invertState = this.invert.querySelector('.toggle-state');
    this.volume = document.getElementById('set-volume');
    this.volumeValue = document.getElementById('set-volume-value');
    this.mute = document.getElementById('set-mute');
    this.fov = document.getElementById('set-fov');
    this.fovValue = document.getElementById('set-fov-value');
    this.closeButton = document.getElementById('settings-close');

    this.bind();
    this.render();
    this.apply();
  }

  bind() {
    this.sensitivity.min = String(LOOK.min);
    this.sensitivity.max = String(LOOK.max);
    this.sensitivity.step = String(LOOK.step);
    this.volume.min = String(VOLUME.min);
    this.volume.max = String(VOLUME.max);
    this.volume.step = String(VOLUME.step);
    this.fov.min = String(FOV.min);
    this.fov.max = String(FOV.max);
    this.fov.step = String(FOV.step);

    this.sensitivity.addEventListener('input', () => {
      this.update({ sensitivity: Number(this.sensitivity.value) });
    });
    this.invert.addEventListener('click', () => {
      this.update({ invertY: !this.values.invertY });
    });
    this.volume.addEventListener('input', () => {
      this.update({ volume: Number(this.volume.value) / 100, muted: false });
    });
    this.mute.addEventListener('click', () => {
      this.update({ muted: !this.values.muted });
    });
    this.fov.addEventListener('input', () => {
      this.update({ fov: Number(this.fov.value) });
    });
  }

  update(patch) {
    Object.assign(this.values, patch);
    this.render();
    this.apply();
    this.store();
  }

  render() {
    const { sensitivity, invertY, volume, muted, fov } = this.values;
    this.sensitivity.value = String(sensitivity);
    this.sensitivityValue.textContent = `${Math.round((sensitivity / LOOK.sensitivity) * 100)}%`;
    this.volume.value = String(Math.round(volume * 100));
    this.volumeValue.textContent = muted ? 'muted' : `${Math.round(volume * 100)}%`;
    this.invert.classList.toggle('on', invertY);
    this.invert.setAttribute('aria-checked', String(invertY));
    this.invertState.textContent = invertY ? 'On' : 'Off';
    this.mute.classList.toggle('on', muted);
    this.mute.setAttribute('aria-pressed', String(muted));
    this.fov.value = String(fov);
    this.fovValue.textContent = `${Math.round(fov)}°`;
  }

  apply() {
    if (this.onChange) this.onChange({ ...this.values });
  }

  store() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.values));
    } catch {
      // Not persisting is harmless.
    }
  }

  show(show) {
    this.panel.classList.toggle('hidden', !show);
  }

  get visible() {
    return !this.panel.classList.contains('hidden');
  }
}

function clampNumber(value, min, max, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, number));
}
