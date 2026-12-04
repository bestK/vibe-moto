import * as THREE from 'three';
import { isRelicArenaWalkable, sampleRelicArenaFloorY } from './relicArenaHeightmap';

/**
 * Shared GLSL noise & jagged arcane dissolve front math.
 * Keeps the ground electric lightning tear, billowing 3D smoke puffs, runes, and sparks
 * locked to the exact same organic jagged wave boundary.
 */
const SHARED_NOISE_GLSL = /* glsl */ `
  float hash21(vec2 p) {
    p = fract(p * vec2(127.1, 311.7));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float noise2(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  float fbm3(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
    for (int i = 0; i < 3; i++) {
      v += a * noise2(p);
      p = rot * p * 2.04 + vec2(1.7, 9.2);
      a *= 0.5;
    }
    return v;
  }

  float fbm4(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
    for (int i = 0; i < 4; i++) {
      v += a * noise2(p);
      p = rot * p * 2.04 + vec2(1.7, 9.2);
      a *= 0.5;
    }
    return v;
  }

  float ridged3(vec2 p) {
    float v = 0.0;
    float a = 0.55;
    mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
    for (int i = 0; i < 3; i++) {
      float n = 1.0 - abs(noise2(p) * 2.0 - 1.0);
      v += a * n * n;
      p = rot * p * 2.18 + vec2(4.3, 7.1);
      a *= 0.48;
    }
    return v;
  }

  float computeFrontDist(vec2 xz, vec2 center, float time, out float jagged, out float swirl) {
    vec2 rel = xz - center;
    float dist = length(rel);
    float ang = atan(rel.y, rel.x);

    vec2 q = xz * 0.068;
    float c1 = fbm3(q + vec2(time * 0.11, -time * 0.08));
    float c2 = fbm3(q * 2.10 - vec2(time * 0.15, time * 0.10) + vec2(c1 * 1.1, -c1 * 0.85));
    float crack = ridged3(vec2(ang * 5.6 + time * 0.36, dist * 0.15 - time * 0.22) + c1 * 1.45);
    float teeth = (noise2(xz * 0.46 + vec2(time * 0.85, -time * 0.65)) - 0.5) * 1.4;

    swirl = c2;
    jagged = crack;
    float perturb = (c1 - 0.5) * 5.8 + (c2 - 0.5) * 3.8 + (crack - 0.55) * 3.2 + teeth;
    return dist + perturb;
  }
`;

/**
 * 1. Volumetric Camera-Facing Smoke Puffs (InstancedMesh):
 * Zero flat-plane polygon folding from eye-level 3rd-person camera!
 * Each puff is a soft billowing dark-indigo/deep-violet cloud lobe that curls,
 * lights up with electric cyan-violet rim fire as the dissolve front strikes it,
 * and erodes away cleanly with FBM dissolve.
 */
const PUFF_VERT = /* glsl */ `
  attribute vec4 aPuffPos;  // xyz = world-local anchor, w = base radius (meters)
  attribute vec4 aPuffMeta; // x = seed (0..1), y = isPerimeter (0=retreats, 1=permanent outer bank), z = purpleBias, w = spinSpeed

  uniform float uTime;
  uniform float uRevealRadius;
  uniform float uEdgeEnergy;
  uniform vec2 uCenter;

  varying vec2 vUv;
  varying float vSeed;
  varying float vDissolve;     // 0 = solid dark smoke, 1 = completely dissolved
  varying float vFrontGlow;    // 0..1 intense cyan-violet lighting right on the tear line
  varying float vColorPhase;
  varying float vPurpleBias;
  varying float vIsPerimeter;

  void main() {
    vUv = uv;
    vSeed = aPuffMeta.x;
    vIsPerimeter = aPuffMeta.y;
    vPurpleBias = aPuffMeta.z;

    vec3 anchor = aPuffPos.xyz;
    float baseSize = aPuffPos.w;

    vec2 rel = anchor.xz - uCenter;
    float dist = length(rel);
    float ang = atan(rel.y, rel.x);

    // Coarse angular lobe offset matching the jagged lightning perimeter
    float lobe = sin(ang * 5.0 + uTime * 0.45 + vSeed * 2.0) * 2.4
               + cos(ang * 3.0 - uTime * 0.32) * 1.9
               + (vSeed - 0.5) * 2.6;
    float effDist = dist + lobe;
    float delta = effDist - uRevealRadius; // >0 = still shrouded, <0 = revealed

    // Retreating puffs dissolve smoothly as the lightning front overtakes them
    float dissolve = (vIsPerimeter > 0.5)
      ? 0.0
      : smoothstep(3.8, -4.6, delta);
    vDissolve = dissolve;

    // Puffs right along the retreating edge flare with electric blue-violet scatter light
    float frontGlow = exp(-pow((delta - 0.6) / 5.4, 2.0)) * uEdgeEnergy;
    // Outer permanent mist subtly glows at its inner rim during reveal
    if (vIsPerimeter > 0.5) {
      frontGlow *= 0.65;
    }
    vFrontGlow = frontGlow;
    vColorPhase = 0.5 + 0.5 * sin(ang * 4.5 + uTime * 1.65 + vSeed * 6.2831);

    // Gentle outward roll + subtle vertical boil as the shockwave pushes the smoke back
    vec2 outDir = (dist > 0.01) ? (rel / dist) : vec2(0.0, 1.0);
    float push = (vIsPerimeter > 0.5) ? 0.0 : dissolve * 3.4;
    float swirlDrift = sin(uTime * 0.55 + vSeed * 18.8) * 0.65;
    anchor.xz += outDir * push + vec2(-outDir.y, outDir.x) * swirlDrift;
    anchor.y += sin(uTime * 0.65 + vSeed * 12.56) * 0.35 + dissolve * 1.25;

    // Slightly expand as it boils away, shrink to zero once fully dissolved to save fill-rate
    float scaleMul = (dissolve > 0.985) ? 0.0 : (1.0 + dissolve * 0.28);
    float size = baseSize * scaleMul;

    // Rotate billboard quad gently in screen plane
    float rotAng = vSeed * 6.2831 + uTime * aPuffMeta.w;
    float cs = cos(rotAng);
    float sn = sin(rotAng);
    vec2 quad = position.xy * size;
    // Slightly flatten vertically so smoke banks feel heavy and grounded, not tall spheres
    quad.y *= 0.72;
    vec2 rQuad = vec2(quad.x * cs - quad.y * sn, quad.x * sn + quad.y * cs);

    // Full camera-aligned billboard offset in view space
    vec4 mvCenter = modelViewMatrix * vec4(anchor, 1.0);
    mvCenter.xy += rQuad;
    gl_Position = projectionMatrix * mvCenter;
  }
`;

const PUFF_FRAG = /* glsl */ `
  precision highp float;

  uniform float uTime;
  uniform float uGlobalOpacity;

  varying vec2 vUv;
  varying float vSeed;
  varying float vDissolve;
  varying float vFrontGlow;
  varying float vColorPhase;
  varying float vPurpleBias;
  varying float vIsPerimeter;

  ${SHARED_NOISE_GLSL}

  void main() {
    if (vDissolve > 0.98) discard;

    vec2 p = vUv * 2.0 - 1.0;
    float r = length(p);
    if (r > 1.0) discard;

    // Soft silk-like multi-layered billowing smoke (wide feathered Gaussian silhouette, zero hard edges)
    vec2 flow = vec2(uTime * 0.10, -uTime * 0.08) + vec2(vSeed * 13.7, vSeed * 29.3);
    vec2 np = p * 1.45 + flow;
    float n1 = fbm3(np);
    float n2 = fbm3(np * 1.75 - flow * 0.6 + vec2(n1 * 1.15, -n1 * 0.85));

    // Ultra-soft feathered cloud falloff so overlapping puffs blend like velvet mist
    float softRadial = pow(clamp(1.0 - r, 0.0, 1.0), 1.65);
    float wisp = smoothstep(0.08, 0.92, n1 * 0.52 + n2 * 0.48);
    float density = softRadial * mix(0.45, 1.0, wisp) * smoothstep(1.0, 0.18, r + (n2 - 0.5) * 0.32);

    // Gentle misty erosion dissolve (wide soft feather band, never hard cutout)
    float erodeField = n2 * 0.58 + n1 * 0.42 + (1.0 - r) * 0.22;
    float dissolveCut = smoothstep(vDissolve - 0.34, vDissolve + 0.34, erodeField);
    float finalAlpha = density * dissolveCut;

    // Soft glowing haze right inside the dissolving mist edge (feathered, never crisp plastic ring)
    float burnBand = smoothstep(0.04, 0.26, vDissolve) * (1.0 - smoothstep(0.68, 0.96, vDissolve));
    float burnGlow = exp(-pow((erodeField - vDissolve) / 0.24, 2.0)) * softRadial * burnBand;

    // Subtle internal velvet volume shading (deep nocturnal navy-indigo + soft royal plum outer mist)
    float gradLit = clamp((n2 - fbm3(np + vec2(0.0, 0.32))) * 1.6 + 0.48 + p.y * 0.16, 0.0, 1.0);

    vec3 coreAbyss   = vec3(0.016, 0.018, 0.048);
    vec3 velvetNavy  = vec3(0.052, 0.056, 0.145);
    vec3 softSlate   = vec3(0.115, 0.125, 0.255);
    vec3 mutedPlum   = vec3(0.185, 0.068, 0.315);
    vec3 velvetViolet = vec3(0.285, 0.105, 0.465);

    vec3 col = mix(coreAbyss, velvetNavy, smoothstep(0.10, 0.88, wisp));
    col = mix(col, softSlate, gradLit * 0.36);
    col = mix(col, mutedPlum, vPurpleBias * (0.35 + 0.42 * n1));
    col += velvetViolet * vPurpleBias * gradLit * smoothstep(0.55, 0.95, n2) * 0.18;

    // Gentle diffused cyan-violet subsurface glow bleeding softly through the smoke
    vec3 softCyan   = vec3(0.18, 0.72, 1.00);
    vec3 softViolet = vec3(0.64, 0.26, 0.98);
    vec3 arcLight = mix(softCyan, softViolet, vColorPhase);

    float edgeScatter = smoothstep(0.20, 0.90, r) * (0.35 + 0.65 * n2);
    col += arcLight * vFrontGlow * (0.10 + 0.34 * edgeScatter);
    col += mix(arcLight, vec3(0.80, 0.90, 1.0), 0.20) * burnGlow * 0.58;

    // Lower per-puff alpha so many large feathered puffs layer into seamless, silky volumetric clouds
    float baseOpacity = (vIsPerimeter > 0.5) ? 0.54 : 0.58;
    float alpha = clamp(finalAlpha * baseOpacity + burnGlow * 0.30, 0.0, 0.78) * uGlobalOpacity;
    if (alpha < 0.008) discard;

    gl_FragColor = vec4(col, alpha);
  }
`;

/**
 * 2. Deep Abyssal Violet Cloud Sea (flat, zero jagged vertex displacement — pure smooth shader)
 * Sits far beneath the floating island cliffs (-6.2m) so the chasm looks endlessly deep & dark-violet.
 */
const ABYSS_SEA_VERT = /* glsl */ `
  varying vec2 vLocalXZ;
  void main() {
    vLocalXZ = position.xz;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const ABYSS_SEA_FRAG = /* glsl */ `
  precision highp float;

  uniform float uTime;
  uniform float uRevealRadius;
  uniform float uEdgeEnergy;
  uniform vec2 uCenter;

  varying vec2 vLocalXZ;

  ${SHARED_NOISE_GLSL}

  void main() {
    float radial = length(vLocalXZ - vec2(0.0, 10.0));
    float outerFade = 1.0 - smoothstep(62.0, 98.0, radial);
    if (outerFade < 0.005) discard;

    vec2 p = vLocalXZ * 0.048 + vec2(uTime * 0.06, -uTime * 0.05);
    float w1 = fbm4(p);
    float w2 = fbm4(p * 1.75 + vec2(w1 * 1.35, -w1 * 1.1));

    vec3 abyssDark   = vec3(0.016, 0.014, 0.042);
    vec3 deepNavy    = vec3(0.055, 0.048, 0.145);
    vec3 royalViolet = vec3(0.280, 0.070, 0.460);
    vec3 violetCrest = vec3(0.480, 0.130, 0.720);

    float purpleRing = smoothstep(18.0, 48.0, radial);
    vec3 col = mix(abyssDark, deepNavy, smoothstep(0.2, 0.85, w2));
    col = mix(col, royalViolet, purpleRing * smoothstep(0.28, 0.85, w1) * 0.78);
    col += violetCrest * purpleRing * smoothstep(0.60, 0.94, w2) * 0.30;

    // Subtle reflection of the sweeping electric tear front across the dark chasm sea below
    float jagged;
    float swirl;
    float effDist = computeFrontDist(vLocalXZ, uCenter, uTime, jagged, swirl);
    float wave = exp(-pow((effDist - uRevealRadius) / 5.5, 2.0)) * uEdgeEnergy;
    float flow = 0.5 + 0.5 * sin(atan(vLocalXZ.y - uCenter.y, vLocalXZ.x - uCenter.x) * 4.0 + uTime * 1.8);
    col += mix(vec3(0.18, 0.76, 1.0), vec3(0.76, 0.24, 1.0), flow) * wave * (0.42 + 0.35 * jagged);

    float alpha = (0.86 + 0.12 * w2) * outerFade;
    gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.96));
  }
`;

/**
 * 3. Terrain-Conforming Jagged Electric Cyan-Violet Tear Front (Additive):
 * Hugs the exact temple stairs, plaza, and 3 stone bridges cleanly with zero spiked folding.
 */
const ELECTRIC_FRONT_VERT = /* glsl */ `
  varying vec2 vLocalXZ;
  void main() {
    vLocalXZ = position.xz;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const ELECTRIC_FRONT_FRAG = /* glsl */ `
  precision highp float;

  uniform float uTime;
  uniform float uRevealRadius;
  uniform float uOpacity;
  uniform vec2 uCenter;

  varying vec2 vLocalXZ;

  ${SHARED_NOISE_GLSL}

  void main() {
    float jagged;
    float swirl;
    float effDist = computeFrontDist(vLocalXZ, uCenter, uTime, jagged, swirl);
    float delta = effDist - uRevealRadius;

    // Delicate silk-mist electric tear filament with wide dreamy violet-cyan aura (no hard ground blotch)
    float arcWiggle = (noise2(vLocalXZ * 0.62 + vec2(uTime * 1.9, -uTime * 1.3)) - 0.5) * 1.15;
    float dCore = abs(delta + arcWiggle);

    float coreLine  = exp(-(dCore * dCore) / 0.14);
    float innerArc  = exp(-(dCore * dCore) / 1.35) * 0.68;
    float softBloom = exp(-(delta * delta) / 12.0) * 0.26;

    // Fine wispy arcane tendrils fading smoothly into the retreating mist
    float ang = atan(vLocalXZ.y - uCenter.y, vLocalXZ.x - uCenter.x);
    float bolts = ridged3(vec2(ang * 10.5 - uTime * 1.25, effDist * 0.48));
    float crackle = smoothstep(0.58, 0.92, bolts) * exp(-pow((delta - 0.55) / 2.6, 2.0)) * 0.75;

    float flow = 0.5 + 0.5 * sin(ang * 5.0 + uTime * 1.8 + swirl * 5.0);
    vec3 electricCyan   = vec3(0.16, 0.78, 1.00);
    vec3 electricViolet = vec3(0.70, 0.24, 0.98);
    vec3 hotCore        = vec3(0.86, 0.95, 1.00);

    vec3 arcCol = mix(electricCyan, electricViolet, flow);
    vec3 col = arcCol * (softBloom + innerArc + crackle);
    col += hotCore * (coreLine * (0.68 + 0.28 * jagged) + crackle * 0.25);

    // Fade gently near player origin so no sharp ground decal polygon clips player's feet
    float nearFade = smoothstep(5.5, 11.0, length(vLocalXZ - uCenter));
    float outerFade = 1.0 - smoothstep(48.0, 68.0, length(vLocalXZ - vec2(0.0, 10.0)));
    float energy = (coreLine * 0.85 + innerArc * 0.58 + softBloom + crackle * 0.65)
      * uOpacity * nearFade * outerFade;

    if (energy < 0.006) discard;
    gl_FragColor = vec4(col, clamp(energy, 0.0, 0.88));
  }
`;

/**
 * 4. Glowing Ancient Runes igniting sequentially along the retreating lightning wave.
 */
const RUNE_VERT = /* glsl */ `
  attribute vec4 aRuneData; // x = radialDist, y = angle, z = tileIndex (0..15), w = colorMix

  uniform float uTime;
  uniform float uRevealRadius;
  uniform float uGlobalOpacity;

  varying vec2 vUv;
  varying float vTile;
  varying float vGlow;
  varying float vColorMix;

  void main() {
    vUv = uv;
    vTile = aRuneData.z;
    vColorMix = aRuneData.w;

    float rDist = aRuneData.x;
    float behind = uRevealRadius - rDist;
    float ignite = smoothstep(-2.0, 0.5, behind);
    float fadeOut = 1.0 - smoothstep(2.4, 9.5, behind);
    float pulse = 0.82 + 0.18 * sin(uTime * 6.5 + aRuneData.y * 5.0);
    float glow = ignite * fadeOut * pulse * uGlobalOpacity;
    vGlow = glow;

    vec3 localPos = position * (0.88 + 0.25 * glow);
    vec4 wp = instanceMatrix * vec4(localPos, 1.0);
    wp.y += glow * 0.16;
    gl_Position = projectionMatrix * modelViewMatrix * wp;
  }
`;

const RUNE_FRAG = /* glsl */ `
  precision highp float;

  uniform sampler2D uAtlas;

  varying vec2 vUv;
  varying float vTile;
  varying float vGlow;
  varying float vColorMix;

  void main() {
    if (vGlow < 0.015) discard;
    float colIdx = mod(floor(vTile + 0.5), 4.0);
    float rowIdx = floor((vTile + 0.5) / 4.0);
    vec2 cellUv = (vec2(colIdx, 3.0 - rowIdx) + vUv) * 0.25;
    vec4 tex = texture2D(uAtlas, cellUv);

    float glyph = tex.r;
    float halo = tex.g;
    if (glyph + halo < 0.03) discard;

    vec3 cyan   = vec3(0.20, 0.86, 1.00);
    vec3 violet = vec3(0.80, 0.30, 1.00);
    vec3 tint = mix(cyan, violet, vColorMix);
    vec3 col = tint * (halo * 0.90 + glyph * 1.25) + vec3(0.92, 0.98, 1.0) * glyph * 0.45;
    float alpha = clamp((glyph * 0.92 + halo * 0.48) * vGlow, 0.0, 0.95);
    gl_FragColor = vec4(col, alpha);
  }
`;

/**
 * 5. GPU-Driven Blue-Violet Arcane Embers erupting from the jagged lightning border.
 */
const EMBER_VERT = /* glsl */ `
  attribute vec4 aSeed; // x = angle, y = phase, z = radialJitter, w = size/color seed

  uniform float uTime;
  uniform float uRevealRadius;
  uniform float uOpacity;
  uniform float uPixelRatio;
  uniform vec2 uCenter;

  varying float vAlpha;
  varying float vColorMix;

  void main() {
    float ang = aSeed.x + uTime * (0.07 + fract(aSeed.w * 7.13) * 0.09);
    float life = fract(aSeed.y + uTime * (0.45 + fract(aSeed.w * 3.7) * 0.35));

    float lobe = sin(ang * 5.0 + uTime * 0.55) * 2.2 + cos(ang * 3.0 - uTime * 0.40) * 1.6;
    float r = max(2.8, uRevealRadius + lobe + aSeed.z + (life - 0.5) * 2.0);

    vec3 pos;
    pos.x = uCenter.x + cos(ang) * r;
    pos.z = uCenter.y + sin(ang) * r;
    float slopeY = mix(0.45, -2.1, smoothstep(8.0, 34.0, r));
    pos.y = slopeY + 0.25 + life * (2.2 + fract(aSeed.w * 11.3) * 2.5);

    float env = smoothstep(0.0, 0.16, life) * (1.0 - smoothstep(0.55, 1.0, life));
    float flicker = 0.68 + 0.32 * sin(uTime * 15.0 + aSeed.x * 19.0);
    vAlpha = env * flicker * uOpacity;
    vColorMix = fract(aSeed.w * 5.31);

    vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
    float baseSize = 13.0 + fract(aSeed.w * 9.7) * 19.0;
    gl_PointSize = clamp((baseSize * uPixelRatio) / max(1.0, -mvPos.z), 1.8, 18.0);
    gl_Position = projectionMatrix * mvPos;
  }
`;

const EMBER_FRAG = /* glsl */ `
  precision highp float;

  varying float vAlpha;
  varying float vColorMix;

  void main() {
    if (vAlpha < 0.01) discard;
    vec2 p = gl_PointCoord - 0.5;
    float d2 = dot(p, p);
    if (d2 > 0.25) discard;
    float core = exp(-d2 * 30.0);
    float halo = exp(-d2 * 8.0) * 0.6;
    vec3 cyan   = vec3(0.24, 0.88, 1.00);
    vec3 violet = vec3(0.84, 0.30, 1.00);
    vec3 col = mix(cyan, violet, vColorMix) * (halo + core * 0.85) + vec3(1.0) * core * 0.72;
    gl_FragColor = vec4(col, clamp((core + halo) * vAlpha, 0.0, 1.0));
  }
`;

/**
 * 6. Diagonal Volumetric Silver-Blue God Rays descending across the unveiled ruins.
 */
const GOD_RAY_VERT = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vNormalView;
  varying vec3 vViewDir;

  void main() {
    vUv = uv;
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    vNormalView = normalize(normalMatrix * normal);
    vViewDir = normalize(-mvPos.xyz);
    gl_Position = projectionMatrix * mvPos;
  }
`;

const GOD_RAY_FRAG = /* glsl */ `
  precision highp float;

  uniform float uTime;
  uniform float uOpacity;
  uniform float uSeed;

  varying vec2 vUv;
  varying vec3 vNormalView;
  varying vec3 vViewDir;

  void main() {
    // Ultra-soft Gaussian-like silhouette falloff so god rays read as misty moonlight haze, never hard tubes
    float ndv = abs(dot(normalize(vNormalView), normalize(vViewDir)));
    float fresnel = pow(smoothstep(0.18, 0.96, ndv), 3.4);
    float vFade = smoothstep(0.0, 0.38, vUv.y) * (1.0 - smoothstep(0.52, 1.0, vUv.y));
    // Gentle misty veil variation instead of stark vertical stripes
    float streak1 = 0.76 + 0.24 * sin(vUv.x * 12.566 + uTime * 0.32 + uSeed * 6.28);
    float streak2 = 0.82 + 0.18 * sin(vUv.x * 25.132 - uTime * 0.24 + uSeed * 11.1);
    float breath = 0.90 + 0.10 * sin(uTime * 0.7 + uSeed * 4.0);

    float alpha = fresnel * vFade * streak1 * streak2 * breath * uOpacity;
    if (alpha < 0.003) discard;
    vec3 col = mix(vec3(0.46, 0.62, 0.96), vec3(0.76, 0.84, 1.00), vUv.y * 0.55);
    gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.16));
  }
`;

const REVEAL_CENTER_X = 0.0;
const REVEAL_CENTER_Z = 2.6;
const REVEAL_DURATION = 4.35;
const START_RADIUS = 5.5;
const END_RADIUS = 62.0;

function createRuneAtlasTexture(): THREE.CanvasTexture {
  const size = 512;
  const cell = size / 4;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  const glyphStrokes: Array<Array<[number, number][]>> = [
    [[[-0.22, -0.32], [0.0, 0.32], [0.22, -0.32]], [[-0.14, 0.0], [0.14, 0.0]]],
    [[[0.0, -0.34], [0.0, 0.34]], [[0.0, -0.30], [0.22, -0.10], [0.0, 0.12]]],
    [[[-0.20, -0.30], [-0.20, 0.30]], [[-0.20, -0.02], [0.20, -0.28]], [[-0.20, 0.02], [0.20, 0.28]]],
    [[[0.0, -0.34], [0.24, 0.0], [0.0, 0.34], [-0.24, 0.0], [0.0, -0.34]], [[0.0, -0.16], [0.0, 0.16]]],
    [[[-0.22, -0.32], [0.22, -0.32], [-0.22, 0.32], [0.22, 0.32]]],
    [[[-0.18, -0.32], [-0.18, 0.32]], [[0.18, -0.32], [0.18, 0.32]], [[-0.18, -0.12], [0.18, 0.12]]],
    [[[0.0, -0.34], [0.0, 0.34]], [[-0.24, -0.10], [0.0, -0.32], [0.24, -0.10]], [[-0.16, 0.16], [0.16, 0.16]]],
    [[[-0.22, -0.26], [0.0, -0.06], [0.22, -0.26]], [[0.0, -0.06], [0.0, 0.34]], [[-0.14, 0.18], [0.14, 0.08]]],
    [[[-0.24, 0.24], [0.0, -0.32], [0.24, 0.24]], [[-0.18, -0.08], [0.18, -0.08]]],
    [[[-0.18, -0.32], [0.16, -0.14], [-0.16, 0.10], [0.20, 0.32]]],
    [[[-0.20, -0.32], [0.20, 0.32]], [[0.20, -0.32], [-0.20, 0.32]], [[0.0, -0.34], [0.0, 0.34]]],
    [[[0.0, -0.34], [0.22, -0.12], [0.22, 0.18], [0.0, 0.34], [-0.20, 0.14]]],
    [[[-0.22, -0.30], [-0.22, 0.30], [0.22, 0.30]], [[-0.02, -0.30], [0.20, -0.06], [-0.02, 0.14]]],
    [[[0.0, -0.34], [0.0, 0.34]], [[-0.24, -0.18], [0.24, 0.18]], [[-0.24, 0.18], [0.24, -0.18]]],
    [[[-0.20, -0.28], [0.20, -0.28]], [[0.0, -0.28], [0.0, 0.32]], [[-0.18, 0.04], [0.18, 0.04]], [[-0.14, 0.32], [0.14, 0.32]]],
    [[[-0.22, 0.0], [0.0, -0.30], [0.22, 0.0], [0.0, 0.30], [-0.22, 0.0]], [[-0.28, 0.0], [0.28, 0.0]]],
  ];

  const drawStrokes = (strokeStyle: string, lineWidth: number, shadowBlur: number) => {
    ctx.save();
    ctx.strokeStyle = strokeStyle;
    ctx.lineWidth = lineWidth;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.shadowColor = strokeStyle;
    ctx.shadowBlur = shadowBlur;

    for (let i = 0; i < 16; i++) {
      const col = i % 4;
      const row = Math.floor(i / 4);
      const cx = (col + 0.5) * cell;
      const cy = (row + 0.5) * cell;
      for (const poly of glyphStrokes[i]) {
        ctx.beginPath();
        for (let k = 0; k < poly.length; k++) {
          const px = cx + poly[k][0] * cell;
          const py = cy + poly[k][1] * cell;
          if (k === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.stroke();
      }
    }
    ctx.restore();
  };

  ctx.globalCompositeOperation = 'lighter';
  drawStrokes('rgb(0, 255, 0)', 9, 16);
  drawStrokes('rgb(255, 0, 0)', 4, 2);

  const tex = new THREE.CanvasTexture(canvas);
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Smooth terrain-conforming sheet with zero noisy peaks so the jagged additive
 * lightning front glides cleanly over stone steps and 3 bridges.
 */
function buildSmoothConformingSheet(
  size: number,
  segments: number,
  surfaceOffsetY: number,
  voidDropY: number
): THREE.BufferGeometry {
  const geo = new THREE.PlaneGeometry(size, size, segments, segments);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position as THREE.BufferAttribute;

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const floorY = sampleRelicArenaFloorY(x, z);
    let y: number;
    if (floorY !== null) {
      y = floorY + surfaceOffsetY;
    } else {
      const radial = Math.hypot(x, z - 10.0);
      const t = Math.min(1, Math.max(0, (radial - 18.0) / 16.0));
      y = THREE.MathUtils.lerp(surfaceOffsetY - 1.2, voidDropY, t * t * (3 - 2 * t));
    }
    pos.setY(i, y);
  }

  // Two light Laplacian smoothing passes eliminate any sharp stair jumps on the additive decal sheet
  const stride = segments + 1;
  const tmpY = new Float32Array(pos.count);
  for (let pass = 0; pass < 2; pass++) {
    for (let iz = 0; iz <= segments; iz++) {
      for (let ix = 0; ix <= segments; ix++) {
        const idx = iz * stride + ix;
        if (ix === 0 || ix === segments || iz === 0 || iz === segments) {
          tmpY[idx] = pos.getY(idx);
          continue;
        }
        tmpY[idx] =
          pos.getY(idx) * 0.4 +
          (pos.getY(idx - 1) + pos.getY(idx + 1) + pos.getY(idx - stride) + pos.getY(idx + stride)) * 0.15;
      }
    }
    for (let i = 0; i < pos.count; i++) {
      pos.setY(i, tmpY[i]);
    }
  }

  pos.needsUpdate = true;
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Summoning-Ruins Cinematic Fog-of-War Reveal VFX:
 * 1. 230 camera-facing volumetric dark-indigo & royal-violet smoke puffs (zero flat-plane creases).
 * 2. Deep abyssal dark-purple swirling cloud sea below the floating island cliffs.
 * 3. Smooth terrain-hugging jagged electric cyan-violet lightning tear front.
 * 4. 56 glowing procedural ancient runes igniting sequentially across the stone plaza & bridges.
 * 5. 240 GPU-driven cyan/magenta embers erupting along the jagged front.
 * 6. Diagonal volumetric silver-blue god rays descending onto the revealed temple ruins.
 */
export class RelicFogReveal {
  public readonly group: THREE.Group;

  private readonly puffMat: THREE.ShaderMaterial;
  private readonly puffMesh: THREE.InstancedMesh;
  private readonly abyssMat: THREE.ShaderMaterial;
  private readonly frontMat: THREE.ShaderMaterial;
  private readonly frontMesh: THREE.Mesh;
  private readonly runeMat: THREE.ShaderMaterial;
  private readonly runeMesh: THREE.InstancedMesh;
  private readonly emberMat: THREE.ShaderMaterial;
  private readonly emberPoints: THREE.Points;
  private readonly godRayMats: THREE.ShaderMaterial[] = [];
  private readonly godRayGroup: THREE.Group;
  private readonly disposables: Array<{ dispose(): void }> = [];

  private active = false;
  private revealElapsed = 0;

  constructor() {
    this.group = new THREE.Group();
    this.group.name = 'RelicFogOfWarReveal';
    this.group.visible = false;

    const centerVec = new THREE.Vector2(REVEAL_CENTER_X, REVEAL_CENTER_Z);

    // 1. Permanent deep dark-violet abyssal cloud sea beneath the floating island cliffs
    const abyssGeo = new THREE.PlaneGeometry(210, 210, 1, 1);
    abyssGeo.rotateX(-Math.PI / 2);
    this.abyssMat = new THREE.ShaderMaterial({
      vertexShader: ABYSS_SEA_VERT,
      fragmentShader: ABYSS_SEA_FRAG,
      uniforms: {
        uTime: { value: 0 },
        uRevealRadius: { value: START_RADIUS },
        uEdgeEnergy: { value: 1.0 },
        uCenter: { value: centerVec },
      },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const abyssMesh = new THREE.Mesh(abyssGeo, this.abyssMat);
    abyssMesh.position.y = -6.2;
    abyssMesh.renderOrder = 1;
    abyssMesh.frustumCulled = false;
    this.group.add(abyssMesh);
    this.disposables.push(abyssGeo, this.abyssMat);

    // 2. Volumetric camera-facing rolling dark-indigo / deep-violet smoke puffs (230 puffs in 1 draw call)
    const puffConfigs: Array<{ x: number; y: number; z: number; size: number; seed: number; isPerimeter: number; purpleBias: number; spin: number }> = [];

    // 2a. Retreating dense mist puffs carpeting the plaza, stairs, and 3 assault bridges (larger & softer)
    const retreatRings = [
      { r: 9.0, count: 14, sizeMin: 7.5, sizeMax: 10.8, yLift: 1.0, purple: 0.18 },
      { r: 14.0, count: 20, sizeMin: 8.8, sizeMax: 12.6, yLift: 1.25, purple: 0.25 },
      { r: 19.5, count: 26, sizeMin: 10.2, sizeMax: 14.5, yLift: 1.45, purple: 0.36 },
      { r: 25.5, count: 32, sizeMin: 11.5, sizeMax: 16.5, yLift: 1.55, purple: 0.50 },
      { r: 32.0, count: 36, sizeMin: 13.0, sizeMax: 18.5, yLift: 1.6, purple: 0.66 },
      { r: 38.5, count: 34, sizeMin: 14.8, sizeMax: 21.0, yLift: 1.35, purple: 0.78 },
    ];
    let pSeq = 0;
    for (const ring of retreatRings) {
      for (let k = 0; k < ring.count; k++) {
        const s1 = ((pSeq * 0.6180339887) % 1);
        const s2 = ((pSeq * 0.7548776662) % 1);
        const s3 = ((pSeq * 0.5698402909) % 1);
        const ang = (k / ring.count) * Math.PI * 2 + (s1 - 0.5) * 0.34;
        const r = ring.r + (s2 - 0.5) * 3.6;
        const x = REVEAL_CENTER_X + Math.cos(ang) * r;
        const z = REVEAL_CENTER_Z + Math.sin(ang) * r;
        const floorY = sampleRelicArenaFloorY(x, z);
        const baseY = floorY !== null ? floorY + ring.yLift * (0.65 + s3 * 0.7) : -2.2 + s3 * 2.2;
        const size = ring.sizeMin + (ring.sizeMax - ring.sizeMin) * s3;
        const spin = ((pSeq % 2 === 0) ? 1 : -1) * (0.06 + s1 * 0.08);
        puffConfigs.push({
          x,
          y: baseY,
          z,
          size,
          seed: s1,
          isPerimeter: 0,
          purpleBias: ring.purple * (0.75 + s2 * 0.45),
          spin,
        });
        pSeq++;
      }
    }

    // 2b. Permanent billowing dark-purple perimeter cloud banks framing the floating island (larger & silkier)
    const perimeterRings = [
      { r: 40.5, count: 32, sizeMin: 17.0, sizeMax: 23.5, yBase: -2.8, purple: 0.68 },
      { r: 51.0, count: 36, sizeMin: 21.0, sizeMax: 28.5, yBase: -3.4, purple: 0.84 },
    ];
    for (const ring of perimeterRings) {
      for (let k = 0; k < ring.count; k++) {
        const s1 = ((pSeq * 0.6180339887) % 1);
        const s2 = ((pSeq * 0.7548776662) % 1);
        const s3 = ((pSeq * 0.5698402909) % 1);
        const ang = (k / ring.count) * Math.PI * 2 + (s1 - 0.5) * 0.25;
        const r = ring.r + (s2 - 0.5) * 4.5;
        const x = REVEAL_CENTER_X + Math.cos(ang) * r;
        const z = REVEAL_CENTER_Z + Math.sin(ang) * r;
        // Skip directly on walkable bridge tips so perimeter smoke frames rather than blocks lanes
        if (isRelicArenaWalkable(x, z)) {
          pSeq++;
          continue;
        }
        const size = ring.sizeMin + (ring.sizeMax - ring.sizeMin) * s3;
        const spin = ((pSeq % 2 === 0) ? 1 : -1) * (0.04 + s1 * 0.06);
        puffConfigs.push({
          x,
          y: ring.yBase + s2 * 2.6,
          z,
          size,
          seed: s1,
          isPerimeter: 1,
          purpleBias: ring.purple * (0.8 + s3 * 0.35),
          spin,
        });
        pSeq++;
      }
    }

    const puffGeo = new THREE.PlaneGeometry(1, 1, 1, 1);
    const puffCount = puffConfigs.length;
    const puffPosAttr = new Float32Array(puffCount * 4);
    const puffMetaAttr = new Float32Array(puffCount * 4);
    const identityMat = new THREE.Matrix4();

    this.puffMat = new THREE.ShaderMaterial({
      vertexShader: PUFF_VERT,
      fragmentShader: PUFF_FRAG,
      uniforms: {
        uTime: { value: 0 },
        uRevealRadius: { value: START_RADIUS },
        uEdgeEnergy: { value: 1.0 },
        uGlobalOpacity: { value: 1.0 },
        uCenter: { value: centerVec },
      },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    this.puffMesh = new THREE.InstancedMesh(puffGeo, this.puffMat, puffCount);
    this.puffMesh.renderOrder = 8;
    this.puffMesh.frustumCulled = false;

    for (let i = 0; i < puffCount; i++) {
      const c = puffConfigs[i];
      this.puffMesh.setMatrixAt(i, identityMat);
      puffPosAttr[i * 4 + 0] = c.x;
      puffPosAttr[i * 4 + 1] = c.y;
      puffPosAttr[i * 4 + 2] = c.z;
      puffPosAttr[i * 4 + 3] = c.size;

      puffMetaAttr[i * 4 + 0] = c.seed;
      puffMetaAttr[i * 4 + 1] = c.isPerimeter;
      puffMetaAttr[i * 4 + 2] = c.purpleBias;
      puffMetaAttr[i * 4 + 3] = c.spin;
    }
    this.puffMesh.instanceMatrix.needsUpdate = true;
    puffGeo.setAttribute('aPuffPos', new THREE.InstancedBufferAttribute(puffPosAttr, 4));
    puffGeo.setAttribute('aPuffMeta', new THREE.InstancedBufferAttribute(puffMetaAttr, 4));
    this.group.add(this.puffMesh);
    this.disposables.push(puffGeo, this.puffMat);

    // 3. Smooth terrain-conforming jagged electric cyan-violet tear front
    const frontGeo = buildSmoothConformingSheet(150, 64, 0.22, -2.0);
    this.frontMat = new THREE.ShaderMaterial({
      vertexShader: ELECTRIC_FRONT_VERT,
      fragmentShader: ELECTRIC_FRONT_FRAG,
      uniforms: {
        uTime: { value: 0 },
        uRevealRadius: { value: START_RADIUS },
        uOpacity: { value: 0 },
        uCenter: { value: centerVec },
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    this.frontMesh = new THREE.Mesh(frontGeo, this.frontMat);
    this.frontMesh.renderOrder = 10;
    this.frontMesh.frustumCulled = false;
    this.group.add(this.frontMesh);
    this.disposables.push(frontGeo, this.frontMat);

    // 4. Crisp glowing ancient runes along the stone walkways & mist edge (starts outside player feet)
    const runeAtlas = createRuneAtlasTexture();
    const runeGeo = new THREE.PlaneGeometry(1.22, 1.22, 1, 1);
    runeGeo.rotateX(-Math.PI / 2);

    const runeCount = 56;
    const runeData = new Float32Array(runeCount * 4);
    const dummy = new THREE.Object3D();

    this.runeMat = new THREE.ShaderMaterial({
      vertexShader: RUNE_VERT,
      fragmentShader: RUNE_FRAG,
      uniforms: {
        uAtlas: { value: runeAtlas },
        uTime: { value: 0 },
        uRevealRadius: { value: START_RADIUS },
        uGlobalOpacity: { value: 0 },
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    this.runeMesh = new THREE.InstancedMesh(runeGeo, this.runeMat, runeCount);
    this.runeMesh.renderOrder = 11;
    this.runeMesh.frustumCulled = false;

    const ringRadii = [11.5, 16.5, 22.0, 28.0, 34.5];
    let rIdxOut = 0;
    for (let ri = 0; ri < ringRadii.length && rIdxOut < runeCount; ri++) {
      const baseR = ringRadii[ri];
      const perRing = ri === 0 ? 9 : ri === 1 ? 11 : 12;
      for (let k = 0; k < perRing && rIdxOut < runeCount; k++) {
        const seed = rIdxOut * 1.6180339;
        const ang = (k / perRing) * Math.PI * 2 + ri * 0.41 + Math.sin(seed * 7.1) * 0.14;
        const r = baseR + Math.cos(seed * 5.3) * 1.3;
        const rx = REVEAL_CENTER_X + Math.cos(ang) * r;
        const rz = REVEAL_CENTER_Z + Math.sin(ang) * r;
        const sampledY = sampleRelicArenaFloorY(rx, rz);
        const scale = 0.85 + ((rIdxOut * 13) % 8) * 0.05;

        const tiltX = (rIdxOut % 2 === 0) ? 0.0 : -0.46;
        const floatY = (rIdxOut % 2 === 0) ? 0.14 : 0.52;
        dummy.position.set(rx, (sampledY !== null ? sampledY : -1.6) + floatY, rz);
        dummy.rotation.set(tiltX, -ang + Math.PI * 0.5, 0);
        dummy.scale.setScalar(scale);
        dummy.updateMatrix();
        this.runeMesh.setMatrixAt(rIdxOut, dummy.matrix);

        runeData[rIdxOut * 4 + 0] = r;
        runeData[rIdxOut * 4 + 1] = ang;
        runeData[rIdxOut * 4 + 2] = rIdxOut % 16;
        runeData[rIdxOut * 4 + 3] = (rIdxOut % 3 === 0) ? 0.12 : (rIdxOut % 3 === 1 ? 0.88 : 0.48);
        rIdxOut++;
      }
    }
    this.runeMesh.instanceMatrix.needsUpdate = true;
    runeGeo.setAttribute('aRuneData', new THREE.InstancedBufferAttribute(runeData, 4));
    this.group.add(this.runeMesh);
    this.disposables.push(runeAtlas, runeGeo, this.runeMat);

    // 5. GPU-driven cyan/violet sparks rising from the jagged tear front
    const emberCount = 320;
    const emberPos = new Float32Array(emberCount * 3);
    const emberSeeds = new Float32Array(emberCount * 4);
    for (let i = 0; i < emberCount; i++) {
      const h1 = (i * 0.6180339887) % 1;
      const h2 = (i * 0.7548776662) % 1;
      const h3 = (i * 0.5698402909) % 1;
      emberSeeds[i * 4 + 0] = h1 * Math.PI * 2;
      emberSeeds[i * 4 + 1] = h2;
      emberSeeds[i * 4 + 2] = (h3 - 0.5) * 4.2;
      emberSeeds[i * 4 + 3] = (i + 1) / emberCount;
    }
    const emberGeo = new THREE.BufferGeometry();
    emberGeo.setAttribute('position', new THREE.BufferAttribute(emberPos, 3));
    emberGeo.setAttribute('aSeed', new THREE.BufferAttribute(emberSeeds, 4));
    this.emberMat = new THREE.ShaderMaterial({
      vertexShader: EMBER_VERT,
      fragmentShader: EMBER_FRAG,
      uniforms: {
        uTime: { value: 0 },
        uRevealRadius: { value: START_RADIUS },
        uOpacity: { value: 0 },
        uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
        uCenter: { value: centerVec },
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.emberPoints = new THREE.Points(emberGeo, this.emberMat);
    this.emberPoints.renderOrder = 12;
    this.emberPoints.frustumCulled = false;
    this.group.add(this.emberPoints);
    this.disposables.push(emberGeo, this.emberMat);

    // 6. Subtle asymmetric volumetric silver-blue god rays slanting from upper right like reference
    this.godRayGroup = new THREE.Group();
    const rayConfigs = [
      { x: 10.5, y: 11.0, z: 18.5, topR: 2.2, botR: 7.2, h: 32, rz: 0.44, rx: -0.22, seed: 0.17 },
      { x: 16.0, y: 10.5, z: 23.5, topR: 1.8, botR: 6.2, h: 30, rz: 0.46, rx: -0.20, seed: 0.53 },
    ];
    for (const rc of rayConfigs) {
      const rayGeo = new THREE.CylinderGeometry(rc.topR, rc.botR, rc.h, 20, 1, true);
      const rayMat = new THREE.ShaderMaterial({
        vertexShader: GOD_RAY_VERT,
        fragmentShader: GOD_RAY_FRAG,
        uniforms: {
          uTime: { value: 0 },
          uOpacity: { value: 0 },
          uSeed: { value: rc.seed },
        },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      });
      const rayMesh = new THREE.Mesh(rayGeo, rayMat);
      rayMesh.position.set(rc.x, rc.y, rc.z);
      rayMesh.rotation.set(rc.rx, 0, rc.rz);
      rayMesh.renderOrder = 13;
      rayMesh.frustumCulled = false;
      this.godRayGroup.add(rayMesh);
      this.godRayMats.push(rayMat);
      this.disposables.push(rayGeo, rayMat);
    }
    this.group.add(this.godRayGroup);
  }

  public triggerReveal(): void {
    this.active = true;
    this.revealElapsed = 0;
    this.group.visible = true;
    this.applyUniforms(0);
  }

  public hide(): void {
    this.active = false;
    this.group.visible = false;
  }

  public getRevealProgress(): number {
    if (!this.active) return 1;
    const t = Math.min(1, this.revealElapsed / REVEAL_DURATION);
    const shifted = Math.max(0, (t - 0.04) / 0.96);
    // Silky smoothstep-blended ease-out for gentle tidal mist retreat
    const smooth = shifted * shifted * (3 - 2 * shifted);
    const easeOut = 1 - Math.pow(1 - shifted, 2.0);
    return smooth * 0.55 + easeOut * 0.45;
  }

  public update(dt: number, elapsed: number): void {
    if (!this.active) return;
    this.revealElapsed += Math.min(dt, 0.08);
    this.applyUniforms(elapsed);
  }

  private applyUniforms(elapsed: number): void {
    const p = this.getRevealProgress();
    const radius = START_RADIUS + (END_RADIUS - START_RADIUS) * p;

    const fadeIn = Math.min(1, this.revealElapsed / 0.22);
    const frontFadeOut = 1 - Math.max(0, (p - 0.74) / 0.26);
    const edgeEnergy = fadeIn * frontFadeOut;

    this.abyssMat.uniforms.uTime.value = elapsed;
    this.abyssMat.uniforms.uRevealRadius.value = radius;
    this.abyssMat.uniforms.uEdgeEnergy.value = edgeEnergy;

    this.puffMat.uniforms.uTime.value = elapsed;
    this.puffMat.uniforms.uRevealRadius.value = radius;
    this.puffMat.uniforms.uEdgeEnergy.value = edgeEnergy;
    this.puffMat.uniforms.uGlobalOpacity.value = 1.0;

    this.frontMat.uniforms.uTime.value = elapsed;
    this.frontMat.uniforms.uRevealRadius.value = radius;
    this.frontMat.uniforms.uOpacity.value = edgeEnergy * 0.96;
    this.frontMesh.visible = edgeEnergy > 0.01;

    const runeOpacity = fadeIn * (1 - Math.max(0, (p - 0.84) / 0.16));
    this.runeMat.uniforms.uTime.value = elapsed;
    this.runeMat.uniforms.uRevealRadius.value = radius;
    this.runeMat.uniforms.uGlobalOpacity.value = runeOpacity;
    this.runeMesh.visible = runeOpacity > 0.01;

    this.emberMat.uniforms.uTime.value = elapsed;
    this.emberMat.uniforms.uRevealRadius.value = radius;
    this.emberMat.uniforms.uOpacity.value = edgeEnergy * 0.92;
    this.emberPoints.visible = edgeEnergy > 0.01;

    const rayEmergence = Math.max(0, Math.min(1, (p - 0.20) / 0.48));
    const raySettle = 1 - Math.max(0, (p - 0.78) / 0.22) * 0.35;
    const rayOpacity = rayEmergence * raySettle * 0.14;
    this.godRayGroup.visible = rayOpacity > 0.004;
    for (let i = 0; i < this.godRayMats.length; i++) {
      this.godRayMats[i].uniforms.uTime.value = elapsed;
      this.godRayMats[i].uniforms.uOpacity.value = rayOpacity;
    }
  }

  public dispose(): void {
    this.group.parent?.remove(this.group);
    for (let i = 0; i < this.disposables.length; i++) {
      this.disposables[i].dispose();
    }
    this.disposables.length = 0;
  }
}
