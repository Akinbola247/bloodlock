import type * as THREE from "three";
import type { Grade } from "../render/post";
import type { EnvSpec } from "../render/env";

export interface ArenaLighting {
  /** main shadow-casting light, in front of the fighters */
  key: { color: string; intensity: number; pos: [number, number, number] };
  /** back light that separates the silhouettes from the set */
  back: { color: string; intensity: number; pos: [number, number, number] };
  hemi: { sky: string; ground: string; intensity: number };
  envIntensity: number;
}

/** A self-contained set: geometry, practical lights, sky, fog, environment and colour grade. */
export interface Arena {
  id: string;
  name: string;
  group: THREE.Group;
  env: EnvSpec;
  grade: Grade;
  fog: { color: string; density: number };
  lighting: ArenaLighting;
  update(t: number, dt: number, camera: THREE.Camera): void;
  /** 0 (weakest device) … 5 (best): hide expensive layers on low tiers */
  setQuality?(tier: number): void;
  dispose(): void;
}
