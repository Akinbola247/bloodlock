import * as THREE from "three";

/**
 * Strike trail: a tapered, camera-facing ribbon that follows a fist or a foot through the active part of
 * an attack (the smear a fighting game draws on a swing). One mesh per fighter, its buffers rewritten in
 * place each frame; it fades out instead of popping.
 */
const N = 14;

export class Trail {
  private pts: THREE.Vector3[] = Array.from({ length: N }, () => new THREE.Vector3());
  private geo = new THREE.BufferGeometry();
  private pos = new Float32Array(N * 2 * 3);
  private alpha = new Float32Array(N * 2);
  private mesh: THREE.Mesh;
  private on = false;
  private fade = 0;
  private filled = 0;
  private tmp = new THREE.Vector3();
  private side = new THREE.Vector3();
  private view = new THREE.Vector3();

  constructor(scene: THREE.Scene, color: string, private width = 0.22) {
    this.geo.setAttribute("position", new THREE.BufferAttribute(this.pos, 3));
    this.geo.setAttribute("aAlpha", new THREE.BufferAttribute(this.alpha, 1));
    const edge = new Float32Array(N * 2);
    for (let i = 0; i < N; i++) edge.set([1, -1], i * 2);
    this.geo.setAttribute("aEdge", new THREE.BufferAttribute(edge, 1));
    const idx: number[] = [];
    for (let i = 0; i < N - 1; i++) {
      const a = i * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    this.geo.setIndex(idx);
    const c = new THREE.Color(color);
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      toneMapped: false,
      uniforms: { uColor: { value: c } },
      vertexShader: /* glsl */ `attribute float aAlpha, aEdge; varying float vA, vE; void main() { vA = aAlpha; vE = aEdge; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`,
      // a hot core along the path, fading to nothing at both edges and toward the tail
      fragmentShader: /* glsl */ `uniform vec3 uColor; varying float vA, vE; void main() { float e = 1. - abs(vE); e = e * e * (3. - 2. * e); float a = vA * vA * e; gl_FragColor = vec4(mix(uColor, vec3(1.), e * e * .35) * a * .9, 1.); }`,
    });
    this.mesh = new THREE.Mesh(this.geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
    this.mesh.visible = false;
    scene.add(this.mesh);
  }

  /** limb: the bone to follow this frame, or null when no strike is live */
  update(dt: number, limb: THREE.Object3D | null, camera: THREE.Camera) {
    if (limb) {
      limb.getWorldPosition(this.tmp);
      if (!this.on) {
        // start fresh at the limb, never streak from where the last strike ended
        for (const p of this.pts) p.copy(this.tmp);
        this.filled = 1;
      }
      this.on = true;
      this.fade = Math.min(1, this.fade + dt * 14);
      const last = this.pts.pop()!;
      this.pts.unshift(last.copy(this.tmp));
      this.filled = Math.min(N, this.filled + 1);
    } else {
      this.on = false;
      this.fade = Math.max(0, this.fade - dt * 7);
      // the tail catches up with the head as it fades
      const last = this.pts.pop()!;
      this.pts.unshift(last.copy(this.pts[0]));
    }
    this.mesh.visible = this.fade > 0.01 && this.filled > 2;
    if (!this.mesh.visible) return;
    camera.getWorldDirection(this.view);
    for (let i = 0; i < N; i++) {
      const p = this.pts[i];
      const q = this.pts[Math.min(N - 1, i + 1)];
      const r = this.pts[Math.max(0, i - 1)];
      this.side.subVectors(r, q).cross(this.view);
      if (this.side.lengthSq() < 1e-8) this.side.set(0, 1, 0);
      const k = i / (N - 1);
      this.side.normalize().multiplyScalar(this.width * (1 - k) * 0.5);
      this.pos.set([p.x + this.side.x, p.y + this.side.y, p.z + this.side.z, p.x - this.side.x, p.y - this.side.y, p.z - this.side.z], i * 6);
      const a = i < this.filled ? Math.pow(1 - k, 1.6) * this.fade : 0;
      this.alpha[i * 2] = this.alpha[i * 2 + 1] = a;
    }
    (this.geo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (this.geo.attributes.aAlpha as THREE.BufferAttribute).needsUpdate = true;
  }

  dispose(scene: THREE.Scene) {
    scene.remove(this.mesh);
    this.geo.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}
