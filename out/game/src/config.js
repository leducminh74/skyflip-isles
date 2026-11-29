// Skyflip Isles — shared tuning: palette, block palette, island layout, physics.
// Everything the world generator and the renderer disagree about lives here.

export const TITLE = 'Skyflip Isles';

// Colours are original to this game: a dusk sky of indigo and rose, islands in
// mint, cloudstone and ember. Nothing here is borrowed from another sandbox.
export const SKY = {
  zenith: '#2b1d5e',
  horizon: '#0b0818',
  fog: '#1a1038',
  fogNear: 62,
  fogFar: 185,
  sun: '#ffd9b0',
  hemisphereSky: '#8f7dff',
  hemisphereGround: '#241a44',
};

// Mouse look. `sensitivity` is radians of view rotation per pixel of mouse
// travel, so a 1000 px sweep turns 0.0012 * 1000 ≈ 1.2 rad (about 69°).
export const LOOK = {
  sensitivity: 0.0012,
  min: 0.0004,
  max: 0.0036,
  step: 0.0001,
};

// Player-facing settings. These are persisted in localStorage and applied by
// the Settings panel; the values here are what a first visit starts with.
export const DEFAULTS = {
  sensitivity: LOOK.sensitivity,
  invertY: false,
  volume: 0.8,
  muted: false,
  fov: 72,
};

export const FOV = { min: 60, max: 100, step: 1 };
export const VOLUME = { min: 0, max: 100, step: 1 };

export const PHYS = {
  gravity: 25,
  jump: 8.7,
  walk: 5.9,
  sprint: 8.6,
  groundAccel: 62,
  airAccel: 22,
  groundFriction: 14,
  airFriction: 1.4,
  maxFall: 42,
  halfWidth: 0.3,
  halfHeight: 0.9,
  eyeHeight: 0.62,
  reach: 7,
};

export const RULES = {
  crystalsNeeded: 6,
  seconds: 300,
  startingFlips: 2,
  scorePerCrystal: 1000,
  scorePerBlock: 25,
  scorePerMine: 5,
  scorePerSecondLeft: 10,
};

// Texture tiles, drawn procedurally in textures.js.
export const ATLAS = {
  tile: 16,
  columns: 4,
  rows: 2,
  names: ['cloud', 'grass', 'grassSide', 'bark', 'barkTop', 'leaf', 'prism', 'sand'],
};

export const AIR = 0;

// id: the voxel byte; faces name the atlas tile used by each side.
export const BLOCKS = {
  1: { name: 'Cloudstone', short: 'Cloud', top: 'cloud', side: 'cloud', bottom: 'cloud', placeable: true },
  2: { name: 'Mistgrass', short: 'Mist', top: 'grass', side: 'grassSide', bottom: 'cloud', placeable: true },
  3: { name: 'Emberbark', short: 'Bark', top: 'barkTop', side: 'bark', bottom: 'barkTop', placeable: true },
  4: { name: 'Glimmerleaf', short: 'Leaf', top: 'leaf', side: 'leaf', bottom: 'leaf', placeable: true },
  5: { name: 'Prism', short: 'Prism', top: 'prism', side: 'prism', bottom: 'prism', placeable: true },
  6: { name: 'Dunewisp', short: 'Dune', top: 'sand', side: 'sand', bottom: 'sand', placeable: true },
};

export const HOTBAR = [1, 2, 3, 4, 5, 6];

// Hotbar swatch colours, matched to the atlas tiles.
export const SWATCH = {
  1: '#b8c7ef',
  2: '#5fe0a8',
  3: '#e8845a',
  4: '#8ff0c0',
  5: '#c39bff',
  6: '#f4dda6',
};

// Lower islands: top is the world y of their upper face (the player stands on it).
// 3 crystals sit on their grass, one apiece.
export const LOWER_ISLANDS = [
  { id: 'hearth', x: 0, z: 0, r: 12, top: 0, depth: 12, trees: 3 },
  { id: 'west', x: -23, z: -8, r: 8.5, top: 2, depth: 9, trees: 2 },
  { id: 'east', x: 22, z: 7, r: 9, top: 1, depth: 10, trees: 2 },
];

// Upper islands are mirrored: their underside is a flat plane at `base`, and the
// rock grows upward from it, so flipped gravity lands the player on that plane.
// 3 crystals hang beneath them.
export const UPPER_ISLANDS = [
  { id: 'crown', x: 0, z: 3, r: 13, base: 41, depth: 10, trees: 0 },
  { id: 'westcap', x: -22, z: -9, r: 9, base: 41, depth: 8, trees: 0 },
  { id: 'eastcap', x: 22, z: 3, r: 9, base: 41, depth: 8, trees: 0 },
];

// A few far, small islands for depth; they are solid but far outside the play space.
export const FAR_ISLANDS = [
  { x: -74, z: 38, y: -10, r: 7, depth: 16 },
  { x: 68, z: -42, y: 2, r: 6, depth: 18 },
  { x: -46, z: -70, y: -16, r: 6, depth: 14 },
];

export const SPAWN = { x: 0.5, y: 2.2, z: 8.5, yaw: 0.18 };

// How hard the underside of the world is lit while gravity points up. Without
// the extra fill the ceiling reads as flat water rather than walkable stone.
export const FLIP_LIGHT = {
  fill: 2.1,
  hemisphere: 1.15,
  ambient: 0.5,
};
