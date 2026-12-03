import * as THREE from 'three';
import {
  CURB_WIDTH,
  ROAD_HALF_WIDTH,
  RoadFrame,
  openWorldGroundY,
  sampleRoadFrame,
  worldAbsToLocal,
} from '../RoadMath';

export type CameraMode = 0 | 1 | 2; // 0: Arcade Chase, 1: Low Aggressive, 2: First-Person Hood
export type VisualStyle = 'hq' | 'pixel'; // 'hq': Blender Stylized PBR, 'pixel': Classic Retro Pixel

// Progressive road LOD slices: 12m rear (-144m..-36m) for 360-deg open-world turning, 3m near (-24m..+108m), 6m far (+114m..+324m)
export const ROAD_SLICE_SNAP = 12.0;
export const ROAD_SLICE_OFFSETS: Float32Array = (() => {
  const offs: number[] = [];
  for (let d = -144; d <= -36; d += 12) offs.push(d);
  for (let d = -24; d <= 108; d += 3) offs.push(d);
  for (let d = 114; d <= 324; d += 6) offs.push(d);
  return new Float32Array(offs);
})();
export const ROAD_SLICES = ROAD_SLICE_OFFSETS.length; // 91 slices (full 360-deg open-world visibility)
export const MAX_PARTICLES = 120;
export const MAX_WEATHER_DROPS = 220;

export interface QualityProfile {
  dprDesktop: number;
  dprMobile: number;
  roadSlices: number;
  propRange: number;
  maxFogFar: number;
  maxWeatherDrops: number;
  maxParticles: number;
}

export const QUALITY_PROFILES: readonly QualityProfile[] = [
  // Tier 0: Power-saving mode (bypasses composer & trims effects while preserving crisp HiDPI)
  {
    dprDesktop: 1.35,
    dprMobile: 1.75,
    roadSlices: 72, // 216m ahead + 144m behind
    propRange: 196,
    maxFogFar: 210,
    maxWeatherDrops: 64,
    maxParticles: 48,
  },
  // Tier 1: Balanced mode for laptops & mobile devices (native crisp 2x Retina on phones)
  {
    dprDesktop: 1.75,
    dprMobile: 2.0,
    roadSlices: 80, // 264m ahead + 144m behind
    propRange: 242,
    maxFogFar: 278,
    maxWeatherDrops: 120,
    maxParticles: 76,
  },
  // Tier 2: Crisp HD mode for fast machines & high-DPI mobile
  {
    dprDesktop: 2.0,
    dprMobile: 2.0,
    roadSlices: ROAD_SLICES, // 324m ahead + 144m behind
    propRange: 295,
    maxFogFar: 425,
    maxWeatherDrops: MAX_WEATHER_DROPS,
    maxParticles: MAX_PARTICLES,
  },
];

export interface BoxPartSpec {
  w: number;
  h: number;
  d: number;
  x: number;
  y: number;
  z: number;
  colorHex?: number;
}

export function mergeBoxGeometries(parts: readonly BoxPartSpec[], withVertexColors = false): THREE.BufferGeometry {
  const boxVerts = 24;
  const boxIndices = 36;
  const totalVerts = parts.length * boxVerts;
  const totalIndices = parts.length * boxIndices;

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);
  const colors = withVertexColors ? new Float32Array(totalVerts * 3) : null;
  const indices = new Uint16Array(totalIndices);
  const tmpColor = new THREE.Color();

  for (let p = 0; p < parts.length; p++) {
    const part = parts[p];
    const g = new THREE.BoxGeometry(part.w, part.h, part.d);
    g.translate(part.x, part.y, part.z);

    const posArr = g.attributes.position.array as Float32Array;
    const normArr = g.attributes.normal.array as Float32Array;
    const uvArr = g.attributes.uv.array as Float32Array;
    const idxArr = g.index!.array;

    const vOff = p * boxVerts;
    positions.set(posArr, vOff * 3);
    normals.set(normArr, vOff * 3);
    uvs.set(uvArr, vOff * 2);

    if (colors) {
      tmpColor.setHex(part.colorHex ?? 0xffffff);
      for (let v = 0; v < boxVerts; v++) {
        const ci = (vOff + v) * 3;
        colors[ci] = tmpColor.r;
        colors[ci + 1] = tmpColor.g;
        colors[ci + 2] = tmpColor.b;
      }
    }

    const iOff = p * boxIndices;
    for (let k = 0; k < boxIndices; k++) {
      indices[iOff + k] = idxArr[k] + vOff;
    }

    g.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  merged.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  if (colors) {
    merged.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  }
  merged.setIndex(new THREE.BufferAttribute(indices, 1));
  return merged;
}

export function createRoadFrameScratch(): RoadFrame {
  return {
    x: 0,
    y: 0,
    z: 0,
    tx: 0,
    ty: 0,
    tz: -1,
    rx: 1,
    ry: 0,
    rz: 0,
    ux: 0,
    uy: 1,
    uz: 0,
    curvature: 0,
    tangentLen: 1,
    bank: 0,
  };
}

export function makeInstanced(
  scene: THREE.Scene,
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  count: number
): THREE.InstancedMesh {
  const inst = new THREE.InstancedMesh(geo, mat, count);
  inst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  inst.frustumCulled = false;
  inst.count = 0;
  scene.add(inst);
  return inst;
}

// Module-level reusable scratch math objects for zero-allocation road basis calculations
const _basisR = new THREE.Vector3();
const _basisU = new THREE.Vector3();
const _basisB = new THREE.Vector3();
const _basisM4 = new THREE.Matrix4();

export function setRoadBasisQuaternion(f: RoadFrame, outQ: THREE.Quaternion): void {
  _basisR.set(f.rx, f.ry, f.rz);
  _basisU.set(f.ux, f.uy, f.uz);
  _basisB.set(-f.tx, -f.ty, -f.tz);
  _basisM4.makeBasis(_basisR, _basisU, _basisB);
  outQ.setFromRotationMatrix(_basisM4);
}

/**
 * Samples the minimum terrain height across a circular prop footprint so boulders and tree trunks
 * sit firmly embedded into hillside slopes without downhill corners ever floating.
 */
export function sampleAnchoredGroundY(wx: number, ws: number, radius: number): { minY: number; drop: number } {
  const c = openWorldGroundY(wx, ws);
  const a = openWorldGroundY(wx - radius, ws);
  const b = openWorldGroundY(wx + radius, ws);
  const d = openWorldGroundY(wx, ws - radius);
  const e = openWorldGroundY(wx, ws + radius);
  const minY = Math.min(c, a, b, d, e);
  const maxY = Math.max(c, a, b, d, e);
  return { minY, drop: maxY - minY };
}

/**
 * Grounds an item entity (police interceptor, hazard, bomb/warning ring) seamlessly onto either
 * the banked highway surface or the open-world meadow/hillside (`openWorldGroundY`), with a
 * slope-conformed basis so off-road interceptors & hazards never hover on curves or hills.
 */
export function placeItemOnSurface(
  s: number,
  relX: number,
  heightAboveGround: number,
  originS: number,
  originX: number,
  originY: number,
  outPos: THREE.Vector3,
  outQuat: THREE.Quaternion,
  f: RoadFrame,
  yaw?: number
): void {
  sampleRoadFrame(s, f);
  const wx = f.x + relX;
  const groundY = openWorldGroundY(wx, s);
  worldAbsToLocal(wx, groundY + heightAboveGround, s, originS, originX, originY, outPos);

  if (Math.abs(relX) <= ROAD_HALF_WIDTH + CURB_WIDTH) {
    if (yaw === undefined) {
      setRoadBasisQuaternion(f, outQuat);
      return;
    }
    _basisU.set(f.ux, f.uy, f.uz);
  } else {
    const eps = 0.85;
    const dYdX = (openWorldGroundY(wx + eps, s) - openWorldGroundY(wx - eps, s)) / (2 * eps);
    const dYdZ = -(openWorldGroundY(wx, s + eps) - openWorldGroundY(wx, s - eps)) / (2 * eps);
    _basisU.set(-dYdX, 1, -dYdZ).normalize();
  }

  if (yaw === undefined) _basisB.set(-f.tx, 0, -f.tz);
  else _basisB.set(Math.sin(yaw), 0, Math.cos(yaw));
  if (_basisB.lengthSq() < 1e-6) {
    _basisB.set(0, 0, 1);
  } else {
    _basisB.normalize();
  }
  _basisR.crossVectors(_basisU, _basisB);
  if (_basisR.lengthSq() < 1e-6) {
    _basisR.set(1, 0, 0);
  } else {
    _basisR.normalize();
  }
  _basisB.crossVectors(_basisR, _basisU).normalize();
  _basisM4.makeBasis(_basisR, _basisU, _basisB);
  outQuat.setFromRotationMatrix(_basisM4);
}
