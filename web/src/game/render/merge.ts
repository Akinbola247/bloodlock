import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

/**
 * Bake every static opaque mesh under `root` into one mesh per material (world transforms applied), so
 * a set made of ~150 small meshes costs a handful of draw calls. `keep` marks meshes that must stay
 * separate (animated, transparent, shader-driven).
 */
export function mergeStatic(root: THREE.Object3D, keep: (m: THREE.Mesh) => boolean) {
  root.updateMatrixWorld(true);
  const inv = root.matrixWorld.clone().invert();
  const byMat = new Map<THREE.Material, THREE.BufferGeometry[]>();
  const victims: THREE.Mesh[] = [];
  const m4 = new THREE.Matrix4();
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || (m as THREE.InstancedMesh).isInstancedMesh || (m as THREE.SkinnedMesh).isSkinnedMesh) return;
    if (Array.isArray(m.material) || m.material.transparent || keep(m) || m.children.length) return;
    const src = m.geometry;
    if (!src.attributes.uv || !src.attributes.normal) return;
    const g = src.index ? src.toNonIndexed() : src.clone();
    for (const k of Object.keys(g.attributes)) if (k !== "position" && k !== "normal" && k !== "uv") g.deleteAttribute(k);
    g.morphAttributes = {};
    g.applyMatrix4(m4.multiplyMatrices(inv, m.matrixWorld));
    const list = byMat.get(m.material) ?? [];
    list.push(g);
    byMat.set(m.material, list);
    victims.push(m);
  });
  victims.forEach((v) => v.removeFromParent());
  const out: THREE.Mesh[] = [];
  for (const [mat, list] of byMat) {
    const merged = mergeGeometries(list, false);
    list.forEach((g) => g.dispose());
    if (!merged) continue;
    const mesh = new THREE.Mesh(merged, mat);
    mesh.receiveShadow = false;
    mesh.matrixAutoUpdate = false;
    root.add(mesh);
    out.push(mesh);
  }
  return { meshes: out, merged: victims.length };
}
