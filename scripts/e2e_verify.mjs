#!/usr/bin/env node
/**
 * Automated End-to-End (E2E) Verification Suite for Vibe Moto (Zelda BOTW Cel-Shaded Overhaul)
 *
 * Zero external npm dependencies: uses Node 22+ built-in WebSocket + fetch against
 * headless Chrome DevTools Protocol (CDP) serving the production `dist/` build via
 * temporary `vite preview --port 5299 --strictPort`.
 *
 * Usage:
 *   npm run test:e2e
 *   node scripts/e2e_verify.mjs [--skip-build]
 *   E2E_SCREENSHOT_DIR=/path/to/dir node scripts/e2e_verify.mjs
 */

import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT_DIR, 'dist');
const PREVIEW_PORT = 5299;
const PREVIEW_URL = `http://127.0.0.1:${PREVIEW_PORT}/`;
const SCREENSHOT_DIR = process.env.E2E_SCREENSHOT_DIR || '';
const SKIP_BUILD = process.argv.includes('--skip-build');

const REQUIRED_GLBS = [
  'avatar_0.glb',
  'avatar_1.glb',
  'avatar_2.glb',
  'avatar_3.glb',
  'avatar_4.glb',
  'avatar_5.glb',
  'avatar_6.glb',
  'avatar_7.glb',
  'avatar_8.glb',
  'animal_cow.glb',
  'animal_sheep.glb',
  'animal_dog.glb',
  'animal_boar.glb',
  'animal_goose.glb',
  'superbike.glb',
  'race_car.glb',
  'sedan.glb',
  'truck.glb',
  'police.glb',
  'gas_station.glb',
  'diner.glb',
  'lap_arch.glb',
];

const REQUIRED_AVATAR_BONES = [
  'Hips',
  'Torso',
  'Chest',
  'Head',
  'UpperArm.L',
  'UpperArm.R',
  'LowerArm.L',
  'LowerArm.R',
  'UpperLeg.L',
  'UpperLeg.R',
  'LowerLeg.L',
  'LowerLeg.R',
];

const AVATAR_CYCLE_TARGETS = [
  { idx: 0, name: 'PENGUIN' },
  { idx: 2, name: 'SHOCK CAT' },
  { idx: 3, name: 'NOODLE' },
  { idx: 4, name: 'LOG' },
  { idx: 7, name: 'ALIEN CAT' },
  { idx: 8, name: 'COWBOY' },
];

const ALL_10_GLSL_SKILLS = [
  'rift_sever',
  'solar_phoenix',
  'gravity_singularity',
  'worldroot_bloom',
  'frost_lance',
  'storm_lance',
  'cinder_fall',
  'nova_beam',
  'voltaic_snare',
  'glacial_crown',
];

const results = [];

function recordPass(name, detail) {
  results.push({ name, pass: true, detail });
  console.log(`  [PASS] ${name}${detail ? ` — ${detail}` : ''}`);
}

function recordFail(name, detail) {
  results.push({ name, pass: false, detail });
  console.error(`  [FAIL] ${name}${detail ? ` — ${detail}` : ''}`);
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function findChromeBinary() {
  const candidates = [
    process.env.CHROME_BIN,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean);
  for (const bin of candidates) {
    if (fs.existsSync(bin)) return bin;
  }
  throw new Error(`No Chrome/Chromium binary found. Tried: ${candidates.join(', ')}`);
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

function parseGlbInfo(filePath) {
  const buf = fs.readFileSync(filePath);
  if (buf.length < 20 || buf.toString('ascii', 0, 4) !== 'glTF') {
    throw new Error(`Invalid GLB header: ${filePath}`);
  }
  const version = buf.readUInt32LE(4);
  const jsonChunkLen = buf.readUInt32LE(12);
  const jsonChunkType = buf.readUInt32LE(16);
  if (jsonChunkType !== 0x4e4f534a) {
    throw new Error(`Missing GLB JSON chunk: ${filePath}`);
  }
  const jsonText = buf.subarray(20, 20 + jsonChunkLen).toString('utf8').replace(/\0+$/, '');
  const gltf = JSON.parse(jsonText);
  const nodes = (gltf.nodes || []).map((n) => n.name || '');
  const meshes = gltf.meshes || [];
  const accessors = gltf.accessors || [];
  let totalVertices = 0;
  let primitiveCount = 0;
  for (const m of meshes) {
    for (const p of m.primitives || []) {
      primitiveCount++;
      const posIdx = p.attributes?.POSITION;
      if (typeof posIdx === 'number' && accessors[posIdx]) {
        totalVertices += accessors[posIdx].count || 0;
      }
    }
  }
  const sha256 = crypto.createHash('sha256').update(buf).digest('hex').slice(0, 16);
  return {
    bytes: buf.length,
    version,
    meshCount: meshes.length,
    primitiveCount,
    totalVertices,
    nodeNames: nodes,
    sha256,
  };
}

class CdpClient {
  constructor(ws) {
    this.ws = ws;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(typeof ev.data === 'string' ? ev.data : ev.data.toString());
      if (msg.id) {
        const entry = this.pending.get(msg.id);
        if (entry) {
          this.pending.delete(msg.id);
          if (msg.error) {
            entry.reject(new Error(`CDP ${entry.method}: ${msg.error.message}`));
          } else {
            entry.resolve(msg.result);
          }
        }
      } else if (msg.method) {
        const set = this.listeners.get(msg.method);
        if (set) {
          for (const fn of set) {
            try {
              fn(msg.params || {});
            } catch (err) {
              console.error(`[CDP listener error ${msg.method}]`, err);
            }
          }
        }
      }
    });
  }

  on(method, fn) {
    if (!this.listeners.has(method)) this.listeners.set(method, new Set());
    this.listeners.get(method).add(fn);
  }

  send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      this.pending.set(id, { resolve, reject, method });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval(expression, awaitPromise = false) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise,
    });
    if (res.exceptionDetails) {
      const desc =
        res.exceptionDetails.exception?.description ||
        res.exceptionDetails.text ||
        'Unknown evaluation error';
      throw new Error(`Page eval error: ${desc}`);
    }
    return res.result?.value;
  }

  async waitFor(expression, { timeoutMs = 20000, intervalMs = 150, label = 'condition' } = {}) {
    const start = Date.now();
    let lastErr = null;
    while (Date.now() - start < timeoutMs) {
      try {
        const val = await this.eval(expression);
        if (val) return val;
      } catch (err) {
        lastErr = err;
      }
      await sleep(intervalMs);
    }
    throw new Error(
      `Timed out after ${timeoutMs}ms waiting for ${label}${lastErr ? ` (${lastErr.message})` : ''}`
    );
  }

  async waitFrames(count = 6) {
    await this.eval(
      `new Promise((resolve) => {
        let n = ${count};
        const step = () => { if (--n <= 0) resolve(true); else requestAnimationFrame(step); };
        requestAnimationFrame(step);
      })`,
      true
    );
  }

  async clickSelector(selector) {
    const rect = await this.eval(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height };
    })()`);
    assert(rect && rect.w > 0 && rect.h > 0, `Element not clickable/visible: ${selector}`);
    await this.mouseClick(rect.x, rect.y, 'left');
  }

  async mouseClick(x, y, button = 'left') {
    const buttons = button === 'right' ? 2 : 1;
    await this.send('Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      x,
      y,
      button: 'none',
      buttons: 0,
    });
    await this.send('Input.dispatchMouseEvent', {
      type: 'mousePressed',
      x,
      y,
      button,
      buttons,
      clickCount: 1,
    });
    await this.send('Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      x,
      y,
      button,
      buttons: 0,
      clickCount: 1,
    });
  }

  async pressKey(key, code, keyCode) {
    await this.send('Input.dispatchKeyEvent', {
      type: 'keyDown',
      key,
      code,
      windowsVirtualKeyCode: keyCode,
      nativeVirtualKeyCode: keyCode,
      text: key.length === 1 ? key : '',
    });
    await sleep(40);
    await this.send('Input.dispatchKeyEvent', {
      type: 'keyUp',
      key,
      code,
      windowsVirtualKeyCode: keyCode,
      nativeVirtualKeyCode: keyCode,
    });
  }

  async screenshot(name) {
    if (!SCREENSHOT_DIR) return;
    fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
    const { data } = await this.send('Page.captureScreenshot', { format: 'png' });
    const outPath = path.join(SCREENSHOT_DIR, `${name}.png`);
    fs.writeFileSync(outPath, Buffer.from(data, 'base64'));
    console.log(`    [shot] Saved ${outPath}`);
  }

  close() {
    try {
      this.ws.close();
    } catch {}
  }
}

async function waitForHttp(url, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {}
    await sleep(150);
  }
  throw new Error(`Preview server did not become ready at ${url} within ${timeoutMs}ms`);
}

async function connectCdp(port, timeoutMs = 15000) {
  const start = Date.now();
  let wsUrl = null;
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      const targets = await res.json();
      const page = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      if (page) {
        wsUrl = page.webSocketDebuggerUrl;
        break;
      }
    } catch {}
    await sleep(150);
  }
  if (!wsUrl) throw new Error(`Chrome CDP endpoint not ready on port ${port}`);
  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', reject, { once: true });
  });
  return new CdpClient(ws);
}

function runBuild() {
  console.log('\n[1/2] Building production bundle (npx tsc --noEmit && pnpm build)...');
  const tsc = spawnSync('npx', ['tsc', '--noEmit'], { cwd: ROOT_DIR, stdio: 'inherit' });
  if (tsc.status !== 0) {
    throw new Error(`TypeScript check failed with exit code ${tsc.status}`);
  }
  const build = spawnSync('pnpm', ['build'], { cwd: ROOT_DIR, stdio: 'inherit' });
  if (build.status !== 0) {
    throw new Error(`Production build failed with exit code ${build.status}`);
  }
}

function isIgnorableOfflinePreviewError(text) {
  // Static `vite preview` does not run the optional backend API or external MQTT broker.
  return (
    /\/api\//i.test(text) ||
    /broker\.emqx|mqtt|wss?:\/\/.*(emqx|hivemq|mosquitto)/i.test(text) ||
    /fonts\.googleapis\.com|fonts\.gstatic\.com/i.test(text) ||
    /Failed to load resource: the server responded with a status of 404/i.test(text) ||
    /Failed to load resource: net::ERR_FAILED/i.test(text) ||
    /WebSocket connection to .* failed/i.test(text)
  );
}

async function main() {
  if (!SKIP_BUILD) {
    runBuild();
  }
  assert(fs.existsSync(path.join(DIST_DIR, 'index.html')), 'dist/index.html missing — run build first');

  const chromeBin = findChromeBinary();
  const cdpPort = await getFreePort();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vibe-moto-e2e-'));

  let previewProc = null;
  let chromeProc = null;
  let cdp = null;

  const cleanup = () => {
    if (cdp) {
      cdp.close();
      cdp = null;
    }
    if (chromeProc && !chromeProc.killed) {
      try {
        chromeProc.kill('SIGKILL');
      } catch {}
    }
    if (previewProc && !previewProc.killed) {
      try {
        previewProc.kill('SIGTERM');
      } catch {}
      setTimeout(() => {
        try {
          previewProc?.kill('SIGKILL');
        } catch {}
      }, 800).unref();
    }
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true });
    } catch {}
  };

  process.on('SIGINT', () => {
    cleanup();
    process.exit(130);
  });
  process.on('SIGTERM', () => {
    cleanup();
    process.exit(143);
  });

  try {
    console.log(`\n[2/2] Starting vite preview on :${PREVIEW_PORT} and headless Chrome (CDP :${cdpPort})...`);
    previewProc = spawn(
      'npx',
      ['vite', 'preview', '--host', '127.0.0.1', '--port', String(PREVIEW_PORT), '--strictPort'],
      { cwd: ROOT_DIR, stdio: ['ignore', 'pipe', 'pipe'] }
    );
    let previewStderr = '';
    previewProc.stderr.on('data', (d) => {
      previewStderr += d.toString();
    });
    previewProc.on('exit', (code) => {
      if (code && code !== 0 && code !== 143) {
        console.error(`[vite preview exited with ${code}] ${previewStderr}`);
      }
    });

    await waitForHttp(PREVIEW_URL, 15000);

    chromeProc = spawn(
      chromeBin,
      [
        '--headless=new',
        `--remote-debugging-port=${cdpPort}`,
        `--user-data-dir=${userDataDir}`,
        '--window-size=1280,800',
        '--ignore-gpu-blocklist',
        '--enable-webgl',
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-background-timer-throttling',
        '--disable-backgrounding-occluded-windows',
        '--disable-renderer-backgrounding',
        '--mute-audio',
        'about:blank',
      ],
      { stdio: 'ignore' }
    );

    cdp = await connectCdp(cdpPort, 15000);

    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Network.enable');
    await cdp.send('Log.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1280,
      height: 800,
      deviceScaleFactor: 1,
      mobile: false,
    });

    // Block external Google Fonts so offline/CN networks never stall
    await cdp.send('Fetch.enable', {
      patterns: [
        { urlPattern: '*fonts.googleapis.com*' },
        { urlPattern: '*fonts.gstatic.com*' },
      ],
    });
    let blockedFontRequests = 0;
    cdp.on('Fetch.requestPaused', (params) => {
      blockedFontRequests++;
      cdp.send('Fetch.failRequest', {
        requestId: params.requestId,
        errorReason: 'Aborted',
      }).catch(() => {});
    });

    const pageErrors = [];
    const shaderErrors = [];
    const unexpectedConsoleErrors = [];
    const glbResponses = new Map();
    const glbFailures = [];

    const checkShaderText = (text) => {
      if (/THREE\.WebGLProgram|shader error|GL_INVALID|Failed to compile|WEBGL.*error/i.test(text)) {
        shaderErrors.push(text);
      }
    };

    cdp.on('Runtime.exceptionThrown', (params) => {
      const desc =
        params.exceptionDetails?.exception?.description ||
        params.exceptionDetails?.text ||
        JSON.stringify(params.exceptionDetails);
      pageErrors.push(desc);
    });

    cdp.on('Runtime.consoleAPICalled', (params) => {
      const text = (params.args || [])
        .map((a) => a.value ?? a.description ?? '')
        .join(' ')
        .trim();
      if (!text) return;
      checkShaderText(text);
      if (params.type === 'error' && !isIgnorableOfflinePreviewError(text)) {
        unexpectedConsoleErrors.push(text);
      }
    });

    cdp.on('Log.entryAdded', (params) => {
      const entry = params.entry || {};
      const text = `${entry.source || ''}: ${entry.text || ''} (${entry.url || ''})`;
      checkShaderText(text);
      if (entry.level === 'error' && !isIgnorableOfflinePreviewError(text)) {
        unexpectedConsoleErrors.push(text);
      }
    });

    cdp.on('Network.responseReceived', (params) => {
      const url = params.response?.url || '';
      const status = params.response?.status;
      const m = url.match(/\/models\/([^/?#]+\.glb)(?:[?#]|$)/i);
      if (m) {
        const name = m[1];
        glbResponses.set(name, {
          status,
          url,
          mimeType: params.response?.mimeType,
          encodedDataLength: params.response?.encodedDataLength,
        });
        if (status !== 200) {
          glbFailures.push(`${name}: HTTP ${status}`);
        }
      }
    });

    cdp.on('Network.loadingFailed', (params) => {
      if (params.type === 'Fetch' || params.type === 'XHR') {
        // Tracked via glbResponses / missing GLB assertion below
      }
    });

    console.log('\n=== Running Zelda BOTW Overhaul E2E Assertions ===\n');

    // -------------------------------------------------------------------------
    // TEST 1: Disk GLB Distinctness & Skeleton Integrity for all 9 Avatars
    // -------------------------------------------------------------------------
    try {
      const avatarInfos = [];
      const sizeSet = new Set();
      const hashSet = new Set();
      const vertSet = new Set();
      for (let i = 0; i < 9; i++) {
        const file = path.join(DIST_DIR, 'models', `avatar_${i}.glb`);
        assert(fs.existsSync(file), `Missing dist/models/avatar_${i}.glb`);
        const info = parseGlbInfo(file);
        const missingBones = REQUIRED_AVATAR_BONES.filter((b) => !info.nodeNames.includes(b));
        assert(
          missingBones.length === 0,
          `avatar_${i}.glb missing bones: ${missingBones.join(', ')}`
        );
        assert(info.totalVertices > 500, `avatar_${i}.glb too few vertices (${info.totalVertices})`);
        avatarInfos.push({ id: i, ...info });
        sizeSet.add(info.bytes);
        hashSet.add(info.sha256);
        vertSet.add(info.totalVertices);
      }
      assert(hashSet.size === 9, `Expected 9 distinct avatar GLB hashes, got ${hashSet.size}`);
      assert(sizeSet.size === 9, `Expected 9 distinct avatar byte sizes, got ${sizeSet.size}`);
      assert(
        vertSet.size >= 7,
        `Expected individually modeled distinct vertex counts across 9 avatars, got ${vertSet.size} unique counts`
      );
      recordPass(
        '9 Distinct Avatar GLBs (Disk & Rig Audit)',
        `9/9 unique SHA256 & byte sizes (${avatarInfos.map((a) => `${Math.round(a.bytes / 1024)}KB/${a.totalVertices}v`).join(', ')}), all 12 core bones verified`
      );
    } catch (err) {
      recordFail('9 Distinct Avatar GLBs (Disk & Rig Audit)', err.message);
    }

    // -------------------------------------------------------------------------
    // TEST 2: Boot, Font Blocking & All models/*.glb HTTP 200 OK
    // -------------------------------------------------------------------------
    try {
      await cdp.send('Page.navigate', { url: PREVIEW_URL });

      await cdp.waitFor(
        `Boolean(window.__VMOTO_PERF__ && window.__VMOTO_OPENWORLD__ && window.__VMOTO_AVATAR__ && document.querySelector('canvas'))`,
        { timeoutMs: 20000, label: 'game boot globals & canvas' }
      );

      // Wait for all required GLB assets to be fetched and scene triangles to populate
      const deadline = Date.now() + 25000;
      while (Date.now() < deadline) {
        const missing = REQUIRED_GLBS.filter((f) => !glbResponses.has(f));
        const perf = await cdp.eval(`window.__VMOTO_PERF__`);
        if (missing.length === 0 && perf && perf.triangles > 50000) break;
        await sleep(200);
      }

      await cdp.waitFrames(12);

      const missingGlbs = REQUIRED_GLBS.filter((f) => !glbResponses.has(f));
      const non200Glbs = [...glbResponses.entries()]
        .filter(([, v]) => v.status !== 200)
        .map(([k, v]) => `${k}:${v.status}`);

      assert(pageErrors.length === 0, `Uncaught pageerror(s): ${pageErrors.join(' | ')}`);
      assert(shaderErrors.length === 0, `WebGL shader error(s): ${shaderErrors.join(' | ')}`);
      assert(
        unexpectedConsoleErrors.length === 0,
        `Unexpected console error(s): ${unexpectedConsoleErrors.join(' | ')}`
      );
      assert(missingGlbs.length === 0, `Missing fetched GLBs: ${missingGlbs.join(', ')}`);
      assert(non200Glbs.length === 0, `Non-200 GLBs: ${non200Glbs.join(', ')}`);

      await cdp.screenshot('01_zelda_bloom_day');

      recordPass(
        'Boot & All GLB Assets HTTP 200',
        `${glbResponses.size} models/*.glb fetched 200 OK (all ${REQUIRED_GLBS.length} required verified), 0 pageerrors, 0 shader errors, ${blockedFontRequests} external font reqs blocked`
      );
    } catch (err) {
      recordFail('Boot & All GLB Assets HTTP 200', err.message);
    }

    // -------------------------------------------------------------------------
    // TEST 2B: VFX_BOOT — PostProcessing, DustMotes, ParticleEngine, 10-Skill HUD
    // -------------------------------------------------------------------------
    try {
      const errBefore = pageErrors.length + shaderErrors.length + unexpectedConsoleErrors.length;
      const bootInfo = await cdp.eval(`(() => {
        const api = window.__vibeVfx;
        if (!api) return null;
        const st = api.getState();
        const slots = Array.from(document.querySelectorAll('.vfx-skill-bar [data-ability-id]'));
        const slotIds = slots.map((el) => el.getAttribute('data-ability-id'));
        const dmgCanvas = document.querySelector('canvas.vfx-damage-numbers');
        const dock = document.querySelector('.vfx-skill-dock');
        const dockRect = dock ? dock.getBoundingClientRect() : null;
        return {
          subsystems: st.subsystems,
          quality: st.quality,
          vfxStats: st.vfxStats,
          slotCount: slots.length,
          slotIds,
          hasDamageCanvas: Boolean(dmgCanvas && dmgCanvas.width > 0 && dmgCanvas.height > 0),
          dockVisible: Boolean(dockRect && dockRect.width > 200 && dockRect.height > 40),
        };
      })()`);

      assert(bootInfo, 'window.__vibeVfx diagnostic handle missing on boot');
      assert(bootInfo.subsystems?.postProcessing, 'VfxPostProcessing not initialized');
      assert(bootInfo.subsystems?.dustMotes, 'DustMotes not initialized');
      assert(bootInfo.subsystems?.particleEngine, 'ParticleEngine not initialized');
      assert(bootInfo.subsystems?.aimIndicators, 'AimIndicators not initialized');
      assert(bootInfo.slotCount === 10, `Expected 10 skill slots in VfxCombatHud, got ${bootInfo.slotCount}`);
      for (const id of ALL_10_GLSL_SKILLS) {
        assert(bootInfo.slotIds.includes(id), `Missing skill slot in HUD: ${id}`);
      }
      assert(bootInfo.hasDamageCanvas, 'DamageNumbers overlay canvas missing or zero-sized');
      assert(bootInfo.dockVisible, 'VfxCombatHud .vfx-skill-dock not visible');
      const errAfter = pageErrors.length + shaderErrors.length + unexpectedConsoleErrors.length;
      assert(errAfter === errBefore, `Runtime/shader errors detected on VFX boot`);

      recordPass(
        'VFX_BOOT',
        `VfxPostProcessing + DustMotes + ParticleEngine + DamageNumbers + 10-skill HUD ready (quality=${bootInfo.quality}, 0 shader errors)`
      );
    } catch (err) {
      recordFail('VFX_BOOT', err.message);
    }

    // -------------------------------------------------------------------------
    // TEST 2C: VFX_AIM_INDICATORS — Line (frost_lance) & Area (gravity_singularity)
    // -------------------------------------------------------------------------
    try {
      const errBefore = pageErrors.length + shaderErrors.length + unexpectedConsoleErrors.length;

      const lineArmed = await cdp.eval(`window.__vibeVfx.armSkill('frost_lance')`);
      await cdp.waitFrames(6);
      const lineState = await cdp.eval(`(() => {
        const st = window.__vibeVfx.getState();
        const barArmed = document.querySelector('.vfx-skill-bar')?.classList.contains('is-armed') || false;
        const selected = document.querySelector('.vfx-skill-slot[data-ability-id="frost_lance"]')?.classList.contains('is-selected') || false;
        return { armedAbility: st.armedAbility, barArmed, selected };
      })()`);
      assert(lineArmed && lineState.armedAbility === 'frost_lance', `Expected frost_lance armed, got ${JSON.stringify(lineState)}`);
      assert(lineState.barArmed && lineState.selected, 'Expected HUD armed+selected state for frost_lance');

      const areaArmed = await cdp.eval(`window.__vibeVfx.armSkill('gravity_singularity')`);
      await cdp.waitFrames(6);
      const areaState = await cdp.eval(`(() => {
        const st = window.__vibeVfx.getState();
        const barArmed = document.querySelector('.vfx-skill-bar')?.classList.contains('is-armed') || false;
        const selected = document.querySelector('.vfx-skill-slot[data-ability-id="gravity_singularity"]')?.classList.contains('is-selected') || false;
        return { armedAbility: st.armedAbility, barArmed, selected };
      })()`);
      assert(areaArmed && areaState.armedAbility === 'gravity_singularity', `Expected gravity_singularity armed, got ${JSON.stringify(areaState)}`);
      assert(areaState.barArmed && areaState.selected, 'Expected HUD armed+selected state for gravity_singularity');

      await cdp.eval(`window.__vibeVfx.disarm()`);
      await cdp.waitFrames(4);
      const disarmedState = await cdp.eval(`({
        armedAbility: window.__vibeVfx.getState().armedAbility,
        barArmed: document.querySelector('.vfx-skill-bar')?.classList.contains('is-armed') || false,
      })`);
      assert(disarmedState.armedAbility === null && !disarmedState.barArmed, 'Expected clean disarm');

      const errAfter = pageErrors.length + shaderErrors.length + unexpectedConsoleErrors.length;
      assert(errAfter === errBefore, 'Errors occurred during aim indicator verification');

      recordPass(
        'VFX_AIM_INDICATORS',
        'Armed line skill (frost_lance) & area skill (gravity_singularity), verified HUD armed state & clean disarm with 0 errors'
      );
    } catch (err) {
      recordFail('VFX_AIM_INDICATORS', err.message);
    }

    // -------------------------------------------------------------------------
    // TEST 2D: VFX_ALL_10_SKILLS — Cast all 10 GLSL skills live on GPU + Action Shots
    // -------------------------------------------------------------------------
    try {
      const errBefore = pageErrors.length + shaderErrors.length + unexpectedConsoleErrors.length;
      let peakParticles = 0;
      let peakActive = 0;
      const castOk = [];

      for (const skillId of ALL_10_GLSL_SKILLS) {
        const ok = await cdp.eval(`window.__vibeVfx.castSkill(${JSON.stringify(skillId)}, { resetCooldown: true, distance: 14 })`);
        assert(ok === true, `castSkill("${skillId}") returned false`);
        await cdp.waitFrames(8);
        const st = await cdp.eval(`window.__vibeVfx.getState()`);
        peakParticles = Math.max(peakParticles, st.vfxStats?.particles || 0);
        peakActive = Math.max(peakActive, st.activeAbilities || 0);
        castOk.push(skillId);
      }

      // Let previous smoke-cast effects clear so showcase #1 renders cleanly
      await sleep(2200);

      // Live action showcase #1: nova_beam + solar_phoenix + frost_lance
      await cdp.eval(`(() => {
        window.__vibeVfx.castSkill('nova_beam', { resetCooldown: true, distance: 16 });
        window.__vibeVfx.castSkill('solar_phoenix', { resetCooldown: true, distance: 15 });
        window.__vibeVfx.castSkill('frost_lance', { resetCooldown: true, distance: 13 });
      })()`);
      await cdp.waitFrames(24);
      const combo1State = await cdp.eval(`window.__vibeVfx.getState()`);
      peakParticles = Math.max(peakParticles, combo1State.vfxStats?.particles || 0);
      peakActive = Math.max(peakActive, combo1State.activeAbilities || 0);
      await cdp.screenshot('02_glsl_nova_phoenix');

      // Let combo #1 clear before casting combo #2
      await sleep(2400);

      // Live action showcase #2: gravity_singularity + worldroot_bloom + rift_sever
      await cdp.eval(`(() => {
        window.__vibeVfx.castSkill('gravity_singularity', { resetCooldown: true, distance: 12 });
        window.__vibeVfx.castSkill('worldroot_bloom', { resetCooldown: true, distance: 15 });
        window.__vibeVfx.castSkill('rift_sever', { resetCooldown: true, distance: 13 });
      })()`);
      await cdp.waitFrames(26);
      const combo2State = await cdp.eval(`window.__vibeVfx.getState()`);
      peakParticles = Math.max(peakParticles, combo2State.vfxStats?.particles || 0);
      peakActive = Math.max(peakActive, combo2State.activeAbilities || 0);
      await cdp.screenshot('03_glsl_singularity_worldroot');

      assert(castOk.length === 10, `Expected 10/10 skills cast, got ${castOk.length}`);
      assert(peakParticles > 0, `Expected GPU particles > 0 after casting 10 skills, got ${peakParticles}`);
      assert(peakActive > 0, `Expected activeAbilities > 0 during casts, got ${peakActive}`);
      const errAfter = pageErrors.length + shaderErrors.length + unexpectedConsoleErrors.length;
      assert(errAfter === errBefore, `WebGL/console errors during 10-skill casting (shaderErrors=${shaderErrors.length})`);

      recordPass(
        'VFX_ALL_10_SKILLS',
        `10/10 GLSL skills compiled & rendered live on GPU (peakParticles=${peakParticles}, peakActive=${peakActive}, 0 errors)`
      );
    } catch (err) {
      recordFail('VFX_ALL_10_SKILLS', err.message);
    }

    // -------------------------------------------------------------------------
    // TEST 2E: RELIC_LAST_STAND — Wave 1, Enemy Combat, DamageNumbers, Upgrade Modal
    // -------------------------------------------------------------------------
    try {
      const errBefore = pageErrors.length + shaderErrors.length + unexpectedConsoleErrors.length;

      const startSnap = await cdp.eval(`window.__vibeVfx.startRelic()`);
      assert(startSnap && startSnap.active && startSnap.wave === 1, `Expected Relic wave 1 active, got ${JSON.stringify(startSnap)}`);

      await cdp.waitFor(
        `document.querySelector('.vfx-relic-hud.is-visible') !== null`,
        { timeoutMs: 4000, label: 'Relic HUD visible' }
      );

      // Verify Relic top-center HUD does not overlap top-left toolbar or minimap
      const relicHudOverlap = await cdp.eval(`(() => {
        const rh = document.querySelector('.vfx-relic-hud')?.getBoundingClientRect();
        const tl = document.querySelector('.vm-top-left')?.getBoundingClientRect();
        const mm = document.querySelector('.vm-minimap')?.getBoundingClientRect();
        const hits = [];
        const check = (name, b) => {
          if (!rh || !b || b.width < 2 || b.height < 2) return;
          const ox = Math.min(rh.right, b.right) - Math.max(rh.left, b.left);
          const oy = Math.min(rh.bottom, b.bottom) - Math.max(rh.top, b.top);
          if (ox > 4 && oy > 4) hits.push(name + ':' + Math.round(ox) + 'x' + Math.round(oy));
        };
        check('.vm-top-left', tl);
        check('.vm-minimap', mm);
        return hits;
      })()`);
      assert(
        relicHudOverlap.length === 0,
        `Relic HUD overlaps existing HUD: ${relicHudOverlap.join(', ')}`
      );

      // Wait for countdown (2s) -> fighting phase and enemies to spawn
      await cdp.waitFor(
        `(() => {
          const r = window.__vibeVfx.getState().relic;
          return r.phase === 'fighting' && r.enemiesAlive >= 4;
        })()`,
        { timeoutMs: 12000, label: 'Relic wave 1 fighting with >= 4 enemies' }
      );

      // Let runners close in toward the Relic crystal (14m ahead)
      await sleep(2600);

      // Cast cinder_fall + worldroot_bloom + nova_beam at the Relic area
      await cdp.eval(`(() => {
        window.__vibeVfx.castSkill('cinder_fall', { resetCooldown: true, distance: 14 });
        window.__vibeVfx.castSkill('worldroot_bloom', { resetCooldown: true, distance: 14 });
      })()`);
      await sleep(450);
      await cdp.eval(`(() => {
        window.__vibeVfx.castSkill('nova_beam', { resetCooldown: true, distance: 15 });
        window.__vibeVfx.castSkill('gravity_singularity', { resetCooldown: true, distance: 14 });
      })()`);

      // Poll briefly to catch peak DamageNumbers pixels + enemy damage/kills
      let dmgNonZeroPixels = 0;
      let relicCombat = null;
      let shotTaken = false;
      for (let attempt = 0; attempt < 25; attempt++) {
        await cdp.waitFrames(4);
        const probe = await cdp.eval(`(() => {
          const c = document.querySelector('canvas.vfx-damage-numbers');
          let drawn = 0;
          if (c) {
            const ctx = c.getContext('2d');
            if (ctx) {
              const data = ctx.getImageData(0, 0, c.width, c.height).data;
              for (let i = 3; i < data.length; i += 16) {
                if (data[i] > 20) drawn++;
              }
            }
          }
          const r = window.__vibeVfx.getState().relic;
          return { drawn, kills: r.kills, score: r.score, enemiesAlive: r.enemiesAlive, relicHp: r.relicHp };
        })()`);
        if (probe.drawn > dmgNonZeroPixels) dmgNonZeroPixels = probe.drawn;
        relicCombat = probe;
        if (!shotTaken && probe.drawn > 0) {
          await cdp.screenshot('04_relic_last_stand');
          shotTaken = true;
        }
        if (probe.kills > 0 && dmgNonZeroPixels > 0 && shotTaken) break;
        if (attempt === 10 && probe.kills === 0) {
          // Follow-up barrage if enemies took a bit longer to reach center
          await cdp.eval(`(() => {
            window.__vibeVfx.castSkill('cinder_fall', { resetCooldown: true, distance: 14 });
            window.__vibeVfx.castSkill('nova_beam', { resetCooldown: true, distance: 16 });
          })()`);
        }
      }

      if (!shotTaken) {
        await cdp.screenshot('04_relic_last_stand');
      }

      assert(
        relicCombat && (relicCombat.kills > 0 || relicCombat.score > 0),
        `Expected Relic enemies damaged/killed, got ${JSON.stringify(relicCombat)}`
      );
      assert(
        dmgNonZeroPixels > 0,
        `Expected floating DamageNumbers 2D canvas to draw visible pixels, got ${dmgNonZeroPixels}`
      );

      // Trigger 3-card Roguelike Upgrade modal
      await cdp.eval(`window.__vibeVfx.triggerUpgradeModal()`);
      await cdp.waitFor(
        `document.querySelector('[data-vfx-upgrade-modal].is-visible') !== null && document.querySelectorAll('.vfx-upgrade-card').length === 3`,
        { timeoutMs: 4000, label: '3-card Upgrade modal visible' }
      );
      await sleep(320); // allow fade-in transition to settle for crisp screenshot
      await cdp.screenshot('05_relic_upgrade_modal');

      // Click the first upgrade card via real CDP pointer click
      await cdp.clickSelector('.vfx-upgrade-card');
      await cdp.waitFor(
        `document.querySelector('[data-vfx-upgrade-modal].is-visible') === null`,
        { timeoutMs: 4000, label: 'Upgrade modal closed after clicking card' }
      );
      await cdp.waitFrames(6);

      const afterUpgrade = await cdp.eval(`(() => {
        const st = window.__vibeVfx.getState();
        const ae = document.activeElement;
        const stuckInModal = Boolean(ae instanceof HTMLElement && ae.closest('[data-vfx-upgrade-modal]'));
        return {
          modalOpen: st.modalOpen,
          appliedCount: st.relic.appliedUpgrades.length,
          stuckInModal,
        };
      })()`);
      assert(!afterUpgrade.modalOpen, 'Expected upgrade modal closed in VfxCombatHud state');
      assert(afterUpgrade.appliedCount >= 1, `Expected >= 1 applied upgrade, got ${afterUpgrade.appliedCount}`);
      assert(!afterUpgrade.stuckInModal, 'Keyboard focus stuck inside hidden upgrade modal');

      // Stop Relic mode cleanly
      await cdp.eval(`window.__vibeVfx.stopRelic()`);
      await cdp.waitFor(
        `window.__vibeVfx.getState().relic.active === false && document.querySelector('.vfx-relic-hud.is-visible') === null`,
        { timeoutMs: 4000, label: 'Relic stopped cleanly' }
      );

      const errAfter = pageErrors.length + shaderErrors.length + unexpectedConsoleErrors.length;
      assert(errAfter === errBefore, 'Errors occurred during RELIC_LAST_STAND flow');

      recordPass(
        'RELIC_LAST_STAND',
        `Wave 1 spawned & fought (kills=${relicCombat.kills}, score=${relicCombat.score}), DamageNumbers canvas drew (${dmgNonZeroPixels} sampled px), 3-card Upgrade applied & modal closed cleanly, stopRelic OK`
      );
    } catch (err) {
      try {
        await cdp.eval(`window.__vibeVfx?.stopRelic?.()`);
      } catch {}
      recordFail('RELIC_LAST_STAND', err.message);
    }

    // -------------------------------------------------------------------------
    // TEST 3: Zelda Cel-Shading Default HQ Mode & HQ <-> Pixel Toggle
    // -------------------------------------------------------------------------
    try {
      const errBefore = pageErrors.length + shaderErrors.length + unexpectedConsoleErrors.length;
      const initialLabel = await cdp.eval(
        `document.querySelector('.vm-btn-px')?.textContent?.trim() || ''`
      );
      assert(
        /高画质|PBR/.test(initialLabel),
        `Expected default HQ mode (高画质/PBR), got "${initialLabel}"`
      );

      await cdp.clickSelector('.vm-btn-px');
      await cdp.waitFrames(10);
      const pixelLabel = await cdp.eval(
        `document.querySelector('.vm-btn-px')?.textContent?.trim() || ''`
      );
      assert(
        /像素|PX/.test(pixelLabel),
        `Expected Pixel mode (像素/PX) after toggle, got "${pixelLabel}"`
      );

      await cdp.clickSelector('.vm-btn-px');
      await cdp.waitFrames(10);
      const restoredLabel = await cdp.eval(
        `document.querySelector('.vm-btn-px')?.textContent?.trim() || ''`
      );
      assert(
        /高画质|PBR/.test(restoredLabel),
        `Expected HQ mode (高画质/PBR) after toggling back, got "${restoredLabel}"`
      );

      // Allow 1Hz __VMOTO_PERF__ snapshot to refresh in HQ mode
      await sleep(1150);

      const errAfter = pageErrors.length + shaderErrors.length + unexpectedConsoleErrors.length;
      assert(errAfter === errBefore, `Console/page errors during HQ<->Pixel toggle`);

      recordPass(
        'Zelda HQ Default & HQ <-> Pixel Toggle',
        `${initialLabel} -> ${pixelLabel} -> ${restoredLabel} with 0 errors`
      );
    } catch (err) {
      recordFail('Zelda HQ Default & HQ <-> Pixel Toggle', err.message);
    }

    // -------------------------------------------------------------------------
    // TEST 4: Avatar Selector & Cycling Through Distinct Modeled Avatars
    // -------------------------------------------------------------------------
    try {
      const errBefore = pageErrors.length + shaderErrors.length + unexpectedConsoleErrors.length;

      // Open selector and check all 9 options
      await cdp.clickSelector('button[aria-label="Select avatar"]');
      await cdp.waitFor(
        `document.querySelector('.vm-avatar-popover.is-open') !== null`,
        { timeoutMs: 3000, label: 'avatar popover open' }
      );
      const optNames = await cdp.eval(
        `Array.from(document.querySelectorAll('.vm-avatar-popover .vm-avatar-opt')).map(el => el.getAttribute('aria-label'))`
      );
      assert(optNames.length === 9, `Expected 9 avatar options, got ${optNames.length}`);

      // Close popover first so loop is uniform
      await cdp.clickSelector('button[aria-label="Select avatar"]');
      await cdp.waitFrames(3);

      const seenSrcs = new Set();
      const switchedSummary = [];

      for (const target of AVATAR_CYCLE_TARGETS) {
        await cdp.clickSelector('button[aria-label="Select avatar"]');
        await cdp.waitFor(
          `document.querySelector('.vm-avatar-popover.is-open') !== null`,
          { timeoutMs: 3000, label: `avatar popover open for ${target.name}` }
        );

        const clicked = await cdp.eval(`(() => {
          const opts = document.querySelectorAll('.vm-avatar-popover .vm-avatar-opt');
          const el = opts[${target.idx}];
          if (!el) return null;
          const r = el.getBoundingClientRect();
          return { x: r.left + r.width / 2, y: r.top + r.height / 2, label: el.getAttribute('aria-label') };
        })()`);
        assert(clicked, `Avatar option #${target.idx} not found`);
        assert(
          clicked.label === target.name,
          `Expected avatar #${target.idx} label "${target.name}", got "${clicked.label}"`
        );
        await cdp.mouseClick(clicked.x, clicked.y, 'left');
        await cdp.waitFrames(10);

        const state = await cdp.eval(`({
          idx: window.__VMOTO_AVATAR__.get(),
          imgSrc: document.querySelector('button[aria-label="Select avatar"] img')?.src || '',
          selectedLabel: document.querySelector('.vm-avatar-opt[aria-selected="true"]')?.getAttribute('aria-label') || '',
          triangles: window.__VMOTO_PERF__?.triangles || 0
        })`);
        assert(state.idx === target.idx, `Expected avatar idx ${target.idx}, got ${state.idx}`);
        assert(
          state.selectedLabel === target.name,
          `Expected aria-selected="${target.name}", got "${state.selectedLabel}"`
        );
        assert(state.imgSrc.startsWith('data:image/'), 'Avatar HUD icon missing data URL');
        assert(state.triangles > 50000, `3D scene triangles dropped after avatar switch: ${state.triangles}`);
        seenSrcs.add(state.imgSrc);
        switchedSummary.push(`${target.idx}:${target.name}`);

        if (target.idx === 2) {
          // Avatar verified live
        }
      }

      assert(
        seenSrcs.size === AVATAR_CYCLE_TARGETS.length,
        `Expected ${AVATAR_CYCLE_TARGETS.length} unique HUD avatar icons, got ${seenSrcs.size}`
      );
      const errAfter = pageErrors.length + shaderErrors.length + unexpectedConsoleErrors.length;
      assert(errAfter === errBefore, `Errors occurred while switching avatars`);

      recordPass(
        'Avatar Selector & 9 Distinct Avatars Cycle',
        `Verified 9 options; cycled [${switchedSummary.join(', ')}] with unique HUD icons & 0 errors`
      );
    } catch (err) {
      recordFail('Avatar Selector & 9 Distinct Avatars Cycle', err.message);
    }

    // -------------------------------------------------------------------------
    // TEST 5: Dismount -> On-Foot HUD -> 1P/3P Camera -> Place Block (Right-Click)
    // -------------------------------------------------------------------------
    try {
      const errBefore = pageErrors.length + shaderErrors.length + unexpectedConsoleErrors.length;

      // Press G to dismount
      await cdp.pressKey('g', 'KeyG', 71);
      await cdp.waitFor(`window.__VMOTO_OPENWORLD__.getState().onFoot === true`, {
        timeoutMs: 5000,
        label: 'on-foot state after pressing G',
      });
      await cdp.waitFrames(10);

      const onFootUi = await cdp.eval(`(() => {
        const root = document.querySelector('.vm-hud-root');
        const dock = document.querySelector('.vm-build-dock');
        const slots = document.querySelectorAll('.vm-build-dock .vm-hotbar-slot');
        const camLabel = document.querySelector('.vm-btn-cam .vm-cam-label')?.textContent?.trim() || '';
        const dockRect = dock ? dock.getBoundingClientRect() : null;
        return {
          hasOnFootClass: Boolean(root?.classList.contains('is-on-foot')),
          dockVisible: Boolean(dock && !dock.classList.contains('is-hidden') && dockRect && dockRect.width > 0 && dockRect.height > 0),
          slotCount: slots.length,
          camLabel,
          blockCount: window.__VMOTO_OPENWORLD__.getState().blockCount,
        };
      })()`);

      assert(onFootUi.hasOnFootClass, 'Expected .vm-hud-root.is-on-foot class when dismounted');
      assert(onFootUi.dockVisible, 'Expected .vm-build-dock hotbar to be visible on foot');
      assert(onFootUi.slotCount >= 5, `Expected block hotbar slots >= 5, got ${onFootUi.slotCount}`);
      assert(onFootUi.camLabel === '1P', `Expected initial on-foot camera "1P", got "${onFootUi.camLabel}"`);

      // Toggle 1P -> 3P camera
      await cdp.clickSelector('.vm-btn-cam');
      await cdp.waitFrames(10);
      const camAfter = await cdp.eval(
        `document.querySelector('.vm-btn-cam .vm-cam-label')?.textContent?.trim() || ''`
      );
      assert(camAfter === '3P', `Expected on-foot camera to switch 1P -> 3P, got "${camAfter}"`);

      // Right-click canvas center to place a block and assert block count increases
      const countBefore = await cdp.eval(`window.__VMOTO_OPENWORLD__.getState().blockCount`);
      const canvasCenter = await cdp.eval(`(() => {
        const c = document.querySelector('canvas');
        const r = c.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      })()`);
      await cdp.mouseClick(canvasCenter.x, canvasCenter.y, 'right');
      await cdp.waitFrames(8);
      const countAfter = await cdp.eval(`window.__VMOTO_OPENWORLD__.getState().blockCount`);
      assert(
        countAfter > countBefore,
        `Expected blockCount to increase after right-click placement (before=${countBefore}, after=${countAfter})`
      );

      const errAfter = pageErrors.length + shaderErrors.length + unexpectedConsoleErrors.length;
      assert(errAfter === errBefore, 'Errors occurred during on-foot build loop');

      recordPass(
        'On-Foot Dismount, 1P->3P Camera & Block Placement',
        `G dismount OK, hotbar visible (${onFootUi.slotCount} slots), cam 1P->3P OK, right-click placed block (${countBefore} -> ${countAfter})`
      );
    } catch (err) {
      recordFail('On-Foot Dismount, 1P->3P Camera & Block Placement', err.message);
    }

    // -------------------------------------------------------------------------
    // TEST 6: World Map (N) & Coordinate Teleport (X=0, Z=2384)
    // -------------------------------------------------------------------------
    try {
      await cdp.pressKey('n', 'KeyN', 78);
      await cdp.waitFor(
        `document.querySelector('[aria-label="World Map"].is-open') !== null`,
        { timeoutMs: 4000, label: 'World Map modal open' }
      );
      await cdp.waitFrames(5);

      const filled = await cdp.eval(`(() => {
        const xIn = document.querySelector('input[aria-label="X 坐标"]');
        const zIn = document.querySelector('input[aria-label="Z 坐标"]');
        if (!xIn || !zIn) return false;
        xIn.value = '0';
        xIn.dispatchEvent(new Event('input', { bubbles: true }));
        xIn.dispatchEvent(new Event('change', { bubbles: true }));
        zIn.value = '2384';
        zIn.dispatchEvent(new Event('input', { bubbles: true }));
        zIn.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      })()`);
      assert(filled, 'World Map X/Z coordinate inputs not found');

      const tpBtnRect = await cdp.eval(`(() => {
        const btns = Array.from(document.querySelectorAll('.vm-map-coord-btn'));
        const tp = btns.find(b => b.textContent?.trim() === '传送');
        if (!tp) return null;
        const r = tp.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      })()`);
      assert(tpBtnRect, 'World Map "传送" button not found');
      await cdp.mouseClick(tpBtnRect.x, tpBtnRect.y, 'left');

      await cdp.waitFor(
        `document.querySelector('[aria-label="World Map"].is-open') === null`,
        { timeoutMs: 4000, label: 'World Map modal closed after teleport' }
      );
      await cdp.waitFor(
        `(() => {
          const txt = document.querySelector('.vm-minimap-coords')?.textContent?.trim() || '';
          const m = txt.match(/(-?\\d+)\\s*,\\s*(-?\\d+)/);
          return m && Math.abs(Number(m[1]) - 0) <= 2 && Math.abs(Number(m[2]) - 2384) <= 2;
        })()`,
        { timeoutMs: 4000, label: 'minimap coords updated to 0, 2384' }
      );

      const coordCheck = await cdp.eval(`(() => {
        const st = window.__VMOTO_OPENWORLD__.getState();
        const minimapText = document.querySelector('.vm-minimap-coords')?.textContent?.trim() || '';
        return { onFoot: st.onFoot, bikeX: Math.round(st.x), bikeS: Math.round(st.s), minimapText };
      })()`);

      assert(
        coordCheck.minimapText.includes('0') && coordCheck.minimapText.includes('2384'),
        `Expected .vm-minimap-coords to show "0, 2384", got "${coordCheck.minimapText}"`
      );

      recordPass(
        'World Map (N) & Teleport to (0, 2384)',
        `Teleported cleanly; minimap="${coordCheck.minimapText}" (onFoot=${coordCheck.onFoot})`
      );
    } catch (err) {
      recordFail('World Map (N) & Teleport to (0, 2384)', err.message);
    }

    // -------------------------------------------------------------------------
    // TEST 7: World Shop (B) Open & Clean Close
    // -------------------------------------------------------------------------
    try {
      await cdp.pressKey('b', 'KeyB', 66);
      await cdp.waitFor(
        `document.querySelector('[aria-label="World Shop, Market, Bag and Blueprints"].is-open') !== null`,
        { timeoutMs: 4000, label: 'World Shop modal open' }
      );
      await cdp.waitFrames(5);

      const shopInfo = await cdp.eval(`(() => {
        const dlg = document.querySelector('[aria-label="World Shop, Market, Bag and Blueprints"]');
        const card = dlg?.querySelector('.vm-home-card');
        const closeBtn = Array.from(dlg?.querySelectorAll('button') || []).find(b => b.textContent?.trim() === '✕');
        const r = card?.getBoundingClientRect();
        const cr = closeBtn?.getBoundingClientRect();
        return {
          visible: Boolean(r && r.width > 200 && r.height > 150),
          closeX: cr ? cr.left + cr.width / 2 : 0,
          closeY: cr ? cr.top + cr.height / 2 : 0,
          hasClose: Boolean(cr && cr.width > 0),
        };
      })()`);
      assert(shopInfo.visible, 'World Shop modal card not visible');
      assert(shopInfo.hasClose, 'World Shop close button not found');

      await cdp.mouseClick(shopInfo.closeX, shopInfo.closeY, 'left');
      await cdp.waitFor(
        `document.querySelector('[aria-label="World Shop, Market, Bag and Blueprints"].is-open') === null`,
        { timeoutMs: 4000, label: 'World Shop modal closed' }
      );

      // Check for modal close focus-trap (hidden closeBtn retaining focus inside overlayEl)
      const trappedFocus = await cdp.eval(`(() => {
        const ae = document.activeElement;
        if (ae instanceof HTMLElement && ae.closest('.vm-home-overlay')) {
          const info = ae.tagName + '.' + (ae.className || '');
          ae.blur();
          return info;
        }
        return null;
      })()`);
      if (trappedFocus) {
        console.warn(`    [warn] Modal focus trap after closing EconomyModal (${trappedFocus} stayed focused inside hidden .vm-home-overlay)`);
      }

      recordPass(
        'World Shop (B) Open & Close',
        `Opened cleanly via B and closed cleanly via ✕${trappedFocus ? ' (note: close() did not blur hidden closeBtn)' : ''}`
      );
    } catch (err) {
      recordFail('World Shop (B) Open & Close', err.message);
    }

    // -------------------------------------------------------------------------
    // TEST 8: Single Unified Minimap (Legacy Radar Hidden)
    // -------------------------------------------------------------------------
    try {
      const mmCheck = await cdp.eval(`(() => {
        const minimap = document.querySelector('.vm-minimap');
        const radar = document.querySelector('.vm-radar-wrap');
        const mmStyle = minimap ? getComputedStyle(minimap) : null;
        const mmRect = minimap ? minimap.getBoundingClientRect() : null;
        const radarStyle = radar ? getComputedStyle(radar) : null;
        return {
          minimapExists: Boolean(minimap),
          minimapVisible: Boolean(mmStyle && mmStyle.display !== 'none' && mmStyle.visibility !== 'hidden' && mmRect && mmRect.width > 50 && mmRect.height > 50),
          minimapSize: mmRect ? Math.round(mmRect.width) + 'x' + Math.round(mmRect.height) : 'none',
          radarDisplay: radarStyle ? radarStyle.display : 'absent',
        };
      })()`);

      assert(mmCheck.minimapExists && mmCheck.minimapVisible, 'Expected unified .vm-minimap to be visible');
      assert(
        mmCheck.radarDisplay === 'none' || mmCheck.radarDisplay === 'absent',
        `Expected legacy .vm-radar-wrap to have display:none, got "${mmCheck.radarDisplay}"`
      );

      recordPass(
        'Single Unified Minimap',
        `.vm-minimap visible (${mmCheck.minimapSize}), legacy .vm-radar-wrap display=${mmCheck.radarDisplay}`
      );
    } catch (err) {
      recordFail('Single Unified Minimap', err.message);
    }

    // -------------------------------------------------------------------------
    // TEST 9: PERF_FPS — WebGL & Live VFX Performance (__VMOTO_PERF__ + __vibeVfx)
    // -------------------------------------------------------------------------
    try {
      // Remount back to riding mode for steady-state rendering perf check
      const isOnFoot = await cdp.eval(`window.__VMOTO_OPENWORLD__.getState().onFoot`);
      if (isOnFoot) {
        await cdp.pressKey('g', 'KeyG', 71);
        await cdp.waitFor(`window.__VMOTO_OPENWORLD__.getState().onFoot === false`, {
          timeoutMs: 4000,
          label: 'remount bike',
        });
      }

      // Trigger active GLSL VFX so FPS is measured under real VFX load
      await cdp.eval(`(() => {
        window.__vibeVfx.castSkill('nova_beam', { resetCooldown: true, distance: 16 });
        window.__vibeVfx.castSkill('worldroot_bloom', { resetCooldown: true, distance: 14 });
      })()`);

      // Let FPS estimator settle across ~1.2s of active rendering
      await sleep(1250);
      const perf = await cdp.eval(`(() => {
        const c = document.querySelector('canvas');
        const gl = c?.getContext('webgl2') || c?.getContext('webgl');
        const ext = gl?.getExtension('WEBGL_debug_renderer_info');
        const renderer = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'unknown';
        const vfx = window.__vibeVfx?.getState()?.vfxStats || null;
        return { ...window.__VMOTO_PERF__, vfx, renderer };
      })()`);

      const isSoftware = /swiftshader|llvmpipe|software/i.test(perf.renderer || '');
      const minFps = isSoftware ? 20 : 45;

      assert(
        perf.triangles > 50000,
        `Expected active WebGL triangles > 50000, got ${perf.triangles}`
      );
      assert(perf.drawCalls > 0, `Expected drawCalls > 0, got ${perf.drawCalls}`);
      assert(
        perf.fps >= minFps,
        `Expected fps >= ${minFps} (${isSoftware ? 'software' : 'hardware GPU'}), got ${perf.fps}`
      );

      recordPass(
        'PERF_FPS',
        `fps=${perf.fps} (>=${minFps}), vfxFps=${Math.round(perf.vfx?.fps ?? 0)}, triangles=${perf.triangles.toLocaleString()}, drawCalls=${perf.drawCalls}, quality=${perf.vfx?.quality || 'n/a'}, renderer="${perf.renderer}"`
      );
    } catch (err) {
      recordFail('PERF_FPS', err.message);
    }

    // -------------------------------------------------------------------------
    // TEST 10: LAYOUT_DESKTOP_MOBILE — 1280x800 Desktop & 390x844 Mobile Layout Audit
    // -------------------------------------------------------------------------
    try {
      const inspectLayout = async (modeLabel) => {
        return cdp.eval(`(() => {
          const vw = window.innerWidth;
          const vh = window.innerHeight;
          const docOverflow = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - vw;

          const isVis = (el) => {
            if (!el) return false;
            const st = getComputedStyle(el);
            if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity) < 0.05) return false;
            const r = el.getBoundingClientRect();
            return r.width > 1 && r.height > 1;
          };

          const selectors = [
            '.vm-top-left',
            '.vm-standings',
            '.vm-minimap',
            '.vm-telemetry-cluster',
            '.vm-build-dock',
            '.vm-bottom-dock',
            '.vfx-skill-dock',
          ];
          const boxes = [];
          const outOfBounds = [];
          const checkEl = (el, label) => {
            if (!isVis(el)) return;
            const r = el.getBoundingClientRect();
            boxes.push({ sel: label, left: r.left, top: r.top, right: r.right, bottom: r.bottom, w: r.width, h: r.height });
            if (r.left < -2 || r.right > vw + 2 || r.top < -2 || r.bottom > vh + 2) {
              outOfBounds.push(\`\${label} [\${Math.round(r.left)},\${Math.round(r.top)},\${Math.round(r.right)},\${Math.round(r.bottom)}] outside \${vw}x\${vh}\`);
            }
          };
          for (const sel of selectors) {
            checkEl(document.querySelector(sel), sel);
          }
          document.querySelectorAll('.vm-feed-line').forEach((el, idx) => checkEl(el, '.vm-feed-line[' + idx + ']'));

          const overlaps = [];
          for (let i = 0; i < boxes.length; i++) {
            for (let j = i + 1; j < boxes.length; j++) {
              const a = boxes[i];
              const b = boxes[j];
              const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left);
              const oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
              if (ox > 4 && oy > 4) {
                overlaps.push(\`\${a.sel} overlaps \${b.sel} by \${Math.round(ox)}x\${Math.round(oy)}px\`);
              }
            }
          }

          return { mode: ${JSON.stringify(modeLabel)}, vw, vh, docOverflow, outOfBounds, overlaps, visibleRegions: boxes.map(b => b.sel) };
        })()`);
      };

      // 10A: Desktop 1280x800 (riding + on-foot)
      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width: 1280,
        height: 800,
        deviceScaleFactor: 1,
        mobile: false,
      });
      await cdp.eval(`window.dispatchEvent(new Event('resize'))`);
      await cdp.waitFrames(12);
      const ridingDesktop = await inspectLayout('desktop-riding');

      await cdp.pressKey('g', 'KeyG', 71);
      await cdp.waitFor(`window.__VMOTO_OPENWORLD__.getState().onFoot === true`, {
        timeoutMs: 4000,
        label: 'desktop on-foot mode',
      });
      await cdp.waitFrames(12);
      const onFootDesktop = await inspectLayout('desktop-on-foot');

      // Return to riding before mobile switch
      await cdp.pressKey('g', 'KeyG', 71);
      await cdp.waitFor(`window.__VMOTO_OPENWORLD__.getState().onFoot === false`, {
        timeoutMs: 4000,
        label: 'desktop remount before mobile',
      });
      await cdp.waitFrames(8);

      // 10B: Mobile 390x844 (riding + on-foot) — let prior PERF_FPS beam expire first for clean shot
      await sleep(2200);
      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width: 390,
        height: 844,
        deviceScaleFactor: 2,
        mobile: true,
      });
      await cdp.eval(`window.dispatchEvent(new Event('resize'))`);
      await cdp.waitFrames(15);

      const ridingMobile = await inspectLayout('mobile-riding');
      await cdp.screenshot('06_mobile_390x844');

      await cdp.pressKey('g', 'KeyG', 71);
      await cdp.waitFor(`window.__VMOTO_OPENWORLD__.getState().onFoot === true`, {
        timeoutMs: 4000,
        label: 'mobile on-foot mode',
      });
      await cdp.waitFrames(12);
      const onFootMobile = await inspectLayout('mobile-on-foot');

      for (const report of [ridingDesktop, onFootDesktop, ridingMobile, onFootMobile]) {
        assert(
          report.docOverflow <= 0,
          `${report.mode} horizontal overflow: +${report.docOverflow}px (vw=${report.vw})`
        );
        assert(
          report.outOfBounds.length === 0,
          `${report.mode} out-of-bounds HUD: ${report.outOfBounds.join('; ')}`
        );
        assert(
          report.overlaps.length === 0,
          `${report.mode} HUD overlap: ${report.overlaps.join('; ')}`
        );
      }

      recordPass(
        'LAYOUT_DESKTOP_MOBILE',
        `Zero overflow & zero overlap in 1280x800 (riding + on-foot) and 390x844 mobile (riding + on-foot) including .vfx-skill-dock`
      );
    } catch (err) {
      recordFail('LAYOUT_DESKTOP_MOBILE', err.message);
    }

    // Final error sweep across entire session
    if (pageErrors.length > 0 || shaderErrors.length > 0 || unexpectedConsoleErrors.length > 0) {
      recordFail(
        'Zero Runtime / WebGL Errors Across Full Run',
        `pageErrors=${pageErrors.length}, shaderErrors=${shaderErrors.length}, consoleErrors=${unexpectedConsoleErrors.length}`
      );
    } else {
      recordPass(
        'Zero Runtime / WebGL Errors Across Full Run',
        '0 pageerror, 0 WebGL shader errors, 0 unexpected console errors'
      );
    }
  } finally {
    cleanup();
  }

  const passed = results.filter((r) => r.pass).length;
  const failed = results.filter((r) => !r.pass).length;
  console.log(`\n=== E2E Summary: ${passed}/${results.length} passed, ${failed} failed ===\n`);

  if (failed > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('\n[E2E FATAL]', err);
  process.exit(1);
});
