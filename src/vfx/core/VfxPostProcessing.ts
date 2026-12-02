import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import type { QualityLevel } from '../types';

/**
 * Selective soft-knee bloom pre-filter (replaces UnrealBloomPass's hard luminosity high-pass).
 *
 * - Brightness = max(luma, 0.75 * maxRGB) so saturated LED tail-lights / nitro plasma / neon pass the
 *   threshold while the broad bright azure sky, white clouds & sunlit road stay un-bloomed.
 * - Soft-knee subtraction (Unity/UE style) keeps only the energy ABOVE the threshold, so nothing near
 *   the threshold turns into a hazy wash; a luminance clamp kills HDR sun fireflies & temporal flicker.
 */
const SOFT_KNEE_HIGHPASS_FRAG = /* glsl */ `
uniform sampler2D tDiffuse;
uniform vec3 defaultColor;
uniform float defaultOpacity;
uniform float luminosityThreshold;
uniform float smoothWidth;

varying vec2 vUv;

void main() {
	vec3 c = texture2D( tDiffuse, vUv ).rgb;
	c = max( c, vec3( 0.0 ) );
	float lumaV = dot( c, vec3( 0.2126, 0.7152, 0.0722 ) );
	float maxV = max( c.r, max( c.g, c.b ) );
	float br = max( lumaV, maxV * 0.75 );
	// Firefly clamp: sun disc HDR peaks can be very large, cap so bloom stays silky & stable
	float capScale = min( 1.0, 10.0 / max( br, 1e-4 ) );
	c *= capScale;
	br *= capScale;
	float knee = max( smoothWidth, 1e-4 );
	float soft = clamp( br - luminosityThreshold + knee, 0.0, 2.0 * knee );
	soft = soft * soft / ( 4.0 * knee );
	float contrib = max( soft, br - luminosityThreshold ) / max( br, 1e-4 );
	gl_FragColor = vec4( c * contrib, 1.0 );
}
`;

/**
 * Final display-space cinematic grading pass (runs after OutputPass ACES tone mapping + sRGB).
 * Combines: speed-reactive lens (radial streak blur + chromatic fringe ONLY at high boost speed),
 * photographic micro-sharpening, filmic S-curve contrast (never crushes blacks / clips whites),
 * vibrance-aware saturation, clean cool-shadow / sunlit-highlight split-tone, aspect-aware cinematic
 * vignette, hit flash, luma-weighted film grain and anti-banding dither in ONE full-screen pass.
 */
export const GradeShader = {
  name: 'VfxGradeShader',

  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uTime: { value: 0 },
    uAberration: { value: 0 },
    uVignette: { value: 0.05 },
    uLowHealth: { value: 0 },
    /** Filmic S-curve contrast amount (0 = neutral, ~0.15-0.25 = cinematic). */
    uContrast: { value: 0.16 },
    uSaturation: { value: 1.07 },
    uVibrance: { value: 0.16 },
    uTemperature: { value: 0.008 },
    uMidtoneLift: { value: 0.008 },
    uShadowTint: { value: new THREE.Vector3(-0.004, 0.003, 0.012) },
    uHighlightTint: { value: new THREE.Vector3(1.015, 1.0, 0.985) },
    uGrain: { value: 0.012 },
    uDither: { value: 1.0 },
    uSharpen: { value: 0.16 },
    uTexelSize: { value: new THREE.Vector2(1 / 1280, 1 / 720) },
    uAspect: { value: 1280 / 720 },
    uFlashColor: { value: new THREE.Color(1, 1, 1) },
    uFlashStrength: { value: 0 },
    uSpeedFactor: { value: 0 },
    /** Speed lens strength multiplier (quality-tier scaled). */
    uSpeedLens: { value: 1.0 },
    /** Number of radial streak taps (0..4, quality-tier scaled). */
    uRadialTaps: { value: 4 },
    /** Faint peripheral air-streak intensity (0 disables). */
    uSpeedLines: { value: 0.1 },
  },

  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,

  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform float uAberration;
    uniform float uVignette;
    uniform float uLowHealth;
    uniform float uContrast;
    uniform float uSaturation;
    uniform float uVibrance;
    uniform float uTemperature;
    uniform float uMidtoneLift;
    uniform vec3  uShadowTint;
    uniform vec3  uHighlightTint;
    uniform float uGrain;
    uniform float uDither;
    uniform float uSharpen;
    uniform vec2  uTexelSize;
    uniform float uAspect;
    uniform vec3  uFlashColor;
    uniform float uFlashStrength;
    uniform float uSpeedFactor;
    uniform float uSpeedLens;
    uniform float uRadialTaps;
    uniform float uSpeedLines;

    varying vec2 vUv;

    float hash12(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }

    void main() {
      vec2 uv = vUv;
      vec2 centered = uv - 0.5;
      float r2 = dot(centered, centered);

      // Speed-reactive lens only engages at genuinely high boost speed (subtle, never at cruise)
      float speedLens = smoothstep(0.30, 1.0, uSpeedFactor) * uSpeedLens;

      // 1. Radial chromatic fringe: impact pulses + faint high-speed lens hint (edges only)
      float effAberration = uAberration + speedLens * 0.42;
      vec3 color;
      if (effAberration > 0.001) {
        vec2 offset = centered * r2 * effAberration * 0.02;
        color.r = texture2D(tDiffuse, clamp(uv + offset, 0.0, 1.0)).r;
        color.g = texture2D(tDiffuse, uv).g;
        color.b = texture2D(tDiffuse, clamp(uv - offset, 0.0, 1.0)).b;
      } else {
        color = texture2D(tDiffuse, uv).rgb;
      }

      // 2. Photographic micro-sharpening (skipped on strongly radial-blurred edge pixels during nitro)
      float edgeBlurMask = speedLens > 0.01 ? smoothstep(0.05, 0.34, r2) * speedLens : 0.0;
      if (uSharpen > 0.005 && edgeBlurMask < 0.14) {
        vec3 nL = texture2D(tDiffuse, uv + vec2(-uTexelSize.x, 0.0)).rgb;
        vec3 nR = texture2D(tDiffuse, uv + vec2( uTexelSize.x, 0.0)).rgb;
        vec3 nT = texture2D(tDiffuse, uv + vec2(0.0,  uTexelSize.y)).rgb;
        vec3 nB = texture2D(tDiffuse, uv + vec2(0.0, -uTexelSize.y)).rgb;
        vec3 blur = (nL + nR + nT + nB) * 0.25;
        vec3 detail = clamp(color - blur, vec3(-0.06), vec3(0.06));
        color += detail * (uSharpen * (1.0 - edgeBlurMask * 6.0));
      }

      // 3. Peripheral radial streak blur (center of frame always stays razor sharp)
      if (edgeBlurMask > 0.004 && uRadialTaps > 0.5) {
        vec2 radStep = centered * (edgeBlurMask * 0.018);
        vec3 acc = color;
        float wSum = 1.0;
        for (int i = 1; i <= 3; i++) {
          if (float(i) > uRadialTaps) break;
          float fi = float(i);
          float w = 1.0 - fi * 0.22;
          acc += texture2D(tDiffuse, clamp(uv - radStep * fi, 0.0, 1.0)).rgb * w;
          wSum += w;
        }
        color = mix(color, acc / wSum, clamp(edgeBlurMask * 1.15, 0.0, 0.78));
      }

      color = max(color, 0.0);

      // 4. Filmic S-curve contrast (deepens mids without crushing darks or clipping highlights)
      vec3 xc = clamp(color, 0.0, 1.0);
      vec3 sCurve = xc * xc * (3.0 - 2.0 * xc);
      color += (sCurve - xc) * uContrast;

      // 5. Vibrance-aware saturation (lifts muted tones, protects already-saturated neon & LEDs)
      float luma = dot(color, vec3(0.2126, 0.7152, 0.0722));
      float maxC = max(color.r, max(color.g, color.b));
      float minC = min(color.r, min(color.g, color.b));
      float sat = maxC - minC;
      float effSat = uSaturation + uVibrance * (1.0 - clamp(sat * 1.4, 0.0, 1.0));
      color = mix(vec3(luma), color, effSat);

      color = mix(color, vec3(dot(color, vec3(0.2126, 0.7152, 0.0722))), uLowHealth * 0.65);

      // 6. Split-tone: clean cool-blue shadow fill + faintly warm sunlit highlights (golden at sunset)
      float shadowW = 1.0 - smoothstep(0.0, 0.42, luma);
      float highW = smoothstep(0.52, 1.0, luma);
      float midWeight = clamp(1.0 - abs(luma - 0.48) * 1.7, 0.0, 1.0);
      color += uShadowTint * shadowW;
      color *= mix(vec3(1.0), uHighlightTint, highW);
      color += vec3(1.0, 0.95, 0.86) * (uMidtoneLift * midWeight);
      color.r += uTemperature * 0.075 * midWeight;
      color.g += uTemperature * 0.016 * midWeight;
      color.b -= uTemperature * 0.07 * midWeight;

      // 7. Aspect-aware vignette (near-invisible in daylight, richer at dusk; never a dark tunnel)
      if (uVignette > 0.001) {
        vec2 vc = centered * vec2(mix(1.0, uAspect, 0.35), 1.0);
        float vr = length(vc) * 1.55;
        float vig = smoothstep(0.42, 1.18, vr);
        vig *= vig;
        color *= 1.0 - uVignette * vig * vec3(0.92, 1.0, 1.1);
      }

      // 8. Faint peripheral air streaks at overdrive (Forza-style wind rush, never anime rays)
      if (uSpeedLines > 0.001 && speedLens > 0.05) {
        float edgeR = length(centered * vec2(1.0, 0.88));
        float periph = smoothstep(0.33, 0.62, edgeR);
        if (periph > 0.002) {
          float angle = atan(centered.y, centered.x);
          float rayId = floor(angle * 58.0);
          float rayRand = hash12(vec2(rayId, 17.3));
          float rayPhase = fract(angle * 58.0) - 0.5;
          float raySharp = smoothstep(0.22, 0.0, abs(rayPhase));
          float pulse = smoothstep(0.45, 0.95, sin(uTime * (20.0 + rayRand * 14.0) - edgeR * 16.0 + rayRand * 6.283) * 0.5 + 0.5);
          float lineMask = periph * raySharp * pulse * step(0.55, rayRand) * speedLens;
          color += vec3(1.0, 0.97, 0.9) * (lineMask * uSpeedLines);
        }
      }

      // 9. Hit / ability screen-flash overlay
      if (uFlashStrength > 0.001) {
        color = mix(color, uFlashColor, clamp(uFlashStrength, 0.0, 1.0) * 0.65);
      }

      // 10. Luma-weighted film grain (strongest in mids, invisible in deep shadows/highlights) + dither
      float n = hash12(uv * vec2(1920.0, 1080.0) + fract(uTime) * 137.0) - 0.5;
      if (uGrain > 0.0005) {
        float grainW = 0.35 + midWeight * 0.65;
        color += n * uGrain * grainW;
      }
      color += n * (uDither / 255.0);

      gl_FragColor = vec4(max(color, 0.0), 1.0);
    }
  `,
};

/** Public tuning snapshot for the cinematic look (live-tweakable via `VfxPostProcessing.setLookOverrides`). */
export interface CinematicLookOverrides {
  bloomThreshold?: number;
  bloomStrength?: number;
  bloomRadius?: number;
  bloomKnee?: number;
  contrast?: number;
  saturation?: number;
  vibrance?: number;
  vignette?: number;
  temperature?: number;
}

/**
 * Cinematic filmic post-processing pipeline (strictly non-MSAA HalfFloat + reduced-res bloom for 60 FPS).
 *
 * Quality tiers:
 * - 'high':   HalfFloat EffectComposer + 0.5x soft-knee selective bloom + OutputPass (ACES) + full GradeShader
 *             (sharpen, 4-tap radial speed lens, air streaks, grain)
 * - 'medium': HalfFloat EffectComposer + 0.35x soft-knee bloom + OutputPass + GradeShader (2-tap speed lens,
 *             no streaks, no grain, dither only)
 * - 'low':    Bypass EffectComposer completely, calling renderer.render(scene, camera) directly
 */
export class VfxPostProcessing {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.Camera;
  private readonly composer: EffectComposer;
  private readonly renderPass: RenderPass;
  private readonly bloomPass: UnrealBloomPass;
  private readonly outputPass: OutputPass;
  private readonly gradePass: ShaderPass;

  private quality: QualityLevel;
  private daylightFactor = 1.0;
  private width: number;
  private height: number;
  private dpr: number;
  private bufWidth: number;
  private bufHeight: number;

  private elapsed = 0;
  private flashStrength = 0;
  private lowHealth = 0;
  private readonly flashColor = new THREE.Color(1, 1, 1);
  private chromaticPulse = 0;
  private speedIntensity = 0;
  private overrides: CinematicLookOverrides = {};

  constructor(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.Camera,
    initialQuality: QualityLevel = 'high'
  ) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.quality = initialQuality;

    const size = renderer.getSize(new THREE.Vector2());
    this.width = Math.max(1, Math.floor(size.x));
    this.height = Math.max(1, Math.floor(size.y));
    this.dpr = Math.max(0.5, renderer.getPixelRatio());
    this.bufWidth = Math.max(2, Math.floor(this.width * this.dpr));
    this.bufHeight = Math.max(2, Math.floor(this.height * this.dpr));

    // Explicit non-MSAA HalfFloat render target avoids expensive WebGL2 4x MSAA full-screen resolves
    // while keeping 1:1 texel alignment with the renderer's high-DPI backing buffer.
    const rt = new THREE.WebGLRenderTarget(this.bufWidth, this.bufHeight, {
      type: THREE.HalfFloatType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      samples: 0,
    });
    this.composer = new EffectComposer(renderer, rt);
    // Drive EffectComposer with exact integer drawing-buffer pixels (pixelRatio=1) so RT1/RT2 match
    // WebGLRenderer's Math.floor(w * dpr) backing buffer 1:1 with zero fractional bilinear softening.
    this.composer.setPixelRatio(1);
    this.composer.setSize(this.bufWidth, this.bufHeight);

    this.renderPass = new RenderPass(scene, camera);
    this.composer.addPass(this.renderPass);

    // High-DPI-aware selective bloom (scaled from backing buffer, never 1x-only CSS pixels)
    const initBloomScale = this.quality === 'high' ? 0.5 : 0.4;
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(
        Math.max(2, Math.floor(this.bufWidth * initBloomScale)),
        Math.max(2, Math.floor(this.bufHeight * initBloomScale))
      ),
      0.22,
      0.32,
      1.08
    );
    // Swap the hard luminosity cut for a selective soft-knee pre-filter (see SOFT_KNEE_HIGHPASS_FRAG)
    this.bloomPass.materialHighPassFilter.fragmentShader = SOFT_KNEE_HIGHPASS_FRAG;
    this.bloomPass.materialHighPassFilter.needsUpdate = true;
    // Filmic warm halation on the widest mips: LED/neon cores stay true-colour, outer glow turns golden
    const tints = this.bloomPass.bloomTintColors;
    if (tints.length >= 5) {
      tints[0].set(1.0, 1.0, 1.0);
      tints[1].set(1.0, 0.99, 0.97);
      tints[2].set(1.0, 0.97, 0.92);
      tints[3].set(1.0, 0.94, 0.86);
      tints[4].set(1.0, 0.9, 0.8);
    }
    this.composer.addPass(this.bloomPass);

    // ACESFilmic tone mapping + linear-to-sRGB conversion
    this.outputPass = new OutputPass();
    this.composer.addPass(this.outputPass);

    this.gradePass = new ShaderPass(GradeShader);
    this.gradePass.uniforms.uFlashColor.value = new THREE.Color(1, 1, 1);
    this.composer.addPass(this.gradePass);

    this.applyQualityAndLighting();
    this.updateTexelUniforms();
  }

  getQuality(): QualityLevel {
    return this.quality;
  }

  setQuality(q: QualityLevel): void {
    if (this.quality === q) return;
    this.quality = q;
    this.applyQualityAndLighting();
    this.resize(this.width, this.height, this.dpr);
  }

  /**
   * Smoothly adapts selective bloom and filmic grade between dusk/night (0) and bright daytime (1).
   * day01 = 1 (bright sunny): threshold 0.95, knee 0.12, strength 0.28, vignette 0.05, S-curve 0.16.
   * day01 = 0 (dusk/night):   threshold 0.88, knee 0.20, strength 0.34, vignette 0.20, S-curve 0.20.
   * Sunset (~0.52) lands in between with a warmer golden-hour temperature & split-tone.
   */
  setDaylightFactor(day01: number): void {
    const next = THREE.MathUtils.clamp(day01, 0, 1);
    if (Math.abs(next - this.daylightFactor) < 0.0005) return;
    this.daylightFactor = next;
    this.applyQualityAndLighting();
  }

  /** Live tuning hook (e.g. from devtools / QA): override any cinematic look parameter. Pass {} to reset. */
  setLookOverrides(overrides: CinematicLookOverrides): void {
    this.overrides = { ...overrides };
    this.applyQualityAndLighting();
  }

  setLowHealth(amount: number): void {
    this.lowHealth = THREE.MathUtils.clamp(amount, 0, 1);
    this.gradePass.uniforms.uLowHealth.value = this.lowHealth;
  }

  triggerFlash(colorHex: number, strength = 0.45): void {
    this.flashColor.setHex(colorHex);
    this.flashStrength = Math.max(this.flashStrength, THREE.MathUtils.clamp(strength, 0, 1));
  }

  triggerChromaticPulse(strength = 0.6): void {
    this.chromaticPulse = Math.max(this.chromaticPulse, THREE.MathUtils.clamp(strength, 0, 2.0));
  }

  /**
   * Drives the speed-reactive lens (0 = off, 1 = full nitro overdrive). Effects only engage above ~0.3
   * so normal cruising stays perfectly clean; peaks at boost speed with a subtle radial streak + fringe.
   */
  setSpeedIntensity(intensity01: number): void {
    this.speedIntensity = THREE.MathUtils.clamp(intensity01, 0, 1);
  }

  getBufferSize(): { width: number; height: number; dpr: number } {
    return {
      width: this.bufWidth,
      height: this.bufHeight,
      dpr: this.dpr,
    };
  }

  resize(w: number, h: number, dpr?: number): void {
    this.width = Math.max(1, Math.floor(w));
    this.height = Math.max(1, Math.floor(h));
    if (dpr !== undefined) {
      this.dpr = Math.max(0.5, dpr);
    } else {
      this.dpr = Math.max(0.5, this.renderer.getPixelRatio());
    }

    // Match WebGLRenderer's backing buffer dimensions (Math.floor(w * dpr)) 1:1
    this.bufWidth = Math.max(2, Math.floor(this.width * this.dpr));
    this.bufHeight = Math.max(2, Math.floor(this.height * this.dpr));

    // Composer runs at pixelRatio = 1 with exact integer backing pixels so RT1/RT2 never drift by subpixels
    this.composer.setSize(this.bufWidth, this.bufHeight);

    const bloomScale = this.quality === 'high' ? 0.5 : 0.4;
    this.bloomPass.setSize(
      Math.max(2, Math.floor(this.bufWidth * bloomScale)),
      Math.max(2, Math.floor(this.bufHeight * bloomScale))
    );
    this.updateTexelUniforms();
  }

  precompile(object: THREE.Object3D): void {
    const previousTarget = this.renderer.getRenderTarget();
    // Programs compiled for the backbuffer and linear composer buffers differ.
    this.renderer.setRenderTarget(this.quality === 'low' ? null : this.composer.readBuffer);
    try {
      this.renderer.compile(object, this.camera, this.scene);
    } finally {
      this.renderer.setRenderTarget(previousTarget);
    }
  }

  render(dt: number): void {
    const safeDt = Math.min(Math.max(dt, 0), 0.1);
    this.elapsed += safeDt;

    // Exponential decay for transient impact flash and chromatic aberration pulse
    if (this.flashStrength > 0.0005) {
      this.flashStrength *= Math.exp(-8.5 * safeDt);
      if (this.flashStrength < 0.001) this.flashStrength = 0;
    }
    if (this.chromaticPulse > 0.0005) {
      this.chromaticPulse *= Math.exp(-9.0 * safeDt);
      if (this.chromaticPulse < 0.001) this.chromaticPulse = 0;
    }

    // Low quality bypasses EffectComposer completely for maximum 60 FPS headroom
    if (this.quality === 'low' && this.lowHealth <= 0) {
      this.renderer.render(this.scene, this.camera);
      return;
    }

    const u = this.gradePass.uniforms;
    // Wrap time so grain/streak hashes keep float precision during long sessions
    u.uTime.value = this.elapsed % 3600;
    u.uFlashStrength.value = this.flashStrength;
    (u.uFlashColor.value as THREE.Color).copy(this.flashColor);
    // No constant fringe: chromatic hint only on impact pulses & high-speed boost (handled in shader)
    u.uAberration.value = this.chromaticPulse;
    u.uSpeedFactor.value = this.speedIntensity;

    this.composer.render(safeDt);
  }

  dispose(): void {
    this.bloomPass.dispose();
    this.outputPass.dispose();
    this.gradePass.dispose();
    this.composer.dispose();
  }

  private updateTexelUniforms(): void {
    const u = this.gradePass.uniforms;
    (u.uTexelSize.value as THREE.Vector2).set(
      1 / Math.max(1, this.bufWidth),
      1 / Math.max(1, this.bufHeight)
    );
    u.uAspect.value = this.width / Math.max(1, this.height);
  }

  private applyQualityAndLighting(): void {
    const day = this.daylightFactor;
    const o = this.overrides;
    const isHigh = this.quality === 'high';
    const isMedium = this.quality === 'medium';
    // Golden-hour weight peaks at sunset (~0.52) and fades toward full noon / deep night
    const golden = 1.0 - Math.min(1, Math.abs(day - 0.55) / 0.45);

    // Selective soft-knee bloom: subtle & crisp so bright daylight roads/sky/UI never haze over,
    // while LED head/tail-lights, nitro plasma, ability impacts & neon glow cleanly.
    const strengthMul = isMedium ? 0.9 : 1.0;
    this.bloomPass.threshold = o.bloomThreshold ?? THREE.MathUtils.lerp(0.9, 1.08, day);
    this.bloomPass.strength = (o.bloomStrength ?? THREE.MathUtils.lerp(0.3, 0.22, day)) * strengthMul;
    this.bloomPass.radius = o.bloomRadius ?? THREE.MathUtils.lerp(0.44, 0.3, day);
    const hp = this.bloomPass.highPassUniforms as Record<string, { value: unknown }>;
    if (hp.smoothWidth) {
      // Tight knee: broad bright regions sitting under threshold add zero milky haze
      hp.smoothWidth.value = o.bloomKnee ?? THREE.MathUtils.lerp(0.16, 0.09, day);
    }
    this.bloomPass.enabled = this.quality !== 'low';

    // Crisp sunlit vibrancy: clean S-curve contrast, punchy-but-protected saturation, cool-blue clean
    // shadows (never muddy), faintly warm sunlit highlights, near-invisible daytime vignette.
    const u = this.gradePass.uniforms;
    u.uTemperature.value = o.temperature ?? THREE.MathUtils.lerp(-0.03, 0.008, day) + golden * 0.024;
    u.uMidtoneLift.value = THREE.MathUtils.lerp(0.0, 0.008, day);
    u.uSaturation.value = o.saturation ?? THREE.MathUtils.lerp(1.06, 1.07, day);
    u.uVibrance.value = o.vibrance ?? THREE.MathUtils.lerp(0.1, 0.16, day);
    u.uContrast.value = o.contrast ?? THREE.MathUtils.lerp(0.2, 0.16, day);
    u.uVignette.value = o.vignette ?? THREE.MathUtils.lerp(0.2, 0.05, day) + golden * 0.04;
    (u.uShadowTint.value as THREE.Vector3).set(
      THREE.MathUtils.lerp(0.0, -0.004, day) + golden * 0.01,
      THREE.MathUtils.lerp(0.004, 0.003, day) + golden * 0.002,
      THREE.MathUtils.lerp(0.016, 0.012, day) - golden * 0.012
    );
    (u.uHighlightTint.value as THREE.Vector3).set(
      1.0 + 0.015 * day + golden * 0.025,
      1.0,
      1.0 - 0.015 * day - golden * 0.035
    );
    u.uGrain.value = isHigh ? 0.005 : 0.0;
    u.uDither.value = 1.0;
    u.uSharpen.value = isHigh ? 0.22 : isMedium ? 0.18 : 0.0;
    u.uSpeedLens.value = isHigh ? 1.0 : 0.75;
    u.uRadialTaps.value = isHigh ? 3 : 2;
    u.uSpeedLines.value = isHigh ? 0.1 : 0.0;
  }
}
