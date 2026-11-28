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
 * 512x512 sleek satin-dark Neo-Arcadia highway asphalt albedo + matching roughness map.
 * Crisp painted double-yellow centerline, dashed white lane dividers, bright shoulder lines,
 * smooth aggregate micro-grain, and glossy worn tire tracks.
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

      // Subtle layered asphalt aggregate grain (smooth & tileable along V)
      const macro = tileFbm(u, v, 8, 3, 17);
      const fine = tileNoise2D(u, v, 64, 64, 73);
      const micro = tileNoise2D(u, v, 128, 128, 139);

      // Compute smooth worn tire tracks in each lane (two wheel tracks per lane)
      let tireWear = 0;
      for (let i = 0; i < laneCenters.length; i++) {
        const lc = laneCenters[i];
        const dL = (u - (lc - 0.044)) / 0.028;
        const dR = (u - (lc + 0.044)) / 0.028;
        tireWear += Math.exp(-dL * dL) + Math.exp(-dR * dR);
      }
      if (tireWear > 1) tireWear = 1;

      // Subtle shoulder darkening near outer edges
      const edgeDist = Math.min(u, 1 - u);
      const shoulderShade = edgeDist < 0.06 ? (0.06 - edgeDist) / 0.06 : 0;

      // Base warm satin-matte tarmac asphalt (Art-of-Rally coastal highway look — zero plastic glare!)
      const grain = (macro - 0.5) * 14 + (fine - 0.5) * 10 + (micro - 0.5) * 9;
      const wearDark = tireWear * 10 + shoulderShade * 8;

      const r = clampByte(56 + grain - wearDark);
      const g = clampByte(57 + grain - wearDark);
      const b = clampByte(63 + grain * 0.96 - wearDark * 0.92);

      // Roughness: tactile dry tarmac ~0.88, subtly worn tire tracks ~0.72 (eliminates harsh plastic sheen!)
      const roughNorm = Math.max(
        0.68,
        Math.min(0.96, 0.88 - tireWear * 0.14 + (fine - 0.5) * 0.08 + (micro - 0.5) * 0.06 + shoulderShade * 0.05)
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

  // Crisp anti-aliased painted highway markings (both albedo & semi-gloss paint roughness)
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

  // Subtle soft glow under center yellow lines for studio cinema polish
  const centerGlow = aCtx.createLinearGradient(236, 0, 276, 0);
  centerGlow.addColorStop(0, 'rgba(255, 196, 61, 0)');
  centerGlow.addColorStop(0.5, 'rgba(255, 196, 61, 0.08)');
  centerGlow.addColorStop(1, 'rgba(255, 196, 61, 0)');
  aCtx.fillStyle = centerGlow;
  aCtx.fillRect(236, 0, 40, H);

  // Outer crisp white shoulder lines
  paintLine(14, 0, 10, H, 'rgba(242, 246, 252, 0.96)', 0.44);
  paintLine(W - 24, 0, 10, H, 'rgba(242, 246, 252, 0.96)', 0.44);

  // Warm double-yellow centerlines
  paintLine(244, 0, 8, H, '#ffc43d', 0.40);
  paintLine(260, 0, 8, H, '#ffc43d', 0.40);

  // Crisp rounded dashed white lane dividers at 1/4 and 3/4 road width
  aCtx.fillStyle = 'rgba(244, 248, 255, 0.94)';
  rCtx.fillStyle = 'rgb(112,112,112)';
  for (let y = 24; y < H; y += 128) {
    aCtx.beginPath();
    aCtx.roundRect(124, y, 8, 68, 3);
    aCtx.roundRect(380, y, 8, 68, 3);
    aCtx.fill();

    rCtx.beginPath();
    rCtx.roundRect(124, y, 8, 68, 3);
    rCtx.roundRect(380, y, 8, 68, 3);
    rCtx.fill();
  }

  // Subtle metallic cat's-eye reflectors along centerline
  for (let y = 64; y < H; y += 128) {
    aCtx.fillStyle = '#fff5cc';
    aCtx.fillRect(253, y, 6, 8);
    rCtx.fillStyle = 'rgb(36,36,36)';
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
 * 512x512 painterly stylized grass/meadow/coast terrain albedo.
 * High-luminance neutral warm-sage palette so biome & weather material tints stay vivid and luminous.
 * Zero blocky pixel squares!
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

      // Soft painterly rolling organic modulation (tileable across edges)
      const broad = tileFbm(u, v, 4, 3, 211);
      const mid = tileFbm(u + 0.17, v + 0.31, 10, 3, 307);
      const grain = tileNoise2D(u, v, 64, 64, 419);
      const blades = tileNoise2D(u * 1.0, v * 1.0, 32, 96, 521);

      // Gentle sunlit meadow variation around a luminous neutral sage-cream (~#dce3d3)
      const warmShift = (broad - 0.5) * 24;
      const patchShift = (mid - 0.5) * 20;
      const microShift = (grain - 0.5) * 9 + (blades - 0.5) * 7;

      const r = clampByte(216 + warmShift * 0.95 + patchShift * 0.72 + microShift);
      const g = clampByte(226 + warmShift * 0.85 + patchShift * 0.95 + microShift * 1.05);
      const b = clampByte(206 + warmShift * 0.55 + patchShift * 0.60 + microShift * 0.85);

      const idx = (y * W + x) * 4;
      data[idx] = r;
      data[idx + 1] = g;
      data[idx + 2] = b;
      data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  // Soft painterly botanical brush accents (wrapped across edges for seamless tiling)
  for (let i = 0; i < 160; i++) {
    const cx = hash2(i, 1, 1024, 1024, 901) * W;
    const cy = hash2(i, 2, 1024, 1024, 907) * H;
    const rx = 10 + hash2(i, 3, 1024, 1024, 911) * 22;
    const ry = 6 + hash2(i, 4, 1024, 1024, 919) * 14;
    const angle = hash2(i, 5, 1024, 1024, 929) * Math.PI;
    const bright = hash2(i, 6, 1024, 1024, 937) > 0.45;
    const fill = bright ? 'rgba(246, 250, 236, 0.085)' : 'rgba(154, 174, 146, 0.085)';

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

  return toSmoothPbrTexture(c, THREE.RepeatWrapping, THREE.RepeatWrapping, true, 8);
}

/**
 * 256x256 sleek racing red/white beveled curb stripes with brushed concrete micro-grain.
 */
function createCurbTexture(): THREE.CanvasTexture {
  const W = 256;
  const H = 256;
  const [c, ctx] = makeSmoothCanvas(W, H);

  // Top half: vibrant crimson racing paint with soft beveled gradient
  const redGrad = ctx.createLinearGradient(0, 0, W, 0);
  redGrad.addColorStop(0, '#b51f30');
  redGrad.addColorStop(0.14, '#e63946');
  redGrad.addColorStop(0.5, '#f24b59');
  redGrad.addColorStop(0.86, '#e63946');
  redGrad.addColorStop(1, '#a81c2c');
  ctx.fillStyle = redGrad;
  ctx.fillRect(0, 0, W, 128);

  // Bottom half: warm ceramic-ivory racing paint with soft beveled gradient
  const whiteGrad = ctx.createLinearGradient(0, 0, W, 0);
  whiteGrad.addColorStop(0, '#c8c4b8');
  whiteGrad.addColorStop(0.14, '#f3f1ea');
  whiteGrad.addColorStop(0.5, '#fcfbf7');
  whiteGrad.addColorStop(0.86, '#f0ede4');
  whiteGrad.addColorStop(1, '#c2beb2');
  ctx.fillStyle = whiteGrad;
  ctx.fillRect(0, 128, W, 128);

  // Beveled mortar expansion joints between curb blocks
  const drawJoint = (y: number) => {
    const g = ctx.createLinearGradient(0, y - 6, 0, y + 6);
    g.addColorStop(0, 'rgba(18, 20, 28, 0)');
    g.addColorStop(0.42, 'rgba(18, 20, 28, 0.34)');
    g.addColorStop(0.58, 'rgba(255, 255, 255, 0.22)');
    g.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, y - 6, W, 12);
  };
  drawJoint(128);
  drawJoint(254);

  // Subtle brushed concrete micro-grain
  const img = ctx.getImageData(0, 0, W, H);
  const d = img.data;
  for (let y = 0; y < H; y++) {
    const v = y / H;
    for (let x = 0; x < W; x++) {
      const u = x / W;
      const n = (tileNoise2D(u, v, 64, 64, 601) - 0.5) * 14;
      const idx = (y * W + x) * 4;
      d[idx] = clampByte(d[idx] + n);
      d[idx + 1] = clampByte(d[idx + 1] + n);
      d[idx + 2] = clampByte(d[idx + 2] + n);
    }
  }
  ctx.putImageData(img, 0, 0);

  return toSmoothPbrTexture(c, THREE.RepeatWrapping, THREE.RepeatWrapping, true, 8);
}

/**
 * Draws a horizontally-seamless soft volumetric cloud puff cluster onto a 512x256 sky canvas.
 */
function drawVolumetricCloud(
  ctx: CanvasRenderingContext2D,
  W: number,
  cx: number,
  cy: number,
  w: number,
  h: number,
  topColor: string,
  midColor: string,
  bottomColor: string,
  alpha: number
): void {
  const puffs = [
    { dx: -0.34, dy: 0.08, rx: 0.28, ry: 0.42 },
    { dx: -0.14, dy: -0.14, rx: 0.32, ry: 0.56 },
    { dx: 0.08, dy: -0.2, rx: 0.34, ry: 0.62 },
    { dx: 0.28, dy: -0.02, rx: 0.28, ry: 0.46 },
    { dx: 0.0, dy: 0.14, rx: 0.48, ry: 0.34 },
  ];

  ctx.save();
  ctx.globalAlpha = alpha;
  for (const wrapOff of [-W, 0, W]) {
    const baseX = cx + wrapOff;
    if (baseX + w < -40 || baseX - w > W + 40) continue;

    // Soft atmospheric shadow underside
    for (const p of puffs) {
      const px = baseX + p.dx * w;
      const py = cy + (p.dy + 0.16) * h;
      const rx = p.rx * w;
      const ry = p.ry * h;
      const g = ctx.createRadialGradient(px, py, ry * 0.1, px, py, Math.max(rx, ry));
      g.addColorStop(0, bottomColor);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.ellipse(px, py, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // Mid body
    for (const p of puffs) {
      const px = baseX + p.dx * w;
      const py = cy + p.dy * h;
      const rx = p.rx * w * 0.94;
      const ry = p.ry * h * 0.92;
      const g = ctx.createRadialGradient(px, py - ry * 0.25, ry * 0.08, px, py, Math.max(rx, ry));
      g.addColorStop(0, topColor);
      g.addColorStop(0.55, midColor);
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
 * 512x256 smooth Studio Cinema atmospheric sky dome texture for each weather state.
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
        alpha: number;
        items: Array<[number, number, number, number]>;
      };
    }
  > = {
    clear: {
      stops: [
        [0.0, '#214d82'],
        [0.18, '#366da6'],
        [0.38, '#6699c4'],
        [0.54, '#a6c4d8'],
        [0.62, '#e2cdb5'],
        [0.67, '#f5d2a4'],
        [0.72, '#a79e96'],
        [1.0, '#464d59'],
      ],
      horizonGlow: 'rgba(248, 206, 152, 0.48)',
      sun: {
        x: 256,
        y: 112,
        r: 14,
        core: '#ffffff',
        halo: 'rgba(255, 248, 214, 0.72)',
        outer: 'rgba(255, 232, 176, 0)',
      },
      clouds: {
        top: 'rgba(255, 255, 255, 0.96)',
        mid: 'rgba(235, 246, 255, 0.72)',
        bot: 'rgba(148, 192, 224, 0.42)',
        alpha: 0.92,
        items: [
          [56, 94, 96, 24],
          [148, 108, 78, 19],
          [344, 98, 108, 26],
          [448, 86, 86, 20],
          [214, 78, 66, 15],
        ],
      },
    },
    sunset: {
      stops: [
        [0.0, '#0f1636'],
        [0.16, '#232659'],
        [0.32, '#4f326e'],
        [0.46, '#963f6e'],
        [0.57, '#df6154'],
        [0.64, '#ff9f4d'],
        [0.685, '#ffe5a3'],
        [0.72, '#5a5575'],
        [1.0, '#1b2236'],
      ],
      horizonGlow: 'rgba(255, 192, 114, 0.44)',
      stars: true,
      sun: {
        x: 256,
        y: 132,
        r: 20,
        core: '#fffbe0',
        halo: 'rgba(255, 186, 102, 0.80)',
        outer: 'rgba(255, 106, 68, 0)',
      },
      clouds: {
        top: 'rgba(255, 234, 192, 0.94)',
        mid: 'rgba(247, 158, 122, 0.72)',
        bot: 'rgba(132, 62, 98, 0.54)',
        alpha: 0.94,
        items: [
          [62, 100, 104, 24],
          [160, 114, 82, 18],
          [356, 104, 112, 25],
          [454, 92, 88, 20],
        ],
      },
    },
    storm: {
      stops: [
        [0.0, '#0a101b'],
        [0.2, '#131d2e'],
        [0.42, '#1f2e45'],
        [0.6, '#30435e'],
        [0.68, '#465d7a'],
        [0.72, '#29384d'],
        [1.0, '#101724'],
      ],
      horizonGlow: 'rgba(116, 148, 184, 0.22)',
      sun: {
        x: 256,
        y: 96,
        r: 9,
        core: 'rgba(210, 228, 248, 0.52)',
        halo: 'rgba(148, 178, 214, 0.24)',
        outer: 'rgba(72, 96, 128, 0)',
      },
      clouds: {
        top: 'rgba(104, 128, 158, 0.78)',
        mid: 'rgba(54, 72, 98, 0.86)',
        bot: 'rgba(20, 30, 46, 0.82)',
        alpha: 0.96,
        items: [
          [40, 82, 138, 36],
          [156, 94, 148, 38],
          [282, 84, 156, 40],
          [408, 92, 144, 36],
          [492, 86, 120, 32],
        ],
      },
    },
    fog: {
      stops: [
        [0.0, '#60768a'],
        [0.22, '#788fa3'],
        [0.44, '#95acbE'],
        [0.6, '#b9ccd9'],
        [0.68, '#d9e6ef'],
        [0.72, '#a0b5c4'],
        [1.0, '#5a6d7d'],
      ],
      horizonGlow: 'rgba(232, 242, 248, 0.48)',
      sun: {
        x: 256,
        y: 118,
        r: 14,
        core: 'rgba(250, 253, 255, 0.75)',
        halo: 'rgba(235, 244, 252, 0.42)',
        outer: 'rgba(215, 230, 242, 0)',
      },
      clouds: {
        top: 'rgba(232, 242, 248, 0.76)',
        mid: 'rgba(196, 212, 224, 0.62)',
        bot: 'rgba(148, 168, 184, 0.44)',
        alpha: 0.85,
        items: [
          [72, 108, 154, 28],
          [238, 118, 170, 30],
          [402, 106, 160, 28],
        ],
      },
    },
    snow: {
      stops: [
        [0.0, '#1f3a61'],
        [0.2, '#345a8a'],
        [0.42, '#5a84b5'],
        [0.58, '#93b9db'],
        [0.66, '#d3e6f5'],
        [0.695, '#eef7ff'],
        [0.73, '#96afc7'],
        [1.0, '#445a70'],
      ],
      horizonGlow: 'rgba(235, 246, 255, 0.42)',
      sun: {
        x: 256,
        y: 116,
        r: 13,
        core: 'rgba(255, 255, 255, 0.90)',
        halo: 'rgba(224, 242, 255, 0.56)',
        outer: 'rgba(188, 220, 250, 0)',
      },
      clouds: {
        top: 'rgba(248, 252, 255, 0.92)',
        mid: 'rgba(208, 226, 242, 0.78)',
        bot: 'rgba(144, 174, 202, 0.50)',
        alpha: 0.92,
        items: [
          [64, 92, 126, 28],
          [184, 104, 134, 26],
          [340, 96, 140, 30],
          [454, 88, 118, 26],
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
    for (let i = 0; i < 72; i++) {
      const sx = hash2(i, 11, 1024, 1024, 701) * W;
      const sy = 6 + hash2(i, 12, 1024, 1024, 709) * 62;
      const rad = 0.55 + hash2(i, 13, 1024, 1024, 719) * 0.95;
      const alpha = (0.35 + hash2(i, 14, 1024, 1024, 727) * 0.6) * (1 - sy / 76);
      ctx.fillStyle = `rgba(255, 248, 228, ${alpha.toFixed(3)})`;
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

    // Crisp luminous solar disc
    const discGrad = ctx.createRadialGradient(x, y, 0, x, y, r);
    discGrad.addColorStop(0, core);
    discGrad.addColorStop(0.75, core);
    discGrad.addColorStop(1, halo);
    ctx.fillStyle = discGrad;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // 4. Layered volumetric clouds
  for (const [cx, cy, cw, ch] of spec.clouds.items) {
    drawVolumetricCloud(
      ctx,
      W,
      cx,
      cy,
      cw,
      ch,
      spec.clouds.top,
      spec.clouds.mid,
      spec.clouds.bot,
      spec.clouds.alpha
    );
  }

  // 5. Smooth horizon atmospheric haze ribbon (blends seamlessly into distance fog)
  const hazeGrad = ctx.createLinearGradient(0, H * 0.56, 0, H * 0.74);
  hazeGrad.addColorStop(0, 'rgba(255,255,255,0)');
  hazeGrad.addColorStop(0.68, spec.horizonGlow);
  hazeGrad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = hazeGrad;
  ctx.fillRect(0, H * 0.56, W, H * 0.18);

  return toSmoothPbrTexture(c, THREE.RepeatWrapping, THREE.ClampToEdgeWrapping, true, 4);
}

function createRadialShadowTexture(): THREE.CanvasTexture {
  const [c, ctx] = makeSmoothCanvas(128, 128);
  const g = ctx.createRadialGradient(64, 64, 6, 64, 64, 60);
  g.addColorStop(0.0, 'rgba(18, 22, 30, 0.62)');
  g.addColorStop(0.45, 'rgba(18, 22, 30, 0.36)');
  g.addColorStop(0.78, 'rgba(18, 22, 30, 0.10)');
  g.addColorStop(1.0, 'rgba(18, 22, 30, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  return toSmoothPbrTexture(c, THREE.ClampToEdgeWrapping, THREE.ClampToEdgeWrapping, true, 4);
}

function createBoostPadTexture(): THREE.CanvasTexture {
  const [c, ctx] = makeSmoothCanvas(256, 512);
  // Subtle warm dark tarmac pad with refined amber-gold racing chevrons
  const bg = ctx.createLinearGradient(0, 0, 256, 0);
  bg.addColorStop(0, '#252a34');
  bg.addColorStop(0.5, '#313744');
  bg.addColorStop(1, '#252a34');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 256, 512);

  ctx.fillStyle = '#e5a94c';
  ctx.fillRect(10, 0, 8, 512);
  ctx.fillRect(238, 0, 8, 512);

  for (let i = 0; i < 3; i++) {
    const cy = 96 + i * 155;
    ctx.save();
    ctx.shadowColor = 'rgba(242, 180, 74, 0.45)';
    ctx.shadowBlur = 12;
    ctx.fillStyle = i === 0 ? '#f6d27a' : '#e5a94c';
    ctx.beginPath();
    ctx.moveTo(128, cy - 38);
    ctx.lineTo(208, cy + 26);
    ctx.lineTo(208, cy + 62);
    ctx.lineTo(128, cy - 2);
    ctx.lineTo(48, cy + 62);
    ctx.lineTo(48, cy + 26);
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
  ink: string
): THREE.CanvasTexture {
  const [c, ctx] = makeSmoothCanvas(512, 256);
  const grad = ctx.createLinearGradient(0, 0, 512, 256);
  grad.addColorStop(0, bgTop);
  grad.addColorStop(1, bgBot);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 256);

  // Vintage-modern European rally poster stripe & subtle border frame
  ctx.fillStyle = stripe;
  ctx.fillRect(0, 0, 512, 18);
  ctx.fillRect(0, 238, 512, 18);
  ctx.globalAlpha = 0.16;
  ctx.beginPath();
  ctx.moveTo(340, 0);
  ctx.lineTo(468, 0);
  ctx.lineTo(400, 256);
  ctx.lineTo(272, 256);
  ctx.closePath();
  ctx.fill();
  ctx.globalAlpha = 1;

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = ink;
  ctx.font = '800 54px -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif';
  ctx.fillText(title, 256, 108);

  ctx.fillStyle = stripe;
  ctx.font = '700 26px -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif';
  ctx.fillText(subtitle, 256, 174);

  return toSmoothPbrTexture(c, THREE.ClampToEdgeWrapping, THREE.ClampToEdgeWrapping, true, 4);
}

function createHqLapArchTexture(): THREE.CanvasTexture {
  const [c, ctx] = makeSmoothCanvas(1024, 192);
  const bg = ctx.createLinearGradient(0, 0, 1024, 0);
  bg.addColorStop(0, '#0b1222');
  bg.addColorStop(0.5, '#172644');
  bg.addColorStop(1, '#0b1222');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 1024, 192);

  // Clean crisp racing checkered bands on left & right ends
  const sq = 24;
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 5; col++) {
      ctx.fillStyle = (row + col) % 2 === 0 ? '#f8fafc' : '#111827';
      ctx.fillRect(col * sq, row * sq, sq, sq);
      ctx.fillRect(1024 - (col + 1) * sq, row * sq, sq, sq);
    }
  }

  ctx.fillStyle = '#00f5d4';
  ctx.fillRect(120, 0, 784, 10);
  ctx.fillStyle = '#ffd166';
  ctx.fillRect(120, 182, 784, 10);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = 'rgba(0, 245, 212, 0.75)';
  ctx.shadowBlur = 18;
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 66px -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif';
  ctx.fillText('VIBE MOTO // GRAND PRIX', 512, 98);

  return toSmoothPbrTexture(c, THREE.ClampToEdgeWrapping, THREE.ClampToEdgeWrapping, true, 4);
}

function createHqGasSignTexture(): THREE.CanvasTexture {
  const [c, ctx] = makeSmoothCanvas(1024, 220);
  const grad = ctx.createLinearGradient(0, 0, 0, 220);
  grad.addColorStop(0, '#dc2626');
  grad.addColorStop(1, '#991b1b');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 1024, 220);

  ctx.fillStyle = '#ffd166';
  ctx.fillRect(0, 196, 1024, 24);
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, 0, 1024, 14);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
  ctx.shadowBlur = 10;
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 84px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.fillText('中国加油 · 92# 95# 98#', 512, 104);

  return toSmoothPbrTexture(c, THREE.ClampToEdgeWrapping, THREE.ClampToEdgeWrapping, true, 4);
}

function createHqDinerSignTexture(): THREE.CanvasTexture {
  const [c, ctx] = makeSmoothCanvas(1024, 220);
  const grad = ctx.createLinearGradient(0, 0, 1024, 220);
  grad.addColorStop(0, '#7c2d12');
  grad.addColorStop(0.5, '#b91c1c');
  grad.addColorStop(1, '#7c2d12');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 1024, 220);

  ctx.strokeStyle = '#ffd166';
  ctx.lineWidth = 10;
  ctx.strokeRect(14, 14, 996, 192);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = 'rgba(0,0,0,0.45)';
  ctx.shadowBlur = 10;
  ctx.fillStyle = '#fff7db';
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

  // 1. Lush stylized architectural turf & planter block
  const grass = makeTex((ctx, W, H) => {
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#58c460');
    g.addColorStop(0.32, '#41a64b');
    g.addColorStop(0.35, '#6e4c30');
    g.addColorStop(1, '#523722');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    // Soft painted turf wave & organic highlight blades
    ctx.fillStyle = '#389643';
    for (let x = 0; x < W; x += 24) {
      ctx.beginPath();
      ctx.arc(x + 12, 84, 15, 0, Math.PI);
      ctx.fill();
    }
    ctx.fillStyle = 'rgba(255,255,255,0.09)';
    ctx.fillRect(0, 0, W, 18);
  });

  // 2. Smooth dressed architectural stone masonry
  const stone = makeTex((ctx, W, H) => {
    const g = ctx.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, '#9aa5b5');
    g.addColorStop(0.5, '#8692a3');
    g.addColorStop(1, '#758194');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    // Subtle recessed ashlar stone seams + chamfered specular edge
    ctx.strokeStyle = 'rgba(30, 41, 59, 0.42)';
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
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
    ctx.lineWidth = 2;
    ctx.strokeRect(8, 8, W - 16, H - 16);
  });

  // 3. Smooth architectural cedar timber planks
  const wood = makeTex((ctx, W, H) => {
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#cf995c');
    g.addColorStop(0.5, '#be864a');
    g.addColorStop(1, '#ae773e');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    for (let row = 0; row < 4; row++) {
      const y = row * 64;
      ctx.fillStyle = row % 2 === 0 ? 'rgba(255, 232, 198, 0.14)' : 'rgba(62, 34, 12, 0.08)';
      ctx.fillRect(0, y, W, 60);
      ctx.fillStyle = 'rgba(72, 42, 16, 0.48)';
      ctx.fillRect(0, y + 60, W, 4);
      // Subtle wood grain waves
      ctx.strokeStyle = 'rgba(110, 66, 26, 0.16)';
      ctx.lineWidth = 2;
      for (let k = 0; k < 3; k++) {
        ctx.beginPath();
        ctx.moveTo(0, y + 14 + k * 16);
        ctx.bezierCurveTo(85, y + 10 + k * 16, 170, y + 20 + k * 16, W, y + 14 + k * 16);
        ctx.stroke();
      }
    }
  });

  // 4. Refined modern clay brickwork
  const brick = makeTex((ctx, W, H) => {
    ctx.fillStyle = '#dcd6cc';
    ctx.fillRect(0, 0, W, H);
    for (let row = 0; row < 4; row++) {
      const y = row * 64;
      const off = (row % 2) * 64;
      for (let col = -1; col < 3; col++) {
        const x = col * 128 + off;
        const grad = ctx.createLinearGradient(x, y, x, y + 58);
        grad.addColorStop(0, (row + col) % 2 === 0 ? '#cc5642' : '#bc4936');
        grad.addColorStop(1, (row + col) % 2 === 0 ? '#a83c2b' : '#9c3424');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.roundRect(x + 4, y + 4, 120, 56, 5);
        ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,0.12)';
        ctx.fillRect(x + 8, y + 7, 112, 5);
      }
    }
  });

  // 5. Sleek studio asphalt paving slab
  const road = makeTex((ctx, W, H) => {
    const g = ctx.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, '#363f54');
    g.addColorStop(1, '#272e3f');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#ffc43d';
    ctx.fillRect(118, 0, 20, H);
    ctx.fillStyle = 'rgba(241, 245, 249, 0.85)';
    ctx.fillRect(16, 24, 10, 80);
    ctx.fillRect(230, 148, 10, 80);
    ctx.strokeStyle = 'rgba(255,255,255,0.12)';
    ctx.lineWidth = 4;
    ctx.strokeRect(4, 4, W - 8, H - 8);
  });

  return { grass, stone, wood, brick, road };
}

/**
 * Returns the singleton smooth stylized 512x512 PBR texture atlas for High-Quality mode.
 */
export function getHqAtlas(): HqTextureAtlas {
  if (_cachedHqAtlas) return _cachedHqAtlas;

  const { roadMap, roadRoughnessMap } = createRoadTextures();
  const terrainMap = createTerrainTexture();
  const curbMap = createCurbTexture();
  const radialShadowMap = createRadialShadowTexture();
  const boostPadMap = createBoostPadTexture();
  const billboardMaps = [
    createHqBillboardTexture('ROUTE 99', 'COASTAL RALLY STAGE', '#f3ede0', '#e5dbc7', '#c84b31', '#1e2736'),
    createHqBillboardTexture('VIBE MOTO', 'GRAND PRIX CIRCUIT', '#1f2c3f', '#2b3b52', '#e5a94c', '#f7f3ea'),
    createHqBillboardTexture('SOLARIS OIL', 'HIGHWAY PERFORMANCE', '#ebe4d5', '#ddd3be', '#2d6a4f', '#1c2430'),
    createHqBillboardTexture('ALPINE GP', 'GOLDEN HOUR TOUR', '#2b3240', '#1d232e', '#d97742', '#f5efe4'),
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
