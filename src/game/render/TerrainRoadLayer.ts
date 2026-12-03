import * as THREE from 'three';
import {
  CURB_WIDTH,
  ROAD_HALF_WIDTH,
  RoadFrame,
  openWorldGroundY,
  roadX,
  roadY,
  sampleRoadFrame,
  signedTrackDelta,
} from '../RoadMath';
import { getPixelAtlas } from '../PixelTextures';
import { getHqAtlas } from '../HqTextures';
import { applyWorldPbrOverlay, getRealPbrBank } from '../PbrAssets';
import { createZeldaToonMaterial } from '../ZeldaToon';
import {
  QUALITY_PROFILES,
  ROAD_SLICES,
  ROAD_SLICE_OFFSETS,
  ROAD_SLICE_SNAP,
  createRoadFrameScratch,
} from './RenderShared';

const INF_TERRAIN_N = 64; // 64x64 cells @ 11.25m = 720m x 720m (+-360m radius, incremental scroll)
const INF_TERRAIN_CELL = 11.25;

/**
 * Owns the dynamic sliding highway asphalt ribbon, left/right concrete curbs,
 * and floating-origin infinite procedural terrain mesh with incremental scrolling.
 * CRITICAL INVARIANT: `infiniteTerrainMesh.matrixAutoUpdate` MUST remain `true`
 * so floating-origin `-originY` updates apply every frame!
 */
export class TerrainRoadLayer {
  private readonly roadGeo: THREE.BufferGeometry;
  private readonly roadMesh: THREE.Mesh;
  private readonly pixelRoadMat: THREE.MeshLambertMaterial;
  private readonly hqRoadMat: THREE.MeshStandardMaterial;

  private readonly curbLGeo: THREE.BufferGeometry;
  private readonly curbRGeo: THREE.BufferGeometry;
  private readonly curbLMesh: THREE.Mesh;
  private readonly curbRMesh: THREE.Mesh;
  private readonly pixelCurbMat: THREE.MeshLambertMaterial;
  private readonly hqCurbMat: THREE.MeshStandardMaterial;

  private readonly pixelTerrainMat: THREE.MeshLambertMaterial;
  private readonly hqTerrainMat: THREE.MeshStandardMaterial;
  private readonly infiniteTerrainGeo: THREE.BufferGeometry;
  readonly infiniteTerrainMesh: THREE.Mesh;

  private lastTerrSnapX = Number.NaN;
  private lastTerrSnapS = Number.NaN;
  private terrBaseColScratch: Float32Array | null = null;

  private lastRoadBuiltS = Number.NaN;
  private lastRoadBuiltX = Number.NaN;
  private lastRoadBuiltY = Number.NaN;
  private lastRoadSlicesBuilt = -1;

  private readonly _f: RoadFrame = createRoadFrameScratch();

  constructor(
    scene: THREE.Scene,
    renderer: THREE.WebGLRenderer,
    initialTerrainTint: THREE.Color
  ) {
    const atlas = getPixelAtlas();
    const hqAtlas = getHqAtlas();
    const pbrBank = getRealPbrBank(renderer);

    // Calibrate true 1:1 physical square tiling for real photographic 1K asphalt & concrete maps
    // NOTE: V repeats are integers so the 12 m (road) / 4 m (curb) ribbon UV re-basing never pops the texture.
    pbrBank.asphalt.map.repeat.set(3.6, 3);
    pbrBank.asphalt.normalMap.repeat.set(3.6, 3);
    pbrBank.asphalt.roughnessMap.repeat.set(3.6, 3);
    pbrBank.concrete.map.repeat.set(0.6, 3);
    pbrBank.concrete.normalMap.repeat.set(0.6, 3);
    pbrBank.concrete.roughnessMap.repeat.set(0.6, 3);

    // Sliding road ribbon
    this.roadGeo = this.createRibbonGeometry(ROAD_SLICES);
    this.pixelRoadMat = new THREE.MeshLambertMaterial({ map: atlas.road, color: 0xffffff });
    this.hqRoadMat = createZeldaToonMaterial({
      name: 'hq_road',
      surfaceKind: 'asphalt',
      map: pbrBank.asphalt.map,
      normalMap: pbrBank.asphalt.normalMap,
      normalScale: new THREE.Vector2(0.62, 0.62),
      // Lane-aligned packed surface map: R paint integrity, G roughness (tire-wear grooves), B cavity
      roughnessMap: hqAtlas.roadRoughnessMap,
      roughness: 1.0,
      metalness: 0.02,
      envMapIntensity: 0.74,
      color: 0xffffff,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -2,
      highwayMarkings: true,
      worldCloudShadows: true,
    });
    applyWorldPbrOverlay(this.hqRoadMat, 'road');
    this.roadMesh = new THREE.Mesh(this.roadGeo, this.hqRoadMat);
    this.roadMesh.frustumCulled = false;
    this.roadMesh.receiveShadow = true;
    scene.add(this.roadMesh);

    // Curbs
    this.pixelCurbMat = new THREE.MeshLambertMaterial({ map: atlas.curb });
    this.hqCurbMat = createZeldaToonMaterial({
      name: 'hq_curb',
      surfaceKind: 'rock',
      map: pbrBank.concrete.map,
      normalMap: pbrBank.concrete.normalMap,
      normalScale: new THREE.Vector2(0.55, 0.55),
      roughnessMap: pbrBank.concrete.roughnessMap,
      roughness: 1.0,
      metalness: 0.02,
      envMapIntensity: 0.6,
      color: 0xffffff,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -2,
      curbMarkings: true,
    });
    applyWorldPbrOverlay(this.hqCurbMat, 'curb');

    this.curbLGeo = this.createRibbonGeometry(ROAD_SLICES);
    this.curbLMesh = new THREE.Mesh(this.curbLGeo, this.hqCurbMat);
    this.curbLMesh.frustumCulled = false;
    scene.add(this.curbLMesh);

    this.curbRGeo = this.createRibbonGeometry(ROAD_SLICES);
    this.curbRMesh = new THREE.Mesh(this.curbRGeo, this.hqCurbMat);
    this.curbRMesh.frustumCulled = false;
    scene.add(this.curbRMesh);

    // Infinite procedural terrain mesh
    this.pixelTerrainMat = new THREE.MeshLambertMaterial({
      map: atlas.terrain,
      color: initialTerrainTint,
      vertexColors: true,
    });
    this.hqTerrainMat = createZeldaToonMaterial({
      name: 'hq_terrain',
      surfaceKind: 'terrain',
      map: pbrBank.grass.map,
      normalMap: pbrBank.grass.normalMap,
      normalScale: new THREE.Vector2(0.68, 0.68),
      roughnessMap: pbrBank.grass.roughnessMap,
      cliffMap: pbrBank.cliff.map,
      cliffNormalMap: pbrBank.cliff.normalMap,
      cliffRoughnessMap: pbrBank.cliff.roughnessMap,
      roughness: 1.0,
      metalness: 0.0,
      envMapIntensity: 0.28,
      color: initialTerrainTint,
      vertexColors: true,
      worldCloudShadows: true,
      terrainCliffBlend: true,
    });
    applyWorldPbrOverlay(this.hqTerrainMat, 'terrain');

    this.infiniteTerrainGeo = this.createInfiniteTerrainGeometry(INF_TERRAIN_N, INF_TERRAIN_CELL);
    this.infiniteTerrainMesh = new THREE.Mesh(this.infiniteTerrainGeo, this.hqTerrainMat);
    this.infiniteTerrainMesh.frustumCulled = false;
    this.infiniteTerrainMesh.receiveShadow = true;
    // CRITICAL INVARIANT: infiniteTerrainMesh translates its floating-origin position every frame
    // so matrixAutoUpdate MUST stay true!
    this.infiniteTerrainMesh.matrixAutoUpdate = true;
    scene.add(this.infiniteTerrainMesh);

    // Freeze local matrices ONLY on stationary world-root meshes (their geometries slide in local space)
    for (const staticObj of [this.roadMesh, this.curbLMesh, this.curbRMesh]) {
      staticObj.updateMatrix();
      staticObj.matrixAutoUpdate = false;
    }
  }

  private createRibbonGeometry(slices: number): THREE.BufferGeometry {
    const vertCount = slices * 2;
    const positions = new Float32Array(vertCount * 3);
    const normals = new Float32Array(vertCount * 3);
    const uvs = new Float32Array(vertCount * 2);
    const indices = new Uint16Array((slices - 1) * 6);

    for (let i = 0; i < slices; i++) {
      normals[i * 6 + 1] = 1;
      normals[i * 6 + 4] = 1;
      uvs[i * 4] = 0;
      uvs[i * 4 + 2] = 1;
    }

    let idx = 0;
    for (let i = 0; i < slices - 1; i++) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices[idx++] = a;
      indices[idx++] = b;
      indices[idx++] = c;
      indices[idx++] = b;
      indices[idx++] = d;
      indices[idx++] = c;
    }

    const geo = new THREE.BufferGeometry();
    const posAttr = new THREE.BufferAttribute(positions, 3);
    posAttr.setUsage(THREE.DynamicDrawUsage);
    const uvAttr = new THREE.BufferAttribute(uvs, 2);
    uvAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', posAttr);
    geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    geo.setAttribute('uv', uvAttr);
    geo.setIndex(new THREE.BufferAttribute(indices, 1));
    return geo;
  }

  private createInfiniteTerrainGeometry(cells: number, cellSize: number): THREE.BufferGeometry {
    const vertsPerSide = cells + 1;
    const vertCount = vertsPerSide * vertsPerSide;
    const positions = new Float32Array(vertCount * 3);
    const normals = new Float32Array(vertCount * 3);
    const colors = new Float32Array(vertCount * 3);
    const uvs = new Float32Array(vertCount * 2);
    const indices = new Uint32Array(cells * cells * 6);

    const half = cells * cellSize * 0.5;
    let vi = 0;
    let ui = 0;
    for (let iz = 0; iz <= cells; iz++) {
      const lz = half - iz * cellSize; // iz increases along +ws => -Z in Three.js
      for (let ix = 0; ix <= cells; ix++) {
        const lx = ix * cellSize - half;
        positions[vi] = lx;
        positions[vi + 1] = 0;
        positions[vi + 2] = lz;
        normals[vi + 1] = 1;
        colors[vi] = 1;
        colors[vi + 1] = 1;
        colors[vi + 2] = 1;
        vi += 3;
        uvs[ui] = ix * 0.75;
        uvs[ui + 1] = iz * 0.75;
        ui += 2;
      }
    }

    let ii = 0;
    for (let iz = 0; iz < cells; iz++) {
      for (let ix = 0; ix < cells; ix++) {
        const a = iz * vertsPerSide + ix;
        const b = a + 1;
        const c = a + vertsPerSide;
        const d = c + 1;
        // Upward (+Y) front-facing winding in right-handed XZ (lz decreases as iz grows)
        indices[ii++] = a;
        indices[ii++] = b;
        indices[ii++] = c;
        indices[ii++] = b;
        indices[ii++] = d;
        indices[ii++] = c;
      }
    }

    const geo = new THREE.BufferGeometry();
    const posAttr = new THREE.BufferAttribute(positions, 3);
    posAttr.setUsage(THREE.DynamicDrawUsage);
    const normAttr = new THREE.BufferAttribute(normals, 3);
    normAttr.setUsage(THREE.DynamicDrawUsage);
    const colAttr = new THREE.BufferAttribute(colors, 3);
    colAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', posAttr);
    geo.setAttribute('normal', normAttr);
    geo.setAttribute('color', colAttr);
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setIndex(new THREE.BufferAttribute(indices, 1));
    return geo;
  }

  applyRibbonDrawRange(qualityTier: 0 | 1 | 2): void {
    const activeSlices = QUALITY_PROFILES[qualityTier].roadSlices;
    const indexCount = (activeSlices - 1) * 6;
    this.roadGeo.setDrawRange(0, indexCount);
    this.curbLGeo.setDrawRange(0, indexCount);
    this.curbRGeo.setDrawRange(0, indexCount);
  }

  invalidateRoadCache(): void {
    this.lastRoadSlicesBuilt = -1;
  }

  applyVisualStyle(isHq: boolean): void {
    this.curbLMesh.receiveShadow = isHq;
    this.curbRMesh.receiveShadow = isHq;
    this.roadMesh.material = isHq ? this.hqRoadMat : this.pixelRoadMat;
    this.curbLMesh.material = isHq ? this.hqCurbMat : this.pixelCurbMat;
    this.curbRMesh.material = isHq ? this.hqCurbMat : this.pixelCurbMat;
    this.infiniteTerrainMesh.material = isHq ? this.hqTerrainMat : this.pixelTerrainMat;
  }

  setTerrainTint(color: THREE.Color): void {
    this.pixelTerrainMat.color.copy(color);
    this.hqTerrainMat.color.copy(color);
  }

  setRoadTint(color: THREE.Color): void {
    this.pixelRoadMat.color.copy(color);
    this.hqRoadMat.color.copy(color);
  }

  update(originS: number, originX: number, originY: number, qualityTier: 0 | 1 | 2): void {
    this.updateInfiniteTerrain(originS, originX, originY);
    this.updateRoadRibbons(originS, originX, originY, qualityTier);
  }

  private updateInfiniteTerrain(originS: number, originX: number, originY: number): void {
    const snapX = Math.floor(originX / INF_TERRAIN_CELL) * INF_TERRAIN_CELL;
    const snapS = Math.floor(originS / INF_TERRAIN_CELL) * INF_TERRAIN_CELL;

    // Zero vertex work between grid crossings — just translate mesh in floating-origin space!
    this.infiniteTerrainMesh.position.set(
      snapX - originX,
      -originY,
      -signedTrackDelta(snapS, originS)
    );

    if (snapX === this.lastTerrSnapX && snapS === this.lastTerrSnapS) {
      return;
    }

    const prevSnapX = this.lastTerrSnapX;
    const prevSnapS = this.lastTerrSnapS;
    this.lastTerrSnapX = snapX;
    this.lastTerrSnapS = snapS;

    const posAttr = this.infiniteTerrainGeo.attributes.position as THREE.BufferAttribute;
    const normAttr = this.infiniteTerrainGeo.attributes.normal as THREE.BufferAttribute;
    const colAttr = this.infiniteTerrainGeo.attributes.color as THREE.BufferAttribute;
    const uvAttr = this.infiniteTerrainGeo.attributes.uv as THREE.BufferAttribute;

    const posArr = posAttr.array as Float32Array;
    const normArr = normAttr.array as Float32Array;
    const colArr = colAttr.array as Float32Array;
    const uvArr = uvAttr.array as Float32Array;

    const cells = INF_TERRAIN_N;
    const side = cells + 1;
    const half = cells * INF_TERRAIN_CELL * 0.5;
    const roadClearInner = ROAD_HALF_WIDTH + CURB_WIDTH + 2.4;
    const roadClearOuter = ROAD_HALF_WIDTH + CURB_WIDTH + 7.2;
    const twoCell = INF_TERRAIN_CELL * 2.0;

    if (!this.terrBaseColScratch || this.terrBaseColScratch.length !== colArr.length) {
      this.terrBaseColScratch = new Float32Array(colArr.length);
    }
    const baseCol = this.terrBaseColScratch;

    const dCellsX = Number.isFinite(prevSnapX) ? Math.round((snapX - prevSnapX) / INF_TERRAIN_CELL) : 9999;
    const dCellsS = Number.isFinite(prevSnapS) ? Math.round((snapS - prevSnapS) / INF_TERRAIN_CELL) : 9999;
    const canIncremental =
      Math.abs(dCellsX) <= 3 &&
      Math.abs(dCellsS) <= 3 &&
      (dCellsX !== 0 || dCellsS !== 0);

    const sampleVertex = (iz: number, ix: number, ws: number, rX: number, rY: number, uvV: number) => {
      const wx = snapX + ix * INF_TERRAIN_CELL - half;
      let wy = openWorldGroundY(wx, ws);

      const absLat = Math.abs(wx - rX);
      if (absLat < roadClearOuter) {
        const dip =
          absLat < roadClearInner
            ? 1.0
            : (roadClearOuter - absLat) / Math.max(0.5, roadClearOuter - roadClearInner);
        const smoothDip = dip * dip * (3 - 2 * dip);
        // Guarantee terrain triangles bridging curves & crests stay strictly below the highway deck!
        const depressed = Math.min(wy - 0.55 * smoothDip, rY - 0.52 * smoothDip);
        wy = wy + (depressed - wy) * smoothDip;
      }

      const vi = (iz * side + ix) * 3;
      const ui = (iz * side + ix) * 2;
      posArr[vi + 1] = wy;

      const relH = wy - rY;
      // Smooth continuous elevation & low-frequency spatial variation (eliminates hard horizontal contour bands)
      const smoothHi = THREE.MathUtils.smoothstep(relH, 12, 36);
      const smoothLow = THREE.MathUtils.smoothstep(-relH, 2, 18);
      const spatialWave =
        Math.sin(wx * 0.023 + ws * 0.019) * Math.cos(wx * 0.013 - ws * 0.029) * 0.045;
      const cr = 0.98 + smoothHi * 0.14 - smoothLow * 0.12 + spatialWave;
      const cg = 1.0 + smoothHi * 0.12 - smoothLow * 0.07 + spatialWave * 0.6;
      const cb = 0.96 + smoothHi * 0.18 - smoothLow * 0.05 - spatialWave * 0.5;
      baseCol[vi] = cr;
      baseCol[vi + 1] = cg;
      baseCol[vi + 2] = cb;
      colArr[vi] = cr;
      colArr[vi + 1] = cg;
      colArr[vi + 2] = cb;

      uvArr[ui] = wx * 0.16;
      uvArr[ui + 1] = uvV;
    };

    const computeNormalAndCliff = (iz: number, ix: number) => {
      const izPrev = iz > 0 ? iz - 1 : 0;
      const izNext = iz < cells ? iz + 1 : cells;
      const ixPrev = ix > 0 ? ix - 1 : 0;
      const ixNext = ix < cells ? ix + 1 : cells;

      const hL = posArr[(iz * side + ixPrev) * 3 + 1];
      const hR = posArr[(iz * side + ixNext) * 3 + 1];
      const hB = posArr[(izPrev * side + ix) * 3 + 1];
      const hF = posArr[(izNext * side + ix) * 3 + 1];

      const nx = hL - hR;
      const ny = twoCell;
      const nz = hF - hB;
      const inv = 1.0 / Math.hypot(nx, ny, nz);
      const nNormY = ny * inv;
      const idx = (iz * side + ix) * 3;
      normArr[idx] = nx * inv;
      normArr[idx + 1] = nNormY;
      normArr[idx + 2] = nz * inv;

      let cr = baseCol[idx];
      let cg = baseCol[idx + 1];
      let cb = baseCol[idx + 2];
      if (nNormY < 0.92) {
        const rockT = THREE.MathUtils.smoothstep(0.92 - nNormY, 0.0, 0.24) * 0.65;
        cr = cr * (1 - rockT) + 1.12 * rockT;
        cg = cg * (1 - rockT) + 1.01 * rockT;
        cb = cb * (1 - rockT) + 0.86 * rockT;
      }
      colArr[idx] = cr;
      colArr[idx + 1] = cg;
      colArr[idx + 2] = cb;
    };

    if (canIncremental) {
      // Shift overlapping interior vertices in-place (cuts high-speed riding CPU spikes by ~30x)
      const zStart = dCellsS >= 0 ? 0 : cells;
      const zEnd = dCellsS >= 0 ? side : -1;
      const zStep = dCellsS >= 0 ? 1 : -1;
      const xStart = dCellsX >= 0 ? 0 : cells;
      const xEnd = dCellsX >= 0 ? side : -1;
      const xStep = dCellsX >= 0 ? 1 : -1;

      for (let iz = zStart; iz !== zEnd; iz += zStep) {
        const srcZ = iz + dCellsS;
        if (srcZ < 0 || srcZ > cells) continue;
        for (let ix = xStart; ix !== xEnd; ix += xStep) {
          const srcX = ix + dCellsX;
          if (srcX < 0 || srcX > cells) continue;
          const dstI = iz * side + ix;
          const srcI = srcZ * side + srcX;
          const d3 = dstI * 3;
          const s3 = srcI * 3;
          posArr[d3 + 1] = posArr[s3 + 1];
          normArr[d3] = normArr[s3];
          normArr[d3 + 1] = normArr[s3 + 1];
          normArr[d3 + 2] = normArr[s3 + 2];
          baseCol[d3] = baseCol[s3];
          baseCol[d3 + 1] = baseCol[s3 + 1];
          baseCol[d3 + 2] = baseCol[s3 + 2];
          colArr[d3] = colArr[s3];
          colArr[d3 + 1] = colArr[s3 + 1];
          colArr[d3 + 2] = colArr[s3 + 2];
          const d2 = dstI * 2;
          const s2 = srcI * 2;
          uvArr[d2] = uvArr[s2];
          uvArr[d2 + 1] = uvArr[s2 + 1];
        }
      }

      // Sample ONLY newly uncovered border rows/columns
      for (let iz = 0; iz <= cells; iz++) {
        const newRow = iz + dCellsS < 0 || iz + dCellsS > cells;
        if (!newRow && dCellsX === 0) continue;
        const ws = snapS + iz * INF_TERRAIN_CELL - half;
        const rX = roadX(ws);
        const rY = roadY(ws);
        const uvV = ws * 0.16;
        if (newRow) {
          for (let ix = 0; ix <= cells; ix++) {
            sampleVertex(iz, ix, ws, rX, rY, uvV);
          }
        } else {
          for (let ix = 0; ix <= cells; ix++) {
            if (ix + dCellsX < 0 || ix + dCellsX > cells) {
              sampleVertex(iz, ix, ws, rX, rY, uvV);
            }
          }
        }
      }

      // Recompute normals only on newly sampled border + 1-cell neighbor seam
      const zMinBand = dCellsS < 0 ? 0 : Math.max(0, cells - dCellsS - 1);
      const zMaxBand = dCellsS < 0 ? Math.min(cells, -dCellsS + 1) : cells;
      const xMinBand = dCellsX < 0 ? 0 : Math.max(0, cells - dCellsX - 1);
      const xMaxBand = dCellsX < 0 ? Math.min(cells, -dCellsX + 1) : cells;

      for (let iz = 0; iz <= cells; iz++) {
        const inZBand = dCellsS !== 0 && iz >= zMinBand && iz <= zMaxBand;
        if (inZBand) {
          for (let ix = 0; ix <= cells; ix++) computeNormalAndCliff(iz, ix);
        } else if (dCellsX !== 0) {
          for (let ix = xMinBand; ix <= xMaxBand; ix++) computeNormalAndCliff(iz, ix);
        }
      }
    } else {
      // Full rebuild on boot or long teleport
      for (let iz = 0; iz <= cells; iz++) {
        const ws = snapS + iz * INF_TERRAIN_CELL - half;
        const rX = roadX(ws);
        const rY = roadY(ws);
        const uvV = ws * 0.16;
        for (let ix = 0; ix <= cells; ix++) {
          sampleVertex(iz, ix, ws, rX, rY, uvV);
        }
      }
      for (let iz = 0; iz <= cells; iz++) {
        for (let ix = 0; ix <= cells; ix++) {
          computeNormalAndCliff(iz, ix);
        }
      }
    }

    posAttr.needsUpdate = true;
    normAttr.needsUpdate = true;
    colAttr.needsUpdate = true;
    uvAttr.needsUpdate = true;
  }

  private updateRoadRibbons(
    originS: number,
    originX: number,
    originY: number,
    qualityTier: 0 | 1 | 2
  ): void {
    const activeSlices = QUALITY_PROFILES[qualityTier].roadSlices;
    if (
      Math.abs(originS - this.lastRoadBuiltS) < 0.015 &&
      Math.abs(originX - this.lastRoadBuiltX) < 0.015 &&
      Math.abs(originY - this.lastRoadBuiltY) < 0.015 &&
      this.lastRoadSlicesBuilt === activeSlices
    ) {
      return;
    }
    this.lastRoadBuiltS = originS;
    this.lastRoadBuiltX = originX;
    this.lastRoadBuiltY = originY;
    this.lastRoadSlicesBuilt = activeSlices;

    const baseS = Math.floor(originS / ROAD_SLICE_SNAP) * ROAD_SLICE_SNAP;
    const uvBaseRoad = Math.floor(originS / 12.0) * 12.0;
    const uvBaseCurb = Math.floor(originS / 4.0) * 4.0;

    const rPos = this.roadGeo.attributes.position as THREE.BufferAttribute;
    const rUv = this.roadGeo.attributes.uv as THREE.BufferAttribute;
    const clPos = this.curbLGeo.attributes.position as THREE.BufferAttribute;
    const clUv = this.curbLGeo.attributes.uv as THREE.BufferAttribute;
    const crPos = this.curbRGeo.attributes.position as THREE.BufferAttribute;
    const crUv = this.curbRGeo.attributes.uv as THREE.BufferAttribute;

    const rArr = rPos.array as Float32Array;
    const rUvArr = rUv.array as Float32Array;
    const clArr = clPos.array as Float32Array;
    const clUvArr = clUv.array as Float32Array;
    const crArr = crPos.array as Float32Array;
    const crUvArr = crUv.array as Float32Array;

    const f = this._f;
    const curbOuter = ROAD_HALF_WIDTH + CURB_WIDTH;

    for (let i = 0; i < activeSlices; i++) {
      const s = baseS + ROAD_SLICE_OFFSETS[i];
      sampleRoadFrame(s, f);
      const cx = f.x - originX;
      const cy = f.y - originY;
      const cz = -(s - originS);

      const vi = i * 6;
      const ui = i * 4;
      const vRoad = (s - uvBaseRoad) / 12.0;
      const vCurb = (s - uvBaseCurb) / 4.0;

      // Asphalt surface: [-ROAD_HALF_WIDTH, +ROAD_HALF_WIDTH]
      rArr[vi] = cx - f.rx * ROAD_HALF_WIDTH;
      rArr[vi + 1] = cy - f.ry * ROAD_HALF_WIDTH;
      rArr[vi + 2] = cz - f.rz * ROAD_HALF_WIDTH;
      rArr[vi + 3] = cx + f.rx * ROAD_HALF_WIDTH;
      rArr[vi + 4] = cy + f.ry * ROAD_HALF_WIDTH;
      rArr[vi + 5] = cz + f.rz * ROAD_HALF_WIDTH;
      rUvArr[ui + 1] = vRoad;
      rUvArr[ui + 3] = vRoad;

      // Left curb
      clArr[vi] = cx - f.rx * curbOuter;
      clArr[vi + 1] = cy - f.ry * curbOuter + 0.04;
      clArr[vi + 2] = cz - f.rz * curbOuter;
      clArr[vi + 3] = cx - f.rx * ROAD_HALF_WIDTH;
      clArr[vi + 4] = cy - f.ry * ROAD_HALF_WIDTH + 0.02;
      clArr[vi + 5] = cz - f.rz * ROAD_HALF_WIDTH;
      clUvArr[ui + 1] = vCurb;
      clUvArr[ui + 3] = vCurb;

      // Right curb
      crArr[vi] = cx + f.rx * ROAD_HALF_WIDTH;
      crArr[vi + 1] = cy + f.ry * ROAD_HALF_WIDTH + 0.02;
      crArr[vi + 2] = cz + f.rz * ROAD_HALF_WIDTH;
      crArr[vi + 3] = cx + f.rx * curbOuter;
      crArr[vi + 4] = cy + f.ry * curbOuter + 0.04;
      crArr[vi + 5] = cz + f.rz * curbOuter;
      crUvArr[ui + 1] = vCurb;
      crUvArr[ui + 3] = vCurb;
    }

    rPos.needsUpdate = true;
    rUv.needsUpdate = true;
    clPos.needsUpdate = true;
    clUv.needsUpdate = true;
    crPos.needsUpdate = true;
    crUv.needsUpdate = true;
  }

  dispose(scene: THREE.Scene): void {
    scene.remove(this.roadMesh, this.curbLMesh, this.curbRMesh, this.infiniteTerrainMesh);
    this.roadGeo.dispose();
    this.curbLGeo.dispose();
    this.curbRGeo.dispose();
    this.infiniteTerrainGeo.dispose();
    this.pixelRoadMat.dispose();
    this.hqRoadMat.dispose();
    this.pixelCurbMat.dispose();
    this.hqCurbMat.dispose();
    this.pixelTerrainMat.dispose();
    this.hqTerrainMat.dispose();
  }
}
