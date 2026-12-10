import * as THREE from "three";
import type { Arena } from "./types";
import { NOISE, noiseUniform } from "../render/glsl";
import { mergeStatic } from "../render/merge";
import { radial, rng, rockSet } from "../render/textures";
import { asphaltSet, corrugatedSet, danfoTex, facadeAtlas, neonTex, signTex, skylineMatte, streakTex, stripeTex, tarpTex } from "../render/market-tex";

/**
 * RUST MARKET: a Lagos street market at night, just after the rain. The fight happens on the wet road in front
 * of the stalls: rusted corrugated roofs, umbrellas, basins of tomatoes and peppers, yellow jerrycans, a suya
 * grill smoking, a danfo parked half on the kerb, string bulbs and power lines overhead, painted tower blocks
 * with burglar bars, neon, and the city glowing orange through the drizzle.
 *
 * Same contract as the Pit: zero downloads, static set merged per material, and exactly as many point lights
 * as the Pit at each power level (2, or 0 on low power) so swapping arenas never recompiles a shader.
 */
export function createMarket(renderer: THREE.WebGLRenderer, lowPower: boolean): Arena {
  const group = new THREE.Group();
  group.name = "arena:market";
  const disposables: { dispose(): void }[] = [];
  const track = <T extends { dispose(): void }>(x: T) => (disposables.push(x), x);
  const uTime = { value: 0 };
  const r = rng(4242);
  const T = lowPower ? 512 : 1024;
  const maxAniso = renderer.capabilities.getMaxAnisotropy();
  const hdr = (c: string, k: number) => new THREE.Color(c).multiplyScalar(k);

  // ================================================================ materials
  const road = asphaltSet(T);
  for (const t of [road.map, road.normalMap, road.roughnessMap]) {
    t.repeat.set(9, 7);
    t.anisotropy = maxAniso;
  }
  const roadMat = track(
    new THREE.MeshStandardMaterial({ map: road.map, normalMap: road.normalMap, normalScale: new THREE.Vector2(0.9, 0.9), roughnessMap: road.roughnessMap, roughness: 1, metalness: 0, envMapIntensity: 2.2 }),
  );
  const conc = rockSet(lowPower ? 256 : 512, 33, ["#5a5650", ["#6a655d", "#3f3c38", "#77716a", "#4b4741"]]);
  const concMat = (rx: number, ry: number) => {
    const m = new THREE.MeshStandardMaterial({ map: conc.map.clone(), normalMap: conc.normalMap.clone(), roughnessMap: conc.roughnessMap.clone(), roughness: 1, metalness: 0, normalScale: new THREE.Vector2(0.5, 0.5) });
    for (const t of [m.map!, m.normalMap!, m.roughnessMap!]) {
      t.repeat.set(rx, ry);
      t.needsUpdate = true;
    }
    return track(m);
  };
  const roofSet = corrugatedSet(lowPower ? 256 : 512, lowPower ? 256 : 512, 9);
  const roofMat = track(new THREE.MeshStandardMaterial({ map: roofSet.map, normalMap: roofSet.normalMap, roughnessMap: roofSet.roughnessMap, roughness: 1, metalness: 0.55, side: THREE.DoubleSide }));
  const woodMat = track(new THREE.MeshStandardMaterial({ color: "#4a3324", roughness: 0.92 }));
  const plankMat = track(new THREE.MeshStandardMaterial({ color: "#6b4a30", roughness: 0.85 }));
  const ironMat = track(new THREE.MeshStandardMaterial({ color: "#222120", metalness: 0.85, roughness: 0.5 }));
  const blackMat = track(new THREE.MeshStandardMaterial({ color: "#0c0c0d", roughness: 0.7 }));
  const rubberMat = track(new THREE.MeshStandardMaterial({ color: "#111", roughness: 0.95 }));
  const chromeMat = track(new THREE.MeshStandardMaterial({ color: "#c8c8c8", metalness: 1, roughness: 0.25 }));
  const yellowMat = track(new THREE.MeshStandardMaterial({ color: "#e8b414", roughness: 0.45 }));
  const plasticMat = (c: string) => track(new THREE.MeshStandardMaterial({ color: c, roughness: 0.5 }));
  const enamel = [plasticMat("#d23a2a"), plasticMat("#2f6fd0"), plasticMat("#e8e0d0"), plasticMat("#2e9a5a")];

  // ================================================================ the road + pavement
  const ground = new THREE.Mesh(track(new THREE.PlaneGeometry(90, 70)), roadMat);
  ground.rotation.x = -Math.PI / 2;
  ground.position.z = -14;
  ground.receiveShadow = true;
  group.add(ground);
  // kerb + raised pavement the stalls stand on
  const kerb = new THREE.Mesh(track(new THREE.BoxGeometry(60, 0.2, 0.35)), concMat(30, 0.2));
  kerb.position.set(0, 0.1, -4.35);
  group.add(kerb);
  const pave = new THREE.Mesh(track(new THREE.BoxGeometry(60, 0.18, 9)), concMat(20, 3));
  pave.position.set(0, 0.09, -9);
  group.add(pave);
  // painted road markings (faded, as decals) and a stencil
  const decal = (w: number, h: number, draw: (g: CanvasRenderingContext2D, W: number, H: number) => void, x: number, z: number, ry = 0) => {
    const c = document.createElement("canvas");
    c.width = 1024;
    c.height = Math.round((1024 * h) / w);
    const g = c.getContext("2d")!;
    draw(g, c.width, c.height);
    // wear: knock holes in the paint
    g.globalCompositeOperation = "destination-out";
    const rr = rng(Math.round(x * 13 + z * 7));
    for (let i = 0; i < 260; i++) {
      g.globalAlpha = rr() * 0.7;
      g.beginPath();
      g.arc(rr() * c.width, rr() * c.height, 2 + rr() * 9, 0, Math.PI * 2);
      g.fill();
    }
    g.globalAlpha = 1;
    const t = track(new THREE.CanvasTexture(c));
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = maxAniso;
    const m = track(new THREE.MeshStandardMaterial({ map: t, transparent: true, roughness: 0.6, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }));
    const mesh = new THREE.Mesh(track(new THREE.PlaneGeometry(w, h)), m);
    mesh.rotation.set(-Math.PI / 2, 0, ry);
    mesh.position.set(x, 0.005, z);
    mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  };
  decal(26, 0.35, (g, W, H) => {
    g.fillStyle = "rgba(232,180,20,0.75)";
    for (let x = 0; x < W; x += W / 13) g.fillRect(x, 0, W / 26, H);
  }, 0, 3.2);
  decal(3.2, 1.1, (g, W, H) => {
    g.fillStyle = "rgba(235,235,225,0.7)";
    g.font = `${H * 0.72}px "Anton", Impact, sans-serif`;
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText("NO PARKING", W / 2, H * 0.55);
  }, -6.4, -2.6, 0.05);

  // ================================================================ sky + city
  const skyMat = track(
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: { uTime, uNoise: noiseUniform },
      vertexShader: `varying vec3 vD; void main(){ vD = normalize(position); vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.); gl_Position = p.xyww; }`,
      fragmentShader: /* glsl */ `
        uniform float uTime; varying vec3 vD;
        ${NOISE}
        void main() {
          vec3 d = normalize(vD);
          float h = d.y;
          vec3 zen = vec3(.008, .01, .022), hor = vec3(.16, .07, .035);
          vec3 c = mix(hor, zen, smoothstep(-.02, .45, h));
          // low rain clouds, lit orange from the city underneath
          vec2 cp = d.xz / max(.1, h + .2) * 1.2;
          float cl = fbm(cp + vec2(uTime * .01, uTime * .004));
          float cl2 = fbm(cp * 2.6 - vec2(uTime * .016, 0.));
          float cloud = smoothstep(.35, .85, cl * .7 + cl2 * .45);
          vec3 lit = mix(vec3(.22, .1, .05), vec3(.03, .03, .05), smoothstep(0., .5, h));
          c = mix(c, lit, cloud * .85);
          gl_FragColor = vec4(c, 1.);
        }`,
    }),
  );
  const sky = new THREE.Mesh(track(new THREE.SphereGeometry(180, 40, 20)), skyMat);
  sky.renderOrder = -10;
  sky.frustumCulled = false;
  group.add(sky);
  const skylines: [number, number, number, number, string, string, number][] = [
    [140, 46, -6, 51, "#0b0c14", "rgba(120,60,25,0.9)", 0.8],
    [95, 34, -4, 67, "#07080d", "rgba(150,70,25,0.85)", 1],
  ];
  skylines.forEach(([rad, h, y0, seed, body, haze, dens], i) => {
    const t = skylineMatte(2048, 512, seed, body, haze, dens);
    t.wrapS = THREE.RepeatWrapping;
    t.repeat.x = 2;
    const arc = Math.PI * 1.4;
    const m = new THREE.Mesh(
      track(new THREE.CylinderGeometry(rad, rad, h, 80, 1, true, Math.PI - arc / 2, arc)),
      track(new THREE.MeshBasicMaterial({ map: t, transparent: true, side: THREE.BackSide, fog: false, depthWrite: false, color: new THREE.Color(1, 1, 1).multiplyScalar(1.1 + i * 0.25) })),
    );
    m.position.y = y0 + h / 2;
    m.renderOrder = -9 + i;
    group.add(m);
  });

  // ================================================================ tower blocks behind the market
  const blocks = [
    { paint: "#b9a58a", floors: 5, cols: 4, seed: 1 },
    { paint: "#7fa39a", floors: 6, cols: 5, seed: 2 },
    { paint: "#c48a7a", floors: 4, cols: 4, seed: 3 },
    { paint: "#a7a9b8", floors: 6, cols: 4, seed: 4 },
    { paint: "#cdb86e", floors: 5, cols: 5, seed: 5 },
  ];
  const atlas = facadeAtlas(lowPower ? 1280 : 2560, lowPower ? 512 : 1024, blocks);
  atlas.map.anisotropy = atlas.emissiveMap.anisotropy = maxAniso;
  const facadeMat = track(new THREE.MeshStandardMaterial({ map: atlas.map, emissiveMap: atlas.emissiveMap, emissive: new THREE.Color(1, 1, 1), emissiveIntensity: 1.6, roughness: 0.9 }));
  const bodyMat = concMat(4, 4);
  // [x, z, width, height, depth, atlas slot, rotY]
  const layout: [number, number, number, number, number, number, number][] = [
    [-13.5, -15, 9, 13, 6, 0, 0.12],
    [-4.2, -16.5, 9.5, 16, 6, 1, 0],
    [5.2, -15.2, 8, 11, 6, 2, -0.04],
    [13.8, -14, 9, 15, 6, 3, -0.16],
    [21, -8, 8, 12, 6, 4, -0.9],
    [-21, -8, 8, 12, 6, 4, 0.9],
  ];
  const roofTops: THREE.Vector3[] = [];
  for (const [x, z, w, h, d, slot, ry] of layout) {
    const b = new THREE.Group();
    const body = new THREE.Mesh(track(new THREE.BoxGeometry(w, h, d)), bodyMat);
    body.position.y = h / 2;
    const fg = track(new THREE.PlaneGeometry(w, h));
    const uv = fg.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setX(i, (slot + uv.getX(i)) / blocks.length);
    const face = new THREE.Mesh(fg, facadeMat);
    face.position.set(0, h / 2, d / 2 + 0.01);
    // parapet + roof clutter: water tank, dish
    const par = new THREE.Mesh(track(new THREE.BoxGeometry(w + 0.2, 0.5, d + 0.2)), bodyMat);
    par.position.y = h + 0.25;
    const tank = new THREE.Mesh(track(new THREE.CylinderGeometry(0.7, 0.7, 1.3, 14)), blackMat);
    tank.position.set((r() - 0.5) * w * 0.6, h + 1.15, (r() - 0.5) * d * 0.4);
    const dish = new THREE.Mesh(track(new THREE.SphereGeometry(0.45, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2.4)), chromeMat);
    dish.position.set((r() - 0.5) * w * 0.7, h + 0.9, d / 2 - 0.4);
    dish.rotation.x = 1.2;
    b.add(body, face, par, tank, dish);
    b.position.set(x, 0, z);
    b.rotation.y = ry;
    group.add(b);
    roofTops.push(new THREE.Vector3(x, h, z));
  }
  // telecom mast with a blinking aviation light
  const mast = new THREE.Group();
  for (let k = 0; k < 3; k++) {
    const leg = new THREE.Mesh(track(new THREE.CylinderGeometry(0.04, 0.09, 14, 5)), ironMat);
    const a = (k / 3) * Math.PI * 2;
    leg.position.set(Math.cos(a) * 0.35, 7, Math.sin(a) * 0.35);
    leg.rotation.set(Math.sin(a) * 0.025, 0, -Math.cos(a) * 0.025);
    mast.add(leg);
  }
  mast.position.set(-4.2 + 2.5, 16, -17.5);
  group.add(mast);
  const beaconMat = track(new THREE.MeshBasicMaterial({ color: hdr("#ff2020", 6) }));
  const beacon = new THREE.Mesh(track(new THREE.SphereGeometry(0.16, 10, 6)), beaconMat);
  beacon.position.set(mast.position.x, 30.1, mast.position.z);
  group.add(beacon);

  // ================================================================ neon
  const neons: { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; base: THREE.Color; flicker: number }[] = [];
  function neon(text: string, color: string, w: number, h: number, pos: [number, number, number], ry = 0, flicker = 0, k = 2.6) {
    const t = neonTex(512, Math.round((512 * h) / w), text, color);
    const mat = track(new THREE.MeshBasicMaterial({ map: t, color: hdr("#ffffff", k), blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, fog: false }));
    track(t);
    const mesh = new THREE.Mesh(track(new THREE.PlaneGeometry(w, h)), mat);
    mesh.position.set(...pos);
    mesh.rotation.y = ry;
    group.add(mesh);
    neons.push({ mesh, mat, base: mat.color.clone(), flicker });
    return mesh;
  }
  neon("RUST MARKET", "#ff2d55", 6.4, 1.4, [-4.2, 5.9, -13.4], 0, 0, 3);
  neon("OPEN 24 HRS", "#3fe0ff", 3.2, 0.9, [5.4, 5.2, -12.1], -0.04, 1);
  neon("CHOP & GO", "#5cff7a", 3, 0.95, [-12.4, 4.9, -11.8], 0.12, 0);
  neon("+", "#38ff6a", 1.1, 1.1, [12.2, 4.6, -10.9], -0.16, 0, 3.2);

  // ================================================================ stalls
  const goods = new THREE.InstancedMesh(track(new THREE.SphereGeometry(0.075, 8, 6)), track(new THREE.MeshStandardMaterial({ roughness: 0.4 })), 900);
  let goodsN = 0;
  const m4 = new THREE.Matrix4();
  const qI = new THREE.Quaternion();
  const sc = new THREE.Vector3();
  const pv = new THREE.Vector3();
  const produce = ["#c8201a", "#e2381e", "#f08a1c", "#e7c21f", "#3f8a22", "#9a1a14"].map((c) => new THREE.Color(c));
  function basin(x: number, y: number, z: number, rad: number, mat: THREE.Material) {
    const b = new THREE.Mesh(track(new THREE.CylinderGeometry(rad, rad * 0.7, 0.16, 18, 1, true)), mat);
    b.position.set(x, y + 0.08, z);
    group.add(b);
    const col = produce[Math.floor(r() * produce.length)];
    const n = Math.floor(rad * rad * 220);
    for (let i = 0; i < n && goodsN < goods.count; i++) {
      const a = r() * Math.PI * 2,
        d = Math.sqrt(r()) * rad * 0.85;
      pv.set(x + Math.cos(a) * d, y + 0.12 + (1 - d / rad) * 0.12 + r() * 0.04, z + Math.sin(a) * d);
      const s = 0.8 + r() * 0.5;
      goods.setMatrixAt(goodsN, m4.compose(pv, qI, sc.set(s, s * 0.9, s)));
      goods.setColorAt(goodsN, col.clone().offsetHSL((r() - 0.5) * 0.03, 0, (r() - 0.5) * 0.12));
      goodsN++;
    }
  }
  const glowPts: { p: THREE.Vector3; c: THREE.Color; s: number }[] = [];
  const bulbs: { p: THREE.Vector3; c: THREE.Color }[] = [];
  const streaks: { x: number; z: number; c: THREE.Color; w: number; len: number }[] = [];
  const tarpMats: THREE.MeshStandardMaterial[] = [];
  const signs = [
    ["#1f4fa0", "#f2e6c8", "MAMA NKECHI", "PROVISIONS & PEPPER"],
    ["#b0201c", "#f7e7b0", "IRONHAND GYM", "NO PAIN NO GAIN"],
    ["#e6c22a", "#1a1a1a", "GOD'S TIME", "PHONE REPAIRS · CHARGING"],
    ["#1d7a44", "#f4f0e0", "BLOOD SHOT", "RECORDS · BEATS · VIBES"],
    ["#5a2a7a", "#f6d9ff", "SUYA SPOT", "BEEF · KIDNEY · CHICKEN"],
  ];
  function stall(x: number, z: number, w: number, slot: number) {
    const d = 2.2;
    const front = 2.35,
      back = 2.75;
    // posts
    for (const [px, pz, ph] of [
      [-w / 2, d / 2, front],
      [w / 2, d / 2, front],
      [-w / 2, -d / 2, back],
      [w / 2, -d / 2, back],
    ]) {
      const p = new THREE.Mesh(track(new THREE.BoxGeometry(0.09, ph, 0.09)), woodMat);
      p.position.set(x + px, 0.18 + ph / 2, z + pz);
      group.add(p);
    }
    // sloping rusted roof with an overhang
    const roof = new THREE.Mesh(track(new THREE.PlaneGeometry(w + 0.5, d + 0.8, 1, 1)), roofMat);
    roof.rotation.x = -Math.PI / 2 + Math.atan2(back - front, d);
    roof.position.set(x, 0.18 + (front + back) / 2 + 0.04, z);
    roof.rotation.z = (r() - 0.5) * 0.04;
    group.add(roof);
    // counter
    const counter = new THREE.Mesh(track(new THREE.BoxGeometry(w * 0.92, 0.85, 0.7)), plankMat);
    counter.position.set(x, 0.18 + 0.425, z + d / 2 - 0.4);
    group.add(counter);
    for (let k = 0; k < 3; k++) basin(x + (k - 1) * w * 0.3, 0.18 + 0.85, z + d / 2 - 0.4, 0.26 + r() * 0.08, enamel[Math.floor(r() * enamel.length)]);
    // back wall: a hanging tarp that sways
    const tm = track(new THREE.MeshStandardMaterial({ map: tarpTex(256, 256, ["#1f5fb8", "#2a6fd0", "#b83a1f", "#2f8a4a"][slot % 4], slot + 3), roughness: 0.75, side: THREE.DoubleSide, alphaTest: 0.5 }));
    tm.onBeforeCompile = (sh) => {
      sh.uniforms.uTime = uTime;
      sh.uniforms.uSeed = { value: slot * 1.3 };
      sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nuniform float uTime, uSeed;").replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        float hang = clamp((1.2 - position.y) / 2.4, 0., 1.);
        transformed.z += (sin(uTime * 1.3 + position.x * 1.7 + uSeed) * .5 + sin(uTime * 2.3 + position.x * 3.1 + uSeed * 2.) * .3) * .09 * hang;`,
      );
    };
    tm.customProgramCacheKey = () => "tarp";
    tarpMats.push(tm);
    const tarp = new THREE.Mesh(track(new THREE.PlaneGeometry(w, 2.4, 6, 8)), tm);
    tarp.position.set(x, 0.18 + 1.25, z - d / 2 + 0.05);
    group.add(tarp);
    // signboard on the roof edge
    const [bg, fg, text, sub] = signs[slot % signs.length];
    const sm = track(new THREE.MeshStandardMaterial({ map: track(signTex(512, 128, bg, fg, text, sub, slot + 11)), roughness: 0.7 }));
    const sign = new THREE.Mesh(track(new THREE.PlaneGeometry(w * 0.92, w * 0.23)), sm);
    sign.position.set(x, 0.18 + front + 0.38, z + d / 2 + 0.42);
    sign.rotation.x = -0.06;
    group.add(sign);
    // a bare bulb under the roof
    const bp = new THREE.Vector3(x + (r() - 0.5) * w * 0.4, 0.18 + front - 0.25, z + 0.3);
    const bc = new THREE.Color(r() < 0.75 ? "#ffd49a" : "#d8f0ff");
    bulbs.push({ p: bp, c: bc });
    glowPts.push({ p: bp, c: bc.clone().multiplyScalar(0.5), s: 1.3 });
    streaks.push({ x: bp.x, z: z + d / 2 + 1.3, c: bc.clone().multiplyScalar(0.45), w: 0.7, len: 3.2 });
    const cord = new THREE.Mesh(track(new THREE.CylinderGeometry(0.006, 0.006, 0.28, 4)), blackMat);
    cord.position.set(bp.x, bp.y + 0.16, bp.z);
    group.add(cord);
  }
  stall(-8.6, -7.4, 3.1, 0);
  stall(-4.9, -7.8, 3.2, 4);
  stall(-0.9, -8.1, 3.4, 2);
  stall(3.2, -7.9, 3.1, 1);
  stall(7.1, -7.5, 3.3, 3);
  stall(11.2, -7.1, 3.2, 0);
  goods.count = goodsN;
  goods.instanceMatrix.needsUpdate = true;
  if (goods.instanceColor) goods.instanceColor.needsUpdate = true;
  group.add(goods);

  // umbrellas between the stalls
  const umbMats = [stripeTex(["#d8261e", "#f2f2ee"]), stripeTex(["#f2c21a", "#1f56b0"]), stripeTex(["#2e8a3e", "#f2f2ee", "#d8261e"])].map((t) =>
    track(new THREE.MeshStandardMaterial({ map: track(t), roughness: 0.7, side: THREE.DoubleSide })),
  );
  const umbGeo = track(new THREE.ConeGeometry(1.25, 0.45, 16, 1, true));
  for (const [x, z, k] of [
    [-6.8, -5.8, 0],
    [1.2, -6.2, 1],
    [9.2, -5.7, 2],
  ] as [number, number, number][]) {
    const u = new THREE.Mesh(umbGeo, umbMats[k]);
    u.position.set(x, 2.35, z);
    u.rotation.z = (r() - 0.5) * 0.12;
    const pole = new THREE.Mesh(track(new THREE.CylinderGeometry(0.025, 0.025, 2.2, 6)), chromeMat);
    pole.position.set(x, 1.2, z);
    group.add(u, pole);
  }

  // jerrycans, crates, tyres along the kerb
  const canGeo = track(new THREE.BoxGeometry(0.32, 0.42, 0.2));
  const crateGeo = track(new THREE.BoxGeometry(0.55, 0.4, 0.4));
  const tyreGeo = track(new THREE.TorusGeometry(0.3, 0.12, 8, 16));
  const prop = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, ry: number, rx = 0) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.rotation.set(rx, ry, 0);
    group.add(m);
  };
  for (const [x, z] of [
    [-10.4, -4.8],
    [5.6, -5],
    [13, -4.7],
  ]) {
    for (let k = 0; k < 4; k++) prop(canGeo, yellowMat, x + (k % 2) * 0.36, 0.18 + 0.21 + Math.floor(k / 2) * 0.43, z + (r() - 0.5) * 0.05, (r() - 0.5) * 0.3);
  }
  for (const [x, z] of [
    [-1.2, -5.1],
    [10.4, -5.1],
  ]) {
    prop(crateGeo, plankMat, x, 0.18 + 0.2, z, r());
    prop(crateGeo, plankMat, x + 0.1, 0.18 + 0.6, z, r());
  }
  for (let k = 0; k < 4; k++) prop(tyreGeo, rubberMat, 14.6, 0.18 + 0.12 + k * 0.24, -5.2, 0, Math.PI / 2);

  // ================================================================ suya grill (smoke, sparks, the warm light)
  const grill = new THREE.Group();
  const drum = new THREE.Mesh(track(new THREE.CylinderGeometry(0.42, 0.42, 1.1, 18, 1, true, 0, Math.PI)), ironMat);
  drum.rotation.set(0, 0, Math.PI / 2);
  drum.rotation.x = Math.PI;
  drum.position.y = 0.95;
  const coalMat = track(new THREE.MeshStandardMaterial({ color: "#120604", emissive: new THREE.Color(3.2, 0.8, 0.12), emissiveIntensity: 1, roughness: 1 }));
  const coals = new THREE.Mesh(track(new THREE.BoxGeometry(1.0, 0.06, 0.7)), coalMat);
  coals.position.y = 0.88;
  const grate = new THREE.Mesh(track(new THREE.BoxGeometry(1.1, 0.02, 0.84)), ironMat);
  grate.position.y = 1.0;
  grill.add(drum, coals, grate);
  for (let k = 0; k < 7; k++) {
    const sk = new THREE.Mesh(track(new THREE.BoxGeometry(0.05, 0.05, 0.7)), track(new THREE.MeshStandardMaterial({ color: "#5a2410", roughness: 0.6 })));
    sk.position.set(-0.42 + k * 0.14, 1.04, 0);
    grill.add(sk);
  }
  for (const [lx, lz] of [
    [-0.45, -0.3],
    [0.45, -0.3],
    [-0.45, 0.3],
    [0.45, 0.3],
  ]) {
    const leg = new THREE.Mesh(track(new THREE.CylinderGeometry(0.025, 0.025, 0.8, 5)), ironMat);
    leg.position.set(lx, 0.4, lz);
    grill.add(leg);
  }
  grill.position.set(-3.1, 0.18, -4.95);
  grill.rotation.y = 0.15;
  group.add(grill);
  streaks.push({ x: -3.1, z: -2.6, c: new THREE.Color(1.2, 0.35, 0.06), w: 1.1, len: 3.6 });

  // smoke cards (camera-facing, noise alpha, rising)
  const smokeMat = track(
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { uTime, uNoise: noiseUniform },
      vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`,
      fragmentShader: /* glsl */ `
        uniform float uTime; varying vec2 vUv;
        ${NOISE}
        void main() {
          vec2 p = vec2(vUv.x * 1.4, vUv.y * 2.2 - uTime * .22);
          float n = fbm(p * 2.2 + vec2(sin(vUv.y * 3. + uTime * .5) * .25, 0.));
          float edge = smoothstep(.0, .3, vUv.x) * smoothstep(1., .7, vUv.x) * smoothstep(0., .12, vUv.y) * smoothstep(1., .45, vUv.y);
          float widen = mix(.25, 1., vUv.y);
          float a = smoothstep(.42, .8, n) * edge * .38 * (1. - abs(vUv.x - .5) * 2. / widen * .6);
          vec3 c = mix(vec3(.55, .32, .2), vec3(.28, .27, .3), vUv.y);
          gl_FragColor = vec4(c, a);
        }`,
    }),
  );
  const smokes: THREE.Mesh[] = [];
  for (let k = 0; k < 2; k++) {
    const s = new THREE.Mesh(track(new THREE.PlaneGeometry(1.6 + k * 0.6, 4.2 + k)), smokeMat);
    s.position.set(-3.1 + k * 0.3, 1.2 + (4.2 + k) / 2, -5.0 - k * 0.2);
    group.add(s);
    smokes.push(s);
  }

  // ================================================================ street lamp (the key light's excuse)
  const lampX = -6.4,
    lampZ = -4.55;
  const lp = new THREE.Mesh(track(new THREE.CylinderGeometry(0.07, 0.11, 6.2, 8)), ironMat);
  lp.position.set(lampX, 3.1, lampZ);
  const arm = new THREE.Mesh(track(new THREE.BoxGeometry(1.4, 0.07, 0.07)), ironMat);
  arm.position.set(lampX + 0.65, 6.15, lampZ);
  const headMat = track(new THREE.MeshBasicMaterial({ color: hdr("#ffb46a", 5) }));
  const head = new THREE.Mesh(track(new THREE.BoxGeometry(0.5, 0.08, 0.24)), headMat);
  head.position.set(lampX + 1.25, 6.08, lampZ);
  group.add(lp, arm, head);
  glowPts.push({ p: head.position.clone().add(new THREE.Vector3(0, -0.08, 0)), c: new THREE.Color(1.3, 0.62, 0.25), s: 5 });
  streaks.push({ x: lampX + 1.25, z: -1.2, c: new THREE.Color(0.7, 0.34, 0.12), w: 1.6, len: 7 });

  // ================================================================ power pole, cables, string lights
  const poleX = 5.9,
    poleZ = -4.6;
  const pole = new THREE.Mesh(track(new THREE.CylinderGeometry(0.11, 0.15, 8.4, 8)), woodMat);
  pole.position.set(poleX, 4.2, poleZ);
  const cross = new THREE.Mesh(track(new THREE.BoxGeometry(1.8, 0.1, 0.1)), woodMat);
  cross.position.set(poleX, 7.9, poleZ);
  const trafo = new THREE.Mesh(track(new THREE.CylinderGeometry(0.3, 0.3, 0.8, 12)), track(new THREE.MeshStandardMaterial({ color: "#5d625a", metalness: 0.6, roughness: 0.6 })));
  trafo.position.set(poleX + 0.35, 6.9, poleZ);
  group.add(pole, cross, trafo);
  const cableMat = blackMat;
  const sag = (a: THREE.Vector3, b: THREE.Vector3, drop: number) => {
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= 20; i++) {
      const t = i / 20;
      pts.push(new THREE.Vector3().lerpVectors(a, b, t).add(new THREE.Vector3(0, -Math.sin(Math.PI * t) * drop, 0)));
    }
    return new THREE.CatmullRomCurve3(pts);
  };
  const cable = (a: THREE.Vector3, b: THREE.Vector3, drop: number, rad = 0.016) => {
    const c = sag(a, b, drop);
    group.add(new THREE.Mesh(track(new THREE.TubeGeometry(c, 24, rad, 4, false)), cableMat));
    return c;
  };
  const top = new THREE.Vector3(poleX, 7.9, poleZ);
  for (const [dx, dz, dy, drop] of [
    [-16, -9, 1.5, 1.4],
    [-11, -10.5, 2.2, 1.2],
    [9, -9, 1, 1],
    [15, -3, -1, 1.6],
    [-30, 1, -0.5, 2.6],
  ])
    for (const off of [-0.7, 0.7]) cable(top.clone().add(new THREE.Vector3(off, 0, 0)), top.clone().add(new THREE.Vector3(dx + off, dy, dz)), drop, 0.013);
  // festoon strings across the market (bulbs as one instanced mesh; glows as one point cloud)
  const festoon = (a: THREE.Vector3, b: THREE.Vector3, drop: number, n: number, palette: string[]) => {
    const c = cable(a, b, drop, 0.01);
    for (let i = 1; i < n; i++) {
      const p = c.getPoint(i / n).add(new THREE.Vector3(0, -0.07, 0));
      const col = new THREE.Color(palette[i % palette.length]);
      bulbs.push({ p, c: col });
      glowPts.push({ p, c: col.clone().multiplyScalar(0.4), s: 0.8 });
    }
  };
  festoon(new THREE.Vector3(-13, 4.2, -5.4), new THREE.Vector3(poleX, 4.6, poleZ), 0.6, 22, ["#ffd8a0", "#ffd8a0", "#ff4a4a", "#ffd8a0", "#58ff8a", "#ffd8a0", "#5aa8ff"]);
  festoon(new THREE.Vector3(poleX, 4.6, poleZ), new THREE.Vector3(15, 4.2, -5.6), 0.5, 12, ["#ffd8a0", "#ffcf7a"]);
  festoon(new THREE.Vector3(-12, 5.0, -10.2), new THREE.Vector3(12, 5.3, -10.4), 0.8, 30, ["#ffe2b0", "#ffb86a"]);
  const bulbMesh = new THREE.InstancedMesh(track(new THREE.SphereGeometry(0.05, 8, 6)), track(new THREE.MeshBasicMaterial({ color: hdr("#ffffff", 2.6) })), bulbs.length);
  bulbs.forEach((b, i) => {
    bulbMesh.setMatrixAt(i, m4.compose(b.p, qI, sc.set(1, 1.25, 1)));
    bulbMesh.setColorAt(i, b.c);
  });
  group.add(bulbMesh);

  // ================================================================ the danfo, half on the kerb
  const danfo = new THREE.Group();
  const livery = danfoTex(1024, 256);
  const dMat = track(new THREE.MeshStandardMaterial({ map: livery, roughness: 0.42, metalness: 0.2 }));
  track(livery);
  const bodyG = track(new THREE.BoxGeometry(5.0, 1.75, 2.0));
  const dbody = new THREE.Mesh(bodyG, [yellowMat, yellowMat, yellowMat, blackMat, dMat, dMat]);
  dbody.position.y = 1.25;
  const nose = new THREE.Mesh(track(new THREE.BoxGeometry(0.7, 1.0, 1.96)), yellowMat);
  nose.position.set(2.82, 0.86, 0);
  const glass = new THREE.Mesh(track(new THREE.PlaneGeometry(1.7, 0.85)), track(new THREE.MeshStandardMaterial({ color: "#05070a", roughness: 0.05, metalness: 0.4 })));
  glass.position.set(2.505, 1.7, 0);
  glass.rotation.y = Math.PI / 2;
  const rack = new THREE.Mesh(track(new THREE.BoxGeometry(3.4, 0.08, 1.7)), ironMat);
  rack.position.set(-0.3, 2.2, 0);
  danfo.add(dbody, nose, glass, rack);
  for (const [bx, bz, bw, bh, c] of [
    [-1.2, 0.3, 0.9, 0.5, "#2a3fa0"],
    [-0.1, -0.35, 0.8, 0.42, "#7a2a20"],
    [0.8, 0.25, 0.7, 0.35, "#3a3a3a"],
  ] as [number, number, number, number, string][]) {
    const bag = new THREE.Mesh(track(new THREE.BoxGeometry(bw, bh, 0.6)), plasticMat(c));
    bag.position.set(bx, 2.24 + bh / 2, bz);
    danfo.add(bag);
  }
  const wheelG = track(new THREE.CylinderGeometry(0.42, 0.42, 0.3, 18));
  for (const [wx, wz] of [
    [-1.7, 1],
    [1.9, 1],
    [-1.7, -1],
    [1.9, -1],
  ]) {
    const wh = new THREE.Mesh(wheelG, rubberMat);
    wh.rotation.x = Math.PI / 2;
    wh.position.set(wx, 0.42, wz);
    const hub = new THREE.Mesh(track(new THREE.CylinderGeometry(0.18, 0.18, 0.32, 10)), chromeMat);
    hub.rotation.x = Math.PI / 2;
    hub.position.copy(wh.position);
    danfo.add(wh, hub);
  }
  const lampMat = track(new THREE.MeshBasicMaterial({ color: hdr("#fff1d0", 5) }));
  for (const s of [-0.65, 0.65]) {
    const hl = new THREE.Mesh(track(new THREE.CircleGeometry(0.11, 12)), lampMat);
    hl.position.set(3.18, 0.95, s);
    hl.rotation.y = Math.PI / 2;
    danfo.add(hl);
  }
  danfo.position.set(-9.6, 0, -3.1);
  danfo.rotation.y = -0.16;
  group.add(danfo);
  danfo.updateMatrixWorld(true);
  for (const s of [-0.65, 0.65]) {
    const p = new THREE.Vector3(3.22, 0.95, s).applyMatrix4(danfo.matrixWorld);
    glowPts.push({ p, c: new THREE.Color(1.1, 1.0, 0.85), s: 0.9 });
    streaks.push({ x: p.x + 0.6, z: p.z + 2.2, c: new THREE.Color(0.55, 0.5, 0.42), w: 0.6, len: 4.5 });
  }

  // reflections of the neon in the wet road
  streaks.push({ x: -4.2, z: -4.2, c: new THREE.Color(0.55, 0.05, 0.13), w: 3.4, len: 3.6 });
  streaks.push({ x: 5.4, z: -4.2, c: new THREE.Color(0.06, 0.32, 0.42), w: 1.8, len: 3.4 });
  streaks.push({ x: -12.4, z: -4.2, c: new THREE.Color(0.08, 0.38, 0.12), w: 1.8, len: 3.4 });

  // ================================================================ glows (one point cloud) + road streaks (one mesh)
  const glowMat = track(
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { uScale: { value: 600 }, uSprite: { value: track(radial(64, [[0, "rgba(255,255,255,1)"], [0.18, "rgba(255,255,255,0.45)"], [1, "rgba(255,255,255,0)"]])) }, uTime },
      vertexShader: /* glsl */ `
        uniform float uScale, uTime; attribute vec3 aColor; attribute float aSize; varying vec3 vC;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.);
          vC = aColor * (.92 + .08 * sin(uTime * 3. + position.x * 7.));
          gl_PointSize = min(aSize * uScale * .25 / -mv.z, 160.);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `uniform sampler2D uSprite; varying vec3 vC; void main(){ float a = texture2D(uSprite, gl_PointCoord).r; gl_FragColor = vec4(vC * a, 1.); }`,
    }),
  );
  {
    const g = track(new THREE.BufferGeometry());
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(glowPts.flatMap((x) => [x.p.x, x.p.y, x.p.z])), 3));
    g.setAttribute("aColor", new THREE.BufferAttribute(new Float32Array(glowPts.flatMap((x) => [x.c.r, x.c.g, x.c.b])), 3));
    g.setAttribute("aSize", new THREE.BufferAttribute(new Float32Array(glowPts.map((x) => x.s)), 1));
    const pts = new THREE.Points(g, glowMat);
    pts.frustumCulled = false;
    group.add(pts);
  }
  const streakMat = track(new THREE.MeshBasicMaterial({ map: track(streakTex()), vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
  {
    const pos: number[] = [],
      col: number[] = [],
      uv: number[] = [],
      idx: number[] = [];
    streaks.forEach((s, i) => {
      const x0 = s.x - s.w / 2,
        x1 = s.x + s.w / 2,
        z0 = s.z - s.len * 0.15,
        z1 = s.z + s.len * 0.85;
      pos.push(x0, 0.012, z0, x1, 0.012, z0, x0, 0.012, z1, x1, 0.012, z1);
      for (let k = 0; k < 4; k++) col.push(s.c.r, s.c.g, s.c.b);
      uv.push(0, 0, 1, 0, 0, 1, 1, 1);
      idx.push(i * 4, i * 4 + 2, i * 4 + 1, i * 4 + 1, i * 4 + 2, i * 4 + 3);
    });
    const g = track(new THREE.BufferGeometry());
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    const m = new THREE.Mesh(g, streakMat);
    m.renderOrder = 1;
    group.add(m);
  }

  // ================================================================ drizzle (GPU line streaks) + grill sparks
  const rainMat = track(
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { uTime },
      vertexShader: /* glsl */ `
        uniform float uTime; attribute vec2 aSeed; varying float vA;
        void main() {
          vec3 p = position;
          float H = 11.;
          p.y = mod(p.y - uTime * (7. + aSeed.x * 3.), H);
          p.x += p.y * .12;
          p.y -= aSeed.y * .34; // the tail vertex of each streak
          p.x -= aSeed.y * .04;
          vec4 mv = modelViewMatrix * vec4(p, 1.);
          vA = (1. - aSeed.y * .9) * smoothstep(1., 4., -mv.z) * smoothstep(0., .6, p.y);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `varying float vA; void main(){ gl_FragColor = vec4(vec3(.42, .48, .58) * vA * .38, 1.); }`,
    }),
  );
  const drops = lowPower ? 500 : 1400;
  {
    const pos = new Float32Array(drops * 6);
    const seed = new Float32Array(drops * 4);
    for (let i = 0; i < drops; i++) {
      const x = (r() - 0.5) * 30,
        y = r() * 11,
        z = 6 - r() * 18;
      pos.set([x, y, z, x, y, z], i * 6);
      const s = r();
      seed.set([s, 0, s, 1], i * 4);
    }
    const g = track(new THREE.BufferGeometry());
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setAttribute("aSeed", new THREE.BufferAttribute(seed, 2));
    const rain = new THREE.LineSegments(g, rainMat);
    rain.frustumCulled = false;
    group.add(rain);
  }
  const sparkMat = track(
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { uTime, uScale: { value: 600 } },
      vertexShader: /* glsl */ `
        uniform float uTime, uScale; attribute vec3 aSeed; varying float vH;
        void main() {
          vec3 p = position;
          float life = fract(uTime * aSeed.x + aSeed.y);
          p.y += life * 1.6;
          p.x += sin(uTime * 2. + aSeed.y * 30.) * .2 * life;
          vH = (1. - life) * (.6 + .4 * sin(uTime * 17. + aSeed.y * 90.));
          vec4 mv = modelViewMatrix * vec4(p, 1.);
          gl_PointSize = min(aSeed.z * uScale / -mv.z, 10.);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `varying float vH; void main(){ float d = length(gl_PointCoord - .5); float a = smoothstep(.5, 0., d); gl_FragColor = vec4(vec3(3., .9, .2) * a * vH, 1.); }`,
    }),
  );
  {
    const n = lowPower ? 16 : 36;
    const pos = new Float32Array(n * 3);
    const seed = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      pos.set([-3.1 + (r() - 0.5) * 0.9, 1.25, -4.95 + (r() - 0.5) * 0.5], i * 3);
      seed.set([0.5 + r() * 0.8, r(), 0.025 + r() * 0.03], i * 3);
    }
    const g = track(new THREE.BufferGeometry());
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setAttribute("aSeed", new THREE.BufferAttribute(seed, 3));
    const sp = new THREE.Points(g, sparkMat);
    sp.frustumCulled = false;
    group.add(sp);
  }

  // ================================================================ practical lights: same count as the Pit
  const lights: { l: THREE.PointLight; base: number; seed: number }[] = [];
  if (!lowPower) {
    const grillLight = new THREE.PointLight("#ff7a2e", 4, 7, 1.8);
    grillLight.position.set(-3.1, 2.6, -4.2);
    const neonLight = new THREE.PointLight("#ff3a6a", 5, 12, 1.6);
    neonLight.position.set(-4.2, 5, -11.5);
    group.add(grillLight, neonLight);
    lights.push({ l: grillLight, base: 4, seed: 1 }, { l: neonLight, base: 5, seed: 5 });
  }

  // ================================================================ perf: bake the static set
  group.traverse((o) => (o.castShadow = false));
  const keep = new Set<THREE.Object3D>([ground, sky, ...smokes, ...neons.map((n) => n.mesh)]);
  group.traverse((o) => o !== ground && (o.receiveShadow = false));
  mergeStatic(group, (m) => keep.has(m) || m.material instanceof THREE.ShaderMaterial || tarpMats.includes(m.material as THREE.MeshStandardMaterial));
  const rainObjs: THREE.Object3D[] = [];
  group.traverse((o) => (o as THREE.LineSegments).isLineSegments && rainObjs.push(o));
  function setQuality(tier: number) {
    for (const o of rainObjs) o.visible = tier >= 1;
    for (const s of smokes) s.visible = tier >= 2;
  }

  // ================================================================ per-frame
  const camP = new THREE.Vector3();
  function update(t: number, _dt: number, camera: THREE.Camera) {
    uTime.value = t;
    const fov = (camera as THREE.PerspectiveCamera).fov ?? 32;
    const s = renderer.domElement.height / (2 * Math.tan(THREE.MathUtils.degToRad(fov / 2)));
    glowMat.uniforms.uScale.value = s;
    sparkMat.uniforms.uScale.value = s;
    coalMat.emissiveIntensity = 0.85 + Math.sin(t * 9) * 0.1 + Math.sin(t * 23) * 0.06;
    beaconMat.color.setScalar(Math.sin(t * 2.4) > 0.55 ? 1 : 0.04).multiply(new THREE.Color(6, 0.3, 0.3));
    for (const n of neons) {
      if (!n.flicker) continue;
      // a tired tube: mostly on, sometimes stutters
      const k = Math.sin(t * 0.9) > 0.86 ? (Math.sin(t * 61) > 0 ? 1 : 0.15) : 1;
      n.mat.color.copy(n.base).multiplyScalar(k);
    }
    for (const L of lights) L.l.intensity = L.base * (0.85 + Math.sin(t * 9 + L.seed) * 0.08 + Math.sin(t * 21 + L.seed * 3) * 0.06);
    camera.getWorldPosition(camP);
    for (const m of smokes) m.rotation.y = Math.atan2(camP.x - m.position.x, camP.z - m.position.z);
  }

  return {
    id: "market",
    name: "Rust Market",
    group,
    env: {
      zenith: "#05070e",
      horizon: "#2a1610",
      ground: "#1a1210",
      panels: [
        ["#ffe0c0", 2.2, [-6, 7, 8], [8, 4]], // key softbox
        ["#ff2d55", 3.2, [-4, 5, -12], [10, 2.5]], // RUST MARKET neon
        ["#3fe0ff", 2.4, [9, 4, -9], [5, 2]], // cyan neon
        ["#ffb46a", 2.6, [-6, 6, -4], [2, 1]], // street lamp
        ["#5cff7a", 1.4, [-12, 4, -8], [4, 1.5]], // green neon
      ],
    },
    grade: {
      exposure: 1.0,
      lift: [0.004, 0.008, 0.016],
      gamma: [1.0, 0.99, 0.98],
      gain: [1.05, 1.0, 0.96],
      saturation: 1.12,
      contrast: 1.1,
      shadowTint: [-0.004, 0.004, 0.016],
      highlightTint: [0.02, 0.006, -0.012],
      vignette: 0.32,
      bloom: { strength: 0.65, radius: 0.55, threshold: 0.88 },
    },
    fog: { color: "#0d0b12", density: 0.018 },
    lighting: {
      key: { color: "#ffe4c8", intensity: 1.75, pos: [-3.5, 7.5, 6.5] },
      back: { color: "#7fd8ff", intensity: 1.6, pos: [5, 6, -9] },
      hemi: { sky: "#2c3a58", ground: "#3a2418", intensity: 0.75 },
      envIntensity: 0.6,
    },
    update,
    setQuality,
    dispose() {
      disposables.forEach((d) => d.dispose());
      for (const set of [road, conc, roofSet]) Object.values(set).forEach((t) => (t as THREE.Texture | undefined)?.dispose());
      atlas.map.dispose();
      atlas.emissiveMap.dispose();
      group.removeFromParent();
    },
  };
}
