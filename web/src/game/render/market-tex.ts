import { blobs, canvas, crack, grit, heightToNormal, rng, tex, type PbrSet } from "./textures";

/**
 * Procedural canvas textures for RUST MARKET (a Lagos night market after the rain). Like the Pit, nothing
 * is downloaded: asphalt with puddles, rusted corrugated iron, painted facades with burglar bars, hand-painted
 * signboards, neon tubes, the yellow danfo livery and a city skyline.
 */

const DISPLAY = `"Anton", Impact, "Arial Narrow", sans-serif`;

/** Wet asphalt: aggregate, tar seams, oil stains; puddles are glossy (low roughness) and a little darker. */
export function asphaltSet(size: number, seed = 5): PbrSet {
  const r = rng(seed);
  const alb = canvas(size);
  const hgt = canvas(size);
  const rgh = canvas(size);
  // albedo base + aggregate
  alb.g.fillStyle = "#2a2a2d";
  alb.g.fillRect(0, 0, size, size);
  blobs(alb.g, size, 140, ["#1d1d20", "#37363a", "#2f2b29", "#232427"], 0.09, 0.6, r);
  for (let i = 0; i < size * size * 0.06; i++) {
    const v = 40 + r() * 70;
    alb.g.fillStyle = `rgba(${v},${v * 0.98},${v * 0.95},${0.25 + r() * 0.5})`;
    alb.g.fillRect(r() * size, r() * size, 1 + r() * 1.6, 1 + r() * 1.6);
  }
  // oil stains (rainbow-dark, soft)
  for (let i = 0; i < 10; i++) {
    const x = r() * size,
      y = r() * size,
      rad = size * (0.02 + r() * 0.06);
    const gr = alb.g.createRadialGradient(x, y, 0, x, y, rad);
    gr.addColorStop(0, "rgba(8,8,10,0.75)");
    gr.addColorStop(1, "rgba(8,8,10,0)");
    alb.g.fillStyle = gr;
    alb.g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }
  grit(alb.g, size, size, 18, r);
  // height: grit + cracks + patched tar seams
  hgt.g.fillStyle = "#808080";
  hgt.g.fillRect(0, 0, size, size);
  for (let i = 0; i < size * size * 0.08; i++) {
    const v = 100 + r() * 120;
    hgt.g.fillStyle = `rgb(${v},${v},${v})`;
    hgt.g.fillRect(r() * size, r() * size, 1 + r() * 2, 1 + r() * 2);
  }
  hgt.g.strokeStyle = "#202020";
  hgt.g.lineWidth = Math.max(1, size / 400);
  alb.g.strokeStyle = "rgba(10,10,12,0.8)";
  alb.g.lineWidth = Math.max(1, size / 380);
  for (let i = 0; i < 9; i++) {
    const x = r() * size,
      y = r() * size;
    const s = rng(seed * 31 + i);
    crack(hgt.g, x, y, 26, size / 90, s);
    crack(alb.g, x, y, 26, size / 90, rng(seed * 31 + i));
  }
  // tar seams (straight-ish, darker, smooth)
  for (let i = 0; i < 3; i++) {
    const y0 = r() * size;
    alb.g.strokeStyle = "rgba(12,12,14,0.85)";
    alb.g.lineWidth = size * 0.012;
    alb.g.beginPath();
    alb.g.moveTo(0, y0);
    for (let x = 0; x <= size; x += size / 16) alb.g.lineTo(x, y0 + (r() - 0.5) * size * 0.02);
    alb.g.stroke();
  }
  // roughness: rough asphalt, glossy puddles (soft-edged blobs)
  rgh.g.fillStyle = "rgb(150,150,150)";
  rgh.g.fillRect(0, 0, size, size);
  blobs(rgh.g, size, 60, ["rgb(105,105,105)", "rgb(200,200,200)"], 0.08, 0.5, r);
  const puddles: [number, number, number][] = [];
  for (let i = 0; i < 5; i++) puddles.push([r() * size, r() * size, size * (0.03 + r() * 0.05)]);
  for (const [x, y, rad] of puddles) {
    for (const ox of [-size, 0, size])
      for (const oy of [-size, 0, size]) {
        for (let k = 0; k < 6; k++) {
          // each puddle is a few overlapping squashed blobs
          const px = x + ox + (r() - 0.5) * rad,
            py = y + oy + (r() - 0.5) * rad * 0.6;
          const pr = rad * (0.5 + r() * 0.6);
          const gr = rgh.g.createRadialGradient(px, py, pr * 0.55, px, py, pr);
          gr.addColorStop(0, "rgba(45,45,45,1)");
          gr.addColorStop(1, "rgba(45,45,45,0)");
          rgh.g.fillStyle = gr;
          rgh.g.save();
          rgh.g.translate(px, py);
          rgh.g.scale(1.6, 1);
          rgh.g.translate(-px, -py);
          rgh.g.fillRect(px - pr, py - pr, pr * 2, pr * 2);
          rgh.g.restore();
          // the water darkens the asphalt and flattens its relief
          alb.g.save();
          alb.g.globalAlpha = 0.12;
          alb.g.translate(px, py);
          alb.g.scale(1.6, 1);
          alb.g.translate(-px, -py);
          const ag = alb.g.createRadialGradient(px, py, pr * 0.5, px, py, pr);
          ag.addColorStop(0, "rgba(6,7,9,1)");
          ag.addColorStop(1, "rgba(6,7,9,0)");
          alb.g.fillStyle = ag;
          alb.g.fillRect(px - pr, py - pr, pr * 2, pr * 2);
          alb.g.restore();
          hgt.g.save();
          hgt.g.translate(px, py);
          hgt.g.scale(1.6, 1);
          hgt.g.translate(-px, -py);
          const hg = hgt.g.createRadialGradient(px, py, pr * 0.5, px, py, pr);
          hg.addColorStop(0, "rgba(128,128,128,0.95)");
          hg.addColorStop(1, "rgba(128,128,128,0)");
          hgt.g.fillStyle = hg;
          hgt.g.fillRect(px - pr, py - pr, pr * 2, pr * 2);
          hgt.g.restore();
        }
      }
  }
  return {
    map: tex(alb.c, true, true),
    normalMap: tex(heightToNormal(hgt.c, 2.2, true), false, true),
    roughnessMap: tex(rgh.c, false, true),
  };
}

/** Corrugated iron roofing: galvanised grey eaten by rust, drip streaks; the ribs live in the normal map. */
export function corrugatedSet(w: number, h: number, seed: number): PbrSet {
  const r = rng(seed);
  const alb = canvas(w, h);
  const hgt = canvas(w, h);
  const rgh = canvas(w, h);
  alb.g.fillStyle = "#6b6662";
  alb.g.fillRect(0, 0, w, h);
  blobs(alb.g, Math.max(w, h), 90, ["#7a3a1a", "#5a2a14", "#9a4e22", "#3e2216", "#8a7f78"], 0.12, 0.85, r, false);
  // drip streaks down the slope
  for (let i = 0; i < 160; i++) {
    const x = r() * w,
      y = r() * h * 0.6;
    const len = h * (0.15 + r() * 0.5);
    const gr = alb.g.createLinearGradient(0, y, 0, y + len);
    gr.addColorStop(0, `rgba(${110 + r() * 60},${45 + r() * 20},${15},${0.35 + r() * 0.3})`);
    gr.addColorStop(1, "rgba(80,30,10,0)");
    alb.g.fillStyle = gr;
    alb.g.fillRect(x, y, 1 + r() * 3, len);
  }
  grit(alb.g, w, h, 26, r);
  // ribs: a sine across x
  const ribs = 14;
  const img = hgt.g.createImageData(w, h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const v = 128 + 110 * Math.sin((x / w) * ribs * Math.PI * 2);
      const i = (y * w + x) * 4;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
      img.data[i + 3] = 255;
    }
  hgt.g.putImageData(img, 0, 0);
  // rust is rougher than the zinc
  const ad = alb.g.getImageData(0, 0, w, h).data;
  const rimg = rgh.g.createImageData(w, h);
  for (let i = 0; i < ad.length; i += 4) {
    const rust = Math.max(0, (ad[i] - ad[i + 2]) / 120);
    const v = 120 + rust * 120 + (r() - 0.5) * 20;
    rimg.data[i] = rimg.data[i + 1] = rimg.data[i + 2] = Math.min(255, v);
    rimg.data[i + 3] = 255;
  }
  rgh.g.putImageData(rimg, 0, 0);
  return { map: tex(alb.c, true, true), normalMap: tex(heightToNormal(hgt.c, 3, true), false, true), roughnessMap: tex(rgh.c, false, true) };
}

/** Several facades side by side in one atlas (one material, one draw call for every building front). */
export function facadeAtlas(w: number, h: number, specs: { paint: string; floors: number; cols: number; seed: number }[]) {
  const a = canvas(w, h);
  const e = canvas(w, h);
  const sw = w / specs.length;
  specs.forEach((s, i) => {
    const f = facadeCanvas(Math.round(sw), h, s.seed, s.paint, s.floors, s.cols);
    a.g.drawImage(f.a, i * sw, 0);
    e.g.drawImage(f.e, i * sw, 0);
  });
  return { map: tex(a.c, true), emissiveMap: tex(e.c, true) };
}

/**
 * A painted concrete facade: floors of windows behind burglar bars, some lit (warm bulbs, cold tube lights,
 * a TV's blue), AC units, rain stains running down from every sill. Returns albedo + emissive.
 */
export function facadeCanvas(w: number, h: number, seed: number, paint: string, floors: number, cols: number) {
  const r = rng(seed);
  const a = canvas(w, h);
  const e = canvas(w, h);
  a.g.fillStyle = paint;
  a.g.fillRect(0, 0, w, h);
  blobs(a.g, Math.max(w, h), 80, ["rgba(0,0,0,0.5)", "rgba(255,255,255,0.15)", "rgba(60,40,20,0.4)"], 0.1, 0.4, r, false);
  e.g.fillStyle = "#000";
  e.g.fillRect(0, 0, w, h);
  const fh = h / floors,
    cw = w / cols;
  // floor bands
  for (let f = 1; f < floors; f++) {
    a.g.fillStyle = "rgba(0,0,0,0.35)";
    a.g.fillRect(0, f * fh - fh * 0.04, w, fh * 0.06);
  }
  for (let f = 0; f < floors; f++)
    for (let c = 0; c < cols; c++) {
      const x = c * cw + cw * 0.2,
        y = f * fh + fh * 0.22,
        ww = cw * 0.6,
        wh = fh * 0.5;
      const shop = f === floors - 1; // ground floor: shutters
      if (shop) {
        // rolling shutter, half open on some, light spilling out
        const open = r() < 0.5 ? r() * 0.6 : 0;
        a.g.fillStyle = "#3d3a38";
        a.g.fillRect(c * cw + cw * 0.05, f * fh + fh * 0.15, cw * 0.9, fh * 0.85);
        for (let k = 0; k < 18; k++) {
          a.g.fillStyle = k % 2 ? "rgba(0,0,0,0.3)" : "rgba(255,255,255,0.06)";
          a.g.fillRect(c * cw + cw * 0.05, f * fh + fh * 0.15 + k * fh * 0.047, cw * 0.9, fh * 0.02);
        }
        if (open) {
          const oy = f * fh + fh * (1 - open * 0.85);
          a.g.fillStyle = "#e8c690";
          a.g.fillRect(c * cw + cw * 0.05, oy, cw * 0.9, f * fh + fh - oy);
          e.g.fillStyle = r() < 0.5 ? "#ffcf8a" : "#cfe8ff";
          e.g.fillRect(c * cw + cw * 0.05, oy, cw * 0.9, f * fh + fh - oy);
        }
        continue;
      }
      // sill + rain stain
      const sg = a.g.createLinearGradient(0, y + wh, 0, y + wh + fh * 0.6);
      sg.addColorStop(0, "rgba(20,14,10,0.55)");
      sg.addColorStop(1, "rgba(20,14,10,0)");
      a.g.fillStyle = sg;
      a.g.fillRect(x + ww * 0.1, y + wh, ww * 0.8, fh * 0.6);
      a.g.fillStyle = "rgba(220,220,215,0.5)";
      a.g.fillRect(x - ww * 0.05, y + wh, ww * 1.1, fh * 0.04);
      const lit = r();
      const glass = lit < 0.42 ? (lit < 0.2 ? "#ffd08a" : lit < 0.34 ? "#d8ecff" : "#6f8cff") : "#0d0f14";
      a.g.fillStyle = lit < 0.42 ? glass : "#101318";
      a.g.fillRect(x, y, ww, wh);
      if (lit < 0.42) {
        e.g.fillStyle = glass;
        e.g.globalAlpha = 0.55 + r() * 0.45;
        e.g.fillRect(x, y, ww, wh);
        // curtain half-drawn
        if (r() < 0.6) {
          const cc = ["#7a1d2a", "#1d4a7a", "#6a5a1d", "#2a6a3a"][Math.floor(r() * 4)];
          const cwid = ww * (0.3 + r() * 0.4);
          a.g.fillStyle = cc;
          a.g.fillRect(x, y, cwid, wh);
          e.g.fillStyle = cc;
          e.g.globalAlpha = 0.35;
          e.g.fillRect(x, y, cwid, wh);
        }
        e.g.globalAlpha = 1;
      }
      // burglar bars
      a.g.strokeStyle = "#1a1715";
      e.g.strokeStyle = "#000";
      for (const g of [a.g, e.g]) {
        g.lineWidth = Math.max(1.5, ww * 0.025);
        for (let k = 1; k < 6; k++) {
          g.beginPath();
          g.moveTo(x + (ww * k) / 6, y);
          g.lineTo(x + (ww * k) / 6, y + wh);
          g.stroke();
        }
        g.beginPath();
        g.moveTo(x, y + wh * 0.5);
        g.lineTo(x + ww, y + wh * 0.5);
        g.stroke();
        g.strokeRect(x, y, ww, wh);
      }
      // AC unit under some windows
      if (r() < 0.25) {
        a.g.fillStyle = "#c9c6bf";
        a.g.fillRect(x + ww * 0.55, y + wh + fh * 0.06, ww * 0.4, fh * 0.16);
        a.g.fillStyle = "rgba(0,0,0,0.4)";
        for (let k = 0; k < 4; k++) a.g.fillRect(x + ww * 0.58, y + wh + fh * (0.08 + k * 0.035), ww * 0.34, fh * 0.012);
      }
    }
  grit(a.g, w, h, 14, r);
  return { a: a.c, e: e.c };
}

/** A hand-painted wooden signboard: flat colour, a border, big lettering and a small line under it. */
export function signTex(w: number, h: number, bg: string, fg: string, text: string, sub: string, seed: number) {
  const r = rng(seed);
  const { c, g } = canvas(w, h);
  g.fillStyle = bg;
  g.fillRect(0, 0, w, h);
  blobs(g, Math.max(w, h), 40, ["rgba(0,0,0,0.35)", "rgba(255,255,255,0.12)"], 0.15, 0.35, r, false);
  g.strokeStyle = fg;
  g.lineWidth = h * 0.05;
  g.strokeRect(h * 0.06, h * 0.06, w - h * 0.12, h - h * 0.12);
  g.fillStyle = fg;
  g.textAlign = "center";
  g.textBaseline = "middle";
  let fs = h * 0.46;
  g.font = `${fs}px ${DISPLAY}`;
  while (g.measureText(text).width > w * 0.86 && fs > 8) g.font = `${(fs -= 2)}px ${DISPLAY}`;
  g.fillText(text, w / 2, h * (sub ? 0.42 : 0.52));
  if (sub) {
    g.font = `600 ${h * 0.15}px Inter, Arial, sans-serif`;
    g.fillText(sub, w / 2, h * 0.76);
  }
  // weathering: paint flakes + rust bleeding from the nails
  g.globalCompositeOperation = "multiply";
  blobs(g, Math.max(w, h), 30, ["rgba(120,90,60,0.6)"], 0.05, 0.5, r, false);
  g.globalCompositeOperation = "source-over";
  for (const [nx, ny] of [
    [0.04, 0.1],
    [0.96, 0.1],
    [0.04, 0.9],
    [0.96, 0.9],
  ]) {
    const gr = g.createLinearGradient(0, ny * h, 0, ny * h + h * 0.3);
    gr.addColorStop(0, "rgba(90,40,10,0.7)");
    gr.addColorStop(1, "rgba(90,40,10,0)");
    g.fillStyle = gr;
    g.fillRect(nx * w - 2, ny * h, 4, h * 0.3);
  }
  grit(g, w, h, 16, r);
  return tex(c, true);
}

/** Neon tube lettering on black (drawn white-hot core + coloured glow), for an additive card. */
export function neonTex(w: number, h: number, text: string, color: string, frame = true) {
  const { c, g } = canvas(w, h);
  g.fillStyle = "#000";
  g.fillRect(0, 0, w, h);
  g.textAlign = "center";
  g.textBaseline = "middle";
  let fs = h * 0.62;
  g.font = `${fs}px ${DISPLAY}`;
  while (g.measureText(text).width > w * 0.84 && fs > 8) g.font = `${(fs -= 2)}px ${DISPLAY}`;
  const tube = (lw: number, col: string, blur: number) => {
    g.shadowColor = col;
    g.shadowBlur = blur;
    g.strokeStyle = col;
    g.lineWidth = lw;
    g.lineJoin = "round";
    g.strokeText(text, w / 2, h * 0.53);
    if (frame) {
      const m = h * 0.1;
      g.beginPath();
      g.roundRect(m, m, w - 2 * m, h - 2 * m, h * 0.12);
      g.stroke();
    }
  };
  tube(h * 0.05, color, h * 0.25);
  tube(h * 0.03, color, h * 0.08);
  tube(h * 0.012, "#ffffff", h * 0.02);
  g.shadowBlur = 0;
  return tex(c, true);
}

/** Beach-umbrella canvas: alternating gores (the cone's u goes round it). */
export function stripeTex(colors: string[], gores = 8) {
  const { c, g } = canvas(512, 64);
  for (let i = 0; i < gores; i++) {
    g.fillStyle = colors[i % colors.length];
    g.fillRect((i / gores) * 512, 0, 512 / gores + 1, 64);
  }
  const gr = g.createLinearGradient(0, 0, 0, 64);
  gr.addColorStop(0, "rgba(0,0,0,0)");
  gr.addColorStop(1, "rgba(0,0,0,0.35)");
  g.fillStyle = gr;
  g.fillRect(0, 0, 512, 64);
  grit(g, 512, 64, 14, rng(3));
  return tex(c, true);
}

/** Danfo livery: Lagos yellow, two black bands, a painted slogan, dirt along the sills. Wraps a box's sides. */
export function danfoTex(w: number, h: number) {
  const r = rng(77);
  const { c, g } = canvas(w, h);
  g.fillStyle = "#e9b415";
  g.fillRect(0, 0, w, h);
  blobs(g, w, 50, ["rgba(120,70,0,0.3)", "rgba(255,240,180,0.2)"], 0.05, 0.4, r, false);
  g.fillStyle = "#111";
  g.fillRect(0, h * 0.58, w, h * 0.055);
  g.fillRect(0, h * 0.68, w, h * 0.03);
  // windows band
  g.fillStyle = "#0b0d10";
  for (let k = 0; k < 6; k++) g.fillRect(w * (0.06 + k * 0.15), h * 0.12, w * 0.12, h * 0.36);
  g.fillStyle = "rgba(255,255,255,0.08)";
  for (let k = 0; k < 6; k++) g.fillRect(w * (0.06 + k * 0.15), h * 0.12, w * 0.04, h * 0.36);
  g.fillStyle = "#111";
  g.textAlign = "center";
  g.font = `${h * 0.12}px ${DISPLAY}`;
  g.fillText("NO FOOD FOR LAZY MAN", w * 0.5, h * 0.86);
  // mud along the bottom
  const mg = g.createLinearGradient(0, h * 0.75, 0, h);
  mg.addColorStop(0, "rgba(60,40,20,0)");
  mg.addColorStop(1, "rgba(50,30,15,0.85)");
  g.fillStyle = mg;
  g.fillRect(0, h * 0.75, w, h * 0.25);
  grit(g, w, h, 18, r);
  return tex(c, true);
}

/** The far city: tower blocks with lit windows, roof tanks and masts, sodium haze at the bottom. */
export function skylineMatte(w: number, h: number, seed: number, body: string, haze: string, density: number) {
  const r = rng(seed);
  const { c, g } = canvas(w, h);
  let x = 0;
  while (x < w) {
    const bw = w * (0.015 + r() * 0.04);
    const bh = h * (0.2 + r() * 0.55 * density);
    const top = h - bh;
    g.fillStyle = body;
    g.fillRect(x, top, bw, bh);
    // roof furniture: water tank, mast
    if (r() < 0.5) g.fillRect(x + bw * 0.2, top - h * 0.02, bw * 0.25, h * 0.02);
    if (r() < 0.18) g.fillRect(x + bw * 0.6, top - h * 0.08, Math.max(1, bw * 0.04), h * 0.08);
    // windows
    for (let wy = top + h * 0.02; wy < h - h * 0.03; wy += h * 0.022)
      for (let wx = x + bw * 0.12; wx < x + bw * 0.88; wx += bw * 0.14)
        if (r() < 0.28) {
          g.fillStyle = r() < 0.7 ? `rgba(255,${190 + r() * 50},${110 + r() * 60},${0.5 + r() * 0.5})` : `rgba(190,220,255,${0.5 + r() * 0.4})`;
          g.fillRect(wx, wy, bw * 0.06, h * 0.009);
        }
    x += bw + w * r() * 0.006;
  }
  const hg = g.createLinearGradient(0, h * 0.55, 0, h);
  hg.addColorStop(0, "rgba(0,0,0,0)");
  hg.addColorStop(1, haze);
  g.globalCompositeOperation = "source-atop";
  g.fillStyle = hg;
  g.fillRect(0, 0, w, h);
  g.globalCompositeOperation = "source-over";
  const t = tex(c, true);
  t.anisotropy = 4;
  return t;
}

/** A blue tarpaulin (the market's awnings), creased, with a frayed bottom edge. */
export function tarpTex(w: number, h: number, color: string, seed: number) {
  const r = rng(seed);
  const { c, g } = canvas(w, h);
  g.fillStyle = color;
  g.fillRect(0, 0, w, h);
  for (let i = 0; i < 26; i++) {
    g.strokeStyle = `rgba(${r() < 0.5 ? "0,0,0" : "255,255,255"},${0.08 + r() * 0.12})`;
    g.lineWidth = 1 + r() * 3;
    g.beginPath();
    g.moveTo(r() * w, r() * h);
    g.lineTo(r() * w, r() * h);
    g.stroke();
  }
  blobs(g, Math.max(w, h), 40, ["rgba(0,0,0,0.35)"], 0.1, 0.3, r, false);
  g.fillStyle = "rgba(230,230,230,0.9)";
  for (let k = 0; k < 6; k++) {
    g.beginPath();
    g.arc(w * (0.08 + k * 0.17), h * 0.04, w * 0.012, 0, Math.PI * 2);
    g.fill();
  }
  g.globalCompositeOperation = "destination-out";
  g.beginPath();
  g.moveTo(0, h);
  for (let x = 0; x <= w; x += w / 40) g.lineTo(x, h * (0.94 + r() * 0.05));
  g.lineTo(w, h);
  g.fill();
  g.globalCompositeOperation = "source-over";
  return tex(c, true);
}

/** A soft vertical streak, for the reflections of lights in the wet road. */
export function streakTex() {
  const { c, g } = canvas(64, 256);
  const gr = g.createLinearGradient(0, 0, 0, 256);
  gr.addColorStop(0, "rgba(255,255,255,0)");
  gr.addColorStop(0.15, "rgba(255,255,255,0.9)");
  gr.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = gr;
  g.fillRect(0, 0, 64, 256);
  g.globalCompositeOperation = "destination-in";
  const hg = g.createLinearGradient(0, 0, 64, 0);
  hg.addColorStop(0, "rgba(0,0,0,0)");
  hg.addColorStop(0.5, "rgba(0,0,0,1)");
  hg.addColorStop(1, "rgba(0,0,0,0)");
  g.fillStyle = hg;
  g.fillRect(0, 0, 64, 256);
  return tex(c, true);
}

