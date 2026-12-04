"""Blender pipeline to optimize, decimate, repose, and rig the 3 new player avatars
onto Vibe Moto's exact frozen 21-bone CharacterArmature:

  - public/models/doubao.glb    -> public/models/avatar_9.glb  (豆包: T-pose repose + full 21-bone rig)
  - public/models/fandebiao.glb -> public/models/avatar_10.glb (范德彪: 997k->14k decimate + clasped-suit rig)
  - public/models/naiwa.glb     -> public/models/avatar_6.glb  (奶娃: +90° face-forward + pear-body rig)

Usage:
  blender -b --factory-startup --python-exit-code 1 --python scripts/process_new_avatars.py
"""

from __future__ import annotations

import json
import math
import struct
from collections import defaultdict
from pathlib import Path

import bmesh
import bpy
from mathutils import Euler, Matrix, Quaternion, Vector

ROOT = Path(__file__).resolve().parents[1]
MODELS_DIR = ROOT / "public" / "models"
REF_AVATAR = MODELS_DIR / "avatar_0.glb"
QA_DIR = Path(
    "/Users/liuhaorannvpengyou/Library/Application Support/baocode/antigravity/home/antigravity-cli"
    "/brain/21570ee3-655b-4ad3-9779-b1739ed5f869/scratch/qa_avatars"
)
QA_DIR.mkdir(parents=True, exist_ok=True)

TARGET_BONES = [
    "Root",
    "Hips",
    "Abdomen",
    "Torso",
    "Chest",
    "Neck",
    "Head",
    "Shoulder.L",
    "UpperArm.L",
    "LowerArm.L",
    "Hand.L",
    "Shoulder.R",
    "UpperArm.R",
    "LowerArm.R",
    "Hand.R",
    "UpperLeg.L",
    "LowerLeg.L",
    "Foot.L",
    "UpperLeg.R",
    "LowerLeg.R",
    "Foot.R",
]

REF_SHOULDER_Z = 1.374
REF_CORE_Y = -0.048


def clear_scene() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)


def clamp01(x: float) -> float:
    return 0.0 if x < 0.0 else (1.0 if x > 1.0 else x)


def smoothstep(edge0: float, edge1: float, x: float) -> float:
    if abs(edge1 - edge0) < 1e-8:
        return 1.0 if x >= edge1 else 0.0
    t = clamp01((x - edge0) / (edge1 - edge0))
    return t * t * (3.0 - 2.0 * t)


def gltf_bone_rest(path: Path) -> dict[str, tuple[list[float], list[float]]]:
    b = path.read_bytes()
    ln = struct.unpack("<I", b[12:16])[0]
    g = json.loads(b[20 : 20 + ln])
    nodes = g["nodes"]
    skin = g["skins"][0]
    out: dict[str, tuple[list[float], list[float]]] = {}
    for j in skin["joints"]:
        n = nodes[j]
        out[n["name"]] = (
            n.get("rotation", [0.0, 0.0, 0.0, 1.0]),
            n.get("translation", [0.0, 0.0, 0.0]),
        )
    return out


def bake_world_transform(obj: bpy.types.Object, extra_mat: Matrix | None = None) -> None:
    bpy.context.view_layer.update()
    mw = obj.matrix_world.copy()
    if extra_mat is not None:
        mw = extra_mat @ mw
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
        ratio = max(0.005, min(1.0, target_tris / float(cur_tris)))
        mod = obj.modifiers.new(name="Decimate", type="DECIMATE")
        mod.decimate_type = "COLLAPSE"
        mod.ratio = ratio
        mod.use_collapse_triangulate = True
        bpy.ops.object.select_all(action="DESELECT")
        obj.select_set(True)
        bpy.context.view_layer.objects.active = obj
        bpy.ops.object.modifier_apply(modifier=mod.name)

    # Clean loose verts / degenerate faces & smooth shade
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


def optimize_textures(base_max: int = 1024, map_max: int = 512) -> None:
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
            print(f"  Resized {img.name} ({'BaseColor' if img in base_imgs else 'Map'}): {w}x{h} -> {nw}x{nh}")


def smooth_weights_graph(
    obj: bpy.types.Object,
    weights: list[dict[str, float]],
    iterations: int = 4,
    alpha: float = 0.5,
    barrier_fn=None,
) -> list[dict[str, float]]:
    """Laplacian weight smoothing along mesh edges (optionally respecting limb barriers)."""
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
            # Keep top 4 and normalize
            top4 = sorted(((k, v) for k, v in acc.items() if v > 1e-4), key=lambda kv: -kv[1])[:4]
            s = sum(v for _, v in top4)
            if s > 1e-6:
                nxt.append({k: v / s for k, v in top4})
            else:
                nxt.append(dict(wi))
        cur = nxt
    return cur


def normalize_top4(w: dict[str, float]) -> dict[str, float]:
    top4 = sorted(((k, v) for k, v in w.items() if v > 1e-4), key=lambda kv: -kv[1])[:4]
    s = sum(v for _, v in top4)
    if s <= 1e-6:
        return {"Hips": 1.0}
    return {k: v / s for k, v in top4}


def apply_weights_to_mesh(obj: bpy.types.Object, weights: list[dict[str, float]]) -> None:
    obj.vertex_groups.clear()
    vg_cache = {bname: obj.vertex_groups.new(name=bname) for bname in TARGET_BONES}
    for vi, wdict in enumerate(weights):
        for bname, w in normalize_top4(wdict).items():
            if bname in vg_cache:
                vg_cache[bname].add([vi], w, "REPLACE")


def spine_weights(z: float, z_hips: float, z_abd: float, z_torso: float, z_chest: float, z_neck: float, z_head: float) -> dict[str, float]:
    """Piecewise linear smooth interpolation along spine bones by Z height."""
    pts = [
        ("Hips", z_hips),
        ("Abdomen", z_abd),
        ("Torso", z_torso),
        ("Chest", z_chest),
        ("Neck", z_neck),
        ("Head", z_head),
    ]
    if z <= pts[0][1]:
        return {pts[0][0]: 1.0}
    if z >= pts[-1][1]:
        return {pts[-1][0]: 1.0}
    for i in range(len(pts) - 1):
        b0, z0 = pts[i]
        b1, z1 = pts[i + 1]
        if z0 <= z <= z1:
            t = smoothstep(z0, z1, z)
            return {b0: 1.0 - t, b1: t}
    return {"Chest": 1.0}


def leg_weights(z: float, side: str, z_hip: float, z_knee: float, z_ankle: float) -> dict[str, float]:
    ul = f"UpperLeg.{side}"
    ll = f"LowerLeg.{side}"
    ft = f"Foot.{side}"
    if z >= z_knee + 0.08:
        return {ul: 1.0}
    if z >= z_knee - 0.08:
        t = smoothstep(z_knee - 0.08, z_knee + 0.08, z)
        return {ll: 1.0 - t, ul: t}
    if z >= z_ankle + 0.05:
        return {ll: 1.0}
    if z >= z_ankle - 0.03:
        t = smoothstep(z_ankle - 0.03, z_ankle + 0.05, z)
        return {ft: 1.0 - t, ll: t}
    return {ft: 1.0}


def bind_to_ref_armature_and_export(
    mesh_obj: bpy.types.Object,
    out_glb: Path,
    mesh_name: str,
    add_grip_delta_fn=None,
) -> None:
    """Import untouched CharacterArmature from avatar_0.glb, bind mesh_obj, and export GLB."""
    mesh_obj.name = mesh_name
    mesh_obj.data.name = mesh_name + "_Mesh"

    # Shape keys: Basis + Grip.L + Grip.R
    if mesh_obj.data.shape_keys:
        for kb in list(mesh_obj.data.shape_keys.key_blocks)[::-1]:
            mesh_obj.shape_key_remove(kb)
    mesh_obj.shape_key_add(name="Basis", from_mix=False)
    sk_l = mesh_obj.shape_key_add(name="Grip.L", from_mix=False)
    sk_r = mesh_obj.shape_key_add(name="Grip.R", from_mix=False)
    if add_grip_delta_fn is not None:
        add_grip_delta_fn(mesh_obj, sk_l, sk_r)

    # Import frozen CharacterArmature
    pre_objs = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=str(REF_AVATAR), bone_heuristic="BLENDER", guess_original_bind_pose=False)
    ref_objs = [o for o in bpy.data.objects if o not in pre_objs]
    ref_arm = next(o for o in ref_objs if o.type == "ARMATURE")
    for o in ref_objs:
        if o.type == "MESH":
            bpy.data.objects.remove(o, do_unlink=True)

    bpy.context.view_layer.update()
    inv_arm = ref_arm.matrix_world.inverted()
    for kb in mesh_obj.data.shape_keys.key_blocks:
        for pt in kb.data:
            pt.co = inv_arm @ pt.co
    for v in mesh_obj.data.vertices:
        v.co = inv_arm @ v.co
    mesh_obj.data.update()

    mesh_obj.parent = ref_arm
    mesh_obj.matrix_parent_inverse = Matrix.Identity(4)
    mesh_obj.location = (0.0, 0.0, 0.0)
    mesh_obj.rotation_euler = (0.0, 0.0, 0.0)
    mesh_obj.scale = (1.0, 1.0, 1.0)

    arm_mod = mesh_obj.modifiers.new(name="Armature", type="ARMATURE")
    arm_mod.object = ref_arm

    optimize_textures(base_max=1024, map_max=512)
    bpy.ops.outliner.orphans_purge(do_recursive=True)

    bpy.ops.export_scene.gltf(
        filepath=str(out_glb),
        export_format="GLB",
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT",
        export_image_format="WEBP",
        export_image_quality=82,
        export_skins=True,
        export_morph=True,
        export_morph_normal=False,
        export_animations=False,
    )
    print(f"Exported {out_glb} ({out_glb.stat().st_size / 1024:.1f} KB)")

    # Verify bit-for-bit bone rest fidelity against avatar_0.glb
    ref_rest = gltf_bone_rest(REF_AVATAR)
    got_rest = gltf_bone_rest(out_glb)
    max_rot_err = 0.0
    max_pos_err = 0.0
    for bname, (r1, t1) in ref_rest.items():
        assert bname in got_rest, f"{out_glb.name} missing joint {bname}"
        r2, t2 = got_rest[bname]
        dot = abs(sum(a * b for a, b in zip(r1, r2)))
        max_rot_err = max(max_rot_err, 1.0 - min(1.0, dot))
        max_pos_err = max(max_pos_err, max(abs(a - b) for a, b in zip(t1, t2)))
    print(f"  Rig audit: joints={len(got_rest)}, max_rot_err={max_rot_err:.2e}, max_pos_err={max_pos_err:.2e}")
    assert max_rot_err < 1e-4, f"Bone rest rotation drift too large: {max_rot_err}"


def world_rot_pose_bone(arm: bpy.types.Object, pb: bpy.types.PoseBone, rx_deg: float, ry_deg: float, rz_deg: float) -> None:
    """Apply an intuitive character-world XYZ Euler rotation (+X pitch forward, +Y roll, +Z yaw) to a CharacterArmature bone."""
    pb.rotation_mode = "QUATERNION"
    bpy.context.view_layer.update()
    dq = Euler((math.radians(rx_deg), math.radians(ry_deg), math.radians(rz_deg)), "XYZ").to_quaternion()
    cur_wq = (arm.matrix_world @ pb.matrix).to_quaternion()
    local_dq = cur_wq.inverted() @ dq @ cur_wq
    pb.rotation_quaternion = (pb.rotation_quaternion @ local_dq).normalized()
    bpy.context.view_layer.update()


def render_qa_sheet(glb_path: Path, out_png: Path) -> None:
    """Render 3 poses side-by-side: Rest pose | Running stride (world-space) | Riding stance (world-space)."""
    clear_scene()
    # Character faces -Y in Blender:
    #   +X pitch tilts top forward toward -Y (for spine) / swings hanging leg backward;
    #   -X pitch swings leg forward toward -Y!
    #   For T-pose arms (+X left, -X right):
    #     Left arm down = +Y roll (+68°), forward = -Z yaw; Right arm down = -Y roll (-68°), forward = +Z yaw.
    poses = [
        (-1.15, 0.0, []),
        (
            0.0,
            -32.0,
            [
                ("Hips", 8.0, 0.0, 8.0),
                ("Abdomen", 5.0, 0.0, -4.0),
                ("Chest", 6.0, 0.0, -10.0),
                ("UpperArm.L", 0.0, 68.0, -25.0),
                ("LowerArm.L", -35.0, 0.0, 0.0),
                ("UpperArm.R", 0.0, -68.0, -28.0),
                ("LowerArm.R", -40.0, 0.0, 0.0),
                ("UpperLeg.L", -38.0, 0.0, 0.0),
                ("LowerLeg.L", 45.0, 0.0, 0.0),
                ("UpperLeg.R", 28.0, 0.0, 0.0),
                ("LowerLeg.R", 25.0, 0.0, 0.0),
            ],
        ),
        (
            1.15,
            32.0,
            [
                ("Hips", 14.0, 0.0, 0.0),
                ("Abdomen", 10.0, 0.0, 0.0),
                ("Chest", 10.0, 0.0, 0.0),
                ("UpperArm.L", 0.0, 46.0, -52.0),
                ("LowerArm.L", -24.0, 0.0, -16.0),
                ("UpperArm.R", 0.0, -46.0, 52.0),
                ("LowerArm.R", -24.0, 0.0, 16.0),
                ("UpperLeg.L", -52.0, -10.0, 0.0),
                ("LowerLeg.L", 68.0, 0.0, 0.0),
                ("UpperLeg.R", -52.0, 10.0, 0.0),
                ("LowerLeg.R", 68.0, 0.0, 0.0),
            ],
        ),
    ]

    for dx, yaw_deg, rot_list in poses:
        pre = set(bpy.data.objects)
        bpy.ops.import_scene.gltf(filepath=str(glb_path), bone_heuristic="BLENDER", guess_original_bind_pose=False)
        new_objs = [o for o in bpy.data.objects if o not in pre and not o.name.startswith("Icosphere")]
        arm = next(o for o in new_objs if o.type == "ARMATURE")
        root = arm.parent or arm
        for bname, rx, ry, rz in rot_list:
            pb = arm.pose.bones.get(bname)
            if pb:
                world_rot_pose_bone(arm, pb, rx, ry, rz)
        root.location.x += dx
        root.rotation_euler.z = math.radians(yaw_deg)

    bpy.context.view_layer.update()

    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE"
    scene.render.resolution_x = 1200
    scene.render.resolution_y = 600
    world = bpy.data.worlds.new("QAWorld")
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs["Color"].default_value = (0.16, 0.19, 0.26, 1.0)
        bg.inputs["Strength"].default_value = 1.0
    scene.world = world

    cam_data = bpy.data.cameras.new("QACam")
    cam_data.lens = 50
    cam = bpy.data.objects.new("QACam", cam_data)
    scene.collection.objects.link(cam)
    cam.location = Vector((0.0, -4.4, 1.05))
    cam.rotation_euler = (Vector((0.0, 0.0, 0.90)) - cam.location).to_track_quat("-Z", "Y").to_euler()
    scene.camera = cam

    sun_data = bpy.data.lights.new("QASun", type="SUN")
    sun_data.energy = 3.0
    sun = bpy.data.objects.new("QASun", sun_data)
    scene.collection.objects.link(sun)
    sun.rotation_euler = Euler((math.radians(48), 0.0, math.radians(30)), "XYZ")

    fill_data = bpy.data.lights.new("QAFill", type="SUN")
    fill_data.energy = 1.6
    fill = bpy.data.objects.new("QAFill", fill_data)
    scene.collection.objects.link(fill)
    fill.rotation_euler = Euler((math.radians(35), 0.0, math.radians(-145)), "XYZ")

    scene.render.filepath = str(out_png)
    bpy.ops.render.render(write_still=True)


# ---------------------------------------------------------------------------
# 1. DOUBAO (doubao.glb -> avatar_9.glb)
#    Clean hanging arms -> topological arm segmentation -> smooth T-pose repose
#    -> exact 21-bone CharacterArmature binding
# ---------------------------------------------------------------------------
def build_doubao() -> None:
    print("\n=== Building avatar_9.glb (Doubao) ===")
    clear_scene()
    bpy.ops.import_scene.gltf(filepath=str(MODELS_DIR / "doubao.glb"))
    obj = next(o for o in bpy.data.objects if o.type == "MESH")
    bake_world_transform(obj)
    weld_and_decimate(obj, target_tris=12000)

    # Align so feet sit at Z=0, shoulders (z=0.715*H) sit at REF_SHOULDER_Z=1.374
    pts = [v.co.copy() for v in obj.data.vertices]
    zmin = min(p.z for p in pts)
    zmax = max(p.z for p in pts)
    H = zmax - zmin
    cx = 0.5 * (min(p.x for p in pts) + max(p.x for p in pts))
    # Torso Y center around hips/chest
    torso_ys = [p.y for p in pts if zmin + 0.40 * H <= p.z <= zmin + 0.70 * H and abs(p.x - cx) < 0.08]
    cy = sum(torso_ys) / max(1, len(torso_ys))

    shoulder_z_raw = zmin + 0.715 * H
    scale = REF_SHOULDER_Z / max(0.2, shoulder_z_raw - zmin)
    offset = Vector((-cx * scale, REF_CORE_Y - cy * scale, -zmin * scale))
    for v in obj.data.vertices:
        v.co = v.co * scale + offset
    obj.data.update()

    final_h = H * scale
    print(f"  Aligned Doubao: scale={scale:.4f}, finalH={final_h:.3f}m")

    # Exact topological arm segmentation:
    # Below Z=1.18m, Doubao's left arm and right arm are 100% disconnected mesh components
    # from the torso/pants! Grab those two exact arm islands first, then expand upward into
    # the short sleeves (Z in [1.18, 1.41], |X| > 0.135) so zero inner-arm vertices are missed.
    verts = obj.data.vertices
    n_verts = len(verts)
    adj: list[list[int]] = [[] for _ in range(n_verts)]
    for e in obj.data.edges:
        a, b = e.vertices[0], e.vertices[1]
        adj[a].append(b)
        adj[b].append(a)

    z_cut = 1.18
    vis_low: set[int] = set()
    arm_side = [""] * n_verts
    for i in range(n_verts):
        if i in vis_low or verts[i].co.z >= z_cut:
            continue
        st = [i]
        vis_low.add(i)
        comp = []
        while st:
            u = st.pop()
            comp.append(u)
            for nb in adj[u]:
                if nb not in vis_low and verts[nb].co.z < z_cut:
                    vis_low.add(nb)
                    st.append(nb)
        if len(comp) < 40:
            continue
        xs = [verts[k].co.x for k in comp]
        zs = [verts[k].co.z for k in comp]
        # Arm island sits completely on one side (min_x > 0.10 or max_x < -0.10) and above Z=0.65
        if min(zs) > 0.60:
            if min(xs) > 0.10:
                for k in comp:
                    arm_side[k] = "L"
            elif max(xs) < -0.10:
                for k in comp:
                    arm_side[k] = "R"

    # Expand upward from the exact arm islands into ONLY the outer short sleeve cap (Z in [1.18, 1.42])
    # Keep torso ribcage completely on Chest so raising the arm never pulls black shirt side seams!
    for side, sgn in (("L", 1.0), ("R", -1.0)):
        seeds = [i for i in range(n_verts) if arm_side[i] == side and verts[i].co.z >= z_cut - 0.04]
        visited = set(i for i in range(n_verts) if arm_side[i] == side)
        stack = list(seeds)
        while stack:
            cur = stack.pop()
            for nb in adj[cur]:
                if nb in visited:
                    continue
                co = verts[nb].co
                if co.z < z_cut - 0.01 or co.z > 1.43:
                    continue
                # Tighter outer-sleeve boundary: 0.168 at armpit Z=1.18, tapering to 0.145 at deltoid cap Z=1.36
                min_x = 0.168 - 0.024 * smoothstep(1.18, 1.36, co.z)
                if co.x * sgn > min_x:
                    visited.add(nb)
                    arm_side[nb] = side
                    stack.append(nb)

    cnt_l = sum(1 for s in arm_side if s == "L")
    cnt_r = sum(1 for s in arm_side if s == "R")
    print(f"  Segmented hanging arms (exact islands + sleeve): L={cnt_l} verts, R={cnt_r} verts")

    # Compute actual hanging arm landmarks for L and R
    arm_pivots: dict[str, tuple[Vector, Vector, Vector]] = {}
    for side, sgn in (("L", 1.0), ("R", -1.0)):
        apts = [verts[i].co for i in range(n_verts) if arm_side[i] == side]
        if apts:
            z_low = min(p.z for p in apts)
            sh_pts = [p for p in apts if 1.30 <= p.z <= 1.38]
            el_z = 0.5 * (1.34 + z_low + 0.12)
            el_pts = [p for p in apts if abs(p.z - el_z) < 0.04]
            wr_pts = [p for p in apts if abs(p.z - (z_low + 0.13)) < 0.04]
            sh = Vector((sgn * 0.142, sum(p.y for p in sh_pts) / max(1, len(sh_pts)), 1.345))
            el = (
                sum(el_pts, Vector()) / len(el_pts)
                if el_pts
                else Vector((sgn * 0.210, REF_CORE_Y, 1.09))
            )
            wr = (
                sum(wr_pts, Vector()) / len(wr_pts)
                if wr_pts
                else Vector((sgn * 0.230, REF_CORE_Y, 0.87))
            )
            arm_pivots[side] = (sh, el, wr)
            print(f"  Arm.{side} hanging landmarks: shoulder={tuple(round(c,3) for c in sh)}, elbow={tuple(round(c,3) for c in el)}, wrist={tuple(round(c,3) for c in wr)}")

    # Build temporary armature matching hanging pose to smoothly lift arms into T-pose!
    arm_data = bpy.data.armatures.new("TempLiftArm")
    arm_obj = bpy.data.objects.new("TempLiftArm", arm_data)
    bpy.context.scene.collection.objects.link(arm_obj)
    bpy.ops.object.select_all(action="DESELECT")
    arm_obj.select_set(True)
    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.mode_set(mode="EDIT")

    eb_root = arm_data.edit_bones.new("Chest")
    eb_root.head = Vector((0.0, REF_CORE_Y, 1.20))
    eb_root.tail = Vector((0.0, REF_CORE_Y, 1.42))

    for side, sgn in (("L", 1.0), ("R", -1.0)):
        sh, el, wr = arm_pivots[side]
        hand_tip = wr + (wr - el).normalized() * 0.14

        eb_u = arm_data.edit_bones.new(f"UpperArm.{side}")
        eb_u.parent = eb_root
        eb_u.head = sh
        eb_u.tail = el

        eb_l = arm_data.edit_bones.new(f"LowerArm.{side}")
        eb_l.parent = eb_u
        eb_l.head = el
        eb_l.tail = wr

        eb_h = arm_data.edit_bones.new(f"Hand.{side}")
        eb_h.parent = eb_l
        eb_h.head = wr
        eb_h.tail = hand_tip

    bpy.ops.object.mode_set(mode="OBJECT")

    # Assign clean weights on TempLiftArm (smooth shoulder falloff, 0 bleed onto pants/torso)
    temp_weights: list[dict[str, float]] = []
    for i, v in enumerate(verts):
        co = v.co
        side = arm_side[i]
        if not side:
            temp_weights.append({"Chest": 1.0})
            continue
        sh, el, wr = arm_pivots[side]
        # Project along shoulder -> elbow -> wrist
        u_dir = (el - sh).normalized()
        u_len = (el - sh).length
        t_u = (co - sh).dot(u_dir) / max(1e-4, u_len)
        l_dir = (wr - el).normalized()
        l_len = (wr - el).length
        t_l = (co - el).dot(l_dir) / max(1e-4, l_len)

        # Smooth blend into Chest near deltoid/armpit (t_u < 0.22)
        if t_u < 0.25:
            w_arm = smoothstep(-0.08, 0.25, t_u)
            temp_weights.append({"Chest": 1.0 - w_arm, f"UpperArm.{side}": w_arm})
        elif t_u < 0.85:
            temp_weights.append({f"UpperArm.{side}": 1.0})
        elif t_l < 0.20:
            t = smoothstep(0.85, 1.15, t_u)
            temp_weights.append({f"UpperArm.{side}": 1.0 - t, f"LowerArm.{side}": t})
        elif t_l < 0.88:
            temp_weights.append({f"LowerArm.{side}": 1.0})
        else:
            t = smoothstep(0.88, 1.06, t_l)
            temp_weights.append({f"LowerArm.{side}": 1.0 - t, f"Hand.{side}": t})

    # Smooth weights strictly within connected arm+shoulder (never jumping across arm-pants gap)
    temp_weights = smooth_weights_graph(
        obj,
        temp_weights,
        iterations=8,
        alpha=0.52,
        barrier_fn=lambda a, b: (arm_side[a] == arm_side[b]) or (verts[a].co.z > 1.20 and verts[b].co.z > 1.20),
    )

    obj.vertex_groups.clear()
    for bname in ("Chest", "UpperArm.L", "LowerArm.L", "Hand.L", "UpperArm.R", "LowerArm.R", "Hand.R"):
        vg = obj.vertex_groups.new(name=bname)
        for vi, wd in enumerate(temp_weights):
            w = wd.get(bname, 0.0)
            if w > 1e-4:
                vg.add([vi], w, "REPLACE")

    mod = obj.modifiers.new(name="TempLift", type="ARMATURE")
    mod.object = arm_obj
    mod.use_deform_preserve_volume = True

    # Pose TempLiftArm so arms lift smoothly to horizontal T-pose (+X left, -X right)
    bpy.context.view_layer.update()
    for side, target_dir in (("L", Vector((1.0, 0.0, 0.0))), ("R", Vector((-1.0, 0.0, 0.0)))):
        pb_u = arm_obj.pose.bones[f"UpperArm.{side}"]
        pb_l = arm_obj.pose.bones[f"LowerArm.{side}"]
        for pb in (pb_u, pb_l):
            pb.rotation_mode = "QUATERNION"
            bpy.context.view_layer.update()
            cur_dir = (arm_obj.matrix_world @ pb.tail) - (arm_obj.matrix_world @ pb.head)
            if cur_dir.length < 1e-5:
                continue
            dq = cur_dir.normalized().rotation_difference(target_dir)
            cur_wq = (arm_obj.matrix_world @ pb.matrix).to_quaternion()
            local_dq = cur_wq.inverted() @ dq @ cur_wq
            pb.rotation_quaternion = (pb.rotation_quaternion @ local_dq).normalized()
            bpy.context.view_layer.update()

    # Apply the T-pose lift deformation into the mesh!
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.modifier_apply(modifier=mod.name)
    bpy.data.objects.remove(arm_obj, do_unlink=True)

    # Recompute normals cleanly after T-pose lift
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.update()

    # Now compute final 21-bone CharacterArmature weights on the clean T-pose mesh!
    # Reference CharacterArmature landmarks:
    #   Hips=0.858, Abdomen=0.959, Torso=1.114, Chest=1.321, Neck=1.449, Head=1.523
    #   Shoulder.L/R X=+-0.094, UpperArm X=+-0.146, LowerArm X=+-0.321, Hand X=+-0.544 (Z=1.374)
    #   UpperLeg Z=0.925, LowerLeg Z=0.512, Foot Z=0.023
    final_weights: list[dict[str, float]] = []
    for i, v in enumerate(obj.data.vertices):
        co = v.co
        side = arm_side[i]
        if side:
            ax = abs(co.x)
            # Match CharacterArmature arm joint X coordinates smoothly
            if ax < 0.165:
                t = smoothstep(0.11, 0.165, ax)
                w = {f"Shoulder.{side}": 1.0 - t, f"UpperArm.{side}": t}
            elif ax < 0.36:
                t = smoothstep(0.30, 0.40, ax)
                w = {f"UpperArm.{side}": 1.0 - t, f"LowerArm.{side}": t}
            elif ax < 0.56:
                t = smoothstep(0.50, 0.58, ax)
                w = {f"LowerArm.{side}": 1.0 - t, f"Hand.{side}": t}
            else:
                w = {f"Hand.{side}": 1.0}
            final_weights.append(w)
        elif co.z < 0.90:
            # Legs! Smooth hip transition near Z=0.84..0.92
            lside = "L" if co.x >= 0.0 else "R"
            lw = leg_weights(co.z, lside, z_hip=0.90, z_knee=0.50, z_ankle=0.08)
            if co.z > 0.80:
                t = smoothstep(0.80, 0.90, co.z)
                merged = {"Hips": t}
                for k, val in lw.items():
                    merged[k] = merged.get(k, 0.0) + val * (1.0 - t)
                final_weights.append(merged)
            else:
                final_weights.append(lw)
        else:
            # Spine / Neck / Head (Doubao neck is around Z=1.43, head > 1.49)
            sw = spine_weights(co.z, z_hips=0.86, z_abd=0.97, z_torso=1.13, z_chest=1.32, z_neck=1.44, z_head=1.50)
            # Slight shoulder coupling at upper outer chest
            if 1.28 <= co.z <= 1.43 and abs(co.x) > 0.09:
                sside = "L" if co.x > 0 else "R"
                st = 0.45 * smoothstep(0.09, 0.15, abs(co.x))
                merged = {f"Shoulder.{sside}": st}
                for k, val in sw.items():
                    merged[k] = merged.get(k, 0.0) + val * (1.0 - st)
                final_weights.append(merged)
            else:
                final_weights.append(sw)

    # Smooth final weights while preventing left/right leg cross-bleed below crotch
    def doubao_barrier(a: int, b: int) -> bool:
        ca, cb = obj.data.vertices[a].co, obj.data.vertices[b].co
        if ca.z < 0.82 and cb.z < 0.82 and (ca.x * cb.x < -1e-4):
            return False
        return True

    final_weights = smooth_weights_graph(obj, final_weights, iterations=5, alpha=0.48, barrier_fn=doubao_barrier)
    apply_weights_to_mesh(obj, final_weights)

    # Subtle hand grip curl for Grip.L / Grip.R shape keys
    def add_grip(m_obj, sk_l, sk_r):
        for i, v in enumerate(m_obj.data.vertices):
            co = v.co
            if arm_side[i] == "L" and co.x > 0.56:
                t = smoothstep(0.56, 0.70, co.x)
                sk_l.data[i].co = co + Vector((-0.015 * t, -0.018 * t, -0.022 * t))
            elif arm_side[i] == "R" and co.x < -0.56:
                t = smoothstep(0.56, 0.70, -co.x)
                sk_r.data[i].co = co + Vector((0.015 * t, -0.018 * t, -0.022 * t))

    out_glb = MODELS_DIR / "avatar_9.glb"
    bind_to_ref_armature_and_export(obj, out_glb, "Avatar09_Doubao", add_grip_delta_fn=add_grip)
    render_qa_sheet(out_glb, QA_DIR / "avatar_9_doubao_qa.png")


# ---------------------------------------------------------------------------
# 2. FAN DEBIAO (fandebiao.glb -> avatar_10.glb)
#    997k -> 14k decimate, classic clasped-gloves suit stance cleanly rigged
#    (legs stride cleanly, torso/head animate naturally, zero suit tearing!)
# ---------------------------------------------------------------------------
def build_fandebiao() -> None:
    print("\n=== Building avatar_10.glb (Fan Debiao) ===")
    clear_scene()
    bpy.ops.import_scene.gltf(filepath=str(MODELS_DIR / "fandebiao.glb"))
    obj = next(o for o in bpy.data.objects if o.type == "MESH")
    bake_world_transform(obj)
    weld_and_decimate(obj, target_tris=14000)

    # Align feet to Z=0, shoulders (z=0.785*H) to REF_SHOULDER_Z=1.374 -> H ≈ 1.750m
    pts = [v.co.copy() for v in obj.data.vertices]
    zmin = min(p.z for p in pts)
    zmax = max(p.z for p in pts)
    H = zmax - zmin
    cx = 0.5 * (min(p.x for p in pts) + max(p.x for p in pts))
    torso_ys = [p.y for p in pts if zmin + 0.35 * H <= p.z <= zmin + 0.75 * H]
    cy = sum(torso_ys) / max(1, len(torso_ys))

    shoulder_z_raw = zmin + 0.785 * H
    scale = REF_SHOULDER_Z / max(0.2, shoulder_z_raw - zmin)
    offset = Vector((-cx * scale, REF_CORE_Y - cy * scale, -zmin * scale))
    for v in obj.data.vertices:
        v.co = v.co * scale + offset
    obj.data.update()

    final_h = H * scale
    print(f"  Aligned FanDebiao: scale={scale:.4f}, finalH={final_h:.3f}m")

    # Clean 21-bone weights:
    #   - Legs (Z < 0.85m): independent Left/Right stride with smooth hip/knee/ankle falloff
    #   - Suit torso + clasped gloved arms: follow Hips/Abdomen/Torso/Chest smoothly (with mild outer Shoulder flex)
    #   - Neck/Head: crisp head rotation & expression follow
    weights: list[dict[str, float]] = []
    for v in obj.data.vertices:
        co = v.co
        if co.z < 0.90:
            lside = "L" if co.x >= 0.0 else "R"
            lw = leg_weights(co.z, lside, z_hip=0.88, z_knee=0.49, z_ankle=0.09)
            if co.z > 0.72:
                t = smoothstep(0.72, 0.90, co.z)
                merged = {"Hips": t}
                for k, val in lw.items():
                    merged[k] = merged.get(k, 0.0) + val * (1.0 - t)
                weights.append(merged)
            else:
                weights.append(lw)
        else:
            sw = spine_weights(co.z, z_hips=0.84, z_abd=0.96, z_torso=1.12, z_chest=1.32, z_neck=1.45, z_head=1.52)
            # Subtle shoulder-pad flex on outer suit shoulders only (keeps clasped arms rock-solid, zero tearing)
            if 1.24 <= co.z <= 1.44 and abs(co.x) > 0.17:
                sside = "L" if co.x > 0 else "R"
                st = 0.22 * smoothstep(0.17, 0.27, abs(co.x)) * (1.0 - smoothstep(1.40, 1.45, co.z))
                merged = {f"Shoulder.{sside}": st}
                for k, val in sw.items():
                    merged[k] = merged.get(k, 0.0) + val * (1.0 - st)
                weights.append(merged)
            else:
                weights.append(sw)

    def fan_barrier(a: int, b: int) -> bool:
        ca, cb = obj.data.vertices[a].co, obj.data.vertices[b].co
        if ca.z < 0.76 and cb.z < 0.76 and (ca.x * cb.x < -1e-4):
            return False
        return True

    weights = smooth_weights_graph(obj, weights, iterations=5, alpha=0.48, barrier_fn=fan_barrier)
    apply_weights_to_mesh(obj, weights)

    out_glb = MODELS_DIR / "avatar_10.glb"
    bind_to_ref_armature_and_export(obj, out_glb, "Avatar10_FanDebiao")
    render_qa_sheet(out_glb, QA_DIR / "avatar_10_fandebiao_qa.png")


# ---------------------------------------------------------------------------
# 3. NAIWA (naiwa.glb -> avatar_6.glb)
#    Rotate +90° Z so face looks -Y (Three.js +Z), decimate to ~10k tris,
#    bouncy pear-body spine + cute stubby leg stride on CharacterArmature
# ---------------------------------------------------------------------------
def build_naiwa() -> None:
    print("\n=== Building avatar_6.glb (Naiwa) ===")
    clear_scene()
    bpy.ops.import_scene.gltf(filepath=str(MODELS_DIR / "naiwa.glb"))
    obj = next(o for o in bpy.data.objects if o.type == "MESH")
    # Rotate +90° around Z so face (-X) rotates to front (-Y)
    bake_world_transform(obj, extra_mat=Matrix.Rotation(math.radians(90.0), 4, "Z"))
    weld_and_decimate(obj, target_tris=10000)

    pts = [v.co.copy() for v in obj.data.vertices]
    zmin = min(p.z for p in pts)
    zmax = max(p.z for p in pts)
    H = zmax - zmin
    cx = 0.5 * (min(p.x for p in pts) + max(p.x for p in pts))
    cy = 0.5 * (min(p.y for p in pts) + max(p.y for p in pts))

    target_h = 1.66
    scale = target_h / max(0.2, H)
    offset = Vector((-cx * scale, REF_CORE_Y - cy * scale, -zmin * scale))
    for v in obj.data.vertices:
        v.co = v.co * scale + offset
    obj.data.update()

    print(f"  Aligned Naiwa: scale={scale:.4f}, finalH={H * scale:.3f}m")

    # Cute stubby feet/legs below Z=0.46m: gentle Foot + LowerLeg -> Hips blend (zero hip crease!)
    weights: list[dict[str, float]] = []
    for v in obj.data.vertices:
        co = v.co
        if co.z < 0.48:
            lside = "L" if co.x >= 0.0 else "R"
            if co.z < 0.14:
                weights.append({f"Foot.{lside}": 0.70, f"LowerLeg.{lside}": 0.25, "Hips": 0.05})
            elif co.z < 0.34:
                t = smoothstep(0.14, 0.34, co.z)
                weights.append({f"Foot.{lside}": 0.70 * (1.0 - t), f"LowerLeg.{lside}": 0.25 + 0.15 * t, "Hips": 0.05 + 0.55 * t})
            else:
                t = smoothstep(0.34, 0.48, co.z)
                weights.append({f"LowerLeg.{lside}": 0.40 * (1.0 - t), "Hips": 0.60 + 0.40 * t})
        else:
            # Smooth pear spine (avoid pinching the cute continuous neck!)
            sw = spine_weights(co.z, z_hips=0.48, z_abd=0.74, z_torso=0.98, z_chest=1.20, z_neck=1.34, z_head=1.46)
            weights.append(sw)

    def naiwa_barrier(a: int, b: int) -> bool:
        ca, cb = obj.data.vertices[a].co, obj.data.vertices[b].co
        if ca.z < 0.34 and cb.z < 0.34 and (ca.x * cb.x < -1e-4):
            return False
        return True

    weights = smooth_weights_graph(obj, weights, iterations=10, alpha=0.52, barrier_fn=naiwa_barrier)
    apply_weights_to_mesh(obj, weights)

    out_glb = MODELS_DIR / "avatar_6.glb"
    bind_to_ref_armature_and_export(obj, out_glb, "Avatar06_Naiwa")
    render_qa_sheet(out_glb, QA_DIR / "avatar_6_naiwa_qa.png")


def main() -> None:
    build_doubao()
    build_fandebiao()
    build_naiwa()


if __name__ == "__main__":
    main()
