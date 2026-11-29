// The player: a small AABB that walks on whatever surface its gravity points
// at. Gravity is a sign, not a constant, and flipping it is the whole trick:
// the body falls up, lands on the underside of the sky islands, and the camera
// rolls over so the world reads upside down.

import * as THREE from 'three';
import { PHYS, RULES } from './config.js';

const EPS = 1e-4;

// Scratch vectors for the per-frame update. Reused so a playing frame does not
// hand the garbage collector a handful of vectors to sweep.
const FORWARD = new THREE.Vector3();
const RIGHT = new THREE.Vector3();
const WISH = new THREE.Vector3();
const DELTA = new THREE.Vector3();

export class Player {
  constructor(world, spawn) {
    this.world = world;
    this.position = new THREE.Vector3(spawn.x, spawn.y + PHYS.halfHeight, spawn.z);
    this.velocity = new THREE.Vector3();
    this.yaw = spawn.yaw ?? 0;
    this.pitch = -0.05;
    this.roll = 0;
    this.rollTarget = 0;
    this.gravityDir = -1; // world-space sign of gravitational acceleration
    this.grounded = false;
    this.charges = RULES.startingFlips;
    this.walkPhase = 0;
    this.spawn = { ...spawn };
  }

  get upSign() {
    return -this.gravityDir;
  }

  reset(spawn = this.spawn) {
    this.position.set(spawn.x, spawn.y + PHYS.halfHeight, spawn.z);
    this.velocity.set(0, 0, 0);
    this.yaw = spawn.yaw ?? 0;
    this.pitch = -0.05;
    this.roll = 0;
    this.rollTarget = 0;
    this.gravityDir = -1;
    this.grounded = false;
    this.charges = RULES.startingFlips;
    this.walkPhase = 0;
  }

  eyePosition(target = new THREE.Vector3()) {
    return target.set(
      this.position.x,
      this.position.y + this.upSign * PHYS.eyeHeight,
      this.position.z,
    );
  }

  /** Spends one charge and reverses gravity; false when the player has none. */
  flip() {
    if (this.charges <= 0) return false;
    this.charges -= 1;
    this.gravityDir *= -1;
    this.velocity.y = 0;
    this.grounded = false;
    this.rollTarget = this.gravityDir === -1 ? 0 : Math.PI;
    return true;
  }

  update(dt, input) {
    const forward = FORWARD.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    const right = RIGHT.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    const wish = WISH.set(0, 0, 0);
    if (input.down('KeyW')) wish.add(forward);
    if (input.down('KeyS')) wish.sub(forward);
    if (input.down('KeyD')) wish.add(right);
    if (input.down('KeyA')) wish.sub(right);

    const sprinting = input.down('ShiftLeft') || input.down('ShiftRight');
    const speed = sprinting ? PHYS.sprint : PHYS.walk;

    if (wish.lengthSq() > 0) {
      wish.normalize().multiplyScalar(speed);
      const accel = this.grounded ? PHYS.groundAccel : PHYS.airAccel;
      this.velocity.x = THREE.MathUtils.damp(this.velocity.x, wish.x, accel * 0.12, dt);
      this.velocity.z = THREE.MathUtils.damp(this.velocity.z, wish.z, accel * 0.12, dt);
    } else {
      const friction = this.grounded ? PHYS.groundFriction : PHYS.airFriction;
      this.velocity.x = THREE.MathUtils.damp(this.velocity.x, 0, friction, dt);
      this.velocity.z = THREE.MathUtils.damp(this.velocity.z, 0, friction, dt);
    }

    if (input.down('Space') && this.grounded) {
      this.velocity.y = this.upSign * PHYS.jump;
      this.grounded = false;
    }

    this.velocity.y += this.gravityDir * PHYS.gravity * dt;
    this.velocity.y = THREE.MathUtils.clamp(this.velocity.y, -PHYS.maxFall, PHYS.maxFall);

    // Walk bob is driven by horizontal speed, not by the vertical axis.
    const horizontal = Math.hypot(this.velocity.x, this.velocity.z);
    if (this.grounded && horizontal > 0.4) this.walkPhase += dt * horizontal * 1.9;

    this.move(dt);
    this.roll += (this.rollTarget - this.roll) * Math.min(1, dt * 10);
  }

  move(dt) {
    const delta = DELTA.copy(this.velocity).multiplyScalar(dt);
    const longest = Math.max(Math.abs(delta.x), Math.abs(delta.y), Math.abs(delta.z));
    const steps = Math.max(1, Math.ceil(longest / 0.2));
    const step = delta.divideScalar(steps);
    this.grounded = false;

    for (let i = 0; i < steps; i += 1) {
      this.moveAxis('x', step.x);
      this.moveAxis('z', step.z);
      this.moveAxis('y', step.y);
    }
  }

  moveAxis(axis, amount) {
    if (amount === 0) return;
    const before = this.position[axis];
    this.position[axis] += amount;
    if (!this.collides()) return;

    this.position[axis] = before;
    if (axis === 'y') {
      if (amount * this.gravityDir > 0) this.grounded = true;
      this.velocity.y = 0;
    } else {
      this.velocity[axis] = 0;
    }
  }

  collides() {
    const minX = Math.floor(this.position.x - PHYS.halfWidth + EPS);
    const maxX = Math.floor(this.position.x + PHYS.halfWidth - EPS);
    const minY = Math.floor(this.position.y - PHYS.halfHeight + EPS);
    const maxY = Math.floor(this.position.y + PHYS.halfHeight - EPS);
    const minZ = Math.floor(this.position.z - PHYS.halfWidth + EPS);
    const maxZ = Math.floor(this.position.z + PHYS.halfWidth - EPS);

    for (let x = minX; x <= maxX; x += 1) {
      for (let y = minY; y <= maxY; y += 1) {
        for (let z = minZ; z <= maxZ; z += 1) {
          if (this.world.isSolid(x, y, z)) return true;
        }
      }
    }
    return false;
  }

  /** True when a placed block would overlap the body. */
  occupies(x, y, z) {
    return (
      this.position.x + PHYS.halfWidth > x &&
      this.position.x - PHYS.halfWidth < x + 1 &&
      this.position.y + PHYS.halfHeight > y &&
      this.position.y - PHYS.halfHeight < y + 1 &&
      this.position.z + PHYS.halfWidth > z &&
      this.position.z - PHYS.halfWidth < z + 1
    );
  }
}
