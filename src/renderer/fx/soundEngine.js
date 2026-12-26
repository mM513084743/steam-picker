/**
 * Isolated Per-Theme Real Audio SFX Engine (CC0 1.0)
 *
 * Plays real decoded CC0 1.0 samples from wyzowl/sfx-kit (24-bit 48 kHz WAV)
 * & romainsimon/uisfx (MP3), strictly isolated per theme channel.
 *
 * Enhancements:
 * - Zero-lag idle raw ArrayBuffer prefetch before AudioContext unlock
 * - Envelope-shaped steel vault resonance (ef-metal.wav) synced to blast door slide
 * - Perceptually balanced loudness across all 6 themes
 * - Immediate channel mute + timer/source cancellation on theme switch
 */

const THEMES = ['forest', 'prism', 'balatro', 'endfield', 'rhine', 'apple'];

const SAMPLE_MAP = {
  forest: {
    click:  [{ url: './fx-assets/sfx-cc0/forest/select.mp3', gain: 0.72 }],
    open:   [{ url: './fx-assets/sfx-cc0/forest/open.mp3', gain: 0.86 }],
    reveal: [{ url: './fx-assets/sfx-cc0/forest/reward.mp3', gain: 0.84 }],
    flip:   [{ url: './fx-assets/sfx-cc0/forest/swipe.mp3', gain: 0.82 }],
  },
  prism: {
    click:  [{ url: './fx-assets/sfx-cc0/prism/select.mp3', gain: 0.72 }],
    open:   [{ url: './fx-assets/sfx-cc0/prism/expand.mp3', gain: 0.86 }],
    reveal: [{ url: './fx-assets/sfx-cc0/prism/achievement.mp3', gain: 0.82 }],
    flip:   [{ url: './fx-assets/sfx-cc0/prism/swipe.mp3', gain: 0.82 }],
  },
  balatro: {
    click:  [{ url: './fx-assets/sfx-cc0/balatro/press.mp3', gain: 0.74 }],
    open:   [{ url: './fx-assets/sfx-cc0/balatro/start.mp3', gain: 0.84 }],
    reveal: [{ url: './fx-assets/sfx-cc0/balatro/level-up.mp3', gain: 0.82 }],
    flip:   [{ url: './fx-assets/sfx-cc0/balatro/snap.mp3', gain: 0.84 }],
  },
  endfield: {
    click:  [{ url: './fx-assets/sfx-cc0/wyzowl/ef-click.wav', rate: 1.0, gain: 0.88 }],
    open:   [
      { url: './fx-assets/sfx-cc0/wyzowl/ef-lock.wav', rate: 0.95, gain: 0.92 },
      { url: './fx-assets/sfx-cc0/wyzowl/ef-metal.wav', rate: 0.92, gain: 0.48, fadeAfterSec: 1.35, fadeDurSec: 0.9 },
    ],
    reveal: [
      { url: './fx-assets/sfx-cc0/wyzowl/ef-switch.wav', rate: 1.0, gain: 0.90 },
      { url: './fx-assets/sfx-cc0/wyzowl/ef-latch.wav', rate: 0.96, gain: 0.82 },
    ],
    flip:   [{ url: './fx-assets/sfx-cc0/wyzowl/ef-flip.wav', rate: 1.0, gain: 0.88 }],
  },
  rhine: {
    click:  [{ url: './fx-assets/sfx-cc0/wyzowl/rl-click.wav', rate: 1.05, gain: 0.84 }],
    open:   [
      { url: './fx-assets/sfx-cc0/wyzowl/rl-gslide.wav', rate: 1.0, gain: 0.82 },
      { url: './fx-assets/sfx-cc0/wyzowl/rl-pslide.wav', rate: 1.0, gain: 0.74 },
    ],
    reveal: [
      { url: './fx-assets/sfx-cc0/wyzowl/rl-unlock.wav', rate: 1.05, gain: 0.84 },
      { url: './fx-assets/sfx-cc0/wyzowl/rl-gtouch.wav', rate: 1.08, gain: 0.62 },
    ],
    flip:   [{ url: './fx-assets/sfx-cc0/wyzowl/rl-flip.wav', rate: 1.0, gain: 0.84 }],
  },
  apple: {
    click:  [{ url: './fx-assets/sfx-cc0/apple/select.mp3', gain: 0.70 }],
    open:   [{ url: './fx-assets/sfx-cc0/apple/expand.mp3', gain: 0.82 }],
    reveal: [{ url: './fx-assets/sfx-cc0/apple/complete.mp3', gain: 0.80 }],
    flip:   [{ url: './fx-assets/sfx-cc0/apple/swipe.mp3', gain: 0.78 }],
  },
};

class SoundEngine {
  constructor() {
    this.ctx = null;
    this.enabled = false;
    this.activeTheme = 'forest';
    this.master = null;
    /** @type {Record<string, { gain: GainNode, timers: number[], sources: Set<AudioScheduledSourceNode> }>} */
    this.channels = {};
    /** @type {Map<string, Promise<ArrayBuffer | null>>} */
    this.rawPromises = new Map();
    /** @type {Map<string, Promise<AudioBuffer | null>>} */
    this.bufferPromises = new Map();
    /** @type {Map<string, AudioBuffer>} */
    this.buffers = new Map();
  }

  setEnabled(flag) {
    this.enabled = Boolean(flag);
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(this.enabled ? 0.82 : 0, this.ctx.currentTime, 0.015);
    }
    if (!this.enabled) this.stopAllChannels();
  }

  /** Strictly isolate audio to the given UI theme. Kills all other themes' tails immediately. */
  setTheme(theme) {
    const next = THEMES.includes(theme) ? theme : 'forest';
    const prev = this.activeTheme;
    this.activeTheme = next;

    // Warm raw network bytes immediately even before first user gesture
    this.prefetchRawTheme(next);

    if (this.ctx) {
      const now = this.ctx.currentTime;
      for (const key of Object.keys(this.channels)) {
        const ch = this.channels[key];
        if (key === next) {
          ch.gain.gain.cancelScheduledValues(now);
          ch.gain.gain.setValueAtTime(1, now);
        } else {
          ch.gain.gain.cancelScheduledValues(now);
          ch.gain.gain.setValueAtTime(0, now);
          if (key === prev || ch.timers.length || ch.sources.size) {
            this.stopChannel(key);
          }
        }
      }
      this.preloadTheme(next);
    }
  }

  stopChannel(theme) {
    const ch = this.channels[theme];
    if (!ch) return;
    for (const id of ch.timers) window.clearTimeout(id);
    ch.timers.length = 0;
    for (const src of ch.sources) {
      try { src.stop(0); } catch {}
      try { src.disconnect(); } catch {}
    }
    ch.sources.clear();
  }

  stopAllChannels() {
    for (const key of Object.keys(this.channels)) this.stopChannel(key);
  }

  ensure() {
    if (!this.enabled) return null;
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      try { this.ctx = new AC(); } catch { return null; }
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.82;
      this.master.connect(this.ctx.destination);
      this.preloadTheme(this.activeTheme);
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  getChannel(theme) {
    const ctx = this.ensure();
    if (!ctx) return null;
    if (!this.channels[theme]) {
      const gain = ctx.createGain();
      gain.gain.value = theme === this.activeTheme ? 1 : 0;
      gain.connect(this.master);
      this.channels[theme] = { gain, timers: [], sources: new Set() };
    }
    return this.channels[theme];
  }

  track(theme, src) {
    const ch = this.channels[theme];
    if (!ch) return;
    ch.sources.add(src);
    src.onended = () => ch.sources.delete(src);
  }

  fetchRaw(url) {
    if (this.rawPromises.has(url)) return this.rawPromises.get(url);
    const p = fetch(url)
      .then((res) => (res.ok ? res.arrayBuffer() : null))
      .catch(() => null);
    this.rawPromises.set(url, p);
    p.then(bytes => { if (!bytes) this.rawPromises.delete(url); });
    return p;
  }

  prefetchRawTheme(theme) {
    const cues = SAMPLE_MAP[theme];
    if (!cues) return;
    for (const entries of Object.values(cues)) {
      for (const entry of entries) {
        const u = typeof entry === 'string' ? entry : entry.url;
        this.fetchRaw(u);
      }
    }
  }

  loadBuffer(url) {
    if (this.buffers.has(url)) return Promise.resolve(this.buffers.get(url));
    if (this.bufferPromises.has(url)) return this.bufferPromises.get(url);
    const ctx = this.ensure();
    if (!ctx) return Promise.resolve(null);
    const p = this.fetchRaw(url)
      .then((ab) => (ab ? ctx.decodeAudioData(ab.slice(0)) : null))
      .then((buf) => {
        if (buf) this.buffers.set(url, buf);
        return buf;
      })
      .catch(() => {
        this.rawPromises.delete(url);
        return null;
      })
      .finally(() => this.bufferPromises.delete(url));
    this.bufferPromises.set(url, p);
    return p;
  }

  preloadTheme(theme) {
    const cues = SAMPLE_MAP[theme];
    if (!cues) return;
    for (const entries of Object.values(cues)) {
      for (const entry of entries) {
        const u = typeof entry === 'string' ? entry : entry.url;
        this.loadBuffer(u);
      }
    }
  }

  playSample(theme, entry, delaySec = 0, gainVal = 0.85) {
    if (theme !== this.activeTheme || !this.enabled) return;
    const ch = this.getChannel(theme);
    const ctx = this.ctx;
    if (!ch || !ctx) return;
    const url = typeof entry === 'string' ? entry : entry.url;
    const rate = typeof entry === 'string' ? 1.0 : (entry.rate ?? 1.0);
    const gAmt = typeof entry === 'string' ? gainVal : (entry.gain ?? gainVal);
    const fadeAfter = typeof entry === 'string' ? 0 : (entry.fadeAfterSec ?? 0);
    const fadeDur = typeof entry === 'string' ? 0 : (entry.fadeDurSec ?? 0.6);

    const trigger = (buf) => {
      if (!buf || theme !== this.activeTheme || !this.enabled) return;
      const t0 = ctx.currentTime;
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.playbackRate.value = rate;
      const g = ctx.createGain();
      g.gain.setValueAtTime(gAmt, t0);
      if (fadeAfter > 0) {
        g.gain.setValueAtTime(gAmt, t0 + fadeAfter);
        g.gain.exponentialRampToValueAtTime(0.0008, t0 + fadeAfter + fadeDur);
      }
      src.connect(g).connect(ch.gain);
      this.track(theme, src);
      src.start(t0);
      if (fadeAfter > 0) {
        src.stop(t0 + fadeAfter + fadeDur + 0.04);
      }
    };

    const run = () => {
      const cached = this.buffers.get(url);
      if (cached) {
        trigger(cached);
      } else {
        this.loadBuffer(url).then((buf) => trigger(buf));
      }
    };

    if (delaySec <= 0) {
      run();
    } else {
      const id = window.setTimeout(() => {
        const idx = ch.timers.indexOf(id);
        if (idx >= 0) ch.timers.splice(idx, 1);
        run();
      }, Math.round(delaySec * 1000));
      ch.timers.push(id);
    }
  }

  /** Deep hydraulic vault-door sub-rumble layered strictly under Endfield's lock/metal opening */
  playEndfieldVaultRumble() {
    const key = 'endfield';
    if (key !== this.activeTheme || !this.enabled) return;
    const ch = this.getChannel(key);
    const ctx = this.ctx;
    if (!ch || !ctx) return;
    const t = ctx.currentTime;

    const bolt = ctx.createOscillator();
    const bg = ctx.createGain();
    bolt.type = 'triangle';
    bolt.frequency.setValueAtTime(112, t);
    bolt.frequency.exponentialRampToValueAtTime(32, t + 0.22);
    bg.gain.setValueAtTime(0.42, t);
    bg.gain.exponentialRampToValueAtTime(0.001, t + 0.26);
    bolt.connect(bg).connect(ch.gain);
    this.track(key, bolt);
    bolt.start(t);
    bolt.stop(t + 0.28);

    const len = Math.ceil(ctx.sampleRate * 2.0);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      last = last * 0.94 + (Math.random() * 2 - 1) * 0.06;
      d[i] = last * 3.5;
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(130, t + 0.38);
    lp.frequency.linearRampToValueAtTime(240, t + 1.15);
    lp.frequency.exponentialRampToValueAtTime(86, t + 2.34);
    const rg = ctx.createGain();
    rg.gain.setValueAtTime(0.001, t + 0.38);
    rg.gain.linearRampToValueAtTime(0.50, t + 0.72);
    rg.gain.setValueAtTime(0.42, t + 1.65);
    rg.gain.exponentialRampToValueAtTime(0.001, t + 2.36);
    src.connect(lp).connect(rg).connect(ch.gain);
    this.track(key, src);
    src.start(t + 0.38);
    src.stop(t + 2.4);
  }

  /** Unified isolated UI click per theme */
  playUiClick(theme = this.activeTheme) {
    const key = THEMES.includes(theme) ? theme : this.activeTheme;
    if (key !== this.activeTheme) this.setTheme(key);
    const entries = SAMPLE_MAP[key]?.click;
    if (entries?.[0]) this.playSample(key, entries[0], 0, 0.75);
  }

  /** Unified isolated card flip per theme */
  playCardFlip(theme = this.activeTheme) {
    const key = typeof theme === 'boolean'
      ? (theme ? 'balatro' : this.activeTheme)
      : (THEMES.includes(theme) ? theme : this.activeTheme);
    if (key !== this.activeTheme) return;
    const entries = SAMPLE_MAP[key]?.flip;
    if (entries?.[0]) this.playSample(key, entries[0], 0, 0.84);
  }

  /** Unified isolated reveal-stage playback per theme */
  playThemeStage(theme, phase) {
    const key = THEMES.includes(theme) ? theme : this.activeTheme;
    if (key !== this.activeTheme) return;

    const cue = phase === 'open' ? 'open' : 'reveal';
    const entries = SAMPLE_MAP[key]?.[cue] || [];

    if (key === 'endfield' && phase === 'open') {
      entries.forEach((entry, i) => {
        this.playSample(key, entry, i === 0 ? 0 : 0.24, 0.9);
      });
      this.playEndfieldVaultRumble();
      return;
    }

    entries.forEach((entry, i) => {
      this.playSample(key, entry, i * (key === 'rhine' ? 0.22 : 0.14), i === 0 ? 0.88 : 0.80);
    });
  }

  playPackTear(isPrism = false) { this.playThemeStage(isPrism ? 'prism' : 'forest', 'open'); }
  playPackReveal(isPrism = false) { this.playThemeStage(isPrism ? 'prism' : 'forest', 'reveal'); }
  playBalatroStage(stage) { this.playThemeStage('balatro', stage === 'tear' ? 'open' : 'reveal'); }
  playEndfieldStage(stage) { this.playThemeStage('endfield', stage === 'shutter' ? 'open' : 'reveal'); }
  playRhineStage(stage) { this.playThemeStage('rhine', stage === 'wave' ? 'open' : 'reveal'); }
  playAppleStage(stage) { this.playThemeStage('apple', stage === 'open' ? 'open' : 'reveal'); }
}

export const soundEngine = new SoundEngine();
