import * as THREE from 'three';

export interface StaticTextureOptions {
  wrapS?: THREE.Wrapping;
  wrapT?: THREE.Wrapping;
  magFilter?: THREE.MagnificationTextureFilter;
  minFilter?: THREE.MinificationTextureFilter;
  generateMipmaps?: boolean;
  anisotropy?: number;
  colorSpace?: THREE.ColorSpace;
  repeatX?: number;
  repeatY?: number;
}

/**
 * Releases a temporary HTMLCanvasElement's 2D backing store immediately so
 * mobile WebKit (iOS Safari/Chrome) does not retain its IOSurface/CG memory.
 */
export function releaseCanvas(canvas: HTMLCanvasElement | null | undefined): void {
  if (!canvas) return;
  canvas.width = 0;
  canvas.height = 0;
}

/**
 * Creates a neutral 1x1 fallback DataTexture when a 2D canvas context is unavailable.
 */
export function createFallbackDataTexture(
  options: StaticTextureOptions = {}
): THREE.DataTexture {
  const tex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, THREE.RGBAFormat);
  applyStaticTextureOptions(tex, options);
  return tex;
}

function applyStaticTextureOptions(
  tex: THREE.DataTexture,
  options: StaticTextureOptions
): THREE.DataTexture {
  tex.flipY = true;
  if (options.wrapS !== undefined) tex.wrapS = options.wrapS;
  if (options.wrapT !== undefined) tex.wrapT = options.wrapT;
  if (options.magFilter !== undefined) tex.magFilter = options.magFilter;
  if (options.minFilter !== undefined) tex.minFilter = options.minFilter;
  if (options.generateMipmaps !== undefined) tex.generateMipmaps = options.generateMipmaps;
  if (options.anisotropy !== undefined) tex.anisotropy = options.anisotropy;
  if (options.colorSpace !== undefined) tex.colorSpace = options.colorSpace;
  if (
    options.repeatX !== undefined &&
    options.repeatY !== undefined &&
    options.repeatX > 0 &&
    options.repeatY > 0
  ) {
    tex.repeat.set(options.repeatX, options.repeatY);
  }
  tex.needsUpdate = true;
  return tex;
}

/**
 * Snapshots a procedural HTMLCanvasElement into a standalone THREE.DataTexture
 * (preserving CanvasTexture flipY=true orientation) and immediately shrinks the
 * source canvas to 0x0 to release WebKit 2D canvas backing-store memory.
 */
export function canvasToDataTexture(
  canvas: HTMLCanvasElement,
  options: StaticTextureOptions = {}
): THREE.DataTexture {
  const w = canvas.width;
  const h = canvas.height;
  if (w <= 0 || h <= 0) {
    releaseCanvas(canvas);
    return createFallbackDataTexture(options);
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    releaseCanvas(canvas);
    return createFallbackDataTexture(options);
  }
  let pixels: Uint8Array;
  try {
    const imgData = ctx.getImageData(0, 0, w, h);
    pixels = new Uint8Array(imgData.data);
  } catch {
    releaseCanvas(canvas);
    return createFallbackDataTexture(options);
  }
  releaseCanvas(canvas);
  const tex = new THREE.DataTexture(pixels, w, h, THREE.RGBAFormat);
  return applyStaticTextureOptions(tex, options);
}
