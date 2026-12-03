import * as THREE from 'three';
import type { AiOpenWorldContext } from '../game/AiRivals';
import type { AnimalCallbacks, AnimalSpecies } from '../game/AnimalSystem';
import {
  SOLO_MELEE_REACH_BONUS,
  combatImpactTier,
  footMeleeDistanceSq,
  type CombatImpactTier,
} from '../game/CombatFeel';
import { type ItemCallbacks, getRiderWorldPos } from '../game/ItemSystem';
import type { ParticleKind, PlayerCallbacks } from '../game/PlayerPhysics';
import {
  getLapNumber,
  openWorldGroundY,
  roadToWorldAbs,
  roadX,
  signedTrackDelta,
  wrapTrackS,
} from '../game/RoadMath';
import type { CarItemEffectKind } from '../game/TrafficSystem';
import { BLOCK_SPEC_BY_ID } from '../game/VoxelWorld';
import {
  type ItemType,
  MAX_HELD_ITEMS,
  MULTI_ITEM_TTL,
  PALM_FAN_WEAPON_ID,
  type RiderRenderState,
  type TrafficCar,
  WEAPONS,
  type WeaponType,
} from '../game/types';
import {
  patrolCounterSide,
  type CounterSide,
  type FootCounterAim,
  type PatrolVisual,
  type PursuitOffenseKind,
} from '../gameplay/StreetPursuit';
import { getLang, itemName, t } from '../i18n';
import type { PackSpawnTarget } from '../net/MqttSync';
import type { BroadcastAccent } from '../ui/Hud';
import { ANIMAL_ICON_MAP, type PixelIconId } from '../ui/PixelIcons';
import type { GameContext } from './GameContext';

const BOT_BLOCK_EFFECT_RANGE_M = 35;
const BOT_BLOCK_SFX_COOLDOWN_MS = 120;
const BOT_QUIP_COOLDOWN_MS = 14_000;

export function registerCombatCoordinator(ctx: GameContext): void {
  const combatImpactPos = new THREE.Vector3();
  const combatImpactDir = new THREE.Vector3();
  const absTmp = { wx: 0, wy: 0, ws: 0 };

  function resetCombatFlow(): void {
    const st = ctx.state;
    ctx.combatFeel.reset();
    ctx.motionInterpolation.reset();
    ctx.player.clearAttackBuffer();
    st.onFootMeleeCooldown = 0;
    st.footMeleeBuffer = 0;
    st.footMeleeContact = 0;
    st.pendingFootJump = false;
    st.pendingRideWheelie = false;
    ctx.actions.clearMobileJumpPulse();
  }

  function resetStreetPursuit(): void {
    ctx.streetPursuit.reset();
    ctx.onFoot.clearPoliceDrag();
    ctx.items.clearPoliceCounterTargets();
    ctx.hud?.setStreetPursuit(0, 0, null, 0, 0);
  }

  function spawnPackWarpFx(target: PackSpawnTarget): void {
    resetStreetPursuit();
    resetCombatFlow();
    if (ctx.onFoot.state.active) {
      ctx.actions.exitPointerLockSafe();
      ctx.onFoot.mountBike();
    }
    ctx.player.spawnAt(target.s, target.x, target.speed);
    ctx.animals.setSpawnSafeOrigin(target.s);
    ctx.state.lastLap = getLapNumber(ctx.player.state.s);
    ctx.audio.playSpawnChime();
    ctx.world.spawnParticles(
      target.s,
      target.x,
      0.85,
      24,
      0x00f5d4,
      8.0,
      0.18,
      0.55,
      6,
      target.speed * 0.45
    );
    ctx.hud.showToast(t('packSpawn', { name: target.targetName }), 'cyan', 'bolt');
  }

  function findStreetPursuitCounter(reach: number, footAim?: FootCounterAim): PatrolVisual | null {
    if (ctx.relicManager?.isActive() || ctx.actions.isUiBlockingGameplay()) return null;
    const rider = ctx.player.state;
    return (
      ctx.items.findPoliceCounter(rider, reach, 0, footAim) ??
      ctx.streetPursuit.findCounter(rider, reach, 0, footAim)
    );
  }

  function getStreetPursuitCounterSide(reach: number): CounterSide {
    const car = findStreetPursuitCounter(reach);
    return car ? patrolCounterSide(ctx.player.state, car) : 0;
  }

  function applyLocalWandHit(knockX = 0) {
    const res = ctx.onFoot.state.active
      ? ctx.onFoot.applyWandHit(knockX * 0.4, 0)
      : ctx.player.applyWandHit(knockX);
    if (ctx.onFoot.state.active) {
      ctx.actions.syncLocalOnFootToPlayerState();
    }
    ctx.audio.playHit(7, false);
    if (res.triggeredCollapse) {
      ctx.audio.playWandCollapseVoice();
      ctx.world.triggerShake(0.42, 0.32);
    } else if (res.applied) {
      ctx.audio.playWandSlowVoice(res.stacks);
      ctx.world.triggerShake(0.2, 0.16);
    }
    const px = ctx.onFoot.state.active
      ? ctx.onFoot.state.wx - roadX(ctx.onFoot.state.ws)
      : ctx.player.state.x;
    const ps = ctx.onFoot.state.active ? ctx.onFoot.state.ws : ctx.player.state.s;
    const py = ctx.onFoot.state.active
      ? Math.max(
          0.9,
          ctx.onFoot.state.wy - openWorldGroundY(ctx.onFoot.state.wx, ctx.onFoot.state.ws) + 0.9
        )
      : ctx.player.state.y + 0.95;
    ctx.world.spawnParticles(
      ps,
      px,
      py,
      res.triggeredCollapse ? 18 : 10,
      res.triggeredCollapse ? 0xff9ad5 : 0xffc6ec,
      res.triggeredCollapse ? 6.4 : 4.6,
      0.16,
      0.45,
      10,
      ctx.onFoot.state.active ? 0 : ctx.player.state.speed * 0.25
    );
    return res;
  }

  function stashCurrentHeldItem(heldIndex = 0): void {
    ctx.audio.unlock();
    if (ctx.state.economyState.bagCapacity <= 0) {
      ctx.hud.showToast(t('bagFullToast'), 'gold', 'bag');
      ctx.economyModal.open('shop');
      return;
    }
    const list = ctx.player.state.heldItems;
    if (!list || list.length === 0) {
      ctx.hud.showToast(t('bagEmpty'), 'gold', 'bag');
      return;
    }
    const safeIdx = Math.max(0, Math.min(list.length - 1, heldIndex));
    const slot = list[safeIdx];
    void ctx.serverClient.stashBagItem(slot.type).then((res) => {
      if (!res.ok) {
        ctx.hud.showToast(res.error || t('bagFullToast'), 'red', 'warning');
        return;
      }
      const removeIdx = list.indexOf(slot);
      if (removeIdx >= 0) {
        list.splice(removeIdx, 1);
      } else if (list.length > 0) {
        list.shift();
      }
      if (list.length === 1) {
        list[0].ttl = MULTI_ITEM_TTL;
      }
      ctx.player.state.heldItem = list.length > 0 ? list[0].type : null;
      if (res.state) ctx.actions.syncEconomyUi(res.state);
      ctx.audio.playPickup();
      ctx.hud.showToast(t('bagStashedToast', { item: itemName(slot.type) }), 'cyan', 'bag');
    });
  }

  async function equipBagItem(bagIndex: number): Promise<boolean> {
    ctx.audio.unlock();
    const list = ctx.player.state.heldItems;
    if (list.length >= MAX_HELD_ITEMS) {
      ctx.hud.showToast(t('bagHeldFullToast'), 'gold', 'bag');
      return false;
    }
    const res = await ctx.serverClient.useBagItem(bagIndex);
    if (!res.ok || !res.item) {
      ctx.hud.showToast(res.error || '取出失败', 'red', 'warning');
      return false;
    }
    if (list.length === 1) {
      list[0].ttl = MULTI_ITEM_TTL;
    }
    list.unshift({ type: res.item, ttl: MULTI_ITEM_TTL });
    ctx.player.state.heldItem = list[0].type;
    if (res.state) ctx.actions.syncEconomyUi(res.state);
    ctx.audio.playPickup();
    ctx.hud.showToast(
      t(ctx.state.touchModeActive ? 'bagEquippedTouchToast' : 'bagEquippedToast', {
        item: itemName(res.item),
      }),
      'cyan',
      'bag'
    );
    return true;
  }

  function fireBagItem(bagIndex: number): void {
    ctx.audio.unlock();
    void ctx.serverClient.useBagItem(bagIndex).then((res) => {
      if (!res.ok || !res.item) {
        ctx.hud.showToast(res.error || '使用失败', 'red', 'warning');
        return;
      }
      if (res.state) ctx.actions.syncEconomyUi(res.state);
      ctx.economyModal.close();

      if (ctx.onFoot.state.active) {
        ctx.actions.syncLocalOnFootToPlayerState();
      }

      // Support using bagged items both on highway AND on foot while watching the live 3D view
      const shooter: RiderRenderState = ctx.onFoot.state.active
        ? {
            ...ctx.player.state,
            s: ctx.onFoot.state.ws,
            x: ctx.onFoot.state.wx - roadX(ctx.onFoot.state.ws),
            y: Math.max(
              0,
              ctx.onFoot.state.wy - openWorldGroundY(ctx.onFoot.state.wx, ctx.onFoot.state.ws)
            ),
            speed: Math.max(24, ctx.onFoot.state.moveSpeed),
            heldItem: res.item,
            heldItems: [{ type: res.item, ttl: MULTI_ITEM_TTL }],
          }
        : ctx.player.state;

      if (!ctx.onFoot.state.active) {
        ctx.player.state.heldItems.unshift({ type: res.item, ttl: MULTI_ITEM_TTL });
        ctx.player.state.heldItem = res.item;
      }
      const used = ctx.items.useHeldItem(shooter, ctx.state.combatTargets, ctx.itemCallbacks, 0);
      if (used) {
        ctx.state.guideNitroOrItemCount++;
      }
      if (used && ctx.onFoot.state.active && ctx.items.isSniperSelecting()) {
        ctx.actions.exitPointerLockSafe();
      }
    });
  }

  function useLocalHeldItem(slotIndex = 0): boolean {
    if (ctx.onFoot.state.active) {
      ctx.actions.syncLocalOnFootToPlayerState();
    }
    const used = ctx.items.useHeldItem(
      ctx.player.state,
      ctx.state.combatTargets,
      ctx.itemCallbacks,
      slotIndex
    );
    if (used) {
      ctx.state.guideNitroOrItemCount++;
    }
    if (used && ctx.onFoot.state.active && ctx.items.isSniperSelecting()) {
      ctx.actions.exitPointerLockSafe();
    }
    return used;
  }

  function canUseSoloCombatFeel(): boolean {
    return (
      ctx.mqtt.getOnlineCount() <= 1 &&
      (!ctx.relicManager?.isActive() || ctx.relicManager.canUseSoloAssist())
    );
  }

  function playLandedImpact(
    weapon: WeaponType,
    tier: CombatImpactTier,
    pos: THREE.Vector3,
    victimId?: string,
    hitCount = 1
  ): void {
    const pose = ctx.actions.getLocalPoseForVfx();
    const hit = ctx.world.vfxLocalToWorldAbs(pos);
    combatImpactDir.set(hit.wx - pose.wx, 0, -signedTrackDelta(hit.ws, pose.ws));
    if (combatImpactDir.lengthSq() < 0.001) combatImpactDir.set(pose.fwdX, 0, pose.fwdZ);
    const chain = ctx.combatFeel.addHits(hitCount);
    if (canUseSoloCombatFeel()) ctx.combatFeel.impact(tier);
    ctx.world.playCombatImpact(
      tier,
      pos,
      combatImpactDir,
      victimId,
      chain >= 8 ? 2 : chain >= 4 ? 1 : 0
    );
    ctx.audio.playCombatImpact(weapon, tier);
    ctx.audio.playComboStep(chain, 'hit');
  }

  function playRiderImpact(
    weapon: WeaponType,
    tier: CombatImpactTier,
    target: RiderRenderState,
    wp = getRiderWorldPos(target)
  ): void {
    playLandedImpact(
      weapon,
      tier,
      ctx.world.worldAbsToVfxLocal(wp.wx, wp.wy + 0.85, wp.ws, combatImpactPos),
      target.id
    );
  }

  function hitRelicWithMelee(weapon: WeaponType, point: THREE.Vector3, radius: number): number {
    if (!ctx.relicManager.isActive()) return 0;
    const damage = WEAPONS[weapon].damage;
    const hit = ctx.relicManager.applyWeaponOrItemHit(point, radius, damage * 1.15, '#fde047');
    if (hit.hitCount > 0) {
      playLandedImpact(
        weapon,
        combatImpactTier(damage, hit.killCount > 0),
        point,
        undefined,
        hit.hitCount
      );
    }
    return hit.hitCount;
  }

  function playPickupChain(): void {
    ctx.audio.playComboStep(ctx.combatFeel.addPickup(), 'pickup');
  }

  function showLocalDamageDirection(awayX: number, awayS: number, strong = false): void {
    // Camera-space bearing, corrected for the rectangular screen's conic gradient.
    const camera = ctx.world.getVfxCamera();
    const m = camera.matrixWorld.elements;
    const right = -awayX * m[0] + awayS * m[2];
    const forward = awayX * m[8] - awayS * m[10];
    ctx.vfxHud.showDamageDirection(Math.atan2(right * camera.aspect, forward), strong);
    ctx.world.flashCombatRider(ctx.player.state.id);
    ctx.audio.cueDamageFocus();
    ctx.state.localDamageCueCount++;
  }

  function showLocalDamageFrom(wx: number, ws: number, strong: boolean): void {
    const p = ctx.actions.getLocalPoseForVfx();
    showLocalDamageDirection(p.wx - wx, signedTrackDelta(p.ws, ws), strong);
  }

  function getFootMeleeReach(weapon: WeaponType): number {
    return WEAPONS[weapon].reach + (weapon === 7 ? 0.5 : 1.1);
  }

  function clearFootCounterPath(wx: number, wy: number, ws: number): boolean {
    if (!ctx.voxels.getBlockCount()) return true;
    const st = ctx.onFoot.state;
    const dx = wx - st.wx;
    const dy = wy - st.wy;
    const ds = signedTrackDelta(ws, st.ws);
    return (
      ctx.voxels.raycast(st.wx, st.wy + 0.9, st.ws, dx, dy, ds, Math.hypot(dx, dy, ds))
        ?.hitType !== 'block'
    );
  }

  function getFootCounterAim(): FootCounterAim {
    const { wx, wy, ws, yaw } = ctx.onFoot.state;
    return { wx, wy, ws, yaw, clearPath: clearFootCounterPath };
  }

  function findFootMeleeTarget(
    weapon: WeaponType,
    includeProtected = false
  ): RiderRenderState | null {
    const st = ctx.onFoot.state;
    const reach = getFootMeleeReach(weapon);
    const solo = canUseSoloCombatFeel();
    const fx = -Math.sin(st.yaw);
    const fs = Math.cos(st.yaw);
    let bestTarget: RiderRenderState | null = null;
    let bestDist = Infinity;
    const targets = ctx.state.combatTargets;
    for (let i = 0; i < targets.length; i++) {
      const target = targets[i];
      if (
        target.crashed ||
        (!includeProtected && (target.invulnTimer > 0 || target.turboShieldTimer > 0))
      ) {
        continue;
      }
      const tp = getRiderWorldPos(target);
      const dx = tp.wx - st.wx;
      const ds = signedTrackDelta(tp.ws, st.ws);
      const bonus = solo && target.isBot ? SOLO_MELEE_REACH_BONUS : 0;
      const distance = footMeleeDistanceSq(dx, tp.wy - st.wy, ds, dx * fx + ds * fs, reach + bonus);
      if (!Number.isFinite(distance) || distance > bestDist) continue;
      bestDist = distance;
      bestTarget = target;
    }
    return bestTarget;
  }

  function getFootMeleePoint(weapon: WeaponType): THREE.Vector3 {
    const st = ctx.onFoot.state;
    const ahead = Math.min(2.6, WEAPONS[weapon].reach * 0.72);
    return ctx.world.worldAbsToVfxLocal(
      st.wx - Math.sin(st.yaw) * ahead,
      st.wy + 0.9,
      st.ws + Math.cos(st.yaw) * ahead,
      ctx.state.footMeleePoint
    );
  }

  function getRelicMeleeRadius(weapon: WeaponType, extra: number): number {
    return WEAPONS[weapon].reach + extra + (canUseSoloCombatFeel() ? SOLO_MELEE_REACH_BONUS : 0);
  }

  function playMeleeWindup(weapon: WeaponType): void {
    const heavy = combatImpactTier(WEAPONS[weapon].damage) === 'heavy';
    if (heavy) ctx.audio.cueHeavyWindup();
    ctx.audio.playSwing(weapon);
    if (weapon !== 7) ctx.audio.playAttackVoice(heavy, ctx.actions.getLocalVoiceAvatarIdx());
  }

  function stepFootMelee(dt: number, blocked: boolean): void {
    const st = ctx.state;
    st.onFootMeleeCooldown = Math.max(0, st.onFootMeleeCooldown - dt);
    if (
      blocked ||
      !ctx.onFoot.state.active ||
      ctx.onFoot.isWandCollapsed() ||
      ctx.onFoot.state.knockStunTimer > 0 ||
      ctx.player.state.hp <= 0
    ) {
      st.footMeleeContact = 0;
      st.footMeleeBuffer = 0;
      return;
    }
    if (st.footMeleeContact > 0) {
      st.footMeleeContact = Math.max(0, st.footMeleeContact - dt);
      if (
        st.footMeleeContact === 0 &&
        st.footMeleeWeapon === ctx.player.state.weapon &&
        !counterStreetPursuit(
          st.footMeleeWeapon,
          getFootMeleeReach(st.footMeleeWeapon),
          0,
          getFootCounterAim()
        )
      ) {
        const spec = WEAPONS[st.footMeleeWeapon];
        const target = findFootMeleeTarget(st.footMeleeWeapon);
        if (target) {
          const tp = getRiderWorldPos(target);
          const side = tp.wx < ctx.onFoot.state.wx ? 1 : 2;
          ctx.playerCallbacks.onHitLanded(
            target,
            spec.damage,
            side,
            st.footMeleeWeapon,
            (side === 1 ? -1 : 1) * spec.knockback,
            spec.damage > 0 && target.hp <= spec.damage
          );
        }
        hitRelicWithMelee(
          st.footMeleeWeapon,
          getFootMeleePoint(st.footMeleeWeapon),
          getRelicMeleeRadius(st.footMeleeWeapon, 1.4)
        );
      }
    }
    if (st.footMeleeBuffer > 0 && st.onFootMeleeCooldown === 0 && ctx.onFoot.state.rollTimer <= 0) {
      st.footMeleeBuffer = 0;
      st.footMeleeWeapon = ctx.player.state.weapon;
      const spec = WEAPONS[st.footMeleeWeapon];
      st.onFootMeleeCooldown = spec.cooldown;
      st.footMeleeContact = combatImpactTier(spec.damage) === 'heavy' ? 0.1 : 0.065;
      ctx.onFoot.triggerSwing(st.footMeleeWeapon === PALM_FAN_WEAPON_ID);
      st.guideMeleeCount++;
      playMeleeWindup(st.footMeleeWeapon);
    } else {
      st.footMeleeBuffer = Math.max(0, st.footMeleeBuffer - dt);
    }
  }

  function spawnParticlePreset(
    kind: ParticleKind,
    s: number,
    x: number,
    y: number,
    vs = 0
  ): void {
    switch (kind) {
      case 'spark':
        ctx.world.spawnParticles(s, x, y, 8, 0xffd166, 7.2, 0.14, 0.32, 14, vs);
        break;
      case 'smoke':
        ctx.world.spawnParticles(s, x, y, 4, 0xcbd5e1, 2.6, 0.24, 0.45, -2, vs);
        break;
      case 'dust':
        ctx.world.spawnParticles(s, x, y, 5, 0xd4a373, 3.6, 0.2, 0.4, 4, vs);
        break;
      case 'nitro':
        ctx.world.spawnParticles(s, x, y, 5, 0x38e2d4, 2.2, 0.18, 0.26, 0, vs);
        break;
      case 'water':
        ctx.world.spawnParticles(s, x, y, 4, 0xbfe4ff, 4.4, 0.14, 0.28, 12, vs);
        break;
      case 'snow':
        ctx.world.spawnParticles(s, x, y, 4, 0xf0f8ff, 3.8, 0.16, 0.34, 8, vs);
        break;
      case 'crash':
        ctx.world.spawnParticles(s, x, y, 16, 0xff5d22, 10.0, 0.22, 0.56, 15, vs);
        ctx.world.spawnParticles(s, x, y + 0.15, 10, 0xffbe3b, 9.0, 0.16, 0.42, 14, vs);
        break;
    }
  }

  function getDistToLocalPlayer(wx: number, ws: number): number {
    const pose = ctx.onFoot.state.active
      ? { wx: ctx.onFoot.state.wx, ws: ctx.onFoot.state.ws }
      : ctx.player.getWorldPose();
    const dx = wx - pose.wx;
    const ds = signedTrackDelta(ws, pose.ws);
    return Math.hypot(dx, ds);
  }

  function handleBotHitPlayer(dmg: number, knockX: number, bot: RiderRenderState): void {
    if (!ctx.player.canTakeCombatHit()) return;
    const source = getRiderWorldPos(bot);
    const causedKo = ctx.player.applyExternalHit(dmg, knockX, false, canUseSoloCombatFeel());
    showLocalDamageFrom(source.wx, source.ws, causedKo || dmg >= 25);
    if (ctx.onFoot.state.active) {
      const dx = ctx.onFoot.state.wx - source.wx;
      const ds = signedTrackDelta(ctx.onFoot.state.ws, source.ws);
      const scale = 4 / (Math.hypot(dx, ds) || 1);
      ctx.onFoot.applyKnockback(dx * scale, ds * scale, causedKo ? 5.2 : 2.9);
      ctx.world.triggerLocalHitReaction(causedKo || dmg >= 25);
    }
    ctx.audio.playCombatImpact(0, combatImpactTier(dmg, causedKo));
    ctx.audio.playHurtVoice(causedKo, false, ctx.actions.getLocalVoiceAvatarIdx());
    if (causedKo) {
      ctx.audio.playCrash();
    }
    ctx.world.triggerShake(causedKo ? 0.65 : 0.32, causedKo ? 0.38 : 0.2);
    ctx.world.spawnParticles(
      ctx.player.state.s,
      ctx.player.state.x,
      0.9,
      causedKo ? 18 : 10,
      causedKo ? 0xff2a54 : 0xffd166,
      8.5,
      0.18,
      0.45,
      14,
      ctx.player.state.speed * 0.35
    );
    ctx.world.spawnHitPopup(
      causedKo ? 'KO' : 'SMACK',
      ctx.player.state.s,
      ctx.player.state.x,
      1.7
    );
    ctx.hud.showToast(
      causedKo ? t('koBy', { name: bot.name }) : t('hitBy', { name: bot.name }),
      'red',
      causedKo ? 'skull' : 'warning'
    );
  }

  const itemCallbacks: ItemCallbacks = {
    onBroadcast(text, accent = 'gold', icon?: PixelIconId) {
      ctx.hud.pushBroadcast(text, accent, icon);
    },
    onToast(text, accent = 'gold', icon?: PixelIconId) {
      ctx.hud.showToast(text, accent, icon);
    },
    onPickup(label, icon) {
      playPickupChain();
      ctx.vfxHud.showCombatNotice(label, icon);
    },
    onPublishNetEvent(ev) {
      ctx.mqtt.publishItemEvent(ev);
    },
    onHitRival(target, _item: ItemType, dmg, knockX, ko, spinOut, fromBot = false) {
      if (target.invulnTimer > 0 || target.turboShieldTimer > 0) return;
      const impactPose = getRiderWorldPos(target);
      let confirmedKo = ko;
      if (target.isBot) {
        const botKo = spinOut
          ? ctx.ai.applySpinOut(target.id, 1.3, dmg)
          : ctx.ai.applyHit(target.id, dmg, knockX);
        confirmedKo = ko || botKo;
        if (confirmedKo && !fromBot) {
          ctx.player.state.kos += 1;
          ctx.player.state.nitro = Math.min(100, ctx.player.state.nitro + 32);
          ctx.actions.awardRaceCoins('ko', 60);
        }
        if (!fromBot) {
          const assaultWeight = confirmedKo
            ? target.deliveryRole
              ? 1.2
              : 1.1
            : target.deliveryRole
              ? 0.7
              : 0.55;
          reportPursuitOffense('assault', assaultWeight);
        }
      } else if (ko && !fromBot) {
        ctx.player.state.kos += 1;
        ctx.player.state.nitro = Math.min(100, ctx.player.state.nitro + 32);
        ctx.actions.awardRaceCoins('ko', 60);
      }
      if (!fromBot) playRiderImpact(1, combatImpactTier(dmg, confirmedKo), target, impactPose);
      if (ctx.damageNumbers) {
        const vfxPos = ctx.world.worldAbsToVfxLocal(impactPose.wx, impactPose.wy, impactPose.ws);
        ctx.damageNumbers.spawnDamage(vfxPos, dmg, {
          targetId: target.id,
          color: '#ffbe3b',
          isCrit: dmg >= 60,
          isKill: confirmedKo,
        });
      }
    },
    onPoliceDragRival(target, dt, shoveX) {
      if (target.isBot) {
        ctx.ai.applyPoliceDrag(target.id, dt, shoveX);
      }
    },
    onAffectTraffic(car: TrafficCar, kind: CarItemEffectKind, dirX: number) {
      const res = ctx.traffic.applyItemEffectToCar(car.id, kind, dirX);
      if (!res.hit) return;
      if (res.isTruck) {
        if (kind === 'banana') {
          ctx.audio.playBananaSlip();
        } else if (kind === 'blast' || kind === 'trap' || kind === 'sniper') {
          ctx.audio.playTruckCrash();
        }
        ctx.world.triggerShake(kind === 'blast' ? 0.45 : 0.25, 0.22);
      }
      if (res.broadcastKey) {
        const accent = kind === 'banana' ? 'gold' : 'red';
        const icon: PixelIconId =
          kind === 'banana'
            ? 'item_banana'
            : kind === 'trap' || kind === 'sniper'
              ? 'item_trap'
              : kind === 'police'
                ? 'item_police'
                : kind === 'magnet'
                  ? 'item_magnet'
                  : 'blast';
        const msg = t(res.broadcastKey);
        ctx.hud.pushBroadcast(msg, accent, icon);
        ctx.hud.showToast(msg, accent, icon);
      }
    },
    onLocalDamage(dmg, knockX, ko, sourceLabel, popup, icon, source) {
      if (!ctx.player.canTakeCombatHit()) return;
      const before = ctx.player.state.hp;
      const isKo = ctx.player.applyExternalHit(
        dmg,
        knockX,
        ko,
        Boolean(source?.isBot && canUseSoloCombatFeel())
      );
      const strong = isKo || dmg >= 38;
      if (source) showLocalDamageFrom(source.wx, source.ws, strong);
      else showLocalDamageDirection(knockX, 0, strong);
      if (ctx.onFoot.state.active) {
        ctx.onFoot.applyKnockback(knockX * 0.65, 0, isKo ? 6.5 : 4.4);
        ctx.world.triggerLocalHitReaction(isKo || dmg >= 25);
      }
      ctx.audio.playHurtVoice(isKo, false, ctx.actions.getLocalVoiceAvatarIdx());
      if (isKo) {
        ctx.audio.playCrash();
      }
      ctx.world.triggerShake(isKo ? 0.68 : 0.36, isKo ? 0.38 : 0.22);
      if (ctx.damageNumbers) {
        const pPose = ctx.onFoot.state.active
          ? { wx: ctx.onFoot.state.wx, wy: ctx.onFoot.state.wy, ws: ctx.onFoot.state.ws }
          : ctx.player.getWorldPose();
        ctx.damageNumbers.spawnPlayerHit(
          ctx.world.worldAbsToVfxLocal(pPose.wx, pPose.wy, pPose.ws),
          before - ctx.player.state.hp
        );
      }
      const fxS = ctx.onFoot.state.active ? ctx.onFoot.state.ws : ctx.player.state.s;
      const fxX = ctx.onFoot.state.active
        ? ctx.onFoot.state.wx - roadX(fxS)
        : ctx.player.state.x;
      spawnParticlePreset(
        'crash',
        fxS,
        fxX,
        0.9,
        ctx.onFoot.state.active ? 0 : ctx.player.state.speed * 0.35
      );
      ctx.world.spawnHitPopup(popup, fxS, fxX, 1.75);
      ctx.hud.showToast(
        isKo ? t('koBy', { name: sourceLabel }) : t('hitBy', { name: sourceLabel }),
        'red',
        isKo ? 'skull' : (icon ?? 'blast')
      );
    },
    onLocalSpinOut(duration, dmg, sourceLabel, source) {
      if (!ctx.player.canTakeCombatHit()) return;
      const causedKo = ctx.player.applySpinOut(
        duration,
        dmg,
        Boolean(source?.isBot && canUseSoloCombatFeel())
      );
      if (source) showLocalDamageFrom(source.wx, source.ws, causedKo);
      else showLocalDamageDirection(0, 1, causedKo);
      if (ctx.onFoot.state.active) {
        ctx.onFoot.applyKnockback((Math.random() - 0.5) * 8, 0, 5.0);
        ctx.world.triggerLocalHitReaction(causedKo);
      }
      ctx.world.triggerShake(0.32, 0.24);
      const fxS = ctx.onFoot.state.active ? ctx.onFoot.state.ws : ctx.player.state.s;
      const fxX = ctx.onFoot.state.active
        ? ctx.onFoot.state.wx - roadX(fxS)
        : ctx.player.state.x;
      ctx.world.spawnHitPopup(causedKo ? 'KO' : 'SLIP', fxS, fxX, 1.7);
      ctx.hud.showToast(t('hitBy', { name: sourceLabel }), 'gold', 'item_banana');
      if (causedKo) {
        ctx.audio.playCrash();
      }
    },
    onLocalPoliceDrag(dt, shoveX) {
      return applyLocalPoliceDrag(dt, shoveX);
    },
    onLocalActivateTurbo(duration) {
      ctx.player.activateTurboShield(duration);
    },
    onLocalActivateMagnet(duration) {
      ctx.player.activateMagnet(duration);
    },
    onSfx(kind) {
      switch (kind) {
        case 'pickup':
          ctx.audio.playPickup();
          break;
        case 'explosion':
          ctx.audio.playExplosion();
          break;
        case 'sniperLock':
          ctx.audio.playSniperLock();
          break;
        case 'sniperShot': {
          ctx.audio.playSniperShot();
          const l = ctx.items.visuals.sniperLaser;
          ctx.world.triggerSniperBeamGlsl(
            l.fromS,
            l.fromX,
            l.fromY,
            l.toS,
            l.toX,
            l.toY,
            0x38f9ff
          );
          if (ctx.relicManager?.isActive()) {
            const absHit = roadToWorldAbs(l.toS, l.toX, l.toY, absTmp);
            const vfxHit = ctx.world.worldAbsToVfxLocal(absHit.wx, absHit.wy, absHit.ws);
            ctx.relicManager.applyWeaponOrItemHit(vfxHit, 5.2, 85, '#38f9ff');
          }
          break;
        }
        case 'siren':
          ctx.audio.playSiren();
          break;
        case 'bananaSlip':
          ctx.audio.playBananaSlip();
          break;
        case 'jet':
          ctx.audio.playJetFlyby();
          break;
        case 'boost':
          ctx.audio.playBoost();
          break;
      }
    },
    onParticles(kind, s, x, y, vs = 0) {
      spawnParticlePreset(kind, s, x, y, vs);
      if (kind === 'crash') {
        ctx.world.triggerExplosionGlsl(s, x, y, 0xff6b24, 0.95);
        if (ctx.relicManager?.isActive()) {
          const absHit = roadToWorldAbs(s, x, y, absTmp);
          const vfxHit = ctx.world.worldAbsToVfxLocal(absHit.wx, absHit.wy, absHit.ws);
          ctx.relicManager.applyWeaponOrItemHit(vfxHit, 6.2, 56, '#ff7b29');
        }
      }
    },
    onPopup(kind, s, x, y) {
      ctx.world.spawnHitPopup(kind, s, x, y);
    },
    onShake(intensity, duration = 0.24) {
      ctx.world.triggerShake(intensity, duration);
    },
  };

  function applyLocalPoliceDrag(dt: number, shoveX: number): boolean {
    if (!ctx.onFoot.state.active) return ctx.player.applyPoliceDrag(dt, shoveX);
    if (
      ctx.relicManager?.isActive() ||
      ctx.player.state.hp <= 0 ||
      ctx.player.state.turboShieldTimer > 0
    ) {
      return false;
    }
    return ctx.onFoot.applyPoliceDrag();
  }

  function reportPursuitOffense(kind: PursuitOffenseKind, weight = 0.55): void {
    if (ctx.relicManager?.isActive() || ctx.actions.isUiBlockingGameplay()) return;
    if (ctx.onFoot.state.active) {
      ctx.actions.syncLocalOnFootToPlayerState();
    }
    const res = ctx.streetPursuit.registerOffense(ctx.player.state, kind, weight);
    if (!res.escalated) return;
    ctx.audio.playSiren();
    const toastMsg =
      res.prevStars === 0
        ? t(kind === 'vandalism' ? 'pursuitVandalismTriggered' : 'pursuitAssaultTriggered')
        : res.stars === 3
          ? t('pursuitStar3Deployed')
          : t('pursuitEscalated', { stars: res.stars });
    if (res.stars === 3 && res.prevStars < 3) {
      ctx.audio.playJetFlyby();
    }
    ctx.hud.showToast(toastMsg, 'red', 'item_police');
  }

  function counterStreetPursuit(
    weapon: WeaponType,
    reach: number,
    side: CounterSide,
    footAim?: FootCounterAim
  ): boolean {
    if (ctx.relicManager?.isActive() || ctx.actions.isUiBlockingGameplay()) return false;
    const rider = ctx.player.state;
    const car =
      ctx.items.counterPolice(rider, reach, side, footAim) ??
      ctx.streetPursuit.counterPatrol(rider, reach, side, footAim);
    if (!car) return false;

    const prevStars = ctx.streetPursuit.stars;
    ctx.streetPursuit.registerCounter(rider);
    rider.nitro = Math.min(100, rider.nitro + 18);
    const impactX = roadX(car.s) + car.x;
    const impactY = openWorldGroundY(impactX, car.s) + 1;
    if (rider.onFoot) {
      ctx.onFoot.clearPoliceDrag();
    } else if (!rider.freeRoam) {
      spawnParticlePreset('spark', car.s, car.x, 1.0, rider.speed * 0.4);
      spawnParticlePreset('smoke', car.s, car.x, 0.8, rider.speed * 0.3);
    }
    playLandedImpact(
      weapon,
      combatImpactTier(WEAPONS[weapon].damage),
      ctx.world.worldAbsToVfxLocal(impactX, impactY, car.s, combatImpactPos)
    );
    ctx.audio.playSiren();
    if (ctx.streetPursuit.stars === 3 && prevStars < 3) {
      ctx.audio.playJetFlyby();
      ctx.hud.showToast(t('pursuitStar3Deployed'), 'red', 'item_police');
    } else {
      ctx.hud.showToast(t('pursuitCounterHit'), 'gold', 'item_police');
    }
    return true;
  }

  const playerCallbacks: PlayerCallbacks = {
    onAttackSwing(_side: 1 | 2, weapon: WeaponType) {
      playMeleeWindup(weapon);
    },
    onMeleeContact(side, weapon) {
      if (ctx.relicManager.isActive()) {
        const pose = ctx.onFoot.state.active
          ? {
              wx: ctx.onFoot.state.wx,
              wy: ctx.onFoot.state.wy,
              ws: ctx.onFoot.state.ws,
              yaw: ctx.onFoot.state.yaw,
            }
          : ctx.player.getWorldPose();
        const fwdX = -Math.sin(pose.yaw);
        const fwdS = Math.cos(pose.yaw);
        const rightX = Math.cos(pose.yaw);
        const rightS = Math.sin(pose.yaw);
        const sideSign = side === 1 ? -1 : 1;
        const hitVfx = ctx.world.worldAbsToVfxLocal(
          pose.wx + fwdX * 1.6 + rightX * sideSign * 1.5,
          pose.wy + 0.8,
          pose.ws + fwdS * 1.6 + rightS * sideSign * 1.5
        );
        const hits = hitRelicWithMelee(weapon, hitVfx, getRelicMeleeRadius(weapon, 1.5));
        if (hits > 0) ctx.player.state.nitro = Math.min(100, ctx.player.state.nitro + 8 * hits);
      }
    },
    onPatrolMeleeContact(side, weapon, reach) {
      return counterStreetPursuit(weapon, reach, side);
    },
    onHitLanded(
      target: RiderRenderState,
      dmg: number,
      side: 1 | 2,
      weapon: WeaponType,
      knockX: number,
      ko: boolean
    ) {
      if (target.invulnTimer > 0 || target.turboShieldTimer > 0) return;
      const impactPose = getRiderWorldPos(target);
      if (weapon === 7) {
        const wandRes = target.isBot
          ? ctx.ai.applyWandHit(target.id, knockX)
          : ctx.mqtt.applyLocalWandHitToPeer(target.id);

        if (!target.isBot) {
          ctx.mqtt.publishHit({
            to: target.id,
            dmg: 0,
            side,
            weapon: 7,
            knockX,
            ko: false,
            s: target.s,
            x: target.x,
            ...(wandRes.applied
              ? {
                  wandStacks: wandRes.stacks,
                  wandCollapse: wandRes.triggeredCollapse,
                }
              : {}),
          });
        }

        if (!wandRes.applied) return;
        playRiderImpact(7, wandRes.triggeredCollapse ? 'heavy' : 'light', target, impactPose);
        if (wandRes.triggeredCollapse) {
          ctx.audio.playWandCollapseVoice();
          ctx.world.triggerShake(0.34, 0.24);
        } else if (wandRes.applied) {
          ctx.audio.playWandSlowVoice(wandRes.stacks);
          ctx.world.triggerShake(0.18, 0.14);
        }

        const tp = getRiderWorldPos(target);
        const ps = tp.ws;
        const px = tp.wx - roadX(ps);
        const py = Math.max(0.9, tp.wy - openWorldGroundY(tp.wx, ps) + 0.9);
        ctx.world.spawnParticles(
          ps,
          px,
          py,
          wandRes.triggeredCollapse ? 18 : 10,
          wandRes.triggeredCollapse ? 0xff9ad5 : 0xffc6ec,
          wandRes.triggeredCollapse ? 6.4 : 4.6,
          0.16,
          0.45,
          10,
          target.onFoot ? 0 : target.speed * 0.25
        );
        if (target.isBot) {
          reportPursuitOffense('assault', wandRes.triggeredCollapse ? 1.1 : 0.55);
        }
        return;
      }

      let confirmedKo = ko;
      if (target.isBot) {
        if (target.onFoot) {
          const pose = ctx.actions.getLocalPoseForVfx();
          const dx = impactPose.wx - pose.wx;
          const ds = signedTrackDelta(impactPose.ws, pose.ws);
          const scale = Math.abs(knockX) / (Math.hypot(dx, ds) || 1);
          confirmedKo = ctx.ai.applyHit(target.id, dmg, dx * scale, ds * scale);
        } else {
          confirmedKo = ctx.ai.applyHit(target.id, dmg, knockX);
        }
        const assaultWeight = confirmedKo
          ? target.deliveryRole
            ? 1.2
            : 1.1
          : target.deliveryRole
            ? 0.7
            : 0.55;
        reportPursuitOffense('assault', assaultWeight);
      } else {
        ctx.mqtt.publishHit({
          to: target.id,
          dmg,
          side,
          weapon,
          knockX,
          ko,
          s: target.s,
          x: target.x,
        });
      }

      playRiderImpact(weapon, combatImpactTier(dmg, confirmedKo), target, impactPose);
      ctx.audio.playHurtVoice(confirmedKo, true, target.avatarIdx);
      if (ctx.damageNumbers) {
        const wp = impactPose;
        ctx.damageNumbers.spawnDamage(ctx.world.worldAbsToVfxLocal(wp.wx, wp.wy, wp.ws), dmg, {
          targetId: target.id,
          color: '#fde047',
          isCrit: weapon === 1,
          isKill: confirmedKo,
        });
      }

      const popupKind = confirmedKo
        ? 'KO'
        : weapon === 1
          ? 'BONK'
          : weapon === 2
            ? 'SMACK'
            : 'POW';
      ctx.world.spawnHitPopup(popupKind, target.s, target.x, target.y + 1.65);

      if (confirmedKo) {
        ctx.world.spawnParticles(
          target.s,
          target.x,
          0.9,
          20,
          0xff2a54,
          9.5,
          0.2,
          0.55,
          14,
          target.speed * 0.4
        );
        ctx.hud.showToast(t('koTarget', { name: target.name }), 'gold', 'skull');
        ctx.actions.awardRaceCoins('ko', 60);
      }
    },
    onWheelieSlam(charge: number, hitsCount: number) {
      ctx.audio.playWheelieSlam();
      ctx.world.triggerShake(0.28 + charge * 0.32, 0.22);
      if (hitsCount > 0) {
        ctx.world.spawnHitPopup('SLAM', ctx.player.state.s + 1.0, ctx.player.state.x, 1.65);
      }
    },
    onWheelieSlamHit(target: RiderRenderState, dmg: number, knockX: number, ko: boolean) {
      const impactPose = getRiderWorldPos(target);
      let confirmedKo = ko;
      if (target.isBot) {
        const botKo = ctx.ai.applyHit(target.id, dmg, knockX);
        confirmedKo = ko || botKo;
        reportPursuitOffense('assault', confirmedKo ? 1.1 : 0.65);
      } else {
        ctx.mqtt.publishHit({
          to: target.id,
          dmg,
          side: knockX < 0 ? 1 : 2,
          weapon: 1,
          knockX,
          ko,
          s: target.s,
          x: target.x,
        });
      }
      playRiderImpact(1, confirmedKo ? 'finisher' : 'heavy', target, impactPose);
      ctx.audio.playHurtVoice(confirmedKo, true, target.avatarIdx);
      ctx.world.spawnHitPopup(confirmedKo ? 'KO' : 'SLAM', target.s, target.x, target.y + 1.75);
      ctx.hud.pushBroadcast(
        t('wheelieSlamFeed', { name: ctx.player.state.name, target: target.name }),
        confirmedKo ? 'red' : 'gold',
        'bike'
      );
      if (confirmedKo) {
        ctx.hud.showToast(t('koTarget', { name: target.name }), 'gold', 'skull');
        ctx.actions.awardRaceCoins('ko', 60);
      }
    },
    onWheelieFlip() {
      ctx.world.spawnHitPopup('FLIP', ctx.player.state.s, ctx.player.state.x, 1.85);
      ctx.hud.showToast(t('wipeout'), 'red', 'blast');
      ctx.hud.pushBroadcast(t('wheelieFlipFeed', { name: ctx.player.state.name }), 'red', 'blast');
    },
    onBoostPad() {
      ctx.audio.playBoost();
      ctx.world.triggerShake(0.22, 0.22);
      ctx.world.spawnHitPopup('BOOST', ctx.player.state.s + 1.2, ctx.player.state.x, 1.55);
      ctx.hud.showToast(t('boostPad'), 'cyan', 'bolt');
      ctx.actions.awardRaceCoins('race', 10);
    },
    onNearMiss() {
      ctx.audio.playHorn();
      ctx.world.spawnParticles(
        ctx.player.state.s,
        ctx.player.state.x,
        0.7,
        8,
        0x00f5d4,
        5.5,
        0.14,
        0.34,
        6,
        ctx.player.state.speed * 0.4
      );
      ctx.hud.showToast(t('nearMiss'), 'cyan', 'bolt');
      ctx.actions.awardRaceCoins('nearmiss', 15);
    },
    onCarHorn(car: TrafficCar, distM: number) {
      ctx.actions.handleTrafficCarHorn(car, distM, true);
    },
    onCrash() {
      ctx.audio.playCrash();
      ctx.world.triggerShake(0.66, 0.4);
      ctx.hud.showToast(t('wipeout'), 'red', 'warning');
    },
    onLeaveTrack() {
      const isZh = getLang() === 'zh';
      const msg = ctx.state.touchModeActive
        ? isZh
          ? '离开赛道 · 开放世界!'
          : 'OPEN WORLD!'
        : isZh
          ? '离开赛道 · 开放世界! 按 F 下车建造'
          : 'OPEN WORLD! PRESS F TO DISMOUNT & BUILD';
      ctx.hud.showToast(msg, 'cyan', 'cube');
    },
    onReturnTrack() {
      ctx.hud.showToast(t('backToTrackToast'), 'gold', 'road');
    },
    onBlockEffect(kind, _blockType) {
      const nowMs = performance.now();
      if (kind === 'crash') {
        ctx.audio.playCrash();
        ctx.world.triggerShake(0.58, 0.34);
        spawnParticlePreset(
          'crash',
          ctx.player.state.s,
          ctx.player.state.x,
          0.7,
          ctx.player.state.speed * 0.3
        );
        ctx.world.spawnHitPopup('BONK', ctx.player.state.s, ctx.player.state.x, 1.7);
        ctx.hud.showToast(t('blockEffectCrash'), 'red', 'warning');
        ctx.state.lastBlockSlowToastMs = nowMs;
      } else if (kind === 'block') {
        ctx.audio.playHit(0, false);
        ctx.world.triggerShake(0.32, 0.2);
        spawnParticlePreset(
          'spark',
          ctx.player.state.s,
          ctx.player.state.x,
          0.65,
          ctx.player.state.speed * 0.35
        );
        if (nowMs - ctx.state.lastBlockSlowToastMs > 1800) {
          ctx.hud.showToast(t('blockEffectBlock'), 'gold', 'cube');
          ctx.state.lastBlockSlowToastMs = nowMs;
        }
      } else if (kind === 'slow') {
        if (nowMs - ctx.state.lastBlockSlowToastMs > 2400) {
          spawnParticlePreset(
            'dust',
            ctx.player.state.s,
            ctx.player.state.x,
            0.35,
            ctx.player.state.speed * 0.25
          );
          ctx.hud.showToast(t('blockEffectSlow'), 'gold', 'cube');
          ctx.state.lastBlockSlowToastMs = nowMs;
        }
      } else if (kind === 'boost') {
        if (nowMs - ctx.state.lastBlockSlowToastMs > 2400) {
          ctx.audio.playBoost();
          spawnParticlePreset(
            'nitro',
            ctx.player.state.s,
            ctx.player.state.x,
            0.45,
            ctx.player.state.speed * 0.4
          );
          ctx.hud.showToast(t('blockEffectBoost'), 'cyan', 'bolt');
          ctx.state.lastBlockSlowToastMs = nowMs;
        }
      }
    },
    onVoxelImpact(ev) {
      ctx.actions.handleVehicleVoxelImpact(ev);
    },
    onParticles(kind, s, x, y, vs = 0) {
      spawnParticlePreset(kind, s, x, y, vs);
      if (kind === 'crash') {
        ctx.world.triggerExplosionGlsl(s, x, y, 0xff6b24, 0.95);
        if (ctx.relicManager?.isActive()) {
          const absHit = roadToWorldAbs(s, x, y, absTmp);
          const vfxHit = ctx.world.worldAbsToVfxLocal(absHit.wx, absHit.wy, absHit.ws);
          ctx.relicManager.applyWeaponOrItemHit(vfxHit, 6.2, 56, '#ff7b29');
        }
      }
    },
  };

  ctx.ai.setOnDeliveryEnrage((riderName, role) => {
    ctx.audio.playRageRoar();
    ctx.world.triggerShake(0.36, 0.26);
    const line =
      role === 'meituan'
        ? t('meituanRageFeed', { name: riderName })
        : t('elemeRageFeed', { name: riderName });
    ctx.hud.pushBroadcast(line, 'red', 'flame');
    ctx.hud.showToast(t('rageHunt', { name: riderName }), 'red', 'flame');
  });

  const aiOpenWorldCtx: AiOpenWorldContext = {
    voxels: ctx.voxels,
    onBotPlaceBlock(_botId, _botName, gx, gy, gz, block) {
      const blockWx = gx + 0.5;
      const blockS = wrapTrackS(gz + 0.5);
      if (getDistToLocalPlayer(blockWx, blockS) > BOT_BLOCK_EFFECT_RANGE_M) return;

      const spec = BLOCK_SPEC_BY_ID[block];
      const blockLat = blockWx - roadX(blockS);
      const blockRelY = Math.max(0.2, gy + 0.5 - openWorldGroundY(blockWx, blockS));
      ctx.world.spawnParticles(
        blockS,
        blockLat,
        blockRelY,
        4,
        spec?.particleHex ?? 0xc4b59d,
        2.5,
        0.11,
        0.25,
        10,
        0
      );
      const nowMs = performance.now();
      if (nowMs - ctx.state.lastBotBlockSfxMs >= BOT_BLOCK_SFX_COOLDOWN_MS) {
        ctx.state.lastBotBlockSfxMs = nowMs;
        ctx.audio.playBlockPlace();
      }
    },
    onBotBreakBlock(_botId, _botName, gx, gy, gz) {
      const blockWx = gx + 0.5;
      const blockS = wrapTrackS(gz + 0.5);
      if (getDistToLocalPlayer(blockWx, blockS) > BOT_BLOCK_EFFECT_RANGE_M) return;

      const blockLat = blockWx - roadX(blockS);
      const blockRelY = Math.max(0.2, gy + 0.5 - openWorldGroundY(blockWx, blockS));
      ctx.world.spawnParticles(blockS, blockLat, blockRelY, 7, 0xc4b59d, 3.8, 0.14, 0.34, 14, 0);
      const nowMs = performance.now();
      if (nowMs - ctx.state.lastBotBlockSfxMs >= BOT_BLOCK_SFX_COOLDOWN_MS) {
        ctx.state.lastBotBlockSfxMs = nowMs;
        ctx.audio.playBlockBreak();
      }
    },
    onBotActionQuip(_botId, _botName, personality, textZh, textEn) {
      const nowMs = performance.now();
      if (nowMs - ctx.state.lastBotQuipMs < BOT_QUIP_COOLDOWN_MS) return;
      ctx.state.lastBotQuipMs = nowMs;
      const accent: BroadcastAccent =
        personality === 'kind'
          ? 'green'
          : personality === 'violent'
            ? 'red'
            : personality === 'timid'
              ? 'cyan'
              : 'gold';
      const icon: PixelIconId = personality === 'violent' ? 'warning' : 'cube';
      ctx.hud.pushBroadcast(getLang() === 'zh' ? textZh : textEn, accent, icon);
    },
  };

  const animalCallbacks: AnimalCallbacks = {
    onWarn(text: string, species: AnimalSpecies) {
      ctx.audio.playAnimalSound(species);
      const icon = ANIMAL_ICON_MAP[species];
      ctx.hud.pushBroadcast(text, 'gold', icon);
      ctx.hud.showToast(text, 'gold', icon);
    },
    onPlayerHit(species: AnimalSpecies, x: number) {
      if (!ctx.player.canTakeCombatHit()) return;
      ctx.audio.playAnimalSound(species);
      const knockDir = ctx.player.state.x >= x ? 1 : -1;
      const causedKo = ctx.player.applyExternalHit(
        24,
        knockDir * 11,
        false,
        canUseSoloCombatFeel()
      );
      showLocalDamageDirection(knockDir, 0, causedKo);
      ctx.audio.playHurtVoice(causedKo, false, ctx.actions.getLocalVoiceAvatarIdx());
      if (causedKo) {
        ctx.audio.playCrash();
      }
      ctx.world.triggerShake(causedKo ? 0.62 : 0.42, 0.28);
      spawnParticlePreset(
        'crash',
        ctx.player.state.s,
        ctx.player.state.x,
        0.7,
        ctx.player.state.speed * 0.35
      );
      ctx.world.spawnHitPopup(
        causedKo ? 'KO' : 'BONK',
        ctx.player.state.s,
        ctx.player.state.x,
        1.7
      );
      ctx.hud.showToast(t('animalHit'), 'red', ANIMAL_ICON_MAP[species]);
    },
    onAnimalDodged(species: AnimalSpecies) {
      ctx.player.state.nitro = Math.min(100, ctx.player.state.nitro + 12);
      ctx.audio.playAnimalSound(species);
      ctx.hud.showToast(t('animalDodge'), 'cyan', ANIMAL_ICON_MAP[species]);
    },
  };

  ctx.itemCallbacks = itemCallbacks;
  ctx.playerCallbacks = playerCallbacks;
  ctx.aiOpenWorldCtx = aiOpenWorldCtx;
  ctx.animalCallbacks = animalCallbacks;

  ctx.actions.resetCombatFlow = resetCombatFlow;
  ctx.actions.resetStreetPursuit = resetStreetPursuit;
  ctx.actions.spawnPackWarpFx = spawnPackWarpFx;
  ctx.actions.findStreetPursuitCounter = findStreetPursuitCounter;
  ctx.actions.getStreetPursuitCounterSide = getStreetPursuitCounterSide;
  ctx.actions.getFootMeleeReach = getFootMeleeReach;
  ctx.actions.getFootCounterAim = getFootCounterAim;
  ctx.actions.applyLocalPoliceDrag = applyLocalPoliceDrag;
  ctx.actions.reportPursuitOffense = reportPursuitOffense;
  ctx.actions.applyLocalWandHit = applyLocalWandHit;
  ctx.actions.stashCurrentHeldItem = stashCurrentHeldItem;
  ctx.actions.equipBagItem = equipBagItem;
  ctx.actions.fireBagItem = fireBagItem;
  ctx.actions.useLocalHeldItem = useLocalHeldItem;
  ctx.actions.findFootMeleeTarget = findFootMeleeTarget;
  ctx.actions.getFootMeleePoint = getFootMeleePoint;
  ctx.actions.getRelicMeleeRadius = getRelicMeleeRadius;
  ctx.actions.playMeleeWindup = playMeleeWindup;
  ctx.actions.stepFootMelee = stepFootMelee;
  ctx.actions.spawnParticlePreset = spawnParticlePreset;
  ctx.actions.handleBotHitPlayer = handleBotHitPlayer;
  ctx.actions.getDistToLocalPlayer = getDistToLocalPlayer;
  ctx.actions.canUseSoloCombatFeel = canUseSoloCombatFeel;
  ctx.actions.playLandedImpact = playLandedImpact;
  ctx.actions.playRiderImpact = playRiderImpact;
  ctx.actions.hitRelicWithMelee = hitRelicWithMelee;
  ctx.actions.playPickupChain = playPickupChain;
  ctx.actions.showLocalDamageDirection = showLocalDamageDirection;
  ctx.actions.showLocalDamageFrom = showLocalDamageFrom;
}
