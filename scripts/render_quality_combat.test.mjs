import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const vite = await createServer({ configFile: false, server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true, include: [] }, appType: 'custom' });
after(() => vite.close());
const { PerformanceQualityController, QUALITY_PROFILES } = await vite.ssrLoadModule('/src/vfx/core/PerformanceQuality.ts');
const { GradeShader } = await vite.ssrLoadModule('/src/vfx/core/VfxPostProcessing.ts');

function advance(controller, fps, seconds) {
  for (let i = 0; i < fps * seconds; i++) controller.update(1 / fps);
}

test('quality falls and recovers across all tiers with hysteresis', () => {
  const changes = [];
  const quality = new PerformanceQualityController({ onChange: q => changes.push(q) });
  advance(quality, 30, 5);
  assert.equal(quality.getQuality(), 'medium');
  advance(quality, 30, 10);
  assert.equal(quality.getQuality(), 'low');
  advance(quality, 45, 12);
  assert.equal(quality.getQuality(), 'low');
  advance(quality, 60, 12);
  assert.equal(quality.getQuality(), 'medium');
  advance(quality, 60, 12);
  assert.equal(quality.getQuality(), 'high');
  assert.deepEqual(changes, ['medium', 'low', 'medium', 'high']);
  assert.ok(QUALITY_PROFILES.low.maxPixelRatio < QUALITY_PROFILES.medium.maxPixelRatio);
  assert.ok(QUALITY_PROFILES.low.particleDensity < QUALITY_PROFILES.medium.particleDensity);
});

test('low health is part of the existing grade shader', () => {
  assert.equal(GradeShader.uniforms.uLowHealth.value, 0);
  assert.match(GradeShader.fragmentShader, /uLowHealth \* 0\.65/);
});
