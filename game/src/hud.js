// DOM overlay: the title, the HUD (crystals, clock, score, flip charges), the
// hotbar, the pause veil and the win/fail card. Keeping it in HTML means the
// text stays crisp and the 3D canvas stays a pure game view.

import { BLOCKS, HOTBAR, SWATCH, RULES } from './config.js';

function clock(seconds) {
  const whole = Math.max(0, Math.ceil(seconds));
  const minutes = Math.floor(whole / 60);
  const rest = whole % 60;
  return `${minutes}:${rest.toString().padStart(2, '0')}`;
}

export class Hud {
  constructor() {
    this.crystals = document.getElementById('crystal-count');
    this.crystalTotal = document.getElementById('crystal-total');
    this.timer = document.getElementById('timer');
    this.score = document.getElementById('score');
    this.flips = document.getElementById('flip-count');
    this.gravityTag = document.getElementById('gravity-tag');
    this.blockName = document.getElementById('block-name');
    this.hotbar = document.getElementById('hotbar');
    this.title = document.getElementById('title-screen');
    this.end = document.getElementById('end-screen');
    this.pause = document.getElementById('pause-screen');
    this.endTitle = document.getElementById('end-title');
    this.endSubtitle = document.getElementById('end-subtitle');
    this.endStats = document.getElementById('end-stats');
    this.flash = document.getElementById('flip-flash');
    this.compass = document.getElementById('compass');
    this.compassNeedle = document.getElementById('compass-needle');
    this.compassDistance = document.getElementById('compass-distance');
    // Remembered so a frame that does not change the bearing writes no DOM.
    this.compassAngle = null;
    this.compassBlocks = null;
    this.crystalTotal.textContent = String(RULES.crystalsNeeded);
    this.slots = [];

    HOTBAR.forEach((id, index) => {
      const slot = document.createElement('button');
      slot.type = 'button';
      slot.className = 'slot';
      slot.dataset.block = String(id);
      slot.style.setProperty('--swatch', SWATCH[id]);
      slot.innerHTML = `<span class="slot-key">${index + 1}</span><span class="slot-chip"></span><span class="slot-name">${BLOCKS[id].short ?? BLOCKS[id].name}</span>`;
      this.hotbar.appendChild(slot);
      this.slots.push(slot);
    });
  }

  setCrystals(count) {
    this.crystals.textContent = String(count);
    this.crystals.parentElement.classList.toggle('complete', count >= RULES.crystalsNeeded);
  }

  setTime(seconds) {
    this.timer.textContent = clock(seconds);
    this.timer.classList.toggle('urgent', seconds <= 30);
  }

  setScore(points) {
    this.score.textContent = Math.round(points).toLocaleString('en-US');
  }

  setFlips(count) {
    this.flips.textContent = String(count);
    this.flips.parentElement.classList.toggle('empty', count <= 0);
  }

  setFlipped(flipped) {
    this.gravityTag.textContent = flipped ? 'GRAVITY ↑ UP' : 'GRAVITY ↓ DOWN';
    this.gravityTag.classList.toggle('flipped', flipped);
    document.body.classList.toggle('flipped', flipped);
  }

  pulseCrystals() {
    const crest = this.crystals.closest('.crest') ?? this.crystals.parentElement;
    crest.classList.remove('pulse');
    void crest.offsetWidth;
    crest.classList.add('pulse');
  }

  setSelected(id) {
    this.slots.forEach((slot) => {
      slot.classList.toggle('selected', Number(slot.dataset.block) === id);
    });
    this.blockName.textContent = BLOCKS[id]?.name ?? '';
  }

  /** `angle` is radians clockwise from straight ahead; null hides the compass. */
  setCompass(angle, distance) {
    if (angle === null || angle === undefined) {
      this.compass.classList.add('hidden');
      this.compassAngle = null;
      this.compassBlocks = null;
      return;
    }
    const blocks = Math.max(1, Math.round(distance));
    // The needle and its label are written at most when they actually move;
    // this runs every frame, and a needless style/layout write is not free.
    if (angle === this.compassAngle && blocks === this.compassBlocks) return;
    this.compassAngle = angle;
    this.compassBlocks = blocks;
    this.compass.classList.remove('hidden');
    this.compassNeedle.style.transform = `rotate(${angle}rad)`;
    this.compassDistance.textContent = `${blocks} blocks`;
  }

  hideCompass() {
    this.compass.classList.add('hidden');
  }

  pulseFlip() {
    this.flash.classList.remove('run');
    // Force the animation to restart on rapid flips.
    void this.flash.offsetWidth;
    this.flash.classList.add('run');
  }

  showTitle(show) {
    this.title.classList.toggle('hidden', !show);
  }

  showPause(show) {
    this.pause.classList.toggle('hidden', !show);
  }

  showEnd({ won, reason = 'fall', crystals, score, timeLeft }) {
    this.end.classList.toggle('hidden', false);
    this.end.classList.toggle('won', won);
    this.endTitle.textContent = won ? 'Sky Claimed' : 'Lost to the Sky';
    if (won) {
      this.endSubtitle.textContent = 'Every gravity crystal is yours. The isles hold still for a moment.';
    } else if (reason === 'time') {
      this.endSubtitle.textContent = 'The clock burned out with crystals still adrift.';
    } else {
      this.endSubtitle.textContent = crystals > 0
        ? 'The void took you before the last crystal did.'
        : 'You stepped off the isles before you found a crystal.';
    }
    const timedOut = !won && reason === 'time';
    const timeText = timedOut ? 'time out' : clock(timeLeft);
    this.endStats.innerHTML = `
      <div><span>Crystals</span><strong>${crystals} / ${RULES.crystalsNeeded}</strong></div>
      <div><span>Score</span><strong>${score.toLocaleString('en-US')}</strong></div>
      <div><span>${timedOut ? 'Cause' : 'Time left'}</span><strong>${timeText}</strong></div>
    `;
  }

  hideEnd() {
    this.end.classList.add('hidden');
  }
}
