import * as THREE from "three";
import { Fighter } from "../fighter";
import type { Stage } from "../stage";
import type { FighterDef } from "../../data/fighters";

/**
 * The fighters standing in the arena behind the menus, and the camera that frames them per screen.
 * Each fighter is loaded once and kept (models + baked clips are reused), so moving the cursor on the
 * select screen swaps fighters instantly instead of rebuilding them.
 */
export type View = "title" | "main" | "select" | "result" | "off";

interface Slot {
  f: Fighter;
  x: number;
  rot: number;
  anim: string;
}

export class Showcase {
  view: View = "off";
  private cache = new Map<number, Promise<Fighter>>();
  private slots: Slot[] = [];
  private t = 0;
  private want = new THREE.Vector3();
  private look = new THREE.Vector3();
  /** the title logo, parented to the camera while the title is up */
  logo?: THREE.Object3D;
  logoBounds = { width: 10, top: 2, bottom: -1 };
  private token = 0;

  constructor(
    private stage: Stage,
    private defs: FighterDef[],
  ) {}

  get(id: number) {
    let p = this.cache.get(id);
    if (!p) {
      p = (async () => {
        const f = new Fighter(this.defs[id]);
        await f.load(this.stage.scene);
        f.autoFace = false;
        f.root.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(f.model);
        f.root.userData.h = THREE.MathUtils.clamp(box.max.y - box.min.y, 1.5, 2.6);
        f.root.visible = false;
        return f;
      })();
      this.cache.set(id, p);
    }
    return p;
  }

  /** warm every fighter (model, clips, shaders) while nobody is waiting on it */
  async preload() {
    for (const d of this.defs) await this.get(d.id);
  }

  /** the fighter on screen in slot 0 (select screen) */
  get lead() {
    return this.slots[0]?.f;
  }

  async show(view: View, ids: number[] = [], opts: { anim?: string[] } = {}) {
    const tk = ++this.token;
    this.view = view;
    const fs = await Promise.all(ids.map((id) => this.get(id)));
    if (tk !== this.token) return;
    for (const s of this.slots) if (!fs.includes(s.f)) s.f.root.visible = false;
    const layout: Record<View, { x: number; rot: number; anim: string }[]> = {
      title: [
        { x: -1.25, rot: 0.95, anim: "stance" },
        { x: 1.25, rot: -0.95, anim: "stance" },
      ],
      main: [{ x: 1.05, rot: -0.38, anim: "idle" }],
      select: [{ x: 0, rot: 0.28, anim: "stance" }],
      result: [{ x: 1.05, rot: -0.3, anim: "taunt" }],
      off: [],
    };
    const prev = new Set(this.slots.map((s) => s.f));
    this.slots = fs.map((f, i) => {
      const L = layout[view][i] ?? layout[view][0];
      const anim = opts.anim?.[i] ?? L.anim;
      f.root.visible = true;
      f.x = L.x;
      f.root.position.x = L.x;
      f.root.rotation.y = L.rot;
      f.model.scale.setScalar(f.def.scale);
      f.model.visible = true;
      if (!prev.has(f) || f.current?.getClip().name !== anim) f.play(anim, prev.has(f) ? 0.25 : 0);
      return { f, x: L.x, rot: L.rot, anim };
    });
    if (this.logo) this.logo.visible = view === "title";
    this.stage.menuLight(view === "title" ? 0.4 : view === "off" ? 0 : 1);
  }

  /** play a one-off clip on the lead fighter (lock-in pose), then return to its loop */
  pose(anim: string, thenLoop?: string) {
    const s = this.slots[0];
    if (!s) return;
    const dur = s.f.play(anim, 0.08);
    if (thenLoop) {
      const f = s.f;
      setTimeout(() => {
        if (this.slots[0]?.f === f && f.current?.getClip().name === anim) f.play(thenLoop, 0.4);
      }, dur * 1000 + 600);
    }
  }

  hide() {
    this.token++;
    this.view = "off";
    this.stage.menuLight(0);
    for (const s of this.slots) s.f.root.visible = false;
    this.slots = [];
    if (this.logo) this.logo.visible = false;
  }

  update(dt: number) {
    this.t += dt;
    for (const s of this.slots) {
      s.f.mixer.update(dt);
      s.f.root.position.x = s.x;
    }
    const t = this.t;
    const cam = this.stage.camera;
    switch (this.view) {
      case "title": {
        const a = Math.sin(t * 0.09) * 0.42;
        const r = 8.4;
        this.want.set(Math.sin(a) * r, 1.45, Math.cos(a) * r);
        this.look.set(0, 1.95, 0);
        this.stage.cinematic(this.want, this.look, dt, 1.2);
        this.placeLogo(cam);
        break;
      }
      case "main": {
        const ox = 1.05 - 1.15;
        this.want.set(ox + Math.sin(t * 0.13) * 0.18, 1.38 + Math.sin(t * 0.21) * 0.04, 4.7);
        this.look.set(ox, 1.02, 0);
        this.stage.cinematic(this.want, this.look, dt, 1.8);
        break;
      }
      case "select": {
        const narrow = cam.aspect < 1.2;
        const h = (this.slots[0]?.f.root.userData.h as number) ?? 1.8;
        const k = h / 1.8;
        this.want.set(narrow ? 0 : 0.78 * k, 1.22 * k, (narrow ? 5.2 : 3.95) * k);
        this.look.set(narrow ? 0 : 0.78 * k, 1.0 * k, 0);
        this.stage.cinematic(this.want, this.look, dt, 3);
        break;
      }
      case "result": {
        const ox = 1.05 - 1.2;
        this.want.set(ox + Math.sin(t * 0.15) * 0.12, 1.3, 4.5);
        this.look.set(ox, 1.05, 0);
        this.stage.cinematic(this.want, this.look, dt, 2);
        break;
      }
      default:
        break;
    }
  }

  /** keep the 3D logo in the top part of the frame at any aspect ratio */
  private placeLogo(cam: THREE.PerspectiveCamera) {
    const logo = this.logo;
    if (!logo) return;
    const d = 12;
    const vh = 2 * d * Math.tan(THREE.MathUtils.degToRad(cam.fov / 2));
    const vw = vh * cam.aspect;
    const b = this.logoBounds;
    const h = b.top - b.bottom;
    const s = Math.min((vw * 0.74) / b.width, (vh * 0.46) / h);
    logo.scale.setScalar(s);
    // centre of the logo at ~27% from the top
    const cy = vh * (0.5 - 0.29);
    logo.position.set(0, cy - ((b.top + b.bottom) / 2) * s, -d);
    logo.rotation.set(-0.02, 0, 0);
  }
}
