import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { CS16_ROOMS, SNOWBALL_ROOMS, type ArcadeRoomSpec } from '../gameplay/arcade/arcadeTypes';
import type { Lang } from '../i18n';
import { getPixelIconSvg } from './PixelIcons';
import './arcadeHall.css';

interface HallActions {
  onDirectory(): void;
  onJoinRoom(room: ArcadeRoomSpec): void;
  onExit(): void;
}

interface FloorPoint {
  x: number;
  z: number;
}

interface Station {
  id: string;
  face: THREE.Vector3;
  approach: FloorPoint;
  halfWidth: number;
  halfHeight: number;
  room?: ArcadeRoomSpec;
}

interface HallLayout {
  min: FloorPoint;
  max: FloorPoint;
  spawn: FloorPoint;
  stations: Station[];
}

function readLayout(model: THREE.Group): HallLayout {
  model.updateMatrixWorld(true);
  const position = (id: string): THREE.Vector3 => {
    const marker = model.getObjectByName(`Hall_${id}`);
    if (!marker) throw new Error(`Missing arcade hall anchor: ${id}`);
    return marker.getWorldPosition(new THREE.Vector3());
  };
  const min = position('Walk_Min');
  const max = position('Walk_Max');
  const spawn = position('Spawn');
  const station = (id: string, anchor: string, offset: number, halfWidth: number, halfHeight: number, room?: ArcadeRoomSpec): Station => {
    const face = position(anchor);
    return { id, face, approach: { x: face.x, z: THREE.MathUtils.clamp(face.z + offset, min.z, max.z) }, halfWidth, halfHeight, room };
  };
  return {
    min, max, spawn,
    stations: [
      station('reception', 'Reception', 1.35, 2.38, .66),
      station('exit', 'Exit', -1.0, 2.35, 1.64),
      ...[...SNOWBALL_ROOMS, ...CS16_ROOMS].map((room) =>
        station(room.id, room.id.replace('-', '_'), 2.68, 1.04, 1.67, room)),
    ],
  };
}

function disposeModel(model: THREE.Group): void {
  model.traverse((node) => {
    if (!(node instanceof THREE.Mesh)) return;
    node.geometry.dispose();
    const materials: THREE.Material[] = Array.isArray(node.material) ? node.material : [node.material];
    for (const mat of materials) mat.dispose();
  });
}

const MOVE_KEYS = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowLeft', 'ArrowDown', 'ArrowRight']);
const EYE_LEVEL = 1.69;
const INITIAL_PITCH = .13;
const PACE = 4.3;
const ACTION_RADIUS = 1.34;

/**
 * Separate the walkable lobby from the outdoor world and the two arena renderers.
 * The authored walk box is intentionally clear: benches and the concierge sit outside it.
 */
export class ArcadeHall {
  readonly element: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly loading: HTMLParagraphElement;
  private readonly interact: HTMLButtonElement;
  private readonly camera = new THREE.PerspectiveCamera(70, 1, .07, 48);
  private readonly scene = new THREE.Scene();
  private readonly ray = new THREE.Raycaster();
  private readonly pointerNdc = new THREE.Vector2();
  private readonly ground = new THREE.Plane(new THREE.Vector3(0, 1, 0));
  private readonly floorHit = new THREE.Vector3();
  private readonly held = new Set<string>();
  private input: AbortController | null = null;
  private resize: ResizeObserver;
  private renderer: THREE.WebGLRenderer | null = null;
  private model: THREE.Group | null = null;
  private layout: HallLayout | null = null;
  private currentStation: Station | null = null;
  private destination: FloorPoint | null = null;
  private facing: number | null = null;
  private drag: { id: number; x: number; y: number; moved: boolean } | null = null;
  private phase: 'idle' | 'loading' | 'ready' | 'failed' = 'idle';
  private yaw = 0;
  private pitch = INITIAL_PITCH;
  private frameId = 0;
  private lastTime = 0;
  private dirty = true;
  private disposed = false;

  constructor(private readonly actions: HallActions, private lang: Lang) {
    this.element = document.createElement('section');
    this.element.className = 'vm-ac-hall';
    this.element.hidden = true;
    this.element.tabIndex = -1;
    this.element.setAttribute('aria-labelledby', 'vm-ac-hall-title');
    this.element.innerHTML = `
      <canvas class="vm-ac-hall-canvas" aria-hidden="true"></canvas>
      <header class="vm-ac-hall-header">
        <div class="vm-ac-hall-brand">
          <span class="vm-ac-hall-crest" aria-hidden="true">${getPixelIconSvg('arcade')}</span>
          <div><span>VICTORIA ARCADE</span><h2 id="vm-ac-hall-title"></h2></div>
        </div>
        <div class="vm-ac-hall-menu">
          <button type="button" data-hall-action="directory">${getPixelIconSvg('map')}<span></span></button>
          <button type="button" data-hall-action="exit">${getPixelIconSvg('door')}<span></span></button>
        </div>
      </header>
      <p class="vm-ac-hall-loading" role="status"></p>
      <footer class="vm-ac-hall-footer">
        <button type="button" class="vm-ac-hall-interact" data-hall-action="interact" hidden>
          ${getPixelIconSvg('ctl_interact')}<span></span><kbd>E</kbd>
        </button>
        <nav class="vm-ac-hall-routes">
          <button type="button" data-hall-route="snowball" disabled>${getPixelIconSvg('ice')}<span></span></button>
          <button type="button" data-hall-route="cs16" disabled>${getPixelIconSvg('target')}<span></span></button>
        </nav>
        <p class="vm-ac-hall-hint vm-ac-hall-keys"></p>
        <p class="vm-ac-hall-hint vm-ac-hall-touch"></p>
      </footer>`;
    this.canvas = this.element.querySelector('canvas')!;
    this.loading = this.element.querySelector('.vm-ac-hall-loading')!;
    this.interact = this.element.querySelector('.vm-ac-hall-interact')!;
    this.camera.rotation.order = 'YXZ';
    this.setLanguage(lang);
    this.resize = new ResizeObserver(() => {
      if (this.input) this.resizeCamera();
    });
    this.resize.observe(this.canvas);

    this.element.querySelector('[data-hall-action="directory"]')!.addEventListener('click', actions.onDirectory);
    this.element.querySelector('[data-hall-action="exit"]')!.addEventListener('click', actions.onExit);
    this.interact.addEventListener('click', () => this.activate(this.currentStation));
    for (const route of this.element.querySelectorAll<HTMLButtonElement>('[data-hall-route]')) {
      route.addEventListener('click', () => {
        const target = this.layout?.stations.find((station) =>
          station.room && station.room.gameId === route.dataset.hallRoute && station.room.roomNumber === 2);
        if (target) this.approach(target);
      });
    }
    this.canvas.addEventListener('pointerdown', this.startLook);
    this.canvas.addEventListener('pointermove', this.moveLook);
    this.canvas.addEventListener('pointerup', this.endLook);
    this.canvas.addEventListener('lostpointercapture', this.clearLook);
  }

  setLanguage(lang: Lang): void {
    this.lang = lang;
    const zh = lang === 'zh';
    const labels = {
      '#vm-ac-hall-title': zh ? '维多利亚大厅' : 'Grand Hall',
      '[data-hall-action="directory"] span': zh ? '房间列表' : 'Rooms',
      '[data-hall-action="exit"] span': zh ? '离开' : 'Exit',
      '[data-hall-route="snowball"] span': zh ? '前往雪球厅' : 'Snowball wing',
      '[data-hall-route="cs16"] span': zh ? '前往 CS 1.6 馆' : 'CS 1.6 wing',
      '.vm-ac-hall-keys': zh ? 'WASD 或方向键移动 · 拖动看周围 · E 互动' : 'WASD or arrows to walk · Drag to look · E to interact',
      '.vm-ac-hall-touch': zh ? '轻点地面前往 · 拖动看周围' : 'Tap the floor to walk · Drag to look',
    };
    for (const [selector, label] of Object.entries(labels)) this.element.querySelector(selector)!.textContent = label;
    this.element.querySelector('nav')!.setAttribute('aria-label', zh ? '大厅导览' : 'Hall directions');
    this.updateStatus();
    this.renderInteract(this.currentStation);
  }

  show(reset: boolean): void {
    if (reset) this.resetPose();
    this.element.hidden = false;
    if (this.input) return;
    this.input = new AbortController();
    const { signal } = this.input;
    window.addEventListener('keydown', this.keyDown, { signal });
    window.addEventListener('keyup', this.keyUp, { signal });
    window.addEventListener('blur', this.clearMotion, { signal });
    if (this.phase === 'idle') void this.load();
    this.resizeCamera();
    this.dirty = true;
    this.lastTime = 0;
    this.frameId = requestAnimationFrame(this.frame);
    this.element.focus({ preventScroll: true });
  }

  hide(): void {
    this.element.hidden = true;
    this.input?.abort();
    this.input = null;
    this.clearMotion();
    cancelAnimationFrame(this.frameId);
    this.currentStation = null;
    this.renderInteract(null);
  }

  dispose(): void {
    this.hide();
    this.resize.disconnect();
    this.disposed = true;
    if (this.model) disposeModel(this.model);
    this.scene.clear();
    this.renderer?.dispose();
  }

  private async load(): Promise<void> {
    this.phase = 'loading';
    this.updateStatus();
    let model: THREE.Group | undefined;
    try {
      const renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, powerPreference: 'low-power' });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.55));
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.14;
      this.renderer = renderer;
      ({ scene: model } = await new GLTFLoader().loadAsync('models/arcade_hall.glb'));
      if (this.disposed) {
        disposeModel(model);
        return;
      }
      this.layout = readLayout(model);
      this.model = model;
      this.scene.background = new THREE.Color(0x1d151b);
      const frontLight = new THREE.DirectionalLight(0xffe8ce, 1.65);
      frontLight.position.set(0, 7, 9);
      this.scene.add(model, new THREE.HemisphereLight(0xffe3bf, 0x67758c, 2.1), frontLight);
      for (const [x, color, energy] of [[0, 0xffb96f, 61], [-8.25, 0x82dfff, 45], [8.25, 0xff9045, 49]]) {
        const lamp = new THREE.PointLight(color, energy, 10);
        lamp.position.set(x, 4.18, -2.06);
        this.scene.add(lamp);
      }
      this.resetPose();
      this.phase = 'ready';
      this.resizeCamera();
    } catch (error) {
      if (model) disposeModel(model);
      if (this.disposed) return;
      this.phase = 'failed';
      console.warn('Victoria Grand Hall could not be loaded', error);
    }
    this.updateStatus();
  }

  private updateStatus(): void {
    this.element.dataset.hallState = this.phase;
    this.loading.hidden = this.phase === 'ready';
    const zh = this.lang === 'zh';
    this.loading.textContent = this.phase === 'failed'
      ? (zh ? '3D 大厅未能加载，可直接打开房间列表。' : 'The 3D hall could not load. Room selection is still available.')
      : (zh ? '正在打开大厅…' : 'Opening the Grand Hall…');
    for (const button of this.element.querySelectorAll<HTMLButtonElement>('[data-hall-route]')) {
      button.disabled = this.phase !== 'ready';
    }
  }

  private resetPose(): void {
    if (!this.layout) return;
    const { spawn } = this.layout;
    this.camera.position.set(spawn.x, EYE_LEVEL, spawn.z);
    this.yaw = 0;
    this.pitch = INITIAL_PITCH;
    this.clearMotion();
    this.dirty = true;
  }

  private resizeCamera(): void {
    if (!this.renderer || !this.input) return;
    const { clientWidth: w, clientHeight: h } = this.canvas;
    if (!w || !h) return;
    this.camera.aspect = w / h;
    // Keep the view useful in portrait without cropping the floor out from under taps.
    this.camera.fov = THREE.MathUtils.lerp(76, 70, THREE.MathUtils.smoothstep(w / h, .62, 1.42));
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
    this.dirty = true;
  }

  private frame = (now: number): void => {
    if (!this.input) return;
    const dt = this.lastTime ? Math.min(.06, (now - this.lastTime) / 1000) : 0;
    this.lastTime = now;
    if (this.phase === 'ready') {
      if (this.facing !== null) {
        const delta = THREE.MathUtils.euclideanModulo(this.facing - this.yaw + Math.PI, 2 * Math.PI) - Math.PI;
        this.yaw += delta * Math.min(1, 7 * dt);
        this.pitch = THREE.MathUtils.lerp(this.pitch, .025, Math.min(1, 7 * dt));
        if (Math.abs(delta) < .006 && Math.abs(this.pitch - .025) < .006) this.facing = null;
        this.dirty = true;
      }
      this.walk(dt);
      if (this.dirty) {
        this.camera.rotation.set(this.pitch, this.yaw, 0, 'YXZ');
        this.renderer!.render(this.scene, this.camera);
        const next = this.nearbyStation();
        if (next !== this.currentStation) {
          this.currentStation = next;
          this.renderInteract(next);
        }
        this.dirty = false;
      }
    }
    this.frameId = requestAnimationFrame(this.frame);
  };

  private walk(dt: number): void {
    const pos = this.camera.position;
    const { min, max } = this.layout!;
    const forward = Number(this.held.has('KeyW') || this.held.has('ArrowUp')) - Number(this.held.has('KeyS') || this.held.has('ArrowDown'));
    const right = Number(this.held.has('KeyD') || this.held.has('ArrowRight')) - Number(this.held.has('KeyA') || this.held.has('ArrowLeft'));
    let dx = 0;
    let dz = 0;
    if (forward || right) {
      this.destination = this.facing = null;
      const step = PACE * dt / Math.hypot(forward, right);
      const sin = Math.sin(this.yaw);
      const cos = Math.cos(this.yaw);
      dx = step * (cos * right - sin * forward);
      dz = -step * (sin * right + cos * forward);
    } else if (this.destination) {
      dx = this.destination.x - pos.x;
      dz = this.destination.z - pos.z;
      const distance = Math.hypot(dx, dz);
      if (distance > PACE * dt) {
        dx *= PACE * dt / distance;
        dz *= PACE * dt / distance;
      } else {
        this.destination = null;
      }
    }
    const x = THREE.MathUtils.clamp(pos.x + dx, min.x, max.x);
    const z = THREE.MathUtils.clamp(pos.z + dz, min.z, max.z);
    if (x !== pos.x || z !== pos.z) {
      pos.x = x;
      pos.z = z;
      this.dirty = true;
    }
  }

  private nearbyStation(): Station | null {
    const { x, z } = this.camera.position;
    const sin = Math.sin(this.yaw);
    const cos = Math.cos(this.yaw);
    let best: Station | null = null;
    let bestDist = ACTION_RADIUS * ACTION_RADIUS;
    for (const station of this.layout!.stations) {
      const dx = x - station.approach.x;
      const dz = z - station.approach.z;
      const dist = dx * dx + dz * dz;
      const facing = -sin * (station.face.x - x) - cos * (station.face.z - z);
      if (dist < bestDist && facing > .15) {
        best = station;
        bestDist = dist;
      }
    }
    return best;
  }

  private renderInteract(station: Station | null): void {
    this.interact.hidden = station === null;
    if (!station) return;
    const zh = this.lang === 'zh';
    this.interact.dataset.target = station.id;
    this.interact.querySelector('span')!.textContent = station.room
      ? (zh ? `进入${station.room.nameZh}` : `Enter ${station.room.nameEn}`)
      : station.id === 'exit'
        ? (zh ? '回到公路' : 'Return to highway')
        : (zh ? '接待台：打开房间列表' : 'Reception: browse rooms');
  }

  private activate(station: Station | null): void {
    if (!station) return;
    if (station.room) this.actions.onJoinRoom(station.room);
    else if (station.id === 'exit') this.actions.onExit();
    else this.actions.onDirectory();
  }

  private approach(station: Station): void {
    this.destination = station.approach;
    this.facing = station.face.z > station.approach.z ? Math.PI : 0;
  }

  private keyDown = (e: KeyboardEvent): void => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (MOVE_KEYS.has(e.code)) {
      e.preventDefault();
      this.held.add(e.code);
    } else if ((e.code === 'KeyE' || e.code === 'KeyF') && !e.repeat) {
      e.preventDefault();
      this.activate(this.currentStation);
    }
  };

  private keyUp = (e: KeyboardEvent): void => { this.held.delete(e.code); };

  private clearMotion = (): void => {
    this.held.clear();
    this.destination = this.facing = null;
    this.clearLook();
  };

  private clearLook = (): void => { this.drag = null; };

  private startLook = (e: PointerEvent): void => {
    if (!this.layout || this.drag || e.button !== 0) return;
    this.canvas.setPointerCapture(e.pointerId);
    this.drag = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false };
  };

  private moveLook = (e: PointerEvent): void => {
    if (!this.drag || this.drag.id !== e.pointerId) return;
    const dx = e.clientX - this.drag.x;
    const dy = e.clientY - this.drag.y;
    if (!this.drag.moved && Math.hypot(dx, dy) < 6) return;
    this.drag.moved = true;
    this.drag.x = e.clientX;
    this.drag.y = e.clientY;
    this.facing = null;
    this.yaw -= dx * .005;
    this.pitch = THREE.MathUtils.clamp(this.pitch - dy * .0045, -.95, 1.17);
    this.dirty = true;
  };

  private endLook = (e: PointerEvent): void => {
    if (!this.drag || this.drag.id !== e.pointerId) return;
    if (!this.drag.moved) this.tapScene(e.clientX, e.clientY);
    this.clearLook();
  };

  private tapScene(x: number, y: number): void {
    const layout = this.layout!;
    const rect = this.canvas.getBoundingClientRect();
    this.pointerNdc.set(((x - rect.left) / rect.width) * 2 - 1, 1 - ((y - rect.top) / rect.height) * 2);
    this.ray.setFromCamera(this.pointerNdc, this.camera);
    const ray = this.ray.ray;
    let closest: Station | null = null;
    let bestT = Infinity;
    for (const station of layout.stations) {
      const t = (station.face.z - ray.origin.z) / ray.direction.z;
      if (!(t > 0 && t < bestT)) continue;
      const dx = ray.origin.x + t * ray.direction.x - station.face.x;
      const dy = ray.origin.y + t * ray.direction.y - station.face.y;
      if (Math.abs(dx) <= station.halfWidth && Math.abs(dy) <= station.halfHeight) {
        closest = station;
        bestT = t;
      }
    }
    if (closest) {
      if (closest === this.currentStation) this.activate(closest);
      else this.approach(closest);
      return;
    }
    const hit = ray.intersectPlane(this.ground, this.floorHit);
    if (hit && hit.x >= layout.min.x && hit.x <= layout.max.x && hit.z >= layout.min.z && hit.z <= layout.max.z) {
      this.destination = { x: hit.x, z: hit.z };
      this.facing = null;
    }
  }
}
