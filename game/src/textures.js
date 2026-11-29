// Original pixel art, painted pixel by pixel into one atlas at load time:
// no image files, no network, no borrowed texture. Each tile is 16x16 and is
// sampled with nearest-neighbour filtering so it stays crisp under the camera.

import { ATLAS } from './config.js';

function mulberry32(seed) {
  let a = seed >>> 0;
  return function random() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const random = mulberry32(90210);

function mix(hexA, hexB, t) {
  const a = parseInt(hexA.slice(1), 16);
  const b = parseInt(hexB.slice(1), 16);
  const ch = (shift) => Math.round(((a >> shift) & 255) * (1 - t) + ((b >> shift) & 255) * t);
  return `rgb(${ch(16)},${ch(8)},${ch(0)})`;
}

// Coarse pixel clusters read as deliberate pixel art where per-pixel noise
// would only shimmer at a distance.
function cluster(x, y, size, seed) {
  const cx = Math.floor(x / size);
  const cy = Math.floor(y / size);
  const h = Math.sin(cx * 127.1 + cy * 311.7 + seed * 74.7) * 43758.5453;
  return h - Math.floor(h);
}

function rasterTile(ctx, ox, oy, paint) {
  for (let y = 0; y < ATLAS.tile; y += 1) {
    for (let x = 0; x < ATLAS.tile; x += 1) {
      const colour = paint(x, y);
      if (colour === null) continue;
      ctx.fillStyle = colour;
      ctx.fillRect(ox + x, oy + y, 1, 1);
    }
  }
}

// Deterministic grain so every reload paints the same world.
function grain(base, lighter, darker, seed, threshold = 0.5) {
  const rng = mulberry32(seed);
  return () => {
    const v = rng();
    if (v > 0.9) return lighter;
    if (v > threshold) return darker;
    return base;
  };
}

const TILE_PAINTERS = {
  // The pale, faintly glowing rock the isles are made of.
  cloud(x, y) {
    const v = cluster(x, y, 2, 3);
    if (v > 0.82) return '#d7e2ff';
    if (v > 0.38) return '#c4d1f2';
    if (v > 0.12) return '#b3c1e8';
    return '#a6b4dd';
  },

  grass(x, y) {
    const v = cluster(x, y, 2, 9);
    if (v > 0.985) return '#ff9ed6';
    if (v > 0.7) return '#74f2bf';
    if (v > 0.34) return '#57dfa8';
    return '#4bcd98';
  },

  grassSide(x, y) {
    const fringe = 4 + Math.floor(cluster(x, 0, 3, 15) * 3);
    if (y < fringe) {
      const g = cluster(x, y, 2, 9);
      if (g > 0.8) return '#74f2bf';
      if (g > 0.4) return '#57dfa8';
      return '#4bcd98';
    }
    const v = cluster(x, y, 2, 5);
    if (v > 0.82) return '#d7e2ff';
    if (v > 0.36) return '#c4d1f2';
    if (v > 0.12) return '#b3c1e8';
    return '#a6b4dd';
  },

  bark(x, y) {
    const ridge = Math.floor(x / 2) % 3 === 0;
    const v = cluster(x, y, 2, 21);
    if (ridge) return v > 0.55 ? '#e79a6b' : '#c9744c';
    if (v > 0.8) return '#f0a97a';
    if (v > 0.3) return '#c9784f';
    return '#b26b47';
  },

  barkTop(x, y) {
    const d = Math.hypot(x - 7.5, y - 7.5);
    const ring = Math.floor(d) % 3;
    if (d > 7.4) return '#a95f3d';
    if (ring === 0) return '#e5a273';
    if (ring === 1) return '#c9784f';
    return '#b86944';
  },

  // A canopy that glows faintly against the dusk.
  leaf(x, y) {
    const v = cluster(x, y, 2, 33);
    if (v > 0.9) return '#a9ffd2';
    if (v > 0.55) return '#6fe3b0';
    if (v > 0.2) return '#53cf9d';
    return '#3aac80';
  },

  // Faceted violet crystal-rock that catches the light.
  prism(x, y) {
    const v = cluster(x, y, 2, 41);
    const facet = (x + y) % 7 < 2;
    if (facet) return '#f4e8ff';
    if (v > 0.78) return '#e2c9ff';
    if (v > 0.45) return '#c9a4ff';
    if (v > 0.18) return '#b087ff';
    return '#9668f5';
  },

  sand(x, y) {
    const v = cluster(x, y, 2, 57);
    if (v > 0.86) return '#fff3d2';
    if (v > 0.55) return '#f7e5ba';
    if (v > 0.22) return '#efd8a6';
    return '#e3c893';
  },
};

/**
 * Paints the atlas and returns { canvas, uv } where uv(name) is the
 * [u0, v0, u1, v1] rectangle of that tile, inset slightly to stop bleeding.
 */
export function buildAtlas() {
  const canvas = document.createElement('canvas');
  canvas.width = ATLAS.columns * ATLAS.tile;
  canvas.height = ATLAS.rows * ATLAS.tile;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = false;

  ATLAS.names.forEach((name, index) => {
    const ox = (index % ATLAS.columns) * ATLAS.tile;
    const oy = Math.floor(index / ATLAS.columns) * ATLAS.tile;
    rasterTile(ctx, ox, oy, TILE_PAINTERS[name]);
  });

  const inset = 0.35 / ATLAS.tile;
  const uv = (name) => {
    const index = ATLAS.names.indexOf(name);
    const col = index % ATLAS.columns;
    const row = Math.floor(index / ATLAS.columns);
    const u0 = col / ATLAS.columns + inset;
    const u1 = (col + 1) / ATLAS.columns - inset;
    // Canvas rows run downward; WebGL UVs run upward.
    const v0 = 1 - (row + 1) / ATLAS.rows + inset;
    const v1 = 1 - row / ATLAS.rows - inset;
    return [u0, v0, u1, v1];
  };

  return { canvas, uv };
}

export { grain, mix };
