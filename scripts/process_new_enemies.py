"""Blender pipeline to decimate, optimize, rig (custom 12-bone skeleton), and bake
Idle / Run / Attack skeletal animations for the 2 new Relic Last Stand enemy GLBs:

  - public/models/哥布林.glb -> public/models/enemy_goblin.glb (runner: 疾风魔物, ~5.5k tris)
  - public/models/超级兵.glb -> public/models/enemy_golem.glb  (tank: 重甲岩魔, ~6.0k tris)

Usage:
  blender -b --factory-startup --python-exit-code 1 --python scripts/process_new_enemies.py
"""

from __future__ import annotations

import math
from pathlib import Path

import bmesh
import bpy
from mathutils import Euler, Matrix, Quaternion, Vector

ROOT = Path(__file__).resolve().parents[1]
MODELS_DIR = ROOT / "public" / "models"
QA_DIR = Path(
    "/Users/liuhaorannvpengyou/Library/Application Support/baocode/antigravity/home/antigravity-cli"
    "/brain/21570ee3-655b-4ad3-9779-b1739ed5f869/scratch/qa_enemies"
)
QA_DIR.mkdir(parents=True, exist_ok=True)

BONE_NAMES = [
    "Root",
    "Hips",
    "Spine",
    "Head",
    "Arm.L",
    "ForeArm.L",
    "Arm.R",
    "ForeArm.R",
    "Thigh.L",
    "Shin.L",
    "Thigh.R",
    "Shin.R",
]


def clear_scene() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)


def clamp01(x: float) -> float:
    return 0.0 if x < 0.0 else (1.0 if x > 1.0 else x)


def smoothstep(edge0: float, edge1: float, x: float) -> float:
    if abs(edge1 - edge0) < 1e-8:
        return 1.0 if x >= edge1 else 0.0
    t = clamp01((x - edge0) / (edge1 - edge0))
    return t * t * (3.0 - 2.0 * t)


def bake_world_transform(obj: bpy.types.Object) -> None:
    bpy.context.view_layer.update()
    mw = obj.matrix_world.copy()
    obj.parent = None
    obj.matrix_world = Matrix.Identity(4)
    obj.location = (0.0, 0.0, 0.0)
    obj.rotation_mode = "XYZ"
    obj.rotation_euler = (0.0, 0.0, 0.0)
    obj.scale = (1.0, 1.0, 1.0)
    obj.data.transform(mw)
    obj.data.update()


def weld_and_decimate(obj: bpy.types.Object, target_tris: int) -> None:
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    before_v = len(bm.verts)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.update()

    cur_tris = sum(max(0, len(p.vertices) - 2) for p in obj.data.polygons)
    print(f"  Welded verts: {before_v} -> {len(obj.data.vertices)}, tris={cur_tris}")

    if cur_tris > target_tris:
        ratio = max(0.01, min(1.0, target_tris / float(cur_tris)))
        mod = obj.modifiers.new(name="Decimate", type="DECIMATE")
        mod.decimate_type = "COLLAPSE"
        mod.ratio = ratio
        mod.use_collapse_triangulate = True
        bpy.ops.object.select_all(action="DESELECT")
        obj.select_set(True)
        bpy.context.view_layer.objects.active = obj
        bpy.ops.object.modifier_apply(modifier=mod.name)

    bm = bmesh.new()
    bm.from_mesh(obj.data)
    loose = [v for v in bm.verts if not v.link_faces]
    if loose:
        bmesh.ops.delete(bm, geom=loose, context="VERTS")
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(obj.data)
    bm.free()

    for p in obj.data.polygons:
        p.use_smooth = True
    obj.data.validate(clean_customdata=False)
    obj.data.update()
    final_tris = sum(max(0, len(p.vertices) - 2) for p in obj.data.polygons)
    print(f"  Decimated: verts={len(obj.data.vertices)}, tris={final_tris}")


def optimize_textures(base_max: int = 512, map_max: int = 512) -> None:
    base_imgs: set[bpy.types.Image] = set()
    for mat in bpy.data.materials:
        if not mat.use_nodes or not mat.node_tree:
            continue
        for node in mat.node_tree.nodes:
            if node.type == "TEX_IMAGE" and node.image:
                for out in node.outputs:
                    for link in out.links:
                        if link.to_socket.name == "Base Color":
                            base_imgs.add(node.image)

    for img in bpy.data.images:
        if img.size[0] <= 0 or img.size[1] <= 0:
            continue
        limit = base_max if img in base_imgs else map_max
        w, h = img.size[0], img.size[1]
        if max(w, h) > limit:
            sc = limit / float(max(w, h))
            nw = max(64, int(round(w * sc)))
            nh = max(64, int(round(h * sc)))
            img.scale(nw, nh)
            img.pack()
            print(f"  Resized {img.name}: {w}x{h} -> {nw}x{nh}")


def smooth_weights_graph(
    obj: bpy.types.Object,
    weights: list[dict[str, float]],
    iterations: int = 4,
    alpha: float = 0.45,
    lock_mask: list[bool] | None = None,
    barrier_fn=None,
) -> list[dict[str, float]]:
    adj: list[list[int]] = [[] for _ in range(len(obj.data.vertices))]
    for e in obj.data.edges:
        a, b = e.vertices[0], e.vertices[1]
        if barrier_fn is not None and not barrier_fn(a, b):
            continue
        adj[a].append(b)
        adj[b].append(a)

    cur = [dict(w) for w in weights]
    for _ in range(iterations):
        nxt: list[dict[str, float]] = []
        for i, wi in enumerate(cur):
            if lock_mask and lock_mask[i]:
                nxt.append(dict(wi))
                continue
            nbs = adj[i]
            if not nbs:
                nxt.append(dict(wi))
                continue
            acc: dict[str, float] = {}
            for k, v in wi.items():
                acc[k] = acc.get(k, 0.0) + v * (1.0 - alpha)
            inv_n = alpha / float(len(nbs))
            for nb in nbs:
                for k, v in cur[nb].items():
                    acc[k] = acc.get(k, 0.0) + v * inv_n
            top4 = sorted(((k, v) for k, v in acc.items() if v > 1e-4), key=lambda kv: -kv[1])[:4]
            s = sum(v for _, v in top4)
            nxt.append({k: v / s for k, v in top4} if s > 1e-6 else dict(wi))
        cur = nxt
    return cur


def apply_weights(obj: bpy.types.Object, weights: list[dict[str, float]]) -> None:
    obj.vertex_groups.clear()
    vgs = {b: obj.vertex_groups.new(name=b) for b in BONE_NAMES}
    for vi, wd in enumerate(weights):
        top4 = sorted(((k, v) for k, v in wd.items() if v > 1e-4), key=lambda kv: -kv[1])[:4]
        s = sum(v for _, v in top4)
        if s <= 1e-6:
            vgs["Hips"].add([vi], 1.0, "REPLACE")
        else:
            for k, v in top4:
                vgs[k].add([vi], v / s, "REPLACE")


def bind_geodesic_weights_with_weapon_lock(
    obj: bpy.types.Object,
    arm_obj: bpy.types.Object,
    weapon_seed_pred,
    weapon_stop_pred,
    sigma: float = 0.16,
    extra_smooth_iters: int = 3,
) -> None:
    """Topology-aware Multi-Source Geodesic Dijkstra skinning:
    computes surface-graph geodesic distance from every deform bone to every vertex,
    making cross-limb bleeding (e.g. boot -> forearm) mathematically impossible!
    Also rigidly locks weapon vertices (flood-filled from weapon tip) 100% to ForeArm.R.
    """
    import heapq

    verts = obj.data.vertices
    n_verts = len(verts)
    adj: list[list[tuple[int, float]]] = [[] for _ in range(n_verts)]
    for e in obj.data.edges:
        a, b = e.vertices[0], e.vertices[1]
        d = (verts[a].co - verts[b].co).length
        adj[a].append((b, d))
        adj[b].append((a, d))

    deform_bones = [b for b in arm_obj.data.bones if b.name != "Root"]

    def point_seg_dist(p: Vector, a: Vector, b: Vector) -> float:
        ab = b - a
        ab2 = ab.length_squared
        if ab2 < 1e-8:
            return (p - a).length
        t = clamp01((p - a).dot(ab) / ab2)
        return (p - (a + ab * t)).length

    # Compute geodesic distance field from each bone along mesh edges
    geo_dists: dict[str, list[float]] = {}
    for b in deform_bones:
        ha = b.head_local
        tb = b.tail_local
        # Seed top closest vertices along 5 samples of the bone segment (strictly closest to this bone vs all others!)
        dist = [1e9] * n_verts
        pq: list[tuple[float, int]] = []
        for s_idx in range(5):
            st = s_idx / 4.0
            sp = ha.lerp(tb, st)
            # Find nearest 4 vertices to sample point whose nearest bone is this bone
            best_vs = sorted(range(n_verts), key=lambda vi: (verts[vi].co - sp).length)[:6]
            for vi in best_vs:
                d_self = point_seg_dist(verts[vi].co, ha, tb)
                # Ensure seed truly belongs to this bone (closest bone segment)
                is_best = True
                for ob in deform_bones:
                    if ob is b:
                        continue
                    if point_seg_dist(verts[vi].co, ob.head_local, ob.tail_local) < d_self * 0.92:
                        is_best = False
                        break
                if is_best and d_self < dist[vi]:
                    dist[vi] = d_self
                    heapq.heappush(pq, (d_self, vi))
        # Fallback if a bone is deeply buried: seed the single closest vertex to its midpoint
        if not pq:
            mid = 0.5 * (ha + tb)
            vi = min(range(n_verts), key=lambda k: (verts[k].co - mid).length)
            d0 = (verts[vi].co - mid).length
            dist[vi] = d0
            heapq.heappush(pq, (d0, vi))

        while pq:
            d, u = heapq.heappop(pq)
            if d > dist[u] + 1e-7:
                continue
            for nb, w_edge in adj[u]:
                nd = d + w_edge
                if nd < dist[nb]:
                    dist[nb] = nd
                    heapq.heappush(pq, (nd, nb))
        geo_dists[b.name] = dist

    # Flood-fill weapon vertices from tip so rigid mace/hammer stays 100% locked to ForeArm.R
    weapon_verts: set[int] = set()
    w_seeds = [i for i in range(n_verts) if weapon_seed_pred(verts[i].co)]
    stack = list(w_seeds)
    weapon_verts.update(w_seeds)
    while stack:
        u = stack.pop()
        for nb, _ in adj[u]:
            if nb not in weapon_verts and not weapon_stop_pred(verts[nb].co):
                weapon_verts.add(nb)
                stack.append(nb)
    print(f"  Geodesic skinning: {n_verts} verts, rigid weapon={len(weapon_verts)} verts")

    weights: list[dict[str, float]] = []
    lock_mask: list[bool] = []
    inv_2sig2 = 1.0 / (2.0 * sigma * sigma)
    for i in range(n_verts):
        if i in weapon_verts:
            weights.append({"ForeArm.R": 1.0})
            lock_mask.append(True)
            continue
        lock_mask.append(False)
        # Convert geodesic distances into smooth softmax-like Gaussian weights anchored at min_d
        ds = [(b.name, geo_dists[b.name][i]) for b in deform_bones]
        min_d = min(d for _, d in ds)
        wd: dict[str, float] = {}
        for bn, d in ds:
            delta = d - min_d
            if delta < sigma * 2.4:
                wd[bn] = math.exp(-(delta * delta) * inv_2sig2)
        weights.append(wd)

    if extra_smooth_iters > 0:
        weights = smooth_weights_graph(obj, weights, iterations=extra_smooth_iters, alpha=0.42, lock_mask=lock_mask)

    apply_weights(obj, weights)
    obj.parent = arm_obj
    arm_mod = obj.modifiers.new(name="Armature", type="ARMATURE")
    arm_mod.object = arm_obj
    arm_mod.use_deform_preserve_volume = True


def create_armature(
    name: str,
    bone_defs: dict[str, tuple[Vector, Vector, str | None]],
) -> bpy.types.Object:
    arm_data = bpy.data.armatures.new(name)
    arm_obj = bpy.data.objects.new(name, arm_data)
    bpy.context.scene.collection.objects.link(arm_obj)
    bpy.ops.object.select_all(action="DESELECT")
    arm_obj.select_set(True)
    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.mode_set(mode="EDIT")

    created: dict[str, bpy.types.EditBone] = {}
    for bname in BONE_NAMES:
        head, tail, parent_name = bone_defs[bname]
        eb = arm_data.edit_bones.new(bname)
        eb.head = head
        eb.tail = tail
        if parent_name:
            eb.parent = created[parent_name]
        created[bname] = eb

    bpy.ops.object.mode_set(mode="OBJECT")
    for pb in arm_obj.pose.bones:
        pb.rotation_mode = "XYZ"
    return arm_obj


def bake_action_to_nla(
    arm_obj: bpy.types.Object,
    action_name: str,
    frame_end: int,
    pose_fn,
) -> bpy.types.Action:
    """Create a clean keyframed Action (every 2 frames + endpoints) and push it to an NLA track."""
    action = bpy.data.actions.new(name=action_name)
    arm_obj.animation_data_create()
    arm_obj.animation_data.action = action

    # Reset all pose bones
    def reset_pose():
        for pb in arm_obj.pose.bones:
            pb.rotation_mode = "XYZ"
            pb.location = (0.0, 0.0, 0.0)
            pb.rotation_euler = (0.0, 0.0, 0.0)
            pb.scale = (1.0, 1.0, 1.0)

    frames = list(range(0, frame_end + 1, 2))
    if frames[-1] != frame_end:
        frames.append(frame_end)

    for f in frames:
        t = f / float(frame_end)
        reset_pose()
        pose_fn(arm_obj, t)
        for pb in arm_obj.pose.bones:
            pb.keyframe_insert(data_path="rotation_euler", frame=f)
            if pb.name == "Hips":
                pb.keyframe_insert(data_path="location", frame=f)

    # Push onto NLA track so glTF exporter exports all 3 actions cleanly
    track = arm_obj.animation_data.nla_tracks.new()
    track.name = action_name
    strip = track.strips.new(name=action_name, start=0, action=action)
    strip.action_frame_start = 0
    strip.action_frame_end = frame_end
    arm_obj.animation_data.action = None
    reset_pose()
    return action


def world_euler_to_bone_local(pb: bpy.types.PoseBone, rx_deg: float, ry_deg: float, rz_deg: float) -> Euler:
    """Convert an intuitive character-world XYZ rotation (in degrees, +X pitch forward/up, +Y roll, +Z yaw)
    into the pose bone's local XYZ Euler rotation."""
    # Bone rest rotation matrix in armature space
    rest_mat = pb.bone.matrix_local.to_3x3()
    world_rot = Euler((math.radians(rx_deg), math.radians(ry_deg), math.radians(rz_deg)), "XYZ").to_matrix()
    local_rot = rest_mat.inverted() @ world_rot @ rest_mat
    return local_rot.to_euler("XYZ")


def set_world_rot(arm_obj: bpy.types.Object, bone_name: str, rx_deg: float, ry_deg: float, rz_deg: float) -> None:
    pb = arm_obj.pose.bones[bone_name]
    pb.rotation_euler = world_euler_to_bone_local(pb, rx_deg, ry_deg, rz_deg)


def set_world_loc(arm_obj: bpy.types.Object, bone_name: str, dx: float, dy: float, dz: float) -> None:
    pb = arm_obj.pose.bones[bone_name]
    rest_mat = pb.bone.matrix_local.to_3x3()
    pb.location = rest_mat.inverted() @ Vector((dx, dy, dz))


def render_enemy_qa(glb_path: Path, out_png: Path, cam_dist: float, target_z: float) -> None:
    """Re-import exported enemy GLB and render Rest | Run mid-stride | Attack smash side-by-side."""
    clear_scene()
    samples = [
        (-cam_dist * 0.44, 0.0, None, 0),
        (0.0, -28.0, "Run", 6),
        (cam_dist * 0.44, 24.0, "Attack", 12),
    ]
    for dx, yaw_deg, act_name, frame in samples:
        pre = set(bpy.data.objects)
        bpy.ops.import_scene.gltf(filepath=str(glb_path))
        new_objs = [o for o in bpy.data.objects if o not in pre]
        arm = next(o for o in new_objs if o.type == "ARMATURE")
        root = arm.parent or arm
        root.location.x += dx
        root.rotation_euler.z = math.radians(yaw_deg)
        if act_name and arm.animation_data:
            # Enable only the requested NLA track so Blender 5.3 evaluates the baked glTF clip
            arm.animation_data.action = None
            matched = False
            for tr in arm.animation_data.nla_tracks:
                hit = tr.name == act_name or tr.name.startswith(act_name + ".")
                tr.mute = not hit
                if hit:
                    matched = True
            if not matched:
                act = next((a for a in bpy.data.actions if a.name == act_name or a.name.startswith(act_name + ".")), None)
                if act:
                    arm.animation_data.action = act
                    if hasattr(arm.animation_data, "action_slot") and act.slots:
                        arm.animation_data.action_slot = act.slots[0]
            bpy.context.scene.frame_set(frame)
            bpy.context.view_layer.update()
            deps = bpy.context.evaluated_depsgraph_get()
            for m in [o for o in new_objs if o.type == "MESH"]:
                ev = m.evaluated_get(deps)
                new_data = bpy.data.meshes.new_from_object(ev, depsgraph=deps)
                m.modifiers.clear()
                m.data = new_data
            arm.animation_data_clear()

    bpy.context.view_layer.update()

    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE"
    scene.render.resolution_x = 1200
    scene.render.resolution_y = 600
    world = bpy.data.worlds.new("QAWorld")
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs["Color"].default_value = (0.14, 0.16, 0.22, 1.0)
        bg.inputs["Strength"].default_value = 1.0
    scene.world = world

    cam_data = bpy.data.cameras.new("QACam")
    cam_data.lens = 50
    cam = bpy.data.objects.new("QACam", cam_data)
    scene.collection.objects.link(cam)
    cam.location = Vector((0.0, -cam_dist * 1.75, target_z + 0.25))
    cam.rotation_euler = (Vector((0.0, 0.0, target_z)) - cam.location).to_track_quat("-Z", "Y").to_euler()
    scene.camera = cam

    sun_data = bpy.data.lights.new("QASun", type="SUN")
    sun_data.energy = 3.2
    sun = bpy.data.objects.new("QASun", sun_data)
    scene.collection.objects.link(sun)
    sun.rotation_euler = Euler((math.radians(48), 0.0, math.radians(32)), "XYZ")

    fill_data = bpy.data.lights.new("QAFill", type="SUN")
    fill_data.energy = 1.6
    fill = bpy.data.objects.new("QAFill", fill_data)
    scene.collection.objects.link(fill)
    fill.rotation_euler = Euler((math.radians(35), 0.0, math.radians(-145)), "XYZ")

    scene.render.filepath = str(out_png)
    bpy.ops.render.render(write_still=True)


# ---------------------------------------------------------------------------
# 1. GOBLIN (哥布林.glb -> enemy_goblin.glb)
# ---------------------------------------------------------------------------
def build_goblin() -> None:
    print("\n=== Building enemy_goblin.glb (哥布林 / Runner) ===")
    clear_scene()
    bpy.ops.import_scene.gltf(filepath=str(MODELS_DIR / "哥布林.glb"))
    obj = next(o for o in bpy.data.objects if o.type == "MESH")
    bake_world_transform(obj)
    weld_and_decimate(obj, target_tris=5500)

    # Scale to ~1.80m total height, center core on X=0, Y=0, feet at Z=0
    pts = [v.co.copy() for v in obj.data.vertices]
    zmin, zmax = min(p.z for p in pts), max(p.z for p in pts)
    H = zmax - zmin
    # Use legs/torso core (z_frac in [0.05, 0.55], middle 60% X) to find true body center X
    feet_xs = [p.x for p in pts if p.z < zmin + 0.12 * H]
    cx = 0.5 * (min(feet_xs) + max(feet_xs)) if feet_xs else 0.0
    core_ys = [p.y for p in pts if zmin + 0.30 * H <= p.z <= zmin + 0.60 * H and abs(p.x - cx) < 0.16]
    cy = sum(core_ys) / max(1, len(core_ys))

    scale = 1.80 / max(0.2, H)
    offset = Vector((-cx * scale, -cy * scale, -zmin * scale))
    for v in obj.data.vertices:
        v.co = v.co * scale + offset
    obj.data.update()
    print(f"  Aligned Goblin: scale={scale:.4f}, H={H * scale:.3f}m")

    bone_defs = {
        "Root": (Vector((0.0, 0.0, 0.0)), Vector((0.0, 0.0, 0.18)), None),
        "Hips": (Vector((0.0, 0.0, 0.62)), Vector((0.0, 0.0, 0.78)), "Root"),
        "Spine": (Vector((0.0, 0.0, 0.78)), Vector((0.0, 0.0, 1.06)), "Hips"),
        "Head": (Vector((0.0, -0.02, 1.06)), Vector((0.0, -0.04, 1.54)), "Spine"),
        "Arm.L": (Vector((0.26, 0.0, 0.98)), Vector((0.46, 0.0, 0.68)), "Spine"),
        "ForeArm.L": (Vector((0.46, 0.0, 0.68)), Vector((0.60, -0.04, 0.36)), "Arm.L"),
        "Arm.R": (Vector((-0.26, 0.0, 0.98)), Vector((-0.42, 0.0, 0.70)), "Spine"),
        "ForeArm.R": (Vector((-0.42, 0.0, 0.70)), Vector((-0.68, -0.10, 0.54)), "Arm.R"),
        "Thigh.L": (Vector((0.16, 0.0, 0.60)), Vector((0.23, -0.02, 0.32)), "Hips"),
        "Shin.L": (Vector((0.23, -0.02, 0.32)), Vector((0.24, -0.02, 0.04)), "Thigh.L"),
        "Thigh.R": (Vector((-0.16, 0.0, 0.60)), Vector((-0.23, -0.02, 0.32)), "Hips"),
        "Shin.R": (Vector((-0.23, -0.02, 0.32)), Vector((-0.24, -0.02, 0.04)), "Thigh.R"),
    }
    arm_obj = create_armature("GoblinArmature", bone_defs)

    obj.name = "Enemy_Goblin"
    obj.data.name = "Enemy_Goblin_Mesh"
    bind_geodesic_weights_with_weapon_lock(
        obj,
        arm_obj,
        weapon_seed_pred=lambda co: co.x < -0.58 and co.z < 0.88,
        weapon_stop_pred=lambda co: co.x > -0.44 or co.z > 0.90,
        sigma=0.14,
        extra_smooth_iters=3,
    )

    # Bake 3 expressive animations (Idle, Run, Attack)
    def anim_idle(arm, t):
        s = math.sin(t * math.tau)
        c = math.cos(t * math.tau)
        set_world_loc(arm, "Hips", 0.0, 0.0, 0.025 * s)
        set_world_rot(arm, "Spine", 4.0 + 3.0 * s, 0.0, 4.0 * c)
        set_world_rot(arm, "Head", -3.0 * s, 3.0 * c, 8.0 * c)
        set_world_rot(arm, "Arm.L", 4.0 * s, -4.0 * s, 0.0)
        set_world_rot(arm, "Arm.R", -6.0 * s, 5.0 * s, 0.0)
        set_world_rot(arm, "ForeArm.R", -10.0 * s, 0.0, 0.0)

    def anim_run(arm, t):
        p = t * math.tau
        s = math.sin(p)
        c = math.cos(p)
        bounce = abs(s)
        set_world_loc(arm, "Hips", 0.0, 0.0, 0.09 * bounce - 0.03)
        set_world_rot(arm, "Hips", 10.0, 5.0 * s, 8.0 * s)
        set_world_rot(arm, "Spine", 14.0 + 4.0 * bounce, -4.0 * s, -12.0 * s)
        set_world_rot(arm, "Head", -12.0, 4.0 * s, 6.0 * s)
        # Legs alternating snappy goblin sprint
        set_world_rot(arm, "Thigh.L", 42.0 * s, 0.0, 0.0)
        set_world_rot(arm, "Shin.L", -max(0.0, -c) * 48.0 - 8.0, 0.0, 0.0)
        set_world_rot(arm, "Thigh.R", -42.0 * s, 0.0, 0.0)
        set_world_rot(arm, "Shin.R", -max(0.0, c) * 48.0 - 8.0, 0.0, 0.0)
        # Arms swing opposite legs; right arm raises mace excitedly
        set_world_rot(arm, "Arm.L", -40.0 * s, 0.0, 0.0)
        set_world_rot(arm, "ForeArm.L", 22.0 + 14.0 * (-s), 0.0, 0.0)
        set_world_rot(arm, "Arm.R", 34.0 * s + 18.0, 0.0, 0.0)
        set_world_rot(arm, "ForeArm.R", 24.0 + 18.0 * s, 0.0, 0.0)

    def anim_attack(arm, t):
        # 0..0.38 windup (raise mace high, lean back) -> 0.38..0.62 smash down! -> 0.62..1.0 recover
        if t < 0.38:
            k = smoothstep(0.0, 0.38, t)
            wind, smash = k, 0.0
        elif t < 0.62:
            k = smoothstep(0.38, 0.62, t)
            wind, smash = 1.0 - k, k
        else:
            k = smoothstep(0.62, 1.0, t)
            wind, smash = 0.0, 1.0 - k

        set_world_loc(arm, "Hips", 0.0, -0.14 * smash + 0.05 * wind, 0.06 * wind - 0.08 * smash)
        set_world_rot(arm, "Spine", -18.0 * wind + 32.0 * smash, 0.0, -22.0 * wind + 26.0 * smash)
        set_world_rot(arm, "Head", 10.0 * wind - 12.0 * smash, 0.0, 14.0 * wind - 14.0 * smash)
        set_world_rot(arm, "Arm.R", 98.0 * wind - 68.0 * smash, 14.0 * wind, -16.0 * wind + 24.0 * smash)
        set_world_rot(arm, "ForeArm.R", 32.0 * wind - 24.0 * smash, 0.0, 0.0)
        set_world_rot(arm, "Arm.L", -28.0 * wind + 34.0 * smash, 0.0, 0.0)
        set_world_rot(arm, "Thigh.L", 16.0 * smash, 0.0, 0.0)
        set_world_rot(arm, "Thigh.R", -18.0 * smash, 0.0, 0.0)

    bpy.context.scene.render.fps = 30
    bake_action_to_nla(arm_obj, "Idle", 30, anim_idle)
    bake_action_to_nla(arm_obj, "Run", 24, anim_run)
    bake_action_to_nla(arm_obj, "Attack", 24, anim_attack)

    optimize_textures(base_max=512, map_max=512)
    bpy.ops.outliner.orphans_purge(do_recursive=True)

    out_glb = MODELS_DIR / "enemy_goblin.glb"
    bpy.ops.export_scene.gltf(
        filepath=str(out_glb),
        export_format="GLB",
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT",
        export_image_format="WEBP",
        export_image_quality=80,
        export_skins=True,
        export_animations=True,
        export_animation_mode="NLA_TRACKS",
        export_bake_animation=True,
    )
    print(f"Exported {out_glb} ({out_glb.stat().st_size / 1024:.1f} KB)")
    render_enemy_qa(out_glb, QA_DIR / "enemy_goblin_qa.png", cam_dist=3.6, target_z=0.90)


# ---------------------------------------------------------------------------
# 2. GOLEM / SUPER MINION (超级兵.glb -> enemy_golem.glb)
# ---------------------------------------------------------------------------
def build_golem() -> None:
    print("\n=== Building enemy_golem.glb (超级兵 / Tank) ===")
    clear_scene()
    bpy.ops.import_scene.gltf(filepath=str(MODELS_DIR / "超级兵.glb"))
    obj = next(o for o in bpy.data.objects if o.type == "MESH")
    bake_world_transform(obj)
    weld_and_decimate(obj, target_tris=6000)

    pts = [v.co.copy() for v in obj.data.vertices]
    zmin, zmax = min(p.z for p in pts), max(p.z for p in pts)
    H = zmax - zmin
    feet_xs = [p.x for p in pts if p.z < zmin + 0.14 * H]
    cx = 0.5 * (min(feet_xs) + max(feet_xs)) if feet_xs else 0.0
    core_ys = [p.y for p in pts if zmin + 0.30 * H <= p.z <= zmin + 0.65 * H and abs(p.x - cx) < 0.22]
    cy = sum(core_ys) / max(1, len(core_ys))

    scale = 2.65 / max(0.2, H)
    offset = Vector((-cx * scale, -cy * scale, -zmin * scale))
    for v in obj.data.vertices:
        v.co = v.co * scale + offset
    obj.data.update()
    print(f"  Aligned Golem: scale={scale:.4f}, H={H * scale:.3f}m")

    bone_defs = {
        "Root": (Vector((0.0, 0.0, 0.0)), Vector((0.0, 0.0, 0.25)), None),
        "Hips": (Vector((0.0, 0.0, 0.98)), Vector((0.0, 0.0, 1.24)), "Root"),
        "Spine": (Vector((0.0, 0.0, 1.24)), Vector((0.0, 0.0, 1.98)), "Hips"),
        "Head": (Vector((0.0, -0.06, 1.88)), Vector((0.0, -0.10, 2.34)), "Spine"),
        "Arm.L": (Vector((0.68, 0.0, 1.84)), Vector((0.94, 0.0, 1.32)), "Spine"),
        "ForeArm.L": (Vector((0.94, 0.0, 1.32)), Vector((1.10, -0.12, 0.78)), "Arm.L"),
        "Arm.R": (Vector((-0.68, 0.0, 1.84)), Vector((-0.90, 0.0, 1.32)), "Spine"),
        "ForeArm.R": (Vector((-0.90, 0.0, 1.32)), Vector((-1.36, -0.22, 0.96)), "Arm.R"),
        "Thigh.L": (Vector((0.36, 0.0, 0.94)), Vector((0.44, -0.02, 0.48)), "Hips"),
        "Shin.L": (Vector((0.44, -0.02, 0.48)), Vector((0.46, -0.04, 0.06)), "Thigh.L"),
        "Thigh.R": (Vector((-0.36, 0.0, 0.94)), Vector((-0.44, -0.02, 0.48)), "Hips"),
        "Shin.R": (Vector((-0.44, -0.02, 0.48)), Vector((-0.46, -0.04, 0.06)), "Thigh.R"),
    }
    arm_obj = create_armature("GolemArmature", bone_defs)

    obj.name = "Enemy_Golem"
    obj.data.name = "Enemy_Golem_Mesh"
    bind_geodesic_weights_with_weapon_lock(
        obj,
        arm_obj,
        weapon_seed_pred=lambda co: co.x < -1.10 and co.z < 1.65,
        weapon_stop_pred=lambda co: co.x > -0.92 or co.z > 1.72,
        sigma=0.22,
        extra_smooth_iters=3,
    )

    def anim_idle(arm, t):
        s = math.sin(t * math.tau)
        c = math.cos(t * math.tau)
        set_world_loc(arm, "Hips", 0.0, 0.0, 0.04 * s)
        set_world_rot(arm, "Spine", 3.0 + 3.0 * s, 2.0 * c, 0.0)
        set_world_rot(arm, "Head", -2.0 * s, 0.0, 5.0 * c)
        set_world_rot(arm, "Arm.L", 4.0 * s, -3.0 * s, 0.0)
        set_world_rot(arm, "Arm.R", -5.0 * s, 3.0 * s, 0.0)

    def anim_run(arm, t):
        p = t * math.tau
        s = math.sin(p)
        c = math.cos(p)
        bounce = abs(s)
        set_world_loc(arm, "Hips", 0.0, 0.0, 0.11 * bounce - 0.04)
        set_world_rot(arm, "Hips", 7.0, 7.0 * s, 7.0 * s)
        set_world_rot(arm, "Spine", 9.0 + 3.0 * bounce, -5.0 * s, -10.0 * s)
        set_world_rot(arm, "Head", -7.0, 3.0 * s, 5.0 * s)
        set_world_rot(arm, "Thigh.L", 30.0 * s, 0.0, 0.0)
        set_world_rot(arm, "Shin.L", -max(0.0, -c) * 34.0 - 5.0, 0.0, 0.0)
        set_world_rot(arm, "Thigh.R", -30.0 * s, 0.0, 0.0)
        set_world_rot(arm, "Shin.R", -max(0.0, c) * 34.0 - 5.0, 0.0, 0.0)
        set_world_rot(arm, "Arm.L", -28.0 * s, 0.0, 0.0)
        set_world_rot(arm, "ForeArm.L", 16.0 + 10.0 * (-s), 0.0, 0.0)
        set_world_rot(arm, "Arm.R", 26.0 * s + 10.0, 0.0, 0.0)
        set_world_rot(arm, "ForeArm.R", 14.0 + 12.0 * s, 0.0, 0.0)

    def anim_attack(arm, t):
        # Heavy two-beat overhead hammer slam!
        if t < 0.42:
            k = smoothstep(0.0, 0.42, t)
            wind, smash = k, 0.0
        elif t < 0.66:
            k = smoothstep(0.42, 0.66, t)
            wind, smash = 1.0 - k, k
        else:
            k = smoothstep(0.66, 1.0, t)
            wind, smash = 0.0, 1.0 - k

        set_world_loc(arm, "Hips", 0.0, -0.20 * smash + 0.08 * wind, 0.09 * wind - 0.14 * smash)
        set_world_rot(arm, "Spine", -20.0 * wind + 34.0 * smash, 0.0, -24.0 * wind + 26.0 * smash)
        set_world_rot(arm, "Head", 8.0 * wind - 10.0 * smash, 0.0, 12.0 * wind - 12.0 * smash)
        set_world_rot(arm, "Arm.R", 104.0 * wind - 64.0 * smash, 16.0 * wind, -18.0 * wind + 22.0 * smash)
        set_world_rot(arm, "ForeArm.R", 28.0 * wind - 18.0 * smash, 0.0, 0.0)
        set_world_rot(arm, "Arm.L", 40.0 * wind - 22.0 * smash, -10.0 * wind, 0.0)
        set_world_rot(arm, "Thigh.L", 14.0 * smash, 0.0, 0.0)
        set_world_rot(arm, "Thigh.R", -16.0 * smash, 0.0, 0.0)

    bpy.context.scene.render.fps = 30
    bake_action_to_nla(arm_obj, "Idle", 36, anim_idle)
    bake_action_to_nla(arm_obj, "Run", 30, anim_run)
    bake_action_to_nla(arm_obj, "Attack", 30, anim_attack)

    optimize_textures(base_max=512, map_max=512)
    bpy.ops.outliner.orphans_purge(do_recursive=True)

    out_glb = MODELS_DIR / "enemy_golem.glb"
    bpy.ops.export_scene.gltf(
        filepath=str(out_glb),
        export_format="GLB",
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT",
        export_image_format="WEBP",
        export_image_quality=80,
        export_skins=True,
        export_animations=True,
        export_animation_mode="NLA_TRACKS",
        export_bake_animation=True,
    )
    print(f"Exported {out_glb} ({out_glb.stat().st_size / 1024:.1f} KB)")
    render_enemy_qa(out_glb, QA_DIR / "enemy_golem_qa.png", cam_dist=5.4, target_z=1.30)


def main() -> None:
    build_goblin()
    build_golem()


if __name__ == "__main__":
    main()
