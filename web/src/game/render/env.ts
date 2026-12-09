import * as THREE from "three";

export interface EnvSpec {
  /** sky colour straight up, at the horizon, and from below (lava, street) */
  zenith: string;
  horizon: string;
  ground: string;
  /** emissive "softboxes" baked into the reflections: [colour, intensity, position, size] */
  panels: [string, number, [number, number, number], [number, number]][];
}

/**
 * Bake a small dark studio into a PMREM environment map so PBR metal/leather/skin reads properly:
 * a graded sky dome plus a few emissive panels that become the highlights on armour and blades.
 */
export function bakeEnvironment(renderer: THREE.WebGLRenderer, spec: EnvSpec) {
  const scene = new THREE.Scene();
  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(50, 48, 24),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      uniforms: {
        zen: { value: new THREE.Color(spec.zenith) },
        hor: { value: new THREE.Color(spec.horizon) },
        gnd: { value: new THREE.Color(spec.ground) },
      },
      vertexShader: `varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
      fragmentShader: `uniform vec3 zen, hor, gnd; varying vec3 vP;
        void main(){ float y = vP.y;
          vec3 c = y > 0. ? mix(hor, zen, pow(y, .6)) : mix(hor, gnd, pow(-y, .35));
          gl_FragColor = vec4(c, 1.); }`,
    }),
  );
  scene.add(dome);
  for (const [col, intensity, p, s] of spec.panels) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(s[0], s[1]), new THREE.MeshBasicMaterial({ color: new THREE.Color(col).multiplyScalar(intensity), side: THREE.DoubleSide }));
    m.position.set(...p);
    m.lookAt(0, 1, 0);
    scene.add(m);
  }
  const pmrem = new THREE.PMREMGenerator(renderer);
  const rt = pmrem.fromScene(scene, 0.02);
  pmrem.dispose();
  scene.traverse((o) => {
    const m = o as THREE.Mesh;
    m.geometry?.dispose();
    (m.material as THREE.Material | undefined)?.dispose();
  });
  return rt.texture;
}
