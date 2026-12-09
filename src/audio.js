/**
 * Ambient soundscape + scroll-triggered SFX controller.
 * Uses WAV for gapless ambient looping on desktop, MP3 fallback on narrow/mobile viewports.
 */
export class SoundController {
  constructor() {
    const isMobile = window.matchMedia('(max-width: 768px)').matches;
    this.ambient = new Audio(
      isMobile ? '/assets/audio/dark-ambient.mp3' : '/assets/audio/dark-ambient.wav'
    );
    this.ambient.loop = true;
    this.ambient.volume = 0;
    this.ambient.preload = 'metadata';

    this.ringSfx = new Audio('/assets/audio/cinematic-transition.mp3');
    this.ringSfx.volume = 0.28;
    this.ringSfx.preload = 'metadata';

    this.waterSfx = new Audio('/assets/audio/water-ripple.mp3');
    this.waterSfx.volume = 0.26;
    this.waterSfx.preload = 'metadata';

    this.enabled = false;
    this.targetVolume = 0.24;
    this._ringPlayed = false;
    this._waterPlayed = false;
    this._fadeRaf = 0;

    document.addEventListener('visibilitychange', () => {
      if (!this.enabled) return;
      if (document.hidden) {
        this.ambient.pause();
      } else {
        this.ambient.play().catch(() => {});
      }
    });
  }

  async toggle() {
    this.enabled = !this.enabled;
    if (this.enabled) {
      try {
        await this.ambient.play();
        this._fadeTo(this.targetVolume, 600);
      } catch {
        this.enabled = false;
      }
    } else {
      this._fadeTo(0, 350, () => {
        if (!this.enabled) this.ambient.pause();
      });
    }
    return this.enabled;
  }

  onScrollProgress(progress) {
    if (!this.enabled) return;

    // Trigger ring pass transition SFX around 28%-36% descent
    if (progress > 0.28 && progress < 0.38 && !this._ringPlayed) {
      this._ringPlayed = true;
      this.ringSfx.currentTime = 0;
      this.ringSfx.play().catch(() => {});
    } else if (progress < 0.18 || progress > 0.5) {
      this._ringPlayed = false;
    }

    // Trigger cavern water ripple SFX around 76%-88% descent
    if (progress > 0.76 && progress < 0.9 && !this._waterPlayed) {
      this._waterPlayed = true;
      this.waterSfx.currentTime = 0;
      this.waterSfx.play().catch(() => {});
    } else if (progress < 0.65) {
      this._waterPlayed = false;
    }
  }

  _fadeTo(target, durationMs, onDone) {
    cancelAnimationFrame(this._fadeRaf);
    const startVol = this.ambient.volume;
    const startTime = performance.now();

    const step = (now) => {
      const t = Math.min(1, (now - startTime) / durationMs);
      this.ambient.volume = startVol + (target - startVol) * t;
      if (t < 1) {
        this._fadeRaf = requestAnimationFrame(step);
      } else if (onDone) {
        onDone();
      }
    };
    this._fadeRaf = requestAnimationFrame(step);
  }
}
