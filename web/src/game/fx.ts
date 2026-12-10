import * as THREE from "three";

/** Hit sparks, dust, shockwaves, floating damage numbers and the WebAudio sound + score (no audio files to load). */
export class Fx {
  private ctx?: AudioContext;
  private master?: GainNode;
  muted = false;

  constructor(private scene: THREE.Scene, private camera: THREE.Camera, private layer: HTMLElement) {}

  // ================================================================ audio
  // Everything is synthesised (no files to download): a mix bus with a compressor and a generated hall reverb,
  // cached noise, layered one-shots with a little random variation, and a procedural score.
  private bus?: GainNode;
  private verb?: GainNode;
  private noiseBuf?: AudioBuffer;
  private musicBus?: GainNode;

  private audio() {
    if (!this.ctx) {
      const ctx = (this.ctx = new AudioContext());
      this.master = ctx.createGain();
      this.master.gain.value = 0.7 * this.volume;
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -16;
      comp.knee.value = 8;
      comp.ratio.value = 4;
      comp.attack.value = 0.003;
      comp.release.value = 0.2;
      comp.connect(this.master).connect(ctx.destination);
      this.bus = ctx.createGain();
      this.bus.connect(comp);
      // hall: decaying stereo noise impulse, darkened
      const len = Math.floor(ctx.sampleRate * 2.2);
      const ir = ctx.createBuffer(2, len, ctx.sampleRate);
      for (let c = 0; c < 2; c++) {
        const d = ir.getChannelData(c);
        let lp = 0;
        for (let i = 0; i < len; i++) {
          lp += ((Math.random() * 2 - 1) - lp) * 0.22;
          d[i] = lp * Math.pow(1 - i / len, 3.2);
        }
      }
      const conv = ctx.createConvolver();
      conv.buffer = ir;
      this.verb = ctx.createGain();
      this.verb.gain.value = 0.9;
      this.verb.connect(conv).connect(comp);
      this.musicBus = ctx.createGain();
      this.musicBus.gain.value = 0.0001;
      this.musicBus.connect(comp);
      const nb = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
      const nd = nb.getChannelData(0);
      for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
      this.noiseBuf = nb;
    }
    if (this.ctx.state === "suspended") this.ctx.resume();
    return this.ctx;
  }

  unlock() {
    this.audio();
    this.resumeSong();
  }

  /** start the score that was asked for before sound was allowed (or while muted) */
  private resumeSong() {
    if (this.song && !this.timer && !this.muted) {
      const k = this.song;
      this.song = "";
      this.music(k);
    }
  }

  /** true once the browser lets us make sound (after a gesture, or with autoplay allowed) */
  get audible() {
    return this.ctx?.state === "running";
  }

  setVolume(v: number) {
    this.muted = v <= 0;
    if (this.master) this.master.gain.value = 0.7 * v;
    this.volume = v;
    if (this.muted) this.stopMusic();
    else if (this.ctx) this.resumeSong();
  }
  volume = 1;

  private vary(x: number, amt = 0.08) {
    return x * (1 + (Math.random() * 2 - 1) * amt);
  }

  /** filtered noise burst. type: bandpass / lowpass / highpass; sweep multiplies the cutoff over the sound */
  private noise(dur: number, freq: number, q: number, gain: number, type: BiquadFilterType = "bandpass", sweep = 1, wet = 0.15, attack = 0.002) {
    if (this.muted) return;
    const ctx = this.audio();
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf!;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.setValueAtTime(freq, t);
    if (sweep !== 1) f.frequency.exponentialRampToValueAtTime(Math.max(30, freq * sweep), t + dur);
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g);
    g.connect(this.bus!);
    if (wet > 0) {
      const w = ctx.createGain();
      w.gain.value = wet;
      g.connect(w).connect(this.verb!);
    }
    src.start(t, Math.random() * 1.5);
    src.stop(t + dur + 0.05);
  }

  private tone(freq: number, dur: number, gain: number, type: OscillatorType = "sine", slide = 0.5, wet = 0.12, delay = 0) {
    if (this.muted) return;
    const ctx = this.audio();
    const t = ctx.currentTime + delay;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, freq * slide), t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g);
    g.connect(this.bus!);
    if (wet > 0) {
      const w = ctx.createGain();
      w.gain.value = wet;
      g.connect(w).connect(this.verb!);
    }
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  // ---- combat
  sHit(heavy: boolean) {
    const v = this.vary(1);
    // transient crack, body thump with a pitch drop, flesh slap; heavy adds a sub boom and more room
    this.noise(0.03, 5200 * v, 0.8, heavy ? 0.9 : 0.6, "highpass", 1, 0.1, 0.001);
    this.noise(heavy ? 0.16 : 0.1, 1700 * v, 1.1, heavy ? 1 : 0.75, "bandpass", 0.5, heavy ? 0.3 : 0.15);
    this.noise(0.09, 700 * v, 0.7, heavy ? 0.9 : 0.6, "lowpass", 0.6, 0.05);
    this.tone(150 * v, heavy ? 0.22 : 0.13, heavy ? 1 : 0.7, "sine", 0.32, 0.08);
    if (heavy) {
      this.tone(58, 0.5, 0.9, "sine", 0.6, 0.3);
      this.noise(0.5, 240, 0.6, 0.45, "lowpass", 0.5, 0.5);
    }
  }
  sBlock() {
    const v = this.vary(1);
    // forearm on guard: a dull leather thud plus a short inharmonic ring
    this.noise(0.07, 2600 * v, 1.4, 0.5, "bandpass", 0.7, 0.12);
    this.noise(0.08, 420, 0.8, 0.6, "lowpass", 0.6, 0.05);
    this.tone(730 * v, 0.14, 0.12, "triangle", 0.97, 0.25);
    this.tone(1130 * v, 0.1, 0.07, "sine", 0.97, 0.25);
    this.tone(110, 0.1, 0.5, "sine", 0.5, 0);
  }
  sWhoosh() {
    const v = this.vary(1, 0.15);
    this.noise(0.17, 450 * v, 1.6, 0.42, "bandpass", 3.2, 0.06, 0.05);
  }
  /** off the floor: a cloth snap, and for a somersault a second swirling pass */
  sJump(flip = false) {
    this.noise(0.12, 380, 1, 0.35, "bandpass", 2.6, 0.04, 0.02);
    this.tone(90, 0.1, 0.35, "sine", 0.6, 0);
    if (flip) {
      this.noise(0.42, 300, 2.2, 0.32, "bandpass", 4.5, 0.1, 0.12);
      this.noise(0.3, 900, 2, 0.18, "bandpass", 0.4, 0.1, 0.14);
    }
  }
  sLand(hard = false) {
    this.tone(hard ? 70 : 95, hard ? 0.25 : 0.14, hard ? 0.95 : 0.6, "sine", 0.5, 0.1);
    this.noise(hard ? 0.35 : 0.2, 500, 0.6, hard ? 0.6 : 0.35, "lowpass", 0.4, 0.15);
    this.noise(0.06, 3000, 0.8, 0.18, "highpass", 1, 0);
  }
  sClash() {
    this.tone(55, 1.6, 0.9, "sawtooth", 0.6, 0.4);
    this.tone(110, 1.2, 0.5, "triangle", 0.98, 0.4);
    this.noise(0.6, 300, 0.5, 0.6, "lowpass", 0.5, 0.5);
  }
  sSeal() {
    // the padlock: two clicks and a ringing shackle
    this.noise(0.03, 4000, 3, 0.6, "bandpass", 1, 0.2);
    this.noise(0.03, 3000, 3, 0.6, "bandpass", 1, 0.2);
    this.tone(1320, 0.5, 0.16, "triangle", 0.995, 0.5, 0.07);
    this.tone(1975, 0.35, 0.08, "sine", 0.995, 0.5, 0.07);
    this.tone(90, 0.2, 0.5, "sine", 0.5, 0, 0.07);
  }
  sKO() {
    this.tone(40, 2.6, 1, "sine", 0.45, 0.4);
    this.tone(80, 1.4, 0.5, "sawtooth", 0.4, 0.5);
    this.noise(1.6, 220, 0.5, 0.9, "lowpass", 0.4, 0.8);
    this.noise(0.05, 5000, 0.8, 0.7, "highpass", 1, 0.3);
    // a low bell tolls under it
    this.tone(196, 3, 0.22, "sine", 0.995, 0.9, 0.25);
    this.tone(294, 2.4, 0.1, "sine", 0.995, 0.9, 0.25);
  }
  sTick() {
    this.tone(1200, 0.04, 0.12, "square", 1, 0);
  }
  // ---- powers
  sFire() {
    this.noise(0.5, 500, 0.5, 0.8, "lowpass", 2.2, 0.3, 0.03);
    this.noise(0.35, 2500, 0.8, 0.25, "bandpass", 0.5, 0.2);
    this.tone(180, 0.35, 0.4, "sawtooth", 0.5, 0.2);
  }
  sZap() {
    this.tone(900, 0.18, 0.25, "square", 2.2, 0.3);
    this.noise(0.14, 4000, 1.5, 0.35, "bandpass", 1.6, 0.3);
    this.tone(2400, 0.08, 0.08, "sawtooth", 0.4, 0.2);
  }
  sThunder() {
    this.noise(0.07, 4500, 0.7, 1, "highpass", 1, 0.4, 0.001);
    this.noise(1.4, 200, 0.4, 1.1, "lowpass", 0.5, 0.9);
    this.tone(48, 1.1, 0.8, "sine", 0.6, 0.5);
  }
  sTeleport() {
    this.tone(300, 0.28, 0.3, "sine", 4, 0.4);
    this.noise(0.22, 2500, 3, 0.22, "bandpass", 0.3, 0.4);
  }
  sThrow() {
    this.noise(0.32, 450, 0.8, 0.5, "bandpass", 2.4, 0.15, 0.04);
  }
  sQuake() {
    this.tone(42, 1, 1, "sine", 0.7, 0.4);
    this.noise(0.8, 140, 0.4, 1, "lowpass", 0.6, 0.5);
    this.noise(0.4, 1200, 0.5, 0.25, "bandpass", 0.4, 0.3);
  }
  sWind() {
    this.noise(1.3, 600, 1.5, 0.5, "bandpass", 2.5, 0.3, 0.3);
  }
  sHeart() {
    this.tone(62, 0.16, 0.95, "sine", 0.6, 0.15);
    this.tone(55, 0.18, 0.75, "sine", 0.6, 0.15, 0.16);
  }
  sCommit() {
    this.tone(70, 2.2, 0.7, "sawtooth", 0.5, 0.5);
    this.tone(140, 1.8, 0.35, "triangle", 1.02, 0.5);
    this.noise(1.4, 260, 0.4, 0.5, "lowpass", 0.5, 0.6);
    this.duck(0.25, 2.4);
  }
  // ---- front end
  uiMove() {
    this.tone(1500, 0.035, 0.07, "square", 0.8, 0);
    this.noise(0.03, 5000, 2, 0.08, "bandpass", 1, 0);
  }
  uiOk() {
    this.tone(160, 0.22, 0.55, "triangle", 0.5, 0.15);
    this.noise(0.18, 1400, 0.7, 0.45, "bandpass", 0.6, 0.15);
    this.tone(880, 0.09, 0.12, "square", 1.4, 0.1);
  }
  uiBack() {
    this.tone(300, 0.12, 0.18, "triangle", 0.6, 0.05);
    this.noise(0.08, 800, 1, 0.15, "bandpass", 1, 0);
  }
  /** metal on metal: the padlock shackle snapping shut */
  uiClank() {
    this.noise(0.5, 2600, 6, 0.9, "bandpass", 1, 0.4);
    this.noise(0.08, 6000, 1, 0.6, "bandpass", 1, 0.2);
    this.tone(1180, 0.6, 0.18, "triangle", 0.995, 0.5);
    this.tone(1730, 0.45, 0.1, "sine", 0.99, 0.5);
    this.tone(70, 0.5, 0.8, "sine", 0.5, 0.1);
  }
  /** deep cinematic hit + sub drop (logo slam, VS slam) */
  uiSlam() {
    this.tone(48, 1.6, 1.1, "sine", 0.45, 0.4);
    this.tone(96, 0.9, 0.5, "sawtooth", 0.5, 0.4);
    this.noise(0.9, 180, 0.5, 1, "lowpass", 0.5, 0.7);
    this.noise(0.25, 2200, 0.6, 0.5, "bandpass", 0.5, 0.4);
  }
  uiWhoosh(up = true) {
    this.noise(0.5, up ? 300 : 2400, 1.2, 0.5, "bandpass", up ? 8 : 0.125, 0.2, 0.2);
  }
  /** a low drone that swells under the intro / title */
  uiRiser(sec = 2) {
    if (this.muted) return;
    const ctx = this.audio();
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    o.type = "sawtooth";
    o.frequency.setValueAtTime(40, t);
    o.frequency.exponentialRampToValueAtTime(110, t + sec);
    const f = ctx.createBiquadFilter();
    f.type = "lowpass";
    f.frequency.setValueAtTime(200, t);
    f.frequency.exponentialRampToValueAtTime(2200, t + sec);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.35, t + sec * 0.9);
    g.gain.exponentialRampToValueAtTime(0.0001, t + sec + 0.05);
    o.connect(f).connect(g).connect(this.bus!);
    o.start();
    o.stop(t + sec + 0.1);
  }

  sReveal() {
    this.tone(220, 0.5, 0.4, "square", 3, 0.4);
    this.noise(0.5, 1800, 0.6, 0.5, "bandpass", 1.5, 0.4);
  }

  // ================================================================ score
  // A procedural, tempo-locked loop: war drums, a dark drone, a minor ostinato. "menu" is sparse and slow,
  // "fight" drives; the Secret Commit ducks it under the heartbeat.
  private song: "" | "menu" | "fight" = "";
  private step = 0;
  private nextT = 0;
  private timer?: number;
  private drone?: { oscs: OscillatorNode[]; gain: GainNode; filter: BiquadFilterNode };

  music(kind: "" | "menu" | "fight") {
    if (kind === this.song) return;
    this.song = kind;
    if (!this.ctx || this.muted) {
      if (!kind) this.stopMusic();
      return;
    }
    const ctx = this.audio();
    const t = ctx.currentTime;
    this.musicBus!.gain.cancelScheduledValues(t);
    this.musicBus!.gain.setTargetAtTime(kind ? (kind === "fight" ? 0.5 : 0.36) : 0.0001, t, 0.6);
    if (!kind) {
      setTimeout(() => !this.song && this.stopMusic(), 2500);
      return;
    }
    if (!this.drone) {
      const gain = ctx.createGain();
      gain.gain.value = 0.0001;
      const filter = ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.value = 260;
      filter.Q.value = 3;
      const oscs = [36.71, 36.71 * 1.006, 55.0].map((f, i) => {
        const o = ctx.createOscillator();
        o.type = i === 2 ? "triangle" : "sawtooth";
        o.frequency.value = f; // D1 + a fifth
        o.connect(filter);
        o.start();
        return o;
      });
      filter.connect(gain).connect(this.musicBus!);
      const lfo = ctx.createOscillator();
      lfo.frequency.value = 0.07;
      const lg = ctx.createGain();
      lg.gain.value = 120;
      lfo.connect(lg).connect(filter.frequency);
      lfo.start();
      oscs.push(lfo);
      this.drone = { oscs, gain, filter };
    }
    this.drone.gain.gain.setTargetAtTime(kind === "fight" ? 0.22 : 0.3, t, 1);
    if (!this.timer) {
      this.nextT = ctx.currentTime + 0.1;
      this.timer = window.setInterval(() => this.schedule(), 50);
    }
  }

  /** lower the score for a moment (Secret Commit, KO) */
  duck(to = 0.2, sec = 2) {
    if (!this.ctx || !this.musicBus || !this.song) return;
    const t = this.ctx.currentTime;
    const full = this.song === "fight" ? 0.5 : 0.36;
    this.musicBus.gain.cancelScheduledValues(t);
    this.musicBus.gain.setTargetAtTime(full * to, t, 0.08);
    this.musicBus.gain.setTargetAtTime(full, t + sec, 0.8);
  }

  private stopMusic() {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    if (this.drone) {
      for (const o of this.drone.oscs) o.stop();
      this.drone.gain.disconnect();
      this.drone = undefined;
    }
  }

  private schedule() {
    const ctx = this.ctx;
    if (!ctx || !this.song || this.muted) return;
    const fight = this.song === "fight";
    const spb = 60 / (fight ? 96 : 64) / 4; // sixteenths
    while (this.nextT < ctx.currentTime + 0.25) {
      this.beat(this.step, this.nextT, fight);
      this.nextT += spb;
      this.step = (this.step + 1) % 64;
    }
  }

  private beat(s: number, t: number, fight: boolean) {
    const ctx = this.ctx!;
    const out = this.musicBus!;
    const drum = (f: number, dur: number, gain: number) => {
      const o = ctx.createOscillator();
      o.frequency.setValueAtTime(f, t);
      o.frequency.exponentialRampToValueAtTime(f * 0.45, t + dur);
      const g = ctx.createGain();
      g.gain.setValueAtTime(gain, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g).connect(out);
      const w = ctx.createGain();
      w.gain.value = 0.35;
      g.connect(w).connect(this.verb!);
      o.start(t);
      o.stop(t + dur + 0.02);
      // skin
      const n = ctx.createBufferSource();
      n.buffer = this.noiseBuf!;
      const nf = ctx.createBiquadFilter();
      nf.type = "lowpass";
      nf.frequency.value = 900;
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(gain * 0.35, t);
      ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.08);
      n.connect(nf).connect(ng).connect(out);
      n.start(t, Math.random());
      n.stop(t + 0.1);
    };
    const metal = (gain: number) => {
      const n = ctx.createBufferSource();
      n.buffer = this.noiseBuf!;
      const f = ctx.createBiquadFilter();
      f.type = "bandpass";
      f.frequency.value = 6500;
      f.Q.value = 2;
      const g = ctx.createGain();
      g.gain.setValueAtTime(gain, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
      n.connect(f).connect(g).connect(out);
      n.start(t, Math.random());
      n.stop(t + 0.07);
    };
    const pluck = (f: number, gain: number) => {
      const o = ctx.createOscillator();
      o.type = "sawtooth";
      o.frequency.value = f;
      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.setValueAtTime(f * 8, t);
      lp.frequency.exponentialRampToValueAtTime(f * 1.2, t + 0.25);
      const g = ctx.createGain();
      g.gain.setValueAtTime(gain, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.32);
      o.connect(lp).connect(g).connect(out);
      const w = ctx.createGain();
      w.gain.value = 0.3;
      g.connect(w).connect(this.verb!);
      o.start(t);
      o.stop(t + 0.35);
    };
    const bar = s % 16;
    if (fight) {
      // war-drum pattern
      if (bar === 0 || bar === 7 || bar === 10) drum(78, 0.45, 0.9);
      if (bar === 4 || bar === 12) drum(120, 0.25, 0.55);
      if (bar === 14 && s >= 48) drum(120, 0.2, 0.45);
      if (bar % 2 === 1) metal(bar % 4 === 3 ? 0.14 : 0.06);
      // D minor ostinato (D F G A C), changing every 16 bars
      const riff = [146.83, 0, 174.61, 146.83, 0, 196, 0, 174.61, 146.83, 0, 220, 0, 196, 0, 174.61, 130.81];
      const f = riff[bar] * (s >= 32 && s < 48 ? 0.8909 : 1); // the third quarter drops to Bb
      if (f) pluck(f, 0.12);
    } else {
      if (bar === 0) drum(62, 1.2, 0.7);
      if (bar === 8 && s % 32 === 8) drum(92, 0.6, 0.35);
      if (bar === 12 && s % 64 === 60) metal(0.08);
      if (bar === 0 && s % 32 === 0) pluck(s < 32 ? 146.83 : 116.54, 0.06);
    }
  }

  /**
   * Sparks: one pooled, GPU-animated particle system (ring buffer). A hit only writes a few attributes —
   * no new geometry, material or shader per impact.
   */
  private tmpColor = new THREE.Color();
  private tmpDir = new THREE.Vector3();
  private pool?: { pts: THREE.Points; geo: THREE.BufferGeometry; mat: THREE.ShaderMaterial; next: number; n: number };
  private time = 0;

  private sparkPool() {
    if (this.pool) return this.pool;
    const n = 768;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    geo.setAttribute("aVel", new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    geo.setAttribute("aColor", new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    geo.setAttribute("aBirth", new THREE.BufferAttribute(new Float32Array(n).fill(-99), 1));
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { uTime: { value: 0 }, uScale: { value: 600 } },
      vertexShader: /* glsl */ `
        uniform float uTime, uScale;
        attribute vec3 aVel, aColor; attribute float aBirth;
        varying vec3 vColor; varying float vLife;
        void main() {
          float t = uTime - aBirth;
          vLife = 1. - clamp(t / .45, 0., 1.);
          vec3 p = position + aVel * t + vec3(0., -4.5, 0.) * t * t;
          vColor = aColor;
          vec4 mv = modelViewMatrix * vec4(p, 1.);
          gl_PointSize = vLife > 0. ? min(.07 * uScale / -mv.z * (.5 + vLife), 14.) : 0.;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        varying vec3 vColor; varying float vLife;
        void main() {
          if (vLife <= 0.) discard;
          float d = length(gl_PointCoord - .5);
          float a = smoothstep(.5, .1, d);
          gl_FragColor = vec4(vColor * (1. + vLife * 1.2) * a * vLife, 1.);
        }`,
    });
    const pts = new THREE.Points(geo, mat);
    pts.frustumCulled = false;
    this.scene.add(pts);
    this.pool = { pts, geo, mat, next: 0, n };
    return this.pool;
  }

  /** create the pool up front so its shader compiles with the rest of the scene */
  prewarm() {
    this.sparkPool();
    this.dustP();
    // compile the shockwave shader now (one frame, out of sight) rather than on the first heavy hit
    for (let i = 0; i < 8; i++) this.ring(new THREE.Vector3(0, -50, 0), "#000000", 0.01, false, 0.05);
  }

  spark(pos: THREE.Vector3, color: string, n = 26, speed = 1) {
    const P = this.sparkPool();
    const c = this.tmpColor.set(color);
    const pa = P.geo.attributes.position as THREE.BufferAttribute;
    const va = P.geo.attributes.aVel as THREE.BufferAttribute;
    const ca = P.geo.attributes.aColor as THREE.BufferAttribute;
    const ba = P.geo.attributes.aBirth as THREE.BufferAttribute;
    const dir = this.tmpDir;
    for (let i = 0; i < n; i++) {
      const k = P.next;
      P.next = (P.next + 1) % P.n;
      dir.set(Math.random() - 0.5, Math.random() - 0.2, Math.random() - 0.5).normalize().multiplyScalar((2 + Math.random() * 4) * speed);
      // a little spawn jitter so a burst never stacks into one blinding point
      pa.setXYZ(k, pos.x + dir.x * 0.012, pos.y + dir.y * 0.012, pos.z + dir.z * 0.012);
      va.setXYZ(k, dir.x, dir.y, dir.z);
      const w = Math.random() < 0.3 ? 1 : 0; // some white-hot
      ca.setXYZ(k, c.r + (1 - c.r) * w, c.g + (1 - c.g) * w, c.b + (1 - c.b) * w);
      ba.setX(k, this.time);
    }
    for (const a of [pa, va, ca, ba]) a.needsUpdate = true;
  }

  /**
   * Dust: a second pooled particle system with normal blending (soft, smoky, not glowing). Landings,
   * sweeps and knockdowns kick it up from the floor.
   */
  private dustPool?: { geo: THREE.BufferGeometry; mat: THREE.ShaderMaterial; next: number; n: number };
  private dustP() {
    if (this.dustPool) return this.dustPool;
    const n = 256;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    geo.setAttribute("aVel", new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    geo.setAttribute("aBirth", new THREE.BufferAttribute(new Float32Array(n).fill(-99), 1));
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { uTime: { value: 0 }, uScale: { value: 600 }, uColor: { value: new THREE.Color("#8a7466") } },
      vertexShader: /* glsl */ `
        uniform float uTime, uScale;
        attribute vec3 aVel; attribute float aBirth;
        varying float vLife;
        void main() {
          float t = uTime - aBirth;
          float k = clamp(t / .9, 0., 1.);
          vLife = 1. - k;
          // fast out, then it hangs and drifts up
          vec3 p = position + aVel * (1. - exp(-t * 4.)) * .35 + vec3(0., .25 * t, 0.);
          vec4 mv = modelViewMatrix * vec4(p, 1.);
          gl_PointSize = vLife > 0. ? min((.18 + k * .5) * uScale / -mv.z, 90.) : 0.;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor; varying float vLife;
        void main() {
          if (vLife <= 0.) discard;
          float d = length(gl_PointCoord - .5);
          float a = smoothstep(.5, 0., d) * vLife * vLife * .55;
          gl_FragColor = vec4(uColor, a);
        }`,
    });
    const pts = new THREE.Points(geo, mat);
    pts.frustumCulled = false;
    pts.renderOrder = 3;
    this.scene.add(pts);
    this.dustPool = { geo, mat, next: 0, n };
    return this.dustPool;
  }

  dust(pos: THREE.Vector3, n = 14, spread = 1) {
    const P = this.dustP();
    const pa = P.geo.attributes.position as THREE.BufferAttribute;
    const va = P.geo.attributes.aVel as THREE.BufferAttribute;
    const ba = P.geo.attributes.aBirth as THREE.BufferAttribute;
    for (let i = 0; i < n; i++) {
      const k = P.next;
      P.next = (P.next + 1) % P.n;
      const a = Math.random() * Math.PI * 2;
      const r = (2 + Math.random() * 3) * spread;
      pa.setXYZ(k, pos.x + (Math.random() - 0.5) * 0.3, pos.y + 0.05, pos.z + (Math.random() - 0.5) * 0.3);
      va.setXYZ(k, Math.cos(a) * r, Math.random() * 1.2, Math.sin(a) * r * 0.6);
      ba.setX(k, this.time - Math.random() * 0.05);
    }
    for (const a of [pa, va, ba]) a.needsUpdate = true;
  }

  /** shockwave: an expanding, thinning ring of light (pooled). flat = lies on the floor */
  private rings: { m: THREE.Mesh; t: number; life: number; size: number; flat: boolean }[] = [];
  private ringMat(color: string) {
    return new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      toneMapped: false,
      uniforms: { uK: { value: 0 }, uColor: { value: new THREE.Color(color) } },
      vertexShader: /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`,
      fragmentShader: /* glsl */ `
        uniform float uK; uniform vec3 uColor; varying vec2 vUv;
        void main() {
          float d = length(vUv - .5) * 2.;
          float r = uK;
          float w = .05 + .2 * (1. - uK);
          float a = smoothstep(w, 0., abs(d - r)) * (1. - uK);
          a += (1. - smoothstep(0., r + .001, d)) * .25 * (1. - uK) * (1. - uK);
          a *= 1. - smoothstep(.9, 1., d); // never reach the quad's edge
          gl_FragColor = vec4(uColor * (1.5 + 2. * (1. - uK)) * a, 1.);
        }`,
    });
  }
  ring(pos: THREE.Vector3, color: string, size = 1.4, flat = false, life = 0.32) {
    let r = this.rings.find((x) => x.t >= x.life);
    if (!r) {
      if (this.rings.length >= 8) r = this.rings.reduce((a, b) => (a.t / a.life > b.t / b.life ? a : b));
      else {
        const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.ringMat(color));
        m.frustumCulled = false;
        m.renderOrder = 4;
        this.scene.add(m);
        r = { m, t: 0, life, size, flat };
        this.rings.push(r);
      }
    }
    r.t = 0;
    r.life = life;
    r.size = size;
    r.flat = flat;
    r.m.position.copy(pos);
    (r.m.material as THREE.ShaderMaterial).uniforms.uColor.value.set(color);
    r.m.visible = true;
  }

  floatText(world: THREE.Vector3, text: string, cls = "") {
    const el = document.createElement("div");
    el.className = "float " + cls;
    el.textContent = text;
    const v = world.clone().project(this.camera);
    el.style.left = `${(v.x * 0.5 + 0.5) * 100}%`;
    el.style.top = `${(-v.y * 0.5 + 0.5) * 100}%`;
    this.layer.appendChild(el);
    setTimeout(() => el.remove(), 900);
  }

  update(dt: number) {
    this.time += dt;
    if (this.dustPool) this.dustPool.mat.uniforms.uTime.value = this.time;
    for (const r of this.rings) {
      if (r.t >= r.life) {
        r.m.visible = false;
        continue;
      }
      r.t += dt;
      const k = Math.min(1, r.t / r.life);
      const e = 1 - Math.pow(1 - k, 3);
      (r.m.material as THREE.ShaderMaterial).uniforms.uK.value = e;
      r.m.scale.setScalar(r.size * (0.2 + e));
      if (r.flat) r.m.rotation.set(-Math.PI / 2, 0, 0);
      else r.m.quaternion.copy(this.camera.quaternion);
    }
    if (this.pool) {
      this.pool.mat.uniforms.uTime.value = this.time;
      const h = (this.camera as THREE.PerspectiveCamera).fov ?? 32;
      this.pool.mat.uniforms.uScale.value = window.innerHeight * Math.min(2, window.devicePixelRatio) / (2 * Math.tan(THREE.MathUtils.degToRad(h / 2)));
    }
    if (this.dustPool) {
      const h = (this.camera as THREE.PerspectiveCamera).fov ?? 32;
      this.dustPool.mat.uniforms.uScale.value = window.innerHeight * Math.min(2, window.devicePixelRatio) / (2 * Math.tan(THREE.MathUtils.degToRad(h / 2)));
    }
  }
}
