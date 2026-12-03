import type { BlockType } from '../game/VoxelWorld';
import { t, weaponName } from '../i18n';
import { WEAPON_ICON_MAP } from '../ui/PixelIcons';
import { ABILITY_SPECS } from '../vfx/abilities/AbilitySpecs';
import type { AbilityId } from '../vfx/types';
import type { GameContext } from './GameContext';

const SKILL_BY_KEYCODE = new Map<string, AbilityId>(
  ABILITY_SPECS.map((spec) => [spec.keyCode, spec.id])
);

// Prevent browser scroll/focus jumps on arcade control keys
const PREVENT_DEFAULT_CODES = new Set([
  'Space',
  'Tab',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
]);

export function initInputCoordinator(ctx: GameContext): void {
  const st = ctx.state;

  function clearMobileJumpPulse(): void {
    st.mobileJumpHoldSec = 0;
    st.mobileJumpPressedPulse = false;
    st.footTouchState.jump = false;
  }

  function triggerMobileFootJumpPulse(heldMs: number): void {
    if (!ctx.onFoot.state.active || ctx.actions.isUiBlockingGameplay()) return;
    ctx.audio.unlock();
    // The shared button reserves a full long press for the action wheel.
    // Brief presses still distinguish a tap-hop from a committed high jump.
    st.mobileJumpHoldSec = heldMs >= 90 ? 0.17 : 0;
    st.mobileJumpPressedPulse = true;
  }

  function clearHeldInputs(): void {
    ctx.hud?.cancelRadialWheels();
    st.pressedKeys.clear();
    st.touchState.left = false;
    st.touchState.right = false;
    st.touchState.brake = false;
    st.touchState.nitro = false;
    st.touchState.wheelie = false;
    st.touchState.attackLeft = false;
    st.touchState.attackRight = false;
    st.touchState.attackAuto = false;
    st.touchState.analogSteer = null;
    st.footTouchState.forward = 0;
    st.footTouchState.strafe = 0;
    clearMobileJumpPulse();
    st.footTouchState.sprint = false;
    st.dragLookPointerId = null;
    st.pendingLookYaw = 0;
    st.pendingLookPitch = 0;
    st.pendingFootJump = false;
    st.pendingRideWheelie = false;
    st.footMeleeBuffer = 0;
    st.footMeleeContact = 0;
    ctx.player.clearAttackBuffer();
    st.inputState.throttle = false;
    st.inputState.brake = false;
    st.inputState.left = false;
    st.inputState.right = false;
    st.inputState.analogSteer = 0;
    st.inputState.nitro = false;
    st.inputState.wheelie = false;
    st.inputState.attackLeft = false;
    st.inputState.attackRight = false;
    st.inputState.attackAuto = false;
    ctx.player.setInput(st.inputState);
  }

  function unlockAudioOnce(): void {
    ctx.audio.unlock();
  }

  function syncInputState(): void {
    if (ctx.actions.isUiBlockingGameplay()) {
      st.pendingRideWheelie = false;
      ctx.player.clearAttackBuffer();
      st.inputState.throttle = false;
      st.inputState.brake = false;
      st.inputState.left = false;
      st.inputState.right = false;
      st.inputState.analogSteer = 0;
      st.inputState.nitro = false;
      st.inputState.wheelie = false;
      st.inputState.attackLeft = false;
      st.inputState.attackRight = false;
      st.inputState.attackAuto = false;
      ctx.player.setInput(st.inputState);
      return;
    }

    const keyBrake = st.pressedKeys.has('KeyS') || st.pressedKeys.has('ArrowDown');
    const brake = keyBrake || st.touchState.brake;
    const keyThrottle = st.pressedKeys.has('KeyW') || st.pressedKeys.has('ArrowUp');

    // Auto-throttle on touch devices unless braking
    st.inputState.throttle = keyThrottle || (st.touchModeActive && !brake);
    st.inputState.brake = brake;
    st.inputState.left =
      st.pressedKeys.has('KeyA') || st.pressedKeys.has('ArrowLeft') || st.touchState.left;
    st.inputState.right =
      st.pressedKeys.has('KeyD') || st.pressedKeys.has('ArrowRight') || st.touchState.right;
    st.inputState.analogSteer =
      st.touchState.analogSteer !== null ? st.touchState.analogSteer : (st.gyroSteer ?? 0);
    st.inputState.nitro =
      st.pressedKeys.has('ShiftLeft') ||
      st.pressedKeys.has('ShiftRight') ||
      st.touchState.nitro;
    st.inputState.wheelie =
      st.pressedKeys.has('Space') || st.touchState.wheelie || st.pendingRideWheelie;
    st.pendingRideWheelie = false;
    st.inputState.attackLeft = st.pressedKeys.has('KeyJ') || st.touchState.attackLeft;
    st.inputState.attackRight = st.pressedKeys.has('KeyK') || st.touchState.attackRight;
    st.inputState.attackAuto = st.touchState.attackAuto;
    if (st.touchState.attackAuto) {
      st.touchState.attackAuto = false;
    }

    ctx.player.setInput(st.inputState);
  }

  ctx.actions.clearMobileJumpPulse = clearMobileJumpPulse;
  ctx.actions.triggerMobileFootJumpPulse = triggerMobileFootJumpPulse;
  ctx.actions.clearHeldInputs = clearHeldInputs;
  ctx.actions.syncInputState = syncInputState;
  ctx.actions.unlockAudioOnce = unlockAudioOnce;

  window.addEventListener('pointerdown', unlockAudioOnce, { passive: true });
  window.addEventListener('keydown', unlockAudioOnce, { passive: true });

  window.addEventListener('keydown', (e: KeyboardEvent) => {
    if (ctx.actions.isUiBlockingGameplay()) return;
    if (ctx.vfxHud.handleUpgradeShortcut(e)) return;

    if (PREVENT_DEFAULT_CODES.has(e.code)) {
      e.preventDefault();
    }

    st.pressedKeys.add(e.code);
    if (e.repeat) return;
    if (e.code === 'Space') {
      if (ctx.onFoot.state.active) st.pendingFootJump = true;
      else st.pendingRideWheelie = true;
    }

    // Emote Wheel open: Esc / B closes cleanly, 1-8 quick-pick an emote
    if (ctx.emoteWheel.isOpen()) {
      if (e.code === 'Escape' || e.code === 'KeyB') {
        e.preventDefault();
        ctx.emoteWheel.close();
        return;
      }
      if (e.code >= 'Digit1' && e.code <= 'Digit8') {
        e.preventDefault();
        const idx = Number.parseInt(e.code.slice(5), 10) - 1;
        ctx.emoteWheel.selectByIndex(idx);
        return;
      }
    }

    // Cancel armed GLSL ability with Escape
    if (e.code === 'Escape' && ctx.abilitySystem.getArmedAbility()) {
      ctx.abilitySystem.disarm();
      ctx.world.hideAimPreview();
      ctx.vfxHud.setArmed(false);
      return;
    }

    // PUBG PC iconic Z: On-foot Prone / Crawl toggle
    if (e.code === 'KeyZ') {
      if (ctx.onFoot.state.active) {
        ctx.audio.unlock();
        if (ctx.onFoot.toggleProne()) {
          ctx.audio.playUiClick();
          ctx.actions.saveCurrentSessionState();
        }
        return;
      }
      ctx.hud.showToast('骑行中 1-9/0 已直接对应 10 个技能，按 G / 中键快捷施法', 'cyan', 'bike');
      return;
    }

    // Toggle On-Foot Skill vs Build Hotbar (Backquote)
    if (e.code === 'Backquote') {
      if (!ctx.onFoot.state.active) {
        ctx.hud.showToast(
          '骑行中 1-9/0 已直接对应 10 个技能，按 G / 中键快捷施法',
          'cyan',
          'bike'
        );
        return;
      }
      st.skillModeEnabled = !st.skillModeEnabled;
      ctx.vfxHud.setSkillModeEnabled(st.skillModeEnabled);
      ctx.hud.setBuildHotbarSkillFocus(st.skillModeEnabled);
      ctx.hud.showToast(
        st.skillModeEnabled
          ? '已切至攻击模式 (左键攻击 / 1-0 技能 · 按 ` 切建造)'
          : '已切至建造模式 (左键拆方块 / 右键放方块 · 按 ` 切攻击)',
        st.skillModeEnabled ? 'cyan' : 'gold',
        st.skillModeEnabled ? 'bolt' : 'brick'
      );
      return;
    }

    // Toggle Open-World Relic: Last Stand (KeyL)
    if (e.code === 'KeyL') {
      ctx.actions.toggleRelicMode();
      return;
    }

    // Quick-cast currently selected GLSL skill (KeyG)
    if (e.code === 'KeyG') {
      ctx.actions.castLocalAbility(ctx.abilitySystem.getSelectedAbility());
      return;
    }

    // Sniper target selection shortcuts (1..5 pick target, Escape cancels)
    if (ctx.items.isSniperSelecting()) {
      if (e.code === 'Escape') {
        ctx.items.cancelSniper();
        return;
      }
      if (e.code >= 'Digit1' && e.code <= 'Digit5') {
        const idx = Number.parseInt(e.code.slice(5), 10) - 1;
        ctx.items.selectSniperTargetByIndex(
          idx,
          ctx.player.state,
          st.combatTargets,
          ctx.itemCallbacks
        );
        return;
      }
    }

    // 1-9 / 0 directly arm & cast all 10 GLSL skills whenever riding, OR when on-foot Skill Bar is active
    if (!ctx.onFoot.state.active || st.skillModeEnabled) {
      const mappedAbility = SKILL_BY_KEYCODE.get(e.code);
      if (mappedAbility) {
        e.preventDefault();
        if (ctx.abilitySystem.getArmedAbility() === mappedAbility) {
          ctx.actions.castLocalAbility(mappedAbility);
        } else {
          ctx.actions.armAbilitySlot(mappedAbility);
        }
        return;
      }
    }

    switch (e.code) {
      case 'KeyF': {
        if (!ctx.actions.handleContextInteract()) {
          ctx.actions.toggleDismount();
        }
        return;
      }
      case 'KeyH':
        if (ctx.player.state.freeRoam || ctx.onFoot.state.active) {
          ctx.actions.returnToTrack();
        }
        return;
      case 'KeyV': {
        const mode = ctx.actions.cycleCamera();
        if (!ctx.onFoot.state.active) {
          const labels = [t('camChase'), t('camLow'), t('camHood')];
          ctx.hud.showToast(labels[mode], 'gold');
        }
        return;
      }
      case 'KeyC': {
        if (ctx.onFoot.state.active) {
          ctx.audio.unlock();
          if (ctx.onFoot.toggleCrouch()) {
            ctx.audio.playUiClick();
            ctx.actions.saveCurrentSessionState();
          }
          return;
        }
        const mode = ctx.actions.cycleCamera();
        const labels = [t('camChase'), t('camLow'), t('camHood')];
        ctx.hud.showToast(labels[mode], 'gold');
        return;
      }
      case 'KeyM': {
        const muted = ctx.actions.toggleMute();
        ctx.hud.showToast(muted ? 'OFF' : 'ON', 'gold', muted ? 'soundOff' : 'soundOn');
        return;
      }
      case 'KeyP': {
        const scale = ctx.actions.togglePixelScale();
        ctx.hud.showToast(scale === 2 ? t('pixelMode') : t('hdMode'), 'gold');
        return;
      }
      case 'KeyU': {
        ctx.audio.unlock();
        ctx.actions.triggerLocalWeatherChange();
        return;
      }
      case 'KeyB': {
        if (ctx.onFoot.state.active) {
          ctx.audio.unlock();
          ctx.audio.playUiClick();
          ctx.emoteWheel.toggle();
          return;
        }
        ctx.actions.exitPointerLockSafe();
        ctx.audio.unlock();
        ctx.economyModal.open('shop');
        return;
      }
      case 'KeyN': {
        ctx.actions.exitPointerLockSafe();
        ctx.audio.unlock();
        ctx.worldMapModal.updateData(
          ctx.actions.buildWorldMapSnapshot(ctx.mqtt.getRemoteRiders())
        );
        ctx.worldMapModal.open(st.intruderRecords.length > 0 ? 'intruders' : 'markers');
        void ctx.actions.refreshMapAndIntruders();
        return;
      }
      case 'KeyT': {
        ctx.actions.stashCurrentHeldItem();
        return;
      }
      case 'KeyI': {
        ctx.audio.unlock();
        if (ctx.state.economyState.savedItems.length === 0) {
          ctx.hud.showToast(t('bagQuickEmpty'), 'gold', 'bag');
          return;
        }
        const opened = ctx.hud.toggleQuickBag();
        if (opened && ctx.onFoot.state.active) {
          ctx.actions.exitPointerLockSafe();
        }
        ctx.audio.playUiClick();
        return;
      }
      case 'Escape': {
        if (ctx.hud.isQuickBagOpen()) {
          ctx.hud.closeQuickBag();
          return;
        }
        break;
      }
    }

    // On-Foot building & tactical shortcuts
    if (ctx.onFoot.state.active) {
      if (e.code >= 'Digit1' && e.code <= 'Digit9') {
        const blockId = Number.parseInt(e.code.slice(5), 10) as BlockType;
        ctx.onFoot.selectBlock(blockId);
        return;
      }
      if (e.code === 'Digit0') {
        ctx.onFoot.selectBlock(10);
        return;
      }
      if (e.code === 'KeyJ') {
        ctx.actions.breakAimedBlock();
        return;
      }
      if (e.code === 'KeyK') {
        ctx.actions.placeAimedBlock();
        return;
      }
      if (e.code === 'KeyE') {
        if (!ctx.actions.handleContextInteract()) {
          ctx.actions.placeAimedBlock();
        }
        return;
      }
      if (e.code === 'KeyQ') {
        ctx.actions.pickAimedBlock();
        return;
      }
      if (e.code === 'KeyX') {
        ctx.audio.unlock();
        if (ctx.onFoot.triggerRoll()) {
          st.localEmoteSeq++;
        }
        return;
      }
      if (e.code === 'KeyR') {
        ctx.actions.useLocalHeldItem(0);
        return;
      }
      if (e.code === 'Tab') {
        ctx.player.cycleWeapon();
        const w = ctx.player.state.weapon;
        ctx.hud.showToast(weaponName(w), 'gold', WEAPON_ICON_MAP[w]);
        return;
      }
      return;
    }

    switch (e.code) {
      case 'KeyJ':
        ctx.player.queueAttack(1);
        break;
      case 'KeyK':
        ctx.player.queueAttack(2);
        break;
      case 'KeyE':
        ctx.actions.handleContextInteract();
        break;
      case 'KeyR':
      case 'KeyX':
        ctx.actions.useLocalHeldItem(0);
        break;
      case 'Tab':
        ctx.player.cycleWeapon();
        break;
    }
  });

  window.addEventListener('keyup', (e: KeyboardEvent) => {
    st.pressedKeys.delete(e.code);
  });

  window.addEventListener('blur', () => {
    clearHeldInputs();
  });

  ctx.canvas.addEventListener('contextmenu', (e: MouseEvent) => {
    e.preventDefault();
  });

  ctx.canvas.addEventListener('mousedown', (e: MouseEvent) => {
    if (e.button === 1) {
      e.preventDefault();
    }
  });

  ctx.canvas.addEventListener('auxclick', (e: MouseEvent) => {
    if (e.button === 1) {
      e.preventDefault();
    }
  });

  ctx.canvas.addEventListener('pointerdown', (e: PointerEvent) => {
    if (
      e.target !== ctx.canvas ||
      ctx.actions.isUiBlockingGameplay() ||
      ctx.hud.isRadialWheelPointer(e.pointerId) ||
      (e.target instanceof Element &&
        e.target.closest(
          '.vm-pubg-cluster, .vm-touch-layer, .vm-radial-wheel-overlay, .vm-emote-root'
        ))
    ) {
      return;
    }
    ctx.audio.unlock();

    if (e.pointerType !== 'touch') {
      if (e.button === 0) st.pressedKeys.add('Mouse0');
      else if (e.button === 2) st.pressedKeys.add('Mouse2');
    }

    const rect = ctx.canvas.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      st.mouseNdcX = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      st.mouseNdcY = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    }

    const armedId = ctx.abilitySystem.getArmedAbility();
    if (armedId) {
      if (e.button === 2) {
        ctx.abilitySystem.disarm();
        ctx.world.hideAimPreview();
        ctx.vfxHud.setArmed(false);
        return;
      }
      if (e.button === 0 || e.button === 1 || e.pointerType === 'touch') {
        if (e.button === 1) e.preventDefault();
        ctx.actions.castLocalAbility(armedId);
        return;
      }
    }

    if (ctx.onFoot.state.active) {
      if (e.pointerType === 'touch') {
        st.touchModeActive = true;
        if (st.dragLookPointerId === null) {
          st.dragLookPointerId = e.pointerId;
          st.dragLookLastX = e.clientX;
          st.dragLookLastY = e.clientY;
          st.dragLookMoved = 0;
          st.dragLookDownMs = performance.now();
          st.dragLookButton = 0;
          try {
            ctx.canvas.setPointerCapture(e.pointerId);
          } catch {
            // Ignore synthetic events
          }
        }
        return;
      }

      if (document.pointerLockElement === ctx.canvas) {
        if (e.button === 0) {
          ctx.actions.breakAimedBlock();
        } else if (e.button === 2) {
          if (st.skillModeEnabled) {
            ctx.actions.castLocalAbility(ctx.abilitySystem.getSelectedAbility());
          } else {
            ctx.actions.placeAimedBlock();
          }
        } else if (e.button === 1) {
          e.preventDefault();
          ctx.actions.pickAimedBlock();
        }
        return;
      }

      if (e.button === 2) {
        if (st.skillModeEnabled) {
          ctx.actions.castLocalAbility(ctx.abilitySystem.getSelectedAbility());
        } else {
          ctx.actions.placeAimedBlock();
        }
        return;
      }
      if (e.button === 1) {
        e.preventDefault();
        ctx.actions.pickAimedBlock();
        return;
      }
      if (e.button === 0) {
        st.dragLookPointerId = e.pointerId;
        st.dragLookLastX = e.clientX;
        st.dragLookLastY = e.clientY;
        st.dragLookMoved = 0;
        st.dragLookDownMs = performance.now();
        st.dragLookButton = 0;
        try {
          const lockReq = ctx.canvas.requestPointerLock?.() as unknown as
            | Promise<void>
            | undefined;
          if (lockReq && typeof lockReq.catch === 'function') {
            lockReq.catch(() => {
              // Fallback to drag-to-look
            });
          }
        } catch {
          // Fallback to drag-to-look
        }
      }
      return;
    }

    if (e.pointerType === 'touch') {
      st.touchModeActive = true;
      const fracX = e.clientX / Math.max(1, window.innerWidth);
      if (fracX < 0.42) {
        ctx.player.queueAttack(1);
        ctx.hud.flashTapAttack('left');
      } else if (fracX > 0.58) {
        ctx.player.queueAttack(2);
        ctx.hud.flashTapAttack('right');
      } else {
        ctx.player.queueAttack(0);
        ctx.hud.flashTapAttack(ctx.player.state.attackSide === 1 ? 'left' : 'right');
      }
      return;
    }

    if (e.button === 0) {
      ctx.player.queueAttack(0);
      ctx.hud.flashTapAttack(ctx.player.state.attackSide === 1 ? 'left' : 'right');
    } else if (e.button === 2) {
      ctx.player.queueAttack(2);
      ctx.hud.flashTapAttack('right');
    } else if (e.button === 1) {
      e.preventDefault();
      ctx.actions.castLocalAbility(ctx.abilitySystem.getSelectedAbility());
    }
  });

  window.addEventListener('mousemove', (e: MouseEvent) => {
    if (!ctx.onFoot.state.active || ctx.actions.isUiBlockingGameplay()) return;
    if (document.pointerLockElement === ctx.canvas) {
      st.pendingLookYaw -= e.movementX * 0.0024;
      st.pendingLookPitch -= e.movementY * 0.0024;
    }
  });

  window.addEventListener('pointermove', (e: PointerEvent) => {
    if (ctx.hud.isRadialWheelPointer(e.pointerId)) return;
    const rect = ctx.canvas.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      st.mouseNdcX = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      st.mouseNdcY = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    }
    if (
      !ctx.onFoot.state.active ||
      st.dragLookPointerId === null ||
      e.pointerId !== st.dragLookPointerId
    ) {
      return;
    }
    if (document.pointerLockElement === ctx.canvas) return;
    const dx = e.clientX - st.dragLookLastX;
    const dy = e.clientY - st.dragLookLastY;
    st.dragLookLastX = e.clientX;
    st.dragLookLastY = e.clientY;
    st.dragLookMoved += Math.hypot(dx, dy);
    const sens = e.pointerType === 'touch' ? 0.0052 : 0.0036;
    st.pendingLookYaw -= dx * sens;
    st.pendingLookPitch -= dy * sens;
  });

  function endDragLook(e: PointerEvent): void {
    if (ctx.hud.isRadialWheelPointer(e.pointerId)) return;
    if (e.pointerType !== 'touch') {
      if (e.button === 0) st.pressedKeys.delete('Mouse0');
      else if (e.button === 2) st.pressedKeys.delete('Mouse2');
      else if (e.type === 'pointercancel') {
        st.pressedKeys.delete('Mouse0');
        st.pressedKeys.delete('Mouse2');
      }
    }
    if (st.dragLookPointerId === null || e.pointerId !== st.dragLookPointerId) return;
    const wasQuickLeftTap =
      ctx.onFoot.state.active &&
      e.pointerType !== 'touch' &&
      st.dragLookButton === 0 &&
      st.dragLookMoved < 6 &&
      performance.now() - st.dragLookDownMs < 240 &&
      document.pointerLockElement !== ctx.canvas;
    st.dragLookPointerId = null;
    st.dragLookButton = -1;
    if (wasQuickLeftTap) {
      ctx.actions.breakAimedBlock();
    }
  }

  window.addEventListener('pointerup', endDragLook);
  window.addEventListener('pointercancel', endDragLook);
  document.addEventListener('pointerlockchange', () => {
    st.dragLookPointerId = null;
    st.dragLookButton = -1;
  });

  window.addEventListener(
    'wheel',
    (e: WheelEvent) => {
      if (ctx.actions.isUiBlockingGameplay()) return;
      if (Math.abs(e.deltaY) < 4) return;
      const dir = e.deltaY > 0 ? 1 : -1;
      if (!ctx.onFoot.state.active || st.skillModeEnabled) {
        const nowMs = performance.now();
        if (nowMs - st.lastSkillWheelMs < 75) return;
        st.lastSkillWheelMs = nowMs;
        ctx.actions.cycleSelectedAbility(dir);
        return;
      }
      ctx.onFoot.cycleBlock(dir);
    },
    { passive: true }
  );

  let orientResizeTimer: number | null = null;
  function handleViewportResize(): void {
    ctx.world.resize();
    ctx.actions.syncPerfViewportMetrics();
  }

  window.addEventListener('resize', handleViewportResize);
  window.visualViewport?.addEventListener('resize', handleViewportResize);
  window.addEventListener('orientationchange', () => {
    handleViewportResize();
    if (orientResizeTimer !== null) {
      window.clearTimeout(orientResizeTimer);
    }
    orientResizeTimer = window.setTimeout(() => {
      orientResizeTimer = null;
      handleViewportResize();
    }, 150);
  });

  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(() => {
      handleViewportResize();
    });
    ro.observe(ctx.canvas);
  }
}
