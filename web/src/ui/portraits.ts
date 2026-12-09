import * as THREE from "three";
import { Fighter } from "../game/fighter";
import { bakeEnvironment, type EnvSpec } from "../game/render/env";
import type { FighterDef } from "../data/fighters";

/**
 * Character-select portraits: each fighter rendered once, in their guard, from a 3/4 angle with a warm key,
 * an accent-coloured rim and the arena's environment reflections. A small offscreen renderer is used so the
 * main canvas (and its post stack) is never disturbed; it is released when all portraits are done.
 * Loading the models here also warms the GLB cache, so starting a match later is instant.
 */
const W = 360,
  H = 300;

const VW = 400,
  VH = 600;

/** tile: head-to-belt 3/4 shot · vs: a taller, low-angle head-to-knee hero shot for the VS screen */
export async function renderPortraits(defs: FighterDef[], env: EnvSpec, onReady: (id: number, url: string, vs: string) => void) {
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const r = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
  r.setPixelRatio(1);
  r.setSize(W, H, false);
  r.outputColorSpace = THREE.SRGBColorSpace;
  r.toneMapping = THREE.ACESFilmicToneMapping;
  r.toneMappingExposure = 1.05;
  r.setClearColor(0x000000, 0);
  const envTex = bakeEnvironment(r, env);
  const camera = new THREE.PerspectiveCamera(26, W / H, 0.05, 20);

  for (const def of defs) {
    const scene = new THREE.Scene();
    scene.environment = envTex;
    scene.environmentIntensity = 0.6;
    scene.add(new THREE.HemisphereLight("#4a4560", "#2a120a", 0.6));
    const key = new THREE.DirectionalLight("#ffe2cc", 2.6);
    key.position.set(-2, 3, 3);
    const rim = new THREE.DirectionalLight(def.color, 5);
    rim.position.set(2.5, 2, -2.5);
    const rim2 = new THREE.DirectionalLight(def.color, 2.5);
    rim2.position.set(-2.5, 1, -2);
    scene.add(key, rim, rim2);

    const f = new Fighter(def);
    await f.load(scene);
    f.autoFace = false;
    f.root.rotation.y = -0.5; // 3/4 toward the camera, lead shoulder forward
    f.play("stance", 0);
    f.mixer.update(0.35);
    f.root.updateMatrixWorld(true);

    // frame head-to-belt using the actual bones (every body is a different size)
    let headY = 1.6,
      hipsY = 1;
    const hp = new THREE.Vector3();
    f.model.traverse((o) => {
      if (!(o as THREE.Bone).isBone) return;
      if (/Head$/.test(o.name)) headY = o.getWorldPosition(hp).y;
      if (/Hips$/.test(o.name)) hipsY = o.getWorldPosition(hp).y;
    });
    const span = headY - hipsY;
    const target = new THREE.Vector3(0, hipsY + span * 0.78, 0);
    const dist = (span * 1.25) / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) / 1.6;
    camera.position.set(target.x + 0.15 * span, target.y + 0.12 * span, target.z + dist);
    camera.lookAt(target);

    r.setSize(W, H, false);
    camera.aspect = W / H;
    camera.updateProjectionMatrix();
    r.render(scene, camera);
    const tile = canvas.toDataURL("image/webp", 0.9);

    // the VS hero shot: lower and a little further, looking up
    f.play("stance", 0);
    f.root.rotation.y = -0.32;
    f.mixer.update(0.6);
    f.root.updateMatrixWorld(true);
    r.setSize(VW, VH, false);
    camera.aspect = VW / VH;
    camera.updateProjectionMatrix();
    const vt = new THREE.Vector3(0, hipsY + span * 0.15, 0);
    const vd = (span * 3.05) / 2 / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    camera.position.set(0.12 * span, hipsY - span * 0.35, vd);
    camera.lookAt(vt);
    r.render(scene, camera);
    onReady(def.id, tile, canvas.toDataURL("image/webp", 0.88));
    f.dispose(scene);
    await new Promise((res) => setTimeout(res, 30)); // let the page breathe between fighters
  }
  envTex.dispose();
  r.dispose();
  r.forceContextLoss();
}
