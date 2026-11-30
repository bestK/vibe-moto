import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import type { QualityLevel } from '../types';

/**
 * Final display-space grading pass (runs after OutputPass tone mapping).
 * Combines radial chromatic aberration pulse, warm/cool daylight grading,
 * gentle vignette, hit screen-flash overlay, and subtle film grain in one pass.
 */
export const GradeShader = {
  name: 'VfxGradeShader',

  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uTime: { value: 0 },
    uAberration: { value: 0 },
    uVignette: { value: 0.11 },
    uContrast: { value: 1.06 },
    uSaturation: { value: 1.05 },
    uVibrance: { value: 0.16 },
    uTemperature: { value: 0.024 },
    uMidtoneLift: { value: 0.008 },
    uGrain: { value: 0.012 },
    uSharpen: { value: 0.16 },
    uTexelSize: { value: new THREE.Vector2(1 / 1280, 1 / 720) },
    uFlashColor: { value: new THREE.Color(1, 1, 1) },
    uFlashStrength: { value: 0 },
    uSpeedFactor: { value: 0 },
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
    uniform float uContrast;
    uniform float uSaturation;
    uniform float uVibrance;
    uniform float uTemperature;
    uniform float uMidtoneLift;
    uniform float uGrain;
    uniform float uSharpen;
    uniform vec2  uTexelSize;
    uniform vec3  uFlashColor;
    uniform float uFlashStrength;
    uniform float uSpeedFactor;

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

      // Subtle radial chromatic aberration + high-speed peripheral radial motion blur
      float effAberration = uAberration + uSpeedFactor * 0.34;
      vec3 color;
      if (effAberration > 0.001) {
        vec2 offset = centered * r2 * effAberration * 0.022;
        color.r = texture2D(tDiffuse, clamp(uv + offset, 0.0, 1.0)).r;
        color.g = texture2D(tDiffuse, uv).g;
        color.b = texture2D(tDiffuse, clamp(uv - offset, 0.0, 1.0)).b;
      } else {
        color = texture2D(tDiffuse, uv).rgb;
      }

      // Subtle photographic micro-sharpening (makes real 1K PBR asphalt, cliff rock & reflections razor-crisp)
      if (uSharpen > 0.005) {
        vec3 nL = texture2D(tDiffuse, uv + vec2(-uTexelSize.x, 0.0)).rgb;
        vec3 nR = texture2D(tDiffuse, uv + vec2( uTexelSize.x, 0.0)).rgb;
        vec3 nT = texture2D(tDiffuse, uv + vec2(0.0,  uTexelSize.y)).rgb;
        vec3 nB = texture2D(tDiffuse, uv + vec2(0.0, -uTexelSize.y)).rgb;
        vec3 blur = (nL + nR + nT + nB) * 0.25;
        vec3 detail = clamp(color - blur, vec3(-0.08), vec3(0.08));
        color += detail * uSharpen;
      }

      if (uSpeedFactor > 0.01) {
        float edgeBlurMask = smoothstep(0.08, 0.42, r2) * uSpeedFactor;
        if (edgeBlurMask > 0.004) {
          vec2 radStep = centered * (edgeBlurMask * 0.024);
          vec3 s1 = texture2D(tDiffuse, clamp(uv - radStep, 0.0, 1.0)).rgb;
          vec3 s2 = texture2D(tDiffuse, clamp(uv - radStep * 2.0, 0.0, 1.0)).rgb;
          color = mix(color, (color * 0.50 + s1 * 0.32 + s2 * 0.18), clamp(edgeBlurMask * 0.72, 0.0, 0.62));
        }
      }

      // Crisp BOTW contrast (clean deep shadows, luminous skies, zero milky wash)
      color = (color - 0.5) * uContrast + 0.5;
      float luma = dot(color, vec3(0.2126, 0.7152, 0.0722));

      // Selective vibrance lifts airy sky blues & natural sage-emerald greens without clipping neon tones
      float maxC = max(color.r, max(color.g, color.b));
      float minC = min(color.r, min(color.g, color.b));
      float sat = maxC - minC;
      float effSat = uSaturation + uVibrance * (1.0 - clamp(sat * 1.35, 0.0, 1.0));
      color = mix(vec3(luma), color, effSat);

      // Subtle Zelda BOTW split-tone: sunlit golden-cream midtones + crisp cool sky-blue shadows
      float midWeight = clamp(1.0 - abs(luma - 0.50) * 1.55, 0.14, 1.0);
      float shadowWeight = (1.0 - smoothstep(0.06, 0.42, luma)) * 0.65;
      color += vec3(1.0, 0.96, 0.86) * (uMidtoneLift * midWeight);
      color += vec3(-0.008, 0.004, 0.022) * shadowWeight;
      color.r += uTemperature * 0.078 * midWeight;
      color.g += uTemperature * 0.018 * midWeight;
      color.b -= uTemperature * 0.074 * midWeight;

      // Gentle vignette (open airy framing in sunlit BOTW daytime, richer at dusk/night)
      if (uVignette > 0.001) {
        color *= 1.0 - uVignette * smoothstep(0.20, 0.82, r2 * 1.85);
      }

      // Crisp anime edge speedlines at 180+ km/h & nitro overdrive (strictly peripheral, center stays clear)
      if (uSpeedFactor > 0.01) {
        float edgeR = length(centered * vec2(1.0, 0.88));
        float periph = smoothstep(0.29, 0.58, edgeR);
        if (periph > 0.002) {
          float angle = atan(centered.y, centered.x);
          float rayId = floor(angle * 46.0);
          float rayRand = hash12(vec2(rayId, 17.3));
          float rayPhase = fract(angle * 46.0) - 0.5;
          float raySharp = smoothstep(0.24, 0.02, abs(rayPhase));
          float pulse = smoothstep(0.32, 0.88, sin(uTime * (22.0 + rayRand * 16.0) - edgeR * 18.0 + rayRand * 6.283) * 0.5 + 0.5);
          float lineMask = periph * raySharp * pulse * step(0.42, rayRand) * uSpeedFactor;
          vec3 speedTint = mix(vec3(0.84, 0.95, 1.0), vec3(1.0, 0.96, 0.82), step(0.82, rayRand));
          color += speedTint * (lineMask * 0.32);
        }
      }

      // Hit / ability screen-flash overlay
      if (uFlashStrength > 0.001) {
        color = mix(color, uFlashColor, clamp(uFlashStrength, 0.0, 1.0) * 0.65);
      }

      // Subtle film grain (disabled on medium/low)
      if (uGrain > 0.0005) {
        float grain = hash12(uv * vec2(1920.0, 1080.0) + fract(uTime) * 137.0) - 0.5;
        color += grain * uGrain;
      }

      gl_FragColor = vec4(max(color, 0.0), 1.0);
    }
  `,
};

/**
 * Complete post-processing pipeline tuned for Zelda BOTW daytime clarity
 * and luminous dusk/night VFX bloom (strictly non-MSAA HalfFloat + half-res bloom for 60 FPS).
 *
 * Quality tiers:
 * - 'high':   Non-MSAA HalfFloat EffectComposer + half-res UnrealBloomPass + OutputPass + GradeShader (with grain)
 * - 'medium': Non-MSAA HalfFloat EffectComposer + 0.35x UnrealBloomPass + OutputPass + GradeShader (no grain)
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

  private elapsed = 0;
  private flashStrength = 0;
  private readonly flashColor = new THREE.Color(1, 1, 1);
  private chromaticPulse = 0;
  private speedIntensity = 0;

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
    this.width = Math.max(1, size.x);
    this.height = Math.max(1, size.y);
    this.dpr = renderer.getPixelRatio();

    // Explicit non-MSAA HalfFloat render target avoids expensive WebGL2 4x MSAA full-screen resolves
    const rt = new THREE.WebGLRenderTarget(
      Math.max(2, Math.floor(this.width * this.dpr)),
      Math.max(2, Math.floor(this.height * this.dpr)),
      {
        type: THREE.HalfFloatType,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        samples: 0,
      }
    );
    this.composer = new EffectComposer(renderer, rt);
    this.composer.setPixelRatio(this.dpr);
    this.composer.setSize(this.width, this.height);

    this.renderPass = new RenderPass(scene, camera);
    this.composer.addPass(this.renderPass);

    // Half-res bloom (Gaussian blur looks identical/silkier while cutting bloom fill-rate by 75%!)
    const initBloomScale = this.quality === 'high' ? 0.5 : 0.35;
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(
        Math.max(2, Math.floor(this.width * initBloomScale)),
        Math.max(2, Math.floor(this.height * initBloomScale))
      ),
      0.25,
      0.32,
      1.12
    );
    this.composer.addPass(this.bloomPass);

    // ACESFilmic tone mapping + linear-to-sRGB conversion
    this.outputPass = new OutputPass();
    this.composer.addPass(this.outputPass);

    this.gradePass = new ShaderPass(GradeShader);
    this.gradePass.uniforms.uFlashColor.value = new THREE.Color(1, 1, 1);
    this.composer.addPass(this.gradePass);

    this.applyQualityAndLighting();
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
   * Smoothly adapts silky half-res bloom and color grade between dusk/night (0) and bright daytime (1).
   * At day01 = 1: threshold 1.12, strength 0.25, radius 0.32, vignette 0.16, sat 1.09, contrast 1.04.
   * At day01 = 0: threshold 0.88, strength 0.44, radius 0.42, vignette 0.28, sat 1.14, contrast 1.06.
   */
  setDaylightFactor(day01: number): void {
    this.daylightFactor = THREE.MathUtils.clamp(day01, 0, 1);
    this.applyQualityAndLighting();
  }

  triggerFlash(colorHex: number, strength = 0.45): void {
    this.flashColor.setHex(colorHex);
    this.flashStrength = Math.max(this.flashStrength, THREE.MathUtils.clamp(strength, 0, 1));
  }

  triggerChromaticPulse(strength = 0.6): void {
    this.chromaticPulse = Math.max(this.chromaticPulse, THREE.MathUtils.clamp(strength, 0, 2.0));
  }

  /**
   * Drives high-speed peripheral speedlines & subtle radial motion blur (0 = off, 1 = full overdrive).
   */
  setSpeedIntensity(intensity01: number): void {
    this.speedIntensity = THREE.MathUtils.clamp(intensity01, 0, 1);
  }

  resize(w: number, h: number, dpr?: number): void {
    this.width = Math.max(1, Math.floor(w));
    this.height = Math.max(1, Math.floor(h));
    if (dpr !== undefined) {
      this.dpr = Math.max(0.5, dpr);
    }

    this.composer.setPixelRatio(this.dpr);
    this.composer.setSize(this.width, this.height);

    const bloomScale = this.quality === 'high' ? 0.5 : 0.35;
    this.bloomPass.setSize(
      Math.max(2, Math.floor(this.width * bloomScale)),
      Math.max(2, Math.floor(this.height * bloomScale))
    );
    (this.gradePass.uniforms.uTexelSize.value as THREE.Vector2).set(
      1 / Math.max(1, this.width * this.dpr),
      1 / Math.max(1, this.height * this.dpr)
    );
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
    if (this.quality === 'low') {
      this.renderer.render(this.scene, this.camera);
      return;
    }

    const u = this.gradePass.uniforms;
    u.uTime.value = this.elapsed;
    u.uFlashStrength.value = this.flashStrength;
    (u.uFlashColor.value as THREE.Color).copy(this.flashColor);
    const baseAberration = this.quality === 'high' ? 0.08 : 0.0;
    u.uAberration.value = baseAberration + this.chromaticPulse;
    u.uSpeedFactor.value = this.speedIntensity;

    this.composer.render(safeDt);
  }

  dispose(): void {
    this.bloomPass.dispose();
    this.outputPass.dispose();
    this.gradePass.dispose();
    this.composer.dispose();
  }

  private applyQualityAndLighting(): void {
    const day = this.daylightFactor;

    // Day: tight HDR threshold 1.28, subtle strength 0.16 (only real sun glints/headlights/VFX bloom, zero hazy wash)
    // Dusk/Night: threshold 0.90, strength 0.40 (luminous magic/neon/nitro/taillight glow)
    const dayStrengthMul = this.quality === 'medium' ? 0.85 : 1.0;
    this.bloomPass.threshold = THREE.MathUtils.lerp(0.90, 1.28, day);
    this.bloomPass.strength = THREE.MathUtils.lerp(0.40, 0.16, day) * dayStrengthMul;
    this.bloomPass.radius = THREE.MathUtils.lerp(0.40, 0.30, day);
    this.bloomPass.enabled = this.quality !== 'low';

    const u = this.gradePass.uniforms;
    u.uTemperature.value = THREE.MathUtils.lerp(-0.036, 0.016, day);
    u.uMidtoneLift.value = THREE.MathUtils.lerp(0.0, 0.002, day);
    u.uSaturation.value = THREE.MathUtils.lerp(1.08, 1.03, day);
    u.uVibrance.value = THREE.MathUtils.lerp(0.08, 0.10, day);
    u.uContrast.value = THREE.MathUtils.lerp(1.08, 1.07, day);
    u.uVignette.value = THREE.MathUtils.lerp(0.24, 0.10, day);
    u.uGrain.value = this.quality === 'high' ? 0.006 : 0.0;
    u.uSharpen.value = this.quality === 'high' ? 0.22 : this.quality === 'medium' ? 0.12 : 0.0;
  }
}
