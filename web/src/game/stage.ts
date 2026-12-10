import * as THREE from "three";
import { Post } from "./render/post";
import { bakeEnvironment } from "./render/env";
import type { Arena } from "./arenas/types";
import { createPit } from "./arenas/pit";
import { createMarket } from "./arenas/market";

export type ArenaId = "pit" | "market";

/**
 * Quality tiers, weakest first. The governor starts from a device guess and steps down whenever the
 * median frame time says we are missing 60 fps (and probes one step up when there is headroom), so the
 * game stays smooth on anything from a budget phone to a Retina laptop.
 */
// scale = render resolution in CSS pixels (capped by devicePixelRatio): a Retina screen at 1.0 renders a
// quarter of its native pixels, which is the single biggest saving on integrated GPUs.
// No tier change recompiles a shader (shadows fade via shadow.intensity), so switching never stalls.
const TIERS = [
  { scale: 0.5, msaa: 0, shadow: 0, bloom: 0 },
  { scale: 0.65, msaa: 0, shadow: 0, bloom: 0.3 },
  { scale: 0.8, msaa: 0, shadow: 1024, bloom: 0.35 },
  { scale: 1.0, msaa: 2, shadow: 1024, bloom: 0.4 },
  { scale: 1.25, msaa: 4, shadow: 2048, bloom: 0.5 },
];

/** Renderer, lighting, post-processing, the current arena and the fighting-game camera. */
export class Stage {
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(32, 1, 0.1, 400);
  clock = new THREE.Clock();
  post: Post;
  arena!: Arena;
  private shake = 0;
  private camTarget = new THREE.Vector3(0, 1.15, 0);
  private camPos = new THREE.Vector3(0, 1.6, 8);
  private want = new THREE.Vector3();
  private look = new THREE.Vector3();
  private orbit = 0; // clash lock-up orbit amount
  private key: THREE.DirectionalLight;
  private back: THREE.DirectionalLight;
  private hemi: THREE.HemisphereLight;
  private envTex?: THREE.Texture;
  private lastRender = performance.now();
  lowPower: boolean;
  tier = 3;
  private maxTier = 4;
  private auto = true;
  private samples: number[] = [];
  private slowWindows = 0;
  private fastWindows = 0;
  private settle = 0;
  private probing = false;
  private failed = new Set<number>();
  private ceiling = 4;
  /** median that triggered the last step down; the next window checks that the step actually helped */
  private dropFrom = 0;
  /** lowest tier worth using: raised when a step down did not help (CPU-bound, not GPU-bound) */
  private floor = 0;
  /** true while a fight is running: the governor may only step down (re-allocating buffers stalls) */
  busy = false;

  constructor(container: HTMLElement) {
    let saved: string | null = null;
    try {
      saved = localStorage.getItem("bloodlock.gfx");
    } catch {
      /* private mode */
    }
    const gfx = new URLSearchParams(location.search).get("gfx") ?? (saved === "low" || saved === "high" ? saved : null);
    const mobile = /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent));
    const weak = mobile || (navigator.hardwareConcurrency || 8) <= 4;
    this.lowPower = gfx === "low" || (gfx !== "high" && gfx !== "ultra" && weak);
    this.tier = this.lowPower ? 1 : 3;
    this.maxTier = this.lowPower ? 3 : 4;
    if (gfx === "low" || gfx === "high" || gfx === "ultra") {
      this.auto = false;
      this.tier = gfx === "low" ? 1 : 4;
    }
    // MSAA happens in the composer's render target; the canvas itself needs none
    this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: "high-performance", stencil: false });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    container.appendChild(this.renderer.domElement);

    // ---- lights: a warm key in front, a cold back light from the moon, hemi bounce, and two rims
    //      that take each fighter's accent colour and follow them around.
    this.hemi = new THREE.HemisphereLight("#3a3550", "#3a120a", 0.5);
    this.key = new THREE.DirectionalLight("#ffe2cc", 2);
    this.key.castShadow = true; // never toggled: that would recompile every material
    this.key.shadow.mapSize.set(1024, 1024);
    const sc = this.key.shadow.camera;
    sc.left = -5;
    sc.right = 5;
    sc.top = 4.5;
    sc.bottom = -1;
    sc.near = 1;
    sc.far = 30;
    this.key.shadow.bias = -0.0004;
    this.key.shadow.normalBias = 0.025;
    this.key.shadow.radius = 3;
    this.back = new THREE.DirectionalLight("#9fb0ff", 1.2);
    // (fighter rim light is a fresnel term in each fighter's material — no per-pixel point lights)
    this.scene.add(this.hemi, this.key, this.key.target, this.back);

    this.post = new Post(this.renderer, this.scene, this.camera);
    const pit = createPit(this.renderer, this.lowPower);
    this.arenaCache.set(pit.id, pit);
    this.setArena(pit);
    this.applyTier();
    window.addEventListener("resize", () => this.resize());
  }

  /** Swap the set: geometry, environment map, fog, lights and colour grade all come from the arena. */
  setArena(a: Arena) {
    if (this.arena) this.scene.remove(this.arena.group);
    this.arena = a;
    this.scene.add(a.group);
    let env = this.envs.get(a.id);
    if (!env) this.envs.set(a.id, (env = bakeEnvironment(this.renderer, a.env)));
    this.envTex = env;
    a.setQuality?.(this.tier);
    this.scene.environment = this.envTex;
    this.scene.environmentIntensity = a.lighting.envIntensity;
    this.scene.background = new THREE.Color(a.fog.color);
    this.scene.fog = new THREE.FogExp2(a.fog.color, a.fog.density);
    const L = a.lighting;
    this.key.color.set(L.key.color);
    this.key.intensity = L.key.intensity;
    this.back.color.set(L.back.color);
    this.back.intensity = L.back.intensity;
    this.back.position.set(...L.back.pos);
    this.hemi.color.set(L.hemi.sky);
    this.hemi.groundColor.set(L.hemi.ground);
    this.hemi.intensity = L.hemi.intensity;
    this.post.setGrade(a.grade);
  }

  /**
   * Switch to another set. Both arenas stay built once made (canvas textures and the env bake are the slow part)
   * and carry the same number of point lights, so a swap never recompiles a material that has already been seen.
   * Resolves once the new set's own shaders are compiled (in parallel, off the main thread where supported).
   */
  useArena(id: ArenaId): Promise<void> {
    if (this.arena?.id === id) return Promise.resolve();
    let a = this.arenaCache.get(id);
    if (!a) this.arenaCache.set(id, (a = id === "market" ? createMarket(this.renderer, this.lowPower) : createPit(this.renderer, this.lowPower)));
    this.setArena(a);
    return this.prewarm();
  }
  private arenaCache = new Map<string, Arena>();
  private envs = new Map<string, THREE.Texture>();

  /**
   * Boot-time GPU benchmark (on the title screen, before anyone is fighting): time a few frames with
   * gl.finish() at the top tier and walk down until a frame fits comfortably in a 60 fps budget.
   */
  calibrate() {
    if (!this.auto) return;
    const gl = this.renderer.getContext();
    const cost = () => {
      this.post.render(1 / 60);
      gl.finish();
      const t0 = performance.now();
      for (let i = 0; i < 5; i++) this.post.render(1 / 60);
      gl.finish();
      return (performance.now() - t0) / 5;
    };
    let pick = 0;
    for (let t = this.maxTier; t >= 1; t--) {
      this.tier = t;
      this.applyTier(true);
      const ms = cost();
      // phones: a slightly looser budget (the governor steps down within ~2 s if a tier cannot hold 60 fps)
      if (ms < (t >= 4 ? 7 : this.lowPower ? 12 : 9)) {
        pick = t;
        break;
      }
    }
    this.tier = this.ceiling = Math.max(pick, this.lowPower ? 0 : 1);
    this.applyTier();
  }

  private applyTier(quiet = false) {
    const t = TIERS[this.tier];
    const shadow = t.shadow > 0;
    this.key.shadow.intensity = shadow ? 1 : 0;
    this.renderer.shadowMap.autoUpdate = shadow;
    if (shadow && this.key.shadow.mapSize.x !== t.shadow) {
      this.key.shadow.mapSize.set(t.shadow, t.shadow);
      this.key.shadow.map?.dispose();
      (this.key.shadow as { map: THREE.WebGLRenderTarget | null }).map = null;
    }
    this.post.setQuality(t.msaa, t.bloom);
    this.arena.setQuality?.(this.tier);
    this.resize();
    this.settle = 2; // ignore the next windows (reallocations cause a hitch)
    if (!quiet) console.info(`[gfx] quality tier ${this.tier} · ${Math.round(this.renderer.getPixelRatio() * 100)}% res${this.auto ? " (auto)" : ""}`);
  }

  /** Median frame time over ~1 s windows → step quality down fast, probe up slowly. */
  private govern(ms: number) {
    if (!this.auto || document.hidden || ms > 250) return;
    this.samples.push(ms);
    if (this.samples.length < 50) return;
    const sorted = this.samples.sort((a, b) => a - b);
    const med = sorted[sorted.length >> 1];
    this.samples = [];
    if (this.settle > 0) {
      this.settle--;
      return;
    }
    if (!this.busy) this.floor = 0;
    if (this.dropFrom > 0) {
      // Lower resolution only helps a GPU-bound frame. If the machine is starved for CPU (thermal throttling,
      // background load) it just makes the game look worse, so undo the step and stay here.
      const helped = med < this.dropFrom * 0.85 || med <= 19.5;
      this.dropFrom = 0;
      if (!helped) {
        this.floor = this.tier + 1;
        this.tier = Math.min(this.ceiling, this.tier + 1);
        console.info("[gfx] slow frames are not GPU-bound; keeping quality");
        this.applyTier();
        return;
      }
    }
    if (med > 19.5) {
      this.fastWindows = 0;
      this.slowWindows++;
      const drop = med > 40 ? 2 : 1;
      if ((this.slowWindows >= 2 || med > 40 || this.probing) && this.tier > this.floor) {
        if (this.probing) this.failed.add(this.tier);
        else this.dropFrom = med;
        this.probing = false;
        this.slowWindows = 0;
        this.tier = Math.max(this.floor, this.tier - drop);
        this.applyTier();
      }
    } else {
      this.slowWindows = 0;
      if (this.probing) {
        this.probing = false;
        return;
      }
      this.fastWindows++;
      if (!this.busy && this.fastWindows >= 8 && this.tier < this.ceiling && !this.failed.has(this.tier + 1)) {
        this.fastWindows = 0;
        this.tier++;
        this.probing = true;
        this.applyTier();
      }
    }
  }

  /** Menu / attract camera: ease toward a pose (no fighter framing). `rate` is how quickly it catches up. */
  cinematic(pos: THREE.Vector3, look: THREE.Vector3, dt: number, rate = 2.2, roll = 0) {
    const k = 1 - Math.exp(-dt * rate);
    this.camPos.lerp(pos, k);
    this.camTarget.lerp(look, k);
    this.camera.position.copy(this.camPos);
    if (this.shake > 0) {
      this.camera.position.x += (Math.random() - 0.5) * this.shake;
      this.camera.position.y += (Math.random() - 0.5) * this.shake;
      this.shake = Math.max(0, this.shake - dt * 1.8);
    }
    this.camera.lookAt(this.camTarget);
    this.roll += (roll - this.roll) * k;
    if (Math.abs(this.roll) > 1e-3) this.camera.rotateZ(this.roll);
    const kp = this.arena.lighting.key.pos;
    this.key.target.position.set(look.x, 0.8, 0);
    this.key.position.set(look.x + kp[0], kp[1], kp[2]);
  }

  private roll = 0;

  /** menus light the showcase fighters a little hotter than a fight (intensity only: no recompiles) */
  menuLight(k: number) {
    const L = this.arena.lighting;
    this.key.intensity = L.key.intensity * (1 + 0.7 * k);
    this.hemi.intensity = L.hemi.intensity * (1 + 1.2 * k);
  }

  /** jump the camera (no easing) — used when a screen cuts rather than glides */
  snapCamera(pos: THREE.Vector3, look: THREE.Vector3) {
    this.camPos.copy(pos);
    this.camTarget.copy(look);
  }

  /** the arena's baked environment, for props that want the same reflections */
  get envMap() {
    return this.envTex;
  }

  /** Options menu: AUTO lets the governor pick, LOW / HIGH pin a tier. */
  setGfx(mode: "auto" | "low" | "high") {
    this.auto = mode === "auto";
    this.samples = [];
    this.failed.clear();
    this.probing = false;
    this.dropFrom = 0;
    if (mode === "low") this.tier = 1;
    else if (mode === "high") this.tier = this.lowPower ? 3 : 4;
    else this.tier = Math.min(this.ceiling, Math.max(this.tier, this.lowPower ? 1 : 2));
    this.applyTier();
  }

  /** kept for callers; each fighter now carries its own accent rim in its material */
  setAccents(_a: string, _b: string) {}

  /** Compile every shader in the scene off the main thread (KHR_parallel_shader_compile) before it is needed. */
  async prewarm() {
    // Compile for an off-screen target, as the game renders: the scene goes through the post stack's render
    // target (linear output) and three.js keys programs on that. Compiling for the canvas (sRGB output) built a
    // different variant, and the real one still compiled on the first fight frame (a ~1 s freeze on phones).
    const prev = this.renderer.getRenderTarget();
    try {
      this.renderer.setRenderTarget(this.warmTarget);
      const ready = this.renderer.compileAsync(this.scene, this.camera); // compiles synchronously, then polls
      this.renderer.setRenderTarget(prev);
      await ready;
      // upload every texture now (under the VS screen), not on the first frame that draws it
      const seen = new Set<THREE.Texture>();
      this.scene.traverse((o) => {
        const mats = (o as THREE.Mesh).material;
        if (!mats) return;
        for (const m of Array.isArray(mats) ? mats : [mats]) {
          const vals: unknown[] = Object.values(m);
          const uni = (m as THREE.ShaderMaterial).uniforms;
          if (uni) for (const u of Object.values(uni)) vals.push(u?.value);
          for (const v of vals) if (v && (v as THREE.Texture).isTexture && !seen.has(v as THREE.Texture)) seen.add(v as THREE.Texture);
        }
      });
      for (const t of seen) if (!(t as THREE.CubeTexture).isCubeTexture && t.image) this.renderer.initTexture(t);
    } catch {
      this.renderer.setRenderTarget(prev); // compileAsync is an optimisation only
    }
  }
  private warmTarget = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType });

  /** Options → screen shake off sets this to 0 */
  shakeScale = 1;
  addShake(amount: number) {
    this.shake = Math.min(this.shake + amount * this.shakeScale, 0.5);
  }

  /** Screen-space impact: chromatic aberration + radial blur pulse, optional flash. */
  impact(strength: number, flash = 0, color?: THREE.ColorRepresentation) {
    this.post.kick(strength, flash, color);
  }

  setOrbit(on: boolean) {
    this.orbit = on ? 1 : 0;
    this.post.setCinematic(on);
  }

  /** frame the two fighters like a 2D fighter with a little depth */
  /** lift = the higher fighter's feet above the floor: the camera rises and pulls back to keep a jump in frame */
  private lift = 0;
  frame(x1: number, x2: number, dt: number, closeUp = false, lift = 0) {
    this.roll = 0;
    // rise fast, settle slowly (no bob on every landing)
    this.lift += (lift - this.lift) * (1 - Math.exp(-dt * (lift > this.lift ? 8 : 2.5)));
    const mid = (x1 + x2) / 2;
    const span = Math.abs(x2 - x1);
    const aspect = this.camera.aspect;
    const fitW = Math.max(span + 3.6, 5.2);
    let dist = fitW / (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) * Math.max(aspect, 0.55));
    dist = THREE.MathUtils.clamp(dist, 5.6, aspect < 1 ? 14 : 11);
    if (closeUp) dist = 4.2;
    else dist += this.lift * 1.1;
    const t = this.clock.elapsedTime;
    const orbitAng = this.orbit ? Math.sin(t * 0.35) * 0.7 : 0.08;
    const want = this.want.set(mid + Math.sin(orbitAng) * dist, closeUp ? 1.35 : 1.3 + dist * 0.03 + this.lift * 0.35, Math.cos(orbitAng) * dist);
    const k = 1 - Math.exp(-dt * (closeUp ? 3 : 5));
    this.camPos.lerp(want, k);
    this.camTarget.lerp(this.look.set(mid, closeUp ? 1.15 : 0.95 + this.lift * 0.45, 0), k);
    this.camera.position.copy(this.camPos);
    if (this.shake > 0) {
      this.camera.position.x += (Math.random() - 0.5) * this.shake;
      this.camera.position.y += (Math.random() - 0.5) * this.shake;
      this.shake = Math.max(0, this.shake - dt * 1.8);
    }
    this.camera.lookAt(this.camTarget);

    // the shadow frustum tracks the pair
    const lo = Math.min(x1, x2),
      hi = Math.max(x1, x2);
    const kp = this.arena.lighting.key.pos;
    this.key.target.position.set(mid, 0.8, 0);
    this.key.position.set(mid + kp[0], kp[1], kp[2]);
    const half = Math.max(3.2, (hi - lo) / 2 + 2.2);
    const sc = this.key.shadow.camera;
    if (sc.right !== half) {
      sc.left = -half;
      sc.right = half;
      sc.updateProjectionMatrix();
    }
  }

  tickAmbient(_dt: number) {
    this.arena.update(this.clock.getElapsedTime(), _dt, this.camera);
  }

  resize() {
    const w = window.innerWidth,
      h = window.innerHeight;
    this.renderer.setPixelRatio(Math.min(TIERS[this.tier].scale, Math.max(1, window.devicePixelRatio)));
    this.renderer.setSize(w, h);
    this.post.setSize(w, h, this.renderer.getPixelRatio());
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  render() {
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.lastRender) / 1000);
    this.lastRender = now;
    this.govern(dt * 1000);
    this.post.render(dt);
  }
}
