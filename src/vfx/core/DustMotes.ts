import * as THREE from 'three';
import { noiseGLSL } from '../shaders/glslLib';

const DEFAULT_COUNT = 1600;
const VOLUME_X = 56;
const VOLUME_Y = 14;
const VOLUME_Z = 56;

const DUST_VERTEX = /* glsl */ `
  uniform float uTime;
  uniform float uSize;
  uniform float uPixelRatio;
  uniform float uDaylight;
  uniform vec3  uVolume;
  uniform vec3  uAnchor;
  uniform vec3  uSunDir;

  attribute float aSeed;

  varying float vAlpha;
  varying float vSeed;
  varying float vPulse;
  varying float vSunScatter;

  ${noiseGLSL}

  void main() {
    vSeed = aSeed;

    // Wrap particles inside the volume centered on uAnchor so motes stay
    // world-anchored and stream organically past the moving rider.
    float riseSpeed = mix(0.28, 0.14, uDaylight) * (0.45 + aSeed * 0.9);
    vec3 worldBase = position;
    worldBase.y += uTime * riseSpeed;

    vec3 rel = mod(worldBase - uAnchor + uVolume * 0.5, uVolume) - uVolume * 0.5;
    vec3 p = uAnchor + rel;

    // Buoyant curl-noise drift
    float t = uTime * (0.06 + aSeed * 0.07);
    float curlAmp = mix(1.55, 1.05, uDaylight);
    p += curlNoise(p * 0.055 + vec3(0.0, t, 0.0)) * curlAmp;

    // Soft vertical fade near bottom and top of the volume
    float heightFrac = clamp((rel.y + uVolume.y * 0.5) / uVolume.y, 0.0, 1.0);
    float vertMask = smoothstep(0.0, 0.14, heightFrac) * smoothstep(1.0, 0.82, heightFrac);

    // Radial volume edge fade so wrapped particles never pop in at the boundary
    vec2 radialNorm = rel.xz / (uVolume.xz * 0.5);
    float edgeMask = 1.0 - smoothstep(0.68, 1.0, length(radialNorm));

    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    float dist = -mv.z;

    // Fireflies pulse slowly & brightly at dusk/night; sunlit pollen twinkles gently by day
    float fireflyPulse = pow(0.5 + 0.5 * sin(uTime * (1.2 + aSeed * 2.2) + aSeed * 43.0), 2.2);
    float dayTwinkle = 0.58 + 0.42 * sin(uTime * (0.9 + aSeed * 1.8) + aSeed * 37.0);
    vPulse = mix(fireflyPulse, dayTwinkle, uDaylight);

    float distFade = smoothstep(48.0, 10.0, dist) * smoothstep(0.6, 3.2, dist);
    vAlpha = vPulse * distFade * vertMask * edgeMask;

    // Mie-like forward scattering: motes light up brightly when seen against the sun (backlit pollen),
    // with a gentle broad lobe so sunlit dust still sparkles from other angles.
    vec3 viewDir = normalize(p - cameraPosition);
    float cosSun = dot(viewDir, normalize(uSunDir));
    float forward = pow(max(0.0, cosSun), 7.0);
    float broad = 0.5 + 0.5 * cosSun;
    vSunScatter = (forward * 1.9 + broad * 0.35) * uDaylight;

    gl_Position = projectionMatrix * mv;
    float sizeScale = mix(1.22, 0.92 + forward * 0.35, uDaylight);
    gl_PointSize = clamp(uSize * sizeScale * uPixelRatio * (0.42 + aSeed * 0.85) / max(dist, 1.0), 1.0, 42.0);
  }
`;

const DUST_FRAGMENT = /* glsl */ `
  uniform float uAmount;
  uniform float uDaylight;

  varying float vAlpha;
  varying float vSeed;
  varying float vPulse;
  varying float vSunScatter;

  void main() {
    vec2 uv = gl_PointCoord - 0.5;
    float d = length(uv);
    if (d > 0.5) discard;

    // Crisp luminous core + soft outer halo
    float halo = smoothstep(0.5, 0.02, d);
    float core = smoothstep(0.24, 0.0, d);

    // Daytime: bright sunlit golden-white pollen / floating dust catching the sun
    vec3 dayColor = mix(vec3(1.0, 0.97, 0.86), vec3(1.0, 0.86, 0.56), vSeed);
    dayColor *= 0.85 + vSunScatter;

    // Dusk/Night: luminous emerald-gold fireflies with HDR intensity for bloom
    vec3 nightBase = mix(vec3(0.45, 1.0, 0.62), vec3(1.0, 0.9, 0.42), vSeed);
    vec3 nightColor = nightBase * (1.25 + core * 1.15) * (0.7 + 0.6 * vPulse);

    vec3 tint = mix(nightColor, dayColor * (0.9 + core * 0.35), uDaylight);
    float baseAlpha = mix(0.62, 0.36 + min(vSunScatter, 1.2) * 0.22, uDaylight);
    float a = (halo * 0.72 + core * 0.45) * vAlpha * uAmount * baseAlpha;
    if (a < 0.003) discard;

    gl_FragColor = vec4(tint, clamp(a, 0.0, 1.0));
  }
`;

/**
 * Single-draw-call GPU curl-noise floating atmospheric motes (1600 points, 56x14x56 volume).
 * Adapts smoothly from warm golden sun-pollen in bright Zelda daytime to
 * luminous emerald-gold fireflies at dusk and night.
 */
export class DustMotes {
  readonly points: THREE.Points;
  private readonly geometry: THREE.BufferGeometry;
  private readonly material: THREE.ShaderMaterial;
  private readonly maxCount: number;
  private sunLight: THREE.DirectionalLight | null = null;
  private sunSearchCooldown = 0;
  private manualSunDir = false;

  constructor(scene?: THREE.Scene, count = DEFAULT_COUNT) {
    this.maxCount = Math.max(100, count);
    const geometry = new THREE.BufferGeometry();
    const positions = new Float32Array(this.maxCount * 3);
    const seeds = new Float32Array(this.maxCount);

    for (let i = 0; i < this.maxCount; i++) {
      positions[i * 3 + 0] = (Math.random() - 0.5) * VOLUME_X;
      positions[i * 3 + 1] = Math.random() * VOLUME_Y;
      positions[i * 3 + 2] = (Math.random() - 0.5) * VOLUME_Z;
      seeds[i] = Math.random();
    }

    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1));
    geometry.setDrawRange(0, this.maxCount);
    this.geometry = geometry;

    this.material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.AdditiveBlending,
      fog: false,
      toneMapped: false,
      uniforms: {
        uTime: { value: 0 },
        uAmount: { value: 1.0 },
        uDaylight: { value: 1.0 },
        uSize: { value: 24.0 },
        uPixelRatio: { value: typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 2) : 1 },
        uVolume: { value: new THREE.Vector3(VOLUME_X, VOLUME_Y, VOLUME_Z) },
        uAnchor: { value: new THREE.Vector3(0, VOLUME_Y * 0.5, 0) },
        uSunDir: { value: new THREE.Vector3(0.35, 0.72, -0.6).normalize() },
      },
      vertexShader: DUST_VERTEX,
      fragmentShader: DUST_FRAGMENT,
    });

    this.points = new THREE.Points(this.geometry, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 4;
    this.points.name = 'VfxDustMotes';

    if (scene) {
      scene.add(this.points);
    }
  }

  get object3D(): THREE.Points {
    return this.points;
  }

  /**
   * Adjusts palette & glow between night fireflies (0) and bright daytime sun-pollen (1).
   */
  setDaylightFactor(day01: number): void {
    this.material.uniforms.uDaylight.value = THREE.MathUtils.clamp(day01, 0, 1);
  }

  setAmount(amount: number): void {
    this.material.uniforms.uAmount.value = Math.max(0, amount);
  }

  setDensityScale(scale: number): void {
    const drawCount = Math.max(0, Math.min(this.maxCount, Math.round(this.maxCount * scale)));
    this.geometry.setDrawRange(0, drawCount);
  }

  setPixelRatio(ratio: number): void {
    this.material.uniforms.uPixelRatio.value = Math.max(0.5, ratio);
  }

  /** Optional explicit world-space direction TOWARD the sun (otherwise auto-tracked from the scene's sun light). */
  setSunDirection(dir: THREE.Vector3): void {
    (this.material.uniforms.uSunDir.value as THREE.Vector3).copy(dir).normalize();
    this.manualSunDir = true;
  }

  private syncSunDirection(): void {
    if (this.manualSunDir) return;
    if (!this.sunLight) {
      if (this.sunSearchCooldown-- > 0) return;
      this.sunSearchCooldown = 120;
      let root: THREE.Object3D = this.points;
      while (root.parent) root = root.parent;
      let best: THREE.DirectionalLight | null = null;
      root.traverse((obj) => {
        const l = obj as THREE.DirectionalLight;
        if (l.isDirectionalLight && (!best || (l.castShadow && !best.castShadow) || l.intensity > best.intensity)) {
          best = l;
        }
      });
      this.sunLight = best;
      if (!this.sunLight) return;
    }
    const sun = this.sunLight;
    const dir = this.material.uniforms.uSunDir.value as THREE.Vector3;
    dir.copy(sun.position).sub(sun.target.position);
    if (dir.lengthSq() < 1e-6) dir.set(0.35, 0.72, -0.6);
    dir.normalize();
  }

  setVisible(visible: boolean): void {
    this.points.visible = visible;
  }

  update(elapsed: number, anchorX: number, anchorY: number, anchorZ: number): void;
  update(elapsed: number, anchor?: THREE.Vector3): void;
  update(elapsed: number, anchorOrX?: THREE.Vector3 | number, anchorY?: number, anchorZ?: number): void {
    this.material.uniforms.uTime.value = elapsed;
    this.syncSunDirection();
    const anchor = this.material.uniforms.uAnchor.value as THREE.Vector3;
    if (typeof anchorOrX === 'number') {
      anchor.set(anchorOrX, (anchorY ?? 0) + VOLUME_Y * 0.42, anchorZ ?? 0);
    } else if (anchorOrX) {
      anchor.set(anchorOrX.x, anchorOrX.y + VOLUME_Y * 0.42, anchorOrX.z);
    }
  }

  dispose(): void {
    this.points.parent?.remove(this.points);
    this.geometry.dispose();
    this.material.dispose();
  }
}
