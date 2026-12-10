import * as THREE from "three";
import type { Stage } from "./stage";
import type { Fighter } from "./fighter";
import type { Showcase } from "./menu/showcase";
import { canvas, tex } from "./render/textures";
import { GRID_W, GRID_H, CACHES } from "../chain/world";

/**
 * BLOODLOCK: AFTER DARK — the walkable Rust Market street (the market arena set, seen from the road).
 * The player's own fighter walks it in 2.5D; every interaction is a "spot" the HUD prompts for:
 * six sealed caches, the Lock vault door, the crew board, the night-auction podium, the danfo conductor (daily keys)
 * and a street challenger. Digging works anywhere: the road is the 16 x 8 hunt grid.
 * Everything here is static meshes + unlit / emissive materials: no lights are added (no shader recompiles).
 */

export type SpotKind = "cache" | "lock" | "crews" | "auction" | "daily" | "fight";
export interface Spot {
  kind: SpotKind;
  slot?: number;
  x: number;
  z: number;
  r: number;
  label: string;
  hint: string;
}

/** the hunt grid covers the open road */
export const ROAD = { x0: -14, x1: 14, z0: -1.8, z1: 3.4 };
const CW = (ROAD.x1 - ROAD.x0) / GRID_W;
const CH = (ROAD.z1 - ROAD.z0) / GRID_H;
const HEAT_COL = ["#4aa8ff", "#ffb02e", "#ff3b2f", "#ffe9a8"];

const CRATES: [number, number][] = [
  [-12.2, 2.4],
  [-6.5, -1.1],
  [-2.2, 2.7],
  [2.6, 0.9],
  [8.8, 2.6],
  [12.6, -0.9],
];

function signTex(title: string, sub: string, color: string) {
  const { c, g } = canvas(512, 192);
  g.fillStyle = "#0a0809";
  g.fillRect(0, 0, 512, 192);
  g.strokeStyle = color;
  g.lineWidth = 7;
  g.strokeRect(10, 10, 492, 172);
  g.fillStyle = color;
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.font = "86px Anton, Impact, sans-serif";
  g.fillText(title, 256, sub ? 82 : 98);
  if (sub) {
    g.font = "600 30px Inter, Arial, sans-serif";
    g.fillStyle = "#e9dccf";
    g.fillText(sub, 256, 150);
  }
  return tex(c, true);
}

function ringTex() {
  const { c, g } = canvas(128);
  const grd = g.createRadialGradient(64, 64, 34, 64, 64, 62);
  grd.addColorStop(0, "rgba(255,255,255,0)");
  grd.addColorStop(0.55, "rgba(255,255,255,1)");
  grd.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = grd;
  g.fillRect(0, 0, 128, 128);
  return tex(c, false);
}

function frameTex() {
  const { c, g } = canvas(128);
  g.strokeStyle = "#fff";
  g.lineWidth = 6;
  g.strokeRect(5, 5, 118, 118);
  g.globalAlpha = 0.18;
  g.fillStyle = "#fff";
  g.fillRect(5, 5, 118, 118);
  return tex(c, false);
}

interface CrateFx {
  root: THREE.Group;
  lid: THREE.Mesh;
  ring: THREE.Mesh;
  t: number; // time since it was opened (-1 = sealed)
}

export class Street {
  group = new THREE.Group();
  spots: Spot[] = [];
  player?: Fighter;
  npc?: Fighter;
  npcId = 0;
  px = 0;
  pz = 1.6;
  private heading = Math.PI;
  private moving = false;
  near: Spot | null = null;
  /** HUD: the spot in reach changed */
  onNear?: (s: Spot | null) => void;
  /** touch stick (-1..1); keyboard comes from the held-key state passed to update() */
  stick = { x: 0, y: 0 };
  frozen = false;
  private crates: CrateFx[] = [];
  private cell!: THREE.Mesh;
  private marks!: THREE.InstancedMesh;
  private markN = 0;
  private lockWheels: THREE.Mesh[] = [];
  private t = 0;
  private built = false;
  private want = new THREE.Vector3();
  private look = new THREE.Vector3();

  constructor(
    private stage: Stage,
    private showcase: Showcase,
  ) {}

  /** grid cell under the player */
  get cellAt() {
    return {
      col: THREE.MathUtils.clamp(Math.floor((this.px - ROAD.x0) / CW), 0, GRID_W - 1),
      row: THREE.MathUtils.clamp(Math.floor((this.pz - ROAD.z0) / CH), 0, GRID_H - 1),
    };
  }

  private build() {
    if (this.built) return;
    this.built = true;
    const g = this.group;
    const steel = new THREE.MeshStandardMaterial({ color: "#2a2624", metalness: 0.85, roughness: 0.38 });
    const dark = new THREE.MeshStandardMaterial({ color: "#151314", metalness: 0.4, roughness: 0.6 });
    const gold = new THREE.MeshStandardMaterial({ color: "#d6a24a", metalness: 1, roughness: 0.28 });
    const red = new THREE.MeshBasicMaterial({ color: new THREE.Color("#ff2a3a").multiplyScalar(1.5) });
    const ring = ringTex();
    const ringMat = (c: string, o = 0.55) =>
      new THREE.MeshBasicMaterial({ color: new THREE.Color(c), map: ring, transparent: true, opacity: o, blending: THREE.AdditiveBlending, depthWrite: false });

    // ---- sealed caches: dark steel crates, red seal bands, a gold padlock, a turning seal ring on the asphalt
    const body = new THREE.BoxGeometry(0.86, 0.52, 0.6);
    const lidG = new THREE.BoxGeometry(0.9, 0.12, 0.64);
    const band = new THREE.BoxGeometry(0.9, 0.05, 0.62);
    const lockG = new THREE.BoxGeometry(0.16, 0.14, 0.06);
    const shackle = new THREE.TorusGeometry(0.055, 0.016, 6, 12, Math.PI);
    const ringG = new THREE.PlaneGeometry(1.7, 1.7);
    CRATES.forEach(([x, z], slot) => {
      const root = new THREE.Group();
      root.position.set(x, 0, z);
      root.rotation.y = (slot % 2 ? -1 : 1) * 0.35;
      const b = new THREE.Mesh(body, steel);
      b.position.y = 0.26;
      b.castShadow = true;
      const lid = new THREE.Mesh(lidG, dark);
      lid.position.y = 0.58;
      lid.castShadow = true;
      const b1 = new THREE.Mesh(band, red);
      b1.position.y = 0.36;
      const lk = new THREE.Mesh(lockG, gold);
      lk.position.set(0, 0.42, 0.33);
      const sh = new THREE.Mesh(shackle, gold);
      sh.position.set(0, 0.49, 0.33);
      const rg = new THREE.Mesh(ringG, ringMat("#ff3346", 0.42));
      rg.rotation.x = -Math.PI / 2;
      rg.position.y = 0.02;
      rg.renderOrder = 2;
      root.add(b, lid, b1, lk, sh, rg);
      g.add(root);
      this.crates.push({ root, lid, ring: rg, t: -1 });
      this.spots.push({ kind: "cache", slot, x, z, r: 1.25, label: `SEALED CACHE ${slot + 1}`, hint: "OPEN · 1 KEY" });
    });

    // ---- THE LOCK: a vault door on the pavement with four digit wheels
    const door = new THREE.Group();
    door.position.set(0, 0.18, -4.75);
    const frame = new THREE.Mesh(new THREE.BoxGeometry(3.1, 3.4, 0.4), dark);
    frame.position.y = 1.7;
    frame.castShadow = true;
    const disc = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 1.2, 0.28, 40), steel);
    disc.rotation.x = Math.PI / 2;
    disc.position.set(0, 1.75, 0.3);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(1.22, 0.06, 8, 48), gold);
    rim.position.set(0, 1.75, 0.45);
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.2, 24), gold);
    hub.rotation.x = Math.PI / 2;
    hub.position.set(0, 1.75, 0.5);
    door.add(frame, disc, rim, hub);
    const wheelG = new THREE.CylinderGeometry(0.17, 0.17, 0.16, 8);
    for (let i = 0; i < 4; i++) {
      const w = new THREE.Mesh(wheelG, i % 2 ? gold : steel);
      w.rotation.z = Math.PI / 2;
      w.position.set(-0.57 + i * 0.38, 1.05, 0.5);
      door.add(w);
      this.lockWheels.push(w);
    }
    const glow = new THREE.Mesh(new THREE.TorusGeometry(0.9, 0.025, 6, 48), red);
    glow.position.set(0, 1.75, 0.46);
    door.add(glow);
    const lockSign = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 0.9), new THREE.MeshBasicMaterial({ map: signTex("THE LOCK", "4 DIGITS · SEALED BY FHE", "#ff3346"), color: new THREE.Color(1.3, 1.3, 1.3) }));
    lockSign.position.set(0, 3.85, 0.21);
    door.add(lockSign);
    g.add(door);
    this.spots.push({ kind: "lock", x: 0, z: -1.6, r: 1.7, label: "THE LOCK", hint: "CRACK THE CODE" });

    // ---- crew board
    const board = new THREE.Group();
    board.position.set(-4.7, 0.18, -4.05);
    const panel = new THREE.Mesh(new THREE.PlaneGeometry(1.9, 1.15), new THREE.MeshBasicMaterial({ map: signTex("CREWS", "WEEKLY TURF · TREASURIES", "#3ddc84"), color: new THREE.Color(1.25, 1.25, 1.25) }));
    panel.position.y = 1.75;
    const back = new THREE.Mesh(new THREE.BoxGeometry(2.05, 1.3, 0.08), dark);
    back.position.set(0, 1.75, -0.05);
    const postG = new THREE.CylinderGeometry(0.04, 0.04, 2.4, 6);
    const p1 = new THREE.Mesh(postG, steel);
    p1.position.set(-0.9, 1.2, -0.08);
    const p2 = p1.clone();
    p2.position.x = 0.9;
    board.add(panel, back, p1, p2);
    g.add(board);
    this.spots.push({ kind: "crews", x: -4.7, z: -1.6, r: 1.5, label: "CREW BOARD", hint: "JOIN · FOUND · TREASURY" });

    // ---- night auction podium
    const pod = new THREE.Group();
    pod.position.set(7.6, 0, -3.3);
    const table = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.95, 0.8), dark);
    table.position.y = 0.475;
    table.castShadow = true;
    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(0.34, 20, 12, 0, Math.PI * 2, 0, Math.PI / 2),
      new THREE.MeshStandardMaterial({ color: "#9fd0ff", metalness: 0.1, roughness: 0.05, transparent: true, opacity: 0.25 }),
    );
    dome.position.y = 0.96;
    const gem = new THREE.Mesh(new THREE.OctahedronGeometry(0.14), new THREE.MeshBasicMaterial({ color: new THREE.Color("#b36bff").multiplyScalar(1.6) }));
    gem.position.y = 1.12;
    gem.name = "gem";
    const aSign = new THREE.Mesh(new THREE.PlaneGeometry(1.9, 0.72), new THREE.MeshBasicMaterial({ map: signTex("AUCTION", "SEALED BIDS · cBLOOD", "#b36bff"), color: new THREE.Color(1.3, 1.3, 1.3) }));
    aSign.position.set(0, 2.1, -0.1);
    const aPost = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 1.6, 6), steel);
    aPost.position.set(0, 1.0, -0.38);
    pod.add(table, dome, gem, aSign, aPost);
    g.add(pod);
    this.spots.push({ kind: "auction", x: 7.6, z: -1.6, r: 1.5, label: "NIGHT AUCTION", hint: "BID · LIST · SETTLE" });

    // ---- the danfo conductor's key box (daily keys)
    const kiosk = new THREE.Group();
    kiosk.position.set(3.9, 0, -3.3);
    const kb = new THREE.Mesh(new THREE.BoxGeometry(0.7, 1.1, 0.5), steel);
    kb.position.y = 0.55;
    kb.castShadow = true;
    const ks = new THREE.Mesh(new THREE.PlaneGeometry(1.3, 0.5), new THREE.MeshBasicMaterial({ map: signTex("KEYS", "DAILY · STREET FIGHTS", "#ffb02e"), color: new THREE.Color(1.3, 1.3, 1.3) }));
    ks.position.set(0, 1.45, 0.05);
    kiosk.add(kb, ks);
    g.add(kiosk);
    this.spots.push({ kind: "daily", x: 3.9, z: -1.6, r: 1.3, label: "KEY BOX", hint: "DAILY KEYS" });

    // ---- street challenger (a roster fighter, placed in enter())
    this.spots.push({ kind: "fight", x: 11.0, z: 0.9, r: 1.6, label: "STREET CHALLENGER", hint: "FIGHT · +2 KEYS" });

    // ---- hunt grid: the cell under the player + this round's dig marks
    this.cell = new THREE.Mesh(
      new THREE.PlaneGeometry(CW * 0.96, CH * 0.92),
      new THREE.MeshBasicMaterial({ map: frameTex(), color: new THREE.Color("#ffd9a0"), transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    this.cell.rotation.x = -Math.PI / 2;
    this.cell.position.y = 0.025;
    this.cell.renderOrder = 2;
    g.add(this.cell);
    this.marks = new THREE.InstancedMesh(
      new THREE.CircleGeometry(0.26, 20),
      new THREE.MeshBasicMaterial({ map: ring, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false }),
      GRID_W * GRID_H,
    );
    this.marks.count = 0;
    this.marks.frustumCulled = false;
    this.marks.renderOrder = 2;
    g.add(this.marks);
  }

  /** mark a dig of this round on the road (colour = heat) */
  mark(col: number, row: number, heat: number) {
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(ROAD.x0 + (col + 0.5) * CW, 0.03, ROAD.z0 + (row + 0.5) * CH),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0)),
      new THREE.Vector3(1, 1, 1),
    );
    this.marks.setMatrixAt(this.markN, m);
    this.marks.setColorAt(this.markN, new THREE.Color(HEAT_COL[heat] ?? "#fff").multiplyScalar(1.3));
    this.markN = Math.min(this.markN + 1, GRID_W * GRID_H - 1);
    this.marks.count = this.markN;
    this.marks.instanceMatrix.needsUpdate = true;
    if (this.marks.instanceColor) this.marks.instanceColor.needsUpdate = true;
  }
  clearMarks() {
    this.markN = 0;
    this.marks.count = 0;
  }

  /** a crate was opened: the lid pops, the seal flashes gold, then it reseals */
  popCrate(slot: number) {
    const c = this.crates[slot];
    if (c) c.t = 0;
  }
  spinLock() {
    for (const w of this.lockWheels) w.userData.spin = 1.2 + Math.random() * 1.5;
  }

  async enter(pick: number, npc: number) {
    this.build();
    this.showcase.hide();
    await this.stage.useArena("market");
    const [me, rival] = await Promise.all([this.showcase.get(pick), this.showcase.get(npc)]);
    this.player = me;
    this.npc = rival;
    this.npcId = npc;
    for (const f of [me, rival]) {
      f.root.visible = true;
      f.model.visible = true;
      f.model.scale.setScalar(f.def.scale);
    }
    const s = this.spots.find((p) => p.kind === "fight")!;
    rival.root.position.set(s.x + 0.4, 0, s.z - 0.5);
    rival.root.rotation.y = -Math.PI / 2 - 0.5;
    rival.play("taunt", 0);
    me.play("stance", 0);
    this.px = 0;
    this.pz = 1.6;
    this.heading = Math.PI;
    this.stage.scene.add(this.group);
    this.place();
    this.stage.menuLight(0.35);
    this.camera(0, true);
    await this.stage.prewarm();
  }

  leave() {
    this.stage.scene.remove(this.group);
    for (const f of [this.player, this.npc]) {
      if (!f) continue;
      f.root.visible = false;
      f.root.position.set(0, 0, 0);
      f.root.rotation.set(0, 0, 0);
    }
    this.player = this.npc = undefined;
    this.near = null;
  }

  /** hide the street while a street fight runs (the match brings its own fighters) */
  suspend(on: boolean) {
    this.group.visible = !on;
    for (const f of [this.player, this.npc]) if (f) f.root.visible = !on;
    if (!on && this.player) {
      this.moving = false;
      this.player.play("stance", 0);
      this.npc?.play("taunt", 0);
      this.stage.menuLight(0.35);
      this.camera(0, true);
    }
  }

  private place() {
    const f = this.player!;
    f.root.position.set(this.px, 0, this.pz);
    f.root.rotation.y = this.heading;
    const { col, row } = this.cellAt;
    this.cell.position.x = ROAD.x0 + (col + 0.5) * CW;
    this.cell.position.z = ROAD.z0 + (row + 0.5) * CH;
  }

  private camera(dt: number, snap = false) {
    this.want.set(this.px * 0.82, 3.1, this.pz + 6.6);
    this.look.set(this.px * 0.94, 1.0, this.pz - 1.6);
    if (snap) this.stage.snapCamera(this.want, this.look);
    this.stage.cinematic(this.want, this.look, snap ? 1 : dt, 3.2);
  }

  update(dt: number, keys: { left: boolean; right: boolean; up: boolean; down: boolean }) {
    if (!this.player) return;
    this.t += dt;
    let dx = (keys.right ? 1 : 0) - (keys.left ? 1 : 0) + this.stick.x;
    let dz = (keys.down ? 1 : 0) - (keys.up ? 1 : 0) + this.stick.y;
    const len = Math.hypot(dx, dz);
    if (this.frozen || len < 0.15) {
      dx = dz = 0;
    } else {
      dx /= Math.max(1, len);
      dz /= Math.max(1, len);
    }
    const moving = dx !== 0 || dz !== 0;
    if (moving) {
      const sp = 3.6 * Math.min(1, len);
      let nx = this.px + dx * sp * dt;
      let nz = this.pz + dz * sp * dt;
      nx = THREE.MathUtils.clamp(nx, ROAD.x0 + 0.3, ROAD.x1 - 0.3);
      nz = THREE.MathUtils.clamp(nz, ROAD.z0 + 0.05, ROAD.z1 - 0.05);
      // crates and the challenger are solid
      const solid: [number, number, number][] = [...CRATES.map(([x, z]) => [x, z, 0.75] as [number, number, number]), [11.4, 0.4, 0.6]];
      for (const [cx, cz, r] of solid) {
        const ddx = nx - cx,
          ddz = nz - cz,
          d = Math.hypot(ddx, ddz);
        if (d < r && d > 1e-4) {
          nx = cx + (ddx / d) * r;
          nz = cz + (ddz / d) * r;
        }
      }
      this.px = nx;
      this.pz = nz;
      const target = Math.atan2(dx, dz);
      let dh = target - this.heading;
      dh = Math.atan2(Math.sin(dh), Math.cos(dh));
      this.heading += dh * Math.min(1, dt * 12);
    }
    if (moving !== this.moving) {
      this.moving = moving;
      this.player.play(moving ? "walk" : "stance", 0.18, moving ? 1.25 : 1);
    }
    this.player.mixer.update(dt);
    this.npc?.mixer.update(dt);
    this.place();
    this.camera(dt);

    // crates: pop / reseal; seals breathe
    for (const c of this.crates) {
      const ringM = c.ring.material as THREE.MeshBasicMaterial;
      c.ring.rotation.z += dt * 0.6;
      if (c.t >= 0) {
        c.t += dt;
        const k = c.t;
        c.lid.position.y = 0.58 + Math.max(0, Math.sin(Math.min(k, 0.6) * Math.PI / 0.6)) * 0.5;
        c.lid.rotation.x = -Math.min(1, k * 3) * 0.6 * (k < 1.6 ? 1 : Math.max(0, 1 - (k - 1.6) * 2));
        ringM.color.set(k < 1.6 ? "#ffd27a" : "#ff3346");
        ringM.opacity = k < 1.6 ? 0.8 : 0.42;
        if (k > 2.2) {
          c.t = -1;
          c.lid.position.y = 0.58;
          c.lid.rotation.x = 0;
        }
      } else ringM.opacity = 0.32 + Math.sin(this.t * 2.2 + c.root.position.x) * 0.1;
    }
    for (const w of this.lockWheels) {
      const s = (w.userData.spin as number) || 0;
      if (s > 0) {
        w.rotation.x += dt * 14 * s;
        w.userData.spin = Math.max(0, s - dt);
      }
    }
    const cellM = this.cell.material as THREE.MeshBasicMaterial;
    cellM.opacity = 0.32 + Math.sin(this.t * 4) * 0.12;

    // the closest spot in reach
    let best: Spot | null = null;
    let bd = Infinity;
    for (const s of this.spots) {
      const d = Math.hypot(this.px - s.x, this.pz - s.z);
      if (d < s.r && d < bd) {
        bd = d;
        best = s;
      }
    }
    if (best !== this.near) {
      this.near = best;
      this.onNear?.(best);
    }
  }
}

export { CACHES };
