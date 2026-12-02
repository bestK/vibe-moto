import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { canvasToDataTexture } from './CanvasTextureUtils';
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
 *   front plaza entrance ring facing the highway.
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
  update(timeSec: number, nearbyPlayerName: string): void;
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
const LED_SECONDS_PER_SCREEN = 20;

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

  const entranceWorldX = worldX + ENTRANCE_LOCAL_Z * sinR;
  const entranceWorldZ = worldZ + ENTRANCE_LOCAL_Z * cosR;
  const entranceWorldS = -entranceWorldZ;
  const entranceWorldY = openWorldGroundY(entranceWorldX, entranceWorldS);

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

export function isNearArcadeCity(wx: number, ws: number): boolean {
  const c = ARCADE_CITY_CONFIG;
  const dx = wx - c.entranceWorldX;
  const ds = signedTrackDelta(ws, c.entranceWorldS);
  return dx * dx + ds * ds <= c.interactRadius * c.interactRadius;
}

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

function createWelcomeLedTexture(aspect: number, playerName: string): THREE.Texture | null {
  const guest = playerName ? `「${playerName}」` : '新老客户';
  const message = `欢迎${guest}光临维多利亚娱乐城　　雪球大作战 · CS 1.6`;
  const font = '700 45px "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif';
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) return null;
  ctx.font = font;
  const height = 64;
  const panelWidth = height * aspect;
  // Align the beginning and end of the tile to the same dot pitch.
  const tileWidth = Math.ceil(Math.max(panelWidth, ctx.measureText(message).width + 230) / 4) * 4;
  canvas.width = tileWidth;
  canvas.height = height;

  ctx.fillStyle = '#1a0b0e';
  ctx.fillRect(0, 0, tileWidth, height);
  ctx.font = font;
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ff6166';
  ctx.shadowColor = '#ff1e31';
  ctx.shadowBlur = 6;
  ctx.fillText(message, 106, height / 2 + 1);
  ctx.shadowBlur = 0;
  ctx.fillStyle = 'rgba(23, 4, 7, .58)';
  for (let x = 0; x < tileWidth; x += 4) ctx.fillRect(x, 0, 1, height);
  for (let y = 0; y < height; y += 4) ctx.fillRect(0, y, tileWidth, 1);

  return canvasToDataTexture(canvas, {
    colorSpace: THREE.SRGBColorSpace,
    wrapS: THREE.RepeatWrapping,
    repeatX: panelWidth / tileWidth,
    repeatY: 1,
    magFilter: THREE.LinearFilter,
    minFilter: THREE.LinearMipmapLinearFilter,
    generateMipmaps: true,
  });
}

interface WelcomeLed {
  update(timeSec: number, playerName: string): void;
  dispose(): void;
}

function mountWelcomeLed(anchor: THREE.Object3D): WelcomeLed | null {
  const aspect = anchor.scale.x / anchor.scale.y;
  const genericMap = createWelcomeLedTexture(aspect, '');
  if (!genericMap) return null;
  const material = new THREE.MeshBasicMaterial({ map: genericMap, toneMapped: false });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), material);
  mesh.name = 'VictoriaArcadeWelcomeTicker';
  mesh.matrixAutoUpdate = false;
  anchor.add(mesh);

  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let namedMap: THREE.Texture | null = null;
  let cachedName = '';
  let startTimeSec = 0;
  return {
    update(timeSec, playerName) {
      // Reuse the last custom texture on re-entry; steady frames only move the UVs.
      if (playerName && playerName !== cachedName) {
        namedMap?.dispose();
        namedMap = createWelcomeLedTexture(aspect, playerName);
        cachedName = playerName;
      }
      const nextMap = playerName && namedMap ? namedMap : genericMap;
      if (material.map !== nextMap) {
        material.map = nextMap;
        startTimeSec = timeSec; // Start the new message with the welcome line already on screen.
      }
      nextMap.offset.x = reduceMotion.matches
        ? 0
        : (((timeSec - startTimeSec) / LED_SECONDS_PER_SCREEN) * nextMap.repeat.x) % 1;
    },
    dispose() {
      genericMap.dispose();
      namedMap?.dispose();
    },
  };
}

function disposeModel(model: THREE.Group): void {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  model.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    geometries.add(obj.geometry);
    if (Array.isArray(obj.material)) obj.material.forEach((mat) => materials.add(mat));
    else materials.add(obj.material);
  });
  geometries.forEach((geo) => geo.dispose());
  materials.forEach((mat) => mat.dispose());
  // The Blender export uses solid/emissive materials without textures.
}

export function createArcadeCityLandmark(): ArcadeCityRig {
  const c = ARCADE_CITY_CONFIG;
  const group = new THREE.Group();
  group.name = 'arcade_city_landmark';
  group.rotation.y = c.rotationY;
  group.visible = false;

  // Keep the focus of the interaction legible without a floating sign in front of the façade.
  // Tilt the ring to match the forecourt grade baked into the Blender asset.
  const ringGeo = new THREE.RingGeometry(1.83, 1.97, 64)
    .rotateX(-Math.PI / 2)
    .rotateZ(-0.025)
    .rotateX(0.0062);
  const ringMat = new THREE.MeshBasicMaterial({
    color: 0xffce86,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
    opacity: 0.82,
  });
  const ring = new THREE.Mesh(ringGeo, ringMat);
  ring.name = 'arcade_entrance_pulse';
  ring.position.set(0, c.entranceWorldY - c.worldY + 0.10, ENTRANCE_LOCAL_Z);
  group.add(ring);

  let requested = false;
  let disposed = false;
  let model: THREE.Group | null = null;
  let welcomeLed: WelcomeLed | null = null;
  const syncPos = new THREE.Vector3();

  function loadModel(): void {
    requested = true;
    // Public asset relative to the app document, including on subdirectory deployments.
    void new GLTFLoader().loadAsync('models/arcade_city.glb').then(({ scene }) => {
      if (disposed) {
        disposeModel(scene);
        return;
      }
      scene.traverse((obj) => {
        obj.updateMatrix();
        obj.matrixAutoUpdate = false;
        if (obj instanceof THREE.Mesh) {
          obj.castShadow = true;
          obj.receiveShadow = true;
        }
      });
      const ledAnchor = scene.getObjectByName('ArcadeWelcomeLed');
      if (ledAnchor) welcomeLed = mountWelcomeLed(ledAnchor);
      model = scene;
      group.add(scene);
    }).catch((err: unknown) => {
      if (!disposed) console.warn('Victoria Arcade model could not be loaded', err);
    });
  }

  return {
    group,

    update(timeSec, nearbyPlayerName) {
      const pulse = 0.5 + 0.5 * Math.sin(timeSec * 2.4);
      ring.scale.setScalar(0.94 + 0.06 * pulse);
      ringMat.opacity = 0.46 + 0.40 * pulse;
      welcomeLed?.update(timeSec, nearbyPlayerName);
    },

    syncWorldPosition(originS, originX, originY) {
      const ds = signedTrackDelta(c.worldS, originS);
      const visible = !disposed && ds >= -110 && ds <= 380;
      // A teleport can leave the render range without crossing the plaza on foot.
      if (!visible && group.visible) welcomeLed?.update(0, '');
      group.visible = visible;
      group.matrixWorldAutoUpdate = visible;
      if (visible) {
        worldAbsToLocal(c.worldX, c.worldY, c.worldS, originS, originX, originY, syncPos);
        group.position.copy(syncPos);
        if (!requested) loadModel();
      }
      return visible;
    },

    getEntrancePos() {
      return { x: c.entranceWorldX, y: c.entranceWorldY, z: c.entranceWorldZ };
    },

    getWorldBounds() {
      return { x: c.worldX, z: c.worldZ, halfW: c.colliderHalfW, halfD: c.colliderHalfD };
    },

    dispose() {
      disposed = true;
      group.removeFromParent();
      ringGeo.dispose();
      ringMat.dispose();
      welcomeLed?.dispose();
      welcomeLed = null;
      if (model) disposeModel(model);
      model = null;
      group.clear();
    },
  };
}
