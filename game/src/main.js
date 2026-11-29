// Skyflip Isles — the game loop. Builds the dusk sky, the isles, the six
// gravity crystals, then wires input to mining, building, flipping gravity and
// the five-minute run. Every asset is generated here; the page makes no
// network request beyond its own files.

import * as THREE from 'three';
import {
  SKY, PHYS, RULES, BLOCKS, HOTBAR, SWATCH, FLIP_LIGHT, DEFAULTS,
} from './config.js';
import { buildAtlas } from './textures.js';
import { World, CHUNK_SIZE } from './world.js';
import { buildChunkGeometry, makeHighlight } from './mesher.js';
import { Player } from './player.js';
import { Input } from './input.js';
import { Hud } from './hud.js';
import { Sound } from './audio.js';
import { Settings } from './settings.js';
import { applyShot } from './shots.js';

// The crosshair never moves: targeting always samples the exact centre of the
// screen in normalised device coordinates, whatever the mouse is doing.
const SCREEN_CENTRE = new THREE.Vector2(0, 0);

// How long a single frame may spend rebuilding chunk meshes. A block edit
// rebuilds at most a handful of chunks; anything left over waits one frame, so
// no edit can stall the loop.
const CHUNK_BUDGET_MS = 2.5;

const params = new URLSearchParams(window.location.search);
const shotName = params.get('shot');
const seed = Number.parseInt(params.get('seed') ?? '', 10) || 20261129;

class Game {
  constructor() {
    this.canvas = document.getElementById('scene');
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.22;

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.Fog(SKY.fog, SKY.fogNear, SKY.fogFar);

    this.camera = new THREE.PerspectiveCamera(72, window.innerWidth / window.innerHeight, 0.06, 800);
    this.camera.rotation.order = 'YXZ';
    this.raycaster = new THREE.Raycaster();
    this.target = null;

    this.hud = new Hud();
    this.hudRoot = document.getElementById('hud');
    this.input = new Input(this.canvas);
    this.sound = new Sound();
    this.eye = new THREE.Vector3();
    this.clock = new THREE.Clock();
    this.elapsed = 0;
    this.state = 'title';
    this.paused = false;
    this.frozen = false;
    this.hadLock = false;
    this.shotMode = Boolean(shotName);
    this.selected = HOTBAR[0];
    this.timeLeft = RULES.seconds;
    this.collected = 0;
    this.score = 0;
    this.blocksPlaced = 0;
    this.blocksMined = 0;
    this.timerAccumulator = 0;
    this.fovKick = 0;
    this.flipTilt = 0;
    this.flipTiltDuration = 0.42;
    this.flipTiltDir = 1;
    this.baseFov = DEFAULTS.fov;
    this.fillMix = 0;
    this.settingsOrigin = 'title';

    this.buildSky();
    this.buildLights();
    this.buildMaterials();
    this.buildWorld();
    this.buildHighlight();
    this.buildDebris();
    this.bindUi();
    this.bindInput();

    window.addEventListener('resize', () => this.resize());

    if (shotName) {
      applyShot(this, shotName);
    } else {
      this.hud.showTitle(true);
      this.hudRoot.classList.add('hidden');
    }

    // Build every shader and driver pipeline before the first played frame.
    this.prewarm();
    this.renderer.setAnimationLoop(() => this.frame());
  }

  // ---------- scenery ----------

  buildSky() {
    const skyGeometry = new THREE.SphereGeometry(420, 32, 20);
    const skyMaterial = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        topColour: { value: new THREE.Color(SKY.zenith) },
        bottomColour: { value: new THREE.Color(SKY.horizon) },
      },
      vertexShader: `
        varying vec3 vDirection;
        void main() {
          vDirection = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        varying vec3 vDirection;
        uniform vec3 topColour;
        uniform vec3 bottomColour;
        void main() {
          float t = smoothstep(-0.32, 0.55, vDirection.y);
          vec3 colour = mix(bottomColour, topColour, t);
          // A soft warm band near the horizon.
          colour += vec3(0.18, 0.07, 0.13) * pow(max(0.0, 1.0 - abs(vDirection.y + 0.12)), 5.0);
          gl_FragColor = vec4(colour, 1.0);
        }
      `,
    });
    const sky = new THREE.Mesh(skyGeometry, skyMaterial);
    sky.frustumCulled = false;
    this.scene.add(sky);

    // Stars, thinning toward the horizon band.
    const count = 1100;
    const positions = new Float32Array(count * 3);
    const colours = new Float32Array(count * 3);
    const tint = new THREE.Color();
    for (let i = 0; i < count; i += 1) {
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(Math.random() * 1.7 - 0.7);
      const radius = 360;
      positions[i * 3] = Math.sin(phi) * Math.cos(theta) * radius;
      positions[i * 3 + 1] = Math.cos(phi) * radius;
      positions[i * 3 + 2] = Math.sin(phi) * Math.sin(theta) * radius;
      tint.setHSL(0.55 + Math.random() * 0.2, 0.5, 0.72 + Math.random() * 0.25);
      colours[i * 3] = tint.r;
      colours[i * 3 + 1] = tint.g;
      colours[i * 3 + 2] = tint.b;
    }
    const starGeometry = new THREE.BufferGeometry();
    starGeometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    starGeometry.setAttribute('color', new THREE.BufferAttribute(colours, 3));
    const stars = new THREE.Points(
      starGeometry,
      new THREE.PointsMaterial({ size: 2.1, sizeAttenuation: false, vertexColors: true, transparent: true, opacity: 0.85, fog: false }),
    );
    stars.frustumCulled = false;
    this.scene.add(stars);

    // A dim low sun behind the far isles.
    const glow = document.createElement('canvas');
    glow.width = 128;
    glow.height = 128;
    const ctx = glow.getContext('2d');
    const gradient = ctx.createRadialGradient(64, 64, 4, 64, 64, 64);
    gradient.addColorStop(0, 'rgba(255, 226, 190, 1)');
    gradient.addColorStop(0.25, 'rgba(255, 176, 150, 0.55)');
    gradient.addColorStop(1, 'rgba(255, 140, 170, 0)');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 128, 128);
    this.glowTexture = new THREE.CanvasTexture(glow);
    const sun = new THREE.Sprite(new THREE.SpriteMaterial({
      map: this.glowTexture,
      transparent: true,
      opacity: 0.75,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: false,
    }));
    sun.position.set(168, 96, -210);
    sun.scale.set(120, 120, 1);
    this.scene.add(sun);

    // Slow drifting motes of light.
    const motes = 260;
    const motePositions = new Float32Array(motes * 3);
    for (let i = 0; i < motes; i += 1) {
      motePositions[i * 3] = (Math.random() - 0.5) * 130;
      motePositions[i * 3 + 1] = Math.random() * 70 - 14;
      motePositions[i * 3 + 2] = (Math.random() - 0.5) * 130;
    }
    const moteGeometry = new THREE.BufferGeometry();
    moteGeometry.setAttribute('position', new THREE.BufferAttribute(motePositions, 3));
    this.motes = new THREE.Points(
      moteGeometry,
      new THREE.PointsMaterial({ color: 0xbcd2ff, size: 0.13, transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending }),
    );
    this.scene.add(this.motes);
  }

  buildLights() {
    this.hemisphere = new THREE.HemisphereLight(0x9d8bff, 0x2c2050, 0.85);
    this.scene.add(this.hemisphere);
    this.ambient = new THREE.AmbientLight(0x5a4a9a, 0.35);
    this.scene.add(this.ambient);

    const sun = new THREE.DirectionalLight(0xffe0c0, 3.1);
    sun.position.set(48, 92, 42);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.left = -74;
    sun.shadow.camera.right = 74;
    sun.shadow.camera.top = 74;
    sun.shadow.camera.bottom = -74;
    sun.shadow.camera.near = 10;
    sun.shadow.camera.far = 240;
    sun.shadow.bias = -0.0009;
    sun.shadow.normalBias = 0.035;
    this.scene.add(sun);
    this.sun = sun;

    // Light from below: a faint blue rim normally, and the main fill that makes
    // the inverted isles readable once gravity flips.
    const rim = new THREE.DirectionalLight(0x8fe0ff, 0.55);
    rim.position.set(-48, -80, -34);
    this.scene.add(rim);
    this.rim = rim;
  }

  buildMaterials() {
    const atlas = buildAtlas();
    this.uv = atlas.uv;
    const texture = new THREE.CanvasTexture(atlas.canvas);
    texture.magFilter = THREE.NearestFilter;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.generateMipmaps = true;
    this.atlasTexture = texture;

    this.voxelMaterial = new THREE.MeshLambertMaterial({
      map: texture,
      vertexColors: true,
    });
  }

  buildWorld() {
    this.world = new World(seed);
    this.voxelGroup = new THREE.Group();
    this.scene.add(this.voxelGroup);
    this.chunkMeshes = new Map();
    this.dirtyChunks = new Set();
    this.crystalGroup = new THREE.Group();
    this.scene.add(this.crystalGroup);
    // Every chunk is built while loading, so the first playable frame is ready.
    this.rebuildMesh({ immediate: true });
    this.createCrystals();

    this.player = new Player(this.world, this.world.spawn);
    this.hud.setSelected(this.selected);
    this.hud.setCrystals(0);
    this.hud.setFlips(this.player.charges);
    this.hud.setTime(RULES.seconds);
    this.hud.setScore(0);
  }

  /**
   * Draws one throwaway frame with every object forced visible. three compiles a
   * material the first time it is drawn, and the GPU driver builds the pipeline
   * on that first draw too — which is why merely compiling was not enough. Left
   * lazy, whichever crystal or the target highlight first entered the view
   * stalled a frame for ~270 ms and then jerked forward once.
   */
  prewarm() {
    if (this.state === 'title') this.titleCamera();
    // Every node, not just renderables: the highlight and collected crystals
    // sit inside groups that are hidden, which would hide their children too.
    const touched = [];
    this.scene.traverse((node) => {
      touched.push([node, node.visible, node.frustumCulled]);
      node.visible = true;
      node.frustumCulled = false;
    });
    this.renderer.render(this.scene, this.camera);
    for (let i = 0; i < touched.length; i += 1) {
      touched[i][0].visible = touched[i][1];
      touched[i][0].frustumCulled = touched[i][2];
    }
  }

  /**
   * Queues chunk rebuilds. With no arguments every chunk is queued; `immediate`
   * flushes the whole queue at once, which is only used while loading.
   */
  rebuildMesh({ immediate = false } = {}) {
    this.dirtyChunks.clear();
    this.world.chunks.forEach((blocks, key) => this.dirtyChunks.add(key));
    if (immediate) this.flushDirtyChunks(Infinity);
  }

  /**
   * Queues the chunk under a changed voxel, plus any neighbour whose seam the
   * change could expose or hide. Camera movement alone queues nothing.
   */
  markChunkDirty(x, z) {
    this.dirtyChunks.add(World.chunkKey(x, z));
    const lx = ((x % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
    const lz = ((z % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
    const dx = lx === 0 ? -1 : lx === CHUNK_SIZE - 1 ? 1 : 0;
    const dz = lz === 0 ? -1 : lz === CHUNK_SIZE - 1 ? 1 : 0;
    if (dx) this.dirtyChunks.add(World.chunkKey(x + dx, z));
    if (dz) this.dirtyChunks.add(World.chunkKey(x, z + dz));
    if (dx && dz) this.dirtyChunks.add(World.chunkKey(x + dx, z + dz));
  }

  /** Rebuilds queued chunks until the frame's budget runs out. */
  flushDirtyChunks(budget = CHUNK_BUDGET_MS) {
    if (this.dirtyChunks.size === 0) return;
    const start = performance.now();
    for (const key of this.dirtyChunks) {
      const comma = key.indexOf(',');
      this.rebuildChunk(Number(key.slice(0, comma)), Number(key.slice(comma + 1)));
      this.dirtyChunks.delete(key);
      if (performance.now() - start >= budget) break;
    }
  }

  rebuildChunk(cx, cz) {
    const key = `${cx},${cz}`;
    const geometry = buildChunkGeometry(this.world, this.uv, cx, cz);
    const mesh = this.chunkMeshes.get(key);
    if (!geometry) {
      if (mesh) {
        this.voxelGroup.remove(mesh);
        mesh.geometry.dispose();
        this.chunkMeshes.delete(key);
      }
      return;
    }
    if (mesh) {
      const old = mesh.geometry;
      mesh.geometry = geometry;
      old.dispose();
      return;
    }
    const created = new THREE.Mesh(geometry, this.voxelMaterial);
    created.castShadow = true;
    created.receiveShadow = true;
    this.voxelGroup.add(created);
    this.chunkMeshes.set(key, created);
  }

  disposeChunkMeshes() {
    this.chunkMeshes.forEach((mesh) => {
      this.voxelGroup.remove(mesh);
      mesh.geometry.dispose();
    });
    this.chunkMeshes.clear();
    this.dirtyChunks.clear();
  }

  crystalMaterial() {
    return new THREE.MeshStandardMaterial({
      color: 0xa9f6ff,
      emissive: 0x2fd8ff,
      emissiveIntensity: 1.5,
      metalness: 0.25,
      roughness: 0.18,
    });
  }

  createCrystals() {
    const stale = new Set();
    this.crystalGroup.traverse((node) => {
      if (node.geometry) stale.add(node.geometry);
      if (node.material) stale.add(node.material);
    });
    this.crystalGroup.clear();
    stale.forEach((resource) => resource.dispose());

    const material = this.crystalMaterial();
    this.world.crystals.forEach((crystal) => {
      const group = new THREE.Group();
      group.position.set(crystal.x, crystal.y, crystal.z);

      const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.38, 0), material);
      core.castShadow = true;
      group.add(core);

      const shell = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.62, 0),
        new THREE.MeshBasicMaterial({ color: 0x9ff2ff, wireframe: true, transparent: true, opacity: 0.4 }),
      );
      group.add(shell);

      const halo = new THREE.Sprite(new THREE.SpriteMaterial({
        map: this.glowTexture,
        color: 0x8ef6ff,
        transparent: true,
        opacity: 0.95,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }));
      halo.scale.set(3.4, 3.4, 1);
      group.add(halo);

      const light = new THREE.PointLight(0x63e6ff, 3.2, 9, 2);
      group.add(light);

      group.userData = { core, shell, halo, light, phase: Math.random() * Math.PI * 2 };
      crystal.node = group;
      this.crystalGroup.add(group);
    });
  }

  buildHighlight() {
    this.highlight = makeHighlight();
    this.highlight.visible = false;
    this.scene.add(this.highlight);
  }

  buildDebris() {
    this.sparks = [];
    this.sparkRendered = 0;
    const geometry = new THREE.BufferGeometry();
    const positions = new Float32Array(120 * 3);
    const colours = new Float32Array(120 * 3);
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(colours, 3));
    this.sparkGeometry = geometry;
    this.sparkPoints = new THREE.Points(
      geometry,
      new THREE.PointsMaterial({ size: 0.16, vertexColors: true, transparent: true, opacity: 0.95, depthWrite: false }),
    );
    this.sparkPoints.frustumCulled = false;
    this.scene.add(this.sparkPoints);

    // Small instanced cubes for block debris and crystal sparkles. One draw
    // call, capped at 120, so bursts never threaten the frame rate.
    this.cubeParticles = [];
    this.cubeRendered = 0;
    this.cubeCapacity = 120;
    this.cubeMesh = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.16, 0.16, 0.16),
      new THREE.MeshBasicMaterial({ transparent: true }),
      this.cubeCapacity,
    );
    this.cubeMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.cubeMesh.frustumCulled = false;
    this.cubeMesh.castShadow = false;
    const hidden = new THREE.Matrix4().makeScale(0, 0, 0);
    const white = new THREE.Color(0xffffff);
    for (let i = 0; i < this.cubeCapacity; i += 1) {
      this.cubeMesh.setMatrixAt(i, hidden);
      this.cubeMesh.setColorAt(i, white);
    }
    this.cubeMesh.instanceMatrix.needsUpdate = true;
    this.cubeMesh.instanceColor.needsUpdate = true;
    this.scene.add(this.cubeMesh);
    this.cubeMatrix = new THREE.Matrix4();
    this.cubeQuat = new THREE.Quaternion();
    this.cubeEuler = new THREE.Euler();
    this.cubePos = new THREE.Vector3();
    this.cubeScale = new THREE.Vector3();
  }

  // ---------- UI wiring ----------

  bindUi() {
    // The panel is the only place settings are shown, and it owns the values,
    // so input, sound and camera all read from the same source.
    this.settings = new Settings((values) => this.applySettings(values));
    document.getElementById('play-button').addEventListener('click', () => this.begin());
    document.getElementById('resume-button').addEventListener('click', () => this.resume());
    const pause = document.getElementById('pause-screen');
    pause.addEventListener('click', () => this.resume());
    // Opening the panel from the pause veil must not resume the game.
    document.getElementById('pause-settings-button').addEventListener('click', (event) => {
      event.stopPropagation();
      this.openSettings('pause');
    });
    document.getElementById('settings-button').addEventListener('click', (event) => {
      event.stopPropagation();
      this.openSettings('title');
    });
    const panel = document.getElementById('settings-screen');
    panel.addEventListener('click', (event) => {
      event.stopPropagation();
      if (event.target === panel) this.closeSettings();
    });
    document.getElementById('settings-close').addEventListener('click', () => this.closeSettings());
    document.getElementById('again-button').addEventListener('click', () => this.restart());
    this.hud.hotbar.addEventListener('click', (event) => {
      const slot = event.target.closest('.slot');
      if (!slot) return;
      this.selectBlock(Number(slot.dataset.block));
      this.canvas.focus();
    });
  }

  applySettings({ sensitivity, invertY, volume, muted, fov }) {
    this.input.setSensitivity(sensitivity);
    this.input.setInvertY(invertY);
    this.sound.setVolume(volume, muted);
    this.baseFov = fov;
  }

  openSettings(origin) {
    this.settingsOrigin = origin;
    this.settings.show(true);
    this.hud.showTitle(false);
    this.hud.showPause(false);
    if (document.pointerLockElement) document.exitPointerLock();
  }

  closeSettings() {
    this.settings.show(false);
    if (this.settingsOrigin === 'pause' && this.paused) {
      this.hud.showPause(true);
    } else {
      this.hud.showTitle(this.state === 'title');
    }
  }

  bindInput() {
    this.input.onKey = (code) => {
      if (this.shotMode) return;
      if (code === 'KeyF') this.doFlip();
      if (code === 'KeyR') this.restart();
      if (/^Digit[1-6]$/.test(code)) {
        const block = HOTBAR[Number(code.slice(5)) - 1];
        if (block) this.selectBlock(block);
      }
    };

    this.input.onLockChange = (locked) => {
      if (this.shotMode) return;
      if (locked) {
        this.hadLock = true;
        this.paused = false;
        this.hud.showPause(false);
      } else if (this.state === 'playing' && this.hadLock) {
        this.paused = true;
        this.hud.showPause(true);
      }
    };
  }

  selectBlock(id) {
    if (!BLOCKS[id]) return;
    this.selected = id;
    this.hud.setSelected(id);
  }

  begin() {
    this.sound.unlock();
    this.hud.showTitle(false);
    this.hudRoot.classList.remove('hidden');
    this.hud.hideEnd();
    this.hud.showPause(false);
    this.state = 'playing';
    this.paused = false;
    this.timeLeft = RULES.seconds;
    this.collected = 0;
    this.score = 0;
    this.blocksPlaced = 0;
    this.blocksMined = 0;
    this.player.reset(this.world.spawn);
    this.applyStats();
    this.input.requestLock();
  }

  resume() {
    this.sound.unlock();
    this.paused = false;
    this.hud.showPause(false);
    if (!this.shotMode) this.input.requestLock();
  }

  restart() {
    this.hud.hideEnd();
    this.hud.showPause(false);
    this.state = 'playing';
    this.paused = false;
    this.frozen = false;
    this.timeLeft = RULES.seconds;
    this.collected = 0;
    this.score = 0;
    this.blocksPlaced = 0;
    this.blocksMined = 0;
    this.disposeChunkMeshes();
    this.world = new World(seed);
    this.rebuildMesh({ immediate: true });
    this.createCrystals();
    this.prewarm();
    this.sparks.length = 0;
    this.cubeParticles.length = 0;
    this.player.world = this.world;
    this.player.reset(this.world.spawn);
    this.hud.showTitle(false);
    this.hudRoot.classList.remove('hidden');
    this.applyStats();
    this.sound.unlock();
    if (!this.shotMode) this.input.requestLock();
  }

  applyStats() {
    this.hud.setCrystals(this.collected);
    this.hud.setTime(this.timeLeft);
    this.hud.setScore(this.score);
    this.hud.setFlips(this.player.charges);
    this.hud.setFlipped(this.player.gravityDir > 0);
  }

  // ---------- actions ----------

  doFlip() {
    if (this.state !== 'playing' || this.paused) return;
    if (!this.player.flip()) {
      this.sound.denied();
      this.hud.pulseFlip();
      return;
    }
    this.sound.flip();
    this.hud.pulseFlip();
    this.hud.setFlips(this.player.charges);
    this.hud.setFlipped(this.player.gravityDir > 0);
    this.fovKick = 8;
    // A short camera roll past the new orientation plus a ring of light at the
    // player's feet. Purely visual: movement and input keep running.
    this.flipTilt = this.flipTiltDuration;
    this.flipTiltDir = this.player.rollTarget > Math.PI / 2 ? 1 : -1;
    this.spawnFlipBurst();
  }

  spawnFlipBurst() {
    const colour = new THREE.Color(0xd8f8ff);
    const { x, y, z } = this.player.position;
    const ringY = y + this.player.upSign * 0.35;
    for (let i = 0; i < 18; i += 1) {
      if (this.sparks.length >= 120) this.sparks.shift();
      const angle = (i / 18) * Math.PI * 2 + Math.random() * 0.3;
      const speed = 1.8 + Math.random() * 2.6;
      this.sparks.push({
        x,
        y: ringY + (Math.random() - 0.5) * 0.6,
        z,
        vx: Math.cos(angle) * speed,
        vy: this.player.upSign * (0.8 + Math.random() * 2.4),
        vz: Math.sin(angle) * speed,
        life: 0.3 + Math.random() * 0.16,
        max: 0.46,
        colour,
      });
    }
  }

  /**
   * Voxel under the crosshair, computed once and remembered as this.target.
   * Pointer lock parks the system cursor, so the mouse's screen position is
   * stale and must never be used: the ray is cast from NDC (0, 0), the exact
   * centre of the viewport, along the camera's forward axis. The camera is
   * synced to the player first by updateCamera().
   *
   * The highlight, breaking and placing all read this one result, so they can
   * never disagree about which block the crosshair is on.
   */
  aim() {
    this.camera.updateMatrixWorld();
    this.raycaster.setFromCamera(SCREEN_CENTRE, this.camera);
    this.target = this.world.raycast(
      this.raycaster.ray.origin,
      this.raycaster.ray.direction,
      PHYS.reach,
    );
    return this.target;
  }

  handleActions() {
    const actions = this.input.takeActions();
    for (let i = 0; i < actions.length; i += 1) {
      const action = actions[i];
      if (action.type === 'select') {
        const block = HOTBAR[action.index];
        if (block) this.selectBlock(block);
        continue;
      }
      if (action.type === 'cycle') {
        const index = HOTBAR.indexOf(this.selected);
        const next = (index + action.direction + HOTBAR.length) % HOTBAR.length;
        this.selectBlock(HOTBAR[next]);
        continue;
      }
      if (action.type === 'break') this.breakBlock();
      if (action.type === 'place') this.placeBlock();
    }
  }

  breakBlock() {
    const hit = this.target;
    if (!hit) return;
    const broken = this.world.get(hit.x, hit.y, hit.z);
    this.world.set(hit.x, hit.y, hit.z, 0);
    this.markChunkDirty(hit.x, hit.z);
    this.sound.mine();
    this.blocksMined += 1;
    this.score = this.computeScore();
    this.hud.setScore(this.score);
    this.spawnCubeDebris(hit.x + 0.5, hit.y + 0.5, hit.z + 0.5, SWATCH[broken] ?? '#ffffff', 12);
  }

  placeBlock() {
    const hit = this.target;
    if (!hit) return;
    const x = hit.x + hit.normal.x;
    const y = hit.y + hit.normal.y;
    const z = hit.z + hit.normal.z;
    if (this.world.isSolid(x, y, z)) return;
    if (this.player.occupies(x, y, z)) return;
    this.world.set(x, y, z, this.selected);
    this.markChunkDirty(x, z);
    this.sound.build();
    this.blocksPlaced += 1;
    this.score = this.computeScore();
    this.hud.setScore(this.score);
  }

  spawnSparks(x, y, z, colour, count) {
    const tint = new THREE.Color(colour);
    for (let i = 0; i < count; i += 1) {
      if (this.sparks.length >= 120) this.sparks.shift();
      this.sparks.push({
        x, y, z,
        vx: (Math.random() - 0.5) * 4,
        vy: Math.random() * 4 + 1,
        vz: (Math.random() - 0.5) * 4,
        life: 0.55 + Math.random() * 0.3,
        max: 0.85,
        colour: tint,
      });
    }
  }

  /**
   * Throws small coloured cubes out of a broken block, or a floatier sparkle
   * when `sparkle` is set. They fade by shrinking, so no per-particle material
   * is needed and the whole burst stays one instanced draw.
   */
  spawnCubeDebris(x, y, z, colour, count, { sparkle = false } = {}) {
    const tint = new THREE.Color(colour);
    for (let i = 0; i < count; i += 1) {
      if (this.cubeParticles.length >= this.cubeCapacity) this.cubeParticles.shift();
      const angle = Math.random() * Math.PI * 2;
      const speed = sparkle ? 1.4 + Math.random() * 2.2 : 1.1 + Math.random() * 2.6;
      this.cubeParticles.push({
        x: x + (Math.random() - 0.5) * 0.5,
        y: y + (Math.random() - 0.5) * 0.5,
        z: z + (Math.random() - 0.5) * 0.5,
        vx: Math.cos(angle) * speed,
        vy: this.player.upSign * (sparkle ? 0.6 + Math.random() * 2.2 : 1.2 + Math.random() * 2.4),
        vz: Math.sin(angle) * speed,
        rx: Math.random() * Math.PI,
        ry: Math.random() * Math.PI,
        rz: Math.random() * Math.PI,
        sx: (Math.random() - 0.5) * 9,
        sy: (Math.random() - 0.5) * 9,
        sz: (Math.random() - 0.5) * 9,
        life: sparkle ? 0.35 + Math.random() * 0.25 : 0.45 + Math.random() * 0.35,
        max: sparkle ? 0.6 : 0.8,
        size: sparkle ? 0.55 + Math.random() * 0.5 : 0.75 + Math.random() * 0.7,
        colour: tint,
      });
    }
  }

  updateCubeParticles(dt) {
    // Compact in place: no per-frame array copy, and nothing at all is written
    // while the pool is empty.
    const particles = this.cubeParticles;
    let live = 0;
    for (let i = 0; i < particles.length; i += 1) {
      const particle = particles[i];
      particle.life -= dt;
      if (particle.life <= 0) continue;
      particle.vy += this.player.gravityDir * 18 * dt;
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.z += particle.vz * dt;
      particle.rx += particle.sx * dt;
      particle.ry += particle.sy * dt;
      particle.rz += particle.sz * dt;
      particles[live] = particle;
      live += 1;
    }
    particles.length = live;
    if (live === 0 && this.cubeRendered === 0) return;

    for (let i = 0; i < live; i += 1) {
      const particle = particles[i];
      const fade = Math.max(0, particle.life / particle.max);
      const scale = particle.size * fade;
      this.cubePos.set(particle.x, particle.y, particle.z);
      this.cubeEuler.set(particle.rx, particle.ry, particle.rz);
      this.cubeQuat.setFromEuler(this.cubeEuler);
      this.cubeScale.set(scale, scale, scale);
      this.cubeMatrix.compose(this.cubePos, this.cubeQuat, this.cubeScale);
      this.cubeMesh.setMatrixAt(i, this.cubeMatrix);
      this.cubeMesh.setColorAt(i, particle.colour);
    }
    for (let i = live; i < this.cubeRendered; i += 1) {
      this.cubeMatrix.makeScale(0, 0, 0);
      this.cubeMesh.setMatrixAt(i, this.cubeMatrix);
    }
    this.cubeRendered = live;
    this.cubeMesh.instanceMatrix.needsUpdate = true;
    if (this.cubeMesh.instanceColor) this.cubeMesh.instanceColor.needsUpdate = true;
  }

  updateSparks(dt) {
    const sparks = this.sparks;
    let live = 0;
    for (let i = 0; i < sparks.length; i += 1) {
      const spark = sparks[i];
      spark.life -= dt;
      if (spark.life <= 0) continue;
      spark.vy -= 12 * dt;
      spark.x += spark.vx * dt;
      spark.y += spark.vy * dt;
      spark.z += spark.vz * dt;
      sparks[live] = spark;
      live += 1;
    }
    sparks.length = live;
    if (live === 0 && this.sparkRendered === 0) return;

    const positions = this.sparkGeometry.getAttribute('position');
    const colours = this.sparkGeometry.getAttribute('color');
    for (let i = 0; i < live; i += 1) {
      const spark = sparks[i];
      positions.setXYZ(i, spark.x, spark.y, spark.z);
      const fade = Math.max(0, spark.life / spark.max);
      colours.setXYZ(i, spark.colour.r * fade, spark.colour.g * fade, spark.colour.b * fade);
    }
    for (let i = live; i < this.sparkRendered; i += 1) {
      positions.setXYZ(i, 0, -999, 0);
      colours.setXYZ(i, 0, 0, 0);
    }
    this.sparkRendered = live;
    positions.needsUpdate = true;
    colours.needsUpdate = true;
  }

  /**
   * Shows or hides a crystal's parts. The group itself stays visible and its
   * PointLight stays in the scene at zero intensity: hiding a light would change
   * the scene's point-light count, and three then recompiles every lit material
   * in the world — a measured ~370 ms stall the moment a crystal is picked up.
   */
  showCrystal(crystal, visible) {
    if (!crystal.node) return;
    const { core, shell, halo, light } = crystal.node.userData;
    core.visible = visible;
    shell.visible = visible;
    halo.visible = visible;
    light.intensity = visible ? 3.2 : 0;
  }

  collectCrystal(crystal) {
    crystal.collected = true;
    this.showCrystal(crystal, false);
    this.collected += 1;
    this.player.charges += 1;
    this.score = this.computeScore();
    this.hud.setCrystals(this.collected);
    this.hud.setFlips(this.player.charges);
    this.hud.setScore(this.score);
    this.spawnSparks(crystal.x, crystal.y, crystal.z, 0x8ef6ff, 16);
    this.spawnCubeDebris(crystal.x, crystal.y, crystal.z, 0xdffbff, 10, { sparkle: true });
    this.sound.chime();
    this.hud.pulseCrystals();
    if (this.collected >= RULES.crystalsNeeded) this.win();
  }

  computeScore() {
    return this.collected * RULES.scorePerCrystal
      + this.blocksPlaced * RULES.scorePerBlock
      + this.blocksMined * RULES.scorePerMine;
  }

  win() {
    this.state = 'won';
    // The clock rewards speed once the last crystal is claimed.
    this.score = this.computeScore() + Math.round(Math.max(0, this.timeLeft)) * RULES.scorePerSecondLeft;
    this.hud.setScore(this.score);
    this.hudRoot.classList.add('hidden');
    this.hud.showEnd({ won: true, reason: 'crystals', crystals: this.collected, score: this.score, timeLeft: this.timeLeft });
    this.sound.win();
    if (document.pointerLockElement) document.exitPointerLock();
  }

  lose(reason) {
    this.state = 'lost';
    this.score = this.computeScore();
    this.hudRoot.classList.add('hidden');
    this.hud.showEnd({
      won: false,
      reason,
      crystals: this.collected,
      score: this.score,
      timeLeft: reason === 'time' ? 0 : this.timeLeft,
    });
    this.sound.lose();
    if (document.pointerLockElement) document.exitPointerLock();
  }

  // ---------- frame ----------

  frame() {
    const dt = Math.min(0.05, this.clock.getDelta());
    this.elapsed += dt;

    if (this.state === 'title') {
      this.titleCamera();
    } else if (this.state === 'playing' && !this.paused && !this.frozen) {
      this.update(dt);
    }

    this.flushDirtyChunks();
    this.animateScene(dt);
    this.renderer.render(this.scene, this.camera);
  }

  titleCamera() {
    const angle = this.shotMode ? 0.82 : this.elapsed * 0.04 + 0.82;
    const radius = 58;
    const height = 15;
    this.camera.position.set(Math.cos(angle) * radius, height, Math.sin(angle) * radius);
    this.camera.rotation.set(0, 0, 0);
    this.camera.lookAt(-4, 15, 0);
    this.camera.fov += (56 - this.camera.fov) * 0.1;
    this.camera.updateProjectionMatrix();
  }

  update(dt) {
    const look = this.input.takeLook();
    this.player.yaw -= look.x;
    this.player.pitch = THREE.MathUtils.clamp(this.player.pitch - look.y, -1.45, 1.45);

    this.player.update(dt, this.input);

    // The camera must be placed before the ray is cast. One raycast per frame
    // produces the single target that mining, building and the highlight share.
    this.updateCamera(dt);
    this.aim();

    this.handleActions();
    this.updateHighlight();

    // Time
    this.timeLeft -= dt;
    this.timerAccumulator += dt;
    if (this.timerAccumulator > 0.1) {
      this.timerAccumulator = 0;
      this.hud.setTime(this.timeLeft);
      this.hud.setScore(this.computeScore());
    }
    if (this.timeLeft <= 0) {
      this.timeLeft = 0;
      this.lose('time');
      return;
    }

    // Crystals
    const crystal = this.world.touchingPlayer(this.player);
    if (crystal) this.collectCrystal(crystal);
    this.updateCompass();

    // Falling out of the world
    if (this.player.gravityDir === -1 && this.player.position.y < -52) {
      this.lose('fall');
      return;
    }
    if (this.player.gravityDir === 1 && this.player.position.y > 118) {
      this.lose('fall');
      return;
    }
  }

  /**
   * The compass needle: the nearest uncollected crystal's horizontal bearing,
   * with the camera's roll folded in so it reads correctly while gravity is
   * inverted. It hides once the last crystal is claimed.
   */
  updateCompass() {
    if (this.collected >= RULES.crystalsNeeded) {
      this.hud.setCompass(null);
      return;
    }
    const px = this.player.position.x;
    const py = this.player.position.y;
    const pz = this.player.position.z;
    let nearest = null;
    let best = Infinity;
    const crystals = this.world.crystals;
    for (let i = 0; i < crystals.length; i += 1) {
      const crystal = crystals[i];
      if (crystal.collected) continue;
      const dx = crystal.x - px;
      const dy = crystal.y - py;
      const dz = crystal.z - pz;
      const distance = Math.hypot(dx, dy, dz);
      if (distance < best) {
        best = distance;
        nearest = crystal;
      }
    }
    if (!nearest) {
      this.hud.setCompass(null);
      return;
    }
    const dx = nearest.x - px;
    const dy = nearest.y - py;
    const dz = nearest.z - pz;
    const sin = Math.sin(this.player.yaw);
    const cos = Math.cos(this.player.yaw);
    const forward = -sin * dx - cos * dz;
    const right = cos * dx - sin * dz;
    const rho = this.player.roll;
    const screenRight = Math.cos(rho) * right + Math.sin(rho) * dy;
    this.hud.setCompass(Math.atan2(screenRight, forward), best);
  }

  updateCamera(dt) {
    const eye = this.player.eyePosition(this.eye);
    this.camera.position.copy(eye);
    const bob = this.player.grounded ? Math.sin(this.player.walkPhase * 2.2) * 0.035 : 0;
    this.camera.position.y += bob * this.player.upSign;

    // The flip tilt is a single quick sine roll that starts and ends at zero,
    // so it never leaves the view cocked once the effect is over.
    let tilt = 0;
    if (this.flipTilt > 0) {
      const progress = 1 - this.flipTilt / this.flipTiltDuration;
      tilt = Math.sin(progress * Math.PI) * 0.17 * this.flipTiltDir;
      this.flipTilt = Math.max(0, this.flipTilt - dt);
    }
    this.camera.rotation.set(this.player.pitch, this.player.yaw, this.player.roll + tilt);

    const targetFov = this.baseFov + this.fovKick;
    this.fovKick = Math.max(0, this.fovKick - dt * 30);
    const fov = this.camera.fov + (targetFov - this.camera.fov) * Math.min(1, dt * 8);
    // The projection matrix only changes while the lens is easing; leaving it
    // alone once settled saves rebuilding it every single frame.
    if (Math.abs(fov - this.camera.fov) > 1e-4) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }
    this.camera.updateMatrixWorld();
  }

  updateHighlight() {
    const hit = this.target;
    if (hit) {
      this.highlight.visible = true;
      this.highlight.position.set(hit.x + 0.5, hit.y + 0.5, hit.z + 0.5);
    } else {
      this.highlight.visible = false;
    }
  }

  /** Sets how strongly the inverted underside is lit: 0 down, 1 flipped. */
  applyFill(mix) {
    this.fillMix = mix;
    this.rim.intensity = 0.55 + (FLIP_LIGHT.fill - 0.55) * mix;
    this.hemisphere.intensity = 0.85 + (FLIP_LIGHT.hemisphere - 0.85) * mix;
    this.ambient.intensity = 0.35 + (FLIP_LIGHT.ambient - 0.35) * mix;
  }

  animateScene(dt) {
    // Ease the underside fill in while gravity points up and back out after.
    const target = this.player && this.player.gravityDir > 0 ? 1 : 0;
    this.fillMix += (target - this.fillMix) * Math.min(1, dt * 2.4);
    this.applyFill(this.fillMix);

    // Crystals bob and counter-rotate.
    for (let i = 0; i < this.world.crystals.length; i += 1) {
      const crystal = this.world.crystals[i];
      if (!crystal.node || crystal.collected) continue;
      const { core, shell, halo, phase } = crystal.node.userData;
      crystal.node.position.y = crystal.y + Math.sin(this.elapsed * 1.4 + phase) * 0.11;
      core.rotation.y += dt * 0.9;
      core.rotation.x += dt * 0.35;
      shell.rotation.y -= dt * 0.55;
      shell.rotation.z += dt * 0.3;
      const pulse = 1 + Math.sin(this.elapsed * 2.2 + phase) * 0.08;
      halo.scale.set(2.4 * pulse, 2.4 * pulse, 1);
    }

    // Motes drift upward, wrapping around.
    if (this.motes) {
      const positions = this.motes.geometry.getAttribute('position');
      for (let i = 0; i < positions.count; i += 1) {
        let y = positions.getY(i) + dt * (0.32 + (i % 7) * 0.03);
        if (y > 58) y = -14;
        positions.setY(i, y);
      }
      positions.needsUpdate = true;
    }

    this.updateSparks(dt);
    this.updateCubeParticles(dt);
  }

  resize() {
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
  }
}

// Expose the loop for the screenshot stager and for a quick console probe.
window.__skyflip = new Game();
