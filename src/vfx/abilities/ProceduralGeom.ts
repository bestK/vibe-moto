import * as THREE from 'three';

const TAU = Math.PI * 2;

export function clamp(x: number, min: number, max: number): number {
  return x < min ? min : x > max ? max : x;
}

export function saturate(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = saturate((x - edge0) / Math.max(edge1 - edge0, 1e-6));
  return t * t * (3 - 2 * t);
}

export function hash11(p: number): number {
  let x = p * 0.1031;
  x = x - Math.floor(x);
  x *= x + 33.33;
  x *= x + x;
  return x - Math.floor(x);
}

export function easeOutCubic(t: number): number {
  const u = 1 - saturate(t);
  return 1 - u * u * u;
}

export function easeOutQuad(t: number): number {
  const u = 1 - saturate(t);
  return 1 - u * u;
}

export function easeInQuad(t: number): number {
  const u = saturate(t);
  return u * u;
}

export function easeOutBack(t: number, overshoot = 1.70158): number {
  const u = saturate(t) - 1;
  return 1 + (overshoot + 1) * u * u * u + overshoot * u * u;
}

export interface CrystalGeometryOptions {
  seed?: number;
  sides?: number;
  taper?: number;
  roughness?: number;
  bend?: number;
}

const CRYSTAL_RING_HEIGHTS = [0, 0.22, 0.5, 0.75, 0.92];

function crystalProfileRadius(t: number, taper: number): number {
  return taper + (1 - taper) * Math.pow(1 - t, 1.15);
}

/**
 * Hexagonal (or N-sided) tapered, faceted, slightly bent ice crystal prism.
 * Unit space: base ring on y = 0 with radius ~0.5, chipped apex at y = 1.
 * Non-indexed with flat per-face normals.
 */
export function createCrystalGeometry(options: CrystalGeometryOptions = {}): THREE.BufferGeometry {
  const {
    seed = 1,
    sides = 6,
    taper = 0.13,
    roughness = 0.28,
    bend = 0.22,
  } = options;

  const facets = Math.max(3, Math.round(sides));
  const tipRadius = clamp(taper, 0.01, 0.9);

  const bendAngle = hash11(seed * 1.77) * TAU;
  const bendX = Math.cos(bendAngle);
  const bendZ = Math.sin(bendAngle);
  const axisOffset = (t: number) => bend * 0.5 * Math.pow(t, 1.6);

  const angles: number[] = [];
  for (let i = 0; i < facets; i++) {
    const jitter = (hash11(seed * 3.13 + i * 7.7) - 0.5) * (TAU / facets) * 0.55 * roughness * 3;
    angles.push((i / facets) * TAU + jitter);
  }

  const rings: [number, number, number][][] = CRYSTAL_RING_HEIGHTS.map((t, ringIndex) => {
    const baseR = crystalProfileRadius(t, tipRadius) * 0.5;
    const drift = axisOffset(t);
    const y = t + (hash11(seed * 5.9 + ringIndex * 2.3) - 0.5) * 0.06 * roughness * (t > 0 ? 1 : 0);

    return angles.map((angle, i) => {
      const wobble =
        1 +
        (hash11(seed * 11.1 + ringIndex * 13.7 + i * 3.9) - 0.5) *
          roughness *
          1.3 *
          (0.35 + 0.65 * t);
      const r = Math.max(0.002, baseR * wobble);
      return [Math.cos(angle) * r + bendX * drift, y, Math.sin(angle) * r + bendZ * drift];
    });
  });

  const apexDrift = axisOffset(1);
  const apex: [number, number, number] = [
    bendX * apexDrift + (hash11(seed * 17.3) - 0.5) * 0.09 * roughness,
    1,
    bendZ * apexDrift + (hash11(seed * 19.7) - 0.5) * 0.09 * roughness,
  ];
  const floorCentre: [number, number, number] = [0, 0, 0];

  const positions: number[] = [];
  const push = (p: [number, number, number]) => {
    positions.push(p[0], p[1], p[2]);
  };

  for (let ring = 0; ring < rings.length - 1; ring++) {
    const lower = rings[ring];
    const upper = rings[ring + 1];
    for (let i = 0; i < facets; i++) {
      const j = (i + 1) % facets;
      push(lower[i]);
      push(lower[j]);
      push(upper[i]);
      push(lower[j]);
      push(upper[j]);
      push(upper[i]);
    }
  }

  const top = rings[rings.length - 1];
  const base = rings[0];
  for (let i = 0; i < facets; i++) {
    const j = (i + 1) % facets;
    push(top[i]);
    push(top[j]);
    push(apex);
    push(floorCentre);
    push(base[j]);
    push(base[i]);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}

function lattice3(ix: number, iy: number, iz: number, seed: number): number {
  return hash11(ix * 127.1 + iy * 311.7 + iz * 74.7 + seed * 19.19);
}

function valueNoise3(x: number, y: number, z: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fy = y - iy;
  const fz = z - iz;

  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const uz = fz * fz * (3 - 2 * fz);

  const c000 = lattice3(ix, iy, iz, seed);
  const c100 = lattice3(ix + 1, iy, iz, seed);
  const c010 = lattice3(ix, iy + 1, iz, seed);
  const c110 = lattice3(ix + 1, iy + 1, iz, seed);
  const c001 = lattice3(ix, iy, iz + 1, seed);
  const c101 = lattice3(ix + 1, iy, iz + 1, seed);
  const c011 = lattice3(ix, iy + 1, iz + 1, seed);
  const c111 = lattice3(ix + 1, iy + 1, iz + 1, seed);

  const x00 = c000 + (c100 - c000) * ux;
  const x10 = c010 + (c110 - c010) * ux;
  const x01 = c001 + (c101 - c001) * ux;
  const x11 = c011 + (c111 - c011) * ux;

  const y0 = x00 + (x10 - x00) * uy;
  const y1 = x01 + (x11 - x01) * uy;

  return y0 + (y1 - y0) * uz;
}

function fbmValue3(x: number, y: number, z: number, seed: number, octaves: number): number {
  let value = 0;
  let amplitude = 0.5;
  let frequency = 1;
  for (let i = 0; i < octaves; i++) {
    value += amplitude * (valueNoise3(x * frequency, y * frequency, z * frequency, seed + i * 7.7) * 2 - 1);
    frequency *= 2.03;
    amplitude *= 0.5;
  }
  return value;
}

export interface MeteorGeometryOptions {
  seed?: number;
  detail?: number;
  lumpiness?: number;
  noiseScale?: number;
  roughness?: number;
  cuts?: number;
  cutDepth?: number;
  craters?: number;
  craterDepth?: number;
  craterSize?: number;
}

/**
 * Fractured, cratered meteor rock in unit space (radius ~1).
 * Combines 3D value-noise lumps, crater bowls with raised rims, and planar fracture cuts.
 * Non-indexed with flat per-face normals.
 */
export function createMeteorGeometry(options: MeteorGeometryOptions = {}): THREE.BufferGeometry {
  const {
    seed = 1,
    detail = 2,
    lumpiness = 0.26,
    noiseScale = 1.5,
    roughness = 0.16,
    cuts = 7,
    cutDepth = 0.2,
    craters = 5,
    craterDepth = 0.18,
    craterSize = 0.5,
  } = options;

  const raw = new THREE.IcosahedronGeometry(1, clamp(Math.round(detail), 0, 3));
  const geometry = raw.index ? raw.toNonIndexed() : raw;
  const posAttr = geometry.attributes.position as THREE.BufferAttribute;
  const array = posAttr.array as Float32Array;

  const randomDir = (a: number, b: number) => {
    const phi = Math.acos(2 * hash11(a) - 1);
    const theta = hash11(b) * TAU;
    const sinPhi = Math.sin(phi);
    return { x: sinPhi * Math.cos(theta), y: Math.cos(phi), z: sinPhi * Math.sin(theta) };
  };

  const planes: { x: number; y: number; z: number; offset: number }[] = [];
  for (let i = 0; i < Math.max(0, Math.round(cuts)); i++) {
    const d = randomDir(seed * 2.3 + i * 9.1, seed * 5.7 + i * 4.3);
    planes.push({
      ...d,
      offset: 1 - cutDepth * (0.35 + 0.9 * hash11(seed * 13.1 + i * 6.7)),
    });
  }

  const bowls: { x: number; y: number; z: number; radius: number; depth: number }[] = [];
  for (let i = 0; i < Math.max(0, Math.round(craters)); i++) {
    const d = randomDir(seed * 3.1 + i * 12.9, seed * 7.7 + i * 5.3);
    bowls.push({
      ...d,
      radius: Math.max(0.08, craterSize * (0.45 + 0.8 * hash11(seed * 11.3 + i * 3.7))),
      depth: craterDepth * (0.5 + hash11(seed * 17.9 + i * 2.1)),
    });
  }

  for (let i = 0; i < array.length; i += 3) {
    const x = array[i];
    const y = array[i + 1];
    const z = array[i + 2];

    let radius = 1;
    radius += fbmValue3(x * noiseScale, y * noiseScale, z * noiseScale, seed, 3) * lumpiness;
    radius +=
      fbmValue3(x * noiseScale * 4.3, y * noiseScale * 4.3, z * noiseScale * 4.3, seed + 31.7, 2) *
      roughness *
      0.5;

    for (let b = 0; b < bowls.length; b++) {
      const bowl = bowls[b];
      const angle = Math.acos(clamp(x * bowl.x + y * bowl.y + z * bowl.z, -1, 1));
      const q = angle / bowl.radius;
      if (q >= 1.4) continue;
      radius -= bowl.depth * Math.max(0, 1 - q * q);
      radius += bowl.depth * 0.5 * smoothstep(0.72, 1.0, q) * (1 - smoothstep(1.0, 1.4, q));
    }

    radius = Math.max(0.35, radius);
    let px = x * radius;
    let py = y * radius;
    let pz = z * radius;

    for (let p = 0; p < planes.length; p++) {
      const plane = planes[p];
      const along = px * plane.x + py * plane.y + pz * plane.z;
      const over = along - plane.offset;
      if (over <= 0) continue;
      px -= plane.x * over;
      py -= plane.y * over;
      pz -= plane.z * over;
    }

    array[i] = px;
    array[i + 1] = py;
    array[i + 2] = pz;
  }

  posAttr.needsUpdate = true;
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}

/**
 * Parameter-space camera-facing ribbon strip for instanced lightning filaments & energy whips.
 * Vertex `position = (t, side, 0)` with `t` in [0, 1], `side` in {-1, +1}.
 * Instanced attribute `aStrand` carries strand index 0..strands-1.
 */
export function createRibbonGeometry(nodes = 72, strands = 24): THREE.InstancedBufferGeometry {
  const steps = Math.max(2, Math.round(nodes));
  const count = Math.max(1, Math.round(strands));

  const positions = new Float32Array(steps * 2 * 3);
  for (let i = 0; i < steps; i++) {
    const t = i / (steps - 1);
    const o = i * 6;
    positions[o + 0] = t;
    positions[o + 1] = -1;
    positions[o + 2] = 0;
    positions[o + 3] = t;
    positions[o + 4] = 1;
    positions[o + 5] = 0;
  }

  const indices = new Uint16Array((steps - 1) * 6);
  for (let i = 0; i < steps - 1; i++) {
    const a = i * 2;
    const o = i * 6;
    indices[o + 0] = a;
    indices[o + 1] = a + 1;
    indices[o + 2] = a + 2;
    indices[o + 3] = a + 1;
    indices[o + 4] = a + 3;
    indices[o + 5] = a + 2;
  }

  const strandIndex = new Float32Array(count);
  for (let i = 0; i < count; i++) strandIndex[i] = i;

  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aStrand', new THREE.InstancedBufferAttribute(strandIndex, 1));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  geometry.instanceCount = count;
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e4);
  return geometry;
}

/**
 * Parametric beam tube in parameter space: `position = (t, a, 0)` where
 * `t` runs 0..1 along the beam and `a` runs 0..1 around the circumference
 * with a duplicated seam column for clean noise wrapping.
 */
export function createBeamTubeGeometry(nodes = 80, sides = 24): THREE.BufferGeometry {
  const steps = Math.max(2, Math.round(nodes));
  const facets = Math.max(3, Math.round(sides));
  const columns = facets + 1;

  const positions = new Float32Array(steps * columns * 3);
  let v = 0;
  for (let i = 0; i < steps; i++) {
    const t = i / (steps - 1);
    for (let j = 0; j < columns; j++) {
      positions[v++] = t;
      positions[v++] = j / facets;
      positions[v++] = 0;
    }
  }

  const indices = new Uint16Array((steps - 1) * facets * 6);
  let k = 0;
  for (let i = 0; i < steps - 1; i++) {
    for (let j = 0; j < facets; j++) {
      const a = i * columns + j;
      const b = a + columns;
      indices[k++] = a;
      indices[k++] = b;
      indices[k++] = a + 1;
      indices[k++] = b;
      indices[k++] = b + 1;
      indices[k++] = a + 1;
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e4);
  return geometry;
}

/**
 * Instanced shockwave ring disc annulus in parameter space:
 * `position = (band, a, 0)` where `band` is 0 (inner edge) or 1 (outer edge),
 * `a` runs 0..1 around the circle, and `aRing` carries instance index 0..rings-1.
 */
export function createRingDiscGeometry(rings = 10, segments = 44): THREE.InstancedBufferGeometry {
  const count = Math.max(1, Math.round(rings));
  const facets = Math.max(6, Math.round(segments));
  const columns = facets + 1;

  const positions = new Float32Array(2 * columns * 3);
  let v = 0;
  for (let band = 0; band < 2; band++) {
    for (let j = 0; j < columns; j++) {
      positions[v++] = band;
      positions[v++] = j / facets;
      positions[v++] = 0;
    }
  }

  const indices = new Uint16Array(facets * 6);
  let k = 0;
  for (let j = 0; j < facets; j++) {
    const a = j;
    const b = columns + j;
    indices[k++] = a;
    indices[k++] = b;
    indices[k++] = a + 1;
    indices[k++] = b;
    indices[k++] = b + 1;
    indices[k++] = a + 1;
  }

  const ringIndex = new Float32Array(count);
  for (let i = 0; i < count; i++) ringIndex[i] = i;

  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aRing', new THREE.InstancedBufferAttribute(ringIndex, 1));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  geometry.instanceCount = count;
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e4);
  return geometry;
}

/**
 * Instanced helical ribbon strip in parameter space for spiraling beam coils.
 * Vertex `position = (t, side, 0)` with `t` in [0, 1], `side` in {-1, +1}.
 * Instanced attributes `aStrand` (0..strands-1) and `aPhase` (0..1 around helix).
 */
export function createHelixRibbonGeometry(nodes = 112, strands = 6): THREE.InstancedBufferGeometry {
  const geometry = createRibbonGeometry(nodes, strands);
  const count = Math.max(1, Math.round(strands));
  const phases = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    phases[i] = i / count;
  }
  geometry.setAttribute('aPhase', new THREE.InstancedBufferAttribute(phases, 1));
  return geometry;
}
