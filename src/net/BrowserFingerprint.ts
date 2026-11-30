const STORAGE_FP_KEY = 'vibemoto_browser_fp_v1';

let cachedFingerprint: string | null = null;
let pendingCompute: Promise<string> | null = null;

function safeReadStorage(key: string): string | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

function safeWriteStorage(key: string, value: string): void {
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(key, value);
    }
  } catch {
    // Ignore storage quota/privacy mode errors
  }
}

export function isValidFingerprint(raw: string | null | undefined): raw is string {
  if (!raw || typeof raw !== 'string') return false;
  return /^fp_[0-9a-f]{16,48}$/.test(raw.trim().toLowerCase());
}

function getCanvasSignal(): string {
  if (typeof document === 'undefined') return 'nocanvas';
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 240;
    canvas.height = 64;
    const ctx = canvas.getContext('2d');
    if (!ctx) return 'no2d';

    ctx.textBaseline = 'top';
    ctx.fillStyle = '#121826';
    ctx.fillRect(0, 0, 240, 64);

    const grad = ctx.createLinearGradient(0, 0, 240, 64);
    grad.addColorStop(0, '#ff6b2b');
    grad.addColorStop(0.5, '#38e2d4');
    grad.addColorStop(1, '#9f6ef5');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(38, 32, 22, 0, Math.PI * 1.65);
    ctx.fill();

    ctx.font = 'bold 16px "Segoe UI", "PingFang SC", Arial, sans-serif';
    ctx.fillStyle = '#f4f7fb';
    ctx.fillText('VibeMoto-FP 暴力摩托 95#', 14, 10);
    ctx.font = '13px monospace';
    ctx.fillStyle = 'rgba(255, 190, 59, 0.85)';
    ctx.fillText('0123456789@#%&*+-=', 14, 36);

    return canvas.toDataURL('image/png');
  } catch {
    return 'canvas_err';
  }
}

function getWebglSignal(): string {
  if (typeof document === 'undefined') return 'nowebgl';
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 16;
    canvas.height = 16;
    const gl =
      (canvas.getContext('webgl2') as WebGL2RenderingContext | null) ||
      (canvas.getContext('webgl') as WebGLRenderingContext | null) ||
      (canvas.getContext('experimental-webgl') as WebGLRenderingContext | null);
    if (!gl) return 'nogl';

    const parts: string[] = [
      String(gl.getParameter(gl.VERSION) || ''),
      String(gl.getParameter(gl.SHADING_LANGUAGE_VERSION) || ''),
      String(gl.getParameter(gl.MAX_TEXTURE_SIZE) || ''),
      String(gl.getParameter(gl.MAX_VERTEX_UNIFORM_VECTORS) || ''),
      String(gl.getParameter(gl.MAX_RENDERBUFFER_SIZE) || ''),
    ];

    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    if (dbg) {
      parts.push(String(gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) || ''));
      parts.push(String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || ''));
    }

    const loseExt = gl.getExtension('WEBGL_lose_context');
    if (loseExt) {
      loseExt.loseContext();
    }
    return parts.join('|');
  } catch {
    return 'gl_err';
  }
}

function collectRawEntropy(): string {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return 'ssr-fallback';
  }

  const nav = navigator as Navigator & { deviceMemory?: number };
  const scr = typeof screen !== 'undefined' ? screen : null;
  let tz = '';
  try {
    tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
  } catch {
    tz = '';
  }

  // Sort screen dimensions so portrait/landscape mobile rotation keeps the exact same device fingerprint!
  const sw = scr ? Math.max(scr.width || 0, scr.height || 0) : 0;
  const sh = scr ? Math.min(scr.width || 0, scr.height || 0) : 0;
  const dpr = Math.round((window.devicePixelRatio || 1) * 100);

  const signals = [
    'vmfp_v1',
    nav.platform || '',
    nav.language || '',
    Array.isArray(nav.languages) ? nav.languages.slice(0, 4).join(',') : '',
    String(nav.hardwareConcurrency || 0),
    String(nav.deviceMemory || 0),
    String(nav.maxTouchPoints || 0),
    `${sw}x${sh}@${dpr}:${scr?.colorDepth || 0}`,
    tz,
    String(new Date().getTimezoneOffset()),
    getWebglSignal(),
    getCanvasSignal(),
  ];

  return signals.join('||');
}

function sha256Hex32Sync(input: string): string {
  // Compact pure-JS SHA-256 (FIPS 180-4) so sync & async fingerprints are 100% identical on HTTP & HTTPS
  const bytes: number[] = [];
  for (let i = 0; i < input.length; i++) {
    let code = input.charCodeAt(i);
    if (code < 0x80) {
      bytes.push(code);
    } else if (code < 0x800) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < input.length) {
      const lo = input.charCodeAt(++i);
      code = 0x10000 + (((code & 0x3ff) << 10) | (lo & 0x3ff));
      bytes.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f)
      );
    } else {
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    }
  }

  const bitLen = bytes.length * 8;
  bytes.push(0x80);
  while (bytes.length % 64 !== 56) bytes.push(0);
  const hiLen = Math.floor(bitLen / 0x100000000);
  const loLen = bitLen >>> 0;
  bytes.push(
    (hiLen >>> 24) & 0xff, (hiLen >>> 16) & 0xff, (hiLen >>> 8) & 0xff, hiLen & 0xff,
    (loLen >>> 24) & 0xff, (loLen >>> 16) & 0xff, (loLen >>> 8) & 0xff, loLen & 0xff
  );

  const K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ];
  let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
  let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
  const W = new Int32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));

  for (let off = 0; off < bytes.length; off += 64) {
    for (let i = 0; i < 16; i++) {
      const j = off + i * 4;
      W[i] = (bytes[j] << 24) | (bytes[j + 1] << 16) | (bytes[j + 2] << 8) | bytes[j + 3];
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(W[i - 15], 7) ^ rotr(W[i - 15], 18) ^ (W[i - 15] >>> 3);
      const s1 = rotr(W[i - 2], 17) ^ rotr(W[i - 2], 19) ^ (W[i - 2] >>> 10);
      W[i] = (W[i - 16] + s0 + W[i - 7] + s1) | 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + K[i] + W[i]) | 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) | 0;
      h = g; g = f; f = e; e = (d + t1) | 0;
      d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    h0 = (h0 + a) | 0; h1 = (h1 + b) | 0; h2 = (h2 + c) | 0; h3 = (h3 + d) | 0;
    h4 = (h4 + e) | 0; h5 = (h5 + f) | 0; h6 = (h6 + g) | 0; h7 = (h7 + h) | 0;
  }

  const toHex = (n: number) => (n >>> 0).toString(16).padStart(8, '0');
  return toHex(h0) + toHex(h1) + toHex(h2) + toHex(h3);
}

/**
 * Returns the canonical browser device fingerprint synchronously.
 * Deterministic across page reloads and localStorage wipes on the same browser/device.
 */
export function getBrowserFingerprintSync(): string {
  if (cachedFingerprint) return cachedFingerprint;
  const fp = `fp_${sha256Hex32Sync(collectRawEntropy())}`;
  cachedFingerprint = fp;
  safeWriteStorage(STORAGE_FP_KEY, fp);
  return fp;
}

/**
 * Resolves the canonical browser device fingerprint asynchronously.
 */
export async function resolveBrowserFingerprint(): Promise<string> {
  if (cachedFingerprint) return cachedFingerprint;
  if (pendingCompute) return pendingCompute;
  pendingCompute = Promise.resolve(getBrowserFingerprintSync());
  try {
    return await pendingCompute;
  } finally {
    pendingCompute = null;
  }
}

export function formatFingerprintShort(fp: string | null | undefined): string {
  if (!fp) return '---';
  if (fp.length <= 14) return fp;
  return `${fp.slice(0, 7)}…${fp.slice(-4)}`;
}
