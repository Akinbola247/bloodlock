import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";

/** Per-arena colour grade (applied after ACES, in display space). */
export interface Grade {
  exposure: number;
  /** lift / gamma / gain, per channel */
  lift: [number, number, number];
  gamma: [number, number, number];
  gain: [number, number, number];
  saturation: number;
  contrast: number;
  /** split-tone: shadows pushed toward this colour, highlights toward the other */
  shadowTint: [number, number, number];
  highlightTint: [number, number, number];
  vignette: number;
  bloom: { strength: number; radius: number; threshold: number };
}

const FinalShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uTime: { value: 0 },
    uRes: { value: new THREE.Vector2(1, 1) },
    uLift: { value: new THREE.Vector3() },
    uGamma: { value: new THREE.Vector3(1, 1, 1) },
    uGain: { value: new THREE.Vector3(1, 1, 1) },
    uSat: { value: 1 },
    uContrast: { value: 1 },
    uShadowTint: { value: new THREE.Vector3() },
    uHighTint: { value: new THREE.Vector3() },
    uVignette: { value: 0.35 },
    uGrain: { value: 0.045 },
    uAberration: { value: 0.0016 },
    uPulse: { value: 0 },
    uPulseCenter: { value: new THREE.Vector2(0.5, 0.55) },
    uLetterbox: { value: 0 },
    uMood: { value: 0 },
    uFlash: { value: 0 },
    uFlashColor: { value: new THREE.Vector3(1, 1, 1) },
    uExposure: { value: 1 },
    /** 1 on tiers without MSAA (phones, weak GPUs): a cheap FXAA in this same pass smooths the upscaled edges */
    uFxaa: { value: 0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime, uSat, uContrast, uVignette, uGrain, uAberration, uPulse, uLetterbox, uMood, uFlash, uExposure, uFxaa;
    uniform vec2 uRes, uPulseCenter;
    uniform vec3 uLift, uGamma, uGain, uShadowTint, uHighTint, uFlashColor;
    varying vec2 vUv;

    float hash(vec2 p) { p = fract(p * vec2(443.897, 441.423)); p += dot(p, p.yx + 19.19); return fract((p.x + p.y) * p.x); }

    // ACES filmic (same fit three.js uses) + sRGB encode, folded into this pass so the chain has one
    // full-screen pass after bloom instead of two.
    vec3 RRTAndODTFit(vec3 v) { vec3 a = v * (v + 0.0245786) - 0.000090537; vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081; return a / b; }
    vec3 aces(vec3 c) {
      const mat3 IN = mat3(vec3(0.59719, 0.07600, 0.02840), vec3(0.35458, 0.90834, 0.13383), vec3(0.04823, 0.01566, 0.83777));
      const mat3 OUT = mat3(vec3(1.60475, -0.10208, -0.00327), vec3(-0.53108, 1.10813, -0.07276), vec3(-0.07367, -0.00605, 1.07602));
      c *= uExposure / 0.6;
      c = OUT * RRTAndODTFit(IN * c);
      return clamp(c, 0.0, 1.0);
    }
    vec3 toSRGB(vec3 c) { return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }

    // FXAA (Lottes' "console" variant): edge direction from 4 diagonal taps, blend along it. The input is HDR
    // (before tone mapping), so luma is compressed for the edge test.
    float lumaC(vec3 c) { float l = dot(c, vec3(0.299, 0.587, 0.114)); return l / (1.0 + l); }
    vec3 fxaa(vec2 uv) {
      vec2 px = 1.0 / uRes;
      vec3 rgbM = texture2D(tDiffuse, uv).rgb;
      float lNW = lumaC(texture2D(tDiffuse, uv + vec2(-1.0, -1.0) * px).rgb);
      float lNE = lumaC(texture2D(tDiffuse, uv + vec2(1.0, -1.0) * px).rgb);
      float lSW = lumaC(texture2D(tDiffuse, uv + vec2(-1.0, 1.0) * px).rgb);
      float lSE = lumaC(texture2D(tDiffuse, uv + vec2(1.0, 1.0) * px).rgb);
      float lM = lumaC(rgbM);
      float lMin = min(lM, min(min(lNW, lNE), min(lSW, lSE)));
      float lMax = max(lM, max(max(lNW, lNE), max(lSW, lSE)));
      if (lMax - lMin < max(0.0312, lMax * 0.125)) return rgbM; // flat area: nothing to smooth
      vec2 dir = vec2(-((lNW + lNE) - (lSW + lSE)), (lNW + lSW) - (lNE + lSE));
      float reduce = max((lNW + lNE + lSW + lSE) * 0.03125, 1.0 / 128.0);
      dir = clamp(dir / (min(abs(dir.x), abs(dir.y)) + reduce), vec2(-8.0), vec2(8.0)) * px;
      vec3 a = 0.5 * (texture2D(tDiffuse, uv - dir * 0.1667).rgb + texture2D(tDiffuse, uv + dir * 0.1667).rgb);
      vec3 b = a * 0.5 + 0.25 * (texture2D(tDiffuse, uv - dir * 0.5).rgb + texture2D(tDiffuse, uv + dir * 0.5).rgb);
      float lB = lumaC(b);
      return (lB < lMin || lB > lMax) ? a : b;
    }

    vec3 sampleCA(vec2 uv, float amt) {
      vec2 d = (uv - 0.5) * amt;
      return vec3(texture2D(tDiffuse, uv + d).r, texture2D(tDiffuse, uv).g, texture2D(tDiffuse, uv - d).b);
    }

    void main() {
      vec2 uv = vUv;
      float r = length(uv - 0.5);
      // chromatic aberration grows toward the edges, kicked by impacts
      float ca = uAberration * r * 2.0 + uPulse * 0.02;
      vec3 col = sampleCA(uv, ca);
      // anti-aliased centre, keeping the colour fringes the aberration adds
      if (uFxaa > 0.5) col += fxaa(uv) - texture2D(tDiffuse, uv).rgb;

      // radial (zoom) blur pulse on heavy hits / clash wins
      if (uPulse > 0.002) {
        vec2 dir = uv - uPulseCenter;
        vec3 acc = col;
        for (int i = 1; i < 10; i++) {
          float s = 1.0 - float(i) * 0.012 * uPulse;
          acc += texture2D(tDiffuse, uPulseCenter + dir * s).rgb;
        }
        col = mix(col, acc / 10.0, clamp(uPulse * 1.4, 0.0, 1.0));
      }
      col = toSRGB(aces(col));

      // grade: lift / gamma / gain
      col = clamp(col * uGain + uLift * (1.0 - col), 0.0, 1.0);
      col = pow(col, 1.0 / max(uGamma, vec3(0.01)));
      float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
      // split tone
      col += uShadowTint * (1.0 - smoothstep(0.0, 0.45, l)) + uHighTint * smoothstep(0.45, 1.0, l);
      // contrast around mid grey, saturation (Clash mood drains colour except reds)
      col = (col - 0.5) * uContrast + 0.5;
      float redness = clamp((col.r - max(col.g, col.b)) * 3.0, 0.0, 1.0);
      float sat = uSat * mix(1.0, mix(0.25, 1.15, redness), uMood);
      col = mix(vec3(l), col, sat);

      // impact flash
      col = mix(col, uFlashColor, uFlash);

      // vignette (heavier during the Clash)
      float v = smoothstep(0.85, 0.2, r * (1.0 + uVignette + uMood * 0.35));
      col *= mix(1.0, v, 0.85);

      // film grain (luma-weighted so blacks stay inky)
      float n = hash(uv * uRes + fract(uTime * 13.7) * 100.0) - 0.5;
      col += n * uGrain * (0.35 + 0.65 * (1.0 - l));

      // letterbox bars for the Clash cinematic
      float bar = uLetterbox * 0.11;
      if (uv.y < bar || uv.y > 1.0 - bar) col = vec3(0.0);

      gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
    }`,
};

/**
 * Render (MSAA) → bloom (reduced resolution) → ACES/sRGB output → grade, CA, radial blur, vignette,
 * grain, letterbox. MSAA, bloom on/off and bloom resolution are switched by the Stage's quality governor.
 */
export class Post {
  composer: EffectComposer;
  private bloom: UnrealBloomPass;
  private bloomScale = 0.5;
  private size = new THREE.Vector2(1, 1);
  private final: ShaderPass;
  private u: typeof FinalShader.uniforms;
  private pulse = 0;
  private flash = 0;
  private letterbox = 0;
  private letterboxTarget = 0;
  private mood = 0;
  private moodTarget = 0;
  private pass: RenderPass;

  constructor(private renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera) {
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    const rt = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples: 0 });
    this.composer = new EffectComposer(renderer, rt);
    this.pass = new RenderPass(scene, camera);
    this.composer.addPass(this.pass);
    this.bloom = new UnrealBloomPass(new THREE.Vector2(size.x / 2, size.y / 2), 0.7, 0.55, 0.85);
    // the pass sizes its mip chain from what setSize gives it: hand it a reduced resolution
    const bloomSetSize = this.bloom.setSize.bind(this.bloom);
    this.bloom.setSize = (w: number, h: number) => bloomSetSize(Math.max(64, Math.round(w * this.bloomScale)), Math.max(64, Math.round(h * this.bloomScale)));
    // clamp what feeds the bloom: a stack of additive sparks is a near-infinite HDR point, and the blur's
    // truncated separable kernel then draws it as a glowing square
    const hp = (this.bloom as any).materialHighPassFilter as THREE.ShaderMaterial;
    hp.fragmentShader = hp.fragmentShader.replace("gl_FragColor = mix( outputColor, texel, alpha );", "gl_FragColor = mix( outputColor, texel, alpha ); gl_FragColor.rgb = min( gl_FragColor.rgb, vec3( 1.6 ) );");
    hp.needsUpdate = true;
    // the two coarsest mips are a texel per ~100 screen px at low tiers: a small burst there reads as a box
    (this.bloom as any).compositeMaterial.uniforms.bloomFactors.value = [1.0, 0.8, 0.36, 0.12, 0.04];
    this.composer.addPass(this.bloom);
    this.final = new ShaderPass(FinalShader);
    this.u = this.final.uniforms as unknown as typeof FinalShader.uniforms;
    this.final.material.toneMapped = false; // tone mapping + sRGB are done inside the shader
    this.composer.addPass(this.final);
  }

  /** Point the stack at another scene/camera (the studio intro renders its own set through the same grade). */
  setView(scene: THREE.Scene, camera: THREE.Camera) {
    this.pass.scene = scene;
    this.pass.camera = camera;
  }

  /** Quality knobs (see Stage tiers). bloomScale 0 turns bloom off. */
  setQuality(msaa: number, bloomScale: number) {
    this.u.uFxaa.value = msaa === 0 ? 1 : 0;
    for (const rt of [this.composer.renderTarget1, this.composer.renderTarget2]) {
      if (rt.samples !== msaa) {
        rt.samples = msaa;
        rt.dispose();
      }
    }
    this.bloom.enabled = bloomScale > 0;
    if (bloomScale > 0 && bloomScale !== this.bloomScale) {
      this.bloomScale = bloomScale;
      this.bloom.setSize(this.size.x, this.size.y);
    }
  }

  setGrade(g: Grade) {
    this.u.uExposure.value = g.exposure;
    this.u.uLift.value.set(...g.lift);
    this.u.uGamma.value.set(...g.gamma);
    this.u.uGain.value.set(...g.gain);
    this.u.uSat.value = g.saturation;
    this.u.uContrast.value = g.contrast;
    this.u.uShadowTint.value.set(...g.shadowTint);
    this.u.uHighTint.value.set(...g.highlightTint);
    this.u.uVignette.value = g.vignette;
    this.bloom.strength = g.bloom.strength;
    this.bloom.radius = g.bloom.radius;
    this.bloom.threshold = g.bloom.threshold;
  }

  /** Impact: chromatic aberration + radial blur kick (0..1), optional white/colour flash. */
  kick(strength: number, flash = 0, color?: THREE.ColorRepresentation, center?: THREE.Vector2) {
    this.pulse = Math.min(1, Math.max(this.pulse, strength));
    if (flash > 0) {
      this.flash = Math.max(this.flash, flash);
      if (color) {
        const c = new THREE.Color(color);
        this.u.uFlashColor.value.set(c.r, c.g, c.b);
      } else this.u.uFlashColor.value.set(1, 1, 1);
    }
    if (center) this.u.uPulseCenter.value.copy(center);
  }

  /** Clash cinematic look: letterbox bars + drained colour that keeps the reds. */
  setCinematic(on: boolean, mood = on ? 1 : 0) {
    this.letterboxTarget = on ? 1 : 0;
    this.moodTarget = mood;
  }

  setSize(w: number, h: number, pixelRatio: number) {
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(w, h);
    this.size.set(w * pixelRatio, h * pixelRatio);
    this.u.uRes.value.set(w * pixelRatio, h * pixelRatio);
  }

  render(dt: number) {
    this.u.uTime.value += dt;
    this.pulse = Math.max(0, this.pulse - dt * 3.2);
    this.flash = Math.max(0, this.flash - dt * 6);
    const k = 1 - Math.exp(-dt * 6);
    this.letterbox += (this.letterboxTarget - this.letterbox) * k;
    this.mood += (this.moodTarget - this.mood) * k;
    this.u.uPulse.value = this.pulse * this.pulse;
    this.u.uFlash.value = this.flash * 0.6;
    this.u.uLetterbox.value = this.letterbox;
    this.u.uMood.value = this.mood;
    this.composer.render(dt);
  }
}
