import {
  getPropSpec,
  type PropSpec,
  type PropType,
  type SnowMapMode,
} from './snowballConfig';

// ============================================================================
// Deterministic PRNG & Value Noise (1:1 Genex Winter Terrain Math)
// ============================================================================

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashString32(input: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep(v: number): number {
  const t = clamp01(v);
  return t * t * (3 - 2 * t);
}

function hash2i(x: number, z: number): number {
  let n = (Math.imul(x, 374761393) + Math.imul(z, 668265263) + 1013904223) | 0;
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function valueNoise2D(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const u = fx * fx * (3 - 2 * fx);
  const v = fz * fz * (3 - 2 * fz);
  const a = hash2i(ix, iz);
  const b = hash2i(ix + 1, iz);
  const c = hash2i(ix, iz + 1);
  const d = hash2i(ix + 1, iz + 1);
  return (a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v) * 2 - 1;
}

function fbm2D(x: number, z: number): number {
  return (
    valueNoise2D(x, z) * 0.55 +
    valueNoise2D(x * 2.03 + 17.1, z * 2.03 - 9.4) * 0.28 +
    valueNoise2D(x * 4.1 - 3.3, z * 4.1 + 5.7) * 0.17
  );
}

// ============================================================================
// Surface Types (for Frozen Lake Ice Stress & Slippery Physics)
// ============================================================================

export type SurfaceKind = 'land' | 'road' | 'thickIce' | 'thinIce' | 'hole';

export const ICE_LOAD_LIMIT: Record<SurfaceKind, number> = {
  land: Infinity,
  road: Infinity,
  thickIce: 4000,
  thinIce: 450,
  hole: 0,
};

export interface WorldProp {
  id: number;
  type: PropType;
  spec: PropSpec;
  x: number;
  y: number;
  z: number;
  rot: number;
  scale: number;
  radius: number;
  height: number;
  hx: number;
  hz: number;
  isBox: boolean;
  alive: boolean;
  mobile: boolean;
  ring: number;
  respawnAt: number;
  // Mobile wander params (gingerbread / penguin / snow sprite)
  homeX: number;
  homeZ: number;
  orbitR: number;
  orbitAngle: number;
  orbitSpeed: number;
  bobPhase: number;
  // Visual pop-in animation when reviving
  reviveT: number;
}

export interface SpawnPoint {
  x: number;
  z: number;
  heading: number;
}

export interface SnowWorldLayout {
  mode: SnowMapMode;
  worldRadius: number;
  objects: WorldProp[];
  spawns: SpawnPoint[];
  goalPropId: number;
  heightAt: (x: number, z: number) => number;
  normalAt: (x: number, z: number, out: { x: number; y: number; z: number }) => void;
  roadFactorAt: (x: number, z: number) => number;
  surfaceAt: (x: number, z: number) => SurfaceKind;
  grid: Map<number, number[]>;
  gridCellSize: number;
}

const VILLAGE_RING_ROADS = [142, 88];
const ROAD_MAIN_HALF = 2.8;
const ROAD_RING_HALF = 2.2;

function polar(dist: number, deg: number): { x: number; z: number } {
  const rad = (deg * Math.PI) / 180;
  return { x: dist * Math.sin(rad), z: -dist * Math.cos(rad) };
}

function villageRoadFactor(x: number, z: number): number {
  const r = Math.hypot(x, z);
  let f = 0;
  if (r < 214) {
    if (r > 15) {
      f = Math.max(
        f,
        1 - smoothstep((Math.min(Math.abs(x), Math.abs(z)) - ROAD_MAIN_HALF * 0.55) / (ROAD_MAIN_HALF * 0.9))
      );
    }
    for (const rr of VILLAGE_RING_ROADS) {
      const d = Math.abs(r - rr);
      f = Math.max(f, 1 - smoothstep((d - ROAD_RING_HALF * 0.55) / (ROAD_RING_HALF * 0.9)));
    }
  }
  return f;
}

function onVillageRoad(x: number, z: number, margin: number): boolean {
  const r = Math.hypot(x, z);
  if (Math.min(Math.abs(x), Math.abs(z)) < ROAD_MAIN_HALF + margin && r > 13) return true;
  for (const rr of VILLAGE_RING_ROADS) {
    if (Math.abs(r - rr) < ROAD_RING_HALF + margin) return true;
  }
  return false;
}

/** Exact Genex Village height field: central Ice Palace hill + rolling fairy-tale valley + outer ridge */
export function villageHeightAt(x: number, z: number): number {
  const r = Math.hypot(x, z);
  const hills =
    Math.sin(x * 0.029 + 1.3) * Math.sin(z * 0.024 - 0.7) * 1.25 +
    Math.sin(x * 0.011 - z * 0.017 + 2.1) * 1.1 +
    fbm2D(x * 0.045, z * 0.045) * 0.55;
  const road = villageRoadFactor(x, z);
  const hillT = smoothstep((58 - r) / 39);
  const centralHill =
    12 * Math.pow(hillT, 1.15) + fbm2D(x * 0.08 + 3, z * 0.08) * 0.35 * (1 - hillT) * hillT * 4;
  const valley = hills * (1 - 0.55 * road) * (1 - smoothstep((68 - r) / 20) * 0.6);
  const rim =
    smoothstep((r - 206) / 68) * (16 + fbm2D(x * 0.02, z * 0.02) * 7) +
    smoothstep((r - 256) / 60) * 18;
  return valley + centralHill + rim;
}

/** Frozen Lake height field: flat ice basin + 4 snow shore banks + central Ice Heart island + outer rim */
export function lakeHeightAt(x: number, z: number): number {
  const r = Math.hypot(x, z);
  const angle = Math.atan2(x, -z);
  // Central Ice Heart rocky snow island (r < 34)
  const islandT = smoothstep((34 - r) / 14);
  const islandH = 5.4 * Math.pow(islandT, 1.2) + fbm2D(x * 0.09, z * 0.09) * 0.45 * islandT;
  // Causeways connecting shore to central island along N/E/S/W
  const onCauseway =
    r > 24 && r < 146 && Math.min(Math.abs(x), Math.abs(z)) < 5.5
      ? 1 - smoothstep((Math.min(Math.abs(x), Math.abs(z)) - 3.2) / 2.3)
      : 0;
  // Outer snowy shore ring (r > 138)
  const shoreWobble = Math.sin(angle * 4 + 0.6) * 8 + fbm2D(x * 0.025, z * 0.025) * 10;
  const shoreT = smoothstep((r - (136 + shoreWobble)) / 24);
  const shoreH =
    shoreT * (2.6 + Math.sin(x * 0.03) * Math.cos(z * 0.03) * 0.9 + fbm2D(x * 0.05, z * 0.05) * 0.6);
  const rim = smoothstep((r - 210) / 55) * (18 + fbm2D(x * 0.02, z * 0.02) * 6);
  return islandH + onCauseway * 0.45 + shoreH + rim;
}

export function lakeSurfaceAt(x: number, z: number): SurfaceKind {
  const r = Math.hypot(x, z);
  if (r < 30) return 'land'; // Central Ice Heart island
  // Causeways are solid packed snow/thick ice
  if (Math.min(Math.abs(x), Math.abs(z)) < 5.0 && r < 148) return 'road';
  const angle = Math.atan2(x, -z);
  const shoreEdge = 136 + Math.sin(angle * 4 + 0.6) * 8 + fbm2D(x * 0.025, z * 0.025) * 10;
  if (r >= shoreEdge) return 'land';
  // Thin ice patches in mid-lake quadrants
  const iceNoise = fbm2D(x * 0.032 + 5.2, z * 0.032 - 3.1);
  if (r > 56 && r < shoreEdge - 14 && iceNoise > 0.14) {
    return 'thinIce';
  }
  return 'thickIce';
}

export function gridKey(cx: number, cz: number): number {
  return (cx + 4096) * 8192 + (cz + 4096);
}

// ============================================================================
// World Layout Builder (Village / Lake / Rush)
// ============================================================================

export function buildSnowWorldLayout(mode: SnowMapMode, seed: number, worldRadius: number): SnowWorldLayout {
  const rand = mulberry32(seed ^ (mode === 'lake' ? 0x51a7e3 : mode === 'rush' ? 0x91f00d : 0x1031));
  const isLake = mode === 'lake';
  const heightAt = isLake ? lakeHeightAt : villageHeightAt;
  const roadFactorAt = isLake
    ? (x: number, z: number) =>
        Math.hypot(x, z) > 26 && Math.hypot(x, z) < 146 && Math.min(Math.abs(x), Math.abs(z)) < 5.2
          ? 0.9
          : 0
    : villageRoadFactor;
  const surfaceAt: (x: number, z: number) => SurfaceKind = isLake
    ? lakeSurfaceAt
    : (x, z) => (villageRoadFactor(x, z) > 0.45 ? 'road' : 'land');

  const normalAt = (x: number, z: number, out: { x: number; y: number; z: number }) => {
    const dx = heightAt(x + 1, z) - heightAt(x - 1, z);
    const dz = heightAt(x, z + 1) - heightAt(x, z - 1);
    const nx = -dx;
    const ny = 2;
    const nz = -dz;
    const len = Math.hypot(nx, ny, nz) || 1;
    out.x = nx / len;
    out.y = ny / len;
    out.z = nz / len;
  };

  const objects: WorldProp[] = [];
  const footprints: Array<{ x: number; z: number; r: number }> = [];

  const isClear = (x: number, z: number, r: number): boolean => {
    for (let i = 0; i < footprints.length; i++) {
      const f = footprints[i];
      const dx = f.x - x;
      const dz = f.z - z;
      const minD = f.r + r;
      if (dx * dx + dz * dz < minD * minD) return false;
    }
    return true;
  };

  const addProp = (
    type: PropType,
    x: number,
    z: number,
    rot: number,
    scale: number,
    ring: number,
    reserveR = 0
  ): WorldProp => {
    const spec = getPropSpec(type, mode);
    const mobile = type === 'gingerbread' || type === 'sprite';
    const prop: WorldProp = {
      id: objects.length,
      type,
      spec,
      x,
      y: heightAt(x, z),
      z,
      rot,
      scale,
      radius: spec.radius * scale,
      height: spec.height * scale,
      hx: (spec.hx ?? spec.radius) * scale,
      hz: (spec.hz ?? spec.radius) * scale,
      isBox: Boolean(spec.isBox),
      alive: true,
      mobile,
      ring,
      respawnAt: NaN,
      homeX: x,
      homeZ: z,
      orbitR: type === 'sprite' ? 14 + rand() * 5 : 6 + rand() * 8,
      orbitAngle: rand() * Math.PI * 2,
      orbitSpeed: (type === 'sprite' ? 0.55 : 0.38) * (rand() < 0.5 ? -1 : 1),
      bobPhase: rand() * Math.PI * 2,
      reviveT: 1,
    };
    objects.push(prop);
    if (reserveR > 0) {
      footprints.push({ x, z, r: reserveR });
    }
    return prop;
  };

  const ringOf = (d: number) => (d >= 142 ? 1 : d >= 83 ? 2 : d >= 54 ? 3 : 4);

  // 1. Centerpiece: The Ice Palace (or The Ice Heart) at (0, -2) atop the central hill/island
  const goalProp = addProp('icePalace', 0, -2, 0, 1, 4, 17);

  // 2. Inner ring of 8 Cottages (1500 kg)
  const cottageRingR = isLake ? 156 : 64;
  for (let i = 0; i < 8; i++) {
    const deg = 22.5 + 45 * i;
    const p = polar(cottageRingR, deg);
    addProp('cottage', p.x, p.z, Math.atan2(-p.x, -p.z), 1, 3, 9.5);
  }

  // 3. Bell Towers / Lighthouses (4000 kg) — 3 landmarks
  const towerCoords: Array<[number, number]> = isLake
    ? [
        [60, 148],
        [185, 152],
        [310, 146],
      ]
    : [
        [105, 101],
        [225, 96],
        [345, 134],
      ];
  for (const [deg, dist] of towerCoords) {
    const p = polar(dist, deg);
    addProp('bellTower', p.x, p.z, Math.atan2(-p.x, -p.z), 1, ringOf(dist), 8.2);
  }

  // 4. Secret Frost Giant Statue (30,000 kg)
  {
    const p = polar(isLake ? 168 : 114, 268);
    if (isClear(p.x, p.z, 9)) {
      addProp('frostGiant', p.x, p.z, Math.atan2(-p.x, -p.z), 1, 2, 9.5);
    }
  }

  // 5. Nutcrackers / Frozen Boats (600 kg)
  if (isLake) {
    for (let i = 0; i < 10; i++) {
      const deg = 20 + i * 36 + (rand() - 0.5) * 14;
      const dist = 62 + rand() * 58;
      const p = polar(dist, deg);
      if (isClear(p.x, p.z, 4.2)) {
        addProp('nutcracker', p.x, p.z, rand() * Math.PI * 2, 0.92 + rand() * 0.2, 2, 4.2);
      }
    }
  } else {
    for (let i = 0; i < 4; i++) {
      const deg = 45 + 90 * i;
      const p1 = polar(36, deg);
      addProp('nutcracker', p1.x, p1.z, Math.atan2(p1.x, p1.z), 1, 4, 3.8);
      const p2 = polar(76, deg + (rand() - 0.5) * 8);
      addProp('nutcracker', p2.x, p2.z, Math.atan2(p2.x, p2.z), 0.95, 3, 3.8);
    }
  }

  // 6. Warm Street Lamps / Lantern Poles (30 kg) lining avenues and rings
  for (const deg of [0, 90, 180, 270]) {
    const lampDists = isLake ? [42, 68, 96, 124, 152] : [28, 46, 72, 104, 124, 158, 174];
    lampDists.forEach((dist, idx) => {
      const side = idx % 2 === 0 ? 1 : -1;
      const base = polar(dist, deg);
      const off = polar(isLake ? 6.4 : 5.2, deg + 90 * side);
      const lx = base.x + off.x;
      const lz = base.z + off.z;
      if (isClear(lx, lz, 1.5)) {
        addProp('lamp', lx, lz, Math.atan2(-off.x, -off.z), 1, ringOf(dist), 1.5);
      }
    });
  }

  if (!isLake) {
    for (const rr of VILLAGE_RING_ROADS) {
      const count = rr > 100 ? 16 : 10;
      for (let i = 0; i < count; i++) {
        const deg = (360 / count) * (i + 0.5);
        const p = polar(rr + 3.5 * (i % 2 === 0 ? 1 : -1), deg);
        if (isClear(p.x, p.z, 1.4)) {
          addProp('lamp', p.x, p.z, Math.atan2(-p.x, -p.z), 1, ringOf(rr), 1.4);
        }
      }
    }
  }

  // Helper to scatter props cleanly
  const scatter = (
    type: PropType,
    count: number,
    minR: number,
    maxR: number,
    padR: number,
    minScale: number,
    maxScale: number
  ) => {
    let placed = 0;
    let tries = 0;
    while (placed < count && tries++ < count * 50) {
      const deg = rand() * 360;
      const dist = minR + rand() * (maxR - minR);
      const p = polar(dist, deg);
      if (!isLake && onVillageRoad(p.x, p.z, padR * 0.6 + 0.8)) continue;
      if (isLake && Math.min(Math.abs(p.x), Math.abs(p.z)) < 5.5 && dist < 148) continue;
      if (!isClear(p.x, p.z, padR)) continue;
      addProp(
        type,
        p.x,
        p.z,
        rand() * Math.PI * 2,
        minScale + rand() * (maxScale - minScale),
        ringOf(dist),
        padR
      );
      placed++;
    }
  };

  // 7. Mid-tier Props: Christmas Firs / Ice Shanties (300 kg) & Ice Reindeer / Ice Swans (150/180 kg)
  if (isLake) {
    scatter('fir', 28, 52, 134, 4.6, 0.88, 1.18); // Ice-fishing shanties on lake
    scatter('fir', 20, 152, 198, 5.5, 0.9, 1.25); // Shore shanties/trees
    scatter('reindeer', 34, 45, 138, 3.0, 0.88, 1.2); // Ice swans on lake
    scatter('reindeer', 10, 148, 192, 3.0, 0.88, 1.12);
    scatter('cottage', 4, 156, 188, 9.5, 0.95, 1.08);
  } else {
    scatter('fir', 32, 95, 136, 6.0, 0.85, 1.25);
    scatter('fir', 14, 148, 200, 5.8, 0.9, 1.28);
    scatter('fir', 8, 64, 84, 5.6, 0.88, 1.18);
    scatter('reindeer', 34, 93, 136, 3.2, 0.85, 1.2);
    scatter('reindeer', 10, 148, 198, 3.0, 0.85, 1.1);
    scatter('nutcracker', 4, 95, 132, 3.6, 0.9, 1.08);
  }

  // 8. Picket Fences / Fish Racks (30 kg) arranged in charming little yard clusters
  const yardCount = mode === 'rush' ? 24 : 20;
  let placedYards = 0;
  for (let tries = 0; placedYards < yardCount && tries < 360; tries++) {
    const deg = rand() * 360;
    const dist = isLake ? 148 + rand() * 44 : 96 + rand() * 38;
    const center = polar(dist, deg);
    if (!isLake && onVillageRoad(center.x, center.z, 5.0)) continue;
    if (!isClear(center.x, center.z, 5.2)) continue;
    placedYards++;
    footprints.push({ x: center.x, z: center.z, r: 5.2 });
    const yaw = Math.atan2(-center.x, -center.z);
    const cos = Math.cos(yaw);
    const sin = Math.sin(yaw);
    const toWorld = (lx: number, lz: number) => ({
      x: center.x + cos * lx + sin * lz,
      z: center.z - sin * lx + cos * lz,
    });
    for (const lx of [-1.5, 0, 1.5]) {
      const p = toWorld(lx, -2.1);
      addProp('fence', p.x, p.z, yaw, 1, 2);
    }
    for (const lz of [-1.0, 1.0]) {
      const pl = toWorld(-2.8, lz);
      const pr = toWorld(2.8, lz);
      addProp('fence', pl.x, pl.z, yaw + Math.PI / 2, 1, 2);
      addProp('fence', pr.x, pr.z, yaw + Math.PI / 2, 1, 2);
    }
    // Snowmen & presents tucked inside the yard
    const insideCount = 2 + Math.floor(rand() * 3);
    for (let k = 0; k < insideCount; k++) {
      const p = toWorld(-1.5 + k * (3.0 / Math.max(1, insideCount - 1)), -0.3 + rand() * 0.8);
      addProp(rand() < 0.65 ? 'snowman' : 'presents', p.x, p.z, yaw + (rand() - 0.5) * 0.4, 0.9 + rand() * 0.3, 2);
    }
  }

  // 9. Abundant Starter Ring of Snowmen & Stacks of Presents (12 kg) for instant smash satisfaction!
  const starterRings = isLake ? [150, 162, 174, 186, 196] : [152, 162, 172, 182, 192, 200];
  for (const rDist of starterRings) {
    const count = Math.floor((2 * Math.PI * rDist) / 9.2);
    for (let i = 0; i < count; i++) {
      if (rand() < 0.14) continue;
      const deg = (360 / count) * (i + (rand() - 0.5) * 0.4);
      const p = polar(rDist + (rand() - 0.5) * 3.0, deg);
      if (!isLake && onVillageRoad(p.x, p.z, 1.5)) continue;
      if (!isClear(p.x, p.z, 1.1)) continue;
      addProp(
        rand() < 0.6 ? 'snowman' : 'presents',
        p.x,
        p.z,
        Math.atan2(-p.x, -p.z) + (rand() - 0.5) * 0.5,
        0.88 + rand() * 0.35,
        1
      );
    }
  }

  // Mid-ring & hill-skirt snowmen/presents
  scatter('snowman', 68, isLake ? 42 : 54, isLake ? 138 : 138, 1.3, 0.9, 1.3);
  scatter('presents', 56, isLake ? 42 : 54, isLake ? 138 : 138, 1.3, 0.9, 1.3);

  // 10. Mobile Props: Gingerbread Men / Penguins (14 kg) & Snow Sprites (9 kg)
  const runnerCount = mode === 'rush' ? 16 : 12;
  for (let i = 0; i < runnerCount; i++) {
    const dist = isLake ? 58 + rand() * 76 : 95 + rand() * 44;
    const p = polar(dist, rand() * 360);
    addProp('gingerbread', p.x, p.z, rand() * Math.PI * 2, 1, 2);
  }
  const spriteClusters = [
    polar(115, 40),
    polar(108, 160),
    polar(120, 250),
    polar(166, 305),
  ];
  for (const cluster of spriteClusters) {
    for (let k = 0; k < 3; k++) {
      const a = (k / 3) * Math.PI * 2;
      const sx = cluster.x + Math.cos(a) * 14;
      const sz = cluster.z + Math.sin(a) * 14;
      const sp = addProp('sprite', sx, sz, a, 1, ringOf(Math.hypot(sx, sz)));
      sp.homeX = cluster.x;
      sp.homeZ = cluster.z;
      sp.orbitR = 14;
      sp.orbitAngle = a;
    }
  }

  // 11. Spawn Points around the 4 Cardinal Gates (facing inward toward the Ice Palace!)
  // Plus a welcoming trail of starter snowmen & presents right in front of each gate!
  const spawnRadius = isLake ? 184 : 192;
  const spawns: SpawnPoint[] = [];
  for (const deg of [0, 90, 180, 270]) {
    for (const lateral of [0, -3.2, 3.2]) {
      const base = polar(spawnRadius, deg);
      const off = polar(lateral, deg + 90);
      const sx = base.x + off.x;
      const sz = base.z + off.z;
      spawns.push({
        x: sx,
        z: sz,
        heading: Math.atan2(-sx, -sz),
      });
    }
    // Starter snowmen & presents welcoming row along each gate approach (6m..22m ahead)
    for (let step = 0; step < 5; step++) {
      const d = spawnRadius - 6.5 - step * 3.8;
      for (const lat of [-1.8, 0.2, 2.0]) {
        const base = polar(d, deg);
        const off = polar(lat + (step % 2 === 0 ? 0.3 : -0.3), deg + 90);
        const px = base.x + off.x;
        const pz = base.z + off.z;
        addProp(
          (step + (lat > 0 ? 1 : 0)) % 2 === 0 ? 'snowman' : 'presents',
          px,
          pz,
          Math.atan2(-px, -pz),
          0.95 + (step % 3) * 0.1,
          1
        );
      }
    }
  }

  // 12. Spatial Hash Grid for O(1) static prop lookup
  const gridCellSize = 10;
  const grid = new Map<number, number[]>();
  for (const obj of objects) {
    if (obj.mobile) continue;
    const pad = obj.type === 'icePalace' ? 14 : obj.type === 'cottage' ? 6 : 2;
    const span = Math.ceil((obj.radius + pad) / gridCellSize);
    const cx = Math.floor(obj.x / gridCellSize);
    const cz = Math.floor(obj.z / gridCellSize);
    for (let dz = -span; dz <= span; dz++) {
      for (let dx = -span; dx <= span; dx++) {
        const k = gridKey(cx + dx, cz + dz);
        let bucket = grid.get(k);
        if (!bucket) {
          bucket = [];
          grid.set(k, bucket);
        }
        bucket.push(obj.id);
      }
    }
  }

  return {
    mode,
    worldRadius,
    objects,
    spawns,
    goalPropId: goalProp.id,
    heightAt,
    normalAt,
    roadFactorAt,
    surfaceAt,
    grid,
    gridCellSize,
  };
}

// ============================================================================
// Fresh Snow Cover Harvest Grid (rolling over snow gradually adds mass!)
// ============================================================================

export class SnowCoverGrid {
  private readonly cellSize = 3;
  private readonly halfExtent: number;
  private readonly dim: number;
  private readonly left: Float32Array;
  private readonly touchedAt: Float64Array;
  private readonly rateScale: number;

  constructor(worldRadius: number, rateScale = 1) {
    this.halfExtent = worldRadius + 12;
    this.dim = Math.ceil((this.halfExtent * 2) / this.cellSize);
    this.left = new Float32Array(this.dim * this.dim);
    this.touchedAt = new Float64Array(this.dim * this.dim);
    this.rateScale = rateScale;
    this.reset();
  }

  public reset(): void {
    this.left.fill(1);
    this.touchedAt.fill(-1e9);
  }

  public harvest(
    x: number,
    z: number,
    radius: number,
    dt: number,
    nowSec: number,
    mass: number,
    surface: SurfaceKind
  ): number {
    if (surface === 'thinIce' || surface === 'hole') return 0;
    const sweepR = radius * 0.85;
    const gx = (x + this.halfExtent) / this.cellSize;
    const gz = (z + this.halfExtent) / this.cellSize;
    const span = (sweepR + this.cellSize * 0.5) / this.cellSize;
    const x0 = Math.max(0, Math.floor(gx - span));
    const x1 = Math.min(this.dim - 1, Math.floor(gx + span));
    const z0 = Math.max(0, Math.floor(gz - span));
    const z1 = Math.min(this.dim - 1, Math.floor(gz + span));
    const cap = surface === 'road' ? 0.35 : surface === 'thickIce' ? 0.45 : 1.0;

    let harvested = 0;
    for (let iz = z0; iz <= z1; iz++) {
      for (let ix = x0; ix <= x1; ix++) {
        const d = Math.hypot((ix + 0.5 - gx) * this.cellSize, (iz + 0.5 - gz) * this.cellSize);
        const w = clamp01((sweepR + this.cellSize * 0.5 - d) / this.cellSize);
        if (w <= 0) continue;
        const idx = iz * this.dim + ix;
        const regrown = Math.min(cap, this.left[idx] + ((nowSec - this.touchedAt[idx]) / 40) * cap);
        const take = Math.min(regrown, dt * 6.5 * w);
        if (take <= 0) continue;
        this.left[idx] = regrown - take;
        this.touchedAt[idx] = nowSec;
        harvested += take * 0.14 * this.rateScale;
      }
    }
    // Gentle diminishing return at high mass (matches Genex Ye(mass) = 1 / (1 + mass / 200))
    return harvested / (1 + Math.max(0, mass) / 220);
  }
}
