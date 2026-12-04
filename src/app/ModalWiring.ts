import { isNearArcadeCity } from '../game/ArcadeCityLandmark';
import type { SavedBlueprint } from '../game/BlueprintSystem';
import type { SavedCustomAvatar } from '../game/CustomAvatarSystem';
import {
  BIKE_MOD_BY_ID,
  MAX_BIKE_MOD_LEVEL,
  UNLOCKABLE_WEAPONS,
  computeGarageModifiers,
  getNextModPrice,
  isWeaponUnlocked,
  saveGarageState,
  type BikeModId,
} from '../game/GarageSystem';
import {
  AVATAR_COUNT,
  PIXEL_AVATARS,
  compressCustomAvatarFile,
  setCustomAvatar,
} from '../game/PixelAvatars';
import type { BlockType } from '../game/VoxelWorld';
import type { CameraMode } from '../game/WorldRenderer';
import type { WeaponType } from '../game/types';
import type { ArcadeGameId } from '../gameplay/arcade/arcadeTypes';
import { getLang, t, weaponName } from '../i18n';
import { type EconomyState, getShieldRemainingSeconds } from '../net/ServerClient';
import type { AiBuildBlock, AiBuilderModal } from '../ui/AiBuilderModal';
import type { ArcadeCityModal } from '../ui/ArcadeCityModal';
import type { AvatarStudioModal } from '../ui/AvatarStudioModal';
import type { EconomyModal, EconomyTab } from '../ui/EconomyModal';
import type { EmoteWheel } from '../ui/EmoteWheel';
import { Hud, type TouchInputPatch } from '../ui/Hud';
import type {
  HudCombatState,
  HudDrawerState,
  HudModalId,
  HudMode,
  HudSkillTrayState,
} from '../ui/LayoutManager';
import { MinimapHud } from '../ui/MinimapHud';
import type { OnboardingGuide, OnboardingTelemetry } from '../ui/OnboardingGuide';
import { WEAPON_ICON_MAP } from '../ui/PixelIcons';
import type { PlayersModal } from '../ui/PlayersModal';
import type { RadialWheelAim } from '../ui/RadialWheelOverlay';
import type { WebSshModal } from '../ui/WebSshModal';
import type { WorldMapModal, WorldMapSnapshot, WorldMapTab } from '../ui/WorldMapModal';
import { ABILITY_BY_ID } from '../vfx/abilities/AbilitySpecs';
import type { AbilityId } from '../vfx/types';
import {
  ONBOARDING_REWARD_COINS,
  type GameContext,
  type HudStateSnapshot,
} from './GameContext';
import {
  STORAGE_AVATAR_KEY,
  STORAGE_CUSTOM_AVATAR_KEY,
  STORAGE_ONBOARDING_REWARD_KEY,
  STORAGE_VISUAL_STYLE_KEY,
  copyTextToClipboard,
  readStorage,
  removeStorage,
  writeStorage,
} from './StorageHelpers';

export function initHudAndCoreModals(ctx: GameContext): void {
  const st = ctx.state;

  const onboardingTelemetryBuf: OnboardingTelemetry = {
    speed: 0,
    traveledM: 0,
    steeringOrThrottle: false,
    meleeAttackCount: 0,
    jumpOrWheelieCount: 0,
    skillCastCount: 0,
    nitroOrItemCount: 0,
    onFoot: false,
    blockPlacedCount: 0,
    worldMapOpen: false,
    worldMapOpenCount: 0,
    shopOpen: false,
    shopOpenCount: 0,
    uiModalOpen: false,
    relicActive: false,
    crashed: false,
  };

  function computeHudState(): HudStateSnapshot {
    const mode: HudMode = ctx.onFoot?.state.active
      ? 'on-foot'
      : ctx.player?.state.freeRoam
        ? 'free-roam'
        : 'riding';
    const combat: HudCombatState = ctx.relicManager?.isActive()
      ? 'relic'
      : ctx.abilitySystem?.getArmedAbility() !== null &&
          ctx.abilitySystem?.getArmedAbility() !== undefined
        ? 'armed'
        : 'idle';
    const drawer: HudDrawerState = ctx.hud?.isDrawerOpen() ? 'open' : 'closed';
    const skillTray: HudSkillTrayState =
      typeof ctx.vfxHud?.isExpanded === 'function'
        ? ctx.vfxHud.isExpanded()
          ? 'expanded'
          : 'collapsed'
        : document.documentElement.dataset.skillTray === 'expanded'
          ? 'expanded'
          : 'collapsed';

    let modal: HudModalId = 'none';
    if (st.vfxCombatModalState !== 'none') {
      modal = st.vfxCombatModalState;
    } else if (ctx.hud?.isHomeModalOpen()) {
      modal = 'home';
    } else if (ctx.hud?.isServerModalOpen()) {
      modal = 'server';
    } else if (ctx.worldMapModal?.isOpen()) {
      modal = 'map';
    } else if (ctx.playersModal?.isOpen()) {
      modal = 'players';
    } else if (ctx.economyModal?.isOpen()) {
      modal = 'economy';
    } else if (ctx.avatarStudioModal?.isOpen()) {
      modal = 'avatar';
    } else if (ctx.aiBuilderModal?.isOpen()) {
      modal = 'ai';
    } else if (ctx.webSshModal?.isOpen()) {
      modal = 'ssh';
    } else if (ctx.arcadeCityModal?.isOpen()) {
      modal = 'arcade';
    }

    return { mode, combat, drawer, skillTray, modal };
  }

  function syncHudState(): void {
    const hudSt = computeHudState();
    ctx.layoutManager.syncStateAttr('mode', hudSt.mode);
    ctx.layoutManager.syncStateAttr('combat', hudSt.combat);
    ctx.layoutManager.syncStateAttr('drawer', hudSt.drawer);
    ctx.layoutManager.syncStateAttr('skillTray', hudSt.skillTray);
    ctx.layoutManager.syncStateAttr('modal', hudSt.modal);

    if (hudSt.mode !== st.lastHudMode) {
      const prevMode = st.lastHudMode;
      st.lastHudMode = hudSt.mode;
      ctx.events.emit('mode:changed', { mode: hudSt.mode, prevMode });
    }
    if (hudSt.modal !== st.lastHudModal) {
      const prevModal = st.lastHudModal;
      st.lastHudModal = hudSt.modal;
      if (prevModal !== 'none') {
        ctx.events.emit('modal:state', { modal: prevModal, open: false });
      }
      if (hudSt.modal !== 'none') {
        ctx.events.emit('modal:state', { modal: hudSt.modal, open: true });
      }
    }

    if (ctx.minimapHud) {
      const tier = ctx.layoutManager.getState().tier;
      const isMobileTier = tier === 'mobile-portrait' || tier === 'mobile-landscape';
      ctx.minimapHud.setAutoCollapsed(isMobileTier && hudSt.combat === 'relic');
    }
  }

  ctx.layoutManager.subscribe((state) => {
    st.touchModeActive = state.pointer === 'coarse';
    syncHudState();
  });

  function isUiBlockingGameplay(): boolean {
    return (
      ctx.hud.isEditingName() ||
      ctx.hud.isHomeModalOpen() ||
      ctx.hud.isServerModalOpen() ||
      Boolean(ctx.webSshModal?.isOpen()) ||
      Boolean(ctx.aiBuilderModal?.isOpen()) ||
      Boolean(ctx.economyModal?.isOpen()) ||
      Boolean(ctx.worldMapModal?.isOpen()) ||
      Boolean(ctx.playersModal?.isOpen()) ||
      Boolean(ctx.avatarStudioModal?.isOpen()) ||
      Boolean(ctx.arcadeCityModal?.isOpen()) ||
      Boolean(ctx.vfxHud?.isModalOpen())
    );
  }

  function toggleMute(): boolean {
    const nextMuted = !ctx.audio.isMuted();
    ctx.audio.setMuted(nextMuted);
    ctx.hud.setMuted(nextMuted);
    return nextMuted;
  }

  function togglePixelScale(): number {
    const nextScale = ctx.world.pixelScale === 1 ? 2 : 1;
    ctx.world.setPixelScale(nextScale);
    ctx.hud.setPixelScale(nextScale);
    writeStorage(STORAGE_VISUAL_STYLE_KEY, nextScale === 2 ? 'pixel' : 'hq');
    return nextScale;
  }

  function cycleCamera(): number {
    if (ctx.onFoot.state.active) {
      const mode = ctx.onFoot.cycleCameraMode();
      ctx.hud.setOnFootCameraMode(mode);
      const key =
        mode === 0 ? 'camFpOnFoot' : mode === 1 ? 'camTpRearOnFoot' : 'camTpFrontOnFoot';
      ctx.hud.showToast(t(key), 'cyan', 'camera');
      ctx.actions.saveCurrentSessionState();
      return mode;
    }
    ctx.world.cameraMode = ((ctx.world.cameraMode + 1) % 3) as CameraMode;
    ctx.hud.setCameraMode(ctx.world.cameraMode);
    ctx.actions.saveCurrentSessionState();
    return ctx.world.cameraMode;
  }

  function exitPointerLockSafe(): void {
    try {
      if (document.pointerLockElement) {
        document.exitPointerLock?.();
      }
    } catch {
      // Ignore restricted pointer lock contexts
    }
  }

  function toggleDismount(): void {
    ctx.audio.unlock();
    if (isUiBlockingGameplay()) return;
    if (ctx.onFoot.state.active && ctx.relicManager.isActive()) {
      ctx.hud.showToast('浮空遗迹守卫中请步行作战 · 按 L 退出返回公路', 'cyan', 'temple');
      return;
    }
    if (ctx.onFoot.isWandCollapsed() || ctx.player.isWandCollapsed()) return;
    ctx.hud.cancelRadialWheels();
    ctx.motionInterpolation.reset();
    st.pendingFootJump = false;
    st.pendingRideWheelie = false;
    st.onFootMeleeCooldown = 0;
    st.footMeleeBuffer = 0;
    st.footMeleeContact = 0;
    if (!ctx.onFoot.state.active) {
      if (ctx.hud.hasStoredMaterialWheelSelection()) {
        const savedBlock = ctx.hud.getSavedMaterialBlock();
        if (savedBlock !== null) {
          ctx.onFoot.selectBlock(savedBlock);
        }
      }
      ctx.world.preloadOnFootVisual();
      const bikePose = ctx.player.parkForDismount();
      ctx.onFoot.dismountFromBike(
        bikePose.wx,
        bikePose.wy,
        bikePose.ws,
        bikePose.yaw,
        ctx.voxels
      );
      ctx.hud.setOnFootCameraMode(ctx.onFoot.state.cameraMode);
      st.touchState.left = false;
      st.touchState.right = false;
      st.touchState.brake = false;
      st.touchState.nitro = false;
      st.touchState.wheelie = false;
      st.touchState.analogSteer = null;
      st.footTouchState.forward = 0;
      st.footTouchState.strafe = 0;
      ctx.actions.clearMobileJumpPulse();
      st.footTouchState.sprint = false;
      st.dragLookPointerId = null;
      st.dragLookButton = -1;
      ctx.audio.playDismount(true);
      const isZh = getLang() === 'zh';
      const dismountMsg = st.touchModeActive
        ? isZh
          ? '已下车建造'
          : 'ON FOOT'
        : isZh
          ? '已下车建造 · F上车'
          : 'ON FOOT · LMB BREAK / RMB PLACE · F MOUNT';
      ctx.hud.showToast(dismountMsg, 'cyan', 'cube');
    } else {
      exitPointerLockSafe();
      const far = ctx.onFoot.state.distToBike > 6.0;
      const pose = far ? ctx.onFoot.summonBikeNearPlayer(ctx.voxels) : ctx.onFoot.mountBike();
      if (far) {
        ctx.onFoot.mountBike();
      }
      ctx.player.remountAt(pose.wx, pose.wy, pose.ws, pose.yaw);
      st.footTouchState.forward = 0;
      st.footTouchState.strafe = 0;
      ctx.actions.clearMobileJumpPulse();
      st.footTouchState.sprint = false;
      st.dragLookPointerId = null;
      st.dragLookButton = -1;
      ctx.audio.playDismount(false);
      ctx.hud.showToast(far ? t('summonBikeToast') : t('mountToast'), 'gold', 'bike');
    }
    ctx.actions.syncLocalOnFootToPlayerState();
    syncHudState();
    ctx.actions.saveCurrentSessionState();
  }

  function syncGarageToControllers(healAddedHp = false): void {
    const gMods = computeGarageModifiers(st.garageState);
    const relicMods = ctx.relicManager?.getModifiers();
    const prevMaxHp = ctx.player.getMaxHp();
    ctx.player.setGarageModifiers(gMods);
    ctx.player.setUnlockedWeapons(st.garageState.unlockedWeapons);
    const nextMaxHp = 100 + gMods.maxHpBonus + (relicMods?.maxHpBonus ?? 0);
    ctx.player.setMaxHp(nextMaxHp);
    if (healAddedHp && nextMaxHp > prevMaxHp && !ctx.player.state.crashed) {
      ctx.player.state.hp = Math.min(nextMaxHp, ctx.player.state.hp + (nextMaxHp - prevMaxHp));
    }
    ctx.hud?.setUnlockedWeapons(st.garageState.unlockedWeapons);
  }

  function syncEconomyUi(next: EconomyState): void {
    st.economyState = next;
    if (next.garage) {
      st.garageState = next.garage;
      saveGarageState(st.garageState);
      syncGarageToControllers(false);
    }
    const shieldSec = getShieldRemainingSeconds(next.shieldUntil);
    ctx.hud.setEconomyHud(
      next.coins,
      shieldSec,
      next.bagCapacity,
      next.savedItems.length,
      next.savedItems
    );
    ctx.hud.setInventoryCounts(next.inventory);
    ctx.events.emit('economy:updated', { coins: next.coins, shieldSec });
    ctx.aiBuilderModal?.updateInventory(next.inventory);
    if (ctx.economyModal?.isOpen()) {
      ctx.economyModal.refreshState(
        next,
        ctx.player.state.heldItems,
        st.savedBlueprints,
        ctx.actions.getBlueprintSelectionInfo(),
        st.garageState,
        ctx.player.state.weapon,
        ctx.actions.getBuildingIncomeSummary()
      );
    }
  }

  async function handleUpgradeBikeMod(modId: BikeModId): Promise<boolean> {
    const spec = BIKE_MOD_BY_ID[modId];
    const curLv = st.garageState.mods[modId] ?? 0;
    const price = getNextModPrice(st.garageState, modId);
    if (price === null || curLv >= MAX_BIKE_MOD_LEVEL) {
      ctx.hud.showToast(`${spec.zhName} 已达满级`, 'gold', 'shop');
      return false;
    }
    const res = await ctx.serverClient.upgradeGarageMod(modId, st.garageState);
    if (!res.ok) {
      ctx.hud.showToast(res.error || '金币不足', 'red', 'warning');
      return false;
    }
    st.garageState = res.garage;
    saveGarageState(st.garageState);
    syncGarageToControllers(true);
    syncEconomyUi(res.state);
    ctx.audio.playShopBuy();
    const newLv = res.level ?? st.garageState.mods[modId];
    ctx.hud.showToast(`${spec.zhName} 升级至 LV.${newLv}！`, 'gold', spec.icon);
    return true;
  }

  async function handleBuyOrEquipWeapon(weaponId: WeaponType): Promise<boolean> {
    if (isWeaponUnlocked(st.garageState, weaponId)) {
      ctx.player.cycleWeapon(weaponId);
      ctx.audio.playUiClick();
      ctx.hud.showToast(`已装备：${weaponName(weaponId)}`, 'cyan', WEAPON_ICON_MAP[weaponId]);
      if (ctx.economyModal?.isOpen()) {
        ctx.economyModal.refreshState(
          st.economyState,
          ctx.player.state.heldItems,
          st.savedBlueprints,
          ctx.actions.getBlueprintSelectionInfo(),
          st.garageState,
          ctx.player.state.weapon,
          ctx.actions.getBuildingIncomeSummary()
        );
      }
      return true;
    }
    const meta = UNLOCKABLE_WEAPONS.find((w) => w.id === weaponId);
    if (!meta) return false;
    const res = await ctx.serverClient.unlockGarageWeapon(weaponId, st.garageState);
    if (!res.ok) {
      ctx.hud.showToast(res.error || '金币不足', 'red', 'warning');
      return false;
    }
    st.garageState = res.garage;
    saveGarageState(st.garageState);
    syncGarageToControllers(false);
    ctx.player.cycleWeapon(weaponId);
    syncEconomyUi(res.state);
    ctx.audio.playShopBuy();
    ctx.hud.showToast(`已解锁并装备：${weaponName(weaponId)}！`, 'gold', WEAPON_ICON_MAP[weaponId]);
    return true;
  }

  function stepOnboardingGuide(nowMs: number): void {
    if (!ctx.onboardingGuide) return;

    if (!st.onboardingAutoStarted) {
      const bootEl = document.getElementById('vm-boot-loader');
      const bootDone =
        bootEl === null &&
        (window.__VMOTO_BOOT__ === undefined || window.__VMOTO_BOOT__.done === true);
      if (bootDone) {
        if (st.onboardingBootDoneAtMs === null) {
          st.onboardingBootDoneAtMs = nowMs;
        }
        if (nowMs - st.onboardingBootDoneAtMs >= 220) {
          st.onboardingAutoStarted = true;
          if (!ctx.onboardingGuide.isActive()) {
            ctx.onboardingGuide.start(false);
          }
        }
      }
    }

    const attackActive = ctx.player.state.attackSide !== 0;
    if (attackActive && !st.prevGuideAttackActive) {
      st.guideMeleeCount++;
    }
    st.prevGuideAttackActive = attackActive;

    const jumpWheelieActive =
      st.inputState.wheelie ||
      ctx.player.state.wheelie > 0.08 ||
      ctx.player.state.y > 0.18 ||
      (ctx.onFoot.state.active && (st.footInputBuf.jump || !ctx.onFoot.state.grounded));
    if (jumpWheelieActive && !st.prevGuideJumpWheelieActive) {
      st.guideJumpWheelieCount++;
    }
    st.prevGuideJumpWheelieActive = jumpWheelieActive;

    const nitroActive = Boolean(ctx.player.state.nitroActive || st.inputState.nitro);
    if (nitroActive && !st.prevGuideNitroActive) {
      st.guideNitroOrItemCount++;
    }
    st.prevGuideNitroActive = nitroActive;

    const mapOpen = Boolean(ctx.worldMapModal?.isOpen());
    if (mapOpen && !st.prevGuideWorldMapOpen) {
      st.guideWorldMapOpenCount++;
    }
    st.prevGuideWorldMapOpen = mapOpen;

    const shopOpen = Boolean(ctx.economyModal?.isOpen());
    if (shopOpen && !st.prevGuideShopOpen) {
      st.guideShopOpenCount++;
    }
    st.prevGuideShopOpen = shopOpen;

    if (!ctx.onboardingGuide.isActive()) return;

    const uiModalOpen = isUiBlockingGameplay();
    const steeringOrThrottle =
      !uiModalOpen &&
      (st.inputState.left ||
        st.inputState.right ||
        Math.abs(st.inputState.analogSteer ?? 0) > 0.08 ||
        st.touchState.left ||
        st.touchState.right ||
        (st.touchState.analogSteer !== null && Math.abs(st.touchState.analogSteer) > 0.08) ||
        st.pressedKeys.has('KeyW') ||
        st.pressedKeys.has('ArrowUp') ||
        st.pressedKeys.has('KeyA') ||
        st.pressedKeys.has('ArrowLeft') ||
        st.pressedKeys.has('KeyD') ||
        st.pressedKeys.has('ArrowRight'));

    onboardingTelemetryBuf.speed = ctx.onFoot.state.active
      ? ctx.onFoot.state.moveSpeed
      : Math.abs(ctx.player.state.speed);
    onboardingTelemetryBuf.traveledM = Math.max(0, ctx.player.state.s - st.initialSpawnS);
    onboardingTelemetryBuf.steeringOrThrottle = steeringOrThrottle;
    onboardingTelemetryBuf.meleeAttackCount = st.guideMeleeCount;
    onboardingTelemetryBuf.jumpOrWheelieCount = st.guideJumpWheelieCount;
    onboardingTelemetryBuf.skillCastCount = st.guideSkillCastCount;
    onboardingTelemetryBuf.nitroOrItemCount = st.guideNitroOrItemCount;
    onboardingTelemetryBuf.onFoot = ctx.onFoot.state.active;
    onboardingTelemetryBuf.blockPlacedCount = st.guideBlockPlacedCount;
    onboardingTelemetryBuf.worldMapOpen = mapOpen;
    onboardingTelemetryBuf.worldMapOpenCount = st.guideWorldMapOpenCount;
    onboardingTelemetryBuf.shopOpen = shopOpen;
    onboardingTelemetryBuf.shopOpenCount = st.guideShopOpenCount;
    onboardingTelemetryBuf.uiModalOpen = uiModalOpen;
    onboardingTelemetryBuf.relicActive = ctx.relicManager.isActive();
    onboardingTelemetryBuf.crashed = ctx.player.state.crashed;

    ctx.onboardingGuide.update(onboardingTelemetryBuf, nowMs);
  }

  ctx.actions.computeHudState = computeHudState;
  ctx.actions.syncHudState = syncHudState;
  ctx.actions.isUiBlockingGameplay = isUiBlockingGameplay;
  ctx.actions.toggleMute = toggleMute;
  ctx.actions.togglePixelScale = togglePixelScale;
  ctx.actions.cycleCamera = cycleCamera;
  ctx.actions.exitPointerLockSafe = exitPointerLockSafe;
  ctx.actions.toggleDismount = toggleDismount;
  ctx.actions.syncEconomyUi = syncEconomyUi;
  ctx.actions.syncGarageToControllers = syncGarageToControllers;
  ctx.actions.handleUpgradeBikeMod = handleUpgradeBikeMod;
  ctx.actions.handleBuyOrEquipWeapon = handleBuyOrEquipWeapon;
  ctx.actions.stepOnboardingGuide = stepOnboardingGuide;

  // Create Hud
  ctx.hud = new Hud(ctx.hudContainer, ctx.initialName, ctx.colorIdx, ctx.initialAvatar, {
    onNameChange(name: string) {
      ctx.actions.applyLocalPlayerName(name, true);
    },
    onAvatarChange(avatarIdx: number) {
      const safeIdx = ((Math.trunc(avatarIdx) % AVATAR_COUNT) + AVATAR_COUNT) % AVATAR_COUNT;
      writeStorage(STORAGE_AVATAR_KEY, String(safeIdx));
      removeStorage(STORAGE_CUSTOM_AVATAR_KEY);
      if (st.activeCustomAvatarId) {
        void ctx.serverClient?.setActiveCustomAvatar('');
        ctx.actions.applyActiveCustomAvatar(null, true);
        ctx.avatarStudioModal?.refreshSaved(st.savedCustomAvatars, '', safeIdx);
      } else {
        setCustomAvatar(ctx.mqtt.clientId, null);
        ctx.mqtt.setCustomAvatar(null);
        ctx.avatarStudioModal?.refreshSaved(
          st.savedCustomAvatars,
          st.activeCustomAvatarId,
          safeIdx
        );
      }
      ctx.player.state.avatarIdx = safeIdx;
      ctx.mqtt.setAvatar(safeIdx);
      void ctx.serverClient?.syncProfile({ avatarIdx: safeIdx });
      ctx.hud.refreshLocalAvatar();
      ctx.audio.unlock();
      ctx.audio.playSelectVoice(safeIdx);
      const meta = PIXEL_AVATARS[safeIdx];
      if (meta) {
        ctx.hud.showToast(getLang() === 'zh' ? meta.zhName : meta.name, 'gold');
      }
    },
    onCustomAvatarUpload(file: File) {
      ctx.audio.unlock();
      compressCustomAvatarFile(file)
        .then((dataUrl) => {
          writeStorage(STORAGE_CUSTOM_AVATAR_KEY, dataUrl);
          setCustomAvatar(ctx.mqtt.clientId, dataUrl);
          ctx.mqtt.setCustomAvatar(dataUrl);
          ctx.hud.refreshLocalAvatar();
          ctx.hud.showToast(t('avatarSynced'), 'cyan', 'upload');
        })
        .catch(() => {
          ctx.hud.showToast(t('avatarFailed'), 'red', 'warning');
        });
    },
    onClearCustomAvatar() {
      removeStorage(STORAGE_CUSTOM_AVATAR_KEY);
      setCustomAvatar(ctx.mqtt.clientId, null);
      ctx.mqtt.setCustomAvatar(null);
      ctx.hud.refreshLocalAvatar();
      ctx.hud.showToast(t('avatarReset'), 'gold', 'reset');
    },
    onUseItem(slotIndex = 0) {
      ctx.audio.unlock();
      ctx.actions.useLocalHeldItem(slotIndex);
    },
    onSelectSniperTarget(targetId: string) {
      ctx.audio.unlock();
      ctx.items.selectSniperTarget(targetId, ctx.player.state, st.combatTargets, ctx.itemCallbacks);
    },
    onCancelSniper() {
      ctx.items.cancelSniper();
    },
    onEditingName(editing: boolean) {
      if (editing) {
        ctx.actions.clearHeldInputs();
      }
    },
    onToggleMute() {
      ctx.audio.unlock();
      return toggleMute();
    },
    onTogglePixelScale() {
      return togglePixelScale();
    },
    onCycleCamera() {
      return cycleCamera();
    },
    onCycleWeather() {
      ctx.audio.unlock();
      return ctx.actions.triggerLocalWeatherChange();
    },
    onSelectWeapon(w: WeaponType) {
      ctx.audio.unlock();
      ctx.player.cycleWeapon(w);
    },
    onRegroupPack() {
      ctx.audio.unlock();
      const target = ctx.mqtt.computeSpawnBehindLastPlayer();
      if (target) {
        ctx.actions.spawnPackWarpFx(target);
      } else {
        ctx.hud.showToast(t('regroupNone'), 'gold', 'regroup');
      }
    },
    onGyroSteer(steer: number | null) {
      st.gyroSteer = steer;
    },
    onRoomModalToggle(open: boolean) {
      if (open) {
        ctx.actions.clearHeldInputs();
      }
      ctx.mqtt.setLobbyBrowsing(open);
      syncHudState();
    },
    onRenameRoom(title: string) {
      if (ctx.mqtt.setRoomTitle(title)) {
        ctx.hud.showToast(t('roomRenamed', { title: ctx.mqtt.roomTitle }), 'gold', 'edit');
      }
    },
    onRefreshLobbyRooms() {
      ctx.mqtt.refreshLobbyRooms();
    },
    async onJoinRoom(room: string, password: string, title = '') {
      ctx.audio.unlock();
      ctx.hud.setHomeBusy(true);
      ctx.hud.setHomeError(null);
      try {
        const res = await ctx.actions.joinGameRoom(room, password, title, true);
        ctx.hud.setHomeBusy(false);
        if (!res.ok) {
          const errKey =
            res.error === 'password_required'
              ? 'passwordRequired'
              : res.error === 'wrong_password'
                ? 'wrongPassword'
                : 'invalidRoom';
          ctx.hud.setHomeError(t(errKey));
          return;
        }
      } catch {
        ctx.hud.setHomeBusy(false);
        ctx.hud.setHomeError(t('invalidRoom'));
      }
    },
    onCopyRoomLink() {
      const roomSlug = ctx.mqtt.displayRoom;
      const baseUrl = `${window.location.origin}${window.location.pathname}`;
      let shareUrl = baseUrl;
      if (roomSlug !== 'global') {
        const params = new URLSearchParams();
        params.set('room', roomSlug);
        if (ctx.mqtt.isRoomLocked && ctx.mqtt.roomPassword) {
          params.set('pwd', ctx.mqtt.roomPassword);
        }
        shareUrl = `${baseUrl}?${params.toString()}`;
      }
      copyTextToClipboard(shareUrl);
      ctx.hud.showToast(t('linkCopied'), 'gold', 'copy');
    },
    onTouchInput(patch: TouchInputPatch) {
      ctx.audio.unlock();
      st.touchModeActive = true;
      if (patch.left !== undefined) st.touchState.left = patch.left;
      if (patch.right !== undefined) st.touchState.right = patch.right;
      if (patch.brake !== undefined) st.touchState.brake = patch.brake;
      if (patch.nitro !== undefined) st.touchState.nitro = patch.nitro;
      if (patch.wheelie !== undefined) {
        if (
          patch.wheelie &&
          !st.touchState.wheelie &&
          !ctx.onFoot.state.active &&
          !isUiBlockingGameplay()
        ) {
          st.pendingRideWheelie = true;
        }
        st.touchState.wheelie = patch.wheelie;
      }
      if ('analogSteer' in patch) {
        st.touchState.analogSteer = patch.analogSteer ?? null;
      }
      if (patch.attackLeft !== undefined) {
        if (patch.attackLeft && !st.touchState.attackLeft && !isUiBlockingGameplay()) {
          ctx.player.queueAttack(1);
          ctx.hud.flashTapAttack('left');
        }
        st.touchState.attackLeft = patch.attackLeft;
      }
      if (patch.attackRight !== undefined) {
        if (patch.attackRight && !st.touchState.attackRight && !isUiBlockingGameplay()) {
          ctx.player.queueAttack(2);
          ctx.hud.flashTapAttack('right');
        }
        st.touchState.attackRight = patch.attackRight;
      }
      if (patch.attackAuto !== undefined) {
        if (patch.attackAuto && !isUiBlockingGameplay()) {
          ctx.player.queueAttack(0);
          ctx.hud.flashTapAttack(ctx.player.state.attackSide === 1 ? 'left' : 'right');
        }
        st.touchState.attackAuto = false;
      }
    },
    onToggleDismount() {
      toggleDismount();
    },
    onReturnToTrack() {
      ctx.actions.returnToTrack();
    },
    onSelectBlock(block: BlockType) {
      ctx.audio.unlock();
      ctx.onFoot.selectBlock(block);
    },
    onBreakBlock() {
      ctx.audio.unlock();
      if (isUiBlockingGameplay()) return;
      ctx.actions.breakAimedBlock();
    },
    onPlaceBlock() {
      ctx.audio.unlock();
      if (isUiBlockingGameplay()) return;
      ctx.actions.placeAimedBlock();
    },
    onClearBlocks() {
      ctx.audio.unlock();
      ctx.voxels.clearAll();
      ctx.serverClient?.sendVoxel('clear');
      ctx.audio.playBlockBreak();
      ctx.hud.showToast(t('buildCleared'), 'gold', 'cube');
    },
    onFootTouchInput(patch) {
      ctx.audio.unlock();
      st.touchModeActive = true;
      if (patch.forward !== undefined) st.footTouchState.forward = patch.forward;
      if (patch.strafe !== undefined) st.footTouchState.strafe = patch.strafe;
      if (patch.jump !== undefined) {
        if (
          patch.jump &&
          !st.footTouchState.jump &&
          ctx.onFoot.state.active &&
          !isUiBlockingGameplay()
        ) {
          st.pendingFootJump = true;
        }
        st.footTouchState.jump = patch.jump;
      }
      if (patch.sprint !== undefined) st.footTouchState.sprint = patch.sprint;
    },
    onServerModalToggle(open: boolean) {
      if (open) {
        exitPointerLockSafe();
        ctx.actions.clearHeldInputs();
        if (ctx.serverClient.isAuthenticated()) {
          void ctx.actions.refreshGuestMigrationPreview(false);
        } else {
          ctx.serverClient.setGuestProfileMeta({
            displayName: ctx.player.state.name,
            colorIdx: ctx.player.state.colorIdx,
            avatarIdx: ctx.player.state.avatarIdx,
            kos: ctx.player.state.kos,
          });
          void ctx.serverClient.pushGuestProfileToCloud();
        }
      }
      syncHudState();
    },
    async onSaveServerUrl(url: string) {
      const saved = ctx.serverClient.setServerUrl(url);
      ctx.hud.showToast(t('serverSavedToast', { url: saved }), 'cyan', 'server');
      return ctx.serverClient.pingServer(saved);
    },
    async onResetServerUrl() {
      const saved = ctx.serverClient.resetDefaultServerUrl();
      ctx.hud.showToast(t('serverSavedToast', { url: saved }), 'cyan', 'server');
      return ctx.serverClient.pingServer(saved);
    },
    async onPingServer(url?: string) {
      return ctx.serverClient.pingServer(url);
    },
    async onAccountLogin(username: string, password: string) {
      ctx.serverClient.setGuestProfileMeta({
        displayName: ctx.player.state.name,
        colorIdx: ctx.player.state.colorIdx,
        avatarIdx: ctx.player.state.avatarIdx,
        kos: ctx.player.state.kos,
      });
      const res = await ctx.serverClient.login(username, password);
      if (res.ok && res.account) {
        ctx.actions.applyLoggedInAccount(res.account);
        ctx.hud.showToast(
          t('accountLoggedInToast', { name: res.account.displayName || res.account.username }),
          'cyan',
          'user'
        );
        void ctx.actions.refreshGuestMigrationPreview(true);
      }
      return { ok: res.ok, error: res.error };
    },
    async onAccountRegister(username: string, password: string, displayName: string) {
      ctx.serverClient.setGuestProfileMeta({
        displayName: ctx.player.state.name,
        colorIdx: ctx.player.state.colorIdx,
        avatarIdx: ctx.player.state.avatarIdx,
        kos: ctx.player.state.kos,
      });
      const res = await ctx.serverClient.register(
        username,
        password,
        displayName,
        ctx.player.state.colorIdx,
        ctx.player.state.avatarIdx
      );
      if (res.ok && res.account) {
        ctx.actions.applyLoggedInAccount(res.account);
        ctx.hud.showToast(
          t('accountCreatedToast', { name: res.account.displayName || res.account.username }),
          'gold',
          'user'
        );
        void ctx.actions.refreshGuestMigrationPreview(true);
      }
      return { ok: res.ok, error: res.error };
    },
    async onMigrateGuestData() {
      const res = await ctx.serverClient.migrateGuestToAccount();
      if (!res.ok) {
        return { ok: false, error: res.error };
      }
      if (res.account) {
        ctx.hud.setAccountState(res.account);
      }
      if (res.state) {
        syncEconomyUi(res.state);
      }
      ctx.hud.setFingerprintState(ctx.serverClient.getBrowserFingerprint(), null);
      if (res.result?.alreadyMigrated && !res.result.migrated) {
        ctx.hud.showToast(t('migrateAlreadyDone'), 'gold', 'user');
        return { ok: true, summary: t('migrateAlreadyDone') };
      }
      const summary = ctx.actions.formatMigrationSummary(res.result);
      ctx.hud.showToast(t('migrateDoneToast', { summary }), 'gold', 'user');
      void ctx.actions.refreshEconomyAndBlueprints();
      return { ok: true, summary };
    },
    onAccountLogout() {
      ctx.serverClient.logout();
      ctx.hud.setFingerprintState(ctx.serverClient.getBrowserFingerprint(), null);
      ctx.hud.showToast(t('accountLoggedOutToast'), 'gold', 'user');
      void ctx.serverClient
        .hydrateGuestFromFingerprint()
        .then(() => ctx.actions.refreshEconomyAndBlueprints());
    },
    onOpenEconomy(tab?: EconomyTab) {
      ctx.audio.unlock();
      ctx.audio.playUiClick();
      ctx.economyModal.open(tab ?? 'shop');
    },
    onOpenAiBuilder() {
      ctx.audio.unlock();
      ctx.audio.playUiClick();
      ctx.aiBuilderModal.open(st.economyState.inventory);
    },
    onInteract() {
      if (isUiBlockingGameplay()) return;
      ctx.actions.handleContextInteract();
    },
    onStashItem() {
      ctx.actions.stashCurrentHeldItem();
    },
    onFireBagItem(bagIndex: number) {
      ctx.actions.fireBagItem(bagIndex);
    },
    onEquipBagItem(bagIndex: number) {
      void ctx.actions.equipBagItem(bagIndex);
    },
    onOpenWorldMap() {
      ctx.audio.unlock();
      ctx.audio.playUiClick();
      ctx.playersModal?.close();
      ctx.worldMapModal.open(st.intruderRecords.length > 0 ? 'intruders' : 'markers');
      ctx.worldMapModal.updateData(
        ctx.actions.buildWorldMapSnapshot(ctx.mqtt.getRemoteRiders())
      );
      void ctx.actions.refreshMapAndIntruders();
    },
    onOpenPlayers() {
      ctx.audio.unlock();
      ctx.audio.playUiClick();
      ctx.worldMapModal?.close();
      ctx.playersModal.open(ctx.actions.buildWorldMapSnapshot(ctx.mqtt.getRemoteRiders()));
      void ctx.actions.refreshMapAndIntruders();
    },
    onOpenAvatarStudio() {
      ctx.audio.unlock();
      ctx.audio.playUiClick();
      ctx.avatarStudioModal.open(
        st.savedCustomAvatars,
        st.activeCustomAvatarId,
        ctx.player.state.avatarIdx
      );
    },
    onOpenArcadeCity() {
      ctx.audio.unlock();
      ctx.audio.playUiClick();
      ctx.arcadeCityModal.open();
    },
    onCancelNavigation() {
      ctx.actions.cancelNavigation(false);
    },
    onDrawerToggle() {
      syncHudState();
    },
    onTogglePerf() {
      if (!ctx.vfxHud) return false;
      const next = !ctx.vfxHud.isPerfVisible();
      ctx.vfxHud.setPerfVisible(next);
      return next;
    },
    onToggleSkillMode() {
      if (!ctx.onFoot.state.active) return;
      ctx.audio.unlock();
      ctx.audio.playUiClick();
      st.skillModeEnabled = !st.skillModeEnabled;
      ctx.vfxHud.setSkillModeEnabled(st.skillModeEnabled);
      ctx.hud.setBuildHotbarSkillFocus(st.skillModeEnabled);
      const isTouchUi =
        st.touchModeActive || document.documentElement.dataset.pointer === 'coarse';
      ctx.hud.showToast(
        st.skillModeEnabled
          ? isTouchUi
            ? getLang() === 'zh'
              ? '已切至攻击模式（主位攻击 · 长按放技能）'
              : 'Attack mode (Primary: Attack · Hold: Skills)'
            : '已切至攻击模式 (左键攻击 / 1-0 技能 · 按 ` 切建造)'
          : isTouchUi
            ? getLang() === 'zh'
              ? '已切至建造模式（主位放方块 · 副位拆方块）'
              : 'Build mode (Primary: Place · Side: Break)'
            : '已切至建造模式 (左键拆方块 / 右键放方块 · 按 ` 切攻击)',
        st.skillModeEnabled ? 'cyan' : 'gold',
        st.skillModeEnabled ? 'bolt' : 'brick'
      );
      syncHudState();
    },
    onCastAbility(id: AbilityId, aim?: RadialWheelAim | null) {
      ctx.audio.unlock();
      st.radialSkillAimState = null;
      if (isUiBlockingGameplay() || !ctx.abilitySystem || !ctx.vfxHud) return;
      ctx.abilitySystem.selectAbility(id);
      ctx.vfxHud.setSelectedAbility(id);
      ctx.actions.castLocalAbility(id, aim ? { aim } : undefined);
    },
    onSkillWheelAimChange(id: AbilityId, aim: RadialWheelAim | null) {
      if (!aim || isUiBlockingGameplay()) {
        st.radialSkillAimState = null;
        return;
      }
      if (!st.radialSkillAimState || st.radialSkillAimState.abilityId !== id) {
        st.radialAimRevealTimer = 0;
      }
      st.radialSkillAimState = { abilityId: id, aim };
    },
    onWheelOpen() {
      ctx.audio.unlock();
      ctx.audio.playWheelOpen();
    },
    onWheelTick(layer: number, isLayerSwitch: boolean) {
      ctx.audio.unlock();
      ctx.audio.playWheelTick(layer, isLayerSwitch);
    },
    onWheelLock() {
      ctx.audio.unlock();
      ctx.audio.playWheelLock();
    },
    onWheelConfirm() {
      ctx.audio.unlock();
      ctx.audio.playWheelConfirm();
    },
    onWheelClose(cancelled: boolean) {
      ctx.audio.unlock();
      ctx.audio.playWheelClose(cancelled);
      if (cancelled) {
        st.radialSkillAimState = null;
      }
    },
    getAbilityCooldown(id: AbilityId) {
      if (!ctx.abilitySystem) return null;
      const rem = ctx.abilitySystem.getCooldownRemaining(id);
      const ratio = ctx.abilitySystem.getCooldownRatio(id);
      const total = ratio > 0.001 ? rem / ratio : ABILITY_BY_ID[id].cooldown;
      return { remaining: rem, total };
    },
    onReplayTutorial() {
      ctx.audio.unlock();
      ctx.audio.playUiClick();
      st.onboardingAutoStarted = true;
      ctx.onboardingGuide?.start(true);
    },
  });

  if (ctx.hud.hasStoredMaterialWheelSelection()) {
    const restoredBlock = ctx.hud.getSavedMaterialBlock();
    if (restoredBlock !== null) {
      ctx.onFoot.selectBlock(restoredBlock);
    }
  }

  ctx.layoutManager.attachHudRoot(ctx.hud.getRootEl());

  // Lazy OnboardingGuide (loaded after boot only for first-time players or Replay Tutorial)
  {
    let guideInstance: OnboardingGuide | null = null;
    let guideLoading: Promise<OnboardingGuide | null> | null = null;
    let pendingForceStart: boolean | null = null;

    const isGuideStoredFinished = (): boolean => {
      try {
        const raw = window.localStorage.getItem('vibemoto_onboarding_v2');
        if (!raw) return false;
        const parsed = JSON.parse(raw) as { completed?: boolean; skipped?: boolean };
        return Boolean(parsed?.completed || parsed?.skipped);
      } catch {
        return false;
      }
    };

    const ensureGuideLoaded = (): Promise<OnboardingGuide | null> => {
      if (guideInstance) return Promise.resolve(guideInstance);
      if (!guideLoading) {
        guideLoading = import('../ui/OnboardingGuide')
          .then(({ OnboardingGuide: Ctor }) => {
            guideInstance = new Ctor(ctx.hudContainer, {
              onStepComplete() {
                ctx.audio.playPickup();
              },
              onComplete() {
                const alreadyRewarded = readStorage(STORAGE_ONBOARDING_REWARD_KEY) === '1';
                if (!alreadyRewarded) {
                  writeStorage(STORAGE_ONBOARDING_REWARD_KEY, '1');
                  ctx.actions.awardRaceCoins('race', ONBOARDING_REWARD_COINS);
                  ctx.audio.playLapComplete();
                  ctx.hud.showToast(
                    t('onboardingCompleteToast', { coins: ONBOARDING_REWARD_COINS }),
                    'gold',
                    'flag'
                  );
                } else {
                  ctx.audio.playPickup();
                  ctx.hud.showToast(t('onboardingCompleteReplayToast'), 'cyan', 'flag');
                }
              },
            });
            if (pendingForceStart !== null) {
              const force = pendingForceStart;
              pendingForceStart = null;
              guideInstance.start(force);
            }
            return guideInstance;
          })
          .catch(() => {
            guideLoading = null;
            pendingForceStart = null;
            return null;
          });
      }
      return guideLoading;
    };

    ctx.onboardingGuide = {
      isActive: () => guideInstance?.isActive() ?? false,
      hasFinished: () => (guideInstance ? guideInstance.hasFinished() : isGuideStoredFinished()),
      start(force = false) {
        if (!force && !guideInstance && isGuideStoredFinished()) return;
        if (guideInstance) {
          guideInstance.start(force);
          return;
        }
        pendingForceStart = force || pendingForceStart === true;
        void ensureGuideLoaded();
      },
      restart() {
        ctx.onboardingGuide.start(true);
      },
      skip() {
        pendingForceStart = null;
        guideInstance?.skip();
      },
      reset() {
        guideInstance?.reset();
      },
      completeCurrentStep: () => guideInstance?.completeCurrentStep() ?? false,
      refreshLang() {
        guideInstance?.refreshLang();
      },
      update(telemetry: OnboardingTelemetry, nowMs: number) {
        guideInstance?.update(telemetry, nowMs);
      },
      destroy() {
        pendingForceStart = null;
        guideInstance?.destroy();
      },
    } as unknown as OnboardingGuide;
  }

  // Lazy EmoteWheel (loaded on first dismount / pressing B, co-bundled in onfoot-avatar)
  {
    let emoteInstance: EmoteWheel | null = null;
    let emoteLoading: Promise<EmoteWheel | null> | null = null;
    let pendingVisible = false;
    let pendingOpen = false;
    let pendingSelectIdx: number | null = null;
    let pendingMobileJump: { btn: HTMLButtonElement; onTap: (heldMs: number) => void } | null =
      null;
    let pendingActiveEmote: Parameters<EmoteWheel['setActiveEmote']>[0] = null;
    let pendingStance: {
      stance: Parameters<EmoteWheel['setStanceState']>[0];
      sliding: boolean;
      rolling: boolean;
    } | null = null;

    const ensureEmoteLoaded = (): Promise<EmoteWheel | null> => {
      if (emoteInstance) return Promise.resolve(emoteInstance);
      if (!emoteLoading) {
        emoteLoading = import('../ui/EmoteWheel')
          .then(({ EmoteWheel: Ctor }) => {
            const inst = new Ctor(ctx.hudContainer, {
              onSelectEmote(emote) {
                ctx.audio.unlock();
                ctx.audio.playUiClick();
                if (!ctx.onFoot.state.active) return;
                if (emote === 'roll') {
                  if (ctx.onFoot.triggerRoll()) {
                    st.localEmoteSeq++;
                    ctx.events.emit('emote:changed', { emote: 'roll', seq: st.localEmoteSeq });
                  }
                } else {
                  if (emote !== null) {
                    st.localEmoteSeq++;
                  }
                  ctx.world.playLocalEmote(emote);
                  ctx.events.emit('emote:changed', { emote, seq: st.localEmoteSeq });
                }
              },
              onOpenChange(open) {
                if (open) {
                  exitPointerLockSafe();
                  ctx.audio.unlock();
                }
              },
              onToggleCrouch() {
                ctx.audio.unlock();
                if (!ctx.onFoot.state.active || isUiBlockingGameplay()) return;
                if (ctx.onFoot.toggleCrouch()) {
                  ctx.audio.playUiClick();
                  ctx.events.emit('stance:changed', { stance: ctx.onFoot.state.stance });
                  ctx.actions.saveCurrentSessionState();
                }
              },
              onToggleProne() {
                ctx.audio.unlock();
                if (!ctx.onFoot.state.active || isUiBlockingGameplay()) return;
                if (ctx.onFoot.toggleProne()) {
                  ctx.audio.playUiClick();
                  ctx.events.emit('stance:changed', { stance: ctx.onFoot.state.stance });
                  ctx.actions.saveCurrentSessionState();
                }
              },
              onTriggerRoll() {
                ctx.audio.unlock();
                if (!ctx.onFoot.state.active || isUiBlockingGameplay()) return;
                if (ctx.onFoot.triggerRoll()) {
                  st.localEmoteSeq++;
                  ctx.audio.playUiClick();
                  ctx.events.emit('emote:changed', { emote: 'roll', seq: st.localEmoteSeq });
                }
              },
            });
            emoteInstance = inst;
            if (pendingMobileJump) {
              inst.bindMobileJumpTrigger(pendingMobileJump.btn, pendingMobileJump.onTap);
            }
            inst.setVisible(pendingVisible);
            inst.setActiveEmote(pendingActiveEmote);
            if (pendingStance) {
              inst.setStanceState(
                pendingStance.stance,
                pendingStance.sliding,
                pendingStance.rolling
              );
            }
            if (pendingOpen) {
              pendingOpen = false;
              inst.open();
            }
            if (pendingSelectIdx !== null) {
              const idx = pendingSelectIdx;
              pendingSelectIdx = null;
              inst.selectByIndex(idx);
            }
            return inst;
          })
          .catch(() => {
            emoteLoading = null;
            pendingOpen = false;
            pendingSelectIdx = null;
            return null;
          });
      }
      return emoteLoading;
    };

    ctx.emoteWheel = {
      bindMobileJumpTrigger(jumpBtn: HTMLButtonElement | null, onJumpTap: (heldMs: number) => void) {
        if (!jumpBtn) return;
        pendingMobileJump = { btn: jumpBtn, onTap: onJumpTap };
        emoteInstance?.bindMobileJumpTrigger(jumpBtn, onJumpTap);
      },
      setVisible(visible: boolean) {
        pendingVisible = visible;
        if (emoteInstance) {
          emoteInstance.setVisible(visible);
        } else if (visible) {
          void ensureEmoteLoaded();
        }
      },
      hide() {
        pendingVisible = false;
        pendingOpen = false;
        emoteInstance?.hide();
      },
      setActiveEmote(active: Parameters<EmoteWheel['setActiveEmote']>[0]) {
        pendingActiveEmote = active;
        emoteInstance?.setActiveEmote(active);
      },
      setStanceState(
        stance: Parameters<EmoteWheel['setStanceState']>[0],
        sliding: boolean,
        rolling: boolean
      ) {
        pendingStance = { stance, sliding, rolling };
        emoteInstance?.setStanceState(stance, sliding, rolling);
      },
      isOpen: () => emoteInstance?.isOpen() ?? pendingOpen,
      open() {
        if (emoteInstance) {
          emoteInstance.open();
        } else {
          pendingOpen = true;
          void ensureEmoteLoaded();
        }
      },
      close() {
        pendingOpen = false;
        emoteInstance?.close();
      },
      toggle() {
        if (emoteInstance) {
          emoteInstance.toggle();
        } else {
          pendingOpen = !pendingOpen;
          if (pendingOpen) void ensureEmoteLoaded();
        }
      },
      selectByIndex(index: number): boolean {
        if (emoteInstance) {
          return emoteInstance.selectByIndex(index);
        }
        pendingSelectIdx = index;
        void ensureEmoteLoaded();
        return true;
      },
      dispose() {
        emoteInstance?.dispose();
      },
    } as unknown as EmoteWheel;
  }

  const mobileFootJumpBtn = ctx.hud.getFootJumpButton();
  if (mobileFootJumpBtn) {
    ctx.hud.markFootJumpWheelBound(true);
    ctx.emoteWheel.bindMobileJumpTrigger(mobileFootJumpBtn, (heldMs) =>
      ctx.actions.triggerMobileFootJumpPulse(heldMs)
    );
  }
  syncHudState();

  ctx.minimapHud = new MinimapHud(ctx.hudContainer, {
    onOpenWorldMap() {
      ctx.audio.unlock();
      ctx.audio.playUiClick();
      ctx.playersModal?.close();
      ctx.worldMapModal.open(st.intruderRecords.length > 0 ? 'intruders' : 'markers');
      ctx.worldMapModal.updateData(
        ctx.actions.buildWorldMapSnapshot(ctx.mqtt.getRemoteRiders())
      );
      void ctx.actions.refreshMapAndIntruders();
    },
  });
}

export function initSecondaryModals(ctx: GameContext): void {
  const st = ctx.state;

  function reportModalLoadError(label: string): void {
    const msg = getLang() === 'zh' ? `${label}加载失败，请重试` : `Failed to load ${label}`;
    ctx.hud.showToast(msg, 'red', 'warning');
  }

  // 1. Lazy WorldMapModal (loaded on first open, cached thereafter)
  {
    let instance: WorldMapModal | null = null;
    let loading: Promise<WorldMapModal> | null = null;
    let pendingOpen = false;
    let pendingTab: WorldMapTab | undefined;
    let pendingData: WorldMapSnapshot | null = null;
    let pendingFocus: { wx: number; ws: number } | null = null;

    const ensureLoaded = (): Promise<WorldMapModal> => {
      if (instance) return Promise.resolve(instance);
      if (!loading) {
        loading = import('../ui/WorldMapModal')
          .then(({ WorldMapModal: Ctor }) => {
            instance = new Ctor(ctx.hudContainer, {
              onToggle(open) {
                if (open) {
                  ctx.hud.closeDrawer();
                  ctx.actions.exitPointerLockSafe();
                  ctx.actions.clearHeldInputs();
                }
                ctx.actions.syncHudState();
              },
              onToast(msg, accent) {
                ctx.hud.showToast(msg, accent ?? 'cyan', 'map');
              },
              async onTeleportTo(wx, ws, label, useCard, _intruderId, exact) {
                if (!useCard && !exact && isNearArcadeCity(wx, ws)) {
                  await ctx.actions.teleportToArcadeEntrance();
                  return;
                }
                await ctx.actions.teleportPlayerTo(wx, ws, label, useCard);
              },
              onNavigateTo(wx, ws, label) {
                ctx.actions.startNavigation(wx, ws, label);
                ctx.worldMapModal.close();
              },
              onCancelNavigation() {
                ctx.actions.cancelNavigation(false);
              },
              onJoinCoopRelic() {
                ctx.worldMapModal.close();
                ctx.actions.joinPendingCoopRelic();
              },
              async onAddMarker(name, wx, wy, ws, color) {
                const res = await ctx.serverClient.saveMapMarker({ name, wx, wy, ws, color });
                if (res.ok && res.marker) {
                  ctx.audio.playUiClick();
                  st.mapMarkers = [
                    res.marker,
                    ...st.mapMarkers.filter((m) => m.id !== res.marker!.id),
                  ];
                  ctx.worldMapModal.updateData(
                    ctx.actions.buildWorldMapSnapshot(ctx.mqtt.getRemoteRiders())
                  );
                  ctx.hud.showToast(`已标记「${res.marker.name}」`, 'gold', 'pin');
                } else {
                  ctx.hud.showToast(res.error || '标记失败', 'red', 'warning');
                }
              },
              async onDeleteMarker(id) {
                const res = await ctx.serverClient.deleteMapMarker(id);
                if (res.ok) {
                  st.mapMarkers = st.mapMarkers.filter((m) => m.id !== id);
                  ctx.worldMapModal.updateData(
                    ctx.actions.buildWorldMapSnapshot(ctx.mqtt.getRemoteRiders())
                  );
                }
              },
              async onNameBuilding(name, gx, gy, gz) {
                const res = await ctx.serverClient.saveNamedBuilding(
                  ctx.mqtt.displayRoom,
                  name,
                  gx,
                  gy,
                  gz
                );
                if (res.ok) {
                  ctx.audio.playUiClick();
                  if (res.buildings) {
                    st.namedBuildings = res.buildings;
                  } else if (res.building) {
                    st.namedBuildings = [
                      res.building,
                      ...st.namedBuildings.filter((b) => b.id !== res.building!.id),
                    ];
                  }
                  ctx.actions.syncNamedBuildingVisuals();
                  ctx.worldMapModal.updateData(
                    ctx.actions.buildWorldMapSnapshot(ctx.mqtt.getRemoteRiders())
                  );
                  ctx.hud.showToast(`建筑已命名为「${name}」`, 'gold', 'blueprint');
                } else {
                  ctx.hud.showToast(res.error || '命名失败', 'red', 'warning');
                }
              },
              async onDeleteNamedBuilding(id) {
                const res = await ctx.serverClient.deleteNamedBuilding(id, ctx.mqtt.displayRoom);
                if (res.ok) {
                  st.namedBuildings = st.namedBuildings.filter((b) => b.id !== id);
                  ctx.actions.syncNamedBuildingVisuals();
                  ctx.worldMapModal.updateData(
                    ctx.actions.buildWorldMapSnapshot(ctx.mqtt.getRemoteRiders())
                  );
                }
              },
              async onDismissIntruder(id) {
                const res = await ctx.serverClient.dismissIntruderRecord(id);
                if (res.ok) {
                  st.intruderRecords = st.intruderRecords.filter((r) => r.id !== id);
                  ctx.actions.syncIntruderVisuals();
                  ctx.worldMapModal.updateData(
                    ctx.actions.buildWorldMapSnapshot(ctx.mqtt.getRemoteRiders())
                  );
                }
              },
              onOpenShop() {
                ctx.worldMapModal.close();
                ctx.economyModal.open('shop');
              },
              onOpenArcadeCity() {
                ctx.audio.unlock();
                ctx.audio.playUiClick();
                ctx.worldMapModal.close();
                ctx.arcadeCityModal.open();
              },
              onCopyRoomLink() {
                ctx.actions.copyCurrentRoomInviteLink();
              },
              onOpenRoomLobby() {
                ctx.audio.unlock();
                ctx.audio.playUiClick();
                ctx.hud.openHomeModal();
              },
              onNameChange(name: string) {
                ctx.actions.applyLocalPlayerName(name, true);
              },
            });
            return instance;
          })
          .catch((err) => {
            loading = null;
            pendingOpen = false;
            reportModalLoadError(getLang() === 'zh' ? '世界地图' : 'World Map');
            throw err;
          });
      }
      return loading;
    };

    ctx.worldMapModal = {
      open(initialTab?: WorldMapTab) {
        if (instance) {
          instance.open(initialTab);
          return;
        }
        pendingOpen = true;
        pendingTab = initialTab;
        void ensureLoaded().then((inst) => {
          if (!pendingOpen) return;
          pendingOpen = false;
          inst.open(pendingTab);
          if (pendingData) {
            inst.updateData(pendingData);
            pendingData = null;
          }
          if (pendingFocus) {
            inst.focusOn(pendingFocus.wx, pendingFocus.ws);
            pendingFocus = null;
          }
        });
      },
      close() {
        pendingOpen = false;
        pendingFocus = null;
        instance?.close();
      },
      isOpen() {
        return instance ? instance.isOpen() : false;
      },
      updateData(data: WorldMapSnapshot) {
        if (instance) {
          instance.updateData(data);
        } else {
          pendingData = data;
        }
      },
      focusOn(wx: number, ws: number) {
        if (instance) {
          instance.focusOn(wx, ws);
        } else {
          pendingFocus = { wx, ws };
        }
      },
      dispose() {
        pendingOpen = false;
        pendingData = null;
        pendingFocus = null;
        instance?.dispose();
        instance = null;
        loading = null;
      },
    };
  }

  // 2. Lazy PlayersModal
  {
    let instance: PlayersModal | null = null;
    let loading: Promise<PlayersModal> | null = null;
    let pendingOpen = false;
    let pendingSnapshot: WorldMapSnapshot | undefined;

    const ensureLoaded = (): Promise<PlayersModal> => {
      if (instance) return Promise.resolve(instance);
      if (!loading) {
        loading = import('../ui/PlayersModal')
          .then(({ PlayersModal: Ctor }) => {
            instance = new Ctor(ctx.hudContainer, {
              onToggle(open) {
                if (open) {
                  ctx.hud.closeDrawer();
                  ctx.actions.exitPointerLockSafe();
                  ctx.actions.clearHeldInputs();
                }
                ctx.actions.syncHudState();
              },
              onToast(msg, accent) {
                ctx.hud.showToast(msg, accent ?? 'cyan', 'user');
              },
              async onTeleportTo(wx, ws, label, exact) {
                if (!exact && isNearArcadeCity(wx, ws)) {
                  await ctx.actions.teleportToArcadeEntrance();
                  return;
                }
                await ctx.actions.teleportPlayerTo(wx, ws, label, false);
              },
              onNavigateTo(wx, ws, label) {
                ctx.actions.startNavigation(wx, ws, label);
              },
              onLocateOnMap(wx, ws) {
                ctx.audio.unlock();
                ctx.audio.playUiClick();
                ctx.worldMapModal.open('markers');
                ctx.worldMapModal.updateData(
                  ctx.actions.buildWorldMapSnapshot(ctx.mqtt.getRemoteRiders())
                );
                ctx.worldMapModal.focusOn(wx, ws);
                void ctx.actions.refreshMapAndIntruders();
              },
              onCopyRoomLink() {
                ctx.actions.copyCurrentRoomInviteLink();
              },
              onOpenRoomLobby() {
                ctx.audio.unlock();
                ctx.audio.playUiClick();
                ctx.hud.openHomeModal();
              },
              onNameChange(name: string) {
                ctx.actions.applyLocalPlayerName(name, true);
              },
            });
            return instance;
          })
          .catch((err) => {
            loading = null;
            pendingOpen = false;
            reportModalLoadError(getLang() === 'zh' ? '玩家列表' : 'Players');
            throw err;
          });
      }
      return loading;
    };

    ctx.playersModal = {
      isOpen() {
        return instance ? instance.isOpen() : false;
      },
      open(initialSnapshot?: WorldMapSnapshot) {
        if (instance) {
          instance.open(initialSnapshot);
          return;
        }
        pendingOpen = true;
        pendingSnapshot = initialSnapshot;
        void ensureLoaded().then((inst) => {
          if (!pendingOpen) return;
          pendingOpen = false;
          const snap = pendingSnapshot;
          pendingSnapshot = undefined;
          inst.open(snap);
        });
      },
      close() {
        pendingOpen = false;
        instance?.close();
      },
      updateData(data: WorldMapSnapshot) {
        if (instance) {
          instance.updateData(data);
        } else if (pendingOpen) {
          pendingSnapshot = data;
        }
      },
      dispose() {
        pendingOpen = false;
        pendingSnapshot = undefined;
        instance?.dispose();
        instance = null;
        loading = null;
      },
    };
  }

  // 3. Lazy ArcadeCityModal (+ Cs16ArenaGame, SnowballArenaGame, ArcadeHall, ArcadeMqttSync)
  {
    let instance: ArcadeCityModal | null = null;
    let loading: Promise<ArcadeCityModal> | null = null;
    let pendingAction:
      | { kind: 'open'; initialGame?: ArcadeGameId; entry?: 'lobby' | 'hall' }
      | { kind: 'openHall' }
      | null = null;

    const ensureLoaded = (): Promise<ArcadeCityModal> => {
      if (instance) return Promise.resolve(instance);
      if (!loading) {
        loading = import('../ui/ArcadeCityModal')
          .then(({ ArcadeCityModal: Ctor }) => {
            instance = new Ctor(ctx.hudContainer, {
              onOpenChange(open: boolean) {
                if (open) {
                  ctx.actions.resetStreetPursuit();
                  ctx.hud.closeDrawer();
                  ctx.actions.exitPointerLockSafe();
                  ctx.actions.clearHeldInputs();
                }
                ctx.actions.syncHudState();
              },
              onMatchReward(result: { coinsEarned: number }) {
                if (result.coinsEarned > 0) {
                  ctx.actions.awardRaceCoins('race', result.coinsEarned);
                  ctx.audio.playLapComplete();
                  ctx.hud.showToast(
                    t('arcadeRewardToast', { coins: result.coinsEarned }),
                    'gold',
                    'coin'
                  );
                }
              },
              getPlayerName: () => ctx.player.state.name,
              getPlayerId: () => ctx.mqtt.clientId,
            });
            return instance;
          })
          .catch((err) => {
            loading = null;
            pendingAction = null;
            reportModalLoadError(getLang() === 'zh' ? '电玩城' : 'Arcade City');
            throw err;
          });
      }
      return loading;
    };

    ctx.arcadeCityModal = {
      open(initialGame?: ArcadeGameId, entry: 'lobby' | 'hall' = 'lobby') {
        if (instance) {
          instance.open(initialGame, entry);
          return;
        }
        pendingAction = { kind: 'open', initialGame, entry };
        void ensureLoaded().then((inst) => {
          if (!pendingAction) return;
          const act = pendingAction;
          pendingAction = null;
          if (act.kind === 'openHall') {
            inst.openHall();
          } else {
            inst.open(act.initialGame, act.entry);
          }
        });
      },
      openHall() {
        if (instance) {
          instance.openHall();
          return;
        }
        pendingAction = { kind: 'openHall' };
        void ensureLoaded().then((inst) => {
          if (!pendingAction) return;
          const act = pendingAction;
          pendingAction = null;
          if (act.kind === 'openHall') {
            inst.openHall();
          } else {
            inst.open(act.initialGame, act.entry);
          }
        });
      },
      isHallOpen() {
        return instance ? instance.isHallOpen() : false;
      },
      close() {
        pendingAction = null;
        instance?.close();
      },
      isOpen() {
        return instance ? instance.isOpen() : false;
      },
      destroy() {
        pendingAction = null;
        instance?.destroy();
        instance = null;
        loading = null;
      },
    };
  }

  // 4. Lazy AvatarStudioModal
  {
    let instance: AvatarStudioModal | null = null;
    let loading: Promise<AvatarStudioModal> | null = null;
    let pendingOpen = false;
    let pendingArgs: [SavedCustomAvatar[], string, number | undefined] | null = null;

    const ensureLoaded = (): Promise<AvatarStudioModal> => {
      if (instance) return Promise.resolve(instance);
      if (!loading) {
        loading = import('../ui/AvatarStudioModal')
          .then(({ AvatarStudioModal: Ctor }) => {
            instance = new Ctor(ctx.hudContainer, {
              onToggle(open) {
                if (open) {
                  ctx.hud.closeDrawer();
                  ctx.actions.exitPointerLockSafe();
                  ctx.actions.clearHeldInputs();
                }
                ctx.actions.syncHudState();
              },
              onToast(msg, accent) {
                ctx.hud.showToast(msg, accent ?? 'cyan', 'avatarStudio');
              },
              async onSaveAvatar(av) {
                const res = await ctx.serverClient.saveCustomAvatar(av);
                if (res.ok) {
                  if (res.avatars) {
                    st.savedCustomAvatars = res.avatars;
                  } else if (res.avatar) {
                    st.savedCustomAvatars = [
                      res.avatar,
                      ...st.savedCustomAvatars.filter((a) => a.id !== res.avatar!.id),
                    ];
                  }
                  if (res.avatar) {
                    await ctx.serverClient.setActiveCustomAvatar(res.avatar.id);
                    ctx.actions.applyActiveCustomAvatar(res.avatar, true);
                  }
                  ctx.avatarStudioModal.refreshSaved(st.savedCustomAvatars, st.activeCustomAvatarId);
                  ctx.hud.showToast(t('avatarSwitchedToast'), 'cyan', 'avatarStudio');
                } else {
                  ctx.hud.showToast(res.error || '形象保存失败', 'red', 'warning');
                }
              },
              async onSelectAvatar(av) {
                await ctx.serverClient.setActiveCustomAvatar(av?.id ?? '');
                ctx.actions.applyActiveCustomAvatar(av, true);
                ctx.avatarStudioModal.refreshSaved(
                  st.savedCustomAvatars,
                  st.activeCustomAvatarId,
                  ctx.player.state.avatarIdx
                );
                ctx.hud.showToast(
                  av ? t('avatarSwitchedToast') : t('avatarResetToast'),
                  av ? 'cyan' : 'gold',
                  'avatarStudio'
                );
              },
              async onSelectBuiltInAvatar(avatarIdx) {
                const safeIdx =
                  ((Math.trunc(avatarIdx) % AVATAR_COUNT) + AVATAR_COUNT) % AVATAR_COUNT;
                writeStorage(STORAGE_AVATAR_KEY, String(safeIdx));
                removeStorage(STORAGE_CUSTOM_AVATAR_KEY);
                if (st.activeCustomAvatarId) {
                  await ctx.serverClient.setActiveCustomAvatar('');
                  ctx.actions.applyActiveCustomAvatar(null, true);
                } else {
                  setCustomAvatar(ctx.mqtt.clientId, null);
                  ctx.mqtt.setCustomAvatar(null);
                }
                ctx.player.state.avatarIdx = safeIdx;
                ctx.mqtt.setAvatar(safeIdx);
                void ctx.serverClient.syncProfile({ avatarIdx: safeIdx });
                ctx.hud.refreshLocalAvatar();
                ctx.avatarStudioModal.refreshSaved(
                  st.savedCustomAvatars,
                  st.activeCustomAvatarId,
                  safeIdx
                );
                ctx.audio.unlock();
                ctx.audio.playSelectVoice(safeIdx);
                const meta = PIXEL_AVATARS[safeIdx];
                if (meta) {
                  ctx.hud.showToast(
                    getLang() === 'zh' ? meta.zhName : meta.name,
                    'gold',
                    'avatarStudio'
                  );
                }
              },
              async onDeleteAvatar(id) {
                const res = await ctx.serverClient.deleteCustomAvatar(id);
                if (res.ok) {
                  st.savedCustomAvatars =
                    res.avatars ?? st.savedCustomAvatars.filter((a) => a.id !== id);
                  if (st.activeCustomAvatarId === id) {
                    ctx.actions.applyActiveCustomAvatar(null, true);
                  }
                  ctx.avatarStudioModal.refreshSaved(st.savedCustomAvatars, st.activeCustomAvatarId);
                }
              },
            });
            return instance;
          })
          .catch((err) => {
            loading = null;
            pendingOpen = false;
            reportModalLoadError(getLang() === 'zh' ? '形象工坊' : 'Avatar Studio');
            throw err;
          });
      }
      return loading;
    };

    ctx.avatarStudioModal = {
      open(saved: SavedCustomAvatar[], activeId: string, builtInAvatarIdx?: number) {
        if (instance) {
          instance.open(saved, activeId, builtInAvatarIdx);
          return;
        }
        pendingOpen = true;
        pendingArgs = [saved, activeId, builtInAvatarIdx];
        void ensureLoaded().then((inst) => {
          if (!pendingOpen || !pendingArgs) return;
          pendingOpen = false;
          const args = pendingArgs;
          pendingArgs = null;
          inst.open(args[0], args[1], args[2]);
        });
      },
      close() {
        pendingOpen = false;
        pendingArgs = null;
        instance?.close();
      },
      isOpen() {
        return instance ? instance.isOpen() : false;
      },
      refreshSaved(saved: SavedCustomAvatar[], activeId: string, builtInAvatarIdx?: number) {
        if (instance) {
          instance.refreshSaved(saved, activeId, builtInAvatarIdx);
        } else if (pendingOpen) {
          pendingArgs = [saved, activeId, builtInAvatarIdx];
        }
      },
      dispose() {
        pendingOpen = false;
        pendingArgs = null;
        instance?.dispose();
        instance = null;
        loading = null;
      },
    };
  }

  // 5. Lazy WebSshModal
  {
    let instance: WebSshModal | null = null;
    let loading: Promise<WebSshModal> | null = null;
    let pendingOpen = false;

    const ensureLoaded = (): Promise<WebSshModal> => {
      if (instance) return Promise.resolve(instance);
      if (!loading) {
        loading = import('../ui/WebSshModal')
          .then(({ WebSshModal: Ctor }) => {
            instance = new Ctor(ctx.hudContainer, ctx.serverClient, {
              onToggle(open) {
                if (open) {
                  ctx.hud.closeDrawer();
                  ctx.actions.exitPointerLockSafe();
                  ctx.actions.clearHeldInputs();
                }
                ctx.actions.syncHudState();
              },
              onToast(msg, accent) {
                ctx.hud.showToast(msg, accent ?? 'cyan', 'terminal');
              },
            });
            return instance;
          })
          .catch((err) => {
            loading = null;
            pendingOpen = false;
            reportModalLoadError('WebSSH');
            throw err;
          });
      }
      return loading;
    };

    ctx.webSshModal = {
      open() {
        if (instance) {
          instance.open();
          return;
        }
        pendingOpen = true;
        void ensureLoaded().then((inst) => {
          if (!pendingOpen) return;
          pendingOpen = false;
          inst.open();
        });
      },
      close() {
        pendingOpen = false;
        instance?.close();
      },
      isOpen() {
        return instance ? instance.isOpen() : false;
      },
      dispose() {
        pendingOpen = false;
        instance?.dispose();
        instance = null;
        loading = null;
      },
    };
  }

  // 6. Lazy AiBuilderModal
  {
    let instance: AiBuilderModal | null = null;
    let loading: Promise<AiBuilderModal> | null = null;
    let pendingOpen = false;
    let pendingInventory: Record<number, number> | null = null;

    const ensureLoaded = (): Promise<AiBuilderModal> => {
      if (instance) return Promise.resolve(instance);
      if (!loading) {
        loading = import('../ui/AiBuilderModal')
          .then(({ AiBuilderModal: Ctor }) => {
            instance = new Ctor(ctx.hudContainer, {
              onToggle(open) {
                if (open) {
                  ctx.hud.closeDrawer();
                  ctx.actions.exitPointerLockSafe();
                  ctx.actions.clearHeldInputs();
                }
                ctx.actions.syncHudState();
              },
              onToast(msg, accent) {
                ctx.hud.showToast(msg, accent ?? 'cyan', 'sparkle');
              },
              onBuildBlocks(name: string, blocks: AiBuildBlock[]) {
                ctx.aiBuilderModal.close();
                ctx.actions.enqueueBlockBuildPlan(name, blocks);
              },
            });
            return instance;
          })
          .catch((err) => {
            loading = null;
            pendingOpen = false;
            reportModalLoadError(getLang() === 'zh' ? 'AI 建造师' : 'AI Builder');
            throw err;
          });
      }
      return loading;
    };

    ctx.aiBuilderModal = {
      open(inventory: Record<number, number>) {
        if (instance) {
          instance.open(inventory);
          return;
        }
        pendingOpen = true;
        pendingInventory = inventory;
        void ensureLoaded().then((inst) => {
          if (!pendingOpen) return;
          pendingOpen = false;
          const inv = pendingInventory ?? st.economyState.inventory;
          pendingInventory = null;
          inst.open(inv);
        });
      },
      updateInventory(inventory: Record<number, number>) {
        if (instance) {
          instance.updateInventory(inventory);
        } else if (pendingOpen) {
          pendingInventory = inventory;
        }
      },
      close() {
        pendingOpen = false;
        pendingInventory = null;
        instance?.close();
      },
      isOpen() {
        return instance ? instance.isOpen() : false;
      },
      dispose() {
        pendingOpen = false;
        pendingInventory = null;
        instance?.dispose();
        instance = null;
        loading = null;
      },
    };
  }

  // 7. Lazy EconomyModal
  {
    let instance: EconomyModal | null = null;
    let loading: Promise<EconomyModal> | null = null;
    let pendingOpen = false;
    let pendingTab: EconomyTab = 'shop';
    let pendingRefreshArgs: Parameters<EconomyModal['refreshState']> | null = null;

    const ensureLoaded = (): Promise<EconomyModal> => {
      if (instance) return Promise.resolve(instance);
      if (!loading) {
        loading = import('../ui/EconomyModal')
          .then(({ EconomyModal: Ctor }) => {
            instance = new Ctor(ctx.hudContainer, ctx.serverClient, {
              onToggle(open) {
                if (open) {
                  ctx.hud.closeDrawer();
                  ctx.actions.exitPointerLockSafe();
                  ctx.actions.clearHeldInputs();
                  ctx.economyModal.refreshState(
                    st.economyState,
                    ctx.player.state.heldItems,
                    st.savedBlueprints,
                    ctx.actions.getBlueprintSelectionInfo(),
                    st.garageState,
                    ctx.player.state.weapon,
                    ctx.actions.getBuildingIncomeSummary()
                  );
                  void ctx.actions.refreshEconomyAndBlueprints();
                }
                ctx.actions.syncHudState();
              },
              onToast(msg, accent) {
                ctx.hud.showToast(msg, accent ?? 'gold', 'shop');
              },
              onEconomyUpdated(state) {
                ctx.actions.syncEconomyUi(state);
              },
              onShopPurchased(kind) {
                if (kind === 'shield') {
                  ctx.audio.playShieldActivate();
                } else {
                  ctx.audio.playShopBuy();
                }
              },
              async onUpgradeBikeMod(modId) {
                await ctx.actions.handleUpgradeBikeMod(modId);
              },
              async onBuyOrEquipWeapon(weaponId) {
                await ctx.actions.handleBuyOrEquipWeapon(weaponId);
              },
              async onClaimBuildingIncome() {
                await ctx.actions.handleClaimBuildingIncome(false);
              },
              onStashHeldItem(heldIdx) {
                ctx.actions.stashCurrentHeldItem(heldIdx);
              },
              onUseBagItem(bagIndex) {
                return ctx.actions.equipBagItem(bagIndex);
              },
              onSetBlueprintCornerA() {
                const p = ctx.actions.getBuildOriginForPlayer();
                ctx.blueprints.setPos1(p.gx, p.gy, p.gz);
                ctx.hud.showToast(`蓝图角点 A 已设 (${p.gx}, ${p.gy}, ${p.gz})`, 'gold', 'blueprint');
                ctx.economyModal.refreshState(
                  st.economyState,
                  ctx.player.state.heldItems,
                  st.savedBlueprints,
                  ctx.actions.getBlueprintSelectionInfo()
                );
              },
              onSetBlueprintCornerB() {
                const p = ctx.actions.getBuildOriginForPlayer();
                ctx.blueprints.setPos2(p.gx, p.gy, p.gz);
                ctx.hud.showToast(`蓝图角点 B 已设 (${p.gx}, ${p.gy}, ${p.gz})`, 'gold', 'blueprint');
                ctx.economyModal.refreshState(
                  st.economyState,
                  ctx.player.state.heldItems,
                  st.savedBlueprints,
                  ctx.actions.getBlueprintSelectionInfo()
                );
              },
              onClearBlueprintSelection() {
                ctx.blueprints.clearSelection();
                ctx.blueprints.setActivePreview(null);
                ctx.economyModal.refreshState(
                  st.economyState,
                  ctx.player.state.heldItems,
                  st.savedBlueprints,
                  ctx.actions.getBlueprintSelectionInfo()
                );
              },
              async onSaveBlueprint(name: string) {
                const cap = ctx.blueprints.captureFromWorld(ctx.voxels, name);
                if (!cap.ok || !cap.blueprint) {
                  ctx.hud.showToast(
                    cap.error || '请先在地图中选择建筑角点 A 和 B',
                    'red',
                    'warning'
                  );
                  return;
                }
                const res = await ctx.serverClient.saveBlueprint({
                  name: cap.blueprint.name,
                  sizeX: cap.blueprint.sizeX,
                  sizeY: cap.blueprint.sizeY,
                  sizeZ: cap.blueprint.sizeZ,
                  blocks: cap.blueprint.blocks,
                });
                if (res.ok && res.blueprint) {
                  st.savedBlueprints = [
                    res.blueprint,
                    ...st.savedBlueprints.filter((b) => b.id !== res.blueprint!.id),
                  ];
                  ctx.blueprints.clearSelection();
                  ctx.hud.showToast(
                    t('bpSavedToast', { name: cap.blueprint.name }),
                    'cyan',
                    'blueprint'
                  );
                  ctx.economyModal.refreshState(
                    st.economyState,
                    ctx.player.state.heldItems,
                    st.savedBlueprints,
                    ctx.actions.getBlueprintSelectionInfo()
                  );
                } else {
                  ctx.hud.showToast(res.error || '蓝图保存失败', 'red', 'warning');
                }
              },
              onPreviewBlueprint(bp) {
                if (!bp) {
                  ctx.blueprints.setActivePreview(null);
                  return;
                }
                const converted: SavedBlueprint = {
                  id: bp.id,
                  name: bp.name,
                  sizeX: bp.sizeX,
                  sizeY: bp.sizeY,
                  sizeZ: bp.sizeZ,
                  blocks: bp.blocks.map((b) => ({
                    dx: b.dx,
                    dy: b.dy,
                    dz: b.dz,
                    b: Math.min(10, Math.max(1, b.b)) as BlockType,
                  })),
                  createdAt: bp.createdAt,
                };
                ctx.blueprints.setActivePreview(converted);
                ctx.economyModal.close();
                ctx.hud.showToast(
                  st.touchModeActive
                    ? '蓝图预览已开启，走到目标位置点击交互重建'
                    : '蓝图预览已开启，走到目标位置按 F 或点重建',
                  'cyan',
                  'blueprint'
                );
              },
              onRebuildBlueprint(bp) {
                ctx.economyModal.close();
                ctx.blueprints.setActivePreview(null);
                ctx.actions.enqueueBlockBuildPlan(bp.name, bp.blocks);
              },
              async onDeleteBlueprint(id: string) {
                const res = await ctx.serverClient.deleteBlueprint(id);
                if (res.ok) {
                  st.savedBlueprints = st.savedBlueprints.filter((b) => b.id !== id);
                  ctx.economyModal.refreshState(
                    st.economyState,
                    ctx.player.state.heldItems,
                    st.savedBlueprints,
                    ctx.actions.getBlueprintSelectionInfo()
                  );
                }
              },
            });
            return instance;
          })
          .catch((err) => {
            loading = null;
            pendingOpen = false;
            reportModalLoadError(getLang() === 'zh' ? '商店' : 'Shop');
            throw err;
          });
      }
      return loading;
    };

    ctx.economyModal = {
      open(initialTab: EconomyTab = 'shop') {
        if (instance) {
          instance.open(initialTab);
          return;
        }
        pendingOpen = true;
        pendingTab = initialTab;
        void ensureLoaded().then((inst) => {
          if (!pendingOpen) return;
          pendingOpen = false;
          inst.open(pendingTab);
          if (pendingRefreshArgs) {
            inst.refreshState(...pendingRefreshArgs);
            pendingRefreshArgs = null;
          }
        });
      },
      close() {
        pendingOpen = false;
        pendingRefreshArgs = null;
        instance?.close();
      },
      isOpen() {
        return instance ? instance.isOpen() : false;
      },
      refreshState(...args: Parameters<EconomyModal['refreshState']>) {
        if (instance) {
          instance.refreshState(...args);
        } else if (pendingOpen) {
          pendingRefreshArgs = args;
        }
      },
      dispose() {
        pendingOpen = false;
        pendingRefreshArgs = null;
        instance?.dispose();
        instance = null;
        loading = null;
      },
    };
  }

  ctx.systems.register({
    name: 'secondary-modals',
    order: 200,
    dispose() {
      ctx.worldMapModal.dispose();
      ctx.playersModal.dispose();
      ctx.arcadeCityModal.destroy();
      ctx.avatarStudioModal.dispose();
      ctx.webSshModal.dispose();
      ctx.aiBuilderModal.dispose();
      ctx.economyModal.dispose();
    },
  });
}
