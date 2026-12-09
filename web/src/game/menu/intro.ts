import * as THREE from "three";
import type { Stage } from "../stage";
import type { Fx } from "../fx";
import { Embers, logoMaterials, makeMedallion, makePadlock, makeWordmark, studioEnv, type LogoMats } from "./logo3d";

/**
 * The cold open, in its own small set rendered through the game's post stack:
 *   0.0  studio ident — a gold hex medal swings out of the dark          (BLOOD SHOT STUDIO)
 *   3.1  sponsor card — embers only                                     (SEALED BY ZAMA FHEVM)
 *   5.3  title — the letters fly in, the padlock drops, the shackle slams shut and LOCK ignites
 *   9.4  hand-off to the title screen (the logo moves onto the arena camera)
 * Any key / tap skips straight to the end state.
 */
export class Intro {
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(35, 1, 0.1, 100);
  logo = new THREE.Group();
  mats: LogoMats;
  t = 0;
  done = false;
  private word: ReturnType<typeof makeWordmark>;
  private lock: ReturnType<typeof makePadlock>;
  private medal: THREE.Group;
  private embers: Embers;
  private ring: THREE.Mesh;
  private key: THREE.DirectionalLight;
  private rim: THREE.PointLight;
  private fired = new Set<string>();
  private lockY = 0;
  private captions: Record<string, HTMLElement>;
  private v = new THREE.Vector3();
  onDone?: () => void;

  constructor(
    private stage: Stage,
    private fx: Fx,
    private root: HTMLElement,
    lowPower: boolean,
  ) {
    const env = studioEnv(stage.renderer);
    this.mats = logoMaterials(env);
    this.scene.background = new THREE.Color("#030203");
    this.scene.fog = new THREE.FogExp2("#030203", 0.07);
    // fixed light rig for this set (never changes count)
    this.key = new THREE.DirectionalLight("#fff1e6", 1.4);
    this.key.position.set(-3, 4, 6);
    this.rim = new THREE.PointLight("#ff2a40", 0, 14, 1.6);
    this.rim.position.set(0, 1.2, -1.5);
    this.scene.add(this.key, this.rim, new THREE.HemisphereLight("#40384a", "#120606", 0.4));

    this.word = makeWordmark(this.mats, lowPower);
    this.lock = makePadlock(this.mats);
    this.lockY = this.word.top + 1.05;
    this.lock.group.position.set(0, this.lockY, 0);
    this.lock.group.scale.setScalar(1.25);
    this.logo.add(this.word.group, this.lock.group);
    this.scene.add(this.logo);

    this.medal = makeMedallion(this.mats);
    this.medal.position.set(0, 0.55, 0);
    this.scene.add(this.medal);

    this.embers = new Embers(lowPower ? 140 : 320, new THREE.Vector3(14, 9, 5));
    this.scene.add(this.embers.points);

    // the shockwave when the lock seals
    const c = document.createElement("canvas");
    c.width = c.height = 128;
    const g = c.getContext("2d")!;
    const gr = g.createRadialGradient(64, 64, 52, 64, 64, 64);
    gr.addColorStop(0, "rgba(255,60,80,0)");
    gr.addColorStop(0.55, "rgba(255,120,130,1)");
    gr.addColorStop(1, "rgba(255,60,80,0)");
    g.fillStyle = gr;
    g.fillRect(0, 0, 128, 128);
    const tex = new THREE.CanvasTexture(c);
    this.ring = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: tex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, opacity: 0 }));
    this.ring.position.set(0, this.lockY, 0.4);
    this.scene.add(this.ring);

    this.captions = {
      studio: root.querySelector(".cap.studio")!,
      zama: root.querySelector(".cap.zama")!,
      tag: root.querySelector(".cap.tag")!,
    };
    this.reset();
  }

  /** compile every program of this set ahead of time (no hitch when the intro starts) */
  async prewarm() {
    try {
      await this.stage.renderer.compileAsync(this.scene, this.camera);
    } catch {
      /* optional */
    }
  }

  reset() {
    this.t = 0;
    this.done = false;
    this.fired.clear();
    this.word.letters.forEach((l) => l.position.set(9e3, 0, 0));
    this.lock.group.visible = false;
    this.medal.visible = true;
    this.medal.rotation.set(0, -1.6, 0);
    this.mats.red.emissiveIntensity = 0.05;
    this.mats.redSide.emissiveIntensity = 0.02;
    this.mats.glow.color.set("#ff2a44").multiplyScalar(0.3);
    for (const k in this.captions) this.captions[k].classList.remove("on");
  }

  resize(aspect: number) {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  private once(id: string, at: number, fn: () => void) {
    if (this.t >= at && !this.fired.has(id)) {
      this.fired.add(id);
      fn();
    }
  }

  /** where the camera must sit to fit the whole logo (letters + lock) */
  private fitDist() {
    const half = THREE.MathUtils.degToRad(this.camera.fov / 2);
    const b = this.bounds;
    const w = b.width + 1.4,
      h = (b.top - b.bottom) * 1.22;
    return Math.max(w / 2 / (Math.tan(half) * this.camera.aspect), h / 2 / Math.tan(half));
  }

  update(dt: number) {
    if (this.done) return;
    this.t += dt;
    const t = this.t;
    const env = this.mats.all;
    // the reflections sweep across the chrome: a pass over the medal, then a slow pass over the title
    const sweep = t < 5.3 ? -1.1 + seg(t, 0, 3) * 1.5 : -0.75 + ease.inOut2(seg(t, 5.3, 9.4)) * 0.75;
    for (const m of env) m.envMapRotation.y = sweep;

    // ---------------- studio ident
    const s = ease.out3(seg(t, 0.15, 1.5));
    this.medal.visible = t < 3.1;
    this.medal.rotation.y = THREE.MathUtils.lerp(-1.6, 0, s) + Math.sin(t * 1.3) * 0.06 * s;
    this.medal.position.z = THREE.MathUtils.lerp(-4, 0, s);
    this.once("w0", 0.1, () => this.fx.uiWhoosh(true));
    this.once("m1", 1.35, () => {
      this.fx.uiSlam();
      this.stage.impact(0.35, 0.25, "#ffd08a");
    });
    this.once("c1", 1.25, () => this.captions.studio.classList.add("on"));
    this.once("c1o", 2.75, () => this.captions.studio.classList.remove("on"));
    this.once("fade1", 2.75, () => this.root.classList.add("black"));
    this.once("fade1o", 3.15, () => this.root.classList.remove("black"));

    // ---------------- sponsor card
    this.once("c2", 3.35, () => {
      this.captions.zama.classList.add("on");
      this.fx.uiRiser(2.2);
    });
    this.once("c2o", 5.0, () => this.captions.zama.classList.remove("on"));

    // ---------------- title
    const L = this.word.letters;
    L.forEach((l, i) => {
      const t0 = 5.35 + i * 0.075;
      const k = seg(t, t0, t0 + 0.5);
      const home = l.userData.home as THREE.Vector3;
      if (t < t0) return l.position.set(9e3, 0, 0);
      const e = ease.outExpo(k);
      l.position.set(home.x * (1 + (1 - e) * 0.6), home.y + (1 - e) * (i % 2 ? 1.4 : -1.4), THREE.MathUtils.lerp(-18, 0, e));
      l.rotation.set((1 - e) * -1.3, (1 - e) * (i - 4) * 0.25, 0);
    });
    this.once("w1", 5.3, () => this.fx.uiWhoosh(true));
    this.once("s1", 5.95, () => {
      this.fx.uiSlam();
      this.stage.addShake(0.12);
    });
    // padlock drops in, shackle open
    const dropT = seg(t, 6.35, 6.7);
    this.lock.group.visible = t >= 6.35;
    const bounce = t > 6.7 ? Math.exp(-(t - 6.7) * 9) * Math.sin((t - 6.7) * 40) * 0.08 : 0;
    this.lock.group.position.y = this.lockY + (1 - ease.in2(dropT)) * 4.5 + bounce;
    this.lock.group.rotation.y = (1 - ease.out3(seg(t, 6.35, 7.2))) * 0.8;
    const shut = ease.in3(seg(t, 7.02, 7.14));
    this.lock.shackle.position.y = 0.3 * (1 - shut);
    this.once("drop", 6.7, () => {
      this.fx.sHit(true);
      this.stage.addShake(0.2);
    });
    this.once("clank", 7.14, () => {
      this.fx.uiClank();
      this.fx.uiSlam();
      this.stage.addShake(0.45);
      this.stage.impact(1, 0.55, "#ff2a44");
      this.embers.burst(this.v.set(0, this.lockY, 0), 0.65);
    });
    const glow = ease.out3(seg(t, 7.14, 7.8));
    this.mats.red.emissiveIntensity = 0.05 + glow * 1.6 + (t > 7.14 ? Math.max(0, 1 - (t - 7.14) * 2) * 2 : 0);
    this.mats.redSide.emissiveIntensity = 0.02 + glow * 0.5;
    this.mats.glow.color.set("#ff2a44").multiplyScalar(0.3 + glow * 3.2);
    this.rim.intensity = glow * 40;
    const rk = seg(t, 7.14, 7.9);
    this.ring.scale.setScalar(0.5 + rk * 14);
    (this.ring.material as THREE.MeshBasicMaterial).opacity = rk > 0 && rk < 1 ? (1 - rk) * (1 - rk) * 0.6 : 0;
    this.once("c3", 7.55, () => this.captions.tag.classList.add("on"));

    // camera: push in on the medal, then a slow dolly back across the title
    const fit = this.fitDist();
    if (t < 3.1) this.camera.position.set(Math.sin(t * 0.4) * 0.2, 0.55, THREE.MathUtils.lerp(6.2, 5.2, seg(t, 0, 3)));
    else if (t < 5.3) this.camera.position.set(0, 0.5, 8);
    else {
      const k = ease.inOut2(seg(t, 5.3, 9.4));
      this.camera.position.set(Math.sin(t * 0.5) * 0.25, this.midY, THREE.MathUtils.lerp(fit * 0.84, fit * 1.02, k));
    }
    this.camera.lookAt(0, t < 5.3 ? 0.5 : this.midY, 0);
    this.embers.update(dt);

    this.once("end", 9.4, () => this.finish());
  }

  /** jump to the final pose (skip) */
  skip() {
    if (this.done) return;
    this.t = 9.35;
    this.fired.add("w0").add("m1").add("c1").add("w1").add("s1").add("drop").add("c2");
    this.captions.studio.classList.remove("on");
    this.captions.zama.classList.remove("on");
    this.root.classList.remove("black");
    this.once("clank", 0, () => {
      this.fx.uiClank();
      this.stage.impact(0.6, 0.4, "#ff2a44");
    });
    this.update(0.06);
  }

  private finish() {
    this.done = true;
    for (const k in this.captions) this.captions[k].classList.remove("on");
    this.onDone?.();
  }

  /** the end state of the logo, for the title screen: steady glow */
  settle(t: number) {
    for (const m of this.mats.all) m.envMapRotation.y = Math.sin(t * 0.35) * 0.45;
    const pulse = 0.5 + 0.5 * Math.sin(t * 2.2);
    this.mats.red.emissiveIntensity = 1.3 + pulse * 0.5;
    this.mats.redSide.emissiveIntensity = 0.45;
    this.mats.glow.color.set("#ff2a44").multiplyScalar(2.6 + pulse);
    this.word.letters.forEach((l) => {
      l.position.copy(l.userData.home);
      l.rotation.set(0, 0, 0);
    });
    this.lock.group.visible = true;
    this.lock.shackle.position.y = 0;
    this.lock.group.position.y = this.lockY;
    this.lock.group.rotation.y = Math.sin(t * 0.6) * 0.35;
  }

  /** size of the logo (letters + padlock) in its own units */
  get bounds() {
    return { width: this.word.width, top: this.lockY + 1.32, bottom: -this.word.height / 2 };
  }
  private get midY() {
    const b = this.bounds;
    return (b.top + b.bottom) / 2;
  }
}

const seg = (t: number, a: number, b: number) => THREE.MathUtils.clamp((t - a) / (b - a), 0, 1);
const ease = {
  out3: (k: number) => 1 - Math.pow(1 - k, 3),
  in2: (k: number) => k * k,
  in3: (k: number) => k * k * k,
  inOut2: (k: number) => (k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2),
  outExpo: (k: number) => (k >= 1 ? 1 : 1 - Math.pow(2, -10 * k)),
};
