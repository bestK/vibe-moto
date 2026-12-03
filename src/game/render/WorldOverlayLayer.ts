import * as THREE from 'three';
import { openWorldGroundY, signedTrackDelta, worldAbsToLocal, wrapTrackS } from '../RoadMath';
import { BlueprintManager, BlueprintRenderData, MAX_BLUEPRINT_BLOCKS } from '../BlueprintSystem';
import type { HqAssetBank } from '../HqAssets';
import type { OnFootState } from '../OnFootController';
import type { ResourceNode } from '../ResourceNodes';
import type { IntruderSiteVisual, NamedBuildingVisual, NavTargetVisual } from '../types';
import { wrapGridZ } from '../VoxelWorld';
import { setZeldaToonSpecular } from '../ZeldaToon';
import { makeInstanced, mergeBoxGeometries } from './RenderShared';

const MAX_RESOURCE_NODES = 48;
const MAX_INTRUDER_SITES = 16;
const MAX_NAMED_BUILDINGS = 24;

interface IntruderMarkerSlot {
  wire: THREE.LineSegments;
  sprite: THREE.Sprite;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  tex: THREE.CanvasTexture;
  lastKey: string;
}

interface BuildingSignSlot {
  sprite: THREE.Sprite;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  tex: THREE.CanvasTexture;
  lastKey: string;
}

/**
 * Owns open-world interactive markers and overlays:
 * - Natural world resource crystal nodes + pedestals + vertical light pillars
 * - Blueprint 3D selection box wireframe + cyan reconstruction preview
 * - Intruder warning markers (wireframe + laser pillar + lazy canvas billboard)
 * - Named building floating signposts (lazy canvas billboards)
 * - 3D cyan/gold navigation waypoint sky pillar + rings + diamond + lazy billboard
 */
export class WorldOverlayLayer {
  private readonly scene: THREE.Scene;

  // Resource nodes
  private readonly pixelResCrystalGeo: THREE.BufferGeometry;
  private readonly pixelResCrystalMat: THREE.Material;
  private readonly resCrystalInst: THREE.InstancedMesh;
  private readonly resBaseInst: THREE.InstancedMesh;
  private readonly resPillarInst: THREE.InstancedMesh;
  private lastResNodeCount = 0;
  private lastResPillarCount = 0;

  // Blueprint selection & preview
  private readonly bpSelWire: THREE.LineSegments;
  private readonly bpSelFill: THREE.Mesh;
  private readonly bpPreviewWire: THREE.LineSegments;
  private readonly bpPreviewInst: THREE.InstancedMesh;
  private lastBpPreviewCount = 0;

  // Intruder warning markers
  private readonly intruderPillarInst: THREE.InstancedMesh;
  private readonly intruderUnitEdgesGeo: THREE.EdgesGeometry;
  private readonly intruderWireMat: THREE.LineBasicMaterial;
  private readonly intruderMarkers: IntruderMarkerSlot[] = [];
  private lastIntruderCount = 0;

  // Named building signposts
  private readonly buildingSigns: BuildingSignSlot[] = [];
  private lastBuildingSignCount = 0;

  // Navigation waypoint sky beacon
  private readonly navBeaconGroup = new THREE.Group();
  private readonly navOuterPillar: THREE.Mesh;
  private readonly navInnerPillar: THREE.Mesh;
  private readonly navOuterRing: THREE.Mesh;
  private readonly navInnerRing: THREE.Mesh;
  private readonly navDiamond: THREE.Mesh;
  private navLabelSprite: THREE.Sprite | null = null;
  private navLabelCanvas: HTMLCanvasElement | null = null;
  private navLabelCtx: CanvasRenderingContext2D | null = null;
  private navLabelTex: THREE.CanvasTexture | null = null;
  private lastNavLabelKey = '';

  private hqModelsApplied = false;

  // Scratch objects (zero per-frame heap allocations)
  private readonly _v1 = new THREE.Vector3();
  private readonly _dummy = new THREE.Object3D();
  private readonly _tmpColor = new THREE.Color();

  constructor(scene: THREE.Scene) {
    this.scene = scene;

    // Resource nodes
    const resClusterGeo = mergeBoxGeometries([
      { w: 0.92, h: 0.92, d: 0.92, x: 0, y: 0, z: 0 },
      { w: 0.48, h: 1.28, d: 0.48, x: 0.42, y: 0.14, z: 0.25 },
      { w: 0.44, h: 0.84, d: 0.44, x: -0.42, y: -0.1, z: -0.28 },
    ]);
    const resClusterMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    this.pixelResCrystalGeo = resClusterGeo;
    this.pixelResCrystalMat = resClusterMat;
    this.resCrystalInst = makeInstanced(scene, resClusterGeo, resClusterMat, MAX_RESOURCE_NODES);
    this._tmpColor.setHex(0xffffff);
    this.resCrystalInst.setColorAt(0, this._tmpColor);
    this.resCrystalInst.instanceColor!.setUsage(THREE.DynamicDrawUsage);

    const resBaseGeo = mergeBoxGeometries([
      { w: 2.1, h: 0.24, d: 2.1, x: 0, y: 0.12, z: 0 },
      { w: 1.5, h: 0.22, d: 1.5, x: 0, y: 0.34, z: 0 },
    ]);
    this.resBaseInst = makeInstanced(
      scene,
      resBaseGeo,
      new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true }),
      MAX_RESOURCE_NODES
    );
    this.resBaseInst.setColorAt(0, this._tmpColor);
    this.resBaseInst.instanceColor!.setUsage(THREE.DynamicDrawUsage);

    const resPillarGeo = new THREE.BoxGeometry(0.46, 15.0, 0.46);
    resPillarGeo.translate(0, 7.8, 0);
    this.resPillarInst = makeInstanced(
      scene,
      resPillarGeo,
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.24,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
      MAX_RESOURCE_NODES
    );
    this.resPillarInst.setColorAt(0, this._tmpColor);
    this.resPillarInst.instanceColor!.setUsage(THREE.DynamicDrawUsage);

    // Blueprint gold selection wireframe + cyan reconstruction preview
    const unitEdgesGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1));
    this.bpSelWire = new THREE.LineSegments(
      unitEdgesGeo,
      new THREE.LineBasicMaterial({ color: 0xffd166, transparent: true, opacity: 0.96 })
    );
    this.bpSelWire.frustumCulled = false;
    this.bpSelWire.visible = false;
    scene.add(this.bpSelWire);

    this.bpSelFill = new THREE.Mesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshBasicMaterial({
        color: 0xffd166,
        transparent: true,
        opacity: 0.1,
        depthWrite: false,
        side: THREE.DoubleSide,
      })
    );
    this.bpSelFill.frustumCulled = false;
    this.bpSelFill.visible = false;
    scene.add(this.bpSelFill);

    this.bpPreviewWire = new THREE.LineSegments(
      unitEdgesGeo,
      new THREE.LineBasicMaterial({ color: 0x00f5d4, transparent: true, opacity: 0.95 })
    );
    this.bpPreviewWire.frustumCulled = false;
    this.bpPreviewWire.visible = false;
    scene.add(this.bpPreviewWire);

    this.bpPreviewInst = makeInstanced(
      scene,
      new THREE.BoxGeometry(0.96, 0.96, 0.96),
      new THREE.MeshBasicMaterial({
        color: 0x00f5d4,
        transparent: true,
        opacity: 0.34,
        depthWrite: false,
      }),
      MAX_BLUEPRINT_BLOCKS
    );

    // Intruder warning pillars
    const intruderPillarGeo = new THREE.BoxGeometry(0.34, 18.0, 0.34);
    intruderPillarGeo.translate(0, 9.0, 0);
    this.intruderPillarInst = makeInstanced(
      scene,
      intruderPillarGeo,
      new THREE.MeshBasicMaterial({
        color: 0xff2244,
        transparent: true,
        opacity: 0.36,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
      MAX_INTRUDER_SITES
    );
    this.intruderUnitEdgesGeo = unitEdgesGeo;
    this.intruderWireMat = new THREE.LineBasicMaterial({
      color: 0xff2a44,
      transparent: true,
      opacity: 0.96,
    });

    // Navigation Waypoint Sky Pillar
    const navOuterGeo = new THREE.CylinderGeometry(0.62, 1.08, 120, 8, 1, true);
    navOuterGeo.translate(0, 60, 0);
    this.navOuterPillar = new THREE.Mesh(
      navOuterGeo,
      new THREE.MeshBasicMaterial({
        color: 0x00f5d4,
        transparent: true,
        opacity: 0.34,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        fog: false,
      })
    );
    this.navOuterPillar.frustumCulled = false;
    this.navBeaconGroup.add(this.navOuterPillar);

    const navInnerGeo = new THREE.CylinderGeometry(0.22, 0.36, 120, 6, 1, true);
    navInnerGeo.translate(0, 60, 0);
    this.navInnerPillar = new THREE.Mesh(
      navInnerGeo,
      new THREE.MeshBasicMaterial({
        color: 0xffd166,
        transparent: true,
        opacity: 0.62,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        fog: false,
      })
    );
    this.navInnerPillar.frustumCulled = false;
    this.navBeaconGroup.add(this.navInnerPillar);

    const navOuterRingGeo = new THREE.RingGeometry(2.15, 2.85, 24);
    navOuterRingGeo.rotateX(-Math.PI / 2);
    this.navOuterRing = new THREE.Mesh(
      navOuterRingGeo,
      new THREE.MeshBasicMaterial({
        color: 0x00f5d4,
        transparent: true,
        opacity: 0.82,
        side: THREE.DoubleSide,
        depthWrite: false,
        fog: false,
      })
    );
    this.navOuterRing.position.y = 0.24;
    this.navOuterRing.frustumCulled = false;
    this.navBeaconGroup.add(this.navOuterRing);

    const navInnerRingGeo = new THREE.RingGeometry(1.05, 1.55, 24);
    navInnerRingGeo.rotateX(-Math.PI / 2);
    this.navInnerRing = new THREE.Mesh(
      navInnerRingGeo,
      new THREE.MeshBasicMaterial({
        color: 0xffd166,
        transparent: true,
        opacity: 0.9,
        side: THREE.DoubleSide,
        depthWrite: false,
        fog: false,
      })
    );
    this.navInnerRing.position.y = 0.28;
    this.navInnerRing.frustumCulled = false;
    this.navBeaconGroup.add(this.navInnerRing);

    this.navDiamond = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.72, 0),
      new THREE.MeshBasicMaterial({ color: 0xffd166, fog: false })
    );
    this.navDiamond.position.y = 4.8;
    this.navDiamond.frustumCulled = false;
    this.navBeaconGroup.add(this.navDiamond);

    this.navBeaconGroup.visible = false;
    this.navBeaconGroup.frustumCulled = false;
    scene.add(this.navBeaconGroup);
  }

  applyVisualStyle(useHqModels: boolean, bank: HqAssetBank | null): void {
    this.hqModelsApplied = useHqModels;
    this.resCrystalInst.castShadow = useHqModels;
    if (useHqModels && bank) {
      setZeldaToonSpecular(bank.crystal.material, 0.4, 44, 0xe6fbff);
      this.resCrystalInst.geometry = bank.crystal.geometry;
      this.resCrystalInst.material = bank.crystal.material;
    } else {
      this.resCrystalInst.geometry = this.pixelResCrystalGeo;
      this.resCrystalInst.material = this.pixelResCrystalMat;
    }
    this.resBaseInst.visible = !useHqModels;
  }

  update(
    resourceNodes: readonly ResourceNode[] | undefined,
    blueprint: BlueprintManager | BlueprintRenderData | null | undefined,
    intruderSites: readonly IntruderSiteVisual[] | undefined,
    namedBuildings: readonly NamedBuildingVisual[] | undefined,
    navTarget: NavTargetVisual | null | undefined,
    onFoot: OnFootState | undefined,
    originS: number,
    originX: number,
    originY: number,
    timeSec: number
  ): void {
    this.updateResourceNodeVisuals(resourceNodes, originS, originX, originY, timeSec);
    this.updateBlueprintVisuals(blueprint, onFoot, originS, originX, originY, timeSec);
    this.updateIntruderSiteVisuals(intruderSites, originS, originX, originY, timeSec);
    this.updateNamedBuildingVisuals(namedBuildings, originS, originX, originY, timeSec);
    this.updateNavBeaconVisual(navTarget, originS, originX, originY, timeSec);
  }

  private updateResourceNodeVisuals(
    nodes: readonly ResourceNode[] | undefined,
    originS: number,
    originX: number,
    originY: number,
    timeSec: number
  ): void {
    if (!nodes || nodes.length === 0) {
      if (this.lastResNodeCount > 0) {
        this.resCrystalInst.count = 0;
        this.resBaseInst.count = 0;
        this.resCrystalInst.instanceMatrix.needsUpdate = true;
        this.resBaseInst.instanceMatrix.needsUpdate = true;
        this.lastResNodeCount = 0;
      }
      if (this.lastResPillarCount > 0) {
        this.resPillarInst.count = 0;
        this.resPillarInst.instanceMatrix.needsUpdate = true;
        this.lastResPillarCount = 0;
      }
      return;
    }

    const d = this._dummy;
    const pos = this._v1;
    let nodeC = 0;
    let pillarC = 0;

    for (let i = 0; i < nodes.length && nodeC < MAX_RESOURCE_NODES; i++) {
      const n = nodes[i];
      const ds = signedTrackDelta(n.ws, originS);
      if (Math.abs(ds) > 220 || Math.abs(n.wx - originX) > 220) continue;

      const cooling = n.cooldown > 0;
      const phase = i * 1.17;
      worldAbsToLocal(n.wx, n.wy, n.ws, originS, originX, originY, pos);

      d.position.copy(pos);
      d.rotation.set(0, 0, 0);
      d.scale.set(1, 1, 1);
      d.updateMatrix();
      this.resBaseInst.setMatrixAt(nodeC, d.matrix);
      this._tmpColor.setHex(cooling ? 0x3b4252 : 0x2a3245);
      this.resBaseInst.setColorAt(nodeC, this._tmpColor);

      if (this.hqModelsApplied) {
        const sc = cooling ? 0.65 : 1.0 + Math.sin(timeSec * 4.2 + phase) * 0.04;
        d.position.set(pos.x, pos.y, pos.z);
        d.rotation.set(0, timeSec * (cooling ? 0.35 : 1.1) + phase, 0);
        d.scale.set(sc, sc, sc);
      } else {
        const bobY = cooling ? 0.72 : 1.38 + Math.sin(timeSec * 3.4 + phase) * 0.24;
        const sc = cooling ? 0.55 : 1.0 + Math.sin(timeSec * 5.0 + phase) * 0.05;
        d.position.set(pos.x, pos.y + bobY, pos.z);
        d.rotation.set(
          cooling ? 0.15 : 0.28 * Math.sin(timeSec * 2.1 + phase),
          timeSec * (cooling ? 0.45 : 1.8) + phase,
          cooling ? 0.15 : 0.22 * Math.cos(timeSec * 1.7 + phase)
        );
        d.scale.set(sc, sc, sc);
      }
      d.updateMatrix();
      this.resCrystalInst.setMatrixAt(nodeC, d.matrix);
      this._tmpColor.setHex(n.colorHex);
      if (cooling) {
        this._tmpColor.multiplyScalar(0.28);
      }
      this.resCrystalInst.setColorAt(nodeC, this._tmpColor);
      nodeC++;

      if (!cooling && pillarC < MAX_RESOURCE_NODES) {
        const pulse = 0.85 + 0.22 * Math.sin(timeSec * 4.2 + phase);
        d.position.copy(pos);
        d.rotation.set(0, timeSec * 0.9 + phase, 0);
        d.scale.set(pulse, 1, pulse);
        d.updateMatrix();
        this.resPillarInst.setMatrixAt(pillarC, d.matrix);
        this._tmpColor.setHex(n.colorHex);
        this.resPillarInst.setColorAt(pillarC, this._tmpColor);
        pillarC++;
      }
    }

    this.resCrystalInst.count = nodeC;
    this.resBaseInst.count = nodeC;
    if (nodeC > 0 || this.lastResNodeCount > 0) {
      this.resCrystalInst.instanceMatrix.needsUpdate = true;
      this.resBaseInst.instanceMatrix.needsUpdate = true;
      if (this.resCrystalInst.instanceColor) this.resCrystalInst.instanceColor.needsUpdate = true;
      if (this.resBaseInst.instanceColor) this.resBaseInst.instanceColor.needsUpdate = true;
      this.lastResNodeCount = nodeC;
    }

    this.resPillarInst.count = pillarC;
    if (pillarC > 0 || this.lastResPillarCount > 0) {
      this.resPillarInst.instanceMatrix.needsUpdate = true;
      if (this.resPillarInst.instanceColor) this.resPillarInst.instanceColor.needsUpdate = true;
      this.lastResPillarCount = pillarC;
    }
  }

  private updateBlueprintVisuals(
    blueprint: BlueprintManager | BlueprintRenderData | null | undefined,
    onFoot: OnFootState | undefined,
    originS: number,
    originX: number,
    originY: number,
    timeSec: number
  ): void {
    const data: BlueprintRenderData | null = !blueprint
      ? null
      : blueprint instanceof BlueprintManager
        ? blueprint.getRenderData()
        : blueprint;

    const wrappedOriginS = wrapTrackS(originS);

    const sel = data?.selection ?? null;
    if (sel) {
      const cx = sel.minX + sel.sizeX * 0.5 - originX;
      const cy = sel.minY + sel.sizeY * 0.5 - originY;
      const centerZ = wrapTrackS(sel.minZ + sel.sizeZ * 0.5);
      const cz = -signedTrackDelta(centerZ, wrappedOriginS);

      this.bpSelWire.position.set(cx, cy, cz);
      this.bpSelWire.scale.set(sel.sizeX + 0.06, sel.sizeY + 0.06, sel.sizeZ + 0.06);
      this.bpSelWire.visible = true;

      this.bpSelFill.position.set(cx, cy, cz);
      this.bpSelFill.scale.set(sel.sizeX + 0.02, sel.sizeY + 0.02, sel.sizeZ + 0.02);
      this.bpSelFill.visible = sel.complete;
    } else {
      if (this.bpSelWire.visible) this.bpSelWire.visible = false;
      if (this.bpSelFill.visible) this.bpSelFill.visible = false;
    }

    const preview = data?.preview ?? null;
    let anchor = data?.previewOrigin ?? null;
    if (preview && !anchor && onFoot?.active && onFoot.aimHit) {
      anchor = {
        gx: onFoot.aimHit.placeX,
        gy: onFoot.aimHit.placeY,
        gz: onFoot.aimHit.placeZ,
      };
    }

    if (preview && anchor) {
      const pulse = 0.94 + 0.04 * Math.sin(timeSec * 5.0);
      const cx = anchor.gx + preview.sizeX * 0.5 - originX;
      const cy = anchor.gy + preview.sizeY * 0.5 - originY;
      const centerZ = wrapTrackS(anchor.gz + preview.sizeZ * 0.5);
      const cz = -signedTrackDelta(centerZ, wrappedOriginS);

      this.bpPreviewWire.position.set(cx, cy, cz);
      this.bpPreviewWire.scale.set(preview.sizeX + 0.08, preview.sizeY + 0.08, preview.sizeZ + 0.08);
      this.bpPreviewWire.visible = true;

      const d = this._dummy;
      const count = Math.min(preview.blocks.length, MAX_BLUEPRINT_BLOCKS);
      for (let i = 0; i < count; i++) {
        const blk = preview.blocks[i];
        const gz = wrapGridZ(anchor.gz + blk.dz);
        const ds = signedTrackDelta(gz + 0.5, wrappedOriginS);
        d.position.set(
          anchor.gx + blk.dx + 0.5 - originX,
          anchor.gy + blk.dy + 0.5 - originY,
          -ds
        );
        d.rotation.set(0, 0, 0);
        d.scale.set(pulse, pulse, pulse);
        d.updateMatrix();
        this.bpPreviewInst.setMatrixAt(i, d.matrix);
      }
      this.bpPreviewInst.count = count;
      this.bpPreviewInst.instanceMatrix.needsUpdate = true;
      this.lastBpPreviewCount = count;
    } else {
      if (this.bpPreviewWire.visible) this.bpPreviewWire.visible = false;
      if (this.lastBpPreviewCount > 0) {
        this.bpPreviewInst.count = 0;
        this.bpPreviewInst.instanceMatrix.needsUpdate = true;
        this.lastBpPreviewCount = 0;
      }
    }
  }

  private drawIntruderBadgeCanvas(
    ctx: CanvasRenderingContext2D,
    name: string,
    coordLine: string,
    online: boolean
  ): void {
    const w = ctx.canvas.width;
    const h = ctx.canvas.height;
    ctx.clearRect(0, 0, w, h);

    ctx.fillStyle = 'rgba(20, 6, 12, 0.92)';
    ctx.fillRect(2, 2, w - 4, h - 4);
    ctx.strokeStyle = '#ff2a44';
    ctx.lineWidth = 3;
    ctx.strokeRect(2, 2, w - 4, h - 4);
    ctx.fillStyle = '#ff2a44';
    ctx.fillRect(2, 2, w - 4, 5);

    const safeName = (name || 'UNKNOWN').slice(0, 14);
    const labelText = `入侵者: ${safeName}`;
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 18px "Courier New", monospace';
    const textW = ctx.measureText(labelText).width;
    const triSize = 16;
    const gap = 7;
    const startX = (w - (triSize + gap + textW)) * 0.5;
    const triCx = startX + triSize * 0.5;
    const triCy = 25;

    ctx.beginPath();
    ctx.moveTo(triCx, triCy - 8);
    ctx.lineTo(triCx + 8.5, triCy + 7);
    ctx.lineTo(triCx - 8.5, triCy + 7);
    ctx.closePath();
    ctx.fillStyle = '#ffdf4d';
    ctx.fill();
    ctx.fillStyle = '#14060c';
    ctx.fillRect(triCx - 1.2, triCy - 3.5, 2.4, 5.5);
    ctx.fillRect(triCx - 1.2, triCy + 3.2, 2.4, 2.2);

    ctx.textAlign = 'left';
    ctx.fillStyle = '#ffdf4d';
    ctx.fillText(labelText, startX + triSize + gap, 25);

    ctx.textAlign = 'center';
    ctx.font = 'bold 14px "Courier New", monospace';
    ctx.fillStyle = online ? '#ff7b8a' : '#b8c0d4';
    ctx.fillText(coordLine, w * 0.5, 48);
  }

  private getOrCreateIntruderMarker(index: number): IntruderMarkerSlot | null {
    while (this.intruderMarkers.length <= index && this.intruderMarkers.length < MAX_INTRUDER_SITES) {
      const canvas = document.createElement('canvas');
      canvas.width = 256;
      canvas.height = 64;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        canvas.width = 0;
        canvas.height = 0;
        return null;
      }
      const wire = new THREE.LineSegments(this.intruderUnitEdgesGeo, this.intruderWireMat);
      wire.frustumCulled = false;
      wire.visible = false;
      this.scene.add(wire);

      const tex = new THREE.CanvasTexture(canvas);
      tex.magFilter = THREE.NearestFilter;
      tex.minFilter = THREE.NearestFilter;
      tex.generateMipmaps = false;
      tex.colorSpace = THREE.SRGBColorSpace;

      const sprite = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: tex,
          transparent: true,
          depthTest: false,
          depthWrite: false,
        })
      );
      sprite.scale.set(4.2, 1.05, 1);
      sprite.frustumCulled = false;
      sprite.visible = false;
      this.scene.add(sprite);

      this.intruderMarkers.push({ wire, sprite, canvas, ctx, tex, lastKey: '' });
    }
    return this.intruderMarkers[index] ?? null;
  }

  private getOrCreateBuildingSign(index: number): BuildingSignSlot | null {
    while (this.buildingSigns.length <= index && this.buildingSigns.length < MAX_NAMED_BUILDINGS) {
      const canvas = document.createElement('canvas');
      canvas.width = 256;
      canvas.height = 56;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        canvas.width = 0;
        canvas.height = 0;
        return null;
      }
      const tex = new THREE.CanvasTexture(canvas);
      tex.magFilter = THREE.NearestFilter;
      tex.minFilter = THREE.NearestFilter;
      tex.generateMipmaps = false;
      tex.colorSpace = THREE.SRGBColorSpace;

      const sprite = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: tex,
          transparent: true,
          depthTest: true,
          depthWrite: false,
        })
      );
      sprite.scale.set(4.0, 0.88, 1);
      sprite.frustumCulled = false;
      sprite.visible = false;
      this.scene.add(sprite);
      this.buildingSigns.push({ sprite, canvas, ctx, tex, lastKey: '' });
    }
    return this.buildingSigns[index] ?? null;
  }

  private ensureNavLabel(): boolean {
    if (this.navLabelCanvas && this.navLabelCtx && this.navLabelTex && this.navLabelSprite) {
      return true;
    }
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 72;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      canvas.width = 0;
      canvas.height = 0;
      return false;
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
    tex.colorSpace = THREE.SRGBColorSpace;
    const sprite = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: tex,
        transparent: true,
        depthTest: false,
        depthWrite: false,
        fog: false,
      })
    );
    sprite.position.set(0, 7.6, 0);
    sprite.scale.set(5.2, 1.17, 1);
    sprite.frustumCulled = false;
    this.navBeaconGroup.add(sprite);
    this.navLabelCanvas = canvas;
    this.navLabelCtx = ctx;
    this.navLabelTex = tex;
    this.navLabelSprite = sprite;
    return true;
  }

  private updateIntruderSiteVisuals(
    sites: readonly IntruderSiteVisual[] | undefined,
    originS: number,
    originX: number,
    originY: number,
    timeSec: number
  ): void {
    if (!sites || sites.length === 0) {
      if (this.lastIntruderCount > 0) {
        for (let i = 0; i < this.lastIntruderCount; i++) {
          const slot = this.intruderMarkers[i];
          if (!slot) continue;
          slot.wire.visible = false;
          slot.sprite.visible = false;
        }
        this.intruderPillarInst.count = 0;
        this.intruderPillarInst.instanceMatrix.needsUpdate = true;
        this.lastIntruderCount = 0;
      }
      return;
    }

    const d = this._dummy;
    const pos = this._v1;
    let count = 0;

    for (let i = 0; i < sites.length && count < MAX_INTRUDER_SITES; i++) {
      const s = sites[i];
      const wx = s.gx + 0.5;
      const wy = s.gy + 0.5;
      const ws = s.gz + 0.5;
      const ds = signedTrackDelta(ws, originS);
      if (Math.abs(ds) > 260 || Math.abs(wx - originX) > 260) continue;

      worldAbsToLocal(wx, wy, ws, originS, originX, originY, pos);

      const slot = this.getOrCreateIntruderMarker(count);
      if (!slot) break;
      const boxPulse = 1.12 + 0.1 * Math.sin(timeSec * 8.0 + count * 1.1);
      slot.wire.position.copy(pos);
      slot.wire.scale.set(boxPulse, boxPulse, boxPulse);
      slot.wire.visible = true;

      const pillarPulse = 0.8 + 0.28 * Math.sin(timeSec * 6.5 + count * 0.9);
      d.position.set(pos.x, pos.y - 0.5, pos.z);
      d.rotation.set(0, timeSec * 1.4 + count, 0);
      d.scale.set(pillarPulse, 1, pillarPulse);
      d.updateMatrix();
      this.intruderPillarInst.setMatrixAt(count, d.matrix);

      const hasLive =
        typeof s.liveWx === 'number' &&
        Number.isFinite(s.liveWx) &&
        typeof s.liveWs === 'number' &&
        Number.isFinite(s.liveWs);
      const coordX = Math.round(hasLive ? s.liveWx! : s.gx);
      const coordZ = Math.round(hasLive ? s.liveWs! : s.gz);
      const statusTag = hasLive ? (s.online ? '在线' : '离线') : '现场';
      const coordLine = `(${coordX}, ${coordZ}) ${statusTag}`;
      const intruderTitle = s.buildingName ? `${s.buildingName}·${s.intruderName}` : s.intruderName;
      const badgeKey = `${intruderTitle}|${coordLine}|${s.online ? 1 : 0}`;
      if (slot.lastKey !== badgeKey) {
        slot.lastKey = badgeKey;
        this.drawIntruderBadgeCanvas(slot.ctx, intruderTitle, coordLine, Boolean(s.online));
        slot.tex.needsUpdate = true;
      }

      const bob = Math.sin(timeSec * 3.8 + count * 0.7) * 0.15;
      slot.sprite.position.set(pos.x, pos.y + 2.15 + bob, pos.z);
      slot.sprite.visible = true;

      count++;
    }

    for (let i = count; i < this.lastIntruderCount; i++) {
      const slot = this.intruderMarkers[i];
      if (!slot) continue;
      slot.wire.visible = false;
      slot.sprite.visible = false;
    }

    this.intruderPillarInst.count = count;
    if (count > 0 || this.lastIntruderCount > 0) {
      this.intruderPillarInst.instanceMatrix.needsUpdate = true;
      this.lastIntruderCount = count;
    }
  }

  private drawBuildingSignCanvas(
    ctx: CanvasRenderingContext2D,
    name: string,
    ownerName?: string
  ): void {
    const w = ctx.canvas.width;
    const h = ctx.canvas.height;
    ctx.clearRect(0, 0, w, h);

    ctx.fillStyle = 'rgba(11, 16, 28, 0.9)';
    ctx.fillRect(2, 2, w - 4, h - 4);
    ctx.strokeStyle = '#ffbe3b';
    ctx.lineWidth = 3;
    ctx.strokeRect(2, 2, w - 4, h - 4);
    ctx.fillStyle = '#ffbe3b';
    ctx.fillRect(6, 6, 4, h - 12);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#fff3c4';
    ctx.font = 'bold 20px "Microsoft YaHei", monospace';
    const shortName = name.length > 14 ? `${name.slice(0, 13)}...` : name;
    ctx.fillText(shortName, w / 2 + 2, ownerName ? 20 : h / 2);

    if (ownerName) {
      ctx.fillStyle = '#38e2d4';
      ctx.font = 'bold 12px "Microsoft YaHei", monospace';
      ctx.fillText(ownerName.slice(0, 14), w / 2 + 2, 41);
    }
  }

  private updateNamedBuildingVisuals(
    buildings: readonly NamedBuildingVisual[] | undefined,
    originS: number,
    originX: number,
    originY: number,
    timeSec: number
  ): void {
    if (!buildings || buildings.length === 0) {
      if (this.lastBuildingSignCount > 0) {
        for (let i = 0; i < this.lastBuildingSignCount; i++) {
          const sign = this.buildingSigns[i];
          if (sign) sign.sprite.visible = false;
        }
        this.lastBuildingSignCount = 0;
      }
      return;
    }

    const pos = this._v1;
    let count = 0;
    for (let i = 0; i < buildings.length && count < MAX_NAMED_BUILDINGS; i++) {
      const b = buildings[i];
      const wx = b.gx + 0.5;
      const wy = b.gy + 3.2;
      const ws = b.gz + 0.5;
      const ds = signedTrackDelta(ws, originS);
      if (Math.abs(ds) > 220 || Math.abs(wx - originX) > 220) continue;

      worldAbsToLocal(wx, wy, ws, originS, originX, originY, pos);
      const slot = this.getOrCreateBuildingSign(count);
      if (!slot) break;
      const key = `${b.name}|${b.ownerName ?? ''}`;
      if (slot.lastKey !== key) {
        slot.lastKey = key;
        this.drawBuildingSignCanvas(slot.ctx, b.name, b.ownerName);
        slot.tex.needsUpdate = true;
      }
      const bob = Math.sin(timeSec * 2.2 + count * 0.9) * 0.12;
      slot.sprite.position.set(pos.x, pos.y + bob, pos.z);
      slot.sprite.visible = true;
      count++;
    }

    for (let i = count; i < this.lastBuildingSignCount; i++) {
      const sign = this.buildingSigns[i];
      if (sign) sign.sprite.visible = false;
    }
    this.lastBuildingSignCount = count;
  }

  private drawNavBeaconCanvas(name: string, distMeters: number): void {
    const ctx = this.navLabelCtx;
    const canvas = this.navLabelCanvas;
    if (!ctx || !canvas) return;
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    ctx.fillStyle = 'rgba(7, 14, 24, 0.92)';
    ctx.fillRect(3, 3, w - 6, h - 6);
    ctx.strokeStyle = '#00f5d4';
    ctx.lineWidth = 3;
    ctx.strokeRect(3, 3, w - 6, h - 6);
    ctx.fillStyle = '#ffd166';
    ctx.fillRect(3, 3, w - 6, 5);
    ctx.fillRect(3, h - 8, w - 6, 5);

    const safeName = (name || 'TARGET').slice(0, 14);
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 21px "Microsoft YaHei", "PingFang SC", monospace';
    const textW = ctx.measureText(safeName).width;
    const iconSize = 18;
    const gap = 8;
    const startX = (w - (iconSize + gap + textW)) * 0.5;
    const icx = startX + iconSize * 0.5;
    const icy = 29;

    ctx.beginPath();
    ctx.arc(icx, icy, 8.5, 0, Math.PI * 2);
    ctx.strokeStyle = '#00f5d4';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(icx + 4.5, icy - 4.5);
    ctx.lineTo(icx + 1.4, icy + 1.4);
    ctx.lineTo(icx - 1.4, icy - 1.4);
    ctx.closePath();
    ctx.fillStyle = '#ffd166';
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(icx - 4.5, icy + 4.5);
    ctx.lineTo(icx + 1.4, icy + 1.4);
    ctx.lineTo(icx - 1.4, icy - 1.4);
    ctx.closePath();
    ctx.fillStyle = '#00f5d4';
    ctx.fill();

    ctx.textAlign = 'left';
    ctx.fillStyle = '#ffffff';
    ctx.fillText(safeName, startX + iconSize + gap, 29);

    ctx.textAlign = 'center';
    ctx.font = 'bold 15px "Courier New", monospace';
    ctx.fillStyle = '#ffd166';
    ctx.fillText(`${distMeters}m`, w * 0.5, 53);
  }

  private updateNavBeaconVisual(
    navTarget: NavTargetVisual | null | undefined,
    originS: number,
    originX: number,
    originY: number,
    timeSec: number
  ): void {
    if (!navTarget || !Number.isFinite(navTarget.wx) || !Number.isFinite(navTarget.ws)) {
      if (this.navBeaconGroup.visible) {
        this.navBeaconGroup.visible = false;
      }
      this.navBeaconGroup.matrixWorldAutoUpdate = false;
      return;
    }

    const groundY = openWorldGroundY(navTarget.wx, navTarget.ws);
    worldAbsToLocal(navTarget.wx, groundY, navTarget.ws, originS, originX, originY, this._v1);
    this.navBeaconGroup.position.copy(this._v1);
    this.navBeaconGroup.visible = true;
    this.navBeaconGroup.matrixWorldAutoUpdate = true;

    const dist = Math.hypot(this._v1.x, this._v1.z);
    const distRounded = Math.max(0, Math.round(dist));
    const key = `${navTarget.name}|${distRounded}`;
    if (this.lastNavLabelKey !== key && this.ensureNavLabel()) {
      this.lastNavLabelKey = key;
      this.drawNavBeaconCanvas(navTarget.name, distRounded);
      if (this.navLabelTex) this.navLabelTex.needsUpdate = true;
    }

    const outerPulse = 0.88 + 0.24 * Math.sin(timeSec * 4.2);
    const innerPulse = 0.82 + 0.26 * Math.sin(timeSec * 6.5 + 1.1);
    this.navOuterPillar.scale.set(outerPulse, 1, outerPulse);
    this.navOuterPillar.rotation.y = timeSec * 0.65;
    this.navInnerPillar.scale.set(innerPulse, 1, innerPulse);
    this.navInnerPillar.rotation.y = -timeSec * 1.45;

    const ringPulse = 1.0 + 0.14 * Math.sin(timeSec * 5.0);
    this.navOuterRing.scale.set(ringPulse, 1, ringPulse);
    this.navOuterRing.rotation.y = timeSec * 1.1;
    const innerRingPulse = 1.0 - 0.12 * Math.sin(timeSec * 5.0);
    this.navInnerRing.scale.set(innerRingPulse, 1, innerRingPulse);
    this.navInnerRing.rotation.y = -timeSec * 1.9;

    this.navDiamond.position.y = 4.8 + Math.sin(timeSec * 3.8) * 0.45;
    this.navDiamond.rotation.set(timeSec * 1.4, timeSec * 2.4, 0);

    const scaleMul = Math.max(1.0, Math.min(4.6, dist / 26));
    const labelLift = Math.min(26, dist * 0.12);
    if (this.navLabelSprite) {
      this.navLabelSprite.position.y = 7.4 + labelLift + Math.sin(timeSec * 2.8) * 0.35;
      this.navLabelSprite.scale.set(5.2 * scaleMul, 1.17 * scaleMul, 1);
    }
  }

  dispose(scene: THREE.Scene): void {
    scene.remove(
      this.resCrystalInst,
      this.resBaseInst,
      this.resPillarInst,
      this.bpSelWire,
      this.bpSelFill,
      this.bpPreviewWire,
      this.bpPreviewInst,
      this.intruderPillarInst,
      this.navBeaconGroup
    );
    this.pixelResCrystalGeo.dispose();
    this.pixelResCrystalMat.dispose();
    this.resBaseInst.geometry.dispose();
    (this.resBaseInst.material as THREE.Material).dispose();
    this.resPillarInst.geometry.dispose();
    (this.resPillarInst.material as THREE.Material).dispose();
    this.intruderUnitEdgesGeo.dispose();
    this.intruderWireMat.dispose();
    for (const slot of this.intruderMarkers) {
      scene.remove(slot.wire, slot.sprite);
      slot.tex.dispose();
      slot.sprite.material.dispose();
    }
    this.intruderMarkers.length = 0;
    for (const sign of this.buildingSigns) {
      scene.remove(sign.sprite);
      sign.tex.dispose();
      sign.sprite.material.dispose();
    }
    this.buildingSigns.length = 0;
    if (this.navLabelTex) this.navLabelTex.dispose();
    if (this.navLabelSprite) this.navLabelSprite.material.dispose();
  }
}
