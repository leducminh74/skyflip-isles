// The voxel world: a handful of sky islands generated from a seed, plus the
// crystals that hang above and below them. Blocks live in a sparse map so the
// islands can have overhangs without allocating a dense box of air.

import {
  AIR,
  BLOCKS,
  LOWER_ISLANDS,
  UPPER_ISLANDS,
  FAR_ISLANDS,
  SPAWN,
} from './config.js';

// Rays that graze a voxel plane are nudged by this much (in blocks) so the hit
// resolves to the cell the crosshair is over instead of flickering between two.
const BOUNDARY_EPS = 1e-5;

// Plane crossings closer together than this (relative to the travel distance)
// count as simultaneous. A ray through a voxel corner then steps every crossed
// axis at once instead of reporting a cell it only touches at a single point.
const TIE_EPS = 1e-9;

const AXES = ['x', 'y', 'z'];

// Meshes are built one 16x16 column at a time, so a broken block only rebuilds
// the slab it sits in. Blocks are indexed per chunk as well as globally.
export const CHUNK_SIZE = 16;

// Solidity has its own numeric index. Collision, the crosshair ray and the
// mesher probe thousands of cells a second, and building a `${x},${y},${z}` key
// for each probe handed the collector a fresh string every time. Packing the
// cell into one integer keeps those probes allocation-free. Coordinates outside
// this cube fall back to the sparse string map, so nothing can ever be missed.
const PACK_BIAS = 512;
const PACK_MIN = -PACK_BIAS;
const PACK_MAX = PACK_BIAS - 1;

function packCell(x, y, z) {
  return ((x + PACK_BIAS) << 20) | ((y + PACK_BIAS) << 10) | (z + PACK_BIAS);
}

function packable(value) {
  return value >= PACK_MIN && value <= PACK_MAX;
}

/**
 * The face a ray entered a voxel through, given which axes it just crossed.
 * Every crossed axis is a valid answer (the entry point lies on all of their
 * planes); prefer the one whose neighbouring cell is empty, since that is the
 * cell a new block would occupy, and break ties by how directly the ray travels
 * along that axis so the normal matches the aim. Writes into `out` so a ray
 * cast every frame does not allocate.
 */
function enteredFace(world, x, y, z, mask, steps, weights, out) {
  let chosenAxis = -1;
  let chosenWeight = -1;
  let fallbackAxis = -1;
  let fallbackWeight = -1;
  for (let axis = 0; axis < 3; axis += 1) {
    if (!(mask & (1 << axis))) continue;
    const nx = axis === 0 ? -steps[0] : 0;
    const ny = axis === 1 ? -steps[1] : 0;
    const nz = axis === 2 ? -steps[2] : 0;
    const weight = weights[axis];
    if (weight > fallbackWeight) {
      fallbackWeight = weight;
      fallbackAxis = axis;
    }
    if (world.isSolid(x + nx, y + ny, z + nz)) continue;
    if (weight > chosenWeight) {
      chosenWeight = weight;
      chosenAxis = axis;
    }
  }
  const pick = chosenAxis === -1 ? fallbackAxis : chosenAxis;
  out.x = pick === 0 ? -steps[0] : 0;
  out.y = pick === 1 ? -steps[1] : 0;
  out.z = pick === 2 ? -steps[2] : 0;
}

export function makeRng(seed) {
  let a = seed >>> 0;
  return function random() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash2(ix, iz, seed) {
  let h = Math.imul(ix, 374761393) + Math.imul(iz, 668265263) + Math.imul(seed, 144665);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function smooth(t) {
  return t * t * (3 - 2 * t);
}

// Value noise with smooth interpolation, sampled on a block-sized grid.
function noise2(x, z, seed) {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = smooth(x - ix);
  const fz = smooth(z - iz);
  const a = hash2(ix, iz, seed);
  const b = hash2(ix + 1, iz, seed);
  const c = hash2(ix, iz + 1, seed);
  const d = hash2(ix + 1, iz + 1, seed);
  const top = a + (b - a) * fx;
  const bottom = c + (d - c) * fx;
  return top + (bottom - top) * fz;
}

export class World {
  constructor(seed) {
    this.seed = seed >>> 0;
    this.blocks = new Map();
    // Packed cell keys for the solid cells, so isSolid() allocates nothing.
    this.solid = new Set();
    // chunkKey -> Map(blockKey -> id), so the mesher can walk one chunk only.
    this.chunks = new Map();
    this.crystals = [];
    this.spawn = { ...SPAWN };

    // Scratch for raycast(): one probe allocates nothing per frame.
    this.hit = { x: 0, y: 0, z: 0, normal: { x: 0, y: 0, z: 0 }, distance: 0 };
    this.steps = [0, 0, 0];
    this.weights = [0, 0, 0];
    this.tMax = [0, 0, 0];
    this.inv = [0, 0, 0];

    this.generate();
  }

  static key(x, y, z) {
    return `${x},${y},${z}`;
  }

  static chunkKey(x, z) {
    return `${Math.floor(x / CHUNK_SIZE)},${Math.floor(z / CHUNK_SIZE)}`;
  }

  get(x, y, z) {
    return this.blocks.get(World.key(x, y, z)) ?? AIR;
  }

  set(x, y, z, id) {
    const key = World.key(x, y, z);
    const chunkKey = World.chunkKey(x, z);
    const packed = packable(x) && packable(y) && packable(z) ? packCell(x, y, z) : null;
    let chunk = this.chunks.get(chunkKey);
    if (id === AIR) {
      this.blocks.delete(key);
      if (packed !== null) this.solid.delete(packed);
      if (chunk) {
        chunk.delete(key);
        if (chunk.size === 0) this.chunks.delete(chunkKey);
      }
    } else {
      this.blocks.set(key, id);
      if (packed !== null) this.solid.add(packed);
      if (!chunk) {
        chunk = new Map();
        this.chunks.set(chunkKey, chunk);
      }
      chunk.set(key, id);
    }
  }

  isSolid(x, y, z) {
    if (packable(x) && packable(y) && packable(z)) return this.solid.has(packCell(x, y, z));
    return this.get(x, y, z) !== AIR;
  }

  // The highest solid block's top face at this column, or null above the
  // lower isles. Only used while generating lower-island features.
  surfaceAt(x, z) {
    for (let y = 26; y > -40; y -= 1) {
      if (this.isSolid(x, y, z)) return y + 1;
    }
    return null;
  }

  /**
   * Amanatides & Woo voxel traversal; returns the first solid cell, the face the
   * ray entered through, and how far along the ray that face is.
   *
   * Every distance here is in world units: the first boundary is divided by the
   * direction component, and each later crossing adds the reciprocal magnitude.
   * (Mixing "fraction of a cell" with "world distance" used to put the first
   * crossing on the wrong axis, which is what made steep, edge and upside-down
   * aims select a neighbouring block.)
   *
   * Crossings that happen at the same instant step every tied axis together, so
   * a ray that threads an exact voxel corner doesn't report a cell it only
   * brushes at one point. The returned normal is chosen once a solid cell is
   * found, and is always one of the faces the ray actually crossed.
   */
  raycast(origin, direction, maxDistance) {
    const length = Math.hypot(direction.x, direction.y, direction.z);
    if (!length) return null;
    const dx = direction.x / length;
    const dy = direction.y / length;
    const dz = direction.z / length;
    const hit = this.hit;

    // Start a hair along the ray: an eye sitting exactly on a voxel boundary
    // then resolves to the cell it is looking into, not the one behind it.
    const ox = origin.x + dx * BOUNDARY_EPS;
    const oy = origin.y + dy * BOUNDARY_EPS;
    const oz = origin.z + dz * BOUNDARY_EPS;

    let x = Math.floor(ox);
    let y = Math.floor(oy);
    let z = Math.floor(oz);

    const steps = this.steps;
    steps[0] = dx > 0 ? 1 : dx < 0 ? -1 : 0;
    steps[1] = dy > 0 ? 1 : dy < 0 ? -1 : 0;
    steps[2] = dz > 0 ? 1 : dz < 0 ? -1 : 0;
    const weights = this.weights;
    weights[0] = Math.abs(dx);
    weights[1] = Math.abs(dy);
    weights[2] = Math.abs(dz);

    // Ray parameter of the plane where the ray leaves the cell along one axis.
    const boundary = (cell, step, start, component) => {
      if (step === 0) return Infinity;
      const next = step > 0 ? cell + 1 : cell;
      return Math.max(0, (next - start) / component);
    };

    const tMax = this.tMax;
    tMax[0] = boundary(x, steps[0], ox, dx);
    tMax[1] = boundary(y, steps[1], oy, dy);
    tMax[2] = boundary(z, steps[2], oz, dz);
    const inv = this.inv;
    inv[0] = steps[0] === 0 ? Infinity : Math.abs(1 / dx);
    inv[1] = steps[1] === 0 ? Infinity : Math.abs(1 / dy);
    inv[2] = steps[2] === 0 ? Infinity : Math.abs(1 / dz);

    let crossedMask = 0;
    let distance = 0;

    for (let i = 0; i < 512; i += 1) {
      if (this.isSolid(x, y, z)) {
        hit.x = x;
        hit.y = y;
        hit.z = z;
        hit.normal.x = 0;
        hit.normal.y = 0;
        hit.normal.z = 0;
        if (crossedMask === 0) {
          // The eye is inside this block: report the face it is pressed against.
          let axis = 0;
          if (weights[1] > weights[axis]) axis = 1;
          if (weights[2] > weights[axis]) axis = 2;
          hit.normal[AXES[axis]] = -steps[axis];
          hit.distance = 0;
          return hit;
        }
        enteredFace(this, x, y, z, crossedMask, steps, weights, hit.normal);
        hit.distance = Math.max(0, distance - BOUNDARY_EPS);
        return hit;
      }
      if (distance > maxDistance) return null;

      const next = Math.min(tMax[0], tMax[1], tMax[2]);
      const limit = next + TIE_EPS * Math.max(1, Math.abs(next));
      crossedMask = 0;
      for (let axis = 0; axis < 3; axis += 1) {
        if (tMax[axis] > limit) continue;
        crossedMask |= 1 << axis;
        if (axis === 0) x += steps[0];
        else if (axis === 1) y += steps[1];
        else z += steps[2];
        tMax[axis] += inv[axis];
      }
      distance = next;
      if (distance > maxDistance) return null;
    }
    return null;
  }

  generate() {
    this.blocks.clear();
    this.solid.clear();
    this.chunks.clear();
    this.crystals.length = 0;
    const rng = makeRng(this.seed);
    this.rng = rng;

    LOWER_ISLANDS.forEach((island) => this.addLowerIsland(island, rng));
    UPPER_ISLANDS.forEach((island) => this.addUpperIsland(island, rng));

    // Connect the ceiling islands with narrow rock spines through the gaps so
    // the inverted world can be walked without a lucky jump.
    for (let i = 1; i < UPPER_ISLANDS.length; i += 1) {
      this.bridgeCeiling(UPPER_ISLANDS[0], UPPER_ISLANDS[i]);
    }
    UPPER_ISLANDS.forEach((island) => this.addUndersideRocks(island, rng));

    // Loose sky rocks for depth, out of the way of every jump.
    this.addSkyRock(-13, 8, -13, 2, rng);
    this.addSkyRock(15, 12, -12, 2, rng);

    FAR_ISLANDS.forEach((island) => this.addFarIsland(island, rng));

    this.placeCrystals(rng);
    // Choose an actual open patch of grass instead of carving one, so the
    // player never starts shoulder-deep in a trunk or under a canopy.
    this.spawn = this.findSpawn();
  }

  /** True when a 5x5 patch around (x, z) is flat ground with open air above. */
  openAround(x, surface, z) {
    for (let dx = -2; dx <= 2; dx += 1) {
      for (let dz = -2; dz <= 2; dz += 1) {
        const neighbour = this.surfaceAt(x + dx, z + dz);
        if (neighbour === null || Math.abs(neighbour - surface) > 2) return false;
        for (let y = neighbour; y <= surface + 6; y += 1) {
          if (this.isSolid(x + dx, y, z + dz)) return false;
        }
      }
    }
    return true;
  }

  /** How many blocks the player can walk from (x, z) in one direction. */
  clearRun(x, surface, z, dx, dz, length) {
    for (let i = 1; i <= length; i += 1) {
      const cx = Math.round(x + dx * i);
      const cz = Math.round(z + dz * i);
      if (this.surfaceAt(cx, cz) === null) return i - 1;
      for (let y = surface; y <= surface + 1; y += 1) {
        if (this.isSolid(cx, y, cz)) return i - 1;
      }
    }
    return length;
  }

  /**
   * Walks outward from the hearth island's centre on a golden-angle spiral and
   * returns the first grass column with clear headroom, as the player's spawn.
   * The yaw prefers the direction with the longest open walk, so the first view
   * is an open isle rather than the back of a tree.
   */
  findSpawn() {
    const island = LOWER_ISLANDS[0];
    for (let i = 0; i < 160; i += 1) {
      const angle = i * 2.399963229728653;
      const radius = 1.5 + (i % 16) * 0.75;
      const x = Math.floor(island.x + Math.cos(angle) * radius);
      const z = Math.floor(island.z + Math.sin(angle) * radius);
      const surface = this.surfaceAt(x, z);
      if (surface === null) continue;
      const below = this.get(x, surface - 1, z);
      if (below !== 2 && below !== 6) continue;
      if (!this.openAround(x, surface, z)) continue;

      let bestRun = -1;
      let bestYaw = SPAWN.yaw;
      for (let d = 0; d < 16; d += 1) {
        const heading = (d / 16) * Math.PI * 2;
        const dx = Math.cos(heading);
        const dz = Math.sin(heading);
        const run = this.clearRun(x, surface, z, dx, dz, 8);
        if (run > bestRun) {
          bestRun = run;
          bestYaw = Math.atan2(-dx, -dz);
        }
      }
      if (bestRun < 3) continue;
      return { x: x + 0.5, y: surface + 1.6, z: z + 0.5, yaw: bestYaw };
    }
    const surface = this.surfaceAt(Math.floor(SPAWN.x), Math.floor(SPAWN.z)) ?? 1;
    return { x: SPAWN.x, y: surface + 1.6, z: SPAWN.z, yaw: SPAWN.yaw };
  }

  addLowerIsland(island, rng) {
    const { x: cx, z: cz, r, top, depth } = island;
    for (let x = Math.floor(cx - r - 3); x <= Math.ceil(cx + r + 3); x += 1) {
      for (let z = Math.floor(cz - r - 3); z <= Math.ceil(cz + r + 3); z += 1) {
        const dx = x + 0.5 - cx;
        const dz = z + 0.5 - cz;
        const dist = Math.hypot(dx, dz);
        const wobble = noise2(x * 0.35 + 9, z * 0.35 - 4, this.seed) * 0.18 - 0.09;
        if (dist > r * (1 + wobble)) continue;

        const falloff = 1 - Math.min(1, dist / (r * 1.15));
        const ridge = Math.round((noise2(x * 0.22, z * 0.22, this.seed + 7) - 0.5) * 3);
        const surface = top + ridge + (falloff < 0.12 ? -1 : 0);
        const body = 3 + Math.round(falloff * depth * 0.85) + Math.round(noise2(x * 0.5, z * 0.5, this.seed + 3) * 3);
        const bottom = surface - Math.max(3, body);

        for (let y = surface - 1; y >= bottom; y -= 1) {
          const edge = dist > r * 0.84;
          const dune = edge && noise2(x * 0.55, z * 0.55, this.seed + 31) > 0.62;
          let id = 1;
          if (y === surface - 1) id = dune ? 6 : 2;
          else if (y >= surface - 3) id = 1;
          else if (rng() > 0.994) id = 5;
          this.set(x, y, z, id);
        }
      }
    }

    // Trees: a slender trunk with a rounded, lightly perforated canopy.
    for (let t = 0; t < island.trees; t += 1) {
      const angle = rng() * Math.PI * 2;
      const radius = rng() * r * 0.55;
      const x = Math.round(cx + Math.cos(angle) * radius);
      const z = Math.round(cz + Math.sin(angle) * radius);
      const surf = this.surfaceAt(x, z);
      if (surf === null || this.get(x, surf - 1, z) !== 2) continue;
      this.addTree(x, surf, z, 4 + Math.floor(rng() * 2), rng);
    }

    // A prism vein or two for colour.
    for (let p = 0; p < 3; p += 1) {
      const angle = rng() * Math.PI * 2;
      const radius = rng() * r * 0.75;
      const x = Math.round(cx + Math.cos(angle) * radius);
      const z = Math.round(cz + Math.sin(angle) * radius);
      const surf = this.surfaceAt(x, z);
      if (surf !== null) this.set(x, surf - 1, z, 5);
    }
  }

  addTree(x, baseY, z, height, rng) {
    for (let i = 0; i < height; i += 1) this.set(x, baseY + i, z, 3);
    const crown = baseY + height - 1;
    for (let dy = -1; dy <= 2; dy += 1) {
      const radius = dy <= 0 ? 2 : 1;
      for (let dx = -radius; dx <= radius; dx += 1) {
        for (let dz = -radius; dz <= radius; dz += 1) {
          const ring = Math.hypot(dx, dz);
          if (dy < 2 && dx === 0 && dz === 0) continue;
          if (ring > radius + 0.15) continue;
          if (ring > radius - 0.4 && rng() > 0.45) continue;
          const y = crown + dy;
          if (!this.isSolid(x + dx, y, z + dz)) this.set(x + dx, y, z + dz, 4);
        }
      }
    }
  }

  addUpperIsland(island, rng) {
    const { x: cx, z: cz, r, base, depth } = island;
    for (let x = Math.floor(cx - r - 3); x <= Math.ceil(cx + r + 3); x += 1) {
      for (let z = Math.floor(cz - r - 3); z <= Math.ceil(cz + r + 3); z += 1) {
        const dx = x + 0.5 - cx;
        const dz = z + 0.5 - cz;
        const dist = Math.hypot(dx, dz);
        const wobble = noise2(x * 0.35 - 3, z * 0.35 + 12, this.seed + 21) * 0.18 - 0.09;
        if (dist > r * (1 + wobble)) continue;

        const falloff = 1 - Math.min(1, dist / (r * 1.15));
        const body = 2 + Math.round(falloff * depth * 0.9) + Math.round(noise2(x * 0.6, z * 0.6, this.seed + 5) * 3);
        // Flat underside at `base`, rock growing upward, so inverted gravity
        // can stand on the plane. The lowest course is warm dune stone: it is
        // the floor of the flipped world and should not read as pale water.
        for (let y = base; y < base + Math.max(2, body); y += 1) {
          let id = rng() > 0.982 ? 5 : 1;
          if (y === base) {
            const roll = rng();
            id = roll > 0.93 ? 5 : roll > 0.82 ? 2 : 6;
          }
          this.set(x, y, z, id);
        }
        if (rng() > 0.96) this.set(x, base + body, z, 5);
      }
    }
  }

  // Short rock teeth hanging from the rim of an inverted island, so its flat
  // underside still reads as broken stone from below.
  addUndersideRocks(island, rng) {
    for (let i = 0; i < 14; i += 1) {
      const angle = rng() * Math.PI * 2;
      const radius = island.r * (0.62 + rng() * 0.34);
      const x = Math.round(island.x + Math.cos(angle) * radius);
      const z = Math.round(island.z + Math.sin(angle) * radius);
      if (!this.isSolid(x, island.base, z)) continue;
      const length = 1 + Math.floor(rng() * 2);
      for (let d = 1; d <= length; d += 1) {
        this.set(x, island.base - d, z, rng() > 0.85 ? 5 : 1);
      }
    }
  }

  bridgeCeiling(from, to) {
    const steps = Math.ceil(Math.hypot(to.x - from.x, to.z - from.z)) * 2;
    const base = from.base;
    for (let i = 0; i <= steps; i += 1) {
      const t = i / steps;
      const x = Math.round(from.x + (to.x - from.x) * t);
      const z = Math.round(from.z + (to.z - from.z) * t);
      for (let w = -1; w <= 1; w += 1) {
        if (!this.isSolid(x, base, z + w)) {
          this.set(x, base, z + w, 1);
          this.set(x, base + 1, z + w, 1);
        }
      }
    }
  }

  addSkyRock(x, y, z, radius, rng) {
    for (let dx = -radius; dx <= radius; dx += 1) {
      for (let dz = -radius; dz <= radius; dz += 1) {
        const dist = Math.hypot(dx, dz);
        if (dist > radius * (0.7 + rng() * 0.35)) continue;
        this.set(x + dx, y, z + dz, rng() > 0.8 ? 6 : 2);
        this.set(x + dx, y - 1, z + dz, 1);
        this.set(x + dx, y - 2, z + dz, 1);
      }
    }
  }

  addFarIsland(island, rng) {
    const { x: cx, z: cz, y: cy, r, depth } = island;
    for (let x = -r - 2; x <= r + 2; x += 1) {
      for (let z = -r - 2; z <= r + 2; z += 1) {
        const dist = Math.hypot(x, z);
        const wobble = noise2(x * 0.4 + cx, z * 0.4 + cz, this.seed + 71) * 0.3;
        if (dist > r * (0.75 + wobble)) continue;
        const body = 3 + Math.round((1 - dist / r) * depth * 0.55) + Math.round(rng() * 2);
        for (let y = 0; y < body; y += 1) {
          this.set(cx + x, cy - y, cz + z, y > 2 && rng() > 0.985 ? 5 : 1);
        }
        this.set(cx + x, cy, cz + z, rng() > 0.88 ? 6 : 2);
      }
    }
  }

  placeCrystals(rng) {
    // Three on the lower islands' grass, on open columns only: a crystal buried
    // inside a canopy is invisible and can be impossible to reach.
    LOWER_ISLANDS.forEach((island) => {
      let spot = null;
      for (let attempt = 0; attempt < 24 && !spot; attempt += 1) {
        const angle = rng() * Math.PI * 2;
        const dist = island.r * (0.18 + rng() * 0.3);
        const x = Math.round(island.x + Math.cos(angle) * dist);
        const z = Math.round(island.z + Math.sin(angle) * dist);
        const surf = this.surfaceAt(x, z);
        if (surf === null) continue;
        if (!this.openAround(x, surf, z)) continue;
        spot = { x, z, surf };
      }
      const base = spot ?? {
        x: Math.round(island.x),
        z: Math.round(island.z),
        surf: this.surfaceAt(Math.round(island.x), Math.round(island.z)) ?? island.top + 1,
      };
      this.crystals.push({
        x: base.x + 0.5,
        y: base.surf + 1.05,
        z: base.z + 0.5,
        layer: 'lower',
        collected: false,
      });
    });

    // Three hanging beneath the inverted islands.
    UPPER_ISLANDS.forEach((island) => {
      const angle = rng() * Math.PI * 2;
      const dist = island.r * 0.35;
      this.crystals.push({
        x: island.x + Math.cos(angle) * dist + (rng() - 0.5),
        y: island.base - 0.9,
        z: island.z + Math.sin(angle) * dist + (rng() - 0.5),
        layer: 'upper',
        collected: false,
      });
    });
  }

  touchingPlayer(player, radius = 1.15) {
    const crystals = this.crystals;
    const limit = radius * radius;
    for (let i = 0; i < crystals.length; i += 1) {
      const crystal = crystals[i];
      if (crystal.collected) continue;
      const dx = crystal.x - player.position.x;
      const dy = crystal.y - player.position.y;
      const dz = crystal.z - player.position.z;
      if (dx * dx + dy * dy + dz * dz < limit) return crystal;
    }
    return null;
  }
}
