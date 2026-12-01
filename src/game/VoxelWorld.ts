import * as THREE from 'three';
import type { HqAssetBank } from './HqAssets';
import { canvasToDataTexture } from './CanvasTextureUtils';
import { getRealPbrBank } from './PbrAssets';
import { createZeldaToonMaterial } from './ZeldaToon';
import {
  TRACK_LENGTH,
  openWorldGroundY,
  roadX,
  signedTrackDelta,
  wrapTrackS,
} from './RoadMath';

export type BlockType = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10;

export interface BlockSpec {
  id: BlockType;
  code: string;
  zhName: string;
  enName: string;
  particleHex: number;
  transparent?: boolean;
  emissive?: boolean;
  /** Structural durability (HP) against vehicle impacts; Infinity for indestructible surfaces (asphalt). */
  maxHp: number;
  /** Minimum impact force (mass * speed) required to crack/damage this material. */
  minImpactForce: number;
  /** Multiplier applied to vehicle speed when smashing cleanly through this block (0..1). */
  breakSpeedRetention: number;
  /** Whether vehicles can drive/climb smoothly over this block without breaking it. */
  isRamp?: boolean;
  /** Whether this material is brittle/shatters dramatically on break (glass, neon, leaves). */
  brittle?: boolean;
}

export interface VoxelDamageResult {
  hit: boolean;
  destroyed: boolean;
  type: BlockType | null;
  remainingHp: number;
  maxHp: number;
  damageApplied: number;
  spec: BlockSpec | null;
}

export interface VoxelVehicleImpact {
  gx: number;
  gy: number;
  gz: number;
  type: BlockType;
  destroyed: boolean;
  remainingHp: number;
  maxHp: number;
  impactForce: number;
  source: 'player' | 'bot' | 'traffic';
  vehicleSpeed: number;
}

export const BLOCK_SPECS: readonly BlockSpec[] = [
  {
    id: 1,
    code: 'GRASS',
    zhName: '草方块',
    enName: 'GRASS',
    particleHex: 0x5ab552,
    maxHp: 42,
    minImpactForce: 10,
    breakSpeedRetention: 0.80,
  },
  {
    id: 2,
    code: 'STONE',
    zhName: '圆石',
    enName: 'STONE',
    particleHex: 0x8b95a5,
    maxHp: 230,
    minImpactForce: 22,
    breakSpeedRetention: 0.36,
  },
  {
    id: 3,
    code: 'WOOD',
    zhName: '木板',
    enName: 'PLANKS',
    particleHex: 0xc89252,
    maxHp: 72,
    minImpactForce: 14,
    breakSpeedRetention: 0.72,
  },
  {
    id: 4,
    code: 'BRICK',
    zhName: '红砖',
    enName: 'BRICK',
    particleHex: 0xc2543e,
    maxHp: 165,
    minImpactForce: 18,
    breakSpeedRetention: 0.45,
  },
  {
    id: 5,
    code: 'LOG',
    zhName: '原木',
    enName: 'LOG',
    particleHex: 0x6f4b2d,
    maxHp: 115,
    minImpactForce: 16,
    breakSpeedRetention: 0.58,
  },
  {
    id: 6,
    code: 'LEAF',
    zhName: '树叶',
    enName: 'LEAVES',
    particleHex: 0x3b9445,
    maxHp: 16,
    minImpactForce: 4,
    breakSpeedRetention: 0.94,
    brittle: true,
  },
  {
    id: 7,
    code: 'GLASS',
    zhName: '玻璃',
    enName: 'GLASS',
    particleHex: 0x7de8ff,
    transparent: true,
    maxHp: 22,
    minImpactForce: 6,
    breakSpeedRetention: 0.92,
    brittle: true,
  },
  {
    id: 8,
    code: 'GLOW',
    zhName: '霓虹块',
    enName: 'NEON',
    particleHex: 0xffd166,
    emissive: true,
    maxHp: 38,
    minImpactForce: 10,
    breakSpeedRetention: 0.86,
    brittle: true,
  },
  {
    id: 9,
    code: 'ROAD',
    zhName: '赛道砖',
    enName: 'ASPHALT',
    particleHex: 0x3b4359,
    maxHp: Infinity,
    minImpactForce: Infinity,
    breakSpeedRetention: 1.0,
    isRamp: true,
  },
  {
    id: 10,
    code: 'COMPUTER',
    zhName: '电脑终端',
    enName: 'COMPUTER',
    particleHex: 0x00f5d4,
    emissive: true,
    maxHp: 52,
    minImpactForce: 12,
    breakSpeedRetention: 0.80,
    brittle: true,
  },
] as const;

export const BLOCK_SPEC_BY_ID: Record<BlockType, BlockSpec> = {
  1: BLOCK_SPECS[0],
  2: BLOCK_SPECS[1],
  3: BLOCK_SPECS[2],
  4: BLOCK_SPECS[3],
  5: BLOCK_SPECS[4],
  6: BLOCK_SPECS[5],
  7: BLOCK_SPECS[6],
  8: BLOCK_SPECS[7],
  9: BLOCK_SPECS[8],
  10: BLOCK_SPECS[9],
};

export interface VoxelBlockEntry {
  gx: number;
  gy: number;
  gz: number; // wrapped integer in [0, TRACK_LENGTH)
  type: BlockType;
  ownerId?: string;
  ownerName?: string;
}

export type CompactVoxelTuple =
  | [number, number, number, number]
  | [number, number, number, number, string, string]
  | [number, number, number, number, string?, string?];

export interface VoxelRaycastHit {
  hitType: 'block' | 'ground';
  gx: number;
  gy: number;
  gz: number;
  placeX: number;
  placeY: number;
  placeZ: number;
  nx: number;
  ny: number;
  ns: number; // normal along +ws
  blockType: BlockType | null;
  distance: number;
}

const MAX_INSTANCES_PER_TYPE = 1024;
const MAX_PLINTH_INSTANCES = 2048;
const RENDER_RANGE_S = 156;
const MIN_GY = -64;
const MAX_GY = 256;
const STORAGE_PREFIX = 'vibemoto_voxels_v1_';

/**
 * Computes the ground-aligned integer Y layer for placing a 1m voxel on continuous terrain/road:
 * prevents blocks from sinking deeply (>28cm) into sloped asphalt while keeping single-block steps jumpable.
 */
export function groundPlaceGy(wx: number, ws: number): number {
  return Math.floor(openWorldGroundY(wx, ws) + 0.72);
}

export function wrapGridZ(gz: number): number {
  const m = Math.floor(gz) % TRACK_LENGTH;
  return m < 0 ? m + TRACK_LENGTH : m;
}

function makeKey(gx: number, gy: number, gz: number): string {
  return `${gx},${gy},${gz}`;
}

function createPixelCanvas16(): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = 16;
  c.height = 16;
  const ctx = c.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;
  return [c, ctx];
}

function toBlockTexture(canvas: HTMLCanvasElement): THREE.Texture {
  return canvasToDataTexture(canvas, {
    magFilter: THREE.NearestFilter,
    minFilter: THREE.NearestFilter,
    generateMipmaps: false,
    colorSpace: THREE.SRGBColorSpace,
  });
}

function hash2d(x: number, y: number, seed: number): number {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function drawBlockFaceCanvas(
  type: BlockType,
  face: 'top' | 'side' | 'bottom'
): HTMLCanvasElement {
  const [c, ctx] = createPixelCanvas16();

  const fillNoise = (palette: readonly string[], seed: number): void => {
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const idx = Math.floor(hash2d(x, y, seed) * palette.length) % palette.length;
        ctx.fillStyle = palette[idx];
        ctx.fillRect(x, y, 1, 1);
      }
    }
  };

  switch (type) {
    case 1: {
      // Grass block
      if (face === 'top') {
        fillNoise(['#52b046', '#61c252', '#469c3c', '#72d160'], 11);
      } else if (face === 'bottom') {
        fillNoise(['#7a5436', '#8b6240', '#69462b', '#966c49'], 12);
      } else {
        fillNoise(['#7a5436', '#8b6240', '#69462b', '#966c49'], 13);
        for (let x = 0; x < 16; x++) {
          const drop = 3 + ((x * 7 + 3) % 3);
          for (let y = 0; y < drop; y++) {
            ctx.fillStyle = y === drop - 1 ? '#418f38' : y === 0 ? '#69c958' : '#52b046';
            ctx.fillRect(x, y, 1, 1);
          }
        }
      }
      break;
    }
    case 2: {
      // Cobblestone
      fillNoise(['#7c8594', '#8e97a6', '#687180', '#9ea7b5'], 21);
      ctx.fillStyle = '#4e5563';
      ctx.fillRect(0, 4, 16, 1);
      ctx.fillRect(0, 10, 16, 1);
      ctx.fillRect(5, 0, 1, 4);
      ctx.fillRect(11, 5, 1, 5);
      ctx.fillRect(3, 11, 1, 5);
      ctx.fillRect(12, 11, 1, 5);
      ctx.fillStyle = '#b4bdc9';
      ctx.fillRect(1, 1, 3, 1);
      ctx.fillRect(7, 6, 3, 1);
      ctx.fillRect(5, 12, 4, 1);
      break;
    }
    case 3: {
      // Oak planks
      fillNoise(['#c59052', '#b98346', '#d19d5e', '#ad773c'], 31);
      ctx.fillStyle = '#7c5328';
      for (const y of [0, 4, 8, 12]) {
        ctx.fillRect(0, y, 16, 1);
      }
      ctx.fillRect(7, 0, 1, 4);
      ctx.fillRect(13, 4, 1, 4);
      ctx.fillRect(4, 8, 1, 4);
      ctx.fillRect(11, 12, 1, 4);
      ctx.fillStyle = '#e0ae6e';
      for (const y of [1, 5, 9, 13]) {
        ctx.fillRect(1, y, 14, 1);
      }
      break;
    }
    case 4: {
      // Red brick
      ctx.fillStyle = '#c8c3b8'; // mortar
      ctx.fillRect(0, 0, 16, 16);
      for (let row = 0; row < 4; row++) {
        const y = row * 4;
        const offset = (row % 2) * 4;
        for (let b = -1; b < 3; b++) {
          const x = b * 8 + offset;
          ctx.fillStyle = (row + b) % 2 === 0 ? '#b84635' : '#a33a2c';
          ctx.fillRect(x + 1, y + 1, 7, 3);
          ctx.fillStyle = '#cf5a46';
          ctx.fillRect(x + 1, y + 1, 6, 1);
        }
      }
      break;
    }
    case 5: {
      // Wood log
      if (face === 'top' || face === 'bottom') {
        ctx.fillStyle = '#5c3c22';
        ctx.fillRect(0, 0, 16, 16);
        ctx.fillStyle = '#c99b62';
        ctx.fillRect(2, 2, 12, 12);
        ctx.fillStyle = '#9c6e3d';
        ctx.fillRect(4, 4, 8, 8);
        ctx.fillStyle = '#d4a870';
        ctx.fillRect(6, 6, 4, 4);
        ctx.fillStyle = '#82562d';
        ctx.fillRect(7, 7, 2, 2);
      } else {
        for (let x = 0; x < 16; x++) {
          const col = x % 4 === 0 ? '#4d321c' : x % 2 === 0 ? '#6e492a' : '#5e3d22';
          ctx.fillStyle = col;
          ctx.fillRect(x, 0, 1, 16);
          for (let y = 0; y < 16; y++) {
            if (hash2d(x, y, 52) < 0.22) {
              ctx.fillStyle = '#7f5734';
              ctx.fillRect(x, y, 1, 1);
            }
          }
        }
      }
      break;
    }
    case 6: {
      // Leaves
      fillNoise(['#2e7d36', '#3d9946', '#24662c', '#54b55b', '#1c5223'], 61);
      break;
    }
    case 7: {
      // Glass
      ctx.fillStyle = 'rgba(130, 232, 255, 0.28)';
      ctx.fillRect(0, 0, 16, 16);
      ctx.fillStyle = '#c4f5ff';
      ctx.fillRect(0, 0, 16, 2);
      ctx.fillRect(0, 14, 16, 2);
      ctx.fillRect(0, 0, 2, 16);
      ctx.fillRect(14, 0, 2, 16);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(3, 3, 2, 2);
      ctx.fillRect(5, 5, 2, 2);
      ctx.fillRect(10, 10, 2, 2);
      break;
    }
    case 8: {
      // Neon glow lamp
      ctx.fillStyle = '#252c44';
      ctx.fillRect(0, 0, 16, 16);
      ctx.fillStyle = '#ffbe3b';
      ctx.fillRect(2, 2, 12, 12);
      ctx.fillStyle = '#fff5b8';
      ctx.fillRect(4, 4, 8, 8);
      ctx.fillStyle = '#38e2d4';
      ctx.fillRect(0, 0, 3, 3);
      ctx.fillRect(13, 0, 3, 3);
      ctx.fillRect(0, 13, 3, 3);
      ctx.fillRect(13, 13, 3, 3);
      break;
    }
    case 9: {
      // Highway asphalt block
      fillNoise(['#2d3446', '#353d52', '#262c3b'], 91);
      if (face === 'top') {
        ctx.fillStyle = '#ffbe3b';
        ctx.fillRect(7, 0, 2, 16);
        ctx.fillStyle = '#edf2f7';
        ctx.fillRect(1, 2, 1, 5);
        ctx.fillRect(14, 9, 1, 5);
      } else {
        ctx.fillStyle = '#ffbe3b';
        ctx.fillRect(0, 2, 16, 2);
      }
      break;
    }
    case 10: {
      // Retro Vibe-Coding CRT Computer Terminal
      if (face === 'top') {
        fillNoise(['#262e42', '#2d374f', '#21283a'], 101);
        ctx.fillStyle = '#3d4a66';
        ctx.fillRect(0, 0, 16, 1);
        ctx.fillRect(0, 15, 16, 1);
        ctx.fillRect(0, 0, 1, 16);
        ctx.fillRect(15, 0, 1, 16);
        // Cooling vent slats
        ctx.fillStyle = '#121724';
        for (const y of [3, 5, 7, 9, 11]) {
          ctx.fillRect(3, y, 10, 1);
        }
        // Corner status LED accents
        ctx.fillStyle = '#00f5d4';
        ctx.fillRect(2, 2, 1, 1);
        ctx.fillRect(13, 2, 1, 1);
      } else if (face === 'bottom') {
        fillNoise(['#1a2030', '#20283b', '#151a26'], 102);
        ctx.fillStyle = '#0e121c';
        ctx.fillRect(2, 2, 12, 12);
        ctx.fillStyle = '#2d374f';
        ctx.fillRect(4, 4, 8, 8);
      } else {
        // Outer retro CRT casing bezel
        ctx.fillStyle = '#2a334a';
        ctx.fillRect(0, 0, 16, 16);
        // Top/left highlight bevel & bottom/right shadow bevel
        ctx.fillStyle = '#445273';
        ctx.fillRect(0, 0, 16, 1);
        ctx.fillRect(0, 0, 1, 16);
        ctx.fillStyle = '#181e2d';
        ctx.fillRect(0, 15, 16, 1);
        ctx.fillRect(15, 0, 1, 16);
        // Inner recessed CRT screen frame
        ctx.fillStyle = '#101622';
        ctx.fillRect(1, 1, 14, 11);
        // Deep phosphor screen background
        ctx.fillStyle = '#06151c';
        ctx.fillRect(2, 2, 12, 9);
        // Subtle CRT scanline tint
        ctx.fillStyle = '#09202a';
        ctx.fillRect(2, 3, 12, 1);
        ctx.fillRect(2, 6, 12, 1);
        ctx.fillRect(2, 9, 12, 1);
        // Glowing terminal code lines (cyan & neon phosphor green)
        ctx.fillStyle = '#ffbe3b';
        ctx.fillRect(3, 3, 1, 1); // prompt '>'
        ctx.fillStyle = '#00f5d4';
        ctx.fillRect(5, 3, 6, 1); // command text
        ctx.fillStyle = '#38ff9c';
        ctx.fillRect(3, 5, 8, 1); // output line 1
        ctx.fillStyle = '#00f5d4';
        ctx.fillRect(3, 7, 5, 1); // output line 2
        ctx.fillStyle = '#5ce8e0';
        ctx.fillRect(9, 7, 3, 1); // token highlight
        ctx.fillStyle = '#38ff9c';
        ctx.fillRect(3, 9, 4, 1); // prompt line 3
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(8, 9, 2, 1); // bright block cursor
        // Bottom control strip: floppy slot + glowing power & disk LEDs
        ctx.fillStyle = '#141a26';
        ctx.fillRect(2, 13, 6, 1);
        ctx.fillStyle = '#00f5d4';
        ctx.fillRect(10, 13, 2, 1);
        ctx.fillStyle = '#38ff9c';
        ctx.fillRect(13, 13, 1, 1);
      }
      break;
    }
  }

  return c;
}

const _swatchUrlCache = new Map<BlockType, string>();

export function getBlockSwatchUrl(type: BlockType): string {
  const existing = _swatchUrlCache.get(type);
  if (existing) return existing;
  const face = type === 1 ? 'side' : type === 9 ? 'top' : 'side';
  const canvas = drawBlockFaceCanvas(type, face);
  const url = canvas.toDataURL('image/png');
  _swatchUrlCache.set(type, url);
  return url;
}

let _sharedMaterials: Map<BlockType, THREE.Material | THREE.Material[]> | null = null;

function getVoxelMaterials(): Map<BlockType, THREE.Material | THREE.Material[]> {
  if (_sharedMaterials) return _sharedMaterials;
  _sharedMaterials = new Map();

  for (const spec of BLOCK_SPECS) {
    if (spec.id === 10) {
      // Computer terminal: glowing CRT sides (MeshBasicMaterial) + shaded chassis top/bottom
      const sideTex = toBlockTexture(drawBlockFaceCanvas(spec.id, 'side'));
      const topTex = toBlockTexture(drawBlockFaceCanvas(spec.id, 'top'));
      const botTex = toBlockTexture(drawBlockFaceCanvas(spec.id, 'bottom'));
      const sideMat = new THREE.MeshBasicMaterial({ map: sideTex });
      const topMat = new THREE.MeshLambertMaterial({ map: topTex });
      const botMat = new THREE.MeshLambertMaterial({ map: botTex });
      _sharedMaterials.set(spec.id, [sideMat, sideMat, topMat, botMat, sideMat, sideMat]);
    } else if (spec.id === 1 || spec.id === 5 || spec.id === 9) {
      // Multi-face material array: [+x, -x, +y(top), -y(bottom), +z, -z]
      const sideTex = toBlockTexture(drawBlockFaceCanvas(spec.id, 'side'));
      const topTex = toBlockTexture(drawBlockFaceCanvas(spec.id, 'top'));
      const botTex = toBlockTexture(drawBlockFaceCanvas(spec.id, 'bottom'));
      const sideMat = new THREE.MeshLambertMaterial({ map: sideTex });
      const topMat = new THREE.MeshLambertMaterial({ map: topTex });
      const botMat = new THREE.MeshLambertMaterial({ map: botTex });
      _sharedMaterials.set(spec.id, [sideMat, sideMat, topMat, botMat, sideMat, sideMat]);
    } else if (spec.transparent) {
      const tex = toBlockTexture(drawBlockFaceCanvas(spec.id, 'side'));
      _sharedMaterials.set(
        spec.id,
        new THREE.MeshLambertMaterial({
          map: tex,
          transparent: true,
          opacity: 0.78,
          side: THREE.DoubleSide,
        })
      );
    } else if (spec.emissive) {
      const tex = toBlockTexture(drawBlockFaceCanvas(spec.id, 'side'));
      _sharedMaterials.set(spec.id, new THREE.MeshBasicMaterial({ map: tex }));
    } else {
      const tex = toBlockTexture(drawBlockFaceCanvas(spec.id, 'side'));
      _sharedMaterials.set(spec.id, new THREE.MeshLambertMaterial({ map: tex }));
    }
  }

  return _sharedMaterials;
}

const Z_SLICE_SHIFT = 2; // 4m track buckets for O(1) spatial rejection
const Z_SLICE_SIZE = 1 << Z_SLICE_SHIFT;
const Z_SLICE_COUNT = Math.ceil(TRACK_LENGTH / Z_SLICE_SIZE);

export class VoxelWorld {
  private readonly blocks = new Map<string, VoxelBlockEntry>();
  private readonly blockDamage = new Map<string, number>();
  private readonly zSliceCounts = new Uint16Array(Z_SLICE_COUNT);
  private version = 1;
  private roomKey = 'global';
  private saveTimer: number | null = null;

  constructor(roomSlug = 'global') {
    this.loadRoom(roomSlug);
  }

  getVersion(): number {
    return this.version;
  }

  getBlockCount(): number {
    return this.blocks.size;
  }

  /**
   * O(1) spatial range check along cyclic highway track S [startS, endS] (endS >= startS).
   * Eliminates expensive roadX/roadY + triple-nested voxel probes when no blocks exist near a vehicle.
   */
  hasBlocksInTrackRange(startS: number, endS: number): boolean {
    if (this.blocks.size === 0) return false;
    const span = endS - startS;
    if (span >= TRACK_LENGTH) return true;
    const minZ = Math.floor(startS);
    const maxZ = Math.floor(endS);
    const zCount = Math.max(0, maxZ - minZ);
    const firstSlice = wrapGridZ(minZ) >> Z_SLICE_SHIFT;
    const sliceSteps = Math.min(Z_SLICE_COUNT, Math.ceil((zCount + Z_SLICE_SIZE) / Z_SLICE_SIZE) + 1);
    for (let i = 0; i < sliceSteps; i++) {
      let idx = firstSlice + i;
      if (idx >= Z_SLICE_COUNT) idx -= Z_SLICE_COUNT;
      if (this.zSliceCounts[idx] > 0) return true;
    }
    return false;
  }

  countOwnedBlocks(ownerId?: string): number {
    if (!ownerId) return 0;
    let count = 0;
    for (const entry of this.blocks.values()) {
      if (entry.ownerId === ownerId) count++;
    }
    return count;
  }

  values(): IterableIterator<VoxelBlockEntry> {
    return this.blocks.values();
  }

  getBlock(gx: number, gy: number, gz: number): BlockType | null {
    if (this.blocks.size === 0) return null;
    const iz = wrapGridZ(gz);
    if (this.zSliceCounts[iz >> Z_SLICE_SHIFT] === 0) return null;
    const entry = this.blocks.get(makeKey(Math.floor(gx), Math.floor(gy), iz));
    return entry ? entry.type : null;
  }

  getBlockEntry(gx: number, gy: number, gz: number): VoxelBlockEntry | null {
    if (this.blocks.size === 0) return null;
    const iz = wrapGridZ(gz);
    if (this.zSliceCounts[iz >> Z_SLICE_SHIFT] === 0) return null;
    return this.blocks.get(makeKey(Math.floor(gx), Math.floor(gy), iz)) ?? null;
  }

  hasBlock(gx: number, gy: number, gz: number): boolean {
    if (this.blocks.size === 0) return false;
    const iz = wrapGridZ(gz);
    if (this.zSliceCounts[iz >> Z_SLICE_SHIFT] === 0) return false;
    return this.blocks.has(makeKey(Math.floor(gx), Math.floor(gy), iz));
  }

  setBlock(
    gx: number,
    gy: number,
    gz: number,
    type: BlockType,
    save = true,
    ownerId?: string,
    ownerName?: string
  ): boolean {
    const ix = Math.floor(gx);
    const iy = Math.floor(gy);
    const iz = wrapGridZ(gz);

    if (iy < MIN_GY || iy > MAX_GY) return false;

    const key = makeKey(ix, iy, iz);
    const prev = this.blocks.get(key);
    const nextOwnerId = ownerId && ownerId.length > 0 ? ownerId : undefined;
    const nextOwnerName = ownerName && ownerName.length > 0 ? ownerName : undefined;
    if (
      prev &&
      prev.type === type &&
      prev.ownerId === nextOwnerId &&
      prev.ownerName === nextOwnerName
    ) {
      return false;
    }

    const entry: VoxelBlockEntry = { gx: ix, gy: iy, gz: iz, type };
    if (nextOwnerId !== undefined) entry.ownerId = nextOwnerId;
    if (nextOwnerName !== undefined) entry.ownerName = nextOwnerName;

    this.blocks.set(key, entry);
    if (!prev) {
      this.zSliceCounts[iz >> Z_SLICE_SHIFT]++;
    }
    this.blockDamage.delete(key);
    this.version++;
    if (save) this.scheduleSave();
    return true;
  }

  removeBlock(gx: number, gy: number, gz: number, save = true): BlockType | null {
    const ix = Math.floor(gx);
    const iy = Math.floor(gy);
    const iz = wrapGridZ(gz);
    const key = makeKey(ix, iy, iz);
    const prev = this.blocks.get(key);
    if (!prev) return null;
    this.blocks.delete(key);
    const slice = iz >> Z_SLICE_SHIFT;
    if (this.zSliceCounts[slice] > 0) this.zSliceCounts[slice]--;
    this.blockDamage.delete(key);
    this.version++;
    if (save) this.scheduleSave();
    return prev.type;
  }

  /**
   * Returns normalized accumulated damage [0..1) for a block (used for battered visual feedback).
   */
  getBlockDamageRatio(gx: number, gy: number, gz: number): number {
    const key = makeKey(Math.floor(gx), Math.floor(gy), wrapGridZ(gz));
    const entry = this.blocks.get(key);
    if (!entry) return 0;
    const spec = BLOCK_SPEC_BY_ID[entry.type];
    if (!Number.isFinite(spec.maxHp) || spec.maxHp <= 0) return 0;
    const dmg = this.blockDamage.get(key) ?? 0;
    return Math.min(0.99, Math.max(0, dmg / spec.maxHp));
  }

  /**
   * Applies vehicle impact force (`mass * speed`) against a voxel according to its material properties.
   * Fragile materials (Leaves, Glass, Neon) shatter easily; heavy masonry (Brick, Stone) absorb
   * damage across hits and deflect/halt lighter vehicles until broken; Asphalt ramps are indestructible.
   */
  damageBlock(gx: number, gy: number, gz: number, impactForce: number, save = true): VoxelDamageResult {
    const ix = Math.floor(gx);
    const iy = Math.floor(gy);
    const iz = wrapGridZ(gz);
    const key = makeKey(ix, iy, iz);
    const entry = this.blocks.get(key);
    if (!entry) {
      return {
        hit: false,
        destroyed: false,
        type: null,
        remainingHp: 0,
        maxHp: 0,
        damageApplied: 0,
        spec: null,
      };
    }

    const spec = BLOCK_SPEC_BY_ID[entry.type];
    if (!Number.isFinite(spec.maxHp) || spec.isRamp) {
      return {
        hit: true,
        destroyed: false,
        type: entry.type,
        remainingHp: Infinity,
        maxHp: Infinity,
        damageApplied: 0,
        spec,
      };
    }

    const force = Math.max(0, impactForce);
    // Impacts below material's threshold only deal minor chip damage (25%), preventing zero-speed taps from shattering stone
    const effectiveDamage = force >= spec.minImpactForce ? force : force * 0.25;
    const prevDmg = this.blockDamage.get(key) ?? 0;
    const nextDmg = prevDmg + effectiveDamage;

    if (nextDmg >= spec.maxHp) {
      this.blocks.delete(key);
      const slice = iz >> Z_SLICE_SHIFT;
      if (this.zSliceCounts[slice] > 0) this.zSliceCounts[slice]--;
      this.blockDamage.delete(key);
      this.version++;
      if (save) this.scheduleSave();
      return {
        hit: true,
        destroyed: true,
        type: entry.type,
        remainingHp: 0,
        maxHp: spec.maxHp,
        damageApplied: effectiveDamage,
        spec,
      };
    }

    if (effectiveDamage > 0.5) {
      this.blockDamage.set(key, nextDmg);
      this.version++;
    }
    return {
      hit: true,
      destroyed: false,
      type: entry.type,
      remainingHp: Math.max(0, spec.maxHp - nextDmg),
      maxHp: spec.maxHp,
      damageApplied: effectiveDamage,
      spec,
    };
  }

  clearAll(save = true): void {
    if (this.blocks.size === 0) return;
    this.blocks.clear();
    this.blockDamage.clear();
    this.zSliceCounts.fill(0);
    this.version++;
    if (save) this.scheduleSave();
  }

  replaceFromServer(compact: readonly CompactVoxelTuple[]): void {
    this.blocks.clear();
    this.blockDamage.clear();
    this.zSliceCounts.fill(0);
    for (let i = 0; i < compact.length; i++) {
      const item = compact[i];
      if (
        Array.isArray(item) &&
        item.length >= 4 &&
        typeof item[0] === 'number' &&
        typeof item[1] === 'number' &&
        typeof item[2] === 'number' &&
        typeof item[3] === 'number' &&
        item[3] >= 1 &&
        item[3] <= 10
      ) {
        const ownerId = typeof item[4] === 'string' && item[4].length > 0 ? item[4] : undefined;
        const ownerName = typeof item[5] === 'string' && item[5].length > 0 ? item[5] : undefined;
        this.setBlock(item[0], item[1], item[2], item[3] as BlockType, false, ownerId, ownerName);
      }
    }
    this.version++;
    this.scheduleSave();
  }

  loadRoom(roomSlug: string): void {
    this.roomKey = roomSlug || 'global';
    this.blocks.clear();
    this.blockDamage.clear();
    this.zSliceCounts.fill(0);
    let loaded = false;

    try {
      const raw = window.localStorage.getItem(`${STORAGE_PREFIX}${this.roomKey}`);
      if (raw) {
        const arr = JSON.parse(raw);
        if (Array.isArray(arr)) {
          for (let i = 0; i < arr.length; i++) {
            const item = arr[i];
            if (
              Array.isArray(item) &&
              item.length >= 4 &&
              typeof item[0] === 'number' &&
              typeof item[1] === 'number' &&
              typeof item[2] === 'number' &&
              typeof item[3] === 'number' &&
              item[3] >= 1 &&
              item[3] <= 10
            ) {
              const ownerId = typeof item[4] === 'string' && item[4].length > 0 ? item[4] : undefined;
              const ownerName = typeof item[5] === 'string' && item[5].length > 0 ? item[5] : undefined;
              this.setBlock(item[0], item[1], item[2], item[3] as BlockType, false, ownerId, ownerName);
            }
          }
          loaded = true;
        }
      }
    } catch {
      // Ignore storage read errors
    }

    if (!loaded) {
      this.seedStarterOutpost();
    }
    this.version++;
  }

  private scheduleSave(): void {
    if (this.saveTimer !== null) return;
    this.saveTimer = window.setTimeout(() => {
      this.saveTimer = null;
      this.saveNow();
    }, 350);
  }

  private saveNow(): void {
    try {
      const compact: CompactVoxelTuple[] = [];
      for (const b of this.blocks.values()) {
        if (b.ownerId || b.ownerName) {
          compact.push([b.gx, b.gy, b.gz, b.type, b.ownerId ?? '', b.ownerName ?? '']);
        } else {
          compact.push([b.gx, b.gy, b.gz, b.type]);
        }
      }
      window.localStorage.setItem(`${STORAGE_PREFIX}${this.roomKey}`, JSON.stringify(compact));
    } catch {
      // Ignore storage quota errors
    }
  }

  /**
   * Seeds a charming, destructible roadside Minecraft-style Craft Outpost & Stunt Ramp
   * right off the right shoulder near s = 44m so players immediately notice the open world.
   */
  private seedStarterOutpost(): void {
    const baseS = 44;
    const baseX = Math.floor(roadX(baseS) + 19);
    const baseY = groundPlaceGy(baseX + 2.5, baseS + 2.5);

    // Stone foundation (5x5)
    for (let dx = 0; dx < 5; dx++) {
      for (let dz = 0; dz < 5; dz++) {
        this.setBlock(baseX + dx, baseY, baseS + dz, 2, false);
      }
    }
    // Corner oak log pillars (height 3)
    for (let h = 1; h <= 3; h++) {
      this.setBlock(baseX, baseY + h, baseS, 5, false);
      this.setBlock(baseX + 4, baseY + h, baseS, 5, false);
      this.setBlock(baseX, baseY + h, baseS + 4, 5, false);
      this.setBlock(baseX + 4, baseY + h, baseS + 4, 5, false);
    }
    // Plank walls with glass windows & open doorway facing highway (-X)
    for (let dx = 1; dx <= 3; dx++) {
      this.setBlock(baseX + dx, baseY + 1, baseS, 3, false);
      this.setBlock(baseX + dx, baseY + 2, baseS, dx === 2 ? 7 : 3, false);
      this.setBlock(baseX + dx, baseY + 3, baseS, 3, false);

      this.setBlock(baseX + dx, baseY + 1, baseS + 4, 3, false);
      this.setBlock(baseX + dx, baseY + 2, baseS + 4, dx === 2 ? 7 : 3, false);
      this.setBlock(baseX + dx, baseY + 3, baseS + 4, 3, false);
    }
    for (let dz = 1; dz <= 3; dz++) {
      // Back wall (+X)
      this.setBlock(baseX + 4, baseY + 1, baseS + dz, 3, false);
      this.setBlock(baseX + 4, baseY + 2, baseS + dz, dz === 2 ? 7 : 3, false);
      this.setBlock(baseX + 4, baseY + 3, baseS + dz, 3, false);
      // Front wall (-X) with 2-tall doorway at dz === 2
      if (dz !== 2) {
        this.setBlock(baseX, baseY + 1, baseS + dz, 3, false);
        this.setBlock(baseX, baseY + 2, baseS + dz, 7, false);
      }
      this.setBlock(baseX, baseY + 3, baseS + dz, 3, false);
    }
    // Brick roof + glowing neon beacon crown
    for (let dx = 0; dx < 5; dx++) {
      for (let dz = 0; dz < 5; dz++) {
        this.setBlock(baseX + dx, baseY + 4, baseS + dz, 4, false);
      }
    }
    this.setBlock(baseX, baseY + 4, baseS + 2, 8, false);
    this.setBlock(baseX + 2, baseY + 5, baseS + 2, 8, false);

    // Mini voxel tree beside the cabin
    const tx = baseX + 7;
    const tz = baseS + 2;
    for (let h = 0; h < 4; h++) {
      this.setBlock(tx, baseY + h, tz, 5, false);
    }
    for (let lx = -1; lx <= 1; lx++) {
      for (let lz = -1; lz <= 1; lz++) {
        this.setBlock(tx + lx, baseY + 4, tz + lz, 6, false);
        if (Math.abs(lx) + Math.abs(lz) <= 1) {
          this.setBlock(tx + lx, baseY + 5, tz + lz, 6, false);
        }
      }
    }

    // Stepped asphalt jump ramp beside the road!
    const rampX = baseX - 5;
    for (let step = 0; step < 3; step++) {
      for (let w = 0; w < 2; w++) {
        for (let h = 0; h <= step; h++) {
          this.setBlock(rampX + w, baseY + h, baseS + step, 9, false);
        }
      }
    }
  }

  /**
   * 3D DDA raycast in Euclidean (wx, wy, ws) coordinates where dirS = -dirZ_threejs.
   * Intersects placed blocks (including sloped-ground plinths) AND the open-world ground surface
   * so players can stack and build cleanly in both 1st- and 3rd-person views.
   */
  raycast(
    ox: number,
    oy: number,
    os: number,
    dx: number,
    dy: number,
    ds: number,
    maxDist = 10.5,
    minDist = 0
  ): VoxelRaycastHit | null {
    const len = Math.hypot(dx, dy, ds);
    if (len < 1e-6) return null;
    const rdx = dx / len;
    const rdy = dy / len;
    const rds = ds / len;

    // Advance start past minDist (e.g. behind player in 3rd-person camera) cleanly
    const startT = Math.max(0, minDist);
    const sx = ox + rdx * startT;
    const sy = oy + rdy * startT;
    const ss = os + rds * startT;

    let gx = Math.floor(sx);
    let gy = Math.floor(sy);
    let gs = Math.floor(ss);

    const stepX = rdx > 0 ? 1 : rdx < 0 ? -1 : 0;
    const stepY = rdy > 0 ? 1 : rdy < 0 ? -1 : 0;
    const stepS = rds > 0 ? 1 : rds < 0 ? -1 : 0;

    const tDeltaX = stepX !== 0 ? Math.abs(1 / rdx) : Infinity;
    const tDeltaY = stepY !== 0 ? Math.abs(1 / rdy) : Infinity;
    const tDeltaS = stepS !== 0 ? Math.abs(1 / rds) : Infinity;

    let tMaxX =
      stepX > 0 ? (gx + 1 - sx) / rdx : stepX < 0 ? (gx - sx) / rdx : Infinity;
    let tMaxY =
      stepY > 0 ? (gy + 1 - sy) / rdy : stepY < 0 ? (gy - sy) / rdy : Infinity;
    let tMaxS =
      stepS > 0 ? (gs + 1 - ss) / rds : stepS < 0 ? (gs - ss) / rds : Infinity;

    let nx = 0;
    let ny = 0;
    let ns = 0;
    let tLocal = 0;
    const maxLocalDist = Math.max(0.5, maxDist - startT);

    const buildBlockHit = (
      hitGx: number,
      hitGy: number,
      hitGz: number,
      hitBlock: BlockType,
      hitDist: number,
      hitYWorld: number,
      faceNx: number,
      faceNy: number,
      faceNs: number
    ): VoxelRaycastHit => {
      let px = hitGx + faceNx;
      let py = hitGy + faceNy;
      let pz = wrapGridZ(hitGz + faceNs);

      // Top-edge stack assist: when aiming horizontally or upward at the upper 22% rim of a side face
      // (typical when stacking 2nd/3rd layers from ground level where top face isn't visible),
      // snap placement smoothly onto the top of the block if the top slot is free.
      const localY = hitYWorld - hitGy;
      if (
        faceNy === 0 &&
        rdy > -0.45 &&
        localY >= 0.8 &&
        !this.hasBlock(hitGx, hitGy + 1, hitGz)
      ) {
        px = hitGx;
        py = hitGy + 1;
        pz = hitGz;
        faceNx = 0;
        faceNy = 1;
        faceNs = 0;
      }

      // Guarantee the target placement cell is empty (e.g. grazed interior corner or existing neighbor)
      if (this.hasBlock(px, py, pz)) {
        if (!this.hasBlock(hitGx, hitGy + 1, hitGz)) {
          px = hitGx;
          py = hitGy + 1;
          pz = hitGz;
          faceNx = 0;
          faceNy = 1;
          faceNs = 0;
        }
      }

      return {
        hitType: 'block',
        gx: hitGx,
        gy: hitGy,
        gz: hitGz,
        placeX: px,
        placeY: py,
        placeZ: pz,
        nx: faceNx,
        ny: faceNy,
        ns: faceNs,
        blockType: hitBlock,
        distance: hitDist,
      };
    };

    for (let iter = 0; iter < 72 && tLocal <= maxLocalDist; iter++) {
      if (iter > 0) {
        const wgz = wrapGridZ(gs);
        const bt = this.getBlock(gx, gy, wgz);
        const py = sy + rdy * tLocal;
        if (bt !== null) {
          return buildBlockHit(gx, gy, wgz, bt, startT + tLocal, py, nx, ny, ns);
        }

        // Treat visible sloped-ground plinth right beneath a ground-layer block as part of that block
        // so rays aimed at the lower half of a sloped block don't pass through into the ground.
        const aboveBt = this.getBlock(gx, gy + 1, wgz);
        if (aboveBt !== null && gy + 1 === groundPlaceGy(gx + 0.5, wgz + 0.5)) {
          return buildBlockHit(gx, gy + 1, wgz, aboveBt, startT + tLocal, gy + 1.05, nx, ny, ns);
        }

        // Check if ray just pierced below the natural ground surface
        const px = sx + rdx * tLocal;
        const ps = ss + rds * tLocal;
        const gY = openWorldGroundY(px, ps);
        if (py <= gY + 0.04) {
          const wPlaceZ = wrapGridZ(Math.floor(ps));
          const placeGx = Math.floor(px);
          const placeGy = groundPlaceGy(placeGx + 0.5, wPlaceZ + 0.5);
          const existing = this.getBlock(placeGx, placeGy, wPlaceZ);
          if (existing === null) {
            return {
              hitType: 'ground',
              gx: placeGx,
              gy: placeGy - 1,
              gz: wPlaceZ,
              placeX: placeGx,
              placeY: placeGy,
              placeZ: wPlaceZ,
              nx: 0,
              ny: 1,
              ns: 0,
              blockType: null,
              distance: startT + tLocal,
            };
          }
          // If the ground cell is already occupied, stack cleanly on top of that column instead of returning null
          let topGy = placeGy;
          while (topGy < MAX_GY && this.hasBlock(placeGx, topGy + 1, wPlaceZ)) {
            topGy++;
          }
          if (topGy < MAX_GY) {
            const topType = this.getBlock(placeGx, topGy, wPlaceZ) ?? existing;
            return {
              hitType: 'block',
              gx: placeGx,
              gy: topGy,
              gz: wPlaceZ,
              placeX: placeGx,
              placeY: topGy + 1,
              placeZ: wPlaceZ,
              nx: 0,
              ny: 1,
              ns: 0,
              blockType: topType,
              distance: startT + tLocal,
            };
          }
        }
      }

      if (tMaxX < tMaxY && tMaxX < tMaxS) {
        tLocal = tMaxX;
        tMaxX += tDeltaX;
        gx += stepX;
        nx = -stepX;
        ny = 0;
        ns = 0;
      } else if (tMaxY < tMaxS) {
        tLocal = tMaxY;
        tMaxY += tDeltaY;
        gy += stepY;
        nx = 0;
        ny = -stepY;
        ns = 0;
      } else {
        tLocal = tMaxS;
        tMaxS += tDeltaS;
        gs += stepS;
        nx = 0;
        ny = 0;
        ns = -stepS;
      }
    }

    // Final analytical fallback for looking gently down at ground plane
    if (rdy < -0.04) {
      const approxG = openWorldGroundY(sx, ss);
      const tHit = (approxG - sy) / rdy;
      if (tHit > 0.2 && tHit <= maxLocalDist) {
        const px = sx + rdx * tHit;
        const ps = ss + rds * tHit;
        const placeGx = Math.floor(px);
        const wPlaceZ = wrapGridZ(Math.floor(ps));
        const placeGy = groundPlaceGy(placeGx + 0.5, wPlaceZ + 0.5);
        if (!this.hasBlock(placeGx, placeGy, wPlaceZ)) {
          return {
            hitType: 'ground',
            gx: placeGx,
            gy: placeGy - 1,
            gz: wPlaceZ,
            placeX: placeGx,
            placeY: placeGy,
            placeZ: wPlaceZ,
            nx: 0,
            ny: 1,
            ns: 0,
            blockType: null,
            distance: startT + tHit,
          };
        }
      }
    }

    return null;
  }

  /**
   * Checks whether an axis-aligned box [wx-hw, wx+hw] × [wy, wy+h] × [ws-hd, ws+hd]
   * overlaps any solid voxel block.
   */
  overlapsBox(
    wx: number,
    wy: number,
    ws: number,
    halfW: number,
    height: number,
    halfD: number
  ): boolean {
    const minX = Math.floor(wx - halfW + 0.001);
    const maxX = Math.floor(wx + halfW - 0.001);
    const minY = Math.floor(wy + 0.001);
    const maxY = Math.floor(wy + height - 0.001);
    const minS = Math.floor(ws - halfD + 0.001);
    const maxS = Math.floor(ws + halfD - 0.001);

    for (let x = minX; x <= maxX; x++) {
      for (let y = minY; y <= maxY; y++) {
        for (let s = minS; s <= maxS; s++) {
          if (this.hasBlock(x, y, s)) return true;
        }
      }
    }
    return false;
  }

  /**
   * Returns highest solid block top Y strictly beneath or intersecting foot column
   * within [wx-halfW, wx+halfW] × [ws-halfD, ws+halfD] up to maxFootY.
   */
  getSupportHeight(
    wx: number,
    ws: number,
    halfW: number,
    halfD: number,
    maxFootY: number
  ): number {
    let best = openWorldGroundY(wx, ws);
    const minX = Math.floor(wx - halfW + 0.02);
    const maxX = Math.floor(wx + halfW - 0.02);
    const minS = Math.floor(ws - halfD + 0.02);
    const maxS = Math.floor(ws + halfD - 0.02);
    const topY = Math.floor(maxFootY);
    const botY = Math.max(MIN_GY, Math.floor(best) - 2);

    for (let x = minX; x <= maxX; x++) {
      for (let s = minS; s <= maxS; s++) {
        for (let y = topY; y >= botY; y--) {
          if (this.hasBlock(x, y, s)) {
            const surface = y + 1;
            if (surface > best && surface <= maxFootY + 0.05) {
              best = surface;
            }
            break;
          }
        }
      }
    }
    return best;
  }
}

/**
 * High-performance InstancedMesh renderer for VoxelWorld (at most 1 draw call per active block type)
 * plus Minecraft-style 3D wireframe aim box & translucent placement ghost.
 */
export class VoxelWorldVisual {
  readonly group = new THREE.Group();
  private readonly meshes = new Map<BlockType, THREE.InstancedMesh>();
  private readonly pixelBoxGeo: THREE.BoxGeometry;
  private readonly pixelMats: Map<BlockType, THREE.Material | THREE.Material[]>;
  private hqBlockMats: Map<BlockType, THREE.Material> | null = null;
  private readonly plinthInst: THREE.InstancedMesh;
  private readonly pixelPlinthMat: THREE.MeshLambertMaterial;
  private hqPlinthMat: THREE.Material | null = null;
  private readonly counts = new Map<BlockType, number>();
  private readonly targetWire: THREE.LineSegments;
  private readonly placeWire: THREE.LineSegments;
  private readonly placeGhost: THREE.Mesh;
  private readonly placeGhostMat: THREE.MeshBasicMaterial;
  private readonly _dummy = new THREE.Object3D();
  private lastVersion = -1;
  private lastOriginS = Number.NaN;
  private lastOriginX = Number.NaN;
  private lastOriginY = Number.NaN;

  constructor() {
    this.pixelBoxGeo = new THREE.BoxGeometry(1, 1, 1);
    this.pixelMats = getVoxelMaterials();

    for (const spec of BLOCK_SPECS) {
      const mat = this.pixelMats.get(spec.id)!;
      const inst = new THREE.InstancedMesh(this.pixelBoxGeo, mat, MAX_INSTANCES_PER_TYPE);
      inst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      inst.frustumCulled = false;
      inst.count = 0;
      this.meshes.set(spec.id, inst);
      this.counts.set(spec.id, 0);
      this.group.add(inst);
    }

    // Grounded architectural footing under blocks placed on sloped roads/terrain so they never float or sink
    this.pixelPlinthMat = new THREE.MeshLambertMaterial({ color: 0x6f7889 });
    this.plinthInst = new THREE.InstancedMesh(
      this.pixelBoxGeo,
      this.pixelPlinthMat,
      MAX_PLINTH_INSTANCES
    );
    this.plinthInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.plinthInst.frustumCulled = false;
    this.plinthInst.count = 0;
    this.group.add(this.plinthInst);

    // Crisp black/cyan Minecraft selection wireframe
    const wireGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(1.02, 1.02, 1.02));
    this.targetWire = new THREE.LineSegments(
      wireGeo,
      new THREE.LineBasicMaterial({ color: 0x00f5d4, transparent: true, opacity: 0.92 })
    );
    this.targetWire.visible = false;
    this.group.add(this.targetWire);

    // Subtle translucent ghost box + crisp golden wireframe showing exact placement slot (clear in 1P & 3P!)
    this.placeGhostMat = new THREE.MeshBasicMaterial({
      color: 0xffd166,
      transparent: true,
      opacity: 0.32,
      depthWrite: false,
    });
    this.placeGhost = new THREE.Mesh(new THREE.BoxGeometry(0.98, 0.98, 0.98), this.placeGhostMat);
    this.placeGhost.visible = false;
    this.group.add(this.placeGhost);

    this.placeWire = new THREE.LineSegments(
      wireGeo,
      new THREE.LineBasicMaterial({ color: 0xffe066, transparent: true, opacity: 0.92 })
    );
    this.placeWire.visible = false;
    this.group.add(this.placeWire);
  }

  private getHqBlockMaterials(): Map<BlockType, THREE.Material> {
    if (this.hqBlockMats) return this.hqBlockMats;
    const pbr = getRealPbrBank();
    const m = new Map<BlockType, THREE.Material>();
    m.set(
      1,
      createZeldaToonMaterial({
        surfaceKind: 'terrain',
        map: pbr.grass.map,
        normalMap: pbr.grass.normalMap,
        normalScale: new THREE.Vector2(0.85, 0.85),
        roughnessMap: pbr.grass.roughnessMap,
        roughness: 1.0,
        metalness: 0.0,
        envMapIntensity: 0.30,
        color: 0xd6e2c4,
      })
    );
    m.set(
      2,
      createZeldaToonMaterial({
        surfaceKind: 'rock',
        map: pbr.stone.map,
        normalMap: pbr.stone.normalMap,
        normalScale: new THREE.Vector2(1.0, 1.0),
        roughnessMap: pbr.stone.roughnessMap,
        roughness: 1.0,
        metalness: 0.0,
        envMapIntensity: 0.32,
      })
    );
    m.set(
      3,
      createZeldaToonMaterial({
        surfaceKind: 'wood',
        map: pbr.wood.map,
        normalMap: pbr.wood.normalMap,
        normalScale: new THREE.Vector2(0.95, 0.95),
        roughnessMap: pbr.wood.roughnessMap,
        roughness: 1.0,
        metalness: 0.0,
        envMapIntensity: 0.32,
      })
    );
    m.set(
      4,
      createZeldaToonMaterial({
        surfaceKind: 'rock',
        map: pbr.brick.map,
        normalMap: pbr.brick.normalMap,
        normalScale: new THREE.Vector2(1.05, 1.05),
        roughnessMap: pbr.brick.roughnessMap,
        roughness: 1.0,
        metalness: 0.0,
        envMapIntensity: 0.30,
      })
    );
    m.set(
      9,
      createZeldaToonMaterial({
        surfaceKind: 'asphalt',
        map: pbr.asphalt.map,
        normalMap: pbr.asphalt.normalMap,
        normalScale: new THREE.Vector2(0.65, 0.65),
        roughnessMap: pbr.asphalt.roughnessMap,
        roughness: 1.0,
        metalness: 0.02,
        envMapIntensity: 0.42,
        color: 0x7c8088,
      })
    );
    this.hqBlockMats = m;
    return m;
  }

  /**
   * Switches every player-built architectural block type between Blender sculpted PBR modules
   * (beveled blocks, fluted columns, hedge clusters, curtain-wall glass, LED panels, studio PC desk)
   * and classic 16x16 pixel cubes in 1 draw call per block type.
   */
  setHqMode(enabled: boolean, bank: HqAssetBank | null): void {
    const useHq = enabled && bank !== null;
    if (!useHq) {
      for (const spec of BLOCK_SPECS) {
        const inst = this.meshes.get(spec.id)!;
        inst.geometry = this.pixelBoxGeo;
        inst.material = this.pixelMats.get(spec.id)!;
        inst.castShadow = false;
        inst.receiveShadow = false;
      }
      this.plinthInst.material = this.pixelPlinthMat;
      this.plinthInst.castShadow = false;
      this.plinthInst.receiveShadow = false;
      return;
    }

    const hqMats = this.getHqBlockMaterials();
    if (!this.hqPlinthMat) {
      const pbr = getRealPbrBank();
      this.hqPlinthMat = createZeldaToonMaterial({
        surfaceKind: 'rock',
        map: pbr.concrete.map,
        normalMap: pbr.concrete.normalMap,
        normalScale: new THREE.Vector2(0.85, 0.85),
        roughnessMap: pbr.concrete.roughnessMap,
        roughness: 1.0,
        metalness: 0.0,
        envMapIntensity: 0.32,
        color: 0xc2c6cc,
      });
    }
    this.plinthInst.material = this.hqPlinthMat;
    this.plinthInst.castShadow = true;
    this.plinthInst.receiveShadow = true;
    for (const spec of BLOCK_SPECS) {
      const inst = this.meshes.get(spec.id)!;
      inst.castShadow = true;
      inst.receiveShadow = true;
      switch (spec.id) {
        case 5:
          inst.geometry = bank.archPillar.geometry;
          inst.material = bank.archPillar.material;
          break;
        case 6:
          inst.geometry = bank.archFoliage.geometry;
          inst.material = bank.archFoliage.material;
          break;
        case 7:
          inst.geometry = bank.archGlass.geometry;
          inst.material = bank.archGlass.material;
          break;
        case 8:
          inst.geometry = bank.archNeon.geometry;
          inst.material = bank.archNeon.material;
          break;
        case 10:
          inst.geometry = bank.archComputer.geometry;
          inst.material = bank.archComputer.material;
          break;
        default: {
          inst.geometry = bank.archBlockGeo;
          inst.material = hqMats.get(spec.id) ?? this.pixelMats.get(spec.id)!;
          break;
        }
      }
    }
  }

  update(
    world: VoxelWorld,
    originS: number,
    originX: number,
    originY: number,
    aimHit: VoxelRaycastHit | null,
    selectedBlock: BlockType,
    showAim: boolean,
    canPlace = true
  ): void {
    const ver = world.getVersion();
    const moved =
      Math.abs(originS - this.lastOriginS) > 0.0005 ||
      Math.abs(originX - this.lastOriginX) > 0.0005 ||
      Math.abs(originY - this.lastOriginY) > 0.0005;

    if (ver !== this.lastVersion || moved) {
      this.lastVersion = ver;
      this.lastOriginS = originS;
      this.lastOriginX = originX;
      this.lastOriginY = originY;

      for (const spec of BLOCK_SPECS) {
        this.counts.set(spec.id, 0);
      }

      const d = this._dummy;
      const wrappedOriginS = wrapTrackS(originS);
      let plinthCount = 0;

      for (const b of world.values()) {
        const ds = signedTrackDelta(b.gz + 0.5, wrappedOriginS);
        if (ds < -RENDER_RANGE_S || ds > RENDER_RANGE_S) continue;
        const dx = b.gx + 0.5 - originX;
        if (dx < -RENDER_RANGE_S || dx > RENDER_RANGE_S) continue;

        const c = this.counts.get(b.type) ?? 0;
        if (c >= MAX_INSTANCES_PER_TYPE) continue;

        const inst = this.meshes.get(b.type)!;
        const dmgRatio = world.getBlockDamageRatio(b.gx, b.gy, b.gz);
        if (dmgRatio > 0.01) {
          const shrink = 1.0 - dmgRatio * 0.12;
          const sign = ((b.gx + b.gz) & 1) === 0 ? 1 : -1;
          d.position.set(dx, b.gy + 0.5 * shrink - originY, -ds);
          d.rotation.set(dmgRatio * 0.09 * sign, dmgRatio * 0.07 * -sign, dmgRatio * 0.08 * sign);
          d.scale.set(shrink, shrink, shrink);
        } else {
          d.position.set(dx, b.gy + 0.5 - originY, -ds);
          d.rotation.set(0, 0, 0);
          d.scale.set(1, 1, 1);
        }
        d.updateMatrix();
        inst.setMatrixAt(c, d.matrix);
        this.counts.set(b.type, c + 1);

        // Add grounded footing plinth beneath ground-layer blocks on sloped road/terrain
        // so blocks sit 100% above the road without sinking or leaving floating slope corners.
        if (plinthCount < MAX_PLINTH_INSTANCES && !world.hasBlock(b.gx, b.gy - 1, b.gz)) {
          const centerGround = openWorldGroundY(b.gx + 0.5, b.gz + 0.5);
          const gap = b.gy - centerGround;
          if (gap > -0.14 && gap < 1.05) {
            const lowGround = Math.min(
              centerGround,
              openWorldGroundY(b.gx + 0.05, b.gz + 0.05),
              openWorldGroundY(b.gx + 0.95, b.gz + 0.05),
              openWorldGroundY(b.gx + 0.05, b.gz + 0.95),
              openWorldGroundY(b.gx + 0.95, b.gz + 0.95)
            );
            if (b.gy > lowGround + 0.01) {
              const bottomY = lowGround - 0.14;
              const topY = b.gy + 0.01;
              d.position.set(dx, (bottomY + topY) * 0.5 - originY, -ds);
              d.rotation.set(0, 0, 0);
              d.scale.set(0.96, topY - bottomY, 0.96);
              d.updateMatrix();
              this.plinthInst.setMatrixAt(plinthCount++, d.matrix);
            }
          }
        }
      }

      for (const spec of BLOCK_SPECS) {
        const inst = this.meshes.get(spec.id)!;
        const c = this.counts.get(spec.id) ?? 0;
        const prev = inst.count;
        inst.count = c;
        if (c > 0 || prev > 0) {
          inst.instanceMatrix.needsUpdate = true;
        }
      }
      const prevPlinth = this.plinthInst.count;
      this.plinthInst.count = plinthCount;
      if (plinthCount > 0 || prevPlinth > 0) {
        this.plinthInst.instanceMatrix.needsUpdate = true;
      }
    }

    if (showAim && aimHit) {
      const wrappedOriginS = wrapTrackS(originS);
      if (aimHit.hitType === 'block') {
        const dsBlock = signedTrackDelta(aimHit.gz + 0.5, wrappedOriginS);
        this.targetWire.position.set(
          aimHit.gx + 0.5 - originX,
          aimHit.gy + 0.5 - originY,
          -dsBlock
        );
        this.targetWire.visible = true;
      } else {
        this.targetWire.visible = false;
      }

      const dsPlace = signedTrackDelta(aimHit.placeZ + 0.5, wrappedOriginS);
      const px = aimHit.placeX + 0.5 - originX;
      const py = aimHit.placeY + 0.5 - originY;
      this.placeGhost.position.set(px, py, -dsPlace);
      this.placeGhostMat.color.setHex(
        canPlace ? BLOCK_SPEC_BY_ID[selectedBlock].particleHex : 0xff3b5c
      );
      this.placeGhostMat.opacity = canPlace ? 0.34 : 0.24;
      this.placeGhost.visible = true;
      this.placeWire.position.set(px, py, -dsPlace);
      (this.placeWire.material as THREE.LineBasicMaterial).color.setHex(
        canPlace ? 0xffe066 : 0xff3b5c
      );
      this.placeWire.visible = true;
    } else {
      this.targetWire.visible = false;
      this.placeGhost.visible = false;
      this.placeWire.visible = false;
    }
  }
}
