import * as THREE from 'three';
import { commonGLSL, noiseGLSL } from '../shaders/glslLib';

const AIM_VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

/**
 * LoL-style directional line-cast indicator evaluated in world metres.
 * Renders a dark contrast under-outline + glowing HDR accent interior so it
 * remains razor-sharp on both bright sunlit Zelda grass/asphalt and dark night roads.
 */
const AIM_FRAGMENT = /* glsl */ `
  uniform float uTime;
  uniform float uQuadLength;
  uniform float uQuadWidth;
  uniform float uQuadBack;
  uniform float uLength;
  uniform float uStart;
  uniform float uShaftWidth;
  uniform float uHeadLength;
  uniform float uHeadWidth;
  uniform float uReveal;
  uniform float uInvalid;
  uniform float uOpacity;
  uniform vec3  uColorCore;
  uniform vec3  uColorEdge;
  uniform vec3  uColorInvalid;

  varying vec2 vUv;

  ${noiseGLSL}
  ${commonGLSL}

  #define TAU 6.28318530718

  float sdBox(vec2 p, vec2 b) {
    vec2 d = abs(p) - b;
    return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0);
  }

  float sdTriangle(vec2 p, vec2 p0, vec2 p1, vec2 p2) {
    vec2 e0 = p1 - p0, e1 = p2 - p1, e2 = p0 - p2;
    vec2 v0 = p - p0, v1 = p - p1, v2 = p - p2;

    vec2 pq0 = v0 - e0 * clamp(dot(v0, e0) / dot(e0, e0), 0.0, 1.0);
    vec2 pq1 = v1 - e1 * clamp(dot(v1, e1) / dot(e1, e1), 0.0, 1.0);
    vec2 pq2 = v2 - e2 * clamp(dot(v2, e2) / dot(e2, e2), 0.0, 1.0);

    float s = sign(e0.x * e2.y - e0.y * e2.x);
    vec2 d = min(
      min(
        vec2(dot(pq0, pq0), s * (v0.x * e0.y - v0.y * e0.x)),
        vec2(dot(pq1, pq1), s * (v1.x * e1.y - v1.y * e1.x))
      ),
      vec2(dot(pq2, pq2), s * (v2.x * e2.y - v2.y * e2.x))
    );
    return -sqrt(d.x) * sign(d.y);
  }

  void main() {
    vec2 p = vec2(
      (vUv.x - 0.5) * uQuadWidth,
      (1.0 - vUv.y) * uQuadLength - uQuadBack
    );

    float length_ = max(uLength, uStart + 0.4);
    float headLen = min(uHeadLength, (length_ - uStart) * 0.55);
    float headBase = length_ - headLen;

    float shaft = sdBox(
      p - vec2(0.0, (uStart + headBase) * 0.5),
      vec2(uShaftWidth, max(0.05, (headBase - uStart) * 0.5))
    );
    float head = sdTriangle(
      p,
      vec2(-uHeadWidth, headBase),
      vec2( uHeadWidth, headBase),
      vec2( 0.0,        length_)
    );
    float d = min(shaft, head) - 0.12;

    float aa = fwidth(d) + 0.04;
    float body = 1.0 - smoothstep(-aa, aa, d);
    float brightOutline = 1.0 - smoothstep(0.09, 0.09 + aa, abs(d));

    // Dark contrast halo around the arrow edge so bright daylight grass/road never washes it out
    float darkOutline = 1.0 - smoothstep(0.22, 0.22 + aa * 1.4, abs(d - 0.04));
    float darkBackplate = body * 0.38;

    // Rim-weighted glowing interior wash + scrolling forward chevrons
    float depth = clamp(-d / max(uShaftWidth, 0.15), 0.0, 1.0);
    float interior = pow(1.0 - depth * 0.72, 1.15);

    float phase = (p.y - abs(p.x) * 0.58 - uTime * 3.8) * 0.52;
    float chevron = pow(0.5 + 0.5 * cos(phase * TAU), 4.5);

    float shimmer = fbm3(vec3(p * 1.1, uTime * 0.4)) * 0.5 + 0.5;
    float pulse = 1.0 + 0.18 * sin(uTime * 8.0);

    float wash = interior * mix(0.42, 1.0, chevron * 0.75 + shimmer * 0.25) * pulse;

    // Caster base ring & tip rosette glyph
    float baseDist = length(p);
    float baseRing = smoothstep(0.08, 0.0, abs(baseDist - 0.85));
    float baseDark = smoothstep(0.20, 0.04, abs(baseDist - 0.85));

    vec2 q = p - vec2(0.0, length_);
    float qr = length(q);
    float qa = atan(q.y, q.x) + uTime * 2.2;
    float spokes = smoothstep(0.84, 1.0, abs(cos(qa * 3.0))) * smoothstep(1.25, 0.0, qr);
    float tipRing = smoothstep(0.07, 0.0, abs(qr - 0.62));
    float tipDark = smoothstep(0.18, 0.04, abs(qr - 0.62));
    float glyph = max(spokes * 0.85, tipRing);

    // Reveal sweep along arrow length
    float front = uReveal * (length_ + 1.4);
    float sweep = smoothstep(front + 0.4, front - 0.2, p.y);
    float sweepEdge = smoothstep(0.45, 0.0, abs(p.y - front)) * step(uReveal, 0.995);

    float darkMask = clamp(max(max(darkOutline * 0.78, darkBackplate), max(baseDark * 0.65, tipDark * 0.65)), 0.0, 0.85);
    float fillMask = body * wash * 0.68;
    float lineMask = clamp(brightOutline * 1.25 + baseRing * 0.95 + glyph + sweepEdge * 0.9, 0.0, 1.5);

    float glowAlpha = clamp(fillMask + lineMask * 0.85, 0.0, 1.0);
    float alpha = clamp(max(darkMask, glowAlpha), 0.0, 1.0) * sweep * uOpacity;
    if (alpha < 0.004) discard;

    vec3 accentEdge = mix(uColorEdge, uColorInvalid, uInvalid);
    vec3 accentCore = mix(uColorCore, uColorInvalid * 1.35, uInvalid);

    vec3 darkCol = vec3(0.04, 0.055, 0.09);
    vec3 glowCol = accentEdge * (fillMask * 1.35 + brightOutline * 0.8) + accentCore * (lineMask * 1.35);

    float fgMix = clamp(glowAlpha * 1.15, 0.0, 1.0);
    vec3 finalColor = mix(darkCol, glowCol, fgMix);

    gl_FragColor = vec4(finalColor, alpha);
  }
`;

const ZONE_VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

/**
 * Overshoot-snapping thick AoE targeting circle with rotating runes,
 * crawling energy filaments, center crosshair, and dark contrast under-ring
 * for daylight + night clarity.
 */
const ZONE_FRAGMENT = /* glsl */ `
  uniform float uTime;
  uniform float uQuadSize;
  uniform float uRadius;
  uniform float uBoundary;
  uniform float uReveal;
  uniform float uInvalid;
  uniform float uOpacity;
  uniform vec3  uColorCore;
  uniform vec3  uColorEdge;
  uniform vec3  uColorInvalid;

  varying vec2 vUv;

  ${noiseGLSL}
  ${commonGLSL}

  #define TAU 6.28318530718

  void main() {
    vec2 p = vec2(vUv.x - 0.5, 0.5 - vUv.y) * uQuadSize;
    float d = length(p);

    float outer = uRadius + uBoundary * 0.35;
    float inner = max(0.08, uRadius - uBoundary * 0.65);
    float aa = fwidth(d) + 0.04;

    if (d > outer + 0.35) discard;

    // Dark contrast halo beneath boundary & crosshair so bright grass/road stays legible
    float darkBand = smoothstep(outer + 0.20 + aa, outer + 0.02, d) *
                     smoothstep(inner - 0.18 - aa, inner + 0.02, d);
    float interiorMask = smoothstep(inner + aa, inner - aa, d);
    float radial = clamp(d / max(inner, 0.01), 0.0, 1.0);

    // Thick glowing perimeter band + crisp inner lip
    float band = smoothstep(outer + aa, outer - aa, d) * smoothstep(inner - aa, inner + aa, d);
    float innerLip = 1.0 - smoothstep(0.055, 0.055 + aa, abs(d - inner));

    // Rim-weighted interior wash + expanding contour rings + crawling veins
    float wash = pow(radial, 1.35);
    float n = fbm3(vec3(p * 0.9, uTime * 0.25)) * 0.5 + 0.5;
    wash *= mix(0.65, 1.0, n);

    float ringPhase = radial * 2.2 - uTime * 0.55;
    float contourRing = smoothstep(0.93, 1.0, 0.5 + 0.5 * cos(ringPhase * TAU));

    float warp = fbm3(vec3(p * 0.45, uTime * 0.2 + 3.1)) * 0.55;
    float fil = ridged(vec3(p * 0.95 + warp, uTime * 0.45));
    float veins = smoothstep(0.72, 0.95, fil) * (0.3 + 0.7 * radial);

    // Rotating arcane ticks & radar sweep
    float ang = atan(p.y, p.x) / TAU + 0.5;
    float tickPhase = fract(ang * 24.0 + uTime * 0.12);
    float ticks = (1.0 - smoothstep(0.22, 0.30, tickPhase)) *
                  smoothstep(inner - 0.48, inner - 0.05, d) *
                  smoothstep(outer, inner, d);

    float runeArcPhase = fract(ang * 6.0 - uTime * 0.08);
    float runeArc = (1.0 - smoothstep(0.55, 0.62, runeArcPhase)) *
                    (1.0 - smoothstep(0.06, 0.06 + aa, abs(d - inner * 0.72)));

    float sweepPhase = fract(ang - uTime * 0.42);
    float sweep = pow(1.0 - sweepPhase, 6.0) * smoothstep(0.0, 0.05, sweepPhase) * 0.48 * interiorMask;

    // Center crosshair reticle
    float coreDot = smoothstep(0.36, 0.0, d) * 0.85;
    float coreRing = (1.0 - smoothstep(0.035, 0.065, abs(d - 0.42))) * 0.9;
    float armLen = min(uRadius * 0.42, 1.45);
    float crossArms = max(
      1.0 - smoothstep(0.03, 0.065, abs(p.x)),
      1.0 - smoothstep(0.03, 0.065, abs(p.y))
    ) * smoothstep(armLen, armLen * 0.2, d) * smoothstep(0.2, 0.45, d) * 0.65;

    float breathe = 1.0 + 0.16 * sin(uTime * 7.5);
    float fillVal = interiorMask * (wash * 0.34 + contourRing * 0.24 + veins * 0.36) * breathe;
    float lineVal = (innerLip * 1.2 + ticks * 0.9 + runeArc * 0.85 + coreDot + coreRing + crossArms + sweep) * breathe;
    float edgeVal = band * 1.45 * breathe;

    float darkMask = clamp(max(darkBand * 0.78, interiorMask * 0.22 + coreRing * 0.4), 0.0, 0.82);
    float glowAlpha = clamp(fillVal + lineVal * 0.82 + edgeVal * 0.88, 0.0, 1.0);
    float alpha = clamp(max(darkMask, glowAlpha), 0.0, 1.0) * uOpacity * uReveal;
    if (alpha < 0.004) discard;

    vec3 accentEdge = mix(uColorEdge, uColorInvalid, uInvalid);
    vec3 accentCore = mix(uColorCore, uColorInvalid * 1.35, uInvalid);

    vec3 darkCol = vec3(0.035, 0.05, 0.085);
    vec3 glowCol = accentEdge * (fillVal * 1.3 + edgeVal * 0.95) + accentCore * (lineVal * 1.3 + edgeVal * 0.55);

    vec3 finalColor = mix(darkCol, glowCol, clamp(glowAlpha * 1.15, 0.0, 1.0));
    gl_FragColor = vec4(finalColor, alpha);
  }
`;

const REACH_VERTEX = /* glsl */ `
  #define TAU 6.283185307179586

  uniform float uTime;
  uniform vec3  uCentre;
  uniform float uRadius;
  uniform float uWidth;
  uniform float uSpin;

  varying float vAngle;
  varying float vSide;

  void main() {
    float t = position.x;
    float side = position.y;
    vAngle = t;
    vSide = side;

    float a = (t + uTime * uSpin) * TAU;
    vec3 dir = vec3(sin(a), 0.0, cos(a));
    vec3 world = uCentre + dir * (uRadius + side * uWidth);

    gl_Position = projectionMatrix * modelViewMatrix * vec4(world, 1.0);
  }
`;

const REACH_FRAGMENT = /* glsl */ `
  uniform float uTime;
  uniform float uSpin;
  uniform float uLead;
  uniform float uReveal;
  uniform float uInvalid;
  uniform float uOpacity;
  uniform vec3  uColorCore;
  uniform vec3  uColorEdge;
  uniform vec3  uColorInvalid;

  varying float vAngle;
  varying float vSide;

  void main() {
    float absSide = clamp(abs(vSide), 0.0, 1.0);
    float darkProfile = smoothstep(1.0, 0.55, absSide);
    float glowProfile = pow(smoothstep(0.75, 0.0, absSide), 1.4);

    float phase = fract(vAngle * 56.0);
    float dash = 1.0 - smoothstep(0.54, 0.66, phase);

    float worldAngle = fract(vAngle + uTime * uSpin);
    float delta = abs(fract(worldAngle - uLead + 0.5) - 0.5);
    float lead = smoothstep(0.10, 0.0, delta) * 0.95;

    float mask = clamp(dash * 0.65 + lead, 0.0, 1.0);
    float alpha = darkProfile * mask * uReveal * uOpacity * 0.78;
    if (alpha < 0.004) discard;

    vec3 edgeCol = mix(uColorEdge, uColorInvalid, uInvalid);
    vec3 coreCol = mix(uColorCore, uColorInvalid * 1.35, uInvalid);
    vec3 darkCol = vec3(0.04, 0.055, 0.09);
    vec3 glowCol = mix(edgeCol, coreCol, clamp(lead + glowProfile * 0.45, 0.0, 1.0)) * 1.35;

    vec3 finalColor = mix(darkCol, glowCol, clamp(glowProfile * 1.25, 0.0, 1.0));
    gl_FragColor = vec4(finalColor, alpha);
  }
`;

function createReachStripGeometry(segments = 96): THREE.BufferGeometry {
  const verts = (segments + 1) * 2;
  const positions = new Float32Array(verts * 3);
  const indices = new Uint16Array(segments * 6);

  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const base = i * 6;
    positions[base + 0] = t;
    positions[base + 1] = -1;
    positions[base + 2] = 0;
    positions[base + 3] = t;
    positions[base + 4] = 1;
    positions[base + 5] = 0;

    if (i < segments) {
      const idx = i * 6;
      const v = i * 2;
      indices[idx + 0] = v;
      indices[idx + 1] = v + 1;
      indices[idx + 2] = v + 2;
      indices[idx + 3] = v + 1;
      indices[idx + 4] = v + 3;
      indices[idx + 5] = v + 2;
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  return geo;
}

const _accentColor = new THREE.Color();
const _coreColor = new THREE.Color();
const _white = new THREE.Color(0xffffff);

/**
 * Procedural GLSL ground-projected directional line-cast indicator (LoL-style arrow).
 * Sits cleanly at any arbitrary `groundY` with dark contrast outline + HDR glowing interior.
 */
export class AimIndicator {
  readonly group: THREE.Group;
  readonly mesh: THREE.Mesh;
  private readonly geometry: THREE.BufferGeometry;
  private readonly basePositions: Float32Array;
  private readonly material: THREE.ShaderMaterial;
  private readonly tipBeaconGroup: THREE.Group;
  private readonly tipBeaconMat: THREE.MeshBasicMaterial;
  private readonly tipRingMat: THREE.MeshBasicMaterial;

  constructor(scene?: THREE.Scene) {
    this.group = new THREE.Group();
    this.group.name = 'VfxAimIndicatorGroup';

    // Tessellated strip (2 x 24) so vertices conform smoothly to hills, curbs & highway slopes!
    const plane = new THREE.PlaneGeometry(1, 1, 2, 24)
      .rotateX(-Math.PI / 2)
      .translate(0, 0, 0.5);
    this.geometry = plane;
    this.basePositions = new Float32Array(
      (plane.attributes.position as THREE.BufferAttribute).array as Float32Array
    );

    this.material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: true,
      polygonOffset: true,
      polygonOffsetFactor: -6,
      polygonOffsetUnits: -8,
      blending: THREE.NormalBlending,
      side: THREE.DoubleSide,
      toneMapped: false,
      uniforms: {
        uTime: { value: 0 },
        uQuadLength: { value: 14 },
        uQuadWidth: { value: 6 },
        uQuadBack: { value: 1.4 },
        uLength: { value: 12 },
        uStart: { value: 1.0 },
        uShaftWidth: { value: 0.9 },
        uHeadLength: { value: 3.2 },
        uHeadWidth: { value: 2.0 },
        uReveal: { value: 1.0 },
        uInvalid: { value: 0 },
        uOpacity: { value: 1.0 },
        uColorCore: { value: new THREE.Color(0xeefaff) },
        uColorEdge: { value: new THREE.Color(0x38bdf8) },
        uColorInvalid: { value: new THREE.Color(0xff4d4f) },
      },
      vertexShader: AIM_VERTEX,
      fragmentShader: AIM_FRAGMENT,
    });

    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.name = 'VfxAimIndicator';
    this.mesh.renderOrder = 32;
    this.mesh.frustumCulled = false;

    // 3D floating target tip chevron + ground halo so arrow endpoint pops clearly from low chase cameras!
    this.tipBeaconGroup = new THREE.Group();
    this.tipBeaconMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    this.tipRingMat = new THREE.MeshBasicMaterial({
      color: 0xeefaff,
      transparent: true,
      opacity: 0.82,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    const cone = new THREE.Mesh(new THREE.ConeGeometry(0.46, 0.95, 4), this.tipBeaconMat);
    cone.rotation.x = Math.PI; // points downward at impact tip
    cone.position.y = 1.45;
    cone.renderOrder = 33;
    const beam = new THREE.Mesh(
      new THREE.CylinderGeometry(0.06, 0.14, 1.15, 8, 1, true),
      this.tipRingMat
    );
    beam.position.y = 0.62;
    beam.renderOrder = 33;
    this.tipBeaconGroup.add(cone, beam);

    this.group.add(this.mesh, this.tipBeaconGroup);
    this.group.visible = false;

    if (scene) {
      scene.add(this.group);
    }
  }

  get object3D(): THREE.Group {
    return this.group;
  }

  /**
   * Position and shape the terrain-hugging ground-projected line arrow.
   */
  update(
    origin: THREE.Vector3,
    yaw: number,
    distance: number,
    width: number,
    groundY: number,
    accentHex: number,
    elapsed: number,
    reveal = 1.0,
    valid = true,
    getGroundY?: (x: number, z: number) => number
  ): void {
    const safeDist = Math.max(3.0, distance);
    const shaftWidth = THREE.MathUtils.clamp(width * 0.56, 0.68, 2.4);
    const headWidth = Math.max(shaftWidth * 2.1, 1.85);
    const headLength = THREE.MathUtils.clamp(headWidth * 1.5, 2.2, Math.min(4.6, safeDist * 0.45));

    const back = 1.45;
    const forward = safeDist + 1.8;
    const halfWidth = Math.max(headWidth, 1.8) + 0.9;
    const quadLength = back + forward;
    const quadWidth = halfWidth * 2;

    const u = this.material.uniforms;
    u.uTime.value = elapsed;
    u.uQuadLength.value = quadLength;
    u.uQuadWidth.value = quadWidth;
    u.uQuadBack.value = back;
    u.uLength.value = safeDist;
    u.uStart.value = 0.85;
    u.uShaftWidth.value = shaftWidth;
    u.uHeadLength.value = headLength;
    u.uHeadWidth.value = headWidth;
    u.uReveal.value = THREE.MathUtils.clamp(reveal, 0, 1);
    u.uInvalid.value = valid ? 0 : 1;

    _accentColor.setHex(accentHex);
    _coreColor.copy(_accentColor).lerp(_white, 0.65);
    (u.uColorEdge.value as THREE.Color).copy(_accentColor);
    (u.uColorCore.value as THREE.Color).copy(_coreColor);

    const sinY = Math.sin(yaw);
    const cosY = Math.cos(yaw);
    const baseX = origin.x - sinY * back;
    const baseZ = origin.z - cosY * back;

    // Conform every tessellated vertex in world XZ to actual terrain/road elevation + 0.28m hover!
    const posAttr = this.geometry.attributes.position as THREE.BufferAttribute;
    const arr = posAttr.array as Float32Array;
    const src = this.basePositions;
    const hover = 0.28;
    for (let i = 0; i < posAttr.count; i++) {
      const i3 = i * 3;
      const lx = src[i3 + 0] * quadWidth;
      const lz = src[i3 + 2] * quadLength;
      const wx = baseX + lx * cosY + lz * sinY;
      const wz = baseZ - lx * sinY + lz * cosY;
      const gy = getGroundY ? getGroundY(wx, wz) : groundY;
      arr[i3 + 0] = wx;
      arr[i3 + 1] = gy + hover;
      arr[i3 + 2] = wz;
    }
    posAttr.needsUpdate = true;

    this.mesh.position.set(0, 0, 0);
    this.mesh.rotation.set(0, 0, 0);
    this.mesh.scale.set(1, 1, 1);

    // Position bouncing 3D target tip beacon at exact arrow endpoint
    const tipX = origin.x + sinY * safeDist;
    const tipZ = origin.z + cosY * safeDist;
    const tipGy = getGroundY ? getGroundY(tipX, tipZ) : groundY;
    this.tipBeaconGroup.position.set(
      tipX,
      tipGy + 0.22 + Math.sin(elapsed * 6.5) * 0.14,
      tipZ
    );
    this.tipBeaconGroup.rotation.y = elapsed * 2.4;
    this.tipBeaconMat.color.copy(valid ? _accentColor : (u.uColorInvalid.value as THREE.Color));
    this.tipRingMat.color.copy(valid ? _coreColor : (u.uColorInvalid.value as THREE.Color));
  }

  setVisible(visible: boolean): void {
    this.group.visible = visible;
  }

  dispose(): void {
    this.group.parent?.remove(this.group);
    this.geometry.dispose();
    this.material.dispose();
    this.tipBeaconGroup.traverse((obj) => {
      const m = obj as THREE.Mesh;
      if (m.isMesh) m.geometry.dispose();
    });
    this.tipBeaconMat.dispose();
    this.tipRingMat.dispose();
  }
}

/**
 * Procedural GLSL ground-projected AoE zone targeting circle with overshoot snap,
 * rotating runes, dark contrast under-ring, and dashed caster reach ring.
 */
export class ZoneIndicator {
  readonly group: THREE.Group;
  private readonly discGeometry: THREE.BufferGeometry;
  private readonly discBasePos: Float32Array;
  private readonly discMaterial: THREE.ShaderMaterial;
  private readonly discMesh: THREE.Mesh;
  private readonly rimCurtainGeo: THREE.CylinderGeometry;
  private readonly rimCurtainMat: THREE.MeshBasicMaterial;
  private readonly rimCurtainMesh: THREE.Mesh;
  private readonly reachGeometry: THREE.BufferGeometry;
  private readonly reachMaterial: THREE.ShaderMaterial;
  private readonly reachMesh: THREE.Mesh;

  constructor(scene?: THREE.Scene) {
    this.group = new THREE.Group();
    this.group.name = 'VfxZoneIndicator';

    // Tessellated 10x10 disc so AoE circle drapes cleanly over open-world hills & road slopes
    const plane = new THREE.PlaneGeometry(1, 1, 10, 10).rotateX(-Math.PI / 2);
    this.discGeometry = plane;
    this.discBasePos = new Float32Array(
      (plane.attributes.position as THREE.BufferAttribute).array as Float32Array
    );
    this.discMaterial = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: true,
      polygonOffset: true,
      polygonOffsetFactor: -6,
      polygonOffsetUnits: -8,
      blending: THREE.NormalBlending,
      side: THREE.DoubleSide,
      toneMapped: false,
      uniforms: {
        uTime: { value: 0 },
        uQuadSize: { value: 14 },
        uRadius: { value: 5.0 },
        uBoundary: { value: 0.36 },
        uReveal: { value: 1.0 },
        uInvalid: { value: 0 },
        uOpacity: { value: 1.0 },
        uColorCore: { value: new THREE.Color(0xf0f8ff) },
        uColorEdge: { value: new THREE.Color(0x818cf8) },
        uColorInvalid: { value: new THREE.Color(0xff4d4f) },
      },
      vertexShader: ZONE_VERTEX,
      fragmentShader: ZONE_FRAGMENT,
    });

    this.discMesh = new THREE.Mesh(this.discGeometry, this.discMaterial);
    this.discMesh.name = 'VfxZoneFootprint';
    this.discMesh.renderOrder = 32;
    this.discMesh.frustumCulled = false;

    // Subtle vertical holographic rim wall (0.85m tall) so AoE ring reads clearly from low chase cameras
    this.rimCurtainGeo = new THREE.CylinderGeometry(1, 1, 0.85, 36, 1, true);
    this.rimCurtainGeo.translate(0, 0.425, 0);
    this.rimCurtainMat = new THREE.MeshBasicMaterial({
      color: 0x818cf8,
      transparent: true,
      opacity: 0.24,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    this.rimCurtainMesh = new THREE.Mesh(this.rimCurtainGeo, this.rimCurtainMat);
    this.rimCurtainMesh.renderOrder = 33;
    this.rimCurtainMesh.frustumCulled = false;

    this.reachGeometry = createReachStripGeometry(96);
    this.reachMaterial = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: true,
      polygonOffset: true,
      polygonOffsetFactor: -5,
      polygonOffsetUnits: -6,
      blending: THREE.NormalBlending,
      side: THREE.DoubleSide,
      toneMapped: false,
      uniforms: {
        uTime: { value: 0 },
        uCentre: { value: new THREE.Vector3() },
        uRadius: { value: 24 },
        uWidth: { value: 0.16 },
        uSpin: { value: 0.025 },
        uLead: { value: 0 },
        uReveal: { value: 1.0 },
        uInvalid: { value: 0 },
        uOpacity: { value: 0.85 },
        uColorCore: { value: new THREE.Color(0xf0f8ff) },
        uColorEdge: { value: new THREE.Color(0x818cf8) },
        uColorInvalid: { value: new THREE.Color(0xff4d4f) },
      },
      vertexShader: REACH_VERTEX,
      fragmentShader: REACH_FRAGMENT,
    });

    this.reachMesh = new THREE.Mesh(this.reachGeometry, this.reachMaterial);
    this.reachMesh.name = 'VfxZoneReachRing';
    this.reachMesh.renderOrder = 31;
    this.reachMesh.frustumCulled = false;

    this.group.add(this.discMesh, this.rimCurtainMesh, this.reachMesh);
    this.group.visible = false;

    if (scene) {
      scene.add(this.group);
    }
  }

  get object3D(): THREE.Group {
    return this.group;
  }

  /**
   * Position and shape the overshoot-snapping terrain-hugging AoE targeting circle & reach ring.
   */
  update(
    origin: THREE.Vector3,
    target: THREE.Vector3,
    radius: number,
    range: number,
    groundY: number,
    accentHex: number,
    elapsed: number,
    reveal = 1.0,
    valid = true,
    casterGroundY?: number,
    getGroundY?: (x: number, z: number) => number
  ): void {
    const t = THREE.MathUtils.clamp(reveal, 0, 1);
    const outCubic = 1 - Math.pow(1 - t, 3);
    const overshootBump = Math.sin(Math.PI * Math.pow(t, 1.65));
    const snappedRadius = Math.max(0.25, radius * outCubic * (1 + 0.16 * overshootBump));

    const boundary = THREE.MathUtils.clamp(radius * 0.09, 0.32, 0.58);
    const quadSize = (radius * 1.2 + boundary + 0.9) * 2;
    const dx = target.x - origin.x;
    const dz = target.z - origin.z;
    const yaw = Math.atan2(dx, dz);
    const invalid = valid ? 0 : 1;

    _accentColor.setHex(accentHex);
    _coreColor.copy(_accentColor).lerp(_white, 0.62);

    const du = this.discMaterial.uniforms;
    du.uTime.value = elapsed;
    du.uQuadSize.value = quadSize;
    du.uRadius.value = snappedRadius;
    du.uBoundary.value = boundary;
    du.uReveal.value = t;
    du.uInvalid.value = invalid;
    (du.uColorEdge.value as THREE.Color).copy(_accentColor);
    (du.uColorCore.value as THREE.Color).copy(_coreColor);

    const sinY = Math.sin(yaw);
    const cosY = Math.cos(yaw);
    const posAttr = this.discGeometry.attributes.position as THREE.BufferAttribute;
    const arr = posAttr.array as Float32Array;
    const src = this.discBasePos;
    const hover = 0.26;
    for (let i = 0; i < posAttr.count; i++) {
      const i3 = i * 3;
      const lx = src[i3 + 0] * quadSize;
      const lz = src[i3 + 2] * quadSize;
      const wx = target.x + lx * cosY + lz * sinY;
      const wz = target.z - lx * sinY + lz * cosY;
      const gy = getGroundY ? getGroundY(wx, wz) : groundY;
      arr[i3 + 0] = wx;
      arr[i3 + 1] = gy + hover;
      arr[i3 + 2] = wz;
    }
    posAttr.needsUpdate = true;

    this.discMesh.position.set(0, 0, 0);
    this.discMesh.rotation.set(0, 0, 0);
    this.discMesh.scale.set(1, 1, 1);

    this.rimCurtainMesh.position.set(target.x, groundY + 0.14, target.z);
    this.rimCurtainMesh.scale.set(snappedRadius, 1, snappedRadius);
    this.rimCurtainMat.color.copy(valid ? _accentColor : (du.uColorInvalid.value as THREE.Color));
    this.rimCurtainMat.opacity = (0.18 + 0.08 * Math.sin(elapsed * 6.5)) * t;

    if (range > 0.5) {
      const ru = this.reachMaterial.uniforms;
      ru.uTime.value = elapsed;
      (ru.uCentre.value as THREE.Vector3).set(origin.x, (casterGroundY ?? groundY) + 0.22, origin.z);
      ru.uRadius.value = range;
      ru.uLead.value = (((yaw / (Math.PI * 2)) % 1) + 1) % 1;
      ru.uReveal.value = t;
      ru.uInvalid.value = invalid;
      (ru.uColorEdge.value as THREE.Color).copy(_accentColor);
      (ru.uColorCore.value as THREE.Color).copy(_coreColor);
      this.reachMesh.visible = true;
    } else {
      this.reachMesh.visible = false;
    }
  }

  setVisible(visible: boolean): void {
    this.group.visible = visible;
  }

  dispose(): void {
    this.group.parent?.remove(this.group);
    this.discGeometry.dispose();
    this.discMaterial.dispose();
    this.rimCurtainGeo.dispose();
    this.rimCurtainMat.dispose();
    this.reachGeometry.dispose();
    this.reachMaterial.dispose();
  }
}
