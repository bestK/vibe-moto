import * as THREE from 'three';
import {
  ROAD_HALF_WIDTH,
  RoadFrame,
  SHOULDER_HALF_WIDTH,
  TRACK_LENGTH,
  WorldAbsPos,
  getBiomeAt,
  getBoostPadInSlot,
  hash1,
  openWorldGroundY,
  roadFrameToLocalWorld,
  roadToWorldAbs,
  roadX,
  roadY,
  sampleRoadFrame,
  signedTrackDelta,
  worldAbsToLocal,
} from '../RoadMath';
import { getPixelAtlas } from '../PixelTextures';
import { getChinaAtlas } from '../ChinaTextures';
import { getHqAtlas } from '../HqTextures';
import { getRealPbrBank } from '../PbrAssets';
import { createZeldaToonMaterial, setZeldaToonSpecular } from '../ZeldaToon';
import {
  ARCADE_CITY_CONFIG,
  createArcadeCityLandmark,
  isNearArcadeCity,
  type ArcadeCityRig,
} from '../ArcadeCityLandmark';
import type { HqAssetBank } from '../HqAssets';
import type { OnFootState } from '../OnFootController';
import type { RiderRenderState } from '../types';
import {
  QUALITY_PROFILES,
  createRoadFrameScratch,
  makeInstanced,
  mergeBoxGeometries,
  sampleAnchoredGroundY,
  setRoadBasisQuaternion,
} from './RenderShared';

const MAX_PROPS_PER_POOL = 96;
const WILD_CELL = 36.0;
const MAX_WILD_PROPS = 144;
const GAS_STATION_STOPS = [420, 1620] as const;
const DINER_STOPS = [900, 2100] as const;

/**
 * Stylized rounded sunlit broadleaf tree: tapered trunk + 6 overlapping lumpy canopy
 * lobes with upward-biased normals and bright golden-lime -> emerald vertex colors.
 */
function createStylizedBroadleafGeometry(): THREE.BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  const col: number[] = [];
  const top = new THREE.Color('#b6f258');
  const side = new THREE.Color('#66c83b');
  const under = new THREE.Color('#429834');
  const bark = new THREE.Color('#7a5436');
  const tmp = new THREE.Color();

  const trunk = new THREE.CylinderGeometry(0.16, 0.28, 3.0, 8, 1, true).toNonIndexed();
  trunk.translate(0, 1.45, 0);
  const tp = trunk.attributes.position.array as Float32Array;
  const tn = trunk.attributes.normal.array as Float32Array;
  for (let i = 0; i < tp.length; i += 3) {
    pos.push(tp[i], tp[i + 1], tp[i + 2]);
    nor.push(tn[i], tn[i + 1], tn[i + 2]);
    const shade = 0.78 + 0.22 * Math.min(1, tp[i + 1] / 3.0);
    col.push(bark.r * shade, bark.g * shade, bark.b * shade);
  }
  trunk.dispose();

  const blobs = [
    { x: 0.0, y: 3.85, z: 0.0, r: 1.72 },
    { x: 1.05, y: 3.30, z: 0.50, r: 1.25 },
    { x: -1.02, y: 3.35, z: -0.35, r: 1.32 },
    { x: 0.15, y: 4.88, z: -0.22, r: 1.18 },
    { x: -0.45, y: 3.55, z: 0.92, r: 1.08 },
    { x: 0.55, y: 3.45, z: -0.88, r: 1.10 },
  ];
  for (let b = 0; b < blobs.length; b++) {
    const bl = blobs[b];
    const ico = new THREE.IcosahedronGeometry(1, 2);
    const ip = ico.attributes.position.array as Float32Array;
    for (let i = 0; i < ip.length; i += 3) {
      const nx = ip[i];
      const ny = ip[i + 1];
      const nz = ip[i + 2];
      const lump =
        1 +
        0.12 * Math.sin(nx * 4.8 + b * 1.9) * Math.cos(nz * 4.1 - b) +
        0.07 * Math.sin(ny * 6.3 + nx * 2.5 + b * 2.7);
      const r = bl.r * lump;
      const px = bl.x + nx * r;
      const py = bl.y + ny * r * 0.88;
      const pz = bl.z + nz * r;
      pos.push(px, py, pz);
      const bnx = nx * 0.82;
      const bny = ny * 0.66 + 0.42;
      const bnz = nz * 0.82;
      const invN = 1 / Math.hypot(bnx, bny, bnz);
      nor.push(bnx * invN, bny * invN, bnz * invN);
      const crownH = THREE.MathUtils.smoothstep(py, 2.5, 5.4);
      const upT = THREE.MathUtils.clamp(THREE.MathUtils.smoothstep(ny, -0.65, 0.75) * 0.65 + crownH * 0.45, 0, 1);
      tmp.copy(under).lerp(side, Math.min(1, upT * 1.55));
      tmp.lerp(top, THREE.MathUtils.smoothstep(upT, 0.45, 0.96));
      const core = 0.88 + 0.12 * THREE.MathUtils.smoothstep(Math.hypot(px, pz), 0.35, 2.2);
      col.push(tmp.r * core, tmp.g * core, tmp.b * core);
    }
    ico.dispose();
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.computeBoundingSphere();
  return geo;
}

/** Lamp-local glow geometry: quad 0 = camera-facing glow billboard, quad 1 = ground light pool (aKind). */
function createLampGlowGeometry(): THREE.BufferGeometry {
  const positions = new Float32Array([
    -1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0,
    -1, 0, -1, 1, 0, -1, 1, 0, 1, -1, 0, 1,
  ]);
  const kinds = new Float32Array([0, 0, 0, 0, 1, 1, 1, 1]);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('aKind', new THREE.BufferAttribute(kinds, 1));
  geo.setIndex([0, 1, 2, 0, 2, 3, 4, 6, 5, 4, 7, 6]);
  return geo;
}

function createLampGlowMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uIntensity: { value: 0 },
      uColor: { value: new THREE.Color(1.0, 0.78, 0.5) },
    },
    vertexShader: /* glsl */ `
      attribute float aKind;
      varying vec2 vQuad;
      varying float vKind;
      varying float vFade;
      void main() {
        vKind = aKind;
        vec4 mvPos;
        if ( aKind < 0.5 ) {
          vec4 head = instanceMatrix * vec4( 1.32, 5.88, 0.0, 1.0 );
          mvPos = modelViewMatrix * head;
          mvPos.xy += position.xy * 1.45;
          vQuad = position.xy;
        } else {
          vec4 g = instanceMatrix * vec4( 1.32 + position.x * 4.8, 0.1, position.z * 4.8, 1.0 );
          mvPos = modelViewMatrix * g;
          vQuad = position.xz;
        }
        vFade = 1.0 - smoothstep( 110.0, 230.0, -mvPos.z );
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uIntensity;
      uniform vec3 uColor;
      varying vec2 vQuad;
      varying float vKind;
      varying float vFade;
      void main() {
        float r2 = dot( vQuad, vQuad );
        float a = vKind < 0.5
          ? exp( -r2 * 4.2 ) * 0.75 + exp( -r2 * 22.0 ) * 0.9
          : exp( -r2 * 3.0 ) * 0.30;
        a *= ( 1.0 - smoothstep( 0.86, 1.0, sqrt( r2 ) ) ) * uIntensity * vFade;
        gl_FragColor = vec4( uColor * a, 1.0 );
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: false,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });
}

function buildGasStationGroup(
  china: ReturnType<typeof getChinaAtlas>,
  initialSignMap: THREE.Texture
): { group: THREE.Group; pixelBody: THREE.Group; signMat: THREE.MeshBasicMaterial } {
  const g = new THREE.Group();
  const pixelBody = new THREE.Group();
  const structGeo = mergeBoxGeometries(
    [
      // Iconic red cantilevered canopy roof
      { w: 10.6, h: 1.25, d: 15.0, x: 0, y: 5.55, z: 0, colorHex: 0xd62828 },
      { w: 10.8, h: 0.25, d: 15.2, x: 0, y: 4.92, z: 0, colorHex: 0xf8f9fa },
      // Warm glowing ceiling light strips
      { w: 6.4, h: 0.14, d: 11.0, x: -0.6, y: 4.84, z: 0, colorHex: 0xfff3b0 },
      // 4 crisp white steel support pillars
      { w: 0.55, h: 5.0, d: 0.55, x: -3.2, y: 2.5, z: -4.6, colorHex: 0xedf2f4 },
      { w: 0.55, h: 5.0, d: 0.55, x: 2.2, y: 2.5, z: -4.6, colorHex: 0xedf2f4 },
      { w: 0.55, h: 5.0, d: 0.55, x: -3.2, y: 2.5, z: 4.6, colorHex: 0xedf2f4 },
      { w: 0.55, h: 5.0, d: 0.55, x: 2.2, y: 2.5, z: 4.6, colorHex: 0xedf2f4 },
      // 2 red-white fuel dispenser islands
      { w: 1.15, h: 1.85, d: 2.2, x: -1.6, y: 0.92, z: -2.6, colorHex: 0xe63946 },
      { w: 1.18, h: 0.72, d: 1.9, x: -1.6, y: 1.48, z: -2.6, colorHex: 0xf8f9fa },
      { w: 1.15, h: 1.85, d: 2.2, x: -1.6, y: 0.92, z: 2.6, colorHex: 0xe63946 },
      { w: 1.18, h: 0.72, d: 1.9, x: -1.6, y: 1.48, z: 2.6, colorHex: 0xf8f9fa },
      // Concrete apron slab
      { w: 11.4, h: 0.14, d: 16.2, x: 0, y: 0.05, z: 0, colorHex: 0x6c757d },
    ],
    true
  );
  pixelBody.add(new THREE.Mesh(structGeo, new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true })));

  // 24H convenience store booth behind pumps (pixel fallback)
  const store = new THREE.Mesh(
    new THREE.BoxGeometry(5.2, 4.0, 11.2),
    new THREE.MeshLambertMaterial({ map: china.gasStore, flatShading: true })
  );
  store.position.set(5.4, 2.0, 0);
  pixelBody.add(store);
  g.add(pixelBody);

  // Road-facing & approach-facing signboards (shared across Pixel & HQ)
  const signMat = new THREE.MeshBasicMaterial({ map: initialSignMap, side: THREE.DoubleSide });
  const frontSign = new THREE.Mesh(new THREE.PlaneGeometry(10.2, 1.35), signMat);
  frontSign.position.set(0, 5.58, 7.66);
  g.add(frontSign);
  const sideSign = new THREE.Mesh(new THREE.PlaneGeometry(13.8, 1.35), signMat);
  sideSign.position.set(-5.48, 5.58, 0);
  sideSign.rotation.y = -Math.PI / 2;
  g.add(sideSign);

  return { group: g, pixelBody, signMat };
}

function buildDinerGroup(
  china: ReturnType<typeof getChinaAtlas>,
  initialSignMap: THREE.Texture
): { group: THREE.Group; pixelBody: THREE.Group; signMat: THREE.MeshBasicMaterial } {
  const g = new THREE.Group();
  const pixelBody = new THREE.Group();

  // White ceramic-tiled national highway restaurant building (pixel fallback)
  const building = new THREE.Mesh(
    new THREE.BoxGeometry(8.0, 4.6, 13.6),
    new THREE.MeshLambertMaterial({ map: china.dinerFacade, flatShading: true })
  );
  building.position.set(-2.4, 2.3, 0);
  pixelBody.add(building);

  // Blue roadside awning, outdoor tables/stools, and roof frame
  const propsGeo = mergeBoxGeometries(
    [
      { w: 4.2, h: 0.34, d: 13.8, x: 3.4, y: 3.55, z: 0, colorHex: 0x1d4ed8 },
      { w: 0.25, h: 3.5, d: 0.25, x: 5.2, y: 1.75, z: -6.2, colorHex: 0x94a3b8 },
      { w: 0.25, h: 3.5, d: 0.25, x: 5.2, y: 1.75, z: 6.2, colorHex: 0x94a3b8 },
      // Roadside plastic dining tables & crimson stools
      { w: 1.4, h: 0.82, d: 1.4, x: 3.4, y: 0.42, z: -3.2, colorHex: 0xf8f9fa },
      { w: 0.45, h: 0.5, d: 0.45, x: 2.3, y: 0.25, z: -3.2, colorHex: 0xe63946 },
      { w: 0.45, h: 0.5, d: 0.45, x: 4.5, y: 0.25, z: -3.2, colorHex: 0xe63946 },
      { w: 1.4, h: 0.82, d: 1.4, x: 3.4, y: 0.42, z: 3.2, colorHex: 0xf8f9fa },
      { w: 0.45, h: 0.5, d: 0.45, x: 2.3, y: 0.25, z: 3.2, colorHex: 0xe63946 },
      { w: 0.45, h: 0.5, d: 0.45, x: 4.5, y: 0.25, z: 3.2, colorHex: 0xe63946 },
      // Concrete patio
      { w: 12.8, h: 0.14, d: 15.2, x: 0.4, y: 0.05, z: 0, colorHex: 0x7a7d85 },
    ],
    true
  );
  pixelBody.add(new THREE.Mesh(propsGeo, new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true })));

  // 4 glowing red pixel lanterns hanging under the blue awning
  const lanternGeo = mergeBoxGeometries([
    { w: 0.52, h: 0.68, d: 0.52, x: 5.0, y: 3.05, z: -4.8 },
    { w: 0.52, h: 0.68, d: 0.52, x: 5.0, y: 3.05, z: -1.6 },
    { w: 0.52, h: 0.68, d: 0.52, x: 5.0, y: 3.05, z: 1.6 },
    { w: 0.52, h: 0.68, d: 0.52, x: 5.0, y: 3.05, z: 4.8 },
  ]);
  pixelBody.add(new THREE.Mesh(lanternGeo, new THREE.MeshBasicMaterial({ map: china.lantern })));
  g.add(pixelBody);

  // Rooftop signboard
  const signMat = new THREE.MeshBasicMaterial({ map: initialSignMap, side: THREE.DoubleSide });
  const frontSign = new THREE.Mesh(new THREE.PlaneGeometry(11.0, 2.3), signMat);
  frontSign.position.set(0.2, 6.25, 6.7);
  g.add(frontSign);
  const sideSign = new THREE.Mesh(new THREE.PlaneGeometry(13.2, 2.3), signMat);
  sideSign.position.set(1.78, 6.25, 0);
  sideSign.rotation.y = Math.PI / 2;
  g.add(sideSign);

  return { group: g, pixelBody, signMat };
}

/**
 * Owns instanced pine/palm/broadleaf trees, boulders, billboards, streetlights,
 * highway delineator posts, boost pads, checkered lap arch, infinite wilderness props,
 * and roadside diner/gas-station/arcade landmarks.
 */
export class SceneryLayer {
  private readonly propsGroup = new THREE.Group();
  private propsAnchorX = Number.NaN;
  private propsAnchorS = Number.NaN;
  private lastPropsLampBoost = false;
  private lastPropsRange = -1;

  private readonly pixelPineGeo: THREE.BufferGeometry;
  private readonly pixelPineMat: THREE.Material;
  private readonly pixelPalmGeo: THREE.BufferGeometry;
  private readonly pixelPalmMat: THREE.Material;
  private readonly pixelRockGeo: THREE.BufferGeometry;
  private readonly pixelRockMat: THREE.Material;
  private readonly pixelPostMat: THREE.MeshLambertMaterial;
  private readonly hqPostMat: THREE.MeshStandardMaterial;
  private readonly hqRockMat: THREE.MeshStandardMaterial;

  private readonly trunkInst: THREE.InstancedMesh;
  private readonly pineInst: THREE.InstancedMesh;
  private readonly palmInst: THREE.InstancedMesh;
  private readonly broadleafInst: THREE.InstancedMesh;
  private readonly rockInst: THREE.InstancedMesh;
  private readonly postInst: THREE.InstancedMesh;
  private readonly lampInst: THREE.InstancedMesh;
  private readonly lampLensInst: THREE.InstancedMesh;
  private readonly lampLensMat: THREE.MeshBasicMaterial;
  private readonly lampGlowInst: THREE.InstancedMesh;
  private readonly lampGlowMat: THREE.ShaderMaterial;
  private lampGlowLevel = 0;
  private readonly boostInst: THREE.InstancedMesh;
  private readonly boostMat: THREE.MeshBasicMaterial;
  private readonly billboardBoards: THREE.Mesh[] = [];
  private readonly billboardPolesInst: THREE.InstancedMesh;
  private readonly lapArchGroup: THREE.Group;
  private readonly pixelLapArchFrame: THREE.Mesh;
  private readonly lapArchBannerMat: THREE.MeshBasicMaterial;
  private hqLapArchModel: THREE.Group | null = null;

  private readonly wildGroup = new THREE.Group();
  private readonly wildTrunkInst: THREE.InstancedMesh;
  private readonly wildPineInst: THREE.InstancedMesh;
  private readonly wildRockInst: THREE.InstancedMesh;
  private lastWildSnapX = Number.NaN;
  private lastWildSnapS = Number.NaN;

  private readonly gasStationGroup: THREE.Group;
  private readonly pixelGasBody: THREE.Group;
  private readonly gasSignMat: THREE.MeshBasicMaterial;
  private hqGasModel: THREE.Group | null = null;
  private readonly dinerGroup: THREE.Group;
  private readonly pixelDinerBody: THREE.Group;
  private readonly dinerSignMat: THREE.MeshBasicMaterial;
  private hqDinerModel: THREE.Group | null = null;
  private readonly arcadeCityRig: ArcadeCityRig;

  private hqModelsApplied = false;

  // Reusable scratch math objects (zero GC per frame)
  private readonly _f: RoadFrame = createRoadFrameScratch();
  private readonly _v1 = new THREE.Vector3();
  private readonly _q = new THREE.Quaternion();
  private readonly _m4 = new THREE.Matrix4();
  private readonly _scale = new THREE.Vector3();
  private readonly _dummy = new THREE.Object3D();
  private readonly _absTmp: WorldAbsPos = { wx: 0, wy: 0, ws: 0 };

  constructor(scene: THREE.Scene, renderer: THREE.WebGLRenderer) {
    const atlas = getPixelAtlas();
    const hqAtlas = getHqAtlas();
    const china = getChinaAtlas();
    const pbrBank = getRealPbrBank(renderer);

    // Instanced roadside props
    const trunkGeo = new THREE.BoxGeometry(0.95, 5.2, 0.95);
    trunkGeo.translate(0, 2.6, 0);
    const barkMat = new THREE.MeshLambertMaterial({ map: atlas.bark, flatShading: true });
    this.trunkInst = makeInstanced(scene, trunkGeo, barkMat, MAX_PROPS_PER_POOL);

    const pineGeo = new THREE.ConeGeometry(3.2, 7.6, 6);
    pineGeo.translate(0, 7.0, 0);
    const pineMat = new THREE.MeshLambertMaterial({ map: atlas.foliagePine, flatShading: true });
    this.pixelPineGeo = pineGeo;
    this.pixelPineMat = pineMat;
    this.pineInst = makeInstanced(scene, pineGeo, pineMat, MAX_PROPS_PER_POOL);

    const palmGeo = new THREE.BoxGeometry(5.6, 1.4, 5.6);
    palmGeo.translate(0, 6.2, 0);
    const palmMat = new THREE.MeshLambertMaterial({ map: atlas.foliagePalm, flatShading: true });
    this.pixelPalmGeo = palmGeo;
    this.pixelPalmMat = palmMat;
    this.palmInst = makeInstanced(scene, palmGeo, palmMat, MAX_PROPS_PER_POOL);

    const rockGeo = new THREE.BoxGeometry(6.8, 7.5, 6.4);
    rockGeo.translate(0, 3.4, 0);
    const rockMat = new THREE.MeshLambertMaterial({ map: atlas.canyonRock, flatShading: true });
    this.pixelRockGeo = rockGeo;
    this.pixelRockMat = rockMat;
    this.hqRockMat = createZeldaToonMaterial({
      name: 'hq_meadow_boulder',
      surfaceKind: 'rock',
      color: 0xa0aab4,
      normalMap: pbrBank.concrete.normalMap,
      normalScale: new THREE.Vector2(0.95, 0.95),
      roughnessMap: pbrBank.concrete.roughnessMap,
      roughness: 0.88,
      metalness: 0.02,
      envMapIntensity: 0.44,
      vertexColors: false,
    });
    this.rockInst = makeInstanced(scene, rockGeo, rockMat, MAX_PROPS_PER_POOL);

    // Stylized rounded sunlit broadleaf trees (HQ coastal meadows, mixed with palms)
    this.broadleafInst = makeInstanced(
      scene,
      createStylizedBroadleafGeometry(),
      new THREE.MeshStandardMaterial({
        name: 'hq_broadleaf_canopy',
        vertexColors: true,
        roughness: 0.78,
        metalness: 0.0,
        envMapIntensity: 0.52,
      }),
      MAX_PROPS_PER_POOL
    );
    this.broadleafInst.visible = false;

    // Infinite wilderness trees & boulders (anchored in wildGroup so zero CPU between 36m crossings)
    this.wildTrunkInst = new THREE.InstancedMesh(trunkGeo, barkMat, MAX_WILD_PROPS);
    this.wildTrunkInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.wildTrunkInst.frustumCulled = false;
    this.wildTrunkInst.count = 0;
    this.wildPineInst = new THREE.InstancedMesh(pineGeo, pineMat, MAX_WILD_PROPS);
    this.wildPineInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.wildPineInst.frustumCulled = false;
    this.wildPineInst.count = 0;
    this.wildRockInst = new THREE.InstancedMesh(rockGeo, rockMat, MAX_WILD_PROPS);
    this.wildRockInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.wildRockInst.frustumCulled = false;
    this.wildRockInst.count = 0;
    this.wildGroup.add(this.wildTrunkInst, this.wildPineInst, this.wildRockInst);
    scene.add(this.wildGroup);

    // Sleek galvanized highway delineator post with concrete footing & reflective top band
    const postGeo = mergeBoxGeometries(
      [
        { w: 0.14, h: 1.05, d: 0.14, x: 0, y: 0.52, z: 0, colorHex: 0x9aa3ae },
        { w: 0.24, h: 0.18, d: 0.24, x: 0, y: 0.09, z: 0, colorHex: 0x626972 },
        { w: 0.155, h: 0.16, d: 0.155, x: 0, y: 0.88, z: 0, colorHex: 0xc93b3b },
      ],
      true
    );
    this.pixelPostMat = new THREE.MeshLambertMaterial({ color: 0xe9ecef, flatShading: true });
    this.hqPostMat = createZeldaToonMaterial({
      name: 'hq_steel_post',
      surfaceKind: 'metal',
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.36,
      metalness: 0.72,
      envMapIntensity: 1.25,
    });
    this.postInst = makeInstanced(scene, postGeo, this.hqPostMat, MAX_PROPS_PER_POOL * 2);

    // Highway streetlight pole + curved arm + warm lamp housing
    const lampGeo = mergeBoxGeometries(
      [
        { w: 0.16, h: 6.2, d: 0.16, x: 0, y: 3.1, z: 0, colorHex: 0x454f5e },
        { w: 0.34, h: 0.35, d: 0.34, x: 0, y: 0.18, z: 0, colorHex: 0x626b78 },
        { w: 1.45, h: 0.11, d: 0.11, x: 0.68, y: 6.12, z: 0, colorHex: 0x515c6c },
        { w: 0.52, h: 0.14, d: 0.24, x: 1.32, y: 6.02, z: 0, colorHex: 0xffe49e },
      ],
      true
    );
    const lampMat = createZeldaToonMaterial({
      name: 'hq_street_lamp',
      surfaceKind: 'metal',
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.38,
      metalness: 0.72,
      envMapIntensity: 1.15,
    });
    this.lampInst = makeInstanced(scene, lampGeo, lampMat, MAX_PROPS_PER_POOL);

    // Emissive lamp lens + additive volumetric glow sprite & soft ground light pool
    const lensGeo = mergeBoxGeometries([{ w: 0.46, h: 0.04, d: 0.2, x: 1.32, y: 5.93, z: 0 }]);
    this.lampLensMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.92, 0.9, 0.84) });
    this.lampLensInst = new THREE.InstancedMesh(lensGeo, this.lampLensMat, MAX_PROPS_PER_POOL);
    this.lampLensInst.instanceMatrix = this.lampInst.instanceMatrix;
    this.lampLensInst.frustumCulled = false;
    this.lampLensInst.count = 0;

    this.lampGlowMat = createLampGlowMaterial();
    this.lampGlowInst = new THREE.InstancedMesh(createLampGlowGeometry(), this.lampGlowMat, MAX_PROPS_PER_POOL);
    this.lampGlowInst.instanceMatrix = this.lampInst.instanceMatrix;
    this.lampGlowInst.frustumCulled = false;
    this.lampGlowInst.renderOrder = 3;
    this.lampGlowInst.count = 0;
    this.lampGlowInst.visible = false;

    // Road boost pads (direct scene child, positioned per frame with pulse)
    const boostGeo = new THREE.PlaneGeometry(3.1, 7.2);
    boostGeo.rotateX(-Math.PI / 2);
    this.boostMat = new THREE.MeshBasicMaterial({ map: hqAtlas.boostPadMap, polygonOffset: true, polygonOffsetFactor: -2 });
    this.boostInst = makeInstanced(scene, boostGeo, this.boostMat, 20);

    // 8 pooled roadside billboards with galvanized steel I-beam truss
    const bbGeo = new THREE.PlaneGeometry(7.6, 3.8);
    bbGeo.translate(0, 5.4, 0.06);
    const polesGeo = mergeBoxGeometries(
      [
        { w: 0.24, h: 5.8, d: 0.24, x: -2.6, y: 2.9, z: -0.14, colorHex: 0x6c7580 },
        { w: 0.24, h: 5.8, d: 0.24, x: 2.6, y: 2.9, z: -0.14, colorHex: 0x6c7580 },
        { w: 0.52, h: 0.42, d: 0.52, x: -2.6, y: 0.21, z: -0.14, colorHex: 0x8a8780 },
        { w: 0.52, h: 0.42, d: 0.52, x: 2.6, y: 0.21, z: -0.14, colorHex: 0x8a8780 },
        { w: 5.4, h: 0.16, d: 0.16, x: 0, y: 3.35, z: -0.14, colorHex: 0x5c6470 },
        { w: 7.82, h: 4.02, d: 0.14, x: 0, y: 5.4, z: -0.04, colorHex: 0x3b424c },
      ],
      true
    );
    const polesMat = createZeldaToonMaterial({
      name: 'hq_billboard_steel',
      surfaceKind: 'metal',
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.40,
      metalness: 0.72,
      envMapIntensity: 1.15,
    });
    this.billboardPolesInst = makeInstanced(scene, polesGeo, polesMat, 8);
    this.billboardPolesInst.castShadow = true;
    this.billboardPolesInst.receiveShadow = true;
    for (let i = 0; i < 8; i++) {
      const board = new THREE.Mesh(
        bbGeo,
        new THREE.MeshStandardMaterial({
          map: hqAtlas.billboardMaps[i % hqAtlas.billboardMaps.length],
          roughness: 0.48,
          metalness: 0.04,
          envMapIntensity: 0.48,
        })
      );
      board.visible = false;
      board.castShadow = true;
      board.receiveShadow = true;
      this.billboardBoards.push(board);
    }

    // Checkered 3D Start/Finish Lap Arch placed at cyclic loop s = 0
    this.lapArchGroup = new THREE.Group();
    const archSpan = ROAD_HALF_WIDTH + 1.3;
    const archFrameGeo = mergeBoxGeometries(
      [
        { w: 0.9, h: 7.4, d: 0.9, x: -archSpan, y: 3.7, z: 0, colorHex: 0x24283b },
        { w: 0.9, h: 7.4, d: 0.9, x: archSpan, y: 3.7, z: 0, colorHex: 0x24283b },
        { w: 1.05, h: 0.55, d: 1.05, x: -archSpan, y: 7.6, z: 0, colorHex: 0x00f5d4 },
        { w: 1.05, h: 0.55, d: 1.05, x: archSpan, y: 7.6, z: 0, colorHex: 0x00f5d4 },
        { w: archSpan * 2 + 1.0, h: 0.35, d: 0.72, x: 0, y: 7.45, z: 0, colorHex: 0xffd166 },
      ],
      true
    );
    this.pixelLapArchFrame = new THREE.Mesh(
      archFrameGeo,
      new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true })
    );
    this.lapArchGroup.add(this.pixelLapArchFrame);

    const archBannerGeo = new THREE.PlaneGeometry(archSpan * 2 - 0.5, 2.15);
    this.lapArchBannerMat = new THREE.MeshBasicMaterial({
      map: hqAtlas.lapArchMap,
      side: THREE.DoubleSide,
    });
    const archBanner = new THREE.Mesh(archBannerGeo, this.lapArchBannerMat);
    archBanner.position.set(0, 6.25, 0);
    this.lapArchGroup.add(archBanner);
    this.lapArchGroup.visible = false;

    this.propsGroup.add(
      this.trunkInst,
      this.pineInst,
      this.palmInst,
      this.broadleafInst,
      this.rockInst,
      this.postInst,
      this.lampInst,
      this.lampLensInst,
      this.lampGlowInst,
      this.billboardPolesInst,
      ...this.billboardBoards,
      this.lapArchGroup
    );
    scene.add(this.propsGroup);

    // Chinese Roadside Gas Station pooled group
    const gasBuilt = buildGasStationGroup(china, hqAtlas.gasSignMap);
    this.gasStationGroup = gasBuilt.group;
    this.pixelGasBody = gasBuilt.pixelBody;
    this.gasSignMat = gasBuilt.signMat;
    this.gasStationGroup.visible = false;
    scene.add(this.gasStationGroup);

    // Chinese National Highway Restaurant pooled group
    const dinerBuilt = buildDinerGroup(china, hqAtlas.dinerSignMap);
    this.dinerGroup = dinerBuilt.group;
    this.pixelDinerBody = dinerBuilt.pixelBody;
    this.dinerSignMat = dinerBuilt.signMat;
    this.dinerGroup.visible = false;
    scene.add(this.dinerGroup);

    // 3D Arcade City open-world landmark beside the highway near spawn
    this.arcadeCityRig = createArcadeCityLandmark();
    scene.add(this.arcadeCityRig.group);
  }

  invalidatePropsCache(): void {
    this.lastPropsRange = -1;
  }

  applyVisualStyle(isHq: boolean, bank: HqAssetBank | null): void {
    const useHqModels = isHq && bank !== null;
    this.hqModelsApplied = useHqModels;
    this.propsAnchorS = Number.NaN; // force roadside prop pools (palms vs broadleaf) to rebuild

    this.postInst.material = isHq ? this.hqPostMat : this.pixelPostMat;
    this.postInst.castShadow = isHq;
    this.postInst.receiveShadow = isHq;

    this.pineInst.castShadow = useHqModels;
    this.pineInst.receiveShadow = useHqModels;
    // Far wilderness props (>56m off highway) sit outside the +-31m sun shadow frustum — skip shadow caster pass
    this.wildPineInst.castShadow = false;
    this.palmInst.castShadow = useHqModels;
    this.rockInst.castShadow = useHqModels;
    this.rockInst.receiveShadow = useHqModels;
    this.wildRockInst.castShadow = false;

    if (useHqModels && bank) {
      setZeldaToonSpecular(bank.pine.material, 0, 32);
      setZeldaToonSpecular(bank.palm.material, 0, 32);
      setZeldaToonSpecular(bank.boulder.material, 0, 32);

      this.pineInst.geometry = bank.pine.geometry;
      this.pineInst.material = bank.pine.material;
      this.wildPineInst.geometry = bank.pine.geometry;
      this.wildPineInst.material = bank.pine.material;
      this.palmInst.geometry = bank.palm.geometry;
      this.palmInst.material = bank.palm.material;
      this.rockInst.geometry = bank.boulder.geometry;

      const srcRockMat = Array.isArray(bank.boulder.material)
        ? bank.boulder.material[0]
        : bank.boulder.material;
      if (srcRockMat && 'normalMap' in srcRockMat && (srcRockMat as THREE.MeshStandardMaterial).normalMap) {
        this.hqRockMat.normalMap = (srcRockMat as THREE.MeshStandardMaterial).normalMap;
        this.hqRockMat.needsUpdate = true;
      }
      this.rockInst.material = this.hqRockMat;
      this.wildRockInst.geometry = bank.boulder.geometry;
      this.wildRockInst.material = this.hqRockMat;

      this.trunkInst.visible = false;
      this.wildTrunkInst.visible = false;
      this.broadleafInst.visible = true;
      this.broadleafInst.castShadow = true;
      this.broadleafInst.receiveShadow = true;
    } else {
      this.pineInst.geometry = this.pixelPineGeo;
      this.pineInst.material = this.pixelPineMat;
      this.wildPineInst.geometry = this.pixelPineGeo;
      this.wildPineInst.material = this.pixelPineMat;
      this.palmInst.geometry = this.pixelPalmGeo;
      this.palmInst.material = this.pixelPalmMat;
      this.rockInst.geometry = this.pixelRockGeo;
      this.rockInst.material = this.pixelRockMat;
      this.wildRockInst.geometry = this.pixelRockGeo;
      this.wildRockInst.material = this.pixelRockMat;
      this.trunkInst.visible = true;
      this.wildTrunkInst.visible = true;
      this.broadleafInst.visible = false;
    }

    const hqAtlas = getHqAtlas();
    const pixelAtlas = getPixelAtlas();
    const chinaAtlas = getChinaAtlas();

    this.boostMat.map = isHq ? hqAtlas.boostPadMap : pixelAtlas.boostPad;
    this.boostMat.needsUpdate = true;
    for (let i = 0; i < this.billboardBoards.length; i++) {
      const mat = this.billboardBoards[i].material as THREE.MeshStandardMaterial;
      mat.map = isHq
        ? hqAtlas.billboardMaps[i % hqAtlas.billboardMaps.length]
        : pixelAtlas.billboards[i % pixelAtlas.billboards.length];
      mat.needsUpdate = true;
    }
    this.lapArchBannerMat.map = isHq ? hqAtlas.lapArchMap : pixelAtlas.lapArch;
    this.lapArchBannerMat.needsUpdate = true;
    this.gasSignMat.map = isHq ? hqAtlas.gasSignMap : chinaAtlas.gasSign;
    this.gasSignMat.needsUpdate = true;
    this.dinerSignMat.map = isHq ? hqAtlas.dinerSignMap : chinaAtlas.dinerSign;
    this.dinerSignMat.needsUpdate = true;

    // Lazily attach sculpted Blender PBR landmark buildings
    if (useHqModels && bank) {
      if (!this.hqGasModel) {
        this.hqGasModel = bank.gasStationScene.clone(true);
        this.gasStationGroup.add(this.hqGasModel);
      }
      if (!this.hqDinerModel) {
        this.hqDinerModel = bank.dinerScene.clone(true);
        this.dinerGroup.add(this.hqDinerModel);
      }
      if (!this.hqLapArchModel) {
        this.hqLapArchModel = bank.lapArchScene.clone(true);
        this.lapArchGroup.add(this.hqLapArchModel);
      }
    }
    if (this.hqGasModel) this.hqGasModel.visible = useHqModels;
    this.pixelGasBody.visible = !useHqModels;
    if (this.hqDinerModel) this.hqDinerModel.visible = useHqModels;
    this.pixelDinerBody.visible = !useHqModels;
    if (this.hqLapArchModel) this.hqLapArchModel.visible = useHqModels;
    this.pixelLapArchFrame.visible = !useHqModels;
  }

  /** Street-lamp lens emission, volumetric glow sprites & ground light pools fade in as daylight drops. */
  updateLampGlow(isHq: boolean, daylight: number, weatherLampBoost: boolean, dt: number): void {
    let target = THREE.MathUtils.smoothstep(1.0 - daylight, 0.08, 0.62);
    if (weatherLampBoost) target = Math.max(target, 0.45);
    if (!isHq) target = 0;
    this.lampGlowLevel += (target - this.lampGlowLevel) * Math.min(1, dt * 1.6);
    const g = this.lampGlowLevel;
    this.lampLensMat.color.setRGB(0.92 + g * 3.1, 0.9 + g * 2.35, 0.84 + g * 1.25);
    this.lampGlowMat.uniforms.uIntensity.value = g;
    this.lampGlowInst.visible = g > 0.01;
  }

  update(
    originS: number,
    originX: number,
    originY: number,
    timeSec: number,
    qualityTier: 0 | 1 | 2,
    weatherLampBoost: boolean,
    local: RiderRenderState,
    onFoot?: OnFootState
  ): void {
    this.updateProps(originS, originX, originY, timeSec, qualityTier, weatherLampBoost);
    this.updateWildernessProps(originS, originX, originY);
    this.updateRoadsideLandmarks(originS, originX, originY);
    if (this.arcadeCityRig.syncWorldPosition(originS, originX, originY)) {
      const roadPose = onFoot?.active || local.freeRoam
        ? null
        : roadToWorldAbs(local.s, local.x, local.y, this._absTmp);
      const nearEntrance = isNearArcadeCity(roadPose?.wx ?? originX, roadPose?.ws ?? originS);
      this.arcadeCityRig.update(timeSec, nearEntrance ? local.name : '');
    }
  }

  private updateProps(
    originS: number,
    originX: number,
    originY: number,
    timeSec: number,
    qualityTier: 0 | 1 | 2,
    weatherLampBoost: boolean
  ): void {
    const propRange = QUALITY_PROFILES[qualityTier].propRange;
    const d = this._dummy;
    const pos = this._v1;
    const f = this._f;

    const slotStep = 12.0;
    const snapS = Math.floor(originS / slotStep) * slotStep;
    const snapX = Math.floor(originX / slotStep) * slotStep;

    const propsDirty =
      snapS !== this.propsAnchorS ||
      snapX !== this.propsAnchorX ||
      this.lastPropsLampBoost !== weatherLampBoost ||
      this.lastPropsRange !== propRange;

    if (propsDirty) {
      this.propsAnchorS = snapS;
      this.propsAnchorX = snapX;
      this.lastPropsLampBoost = weatherLampBoost;
      this.lastPropsRange = propRange;

      const minSlot = Math.floor((snapS - 96) / slotStep);
      const maxSlot = Math.floor((snapS + propRange + slotStep) / slotStep);

      let trunkC = 0;
      let pineC = 0;
      let palmC = 0;
      let broadC = 0;
      let rockC = 0;
      let postC = 0;
      let lampC = 0;
      let bbIdx = 0;

      for (let slot = minSlot; slot <= maxSlot; slot++) {
        const s = slot * slotStep;
        const wSlot = ((slot % 200) + 200) % 200; // 2400 / 12 = 200 exact slots per lap
        const biome = getBiomeAt(s);
        sampleRoadFrame(s, f);
        const yaw = Math.atan2(-f.tx, -f.tz);

        for (let side = -1; side <= 1; side += 2) {
          const isCraftOutpostZone = side > 0 && wSlot >= 2 && wSlot <= 6;
          const isArcadeCityZone =
            side > 0 && Math.abs(signedTrackDelta(s, ARCADE_CITY_CONFIG.roadS)) < 32;
          const isReservedZone = isCraftOutpostZone || isArcadeCityZone;
          if (!isReservedZone && postC < MAX_PROPS_PER_POOL * 2 && wSlot % 4 === 0) {
            roadFrameToLocalWorld(f, s, side * (SHOULDER_HALF_WIDTH - 0.4), 0, snapS, snapX, 0, pos);
            d.position.copy(pos);
            d.rotation.set(0, yaw, 0);
            d.scale.set(1, 1, 1);
            d.updateMatrix();
            this.postInst.setMatrixAt(postC++, d.matrix);
          }

          const h = hash1(wSlot * 37 + (side > 0 ? 101 : 211));
          const h2 = hash1(wSlot * 71 + (side > 0 ? 19 : 83));
          const dist = SHOULDER_HALF_WIDTH + 6.5 + h2 * 44.0;

          if (
            lampC < MAX_PROPS_PER_POOL &&
            ((biome === 3 && wSlot % 2 === 0) ||
              (weatherLampBoost && wSlot % 3 === 0) ||
              wSlot % 6 === 0)
          ) {
            if ((wSlot + (side > 0 ? 1 : 0)) % 2 === 0) {
              roadFrameToLocalWorld(f, s, side * (SHOULDER_HALF_WIDTH + 0.8), 0, snapS, snapX, 0, pos);
              d.position.copy(pos);
              d.rotation.set(0, side > 0 ? yaw + Math.PI : yaw, 0);
              d.scale.set(1, 1, 1);
              d.updateMatrix();
              this.lampInst.setMatrixAt(lampC++, d.matrix);
            }
          }

          if (!isReservedZone && h < 0.62) {
            const sc = 0.85 + h2 * 0.65;
            const wx = f.x + side * dist;
            const treeAnchor = sampleAnchoredGroundY(wx, s, 0.95);
            const wy = treeAnchor.minY - 0.24;
            worldAbsToLocal(wx, wy, s, snapS, snapX, 0, pos);
            d.position.copy(pos);
            d.rotation.set(0, h * 6.28, 0);
            d.scale.set(sc, sc, sc);
            d.updateMatrix();

            if (biome === 2 && h < 0.46 && rockC < MAX_PROPS_PER_POOL) {
              const mesaAnchor = sampleAnchoredGroundY(wx, s, 1.8 * sc);
              worldAbsToLocal(wx, mesaAnchor.minY - 0.55 * sc, s, snapS, snapX, 0, pos);
              d.position.copy(pos);
              d.scale.set(sc * 1.4, sc * (1.2 + h * 1.8), sc * 1.2);
              d.updateMatrix();
              this.rockInst.setMatrixAt(rockC++, d.matrix);
            } else if (
              biome === 0 &&
              this.hqModelsApplied &&
              hash1(wSlot * 13 + (side > 0 ? 7 : 3)) < 0.62 &&
              broadC < MAX_PROPS_PER_POOL
            ) {
              this.broadleafInst.setMatrixAt(broadC++, d.matrix);
            } else if (biome === 0 && trunkC < MAX_PROPS_PER_POOL && palmC < MAX_PROPS_PER_POOL) {
              this.trunkInst.setMatrixAt(trunkC++, d.matrix);
              this.palmInst.setMatrixAt(palmC++, d.matrix);
            } else if (trunkC < MAX_PROPS_PER_POOL && pineC < MAX_PROPS_PER_POOL) {
              this.trunkInst.setMatrixAt(trunkC++, d.matrix);
              this.pineInst.setMatrixAt(pineC++, d.matrix);
            }
          } else if (!isReservedZone && h > 0.84 && rockC < MAX_PROPS_PER_POOL) {
            const wx = f.x + side * (dist + 18);
            const sc = 0.8 + h2;
            const rockAnchor = sampleAnchoredGroundY(wx, s, 1.55 * sc);
            if (rockAnchor.drop < 2.2) {
              const wy = rockAnchor.minY - 0.55 * sc;
              worldAbsToLocal(wx, wy, s, snapS, snapX, 0, pos);
              d.position.copy(pos);
              d.rotation.set(0, h2 * 6.28, 0);
              d.scale.set(sc, 0.65 + h2 * 1.05, sc);
              d.updateMatrix();
              this.rockInst.setMatrixAt(rockC++, d.matrix);
            }
          }
        }

        // Retro arcade billboards every 9 slots
        if (wSlot > 2 && wSlot % 9 === 3 && bbIdx < this.billboardBoards.length) {
          const side = wSlot % 18 === 3 ? -1 : 1;
          const blocksArcadeCity =
            side > 0 && Math.abs(signedTrackDelta(s, ARCADE_CITY_CONFIG.roadS)) < 32;
          if (!blocksArcadeCity) {
            roadFrameToLocalWorld(f, s, side * (SHOULDER_HALF_WIDTH + 3.6), 0, snapS, snapX, 0, pos);
            const bbRotY = yaw - side * 0.22;
            const bb = this.billboardBoards[bbIdx];
            bb.visible = true;
            bb.position.copy(pos);
            bb.rotation.set(0, bbRotY, 0);

            d.position.copy(pos);
            d.rotation.set(0, bbRotY, 0);
            d.scale.set(1, 1, 1);
            d.updateMatrix();
            this.billboardPolesInst.setMatrixAt(bbIdx, d.matrix);
            bbIdx++;
          }
        }
      }

      // Checkered Start/Finish Overhead Lap Arch at cyclic s = 0
      const archDs = signedTrackDelta(0, snapS);
      if (archDs >= -44 && archDs <= propRange + 36) {
        sampleRoadFrame(0, f);
        roadFrameToLocalWorld(f, 0, 0, 0, snapS, snapX, 0, pos);
        this.lapArchGroup.visible = true;
        this.lapArchGroup.position.copy(pos);
        setRoadBasisQuaternion(f, this.lapArchGroup.quaternion);
      } else if (this.lapArchGroup.visible) {
        this.lapArchGroup.visible = false;
      }

      for (let i = bbIdx; i < this.billboardBoards.length; i++) {
        this.billboardBoards[i].visible = false;
      }
      this.billboardPolesInst.count = bbIdx;
      this.billboardPolesInst.instanceMatrix.needsUpdate = true;

      this.trunkInst.count = trunkC;
      this.pineInst.count = pineC;
      this.palmInst.count = palmC;
      this.broadleafInst.count = broadC;
      this.broadleafInst.instanceMatrix.needsUpdate = true;
      this.rockInst.count = rockC;
      this.postInst.count = postC;
      this.lampInst.count = lampC;
      this.lampLensInst.count = lampC;
      this.lampGlowInst.count = lampC;
      this.trunkInst.instanceMatrix.needsUpdate = true;
      this.pineInst.instanceMatrix.needsUpdate = true;
      this.palmInst.instanceMatrix.needsUpdate = true;
      this.rockInst.instanceMatrix.needsUpdate = true;
      this.postInst.instanceMatrix.needsUpdate = true;
      this.lampInst.instanceMatrix.needsUpdate = true;
    }

    // Pure O(1) floating-origin translation between 12m slot crossings
    this.propsGroup.position.set(
      this.propsAnchorX - originX,
      -originY,
      -signedTrackDelta(this.propsAnchorS, originS)
    );

    // Boost pads along the road
    let boostC = 0;
    const minB = Math.floor((originS - 24) / 24);
    const maxB = Math.floor((originS + propRange) / 24);
    for (let bi = minB; bi <= maxB && boostC < 20; bi++) {
      const pad = getBoostPadInSlot(bi);
      if (!pad) continue;
      sampleRoadFrame(pad.s, f);
      roadFrameToLocalWorld(f, pad.s, pad.x, 0.06, originS, originX, originY, pos);
      setRoadBasisQuaternion(f, this._q);
      const pulse = 1.0 + 0.05 * Math.sin(timeSec * 12 + bi);
      this._scale.set(pulse, 1, 1);
      this._m4.compose(pos, this._q, this._scale);
      this.boostInst.setMatrixAt(boostC++, this._m4);
    }
    this.boostInst.count = boostC;
    if (boostC > 0 || this.boostInst.count > 0) {
      this.boostInst.instanceMatrix.needsUpdate = true;
    }
  }

  private updateWildernessProps(originS: number, originX: number, originY: number): void {
    const snapX = Math.floor(originX / WILD_CELL) * WILD_CELL;
    const snapS = Math.floor(originS / WILD_CELL) * WILD_CELL;

    this.wildGroup.position.set(
      snapX - originX,
      -originY,
      -signedTrackDelta(snapS, originS)
    );

    if (snapX === this.lastWildSnapX && snapS === this.lastWildSnapS) {
      return;
    }
    this.lastWildSnapX = snapX;
    this.lastWildSnapS = snapS;

    const d = this._dummy;
    const radiusCells = 5; // +-180m around player
    let treeC = 0;
    let rockC = 0;

    for (let dz = -radiusCells; dz <= radiusCells; dz++) {
      for (let dx = -radiusCells; dx <= radiusCells; dx++) {
        const cellX = Math.round(snapX / WILD_CELL) + dx;
        const cellS = Math.round(snapS / WILD_CELL) + dz;
        const cellsPerLap = Math.round(TRACK_LENGTH / WILD_CELL);
        const wrappedCellS = ((cellS % cellsPerLap) + cellsPerLap) % cellsPerLap;

        const seed = Math.imul(cellX, 73856093) ^ Math.imul(wrappedCellS, 19349663);
        const h1 = hash1(seed);
        if (h1 > 0.56) continue;

        const h2 = hash1(seed + 17);
        const h3 = hash1(seed + 53);
        const wx = (cellX + 0.15 + h2 * 0.7) * WILD_CELL;
        const ws = (cellS + 0.15 + h3 * 0.7) * WILD_CELL;

        // Keep clear of highway & roadside scenery strip
        if (Math.abs(wx - roadX(ws)) < 56) continue;

        const wy = openWorldGroundY(wx, ws);
        const relH = wy - roadY(ws);
        const lx = wx - snapX;
        const lz = -(ws - snapS);

        if ((relH > 20 || h1 > 0.42) && rockC < MAX_WILD_PROPS) {
          const sc = 0.8 + h2 * 1.05;
          const anchor = sampleAnchoredGroundY(wx, ws, 1.5 * sc);
          if (anchor.drop < 2.4) {
            d.position.set(lx, anchor.minY - 0.58 * sc, lz);
            d.rotation.set(0, h3 * 6.28, 0);
            d.scale.set(sc, sc * (0.68 + h1 * 0.95), sc);
            d.updateMatrix();
            this.wildRockInst.setMatrixAt(rockC++, d.matrix);
          }
        } else if (treeC < MAX_WILD_PROPS) {
          const sc = 0.9 + h2 * 0.85;
          const anchor = sampleAnchoredGroundY(wx, ws, 0.95);
          d.position.set(lx, anchor.minY - 0.3, lz);
          d.rotation.set(0, h3 * 6.28, 0);
          d.scale.set(sc, sc, sc);
          d.updateMatrix();
          this.wildTrunkInst.setMatrixAt(treeC, d.matrix);
          this.wildPineInst.setMatrixAt(treeC, d.matrix);
          treeC++;
        }
      }
    }

    this.wildTrunkInst.count = treeC;
    this.wildPineInst.count = treeC;
    this.wildRockInst.count = rockC;
    this.wildTrunkInst.instanceMatrix.needsUpdate = true;
    this.wildPineInst.instanceMatrix.needsUpdate = true;
    this.wildRockInst.instanceMatrix.needsUpdate = true;
  }

  private updateRoadsideLandmarks(originS: number, originX: number, originY: number): void {
    const f = this._f;
    const pos = this._v1;

    let gasVisible = false;
    for (let i = 0; i < GAS_STATION_STOPS.length; i++) {
      const stopS = GAS_STATION_STOPS[i];
      const ds = signedTrackDelta(stopS, originS);
      if (ds >= -45 && ds <= 320) {
        sampleRoadFrame(stopS, f);
        roadFrameToLocalWorld(f, stopS, 17.5, 0, originS, originX, originY, pos);
        this.gasStationGroup.position.copy(pos);
        setRoadBasisQuaternion(f, this.gasStationGroup.quaternion);
        gasVisible = true;
        break;
      }
    }
    this.gasStationGroup.visible = gasVisible;
    this.gasStationGroup.matrixWorldAutoUpdate = gasVisible;

    let dinerVisible = false;
    for (let i = 0; i < DINER_STOPS.length; i++) {
      const stopS = DINER_STOPS[i];
      const ds = signedTrackDelta(stopS, originS);
      if (ds >= -45 && ds <= 320) {
        sampleRoadFrame(stopS, f);
        roadFrameToLocalWorld(f, stopS, -17.5, 0, originS, originX, originY, pos);
        this.dinerGroup.position.copy(pos);
        setRoadBasisQuaternion(f, this.dinerGroup.quaternion);
        dinerVisible = true;
        break;
      }
    }
    this.dinerGroup.visible = dinerVisible;
    this.dinerGroup.matrixWorldAutoUpdate = dinerVisible;
  }

  dispose(scene: THREE.Scene): void {
    scene.remove(
      this.propsGroup,
      this.wildGroup,
      this.boostInst,
      this.gasStationGroup,
      this.dinerGroup,
      this.arcadeCityRig.group
    );
    this.pixelPineGeo.dispose();
    this.pixelPineMat.dispose();
    this.pixelPalmGeo.dispose();
    this.pixelPalmMat.dispose();
    this.pixelRockGeo.dispose();
    this.pixelRockMat.dispose();
    this.pixelPostMat.dispose();
    this.hqPostMat.dispose();
    this.hqRockMat.dispose();
    this.broadleafInst.geometry.dispose();
    (this.broadleafInst.material as THREE.Material).dispose();
    this.lampLensInst.geometry.dispose();
    this.lampLensMat.dispose();
    this.lampGlowInst.geometry.dispose();
    this.lampGlowMat.dispose();
    this.boostInst.geometry.dispose();
    this.boostMat.dispose();
    this.lapArchBannerMat.dispose();
    this.gasSignMat.dispose();
    this.dinerSignMat.dispose();
  }
}
