"""Blender pipeline to optimize public/models/遗迹.glb into public/models/relic_arena.glb
and bake an exact 96x96 walkable floor heightmap + 3-lane waypoint data into
src/gameplay/relic/relicArenaHeightmap.ts.

Coordinate alignment (Three.js space after glTF Y-up export):
  - Origin (x=0, z=0) = Center of the Ancient Altar pedestal (where the Relic Crystal hovers).
  - Floor y=0.0       = Main upper altar plaza floor (raw Z = 0.200).
  - Scale             = 48.0x (~45m wide x 50m long floating ancient temple island).
  - +Z direction      = Toward the 3 enemy approach bridges (Center bridge, Left rune terrace, Right rune terrace).

Usage:
  blender -b --factory-startup --python-exit-code 1 --python scripts/process_relic_arena.py
"""

from __future__ import annotations

import json
import math
from pathlib import Path

import bmesh
import bpy
from mathutils import Euler, Matrix, Vector
from mathutils.bvhtree import BVHTree

ROOT = Path(__file__).resolve().parents[1]
MODELS_DIR = ROOT / "public" / "models"
SRC_GLB = MODELS_DIR / "遗迹.glb"
OUT_GLB = MODELS_DIR / "relic_arena.glb"
OUT_TS = ROOT / "src" / "gameplay" / "relic" / "relicArenaHeightmap.ts"
QA_DIR = Path(
    "/Users/liuhaorannvpengyou/Library/Application Support/baocode/antigravity/home/antigravity-cli"
    "/brain/21570ee3-655b-4ad3-9779-b1739ed5f869/scratch/inspect_relic"
)
QA_DIR.mkdir(parents=True, exist_ok=True)

ARENA_SCALE = 48.0
RAW_ALTAR_X = 0.0
RAW_ALTAR_Y = 0.255   # Blender +Y altar center -> Three.js Z = 0
RAW_PLAZA_Z = 0.202   # Main altar plaza deck height -> Three.js Y = 0


def clear_scene() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)


def optimize_textures(base_max: int = 1024, normal_max: int = 1024, orm_max: int = 512) -> None:
    base_imgs: set[bpy.types.Image] = set()
    normal_imgs: set[bpy.types.Image] = set()
    for mat in bpy.data.materials:
        if not mat.use_nodes or not mat.node_tree:
            continue
        for node in mat.node_tree.nodes:
            if node.type == "TEX_IMAGE" and node.image:
                for out in node.outputs:
                    for link in out.links:
                        if link.to_socket.name == "Base Color":
                            base_imgs.add(node.image)
                        elif link.to_node.type == "NORMAL_MAP":
                            normal_imgs.add(node.image)

    for img in bpy.data.images:
        if img.size[0] <= 0 or img.size[1] <= 0:
            continue
        limit = base_max if img in base_imgs else (normal_max if img in normal_imgs else orm_max)
        w, h = img.size[0], img.size[1]
        if max(w, h) > limit:
            sc = limit / float(max(w, h))
            nw = max(64, int(round(w * sc)))
            nh = max(64, int(round(h * sc)))
            img.scale(nw, nh)
            img.pack()
            print(f"  Resized {img.name}: {w}x{h} -> {nw}x{nh}")


def bake_heightmap_ts(obj: bpy.types.Object) -> None:
    """Sample a 96x96 Three.js-space walkable heightmap from the aligned arena mesh.

    Note glTF Y-up conversion:
      threeX = blenderX
      threeY = blenderZ
      threeZ = -blenderY
    """
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bvh = BVHTree.FromBMesh(bm)

    # Bounding region in Three.js XZ (meters around altar center 0,0)
    min_x, max_x = -24.0, 24.0
    min_z, max_z = -12.0, 40.0
    grid_n = 96
    dx = (max_x - min_x) / (grid_n - 1)
    dz = (max_z - min_z) / (grid_n - 1)

    # Multi-hit vertical cast: skip tall overhead pillars/arches (threeY > 2.4m above plaza)
    # and accept walkable stone decks/bridges/stairs (threeY in [-3.4m, +2.4m]).
    UNWALKABLE = -9999
    heights: list[int] = []  # centimeters (int16-friendly)

    def sample_walkable_y(tx: float, tz: float) -> float | None:
        bx = tx
        by = -tz
        # Cast downward starting from 2.45m (below tall column tops, above altar plinth!)
        # If starting inside a pillar, ray_cast from 2.45m misses or hits underside; also try 3.8m
        for start_z in (2.35, 3.60):
            hit_co, hit_no, _, _ = bvh.ray_cast(Vector((bx, by, start_z)), Vector((0.0, 0.0, -1.0)), 14.0)
            if hit_co is not None and hit_no is not None:
                # Must be upward-facing walkable stone surface (not steep cliff wall or chasm floor)
                if hit_no.z >= 0.55 and -3.6 <= hit_co.z <= 2.35:
                    return float(hit_co.z)
        return None

    raw_grid: list[list[float | None]] = [[None] * grid_n for _ in range(grid_n)]
    for iz in range(grid_n):
        tz = min_z + iz * dz
        for ix in range(grid_n):
            tx = min_x + ix * dx
            raw_grid[iz][ix] = sample_walkable_y(tx, tz)

    # Light morphological close (1-cell gap fill only if >= 5 of 8 neighbors are walkable)
    # so narrow cracks/chipped tiles on stairs never create snags.
    filled = [row[:] for row in raw_grid]
    for iz in range(1, grid_n - 1):
        for ix in range(1, grid_n - 1):
            if raw_grid[iz][ix] is not None:
                continue
            nbs = []
            for oz in (-1, 0, 1):
                for ox in (-1, 0, 1):
                    if ox == 0 and oz == 0:
                        continue
                    v = raw_grid[iz + oz][ix + ox]
                    if v is not None:
                        nbs.append(v)
            if len(nbs) >= 5:
                filled[iz][ix] = sum(nbs) / len(nbs)

    # Flood-fill from player spawn plaza (tx=0, tz=6.0) so disconnected cliff ledges / outer rocks
    # cannot trap players or enemies!
    start_ix = int(round((0.0 - min_x) / dx))
    start_iz = int(round((6.0 - min_z) / dz))
    # Find nearest walkable seed if exact cell isn't hit
    if filled[start_iz][start_ix] is None:
        for r in range(1, 10):
            found = False
            for oz in range(-r, r + 1):
                for ox in range(-r, r + 1):
                    nz, nx = start_iz + oz, start_ix + ox
                    if 0 <= nz < grid_n and 0 <= nx < grid_n and filled[nz][nx] is not None:
                        start_iz, start_ix = nz, nx
                        found = True
                        break
                if found:
                    break
            if found:
                break

    reachable = [[False] * grid_n for _ in range(grid_n)]
    stack = [(start_iz, start_ix)]
    reachable[start_iz][start_ix] = True
    while stack:
        cz, cx = stack.pop()
        ch = filled[cz][cx]
        assert ch is not None
        for oz, ox in ((-1, 0), (1, 0), (0, -1), (0, 1)):
            nz, nx = cz + oz, cx + ox
            if 0 <= nz < grid_n and 0 <= nx < grid_n and not reachable[nz][nx]:
                nh = filled[nz][nx]
                if nh is not None and abs(nh - ch) <= 1.55:
                    reachable[nz][nx] = True
                    stack.append((nz, nx))

    walkable_cells = 0
    for iz in range(grid_n):
        for ix in range(grid_n):
            if reachable[iz][ix] and filled[iz][ix] is not None:
                heights.append(int(round(filled[iz][ix] * 100.0)))
                walkable_cells += 1
            else:
                heights.append(UNWALKABLE)

    bm.free()
    print(f"  Baked {grid_n}x{grid_n} walkable heightmap: {walkable_cells}/{grid_n*grid_n} reachable stone cells")

    # Quick ASCII sanity preview (24x24 downsampled)
    print("  Reachable walkable mask preview (Three.js +Z downward, altar at top-center):")
    for r in range(0, grid_n, 4):
        tz = min_z + r * dz
        line = f"  z={tz:+5.1f} | "
        for c in range(0, grid_n, 4):
            h = heights[r * grid_n + c]
            line += "#" if h != UNWALKABLE else "."
        print(line)

    # Encode heightmap compactly into TypeScript
    ts_code = f'''/**
 * Auto-generated by scripts/process_relic_arena.py from public/models/relic_arena.glb.
 * Exact 96x96 Three.js-space walkable stone floor heightmap (in centimeters) around the
 * Ancient Relic Altar at local (0, 0, 0), plus the 3 approach lanes.
 */

export const RELIC_ARENA_GRID_N = {grid_n};
export const RELIC_ARENA_MIN_X = {min_x};
export const RELIC_ARENA_MAX_X = {max_x};
export const RELIC_ARENA_MIN_Z = {min_z};
export const RELIC_ARENA_MAX_Z = {max_z};
export const RELIC_ARENA_UNWALKABLE = {UNWALKABLE};

/** Player initial defender spot on the upper altar plaza facing the 3 approach bridges (+Z). */
export const RELIC_ARENA_PLAYER_SPAWN = {{ dx: 0, dz: 6.6 }} as const;

/**
 * 3 enemy assault lanes matching the sculpted ancient temple architecture:
 *   0: Center main stone bridge (straight up stairs to altar)
 *   1: Left circular rune terrace -> left stone walkway -> left altar stairs
 *   2: Right circular rune terrace -> right stone walkway -> right altar stairs
 */
export const RELIC_ARENA_LANES: readonly (readonly [number, number][])[] = [
  // Center bridge -> stairs -> altar plaza
  [
    [0.0, 34.5],
    [0.0, 24.0],
    [0.0, 14.5],
    [0.0, 7.2],
    [0.0, 0.0],
  ],
  // Left rune terrace -> left stone parapet -> left stairs -> altar
  [
    [-16.2, 22.8],
    [-16.8, 12.0],
    [-16.6, 2.2],
    [-10.2, 1.2],
    [0.0, 0.0],
  ],
  // Right rune terrace -> right stone parapet -> right stairs -> altar
  [
    [16.2, 22.8],
    [16.8, 12.0],
    [16.6, 2.2],
    [10.2, 1.2],
    [0.0, 0.0],
  ],
];

// Centimeter heights (96 x 96 row-major by iz * N + ix); -9999 = cliff/void.
const HEIGHT_CM = new Int16Array({json.dumps(heights, separators=(",", ":"))});

const STEP_X = (RELIC_ARENA_MAX_X - RELIC_ARENA_MIN_X) / (RELIC_ARENA_GRID_N - 1);
const STEP_Z = (RELIC_ARENA_MAX_Z - RELIC_ARENA_MIN_Z) / (RELIC_ARENA_GRID_N - 1);

function cellCm(ix: number, iz: number): number {{
  if (ix < 0 || ix >= RELIC_ARENA_GRID_N || iz < 0 || iz >= RELIC_ARENA_GRID_N) {{
    return RELIC_ARENA_UNWALKABLE;
  }}
  return HEIGHT_CM[iz * RELIC_ARENA_GRID_N + ix];
}}

export function isRelicArenaWalkable(dx: number, dz: number): boolean {{
  const fx = (dx - RELIC_ARENA_MIN_X) / STEP_X;
  const fz = (dz - RELIC_ARENA_MIN_Z) / STEP_Z;
  const ix = Math.round(fx);
  const iz = Math.round(fz);
  return cellCm(ix, iz) !== RELIC_ARENA_UNWALKABLE;
}}

/**
 * Bilinearly samples the exact stone floor height (meters relative to altar plaza y=0)
 * at local offset (dx, dz) from the relic center. Falls back to nearest valid stone cell
 * within a small search radius so edge steps stay smooth.
 */
export function sampleRelicArenaFloorY(dx: number, dz: number): number | null {{
  const fx = (dx - RELIC_ARENA_MIN_X) / STEP_X;
  const fz = (dz - RELIC_ARENA_MIN_Z) / STEP_Z;
  const x0 = Math.floor(fx);
  const z0 = Math.floor(fz);
  const tx = fx - x0;
  const tz = fz - z0;

  const h00 = cellCm(x0, z0);
  const h10 = cellCm(x0 + 1, z0);
  const h01 = cellCm(x0, z0 + 1);
  const h11 = cellCm(x0 + 1, z0 + 1);

  let sum = 0;
  let wSum = 0;
  if (h00 !== RELIC_ARENA_UNWALKABLE) {{
    const w = (1 - tx) * (1 - tz);
    sum += h00 * w;
    wSum += w;
  }}
  if (h10 !== RELIC_ARENA_UNWALKABLE) {{
    const w = tx * (1 - tz);
    sum += h10 * w;
    wSum += w;
  }}
  if (h01 !== RELIC_ARENA_UNWALKABLE) {{
    const w = (1 - tx) * tz;
    sum += h01 * w;
    wSum += w;
  }}
  if (h11 !== RELIC_ARENA_UNWALKABLE) {{
    const w = tx * tz;
    sum += h11 * w;
    wSum += w;
  }}
  if (wSum > 0.001) {{
    return (sum / wSum) * 0.01;
  }}

  // Nearby fallback up to 3 cells (~1.5m)
  const cx = Math.round(fx);
  const cz = Math.round(fz);
  for (let r = 1; r <= 3; r++) {{
    let best = RELIC_ARENA_UNWALKABLE;
    let bestDistSq = 1e9;
    for (let oz = -r; oz <= r; oz++) {{
      for (let ox = -r; ox <= r; ox++) {{
        const c = cellCm(cx + ox, cz + oz);
        if (c !== RELIC_ARENA_UNWALKABLE) {{
          const d2 = ox * ox + oz * oz;
          if (d2 < bestDistSq) {{
            bestDistSq = d2;
            best = c;
          }}
        }}
      }}
    }}
    if (best !== RELIC_ARENA_UNWALKABLE) return best * 0.01;
  }}
  return null;
}}

/**
 * Clamps a candidate local position (dx, dz) onto the nearest walkable stone cell of the
 * floating ancient temple so players never accidentally fall into the abyss.
 */
export function clampToRelicArenaWalkable(
  dx: number,
  dz: number,
  prevDx: number,
  prevDz: number,
  out: {{ dx: number; dz: number }}
): boolean {{
  if (isRelicArenaWalkable(dx, dz)) {{
    out.dx = dx;
    out.dz = dz;
    return false;
  }}
  // Try axis sliding along X or Z independently for silky railing glide
  if (isRelicArenaWalkable(dx, prevDz)) {{
    out.dx = dx;
    out.dz = prevDz;
    return true;
  }}
  if (isRelicArenaWalkable(prevDx, dz)) {{
    out.dx = prevDx;
    out.dz = dz;
    return true;
  }}
  if (isRelicArenaWalkable(prevDx, prevDz)) {{
    out.dx = prevDx;
    out.dz = prevDz;
    return true;
  }}
  // Emergency rescue back toward nearest walkable cell (or plaza spawn)
  const fx = (dx - RELIC_ARENA_MIN_X) / STEP_X;
  const fz = (dz - RELIC_ARENA_MIN_Z) / STEP_Z;
  const cx = Math.max(0, Math.min(RELIC_ARENA_GRID_N - 1, Math.round(fx)));
  const cz = Math.max(0, Math.min(RELIC_ARENA_GRID_N - 1, Math.round(fz)));
  for (let r = 1; r <= 12; r++) {{
    let bestX = -1;
    let bestZ = -1;
    let bestD2 = 1e9;
    for (let oz = -r; oz <= r; oz++) {{
      for (let ox = -r; ox <= r; ox++) {{
        const nx = cx + ox;
        const nz = cz + oz;
        if (cellCm(nx, nz) !== RELIC_ARENA_UNWALKABLE) {{
          const d2 = ox * ox + oz * oz;
          if (d2 < bestD2) {{
            bestD2 = d2;
            bestX = nx;
            bestZ = nz;
          }}
        }}
      }}
    }}
    if (bestX >= 0) {{
      out.dx = RELIC_ARENA_MIN_X + bestX * STEP_X;
      out.dz = RELIC_ARENA_MIN_Z + bestZ * STEP_Z;
      return true;
    }}
  }}
  out.dx = RELIC_ARENA_PLAYER_SPAWN.dx;
  out.dz = RELIC_ARENA_PLAYER_SPAWN.dz;
  return true;
}}
'''
    OUT_TS.write_text(ts_code, encoding="utf-8")
    print(f"Wrote heightmap module: {OUT_TS} ({OUT_TS.stat().st_size / 1024:.1f} KB)")


def main() -> None:
    print(f"=== Processing {SRC_GLB.name} -> {OUT_GLB.name} ===")
    clear_scene()
    bpy.ops.import_scene.gltf(filepath=str(SRC_GLB))
    obj = next(o for o in bpy.data.objects if o.type == "MESH")
    bpy.context.view_layer.update()

    # Bake world transform and align altar center -> (0,0), plaza floor -> Z=0, scale=48x
    mw = obj.matrix_world.copy()
    obj.parent = None
    obj.matrix_world = Matrix.Identity(4)
    obj.data.transform(mw)

    align_offset = Vector((-RAW_ALTAR_X, -RAW_ALTAR_Y, -RAW_PLAZA_Z))
    for v in obj.data.vertices:
        v.co = (v.co + align_offset) * ARENA_SCALE
    obj.data.update()

    # 1. Bake exact 96x96 walkable heightmap from full-resolution geometry BEFORE decimation
    bake_heightmap_ts(obj)

    # 2. Weld UV-split verts & decimate cleanly to ~18,000 tris
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    before_v = len(bm.verts)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-4)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.update()

    cur_tris = sum(max(0, len(p.vertices) - 2) for p in obj.data.polygons)
    target_tris = 18000
    print(f"  Welded verts: {before_v} -> {len(obj.data.vertices)}, tris={cur_tris}")
    if cur_tris > target_tris:
        mod = obj.modifiers.new(name="Decimate", type="DECIMATE")
        mod.decimate_type = "COLLAPSE"
        mod.ratio = max(0.05, min(1.0, target_tris / float(cur_tris)))
        mod.use_collapse_triangulate = True
        bpy.ops.object.select_all(action="DESELECT")
        obj.select_set(True)
        bpy.context.view_layer.objects.active = obj
        bpy.ops.object.modifier_apply(modifier=mod.name)

    for p in obj.data.polygons:
        p.use_smooth = True
    obj.data.validate(clean_customdata=False)
    obj.data.update()
    final_tris = sum(max(0, len(p.vertices) - 2) for p in obj.data.polygons)
    print(f"  Decimated: verts={len(obj.data.vertices)}, tris={final_tris}")

    obj.name = "AncientRelicArena"
    obj.data.name = "AncientRelicArena_Mesh"

    # 3. Optimize textures & export compact WEBP GLB
    optimize_textures(base_max=1024, normal_max=1024, orm_max=512)
    bpy.ops.outliner.orphans_purge(do_recursive=True)
    bpy.ops.export_scene.gltf(
        filepath=str(OUT_GLB),
        export_format="GLB",
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT",
        export_image_format="WEBP",
        export_image_quality=82,
        export_animations=False,
    )
    print(f"Exported {OUT_GLB} ({OUT_GLB.stat().st_size / 1024:.1f} KB)")

    # 4. Render QA image of optimized arena
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE"
    scene.render.resolution_x = 960
    scene.render.resolution_y = 600
    world = bpy.data.worlds.new("W")
    world.use_nodes = True
    world.node_tree.nodes["Background"].inputs["Color"].default_value = (0.08, 0.11, 0.18, 1.0)
    scene.world = world
    cam_d = bpy.data.cameras.new("C")
    cam_d.lens = 36
    cam = bpy.data.objects.new("C", cam_d)
    scene.collection.objects.link(cam)
    cam.location = Vector((28.0, -48.0, 28.0))
    cam.rotation_euler = (Vector((0.0, -8.0, 0.0)) - cam.location).to_track_quat("-Z", "Y").to_euler()
    scene.camera = cam
    sun_d = bpy.data.lights.new("S", type="SUN")
    sun_d.energy = 3.2
    sun = bpy.data.objects.new("S", sun_d)
    scene.collection.objects.link(sun)
    sun.rotation_euler = Euler((math.radians(48), 0, math.radians(32)), "XYZ")
    scene.render.filepath = str(QA_DIR / "relic_arena_optimized_qa.png")
    bpy.ops.render.render(write_still=True)


if __name__ == "__main__":
    main()
