import * as THREE from "three";

/**
 * Shared noise for lava, fire, mist and sky shaders. Instead of computing value-noise fbm per pixel
 * (5 octaves x 4 hashes each — a fill-rate killer on full-screen / overlapping surfaces), every shader
 * samples one small tileable noise texture a few times. Shaders that include NOISE must expose the
 * `uNoise` uniform: pass `noiseUniform` (shared object) in their uniforms.
 */
let noiseTex: THREE.DataTexture | undefined;

function makeNoise(size = 256, cells = 32) {
  const data = new Uint8Array(size * size * 4);
  const grids = [0, 1].map((seed) => {
    const g = new Float32Array(cells * cells);
    let s = 9876 + seed * 31337;
    for (let i = 0; i < g.length; i++) {
      s = (s * 1664525 + 1013904223) >>> 0;
      g[i] = s / 4294967296;
    }
    return g;
  });
  const sm = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const fx = (x / size) * cells,
        fy = (y / size) * cells;
      const x0 = Math.floor(fx),
        y0 = Math.floor(fy);
      const u = sm(fx - x0),
        v = sm(fy - y0);
      const i = (y * size + x) * 4;
      grids.forEach((g, c) => {
        const at = (a: number, b: number) => g[((b + cells) % cells) * cells + ((a + cells) % cells)];
        const n = (at(x0, y0) * (1 - u) + at(x0 + 1, y0) * u) * (1 - v) + (at(x0, y0 + 1) * (1 - u) + at(x0 + 1, y0 + 1) * u) * v;
        data[i + c] = n * 255;
      });
      data[i + 2] = 0;
      data[i + 3] = 255;
    }
  }
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

export const noiseUniform = {
  get value() {
    return (noiseTex ??= makeNoise());
  },
};

/** 1 unit of `p` ≈ one noise cell (matches the old procedural noise scale). */
export const NOISE = /* glsl */ `
  uniform sampler2D uNoise;
  float hash12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
  float vnoise(vec2 p) { return texture2D(uNoise, p * (1. / 32.)).r; }
  float fbm(vec2 p) {
    vec2 q = p * (1. / 32.);
    float v = texture2D(uNoise, q).r * .5;
    v += texture2D(uNoise, q * 2.03 + vec2(.37, .11)).g * .27;
    v += texture2D(uNoise, q * 4.11 + vec2(.13, .71)).r * .15;
    v += texture2D(uNoise, q * 8.27 + vec2(.59, .29)).g * .08;
    return v;
  }
  float ridge(vec2 p) { return 1. - abs(fbm(p) * 2. - 1.); }
`;
