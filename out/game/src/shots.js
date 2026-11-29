// Deterministic screenshot scenes. ?shot=start|play|twist|build|win|fail stages
// a real frame of the game (never a mock-up) and then flags window.__shotReady
// so a headless browser knows when to capture.

import * as THREE from 'three';
import { RULES, UPPER_ISLANDS, LOWER_ISLANDS } from './config.js';

function finish(delay = 320) {
  const flag = () => {
    window.__shotReady = true;
  };
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      window.setTimeout(flag, delay);
    });
  });
}

/** Points the first-person camera at a world point without touching gameplay. */
function aim(game, target, roll = 0) {
  const eye = game.player.eyePosition(new THREE.Vector3());
  game.camera.position.copy(eye);
  const dx = target.x - eye.x;
  const dy = target.y - eye.y;
  const dz = target.z - eye.z;
  const flat = Math.hypot(dx, dz);
  game.camera.rotation.set(Math.atan2(dy, flat), Math.atan2(-dx, -dz), roll);
  game.camera.fov = 72;
  game.camera.updateProjectionMatrix();
}

function stand(game, x, y, z, facing, gravityDir = -1) {
  game.player.position.set(x, y, z);
  game.player.velocity.set(0, 0, 0);
  game.player.gravityDir = gravityDir;
  game.player.roll = gravityDir === -1 ? 0 : Math.PI;
  game.player.rollTarget = game.player.roll;
  game.player.grounded = true;
  game.player.yaw = facing ?? 0;
  game.player.pitch = 0;
}

function enterPlay(game) {
  game.state = 'playing';
  game.frozen = true;
  game.hud.showTitle(false);
  game.hud.hideEnd();
  game.hud.showPause(false);
  document.getElementById('hud').classList.remove('hidden');
}

function stats(game, { crystals, timeLeft, charges, gravityDir = -1 }) {
  game.collected = crystals;
  game.timeLeft = timeLeft;
  game.player.charges = charges;
  game.player.gravityDir = gravityDir;
  game.score = game.computeScore();
  game.hud.setCrystals(crystals);
  game.hud.setTime(timeLeft);
  game.hud.setFlips(charges);
  game.hud.setScore(game.score);
  game.hud.setFlipped(gravityDir > 0);
  game.world.crystals.forEach((crystal, index) => {
    crystal.collected = index < crystals;
    if (crystal.node) game.showCrystal(crystal, !crystal.collected);
  });
}

function pickCrystal(game, layer, offset = 0) {
  const list = game.world.crystals.filter((crystal) => crystal.layer === layer);
  return list[offset] ?? game.world.crystals[0];
}

/** True when nothing solid sits between two world points. */
function sightClear(game, from, to) {
  const direction = new THREE.Vector3().subVectors(to, from).normalize();
  const distance = from.distanceTo(to) - 0.55;
  return !game.world.raycast(from, direction, distance);
}

/** True when the player's body would fit at this spot, with a little elbow room. */
function standRoom(game, x, z, feet) {
  for (let dx = -1; dx <= 1; dx += 1) {
    for (let dz = -1; dz <= 1; dz += 1) {
      for (let dy = 0; dy <= 2; dy += 1) {
        if (game.world.isSolid(Math.floor(x) + dx, Math.floor(feet) + dy, Math.floor(z) + dz)) return false;
      }
    }
  }
  return true;
}

/**
 * Finds a stand point on the same island as `crystal` that has a clear line of
 * sight to it, so gameplay screenshots never frame the player inside a canopy.
 */
function viewpointFor(game, crystal, radius = 7) {
  for (const distance of [radius, radius - 1.5, radius + 1.5, radius - 3]) {
    for (let i = 0; i < 24; i += 1) {
      const angle = (i / 24) * Math.PI * 2;
      const x = crystal.x + Math.cos(angle) * distance;
      const z = crystal.z + Math.sin(angle) * distance;
      const surface = game.world.surfaceAt(Math.floor(x), Math.floor(z));
      if (surface === null) continue;
      const feet = surface + 0.9;
      if (!standRoom(game, x, z, feet - 0.9)) continue;
      const eye = new THREE.Vector3(x, feet + 0.62, z);
      const target = new THREE.Vector3(crystal.x, crystal.y + 0.35, crystal.z);
      if (!sightClear(game, eye, target)) continue;
      if (Math.abs(surface - Math.floor(crystal.y) + 1) > 3) continue;
      return { x, y: feet, z, target };
    }
  }
  return null;
}

function stageBuild(game) {
  const world = game.world;
  const baseX = 8;
  const baseZ = 1;

  // A small prism-and-cloudstone tower with a lookout ledge.
  for (let y = 0; y < 6; y += 1) {
    for (let x = 0; x < 2; x += 1) {
      for (let z = 0; z < 2; z += 1) {
        const id = y === 5 ? 5 : y % 2 === 0 ? 1 : 2;
        world.set(baseX + x, y, baseZ + z, id);
      }
    }
  }
  for (let x = -1; x <= 4; x += 1) {
    world.set(baseX + x, 6, baseZ, 5);
    world.set(baseX + x, 6, baseZ + 1, 1);
  }
  // A bridge heading out toward the eastern isle.
  for (let i = 0; i < 7; i += 1) {
    world.set(baseX + 2 + i, 5, baseZ + 1, i % 3 === 0 ? 6 : 1);
  }
  game.rebuildMesh({ immediate: true });
}

/**
 * Stages one of the documented scenes. Every scene is rendered by the game's
 * own camera and world; nothing is drawn on top of the screenshot.
 */
export function applyShot(game, name) {
  switch (name) {
    case 'start': {
      game.state = 'title';
      game.hud.showTitle(true);
      document.getElementById('hud').classList.add('hidden');
      game.elapsed = 0;
      game.camera.position.set(39.6, 15, 42.5);
      game.camera.rotation.set(0, 0, 0);
      game.camera.lookAt(-4, 15, 0);
      game.camera.fov = 56;
      game.camera.updateProjectionMatrix();
      finish(1100);
      break;
    }

    case 'play': {
      enterPlay(game);
      const crystal = pickCrystal(game, 'lower', 0);
      const spot = viewpointFor(game, crystal, 5.8);
      if (spot) {
        stand(game, spot.x, spot.y, spot.z, 0);
        stats(game, { crystals: 0, timeLeft: 288, charges: 2 });
        aim(game, spot.target);
      } else {
        stand(game, crystal.x, crystal.y + 0.05, crystal.z + 6, 0);
        stats(game, { crystals: 0, timeLeft: 288, charges: 2 });
        aim(game, { x: crystal.x, y: crystal.y, z: crystal.z });
      }
      finish();
      break;
    }

    case 'twist': {
      enterPlay(game);
      const crown = UPPER_ISLANDS[0];
      const base = crown.base;
      // Stand on the inverted island's rim and look out at the lower isles: in
      // this flipped view they hang in the sky, which is the whole twist.
      stand(game, crown.x + 2.5, base - 0.9, crown.z + crown.r - 2.5, 0, 1);
      stats(game, { crystals: 3, timeLeft: 166, charges: 2, gravityDir: 1 });
      game.applyFill(1);
      aim(game, { x: -5, y: 4, z: -12 }, Math.PI);
      finish();
      break;
    }

    case 'build': {
      enterPlay(game);
      stageBuild(game);
      const hearth = LOWER_ISLANDS[0];
      stand(game, 12.4, 6.9, 7.2, 0);
      stats(game, { crystals: 4, timeLeft: 141, charges: 2 });
      game.camera.position.set(15.4, 9.8, 12.6);
      game.camera.rotation.set(0, 0, 0);
      game.camera.lookAt(hearth.x + 8.4, 3.2, hearth.z + 2.4);
      game.camera.fov = 60;
      game.camera.updateProjectionMatrix();
      finish();
      break;
    }

    case 'win': {
      enterPlay(game);
      game.collected = RULES.crystalsNeeded;
      game.timeLeft = 97;
      game.score = game.computeScore();
      game.win();
      game.camera.position.set(27, 16, 32);
      game.camera.rotation.set(0, 0, 0);
      game.camera.lookAt(0, 4, 0);
      game.camera.fov = 66;
      game.camera.updateProjectionMatrix();
      finish(500);
      break;
    }

    case 'fail': {
      enterPlay(game);
      stats(game, { crystals: 2, timeLeft: 212, charges: 0 });
      game.timeLeft = 0;
      game.lose('time');
      game.camera.position.set(21, 14, 26);
      game.camera.rotation.set(0, 0, 0);
      game.camera.lookAt(0, 3, 0);
      finish(500);
      break;
    }

    default: {
      // An unknown scene still yields a playable frame rather than a blank page.
      enterPlay(game);
      stand(game, game.world.spawn.x, 1.0, game.world.spawn.z, 0);
      stats(game, { crystals: 0, timeLeft: RULES.seconds, charges: 2 });
      aim(game, { x: 0, y: 2, z: -4 });
      finish();
    }
  }
}
