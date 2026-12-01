import * as THREE from 'three';
import type { WeatherId } from './WeatherSystem';

export interface HqArchBlockTextures {
  grass: THREE.CanvasTexture;
  stone: THREE.CanvasTexture;
  wood: THREE.CanvasTexture;
  brick: THREE.CanvasTexture;
  road: THREE.CanvasTexture;
}

export interface HqTextureAtlas {
  roadMap: THREE.CanvasTexture;
  roadRoughnessMap: THREE.CanvasTexture;
  roadNormalMap: THREE.CanvasTexture;
  terrainMap: THREE.CanvasTexture;
  terrainNormalMap: THREE.CanvasTexture;
  terrainRoughnessMap: THREE.CanvasTexture;
  curbMap: THREE.CanvasTexture;
  curbNormalMap: THREE.CanvasTexture;
  curbRoughnessMap: THREE.CanvasTexture;
  radialShadowMap: THREE.CanvasTexture;
  boostPadMap: THREE.CanvasTexture;
  billboardMaps: THREE.CanvasTexture[];
  lapArchMap: THREE.CanvasTexture;
  gasSignMap: THREE.CanvasTexture;
  dinerSignMap: THREE.CanvasTexture;
  archBlockMaps: HqArchBlockTextures;
  skyTextures: Record<WeatherId, THREE.CanvasTexture>;
  getSky(weather: WeatherId): THREE.CanvasTexture;
}

let _cachedHqAtlas: HqTextureAtlas | null = null;

function makeSmoothCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  return [c, ctx];
}

function toSmoothPbrTexture(
  canvas: HTMLCanvasElement,
  wrapS: THREE.Wrapping,
  wrapT: THREE.Wrapping,
  srgb: boolean,
  anisotropy = 8
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = anisotropy;
  tex.wrapS = wrapS;
  tex.wrapT = wrapT;
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** Deterministic 2D hash in [0, 1] for tileable smooth procedural noise. */
function hash2(ix: number, iy: number, periodX: number, periodY: number, seed: number): number {
  const x = ((ix % periodX) + periodX) % periodX;
  const y = ((iy % periodY) + periodY) % periodY;
  let n = (x * 374761393 + y * 668265263 + seed * 1442695041) | 0;
  n = (n ^ (n >>> 13)) * 1274126177;
  n = n ^ (n >>> 16);
  return (n >>> 0) / 4294967295;
}

/** Smooth tileable 2D value noise in [0, 1]. */
function tileNoise2D(
  u: number,
  v: number,
  freqX: number,
  freqY: number,
  seed: number
): number {
  const x = u * freqX;
  const y = v * freqY;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);

  const n00 = hash2(ix, iy, freqX, freqY, seed);
  const n10 = hash2(ix + 1, iy, freqX, freqY, seed);
  const n01 = hash2(ix, iy + 1, freqX, freqY, seed);
  const n11 = hash2(ix + 1, iy + 1, freqX, freqY, seed);

  const nx0 = n00 + (n10 - n00) * sx;
  const nx1 = n01 + (n11 - n01) * sx;
  return nx0 + (nx1 - nx0) * sy;
}

/** Tileable multi-octave smooth FBM in [0, 1]. */
function tileFbm(u: number, v: number, baseFreq: number, octaves: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let freq = baseFreq;
  for (let o = 0; o < octaves; o++) {
    sum += tileNoise2D(u, v, freq, freq, seed + o * 31) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return sum / norm;
}

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v | 0;
}

/**
 * Converts a scalar heightfield [0..1] into a tileable tangent-space normal map via Sobel gradients.
 */
function heightFieldToNormalTexture(
  heights: Float32Array,
  W: number,
  H: number,
  strength: number,
  wrapS: THREE.Wrapping,
  wrapT: THREE.Wrapping,
  anisotropy = 8
): THREE.CanvasTexture {
  const [c, ctx] = makeSmoothCanvas(W, H);
  const img = ctx.createImageData(W, H);
  const out = img.data;
  const wrapX = wrapS === THREE.RepeatWrapping;
  const wrapY = wrapT === THREE.RepeatWrapping;

  const sample = (x: number, y: number): number => {
    const sx = wrapX ? ((x % W) + W) % W : x < 0 ? 0 : x >= W ? W - 1 : x;
    const sy = wrapY ? ((y % H) + H) % H : y < 0 ? 0 : y >= H ? H - 1 : y;
    return heights[sy * W + sx];
  };

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const tl = sample(x - 1, y - 1);
      const tc = sample(x, y - 1);
      const tr = sample(x + 1, y - 1);
      const ml = sample(x - 1, y);
      const mr = sample(x + 1, y);
      const bl = sample(x - 1, y + 1);
      const bc = sample(x, y + 1);
      const br = sample(x + 1, y + 1);

      const dX = (tr + 2 * mr + br - (tl + 2 * ml + bl)) * strength;
      const dY = (bl + 2 * bc + br - (tl + 2 * tc + tr)) * strength;
      let nx = -dX;
      let ny = dY; // flip Y for OpenGL/Three.js UV orientation
      let nz = 1.0;
      const inv = 1.0 / Math.hypot(nx, ny, nz);
      nx *= inv;
      ny *= inv;
      nz *= inv;

      const idx = (y * W + x) * 4;
      out[idx] = clampByte((nx * 0.5 + 0.5) * 255);
      out[idx + 1] = clampByte((ny * 0.5 + 0.5) * 255);
      out[idx + 2] = clampByte((nz * 0.5 + 0.5) * 255);
      out[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return toSmoothPbrTexture(c, wrapS, wrapT, false, anisotropy);
}

/**
 * 512x1024 lane-aligned packed highway surface map (one 15.2 m x 12 m road tile, repeat 1:1 on road UV):
 * - R: thermoplastic paint integrity (1 = intact, 0 = chipped / worn through to aggregate)
 * - G: physically authored roughness — polished longitudinal tire-wear grooves (0.42-0.50) inside the
 *      8 wheel paths vs matte aggregate (~0.76) and dusty shoulders (~0.80); glossy tar-sealed cracks (0.5)
 * - B: cavity / grime (1 = clean, lower = tar snakes, paving seams, repair-patch edges, open pores)
 * Tileable along V so the 12 m UV re-basing of the road ribbon never pops.
 */
function createRoadPackedSurfaceMap(): THREE.CanvasTexture {
  const W = 512;
  const H = 1024;
  const [canvas, ctx] = makeSmoothCanvas(W, H);
  const img = ctx.createImageData(W, H);
  const d = img.data;
  const laneCenters = [0.125, 0.375, 0.625, 0.875];

  // Deterministic tileable repair patches (rectangular sealant overlays)
  const patches: { u0: number; u1: number; v0: number; v1: number }[] = [];
  for (let i = 0; i < 3; i++) {
    const pu = 0.08 + hash2(i, 3, 97, 97, 4401) * 0.8;
    const pv = hash2(i, 7, 97, 97, 4409);
    const pw = 0.05 + hash2(i, 11, 97, 97, 4421) * 0.09;
    const ph = 0.04 + hash2(i, 13, 97, 97, 4423) * 0.08;
    patches.push({ u0: pu, u1: pu + pw, v0: pv, v1: pv + ph });
  }

  for (let y = 0; y < H; y++) {
    const v = y / H;
    for (let x = 0; x < W; x++) {
      const u = x / W;

      // Rubber-polished wheel paths (matches road shader lanes)
      let tire = 0;
      for (let i = 0; i < laneCenters.length; i++) {
        const lc = laneCenters[i];
        const dL = (u - (lc - 0.044)) / 0.03;
        const dR = (u - (lc + 0.044)) / 0.03;
        tire += Math.exp(-dL * dL) + Math.exp(-dR * dR);
      }
      if (tire > 1) tire = 1;

      // Longitudinal micro-grooves (fine across, long along travel direction)
      const groove = tileNoise2D(u, v, 220, 6, 4507);
      const grooveFine = tileNoise2D(u, v, 512, 12, 4513);
      // Isotropic aggregate grain + per-pixel grit
      const agg = tileNoise2D(u, v, 128, 200, 4519);
      const grit = hash2(x, y, W, H, 4523);

      const edgeDist = Math.min(u, 1 - u);
      const shoulder = edgeDist < 0.07 ? (0.07 - edgeDist) / 0.07 : 0;

      // Organic tar-sealed crack network (iso-lines of tileable fbm, concentrated near shoulders/zones)
      const crackField = tileFbm(u, v, 6, 3, 4547);
      const crackZone = tileNoise2D(u, v, 3, 4, 4549);
      const crackW = 0.0042 + crackZone * 0.002;
      const crackLine = Math.max(0, 1 - Math.abs(crackField - 0.5) / crackW);
      const crack = crackLine * Math.min(1, Math.max(0, (crackZone - 0.45) * 3.2 + shoulder * 0.8));

      // Longitudinal paving seam under the centre line
      const seam = Math.exp(-Math.pow((u - 0.5) / 0.0035, 2));

      // Repair patches
      let patch = 0;
      let patchEdge = 0;
      for (let p = 0; p < patches.length; p++) {
        const pr = patches[p];
        let pv = v;
        if (pv < pr.v0) pv += 1; // wrap along V
        if (u >= pr.u0 && u <= pr.u1 && pv >= pr.v0 && pv <= pr.v1) {
          patch = 1;
          const e = Math.min(u - pr.u0, pr.u1 - u, (pv - pr.v0) * 0.8, (pr.v1 - pv) * 0.8);
          if (e < 0.004) patchEdge = 1 - e / 0.004;
        }
      }

      // --- G: roughness ---
      let rough = 0.78 + (agg - 0.5) * 0.1 + (grit - 0.5) * 0.06 + shoulder * 0.06;
      const rTrack = 0.42 + (groove - 0.5) * 0.06 + (grooveFine - 0.5) * 0.03 + (grit - 0.5) * 0.02;
      rough = rough + (rTrack - rough) * tire;
      rough = rough + (0.64 + (agg - 0.5) * 0.06 - rough) * patch;
      rough = rough + (0.5 - rough) * crack;

      // --- B: cavity ---
      let cavity = 1 - crack * 0.62 - seam * 0.28 - patchEdge * 0.35 - patch * 0.1;
      if (grit < 0.035) cavity -= 0.18;
      cavity -= (1 - agg) * 0.05;

      // --- R: paint integrity ---
      const chipField = tileFbm(u, v, 40, 2, 4561) * 0.72 + grit * 0.28;
      let integrity = 1 - Math.min(1, Math.max(0, (chipField - 0.64) / 0.08));
      if (grit > 0.965) integrity *= 0.25; // pinhole pores
      integrity *= 1 - crack * 0.85;
      integrity *= 1 - tire * 0.18 * (groove > 0.62 ? 1 : 0);

      const idx = (y * W + x) * 4;
      d[idx] = clampByte(integrity * 255);
      d[idx + 1] = clampByte(rough * 255);
      d[idx + 2] = clampByte(cavity * 255);
      d[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return toSmoothPbrTexture(canvas, THREE.ClampToEdgeWrapping, THREE.RepeatWrapping, false, 16);
}

/**
 * 512x512 realistic weathered coastal highway asphalt PBR set (albedo + roughness + tangent normal map).
 * Coarse mineral aggregate grain, polished darker tire tracks, subtle tar seams, weathered golden-amber
 * double centerlines and crisp white dashed lane markings with asphalt pores peeking through!
 */
function createRoadTextures(): {
  roadMap: THREE.CanvasTexture;
  roadRoughnessMap: THREE.CanvasTexture;
  roadNormalMap: THREE.CanvasTexture;
} {
  const W = 512;
  const H = 512;
  const [albedoCanvas, aCtx] = makeSmoothCanvas(W, H);
  const [roughCanvas, rCtx] = makeSmoothCanvas(W, H);

  const albedoImg = aCtx.createImageData(W, H);
  const roughImg = rCtx.createImageData(W, H);
  const aData = albedoImg.data;
  const rData = roughImg.data;
  const heightField = new Float32Array(W * H);

  // 4 highway lanes centered at 1/8, 3/8, 5/8, 7/8 across road width
  const laneCenters = [0.125, 0.375, 0.625, 0.875];

  for (let y = 0; y < H; y++) {
    const v = y / H;
    for (let x = 0; x < W; x++) {
      const u = x / W;

      // Multi-octave asphalt mineral aggregate & weathering
      const macro = tileFbm(u, v, 5, 3, 17);
      const med = tileNoise2D(u, v, 24, 24, 41);
      const gravel = tileNoise2D(u, v, 84, 84, 73);
      const grit = hash2(x, y, W, H, 139); // sharp single-pixel mineral aggregate sparkle/pores
      const seamNoise = tileNoise2D(u, v, 8, 16, 223);

      // Subtle longitudinal paving seam & occasional weathered micro-cracks
      const paveSeam = Math.exp(-Math.pow((u - 0.5) / 0.008, 2)) * 0.25;
      const crackMask = Math.abs(seamNoise - 0.5) < 0.012 ? 0.24 : 0;

      // Realistic polished rubber tire tracks in each of the 4 lanes
      let tireWear = 0;
      for (let i = 0; i < laneCenters.length; i++) {
        const lc = laneCenters[i];
        const dL = (u - (lc - 0.046)) / 0.030;
        const dR = (u - (lc + 0.046)) / 0.030;
        tireWear += Math.exp(-dL * dL) + Math.exp(-dR * dR);
      }
      if (tireWear > 1) tireWear = 1;

      // Sun-baked dusty gravel verge along outer shoulders
      const edgeDist = Math.min(u, 1 - u);
      const shoulderShade = edgeDist < 0.065 ? (0.065 - edgeDist) / 0.065 : 0;
      const dustNoise = tileFbm(u * 2.0 + 0.31, v * 2.0, 14, 3, 199);
      const dustWear =
        edgeDist < 0.095
          ? Math.pow((0.095 - edgeDist) / 0.095, 1.45) * (0.45 + dustNoise * 0.75)
          : 0;

      // Authentic sun-baked medium-dark neutral asphalt grey (NOT glossy navy-black plastic!)
      const aggregate = (macro - 0.5) * 18 + (med - 0.5) * 14 + (gravel - 0.5) * 20 + (grit - 0.5) * 24;
      const wearDark = tireWear * 13 + shoulderShade * 6 + (paveSeam + crackMask) * 26;

      // Subtle pale limestone aggregate flecks scattered in the tarmac
      const fleck = grit > 0.91 ? 18 : grit < 0.08 ? -14 : 0;

      const baseR = 92 + aggregate + fleck - wearDark;
      const baseG = 94 + aggregate + fleck - wearDark;
      const baseB = 98 + aggregate * 0.96 + fleck - wearDark * 0.95;

      // Blend warm sunlit coastal gravel dust into outer shoulder edge
      const r = clampByte(baseR + dustWear * 56);
      const g = clampByte(baseG + dustWear * 48);
      const b = clampByte(baseB + dustWear * 32);

      // Realistic matte asphalt (0.86..0.97) with slightly smoother rubber-polished tire tracks (0.74)
      const roughNorm = Math.max(
        0.72,
        Math.min(
          0.98,
          0.91 - tireWear * 0.14 + (gravel - 0.5) * 0.08 + (grit - 0.5) * 0.06 + dustWear * 0.06
        )
      );
      const roughByte = clampByte(roughNorm * 255);

      // Heightfield for crisp tangent-space asphalt normal map
      heightField[y * W + x] =
        0.5 +
        (gravel - 0.5) * 0.36 +
        (grit - 0.5) * 0.34 +
        (med - 0.5) * 0.18 -
        paveSeam * 0.4 -
        crackMask * 0.55;

      const idx = (y * W + x) * 4;
      aData[idx] = r;
      aData[idx + 1] = g;
      aData[idx + 2] = b;
      aData[idx + 3] = 255;

      rData[idx] = roughByte;
      rData[idx + 1] = roughByte;
      rData[idx + 2] = roughByte;
      rData[idx + 3] = 255;
    }
  }

  aCtx.putImageData(albedoImg, 0, 0);
  rCtx.putImageData(roughImg, 0, 0);

  // Paint slightly weathered realistic highway thermoplastics (keeps asphalt pores showing through!)
  const paintWeatheredLine = (
    x: number,
    y: number,
    w: number,
    h: number,
    color: string,
    roughVal: number,
    alpha = 0.88
  ) => {
    aCtx.save();
    aCtx.globalAlpha = alpha;
    aCtx.fillStyle = color;
    aCtx.fillRect(x, y, w, h);
    aCtx.restore();
    const rv = clampByte(roughVal * 255);
    rCtx.fillStyle = `rgb(${rv},${rv},${rv})`;
    rCtx.fillRect(x, y, w, h);
  };

  // Crisp weathered white outer shoulder lines
  paintWeatheredLine(14, 0, 10, H, '#e9e6dc', 0.82, 0.86);
  paintWeatheredLine(W - 24, 0, 10, H, '#e9e6dc', 0.82, 0.86);

  // Authentic highway amber-gold double centerline
  paintWeatheredLine(244, 0, 8, H, '#e8b434', 0.80, 0.90);
  paintWeatheredLine(260, 0, 8, H, '#e8b434', 0.80, 0.90);

  // Crisp slightly worn white lane dashes at 1/4 and 3/4 road width
  aCtx.save();
  aCtx.globalAlpha = 0.88;
  aCtx.fillStyle = '#ece9df';
  rCtx.fillStyle = 'rgb(206,206,206)';
  for (let y = 24; y < H; y += 128) {
    aCtx.beginPath();
    aCtx.roundRect(124, y, 8, 68, 2);
    aCtx.roundRect(380, y, 8, 68, 2);
    aCtx.fill();

    rCtx.beginPath();
    rCtx.roundRect(124, y, 8, 68, 2);
    rCtx.roundRect(380, y, 8, 68, 2);
    rCtx.fill();
  }
  aCtx.restore();

  // Subtle asphalt grain erosion back over painted stripes so markings look physically painted onto rough tarmac
  const postImg = aCtx.getImageData(0, 0, W, H);
  const pd = postImg.data;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const idx = (y * W + x) * 4;
      const g = (hash2(x, y, W, H, 777) - 0.5) * 16;
      pd[idx] = clampByte(pd[idx] + g);
      pd[idx + 1] = clampByte(pd[idx + 1] + g);
      pd[idx + 2] = clampByte(pd[idx + 2] + g);
    }
  }
  aCtx.putImageData(postImg, 0, 0);

  // Raised road-stud cat's eyes nestled between the double centerline
  for (let y = 64; y < H; y += 128) {
    aCtx.fillStyle = '#f2d98a';
    aCtx.beginPath();
    aCtx.roundRect(253, y, 6, 8, 2);
    aCtx.fill();
    rCtx.fillStyle = 'rgb(128,128,128)';
    rCtx.fillRect(253, y, 6, 8);
  }

  return {
    roadMap: toSmoothPbrTexture(
      albedoCanvas,
      THREE.ClampToEdgeWrapping,
      THREE.RepeatWrapping,
      true,
      16
    ),
    // Lane-aligned packed PBR surface map (R paint integrity, G roughness w/ tire-wear grooves, B cavity)
    roadRoughnessMap: createRoadPackedSurfaceMap(),
    roadNormalMap: heightFieldToNormalTexture(
      heightField,
      W,
      H,
      1.65,
      THREE.ClampToEdgeWrapping,
      THREE.RepeatWrapping,
      16
    ),
  };
}

/**
 * 512x512 realistic sunlit coastal grassland PBR texture set (albedo + normal + roughness).
 * Replaces blurry neon-green Play-Doh gradients with crisp tactile grass blades, dry straw, and soil pores.
 */
function createTerrainTextures(): {
  terrainMap: THREE.CanvasTexture;
  terrainNormalMap: THREE.CanvasTexture;
  terrainRoughnessMap: THREE.CanvasTexture;
} {
  const W = 512;
  const H = 512;
  const [c, ctx] = makeSmoothCanvas(W, H);
  const [rc, rCtx] = makeSmoothCanvas(W, H);
  const img = ctx.createImageData(W, H);
  const rImg = rCtx.createImageData(W, H);
  const data = img.data;
  const rData = rImg.data;
  const heightField = new Float32Array(W * H);

  for (let y = 0; y < H; y++) {
    const v = y / H;
    for (let x = 0; x < W; x++) {
      const u = x / W;

      const broad = tileFbm(u, v, 4, 3, 211);
      const clumps = tileFbm(u + 0.14, v * 0.88 + 0.27, 10, 3, 307);
      const blades = tileNoise2D(u, v, 64, 96, 521);
      const fine = hash2(x, y, W, H, 419);

      // Earthy soil & dry coastal grass pockets mixed organically into sunlit olive-green grass
      const soilMask = Math.max(0, Math.min(1, (0.42 - clumps) * 2.4));
      const dryMask = Math.max(0, Math.min(1, (broad - 0.56) * 2.2));

      const bladeVar = (blades - 0.5) * 34 + (fine - 0.5) * 24;
      const clumpVar = (clumps - 0.5) * 28;

      // Neutral-natural bright base (tinted cleanly by biome PBR terrain color in WorldRenderer)
      let r = 174 + clumpVar * 0.9 + bladeVar * 0.85 + dryMask * 26 - soilMask * 16;
      let g = 192 + clumpVar * 0.85 + bladeVar * 1.0 + dryMask * 12 - soilMask * 34;
      let b = 148 + clumpVar * 0.55 + bladeVar * 0.65 - dryMask * 14 - soilMask * 30;

      const idx = (y * W + x) * 4;
      data[idx] = clampByte(r);
      data[idx + 1] = clampByte(g);
      data[idx + 2] = clampByte(b);
      data[idx + 3] = 255;

      const roughByte = clampByte(Math.max(0.86, Math.min(0.99, 0.94 + soilMask * 0.04 - (blades - 0.5) * 0.06)) * 255);
      rData[idx] = roughByte;
      rData[idx + 1] = roughByte;
      rData[idx + 2] = roughByte;
      rData[idx + 3] = 255;

      heightField[y * W + x] =
        0.5 + (clumps - 0.5) * 0.28 + (blades - 0.5) * 0.42 + (fine - 0.5) * 0.24 - soilMask * 0.22;
    }
  }
  ctx.putImageData(img, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  // Fine crisp organic grass blade & dry straw strokes (wrapped seamlessly)
  ctx.lineCap = 'round';
  for (let i = 0; i < 420; i++) {
    const cx = hash2(i, 10, 1024, 1024, 1103) * W;
    const cy = hash2(i, 11, 1024, 1024, 1109) * H;
    const len = 5 + hash2(i, 12, 1024, 1024, 1117) * 9;
    const kind = hash2(i, 13, 1024, 1024, 1123);
    ctx.strokeStyle =
      kind > 0.68
        ? 'rgba(222, 214, 152, 0.34)' // sunlit dry coastal grass
        : kind > 0.32
          ? 'rgba(130, 166, 98, 0.34)' // natural olive blade
          : 'rgba(84, 110, 66, 0.32)'; // deep turf shadow blade
    ctx.lineWidth = 1.25;

    for (let ox = -1; ox <= 1; ox++) {
      for (let oy = -1; oy <= 1; oy++) {
        const px = cx + ox * W;
        const py = cy + oy * H;
        if (px < -14 || px > W + 14 || py < -14 || py > H + 14) continue;
        for (let b = -1; b <= 1; b++) {
          const tipX = px + b * 3.2 + 1.2;
          const tipY = py - len * (b === 0 ? 1.0 : 0.75);
          ctx.beginPath();
          ctx.moveTo(px + b * 1.1, py);
          ctx.quadraticCurveTo(px + b * 2.0, py - len * 0.55, tipX, tipY);
          ctx.stroke();
        }
      }
    }
  }

  return {
    terrainMap: toSmoothPbrTexture(c, THREE.RepeatWrapping, THREE.RepeatWrapping, true, 16),
    terrainNormalMap: heightFieldToNormalTexture(
      heightField,
      W,
      H,
      2.2,
      THREE.RepeatWrapping,
      THREE.RepeatWrapping,
      16
    ),
    terrainRoughnessMap: toSmoothPbrTexture(rc, THREE.RepeatWrapping, THREE.RepeatWrapping, false, 8),
  };
}

/**
 * 256x256 realistic weathered painted concrete racing curb PBR set (albedo + normal + roughness).
 */
function createCurbTextures(): {
  curbMap: THREE.CanvasTexture;
  curbNormalMap: THREE.CanvasTexture;
  curbRoughnessMap: THREE.CanvasTexture;
} {
  const W = 256;
  const H = 256;
  const [c, ctx] = makeSmoothCanvas(W, H);
  const [rc, rCtx] = makeSmoothCanvas(W, H);

  // Top half: weathered racing crimson paint over concrete
  const redGrad = ctx.createLinearGradient(0, 0, W, 0);
  redGrad.addColorStop(0, '#962830');
  redGrad.addColorStop(0.14, '#bd3840');
  redGrad.addColorStop(0.5, '#c93f47');
  redGrad.addColorStop(0.86, '#b5343c');
  redGrad.addColorStop(1, '#85222a');
  ctx.fillStyle = redGrad;
  ctx.fillRect(0, 0, W, 128);

  // Bottom half: weathered off-white painted concrete
  const whiteGrad = ctx.createLinearGradient(0, 0, W, 0);
  whiteGrad.addColorStop(0, '#b5b1a6');
  whiteGrad.addColorStop(0.14, '#d8d4c8');
  whiteGrad.addColorStop(0.5, '#e2dfd4');
  whiteGrad.addColorStop(0.86, '#d2cec2');
  whiteGrad.addColorStop(1, '#a9a59a');
  ctx.fillStyle = whiteGrad;
  ctx.fillRect(0, 128, W, 128);

  // Concrete block expansion joints
  const drawJoint = (y: number) => {
    const g = ctx.createLinearGradient(0, y - 5, 0, y + 5);
    g.addColorStop(0, 'rgba(28, 30, 34, 0)');
    g.addColorStop(0.45, 'rgba(28, 30, 34, 0.58)');
    g.addColorStop(0.62, 'rgba(245, 240, 228, 0.22)');
    g.addColorStop(1, 'rgba(245, 240, 228, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, y - 5, W, 10);
  };
  drawJoint(128);
  drawJoint(254);

  const img = ctx.getImageData(0, 0, W, H);
  const rImg = rCtx.createImageData(W, H);
  const d = img.data;
  const rd = rImg.data;
  const heightField = new Float32Array(W * H);

  for (let y = 0; y < H; y++) {
    const v = y / H;
    const jointDip =
      Math.exp(-Math.pow((y - 128) / 3.2, 2)) +
      Math.exp(-Math.pow((y < 12 ? y : 256 - y) / 3.2, 2));
    for (let x = 0; x < W; x++) {
      const u = x / W;
      const concrete = (tileFbm(u, v, 14, 3, 601) - 0.5) * 26;
      const pores = (hash2(x, y, W, H, 617) - 0.5) * 20;
      // Rubber tire scuffing near inner edge
      const scuff = u < 0.25 ? (0.25 - u) * 4 * (tileFbm(u, v, 8, 2, 643) > 0.54 ? 26 : 0) : 0;
      const idx = (y * W + x) * 4;
      d[idx] = clampByte(d[idx] + concrete + pores - scuff);
      d[idx + 1] = clampByte(d[idx + 1] + concrete * 0.98 + pores - scuff);
      d[idx + 2] = clampByte(d[idx + 2] + concrete * 0.95 + pores - scuff);

      const rb = clampByte(Math.max(0.84, Math.min(0.98, 0.92 + (pores / 255) * 0.3)) * 255);
      rd[idx] = rb;
      rd[idx + 1] = rb;
      rd[idx + 2] = rb;
      rd[idx + 3] = 255;

      heightField[y * W + x] =
        0.5 + (concrete / 100) * 0.45 + (pores / 100) * 0.35 - jointDip * 0.65;
    }
  }
  ctx.putImageData(img, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  return {
    curbMap: toSmoothPbrTexture(c, THREE.RepeatWrapping, THREE.RepeatWrapping, true, 16),
    curbNormalMap: heightFieldToNormalTexture(
      heightField,
      W,
      H,
      2.0,
      THREE.RepeatWrapping,
      THREE.RepeatWrapping,
      16
    ),
    curbRoughnessMap: toSmoothPbrTexture(rc, THREE.RepeatWrapping, THREE.RepeatWrapping, false, 8),
  };
}

/**
 * Draws a crisp painterly layered Ghibli / Zelda: Breath of the Wild cumulus cloud cluster
 * onto a 512x256 sky dome canvas (horizontally seamless with sunlit billow tops & cool periwinkle undersides).
 */
function drawPainterlyZeldaCloud(
  ctx: CanvasRenderingContext2D,
  W: number,
  cx: number,
  cy: number,
  w: number,
  h: number,
  topColor: string,
  midColor: string,
  bottomColor: string,
  rimHighlight: string,
  alpha: number
): void {
  const puffs = [
    { dx: -0.36, dy: 0.11, rx: 0.25, ry: 0.38 },
    { dx: -0.17, dy: -0.14, rx: 0.31, ry: 0.56 },
    { dx: 0.05, dy: -0.24, rx: 0.33, ry: 0.64 },
    { dx: 0.25, dy: -0.05, rx: 0.27, ry: 0.48 },
    { dx: 0.40, dy: 0.12, rx: 0.21, ry: 0.34 },
    { dx: 0.01, dy: 0.16, rx: 0.50, ry: 0.30 },
  ];

  ctx.save();
  ctx.globalAlpha = alpha;
  for (const wrapOff of [-W, 0, W]) {
    const baseX = cx + wrapOff;
    if (baseX + w < -50 || baseX - w > W + 50) continue;

    // 1. Cool periwinkle / indigo painterly cloud underside
    for (const p of puffs) {
      const px = baseX + p.dx * w;
      const py = cy + (p.dy + 0.17) * h;
      const rx = p.rx * w * 1.02;
      const ry = p.ry * h * 0.92;
      const g = ctx.createRadialGradient(px, py + ry * 0.1, ry * 0.08, px, py, Math.max(rx, ry));
      g.addColorStop(0, bottomColor);
      g.addColorStop(0.72, bottomColor);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.ellipse(px, py, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // 2. Crisp cel-layered cumulus main body
    for (const p of puffs) {
      const px = baseX + p.dx * w;
      const py = cy + p.dy * h;
      const rx = p.rx * w * 0.94;
      const ry = p.ry * h * 0.92;
      const g = ctx.createRadialGradient(px, py - ry * 0.24, ry * 0.06, px, py, Math.max(rx, ry));
      g.addColorStop(0, topColor);
      g.addColorStop(0.62, midColor);
      g.addColorStop(0.90, midColor);
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.ellipse(px, py, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // 3. Sunlit anime cream-white crown rim highlight along upper billows
    for (let i = 1; i <= 3; i++) {
      const p = puffs[i];
      const px = baseX + p.dx * w;
      const py = cy + (p.dy - 0.14) * h;
      const rx = p.rx * w * 0.68;
      const ry = p.ry * h * 0.56;
      const g = ctx.createRadialGradient(px, py - ry * 0.2, 0, px, py, Math.max(rx, ry));
      g.addColorStop(0, rimHighlight);
      g.addColorStop(0.68, rimHighlight);
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.ellipse(px, py, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

/**
 * 512x256 radiant Zelda: Breath of the Wild / Hyrule atmospheric sky dome texture for each weather state.
 */
function createHqSkyTexture(weather: WeatherId): THREE.CanvasTexture {
  const W = 512;
  const H = 256;
  const [c, ctx] = makeSmoothCanvas(W, H);

  const palettes: Record<
    WeatherId,
    {
      stops: Array<[number, string]>;
      horizonGlow: string;
      sun?: { x: number; y: number; r: number; core: string; halo: string; outer: string };
      stars?: boolean;
      clouds: {
        top: string;
        mid: string;
        bot: string;
        rim: string;
        alpha: number;
        items: Array<[number, number, number, number]>;
      };
    }
  > = {
    clear: {
      // Radiant Hyrule cerulean-turquoise zenith -> sky cyan -> warm sunlit cream horizon!
      stops: [
        [0.0, '#1f78d8'],
        [0.18, '#3896ea'],
        [0.36, '#52b2f5'],
        [0.52, '#a8e2ff'],
        [0.62, '#dcf3f8'],
        [0.675, '#f5f2dc'],
        [0.725, '#cde2cc'],
        [1.0, '#5a8298'],
      ],
      horizonGlow: 'rgba(255, 246, 206, 0.52)',
      sun: {
        x: 256,
        y: 108,
        r: 15,
        core: '#fffff6',
        halo: 'rgba(255, 248, 204, 0.76)',
        outer: 'rgba(255, 240, 178, 0)',
      },
      clouds: {
        top: 'rgba(255, 254, 248, 0.98)',
        mid: 'rgba(232, 245, 255, 0.86)',
        bot: 'rgba(130, 162, 224, 0.56)',
        rim: 'rgba(255, 252, 232, 0.92)',
        alpha: 0.96,
        items: [
          [52, 92, 108, 28],
          [154, 106, 86, 21],
          [224, 76, 72, 17],
          [342, 94, 116, 30],
          [448, 86, 94, 24],
        ],
      },
    },
    sunset: {
      // Hyrule golden-hour twilight sky with vivid violet zenith & sunlit apricot horizon
      stops: [
        [0.0, '#1a2f6e'],
        [0.16, '#334894'],
        [0.32, '#6d4b96'],
        [0.46, '#c25b86'],
        [0.57, '#f27c5e'],
        [0.64, '#ffbc59'],
        [0.685, '#fff0b8'],
        [0.73, '#88729e'],
        [1.0, '#2a3456'],
      ],
      horizonGlow: 'rgba(255, 214, 128, 0.52)',
      stars: true,
      sun: {
        x: 256,
        y: 130,
        r: 21,
        core: '#fffde6',
        halo: 'rgba(255, 198, 108, 0.84)',
        outer: 'rgba(255, 124, 78, 0)',
      },
      clouds: {
        top: 'rgba(255, 242, 204, 0.96)',
        mid: 'rgba(252, 168, 134, 0.82)',
        bot: 'rgba(128, 72, 128, 0.62)',
        rim: 'rgba(255, 248, 214, 0.92)',
        alpha: 0.96,
        items: [
          [60, 98, 112, 26],
          [162, 112, 86, 20],
          [352, 102, 120, 28],
          [454, 90, 94, 22],
        ],
      },
    },
    storm: {
      // Dramatic anime Hyrule thunderhead sky with indigo slate clouds & crisp silver rims
      stops: [
        [0.0, '#122038'],
        [0.2, '#1f3354'],
        [0.42, '#304c73'],
        [0.6, '#48688f'],
        [0.68, '#6687ab'],
        [0.73, '#3c5372'],
        [1.0, '#182438'],
      ],
      horizonGlow: 'rgba(148, 188, 224, 0.28)',
      sun: {
        x: 256,
        y: 94,
        r: 10,
        core: 'rgba(228, 242, 255, 0.58)',
        halo: 'rgba(164, 200, 236, 0.28)',
        outer: 'rgba(84, 118, 156, 0)',
      },
      clouds: {
        top: 'rgba(138, 166, 204, 0.86)',
        mid: 'rgba(72, 96, 132, 0.90)',
        bot: 'rgba(30, 46, 74, 0.86)',
        rim: 'rgba(202, 226, 250, 0.64)',
        alpha: 0.96,
        items: [
          [38, 80, 142, 38],
          [156, 92, 150, 40],
          [282, 82, 158, 42],
          [408, 90, 146, 38],
          [492, 84, 124, 34],
        ],
      },
    },
    fog: {
      // Dreamy Korok Forest / Hyrule morning pastel mist
      stops: [
        [0.0, '#5f8fb5'],
        [0.22, '#7fb0d1'],
        [0.44, '#a8d1e8'],
        [0.6, '#cfe8f2'],
        [0.68, '#edf6f0'],
        [0.73, '#b8d3d8'],
        [1.0, '#6a8796'],
      ],
      horizonGlow: 'rgba(244, 252, 244, 0.56)',
      sun: {
        x: 256,
        y: 116,
        r: 15,
        core: 'rgba(255, 255, 248, 0.82)',
        halo: 'rgba(242, 252, 248, 0.48)',
        outer: 'rgba(218, 238, 245, 0)',
      },
      clouds: {
        top: 'rgba(246, 252, 255, 0.84)',
        mid: 'rgba(212, 232, 244, 0.72)',
        bot: 'rgba(148, 178, 204, 0.48)',
        rim: 'rgba(255, 255, 250, 0.72)',
        alpha: 0.88,
        items: [
          [72, 106, 158, 30],
          [238, 116, 174, 32],
          [402, 104, 164, 30],
        ],
      },
    },
    snow: {
      // Crisp Hebra Peak azure-turquoise alpine anime sky
      stops: [
        [0.0, '#1d5eb8'],
        [0.2, '#3b88dc'],
        [0.42, '#73bcf5'],
        [0.58, '#b3e0ff'],
        [0.66, '#e2f4ff'],
        [0.695, '#f6fbff'],
        [0.73, '#a4c4de'],
        [1.0, '#4f6d88'],
      ],
      horizonGlow: 'rgba(240, 250, 255, 0.48)',
      sun: {
        x: 256,
        y: 114,
        r: 14,
        core: 'rgba(255, 255, 255, 0.94)',
        halo: 'rgba(226, 246, 255, 0.62)',
        outer: 'rgba(186, 224, 255, 0)',
      },
      clouds: {
        top: 'rgba(254, 255, 255, 0.96)',
        mid: 'rgba(218, 238, 255, 0.84)',
        bot: 'rgba(136, 172, 218, 0.56)',
        rim: 'rgba(255, 255, 255, 0.92)',
        alpha: 0.94,
        items: [
          [64, 90, 128, 30],
          [184, 102, 136, 28],
          [340, 94, 142, 32],
          [454, 86, 122, 28],
        ],
      },
    },
  };

  const spec = palettes[weather];

  // 1. Silky vertical atmospheric gradient
  const grad = ctx.createLinearGradient(0, 0, 0, H);
  for (const [stop, color] of spec.stops) {
    grad.addColorStop(stop, color);
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);

  // 2. Subtle twilight stars for sunset zenith
  if (spec.stars) {
    for (let i = 0; i < 76; i++) {
      const sx = hash2(i, 11, 1024, 1024, 701) * W;
      const sy = 6 + hash2(i, 12, 1024, 1024, 709) * 62;
      const rad = 0.55 + hash2(i, 13, 1024, 1024, 719) * 0.95;
      const alpha = (0.38 + hash2(i, 14, 1024, 1024, 727) * 0.58) * (1 - sy / 76);
      ctx.fillStyle = `rgba(255, 250, 232, ${alpha.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(sx, sy, rad, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // 3. Soft glowing sun / moon with atmospheric scattering halo
  if (spec.sun) {
    const { x, y, r, core, halo, outer } = spec.sun;
    const haloGrad = ctx.createRadialGradient(x, y, r * 0.3, x, y, r * 5.2);
    haloGrad.addColorStop(0, core);
    haloGrad.addColorStop(0.24, halo);
    haloGrad.addColorStop(1, outer);
    ctx.fillStyle = haloGrad;
    ctx.beginPath();
    ctx.arc(x, y, r * 5.2, 0, Math.PI * 2);
    ctx.fill();

    const discGrad = ctx.createRadialGradient(x, y, 0, x, y, r);
    discGrad.addColorStop(0, core);
    discGrad.addColorStop(0.75, core);
    discGrad.addColorStop(1, halo);
    ctx.fillStyle = discGrad;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // 4. Layered painterly Ghibli/Zelda cumulus clouds
  for (const [cx, cy, cw, ch] of spec.clouds.items) {
    drawPainterlyZeldaCloud(
      ctx,
      W,
      cx,
      cy,
      cw,
      ch,
      spec.clouds.top,
      spec.clouds.mid,
      spec.clouds.bot,
      spec.clouds.rim,
      spec.clouds.alpha
    );
  }

  // 5. Smooth horizon atmospheric haze ribbon
  const hazeGrad = ctx.createLinearGradient(0, H * 0.55, 0, H * 0.74);
  hazeGrad.addColorStop(0, 'rgba(255,255,255,0)');
  hazeGrad.addColorStop(0.66, spec.horizonGlow);
  hazeGrad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = hazeGrad;
  ctx.fillRect(0, H * 0.55, W, H * 0.19);

  return toSmoothPbrTexture(c, THREE.RepeatWrapping, THREE.ClampToEdgeWrapping, true, 4);
}

function createRadialShadowTexture(): THREE.CanvasTexture {
  const [c, ctx] = makeSmoothCanvas(128, 128);
  // Deep grounded neutral-charcoal PBR contact occlusion shadow so bikes & cars anchor solidly to asphalt
  const g = ctx.createRadialGradient(64, 64, 5, 64, 64, 60);
  g.addColorStop(0.0, 'rgba(8, 11, 16, 0.78)');
  g.addColorStop(0.45, 'rgba(12, 16, 24, 0.46)');
  g.addColorStop(0.78, 'rgba(16, 20, 30, 0.14)');
  g.addColorStop(1.0, 'rgba(16, 20, 30, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  return toSmoothPbrTexture(c, THREE.ClampToEdgeWrapping, THREE.ClampToEdgeWrapping, true, 4);
}

/**
 * Sheikah-Shrine / Zelda ancient-tech glowing cyan & warm ancient-gold chevron boost pad!
 */
function createBoostPadTexture(): THREE.CanvasTexture {
  const [c, ctx] = makeSmoothCanvas(256, 512);

  // Dark carved Sheikah stone-slate base
  const bg = ctx.createLinearGradient(0, 0, 256, 0);
  bg.addColorStop(0, '#162030');
  bg.addColorStop(0.5, '#22334a');
  bg.addColorStop(1, '#162030');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 256, 512);

  // Carved geometric ancient-tech circuit channels
  ctx.strokeStyle = 'rgba(56, 240, 255, 0.24)';
  ctx.lineWidth = 3;
  ctx.strokeRect(26, 14, 204, 484);
  for (let y = 40; y < 480; y += 64) {
    ctx.beginPath();
    ctx.moveTo(26, y);
    ctx.lineTo(44, y);
    ctx.moveTo(212, y);
    ctx.lineTo(230, y);
    ctx.stroke();
  }

  // Warm ancient-gold Sheikah trim rails + cyan glow line
  ctx.fillStyle = '#f2c14e';
  ctx.fillRect(8, 0, 10, 512);
  ctx.fillRect(238, 0, 10, 512);
  ctx.fillStyle = '#38f6ff';
  ctx.fillRect(20, 0, 4, 512);
  ctx.fillRect(232, 0, 4, 512);

  // Three glowing Sheikah cyan + ancient-gold speed chevrons
  for (let i = 0; i < 3; i++) {
    const cy = 96 + i * 155;
    ctx.save();
    ctx.shadowColor = 'rgba(46, 247, 255, 0.85)';
    ctx.shadowBlur = 18;
    ctx.fillStyle = i === 0 ? '#a8ffff' : '#2ef7ff';
    ctx.beginPath();
    ctx.moveTo(128, cy - 42);
    ctx.lineTo(210, cy + 26);
    ctx.lineTo(210, cy + 62);
    ctx.lineTo(128, cy - 4);
    ctx.lineTo(46, cy + 62);
    ctx.lineTo(46, cy + 26);
    ctx.closePath();
    ctx.fill();

    // Inner warm-gold ancient rune highlight strip
    ctx.shadowColor = 'rgba(255, 212, 84, 0.7)';
    ctx.shadowBlur = 8;
    ctx.fillStyle = '#ffd55a';
    ctx.beginPath();
    ctx.moveTo(128, cy - 26);
    ctx.lineTo(192, cy + 26);
    ctx.lineTo(192, cy + 40);
    ctx.lineTo(128, cy - 12);
    ctx.lineTo(64, cy + 40);
    ctx.lineTo(64, cy + 26);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  return toSmoothPbrTexture(c, THREE.ClampToEdgeWrapping, THREE.ClampToEdgeWrapping, true, 8);
}

function createHqBillboardTexture(
  title: string,
  subtitle: string,
  bgTop: string,
  bgBot: string,
  stripe: string,
  ink: string,
  accentDiamond: string
): THREE.CanvasTexture {
  const [c, ctx] = makeSmoothCanvas(512, 256);
  const grad = ctx.createLinearGradient(0, 0, 512, 256);
  grad.addColorStop(0, bgTop);
  grad.addColorStop(1, bgBot);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 256);

  // Crisp anime grand-prix poster bars & diagonal speed ribbon
  ctx.fillStyle = stripe;
  ctx.fillRect(0, 0, 512, 18);
  ctx.fillRect(0, 238, 512, 18);
  ctx.globalAlpha = 0.2;
  ctx.beginPath();
  ctx.moveTo(332, 0);
  ctx.lineTo(464, 0);
  ctx.lineTo(392, 256);
  ctx.lineTo(260, 256);
  ctx.closePath();
  ctx.fill();
  ctx.globalAlpha = 1;

  // Stylized Zelda-inspired geometric emblem diamonds at left & right margins
  ctx.fillStyle = accentDiamond;
  for (const dx of [44, 468]) {
    ctx.beginPath();
    ctx.moveTo(dx, 108);
    ctx.lineTo(dx + 16, 128);
    ctx.lineTo(dx, 148);
    ctx.lineTo(dx - 16, 128);
    ctx.closePath();
    ctx.fill();
  }

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = ink;
  ctx.font = '800 54px -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif';
  ctx.fillText(title, 256, 108);

  ctx.fillStyle = stripe;
  ctx.font = '700 25px -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif';
  ctx.fillText(subtitle, 256, 174);

  return toSmoothPbrTexture(c, THREE.ClampToEdgeWrapping, THREE.ClampToEdgeWrapping, true, 4);
}

function createHqLapArchTexture(): THREE.CanvasTexture {
  const [c, ctx] = makeSmoothCanvas(1024, 192);
  const bg = ctx.createLinearGradient(0, 0, 1024, 0);
  bg.addColorStop(0, '#132746');
  bg.addColorStop(0.5, '#1e4273');
  bg.addColorStop(1, '#132746');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 1024, 192);

  // Clean crisp racing checkered bands on left & right ends
  const sq = 24;
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 5; col++) {
      ctx.fillStyle = (row + col) % 2 === 0 ? '#fffdf5' : '#18243b';
      ctx.fillRect(col * sq, row * sq, sq, sq);
      ctx.fillRect(1024 - (col + 1) * sq, row * sq, sq, sq);
    }
  }

  ctx.fillStyle = '#2ef7ff';
  ctx.fillRect(120, 0, 784, 10);
  ctx.fillStyle = '#ffd55a';
  ctx.fillRect(120, 182, 784, 10);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = 'rgba(46, 247, 255, 0.78)';
  ctx.shadowBlur = 18;
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 66px -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif';
  ctx.fillText('VIBE MOTO // GRAND PRIX', 512, 98);

  return toSmoothPbrTexture(c, THREE.ClampToEdgeWrapping, THREE.ClampToEdgeWrapping, true, 4);
}

function createHqGasSignTexture(): THREE.CanvasTexture {
  const [c, ctx] = makeSmoothCanvas(1024, 220);
  const grad = ctx.createLinearGradient(0, 0, 0, 220);
  grad.addColorStop(0, '#e63946');
  grad.addColorStop(1, '#b51f30');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 1024, 220);

  ctx.fillStyle = '#ffd55a';
  ctx.fillRect(0, 196, 1024, 24);
  ctx.fillStyle = '#fffdf5';
  ctx.fillRect(0, 0, 1024, 14);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = 'rgba(0, 0, 0, 0.35)';
  ctx.shadowBlur = 10;
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 84px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.fillText('中国加油 · 92# 95# 98#', 512, 104);

  return toSmoothPbrTexture(c, THREE.ClampToEdgeWrapping, THREE.ClampToEdgeWrapping, true, 4);
}

function createHqDinerSignTexture(): THREE.CanvasTexture {
  const [c, ctx] = makeSmoothCanvas(1024, 220);
  const grad = ctx.createLinearGradient(0, 0, 1024, 220);
  grad.addColorStop(0, '#963818');
  grad.addColorStop(0.5, '#cf3028');
  grad.addColorStop(1, '#963818');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 1024, 220);

  ctx.strokeStyle = '#ffd55a';
  ctx.lineWidth = 10;
  ctx.strokeRect(14, 14, 996, 192);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = 'rgba(0,0,0,0.35)';
  ctx.shadowBlur = 10;
  ctx.fillStyle = '#fff9e2';
  ctx.font = '900 82px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.fillText('国道驿站 · 公路餐厅', 512, 110);

  return toSmoothPbrTexture(c, THREE.ClampToEdgeWrapping, THREE.ClampToEdgeWrapping, true, 4);
}

function createHqArchBlockTextures(): HqArchBlockTextures {
  const makeTex = (draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void) => {
    const [c, ctx] = makeSmoothCanvas(256, 256);
    draw(ctx, 256, 256);
    return toSmoothPbrTexture(c, THREE.RepeatWrapping, THREE.RepeatWrapping, true, 8);
  };

  // 1. Vibrant Hyrule stylized turf & earthen block
  const grass = makeTex((ctx, W, H) => {
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#6ed85b');
    g.addColorStop(0.32, '#4eb848');
    g.addColorStop(0.36, '#8c623d');
    g.addColorStop(1, '#6c492d');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    // Painterly turf scallops
    ctx.fillStyle = '#42a63f';
    for (let x = 0; x < W; x += 24) {
      ctx.beginPath();
      ctx.arc(x + 12, 84, 15, 0, Math.PI);
      ctx.fill();
    }
    ctx.fillStyle = 'rgba(255, 255, 224, 0.18)';
    ctx.fillRect(0, 0, W, 20);
  });

  // 2. Clean dressed Hyrule limestone ashlar masonry
  const stone = makeTex((ctx, W, H) => {
    const g = ctx.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, '#bec8d4');
    g.addColorStop(0.5, '#a8b4c4');
    g.addColorStop(1, '#93a0b3');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = 'rgba(46, 58, 84, 0.36)';
    ctx.lineWidth = 4;
    ctx.strokeRect(4, 4, W - 8, H - 8);
    ctx.beginPath();
    ctx.moveTo(0, 128);
    ctx.lineTo(W, 128);
    ctx.moveTo(128, 0);
    ctx.lineTo(128, 128);
    ctx.moveTo(64, 128);
    ctx.lineTo(64, H);
    ctx.moveTo(192, 128);
    ctx.lineTo(192, H);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255, 252, 240, 0.30)';
    ctx.lineWidth = 2;
    ctx.strokeRect(8, 8, W - 16, H - 16);
  });

  // 3. Sunlit Hyrule village warm cedar timber planks
  const wood = makeTex((ctx, W, H) => {
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#e0aa67');
    g.addColorStop(0.5, '#cf9652');
    g.addColorStop(1, '#bd8342');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    for (let row = 0; row < 4; row++) {
      const y = row * 64;
      ctx.fillStyle = row % 2 === 0 ? 'rgba(255, 242, 208, 0.16)' : 'rgba(82, 46, 16, 0.08)';
      ctx.fillRect(0, y, W, 60);
      ctx.fillStyle = 'rgba(86, 50, 20, 0.42)';
      ctx.fillRect(0, y + 60, W, 4);
      ctx.strokeStyle = 'rgba(122, 74, 30, 0.16)';
      ctx.lineWidth = 2;
      for (let k = 0; k < 3; k++) {
        ctx.beginPath();
        ctx.moveTo(0, y + 14 + k * 16);
        ctx.bezierCurveTo(85, y + 10 + k * 16, 170, y + 20 + k * 16, W, y + 14 + k * 16);
        ctx.stroke();
      }
    }
  });

  // 4. Warm sunlit terracotta clay brickwork
  const brick = makeTex((ctx, W, H) => {
    ctx.fillStyle = '#ece4d6';
    ctx.fillRect(0, 0, W, H);
    for (let row = 0; row < 4; row++) {
      const y = row * 64;
      const off = (row % 2) * 64;
      for (let col = -1; col < 3; col++) {
        const x = col * 128 + off;
        const grad = ctx.createLinearGradient(x, y, x, y + 58);
        grad.addColorStop(0, (row + col) % 2 === 0 ? '#de654c' : '#cf5740');
        grad.addColorStop(1, (row + col) % 2 === 0 ? '#bc4936' : '#ae4130');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.roundRect(x + 4, y + 4, 120, 56, 5);
        ctx.fill();
        ctx.fillStyle = 'rgba(255, 248, 224, 0.18)';
        ctx.fillRect(x + 8, y + 7, 112, 5);
      }
    }
  });

  // 5. Stylized cel-friendly asphalt paving slab
  const road = makeTex((ctx, W, H) => {
    const g = ctx.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, '#465066');
    g.addColorStop(1, '#363f52');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#ffd24c';
    ctx.fillRect(118, 0, 20, H);
    ctx.fillStyle = 'rgba(252, 248, 236, 0.88)';
    ctx.fillRect(16, 24, 10, 80);
    ctx.fillRect(230, 148, 10, 80);
    ctx.strokeStyle = 'rgba(255,255,255,0.14)';
    ctx.lineWidth = 4;
    ctx.strokeRect(4, 4, W - 8, H - 8);
  });

  return { grass, stone, wood, brick, road };
}

/**
 * Returns the singleton smooth stylized 512x512 Zelda/Hyrule texture atlas for High-Quality mode.
 */
export function getHqAtlas(): HqTextureAtlas {
  if (_cachedHqAtlas) return _cachedHqAtlas;

  const { roadMap, roadRoughnessMap, roadNormalMap } = createRoadTextures();
  const { terrainMap, terrainNormalMap, terrainRoughnessMap } = createTerrainTextures();
  const { curbMap, curbNormalMap, curbRoughnessMap } = createCurbTextures();
  const radialShadowMap = createRadialShadowTexture();
  const boostPadMap = createBoostPadTexture();
  const billboardMaps = [
    createHqBillboardTexture(
      'HYRULE GP',
      'EMERALD PLAINS CIRCUIT',
      '#faf6e8',
      '#e9f2d8',
      '#2fa85b',
      '#1d3448',
      '#f2c14e'
    ),
    createHqBillboardTexture(
      'VIBE MOTO',
      'SKYWARD GRAND PRIX',
      '#1e78d6',
      '#39a7f2',
      '#ffd55a',
      '#ffffff',
      '#fff8d6'
    ),
    createHqBillboardTexture(
      'SHEIKAH BOOST',
      'ANCIENT TURBO TECH',
      '#1a2c47',
      '#233f63',
      '#2ef7ff',
      '#f6fbff',
      '#ffd55a'
    ),
    createHqBillboardTexture(
      'BREEZE CUP',
      'GOLDEN HORIZON TOUR',
      '#fff5e0',
      '#ffe1bd',
      '#e85d3f',
      '#263042',
      '#38b6ff'
    ),
  ];
  const lapArchMap = createHqLapArchTexture();
  const gasSignMap = createHqGasSignTexture();
  const dinerSignMap = createHqDinerSignTexture();
  const archBlockMaps = createHqArchBlockTextures();

  const skyTextures: Record<WeatherId, THREE.CanvasTexture> = {
    clear: createHqSkyTexture('clear'),
    sunset: createHqSkyTexture('sunset'),
    storm: createHqSkyTexture('storm'),
    fog: createHqSkyTexture('fog'),
    snow: createHqSkyTexture('snow'),
  };

  _cachedHqAtlas = {
    roadMap,
    roadRoughnessMap,
    roadNormalMap,
    terrainMap,
    terrainNormalMap,
    terrainRoughnessMap,
    curbMap,
    curbNormalMap,
    curbRoughnessMap,
    radialShadowMap,
    boostPadMap,
    billboardMaps,
    lapArchMap,
    gasSignMap,
    dinerSignMap,
    archBlockMaps,
    skyTextures,
    getSky(weather: WeatherId): THREE.CanvasTexture {
      return skyTextures[weather] ?? skyTextures.clear;
    },
  };

  return _cachedHqAtlas;
}
