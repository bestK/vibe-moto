import * as THREE from 'three';
import { createZeldaToonMaterial } from '../../game/ZeldaToon';
import type {
  AbilityHitZone,
  AbilityUpgradeModifiers,
} from '../../vfx/types';
import type { DamageNumbers } from '../../ui/DamageNumbers';
import {
  RelicEnemySystem,
  type EnemyArchetype,
  type EnemyTrait,
  type RelicEnemy,
} from './RelicEnemySystem';
import {
  RelicUpgradeSystem,
  type AppliedUpgradeEntry,
  type RelicUpgradeCard,
  type UpgradeApplyResult,
} from './RelicUpgradeSystem';

export type RelicGamePhase =
  | 'idle'
  | 'countdown'
  | 'fighting'
  | 'upgrading'
  | 'gameover';

export type AnnouncementTone =
  | 'wave'
  | 'elite'
  | 'clear'
  | 'danger'
  | 'critical'
  | 'pvp'
  | 'combo';

export interface CombatAnnouncement {
  key: string;
  eyebrow?: string;
  main: string;
  zh?: string;
  tone?: AnnouncementTone;
  duration?: number;
  priority?: number;
}

export interface AbilityHitReport {
  hitCount: number;
  killCount: number;
  totalDamage: number;
  critCount: number;
  coinsAwarded: number;
  relicHealed: number;
}

export interface RelicStateSnapshot {
  phase: RelicGamePhase;
  active: boolean;
  wave: number;
  isEliteWave: boolean;
  relicHp: number;
  relicMaxHp: number;
  relicHpRatio: number;
  relicPosition: THREE.Vector3;
  enemiesAlive: number;
  enemiesPending: number;
  enemiesTotalInWave: number;
  kills: number;
  score: number;
  coinsEarned: number;
  elapsedTime: number;
  bestWave: number;
  bestScore: number;
  newRecord: boolean;
  countdownRemaining: number;
  upgradeChoices: RelicUpgradeCard[];
  appliedUpgrades: AppliedUpgradeEntry[];
  modifiers: AbilityUpgradeModifiers;
}

export interface RelicLastStandCallbacks {
  onAwardCoins?: (amount: number, reason: string) => void;
  onPlayerDamaged?: (amount: number, enemyPos: THREE.Vector3) => void;
  onPlayerHealed?: (amount: number, fullHeal?: boolean) => void;
  onModifiersChanged?: (modifiers: AbilityUpgradeModifiers) => void;
  onAnnouncement?: (payload: CombatAnnouncement) => void;
  onEnemyDeathVfx?: (
    pos: THREE.Vector3,
    archetype: EnemyArchetype,
    isVolatile: boolean
  ) => void;
  onRelicDamagedVfx?: (
    pos: THREE.Vector3,
    amount: number,
    critical: boolean
  ) => void;
  onStateChange?: (snapshot: RelicStateSnapshot) => void;
}

interface PendingSpawn {
  archetype: EnemyArchetype;
  traits: EnemyTrait[];
}

interface StoredRecords {
  bestWave: number;
  bestScore: number;
}

const RECORDS_STORAGE_KEY = 'vibe-moto:relic-last-stand:records-v1';
const BASE_RELIC_MAX_HP = 1000;
const COUNTDOWN_SEC = 2.0;
const MULTI_KILL_WINDOW = 2.6;

const COLOR_CYAN = new THREE.Color(0x4cecff);
const COLOR_GOLD = new THREE.Color(0xffd46a);
const COLOR_ORANGE = new THREE.Color(0xff7b38);
const COLOR_CRIMSON = new THREE.Color(0xff244f);
const COLOR_HEAL_FLASH = new THREE.Color(0x4ade80);

const ALL_TRAITS: readonly EnemyTrait[] = ['haste', 'armored', 'volatile', 'siphon'];

const _hitCandidates: RelicEnemy[] = [];
const _tmpPos = new THREE.Vector3();

function loadRecords(): StoredRecords {
  try {
    const raw = window.localStorage.getItem(RECORDS_STORAGE_KEY);
    if (!raw) return { bestWave: 0, bestScore: 0 };
    const parsed = JSON.parse(raw) as Partial<StoredRecords>;
    return {
      bestWave: Math.max(0, Math.floor(Number(parsed.bestWave) || 0)),
      bestScore: Math.max(0, Math.floor(Number(parsed.bestScore) || 0)),
    };
  } catch {
    return { bestWave: 0, bestScore: 0 };
  }
}

function saveRecords(records: StoredRecords): void {
  try {
    window.localStorage.setItem(RECORDS_STORAGE_KEY, JSON.stringify(records));
  } catch {
    // Ignore storage errors in restricted/headless contexts
  }
}

interface RelicPedestalMeshes {
  root: THREE.Group;
  crystal: THREE.Mesh;
  crystalMat: THREE.MeshToonMaterial;
  innerGlow: THREE.Mesh;
  innerGlowMat: THREE.MeshBasicMaterial;
  rings: THREE.Mesh[];
  ringMat: THREE.MeshBasicMaterial;
  groundCircle: THREE.Mesh;
  groundCircleMat: THREE.MeshBasicMaterial;
  beacon: THREE.Mesh;
  beaconMat: THREE.MeshBasicMaterial;
  disposables: Array<{ dispose(): void }>;
}

function buildAncientRelicPedestal(): RelicPedestalMeshes {
  const root = new THREE.Group();
  root.name = 'AncientZeldaRelicPedestal';
  root.visible = false;

  const disposables: Array<{ dispose(): void }> = [];

  // Carved Zelda ancient stone plinth (stepped hexagonal base + moss-stone rim)
  const stoneBaseGeo = new THREE.CylinderGeometry(2.15, 2.55, 0.52, 6);
  const stoneMidGeo = new THREE.CylinderGeometry(1.55, 1.92, 0.44, 6);
  const stoneCapGeo = new THREE.CylinderGeometry(1.18, 1.38, 0.24, 6);
  const pillarGeo = new THREE.BoxGeometry(0.28, 1.25, 0.28);
  const pillarGemGeo = new THREE.OctahedronGeometry(0.14, 0);

  const stoneMat = createZeldaToonMaterial({
    color: 0x3b4859,
    rimColor: 0xa5f3fc,
    rimStrength: 0.45,
    shadowTint: 0x1e293b,
    shadowTintStrength: 0.55,
  });
  const trimStoneMat = createZeldaToonMaterial({
    color: 0x5c6f82,
    rimColor: 0xfff3c4,
    rimStrength: 0.4,
    shadowTint: 0x26344a,
  });
  const gemAccentMat = new THREE.MeshBasicMaterial({ color: 0x4cecff });

  const baseMesh = new THREE.Mesh(stoneBaseGeo, stoneMat);
  baseMesh.position.y = 0.26;
  const midMesh = new THREE.Mesh(stoneMidGeo, trimStoneMat);
  midMesh.position.y = 0.72;
  const capMesh = new THREE.Mesh(stoneCapGeo, stoneMat);
  capMesh.position.y = 1.04;
  root.add(baseMesh, midMesh, capMesh);

  for (let i = 0; i < 4; i++) {
    const angle = (i / 4) * Math.PI * 2 + Math.PI * 0.25;
    const px = Math.cos(angle) * 1.72;
    const pz = Math.sin(angle) * 1.72;
    const pillar = new THREE.Mesh(pillarGeo, trimStoneMat);
    pillar.position.set(px, 0.92, pz);
    pillar.rotation.y = -angle;
    const gem = new THREE.Mesh(pillarGemGeo, gemAccentMat);
    gem.position.set(px, 1.66, pz);
    root.add(pillar, gem);
  }

  // Floating rotating Ancient Zelda Octahedron Crystal
  const crystalGeo = new THREE.OctahedronGeometry(0.88, 0);
  crystalGeo.scale(0.82, 1.48, 0.82);
  const crystalMat = createZeldaToonMaterial({
    color: 0x9beeff,
    emissive: 0x38d9f5,
    emissiveIntensity: 1.05,
    rimColor: 0xffffff,
    rimStrength: 0.65,
    shadowTint: 0x0e7490,
  });
  const crystal = new THREE.Mesh(crystalGeo, crystalMat);
  crystal.position.y = 2.75;
  root.add(crystal);

  const innerGlowGeo = new THREE.OctahedronGeometry(1.06, 0);
  innerGlowGeo.scale(0.84, 1.48, 0.84);
  const innerGlowMat = new THREE.MeshBasicMaterial({
    color: 0x4cecff,
    transparent: true,
    opacity: 0.16,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const innerGlow = new THREE.Mesh(innerGlowGeo, innerGlowMat);
  innerGlow.position.y = 2.75;
  root.add(innerGlow);

  // Two counter-rotating runic energy rings
  const ringMat = new THREE.MeshBasicMaterial({
    color: 0x4cecff,
    transparent: true,
    opacity: 0.72,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const rings: THREE.Mesh[] = [];
  for (let i = 0; i < 2; i++) {
    const torusGeo = new THREE.TorusGeometry(1.32 + i * 0.36, 0.04, 8, 42);
    disposables.push(torusGeo);
    const ring = new THREE.Mesh(torusGeo, ringMat);
    ring.position.y = 2.72;
    ring.rotation.x = Math.PI * (0.48 + i * 0.32);
    rings.push(ring);
    root.add(ring);
  }

  // Ground glowing runic energy circle
  const groundCircleGeo = new THREE.RingGeometry(2.55, 3.1, 36);
  groundCircleGeo.rotateX(-Math.PI / 2);
  const groundCircleMat = new THREE.MeshBasicMaterial({
    color: 0x4cecff,
    transparent: true,
    opacity: 0.45,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const groundCircle = new THREE.Mesh(groundCircleGeo, groundCircleMat);
  groundCircle.position.y = 0.08;
  root.add(groundCircle);

  // Subtle vertical sky beacon so the player always spots the Relic across the open world
  const beaconGeo = new THREE.CylinderGeometry(0.28, 0.95, 22, 12, 1, true);
  const beaconMat = new THREE.MeshBasicMaterial({
    color: 0x4cecff,
    transparent: true,
    opacity: 0.14,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const beacon = new THREE.Mesh(beaconGeo, beaconMat);
  beacon.position.y = 12.2;
  root.add(beacon);

  disposables.push(
    stoneBaseGeo,
    stoneMidGeo,
    stoneCapGeo,
    pillarGeo,
    pillarGemGeo,
    crystalGeo,
    innerGlowGeo,
    groundCircleGeo,
    beaconGeo,
    stoneMat,
    trimStoneMat,
    gemAccentMat,
    crystalMat,
    innerGlowMat,
    ringMat,
    groundCircleMat,
    beaconMat
  );

  return {
    root,
    crystal,
    crystalMat,
    innerGlow,
    innerGlowMat,
    rings,
    ringMat,
    groundCircle,
    groundCircleMat,
    beacon,
    beaconMat,
    disposables,
  };
}

/**
 * Open-world toggleable Relic: Last Stand（遗迹守卫）horde-survival &
 * roguelike wave controller.
 */
export class RelicLastStandManager {
  private readonly scene: THREE.Scene;
  private readonly callbacks: RelicLastStandCallbacks;
  private readonly upgrades: RelicUpgradeSystem;
  private readonly enemies: RelicEnemySystem;
  private readonly pedestal: RelicPedestalMeshes;
  private damageNumbers: DamageNumbers | null = null;

  private phase: RelicGamePhase = 'idle';
  private wave = 0;
  private isEliteWave = false;
  private relicHp = BASE_RELIC_MAX_HP;
  private relicMaxHp = BASE_RELIC_MAX_HP;
  private relicWarningMask = 0;
  private relicFlashTimer = 0;
  private relicHealFlashTimer = 0;

  private anchorX = 0;
  private anchorZ = 0;
  private lastGroundFn: (x: number, z: number) => number = () => 0;

  private kills = 0;
  private score = 0;
  private coinsEarned = 0;
  private runElapsed = 0;
  private countdownRemaining = 0;
  private spawnTimer = 0;
  private waveTotalEnemies = 0;
  private readonly pendingSpawns: PendingSpawn[] = [];
  private upgradeChoices: RelicUpgradeCard[] = [];

  private bestWave = 0;
  private bestScore = 0;
  private newRecord = false;

  private multiKillCount = 0;
  private multiKillTimer = 0;

  constructor(
    scene: THREE.Scene,
    callbacks: RelicLastStandCallbacks = {},
    damageNumbers: DamageNumbers | null = null
  ) {
    this.scene = scene;
    this.callbacks = callbacks;
    this.damageNumbers = damageNumbers;

    const rec = loadRecords();
    this.bestWave = rec.bestWave;
    this.bestScore = rec.bestScore;

    this.upgrades = new RelicUpgradeSystem();
    this.pedestal = buildAncientRelicPedestal();
    this.scene.add(this.pedestal.root);

    this.enemies = new RelicEnemySystem(scene, {
      onAttackPlayer: (dmg, enemy) => {
        this.callbacks.onPlayerDamaged?.(dmg, enemy.position);
      },
      onAttackRelic: (dmg, enemy) => {
        this.damageRelic(dmg, enemy.position);
      },
      onEnemyDeath: (enemy) => {
        this.handleEnemyKilled(enemy);
      },
      onVolatileExplode: (enemy, radius, damage) => {
        this.handleVolatileExplosion(enemy, radius, damage);
      },
    });
  }

  public setDamageNumbers(dn: DamageNumbers | null): void {
    this.damageNumbers = dn;
  }

  public getUpgradeSystem(): RelicUpgradeSystem {
    return this.upgrades;
  }

  public getEnemySystem(): RelicEnemySystem {
    return this.enemies;
  }

  public getModifiers(): AbilityUpgradeModifiers {
    return this.upgrades.getModifiers();
  }

  public isActive(): boolean {
    return this.phase !== 'idle';
  }

  public getPhase(): RelicGamePhase {
    return this.phase;
  }

  public getRelicPosition(): THREE.Vector3 {
    return this.pedestal.root.position;
  }

  public start(
    anchorX: number,
    anchorZ: number,
    getGroundY: (x: number, z: number) => number
  ): void {
    this.anchorX = anchorX;
    this.anchorZ = anchorZ;
    this.lastGroundFn = getGroundY;

    const groundY = getGroundY(anchorX, anchorZ);
    this.pedestal.root.position.set(anchorX, groundY, anchorZ);
    this.pedestal.root.visible = true;
    this.pedestal.crystal.scale.setScalar(1);

    this.enemies.clearAll();
    this.upgrades.reset();
    this.callbacks.onModifiersChanged?.(this.upgrades.getModifiers());

    this.wave = 0;
    this.isEliteWave = false;
    this.relicMaxHp = BASE_RELIC_MAX_HP;
    this.relicHp = this.relicMaxHp;
    this.relicWarningMask = 0;
    this.relicFlashTimer = 0;
    this.relicHealFlashTimer = 0;
    this.kills = 0;
    this.score = 0;
    this.coinsEarned = 0;
    this.runElapsed = 0;
    this.newRecord = false;
    this.pendingSpawns.length = 0;
    this.upgradeChoices = [];
    this.multiKillCount = 0;
    this.multiKillTimer = 0;

    this.beginNextWave();

    this.callbacks.onAnnouncement?.({
      key: 'relic-start',
      eyebrow: 'RELIC: LAST STAND',
      main: 'DEFEND THE RELIC',
      zh: '遗迹守卫已开启 · 守住古代圣物水晶！',
      tone: 'wave',
      duration: 1700,
      priority: 5,
    });

    this.emitStateChange();
  }

  public retry(): void {
    this.start(this.anchorX, this.anchorZ, this.lastGroundFn);
  }

  public stop(): void {
    if (this.phase === 'idle') return;
    this.phase = 'idle';
    this.pendingSpawns.length = 0;
    this.upgradeChoices = [];
    this.enemies.clearAll();
    this.pedestal.root.visible = false;
    this.upgrades.reset();
    this.callbacks.onModifiersChanged?.(this.upgrades.getModifiers());
    this.emitStateChange();
  }

  public forceUpgradePhase(): RelicUpgradeCard[] {
    if (this.phase === 'idle') {
      return this.upgrades.rollChoices(3, Math.max(1, this.wave));
    }
    this.phase = 'upgrading';
    this.upgradeChoices = this.upgrades.rollChoices(3, Math.max(1, this.wave));
    this.emitStateChange();
    return [...this.upgradeChoices];
  }

  public selectUpgrade(id: string): UpgradeApplyResult | null {
    if (this.phase !== 'upgrading') return null;
    const result = this.upgrades.applyUpgrade(id);
    if (!result) return null;

    this.upgradeChoices = [];

    if (result.relicMaxHpBonus > 0) {
      this.relicMaxHp += result.relicMaxHpBonus;
      this.relicHp = Math.min(this.relicMaxHp, this.relicHp + result.relicMaxHpBonus);
    }

    if (result.instantRelicHealRatio > 0) {
      this.healRelic(Math.round(this.relicMaxHp * result.instantRelicHealRatio));
    }

    if (result.instantPlayerHealFull) {
      this.callbacks.onPlayerHealed?.(9999, true);
    }

    if (result.instantBonusCoins > 0) {
      this.awardCoins(result.instantBonusCoins, `强化奖励: ${result.card.titleZh}`);
    }

    this.callbacks.onModifiersChanged?.(result.modifiers);
    this.callbacks.onAnnouncement?.({
      key: `upgrade-${result.card.id}`,
      eyebrow: 'POWER AWAKENED',
      main: result.card.titleZh,
      zh: `${result.card.titleEn} · ${result.card.descriptionZh}`,
      tone: 'clear',
      duration: 1350,
      priority: 4,
    });

    this.beginNextWave();
    this.emitStateChange();
    return result;
  }

  public applyAbilityHitZone(zone: AbilityHitZone): AbilityHitReport {
    const report: AbilityHitReport = {
      hitCount: 0,
      killCount: 0,
      totalDamage: 0,
      critCount: 0,
      coinsAwarded: 0,
      relicHealed: 0,
    };

    const mods = this.upgrades.getModifiers();

    // Healing abilities (e.g. Worldroot Bloom) also heal the Relic if cast near it!
    if (zone.healAmount && zone.healAmount > 0 && this.phase === 'fighting') {
      const dxR = zone.center.x - this.pedestal.root.position.x;
      const dzR = zone.center.z - this.pedestal.root.position.z;
      const healRadius = zone.radius * mods.radiusMul + 3.2;
      if (dxR * dxR + dzR * dzR <= healRadius * healRadius) {
        const relicHeal = Math.round(zone.healAmount * 2.2);
        report.relicHealed = this.healRelic(relicHeal);
      }
    }

    if (this.phase !== 'fighting' && this.enemies.getAliveCount() === 0) {
      return report;
    }

    const effRadius = zone.radius * mods.radiusMul;
    if (zone.shape === 'line' && zone.end) {
      this.enemies.grid.queryLine(zone.center, zone.end, effRadius, _hitCandidates);
    } else if (zone.shape === 'ring') {
      this.enemies.grid.queryRing(
        zone.center,
        (zone.innerRadius ?? 0) * mods.radiusMul,
        effRadius,
        _hitCandidates
      );
    } else {
      this.enemies.grid.queryRadius(zone.center, effRadius, _hitCandidates);
    }

    const critChance = this.upgrades.getCritChance();
    const critMul = this.upgrades.getCritMultiplier();
    const controlMul = this.upgrades.getControlDurationMultiplier();

    for (let i = 0; i < _hitCandidates.length; i++) {
      const enemy = _hitCandidates[i];
      if (!enemy.isAlive) continue;

      const isCrit = !zone.isDot && Math.random() < critChance;
      const dmg = zone.damage * mods.damageMul * (isCrit ? critMul : 1);

      const res = this.enemies.damageEnemy(enemy, dmg, {
        isCrit,
        isDot: zone.isDot,
        sourceId: zone.abilityId,
      });

      if (res.applied > 0) {
        report.hitCount++;
        report.totalDamage += res.applied;
        if (res.isCrit) report.critCount++;
        if (res.killed) {
          report.killCount++;
          report.coinsAwarded += Math.round(enemy.coinReward * mods.coinMul);
        }

        this.damageNumbers?.spawnDamage(enemy.position, res.applied, {
          targetId: enemy.id,
          color: zone.color,
          isCrit: res.isCrit,
          isKill: res.killed,
          isDot: zone.isDot,
        });
      }

      if (enemy.isAlive) {
        if (zone.slowFactor !== undefined && zone.slowDuration) {
          this.enemies.applySlow(
            enemy,
            zone.slowFactor,
            zone.slowDuration * controlMul
          );
        }
        if (zone.pullStrength || zone.knockback) {
          this.enemies.applyPullOrKnockback(
            enemy,
            zone.center.x,
            zone.center.z,
            zone.pullStrength ?? 0,
            zone.knockback ?? 0
          );
        }
      }
    }

    return report;
  }

  public applyWeaponOrItemHit(
    pos: THREE.Vector3,
    radius: number,
    dmg: number,
    color = '#ffbe3b'
  ): AbilityHitReport {
    const report: AbilityHitReport = {
      hitCount: 0,
      killCount: 0,
      totalDamage: 0,
      critCount: 0,
      coinsAwarded: 0,
      relicHealed: 0,
    };

    if (this.enemies.getAliveCount() === 0) return report;

    const mods = this.upgrades.getModifiers();
    const critChance = this.upgrades.getCritChance();
    const critMul = this.upgrades.getCritMultiplier();

    this.enemies.grid.queryRadius(pos, radius, _hitCandidates);
    for (let i = 0; i < _hitCandidates.length; i++) {
      const enemy = _hitCandidates[i];
      if (!enemy.isAlive) continue;

      const isCrit = Math.random() < critChance * 0.75;
      const finalDmg = dmg * (1 + (mods.damageMul - 1) * 0.5) * (isCrit ? critMul : 1);
      const res = this.enemies.damageEnemy(enemy, finalDmg, { isCrit });
      if (res.applied > 0) {
        report.hitCount++;
        report.totalDamage += res.applied;
        if (res.isCrit) report.critCount++;
        if (res.killed) {
          report.killCount++;
          report.coinsAwarded += Math.round(enemy.coinReward * mods.coinMul);
        }
        this.damageNumbers?.spawnDamage(enemy.position, res.applied, {
          targetId: enemy.id,
          color,
          isCrit: res.isCrit,
          isKill: res.killed,
        });
      }
      if (enemy.isAlive) {
        this.enemies.applyPullOrKnockback(enemy, pos.x, pos.z, 0, 7.5);
      }
    }

    return report;
  }

  public update(
    dt: number,
    elapsed: number,
    playerPos: THREE.Vector3,
    playerAlive: boolean,
    getGroundY: (x: number, z: number) => number,
    cameraPos?: THREE.Vector3
  ): void {
    if (this.phase === 'idle') return;
    const clampedDt = Math.min(dt, 0.08);
    this.lastGroundFn = getGroundY;

    // Always animate the Ancient Relic Crystal Pedestal while active
    this.updatePedestalVisuals(clampedDt, elapsed);

    if (this.multiKillTimer > 0) {
      this.multiKillTimer = Math.max(0, this.multiKillTimer - clampedDt);
      if (this.multiKillTimer === 0) {
        this.multiKillCount = 0;
      }
    }

    if (this.phase === 'upgrading' || this.phase === 'gameover') {
      return;
    }

    this.runElapsed += clampedDt;

    // Passive Relic HP regeneration from roguelike upgrades
    const mods = this.upgrades.getModifiers();
    if (mods.relicRegenPerSec > 0 && this.relicHp > 0 && this.relicHp < this.relicMaxHp) {
      this.relicHp = Math.min(
        this.relicMaxHp,
        this.relicHp + mods.relicRegenPerSec * clampedDt
      );
    }

    if (this.phase === 'countdown') {
      this.countdownRemaining -= clampedDt;
      if (this.countdownRemaining <= 0) {
        this.countdownRemaining = 0;
        this.phase = 'fighting';
        this.callbacks.onAnnouncement?.({
          key: `wave-start-${this.wave}`,
          eyebrow: this.isEliteWave ? 'ELITE BOSS WAVE' : 'HORDE APPROACHING',
          main: `WAVE ${this.wave}`,
          zh: this.isEliteWave
            ? `第 ${this.wave} 波 · 暗影统领降临！`
            : `第 ${this.wave} 波 · 魔物潮来袭`,
          tone: this.isEliteWave ? 'elite' : 'wave',
          duration: this.isEliteWave ? 1850 : 1350,
          priority: this.isEliteWave ? 6 : 4,
        });
        this.emitStateChange();
      }
      return;
    }

    // Fighting phase: stream queued enemies up to pool cap
    if (this.pendingSpawns.length > 0) {
      this.spawnTimer -= clampedDt;
      const alive = this.enemies.getAliveCount();
      const maxSimultaneous = Math.min(this.enemies.poolSize, 18 + this.wave * 3);
      if (this.spawnTimer <= 0 && alive < maxSimultaneous) {
        const batch = Math.min(
          this.pendingSpawns.length,
          maxSimultaneous - alive,
          this.wave >= 5 ? 3 : 2
        );
        for (let b = 0; b < batch; b++) {
          const next = this.pendingSpawns.shift();
          if (!next) break;
          this.spawnEnemyAroundRelic(next, getGroundY);
        }
        this.spawnTimer = Math.max(0.32, 1.15 - this.wave * 0.06);
      }
    }

    this.enemies.update(
      clampedDt,
      elapsed,
      playerPos,
      playerAlive,
      this.pedestal.root.position,
      getGroundY,
      cameraPos
    );

    // Check wave completion
    if (
      this.phase === 'fighting' &&
      this.pendingSpawns.length === 0 &&
      this.enemies.getAliveCount() === 0
    ) {
      this.onWaveCleared();
    }
  }

  public getSnapshot(): RelicStateSnapshot {
    return {
      phase: this.phase,
      active: this.phase !== 'idle',
      wave: this.wave,
      isEliteWave: this.isEliteWave,
      relicHp: Math.ceil(this.relicHp),
      relicMaxHp: this.relicMaxHp,
      relicHpRatio: this.relicMaxHp > 0 ? Math.max(0, this.relicHp / this.relicMaxHp) : 0,
      relicPosition: this.pedestal.root.position.clone(),
      enemiesAlive: this.enemies.getAliveCount(),
      enemiesPending: this.pendingSpawns.length,
      enemiesTotalInWave: this.waveTotalEnemies,
      kills: this.kills,
      score: this.score,
      coinsEarned: this.coinsEarned,
      elapsedTime: this.runElapsed,
      bestWave: this.bestWave,
      bestScore: this.bestScore,
      newRecord: this.newRecord,
      countdownRemaining: this.countdownRemaining,
      upgradeChoices: [...this.upgradeChoices],
      appliedUpgrades: this.upgrades.getAppliedList(),
      modifiers: this.upgrades.getModifiers(),
    };
  }

  public dispose(): void {
    this.stop();
    this.enemies.dispose();
    this.pedestal.root.parent?.remove(this.pedestal.root);
    for (let i = 0; i < this.pedestal.disposables.length; i++) {
      this.pedestal.disposables[i].dispose();
    }
    this.pedestal.disposables.length = 0;
  }

  private beginNextWave(): void {
    this.wave += 1;
    this.isEliteWave = this.wave % 3 === 0;
    this.pendingSpawns.length = 0;

    const descriptors = this.buildWaveComposition(this.wave);
    for (let i = 0; i < descriptors.length; i++) {
      this.pendingSpawns.push(descriptors[i]);
    }
    this.waveTotalEnemies = this.pendingSpawns.length;
    this.countdownRemaining = COUNTDOWN_SEC;
    this.spawnTimer = 0.2;
    this.phase = 'countdown';

    if (this.wave > this.bestWave) {
      this.bestWave = this.wave;
      this.newRecord = true;
      saveRecords({ bestWave: this.bestWave, bestScore: this.bestScore });
    }
  }

  private buildWaveComposition(wave: number): PendingSpawn[] {
    const list: PendingSpawn[] = [];
    const runnerCount = Math.min(36, 7 + wave * 3);
    const tankCount = wave === 1 ? 1 : Math.min(14, 1 + Math.floor(wave * 1.15));
    const eliteCount =
      wave % 3 === 0 ? Math.min(6, Math.floor(wave / 3)) : wave >= 7 ? 1 : 0;

    const pickTraits = (archetype: EnemyArchetype): EnemyTrait[] => {
      const traits: EnemyTrait[] = [];
      if (archetype === 'elite') {
        const t1 = ALL_TRAITS[(wave + list.length) % ALL_TRAITS.length];
        traits.push(t1);
        if (wave >= 6) {
          const t2 = ALL_TRAITS[(wave + list.length + 2) % ALL_TRAITS.length];
          if (t2 !== t1) traits.push(t2);
        }
        return traits;
      }
      const chance = wave < 2 ? 0 : Math.min(0.42, (wave - 1) * 0.065);
      if (Math.random() < chance) {
        traits.push(ALL_TRAITS[Math.floor(Math.random() * ALL_TRAITS.length)]);
      }
      return traits;
    };

    for (let i = 0; i < runnerCount; i++) {
      list.push({ archetype: 'runner', traits: pickTraits('runner') });
    }
    for (let i = 0; i < tankCount; i++) {
      list.push({ archetype: 'tank', traits: pickTraits('tank') });
    }
    for (let i = 0; i < eliteCount; i++) {
      list.push({ archetype: 'elite', traits: pickTraits('elite') });
    }

    // Shuffle so runners, tanks, and elites stream together dynamically
    for (let i = list.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = list[i];
      list[i] = list[j];
      list[j] = tmp;
    }

    return list;
  }

  private spawnEnemyAroundRelic(
    spec: PendingSpawn,
    getGroundY: (x: number, z: number) => number
  ): void {
    const angle = Math.random() * Math.PI * 2;
    const dist = 22 + Math.random() * 12;
    const sx = this.anchorX + Math.cos(angle) * dist;
    const sz = this.anchorZ + Math.sin(angle) * dist;
    const sy = getGroundY(sx, sz);

    const spawned = this.enemies.spawn(
      spec.archetype,
      sx,
      sy,
      sz,
      this.wave,
      spec.traits
    );
    if (spawned && spec.archetype === 'elite') {
      this.callbacks.onAnnouncement?.({
        key: `elite-spawn-${this.wave}`,
        eyebrow: 'HIGH THREAT',
        main: 'ELITE INCOMING',
        zh: '暗影统领已现身 · 优先集火！',
        tone: 'elite',
        duration: 1600,
        priority: 7,
      });
    }
  }

  private handleEnemyKilled(enemy: RelicEnemy): void {
    const mods = this.upgrades.getModifiers();
    this.kills += 1;
    this.score += enemy.scoreValue;
    this.checkScoreRecord();

    const coinAmt = Math.max(1, Math.round(enemy.coinReward * mods.coinMul));
    this.awardCoins(coinAmt, `击杀${enemy.archetype === 'elite' ? '暗影统领' : '魔物'}`);
    this.damageNumbers?.spawnCoin(enemy.position, coinAmt);

    this.callbacks.onEnemyDeathVfx?.(
      enemy.position.clone(),
      enemy.archetype,
      enemy.traits.includes('volatile')
    );

    // Multi-kill streak tracking
    this.multiKillCount += 1;
    this.multiKillTimer = MULTI_KILL_WINDOW;
    if (this.multiKillCount === 3) {
      this.callbacks.onAnnouncement?.({
        key: 'multikill-3',
        eyebrow: 'COMBO STREAK',
        main: 'TRIPLE KILL!',
        zh: '三连击杀！',
        tone: 'combo',
        duration: 1100,
        priority: 3,
      });
    } else if (this.multiKillCount === 6) {
      this.callbacks.onAnnouncement?.({
        key: 'multikill-6',
        eyebrow: 'UNSTOPPABLE',
        main: 'MEGA KILL!',
        zh: '六连狂暴清场！',
        tone: 'combo',
        duration: 1250,
        priority: 4,
      });
    } else if (this.multiKillCount === 10) {
      this.callbacks.onAnnouncement?.({
        key: 'multikill-10',
        eyebrow: 'LEGENDARY',
        main: 'RAMPAGE!',
        zh: '十连暴走 · 毁天灭地！',
        tone: 'elite',
        duration: 1500,
        priority: 5,
      });
    }
  }

  private handleVolatileExplosion(
    source: RelicEnemy,
    radius: number,
    damage: number
  ): void {
    // Volatile enemies splash nearby enemies too for juicy chain reactions!
    this.enemies.grid.queryRadius(source.position, radius, _hitCandidates);
    for (let i = 0; i < _hitCandidates.length; i++) {
      const other = _hitCandidates[i];
      if (!other.isAlive || other === source) continue;
      const res = this.enemies.damageEnemy(other, Math.round(damage * 0.65));
      if (res.applied > 0) {
        this.damageNumbers?.spawnDamage(other.position, res.applied, {
          targetId: other.id,
          color: '#ff6b35',
          isKill: res.killed,
        });
      }
      if (other.isAlive) {
        this.enemies.applyPullOrKnockback(
          other,
          source.position.x,
          source.position.z,
          0,
          9
        );
      }
    }
  }

  private onWaveCleared(): void {
    const mods = this.upgrades.getModifiers();
    const clearBonusCoins = Math.round((45 + this.wave * 20) * mods.coinMul);
    this.score += 350 + this.wave * 150;
    this.checkScoreRecord();
    this.awardCoins(clearBonusCoins, `第 ${this.wave} 波肃清奖励`);

    // Pause wave spawning and roll 3 Roguelike upgrade choices
    this.phase = 'upgrading';
    this.upgradeChoices = this.upgrades.rollChoices(3, this.wave);

    this.callbacks.onAnnouncement?.({
      key: `wave-clear-${this.wave}`,
      eyebrow: `+${clearBonusCoins} 🪙 BONUS`,
      main: 'WAVE CLEARED',
      zh: `第 ${this.wave} 波肃清 · 请选择强化卡牌`,
      tone: 'clear',
      duration: 1400,
      priority: 6,
    });

    this.emitStateChange();
  }

  private damageRelic(amount: number, attackerPos: THREE.Vector3): void {
    if (this.phase !== 'fighting' || this.relicHp <= 0) return;
    const applied = Math.min(this.relicHp, Math.max(1, Math.round(amount)));
    const prevRatio = this.relicHp / this.relicMaxHp;
    this.relicHp = Math.max(0, this.relicHp - applied);
    const ratio = this.relicHp / this.relicMaxHp;
    this.relicFlashTimer = 0.22;

    _tmpPos.copy(this.pedestal.root.position);
    _tmpPos.y += 2.6;
    this.damageNumbers?.spawnDamage(_tmpPos, applied, {
      targetId: 'relic-core',
      color: '#ff4d6d',
    });
    this.callbacks.onRelicDamagedVfx?.(
      attackerPos.clone(),
      applied,
      ratio <= 0.22
    );

    if (!(this.relicWarningMask & 1) && prevRatio > 0.5 && ratio <= 0.5) {
      this.relicWarningMask |= 1;
      this.callbacks.onAnnouncement?.({
        key: 'relic-warn-50',
        eyebrow: 'RELIC UNDER ATTACK',
        main: 'RELIC DAMAGED',
        zh: '遗迹水晶血量低于 50%！',
        tone: 'danger',
        duration: 1500,
        priority: 7,
      });
    }
    if (!(this.relicWarningMask & 2) && prevRatio > 0.22 && ratio <= 0.22) {
      this.relicWarningMask |= 2;
      this.callbacks.onAnnouncement?.({
        key: 'relic-warn-crit',
        eyebrow: 'CRITICAL WARNING',
        main: 'RELIC CRITICAL!',
        zh: '遗迹濒临破碎 · 立即回防！',
        tone: 'critical',
        duration: 2100,
        priority: 10,
      });
    }

    if (this.relicHp <= 0) {
      this.triggerGameOver();
    }
  }

  public healRelic(amount: number): number {
    if (this.phase === 'idle' || this.phase === 'gameover') return 0;
    const applied = Math.max(0, Math.min(this.relicMaxHp - this.relicHp, Math.round(amount)));
    if (applied <= 0) return 0;
    this.relicHp += applied;
    this.relicHealFlashTimer = 0.45;
    _tmpPos.copy(this.pedestal.root.position);
    _tmpPos.y += 2.8;
    this.damageNumbers?.spawnHeal(_tmpPos, applied, '圣物修复');
    return applied;
  }

  private triggerGameOver(): void {
    this.phase = 'gameover';
    this.pendingSpawns.length = 0;
    this.checkScoreRecord();
    saveRecords({ bestWave: this.bestWave, bestScore: this.bestScore });

    this.callbacks.onAnnouncement?.({
      key: 'relic-lost',
      eyebrow: 'LAST STAND ENDED',
      main: 'RELIC SHATTERED',
      zh: '古代遗迹已失守',
      tone: 'critical',
      duration: 2200,
      priority: 15,
    });

    this.emitStateChange();
  }

  private awardCoins(amount: number, reason: string): void {
    if (amount <= 0) return;
    this.coinsEarned += amount;
    this.callbacks.onAwardCoins?.(amount, reason);
  }

  private checkScoreRecord(): void {
    if (this.score > this.bestScore) {
      this.bestScore = this.score;
      this.newRecord = true;
    }
  }

  private updatePedestalVisuals(dt: number, elapsed: number): void {
    const ratio = this.relicMaxHp > 0 ? this.relicHp / this.relicMaxHp : 0;
    const destroyed = this.phase === 'gameover' || this.relicHp <= 0;

    if (this.relicFlashTimer > 0) {
      this.relicFlashTimer = Math.max(0, this.relicFlashTimer - dt);
    }
    if (this.relicHealFlashTimer > 0) {
      this.relicHealFlashTimer = Math.max(0, this.relicHealFlashTimer - dt);
    }

    let targetColor = COLOR_CYAN;
    let pulseFreq = 2.4;
    if (ratio <= 0.22) {
      targetColor = COLOR_CRIMSON;
      pulseFreq = 9.5;
    } else if (ratio <= 0.48) {
      targetColor = COLOR_ORANGE;
      pulseFreq = 5.5;
    } else if (ratio <= 0.72) {
      targetColor = COLOR_GOLD;
      pulseFreq = 3.5;
    }

    if (this.relicHealFlashTimer > 0) {
      targetColor = COLOR_HEAL_FLASH;
    } else if (this.relicFlashTimer > 0) {
      targetColor = COLOR_CRIMSON;
    }

    const pulse = 1 + Math.sin(elapsed * pulseFreq) * (ratio <= 0.22 ? 0.13 : 0.055);
    const hoverY = 2.75 + Math.sin(elapsed * 2.1) * 0.18;

    this.pedestal.crystal.position.y = hoverY;
    this.pedestal.crystal.rotation.y += dt * (ratio <= 0.22 ? 2.6 : 0.85);
    this.pedestal.crystal.scale.setScalar(destroyed ? 0.01 : pulse);

    this.pedestal.innerGlow.position.y = hoverY;
    this.pedestal.innerGlow.rotation.y = -this.pedestal.crystal.rotation.y * 0.7;
    this.pedestal.innerGlow.scale.setScalar(destroyed ? 0.01 : pulse * 1.06);

    this.pedestal.crystalMat.emissive.copy(targetColor);
    this.pedestal.crystalMat.emissiveIntensity = destroyed
      ? 0
      : (this.relicFlashTimer > 0 ? 3.2 : 1.6) * pulse;
    this.pedestal.innerGlowMat.color.copy(targetColor);
    this.pedestal.innerGlowMat.opacity = destroyed ? 0 : 0.22 + 0.12 * Math.abs(Math.sin(elapsed * pulseFreq));

    this.pedestal.ringMat.color.copy(targetColor);
    this.pedestal.ringMat.opacity = destroyed ? 0 : 0.55 + 0.25 * Math.abs(Math.sin(elapsed * pulseFreq));
    this.pedestal.rings[0].position.y = hoverY;
    this.pedestal.rings[1].position.y = hoverY;
    this.pedestal.rings[0].rotation.z += dt * 0.85;
    this.pedestal.rings[1].rotation.y -= dt * 0.65;

    this.pedestal.groundCircleMat.color.copy(targetColor);
    this.pedestal.groundCircleMat.opacity = destroyed ? 0 : 0.32 + 0.18 * Math.abs(Math.sin(elapsed * 2.2));
    this.pedestal.groundCircle.rotation.z = elapsed * 0.35;

    this.pedestal.beaconMat.color.copy(targetColor);
    this.pedestal.beaconMat.opacity = destroyed ? 0 : 0.11 + 0.05 * Math.sin(elapsed * 2.0);
  }

  private emitStateChange(): void {
    this.callbacks.onStateChange?.(this.getSnapshot());
  }
}
