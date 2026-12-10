import * as THREE from "three";
import { mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { Arena } from "./types";
import { NOISE, noiseUniform } from "../render/glsl";
import { mergeStatic } from "../render/merge";
import { bannerTex, flagstoneFloor, ridgeMatte, rng, rockSet, runeCircle } from "../render/textures";

/**
 * THE PIT — a ruined sanctum on a rock island in a lake of lava. A cracked flagstone dais with lava in the
 * joints, fluted columns (some standing, most broken), the great Lock gate in the distance, braziers,
 * war banners, steam off the lava, god rays, embers and a blood moon over layered matte ridges.
 */

// ------------------------------------------------------------------ small JS noise for mesh displacement
function hash3(x: number, y: number, z: number) {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(z | 0, 2147483647);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function noise3(x: number, y: number, z: number) {
  const xi = Math.floor(x),
    yi = Math.floor(y),
    zi = Math.floor(z);
  const xf = x - xi,
    yf = y - yi,
    zf = z - zi;
  const u = xf * xf * (3 - 2 * xf),
    v = yf * yf * (3 - 2 * yf),
    w = zf * zf * (3 - 2 * zf);
  const l = (a: number, b: number, t: number) => a + (b - a) * t;
  const c = (dx: number, dy: number, dz: number) => hash3(xi + dx, yi + dy, zi + dz);
  return l(l(l(c(0, 0, 0), c(1, 0, 0), u), l(c(0, 1, 0), c(1, 1, 0), u), v), l(l(c(0, 0, 1), c(1, 0, 1), u), l(c(0, 1, 1), c(1, 1, 1), u), v), w);
}
function fbm3(x: number, y: number, z: number) {
  return noise3(x, y, z) * 0.55 + noise3(x * 2.1, y * 2.1, z * 2.1) * 0.3 + noise3(x * 4.3, y * 4.3, z * 4.3) * 0.15;
}

/** Weld a primitive's vertices so displaced rocks get smooth, not faceted, normals. */
function smooth(geo: THREE.BufferGeometry) {
  geo.deleteAttribute("normal");
  geo.deleteAttribute("uv");
  return mergeVertices(geo);
}

/**
 * Displace a geometry with 3D noise (rocks, crags, rubble). The direction comes from the vertex position,
 * not its normal, so duplicated seam / cap vertices move together and the mesh never cracks open.
 */
function rockify(geo: THREE.BufferGeometry, amp: number, freq: number, seed: number) {
  const p = geo.attributes.position as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i),
      y = p.getY(i),
      z = p.getZ(i);
    const d = (fbm3(x * freq + seed, y * freq, z * freq) - 0.5) * 2 * amp;
    v.set(x, y, z);
    if (v.lengthSq() > 1e-6) v.normalize();
    p.setXYZ(i, x + v.x * d, y + v.y * d, z + v.z * d);
  }
  geo.computeVertexNormals();
  return geo;
}

export function createPit(renderer: THREE.WebGLRenderer, lowPower: boolean): Arena {
  const group = new THREE.Group();
  group.name = "arena:pit";
  const disposables: { dispose(): void }[] = [];
  const track = <T extends { dispose(): void }>(x: T) => (disposables.push(x), x);
  const uTime = { value: 0 };
  const tex = lowPower ? 512 : 1024;
  const r = rng(2026);
  const maxAniso = renderer.capabilities.getMaxAnisotropy();

  // ================================================================ materials
  const floorSet = flagstoneFloor(tex);
  Object.values(floorSet).forEach((t) => t && ((t as THREE.Texture).anisotropy = maxAniso));
  const floorMat = track(
    new THREE.MeshStandardMaterial({
      map: floorSet.map,
      normalMap: floorSet.normalMap,
      normalScale: new THREE.Vector2(1.2, 1.2),
      roughnessMap: floorSet.roughnessMap,
      roughness: 1,
      metalness: 0.0,
      emissiveMap: floorSet.emissiveMap,
      emissive: new THREE.Color(1, 1, 1),
      emissiveIntensity: 1.1,
    }),
  );
  const rock = rockSet(lowPower ? 256 : 512, 7);
  const stoneMat = (rx: number, ry: number) => {
    const m = new THREE.MeshStandardMaterial({ map: rock.map.clone(), normalMap: rock.normalMap.clone(), roughnessMap: rock.roughnessMap.clone(), roughness: 1, metalness: 0 });
    for (const t of [m.map!, m.normalMap!, m.roughnessMap!]) {
      t.repeat.set(rx, ry);
      t.needsUpdate = true;
    }
    return track(m);
  };
  const crag = rockSet(lowPower ? 256 : 512, 21, ["#1c1514", ["#2a201e", "#0d0909", "#33241f", "#160f0e"]]);
  const cragMat = track(new THREE.MeshStandardMaterial({ map: crag.map, normalMap: crag.normalMap, roughnessMap: crag.roughnessMap, roughness: 1, color: "#9a8a86" }));
  // lava-lit crag: the underside picks up an emissive glow by height (bottom = hot)
  cragMat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nvarying float vWY;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvWY = (modelMatrix * vec4(transformed, 1.)).y;");
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying float vWY;")
      .replace("#include <emissivemap_fragment>", "#include <emissivemap_fragment>\ntotalEmissiveRadiance += vec3(1.6, .32, .05) * pow(clamp((-1.2 - vWY) / 2.6, 0., 1.), 2.2);");
  };
  const ironMat = track(new THREE.MeshStandardMaterial({ color: "#2a2422", metalness: 0.9, roughness: 0.42 }));
  const goldMat = track(new THREE.MeshStandardMaterial({ color: "#a2782f", metalness: 1, roughness: 0.32 }));

  // ================================================================ the dais
  const floor = new THREE.Mesh(track(new THREE.CircleGeometry(7.5, 128)), floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  group.add(floor);
  // rune circle around the fighting zone
  const runeMat = track(
    new THREE.MeshBasicMaterial({ map: runeCircle(lowPower ? 1024 : 2048), color: new THREE.Color(2.4, 0.28, 0.36), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }),
  );
  const rune = new THREE.Mesh(track(new THREE.PlaneGeometry(6.6, 6.6)), runeMat);
  rune.rotation.x = -Math.PI / 2;
  rune.position.y = 0.01;
  group.add(rune);
  // skirt + a lower step + the crag the island stands on
  const skirt = new THREE.Mesh(track(new THREE.CylinderGeometry(7.5, 7.7, 0.7, 128, 1, true)), stoneMat(14, 0.5));
  skirt.position.y = -0.35;
  skirt.receiveShadow = true;
  group.add(skirt);
  const step = new THREE.Mesh(track(new THREE.RingGeometry(7.7, 9.0, 128, 1)), stoneMat(1, 1));
  step.rotation.x = -Math.PI / 2;
  step.position.y = -0.7;
  step.receiveShadow = true;
  group.add(step);
  const stepSkirt = new THREE.Mesh(track(new THREE.CylinderGeometry(9.0, 9.3, 0.8, 128, 1, true)), stoneMat(16, 0.5));
  stepSkirt.position.y = -1.1;
  group.add(stepSkirt);
  const islandGeo = rockify(new THREE.CylinderGeometry(9.3, 4.5, 7, 64, 10, true), 1.1, 0.35, 3);
  const island = new THREE.Mesh(track(islandGeo), cragMat);
  island.position.y = -5;
  group.add(island);

  // ================================================================ lava lake
  const lavaMat = track(new THREE.MeshStandardMaterial({ color: "#1a0d0a", roughness: 0.85, metalness: 0 }));
  lavaMat.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = uTime;
    sh.uniforms.uNoise = noiseUniform;
    sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vWP;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvWP = (modelMatrix * vec4(transformed, 1.)).xyz;");
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", `#include <common>\nvarying vec3 vWP;\nuniform float uTime;\n${NOISE}`)
      .replace(
        "#include <emissivemap_fragment>",
        /* glsl */ `#include <emissivemap_fragment>
        {
          vec2 p = vWP.xz * .09;
          float t = uTime * .035;
          vec2 q = vec2(fbm(p + vec2(t, -t * .6)), fbm(p + vec2(-t * .4, t) + 5.2));
          float n = fbm(p * 1.7 + q * 2.4 + vec2(t * 2., 0.));
          float crust = ridge(p * 3.1 + q * 1.5 - t);
          float heat = smoothstep(.5, .95, crust) * .9 + smoothstep(.55, .85, n) * .8;
          heat = clamp(heat, 0., 1.4);
          vec3 hot = mix(vec3(.9, .07, .01), vec3(4.5, 1.25, .18), smoothstep(.55, 1.2, heat));
          totalEmissiveRadiance += hot * heat * heat * 1.6;
          diffuseColor.rgb *= 1. - heat * .8;
        }`,
      );
  };
  const lava = new THREE.Mesh(track(new THREE.PlaneGeometry(420, 420, 1, 1)), lavaMat);
  lava.rotation.x = -Math.PI / 2;
  lava.position.y = -3.6;
  group.add(lava);

  // ================================================================ sky dome + blood moon
  const moonDir = new THREE.Vector3(-0.42, 0.25, -0.87).normalize();
  const skyMat = track(
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: { uTime, uNoise: noiseUniform, uMoon: { value: moonDir } },
      vertexShader: `varying vec3 vD; void main(){ vD = normalize(position); vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.); gl_Position = p.xyww; }`,
      fragmentShader: /* glsl */ `
        uniform float uTime; uniform vec3 uMoon; varying vec3 vD;
        ${NOISE}
        void main() {
          vec3 d = normalize(vD);
          float h = d.y;
          vec3 zen = vec3(.006, .004, .012), hor = vec3(.11, .02, .03), low = vec3(.2, .045, .02);
          vec3 c = mix(hor, zen, smoothstep(0., .55, h));
          c = mix(c, low, smoothstep(.06, -.08, h));
          // smoke clouds drifting across, lit red from below
          vec2 cp = d.xz / max(.12, h + .25) * 1.4;
          float cl = fbm(cp + vec2(uTime * .006, uTime * .002));
          float cl2 = fbm(cp * 2.3 - vec2(uTime * .01, 0.));
          float cloud = smoothstep(.45, .85, cl * .7 + cl2 * .45);
          c = mix(c, vec3(.05, .012, .016) + vec3(.16, .03, .02) * (1. - smoothstep(0., .4, h)), cloud * .8);
          // stars between the clouds
          float st = step(.9965, hash12(floor(d.xy * 900. + d.z * 300.)));
          c += st * (1. - cloud) * smoothstep(.1, .5, h) * .5;
          // blood moon: disc + limb darkening + maria + halo
          float m = dot(d, uMoon);
          float disc = smoothstep(.99935, .99955, m);
          vec2 mp = (d - uMoon * m).xy * 60.;
          float maria = fbm(mp * 1.3 + 3.);
          vec3 moonC = mix(vec3(1.5, .34, .22), vec3(.7, .1, .08), smoothstep(.35, .75, maria));
          moonC *= .55 + .45 * smoothstep(.99935, .9999, m);
          float halo = pow(max(m, 0.), 1500.) * .5 + pow(max(m, 0.), 120.) * .1 + pow(max(m, 0.), 10.) * .03;
          c += vec3(1., .18, .14) * halo * (1. - cloud * .6);
          c = mix(c, moonC, disc * (1. - cloud * .55));
          gl_FragColor = vec4(c, 1.);
        }`,
    }),
  );
  const sky = new THREE.Mesh(track(new THREE.SphereGeometry(180, 48, 24)), skyMat);
  sky.renderOrder = -10;
  sky.frustumCulled = false;
  group.add(sky);

  // ================================================================ matte-painting ridges (parallax layers)
  const ridgeLayers: [number, number, number, number, string, string, string, number][] = [
    // radius, height, yBase, seed, body, glow, rim, spires
    [150, 60, -14, 11, "#170a0c", "#3a0c08", "rgba(255,90,60,0.35)", 6],
    [110, 44, -10, 23, "#0f0608", "#5a1208", "rgba(255,110,60,0.45)", 9],
    [72, 30, -7, 37, "#080405", "#8a2008", "rgba(255,140,70,0.6)", 12],
  ];
  ridgeLayers.forEach(([rad, h, y0, seed, body, glow, rimC, sp], i) => {
    const t = ridgeMatte(2048, 512, seed, body, glow, rimC, sp);
    t.wrapS = THREE.RepeatWrapping;
    t.repeat.x = 2;
    const arc = Math.PI * 1.5;
    const m = new THREE.Mesh(
      track(new THREE.CylinderGeometry(rad, rad, h, 96, 1, true, Math.PI - arc / 2, arc)),
      track(new THREE.MeshBasicMaterial({ map: t, transparent: true, side: THREE.BackSide, fog: false, depthWrite: false, color: new THREE.Color(1, 1, 1).multiplyScalar(1 + i * 0.15) })),
    );
    m.position.y = y0 + h / 2;
    m.renderOrder = -9 + i;
    group.add(m);
  });

  // ================================================================ columns
  const shaftCache = new Map<string, THREE.BufferGeometry>();
  function shaftGeo(h: number, broken: boolean, seed: number) {
    const key = `${h.toFixed(2)}:${broken}:${seed}`;
    if (shaftCache.has(key)) return shaftCache.get(key)!;
    const g = new THREE.CylinderGeometry(0.43, 0.48, h, 28, Math.max(2, Math.round(h * 3)), false);
    const p = g.attributes.position as THREE.BufferAttribute;
    const top = h / 2;
    for (let i = 0; i < p.count; i++) {
      let x = p.getX(i),
        y = p.getY(i),
        z = p.getZ(i);
      const a = Math.atan2(z, x);
      const rr = Math.hypot(x, z);
      if (rr > 0.01) {
        // flutes + chipped edges
        const flute = 1 - 0.055 * Math.pow(0.5 + 0.5 * Math.cos(a * 20), 2);
        const chip = 1 - 0.06 * Math.max(0, fbm3(Math.cos(a) * 3 + seed, y * 2, Math.sin(a) * 3) - 0.55) * 4;
        x *= flute * chip;
        z *= flute * chip;
      }
      if (broken && y > top - 0.01) {
        // jagged snapped top (same offset for ring + cap vertices at the same angle)
        const jag = rr > 0.01 ? (noise3(Math.cos(a) * 2.2 + seed, Math.sin(a) * 2.2, seed) - 0.5) * 0.9 - Math.abs(Math.sin(a * 1.5 + seed)) * 0.35 : -0.2;
        y += jag;
      }
      p.setXYZ(i, x, y, z);
    }
    g.computeVertexNormals();
    track(g);
    shaftCache.set(key, g);
    return g;
  }
  const plinthGeo = track(new THREE.BoxGeometry(1.35, 0.45, 1.35));
  const capGeo = track(new THREE.BoxGeometry(1.25, 0.32, 1.25));
  const echinusGeo = track(new THREE.CylinderGeometry(0.62, 0.45, 0.28, 28));
  const colMat = stoneMat(2, 2.4);
  function column(x: number, z: number, h: number, broken: boolean, base = 0, tilt = 0) {
    const c = new THREE.Group();
    const pl = new THREE.Mesh(plinthGeo, colMat);
    pl.position.y = 0.22;
    const sh = new THREE.Mesh(shaftGeo(h, broken, Math.floor(r() * 50)), colMat);
    sh.position.y = 0.45 + h / 2;
    c.add(pl, sh);
    if (!broken) {
      const ec = new THREE.Mesh(echinusGeo, colMat);
      ec.position.y = 0.45 + h + 0.14;
      const cap = new THREE.Mesh(capGeo, colMat);
      cap.position.y = 0.45 + h + 0.44;
      c.add(ec, cap);
    }
    c.position.set(x, base, z);
    c.rotation.set(tilt * 0.6, r() * Math.PI, tilt);
    c.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        o.castShadow = !lowPower;
        o.receiveShadow = true;
      }
    });
    group.add(c);
    return c;
  }
  // ring of columns on the back half of the dais; the two either side of centre frame the Lock gate
  const colRing: [number, number, boolean, number][] = [
    // angle (deg, 0 = +x, 90 = straight behind), height, broken, tilt
    [8, 2.1, true, 0.04],
    [32, 5.6, true, -0.02],
    [55, 3.2, true, 0.05],
    [68, 7.2, false, 0],
    [112, 7.2, false, 0],
    [125, 4.4, true, -0.04],
    [148, 6.1, true, 0.02],
    [172, 1.6, true, -0.05],
  ];
  for (const [deg, h, broken, tilt] of colRing) {
    const a = THREE.MathUtils.degToRad(deg);
    column(Math.cos(a) * 6.75, -Math.sin(a) * 6.75, h, broken, 0, tilt);
  }
  // lintel across the two intact columns
  const lintelX = Math.cos(THREE.MathUtils.degToRad(68)) * 6.75;
  const lintelZ = -Math.sin(THREE.MathUtils.degToRad(68)) * 6.75;
  const lintel = new THREE.Mesh(track(rockify(new THREE.BoxGeometry(lintelX * 2 + 1.6, 0.75, 1.2, 24, 3, 4), 0.05, 2.2, 9)), stoneMat(3, 0.6));
  lintel.position.set(0, 0.45 + 7.2 + 0.6 + 0.37, lintelZ);
  lintel.castShadow = !lowPower;
  group.add(lintel);
  // keystone sigil on the lintel (gold padlock)
  const lock = new THREE.Group();
  const lockBody = new THREE.Mesh(track(new THREE.BoxGeometry(0.7, 0.55, 0.12)), goldMat);
  const shackle = new THREE.Mesh(track(new THREE.TorusGeometry(0.24, 0.06, 10, 24, Math.PI)), goldMat);
  shackle.position.y = 0.27;
  lock.add(lockBody, shackle);
  lock.position.set(0, lintel.position.y, lintelZ + 0.62);
  group.add(lock);
  // columns standing in the lava, further out
  for (let i = 0; i < 10; i++) {
    const a = THREE.MathUtils.degToRad(-30 + r() * 240);
    const d = 13 + r() * 14;
    const x = Math.cos(a) * d,
      z = -Math.sin(a) * d;
    if (Math.abs(x) < 5 && z < -14 && z > -22) continue; // keep the gate view clear
    column(x, z, 3 + r() * 6, r() < 0.8, -3.7, (r() - 0.5) * 0.25);
  }
  // fallen column drums lying on the dais (away from the fighting lane)
  const drumGeo = track(rockify(shaftGeo(1.1, true, 3).clone(), 0.07, 2.5, 6));
  const drums: [number, number, number, number][] = [
    [-5.6, -3.3, 0.3, 0.7],
    [-4.7, -4.6, 1.2, 0.1],
    [5.4, -4.1, -0.4, 0.4],
  ];
  for (const [x, z, ry, rz] of drums) {
    const d = new THREE.Mesh(drumGeo, colMat);
    d.position.set(x, 0.45, z);
    d.rotation.set(Math.PI / 2, ry, rz);
    d.castShadow = !lowPower;
    d.receiveShadow = true;
    group.add(d);
  }
  // rubble (instanced)
  const rubbleGeo = track(rockify(smooth(new THREE.IcosahedronGeometry(1, 3)), 0.3, 1.8, 4));
  const rubble = new THREE.InstancedMesh(rubbleGeo, colMat, 70);
  const mtx = new THREE.Matrix4();
  for (let i = 0; i < 70; i++) {
    let x = 0,
      z = 0;
    do {
      const a = THREE.MathUtils.degToRad(-25 + r() * 230);
      const d = 4.8 + r() * 4;
      x = Math.cos(a) * d;
      z = -Math.sin(a) * d;
    } while (Math.abs(z) < 1.6 && Math.abs(x) < 5.2);
    const s = 0.06 + Math.pow(r(), 2.5) * 0.3;
    const y = Math.hypot(x, z) > 7.6 ? -0.7 : 0;
    mtx.compose(new THREE.Vector3(x, y + s * 0.4, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(r() * 6, r() * 6, r() * 6)), new THREE.Vector3(s, s * (0.6 + r() * 0.5), s));
    rubble.setMatrixAt(i, mtx);
  }
  rubble.castShadow = !lowPower;
  rubble.receiveShadow = true;
  group.add(rubble);

  // ================================================================ THE LOCK — the great gate in the distance
  const gate = new THREE.Group();
  const outcrop = new THREE.Mesh(track(rockify(new THREE.CylinderGeometry(4.5, 7, 6, 40, 6), 0.9, 0.4, 12)), cragMat);
  outcrop.position.y = -2.6;
  const ringGeo = track(rockify(new THREE.TorusGeometry(4.6, 0.7, 20, 72), 0.12, 1.4, 5));
  const ringMat = stoneMat(8, 1);
  ringMat.emissive.set("#5a0610");
  ringMat.emissiveIntensity = 0.6;
  const ring = new THREE.Mesh(ringGeo, ringMat);
  ring.position.y = 4.4;
  // rune blocks set into the ring: emissive, pulse with the heartbeat
  const runeBlockMat = track(new THREE.MeshStandardMaterial({ color: "#1a0a0a", emissive: new THREE.Color("#d0102a"), emissiveIntensity: 1.6, roughness: 0.6 }));
  const blocks = new THREE.InstancedMesh(track(new THREE.BoxGeometry(0.16, 0.42, 0.12)), runeBlockMat, 24);
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    if (Math.sin(a) < -0.55) {
      blocks.setMatrixAt(i, new THREE.Matrix4().makeScale(0, 0, 0));
      continue;
    }
    mtx.compose(new THREE.Vector3(Math.cos(a) * 4.6, 4.4 + Math.sin(a) * 4.6, 0.72), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), a + Math.PI / 2), new THREE.Vector3(1, 1, 1));
    blocks.setMatrixAt(i, mtx);
  }
  // the seal: a slow-turning ring of red light inside the gate
  const sealMat = track(
    new THREE.MeshBasicMaterial({ map: runeCircle(1024), color: new THREE.Color(2.2, 0.22, 0.34), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }),
  );
  const seal = new THREE.Mesh(track(new THREE.PlaneGeometry(8, 8)), sealMat);
  seal.position.y = 4.4;
  gate.add(outcrop, ring, blocks, seal);
  gate.position.set(0, -0.6, -24);
  gate.traverse((o) => (o.castShadow = false));
  group.add(gate);
  // stepping-stone crags around the island
  for (let i = 0; i < 14; i++) {
    const a = THREE.MathUtils.degToRad(-40 + r() * 260);
    const d = 11 + r() * 22;
    const s = 1 + r() * 2.5;
    const m = new THREE.Mesh(track(rockify(new THREE.CylinderGeometry(s * 0.6, s, s * 2.5, 20, 4), s * 0.35, 0.5, i)), cragMat);
    m.position.set(Math.cos(a) * d, -3.6 + s * 0.6, -Math.sin(a) * d);
    m.rotation.y = r() * 6;
    group.add(m);
  }

  // ================================================================ braziers with animated fire
  const fireMat = track(
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: { uTime, uNoise: noiseUniform, uSeed: { value: 0 } },
      vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`,
      fragmentShader: /* glsl */ `
        uniform float uTime, uSeed; varying vec2 vUv;
        ${NOISE}
        void main() {
          vec2 uv = vUv;
          float t = uTime + uSeed * 13.;
          float n = fbm(vec2(uv.x * 3.2 + uSeed, uv.y * 2.2 - t * 2.1));
          float n2 = fbm(vec2(uv.x * 7. - uSeed, uv.y * 5. - t * 3.4));
          // tongues of flame: a tapering body, torn up by two scrolling noise fields
          float x = (uv.x - .5) * 2. + (n - .5) * 1.1 * uv.y;
          float w = .5 * (1. - uv.y) + .03;
          float body = smoothstep(w, w * .15, abs(x));
          float heat = body * smoothstep(1., .05, uv.y * 1.1 + (n2 - .5) * .8);
          heat = pow(clamp(heat, 0., 1.), 1.5) * smoothstep(0., .18, uv.y);
          vec3 c = mix(vec3(.9, .07, .01), vec3(2.4, .7, .1), smoothstep(.1, .5, heat));
          c = mix(c, vec3(3.2, 1.9, .65), smoothstep(.6, .95, heat));
          gl_FragColor = vec4(c * heat, 1.);
        }`,
    }),
  );
  const fireGeo = track(new THREE.PlaneGeometry(1, 1.8));
  fireGeo.translate(0, 0.9, 0);
  const bowlGeo = track(
    new THREE.LatheGeometry(
      [
        new THREE.Vector2(0.06, 0),
        new THREE.Vector2(0.28, 0.04),
        new THREE.Vector2(0.48, 0.16),
        new THREE.Vector2(0.56, 0.32),
        new THREE.Vector2(0.6, 0.36),
        new THREE.Vector2(0.52, 0.34),
      ],
      32,
    ),
  );
  const coalMat = track(new THREE.MeshStandardMaterial({ color: "#100604", emissive: new THREE.Color(3, 0.7, 0.1), emissiveIntensity: 1, roughness: 1 }));
  const coalGeo = track(rockify(new THREE.SphereGeometry(0.42, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), 0.08, 5, 2));
  const fires: { mesh: THREE.Mesh; light?: THREE.PointLight; seed: number; base: number }[] = [];
  const brazierSpots: [number, number, boolean][] = [
    [-4.1, -3.8, !lowPower],
    [4.1, -3.8, !lowPower],
    [-7.2, 1.6, false],
    [7.2, 1.6, false],
  ];
  brazierSpots.forEach(([x, z, lit], i) => {
    const b = new THREE.Group();
    // tripod legs + column + bowl
    for (let k = 0; k < 3; k++) {
      const leg = new THREE.Mesh(track(new THREE.CylinderGeometry(0.035, 0.05, 1.35, 6)), ironMat);
      const a = (k / 3) * Math.PI * 2;
      leg.position.set(Math.cos(a) * 0.22, 0.62, Math.sin(a) * 0.22);
      leg.rotation.set(Math.sin(a) * 0.32, 0, -Math.cos(a) * 0.32);
      b.add(leg);
    }
    const ringBand = new THREE.Mesh(track(new THREE.TorusGeometry(0.2, 0.03, 6, 20)), ironMat);
    ringBand.rotation.x = Math.PI / 2;
    ringBand.position.y = 0.55;
    const bowl = new THREE.Mesh(bowlGeo, ironMat);
    bowl.position.y = 1.18;
    const coals = new THREE.Mesh(coalGeo, coalMat);
    coals.position.y = 1.38;
    coals.scale.set(1.1, 0.35, 1.1);
    b.add(ringBand, bowl, coals);
    const fm = fireMat.clone();
    fm.uniforms.uTime = uTime;
    fm.uniforms.uNoise = noiseUniform;
    fm.uniforms.uSeed = { value: i * 1.7 + 0.3 };
    track(fm);
    const fire = new THREE.Mesh(fireGeo, fm);
    fire.position.y = 1.4;
    fire.scale.set(0.85, 0.95, 1);
    b.add(fire);
    let light: THREE.PointLight | undefined;
    if (lit) {
      light = new THREE.PointLight("#ff7a2e", 14, 9, 1.8);
      light.position.y = 2.1;
      b.add(light);
    }
    b.traverse((o) => {
      if ((o as THREE.Mesh).isMesh && o !== fire) o.castShadow = !lowPower;
    });
    b.position.set(x, 0, z);
    group.add(b);
    fires.push({ mesh: fire, light, seed: i * 1.7, base: 14 });
  });

  // ================================================================ war banners
  const bannerMats: THREE.MeshStandardMaterial[] = [];
  const bannerGeo = track(new THREE.PlaneGeometry(1.15, 3.8, 8, 28));
  bannerGeo.translate(0, -1.9, 0); // pivot at the top edge
  function banner(x: number, y: number, z: number, ry: number, cloth: string, trim: string, seed: number) {
    const m = track(new THREE.MeshStandardMaterial({ map: bannerTex(256, 840, cloth, trim, seed), side: THREE.DoubleSide, alphaTest: 0.5, roughness: 0.9, metalness: 0 }));
    m.onBeforeCompile = (sh) => {
      sh.uniforms.uTime = uTime;
      sh.uniforms.uSeed = { value: seed * 0.37 };
      sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nuniform float uTime, uSeed;").replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        float hang = clamp(-position.y / 3.8, 0., 1.);
        float wv = sin(uTime * 1.7 + position.y * 1.6 + uSeed * 6.) * .5 + sin(uTime * 2.9 + position.x * 3. + position.y * 2.3 + uSeed) * .25;
        transformed.z += wv * .16 * hang;
        transformed.x += sin(uTime * 1.1 + uSeed * 3.) * .05 * hang * hang;`,
      );
    };
    m.customProgramCacheKey = () => "banner";
    bannerMats.push(m);
    const b = new THREE.Mesh(bannerGeo, m);
    b.position.set(x, y, z);
    b.rotation.y = ry;
    b.castShadow = !lowPower;
    group.add(b);
    // iron hanging rod
    const rod = new THREE.Mesh(track(new THREE.CylinderGeometry(0.035, 0.035, 1.5, 8)), ironMat);
    rod.rotation.z = Math.PI / 2;
    rod.position.set(x, y + 0.04, z);
    rod.rotation.y = ry;
    group.add(rod);
  }
  // on the faces of the two gate columns
  for (const s of [-1, 1]) banner(s * lintelX, 5.6, lintelZ + 0.6, 0, "#6a0d16", "#c9973e", s > 0 ? 3 : 4);
  // on poles at the back corners of the dais
  for (const s of [-1, 1]) {
    const px = s * 4.0,
      pz = -6.7;
    const pole = new THREE.Mesh(track(new THREE.CylinderGeometry(0.06, 0.08, 5.6, 8)), ironMat);
    pole.position.set(px, 2.8, pz);
    pole.castShadow = !lowPower;
    const finial = new THREE.Mesh(track(new THREE.ConeGeometry(0.1, 0.35, 8)), goldMat);
    finial.position.set(px, 5.75, pz);
    group.add(pole, finial);
    banner(px, 5.3, pz + 0.12, 0, "#2b0a10", "#e5384f", s > 0 ? 8 : 9);
  }

  // ================================================================ steam, mist and god rays
  const mistMat = track(
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { uTime, uNoise: noiseUniform, uColor: { value: new THREE.Color("#a33a1e") }, uAlpha: { value: 0.5 }, uSeed: { value: 0 } },
      vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`,
      fragmentShader: /* glsl */ `
        uniform float uTime, uAlpha, uSeed; uniform vec3 uColor; varying vec2 vUv;
        ${NOISE}
        void main() {
          vec2 p = vUv * vec2(3., 1.5) + vec2(uSeed, -uTime * .05);
          float n = fbm(p + vec2(vnoise(p * 1.7 + uTime * .03)));
          float edge = smoothstep(0., .25, vUv.x) * smoothstep(1., .75, vUv.x) * smoothstep(0., .3, vUv.y) * smoothstep(1., .45, vUv.y);
          float a = smoothstep(.35, .8, n) * edge * uAlpha;
          gl_FragColor = vec4(uColor * (1. + (1. - vUv.y) * 1.5), a);
        }`,
    }),
  );
  const mists: THREE.Mesh[] = [];
  const mistGeo = track(new THREE.PlaneGeometry(1, 1));
  const addMist = (x: number, y: number, z: number, w: number, h: number, color: string, alpha: number, seed: number) => {
    const m = mistMat.clone();
    m.uniforms.uTime = uTime;
    m.uniforms.uNoise = noiseUniform;
    m.uniforms.uColor = { value: new THREE.Color(color) };
    m.uniforms.uAlpha = { value: alpha };
    m.uniforms.uSeed = { value: seed };
    track(m);
    const mesh = new THREE.Mesh(mistGeo, m);
    mesh.scale.set(w, h, 1);
    mesh.position.set(x, y, z);
    group.add(mesh);
    mists.push(mesh);
  };
  // steam off the lava ring around the island (billboarded each frame)
  const nMist = lowPower ? 5 : 9;
  for (let i = 0; i < nMist; i++) {
    const a = THREE.MathUtils.degToRad(-30 + (i / (nMist - 1)) * 240);
    const d = 10 + r() * 4;
    addMist(Math.cos(a) * d, -1.6, -Math.sin(a) * d, 9 + r() * 6, 5 + r() * 3, "#9c3418", 0.32, i * 3.1);
  }
  // distant smoke banks in front of the ridges
  for (let i = 0; i < 5; i++) addMist(-40 + i * 20 + r() * 6, 2, -45 - r() * 10, 30, 14, "#4a1410", 0.4, 40 + i);

  // god rays from the moon, plus a red shaft falling through the gate
  const rayMat = track(
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: { uTime, uNoise: noiseUniform, uColor: { value: new THREE.Color(0.55, 0.2, 0.22) }, uSeed: { value: 0 } },
      vertexShader: `varying vec2 vUv; varying float vNV;
        void main(){ vUv = uv; vec4 mv = modelViewMatrix * vec4(position, 1.);
          vNV = abs(dot(normalize(normalMatrix * normal), normalize(-mv.xyz)));
          gl_Position = projectionMatrix * mv; }`,
      fragmentShader: /* glsl */ `
        uniform float uTime, uSeed; uniform vec3 uColor; varying vec2 vUv; varying float vNV;
        ${NOISE}
        void main() {
          float across = pow(vNV, 2.5); // soft edges: bright where we look through the shaft's core
          float along = smoothstep(0., .35, vUv.y) * smoothstep(1., .7, vUv.y);
          float dust = .55 + .45 * fbm(vec2(vUv.x * 4. + uSeed, vUv.y * 2. - uTime * .04));
          gl_FragColor = vec4(uColor * across * along * dust * .1, 1.);
        }`,
    }),
  );
  const rays: THREE.Mesh[] = [];
  const addRay = (from: THREE.Vector3, to: THREE.Vector3, r0: number, r1: number, color: THREE.Color, seed: number) => {
    const m = rayMat.clone();
    m.uniforms.uTime = uTime;
    m.uniforms.uNoise = noiseUniform;
    m.uniforms.uColor = { value: color };
    m.uniforms.uSeed = { value: seed };
    track(m);
    const g = track(new THREE.CylinderGeometry(r0, r1, from.distanceTo(to), 24, 1, true));
    const mesh = new THREE.Mesh(g, m);
    mesh.position.copy(from).add(to).multiplyScalar(0.5);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), from.clone().sub(to).normalize());
    group.add(mesh);
    rays.push(mesh);
  };
  const moonFar = moonDir.clone().multiplyScalar(60);
  addRay(moonFar.clone().add(new THREE.Vector3(0, 0, 0)), new THREE.Vector3(-5, -1, -14), 2, 3.5, new THREE.Color(0.5, 0.16, 0.18), 1);
  addRay(moonFar.clone().add(new THREE.Vector3(6, -2, 0)), new THREE.Vector3(4, -1, -12), 1.5, 3, new THREE.Color(0.38, 0.12, 0.14), 2);
  addRay(new THREE.Vector3(0, 30, -24), new THREE.Vector3(0, -2, -24), 1.2, 2.6, new THREE.Color(0.6, 0.05, 0.1), 3);

  // ================================================================ embers (GPU-animated points)
  const emberMat = track(
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { uTime, uScale: { value: renderer.getPixelRatio() * 60 } },
      vertexShader: /* glsl */ `
        uniform float uTime, uScale;
        attribute vec4 aSeed; // speed, phase, size, height
        varying float vHeat;
        varying float vNear;
        void main() {
          vec3 p = position;
          float life = fract(uTime * aSeed.x / aSeed.w + aSeed.y);
          p.y += life * aSeed.w;
          p.x += sin(uTime * 1.3 + aSeed.y * 40.) * .35 * life + sin(uTime * .4 + aSeed.y * 9.) * .6 * life;
          p.z += cos(uTime * 1.1 + aSeed.y * 30.) * .25 * life;
          vHeat = (1. - life) * (.6 + .4 * sin(uTime * 14. + aSeed.y * 100.));
          vec4 mv = modelViewMatrix * vec4(p, 1.);
          // clamp size and fade out embers that drift right past the lens (no giant white discs)
          gl_PointSize = min(aSeed.z * uScale / -mv.z * (.4 + .6 * (1. - life)), 18.);
          vNear = smoothstep(1.2, 3.5, -mv.z);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        varying float vHeat; varying float vNear;
        void main() {
          // analytic falloff (a sprite texture on a tiny point samples a coarse mip and draws a square)
          float d = length(gl_PointCoord - .5) * 2.;
          float f = max(0., 1. - d);
          float a = f * f * .7 + smoothstep(.45, 0., d) * .3;
          vec3 c = mix(vec3(2.2, .35, .05), vec3(4., 2., .6), vHeat);
          gl_FragColor = vec4(c * a * vHeat * vNear, 1.);
        }`,
    }),
  );
  const makeEmbers = (n: number, spawn: (i: number) => [number, number, number], speed: [number, number], height: [number, number], size: [number, number]) => {
    const pos = new Float32Array(n * 3);
    const seed = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) {
      const [x, y, z] = spawn(i);
      pos.set([x, y, z], i * 3);
      seed.set([speed[0] + r() * (speed[1] - speed[0]), r(), size[0] + r() * (size[1] - size[0]), height[0] + r() * (height[1] - height[0])], i * 4);
    }
    const g = track(new THREE.BufferGeometry());
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setAttribute("aSeed", new THREE.BufferAttribute(seed, 4));
    const pts = new THREE.Points(g, emberMat);
    pts.frustumCulled = false;
    group.add(pts);
  };
  // from the lava all around
  makeEmbers(lowPower ? 220 : 600, () => [(r() - 0.5) * 50, -3.4, -r() * 40 + 6], [0.5, 1.4], [6, 14], [0.04, 0.11]);
  // over the dais (drifting through the fight)
  makeEmbers(lowPower ? 60 : 160, () => [(r() - 0.5) * 16, -1 + r() * 2, -r() * 8 + 2], [0.3, 0.8], [5, 9], [0.03, 0.07]);
  // brazier sparks
  for (const [x, z] of brazierSpots) makeEmbers(lowPower ? 14 : 30, () => [x + (r() - 0.5) * 0.4, 1.5, z + (r() - 0.5) * 0.4], [0.8, 1.8], [1.5, 3.5], [0.03, 0.06]);

  // ================================================================ lava glow light (backlights the set)

  // ================================================================ perf: only fighters cast shadows; bake the static set
  group.traverse((o) => (o.castShadow = false));
  const keep = new Set<THREE.Object3D>([floor, lava, sky, rune, seal, ...fires.map((f) => f.mesh), ...mists, ...rays]);
  floor.receiveShadow = true; // the only shadow receiver: fighters cast onto the dais
  group.traverse((o) => o !== floor && (o.receiveShadow = false));
  mergeStatic(group, (m) => keep.has(m) || m.material instanceof THREE.ShaderMaterial || bannerMats.includes(m.material as THREE.MeshStandardMaterial));
  const embers: THREE.Points[] = [];
  group.traverse((o) => (o as THREE.Points).isPoints && embers.push(o as THREE.Points));
  /** 0 (weakest) … 5: drop the overdraw-heavy layers first */
  function setQuality(tier: number) {
    for (const m of mists) m.visible = tier >= 2;
    for (const m of rays) m.visible = tier >= 3;
    embers.forEach((e, i) => (e.visible = tier >= 1 || i < 2));
  }

  // ================================================================ per-frame
  const tmp = new THREE.Vector3();
  const wp = new THREE.Vector3();
  function update(t: number, _dt: number, camera: THREE.Camera) {
    uTime.value = t;
    const fov = (camera as THREE.PerspectiveCamera).fov ?? 32;
    emberMat.uniforms.uScale.value = renderer.domElement.height / (2 * Math.tan(THREE.MathUtils.degToRad(fov / 2)));
    // floor veins and gate runes breathe like a slow heartbeat
    const beat = Math.pow(Math.max(0, Math.sin(t * 2.1)), 12) + Math.pow(Math.max(0, Math.sin(t * 2.1 - 0.5)), 12) * 0.6;
    floorMat.emissiveIntensity = 1.1 + Math.sin(t * 0.7) * 0.2 + beat * 0.45;
    runeBlockMat.emissiveIntensity = 1.4 + beat * 2;
    runeMat.color.setRGB(2.2 + beat * 1.4, 0.26 + beat * 0.1, 0.34 + beat * 0.1);
    seal.rotation.z = t * 0.05;
    coalMat.emissiveIntensity = 0.85 + Math.sin(t * 9) * 0.08 + Math.sin(t * 23) * 0.05;
    // camera-facing (Y-locked) fire and steam cards
    camera.getWorldPosition(tmp);
    for (const f of fires) {
      f.mesh.getWorldPosition(wp);
      f.mesh.rotation.y = Math.atan2(tmp.x - wp.x, tmp.z - wp.z);
      if (f.light) f.light.intensity = f.base * (0.8 + Math.sin(t * 11 + f.seed) * 0.1 + Math.sin(t * 27 + f.seed * 3) * 0.08 + Math.sin(t * 4.3 + f.seed) * 0.08);
    }
    for (const m of mists) m.rotation.y = Math.atan2(tmp.x - m.position.x, tmp.z - m.position.z);
  }

  return {
    id: "pit",
    name: "The Pit",
    group,
    env: {
      zenith: "#06050c",
      horizon: "#2a0c10",
      ground: "#3a1206",
      panels: [
        ["#ffd2b8", 2.4, [-6, 7, 8], [8, 4]], // key softbox (front-left, high)
        ["#ff5a1c", 3.0, [0, -3, -10], [26, 4]], // lava glow from behind/below
        ["#8fa2ff", 1.6, [-10, 9, -14], [6, 6]], // cold moonlit sky patch
        ["#e5384f", 1.8, [10, 2, -4], [3, 8]], // red strip on the right
      ],
    },
    grade: {
      exposure: 0.95,
      lift: [0.012, 0.004, 0.008],
      gamma: [1.02, 0.98, 0.97],
      gain: [1.04, 0.98, 0.95],
      saturation: 1.08,
      contrast: 1.1,
      shadowTint: [0.01, -0.004, 0.012],
      highlightTint: [0.02, 0.008, -0.01],
      vignette: 0.3,
      bloom: { strength: 0.6, radius: 0.55, threshold: 0.9 },
    },
    fog: { color: "#1a0909", density: 0.014 },
    lighting: {
      key: { color: "#ffe2cc", intensity: 1.8, pos: [-3.5, 7.5, 6.5] },
      back: { color: "#9fb0ff", intensity: 1.4, pos: [-5, 6, -9] },
      hemi: { sky: "#3a3550", ground: "#5a1a0a", intensity: 0.7 },
      envIntensity: 0.55,
    },
    update,
    setQuality,
    dispose() {
      disposables.forEach((d) => d.dispose());
      for (const s of [floorSet, rock, crag]) Object.values(s).forEach((t) => (t as THREE.Texture | undefined)?.dispose());
      group.removeFromParent();
    },
  };
}
