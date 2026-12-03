import * as THREE from 'three';
import {
  RoadFrame,
  roadFrameToLocalWorld,
  roadToLocalWorld,
  sampleRoadFrame,
  signedTrackDelta,
} from '../RoadMath';
import { getPixelAtlas } from '../PixelTextures';
import { getChinaAtlas } from '../ChinaTextures';
import { getHqVehicleContactShadowSpec, type HqAssetBank } from '../HqAssets';
import { setZeldaToonSpecular } from '../ZeldaToon';
import type { CrossingAnimal } from '../AnimalSystem';
import type { FallenCargo, TrafficCar } from '../types';
import {
  createRoadFrameScratch,
  makeInstanced,
  mergeBoxGeometries,
  setRoadBasisQuaternion,
} from './RenderShared';

const MAX_TRAFFIC_RENDER = 26;
const MAX_TRUCK_RENDER = 10;
const MAX_TRAFFIC_FX_RENDER = MAX_TRAFFIC_RENDER + MAX_TRUCK_RENDER;
const MAX_FALLEN_CARGO_RENDER = 20;
const MAX_ANIMAL_RENDER = 16;
const MAX_HQ_ANIMAL_PER_SPECIES = 10;
const MAX_SIREN_RENDER = 12;

const ICE_TINT_COLOR = new THREE.Color(0x6ee7ff);
const HORN_FLASH_COLOR = new THREE.Color(0xfff8d6);
const CARGO_DEBRIS_COLORS = [0x3b82f6, 0xc68642, 0x52b788, 0xe9c46a, 0xd62828, 0x8d99ae] as const;
const TRUCK_CARGO_TINTS = [0xffffff, 0xd8a47f, 0x80ed99] as const;

const CAR_COLORS = [
  0xe63946, 0x2a9d8f, 0xf4c44e, 0x3f84c7, 0xf78c4f, 0x8b5cf6, 0x46c97a, 0xe8edf2,
];

const CAR_COLORS_HQ = [
  0xeae6dc, // Pearl Champagne White
  0xc94238, // Rosso Metallic Crimson
  0x345c85, // Deep Cobalt Slate
  0x7d8794, // Titanium Alloy Silver
  0x2f6354, // British Racing Forest Emerald
  0xd99b38, // Sunburst Amber Ochre
  0x7e3448, // Midnight Burgundy Wine
  0x587fa3, // Nordic Steel Blue
];

/**
 * Owns instanced highway traffic vehicles (sedans, sports cars, police cars, cargo trucks),
 * ground contact shadows, freeze shells, horn headlight flashes, fallen truck cargo debris,
 * and wandering crossing animals (both pixel herd and 5 HQ sculpted species pools).
 * Zero per-frame heap allocations.
 */
export class TrafficAnimalLayer {
  private readonly sedanContactShadowInst: THREE.InstancedMesh;
  private readonly raceContactShadowInst: THREE.InstancedMesh;
  private readonly truckContactShadowInst: THREE.InstancedMesh;

  private readonly pixelCarBodyGeo: THREE.BufferGeometry;
  private readonly pixelCarBodyMat: THREE.Material;
  private readonly pixelTruckCabGeo: THREE.BufferGeometry;
  private readonly pixelTruckCabMat: THREE.Material;

  private readonly carBodyInst: THREE.InstancedMesh;
  private readonly raceCarInst: THREE.InstancedMesh;
  private readonly carCabinInst: THREE.InstancedMesh;
  private readonly carWheelsInst: THREE.InstancedMesh;
  private readonly carLightsInst: THREE.InstancedMesh;
  private readonly carSirenInst: THREE.InstancedMesh;
  private readonly carSirenMat: THREE.MeshBasicMaterial;
  private readonly carFreezeInst: THREE.InstancedMesh;
  private readonly carHornFlashInst: THREE.InstancedMesh;
  private lastTrafficCount = 0;
  private lastRaceCarCount = 0;
  private lastFreezeCount = 0;
  private lastHornFlashCount = 0;

  private readonly truckCabInst: THREE.InstancedMesh;
  private readonly truckRearInst: THREE.InstancedMesh;
  private readonly truckCargoInst: THREE.InstancedMesh;
  private readonly fallenCargoInst: THREE.InstancedMesh;
  private lastTruckCount = 0;
  private lastFallenCargoCount = 0;

  private readonly animalBodyInst: THREE.InstancedMesh;
  private readonly animalHeadInst: THREE.InstancedMesh;
  private readonly animalLegsInst: THREE.InstancedMesh;
  private lastAnimalCount = 0;
  private readonly animalCowInst: THREE.InstancedMesh;
  private readonly animalSheepInst: THREE.InstancedMesh;
  private readonly animalDogInst: THREE.InstancedMesh;
  private readonly animalBoarInst: THREE.InstancedMesh;
  private readonly animalGooseInst: THREE.InstancedMesh;
  private readonly lastHqAnimalCounts = { cow: 0, sheep: 0, dog: 0, boar: 0, goose: 0 };

  private isHqStyle = true;
  private hqModelsApplied = false;

  // Scratch math objects (zero GC per frame)
  private readonly _f: RoadFrame = createRoadFrameScratch();
  private readonly _v1 = new THREE.Vector3();
  private readonly _v2 = new THREE.Vector3();
  private readonly _shadowPos = new THREE.Vector3();
  private readonly _shadowQ = new THREE.Quaternion();
  private readonly _pivotUp = new THREE.Vector3();
  private readonly _rotUp = new THREE.Vector3();
  private readonly _q = new THREE.Quaternion();
  private readonly _q2 = new THREE.Quaternion();
  private readonly _euler = new THREE.Euler();
  private readonly _scale = new THREE.Vector3();
  private readonly _m4 = new THREE.Matrix4();
  private readonly _dummy = new THREE.Object3D();
  private readonly _tmpColor = new THREE.Color();

  constructor(scene: THREE.Scene) {
    const atlas = getPixelAtlas();
    const china = getChinaAtlas();

    const makeContactShadowInst = (kind: 'sedan' | 'raceCar' | 'truck', max: number): THREE.InstancedMesh => {
      const spec = getHqVehicleContactShadowSpec(kind);
      const inst = makeInstanced(scene, spec.geometry, spec.material, max);
      inst.castShadow = false;
      inst.receiveShadow = false;
      inst.renderOrder = 1;
      inst.visible = false;
      return inst;
    };
    this.sedanContactShadowInst = makeContactShadowInst('sedan', MAX_TRAFFIC_RENDER);
    this.raceContactShadowInst = makeContactShadowInst('raceCar', MAX_TRAFFIC_RENDER);
    this.truckContactShadowInst = makeContactShadowInst('truck', MAX_TRUCK_RENDER);

    // Instanced traffic meshes
    const carBodyGeo = new THREE.BoxGeometry(2.15, 0.85, 4.5);
    carBodyGeo.translate(0, 0.68, 0);
    const carBodyMat = new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true });
    this.pixelCarBodyGeo = carBodyGeo;
    this.pixelCarBodyMat = carBodyMat;
    this.carBodyInst = makeInstanced(scene, carBodyGeo, carBodyMat, MAX_TRAFFIC_RENDER);
    this._tmpColor.setHex(0xffffff);
    this.carBodyInst.setColorAt(0, this._tmpColor);
    this.carBodyInst.instanceColor!.setUsage(THREE.DynamicDrawUsage);

    this.raceCarInst = makeInstanced(scene, carBodyGeo, carBodyMat, MAX_TRAFFIC_RENDER);
    this.raceCarInst.setColorAt(0, this._tmpColor);
    this.raceCarInst.instanceColor!.setUsage(THREE.DynamicDrawUsage);
    this.raceCarInst.visible = false;

    const carCabinGeo = new THREE.BoxGeometry(1.85, 0.68, 2.25);
    this.carCabinInst = makeInstanced(
      scene,
      carCabinGeo,
      new THREE.MeshLambertMaterial({ map: atlas.carWindows, flatShading: true }),
      MAX_TRAFFIC_RENDER
    );

    const carWheelsGeo = mergeBoxGeometries([
      { w: 0.32, h: 0.56, d: 0.72, x: -1.02, y: 0.3, z: -1.35 },
      { w: 0.32, h: 0.56, d: 0.72, x: 1.02, y: 0.3, z: -1.35 },
      { w: 0.32, h: 0.56, d: 0.72, x: -1.02, y: 0.3, z: 1.35 },
      { w: 0.32, h: 0.56, d: 0.72, x: 1.02, y: 0.3, z: 1.35 },
    ]);
    this.carWheelsInst = makeInstanced(
      scene,
      carWheelsGeo,
      new THREE.MeshLambertMaterial({ color: 0x161820, flatShading: true }),
      MAX_TRAFFIC_RENDER
    );

    const carLightsGeo = mergeBoxGeometries(
      [
        { w: 0.48, h: 0.22, d: 0.1, x: -0.72, y: 0.78, z: 2.26, colorHex: 0xff2a44 },
        { w: 0.48, h: 0.22, d: 0.1, x: 0.72, y: 0.78, z: 2.26, colorHex: 0xff2a44 },
        { w: 0.48, h: 0.22, d: 0.1, x: -0.72, y: 0.74, z: -2.26, colorHex: 0xfff3b0 },
        { w: 0.48, h: 0.22, d: 0.1, x: 0.72, y: 0.74, z: -2.26, colorHex: 0xfff3b0 },
      ],
      true
    );
    this.carLightsInst = makeInstanced(
      scene,
      carLightsGeo,
      new THREE.MeshBasicMaterial({ vertexColors: true }),
      MAX_TRAFFIC_RENDER
    );

    const carSirenGeo = new THREE.BoxGeometry(0.55, 0.22, 0.28);
    this.carSirenMat = new THREE.MeshBasicMaterial({ color: 0xff1e42 });
    this.carSirenInst = makeInstanced(scene, carSirenGeo, this.carSirenMat, MAX_SIREN_RENDER);

    // Translucent glacial frost shell for frozen highway vehicles
    const carFreezeGeo = new THREE.BoxGeometry(1, 1, 1);
    const carFreezeMat = new THREE.MeshStandardMaterial({
      color: 0x7ceeff,
      emissive: 0x1aa8d8,
      emissiveIntensity: 0.48,
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
      roughness: 0.14,
      metalness: 0.12,
      flatShading: true,
    });
    this.carFreezeInst = makeInstanced(scene, carFreezeGeo, carFreezeMat, MAX_TRAFFIC_FX_RENDER);
    this.carFreezeInst.renderOrder = 3;
    this.carFreezeInst.visible = false;

    // Twin additive headlight flash flares when traffic cars honk
    const carHornFlashGeo = mergeBoxGeometries([
      { w: 0.56, h: 0.28, d: 0.22, x: -0.74, y: 0.72, z: -2.36 },
      { w: 0.56, h: 0.28, d: 0.22, x: 0.74, y: 0.72, z: -2.36 },
      { w: 0.92, h: 0.42, d: 1.45, x: -0.78, y: 0.68, z: -3.15 },
      { w: 0.92, h: 0.42, d: 1.45, x: 0.78, y: 0.68, z: -3.15 },
    ]);
    const carHornFlashMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.88,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    });
    this.carHornFlashInst = makeInstanced(scene, carHornFlashGeo, carHornFlashMat, MAX_TRAFFIC_FX_RENDER);
    this.carHornFlashInst.setColorAt(0, HORN_FLASH_COLOR);
    this.carHornFlashInst.instanceColor!.setUsage(THREE.DynamicDrawUsage);
    this.carHornFlashInst.renderOrder = 4;
    this.carHornFlashInst.visible = false;

    // Chinese Overloaded Cargo Trucks
    const truckCabGeo = mergeBoxGeometries(
      [
        { w: 2.45, h: 2.1, d: 2.25, x: 0, y: 1.55, z: -3.25, colorHex: 0x0068b7 },
        { w: 2.15, h: 0.78, d: 0.14, x: 0, y: 1.98, z: -4.38, colorHex: 0x4cc9f0 },
        { w: 2.52, h: 0.48, d: 8.8, x: 0, y: 0.88, z: 0.0, colorHex: 0x2b2d42 },
        { w: 0.44, h: 0.24, d: 0.12, x: -0.82, y: 0.88, z: -4.42, colorHex: 0xfff3b0 },
        { w: 0.44, h: 0.24, d: 0.12, x: 0.82, y: 0.88, z: -4.42, colorHex: 0xfff3b0 },
        { w: 0.42, h: 0.88, d: 0.92, x: -1.24, y: 0.44, z: -3.1, colorHex: 0x15171e },
        { w: 0.42, h: 0.88, d: 0.92, x: 1.24, y: 0.44, z: -3.1, colorHex: 0x15171e },
        { w: 0.42, h: 0.88, d: 0.92, x: -1.24, y: 0.44, z: 1.6, colorHex: 0x15171e },
        { w: 0.42, h: 0.88, d: 0.92, x: 1.24, y: 0.44, z: 1.6, colorHex: 0x15171e },
        { w: 0.42, h: 0.88, d: 0.92, x: -1.24, y: 0.44, z: 3.1, colorHex: 0x15171e },
        { w: 0.42, h: 0.88, d: 0.92, x: 1.24, y: 0.44, z: 3.1, colorHex: 0x15171e },
      ],
      true
    );
    const truckCabMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
    this.pixelTruckCabGeo = truckCabGeo;
    this.pixelTruckCabMat = truckCabMat;
    this.truckCabInst = makeInstanced(scene, truckCabGeo, truckCabMat, MAX_TRUCK_RENDER);

    const truckRearGeo = new THREE.BoxGeometry(2.5, 1.32, 0.22);
    truckRearGeo.translate(0, 1.5, 4.38);
    this.truckRearInst = makeInstanced(
      scene,
      truckRearGeo,
      new THREE.MeshBasicMaterial({ map: china.truckRear }),
      MAX_TRUCK_RENDER
    );

    const truckCargoGeo = new THREE.BoxGeometry(2.62, 2.35, 6.25);
    truckCargoGeo.translate(0, 1.18, 0);
    this.truckCargoInst = makeInstanced(
      scene,
      truckCargoGeo,
      new THREE.MeshLambertMaterial({ map: china.truckTarp, color: 0xffffff, flatShading: true }),
      MAX_TRUCK_RENDER
    );
    this._tmpColor.setHex(0xffffff);
    this.truckCargoInst.setColorAt(0, this._tmpColor);
    this.truckCargoInst.instanceColor!.setUsage(THREE.DynamicDrawUsage);

    const fallenCargoGeo = new THREE.BoxGeometry(0.88, 0.72, 0.88);
    this.fallenCargoInst = makeInstanced(
      scene,
      fallenCargoGeo,
      new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true }),
      MAX_FALLEN_CARGO_RENDER
    );
    this.fallenCargoInst.setColorAt(0, this._tmpColor);
    this.fallenCargoInst.instanceColor!.setUsage(THREE.DynamicDrawUsage);

    // Crossing animal herd InstancedMeshes (pixel herd)
    const animalBodyGeo = new THREE.BoxGeometry(1.0, 0.65, 0.6);
    this.animalBodyInst = makeInstanced(
      scene,
      animalBodyGeo,
      new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true }),
      MAX_ANIMAL_RENDER
    );
    this.animalBodyInst.setColorAt(0, this._tmpColor);
    this.animalBodyInst.instanceColor!.setUsage(THREE.DynamicDrawUsage);

    const animalHeadGeo = new THREE.BoxGeometry(0.45, 0.42, 0.42);
    this.animalHeadInst = makeInstanced(
      scene,
      animalHeadGeo,
      new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true }),
      MAX_ANIMAL_RENDER
    );
    this.animalHeadInst.setColorAt(0, this._tmpColor);
    this.animalHeadInst.instanceColor!.setUsage(THREE.DynamicDrawUsage);

    const animalLegsGeo = mergeBoxGeometries([
      { w: 0.16, h: 0.5, d: 0.16, x: -0.32, y: 0.25, z: -0.18 },
      { w: 0.16, h: 0.5, d: 0.16, x: -0.32, y: 0.25, z: 0.18 },
      { w: 0.16, h: 0.5, d: 0.16, x: 0.32, y: 0.25, z: -0.18 },
      { w: 0.16, h: 0.5, d: 0.16, x: 0.32, y: 0.25, z: 0.18 },
    ]);
    this.animalLegsInst = makeInstanced(
      scene,
      animalLegsGeo,
      new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true }),
      MAX_ANIMAL_RENDER
    );
    this.animalLegsInst.setColorAt(0, this._tmpColor);
    this.animalLegsInst.instanceColor!.setUsage(THREE.DynamicDrawUsage);

    // 5 Distinct HQ Zelda Cel-Shaded Sculpted Animal Pools
    const hqAnimalPlaceholderMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
    this.animalCowInst = makeInstanced(scene, animalBodyGeo, hqAnimalPlaceholderMat, MAX_HQ_ANIMAL_PER_SPECIES);
    this.animalSheepInst = makeInstanced(scene, animalBodyGeo, hqAnimalPlaceholderMat, MAX_HQ_ANIMAL_PER_SPECIES);
    this.animalDogInst = makeInstanced(scene, animalBodyGeo, hqAnimalPlaceholderMat, MAX_HQ_ANIMAL_PER_SPECIES);
    this.animalBoarInst = makeInstanced(scene, animalBodyGeo, hqAnimalPlaceholderMat, MAX_HQ_ANIMAL_PER_SPECIES);
    this.animalGooseInst = makeInstanced(scene, animalBodyGeo, hqAnimalPlaceholderMat, MAX_HQ_ANIMAL_PER_SPECIES);
    for (const pool of [
      this.animalCowInst,
      this.animalSheepInst,
      this.animalDogInst,
      this.animalBoarInst,
      this.animalGooseInst,
    ]) {
      pool.visible = false;
      pool.castShadow = true;
      pool.receiveShadow = true;
    }
  }

  applyVisualStyle(isHq: boolean, bank: HqAssetBank | null): void {
    const useHqModels = isHq && bank !== null;
    this.isHqStyle = isHq;
    this.hqModelsApplied = useHqModels;

    this.carBodyInst.castShadow = useHqModels;
    this.carBodyInst.receiveShadow = useHqModels;
    this.truckCabInst.castShadow = useHqModels;
    this.truckCabInst.receiveShadow = useHqModels;

    if (useHqModels && bank) {
      setZeldaToonSpecular(bank.sedan.material, 0.34, 38, 0xfff8ea);
      setZeldaToonSpecular(bank.raceCar.material, 0.40, 42, 0xfff9ee);
      setZeldaToonSpecular(bank.truck.material, 0.20, 28, 0xfff5e0);

      this.carBodyInst.geometry = bank.sedan.geometry;
      this.carBodyInst.material = bank.sedan.material;
      this.carCabinInst.visible = false;
      this.carWheelsInst.visible = false;
      this.carLightsInst.visible = false;

      this.raceCarInst.geometry = bank.raceCar.geometry;
      this.raceCarInst.material = bank.raceCar.material;
      this.raceCarInst.visible = true;
      this.raceCarInst.castShadow = true;
      this.raceCarInst.receiveShadow = true;

      this.truckCabInst.geometry = bank.truck.geometry;
      this.truckCabInst.material = bank.truck.material;
      this.truckRearInst.visible = false;
      this.truckCargoInst.visible = false;

      this.animalCowInst.geometry = bank.animals.cow.geometry;
      this.animalCowInst.material = bank.animals.cow.material;
      this.animalSheepInst.geometry = bank.animals.sheep.geometry;
      this.animalSheepInst.material = bank.animals.sheep.material;
      this.animalDogInst.geometry = bank.animals.dog.geometry;
      this.animalDogInst.material = bank.animals.dog.material;
      this.animalBoarInst.geometry = bank.animals.boar.geometry;
      this.animalBoarInst.material = bank.animals.boar.material;
      this.animalGooseInst.geometry = bank.animals.goose.geometry;
      this.animalGooseInst.material = bank.animals.goose.material;
      for (const pool of [
        this.animalCowInst,
        this.animalSheepInst,
        this.animalDogInst,
        this.animalBoarInst,
        this.animalGooseInst,
      ]) {
        pool.visible = true;
        pool.castShadow = true;
        pool.receiveShadow = true;
      }
      this.animalBodyInst.visible = false;
      this.animalHeadInst.visible = false;
      this.animalLegsInst.visible = false;
    } else {
      this.carBodyInst.geometry = this.pixelCarBodyGeo;
      this.carBodyInst.material = this.pixelCarBodyMat;
      this.carCabinInst.visible = true;
      this.carWheelsInst.visible = true;
      this.carLightsInst.visible = true;

      this.raceCarInst.visible = false;
      this.raceCarInst.castShadow = false;
      this.raceCarInst.receiveShadow = false;
      this.raceCarInst.count = 0;
      this.lastRaceCarCount = 0;

      this.truckCabInst.geometry = this.pixelTruckCabGeo;
      this.truckCabInst.material = this.pixelTruckCabMat;
      this.truckRearInst.visible = true;
      this.truckCargoInst.visible = true;

      for (const pool of [
        this.animalCowInst,
        this.animalSheepInst,
        this.animalDogInst,
        this.animalBoarInst,
        this.animalGooseInst,
      ]) {
        pool.visible = false;
        pool.castShadow = false;
        pool.receiveShadow = false;
        pool.count = 0;
      }
      this.lastHqAnimalCounts.cow = 0;
      this.lastHqAnimalCounts.sheep = 0;
      this.lastHqAnimalCounts.dog = 0;
      this.lastHqAnimalCounts.boar = 0;
      this.lastHqAnimalCounts.goose = 0;
      this.animalBodyInst.visible = true;
      this.animalHeadInst.visible = true;
      this.animalLegsInst.visible = true;
    }
  }

  updateTraffic(
    traffic: TrafficCar[],
    originS: number,
    originX: number,
    originY: number,
    timeSec: number
  ): void {
    const f = this._f;
    const pos = this._v1;
    const subPos = this._v2;
    const groundPos = this._shadowPos;
    let used = 0;
    let racers = 0;
    let trucks = 0;
    let sirens = 0;
    let frozenCount = 0;
    let hornFlashes = 0;
    const sirenToggle = Math.floor(timeSec * 9) % 2 === 0;
    const sirenX = sirenToggle ? -0.34 : 0.34;
    this.carSirenMat.color.setHex(sirenToggle ? 0xff1e42 : 0x00b4ff);

    for (let i = 0; i < traffic.length; i++) {
      const car = traffic[i];
      const ds = signedTrackDelta(car.s, originS);
      if (ds < -32 || ds > 295) continue;

      sampleRoadFrame(car.s, f);
      roadFrameToLocalWorld(f, car.s, car.x + car.bumpOffset, 0, originS, originX, originY, groundPos);
      const carY = Math.max(0, car.y ?? 0);
      if (carY > 0.001) {
        pos.set(groundPos.x + f.ux * carY, groundPos.y + f.uy * carY, groundPos.z + f.uz * carY);
      } else {
        pos.copy(groundPos);
      }
      setRoadBasisQuaternion(f, this._q);

      const spinT = car.spinTimer ?? 0;
      const tilt = car.hitTilt ?? 0;
      const pitch = car.pitch ?? 0;
      const roll = (car.roll ?? 0) + tilt;
      const yawSpin = (spinT > 0 ? Math.sin(spinT * 7.5) * 0.65 : 0) + (car.yawOffset ?? 0);
      const hasPitchOrRoll = pitch !== 0 || roll !== 0;

      this._shadowQ.copy(this._q);
      if (yawSpin !== 0) {
        this._euler.set(0, yawSpin, 0);
        this._q2.setFromEuler(this._euler);
        this._shadowQ.multiply(this._q2);
      }

      if (hasPitchOrRoll || yawSpin !== 0) {
        const pivotY = car.type === 4 ? 1.35 : 0.72;
        if (hasPitchOrRoll) {
          this._pivotUp.set(0, pivotY, 0).applyQuaternion(this._q);
        }
        this._euler.set(pitch, yawSpin, roll, 'YXZ');
        this._q2.setFromEuler(this._euler);
        this._q.multiply(this._q2);
        if (hasPitchOrRoll) {
          this._rotUp.set(0, pivotY, 0).applyQuaternion(this._q);
          pos.add(this._pivotUp).sub(this._rotUp);
        }
      }

      const frozenT = car.frozenTimer ?? 0;
      const freezeAmt =
        frozenT > 0
          ? Math.min(1, frozenT > 0.45 ? 1 : frozenT / 0.45) *
            (0.88 + 0.12 * Math.sin(timeSec * 8.0 + car.id * 1.7))
          : 0;
      const hornT = car.hornFlashTimer ?? 0;
      const shadowScale = carY > 12 ? 0 : Math.max(0.22, 1 - carY * 0.065);

      if (frozenT > 0 && frozenCount < MAX_TRAFFIC_FX_RENDER) {
        const isTruck = car.type === 4;
        const iceCenterY = isTruck ? 1.78 : 0.86;
        subPos.set(0, iceCenterY, 0).applyQuaternion(this._q).add(pos);
        const sPop = 0.92 + 0.08 * freezeAmt;
        if (isTruck) {
          this._scale.set(2.96 * sPop, 3.55 * sPop, 9.2 * sPop);
        } else {
          this._scale.set(2.42 * sPop, 1.66 * sPop, 4.92 * sPop);
        }
        this._m4.compose(subPos, this._q, this._scale);
        this.carFreezeInst.setMatrixAt(frozenCount++, this._m4);
      }

      if (hornT > 0 && hornFlashes < MAX_TRAFFIC_FX_RENDER) {
        const isTruck = car.type === 4;
        const blink = Math.sin(hornT * 28) > -0.25 ? 1.0 : 0.35;
        const inten = Math.min(1, hornT / 0.14) * blink;
        if (isTruck) {
          subPos.set(0, 0.18, -2.12).applyQuaternion(this._q).add(pos);
          this._scale.set(1.18, 1.15, 1.25);
        } else {
          subPos.copy(pos);
          this._scale.set(1, 1, 1);
        }
        this._m4.compose(subPos, this._q, this._scale);
        this.carHornFlashInst.setMatrixAt(hornFlashes, this._m4);
        this._tmpColor.copy(HORN_FLASH_COLOR).multiplyScalar(inten);
        this.carHornFlashInst.setColorAt(hornFlashes, this._tmpColor);
        hornFlashes++;
      }

      if (car.type === 4) {
        if (trucks >= MAX_TRUCK_RENDER) continue;
        this._scale.set(1, 1, 1);
        this._m4.compose(pos, this._q, this._scale);
        this.truckCabInst.setMatrixAt(trucks, this._m4);
        this.truckRearInst.setMatrixAt(trucks, this._m4);

        this._scale.set(shadowScale, 1, shadowScale);
        this._m4.compose(groundPos, this._shadowQ, this._scale);
        this.truckContactShadowInst.setMatrixAt(trucks, this._m4);

        subPos.set(0, 1.12, 0.92).applyQuaternion(this._q).add(pos);
        this._scale.set(1, car.cargoDropped ? 0.45 : 1.0, 1);
        this._m4.compose(subPos, this._q, this._scale);
        this.truckCargoInst.setMatrixAt(trucks, this._m4);
        this._tmpColor.setHex(TRUCK_CARGO_TINTS[(car.cargoStyle ?? 0) % TRUCK_CARGO_TINTS.length]);
        if (freezeAmt > 0) {
          this._tmpColor.lerp(ICE_TINT_COLOR, 0.62 * freezeAmt);
        }
        this.truckCargoInst.setColorAt(trucks, this._tmpColor);
        trucks++;
        continue;
      }

      const isPolice = car.type === 3;
      const palette = this.hqModelsApplied ? CAR_COLORS_HQ : CAR_COLORS;

      if (this.hqModelsApplied && !isPolice && (car.type === 1 || (car.id & 1) === 1)) {
        if (racers >= MAX_TRAFFIC_RENDER) continue;
        this._scale.set(1, 1, 1);
        this._m4.compose(pos, this._q, this._scale);
        this.raceCarInst.setMatrixAt(racers, this._m4);

        this._scale.set(shadowScale, 1, shadowScale);
        this._m4.compose(groundPos, this._shadowQ, this._scale);
        this.raceContactShadowInst.setMatrixAt(racers, this._m4);

        this._tmpColor.setHex(palette[car.colorIdx % palette.length]);
        if (freezeAmt > 0) {
          this._tmpColor.lerp(ICE_TINT_COLOR, 0.65 * freezeAmt);
        }
        this.raceCarInst.setColorAt(racers, this._tmpColor);
        racers++;
        continue;
      }

      if (used >= MAX_TRAFFIC_RENDER) continue;

      this._scale.set(1, 1, 1);
      this._m4.compose(pos, this._q, this._scale);
      this.carBodyInst.setMatrixAt(used, this._m4);
      this.carWheelsInst.setMatrixAt(used, this._m4);
      this.carLightsInst.setMatrixAt(used, this._m4);

      this._scale.set(shadowScale, 1, shadowScale);
      this._m4.compose(groundPos, this._shadowQ, this._scale);
      this.sedanContactShadowInst.setMatrixAt(used, this._m4);

      this._tmpColor.setHex(isPolice ? 0x1e2433 : palette[car.colorIdx % palette.length]);
      if (freezeAmt > 0) {
        this._tmpColor.lerp(ICE_TINT_COLOR, 0.65 * freezeAmt);
      }
      this.carBodyInst.setColorAt(used, this._tmpColor);

      subPos.set(0, 1.38, 0.12).applyQuaternion(this._q).add(pos);
      if (car.type === 2) {
        this._scale.set(1, 0.85, 0.72);
      } else {
        this._scale.set(1, 1, 1);
      }
      this._m4.compose(subPos, this._q, this._scale);
      this.carCabinInst.setMatrixAt(used, this._m4);

      if (isPolice && sirens < MAX_SIREN_RENDER) {
        const sirenY = this.hqModelsApplied ? 1.46 : 1.82;
        subPos.set(sirenX, sirenY, 0.05).applyQuaternion(this._q).add(pos);
        this._scale.set(1, 1, 1);
        this._m4.compose(subPos, this._q, this._scale);
        this.carSirenInst.setMatrixAt(sirens++, this._m4);
      }

      used++;
    }

    this.carBodyInst.count = used;
    this.carCabinInst.count = used;
    this.carWheelsInst.count = used;
    this.carLightsInst.count = used;
    this.carSirenInst.count = sirens;

    if (used > 0 || this.lastTrafficCount > 0) {
      this.carBodyInst.instanceMatrix.needsUpdate = true;
      if (this.carBodyInst.instanceColor) {
        this.carBodyInst.instanceColor.needsUpdate = true;
      }
      this.carCabinInst.instanceMatrix.needsUpdate = true;
      this.carWheelsInst.instanceMatrix.needsUpdate = true;
      this.carLightsInst.instanceMatrix.needsUpdate = true;
      this.carSirenInst.instanceMatrix.needsUpdate = true;
      this.lastTrafficCount = used;
    }

    this.raceCarInst.count = racers;
    if (racers > 0 || this.lastRaceCarCount > 0) {
      this.raceCarInst.instanceMatrix.needsUpdate = true;
      if (this.raceCarInst.instanceColor) {
        this.raceCarInst.instanceColor.needsUpdate = true;
      }
      this.lastRaceCarCount = racers;
    }

    this.truckCabInst.count = trucks;
    this.truckRearInst.count = trucks;
    this.truckCargoInst.count = trucks;

    const showContact = this.hqModelsApplied && this.isHqStyle;
    this.sedanContactShadowInst.visible = showContact && used > 0;
    this.raceContactShadowInst.visible = showContact && racers > 0;
    this.truckContactShadowInst.visible = showContact && trucks > 0;
    this.sedanContactShadowInst.count = used;
    this.raceContactShadowInst.count = racers;
    this.truckContactShadowInst.count = trucks;
    if (showContact) {
      this.sedanContactShadowInst.instanceMatrix.needsUpdate = true;
      this.raceContactShadowInst.instanceMatrix.needsUpdate = true;
      this.truckContactShadowInst.instanceMatrix.needsUpdate = true;
    }
    if (trucks > 0 || this.lastTruckCount > 0) {
      this.truckCabInst.instanceMatrix.needsUpdate = true;
      this.truckRearInst.instanceMatrix.needsUpdate = true;
      this.truckCargoInst.instanceMatrix.needsUpdate = true;
      if (this.truckCargoInst.instanceColor) {
        this.truckCargoInst.instanceColor.needsUpdate = true;
      }
      this.lastTruckCount = trucks;
    }

    this.carFreezeInst.visible = frozenCount > 0;
    this.carFreezeInst.count = frozenCount;
    if (frozenCount > 0 || this.lastFreezeCount > 0) {
      this.carFreezeInst.instanceMatrix.needsUpdate = true;
      this.lastFreezeCount = frozenCount;
    }

    this.carHornFlashInst.visible = hornFlashes > 0;
    this.carHornFlashInst.count = hornFlashes;
    if (hornFlashes > 0 || this.lastHornFlashCount > 0) {
      this.carHornFlashInst.instanceMatrix.needsUpdate = true;
      if (this.carHornFlashInst.instanceColor) {
        this.carHornFlashInst.instanceColor.needsUpdate = true;
      }
      this.lastHornFlashCount = hornFlashes;
    }
  }

  updateFallenCargo(
    cargo: readonly FallenCargo[],
    originS: number,
    originX: number,
    originY: number,
    timeSec: number
  ): void {
    const d = this._dummy;
    const pos = this._v1;
    let count = 0;

    for (let i = 0; i < cargo.length && count < MAX_FALLEN_CARGO_RENDER; i++) {
      const c = cargo[i];
      if (!c.active) continue;
      const ds = signedTrackDelta(c.s, originS);
      if (ds < -26 || ds > 260) continue;
      roadToLocalWorld(c.s, c.x, c.y, originS, originX, originY, pos);
      d.position.copy(pos);
      const tumble = c.y > 0.36 ? timeSec * 7 + i : i * 0.7;
      d.rotation.set(tumble, tumble * 0.8, 0);
      d.scale.set(1, 1, 1);
      d.updateMatrix();
      this.fallenCargoInst.setMatrixAt(count, d.matrix);
      this._tmpColor.setHex(CARGO_DEBRIS_COLORS[c.colorIdx % CARGO_DEBRIS_COLORS.length]);
      this.fallenCargoInst.setColorAt(count, this._tmpColor);
      count++;
    }

    this.fallenCargoInst.count = count;
    if (count > 0 || this.lastFallenCargoCount > 0) {
      this.fallenCargoInst.instanceMatrix.needsUpdate = true;
      if (this.fallenCargoInst.instanceColor) {
        this.fallenCargoInst.instanceColor.needsUpdate = true;
      }
      this.lastFallenCargoCount = count;
    }
  }

  updateAnimals(
    animals: readonly CrossingAnimal[],
    originS: number,
    originX: number,
    originY: number
  ): void {
    const f = this._f;
    const pos = this._v1;
    const subPos = this._v2;

    if (this.hqModelsApplied) {
      if (this.lastAnimalCount > 0) {
        this.animalBodyInst.count = 0;
        this.animalHeadInst.count = 0;
        this.animalLegsInst.count = 0;
        this.animalBodyInst.instanceMatrix.needsUpdate = true;
        this.animalHeadInst.instanceMatrix.needsUpdate = true;
        this.animalLegsInst.instanceMatrix.needsUpdate = true;
        this.lastAnimalCount = 0;
      }

      let cowC = 0;
      let sheepC = 0;
      let dogC = 0;
      let boarC = 0;
      let gooseC = 0;

      for (let i = 0; i < animals.length; i++) {
        const a = animals[i];
        if (!a.active) continue;
        const ds = signedTrackDelta(a.s, originS);
        if (ds < -28 || ds > 260) continue;

        sampleRoadFrame(a.s, f);
        const bob = Math.abs(Math.sin(a.phase)) * 0.14;
        roadFrameToLocalWorld(f, a.s, a.x, bob, originS, originX, originY, pos);
        setRoadBasisQuaternion(f, this._q);

        this._euler.set(
          Math.sin(a.phase * 0.5) * 0.04,
          a.dir === 1 ? 0 : Math.PI,
          Math.sin(a.phase) * 0.08
        );
        this._q2.setFromEuler(this._euler);
        this._q.multiply(this._q2);

        const sc = a.size;
        this._scale.set(sc, sc, sc);
        this._m4.compose(pos, this._q, this._scale);

        if (a.species === 'cow' && cowC < MAX_HQ_ANIMAL_PER_SPECIES) {
          this.animalCowInst.setMatrixAt(cowC++, this._m4);
        } else if (a.species === 'sheep' && sheepC < MAX_HQ_ANIMAL_PER_SPECIES) {
          this.animalSheepInst.setMatrixAt(sheepC++, this._m4);
        } else if (a.species === 'dog' && dogC < MAX_HQ_ANIMAL_PER_SPECIES) {
          this.animalDogInst.setMatrixAt(dogC++, this._m4);
        } else if (a.species === 'boar' && boarC < MAX_HQ_ANIMAL_PER_SPECIES) {
          this.animalBoarInst.setMatrixAt(boarC++, this._m4);
        } else if (a.species === 'goose' && gooseC < MAX_HQ_ANIMAL_PER_SPECIES) {
          this.animalGooseInst.setMatrixAt(gooseC++, this._m4);
        }
      }

      this.animalCowInst.count = cowC;
      if (cowC > 0 || this.lastHqAnimalCounts.cow > 0) {
        this.animalCowInst.instanceMatrix.needsUpdate = true;
        this.lastHqAnimalCounts.cow = cowC;
      }
      this.animalSheepInst.count = sheepC;
      if (sheepC > 0 || this.lastHqAnimalCounts.sheep > 0) {
        this.animalSheepInst.instanceMatrix.needsUpdate = true;
        this.lastHqAnimalCounts.sheep = sheepC;
      }
      this.animalDogInst.count = dogC;
      if (dogC > 0 || this.lastHqAnimalCounts.dog > 0) {
        this.animalDogInst.instanceMatrix.needsUpdate = true;
        this.lastHqAnimalCounts.dog = dogC;
      }
      this.animalBoarInst.count = boarC;
      if (boarC > 0 || this.lastHqAnimalCounts.boar > 0) {
        this.animalBoarInst.instanceMatrix.needsUpdate = true;
        this.lastHqAnimalCounts.boar = boarC;
      }
      this.animalGooseInst.count = gooseC;
      if (gooseC > 0 || this.lastHqAnimalCounts.goose > 0) {
        this.animalGooseInst.instanceMatrix.needsUpdate = true;
        this.lastHqAnimalCounts.goose = gooseC;
      }
      return;
    }

    let count = 0;

    for (let i = 0; i < animals.length && count < MAX_ANIMAL_RENDER; i++) {
      const a = animals[i];
      if (!a.active) continue;
      const ds = signedTrackDelta(a.s, originS);
      if (ds < -28 || ds > 260) continue;

      sampleRoadFrame(a.s, f);
      const bob = Math.abs(Math.sin(a.phase)) * 0.14 * a.size;
      roadFrameToLocalWorld(f, a.s, a.x, bob, originS, originX, originY, pos);
      setRoadBasisQuaternion(f, this._q);

      this._euler.set(0, a.dir > 0 ? 0 : Math.PI, Math.sin(a.phase) * 0.08);
      this._q2.setFromEuler(this._euler);
      this._q.multiply(this._q2);

      let bodyHex = 0xf1faee;
      let headHex = 0x22242e;
      let legHex = 0x22242e;
      let sx = 1.0;
      let sy = 1.0;
      let sz = 1.0;
      if (a.species === 'cow') {
        bodyHex = 0xf1faee;
        headHex = 0x1d1e2c;
        legHex = 0x1d1e2c;
        sx = 1.45;
        sy = 1.15;
        sz = 1.15;
      } else if (a.species === 'sheep') {
        bodyHex = 0xf8f9fa;
        headHex = 0x3d405b;
        legHex = 0x3d405b;
        sx = 0.96;
        sy = 0.88;
        sz = 0.95;
      } else if (a.species === 'dog') {
        bodyHex = 0xe09f3e;
        headHex = 0xc97d20;
        legHex = 0x9e5a14;
        sx = 0.9;
        sy = 0.65;
        sz = 0.68;
      } else if (a.species === 'boar') {
        bodyHex = 0x4a3728;
        headHex = 0x2f2118;
        legHex = 0x231710;
        sx = 1.1;
        sy = 0.82;
        sz = 0.92;
      } else {
        bodyHex = 0xffffff;
        headHex = 0xff9f1c;
        legHex = 0xff9f1c;
        sx = 0.62;
        sy = 0.66;
        sz = 0.68;
      }

      const sc = a.size;

      subPos.set(0, 0.72 * sy * sc, 0).applyQuaternion(this._q).add(pos);
      this._scale.set(sx * sc, sy * sc, sz * sc);
      this._m4.compose(subPos, this._q, this._scale);
      this.animalBodyInst.setMatrixAt(count, this._m4);
      this._tmpColor.setHex(bodyHex);
      this.animalBodyInst.setColorAt(count, this._tmpColor);

      subPos.set(0.62 * sx * sc, 0.96 * sy * sc, 0).applyQuaternion(this._q).add(pos);
      this._scale.set(sx * 0.85 * sc, sy * 0.9 * sc, sz * 0.85 * sc);
      this._m4.compose(subPos, this._q, this._scale);
      this.animalHeadInst.setMatrixAt(count, this._m4);
      this._tmpColor.setHex(headHex);
      this.animalHeadInst.setColorAt(count, this._tmpColor);

      this._scale.set(sx * sc, sy * sc, sz * sc);
      this._m4.compose(pos, this._q, this._scale);
      this.animalLegsInst.setMatrixAt(count, this._m4);
      this._tmpColor.setHex(legHex);
      this.animalLegsInst.setColorAt(count, this._tmpColor);

      count++;
    }

    this.animalBodyInst.count = count;
    this.animalHeadInst.count = count;
    this.animalLegsInst.count = count;
    if (count > 0 || this.lastAnimalCount > 0) {
      this.animalBodyInst.instanceMatrix.needsUpdate = true;
      this.animalHeadInst.instanceMatrix.needsUpdate = true;
      this.animalLegsInst.instanceMatrix.needsUpdate = true;
      if (this.animalBodyInst.instanceColor) this.animalBodyInst.instanceColor.needsUpdate = true;
      if (this.animalHeadInst.instanceColor) this.animalHeadInst.instanceColor.needsUpdate = true;
      if (this.animalLegsInst.instanceColor) this.animalLegsInst.instanceColor.needsUpdate = true;
      this.lastAnimalCount = count;
    }
  }

  dispose(scene: THREE.Scene): void {
    scene.remove(
      this.sedanContactShadowInst,
      this.raceContactShadowInst,
      this.truckContactShadowInst,
      this.carBodyInst,
      this.raceCarInst,
      this.carCabinInst,
      this.carWheelsInst,
      this.carLightsInst,
      this.carSirenInst,
      this.carFreezeInst,
      this.carHornFlashInst,
      this.truckCabInst,
      this.truckRearInst,
      this.truckCargoInst,
      this.fallenCargoInst,
      this.animalBodyInst,
      this.animalHeadInst,
      this.animalLegsInst,
      this.animalCowInst,
      this.animalSheepInst,
      this.animalDogInst,
      this.animalBoarInst,
      this.animalGooseInst
    );
    this.pixelCarBodyGeo.dispose();
    this.pixelCarBodyMat.dispose();
    this.pixelTruckCabGeo.dispose();
    this.pixelTruckCabMat.dispose();
    this.carCabinInst.geometry.dispose();
    (this.carCabinInst.material as THREE.Material).dispose();
    this.carWheelsInst.geometry.dispose();
    (this.carWheelsInst.material as THREE.Material).dispose();
    this.carLightsInst.geometry.dispose();
    (this.carLightsInst.material as THREE.Material).dispose();
    this.carSirenInst.geometry.dispose();
    this.carSirenMat.dispose();
    this.carFreezeInst.geometry.dispose();
    (this.carFreezeInst.material as THREE.Material).dispose();
    this.carHornFlashInst.geometry.dispose();
    (this.carHornFlashInst.material as THREE.Material).dispose();
    this.truckRearInst.geometry.dispose();
    (this.truckRearInst.material as THREE.Material).dispose();
    this.truckCargoInst.geometry.dispose();
    (this.truckCargoInst.material as THREE.Material).dispose();
    this.fallenCargoInst.geometry.dispose();
    (this.fallenCargoInst.material as THREE.Material).dispose();
    this.animalBodyInst.geometry.dispose();
    (this.animalBodyInst.material as THREE.Material).dispose();
    this.animalHeadInst.geometry.dispose();
    (this.animalHeadInst.material as THREE.Material).dispose();
    this.animalLegsInst.geometry.dispose();
    (this.animalLegsInst.material as THREE.Material).dispose();
  }
}
