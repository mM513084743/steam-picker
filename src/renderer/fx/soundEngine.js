// CC0 theme samples, see public/fx-assets/theme-sfx/sources.txt.
const THEMES = ['forest', 'prism', 'balatro', 'endfield', 'rhine', 'apple'];

const SAMPLE_MAP = Object.fromEntries(THEMES.map(theme => [
  theme, Object.fromEntries(Object.entries({ click: 0.52, flip: 0.46, open: 0.76, reveal: 0.66 })
    .map(([cue, gain]) => [cue, [{ cue, gain, url: `./fx-assets/theme-sfx/${theme}-${cue}.wav` }]])),
]));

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
      const ctx = this.ctx;
      const cut = ctx.createBiquadFilter();
      cut.type = 'highpass';
      cut.frequency.value = 145;
      cut.Q.value = 0.7;
      const presence = ctx.createBiquadFilter();
      presence.type = 'peaking';
      presence.frequency.value = 3200;
      presence.Q.value = 0.8;
      presence.gain.value = 1.6;
      this.master.connect(cut).connect(presence).connect(ctx.destination);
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
      if (entry.cue === 'click') {
        if (t0 - (ch.lastClick ?? -1) < 0.045) return;
        ch.lastClick = t0;
      }
      if (entry.cue === 'flip') {
        const flips = [...ch.sources].filter(node => node.isFlip);
        if (flips.length >= 3) {
          flips[0].stop();
          ch.sources.delete(flips[0]);
        }
        src.isFlip = true;
      }
      src.playbackRate.value = rate * (entry.cue === 'open' && theme === 'prism' ? 1.06 : 1);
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

    if (entries[0]) this.playSample(key, entries[0]);
  }

  playPackTear(isPrism = false) { this.playThemeStage(isPrism ? 'prism' : 'forest', 'open'); }
  playPackReveal(isPrism = false) { this.playThemeStage(isPrism ? 'prism' : 'forest', 'reveal'); }
  playBalatroStage(stage) { this.playThemeStage('balatro', stage === 'tear' ? 'open' : 'reveal'); }
  playEndfieldStage(stage) { this.playThemeStage('endfield', stage === 'shutter' ? 'open' : 'reveal'); }
  playRhineStage(stage) { this.playThemeStage('rhine', stage === 'wave' ? 'open' : 'reveal'); }
  playAppleStage(stage) { this.playThemeStage('apple', stage === 'open' ? 'open' : 'reveal'); }
}

export const soundEngine = new SoundEngine();
