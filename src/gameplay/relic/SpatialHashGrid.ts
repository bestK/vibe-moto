export interface SpatialHashItem {
  position: { x: number; z: number };
  radius?: number;
  isAlive?: boolean;
}

const KEY_OFFSET = 32768;
const KEY_STRIDE = 65536;

/**
 * Allocation-free 2D (XZ) spatial hash grid for O(1) radius, ring, and line
 * queries against active Relic enemies.
 *
 * Buckets are recycled on `clear()` and queries write into caller-supplied
 * output arrays so hot-path combat ticks create zero GC pressure.
 */
export class SpatialHashGrid<T extends SpatialHashItem> {
  public readonly cellSize: number;
  private readonly invCellSize: number;
  private readonly cells = new Map<number, T[]>();
  private readonly bucketPool: T[][] = [];
  private readonly seenSet = new Set<T>();

  constructor(cellSize = 3.5) {
    this.cellSize = Math.max(0.5, cellSize);
    this.invCellSize = 1 / this.cellSize;
  }

  private coord(v: number): number {
    return Math.floor(v * this.invCellSize);
  }

  private cellKey(cx: number, cz: number): number {
    return (cx + KEY_OFFSET) * KEY_STRIDE + (cz + KEY_OFFSET);
  }

  public clear(): void {
    for (const bucket of this.cells.values()) {
      bucket.length = 0;
      this.bucketPool.push(bucket);
    }
    this.cells.clear();
  }

  public insert(item: T): void {
    const r = Math.max(0, item.radius ?? 0);
    const x0 = this.coord(item.position.x - r);
    const x1 = this.coord(item.position.x + r);
    const z0 = this.coord(item.position.z - r);
    const z1 = this.coord(item.position.z + r);

    for (let cz = z0; cz <= z1; cz++) {
      for (let cx = x0; cx <= x1; cx++) {
        const key = this.cellKey(cx, cz);
        let bucket = this.cells.get(key);
        if (!bucket) {
          bucket = this.bucketPool.pop() ?? [];
          this.cells.set(key, bucket);
        }
        bucket.push(item);
      }
    }
  }

  public rebuild(items: readonly T[]): void {
    this.clear();
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item.isAlive !== false) {
        this.insert(item);
      }
    }
  }

  public queryAABB(
    minX: number,
    minZ: number,
    maxX: number,
    maxZ: number,
    out: T[] = []
  ): T[] {
    out.length = 0;
    this.seenSet.clear();

    const x0 = this.coord(minX);
    const x1 = this.coord(maxX);
    const z0 = this.coord(minZ);
    const z1 = this.coord(maxZ);

    for (let cz = z0; cz <= z1; cz++) {
      for (let cx = x0; cx <= x1; cx++) {
        const bucket = this.cells.get(this.cellKey(cx, cz));
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i++) {
          const item = bucket[i];
          if (!this.seenSet.has(item)) {
            this.seenSet.add(item);
            out.push(item);
          }
        }
      }
    }
    this.seenSet.clear();
    return out;
  }

  public queryRadius(
    center: { x: number; z: number },
    radius: number,
    out: T[] = []
  ): T[] {
    const safeR = Math.max(0, radius);
    this.queryAABB(
      center.x - safeR,
      center.z - safeR,
      center.x + safeR,
      center.z + safeR,
      out
    );
    let write = 0;
    for (let i = 0; i < out.length; i++) {
      const item = out[i];
      const dx = item.position.x - center.x;
      const dz = item.position.z - center.z;
      const hitR = safeR + (item.radius ?? 0);
      if (dx * dx + dz * dz <= hitR * hitR) {
        out[write++] = item;
      }
    }
    out.length = write;
    return out;
  }

  public queryRing(
    center: { x: number; z: number },
    innerRadius: number,
    outerRadius: number,
    out: T[] = []
  ): T[] {
    const safeOuter = Math.max(0, outerRadius);
    const safeInner = Math.max(0, innerRadius);
    this.queryAABB(
      center.x - safeOuter,
      center.z - safeOuter,
      center.x + safeOuter,
      center.z + safeOuter,
      out
    );
    let write = 0;
    for (let i = 0; i < out.length; i++) {
      const item = out[i];
      const dx = item.position.x - center.x;
      const dz = item.position.z - center.z;
      const distSq = dx * dx + dz * dz;
      const itemR = item.radius ?? 0;
      const maxR = safeOuter + itemR;
      const minR = Math.max(0, safeInner - itemR);
      if (distSq <= maxR * maxR && distSq >= minR * minR) {
        out[write++] = item;
      }
    }
    out.length = write;
    return out;
  }

  public queryLine(
    start: { x: number; z: number },
    end: { x: number; z: number },
    halfWidth: number,
    out: T[] = []
  ): T[] {
    const pad = Math.max(0, halfWidth);
    const minX = Math.min(start.x, end.x) - pad;
    const maxX = Math.max(start.x, end.x) + pad;
    const minZ = Math.min(start.z, end.z) - pad;
    const maxZ = Math.max(start.z, end.z) + pad;

    this.queryAABB(minX, minZ, maxX, maxZ, out);

    const segX = end.x - start.x;
    const segZ = end.z - start.z;
    const segLenSq = segX * segX + segZ * segZ;

    let write = 0;
    for (let i = 0; i < out.length; i++) {
      const item = out[i];
      const px = item.position.x - start.x;
      const pz = item.position.z - start.z;
      let t = 0;
      if (segLenSq > 1e-6) {
        t = Math.max(0, Math.min(1, (px * segX + pz * segZ) / segLenSq));
      }
      const closestX = start.x + segX * t;
      const closestZ = start.z + segZ * t;
      const dx = item.position.x - closestX;
      const dz = item.position.z - closestZ;
      const hitR = pad + (item.radius ?? 0);
      if (dx * dx + dz * dz <= hitR * hitR) {
        out[write++] = item;
      }
    }
    out.length = write;
    return out;
  }
}
