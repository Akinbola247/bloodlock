import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import * as SkeletonUtils from "three/examples/jsm/utils/SkeletonUtils.js";
import type { FighterDef } from "../data/fighters";
import { POWERS, type PowerSpec } from "./powers";
import { radial } from "./render/textures";
import { buildMoves } from "./anim/moves";

/**
 * Accent rim light as a fresnel term in the fighter's own material: it outlines the silhouette in the
 * fighter's colour (stronger on upward-facing edges, like a light from above-behind) and costs a few ALU
 * ops instead of a per-pixel point light on every surface in the arena.
 */
function addRim(mat: THREE.Material, color: string) {
  if (mat.userData.rim) return;
  const rim = { value: new THREE.Color(color).multiplyScalar(1.1) };
  mat.userData.rim = rim;
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uRim = rim;
    sh.fragmentShader = sh.fragmentShader.replace("#include <common>", "#include <common>\nuniform vec3 uRim;").replace(
      "#include <emissivemap_fragment>",
      `#include <emissivemap_fragment>
      {
        // the smooth geometric normal, not the normal-mapped one: normal-map detail at the silhouette made the
        // rim sparkle (very visible when a phone upscales the frame)
        float facing = clamp(dot(nonPerturbedNormal, normalize(vViewPosition)), 0., 1.);
        float fr = pow(1. - facing, 3.);
        totalEmissiveRadiance += uRim * fr * (.45 + .55 * clamp(nonPerturbedNormal.y + .35, 0., 1.));
      }`,
    );
  };
  mat.needsUpdate = true;
}

/**
 * Original (pre-T-pose) arm directions per model, glTF axes (+Z forward, +X = fighter's left), from the
 * asset-pipeline landmarks: [upper arm, forearm]. Ironhand came from a Meshy rig with no landmark file,
 * so he uses the average of the others.
 */
type ArmDirs = Record<"l" | "r", [[number, number, number], [number, number, number]]>;
const ARMS_DOWN: Record<string, ArmDirs> = {
  nyxa: { l: [[0.336, -0.892, -0.303], [0.329, -0.941, 0.082]], r: [[-0.253, -0.952, -0.173], [-0.2, -0.967, 0.154]] },
  korran: { l: [[0.438, -0.824, -0.36], [0.242, -0.968, 0.069]], r: [[-0.455, -0.853, 0.256], [0.063, -0.974, 0.22]] },
  harmattan: { l: [[0.231, -0.885, -0.404], [0.181, -0.968, -0.175]], r: [[-0.269, -0.962, 0.037], [-0.179, -0.98, 0.085]] },
  // fallback only; models without landmarks are fitted from the mesh (fitArmsDown)
  default: { l: [[0.33, -0.87, -0.35], [0.25, -0.96, 0]], r: [[-0.33, -0.92, 0.04], [-0.1, -0.97, 0.15]] },
};

/**
 * No landmarks for this model: recover the original arm pose from the mesh itself. In the right pose the
 * triangles that join hand-weighted coat to body-weighted coat shrink back to normal size, so search arm
 * angles (per side) for the smallest total squared length of those boundary edges.
 */
function fitArmsDown(sm: THREE.SkinnedMesh): ArmDirs {
  const geo = sm.geometry;
  const bones = sm.skeleton.bones;
  const idx = (n: string) => bones.findIndex((b) => b.name.replace(/^mixamorig:?/, "") === n);
  const head = bones.map((_, i) => new THREE.Vector3().setFromMatrixPosition(sm.skeleton.boneInverses[i].clone().invert()).applyMatrix4(sm.bindMatrixInverse));
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const si = geo.attributes.skinIndex as THREE.BufferAttribute;
  const sw = geo.attributes.skinWeight as THREE.BufferAttribute;
  const index = geo.index;
  const out = { ...ARMS_DOWN.default } as ArmDirs;
  if (!index) return out;
  const D = THREE.MathUtils.degToRad;
  for (const side of ["l", "r"] as const) {
    const P = side === "l" ? "Left" : "Right";
    const sx = side === "l" ? 1 : -1;
    const [ia, ifo, ih] = [idx(`${P}Arm`), idx(`${P}ForeArm`), idx(`${P}Hand`)];
    const sh = head[ia],
      el = head[ifo],
      wr = head[ih];
    const wArm = (k: number) => {
      let a = 0,
        f = 0;
      for (let c = 0; c < 4; c++) {
        const b = si.getComponent(k, c),
          w = sw.getComponent(k, c);
        if (b === ia) a += w;
        else if (b === ifo || b === ih) f += w;
      }
      return [a, f] as const;
    };
    // boundary edges: one end mostly on this arm, the other barely
    const edges: [number, number][] = [];
    const armW = new Float32Array(pos.count);
    for (let k = 0; k < pos.count; k++) {
      const [a, f] = wArm(k);
      armW[k] = a + f;
    }
    for (let t = 0; t < index.count; t += 3) {
      const tri = [index.getX(t), index.getX(t + 1), index.getX(t + 2)];
      for (let e = 0; e < 3; e++) {
        const i = tri[e],
          j = tri[(e + 1) % 3];
        if ((armW[i] > 0.5 && armW[j] < 0.1) || (armW[j] > 0.5 && armW[i] < 0.1)) edges.push([i, j]);
      }
    }
    if (edges.length < 20) continue;
    const verts = [...new Set(edges.flat())];
    const base = new Map(verts.map((k) => [k, new THREE.Vector3().fromBufferAttribute(pos, k)]));
    const weights = new Map(verts.map((k) => [k, wArm(k)]));
    const dirOf = (abd: number, flex: number) => new THREE.Vector3(Math.sin(D(abd)) * sx, -Math.cos(D(abd)), 0).applyAxisAngle(new THREE.Vector3(sx, 0, 0), D(-flex) * sx).normalize();
    let best = Infinity;
    for (let abd = 4; abd <= 48; abd += 4)
      for (let flex = -30; flex <= 30; flex += 7.5)
        for (const bend of [0, 12, 25, 40]) {
          const up1 = dirOf(abd, flex);
          const fo1 = dirOf(Math.max(0, abd - 8), flex + bend);
          const R1 = new THREE.Quaternion().setFromUnitVectors(el.clone().sub(sh).normalize(), up1);
          const el1 = el.clone().sub(sh).applyQuaternion(R1).add(sh);
          const R2 = new THREE.Quaternion().setFromUnitVectors(wr.clone().sub(el).normalize().applyQuaternion(R1), fo1).multiply(R1);
          const moved = new Map<number, THREE.Vector3>();
          for (const k of verts) {
            const [a, f] = weights.get(k)!;
            const v = base.get(k)!;
            const va = v.clone().sub(sh).applyQuaternion(R1).add(sh);
            const vf = v.clone().sub(el).applyQuaternion(R2).add(el1);
            moved.set(k, v.clone().multiplyScalar(1 - a - f).addScaledVector(va, a).addScaledVector(vf, f));
          }
          let e2 = 0;
          for (const [i, j] of edges) e2 += moved.get(i)!.distanceToSquared(moved.get(j)!);
          if (e2 < best) {
            best = e2;
            out[side] = [up1.toArray() as [number, number, number], fo1.toArray() as [number, number, number]];
          }
        }
  }
  return out;
}

/**
 * Undo the "coat wing". The fighters were modelled arms-down; converting them to the T-pose rest dragged
 * the coat / robe vertices that sat beside each hand up into a flat sheet under the arm, weighted to the
 * hand. Any arm movement then folds that sheet through the body. Here each arm is swung back to its
 * original pose (linear-blend skinning, CPU, once per shared geometry); vertices that then lie outside the
 * arm and hand are coat: they get their original position back (normal rotated with them) and are bound
 * to the nearest torso / leg bone instead.
 */
function restoreCoat(sm: THREE.SkinnedMesh, dirs: ArmDirs | null) {
  const geo = sm.geometry;
  if (geo.userData.coatFixed) return 0;
  geo.userData.coatFixed = true;
  if (!dirs) dirs = fitArmsDown(sm);
  const bones = sm.skeleton.bones;
  const idx = (n: string) => bones.findIndex((b) => b.name.replace(/^mixamorig:?/, "") === n);
  const head = bones.map((_, i) => new THREE.Vector3().setFromMatrixPosition(sm.skeleton.boneInverses[i].clone().invert()).applyMatrix4(sm.bindMatrixInverse));
  const childOf = (i: number) => bones.findIndex((b) => b.parent === bones[i]);
  const line = new THREE.Line3();
  const tmp = new THREE.Vector3();
  const segDist = (v: THREE.Vector3, a: THREE.Vector3, b: THREE.Vector3) => (line.set(a, b), line.closestPointToPoint(v, true, tmp).distanceTo(v));
  // body bones that can take over coat vertices
  const body = ["Hips", "Spine", "Spine1", "Spine2", "Neck", "LeftUpLeg", "RightUpLeg", "LeftLeg", "RightLeg"].map(idx).filter((i) => i >= 0);
  const bodySeg = body.map((i) => [i, head[i], head[Math.max(0, childOf(i))]] as const);

  type Xf = (p: THREE.Vector3) => THREE.Vector3;
  const xf = new Map<number, { pos: Xf; rot: THREE.Quaternion }>();
  const limbs: { up: [THREE.Vector3, THREE.Vector3]; fore: [THREE.Vector3, THREE.Vector3]; hand: [THREE.Vector3, THREE.Vector3]; len: number }[] = [];
  for (const side of ["l", "r"] as const) {
    const P = side === "l" ? "Left" : "Right";
    const [ia, ifo, ih] = [idx(`${P}Arm`), idx(`${P}ForeArm`), idx(`${P}Hand`)];
    if (ia < 0 || ifo < 0 || ih < 0) continue;
    const sh = head[ia],
      el = head[ifo],
      wr = head[ih];
    const up0 = el.clone().sub(sh).normalize();
    const fo0 = wr.clone().sub(el).normalize();
    const up1 = new THREE.Vector3(...dirs[side][0]).normalize();
    const fo1 = new THREE.Vector3(...dirs[side][1]).normalize();
    const R1 = new THREE.Quaternion().setFromUnitVectors(up0, up1);
    const el1 = el.clone().sub(sh).applyQuaternion(R1).add(sh);
    const R2 = new THREE.Quaternion().setFromUnitVectors(fo0.clone().applyQuaternion(R1), fo1).multiply(R1);
    const wr1 = wr.clone().sub(el).applyQuaternion(R2).add(el1);
    const len = sh.distanceTo(el) + el.distanceTo(wr);
    xf.set(ia, { pos: (p) => p.clone().sub(sh).applyQuaternion(R1).add(sh), rot: R1 });
    const fore: Xf = (p) => p.clone().sub(el).applyQuaternion(R2).add(el1);
    xf.set(ifo, { pos: fore, rot: R2 });
    xf.set(ih, { pos: fore, rot: R2 });
    limbs.push({ up: [sh, el1], fore: [el1, wr1], hand: [wr1, wr1.clone().add(fo1.clone().multiplyScalar(len * 0.3))], len });
  }
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const nor = geo.attributes.normal as THREE.BufferAttribute;
  const si = geo.attributes.skinIndex as THREE.BufferAttribute;
  const sw = geo.attributes.skinWeight as THREE.BufferAttribute;
  const v = new THREE.Vector3(),
    n = new THREE.Vector3(),
    acc = new THREE.Vector3(),
    nAcc = new THREE.Vector3();
  let moved = 0;
  for (let k = 0; k < pos.count; k++) {
    let armW = 0;
    for (let c = 0; c < 4; c++) if (xf.has(si.getComponent(k, c))) armW += sw.getComponent(k, c);
    if (armW < 0.05) continue;
    v.fromBufferAttribute(pos, k);
    n.fromBufferAttribute(nor, k);
    acc.set(0, 0, 0);
    nAcc.set(0, 0, 0);
    let total = 0;
    for (let c = 0; c < 4; c++) {
      const w = sw.getComponent(k, c);
      if (w <= 0) continue;
      total += w;
      const t = xf.get(si.getComponent(k, c));
      acc.addScaledVector(t ? t.pos(v) : v, w);
      nAcc.addScaledVector(t ? n.clone().applyQuaternion(t.rot) : n, w);
    }
    const v1 = acc.divideScalar(total || 1);
    // inside an arm capsule (sleeve, forearm, fist)? then it really is arm
    let inside = false;
    for (const L of limbs) {
      if (segDist(v1, L.up[0], L.up[1]) < L.len * 0.2 || segDist(v1, L.fore[0], L.fore[1]) < L.len * 0.17 || segDist(v1, L.hand[0], L.hand[1]) < L.len * 0.2) inside = true;
    }
    if (inside) continue;
    let best = body[0],
      bd = Infinity;
    for (const [i, a, b] of bodySeg) {
      const d = segDist(v1, a, b);
      if (d < bd) (bd = d), (best = i);
    }
    pos.setXYZ(k, v1.x, v1.y, v1.z);
    nAcc.normalize();
    nor.setXYZ(k, nAcc.x, nAcc.y, nAcc.z);
    // all arm influence → the nearest body bone (merged if it is already an influence)
    let into = -1;
    for (let c = 0; c < 4; c++) if (si.getComponent(k, c) === best && sw.getComponent(k, c) > 0) into = c;
    for (let c = 0; c < 4; c++) {
      if (!xf.has(si.getComponent(k, c))) continue;
      const w = sw.getComponent(k, c);
      if (into < 0) {
        si.setComponent(k, c, best);
        into = c;
      } else {
        sw.setComponent(k, into, sw.getComponent(k, into) + w);
        sw.setComponent(k, c, 0);
      }
    }
    moved++;
  }
  // cut the fusion: AI meshes weld the hand to the coat, so after the split above a band of triangles
  // would stretch from fist to hip. Drop triangles that join arm vertices to body vertices — except
  // around the shoulder, where arm and torso skin must stay connected.
  const index = geo.index;
  if (index) {
    const shoulders = ["LeftArm", "RightArm"].map(idx).filter((i) => i >= 0).map((i) => head[i]);
    const armLen = limbs[0]?.len ?? 0.5;
    const armW = new Float32Array(pos.count);
    for (let k = 0; k < pos.count; k++) for (let c = 0; c < 4; c++) if (xf.has(si.getComponent(k, c))) armW[k] += sw.getComponent(k, c);
    const keep: number[] = [];
    let cut = 0;
    const pv = new THREE.Vector3();
    for (let t = 0; t < index.count; t += 3) {
      const tri = [index.getX(t), index.getX(t + 1), index.getX(t + 2)];
      const hi = tri.some((k) => armW[k] > 0.5),
        lo = tri.some((k) => armW[k] < 0.2);
      if (hi && lo) {
        pv.fromBufferAttribute(pos, tri[0]);
        const nearShoulder = shoulders.some((s) => s.distanceTo(pv) < armLen * 0.42);
        if (!nearShoulder) {
          cut++;
          continue;
        }
      }
      keep.push(...tri);
    }
    if (cut) geo.setIndex(keep);
  }
  pos.needsUpdate = nor.needsUpdate = si.needsUpdate = sw.needsUpdate = true;
  geo.computeBoundingSphere();
  geo.computeBoundingBox();
  return moved;
}

// shared soft sprites: a dark contact shadow and the accent glow under each fighter
let blobTex: THREE.Texture | undefined;
let glowTex: THREE.Texture | undefined;
const blob = () => (blobTex ??= radial(128, [[0, "rgba(255,255,255,0.95)"], [0.35, "rgba(255,255,255,0.6)"], [0.7, "rgba(255,255,255,0.15)"], [1, "rgba(255,255,255,0)"]]));
const glow = () => (glowTex ??= radial(128, [[0, "rgba(255,255,255,0.0)"], [0.45, "rgba(255,255,255,0.35)"], [0.62, "rgba(255,255,255,0.9)"], [0.7, "rgba(255,255,255,0.3)"], [1, "rgba(255,255,255,0)"]]));

export type AttackKind = "light" | "heavy" | "kick" | "upper" | "air" | "sweep" | "p1" | "p2";
/** the three ways off the floor: straight up, somersault forward, somersault backward */
export type AirKind = "jump" | "front" | "back";
export type FState = "idle" | "walk" | "attack" | "block" | "hit" | "ko" | "victory" | "clash" | "intro" | "air" | "land";

export interface AttackSpec {
  clip: string;
  speed: number;
  dmg: number;
  range: number;
  active: [number, number]; // fraction of the clip where the hit is live
  cancel: number; // fraction after which a combo follow-up is allowed
  push: number;
  stun: number; // seconds the defender is stunned
  launch?: boolean; // knocks the defender off its feet
  /** hits a fighter in the air (anti-air); ground attacks pass under a jump */
  air?: boolean;
  /** low: passes under nothing, but whiffs on anyone off the floor */
  low?: boolean;
}

/** anything that can land on a fighter: a melee attack, a power, a Secret Commit execution */
export interface HitSpec {
  dmg: number;
  stun: number;
  push: number;
  launch?: boolean;
  /** share of the damage that still goes through a block */
  chip?: number;
}

export const ATTACKS: Record<"light" | "heavy" | "kick" | "upper" | "air" | "sweep", AttackSpec> = {
  // clips are authored in real time (see anim/moves.ts): jab 0.30 s, cross 0.55 s, roundhouse 0.62 s, uppercut 0.85 s
  light: { clip: "jab", speed: 1, dmg: 4, range: 1.25, active: [0.2, 0.5], cancel: 0.45, push: 0.15, stun: 0.28 },
  heavy: { clip: "heavy", speed: 1, dmg: 8, range: 1.45, active: [0.3, 0.56], cancel: 0.62, push: 0.5, stun: 0.5 },
  kick: { clip: "kick", speed: 1, dmg: 7, range: 1.6, active: [0.32, 0.56], cancel: 0.7, push: 0.35, stun: 0.4 },
  upper: { clip: "special", speed: 1, dmg: 10, range: 1.35, active: [0.3, 0.55], cancel: 0.9, push: 0.9, stun: 0.9, launch: true, air: true },
  // flying side kick from a jump or a flip; sweep = kick while holding block, knocks down, whiffs on a jump
  air: { clip: "airkick", speed: 1, dmg: 8, range: 1.55, active: [0.25, 0.75], cancel: 1, push: 0.7, stun: 0.5, air: true },
  sweep: { clip: "sweep", speed: 1, dmg: 6, range: 1.6, active: [0.33, 0.56], cancel: 0.95, push: 0.4, stun: 0.8, launch: true, low: true },
};
/** air physics (m, s) */
const GRAVITY = 22;
const AIR: Record<AirKind, { vy: number; vx: number }> = { jump: { vy: 6.4, vx: 0 }, front: { vy: 7.2, vx: 3.3 }, back: { vy: 7, vx: -2.9 } };
/** which fist or foot lands each strike (orthodox: left leads, right is the power side) */
const LIMB: Record<keyof typeof ATTACKS, string> = { light: "LeftHand", heavy: "RightHand", upper: "RightHand", kick: "RightFoot", air: "RightFoot", sweep: "RightFoot" };
export const isPower = (k?: AttackKind): k is "p1" | "p2" => k === "p1" || k === "p2";

const loader = new GLTFLoader();
loader.setMeshoptDecoder(MeshoptDecoder);
const cache = new Map<string, Promise<{ scene: THREE.Group; clips: THREE.AnimationClip[] }>>();

function loadModel(url: string) {
  if (!cache.has(url)) {
    cache.set(
      url,
      loader.loadAsync(url).then((g) => ({ scene: g.scene as THREE.Group, clips: g.animations.map((c) => inPlace(c)) })),
    );
  }
  return cache.get(url)!;
}

/** remove root motion so the game controls position (lockY also pins the hips height) */
function inPlace(clip: THREE.AnimationClip, lockY = false) {
  const c = clip.clone();
  for (const t of c.tracks) {
    if (/Hips\.position$/.test(t.name)) {
      const v = t.values;
      const x0 = v[0],
        y0 = v[1],
        z0 = v[2];
      for (let i = 0; i < v.length; i += 3) {
        v[i] = x0;
        if (lockY) v[i + 1] = y0;
        v[i + 2] = z0;
      }
    }
  }
  return c;
}

const FPS = 24;
function sub(clips: THREE.AnimationClip[], name: string, from: number, to: number, as: string, lockY = false) {
  const src = clips.find((c) => c.name === name);
  if (!src) return null;
  const c = THREE.AnimationUtils.subclip(src, as, from, Math.min(to, Math.round(src.duration * FPS)), FPS);
  return lockY ? inPlace(c, true) : c;
}

export class Fighter {
  root = new THREE.Group();
  model!: THREE.Object3D;
  mixer!: THREE.AnimationMixer;
  actions = new Map<string, THREE.AnimationAction>();
  current?: THREE.AnimationAction;
  x = 0;
  facing = 1; // +1 faces +x
  state: FState = "intro";
  stateT = 0;
  guard = 100;
  hp = 100;
  maxHp = 100;
  attack?: AttackKind;
  attackDur = 0;
  hitDone = false;
  queued?: AttackKind;
  combo = 0;
  stun = 0;
  meter = 0; // fills from fighting; full = a Secret Commit is ready
  blocking = false;
  /** seconds until each power is ready again */
  cooldown = { p1: 0, p2: 0 };
  /** the power in the current attack has left the hands */
  released = false;
  /** phase step: invisible and untouchable */
  vanished = false;
  /** the strike after a phase step hits harder */
  phaseBonus = false;
  marker!: THREE.Mesh;
  /** height of the feet above the floor, and the arc that drives it */
  y = 0;
  vy = 0;
  vx = 0;
  airborne = false;
  air: AirKind = "jump";
  airT = 0;
  /** one air attack per jump */
  airAttacked = false;
  /** somersault angle (rad, + = forward), applied to a pivot at the body's centre */
  spinA = 0;
  /** the remote fighter in PvP: position, height and spin come over the wire */
  remote = false;
  /** fired when the feet touch down (dust, sound) */
  onLand?: (f: Fighter, hard: boolean) => void;
  spin = new THREE.Group();
  /** skeleton by short name (RightHand, LeftFoot…), for trails and effects */
  bones = new Map<string, THREE.Object3D>();
  private pivotH = 0.9;
  private shadow!: THREE.Mesh;
  /** false for menu previews that spin freely */
  autoFace = true;

  constructor(public def: FighterDef) {}

  async load(scene: THREE.Scene) {
    const { scene: src, clips } = await loadModel(this.def.model);
    this.model = SkeletonUtils.clone(src);
    this.model.scale.setScalar(this.def.scale);
    this.model.traverse((o: any) => {
      if (o.isMesh) {
        o.castShadow = true;
        o.receiveShadow = false;
        o.frustumCulled = false;
        if (o.material) addRim(o.material, this.def.color);
        if (o.isSkinnedMesh) {
          const key = this.def.model.replace(/^.*\//, "").replace(/\.glb$/, "").replace(/_ade$/, "");
          const n = import.meta.env.DEV && (window as any).__noCoat ? 0 : restoreCoat(o, ARMS_DOWN[key] ?? null);
          if (n && import.meta.env.DEV) console.info(`[rig] ${this.def.name}: restored ${n} coat vertices off the arms`);
        }
      }
    });
    this.model.traverse((o) => {
      if ((o as THREE.Bone).isBone) this.bones.set(o.name.replace(/^mixamorig:?/, ""), o);
    });
    // somersaults turn the body about its centre, not its feet
    this.model.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(this.model);
    this.pivotH = Number.isFinite(box.max.y) ? Math.max(0.5, (box.max.y + Math.max(0, box.min.y)) * 0.5) : 0.9;
    this.spin.position.y = this.pivotH;
    this.model.position.y = -this.pivotH;
    this.spin.add(this.model);
    this.root.add(this.spin);
    // soft contact shadow (grounds the fighter even where the shadow map is soft or disabled)
    const shadow = new THREE.Mesh(
      new THREE.PlaneGeometry(1.5 * this.def.scale, 1.5 * this.def.scale),
      new THREE.MeshBasicMaterial({ color: "#000", alphaMap: blob(), transparent: true, opacity: 0.75, depthWrite: false }),
    );
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = 0.012;
    shadow.renderOrder = 1;
    this.root.add(shadow);
    this.shadow = shadow;
    // accent ground ring (additive glow; pulses when the super meter is full)
    this.marker = new THREE.Mesh(
      new THREE.PlaneGeometry(1.5, 1.5),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(this.def.color).multiplyScalar(1.6), map: glow(), transparent: true, opacity: 0.28, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    this.marker.rotation.x = -Math.PI / 2;
    this.marker.position.y = 0.016;
    this.marker.renderOrder = 2;
    this.root.add(this.marker);
    scene.add(this.root);

    this.mixer = new THREE.AnimationMixer(this.model);
    // fighting moves are generated by IK on this fighter's own rig (the GLB's Meshy clips are not used)
    const { clips: moves } = buildMoves(this.model, this.def.speed / this.def.scale);
    const LOOPS = new Set(["stance", "idle", "walk", "guard", "taunt", "charge"]);
    for (const [key, clip] of moves) {
      const a = this.mixer.clipAction(clip);
      a.setLoop(LOOPS.has(key) ? THREE.LoopRepeat : THREE.LoopOnce, Infinity);
      a.clampWhenFinished = !LOOPS.has(key);
      this.actions.set(key, a);
    }
    void clips;
    this.mixer.addEventListener("finished", (e: any) => this.onFinished(e.action));
  }

  play(key: string, fade = 0.12, speed = 1) {
    const a = this.actions.get(key);
    if (!a) return 0;
    if (this.current === a && a.isRunning() && a.loop === THREE.LoopRepeat) return a.getClip().duration / speed;
    a.reset();
    a.setEffectiveTimeScale(speed);
    a.setEffectiveWeight(1);
    if (this.current && this.current !== a) a.crossFadeFrom(this.current, fade, false);
    a.play();
    this.current = a;
    return a.getClip().duration / speed;
  }

  setState(s: FState) {
    this.state = s;
    this.stateT = 0;
  }

  /** the power behind p1 / p2 for this fighter */
  power(kind: "p1" | "p2"): PowerSpec {
    return POWERS[this.def.powers[kind === "p1" ? 0 : 1].id];
  }

  startAttack(kind: AttackKind) {
    this.attack = kind;
    this.hitDone = false;
    this.released = false;
    if (kind === "air") this.airAttacked = true;
    if (isPower(kind)) {
      const p = this.power(kind);
      this.cooldown[kind] = p.cooldown;
      this.attackDur = this.play(p.clip, 0.06, 1);
    } else {
      const spec = ATTACKS[kind];
      this.attackDur = this.play(spec.clip, 0.06, spec.speed);
    }
    this.setState("attack");
  }

  canUse(kind: AttackKind) {
    if (this.airborne) return kind === "air" && !this.airAttacked;
    if (kind === "air") return false;
    return !isPower(kind) || this.cooldown[kind] <= 0;
  }

  /** leave the floor: dir is the stick (-1 / 0 / +1 in world x); toward the rival = front flip, away = back flip */
  jump(dir: number) {
    if (this.airborne || !(this.state === "idle" || this.state === "walk" || this.state === "block")) return false;
    const fwd = dir === 0 ? 0 : Math.sign(dir) === this.facing ? 1 : -1;
    this.air = fwd > 0 ? "front" : fwd < 0 ? "back" : "jump";
    const a = AIR[this.air];
    this.vy = a.vy;
    this.vx = a.vx * this.facing;
    this.airborne = true;
    this.airAttacked = false;
    this.airT = 0;
    this.spinA = 0;
    this.blocking = false;
    this.attack = undefined;
    this.queued = undefined;
    this.play(this.air === "jump" ? "jump" : "flip", 0.05, 1);
    this.setState("air");
    return true;
  }

  /** snap back onto the floor (round start, Secret Commit cinematics) */
  ground() {
    this.y = this.vy = this.vx = 0;
    this.airborne = false;
    this.spinA = 0;
    this.applyAir();
    if (this.state === "air" || this.state === "land") this.toIdle();
  }

  private applyAir() {
    this.spin.position.y = this.pivotH + this.y;
    this.spin.rotation.x = this.spinA;
    if (this.shadow) {
      const k = Math.max(0.35, 1 - this.y * 0.35);
      this.shadow.scale.setScalar(k);
      (this.shadow.material as THREE.MeshBasicMaterial).opacity = 0.75 * k;
    }
  }

  /** input-driven: returns true if the attack started (or got buffered into a combo) */
  tryAttack(kind: AttackKind) {
    if (!this.canUse(kind)) return false;
    if (this.state === "air" && kind === "air") {
      this.startAttack(kind);
      return true;
    }
    if (this.state === "idle" || this.state === "walk" || this.state === "block") {
      this.combo = 0;
      this.startAttack(kind);
      return true;
    }
    if (this.state === "attack" && this.attack && !isPower(this.attack)) {
      const p = this.stateT / this.attackDur;
      if (p > ATTACKS[this.attack].cancel * 0.6) {
        this.queued = kind;
        return true;
      }
    }
    return false;
  }

  /**
   * Take a hit (melee, power or Secret Commit). Health drops by the damage; a block (facing the attacker,
   * not mid-attack) lets only a chip through and drains the guard instead — an empty guard is crushed and
   * leaves the fighter stunned and open.
   */
  takeHit(spec: HitSpec, fromX: number, power: number, unblockable = false) {
    if (this.state === "ko" || this.vanished) return { blocked: false, dmg: 0, crushed: false };
    const facingAttacker = Math.sign(fromX - this.x) === this.facing;
    const blocked = !unblockable && !this.airborne && this.blocking && facingAttacker && this.state !== "attack";
    let crushed = false;
    let dmg: number;
    if (blocked) {
      dmg = Math.max(1, Math.round(spec.dmg * power * (spec.chip ?? 0.15)));
      this.guard -= spec.dmg * 2.2;
      if (this.guard <= 0) {
        crushed = true;
        this.guard = 100;
      }
    } else dmg = Math.round(spec.dmg * power);
    this.hp = Math.max(0, this.hp - dmg);
    this.x += Math.sign(this.x - fromX || this.facing * -1) * spec.push * (blocked && !crushed ? 0.5 : 1);
    if (!blocked || crushed) {
      this.attack = undefined;
      this.queued = undefined;
      this.blocking = false;
      this.stun = crushed ? 1.1 : spec.stun;
      if (this.airborne) {
        // knocked out of the air: the somersault breaks, the fighter tumbles back down
        this.vy = Math.max(this.vy, spec.launch ? 4.5 : 1.5);
        this.vx = Math.sign(this.x - fromX || -this.facing) * 1.6;
        this.play("launch", 0.04, 1.15);
      } else if (spec.launch && !crushed) this.play("launch", 0.04, 1.15);
      else this.play("hit", 0.04, crushed ? 0.8 : 1.4);
      this.setState("hit");
      this.meter = Math.min(100, this.meter + 5);
    } else this.meter = Math.min(100, this.meter + 2);
    return { blocked: blocked && !crushed, dmg, crushed };
  }

  private onFinished(a: THREE.AnimationAction) {
    if (a !== this.current) return;
    if (this.state === "attack" && this.airborne) {
      // the flying kick is spent: hold the pose and fall
      this.attack = undefined;
      this.queued = undefined;
      this.setState("air");
      return;
    }
    if (this.state === "attack") {
      if (this.queued) {
        const q = this.queued;
        this.queued = undefined;
        this.combo++;
        this.startAttack(q);
      } else this.toIdle();
    } else if (this.state === "intro") this.toIdle();
  }

  toIdle() {
    this.attack = undefined;
    this.queued = undefined;
    this.phaseBonus = false;
    this.play("stance", 0.18);
    this.setState("idle");
  }

  /** the striking limb while a melee attack is around its active window (drives the trail) */
  strikingLimb(): THREE.Object3D | null {
    if (this.state !== "attack" || !this.attack || isPower(this.attack)) return null;
    const spec = ATTACKS[this.attack];
    const p = this.stateT / Math.max(0.01, this.attackDur);
    if (p < spec.active[0] - 0.12 || p > spec.active[1] + 0.04) return null;
    return this.bones.get(LIMB[this.attack]) ?? null;
  }

  /** where the active melee hitbox reaches this frame, if live */
  activeHit(): { spec: AttackSpec; kind: AttackKind } | null {
    if (this.state !== "attack" || !this.attack || this.hitDone || isPower(this.attack)) return null;
    const spec = ATTACKS[this.attack];
    const p = this.stateT / this.attackDur;
    if (p >= spec.active[0] && p <= spec.active[1]) return { spec, kind: this.attack };
    return null;
  }

  /** the power in flight leaves the hands this frame (returns it once) */
  releasing(): PowerSpec | null {
    if (this.state !== "attack" || !isPower(this.attack) || this.released) return null;
    const p = this.power(this.attack);
    if (this.stateT < p.release) return null;
    this.released = true;
    return p;
  }

  update(dt: number) {
    this.stateT += dt;
    this.cooldown.p1 = Math.max(0, this.cooldown.p1 - dt);
    this.cooldown.p2 = Math.max(0, this.cooldown.p2 - dt);
    if (!this.blocking && this.state !== "hit") this.guard = Math.min(100, this.guard + dt * 14);
    if (this.state === "hit") {
      this.stun -= dt;
      if (this.stun <= 0 && !this.airborne) this.toIdle();
    }
    if (this.state === "attack" && this.stateT > this.attackDur + 0.05 && !this.airborne) this.onFinished(this.current!);
    if (this.state === "land" && this.stateT > 0.16) this.toIdle();
    if (this.airborne && !this.remote) this.fly(dt);
    this.mixer.update(dt);
    this.root.position.x = this.x;
    if (this.autoFace) {
      // 2D-fighter presentation: always side-on with the chest toward the camera; facing left is a mirror
      this.root.rotation.y = Math.PI / 2;
      this.model.scale.set(this.def.scale, this.def.scale, this.def.scale * (this.facing >= 0 ? 1 : -1));
      this.spin.rotation.x = this.spinA * (this.facing >= 0 ? 1 : -1);
    }
    (this.marker.material as THREE.MeshBasicMaterial).opacity = this.vanished ? 0 : 0.14 + (this.meter >= 100 ? 0.45 + Math.sin(performance.now() / 120) * 0.2 : 0);
  }

  private fly(dt: number) {
    this.airT += dt;
    this.vy -= GRAVITY * dt;
    this.y += this.vy * dt;
    this.x += this.vx * dt;
    if (this.air !== "jump" && this.state === "air") {
      // the somersault completes a little before touchdown so the landing is upright
      const T = (2 * AIR[this.air].vy) / GRAVITY;
      const k = Math.min(1, Math.max(0, (this.airT - 0.06) / (T * 0.8 - 0.06)));
      this.spinA = (this.air === "front" ? 1 : -1) * k * k * (3 - 2 * k) * Math.PI * 2;
    } else {
      // a kick or a hit mid-flip: unwind to the nearest upright
      const target = Math.round(this.spinA / (Math.PI * 2)) * Math.PI * 2;
      this.spinA += (target - this.spinA) * Math.min(1, dt * 16);
    }
    if (this.y <= 0 && this.vy < 0) {
      const hard = this.vy < -7;
      this.y = this.vy = this.vx = 0;
      this.airborne = false;
      this.spinA = 0;
      if (this.state === "air" || this.state === "attack") {
        this.attack = undefined;
        this.queued = undefined;
        this.play("land", 0.05, 1);
        this.setState("land");
      }
      this.onLand?.(this, hard);
    }
    this.applyAir();
  }

  /** PvP: the rival's arc as reported over the wire */
  setRemoteAir(y: number, spin: number, dt: number) {
    const was = this.y > 0.02;
    this.y += (y - this.y) * Math.min(1, dt * 16);
    if (Math.abs(spin - this.spinA) > Math.PI) this.spinA = spin;
    else this.spinA += (spin - this.spinA) * Math.min(1, dt * 16);
    if (y <= 0 && this.y < 0.03) this.y = 0;
    if (was && this.y === 0) this.onLand?.(this, false);
    this.applyAir();
  }

  dispose(scene: THREE.Scene) {
    scene.remove(this.root);
    this.mixer?.stopAllAction();
  }
}
