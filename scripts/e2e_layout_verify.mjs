#!/usr/bin/env node
/**
 * Closed-Loop Responsive Layout & Game-State Verification Suite for Vibe Moto
 *
 * Verifies BOTH visual layout geometry across all 9 display sizes (2560x1080 down to 375x667)
 * AND real bidirectional coupling between live game logic and contextual HUD layout:
 *   - Suite 1: Boot & Room Lobby <-> Live Riding Closed-Loop
 *   - Suite 2: Progressive Disclosure / Utility Drawer & Modals Closed-Loop
 *   - Suite 3: On-Track <-> Off-Track & On-Foot Build Mode Closed-Loop (incl. Z swap)
 *   - Suite 4: Combat / Relic / Skill Closed-Loop (idle -> relic -> cast -> upgrade -> exit)
 *   - Suite 5: Dynamic Resize & Orientation Flip Mid-Gameplay (zero reload, state preserved)
 *   - Suite 6: Full 9-Viewport x 3-State Hard Geometric & Cleanliness Sweep
 *
 * Zero external npm dependencies: uses Node 22+ built-in WebSocket + fetch against
 * headless Chrome DevTools Protocol (CDP) serving `dist/` via temporary `vite preview`.
 *
 * Usage:
 *   npm run test:layout
 *   node scripts/e2e_layout_verify.mjs [--skip-build] [--combat-only] [--port=5312] [--screenshots=/path/to/dir]
 */

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT_DIR, 'dist');

function parseArgValue(prefix, fallback) {
  const match = process.argv.find((a) => a.startsWith(prefix));
  return match ? match.slice(prefix.length) : fallback;
}

const SKIP_BUILD = process.argv.includes('--skip-build');
const COMBAT_ONLY = process.argv.includes('--combat-only');
const PREVIEW_PORT = Number(parseArgValue('--port=', process.env.LAYOUT_PREVIEW_PORT || '5312'));
const PREVIEW_URL = `http://127.0.0.1:${PREVIEW_PORT}/`;
const SCREENSHOT_DIR = parseArgValue('--screenshots=', process.env.LAYOUT_SCREENSHOT_DIR || '');

/**
 * 9-Viewport Responsive Matrix aligned with LayoutManager priority rules
 */
const VIEWPORTS = [
  { id: 'ultrawide_2560x1080', width: 2560, height: 1080, dpr: 1, mobile: false, touch: false, expectedTier: 'wide', expectedPointer: 'fine', covCap: 18 },
  { id: 'desktop_1440x900', width: 1440, height: 900, dpr: 1, mobile: false, touch: false, expectedTier: 'desktop', expectedPointer: 'fine', covCap: 18 },
  { id: 'laptop_1280x720', width: 1280, height: 720, dpr: 1, mobile: false, touch: false, expectedTier: 'desktop', expectedPointer: 'fine', covCap: 24 },
  { id: 'tablet_land_1024x768', width: 1024, height: 768, dpr: 1, mobile: true, touch: true, expectedTier: 'tablet', expectedPointer: 'coarse', covCap: 24 },
  { id: 'tablet_port_768x1024', width: 768, height: 1024, dpr: 2, mobile: true, touch: true, expectedTier: 'tablet', expectedPointer: 'coarse', covCap: 24 },
  { id: 'mobile_land_844x390', width: 844, height: 390, dpr: 2, mobile: true, touch: true, expectedTier: 'mobile-landscape', expectedPointer: 'coarse', covCap: 28 },
  { id: 'mobile_land_667x375', width: 667, height: 375, dpr: 2, mobile: true, touch: true, expectedTier: 'mobile-landscape', expectedPointer: 'coarse', covCap: 28 },
  { id: 'mobile_port_390x844', width: 390, height: 844, dpr: 2, mobile: true, touch: true, expectedTier: 'mobile-portrait', expectedPointer: 'coarse', covCap: 28 },
  { id: 'mobile_port_375x667', width: 375, height: 667, dpr: 2, mobile: true, touch: true, expectedTier: 'mobile-portrait', expectedPointer: 'coarse', covCap: 28 },
];

const VP_BY_ID = Object.fromEntries(VIEWPORTS.map((v) => [v.id, v]));

const results = [];
const savedScreenshots = [];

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
  return (
    /\/api\//i.test(text) ||
    /broker\.emqx|mqtt|wss?:\/\/.*(emqx|hivemq|mosquitto)/i.test(text) ||
    /fonts\.googleapis\.com|fonts\.gstatic\.com/i.test(text) ||
    /Failed to load resource: the server responded with a status of 404/i.test(text) ||
    /Failed to load resource: net::ERR_FAILED/i.test(text) ||
    /WebSocket connection to .* failed/i.test(text)
  );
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
          if (msg.error) entry.reject(new Error(`CDP ${entry.method}: ${msg.error.message}`));
          else entry.resolve(msg.result);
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

  async waitFor(expression, { timeoutMs = 15000, intervalMs = 120, label = 'condition' } = {}) {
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

  async waitFrames(count = 8, timeoutMs = 5000) {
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

  async mouseClick(x, y, button = 'left') {
    const buttons = button === 'right' ? 2 : 1;
    await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none', buttons: 0 });
    await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button, buttons, clickCount: 1 });
    await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button, buttons: 0, clickCount: 1 });
  }

  async clickSelector(selector, label = selector) {
    const rect = await this.eval(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return null;
      const st = getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity) < 0.05) return null;
      if (el.closest('.vm-utility-drawer, .vm-home-card')) {
        el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      }
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height };
    })()`);
    assert(rect && rect.w > 1 && rect.h > 1, `Element not visible/clickable: ${label} (${selector})`);
    await this.mouseClick(rect.x, rect.y, 'left');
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

  async setViewport(vp) {
    await this.send('Emulation.setDeviceMetricsOverride', {
      width: vp.width,
      height: vp.height,
      deviceScaleFactor: vp.dpr,
      mobile: vp.mobile,
    });
    await this.send(
      'Emulation.setTouchEmulationEnabled',
      vp.touch ? { enabled: true, maxTouchPoints: 5 } : { enabled: false }
    );
    await this.eval(`window.dispatchEvent(new Event('resize'))`);
    await this.waitFrames(10);
  }

  async screenshot(name, caption = '') {
    if (!SCREENSHOT_DIR) return null;
    fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
    const { data } = await this.send('Page.captureScreenshot', { format: 'png' });
    const outPath = path.join(SCREENSHOT_DIR, `${name}.png`);
    fs.writeFileSync(outPath, Buffer.from(data, 'base64'));
    savedScreenshots.push({ name, path: outPath, caption });
    console.log(`    [shot] ${outPath}`);
    return outPath;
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
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      const targets = await res.json();
      const page = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      if (page) {
        const ws = new WebSocket(page.webSocketDebuggerUrl);
        await new Promise((resolve, reject) => {
          ws.addEventListener('open', resolve, { once: true });
          ws.addEventListener('error', reject, { once: true });
        });
        return new CdpClient(ws);
      }
    } catch {}
    await sleep(150);
  }
  throw new Error(`Chrome CDP endpoint not ready on port ${port}`);
}

/**
 * In-page layout geometry & state inspector.
 * Discovers atomic HUD panels via [data-hud-panel] (+ fallback selectors),
 * resolves parent/child containment cleanly, computes exact scanline rectangle-union
 * HUD coverage %, center safe-zone occlusion %, pairwise overlaps, viewport clipping,
 * interactive button clipping, and mobile touch target sizes.
 */
function buildGeometryAuditExpr(opts = {}) {
  const allowDrawer = Boolean(opts.allowDrawer);
  const allowModal = Boolean(opts.allowModal);
  return `(() => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const htmlDs = document.documentElement.dataset;
    const hudRoot = document.querySelector('.vm-hud-root');
    const rootDs = hudRoot ? hudRoot.dataset : {};
    const hudState = window.__VIBE_MOTO_HUD__?.getState?.() || null;
    const docOverflowX = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - vw;

    const isVisible = (el) => {
      if (!el || !el.isConnected) return false;
      let cur = el;
      while (cur && cur !== document.body && cur !== document.documentElement) {
        const st = getComputedStyle(cur);
        if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity) < 0.05) {
          return false;
        }
        cur = cur.parentElement;
      }
      const r = el.getBoundingClientRect();
      return r.width > 1.5 && r.height > 1.5;
    };

    // Collect candidate atomic panels via [data-hud-panel] first, plus fallback selectors
    const FALLBACK_SELECTORS = [
      '.vm-top-left',
      '.vm-utility-drawer',
      '.vm-feed',
      '.vm-nav-pill',
      '.vm-toast',
      '.vm-alert-stack',
      '.vm-sniper-picker',
      '.vm-standings',
      '.vm-minimap',
      '.vm-telemetry-bar',
      '.vm-telemetry-cluster',
      '.vm-item-tray',
      '.vm-weapons',
      '.vm-keycaps',
      '.vm-joy-left',
      '.vm-joy-right',
      '.vm-build-dock',
      '.vm-foot-touch-actions',
      '.vm-interact-pill',
      '.vfx-skill-dock',
      '.vfx-relic-hud',
      '.vfx-coop-invite',
    ];

    // Structural wrappers that only group leaf panels (should not count as panels themselves if children exist)
    const WRAPPER_PANEL_IDS = new Set(['top-center-stack']);

    const seen = new Set();
    const rawCandidates = [];

    document.querySelectorAll('[data-hud-panel]').forEach((el) => {
      const id = el.getAttribute('data-hud-panel') || '';
      if (WRAPPER_PANEL_IDS.has(id)) return;
      if (seen.has(el)) return;
      seen.add(el);
      rawCandidates.push({ el, id: id || el.className.split(' ')[0] || 'panel' });
    });

    for (const sel of FALLBACK_SELECTORS) {
      const el = document.querySelector(sel);
      if (!el || seen.has(el)) continue;
      // Skip if an ancestor or descendant is already tagged with [data-hud-panel]
      if (el.querySelector('[data-hud-panel]') || el.closest('[data-hud-panel]')) continue;
      seen.add(el);
      rawCandidates.push({ el, id: sel });
    }

    // Filter to visible leaf panels (skip wrapper containers that contain another visible candidate)
    const visibleCandidates = rawCandidates.filter(({ el, id }) => {
      if (!isVisible(el)) return false;
      if (!${JSON.stringify(allowDrawer)} && (id === 'utility-drawer' || el.classList.contains('vm-utility-drawer'))) {
        // Still record it if unexpectedly open so assertion catches it!
      }
      // Skip empty container wrappers like feed / alert-stack / item-tray when all children hidden
      if (id === 'feed' || id === 'alert-stack' || id === '.vm-feed' || id === '.vm-alert-stack') {
        const hasChild = Array.from(el.children).some((c) => isVisible(c));
        if (!hasChild) return false;
      }
      return true;
    });

    const panels = [];
    for (const cand of visibleCandidates) {
      const containsOther = visibleCandidates.some(
        (other) => other.el !== cand.el && cand.el.contains(other.el)
      );
      if (containsOther) continue;
      const r = cand.el.getBoundingClientRect();
      panels.push({
        id: cand.id,
        el: cand.el,
        left: r.left,
        top: r.top,
        right: r.right,
        bottom: r.bottom,
        w: r.width,
        h: r.height,
      });
    }

    // Exact 2D scanline rectangle-union area
    function rectUnionArea(rects) {
      if (rects.length === 0) return 0;
      const xs = Array.from(new Set(rects.flatMap((r) => [r.left, r.right]))).sort((a, b) => a - b);
      let area = 0;
      for (let i = 0; i < xs.length - 1; i++) {
        const x1 = xs[i];
        const x2 = xs[i + 1];
        if (x2 <= x1) continue;
        const ys = [];
        for (const r of rects) {
          if (r.left <= x1 && r.right >= x2 && r.bottom > r.top) {
            ys.push([r.top, r.bottom]);
          }
        }
        if (ys.length === 0) continue;
        ys.sort((a, b) => a[0] - b[0]);
        let cs = ys[0][0];
        let ce = ys[0][1];
        let yLen = 0;
        for (let j = 1; j < ys.length; j++) {
          if (ys[j][0] <= ce) ce = Math.max(ce, ys[j][1]);
          else {
            yLen += ce - cs;
            cs = ys[j][0];
            ce = ys[j][1];
          }
        }
        yLen += ce - cs;
        area += (x2 - x1) * yLen;
      }
      return area;
    }

    // Exclude drawer when computing steady-state gameplay coverage if allowDrawer is true
    const gameplayPanels = panels.filter((p) => {
      if (${JSON.stringify(allowDrawer)} && (p.id === 'utility-drawer' || p.el.classList.contains('vm-utility-drawer'))) {
        return false;
      }
      return true;
    });

    const clippedForCov = gameplayPanels
      .map((p) => ({
        left: Math.max(0, p.left),
        top: Math.max(0, p.top),
        right: Math.min(vw, p.right),
        bottom: Math.min(vh, p.bottom),
      }))
      .filter((p) => p.right > p.left && p.bottom > p.top);

    const hudCoveragePct = Number(((rectUnionArea(clippedForCov) / (vw * vh)) * 100).toFixed(2));

    // Center playfield safe zone: middle 44% width x 48% height ([28..72%]W x [26..74%]H)
    const safe = { left: vw * 0.28, right: vw * 0.72, top: vh * 0.26, bottom: vh * 0.74 };
    const safeArea = (safe.right - safe.left) * (safe.bottom - safe.top);
    const safeIntersections = [];
    const centerHits = [];
    for (const p of gameplayPanels) {
      if (p.id === 'crosshair' || p.el.classList.contains('vm-crosshair')) continue;
      // Transient 1.8s toast is allowed to sit above safe zone; if it enters safe zone it MUST be caught!
      const il = Math.max(safe.left, p.left);
      const ir = Math.min(safe.right, p.right);
      const it = Math.max(safe.top, p.top);
      const ib = Math.min(safe.bottom, p.bottom);
      if (ir - il > 2 && ib - it > 2) {
        safeIntersections.push({ left: il, top: it, right: ir, bottom: ib });
        centerHits.push(\`\${p.id}(\${Math.round(ir - il)}x\${Math.round(ib - it)})\`);
      }
    }
    const centerOcclusionPct = Number(((rectUnionArea(safeIntersections) / safeArea) * 100).toFixed(2));

    // Pairwise overlaps among gameplay panels (skip drawer when drawer is intentionally open on top)
    const overlaps = [];
    for (let i = 0; i < gameplayPanels.length; i++) {
      for (let j = i + 1; j < gameplayPanels.length; j++) {
        const a = gameplayPanels[i];
        const b = gameplayPanels[j];
        const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        if (ox > 2.5 && oy > 2.5) {
          overlaps.push(\`\${a.id} x \${b.id} (\${Math.round(ox)}x\${Math.round(oy)}px)\`);
        }
      }
    }

    // Viewport clipping for all visible panels (including drawer when open)
    const clippedPanels = [];
    for (const p of panels) {
      if (p.left < -1.5 || p.top < -1.5 || p.right > vw + 1.5 || p.bottom > vh + 1.5) {
        clippedPanels.push(
          \`\${p.id}[\${Math.round(p.left)},\${Math.round(p.top)},\${Math.round(p.right)},\${Math.round(p.bottom)}] vs \${vw}x\${vh}\`
        );
      }
    }

    // Top-bar single-row check
    const topBarEl = document.querySelector('[data-hud-panel="top-bar"]') || document.querySelector('.vm-top-left');
    const topBarRect = topBarEl && isVisible(topBarEl) ? topBarEl.getBoundingClientRect() : null;

    // Interactive button clipping & mobile touch target check
    const isInsideHScroller = (el) => {
      let cur = el.parentElement;
      while (cur && cur !== document.body) {
        const st = getComputedStyle(cur);
        if (/(auto|scroll)/.test(st.overflowX) && cur.scrollWidth > cur.clientWidth + 2) {
          return true;
        }
        cur = cur.parentElement;
      }
      return false;
    };

    const hudRoots = [document.getElementById('hud'), document.querySelector('.vfx-combat-root')].filter(Boolean);
    const visibleButtons = [];
    const clippedButtons = [];
    const smallPrimaryTargets = [];

    const PRIMARY_TOUCH_ACTIONS = new Set([
      'drawer-toggle',
      'dismount-toggle',
      'return-track',
      'toggle-skill-tray',
      'toggle-relic',
      'toggle-skill-mode',
      'quick-cast',
      'cycle-weapon',
      'close-modal',
    ]);

    for (const root of hudRoots) {
      for (const btn of root.querySelectorAll('button')) {
        if (btn.disabled) continue;
        if (!${JSON.stringify(allowModal)} && btn.closest('.vm-home-overlay, .vfx-modal-backdrop')) continue;
        if (!isVisible(btn)) continue;
        const r = btn.getBoundingClientRect();
        const action = btn.getAttribute('data-hud-action') || '';
        const label = action || btn.className.split(' ').filter(Boolean).slice(0, 2).join('.') || 'btn';
        visibleButtons.push({ label, w: Math.round(r.width), h: Math.round(r.height) });

        const inHScroller = isInsideHScroller(btn);
        const outY = r.top < -1.5 || r.bottom > vh + 1.5;
        const outX = !inHScroller && (r.left < -1.5 || r.right > vw + 1.5);
        if (outX || outY) {
          clippedButtons.push(\`\${label}[\${Math.round(r.left)},\${Math.round(r.top)},\${Math.round(r.right)},\${Math.round(r.bottom)}]\`);
        }

        if (PRIMARY_TOUCH_ACTIONS.has(action) && (r.width < 34 || r.height < 34)) {
          smallPrimaryTargets.push(\`\${action}(\${Math.round(r.width)}x\${Math.round(r.height)})\`);
        }
      }
    }

    return {
      vw,
      vh,
      docOverflowX,
      htmlTier: htmlDs.layoutTier || null,
      rootTier: rootDs.layoutTier || null,
      pointer: htmlDs.pointer || null,
      mode: htmlDs.mode || null,
      combat: htmlDs.combat || null,
      drawer: htmlDs.drawer || null,
      skillTray: htmlDs.skillTray || null,
      modal: htmlDs.modal || null,
      hudState,
      panelIds: panels.map((p) => p.id),
      topBarHeight: topBarRect ? Math.round(topBarRect.height) : 0,
      hudCoveragePct,
      centerOcclusionPct,
      centerHits,
      overlaps,
      clippedPanels,
      visibleButtonCount: visibleButtons.length,
      clippedButtons,
      smallPrimaryTargets,
    };
  })()`;
}

function assertGeometryClean(audit, vp, stateLabel, opts = {}) {
  const {
    checkCoverage = true,
    checkCenter = true,
    checkSingleRowTopBar = true,
    checkTouchTargets = vp.touch,
    covCapOverride = null,
  } = opts;

  assert(
    audit.htmlTier === vp.expectedTier,
    `[${vp.id}:${stateLabel}] Expected data-layout-tier="${vp.expectedTier}", got "${audit.htmlTier}"`
  );
  assert(
    audit.pointer === vp.expectedPointer,
    `[${vp.id}:${stateLabel}] Expected data-pointer="${vp.expectedPointer}", got "${audit.pointer}"`
  );
  assert(
    audit.docOverflowX <= 0,
    `[${vp.id}:${stateLabel}] Horizontal document overflow: +${audit.docOverflowX}px`
  );
  assert(
    audit.overlaps.length === 0,
    `[${vp.id}:${stateLabel}] HUD panel overlaps: ${audit.overlaps.join('; ')}`
  );
  assert(
    audit.clippedPanels.length === 0,
    `[${vp.id}:${stateLabel}] Clipped HUD panels: ${audit.clippedPanels.join('; ')}`
  );
  assert(
    audit.clippedButtons.length === 0,
    `[${vp.id}:${stateLabel}] Clipped buttons: ${audit.clippedButtons.slice(0, 6).join('; ')}`
  );

  if (checkCenter) {
    assert(
      audit.centerOcclusionPct === 0,
      `[${vp.id}:${stateLabel}] Center playfield occluded by ${audit.centerOcclusionPct}%: ${audit.centerHits.join(', ')}`
    );
  }

  if (checkCoverage) {
    const cap = covCapOverride ?? vp.covCap;
    assert(
      audit.hudCoveragePct <= cap,
      `[${vp.id}:${stateLabel}] HUD coverage ${audit.hudCoveragePct}% exceeds tier cap ${cap}% (panels: ${audit.panelIds.join(', ')})`
    );
  }

  if (checkSingleRowTopBar && audit.topBarHeight > 0) {
    const maxTopH = vp.touch ? 52 : 56;
    assert(
      audit.topBarHeight <= maxTopH,
      `[${vp.id}:${stateLabel}] Top bar wrapped / too tall: ${audit.topBarHeight}px > ${maxTopH}px`
    );
  }

  if (checkTouchTargets) {
    assert(
      audit.smallPrimaryTargets.length === 0,
      `[${vp.id}:${stateLabel}] Undersized mobile touch targets (<34px): ${audit.smallPrimaryTargets.join(', ')}`
    );
  }
}

async function resetToCleanRiding(cdp) {
  await cdp.eval(`(() => {
    // Close any open modals
    document.querySelectorAll('.vm-home-overlay.is-open').forEach((dlg) => {
      const closeBtn = dlg.querySelector('[data-hud-action="close-modal"]') ||
        Array.from(dlg.querySelectorAll('button')).find((b) => b.textContent?.trim() === '✕');
      if (closeBtn) closeBtn.click();
    });
    if (window.__vibeVfx?.getState()?.relic?.active) window.__vibeVfx.stopRelic();
    window.__vibeVfx?.disarm?.();
    if (window.__VMOTO_OPENWORLD__?.getState()?.onFoot) window.__VMOTO_OPENWORLD__.dismount();
    window.__VMOTO_OPENWORLD__?.returnToTrack?.();
    // Ensure drawer closed
    if (document.documentElement.dataset.drawer === 'open') {
      document.querySelector('[data-hud-action="drawer-toggle"]')?.click();
    }
    // Collapse skill tray if expanded
    if (document.documentElement.dataset.skillTray === 'expanded') {
      document.querySelector('[data-hud-action="toggle-skill-tray"]')?.click();
    }
  })()`);
  await cdp.waitFrames(10);
}

async function inspectOpenModal(cdp, modalLabel) {
  return cdp.eval(`(() => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const modalAttr = document.documentElement.dataset.modal || null;
    const dlg =
      document.querySelector('.vm-home-overlay.is-open') ||
      document.querySelector('.vfx-modal-backdrop.is-visible');
    if (!dlg) return { open: false, modalAttr };
    const card =
      dlg.querySelector('.vm-home-card') ||
      dlg.querySelector('.vfx-gameover-card') ||
      dlg.querySelector('.vfx-upgrade-grid') ||
      dlg;
    const r = card.getBoundingClientRect();
    const dlgZ = parseInt(getComputedStyle(dlg).zIndex || '0', 10) || 0;
    const skillDock = document.querySelector('.vfx-skill-dock');
    const skillSt = skillDock ? getComputedStyle(skillDock) : null;
    const skillHiddenBehindModal =
      !skillSt || skillSt.visibility === 'hidden' || skillSt.display === 'none' || parseFloat(skillSt.opacity) < 0.05;
    return {
      label: ${JSON.stringify(modalLabel)},
      open: true,
      modalAttr,
      vw,
      vh,
      w: Math.round(r.width),
      h: Math.round(r.height),
      left: Math.round(r.left),
      top: Math.round(r.top),
      right: Math.round(r.right),
      bottom: Math.round(r.bottom),
      clipped: r.left < -2 || r.top < -2 || r.right > vw + 2 || r.bottom > vh + 2,
      scrollOverflowX: card.scrollWidth - card.clientWidth,
      dlgZ,
      skillHiddenBehindModal,
    };
  })()`);
}

async function main() {
  if (!SKIP_BUILD) {
    runBuild();
  }
  assert(fs.existsSync(path.join(DIST_DIR, 'index.html')), 'dist/index.html missing — run build first');

  const chromeBin = findChromeBinary();
  const cdpPort = await getFreePort();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vm-layout-verify-'));

  let previewProc = null;
  let chromeProc = null;
  let cdp = null;

  const cleanup = () => {
    if (cdp) {
      cdp.close();
      cdp = null;
    }
    if (chromeProc && !chromeProc.killed) {
      try { chromeProc.kill('SIGKILL'); } catch {}
    }
    if (previewProc && !previewProc.killed) {
      try { previewProc.kill('SIGTERM'); } catch {}
      setTimeout(() => {
        try { previewProc?.kill('SIGKILL'); } catch {}
      }, 600).unref();
    }
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {}
  };

  process.on('SIGINT', () => { cleanup(); process.exit(130); });
  process.on('SIGTERM', () => { cleanup(); process.exit(143); });

  try {
    console.log(`\n[2/2] Starting vite preview on :${PREVIEW_PORT} & headless Chrome (CDP :${cdpPort})...`);
    previewProc = spawn(
      'npx',
      ['vite', 'preview', '--host', '127.0.0.1', '--port', String(PREVIEW_PORT), '--strictPort'],
      { cwd: ROOT_DIR, stdio: ['ignore', 'pipe', 'pipe'] }
    );
    await waitForHttp(PREVIEW_URL, 15000);

    chromeProc = spawn(
      chromeBin,
      [
        '--headless=new',
        `--remote-debugging-port=${cdpPort}`,
        `--user-data-dir=${userDataDir}`,
        '--window-size=1440,900',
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
    await cdp.send('Log.enable');
    await cdp.send('Fetch.enable', {
      patterns: [
        { urlPattern: '*fonts.googleapis.com*' },
        { urlPattern: '*fonts.gstatic.com*' },
      ],
    });
    cdp.on('Fetch.requestPaused', (params) => {
      cdp.send('Fetch.failRequest', { requestId: params.requestId, errorReason: 'Aborted' }).catch(() => {});
    });

    const pageErrors = [];
    const shaderErrors = [];
    const consoleErrors = [];

    const checkShader = (txt) => {
      if (/THREE\.WebGLProgram|shader error|GL_INVALID|Failed to compile|WEBGL.*error/i.test(txt)) {
        shaderErrors.push(txt);
      }
    };

    cdp.on('Runtime.exceptionThrown', (params) => {
      pageErrors.push(
        params.exceptionDetails?.exception?.description ||
          params.exceptionDetails?.text ||
          JSON.stringify(params.exceptionDetails)
      );
    });
    cdp.on('Runtime.consoleAPICalled', (params) => {
      const txt = (params.args || []).map((a) => a.value ?? a.description ?? '').join(' ').trim();
      if (!txt) return;
      checkShader(txt);
      if (params.type === 'error' && !isIgnorableOfflinePreviewError(txt)) consoleErrors.push(txt);
    });
    cdp.on('Log.entryAdded', (params) => {
      const entry = params.entry || {};
      const txt = `${entry.source || ''}: ${entry.text || ''} (${entry.url || ''})`;
      checkShader(txt);
      if (entry.level === 'error' && !isIgnorableOfflinePreviewError(txt)) consoleErrors.push(txt);
    });

    await cdp.setViewport(VP_BY_ID.desktop_1440x900);
    await cdp.send('Page.navigate', { url: PREVIEW_URL });
    await cdp.waitFor(
      `Boolean(window.__VMOTO_OPENWORLD__ && window.__vibeVfx && window.__vibeSync && window.__VIBE_MOTO_HUD__ && document.querySelector('.vm-hud-root'))`,
      { timeoutMs: 25000, label: 'Vibe Moto HUD & game globals' }
    );
    await sleep(900);
    await cdp.waitFrames(12);

    console.log('\n=== Closed-Loop Responsive Layout Verification Suite ===\n');

    // =========================================================================
    // SUITE 1: Boot & Room Lobby <-> Live Riding Closed-Loop
    // =========================================================================
    if (!COMBAT_ONLY) try {
      await cdp.setViewport(VP_BY_ID.desktop_1440x900);
      await resetToCleanRiding(cdp);

      const bootAudit = await cdp.eval(buildGeometryAuditExpr());
      assert(bootAudit.hudState, 'window.__VIBE_MOTO_HUD__.getState() missing');
      assert(bootAudit.mode === 'riding', `Expected boot mode="riding", got "${bootAudit.mode}"`);
      assert(bootAudit.drawer === 'closed', `Expected boot drawer="closed", got "${bootAudit.drawer}"`);
      assert(bootAudit.skillTray === 'collapsed', `Expected boot skillTray="collapsed", got "${bootAudit.skillTray}"`);
      assert(bootAudit.modal === 'none', `Expected boot modal="none", got "${bootAudit.modal}"`);
      assert(
        bootAudit.hudState.tier === bootAudit.htmlTier && bootAudit.hudState.mode === bootAudit.mode,
        `__VIBE_MOTO_HUD__ out of sync with DOM dataset`
      );
      assertGeometryClean(bootAudit, VP_BY_ID.desktop_1440x900, 'boot-riding');

      // Real throttle + nitro drives game physics speed AND HUD speedometer readout
      await cdp.eval(`window.__VMOTO_OPENWORLD__.returnToTrack()`);
      await cdp.waitFrames(6);
      const speedBefore = await cdp.eval(`window.__vibeSync.localPose.speed`);
      await cdp.keyDown('w', 'KeyW', 87);
      await cdp.keyDown('Shift', 'ShiftLeft', 16);
      let peakSpeed = speedBefore;
      let peakHudSpeed = 0;
      for (let i = 0; i < 8; i++) {
        await cdp.waitFrames(6);
        const sample = await cdp.eval(`({
          speed: window.__vibeSync.localPose.speed,
          hudSpeed: parseInt(document.querySelector('.vm-speed-val')?.textContent?.trim() || '0', 10),
        })`);
        if (sample.speed > peakSpeed) peakSpeed = sample.speed;
        if (sample.hudSpeed > peakHudSpeed) peakHudSpeed = sample.hudSpeed;
      }
      await cdp.keyUp('Shift', 'ShiftLeft', 16);
      await cdp.keyUp('w', 'KeyW', 87);
      const rideCheck = { speed: peakSpeed, hudSpeed: peakHudSpeed };
      assert(
        rideCheck.speed > speedBefore + 4 && rideCheck.hudSpeed >= 40,
        `Expected live riding throttle to increase speed & HUD readout (before=${speedBefore}, peakPhys=${rideCheck.speed}, peakHud=${rideCheck.hudSpeed})`
      );

      // Open Drawer -> open Room Lobby modal -> verify input blocked & gameplay docks suppressed
      await cdp.clickSelector('[data-hud-action="drawer-toggle"]', 'drawer toggle');
      await cdp.waitFor(`document.documentElement.dataset.drawer === 'open'`, { timeoutMs: 3000, label: 'drawer open' });
      await cdp.clickSelector('[data-hud-action="open-home"]', 'room lobby launcher');
      await cdp.waitFor(`document.documentElement.dataset.modal === 'home'`, { timeoutMs: 3000, label: 'home modal open' });
      await cdp.waitFrames(6);

      const lobbyModal = await inspectOpenModal(cdp, 'home-lobby');
      assert(lobbyModal.open && lobbyModal.modalAttr === 'home', `Room Lobby modal failed to open: ${JSON.stringify(lobbyModal)}`);
      assert(!lobbyModal.clipped && lobbyModal.scrollOverflowX <= 2, `Room Lobby modal clipped/overflowed: ${JSON.stringify(lobbyModal)}`);
      assert(lobbyModal.skillHiddenBehindModal, 'Gameplay skill dock remained visible behind Room Lobby modal');
      assert(
        (await cdp.eval(`document.documentElement.dataset.drawer`)) === 'closed',
        'Drawer did not auto-close after launching Room Lobby modal'
      );

      // Verify modal blocks gameplay throttle input while open (no acceleration under KeyW+Shift)
      const speedModalStart = await cdp.eval(`window.__vibeSync.localPose.speed`);
      await cdp.keyDown('w', 'KeyW', 87);
      await cdp.keyDown('Shift', 'ShiftLeft', 16);
      await sleep(350);
      const speedModalEnd = await cdp.eval(`window.__vibeSync.localPose.speed`);
      await cdp.keyUp('Shift', 'ShiftLeft', 16);
      await cdp.keyUp('w', 'KeyW', 87);
      assert(
        speedModalEnd <= speedModalStart + 1.5,
        `Gameplay throttle was NOT blocked while Room Lobby modal was open (start=${speedModalStart}, end=${speedModalEnd})`
      );

      // Close Room Lobby via Escape and verify clean return to riding & zero focus trap
      await cdp.pressKey('Escape', 'Escape', 27);
      await cdp.waitFor(`document.documentElement.dataset.modal === 'none'`, { timeoutMs: 3000, label: 'home modal closed' });
      await cdp.waitFrames(6);
      const focusTrapped = await cdp.eval(`Boolean(document.activeElement?.closest?.('.vm-home-overlay'))`);
      assert(!focusTrapped, 'Keyboard focus trapped inside hidden Room Lobby modal');

      await cdp.screenshot('verify_1440x900_riding', '1440x900 clean riding HUD');
      recordPass(
        'Suite 1: Boot & Room Lobby <-> Live Riding Closed-Loop',
        `1440x900 riding cov=${bootAudit.hudCoveragePct}% (<=18%), 0% center occ, speed=${rideCheck.speed.toFixed(1)} (HUD ${rideCheck.hudSpeed}), Room Lobby open/pause/close OK`
      );
    } catch (err) {
      recordFail('Suite 1: Boot & Room Lobby <-> Live Riding Closed-Loop', err.message);
    }

    // =========================================================================
    // SUITE 2: Progressive Disclosure / Utility Drawer & Modals Closed-Loop
    // =========================================================================
    if (!COMBAT_ONLY) try {
      const testedTiers = [];
      for (const vpId of ['desktop_1440x900', 'mobile_port_390x844']) {
        const vp = VP_BY_ID[vpId];
        await cdp.setViewport(vp);
        await resetToCleanRiding(cdp);

        // Secondary launchers must be tucked away (hidden) before opening drawer
        const hiddenLaunchers = await cdp.eval(`(() => {
          const ids = ['open-map', 'open-shop', 'open-avatar-studio', 'open-ai-builder', 'open-server'];
          const visible = [];
          for (const id of ids) {
            const el = document.querySelector('[data-hud-action="' + id + '"]');
            if (!el) continue;
            let vis = true;
            let cur = el;
            while (cur && cur !== document.body) {
              const st = getComputedStyle(cur);
              if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity) < 0.05) { vis = false; break; }
              cur = cur.parentElement;
            }
            const r = el.getBoundingClientRect();
            if (vis && r.width > 1 && r.height > 1) visible.push(id);
          }
          return visible;
        })()`);
        assert(
          hiddenLaunchers.length === 0,
          `[${vpId}] Secondary launchers exposed on default HUD (must be inside drawer): ${hiddenLaunchers.join(', ')}`
        );

        // Open drawer via real click
        await cdp.clickSelector('[data-hud-action="drawer-toggle"]', `${vpId} drawer toggle`);
        await cdp.waitFor(`document.documentElement.dataset.drawer === 'open'`, { timeoutMs: 3000, label: `${vpId} drawer open` });
        await cdp.waitFrames(6);

        const drawerAudit = await cdp.eval(buildGeometryAuditExpr({ allowDrawer: true }));
        assert(
          drawerAudit.clippedPanels.length === 0,
          `[${vpId}] Utility drawer clipped outside viewport: ${drawerAudit.clippedPanels.join('; ')}`
        );
        if (vpId === 'desktop_1440x900') {
          await cdp.screenshot('verify_1440x900_drawer', '1440x900 utility drawer open');
        } else {
          await cdp.screenshot('verify_390x844_drawer', '390x844 mobile utility drawer open');
        }

        // Launch World Map -> Economy -> Avatar Studio from drawer and close each cleanly
        for (const [action, expectedModal] of [
          ['open-map', 'map'],
          ['open-shop', 'economy'],
          ['open-avatar-studio', 'avatar'],
        ]) {
          if ((await cdp.eval(`document.documentElement.dataset.drawer`)) !== 'open') {
            await cdp.clickSelector('[data-hud-action="drawer-toggle"]', `${vpId} re-open drawer`);
            await cdp.waitFor(`document.documentElement.dataset.drawer === 'open'`, { timeoutMs: 3000, label: 'drawer reopen' });
            await cdp.waitFrames(4);
          }
          await cdp.clickSelector(`[data-hud-action="${action}"]`, `${vpId} ${action}`);
          await cdp.waitFor(`document.documentElement.dataset.modal === ${JSON.stringify(expectedModal)}`, {
            timeoutMs: 4000,
            label: `${vpId} modal ${expectedModal} open`,
          });
          await cdp.waitFrames(8);

          const m = await inspectOpenModal(cdp, `${vpId}:${expectedModal}`);
          assert(m.open && !m.clipped, `[${vpId}] Modal ${expectedModal} clipped: ${JSON.stringify(m)}`);
          assert(
            m.scrollOverflowX <= 4,
            `[${vpId}] Modal ${expectedModal} horizontal overflow +${m.scrollOverflowX}px`
          );
          assert(m.skillHiddenBehindModal, `[${vpId}] Gameplay dock visible behind ${expectedModal} modal`);

          await cdp.pressKey('Escape', 'Escape', 27);
          await cdp.waitFor(`document.documentElement.dataset.modal === 'none'`, {
            timeoutMs: 4000,
            label: `${vpId} modal ${expectedModal} closed`,
          });
          await cdp.waitFrames(5);
        }

        testedTiers.push(vpId);
      }

      // Also verify narrow 375x667 WebSSH modal (previously overflowed connRow1!)
      await cdp.setViewport(VP_BY_ID.mobile_port_375x667);
      await resetToCleanRiding(cdp);
      await cdp.eval(`window.__VMOTO_OPENWORLD__.openSsh()`);
      await cdp.waitFor(`document.documentElement.dataset.modal === 'ssh'`, { timeoutMs: 3000, label: 'ssh modal open' });
      await cdp.waitFrames(6);
      const sshModal = await inspectOpenModal(cdp, '375x667:ssh');
      assert(sshModal.open && !sshModal.clipped && sshModal.scrollOverflowX <= 4, `WebSSH modal overflowed at 375x667: ${JSON.stringify(sshModal)}`);
      await cdp.pressKey('Escape', 'Escape', 27);
      await cdp.waitFor(`document.documentElement.dataset.modal === 'none'`, { timeoutMs: 3000, label: 'ssh modal closed' });

      recordPass(
        'Suite 2: Progressive Disclosure Drawer & Modals Closed-Loop',
        `Verified drawer collapsed by default, 0 clipping, Map/Economy/Avatar Studio round-trips on [${testedTiers.join(', ')}] + WebSSH 375x667 fit OK`
      );
    } catch (err) {
      recordFail('Suite 2: Progressive Disclosure Drawer & Modals Closed-Loop', err.message);
    }

    // =========================================================================
    // SUITE 3: On-Track <-> Off-Track & On-Foot Build Mode Closed-Loop
    // =========================================================================
    if (!COMBAT_ONLY) try {
      const checkedVps = [];
      for (const vpId of ['desktop_1440x900', 'tablet_land_1024x768', 'mobile_land_844x390', 'mobile_port_390x844']) {
        const vp = VP_BY_ID[vpId];
        await cdp.setViewport(vp);
        await resetToCleanRiding(cdp);

        // Dismount via real HUD button click
        await cdp.clickSelector('[data-hud-action="dismount-toggle"]', `${vpId} dismount button`);
        await cdp.waitFor(`window.__VMOTO_OPENWORLD__.getState().onFoot === true && document.documentElement.dataset.mode === 'on-foot'`, {
          timeoutMs: 4000,
          label: `${vpId} on-foot mode`,
        });
        await cdp.waitFrames(10);

        const onFootAudit = await cdp.eval(buildGeometryAuditExpr());
        assert(onFootAudit.mode === 'on-foot', `[${vpId}] Expected data-mode="on-foot", got "${onFootAudit.mode}"`);
        assert(
          onFootAudit.panelIds.includes('build-dock') || onFootAudit.panelIds.includes('.vm-build-dock'),
          `[${vpId}] Expected build-dock visible on-foot, saw panels: ${onFootAudit.panelIds.join(', ')}`
        );
        assert(
          !onFootAudit.panelIds.includes('telemetry') && !onFootAudit.panelIds.includes('weapons'),
          `[${vpId}] Ghost riding telemetry/weapons leaked into on-foot mode: ${onFootAudit.panelIds.join(', ')}`
        );
        assertGeometryClean(onFootAudit, vp, 'on-foot');

        if (vpId === 'desktop_1440x900') {
          await cdp.screenshot('verify_1440x900_onfoot', '1440x900 on-foot build bar');
        } else if (vpId === 'mobile_land_844x390') {
          await cdp.screenshot('verify_844x390_onfoot', '844x390 landscape on-foot clear crosshair');
        }

        // Test KeyZ build <-> skill mutual-exclusion swap on desktop & mobile landscape
        if (vpId === 'desktop_1440x900' || vpId === 'mobile_land_844x390') {
          await cdp.pressKey('`', 'Backquote', 192);
          await cdp.waitFor(`window.__vibeVfx.getState().skillModeEnabled === true`, {
            timeoutMs: 3000,
            label: `${vpId} Backquote skill mode`,
          });
          await cdp.waitFrames(8);
          const onFootSkillAudit = await cdp.eval(buildGeometryAuditExpr());
          assertGeometryClean(onFootSkillAudit, vp, 'on-foot-skill-swap');

          await cdp.pressKey('`', 'Backquote', 192);
          await cdp.waitFor(`window.__vibeVfx.getState().skillModeEnabled === false`, {
            timeoutMs: 3000,
            label: `${vpId} Z back to build mode`,
          });
          await cdp.waitFrames(6);
        }

        // Remount via real HUD button click
        await cdp.clickSelector('[data-hud-action="dismount-toggle"]', `${vpId} remount button`);
        await cdp.waitFor(`window.__VMOTO_OPENWORLD__.getState().onFoot === false`, {
          timeoutMs: 4000,
          label: `${vpId} remounted`,
        });
        await cdp.waitFrames(10);

        const remountAudit = await cdp.eval(buildGeometryAuditExpr());
        assert(
          !remountAudit.panelIds.includes('build-dock') && !remountAudit.panelIds.includes('.vm-build-dock'),
          `[${vpId}] Ghost build-dock leaked after remount: ${remountAudit.panelIds.join(', ')}`
        );
        assertGeometryClean(remountAudit, vp, 'remount-riding');
        checkedVps.push(`${vpId}(cov=${onFootAudit.hudCoveragePct}%)`);
      }

      recordPass(
        'Suite 3: On-Foot Build Mode & Backquote-Swap Closed-Loop',
        `Dismount -> build dock -> Backquote-swap -> remount verified with 0 overlaps & 0% center occ on [${checkedVps.join(', ')}]`
      );
    } catch (err) {
      recordFail('Suite 3: On-Foot Build Mode & Backquote-Swap Closed-Loop', err.message);
    }

    // =========================================================================
    // SUITE 4: Combat / Relic / Skill Closed-Loop
    // =========================================================================
    try {
      const combatSummaries = [];
      for (const vpId of ['desktop_1440x900', 'mobile_land_844x390', 'mobile_port_390x844']) {
        const vp = VP_BY_ID[vpId];
        await cdp.setViewport(vp);
        await resetToCleanRiding(cdp);

        // Idle cruising: combat idle, skill tray collapsed, relic HUD hidden
        const idleAudit = await cdp.eval(buildGeometryAuditExpr());
        assert(idleAudit.combat === 'idle', `[${vpId}] Expected idle combat, got "${idleAudit.combat}"`);
        assert(idleAudit.skillTray === 'collapsed', `[${vpId}] Expected collapsed skill tray while cruising, got "${idleAudit.skillTray}"`);
        assert(!idleAudit.panelIds.includes('relic-hud'), `[${vpId}] Relic HUD visible while idle`);

        // Enter Relic combat via real UI button click
        await cdp.clickSelector(vp.touch ? '[data-vfx-mobile-relic-toggle]' : '[data-vfx-relic-toggle]', `${vpId} start relic btn`);
        await cdp.waitFor(
          `window.__vibeVfx.getState().relic.active === true && document.documentElement.dataset.combat === 'relic' && document.documentElement.dataset.skillTray === 'expanded'`,
          { timeoutMs: 4000, label: `${vpId} relic combat active` }
        );
        await cdp.waitFrames(12);

        const combatAudit = await cdp.eval(buildGeometryAuditExpr());
        assert(combatAudit.panelIds.includes('relic-hud'), `[${vpId}] Relic HUD missing during active relic wave`);
        if (!COMBAT_ONLY) assertGeometryClean(combatAudit, vp, 'relic-combat');

        if (vpId === 'desktop_1440x900') {
          await cdp.screenshot('verify_1440x900_combat', '1440x900 active Relic combat HUD');
        } else if (vpId === 'mobile_land_844x390') {
          await cdp.screenshot('verify_844x390_combat', '844x390 mobile landscape Relic combat');
        } else if (vpId === 'mobile_port_390x844') {
          await cdp.screenshot('verify_390x844_combat', '390x844 mobile portrait Relic combat');
        }

        // Cast a skill and verify cooldown/active VFX state updates
        const castOk = await cdp.eval(`window.__vibeVfx.castSkill('frost_lance', { resetCooldown: true, distance: 14 })`);
        assert(castOk === true, `[${vpId}] castSkill('frost_lance') failed`);
        await cdp.waitFrames(6);
        const cdCooling = await cdp.eval(
          `document.querySelector('.vfx-skill-slot[data-ability-id="frost_lance"]')?.classList.contains('is-cooling') || false`
        );
        assert(cdCooling, `[${vpId}] Expected frost_lance slot to show active cooldown state after cast`);

        // Upgrade offers are non-modal: all three cards are clickable without taking the controls.
        await cdp.eval(`window.__vibeVfx.triggerUpgradeModal()`);
        await cdp.waitFor(`document.querySelector('[data-vfx-upgrade-modal].is-visible') !== null`, { timeoutMs: 3000, label: `${vpId} upgrade panel` });
        const upgradeLayout = await cdp.eval(`(() => {
          const panel = document.querySelector('[data-vfx-upgrade-modal].is-visible');
          const cards = Array.from(panel.querySelectorAll('button'));
          const bounds = panel.getBoundingClientRect();
          const targets = cards.map((card) => {
            const r = card.getBoundingClientRect();
            const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
            const fits = r.height >= 43 && r.width > 0 && r.left >= bounds.left && r.top >= bounds.top &&
              r.right <= bounds.right && r.bottom <= Math.min(bounds.bottom, innerHeight);
            return { fits, reachable: card.contains(hit), hit: hit?.className, top: r.top, height: r.height };
          });
          return {
            passive: !window.__vibeVfx.getState().modalOpen && document.documentElement.dataset.modal === 'none',
            usable: targets.length === 3 && targets.every((target) => target.fits && target.reachable),
            targets,
          };
        })()`);
        await cdp.screenshot(`verify_${vp.width}x${vp.height}_upgrade`, `${vpId} non-modal upgrade picker`);
        assert(upgradeLayout.passive && upgradeLayout.usable, `[${vpId}] Upgrade panel blocks controls or is clipped: ${JSON.stringify(upgradeLayout)}`);
        if (vpId === 'desktop_1440x900') {
          const before = await cdp.eval(`window.__vmDebug.getLocalPlayerState()`);
          await cdp.keyDown('w', 'KeyW', 87);
          try {
            await cdp.waitFor(`(() => { const p = window.__vmDebug.getLocalPlayerState(); return Math.hypot(p.wx - ${before.wx}, p.ws - ${before.ws}) > 1; })()`,
              { timeoutMs: 2500, label: 'player movement with upgrade panel' });
          } finally {
            await cdp.keyUp('w', 'KeyW', 87);
          }
        }
        if (vp.touch) {
          const point = await cdp.eval(`(() => { const r = document.querySelector('.vfx-upgrade-card').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        } else {
          await cdp.clickSelector('.vfx-upgrade-card', `${vpId} upgrade card #1`);
        }
        await cdp.waitFor(`!document.querySelector('[data-vfx-upgrade-modal].is-visible') && window.__vibeVfx.getState().relic.appliedUpgrades.length === 1`,
          { timeoutMs: 3000, label: `${vpId} upgrade chosen` });

        if (vpId === 'desktop_1440x900') {
          const cast = (id) => `window.__vibeVfx.castSkill('${id}', { ignoreNitroCost: false })`;
          const heatCheck = await cdp.eval(`[${cast('rift_sever')}, ${cast('solar_phoenix')}, ${cast('cinder_fall')}, ${cast('storm_lance')}]`);
          assert(JSON.stringify(heatCheck) === '[true,true,true,false]', `Unexpected overheat gate: ${JSON.stringify(heatCheck)}`);
          await cdp.waitFor(`document.querySelector('[data-vfx-combat-feedback].is-overheated') !== null`, { timeoutMs: 2000, label: 'overheat HUD' });
          await cdp.waitFor(`document.querySelector('[data-vfx-combat-feedback].is-overheated') === null`, { timeoutMs: 4500, label: 'skills cooled and unlocked' });
        }

        // Exit Relic via real UI exit button and verify contextual collapse
        await cdp.clickSelector('[data-vfx-relic-exit]', `${vpId} relic exit btn`);
        await cdp.waitFor(
          `window.__vibeVfx.getState().relic.active === false && document.documentElement.dataset.combat === 'idle'`,
          { timeoutMs: 4000, label: `${vpId} relic stopped` }
        );
        await cdp.waitFrames(10);

        // Holding a weapon HUD button should expose the unlocked selection wheel.
        const wp = await cdp.eval(`(() => {
          const button = document.querySelector('${vp.touch ? '.vm-weapon-cycle-btn' : '.vm-weapons-tab-btn'}');
          const r = button.getBoundingClientRect();
          return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
        })()`);
        if (vp.touch) await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [wp] });
        else await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...wp, button: 'left', buttons: 1, clickCount: 1 });
        try {
          await cdp.waitFor(`!!document.querySelector('[data-radial-kind="weapon"].is-open .vm-radial-wheel-sector')`,
            { timeoutMs: 2000, label: `${vpId} weapon wheel opened` });
        } finally {
          if (vp.touch) await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
          else await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...wp, button: 'left', buttons: 0, clickCount: 1 });
        }
        await cdp.waitFor(`!document.querySelector('[data-radial-kind="weapon"].is-open')`, { timeoutMs: 2000, label: `${vpId} weapon wheel closed` });

        const afterExitAudit = await cdp.eval(buildGeometryAuditExpr());
        assert(afterExitAudit.skillTray === 'collapsed', `[${vpId}] Skill tray stayed expanded after exiting Relic`);
        assert(!afterExitAudit.panelIds.includes('relic-hud'), `[${vpId}] Ghost relic-hud remained after exit`);
        if (!COMBAT_ONLY) assertGeometryClean(afterExitAudit, vp, 'post-relic-idle');

        combatSummaries.push(`${vpId}(cov=${combatAudit.hudCoveragePct}%)`);
      }

      recordPass(
        'Suite 4: Combat / Relic / Skill Closed-Loop',
        `Idle -> Relic -> Cast CD -> Upgrade -> Exit collapse verified on [${combatSummaries.join(', ')}]`
      );
    } catch (err) {
      await cdp.eval(`window.__vibeVfx?.stopRelic?.()`).catch(() => {});
      recordFail('Suite 4: Combat / Relic / Skill Closed-Loop', err.message);
    }

    // =========================================================================
    // SUITE 5: Dynamic Resize & Orientation Flip Mid-Gameplay (Zero Reload)
    // =========================================================================
    if (!COMBAT_ONLY) try {
      const resizeSeq = [
        VP_BY_ID.desktop_1440x900,
        VP_BY_ID.tablet_land_1024x768,
        VP_BY_ID.mobile_port_390x844,
        VP_BY_ID.mobile_land_844x390,
        VP_BY_ID.desktop_1440x900,
      ];

      // 5A: Riding across all 5 dynamic resizes
      await cdp.setViewport(resizeSeq[0]);
      await resetToCleanRiding(cdp);
      for (const vp of resizeSeq) {
        await cdp.setViewport(vp);
        const a = await cdp.eval(buildGeometryAuditExpr());
        assertGeometryClean(a, vp, 'resize-riding');
      }

      // 5B: On-foot state preserved across full orientation/tier flip sequence
      await cdp.clickSelector('[data-hud-action="dismount-toggle"]', 'dismount before resize');
      await cdp.waitFor(`window.__VMOTO_OPENWORLD__.getState().onFoot === true`, { timeoutMs: 4000, label: 'on-foot before resize' });
      for (const vp of resizeSeq) {
        await cdp.setViewport(vp);
        const onFootNow = await cdp.eval(`window.__VMOTO_OPENWORLD__.getState().onFoot`);
        assert(onFootNow === true, `onFoot state dropped during dynamic resize to ${vp.id}`);
        const a = await cdp.eval(buildGeometryAuditExpr());
        assert(a.mode === 'on-foot', `data-mode dropped from on-foot during resize to ${vp.id}`);
        assertGeometryClean(a, vp, 'resize-on-foot');
      }
      await cdp.clickSelector('[data-hud-action="dismount-toggle"]', 'remount after resize');
      await cdp.waitFor(`window.__VMOTO_OPENWORLD__.getState().onFoot === false`, { timeoutMs: 4000, label: 'remount after resize' });

      // 5C: Open World Map modal stays valid across desktop -> portrait -> landscape -> desktop
      await cdp.eval(`window.__VMOTO_OPENWORLD__.openMap('markers')`);
      await cdp.waitFor(`document.documentElement.dataset.modal === 'map'`, { timeoutMs: 3000, label: 'map modal before resize' });
      for (const vp of [VP_BY_ID.desktop_1440x900, VP_BY_ID.mobile_port_390x844, VP_BY_ID.mobile_land_844x390, VP_BY_ID.desktop_1440x900]) {
        await cdp.setViewport(vp);
        const m = await inspectOpenModal(cdp, `resize-modal:${vp.id}`);
        assert(m.open && m.modalAttr === 'map', `World Map modal lost during resize to ${vp.id}`);
        assert(!m.clipped && m.scrollOverflowX <= 4, `World Map modal broke on resize to ${vp.id}: ${JSON.stringify(m)}`);
      }
      await cdp.pressKey('Escape', 'Escape', 27);
      await cdp.waitFor(`document.documentElement.dataset.modal === 'none'`, { timeoutMs: 3000, label: 'map modal closed' });

      recordPass(
        'Suite 5: Dynamic Resize & Orientation Flip Mid-Gameplay',
        '1440x900 -> 1024x768 -> 390x844 -> 844x390 -> 1440x900 passed across riding, on-foot & open modal with zero state drop'
      );
    } catch (err) {
      recordFail('Suite 5: Dynamic Resize & Orientation Flip Mid-Gameplay', err.message);
    }

    // =========================================================================
    // SUITE 6: Full 9-Viewport x 3-State Geometry & Cleanliness Matrix Sweep
    // =========================================================================
    const matrixRows = [];
    if (!COMBAT_ONLY) try {
      const failures = [];
      for (const vp of VIEWPORTS) {
        await cdp.setViewport(vp);
        await resetToCleanRiding(cdp);

        // State 1: Riding
        const riding = await cdp.eval(buildGeometryAuditExpr());
        try {
          assertGeometryClean(riding, vp, 'riding');
        } catch (e) {
          failures.push(e.message);
        }
        if (['laptop_1280x720', 'tablet_land_1024x768', 'mobile_land_844x390', 'mobile_port_390x844'].includes(vp.id)) {
          await cdp.screenshot(`verify_${vp.id}_riding`, `${vp.width}x${vp.height} riding HUD`);
        }

        // State 2: On-Foot
        await cdp.eval(`window.__VMOTO_OPENWORLD__.dismount()`);
        await cdp.waitFrames(10);
        const onFoot = await cdp.eval(buildGeometryAuditExpr());
        try {
          assertGeometryClean(onFoot, vp, 'on-foot');
        } catch (e) {
          failures.push(e.message);
        }
        await cdp.eval(`window.__VMOTO_OPENWORLD__.dismount()`);
        await cdp.waitFrames(8);

        // State 3: Relic Combat
        await cdp.eval(`window.__vibeVfx.startRelic()`);
        await cdp.waitFrames(10);
        const combat = await cdp.eval(buildGeometryAuditExpr());
        try {
          assertGeometryClean(combat, vp, 'relic-combat');
        } catch (e) {
          failures.push(e.message);
        }
        await cdp.eval(`window.__vibeVfx.stopRelic()`);
        await cdp.waitFrames(6);

        matrixRows.push({
          vp: vp.id,
          tier: riding.htmlTier,
          cap: vp.covCap,
          ridingCov: riding.hudCoveragePct,
          onFootCov: onFoot.hudCoveragePct,
          combatCov: combat.hudCoveragePct,
          btns: riding.visibleButtonCount,
          overlaps: riding.overlaps.length + onFoot.overlaps.length + combat.overlaps.length,
          centerOcc: Math.max(riding.centerOcclusionPct, onFoot.centerOcclusionPct, combat.centerOcclusionPct),
          clipped: riding.clippedPanels.length + onFoot.clippedPanels.length + combat.clippedPanels.length +
            riding.clippedButtons.length + onFoot.clippedButtons.length + combat.clippedButtons.length,
        });
      }

      console.log('\n--- 9-Viewport x 3-State Geometry Matrix ---');
      for (const r of matrixRows) {
        console.log(
          `  ${r.vp.padEnd(22)} [${String(r.tier).padEnd(16)}] | cov(R/F/C)=${r.ridingCov}%/${r.onFootCov}%/${r.combatCov}% (cap<=${r.cap}%) | btns=${r.btns} | ovlp=${r.overlaps} | ctrOcc=${r.centerOcc}% | clip=${r.clipped}`
        );
      }
      if (failures.length > 0) {
        console.log('\n--- Detailed Matrix Violations ---');
        for (const f of failures) console.log(`  * ${f}`);
      }
      console.log('');

      assert(failures.length === 0, `${failures.length} matrix violation(s): ${failures.join(' | ')}`);
      recordPass(
        'Suite 6: Full 9-Viewport x 3-State Geometry Matrix',
        `27/27 viewport x state cells passed (0 overlaps, 0 clipping, 0% center occlusion, all within HUD coverage budgets)`
      );
    } catch (err) {
      recordFail('Suite 6: Full 9-Viewport x 3-State Geometry Matrix', err.message);
    }

    // =========================================================================
    // SUITE 7: Zero Runtime / WebGL / Console Errors Across Full Session
    // =========================================================================
    if (pageErrors.length > 0 || shaderErrors.length > 0 || consoleErrors.length > 0) {
      recordFail(
        'Suite 7: Zero Runtime / WebGL / Console Errors',
        `pageErrors=${pageErrors.length} (${pageErrors.slice(0, 2).join('; ')}), shaderErrors=${shaderErrors.length} (${shaderErrors[0]?.slice(0, 1000) ?? ''}), consoleErrors=${consoleErrors.length} (${consoleErrors.slice(0, 2).join('; ')})`
      );
    } else {
      recordPass(
        'Suite 7: Zero Runtime / WebGL / Console Errors',
        '0 uncaught exceptions, 0 WebGL shader errors, 0 unexpected console errors'
      );
    }
  } finally {
    cleanup();
  }

  const passed = results.filter((r) => r.pass).length;
  const failed = results.filter((r) => !r.pass).length;
  console.log(`\n=== Layout E2E Summary: ${passed}/${results.length} passed, ${failed} failed ===`);
  if (savedScreenshots.length > 0) {
    console.log('\nSaved verification screenshots:');
    for (const s of savedScreenshots) {
      console.log(`  Screenshot: ${s.path} | ${s.caption || s.name}`);
    }
  }
  console.log('');

  if (failed > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('\n[LAYOUT E2E FATAL]', err);
  process.exit(1);
});
