import { isNearArcadeCity } from '../game/ArcadeCityLandmark';
import { MELEE_BUFFER_SEC } from '../game/CombatFeel';
import { BuildingIncomeSummary, computeBuildingIncomeSummary } from '../game/GarageSystem';
import { openWorldGroundY, roadX, signedTrackDelta } from '../game/RoadMath';
import { BLOCK_SPEC_BY_ID, BlockType, VoxelVehicleImpact, groundPlaceGy } from '../game/VoxelWorld';
import { getLang, t } from '../i18n';
import { getShieldRemainingSeconds } from '../net/ServerClient';
import type { BlueprintSelectionInfo } from '../ui/EconomyModal';
import type { GameContext } from './GameContext';

export function registerBuildCoordinator(ctx: GameContext): void {
  function countSelectedVoxels(b: {
    minX: number;
    minY: number;
    minZ: number;
    maxX: number;
    maxY: number;
    maxZ: number;
  }): number {
    let c = 0;
    for (let x = b.minX; x <= b.maxX; x++) {
      for (let y = b.minY; y <= b.maxY; y++) {
        for (let z = b.minZ; z <= b.maxZ; z++) {
          if (ctx.voxels.hasBlock(x, y, z)) c++;
        }
      }
    }
    return c;
  }

  function getBlueprintSelectionInfo(): BlueprintSelectionInfo {
    const b = ctx.blueprints.getSelectionBounds();
    return {
      pos1: ctx.blueprints.getPos1(),
      pos2: ctx.blueprints.getPos2(),
      sizeX: b?.sizeX,
      sizeY: b?.sizeY,
      sizeZ: b?.sizeZ,
      blockCount: b ? (ctx.voxels.getBlockCount() > 0 ? countSelectedVoxels(b) : 0) : undefined,
    };
  }

  function getLocalOwnerIdForIncome(): string {
    return ctx.serverClient.getAccount()?.id || 'guest_local';
  }

  function getBuildingIncomeSummary(): BuildingIncomeSummary {
    const st = ctx.state;
    const ownerId = getLocalOwnerIdForIncome();
    const ownedBlocks = ctx.voxels.countOwnedBlocks(ownerId);
    const namedCount = st.namedBuildings.filter((b) => b.ownerId === ownerId).length;
    const shieldActive = getShieldRemainingSeconds(st.economyState.shieldUntil) > 0;
    return computeBuildingIncomeSummary(
      ownedBlocks,
      namedCount,
      shieldActive,
      st.economyState.lastBuildingClaimAt ?? 0
    );
  }

  async function handleClaimBuildingIncome(isAuto = false): Promise<number> {
    const st = ctx.state;
    if (st.buildingIncomeClaiming) return 0;
    const summary = getBuildingIncomeSummary();
    if (summary.ratePerMin <= 0 || summary.nextClaimInSec > 0 || summary.pendingCoins <= 0) {
      if (!isAuto && summary.ratePerMin <= 0) {
        ctx.hud.showToast(
          st.touchModeActive
            ? '请先下车在路边放置 ≥4 块方块或命名建筑'
            : '请先按 F 下车在路边放置 ≥4 块方块或命名建筑',
          'cyan',
          'home'
        );
      }
      return 0;
    }
    st.buildingIncomeClaiming = true;
    try {
      const res = await ctx.serverClient.claimBuildingIncome(
        ctx.mqtt.getRoomInfo().room,
        summary.ownedBlocks,
        summary.namedCount
      );
      if (!res.ok || res.earnedCoins <= 0) {
        if (!isAuto && res.error) {
          ctx.hud.showToast(res.error, 'red', 'warning');
        }
        return 0;
      }
      ctx.actions.syncEconomyUi(res.state);
      ctx.audio.playFuelChime();
      const shieldTag = summary.shieldActive ? ' · 护盾+25%' : '';
      ctx.hud.showToast(`路边建筑收益 +${res.earnedCoins} 金币${shieldTag}`, 'gold', 'coin');
      return res.earnedCoins;
    } finally {
      st.buildingIncomeClaiming = false;
    }
  }

  function getBuildOriginForPlayer(): { gx: number; gy: number; gz: number } {
    if (ctx.onFoot.state.active && ctx.onFoot.state.aimHit) {
      return {
        gx: ctx.onFoot.state.aimHit.placeX,
        gy: ctx.onFoot.state.aimHit.placeY,
        gz: ctx.onFoot.state.aimHit.placeZ,
      };
    }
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
    const tx = pose.wx + fwdX * 4.0;
    const ts = pose.ws + fwdS * 4.0;
    const gx = Math.floor(tx);
    const gz = Math.floor(ts);
    return { gx, gy: groundPlaceGy(gx + 0.5, gz + 0.5), gz };
  }

  function enqueueBlockBuildPlan(
    name: string,
    blocks: readonly { dx: number; dy: number; dz: number; b: number }[],
    origin?: { gx: number; gy: number; gz: number }
  ): void {
    const st = ctx.state;
    const base = origin ?? getBuildOriginForPlayer();
    const avail: Record<number, number> = { ...st.economyState.inventory };
    let queued = 0;
    let skipped = 0;

    for (let i = 0; i < blocks.length; i++) {
      const item = blocks[i];
      const bt = Math.min(10, Math.max(1, Math.trunc(item.b))) as BlockType;
      if ((avail[bt] ?? 0) <= 0) {
        skipped++;
        continue;
      }
      avail[bt] = (avail[bt] ?? 0) - 1;
      st.pendingBuildQueue.push({
        gx: base.gx + Math.trunc(item.dx),
        gy: base.gy + Math.trunc(item.dy),
        gz: base.gz + Math.trunc(item.dz),
        b: bt,
      });
      queued++;
    }

    if (queued === 0) {
      ctx.audio.playNoStock();
      ctx.hud.showToast(t('blockNoStock', { name }), 'red', 'warning');
      return;
    }
    const msg =
      skipped > 0
        ? `${name}: 正在建造 ${queued} 块 (缺 ${skipped} 块)`
        : `${name}: 正在自动建造 ${queued} 块!`;
    ctx.hud.showToast(msg, 'cyan', 'sparkle');
  }

  function stepPendingBuildQueue(): void {
    const st = ctx.state;
    if (st.pendingBuildQueue.length === 0) return;
    const perFrame = 4;
    const acc = ctx.serverClient.getAccount();
    let placedAny = false;

    for (let n = 0; n < perFrame && st.pendingBuildQueue.length > 0; n++) {
      const item = st.pendingBuildQueue.shift()!;
      const stock = st.economyState.inventory[item.b] ?? 0;
      if (stock <= 0) continue;

      const ok = ctx.voxels.setBlock(
        item.gx,
        item.gy,
        item.gz,
        item.b,
        true,
        acc?.id || 'guest_local',
        acc?.displayName || ctx.player.state.name
      );
      if (!ok) continue;

      placedAny = true;
      const nextEco = ctx.serverClient.adjustLocalInventory(item.b, -1);
      st.economyState = nextEco;
      ctx.serverClient.sendVoxel('set', item.gx, item.gy, item.gz, item.b);
      ctx.mqtt.publishVoxelEvent({
        op: 'set',
        gx: item.gx,
        gy: item.gy,
        gz: item.gz,
        b: item.b,
        ownerId: acc?.id,
        ownerName: acc?.displayName || ctx.player.state.name,
      });

      st.buildQueueSfxCounter++;
      if (st.buildQueueSfxCounter % 3 === 1) {
        ctx.audio.playBlockPlace();
      }
      const spec = BLOCK_SPEC_BY_ID[item.b];
      const blockS = item.gz + 0.5;
      const blockLat = item.gx + 0.5 - roadX(blockS);
      const blockRelY = Math.max(0.2, item.gy + 0.5 - openWorldGroundY(item.gx + 0.5, blockS));
      ctx.world.spawnParticles(blockS, blockLat, blockRelY, 3, spec.particleHex, 2.5, 0.11, 0.22, 8, 0);
    }

    if (placedAny) {
      ctx.actions.syncEconomyUi(st.economyState);
    }
  }

  function handleContextInteract(): boolean {
    ctx.audio.unlock();
    // 1. Blueprint stamp if active blueprint preview is armed
    const activeBp = ctx.blueprints.getActivePreview();
    if (activeBp) {
      const origin = getBuildOriginForPlayer();
      ctx.blueprints.setActivePreview(null);
      enqueueBlockBuildPlan(activeBp.name, activeBp.blocks, origin);
      return true;
    }

    // 2. Open WebSSH Computer Terminal if aiming at a placed Computer Block (type 10)
    if (
      ctx.onFoot.state.active &&
      ctx.onFoot.state.aimHit?.hitType === 'block' &&
      ctx.onFoot.state.aimHit.blockType === 10
    ) {
      ctx.actions.exitPointerLockSafe();
      ctx.webSshModal.open();
      return true;
    }

    // 2b. Enter 3D Victoria Arcade when near the entrance plaza
    const pose = ctx.onFoot.state.active
      ? { wx: ctx.onFoot.state.wx, ws: ctx.onFoot.state.ws }
      : ctx.player.getWorldPose();
    if (isNearArcadeCity(pose.wx, pose.ws)) {
      ctx.actions.exitPointerLockSafe();
      ctx.audio.playUiClick();
      ctx.arcadeCityModal.openHall();
      return true;
    }

    // 3. Harvest nearby natural Resource Node
    const node = ctx.resourceNodes.getNearbyNode(pose.wx, pose.ws, 5.2);
    if (node && node.cooldown <= 0) {
      const res = ctx.resourceNodes.harvestNode(node.id);
      if (res) {
        ctx.audio.playHarvest();
        ctx.actions.playPickupChain();
        const s = node.ws;
        const lat = node.wx - roadX(s);
        ctx.world.spawnParticles(s, lat, 1.0, 14, node.colorHex, 6.0, 0.16, 0.45, 10, 0);
        const summary = res.blockRewards
          .map((r) => `${BLOCK_SPEC_BY_ID[r.b].zhName}x${r.qty}`)
          .join(' + ');
        const nodeName = getLang() === 'zh' ? node.zhName : node.enName;
        ctx.hud.showToast(
          `${t('harvestSuccess', { name: nodeName, coins: res.coinReward })} (${summary})`,
          'cyan',
          'harvest'
        );
        void ctx.serverClient
          .claimReward('harvest', res.coinReward, res.blockRewards)
          .then((r) => {
            if (r.ok && r.state) ctx.actions.syncEconomyUi(r.state);
          });
        return true;
      }
    }
    return false;
  }

  function breakAimedBlock(): boolean {
    if (!ctx.onFoot.state.active || ctx.onFoot.isWandCollapsed()) return false;
    const weapon = ctx.player.state.weapon;
    // In on-foot Attack/Combat mode (skillModeEnabled), left-click always attacks and never breaks blocks
    if (ctx.state.skillModeEnabled) {
      ctx.state.footMeleeBuffer = MELEE_BUFFER_SEC;
      return true;
    }
    const hit = ctx.onFoot.state.aimHit;
    if (
      hit?.hitType !== 'block' ||
      ctx.actions.findStreetPursuitCounter(
        ctx.actions.getFootMeleeReach(weapon),
        ctx.actions.getFootCounterAim()
      ) ||
      (weapon !== 0 &&
        (ctx.actions.findFootMeleeTarget(weapon, true) ||
          ctx.relicManager?.hasWeaponTarget(
            ctx.actions.getFootMeleePoint(weapon),
            ctx.actions.getRelicMeleeRadius(weapon, 1.4)
          )))
    ) {
      // Queue melee, never an unintended block break when the weapon recovers.
      ctx.state.footMeleeBuffer = MELEE_BUFFER_SEC;
      return true;
    }
    ctx.onFoot.triggerSwing();
    if (ctx.player.state.weapon === 7) {
      ctx.audio.playSwing(ctx.player.state.weapon);
    }
    const existingEntry = ctx.voxels.getBlockEntry(hit.gx, hit.gy, hit.gz);
    const removed = ctx.voxels.removeBlock(hit.gx, hit.gy, hit.gz);
    if (!removed) return false;

    const localOwnerId = getLocalOwnerIdForIncome();
    const isOwnBlock = Boolean(existingEntry?.ownerId && existingEntry.ownerId === localOwnerId);
    ctx.actions.reportPursuitOffense('vandalism', isOwnBlock ? 0.2 : 0.55);

    ctx.audio.playBlockBreak();
    const nextEco = ctx.serverClient.adjustLocalInventory(removed, 1);
    ctx.actions.syncEconomyUi(nextEco);

    const spec = BLOCK_SPEC_BY_ID[removed];
    const blockS = hit.gz + 0.5;
    const blockLat = hit.gx + 0.5 - roadX(blockS);
    const blockRelY = Math.max(0.2, hit.gy + 0.5 - openWorldGroundY(hit.gx + 0.5, blockS));
    ctx.world.spawnParticles(blockS, blockLat, blockRelY, 10, spec.particleHex, 5.2, 0.16, 0.38, 16, 0);
    ctx.mqtt.publishVoxelEvent({ op: 'del', gx: hit.gx, gy: hit.gy, gz: hit.gz });
    ctx.serverClient?.sendVoxel('del', hit.gx, hit.gy, hit.gz);
    ctx.onFoot.refreshAim(ctx.voxels);
    return true;
  }

  function placeAimedBlock(): boolean {
    const st = ctx.state;
    if (!ctx.onFoot.state.active || ctx.onFoot.isWandCollapsed()) return false;
    if (st.skillModeEnabled) return false;
    ctx.onFoot.refreshAim(ctx.voxels);
    const hit = ctx.onFoot.state.aimHit;
    ctx.onFoot.triggerSwing();
    if (!hit) return false;
    if (!ctx.onFoot.canPlaceAt(hit.placeX, hit.placeY, hit.placeZ, ctx.voxels)) {
      return false;
    }
    const blockType = ctx.onFoot.state.selectedBlock;
    if ((st.economyState.inventory[blockType] ?? 0) <= 0) {
      const bSpec = BLOCK_SPEC_BY_ID[blockType];
      const bName = getLang() === 'zh' ? bSpec.zhName : bSpec.enName;
      ctx.audio.playNoStock();
      ctx.hud.showToast(t('blockNoStock', { name: bName }), 'red', 'shop');
      return false;
    }
    const acc = ctx.serverClient.getAccount();
    const ownerId = acc?.id || 'guest_local';
    const ownerName = acc?.displayName || ctx.player.state.name;
    const ok = ctx.voxels.setBlock(
      hit.placeX,
      hit.placeY,
      hit.placeZ,
      blockType,
      true,
      ownerId,
      ownerName
    );
    if (!ok) return false;
    st.guideBlockPlacedCount++;
    ctx.onFoot.tryLiftOntoPlacedBlock(hit.placeX, hit.placeY, hit.placeZ, ctx.voxels);
    ctx.onFoot.refreshAim(ctx.voxels);

    const nextEco = ctx.serverClient.adjustLocalInventory(blockType, -1);
    ctx.actions.syncEconomyUi(nextEco);

    ctx.audio.playBlockPlace();
    const spec = BLOCK_SPEC_BY_ID[blockType];
    const blockS = hit.placeZ + 0.5;
    const blockLat = hit.placeX + 0.5 - roadX(blockS);
    const blockRelY = Math.max(0.2, hit.placeY + 0.5 - openWorldGroundY(hit.placeX + 0.5, blockS));
    ctx.world.spawnParticles(blockS, blockLat, blockRelY, 5, spec.particleHex, 3.0, 0.12, 0.25, 10, 0);
    ctx.mqtt.publishVoxelEvent({
      op: 'set',
      gx: hit.placeX,
      gy: hit.placeY,
      gz: hit.placeZ,
      b: blockType,
      ownerId,
      ownerName,
    });
    ctx.serverClient?.sendVoxel('set', hit.placeX, hit.placeY, hit.placeZ, blockType);
    return true;
  }

  function handleVehicleVoxelImpact(ev: VoxelVehicleImpact): void {
    const st = ctx.state;
    const spec = BLOCK_SPEC_BY_ID[ev.type];
    const blockS = ev.gz + 0.5;
    const blockLat = ev.gx + 0.5 - roadX(blockS);
    const blockRelY = Math.max(0.25, ev.gy + 0.5 - openWorldGroundY(ev.gx + 0.5, blockS));
    const viewerS = ctx.onFoot.state.active ? ctx.onFoot.state.ws : ctx.player.state.s;
    const distToViewer = Math.abs(signedTrackDelta(blockS, viewerS));

    if (ev.destroyed) {
      if (distToViewer <= 105) {
        const count = spec.brittle ? 14 : 16;
        const spread = spec.brittle ? 6.8 : 5.8;
        ctx.world.spawnParticles(
          blockS,
          blockLat,
          blockRelY,
          count,
          spec.particleHex,
          spread,
          spec.brittle ? 0.14 : 0.19,
          0.46,
          15,
          ev.vehicleSpeed * 0.35
        );
        if (spec.emissive || ev.type === 7) {
          // Extra glistening glass/neon/tech shatter sparks
          ctx.world.spawnParticles(
            blockS,
            blockLat,
            blockRelY + 0.15,
            8,
            0xffffff,
            7.5,
            0.1,
            0.32,
            12,
            ev.vehicleSpeed * 0.4
          );
        }
        const nowMs = performance.now();
        if (distToViewer <= 72 && nowMs - st.lastVehicleVoxelSfxMs > 70) {
          st.lastVehicleVoxelSfxMs = nowMs;
          ctx.audio.playBlockBreak();
          if (spec.maxHp >= 140 && ev.vehicleSpeed > 16) {
            ctx.audio.playCrash();
          }
        }
        if (distToViewer <= 28) {
          ctx.world.triggerShake(spec.brittle ? 0.12 : 0.28, 0.16);
        }
      }
      ctx.mqtt.publishVoxelEvent({ op: 'del', gx: ev.gx, gy: ev.gy, gz: ev.gz });
      ctx.serverClient?.sendVoxel('del', ev.gx, ev.gy, ev.gz);
      if (ev.source === 'player') {
        ctx.actions.reportPursuitOffense('vandalism', 0.55);
      }
      if (ctx.onFoot.state.active) {
        ctx.onFoot.refreshAim(ctx.voxels);
      }
    } else if (distToViewer <= 85) {
      // Damaged but still standing: material chips + impact sparks
      ctx.world.spawnParticles(
        blockS,
        blockLat,
        blockRelY,
        5,
        spec.particleHex,
        4.2,
        0.13,
        0.32,
        14,
        ev.vehicleSpeed * 0.2
      );
      ctx.world.spawnParticles(
        blockS,
        blockLat,
        blockRelY + 0.1,
        4,
        0xffd166,
        5.5,
        0.1,
        0.24,
        12,
        ev.vehicleSpeed * 0.22
      );
      const nowMs = performance.now();
      if (distToViewer <= 60 && nowMs - st.lastVehicleVoxelSfxMs > 120) {
        st.lastVehicleVoxelSfxMs = nowMs;
        ctx.audio.playBlockPlace();
      }
    }
  }

  function pickAimedBlock(): boolean {
    if (!ctx.onFoot.state.active) return false;
    const hit = ctx.onFoot.state.aimHit;
    if (!hit || hit.hitType !== 'block' || !hit.blockType) return false;
    ctx.onFoot.selectBlock(hit.blockType);
    ctx.audio.playPickup();
    return true;
  }

  ctx.actions.getBlueprintSelectionInfo = getBlueprintSelectionInfo;
  ctx.actions.countSelectedVoxels = countSelectedVoxels;
  ctx.actions.getLocalOwnerIdForIncome = getLocalOwnerIdForIncome;
  ctx.actions.getBuildingIncomeSummary = getBuildingIncomeSummary;
  ctx.actions.handleClaimBuildingIncome = handleClaimBuildingIncome;
  ctx.actions.getBuildOriginForPlayer = getBuildOriginForPlayer;
  ctx.actions.enqueueBlockBuildPlan = enqueueBlockBuildPlan;
  ctx.actions.stepPendingBuildQueue = stepPendingBuildQueue;
  ctx.actions.handleContextInteract = handleContextInteract;
  ctx.actions.breakAimedBlock = breakAimedBlock;
  ctx.actions.placeAimedBlock = placeAimedBlock;
  ctx.actions.pickAimedBlock = pickAimedBlock;
  ctx.actions.handleVehicleVoxelImpact = handleVehicleVoxelImpact;
}
