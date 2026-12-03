import { getLang, itemName, t } from '../i18n';
import { ITEM_ICON_MAP, type PixelIconId } from '../ui/PixelIcons';
import {
  LANE_CENTERS,
  ROAD_HALF_WIDTH,
  hash1,
  openWorldGroundY,
  roadForwardYaw,
  roadX,
  roadY,
  signedTrackDelta,
} from './RoadMath';
import {
  ITEM_BY_ID,
  ITEMS,
  ItemNetEvent,
  ItemType,
  MAX_HELD_ITEMS,
  MULTI_ITEM_TTL,
  RiderRenderState,
  SniperHudState,
  TrafficCar,
} from './types';
import type { CarItemEffectKind } from './TrafficSystem';
import {
  canCounterPolice,
  FOOT_POLICE_BOX_RADIUS,
  FOOT_POLICE_GAP,
  footPatrolVelocity,
  patrolMeleeDistanceSq,
  type CounterSide,
  type FootCounterAim,
  type PatrolPose,
  type PatrolVisual,
} from '../gameplay/StreetPursuit';

export interface RoadCrateVisual {
  slot: number;
  s: number;
  x: number;
}

export interface RocketVisual {
  active: boolean;
  ownerId: string;
  ownerName: string;
  isBotOwner: boolean;
  targetId: string | null;
  s: number;
  x: number;
  y: number;
  speed: number;
  life: number;
  vx: number;
  vs: number;
  freeFlight: boolean;
}

export interface JetVisual {
  active: boolean;
  ownerId: string;
  ownerName: string;
  isBotOwner: boolean;
  s: number;
  x: number;
  y: number;
  speed: number;
  life: number;
  dropsLeft: number;
  dropTimer: number;
  openWorld: boolean;
  centerX: number;
}

export interface BombVisual {
  active: boolean;
  ownerId: string;
  ownerName: string;
  isBotOwner: boolean;
  s: number;
  x: number;
  y: number;
  vy: number;
  fuse: number;
  maxFuse: number;
}

export interface InterceptorVisual extends PatrolVisual {
  ownerId: string;
  ownerName: string;
  isBotOwner: boolean;
  targetId: string | null;
  speed: number;
  life: number;
  sirenTimer: number;
  hasInterceptedLocal: boolean;
}

export interface HazardVisual {
  active: boolean;
  kind: 'trap' | 'banana';
  ownerId: string;
  ownerName: string;
  isBotOwner: boolean;
  s: number;
  x: number;
  life: number;
  armDelay: number;
}

export interface SniperLaserVisual {
  active: boolean;
  fromS: number;
  fromX: number;
  fromY: number;
  toS: number;
  toX: number;
  toY: number;
  progress: number;
}

export interface ItemVisuals {
  crates: readonly RoadCrateVisual[];
  rockets: readonly RocketVisual[];
  jets: readonly JetVisual[];
  bombs: readonly BombVisual[];
  interceptors: readonly InterceptorVisual[];
  hazards: readonly HazardVisual[];
  sniperLaser: SniperLaserVisual;
}

export interface SniperCandidate {
  id: string;
  name: string;
  distM: number;
  avatarIdx: number;
}

export interface ItemCallbacks {
  onBroadcast(text: string, accent?: 'gold' | 'cyan' | 'red' | 'green', icon?: PixelIconId): void;
  onToast(text: string, accent?: 'gold' | 'cyan' | 'red', icon?: PixelIconId): void;
  onPickup?(label: string, icon: PixelIconId): void;
  onPublishNetEvent(ev: Omit<ItemNetEvent, 'from' | 'fromName' | 'ts'>): void;
  onHitRival(
    target: RiderRenderState,
    item: ItemType,
    dmg: number,
    knockX: number,
    ko: boolean,
    spinOut: boolean,
    fromBot?: boolean
  ): void;
  onPoliceDragRival(target: RiderRenderState, dt: number, shoveX: number): void;
  onAffectTraffic?(car: TrafficCar, kind: CarItemEffectKind, dirX: number): void;
  onLocalDamage(
    dmg: number,
    knockX: number,
    ko: boolean,
    sourceLabel: string,
    popup: string,
    icon?: PixelIconId,
    source?: { wx: number; ws: number; isBot?: boolean }
  ): void;
  onLocalSpinOut(duration: number, dmg: number, sourceLabel: string, source?: { wx: number; ws: number; isBot?: boolean }): void;
  onLocalPoliceDrag(dt: number, shoveX: number): boolean;
  onLocalActivateTurbo(duration: number): void;
  onLocalActivateMagnet(duration: number): void;
  onSfx(
    kind:
      | 'pickup'
      | 'explosion'
      | 'sniperLock'
      | 'sniperShot'
      | 'siren'
      | 'bananaSlip'
      | 'jet'
      | 'boost'
  ): void;
  onParticles(kind: 'spark' | 'smoke' | 'dust' | 'nitro' | 'crash', s: number, x: number, y: number, vs?: number): void;
  onPopup(kind: string, s: number, x: number, y: number): void;
  onShake(intensity: number, duration?: number): void;
}

const CRATE_SPACING = 60.0; // 2400 / 60 = 40 exact cyclic crate slots per lap
const CRATE_SLOTS_PER_LAP = 40;
const CRATE_COOLDOWN_SEC = 14.0;
const BOT_CRATE_COOLDOWN_SEC = 10.0;
const BOT_MAX_HELD_ITEMS = 2;
const MAX_ROCKETS = 8;
const MAX_JETS = 3;
const MAX_BOMBS = 16;
export const MAX_INTERCEPTORS = 4;
const MAX_HAZARDS = 24;
const SNIPER_AIM_SEC = 1.15;
const BOT_SNIPER_AIM_SEC = 1.55;
const SNIPER_RESULT_SHOW_SEC = 0.95;
const SNIPER_MAX_RANGE = 175.0;

function cargoTruckLabel(): string {
  return getLang() === 'zh' ? '满载大货车' : 'CARGO TRUCK';
}

function rivalFallbackLabel(): string {
  return getLang() === 'zh' ? '对手' : 'RIVAL';
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * Resolves any rider's authoritative Euclidean world coordinates `(wx, wy, ws)`
 * across On-Foot, Open-World Free-Roam, and Highway modes.
 */
export function getRiderWorldPos(r: RiderRenderState): { wx: number; wy: number; ws: number } {
  if (r.onFoot && r.footWx !== undefined && r.footWs !== undefined) {
    return { wx: r.footWx, wy: r.footWy ?? 0, ws: r.footWs };
  }
  if (r.freeRoam && r.worldX !== undefined && r.worldS !== undefined) {
    return { wx: r.worldX, wy: r.worldY ?? 0, ws: r.worldS };
  }
  return { wx: roadX(r.s) + r.x, wy: roadY(r.s) + r.y, ws: r.s };
}

function isRiderOffTrack(r: RiderRenderState): boolean {
  return Boolean(r.onFoot || r.freeRoam);
}

function getRiderAirHeight(r: RiderRenderState): number {
  if (r.onFoot && r.footWx !== undefined && r.footWs !== undefined) {
    return Math.max(0, (r.footWy ?? 0) - openWorldGroundY(r.footWx, r.footWs));
  }
  if (r.freeRoam && r.worldX !== undefined && r.worldS !== undefined) {
    return Math.max(0, (r.worldY ?? 0) - openWorldGroundY(r.worldX, r.worldS));
  }
  return Math.max(0, r.y);
}

function worldDist2D(wx1: number, ws1: number, wx2: number, ws2: number): number {
  return Math.hypot(wx1 - wx2, signedTrackDelta(ws1, ws2));
}

function addHeldItem(rider: RiderRenderState, item: ItemType, maxSlots = MAX_HELD_ITEMS): void {
  const list = rider.heldItems ?? (rider.heldItems = []);
  if (list.length === 0) {
    list.push({ type: item, ttl: MULTI_ITEM_TTL });
  } else if (list.length === 1 && maxSlots > 1) {
    // Transitioning 1 -> 2: existing single item starts fresh at 30s alongside the new item
    list[0].ttl = MULTI_ITEM_TTL;
    list.push({ type: item, ttl: MULTI_ITEM_TTL });
  } else if (list.length < maxSlots) {
    list.push({ type: item, ttl: MULTI_ITEM_TTL });
  } else {
    // Already at cap: replace oldest slot [0] in-place with fresh 30s TTL
    list[0].type = item;
    list[0].ttl = MULTI_ITEM_TTL;
  }
  rider.heldItem = list.length > 0 ? list[0].type : null;
}

function consumeHeldItemAt(rider: RiderRenderState, slotIndex: number): ItemType | null {
  const list = rider.heldItems;
  if (!list || slotIndex < 0 || slotIndex >= list.length) {
    if (slotIndex === 0 && rider.heldItem) {
      const legacy = rider.heldItem;
      rider.heldItem = null;
      return legacy;
    }
    return null;
  }
  const item = list[slotIndex].type;
  list.splice(slotIndex, 1);
  if (list.length === 1) {
    // Single item safe again (never expires)
    list[0].ttl = MULTI_ITEM_TTL;
  }
  rider.heldItem = list.length > 0 ? list[0].type : null;
  return item;
}

function tickHeldItemsTtl(rider: RiderRenderState, dt: number): void {
  const list = rider.heldItems;
  if (!list || list.length === 0) {
    rider.heldItem = null;
    return;
  }
  if (list.length === 1) {
    list[0].ttl = MULTI_ITEM_TTL;
    rider.heldItem = list[0].type;
    return;
  }
  for (let i = list.length - 1; i >= 0; i--) {
    list[i].ttl -= dt;
    if (list[i].ttl <= 0) {
      list.splice(i, 1);
    }
  }
  if (list.length === 1) {
    list[0].ttl = MULTI_ITEM_TTL;
  }
  rider.heldItem = list.length > 0 ? list[0].type : null;
}

export class ItemSystem {
  private readonly collectedSlots = new Map<number, number>();
  private readonly crates: RoadCrateVisual[] = [];
  private readonly cratePool: RoadCrateVisual[] = [];
  private readonly rockets: RocketVisual[] = [];
  private readonly jets: JetVisual[] = [];
  private readonly bombs: BombVisual[] = [];
  private readonly interceptors: InterceptorVisual[] = [];
  private readonly hazards: HazardVisual[] = [];
  private readonly sniperLaser: SniperLaserVisual = {
    active: false,
    fromS: 0,
    fromX: 0,
    fromY: 1.2,
    toS: 0,
    toX: 0,
    toY: 1.2,
    progress: 0,
  };

  readonly visuals: ItemVisuals;

  // Local sniper targeting state
  private sniperPhase: 'idle' | 'selecting' | 'aiming' | 'fired' = 'idle';
  private sniperSlotIndex = 0;
  private sniperExternalCharge = false;
  private sniperTargetId: string | null = null;
  private sniperTargetName = '';
  private sniperTimer = 0;
  private sniperResult: 'HIT' | 'DODGED' | 'MISS' | undefined;
  private readonly sniperHudState: SniperHudState = {
    phase: 'selecting',
    targetId: null,
    targetName: '',
    progress: 0,
    lockQuality: 0,
  };
  private readonly sniperCandidates: SniperCandidate[] = [];

  // Incoming sniper lock warning on local player + bot sniper execution
  private incomingLockTimer = 0;
  private incomingLockFrom: string | null = null;
  private remoteLaserTimer = 0;
  private remoteLaserFromId: string | null = null;
  private remoteLaserToId: string | null = null;

  private readonly botItemCooldowns = new Map<string, number>();
  private readonly botSniper = {
    active: false,
    botId: '',
    botName: '',
    targetId: '',
    targetName: '',
    timer: 0,
  };

  private timeSec = 0;
  private smokeAccum = 0;
  private magnetTruckCooldown = 0;
  private policeTruckCooldown = 0;
  private latestTraffic: TrafficCar[] = [];

  constructor() {
    for (let i = 0; i < 16; i++) {
      this.cratePool.push({ slot: 0, s: 0, x: 0 });
    }
    for (let i = 0; i < MAX_ROCKETS; i++) {
      this.rockets.push({
        active: false,
        ownerId: '',
        ownerName: '',
        isBotOwner: false,
        targetId: null,
        s: 0,
        x: 0,
        y: 0.9,
        speed: 115,
        life: 0,
        vx: 0,
        vs: 115,
        freeFlight: false,
      });
    }
    for (let i = 0; i < MAX_JETS; i++) {
      this.jets.push({
        active: false,
        ownerId: '',
        ownerName: '',
        isBotOwner: false,
        s: 0,
        x: 0,
        y: 15,
        speed: 120,
        life: 0,
        dropsLeft: 0,
        dropTimer: 0,
        openWorld: false,
        centerX: 0,
      });
    }
    for (let i = 0; i < MAX_BOMBS; i++) {
      this.bombs.push({
        active: false,
        ownerId: '',
        ownerName: '',
        isBotOwner: false,
        s: 0,
        x: 0,
        y: 14,
        vy: -16,
        fuse: 0,
        maxFuse: 0.85,
      });
    }
    for (let i = 0; i < MAX_INTERCEPTORS; i++) {
      this.interceptors.push({
        active: false,
        ownerId: '',
        ownerName: '',
        isBotOwner: false,
        targetId: null,
        s: 0,
        x: 0,
        speed: 55,
        life: 0,
        sirenTimer: 0,
        hasInterceptedLocal: false,
      });
    }
    for (let i = 0; i < MAX_HAZARDS; i++) {
      this.hazards.push({
        active: false,
        kind: 'banana',
        ownerId: '',
        ownerName: '',
        isBotOwner: false,
        s: 0,
        x: 0,
        life: 0,
        armDelay: 0,
      });
    }

    this.visuals = {
      crates: this.crates,
      rockets: this.rockets,
      jets: this.jets,
      bombs: this.bombs,
      interceptors: this.interceptors,
      hazards: this.hazards,
      sniperLaser: this.sniperLaser,
    };
  }

  /**
   * Clears all active room-scoped projectiles, hazards, jets, interceptors & sniper locks cleanly.
   */
  resetActiveEffects(): void {
    this.collectedSlots.clear();
    this.botItemCooldowns.clear();
    for (let i = 0; i < this.rockets.length; i++) this.rockets[i].active = false;
    for (let i = 0; i < this.jets.length; i++) this.jets[i].active = false;
    for (let i = 0; i < this.bombs.length; i++) this.bombs[i].active = false;
    for (let i = 0; i < this.interceptors.length; i++) this.interceptors[i].active = false;
    for (let i = 0; i < this.hazards.length; i++) this.hazards[i].active = false;
    this.sniperLaser.active = false;
    this.sniperPhase = 'idle';
    this.sniperExternalCharge = false;
    this.sniperTargetId = null;
    this.sniperTargetName = '';
    this.sniperTimer = 0;
    this.sniperResult = undefined;
    this.incomingLockTimer = 0;
    this.incomingLockFrom = null;
    this.remoteLaserTimer = 0;
    this.remoteLaserFromId = null;
    this.remoteLaserToId = null;
    this.botSniper.active = false;
  }

  clearPoliceCounterTargets(): void {
    for (const cop of this.interceptors) cop.hasInterceptedLocal = false;
  }

  findPoliceCounter(
    local: RiderRenderState,
    reach: number,
    side: CounterSide = 0,
    footAim?: FootCounterAim
  ): InterceptorVisual | null {
    if (!canCounterPolice(local)) return null;
    let best: InterceptorVisual | null = null;
    let bestDistance = Infinity;
    for (const cop of this.interceptors) {
      if (!cop.active || !cop.hasInterceptedLocal || cop.targetId !== local.id || cop.ownerId === local.id) continue;
      const distance = patrolMeleeDistanceSq(local, cop, reach, side, footAim);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = cop;
      }
    }
    return best;
  }

  counterPolice(
    local: RiderRenderState,
    reach: number,
    side: CounterSide,
    footAim?: FootCounterAim
  ): PatrolPose | null {
    const cop = this.findPoliceCounter(local, reach, side, footAim);
    if (cop) cop.active = false;
    return cop;
  }

  isSniperSelecting(): boolean {
    return this.sniperPhase === 'selecting';
  }

  getSniperHudState(): SniperHudState | null {
    if (this.sniperPhase === 'idle') return null;
    this.sniperHudState.phase = this.sniperPhase;
    this.sniperHudState.targetId = this.sniperTargetId;
    this.sniperHudState.targetName = this.sniperTargetName;
    this.sniperHudState.progress =
      this.sniperPhase === 'aiming'
        ? clamp(this.sniperTimer / SNIPER_AIM_SEC, 0, 1)
        : this.sniperPhase === 'fired'
          ? 1
          : 0;
    this.sniperHudState.result = this.sniperResult;
    return this.sniperHudState;
  }

  getSniperCandidates(): SniperCandidate[] {
    return this.sniperCandidates;
  }

  cancelSniper(): void {
    if (this.sniperPhase === 'selecting') {
      this.sniperPhase = 'idle';
      this.sniperExternalCharge = false;
      this.sniperTargetId = null;
      this.sniperTargetName = '';
      this.sniperResult = undefined;
    }
  }

  selectSniperTargetByIndex(index: number, local: RiderRenderState, rivals: RiderRenderState[], cb: ItemCallbacks): boolean {
    if (this.sniperPhase !== 'selecting') return false;
    if (index < 0 || index >= this.sniperCandidates.length) return false;
    return this.selectSniperTarget(this.sniperCandidates[index].id, local, rivals, cb);
  }

  selectSniperTarget(
    targetId: string,
    local: RiderRenderState,
    rivals: RiderRenderState[],
    cb: ItemCallbacks
  ): boolean {
    const list = local.heldItems;
    let slotIdx = -1;
    if (list && list[this.sniperSlotIndex]?.type === 'sniper') {
      slotIdx = this.sniperSlotIndex;
    } else if (list) {
      for (let i = 0; i < list.length; i++) {
        if (list[i].type === 'sniper') {
          slotIdx = i;
          break;
        }
      }
    } else if (local.heldItem === 'sniper') {
      slotIdx = 0;
    }
    if (slotIdx < 0 && !this.sniperExternalCharge) return false;

    const isTruckTarget = targetId.startsWith('truck-');
    const truckId = isTruckTarget ? Number.parseInt(targetId.slice(6), 10) : -1;
    const truckCar = isTruckTarget ? this.findTrafficById(truckId, this.latestTraffic) : null;
    const target = isTruckTarget ? null : this.findRiderById(targetId, rivals);
    if (!target && !truckCar) return false;
    if (target && target.id === local.id) return false;

    const targetName = truckCar ? cargoTruckLabel() : target!.name;
    const lp = getRiderWorldPos(local);
    const localRelX = lp.wx - roadX(lp.ws);

    // Consume sniper rifle from its exact inventory slot (or external bag charge) and begin 1.15s scope lock
    if (slotIdx >= 0) {
      consumeHeldItemAt(local, slotIdx);
    }
    this.sniperExternalCharge = false;
    this.sniperPhase = 'aiming';
    this.sniperTargetId = targetId;
    this.sniperTargetName = targetName;
    this.sniperTimer = 0;
    this.sniperResult = undefined;
    this.sniperHudState.lockQuality = 0.85;

    cb.onSfx('sniperLock');
    cb.onPublishNetEvent({
      t: 'item_use',
      item: 'sniper',
      to: target?.id,
      toName: targetName,
      s: lp.ws,
      x: localRelX,
    });
    cb.onBroadcast(
      t('itemUseTargetFeed', { from: local.name, to: targetName, item: itemName('sniper') }),
      'cyan',
      'item_sniper'
    );
    return true;
  }

  useHeldItem(
    local: RiderRenderState,
    rivals: RiderRenderState[],
    cb: ItemCallbacks,
    slotIndex = 0
  ): boolean {
    if (local.crashed) return false;

    const list = local.heldItems;
    const clampedIdx = list && slotIndex >= 0 && slotIndex < list.length ? slotIndex : 0;
    const item: ItemType | null = list ? (list[clampedIdx]?.type ?? null) : local.heldItem;
    if (!item) return false;

    // Pressing R again on the active sniper slot while selector is open auto-targets closest rival!
    if (this.sniperPhase === 'selecting') {
      if (item === 'sniper' && clampedIdx === this.sniperSlotIndex) {
        this.refreshSniperCandidates(local, rivals);
        if (this.sniperCandidates.length > 0) {
          return this.selectSniperTarget(this.sniperCandidates[0].id, local, rivals, cb);
        }
        this.cancelSniper();
        cb.onToast(t('noTarget'), 'gold', 'warning');
        return false;
      }
      // Clicking another non-sniper slot cancels sniper selection and fires that slot immediately
      this.cancelSniper();
    }

    if (item === 'sniper') {
      this.refreshSniperCandidates(local, rivals);
      if (this.sniperCandidates.length === 0) {
        cb.onToast(t('noTarget'), 'gold', 'warning');
        return false;
      }
      this.sniperSlotIndex = clampedIdx;
      // Preserve sniper charge when triggered from Item Bag while on foot (temporary shooter snapshot)
      this.sniperExternalCharge = Boolean(local.onFoot);
      this.sniperPhase = 'selecting';
      this.sniperTargetId = null;
      this.sniperTargetName = '';
      this.sniperResult = undefined;
      cb.onSfx('sniperLock');
      return true;
    }

    // Consume non-sniper item from requested slot
    consumeHeldItemAt(local, clampedIdx);
    const label = itemName(item);
    const icon = ITEM_ICON_MAP[item];
    const lp = getRiderWorldPos(local);
    const localRelX = lp.wx - roadX(lp.ws);
    const localRelY = lp.wy - roadY(lp.ws);
    const offTrack = isRiderOffTrack(local);
    const localYaw = local.onFoot ? (local.footYaw ?? local.heading ?? 0) : (local.heading ?? 0);
    const seed = (Math.floor(this.timeSec * 1000) ^ (Math.floor(lp.ws) * 31)) & 0xffff;

    switch (item) {
      case 'rpg': {
        const target = offTrack
          ? (this.findNearestRivalInHeading(local, rivals, 165) ?? this.findNearestRival(local, rivals, 165))
          : this.findNearestRivalAhead(local, rivals, 165);

        let spawnS = lp.ws + 2.0;
        let spawnX = localRelX;
        let spawnY = Math.max(0.95, localRelY + 0.95);
        let vx = 0;
        let vs = 115;
        let freeFlight = false;

        if (offTrack || (target && isRiderOffTrack(target))) {
          let dirX = -Math.sin(localYaw);
          let dirS = Math.cos(localYaw);
          if (target) {
            const tp = getRiderWorldPos(target);
            const dx = tp.wx - lp.wx;
            const ds = signedTrackDelta(tp.ws, lp.ws);
            const len = Math.hypot(dx, ds);
            if (len > 0.05) {
              dirX = dx / len;
              dirS = ds / len;
            }
          }
          const spd = 92;
          const spawnWx = lp.wx + dirX * 1.8;
          spawnS = lp.ws + dirS * 1.8;
          spawnX = spawnWx - roadX(spawnS);
          vx = dirX * spd;
          vs = dirS * spd;
          freeFlight = true;
        }

        this.spawnRocket(
          local.id,
          local.name,
          false,
          target ? target.id : null,
          spawnS,
          spawnX,
          spawnY,
          vx,
          vs,
          freeFlight
        );
        cb.onSfx('boost');
        cb.onShake(0.24, 0.18);
        cb.onPublishNetEvent({
          t: 'item_use',
          item: 'rpg',
          to: target?.id,
          toName: target?.name,
          s: lp.ws,
          x: localRelX,
          seed,
        });
        cb.onBroadcast(
          target
            ? t('itemUseTargetFeed', { from: local.name, to: target.name, item: label })
            : t('itemUseFireFeed', { from: local.name, item: label }),
          'red',
          icon
        );
        return true;
      }
      case 'airstrike': {
        let jetStartS = lp.ws - 22;
        let jetX = localRelX;
        let openWorldStrike = offTrack;
        if (offTrack) {
          const strikeTarget = this.findNearestRival(local, rivals, 130);
          const centerWx = strikeTarget
            ? getRiderWorldPos(strikeTarget).wx
            : lp.wx - Math.sin(localYaw) * 20;
          const centerWs = strikeTarget
            ? getRiderWorldPos(strikeTarget).ws
            : lp.ws + Math.cos(localYaw) * 20;
          jetStartS = centerWs - 50;
          jetX = centerWx - roadX(centerWs);
          openWorldStrike = true;
        }
        this.spawnBomberJet(local.id, local.name, false, jetStartS, jetX, openWorldStrike);
        cb.onSfx('jet');
        cb.onShake(0.28, 0.35);
        cb.onPublishNetEvent({
          t: 'item_use',
          item: 'airstrike',
          s: openWorldStrike ? jetStartS + 50 : lp.ws,
          x: jetX,
          seed,
        });
        cb.onBroadcast(t('itemUseCallFeed', { from: local.name, item: label }), 'red', icon);
        return true;
      }
      case 'police': {
        const target =
          (offTrack ? this.findNearestRival(local, rivals, 170) : this.findNearestRivalAhead(local, rivals, 170)) ??
          this.findNearestRival(local, rivals, 170);
        let spawnS = lp.ws + 14;
        let spawnX = localRelX;
        if (target) {
          const tp = getRiderWorldPos(target);
          const tRelX = tp.wx - roadX(tp.ws);
          spawnS = tp.ws - 18;
          spawnX = isRiderOffTrack(target)
            ? tRelX + (tRelX >= 0 ? -2.6 : 2.6)
            : clamp(tRelX + (tRelX >= 0 ? -2.2 : 2.2), -ROAD_HALF_WIDTH + 1.2, ROAD_HALF_WIDTH - 1.2);
        }
        this.spawnInterceptor(local.id, local.name, false, target ? target.id : null, spawnS, spawnX);
        cb.onSfx('siren');
        cb.onPublishNetEvent({
          t: 'item_use',
          item: 'police',
          to: target?.id,
          toName: target?.name,
          s: spawnS,
          x: spawnX,
        });
        cb.onBroadcast(
          target
            ? t('itemUseTargetFeed', { from: local.name, to: target.name, item: label })
            : t('itemUseCallFeed', { from: local.name, item: label }),
          'cyan',
          icon
        );
        return true;
      }
      case 'turbo': {
        cb.onLocalActivateTurbo(3.5);
        cb.onSfx('boost');
        cb.onShake(0.3, 0.28);
        cb.onPopup('BOOST', lp.ws + 1.5, localRelX, Math.max(1.6, localRelY + 1.6));
        cb.onPublishNetEvent({
          t: 'item_use',
          item: 'turbo',
          s: lp.ws,
          x: localRelX,
        });
        cb.onBroadcast(t('itemUseSelfFeed', { from: local.name, item: label }), 'gold', icon);
        return true;
      }
      case 'magnet': {
        cb.onLocalActivateMagnet(5.0);
        cb.onSfx('pickup');
        cb.onPublishNetEvent({
          t: 'item_use',
          item: 'magnet',
          s: lp.ws,
          x: localRelX,
        });
        cb.onBroadcast(t('itemUseSelfFeed', { from: local.name, item: label }), 'cyan', icon);
        return true;
      }
      case 'trap': {
        const dropS = offTrack ? lp.ws - Math.cos(localYaw) * 2.2 : Math.max(0, lp.ws - 2.4);
        const dropWx = offTrack ? lp.wx + Math.sin(localYaw) * 2.2 : lp.wx;
        const dropX = dropWx - roadX(dropS);
        this.spawnHazard('trap', local.id, local.name, false, dropS, dropX, offTrack);
        cb.onSfx('pickup');
        cb.onPublishNetEvent({
          t: 'item_use',
          item: 'trap',
          s: dropS,
          x: dropX,
        });
        cb.onBroadcast(t('itemUseDeployFeed', { from: local.name, item: label }), 'gold', icon);
        return true;
      }
      case 'banana': {
        const dropS = offTrack ? lp.ws - Math.cos(localYaw) * 2.2 : Math.max(0, lp.ws - 2.4);
        const dropWx = offTrack ? lp.wx + Math.sin(localYaw) * 2.2 : lp.wx;
        const dropX = dropWx - roadX(dropS);
        this.spawnHazard('banana', local.id, local.name, false, dropS, dropX, offTrack);
        cb.onSfx('bananaSlip');
        cb.onPublishNetEvent({
          t: 'item_use',
          item: 'banana',
          s: dropS,
          x: dropX,
        });
        cb.onBroadcast(t('itemUseDropFeed', { from: local.name, item: label }), 'gold', icon);
        return true;
      }
    }
  }

  handleNetEvent(
    ev: ItemNetEvent,
    local: RiderRenderState,
    cb: ItemCallbacks
  ): void {
    const spec = ITEM_BY_ID[ev.item];
    if (!spec) return;
    const label = itemName(ev.item);
    const icon = ITEM_ICON_MAP[ev.item];

    if (ev.t === 'item_pick') {
      cb.onBroadcast(t('itemPickFeed', { from: ev.fromName, item: label }), 'green', 'crate');
      return;
    }

    if (ev.t === 'item_use') {
      cb.onBroadcast(
        ev.toName
          ? t('itemUseTargetFeed', { from: ev.fromName, to: ev.toName, item: label })
          : t('itemUseSelfFeed', { from: ev.fromName, item: label }),
        ev.item === 'rpg' || ev.item === 'airstrike' ? 'red' : 'cyan',
        icon
      );

      const lp = getRiderWorldPos(local);
      const evWx = roadX(ev.s) + ev.x;
      const evOffTrack = Math.abs(ev.x) > ROAD_HALF_WIDTH;

      switch (ev.item) {
        case 'rpg':
          this.spawnRocket(
            ev.from,
            ev.fromName,
            false,
            ev.to ?? null,
            evOffTrack ? ev.s : ev.s + 2.0,
            ev.x,
            0.95,
            0,
            evOffTrack ? 92 : 115,
            evOffTrack
          );
          break;
        case 'airstrike':
          this.spawnBomberJet(
            ev.from,
            ev.fromName,
            false,
            evOffTrack ? ev.s - 50 : ev.s - 22,
            ev.x,
            evOffTrack
          );
          if (worldDist2D(evWx, ev.s, lp.wx, lp.ws) < 190) cb.onSfx('jet');
          break;
        case 'sniper':
          this.remoteLaserFromId = ev.from;
          this.remoteLaserToId = ev.to ?? null;
          this.remoteLaserTimer = SNIPER_AIM_SEC;
          if (ev.to === local.id) {
            this.incomingLockFrom = ev.fromName;
            this.incomingLockTimer = SNIPER_AIM_SEC + 0.25;
            local.incomingLockName = ev.fromName;
            cb.onSfx('sniperLock');
          }
          break;
        case 'police':
          this.spawnInterceptor(ev.from, ev.fromName, false, ev.to ?? null, ev.s, ev.x);
          if (ev.to === local.id || worldDist2D(evWx, ev.s, lp.wx, lp.ws) < 120) {
            cb.onSfx('siren');
          }
          break;
        case 'trap':
          this.spawnHazard('trap', ev.from, ev.fromName, false, ev.s, ev.x, evOffTrack);
          break;
        case 'banana':
          this.spawnHazard('banana', ev.from, ev.fromName, false, ev.s, ev.x, evOffTrack);
          break;
      }
      return;
    }

    if (ev.t === 'item_hit') {
      const targetLabel = ev.toName ?? (ev.to === local.id ? local.name : rivalFallbackLabel());
      if (ev.item === 'sniper') {
        cb.onBroadcast(t('sniperKoFeed', { from: ev.fromName, to: targetLabel }), 'red', 'item_sniper');
      } else {
        cb.onBroadcast(
          t('itemHitFeed', { from: ev.fromName, item: label, to: targetLabel }),
          ev.item === 'banana' ? 'gold' : 'red',
          ev.item === 'rpg' ? 'blast' : icon
        );
      }

      if (ev.to === local.id) {
        if (ev.item === 'sniper') {
          this.incomingLockTimer = 0;
          this.incomingLockFrom = null;
          local.incomingLockName = null;
          cb.onSfx('sniperShot');
          cb.onLocalDamage(
            ev.dmg ?? 75,
            ev.knockX ?? 12,
            true,
            `${ev.fromName} ${label}`,
            'SNIPED',
            'item_sniper'
          );
        } else if (ev.item === 'banana') {
          cb.onSfx('bananaSlip');
          cb.onLocalSpinOut(1.3, ev.dmg ?? 22, `${ev.fromName} ${label}`);
        } else {
          cb.onSfx('explosion');
          cb.onLocalDamage(
            ev.dmg ?? 55,
            ev.knockX ?? 14,
            ev.ko ?? true,
            `${ev.fromName} ${label}`,
            ev.item === 'trap' ? 'KO' : 'BOOM',
            ev.item === 'rpg' ? 'blast' : icon
          );
        }
      }
      return;
    }

    if (ev.t === 'item_miss') {
      const targetLabel = ev.toName ?? (ev.to === local.id ? local.name : rivalFallbackLabel());
      cb.onBroadcast(t('sniperDodgeFeed', { to: targetLabel, from: ev.fromName }), 'green', 'bolt');
      if (ev.to === local.id) {
        this.incomingLockTimer = 0;
        this.incomingLockFrom = null;
        local.incomingLockName = null;
        const lp = getRiderWorldPos(local);
        cb.onSfx('sniperShot');
        cb.onPopup('DODGED', lp.ws, lp.wx - roadX(lp.ws), Math.max(1.7, lp.wy - roadY(lp.ws) + 1.7));
        cb.onToast(t('sniperDodged'), 'cyan', 'bolt');
      }
    }
  }

  update(
    dt: number,
    local: RiderRenderState,
    rivals: RiderRenderState[],
    allRiders: RiderRenderState[],
    cb: ItemCallbacks,
    traffic: TrafficCar[] = []
  ): void {
    const step = dt > 0.05 ? 0.05 : dt < 0 ? 0 : dt;
    this.timeSec += step;
    this.smokeAccum += step;
    this.latestTraffic = traffic;
    if (this.magnetTruckCooldown > 0) this.magnetTruckCooldown = Math.max(0, this.magnetTruckCooldown - step);
    if (this.policeTruckCooldown > 0) this.policeTruckCooldown = Math.max(0, this.policeTruckCooldown - step);

    // 0. Multi-item 30s TTL countdown (single item never expires; >=2 items count down 30s)
    tickHeldItemsTtl(local, step);

    // 1. Incoming sniper warning timer
    if (this.incomingLockTimer > 0) {
      this.incomingLockTimer = Math.max(0, this.incomingLockTimer - step);
      local.incomingLockName = this.incomingLockTimer > 0 ? this.incomingLockFrom : null;
    } else {
      local.incomingLockName = null;
    }

    // 2. Deterministic road '?' crates & pickup for BOTH local player AND AI bots (+ magnet vacuum!)
    this.updateCrates(local, rivals, cb);

    // 3. AI bot tactical item usage + bot sniper execution
    this.updateBotItems(step, local, rivals, allRiders, cb);

    // 4. Magnet rival lateral pull + tug nearby cargo trucks sideways with sparks!
    if (local.magnetTimer > 0 && !local.crashed) {
      const lp = getRiderWorldPos(local);
      const closest = this.findNearestRival(local, rivals, 26);
      if (closest && !closest.crashed) {
        const cp = getRiderWorldPos(closest);
        const dx = lp.wx - cp.wx;
        if (Math.abs(dx) > 1.35) {
          const pullDir = dx > 0 ? 1 : -1;
          if (closest.isBot) {
            closest.vx = clamp(closest.vx + pullDir * 14.0 * step, -14, 14);
          }
        }
      }
      if (this.magnetTruckCooldown <= 0) {
        for (let i = 0; i < traffic.length; i++) {
          const car = traffic[i];
          if (car.type !== 4) continue;
          const carWx = roadX(car.s) + car.x + car.bumpOffset;
          if (Math.abs(signedTrackDelta(car.s, lp.ws)) < 16 && Math.abs(carWx - lp.wx) < 9) {
            const pullDir = lp.wx >= carWx ? 1 : -1;
            cb.onAffectTraffic?.(car, 'magnet', pullDir);
            cb.onParticles('spark', car.s, car.x + car.bumpOffset, 1.0, car.speed * 0.4);
            this.magnetTruckCooldown = 0.65;
            break;
          }
        }
      }
    }

    // 5. Local sniper selector / aiming / fair judgment
    this.updateLocalSniper(step, local, rivals, cb);

    // 6. Remote or Bot sniper laser visualization
    if (this.sniperPhase !== 'aiming') {
      if (this.botSniper.active) {
        const shooter = this.findRiderById(this.botSniper.botId, allRiders);
        const target = this.findRiderById(this.botSniper.targetId, allRiders);
        if (shooter && target) {
          const sp = getRiderWorldPos(shooter);
          const tp = getRiderWorldPos(target);
          this.sniperLaser.active = true;
          this.sniperLaser.fromS = sp.ws;
          this.sniperLaser.fromX = sp.wx - roadX(sp.ws);
          this.sniperLaser.fromY = sp.wy - roadY(sp.ws) + 1.35;
          this.sniperLaser.toS = tp.ws;
          this.sniperLaser.toX = tp.wx - roadX(tp.ws);
          this.sniperLaser.toY = tp.wy - roadY(tp.ws) + 1.15;
          this.sniperLaser.progress = clamp(this.botSniper.timer / BOT_SNIPER_AIM_SEC, 0, 1);
        } else {
          this.sniperLaser.active = false;
        }
      } else if (this.remoteLaserTimer > 0) {
        this.remoteLaserTimer = Math.max(0, this.remoteLaserTimer - step);
        const shooter = this.remoteLaserFromId ? this.findRiderById(this.remoteLaserFromId, allRiders) : null;
        const target = this.remoteLaserToId ? this.findRiderById(this.remoteLaserToId, allRiders) : null;
        if (shooter && target && this.remoteLaserTimer > 0) {
          const sp = getRiderWorldPos(shooter);
          const tp = getRiderWorldPos(target);
          this.sniperLaser.active = true;
          this.sniperLaser.fromS = sp.ws;
          this.sniperLaser.fromX = sp.wx - roadX(sp.ws);
          this.sniperLaser.fromY = sp.wy - roadY(sp.ws) + 1.35;
          this.sniperLaser.toS = tp.ws;
          this.sniperLaser.toX = tp.wx - roadX(tp.ws);
          this.sniperLaser.toY = tp.wy - roadY(tp.ws) + 1.15;
          this.sniperLaser.progress = 1 - this.remoteLaserTimer / SNIPER_AIM_SEC;
        } else {
          this.sniperLaser.active = false;
        }
      } else {
        this.sniperLaser.active = false;
      }
    }

    // 7. Active projectiles, bomber jets, bombs, police interceptors & road hazards (all affect cargo trucks!)
    this.updateRockets(step, local, rivals, traffic, cb);
    this.updateJetsAndBombs(step, local, rivals, traffic, cb);
    this.updateInterceptors(step, local, rivals, allRiders, traffic, cb);
    this.updateHazards(step, local, rivals, traffic, cb);
  }

  private updateCrates(
    local: RiderRenderState,
    rivals: RiderRenderState[],
    cb: ItemCallbacks
  ): void {
    // Expire old crate pickup cooldowns
    if (this.collectedSlots.size > 0) {
      for (const [slot, expiresAt] of this.collectedSlots) {
        if (this.timeSec >= expiresAt) {
          this.collectedSlots.delete(slot);
        }
      }
    }

    this.crates.length = 0;
    const lp = getRiderWorldPos(local);
    const minSlot = Math.max(1, Math.floor((lp.ws - 18) / CRATE_SPACING));
    const maxSlot = Math.floor((lp.ws + 260) / CRATE_SPACING);
    let poolIdx = 0;

    for (let slot = minSlot; slot <= maxSlot && poolIdx < this.cratePool.length; slot++) {
      const wSlot = ((slot % CRATE_SLOTS_PER_LAP) + CRATE_SLOTS_PER_LAP) % CRATE_SLOTS_PER_LAP;
      if (this.collectedSlots.has(wSlot)) continue;
      const laneIdx = Math.floor(hash1(wSlot * 6151 + 29) * 4);
      const crateS = slot * CRATE_SPACING + 22.0;
      const crateX = LANE_CENTERS[laneIdx];
      const crateWx = roadX(crateS) + crateX;

      // 1. Local player pickup check (Magnet widens lateral capture across all 4 lanes!)
      const latReach = local.magnetTimer > 0 ? 12.5 : 1.75;
      const lonReach = local.magnetTimer > 0 ? 7.0 : 2.6;
      if (
        !local.crashed &&
        Math.abs(signedTrackDelta(crateS, lp.ws)) < lonReach &&
        Math.abs(lp.wx - crateWx) < latReach
      ) {
        this.collectedSlots.set(wSlot, this.timeSec + CRATE_COOLDOWN_SEC);
        const pickIdx = Math.floor(Math.random() * ITEMS.length);
        const spec = ITEMS[pickIdx];
        addHeldItem(local, spec.id, MAX_HELD_ITEMS);
        const pickedLabel = itemName(spec.id);
        cb.onSfx('pickup');
        cb.onParticles('nitro', crateS, crateX, 1.0, local.speed * 0.4);
        if (cb.onPickup) cb.onPickup(pickedLabel, ITEM_ICON_MAP[spec.id]);
        else cb.onToast(pickedLabel, 'gold', ITEM_ICON_MAP[spec.id]);
        cb.onBroadcast(t('itemPickFeed', { from: local.name, item: pickedLabel }), 'green', 'crate');
        cb.onPublishNetEvent({
          t: 'item_pick',
          item: spec.id,
          s: crateS,
          x: crateX,
        });
        continue;
      }

      // 2. AI Bot pickup check (capped at 2 items & ~45% pickup rate per pass so bots don't spam!)
      let pickedByBot = false;
      for (let b = 0; b < rivals.length; b++) {
        const bot = rivals[b];
        if (!bot.isBot || bot.crashed) continue;
        if ((bot.heldItems?.length ?? 0) >= BOT_MAX_HELD_ITEMS) continue;
        const botLat = bot.magnetTimer > 0 ? 6.5 : 1.45;
        const botLon = bot.magnetTimer > 0 ? 4.0 : 2.1;
        if (
          Math.abs(signedTrackDelta(crateS, bot.s)) < botLon &&
          Math.abs(bot.x - crateX) < botLat
        ) {
          const passBucket = Math.floor(this.timeSec / 12);
          const pickRoll = hash1(Math.imul(wSlot, 131) ^ Math.imul(b + 1, 977) ^ Math.imul(passBucket, 37));
          if (pickRoll >= 0.45) continue;

          this.collectedSlots.set(wSlot, this.timeSec + BOT_CRATE_COOLDOWN_SEC);
          const pickIdx = Math.floor(Math.random() * ITEMS.length);
          const spec = ITEMS[pickIdx];
          addHeldItem(bot, spec.id, BOT_MAX_HELD_ITEMS);
          if (!this.botItemCooldowns.has(bot.id)) {
            this.botItemCooldowns.set(bot.id, 4.0 + Math.random() * 4.0);
          }
          if (Math.abs(signedTrackDelta(crateS, local.s)) < 95) {
            cb.onParticles('nitro', crateS, crateX, 1.0, bot.speed * 0.35);
          }
          cb.onBroadcast(
            t('itemPickFeed', { from: bot.name, item: itemName(spec.id) }),
            'green',
            'crate'
          );
          pickedByBot = true;
          break;
        }
      }
      if (pickedByBot) continue;

      const vis = this.cratePool[poolIdx++];
      vis.slot = wSlot;
      vis.s = crateS;
      vis.x = crateX;
      this.crates.push(vis);
    }
  }

  private updateBotItems(
    dt: number,
    local: RiderRenderState,
    rivals: RiderRenderState[],
    allRiders: RiderRenderState[],
    cb: ItemCallbacks
  ): void {
    // Tick active bot sniper lock-on & fair dodge judgment
    if (this.botSniper.active) {
      this.botSniper.timer += dt;
      const shooter = this.findRiderById(this.botSniper.botId, allRiders);
      const target = this.findRiderById(this.botSniper.targetId, allRiders);

      if (!shooter || shooter.crashed) {
        this.botSniper.active = false;
        if (this.botSniper.targetId === local.id) {
          this.incomingLockTimer = 0;
          this.incomingLockFrom = null;
          local.incomingLockName = null;
        }
      } else if (this.botSniper.timer >= BOT_SNIPER_AIM_SEC) {
        this.botSniper.active = false;
        if (this.botSniper.targetId === local.id) {
          this.incomingLockTimer = 0;
          this.incomingLockFrom = null;
          local.incomingLockName = null;
        }
        cb.onSfx('sniperShot');

        const sp = getRiderWorldPos(shooter);
        const tp = target ? getRiderWorldPos(target) : null;

        if (!target || !tp || worldDist2D(tp.wx, tp.ws, sp.wx, sp.ws) > SNIPER_MAX_RANGE) {
          cb.onBroadcast(
            t('sniperDodgeFeed', { to: this.botSniper.targetName, from: this.botSniper.botName }),
            'cyan',
            'bolt'
          );
        } else if (this.isTargetEvadingSniper(shooter, target)) {
          const tRelX = tp.wx - roadX(tp.ws);
          cb.onPopup('DODGED', tp.ws, tRelX, Math.max(1.75, tp.wy - roadY(tp.ws) + 1.75));
          if (target.id === local.id) {
            cb.onToast(t('sniperDodged'), 'cyan', 'bolt');
          }
          cb.onBroadcast(
            t('sniperDodgeFeed', { to: target.name, from: this.botSniper.botName }),
            'green',
            'bolt'
          );
        } else {
          const knockX = tp.wx >= sp.wx ? 9.5 : -9.5;
          const tRelX = tp.wx - roadX(tp.ws);
          if (target.id === local.id) {
            // Softened bot sniper (~35% less damage, no instant full-HP wipeout)
            cb.onLocalDamage(
              42,
              knockX,
              false,
              `${this.botSniper.botName} ${itemName('sniper')}`,
              'SNIPED',
              'item_sniper',
              { wx: sp.wx, ws: sp.ws, isBot: true }
            );
          } else {
            cb.onPopup('SNIPED', tp.ws, tRelX, Math.max(1.85, tp.wy - roadY(tp.ws) + 1.85));
            cb.onHitRival(target, 'sniper', 60, knockX, true, false, true);
          }
          cb.onBroadcast(
            t('sniperKoFeed', { from: this.botSniper.botName, to: target.name }),
            'red',
            'item_sniper'
          );
        }
      }
    }

    // Tick multi-item TTLs & tactical firing for every active bot
    const lp = getRiderWorldPos(local);
    for (let i = 0; i < rivals.length; i++) {
      const bot = rivals[i];
      if (!bot.isBot) continue;

      tickHeldItemsTtl(bot, dt);
      if (bot.crashed) continue;

      const list = bot.heldItems;
      if (!list || list.length === 0) continue;

      let cd = (this.botItemCooldowns.get(bot.id) ?? 6.0) - dt;
      if (cd > 0) {
        this.botItemCooldowns.set(bot.id, cd);
        continue;
      }

      const bp = getRiderWorldPos(bot);
      const botDistToLocal = worldDist2D(bp.wx, bp.ws, lp.wx, lp.ws);
      // Only use items when racing within action range of local player
      if (botDistToLocal > 140) {
        this.botItemCooldowns.set(bot.id, 1.5);
        continue;
      }

      const item = list[0].type;
      const label = itemName(item);
      const icon = ITEM_ICON_MAP[item];
      let used = false;

      // Pick best opponent for this bot (prefers local player when in range, else nearest rival)
      const target = this.pickBotTarget(bot, local, allRiders);
      const tp = target ? getRiderWorldPos(target) : null;

      switch (item) {
        case 'rpg': {
          if (target && tp) {
            const ds = signedTrackDelta(tp.ws, bp.ws);
            const dist = worldDist2D(tp.wx, tp.ws, bp.wx, bp.ws);
            if (ds > -6 && dist < 115) {
              consumeHeldItemAt(bot, 0);
              this.spawnRocket(bot.id, bot.name, true, target.id, bot.s + 2.0, bot.x);
              if (botDistToLocal < 95) cb.onSfx('boost');
              cb.onBroadcast(
                t('itemUseTargetFeed', { from: bot.name, to: target.name, item: label }),
                'red',
                icon
              );
              used = true;
            }
          }
          break;
        }
        case 'airstrike': {
          consumeHeldItemAt(bot, 0);
          this.spawnBomberJet(bot.id, bot.name, true, bot.s - 22, bot.x);
          cb.onSfx('jet');
          cb.onBroadcast(t('itemUseCallFeed', { from: bot.name, item: label }), 'red', icon);
          used = true;
          break;
        }
        case 'sniper': {
          if (!this.botSniper.active && target && tp && worldDist2D(tp.wx, tp.ws, bp.wx, bp.ws) < 135) {
            consumeHeldItemAt(bot, 0);
            this.botSniper.active = true;
            this.botSniper.botId = bot.id;
            this.botSniper.botName = bot.name;
            this.botSniper.targetId = target.id;
            this.botSniper.targetName = target.name;
            this.botSniper.timer = 0;
            if (target.id === local.id) {
              this.incomingLockFrom = bot.name;
              this.incomingLockTimer = BOT_SNIPER_AIM_SEC + 0.15;
              local.incomingLockName = bot.name;
              cb.onSfx('sniperLock');
            }
            cb.onBroadcast(
              t('itemUseTargetFeed', { from: bot.name, to: target.name, item: label }),
              'cyan',
              icon
            );
            used = true;
          }
          break;
        }
        case 'police': {
          if (target && tp) {
            consumeHeldItemAt(bot, 0);
            const tRelX = tp.wx - roadX(tp.ws);
            const spawnS = tp.ws - 18;
            const spawnX = isRiderOffTrack(target)
              ? tRelX + (tRelX >= 0 ? -2.6 : 2.6)
              : clamp(
                  tRelX + (tRelX >= 0 ? -2.2 : 2.2),
                  -ROAD_HALF_WIDTH + 1.2,
                  ROAD_HALF_WIDTH - 1.2
                );
            this.spawnInterceptor(bot.id, bot.name, true, target.id, spawnS, spawnX);
            cb.onSfx('siren');
            cb.onBroadcast(
              t('itemUseTargetFeed', { from: bot.name, to: target.name, item: label }),
              'cyan',
              icon
            );
            used = true;
          }
          break;
        }
        case 'turbo': {
          consumeHeldItemAt(bot, 0);
          bot.turboShieldTimer = Math.max(bot.turboShieldTimer, 3.0);
          bot.spinOutTimer = 0;
          if (botDistToLocal < 90) cb.onSfx('boost');
          cb.onBroadcast(t('itemUseSelfFeed', { from: bot.name, item: label }), 'gold', icon);
          used = true;
          break;
        }
        case 'magnet': {
          consumeHeldItemAt(bot, 0);
          bot.magnetTimer = Math.max(bot.magnetTimer, 4.5);
          cb.onBroadcast(t('itemUseSelfFeed', { from: bot.name, item: label }), 'cyan', icon);
          used = true;
          break;
        }
        case 'trap': {
          const trailingLocal = signedTrackDelta(lp.ws, bp.ws);
          if ((trailingLocal < -2 && trailingLocal > -55 && Math.abs(lp.wx - bp.wx) < 18) || list.length >= 2) {
            consumeHeldItemAt(bot, 0);
            this.spawnHazard('trap', bot.id, bot.name, true, Math.max(0, bot.s - 2.6), bot.x);
            cb.onBroadcast(t('itemUseDeployFeed', { from: bot.name, item: label }), 'gold', icon);
            used = true;
          }
          break;
        }
        case 'banana': {
          const trailingLocal = signedTrackDelta(lp.ws, bp.ws);
          if ((trailingLocal < -2 && trailingLocal > -55 && Math.abs(lp.wx - bp.wx) < 18) || list.length >= 2) {
            consumeHeldItemAt(bot, 0);
            this.spawnHazard('banana', bot.id, bot.name, true, Math.max(0, bot.s - 2.6), bot.x);
            cb.onBroadcast(t('itemUseDropFeed', { from: bot.name, item: label }), 'gold', icon);
            used = true;
          }
          break;
        }
      }

      this.botItemCooldowns.set(bot.id, used ? 8.0 + Math.random() * 6.0 : 1.5);
    }
  }

  private pickBotTarget(
    bot: RiderRenderState,
    local: RiderRenderState,
    allRiders: RiderRenderState[]
  ): RiderRenderState | null {
    const bp = getRiderWorldPos(bot);
    const lp = getRiderWorldPos(local);
    if (!local.crashed && worldDist2D(lp.wx, lp.ws, bp.wx, bp.ws) < 135) {
      return local;
    }
    let best: RiderRenderState | null = null;
    let bestDist = Infinity;
    for (let i = 0; i < allRiders.length; i++) {
      const r = allRiders[i];
      if (r.id === bot.id || r.crashed) continue;
      const rp = getRiderWorldPos(r);
      const d = worldDist2D(rp.wx, rp.ws, bp.wx, bp.ws);
      if (d < 135 && d < bestDist) {
        bestDist = d;
        best = r;
      }
    }
    return best;
  }

  private updateLocalSniper(
    dt: number,
    local: RiderRenderState,
    rivals: RiderRenderState[],
    cb: ItemCallbacks
  ): void {
    if (this.sniperPhase === 'selecting') {
      const hasSniper =
        this.sniperExternalCharge ||
        (local.heldItems?.some((s) => s.type === 'sniper') ?? local.heldItem === 'sniper');
      if (local.crashed || !hasSniper) {
        this.sniperPhase = 'idle';
        this.sniperExternalCharge = false;
        return;
      }
      this.refreshSniperCandidates(local, rivals);
      return;
    }

    if (this.sniperPhase === 'aiming') {
      this.sniperTimer += dt;
      const lp = getRiderWorldPos(local);
      const localRelX = lp.wx - roadX(lp.ws);
      const localRelY = lp.wy - roadY(lp.ws);

      const isTruckTarget = Boolean(this.sniperTargetId?.startsWith('truck-'));
      const truckCar =
        isTruckTarget && this.sniperTargetId
          ? this.findTrafficById(Number.parseInt(this.sniperTargetId.slice(6), 10), this.latestTraffic)
          : null;
      const target =
        !isTruckTarget && this.sniperTargetId ? this.findRiderById(this.sniperTargetId, rivals) : null;

      if (truckCar) {
        this.sniperLaser.active = true;
        this.sniperLaser.fromS = lp.ws;
        this.sniperLaser.fromX = localRelX;
        this.sniperLaser.fromY = localRelY + 1.35;
        this.sniperLaser.toS = truckCar.s;
        this.sniperLaser.toX = truckCar.x + truckCar.bumpOffset;
        this.sniperLaser.toY = 1.4;
        this.sniperLaser.progress = clamp(this.sniperTimer / SNIPER_AIM_SEC, 0, 1);
        this.sniperHudState.lockQuality = 0.98;
      } else if (target) {
        const tp = getRiderWorldPos(target);
        this.sniperTargetName = target.name;
        this.sniperLaser.active = true;
        this.sniperLaser.fromS = lp.ws;
        this.sniperLaser.fromX = localRelX;
        this.sniperLaser.fromY = localRelY + 1.35;
        this.sniperLaser.toS = tp.ws;
        this.sniperLaser.toX = tp.wx - roadX(tp.ws);
        this.sniperLaser.toY = tp.wy - roadY(tp.ws) + 1.15;
        this.sniperLaser.progress = clamp(this.sniperTimer / SNIPER_AIM_SEC, 0, 1);

        const evading = this.isTargetEvadingSniper(local, target);
        this.sniperHudState.lockQuality = evading ? 0.25 : 0.96;
      } else {
        this.sniperLaser.active = false;
        this.sniperHudState.lockQuality = 0;
      }

      if (this.sniperTimer >= SNIPER_AIM_SEC) {
        this.sniperLaser.active = false;
        this.sniperPhase = 'fired';
        this.sniperTimer = 0;
        cb.onSfx('sniperShot');
        cb.onShake(0.32, 0.2);

        if (isTruckTarget) {
          const truckWx = truckCar ? roadX(truckCar.s) + truckCar.x + truckCar.bumpOffset : 0;
          if (truckCar && worldDist2D(truckWx, truckCar.s, lp.wx, lp.ws) <= SNIPER_MAX_RANGE) {
            this.sniperResult = 'HIT';
            cb.onPopup('SNIPED', truckCar.s, truckCar.x + truckCar.bumpOffset, 2.2);
            cb.onParticles('spark', truckCar.s, truckCar.x + truckCar.bumpOffset, 0.8, truckCar.speed * 0.4);
            cb.onAffectTraffic?.(truckCar, 'sniper', truckWx >= lp.wx ? 1 : -1);
          } else {
            this.sniperResult = 'MISS';
          }
        } else {
          const tp = target ? getRiderWorldPos(target) : null;
          if (!target || !tp || worldDist2D(tp.wx, tp.ws, lp.wx, lp.ws) > SNIPER_MAX_RANGE) {
            this.sniperResult = 'MISS';
            cb.onBroadcast(
              t('sniperDodgeFeed', { to: this.sniperTargetName || rivalFallbackLabel(), from: local.name }),
              'cyan',
              'bolt'
            );
            cb.onPublishNetEvent({
              t: 'item_miss',
              item: 'sniper',
              to: this.sniperTargetId ?? undefined,
              toName: this.sniperTargetName,
              s: lp.ws,
              x: localRelX,
            });
          } else if (this.isTargetEvadingSniper(local, target)) {
            const tRelX = tp.wx - roadX(tp.ws);
            const tRelY = tp.wy - roadY(tp.ws);
            this.sniperResult = 'DODGED';
            cb.onPopup('DODGED', tp.ws, tRelX, Math.max(1.75, tRelY + 1.75));
            cb.onBroadcast(t('sniperDodgeFeed', { to: target.name, from: local.name }), 'green', 'bolt');
            cb.onPublishNetEvent({
              t: 'item_miss',
              item: 'sniper',
              to: target.id,
              toName: target.name,
              s: tp.ws,
              x: tRelX,
            });
          } else {
            const tRelX = tp.wx - roadX(tp.ws);
            const tRelY = tp.wy - roadY(tp.ws);
            this.sniperResult = 'HIT';
            const knockX = tp.wx >= lp.wx ? 14 : -14;
            cb.onPopup('SNIPED', tp.ws, tRelX, Math.max(1.85, tRelY + 1.85));
            cb.onParticles('crash', tp.ws, tRelX, Math.max(1.0, tRelY + 1.0), target.speed * 0.35);
            cb.onHitRival(target, 'sniper', 75, knockX, true, false);
            cb.onBroadcast(t('sniperKoFeed', { from: local.name, to: target.name }), 'red', 'item_sniper');
            cb.onPublishNetEvent({
              t: 'item_hit',
              item: 'sniper',
              to: target.id,
              toName: target.name,
              s: tp.ws,
              x: tRelX,
              dmg: 75,
              knockX,
              ko: true,
            });
          }
        }
      }
      return;
    }

    if (this.sniperPhase === 'fired') {
      this.sniperTimer += dt;
      if (this.sniperTimer >= SNIPER_RESULT_SHOW_SEC) {
        this.sniperPhase = 'idle';
        this.sniperTargetId = null;
        this.sniperTargetName = '';
        this.sniperResult = undefined;
      }
    }
  }

  private isTargetEvadingSniper(shooter: RiderRenderState, target: RiderRenderState): boolean {
    if (target.crashed || target.invulnTimer > 0 || target.turboShieldTimer > 0) return true;
    const sp = getRiderWorldPos(shooter);
    const tp = getRiderWorldPos(target);
    if (worldDist2D(tp.wx, tp.ws, sp.wx, sp.ws) > SNIPER_MAX_RANGE) return true;
    if (getRiderAirHeight(target) > 0.35) return true; // Wheelie hop or on-foot jump dodge!
    if (!target.onFoot && Math.abs(target.vx) > 7.0) return true; // Hard lateral swerve dodge!
    if (target.nitroActive) return true; // Nitro burst dodge!
    return false;
  }

  private updateRockets(
    dt: number,
    local: RiderRenderState,
    rivals: RiderRenderState[],
    traffic: TrafficCar[],
    cb: ItemCallbacks
  ): void {
    const emitSmoke = this.smokeAccum >= 0.04;
    if (emitSmoke) this.smokeAccum = 0;

    const lp = getRiderWorldPos(local);

    for (let i = 0; i < this.rockets.length; i++) {
      const r = this.rockets[i];
      if (!r.active) continue;

      r.life -= dt;
      if (r.life <= 0) {
        r.active = false;
        continue;
      }

      let rWx = roadX(r.s) + r.x;

      // Homing toward target rival (full 360° open-world homing OR classic highway lateral homing)
      let guidedFreeFlight = r.freeFlight;
      if (r.targetId) {
        const tgt =
          r.targetId === local.id ? local : this.findRiderById(r.targetId, rivals);
        if (tgt && !tgt.crashed) {
          const tp = getRiderWorldPos(tgt);
          const dx = tp.wx - rWx;
          const ds = signedTrackDelta(tp.ws, r.s);
          const dist = Math.hypot(dx, ds);
          if (r.freeFlight || isRiderOffTrack(tgt) || Math.abs(r.x) > ROAD_HALF_WIDTH) {
            guidedFreeFlight = true;
            if (dist > 0.1) {
              const desiredVx = (dx / dist) * r.speed;
              const desiredVs = (ds / dist) * r.speed;
              const turn = Math.min(1, dt * 9.0);
              r.vx += (desiredVx - r.vx) * turn;
              r.vs += (desiredVs - r.vs) * turn;
            }
            const targetRelY = Math.max(0.85, tp.wy - roadY(tp.ws) + 0.95);
            r.y += (targetRelY - r.y) * Math.min(1, dt * 6.0);
          } else if (ds > -3) {
            const targetRelX = tp.wx - roadX(r.s);
            r.x += clamp((targetRelX - r.x) * 5.2, -16, 16) * dt;
            rWx = roadX(r.s) + r.x;
          }
        }
      }

      if (guidedFreeFlight) {
        rWx += r.vx * dt;
        r.s += r.vs * dt;
        r.x = rWx - roadX(r.s);
      } else {
        r.s += r.speed * dt;
        rWx = roadX(r.s) + r.x;
      }

      if (emitSmoke) {
        cb.onParticles('smoke', r.s - 0.8, r.x, r.y, r.speed * 0.2);
      }

      // Check impact against traffic & overloaded Chinese cargo trucks!
      let hitTraffic = false;
      for (let tIdx = 0; tIdx < traffic.length; tIdx++) {
        const car = traffic[tIdx];
        const isTruck = car.type === 4;
        const carX = car.x + car.bumpOffset;
        const carWx = roadX(car.s) + carX;
        if (
          Math.abs(signedTrackDelta(car.s, r.s)) < (isTruck ? 5.0 : 2.9) &&
          Math.abs(carWx - rWx) < (isTruck ? 2.1 : 1.5)
        ) {
          r.active = false;
          hitTraffic = true;
          cb.onSfx('explosion');
          cb.onShake(isTruck ? 0.52 : 0.32, 0.28);
          cb.onParticles('crash', car.s, carX, 1.4, car.speed * 0.35);
          cb.onPopup('BOOM', car.s, carX, 2.3);
          cb.onAffectTraffic?.(car, 'blast', carWx >= rWx ? 1 : -1);
          break;
        }
      }
      if (hitTraffic) continue;

      // Check impact against rivals (only owner triggers authoritative damage to avoid double-hits)
      if (r.ownerId === local.id) {
        for (let j = 0; j < rivals.length; j++) {
          const rival = rivals[j];
          if (rival.crashed || rival.invulnTimer > 0) continue;
          const rp = getRiderWorldPos(rival);
          const dx = rp.wx - rWx;
          const ds = signedTrackDelta(rp.ws, r.s);
          const hit =
            (Math.abs(ds) < 3.8 && Math.abs(dx) < 1.85) ||
            ((guidedFreeFlight || isRiderOffTrack(rival)) && Math.hypot(dx, ds) < 3.4);
          if (hit) {
            r.active = false;
            const knockX = dx >= 0 ? 16 : -16;
            const rRelX = rp.wx - roadX(rp.ws);
            const rRelY = rp.wy - roadY(rp.ws);
            cb.onSfx('explosion');
            cb.onShake(0.55, 0.34);
            cb.onParticles('crash', rp.ws, rRelX, Math.max(1.0, rRelY + 1.0), rival.speed * 0.3);
            cb.onPopup('BOOM', rp.ws, rRelX, Math.max(1.8, rRelY + 1.8));
            cb.onHitRival(rival, 'rpg', 65, knockX, true, false);
            cb.onBroadcast(
              t('itemHitFeed', { from: local.name, item: itemName('rpg'), to: rival.name }),
              'red',
              'blast'
            );
            cb.onPublishNetEvent({
              t: 'item_hit',
              item: 'rpg',
              to: rival.id,
              toName: rival.name,
              s: rp.ws,
              x: rRelX,
              dmg: 65,
              knockX,
              ko: true,
            });
            break;
          }
        }
      } else if (!local.crashed) {
        const dx = lp.wx - rWx;
        const ds = signedTrackDelta(lp.ws, r.s);
        const hit =
          (Math.abs(ds) < 3.6 && Math.abs(dx) < 1.75) ||
          ((guidedFreeFlight || isRiderOffTrack(local)) && Math.hypot(dx, ds) < 3.2);
        if (hit) {
          r.active = false;
          const lRelX = lp.wx - roadX(lp.ws);
          const lRelY = lp.wy - roadY(lp.ws);
          cb.onSfx('explosion');
          cb.onParticles('crash', lp.ws, lRelX, Math.max(1.0, lRelY + 1.0), local.speed * 0.3);
          cb.onPopup('BOOM', lp.ws, lRelX, Math.max(1.75, lRelY + 1.75));
          if (r.isBotOwner) {
            // Softened bot RPG (~37% less damage, no instant full-HP wipeout)
            const knockX = dx >= 0 ? 10.5 : -10.5;
            cb.onLocalDamage(38, knockX, false, `${r.ownerName} ${itemName('rpg')}`, 'BOOM', 'blast',
              { wx: rWx, ws: r.s, isBot: true });
            cb.onBroadcast(
              t('itemHitFeed', { from: r.ownerName, item: itemName('rpg'), to: local.name }),
              'red',
              'blast'
            );
          }
        }
      }
    }
  }

  private updateJetsAndBombs(
    dt: number,
    local: RiderRenderState,
    rivals: RiderRenderState[],
    traffic: TrafficCar[],
    cb: ItemCallbacks
  ): void {
    const lp = getRiderWorldPos(local);

    for (let i = 0; i < this.jets.length; i++) {
      const jet = this.jets[i];
      if (!jet.active) continue;
      jet.life -= dt;
      jet.s += jet.speed * dt;
      if (jet.dropsLeft > 0) {
        jet.dropTimer -= dt;
        if (jet.dropTimer <= 0) {
          jet.dropTimer = jet.openWorld ? 0.16 : 0.17;
          const idx = 5 - jet.dropsLeft;
          const openWorldSpread = [0, -3.4, 3.4, -2.0, 2.0];
          const bombX = jet.openWorld
            ? jet.centerX + openWorldSpread[idx % openWorldSpread.length]
            : LANE_CENTERS[(idx + Math.abs(Math.floor(jet.x))) % 4];
          const leadS = jet.openWorld ? 16 : 26;
          this.spawnBomb(jet.ownerId, jet.ownerName, jet.isBotOwner, jet.s + leadS, bombX);
          jet.dropsLeft--;
        }
      }
      if (jet.life <= 0) {
        jet.active = false;
      }
    }

    for (let i = 0; i < this.bombs.length; i++) {
      const b = this.bombs[i];
      if (!b.active) continue;
      b.fuse += dt;
      b.y = Math.max(0.08, b.y + b.vy * dt);
      b.vy -= 14.0 * dt;

      if (b.y <= 0.1 || b.fuse >= b.maxFuse) {
        b.active = false;
        const bWx = roadX(b.s) + b.x;
        const localDist = worldDist2D(bWx, b.s, lp.wx, lp.ws);
        if (localDist < 190) {
          cb.onSfx('explosion');
          cb.onParticles('crash', b.s, b.x, 0.7, 12);
          cb.onPopup('BOOM', b.s, b.x, 1.6);
          if (localDist < 55) {
            cb.onShake(0.42, 0.25);
          }
        }

        // Blast radius damage (cyclic across 2400m seam, works on highway AND open world/on-foot)
        if (b.ownerId === local.id) {
          for (let j = 0; j < rivals.length; j++) {
            const rival = rivals[j];
            if (rival.crashed || rival.invulnTimer > 0) continue;
            const rp = getRiderWorldPos(rival);
            const dx = rp.wx - bWx;
            const ds = signedTrackDelta(rp.ws, b.s);
            const inBlast =
              (Math.abs(ds) < 5.5 && Math.abs(dx) < 3.4) ||
              (isRiderOffTrack(rival) && Math.hypot(dx, ds) < 6.4);
            if (inBlast) {
              const knockX = dx >= 0 ? 15 : -15;
              const rRelX = rp.wx - roadX(rp.ws);
              cb.onHitRival(rival, 'airstrike', 60, knockX, true, false);
              cb.onBroadcast(
                t('itemHitFeed', { from: local.name, item: itemName('airstrike'), to: rival.name }),
                'red',
                'item_airstrike'
              );
              cb.onPublishNetEvent({
                t: 'item_hit',
                item: 'airstrike',
                to: rival.id,
                toName: rival.name,
                s: rp.ws,
                x: rRelX,
                dmg: 60,
                knockX,
                ko: true,
              });
            }
          }
        } else if (!local.crashed) {
          const dx = lp.wx - bWx;
          const ds = signedTrackDelta(lp.ws, b.s);
          const inBlast =
            (Math.abs(ds) < 5.2 && Math.abs(dx) < 3.2) ||
            (isRiderOffTrack(local) && Math.hypot(dx, ds) < 6.0);
          if (inBlast) {
            const knockMag = b.isBotOwner ? 10.5 : 15;
            const knockX = dx >= 0 ? knockMag : -knockMag;
            cb.onLocalDamage(
              b.isBotOwner ? 38 : 60,
              knockX,
              !b.isBotOwner,
              `${b.ownerName} ${itemName('airstrike')}`,
              'BOOM',
              'item_airstrike',
              { wx: bWx, ws: b.s, isBot: b.isBotOwner }
            );
          }
        }

        // Bomb blasts scatter overloaded cargo trucks in blast radius!
        for (let k = 0; k < traffic.length; k++) {
          const car = traffic[k];
          const carX = car.x + car.bumpOffset;
          const carWx = roadX(car.s) + carX;
          if (
            Math.abs(signedTrackDelta(car.s, b.s)) < (car.type === 4 ? 7.5 : 5.5) &&
            Math.abs(carWx - bWx) < 3.8
          ) {
            cb.onAffectTraffic?.(car, 'blast', carWx >= bWx ? 1 : -1);
          }
        }
      }
    }
  }

  private updateInterceptors(
    dt: number,
    local: RiderRenderState,
    rivals: RiderRenderState[],
    allRiders: RiderRenderState[],
    traffic: TrafficCar[],
    cb: ItemCallbacks
  ): void {
    const lp = getRiderWorldPos(local);

    for (let i = 0; i < this.interceptors.length; i++) {
      const cop = this.interceptors[i];
      if (!cop.active) continue;

      cop.life -= dt;
      if (cop.life <= 0) {
        cop.active = false;
        continue;
      }

      const target = cop.targetId ? this.findRiderById(cop.targetId, allRiders) : null;
      if (target && !target.crashed) {
        const tp = getRiderWorldPos(target);
        const tRelX = tp.wx - roadX(tp.ws);

        if (target.onFoot) {
          const copWx = roadX(cop.s) + cop.x;
          const { vx, vs } = footPatrolVelocity(target, copWx, cop.s, FOOT_POLICE_GAP);
          const scale = Math.min(1, 16 / (Math.hypot(vx, vs) || 1));
          cop.speed = vs * scale;
          cop.s += cop.speed * dt;
          cop.x = copWx + vx * scale * dt - roadX(cop.s);
          if (Math.abs(vx) + Math.abs(vs) > 0.1) cop.yaw = Math.atan2(-vx, vs);
        } else if (target.freeRoam) {
          // Keep alongside a roaming bike even when it rides across or against the highway.
          const yaw = target.heading ?? roadForwardYaw(tp.ws);
          const sin = Math.sin(yaw);
          const cos = Math.cos(yaw);
          const copWx = roadX(cop.s) + cop.x;
          const dx = copWx - tp.wx;
          const ds = signedTrackDelta(cop.s, tp.ws);
          const sideOffset = dx * cos + ds * sin >= 0 ? 1.85 : -1.85;
          const vx = -sin * target.speed + (cos * sideOffset - sin * 0.5 - dx) * 5;
          const vs = cos * target.speed + (sin * sideOffset + cos * 0.5 - ds) * 2.8;
          const scale = Math.min(1, 62 / (Math.hypot(vx, vs) || 1));
          cop.speed = vs * scale;
          cop.s += cop.speed * dt;
          cop.x = copWx + vx * scale * dt - roadX(cop.s);
          if (Math.abs(vx) + Math.abs(vs) > 0.1) cop.yaw = Math.atan2(-vx, vs);
        } else {
          cop.yaw = undefined;
          const errS = signedTrackDelta(tp.ws + 1.8, cop.s);
          cop.speed = clamp(target.speed + errS * 2.8, 22, 86);
          cop.s += cop.speed * dt;

          const sideOffset = roadX(cop.s) + cop.x >= tp.wx ? 1.85 : -1.85;
          const desiredX = clamp(tRelX + sideOffset, -ROAD_HALF_WIDTH + 1.2, ROAD_HALF_WIDTH - 1.2);
          cop.x += clamp((desiredX - cop.x) * 5.0, -10, 10) * dt;
        }

        const copWx = roadX(cop.s) + cop.x;
        const ds = signedTrackDelta(cop.s, tp.ws);
        const dx = copWx - tp.wx;
        const boxing = target.onFoot
          ? dx * dx + ds * ds < FOOT_POLICE_BOX_RADIUS ** 2 &&
            Math.abs(tp.wy - openWorldGroundY(copWx, cop.s)) <= 1.5
          : Math.abs(ds) < 6.0 && Math.abs(dx) < 3.6;
        if (boxing) {
          const shoveX = tp.wx >= copWx ? 7.5 : -7.5;
          if (target.id === local.id) {
            const scale = cop.isBotOwner ? 0.65 : 1.0;
            const applied = cb.onLocalPoliceDrag(dt * scale, shoveX * scale);
            if (applied && cop.ownerId !== local.id && canCounterPolice(local)) {
              cop.hasInterceptedLocal = true;
            }
          } else if (cop.ownerId === local.id) {
            cb.onPoliceDragRival(target, dt, shoveX);
          }
          cop.sirenTimer -= dt;
          if (cop.sirenTimer <= 0) {
            cop.sirenTimer = 1.1;
            if (worldDist2D(copWx, cop.s, lp.wx, lp.ws) < 90) {
              cb.onSfx('siren');
            }
          }
        }
      } else {
        cop.yaw = undefined;
        cop.s += cop.speed * dt;
      }

      // Police interceptor also slows cargo trucks it pulls alongside
      if (this.policeTruckCooldown <= 0) {
        const copWx = roadX(cop.s) + cop.x;
        for (let k = 0; k < traffic.length; k++) {
          const car = traffic[k];
          if (car.type !== 4) continue;
          const carWx = roadX(car.s) + car.x;
          if (
            Math.abs(signedTrackDelta(car.s, cop.s)) < 6.5 &&
            Math.abs(carWx - copWx) < 3.8
          ) {
            cb.onAffectTraffic?.(car, 'police', carWx >= copWx ? 1 : -1);
            this.policeTruckCooldown = 1.8;
            break;
          }
        }
      }
    }
  }

  private updateHazards(
    dt: number,
    local: RiderRenderState,
    rivals: RiderRenderState[],
    traffic: TrafficCar[],
    cb: ItemCallbacks
  ): void {
    const lp = getRiderWorldPos(local);
    const localAirY = getRiderAirHeight(local);
    const localOffTrack = isRiderOffTrack(local);

    for (let i = 0; i < this.hazards.length; i++) {
      const h = this.hazards[i];
      if (!h.active) continue;

      h.life -= dt;
      if (h.armDelay > 0) h.armDelay = Math.max(0, h.armDelay - dt);
      const hWx = roadX(h.s) + h.x;
      const localDs = signedTrackDelta(h.s, lp.ws);
      const localDx = lp.wx - hWx;
      const hazardOffTrack = Math.abs(h.x) > ROAD_HALF_WIDTH;
      const tooFar =
        localOffTrack || hazardOffTrack
          ? Math.hypot(localDx, localDs) > 220
          : localDs < -60;
      if (h.life <= 0 || tooFar) {
        h.active = false;
        continue;
      }
      if (h.armDelay > 0) continue;

      const hitDs = h.kind === 'trap' ? 1.85 : 1.65;
      const hitDx = h.kind === 'trap' ? 1.7 : 1.35;

      // Local player hits hazard (can hop/jump over with airHeight >= 0.35 or smash through with turboShield!)
      if (
        !local.crashed &&
        localAirY < 0.35 &&
        Math.abs(localDs) < hitDs &&
        Math.abs(localDx) < hitDx
      ) {
        h.active = false;
        if (local.turboShieldTimer > 0) {
          cb.onParticles('spark', h.s, h.x, 0.35, local.speed * 0.4);
          continue;
        }
        if (h.kind === 'banana') {
          const label = itemName('banana');
          const spinDur = h.isBotOwner ? 0.95 : 1.3;
          const spinDmg = h.isBotOwner ? 14 : 22;
          cb.onSfx('bananaSlip');
          cb.onLocalSpinOut(spinDur, spinDmg, `${h.ownerName} ${label}`,
            { wx: hWx, ws: h.s, isBot: h.isBotOwner });
          cb.onBroadcast(
            t('itemHitFeed', { from: h.ownerName, item: label, to: local.name }),
            'gold',
            'item_banana'
          );
          if (h.ownerId !== local.id) {
            cb.onPublishNetEvent({
              t: 'item_hit',
              item: 'banana',
              to: local.id,
              toName: local.name,
              s: h.s,
              x: h.x,
              dmg: spinDmg,
            });
          }
        } else {
          const label = itemName('trap');
          const trapDmg = h.isBotOwner ? 28 : 45;
          const trapKnock = h.isBotOwner ? 8 : 10;
          cb.onSfx('explosion');
          cb.onParticles('spark', h.s, h.x, 0.5, local.speed * 0.35);
          cb.onLocalDamage(
            trapDmg,
            localDx >= 0 ? trapKnock : -trapKnock,
            !h.isBotOwner,
            `${h.ownerName} ${label}`,
            'KO',
            'item_trap',
            { wx: hWx, ws: h.s, isBot: h.isBotOwner }
          );
          cb.onBroadcast(
            t('itemHitFeed', { from: h.ownerName, item: label, to: local.name }),
            'red',
            'item_trap'
          );
        }
        continue;
      }

      // Bots hit local player's hazards
      for (let j = 0; j < rivals.length; j++) {
        const r = rivals[j];
        if (!r.isBot || r.crashed || getRiderAirHeight(r) >= 0.35) continue;
        const rp = getRiderWorldPos(r);
        const dx = rp.wx - hWx;
        const ds = signedTrackDelta(rp.ws, h.s);
        if (Math.abs(ds) < hitDs && Math.abs(dx) < hitDx) {
          h.active = false;
          const rRelX = rp.wx - roadX(rp.ws);
          if (h.kind === 'banana') {
            cb.onSfx('bananaSlip');
            cb.onPopup('SLIP', rp.ws, rRelX, 1.65);
            cb.onHitRival(r, 'banana', 22, 0, false, true);
            cb.onBroadcast(
              t('itemHitFeed', { from: h.ownerName, item: itemName('banana'), to: r.name }),
              'gold',
              'item_banana'
            );
          } else {
            cb.onSfx('explosion');
            cb.onParticles('spark', h.s, h.x, 0.5, r.speed * 0.35);
            cb.onPopup('KO', rp.ws, rRelX, 1.7);
            cb.onHitRival(r, 'trap', 45, dx >= 0 ? 12 : -12, true, false);
            cb.onBroadcast(
              t('itemHitFeed', { from: h.ownerName, item: itemName('trap'), to: r.name }),
              'red',
              'item_trap'
            );
          }
          break;
        }
      }
      if (!h.active) continue;

      // Traffic & overloaded Chinese cargo trucks trigger banana peels & spike traps!
      for (let k = 0; k < traffic.length; k++) {
        const car = traffic[k];
        const isTruck = car.type === 4;
        const carX = car.x + car.bumpOffset;
        const carWx = roadX(car.s) + carX;
        if (
          Math.abs(signedTrackDelta(car.s, h.s)) < (isTruck ? 4.4 : 2.3) &&
          Math.abs(carWx - hWx) < (isTruck ? 2.0 : 1.45)
        ) {
          h.active = false;
          cb.onParticles('spark', car.s, carX, 0.55, car.speed * 0.4);
          cb.onPopup(h.kind === 'banana' ? 'SLIP' : 'BONK', car.s, carX, 2.0);
          cb.onAffectTraffic?.(car, h.kind, carWx >= hWx ? 1 : -1);
          break;
        }
      }
    }
  }

  private refreshSniperCandidates(local: RiderRenderState, rivals: RiderRenderState[]): void {
    this.sniperCandidates.length = 0;
    const lp = getRiderWorldPos(local);

    for (let i = 0; i < rivals.length; i++) {
      const r = rivals[i];
      if (r.id === local.id || r.crashed) continue;
      const rp = getRiderWorldPos(r);
      const ds = signedTrackDelta(rp.ws, lp.ws);
      const dx = rp.wx - lp.wx;
      const dist = Math.hypot(dx, ds);
      if (dist > SNIPER_MAX_RANGE) continue;
      const signedDist = ds < -2 && Math.abs(ds) >= Math.abs(dx) * 0.5 ? -dist : dist;
      this.sniperCandidates.push({
        id: r.id,
        name: r.name,
        distM: Math.round(signedDist),
        avatarIdx: r.avatarIdx,
      });
    }
    this.sniperCandidates.sort((a, b) => Math.abs(a.distM) - Math.abs(b.distM));
    if (this.sniperCandidates.length > 5) {
      this.sniperCandidates.length = 5;
    }

    // Also allow sniping the nearest overloaded cargo truck within range if a slot is available!
    if (this.sniperCandidates.length < 5) {
      let bestTruck: TrafficCar | null = null;
      let bestDist = Infinity;
      const localOffTrack = isRiderOffTrack(local);
      for (let i = 0; i < this.latestTraffic.length; i++) {
        const c = this.latestTraffic[i];
        if (c.type !== 4) continue;
        const cWx = roadX(c.s) + c.x + c.bumpOffset;
        const ds = signedTrackDelta(c.s, lp.ws);
        const dist = worldDist2D(cWx, c.s, lp.wx, lp.ws);
        const validDir = localOffTrack ? dist > 4 : ds > 6;
        if (validDir && dist < SNIPER_MAX_RANGE && dist < bestDist) {
          bestDist = dist;
          bestTruck = c;
        }
      }
      if (bestTruck) {
        this.sniperCandidates.push({
          id: `truck-${bestTruck.id}`,
          name: cargoTruckLabel(),
          distM: Math.round(bestDist),
          avatarIdx: 4,
        });
      }
    }
  }

  private findTrafficById(carId: number, traffic: TrafficCar[]): TrafficCar | null {
    for (let i = 0; i < traffic.length; i++) {
      if (traffic[i].id === carId) return traffic[i];
    }
    return null;
  }

  private findRiderById(id: string, list: RiderRenderState[]): RiderRenderState | null {
    for (let i = 0; i < list.length; i++) {
      if (list[i].id === id) return list[i];
    }
    return null;
  }

  private findNearestRivalInHeading(
    local: RiderRenderState,
    rivals: RiderRenderState[],
    maxRange: number
  ): RiderRenderState | null {
    const lp = getRiderWorldPos(local);
    const yaw = local.onFoot ? (local.footYaw ?? local.heading ?? 0) : (local.heading ?? 0);
    const fwdX = -Math.sin(yaw);
    const fwdS = Math.cos(yaw);
    let best: RiderRenderState | null = null;
    let bestScore = Infinity;
    for (let i = 0; i < rivals.length; i++) {
      const r = rivals[i];
      if (r.id === local.id || r.crashed) continue;
      const rp = getRiderWorldPos(r);
      const dx = rp.wx - lp.wx;
      const ds = signedTrackDelta(rp.ws, lp.ws);
      const dist = Math.hypot(dx, ds);
      if (dist > maxRange || dist < 0.05) continue;
      const dot = (dx * fwdX + ds * fwdS) / dist;
      // Forward ~120° cone
      if (dot < 0.35) continue;
      const score = dist * (1.35 - 0.35 * dot);
      if (score < bestScore) {
        bestScore = score;
        best = r;
      }
    }
    return best;
  }

  private findNearestRivalAhead(
    local: RiderRenderState,
    rivals: RiderRenderState[],
    maxRange: number
  ): RiderRenderState | null {
    const lp = getRiderWorldPos(local);
    let best: RiderRenderState | null = null;
    let bestDist = Infinity;
    for (let i = 0; i < rivals.length; i++) {
      const r = rivals[i];
      if (r.id === local.id || r.crashed) continue;
      const rp = getRiderWorldPos(r);
      const ds = signedTrackDelta(rp.ws, lp.ws);
      const dist = Math.hypot(rp.wx - lp.wx, ds);
      if (ds > -2 && dist < maxRange && dist < bestDist) {
        bestDist = dist;
        best = r;
      }
    }
    return best;
  }

  private findNearestRival(
    local: RiderRenderState,
    rivals: RiderRenderState[],
    maxRange: number
  ): RiderRenderState | null {
    const lp = getRiderWorldPos(local);
    let best: RiderRenderState | null = null;
    let bestDist = Infinity;
    for (let i = 0; i < rivals.length; i++) {
      const r = rivals[i];
      if (r.id === local.id || r.crashed) continue;
      const rp = getRiderWorldPos(r);
      const dist = worldDist2D(rp.wx, rp.ws, lp.wx, lp.ws);
      if (dist < maxRange && dist < bestDist) {
        bestDist = dist;
        best = r;
      }
    }
    return best;
  }

  private spawnRocket(
    ownerId: string,
    ownerName: string,
    isBotOwner: boolean,
    targetId: string | null,
    s: number,
    x: number,
    y = 0.95,
    vx = 0,
    vs = 115,
    freeFlight = false
  ): void {
    for (let i = 0; i < this.rockets.length; i++) {
      const r = this.rockets[i];
      if (!r.active) {
        r.active = true;
        r.ownerId = ownerId;
        r.ownerName = ownerName;
        r.isBotOwner = isBotOwner;
        r.targetId = targetId;
        r.s = s;
        r.x = x;
        r.y = y;
        r.speed = freeFlight ? 92 : 115;
        r.vx = vx;
        r.vs = vs;
        r.freeFlight = freeFlight;
        r.life = 2.6;
        return;
      }
    }
  }

  private spawnBomberJet(
    ownerId: string,
    ownerName: string,
    isBotOwner: boolean,
    s: number,
    x: number,
    openWorld = false
  ): void {
    for (let i = 0; i < this.jets.length; i++) {
      const jet = this.jets[i];
      if (!jet.active) {
        jet.active = true;
        jet.ownerId = ownerId;
        jet.ownerName = ownerName;
        jet.isBotOwner = isBotOwner;
        jet.s = s;
        jet.openWorld = openWorld || Math.abs(x) > ROAD_HALF_WIDTH;
        jet.centerX = jet.openWorld ? x : clamp(x, -4, 4);
        jet.x = jet.centerX;
        jet.y = 14.5;
        jet.speed = jet.openWorld ? 64 : 122;
        jet.life = 2.8;
        jet.dropsLeft = 5;
        jet.dropTimer = 0.22;
        return;
      }
    }
  }

  private spawnBomb(
    ownerId: string,
    ownerName: string,
    isBotOwner: boolean,
    s: number,
    x: number
  ): void {
    for (let i = 0; i < this.bombs.length; i++) {
      const b = this.bombs[i];
      if (!b.active) {
        b.active = true;
        b.ownerId = ownerId;
        b.ownerName = ownerName;
        b.isBotOwner = isBotOwner;
        b.s = s;
        b.x = x;
        b.y = 13.5;
        b.vy = -12.0;
        b.fuse = 0;
        b.maxFuse = 0.88;
        return;
      }
    }
  }

  private spawnInterceptor(
    ownerId: string,
    ownerName: string,
    isBotOwner: boolean,
    targetId: string | null,
    s: number,
    x: number
  ): void {
    for (let i = 0; i < this.interceptors.length; i++) {
      const cop = this.interceptors[i];
      if (!cop.active) {
        cop.active = true;
        cop.ownerId = ownerId;
        cop.ownerName = ownerName;
        cop.isBotOwner = isBotOwner;
        cop.targetId = targetId;
        cop.s = s;
        cop.x = x;
        cop.yaw = undefined;
        cop.speed = 62;
        cop.life = isBotOwner ? 3.5 : 4.5;
        cop.sirenTimer = 0.1;
        cop.hasInterceptedLocal = false;
        return;
      }
    }
  }

  private spawnHazard(
    kind: 'trap' | 'banana',
    ownerId: string,
    ownerName: string,
    isBotOwner: boolean,
    s: number,
    x: number,
    openWorld = false
  ): void {
    let slot = this.hazards[0];
    for (let i = 0; i < this.hazards.length; i++) {
      if (!this.hazards[i].active) {
        slot = this.hazards[i];
        break;
      }
    }
    slot.active = true;
    slot.kind = kind;
    slot.ownerId = ownerId;
    slot.ownerName = ownerName;
    slot.isBotOwner = isBotOwner;
    slot.s = s;
    slot.x =
      openWorld || Math.abs(x) > ROAD_HALF_WIDTH
        ? x
        : clamp(x, -ROAD_HALF_WIDTH + 0.9, ROAD_HALF_WIDTH - 0.9);
    slot.life = 18.0;
    slot.armDelay = 0.28;
  }
}
