// Turns the sparse voxel map into one indexed BufferGeometry: only faces that
// touch air are emitted, each with the atlas tile for that side and a baked
// face shade so the blocky forms read clearly under a single sun.

import * as THREE from 'three';
import { BLOCKS } from './config.js';

// Corners wind counter-clockwise seen from outside. `shade` fakes ambient
// occlusion: tops catch the sky, undersides fall into shadow.
const FACES = [
  { dir: [1, 0, 0], corners: [[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]], shade: 0.93, face: 'side' },
  { dir: [-1, 0, 0], corners: [[0, 0, 1], [0, 1, 1], [0, 1, 0], [0, 0, 0]], shade: 0.86, face: 'side' },
  { dir: [0, 1, 0], corners: [[0, 1, 0], [0, 1, 1], [1, 1, 1], [1, 1, 0]], shade: 1.0, face: 'top' },
  { dir: [0, -1, 0], corners: [[0, 0, 1], [0, 0, 0], [1, 0, 0], [1, 0, 1]], shade: 0.74, face: 'bottom' },
  { dir: [0, 0, 1], corners: [[1, 0, 1], [1, 1, 1], [0, 1, 1], [0, 0, 1]], shade: 0.8, face: 'side' },
  { dir: [0, 0, -1], corners: [[0, 0, 0], [0, 1, 0], [1, 1, 0], [1, 0, 0]], shade: 0.74, face: 'side' },
];

const CORNER_UV = [[0, 0], [0, 1], [1, 1], [1, 0]];

/**
 * Builds one chunk (a `size` x `size` column of the world, all heights) into its
 * own geometry. Neighbouring chunks are still probed for solidity, so faces on
 * a seam are emitted exactly once. Returns null for an empty chunk.
 */
export function buildChunkGeometry(world, uvOf, cx, cz) {
  const blocks = world.chunks.get(`${cx},${cz}`);
  if (!blocks) return null;

  const positions = [];
  const normals = [];
  const colours = [];
  const uvs = [];
  const indices = [];

  let vertex = 0;

  blocks.forEach((id, key) => {
    const def = BLOCKS[id];
    if (!def) return;
    const [x, y, z] = key.split(',').map(Number);

    for (const face of FACES) {
      const nx = x + face.dir[0];
      const ny = y + face.dir[1];
      const nz = z + face.dir[2];
      if (world.isSolid(nx, ny, nz)) continue;

      const tileName = def[face.face];
      const [u0, v0, u1, v1] = uvOf(tileName);
      const brightness = face.shade;

      for (let i = 0; i < 4; i += 1) {
        const corner = face.corners[i];
        positions.push(x + corner[0], y + corner[1], z + corner[2]);
        normals.push(face.dir[0], face.dir[1], face.dir[2]);
        colours.push(brightness, brightness, brightness);
        const cu = CORNER_UV[i][0];
        const cv = CORNER_UV[i][1];
        uvs.push(u0 + (u1 - u0) * cu, v0 + (v1 - v0) * cv);
      }

      indices.push(vertex, vertex + 1, vertex + 2, vertex, vertex + 2, vertex + 3);
      vertex += 4;
    }
  });

  if (vertex === 0) return null;

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colours, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeBoundingSphere();
  return geometry;
}

/**
 * A bright wireframe cube marking the exact voxel under the crosshair. It is
 * drawn twice — a crisp amber outline over a soft additive halo — so the
 * targeted block stays readable against both pale cloudstone and the dark sky.
 */
export function makeHighlight() {
  const group = new THREE.Group();
  const geometry = new THREE.EdgesGeometry(new THREE.BoxGeometry(1.004, 1.004, 1.004));

  const halo = new THREE.LineSegments(
    geometry,
    new THREE.LineBasicMaterial({
      color: 0x8ef6ff,
      transparent: true,
      opacity: 0.45,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
  );
  halo.scale.setScalar(1.04);
  halo.renderOrder = 3;
  group.add(halo);

  const outline = new THREE.LineSegments(
    geometry,
    new THREE.LineBasicMaterial({ color: 0xfff1a8, transparent: true, opacity: 0.95 }),
  );
  outline.renderOrder = 4;
  group.add(outline);

  return group;
}
