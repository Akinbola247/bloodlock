import * as THREE from "three";

/**
 * Procedural pose solver on the canonical BLOODLOCK skeleton (25 Mixamo-named bones, T-pose rest,
 * identical bone orientations on every fighter; bones point along local +Y).
 *
 * A Pose is described the way an animator thinks about a fighter: where the hips sit, how the spine
 * bends and twists, where each fist goes (relative to its shoulder, in chest space), where each foot is
 * planted (model space, on the ground) and which way elbows / knees point. Two-bone IK turns that into
 * bone rotations, so the same move fits every body (arm/leg lengths are read from each rig).
 *
 * Model space: +Z forward (toward the opponent), +Y up, +X = the fighter's LEFT.
 * Lengths in poses are fractions of the fighter's leg length (L) or arm length (reach).
 */

export type V3 = [number, number, number];

export interface ArmPose {
  /** direction from shoulder to wrist, chest space */
  dir: V3;
  /** 0..1 of full arm length */
  reach: number;
  /** where the elbow points, chest space */
  pole: V3;
  /** wrist roll (deg) */
  twist?: number;
}
export interface LegPose {
  /** ankle offset from its rest position, in units of L (model space) */
  pos: V3;
  /** foot yaw (deg, + turns toes toward the fighter's left) */
  yaw?: number;
  /** heel lift (deg): rotates the foot to stand on the ball; with point=1 the foot extends along the shin */
  heel?: number;
  /** 0 = planted flat (world-aligned), 1 = pointed (kicks / airborne) */
  point?: number;
  /** knee direction, model space (default: forward along the foot) */
  pole?: V3;
}
export interface Pose {
  /** hips offset (units of L) and rotation (deg: pitch +forward, yaw +turn left, roll +lean right) */
  hips: { pos: V3; rot: V3 };
  /** spread across Spine / Spine1 / Spine2 (deg) */
  spine: V3;
  /** head orientation (deg); look=1 keeps the eyes on the opponent whatever the torso does */
  head: V3;
  look: number;
  /** clavicle shrug (deg about forward axis, + raises) */
  shrug?: [number, number];
  l: ArmPose;
  r: ArmPose;
  lf: LegPose;
  rf: LegPose;
}

const D = THREE.MathUtils.degToRad;
const UP = new THREE.Vector3(0, 1, 0);

interface BoneRest {
  bone: THREE.Bone;
  parent: Name | null;
  q: THREE.Quaternion; // rest local rotation
  p: THREE.Vector3; // rest local position
  wq: THREE.Quaternion; // rest model-space rotation
  wp: THREE.Vector3; // rest model-space position
}

const NAMES = [
  "Hips", "Spine", "Spine1", "Spine2", "Neck", "Head",
  "LeftShoulder", "LeftArm", "LeftForeArm", "LeftHand",
  "RightShoulder", "RightArm", "RightForeArm", "RightHand",
  "LeftUpLeg", "LeftLeg", "LeftFoot", "LeftToeBase",
  "RightUpLeg", "RightLeg", "RightFoot", "RightToeBase",
] as const;
type Name = (typeof NAMES)[number];

export class Rig {
  rest = new Map<Name, BoneRest>();
  /** hip joint → ankle length (rest), the unit for lower-body offsets */
  L = 1;
  /** ankle height when standing (both feet share it, even if the fitted rest pose is asymmetric) */
  groundY = 0;
  arm = { l: [0, 0], r: [0, 0] } as Record<"l" | "r", [number, number]>;
  leg = { l: [0, 0], r: [0, 0] } as Record<"l" | "r", [number, number]>;
  /** model-space transform of the Hips' parent (static) */
  private rootQ = new THREE.Quaternion();
  private rootP = new THREE.Vector3();

  constructor(model: THREE.Object3D) {
    const byName = new Map<string, THREE.Bone>();
    model.traverse((o) => {
      if ((o as THREE.Bone).isBone) byName.set(o.name.replace(/^mixamorig:?/, ""), o as THREE.Bone);
    });
    model.updateMatrixWorld(true);
    const inv = model.matrixWorld.clone().invert();
    const hips = byName.get("Hips");
    if (!hips) throw new Error("rig: no Hips bone");
    const pm = new THREE.Matrix4().multiplyMatrices(inv, hips.parent!.matrixWorld);
    pm.decompose(this.rootP, this.rootQ, new THREE.Vector3());
    for (const n of NAMES) {
      const b = byName.get(n);
      if (!b) throw new Error("rig: missing bone " + n);
      const parentName = n === "Hips" ? null : (b.parent!.name.replace(/^mixamorig:?/, "") as Name);
      const r: BoneRest = { bone: b, parent: parentName, q: b.quaternion.clone(), p: b.position.clone(), wq: new THREE.Quaternion(), wp: new THREE.Vector3() };
      if (parentName) {
        const P = this.rest.get(parentName)!;
        r.wq.copy(P.wq).multiply(r.q);
        r.wp.copy(r.p).applyQuaternion(P.wq).add(P.wp);
      } else {
        r.wq.copy(this.rootQ).multiply(r.q);
        r.wp.copy(r.p).applyQuaternion(this.rootQ).add(this.rootP);
      }
      this.rest.set(n, r);
    }
    const len = (n: Name) => this.rest.get(n)!.p.length();
    this.arm.l = [len("LeftForeArm"), len("LeftHand")];
    this.arm.r = [len("RightForeArm"), len("RightHand")];
    this.leg.l = [len("LeftLeg"), len("LeftFoot")];
    this.leg.r = [len("RightLeg"), len("RightFoot")];
    this.L = (this.leg.l[0] + this.leg.l[1] + this.leg.r[0] + this.leg.r[1]) / 2;
    this.groundY = Math.min(this.rest.get("LeftFoot")!.wp.y, this.rest.get("RightFoot")!.wp.y);
  }

  /** Solve a pose → local quaternion per bone (+ hips local position). */
  solve(pose: Pose) {
    const L = this.L;
    const out = new Map<Name, THREE.Quaternion>();
    const wq = new Map<Name, THREE.Quaternion>();
    const wp = new Map<Name, THREE.Vector3>();
    const R = (n: Name) => this.rest.get(n)!;
    const euler = (v: V3, w = 1) => new THREE.Quaternion().setFromEuler(new THREE.Euler(D(v[0] * w), D(v[1] * w), D(v[2] * w), "YXZ"));
    // forward kinematics for one bone given its local rotation
    const fk = (n: Name, local: THREE.Quaternion, localPos?: THREE.Vector3) => {
      const r = R(n);
      const pq = r.parent ? wq.get(r.parent)! : this.rootQ;
      const pp = r.parent ? wp.get(r.parent)! : this.rootP;
      out.set(n, local);
      wq.set(n, pq.clone().multiply(local));
      wp.set(n, (localPos ?? r.p).clone().applyQuaternion(pq).add(pp));
    };
    const localFromWorld = (n: Name, world: THREE.Quaternion) => {
      const r = R(n);
      const pq = r.parent ? wq.get(r.parent)! : this.rootQ;
      return pq.clone().invert().multiply(world);
    };

    // ---- hips
    const hr = R("Hips");
    const hipsWorld = euler(pose.hips.rot).multiply(hr.wq);
    const hipsPosWorld = hr.wp.clone().add(new THREE.Vector3(...pose.hips.pos).multiplyScalar(L));
    const hipsLocalPos = hipsPosWorld.clone().sub(this.rootP).applyQuaternion(this.rootQ.clone().invert());
    fk("Hips", localFromWorld("Hips", hipsWorld), hipsLocalPos);
    // ---- spine (rest local rotations are identity on the canonical rig, so deltas are intuitive)
    const w = [0.3, 0.35, 0.35];
    (["Spine", "Spine1", "Spine2"] as const).forEach((n, i) => fk(n, R(n).q.clone().multiply(euler(pose.spine, w[i]))));
    // ---- neck + head: blend between "follow the chest" and "eyes on the opponent"
    const neckLocal = R("Neck").q.clone();
    fk("Neck", neckLocal);
    const headRel = wq.get("Neck")!.clone().multiply(R("Head").q).multiply(euler(pose.head));
    const headAbs = euler(pose.head).multiply(R("Head").wq);
    const headWorld = headRel.clone().slerp(headAbs, pose.look);
    // split the correction between neck and head so the neck never kinks
    const corr = localFromWorld("Neck", headWorld.clone().multiply(R("Head").q.clone().invert()));
    const neckHalf = R("Neck").q.clone().slerp(corr, 0.45);
    fk("Neck", neckHalf);
    fk("Head", localFromWorld("Head", headWorld));

    // chest frame: how far Spine2 has turned from rest (arm targets live in this frame)
    const chestQ = wq.get("Spine2")!.clone().multiply(R("Spine2").wq.clone().invert());

    // ---- arms
    for (const side of ["l", "r"] as const) {
      const P = side === "l" ? "Left" : "Right";
      const a = pose[side];
      const sh = (pose.shrug?.[side === "l" ? 0 : 1] ?? 0) * (side === "l" ? 1 : -1);
      fk(`${P}Shoulder` as Name, R(`${P}Shoulder` as Name).q.clone().multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), D(sh))));
      const [l1, l2] = this.arm[side];
      const A = wp.get(`${P}Shoulder` as Name)!.clone().add(R(`${P}Arm` as Name).p.clone().applyQuaternion(wq.get(`${P}Shoulder` as Name)!));
      const dir = new THREE.Vector3(...a.dir).normalize().applyQuaternion(chestQ);
      const T = A.clone().add(dir.multiplyScalar(a.reach * (l1 + l2)));
      const pole = new THREE.Vector3(...a.pole).normalize().applyQuaternion(chestQ);
      // arms: the forearm folds toward the limb's local +Z, so +Z faces away from the elbow pole
      this.twoBone(`${P}Arm` as Name, `${P}ForeArm` as Name, A, T, l1, l2, pole, -1, fk, localFromWorld);
      fk(`${P}Hand` as Name, R(`${P}Hand` as Name).q.clone().multiply(new THREE.Quaternion().setFromAxisAngle(UP, D(a.twist ?? 0))));
    }

    // ---- legs (planted in model space)
    for (const side of ["l", "r"] as const) {
      const P = side === "l" ? "Left" : "Right";
      const g = pose[side === "l" ? "lf" : "rf"];
      const [l1, l2] = this.leg[side];
      fk(`${P}UpLeg` as Name, R(`${P}UpLeg` as Name).q.clone()); // provisional, for the hip joint position
      const A = wp.get(`${P}UpLeg` as Name)!.clone();
      const T = R(`${P}Foot` as Name).wp.clone().setY(this.groundY).add(new THREE.Vector3(...g.pos).multiplyScalar(L));
      const yawQ = new THREE.Quaternion().setFromAxisAngle(UP, D(g.yaw ?? 0));
      const pole = g.pole ? new THREE.Vector3(...g.pole).normalize() : new THREE.Vector3(side === "l" ? 0.15 : -0.15, 0, 1).applyQuaternion(yawQ).normalize();
      this.twoBone(`${P}UpLeg` as Name, `${P}Leg` as Name, A, T, l1, l2, pole, 1, fk, localFromWorld);
      const footRest = R(`${P}Foot` as Name);
      const heel = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), D(g.heel ?? 0));
      const planted = yawQ.clone().multiply(heel).multiply(footRest.wq);
      const plantedLocal = localFromWorld(`${P}Foot` as Name, planted);
      const pointedLocal = footRest.q.clone().multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), D(-35)));
      fk(`${P}Foot` as Name, plantedLocal.slerp(pointedLocal, g.point ?? 0));
      // toes stay flat on the floor when the heel is up
      fk(`${P}ToeBase` as Name, R(`${P}ToeBase` as Name).q.clone().multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), D(-(g.heel ?? 0) * 0.8 * (1 - (g.point ?? 0))))));
    }
    return { q: out, hipsPos: hipsLocalPos };
  }

  /**
   * Analytic two-bone IK. Places the middle joint in the plane of (root, target, pole), then builds each
   * bone's rotation from a basis: Y along the bone, X the hinge axis (shared by both bones), so the elbow /
   * knee is a clean hinge. zSign: +1 if the limb's local +Z points toward the pole (knees), -1 if away (elbows).
   */
  private twoBone(
    upper: Name,
    lower: Name,
    A: THREE.Vector3,
    T: THREE.Vector3,
    l1: number,
    l2: number,
    pole: THREE.Vector3,
    zSign: number,
    fk: (n: Name, q: THREE.Quaternion) => void,
    localFromWorld: (n: Name, w: THREE.Quaternion) => THREE.Quaternion,
  ) {
    const AT = T.clone().sub(A);
    const d = THREE.MathUtils.clamp(AT.length(), Math.abs(l1 - l2) + 1e-4, l1 + l2 - 1e-4);
    const n = AT.normalize();
    const p = pole.clone().sub(n.clone().multiplyScalar(pole.dot(n)));
    if (p.lengthSq() < 1e-8) p.set(0, 0, 1).sub(n.clone().multiplyScalar(n.z));
    p.normalize();
    const cosA = (l1 * l1 + d * d - l2 * l2) / (2 * l1 * d);
    const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));
    const E = A.clone().add(n.clone().multiplyScalar(l1 * cosA)).add(p.clone().multiplyScalar(l1 * sinA));
    const Tc = A.clone().add(n.clone().multiplyScalar(d));
    const basis = (y: THREE.Vector3, zHint: THREE.Vector3) => {
      const z = zHint.clone().sub(y.clone().multiplyScalar(zHint.dot(y))).normalize();
      const x = new THREE.Vector3().crossVectors(y, z);
      return { x, y, z };
    };
    const y1 = E.clone().sub(A).normalize();
    const b1 = basis(y1, p.clone().multiplyScalar(zSign));
    const q1 = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(b1.x, b1.y, b1.z));
    fk(upper, localFromWorld(upper, q1));
    const y2 = Tc.clone().sub(E).normalize();
    const z2 = new THREE.Vector3().crossVectors(b1.x, y2).normalize();
    const q2 = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(b1.x, y2, z2));
    fk(lower, localFromWorld(lower, q2));
  }

  /** Bake keyframed poses into an AnimationClip (pose params are eased, then solved at 30 fps). */
  clip(name: string, keys: Key[], fps = 30): THREE.AnimationClip {
    const dur = keys[keys.length - 1].t;
    const frames = Math.max(2, Math.round(dur * fps) + 1);
    const times: number[] = [];
    const qv = new Map<Name, number[]>();
    const hp: number[] = [];
    for (let f = 0; f < frames; f++) {
      const t = (f / (frames - 1)) * dur;
      times.push(t);
      const { q, hipsPos } = this.solve(samplePose(keys, t));
      for (const [n, v] of q) {
        const arr = qv.get(n) ?? [];
        arr.push(v.x, v.y, v.z, v.w);
        qv.set(n, arr);
      }
      hp.push(hipsPos.x, hipsPos.y, hipsPos.z);
    }
    const tracks: THREE.KeyframeTrack[] = [];
    for (const [n, arr] of qv) {
      // keep quaternion signs continuous so the mixer never spins the long way round
      for (let i = 4; i < arr.length; i += 4) {
        if (arr[i] * arr[i - 4] + arr[i + 1] * arr[i - 3] + arr[i + 2] * arr[i - 2] + arr[i + 3] * arr[i - 1] < 0) for (let k = 0; k < 4; k++) arr[i + k] *= -1;
      }
      tracks.push(new THREE.QuaternionKeyframeTrack(`${this.rest.get(n)!.bone.name}.quaternion`, times, arr));
    }
    tracks.push(new THREE.VectorKeyframeTrack(`${this.rest.get("Hips")!.bone.name}.position`, times, hp));
    return new THREE.AnimationClip(name, dur, tracks);
  }
}

// ------------------------------------------------------------------ keyframes + easing
export type Ease = "linear" | "in" | "out" | "inOut" | "snap" | "back";
export interface Key {
  t: number;
  pose: Pose;
  /** easing used to arrive at this key */
  ease?: Ease;
}
const EASE: Record<Ease, (x: number) => number> = {
  linear: (x) => x,
  in: (x) => x * x * x,
  out: (x) => 1 - Math.pow(1 - x, 3),
  inOut: (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2),
  // fast strike: most of the travel in the first 40% (punches, kicks)
  snap: (x) => 1 - Math.pow(1 - x, 5),
  back: (x) => 1 + 2.2 * Math.pow(x - 1, 3) + 1.2 * Math.pow(x - 1, 2),
};

function lerpAny(a: any, b: any, k: number): any {
  if (typeof a === "number") return a + ((b ?? a) - a) * k;
  if (Array.isArray(a)) return a.map((v, i) => lerpAny(v, b?.[i], k));
  if (a && typeof a === "object") {
    const o: any = {};
    for (const key of new Set([...Object.keys(a), ...Object.keys(b ?? {})])) o[key] = lerpAny(a[key] ?? b[key], b?.[key] ?? a[key], k);
    return o;
  }
  return a;
}

export function samplePose(keys: Key[], t: number): Pose {
  if (t <= keys[0].t) return keys[0].pose;
  for (let i = 1; i < keys.length; i++) {
    if (t <= keys[i].t) {
      const a = keys[i - 1],
        b = keys[i];
      const x = (t - a.t) / Math.max(1e-6, b.t - a.t);
      return lerpAny(a.pose, b.pose, EASE[b.ease ?? "inOut"](x));
    }
  }
  return keys[keys.length - 1].pose;
}

/** Deep-merge helper for authoring: start from a base pose and override a few fields. */
export function P(base: Pose, over: DeepPartial<Pose> = {}): Pose {
  const merge = (a: any, b: any): any => {
    if (b === undefined) return a;
    if (Array.isArray(b) || typeof b !== "object" || b === null) return b;
    const o: any = { ...a };
    for (const k of Object.keys(b)) o[k] = merge(a?.[k], b[k]);
    return o;
  };
  return merge(base, over);
}
export type DeepPartial<T> = { [K in keyof T]?: T[K] extends any[] ? T[K] : T[K] extends object ? DeepPartial<T[K]> : T[K] };
