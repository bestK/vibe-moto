import * as THREE from 'three';
import { canvasToDataTexture } from './CanvasTextureUtils';
import { getRealPbrBank, loadPbrTextureSetInstance, type RealPbrBank } from './PbrAssets';
import {
  openWorldGroundY,
  roadToWorldAbs,
  sampleRoadFrame,
  signedTrackDelta,
  worldAbsToLocal,
  type RoadFrame,
  type WorldAbsPos,
} from './RoadMath';

/**
 * Spatial configuration & world-space coordinates for the 维多利亚娱乐城 (Victoria Arcade) landmark.
 *
 * Coordinate convention (matching `RoadMath.ts`):
 * - `worldX`, `worldY`, `worldS`: open-world Euclidean coordinates passed to `worldAbsToLocal` /
 *   `openWorldGroundY` / `WorldMapModal` / `MinimapHud` (`worldS` increases forward along highway).
 * - `worldZ = -worldS`: standard Three.js `-Z` forward world coordinate (matching `RoadFrame.z`).
 * - `entranceWorldX`, `entranceWorldY`, `entranceWorldS` / `entranceWorldZ`: exact center of the
 *   front plaza holographic entrance beacon ring facing the highway.
 */
export interface ArcadeCityConfig {
  readonly roadS: number;
  readonly roadXOffset: number;
  readonly worldX: number;
  readonly worldY: number;
  readonly worldZ: number;
  readonly worldS: number;
  readonly entranceWorldX: number;
  readonly entranceWorldY: number;
  readonly entranceWorldZ: number;
  readonly entranceWorldS: number;
  readonly interactRadius: number;
  readonly colliderHalfW: number;
  readonly colliderHalfD: number;
  readonly rotationY: number;
}

export interface ArcadeCityLocation {
  roadS: number;
  worldX: number;
  worldY: number;
  worldZ: number;
  worldS: number;
  entranceX: number;
  entranceY: number;
  entranceZ: number;
  entranceS: number;
  interactRadius: number;
  halfW: number;
  halfD: number;
  rotationY: number;
}

export interface ArcadeCityRig {
  group: THREE.Group;
  update(timeSec: number): void;
  dispose(): void;
  getEntrancePos(): { x: number; y: number; z: number };
  getWorldBounds(): { x: number; z: number; halfW: number; halfD: number };
  /**
   * Positions `group` in floating-origin local Three.js space via `worldAbsToLocal` and toggles
   * visibility within highway draw range. Returns whether the landmark is currently visible.
   */
  syncWorldPosition(originS: number, originX: number, originY: number): boolean;
}

// Local entrance beacon offset along building +Z (front facing the highway)
const ENTRANCE_LOCAL_Z = 10.8;
// Main solid building footprint half-extents (excludes open rideable front plaza apron)
const BUILDING_LOCAL_HALF_X = 13.6;
const BUILDING_LOCAL_HALF_Z = 6.6;

function computeArcadeCityConfig(): ArcadeCityConfig {
  const roadS = 135;
  const roadXOffset = 28;

  const frame: RoadFrame = {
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
  sampleRoadFrame(roadS, frame);

  const absPos: WorldAbsPos = { wx: 0, wy: 0, ws: 0 };
  roadToWorldAbs(roadS, roadXOffset, 0, absPos);

  const worldX = absPos.wx;
  const worldS = absPos.ws;
  const worldZ = -worldS;
  const worldY = openWorldGroundY(worldX, worldS);

  // Local +Z (building front) points directly toward the highway (-rx, 0, -rz)
  const rotationY = Math.atan2(-frame.rx, -frame.rz);
  const cosR = Math.cos(rotationY);
  const sinR = Math.sin(rotationY);

  // Transform local (0, 0, ENTRANCE_LOCAL_Z) into world space
  const entranceWorldX = worldX + ENTRANCE_LOCAL_Z * sinR;
  const entranceWorldZ = worldZ + ENTRANCE_LOCAL_Z * cosR;
  const entranceWorldS = -entranceWorldZ;
  const entranceWorldY = openWorldGroundY(entranceWorldX, entranceWorldS);

  // World-space AABB half-extents of the rotated building structure
  const colliderHalfW =
    Math.abs(BUILDING_LOCAL_HALF_X * cosR) + Math.abs(BUILDING_LOCAL_HALF_Z * sinR);
  const colliderHalfD =
    Math.abs(BUILDING_LOCAL_HALF_X * sinR) + Math.abs(BUILDING_LOCAL_HALF_Z * cosR);

  return {
    roadS,
    roadXOffset,
    worldX,
    worldY,
    worldZ,
    worldS,
    entranceWorldX,
    entranceWorldY,
    entranceWorldZ,
    entranceWorldS,
    interactRadius: 14,
    colliderHalfW,
    colliderHalfD,
    rotationY,
  };
}

export const ARCADE_CITY_CONFIG: ArcadeCityConfig = computeArcadeCityConfig();

export function getArcadeCityLocation(): ArcadeCityLocation {
  const c = ARCADE_CITY_CONFIG;
  return {
    roadS: c.roadS,
    worldX: c.worldX,
    worldY: c.worldY,
    worldZ: c.worldZ,
    worldS: c.worldS,
    entranceX: c.entranceWorldX,
    entranceY: c.entranceWorldY,
    entranceZ: c.entranceWorldZ,
    entranceS: c.entranceWorldS,
    interactRadius: c.interactRadius,
    halfW: c.colliderHalfW,
    halfD: c.colliderHalfD,
    rotationY: c.rotationY,
  };
}

// ---------------------------------------------------------------------------
// Geometry Merging Helpers (box-projected meters UVs -> zero PBR stretching)
// ---------------------------------------------------------------------------

interface BoxSpec {
  w: number;
  h: number;
  d: number;
  x: number;
  y: number;
  z: number;
  colorHex?: number;
}

function mergeBoxes(
  parts: readonly BoxSpec[],
  options?: { withVertexColors?: boolean; tileMeters?: number }
): THREE.BufferGeometry {
  const withVertexColors = options?.withVertexColors ?? false;
  const tileMeters = options?.tileMeters ?? 0;
  const boxVerts = 24;
  const boxIndices = 36;
  const totalVerts = parts.length * boxVerts;
  const totalIndices = parts.length * boxIndices;

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);
  const colors = withVertexColors ? new Float32Array(totalVerts * 3) : null;
  const indices = totalVerts > 65535 ? new Uint32Array(totalIndices) : new Uint16Array(totalIndices);
  const tmpColor = new THREE.Color();

  for (let p = 0; p < parts.length; p++) {
    const part = parts[p];
    const g = new THREE.BoxGeometry(part.w, part.h, part.d);
    g.translate(part.x, part.y, part.z);

    const posArr = g.attributes.position.array as Float32Array;
    const normArr = g.attributes.normal.array as Float32Array;
    const uvArr = g.attributes.uv.array as Float32Array;
    const idxArr = g.index!.array;

    if (tileMeters > 0) {
      // Scale UVs per BoxGeometry face (+X, -X, +Y, -Y, +Z, -Z) into physical meters
      const invTile = 1 / tileMeters;
      const faceScaleU = [part.d, part.d, part.w, part.w, part.w, part.w];
      const faceScaleV = [part.h, part.h, part.d, part.d, part.h, part.h];
      for (let f = 0; f < 6; f++) {
        const su = faceScaleU[f] * invTile;
        const sv = faceScaleV[f] * invTile;
        for (let v = 0; v < 4; v++) {
          const ui = (f * 4 + v) * 2;
          uvArr[ui] *= su;
          uvArr[ui + 1] *= sv;
        }
      }
    }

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

interface PortalQuadSpec {
  x: number;
  y: number;
  z: number;
  w: number;
  h: number;
  u0: number;
  u1: number;
}

/**
 * Merges multiple front-facing (+Z) planar portal panels sharing a horizontal texture atlas
 * into 1 single draw call.
 */
function mergePortalQuads(quads: readonly PortalQuadSpec[]): THREE.BufferGeometry {
  const n = quads.length;
  const positions = new Float32Array(n * 4 * 3);
  const normals = new Float32Array(n * 4 * 3);
  const uvs = new Float32Array(n * 4 * 2);
  const indices = new Uint16Array(n * 6);

  for (let i = 0; i < n; i++) {
    const q = quads[i];
    const hw = q.w * 0.5;
    const hh = q.h * 0.5;
    const vOff = i * 4;

    // Bottom-left, bottom-right, top-right, top-left
    const coords = [
      [q.x - hw, q.y - hh, q.z, q.u0, 0],
      [q.x + hw, q.y - hh, q.z, q.u1, 0],
      [q.x + hw, q.y + hh, q.z, q.u1, 1],
      [q.x - hw, q.y + hh, q.z, q.u0, 1],
    ];
    for (let k = 0; k < 4; k++) {
      const vi = (vOff + k) * 3;
      const ui = (vOff + k) * 2;
      positions[vi] = coords[k][0];
      positions[vi + 1] = coords[k][1];
      positions[vi + 2] = coords[k][2];
      normals[vi] = 0;
      normals[vi + 1] = 0;
      normals[vi + 2] = 1;
      uvs[ui] = coords[k][3];
      uvs[ui + 1] = coords[k][4];
    }

    const iOff = i * 6;
    indices[iOff] = vOff;
    indices[iOff + 1] = vOff + 1;
    indices[iOff + 2] = vOff + 2;
    indices[iOff + 3] = vOff;
    indices[iOff + 4] = vOff + 2;
    indices[iOff + 5] = vOff + 3;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  return geo;
}

// ---------------------------------------------------------------------------
// Crisp Procedural CanvasTexture Signage & Hologram Generators
// ---------------------------------------------------------------------------

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D | null] {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  return [canvas, canvas.getContext('2d')];
}

function finalizeCanvasTexture(
  canvas: HTMLCanvasElement,
  repeat = false
): THREE.Texture {
  return canvasToDataTexture(canvas, {
    colorSpace: THREE.SRGBColorSpace,
    wrapS: repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping,
    wrapT: repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping,
    magFilter: THREE.LinearFilter,
    minFilter: THREE.LinearMipmapLinearFilter,
    generateMipmaps: true,
    anisotropy: 8,
  });
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const rr = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  ctx.lineTo(x + rr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
  ctx.lineTo(x, y + rr);
  ctx.quadraticCurveTo(x, y, x + rr, y);
  ctx.closePath();
}

function createMainMarqueeTexture(): THREE.Texture {
  const W = 1024;
  const H = 256;
  const [canvas, ctx] = makeCanvas(W, H);
  if (!ctx) return finalizeCanvasTexture(canvas);

  // Rich cyber-arcade deep navy backdrop
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#091024');
  bg.addColorStop(0.5, '#13183a');
  bg.addColorStop(1, '#1a0f2e');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // Subtle horizontal scanlines + diagonal cyber grid
  ctx.strokeStyle = 'rgba(56, 226, 212, 0.08)';
  ctx.lineWidth = 1;
  for (let x = -H; x < W + H; x += 36) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x + H * 0.6, H);
    ctx.stroke();
  }
  ctx.fillStyle = 'rgba(0, 0, 0, 0.16)';
  for (let y = 0; y < H; y += 6) {
    ctx.fillRect(0, y, W, 2);
  }

  // Dual radial corner blooms (cyan on left for Snowball, amber on right for CS 1.6)
  const leftGlow = ctx.createRadialGradient(130, 128, 10, 130, 128, 220);
  leftGlow.addColorStop(0, 'rgba(34, 243, 230, 0.36)');
  leftGlow.addColorStop(1, 'rgba(34, 243, 230, 0)');
  ctx.fillStyle = leftGlow;
  ctx.fillRect(0, 0, 400, H);

  const rightGlow = ctx.createRadialGradient(W - 130, 128, 10, W - 130, 128, 220);
  rightGlow.addColorStop(0, 'rgba(255, 168, 38, 0.36)');
  rightGlow.addColorStop(1, 'rgba(255, 168, 38, 0)');
  ctx.fillStyle = rightGlow;
  ctx.fillRect(W - 400, 0, 400, H);

  // Outer glowing cyan/magenta neon double frame
  ctx.save();
  const borderGrad = ctx.createLinearGradient(0, 0, W, 0);
  borderGrad.addColorStop(0, '#22f3e6');
  borderGrad.addColorStop(0.5, '#ff3366');
  borderGrad.addColorStop(1, '#ffaa22');
  ctx.strokeStyle = borderGrad;
  ctx.lineWidth = 8;
  ctx.shadowColor = '#22f3e6';
  ctx.shadowBlur = 18;
  drawRoundedRectPath(ctx, 12, 12, W - 24, H - 24, 18);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(255, 220, 110, 0.72)';
  ctx.lineWidth = 2.5;
  ctx.shadowColor = '#ffaa22';
  ctx.shadowBlur = 8;
  drawRoundedRectPath(ctx, 24, 24, W - 48, H - 48, 12);
  ctx.stroke();
  ctx.restore();

  // Left snowflake emblem medallion
  ctx.save();
  ctx.translate(82, 124);
  ctx.strokeStyle = '#38f2e8';
  ctx.lineWidth = 4;
  ctx.shadowColor = '#38f2e8';
  ctx.shadowBlur = 14;
  ctx.beginPath();
  ctx.arc(0, 0, 36, 0, Math.PI * 2);
  ctx.stroke();
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI) / 3;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(Math.cos(a) * 24, Math.sin(a) * 24);
    ctx.stroke();
  }
  ctx.restore();

  // Right tactical crosshair emblem medallion
  ctx.save();
  ctx.translate(W - 82, 124);
  ctx.strokeStyle = '#ff9f1c';
  ctx.lineWidth = 4;
  ctx.shadowColor = '#ff9f1c';
  ctx.shadowBlur = 14;
  ctx.beginPath();
  ctx.arc(0, 0, 36, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(0, 0, 14, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(-28, 0);
  ctx.lineTo(-8, 0);
  ctx.moveTo(8, 0);
  ctx.lineTo(28, 0);
  ctx.moveTo(0, -28);
  ctx.lineTo(0, -8);
  ctx.moveTo(0, 8);
  ctx.lineTo(0, 28);
  ctx.stroke();
  ctx.restore();

  // Main headline: 维多利亚娱乐城 // VICTORIA ARCADE
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '900 50px "PingFang SC", "Microsoft YaHei", "Segoe UI", system-ui, sans-serif';
  ctx.shadowColor = '#ff2e63';
  ctx.shadowBlur = 24;
  ctx.fillStyle = '#fff9eb';
  ctx.fillText('维多利亚娱乐城 // VICTORIA ARCADE', W * 0.5, 98, W - 264);

  // Crisp bright highlight pass
  ctx.shadowColor = '#22f3e6';
  ctx.shadowBlur = 8;
  const textGrad = ctx.createLinearGradient(0, 62, 0, 134);
  textGrad.addColorStop(0, '#ffffff');
  textGrad.addColorStop(0.55, '#eefcff');
  textGrad.addColorStop(1, '#ffd97d');
  ctx.fillStyle = textGrad;
  ctx.fillText('维多利亚娱乐城 // VICTORIA ARCADE', W * 0.5, 98, W - 264);
  ctx.restore();

  // Subtitle pill bar
  ctx.save();
  drawRoundedRectPath(ctx, 152, 158, W - 304, 54, 27);
  ctx.fillStyle = 'rgba(7, 14, 34, 0.85)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(56, 226, 212, 0.85)';
  ctx.lineWidth = 2.5;
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '800 28px "PingFang SC", "Microsoft YaHei", system-ui, sans-serif';
  ctx.shadowColor = '#22f3e6';
  ctx.shadowBlur = 10;
  ctx.fillStyle = '#7bf7ee';
  ctx.fillText('雪球吞噬大作战 · CS 1.6 真人联机厅 · 6大房间', W * 0.5, 186, W - 340);
  ctx.restore();

  return finalizeCanvasTexture(canvas);
}

function createWingSignTexture(kind: 'snowball' | 'cs16'): THREE.Texture {
  const W = 1024;
  const H = 256;
  const [canvas, ctx] = makeCanvas(W, H);
  if (!ctx) return finalizeCanvasTexture(canvas);

  const isSnow = kind === 'snowball';
  const accent = isSnow ? '#38f2e8' : '#ff9f1c';
  const accentSoft = isSnow ? 'rgba(56, 242, 232, 0.28)' : 'rgba(255, 159, 28, 0.28)';
  const bg0 = isSnow ? '#071b30' : '#1b140d';
  const bg1 = isSnow ? '#0e3456' : '#332010';

  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, bg0);
  bg.addColorStop(0.5, bg1);
  bg.addColorStop(1, bg0);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // Subtle top/bottom accent stripes
  ctx.fillStyle = accentSoft;
  ctx.fillRect(0, 0, W, 16);
  ctx.fillRect(0, H - 16, W, 16);

  // Diagonal warning/ice chevrons on flanks
  ctx.save();
  ctx.fillStyle = accentSoft;
  for (let i = 0; i < 4; i++) {
    const xL = 26 + i * 22;
    ctx.beginPath();
    ctx.moveTo(xL, 28);
    ctx.lineTo(xL + 12, 28);
    ctx.lineTo(xL + 26, H - 28);
    ctx.lineTo(xL + 14, H - 28);
    ctx.closePath();
    ctx.fill();

    const xR = W - 40 - i * 22;
    ctx.beginPath();
    ctx.moveTo(xR, 28);
    ctx.lineTo(xR + 12, 28);
    ctx.lineTo(xR - 2, H - 28);
    ctx.lineTo(xR - 14, H - 28);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  // Glowing neon frame
  ctx.save();
  ctx.strokeStyle = accent;
  ctx.lineWidth = 8;
  ctx.shadowColor = accent;
  ctx.shadowBlur = 18;
  drawRoundedRectPath(ctx, 14, 14, W - 28, H - 28, 16);
  ctx.stroke();
  ctx.restore();

  // Headline
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '900 50px "PingFang SC", "Microsoft YaHei", system-ui, sans-serif';
  ctx.shadowColor = accent;
  ctx.shadowBlur = 18;
  ctx.fillStyle = '#ffffff';
  const title = isSnow
    ? '雪球吞噬大作战 · SNOWBALL (3 ROOMS)'
    : 'CS 1.6 · COUNTER-STRIKE (3 ROOMS)';
  ctx.fillText(title, W * 0.5, 96);
  ctx.restore();

  // 3 room badges along lower row
  const rooms = isSnow
    ? ['01 冰原初雪', '02 霜刺裂谷', '03 极光冰核']
    : ['01 de_dust2', '02 cs_italy', '03 fy_iceworld'];
  const pillW = 248;
  const pillH = 52;
  const gap = 28;
  const startX = (W - (pillW * 3 + gap * 2)) * 0.5;

  for (let i = 0; i < 3; i++) {
    const px = startX + i * (pillW + gap);
    const py = 160;
    ctx.save();
    drawRoundedRectPath(ctx, px, py, pillW, pillH, 12);
    ctx.fillStyle = 'rgba(6, 12, 24, 0.82)';
    ctx.fill();
    ctx.strokeStyle = accent;
    ctx.lineWidth = 3;
    ctx.shadowColor = accent;
    ctx.shadowBlur = 10;
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '800 26px "PingFang SC", "Microsoft YaHei", monospace';
    ctx.fillStyle = isSnow ? '#aefcf7' : '#ffe0a3';
    ctx.fillText(rooms[i], px + pillW * 0.5, py + pillH * 0.5 + 1);
    ctx.restore();
  }

  return finalizeCanvasTexture(canvas);
}

function createEntryBannerTexture(): THREE.Texture {
  const W = 1024;
  const H = 192;
  const [canvas, ctx] = makeCanvas(W, H);
  if (!ctx) return finalizeCanvasTexture(canvas);

  const bg = ctx.createLinearGradient(0, 0, W, 0);
  bg.addColorStop(0, '#130b24');
  bg.addColorStop(0.5, '#251033');
  bg.addColorStop(1, '#130b24');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  ctx.save();
  ctx.strokeStyle = '#ffd166';
  ctx.lineWidth = 7;
  ctx.shadowColor = '#ff2e63';
  ctx.shadowBlur = 16;
  drawRoundedRectPath(ctx, 12, 12, W - 24, H - 24, 16);
  ctx.stroke();
  ctx.restore();

  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '900 42px "PingFang SC", "Microsoft YaHei", system-ui, sans-serif';
  ctx.shadowColor = '#ffd166';
  ctx.shadowBlur = 16;
  ctx.fillStyle = '#fff5d6';
  ctx.fillText('VICTORIA ARCADE  //  按 [E] 进入维多利亚娱乐城', W * 0.5, H * 0.5 + 2, W - 80);
  ctx.restore();

  return finalizeCanvasTexture(canvas);
}

function createRoomPortalsAtlas(kind: 'snowball' | 'cs16'): THREE.Texture {
  const W = 768;
  const H = 384;
  const [canvas, ctx] = makeCanvas(W, H);
  if (!ctx) return finalizeCanvasTexture(canvas);

  const isSnow = kind === 'snowball';
  const accent = isSnow ? '#38f2e8' : '#ff9f1c';
  const accentDeep = isSnow ? '#0d4f73' : '#63350c';
  const panelBg = isSnow ? '#071a2b' : '#1a140e';
  const subLabels = isSnow ? ['冰原初雪', '霜刺裂谷', '极光冰核'] : ['de_dust2', 'cs_italy', 'fy_iceworld'];
  const statusText = isSnow ? 'OPEN' : 'LIVE';

  ctx.fillStyle = panelBg;
  ctx.fillRect(0, 0, W, H);

  const colW = W / 3;
  for (let i = 0; i < 3; i++) {
    const ox = i * colW;
    const num = `0${i + 1}`;

    // Dark recessed doorway shell
    ctx.fillStyle = panelBg;
    ctx.fillRect(ox, 0, colW, H);

    // Glowing portal interior gradient
    const innerG = ctx.createLinearGradient(ox + 20, 20, ox + 20, H - 16);
    innerG.addColorStop(0, accent);
    innerG.addColorStop(0.28, accentDeep);
    innerG.addColorStop(1, '#050a14');
    drawRoundedRectPath(ctx, ox + 20, 20, colW - 40, H - 36, 18);
    ctx.fillStyle = innerG;
    ctx.fill();

    // Neon portal frame outline
    ctx.save();
    ctx.strokeStyle = accent;
    ctx.lineWidth = 6;
    ctx.shadowColor = accent;
    ctx.shadowBlur = 16;
    drawRoundedRectPath(ctx, ox + 20, 20, colW - 40, H - 36, 18);
    ctx.stroke();
    ctx.restore();

    // Vertical cyber glass seam
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.25)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(ox + colW * 0.5, 175);
    ctx.lineTo(ox + colW * 0.5, H - 22);
    ctx.stroke();

    // Top status pill
    ctx.save();
    drawRoundedRectPath(ctx, ox + 58, 38, colW - 116, 36, 18);
    ctx.fillStyle = 'rgba(4, 10, 20, 0.88)';
    ctx.fill();
    ctx.strokeStyle = isSnow ? '#5efce8' : '#ffd166';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '800 20px monospace';
    ctx.fillStyle = isSnow ? '#7bf7ee' : '#ffd166';
    ctx.fillText(`ROOM ${num} · ${statusText}`, ox + colW * 0.5, 57);
    ctx.restore();

    // Big crisp glowing room number ("01", "02", "03")
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '900 108px "Segoe UI", system-ui, monospace';
    ctx.shadowColor = accent;
    ctx.shadowBlur = 22;
    ctx.fillStyle = '#ffffff';
    ctx.fillText(num, ox + colW * 0.5, 168);
    ctx.restore();

    // Room name plate near lower half
    ctx.save();
    drawRoundedRectPath(ctx, ox + 36, 254, colW - 72, 48, 10);
    ctx.fillStyle = 'rgba(6, 12, 22, 0.85)';
    ctx.fill();
    ctx.strokeStyle = accent;
    ctx.lineWidth = 2.5;
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '800 26px "PingFang SC", "Microsoft YaHei", monospace';
    ctx.fillStyle = '#ffffff';
    ctx.fillText(subLabels[i], ox + colW * 0.5, 279);
    ctx.restore();

    // Door handles
    ctx.fillStyle = '#e6f2ff';
    ctx.fillRect(ox + colW * 0.5 - 16, 316, 6, 34);
    ctx.fillRect(ox + colW * 0.5 + 10, 316, 6, 34);
  }

  return finalizeCanvasTexture(canvas);
}

function createBeaconRingTexture(): THREE.Texture {
  const S = 512;
  const [canvas, ctx] = makeCanvas(S, S);
  if (!ctx) return finalizeCanvasTexture(canvas);

  const cx = S * 0.5;
  const cy = S * 0.5;
  ctx.clearRect(0, 0, S, S);

  // Soft radial cyan/gold floor glow
  const glow = ctx.createRadialGradient(cx, cy, 110, cx, cy, 248);
  glow.addColorStop(0, 'rgba(34, 243, 230, 0.04)');
  glow.addColorStop(0.55, 'rgba(34, 243, 230, 0.34)');
  glow.addColorStop(0.82, 'rgba(255, 184, 48, 0.52)');
  glow.addColorStop(1, 'rgba(255, 184, 48, 0)');
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(cx, cy, 248, 0, Math.PI * 2);
  ctx.fill();

  // Segmented outer tech arcs
  ctx.save();
  ctx.lineWidth = 14;
  ctx.lineCap = 'round';
  for (let i = 0; i < 8; i++) {
    const a0 = (i * Math.PI) / 4 + 0.08;
    const a1 = a0 + Math.PI / 4 - 0.24;
    ctx.strokeStyle = i % 2 === 0 ? '#38f2e8' : '#ffd166';
    ctx.shadowColor = ctx.strokeStyle;
    ctx.shadowBlur = 14;
    ctx.beginPath();
    ctx.arc(cx, cy, 212, a0, a1);
    ctx.stroke();
  }

  // Inner dashed ring
  ctx.lineWidth = 6;
  ctx.strokeStyle = '#ff4d79';
  ctx.shadowColor = '#ff4d79';
  ctx.shadowBlur = 10;
  for (let i = 0; i < 16; i++) {
    const a0 = (i * Math.PI) / 8 + 0.05;
    const a1 = a0 + 0.22;
    ctx.beginPath();
    ctx.arc(cx, cy, 166, a0, a1);
    ctx.stroke();
  }
  ctx.restore();

  return finalizeCanvasTexture(canvas);
}

function createBeaconAuraTexture(): THREE.Texture {
  const W = 256;
  const H = 256;
  const [canvas, ctx] = makeCanvas(W, H);
  if (!ctx) return finalizeCanvasTexture(canvas, true);

  ctx.clearRect(0, 0, W, H);
  const grad = ctx.createLinearGradient(0, H, 0, 0);
  grad.addColorStop(0, 'rgba(56, 242, 232, 0.68)');
  grad.addColorStop(0.32, 'rgba(255, 198, 72, 0.30)');
  grad.addColorStop(0.72, 'rgba(255, 46, 99, 0.12)');
  grad.addColorStop(1, 'rgba(56, 242, 232, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);

  // Vertical cyber energy ribbons (seamless around cylinder when rotating Y)
  for (let i = 0; i < 8; i++) {
    const x = i * (W / 8) + 6;
    const colG = ctx.createLinearGradient(0, H, 0, 0);
    colG.addColorStop(0, i % 2 === 0 ? 'rgba(123, 247, 238, 0.55)' : 'rgba(255, 209, 102, 0.50)');
    colG.addColorStop(0.65, 'rgba(255, 255, 255, 0.08)');
    colG.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = colG;
    ctx.fillRect(x, 0, 10, H);
  }

  return finalizeCanvasTexture(canvas, true);
}

function createHoloGateSignTexture(): THREE.Texture {
  const W = 512;
  const H = 160;
  const [canvas, ctx] = makeCanvas(W, H);
  if (!ctx) return finalizeCanvasTexture(canvas);

  ctx.clearRect(0, 0, W, H);

  ctx.save();
  drawRoundedRectPath(ctx, 10, 10, W - 20, H - 20, 22);
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, 'rgba(8, 22, 46, 0.88)');
  bg.addColorStop(1, 'rgba(32, 12, 44, 0.88)');
  ctx.fillStyle = bg;
  ctx.fill();

  const bGrad = ctx.createLinearGradient(0, 0, W, 0);
  bGrad.addColorStop(0, '#38f2e8');
  bGrad.addColorStop(0.5, '#ffd166');
  bGrad.addColorStop(1, '#ff3366');
  ctx.strokeStyle = bGrad;
  ctx.lineWidth = 6;
  ctx.shadowColor = '#38f2e8';
  ctx.shadowBlur = 14;
  ctx.stroke();
  ctx.restore();

  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '900 36px "PingFang SC", "Microsoft YaHei", system-ui, sans-serif';
  ctx.shadowColor = '#38f2e8';
  ctx.shadowBlur = 14;
  ctx.fillStyle = '#ffffff';
  ctx.fillText('维多利亚娱乐城入口', W * 0.5, 58, W - 56);

  ctx.font = '800 22px "Segoe UI", system-ui, monospace';
  ctx.shadowColor = '#ffd166';
  ctx.shadowBlur = 10;
  ctx.fillStyle = '#ffe184';
  ctx.fillText('VICTORIA ARCADE · [E] ENTER', W * 0.5, 112, W - 56);
  ctx.restore();

  return finalizeCanvasTexture(canvas);
}

// ---------------------------------------------------------------------------
// Landmark Factory
// ---------------------------------------------------------------------------

/**
 * Procedural 512x512 curtain-wall facade set (4 x 4 window panes of 2.2 m, box-projected at 8.8 m tiles):
 * - map: brushed-silver mullion frames + clean sky-blue reflective glass with soft vertical sky gradient
 * - emissiveMap: warm lit interiors / cool office panes / dark empty rooms (HDR emissive for selective bloom)
 * - roughnessMap: mirror-smooth glass (0.05) vs satin anodised frames (0.42)
 */
function createGlassFacadeTextures(): {
  map: THREE.Texture;
  emissiveMap: THREE.Texture;
  roughnessMap: THREE.Texture;
} {
  const S = 512;
  const P = 128; // pane pitch
  const F = 7; // frame thickness
  const [mc, m] = makeCanvas(S, S);
  const [ec, e] = makeCanvas(S, S);
  const [rc, r] = makeCanvas(S, S);
  let seed = 1337;
  const rnd = (): number => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  if (m && e && r) {
    m.fillStyle = '#d6dde6';
    m.fillRect(0, 0, S, S);
    e.fillStyle = '#000000';
    e.fillRect(0, 0, S, S);
    r.fillStyle = 'rgb(107,107,107)';
    r.fillRect(0, 0, S, S);
    for (let py = 0; py < 4; py++) {
      for (let px = 0; px < 4; px++) {
        const x0 = px * P + F;
        const y0 = py * P + F;
        const w = P - F * 2;
        const h = P - F * 2;
        // Sky-blue reflective glass with slight per-pane tint variation & diagonal sheen streak
        const g = m.createLinearGradient(0, y0, 0, y0 + h);
        const tint = rnd() * 0.12;
        g.addColorStop(0, `rgb(${Math.round(70 + tint * 60)},${Math.round(128 + tint * 50)},${Math.round(196 + tint * 30)})`);
        g.addColorStop(0.55, `rgb(${Math.round(104 + tint * 60)},${Math.round(168 + tint * 40)},${Math.round(226 + tint * 20)})`);
        g.addColorStop(1, `rgb(${Math.round(150 + tint * 40)},${Math.round(204 + tint * 30)},${Math.round(240)})`);
        m.fillStyle = g;
        m.fillRect(x0, y0, w, h);
        m.save();
        m.beginPath();
        m.rect(x0, y0, w, h);
        m.clip();
        m.globalAlpha = 0.18;
        m.fillStyle = '#ffffff';
        m.beginPath();
        const sx = x0 + rnd() * w * 0.6;
        m.moveTo(sx, y0 + h);
        m.lineTo(sx + 18, y0 + h);
        m.lineTo(sx + 58, y0);
        m.lineTo(sx + 40, y0);
        m.closePath();
        m.fill();
        m.restore();
        // Inner pane transom
        m.fillStyle = '#c2cbd6';
        m.fillRect(x0, y0 + Math.round(h * 0.72), w, 3);

        r.fillStyle = 'rgb(13,13,13)';
        r.fillRect(x0, y0, w, h);
        r.fillStyle = 'rgb(107,107,107)';
        r.fillRect(x0, y0 + Math.round(h * 0.72), w, 3);

        // Interior lighting
        const roll = rnd();
        if (roll < 0.42) {
          // Warm lit lounge / arcade interior: ceiling light bar + warm falloff + furniture silhouettes
          const ig = e.createLinearGradient(0, y0, 0, y0 + h);
          ig.addColorStop(0, 'rgb(255,214,150)');
          ig.addColorStop(0.18, 'rgb(236,170,96)');
          ig.addColorStop(1, 'rgb(96,54,26)');
          e.fillStyle = ig;
          e.fillRect(x0, y0, w, h);
          e.fillStyle = 'rgb(255,240,210)';
          e.fillRect(x0 + 10, y0 + 6, w - 20, 5);
          e.fillStyle = 'rgba(20,12,8,0.75)';
          const n = 2 + Math.floor(rnd() * 3);
          for (let k = 0; k < n; k++) {
            const fw = 10 + rnd() * 26;
            const fh = 14 + rnd() * 30;
            e.fillRect(x0 + rnd() * (w - fw), y0 + h - fh, fw, fh);
          }
        } else if (roll < 0.62) {
          // Cool white office / neon-arcade glow
          const ig = e.createLinearGradient(0, y0, 0, y0 + h);
          ig.addColorStop(0, 'rgb(190,232,255)');
          ig.addColorStop(1, 'rgb(40,70,96)');
          e.fillStyle = ig;
          e.fillRect(x0, y0, w, h);
          e.fillStyle = rnd() < 0.5 ? 'rgb(56,226,255)' : 'rgb(255,122,24)';
          e.fillRect(x0 + 8, y0 + h * 0.4, w - 16, 4);
        } else {
          // Dark room: faint ambient so glass still reads as depth, not flat paint
          e.fillStyle = 'rgb(14,18,26)';
          e.fillRect(x0, y0, w, h);
        }
      }
    }
  }
  const map = finalizeCanvasTexture(mc, true);
  const emissiveMap = finalizeCanvasTexture(ec, true);
  const roughnessMap = finalizeCanvasTexture(rc, true);
  roughnessMap.colorSpace = THREE.NoColorSpace;
  return { map, emissiveMap, roughnessMap };
}

export function createArcadeCityLandmark(pbrBank?: RealPbrBank): ArcadeCityRig {
  const bank = pbrBank ?? getRealPbrBank();
  const group = new THREE.Group();
  group.name = 'arcade_city_landmark';

  // Track ONLY resources created by this landmark (never dispose shared pbrBank textures!)
  const ownedGeos: THREE.BufferGeometry[] = [];
  const ownedMats: THREE.Material[] = [];
  const ownedTexs: THREE.Texture[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    ownedGeos.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    ownedMats.push(m);
    return m;
  };
  const trackTex = <T extends THREE.Texture>(t: T): T => {
    ownedTexs.push(t);
    return t;
  };

  // -------------------------------------------------------------------------
  // 1. Deep Grounded Stone Plaza, Foundation Skirt & Grand Entrance Steps
  // -------------------------------------------------------------------------
  const plazaGeo = trackGeo(
    mergeBoxes(
      [
        // Deep subterranean foundation plinth (eliminates floating corners on road slope)
        { w: 30.8, h: 2.15, d: 21.8, x: 0, y: -0.82, z: 1.4, colorHex: 0x6f7785 },
        // Elevated main architectural terrace slab (top at y = 0.72)
        { w: 28.4, h: 0.50, d: 15.6, x: 0, y: 0.47, z: -0.2, colorHex: 0xb6beca },
        // Ride-in front welcome apron pad extending toward highway (around beacon at z = 10.8)
        { w: 16.4, h: 1.48, d: 6.2, x: 0, y: -0.52, z: 10.5, colorHex: 0x9aa4b2 },
        // Wide grand entrance steps leading up to elevated terrace (z = 7.6 .. 9.2)
        { w: 9.8, h: 0.24, d: 1.8, x: 0, y: 0.34, z: 8.5, colorHex: 0xc8d0dc },
        { w: 9.2, h: 0.24, d: 1.15, x: 0, y: 0.58, z: 7.9, colorHex: 0xd4dce8 },
        // Wing access side steps (Left Snowball & Right CS 1.6)
        { w: 7.2, h: 0.26, d: 1.2, x: -9.4, y: 0.34, z: 8.1, colorHex: 0xb9cad8 },
        { w: 7.2, h: 0.26, d: 1.2, x: 9.4, y: 0.34, z: 8.1, colorHex: 0xcbc2b6 },
        // Decorative plaza corner stone bollards / planters
        { w: 1.1, h: 1.15, d: 1.1, x: -13.4, y: 0.92, z: 7.2, colorHex: 0x8e99a8 },
        { w: 1.1, h: 1.15, d: 1.1, x: 13.4, y: 0.92, z: 7.2, colorHex: 0x8e99a8 },
        { w: 0.9, h: 0.95, d: 0.9, x: -6.4, y: 0.68, z: 12.6, colorHex: 0x8e99a8 },
        { w: 0.9, h: 0.95, d: 0.9, x: 6.4, y: 0.68, z: 12.6, colorHex: 0x8e99a8 },
      ],
      { withVertexColors: true, tileMeters: 4.0 }
    )
  );
  const plazaMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      map: bank.stone.map,
      normalMap: bank.stone.normalMap,
      normalScale: new THREE.Vector2(0.85, 0.85),
      roughnessMap: bank.stone.roughnessMap,
      roughness: 0.92,
      metalness: 0.04,
      envMapIntensity: 0.45,
    })
  );
  const plazaMesh = new THREE.Mesh(plazaGeo, plazaMat);
  plazaMesh.castShadow = true;
  plazaMesh.receiveShadow = true;
  group.add(plazaMesh);

  // -------------------------------------------------------------------------
  // 2. Multi-Story Architectural Concrete/Stone Building Complex
  // -------------------------------------------------------------------------
  const wallsGeo = trackGeo(
    mergeBoxes(
      [
        // Central 3-story Grand Atrium Tower (rises to y = 12.1)
        { w: 10.6, h: 11.4, d: 12.2, x: 0, y: 6.4, z: -0.4, colorHex: 0xdfe5ef },
        // Central tower vertical corner piers (architectural relief)
        { w: 1.25, h: 11.9, d: 1.35, x: -5.1, y: 6.65, z: 5.55, colorHex: 0xc2ccd8 },
        { w: 1.25, h: 11.9, d: 1.35, x: 5.1, y: 6.65, z: 5.55, colorHex: 0xc2ccd8 },
        { w: 1.15, h: 11.9, d: 1.15, x: -5.1, y: 6.65, z: -6.2, colorHex: 0xaab4c4 },
        { w: 1.15, h: 11.9, d: 1.15, x: 5.1, y: 6.65, z: -6.2, colorHex: 0xaab4c4 },
        // Central rooftop stepped crown / parapet
        { w: 11.2, h: 0.85, d: 12.8, x: 0, y: 12.35, z: -0.4, colorHex: 0x2a5cb4 },
        { w: 8.6, h: 1.35, d: 8.2, x: 0, y: 13.3, z: -1.4, colorHex: 0xe9eef5 },
        // Crisp white cornice + floor-line string course (architectural trim depth)
        { w: 11.0, h: 0.34, d: 0.5, x: 0, y: 11.62, z: 5.92, colorHex: 0xf4f6fa },
        { w: 0.5, h: 0.34, d: 12.6, x: 5.42, y: 11.62, z: -0.4, colorHex: 0xf4f6fa },
        { w: 0.5, h: 0.34, d: 12.6, x: -5.42, y: 11.62, z: -0.4, colorHex: 0xf4f6fa },
        { w: 9.2, h: 0.22, d: 0.42, x: 0, y: 5.86, z: 5.9, colorHex: 0xf4f6fa },

        // Left Wing (Snowball Fight Hall, 2 stories)
        { w: 8.4, h: 7.4, d: 10.8, x: -9.4, y: 4.4, z: -0.3, colorHex: 0xcde2f2 },
        { w: 1.05, h: 7.8, d: 1.1, x: -13.3, y: 4.6, z: 4.95, colorHex: 0x99bcd4 },
        { w: 0.9, h: 7.8, d: 0.9, x: -13.3, y: 4.6, z: -5.5, colorHex: 0x8eaec4 },
        { w: 8.8, h: 0.65, d: 11.2, x: -9.4, y: 8.25, z: -0.3, colorHex: 0x2a5cb4 },
        // Left wing white window sill / lintel trims (front + side)
        { w: 7.8, h: 0.16, d: 0.42, x: -9.4, y: 6.17, z: 5.22, colorHex: 0xf4f6fa },
        { w: 7.8, h: 0.16, d: 0.42, x: -9.4, y: 7.73, z: 5.22, colorHex: 0xf4f6fa },
        { w: 0.42, h: 0.16, d: 8.2, x: -13.7, y: 6.17, z: -0.3, colorHex: 0xf4f6fa },
        { w: 0.42, h: 0.16, d: 8.2, x: -13.7, y: 7.73, z: -0.3, colorHex: 0xf4f6fa },
        { w: 8.7, h: 0.42, d: 10.9, x: -9.4, y: 0.93, z: -0.3, colorHex: 0x8ea3b8 },

        // Right Wing (CS 1.6 Tactical Hall, 2 stories)
        { w: 8.4, h: 7.4, d: 10.8, x: 9.4, y: 4.4, z: -0.3, colorHex: 0xe6dacb },
        { w: 1.05, h: 7.8, d: 1.1, x: 13.3, y: 4.6, z: 4.95, colorHex: 0xc9b49c },
        { w: 0.9, h: 7.8, d: 0.9, x: 13.3, y: 4.6, z: -5.5, colorHex: 0xb8a38c },
        { w: 8.8, h: 0.65, d: 11.2, x: 9.4, y: 8.25, z: -0.3, colorHex: 0x2a5cb4 },
        // Right wing white window sill / lintel trims (front + side)
        { w: 7.8, h: 0.16, d: 0.42, x: 9.4, y: 6.17, z: 5.22, colorHex: 0xf4f6fa },
        { w: 7.8, h: 0.16, d: 0.42, x: 9.4, y: 7.73, z: 5.22, colorHex: 0xf4f6fa },
        { w: 0.42, h: 0.16, d: 8.2, x: 13.7, y: 6.17, z: -0.3, colorHex: 0xf4f6fa },
        { w: 0.42, h: 0.16, d: 8.2, x: 13.7, y: 7.73, z: -0.3, colorHex: 0xf4f6fa },
        { w: 8.7, h: 0.42, d: 10.9, x: 9.4, y: 0.93, z: -0.3, colorHex: 0xb8a690 },
      ],
      { withVertexColors: true, tileMeters: 3.6 }
    )
  );
  // Clean painted architectural concrete (own texture transforms; never mutates the shared bank textures)
  const wallSet = loadPbrTextureSetInstance('concrete');
  const wallMap = trackTex(wallSet.map);
  const wallNormal = trackTex(wallSet.normalMap);
  const wallRough = trackTex(wallSet.roughnessMap);
  const wallsMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xf2f4f7,
      vertexColors: true,
      map: wallMap,
      normalMap: wallNormal,
      normalScale: new THREE.Vector2(0.5, 0.5),
      roughnessMap: wallRough,
      roughness: 0.82,
      metalness: 0.04,
      envMapIntensity: 0.7,
    })
  );
  const wallsMesh = new THREE.Mesh(wallsGeo, wallsMat);
  wallsMesh.castShadow = true;
  wallsMesh.receiveShadow = true;
  group.add(wallsMesh);

  // -------------------------------------------------------------------------
  // 3. Brushed Metallic Roof Canopies, Columns, Trusses & Portal Surrounds
  // -------------------------------------------------------------------------
  const metalGeo = trackGeo(
    mergeBoxes(
      [
        // Central cantilevered grand entry canopy
        { w: 10.2, h: 0.72, d: 3.6, x: 0, y: 5.35, z: 6.75, colorHex: 0x262f40 },
        { w: 10.5, h: 0.16, d: 3.85, x: 0, y: 5.78, z: 6.75, colorHex: 0x455268 },
        // Twin polished metallic entry columns flanking red carpet
        { w: 0.48, h: 4.5, d: 0.48, x: -4.25, y: 2.95, z: 7.95, colorHex: 0x8795aa },
        { w: 0.48, h: 4.5, d: 0.48, x: 4.25, y: 2.95, z: 7.95, colorHex: 0x8795aa },
        { w: 0.72, h: 0.42, d: 0.72, x: -4.25, y: 0.92, z: 7.95, colorHex: 0x3b4454 },
        { w: 0.72, h: 0.42, d: 0.72, x: 4.25, y: 0.92, z: 7.95, colorHex: 0x3b4454 },

        // Left Wing Snowball canopy + backing fascia + support stanchions
        { w: 8.2, h: 0.55, d: 2.4, x: -9.4, y: 4.55, z: 6.2, colorHex: 0x223648 },
        { w: 8.05, h: 1.62, d: 0.18, x: -9.4, y: 5.32, z: 7.34, colorHex: 0x162636 },
        { w: 0.34, h: 3.8, d: 0.34, x: -13.0, y: 2.55, z: 7.1, colorHex: 0x7692aa },
        { w: 0.34, h: 3.8, d: 0.34, x: -5.8, y: 2.55, z: 7.1, colorHex: 0x7692aa },

        // Right Wing CS 1.6 canopy + backing fascia + support stanchions
        { w: 8.2, h: 0.55, d: 2.4, x: 9.4, y: 4.55, z: 6.2, colorHex: 0x3a2e24 },
        { w: 8.05, h: 1.62, d: 0.18, x: 9.4, y: 5.32, z: 7.34, colorHex: 0x261d16 },
        { w: 0.34, h: 3.8, d: 0.34, x: 5.8, y: 2.55, z: 7.1, colorHex: 0xa08c76 },
        { w: 0.34, h: 3.8, d: 0.34, x: 13.0, y: 2.55, z: 7.1, colorHex: 0xa08c76 },

        // Rooftop marquee structural steel support columns & backing frame
        { w: 0.55, h: 3.8, d: 0.55, x: -6.2, y: 13.9, z: 4.55, colorHex: 0x30394a },
        { w: 0.55, h: 3.8, d: 0.55, x: 0, y: 13.9, z: 4.55, colorHex: 0x30394a },
        { w: 0.55, h: 3.8, d: 0.55, x: 6.2, y: 13.9, z: 4.55, colorHex: 0x30394a },
        { w: 17.2, h: 4.35, d: 0.42, x: 0, y: 14.65, z: 4.95, colorHex: 0x1c2230 },

        // Side-facing highway approach rooftop sign backing plate (+X side facing oncoming spawn riders)
        { w: 0.38, h: 3.15, d: 11.4, x: 5.45, y: 14.25, z: -0.6, colorHex: 0x1c2230 },
        { w: 0.42, h: 2.4, d: 0.42, x: 5.2, y: 12.8, z: -4.4, colorHex: 0x30394a },
        { w: 0.42, h: 2.4, d: 0.42, x: 5.2, y: 12.8, z: 3.2, colorHex: 0x30394a },

        // Central curtain-wall mullions (horizontal + vertical)
        { w: 8.9, h: 0.22, d: 0.28, x: 0, y: 8.35, z: 5.82, colorHex: 0x2d3748 },
        { w: 0.22, h: 5.3, d: 0.28, x: -2.2, y: 8.5, z: 5.82, colorHex: 0x2d3748 },
        { w: 0.22, h: 5.3, d: 0.28, x: 2.2, y: 8.5, z: 5.82, colorHex: 0x2d3748 },

        // Left Wing portal surround casing & dividers (3 room doors)
        { w: 7.45, h: 0.24, d: 0.45, x: -9.4, y: 3.92, z: 5.22, colorHex: 0x223648 },
        { w: 0.22, h: 3.25, d: 0.42, x: -10.55, y: 2.32, z: 5.22, colorHex: 0x2c4760 },
        { w: 0.22, h: 3.25, d: 0.42, x: -8.25, y: 2.32, z: 5.22, colorHex: 0x2c4760 },

        // Right Wing portal surround casing & dividers (3 room doors)
        { w: 7.45, h: 0.24, d: 0.45, x: 9.4, y: 3.92, z: 5.22, colorHex: 0x3a2e24 },
        { w: 0.22, h: 3.25, d: 0.42, x: 8.25, y: 2.32, z: 5.22, colorHex: 0x523f2f },
        { w: 0.22, h: 3.25, d: 0.42, x: 10.55, y: 2.32, z: 5.22, colorHex: 0x523f2f },
      ],
      { withVertexColors: true }
    )
  );
  const metalMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.30,
      metalness: 0.78,
      envMapIntensity: 1.35,
    })
  );
  const metalMesh = new THREE.Mesh(metalGeo, metalMat);
  metalMesh.castShadow = true;
  metalMesh.receiveShadow = true;
  group.add(metalMesh);

  // -------------------------------------------------------------------------
  // 4. Reflective Tinted Glass Curtain-Wall Façade & Lobby Entry Doors
  // -------------------------------------------------------------------------
  const glassGeo = trackGeo(
    mergeBoxes([
      // Central Atrium upper panoramic curtain wall (front)
      { w: 8.6, h: 5.2, d: 0.24, x: 0, y: 8.55, z: 5.72 },
      // Central Atrium side return glass bays (visible from highway approach!)
      { w: 0.24, h: 5.0, d: 8.6, x: 5.32, y: 8.55, z: -0.4 },
      { w: 0.24, h: 5.0, d: 8.6, x: -5.32, y: 8.55, z: -0.4 },
      // Central Grand Double Lobby Doors (ground floor behind red carpet)
      { w: 5.6, h: 3.7, d: 0.24, x: 0, y: 2.58, z: 5.72 },
      // Left Wing upper-story panoramic glass strip (front + side)
      { w: 7.4, h: 1.40, d: 0.22, x: -9.4, y: 6.95, z: 5.14 },
      { w: 0.22, h: 1.40, d: 7.8, x: -13.62, y: 6.95, z: -0.3 },
      // Right Wing upper-story panoramic glass strip (front + side)
      { w: 7.4, h: 1.40, d: 0.22, x: 9.4, y: 6.95, z: 5.14 },
      { w: 0.22, h: 1.40, d: 7.8, x: 13.62, y: 6.95, z: -0.3 },
    ], { tileMeters: 8.8 })
  );
  const facadeTex = createGlassFacadeTextures();
  trackTex(facadeTex.map);
  trackTex(facadeTex.emissiveMap);
  trackTex(facadeTex.roughnessMap);
  const glassMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: facadeTex.map,
      roughnessMap: facadeTex.roughnessMap,
      roughness: 1.0,
      metalness: 0.82,
      envMapIntensity: 1.9,
      // HDR interior glow (> 1.0) catches selective bloom for warm lit rooms & neon accents
      emissive: 0xffffff,
      emissiveMap: facadeTex.emissiveMap,
      emissiveIntensity: 1.85,
    })
  );
  const glassMesh = new THREE.Mesh(glassGeo, glassMat);
  glassMesh.receiveShadow = true;
  group.add(glassMesh);

  // -------------------------------------------------------------------------
  // 5. Red Carpet Grand Entrance Runner with Gold Border Trim
  // -------------------------------------------------------------------------
  const carpetGeo = trackGeo(
    mergeBoxes(
      [
        // Main upper terrace carpet leading into central lobby doors
        { w: 3.6, h: 0.05, d: 2.6, x: 0, y: 0.745, z: 6.55, colorHex: 0xb8142c },
        // Stepped carpet treads down the entrance stairs
        { w: 3.6, h: 0.05, d: 1.0, x: 0, y: 0.725, z: 7.9, colorHex: 0xb8142c },
        { w: 3.6, h: 0.05, d: 0.95, x: 0, y: 0.485, z: 8.95, colorHex: 0xb8142c },
        // Lower plaza carpet apron extending right into the entrance beacon ring
        { w: 3.6, h: 0.05, d: 2.8, x: 0, y: 0.245, z: 10.75, colorHex: 0xb8142c },
        // Gold velvet trim borders flanking the red carpet
        { w: 0.22, h: 0.06, d: 2.6, x: -1.9, y: 0.75, z: 6.55, colorHex: 0xf4c44e },
        { w: 0.22, h: 0.06, d: 2.6, x: 1.9, y: 0.75, z: 6.55, colorHex: 0xf4c44e },
        { w: 0.22, h: 0.06, d: 3.0, x: -1.9, y: 0.25, z: 10.65, colorHex: 0xf4c44e },
        { w: 0.22, h: 0.06, d: 3.0, x: 1.9, y: 0.25, z: 10.65, colorHex: 0xf4c44e },
      ],
      { withVertexColors: true }
    )
  );
  const carpetMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.84,
      metalness: 0.05,
      envMapIntensity: 0.35,
    })
  );
  const carpetMesh = new THREE.Mesh(carpetGeo, carpetMat);
  carpetMesh.receiveShadow = true;
  group.add(carpetMesh);

  // 5b. Warm safety-orange rooftop guard rails on both wings (train-style accents from the reference)
  const railParts: BoxSpec[] = [];
  for (const wx of [-9.4, 9.4]) {
    const outerX = wx < 0 ? -13.55 : 13.55;
    // Front rail + mid rail along the wing front edge
    railParts.push({ w: 8.4, h: 0.09, d: 0.09, x: wx, y: 9.38, z: 5.42 });
    railParts.push({ w: 8.4, h: 0.06, d: 0.06, x: wx, y: 9.0, z: 5.42 });
    // Outer side rail
    railParts.push({ w: 0.09, h: 0.09, d: 10.6, x: outerX, y: 9.38, z: -0.3 });
    railParts.push({ w: 0.06, h: 0.06, d: 10.6, x: outerX, y: 9.0, z: -0.3 });
    for (let i = 0; i <= 6; i++) {
      railParts.push({ w: 0.08, h: 0.82, d: 0.08, x: wx - 4.15 + i * (8.3 / 6), y: 8.98, z: 5.42 });
    }
    for (let i = 1; i <= 6; i++) {
      railParts.push({ w: 0.08, h: 0.82, d: 0.08, x: outerX, y: 8.98, z: 5.42 - i * (10.4 / 6) });
    }
  }
  const railGeo = trackGeo(mergeBoxes(railParts));
  const railMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xff7a18,
      roughness: 0.34,
      metalness: 0.35,
      envMapIntensity: 1.1,
    })
  );
  const railMesh = new THREE.Mesh(railGeo, railMat);
  railMesh.castShadow = true;
  group.add(railMesh);

  // 5c. Warm canopy downlight strips (HDR emissive -> soft selective bloom under the entrances)
  const downlightGeo = trackGeo(
    mergeBoxes([
      { w: 8.6, h: 0.04, d: 0.32, x: 0, y: 4.97, z: 6.75 },
      { w: 8.6, h: 0.04, d: 0.32, x: 0, y: 4.97, z: 7.9 },
      { w: 7.2, h: 0.04, d: 0.28, x: -9.4, y: 4.25, z: 6.2 },
      { w: 7.2, h: 0.04, d: 0.28, x: 9.4, y: 4.25, z: 6.2 },
    ])
  );
  const downlightMat = trackMat(
    new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 2.0, 1.45) })
  );
  group.add(new THREE.Mesh(downlightGeo, downlightMat));

  // -------------------------------------------------------------------------
  // 6. Glowing Neon Accent Trim (3 independent pulsing color groups)
  // -------------------------------------------------------------------------
  const cyanNeonGeo = trackGeo(
    mergeBoxes([
      // Left Snowball Wing roofline neon strip (front + side)
      { w: 8.85, h: 0.18, d: 0.18, x: -9.4, y: 8.58, z: 5.34 },
      { w: 0.18, h: 0.18, d: 11.2, x: -13.84, y: 8.58, z: -0.3 },
      // Left Snowball canopy neon rim
      { w: 8.26, h: 0.14, d: 0.16, x: -9.4, y: 4.30, z: 7.42 },
      // Left Snowball vertical corner light tube
      { w: 0.18, h: 7.4, d: 0.18, x: -13.86, y: 4.65, z: 5.52 },
      // Central tower left vertical neon rib
      { w: 0.18, h: 11.4, d: 0.18, x: -5.75, y: 6.55, z: 6.24 },
      // Left plaza glowing curb strip
      { w: 7.8, h: 0.12, d: 0.18, x: -9.6, y: 0.78, z: 7.62 },
      { w: 0.18, h: 0.12, d: 5.6, x: -8.15, y: 0.27, z: 10.6 },
    ])
  );
  const cyanNeonMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x38f2e8,
      emissive: 0x22f3e6,
      emissiveIntensity: 2.45,
      roughness: 0.2,
      metalness: 0.1,
    })
  );
  group.add(new THREE.Mesh(cyanNeonGeo, cyanNeonMat));

  const amberNeonGeo = trackGeo(
    mergeBoxes([
      // Right CS 1.6 Wing roofline neon strip (front + highway approach side)
      { w: 8.85, h: 0.18, d: 0.18, x: 9.4, y: 8.58, z: 5.34 },
      { w: 0.18, h: 0.18, d: 11.2, x: 13.84, y: 8.58, z: -0.3 },
      // Right CS 1.6 canopy neon rim
      { w: 8.26, h: 0.14, d: 0.16, x: 9.4, y: 4.30, z: 7.42 },
      // Right CS 1.6 vertical corner light tube (faces oncoming highway riders!)
      { w: 0.18, h: 7.4, d: 0.18, x: 13.86, y: 4.65, z: 5.52 },
      // Central tower right vertical neon rib
      { w: 0.18, h: 11.4, d: 0.18, x: 5.75, y: 6.55, z: 6.24 },
      // Right plaza glowing curb strip
      { w: 7.8, h: 0.12, d: 0.18, x: 9.6, y: 0.78, z: 7.62 },
      { w: 0.18, h: 0.12, d: 5.6, x: 8.15, y: 0.27, z: 10.6 },
    ])
  );
  const amberNeonMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffc24d,
      emissive: 0xff9f1c,
      emissiveIntensity: 2.45,
      roughness: 0.2,
      metalness: 0.1,
    })
  );
  group.add(new THREE.Mesh(amberNeonGeo, amberNeonMat));

  const crimsonNeonGeo = trackGeo(
    mergeBoxes([
      // Central tower crown horizontal neon trim (front & sides)
      { w: 11.35, h: 0.22, d: 0.22, x: 0, y: 12.15, z: 6.08 },
      { w: 0.22, h: 0.22, d: 12.85, x: 5.65, y: 12.15, z: -0.4 },
      { w: 0.22, h: 0.22, d: 12.85, x: -5.65, y: 12.15, z: -0.4 },
      // Central canopy top & underside crimson accent strips (framing entry banner cleanly)
      { w: 10.4, h: 0.14, d: 0.16, x: 0, y: 6.08, z: 8.68 },
      { w: 10.2, h: 0.12, d: 0.14, x: 0, y: 4.82, z: 8.62 },
      // Glowing stair riser accent strips flanking the red carpet
      { w: 9.4, h: 0.08, d: 0.10, x: 0, y: 0.69, z: 8.48 },
      { w: 9.9, h: 0.08, d: 0.10, x: 0, y: 0.44, z: 9.40 },
    ])
  );
  const crimsonNeonMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xff4d79,
      emissive: 0xff2e63,
      emissiveIntensity: 2.25,
      roughness: 0.22,
      metalness: 0.1,
    })
  );
  group.add(new THREE.Mesh(crimsonNeonGeo, crimsonNeonMat));

  // -------------------------------------------------------------------------
  // 7. Crisp High-Res CanvasTexture Billboards & Wing Canopy Signage
  // -------------------------------------------------------------------------
  const mainMarqueeTex = trackTex(createMainMarqueeTexture());
  const mainMarqueeMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: mainMarqueeTex,
      emissive: 0xffffff,
      emissiveMap: mainMarqueeTex,
      emissiveIntensity: 1.15,
      roughness: 0.3,
      metalness: 0.08,
      side: THREE.DoubleSide,
    })
  );

  // Main rooftop billboard marquee facing highway (+Z)
  const mainMarqueeFrontGeo = trackGeo(new THREE.PlaneGeometry(16.6, 4.05));
  const mainMarqueeFront = new THREE.Mesh(mainMarqueeFrontGeo, mainMarqueeMat);
  mainMarqueeFront.position.set(0, 14.65, 5.20);
  group.add(mainMarqueeFront);

  // Secondary highway-approach rooftop marquee (+X side facing oncoming traffic from spawn!)
  const mainMarqueeApproachGeo = trackGeo(new THREE.PlaneGeometry(11.0, 2.85));
  const mainMarqueeApproach = new THREE.Mesh(mainMarqueeApproachGeo, mainMarqueeMat);
  mainMarqueeApproach.position.set(5.68, 14.25, -0.6);
  mainMarqueeApproach.rotation.y = Math.PI * 0.5;
  group.add(mainMarqueeApproach);

  // Central canopy entrance header banner
  const entryBannerTex = trackTex(createEntryBannerTexture());
  const entryBannerMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: entryBannerTex,
      emissive: 0xffffff,
      emissiveMap: entryBannerTex,
      emissiveIntensity: 1.15,
      roughness: 0.3,
      metalness: 0.08,
    })
  );
  const entryBannerGeo = trackGeo(new THREE.PlaneGeometry(9.6, 1.15));
  const entryBannerMesh = new THREE.Mesh(entryBannerGeo, entryBannerMat);
  entryBannerMesh.position.set(0, 5.44, 8.70);
  group.add(entryBannerMesh);

  // Left Wing Snowball canopy sign
  const snowballSignTex = trackTex(createWingSignTexture('snowball'));
  const snowballSignMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: snowballSignTex,
      emissive: 0xffffff,
      emissiveMap: snowballSignTex,
      emissiveIntensity: 1.15,
      roughness: 0.3,
      metalness: 0.08,
    })
  );
  const wingSignGeo = trackGeo(new THREE.PlaneGeometry(7.9, 1.55));
  const snowballSignMesh = new THREE.Mesh(wingSignGeo, snowballSignMat);
  snowballSignMesh.position.set(-9.4, 5.32, 7.46);
  group.add(snowballSignMesh);

  // Right Wing CS 1.6 canopy sign
  const cs16SignTex = trackTex(createWingSignTexture('cs16'));
  const cs16SignMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: cs16SignTex,
      emissive: 0xffffff,
      emissiveMap: cs16SignTex,
      emissiveIntensity: 1.15,
      roughness: 0.3,
      metalness: 0.08,
    })
  );
  const cs16SignMesh = new THREE.Mesh(wingSignGeo, cs16SignMat);
  cs16SignMesh.position.set(9.4, 5.32, 7.46);
  group.add(cs16SignMesh);

  // -------------------------------------------------------------------------
  // 8. Six Decorative Glowing Room Portal Doors (3 Snowball + 3 CS 1.6 = 2 draw calls)
  // -------------------------------------------------------------------------
  const snowPortalsTex = trackTex(createRoomPortalsAtlas('snowball'));
  const snowPortalsMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: snowPortalsTex,
      emissive: 0xffffff,
      emissiveMap: snowPortalsTex,
      emissiveIntensity: 0.9,
      roughness: 0.22,
      metalness: 0.15,
    })
  );
  const snowPortalsGeo = trackGeo(
    mergePortalQuads([
      { x: -11.7, y: 2.30, z: 5.18, w: 1.98, h: 3.12, u0: 0, u1: 1 / 3 },
      { x: -9.4, y: 2.30, z: 5.18, w: 1.98, h: 3.12, u0: 1 / 3, u1: 2 / 3 },
      { x: -7.1, y: 2.30, z: 5.18, w: 1.98, h: 3.12, u0: 2 / 3, u1: 1 },
    ])
  );
  group.add(new THREE.Mesh(snowPortalsGeo, snowPortalsMat));

  const cs16PortalsTex = trackTex(createRoomPortalsAtlas('cs16'));
  const cs16PortalsMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: cs16PortalsTex,
      emissive: 0xffffff,
      emissiveMap: cs16PortalsTex,
      emissiveIntensity: 0.9,
      roughness: 0.22,
      metalness: 0.15,
    })
  );
  const cs16PortalsGeo = trackGeo(
    mergePortalQuads([
      { x: 7.1, y: 2.30, z: 5.18, w: 1.98, h: 3.12, u0: 0, u1: 1 / 3 },
      { x: 9.4, y: 2.30, z: 5.18, w: 1.98, h: 3.12, u0: 1 / 3, u1: 2 / 3 },
      { x: 11.7, y: 2.30, z: 5.18, w: 1.98, h: 3.12, u0: 2 / 3, u1: 1 },
    ])
  );
  group.add(new THREE.Mesh(cs16PortalsGeo, cs16PortalsMat));

  // -------------------------------------------------------------------------
  // 9. Animated Front Plaza Entrance Beacon Ring & Floating Holographic Gate Marker
  // -------------------------------------------------------------------------
  const beaconOuterGeo = trackGeo(new THREE.RingGeometry(2.65, 3.35, 40));
  const beaconOuterMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: 0x38f2e8,
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
  );
  const beaconOuterRing = new THREE.Mesh(beaconOuterGeo, beaconOuterMat);
  beaconOuterRing.rotation.x = -Math.PI * 0.5;
  beaconOuterRing.position.set(0, 0.28, ENTRANCE_LOCAL_Z);
  group.add(beaconOuterRing);

  const beaconInnerTex = trackTex(createBeaconRingTexture());
  const beaconInnerGeo = trackGeo(new THREE.PlaneGeometry(5.6, 5.6));
  const beaconInnerMat = trackMat(
    new THREE.MeshBasicMaterial({
      map: beaconInnerTex,
      transparent: true,
      opacity: 0.92,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
  );
  const beaconInnerRing = new THREE.Mesh(beaconInnerGeo, beaconInnerMat);
  beaconInnerRing.rotation.x = -Math.PI * 0.5;
  beaconInnerRing.position.set(0, 0.30, ENTRANCE_LOCAL_Z);
  group.add(beaconInnerRing);

  const beaconAuraTex = trackTex(createBeaconAuraTexture());
  const beaconAuraGeo = trackGeo(new THREE.CylinderGeometry(2.45, 2.75, 4.4, 28, 1, true));
  const beaconAuraMat = trackMat(
    new THREE.MeshBasicMaterial({
      map: beaconAuraTex,
      transparent: true,
      opacity: 0.30,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
  );
  const beaconAuraCylinder = new THREE.Mesh(beaconAuraGeo, beaconAuraMat);
  beaconAuraCylinder.position.set(0, 2.45, ENTRANCE_LOCAL_Z);
  group.add(beaconAuraCylinder);

  // Floating spinning holographic crystal diamond above entrance beacon
  const holoDiamondGeo = trackGeo(new THREE.OctahedronGeometry(0.68, 0));
  const holoDiamondMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x7bf7ee,
      emissive: 0x22f3e6,
      emissiveIntensity: 1.7,
      roughness: 0.12,
      metalness: 0.5,
      transparent: true,
      opacity: 0.88,
    })
  );
  const holoDiamond = new THREE.Mesh(holoDiamondGeo, holoDiamondMat);
  holoDiamond.position.set(0, 3.15, ENTRANCE_LOCAL_Z);
  group.add(holoDiamond);

  // Floating holographic gate marker sign above the beacon ring
  const holoSignTex = trackTex(createHoloGateSignTexture());
  const holoSignGeo = trackGeo(new THREE.PlaneGeometry(5.2, 1.62));
  const holoSignMat = trackMat(
    new THREE.MeshBasicMaterial({
      map: holoSignTex,
      transparent: true,
      opacity: 0.96,
      side: THREE.DoubleSide,
      depthWrite: false,
    })
  );
  const holoSign = new THREE.Mesh(holoSignGeo, holoSignMat);
  holoSign.position.set(0, 4.75, ENTRANCE_LOCAL_Z);
  group.add(holoSign);

  // Apply building orientation right away
  group.rotation.set(0, ARCADE_CITY_CONFIG.rotationY, 0);

  // Pre-allocated scratch vector for zero-alloc floating-origin sync
  const _syncPos = new THREE.Vector3();

  // Cached read-only snapshots (no per-call allocations if reused, fresh shallow object on call)
  // Freeze local matrices on all static architectural sub-meshes (only the 5 entrance beacon/holo nodes animate)
  const animatedNodes = new Set<THREE.Object3D>([
    group,
    beaconOuterRing,
    beaconInnerRing,
    beaconAuraCylinder,
    holoDiamond,
    holoSign,
  ]);
  group.traverse((obj) => {
    if (!animatedNodes.has(obj)) {
      obj.updateMatrix();
      obj.matrixAutoUpdate = false;
    }
  });

  const entranceX = ARCADE_CITY_CONFIG.entranceWorldX;
  const entranceY = ARCADE_CITY_CONFIG.entranceWorldY;
  const entranceZ = ARCADE_CITY_CONFIG.entranceWorldZ;
  const boundsX = ARCADE_CITY_CONFIG.worldX;
  const boundsZ = ARCADE_CITY_CONFIG.worldZ;
  const boundsHalfW = ARCADE_CITY_CONFIG.colliderHalfW;
  const boundsHalfD = ARCADE_CITY_CONFIG.colliderHalfD;

  return {
    group,

    update(timeSec: number): void {
      // Gently pulse the 3 neon accent channels (zero allocations)
      const s1 = Math.sin(timeSec * 2.4);
      const s2 = Math.sin(timeSec * 2.4 + 2.1);
      const s3 = Math.sin(timeSec * 2.8 + 4.2);
      // HDR neon (> 1.0 luminance even at the bright daytime bloom threshold)
      cyanNeonMat.emissiveIntensity = 2.45 + 0.45 * s1;
      amberNeonMat.emissiveIntensity = 2.35 + 0.45 * s2;
      crimsonNeonMat.emissiveIntensity = 2.25 + 0.4 * s3;

      // Animate front entrance beacon ring & holographic gate marker
      const pulse = 0.5 + 0.5 * Math.sin(timeSec * 2.8);
      const ringScale = 0.96 + 0.09 * pulse;
      beaconOuterRing.scale.set(ringScale, ringScale, 1);
      beaconOuterMat.opacity = 0.48 + 0.34 * pulse;

      beaconInnerRing.rotation.z = timeSec * 0.65;
      beaconAuraMat.opacity = 0.22 + 0.14 * pulse;
      beaconAuraCylinder.rotation.y = -timeSec * 0.42;

      holoDiamond.position.y = 3.15 + 0.28 * Math.sin(timeSec * 2.2);
      holoDiamond.rotation.y = timeSec * 1.2;
      holoDiamond.rotation.x = 0.25 * Math.sin(timeSec * 1.5);
      holoDiamondMat.emissiveIntensity = 1.35 + 0.55 * pulse;

      holoSign.position.y = 4.78 + 0.16 * Math.sin(timeSec * 2.2 + 0.8);
    },

    syncWorldPosition(originS: number, originX: number, originY: number): boolean {
      const ds = signedTrackDelta(ARCADE_CITY_CONFIG.worldS, originS);
      const visible = ds >= -110 && ds <= 380;
      group.visible = visible;
      group.matrixWorldAutoUpdate = visible;
      if (visible) {
        worldAbsToLocal(
          ARCADE_CITY_CONFIG.worldX,
          ARCADE_CITY_CONFIG.worldY,
          ARCADE_CITY_CONFIG.worldS,
          originS,
          originX,
          originY,
          _syncPos
        );
        group.position.copy(_syncPos);
      }
      return visible;
    },

    getEntrancePos(): { x: number; y: number; z: number } {
      return { x: entranceX, y: entranceY, z: entranceZ };
    },

    getWorldBounds(): { x: number; z: number; halfW: number; halfD: number } {
      return { x: boundsX, z: boundsZ, halfW: boundsHalfW, halfD: boundsHalfD };
    },

    dispose(): void {
      for (let i = 0; i < ownedGeos.length; i++) ownedGeos[i].dispose();
      for (let i = 0; i < ownedMats.length; i++) ownedMats[i].dispose();
      for (let i = 0; i < ownedTexs.length; i++) ownedTexs[i].dispose();
      ownedGeos.length = 0;
      ownedMats.length = 0;
      ownedTexs.length = 0;
    },
  };
}
