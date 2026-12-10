import * as THREE from "three";
import type { Fighter } from "./fighter";
import type { Fx } from "./fx";
import type { PowerId } from "../data/fighters";
import { radial } from "./render/textures";

/**
 * Signature powers — fireball, void bolt, Danfo rush, phase-step teleport, magma hammer, quake stomp,
 * red lightning and dust devil. Each one is a short animation on the caster (anim/moves.ts) plus an effect
 * that lives in the world, travels, and hits.
 *
 * Every effect object is built once per match (`prepare`) and reused, so nothing allocates geometry,
 * materials or shaders while the fight runs. All visuals are additive sprites / basic materials (cheap on
 * phones) except the hammer, which is lit by the arena like any prop.
 */
export interface PowerSpec {
  id: PowerId;
  clip: string; // caster animation
  release: number; // seconds into the clip when the effect leaves the hands
  cooldown: number;
  dmg: number;
  stun: number;
  push: number;
  launch?: boolean; // knocks the target off its feet
  sound: keyof Pick<Fx, "sFire" | "sZap" | "sThunder" | "sTeleport" | "sThrow" | "sQuake" | "sWind">;
}

export const POWERS: Record<PowerId, PowerSpec> = {
  fireball: { id: "fireball", clip: "cast", release: 0.26, cooldown: 2.2, dmg: 10, stun: 0.5, push: 0.5, sound: "sFire" },
  bolt: { id: "bolt", clip: "cast", release: 0.24, cooldown: 1.8, dmg: 8, stun: 0.4, push: 0.4, sound: "sZap" },
  rush: { id: "rush", clip: "rush", release: 0.1, cooldown: 4, dmg: 11, stun: 0.6, push: 1.1, sound: "sWind" },
  phase: { id: "phase", clip: "vanish", release: 0.3, cooldown: 4.5, dmg: 0, stun: 0, push: 0, sound: "sTeleport" },
  hammer: { id: "hammer", clip: "hurl", release: 0.36, cooldown: 3, dmg: 13, stun: 0.65, push: 0.8, sound: "sThrow" },
  quake: { id: "quake", clip: "stomp", release: 0.38, cooldown: 3.5, dmg: 10, stun: 0.7, push: 0.4, launch: true, sound: "sQuake" },
  lightning: { id: "lightning", clip: "summon", release: 0.52, cooldown: 3.2, dmg: 12, stun: 0.7, push: 0.3, sound: "sThunder" },
  tornado: { id: "tornado", clip: "cast", release: 0.26, cooldown: 3.5, dmg: 9, stun: 0.9, push: 0.6, launch: true, sound: "sWind" },
};

export interface PowerHit {
  owner: Fighter;
  target: Fighter;
  spec: PowerSpec;
  pos: THREE.Vector3;
}

const ARENA_EDGE = 7;
const GLOW = () => (glowTex ??= radial(128, [[0, "rgba(255,255,255,1)"], [0.25, "rgba(255,255,255,0.85)"], [0.6, "rgba(255,255,255,0.18)"], [1, "rgba(255,255,255,0)"]]));
const RING = () => (ringTex ??= radial(256, [[0, "rgba(255,255,255,0)"], [0.62, "rgba(255,255,255,0)"], [0.78, "rgba(255,255,255,1)"], [0.86, "rgba(255,255,255,0.35)"], [1, "rgba(255,255,255,0)"]]));
let glowTex: THREE.Texture | undefined;
let ringTex: THREE.Texture | undefined;
let streakTex: THREE.Texture | undefined;

/** diagonal wind streaks for the dust devil (tiles around a cylinder) */
function streaks() {
  if (streakTex) return streakTex;
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 128;
  const g = c.getContext("2d")!;
  g.fillStyle = "#000";
  g.fillRect(0, 0, 256, 128);
  for (let i = 0; i < 70; i++) {
    const x = Math.random() * 256,
      y = Math.random() * 128,
      len = 30 + Math.random() * 90,
      a = 0.15 + Math.random() * 0.6;
    const grd = g.createLinearGradient(x, y, x + len, y - len * 0.25);
    grd.addColorStop(0, "rgba(255,255,255,0)");
    grd.addColorStop(0.5, `rgba(255,255,255,${a})`);
    grd.addColorStop(1, "rgba(255,255,255,0)");
    g.strokeStyle = grd;
    g.lineWidth = 1 + Math.random() * 3;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + len, y - len * 0.25);
    g.stroke();
  }
  streakTex = new THREE.CanvasTexture(c);
  streakTex.wrapS = streakTex.wrapT = THREE.RepeatWrapping;
  return streakTex;
}

const sprite = (color: THREE.ColorRepresentation, size: number, map = GLOW()) => {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map, color, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
  s.scale.setScalar(size);
  return s;
};

const floorDecal = (color: THREE.ColorRepresentation, size: number, map = RING()) => {
  const m = new THREE.Mesh(
    new THREE.PlaneGeometry(size, size),
    new THREE.MeshBasicMaterial({ map, color, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }),
  );
  m.rotation.x = -Math.PI / 2;
  m.renderOrder = 3;
  return m;
};

/** one live effect */
interface Live {
  spec: PowerSpec;
  owner: Fighter;
  target: Fighter;
  obj: THREE.Object3D;
  t: number;
  x: number;
  y: number;
  dir: number;
  hit: boolean;
  done: boolean;
  /** visual only (PvP: the remote caster's own client decides its hits) */
  ghost: boolean;
  data: any;
}

export class Powers {
  private root = new THREE.Group();
  private pools = new Map<string, THREE.Object3D[]>();
  private live: Live[] = [];
  private v = new THREE.Vector3();
  /** Secret Commit: a turning seal on the floor + a light column around the attacker */
  private sealFx?: THREE.Group;
  private sealT = -1;
  /** a fighter that has vanished (phase step) — the match hides its hit box */
  onHit?: (h: PowerHit) => void;

  constructor(private scene: THREE.Scene, private fx: Fx, private shake: (a: number) => void, private flash: (s: number, f: number, c: string) => void) {
    this.root.name = "powers";
    scene.add(this.root);
  }

  /** Build the effect objects these fighters can use (2 of each per side), visible for shader prewarm. */
  prepare(fighters: Fighter[]) {
    for (const f of fighters)
      for (const p of f.def.powers) {
        const key = p.id;
        if (this.pools.has(key)) continue;
        const list = [this.build(key), this.build(key)];
        list.forEach((o) => {
          o.position.set(0, -50, 0);
          this.root.add(o);
        });
        this.pools.set(key, list);
      }
    if (!this.sealFx) this.buildSeal();
    this.sealFx!.visible = true; // compile now (parked under the floor)
  }

  /** after Stage.prewarm(): park every pooled object */
  park() {
    for (const list of this.pools.values()) for (const o of list) o.visible = false;
    if (this.sealFx) this.sealFx.visible = false;
  }

  private buildSeal() {
    const g = new THREE.Group();
    const mat = (c: string, o: number) =>
      new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: o, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
    const outer = new THREE.Mesh(new THREE.RingGeometry(1.05, 1.13, 64), mat("#ffffff", 0.9));
    const inner = new THREE.Mesh(new THREE.RingGeometry(0.72, 0.76, 6), mat("#ffffff", 0.8)); // hexagon
    const ticks = new THREE.Mesh(new THREE.RingGeometry(0.82, 0.98, 24, 1, 0, Math.PI * 2), mat("#ffffff", 0.35));
    for (const m of [outer, inner, ticks]) {
      m.rotation.x = -Math.PI / 2;
      m.position.y = 0.03;
    }
    const column = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 1.1, 4, 32, 1, true), mat("#ffffff", 0.12));
    column.position.y = 2;
    g.add(outer, inner, ticks, column);
    g.userData = { outer, inner, ticks, column };
    g.position.set(0, -50, 0);
    this.root.add(g);
    this.sealFx = g;
  }

  /** the Secret Commit seal under the attacker */
  seal(x: number, color: string) {
    if (!this.sealFx) this.buildSeal();
    const g = this.sealFx!;
    g.position.set(x, 0, 0);
    g.traverse((o: any) => o.material?.color?.set(color));
    g.visible = true;
    g.scale.setScalar(0.01);
    this.sealT = 0;
  }

  unseal() {
    if (this.sealFx) this.sealFx.visible = false;
    this.sealT = -1;
  }

  private updateSeal(dt: number, time: number) {
    const g = this.sealFx;
    if (!g || this.sealT < 0) return;
    this.sealT += dt;
    const k = Math.min(1, this.sealT / 0.35);
    g.scale.setScalar(1 - Math.pow(1 - k, 3) * 1 + 0.0001);
    const { outer, inner, ticks, column } = g.userData;
    outer.rotation.z = time * 0.6;
    inner.rotation.z = -time * 1.1;
    ticks.rotation.z = time * 0.25;
    const pulse = 0.75 + 0.25 * Math.sin(time * 7);
    outer.material.opacity = 0.9 * pulse;
    column.material.opacity = 0.1 + 0.06 * Math.sin(time * 3.5);
  }

  private take(id: string): THREE.Object3D {
    const list = this.pools.get(id)!;
    const free = list.find((o) => !o.visible) ?? list[0];
    const prev = this.live.find((l) => l.obj === free);
    if (prev) prev.done = true;
    free.visible = true;
    return free;
  }

  // ------------------------------------------------------------------ builders
  private build(id: PowerId): THREE.Object3D {
    const g = new THREE.Group();
    switch (id) {
      case "fireball": {
        g.add(sprite("#ff6a10", 1.1), sprite("#ffd890", 0.55), sprite("#ffffff", 0.22));
        for (let i = 0; i < 4; i++) g.add(sprite("#ff4a08", 0.6 - i * 0.11)); // tail
        break;
      }
      case "bolt": {
        g.add(sprite("#7a4bff", 0.9), sprite("#d8c8ff", 0.36), sprite("#ffffff", 0.14));
        const ring = new THREE.Mesh(
          new THREE.TorusGeometry(0.24, 0.018, 6, 32),
          new THREE.MeshBasicMaterial({ color: new THREE.Color(1.2, 0.8, 3), blending: THREE.AdditiveBlending, transparent: true, depthWrite: false }),
        );
        ring.name = "ring";
        g.add(ring);
        break;
      }
      case "hammer": {
        const iron = new THREE.MeshStandardMaterial({ color: "#2a2220", metalness: 0.85, roughness: 0.35 });
        const magma = new THREE.MeshStandardMaterial({ color: "#1d0b05", emissive: new THREE.Color("#ff5410"), emissiveIntensity: 2.4, roughness: 0.7 });
        const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.04, 0.8, 8), iron);
        handle.position.y = -0.2;
        const head = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.22, 0.22), magma);
        head.position.y = 0.22;
        const cap = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.06, 0.25), iron);
        cap.position.y = 0.22;
        g.add(handle, head, cap, sprite("#ff5a12", 1.0));
        g.userData.spin = true;
        break;
      }
      case "lightning": {
        // telegraph ring + two ribbons (hot core, wide glow) rebuilt per strike
        const ring = floorDecal("#ff2a40", 1.6);
        ring.name = "ring";
        g.add(ring);
        const mk = (w: number, color: THREE.Color, opacity: number) => {
          const n = 22;
          const geo = new THREE.BufferGeometry();
          geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(n * 2 * 3), 3));
          const idx: number[] = [];
          for (let i = 0; i < n - 1; i++) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
          geo.setIndex(idx);
          const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
          m.userData.w = w;
          m.frustumCulled = false;
          return m;
        };
        const core = mk(0.07, new THREE.Color(3, 2.4, 2.6), 1);
        core.name = "core";
        const glow = mk(0.55, new THREE.Color(2.2, 0.25, 0.45), 0.55);
        glow.name = "glow";
        const flash = sprite("#ff3a5a", 3.2);
        flash.name = "flash";
        g.add(core, glow, flash);
        break;
      }
      case "tornado": {
        const tex = streaks();
        for (let i = 0; i < 3; i++) {
          const r0 = 0.28 + i * 0.16,
            r1 = 0.6 + i * 0.22;
          const m = new THREE.Mesh(
            new THREE.CylinderGeometry(r1, r0, 2.4 - i * 0.2, 28, 1, true),
            new THREE.MeshBasicMaterial({
              map: tex.clone(),
              color: i === 1 ? new THREE.Color(1.6, 0.5, 0.45) : new THREE.Color(1.5, 1.05, 0.6),
              transparent: true,
              opacity: 0.75 - i * 0.15,
              blending: THREE.AdditiveBlending,
              depthWrite: false,
              side: THREE.DoubleSide,
            }),
          );
          (m.material as THREE.MeshBasicMaterial).map!.repeat.set(2, 1);
          m.position.y = 1.2;
          m.name = "layer" + i;
          g.add(m);
        }
        g.add(floorDecal("#e5a060", 1.8, GLOW()));
        break;
      }
      case "quake": {
        for (let i = 0; i < 6; i++) {
          const d = floorDecal("#ff7a30", 1);
          d.name = "ring" + i;
          g.add(d);
        }
        break;
      }
      case "rush":
      case "phase": {
        g.add(sprite(id === "rush" ? "#ffc24a" : "#9a6bff", 1.6));
        break;
      }
    }
    return g;
  }

  // ------------------------------------------------------------------ spawn
  /** Launch `owner`'s power now (called at the release frame of its cast animation). */
  cast(owner: Fighter, target: Fighter, spec: PowerSpec, ghost = false) {
    (this.fx[spec.sound] as () => void).call(this.fx);
    const obj = this.take(spec.id);
    const dir = owner.facing;
    const l: Live = { spec, owner, target, obj, t: 0, x: owner.x + dir * 0.7, y: 1.25, dir, hit: false, done: false, ghost, data: {} };
    switch (spec.id) {
      case "fireball":
      case "bolt":
        l.y = 1.3;
        break;
      case "hammer":
        l.x = owner.x + dir * 0.4;
        l.y = 1.9;
        break;
      case "lightning":
        // locks onto where the target stands now: step away during the telegraph to dodge it
        l.x = target.x;
        l.data.struck = false;
        break;
      case "tornado":
        l.x = owner.x + dir * 0.9;
        l.y = 0;
        break;
      case "quake":
        l.x = owner.x + dir * 0.5;
        l.y = 0.02;
        l.data.next = 0;
        break;
      case "rush":
        l.x = owner.x;
        break;
      case "phase":
        l.x = owner.x;
        owner.model.visible = false;
        owner.vanished = true;
        this.fx.spark(this.v.set(owner.x, 1.1, 0.1), "#9a6bff", 40);
        break;
    }
    obj.position.set(l.x, l.y, 0.1);
    this.live.push(l);
  }

  /** remove everything (round over / Secret Commit) */
  clear() {
    for (const l of this.live) this.finish(l);
    this.live.length = 0;
  }

  private finish(l: Live) {
    l.done = true;
    l.obj.visible = false;
    if (l.spec.id === "phase" && l.owner.vanished) {
      l.owner.vanished = false;
      l.owner.model.visible = true;
    }
  }

  private burst(x: number, y: number, color: string, n = 40) {
    this.fx.spark(this.v.set(x, y, 0.1), color, n, 1.2);
  }

  /** shape: proj passes under a high jump, ground (quake) misses anyone off the floor, column (lightning, tornado) hits at any height */
  private tryHit(l: Live, x: number, y: number, radius: number, shape: "proj" | "ground" | "column" = "proj") {
    const t = l.target;
    if (l.hit || t.state === "ko" || t.vanished) return false;
    if (Math.abs(t.x - x) > radius) return false;
    // jump it: ground waves miss anyone off the floor, a projectile passes under a fighter high enough
    if (shape === "ground" ? t.y > 0.25 : shape === "proj" && t.y > 0.6 && y < t.y + 0.55) return false;
    l.hit = true;
    if (!l.ghost) this.onHit?.({ owner: l.owner, target: t, spec: l.spec, pos: this.v.set(x, y, 0.1).clone() });
    return true;
  }

  // ------------------------------------------------------------------ per frame
  update(dt: number, time: number) {
    this.updateSeal(dt, time);
    // projectiles cancel each other out
    for (const a of this.live)
      for (const b of this.live) {
        if (a === b || a.done || b.done || a.owner === b.owner) continue;
        const proj = (l: Live) => l.spec.id === "fireball" || l.spec.id === "bolt" || l.spec.id === "hammer";
        if (proj(a) && proj(b) && Math.abs(a.x - b.x) < 0.5) {
          this.burst((a.x + b.x) / 2, 1.3, "#ffffff", 60);
          this.flash(0.4, 0.15, "#ffffff");
          this.fx.sHit(true);
          this.finish(a);
          this.finish(b);
        }
      }

    for (const l of this.live) {
      if (l.done) continue;
      l.t += dt;
      const o = l.obj;
      switch (l.spec.id) {
        case "fireball":
        case "bolt": {
          const speed = l.spec.id === "bolt" ? 10 : 7.5;
          l.x += l.dir * speed * dt;
          o.position.set(l.x, l.y + Math.sin(l.t * 30) * 0.015, 0.1);
          const flick = 1 + Math.sin(time * 40 + l.t * 13) * 0.08;
          o.children[0].scale.setScalar((l.spec.id === "bolt" ? 0.9 : 1.1) * flick);
          if (l.spec.id === "fireball")
            for (let i = 0; i < 4; i++) o.children[3 + i].position.set(-l.dir * (0.18 + i * 0.16), Math.sin(l.t * 25 + i) * 0.03, 0);
          else {
            const ring = o.getObjectByName("ring")!;
            ring.rotation.set(l.t * 9, l.t * 5, 0);
          }
          if (Math.random() < 0.7) this.fx.spark(this.v.set(l.x - l.dir * 0.2, l.y, 0.1), l.spec.id === "bolt" ? "#9a6bff" : "#ff7a20", 2, 0.25);
          if (this.tryHit(l, l.x, l.y, 0.45)) {
            this.burst(l.x, l.y, l.spec.id === "bolt" ? "#a07bff" : "#ff8a30", 50);
            this.finish(l);
          } else if (Math.abs(l.x) > ARENA_EDGE) this.finish(l);
          break;
        }
        case "hammer": {
          const T = 0.85; // flight time
          const k = Math.min(1, l.t / T);
          l.x += l.dir * 7 * dt;
          l.y = 1.9 + Math.sin(k * Math.PI) * 0.7 - k * 1.3;
          o.position.set(l.x, l.y, 0.1);
          o.rotation.z = -l.dir * l.t * 16;
          if (Math.random() < 0.6) this.fx.spark(this.v.set(l.x, l.y, 0.1), "#ff6a20", 2, 0.3);
          if (this.tryHit(l, l.x, l.y, 0.5)) {
            this.burst(l.x, l.y, "#ff6a20", 70);
            this.shake(0.3);
            this.finish(l);
          } else if (k >= 1) {
            this.burst(l.x, 0.2, "#ff6a20", 50);
            this.shake(0.15);
            this.finish(l);
          }
          break;
        }
        case "lightning": {
          const ring = o.getObjectByName("ring") as THREE.Mesh;
          const core = o.getObjectByName("core") as THREE.Mesh;
          const glow = o.getObjectByName("glow") as THREE.Mesh;
          const flash = o.getObjectByName("flash") as THREE.Sprite;
          const TELE = 0.5;
          o.position.set(l.x, 0, 0.1);
          if (l.t < TELE) {
            ring.visible = true;
            core.visible = glow.visible = flash.visible = false;
            const p = l.t / TELE;
            ring.position.y = 0.03;
            ring.scale.setScalar(1.4 - p * 0.6);
            (ring.material as THREE.MeshBasicMaterial).opacity = 0.4 + Math.abs(Math.sin(l.t * 30)) * 0.6;
          } else {
            if (!l.data.struck) {
              l.data.struck = true;
              this.bolt(core, glow);
              core.visible = glow.visible = flash.visible = true;
              flash.position.set(0, 1.2, 0);
              this.flash(0.7, 0.28, "#ff3a5a");
              this.shake(0.35);
              this.burst(l.x, 0.3, "#ff5a70", 60);
              this.tryHit(l, l.x, 1.0, 0.7, "column");
            }
            const fade = 1 - (l.t - TELE) / 0.35;
            ring.visible = false;
            (core.material as THREE.MeshBasicMaterial).opacity = Math.max(0, fade) * (Math.random() < 0.25 ? 0.3 : 1);
            (glow.material as THREE.MeshBasicMaterial).opacity = Math.max(0, fade) * 0.55;
            (flash.material as THREE.SpriteMaterial).opacity = Math.max(0, fade);
            if (fade <= 0) this.finish(l);
          }
          break;
        }
        case "tornado": {
          l.x += l.dir * 4.2 * dt;
          o.position.set(l.x, 0, 0.1);
          for (let i = 0; i < 3; i++) {
            const m = o.getObjectByName("layer" + i) as THREE.Mesh;
            m.rotation.y = time * (6 + i * 3) * -l.dir;
            (m.material as THREE.MeshBasicMaterial).map!.offset.y = time * (0.6 + i * 0.3);
          }
          const life = 1.7;
          const fade = Math.min(1, l.t / 0.15, (life - l.t) / 0.3);
          o.scale.set(fade, Math.max(0.2, fade), fade);
          if (Math.random() < 0.8) this.fx.spark(this.v.set(l.x + (Math.random() - 0.5) * 0.6, Math.random() * 1.6, 0.1), "#e8b070", 2, 0.4);
          this.tryHit(l, l.x, 1.0, 0.55, "column");
          if (l.t >= life || Math.abs(l.x) > ARENA_EDGE) this.finish(l);
          break;
        }
        case "quake": {
          l.x += l.dir * 6 * dt;
          l.data.next -= dt;
          o.position.set(0, 0.025, 0.1);
          if (l.data.next <= 0 && l.t < 0.9) {
            l.data.next = 0.1;
            const i = (l.data.i = ((l.data.i ?? -1) + 1) % 6);
            const r = o.getObjectByName("ring" + i)!;
            r.position.set(l.x, 0, 0);
            r.userData.born = l.t;
            r.visible = true;
            this.fx.spark(this.v.set(l.x, 0.15, 0.1), Math.random() < 0.5 ? "#ff7a30" : "#8a6a50", 8, 0.8);
          }
          for (let i = 0; i < 6; i++) {
            const r = o.getObjectByName("ring" + i) as THREE.Mesh;
            const age = l.t - (r.userData.born ?? -9);
            r.scale.setScalar(0.4 + age * 3);
            (r.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 1 - age / 0.45);
          }
          if (l.t < 0.9) this.tryHit(l, l.x, 0.5, 0.5, "ground");
          if (l.t >= 1.35) this.finish(l);
          break;
        }
        case "rush": {
          const f = l.owner;
          if (l.t < 0.45 && !l.hit && f.state === "attack") {
            f.x += l.dir * 7.5 * dt;
            o.position.set(f.x - l.dir * 0.4, 1.1, 0.1);
            if (Math.random() < 0.9) this.fx.spark(this.v.set(f.x - l.dir * 0.3, 0.6 + Math.random() * 1, 0.1), "#ffc24a", 3, 0.3);
            if (this.tryHit(l, f.x + l.dir * 0.5, 1.2, 0.55)) {
              this.burst(f.x + l.dir * 0.6, 1.2, "#ffc24a", 60);
              this.shake(0.3);
            }
          } else this.finish(l);
          break;
        }
        case "phase": {
          // reappear behind the target after a beat; the match then plays the follow-up strike
          if (l.t >= 0.24 && l.owner.vanished) {
            const f = l.owner,
              t = l.target;
            const side = f.x < t.x ? 1 : -1;
            f.x = THREE.MathUtils.clamp(t.x + side * 0.95, -4.2, 4.2);
            if (Math.abs(f.x - t.x) < 0.6) f.x = t.x - side * 0.95; // pinned to the wall: appear in front
            f.facing = Math.sign(t.x - f.x) || 1;
            f.vanished = false;
            f.model.visible = true;
            this.fx.spark(this.v.set(f.x, 1.1, 0.1), "#9a6bff", 50);
            this.flash(0.35, 0.12, "#8c6bff");
            f.startAttack("heavy");
            f.phaseBonus = true;
            o.position.set(f.x, 1.1, 0.1);
          }
          if (l.t >= 0.45) this.finish(l);
          break;
        }
      }
    }
    if (this.live.length > 16) this.live = this.live.filter((l) => !l.done);
  }

  /** one jagged path from the sky to the floor, written into both ribbons (camera looks down -Z → XY plane) */
  private bolt(...ms: THREE.Mesh[]) {
    const n = (ms[0].geometry.attributes.position as THREE.BufferAttribute).count / 2;
    const xs: number[] = [];
    let x = (Math.random() - 0.5) * 0.6;
    for (let i = 0; i < n; i++) {
      x += (Math.random() - 0.5) * 0.5;
      xs.push(i === n - 1 ? x * 0.2 : x);
    }
    for (const m of ms) {
      const pos = m.geometry.attributes.position as THREE.BufferAttribute;
      const w = m.userData.w as number;
      for (let i = 0; i < n; i++) {
        const y = 9 - (i / (n - 1)) * 9;
        pos.setXYZ(i * 2, xs[i] - w / 2, y, 0);
        pos.setXYZ(i * 2 + 1, xs[i] + w / 2, y, 0);
      }
      pos.needsUpdate = true;
      m.geometry.computeBoundingSphere();
    }
  }

  dispose() {
    this.clear();
    this.scene.remove(this.root);
    this.root.traverse((o: any) => {
      o.geometry?.dispose?.();
      if (o.material) for (const m of [].concat(o.material)) (m as THREE.Material).dispose();
    });
  }
}
