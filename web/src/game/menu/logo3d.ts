import * as THREE from "three";
import { Font } from "three/examples/jsm/loaders/FontLoader.js";
import { TextGeometry } from "three/examples/jsm/geometries/TextGeometry.js";
import antonJson from "./anton.typeface.json";

/**
 * The 3D brand pieces: the BLOODLOCK wordmark (Anton, extruded and bevelled, chrome "BLOOD" + red-hot
 * "LOCK"), the padlock crest and the studio medallion. Everything is lit mainly by a small studio
 * environment map (no extra lights), so the same meshes look right in the intro set and over the arena.
 */
export const font = new Font(antonJson as any);

let envCache: THREE.Texture | null = null;
/** a tiny photo-studio: white softboxes, a hot red rim and an ember kicker, pre-filtered with PMREM */
export function studioEnv(renderer: THREE.WebGLRenderer) {
  if (envCache) return envCache;
  const s = new THREE.Scene();
  s.background = new THREE.Color("#050304");
  const panel = (w: number, h: number, c: string, i: number, pos: [number, number, number], look = new THREE.Vector3()) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(i), side: THREE.DoubleSide }));
    m.position.set(...pos);
    m.lookAt(look);
    s.add(m);
  };
  panel(10, 1.4, "#ffffff", 3.2, [0, 6, 2]); // overhead strip
  panel(1.2, 8, "#ffffff", 1.6, [-7, 1, 3]); // left strip
  panel(2.4, 8, "#ff2a3c", 3.5, [7, 0.5, -2]); // red rim
  panel(6, 1.2, "#ff8a3c", 1.4, [0, -4, 5]); // warm floor bounce
  panel(3, 3, "#9fb0ff", 0.6, [0, 2, -7]); // cool back
  panel(9, 3.2, "#fff4ea", 1.5, [0, 2.6, 7.5]); // big key softbox behind the camera: chrome faces read bright
  panel(5, 0.5, "#ffffff", 4, [0, -1.2, 7]); // low hard strip: a crisp highlight line along the letters
  const pm = new THREE.PMREMGenerator(renderer);
  envCache = pm.fromScene(s, 0.035).texture;
  pm.dispose();
  s.traverse((o: any) => {
    o.geometry?.dispose();
    o.material?.dispose();
  });
  return envCache;
}

export interface LogoMats {
  steel: THREE.MeshStandardMaterial;
  steelSide: THREE.MeshStandardMaterial;
  red: THREE.MeshStandardMaterial;
  redSide: THREE.MeshStandardMaterial;
  gold: THREE.MeshStandardMaterial;
  goldSide: THREE.MeshStandardMaterial;
  dark: THREE.MeshStandardMaterial;
  glow: THREE.MeshBasicMaterial;
  all: THREE.MeshStandardMaterial[];
}

export function logoMaterials(env: THREE.Texture): LogoMats {
  const std = (o: THREE.MeshStandardMaterialParameters) => {
    const m = new THREE.MeshStandardMaterial({ envMap: env, ...o });
    m.fog = false;
    return m;
  };
  const steel = std({ color: "#ece6e2", metalness: 1, roughness: 0.2, envMapIntensity: 1.35 });
  const steelSide = std({ color: "#6b625f", metalness: 1, roughness: 0.32, envMapIntensity: 1.1 });
  const red = std({ color: "#b3122a", metalness: 0.55, roughness: 0.22, emissive: new THREE.Color("#ff1a36"), emissiveIntensity: 0.15, envMapIntensity: 1.2 });
  const redSide = std({ color: "#4a0812", metalness: 1, roughness: 0.28, emissive: new THREE.Color("#ff1a36"), emissiveIntensity: 0.05 });
  const gold = std({ color: "#f0b450", metalness: 1, roughness: 0.24, envMapIntensity: 1.3 });
  const goldSide = std({ color: "#6e4a18", metalness: 1, roughness: 0.3 });
  const dark = std({ color: "#1a1416", metalness: 0.85, roughness: 0.45, envMapIntensity: 0.8 });
  const glow = new THREE.MeshBasicMaterial({ color: new THREE.Color("#ff2a44").multiplyScalar(3), fog: false });
  return { steel, steelSide, red, redSide, gold, goldSide, dark, glow, all: [steel, steelSide, red, redSide, gold, goldSide, dark] };
}

const TEXT = (s: string, size: number, depth: number, segs = 5) =>
  new TextGeometry(s, { font, size, depth, curveSegments: segs, bevelEnabled: true, bevelThickness: size * 0.035, bevelSize: size * 0.022, bevelOffset: 0, bevelSegments: 2 });

/** per-letter wordmark so letters can fly in one by one */
export function makeWordmark(m: LogoMats, lowPoly = false) {
  const group = new THREE.Group();
  const letters: THREE.Mesh[] = [];
  const word = "BLOODLOCK";
  const size = 1.6;
  const res = (antonJson as any).resolution as number;
  const glyphs = (antonJson as any).glyphs as Record<string, { ha: number }>;
  const gap = 0.05;
  let x = 0;
  for (let i = 0; i < word.length; i++) {
    const ch = word[i];
    const g = TEXT(ch, size, size * 0.26, lowPoly ? 3 : 5);
    g.computeBoundingBox();
    const bb = g.boundingBox!;
    const cx = (bb.min.x + bb.max.x) / 2,
      cy = (bb.min.y + bb.max.y) / 2,
      cz = (bb.min.z + bb.max.z) / 2;
    g.translate(-cx, -cy, -cz);
    const isLock = i >= 5;
    const mesh = new THREE.Mesh(g, isLock ? [m.red, m.redSide] : [m.steel, m.steelSide]);
    mesh.position.set(x + cx, cy, 0);
    mesh.userData.home = mesh.position.clone();
    group.add(mesh);
    letters.push(mesh);
    x += (glyphs[ch].ha / res) * size + gap;
  }
  const w = x - gap;
  letters.forEach((l) => {
    l.position.x -= w / 2;
    (l.userData.home as THREE.Vector3).x -= w / 2;
  });
  const box = new THREE.Box3().setFromObject(group);
  return { group, letters, width: w, height: box.max.y - box.min.y, top: box.max.y };
}

/** the BLOODLOCK crest: a heavy padlock whose keyhole glows red; the shackle can be raised (open) */
export function makePadlock(m: LogoMats) {
  const group = new THREE.Group();
  const W = 1.0,
    H = 0.82,
    R = 0.14;
  const body = new THREE.Shape();
  body.moveTo(-W / 2 + R, -H / 2);
  body.lineTo(W / 2 - R, -H / 2);
  body.quadraticCurveTo(W / 2, -H / 2, W / 2, -H / 2 + R);
  body.lineTo(W / 2, H / 2 - R);
  body.quadraticCurveTo(W / 2, H / 2, W / 2 - R, H / 2);
  body.lineTo(-W / 2 + R, H / 2);
  body.quadraticCurveTo(-W / 2, H / 2, -W / 2, H / 2 - R);
  body.lineTo(-W / 2, -H / 2 + R);
  body.quadraticCurveTo(-W / 2, -H / 2, -W / 2 + R, -H / 2);
  // keyhole: a round head and a tapered slot
  const hole = new THREE.Path();
  hole.absarc(0, 0.07, 0.1, -Math.PI * 0.28, Math.PI * 1.28, false);
  hole.lineTo(-0.065, -0.22);
  hole.lineTo(0.065, -0.22);
  hole.closePath();
  body.holes.push(hole);
  const depth = 0.34;
  const bg = new THREE.ExtrudeGeometry(body, { depth, bevelEnabled: true, bevelThickness: 0.05, bevelSize: 0.04, bevelSegments: 3, curveSegments: 10 });
  bg.translate(0, 0, -depth / 2);
  const bodyMesh = new THREE.Mesh(bg, [m.dark, m.steelSide]);
  group.add(bodyMesh);
  // rivets
  const rivet = new THREE.SphereGeometry(0.035, 10, 6);
  for (const [rx, ry] of [
    [-0.36, 0.28],
    [0.36, 0.28],
    [-0.36, -0.28],
    [0.36, -0.28],
  ]) {
    const r = new THREE.Mesh(rivet, m.steel);
    r.position.set(rx, ry, depth / 2 + 0.045);
    r.scale.z = 0.5;
    group.add(r);
  }
  // the light inside, seen through the keyhole
  const core = new THREE.Mesh(new THREE.PlaneGeometry(0.22, 0.34), m.glow);
  core.position.set(0, -0.05, -0.1);
  group.add(core);
  // a red band across the face
  const band = new THREE.Mesh(new THREE.BoxGeometry(W + 0.1, 0.08, depth + 0.12), [m.redSide, m.redSide, m.redSide, m.redSide, m.red, m.red]);
  band.position.y = H / 2 - 0.12;
  group.add(band);
  // shackle: a U of round bar
  const sh = new THREE.Group();
  const pts: THREE.Vector3[] = [];
  const sw = 0.31,
    legLo = 0.3,
    legHi = 0.62;
  for (let i = 0; i <= 6; i++) pts.push(new THREE.Vector3(-sw, legLo + ((legHi - legLo) * i) / 6, 0));
  for (let i = 1; i < 24; i++) {
    const a = Math.PI - (Math.PI * i) / 24;
    pts.push(new THREE.Vector3(Math.cos(a) * sw, legHi + Math.sin(a) * sw, 0));
  }
  for (let i = 0; i <= 6; i++) pts.push(new THREE.Vector3(sw, legHi - ((legHi - legLo) * i) / 6, 0));
  const tube = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 64, 0.075, 12, false);
  sh.add(new THREE.Mesh(tube, m.steel));
  group.add(sh);
  return { group, shackle: sh, core };
}

/** studio ident (BLOOD SHOT STUDIO): a gold hexagonal medal with a blood-red extruded BS monogram */
export function makeMedallion(m: LogoMats) {
  const group = new THREE.Group();
  const hex = (r: number) => {
    const s = new THREE.Shape();
    for (let i = 0; i < 6; i++) {
      const a = Math.PI / 6 + (i * Math.PI) / 3;
      if (i === 0) s.moveTo(Math.cos(a) * r, Math.sin(a) * r);
      else s.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    s.closePath();
    return s;
  };
  const ring = hex(1.25);
  const inner = hex(1.04);
  ring.holes.push(new THREE.Path(inner.getPoints()));
  const rg = new THREE.ExtrudeGeometry(ring, { depth: 0.22, bevelEnabled: true, bevelThickness: 0.06, bevelSize: 0.05, bevelSegments: 3 });
  rg.translate(0, 0, -0.11);
  group.add(new THREE.Mesh(rg, [m.gold, m.goldSide]));
  const plate = new THREE.Mesh(new THREE.ExtrudeGeometry(hex(1.06), { depth: 0.08, bevelEnabled: false }), m.dark);
  plate.position.z = -0.1;
  group.add(plate);
  const tg = TEXT("BS", 0.95, 0.2);
  tg.computeBoundingBox();
  const b = tg.boundingBox!;
  tg.translate(-(b.min.x + b.max.x) / 2, -(b.min.y + b.max.y) / 2, -0.02);
  group.add(new THREE.Mesh(tg, [m.red, m.redSide]));
  return group;
}

/** a soft round sprite, shared by the ember particles */
export function emberTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 32;
  const g = c.getContext("2d")!;
  const gr = g.createRadialGradient(16, 16, 0, 16, 16, 16);
  gr.addColorStop(0, "rgba(255,255,255,1)");
  gr.addColorStop(0.35, "rgba(255,200,140,.6)");
  gr.addColorStop(1, "rgba(255,120,60,0)");
  g.fillStyle = gr;
  g.fillRect(0, 0, 32, 32);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** drifting embers (CPU-updated, a few hundred points: trivial on any GPU) */
export class Embers {
  points: THREE.Points;
  private pos: Float32Array;
  private vel: Float32Array;
  private n: number;
  constructor(
    n: number,
    private box: THREE.Vector3,
    color = "#ff7a3c",
    size = 0.09,
  ) {
    this.n = n;
    this.pos = new Float32Array(n * 3);
    this.vel = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) this.respawn(i, true);
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(this.pos, 3));
    const mat = new THREE.PointsMaterial({ color, size, map: emberTexture(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true });
    mat.fog = false;
    this.points = new THREE.Points(g, mat);
    this.points.frustumCulled = false;
  }
  private respawn(i: number, anywhere = false) {
    const b = this.box;
    this.pos[i * 3] = (Math.random() - 0.5) * b.x;
    this.pos[i * 3 + 1] = anywhere ? (Math.random() - 0.5) * b.y : -b.y / 2;
    this.pos[i * 3 + 2] = (Math.random() - 0.5) * b.z;
    this.vel[i * 3] = (Math.random() - 0.5) * 0.25;
    this.vel[i * 3 + 1] = 0.25 + Math.random() * 0.7;
    this.vel[i * 3 + 2] = (Math.random() - 0.5) * 0.15;
  }
  /** a burst outward from a point (the lock slamming shut) */
  burst(at: THREE.Vector3, k = 0.5) {
    for (let i = 0; i < this.n; i++) {
      if (Math.random() > k) continue;
      this.pos[i * 3] = at.x + (Math.random() - 0.5) * 0.6;
      this.pos[i * 3 + 1] = at.y + (Math.random() - 0.5) * 0.4;
      this.pos[i * 3 + 2] = at.z + 0.3;
      const a = Math.random() * Math.PI * 2,
        sp = 2 + Math.random() * 5;
      this.vel[i * 3] = Math.cos(a) * sp;
      this.vel[i * 3 + 1] = Math.sin(a) * sp * 0.7 + 1;
      this.vel[i * 3 + 2] = Math.random() * 2;
    }
  }
  update(dt: number) {
    const b = this.box;
    for (let i = 0; i < this.n; i++) {
      const k = i * 3;
      this.vel[k] *= 1 - dt * 0.9;
      this.vel[k + 2] *= 1 - dt * 0.9;
      this.vel[k + 1] += (0.5 - this.vel[k + 1]) * dt * 0.8;
      this.pos[k] += this.vel[k] * dt + Math.sin(this.pos[k + 1] * 2 + i) * dt * 0.08;
      this.pos[k + 1] += this.vel[k + 1] * dt;
      this.pos[k + 2] += this.vel[k + 2] * dt;
      if (this.pos[k + 1] > b.y / 2 || Math.abs(this.pos[k]) > b.x) this.respawn(i);
    }
    (this.points.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
  }
}
