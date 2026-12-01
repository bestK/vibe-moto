import * as THREE from 'three';

const MAX_GUSTS = 8;
const GUST_RANGE_SQ = 48 * 48;
const UP = new THREE.Vector3(0, 1, 0);
const RIDE_LEFT = new THREE.Quaternion().setFromAxisAngle(UP, 1.16);
const RIDE_RIGHT = new THREE.Quaternion().setFromAxisAngle(UP, -1.16);

const VERTEX = /* glsl */ `
  uniform float uAge;
  uniform float uSide;
  varying vec2 vUv;

  void main() {
    vUv = uv;
    float spread = mix(1.24, 2.12, uAge);
    float angle = (uv.x - 0.5) * spread + 0.32 * (1.0 - uAge);
    float expand = 1.0 - pow(1.0 - uAge, 1.5);
    float distance = mix(0.64, 3.2, expand) + (uv.y - 0.70) * mix(0.52, 1.20, uAge);
    float rise = 0.12 + (uv.y - 0.44) * mix(0.54, 0.92, uAge)
      + 0.31 * (uv.x - 0.5) + 0.10 * sin(3.14159 * uv.x);
    vec3 ribbon = vec3(sin(angle) * distance * uSide, rise, -cos(angle) * distance);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(ribbon, 1.0);
  }
`;

const FRAGMENT = /* glsl */ `
  uniform float uAge;
  varying vec2 vUv;

  void main() {
    float u = vUv.x;
    float taper = smoothstep(0.0, 0.20, u) * (1.0 - smoothstep(0.74, 1.0, u));
    float life = smoothstep(0.0, 0.16, uAge) * (1.0 - smoothstep(0.46, 1.0, uAge));
    float bend = 0.10 * sin(3.14159 * u) + 0.055 * u;
    float d = vUv.y - (0.64 + bend);
    float wash = (1.0 - smoothstep(0.02, 0.18, abs(d))) * 0.40;
    float crest = (1.0 - smoothstep(0.015, 0.066, abs(d))) * 0.64;
    float tail = (1.0 - smoothstep(0.020, 0.077, abs(d + 0.22 + u * 0.07)))
      * smoothstep(0.12, 0.37, u) * 0.43;
    float tips = (1.0 - smoothstep(0.012, 0.05, abs(d + 0.39 - u * 0.08)))
      * smoothstep(0.36, 0.64, u) * 0.27;
    float alpha = taper * life * (wash + crest + tail + tips);
    if (alpha < 0.008) discard;
    vec3 color = mix(vec3(0.11, 0.50, 0.57), vec3(0.87, 1.0, 1.0), clamp(crest + tail + 0.25, 0.0, 1.0));
    gl_FragColor = vec4(color, min(alpha, 0.86));
    #include <colorspace_fragment>
  }
`;

/** Near-camera air ribbons driven by the existing melee animation, never by hit detection. */
export class PalmFanGusts {
  readonly group = new THREE.Group();
  private readonly geometry = new THREE.PlaneGeometry(1, 1, 24, 2);
  private readonly meshes: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>[] = [];
  private readonly gripOffset = new THREE.Vector3();
  private used = 0;

  constructor() {
    this.group.name = 'PalmFanGusts';
    // The vertex shader expands the unit plane into a curved world-space gust.
    this.geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, -1.4), 3.7);
  }

  beginFrame(): void {
    this.used = 0;
  }

  show(
    position: THREE.Vector3,
    facing: THREE.Quaternion,
    swingPhase: number,
    ridingSide: 0 | 1 | 2,
    jumpHeight = 0
  ): void {
    const age = (swingPhase - 0.12) / 0.88;
    if (age <= 0 || age >= 1 || this.used >= MAX_GUSTS || position.lengthSq() > GUST_RANGE_SQ) return;

    let mesh = this.meshes[this.used];
    if (!mesh) {
      const material = new THREE.ShaderMaterial({
        name: 'PalmFanAirRibbon',
        transparent: true,
        depthWrite: false,
        toneMapped: false,
        side: THREE.DoubleSide,
        forceSinglePass: true,
        uniforms: { uAge: { value: 0 }, uSide: { value: 1 } },
        vertexShader: VERTEX,
        fragmentShader: FRAGMENT,
      });
      mesh = new THREE.Mesh(this.geometry, material);
      this.meshes.push(mesh);
      this.group.add(mesh);
    }
    this.used++;

    const onFoot = ridingSide === 0;
    const side = ridingSide === 1 ? -1 : 1;
    this.gripOffset.set(side * (onFoot ? 0.23 : 0.35), jumpHeight + (onFoot ? 0.96 : 1.13), -0.21);
    this.gripOffset.applyQuaternion(facing);
    mesh.position.copy(position).add(this.gripOffset);
    mesh.quaternion.copy(facing);
    if (!onFoot) mesh.quaternion.multiply(side === -1 ? RIDE_LEFT : RIDE_RIGHT);
    mesh.material.uniforms.uAge.value = age;
    mesh.material.uniforms.uSide.value = side;
    mesh.visible = true;
  }

  endFrame(): void {
    for (let i = this.used; i < this.meshes.length; i++) this.meshes[i].visible = false;
  }
}
