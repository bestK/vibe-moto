"""Blender pipeline to optimize and align external vehicle GLBs from get3dmodels.com:
  1. Blue Hawk Helicopter -> public/models/police_chopper.glb (Body, MainRotor, TailRotor)
  2. Ducati Streetfighter V4 S -> public/models/superbike.glb (body, fork, wheel-front, wheel-back)

Usage:
  blender -b --factory-startup --python-exit-code 1 --python scripts/process_get3dmodels_vehicles.py
"""

from __future__ import annotations

import math
from pathlib import Path

import bpy
from mathutils import Euler, Matrix, Vector

ROOT = Path(__file__).resolve().parents[1]
IN_DIR = Path("/tmp/get3dmodels/batch4")
OUT_MODELS = ROOT / "public" / "models"
QA_DIR = Path("/tmp/get3dmodels/qa")
QA_DIR.mkdir(parents=True, exist_ok=True)


def clear_scene() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)


def sanitize_and_resize_images(max_dim: int = 512) -> None:
    """Normalize indexed/8-bit images to 32-bit RGBA (prevents WebP encoder failures) and cap dimensions."""
    replacements: dict[bpy.types.Image, bpy.types.Image] = {}
    for img in list(bpy.data.images):
        if img.type in ("RENDER_RESULT", "COMPOSITING") or img.size[0] <= 0 or img.size[1] <= 0:
            continue
        w, h = img.size[0], img.size[1]
        needs_rgba_copy = img.depth not in (24, 32)
        if needs_rgba_copy:
            fresh = bpy.data.images.new(name=img.name + "_rgba", width=w, height=h, alpha=True)
            fresh.pixels.foreach_set(list(img.pixels))
            fresh.colorspace_settings.name = img.colorspace_settings.name or "sRGB"
            fresh.pack()
            replacements[img] = fresh
            target = fresh
        else:
            target = img
        if max(w, h) > max_dim:
            scale = max_dim / float(max(w, h))
            nw = max(64, int(round(w * scale)))
            nh = max(64, int(round(h * scale)))
            target.scale(nw, nh)
            target.pack()

    if replacements:
        for mat in bpy.data.materials:
            if not mat.use_nodes or not mat.node_tree:
                continue
            for node in mat.node_tree.nodes:
                if node.type == "TEX_IMAGE" and node.image in replacements:
                    node.image = replacements[node.image]
        for old_img in replacements:
            bpy.data.images.remove(old_img)


def assert_glb_textures_valid(path: Path) -> None:
    import json
    import struct

    b = path.read_bytes()
    ln = struct.unpack("<I", b[12:16])[0]
    g = json.loads(b[20 : 20 + ln])
    imgs = g.get("images", [])
    texs = g.get("textures", [])
    for i, im in enumerate(imgs):
        assert "bufferView" in im or "uri" in im, f"{path.name}: image {i} missing bufferView/uri"
    for i, t in enumerate(texs):
        src = t.get("source")
        wsrc = (t.get("extensions") or {}).get("EXT_texture_webp", {}).get("source")
        idx = src if src is not None else wsrc
        assert isinstance(idx, int) and 0 <= idx < len(imgs), f"{path.name}: texture {i} has invalid source {t}"
    print(f"  GLB texture audit OK: {path.name} ({len(imgs)} images, {len(texs)} textures)")


def world_bbox(objs: list[bpy.types.Object]) -> tuple[Vector, Vector]:
    mins = Vector((1e9, 1e9, 1e9))
    maxs = Vector((-1e9, -1e9, -1e9))
    for obj in objs:
        if obj.type != "MESH" or not obj.data.vertices:
            continue
        mw = obj.matrix_world
        for vert in obj.data.vertices:
            v = mw @ vert.co
            mins.x = min(mins.x, v.x)
            mins.y = min(mins.y, v.y)
            mins.z = min(mins.z, v.z)
            maxs.x = max(maxs.x, v.x)
            maxs.y = max(maxs.y, v.y)
            maxs.z = max(maxs.z, v.z)
    return mins, maxs


def bake_mesh_world(obj: bpy.types.Object) -> None:
    """Clear parent & armature modifiers, baking current evaluated transform into mesh geometry."""
    deps = bpy.context.evaluated_depsgraph_get()
    eval_obj = obj.evaluated_get(deps)
    mesh_data = bpy.data.meshes.new_from_object(eval_obj, depsgraph=deps)
    mw = obj.matrix_world.copy()
    mesh_data.transform(mw)

    obj.modifiers.clear()
    obj.parent = None
    obj.matrix_world = Matrix.Identity(4)
    old_mesh = obj.data
    obj.data = mesh_data
    if old_mesh.users == 0:
        bpy.data.meshes.remove(old_mesh)
    obj.vertex_groups.clear()


def join_objects(objs: list[bpy.types.Object], name: str, origin_world: Vector | None = None) -> bpy.types.Object:
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    if len(objs) > 1:
        bpy.ops.object.join()
    joined = bpy.context.view_layer.objects.active
    joined.name = name
    joined.data.name = name + "_Mesh"

    if origin_world is not None:
        # Shift vertices by -origin_world and place object at origin_world
        joined.data.transform(Matrix.Translation(-origin_world))
        joined.location = origin_world
    return joined


def decimate_if_heavy(obj: bpy.types.Object, target_tris: int) -> None:
    poly_count = len(obj.data.polygons)
    if poly_count <= target_tris:
        return
    ratio = max(0.18, min(0.95, target_tris / float(poly_count)))
    mod = obj.modifiers.new(name="Decimate", type="DECIMATE")
    mod.decimate_type = "COLLAPSE"
    mod.ratio = ratio
    mod.use_collapse_triangulate = True
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.modifier_apply(modifier=mod.name)


def render_preview(objs: list[bpy.types.Object], out_png: Path, cam_dir: tuple[float, float, float]) -> None:
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE"
    scene.render.resolution_x = 720
    scene.render.resolution_y = 540
    scene.render.film_transparent = False

    world = bpy.data.worlds.new("QAWorld")
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs["Color"].default_value = (0.14, 0.18, 0.26, 1.0)
        bg.inputs["Strength"].default_value = 1.15
    scene.world = world

    mins, maxs = world_bbox(objs)
    center = (mins + maxs) * 0.5
    radius = max(0.5, (maxs - mins).length * 0.5)

    cam_data = bpy.data.cameras.new("QACam")
    cam_data.lens = 45
    cam = bpy.data.objects.new("QACam", cam_data)
    scene.collection.objects.link(cam)
    d = Vector(cam_dir).normalized()
    cam.location = center + d * (radius * 2.55)
    direction = center - cam.location
    cam.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    scene.camera = cam

    sun_data = bpy.data.lights.new("QASun", type="SUN")
    sun_data.energy = 3.2
    sun = bpy.data.objects.new("QASun", sun_data)
    scene.collection.objects.link(sun)
    sun.rotation_euler = Euler((math.radians(52), 0.0, math.radians(38)), "XYZ")

    fill_data = bpy.data.lights.new("QAFill", type="SUN")
    fill_data.energy = 1.4
    fill = bpy.data.objects.new("QAFill", fill_data)
    scene.collection.objects.link(fill)
    fill.rotation_euler = Euler((math.radians(35), 0.0, math.radians(-135)), "XYZ")

    scene.render.filepath = str(out_png)
    bpy.ops.render.render(write_still=True)

    bpy.data.objects.remove(cam, do_unlink=True)
    bpy.data.objects.remove(sun, do_unlink=True)
    bpy.data.objects.remove(fill, do_unlink=True)


def process_police_chopper() -> None:
    print("=== Processing police_chopper.glb ===")
    clear_scene()
    bpy.ops.import_scene.gltf(filepath=str(IN_DIR / "blue_hawk_heli.glb"))

    # Remove helper icosphere & animations
    for o in list(bpy.data.objects):
        if o.type == "MESH" and o.name.startswith("Icosphere"):
            bpy.data.objects.remove(o, do_unlink=True)
    for act in list(bpy.data.actions):
        bpy.data.actions.remove(act)

    # Classify meshes by dominant vertex group before baking
    body_objs: list[bpy.types.Object] = []
    main_rotor_objs: list[bpy.types.Object] = []
    tail_rotor_objs: list[bpy.types.Object] = []

    for o in list(bpy.data.objects):
        if o.type != "MESH":
            continue
        dom = "Helicopter_00"
        if o.vertex_groups and len(o.data.vertices) > 0:
            v0 = o.data.vertices[0]
            if v0.groups:
                dom = o.vertex_groups[max(v0.groups, key=lambda g: g.weight).group].name
        bake_mesh_world(o)
        if dom == "Blades_01":
            main_rotor_objs.append(o)
        elif dom == "Screw_02":
            tail_rotor_objs.append(o)
        else:
            body_objs.append(o)

    # Read exact rotor shaft centers from original posed armature bones before deleting the armature
    orig_arm = next((o for o in bpy.data.objects if o.type == "ARMATURE"), None)
    mr_bone_raw: Vector | None = None
    tr_bone_raw: Vector | None = None
    if orig_arm is not None:
        amw = orig_arm.matrix_world
        for pb in orig_arm.pose.bones:
            if pb.name == "Blades_01":
                mr_bone_raw = amw @ pb.head
            elif pb.name == "Screw_02":
                tr_bone_raw = amw @ pb.head

    # Delete original armature & empties
    for o in list(bpy.data.objects):
        if o.type != "MESH":
            bpy.data.objects.remove(o, do_unlink=True)

    # Raw heli has nose at -X, tail at +X -> rotate -90 deg around Z so nose is at +Y (glTF -Z)
    all_meshes = body_objs + main_rotor_objs + tail_rotor_objs
    rot_m = Matrix.Rotation(math.radians(-90.0), 4, "Z")
    for o in all_meshes:
        o.data.transform(rot_m)

    # Scale so fuselage length (Y span of body) is ~10.2m and center fuselage around (0, 0, 0)
    bmin, bmax = world_bbox(body_objs)
    body_len = max(0.1, bmax.y - bmin.y)
    scale_factor = 10.2 / body_len
    center = Vector(((bmin.x + bmax.x) * 0.5, (bmin.y + bmax.y) * 0.5, (bmin.z + bmax.z) * 0.5))
    xform = Matrix.Scale(scale_factor, 4) @ Matrix.Translation(-center)
    for o in all_meshes:
        o.data.transform(xform)

    # Compute exact rotor pivots from original armature shaft bones (fallback to bbox center)
    mr_min, mr_max = world_bbox(main_rotor_objs)
    if mr_bone_raw is not None:
        mr_pivot = xform @ (rot_m @ mr_bone_raw)
    else:
        mr_pivot = Vector(((mr_min.x + mr_max.x) * 0.5, (mr_min.y + mr_max.y) * 0.5, mr_min.z))

    tr_min, tr_max = world_bbox(tail_rotor_objs)
    if tr_bone_raw is not None:
        tr_pivot = xform @ (rot_m @ tr_bone_raw)
    else:
        tr_pivot = (tr_min + tr_max) * 0.5
    print(
        f"  Chopper pivots: MainRotor={tuple(round(v, 3) for v in mr_pivot)}, "
        f"TailRotor={tuple(round(v, 3) for v in tr_pivot)}"
    )

    body_obj = join_objects(body_objs, "Body", Vector((0, 0, 0)))
    mr_obj = join_objects(main_rotor_objs, "MainRotor", mr_pivot)
    tr_obj = join_objects(tail_rotor_objs, "TailRotor", tr_pivot)

    decimate_if_heavy(mr_obj, 3600)
    sanitize_and_resize_images(512)

    render_preview([body_obj, mr_obj, tr_obj], QA_DIR / "police_chopper_qa.png", (1.2, 0.9, 0.55))

    out_path = OUT_MODELS / "police_chopper.glb"
    bpy.ops.export_scene.gltf(
        filepath=str(out_path),
        export_format="GLB",
        export_apply=False,
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT",
        export_image_format="WEBP",
        export_image_quality=82,
        export_animations=False,
    )
    assert_glb_textures_valid(out_path)
    print(f"Exported {out_path} ({out_path.stat().st_size / 1024:.1f} KB)")


def process_ducati_superbike() -> None:
    print("=== Processing superbike.glb (Ducati Streetfighter V4 S) ===")
    clear_scene()
    bpy.ops.import_scene.gltf(filepath=str(IN_DIR / "ducati_v4.glb"))

    for act in list(bpy.data.actions):
        bpy.data.actions.remove(act)

    meshes = [o for o in bpy.data.objects if o.type == "MESH"]
    for o in meshes:
        bake_mesh_world(o)
    for o in list(bpy.data.objects):
        if o.type != "MESH":
            bpy.data.objects.remove(o, do_unlink=True)

    # Rotate +90 deg around Z so Ducati front (+X) -> Blender +Y (glTF -Z)
    rot_m = Matrix.Rotation(math.radians(90.0), 4, "Z")
    for o in meshes:
        o.data.transform(rot_m)

    # Normalize to exact superbike.glb contract: Y span = 2.16m ([-1.08, +1.08]), Z bottom = 0.0, X centered
    amin, amax = world_bbox(meshes)
    cur_len = max(0.1, amax.y - amin.y)
    scale_factor = 2.16 / cur_len
    cx = (amin.x + amax.x) * 0.5
    cy = (amin.y + amax.y) * 0.5
    cz = amin.z
    xform = Matrix.Scale(scale_factor, 4) @ Matrix.Translation(Vector((-cx, -cy, -cz)))
    for o in meshes:
        o.data.transform(xform)

    # Deduplicate identical Ducati materials (strips .018/.883 suffixes) and map fairing paint to 'bike_primary'
    canonical_mats: dict[str, bpy.types.Material] = {}
    for o in meshes:
        for slot in o.material_slots:
            m = slot.material
            if m is None:
                continue
            ml = m.name.lower()
            if "carpaint_red" in ml:
                key = "bike_primary"
            elif "carpaint" in ml:
                key = "bike_accent"
            elif "tyre" in ml:
                key = "bike_tire_" + ("f" if "_f" in ml else "r")
            elif "glass" in ml:
                key = "bike_windscreen"
            elif "lights" in ml:
                key = "bike_headlight"
            else:
                key = m.name.split(".")[0]
            if key not in canonical_mats:
                m.name = key
                canonical_mats[key] = m
            else:
                slot.material = canonical_mats[key]

    # Classify parts into exact superbike.glb 4-mesh contract: wheel-front, wheel-back, fork, body
    front_wheel_objs: list[bpy.types.Object] = []
    rear_wheel_objs: list[bpy.types.Object] = []
    fork_objs: list[bpy.types.Object] = []
    body_objs: list[bpy.types.Object] = []

    for o in meshes:
        omin, omax = world_bbox([o])
        cy_o = (omin.y + omax.y) * 0.5
        cz_o = (omin.z + omax.z) * 0.5
        mat_names = " ".join(m.name.lower() for m in o.data.materials if m)

        is_wheel_part = ("tire" in mat_names) or ("tires_hub" in mat_names) or ("mat_alpha" in mat_names)
        is_fixed_body = ("details_grid" in mat_names) or (o.name in ("Object_53", "Object_41", "Object_51"))
        if is_wheel_part and cy_o > 0.35:
            front_wheel_objs.append(o)
        elif is_wheel_part and cy_o < -0.35:
            rear_wheel_objs.append(o)
        elif (not is_fixed_body) and cy_o > 0.42 and cz_o > 0.22 and omin.y > 0.25:
            # Front forks, fender, brake calipers, handlebars, mirrors, headlight assembly
            fork_objs.append(o)
        else:
            body_objs.append(o)

    fw_min, fw_max = world_bbox(front_wheel_objs)
    fw_pivot = Vector((0.0, (fw_min.y + fw_max.y) * 0.5, (fw_min.z + fw_max.z) * 0.5))
    rw_min, rw_max = world_bbox(rear_wheel_objs)
    rw_pivot = Vector((0.0, (rw_min.y + rw_max.y) * 0.5, (rw_min.z + rw_max.z) * 0.5))
    # Steering head axis pivot (matches old superbike.glb fork translation [0, 0.50, 0.80] in Blender space)
    fk_pivot = Vector((0.0, 0.50, 0.82))

    print(
        f"  Part counts: body={len(body_objs)}, fork={len(fork_objs)}, "
        f"front_wheel={len(front_wheel_objs)}, rear_wheel={len(rear_wheel_objs)}"
    )
    print(f"  Pivots: fw={tuple(round(v, 3) for v in fw_pivot)}, rw={tuple(round(v, 3) for v in rw_pivot)}, fork={tuple(round(v, 3) for v in fk_pivot)}")

    fw_obj = join_objects(front_wheel_objs, "wheel-front", fw_pivot)
    rw_obj = join_objects(rear_wheel_objs, "wheel-back", rw_pivot)
    fk_obj = join_objects(fork_objs, "fork", fk_pivot)
    bd_obj = join_objects(body_objs, "body", Vector((0, 0, 0)))

    # Keep crisp silhouette while bringing 102k tris down to ~26k game-ready tris
    decimate_if_heavy(bd_obj, 14500)
    decimate_if_heavy(fk_obj, 6500)
    decimate_if_heavy(fw_obj, 3400)
    decimate_if_heavy(rw_obj, 3400)
    sanitize_and_resize_images(256)

    # Remove unused duplicate materials/images before export
    bpy.ops.outliner.orphans_purge(do_recursive=True)

    parts = [bd_obj, fk_obj, fw_obj, rw_obj]
    total_p = sum(len(o.data.polygons) for o in parts)
    bmin, bmax = world_bbox(parts)
    print(f"  Ducati final: polys={total_p}, BB={[round(v,3) for v in bmin]} -> {[round(v,3) for v in bmax]}")

    render_preview(parts, QA_DIR / "ducati_superbike_qa.png", (1.3, 0.75, 0.45))

    out_path = OUT_MODELS / "superbike.glb"
    bpy.ops.export_scene.gltf(
        filepath=str(out_path),
        export_format="GLB",
        export_apply=False,
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT",
        export_image_format="WEBP",
        export_image_quality=80,
        export_animations=False,
    )
    assert_glb_textures_valid(out_path)
    print(f"Exported {out_path} ({out_path.stat().st_size / 1024:.1f} KB)")


if __name__ == "__main__":
    process_police_chopper()
    process_ducati_superbike()
