type BootStage = 'engine' | 'assets' | 'scene' | 'ready';

interface BootStateSnapshot {
  pct: number;
  done: boolean;
  stage: BootStage;
  glbDone: number;
  glbTotal: number;
  texDone: number;
  texTotal: number;
  hdriDone: boolean;
  modelsApplied: boolean;
}

declare global {
  interface Window {
    __VMOTO_BOOT_TIMER__?: number;
    __VMOTO_CAST_TIMER__?: number;
    __VMOTO_BOOT__?: BootStateSnapshot;
  }
}

class BootLoaderController {
  private dismissed = false;
  private finishing = false;
  private engineReady = false;
  private glbDone = 0;
  private glbTotal = 31;
  private texDone = 0;
  private texTotal = 21;
  private hdriDone = false;
  private modelsApplied = false;
  private sceneWarmed = false;
  private displayedPct = 0;
  private stage: BootStage = 'engine';
  private postModelTimer: number | null = null;
  private hardFallbackTimer: number | null = null;

  constructor() {
    if (typeof window === 'undefined') return;
    if (window.__VMOTO_BOOT_TIMER__) {
      window.clearInterval(window.__VMOTO_BOOT_TIMER__);
      window.__VMOTO_BOOT_TIMER__ = undefined;
    }
    const fill = this.getEl('vm-boot-bar-fill');
    if (fill) {
      const currentWidth = Number.parseFloat(fill.style.width || '0');
      if (Number.isFinite(currentWidth) && currentWidth > 0) {
        this.displayedPct = Math.min(20, Math.round(currentWidth));
      }
    }
    this.hardFallbackTimer = window.setTimeout(() => {
      this.finish();
    }, 12000);
    this.syncDom();
  }

  private isZh(): boolean {
    try {
      const saved = window.localStorage.getItem('vibemoto_lang');
      if (saved === 'en') return false;
      if (saved === 'zh') return true;
    } catch {
      // Ignore restricted storage contexts
    }
    const navLang = (typeof navigator !== 'undefined' ? navigator.language : 'zh') || 'zh';
    return !/^en\b/i.test(navLang);
  }

  private getEl(id: string): HTMLElement | null {
    if (typeof document === 'undefined') return null;
    return document.getElementById(id);
  }

  reportEngineReady(): void {
    if (this.dismissed) return;
    this.engineReady = true;
    if (this.stage === 'engine') this.stage = 'assets';
    this.syncDom();
  }

  reportPbrTextureProgress(loaded: number, total: number): void {
    if (this.dismissed) return;
    this.texDone = Math.max(this.texDone, Math.min(total, loaded));
    this.texTotal = Math.max(1, total);
    this.syncDom();
    this.checkAutoFinish();
  }

  reportHdriDone(): void {
    if (this.dismissed) return;
    this.hdriDone = true;
    this.syncDom();
    this.checkAutoFinish();
  }

  reportGlbProgress(loaded: number, total: number): void {
    if (this.dismissed) return;
    this.glbDone = Math.max(this.glbDone, Math.min(total, loaded));
    this.glbTotal = Math.max(1, total);
    if (this.stage === 'engine') this.stage = 'assets';
    this.syncDom();
  }

  isLoading(): boolean {
    return !this.dismissed && !this.finishing;
  }

  reportSceneWarmed(): void {
    this.sceneWarmed = true;
    this.checkAutoFinish();
  }

  reportHqModelsApplied(): void {
    if (this.dismissed) return;
    this.modelsApplied = true;
    this.glbDone = this.glbTotal;
    this.stage = 'scene';
    this.syncDom();
    this.checkAutoFinish();
    if (!this.finishing && this.postModelTimer === null && typeof window !== 'undefined') {
      // Give one small warmup job per painted frame, without waiting indefinitely for assets.
      this.postModelTimer = window.setTimeout(() => {
        this.finish();
      }, 2000);
    }
  }

  private computeTargetPct(): number {
    if (this.dismissed || this.finishing) return 100;
    const engineWeight = this.engineReady ? 18 : 10;
    const glbRatio = this.glbTotal > 0 ? this.glbDone / this.glbTotal : 1;
    const texRatio = this.texTotal > 0 ? this.texDone / this.texTotal : 1;
    const hdriWeight = this.hdriDone ? 10 : 0;
    const appliedWeight = this.modelsApplied ? 7 : 0;
    const raw = engineWeight + glbRatio * 45 + texRatio * 20 + hdriWeight + appliedWeight;
    return Math.min(99, Math.round(raw));
  }

  private checkAutoFinish(): void {
    if (this.dismissed || this.finishing) return;
    const texturesMostlyReady = this.texDone >= this.texTotal;
    if (this.sceneWarmed && this.modelsApplied && texturesMostlyReady && this.hdriDone) {
      this.finish();
    }
  }

  private getStatusText(): string {
    const zh = this.isZh();
    if (this.stage === 'ready' || this.finishing) {
      return zh ? '引擎就绪，进入赛道...' : 'Ready! Entering highway...';
    }
    if (this.stage === 'scene' || this.modelsApplied) {
      return zh ? '正在编译光影与首帧画面...' : 'Compiling shaders & first frame...';
    }
    if (this.glbDone > 0 && this.glbDone < this.glbTotal) {
      return zh
        ? `正在加载 3D 载具与场景模型 (${this.glbDone}/${this.glbTotal})...`
        : `Loading 3D vehicles & world models (${this.glbDone}/${this.glbTotal})...`;
    }
    if (this.texDone > 0 && this.texDone < this.texTotal) {
      return zh
        ? `正在加载高清 PBR 贴图 (${this.texDone}/${this.texTotal})...`
        : `Loading PBR textures (${this.texDone}/${this.texTotal})...`;
    }
    return zh ? '正在初始化 3D 渲染引擎...' : 'Initializing 3D render engine...';
  }

  private syncDom(): void {
    const target = this.computeTargetPct();
    if (target > this.displayedPct) {
      this.displayedPct = target;
    }

    if (typeof window !== 'undefined') {
      window.__VMOTO_BOOT__ = {
        pct: this.displayedPct,
        done: this.dismissed,
        stage: this.stage,
        glbDone: this.glbDone,
        glbTotal: this.glbTotal,
        texDone: this.texDone,
        texTotal: this.texTotal,
        hdriDone: this.hdriDone,
        modelsApplied: this.modelsApplied,
      };
    }

    const fill = this.getEl('vm-boot-bar-fill');
    if (fill) fill.style.width = `${this.displayedPct}%`;

    const pctEl = this.getEl('vm-boot-pct');
    if (pctEl) pctEl.textContent = `${this.displayedPct}%`;

    const statusEl = this.getEl('vm-boot-status');
    if (statusEl) statusEl.textContent = this.getStatusText();
  }

  private finish(): void {
    if (this.dismissed || this.finishing) return;
    this.finishing = true;
    this.stage = 'ready';
    this.displayedPct = 100;
    if (this.postModelTimer !== null && typeof window !== 'undefined') {
      window.clearTimeout(this.postModelTimer);
      this.postModelTimer = null;
    }
    if (this.hardFallbackTimer !== null && typeof window !== 'undefined') {
      window.clearTimeout(this.hardFallbackTimer);
      this.hardFallbackTimer = null;
    }
    this.syncDom();

    const doHide = () => {
      if (this.dismissed) return;
      this.dismissed = true;
      if (typeof window !== 'undefined') {
        if (window.__VMOTO_BOOT__) window.__VMOTO_BOOT__.done = true;
        if (window.__VMOTO_CAST_TIMER__) {
          window.clearInterval(window.__VMOTO_CAST_TIMER__);
          window.__VMOTO_CAST_TIMER__ = undefined;
        }
      }
      const root = this.getEl('vm-boot-loader');
      if (!root) return;
      root.classList.add('is-done');
      window.setTimeout(() => {
        root.remove();
      }, 380);
    };

    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      // Wait 2 painted frames so WebGL shader compilation finishes behind the curtain
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(doHide);
      });
    } else {
      doHide();
    }
  }
}

let _controller: BootLoaderController | null = null;

export function getBootLoader(): BootLoaderController {
  if (!_controller) {
    _controller = new BootLoaderController();
  }
  return _controller;
}
