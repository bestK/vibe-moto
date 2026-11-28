"""
Blender 5.3 Professional CC0 Asset Pipeline for Vibe Moto (Art of Rally / Golden-Hour Coastal Edition).

Imports authentic CC0 3D models from Kenney & Quaternius, normalizes scale/orientation/grounding
(Blender +Y -> Three.js -Z forward, Blender +Z -> Three.js +Y up), applies cohesive warm matte-satin
Art-of-Rally PBR materials, bakes TRUE BVH-raytraced hemisphere Ambient Occlusion (AO) into vertex
colors for rich grounded studio shading at zero GPU runtime cost, and exports lean GLBs to public/models/.

Run:
  /Applications/Blender.app/Contents/MacOS/Blender --background --python scripts/process_cc0_assets.py
"""

import math
import os
import bmesh
import bpy
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_DIR = os.path.join(REPO_ROOT, "public", "models")
SCRATCH = "/Users/liuhaorannvpengyou/Library/Application Support/baocode/antigravity/home/antigravity-cli/brain/e73f9b21-d420-4ef3-9b2c-86df7ce11bc2/scratch/cc0_assets"
os.makedirs(OUT_DIR, exist_ok=True)


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def srgb_to_linear(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def hex_lin(hex_int):
    r = ((hex_int >> 16) & 0xFF) / 255.0
    g = ((hex_int >> 8) & 0xFF) / 255.0
    b = (hex_int & 0xFF) / 255.0
    return (srgb_to_linear(r), srgb_to_linear(g), srgb_to_linear(b))


def make_pbr_mat(name, color_rgb, metallic=0.0, roughness=0.62, emission=None, emission_strength=0.0, coat=0.0):
    mat = bpy.data.materials.new(name=name)
    if not mat.node_tree:
        mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*color_rgb, 1.0)
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    if coat > 0 and "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = coat
    if emission is not None and emission_strength > 0:
        if "Emission Color" in bsdf.inputs:
            bsdf.inputs["Emission Color"].default_value = (*emission, 1.0)
            bsdf.inputs["Emission Strength"].default_value = emission_strength
    return mat


def import_glb(path):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    return [o for o in bpy.data.objects if o not in before]


def scene_bounds(objs):
    mins = Vector((1e9, 1e9, 1e9))
    maxs = Vector((-1e9, -1e9, -1e9))
    for o in objs:
        if o.type != "MESH":
            continue
        for c in o.bound_box:
            w = o.matrix_world @ Vector(c)
            for i in range(3):
                mins[i] = min(mins[i], w[i])
                maxs[i] = max(maxs[i], w[i])
    return mins, maxs


def apply_all_transforms(objs):
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        if o.type == "MESH":
            o.select_set(True)
            bpy.context.view_layer.objects.active = o
    if bpy.context.selected_objects:
        bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)


def flatten_hierarchy(objs):
    """Unparents meshes keeping world transforms and removes empty wrapper nodes."""
    meshes = [o for o in objs if o.type == "MESH"]
    for m in meshes:
        mw = m.matrix_world.copy()
        m.parent = None
        m.matrix_world = mw
    for o in list(objs):
        if o.type == "EMPTY":
            bpy.data.objects.remove(o, do_unlink=True)
    return meshes


def normalize_meshes(meshes, rot_z=0.0, target_height=None, target_length=None, target_width=None, center_xy=True, ground_z=True, center_z=False):
    if rot_z != 0.0:
        r_mat = Matrix.Rotation(rot_z, 4, "Z")
        for m in meshes:
            m.matrix_world = r_mat @ m.matrix_world
    apply_all_transforms(meshes)

    mins, maxs = scene_bounds(meshes)
    sz = maxs - mins
    scale = 1.0
    if target_height is not None and sz.z > 1e-4:
        scale = target_height / sz.z
    elif target_length is not None and sz.y > 1e-4:
        scale = target_length / sz.y
    elif target_width is not None and sz.x > 1e-4:
        scale = target_width / sz.x

    if abs(scale - 1.0) > 1e-5:
        s_mat = Matrix.Scale(scale, 4)
        for m in meshes:
            m.matrix_world = s_mat @ m.matrix_world
        apply_all_transforms(meshes)
        mins, maxs = scene_bounds(meshes)

    dx = -(mins.x + maxs.x) * 0.5 if center_xy else 0.0
    dy = -(mins.y + maxs.y) * 0.5 if center_xy else 0.0
    dz = -(mins.z + maxs.z) * 0.5 if center_z else (-mins.z if ground_z else 0.0)
    if abs(dx) > 1e-5 or abs(dy) > 1e-5 or abs(dz) > 1e-5:
        t_mat = Matrix.Translation((dx, dy, dz))
        for m in meshes:
            m.matrix_world = t_mat @ m.matrix_world
        apply_all_transforms(meshes)


def build_hemisphere_dirs(n=18):
    """Fibonacci hemisphere sample directions around +Z for smooth noise-free BVH Ambient Occlusion."""
    dirs = []
    golden = math.pi * (3.0 - math.sqrt(5.0))
    for i in range(n):
        z = (i + 0.5) / n  # [0, 1] upper hemisphere
        r = math.sqrt(max(0.0, 1.0 - z * z))
        theta = golden * i
        dirs.append(Vector((math.cos(theta) * r, math.sin(theta) * r, z)).normalized())
    return dirs


HEMI_DIRS = build_hemisphere_dirs(16)


def bake_bvh_ao_and_material_colors(meshes, ao_strength=0.44, ao_dist=1.8, height_grad=0.14, ground_plane=True, emissive_boost=0.35):
    """
    Combines all static meshes into a single BVH for TRUE raytraced Ambient Occlusion + subtle
    ground-to-sky height gradient, baking (material_base_color * AO) directly into vertex color
    attribute 'Color' so Three.js InstancedMesh renders rich studio shading in 1 draw call!
    """
    # Build combined world-space bmesh for cross-part occlusion raycasting
    bm_all = bmesh.new()
    for o in meshes:
        bm_tmp = bmesh.new()
        bm_tmp.from_mesh(o.data)
        bmesh.ops.transform(bm_tmp, matrix=o.matrix_world, verts=bm_tmp.verts)
        # Copy into bm_all
        v_map = {}
        for v in bm_tmp.verts:
            v_map[v.index] = bm_all.verts.new(v.co)
        bm_all.verts.ensure_lookup_table()
        for f in bm_tmp.faces:
            try:
                bm_all.faces.new([v_map[v.index] for v in f.verts])
            except ValueError:
                pass
        bm_tmp.free()

    bmesh.ops.triangulate(bm_all, faces=bm_all.faces)
    bvh = BVHTree.FromBMesh(bm_all)
    bm_all.free()

    mins, maxs = scene_bounds(meshes)
    z_min = mins.z
    z_span = max(0.01, maxs.z - mins.z)

    for o in meshes:
        mesh = o.data
        if not mesh.color_attributes:
            mesh.color_attributes.new(name="Color", type="BYTE_COLOR", domain="CORNER")
        col_attr = mesh.color_attributes.active_color

        # Read material base colors for every slot
        slot_colors = []
        for mat in mesh.materials:
            if mat and mat.use_nodes:
                bsdf = mat.node_tree.nodes.get("Principled BSDF")
                if bsdf:
                    bc = bsdf.inputs["Base Color"].default_value
                    r, g, b = bc[0], bc[1], bc[2]
                    if "Emission Strength" in bsdf.inputs and bsdf.inputs["Emission Strength"].default_value > 0:
                        es = bsdf.inputs["Emission Strength"].default_value * emissive_boost
                        ec = bsdf.inputs["Emission Color"].default_value
                        r = min(1.0, r + ec[0] * es)
                        g = min(1.0, g + ec[1] * es)
                        b = min(1.0, b + ec[2] * es)
                    slot_colors.append((r, g, b))
                    continue
            slot_colors.append((0.85, 0.85, 0.85))
        if not slot_colors:
            slot_colors.append((0.85, 0.85, 0.85))

        # Precompute per-vertex AO once per vertex (super fast!)
        v_ao = {}
        mw = o.matrix_world
        rot_m = mw.to_3x3()
        for v in mesh.vertices:
            wp = mw @ v.co
            wn = (rot_m @ v.normal).normalized()
            if wn.length < 1e-4:
                wn = Vector((0, 0, 1))

            # Build tangent basis around vertex normal
            up = Vector((0, 0, 1)) if abs(wn.z) < 0.9 else Vector((1, 0, 0))
            tx = up.cross(wn).normalized()
            ty = wn.cross(tx).normalized()

            occ = 0.0
            origin = wp + wn * 0.015
            for d in HEMI_DIRS:
                wdir = (tx * d.x + ty * d.y + wn * d.z).normalized()
                hit_loc, _, _, hit_dist = bvh.ray_cast(origin, wdir, ao_dist)
                if hit_loc is not None:
                    occ += 1.0 - (hit_dist / ao_dist) * 0.65
                elif ground_plane and wdir.z < -0.05:
                    # Ground plane occlusion beneath overhanging parts
                    t_g = (z_min - origin.z) / wdir.z
                    if 0.0 < t_g < ao_dist:
                        occ += (1.0 - (t_g / ao_dist) * 0.7) * 0.72

            ao = 1.0 - min(1.0, occ / len(HEMI_DIRS)) * ao_strength
            # Subtle bottom-to-top warm grounding gradient (Art of Rally secret sauce!)
            h_t = max(0.0, min(1.0, (wp.z - z_min) / z_span))
            grad = (1.0 - height_grad) + height_grad * (h_t ** 0.7)
            # Subtle sky-facing vs underside modulation
            sky_bias = 0.92 + 0.08 * max(-1.0, min(1.0, wn.z))
            v_ao[v.index] = max(0.36, min(1.08, ao * grad * sky_bias))

        for poly in mesh.polygons:
            mi = poly.material_index if poly.material_index < len(slot_colors) else 0
            br, bg, bb = slot_colors[mi]
            for li in poly.loop_indices:
                vi = mesh.loops[li].vertex_index
                f = v_ao[vi]
                col_attr.data[li].color = (min(1.0, br * f), min(1.0, bg * f), min(1.0, bb * f), 1.0)

        # Wire Vertex Color attribute directly into Principled BSDF Base Color so Blender 5.3 glTF exports COLOR_0!
        vc_mat = bpy.data.materials.get("ao_baked_vc")
        if not vc_mat:
            vc_mat = bpy.data.materials.new(name="ao_baked_vc")
            vc_mat.use_nodes = True
            nt = vc_mat.node_tree
            bsdf = nt.nodes.get("Principled BSDF")
            bsdf.inputs["Roughness"].default_value = 0.72
            bsdf.inputs["Metallic"].default_value = 0.08
            vcol = nt.nodes.new("ShaderNodeVertexColor")
            vcol.layer_name = "Color"
            nt.links.new(vcol.outputs["Color"], bsdf.inputs["Base Color"])
        mesh.materials.clear()
        mesh.materials.append(vc_mat)
        for poly in mesh.polygons:
            poly.material_index = 0


def sample_colormap_face_rgb(obj, img):
    """Samples the Kenney colormap texture at the center UV of every polygon."""
    w, h = img.size
    if w == 0 or h == 0:
        return {}
    pix = list(img.pixels)
    uv_layer = obj.data.uv_layers.active
    if not uv_layer:
        return {}
    uvs = uv_layer.data
    out = {}
    for poly in obj.data.polygons:
        u_sum = 0.0
        v_sum = 0.0
        n = len(poly.loop_indices)
        for li in poly.loop_indices:
            u_sum += uvs[li].uv[0]
            v_sum += uvs[li].uv[1]
        u = (u_sum / n) % 1.0
        v = (v_sum / n) % 1.0
        ix = max(0, min(w - 1, int(u * w)))
        iy = max(0, min(h - 1, int(v * h)))
        idx = (iy * w + ix) * 4
        out[poly.index] = (pix[idx], pix[idx + 1], pix[idx + 2])
    return out


def export_glb(filename, export_texcoords=False, export_colors=True, export_skins=False):
    path = os.path.join(OUT_DIR, filename)
    kwargs = dict(
        filepath=path,
        export_format="GLB",
        export_yup=True,
        export_apply=not export_skins,
        export_normals=True,
        export_texcoords=export_texcoords,
        export_attributes=export_colors,
        export_materials="EXPORT",
        export_skins=export_skins,
        export_animations=False,
    )
    if export_colors:
        kwargs["export_vertex_color"] = "MATERIAL"
    bpy.ops.export_scene.gltf(**kwargs)
    sz = os.path.getsize(path)
    print(f"[cc0-blender] exported {filename} ({sz:,} bytes)")
    return sz


def load_image_for_kenney(glb_path):
    """Loads embedded colormap or adjacent Textures/colormap.png for Kenney kits."""
    for img in bpy.data.images:
        if img.size[0] > 0:
            return img
    tex_path = os.path.join(os.path.dirname(glb_path), "Textures", "colormap.png")
    if os.path.exists(tex_path):
        return bpy.data.images.load(tex_path)
    return None


def assign_split_materials(obj, face_to_mat_idx, mats):
    obj.data.materials.clear()
    for m in mats:
        obj.data.materials.append(m)
    for poly in obj.data.polygons:
        poly.material_index = face_to_mat_idx.get(poly.index, 0)
        poly.use_smooth = True


# ---------------------------------------------------------------------------
# 1. SUPERBIKE.GLB <- Kenney Racing Kit vehicle-motorcycle.glb
#    Preserves separate body / fork / wheel-front / wheel-back nodes + customizable PBR paint!
# ---------------------------------------------------------------------------
def build_superbike():
    clear_scene()
    src = os.path.join(SCRATCH, "kenney-racing/models/vehicle-motorcycle.glb")
    objs = import_glb(src)
    img = load_image_for_kenney(src)
    meshes = flatten_hierarchy(objs)
    # Rotate 180 deg around Z so front wheel faces +Y (Three.js -Z forward!), scale to ~2.22m length
    normalize_meshes(meshes, rot_z=math.pi, target_length=2.22, center_xy=True, ground_z=True)

    mat_primary = make_pbr_mat("bike_primary", hex_lin(0xE8E6E1), metallic=0.52, roughness=0.28, coat=0.7)
    mat_accent = make_pbr_mat("bike_accent", hex_lin(0xD96B43), metallic=0.35, roughness=0.34, coat=0.4)
    mat_chrome = make_pbr_mat("bike_chrome", hex_lin(0xBCC2CC), metallic=0.88, roughness=0.22)
    mat_carbon = make_pbr_mat("bike_carbon", hex_lin(0x282C34), metallic=0.18, roughness=0.52)
    mat_tire = make_pbr_mat("bike_tire", hex_lin(0x181A1F), metallic=0.0, roughness=0.88)
    mats = [mat_primary, mat_accent, mat_chrome, mat_carbon, mat_tire]

    for o in meshes:
        face_rgb = sample_colormap_face_rgb(o, img)
        is_wheel = "wheel" in o.name.lower()
        mapping = {}
        for poly in o.data.polygons:
            r, g, b = face_rgb.get(poly.index, (0.5, 0.5, 0.5))
            lum = 0.299 * r + 0.587 * g + 0.114 * b
            is_greenish = (g - r > 0.14) and (g > 0.35)
            if is_wheel:
                if lum < 0.30:
                    mapping[poly.index] = 4  # tire
                elif is_greenish:
                    mapping[poly.index] = 1  # rim accent
                else:
                    mapping[poly.index] = 2  # chrome hub/disc
            else:
                if is_greenish:
                    mapping[poly.index] = 1  # fairing stripe / accent
                elif lum > 0.64:
                    mapping[poly.index] = 0  # primary body paint (tints per player!)
                elif lum < 0.32:
                    mapping[poly.index] = 3  # dark seat / engine frame
                else:
                    mapping[poly.index] = 2  # metallic exhaust / forks
        assign_split_materials(o, mapping, mats)

    # Bake subtle AO into vertices (kept separate from material base color? Actually keep clean PBR on superbike!)
    return export_glb("superbike.glb", export_texcoords=False, export_colors=False)


# ---------------------------------------------------------------------------
# 2. SEDAN.GLB <- Kenney Car Kit sedan-sports.glb (with AO baked + neutral tintable body!)
# ---------------------------------------------------------------------------
def build_sedan():
    clear_scene()
    src = os.path.join(SCRATCH, "kenney-all/3d/car/sedan-sports.glb")
    objs = import_glb(src)
    img = load_image_for_kenney(src)
    meshes = flatten_hierarchy(objs)
    normalize_meshes(meshes, rot_z=math.pi, target_length=4.22, center_xy=True, ground_z=True)

    # Near-white body so InstancedMesh.setColorAt() tints traffic sedans into rich Art-of-Rally colors!
    mat_body = make_pbr_mat("car_body", (0.94, 0.93, 0.91), metallic=0.38, roughness=0.32)
    mat_glass = make_pbr_mat("car_glass", hex_lin(0x2B394A), metallic=0.22, roughness=0.14)
    mat_trim = make_pbr_mat("car_trim", hex_lin(0x262930), metallic=0.18, roughness=0.62)
    mat_tire = make_pbr_mat("car_tire", hex_lin(0x191B20), metallic=0.0, roughness=0.88)
    mat_chrome = make_pbr_mat("car_chrome", hex_lin(0xC8CDD4), metallic=0.82, roughness=0.25)
    mat_head = make_pbr_mat("car_head", hex_lin(0xFFF3D1), emission=hex_lin(0xFFF0C4), emission_strength=1.4)
    mat_tail = make_pbr_mat("car_tail", hex_lin(0xD9383A), emission=hex_lin(0xE03131), emission_strength=1.3)
    mats = [mat_body, mat_glass, mat_trim, mat_tire, mat_chrome, mat_head, mat_tail]

    for o in meshes:
        face_rgb = sample_colormap_face_rgb(o, img)
        is_wheel = "wheel" in o.name.lower()
        mapping = {}
        for poly in o.data.polygons:
            r, g, b = face_rgb.get(poly.index, (0.5, 0.5, 0.5))
            lum = 0.299 * r + 0.587 * g + 0.114 * b
            sat = max(r, g, b) - min(r, g, b)
            if is_wheel:
                mapping[poly.index] = 3 if lum < 0.38 else 4
            elif "spoiler" in o.name.lower():
                mapping[poly.index] = 2
            else:
                if r > 0.72 and g > 0.62 and b < 0.48:
                    mapping[poly.index] = 5  # warm headlight
                elif r > 0.62 and g < 0.30 and b < 0.32 and poly.center.y < -0.5:
                    mapping[poly.index] = 6  # taillight
                elif sat > 0.18 and r > 0.45:
                    mapping[poly.index] = 0  # painted body panels (normalized near-white for tinting!)
                elif lum < 0.32:
                    mapping[poly.index] = 2  # dark grille / underbody trim
                elif b > r + 0.04 and lum < 0.65:
                    mapping[poly.index] = 1  # tinted windshield / windows
                elif lum > 0.68:
                    mapping[poly.index] = 4  # chrome trim
                else:
                    mapping[poly.index] = 1  # glass / dark metallic
        assign_split_materials(o, mapping, mats)

    bake_bvh_ao_and_material_colors(meshes, ao_strength=0.45, ao_dist=1.4, height_grad=0.14)
    return export_glb("sedan.glb", export_texcoords=False, export_colors=True)


# ---------------------------------------------------------------------------
# 3. TRUCK.GLB <- Kenney Car Kit delivery.glb (warm coastal cargo truck + BVH AO)
# ---------------------------------------------------------------------------
def build_truck():
    clear_scene()
    src = os.path.join(SCRATCH, "kenney-all/3d/car/delivery.glb")
    objs = import_glb(src)
    img = load_image_for_kenney(src)
    meshes = flatten_hierarchy(objs)
    normalize_meshes(meshes, rot_z=math.pi, target_length=6.9, center_xy=True, ground_z=True)

    mat_cab = make_pbr_mat("truck_cab", hex_lin(0x456990), metallic=0.25, roughness=0.42)
    mat_cargo = make_pbr_mat("truck_cargo", hex_lin(0xEBE6DC), metallic=0.06, roughness=0.62)
    mat_glass = make_pbr_mat("truck_glass", hex_lin(0x2C3B4E), metallic=0.2, roughness=0.16)
    mat_trim = make_pbr_mat("truck_trim", hex_lin(0x2A2D34), metallic=0.15, roughness=0.68)
    mat_tire = make_pbr_mat("truck_tire", hex_lin(0x181A1F), metallic=0.0, roughness=0.88)
    mat_chrome = make_pbr_mat("truck_chrome", hex_lin(0xC6CBD2), metallic=0.78, roughness=0.28)
    mat_head = make_pbr_mat("truck_head", hex_lin(0xFFF1CA), emission=hex_lin(0xFFE8A8), emission_strength=1.2)
    mats = [mat_cab, mat_cargo, mat_glass, mat_trim, mat_tire, mat_chrome, mat_head]

    for o in meshes:
        face_rgb = sample_colormap_face_rgb(o, img)
        is_wheel = "wheel" in o.name.lower()
        mapping = {}
        for poly in o.data.polygons:
            r, g, b = face_rgb.get(poly.index, (0.5, 0.5, 0.5))
            lum = 0.299 * r + 0.587 * g + 0.114 * b
            sat = max(r, g, b) - min(r, g, b)
            if is_wheel:
                mapping[poly.index] = 4 if lum < 0.38 else 5
            else:
                if r > 0.72 and g > 0.62 and b < 0.45:
                    mapping[poly.index] = 6
                elif lum > 0.74 and sat < 0.14:
                    mapping[poly.index] = 1  # warm cream cargo box
                elif sat > 0.16:
                    mapping[poly.index] = 0  # slate-blue coastal freight cab
                elif lum < 0.30:
                    mapping[poly.index] = 3  # chassis / bumpers
                elif b >= r and lum < 0.65:
                    mapping[poly.index] = 2  # windshield
                else:
                    mapping[poly.index] = 5
        assign_split_materials(o, mapping, mats)

    bake_bvh_ao_and_material_colors(meshes, ao_strength=0.46, ao_dist=2.2, height_grad=0.15)
    return export_glb("truck.glb", export_texcoords=False, export_colors=True)


# ---------------------------------------------------------------------------
# 4. PINE_TREE.GLB <- Quaternius Nature Pack PineTree_1.glb (Art of Rally Pine + BVH AO)
# ---------------------------------------------------------------------------
def build_pine_tree():
    clear_scene()
    src = os.path.join(SCRATCH, "quat/public/glb/nature_pack/PineTree_1.glb")
    objs = import_glb(src)
    meshes = flatten_hierarchy(objs)
    normalize_meshes(meshes, target_height=10.8, center_xy=True, ground_z=True)

    # Rich, natural low-saturation Mediterranean/Alpine spruce pine palette
    for m in bpy.data.materials:
        bsdf = m.node_tree.nodes.get("Principled BSDF") if m.use_nodes else None
        if not bsdf:
            continue
        if "wood" in m.name.lower() or "bark" in m.name.lower():
            bsdf.inputs["Base Color"].default_value = (*hex_lin(0x5B402E), 1.0)
            bsdf.inputs["Roughness"].default_value = 0.90
        else:
            bsdf.inputs["Base Color"].default_value = (*hex_lin(0x3B6645), 1.0)
            bsdf.inputs["Roughness"].default_value = 0.80

    bake_bvh_ao_and_material_colors(meshes, ao_strength=0.56, ao_dist=3.2, height_grad=0.22)
    return export_glb("pine_tree.glb", export_texcoords=False, export_colors=True)


# ---------------------------------------------------------------------------
# 5. PALM_TREE.GLB <- Quaternius Nature Pack PalmTree_1.glb (Coastal Golden-Hour Palm + BVH AO)
# ---------------------------------------------------------------------------
def build_palm_tree():
    clear_scene()
    src = os.path.join(SCRATCH, "quat/public/glb/nature_pack/PalmTree_1.glb")
    objs = import_glb(src)
    meshes = flatten_hierarchy(objs)
    normalize_meshes(meshes, target_height=9.4, center_xy=True, ground_z=True)

    for m in bpy.data.materials:
        bsdf = m.node_tree.nodes.get("Principled BSDF") if m.use_nodes else None
        if not bsdf:
            continue
        nl = m.name.lower()
        if "wood" in nl:
            bsdf.inputs["Base Color"].default_value = (*hex_lin(0x7B5E45), 1.0)
            bsdf.inputs["Roughness"].default_value = 0.88
        elif "dark" in nl:
            bsdf.inputs["Base Color"].default_value = (*hex_lin(0x3D6A3B), 1.0)
            bsdf.inputs["Roughness"].default_value = 0.76
        else:
            bsdf.inputs["Base Color"].default_value = (*hex_lin(0x558246), 1.0)
            bsdf.inputs["Roughness"].default_value = 0.74

    bake_bvh_ao_and_material_colors(meshes, ao_strength=0.50, ao_dist=2.8, height_grad=0.18)
    return export_glb("palm_tree.glb", export_texcoords=False, export_colors=True)


# ---------------------------------------------------------------------------
# 6. BOULDER.GLB <- Quaternius Nature Pack Rock_2.glb (Warm Coastal Sandstone + BVH AO)
# ---------------------------------------------------------------------------
def build_boulder():
    clear_scene()
    src = os.path.join(SCRATCH, "quat/public/glb/nature_pack/Rock_2.glb")
    objs = import_glb(src)
    meshes = flatten_hierarchy(objs)
    normalize_meshes(meshes, target_height=3.6, center_xy=True, ground_z=True)

    for m in bpy.data.materials:
        bsdf = m.node_tree.nodes.get("Principled BSDF") if m.use_nodes else None
        if bsdf:
            bsdf.inputs["Base Color"].default_value = (*hex_lin(0x8E8275), 1.0)
            bsdf.inputs["Roughness"].default_value = 0.92

    bake_bvh_ao_and_material_colors(meshes, ao_strength=0.52, ao_dist=2.4, height_grad=0.18)
    return export_glb("boulder.glb", export_texcoords=False, export_colors=True)


# ---------------------------------------------------------------------------
# 7. CRATE.GLB <- Quaternius Cyberpunk Pack Lootbox.glb (Warm Metallic Supply Crate + BVH AO)
# ---------------------------------------------------------------------------
def build_crate():
    clear_scene()
    src = os.path.join(SCRATCH, "quat/public/glb/cyberpunk_pack/Lootbox.glb")
    objs = import_glb(src)
    meshes = flatten_hierarchy(objs)
    normalize_meshes(meshes, target_height=1.12, center_xy=True, ground_z=False, center_z=True)

    for m in bpy.data.materials:
        bsdf = m.node_tree.nodes.get("Principled BSDF") if m.use_nodes else None
        if not bsdf:
            continue
        nl = m.name.lower()
        if "orange" in nl:
            bsdf.inputs["Base Color"].default_value = (*hex_lin(0xE89D3C), 1.0)
            bsdf.inputs["Roughness"].default_value = 0.34
            if "Emission Color" in bsdf.inputs:
                bsdf.inputs["Emission Color"].default_value = (*hex_lin(0xF4B24E), 1.0)
                bsdf.inputs["Emission Strength"].default_value = 0.9
        elif "dark" in nl:
            bsdf.inputs["Base Color"].default_value = (*hex_lin(0x2B313D), 1.0)
            bsdf.inputs["Roughness"].default_value = 0.45
        else:
            bsdf.inputs["Base Color"].default_value = (*hex_lin(0x636E80), 1.0)
            bsdf.inputs["Roughness"].default_value = 0.38

    bake_bvh_ao_and_material_colors(meshes, ao_strength=0.42, ao_dist=0.8, height_grad=0.10, ground_plane=False)
    return export_glb("crate.glb", export_texcoords=False, export_colors=True)


# ---------------------------------------------------------------------------
# 8. CRYSTAL.GLB (Sculpted Mineral Spire Cluster on Natural Basalt Rock + BVH AO)
# ---------------------------------------------------------------------------
def build_crystal():
    clear_scene()
    mat_rock = make_pbr_mat("crys_rock", hex_lin(0x525761), metallic=0.05, roughness=0.88)
    mat_main = make_pbr_mat("crys_main", (0.94, 0.96, 0.98), metallic=0.18, roughness=0.18, emission=(0.75, 0.88, 0.96), emission_strength=0.85)
    mat_side = make_pbr_mat("crys_side", (0.82, 0.88, 0.94), metallic=0.15, roughness=0.22, emission=(0.65, 0.82, 0.92), emission_strength=0.65)

    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=1, radius=0.82, location=(0, 0, 0.16))
    base = bpy.context.active_object
    base.scale = (1.15, 1.05, 0.36)
    bpy.ops.object.transform_apply(scale=True)
    for p in base.data.polygons:
        p.use_smooth = False
    base.data.materials.append(mat_rock)

    def spire(rad, h, loc, rot, mat):
        bpy.ops.mesh.primitive_cylinder_add(vertices=6, radius=rad, depth=h * 0.68, location=(0, 0, 0))
        o = bpy.context.active_object
        bm = bmesh.new()
        bm.from_mesh(o.data)
        sh = h * 0.68
        for v in bm.verts:
            v.co.z += sh * 0.5
            s = 0.80 if v.co.z < sh * 0.5 else 1.06
            v.co.x *= s
            v.co.y *= s
        bm.faces.ensure_lookup_table()
        bm.normal_update()
        tops = [f for f in bm.faces if f.normal.z > 0.7]
        if tops:
            res = bmesh.ops.poke(bm, faces=tops)
            for v in res["verts"]:
                v.co.z = h
        bm.to_mesh(o.data)
        bm.free()
        o.location = loc
        o.rotation_euler = rot
        for p in o.data.polygons:
            p.use_smooth = False
        o.data.materials.append(mat)
        return o

    objs = [
        base,
        spire(0.24, 1.55, (0.0, 0.0, 0.24), (0.05, -0.06, 0.2), mat_main),
        spire(0.18, 1.15, (-0.28, 0.14, 0.20), (0.18, -0.32, 1.1), mat_side),
        spire(0.16, 0.96, (0.28, -0.14, 0.20), (-0.20, 0.34, -0.6), mat_side),
        spire(0.11, 0.62, (0.10, 0.28, 0.20), (-0.38, -0.14, 0.8), mat_side),
    ]
    apply_all_transforms(objs)
    bake_bvh_ao_and_material_colors(objs, ao_strength=0.40, ao_dist=1.2, height_grad=0.14)
    return export_glb("crystal.glb", export_texcoords=False, export_colors=True)


# ---------------------------------------------------------------------------
# 9. CHARACTER_HUMAN.GLB <- Quaternius Modular Men Casual.glb (REAL Rigged Stylized Human!)
#    Clean 19-bone humanoid rig (fingers merged into hands), feet grounded at Z=0,
#    height = 1.78m, facing +Y (Three.js -Z forward!), matte-satin Art-of-Rally materials!
# ---------------------------------------------------------------------------
def build_character_human():
    clear_scene()
    src = os.path.join(SCRATCH, "quat/public/glb/modular_men/Casual.glb")
    objs = import_glb(src)

    # Remove stray Icosphere custom-bone-shape mesh
    for o in list(bpy.data.objects):
        if o.type == "MESH" and "icosphere" in o.name.lower():
            bpy.data.objects.remove(o, do_unlink=True)

    arm = next((o for o in bpy.data.objects if o.type == "ARMATURE"), None)
    meshes = [o for o in bpy.data.objects if o.type == "MESH"]

    # Quaternius Casual.glb ALREADY faces +Y (= Three.js -Z forward, left arm at -X, right arm at +X)!
    if arm:
        arm.rotation_euler = (0.0, 0.0, 0.0)
        # Scale smoothly to 1.78m natural human height
        bpy.context.view_layer.update()
        mins, maxs = scene_bounds(meshes)
        cur_h = max(0.1, maxs.z - mins.z)
        sc = 1.78 / cur_h
        arm.scale = (arm.scale.x * sc, arm.scale.y * sc, arm.scale.z * sc)
        bpy.context.view_layer.update()
        mins, maxs = scene_bounds(meshes)
        arm.location.z -= mins.z
        bpy.context.view_layer.update()

        # Merge tiny finger vertex weights into Hand.L / Hand.R and remove unused finger bones
        finger_prefixes = ("Index", "Middle", "Ring", "Pinky", "Thumb")
        for m in meshes:
            for side in (".L", ".R"):
                hand_vg = m.vertex_groups.get("Hand" + side)
                if not hand_vg:
                    continue
                to_remove = [vg for vg in m.vertex_groups if vg.name.endswith(side) and vg.name.startswith(finger_prefixes)]
                for vg in to_remove:
                    for v in m.data.vertices:
                        for g in v.groups:
                            if g.group == vg.index and g.weight > 0.0:
                                hand_vg.add([v.index], g.weight, "ADD")
                    m.vertex_groups.remove(vg)

        bpy.context.view_layer.objects.active = arm
        bpy.ops.object.mode_set(mode="EDIT")
        for eb in list(arm.data.edit_bones):
            if eb.name.startswith(finger_prefixes):
                arm.data.edit_bones.remove(eb)
        bpy.ops.object.mode_set(mode="OBJECT")

    # Light decimation (~0.52) keeps sleek smooth stylized silhouette while staying ultra-fast for 60 FPS!
    for m in meshes:
        for p in m.data.polygons:
            p.use_smooth = True
        if len(m.data.vertices) > 2200:
            dec = m.modifiers.new(name="Decimate", type="DECIMATE")
            dec.ratio = 0.50
            bpy.context.view_layer.objects.active = m
            bpy.ops.object.modifier_apply(modifier=dec.name)

    # Unify material names & warm matte-satin Art-of-Rally PBR look so runtime tinting is 1-line clean!
    mat_jacket = make_pbr_mat("char_jacket", hex_lin(0xC85A43), metallic=0.04, roughness=0.72)
    mat_pants = make_pbr_mat("char_pants", hex_lin(0x3B4D61), metallic=0.02, roughness=0.78)
    mat_boots = make_pbr_mat("char_boots", hex_lin(0x2A2D34), metallic=0.06, roughness=0.62)
    mat_accent = make_pbr_mat("char_accent", hex_lin(0xECE8E0), metallic=0.04, roughness=0.65)
    mat_hair = make_pbr_mat("char_hair", hex_lin(0x3A2A20), metallic=0.02, roughness=0.76)
    mat_skin = make_pbr_mat("char_skin", hex_lin(0xE8BA98), metallic=0.0, roughness=0.74)
    mat_dark = make_pbr_mat("char_trim", hex_lin(0x1E1B1A), metallic=0.0, roughness=0.55)

    for m in meshes:
        nl = m.name.lower()
        # Replace material slots IN-PLACE (never .clear() which resets polygon material_index to 0!)
        for i, old in enumerate(list(m.data.materials)):
            on = (old.name if old else "").lower()
            if "skin" in on:
                m.data.materials[i] = mat_skin
            elif "hair" in on:
                m.data.materials[i] = mat_hair
            elif "eye" in on or "brow" in on:
                m.data.materials[i] = mat_dark
            elif "feet" in nl:
                m.data.materials[i] = mat_accent if "white" in on else mat_boots
            elif "legs" in nl:
                m.data.materials[i] = mat_pants
            else:
                m.data.materials[i] = mat_jacket

    return export_glb("character_human.glb", export_texcoords=False, export_colors=False, export_skins=True)


# ---------------------------------------------------------------------------
# 9B. POLICE.GLB <- Kenney Car Kit police.glb (Authentic Police Interceptor + BVH AO)
# ---------------------------------------------------------------------------
def build_police():
    clear_scene()
    src = os.path.join(SCRATCH, "kenney-all/3d/car/police.glb")
    objs = import_glb(src)
    img = load_image_for_kenney(src)
    meshes = flatten_hierarchy(objs)
    normalize_meshes(meshes, rot_z=math.pi, target_length=4.5, center_xy=True, ground_z=True)

    mat_dark = make_pbr_mat("pol_dark", hex_lin(0x1E2534), metallic=0.32, roughness=0.34)
    mat_white = make_pbr_mat("pol_white", hex_lin(0xEFECE6), metallic=0.22, roughness=0.36)
    mat_glass = make_pbr_mat("pol_glass", hex_lin(0x2B3B4E), metallic=0.22, roughness=0.14)
    mat_tire = make_pbr_mat("pol_tire", hex_lin(0x17191E), metallic=0.0, roughness=0.88)
    mat_chrome = make_pbr_mat("pol_chrome", hex_lin(0xC6CBD2), metallic=0.82, roughness=0.25)
    mat_red = make_pbr_mat("pol_red", hex_lin(0xE63946), emission=hex_lin(0xFF2A44), emission_strength=2.2)
    mat_blue = make_pbr_mat("pol_blue", hex_lin(0x2563EB), emission=hex_lin(0x2B7FFF), emission_strength=2.2)
    mats = [mat_dark, mat_white, mat_glass, mat_tire, mat_chrome, mat_red, mat_blue]

    for o in meshes:
        face_rgb = sample_colormap_face_rgb(o, img)
        is_wheel = "wheel" in o.name.lower()
        mapping = {}
        for poly in o.data.polygons:
            r, g, b = face_rgb.get(poly.index, (0.5, 0.5, 0.5))
            lum = 0.299 * r + 0.587 * g + 0.114 * b
            if is_wheel:
                mapping[poly.index] = 3 if lum < 0.38 else 4
            else:
                if r > 0.65 and g < 0.35 and b < 0.38:
                    mapping[poly.index] = 5  # red siren / taillight
                elif b > 0.55 and r < 0.35 and poly.center.z > 1.35:
                    mapping[poly.index] = 6  # blue siren
                elif lum > 0.72:
                    mapping[poly.index] = 1  # white doors / roof
                elif lum < 0.32:
                    mapping[poly.index] = 0  # dark interceptor body
                elif b > r + 0.04 and lum < 0.65:
                    mapping[poly.index] = 2  # tinted windows
                else:
                    mapping[poly.index] = 4  # chrome trim
        assign_split_materials(o, mapping, mats)

    bake_bvh_ao_and_material_colors(meshes, ao_strength=0.45, ao_dist=1.6, height_grad=0.14)
    return export_glb("police.glb", export_texcoords=False, export_colors=True)


# ---------------------------------------------------------------------------
# 10. DELIVERY_BOX.GLB (Clean Warm Matte-Satin Thermal Delivery Case + BVH AO)
# ---------------------------------------------------------------------------
def build_delivery_box():
    clear_scene()
    mat_body = make_pbr_mat("deliv_body", hex_lin(0xE6B333), metallic=0.10, roughness=0.46)
    mat_trim = make_pbr_mat("deliv_trim", hex_lin(0x282C34), metallic=0.22, roughness=0.54)
    mat_accent = make_pbr_mat("deliv_accent", hex_lin(0xF4F1EA), metallic=0.08, roughness=0.40)

    def box(size, loc, mat, bev=0.05):
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=loc)
        o = bpy.context.active_object
        o.scale = size
        bpy.ops.object.transform_apply(scale=True)
        mod = o.modifiers.new("Bevel", "BEVEL")
        mod.width = bev
        mod.segments = 2
        bpy.ops.object.modifier_apply(modifier=mod.name)
        for p in o.data.polygons:
            p.use_smooth = True
        o.data.materials.append(mat)
        return o

    box((0.54, 0.52, 0.46), (0, 0, 0), mat_body, 0.06)
    box((0.56, 0.54, 0.08), (0, 0, 0.21), mat_trim, 0.02)
    box((0.46, 0.46, 0.05), (0, 0, -0.24), mat_trim, 0.015)
    box((0.36, 0.03, 0.07), (0, -0.265, 0.05), mat_accent, 0.008)
    return export_glb("delivery_box.glb", export_texcoords=False, export_colors=False)


# ---------------------------------------------------------------------------
# 11. GAS_STATION.GLB <- Composed from Kenney building-c.glb + pitsGarage.glb + coastal canopy + BVH AO
#     Matches WorldRenderer footprint: canopy centered (0,0), store at +X (~5.4), highway at -X
# ---------------------------------------------------------------------------
def build_gas_station():
    clear_scene()
    # Import Kenney commercial storefront building for the 24H convenience store
    src_store = os.path.join(SCRATCH, "kenney-all/3d/city-commercial/building-c.glb")
    objs_s = import_glb(src_store)
    img_s = load_image_for_kenney(src_store)
    meshes_s = flatten_hierarchy(objs_s)
    normalize_meshes(meshes_s, rot_z=math.pi / 2, target_height=4.8, center_xy=True, ground_z=True)

    # Bake Kenney commercial building colormap into warm coastal Art-of-Rally PBR materials
    mat_wall = make_pbr_mat("gas_wall", hex_lin(0xEFEAE0), metallic=0.04, roughness=0.72)
    mat_roof = make_pbr_mat("gas_roof", hex_lin(0x3B424D), metallic=0.22, roughness=0.58)
    mat_glass = make_pbr_mat("gas_glass", hex_lin(0x38526B), metallic=0.20, roughness=0.14)
    mat_warm = make_pbr_mat("gas_warm", hex_lin(0xFFE6B3), emission=hex_lin(0xFFD98A), emission_strength=1.2)
    mat_red = make_pbr_mat("gas_red", hex_lin(0xBF3B33), metallic=0.18, roughness=0.42)
    mat_steel = make_pbr_mat("gas_steel", hex_lin(0xC9CFD6), metallic=0.65, roughness=0.32)
    mat_apron = make_pbr_mat("gas_apron", hex_lin(0x696D74), metallic=0.02, roughness=0.90)
    mat_yellow = make_pbr_mat("gas_yellow", hex_lin(0xDF9E34), metallic=0.12, roughness=0.48)
    store_mats = [mat_wall, mat_roof, mat_glass, mat_red, mat_steel]

    for o in meshes_s:
        face_rgb = sample_colormap_face_rgb(o, img_s)
        mapping = {}
        for poly in o.data.polygons:
            r, g, b = face_rgb.get(poly.index, (0.7, 0.7, 0.7))
            lum = 0.299 * r + 0.587 * g + 0.114 * b
            if b > r + 0.08 and lum < 0.72:
                mapping[poly.index] = 2  # glass windows
            elif lum < 0.36:
                mapping[poly.index] = 1  # dark framing/roof
            elif r > b + 0.12:
                mapping[poly.index] = 3  # terracotta/red awning trim
            else:
                mapping[poly.index] = 0  # warm cream stucco wall
        assign_split_materials(o, mapping, store_mats)
        # Position convenience store cleanly behind pump bay at x=+5.6, stretch depth slightly
        o.scale = (1.1, 1.85, 1.0)
        o.location = (5.6, 0.0, 0.16)
    apply_all_transforms(meshes_s)

    def add_b(size, loc, mat, bev=0.05):
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=loc)
        o = bpy.context.active_object
        o.scale = size
        bpy.ops.object.transform_apply(scale=True)
        if bev > 0:
            mod = o.modifiers.new("Bevel", "BEVEL")
            mod.width = bev
            mod.segments = 2
            bpy.ops.object.modifier_apply(modifier=mod.name)
        for p in o.data.polygons:
            p.use_smooth = True
        o.data.materials.append(mat)
        return o

    def add_c(rad, d, loc, mat, verts=16):
        bpy.ops.mesh.primitive_cylinder_add(vertices=verts, radius=rad, depth=d, location=loc)
        o = bpy.context.active_object
        for p in o.data.polygons:
            p.use_smooth = True
        o.data.materials.append(mat)
        return o

    extra = []
    # Concrete forecourt apron
    extra.append(add_b((16.2, 16.4, 0.18), (1.8, 0, 0.09), mat_apron, 0.04))
    # Retro-modern coastal cantilevered canopy
    extra.append(add_b((10.6, 15.0, 1.05), (0, 0, 5.52), mat_red, 0.18))
    extra.append(add_b((10.9, 15.3, 0.18), (0, 0, 6.10), mat_wall, 0.04))
    extra.append(add_b((10.3, 14.7, 0.20), (0, 0, 4.92), mat_wall, 0.05))
    for gx in (-2.4, 0.0, 2.4):
        extra.append(add_b((0.40, 11.2, 0.08), (gx, 0, 4.78), mat_warm, 0.015))
    # 4 structural columns with protective base plinths
    for px in (-3.2, 2.2):
        for py in (-4.6, 4.6):
            extra.append(add_c(0.24, 4.82, (px, py, 2.50), mat_steel, 14))
            extra.append(add_c(0.40, 0.68, (px, py, 0.44), mat_red, 8))
    # 2 clean sculpted fuel pump islands
    for py in (-2.6, 2.6):
        extra.append(add_b((1.75, 3.4, 0.20), (-1.6, py, 0.22), mat_wall, 0.06))
        extra.append(add_b((0.90, 1.45, 1.00), (-1.6, py, 0.82), mat_red, 0.05))
        extra.append(add_b((0.86, 1.38, 0.72), (-1.6, py, 1.62), mat_wall, 0.05))
        extra.append(add_b((0.90, 0.88, 0.34), (-1.6, py, 1.66), mat_warm, 0.015))
        extra.append(add_b((0.96, 1.52, 0.12), (-1.6, py, 2.02), mat_roof, 0.025))
        for bo in (-1.38, 1.38):
            extra.append(add_c(0.09, 0.80, (-1.6, py + bo, 0.68), mat_yellow, 10))

    all_m = meshes_s + extra
    bake_bvh_ao_and_material_colors(all_m, ao_strength=0.46, ao_dist=3.0, height_grad=0.12)
    return export_glb("gas_station.glb", export_texcoords=False, export_colors=True)


# ---------------------------------------------------------------------------
# 12. DINER.GLB <- Composed from Quaternius 2Story_Sign_Mat.glb + 1Story_Sign_Mat.glb + Kenney parasols + BVH AO
#     Matches WorldRenderer footprint: buildings at -X, outdoor café patio at +X (facing highway)
# ---------------------------------------------------------------------------
def build_diner():
    clear_scene()
    all_m = []

    # Main 2-story charming coastal inn/café from Quaternius Buildings Pack 3
    src_b1 = os.path.join(SCRATCH, "quat/public/glb/buildings_pack_3/2Story_Sign_Mat.glb")
    m1 = flatten_hierarchy(import_glb(src_b1))
    normalize_meshes(m1, rot_z=math.pi / 2, target_height=6.2, center_xy=True, ground_z=True)
    for o in m1:
        o.scale = (1.15, 1.35, 1.0)
        o.location = (-2.6, -2.5, 0.16)
    apply_all_transforms(m1)
    all_m.extend(m1)

    # Adjacent 1-story café wing from Quaternius Buildings Pack 3
    src_b2 = os.path.join(SCRATCH, "quat/public/glb/buildings_pack_3/1Story_Sign_Mat.glb")
    m2 = flatten_hierarchy(import_glb(src_b2))
    normalize_meshes(m2, rot_z=math.pi / 2, target_height=4.4, center_xy=True, ground_z=True)
    for o in m2:
        o.scale = (1.15, 1.35, 1.0)
        o.location = (-2.6, 3.6, 0.16)
    apply_all_transforms(m2)
    all_m.extend(m2)

    # Unify Quaternius building materials to warm golden-hour Mediterranean plaster, terracotta brick & timber
    for mat in bpy.data.materials:
        bsdf = mat.node_tree.nodes.get("Principled BSDF") if mat.use_nodes else None
        if not bsdf:
            continue
        nl = mat.name.lower()
        if "brick" in nl:
            bsdf.inputs["Base Color"].default_value = (*hex_lin(0xB96248), 1.0)
            bsdf.inputs["Roughness"].default_value = 0.84
        elif "wood" in nl or "brown" in nl:
            bsdf.inputs["Base Color"].default_value = (*hex_lin(0x6B472E), 1.0)
            bsdf.inputs["Roughness"].default_value = 0.74
        elif "glass" in nl:
            bsdf.inputs["Base Color"].default_value = (*hex_lin(0xFFE2A8), 1.0)
            if "Emission Color" in bsdf.inputs:
                bsdf.inputs["Emission Color"].default_value = (*hex_lin(0xFFD27D), 1.0)
                bsdf.inputs["Emission Strength"].default_value = 1.0
        elif "dark" in nl or "black" in nl:
            bsdf.inputs["Base Color"].default_value = (*hex_lin(0x323842), 1.0)
            bsdf.inputs["Roughness"].default_value = 0.66
        else:
            bsdf.inputs["Base Color"].default_value = (*hex_lin(0xEFE5D3), 1.0)
            bsdf.inputs["Roughness"].default_value = 0.78

    # Add 2 authentic Kenney patio parasols on the highway-facing terrace (+X)
    src_p = os.path.join(SCRATCH, "kenney-all/3d/city-commercial/detail-parasol-a.glb")
    for py in (-3.2, 3.2):
        mp = flatten_hierarchy(import_glb(src_p))
        normalize_meshes(mp, target_height=2.65, center_xy=True, ground_z=True)
        mat_umb = make_pbr_mat(f"umb_{py}", hex_lin(0xC8553D), roughness=0.72)
        for o in mp:
            o.data.materials.clear()
            o.data.materials.append(mat_umb)
            o.location = (3.4, py, 0.16)
        apply_all_transforms(mp)
        all_m.extend(mp)

    # Warm stone patio terrace slab
    mat_patio = make_pbr_mat("diner_patio", hex_lin(0x8A8175), roughness=0.88)
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0.2, 0.4, 0.08))
    slab = bpy.context.active_object
    slab.scale = (12.8, 15.2, 0.16)
    bpy.ops.object.transform_apply(scale=True)
    slab.data.materials.append(mat_patio)
    all_m.append(slab)

    bake_bvh_ao_and_material_colors(all_m, ao_strength=0.48, ao_dist=3.0, height_grad=0.14)
    return export_glb("diner.glb", export_texcoords=False, export_colors=True)


# ---------------------------------------------------------------------------
# 13. LAP_ARCH.GLB <- Kenney Racing Kit overheadLights.glb scaled to highway span (18.4m) + BVH AO
# ---------------------------------------------------------------------------
def build_lap_arch():
    clear_scene()
    src = os.path.join(SCRATCH, "kenney-all/3d/racing/overheadLights.glb")
    objs = import_glb(src)
    meshes = flatten_hierarchy(objs)
    normalize_meshes(meshes, target_width=19.2, center_xy=True, ground_z=True)

    # Adjust height cleanly so clearance above road is ~6.2m and total height ~8.2m
    mins, maxs = scene_bounds(meshes)
    h_cur = max(0.1, maxs.z - mins.z)
    z_scale = 8.4 / h_cur
    for o in meshes:
        o.scale = (1.0, 1.35, z_scale)
    apply_all_transforms(meshes)
    mins, maxs = scene_bounds(meshes)
    for o in meshes:
        o.location.z -= mins.z
    apply_all_transforms(meshes)

    for mat in bpy.data.materials:
        bsdf = mat.node_tree.nodes.get("Principled BSDF") if mat.use_nodes else None
        if not bsdf:
            continue
        nl = mat.name.lower()
        if "red" in nl:
            bsdf.inputs["Base Color"].default_value = (*hex_lin(0xD63E38), 1.0)
            if "Emission Color" in bsdf.inputs:
                bsdf.inputs["Emission Color"].default_value = (*hex_lin(0xFF453A), 1.0)
                bsdf.inputs["Emission Strength"].default_value = 1.6
        elif "road" in nl:
            bsdf.inputs["Base Color"].default_value = (*hex_lin(0x2D333E), 1.0)
            bsdf.inputs["Roughness"].default_value = 0.52
        else:
            bsdf.inputs["Base Color"].default_value = (*hex_lin(0xC6CCD4), 1.0)
            bsdf.inputs["Metallic"].default_value = 0.55
            bsdf.inputs["Roughness"].default_value = 0.34

    bake_bvh_ao_and_material_colors(meshes, ao_strength=0.42, ao_dist=2.5, height_grad=0.10)
    return export_glb("lap_arch.glb", export_texcoords=False, export_colors=True)


# ---------------------------------------------------------------------------
# 14–19. PLAYER ARCHITECTURAL VOXEL MODULES (1x1x1 grounded, real CC0 + BVH AO)
# ---------------------------------------------------------------------------
def build_arch_block():
    clear_scene()
    mat = make_pbr_mat("arch_block_mat", (1.0, 1.0, 1.0), metallic=0.04, roughness=0.72)
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, 0, 0))
    o = bpy.context.active_object
    mod = o.modifiers.new("Bevel", "BEVEL")
    mod.width = 0.045
    mod.segments = 2
    bpy.ops.object.modifier_apply(modifier=mod.name)
    for p in o.data.polygons:
        p.use_smooth = True
    o.data.materials.append(mat)

    bm = bmesh.new()
    bm.from_mesh(o.data)
    uv_layer = bm.loops.layers.uv.verify()
    for f in bm.faces:
        n = f.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for loop in f.loops:
            v = loop.vert.co
            if az >= ax and az >= ay:
                u, w = v.x + 0.5, v.y + 0.5
            elif ax >= ay:
                u, w = v.y + 0.5, v.z + 0.5
            else:
                u, w = v.x + 0.5, v.z + 0.5
            loop[uv_layer].uv = (u, w)
    bm.to_mesh(o.data)
    bm.free()
    return export_glb("arch_block.glb", export_texcoords=True, export_colors=False)


def build_arch_pillar():
    clear_scene()
    mat_wood = make_pbr_mat("pil_wood", hex_lin(0x734F34), roughness=0.76)
    mat_cap = make_pbr_mat("pil_cap", hex_lin(0x4F3623), roughness=0.70)
    bpy.ops.mesh.primitive_cylinder_add(vertices=12, radius=0.44, depth=0.92, location=(0, 0, 0))
    c = bpy.context.active_object
    for p in c.data.polygons:
        p.use_smooth = True
    c.data.materials.append(mat_wood)
    caps = [c]
    for z in (-0.44, 0.44):
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, 0, z))
        b = bpy.context.active_object
        b.scale = (0.96, 0.96, 0.12)
        bpy.ops.object.transform_apply(scale=True)
        b.data.materials.append(mat_cap)
        caps.append(b)
    bake_bvh_ao_and_material_colors(caps, ao_strength=0.44, ao_dist=0.8, height_grad=0.10, ground_plane=False)
    return export_glb("arch_pillar.glb", export_texcoords=False, export_colors=True)


def build_arch_foliage():
    clear_scene()
    src = os.path.join(SCRATCH, "quat/public/glb/nature_pack/Bush_1.glb")
    objs = import_glb(src)
    meshes = flatten_hierarchy(objs)
    normalize_meshes(meshes, target_height=1.02, center_xy=True, ground_z=False, center_z=True)
    for m in bpy.data.materials:
        bsdf = m.node_tree.nodes.get("Principled BSDF") if m.use_nodes else None
        if bsdf:
            bsdf.inputs["Base Color"].default_value = (*hex_lin(0x437041), 1.0)
            bsdf.inputs["Roughness"].default_value = 0.80
    bake_bvh_ao_and_material_colors(meshes, ao_strength=0.50, ao_dist=0.9, height_grad=0.18, ground_plane=False)
    return export_glb("arch_foliage.glb", export_texcoords=False, export_colors=True)


def build_arch_glass():
    clear_scene()
    mat_frame = make_pbr_mat("g_frame", hex_lin(0x2F3540), metallic=0.65, roughness=0.36)
    mat_pane = make_pbr_mat("g_pane", hex_lin(0xA4C8DC), metallic=0.18, roughness=0.12)
    objs = []
    e = 0.455
    t = 0.085
    for a in (-e, e):
        for b in (-e, e):
            for sz, loc in (
                ((1.0, t, t), (0, a, b)),
                ((t, 1.0, t), (a, 0, b)),
                ((t, t, 1.0), (a, b, 0)),
            ):
                bpy.ops.mesh.primitive_cube_add(size=1.0, location=loc)
                o = bpy.context.active_object
                o.scale = sz
                bpy.ops.object.transform_apply(scale=True)
                o.data.materials.append(mat_frame)
                objs.append(o)
    bpy.ops.mesh.primitive_cube_add(size=0.86, location=(0, 0, 0))
    core = bpy.context.active_object
    core.data.materials.append(mat_pane)
    objs.append(core)
    bake_bvh_ao_and_material_colors(objs, ao_strength=0.35, ao_dist=0.7, height_grad=0.06, ground_plane=False)
    return export_glb("arch_glass.glb", export_texcoords=False, export_colors=True)


def build_arch_neon():
    clear_scene()
    mat_frame = make_pbr_mat("n_frame", hex_lin(0x2B303A), metallic=0.62, roughness=0.38)
    mat_glow = make_pbr_mat("n_glow", hex_lin(0xFFE0A3), emission=hex_lin(0xFFD07A), emission_strength=1.4)
    objs = []
    bpy.ops.mesh.primitive_cube_add(size=0.88, location=(0, 0, 0))
    core = bpy.context.active_object
    core.data.materials.append(mat_glow)
    objs.append(core)
    e = 0.455
    t = 0.10
    for a in (-e, e):
        for b in (-e, e):
            for sz, loc in (
                ((0.99, t, t), (0, a, b)),
                ((t, 0.99, t), (a, 0, b)),
                ((t, t, 0.99), (a, b, 0)),
            ):
                bpy.ops.mesh.primitive_cube_add(size=1.0, location=loc)
                o = bpy.context.active_object
                o.scale = sz
                bpy.ops.object.transform_apply(scale=True)
                o.data.materials.append(mat_frame)
                objs.append(o)
    bake_bvh_ao_and_material_colors(objs, ao_strength=0.35, ao_dist=0.7, height_grad=0.06, ground_plane=False)
    return export_glb("arch_neon.glb", export_texcoords=False, export_colors=True)


def build_arch_computer():
    clear_scene()
    src = os.path.join(SCRATCH, "quat/public/glb/cyberpunk_pack/Computer_Large.glb")
    objs = import_glb(src)
    meshes = flatten_hierarchy(objs)
    normalize_meshes(meshes, rot_z=math.pi, target_height=1.0, center_xy=True, ground_z=False, center_z=True)

    for m in bpy.data.materials:
        bsdf = m.node_tree.nodes.get("Principled BSDF") if m.use_nodes else None
        if not bsdf:
            continue
        nl = m.name.lower()
        if "screen" in nl:
            bsdf.inputs["Base Color"].default_value = (*hex_lin(0x236B73), 1.0)
            if "Emission Color" in bsdf.inputs:
                bsdf.inputs["Emission Color"].default_value = (*hex_lin(0x38D9C0), 1.0)
                bsdf.inputs["Emission Strength"].default_value = 1.4
        elif "orange" in nl:
            bsdf.inputs["Base Color"].default_value = (*hex_lin(0xDF9638), 1.0)
        elif "dark" in nl:
            bsdf.inputs["Base Color"].default_value = (*hex_lin(0x282E38), 1.0)
        else:
            bsdf.inputs["Base Color"].default_value = (*hex_lin(0x768090), 1.0)

    bake_bvh_ao_and_material_colors(meshes, ao_strength=0.45, ao_dist=0.9, height_grad=0.10, ground_plane=False)
    return export_glb("arch_computer.glb", export_texcoords=False, export_colors=True)


if __name__ == "__main__":
    sizes = {
        "superbike.glb": build_superbike(),
        "sedan.glb": build_sedan(),
        "truck.glb": build_truck(),
        "pine_tree.glb": build_pine_tree(),
        "palm_tree.glb": build_palm_tree(),
        "boulder.glb": build_boulder(),
        "crate.glb": build_crate(),
        "crystal.glb": build_crystal(),
        "character_human.glb": build_character_human(),
        "police.glb": build_police(),
        "delivery_box.glb": build_delivery_box(),
        "gas_station.glb": build_gas_station(),
        "diner.glb": build_diner(),
        "lap_arch.glb": build_lap_arch(),
        "arch_block.glb": build_arch_block(),
        "arch_pillar.glb": build_arch_pillar(),
        "arch_foliage.glb": build_arch_foliage(),
        "arch_glass.glb": build_arch_glass(),
        "arch_neon.glb": build_arch_neon(),
        "arch_computer.glb": build_arch_computer(),
    }
    total = sum(sizes.values())
    print(f"[cc0-blender] ALL {len(sizes)} CC0+AO PBR GLB models exported! Total: {total:,} bytes ({total / 1024:.1f} KB)")
