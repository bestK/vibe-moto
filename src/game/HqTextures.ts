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
  terrainMap: THREE.CanvasTexture;
  curbMap: THREE.CanvasTexture;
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
 * 512x512 stylized cel-friendly Hyrule highway tarmac albedo + smooth matte roughness map.
 * Crisp warm-gold double centerline, soft ivory lane dashes, clean ivory shoulder lines,
 * gentle painterly aggregate variation, and zero harsh specular washout!
 */
function createRoadTextures(): { roadMap: THREE.CanvasTexture; roadRoughnessMap: THREE.CanvasTexture } {
  const W = 512;
  const H = 512;
  const [albedoCanvas, aCtx] = makeSmoothCanvas(W, H);
  const [roughCanvas, rCtx] = makeSmoothCanvas(W, H);

  const albedoImg = aCtx.createImageData(W, H);
  const roughImg = rCtx.createImageData(W, H);
  const aData = albedoImg.data;
  const rData = roughImg.data;

  // 4 highway lanes centered at 1/8, 3/8, 5/8, 7/8 across road width
  const laneCenters = [0.125, 0.375, 0.625, 0.875];

  for (let y = 0; y < H; y++) {
    const v = y / H;
    for (let x = 0; x < W; x++) {
      const u = x / W;

      // Soft painterly stylized tarmac variation (clean cel-friendly micro-grain)
      const macro = tileFbm(u, v, 6, 3, 17);
      const fine = tileNoise2D(u, v, 48, 48, 73);
      const micro = tileNoise2D(u, v, 112, 112, 139);

      // Gentle smooth tire tracks in each lane
      let tireWear = 0;
      for (let i = 0; i < laneCenters.length; i++) {
        const lc = laneCenters[i];
        const dL = (u - (lc - 0.044)) / 0.032;
        const dR = (u - (lc + 0.044)) / 0.032;
        tireWear += Math.exp(-dL * dL) + Math.exp(-dR * dR);
      }
      if (tireWear > 1) tireWear = 1;

      // Subtle cool slate edge shading + warm sunlit Hyrule dust/sand verge wear along road edges
      const edgeDist = Math.min(u, 1 - u);
      const shoulderShade = edgeDist < 0.068 ? (0.068 - edgeDist) / 0.068 : 0;
      const dustNoise = tileFbm(u * 2.0 + 0.31, v * 2.0, 12, 2, 199);
      const dustWear =
        edgeDist < 0.095
          ? Math.pow((0.095 - edgeDist) / 0.095, 1.5) * (0.48 + dustNoise * 0.72)
          : 0;

      // Painterly Hyrule slate-blue-charcoal tarmac with gentle sunlit aggregate & dusty shoulder wear
      const brush = (tileFbm(u * 0.65, v * 1.85, 10, 2, 163) - 0.5) * 10;
      const grain = (macro - 0.5) * 14 + (fine - 0.5) * 8 + (micro - 0.5) * 6 + brush;
      const wearTint = tireWear * 7 + shoulderShade * 4;

      const baseR = 74 + grain - wearTint;
      const baseG = 79 + grain - wearTint;
      const baseB = 92 + grain * 0.94 - wearTint * 0.84;

      // Blend warm sunlit Hyrule limestone dust gently into outer shoulder verge
      const r = clampByte(baseR + dustWear * 54);
      const g = clampByte(baseG + dustWear * 46);
      const b = clampByte(baseB + dustWear * 26);

      // Smooth matte cel finish (0.85..0.98) — zero plastic glare or harsh specular washout!
      const roughNorm = Math.max(
        0.84,
        Math.min(0.98, 0.92 - tireWear * 0.06 + (fine - 0.5) * 0.05 + shoulderShade * 0.04 + dustWear * 0.05)
      );
      const roughByte = clampByte(roughNorm * 255);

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

  // Crisp anti-aliased anime highway markings (matte-satin paint roughness so it never washes out)
  const paintLine = (
    x: number,
    y: number,
    w: number,
    h: number,
    color: string,
    roughVal: number
  ) => {
    aCtx.fillStyle = color;
    aCtx.fillRect(x, y, w, h);
    const rv = clampByte(roughVal * 255);
    rCtx.fillStyle = `rgb(${rv},${rv},${rv})`;
    rCtx.fillRect(x, y, w, h);
  };

  // Subtle sunlit warm glow halo under center double-gold lines
  const centerGlow = aCtx.createLinearGradient(236, 0, 276, 0);
  centerGlow.addColorStop(0, 'rgba(255, 212, 76, 0)');
  centerGlow.addColorStop(0.5, 'rgba(255, 212, 76, 0.11)');
  centerGlow.addColorStop(1, 'rgba(255, 212, 76, 0)');
  aCtx.fillStyle = centerGlow;
  aCtx.fillRect(236, 0, 40, H);

  // Clean soft ivory outer shoulder lines
  paintLine(14, 0, 10, H, 'rgba(252, 248, 236, 0.96)', 0.78);
  paintLine(W - 24, 0, 10, H, 'rgba(252, 248, 236, 0.96)', 0.78);

  // Crisp warm-gold double centerline
  paintLine(244, 0, 8, H, '#ffd24c', 0.76);
  paintLine(260, 0, 8, H, '#ffd24c', 0.76);

  // Crisp rounded soft ivory lane dashes at 1/4 and 3/4 road width
  aCtx.fillStyle = 'rgba(252, 248, 235, 0.95)';
  rCtx.fillStyle = 'rgb(198,198,198)';
  for (let y = 24; y < H; y += 128) {
    aCtx.beginPath();
    aCtx.roundRect(124, y, 8, 68, 4);
    aCtx.roundRect(380, y, 8, 68, 4);
    aCtx.fill();

    rCtx.beginPath();
    rCtx.roundRect(124, y, 8, 68, 4);
    rCtx.roundRect(380, y, 8, 68, 4);
    rCtx.fill();
  }

  // Warm gold road-stud dots nestled between the double centerline
  for (let y = 64; y < H; y += 128) {
    aCtx.fillStyle = '#fff6cc';
    aCtx.beginPath();
    aCtx.roundRect(253, y, 6, 8, 2);
    aCtx.fill();
    rCtx.fillStyle = 'rgb(168,168,168)';
    rCtx.fillRect(253, y, 6, 8);
  }

  return {
    roadMap: toSmoothPbrTexture(
      albedoCanvas,
      THREE.ClampToEdgeWrapping,
      THREE.RepeatWrapping,
      true,
      8
    ),
    roadRoughnessMap: toSmoothPbrTexture(
      roughCanvas,
      THREE.ClampToEdgeWrapping,
      THREE.RepeatWrapping,
      false,
      8
    ),
  };
}

/**
 * 512x512 vibrant painterly cel-styled Hyrule grass terrain albedo.
 * Luminous warm-emerald neutral base so biome & weather tints glow richly,
 * adorned with soft sunlit botanical grass blade strokes and subtle clover clusters.
 */
function createTerrainTexture(): THREE.CanvasTexture {
  const W = 512;
  const H = 512;
  const [c, ctx] = makeSmoothCanvas(W, H);
  const img = ctx.createImageData(W, H);
  const data = img.data;

  for (let y = 0; y < H; y++) {
    const v = y / H;
    for (let x = 0; x < W; x++) {
      const u = x / W;

      // Rolling sunlit Hyrule wind-wave grass fields (tileable across edges)
      const broad = tileFbm(u, v, 4, 3, 211);
      const windWave = tileFbm(u + 0.14, v * 0.72 + 0.27, 8, 3, 307);
      const painterly = tileFbm(u * 1.4 - 0.22, v * 0.85 + 0.11, 14, 2, 353);
      const fine = tileNoise2D(u, v, 48, 48, 419);
      const blades = tileNoise2D(u, v, 28, 96, 521);

      // Balanced painterly sage-emerald neutral meadow base so biome tints glow richly without neon blowout!
      const sunPatch = (broad - 0.5) * 34;
      const windShift = (windWave - 0.5) * 28;
      const strokeShift = (painterly - 0.5) * 20;
      const microShift = (fine - 0.5) * 9 + (blades - 0.5) * 12;

      const r = clampByte(198 + sunPatch * 1.02 + windShift * 0.86 + strokeShift * 0.75 + microShift * 0.85);
      const g = clampByte(226 + sunPatch * 0.84 + windShift * 0.96 + strokeShift * 0.82 + microShift * 1.05);
      const b = clampByte(188 + sunPatch * 0.50 + windShift * 0.56 + strokeShift * 0.52 + microShift * 0.74);

      const idx = (y * W + x) * 4;
      data[idx] = r;
      data[idx + 1] = g;
      data[idx + 2] = b;
      data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  // Painterly Ghibli/Zelda gouache sunlit & emerald grass sweeps (wrapped seamlessly across edges)
  for (let i = 0; i < 185; i++) {
    const cx = hash2(i, 1, 1024, 1024, 901) * W;
    const cy = hash2(i, 2, 1024, 1024, 907) * H;
    const rx = 16 + hash2(i, 3, 1024, 1024, 911) * 30;
    const ry = 4.5 + hash2(i, 4, 1024, 1024, 919) * 10;
    const angle = (hash2(i, 5, 1024, 1024, 929) - 0.5) * 0.52 - 0.22;
    const kind = hash2(i, 6, 1024, 1024, 937);
    const fill =
      kind > 0.56
        ? 'rgba(242, 250, 198, 0.16)'
        : kind > 0.20
          ? 'rgba(112, 168, 118, 0.15)'
          : 'rgba(176, 158, 118, 0.10)'; // subtle warm earthen undertone dapples

    for (let ox = -1; ox <= 1; ox++) {
      for (let oy = -1; oy <= 1; oy++) {
        const px = cx + ox * W;
        const py = cy + oy * H;
        if (px + rx < 0 || px - rx > W || py + ry < 0 || py - ry > H) continue;
        ctx.save();
        ctx.translate(px, py);
        ctx.rotate(angle);
        ctx.fillStyle = fill;
        ctx.beginPath();
        ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }
  }

  // Crisp botanical grass tuft strokes (3-blade painterly clusters)
  ctx.lineCap = 'round';
  for (let i = 0; i < 240; i++) {
    const cx = hash2(i, 10, 1024, 1024, 1103) * W;
    const cy = hash2(i, 11, 1024, 1024, 1109) * H;
    const len = 7 + hash2(i, 12, 1024, 1024, 1117) * 10;
    const isSunlit = hash2(i, 13, 1024, 1024, 1123) > 0.44;
    ctx.strokeStyle = isSunlit ? 'rgba(244, 252, 194, 0.32)' : 'rgba(104, 158, 108, 0.28)';
    ctx.lineWidth = 1.7;

    for (let ox = -1; ox <= 1; ox++) {
      for (let oy = -1; oy <= 1; oy++) {
        const px = cx + ox * W;
        const py = cy + oy * H;
        if (px < -18 || px > W + 18 || py < -18 || py > H + 18) continue;
        for (let b = -1; b <= 1; b++) {
          const tipX = px + b * 4.5 + 1.5;
          const tipY = py - len * (b === 0 ? 1.0 : 0.78);
          ctx.beginPath();
          ctx.moveTo(px + b * 1.4, py);
          ctx.quadraticCurveTo(px + b * 2.6, py - len * 0.55, tipX, tipY);
          ctx.stroke();
        }
      }
    }
  }

  // Subtle sunlit clover & wildflower accents (light neutral cream/buttercup so biome tint harmonizes)
  for (let i = 0; i < 42; i++) {
    const cx = hash2(i, 21, 1024, 1024, 1301) * W;
    const cy = hash2(i, 22, 1024, 1024, 1307) * H;
    const r = 2.0 + hash2(i, 23, 1024, 1024, 1319) * 1.8;
    const isFlower = hash2(i, 24, 1024, 1024, 1327) > 0.62;

    for (let ox = -1; ox <= 1; ox++) {
      for (let oy = -1; oy <= 1; oy++) {
        const px = cx + ox * W;
        const py = cy + oy * H;
        if (px < -10 || px > W + 10 || py < -10 || py > H + 10) continue;
        ctx.fillStyle = isFlower ? 'rgba(255, 250, 214, 0.42)' : 'rgba(164, 214, 148, 0.34)';
        for (let leaf = 0; leaf < 3; leaf++) {
          const ang = (leaf * Math.PI * 2) / 3 + i * 0.5;
          ctx.beginPath();
          ctx.arc(px + Math.cos(ang) * r * 0.9, py + Math.sin(ang) * r * 0.9, r * 0.72, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
  }

  return toSmoothPbrTexture(c, THREE.RepeatWrapping, THREE.RepeatWrapping, true, 8);
}

/**
 * 256x256 crisp cel-styled racing crimson/ivory beveled curb stripes.
 */
function createCurbTexture(): THREE.CanvasTexture {
  const W = 256;
  const H = 256;
  const [c, ctx] = makeSmoothCanvas(W, H);

  // Top half: painterly Hyrule vermilion-crimson dressed stone racing block
  const redGrad = ctx.createLinearGradient(0, 0, W, 0);
  redGrad.addColorStop(0, '#b52e3a');
  redGrad.addColorStop(0.14, '#d94854');
  redGrad.addColorStop(0.5, '#e85b64');
  redGrad.addColorStop(0.86, '#d64450');
  redGrad.addColorStop(1, '#a92834');
  ctx.fillStyle = redGrad;
  ctx.fillRect(0, 0, W, 128);

  // Bottom half: warm dressed Hyrule sunlit limestone & cream block
  const whiteGrad = ctx.createLinearGradient(0, 0, W, 0);
  whiteGrad.addColorStop(0, '#cfc5ad');
  whiteGrad.addColorStop(0.14, '#efe7d2');
  whiteGrad.addColorStop(0.5, '#f7f1e0');
  whiteGrad.addColorStop(0.86, '#eae1cb');
  whiteGrad.addColorStop(1, '#c6bba2');
  ctx.fillStyle = whiteGrad;
  ctx.fillRect(0, 128, W, 128);

  // Clean cel-shaded chiseled stone seam joints & subtle sunlit edge wear between curb blocks
  const drawJoint = (y: number) => {
    const g = ctx.createLinearGradient(0, y - 6, 0, y + 6);
    g.addColorStop(0, 'rgba(38, 46, 68, 0)');
    g.addColorStop(0.42, 'rgba(38, 46, 68, 0.36)');
    g.addColorStop(0.58, 'rgba(255, 250, 232, 0.30)');
    g.addColorStop(1, 'rgba(255, 250, 232, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, y - 6, W, 12);
  };
  drawJoint(128);
  drawJoint(254);

  // Subtle chiseled limestone grain & sunlit crown bevel
  const img = ctx.getImageData(0, 0, W, H);
  const d = img.data;
  for (let y = 0; y < H; y++) {
    const v = y / H;
    for (let x = 0; x < W; x++) {
      const u = x / W;
      const n = (tileFbm(u, v, 14, 2, 601) - 0.5) * 14 + (tileNoise2D(u, v, 56, 56, 617) - 0.5) * 8;
      const idx = (y * W + x) * 4;
      d[idx] = clampByte(d[idx] + n);
      d[idx + 1] = clampByte(d[idx + 1] + n * 0.96);
      d[idx + 2] = clampByte(d[idx + 2] + n * 0.88);
    }
  }
  ctx.putImageData(img, 0, 0);

  return toSmoothPbrTexture(c, THREE.RepeatWrapping, THREE.RepeatWrapping, true, 8);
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
  // Subtle cool indigo-tinted contact shadow matching Hyrule cel-shaded aesthetic
  const g = ctx.createRadialGradient(64, 64, 6, 64, 64, 60);
  g.addColorStop(0.0, 'rgba(22, 32, 54, 0.58)');
  g.addColorStop(0.48, 'rgba(26, 38, 64, 0.32)');
  g.addColorStop(0.80, 'rgba(30, 44, 74, 0.08)');
  g.addColorStop(1.0, 'rgba(30, 44, 74, 0.0)');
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

  const { roadMap, roadRoughnessMap } = createRoadTextures();
  const terrainMap = createTerrainTexture();
  const curbMap = createCurbTexture();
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
    terrainMap,
    curbMap,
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
