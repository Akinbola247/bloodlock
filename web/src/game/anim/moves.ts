import type * as THREE from "three";
import { P, type Key, type Pose, Rig } from "./rig";

/**
 * BLOODLOCK move set, authored as keyed poses and solved with IK on each fighter's own rig.
 * Orthodox stance: LEFT side leads (left foot forward, left jab), RIGHT is the power side (cross,
 * roundhouse, uppercut). Model space: +Z toward the opponent, +X = fighter's left.
 *
 * Clip names are the keys the game plays: stance, idle, walk, jab, guard, heavy, kick, special,
 * hit, launch, ko, rise, taunt — plus the power moves cast, hurl, summon, stomp, rush, vanish, grab and
 * the Secret Commit power-up loop `charge`, and the air game: jump, flip (front and back share it), land,
 * airkick (flying side kick) and sweep.
 */

// ------------------------------------------------------------------ the base fighting stance
export const STANCE: Pose = {
  hips: { pos: [0, -0.12, 0], rot: [5, -30, 0] },
  spine: [7, 16, 0],
  head: [5, 0, 0],
  look: 1,
  shrug: [4, 4],
  // lead hand up in front of the face, rear hand guarding the chin
  l: { dir: [-0.2, 0.42, 1], reach: 0.6, pole: [0.55, -1, -0.15], twist: 0 },
  r: { dir: [0.45, 0.38, 1], reach: 0.48, pole: [-0.55, -1, -0.2], twist: 0 },
  lf: { pos: [0.04, 0, 0.34], yaw: -12 },
  rf: { pos: [-0.06, 0.035, -0.3], yaw: -48, heel: 16 },
};

const S = (over: Parameters<typeof P>[1] = {}) => P(STANCE, over);

// ------------------------------------------------------------------ loops
function stanceLoop(): Key[] {
  // a fighter's bounce: weight settles and lifts, hands breathe
  return [
    { t: 0, pose: S() },
    { t: 0.5, pose: S({ hips: { pos: [0, -0.15, 0.01], rot: [6, -31, 0] }, l: { dir: [-0.2, 0.38, 1], reach: 0.58, pole: [0.55, -1, -0.15] }, r: { dir: [0.45, 0.34, 1], reach: 0.47, pole: [-0.55, -1, -0.2] } }), ease: "inOut" },
    { t: 1.0, pose: S(), ease: "inOut" },
  ];
}

function idleLoop(): Key[] {
  // relaxed, square-ish standing (menus / intros)
  const relaxed = S({
    hips: { pos: [0, -0.03, 0], rot: [0, -12, 0] },
    spine: [2, 6, 0],
    head: [2, 0, 0],
    l: { dir: [0.25, -1, 0.25], reach: 0.95, pole: [0.2, 0, -1] },
    r: { dir: [-0.25, -1, 0.25], reach: 0.95, pole: [-0.2, 0, -1] },
    lf: { pos: [0.02, 0, 0.1], yaw: -8 },
    rf: { pos: [-0.03, 0, -0.08], yaw: -20, heel: 0 },
  });
  return [
    { t: 0, pose: relaxed },
    { t: 1.4, pose: P(relaxed, { hips: { pos: [0, -0.045, 0], rot: [1, -12, 1.5] }, spine: [3, 6, -1] }) },
    { t: 2.8, pose: relaxed },
  ];
}

function walkLoop(stride: number): Key[] {
  // shuffle step: lead foot reaches, rear foot follows; planted feet travel backward with the body
  const a = stride;
  const lz = STANCE.lf.pos[2],
    rz = STANCE.rf.pos[2];
  const body = (dz: number, dy: number) => ({ hips: { pos: [0, -0.12 + dy, dz] as [number, number, number], rot: [6, -30, 0] as [number, number, number] } });
  return [
    { t: 0, pose: S({ ...body(0, 0), lf: { pos: [0.04, 0, lz - a] }, rf: { pos: [-0.06, 0.035, rz + a] } }) },
    { t: 0.11, pose: S({ ...body(0.02, 0.012), lf: { pos: [0.04, 0.09, lz] }, rf: { pos: [-0.06, 0.035, rz + a * 0.5] } }), ease: "linear" },
    { t: 0.22, pose: S({ ...body(0, -0.005), lf: { pos: [0.04, 0, lz + a] }, rf: { pos: [-0.06, 0.035, rz] } }), ease: "linear" },
    { t: 0.33, pose: S({ ...body(0.02, 0.012), lf: { pos: [0.04, 0, lz + a * 0.5 - a * 0.5] }, rf: { pos: [-0.06, 0.1, rz - a * 0.1] } }), ease: "linear" },
    { t: 0.44, pose: S({ ...body(0, 0), lf: { pos: [0.04, 0, lz - a] }, rf: { pos: [-0.06, 0.035, rz + a] } }), ease: "linear" },
  ];
}

function tauntLoop(): Key[] {
  const up = S({
    hips: { pos: [0, -0.04, 0], rot: [-4, -10, 0] },
    spine: [-10, 8, -4],
    head: [-14, 0, 0],
    look: 0.4,
    shrug: [0, 18],
    l: { dir: [0.35, -0.55, 0.6], reach: 0.62, pole: [0.6, -0.2, -1] },
    r: { dir: [-0.2, 1, 0.12], reach: 0.97, pole: [-1, 0, -0.3], twist: 30 },
    lf: { pos: [0.06, 0, 0.12], yaw: -10, heel: 0 },
    rf: { pos: [-0.08, 0, -0.1], yaw: -30, heel: 0 },
  });
  const pump = P(up, { hips: { pos: [0, -0.08, 0] }, r: { dir: [-0.25, 0.85, 0.2], reach: 0.8 }, head: [-6, 0, 0] });
  return [
    { t: 0, pose: up },
    { t: 0.35, pose: pump, ease: "out" },
    { t: 0.7, pose: up, ease: "back" },
    { t: 1.05, pose: pump, ease: "out" },
    { t: 1.4, pose: up, ease: "back" },
    { t: 2.4, pose: P(up, { spine: [-12, 12, -6] }), ease: "inOut" },
    { t: 3.2, pose: up, ease: "inOut" },
  ];
}

// ------------------------------------------------------------------ attacks
function jab(): Key[] {
  const out = S({
    hips: { pos: [0, -0.13, 0.05], rot: [8, -38, 0] },
    spine: [9, 10, 0],
    shrug: [14, 4],
    l: { dir: [-0.12, 0.2, 1], reach: 0.99, pole: [0.9, -0.5, -0.3], twist: -70 },
    r: { dir: [0.5, 0.42, 1], reach: 0.44, pole: [-0.55, -1, -0.2] },
    lf: { pos: [0.04, 0, 0.4], yaw: -12 },
  });
  return [
    { t: 0, pose: S() },
    { t: 0.08, pose: out, ease: "snap" },
    { t: 0.13, pose: out },
    { t: 0.3, pose: S(), ease: "out" },
  ];
}

function cross(): Key[] {
  const load = S({ hips: { pos: [0, -0.15, -0.03], rot: [5, -40, 0] }, spine: [6, 14, 0], r: { dir: [0.5, 0.3, 0.9], reach: 0.42, pole: [-0.7, -1, -0.3] } });
  const hit = S({
    hips: { pos: [0, -0.15, 0.1], rot: [10, 8, 0] },
    spine: [10, 18, 0],
    shrug: [0, 16],
    head: [6, 0, 0],
    l: { dir: [0.1, 0.5, 0.9], reach: 0.42, pole: [0.6, -1, -0.3] },
    r: { dir: [0.12, 0.22, 1], reach: 1.0, pole: [-0.9, -0.4, -0.3], twist: 70 },
    lf: { pos: [0.04, 0, 0.38], yaw: -5 },
    rf: { pos: [-0.04, 0.07, -0.26], yaw: -10, heel: 40 },
  });
  return [
    { t: 0, pose: S() },
    { t: 0.1, pose: load, ease: "inOut" },
    { t: 0.2, pose: hit, ease: "snap" },
    { t: 0.3, pose: hit },
    { t: 0.55, pose: S(), ease: "inOut" },
  ];
}

function roundhouse(): Key[] {
  // rear-leg roundhouse to the body: pivot on the lead foot, chamber, snap, re-chamber, land
  const chamber = S({
    hips: { pos: [0, -0.08, 0.04], rot: [-4, 45, 0] },
    spine: [6, -25, 0],
    l: { dir: [-0.1, 0.45, 1], reach: 0.55, pole: [0.5, -1, -0.2] },
    r: { dir: [0.4, 0.45, 1], reach: 0.45, pole: [-0.55, -1, -0.2] },
    lf: { pos: [0.04, 0.02, 0.3], yaw: 55, heel: 25 },
    rf: { pos: [-0.05, 0.62, 0.2], point: 0.8, pole: [0.6, 0.4, 1] },
  });
  const ext = S({
    hips: { pos: [0, -0.06, 0.06], rot: [-12, 70, 10] },
    spine: [-4, -40, 6],
    head: [6, 0, 0],
    l: { dir: [-0.2, 0.4, 1], reach: 0.55, pole: [0.5, -1, -0.2] },
    r: { dir: [-0.2, -0.6, -0.6], reach: 0.9, pole: [-0.3, 0.2, 1] },
    lf: { pos: [0.04, 0.02, 0.3], yaw: 80, heel: 30 },
    rf: { pos: [0.1, 0.95, 0.95], point: 1, pole: [0.4, 1, 0.3] },
  });
  return [
    { t: 0, pose: S() },
    { t: 0.13, pose: chamber, ease: "out" },
    { t: 0.24, pose: ext, ease: "snap" },
    { t: 0.32, pose: ext },
    { t: 0.45, pose: chamber, ease: "inOut" },
    { t: 0.62, pose: S(), ease: "inOut" },
  ];
}

function uppercut(): Key[] {
  // rising uppercut: dip, explode up and forward off both feet, fist overhead, land
  const dip = S({
    hips: { pos: [0, -0.3, 0.06], rot: [16, -20, 0] },
    spine: [18, 25, 0],
    head: [12, 0, 0],
    l: { dir: [-0.1, 0.5, 1], reach: 0.5, pole: [0.5, -1, -0.2] },
    r: { dir: [0.2, -0.7, 0.6], reach: 0.75, pole: [-0.5, 0, -1] },
    lf: { pos: [0.05, 0, 0.38], yaw: -10 },
    rf: { pos: [-0.06, 0.04, -0.28], yaw: -40, heel: 25 },
  });
  const rise = S({
    hips: { pos: [0, 0.14, 0.32], rot: [-10, 20, -6] },
    spine: [-14, 25, -8],
    head: [-18, 0, 0],
    look: 0.6,
    shrug: [0, 25],
    l: { dir: [0.4, -0.3, 0.7], reach: 0.6, pole: [0.6, -0.5, -0.8] },
    r: { dir: [0.05, 1, 0.3], reach: 1.0, pole: [-1, 0, -0.2], twist: 40 },
    lf: { pos: [0.05, 0.28, 0.42], heel: 35, point: 0.7 },
    rf: { pos: [-0.04, 0.4, 0.05], point: 1, pole: [0, 0, 1] },
  });
  return [
    { t: 0, pose: S() },
    { t: 0.16, pose: dip, ease: "out" },
    { t: 0.32, pose: rise, ease: "snap" },
    { t: 0.48, pose: P(rise, { hips: { pos: [0, 0.16, 0.34] } }), ease: "out" },
    { t: 0.62, pose: P(dip, { hips: { pos: [0, -0.22, 0.12] }, r: { dir: [0.3, 0.2, 1], reach: 0.6, pole: [-0.6, -1, -0.2] } }), ease: "in" },
    { t: 0.85, pose: S(), ease: "inOut" },
  ];
}

function guard(): Key[] {
  // high guard: forearms up covering the face, chin tucked, weight down
  const g = S({
    hips: { pos: [0, -0.18, -0.02], rot: [10, -24, 0] },
    spine: [12, 12, 0],
    head: [14, 0, 0],
    shrug: [10, 10],
    l: { dir: [-0.42, 0.62, 0.68], reach: 0.5, pole: [0.25, -1, 0.15], twist: 60 },
    r: { dir: [0.55, 0.6, 0.62], reach: 0.47, pole: [-0.25, -1, 0.15], twist: -60 },
  });
  return [
    { t: 0, pose: g },
    { t: 0.6, pose: P(g, { hips: { pos: [0, -0.2, -0.02] } }) },
    { t: 1.2, pose: g },
  ];
}

// ------------------------------------------------------------------ reactions
function hit(): Key[] {
  const snap = S({
    hips: { pos: [0, -0.1, -0.08], rot: [-6, -38, 4] },
    spine: [-16, 6, 8],
    head: [-26, 18, 10],
    look: 0.2,
    l: { dir: [0.4, 0.3, 0.8], reach: 0.7, pole: [0.8, -0.6, -0.3] },
    r: { dir: [-0.1, 0.1, 0.9], reach: 0.65, pole: [-0.8, -0.6, -0.3] },
    lf: { pos: [0.04, 0, 0.28] },
  });
  return [
    { t: 0, pose: S() },
    { t: 0.06, pose: snap, ease: "snap" },
    { t: 0.16, pose: P(snap, { spine: [-10, 6, 5], head: [-14, 10, 6] }), ease: "out" },
    { t: 0.42, pose: S(), ease: "inOut" },
  ];
}

function launch(): Key[] {
  const blown = S({
    hips: { pos: [0, -0.02, -0.3], rot: [-18, -20, -6] },
    spine: [-26, 0, -8],
    head: [-30, 10, -6],
    look: 0.1,
    shrug: [20, 20],
    l: { dir: [1, 0.4, -0.3], reach: 0.95, pole: [0, -1, -1] },
    r: { dir: [-1, 0.5, -0.2], reach: 0.95, pole: [0, -1, -1] },
    lf: { pos: [0.06, 0.18, 0.05], point: 0.6 },
    rf: { pos: [-0.06, 0.05, -0.45], yaw: -30, heel: 20 },
  });
  const stumble = S({
    hips: { pos: [0, -0.26, -0.32], rot: [22, -25, 0] },
    spine: [20, 10, 0],
    head: [10, 0, 0],
    l: { dir: [0.3, -0.4, 0.8], reach: 0.8, pole: [0.8, 0, -0.5] },
    r: { dir: [-0.2, -0.6, 0.8], reach: 0.85, pole: [-0.8, 0, -0.5] },
    lf: { pos: [0.06, 0, -0.05], yaw: -10 },
    rf: { pos: [-0.06, 0, -0.55], yaw: -40 },
  });
  return [
    { t: 0, pose: S() },
    { t: 0.1, pose: blown, ease: "snap" },
    { t: 0.42, pose: stumble, ease: "in" },
    { t: 0.85, pose: P(stumble, { hips: { pos: [0, -0.2, -0.2] }, l: STANCE.l, r: STANCE.r }), ease: "out" },
    { t: 1.2, pose: S(), ease: "inOut" },
  ];
}

function knockout(): Key[] {
  const recoil = P(launch()[1].pose, {});
  const falling = S({
    hips: { pos: [0, -0.55, -0.45], rot: [-55, -20, -10] },
    spine: [-20, 0, -10],
    head: [-20, 15, 0],
    look: 0,
    l: { dir: [1, 0.6, 0.3], reach: 1, pole: [0, -1, -1] },
    r: { dir: [-1, 0.8, 0.2], reach: 1, pole: [0, -1, -1] },
    lf: { pos: [0.08, 0.15, 0.25], point: 0.7, pole: [0, 1, 1] },
    rf: { pos: [-0.12, 0, -0.05], pole: [0, 1, 1] },
  });
  const down = S({
    hips: { pos: [0, -0.82, -0.75], rot: [-84, -10, -4] },
    spine: [-4, 0, -4],
    head: [-6, 25, 0],
    look: 0,
    shrug: [0, 0],
    l: { dir: [1, 0.15, 0.55], reach: 1, pole: [0, -1, -0.2], twist: 0 },
    r: { dir: [-1, 0.1, 0.25], reach: 1, pole: [0, -1, -0.2] },
    lf: { pos: [0.16, 0.02, 0.15], yaw: 20, point: 0.6, pole: [0.3, 1, 0.3] },
    rf: { pos: [-0.2, 0.02, 0.1], yaw: -40, point: 0.6, pole: [-0.3, 1, 0.3] },
  });
  return [
    { t: 0, pose: S() },
    { t: 0.1, pose: recoil, ease: "snap" },
    { t: 0.5, pose: falling, ease: "in" },
    { t: 0.78, pose: P(down, { hips: { pos: [0, -0.76, -0.72] } }), ease: "in" },
    { t: 0.92, pose: down, ease: "out" },
    { t: 1.6, pose: P(down, { head: [-2, 35, 0] }), ease: "inOut" },
  ];
}

function rise(): Key[] {
  const ko = knockout();
  const down = ko[ko.length - 1].pose;
  const kneel = S({
    hips: { pos: [0, -0.5, -0.2], rot: [20, -20, 0] },
    spine: [20, 10, 0],
    l: { dir: [0.2, -0.8, 0.5], reach: 0.85, pole: [0.6, 0, -1] },
    r: { dir: [-0.1, -0.2, 1], reach: 0.6, pole: [-0.6, -1, 0] },
    lf: { pos: [0.04, 0, 0.3] },
    rf: { pos: [-0.06, 0, -0.5], heel: 50 },
  });
  return [
    { t: 0, pose: down },
    { t: 0.5, pose: kneel, ease: "inOut" },
    { t: 1.0, pose: S(), ease: "inOut" },
  ];
}


// ------------------------------------------------------------------ powers
function cast(): Key[] {
  // two-palm push (fireball / void bolt): coil both hands at the rear hip, then drive them out together
  const coil = S({
    hips: { pos: [0, -0.2, -0.06], rot: [6, -55, 0] },
    spine: [8, 30, 0],
    head: [6, 0, 0],
    look: 1,
    l: { dir: [-0.75, -0.25, 0.35], reach: 0.7, pole: [0.3, -1, -0.3], twist: 40 },
    r: { dir: [-0.35, -0.55, -0.1], reach: 0.55, pole: [-0.6, -0.6, -1], twist: -40 },
    lf: { pos: [0.05, 0, 0.36], yaw: -20 },
    rf: { pos: [-0.07, 0.03, -0.3], yaw: -50, heel: 18 },
  });
  const push = S({
    hips: { pos: [0, -0.17, 0.12], rot: [10, -5, 0] },
    spine: [10, 5, 0],
    head: [4, 0, 0],
    shrug: [10, 10],
    l: { dir: [-0.28, 0.12, 1], reach: 1.0, pole: [0.8, -0.6, -0.3], twist: -80 },
    r: { dir: [0.28, 0.12, 1], reach: 1.0, pole: [-0.8, -0.6, -0.3], twist: 80 },
    lf: { pos: [0.05, 0, 0.44], yaw: -10 },
    rf: { pos: [-0.05, 0.05, -0.28], yaw: -25, heel: 35 },
  });
  return [
    { t: 0, pose: S() },
    { t: 0.16, pose: coil, ease: "out" },
    { t: 0.26, pose: push, ease: "snap" },
    { t: 0.42, pose: push },
    { t: 0.62, pose: S(), ease: "inOut" },
  ];
}

function hurl(): Key[] {
  // overhead throw (magma hammer): rear arm loads high behind the head, whips over and down
  const load = S({
    hips: { pos: [0, -0.1, -0.1], rot: [-8, -45, 0] },
    spine: [-14, 30, 0],
    head: [-4, 0, 0],
    l: { dir: [0.35, 0.3, 1], reach: 0.8, pole: [0.6, -1, 0] },
    r: { dir: [-0.15, 0.85, -0.55], reach: 0.95, pole: [-0.5, 0.2, -1], twist: 20 },
    lf: { pos: [0.05, 0.06, 0.32], yaw: -10, heel: 10 },
    rf: { pos: [-0.07, 0, -0.32], yaw: -50 },
  });
  const release = S({
    hips: { pos: [0, -0.2, 0.16], rot: [16, 15, 0] },
    spine: [20, -5, 0],
    head: [8, 0, 0],
    l: { dir: [0.6, -0.4, 0.4], reach: 0.8, pole: [0.6, 0, -1] },
    r: { dir: [0.1, 0.25, 1], reach: 1.0, pole: [-0.8, 0.2, -0.6], twist: 60 },
    lf: { pos: [0.05, 0, 0.5], yaw: -5 },
    rf: { pos: [-0.04, 0.09, -0.22], yaw: -10, heel: 45 },
  });
  return [
    { t: 0, pose: S() },
    { t: 0.24, pose: load, ease: "out" },
    { t: 0.36, pose: release, ease: "snap" },
    { t: 0.5, pose: P(release, { r: { dir: [0.1, -0.4, 0.9], reach: 1.0, pole: [-0.8, 0.2, -0.6] } }), ease: "out" },
    { t: 0.78, pose: S(), ease: "inOut" },
  ];
}

function summon(): Key[] {
  // call the lightning: rear arm reaches for the sky, then drags the bolt down onto the target
  const sky = S({
    hips: { pos: [0, -0.04, -0.02], rot: [-6, -25, 0] },
    spine: [-14, 12, 0],
    head: [-28, 0, 0],
    look: 0,
    shrug: [0, 24],
    l: { dir: [0.75, -0.2, 0.5], reach: 0.85, pole: [0.6, -0.5, -1] },
    r: { dir: [-0.1, 1, 0.12], reach: 1.0, pole: [-1, 0, -0.2], twist: 30 },
    lf: { pos: [0.04, 0, 0.3] },
    rf: { pos: [-0.06, 0.03, -0.3], yaw: -48, heel: 10 },
  });
  const strike = S({
    hips: { pos: [0, -0.24, 0.08], rot: [16, -15, 0] },
    spine: [22, 10, 0],
    head: [12, 0, 0],
    l: { dir: [0.8, -0.3, 0.3], reach: 0.85, pole: [0.6, -0.5, -1] },
    r: { dir: [0.05, -0.3, 1], reach: 1.0, pole: [-1, 0, -0.2], twist: 60 },
  });
  return [
    { t: 0, pose: S() },
    { t: 0.28, pose: sky, ease: "out" },
    { t: 0.42, pose: P(sky, { r: { dir: [0, 1, 0.2], reach: 1.0, pole: [-1, 0, -0.2] }, hips: { pos: [0, -0.02, -0.02] } }) },
    { t: 0.52, pose: strike, ease: "snap" },
    { t: 0.85, pose: S(), ease: "inOut" },
  ];
}

function stomp(): Key[] {
  // lead knee to the chest, then drive the heel through the floor
  const lift = S({
    hips: { pos: [0, -0.02, -0.04], rot: [-4, -20, 0] },
    spine: [-6, 10, 0],
    l: { dir: [0.6, 0.6, 0.6], reach: 0.6, pole: [0.6, -1, 0] },
    r: { dir: [-0.6, 0.6, 0.6], reach: 0.6, pole: [-0.6, -1, 0] },
    lf: { pos: [0.06, 0.55, 0.18], point: 0.3, pole: [0, 0.3, 1] },
    rf: { pos: [-0.05, 0, -0.22], yaw: -30 },
  });
  const slam = S({
    hips: { pos: [0, -0.34, 0.08], rot: [18, -15, 0] },
    spine: [24, 10, 0],
    head: [16, 0, 0],
    shrug: [14, 14],
    l: { dir: [0.75, -0.5, 0.4], reach: 0.95, pole: [0.5, 0, -1] },
    r: { dir: [-0.75, -0.5, 0.4], reach: 0.95, pole: [-0.5, 0, -1] },
    lf: { pos: [0.08, 0, 0.42], yaw: -5 },
    rf: { pos: [-0.08, 0.02, -0.32], yaw: -40, heel: 20 },
  });
  return [
    { t: 0, pose: S() },
    { t: 0.28, pose: lift, ease: "out" },
    { t: 0.38, pose: slam, ease: "snap" },
    { t: 0.5, pose: P(slam, { hips: { pos: [0, -0.3, 0.08] } }), ease: "out" },
    { t: 0.72, pose: S(), ease: "inOut" },
  ];
}

function rush(): Key[] {
  // shoulder-down charge with the rear fist cocked forward (the game slides the fighter)
  const charge = S({
    hips: { pos: [0, -0.26, 0.12], rot: [24, -15, 0] },
    spine: [22, 10, 0],
    head: [0, 0, 0],
    l: { dir: [0.1, 0.35, 1], reach: 0.5, pole: [0.6, -1, -0.3] },
    r: { dir: [0.1, 0.15, 1], reach: 1.0, pole: [-0.9, -0.4, -0.3], twist: 70 },
    lf: { pos: [0.05, 0.04, 0.42], yaw: -5, heel: 15 },
    rf: { pos: [-0.05, 0.1, -0.36], yaw: -15, heel: 50 },
  });
  return [
    { t: 0, pose: S() },
    { t: 0.1, pose: charge, ease: "snap" },
    { t: 0.42, pose: P(charge, { lf: { pos: [0.05, 0.12, 0.3] }, rf: { pos: [-0.05, 0.03, -0.2] } }) },
    { t: 0.52, pose: charge },
    { t: 0.75, pose: S(), ease: "inOut" },
  ];
}

function vanish(): Key[] {
  // crouch into the void: arms cross, body folds — the game hides the model at the end
  const fold = S({
    hips: { pos: [0, -0.42, 0], rot: [24, -20, 0] },
    spine: [26, 10, 0],
    head: [24, 0, 0],
    l: { dir: [-0.7, 0.4, 0.6], reach: 0.5, pole: [0.5, -1, 0.3] },
    r: { dir: [0.7, 0.4, 0.6], reach: 0.5, pole: [-0.5, -1, 0.3] },
  });
  return [
    { t: 0, pose: S() },
    { t: 0.18, pose: fold, ease: "out" },
    { t: 0.36, pose: fold },
  ];
}

function grab(): Key[] {
  // Secret Commit GRAB: both hands shoot out, clamp, and haul the foe up and over
  const reach = S({
    hips: { pos: [0, -0.18, 0.16], rot: [12, -10, 0] },
    spine: [14, 5, 0],
    l: { dir: [-0.2, 0.25, 1], reach: 1.0, pole: [0.8, -0.5, 0], twist: -40 },
    r: { dir: [0.2, 0.25, 1], reach: 1.0, pole: [-0.8, -0.5, 0], twist: 40 },
    lf: { pos: [0.05, 0, 0.46] },
  });
  const haul = S({
    hips: { pos: [0, -0.06, -0.06], rot: [-14, -35, 0] },
    spine: [-20, 30, 0],
    head: [-10, 0, 0],
    l: { dir: [-0.3, 0.9, 0.3], reach: 0.8, pole: [0.8, 0, -0.4] },
    r: { dir: [0.2, 0.95, 0.1], reach: 0.85, pole: [-0.8, 0, -0.4] },
    lf: { pos: [0.05, 0, 0.3] },
    rf: { pos: [-0.07, 0, -0.34], yaw: -50 },
  });
  return [
    { t: 0, pose: S() },
    { t: 0.14, pose: reach, ease: "snap" },
    { t: 0.3, pose: reach },
    { t: 0.55, pose: haul, ease: "inOut" },
    { t: 0.9, pose: S(), ease: "inOut" },
  ];
}

function chargeLoop(): Key[] {
  // Secret Commit power-up: low wide base, fists clenched at the hips, shaking with intent
  const base = S({
    hips: { pos: [0, -0.3, 0], rot: [10, -10, 0] },
    spine: [6, 5, 0],
    head: [10, 0, 0],
    shrug: [18, 18],
    l: { dir: [0.55, -0.7, 0.25], reach: 0.7, pole: [0.4, 0, -1], twist: 0 },
    r: { dir: [-0.55, -0.7, 0.25], reach: 0.7, pole: [-0.4, 0, -1], twist: 0 },
    lf: { pos: [0.1, 0, 0.3], yaw: -20 },
    rf: { pos: [-0.1, 0, -0.26], yaw: -40 },
  });
  return [
    { t: 0, pose: base },
    { t: 0.5, pose: P(base, { hips: { pos: [0, -0.33, 0] }, spine: [9, 5, 0], shrug: [24, 24] }), ease: "inOut" },
    { t: 1.0, pose: base, ease: "inOut" },
  ];
}

// ------------------------------------------------------------------ front end
function selectPose(): Key[] {
  // character-select lock-in: gather low, then explode up into a roaring, arms-wide power pose and hold it
  const gather = S({
    hips: { pos: [0, -0.26, -0.02], rot: [16, -6, 0] },
    spine: [24, 4, 0],
    head: [20, 0, 0],
    look: 0,
    shrug: [12, 12],
    l: { dir: [-0.55, -0.35, 0.75], reach: 0.55, pole: [0.9, -0.6, 0.1] },
    r: { dir: [0.55, -0.35, 0.75], reach: 0.55, pole: [-0.9, -0.6, 0.1] },
    lf: { pos: [0.13, 0, 0.1], yaw: 6, heel: 0 },
    rf: { pos: [-0.13, 0, -0.08], yaw: -14, heel: 0 },
  });
  const roar = S({
    hips: { pos: [0, -0.1, -0.03], rot: [-6, -4, 0] },
    spine: [-16, 2, 0],
    head: [-22, 0, 0],
    look: 0,
    shrug: [30, 30],
    l: { dir: [0.92, 0.5, 0.25], reach: 0.97, pole: [0.25, -1, -0.5], twist: 0 },
    r: { dir: [-0.92, 0.5, 0.25], reach: 0.97, pole: [-0.25, -1, -0.5], twist: 0 },
    lf: { pos: [0.17, 0, 0.12], yaw: 12, heel: 0 },
    rf: { pos: [-0.17, 0, -0.1], yaw: -22, heel: 0 },
  });
  // double-biceps flex: elbows out at shoulder height, fists up by the ears
  const flex = P(roar, {
    hips: { pos: [0, -0.12, -0.02] },
    spine: [-6, 2, 0],
    head: [-4, 0, 0],
    l: { dir: [0.75, 0.62, 0.2], reach: 0.5, pole: [0.6, -0.9, -0.2], twist: 20 },
    r: { dir: [-0.75, 0.62, 0.2], reach: 0.5, pole: [-0.6, -0.9, -0.2], twist: 20 },
  });
  return [
    { t: 0, pose: S() },
    { t: 0.28, pose: gather, ease: "out" },
    { t: 0.5, pose: roar, ease: "snap" },
    { t: 1.25, pose: P(roar, { head: [-26, 0, 0], shrug: [34, 34] }), ease: "inOut" },
    { t: 1.6, pose: flex, ease: "out" },
    { t: 2.4, pose: P(flex, { hips: { pos: [0, -0.14, -0.02] } }), ease: "inOut" },
  ];
}

// ------------------------------------------------------------------ air game: jump, flips, flying kick, sweep
// The arc and the somersault are driven by the game (Fighter.y / spin pivot); these clips only shape the body,
// so a front flip and a back flip share the same tuck and every fighter keeps its own proportions.
const LOAD = S({
  hips: { pos: [0, -0.3, -0.02], rot: [16, -18, 0] },
  spine: [20, 10, 0],
  head: [12, 0, 0],
  l: { dir: [-0.1, -0.5, 0.9], reach: 0.6, pole: [0.6, -0.4, -0.6] },
  r: { dir: [0.3, -0.55, 0.8], reach: 0.6, pole: [-0.6, -0.4, -0.6] },
  lf: { pos: [0.08, 0, 0.2], yaw: -6 },
  rf: { pos: [-0.08, 0, -0.14], yaw: -30, heel: 10 },
});
const TAKEOFF = S({
  hips: { pos: [0, 0.02, 0.02], rot: [-4, -12, 0] },
  spine: [-6, 4, 0],
  head: [-6, 0, 0],
  shrug: [16, 16],
  l: { dir: [-0.1, 0.9, 0.35], reach: 0.85, pole: [0.6, -0.2, -0.8] },
  r: { dir: [0.1, 0.9, 0.35], reach: 0.85, pole: [-0.6, -0.2, -0.8] },
  lf: { pos: [0.05, -0.02, 0.06], point: 1 },
  rf: { pos: [-0.05, -0.02, -0.04], point: 1 },
});
const TUCK = S({
  hips: { pos: [0, 0.06, 0], rot: [30, -6, 0] },
  spine: [38, 4, 0],
  head: [26, 0, 0],
  look: 0.3,
  shrug: [8, 8],
  l: { dir: [-0.25, -0.45, 0.85], reach: 0.72, pole: [0.8, 0.2, -0.4] },
  r: { dir: [0.25, -0.45, 0.85], reach: 0.72, pole: [-0.8, 0.2, -0.4] },
  lf: { pos: [0.07, 0.56, 0.3], point: 0.7, pole: [0.1, 1, 0.6] },
  rf: { pos: [-0.07, 0.52, 0.22], point: 0.7, pole: [-0.1, 1, 0.6] },
});
const DROP = S({
  hips: { pos: [0, -0.02, 0], rot: [4, -20, 0] },
  spine: [6, 8, 0],
  l: { dir: [-0.6, 0.2, 0.8], reach: 0.8, pole: [0.6, -1, -0.2] },
  r: { dir: [0.6, 0.15, 0.7], reach: 0.8, pole: [-0.6, -1, -0.2] },
  lf: { pos: [0.05, 0.08, 0.2], point: 0.4 },
  rf: { pos: [-0.06, 0.1, -0.14], point: 0.4 },
});

function jumpClip(): Key[] {
  // straight up: load, spring, knees to the chest at the apex, legs reach for the floor
  const apex = P(TUCK, { hips: { rot: [12, -20, 0] }, spine: [14, 10, 0], head: [8, 0, 0], look: 1, l: STANCE.l, r: STANCE.r, lf: { pos: [0.06, 0.4, 0.26] }, rf: { pos: [-0.07, 0.3, -0.04] } });
  return [
    { t: 0, pose: S() },
    { t: 0.06, pose: LOAD, ease: "out" },
    { t: 0.16, pose: TAKEOFF, ease: "snap" },
    { t: 0.34, pose: apex, ease: "out" },
    { t: 0.5, pose: P(apex, { lf: { pos: [0.06, 0.34, 0.24] } }), ease: "inOut" },
    { t: 0.66, pose: DROP, ease: "in" },
  ];
}

function flipClip(): Key[] {
  // somersault body: arms throw up, tight tuck while the pivot rotates, open out and spot the landing
  return [
    { t: 0, pose: S() },
    { t: 0.06, pose: LOAD, ease: "out" },
    { t: 0.15, pose: TAKEOFF, ease: "snap" },
    { t: 0.27, pose: TUCK, ease: "out" },
    { t: 0.52, pose: P(TUCK, { spine: [42, 4, 0], lf: { pos: [0.07, 0.6, 0.32] }, rf: { pos: [-0.07, 0.56, 0.24] } }), ease: "inOut" },
    { t: 0.68, pose: DROP, ease: "out" },
    { t: 0.76, pose: DROP },
  ];
}

function landClip(): Key[] {
  // absorb the drop: knees give, hands out for balance, back into stance
  const absorb = S({
    hips: { pos: [0, -0.36, -0.02], rot: [20, -22, 0] },
    spine: [22, 10, 0],
    head: [10, 0, 0],
    l: { dir: [-0.7, -0.1, 0.7], reach: 0.75, pole: [0.6, -1, -0.2] },
    r: { dir: [0.7, -0.15, 0.6], reach: 0.75, pole: [-0.6, -1, -0.2] },
    lf: { pos: [0.07, 0, 0.28], yaw: -10 },
    rf: { pos: [-0.08, 0.02, -0.24], yaw: -40, heel: 14 },
  });
  return [
    { t: 0, pose: DROP },
    { t: 0.07, pose: absorb, ease: "out" },
    { t: 0.26, pose: S(), ease: "inOut" },
  ];
}

function airKick(): Key[] {
  // flying side kick: chamber the rear leg, drive it out heel-first, the lead leg tucked under
  const chamber = S({
    hips: { pos: [0, 0.04, 0], rot: [-6, 40, 0] },
    spine: [-2, -20, 0],
    l: { dir: [-0.1, 0.45, 1], reach: 0.55, pole: [0.5, -1, -0.2] },
    r: { dir: [0.5, 0.3, 0.9], reach: 0.5, pole: [-0.6, -1, -0.2] },
    lf: { pos: [0.06, 0.5, 0.2], point: 0.8, pole: [0.2, 1, 0.6] },
    rf: { pos: [-0.04, 0.62, 0.3], point: 0.8, pole: [0.3, 0.6, 1] },
  });
  const ext = S({
    hips: { pos: [0, 0.06, 0.08], rot: [-16, 72, 8] },
    spine: [-8, -36, 4],
    head: [8, 0, 0],
    l: { dir: [-0.3, 0.35, 1], reach: 0.6, pole: [0.5, -1, -0.2] },
    r: { dir: [-0.2, -0.5, -0.7], reach: 0.9, pole: [-0.3, 0.2, 1] },
    lf: { pos: [0.08, 0.5, 0.06], point: 0.8, pole: [0.2, 1, 0.6] },
    rf: { pos: [0.08, 0.78, 1.05], point: 0.2, pole: [0.4, 1, 0.3] },
  });
  return [
    { t: 0, pose: TUCK },
    { t: 0.08, pose: chamber, ease: "out" },
    { t: 0.16, pose: ext, ease: "snap" },
    { t: 0.36, pose: P(ext, { rf: { pos: [0.08, 0.74, 1.02] } }) },
    { t: 0.5, pose: DROP, ease: "inOut" },
  ];
}

function sweep(): Key[] {
  // low spinning leg sweep: drop onto the lead leg, the rear leg scythes along the floor
  const drop = S({
    hips: { pos: [0, -0.52, -0.02], rot: [24, 10, 0] },
    spine: [26, -10, 0],
    head: [18, 0, 0],
    l: { dir: [-0.2, -0.9, 0.4], reach: 0.8, pole: [0.6, 0, -1] },
    r: { dir: [0.4, -0.6, 0.6], reach: 0.6, pole: [-0.6, -0.4, -0.6] },
    lf: { pos: [0.14, 0, 0.18], yaw: 20, pole: [0.4, 0.2, 1] },
    rf: { pos: [-0.25, 0.02, -0.25], yaw: -60, point: 0.4, pole: [-0.6, 0.4, 0.4] },
  });
  const scythe = S({
    hips: { pos: [0, -0.56, 0.02], rot: [26, 70, 6] },
    spine: [24, -30, 0],
    head: [14, 0, 0],
    l: { dir: [0.2, -0.95, 0.2], reach: 0.82, pole: [0.6, 0, -1] },
    r: { dir: [0.5, -0.3, 0.7], reach: 0.55, pole: [-0.6, -0.6, -0.4] },
    lf: { pos: [0.14, 0, 0.16], yaw: 70, pole: [0.6, 0.2, 1] },
    rf: { pos: [0.1, 0.06, 1.1], yaw: 40, point: 0.9, pole: [0.2, 1, 0.2] },
  });
  return [
    { t: 0, pose: S() },
    { t: 0.12, pose: drop, ease: "out" },
    { t: 0.26, pose: scythe, ease: "snap" },
    { t: 0.38, pose: P(scythe, { rf: { pos: [0.2, 0.06, 0.95] } }) },
    { t: 0.52, pose: drop, ease: "inOut" },
    { t: 0.72, pose: S(), ease: "inOut" },
  ];
}

/** Build every clip for one fighter. `walkSpeed` is in model units per second (keeps feet from skating). */
export function buildMoves(model: THREE.Object3D, walkSpeed: number) {
  const rig = new Rig(model);
  const stride = Math.min(0.32, (walkSpeed * 0.44) / 4 / rig.L);
  const defs: [string, Key[]][] = [
    ["stance", stanceLoop()],
    ["idle", idleLoop()],
    ["walk", walkLoop(stride)],
    ["jab", jab()],
    ["heavy", cross()],
    ["kick", roundhouse()],
    ["special", uppercut()],
    ["guard", guard()],
    ["hit", hit()],
    ["launch", launch()],
    ["ko", knockout()],
    ["rise", rise()],
    ["taunt", tauntLoop()],
    ["cast", cast()],
    ["hurl", hurl()],
    ["summon", summon()],
    ["stomp", stomp()],
    ["rush", rush()],
    ["vanish", vanish()],
    ["grab", grab()],
    ["charge", chargeLoop()],
    ["select", selectPose()],
    ["jump", jumpClip()],
    ["flip", flipClip()],
    ["land", landClip()],
    ["airkick", airKick()],
    ["sweep", sweep()],
  ];
  return { rig, clips: new Map(defs.map(([n, k]) => [n, rig.clip(n, k)])) };
}
