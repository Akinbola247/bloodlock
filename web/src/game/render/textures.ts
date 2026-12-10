import * as THREE from "three";

/**
 * Procedural textures, drawn on canvas at boot so the arena ships with zero image downloads.
 * Every "set" returns PBR maps that line up (albedo / normal / roughness / emissive).
 */

/** Small seeded PRNG so the arena looks the same on every load (and in every screenshot). */
export function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function canvas(w: number, h = w) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return { c, g: c.getContext("2d", { willReadFrequently: true })! };
}

export function tex(c: HTMLCanvasElement, srgb: boolean, repeat = false) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}

/** Height (red channel of a greyscale canvas) → tangent-space normal map. */
export function heightToNormal(src: HTMLCanvasElement, strength: number, wrap: boolean) {
  const w = src.width,
    h = src.height;
  const hd = src.getContext("2d")!.getImageData(0, 0, w, h).data;
  const { c, g } = canvas(w, h);
  const out = g.createImageData(w, h);
  const o = out.data;
  const at = (x: number, y: number) => {
    if (wrap) {
      x = (x + w) % w;
      y = (y + h) % h;
    } else {
      x = Math.min(w - 1, Math.max(0, x));
      y = Math.min(h - 1, Math.max(0, y));
    }
    return hd[(y * w + x) * 4] / 255;
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * strength;
      const dy = (at(x, y + 1) - at(x, y - 1)) * strength;
      const inv = 1 / Math.sqrt(dx * dx + dy * dy + 1);
      const i = (y * w + x) * 4;
      o[i] = (-dx * inv * 0.5 + 0.5) * 255;
      o[i + 1] = (dy * inv * 0.5 + 0.5) * 255;
      o[i + 2] = (inv * 0.5 + 0.5) * 255;
      o[i + 3] = 255;
    }
  }
  g.putImageData(out, 0, 0);
  return c;
}

/** Per-pixel grit on top of whatever is already in the canvas (cheap hash noise, two scales). */
export function grit(g: CanvasRenderingContext2D, w: number, h: number, amount: number, r: () => number) {
  const img = g.getImageData(0, 0, w, h);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (r() - 0.5) * amount;
    d[i] = Math.max(0, Math.min(255, d[i] + n));
    d[i + 1] = Math.max(0, Math.min(255, d[i + 1] + n));
    d[i + 2] = Math.max(0, Math.min(255, d[i + 2] + n));
  }
  g.putImageData(img, 0, 0);
}

export function blobs(g: CanvasRenderingContext2D, size: number, n: number, colors: string[], maxR: number, alpha: number, r: () => number, wrap = true) {
  for (let i = 0; i < n; i++) {
    g.fillStyle = colors[i % colors.length];
    g.globalAlpha = r() * alpha;
    const rad = (0.2 + r() * 0.8) * maxR * size;
    const x = r() * size,
      y = r() * size;
    const offs = wrap ? [-size, 0, size] : [0];
    for (const ox of offs)
      for (const oy of offs) {
        g.beginPath();
        g.arc(x + ox, y + oy, rad, 0, Math.PI * 2);
        g.fill();
      }
  }
  g.globalAlpha = 1;
}

export function crack(g: CanvasRenderingContext2D, x: number, y: number, len: number, step: number, r: () => number, branch = 2) {
  let a = r() * Math.PI * 2;
  g.beginPath();
  g.moveTo(x, y);
  for (let k = 0; k < len; k++) {
    a += (r() - 0.5) * 1.1;
    x += Math.cos(a) * step;
    y += Math.sin(a) * step;
    g.lineTo(x, y);
    if (branch > 0 && r() < 0.12) {
      g.stroke();
      crack(g, x, y, Math.floor(len * 0.5), step * 0.8, r, branch - 1);
      g.beginPath();
      g.moveTo(x, y);
    }
  }
  g.stroke();
}

export interface PbrSet {
  map: THREE.Texture;
  normalMap: THREE.Texture;
  roughnessMap: THREE.Texture;
  emissiveMap?: THREE.Texture;
}

/**
 * The arena floor: concentric rings of worn flagstones around a central seal, with lava bleeding
 * through the cracks (emissive). Laid out for a disc's planar UVs (0..1 across the diameter).
 */
export function flagstoneFloor(size: number): PbrSet {
  const r = rng(1337);
  const col = canvas(size);
  const hgt = canvas(size);
  const rough = canvas(size);
  const emi = canvas(size);
  const C = size / 2;
  col.g.fillStyle = "#120c0b";
  col.g.fillRect(0, 0, size, size);
  hgt.g.fillStyle = "#000";
  hgt.g.fillRect(0, 0, size, size);
  rough.g.fillStyle = "#f0f0f0";
  rough.g.fillRect(0, 0, size, size);
  emi.g.fillStyle = "#000";
  emi.g.fillRect(0, 0, size, size);

  const gap = size * 0.0035;
  const stoneTones = ["#3a302c", "#332a27", "#2c2422", "#41352f", "#2a2120", "#372d2b"];
  // ring radii (as a fraction of the half-size); the centre is one round seal stone
  const rings = [0, 0.11, 0.2, 0.3, 0.405, 0.5, 0.6, 0.71];
  const sector = (g: CanvasRenderingContext2D, r0: number, r1: number, a0: number, a1: number) => {
    g.beginPath();
    g.arc(C, C, r1, a0, a1);
    if (r0 > 0) g.arc(C, C, r0, a1, a0, true);
    else g.lineTo(C, C);
    g.closePath();
  };
  for (let k = 0; k < rings.length; k++) {
    const r0 = rings[k] * size,
      r1 = (k + 1 < rings.length ? rings[k + 1] : 0.75) * size;
    if (k === 0) {
      // the central seal
      for (const [cg, fill] of [
        [col.g, "#3a2f2b"],
        [hgt.g, "#c8c8c8"],
        [rough.g, "#b0b0b0"],
      ] as const) {
        cg.fillStyle = fill;
        cg.beginPath();
        cg.arc(C, C, r1 - gap, 0, Math.PI * 2);
        cg.fill();
      }
      continue;
    }
    const n = Math.max(6, Math.round((Math.PI * 2 * (r0 + r1)) / 2 / (size * 0.085)));
    const phase = r() * Math.PI * 2;
    for (let i = 0; i < n; i++) {
      const a0 = phase + (i / n) * Math.PI * 2 + (r() - 0.5) * 0.04;
      const a1 = phase + ((i + 1) / n) * Math.PI * 2 + (r() - 0.5) * 0.04;
      const ag = gap / ((r0 + r1) / 2);
      const tone = stoneTones[Math.floor(r() * stoneTones.length)];
      const h = 150 + r() * 90; // some stones sit proud, some have sunk
      col.g.fillStyle = tone;
      sector(col.g, r0 + gap, r1 - gap, a0 + ag, a1 - ag);
      col.g.fill();
      hgt.g.fillStyle = `rgb(${h},${h},${h})`;
      sector(hgt.g, r0 + gap, r1 - gap, a0 + ag, a1 - ag);
      hgt.g.fill();
      const rv = 170 + r() * 70;
      rough.g.fillStyle = `rgb(${rv},${rv},${rv})`;
      sector(rough.g, r0 + gap, r1 - gap, a0 + ag, a1 - ag);
      rough.g.fill();
    }
  }
  // wear: soft blobs of soot and dust on the albedo, polished (less rough) where feet go
  blobs(col.g, size, 900, ["#1a1211", "#4a3d36", "#0c0808", "#5a3424"], 0.03, 0.28, r, false);
  const ctr = rough.g.createRadialGradient(C, C, 0, C, C, size * 0.4);
  ctr.addColorStop(0, "rgba(60,60,60,0.55)");
  ctr.addColorStop(1, "rgba(60,60,60,0)");
  rough.g.fillStyle = ctr;
  rough.g.fillRect(0, 0, size, size);

  // engraved lock-seal rings in the centre stone and around the fighting circle
  for (const [rad, w] of [
    [0.09, 0.006],
    [0.075, 0.002],
    [0.405, 0.004],
  ] as const) {
    hgt.g.strokeStyle = "#202020";
    hgt.g.lineWidth = size * w;
    hgt.g.beginPath();
    hgt.g.arc(C, C, rad * size, 0, Math.PI * 2);
    hgt.g.stroke();
    col.g.strokeStyle = "rgba(10,6,6,0.8)";
    col.g.lineWidth = size * w;
    col.g.beginPath();
    col.g.arc(C, C, rad * size, 0, Math.PI * 2);
    col.g.stroke();
  }

  // cracks: dark in albedo/height, and many of them glow with the lava underneath
  for (let i = 0; i < 28; i++) {
    const a = r() * Math.PI * 2,
      d = (0.12 + r() * 0.6) * C;
    const x = C + Math.cos(a) * d,
      y = C + Math.sin(a) * d;
    const len = 10 + Math.floor(r() * 26);
    const step = size * 0.006;
    const hot = r() < 0.45;
    const lr = rng(i * 77 + 5);
    hgt.g.strokeStyle = "#000";
    hgt.g.lineWidth = size * 0.0035;
    crack(hgt.g, x, y, len, step, lr);
    const lr2 = rng(i * 77 + 5);
    col.g.strokeStyle = "#070404";
    col.g.lineWidth = size * 0.003;
    crack(col.g, x, y, len, step, lr2);
    if (hot) {
      const lr3 = rng(i * 77 + 5);
      emi.g.strokeStyle = "#ff5a14";
      emi.g.shadowColor = "#ff3a00";
      emi.g.shadowBlur = size * 0.006;
      emi.g.lineWidth = size * 0.0016;
      crack(emi.g, x, y, len, step, lr3);
      const lr4 = rng(i * 77 + 5);
      emi.g.shadowBlur = 0;
      emi.g.strokeStyle = "#ffb060";
      emi.g.lineWidth = size * 0.0006;
      crack(emi.g, x, y, len, step, lr4);
    }
  }
  // lava also seeps up through the outermost mortar joints
  emi.g.globalCompositeOperation = "lighter";
  const rim = emi.g.createRadialGradient(C, C, size * 0.66, C, C, size * 0.75);
  rim.addColorStop(0, "rgba(255,70,10,0)");
  rim.addColorStop(1, "rgba(255,70,10,0.3)");
  emi.g.fillStyle = rim;
  emi.g.fillRect(0, 0, size, size);
  emi.g.globalCompositeOperation = "source-over";

  grit(col.g, size, size, 18, r);
  grit(hgt.g, size, size, 26, r);
  const normal = heightToNormal(hgt.c, size / 256, false);
  return { map: tex(col.c, true), normalMap: tex(normal, false), roughnessMap: tex(rough.c, false), emissiveMap: tex(emi.c, true) };
}

/** Tileable weathered stone for columns, walls and the dais skirt. */
export function rockSet(size: number, seed = 7, tone: [string, string[]] = ["#2b2423", ["#3d3331", "#1a1414", "#463a35", "#231c1b"]]): PbrSet {
  const r = rng(seed);
  const col = canvas(size);
  const hgt = canvas(size);
  col.g.fillStyle = tone[0];
  col.g.fillRect(0, 0, size, size);
  hgt.g.fillStyle = "#808080";
  hgt.g.fillRect(0, 0, size, size);
  blobs(col.g, size, 700, tone[1], 0.05, 0.35, r);
  blobs(hgt.g, size, 500, ["#a0a0a0", "#5a5a5a", "#b8b8b8", "#404040"], 0.06, 0.4, r);
  // horizontal strata / block courses
  for (let y = 0; y < size; y += size / 4) {
    const yy = y + (r() - 0.5) * size * 0.02;
    hgt.g.fillStyle = "#1c1c1c";
    hgt.g.fillRect(0, yy, size, size * 0.008);
    col.g.fillStyle = "rgba(8,5,5,0.7)";
    col.g.fillRect(0, yy, size, size * 0.006);
  }
  hgt.g.lineWidth = size * 0.004;
  col.g.lineWidth = size * 0.003;
  for (let i = 0; i < 18; i++) {
    const x = r() * size,
      y = r() * size,
      s = i * 31 + seed;
    hgt.g.strokeStyle = "#101010";
    crack(hgt.g, x, y, 14, size * 0.01, rng(s));
    col.g.strokeStyle = "rgba(6,4,4,0.85)";
    crack(col.g, x, y, 14, size * 0.01, rng(s));
  }
  // soot streaks running down from the top
  for (let i = 0; i < 40; i++) {
    const x = r() * size;
    const gr = col.g.createLinearGradient(0, 0, 0, size * (0.2 + r() * 0.6));
    gr.addColorStop(0, "rgba(0,0,0,0.35)");
    gr.addColorStop(1, "rgba(0,0,0,0)");
    col.g.fillStyle = gr;
    col.g.fillRect(x, 0, size * (0.005 + r() * 0.02), size);
  }
  grit(col.g, size, size, 22, r);
  grit(hgt.g, size, size, 40, r);
  const rough = canvas(size);
  rough.g.drawImage(hgt.c, 0, 0);
  rough.g.globalCompositeOperation = "difference";
  rough.g.fillStyle = "#ffffff";
  rough.g.fillRect(0, 0, size, size);
  rough.g.globalCompositeOperation = "source-over";
  rough.g.fillStyle = "rgba(255,255,255,0.65)";
  rough.g.fillRect(0, 0, size, size);
  const normal = heightToNormal(hgt.c, size / 200, true);
  return { map: tex(col.c, true, true), normalMap: tex(normal, false, true), roughnessMap: tex(rough.c, false, true) };
}

/** Additive rune circle laid on the floor around the fighting zone. */
export function runeCircle(size: number) {
  const r = rng(99);
  const { c, g } = canvas(size);
  const C = size / 2;
  g.strokeStyle = "#fff";
  g.fillStyle = "#fff";
  g.shadowColor = "#fff";
  g.shadowBlur = size * 0.006;
  const ring = (rad: number, w: number, a = 1) => {
    g.globalAlpha = a;
    g.lineWidth = w * size;
    g.beginPath();
    g.arc(C, C, rad * C, 0, Math.PI * 2);
    g.stroke();
  };
  ring(0.985, 0.004);
  ring(0.94, 0.0015, 0.7);
  ring(0.83, 0.0015, 0.7);
  // glyph band between 0.84 and 0.93
  const n = 56;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    g.save();
    g.translate(C + Math.cos(a) * C * 0.885, C + Math.sin(a) * C * 0.885);
    g.rotate(a + Math.PI / 2);
    g.globalAlpha = 0.65 + r() * 0.35;
    g.lineWidth = size * 0.0022;
    const s = size * 0.018;
    g.beginPath();
    // angular runes made of 2-4 strokes on a 3x3 grid
    const pts = () => [(Math.floor(r() * 3) - 1) * s, (Math.floor(r() * 3) - 1) * s] as const;
    const k = 2 + Math.floor(r() * 3);
    for (let j = 0; j < k; j++) {
      const [x0, y0] = pts();
      const [x1, y1] = pts();
      g.moveTo(x0, y0);
      g.lineTo(x1, y1);
    }
    g.stroke();
    g.restore();
  }
  // tick marks
  for (let i = 0; i < 120; i++) {
    const a = (i / 120) * Math.PI * 2;
    const l = i % 10 === 0 ? 0.05 : 0.02;
    g.globalAlpha = i % 10 === 0 ? 1 : 0.5;
    g.lineWidth = size * 0.0018;
    g.beginPath();
    g.moveTo(C + Math.cos(a) * C * 0.83, C + Math.sin(a) * C * 0.83);
    g.lineTo(C + Math.cos(a) * C * (0.83 - l), C + Math.sin(a) * C * (0.83 - l));
    g.stroke();
  }
  return tex(c, true);
}

/** Soft radial sprite (glows, contact shadows, ember dots). */
export function radial(size: number, stops: [number, string][]) {
  const { c, g } = canvas(size);
  const gr = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  for (const [o, s] of stops) gr.addColorStop(o, s);
  g.fillStyle = gr;
  g.fillRect(0, 0, size, size);
  return tex(c, true);
}

/** War banner: dyed cloth, gold trim, the BLOODLOCK padlock sigil, a torn hem (alpha). */
export function bannerTex(w: number, h: number, cloth: string, trim: string, seed: number) {
  const r = rng(seed);
  const { c, g } = canvas(w, h);
  g.fillStyle = cloth;
  g.fillRect(0, 0, w, h);
  // weave + dye variation
  blobs(g, Math.max(w, h), 260, ["rgba(0,0,0,0.6)", "rgba(255,255,255,0.12)"], 0.05, 0.3, r, false);
  for (let y = 0; y < h; y += 3) {
    g.fillStyle = `rgba(0,0,0,${0.05 + r() * 0.06})`;
    g.fillRect(0, y, w, 1);
  }
  // darker toward the bottom (soot, blood)
  const dg = g.createLinearGradient(0, h * 0.5, 0, h);
  dg.addColorStop(0, "rgba(0,0,0,0)");
  dg.addColorStop(1, "rgba(10,0,0,0.65)");
  g.fillStyle = dg;
  g.fillRect(0, 0, w, h);
  // trim
  g.strokeStyle = trim;
  g.lineWidth = w * 0.035;
  g.strokeRect(w * 0.07, h * 0.03, w * 0.86, h * 0.8);
  g.lineWidth = w * 0.012;
  g.strokeRect(w * 0.12, h * 0.05, w * 0.76, h * 0.76);
  // padlock sigil
  const cx = w / 2,
    cy = h * 0.38,
    s = w * 0.22;
  g.fillStyle = trim;
  g.strokeStyle = trim;
  g.lineWidth = s * 0.28;
  g.beginPath();
  g.arc(cx, cy - s * 0.35, s * 0.62, Math.PI, 0);
  g.stroke();
  g.fillRect(cx - s, cy - s * 0.35, s * 2, s * 1.6);
  g.fillStyle = cloth;
  g.beginPath();
  g.arc(cx, cy + s * 0.25, s * 0.26, 0, Math.PI * 2);
  g.fill();
  g.fillRect(cx - s * 0.1, cy + s * 0.25, s * 0.2, s * 0.6);
  // chevrons under the sigil
  g.strokeStyle = trim;
  g.lineWidth = w * 0.03;
  for (let k = 0; k < 3; k++) {
    const y = h * (0.6 + k * 0.06);
    g.beginPath();
    g.moveTo(w * 0.25, y);
    g.lineTo(w / 2, y + h * 0.035);
    g.lineTo(w * 0.75, y);
    g.stroke();
  }
  // torn swallow-tail hem → alpha
  g.globalCompositeOperation = "destination-out";
  g.beginPath();
  g.moveTo(0, h);
  let x = 0;
  const base = h * 0.86;
  g.lineTo(0, base + r() * h * 0.05);
  while (x < w) {
    x += w * (0.04 + r() * 0.06);
    const mid = Math.abs(x / w - 0.5) * 2; // swallow tail: deeper cut in the middle
    g.lineTo(Math.min(x, w), base + h * 0.1 * mid + r() * h * 0.04);
  }
  g.lineTo(w, h);
  g.closePath();
  g.fill();
  // moth holes
  for (let i = 0; i < 7; i++) {
    g.beginPath();
    g.arc(r() * w, h * (0.1 + r() * 0.75), w * (0.005 + r() * 0.02), 0, Math.PI * 2);
    g.fill();
  }
  g.globalCompositeOperation = "source-over";
  return tex(c, true);
}

/**
 * A matte-painting layer: a jagged ridge of ruined spires and cliffs as a silhouette with a lava-lit
 * underside and a thin rim on top. Drawn wide; mapped onto a big curved card in the far background.
 */
export function ridgeMatte(w: number, h: number, seed: number, body: string, glow: string, rimCol: string, spires: number) {
  const r = rng(seed);
  const { c, g } = canvas(w, h);
  const pts: [number, number][] = [];
  let y = h * (0.45 + r() * 0.1);
  for (let x = 0; x <= w; x += w / 160) {
    y += (r() - 0.5) * h * 0.05;
    y = Math.min(h * 0.7, Math.max(h * 0.3, y));
    pts.push([x, y]);
  }
  // spires: ruined towers punching up out of the ridge
  for (let i = 0; i < spires; i++) {
    const at = Math.floor(r() * pts.length);
    const tw = 2 + Math.floor(r() * 4);
    const top = h * (0.05 + r() * 0.25);
    for (let k = -tw; k <= tw; k++) {
      const p = pts[at + k];
      if (!p) continue;
      const f = 1 - Math.abs(k) / (tw + 1);
      p[1] = Math.min(p[1], top + (1 - f) * h * 0.25 + (r() - 0.5) * h * 0.03);
    }
  }
  g.beginPath();
  g.moveTo(0, h);
  for (const [x, yy] of pts) g.lineTo(x, yy);
  g.lineTo(w, h);
  g.closePath();
  const grd = g.createLinearGradient(0, 0, 0, h);
  grd.addColorStop(0, body);
  grd.addColorStop(0.62, body);
  grd.addColorStop(1, glow);
  g.fillStyle = grd;
  g.fill();
  // windows / embers in the towers
  g.globalCompositeOperation = "source-atop";
  for (let i = 0; i < 70; i++) {
    g.fillStyle = `rgba(255,${80 + r() * 80},30,${0.2 + r() * 0.5})`;
    g.fillRect(r() * w, h * (0.25 + r() * 0.5), w * 0.0015, h * 0.008);
  }
  g.globalCompositeOperation = "source-over";
  // rim light along the silhouette
  g.strokeStyle = rimCol;
  g.lineWidth = h * 0.004;
  g.beginPath();
  for (const [x, yy] of pts) g.lineTo(x, yy + h * 0.002);
  g.stroke();
  const t = tex(c, true);
  t.anisotropy = 4;
  return t;
}
