import * as THREE from "three";

/** Hit sparks, floating damage numbers and a tiny WebAudio synth (no audio files to load). */
export class Fx {
  private ctx?: AudioContext;
  private master?: GainNode;
  muted = false;

  constructor(private scene: THREE.Scene, private camera: THREE.Camera, private layer: HTMLElement) {}

  private audio() {
    if (!this.ctx) {
      this.ctx = new AudioContext();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.55 * this.volume;
      this.master.connect(this.ctx.destination);
    }
    if (this.ctx.state === "suspended") this.ctx.resume();
    return this.ctx;
  }

  unlock() {
    this.audio();
  }

  /** true once the browser lets us make sound (after a gesture, or with autoplay allowed) */
  get audible() {
    return this.ctx?.state === "running";
  }

  setVolume(v: number) {
    this.muted = v <= 0;
    if (this.master) this.master.gain.value = 0.55 * v;
    this.volume = v;
  }
  volume = 1;

  private noise(dur: number, freq: number, q: number, gain: number) {
    if (this.muted) return;
    const ctx = this.audio();
    const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * dur), ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / d.length, 2.5);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const f = ctx.createBiquadFilter();
    f.type = "bandpass";
    f.frequency.value = freq;
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.value = gain;
    src.connect(f).connect(g).connect(this.master!);
    src.start();
  }

  private tone(freq: number, dur: number, gain: number, type: OscillatorType = "sine", slide = 0.5) {
    if (this.muted) return;
    const ctx = this.audio();
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, ctx.currentTime);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, freq * slide), ctx.currentTime + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + dur);
    o.connect(g).connect(this.master!);
    o.start();
    o.stop(ctx.currentTime + dur);
  }

  sHit(heavy: boolean) {
    this.noise(heavy ? 0.22 : 0.12, heavy ? 900 : 1600, 0.8, heavy ? 1.1 : 0.7);
    this.tone(heavy ? 90 : 140, heavy ? 0.25 : 0.12, heavy ? 0.9 : 0.5);
  }
  sBlock() {
    this.noise(0.08, 3200, 2, 0.4);
    this.tone(600, 0.06, 0.15, "square", 0.9);
  }
  sWhoosh() {
    this.noise(0.15, 700, 0.6, 0.25);
  }
  sClash() {
    this.tone(55, 1.6, 0.9, "sawtooth", 0.6);
    this.tone(110, 1.2, 0.5, "triangle", 0.98);
    this.noise(0.6, 300, 0.5, 0.6);
  }
  sSeal() {
    this.tone(880, 0.12, 0.25, "square", 1.5);
    setTimeout(() => this.tone(1320, 0.18, 0.2, "square", 1.2), 90);
  }
  sKO() {
    this.tone(40, 2.2, 1, "sawtooth", 0.4);
    this.noise(1.2, 200, 0.4, 0.8);
  }
  sTick() {
    this.tone(1200, 0.04, 0.12, "square", 1);
  }
  // ---- powers
  sFire() {
    this.noise(0.4, 500, 0.5, 0.7);
    this.tone(180, 0.35, 0.4, "sawtooth", 0.5);
  }
  sZap() {
    this.tone(900, 0.18, 0.25, "square", 2.2);
    this.noise(0.12, 4000, 1.5, 0.3);
  }
  sThunder() {
    this.noise(1.1, 220, 0.35, 1.1);
    this.noise(0.12, 3000, 0.8, 0.8);
    this.tone(55, 0.9, 0.7, "sawtooth", 0.6);
  }
  sTeleport() {
    this.tone(300, 0.28, 0.3, "sine", 4);
    this.noise(0.2, 2500, 3, 0.2);
  }
  sThrow() {
    this.noise(0.3, 450, 0.6, 0.45);
  }
  sQuake() {
    this.tone(42, 0.9, 1, "sawtooth", 0.7);
    this.noise(0.6, 140, 0.4, 0.9);
  }
  sWind() {
    this.noise(1.3, 900, 0.3, 0.45);
  }
  sHeart() {
    this.tone(62, 0.14, 0.9, "sine", 0.6);
    setTimeout(() => this.tone(55, 0.16, 0.7, "sine", 0.6), 160);
  }
  sCommit() {
    this.tone(70, 2.2, 0.7, "sawtooth", 0.5);
    this.tone(140, 1.8, 0.35, "triangle", 1.02);
    this.noise(1.4, 260, 0.4, 0.5);
  }
  // ---- front end
  uiMove() {
    this.tone(1500, 0.035, 0.07, "square", 0.8);
    this.noise(0.03, 5000, 2, 0.08);
  }
  uiOk() {
    this.tone(160, 0.22, 0.55, "triangle", 0.5);
    this.noise(0.18, 1400, 0.7, 0.45);
    this.tone(880, 0.09, 0.12, "square", 1.4);
  }
  uiBack() {
    this.tone(300, 0.12, 0.18, "triangle", 0.6);
    this.noise(0.08, 800, 1, 0.15);
  }
  /** metal on metal: the padlock shackle snapping shut */
  uiClank() {
    this.noise(0.5, 2600, 6, 0.9);
    this.noise(0.08, 6000, 1, 0.6);
    this.tone(1180, 0.6, 0.18, "triangle", 0.995);
    this.tone(1730, 0.45, 0.1, "sine", 0.99);
    this.tone(70, 0.5, 0.8, "sine", 0.5);
  }
  /** deep cinematic hit + sub drop (logo slam, VS slam) */
  uiSlam() {
    this.tone(48, 1.6, 1.1, "sine", 0.45);
    this.tone(96, 0.9, 0.5, "sawtooth", 0.5);
    this.noise(0.9, 180, 0.5, 1);
    this.noise(0.25, 2200, 0.6, 0.5);
  }
  uiWhoosh(up = true) {
    if (this.muted) return;
    const ctx = this.audio();
    const dur = 0.5;
    const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * dur), ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.sin((Math.PI * i) / d.length);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const f = ctx.createBiquadFilter();
    f.type = "bandpass";
    f.Q.value = 1.2;
    f.frequency.setValueAtTime(up ? 300 : 2400, ctx.currentTime);
    f.frequency.exponentialRampToValueAtTime(up ? 2400 : 300, ctx.currentTime + dur);
    const g = ctx.createGain();
    g.gain.value = 0.5;
    src.connect(f).connect(g).connect(this.master!);
    src.start();
  }
  /** a low drone that swells under the intro / title */
  uiRiser(sec = 2) {
    if (this.muted) return;
    const ctx = this.audio();
    const o = ctx.createOscillator();
    o.type = "sawtooth";
    o.frequency.setValueAtTime(40, ctx.currentTime);
    o.frequency.exponentialRampToValueAtTime(110, ctx.currentTime + sec);
    const f = ctx.createBiquadFilter();
    f.type = "lowpass";
    f.frequency.setValueAtTime(200, ctx.currentTime);
    f.frequency.exponentialRampToValueAtTime(2200, ctx.currentTime + sec);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.35, ctx.currentTime + sec * 0.9);
    g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + sec + 0.05);
    o.connect(f).connect(g).connect(this.master!);
    o.start();
    o.stop(ctx.currentTime + sec + 0.1);
  }

  sReveal() {
    this.tone(220, 0.5, 0.4, "square", 3);
    this.noise(0.5, 1800, 0.6, 0.5);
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
          gl_FragColor = vec4(vColor * (1.5 + vLife * 2.) * a * vLife, 1.);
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
      pa.setXYZ(k, pos.x, pos.y, pos.z);
      va.setXYZ(k, dir.x, dir.y, dir.z);
      const w = Math.random() < 0.3 ? 1 : 0; // some white-hot
      ca.setXYZ(k, c.r + (1 - c.r) * w, c.g + (1 - c.g) * w, c.b + (1 - c.b) * w);
      ba.setX(k, this.time);
    }
    for (const a of [pa, va, ca, ba]) a.needsUpdate = true;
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
    if (this.pool) {
      this.pool.mat.uniforms.uTime.value = this.time;
      const h = (this.camera as THREE.PerspectiveCamera).fov ?? 32;
      this.pool.mat.uniforms.uScale.value = window.innerHeight * Math.min(2, window.devicePixelRatio) / (2 * Math.tan(THREE.MathUtils.degToRad(h / 2)));
    }
  }
}
