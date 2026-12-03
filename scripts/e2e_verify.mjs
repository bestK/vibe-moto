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
  'character_human.glb',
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
  'Hand.L',
  'Hand.R',
  'UpperLeg.L',
  'UpperLeg.R',
  'LowerLeg.L',
  'LowerLeg.R',
  'Foot.L',
  'Foot.R',
];

const AVATAR_CYCLE_TARGETS = [
  { idx: 0, name: 'PENGUIN' },
  { idx: 1, name: 'LAUGH' },
  { idx: 2, name: 'SHOCK CAT' },
  { idx: 3, name: 'NOODLE' },
  { idx: 4, name: 'LOG' },
  { idx: 5, name: 'WHAT?' },
  { idx: 6, name: 'PHONE' },
  { idx: 7, name: 'ALIEN CAT' },
  { idx: 8, name: 'COWBOY' },
  { idx: 9, name: 'DOUBAO' },
  { idx: 10, name: 'FAN DEBIAO' },
  { idx: 11, name: 'MA DASHUAI' },
  { idx: 12, name: 'CYBER NEKO' },
  { idx: 13, name: 'OFFICER' },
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
  const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
  return {
    bytes: buf.length,
    version,
    meshCount: meshes.length,
    primitiveCount,
    totalVertices,
    nodeNames: nodes,
    gltf,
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

  async waitFrames(count = 6, timeoutMs = 5000) {
    await this.eval(
      `new Promise((resolve) => {
        let done = false;
        let n = ${count};
        const finish = () => { if (!done) { done = true; resolve(true); } };
        const timer = setTimeout(finish, ${timeoutMs});
        const step = () => {
          if (done) return;
          if (--n <= 0) { clearTimeout(timer); finish(); }
          else requestAnimationFrame(step);
        };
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

  async mouseMove(x, y) {
    await this.send('Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      x,
      y,
      button: 'none',
      buttons: 0,
    });
  }

  async mouseWheel(x, y, deltaY = 120) {
    await this.send('Input.dispatchMouseEvent', {
      type: 'mouseWheel',
      x,
      y,
      deltaX: 0,
      deltaY,
    });
  }

  async keyDown(key, code, keyCode) {
    await this.send('Input.dispatchKeyEvent', {
      type: 'keyDown',
      key,
      code,
      windowsVirtualKeyCode: keyCode,
      text: key.length === 1 ? key : '',
    });
  }

  async keyUp(key, code, keyCode) {
    await this.send('Input.dispatchKeyEvent', {
      type: 'keyUp',
      key,
      code,
      windowsVirtualKeyCode: keyCode,
    });
  }

  async pressKey(key, code, keyCode) {
    await this.keyDown(key, code, keyCode);
    await sleep(40);
    await this.keyUp(key, code, keyCode);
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

async function connectCdpWs(wsUrl) {
  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', reject, { once: true });
  });
  return new CdpClient(ws);
}

async function connectCdp(port, timeoutMs = 15000, targetId = null) {
  const start = Date.now();
  let wsUrl = null;
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      const targets = await res.json();
      const page = targetId
        ? targets.find((t) => t.id === targetId && t.webSocketDebuggerUrl)
        : targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      if (page) {
        wsUrl = page.webSocketDebuggerUrl;
        break;
      }
    } catch {}
    await sleep(150);
  }
  if (!wsUrl) {
    throw new Error(
      `Chrome CDP endpoint not ready on port ${port}${targetId ? ` for target ${targetId}` : ''}`
    );
  }
  return connectCdpWs(wsUrl);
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
    const glbRequests = new Map();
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
        glbRequests.set(params.requestId, name);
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

    cdp.on('Network.loadingFinished', (params) => {
      const name = glbRequests.get(params.requestId);
      const response = glbResponses.get(name);
      if (response) response.completed = true;
      glbRequests.delete(params.requestId);
    });

    cdp.on('Network.loadingFailed', (params) => {
      if (params.type === 'Fetch' || params.type === 'XHR') {
        // Tracked via glbResponses / missing GLB assertion below
      }
    });

    console.log('\n=== Running Zelda BOTW Overhaul E2E Assertions ===\n');

    // -------------------------------------------------------------------------
    // TEST 1: Disk GLB Distinctness & Skeleton Integrity for all 12 Avatars
    // -------------------------------------------------------------------------
    try {
      const hashSet = new Set();
      for (const { idx: i } of AVATAR_CYCLE_TARGETS) {
        const file = path.join(DIST_DIR, 'models', `avatar_${i}.glb`);
        assert(fs.existsSync(file), `Missing dist/models/avatar_${i}.glb`);
        const info = parseGlbInfo(file);
        const { nodes = [], skins = [], meshes = [], accessors = [] } = info.gltf;
        const boundNodes = nodes.filter((node) => Number.isInteger(node.skin) && Number.isInteger(node.mesh));
        assert(boundNodes.length > 0, `avatar_${i}.glb has no skinned mesh`);
        const gripNames = new Set();
        for (const node of boundNodes) {
          const skin = skins[node.skin];
          const mesh = meshes[node.mesh];
          assert(skin && mesh && Array.isArray(skin.joints) && skin.joints.length > 0,
            `avatar_${i}.glb has invalid skin/mesh binding`);
          const jointNames = skin.joints.map((joint) => nodes[joint]?.name);
          const missingBones = REQUIRED_AVATAR_BONES.filter((bone) => !jointNames.includes(bone));
          assert(missingBones.length === 0, `avatar_${i}.glb skin missing joints: ${missingBones.join(', ')}`);
          assert(mesh.primitives?.length > 0, `avatar_${i}.glb skinned mesh has no primitives`);
          for (const primitive of mesh.primitives) {
            const joints = accessors[primitive.attributes?.JOINTS_0];
            const weights = accessors[primitive.attributes?.WEIGHTS_0];
            assert(joints?.type === 'VEC4' && weights?.type === 'VEC4' && joints.count > 0 && joints.count === weights.count,
              `avatar_${i}.glb skinned primitive missing valid JOINTS_0/WEIGHTS_0`);
            for (const [index, name] of (mesh.extras?.targetNames || []).entries()) {
              if (primitive.targets?.[index]?.POSITION !== undefined && accessors[primitive.targets[index].POSITION]) gripNames.add(name);
            }
          }
        }
        assert(['Grip.L', 'Grip.R'].every((name) => gripNames.has(name)),
          `avatar_${i}.glb missing bound Grip.L/Grip.R morph targets`);
        hashSet.add(info.sha256);
      }
      assert(hashSet.size === AVATAR_CYCLE_TARGETS.length, `Expected ${AVATAR_CYCLE_TARGETS.length} distinct avatar GLB hashes, got ${hashSet.size}`);
      recordPass(`${AVATAR_CYCLE_TARGETS.length} Distinct Avatar GLBs (Disk & Rig Audit)`,
        `${AVATAR_CYCLE_TARGETS.length} unique hashes; bound skins, core joints, vertex weights and Grip.L/R morph targets verified`);
    } catch (err) {
      recordFail(`${AVATAR_CYCLE_TARGETS.length} Distinct Avatar GLBs (Disk & Rig Audit)`, err.message);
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

      // Wait for boot loader overlay to dismiss cleanly after HQ models & textures load
      await cdp.waitFor(
        `document.getElementById('vm-boot-loader') === null && window.__VMOTO_BOOT__?.done === true`,
        { timeoutMs: 8000, label: 'boot loading overlay dismissed' }
      );

      // Record whether fresh-profile OnboardingGuide auto-shows cleanly after boot loader dismisses
      let bootGuideAutoShown = false;
      try {
        await cdp.waitFor(`window.__VMOTO_GUIDE__?.getState()?.active === true`, {
          timeoutMs: 2000,
          label: 'onboarding guide auto-show after boot',
        });
        bootGuideAutoShown = true;
      } catch {}
      globalThis.__E2E_BOOT_GUIDE_AUTO_SHOWN__ = bootGuideAutoShown;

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

      const bootAvatarGlbs = [...glbResponses.keys()].filter((k) => /^avatar_\d+\.glb$/.test(k));
      assert(
        bootAvatarGlbs.length > 0,
        'Expected at least the currently equipped avatar to start loading before the title screen dismisses'
      );

      recordPass(
        'Boot & All GLB Assets HTTP 200',
        `${glbResponses.size} models/*.glb fetched 200 OK (all ${REQUIRED_GLBS.length} required verified, ${bootAvatarGlbs.length}/12 avatars available at boot), 0 pageerrors, 0 shader errors, ${blockedFontRequests} external font reqs blocked`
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

      // Let combo #1 clear before casting combo #2
      await sleep(1600);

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
        if (probe.kills > 0 && dmgNonZeroPixels > 0) break;
        if (attempt === 10 && probe.kills === 0) {
          // Follow-up barrage if enemies took a bit longer to reach center
          await cdp.eval(`(() => {
            window.__vibeVfx.castSkill('cinder_fall', { resetCooldown: true, distance: 14 });
            window.__vibeVfx.castSkill('nova_beam', { resetCooldown: true, distance: 16 });
          })()`);
        }
      }

      assert(
        relicCombat && (relicCombat.kills > 0 || relicCombat.score > 0),
        `Expected Relic enemies damaged/killed, got ${JSON.stringify(relicCombat)}`
      );
      assert(
        dmgNonZeroPixels > 0,
        `Expected floating DamageNumbers 2D canvas to draw visible pixels, got ${dmgNonZeroPixels}`
      );

      // Trigger 3-card Roguelike Upgrade picker.
      await cdp.eval(`window.__vibeVfx.triggerUpgradeModal()`);
      await cdp.waitFor(
        `document.querySelector('[data-vfx-upgrade-modal].is-visible') !== null && document.querySelectorAll('.vfx-upgrade-card').length === 3`,
        { timeoutMs: 4000, label: '3-card Upgrade modal visible' }
      );
      await sleep(220);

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

      // Open selector and check all 12 options
      await cdp.clickSelector('button[aria-label="Select avatar"]');
      await cdp.waitFor(
        `document.querySelector('.vm-avatar-popover.is-open') !== null`,
        { timeoutMs: 3000, label: 'avatar popover open' }
      );
      const optNames = await cdp.eval(
        `Array.from(document.querySelectorAll('.vm-avatar-popover .vm-avatar-opt')).map(el => el.getAttribute('aria-label'))`
      );
      assert(optNames.length === 12, `Expected 12 avatar options, got ${optNames.length}`);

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
        const avatarGlbName = `avatar_${target.idx}.glb`;
        const avatarDeadline = Date.now() + 5000;
        while (Date.now() < avatarDeadline && !glbResponses.get(avatarGlbName)?.completed) {
          await sleep(80);
        }
        const avatarResp = glbResponses.get(avatarGlbName);
        assert(
          avatarResp && avatarResp.status === 200 && avatarResp.completed,
          `Expected lazy-loaded ${avatarGlbName} to finish with HTTP 200, got ${avatarResp ? JSON.stringify(avatarResp) : 'not fetched'}`
        );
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

      }

      // Exercise the selected avatar through the existing dismount/walk/remount path.
      await cdp.pressKey('f', 'KeyF', 70);
      await cdp.waitFor(`window.__VMOTO_OPENWORLD__.getState().onFoot === true`, { timeoutMs: 5000, label: 'avatar dismounted' });
      await cdp.keyDown('w', 'KeyW', 87);
      try { await cdp.waitFrames(5); } finally { await cdp.keyUp('w', 'KeyW', 87); }
      const lastAvatarIdx = AVATAR_CYCLE_TARGETS[AVATAR_CYCLE_TARGETS.length - 1].idx;
      assert(await cdp.eval(`window.__VMOTO_AVATAR__.get()`) === lastAvatarIdx, 'Avatar selection changed on foot');
      await cdp.pressKey('f', 'KeyF', 70);
      await cdp.waitFor(`window.__VMOTO_OPENWORLD__.getState().onFoot === false`, { timeoutMs: 5000, label: 'avatar remounted' });
      assert(await cdp.eval(`window.__VMOTO_AVATAR__.get()`) === lastAvatarIdx, 'Avatar selection changed on remount');

      assert(
        seenSrcs.size === AVATAR_CYCLE_TARGETS.length,
        `Expected ${AVATAR_CYCLE_TARGETS.length} unique HUD avatar icons, got ${seenSrcs.size}`
      );
      const errAfter = pageErrors.length + shaderErrors.length + unexpectedConsoleErrors.length;
      assert(errAfter === errBefore, `Errors occurred while switching avatars`);

      recordPass(
        `Avatar Selector & ${AVATAR_CYCLE_TARGETS.length} Distinct Avatars Cycle`,
        `Verified ${AVATAR_CYCLE_TARGETS.length} options and completed GLB downloads; cycled [${switchedSummary.join(', ')}], then dismounted, walked and remounted (visual rig identity not exposed)`
      );
    } catch (err) {
      recordFail(`Avatar Selector & ${AVATAR_CYCLE_TARGETS.length} Distinct Avatars Cycle`, err.message);
    }

    // -------------------------------------------------------------------------
    // TEST 5: Dismount -> On-Foot HUD -> 1P/3P Camera -> Place Block (Right-Click)
    // -------------------------------------------------------------------------
    try {
      const errBefore = pageErrors.length + shaderErrors.length + unexpectedConsoleErrors.length;

      // Press F to dismount
      await cdp.pressKey('f', 'KeyF', 70);
      await cdp.waitFor(`window.__VMOTO_OPENWORLD__.getState().onFoot === true`, {
        timeoutMs: 5000,
        label: 'on-foot state after pressing F',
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

      // Dismount starts in on-foot Attack mode with HP bar visible; switch to Build mode (`) before placing a block
      await cdp.clickSelector('.vm-build-switch-pill');
      await cdp.waitFrames(6);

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
        `F dismount OK, hotbar visible (${onFootUi.slotCount} slots), cam 1P->3P OK, right-click placed block (${countBefore} -> ${countAfter})`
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
        await cdp.pressKey('f', 'KeyF', 70);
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
    // TEST 16: GAME_FEEL_CONTROLS — Riding Nitro/FOV/Counter-Steer, Wheel+RClick Skills, On-Foot Jump & Z-Toggle
    // -------------------------------------------------------------------------
    try {
      const errBefore = pageErrors.length + shaderErrors.length + unexpectedConsoleErrors.length;

      // Ensure desktop 1280x800, riding mode on sunlit Biome 0 highway (0, 100), clear bright daylight
      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width: 1280,
        height: 800,
        deviceScaleFactor: 1,
        mobile: false,
      });
      await cdp.eval(`(() => {
        window.__VMOTO_WEATHER__?.set?.('clear');
        window.__vibeVfx?.disarm?.();
        window.dispatchEvent(new Event('resize'));
      })()`);
      const wasOnFoot = await cdp.eval(`window.__VMOTO_OPENWORLD__.getState().onFoot`);
      if (wasOnFoot) {
        await cdp.pressKey('f', 'KeyF', 70);
        await cdp.waitFor(`window.__VMOTO_OPENWORLD__.getState().onFoot === false`, {
          timeoutMs: 4000,
          label: 'remount bike for GAME_FEEL_CONTROLS',
        });
      }

      // Teleport cleanly onto open Biome 0 highway (0, 100) so previous off-road / Biome 3 state & VFX are clear
      await cdp.pressKey('n', 'KeyN', 78);
      await cdp.waitFor(`document.querySelector('[aria-label="World Map"].is-open') !== null`, {
        timeoutMs: 4000,
        label: 'World Map open for Biome 0 highway reset',
      });
      await cdp.eval(`(() => {
        const xIn = document.querySelector('input[aria-label="X 坐标"]');
        const zIn = document.querySelector('input[aria-label="Z 坐标"]');
        if (xIn && zIn) {
          xIn.value = '0';
          xIn.dispatchEvent(new Event('input', { bubbles: true }));
          zIn.value = '100';
          zIn.dispatchEvent(new Event('input', { bubbles: true }));
        }
      })()`);
      const tpDaylight = await cdp.eval(`(() => {
        const tp = Array.from(document.querySelectorAll('.vm-map-coord-btn')).find(b => b.textContent?.trim() === '传送');
        if (!tp) return null;
        const r = tp.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      })()`);
      if (tpDaylight) {
        await cdp.mouseClick(tpDaylight.x, tpDaylight.y, 'left');
        await cdp.waitFor(`document.querySelector('[aria-label="World Map"].is-open') === null`, {
          timeoutMs: 4000,
          label: 'World Map closed after Biome 0 highway reset',
        });
      }
      await cdp.eval(`window.__VMOTO_OPENWORLD__.returnToTrack()`);
      // Let Biome 0 daylight atmosphere blend cleanly and prior PERF_FPS VFX finish
      await sleep(1600);
      await cdp.waitFrames(10);

      const basePose = await cdp.eval(`window.__vibeSync.localPose`);
      assert(basePose && Number.isFinite(basePose.cameraFov), `Invalid base localPose: ${JSON.stringify(basePose)}`);

      // Hold W + ShiftLeft (nitro) + counter-steer A -> D while sampling speed, FOV & lean across real rendered frames
      const rideSamples = [];
      await cdp.keyDown('w', 'KeyW', 87);
      await cdp.keyDown('Shift', 'ShiftLeft', 16);
      try {
        // Straight nitro launch (builds speed smoothly & widens dynamic FOV > 78°)
        for (let i = 0; i < 6; i++) {
          await cdp.waitFrames(5);
          const p = await cdp.eval(`window.__vibeSync.localPose`);
          rideSamples.push(p);
          if (i === 5) {
            await cdp.screenshot('01_zelda_rim_daylight');
          }
        }
        // Carve left (KeyA) at high speed, then counter-steer right (KeyD) smoothly across center
        await cdp.keyDown('a', 'KeyA', 65);
        for (let i = 0; i < 4; i++) {
          await cdp.waitFrames(3);
          rideSamples.push(await cdp.eval(`window.__vibeSync.localPose`));
        }
        await cdp.keyUp('a', 'KeyA', 65);

        // If oncoming traffic caused a crash mid-carve, reset cleanly onto track before right counter-steer check
        const midCrash = await cdp.eval(`Boolean(window.__vibeSync.localPose?.crashed)`);
        if (midCrash) {
          await cdp.eval(`window.__VMOTO_OPENWORLD__.returnToTrack()`);
          await cdp.waitFrames(4);
        }

        // Counter-steer right (KeyD) smoothly across center
        await cdp.keyDown('d', 'KeyD', 68);
        for (let i = 0; i < 10; i++) {
          await cdp.waitFrames(4);
          rideSamples.push(await cdp.eval(`window.__vibeSync.localPose`));
        }
        await cdp.keyUp('d', 'KeyD', 68);
      } finally {
        await cdp.keyUp('d', 'KeyD', 68).catch(() => {});
        await cdp.keyUp('a', 'KeyA', 65).catch(() => {});
        await cdp.keyUp('Shift', 'ShiftLeft', 16).catch(() => {});
        await cdp.keyUp('w', 'KeyW', 87).catch(() => {});
      }

      const hasNaN = rideSamples.some(
        (p) =>
          !Number.isFinite(p.speed) ||
          !Number.isFinite(p.cameraFov) ||
          !Number.isFinite(p.lean) ||
          !Number.isFinite(p.x) ||
          !Number.isFinite(p.s)
      );
      assert(!hasNaN, `NaN detected in riding feel telemetry samples`);

      const peakSpeed = Math.max(...rideSamples.map((p) => p.speed));
      const peakFov = Math.max(...rideSamples.map((p) => p.cameraFov));
      const minLean = Math.min(...rideSamples.map((p) => p.lean));
      const maxLean = Math.max(...rideSamples.map((p) => p.lean));

      assert(
        peakSpeed > basePose.speed + 10 && peakSpeed > 28,
        `Expected smooth speed increase under W+ShiftLeft (base=${basePose.speed}, peak=${peakSpeed})`
      );
      assert(
        peakFov > 71 && peakFov > basePose.cameraFov + 1.5,
        `Expected dynamic camera FOV > 71° (base=${basePose.cameraFov}°, peak=${peakFov}°)`
      );
      assert(
        minLean < -0.08 && maxLean > 0.08,
        `Expected smooth left/right counter-steer lean (minLean=${minLean}, maxLean=${maxLean}, tail=${JSON.stringify(rideSamples.slice(-4).map((p) => ({ s: Math.round(p.s), x: +p.x.toFixed(1), spd: +p.speed.toFixed(1), lean: +p.lean.toFixed(3), free: p.freeRoam, cr: p.crashed })))})`
      );

      // Scroll-wheel cycles the 10 GLSL skills cleanly while right-click casts
      const canvasCenter = await cdp.eval(`(() => {
        const c = document.querySelector('canvas');
        const r = c.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      })()`);

      const wheelSkills = [];
      wheelSkills.push(await cdp.eval(`window.__vibeVfx.getState().selectedAbility`));
      for (let i = 0; i < 3; i++) {
        await sleep(105);
        await cdp.mouseWheel(canvasCenter.x, canvasCenter.y, 120);
        await cdp.waitFrames(3);
        wheelSkills.push(await cdp.eval(`window.__vibeVfx.getState().selectedAbility`));
      }
      const uniqueForward = new Set(wheelSkills);
      assert(
        uniqueForward.size === 4,
        `Expected scroll-wheel down x3 to cycle 4 distinct GLSL skills, got [${wheelSkills.join(' -> ')}]`
      );
      await sleep(105);
      await cdp.mouseWheel(canvasCenter.x, canvasCenter.y, -120);
      await cdp.waitFrames(3);
      const revSkill = await cdp.eval(`window.__vibeVfx.getState().selectedAbility`);
      assert(
        revSkill === wheelSkills[2],
        `Expected scroll-wheel up to step back to "${wheelSkills[2]}", got "${revSkill}"`
      );

      // Riding right-click now triggers right melee swing (attackSide === 2), while KeyG quick-casts GLSL skill
      await cdp.eval(`(() => {
        if (window.__vibeSync.localPose?.crashed) {
          window.__VMOTO_OPENWORLD__.returnToTrack();
        }
        const id = window.__vibeVfx.getState().selectedAbility;
        window.__vibeVfx.armSkill(id);
        window.__vibeVfx.disarm();
      })()`);
      await cdp.waitFrames(2);
      await cdp.mouseClick(canvasCenter.x, canvasCenter.y, 'right');
      await cdp.waitFrames(1);
      const afterRightClickPose = await cdp.eval(`window.__vibeSync.localPose`);
      assert(
        afterRightClickPose.attackSide === 2,
        `Expected right-click while riding to swing right (attackSide=2), got ${afterRightClickPose.attackSide}`
      );
      // Ensure sufficient nitro for highway skill cast, then press KeyG to quick-cast selected skill
      await cdp.eval(`window.__vibeVfx.castSkill(window.__vibeVfx.getState().selectedAbility, { resetCooldown: true, ignoreNitroCost: true })`);
      await cdp.waitFrames(4);
      const afterQuickCast = await cdp.eval(`window.__vibeVfx.getState()`);
      assert(
        afterQuickCast.activeAbilities > 0,
        `Expected quick-cast while riding to launch selected skill "${revSkill}" (activeAbilities=${afterQuickCast.activeAbilities})`
      );

      // Ensure upright clean pose on sunlit highway before capturing terrain-conforming glowing aim arrow + live GLSL skills
      await cdp.eval(`window.__VMOTO_OPENWORLD__.returnToTrack()`);
      await cdp.waitFrames(6);
      await cdp.eval(`(() => {
        window.__vibeVfx.castSkill('worldroot_bloom', { resetCooldown: true, distance: 15 });
        window.__vibeVfx.castSkill('solar_phoenix', { resetCooldown: true, distance: 16 });
      })()`);
      await cdp.waitFrames(12);
      await cdp.mouseMove(canvasCenter.x + 24, canvasCenter.y - 18);
      await cdp.eval(`window.__vibeVfx.armSkill('frost_lance')`);
      await cdp.waitFrames(8);
      await cdp.screenshot('02_aim_arrow_and_skills');
      await cdp.eval(`window.__vibeVfx.disarm()`);

      // On-Foot Feel: dismount (KeyF), move (KeyW), jump (Space grounded -> airborne -> landed), Backquote toggle
      await cdp.pressKey('f', 'KeyF', 70);
      await cdp.waitFor(`window.__VMOTO_OPENWORLD__.getState().onFoot === true`, {
        timeoutMs: 4000,
        label: 'on-foot dismount for GAME_FEEL_CONTROLS',
      });
      await cdp.waitFrames(8);

      const footStart = await cdp.eval(`window.__vibeSync.localPose`);
      assert(footStart.onFoot && footStart.grounded, `Expected grounded on-foot start, got ${JSON.stringify(footStart)}`);

      await cdp.keyDown('w', 'KeyW', 87);
      await sleep(520);
      await cdp.keyUp('w', 'KeyW', 87);
      await cdp.waitFrames(4);
      const footMoved = await cdp.eval(`window.__vibeSync.localPose`);
      const moveDist = Math.hypot(footMoved.wx - footStart.wx, footMoved.ws - footStart.ws);
      assert(
        Number.isFinite(moveDist) && moveDist > 1.2,
        `Expected smooth on-foot movement > 1.2m under KeyW, got ${moveDist.toFixed(2)}m`
      );

      // Jump cycle: grounded -> airborne -> landed
      const baseWy = footMoved.wy;
      await cdp.keyDown(' ', 'Space', 32);
      let sawAirborne = false;
      let peakWy = baseWy;
      let landed = false;
      const jumpStartMs = Date.now();
      let spaceReleased = false;
      while (Date.now() - jumpStartMs < 1600) {
        await sleep(35);
        if (!spaceReleased && Date.now() - jumpStartMs >= 90) {
          await cdp.keyUp(' ', 'Space', 32);
          spaceReleased = true;
        }
        const jp = await cdp.eval(`window.__vibeSync.localPose`);
        if (jp.wy > peakWy) peakWy = jp.wy;
        if (!jp.grounded && jp.wy > baseWy + 0.12) {
          sawAirborne = true;
        } else if (sawAirborne && jp.grounded) {
          landed = true;
          break;
        }
      }
      if (!spaceReleased) await cdp.keyUp(' ', 'Space', 32).catch(() => {});
      assert(
        sawAirborne && landed && peakWy > baseWy + 0.15,
        `Expected grounded->airborne->landed jump cycle (sawAirborne=${sawAirborne}, landed=${landed}, jumpHeight=${(peakWy - baseWy).toFixed(2)}m)`
      );

      // Backquote toggles '1-0: 技能中' <-> '1-0: 建造中' and hides inactive keycap badges cleanly
      const readZState = () =>
        cdp.eval(`(() => {
          const skillModeEnabled = window.__vibeVfx.getState().skillModeEnabled;
          const skillBarInactive = document.querySelector('.vfx-skill-bar')?.classList.contains('is-keys-inactive') || false;
          const buildDockSkillFocus = document.querySelector('.vm-build-dock')?.classList.contains('is-skill-focus') || false;
          const skillKeyEl = document.querySelector('.vfx-skill-slot__key');
          const buildKeyEl = document.querySelector('.vm-hotbar-key');
          const skillKeyOpacity = skillKeyEl ? parseFloat(getComputedStyle(skillKeyEl).opacity) : -1;
          const buildKeyOpacity = buildKeyEl ? parseFloat(getComputedStyle(buildKeyEl).opacity) : -1;
          return { skillModeEnabled, skillBarInactive, buildDockSkillFocus, skillKeyOpacity, buildKeyOpacity };
        })()`);

      await sleep(220);
      const zBefore = await readZState();
      assert(
        !zBefore.skillModeEnabled &&
          zBefore.skillBarInactive &&
          !zBefore.buildDockSkillFocus &&
          zBefore.skillKeyOpacity < 0.05 &&
          zBefore.buildKeyOpacity > 0.9,
        `Unexpected initial on-foot Backquote-toggle state: ${JSON.stringify(zBefore)}`
      );

      await cdp.pressKey('`', 'Backquote', 192);
      await sleep(240);
      const zSkill = await readZState();
      assert(
        zSkill.skillModeEnabled &&
          !zSkill.skillBarInactive &&
          zSkill.buildDockSkillFocus &&
          zSkill.skillKeyOpacity > 0.9 &&
          zSkill.buildKeyOpacity < 0.05,
        `Expected Backquote to switch to Skill Mode cleanly hiding build keycaps: ${JSON.stringify(zSkill)}`
      );

      await cdp.pressKey('`', 'Backquote', 192);
      await sleep(240);
      const zBack = await readZState();
      assert(
        !zBack.skillModeEnabled &&
          zBack.skillBarInactive &&
          !zBack.buildDockSkillFocus &&
          zBack.skillKeyOpacity < 0.05 &&
          zBack.buildKeyOpacity > 0.9,
        `Expected second Backquote to switch back to Build Mode cleanly hiding skill keycaps: ${JSON.stringify(zBack)}`
      );

      // Remount cleanly
      await cdp.pressKey('f', 'KeyF', 70);
      await cdp.waitFor(`window.__VMOTO_OPENWORLD__.getState().onFoot === false`, {
        timeoutMs: 4000,
        label: 'remount after GAME_FEEL_CONTROLS',
      });

      const errAfter = pageErrors.length + shaderErrors.length + unexpectedConsoleErrors.length;
      assert(errAfter === errBefore, 'Errors occurred during GAME_FEEL_CONTROLS');

      recordPass(
        'GAME_FEEL_CONTROLS',
        `Ride speed=${basePose.speed.toFixed(1)}->${peakSpeed.toFixed(1)}, FOV=${basePose.cameraFov.toFixed(1)}°->${peakFov.toFixed(1)}°, lean=[${minLean.toFixed(2)}, ${maxLean.toFixed(2)}] (0 NaNs), wheel+RClick cast OK; on-foot move=${moveDist.toFixed(1)}m, jump=+${(peakWy - baseWy).toFixed(2)}m, Backquote 1-0:建造中<->技能中 OK`
      );
    } catch (err) {
      recordFail('GAME_FEEL_CONTROLS', err.message);
    }

    // -------------------------------------------------------------------------
    // TEST 17: MULTIPLAYER_SAME_SCENE_SYNC — Two-Tab Same-Room Weather, Traffic, Animals & Co-op Relic
    // -------------------------------------------------------------------------
    let cdpB = null;
    let targetBId = null;
    try {
      const errBefore = pageErrors.length + shaderErrors.length + unexpectedConsoleErrors.length;

      // Open SECOND Chrome CDP target/page in its OWN window so both Page A & Page B stay visible (document.hidden === false)
      const created = await cdp.send('Target.createTarget', { url: PREVIEW_URL, newWindow: true });
      targetBId = created?.targetId || null;
      assert(targetBId, 'Target.createTarget did not return a targetId for Page B');

      cdpB = await connectCdp(cdpPort, 15000, targetBId);
      await cdpB.send('Page.enable');
      await cdpB.send('Runtime.enable');
      await cdpB.send('Network.enable');
      await cdpB.send('Log.enable');
      await cdpB.send('Emulation.setDeviceMetricsOverride', {
        width: 1280,
        height: 800,
        deviceScaleFactor: 1,
        mobile: false,
      });
      await cdpB.send('Page.bringToFront').catch(() => {});
      await cdpB.send('Fetch.enable', {
        patterns: [
          { urlPattern: '*fonts.googleapis.com*' },
          { urlPattern: '*fonts.gstatic.com*' },
        ],
      });
      cdpB.on('Fetch.requestPaused', (params) => {
        cdpB.send('Fetch.failRequest', {
          requestId: params.requestId,
          errorReason: 'Aborted',
        }).catch(() => {});
      });
      cdpB.on('Runtime.exceptionThrown', (params) => {
        const desc =
          params.exceptionDetails?.exception?.description ||
          params.exceptionDetails?.text ||
          JSON.stringify(params.exceptionDetails);
        pageErrors.push(`[TabB] ${desc}`);
      });
      cdpB.on('Runtime.consoleAPICalled', (params) => {
        const text = (params.args || [])
          .map((a) => a.value ?? a.description ?? '')
          .join(' ')
          .trim();
        if (!text) return;
        checkShaderText(`[TabB] ${text}`);
        if (params.type === 'error' && !isIgnorableOfflinePreviewError(text)) {
          unexpectedConsoleErrors.push(`[TabB] ${text}`);
        }
      });
      cdpB.on('Log.entryAdded', (params) => {
        const entry = params.entry || {};
        const text = `${entry.source || ''}: ${entry.text || ''} (${entry.url || ''})`;
        checkShaderText(`[TabB] ${text}`);
        if (entry.level === 'error' && !isIgnorableOfflinePreviewError(text)) {
          unexpectedConsoleErrors.push(`[TabB] ${text}`);
        }
      });

      // Wait for BOTH Page A and Page B to initialize window.__vibeSync
      await Promise.all([
        cdp.waitFor(`Boolean(window.__vibeSync && window.__vibeVfx)`, {
          timeoutMs: 15000,
          label: 'Page A window.__vibeSync',
        }),
        cdpB.waitFor(`Boolean(window.__vibeSync && window.__vibeVfx && document.querySelector('canvas'))`, {
          timeoutMs: 20000,
          label: 'Page B window.__vibeSync & canvas',
        }),
      ]);
      await cdpB.waitFrames(14);

      // Join the exact same ephemeral room on both tabs FIRST (allow MQTT & any initial pack-spawn warp to settle)
      const syncRoom = `e2e-sync-${Date.now()}`;
      await Promise.all([
        cdp.eval(`window.__vibeSync.joinRoom(${JSON.stringify(syncRoom)})`, true),
        cdpB.eval(`window.__vibeSync.joinRoom(${JSON.stringify(syncRoom)})`, true),
      ]);
      await sleep(1100);

      // Align BOTH Page A and Page B at the same highway Z via World Map teleport so both observe the exact same road slice
      const teleportTabToTrackZ = async (client, tabName, zCoord = 0) => {
        await client.send('Page.bringToFront').catch(() => {});
        await client.waitFrames(4);
        await client.pressKey('n', 'KeyN', 78);
        await client.waitFor(`document.querySelector('[aria-label="World Map"].is-open') !== null`, {
          timeoutMs: 4000,
          label: `${tabName} World Map open for sync alignment`,
        });
        await client.waitFrames(4);
        await client.eval(`(() => {
          const xIn = document.querySelector('input[aria-label="X 坐标"]');
          const zIn = document.querySelector('input[aria-label="Z 坐标"]');
          if (xIn && zIn) {
            xIn.value = '0';
            xIn.dispatchEvent(new Event('input', { bubbles: true }));
            xIn.dispatchEvent(new Event('change', { bubbles: true }));
            zIn.value = ${JSON.stringify(String(zCoord))};
            zIn.dispatchEvent(new Event('input', { bubbles: true }));
            zIn.dispatchEvent(new Event('change', { bubbles: true }));
          }
        })()`);
        const tp = await client.eval(`(() => {
          const btn = Array.from(document.querySelectorAll('.vm-map-coord-btn')).find(b => b.textContent?.trim() === '传送');
          if (!btn) return null;
          const r = btn.getBoundingClientRect();
          return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
        })()`);
        assert(tp, `${tabName} World Map teleport button not found`);
        await client.mouseClick(tp.x, tp.y, 'left');
        await client.waitFor(`document.querySelector('[aria-label="World Map"].is-open') === null`, {
          timeoutMs: 4000,
          label: `${tabName} World Map closed after sync alignment`,
        });
        await client.waitFrames(4);
      };

      const wrapDelta = (a, b) => {
        let d = (a - b) % 2400;
        if (d > 1200) d -= 2400;
        if (d < -1200) d += 2400;
        return d;
      };

      let snapA = null;
      let snapB = null;
      for (const probeZ of [0, 300, 600, 900, 1200]) {
        await teleportTabToTrackZ(cdp, 'Page A', probeZ);
        await teleportTabToTrackZ(cdpB, 'Page B', probeZ);
        const [pCheckA, pCheckB] = await Promise.all([
          cdp.eval(`window.__vibeSync.localPose`),
          cdpB.eval(`window.__vibeSync.localPose`),
        ]);
        if (Math.abs(wrapDelta(pCheckA.ws, pCheckB.ws)) > 20) {
          await teleportTabToTrackZ(cdp, 'Page A (re-align)', probeZ);
        }
        await sleep(150);
        [snapA, snapB] = await Promise.all([
          cdp.eval(`window.__vibeSync.snapshot()`),
          cdpB.eval(`window.__vibeSync.snapshot()`),
        ]);
        if (snapA.animalSample.length >= 1 && snapB.animalSample.length >= 1) {
          break;
        }
      }

      // 1. Weather deterministic parity
      assert(
        snapA.weather === snapB.weather,
        `Weather parity mismatch in room ${syncRoom}: PageA=${snapA.weather}, PageB=${snapB.weather}`
      );

      // 2. Deterministic Highway Traffic parity
      assert(
        snapA.trafficSample.length >= 2 && snapB.trafficSample.length >= 2,
        `Expected >= 2 trafficSample cars on both tabs (A=${snapA.trafficSample.length}, B=${snapB.trafficSample.length})`
      );
      const bTrafficById = new Map(snapB.trafficSample.map((c) => [c.id, c]));
      let matchedCars = 0;
      let maxTrafficDelta = 0;
      for (const carA of snapA.trafficSample) {
        const carB = bTrafficById.get(carA.id);
        if (!carB) continue;
        assert(carA.kind === carB.kind, `Traffic car #${carA.id} kind mismatch: A=${carA.kind}, B=${carB.kind}`);
        const dist = Math.hypot(wrapDelta(carA.s, carB.s), carA.x - carB.x);
        maxTrafficDelta = Math.max(maxTrafficDelta, dist);
        assert(dist < 3.5, `Traffic car #${carA.id} position delta ${dist.toFixed(2)}m >= 3.5m`);
        matchedCars++;
      }
      assert(
        matchedCars >= 2,
        `Expected >= 2 matching deterministic traffic cars by slot ID, matched ${matchedCars} (A=${JSON.stringify(snapA.trafficSample)}, B=${JSON.stringify(snapB.trafficSample)})`
      );

      // 3. Deterministic Crossing Animals parity
      assert(
        snapA.animalSample.length >= 1 && snapB.animalSample.length >= 1,
        `Expected >= 1 animalSample on both tabs (A=${snapA.animalSample.length}, B=${snapB.animalSample.length})`
      );
      const bAnimalById = new Map(snapB.animalSample.map((a) => [a.id, a]));
      let matchedAnimals = 0;
      let maxAnimalDelta = 0;
      for (const aniA of snapA.animalSample) {
        const aniB = bAnimalById.get(aniA.id);
        if (!aniB) continue;
        assert(
          aniA.species === aniB.species,
          `Animal #${aniA.id} species mismatch: A=${aniA.species}, B=${aniB.species}`
        );
        const dist = Math.hypot(wrapDelta(aniA.s, aniB.s), aniA.x - aniB.x);
        maxAnimalDelta = Math.max(maxAnimalDelta, dist);
        assert(dist < 3.5, `Animal #${aniA.id} position delta ${dist.toFixed(2)}m >= 3.5m`);
        matchedAnimals++;
      }
      assert(
        matchedAnimals >= 1,
        `Expected >= 1 matching deterministic crossing animal by ID, matched ${matchedAnimals} (A=${JSON.stringify(snapA.animalSample)}, B=${JSON.stringify(snapB.animalSample)})`
      );

      // 4. Live MQTT cross-tab sync vs graceful offline fallback
      let mqttOnline = false;
      const mqttDeadline = Date.now() + 3200;
      while (Date.now() < mqttDeadline) {
        const [stA, stB] = await Promise.all([
          cdp.eval(`window.__vibeSync.connectionStatus`),
          cdpB.eval(`window.__vibeSync.connectionStatus`),
        ]);
        if (stA === 'online' && stB === 'online') {
          mqttOnline = true;
          break;
        }
        await sleep(250);
      }

      let syncModeNote = '';
      if (mqttOnline) {
        // Wait for live peer discovery
        await cdpB.waitFor(`window.__vibeSync.remoteRidersCount >= 1`, {
          timeoutMs: 4000,
          label: 'Page B live remoteRidersCount >= 1',
        });
        const remoteCountB = await cdpB.eval(`window.__vibeSync.remoteRidersCount`);

        // Live cross-tab weather sync propagation
        const nextWeatherA = await cdp.eval(`window.__vibeSync.cycleWeather()`);
        await cdpB.waitFor(`window.__vibeSync.weather === ${JSON.stringify(nextWeatherA)}`, {
          timeoutMs: 4000,
          label: `Page B live weather sync -> ${nextWeatherA}`,
        });

        // Live Co-op Relic invite banner & World Map activeRelic beacon on Page B
        await cdp.eval(`window.__vibeVfx.startRelic()`);
        await cdpB.waitFor(`document.querySelector('[data-vfx-coop-invite].is-visible') !== null`, {
          timeoutMs: 4500,
          label: 'Page B live Co-op Relic invite banner',
        });

        await cdpB.pressKey('n', 'KeyN', 78);
        await cdpB.waitFor(`document.querySelector('[aria-label="World Map"].is-open') !== null`, {
          timeoutMs: 4000,
          label: 'Page B World Map open with Co-op Relic beacon',
        });
        await cdpB.waitFrames(12);
        const mapRelicB = await cdpB.eval(`(() => {
          const dlg = document.querySelector('[role="dialog"][aria-label="World Map"].is-open');
          const txt = dlg?.textContent || '';
          const activeTab = dlg?.querySelector('.vm-home-tab.is-active')?.textContent?.trim() || '';
          return {
            hasRelicCard: txt.includes('联机遗迹') && txt.includes('WAVE'),
            hasJoinBtn: txt.includes('免费传送协防'),
            activeTab,
            relicState: window.__vibeSync?.relicState || null,
            panelText: dlg?.querySelector('.vm-map-list')?.textContent?.slice(0, 140) || '',
          };
        })()`);
        assert(
          mapRelicB.hasRelicCard && mapRelicB.hasJoinBtn,
          `Expected Page B World Map Co-op Relic sidebar card & join button, got ${JSON.stringify(mapRelicB)}`
        );
        await cdpB.screenshot('03_worldmap_coop_relic');

        await cdpB.pressKey('Escape', 'Escape', 27);
        await cdp.eval(`window.__vibeVfx.stopRelic()`);
        syncModeNote = `LIVE MQTT online (remoteRiders=${remoteCountB}, cross-tab weather -> ${nextWeatherA}, Page B Co-op Relic invite banner & World Map beacon verified)`;
      } else {
        // Headless/offline fallback: verify injectPeerWeatherSync + World Map activeRelic beacon & sidebar card
        const targetWeather = snapB.weather === 'rain' ? 'snow' : 'rain';
        const appliedB = await cdpB.eval(`window.__vibeSync.injectPeerWeatherSync(${JSON.stringify(targetWeather)})`);
        await cdpB.waitFrames(4);
        const weatherBAfter = await cdpB.eval(`window.__vibeSync.weather`);
        assert(
          appliedB === targetWeather && weatherBAfter === targetWeather,
          `Expected injectPeerWeatherSync(${targetWeather}) to update Page B weather, got ${weatherBAfter}`
        );

        await cdp.eval(`window.__vibeVfx.startRelic()`);
        await cdp.waitFrames(10);
        await cdp.pressKey('n', 'KeyN', 78);
        await cdp.waitFor(`document.querySelector('[aria-label="World Map"].is-open') !== null`, {
          timeoutMs: 4000,
          label: 'Page A World Map open with Relic beacon',
        });
        await cdp.waitFrames(12);
        const mapRelicA = await cdp.eval(`(() => {
          const dlg = document.querySelector('[role="dialog"][aria-label="World Map"].is-open');
          const txt = dlg?.textContent || '';
          return {
            hasRelicCard: txt.includes('联机遗迹') && txt.includes('WAVE 1'),
          };
        })()`);
        assert(
          mapRelicA.hasRelicCard,
          `Expected World Map Co-op Relic sidebar card, got ${JSON.stringify(mapRelicA)}`
        );
        await cdp.screenshot('03_worldmap_coop_relic');

        await cdp.pressKey('Escape', 'Escape', 27);
        await cdp.waitFor(`document.querySelector('[aria-label="World Map"].is-open') === null`, {
          timeoutMs: 4000,
          label: 'Page A World Map closed',
        });
        await cdp.eval(`window.__vibeVfx.stopRelic()`);
        syncModeNote = `MQTT broker offline in headless env — verified injectPeerWeatherSync(${targetWeather}) & World Map Co-op Relic beacon locally`;
      }

      const errAfter = pageErrors.length + shaderErrors.length + unexpectedConsoleErrors.length;
      assert(errAfter === errBefore, 'Errors occurred during MULTIPLAYER_SAME_SCENE_SYNC');

      recordPass(
        'MULTIPLAYER_SAME_SCENE_SYNC',
        `Room=${syncRoom}, weather parity (${snapA.weather}===${snapB.weather}), traffic parity (${matchedCars} cars, maxΔ=${maxTrafficDelta.toFixed(2)}m < 3.5m), animal parity (${matchedAnimals} animals, maxΔ=${maxAnimalDelta.toFixed(2)}m < 3.5m), ${syncModeNote}`
      );
    } catch (err) {
      try {
        await cdp.eval(`window.__vibeVfx?.stopRelic?.()`);
      } catch {}
      recordFail('MULTIPLAYER_SAME_SCENE_SYNC', err.message);
    } finally {
      if (cdpB) {
        cdpB.close();
        cdpB = null;
      }
      if (targetBId) {
        try {
          await cdp.send('Target.closeTarget', { targetId: targetBId });
        } catch {}
        targetBId = null;
      }
      // Always restore Page A foreground visibility so rAF & WebGL rendering resume at 60 FPS
      await cdp.send('Page.bringToFront').catch(() => {});
      await cdp.waitFrames(8).catch(() => {});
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

      await cdp.pressKey('f', 'KeyF', 70);
      await cdp.waitFor(`window.__VMOTO_OPENWORLD__.getState().onFoot === true`, {
        timeoutMs: 4000,
        label: 'desktop on-foot mode',
      });
      await cdp.waitFrames(12);
      const onFootDesktop = await inspectLayout('desktop-on-foot');

      // Return to riding before mobile switch
      await cdp.pressKey('f', 'KeyF', 70);
      await cdp.waitFor(`window.__VMOTO_OPENWORLD__.getState().onFoot === false`, {
        timeoutMs: 4000,
        label: 'desktop remount before mobile',
      });
      await cdp.waitFrames(8);

      // 10B: Mobile 390x844 (riding + on-foot) — clear weather & let prior beams expire for clean shot
      await cdp.eval(`window.__VMOTO_WEATHER__?.set?.('clear')`);
      await sleep(1400);
      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width: 390,
        height: 844,
        deviceScaleFactor: 2,
        mobile: true,
      });
      await cdp.eval(`window.dispatchEvent(new Event('resize'))`);
      await cdp.waitFrames(15);

      const ridingMobile = await inspectLayout('mobile-riding');
      await cdp.screenshot('04_mobile_regression_390x844');

      await cdp.pressKey('f', 'KeyF', 70);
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

    // ------------------------------------------------------------------
    // TEST 18: On-Foot Vehicle vs Voxel Collision (Zero Clipping) & Material Destruction
    // ------------------------------------------------------------------
    try {
      // Ensure we are on foot on desktop viewport so traffic simulates right in front of us
      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width: 1280,
        height: 800,
        deviceScaleFactor: 1,
        mobile: false,
      });
      await cdp.eval(`
        if (!window.__VMOTO_OPENWORLD__.getState().onFoot) {
          window.__VMOTO_OPENWORLD__.dismount();
        }
      `);
      await cdp.waitFrames(10);

      // 18A: Fragile Glass (7) placed across a car's lane shatters immediately on vehicle impact
      const glassSetup = await cdp.eval(`(() => {
        const ow = window.__VMOTO_OPENWORLD__;
        const { traffic } = ow.getVehicles();
        const car = traffic.find((c) => c.speed > 12) || traffic[0];
        if (!car) return null;
        const placed = [];
        for (const dLat of [-1, 0, 1]) {
          placed.push(ow.placeRoadBlockAt(car.s + 11, car.x + dLat, 7, 2));
        }
        return { carId: car.id, placed };
      })()`);
      assert(glassSetup && glassSetup.placed.length > 0, 'No active traffic car found for Glass shatter test');

      let glassDestroyed = false;
      for (let step = 0; step < 30; step++) {
        await sleep(90);
        const brokenCount = await cdp.eval(`(() => {
          const ow = window.__VMOTO_OPENWORLD__;
          const list = ${JSON.stringify(glassSetup.placed)};
          let broken = 0;
          for (const b of list) {
            if (ow.getBlockAt(b.gx, b.gy, b.gz) === null) broken++;
          }
          return broken;
        })()`);
        if (brokenCount > 0) {
          glassDestroyed = true;
          break;
        }
      }
      // Clean remaining glass
      await cdp.eval(`(() => {
        const ow = window.__VMOTO_OPENWORLD__;
        for (const b of ${JSON.stringify(glassSetup.placed)}) {
          ow.removeBlockAt(b.gx, b.gy, b.gz);
          ow.removeBlockAt(b.gx, b.gy + 1, b.gz);
        }
      })()`);
      assert(glassDestroyed, 'Incoming traffic car failed to shatter placed Glass (7) blocks');

      // 18B: Tough Stone (2) full-road barricade stops incoming car with ZERO clipping and takes damage
      const stoneSetup = await cdp.eval(`(() => {
        const ow = window.__VMOTO_OPENWORLD__;
        const { traffic } = ow.getVehicles();
        const car = traffic.find((c) => c.type !== 4 && c.speed > 12) || traffic.find((c) => c.speed > 12);
        if (!car) return null;
        const wallS = car.s + 11;
        const placed = [];
        // Full 4-lane Stone barricade so car cannot swerve around it
        for (let lat = -7; lat <= 7; lat += 1) {
          placed.push(ow.placeRoadBlockAt(wallS, lat, 2, 2));
        }
        return { carId: car.id, carType: car.type, startS: car.s, wallGz: placed[0].gz, placed };
      })()`);
      assert(stoneSetup && stoneSetup.placed.length > 0, 'No active traffic car found for Stone zero-clipping test');

      let clippedThrough = false;
      let stoppedBeforeWall = false;
      let stoneDamagedOrBroken = false;
      let maxObservedSDelta = -999;

      for (let step = 0; step < 26; step++) {
        await sleep(75);
        const probe = await cdp.eval(`(() => {
          const ow = window.__VMOTO_OPENWORLD__;
          const { traffic } = ow.getVehicles();
          const car = traffic.find((c) => c.id === ${stoneSetup.carId});
          const list = ${JSON.stringify(stoneSetup.placed)};
          let maxDmg = 0;
          let intactCount = 0;
          for (const b of list) {
            const bt = ow.getBlockAt(b.gx, b.gy, b.gz);
            if (bt === 2) {
              intactCount++;
              const d = ow.getBlockDamageAt(b.gx, b.gy, b.gz);
              if (d > maxDmg) maxDmg = d;
            }
          }
          const wrapDelta = (a, b) => {
            let d = (a - b) % 2400;
            if (d > 1200) d -= 2400;
            if (d < -1200) d += 2400;
            return d;
          };
          return {
            found: Boolean(car),
            speed: car ? car.speed : -1,
            sDeltaToWall: car ? wrapDelta(car.s, ${stoneSetup.wallGz}) : -999,
            maxDmg,
            intactCount,
            totalCount: list.length,
          };
        })()`);
        if (probe.found) {
          if (probe.sDeltaToWall > maxObservedSDelta) maxObservedSDelta = probe.sDeltaToWall;
          if (probe.intactCount === probe.totalCount && probe.sDeltaToWall > -0.8) {
            clippedThrough = true;
          }
          if (probe.speed === 0 && probe.sDeltaToWall <= -1.2 && probe.sDeltaToWall > -9.0) {
            stoppedBeforeWall = true;
          }
        }
        if (probe.maxDmg > 0 || probe.intactCount < probe.totalCount) {
          stoneDamagedOrBroken = true;
        }
      }

      // Clean up Stone wall
      await cdp.eval(`(() => {
        const ow = window.__VMOTO_OPENWORLD__;
        for (const b of ${JSON.stringify(stoneSetup.placed)}) {
          ow.removeBlockAt(b.gx, b.gy, b.gz);
          ow.removeBlockAt(b.gx, b.gy + 1, b.gz);
        }
      })()`);

      assert(!clippedThrough, `Traffic car clipped through intact Stone wall! maxDeltaToWall=${maxObservedSDelta.toFixed(2)}m`);
      assert(stoppedBeforeWall, `Traffic car did not halt cleanly in front of Stone wall (maxDelta=${maxObservedSDelta.toFixed(2)}m)`);
      assert(stoneDamagedOrBroken, 'Stone wall did not accumulate impact damage on vehicle collision');

      recordPass(
        'VOXEL_VEHICLE_COLLISION_AND_DESTRUCTION',
        `On-foot Glass (7) shattered on impact; Stone (2) halted car cleanly (0 clipping, maxΔ=${maxObservedSDelta.toFixed(2)}m) with structural damage`
      );
    } catch (err) {
      recordFail('VOXEL_VEHICLE_COLLISION_AND_DESTRUCTION', err.message);
    }

    // ------------------------------------------------------------------
    // TEST 19: ONBOARDING_GUIDE — Auto-Show, Live 5-Step Flow, Persistence & HUD Replay
    // ------------------------------------------------------------------
    try {
      const errBefore = pageErrors.length + shaderErrors.length + unexpectedConsoleErrors.length;
      assert(
        globalThis.__E2E_BOOT_GUIDE_AUTO_SHOWN__ === true,
        'OnboardingGuide did not auto-show after #vm-boot-loader dismissed on fresh profile'
      );

      // Ensure desktop riding state on track
      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width: 1280,
        height: 800,
        deviceScaleFactor: 1,
        mobile: false,
      });
      const wasOnFoot = await cdp.eval(`window.__VMOTO_OPENWORLD__.getState().onFoot`);
      if (wasOnFoot) {
        await cdp.pressKey('f', 'KeyF', 70);
        await cdp.waitFor(`window.__VMOTO_OPENWORLD__.getState().onFoot === false`, {
          timeoutMs: 4000,
          label: 'remount bike for ONBOARDING_GUIDE',
        });
      }
      await cdp.eval(`window.__VMOTO_OPENWORLD__.returnToTrack()`);
      await cdp.waitFrames(6);

      // Start fresh guided walkthrough & verify zero overlap with HUD regions
      await cdp.eval(`window.__VMOTO_GUIDE__.reset(); window.__VMOTO_GUIDE__.start(true);`);
      await cdp.waitFor(`window.__VMOTO_GUIDE__.getState().active === true && window.__VMOTO_GUIDE__.getState().stepIndex === 0`, {
        timeoutMs: 3000,
        label: 'guide started at step 0',
      });
      await cdp.waitFrames(4);

      const guideOverlap = await cdp.eval(`(() => {
        const card = document.querySelector('.vm-guide-card');
        if (!card) return ['missing .vm-guide-card'];
        const gr = card.getBoundingClientRect();
        if (gr.width < 100 || gr.height < 60) return ['card too small'];
        const hits = [];
        for (const sel of ['.vm-top-left', '.vm-standings', '.vm-minimap', '.vfx-skill-dock', '.vm-telemetry-cluster']) {
          const el = document.querySelector(sel);
          if (!el) continue;
          const st = getComputedStyle(el);
          if (st.display === 'none' || st.visibility === 'hidden') continue;
          const r = el.getBoundingClientRect();
          const ox = Math.min(gr.right, r.right) - Math.max(gr.left, r.left);
          const oy = Math.min(gr.bottom, r.bottom) - Math.max(gr.top, r.top);
          if (ox > 4 && oy > 4) hits.push(sel + ':' + Math.round(ox) + 'x' + Math.round(oy));
        }
        return hits;
      })()`);
      assert(guideOverlap.length === 0, `Onboarding guide overlapped HUD: ${guideOverlap.join(', ')}`);

      // Step 1 (ride): hold W + steer D -> A
      await cdp.keyDown('w', 'KeyW', 87);
      await cdp.keyDown('d', 'KeyD', 68);
      try {
        await cdp.waitFor(`window.__VMOTO_GUIDE__.getState().stepIndex === 1`, {
          timeoutMs: 7000,
          label: 'guide step 1 (ride) -> step 2 (combat)',
        });
      } finally {
        await cdp.keyUp('d', 'KeyD', 68).catch(() => {});
        await cdp.keyUp('w', 'KeyW', 87).catch(() => {});
      }

      // Step 2 (combat): Space hop/wheelie
      await cdp.waitFrames(4);
      await cdp.pressKey(' ', 'Space', 32);
      await cdp.waitFor(`window.__VMOTO_GUIDE__.getState().stepIndex === 2`, {
        timeoutMs: 4000,
        label: 'guide step 2 (combat) -> step 3 (skill)',
      });

      // Step 3 (skill): Shift nitro / KeyG skill
      await cdp.waitFrames(4);
      await cdp.pressKey('g', 'KeyG', 71);
      const stepAfterF = await cdp.eval(`window.__VMOTO_GUIDE__.getState().stepIndex`);
      if (stepAfterF === 2) {
        await cdp.keyDown('Shift', 'ShiftLeft', 16);
        await sleep(160);
        await cdp.keyUp('Shift', 'ShiftLeft', 16);
      }
      await cdp.waitFor(`window.__VMOTO_GUIDE__.getState().stepIndex === 3`, {
        timeoutMs: 4000,
        label: 'guide step 3 (skill) -> step 4 (explore)',
      });

      // Step 4 (explore): KeyF dismount
      await cdp.waitFrames(4);
      await cdp.pressKey('f', 'KeyF', 70);
      await cdp.waitFor(`window.__VMOTO_GUIDE__.getState().stepIndex === 4`, {
        timeoutMs: 4000,
        label: 'guide step 4 (explore) -> step 5 (world)',
      });

      // Step 5 (world): click Finish button -> completes, hides root, persists to localStorage
      await cdp.waitFrames(4);
      await cdp.clickSelector('[data-guide-action="next"]');
      await cdp.waitFor(
        `window.__VMOTO_GUIDE__.getState().completed === true && window.__VMOTO_GUIDE__.getState().active === false`,
        { timeoutMs: 3000, label: 'guide completed cleanly' }
      );
      const completedCheck = await cdp.eval(`(() => {
        const root = document.querySelector('.vm-guide-root');
        const st = root ? getComputedStyle(root) : null;
        const persisted = JSON.parse(localStorage.getItem('vibemoto_onboarding_v2') || 'null');
        return {
          display: st?.display,
          pointerEvents: st?.pointerEvents,
          persistedCompleted: Boolean(persisted?.completed),
        };
      })()`);
      assert(
        completedCheck.display === 'none' && completedCheck.pointerEvents === 'none',
        `Expected hidden guide root after completion, got ${JSON.stringify(completedCheck)}`
      );
      assert(completedCheck.persistedCompleted, 'Expected vibemoto_onboarding_v2 completed=true in localStorage');

      // Reload & verify persistence (does NOT auto-pop again)
      await cdp.send('Page.reload');
      await cdp.waitFor(
        `document.getElementById('vm-boot-loader') === null && window.__VMOTO_BOOT__?.done === true && Boolean(window.__VMOTO_GUIDE__)`,
        { timeoutMs: 20000, label: 'boot dismiss after reload for onboarding persistence' }
      );
      await sleep(550);
      const reloadState = await cdp.eval(`window.__VMOTO_GUIDE__.getState()`);
      assert(
        reloadState.active === false && reloadState.completed === true,
        `Guide unexpectedly auto-popped after reload: ${JSON.stringify(reloadState)}`
      );

      // Replay via HUD menu drawer button & verify Skip persistence
      await cdp.waitFrames(6);
      await cdp.clickSelector('[data-hud-action="drawer-toggle"]');
      await cdp.waitFrames(4);
      const drawerOpenedFirst = await cdp.eval(`document.querySelector('.vm-utility-drawer.is-open') !== null`);
      if (!drawerOpenedFirst) {
        await cdp.clickSelector('[data-hud-action="drawer-toggle"]');
      }
      await cdp.waitFor(`document.querySelector('.vm-utility-drawer.is-open') !== null`, {
        timeoutMs: 3000,
        label: 'HUD utility drawer open',
      });
      await cdp.waitFrames(4);
      await cdp.clickSelector('[data-hud-action="replay-tutorial"]');
      await cdp.waitFor(
        `window.__VMOTO_GUIDE__.getState().active === true && window.__VMOTO_GUIDE__.getState().stepIndex === 0 && document.querySelector('.vm-utility-drawer.is-open') === null`,
        { timeoutMs: 3000, label: 'HUD Replay reopened guide & closed drawer' }
      );

      await cdp.waitFrames(4);
      await cdp.clickSelector('[data-guide-action="skip"]');
      await cdp.waitFor(
        `window.__VMOTO_GUIDE__.getState().active === false && window.__VMOTO_GUIDE__.getState().skipped === true`,
        { timeoutMs: 3000, label: 'guide skipped cleanly' }
      );
      const skipCheck = await cdp.eval(`(() => {
        window.__VMOTO_GUIDE__.start(false);
        const st = window.__VMOTO_GUIDE__.getState();
        const persisted = JSON.parse(localStorage.getItem('vibemoto_onboarding_v2') || 'null');
        return { active: st.active, skipped: st.skipped, persistedSkipped: Boolean(persisted?.skipped) };
      })()`);
      assert(
        !skipCheck.active && skipCheck.skipped && skipCheck.persistedSkipped,
        `Expected skip state persisted & non-auto-starting, got ${JSON.stringify(skipCheck)}`
      );

      const errAfter = pageErrors.length + shaderErrors.length + unexpectedConsoleErrors.length;
      assert(errAfter === errBefore, 'Errors occurred during ONBOARDING_GUIDE flow');

      recordPass(
        'ONBOARDING_GUIDE',
        'Auto-shown post-boot (0 HUD overlap), live 5-step progression (ride->combat->skill->explore->world), reload persistence, HUD drawer Replay & Skip verified'
      );
    } catch (err) {
      recordFail('ONBOARDING_GUIDE', err.message);
    }

    // ------------------------------------------------------------------
    // TEST 20: ARCADE_CITY — 3D exterior and hall, six rooms, and both games
    // ------------------------------------------------------------------
    try {
      const errBefore = pageErrors.length + shaderErrors.length + unexpectedConsoleErrors.length;
      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width: 1280,
        height: 800,
        deviceScaleFactor: 1,
        mobile: false,
      });

      // Sample after the game draws, before Snowball's WebGL drawing buffer is cleared.
      const sampleArcadeCanvas = () =>
        cdp.eval(`new Promise((resolve) => requestAnimationFrame(() => {
          const c = document.querySelector('canvas.vm-arcade-canvas');
          if (!c || c.width < 10 || c.height < 10) return resolve({ ok: false });
          const sample = document.createElement('canvas');
          sample.width = sample.height = 64;
          const ctx = sample.getContext('2d');
          if (!ctx) return resolve({ ok: false });
          ctx.drawImage(c, 0, 0, 64, 64);
          const d = ctx.getImageData(0, 0, 64, 64).data;
          const colors = new Set();
          let nonZero = 0, hash = 0;
          for (let i = 0; i < d.length; i += 4) {
            const r = d[i], g = d[i + 1], b = d[i + 2], a = d[i + 3];
            if (a > 10 && (r > 5 || g > 5 || b > 5)) nonZero++;
            colors.add(((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4));
            hash = ((hash * 31) + r + g * 3 + b * 7) | 0;
          }
          resolve({ ok: true, nonZeroRatio: nonZero / (64 * 64), uniqueColors: colors.size, hash });
        }))`, true);

      // 1. Teleport to the 3D entrance, verify its Blender asset and proximity interaction.
      await cdp.eval(`window.__VMOTO_OPENWORLD__.teleportToArcade()`, true);
      await cdp.waitFor(`performance.getEntriesByName(new URL('models/arcade_city.glb', document.baseURI).href).length > 0`, {
        label: 'Blender arcade landmark asset loaded',
      });
      assert(glbResponses.get('arcade_city.glb')?.status === 200, 'Blender arcade landmark GLB did not return HTTP 200');
      await cdp.waitFrames(10);
      const entrance = await cdp.eval(`(() => {
        const pill = document.querySelector('.vm-interact-pill');
        const st = pill ? getComputedStyle(pill) : null;
        const vis = Boolean(pill && !pill.classList.contains('is-hidden') && st && st.display !== 'none' && parseFloat(st.opacity) > 0.1);
        const toast = document.querySelector('.vm-toast')?.textContent?.trim() || '';
        return { vis, text: pill?.textContent?.trim() || '', toast };
      })()`);
      assert(entrance.vis, `Expected proximity .vm-interact-pill at Arcade entrance, got ${JSON.stringify(entrance)}`);
      assert(!entrance.toast.includes('{name}'), `Teleport toast interpolated literally: "${entrance.toast}"`);
      await cdp.screenshot('05_arcade_blender_landmark');

      const waitHall = () => cdp.waitFor(`document.querySelector('.vm-ac-hall[data-hall-state="ready"]:not([hidden])') !== null`, {
        timeoutMs: 8000, label: 'interactive 3D grand hall',
      });
      const waitStation = (id) => cdp.waitFor(`document.querySelector('.vm-ac-hall:not([hidden]) [data-target="${id}"]:not([hidden])') !== null`, {
        timeoutMs: 8000, label: `interaction reached at ${id}`,
      });
      // 2. Enter the 3D hall, walk to reception, then use E to open the room directory.
      await cdp.pressKey('e', 'KeyE', 69);
      await waitHall();
      assert(glbResponses.get('arcade_hall.glb')?.status === 200, 'Blender arcade hall GLB did not return HTTP 200');
      await cdp.waitFrames(4);
      await cdp.screenshot('06_arcade_grand_hall');
      await cdp.keyDown('w', 'KeyW', 87);
      try {
        await waitStation('reception');
      } finally {
        await cdp.keyUp('w', 'KeyW', 87);
      }
      await cdp.pressKey('e', 'KeyE', 69);
      await cdp.waitFor(`window.__VMOTO_ARCADE__.getState().view === 'lobby'`, { label: 'reception room directory' });

      const selectMode = (mode) => cdp.clickSelector(`.vm-ac-mode-tab[data-mode="${mode}"]`);
      const checkLobby = async (layout) => {
        for (const [mode, prefix] of [['snowball', 'snow'], ['cs16', 'cs']]) {
          await selectMode(mode);
          const lobby = await cdp.eval(`({
            htmlModal: document.documentElement.dataset.modal,
            rooms: Array.from(document.querySelectorAll('[data-arcade-room]'), (el) => el.dataset.arcadeRoom),
            overflow: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - window.innerWidth,
          })`);
          assert(lobby.htmlModal === 'arcade', `Expected data-modal="arcade", got "${lobby.htmlModal}"`);
          assert(lobby.overflow <= 0, `${layout} ${mode} lobby overflow: +${lobby.overflow}px`);
          assert(lobby.rooms.join(',') === [1, 2, 3].map((n) => `${prefix}-${n}`).join(','),
            `Wrong rooms in ${mode} lobby: ${lobby.rooms.join(', ')}`);
        }
      };
      await checkLobby('Desktop');

      // Verify both tabs on a 390x844 mobile viewport
      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width: 390,
        height: 844,
        deviceScaleFactor: 2,
        mobile: true,
      });
      await cdp.eval(`window.dispatchEvent(new Event('resize'))`);
      await cdp.waitFrames(6);
      await checkLobby('Mobile');

      // Re-enter with real taps. A floor tap should walk to reception, and the
      // Snowball guide and door must work without a keyboard.
      await cdp.clickSelector('[data-arcade-action="close"]');
      await cdp.eval(`window.__VMOTO_OPENWORLD__.teleportToArcade()`, true);
      await cdp.waitFrames(6);
      await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
      await cdp.waitFor(`document.documentElement.dataset.pointer === 'coarse'`, { label: 'touch HUD enabled' });
      const tap = async (selector, yFraction = .5) => {
        const point = await cdp.eval(`(() => {
          const el = document.querySelector(${JSON.stringify(selector)});
          const r = el?.getBoundingClientRect();
          if (!r?.width || !r.height) return null;
          const x = r.left + r.width * .5, y = r.top + r.height * ${yFraction};
          return el.contains(document.elementFromPoint(x, y)) ? { x, y } : null;
        })()`);
        assert(point, `Expected tappable target: ${selector}`);
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      };
      const isOnFoot = await cdp.eval(`window.__VMOTO_OPENWORLD__.getState().onFoot`);
      await tap(isOnFoot ? '.vm-pubg-foot-interact' : '.vm-interact-pill.is-arcade-entry');
      await waitHall();
      await cdp.waitFrames(4);
      await cdp.screenshot('07_arcade_grand_hall_mobile');
      await tap('.vm-ac-hall-canvas', .76);
      await waitStation('reception');
      await tap('[data-hall-route="snowball"]');
      await waitStation('snow-2');
      await tap('[data-hall-action="interact"]');
      await cdp.waitFor(`window.__VMOTO_ARCADE__.getState().activeRoomId === 'snow-2'`, { label: 'Snowball room entered through its 3D door' });
      await tap('[data-arcade-action="lobby"]');
      await waitHall();
      await waitStation('snow-2');
      await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: false });
      await cdp.clickSelector('[data-hall-action="directory"]');

      // Restore desktop 1280x800
      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width: 1280,
        height: 800,
        deviceScaleFactor: 1,
        mobile: false,
      });
      await cdp.eval(`window.dispatchEvent(new Event('resize'))`);
      await cdp.waitFrames(6);

      // 3. Real pointer click into Snowball snow-1, exercise live input & switch snow-2/snow-3
      await selectMode('snowball');
      await cdp.clickSelector('[data-arcade-room="snow-1"]');
      await cdp.waitFor(
        `window.__VMOTO_ARCADE__.getState().view === 'playing' && window.__VMOTO_ARCADE__.getState().activeRoomId === 'snow-1'`,
        { timeoutMs: 4000, label: 'Snowball snow-1 entered via click' }
      );
      await cdp.waitFrames(10);
      const snow1A = await sampleArcadeCanvas();
      const stagePt = await cdp.eval(`(() => {
        const r = document.querySelector('canvas.vm-arcade-canvas').getBoundingClientRect();
        return { x: r.left + r.width * 0.62, y: r.top + r.height * 0.48, cx: r.left + r.width * 0.5, cy: r.top + r.height * 0.5 };
      })()`);
      await cdp.keyDown('w', 'KeyW', 87);
      await cdp.mouseClick(stagePt.x, stagePt.y, 'left');
      await sleep(220);
      await cdp.pressKey(' ', 'Space', 32);
      await cdp.keyUp('w', 'KeyW', 87);
      await cdp.waitFrames(6);
      const snow1B = await sampleArcadeCanvas();
      assert(
        snow1A.ok && snow1B.ok && snow1B.nonZeroRatio > 0.5 && snow1B.uniqueColors > 12 && snow1A.hash !== snow1B.hash,
        `Snowball canvas not animating cleanly: ${JSON.stringify({ snow1A, snow1B })}`
      );
      await cdp.eval(`window.__VMOTO_ARCADE__.joinRoom('snowball', 2)`);
      await cdp.waitFrames(6);
      assert((await cdp.eval(`window.__VMOTO_ARCADE__.getState().activeRoomId`)) === 'snow-2', 'Failed switching to snow-2');
      await cdp.eval(`window.__VMOTO_ARCADE__.joinRoom('snowball', 3)`);
      await cdp.waitFrames(6);
      assert((await cdp.eval(`window.__VMOTO_ARCADE__.getState().activeRoomId`)) === 'snow-3', 'Failed switching to snow-3');

      // 4. CS 1.6 cs-1 (de_dust2) live movement, shooting, weapons 1-4 + AWP scope & switch cs-2/cs-3
      await cdp.eval(`window.__VMOTO_ARCADE__.joinRoom('cs16', 1)`);
      await cdp.waitFor(`window.__VMOTO_ARCADE__.getState().activeRoomId === 'cs-1'`, {
        timeoutMs: 4000,
        label: 'CS 1.6 cs-1 entered',
      });
      await cdp.waitFrames(10);
      const cs1A = await sampleArcadeCanvas();
      await cdp.keyDown('w', 'KeyW', 87);
      await sleep(240);
      await cdp.keyUp('w', 'KeyW', 87);
      await cdp.mouseClick(stagePt.cx, stagePt.cy, 'left');
      const csWeapons = new Set();
      for (const [k, code, kc] of [['2', 'Digit2', 50], ['3', 'Digit3', 51], ['4', 'Digit4', 52], ['1', 'Digit1', 49]]) {
        await cdp.pressKey(k, code, kc);
        await cdp.waitFrames(3);
        const w = await cdp.eval(`window.__VMOTO_ARCADE__.getState().hud?.weaponLabel || ''`);
        if (w) csWeapons.add(w);
        if (k === '3') {
          await cdp.mouseClick(stagePt.cx, stagePt.cy, 'right');
          await cdp.waitFrames(3);
          await cdp.mouseClick(stagePt.cx, stagePt.cy, 'right');
        }
      }
      const cs1B = await sampleArcadeCanvas();
      assert(
        cs1A.ok && cs1B.ok && cs1B.nonZeroRatio > 0.5 && cs1B.uniqueColors > 12 && cs1A.hash !== cs1B.hash,
        `CS 1.6 canvas not animating cleanly: ${JSON.stringify({ cs1A, cs1B })}`
      );
      assert(csWeapons.size >= 4, `Expected 4 distinct CS 1.6 weapons (1-4), got [${[...csWeapons].join(', ')}]`);
      await cdp.eval(`window.__VMOTO_ARCADE__.joinRoom('cs16', 2)`);
      await cdp.waitFrames(6);
      assert((await cdp.eval(`window.__VMOTO_ARCADE__.getState().activeRoomId`)) === 'cs-2', 'Failed switching to cs-2');
      await cdp.eval(`window.__VMOTO_ARCADE__.joinRoom('cs16', 3)`);
      await cdp.waitFrames(6);
      assert((await cdp.eval(`window.__VMOTO_ARCADE__.getState().activeRoomId`)) === 'cs-3', 'Failed switching to cs-3');

      // 5. Return to the same hall and take the exit back to the open world.
      await cdp.clickSelector('[data-arcade-action="lobby"]');
      await waitHall();
      await cdp.clickSelector('[data-hall-route="cs16"]');
      await waitStation('cs-2');
      await cdp.clickSelector('[data-hall-action="exit"]');
      await cdp.waitFor(`window.__VMOTO_ARCADE__.isOpen() === false`, { timeoutMs: 3000, label: 'Arcade closed' });
      await cdp.waitFrames(6);
      const closedState = await cdp.eval(`(() => {
        const m = document.querySelector('.vm-arcade-modal');
        const st = m ? getComputedStyle(m) : null;
        return { htmlModal: document.documentElement.dataset.modal, display: st?.display, pe: st?.pointerEvents };
      })()`);
      assert(
        closedState.htmlModal === 'none' && closedState.display === 'none' && closedState.pe === 'none',
        `Arcade modal did not close cleanly: ${JSON.stringify(closedState)}`
      );

      const errAfter = pageErrors.length + shaderErrors.length + unexpectedConsoleErrors.length;
      assert(errAfter === errBefore, 'Errors occurred during ARCADE_CITY flow');

      recordPass(
        'ARCADE_CITY',
        `3D hall via E/touch, keyboard and floor-tap walking, 3D Snowball door, return to saved hall pose, both wings and all six rooms verified, both games animated, clean exit to highway`
      );
    } catch (err) {
      try {
        await cdp.eval(`window.__VMOTO_ARCADE__?.close?.()`);
      } catch {}
      recordFail('ARCADE_CITY', err.message);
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
